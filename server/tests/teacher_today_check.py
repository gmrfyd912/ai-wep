"""디자인 7단계 시험: 교사 홈 "오늘 우리 반" /boards/courses/{cid}/today.
실행: python -m tests.teacher_today_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course, status="active"):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": status,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    good = user("good", "student", cid)      # 잘하는 교육생: 챙길 것 없음
    weak = user("weak", "student", cid)      # 점수 낮음 + 사진 오래됨 + 문제 안 풂
    new = user("new", "student", cid)        # 사진 한 번도 없음
    wait = user("wait", "student", cid, status="pending")
    user("t1", "teacher", cid)
    user("t2", "teacher", other)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    T1, T2 = tok("t1"), tok("t2")

    now = datetime.now(timezone.utc)

    def sub(uid, days, wmin, wmax, dev):
        db.insert_rows("submissions", {
            "user_id": uid, "device_id": "-", "status": "ok", "created_at": (now - timedelta(days=days)).isoformat(),
            "process": "FCAW", "position": "1G", "width_min_mm": wmin, "width_max_mm": wmax, "straight_max_dev_mm": dev,
            "defect_types": [], "photo_path": "x.jpg",
            "result": {"bead": {"width": {"min_mm": wmin, "max_mm": wmax}, "straightness": {"max_dev_mm": dev}}, "defects": []}})

    sub(good, 0, 8, 8.8, 0.4)                 # 오늘, 100점
    sub(weak, 12, 8, 8.8, 0.4)                # 12일 전 좋은 점수
    sub(weak, 10, 5, 12, 4)                   # 10일 전 낮은 점수 (최근)
    today = daily.today()
    total = daily.daily_total()
    for q in range(total):                    # good 은 오늘 다 풂
        db.insert_rows("daily_answers", {"user_id": good, "day": today.isoformat(), "question_id": f"q{q}", "kind": "mc",
                                         "score": 10, "graded_by": "auto"}, returning=False)

    # 다른 반 교사는 못 봄
    assert c.get(f"/boards/courses/{cid}/today", headers=T2).status_code == 404

    r = c.get(f"/boards/courses/{cid}/today", headers=T1)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["counts"] == {"pending": 1, "daily_left": 2, "no_photo_week": 2}, j["counts"]
    assert [p["id"] for p in j["lists"]["pending"]] == [wait]
    assert {x["id"] for x in j["lists"]["daily_left"]} == {weak, new}
    assert j["daily"] == {"count": 3, "finished": 1}

    help_ids = [h["id"] for h in j["help"]]
    assert good not in help_ids and wait not in help_ids, help_ids
    assert help_ids[0] == weak, help_ids      # 이유가 가장 많은 사람이 맨 위
    codes = {x["code"]: x["n"] for x in j["help"][0]["reasons"]}
    assert codes["low_score"] < j["pass_score"] and codes["no_photo"] == 10, codes
    assert "score_down" in codes and "daily_missed" in codes, codes
    newbie = next(h for h in j["help"] if h["id"] == new)
    assert {"code": "no_photo", "n": None} in newbie["reasons"], newbie
    print("teacher_today_check OK")


if __name__ == "__main__":
    main()
