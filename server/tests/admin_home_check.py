"""디자인 8단계 시험: 관리자 첫 화면 현황 숫자 /admin/overview, 홈 오늘 할 일 보너스 /home/bonus.
실행: python -m tests.admin_home_check"""
from datetime import datetime, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import game
import home
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role, status="active"):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": status,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid}, returning=False)
        return u["id"]

    sid = user("s1", "student")
    user("s2", "student", status="pending")
    user("admin", "admin")
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, S = tok("admin"), tok("s1")

    # ---- 관리자 현황 숫자 ----
    assert c.get("/admin/overview", headers=S).status_code == 403
    now = datetime.now(timezone.utc).isoformat()
    db.insert_rows("submissions", {"user_id": sid, "device_id": "-", "status": "ok", "created_at": now, "photo_path": "x.jpg",
                                   "defect_types": [], "result": {}}, returning=False)
    db.insert_rows("submissions", {"user_id": sid, "device_id": "-", "status": "ok", "created_at": "2020-01-01T00:00:00+00:00",
                                   "photo_path": "x.jpg", "defect_types": [], "result": {}}, returning=False)
    db.insert_rows("quiz_questions", {"book_id": "b", "kind": "ox", "question": "q", "status": "active", "report_count": 2}, returning=False)
    db.insert_rows("quiz_questions", {"book_id": "b", "kind": "ox", "question": "q2", "status": "active", "report_count": 0}, returning=False)
    j = c.get("/admin/overview", headers=A).json()
    assert j["pending"] == 1 and j["analyses_today"] == 1 and j["reported"] == 1, j
    assert j["tutor_today"] in (0, None), j

    # ---- 자료 백업 상태 ----
    from datetime import timedelta
    assert j["backup"]["state"] == "none", j["backup"]
    old = (datetime.now(timezone.utc) - timedelta(hours=40)).isoformat()
    db.insert_rows("backup_log", {"kind": "backup", "ok": True, "rows": 10, "new_photos": 2, "drive_free": 5, "created_at": old}, returning=False)
    assert c.get("/admin/overview", headers=A).json()["backup"]["state"] == "stale"
    db.insert_rows("backup_log", {"kind": "backup", "ok": True, "rows": 12, "new_photos": 3, "drive_free": 5, "created_at": now}, returning=False)
    bk = c.get("/admin/overview", headers=A).json()["backup"]
    assert bk["state"] == "ok" and bk["rows"] == 12 and bk["new_photos"] == 3 and bk["verify_at"] is None, bk
    db.insert_rows("backup_log", {"kind": "backup", "ok": False, "message": "x", "created_at": datetime.now(timezone.utc).isoformat()}, returning=False)
    db.insert_rows("backup_log", {"kind": "verify", "ok": True, "created_at": now}, returning=False)
    bk = c.get("/admin/overview", headers=A).json()["backup"]
    assert bk["state"] == "failed" and bk["rows"] == 12 and bk["failed_at"] and bk["verify_ok"] is True, bk

    # ---- 오늘 할 일 보너스 ----
    assert c.get("/game/state", headers=S).status_code == 200   # 조선소 시작
    st = {"daily": False, "photo": False, "yard": False}
    real_yard = home._yard
    home._daily = lambda u: {"ready": True, "done": 3 if st["daily"] else 1, "total": 3}
    home._practice = lambda u, li: {"photo_today": st["photo"], "count": 1, "latest": None, "recent": []}

    def fake_yard(u):
        y = real_yard(u)
        if y and y.get("started") and st["yard"]:
            y["todo_done"] = y["todo_total"]
        return y
    home._yard = fake_yard

    b = c.get("/home", headers=S).json()["today"]["bonus"]
    assert b and b["ready"] is False and b["claimed"] is False and b["reward"]["tech"] == game.DEFAULTS["home_bonus_tech"], b
    r = c.post("/home/bonus", headers=S)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bonus_not_ready", r.text
    st.update(daily=True, photo=True, yard=True)
    assert c.get("/home", headers=S).json()["today"]["bonus"]["ready"] is True
    before = game.balance(game.ledger(sid))
    r = c.post("/home/bonus", headers=S)
    assert r.status_code == 200, r.text
    after = game.balance(game.ledger(sid))
    assert after["tech"] - before["tech"] == game.DEFAULTS["home_bonus_tech"], (before, after)
    assert r.json()["today"]["bonus"]["claimed"] is True
    assert c.post("/home/bonus", headers=S).json()["detail"]["code"] == "already"   # 하루 한 번
    assert c.get("/home", headers=S).json()["today"]["bonus"]["claimed"] is True

    # 관리자가 끄면 칸이 사라짐
    assert c.put("/admin/game-settings", headers=A, json={"home_bonus_on": False}).status_code == 200
    game._settings_cache["raw"] = None
    assert c.get("/home", headers=S).json()["today"]["bonus"] is None
    print("admin_home_check OK")


if __name__ == "__main__":
    main()
