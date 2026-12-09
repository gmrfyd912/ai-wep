"""평가 E6: 과정 종합 결과 평가표 (박사 승인 2026-11-30, SQL step29-final-report.sql).

과정이 끝날 때 교육생마다 한 장(PDF)으로 정리한다.
- 평가 점수: 평가 항목별 받은 점수 × 가중치 ÷ 100 = 반영 점수, 합계, 반 순위
- 이론 시험·실습 평가 회차별 점수
- 교육 기간 누적 기록: 사진 분석 횟수·평균·최고·주별 점수 추이, 매일 문제·돌발 OX·웰디 질문, 많이 틀린 개념, 활동한 날
- 교사 최종 의견: AI(Haiku)가 위 기록만 보고 초안을 쓰고(관리자가 켜야 함, 기본 끔), 교사가 고쳐 '확정'해야 PDF 에 들어간다.
교사·시스템관리자는 고치고 확정, 행정 관리자는 보기·내려받기만. 한 명씩 PDF 또는 반 전체 ZIP (10분 서명 링크).
"""
import io
import threading
import zipfile
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import admin_settings
import assessment
import board
import daily
import exam_paper as ep
import manage
import scoring
import store
import textbook

router = APIRouter()
OPINION_MAX = 2000
WEEKS = 12                    # 점수 추이 그래프: 최근 12주
WEAK_MIN = 3                  # 많이 틀린 개념: 이만큼 이상 푼 장만
_bulk = {}                    # 과정 id → {"done", "total", "error"} (반 전체 AI 의견 진행)
_lock = threading.Lock()
KST = timezone(timedelta(hours=9))

SYSTEM = (
    "You write the final evaluation comment for a student finishing a welding vocational training course in Korea. "
    "Use ONLY the facts in the record you are given; do not invent events, certificates or numbers. "
    "Write in Korean, polite and plain (합니다체). Keep every line short (one sentence, about 25-45 Korean characters) "
    "and put a concrete number from the record in a line when it helps. "
    "Fill four parts: 'summary' = one line that sums the student up; 'strengths' = 2-3 lines on what the student did well; "
    "'improve' = 2-3 concrete lines on what to work on; 'career' = 1-2 realistic lines on which welding process or job to aim for. "
    "If the record is thin, say so briefly in 'summary' instead of guessing. "
    'Reply as {"summary": "...", "strengths": ["..."], "improve": ["..."], "career": ["..."]}.'
)

# 최종 의견 글의 칸 (글 안에서는 [이름] 줄로 나뉨. 교사가 고쳐도 같은 모양이면 앱·PDF 가 칸별로 보여 준다)
SECTIONS = [("summary", "한 줄 요약"), ("strengths", "강점"), ("improve", "보완할 점"), ("career", "추천 진로 방향")]
_ALIAS = {"요약": "summary", "한줄요약": "summary", "총평": "summary", "강점": "strengths", "잘한점": "strengths",
          "보완할점": "improve", "보완점": "improve", "개선할점": "improve", "추천진로방향": "career", "추천진로": "career",
          "진로방향": "career", "진로": "career"}


def _score_rule():
    c = scoring.criteria()
    h = c.get("height") or {}
    rule = (f"photo score 100 = width uniformity {c['width']['points']:g} + straightness {c['straight']['points']:g}"
            + (f" + bead height (laser) {h['points']:g}" if h.get("enabled") else "")
            + f" + defects {c['defects']['points']:g}")
    if h.get("enabled"):
        rule += "; photos without laser height are rescaled to 100 from the other parts"
    return rule


def compose_opinion(parts):
    """AI 가 준 칸별 줄 → 저장할 글 ("[강점]\n• …" 모양)."""
    out = []
    for key, label in SECTIONS:
        v = parts.get(key)
        lines = [v] if isinstance(v, str) else list(v or [])
        lines = [str(x).strip().lstrip("•-·* ").strip() for x in lines if str(x).strip()]
        if lines:
            out.append(f"[{label}]\n" + "\n".join(lines if key == "summary" else [f"• {x}" for x in lines]))
    return "\n\n".join(out)


def parse_opinion(text):
    """저장된 글 → [(key, label, [줄…])]. 칸 이름이 하나도 없으면 [("", "", 줄들)].
    "[강점]" 줄과 예전 "강점: …" 모양 모두 읽는다."""
    import re
    secs, cur = [], None
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^\[([^\]]{1,12})\]\s*(.*)$", line) or re.match(r"^([가-힣 ]{2,8})\s*[:：]\s*(.*)$", line)
        key = _ALIAS.get(re.sub(r"\s", "", m.group(1))) if m else None
        if key:
            cur = (key, dict(SECTIONS)[key], [])
            secs.append(cur)
            rest = m.group(2).strip()
        else:
            rest = line
            if cur is None:
                cur = ("", "", [])
                secs.append(cur)
        rest = re.sub(r"^[•\-·*]\s*", "", rest).strip()
        if rest:
            cur[2].append(rest)
    return [x for x in secs if x[2] or x[0]]


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


def _day(at):
    if not at:
        return None
    try:
        return datetime.fromisoformat(str(at).replace("Z", "+00:00")).astimezone(KST).date()
    except ValueError:
        return None


def _students(cid):
    return sorted([s for s in manage._students_of(cid)[0] if s.get("status") in ("active", "graduated")], key=lambda x: x["name"])


def _view_guard(user, cid):
    c = assessment._course(cid)
    if user["role"] == "student" or not assessment.can_view(user, c["id"]):
        _err(403, "forbidden")
    return c


def _edit_guard(user, cid):
    c = _view_guard(user, cid)
    if not assessment.can_grade(user, c["id"]):
        _err(403, "forbidden")
    return c


def _student(cid, uid):
    uid = manage._uuid(uid)
    s = next((x for x in _students(cid) if x["id"] == uid), None)
    if not s:
        _err(404, "not_found")
    return s


def _row(cid, uid):
    rows = store.select("final_reports", {"course_id": f"eq.{cid}", "user_id": f"eq.{uid}", "select": "*"})
    return rows[0] if rows else None


# ---- 점수 ----

def _sheet(cid):
    """평가 항목과 반 전체 점수 → (항목들, {교육생: {항목: 점수}}, {교육생: (합계, 빈 항목 수)}, {교육생: 순위})."""
    items = assessment._items_of(cid)
    studs = _students(cid)
    scores = store.select("assessment_scores", {"item_id": assessment._in([i["id"] for i in items]), "select": "item_id,user_id,score"}) if items else []
    by = {s["id"]: {} for s in studs}
    for x in scores:
        if x["user_id"] in by:
            by[x["user_id"]][x["item_id"]] = float(x["score"])
    totals = {}
    for s in studs:
        t, miss = assessment.weighted(items, by[s["id"]])
        totals[s["id"]] = (t, len(miss))
    ranked = sorted((v[0] for v in totals.values()), reverse=True)
    ranks = {k: ranked.index(v[0]) + 1 for k, v in totals.items()}
    return items, by, totals, ranks


# ---- 누적 기록 ----

def record(cid, uid, sheet=None):
    """교육생 한 명의 종합 기록 (화면·PDF·AI 의견 모두 이걸 쓴다)."""
    c = assessment._course(cid)
    s = _student(c["id"], uid)
    items, by, totals, ranks = sheet or _sheet(c["id"])
    mine = by.get(s["id"], {})
    total, missing = totals.get(s["id"], (0.0, len(items)))
    days = set()

    # 이론 시험 (확정된 시험 중 결과가 있는 것)
    exams = store.select("exams", {"course_id": f"eq.{c['id']}", "status": "eq.locked",
                                   "select": "id,title,exam_at,pass_score,item_id"})
    exams.sort(key=lambda e: str(e.get("exam_at") or "9"))
    res = {r["exam_id"]: r for r in store.select("exam_results", {"exam_id": assessment._in([e["id"] for e in exams]), "user_id": f"eq.{s['id']}",
                                                                  "select": "exam_id,score,absent,updated_at"})} if exams else {}
    theory = []
    for e in exams:
        r = res.get(e["id"])
        if not r:
            continue
        sc = None if r.get("absent") or r.get("score") is None else float(r["score"])
        theory.append({"title": e["title"], "date": str(_day(e.get("exam_at")) or ""), "score": sc, "absent": bool(r.get("absent")),
                       "passed": sc is not None and sc >= float(e.get("pass_score") or 0)})

    # 사진 분석 (평가 사진 포함)
    subs = board.select_all("submissions", {"user_id": f"eq.{s['id']}", "status": "eq.ok",
                                            "select": store.LIST_SELECT + ",eval_id,eval_status,eval_score,specimen_no",
                                            "order": "created_at.asc"}, cap=3000)
    crit = scoring.criteria()
    shots = []
    for r in subs:
        sc = scoring.score_of_row(r, crit)
        d = _day(r.get("created_at"))
        if d:
            days.add(d)
        if sc:
            shots.append({"score": float(sc["score"]), "day": d, "process": r.get("process") or "", "position": r.get("position") or "",
                          "work_type": r.get("work_type") or "plate", "photo": r.get("thumb_path") or r.get("photo_path"), "row": r})
    best = max(shots, key=lambda x: (x["score"], str(x["day"]))) if shots else None
    trend = []
    if shots:
        last = max(x["day"] for x in shots if x["day"])
        start = last - timedelta(days=last.weekday()) - timedelta(weeks=WEEKS - 1)
        for w in range(WEEKS):
            a = start + timedelta(weeks=w)
            vals = [x["score"] for x in shots if x["day"] and a <= x["day"] < a + timedelta(days=7)]
            trend.append({"week": a.isoformat(), "n": len(vals), "avg": round(sum(vals) / len(vals), 1) if vals else None})
        while trend and trend[0]["n"] == 0:
            trend.pop(0)
    kinds = {}
    for x in shots:
        k = f"{'배관' if x['work_type'] == 'pipe' else '평판'} {x['process']} {x['position']}".strip()
        kinds.setdefault(k, []).append(x["score"])
    by_kind = sorted(({"name": k, "n": len(v), "avg": round(sum(v) / len(v), 1)} for k, v in kinds.items()), key=lambda x: -x["n"])[:6]

    # 실습 평가 (교사가 확정한 평가 사진)
    evs = {e["id"]: e for e in store.select("practice_evals", {"course_id": f"eq.{c['id']}", "select": "id,item_id,process,position,starts_at"})}
    names = {i["id"]: i["name"] for i in items}
    practice = []
    for r in subs:
        if r.get("eval_status") == "confirmed" and r.get("eval_id") in evs and r.get("eval_score") is not None:
            ev = evs[r["eval_id"]]
            practice.append({"title": names.get(ev["item_id"], ""), "date": str(_day(r.get("created_at")) or ""),
                             "score": float(r["eval_score"]), "specimen": r.get("specimen_no") or "",
                             "kind": f"{r.get('process') or ''} {r.get('position') or ''}".strip()})

    # 매일 문제·웰디 문제·돌발 OX·웰디 질문
    da = board.select_all("daily_answers", {"user_id": f"eq.{s['id']}", "select": "day,question_id,score,created_at"}, cap=20000)
    graded = [r for r in da if r.get("score") is not None]
    for r in da:
        d = _day(r.get("created_at"))
        if d:
            days.add(d)
    try:
        ta = board.select_all("tutor_answers", {"user_id": f"eq.{s['id']}", "select": "question_id,correct"}, cap=20000)
    except Exception:  # noqa: BLE001
        ta = []
    try:
        lo = board.select_all("live_ox_answers", {"user_id": f"eq.{s['id']}", "select": "correct,created_at"}, cap=5000)
    except Exception:  # noqa: BLE001
        lo = []
    try:
        tm = board.select_all("tutor_messages", {"user_id": f"eq.{s['id']}", "select": "id,created_at"}, cap=20000)
    except Exception:  # noqa: BLE001
        tm = []
    for r in tm:
        d = _day(r.get("created_at"))
        if d:
            days.add(d)

    # 많이 틀린 개념 (장 단위)
    tries = [(r["question_id"], int(r["score"]) >= daily.PASS_SCORE) for r in graded] + \
            [(r["question_id"], bool(r["correct"])) for r in ta if r.get("correct") is not None]
    qids = sorted({q for q, _ in tries if q})
    units = {}
    for i in range(0, len(qids), 150):
        for q in store.select("quiz_questions", {"id": assessment._in(qids[i:i + 150]), "select": "id,unit_title,unit_key"}):
            units[q["id"]] = q.get("unit_title") or q.get("unit_key") or ""
    per = {}
    for q, ok in tries:
        u = units.get(q)
        if u:
            p = per.setdefault(u, [0, 0])
            p[0] += 1
            p[1] += 1 if ok else 0
    weak = sorted(({"unit": u, "n": v[0], "rate": round(v[1] * 100 / v[0])} for u, v in per.items() if v[0] >= WEAK_MIN),
                  key=lambda x: (x["rate"], -x["n"]))
    weak = [w for w in weak if w["rate"] < 80][:3]

    ordered = sorted(days)
    return {
        "course": {"id": c["id"], "name": c["name"]},
        "student": {"id": s["id"], "name": s["name"], "login_id": s.get("login_id") or ""},
        "period": {"from": str(ordered[0]) if ordered else None, "to": str(ordered[-1]) if ordered else None},
        "items": [{"name": i["name"], "kind": i["kind"], "weight": float(i.get("weight") or 0), "score": mine.get(i["id"]),
                   "reflected": round(mine[i["id"]] * float(i.get("weight") or 0) / 100, 1) if i["id"] in mine else None} for i in items],
        "total": total, "missing": missing, "rank": ranks.get(s["id"]), "class_n": len(totals),
        "class_avg": round(sum(v[0] for v in totals.values()) / len(totals), 1) if totals else None,
        "weight_sum": assessment._weight_sum(items),
        "theory": theory, "practice": practice,
        "photos": {"n": len(shots), "avg": round(sum(x["score"] for x in shots) / len(shots), 1) if shots else None,
                   "best": {"score": best["score"], "date": str(best["day"] or ""), "kind": f"{best['process']} {best['position']}".strip(),
                            "photo": best["photo"]} if best else None,
                   "first_avg": _avg([x["score"] for x in shots[:5]]), "last_avg": _avg([x["score"] for x in shots[-5:]]),
                   "trend": trend, "by_kind": by_kind},
        "daily": {"n": len(graded), "days": len({r["day"] for r in da}),
                  "rate": round(sum(1 for r in graded if int(r["score"]) >= daily.PASS_SCORE) * 100 / len(graded)) if graded else None},
        "live": {"n": len(lo), "rate": round(sum(1 for r in lo if r.get("correct")) * 100 / len(lo)) if lo else None},
        "tutor": {"n": len(tm)},
        "weak": weak,
        "active_days": len(days),
    }


def _avg(v):
    return round(sum(v) / len(v), 1) if v else None


def _facts(d):
    """AI 에게 줄 기록 (이름·아이디는 빼고)."""
    p = d["photos"]
    return {
        "course": d["course"]["name"], "record_period": d["period"],
        "assessment_items": [{k: i[k] for k in ("name", "kind", "weight", "score")} for i in d["items"]],
        "weighted_total": d["total"], "class_rank": f"{d['rank']}/{d['class_n']}" if d["rank"] else None,
        "theory_exams": d["theory"], "practice_evals": [{k: x[k] for k in ("title", "score", "kind")} for x in d["practice"]],
        "photo_analysis": {"count": p["n"], "avg_score": p["avg"], "best_score": p["best"]["score"] if p["best"] else None,
                           "first5_avg": p["first_avg"], "last5_avg": p["last_avg"], "by_process_position": p["by_kind"]},
        "daily_quiz": d["daily"], "live_ox": d["live"], "tutor_questions": d["tutor"]["n"],
        "weak_units": d["weak"], "active_days": d["active_days"],
        "score_rule": _score_rule(),
    }


def ai_opinion(d):
    import json
    out = daily._ask(textbook.model_name(), SYSTEM, "Student record (JSON):\n" + json.dumps(_facts(d), ensure_ascii=False), 1500, timeout=90)
    out = out or {}
    text = compose_opinion(out) if any(out.get(k) for k, _ in SECTIONS) else str(out.get("opinion") or "").strip()
    if not text:
        raise RuntimeError("ai_empty")
    return text[:OPINION_MAX]


def glance(d):
    """한눈에 보기 막대 (모두 100점·100% 기준). 값이 없으면 None."""
    th = [x["score"] for x in d["theory"] if not x["absent"] and x["score"] is not None]
    pr = [x["score"] for x in d["practice"] if x["score"] is not None]
    return [{"key": "total", "label": "평가 합계", "value": d["total"], "unit": "점", "avg": d.get("class_avg")},
            {"key": "theory", "label": "이론 시험 평균", "value": _avg(th), "unit": "점"},
            {"key": "practice", "label": "실습 평가 평균", "value": _avg(pr), "unit": "점"},
            {"key": "photo", "label": "사진 분석 평균", "value": d["photos"]["avg"], "unit": "점"},
            {"key": "daily", "label": "매일 문제 정답률", "value": d["daily"]["rate"], "unit": "%"},
            {"key": "live", "label": "돌발 OX 정답률", "value": d["live"]["rate"], "unit": "%"}]


def _save_ai(cid, uid, text):
    cur = _row(cid, uid) or {}
    store.upsert("final_reports", [{"course_id": cid, "user_id": uid, "ai_text": text, "ai_at": _now(),
                                    "opinion": cur.get("opinion") if cur.get("confirmed_at") else text,
                                    "updated_at": _now()}], on_conflict="course_id,user_id")


def _status(row):
    if not row:
        return "none"
    if row.get("confirmed_at"):
        return "confirmed"
    return "draft" if (row.get("opinion") or row.get("ai_text")) else "none"


def _opinion_out(row):
    row = row or {}
    return {"status": _status(row), "ai_text": row.get("ai_text") or "", "ai_at": row.get("ai_at"),
            "opinion": row.get("opinion") or "", "confirmed_at": row.get("confirmed_at"), "updated_at": row.get("updated_at")}


# ---- API ----

@router.get("/final/courses/{cid}")
def final_list(cid: str, user=Depends(accounts.current_user)):
    """종합 결과 평가표 목록: 교육생별 합계·순위·의견 상태."""
    c = _view_guard(user, cid)
    items, by, totals, ranks = _sheet(c["id"])
    rows = {r["user_id"]: r for r in store.select("final_reports", {"course_id": f"eq.{c['id']}", "select": "*"})}
    studs = _students(c["id"])
    with _lock:
        bulk = dict(_bulk.get(c["id"]) or {})
    return {
        "course": {"id": c["id"], "name": c["name"], "active": c.get("active", True)},
        "can_edit": assessment.can_grade(user, c["id"]), "ai_enabled": admin_settings.final_ai_on(),
        "weight_sum": assessment._weight_sum(items), "item_count": len(items),
        "bulk": bulk or None,
        "students": [{"id": s["id"], "name": s["name"], "total": totals[s["id"]][0], "missing": totals[s["id"]][1], "rank": ranks[s["id"]],
                      "status": _status(rows.get(s["id"]))} for s in studs],
    }


@router.get("/final/courses/{cid}/students/{uid}")
def final_student(cid: str, uid: str, user=Depends(accounts.current_user)):
    c = _view_guard(user, cid)
    d = record(c["id"], uid)
    d["photos"]["best"] = d["photos"]["best"] and {k: v for k, v in d["photos"]["best"].items() if k != "photo"}
    return {**d, "glance": glance(d), "opinion": _opinion_out(_row(c["id"], d["student"]["id"])),
            "can_edit": assessment.can_grade(user, c["id"]), "ai_enabled": admin_settings.final_ai_on()}


@router.post("/final/courses/{cid}/students/{uid}/ai")
def final_ai_one(cid: str, uid: str, user=Depends(accounts.current_user)):
    c = _edit_guard(user, cid)
    if not admin_settings.final_ai_on():
        _err(409, "final_ai_off")
    d = record(c["id"], uid)
    try:
        text = ai_opinion(d)
    except Exception as e:  # noqa: BLE001
        print("[final] AI 의견 실패", str(e)[:200], flush=True)
        _err(502, "final_ai_failed")
    _save_ai(c["id"], d["student"]["id"], text)
    return _opinion_out(_row(c["id"], d["student"]["id"]))


def run_bulk(cid, uids):
    sheet = _sheet(cid)
    for uid in uids:
        try:
            _save_ai(cid, uid, ai_opinion(record(cid, uid, sheet)))
        except Exception as e:  # noqa: BLE001
            print("[final] AI 의견 실패", uid, str(e)[:200], flush=True)
            with _lock:
                _bulk[cid]["error"] = "final_ai_failed"
        with _lock:
            _bulk[cid]["done"] += 1
    with _lock:
        _bulk[cid]["running"] = False


def _start_bulk(cid, uids):
    threading.Thread(target=run_bulk, args=(cid, uids), daemon=True).start()


@router.post("/final/courses/{cid}/ai-all")
def final_ai_all(cid: str, user=Depends(accounts.current_user)):
    """아직 의견이 없는 교육생 모두 AI 초안 받기 (뒤에서 차례로)."""
    c = _edit_guard(user, cid)
    if not admin_settings.final_ai_on():
        _err(409, "final_ai_off")
    rows = {r["user_id"]: r for r in store.select("final_reports", {"course_id": f"eq.{c['id']}", "select": "*"})}
    uids = [s["id"] for s in _students(c["id"]) if _status(rows.get(s["id"])) == "none"]
    with _lock:
        if (_bulk.get(c["id"]) or {}).get("running"):
            _err(409, "final_ai_running")
        if not uids:
            _err(409, "final_ai_nothing")
        _bulk[c["id"]] = {"running": True, "done": 0, "total": len(uids), "error": ""}
    _start_bulk(c["id"], uids)
    return {"ok": True, "total": len(uids)}


class OpinionBody(BaseModel):
    opinion: str = ""
    confirm: bool | None = None       # True 확정, False 확정 취소, None 그대로


@router.put("/final/courses/{cid}/students/{uid}/opinion")
def final_opinion(cid: str, uid: str, body: OpinionBody, user=Depends(accounts.current_user)):
    c = _edit_guard(user, cid)
    s = _student(c["id"], uid)
    cur = _row(c["id"], s["id"]) or {}
    text = body.opinion.strip()[:OPINION_MAX]
    if body.confirm and not text:
        _err(400, "final_empty")
    row = {"course_id": c["id"], "user_id": s["id"], "opinion": text, "ai_text": cur.get("ai_text") or "", "ai_at": cur.get("ai_at"),
           "confirmed_at": cur.get("confirmed_at"), "confirmed_by": cur.get("confirmed_by"),
           "updated_by": user["id"], "updated_at": _now()}
    if body.confirm is True:
        row["confirmed_at"], row["confirmed_by"] = _now(), user["id"]
    elif body.confirm is False:
        row["confirmed_at"], row["confirmed_by"] = None, None
    store.upsert("final_reports", [row], on_conflict="course_id,user_id")
    return _opinion_out(_row(c["id"], s["id"]))


@router.post("/final/courses/{cid}/links")
def final_links(cid: str, user=Depends(accounts.current_user), uid: str = ""):
    """내려받기 링크 (10분): uid 가 있으면 그 교육생 PDF, 없으면 반 전체 ZIP."""
    import time
    c = _view_guard(user, cid)
    exp = int(time.time()) + ep.LINK_SECONDS
    if uid:
        s = _student(c["id"], uid)
        t = ep.sign({"k": "final", "c": c["id"], "u": s["id"], "exp": exp, "by": user["id"]})
        return {"fmt": "pdf", "path": "/final/file?t=" + t, "expires_at": exp}
    t = ep.sign({"k": "final", "c": c["id"], "u": "", "exp": exp, "by": user["id"]})
    return {"fmt": "zip", "path": "/final/file?t=" + t, "expires_at": exp}


@router.get("/final/file")
def final_file(t: str):
    from urllib.parse import quote
    p = ep.unsign(t)
    if p.get("k") != "final" or not p.get("c"):
        _err(403, "bad_link")
    c = assessment._course(p["c"])
    sheet = _sheet(c["id"])
    teacher = next((x["name"] for x in manage._students_of(c["id"])[1]), "")
    if p.get("u"):
        d = record(c["id"], p["u"], sheet)
        data = final_pdf(d, _row(c["id"], d["student"]["id"]), teacher)
        name, media = f"{c['name']} 종합 결과 평가표 - {d['student']['name']}.pdf", "application/pdf"
    else:
        rows = {r["user_id"]: r for r in store.select("final_reports", {"course_id": f"eq.{c['id']}", "select": "*"})}
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for n, s in enumerate(_students(c["id"]), 1):
                d = record(c["id"], s["id"], sheet)
                z.writestr(f"{n:02d} {s['name']}.pdf".replace("/", "-"), final_pdf(d, rows.get(s["id"]), teacher, photo=False))
        data, name, media = buf.getvalue(), f"{c['name']} 종합 결과 평가표.zip", "application/zip"
    return Response(data, media_type=media, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name.replace('/', '-'))}"})


# ---- PDF ----

def _f(v, unit=""):
    if v is None:
        return "-"
    f = float(v)
    return (str(int(f)) if f == int(f) else f"{f:.1f}") + unit


def _photo(path):
    try:
        return store.download("photos", path) if path else None
    except Exception as e:  # noqa: BLE001
        print("[final] 사진 못 받음", str(e)[:120], flush=True)
        return None


def final_pdf(d, row, teacher="", photo=True):
    from reportlab.graphics.charts.lineplots import LinePlot
    from reportlab.graphics.shapes import Drawing, Line, Rect, String
    from reportlab.graphics.widgets.markers import makeMarker
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    ep._fonts()
    W = A4[0] - 30 * mm
    base = ParagraphStyle("b", fontName="Nanum", fontSize=9.5, leading=13.5, wordWrap="CJK")
    bold = ParagraphStyle("bb", parent=base, fontName="NanumB")
    h2 = ParagraphStyle("h2", parent=base, fontName="NanumB", fontSize=11.5, leading=16, spaceBefore=7, spaceAfter=3,
                        textColor=colors.HexColor("#1E2A4A"))
    small = ParagraphStyle("s", parent=base, fontSize=8, leading=11, textColor=colors.HexColor("#666666"))
    P = lambda t, st=base: Paragraph(ep._esc(str(t)).replace("\n", "<br/>"), st)  # noqa: E731
    grid = [("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#999999")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]
    head_bg = ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EEF1F6"))

    def table(rows, widths, extra=()):
        t = Table([[x if not isinstance(x, str) else P(x, bold if i == 0 else base) for x in r] for i, r in enumerate(rows)],
                  colWidths=[W * w / sum(widths) for w in widths], repeatRows=1)
        t.setStyle(TableStyle(grid + [head_bg] + list(extra)))
        return t

    s = d["student"]
    story = [P("종합 결과 평가표", ParagraphStyle("t", parent=base, fontName="NanumB", fontSize=17, leading=24, alignment=1)),
             Spacer(1, 3 * mm)]
    period = f"{d['period']['from']} ~ {d['period']['to']}" if d["period"]["from"] else "-"
    info = Table([[P("성명", bold), P(s["name"]), P("아이디", bold), P(s["login_id"])],
                  [P("과정", bold), P(d["course"]["name"]), P("기록 기간", bold), P(period)],
                  [P("교육기관", bold), P(""), P("발급일", bold), P(str(datetime.now(KST).date()))]],
                 colWidths=[W * 0.14, W * 0.36, W * 0.14, W * 0.36])
    info.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#EEF1F6")),
                                     ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#EEF1F6"))]))
    story.append(info)

    # 한눈에 보기 (막대)
    bars = glance(d)
    row_h, lab_w, val_w = 6.2 * mm, 30 * mm, 38 * mm
    bw = W - lab_w - val_w
    dw = Drawing(W, row_h * len(bars) + 5 * mm)
    top = row_h * len(bars) + 1 * mm
    for n, b in enumerate(bars):
        y = top - (n + 1) * row_h
        v = b["value"]
        dw.add(String(0, y + 1.6 * mm, b["label"], fontName="NanumB" if b["key"] == "total" else "Nanum", fontSize=8.5))
        dw.add(Rect(lab_w, y + 0.8 * mm, bw, row_h - 2.4 * mm, fillColor=colors.HexColor("#EEF1F6"), strokeColor=None))
        if v is not None:
            c = "#2E9E5B" if v >= 85 else "#F0A21A" if v >= 70 else "#D9534F"
            dw.add(Rect(lab_w, y + 0.8 * mm, bw * max(0, min(100, v)) / 100, row_h - 2.4 * mm, fillColor=colors.HexColor(c), strokeColor=None))
        if b.get("avg") is not None:
            x = lab_w + bw * max(0, min(100, b["avg"])) / 100
            dw.add(Line(x, y + 0.2 * mm, x, y + row_h - 1 * mm, strokeColor=colors.HexColor("#1E2A4A"), strokeWidth=1.2))
        txt = "기록 없음" if v is None else _f(v, b["unit"]) + (f" (반 평균 {_f(b['avg'])})" if b.get("avg") is not None else "")
        dw.add(String(lab_w + bw + 2 * mm, y + 1.6 * mm, txt, fontName="Nanum", fontSize=8))
    for x in (0, 50, 100):
        dw.add(String(lab_w + bw * x / 100, 0, str(x), fontName="Nanum", fontSize=6.5, textAnchor="middle", fillColor=colors.HexColor("#888888")))
    story.append(KeepTogether([P("한눈에 보기", h2), dw, Spacer(1, 3 * mm),
                               P("모두 100점(100%) 기준. 초록 85 이상 · 주황 70~84 · 빨강 70 미만. 합계 막대의 검은 세로줄은 반 평균.", small)]))

    # 1. 평가 점수
    story.append(P("1. 평가 점수", h2))
    rows = [["평가 항목", "종류", "가중치", "받은 점수(100점)", "반영 점수"]]
    for i in d["items"]:
        rows.append([i["name"], "이론" if i["kind"] == "theory" else "실습", _f(i["weight"]), _f(i["score"]), _f(i["reflected"])])
    rank = f"반 {d['rank']}등 / {d['class_n']}명" if d["rank"] else ""
    rows.append(["합계", "", _f(d["weight_sum"]), rank, _f(d["total"])])
    story.append(table(rows, [34, 10, 12, 22, 16], [("BACKGROUND", (0, len(rows) - 1), (-1, len(rows) - 1), colors.HexColor("#FFF6E5"))]))
    story.append(P(f"반영 점수 = 받은 점수 × 가중치 ÷ 100.{' 아직 점수가 없는 항목 ' + str(d['missing']) + '개는 0으로 계산했어요.' if d['missing'] else ''}", small))

    # 2. 이론 시험·실습 평가 회차
    story.append(P("2. 시험·평가 회차별 점수", h2))
    rows = [["구분", "이름", "날짜", "점수", "결과"]]
    for x in d["theory"]:
        rows.append(["이론", x["title"], x["date"], "결시" if x["absent"] else _f(x["score"]), "" if x["absent"] else ("합격" if x["passed"] else "불합격")])
    for x in d["practice"]:
        rows.append(["실습", f"{x['title']} {x['kind']}".strip() + (f" (시편 {x['specimen']})" if x["specimen"] else ""), x["date"], _f(x["score"]), ""])
    if len(rows) == 1:
        rows.append(["-", "아직 기록이 없어요", "", "", ""])
    story.append(table(rows, [9, 45, 16, 12, 12]))

    # 3. 교육 기간 누적 기록
    story.append(P("3. 교육 기간 누적 기록", h2))
    p = d["photos"]
    best = f"{_f(p['best']['score'], '점')} ({p['best']['date']} {p['best']['kind']})" if p["best"] else "-"
    growth = f"처음 5회 평균 {_f(p['first_avg'])} → 최근 5회 평균 {_f(p['last_avg'])}" if p["n"] >= 6 else "-"
    kv = [["항목", "기록"],
          ["사진 분석", f"{p['n']}회 · 평균 {_f(p['avg'], '점')} · 최고 {best}"],
          ["실력 변화", growth],
          ["공정·자세별", " / ".join(f"{k['name']} {k['n']}회 평균 {_f(k['avg'])}" for k in p["by_kind"]) or "-"],
          ["매일 문제", f"{d['daily']['n']}문제 ({d['daily']['days']}일) · 정답률 {_f(d['daily']['rate'], '%')}"],
          ["돌발 OX", f"{d['live']['n']}회 · 정답률 {_f(d['live']['rate'], '%')}"],
          ["웰디에게 질문", f"{d['tutor']['n']}회"],
          ["많이 틀린 개념", " / ".join(f"{w['unit']} (정답률 {w['rate']}%)" for w in d["weak"]) or "-"],
          ["앱에서 활동한 날", f"{d['active_days']}일"]]
    story.append(table(kv, [18, 82]))

    pts = [(i, t["avg"]) for i, t in enumerate(p["trend"]) if t["avg"] is not None]
    chart = None
    if len(pts) >= 2:
        dw = Drawing(W * 0.62, 52 * mm)
        lp = LinePlot()
        lp.x, lp.y, lp.width, lp.height = 28, 22, W * 0.62 - 40, 52 * mm - 40
        lp.data = [pts]
        lp.lines[0].strokeColor = colors.HexColor("#F07A1A")
        lp.lines[0].strokeWidth = 1.6
        lp.lines[0].symbol = makeMarker("FilledCircle", size=3.5)
        lp.yValueAxis.valueMin, lp.yValueAxis.valueMax, lp.yValueAxis.valueStep = 0, 100, 20
        lp.yValueAxis.labels.fontName = lp.xValueAxis.labels.fontName = "Nanum"
        lp.yValueAxis.labels.fontSize = lp.xValueAxis.labels.fontSize = 7
        lp.xValueAxis.valueMin, lp.xValueAxis.valueMax = 0, max(1, len(p["trend"]) - 1)
        lp.xValueAxis.valueSteps = list(range(len(p["trend"])))
        lp.xValueAxis.labelTextFormat = lambda v: p["trend"][int(v)]["week"][5:] if 0 <= int(v) < len(p["trend"]) else ""
        dw.add(lp)
        dw.add(String(28, 52 * mm - 10, "주별 사진 분석 평균 점수 (가로: 그 주 월요일)", fontName="Nanum", fontSize=8))
        chart = dw
    img = None
    if photo and p["best"]:
        data = _photo(p["best"].get("photo"))
        if data:
            try:
                img = Image(io.BytesIO(data), width=W * 0.3, height=W * 0.3 * 0.75, kind="proportional")
            except Exception:  # noqa: BLE001
                img = None
    if chart or img:
        cells = [chart or P(""), [img, P("가장 잘한 사진", small)] if img else P("")]
        t = Table([cells], colWidths=[W * 0.66, W * 0.34])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
        story.append(Spacer(1, 2 * mm))
        story.append(t)

    # 4. 최종 의견
    row = row or {}
    if row.get("confirmed_at"):
        op = row.get("opinion") or ""
        note = "AI가 교육 기간 기록만 보고 쓴 초안을 담당 교사가 확인하고 고쳐 확정한 의견입니다." if row.get("ai_text") else "담당 교사가 쓴 의견입니다."
    else:
        op, note = "(아직 확정되지 않았어요)", ""
    tone = {"summary": ("#1E2A4A", "#EEF1F6"), "strengths": ("#2E7D4F", "#E8F5EC"), "improve": ("#B8650A", "#FFF3E0"),
            "career": ("#2C5DAA", "#E8F0FB"), "": ("#1E2A4A", "#FFFFFF")}
    secs = parse_opinion(op) if row.get("confirmed_at") else []
    if secs and any(k for k, _, _ in secs):
        cells, style = [], [("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1E2A4A")),
                            ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#BBBBBB")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                            ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]
        for n, (k, label, lines) in enumerate(secs):
            fg, bg = tone.get(k, tone[""])
            lab = ParagraphStyle(f"l{n}", parent=bold, textColor=colors.HexColor(fg), alignment=1)
            body = "<br/>".join(ep._esc(x) if k in ("summary", "") else "• " + ep._esc(x) for x in lines) or "-"
            cells.append([P(label or "의견", lab), Paragraph(body, bold if k == "summary" else base)])
            style.append(("BACKGROUND", (0, n), (0, n), colors.HexColor(bg)))
            if k == "summary":
                style.append(("BACKGROUND", (1, n), (1, n), colors.HexColor(bg)))
        box = Table(cells, colWidths=[W * 0.2, W * 0.8])
        box.setStyle(TableStyle(style))
    else:
        box = Table([[P(op)]], colWidths=[W])
        box.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1E2A4A")), ("TOPPADDING", (0, 0), (-1, -1), 6),
                                 ("BOTTOMPADDING", (0, 0), (-1, -1), 6), ("LEFTPADDING", (0, 0), (-1, -1), 6)]))
    sign = Table([[P("담당 교사", bold), P(teacher), P("서명", bold), P("")]], colWidths=[W * 0.16, W * 0.34, W * 0.12, W * 0.38],
                 rowHeights=[12 * mm])
    sign.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (0, 0), colors.HexColor("#EEF1F6")),
                                     ("BACKGROUND", (2, 0), (2, 0), colors.HexColor("#EEF1F6"))]))
    story.append(KeepTogether([P("4. 최종 의견", h2), box] + ([Spacer(1, 1.5 * mm), P(note, small)] if note else []) + [Spacer(1, 4 * mm), sign]))

    title = f"{d['course']['name']} 종합 결과 평가표 - {s['name']}"

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Nanum", 8)
        canvas.setFillColor(colors.HexColor("#777777"))
        canvas.drawCentredString(A4[0] / 2, 8 * mm, f"AI W.E.P. 종합 결과 평가표 · {s['name']} · {doc.page}쪽")
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=13 * mm, bottomMargin=14 * mm,
                      title=title).build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()
