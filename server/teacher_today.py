"""교사 홈 "오늘 우리 반" (디자인 7단계).

GET /boards/courses/{cid}/today
- counts / lists: 챙길 것 3가지 (가입 승인 대기, 오늘의 문제 다 안 푼 교육생, 이번 주 사진 안 낸 교육생)
- 교사 보드 값(course, teachers, students, summary, can_care)도 같이 돌려줌
- help: 도움이 필요한 교육생 (이유 코드와 함께, 이유 많은 순)
    low_score     최근 점수가 합격 점수 미만 (n = 최근 점수)
    score_down    최근 점수가 그 전 평균보다 3점 넘게 떨어짐
    no_photo      마지막 사진이 7일 넘게 전 (n = 지난 날 수, 사진이 한 번도 없으면 n = None)
    daily_missed  오늘의 문제를 평일 2일 넘게 연속으로 안 풂 (n = 안 푼 평일 수, 오늘은 빼고 셈)
    absent_often  지난 7일 출석 체크에서 2번 넘게 결석 (n = 결석 수, 출석 체크를 켰을 때만)
- attendance: 오늘 출석 요약 (attendance.today_summary)
- safety: 오늘 안전 점검 요약 (safety.today_summary, 관리자가 켰을 때만)
교육생 카드(점수·추이·이번 주 제출)는 기존 교사 보드(/boards/courses/{cid})와 같은 계산을 쓴다.
"""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends

import accounts
import attendance
import safety
import daily
import manage
import scoring
import store

router = APIRouter()

PHOTO_DAYS = 7      # 이 날 수 넘게 사진이 없으면 챙김
DAILY_MISSED = 2    # 오늘의 문제를 이 평일 수 이상 연속으로 안 풀면 챙김
ABSENT_OFTEN = 2   # 지난 7일 결석이 이만큼이면 챙김 (예시 값)
LOOKBACK = 21       # 오늘의 문제 기록을 보는 날 수


def _weekdays_between(last: date | None, today: date, floor: date) -> int:
    """last 다음 날부터 어제까지의 평일 수 (last 가 없으면 floor 부터)."""
    d = (last + timedelta(days=1)) if last else floor
    n = 0
    while d < today:
        if d.weekday() < 5:
            n += 1
        d += timedelta(days=1)
    return n


def _days_ago(iso: str | None, now: datetime) -> int | None:
    if not iso:
        return None
    try:
        t = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    # 한국 날짜로 센다 (어제 저녁 사진 = 1일 전)
    return max(0, (daily.today(now) - daily.today(t)).days)


@router.get("/boards/courses/{cid}/today")
def course_today(cid: str, user=Depends(accounts.current_user)):
    board = manage.board_course(cid, user)   # 권한 확인·교육생 카드 계산을 그대로 씀
    cards = board["students"]
    active = [c for c in cards if c["status"] == "active"]
    ids = [c["id"] for c in active]
    today = daily.today()
    since = today - timedelta(days=LOOKBACK)
    now = datetime.now(timezone.utc)
    pass_score = int(scoring.criteria().get("pass_score", 80))

    # 오늘의 문제: 날짜별 푼 수 (한 번에 가져옴)
    answered: dict[str, dict[str, int]] = {}
    need_today: dict[str, int] = {}
    if ids:
        inn = f"in.({','.join(ids)})"
        for r in store.select_all("daily_answers", {"user_id": inn, "day": f"gte.{since.isoformat()}", "select": "user_id,day",
                                                    "order": "user_id.asc,day.asc,question_id.asc"}):
            by_day = answered.setdefault(r["user_id"], {})
            by_day[r["day"]] = by_day.get(r["day"], 0) + 1
        for r in store.select("daily_sets", {"user_id": inn, "day": f"eq.{today.isoformat()}", "select": "user_id,question_ids"}):
            need_today[r["user_id"]] = len(r.get("question_ids") or [])
    total = daily.daily_total()
    att = attendance.today_summary(cid, ids)
    often = att.get("absent_often") or {}

    def brief(c):
        return {"id": c["id"], "name": c["name"], "avatar_url": c.get("avatar_url"), "avatar_key": c.get("avatar_key")}

    daily_left, no_photo_week, help_rows = [], [], []
    for c in active:
        by_day = answered.get(c["id"], {})
        done_today = by_day.get(today.isoformat(), 0)
        need = need_today.get(c["id"], total)
        if done_today < need:
            daily_left.append({**brief(c), "done": done_today, "total": need})
        if not c["week_count"]:
            no_photo_week.append(brief(c))

        reasons = []
        if c["last_score"] is not None and c["last_score"] < pass_score:
            reasons.append({"code": "low_score", "n": c["last_score"]})
        if c["trend"] == "down":
            reasons.append({"code": "score_down", "n": None})
        ago = _days_ago(c.get("last_at"), now)
        if ago is None or ago > PHOTO_DAYS:
            reasons.append({"code": "no_photo", "n": ago})
        if done_today:
            missed = 0  # 오늘 풀기 시작했으면 챙기지 않음
        else:
            days = sorted(by_day)
            missed = _weekdays_between(date.fromisoformat(days[-1]) if days else None, today, since)
        if missed >= DAILY_MISSED:
            reasons.append({"code": "daily_missed", "n": missed})
        if often.get(c["id"], 0) >= ABSENT_OFTEN:
            reasons.append({"code": "absent_often", "n": often[c["id"]]})
        if reasons:
            help_rows.append({**brief(c), "last_score": c["last_score"], "trend": c["trend"], "reasons": reasons})

    # 이유가 많은 사람, 점수가 낮은 사람 먼저
    help_rows.sort(key=lambda h: (-len(h["reasons"]), h["last_score"] if h["last_score"] is not None else -1, h["name"]))
    pending = [brief(c) for c in cards if c["status"] == "pending"]
    return {
        **board,   # course, teachers, students, summary, can_care (교사 보드와 같은 값: 한 번에 받게)
        "counts": {"pending": len(pending), "daily_left": len(daily_left), "no_photo_week": len(no_photo_week)},
        "lists": {"pending": pending, "daily_left": daily_left, "no_photo_week": no_photo_week},
        "help": help_rows,
        "daily": {"count": len(active), "finished": len(active) - len(daily_left)},
        "pass_score": pass_score,
        "attendance": {k: v for k, v in att.items() if k != "absent_often"},
        "safety": safety.today_summary(cid),
    }
