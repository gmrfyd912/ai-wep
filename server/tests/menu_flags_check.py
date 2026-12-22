"""메뉴 정리 2단계 시험: /menu/flags (꺼 둔 기능 알려 주기).
실행: python -m tests.menu_flags_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import attendance
import cert
import notice
import portfolio
import safety
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    for m in (attendance, cert, notice, portfolio, safety):  # 15초 기억 비우기
        if hasattr(m, "_cache"):
            m._cache["value"] = None
    c = TestClient(server.app)
    db.insert_rows("users", {"login_id": "s1", "login_key": "s1", "name": "s1", "role": "student", "status": "active",
                             "password_hash": accounts.hash_password("p")})
    S = {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": "s1", "password": "p"}).json()["token"]}
    assert c.get("/menu/flags").status_code == 401
    j = c.get("/menu/flags", headers=S).json()["on"]
    # 기본값: 공지·안전 점검은 꺼짐, 나머지는 켜짐
    assert j == {"lesson": True, "meeting": True, "attendance": True, "safety": False, "notice": False, "cert": True, "portfolio": True}, j
    db.SETTINGS["meetings"] = {"on": False}
    db.SETTINGS["notice"] = {"on": True}
    notice._cache["value"] = None
    j = c.get("/menu/flags", headers=S).json()["on"]
    assert j["meeting"] is False and j["notice"] is True, j
    print("menu_flags_check OK")


if __name__ == "__main__":
    main()
