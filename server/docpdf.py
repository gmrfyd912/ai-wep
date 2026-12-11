"""앱 화면의 결과물을 PDF 로 (박사 요청 2026-12-11: 결과물이 나오는 곳마다 공유·저장).

앱이 화면에 보이는 내용(그 사람이 이미 볼 수 있는 것)을 블록으로 보내면 PDF 를 만들어 잠깐(10분) 보관하고,
서명한 내려받기 주소를 돌려준다. 앱은 그 주소로 받아서 공유(카카오톡 등)하거나 휴대폰에 저장한다.

- 글자는 화면 언어 그대로: 한글은 나눔고딕, 영어·베트남어·스페인어·우즈베크어 등은 Noto Sans,
  태국어는 Noto Sans Thai (모두 SIL OFL, server/fonts). 글자마다 그 글자가 있는 글꼴로 나눠 쓴다.
- 사진은 우리 Supabase 저장소 주소(서명 링크)와 서버 예시 사진만 넣는다 (다른 주소는 무시).
- 서버 한 대(무료)라 메모리에 잠깐만 보관: 10분 뒤·최대 40개 넘으면 오래된 것부터 지운다.
"""
import io
import os
import secrets
import threading
import time
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

import accounts
import exam_paper as ep

router = APIRouter()
FONT_DIR = os.path.join(os.path.dirname(__file__), "fonts")
KEEP_SECONDS = ep.LINK_SECONDS
MAX_KEEP = 40
MAX_BLOCKS = 2000
MAX_CHARS = 400_000
MAX_IMAGES = 12
MAX_IMAGE_BYTES = 10 * 1024 * 1024
SAMPLE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sample")

_store: dict[str, tuple[float, str, bytes, str]] = {}  # id → (만든 때, 사용자 id, PDF, 파일 이름)
_lock = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


class Block(BaseModel):
    t: str                                   # h 제목 · p 글 · small 작은 글 · kv 이름-값 표 · table 표 · img 사진 · list 점 목록 · line 줄
    x: str | None = None
    rows: list[list[str | int | float | None]] | None = None
    head: list[str] | None = None
    w: list[float] | None = None             # 표 칸 너비 비율
    items: list[str] | None = None
    url: str | None = None
    cap: str | None = None


class DocIn(BaseModel):
    title: str = Field(max_length=200)
    sub: str | None = Field(None, max_length=500)       # 제목 아래 한 줄 (이름·날짜 등)
    file: str | None = Field(None, max_length=120)      # 파일 이름 (.pdf 없이)
    footer: str | None = Field(None, max_length=200)
    landscape: bool = False
    blocks: list[Block]


# ---- 글꼴 ----

_FONTS = [  # (이름, 보통 파일, 굵은 파일) — 앞에서부터 그 글자가 있는 글꼴을 쓴다
    ("NLat", "NotoSansLatin-Regular.ttf", "NotoSansLatin-Bold.ttf"),
    ("NLatX", "NotoSansLatinExt-Regular.ttf", "NotoSansLatinExt-Bold.ttf"),
    ("NViet", "NotoSansViet-Regular.ttf", "NotoSansViet-Bold.ttf"),
    ("NThai", "NotoSansThai-Regular.ttf", "NotoSansThai-Bold.ttf"),
    ("Nanum", "NanumGothic-Regular.ttf", "NanumGothic-Bold.ttf"),
]
_cmaps: dict[str, set[int]] = {}
_ready = [False]


def _fonts():
    if _ready[0]:
        return
    from reportlab.lib.fonts import addMapping
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    for name, reg, bold in _FONTS:
        f = TTFont(name, os.path.join(FONT_DIR, reg))
        pdfmetrics.registerFont(f)
        pdfmetrics.registerFont(TTFont(name + "B", os.path.join(FONT_DIR, bold)))
        addMapping(name, 0, 0, name)
        addMapping(name, 1, 0, name + "B")
        _cmaps[name] = set(f.face.charToGlyph.keys())
    _ready[0] = True


def _is_korean(o):
    return 0xAC00 <= o <= 0xD7A3 or 0x1100 <= o <= 0x11FF or 0x3130 <= o <= 0x318F or 0x3000 <= o <= 0x303F or 0x4E00 <= o <= 0x9FFF


def _font_for(ch):
    o = ord(ch)
    if _is_korean(o):
        return "Nanum"
    for name, _, _ in _FONTS:
        if o in _cmaps[name]:
            return name
    return "Nanum"


_REPLACE = str.maketrans({"①": "(1)", "②": "(2)", "③": "(3)", "④": "(4)", "⑤": "(5)", "​": "", "️": ""})


def _markup(text, bold=False):
    """글자를 글꼴별 조각으로 나눠 <font> 로 감싼 Paragraph 글 (특수 문자는 escape)."""
    text = str(text if text is not None else "").translate(_REPLACE)
    out, cur, buf = [], None, []

    def flush():
        if buf:
            s = "".join(buf).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br/>")
            out.append(f'<font name="{cur}{"B" if bold else ""}">{s}</font>')

    for ch in text:
        if ch == "\n" or ch == " ":
            f = cur or "NLat"   # 띄어쓰기·줄바꿈은 앞 조각에 붙인다
        elif ord(ch) >= 0x1F000:   # 그림 문자(이모지)는 PDF 글꼴에 없어서 뺀다
            continue
        else:
            f = _font_for(ch)
        if f != cur:
            flush()
            cur, buf = f, []
        buf.append(ch)
    flush()
    return "".join(out)


# ---- 사진 ----

def _image_bytes(url):
    """우리 저장소(Supabase)·서버 예시 사진만. 실패하면 None (PDF 는 사진 없이 계속)."""
    if not url:
        return None
    try:
        u = urlparse(url)
        if u.path.startswith("/sample/") and u.path.rsplit("/", 1)[-1] in ("photo.jpg", "check.jpg"):
            with open(os.path.join(SAMPLE_DIR, u.path.rsplit("/", 1)[-1]), "rb") as f:
                return f.read()
        base = urlparse(os.environ.get("SUPABASE_URL", ""))
        if u.scheme != "https" or not base.netloc or u.netloc != base.netloc or not u.path.startswith("/storage/v1/"):
            return None
        import requests
        r = requests.get(url, timeout=15, stream=True)
        if r.status_code != 200:
            return None
        data = r.raw.read(MAX_IMAGE_BYTES + 1, decode_content=True)
        return data if len(data) <= MAX_IMAGE_BYTES else None
    except Exception:  # noqa: BLE001
        return None


def _flowable_image(data, max_w, max_h):
    from PIL import Image as PImage
    from reportlab.platypus import Image
    im = PImage.open(io.BytesIO(data))
    im = im.convert("RGB")
    im.thumbnail((1400, 1400))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=82)
    buf.seek(0)
    w, h = im.size
    scale = min(max_w / w, max_h / h)
    return Image(buf, width=w * scale, height=h * scale)


# ---- PDF 만들기 ----

def build(doc: DocIn) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    _fonts()
    size = landscape(A4) if doc.landscape else A4
    width = size[0] - 30 * mm
    base = ParagraphStyle("b", fontName="Nanum", fontSize=10.5, leading=15.5, wordWrap="CJK")
    S = {
        "title": ParagraphStyle("t", parent=base, fontName="NanumB", fontSize=17, leading=23, spaceAfter=2),
        "sub": ParagraphStyle("s", parent=base, fontSize=9.5, leading=13, textColor=colors.HexColor("#555555"), spaceAfter=8),
        "h": ParagraphStyle("h", parent=base, fontName="NanumB", fontSize=12.5, leading=18, spaceBefore=9, spaceAfter=4,
                            textColor=colors.HexColor("#14365F")),
        "p": ParagraphStyle("p", parent=base, spaceAfter=4),
        "small": ParagraphStyle("sm", parent=base, fontSize=9, leading=13, textColor=colors.HexColor("#666666"), spaceAfter=4),
        "li": ParagraphStyle("li", parent=base, leftIndent=5 * mm, bulletIndent=1 * mm, spaceAfter=2),
        "cell": ParagraphStyle("c", parent=base, fontSize=9.5, leading=13),
        "cellb": ParagraphStyle("cb", parent=base, fontSize=9.5, leading=13),
        "cap": ParagraphStyle("cap", parent=base, fontSize=9, leading=12, alignment=1, textColor=colors.HexColor("#666666")),
    }

    def P(text, style, bold=False):
        return Paragraph(_markup(text, bold), S[style])

    def table(rows, head=None, w=None, kv=False):
        data = []
        if head:
            data.append([P(h, "cellb", bold=True) for h in head])
        for r in rows:
            data.append([P("" if v is None else v, "cellb" if kv and i == 0 else "cell", bold=kv and i == 0) for i, v in enumerate(r)])
        if not data:
            return None
        n = max(len(r) for r in data)
        data = [r + [""] * (n - len(r)) for r in data]
        ws = w if w and len(w) == n else ([30, 70] if kv and n == 2 else [1] * n)
        tot = sum(ws) or 1
        t = Table(data, colWidths=[width * x / tot for x in ws], repeatRows=1 if head else 0)
        st = [("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#B8C0CC")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
              ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
        if head:
            st.append(("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EEF1F6")))
        if kv:
            st.append(("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F4F6F9")))
        t.setStyle(TableStyle(st))
        return t

    story = [P(doc.title, "title", bold=True)]
    if doc.sub:
        story.append(P(doc.sub, "sub"))
    chars, images = 0, 0
    for b in doc.blocks[:MAX_BLOCKS]:
        chars += len(b.x or "") + sum(len(str(v)) for r in (b.rows or []) for v in r) + sum(len(i) for i in (b.items or []))
        if chars > MAX_CHARS:
            _err(413, "doc_too_long")
        if b.t == "h" and b.x:
            story.append(P(b.x, "h", bold=True))
        elif b.t in ("p", "small") and b.x:
            story.append(P(b.x, b.t))
        elif b.t == "list" and b.items:
            story += [Paragraph(_markup(i), S["li"], bulletText="•") for i in b.items if i]
        elif b.t in ("kv", "table") and b.rows is not None:
            t = table(b.rows, b.head if b.t == "table" else None, b.w, kv=b.t == "kv")
            if t is not None:
                story += [t, Spacer(1, 3 * mm)]
        elif b.t == "img" and images < MAX_IMAGES:
            data = _image_bytes(b.url)
            if data:
                images += 1
                try:
                    part = [_flowable_image(data, width, 110 * mm)]
                    if b.cap:
                        part.append(P(b.cap, "cap"))
                    story += [KeepTogether(part), Spacer(1, 3 * mm)]
                except Exception:  # noqa: BLE001
                    pass
        elif b.t == "line":
            story.append(Spacer(1, 4 * mm))

    footer = _markup(doc.footer or "AI W.E.P.")

    def page(canvas, d):
        canvas.saveState()
        p = Paragraph(f"{footer}  ·  {d.page}", S["cap"])
        _, h = p.wrap(width, 20 * mm)
        p.drawOn(canvas, 15 * mm, 8 * mm)
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=size, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm, bottomMargin=16 * mm,
                      title=doc.title, author="AI W.E.P.").build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()


def _clean_name(s):
    bad = '\\/:*?"<>|\n\r\t'
    s = "".join("-" if c in bad else c for c in (s or "").strip())[:100].strip(" .")
    return s or "AI-WEP"


def keep(uid, data, name):
    """만든 PDF 를 잠깐 보관하고 서명한 내려받기 주소를 돌려준다."""
    now = time.time()
    did = secrets.token_urlsafe(12)
    with _lock:
        for k in [k for k, v in _store.items() if v[0] + KEEP_SECONDS < now]:
            _store.pop(k, None)
        while len(_store) >= MAX_KEEP:
            _store.pop(min(_store, key=lambda k: _store[k][0]), None)
        _store[did] = (now, uid, data, name)
    exp = int(now) + KEEP_SECONDS
    return {"path": "/docs/file?t=" + ep.sign({"k": "doc", "d": did, "exp": exp}), "name": name, "expires_at": exp}


@router.post("/docs/pdf")
def make_pdf(body: DocIn, user=Depends(accounts.current_user)):
    data = build(body)
    return keep(user["id"], data, _clean_name(body.file or body.title) + ".pdf")


@router.get("/docs/file")
def get_file(t: str):
    p = ep.unsign(t)
    if p.get("k") != "doc":
        _err(403, "bad_link")
    with _lock:
        v = _store.get(p.get("d") or "")
    if not v:
        _err(410, "link_expired")
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if v[3].endswith(".xlsx") else "application/pdf"
    return Response(v[2], media_type=kind,
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(v[3])}", "Cache-Control": "no-store"})
