"""교사용 "헷갈린 것 보고" (박사 승인 2026-12-05, "추천대로 + 아이디어 모두").

수업마다 이미 쌓이는 자료를 모아 교사에게 "이 수업에서 교육생들이 헷갈린 것"으로 보여 준다.
- 자료: 자막의 "이 부분 모르겠어요" 표시, 복습 문제에서 반 이상이 틀린 문제, 수업 중 돌발 OX 에서 반 이상이 틀린 문제,
  수업 뒤 하루 동안 그 반 교육생이 웰디에게 물어본 질문(누가 물었는지는 안 보여 주고 사람 수만).
- 웰디(AI)는 같은 내용끼리 주제로 묶고 이름을 붙이기만 한다. 숫자와 이름은 서버가 직접 센다.
- 주제마다: 근거 숫자, 언어별 사람 수(한 언어에 몰리면 번역이 어려웠을 수 있다고 알림), [복습 OX 내기], [보충 설명 보내기].
- 맨 아래: 따로 봐 주면 좋은 교육생 (표시와 틀린 문제가 많은 교육생. 교사와 관리자만 본다).
- 다음 수업 시작 전 카드, 최근 7일 동안 계속 헷갈린 것 모아 보기.
- 보고는 lesson_reports 에 남는다 (수업 기록이 보관 기간이 지나 지워져도 만든 때의 모습으로 볼 수 있다).
"""
import json
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import daily
import lessons
import manage
import store

router = APIRouter()
# 아래 숫자는 모두 예시 값
TOPIC_MAX = 5          # 한 수업에서 보여 줄 주제 수
WRONG_RATE = 50        # 맞은 비율(%)이 이 이하면 "많이 틀린 문제"
MARK_NEAR = 200        # 표시끼리 이 글자 수 안이면 같은 곳으로 묶는다 (자막과 같음)
OX_AFTER_S = 600       # 수업이 끝난 뒤 이 시간 안에 낸 돌발 OX 도 그 수업 것으로 본다
TUTOR_HOURS = 24       # 수업 뒤 이 시간 동안 웰디에게 물어본 질문을 재료로 쓴다
TUTOR_MAX = 30
HELP_MIN = 3           # 표시 + 틀린 문제가 이만큼이면 "따로 봐 주면 좋은 교육생"
HELP_MAX = 5
LANG_MIN = 3           # 언어가 몰렸다고 볼 최소 사람 수
LANG_SHARE = 75        # 한 언어가 이 비율(%) 이상이면 몰린 것
WEEK_DAYS = 7
WEEK_THEMES = 5
CARD_DAYS = 14         # 다음 수업 시작 전 카드: 이 기간 안의 지난 수업만

_locks = {}
_guard = threading.Lock()


def _lock(key):
    with _guard:
        return _locks.setdefault(key, threading.Lock())


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _time(v):
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _txt(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def on():
    return bool(lessons.settings().get("report", True))


# ---- 자료 모으기 (숫자는 여기서 센다) ----

def _students(course_id):
    students, _ = manage._students_of(course_id)
    return {s["id"]: s["name"] for s in students if s.get("status") == "active"}


def _summary_of(lesson_id):
    rows = store.select("lesson_summaries", {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    return rows[0] if rows else None


def _evidence(lesson, summary, names):
    """→ (근거 {열쇠: 항목}, 교육생마다 {"marks","wrong"}, 자료 수).
    열쇠: m…=표시한 곳, q…=복습 문제, o…=돌발 OX, t…=웰디에게 한 질문. 항목의 users = 그 근거에 걸린 교육생."""
    items, per = {}, {}
    src = {"marks": 0, "mark_students": 0, "quiz_students": 0, "quiz_questions": 0, "ox": 0, "tutor": 0}

    def bump(uid, key):
        per.setdefault(uid, {"marks": 0, "wrong": 0})[key] += 1

    # 1) "이 부분 모르겠어요" 표시: 가까운 것끼리 묶는다
    try:
        rows = store.select("lesson_marks", {"lesson_id": f"eq.{lesson['id']}", "select": "user_id,at_s,pos,ko", "order": "pos.asc", "limit": "2000"})
    except Exception:  # noqa: BLE001
        rows = []
    groups = []
    for r in sorted((r for r in rows if r.get("user_id") in names), key=lambda r: r.get("pos") or 0):
        g = groups[-1] if groups else None
        if not g or (r.get("pos") or 0) - g["pos"] > MARK_NEAR:
            g = {"pos": r.get("pos") or 0, "at_s": r.get("at_s") or 0, "ko": "", "users": set()}
            groups.append(g)
        g["users"].add(r["user_id"])
        if len(r.get("ko") or "") >= len(g["ko"]):
            g["ko"] = r.get("ko") or ""
    for g in groups:
        if not g["ko"].strip():
            continue
        items[f"m{g['pos']}"] = {"type": "mark", "text": g["ko"].strip()[:400], "at_s": g["at_s"], "users": g["users"]}
        for uid in g["users"]:
            bump(uid, "marks")
    src["marks"] = sum(1 for k in items if k[0] == "m")
    src["mark_students"] = len({u for it in items.values() for u in it["users"]})

    # 2) 복습 문제: 맞은 비율이 낮은 문제
    if summary:
        qs = store.select("lesson_quiz_questions", {"summary_id": f"eq.{summary['id']}", "select": "id,seq,kind,question,choices,answer,model_answer,explanation",
                                                    "order": "seq.asc", "limit": "50"})
        answers = store.select("lesson_quiz_answers", {"summary_id": f"eq.{summary['id']}", "select": "question_id,user_id,correct,retry_day,retry_correct",
                                                       "limit": "5000"}) if qs else []
        answers = [a for a in answers if a["user_id"] in names]
        src["quiz_questions"] = len(qs)
        src["quiz_students"] = len({a["user_id"] for a in answers})
        by = {}
        for a in answers:
            by.setdefault(a["question_id"], []).append(a)
            if a.get("correct") is False:
                bump(a["user_id"], "wrong")
        for q in qs:
            graded = [a for a in by.get(q["id"], []) if a.get("correct") is not None]
            right = sum(1 for a in graded if a["correct"])
            if not graded or right * 100 > WRONG_RATE * len(graded):
                continue
            wrong = [a for a in graded if not a["correct"]]
            items[f"q{q['id']}"] = {"type": "quiz", "id": q["id"], "kind": q["kind"], "text": q["question"], "q": q,
                                    "answered": len(graded), "correct": right, "users": {a["user_id"] for a in wrong},
                                    "retry": sum(1 for a in wrong if a.get("retry_day")),
                                    "retry_correct": sum(1 for a in wrong if a.get("retry_correct"))}

    # 3) 수업 시간에 낸 돌발 OX
    start = _time(lesson.get("started_at"))
    end = _time(lesson.get("ended_at")) or (start + timedelta(seconds=int(lesson.get("seconds") or 0)) if start else None)
    if start and end:
        try:
            rows = store.select("live_ox", {"course_id": f"eq.{lesson['course_id']}", "started_at": f"gte.{start.isoformat()}",
                                            "select": "id,question,answer,started_at", "order": "started_at.asc", "limit": "200"})
            rows = [r for r in rows if (_time(r.get("started_at")) or end) <= end + timedelta(seconds=OX_AFTER_S)]
            got = store.select("live_ox_answers", {"quiz_id": f"in.({','.join(r['id'] for r in rows)})", "select": "quiz_id,user_id,correct",
                                                   "limit": "5000"}) if rows else []
        except Exception:  # noqa: BLE001
            rows, got = [], []
        by = {}
        for a in got:
            if a["user_id"] in names:
                by.setdefault(a["quiz_id"], []).append(a)
                if not a.get("correct"):
                    bump(a["user_id"], "wrong")
        for r in rows:
            ans = by.get(r["id"], [])
            if not ans:
                continue
            src["ox"] += 1
            right = sum(1 for a in ans if a.get("correct"))
            if right * 100 > WRONG_RATE * len(ans):
                continue
            items[f"o{r['id']}"] = {"type": "ox", "text": r.get("question") or "", "answer": r.get("answer"), "answered": len(ans),
                                    "correct": right, "users": {a["user_id"] for a in ans if not a.get("correct")}}

    # 4) 수업 뒤 하루 동안 웰디에게 물어본 질문
    if end and names:
        try:
            rows = store.select("tutor_messages", {"user_id": f"in.({','.join(names)})", "created_at": f"gte.{end.isoformat()}",
                                                   "select": "id,user_id,question,kind,created_at", "order": "created_at.asc", "limit": "300"})
        except Exception:  # noqa: BLE001
            rows = []
        until = end + timedelta(hours=TUTOR_HOURS)
        for r in rows:
            if (r.get("kind") or "") in ("offtopic", "limit", "failed", "blocked", "quiz") or not (r.get("question") or "").strip():
                continue
            if (_time(r.get("created_at")) or until) > until:
                continue
            items[f"t{r['id']}"] = {"type": "tutor", "text": _txt(r["question"], 200), "users": {r["user_id"]}}
            src["tutor"] += 1
            if src["tutor"] >= TUTOR_MAX:
                break
    return items, per, src


def _solid(items):
    """주제를 세울 수 있는 근거 (웰디 질문만으로는 주제를 만들지 않는다)."""
    return [k for k in items if k[0] != "t"]


def _langs(uids):
    """교육생의 앱 언어 (알림을 받으려고 휴대폰을 등록할 때의 언어. 등록 안 한 교육생은 모름)."""
    uids = sorted(uids)
    if not uids:
        return {}
    try:
        rows = store.select("push_tokens", {"user_id": f"in.({','.join(uids)})", "select": "user_id,lang,updated_at", "order": "updated_at.asc"})
    except Exception:  # noqa: BLE001
        return {}
    return {r["user_id"]: r.get("lang") or "ko" for r in rows}


# ---- 웰디가 주제로 묶기 ----

GROUP_SYSTEM = """You help a welding teacher at a shipyard technical training center see what trainees found confusing in one class.
You get evidence items, each with an id:
- m…: a place where trainees pressed "I don't understand" while reading live captions (text = what the teacher was saying then; it is automatic speech-to-text and may have mistakes)
- q…: a review quiz question that half or more of the trainees got wrong
- o…: a pop OX question during class that half or more got wrong
- t…: a question a trainee asked the AI tutor after class
Group the items into at most {n} topics by the welding idea they are about.
- Every m, q and o item must be in exactly one topic.
- Put a t item into a topic only when it is clearly about that topic's idea; otherwise leave it out. Never make a topic from t items alone.
- title: the idea in plain Korean, 20 characters or less (for example "언더컷이 생기는 까닭").
- tip: one short plain Korean sentence telling the teacher what to explain again. Use only what the evidence shows; never invent facts.
Reply with ONLY this JSON object:
{{"topics":[{{"title":"","tip":"","items":["m120","q…"]}}]}}"""


def _group(summary, items):
    """→ [{"title","tip","items":[열쇠]}]. 근거가 없으면 AI 를 부르지 않는다. 실패하면 RuntimeError."""
    import report
    solid = _solid(items)
    if not solid:
        return []
    # 긴 열쇠(uuid) 대신 짧은 번호를 준다
    short = {}
    for k in items:
        short[f"{k[0]}{len(short) + 1}"] = k
    lines = []
    for s, k in short.items():
        it = items[k]
        extra = f" ({it['correct']} of {it['answered']} correct)" if it["type"] in ("quiz", "ox") else f" ({len(it['users'])} trainees)" if it["type"] == "mark" else ""
        lines.append(f"{s}: {_txt(it['text'], 300)}{extra}")
    parts = []
    if summary:
        c = summary.get("content") or {}
        parts.append(f"Class topic: {summary.get('title') or ''}")
        if c.get("points"):
            parts.append("Key points of the class:\n" + "\n".join(f"- {p}" for p in c["points"]))
    parts.append("Evidence items:\n" + "\n".join(lines))
    out = daily._ask(report.model_name(), GROUP_SYSTEM.format(n=TOPIC_MAX), "\n\n".join(parts), 1500, timeout=90)
    used, topics = set(), []
    for t in (out.get("topics") or [])[:TOPIC_MAX]:
        if not isinstance(t, dict):
            continue
        keys = []
        for s in t.get("items") or []:
            k = short.get(str(s).strip())
            if k and k not in used:
                used.add(k)
                keys.append(k)
        if not any(k[0] != "t" for k in keys):
            for k in keys:
                used.discard(k)
            continue
        topics.append({"title": _txt(t.get("title"), 40), "tip": _txt(t.get("tip"), 200), "items": keys})
    if not topics:
        raise RuntimeError("lr_bad_reply")
    return topics


# ---- 보여 주기 ----

def _row(lesson_id):
    rows = store.select("lesson_reports", {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    return rows[0] if rows else None


def _notes_of(lesson_id):
    rows = store.select("lesson_notes", {"lesson_id": f"eq.{lesson_id}", "select": "id,topic_index,status,sent_at,created_at",
                                         "order": "created_at.asc", "limit": "100"})
    return {r["topic_index"]: {"id": r["id"], "status": r.get("status")} for r in rows if r.get("topic_index") is not None}


def _topic_out(index, title, tip, keys, items, names, langs, note):
    users = set()
    marks, quiz, ox, tutor = [], [], [], set()
    nm = lambda ids: sorted(names[u] for u in ids if u in names)
    for k in keys:
        it = items.get(k)
        if not it:
            continue
        if it["type"] == "tutor":
            tutor |= it["users"]
            continue
        users |= it["users"]
        if it["type"] == "mark":
            marks.append({"ko": it["text"], "at_s": it["at_s"], "count": len(it["users"]), "names": nm(it["users"])})
        elif it["type"] == "quiz":
            quiz.append({"id": it["id"], "kind": it["kind"], "question": it["text"], "answered": it["answered"], "correct": it["correct"],
                         "names": nm(it["users"]), "retry": it["retry"], "retry_correct": it["retry_correct"]})
        else:
            ox.append({"question": it["text"], "answered": it["answered"], "correct": it["correct"], "names": nm(it["users"])})
    if not (marks or quiz or ox):
        return None
    count = {}
    for u in users:
        if u in langs:
            count[langs[u]] = count.get(langs[u], 0) + 1
    by_lang = sorted(({"lang": k, "n": v} for k, v in count.items()), key=lambda x: (-x["n"], x["lang"]))
    known = sum(count.values())
    hint = None
    if by_lang and known >= LANG_MIN and by_lang[0]["n"] * 100 >= LANG_SHARE * known and by_lang[0]["lang"] != "ko" \
            and len(set(langs.values())) > 1:
        hint = by_lang[0]["lang"]
    marks.sort(key=lambda m: (-m["count"], m["at_s"]))
    return {"index": index, "title": title, "tip": tip, "students": len(users), "marks": marks, "quiz": quiz, "ox": ox,
            "tutor": len(tutor), "langs": by_lang, "lang_hint": hint, "note": note}


def _view(lesson, row, names, course_name=""):
    """지금 자료로 다시 센 보고 (묶음은 저장된 것). 묶음에 없는 새 근거는 '그 밖에'로."""
    summary = _summary_of(lesson["id"])
    items, per, src = _evidence(lesson, summary, names)
    langs = _langs(names)
    content = (row or {}).get("content") or {}
    notes = _notes_of(lesson["id"]) if row else {}
    topics, used = [], set()
    for i, t in enumerate(content.get("topics") or []):
        out = _topic_out(i, t.get("title") or "", t.get("tip") or "", t.get("items") or [], items, names, langs, notes.get(i))
        used |= set(t.get("items") or [])
        if out:
            topics.append(out)
    topics.sort(key=lambda t: (-t["students"], t["index"]))
    left = [k for k in _solid(items) if k not in used]
    if row and left:
        out = _topic_out(-1, "", "", left, items, names, langs, None)
        if out:
            topics.append(out)
    stats = (row or {}).get("stats") or {}
    answers = sum(it["answered"] for it in items.values() if it["type"] in ("quiz", "ox"))
    stale = bool(row) and (bool(left) or src["quiz_students"] > int(stats.get("quiz_students") or 0))
    help_ = sorted(({"name": names[u], "marks": v["marks"], "wrong": v["wrong"]} for u, v in per.items()
                    if u in names and v["marks"] + v["wrong"] >= HELP_MIN),
                   key=lambda x: (-(x["marks"] + x["wrong"]), x["name"]))[:HELP_MAX]
    evidence = len(_solid(items))
    return {"on": on(), "lesson_id": lesson["id"], "course_id": lesson["course_id"], "course_name": course_name,
            "lesson_at": lesson.get("started_at"), "title": (summary or {}).get("title") or (row or {}).get("title") or "",
            "made": bool(row), "made_at": (row or {}).get("updated_at"), "stale": stale, "kept": False,
            "sources": {**src, "students": len(names), "answers": answers}, "evidence": evidence,
            "thin": evidence > 0 and src["mark_students"] + src["quiz_students"] < 3,
            "topics": topics, "help": help_, "help_min": HELP_MIN, "has_summary": bool(summary), "summary_sent": (summary or {}).get("status") == "sent"}


def _ctx(lesson_id, user):
    """→ (수업 행 또는 None, 보고 행 또는 None). 수업 기록이 지워졌으면 저장된 보고로 권한을 본다."""
    rows = store.select("lessons", {"id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    row = _row(lesson_id)
    course = rows[0]["course_id"] if rows else (row or {}).get("course_id")
    if not course:
        _err(404, "lesson_not_found")
    if not lessons._can_teach(user, course):
        _err(403, "forbidden")
    return (rows[0] if rows else None), row


def _show(lesson, row):
    if lesson:
        name = lessons._course_names([lesson["course_id"]]).get(lesson["course_id"], "")
        return _view(lesson, row, _students(lesson["course_id"]), name)
    snap = dict(row.get("snapshot") or {})   # 수업 기록이 지워진 뒤: 만든 때의 모습 그대로
    notes = _notes_of(row["lesson_id"])
    for t in snap.get("topics") or []:
        t["note"] = notes.get(t.get("index"))
    return {**snap, "on": on(), "made": True, "stale": False, "kept": True}


@router.get("/lessons/{lesson_id}/report")
def get_report(lesson_id: str, user=Depends(accounts.current_user)):
    """교사: 이 수업의 헷갈린 것 보고. 아직 안 만들었으면 made=false 와 자료 수만 준다."""
    lesson, row = _ctx(lesson_id, user)
    return _show(lesson, row)


@router.post("/lessons/{lesson_id}/report")
def make_report(lesson_id: str, user=Depends(accounts.current_user)):
    """교사: 지금까지 쌓인 자료를 주제로 묶어 보고를 만든다 (다시 누르면 다시 정리)."""
    lesson, row = _ctx(lesson_id, user)
    if not on():
        _err(403, "lr_off")
    if not lesson:
        _err(409, "lr_kept")
    if lesson.get("status") == "live" and lessons._is_live(lesson):
        _err(409, "lesson_busy")
    names = _students(lesson["course_id"])
    with _lock(lesson_id):
        summary = _summary_of(lesson_id)
        items, _, src = _evidence(lesson, summary, names)
        try:
            topics = _group(summary, items)
        except RuntimeError as e:
            print("[lesson-report] 묶기 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
        now = _now().isoformat()
        new = {"lesson_id": lesson_id, "course_id": lesson["course_id"], "summary_id": (summary or {}).get("id"),
               "title": (summary or {}).get("title") or "", "lesson_at": lesson.get("started_at"),
               "content": {"topics": topics}, "stats": {"quiz_students": src["quiz_students"], "keys": sorted(items)}, "updated_at": now}
        if row:
            store.patch("lesson_reports", {"lesson_id": f"eq.{lesson_id}"}, new)
            # 다시 정리하면 주제 번호가 바뀐다: 아직 안 보낸 보충 설명은 지우고, 보낸 것은 주제에서 뗀다
            store.delete("lesson_notes", {"lesson_id": f"eq.{lesson_id}", "status": "eq.draft"})
            store.patch("lesson_notes", {"lesson_id": f"eq.{lesson_id}"}, {"topic_index": None})
        else:
            store.insert_rows("lesson_reports", {**new, "snapshot": {}, "created_at": now}, returning=False)
        out = _show(lesson, {**(row or {}), **new})
        store.patch("lesson_reports", {"lesson_id": f"eq.{lesson_id}"}, {"snapshot": out})
    return out


# ---- 주제마다: 복습 OX 내기 ----

def _topic(lesson_id, index, user):
    """→ (수업, 보고, 저장된 주제, 요약, 근거). 수업 기록이 남아 있을 때만."""
    lesson, row = _ctx(lesson_id, user)
    if not on():
        _err(403, "lr_off")
    if not lesson:
        _err(409, "lr_kept")
    topics = ((row or {}).get("content") or {}).get("topics") or []
    if not row or not 0 <= index < len(topics):
        _err(404, "not_found")
    summary = _summary_of(lesson_id)
    items, _, _ = _evidence(lesson, summary, _students(lesson["course_id"]))
    return lesson, row, topics[index], summary, items


def _material(topic, summary, items):
    """주제 하나의 근거를 글로 (OX·보충 설명을 만들 때 AI 에게 준다)."""
    parts = [f"Idea trainees were confused about: {topic.get('title') or ''}"]
    if topic.get("tip"):
        parts.append(f"What to explain again: {topic['tip']}")
    c = (summary or {}).get("content") or {}
    if c.get("points"):
        parts.append("Key points of the class:\n" + "\n".join(f"- {p}" for p in c["points"]))
    if c.get("terms"):
        parts.append("Terms explained in class:\n" + "\n".join(f"- {t['term']}: {t['meaning']}" for t in c["terms"]))
    said, asked = [], []
    for k in topic.get("items") or []:
        it = items.get(k)
        if not it:
            continue
        if it["type"] == "mark":
            said.append(f"- {it['text']}")
        elif it["type"] == "quiz":
            q = it["q"]
            ans = ("O" if q.get("answer") == 0 else "X") if q["kind"] == "ox" else \
                (q.get("choices") or [""] * 4)[q.get("answer") or 0] if q["kind"] == "mc" else q.get("model_answer") or ""
            asked.append(f"- Q: {q['question']} / Correct answer: {ans} / Why: {q.get('explanation') or ''}")
        elif it["type"] == "ox":
            asked.append(f"- OX: {it['text']} / Correct answer: {'O' if it.get('answer') == 0 else 'X'}")
    if said:
        parts.append("What the teacher said at the places trainees marked (automatic transcript):\n" + "\n".join(said))
    if asked:
        parts.append("Questions many trainees got wrong:\n" + "\n".join(asked))
    return "\n\n".join(parts)


@router.post("/lessons/{lesson_id}/report/topics/{index}/ox")
def topic_ox(lesson_id: str, index: int, user=Depends(accounts.current_user)):
    """교사: 이 주제의 OX 를 돌발 OX 로 반에 낸다. 복습 문제에 OX 가 있으면 그것을, 없으면 하나 새로 만든다."""
    import live
    lesson, _, topic, summary, items = _topic(lesson_id, index, user)
    if not live._members(lesson["course_id"]):
        _err(400, "live_no_students")
    out = [{"id": None, "book_id": None, "kind": "ox", "question": it["q"]["question"], "answer": it["q"]["answer"],
            "explanation": it["q"].get("explanation") or "", "page": None, "translations": {}}
           for it in (items.get(k) for k in topic.get("items") or []) if it and it["type"] == "quiz" and it["kind"] == "ox"][:3]
    made = False
    if not out:
        try:
            qs = live.make_ox(_material(topic, summary, items), topic.get("title") or "", 1)
        except RuntimeError as e:
            print("[lesson-report] OX 만들기 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
        if not qs:
            _err(502, "lesson_ai_failed")
        out = [{**q, "id": None, "book_id": None, "page": None, "translations": {}} for q in qs]
        made = True
    live.start_quiz(lesson["course_id"], user, out[0], live.DEFAULT_SECONDS, 0, rest=out[1:])
    return {"count": len(out), "question": out[0]["question"], "made": made}


# ---- 주제마다: 보충 설명 보내기 ----

NOTE_SYSTEM = """You are Weldy, a study helper for welding trainees at a shipyard technical training center. Many trainees are foreign workers.
The teacher found that trainees were confused about one idea from a class. Write a short extra explanation of that idea for the trainees.
- Plain, short Korean sentences. 3 to 4 sentences. No greetings.
- Use only facts shown in the material (class key points, what the teacher said, questions with their correct answers). Never invent facts or numbers.
Reply with ONLY this JSON object: {"body":""}"""
NOTE_TR_SYSTEM = """Translate this short welding explanation for a foreign welding trainee from Korean into {lang}.
Keep it plain and short. Keep technical abbreviations (GTAW, SMAW, HAZ...) and numbers/units as they are.
Reply with ONLY this JSON object: {{"title":"","body":""}}"""
NOTE_MAX = 1200
NSEL = "id,lesson_id,course_id,teacher_id,topic_index,title,lesson_title,body,translations,status,sent_at,created_at"


def _note_out(n, names=None, lang="ko"):
    tr = (n.get("translations") or {}).get(lang) if lang != "ko" else None
    return {"id": n["id"], "lesson_id": n.get("lesson_id"), "course_name": (names or {}).get(n["course_id"], ""),
            "title": (tr or n).get("title") or n.get("title") or "", "lesson_title": n.get("lesson_title") or "",
            "body": (tr or n).get("body") or "", "status": n.get("status"), "sent_at": n.get("sent_at"),
            "created_at": n.get("created_at"), "translated": bool(tr)}


def _note(nid):
    rows = store.select("lesson_notes", {"id": f"eq.{nid}", "select": NSEL, "limit": "1"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _my_note(nid, user):
    n = _note(nid)
    if not lessons._can_teach(user, n["course_id"]):
        _err(403, "forbidden")
    return n


@router.post("/lessons/{lesson_id}/report/topics/{index}/note")
def topic_note(lesson_id: str, index: int, user=Depends(accounts.current_user)):
    """교사: 이 주제의 보충 설명 글을 웰디가 만든다 (아직 안 보냄. 교사가 고친 뒤 보낸다). 이미 있으면 그것을 준다."""
    import report
    lesson, _, topic, summary, items = _topic(lesson_id, index, user)
    with _lock(("note", lesson_id, index)):
        old = store.select("lesson_notes", {"lesson_id": f"eq.{lesson_id}", "topic_index": f"eq.{index}", "select": NSEL, "limit": "1"})
        if old:
            return {"note": _note_out(old[0])}
        try:
            out = daily._ask(report.model_name(), NOTE_SYSTEM, _material(topic, summary, items), 800, timeout=60)
        except RuntimeError as e:
            print("[lesson-report] 보충 설명 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
        body = str(out.get("body") or "").strip()[:NOTE_MAX]
        if not body:
            _err(502, "lesson_ai_failed")
        n = {"id": str(uuid.uuid4()), "lesson_id": lesson_id, "course_id": lesson["course_id"], "teacher_id": user["id"],
             "topic_index": index, "title": topic.get("title") or "", "lesson_title": (summary or {}).get("title") or "",
             "body": body, "translations": {}, "status": "draft", "sent_at": None, "created_at": _now().isoformat()}
        store.insert_rows("lesson_notes", [n], returning=False)
    return {"note": _note_out(n)}


class NoteBody(BaseModel):
    title: str = ""
    body: str = ""


@router.put("/lesson-notes/{nid}")
def edit_note(nid: str, body: NoteBody, user=Depends(accounts.current_user)):
    """교사: 보충 설명 고치기 (보내기 전에만). 고치면 번역은 지운다."""
    n = _my_note(nid, user)
    if n.get("status") == "sent":
        _err(409, "lr_note_sent")
    title, text = _txt(body.title, 60), body.body.strip()[:NOTE_MAX]
    if not title or not text:
        _err(400, "lr_note_empty")
    store.patch("lesson_notes", {"id": f"eq.{nid}"}, {"title": title, "body": text, "translations": {}})
    return {"note": _note_out({**n, "title": title, "body": text, "translations": {}})}


@router.post("/lesson-notes/{nid}/send")
def send_note(nid: str, user=Depends(accounts.current_user)):
    """교사: 보충 설명을 반 교육생에게 보낸다 (수업 요약 목록 위에 보이고 휴대폰 알림이 간다)."""
    n = _my_note(nid, user)
    if not on():
        _err(403, "lr_off")
    if n.get("status") != "sent":
        now = _now().isoformat()
        store.patch("lesson_notes", {"id": f"eq.{nid}"}, {"status": "sent", "sent_at": now})
        n = {**n, "status": "sent", "sent_at": now}
        try:
            import push
            ids = list(_students(n["course_id"]))
            push.send(ids, "lesson_note", name=n.get("title") or "", data={"id": nid})
            import inbox
            inbox.add(ids, "lesson_note", nid, n.get("title") or "")
        except Exception as e:  # noqa: BLE001
            print("[lesson-report] 알림 실패", str(e)[:150], flush=True)
    return {"note": _note_out(n)}


@router.delete("/lesson-notes/{nid}")
def delete_note(nid: str, user=Depends(accounts.current_user)):
    _my_note(nid, user)
    store.delete("lesson_notes", {"id": f"eq.{nid}"})
    return {"ok": True}


@router.get("/lesson-notes")
def list_notes(lang: str = "ko", user=Depends(accounts.current_user)):
    """교육생: 우리 반에 온 보충 설명 (새 것부터 20개). 제목만 (그 언어로 번역해 둔 것이 있으면 번역된 제목)."""
    ids = manage.course_ids_of(user["id"])
    if not ids or not on():
        return {"notes": []}
    rows = store.select("lesson_notes", {"course_id": f"in.({','.join(ids)})", "status": "eq.sent",
                                         "select": "id,course_id,title,lesson_title,translations,sent_at", "order": "sent_at.desc", "limit": "20"})
    return {"notes": [{"id": r["id"], "title": ((r.get("translations") or {}).get(lang) or {}).get("title") or r.get("title") or "", "lesson_title": r.get("lesson_title") or "", "sent_at": r.get("sent_at")}
                      for r in rows]}


def _note_translated(n, lang):
    """보충 설명을 그 언어로 (없으면 한 번 만들어 저장). 실패하면 한국어 그대로."""
    import glossary
    import report
    if (n.get("translations") or {}).get(lang):
        return n
    with _lock(("note-tr", n["id"], lang)):
        fresh = _note(n["id"])
        if (fresh.get("translations") or {}).get(lang):
            return fresh
        text = json.dumps({"title": fresh.get("title") or "", "body": fresh.get("body") or ""}, ensure_ascii=False)
        try:
            out = daily._ask(report.model_name(), NOTE_TR_SYSTEM.format(lang=daily.LANG_NAMES[lang]) + glossary.hint(lang, text), text, 1500, timeout=60)
        except Exception as e:  # noqa: BLE001
            print("[lesson-report] 번역 실패", str(e)[:200], flush=True)
            return fresh
        body = str(out.get("body") or "").strip()[:NOTE_MAX * 2]
        if not body:
            return fresh
        tr = {**(fresh.get("translations") or {}), lang: {"title": _txt(out.get("title"), 120) or fresh.get("title") or "", "body": body}}
        store.patch("lesson_notes", {"id": f"eq.{n['id']}"}, {"translations": tr})
        return {**fresh, "translations": tr}


@router.get("/lesson-notes/{nid}")
def get_note(nid: str, lang: str = "ko", user=Depends(accounts.current_user)):
    """보충 설명 하나. 교육생은 보낸 것만 자기 언어로, 교사는 안 보낸 것도 (한국어)."""
    n = _note(nid)
    teach = lessons._can_teach(user, n["course_id"])
    if not teach and (n.get("status") != "sent" or n["course_id"] not in manage.course_ids_of(user["id"])):
        _err(403, "forbidden")
    names = lessons._course_names([n["course_id"]])
    if lang != "ko" and lang in daily.LANG_NAMES and n.get("status") == "sent":
        return {"note": _note_out(_note_translated(n, lang), names, lang)}
    return {"note": _note_out(n, names)}


# ---- 다음 수업 시작 전 카드 ----

@router.get("/lesson-reports/card")
def report_card(course_id: str, user=Depends(accounts.current_user)):
    """교사 수업 듣기 화면: 이 반의 가장 최근에 끝난 수업에서 헷갈린 것 (보고를 만들었으면 주제 이름, 아니면 자료가 있는지)."""
    if not lessons._can_teach(user, course_id):
        _err(403, "forbidden")
    if not on():
        return {"card": None}
    since = (_now() - timedelta(days=CARD_DAYS)).isoformat()
    try:
        rows = store.select("lessons", {"course_id": f"eq.{course_id}", "status": "eq.ended", "started_at": f"gte.{since}",
                                        "select": "id,started_at,line_count", "order": "started_at.desc", "limit": "1"})
        if not rows:
            return {"card": None}
        lesson = rows[0]
        row = _row(lesson["id"])
        if row:
            titles = [t["title"] for t in (row.get("snapshot") or {}).get("topics") or [] if t.get("title")][:3]
            if not titles:
                return {"card": None}
            return {"card": {"lesson_id": lesson["id"], "lesson_at": lesson.get("started_at"), "made": True, "topics": titles}}
        marks = store.select("lesson_marks", {"lesson_id": f"eq.{lesson['id']}", "select": "id", "limit": "1"})
        summary = _summary_of(lesson["id"])
        answers = store.select("lesson_quiz_answers", {"summary_id": f"eq.{summary['id']}", "correct": "eq.false", "select": "question_id",
                                                       "limit": "1"}) if summary else []
    except Exception as e:  # noqa: BLE001
        print("[lesson-report] 카드 실패", str(e)[:150], flush=True)
        return {"card": None}
    if not marks and not answers:
        return {"card": None}
    return {"card": {"lesson_id": lesson["id"], "lesson_at": lesson.get("started_at"), "made": False, "topics": []}}


# ---- 최근 7일 동안 계속 헷갈린 것 ----

WEEK_SYSTEM = """You help a welding teacher see which ideas trainees kept finding confusing across several classes of one course in the last week.
You get the confusing topics found in each class, each with an id like "2.1" (class number . topic number).
Merge topics that are about the same welding idea into themes (at most {n}). A theme may hold topics from one class or from several.
- Every topic id must be in exactly one theme.
- title: the idea in plain Korean, 20 characters or less.
- tip: one short plain Korean sentence telling the teacher what to go over again. Use only what the topics show.
Reply with ONLY this JSON object:
{{"themes":[{{"title":"","tip":"","topics":["1.0","2.1"]}}]}}"""


def _week_reports(course_id):
    since = (_now() - timedelta(days=WEEK_DAYS)).isoformat()
    rows = store.select("lesson_reports", {"course_id": f"eq.{course_id}", "lesson_at": f"gte.{since}",
                                           "select": "lesson_id,title,lesson_at,snapshot,updated_at", "order": "lesson_at.asc", "limit": "40"})
    out = []
    for r in rows:
        topics = [t for t in (r.get("snapshot") or {}).get("topics") or [] if t.get("title")]
        if topics:
            out.append({**r, "topics": topics})
    return out


def _week_sig(reports):
    return [f"{r['lesson_id']}:{r.get('updated_at')}" for r in reports]


def _week_out(course_id, row, reports):
    content = (row or {}).get("content") or {}
    return {"on": on(), "course_id": course_id, "days": WEEK_DAYS, "lessons": len(reports), "made": bool(row and content.get("themes")),
            "made_at": (row or {}).get("updated_at"), "stale": bool(row) and (row.get("stats") or {}).get("sig") != _week_sig(reports),
            "themes": content.get("themes") or []}


@router.get("/lesson-reports/week")
def week_report(course_id: str, user=Depends(accounts.current_user)):
    """교사: 이 반에서 최근 7일 동안 여러 수업에 걸쳐 헷갈린 것."""
    if not lessons._can_teach(user, course_id):
        _err(403, "forbidden")
    rows = store.select("lesson_week_reports", {"course_id": f"eq.{course_id}", "select": "*", "limit": "1"})
    return _week_out(course_id, rows[0] if rows else None, _week_reports(course_id))


class WeekBody(BaseModel):
    course_id: str


@router.post("/lesson-reports/week")
def make_week_report(body: WeekBody, user=Depends(accounts.current_user)):
    """교사: 최근 7일의 보고를 모아 주제를 합친다 (보고가 2개 이상 있어야 한다)."""
    import report
    course_id = body.course_id
    if not lessons._can_teach(user, course_id):
        _err(403, "forbidden")
    if not on():
        _err(403, "lr_off")
    with _lock(("week", course_id)):
        reports = _week_reports(course_id)
        if len(reports) < 2:
            _err(400, "lr_week_few")
        ids, lines = {}, []
        for i, r in enumerate(reports, 1):
            lines.append(f"Class {i}: {r.get('title') or ''}")
            for j, t in enumerate(r["topics"]):
                ids[f"{i}.{j}"] = (r, t)
                lines.append(f"  {i}.{j}: {t['title']} ({t.get('students') or 0} trainees). {t.get('tip') or ''}")
        try:
            out = daily._ask(report.model_name(), WEEK_SYSTEM.format(n=WEEK_THEMES), "\n".join(lines), 1500, timeout=90)
        except RuntimeError as e:
            print("[lesson-report] 한 주 모으기 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
        used, themes = set(), []
        for th in (out.get("themes") or [])[:WEEK_THEMES]:
            if not isinstance(th, dict):
                continue
            got = []
            for s in th.get("topics") or []:
                s = str(s).strip()
                if s in ids and s not in used:
                    used.add(s)
                    got.append(ids[s])
            if not got:
                continue
            lessons_n = len({r["lesson_id"] for r, _ in got})
            themes.append({"title": _txt(th.get("title"), 40), "tip": _txt(th.get("tip"), 200), "lessons": lessons_n,
                           "students": max(int(t.get("students") or 0) for _, t in got),
                           "items": [{"lesson_id": r["lesson_id"], "lesson_title": r.get("title") or "", "lesson_at": r.get("lesson_at"),
                                      "topic": t["title"], "students": int(t.get("students") or 0)} for r, t in got]})
        if not themes:
            _err(502, "lesson_ai_failed")
        themes.sort(key=lambda t: (-t["lessons"], -t["students"]))
        now = _now().isoformat()
        row = {"course_id": course_id, "content": {"themes": themes}, "stats": {"sig": _week_sig(reports)}, "updated_at": now}
        store.upsert("lesson_week_reports", [row], on_conflict="course_id")
    return _week_out(course_id, row, reports)
