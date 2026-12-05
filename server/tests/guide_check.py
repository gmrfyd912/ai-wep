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
    get = lambda h: {k: v for k, v in c.get("/guide", headers=h).json().items() if k in ("ok", "seen", "off")}

    assert get(S1) == {"ok": True, "seen": {}, "off": False}
    assert c.post("/guide/seen", json={"id": "student.home", "ver": 1}, headers=S1).json()["ok"]
    assert c.post("/guide/seen", json={"id": "student.upload", "ver": 2}, headers=S1).json()["ok"]
    assert get(S1)["seen"] == {"student.home": 1, "student.upload": 2}
    assert get(S2)["seen"] == {}, "다른 사람 기억과 섞이면 안 됨"
    assert c.post("/guide/seen", json={"id": "Bad Name!", "ver": 1}, headers=S1).json()["ok"] is False

    assert c.post("/guide/off", json={"off": True}, headers=S1).json() == {"ok": True}
    assert get(S1)["off"] is True and get(S1)["seen"]["student.home"] == 1
    assert c.post("/guide/reset", json={"ids": ["student.home"]}, headers=S1).json() == {"ok": True}
    r = get(S1)
    assert r["seen"] == {"student.upload": 2} and r["off"] is False, r
    c.post("/guide/reset", json={"ids": []}, headers=S1)
    assert get(S1)["seen"] == {}
    assert c.get("/guide").status_code == 401

    # 홈·탭 5개 안내를 끝까지 다 보면 '웰디의 조선소' 보상 (한 번만, 조선소를 시작한 교육생만)
    import game
    s1 = next(u for u in db.TABLES["users"] if u["login_id"] == "s1")["id"]
    added = []
    game._buildings = lambda u: [{"kind": "hq", "level": 1}] if u == s1 else []
    game.clip_for = lambda u, reward, bal, cap: dict(reward)
    game.balance = lambda rows: {}
    game.ledger = lambda u: []
    game.caps = lambda b: {}
    game._add = lambda u, rows, **k: (added.append((u, rows)), db.upsert("game_ledger", [{**r, "user_id": u} for r in rows], "user_id,key", ignore=True))[0]
    tabs = ["student.home", "student.theory", "student.upload", "student.community", "student.records"]
    for i, tid in enumerate(tabs):
        r = c.post("/guide/seen", json={"id": tid, "ver": 1, "done": True}, headers=S1).json()
        assert r["ok"] and (r["reward"] is None) == (i < 4), (tid, r)
    assert r["reward"] == {"steel": 200}, r
    c.post("/guide/reset", json={"ids": []}, headers=S1)
    for tid in tabs:
        r = c.post("/guide/seen", json={"id": tid, "ver": 1, "done": True}, headers=S1).json()
    assert r["reward"] is None and len(added) == 1, "처음부터 다시 봐도 한 번만"
    for tid in tabs:   # 조선소를 시작 안 한 사람은 없음
        r = c.post("/guide/seen", json={"id": tid, "ver": 1, "done": True}, headers=S2).json()
    assert r["reward"] is None
    c.post("/guide/reset", json={"ids": []}, headers=S1)
    db.TABLES["game_ledger"] = []
    for tid in tabs:   # 그만 보기(done 없음)는 보상 없음
        r = c.post("/guide/seen", json={"id": tid, "ver": 1}, headers=S1).json()
    assert r["reward"] is None

    # 예시 사진으로 연습 분석: 예시 결과 (기록에 안 남음)
    before = len(db.TABLES.get("submissions", []))
    r = c.get("/submissions/sample", headers=S1).json()
    assert r["sample"] and r["status"] == "ok" and r["score"]["score"] > 0 and r["photo_url"].endswith("/sample/photo.jpg"), r
    assert len(db.TABLES.get("submissions", [])) == before
    assert c.get("/sample/photo.jpg").status_code == 200 and c.get("/sample/x.jpg").status_code == 404
    assert c.get("/submissions/sample").status_code == 401

    # 관리자: 모든 사람 안내 켜기/끄기, 본 표시 지우기
    db.insert_rows("users", {"login_id": "ad", "login_key": "ad", "name": "ad", "role": "admin", "status": "active",
                             "password_hash": accounts.hash_password("p")})
    AD = tok("ad")
    assert c.get("/manage/guide", headers=S1).status_code == 403
    assert c.get("/manage/guide", headers=AD).json() == {"on": True, "reset_at": None}
    assert c.put("/manage/guide", json={"on": False}, headers=AD).json()["on"] is False
    assert c.get("/guide", headers=S1).json()["global_on"] is False
    c.put("/manage/guide", json={"on": True}, headers=AD)
    c.post("/guide/seen", json={"id": "student.home", "ver": 1}, headers=S1)
    assert get(S1)["seen"]
    import time; time.sleep(0.01)
    at = c.post("/manage/guide/reset", headers=AD).json()["reset_at"]
    r = c.get("/guide", headers=S1).json()
    assert r["seen"] == {} and r["reset_at"] == at and r["global_on"] is True, r
    time.sleep(0.01)
    c.post("/guide/seen", json={"id": "student.theory", "ver": 2}, headers=S1)
    assert get(S1)["seen"] == {"student.theory": 2}, "지운 뒤 새로 본 것만 남아야 함"
    guide._cache["v"] = None

    # 표가 없을 때 (SQL 실행 전): 오류 없이 빈 값, 저장은 ok False
    real = store.select

    def broken(table, params):
        if table == "user_guides":
            raise RuntimeError("relation does not exist")
        return real(table, params)
    store.select = broken
    guide.store.select = broken
    assert get(S1) == {"ok": False, "seen": {}, "off": False}
    assert c.post("/guide/seen", json={"id": "student.home", "ver": 1}, headers=S1).json()["ok"] is False
    store.select = real
    guide.store.select = real
    print("guide_check OK")


if __name__ == "__main__":
    main()
