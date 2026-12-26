"""수업 정리본 (박사 승인 2026-12-22 "추천대로").

- 회의 보고서처럼, 받아쓴 글 전체를 수업 순서대로 주제별로 빠짐없이 정리한 교사용 정리본.
  (교육생에게 보내는 짧은 '수업 요약'과 복습 문제는 그대로 둔다.)
- 그 반을 맡은 교사와 관리자만 본다. 교육생에게는 보내지 않는다.
- 교사가 단추를 누를 때만 만든다(비용). 회의와 같은 AI(Sonnet)로, 긴 수업은 10분씩 나눠 먼저 정리한 뒤 합친다.
- lesson_full_notes 표에 따로 저장한다 → 받아쓴 글이 보관 기간이 지나 지워져도 정리본은 남는다.
- 관리자 설정: 수업 듣기 설정의 full (기본 켜짐).
"""
import re
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import lessons
import manage
import meetings
import store

router = APIRouter()
TABLE = "lesson_full_notes"
MIN_LINES = 3

RULES = """The transcript is automatic speech-to-text of one Korean welding class at a shipyard technical training center (teacher talking to trainees).
It may contain recognition mistakes: fix obvious ones from context (welding terms especially). Never invent anything that was not said.
Speaker numbers ([말한 사람 1]) come from voice separation and may be imperfect.
Write in clear, plain Korean notes style (개조식, e.g. "~해야 함", "~하면 언더컷이 생김"). Each item one short sentence.
Keep every number, unit, setting value, angle and order the teacher said. Skip greetings, attendance, jokes and small talk."""

CHUNK_SYSTEM = RULES + """
This is one part of a longer class. Reply with ONLY this JSON object:
{"topics":[{"title":"이 부분에서 다룬 주제","points":["설명한 내용 요점"]}],"demo":["시연·실습에서 한 말 (자세·순서·주의할 점)"],"qa":[{"q":"수업 중 나온 질문","a":"그 답"}],"terms":[{"term":"용어","meaning":"쉬운 뜻"}],"homework":"과제·다음 수업 (말에 나오면, 없으면 빈 글)"}"""

FINAL_SYSTEM = RULES + """
Make a complete class note for the teacher, in class order, so nothing important is left out. Reply with ONLY this JSON object:
{"title":"수업 주제 (20자 안팎)","topics":[{"title":"주제 이름","points":["설명한 내용 요점"]}],"demo":["시연·실습에서 한 말"],"qa":[{"q":"질문","a":"답"}],"terms":[{"term":"용어","meaning":"쉬운 뜻 한 문장"}],"homework":"과제·다음 수업 (말에 없으면 빈 글)"}
- topics: group by topic in class order, 1 to 12 topics, 2 to 8 points each. Merge the same topic explained at different times.
- demo: what was said while demonstrating or during practice (posture, order, settings, safety). Empty list if none.
- qa: only questions actually asked in class and their answers. Empty list if none.
- terms: welding terms explained or used importantly (0 to 12).
- homework: only when it was said. Do not guess."""


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _on():
    return bool(lessons.settings().get("full", True))


def _txt(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def clean(d):
    """AI 답·교사가 고친 글을 같은 모양으로 다듬는다."""
    d = d if isinstance(d, dict) else {}
    lst = lambda v, n, k: [x for x in (_txt(i, n) for i in (v or []) if not isinstance(i, (dict, list))) if x][:k]  # noqa: E731
    topics = []
    for t in d.get("topics") or []:
        if isinstance(t, dict) and _txt(t.get("title"), 80):
            topics.append({"title": _txt(t.get("title"), 80), "points": lst(t.get("points"), 400, 15)})
    qa = [{"q": _txt(x.get("q"), 300), "a": _txt(x.get("a"), 600)} for x in (d.get("qa") or []) if isinstance(x, dict)]
    terms = [{"term": _txt(x.get("term"), 80), "meaning": _txt(x.get("meaning"), 300)} for x in (d.get("terms") or []) if isinstance(x, dict)]
    return {"title": _txt(d.get("title"), 80), "topics": topics[:20], "demo": lst(d.get("demo"), 400, 30),
            "qa": [x for x in qa if x["q"] and x["a"]][:20], "terms": [x for x in terms if x["term"] and x["meaning"]][:20],
            "homework": _txt(d.get("homework"), 400)}


def _teacher_name(tid):
    if not tid:
        return ""
    rows = store.select("users", {"id": f"eq.{tid}", "select": "name", "limit": "1"})
    return (rows[0].get("name") or "") if rows else ""


def _out(row, names=None):
    c = row.get("content") or {}
    return {"id": row["id"], "lesson_id": row.get("lesson_id"), "course_id": row["course_id"],
            "course_name": (names if names is not None else lessons._course_names([row["course_id"]])).get(row["course_id"], ""),
            "teacher_name": _teacher_name(row.get("teacher_id")), "lesson_at": row.get("lesson_at"),
            "ended_at": row.get("ended_at"), "seconds": int(row.get("seconds") or 0),
            "title": row.get("title") or c.get("title") or "", "topics": c.get("topics") or [], "demo": c.get("demo") or [],
            "qa": c.get("qa") or [], "terms": c.get("terms") or [], "homework": c.get("homework") or "",
            "made_at": row.get("made_at"), "updated_at": row.get("updated_at")}


def _lesson(lesson_id, user):
    row = lessons._mine(lesson_id, user)
    if row.get("kind") == "meeting":
        _err(404, "lesson_not_found")
    return row


def _note(fid, user):
    rows = store.select(TABLE, {"id": f"eq.{fid}", "select": "*", "limit": "1"})
    if not rows:
        _err(404, "lesson_not_found")
    if not lessons._can_teach(user, rows[0]["course_id"]):
        _err(403, "forbidden")
    return rows[0]


def _ask(system, text, max_tokens):
    import daily
    try:
        return daily._ask(meetings._model(), system, text, max_tokens, timeout=240, effort=meetings.EFFORT)
    except RuntimeError as e:
        print("[lesson-full] 정리본 실패", str(e)[:200], flush=True)
        _err(502, "lesson_ai_failed")


def _head(row):
    import meeting_words
    names = lessons._course_names([row.get("course_id")])
    return "\n".join(x for x in [
        f"반: {names.get(row.get('course_id'), '')}",
        meeting_words.report_hint(),  # 자주 틀리게 받아쓰는 말 → 정리본엔 맞는 말로
    ] if x)


def _make(row):
    lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{row['id']}", "select": "seq,at_s,speaker,text", "order": "seq.asc"})
    if len(lines) < MIN_LINES:
        _err(400, "lesson_short")
    head = _head(row)
    full = meetings._lines_text(lines)
    if len(full) <= meetings.ONE_PASS_CHARS:
        src = f"{head}\n\n[받아쓴 글]\n{full}"
    else:
        parts = meetings._chunks(lines)

        def one(i_part):
            i, part = i_part
            body = meetings._lines_text(part)[: meetings.MAX_CHARS // max(1, len(parts))]
            frm, to = meetings._clock(part[0].get("at_s")), meetings._clock(part[-1].get("at_s"))
            out = _ask(CHUNK_SYSTEM, f"{head}\n\n[수업 {frm}~{to} 부분]\n{body}", meetings.CHUNK_TOKENS)
            return i, frm, to, out if isinstance(out, dict) else {}

        with ThreadPoolExecutor(max_workers=4) as ex:
            notes = sorted(ex.map(one, enumerate(parts)))
        import json
        src = head + "\n\n[10분씩 먼저 정리한 메모, 수업 순서대로]\n" + "\n".join(
            f"--- {frm}~{to} ---\n{json.dumps(n, ensure_ascii=False)}" for _, frm, to, n in notes)
    out = clean(_ask(FINAL_SYSTEM, src, meetings.FINAL_TOKENS))
    if not out["topics"]:
        _err(502, "lesson_ai_failed")
    return out


@router.get("/lessons/{lesson_id}/full")
def get_full(lesson_id: str, user=Depends(accounts.current_user)):
    row = _lesson(lesson_id, user)
    rows = store.select(TABLE, {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    return {"full": _out(rows[0]) if rows else None, "on": _on(), "lines": int(row.get("line_count") or 0)}


@router.post("/lessons/{lesson_id}/full")
def make_full(lesson_id: str, user=Depends(accounts.current_user)):
    """받아쓴 글로 정리본 만들기 (있으면 새로 만든다)."""
    row = _lesson(lesson_id, user)
    if not _on():
        _err(403, "lesson_full_off")
    if row.get("status") == "live" and lessons._is_live(row):
        _err(409, "lesson_busy")
    lk = meetings._lock(("full", lesson_id))
    if not lk.acquire(blocking=False):
        _err(409, "meeting_making")
    try:
        content = _make(row)
        now = lessons._now().isoformat()
        title = content.pop("title")
        old = store.select(TABLE, {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
        patch = {"title": title, "content": content, "made_at": now, "updated_at": now,
                 "seconds": int(row.get("seconds") or 0), "ended_at": row.get("ended_at")}
        if old:
            store.patch(TABLE, {"id": f"eq.{old[0]['id']}"}, patch)
            out = {**old[0], **patch}
        else:
            out = store.insert_rows(TABLE, {"lesson_id": lesson_id, "course_id": row["course_id"], "teacher_id": row.get("teacher_id"),
                                            "lesson_at": row.get("started_at"), **patch})[0]
        return {"full": _out(out)}
    finally:
        lk.release()


@router.get("/lesson-fulls")
def list_fulls(user=Depends(accounts.current_user)):
    """정리본 목록 (새 것부터 60개). 교사는 맡은 반, 관리자는 전체. 수업 기록이 지워진 것도 나온다."""
    if user["role"] not in ("teacher", "admin"):
        _err(403, "forbidden")
    params = {"select": "id,lesson_id,course_id,lesson_at,title", "order": "lesson_at.desc", "limit": "60"}
    if user["role"] != "admin":
        ids = manage.course_ids_of(user["id"])
        if not ids:
            return {"fulls": []}
        params["course_id"] = f"in.({','.join(ids)})"
    rows = store.select(TABLE, params)
    names = lessons._course_names([r["course_id"] for r in rows])
    return {"fulls": [{"id": r["id"], "lesson_id": r.get("lesson_id"), "course_name": names.get(r["course_id"], ""),
                       "lesson_at": r.get("lesson_at"), "title": r.get("title") or ""} for r in rows]}


@router.get("/lesson-fulls/{fid}")
def get_one(fid: str, user=Depends(accounts.current_user)):
    return {"full": _out(_note(fid, user))}


class Topic(BaseModel):
    title: str = ""
    points: list[str] = []


class QA(BaseModel):
    q: str = ""
    a: str = ""


class Term(BaseModel):
    term: str = ""
    meaning: str = ""


class FullBody(BaseModel):
    title: str = ""
    topics: list[Topic] = []
    demo: list[str] = []
    qa: list[QA] = []
    terms: list[Term] = []
    homework: str = ""


@router.put("/lesson-fulls/{fid}")
def edit_full(fid: str, body: FullBody, user=Depends(accounts.current_user)):
    row = _note(fid, user)
    content = clean(body.model_dump())
    title = content.pop("title")
    if not title or not content["topics"]:
        _err(400, "lesson_summary_empty")
    now = lessons._now().isoformat()
    store.patch(TABLE, {"id": f"eq.{fid}"}, {"title": title, "content": content, "updated_at": now})
    return {"full": _out({**row, "title": title, "content": content, "updated_at": now})}


@router.delete("/lesson-fulls/{fid}")
def delete_full(fid: str, user=Depends(accounts.current_user)):
    _note(fid, user)
    store.delete(TABLE, {"id": f"eq.{fid}"})
    return {"ok": True}


# ---- PDF (10분짜리 내려받기 링크) ----

@router.post("/lesson-fulls/{fid}/links")
def pdf_link(fid: str, user=Depends(accounts.current_user)):
    import exam_paper as ep
    _note(fid, user)
    exp = int(time.time()) + ep.LINK_SECONDS
    return {"path": "/lesson-full-file?t=" + ep.sign({"k": "lesson_full", "f": fid, "exp": exp, "by": user["id"]}), "expires_at": exp}


@router.get("/lesson-full-file")
def pdf_file(t: str):
    from urllib.parse import quote
    import exam_paper as ep
    p = ep.unsign(t)
    if p.get("k") != "lesson_full" or not p.get("f"):
        _err(403, "bad_link")
    rows = store.select(TABLE, {"id": f"eq.{p['f']}", "select": "*", "limit": "1"})
    users = store.select("users", {"id": f"eq.{p.get('by')}", "select": "*", "limit": "1"})
    if not rows or not users or not lessons._can_teach(users[0], rows[0]["course_id"]):
        _err(403, "bad_link")
    out = _out(rows[0])
    day = meetings._kst(out["lesson_at"]).strftime("%Y-%m-%d")
    name = f"{day} {out['title'] or '수업'} 수업 정리본.pdf".replace("/", "-")
    return Response(pdf(out), media_type="application/pdf",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})


def overview(f):
    a = meetings._kst(f.get("lesson_at"))
    b = meetings._kst(f.get("ended_at")) if f.get("ended_at") else None
    when = f"{a:%Y-%m-%d}({meetings.WEEK[a.weekday()]}) {a:%H:%M}" + (f"~{b:%H:%M}" if b else "")
    return {"when": when, "minutes": max(1, round(int(f.get("seconds") or 0) / 60))}


def pdf(f):
    import io
    import exam_paper as ep
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    ep._fonts()
    W = A4[0] - 30 * mm
    navy, line, soft = colors.HexColor("#1E2A4A"), colors.HexColor("#C9D0DC"), colors.HexColor("#EEF1F6")
    base = ParagraphStyle("b", fontName="Nanum", fontSize=10, leading=15, wordWrap="CJK")
    bold = ParagraphStyle("bb", parent=base, fontName="NanumB")
    h2 = ParagraphStyle("h2", parent=base, fontName="NanumB", fontSize=12.5, leading=18, spaceBefore=9, spaceAfter=4, textColor=navy)
    small = ParagraphStyle("s", parent=base, fontSize=8, leading=11, textColor=colors.HexColor("#666666"))
    ind = ParagraphStyle("pt", parent=base, leftIndent=10)
    P = lambda t, st=base: Paragraph(ep._esc(str(t)).replace("\n", "<br/>"), st)  # noqa: E731
    grid = [("GRID", (0, 0), (-1, -1), 0.5, line), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    none = "수업에서 나오지 않음"
    ov = overview(f)
    title = f.get("title") or "수업"

    story = []
    t = Table([[P("수업 정리본", ParagraphStyle("t", parent=bold, fontSize=18, leading=24, textColor=colors.white))]], colWidths=[W])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), navy), ("TOPPADDING", (0, 0), (-1, -1), 8),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("LEFTPADDING", (0, 0), (-1, -1), 8),
                           ("LINEBELOW", (0, 0), (-1, -1), 3, colors.HexColor("#F07A1A"))]))
    story += [t, Spacer(1, 4 * mm)]

    story.append(P("1. 수업 개요", h2))
    rows = [[P("주제", bold), P(title)], [P("일시", bold), P(f"{ov['when']} ({ov['minutes']}분)")],
            [P("반", bold), P(f.get("course_name") or "-")], [P("교사", bold), P(f.get("teacher_name") or "-")]]
    ot = Table(rows, colWidths=[W * 0.16, W * 0.84])
    ot.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (0, -1), soft)]))
    story.append(ot)

    story.append(P("2. 주제별 내용", h2))
    for i, tp in enumerate(f.get("topics") or [], 1):
        story.append(P(f"{i}) {tp['title']}", bold))
        for pt in tp.get("points") or []:
            story.append(P(f"· {pt}", ind))
    if not f.get("topics"):
        story.append(P(none, small))

    story.append(P("3. 시연·실습", h2))
    for d in f.get("demo") or []:
        story.append(P(f"· {d}"))
    if not f.get("demo"):
        story.append(P(none, small))

    story.append(P("4. 질문과 답", h2))
    for i, x in enumerate(f.get("qa") or [], 1):
        story.append(P(f"Q{i}. {x['q']}", bold))
        story.append(P(f"A. {x['a']}", ind))
    if not f.get("qa"):
        story.append(P(none, small))

    story.append(P("5. 용어", h2))
    if f.get("terms"):
        rows = [[P("용어", bold), P("뜻", bold)]] + [[P(x["term"]), P(x["meaning"])] for x in f["terms"]]
        tt = Table(rows, colWidths=[W * 0.25, W * 0.75], repeatRows=1)
        tt.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (-1, 0), soft)]))
        story.append(tt)
    else:
        story.append(P(none, small))

    story.append(P("6. 과제·다음 수업", h2))
    story.append(P(f["homework"]) if f.get("homework") else P(none, small))
    story += [Spacer(1, 6 * mm), P("AI가 받아쓴 글로 정리한 수업 정리본이에요. 중요한 내용은 받아쓴 글과 한 번 더 확인해 주세요.", small)]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=f"{title} 수업 정리본")
    doc.build(story)
    return buf.getvalue()
