"""점검 숫자 고침 시험 (2026-12-05, 고4·고6·고7).
- Supabase 처럼 한 번에 1000행까지만 주게 해도 랭킹·반 평균이 끝까지 읽는지
- 과정 카드 평균 = 교사 보드 요약 평균 (계산 한 가지)
- 월요일 0~9시(한국) 사진도 '이번 주'에 들어가는지
실행: python -m tests.numbers_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import manage
from tests import fake_db as db

KST = timezone(timedelta(hours=9))


def H(tok):
    return {"Authorization": f"Bearer {tok}"}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    real_select = db.select

    def capped(table, params):   # 진짜 Supabase: limit 이 없거나 커도 1000행까지만
        p = dict(params)
        p["limit"] = str(min(int(p.get("limit", 1000)), 1000))
        return real_select(table, p)
    db.select = capped
    import store
    store.select = capped

    c = TestClient(server.app)
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("pass1")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": c1}, returning=False)
        return u["id"], H(c.post("/auth/login", json={"login_id": lid, "password": "pass1"}).json()["token"])

    s1, S1 = user("s1", "student")
    s2, _ = user("s2", "student")
    t1, T1 = user("t1", "teacher")

    def sub(uid, created, wmax):
        db.insert_rows("submissions", {"user_id": uid, "device_id": "-", "status": "ok", "created_at": created,
                                       "process": "FCAW", "position": "1G", "work_type": "plate",
                                       "width_min_mm": 8, "width_max_mm": wmax, "straight_max_dev_mm": 0.4,
                                       "defect_types": []}, returning=False)

    # s1: 오래된 낮은 점수 1200장, s2: 2장 (평균 방식에 따라 숫자가 달라지게)
    old = datetime(2020, 1, 1, tzinfo=KST)
    for i in range(1200):
        sub(s1, (old + timedelta(minutes=i)).isoformat(), 10)
    week = manage.week_start_iso()
    monday_early = (datetime.fromisoformat(week) + timedelta(hours=3)).astimezone(timezone.utc).isoformat()
    sub(s2, monday_early, 8.8)                  # 월요일 03시(한국) = 일요일 18시 UTC 로 저장된 사진
    sub(s2, week[:10] + "T12:00:00+09:00", 8.8)

    # 고7: 이번 주 = 2장 (UTC 로 저장된 월요일 새벽 포함)
    board = c.get(f"/boards/courses/{c1}", headers=T1).json()
    k = {x["login_id"]: x for x in board["students"]}
    assert k["s2"]["week_count"] == 2, k["s2"]
    assert board["summary"]["weekly_submissions"] == 2, board["summary"]
    # 고4: 1000장 넘게 끝까지 읽음
    assert k["s1"]["total"] == 1200, k["s1"]["total"]
    # 고6: 과정 카드 평균 = 교사 보드 요약 평균
    card = next(x for x in c.get("/boards/courses", headers=T1).json() if x["id"] == c1)
    assert card["avg_score"] == board["summary"]["avg_score"], (card["avg_score"], board["summary"]["avg_score"])
    assert card["scored_count"] == 1202 and card["weekly_submissions"] == 2, card
    # 고4: 랭킹(전체 기간)에 1000장 뒤의 사진도 들어감 (s2 는 최근 사진이라 1000장 컷에서 빠졌었음)
    r = c.get("/ranking?period=all", headers=S1).json()
    names = [x["name"] for x in r["rows"]]
    assert "s1" in names and "s2" in names, r
    print("numbers_check OK")


if __name__ == "__main__":
    main()
