"""창고 지키기 시험 (박사 결정 2026-11-29): 강판·용접봉은 어떤 길로도 창고 용량을 못 넘는다.
관리자 지급 자르기·버려진 양 알림·예전 초과분 덜어 내기·레벨 맞추기 창고 가득 채우기·되돌리기 덜어 내기.
실행: python -m tests.storecap_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import game
from tests import fake_db as db
from tests.textbook_check import H


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)
    ids, hd = {}, {}
    for n, role in (("s1", "student"), ("ad", "admin")):
        u = db.insert_rows("users", {"login_id": n, "login_key": n, "name": n, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        ids[n] = u["id"]
        hd[n] = H(c.post("/auth/login", json={"login_id": n, "password": "p"}).json()["token"])
    s1, S1, AD = ids["s1"], hd["s1"], hd["ad"]
    st = c.get("/game/state", headers=S1).json()
    cap, res = st["caps"], st["resources"]
    assert st["dropped"] is None

    # 1) 관리자 지급: 창고 자리만큼만, 못 들어간 양은 dropped
    r = c.post("/admin/game/grant", headers=AD, json={"user_id": s1, "steel": 5000, "rods": 10, "tech": 50}).json()
    assert r["resources"]["steel"] == cap["steel"], r["resources"]
    assert r["resources"]["tech"] == res["tech"] + 50
    assert r["dropped"]["steel"] == 5000 - (cap["steel"] - res["steel"]) and r["dropped"]["rods"] == 0, r["dropped"]
    st = c.get("/game/state", headers=S1).json()
    assert st["dropped"] is None, "관리자 요청의 버려짐은 교육생 화면 알림이 아님"
    # 회수(음수)는 그대로
    r = c.post("/admin/game/grant", headers=AD, json={"user_id": s1, "steel": -100}).json()
    assert r["resources"]["steel"] == cap["steel"] - 100 and r["dropped"] is None

    # 2) 장부 쓰기 한 곳에서 자르기 (게임 '오늘의 할 일' 보상 같은 길)
    lost = game._add(s1, [{"key": "todo:test", "steel": 300, "tech": 10, "note": "todo"}])
    assert lost == {"steel": 200, "rods": 0}, lost
    assert game.balance(game.ledger(s1))["steel"] == cap["steel"]
    game.take_dropped(s1)

    # 3) 예전에 넘친 자원 (직접 넣은 줄) → 게임을 열면 용량까지 덜어 내고 알림
    db.insert_rows("game_ledger", {"user_id": s1, "key": "old_over", "steel": 4000, "rods": 2000, "tech": 0, "passes": 0, "fame": 0, "note": ""})
    st = c.get("/game/state", headers=S1).json()
    assert st["resources"]["steel"] == cap["steel"] and st["resources"]["rods"] == cap["rods"], st["resources"]
    assert st["dropped"]["steel"] == 4000 and st["dropped"]["rods"] > 0, st["dropped"]
    assert any(x["key"].startswith("cap_trim:") for x in db.TABLES["game_ledger"] if x["user_id"] == s1)
    assert c.get("/game/state", headers=S1).json()["dropped"] is None   # 한 번만

    # 4) 레벨 맞추기 → 그 레벨 창고 용량만큼 가득
    r = c.post("/admin/game/preset", headers=AD, json={"user_id": s1, "level": 6})
    assert r.status_code == 200, r.text
    st = c.get("/game/state", headers=S1).json()
    assert st["caps"]["steel"] > cap["steel"]
    assert st["resources"]["steel"] == st["caps"]["steel"] and st["resources"]["rods"] == st["caps"]["rods"], (st["resources"], st["caps"])
    assert r.json()["filled"]["steel"] == st["caps"]["steel"] - cap["steel"], r.json()["filled"]
    assert st["dropped"] is None
    big = st["caps"]

    # 5) 낮은 레벨로 맞추면 새 용량에 맞춰 (덜어 냄)
    r = c.post("/admin/game/preset", headers=AD, json={"user_id": s1, "level": 2})
    st = c.get("/game/state", headers=S1).json()
    assert st["caps"]["steel"] < big["steel"]
    assert st["resources"]["steel"] == st["caps"]["steel"] and r.json()["filled"]["steel"] < 0, (st["resources"], r.json()["filled"])

    # 6) 되돌리기(6레벨로) 는 채우지 않음: 창고만 커지고 자원은 그대로
    small = st["resources"]
    r = c.post("/admin/game/preset/undo", headers=AD, json={"user_id": s1, "level": 0})
    assert r.status_code == 200, r.text
    st = c.get("/game/state", headers=S1).json()
    assert st["resources"]["steel"] == small["steel"] and st["caps"]["steel"] == big["steel"], (st["resources"], st["caps"])

    # 7) 홈: 보너스 칸에 창고 남은 자리
    db.SETTINGS["game"] = {**(db.SETTINGS.get("game") or {}), "home_bonus_on": True}
    h = c.get("/home", headers=S1)
    assert h.status_code == 200, h.text
    assert h.json()["yard"]["room"]["steel"] == big["steel"] - small["steel"], h.json()["yard"]
    print("storecap_check OK")


if __name__ == "__main__":
    main()
