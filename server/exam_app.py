"""평가 E4: 앱으로 시험 보기 (박사 승인 2026-11-29, SQL step27-exam-app.sql).

- 교사: 확정한 시험을 '앱 시험 시작' → 입장 코드 4자리와 끝나는 시각(서버 시간)이 정해진다. 시간 연장, 끝내기.
  감독 화면은 교육생마다 들어옴·푼 문항 수·제출·앱 나간 횟수·마지막 저장 시각을 보여 준다.
- 교육생: 홈의 시험 카드 → 코드 입력 → 형(A/B)은 반 명단 순서로 번갈아 정해진다. 정답·해설은 보내지 않는다.
  답은 고를 때마다 자동 저장, 앱을 나가면 기록(교사가 판단), 시간이 끝나면 저장된 답으로 자동 제출.
- 제출하면 OX·4지선다·단답형은 바로 채점, 서술형은 교사가 점수 입력 화면에서 넣을 때까지 0점 (다음 단계에서 AI 예비 채점).
  점수는 종이 시험과 같은 결과표(exam_results, mode='app')와 평가표에 들어간다.
- 끝나는 시각 뒤 30초까지는 저장·제출을 받는다 (전송 지연). 그 뒤 남은 응시는 다음에 누군가 읽을 때 자동 제출한다.
"""
import random
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import exam as ex
import exam_paper as ep
import manage
import ratelimit
import store

router = APIRouter()
GRACE = 30


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _utc():
    return datetime.now(timezone.utc)


def _iso(d):
    return d.isoformat() if d else None


def _ts(v):
    if not v:
        return None
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    s = str(v).replace("Z", "+00:00")
    d = datetime.fromisoformat(s)
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _row(exam_id, uid):
    r = store.select("exam_results", {"exam_id": f"eq.{exam_id}", "user_id": f"eq.{uid}", "select": "*"})
    return r[0] if r else None


def _time_over(exam, now=None):
    end = _ts(exam.get("app_ends_at"))
    return exam.get("app_status") != "open" or not end or (now or _utc()) > end + timedelta(seconds=GRACE)


def _finalize(exam, qs, row):
    """저장된 답(A형 번호)으로 채점하고 제출 처리."""
    saved, marks, raw, mx, score = ep.grade(exam, qs, "A", row.get("answers") or {}, row.get("marks") or {})
    now = _utc()
    store.patch("exam_results", {"exam_id": f"eq.{exam['id']}", "user_id": f"eq.{row['user_id']}"}, {
        "answers": saved, "marks": marks, "raw_score": raw, "max_score": mx, "score": score,
        "submitted_at": _iso(now), "updated_at": _iso(now)})
    ep._apply_score(exam, row["user_id"], score, None)
    return marks, raw, mx, score


def sweep(exam):
    """끝나는 시각(+30초)이 지났으면 시험을 끝내고, 제출 안 한 응시는 저장된 답으로 제출."""
    if exam.get("app_status") != "open" or not _time_over(exam):
        return exam
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"app_status": "ended"})
    exam = dict(exam, app_status="ended")
    _submit_all(exam)
    return exam


def _submit_all(exam):
    rows = [r for r in store.select("exam_results", {"exam_id": f"eq.{exam['id']}", "select": "*"})
            if r.get("mode") == "app" and not r.get("submitted_at")]
    if rows:
        qs = ex._questions(exam["id"])
        for r in rows:
            _finalize(exam, qs, r)


def _locked(eid, user):
    e = ex._exam(eid)
    ex._guard(user, e)
    if e["status"] != "locked":
        _err(409, "ex_not_locked")
    return sweep(e)


# ---- 교사 ----

class StartBody(BaseModel):
    minutes: int | None = None


@router.post("/exams/{eid}/app/start")
def app_start(eid: str, body: StartBody, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    if e.get("app_status") == "open":
        _err(409, "ex_app_open")
    minutes = body.minutes or e.get("minutes") or 60
    if not 1 <= minutes <= 300:
        _err(400, "ex_bad_minutes")
    now = _utc()
    code = f"{random.SystemRandom().randint(0, 9999):04d}"
    store.patch("exams", {"id": f"eq.{e['id']}"}, {"app_status": "open", "app_code": code, "app_started_at": _iso(now),
                                                   "app_ends_at": _iso(now + timedelta(minutes=minutes))})
    return {"ok": True, "code": code}


class ExtendBody(BaseModel):
    minutes: int = 5


@router.post("/exams/{eid}/app/extend")
def app_extend(eid: str, body: ExtendBody, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    if e.get("app_status") != "open":
        _err(409, "ex_app_closed")
    if not 1 <= body.minutes <= 60:
        _err(400, "ex_bad_minutes")
    end = max(_ts(e["app_ends_at"]), _utc()) + timedelta(minutes=body.minutes)
    store.patch("exams", {"id": f"eq.{e['id']}"}, {"app_ends_at": _iso(end)})
    return {"ok": True, "ends_at": _iso(end)}


@router.post("/exams/{eid}/app/end")
def app_end(eid: str, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    if e.get("app_status") != "open":
        _err(409, "ex_app_closed")
    now = _utc()
    store.patch("exams", {"id": f"eq.{e['id']}"}, {"app_status": "ended", "app_ends_at": _iso(now)})
    _submit_all(dict(e, app_status="ended"))
    return {"ok": True}


@router.get("/exams/{eid}/app/monitor")
def app_monitor(eid: str, user=Depends(accounts.current_user)):
    """감독 화면: 교육생마다 상태 (none 안 들어옴 / doing 응시 중 / done 제출 / paper 종이 결과 있음)."""
    e = _locked(eid, user)
    qs = ex._questions(e["id"])
    students = sorted(ex.exam_students(e), key=lambda s: s.get("name") or "")
    res = {r["user_id"]: r for r in store.select("exam_results", {"exam_id": f"eq.{e['id']}", "select": "*"})}
    shorts = [q["id"] for q in qs if q["kind"] == "short"]
    out = []
    for s in students:
        r = res.get(s["id"])
        if not r:
            state = "none"
        elif r.get("mode") != "app":
            state = "paper"
        else:
            state = "done" if r.get("submitted_at") else "doing"
        ans = (r or {}).get("answers") or {}
        out.append({"id": s["id"], "name": s["name"], "state": state, "form": (r or {}).get("form"),
                    "answered": sum(1 for q in qs if str(ans.get(q["id"], "")).strip() != ""),
                    "leaves": (r or {}).get("leaves") or 0, "seen_at": (r or {}).get("seen_at"),
                    "started_at": (r or {}).get("started_at"), "submitted_at": (r or {}).get("submitted_at"),
                    "score": (r or {}).get("score") if state in ("done", "paper") else None,
                    "to_mark": len(shorts) if state == "done" and not (r or {}).get("graded_by") else 0})
    return {"exam": {"id": e["id"], "title": e["title"], "minutes": e.get("minutes"), "app_status": e.get("app_status") or "closed",
                     "app_code": e.get("app_code") if e.get("app_status") == "open" else None,
                     "ends_at": e.get("app_ends_at"), "now": _iso(_utc()), "total": len(qs), "has_short": bool(shorts)},
            "students": out}


# ---- 교육생 ----

def _student_exam(eid, user):
    e = ex._exam(eid)
    if user["role"] != "student" or e["course_id"] not in manage.course_ids_of(user["id"]):
        _err(403, "forbidden")
    if e.get("targets") and user["id"] not in e["targets"]:     # 재시험: 고른 교육생만
        _err(403, "forbidden")
    if e["status"] != "locked":
        _err(404, "not_found")
    return sweep(e)


def _paper(e, row):
    """교육생 화면용 문제 (정답·해설 없음) + 저장된 답 (그 형의 보기 번호)."""
    qs = ex._questions(e["id"])
    pts = e.get("points") or {}
    form = row.get("form") or "A"
    perm = ((e.get("forms") or {}).get(form) or {}).get("perm") or {}
    ans = dict(row.get("answers") or {})
    for qid, p in perm.items():
        if isinstance(ans.get(qid), int):
            ans[qid] = p.index(ans[qid])
    return {
        "exam": {"id": e["id"], "title": e["title"], "minutes": e.get("minutes"), "form": form,
                 "can_translate": can_translate(e),
                 "ends_at": e.get("app_ends_at"), "now": _iso(_utc()), "submitted": bool(row.get("submitted_at")),
                 "open": e.get("app_status") == "open" and not _time_over(e), "max_score": ex.total_points(e, qs)},
        "questions": [{"no": n, "id": q["id"], "kind": q["kind"], "points": pts.get(q["kind"], 0), "question": q["question"],
                       "choices": ch if q["kind"] == "mc" else []} for n, q, ch, _ in ep.form_items(e, qs, form)],
        "answers": ans,
    }


@router.get("/exams/me")
def my_exams(user=Depends(accounts.current_user)):
    """교육생 홈: 지금 앱으로 볼 수 있는 시험 (내 상태 포함)."""
    if user["role"] != "student":
        return {"exams": []}
    cids = manage.course_ids_of(user["id"])
    if not cids:
        return {"exams": []}
    rows = store.select("exams", {"course_id": ex._in(sorted(cids)), "status": "eq.locked", "app_status": "eq.open", "select": "*"})
    out = []
    for e in rows:
        if e.get("targets") and user["id"] not in e["targets"]:
            continue
        e = sweep(e)
        if e.get("app_status") != "open":
            continue
        r = _row(e["id"], user["id"])
        state = "none" if not r else ("paper" if r.get("mode") != "app" else ("done" if r.get("submitted_at") else "doing"))
        out.append({"id": e["id"], "title": e["title"], "minutes": e.get("minutes"), "ends_at": e.get("app_ends_at"),
                    "now": _iso(_utc()), "state": state})
    return {"exams": out}


class EnterBody(BaseModel):
    code: str


@router.post("/exams/{eid}/app/enter")
def app_enter(eid: str, body: EnterBody, user=Depends(accounts.current_user)):
    e = _student_exam(eid, user)
    if e.get("app_status") != "open" or _time_over(e):
        _err(409, "ex_app_closed")
    row = _row(e["id"], user["id"])
    if row and row.get("mode") != "app":
        _err(409, "ex_has_paper")
    if not row:
        tries = f"exam-code:{e['id']}:{user['id']}"
        ratelimit.check(tries, 5)   # 입장 번호 5번 틀리면 10분 쉼 (점검 고11)
        if body.code.strip() != (e.get("app_code") or ""):
            ratelimit.add(tries)
            _err(400, "ex_bad_code")
        roster = sorted(ex.exam_students(e), key=lambda s: (s.get("name") or "", s["id"]))
        idx = next((i for i, s in enumerate(roster) if s["id"] == user["id"]), 0)
        now = _iso(_utc())
        row = {"exam_id": e["id"], "user_id": user["id"], "mode": "app", "form": "AB"[idx % 2], "absent": False,
               "answers": {}, "marks": {}, "raw_score": 0, "max_score": 0, "score": None, "note": "",
               "started_at": now, "seen_at": now, "leaves": 0, "events": [], "updated_at": now}
        store.upsert("exam_results", [row], on_conflict="exam_id,user_id")
    return _paper(e, row)


@router.get("/exams/{eid}/app/me")
def app_me(eid: str, user=Depends(accounts.current_user)):
    e = _student_exam(eid, user)
    row = _row(e["id"], user["id"])
    if not row or row.get("mode") != "app":
        _err(404, "ex_not_entered", open=e.get("app_status") == "open" and not _time_over(e), title=e["title"])
    return _paper(e, row)


class AnswersBody(BaseModel):
    answers: dict[str, object] = {}


def _merge(e, row, answers):
    """화면 답(형의 보기 번호) → 저장(A형 번호). 모르는 문항은 버린다."""
    qs = {q["id"]: q for q in ex._questions(e["id"])}
    saved = dict(row.get("answers") or {})
    form = row.get("form") or "A"
    for qid, v in (answers or {}).items():
        q = qs.get(qid)
        if not q:
            continue
        if v is None or str(v).strip() == "":
            saved.pop(qid, None)
        elif q["kind"] in ("ox", "mc"):
            try:
                n = int(v)
            except (TypeError, ValueError):
                continue
            if 0 <= n < (2 if q["kind"] == "ox" else 4):
                saved[qid] = ep.shown_to_original(e, form, q, n) if q["kind"] == "mc" else n
        else:
            saved[qid] = str(v).strip()[:200 if q["kind"] == "word" else 2000]
    return saved


def _my_open_row(e, user):
    row = _row(e["id"], user["id"])
    if not row or row.get("mode") != "app":
        _err(404, "ex_not_entered")
    if row.get("submitted_at"):
        _err(409, "ex_submitted")
    return row


@router.put("/exams/{eid}/app/answers")
def app_save(eid: str, body: AnswersBody, user=Depends(accounts.current_user)):
    e = _student_exam(eid, user)
    row = _my_open_row(e, user)
    if _time_over(e):
        _err(409, "ex_time_over")
    saved = _merge(e, row, body.answers)
    now = _iso(_utc())
    store.patch("exam_results", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{user['id']}"},
                {"answers": saved, "seen_at": now, "updated_at": now})
    return {"ok": True, "saved_at": now}


class EventBody(BaseModel):
    kind: str


@router.post("/exams/{eid}/app/event")
def app_event(eid: str, body: EventBody, user=Depends(accounts.current_user)):
    """앱을 나갔다(leave)·돌아왔다(back) 기록. 막지는 않고 교사가 판단한다."""
    if body.kind not in ("leave", "back"):
        _err(400, "bad_kind")
    e = _student_exam(eid, user)
    row = _row(e["id"], user["id"])
    if not row or row.get("mode") != "app" or row.get("submitted_at"):
        return {"ok": True}
    now = _iso(_utc())
    events = (list(row.get("events") or []) + [{"kind": body.kind, "at": now}])[-50:]
    store.patch("exam_results", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{user['id']}"},
                {"events": events, "leaves": (row.get("leaves") or 0) + (body.kind == "leave"), "seen_at": now})
    return {"ok": True}


@router.post("/exams/{eid}/app/submit")
def app_submit(eid: str, body: AnswersBody, user=Depends(accounts.current_user)):
    e = _student_exam(eid, user)
    row = _row(e["id"], user["id"])
    if not row or row.get("mode") != "app":
        _err(404, "ex_not_entered")
    if row.get("submitted_at"):
        return {"ok": True, "already": True}       # 시간이 끝나 자동 제출된 경우
    if body.answers and not _time_over(e):
        row = dict(row, answers=_merge(e, row, body.answers))
    _finalize(e, ex._questions(e["id"]), row)
    return {"ok": True}


# ---- 번역 보기 (평가 7단계) ----
import threading  # noqa: E402

TR_SYSTEM = """Translate exam questions for foreign welding trainees from Korean into {lang}.
Translate ONLY what is given (question text and answer choices). Do not add hints, explanations or answers.
Keep technical abbreviations (GTAW, SMAW, HAZ...) and numbers/units as they are. Keep it plain.
Input and output have the same JSON shape: {{"items":[{{"id":"","question":"","choices":[""]}}]}}
Reply with ONLY the JSON object."""
TR_CHUNK = 20
_tr_locks = {}
_tr_guard = threading.Lock()


def can_translate(e):
    import admin_settings
    return bool(e.get("allow_translate", True)) and admin_settings.exam_translate_on()


def _tr_lock(key):
    with _tr_guard:
        return _tr_locks.setdefault(key, threading.Lock())


def ensure_exam_translations(e, qs, lang):
    """시험 문항 번역(문제·보기만)을 언어별로 한 번 만들어 저장. 여러 교육생이 동시에 들어와도 한 번만 만든다."""
    import daily
    need = [q for q in qs if lang not in (q.get("translations") or {})]
    if not need:
        return qs
    with _tr_lock((e["id"], lang)):
        fresh = {q["id"]: q for q in ex._questions(e["id"])}
        need = [fresh[q["id"]] for q in need if q["id"] in fresh and lang not in (fresh[q["id"]].get("translations") or {})]
        for i in range(0, len(need), TR_CHUNK):
            part = need[i:i + TR_CHUNK]
            items = [{"id": q["id"], "question": q["question"], "choices": q.get("choices") if q["kind"] == "mc" else []} for q in part]
            try:
                import json
                out = daily._ask(ex.textbook.model_name(), TR_SYSTEM.format(lang=daily.LANG_NAMES[lang]),
                                 json.dumps({"items": items}, ensure_ascii=False), 4000, timeout=90)
            except Exception as err:  # noqa: BLE001
                print("[exam] 번역 실패", str(err)[:200], flush=True)
                continue
            got = {str(x.get("id")): x for x in (out or {}).get("items") or [] if isinstance(x, dict)}
            for q in part:
                t = got.get(q["id"])
                if not t or not str(t.get("question") or "").strip():
                    continue
                ch = [str(c)[:300] for c in t.get("choices") or []]
                if q["kind"] != "mc" or len(ch) != len(q.get("choices") or []):
                    ch = []
                tr = {**(q.get("translations") or {}), lang: {"question": str(t["question"])[:1000], "choices": ch}}
                store.patch("exam_questions", {"id": f"eq.{q['id']}"}, {"translations": tr})
                fresh[q["id"]]["translations"] = tr
        return [fresh.get(q["id"], q) for q in qs]


@router.get("/exams/{eid}/app/translation")
def app_translation(eid: str, lang: str = "", user=Depends(accounts.current_user)):
    """시험 중 번역 보기: 내 형의 문항 순서·보기 순서대로 {문항 id: {question, choices}}. 정답·해설은 번역하지 않는다."""
    import daily
    e = _student_exam(eid, user)
    row = _row(e["id"], user["id"])
    if not row or row.get("mode") != "app":
        _err(404, "ex_not_entered")
    if lang == "ko" or lang not in daily.LANGS:
        _err(400, "ex_tr_lang")
    if not can_translate(e):
        _err(409, "ex_tr_off")
    qs = ensure_exam_translations(e, ex._questions(e["id"]), lang)
    form = row.get("form") or "A"
    perm = ((e.get("forms") or {}).get(form) or {}).get("perm") or {}
    out = {}
    for q in qs:
        t = (q.get("translations") or {}).get(lang)
        if not t:
            continue
        ch = t.get("choices") or []
        p = perm.get(q["id"])
        if ch and p and len(p) == len(ch):
            ch = [ch[j] for j in p]
        out[q["id"]] = {"question": t["question"], "choices": ch}
    return {"lang": lang, "items": out, "missing": len(qs) - len(out)}
