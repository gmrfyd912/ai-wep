"""평가 E3: 종이 시험 (박사 승인 2026-11-29, SQL step26-exam-paper.sql).

- 내려받기 (확정한 시험만): 문제지 A형·B형, 답안지 A형·B형, 정답지·채점 기준(교사용, A·B형 함께). 각각 Word(.docx)·PDF.
  앱은 서명한 10분짜리 링크를 받아 브라우저로 연다 (로그인 머리글 없이 내려받기).
  PDF 한글 글꼴: 나눔고딕 (SIL OFL, server/fonts). Word 는 '맑은 고딕'으로 지정 (교사가 글꼴·여백을 고칠 수 있게).
- 종이 점수 입력: 교육생마다 형(A/B)과 답을 넣으면 OX·4지선다는 바로 채점, 단답형은 인정 답과 맞으면 정답(교사가 바꿀 수 있음),
  서술형은 교사가 점수를 넣는다. 합계를 100점 만점으로 바꿔 평가표의 이론 항목 점수(source='exam')로 넣는다.
- 결과가 있는 시험은 확정 취소를 막는다 (A/B형 보기 순서가 바뀌면 입력한 답이 어긋나므로).
"""
import base64
import hashlib
import hmac
import io
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import admin_settings
import assessment
import exam as ex
import manage
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
LINK_SECONDS = 600
DOCS = ("questions", "answers", "key")
FORMS = ("A", "B")
FMTS = ("docx", "pdf")
CIRCLE = "①②③④"
FONT_DIR = os.path.join(os.path.dirname(__file__), "fonts")
KIND_TITLE = {"ox": "OX", "mc": "4지선다", "word": "단답형", "short": "서술형"}
DOC_TITLE = {"questions": "문제지", "answers": "답안지", "key": "정답지·채점 기준"}
NOTICE = ["시작 신호가 있기 전에는 문제지를 넘기지 마세요.", "성명과 번호, 문제지 형(A/B)을 답안지에 꼭 쓰세요.",
          "휴대폰은 시험 시간 동안 끄고 가방에 넣으세요.", "답은 답안지에 쓰세요. 문제지에 쓴 답은 채점하지 않습니다."]


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


# ---- 서명 링크 ----

def _secret():
    key = os.environ.get("SUPABASE_SECRET_KEY") or "local-test"
    return hashlib.sha256(("exam-paper:" + key).encode()).digest()


def sign(payload):
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    return f"{raw}.{hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()[:32]}"


def unsign(token):
    try:
        raw, sig = token.rsplit(".", 1)
        good = hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()[:32]
        if not hmac.compare_digest(sig, good):
            raise ValueError
        payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    except Exception:  # noqa: BLE001
        _err(403, "bad_link")
    if payload.get("exp", 0) < time.time():
        _err(410, "link_expired")
    return payload


# ---- 문항 순서 ----

def form_items(exam, qs, form):
    """형의 순서대로 [(번호, 문항, 보기 목록, 화면 정답 번호)] (4지선다 보기는 형의 순서로)."""
    f = (exam.get("forms") or {}).get(form) or {}
    by_id = {q["id"]: q for q in qs}
    order = [i for i in f.get("order") or [] if i in by_id] or [q["id"] for q in qs]
    perm = f.get("perm") or {}
    out = []
    for n, qid in enumerate(order, 1):
        q = by_id[qid]
        choices, ans = list(q.get("choices") or []), q.get("answer")
        if q["kind"] == "mc" and qid in perm and len(choices) == 4:
            p = perm[qid]
            choices = [choices[i] for i in p]
            ans = p.index(q["answer"]) if q.get("answer") is not None else None
        out.append((n, q, choices, ans))
    return out


def shown_to_original(exam, form, q, shown):
    """형에서 고른 보기 번호 → A형(원래) 보기 번호."""
    p = ((exam.get("forms") or {}).get(form) or {}).get("perm", {}).get(q["id"])
    return p[shown] if p else shown


# ---- 문서 내용 (형식과 무관한 블록) ----

def _answer_text(q, choices, ans):
    if q["kind"] == "ox":
        return "O" if q.get("answer") == 0 else "X"
    if q["kind"] == "mc":
        return f"{CIRCLE[ans]} {choices[ans]}" if ans is not None else ""
    return q.get("model_answer") or ""


def _when(exam):
    if not exam.get("exam_at"):
        return ""
    d = assessment._parse_time(exam["exam_at"])
    return d.astimezone(KST).strftime("%Y-%m-%d %H:%M") if d else ""


def build_blocks(exam, qs, course_name, doc, form):
    pts = exam.get("points") or {}
    head = [("과정", course_name), ("시험", exam["title"]), ("날짜", _when(exam) or "        "),
            ("시간", f"{exam.get('minutes') or 0}분"), ("교실", exam.get("room") or "")]
    blocks = []
    if doc == "key":
        blocks.append(("title", f"{exam['title']} — {DOC_TITLE['key']} (교사용)"))
        blocks.append(("meta", head[:3] + [("합격", f"{exam.get('pass_score')}점"), ("만점", f"{ex.total_points(exam, qs)}점")]))
        blocks.append(("para", "교사용 문서입니다. 교육생에게 나눠 주지 마세요."))
        for fm in FORMS:
            items = form_items(exam, qs, fm)
            blocks.append(("heading", f"{fm}형 정답"))
            rows = [["번호", "유형", "배점", "정답"]]
            for n, q, ch, ans in items:
                a = ("O" if q.get("answer") == 0 else "X") if q["kind"] == "ox" else CIRCLE[ans] if q["kind"] == "mc" and ans is not None \
                    else (q.get("model_answer") or "")[:40] if q["kind"] == "word" else "서술 (채점 기준 참고)"
                rows.append([str(n), KIND_TITLE[q["kind"]], str(pts.get(q["kind"], 0)), a])
            blocks.append(("table", rows, [12, 18, 12, 58]))
        blocks.append(("pagebreak",))
        blocks.append(("heading", "문항별 해설·채점 기준 (A형 번호)"))
        for n, q, ch, ans in form_items(exam, qs, "A"):
            blocks.append(("q", n, q["question"], ch if q["kind"] == "mc" else [], 0, False))
            blocks.append(("answer", f"정답: {_answer_text(q, ch, ans)}"))
            if q["kind"] == "word" and q.get("accept"):
                blocks.append(("sub", "인정 답: " + ", ".join(q["accept"])))
            if q["kind"] == "short":
                for r in q.get("rubric") or []:
                    blocks.append(("sub", f"· {r['point']} ({r['score']}점)"))
            extra = []
            if q.get("explanation"):
                extra.append(f"해설: {q['explanation']}")
            if q.get("page"):
                extra.append(f"근거: 교재 PDF {q['page']}쪽")
            if extra:
                blocks.append(("small", " · ".join(extra)))
        return blocks
    items = form_items(exam, qs, form)
    blocks.append(("title", f"{exam['title']} {DOC_TITLE[doc]} ({form}형)"))
    blocks.append(("meta", head))
    blocks.append(("name", ["성명", "번호", "형"], ["", "", f"{form}형"]))
    if doc == "questions":
        blocks.append(("notice", NOTICE))
        last = None
        for n, q, ch, ans in items:
            if q["kind"] != last:
                cnt = sum(1 for it in items if it[1]["kind"] == q["kind"])
                blocks.append(("heading", f"{KIND_TITLE[q['kind']]} ({cnt}문항, 각 {pts.get(q['kind'], 0)}점)"))
                last = q["kind"]
            lines = 0 if q["kind"] in ("ox", "mc") else 1 if q["kind"] == "word" else 5
            blocks.append(("q", n, q["question"] + (" (O / X)" if q["kind"] == "ox" else ""), ch if q["kind"] == "mc" else [], lines,
                           q["kind"] == "word"))
        return blocks
    # 답안지
    blocks.append(("para", "답을 칸 안에 쓰세요. OX 는 O 또는 X, 4지선다는 ①②③④ 중 하나에 표시하세요."))
    rows = [["번호", "답", "번호", "답"]]
    short = [it for it in items if it[1]["kind"] in ("ox", "mc", "word")]
    cells = []
    for n, q, ch, ans in short:
        cells.append((str(n), "O    X" if q["kind"] == "ox" else "①   ②   ③   ④" if q["kind"] == "mc" else ""))
    half = (len(cells) + 1) // 2
    for i in range(half):
        a = cells[i]
        b = cells[i + half] if i + half < len(cells) else ("", "")
        rows.append([a[0], a[1], b[0], b[1]])
    if len(rows) > 1:
        blocks.append(("table", rows, [10, 40, 10, 40]))
    for n, q, ch, ans in items:
        if q["kind"] == "short":
            blocks.append(("q", n, f"{n}번 (서술형, {pts.get('short', 0)}점)", [], 7, False))
    return blocks


# ---- Word ----

def render_docx(blocks):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt

    d = Document()
    sec = d.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.left_margin = sec.right_margin = Mm(18)
    sec.top_margin = sec.bottom_margin = Mm(16)
    st = d.styles["Normal"]
    st.font.name = "맑은 고딕"
    st.font.size = Pt(10.5)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), "맑은 고딕")

    def ea(r):
        r.font.name = "맑은 고딕"
        r._element.rPr.rFonts.set(qn("w:eastAsia"), "맑은 고딕")

    def para(text, size=10.5, bold=False, align=None, space=4, indent=0):
        p = d.add_paragraph()
        r = p.add_run(text)
        r.font.size, r.bold = Pt(size), bold
        ea(r)
        p.paragraph_format.space_after = Pt(space)
        if indent:
            p.paragraph_format.left_indent = Mm(indent)
        if align:
            p.alignment = align
        return p

    def table(rows, widths=None, header=True):
        t = d.add_table(rows=len(rows), cols=len(rows[0]))
        t.style = "Table Grid"
        for i, row in enumerate(rows):
            for j, v in enumerate(row):
                c = t.cell(i, j)
                c.text = ""
                r = c.paragraphs[0].add_run(str(v))
                r.font.size = Pt(10)
                r.bold = header and i == 0
                ea(r)
                if widths:
                    c.width = Mm(174 * widths[j] / 100)
        d.add_paragraph().paragraph_format.space_after = Pt(2)

    for b in blocks:
        k = b[0]
        if k == "title":
            para(b[1], 16, True, WD_ALIGN_PARAGRAPH.CENTER, 8)
        elif k == "meta":
            para("   ".join(f"{a}: {v}" for a, v in b[1] if v), 10, False, WD_ALIGN_PARAGRAPH.CENTER, 6)
        elif k == "name":
            table([b[1], b[2]], header=True)
        elif k == "notice":
            para("주의사항", 10, True, space=2)
            for line in b[1]:
                para(f"· {line}", 9.5, space=1)
        elif k == "heading":
            para(b[1], 12, True, space=4).paragraph_format.space_before = Pt(8)
        elif k == "q":
            _, n, text, choices, lines, word = b
            para(f"{n}. {text}", 10.5, True, space=2).paragraph_format.keep_with_next = True
            for i, c in enumerate(choices):
                para(f"{CIRCLE[i]} {c}", 10.5, space=1, indent=6)
            if word:
                para("답: ______________________________", 10.5, space=4, indent=6)
            elif lines:
                for _ in range(lines):
                    para("_" * 78, 10.5, space=2, indent=2)
        elif k == "answer":
            para(b[1], 10.5, True, space=2, indent=6)
        elif k == "para":
            para(b[1], 10, space=3)
        elif k == "sub":
            para(b[1], 10, space=1, indent=6)
        elif k == "small":
            para(b[1], 9, space=6, indent=6)
        elif k == "table":
            table(b[1], b[2])
        elif k == "pagebreak":
            d.add_page_break()
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


# ---- PDF ----

_fonts_ready = [False]


def _fonts():
    if _fonts_ready[0]:
        return
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    pdfmetrics.registerFont(TTFont("Nanum", os.path.join(FONT_DIR, "NanumGothic-Regular.ttf")))
    pdfmetrics.registerFont(TTFont("NanumB", os.path.join(FONT_DIR, "NanumGothic-Bold.ttf")))
    from reportlab.lib.fonts import addMapping
    addMapping("Nanum", 0, 0, "Nanum")
    addMapping("Nanum", 1, 0, "NanumB")
    _fonts_ready[0] = True


_PDF_CIRCLE = {ord(c): f"({i + 1})" for i, c in enumerate(CIRCLE)}  # 나눔고딕에 ①~④ 글자가 없어서 PDF 는 (1)~(4)


def _esc(t):
    return str(t).translate(_PDF_CIRCLE).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def render_pdf(blocks, footer=""):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    _fonts()
    base = ParagraphStyle("b", fontName="Nanum", fontSize=10.5, leading=15, wordWrap="CJK")
    S = {
        "title": ParagraphStyle("t", parent=base, fontName="NanumB", fontSize=16, leading=22, alignment=1, spaceAfter=6),
        "meta": ParagraphStyle("m", parent=base, fontSize=9.5, alignment=1, spaceAfter=6, textColor=colors.HexColor("#333333")),
        "heading": ParagraphStyle("h", parent=base, fontName="NanumB", fontSize=12, leading=17, spaceBefore=8, spaceAfter=4),
        "q": ParagraphStyle("q", parent=base, fontName="NanumB", spaceBefore=4, spaceAfter=2),
        "choice": ParagraphStyle("c", parent=base, leftIndent=6 * mm, spaceAfter=1),
        "answer": ParagraphStyle("a", parent=base, fontName="NanumB", leftIndent=6 * mm, textColor=colors.HexColor("#1E7B3A")),
        "para": ParagraphStyle("p", parent=base, fontSize=10, spaceAfter=3),
        "small": ParagraphStyle("s", parent=base, fontSize=8.8, leading=12, leftIndent=6 * mm, spaceAfter=5,
                                textColor=colors.HexColor("#555555")),
        "cell": ParagraphStyle("cell", parent=base, fontSize=9.5, leading=13),
        "cellb": ParagraphStyle("cellb", parent=base, fontName="NanumB", fontSize=9.5, leading=13),
        "line": ParagraphStyle("l", parent=base, fontSize=9, leading=14, textColor=colors.HexColor("#999999")),
    }
    width = A4[0] - 36 * mm

    def tbl(rows, widths=None, header=True):
        data = [[Paragraph(_esc(v), S["cellb"] if header and i == 0 else S["cell"]) for v in row] for i, row in enumerate(rows)]
        ws = [width * w / 100 for w in widths] if widths else None
        t = Table(data, colWidths=ws, repeatRows=1 if header else 0)
        style = [("GRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#888888")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                 ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
        if header:
            style.append(("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EEF1F6")))
        t.setStyle(TableStyle(style))
        return t

    story = []
    for b in blocks:
        k = b[0]
        if k == "title":
            story.append(Paragraph(_esc(b[1]), S["title"]))
        elif k == "meta":
            story.append(Paragraph(_esc("   ".join(f"{a}: {v}" for a, v in b[1] if v)), S["meta"]))
        elif k == "name":
            story += [tbl([b[1], b[2]], [34, 33, 33]), Spacer(1, 4 * mm)]
        elif k == "notice":
            story.append(Paragraph("주의사항", S["q"]))
            story += [Paragraph(_esc(f"· {x}"), S["small"]) for x in b[1]]
        elif k == "heading":
            story.append(Paragraph(_esc(b[1]), S["heading"]))
        elif k == "q":
            _, n, text, choices, lines, word = b
            part = [Paragraph(_esc(f"{n}. {text}"), S["q"])]
            part += [Paragraph(_esc(f"{CIRCLE[i]} {c}"), S["choice"]) for i, c in enumerate(choices)]
            if word:
                part.append(Paragraph("답: ______________________________", S["choice"]))
            part += [Paragraph("_" * 95, S["line"]) for _ in range(lines if not word else 0)]
            story.append(KeepTogether(part))
        elif k == "answer":
            story.append(Paragraph(_esc(b[1]), S["answer"]))
        elif k == "para":
            story.append(Paragraph(_esc(b[1]), S["para"]))
        elif k == "sub":
            story.append(Paragraph(_esc(b[1]), S["choice"]))
        elif k == "small":
            story.append(Paragraph(_esc(b[1]), S["small"]))
        elif k == "table":
            story += [tbl(b[1], b[2]), Spacer(1, 3 * mm)]
        elif k == "pagebreak":
            story.append(PageBreak())

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Nanum", 8)
        canvas.setFillColor(colors.HexColor("#777777"))
        canvas.drawCentredString(A4[0] / 2, 9 * mm, f"{footer}  ·  {doc.page}쪽")
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=15 * mm, bottomMargin=16 * mm,
                      title=footer).build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()


def make_file(exam, doc, form, fmt):
    qs = ex._questions(exam["id"])
    course = assessment._course(exam["course_id"])
    blocks = build_blocks(exam, qs, course["name"], doc, form)
    footer = f"{exam['title']} {DOC_TITLE[doc]}" + ("" if doc == "key" else f" {form}형")
    data = render_docx(blocks) if fmt == "docx" else render_pdf(blocks, footer)
    safe = re.sub(r"[^\w가-힣-]+", "_", exam["title"]).strip("_") or "exam"
    name = f"{safe}_{DOC_TITLE[doc].replace('·', '_')}" + ("" if doc == "key" else f"_{form}") + f".{fmt}"
    return data, name


# ---- API: 내려받기 ----

def _locked_exam(eid, user):
    e = ex._exam(eid)
    ex._guard(user, e)
    if e["status"] != "locked":
        _err(409, "ex_not_locked")
    return e


@router.post("/exams/{eid}/paper-links")
def paper_links(eid: str, user=Depends(accounts.current_user)):
    """내려받기 링크 (10분): 문제지·답안지 A/B형, 정답지 — 각각 Word·PDF."""
    e = _locked_exam(eid, user)
    exp = int(time.time()) + LINK_SECONDS
    out = []
    for doc in DOCS:
        for form in (FORMS if doc != "key" else ("A",)):
            for fmt in FMTS:
                t = sign({"k": "exam-paper", "e": e["id"], "d": doc, "f": form, "x": fmt, "exp": exp, "by": user["id"]})
                out.append({"doc": doc, "form": form if doc != "key" else None, "fmt": fmt, "path": f"/exams/paper?t={t}"})
    return {"links": out, "expires_at": exp}


@router.get("/exams/paper")
def paper_download(t: str):
    p = unsign(t)
    if p.get("k") != "exam-paper" or p.get("d") not in DOCS or p.get("f") not in FORMS or p.get("x") not in FMTS:
        _err(403, "bad_link")
    e = ex._exam(p["e"])
    if e["status"] != "locked":
        _err(409, "ex_not_locked")
    data, name = make_file(e, p["d"], p["f"], p["x"])
    media = "application/pdf" if p["x"] == "pdf" else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    from urllib.parse import quote
    return Response(data, media_type=media, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})


# ---- 채점 ----

def norm_word(v):
    return re.sub(r"[\s\-·.,()]", "", str(v or "")).lower()


def grade(exam, qs, form, answers, marks_in):
    """답(형의 보기 번호) → 저장할 답(A형 번호)·문항별 점수·합계."""
    pts = exam.get("points") or {}
    by_id = {q["id"]: q for q in qs}
    saved, marks = {}, {}
    for qid, q in by_id.items():
        full = pts.get(q["kind"], 0)
        a = answers.get(qid)
        if q["kind"] in ("ox", "mc"):
            v = None
            if a is not None and str(a).strip() != "":
                try:
                    v = int(a)
                except (TypeError, ValueError):
                    v = None
            lim = 2 if q["kind"] == "ox" else 4
            if v is not None and 0 <= v < lim:
                v = shown_to_original(exam, form, q, v) if q["kind"] == "mc" else v
                saved[qid] = v
                marks[qid] = full if v == q.get("answer") else 0
            else:
                marks[qid] = 0
        elif q["kind"] == "word":
            text = str(a or "").strip()[:200]
            if text:
                saved[qid] = text
            if qid in marks_in and marks_in[qid] is not None:
                marks[qid] = full if float(marks_in[qid]) > 0 else 0
            else:
                ok = text and norm_word(text) in {norm_word(x) for x in [q.get("model_answer")] + list(q.get("accept") or [])}
                marks[qid] = full if ok else 0
        else:
            text = str(a or "").strip()[:2000]
            if text:
                saved[qid] = text                       # 앱 응시 서술형 답 (종이는 비어 있음)
            m = marks_in.get(qid)
            try:
                m = float(m) if m is not None and str(m).strip() != "" else None
            except (TypeError, ValueError):
                m = None
            if m is not None:
                marks[qid] = max(0.0, min(float(full), round(m, 1)))
            else:
                marks[qid] = 0
    raw = round(sum(marks.values()), 1)
    mx = sum(pts.get(q["kind"], 0) for q in qs)
    score = round(raw * 100 / mx, 1) if mx else 0.0
    return saved, marks, raw, mx, score


def best_score(root, uid):
    """평가표에 들어갈 점수: 원래 시험 점수와 재시험 점수(합격점까지만 인정) 중 높은 것. 없으면 None."""
    ids = [root["id"]] + [r["id"] for r in store.select("exams", {"retake_of": f"eq.{root['id']}", "select": "id"})]
    rows = store.select("exam_results", {"exam_id": f"in.({','.join(ids)})", "user_id": f"eq.{uid}", "select": "exam_id,score,absent"})
    cap = float(root.get("pass_score") or 0)
    vals = []
    for r in rows:
        if r.get("absent") or r.get("score") is None:
            continue
        v = float(r["score"])
        vals.append(v if r["exam_id"] == root["id"] else min(v, cap))
    return max(vals) if vals else None


def has_row(exam_id, uid):
    return bool(store.select("exam_results", {"exam_id": f"eq.{exam_id}", "user_id": f"eq.{uid}", "select": "user_id"}))


def _apply_score(exam, uid, score, by):
    """평가표 이론 항목에 시험 점수 넣기. 재시험이면 원래 시험의 항목에, 원래 점수와 재시험(합격점까지) 중 높은 점수로.
    점수가 하나도 없으면(결시) 시험에서 온 점수를 지운다. score 는 예전 호출 모양을 위해 받기만 하고 DB 에서 다시 계산한다."""
    root = ex._exam(exam["retake_of"]) if exam.get("retake_of") else exam
    if not root.get("item_id"):
        return
    final = best_score(root, uid)
    if final is None:
        store.delete("assessment_scores", {"item_id": f"eq.{root['item_id']}", "user_id": f"eq.{uid}", "source": "eq.exam"})
        return
    store.upsert("assessment_scores", [{"item_id": root["item_id"], "user_id": uid, "score": round(final, 1), "source": "exam",
                                        "submission_id": None, "note": "재시험 반영" if final != score else "", "updated_by": by,
                                        "updated_at": _now()}],
                 on_conflict="item_id,user_id")


@router.get("/exams/{eid}/results")
def exam_results(eid: str, user=Depends(accounts.current_user)):
    """종이 점수 입력 화면: 문항(형별 순서)·교육생·입력한 결과."""
    import exam_app
    e = exam_app.sweep(_locked_exam(eid, user))
    qs = ex._questions(e["id"])
    pts = e.get("points") or {}
    students = ex.exam_students(e)
    students.sort(key=lambda s: s.get("name") or "")
    res = {r["user_id"]: r for r in store.select("exam_results", {"exam_id": f"eq.{e['id']}", "select": "*"})}
    forms = {}
    for fm in FORMS:
        forms[fm] = [{"no": n, "id": q["id"], "kind": q["kind"], "points": pts.get(q["kind"], 0), "answer": ans,
                      "choices": ch if q["kind"] == "mc" else [], "question": q["question"],
                      "model_answer": q.get("model_answer") or "", "accept": q.get("accept") or [],
                      "rubric": q.get("rubric") or []} for n, q, ch, ans in form_items(e, qs, fm)]

    def shown(r):
        """저장한 답(A형 번호) → 그 학생 형의 보기 번호."""
        out = dict(r.get("answers") or {})
        perm = ((e.get("forms") or {}).get(r.get("form") or "A") or {}).get("perm") or {}
        for qid, p in perm.items():
            if qid in out and isinstance(out[qid], int):
                out[qid] = p.index(out[qid])
        return out

    return {
        "exam": {"id": e["id"], "title": e["title"], "course_name": assessment._course(e["course_id"])["name"],
                 "max_score": ex.total_points(e, qs), "pass_score": e.get("pass_score"), "item_id": e.get("item_id"),
                 "results_open": bool(e.get("results_open")), "has_short": any(q["kind"] == "short" for q in qs),
                 "ai_enabled": admin_settings.exam_ai_mark_on(), "ai_status": e.get("ai_mark_status") or "idle",
                 "ai_done": e.get("ai_mark_done") or 0, "ai_total": e.get("ai_mark_total") or 0, "ai_error": e.get("ai_mark_error") or "",
                 "app_status": e.get("app_status") or "closed"},
        "forms": forms,
        "students": [{"id": s["id"], "name": s["name"], "result": None if s["id"] not in res else {
            "form": res[s["id"]]["form"], "absent": res[s["id"]]["absent"], "answers": shown(res[s["id"]]),
            "marks": res[s["id"]].get("marks") or {}, "raw_score": res[s["id"]]["raw_score"], "score": res[s["id"]]["score"],
            "mode": res[s["id"]]["mode"],
            "submitted": res[s["id"]]["mode"] != "app" or bool(res[s["id"]].get("submitted_at")),
            "graded": bool(res[s["id"]].get("graded_by")), "ai_marks": res[s["id"]].get("ai_marks") or {}}} for s in students],
    }


class ResultBody(BaseModel):
    form: str = "A"
    absent: bool = False
    answers: dict[str, object] = {}
    marks: dict[str, float | None] = {}
    note: str = ""


@router.put("/exams/{eid}/results/{uid}")
def save_result(eid: str, uid: str, body: ResultBody, user=Depends(accounts.current_user)):
    e = _locked_exam(eid, user)
    uid = manage._uuid(uid)
    if uid not in {s["id"] for s in ex.exam_students(e)}:
        _err(404, "not_found")
    if body.form not in FORMS:
        _err(400, "ex_bad_form")
    prev = store.select("exam_results", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{uid}", "select": "mode,form"})
    mode = prev[0]["mode"] if prev else "paper"
    if mode == "app":
        body.form = prev[0]["form"]                     # 앱 응시는 형을 바꾸지 않음
    if mode == "app" and body.absent:
        _err(409, "ex_app_absent")
    if mode == "app":
        import exam_app
        e = exam_app.sweep(e)
        row = exam_app._row(e["id"], uid)
        if not row.get("submitted_at"):
            _err(409, "ex_app_doing")
    qs = ex._questions(e["id"])
    if body.absent:
        saved, marks, raw, mx, score = {}, {}, 0, ex.total_points(e, qs), None
    else:
        saved, marks, raw, mx, score = grade(e, qs, body.form, body.answers or {}, body.marks or {})
    store.upsert("exam_results", [{"exam_id": e["id"], "user_id": uid, "mode": mode, "form": body.form, "absent": body.absent,
                                   "answers": saved, "marks": marks, "raw_score": raw, "max_score": mx, "score": score,
                                   "note": body.note.strip()[:300], "graded_by": user["id"], "updated_at": _now()}],
                 on_conflict="exam_id,user_id")
    _apply_score(e, uid, score, user["id"])
    return {"ok": True, "marks": marks, "raw_score": raw, "max_score": mx, "score": score}


def has_results(exam_id):
    return bool(store.select("exam_results", {"exam_id": f"eq.{exam_id}", "select": "user_id", "limit": "1"}))
