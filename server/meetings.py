"""회의 듣기 모드 (박사 승인 2026-12-07).

- 관리자·교사·행정 관리자가 회의를 받아쓰고, 끝나면 보고서(개요·참석자·목적·안건별 논의·결정 사항·할 일·다음 회의·보류)로 정리한다.
- 받아쓰기는 수업 듣기와 같은 길을 쓴다: 수업 기록 표(lessons)에 kind='meeting' 으로 한 줄,
  글자는 lesson_lines, 다시 잇기·글자 올리기·끝내기는 /lessons/{id}/key·lines·end 를 그대로 쓴다.
- 회의는 연 사람만 본다. 받아쓴 글과 보고서는 지울 때까지 보관한다. 녹음 파일은 저장하지 않는다.
- 보고서는 더 똑똑한 AI(Sonnet)로 만든다. 긴 회의는 10분씩 나눠 먼저 정리한 뒤 합쳐서 내용이 빠지지 않게 한다.
- 관리자 설정: 켜기/끄기(기본 켜짐), 한 사람당 한 달 회의 시간 한도(예시 20시간).
"""
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import lessons
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ROLES = ("teacher", "admin", "staff")
DEFAULT = {"on": True, "month_hours": 20}  # 한도는 예시 값 (관리자가 바꾼다)
MODEL = "claude-sonnet-5-5"
MIN_LINES = 3
CHUNK_S = 600          # 10분씩 나눠 먼저 정리
ONE_PASS_CHARS = 18000  # 이보다 짧으면 한 번에 정리
MAX_CHARS = 400000
# Sonnet 은 답을 쓰기 전에 생각하고, 그 생각도 max_tokens 에서 빠진다.
# 예전 6000/3000 은 생각하다 한도를 넘겨 보고서가 안 만들어졌다 (2026-12-11 고침).
FINAL_TOKENS = 16000
CHUNK_TOKENS = 8000
EFFORT = "medium"
_locks = {}
_guard = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def settings():
    return accounts._setting("meetings", DEFAULT)


def _need_role(user=Depends(accounts.current_user)):
    if user["role"] not in ROLES:
        _err(403, "forbidden")
    return user


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _lock(key):
    with _guard:
        return _locks.setdefault(key, threading.Lock())


def _txt(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def _month_used(uid):
    rows = store.select("lessons", {"teacher_id": f"eq.{uid}", "kind": "eq.meeting",
                                    "started_at": f"gte.{lessons._month_start().isoformat()}", "select": "seconds"})
    return sum(int(r.get("seconds") or 0) for r in rows)


def over_limit(uid):
    limit = int(settings().get("month_hours") or 0) * 3600
    return bool(limit) and _month_used(uid) >= limit


def _left(uid):
    limit = int(settings().get("month_hours") or 0) * 3600
    return max(0, limit - _month_used(uid)) if limit else None


def _names(s):
    return [n for n in (_txt(x, 20) for x in re.split(r"[,\n]", s or "")) if n][:30]


def _out(row):
    r = row.get("report") or None
    return {**lessons._out(row), "title": row.get("title") or "", "place": row.get("place") or "",
            "attendees": _names(row.get("attendees")), "has_report": bool(r and r.get("agenda") is not None),
            "report_title": (r or {}).get("title") or "", "text_edited_at": row.get("text_edited_at")}


def _mine(mid, user):
    row = lessons._get(mid)
    if row.get("kind") != "meeting" or row.get("teacher_id") != user["id"]:
        _err(403, "forbidden")
    return row


# ---- 시작·정보 ----

@router.get("/meetings/config")
def config(user=Depends(accounts.current_user)):
    s = settings()
    if user["role"] not in ROLES:
        return {"on": bool(s["on"]), "can": False, "active": None}
    live = store.select("lessons", {"teacher_id": f"eq.{user['id']}", "status": "eq.live", "kind": "eq.meeting",
                                    "select": "*", "order": "started_at.desc", "limit": "1"})
    return {"on": bool(s["on"]), "can": True, "month_hours": int(s.get("month_hours") or 0), "left_s": _left(user["id"]),
            "active": _out(live[0]) if live else None}


class Info(BaseModel):
    title: str = ""
    place: str = ""
    attendees: list[str] = []


class StartBody(Info):
    lang: str = "ko"


def _info(b: Info):
    return {"title": _txt(b.title, 80), "place": _txt(b.place, 60),
            "attendees": ", ".join(_names(", ".join(b.attendees)))}


@router.post("/meetings/start")
def start(body: StartBody, user=Depends(_need_role)):
    s = settings()
    if not s["on"]:
        _err(403, "meeting_off")
    if over_limit(user["id"]):
        _err(403, "lesson_month_limit", hours=int(s["month_hours"]))
    info = _info(body)
    stt = lessons._stt(body.lang, row={"kind": "meeting", **info})  # 열쇠를 못 받으면 회의를 만들지 않는다
    now = _now().isoformat()
    for old in store.select("lessons", {"teacher_id": f"eq.{user['id']}", "kind": "eq.meeting", "status": "eq.live", "select": "*"}):
        store.patch("lessons", {"id": f"eq.{old['id']}"}, {"status": "ended", "ended_at": old.get("last_at") or now})
    row = store.insert_rows("lessons", {"kind": "meeting", "course_id": None, "teacher_id": user["id"], "started_at": now,
                                        "last_at": now, "seconds": 0, "line_count": 0, "status": "live", **info})[0]
    return {"lesson": _out(row), "stt": stt}


@router.put("/meetings/{mid}/info")
def put_info(mid: str, body: Info, user=Depends(_need_role)):
    """제목·장소·참석자: 시작 전에 건너뛰었으면 회의 중이나 끝난 뒤에도 적는다."""
    row = _mine(mid, user)
    info = _info(body)
    store.patch("lessons", {"id": f"eq.{mid}"}, info)
    return _out({**row, **info})


@router.get("/meetings")
def list_meetings(user=Depends(_need_role)):
    rows = store.select("lessons", {"teacher_id": f"eq.{user['id']}", "kind": "eq.meeting", "select": "*",
                                    "order": "started_at.desc", "limit": "200"})
    return {"meetings": [_out(r) for r in rows]}


@router.get("/meetings/{mid}")
def get_meeting(mid: str, user=Depends(_need_role)):
    row = _mine(mid, user)
    lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{mid}", "select": "seq,at_s,speaker,text,orig_text,unsure", "order": "seq.asc"})
    return {"meeting": _out(row), "lines": lines, "report": _report_out(row)}


@router.delete("/meetings/{mid}")
def delete_meeting(mid: str, user=Depends(_need_role)):
    _mine(mid, user)
    store.delete("lessons", {"id": f"eq.{mid}"})
    return {"ok": True}


# ---- 회의 보고서 ----

RULES = """The transcript is automatic speech-to-text of a Korean staff meeting at a shipyard welding training center.
It may contain recognition mistakes: fix obvious ones from context. Never invent anything that was not said.
Speaker numbers ([말한 사람 1]) come from voice separation and may be imperfect. Use real names only when they were said or are in the attendee list.
Write in clear, formal Korean report style (개조식, e.g. "~하기로 함", "~필요"). Each item one short sentence. Skip greetings and small talk."""

CHUNK_SYSTEM = RULES + """
This is one part of a longer meeting. Reply with ONLY this JSON object:
{"agenda":[{"title":"이 부분에서 다룬 안건","points":["나온 의견·설명 요점"]}],"decisions":["정해진 것"],"actions":[{"task":"할 일","owner":"담당(말에 나오면)","due":"기한(말에 나오면)"}],"pending":["결론이 안 난 것"],"names":["말에 나온 사람 이름"],"next":"다음 회의 날짜·안건 (말에 나오면, 없으면 빈 글)"}"""

FINAL_SYSTEM = RULES + """
Make a clean meeting report. Reply with ONLY this JSON object:
{"title":"회의 제목 (20자 안팎)","purpose":"회의 목적 1~2문장","attendees":["참석자 이름"],"agenda":[{"title":"안건 이름","points":["논의 요점"]}],"decisions":["결정 사항"],"actions":[{"task":"할 일","owner":"담당","due":"기한"}],"next":"다음 회의 (날짜·안건, 말에 없으면 빈 글)","pending":["기타·보류: 결론 안 난 것"]}
- agenda: group by topic in meeting order, 1 to 8 agenda items, 2 to 6 points each. Merge the same topic discussed at different times.
- decisions: only things actually agreed. Empty list if none.
- actions: owner/due empty string when not said. Do not guess.
- attendees: from the given attendee list plus names clearly present in the talk."""


def _lines_text(lines):
    out, prev = [], None
    for ln in lines:
        mark = f"[말한 사람 {ln['speaker']}] " if ln.get("speaker") and ln["speaker"] != prev else ""
        prev = ln.get("speaker") or prev
        out.append(mark + ln["text"])
    return "\n".join(out)


def _chunks(lines):
    """at_s 로 10분씩 나눈다."""
    groups, cur, start = [], [], None
    for ln in lines:
        at = int(ln.get("at_s") or 0)
        if start is None:
            start = at
        if cur and at - start >= CHUNK_S:
            groups.append(cur)
            cur, start = [], at
        cur.append(ln)
    if cur:
        groups.append(cur)
    return groups


def _model():
    return os.environ.get("MEETING_MODEL") or MODEL


def _ask(system, text, max_tokens):
    import daily
    try:
        return daily._ask(_model(), system, text, max_tokens, timeout=240, effort=EFFORT)
    except RuntimeError as e:
        print("[meeting] 보고서 실패", str(e)[:200], flush=True)
        _err(502, "lesson_ai_failed")


def _clock(s):
    s = int(s or 0)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60:02d}:{s % 60:02d}"


def _head(row):
    import meeting_words
    names = _names(row.get("attendees"))
    return "\n".join(x for x in [
        f"회의 제목(적은 것): {row.get('title')}" if row.get("title") else "",
        f"참석자(적은 것): {', '.join(names)}" if names else "",
        meeting_words.report_hint(),  # 회의 단어장: 틀리게 적힌 말이 남아 있어도 보고서엔 맞는 말로
    ] if x)


def _clean(d, row):
    d = d if isinstance(d, dict) else {}
    lst = lambda v, n, k=20: [x for x in (_txt(i, n) for i in (v or []) if not isinstance(i, (dict, list))) if x][:k]  # noqa: E731
    agenda = []
    for a in d.get("agenda") or []:
        if isinstance(a, dict) and _txt(a.get("title"), 80):
            agenda.append({"title": _txt(a.get("title"), 80), "points": lst(a.get("points"), 400, 12)})
    actions = [{"task": _txt(a.get("task"), 200), "owner": _txt(a.get("owner"), 40), "due": _txt(a.get("due"), 40)}
               for a in (d.get("actions") or []) if isinstance(a, dict) and _txt(a.get("task"), 200)][:30]
    att = lst(d.get("attendees"), 20, 40)
    for n in _names(row.get("attendees")):
        if n not in att:
            att.insert(0, n)
    return {"title": _txt(d.get("title"), 80), "purpose": _txt(d.get("purpose"), 400), "attendees": att,
            "agenda": agenda[:12], "decisions": lst(d.get("decisions"), 400, 30), "actions": actions,
            "next": _txt(d.get("next"), 300), "pending": lst(d.get("pending"), 400, 20)}


def _make(row):
    lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{row['id']}", "select": "seq,at_s,speaker,text", "order": "seq.asc"})
    if len(lines) < MIN_LINES:
        _err(400, "lesson_short")
    head = _head(row)
    full = _lines_text(lines)
    if len(full) <= ONE_PASS_CHARS:
        src = f"{head}\n\n[받아쓴 글]\n{full}"
    else:
        parts = _chunks(lines)

        def one(i_part):
            i, part = i_part
            body = _lines_text(part)[: MAX_CHARS // max(1, len(parts))]
            frm, to = _clock(part[0].get("at_s")), _clock(part[-1].get("at_s"))
            return i, frm, to, daily_json(_ask(CHUNK_SYSTEM, f"{head}\n\n[회의 {frm}~{to} 부분]\n{body}", CHUNK_TOKENS))

        with ThreadPoolExecutor(max_workers=4) as ex:
            notes = sorted(ex.map(one, enumerate(parts)))
        import json
        src = head + "\n\n[10분씩 먼저 정리한 메모, 회의 순서대로]\n" + "\n".join(
            f"--- {frm}~{to} ---\n{json.dumps(n, ensure_ascii=False)}" for _, frm, to, n in notes)
    rep = _clean(_ask(FINAL_SYSTEM, src, FINAL_TOKENS), row)
    if not rep["agenda"] and not rep["decisions"]:
        _err(502, "lesson_ai_failed")
    return rep


def daily_json(d):
    return d if isinstance(d, dict) else {}


def _report_out(row):
    r = row.get("report")
    if not r or r.get("agenda") is None:
        return None
    return {**r, "made_at": row.get("report_at")}


@router.post("/meetings/{mid}/report")
def make_report(mid: str, user=Depends(_need_role)):
    """받아쓴 글로 보고서 만들기 (있으면 새로 만든다)."""
    row = _mine(mid, user)
    if row.get("status") == "live" and lessons._is_live(row):
        _err(409, "lesson_busy")
    lk = _lock(mid)
    if not lk.acquire(blocking=False):
        _err(409, "meeting_making")
    try:
        rep = _make(row)
        now = _now().isoformat()
        patch = {"report": rep, "report_at": now}
        if not row.get("title") and rep["title"]:
            patch["title"] = rep["title"]
        store.patch("lessons", {"id": f"eq.{mid}"}, patch)
        return {"report": {**rep, "made_at": now}, "meeting": _out({**row, **patch})}
    finally:
        lk.release()


class Agenda(BaseModel):
    title: str = ""
    points: list[str] = []


class Action(BaseModel):
    task: str = ""
    owner: str = ""
    due: str = ""


class ReportBody(BaseModel):
    title: str = ""
    purpose: str = ""
    attendees: list[str] = []
    agenda: list[Agenda] = []
    decisions: list[str] = []
    actions: list[Action] = []
    next: str = ""
    pending: list[str] = []


@router.put("/meetings/{mid}/report")
def edit_report(mid: str, body: ReportBody, user=Depends(_need_role)):
    row = _mine(mid, user)
    rep = _clean(body.model_dump(), {"attendees": ""})
    store.patch("lessons", {"id": f"eq.{mid}"}, {"report": rep})
    return {"report": {**rep, "made_at": row.get("report_at")}}


# ---- PDF (10분짜리 내려받기 링크) ----

@router.post("/meetings/{mid}/links")
def pdf_link(mid: str, user=Depends(_need_role)):
    import exam_paper as ep
    row = _mine(mid, user)
    if not _report_out(row):
        _err(400, "meeting_no_report")
    exp = int(time.time()) + ep.LINK_SECONDS
    return {"path": "/meeting-file?t=" + ep.sign({"k": "meeting", "m": mid, "exp": exp, "by": user["id"]}), "expires_at": exp}


@router.get("/meeting-file")
def pdf_file(t: str):
    from urllib.parse import quote
    import exam_paper as ep
    p = ep.unsign(t)
    if p.get("k") != "meeting" or not p.get("m"):
        _err(403, "bad_link")
    row = lessons._get(p["m"])
    if row.get("kind") != "meeting" or row.get("teacher_id") != p.get("by") or not _report_out(row):
        _err(403, "bad_link")
    rep = row["report"]
    day = _kst(row.get("started_at")).strftime("%Y-%m-%d")
    name = f"{day} {rep.get('title') or row.get('title') or '회의'} 회의 보고서.pdf".replace("/", "-")
    return Response(pdf(row, rep), media_type="application/pdf",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})


def _kst(iso):
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).astimezone(KST)
    except (TypeError, ValueError):
        return datetime.now(KST)


WEEK = "월화수목금토일"


def overview(row):
    """보고서 머리 (일시·시간·장소) — AI 가 아니라 기록에서."""
    a = _kst(row.get("started_at"))
    b = _kst(row.get("ended_at")) if row.get("ended_at") else None
    when = f"{a:%Y-%m-%d}({WEEK[a.weekday()]}) {a:%H:%M}" + (f"~{b:%H:%M}" if b else "")
    mins = max(1, round(int(row.get("seconds") or 0) / 60))
    return {"when": when, "minutes": mins, "place": row.get("place") or ""}


def pdf(row, rep):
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
    P = lambda t, st=base: Paragraph(ep._esc(str(t)).replace("\n", "<br/>"), st)  # noqa: E731
    grid = [("GRID", (0, 0), (-1, -1), 0.5, line), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    none = "회의에서 나오지 않음"
    ov = overview(row)
    title = rep.get("title") or row.get("title") or "회의"

    story = []
    t = Table([[P("회의 보고서", ParagraphStyle("t", parent=bold, fontSize=18, leading=24, textColor=colors.white))]], colWidths=[W])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), navy), ("TOPPADDING", (0, 0), (-1, -1), 8),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("LEFTPADDING", (0, 0), (-1, -1), 8),
                           ("LINEBELOW", (0, 0), (-1, -1), 3, colors.HexColor("#F07A1A"))]))
    story += [t, Spacer(1, 4 * mm)]

    story.append(P("1. 회의 개요", h2))
    rows = [[P("제목", bold), P(title)], [P("일시", bold), P(f"{ov['when']} ({ov['minutes']}분)")],
            [P("장소", bold), P(ov["place"] or "-")], [P("참석자", bold), P(", ".join(rep.get("attendees") or []) or "-")]]
    if rep.get("purpose"):
        rows.append([P("목적", bold), P(rep["purpose"])])
    ot = Table(rows, colWidths=[W * 0.16, W * 0.84])
    ot.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (0, -1), soft)]))
    story.append(ot)

    story.append(P("2. 안건별 논의", h2))
    if rep.get("agenda"):
        for i, a in enumerate(rep["agenda"], 1):
            story.append(P(f"{i}) {a['title']}", bold))
            for pt in a.get("points") or []:
                story.append(P(f"· {pt}", ParagraphStyle("pt", parent=base, leftIndent=10)))
    else:
        story.append(P(none, small))

    story.append(P("3. 결정 사항", h2))
    if rep.get("decisions"):
        for i, d in enumerate(rep["decisions"], 1):
            story.append(P(f"{i}. {d}"))
    else:
        story.append(P(none, small))

    story.append(P("4. 할 일", h2))
    if rep.get("actions"):
        rows = [[P("할 일", bold), P("담당", bold), P("기한", bold)]] + [
            [P(a["task"]), P(a.get("owner") or "-"), P(a.get("due") or "-")] for a in rep["actions"]]
        at = Table(rows, colWidths=[W * 0.6, W * 0.2, W * 0.2], repeatRows=1)
        at.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (-1, 0), soft)]))
        story.append(at)
    else:
        story.append(P(none, small))

    story.append(P("5. 다음 회의", h2))
    story.append(P(rep["next"]) if rep.get("next") else P(none, small))
    story.append(P("6. 기타·보류", h2))
    if rep.get("pending"):
        for d in rep["pending"]:
            story.append(P(f"· {d}"))
    else:
        story.append(P(none, small))
    story += [Spacer(1, 6 * mm), P("AI가 받아쓴 글로 정리한 보고서예요. 중요한 내용은 받아쓴 글과 한 번 더 확인해 주세요.", small)]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=f"{title} 회의 보고서")
    doc.build(story)
    return buf.getvalue()


# ---- 관리자 설정 ----

class MeetingSettings(BaseModel):
    on: bool = True
    month_hours: int = 20


@router.get("/manage/meetings")
def get_settings(user=Depends(_need_admin)):
    s = settings()
    rows = store.select("lessons", {"kind": "eq.meeting", "started_at": f"gte.{lessons._month_start().isoformat()}", "select": "seconds"})
    return {"on": bool(s["on"]), "month_hours": int(s.get("month_hours") or 0),
            "month_used_s": sum(int(r.get("seconds") or 0) for r in rows), "month_meetings": len(rows)}


@router.put("/manage/meetings")
def put_settings(body: MeetingSettings, user=Depends(_need_admin)):
    value = {"on": bool(body.on), "month_hours": max(0, min(int(body.month_hours), 300))}
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.meetings", "select": "key"}):
        store.patch("app_settings", {"key": "eq.meetings"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "meetings", "value": value}, returning=False)
    return value
