"""웰디 사용법 안내 시험: 본 안내 기억·끄기·처음부터 다시가 사람마다 따로 되는지, 이상한 이름은 막는지,
표가 없어도(SQL 실행 전) 오류 없이 빈 값으로 답하는지.
실행: python -m tests.guide_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import guide
import store
from tests import fake_db as db


def main():
    db.install()
    c = TestClient(server.app)
    for lid, role in (("s1", "student"), ("s2", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2 = tok("s1"), tok("s2")
    get = lambda h: c.get("/guide", headers=h).json()

    assert get(S1) == {"ok": True, "seen": {}, "off": False}
    assert c.post("/guide/seen", json={"id": "student.home", "ver": 1}, headers=S1).json() == {"ok": True}
    assert c.post("/guide/seen", json={"id": "student.upload", "ver": 2}, headers=S1).json() == {"ok": True}
    assert get(S1)["seen"] == {"student.home": 1, "student.upload": 2}
    assert get(S2)["seen"] == {}, "다른 사람 기억과 섞이면 안 됨"
    assert c.post("/guide/seen", json={"id": "Bad Name!", "ver": 1}, headers=S1).json() == {"ok": False}

    assert c.post("/guide/off", json={"off": True}, headers=S1).json() == {"ok": True}
    assert get(S1)["off"] is True and get(S1)["seen"]["student.home"] == 1
    assert c.post("/guide/reset", json={"ids": ["student.home"]}, headers=S1).json() == {"ok": True}
    r = get(S1)
    assert r["seen"] == {"student.upload": 2} and r["off"] is False, r
    c.post("/guide/reset", json={"ids": []}, headers=S1)
    assert get(S1)["seen"] == {}
    assert c.get("/guide").status_code == 401

    # 표가 없을 때 (SQL 실행 전): 오류 없이 빈 값, 저장은 ok False
    real = store.select

    def broken(table, params):
        if table == "user_guides":
            raise RuntimeError("relation does not exist")
        return real(table, params)
    store.select = broken
    guide.store.select = broken
    assert get(S1) == {"ok": False, "seen": {}, "off": False}
    assert c.post("/guide/seen", json={"id": "student.home", "ver": 1}, headers=S1).json() == {"ok": False}
    store.select = real
    guide.store.select = real
    print("guide_check OK")


if __name__ == "__main__":
    main()
