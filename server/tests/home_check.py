"""디자인 3단계 시험: 교육생 홈 /home 이 한 번에 값을 돌려주는지.
실행: python -m tests.home_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
from tests import fake_db as db


def main():
    db.install()
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    u = db.insert_rows("users", {"login_id": "s1", "login_key": "s1", "name": "김민준", "role": "student",
                                 "password_hash": accounts.hash_password("p")})[0]
    db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid}, returning=False)
    H = {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": "s1", "password": "p"}).json()["token"]}

    # 아무것도 없을 때: 칸은 비어 있어도 200
    r = c.get("/home", headers=H)
    assert r.status_code == 200, r.text
    j = r.json()
    assert set(j) == {"today", "practice", "study", "yard", "news"}
    assert j["practice"]["latest"] is None and j["practice"]["recent"] == [] and j["today"]["photo"] is False
    assert j["study"] is None and j["today"]["daily"] is None

    # 분석 3개 (하나는 실패, 하나는 오늘)
    now = datetime.now(timezone.utc)

    def sub(created, wmin, wmax, dev, status="ok"):
        return db.insert_rows("submissions", {
            "user_id": u["id"], "device_id": "-", "status": status, "created_at": created, "process": "FCAW",
            "position": "1G", "width_min_mm": wmin, "width_max_mm": wmax, "straight_max_dev_mm": dev,
            "defect_types": [], "photo_path": "x.jpg",
            "result": {"bead": {"width": {"min_mm": wmin, "max_mm": wmax}, "straightness": {"max_dev_mm": dev}}, "defects": []}})[0]["id"]

    old = sub((now - timedelta(days=3)).isoformat(), 7, 10, 2.5)
    new = sub(now.isoformat(), 8, 8.8, 0.4)
    sub(now.isoformat(), 8, 9, 1, status="marker_not_found")
    j = c.get("/home", headers=H).json()
    p = j["practice"]
    assert p["latest"]["id"] == new and p["latest"]["score"] == 100, p
    assert [x["id"] for x in p["recent"]] == [old, new], p["recent"]   # 옛날 → 최근
    assert j["today"]["photo"] is True and p["count"] == 3
    print("home_check OK")


if __name__ == "__main__":
    main()
