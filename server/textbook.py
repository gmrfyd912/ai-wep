"""T1(이론): 교재 올리기·교재 보기·진도.

- 시스템관리자가 교재 PDF 를 올리면 서버가 뒤에서 쪽마다 그림(JPEG)과 글자로 나눠 저장한다.
  PDF 파일 자체는 저장하지 않는다 (Supabase 무료 한도 50MB 보다 크고, 쪽 그림이면 충분).
  쪽 그림: photos 저장 공간의 textbook/{교재id}/0001.jpg (비공개, 서명 주소로만 보임)
- 다 나누면 AI(Claude)가 차례 쪽을 읽어 목차(편 → 장 → 절)를 만든다. 관리자가 확인·수정한다.
- 교재는 공개 저장소(GitHub)에 절대 넣지 않는다.
- 진도: 한 쪽에서 다음 쪽으로 넘기면 그 쪽은 '다 봄' (박사 결정 2026-11-24, 시간 기준 없음).
- 쪽 번호: 목차에는 책에 인쇄된 번호를 쓰고, PDF 쪽 = 인쇄 번호 + page_offset.
"""
import base64
import ctypes
import gc
import json
import os
import re
import tempfile
import threading
import time
import uuid
from collections import Counter
from datetime import datetime, timezone

import requests
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

import accounts
import costlog
import store
from admin_settings import need_admin

router = APIRouter()

BUCKET = "photos"
PAGE_W = 1600            # 쪽 그림 가로 (두 손가락으로 확대해도 글자가 선명, 쪽당 약 300KB)
JPEG_Q = 72
QUALITY = 2              # 쪽 그림 화질 단계 (1 = 예전 1100px). 낮은 쪽은 "화질 올려 다시 나누기" 때 새로 만든다
MAX_UPLOAD = 400 * 1024 * 1024
MAX_PAGES = 3000
SIGN_SECONDS = 7 * 24 * 3600
PAGES_PER_CALL = 40
TOC_MAX_PAGES = 12       # AI 에게 보여 줄 차례 쪽 최대
DEFAULT_MODEL = "claude-sonnet-5-5"
SELECT = ("id,title,pages,processed,status,error,page_offset,toc,toc_pages,is_current,show_students,"
          "use_for_ai,created_at,updated_at")

# 한 번에 한 교재만 나눈다 (무료 서버 메모리·PDF 라이브러리는 동시에 여러 개를 다루지 않음)
_job_lock = threading.Lock()
_job = {"book_id": None}


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


def model_name():
    return os.environ.get("TEXTBOOK_MODEL") or DEFAULT_MODEL


def page_path(book_id, page, quality=1):
    # 화질을 올리면 새 이름으로 저장한다: 같은 이름에 덮어쓰면 저장소 CDN·휴대폰에 남은 예전 그림이 계속 보인다
    return f"textbook/{book_id}/{page:04d}.jpg" if quality <= 1 else f"textbook/{book_id}/{page:04d}-q{quality}.jpg"


# ---- 쪽 나누기 ----

def render_page(pdf, index):
    """PDF 한 쪽 → (JPEG bytes, 가로, 세로, 글자). 거의 흑백인 쪽은 흑백으로 저장해 더 작게."""
    import cv2
    import numpy as np
    pg = pdf[index]
    try:
        w_pt, _ = pg.get_size()
        bm = pg.render(scale=PAGE_W / max(w_pt, 1))
        img = bm.to_numpy()
        if img.ndim == 3 and img.shape[2] == 4:
            img = img[:, :, :3]
        img = np.ascontiguousarray(img)
        if img.ndim == 3:
            small = img[::8, ::8].astype(np.int16)
            spread = (small.max(axis=2) - small.min(axis=2)).mean()
            if spread < 6:
                img = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, JPEG_Q])
        w, h = int(img.shape[1]), int(img.shape[0])
        del img
        bm.close()  # 닫지 않으면 쪽마다 그림 메모리(약 6MB)가 쌓여 무료 서버(512MB)가 꺼진다
        if not ok:
            raise ValueError("encode")
        tp = pg.get_textpage()
        try:
            text = tp.get_text_range() or ""
        finally:
            tp.close()
        text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")[:20000]
        return buf.tobytes(), w, h, text
    finally:
        pg.close()


LEADER = re.compile(r"(?:…|·{2,}|-{3,}|\.{3,})\s*\d{1,4}")


def find_toc_pages(texts):
    """앞쪽 30쪽에서 차례 쪽 범위 (예: '5-8'). '차례/목차/contents' 글자 또는 점선+쪽 번호가 많은 쪽.
    스캔 글자는 '차례'가 '차 려' 처럼 틀리기도 해서 점선 수도 함께 본다. 못 찾으면 ''."""
    def leaders(p):
        return len(LEADER.findall(texts.get(p, "")))
    hits = [p for p, t in sorted(texts.items())
            if p <= 30 and (re.search(r"차\s*례|목\s*차|contents", t[:400], re.I) or leaders(p) >= 8)]
    if not hits:
        return ""
    start = end = hits[0]
    for p in range(start + 1, start + TOC_MAX_PAGES):
        if leaders(p) >= 5:
            end = p
        else:
            break
    return f"{start}-{end}" if end > start else str(start)


def detect_offset(texts):
    """쪽 맨 위/아래에 인쇄된 쪽 번호로 'PDF 쪽 - 인쇄 쪽' 을 찾는다. 확실하지 않으면 0."""
    votes = Counter()
    for p, t in texts.items():
        if p < 8:
            continue
        lines = [ln.strip() for ln in t.splitlines() if ln.strip()]
        if not lines:
            continue
        for cand in (re.match(r"^(\d{1,4})\b", lines[0]), re.search(r"\b(\d{1,4})$", lines[-1])):
            if cand:
                n = int(cand.group(1))
                if 0 < n <= MAX_PAGES:
                    votes[p - n] += 1
    if not votes:
        return 0
    off, n = votes.most_common(1)[0]
    return off if n >= 3 and abs(off) < 100 else 0


def parse_range(s, pages):
    """'5-8' / '5' → [5,6,7,8] (교재 쪽 수 안, 최대 12쪽). 잘못되면 []."""
    m = re.fullmatch(r"\s*(\d{1,4})\s*(?:[-~]\s*(\d{1,4}))?\s*", s or "")
    if not m:
        return []
    a = int(m.group(1))
    b = int(m.group(2) or a)
    if a < 1 or b < a or b > pages:
        return []
    return list(range(a, min(b, a + TOC_MAX_PAGES - 1) + 1))


REOPEN_EVERY = 10


def _free_memory():
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass  # 리눅스가 아니면 건너뜀


def _keep_awake_url():
    base = os.environ.get("RENDER_EXTERNAL_URL", "").rstrip("/")
    return f"{base}/health" if base else None


def process_book(book_id, pdf_path):
    """뒤에서 실행: 모든 쪽을 그림·글자로 저장 → 목차 쪽·쪽 번호 차이 찾기 → AI 목차 (목차가 비어 있으면)."""
    import pypdfium2 as pdfium
    ping = _keep_awake_url()
    last_ping = time.time()
    try:
        pdf = pdfium.PdfDocument(pdf_path)
        try:
            n = len(pdf)
            since_open = 0
            done_rows = store.select("textbook_pages", {"book_id": f"eq.{book_id}", "select": "page,text,quality,image_path"})
            done = {r["page"] for r in done_rows if (r.get("quality") or 1) >= QUALITY}
            texts = {r["page"]: r.get("text") or "" for r in done_rows if r["page"] <= 120}
            old_paths = {r["page"]: r.get("image_path") for r in done_rows}
            count = len(done)
            for i in range(n):
                p = i + 1
                if p in done:
                    continue
                # PDF 를 오래 열어 두면 쪽 글자를 읽을 때마다 메모리(쪽당 약 6MB)가 쌓여
                # 무료 서버(512MB)가 꺼진다 → 10쪽마다 다시 열고 메모리를 돌려준다
                if since_open >= REOPEN_EVERY:
                    pdf.close()
                    _free_memory()
                    pdf = pdfium.PdfDocument(pdf_path)
                    since_open = 0
                since_open += 1
                jpg, w, h, text = render_page(pdf, i)
                path = page_path(book_id, p, QUALITY)
                store.upload(BUCKET, path, jpg)
                store.upsert("textbook_pages", [{"book_id": book_id, "page": p, "image_path": path,
                                                 "width": w, "height": h, "text": text, "quality": QUALITY}],
                             on_conflict="book_id,page")
                old = old_paths.get(p)
                if old and old != path:  # 예전 화질 그림은 지워 저장 공간을 아낀다
                    try:
                        store.remove_files(BUCKET, [old])
                    except Exception:  # noqa: BLE001
                        pass
                if p <= 120:
                    texts[p] = text
                count += 1
                if count % 10 == 0 or count == n:
                    store.patch("textbooks", {"id": f"eq.{book_id}"}, {"processed": count, "updated_at": _now()})
                # 무료 서버는 15분 동안 요청이 없으면 잠든다: 나누는 동안 4분마다 스스로 깨워 둔다
                if ping and time.time() - last_ping > 240:
                    last_ping = time.time()
                    try:
                        requests.get(ping, timeout=10)
                    except Exception:  # noqa: BLE001
                        pass
        finally:
            pdf.close()
        book = store.select("textbooks", {"id": f"eq.{book_id}", "select": SELECT})
        book = book[0] if book else {}
        fields = {"status": "ready", "processed": n, "error": "", "updated_at": _now()}
        if not book.get("toc_pages"):
            fields["toc_pages"] = find_toc_pages(texts)
        if not book.get("page_offset"):
            fields["page_offset"] = detect_offset(texts)
        store.patch("textbooks", {"id": f"eq.{book_id}"}, fields)
        print(f"[textbook] {book_id} {n}쪽 나누기 끝", flush=True)
        if not book.get("toc") and fields.get("toc_pages", book.get("toc_pages")):
            try:
                toc = make_toc(book_id, parse_range(fields.get("toc_pages") or book.get("toc_pages"), n),
                               fields.get("page_offset", book.get("page_offset") or 0), n)
                store.patch("textbooks", {"id": f"eq.{book_id}"}, {"toc": toc, "updated_at": _now()})
            except TocError as e:
                print("[textbook] AI 목차 실패(관리자가 다시 누를 수 있음):", str(e)[:200], flush=True)
    except Exception as e:  # noqa: BLE001
        print("[textbook] 나누기 실패", book_id, type(e).__name__, str(e)[:300], flush=True)
        try:
            store.patch("textbooks", {"id": f"eq.{book_id}"},
                        {"status": "failed", "error": f"{type(e).__name__}: {str(e)[:200]}", "updated_at": _now()})
        except Exception:  # noqa: BLE001
            pass
    finally:
        try:
            os.remove(pdf_path)
        except OSError:
            pass
        _job["book_id"] = None
        _job_lock.release()


def _start_job(book_id, pdf_path):
    threading.Thread(target=process_book, args=(book_id, pdf_path), daemon=True).start()


# ---- 목차 ----

class TocError(Exception):
    def __init__(self, code, detail=""):
        super().__init__(f"{code}: {detail}")
        self.code = code


def _page(v, lo, hi):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    return n if lo <= n <= hi else None


def _title(v):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:120]


def clean_toc(raw, pages, offset=0):
    """목차 검사: [{title, page, chapters:[{title, page, sections:[{title, page}]}]}]. 쪽 = 인쇄 번호."""
    lo, hi = 1 - offset, pages - offset
    out = []
    for part in (raw if isinstance(raw, list) else [])[:40]:
        if not isinstance(part, dict) or not _title(part.get("title")):
            continue
        chapters = []
        for ch in (part.get("chapters") if isinstance(part.get("chapters"), list) else [])[:80]:
            if not isinstance(ch, dict) or not _title(ch.get("title")):
                continue
            sections = []
            for s in (ch.get("sections") if isinstance(ch.get("sections"), list) else [])[:80]:
                if isinstance(s, dict) and _title(s.get("title")):
                    sections.append({"title": _title(s["title"]), "page": _page(s.get("page"), lo, hi)})
            page = _page(ch.get("page"), lo, hi)
            if page is None:  # 차례에 장 쪽 번호가 없으면 (절에만 있는 책) 첫 절의 쪽
                page = next((x["page"] for x in sections if x["page"] is not None), None)
            chapters.append({"title": _title(ch["title"]), "page": page, "sections": sections})
        page = _page(part.get("page"), lo, hi)
        if page is None and chapters:
            page = next((c["page"] for c in chapters if c["page"] is not None), None)
        out.append({"title": _title(part["title"]), "page": page, "chapters": chapters})
    return out


TOC_SYSTEM = """You read the table of contents (차례/목차) pages of a welding textbook from scanned page images.
Return the book structure exactly as printed: parts (편/part), chapters (장) and sections (numbered items), each with the page number printed in the table of contents.
- Keep titles in the original language and wording, including the numbering (e.g. "제1장 용접 개요", "1. 용접의 정의 및 특성"). Fix obvious scan errors only.
- page = the printed page number shown in the table of contents. For a part with no page, use 0.
- If the book has no parts, put all chapters under one part titled with the book title.
- Appendices or past exam sections at the end are parts too.
Reply with ONLY one JSON object, no markdown: {"toc":[{"title":"","page":0,"chapters":[{"title":"","page":0,"sections":[{"title":"","page":0}]}]}]}"""


def make_toc(book_id, page_list, offset, pages):
    """차례 쪽 그림을 AI 에게 보여 주고 목차를 받는다 → clean_toc 결과. 실패하면 TocError."""
    import report  # ANTHROPIC_API_KEY 확인을 리포트와 같이 쓴다
    if not report.configured():
        raise TocError("ai_not_configured")
    if not page_list:
        raise TocError("tb_bad_pages")
    import anthropic
    content = []
    paths = {r["page"]: r["image_path"] for r in store.select("textbook_pages", {
        "book_id": f"eq.{book_id}", "page": f"in.({','.join(str(p) for p in page_list)})", "select": "page,image_path"})}
    for p in page_list:
        try:
            data = store.download(BUCKET, paths.get(p) or page_path(book_id, p, QUALITY))
        except Exception as e:  # noqa: BLE001
            raise TocError("tb_page_missing", f"{p} {str(e)[:100]}")
        content.append({"type": "text", "text": f"PDF page {p}:"})
        content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                                    "data": base64.standard_b64encode(data).decode()}})
    content.append({"type": "text", "text": "Read the table of contents above and reply with the JSON object."})
    client = anthropic.Anthropic(timeout=240, max_retries=1)
    try:
        resp = client.beta.messages.create(
            model=model_name(),
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            max_tokens=16000,
            output_config={"effort": "low"},
            system=TOC_SYSTEM,
            messages=[{"role": "user", "content": content}],
        )
    except anthropic.AuthenticationError as e:
        raise TocError("ai_key_invalid", str(e)[:200])
    except anthropic.RateLimitError as e:
        raise TocError("ai_busy", str(e)[:200])
    except anthropic.APIStatusError as e:
        raise TocError("tb_ai_failed", f"{e.status_code} {str(e)[:200]}")
    except anthropic.APIConnectionError as e:
        raise TocError("tb_ai_failed", f"connection {str(e)[:200]}")
    costlog.ai(resp)
    if resp.stop_reason in ("refusal", "max_tokens"):
        raise TocError("tb_ai_failed", resp.stop_reason)
    text = "".join(b.text for b in resp.content if b.type == "text")
    raw = parse_reply(text)
    if raw is None:
        raise TocError("tb_ai_failed", "bad_json")
    toc = clean_toc(raw, pages, offset)
    if not toc:
        raise TocError("tb_ai_failed", "empty")
    return toc


def parse_reply(text):
    t = (text or "").strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", t)
    i, j = t.find("{"), t.rfind("}")
    if i < 0 or j <= i:
        return None
    try:
        out = json.loads(t[i:j + 1])
    except json.JSONDecodeError:
        return None
    return out.get("toc") if isinstance(out, dict) and isinstance(out.get("toc"), list) else None


# ---- 진도 계산 ----

def units(toc, offset, pages):
    """진도를 세는 단위(장, 장이 없는 편은 편 전체) → [(편 번호, 장 번호 또는 None, PDF 시작, PDF 끝)]."""
    starts = []
    for pi, part in enumerate(toc):
        chs = [(ci, ch) for ci, ch in enumerate(part.get("chapters") or []) if ch.get("page") is not None]
        if chs:
            for ci, ch in chs:
                starts.append((ch["page"] + offset, pi, ci))
        elif part.get("page") is not None:  # 장이 없거나 장 쪽 번호가 하나도 없으면 편 전체
            starts.append((part["page"] + offset, pi, None))
    starts.sort()
    out = []
    for k, (s, pi, ci) in enumerate(starts):
        end = (starts[k + 1][0] - 1) if k + 1 < len(starts) else pages
        s = max(1, min(s, pages))
        out.append((pi, ci, s, max(s, min(end, pages))))
    return out


def toc_with_progress(toc, offset, pages, done):
    """화면용 목차: 각 편·장에 PDF 쪽 범위·다 본 쪽 수를 붙인다."""
    parts = [{**p, "pdf_page": (p["page"] + offset) if p.get("page") is not None else None, "done": 0, "total": 0,
              "chapters": [{**c, "pdf_page": (c["page"] + offset) if c.get("page") is not None else None,
                            "end_pdf_page": None, "done": 0, "total": 0,
                            "sections": [{**s, "pdf_page": (s["page"] + offset) if s.get("page") is not None else None}
                                         for s in c.get("sections", [])]}
                           for c in p.get("chapters", [])]}
             for p in toc]
    for pi, ci, s, e in units(toc, offset, pages):
        total = e - s + 1
        n = sum(1 for p in done if s <= p <= e)
        if ci is None:
            parts[pi].update(end_pdf_page=e)
        else:
            parts[pi]["chapters"][ci].update(end_pdf_page=e, done=n, total=total)
        parts[pi]["done"] += n
        parts[pi]["total"] += total
    return parts


# ---- 관리자 API ----

def _get(book_id):
    try:
        uuid.UUID(book_id)
    except ValueError:
        _err(404, "not_found")
    rows = store.select("textbooks", {"id": f"eq.{book_id}", "select": SELECT})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _admin_out(row):
    out = {k: row.get(k) for k in ("id", "title", "pages", "processed", "status", "error", "page_offset",
                                   "toc_pages", "is_current", "show_students", "use_for_ai", "created_at", "updated_at")}
    out["toc"] = clean_toc(row.get("toc"), row.get("pages") or 0, row.get("page_offset") or 0)
    out["running"] = _job["book_id"] == row["id"]
    return out


@router.get("/admin/textbooks")
def list_books(user=Depends(need_admin)):
    rows = store.select("textbooks", {"select": SELECT, "order": "created_at.desc"})
    return {"items": [_admin_out(r) for r in rows], "ai_model": model_name()}


@router.get("/admin/textbooks/{book_id}")
def get_book(book_id: str, user=Depends(need_admin)):
    row = _admin_out(_get(book_id))
    # 예전 화질(1100px) 쪽이 남아 있으면 "화질 올려 다시 나누기" 버튼을 보여 준다
    row["low_quality"] = bool(store.select("textbook_pages", {
        "book_id": f"eq.{book_id}", "quality": f"lt.{QUALITY}", "select": "page", "limit": "1"}))
    return row


def _save_upload(f: UploadFile):
    fd, path = tempfile.mkstemp(prefix="textbook_", suffix=".pdf")
    size = 0
    with os.fdopen(fd, "wb") as out:
        while True:
            chunk = f.file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_UPLOAD:
                out.close()
                os.remove(path)
                return None, size
            out.write(chunk)
    return path, size


@router.post("/admin/textbooks/upload")
async def upload_book(file: UploadFile = File(...), title: str = Form(""), book_id: str = Form(""),
                      user=Depends(need_admin)):
    """교재 PDF 올리기 → 뒤에서 쪽 나누기 시작. book_id 를 주면 멈춘 교재를 이어서 나눈다 (같은 PDF)."""
    if not _job_lock.acquire(blocking=False):
        _err(409, "tb_busy")
    started = False
    path = None
    try:
        path, size = await run_in_threadpool(_save_upload, file)
        if path is None:
            _err(413, "tb_too_large", max_mb=MAX_UPLOAD // (1024 * 1024))
        with open(path, "rb") as fh:
            if fh.read(5) != b"%PDF-":
                _err(415, "tb_bad_file")
        import pypdfium2 as pdfium
        try:
            pdf = pdfium.PdfDocument(path)
            n = len(pdf)
            pdf.close()
        except Exception:  # noqa: BLE001
            _err(415, "tb_bad_file")
        if n < 1 or n > MAX_PAGES:
            _err(413, "tb_too_many_pages", max=MAX_PAGES)
        if book_id:
            row = _get(book_id)
            if row.get("pages") != n:
                _err(400, "tb_different_pdf", pages=row.get("pages"))
            # 준비된 교재의 화질 올리기는 교육생이 계속 볼 수 있게 '준비됨' 그대로 두고 쪽 그림만 바꾼다
            status = "ready" if row.get("status") == "ready" else "processing"
            fields = {"status": status, "error": "", "updated_at": _now()}
            if status == "ready":
                fields["processed"] = len(store.select("textbook_pages", {
                    "book_id": f"eq.{book_id}", "quality": f"gte.{QUALITY}", "select": "page"}))
            row = store.patch("textbooks", {"id": f"eq.{book_id}"}, fields)[0]
        else:
            name = (title.strip() or os.path.splitext(file.filename or "")[0] or "교재")[:120]
            row = store.insert_rows("textbooks", {
                "title": name, "pages": n, "processed": 0, "status": "processing", "error": "", "page_offset": 0,
                "toc": [], "toc_pages": "", "is_current": False, "show_students": True, "use_for_ai": True,
                "created_by": user["id"], "updated_at": _now()})[0]
        _job["book_id"] = row["id"]
        _start_job(row["id"], path)
        started = True
        print(f"[textbook] 올림 {row['id']} {n}쪽 {size // 1024}KB", flush=True)
        return _admin_out(row)
    finally:
        if not started:
            if path:
                try:
                    os.remove(path)
                except OSError:
                    pass
            _job["book_id"] = None
            _job_lock.release()


class SaveBook(BaseModel):
    title: str | None = None
    page_offset: int | None = None
    toc_pages: str | None = None
    toc: list | None = None
    is_current: bool | None = None
    show_students: bool | None = None
    use_for_ai: bool | None = None


@router.put("/admin/textbooks/{book_id}")
def save_book(book_id: str, body: SaveBook, user=Depends(need_admin)):
    row = _get(book_id)
    pages = row.get("pages") or 0
    fields = {"updated_at": _now()}
    if body.title is not None:
        if not body.title.strip():
            _err(400, "tb_bad_title")
        fields["title"] = body.title.strip()[:120]
    offset = row.get("page_offset") or 0
    if body.page_offset is not None:
        if abs(body.page_offset) > 500:
            _err(400, "tb_bad_offset")
        offset = fields["page_offset"] = body.page_offset
    if body.toc_pages is not None:
        if body.toc_pages.strip() and not parse_range(body.toc_pages, pages):
            _err(400, "tb_bad_pages")
        fields["toc_pages"] = body.toc_pages.strip()[:20]
    if body.toc is not None:
        fields["toc"] = clean_toc(body.toc, pages, offset)
    for k in ("show_students", "use_for_ai"):
        if getattr(body, k) is not None:
            fields[k] = getattr(body, k)
    if body.is_current is not None:
        if body.is_current:
            if row.get("status") != "ready":
                _err(400, "tb_not_ready")
            store.patch("textbooks", {"is_current": "eq.true"}, {"is_current": False})
        fields["is_current"] = body.is_current
    return _admin_out(store.patch("textbooks", {"id": f"eq.{book_id}"}, fields)[0])


class TocBody(BaseModel):
    pages: str


@router.post("/admin/textbooks/{book_id}/toc/ai")
def ai_toc(book_id: str, body: TocBody, user=Depends(need_admin)):
    """차례 쪽(예: 5-8)을 AI 가 읽어 목차를 다시 만든다 (지금 목차를 바꿈, 1분쯤)."""
    row = _get(book_id)
    pages = row.get("pages") or 0
    page_list = parse_range(body.pages, min(pages, row.get("processed") or 0))
    if not page_list:
        _err(400, "tb_bad_pages")
    try:
        toc = make_toc(book_id, page_list, row.get("page_offset") or 0, pages)
    except TocError as e:
        print("[textbook] AI 목차 실패", str(e)[:300], flush=True)
        why = str(e).split(": ", 1)[-1][:160] if e.code == "tb_ai_failed" else ""
        _err(503 if e.code == "ai_not_configured" else 502, e.code, **({"why": why} if why else {}))
    row = store.patch("textbooks", {"id": f"eq.{book_id}"},
                      {"toc": toc, "toc_pages": body.pages.strip()[:20], "updated_at": _now()})[0]
    return _admin_out(row)


@router.delete("/admin/textbooks/{book_id}")
def delete_book(book_id: str, user=Depends(need_admin)):
    row = _get(book_id)
    if _job["book_id"] == row["id"]:
        _err(409, "tb_busy")
    paths = [r["image_path"] for r in store.select("textbook_pages", {"book_id": f"eq.{book_id}", "select": "image_path"})]
    store.remove_files(BUCKET, paths)
    store.delete("textbooks", {"id": f"eq.{book_id}"})
    return {"ok": True}


# ---- 교육생·교사 API ----

def current_book():
    rows = store.select("textbooks", {"is_current": "eq.true", "status": "eq.ready", "select": SELECT, "limit": "1"})
    return rows[0] if rows else None


def can_view(user, book):
    return bool(book) and (user["role"] != "student" or bool(book.get("show_students")))


# ---- 과정별 교재 (박사 요청 2026-12-10) ----
# 과정마다 교재를 여러 권 고를 수 있다 (course_textbooks). 고르지 않은 과정은 ★ 기본 교재(is_current).
# 교육생·교사 = 자기 과정들의 교재 (고르지 않은 과정이 하나라도 있거나 과정이 없으면 기본 교재도), 관리자·행정 = 준비된 교재 모두.

def _course_links(course_ids):
    if not course_ids:
        return []
    try:
        return store.select("course_textbooks", {"course_id": f"in.({','.join(course_ids)})",
                                                 "select": "course_id,book_id,sort", "order": "sort.asc"})
    except Exception:  # noqa: BLE001  (step52 SQL 전: 표가 없음 → 모두 기본 교재)
        return []


def _ready_books(ids):
    if not ids:
        return []
    rows = {b["id"]: b for b in store.select("textbooks", {"id": f"in.({','.join(ids)})", "status": "eq.ready", "select": SELECT})}
    return [rows[i] for i in ids if i in rows]


def books_for_courses(course_ids):
    """과정들 → 쓸 교재 목록 (순서: 과정에서 고른 순서, 기본 교재가 끼면 맨 앞)."""
    course_ids = [c for c in course_ids if c]
    links = _course_links(course_ids)
    ids = list(dict.fromkeys(r["book_id"] for r in links))
    books = _ready_books(ids)
    need_default = not course_ids or any(c not in {r["course_id"] for r in links} for c in course_ids) or not books
    cur = current_book() if need_default else None
    if cur and all(b["id"] != cur["id"] for b in books):
        books.insert(0, cur)
    return books


def books_for(user):
    """이 사용자가 볼 교재 목록."""
    if user["role"] in ("admin", "staff"):
        rows = store.select("textbooks", {"status": "eq.ready", "select": SELECT, "order": "created_at.asc"})
        return sorted(rows, key=lambda b: not b.get("is_current"))
    import manage
    return books_for_courses(sorted(manage.course_ids_of(user["id"])))


def main_book(uid):
    """이 사람의 '대표 교재' 하나: 자기 과정 교재 맨 앞 (과정·교재가 없으면 ★ 기본 교재).
    '웰디의 조선소'처럼 장 진도를 한 교재로 세는 곳에서 쓴다."""
    import manage
    books = books_for_courses(sorted(manage.course_ids_of(uid))) if uid else []
    return books[0] if books else current_book()


def book_for(user, book_id=None, books=None):
    """보여 줄 교재 하나 → (교재 또는 None, 교재 목록). book_id 를 주면 그 교재(볼 수 있을 때만),
    아니면 마지막으로 보던 교재, 그것도 없으면 목록 맨 앞."""
    books = books_for(user) if books is None else books
    if not books:
        return None, []
    if book_id:
        hit = next((b for b in books if b["id"] == book_id), None)
        if hit:
            return hit, books
    if len(books) > 1:
        try:
            last = store.select("textbook_last", {"user_id": f"eq.{user['id']}", "book_id": f"in.({','.join(b['id'] for b in books)})",
                                                  "select": "book_id,updated_at", "order": "updated_at.desc", "limit": "1"})
        except Exception:  # noqa: BLE001
            last = []
        if last:
            hit = next((b for b in books if b["id"] == last[0]["book_id"]), None)
            if hit:
                return hit, books
    return books[0], books


def books_brief(books):
    return [{"id": b["id"], "title": b.get("title") or "", "is_current": bool(b.get("is_current"))} for b in books]


@router.get("/textbook")
def my_textbook(book_id: str = "", user=Depends(accounts.current_user)):
    """내 교재 (book_id 를 주면 그 교재) + 목차 + 내 진도 + 볼 수 있는 교재 목록. 교재가 없으면 book=null."""
    book, books = book_for(user, book_id or None)
    if not book:
        return {"book": None, "books": []}
    pages = book.get("pages") or 0
    offset = book.get("page_offset") or 0
    done = {r["page"] for r in store.select("textbook_progress", {
        "user_id": f"eq.{user['id']}", "book_id": f"eq.{book['id']}", "select": "page"})}
    last = store.select("textbook_last", {"user_id": f"eq.{user['id']}", "book_id": f"eq.{book['id']}", "select": "page"})
    toc = clean_toc(book.get("toc"), pages, offset)
    return {
        "book": {"id": book["id"], "title": book.get("title") or "", "pages": pages, "page_offset": offset},
        "can_view": can_view(user, book),
        "last_page": last[0]["page"] if last else None,
        "done_count": len(done),
        "done_pages": sorted(done),
        "toc": toc_with_progress(toc, offset, pages, done),
        "books": books_brief(books),
    }


class CourseBooksBody(BaseModel):
    book_ids: list[str]


def _course_books_out(cid):
    links = _course_links([cid])
    picked = [r["book_id"] for r in links]
    rows = store.select("textbooks", {"status": "eq.ready", "select": "id,title,is_current", "order": "created_at.asc"})
    return {"picked": [i for i in picked if any(r["id"] == i for r in rows)],
            "books": [{"id": r["id"], "title": r.get("title") or "", "is_current": bool(r.get("is_current"))} for r in rows]}


@router.get("/manage/courses/{cid}/textbooks")
def get_course_books(cid: str, user=Depends(accounts.current_user)):
    """과정의 교재 (picked 가 비면 ★ 기본 교재를 씀) + 고를 수 있는 교재."""
    import manage
    manage.need_courses(user)
    manage._uuid(cid)
    return _course_books_out(cid)


@router.put("/manage/courses/{cid}/textbooks")
def put_course_books(cid: str, body: CourseBooksBody, user=Depends(accounts.current_user)):
    """과정의 교재 고르기 (순서대로). 빈 목록 = 기본 교재를 씀."""
    import manage
    manage.need_courses(user)
    manage._uuid(cid)
    if not store.select("courses", {"id": f"eq.{cid}", "select": "id"}):
        _err(404, "not_found")
    ids = list(dict.fromkeys(body.book_ids))[:20]
    for i in ids:
        try:
            uuid.UUID(i)
        except ValueError:
            _err(400, "tb_bad_book")
    ok = {b["id"] for b in _ready_books(ids)}
    if any(i not in ok for i in ids):
        _err(400, "tb_bad_book")
    try:
        store.delete("course_textbooks", {"course_id": f"eq.{cid}"})
        if ids:
            store.insert_rows("course_textbooks", [{"course_id": cid, "book_id": i, "sort": n} for n, i in enumerate(ids)],
                              returning=False)
    except Exception as e:  # noqa: BLE001
        if "course_textbooks" in str(e) or "42P01" in str(e) or "PGRST205" in str(e):
            _err(503, "tb_need_sql")
        raise
    return _course_books_out(cid)


@router.get("/textbook/pages")
def textbook_pages(book_id: str, start: int = Query(..., ge=1), end: int = Query(..., ge=1),
                   user=Depends(accounts.current_user)):
    """쪽 그림 주소 (한 번에 최대 40쪽, 7일짜리 서명 주소)."""
    book = _get(book_id)
    if book.get("status") != "ready" and user["role"] != "admin":
        _err(404, "not_found")
    if not (user["role"] == "admin" or (can_view(user, book) and any(b["id"] == book["id"] for b in books_for(user)))):
        _err(403, "forbidden")
    end = min(end, start + PAGES_PER_CALL - 1, book.get("pages") or 0)
    if end < start:
        return {"items": []}
    rows = store.select("textbook_pages", {"book_id": f"eq.{book_id}", "and": f"(page.gte.{start},page.lt.{end + 1})",
                                           "select": "page,image_path,width,height,quality", "order": "page.asc"})
    urls = store.signed_urls(BUCKET, [r["image_path"] for r in rows], SIGN_SECONDS)
    return {"items": [{"page": r["page"], "url": urls.get(r["image_path"]), "key": f'{r["image_path"]}?q{r.get("quality") or 1}r2',
                       "width": r.get("width") or 0, "height": r.get("height") or 0} for r in rows]}


class ProgressBody(BaseModel):
    book_id: str
    done: list[int] = []
    last: int | None = None


@router.post("/textbook/progress")
def save_progress(body: ProgressBody, user=Depends(accounts.current_user)):
    """다 본 쪽(넘긴 쪽)과 마지막으로 보던 쪽 저장."""
    book = _get(body.book_id)
    pages = book.get("pages") or 0
    done = sorted({p for p in body.done[:300] if 1 <= p <= pages})
    if done:
        store.upsert("textbook_progress", [{"user_id": user["id"], "book_id": book["id"], "page": p} for p in done],
                     on_conflict="user_id,book_id,page", ignore=True)
    if body.last is not None and 1 <= body.last <= pages:
        store.upsert("textbook_last", [{"user_id": user["id"], "book_id": book["id"], "page": body.last, "updated_at": _now()}],
                     on_conflict="user_id,book_id")
    return {"ok": True, "saved": len(done)}
