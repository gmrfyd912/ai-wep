"""틀린 개념 복습: 시험이 끝나면 반에서 많이 틀린 장(단원)을 7일 동안 매일 문제·웰디 추천 질문에 더 넣는다.

- 대상 시험: 확정(locked)된 원래 시험(재시험 제외), 지금 교재와 같은 교재, 결과가 들어온 지 7일 안.
- 장별 오답률 = 1 − (받은 점수 합 ÷ 배점 합). 결시는 빼고, 3명 이상 본 시험만.
- 오답률 40% 이상인 장, 높은 순으로 최대 3개.
- 그 장을 시험에서 다 맞힌 교육생에게는 그 장을 더 넣지 않는다 (시험을 안 본 교육생은 넣음).
SQL 은 없다: 시험 결과에서 그때그때 계산한다.
"""
import time
from datetime import datetime, timedelta, timezone

import daily
import manage
import store

REVIEW_DAYS = 7      # 시험 결과가 들어온 뒤 며칠 동안
WEAK_RATE = 40       # 이 오답률(%) 이상인 장
MAX_UNITS = 3        # 시험 하나에서 최대 몇 장
MIN_TAKERS = 3       # 시험 본 사람이 이보다 적으면 계산 안 함 (한두 명 결과로 반 전체를 바꾸지 않게)

_cache = {}
CACHE_SEC = 600


def _utc():
    return datetime.now(timezone.utc)


def _parse(v):
    if not v:
        return None
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _taken(rows):
    return [r for r in rows if not r.get("absent") and (r.get("marks") or {})]


def done_at(exam, rows):
    """시험 결과가 마지막으로 들어온 때 (없으면 시험 날짜)."""
    times = [t for r in rows for t in (_parse(r.get("submitted_at")), _parse(r.get("updated_at"))) if t]
    return max(times) if times else _parse(exam.get("exam_at"))


def unit_rates(exam, qs, rows):
    """→ {장 key: {"title", "got", "full", "rate"}} (시험 본 교육생 전체)."""
    pts = exam.get("points") or {}
    out = {}
    for r in _taken(rows):
        marks = r.get("marks") or {}
        for q in qs:
            full = pts.get(q["kind"], 0) or 0
            key = q.get("unit_key") or ""
            if not key or not full:
                continue
            u = out.setdefault(key, {"title": q.get("unit_title") or key, "got": 0.0, "full": 0.0})
            u["got"] += min(float(marks.get(q["id"]) or 0), full)
            u["full"] += full
    for u in out.values():
        u["rate"] = round(100 * (1 - u["got"] / u["full"])) if u["full"] else 0
    return out


def weak_units(exam, qs, rows):
    """반에서 많이 틀린 장 → [{"key", "title", "rate"}] (높은 순, 최대 3개)."""
    if len(_taken(rows)) < MIN_TAKERS:
        return []
    rates = unit_rates(exam, qs, rows)
    weak = [{"key": k, "title": u["title"], "rate": u["rate"]} for k, u in rates.items() if u["rate"] >= WEAK_RATE]
    weak.sort(key=lambda w: (-w["rate"], w["title"]))
    return weak[:MAX_UNITS]


def _perfect_units(exam, qs, row):
    """이 교육생이 시험에서 다 맞힌 장."""
    if not row or row.get("absent") or not (row.get("marks") or {}):
        return set()
    pts = exam.get("points") or {}
    marks = row.get("marks") or {}
    lost = {}
    for q in qs:
        full = pts.get(q["kind"], 0) or 0
        key = q.get("unit_key") or ""
        if key and full:
            lost[key] = lost.get(key, False) or float(marks.get(q["id"]) or 0) < full
    return {k for k, v in lost.items() if not v}


def _exam_qs(exam_id):
    return store.select("exam_questions", {"exam_id": f"eq.{exam_id}", "select": "id,kind,unit_key,unit_title"})


def _exam_rows(exam_id):
    return store.select("exam_results", {"exam_id": f"eq.{exam_id}", "select": "*"})


def exam_review(exam, now=None):
    """시험 상세(교사)용: {"units": [...], "until": 끝나는 때 ISO, "active": 지금 복습 중인지} 또는 None."""
    if exam.get("status") != "locked" or exam.get("retake_of"):
        return None
    rows = _exam_rows(exam["id"])
    at = done_at(exam, rows)
    if not rows or not at:
        return None
    units = weak_units(exam, _exam_qs(exam["id"]), rows)
    until = at + timedelta(days=REVIEW_DAYS)
    import textbook
    book = textbook.current_book() or {}
    return {"units": units, "until": until.isoformat(), "taken": len(_taken(rows)), "min": MIN_TAKERS,
            "active": bool(units) and (now or _utc()) <= until and exam.get("book_id") == book.get("id"),
            "same_book": exam.get("book_id") == book.get("id")}


def focus_for(user_id, book_id, now=None):
    """이 교육생의 매일 문제·웰디에 더 넣을 장 → {장 key: {"title", "rate", "exam"}}. 실패하면 {}."""
    if not user_id or not book_id:
        return {}
    now = now or _utc()
    ck = (user_id, book_id)
    hit = _cache.get(ck)
    if hit and time.time() - hit[0] < CACHE_SEC:
        return hit[1]
    out = {}
    try:
        cids = manage.course_ids_of(user_id)
        exams = store.select("exams", {"course_id": f"in.({','.join(sorted(cids))})", "status": "eq.locked",
                                       "book_id": f"eq.{book_id}", "select": "*"}) if cids else []
        for e in exams:
            if e.get("retake_of") or (e.get("targets") and user_id not in e["targets"]):
                continue
            rows = _exam_rows(e["id"])
            at = done_at(e, rows)
            if not rows or not at or now - at > timedelta(days=REVIEW_DAYS) or at > now + timedelta(days=1):
                continue
            qs = _exam_qs(e["id"])
            skip = _perfect_units(e, qs, next((r for r in rows if r["user_id"] == user_id), None))
            for w in weak_units(e, qs, rows):
                if w["key"] in skip:
                    continue
                if w["key"] not in out or out[w["key"]]["rate"] < w["rate"]:
                    out[w["key"]] = {"title": w["title"], "rate": w["rate"], "exam": e.get("title") or ""}
    except Exception as x:  # noqa: BLE001  (시험 표가 없거나 읽기 실패 → 복습 없이)
        print("[exam_review] 복습 장 못 찾음", str(x)[:160], flush=True)
        out = {}
    _cache[ck] = (time.time(), out)
    return out


def clear_cache():
    _cache.clear()


def tutor_units(user, book):
    """웰디 화면 추천 질문: 복습할 장 → [{"key", "name", "rate"}] (장 이름은 번호를 뗀 짧은 이름)."""
    import tutor
    focus = focus_for(user["id"], book["id"])
    if not focus:
        return []
    titles = {k: t for k, t, *_ in daily.book_units(book)}
    out = []
    for k, f in sorted(focus.items(), key=lambda kv: -kv[1]["rate"]):
        title = titles.get(k) or f["title"]
        name = tutor.TITLE_NUM_RE.sub("", title.split("›")[-1]).strip()
        if len(name) >= 2:
            out.append({"key": k, "name": name, "rate": f["rate"]})
    return out
