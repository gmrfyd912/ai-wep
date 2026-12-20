"""땅 전체 공격 시험 (박사 승인 2026-12-20): 테두리 밖 어디든 내리기 → 길찾기·장벽·함정·함포 지원 → 끝내기·보상.
실행: PYTHONPATH=. python tests/land_check.py"""
import time
import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import game
import game_land as gland
import game_live as gl
from tests import fake_db as db
from tests.textbook_check import H

NOW = [datetime(2026, 12, 1, 1, 0, tzinfo=timezone.utc)]


def code(r):
    return r.json()["detail"]["code"]


def obj(i, t, x, y, w=1, h=1, hp=150, dmg=0, rng=0):
    return {"id": i, "type": t, "level": 1, "x": x, "y": y, "w": w, "h": h, "hp": hp, "dmg": dmg, "range": rng, "max": hp}


FRIG = {"id": "f", "kind": "frigate", "max_hp": 300, "attack": 50, "weapons": ["gun"]}
LAND = {"id": "l", "kind": "landing", "max_hp": 600, "attack": 70, "weapons": ["gun"]}


def sim_checks():
    # ① 같은 입력이면 늘 같은 결과
    drops = [{"t": 0, "kind": "welder", "x": 2.5, "y": 11.5}] * 6 + [{"t": 4, "kind": "forklift", "x": 21.5, "y": 11.5}]
    a = gland.simulate_land(gland.pirate_land(3), [FRIG, LAND], {"welder": 6, "forklift": 1}, drops, 24, 24)
    b = gland.simulate_land(gland.pirate_land(3), [FRIG, LAND], {"welder": 6, "forklift": 1}, drops, 24, 24)
    assert a["frames"] == b["frames"] and a["stars"] == b["stars"]
    # ② 못 내리는 곳: 건물 둘레 1칸 안·지도 밖, 남은 대원 없음 → 받지 않음
    base = [obj(0, "hq", 10, 10, 3, 3, hp=400), obj(1, "wall", 5, 5, hp=300)]
    bad = [{"t": 0, "kind": "welder", "x": 9.5, "y": 11.5},      # 본관 바로 옆
           {"t": 0, "kind": "welder", "x": 6.2, "y": 6.2},       # 장벽 둘레
           {"t": 0, "kind": "welder", "x": 30, "y": 3},          # 지도 밖
           {"t": 0, "kind": "welder", "x": 2.5, "y": 2.5},       # 좋음
           {"t": 0, "kind": "welder", "x": 2.5, "y": 3.5}]       # 대원이 1명뿐이라 안 됨
    r = gland.simulate_land(base, [LAND], {"welder": 1}, bad, 24, 24)
    why = [(e["refused"], e["why"]) for e in r["events"] if "refused" in e]
    assert why == [(0, "spot"), (1, "spot"), (2, "spot"), (4, "none")], why
    assert r["crew_sent"]["welder"] == 1 and r["drops"] == [{"t": 0, "kind": "welder", "x": 2.5, "y": 2.5}]
    # 장벽이 부서지면 그 둘레가 풀림
    assert not gland.can_drop(base, 24, 24, 6.2, 6.2)
    base[1]["hp"] = 0
    assert gland.can_drop(base, 24, 24, 6.2, 6.2)
    # ③ 장벽 고리 안의 본관: 대원은 장벽을 부수고 들어가 본관을 부숨 (지게차는 장벽에 2배)
    ring = [obj(0, "hq", 10, 10, 3, 3, hp=300)] + [obj(1 + i, "wall", x, y, hp=60) for i, (x, y) in enumerate(gland._ring(8, 8, 14, 14))]
    r = gland.simulate_land(ring, [LAND], {"welder": 4, "forklift": 1},
                            [{"t": 0, "kind": "welder", "x": 2.5, "y": 11.5}] * 4 + [{"t": 0, "kind": "forklift", "x": 2.5, "y": 11.5}], 24, 24)
    assert r["hq_down"], (r["pct"], r["ticks"])
    walls_down = sum(1 for h in r["frames"][-1]["b"][1:] if h == 0)
    assert 1 <= walls_down <= 3, walls_down   # 길을 내는 만큼만 부숨
    # 장벽에 틈이 있으면 돌아서 들어감 (장벽은 안 부숨)
    gap = [o for o in ring if not (o["type"] == "wall" and o["x"] == 8 and o["y"] == 11)]
    for i, o in enumerate(gap):
        o["id"] = i
        o["hp"] = o["max"]
    r = gland.simulate_land(gap, [LAND], {"welder": 4}, [{"t": 0, "kind": "welder", "x": 2.5, "y": 11.5}] * 4, 24, 24)
    assert r["hq_down"] and all(h > 0 for h in r["frames"][-1]["b"][1:]), "틈으로 들어감"
    # ④ 함포 지원: 군함마다 1번(대함 미사일이면 2번), 누른 곳 둘레 건물에 피해
    tgt = [obj(0, "hq", 10, 10, 3, 3, hp=1000), obj(1, "battery", 3, 3, hp=100, dmg=10, rng=3)]
    asm = {**FRIG, "weapons": ["gun", "asm"]}
    assert gland.gun_shots([FRIG, LAND]) == 2 and gland.gun_shots([asm]) == 2 and gland.gun_shots([{**FRIG, "kind": "submarine"}]) == 0
    r = gland.simulate_land(tgt, [FRIG], {}, [{"t": 0, "kind": "gun", "x": 3.5, "y": 3.5}, {"t": 1, "kind": "gun", "x": 3.5, "y": 3.5}], 24, 24)
    assert r["frames"][-1]["b"][1] == 0 and r["guns_left"] == 0 and any(e.get("refused") == 1 for e in r["events"]), r["frames"][-1]["b"]
    # ⑤ 숨은 함정: 안 보이고, 밟으면 둘레 대원이 다침 / 소나가 있으면 보이고 피해 감
    trap = [obj(0, "hq", 10, 10, 3, 3, hp=300), {**obj(1, "mine", 6, 11, hp=1), "dmg": 500}]
    d4 = [{"t": 0, "kind": "welder", "x": 2.5, "y": 11.5}] * 3
    r = gland.simulate_land(trap, [FRIG], {"welder": 3}, d4, 24, 24)
    assert r["base"][1].get("hidden") and any("boom" in e for e in r["events"]) and r["crew_lost"]["welder"] >= 1, r["crew_lost"]
    r = gland.simulate_land(trap, [{**FRIG, "weapons": ["gun", "sonar"]}], {"welder": 3}, d4, 24, 24)
    assert not r["base"][1].get("hidden") and not any("boom" in e for e in r["events"]) and r["hq_down"]
    # ⑥ 준비 시간: 아무것도 안 내리면 준비 30초 + 전투 2분 30초 뒤 별 0, 웰디 한 줄 평 nodrop
    r = gland.simulate_land(gland.pirate_land(1), [FRIG], {"welder": 2}, [], 24, 24)
    assert r["stars"] == 0 and r["ticks"] == gland.LAND_TICKS and gland.note_of(r)["id"] == "nodrop", (r["ticks"], gland.note_of(r))
    # 첫 대원을 일찍 내리면 그때 전투 시작
    r = gland.simulate_land(gland.pirate_land(1), [FRIG], {"welder": 2}, [{"t": 10, "kind": "welder", "x": 1.5, "y": 1.5}], 24, 24)
    assert r["start_tick"] == 10 and r["max_ticks"] == 10 + gland.BATTLE_TICKS
    # ⑦ 미사일 기지는 장비 대원 먼저, 근접 방어포가 있으면 피해가 줄어듦
    mis = [obj(0, "hq", 20, 20, 3, 3, hp=5000), obj(1, "missile", 5, 5, 2, 2, hp=99999, dmg=20, rng=6)]
    two = [{"t": 0, "kind": "welder", "x": 3.0, "y": 3.0}, {"t": 0, "kind": "forklift", "x": 9.5, "y": 9.5}]
    r = gland.simulate_land(mis, [FRIG], {"welder": 1, "forklift": 1}, two, 24, 24, end_tick=0)
    assert any(f == ["dc", 1, 1] for f in r["frames"][0]["f"]), r["frames"][0]["f"]
    hp_plain = r["frames"][0]["c"][1][2]
    r = gland.simulate_land(mis, [{**FRIG, "weapons": ["gun", "ciws"]}], {"welder": 1, "forklift": 1}, two, 24, 24, end_tick=0)
    assert r["frames"][0]["c"][1][2] > hp_plain
    # ⑧ 해적 기지: 단계마다 겹침 없이 만들어지고, 본부가 0번
    for st in range(1, 8):
        bs = gland.fleet_land("2026-12") if st == 7 else gland.pirate_land(st)
        assert bs[0]["type"] == "hq"
        cells = {}
        for o in bs:
            if o["type"] == "mine":
                continue
            for i in range(o["x"], o["x"] + o["w"]):
                for j in range(o["y"], o["y"] + o["h"]):
                    assert (i, j) not in cells and 0 <= i < 24 and 0 <= j < 24, (st, o, cells.get((i, j)))
                    cells[(i, j)] = o["id"]


def api_checks():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    game._now = lambda: NOW[0]
    c = TestClient(server.app)
    u = db.insert_rows("users", {"login_id": "s1", "login_key": "s1", "name": "s1", "role": "student", "status": "active",
                                 "password_hash": accounts.hash_password("p")})[0]
    S = H(c.post("/auth/login", json={"login_id": "s1", "password": "p"}).json()["token"])
    uid = u["id"]
    assert c.get("/game/state", headers=S).status_code == 200
    for b in db.TABLES["game_bases"]:
        b["crews"] = {"welder": 8, "fitter": 0, "forklift": 1, "transporter": 0, "pts": 0}
    fid, lid = str(uuid.uuid4()), str(uuid.uuid4())
    for sid, kind in ((fid, "frigate"), (lid, "landing")):
        db.insert_rows("game_ships", {"id": sid, "user_id": uid, "kind": kind, "stage": 4, "delivered_at": "2026-11-30T00:00:00+00:00",
                                      "hull": 1, "weapons": ["gun"], "damage": 0})
    # 데려갈 대원: 배 자리 합(호위함 4) 안, 가진 만큼
    assert code(c.post("/game/land/pirate/start", headers=S, json={"stage": 1, "ships": [fid], "crews": {"welder": 5}})) == "crew_room"
    assert code(c.post("/game/land/pirate/start", headers=S, json={"stage": 1, "ships": [lid], "crews": {"welder": 9}})) == "crew_short"
    assert code(c.post("/game/land/pirate/start", headers=S, json={"stage": 2, "ships": [fid]})) == "stage_locked"
    r = c.post("/game/land/pirate/start", headers=S, json={"stage": 1, "ships": [fid, lid], "crews": {"welder": 8, "forklift": 1}})
    assert r.status_code == 200, r.text
    sid, bt = r.json()["id"], r.json()["battle"]
    assert bt["land"] and bt["guns"] == 2 and bt["map"]["w"] == 24 and bt["landed_at"] is None
    # 한꺼번에 내리기 (0.4초 동안 모은 것), 테두리 안은 계산에서 빠짐
    batch = [{"t": 0, "kind": "welder", "x": 1.5, "y": 11.5 + i * 0.3} for i in range(4)] + [{"t": 0, "kind": "welder", "x": 9.5, "y": 11.5}]
    r = c.post("/game/land/drop", headers=S, json={"id": sid, "drops": batch})
    assert r.status_code == 200, r.text
    b1 = r.json()["battle"]
    assert b1["crew_sent"]["welder"] == 4 and any(e.get("why") == "spot" for e in b1["events"]), b1["crew_sent"]
    assert code(c.post("/game/land/drop", headers=S, json={"id": sid, "drops": [{"t": 1, "kind": "tank", "x": 1, "y": 1}]})) == "bad_plan"
    # 시간이 흐른 뒤: 지난 장면으로 되돌아가 내리기 막음 (몇 초는 봐줌)
    gl._live[sid]["at"] -= 30 * 0.5
    r = c.post("/game/land/drop", headers=S, json={"id": sid, "drops": [
        {"t": 2, "kind": "welder", "x": 22.5, "y": 11.5}] * 4 + [{"t": 2, "kind": "forklift", "x": 22.5, "y": 12.5},
                                                                 {"t": 2, "kind": "gun", "x": 8.5, "y": 8.5}]})
    assert r.status_code == 200, r.text
    b2 = r.json()["battle"]
    k = 30 - gl.LATE_OK
    assert b2["drops"][-1]["t"] == k and b2["frames"][:k] == b1["frames"][:k]
    # 끝내기: 별·보상·다시 보기, 배는 안 다침
    fin = c.post("/game/live/end", headers=S, json={"id": sid}).json()["battle"]
    assert fin["land"] and fin["stars"] >= 1 and fin["got"]["steel"] > 0, (fin["stars"], fin["pct"])
    assert all(s["hp"] == s["max_hp"] for s in fin["ships"]) and all(not (s.get("damage") or 0) for s in db.TABLES["game_ships"])
    assert c.get(f"/game/battle/{fin['id']}", headers=S).json()["battle"]["drops"] == fin["drops"]
    have = c.get("/game/pirate", headers=S).json()["crews"]["have"]
    assert have["welder"] == 8 - fin["crew_lost"]["welder"], (have, fin["crew_lost"])
    adm = db.insert_rows("users", {"login_id": "ad", "login_key": "ad", "name": "ad", "role": "admin", "status": "active",
                                   "password_hash": accounts.hash_password("p")})[0]
    A = H(c.post("/auth/login", json={"login_id": "ad", "password": "p"}).json()["token"])
    assert adm["id"]
    defense_checks(c, S, uid, A, adm["id"])
    # 저장 표에서 다시 불러와도 같은 계산 (서버가 다시 켜진 경우)
    row = {"id": "x", "user_id": uid, "kind": "pirate", "deploys": gl._live[sid]["deploys"],
           "data": {**{k: gl._live[sid][k] for k in ("base", "ships", "loads", "map", "info", "defenders", "mode", "crews")},
                    "at": 0, "stage": 1, "user": {"id": uid}}}
    with gl._live_lock:
        gl._live.pop("x", None)
    s2 = gl._from_row(row)
    assert gl._run(s2)["frames"] == gl._run(gl._live[sid])["frames"]
    return fin


def defense_checks(c, S, uid, A, aid):
    """2단계: 땅 방어 배치 (관리자 스위치). 저장된 자리는 안 바꾸고, 바다 장벽·기뢰 = 보관함."""
    import game_pvp as gp
    grid = 32
    # 스위치 끔: 지금 규칙 그대로 (장벽은 바다, 해안포대는 해안)
    assert game._free([], "wall", grid, 5, land=False) and not game._free([], "wall", 5, 5, land=False)
    assert not game._free([], "battery", 10, 10, land=False) and game._free([], "battery", grid - 1, 10, land=False)
    # 스위치 켬: 장벽·함정·포대·초소는 땅 어디든, 바다에는 새로 못 놓음. 군항 부두는 그대로 해안
    assert game._free([], "wall", 5, 5, land=True) and not game._free([], "wall", grid, 5, land=True)
    assert game._free([], "battery", 10, 10, land=True) and game._free([], "asw", 3, 3, land=True)
    assert game._free([], "mine", 7, 7, land=True) and not game._free([], "pier", 10, 10, land=True)
    sea_wall = db.insert_rows("game_buildings", {"id": str(uuid.uuid4()), "user_id": uid, "type": "wall", "level": 2, "x": grid + 1, "y": 4,
                                                 "collected_at": NOW[0].isoformat()})[0]
    bat = db.insert_rows("game_buildings", {"id": str(uuid.uuid4()), "user_id": uid, "type": "battery", "level": 1, "x": grid - 1, "y": 20,
                                            "collected_at": NOW[0].isoformat()})[0]
    st0 = c.get("/game/state", headers=S).json()
    w0 = next(b for b in st0["buildings"] if b["id"] == sea_wall["id"])
    assert not st0.get("land_battle") and not w0.get("stashed") and w0["sea"]
    # 관리자가 켜면: 켠 날이 저절로 적히고(보낸 값은 무시), 모든 조선소 보호막
    r = c.put("/admin/game-settings", headers=A, json={**c.get("/admin/game-settings", headers=A).json()["settings"],
                                                      "land_battle": True, "land_on_date": "1999-01-01"})
    assert r.status_code == 200, r.text
    assert r.json()["settings"]["land_on_date"] == NOW[0].astimezone(game.KST).date().isoformat()
    assert gp.shield_left({}) > 2 * 86400, gp.shield_left({})
    st1 = c.get("/game/state", headers=S).json()
    w1 = next(b for b in st1["buildings"] if b["id"] == sea_wall["id"])
    b1 = next(b for b in st1["buildings"] if b["id"] == bat["id"])
    assert st1["land_battle"] and w1["stashed"] and not w1["sea"] and not b1["coast"], (w1, b1)
    assert not next(x for x in st1["catalog"] if x["type"] == "wall")["sea"]
    # 보관함의 장벽을 땅으로 옮기면 다시 쓰임, 바다로는 못 돌려놓음. 해안포대는 땅 안쪽으로 옮길 수 있음
    taken = {(b["x"] + i, b["y"] + j) for b in st1["buildings"] for i in range(b["w"]) for j in range(b["h"])}
    spot = next((x, y) for y in range(2, 30) for x in range(2, 28) if all((x + i, y + j) not in taken for i in (-1, 0, 1) for j in (-1, 0, 1)))
    r = c.post("/game/move", headers=S, json={"id": sea_wall["id"], "x": spot[0], "y": spot[1]})
    assert r.status_code == 200, r.text
    assert not next(b for b in r.json()["buildings"] if b["id"] == sea_wall["id"]).get("stashed")
    assert code(c.post("/game/move", headers=S, json={"id": sea_wall["id"], "x": grid + 1, "y": 9})) == "spot"
    spot2 = next((x, y) for y in range(2, 30) for x in range(2, 28) if all((x + i, y + j) not in taken and (x + i, y + j) != spot for i in (-1, 0, 1) for j in (-1, 0, 1)))
    assert c.post("/game/move", headers=S, json={"id": bat["id"], "x": spot2[0], "y": spot2[1]}).status_code == 200
    # 관리자 계정만 시험 (land_test): 교육생 화면·규칙은 그대로, 관리자만 새 방식
    r = c.put("/admin/game-settings", headers=A, json={"land_battle": False, "land_test": True})
    assert r.status_code == 200 and gp.shield_left({}) == 0
    assert not c.get("/game/state", headers=S).json()["land_battle"]
    assert c.get("/game/state", headers=A).json()["land_battle"]
    assert game.land_mode({"role": "admin"}) and not game.land_mode({"role": "student"})
    # 작전 짜기·정찰 미니지도: 새 방식인 사람만 실제 전투 배치(숨은 함정 뺌), 교육생은 그대로
    pa, ps = c.get("/game/pirate", headers=A).json(), c.get("/game/pirate", headers=S).json()
    assert "land_map" not in ps and "land_base" not in ps["stages"][2]
    assert pa["land_map"] == {"w": gland.PIRATE_W + 3, "h": gland.PIRATE_H, "land": gland.PIRATE_W}
    real = [o for o in gland.pirate_land(3) if o["type"] != "mine"]
    assert [(o["type"], o["x"], o["y"]) for o in pa["stages"][2]["land_base"]] == [(o["type"], o["x"], o["y"]) for o in real]
    assert pa["stages"][2]["counts"].get("mine") is None and pa["stages"][2]["counts"]["wall"] == sum(o["type"] == "wall" for o in real)
    assert [(o["type"], o["x"], o["y"]) for o in pa["stages"][6]["land_base"]] == [(o["type"], o["x"], o["y"]) for o in gland.fleet_land(game.season_key()) if o["type"] != "mine"]
    import game_sea
    sc = {"kind": "pirate", "stage": 3, "buildings": [], "grid": {}, "expect": 2, "tip": "pirate_try"}
    game_sea._land_scout(sc)
    assert len(sc["buildings"]) == len(real) and sc["grid"]["land"] == gland.PIRATE_W
    assert sc["expect"] is None and sc["tip"] == "pirate_land"
    su = {"kind": "user", "grid": {"w": 10}, "buildings": [{"type": "wall", "level": 1, "x": 11, "y": 2, "w": 1, "h": 1},
                                                           {"type": "mine", "level": 1, "x": 2, "y": 2, "w": 1, "h": 1},
                                                           {"type": "hq", "level": 1, "x": 4, "y": 4, "w": 3, "h": 3}]}
    game_sea._land_scout(su)
    assert [o["type"] for o in su["buildings"]] == ["hq"]
    # 관리자 시험 출동: 관리자만, 1~7단계 모두 열림, 시험 군대로 출동, 별·보상·기록은 안 남김
    assert all(x["open"] for x in pa["stages"]) and pa["test_armies"] == ["mid", "big", "max"]
    assert "test_armies" not in ps and not ps["stages"][5]["open"]
    assert code(c.post("/game/land/pirate/start", headers=S, json={"stage": 6, "ships": [], "test_army": "max"})) == "bad_plan"
    assert code(c.post("/game/land/pirate/start", headers=A, json={"stage": 6, "ships": [], "test_army": "huge"})) == "bad_plan"
    led0 = len(db.select("game_ledger", {"user_id": f"eq.{aid}"}))
    bt0 = len(db.select("game_battles", {"user_id": f"eq.{aid}"}))
    r = c.post("/game/land/pirate/start", headers=A, json={"stage": 6, "ships": [], "test_army": "max"})
    assert r.status_code == 200, r.text
    tb = r.json()
    assert len(tb["battle"]["ships"]) == 6 and sum(tb["battle"]["left"].values()) == 42 and tb["battle"]["test"]
    r = c.post("/game/land/drop", headers=A, json={"id": tb["id"], "drops": [{"t": 0, "kind": "welder", "x": 1.5, "y": 11.5}] * 5})
    assert r.status_code == 200, r.text
    # 전투 답은 압축해서 보냄 (하얀 화면 고침), 다른 길은 그대로
    assert r.headers.get("content-encoding") == "gzip", r.headers
    assert c.get("/health").headers.get("content-encoding") != "gzip"
    fin_t = c.post("/game/live/end", headers=A, json={"id": tb["id"]}).json()
    assert fin_t["battle"]["test"] and not any(fin_t["battle"]["got"].values()), fin_t["battle"].get("got")
    assert len(db.select("game_ledger", {"user_id": f"eq.{aid}"})) == led0
    assert len(db.select("game_battles", {"user_id": f"eq.{aid}"})) == bt0
    # 옛 앱(바다 방식 출동)으로 들어오면 새 앱을 받으라고 막음. 교육생(스위치 꺼짐)은 그대로 출동됨
    assert code(c.post("/game/live/pirate/start", headers=A, json={"stage": 1, "ships": [], "loads": {}})) == "app_old"
    assert code(c.post("/game/live/raid/start", headers=A, json={"target": str(uuid.uuid4()), "ships": [], "loads": {}})) == "app_old"
    assert code(c.post("/game/live/pirate/start", headers=S, json={"stage": 1, "ships": [], "loads": {}})) != "app_old"
    # 방어 기록 웰디 한 줄: 땅 방식이면 바다·해안 대신 땅 방어로
    assert gp.defense_tip([], land=True)["id"] == "land_none" and gp.defense_tip([])["id"] == "none"
    assert gp.defense_tip([{"stars": 3, "lane": None}, {"stars": 2, "lane": None}])["id"] == "land_more"
    assert gp.defense_tip([{"stars": 3, "lane": "north"}, {"stars": 2, "lane": "north"}])["id"] == "lane"
    c.put("/admin/game-settings", headers=A, json={"land_test": False})
    # 끄면 켠 날도 지워지고 보호막도 없어짐
    r = c.put("/admin/game-settings", headers=A, json={"land_battle": False})
    assert r.json()["settings"]["land_on_date"] == "" and gp.shield_left({}) == 0


def table():
    """해적 1~7단계 예시 작전 결과 (박사님께 드리는 표). 작은 = 구축함+상륙함·대원 16, 큰 = 배 3척·대원 22, 가장 큰 = 배 6척·대원 42.
    각각 서쪽·남쪽·북쪽에서 나눠 내리고 함포 지원을 씀."""
    mid=([{"id":"d","kind":"destroyer","max_hp":480,"attack":102,"weapons":["gun"]},LAND],{"welder":10,"fitter":4,"forklift":2},
     ([{"t":0,"kind":"forklift","x":1.5,"y":11.5}]+[{"t":0,"kind":"welder","x":1.5,"y":11.5+i*0.2} for i in range(6)]+[{"t":6,"kind":"forklift","x":11.5,"y":22.5}]+[{"t":6,"kind":"welder","x":11.5+i*0.2,"y":22.5} for i in range(4)]+[{"t":8,"kind":"fitter","x":22.5,"y":2.5}]*4+[{"t":20,"kind":"gun","x":8.5,"y":8.5},{"t":30,"kind":"gun","x":15.5,"y":15.5}]))
    big=([{"id":"d","kind":"destroyer","max_hp":480,"attack":102,"weapons":["gun"]},LAND,{**LAND,"id":"l2"}],{"welder":12,"fitter":4,"forklift":2,"crane":2,"safety":2},
     ([{"t":0,"kind":"crane","x":1.5,"y":11.5},{"t":0,"kind":"forklift","x":1.5,"y":11.5}]+[{"t":0,"kind":"welder","x":1.5,"y":11.5+i*0.2} for i in range(8)]+[{"t":1,"kind":"safety","x":1.5,"y":11.5}]
      +[{"t":6,"kind":"crane","x":11.5,"y":22.5},{"t":6,"kind":"forklift","x":11.5,"y":22.5}]+[{"t":6,"kind":"welder","x":11.5+i*0.2,"y":22.5} for i in range(4)]+[{"t":7,"kind":"safety","x":11.5,"y":22.5}]+[{"t":8,"kind":"fitter","x":22.5,"y":2.5}]*4
      +[{"t":20,"kind":"gun","x":8.5,"y":8.5},{"t":30,"kind":"gun","x":15.5,"y":15.5},{"t":40,"kind":"gun","x":12.5,"y":8.5}]))
    L=LAND; D={"id":"d","kind":"destroyer","max_hp":480,"attack":102,"weapons":["gun"]}
    mx=([D,{**D,"id":"d2"},{**D,"id":"d3"},L,{**L,"id":"l2"},{**L,"id":"l3"}],{"welder":24,"fitter":6,"forklift":4,"crane":4,"safety":4},
     [{"t":0,"kind":"crane","x":1.5,"y":11.5},{"t":0,"kind":"crane","x":1.5,"y":12.5},{"t":0,"kind":"forklift","x":1.5,"y":11.5},{"t":0,"kind":"forklift","x":1.5,"y":12}]+[{"t":1,"kind":"welder","x":1.5,"y":11+i*0.15} for i in range(14)]+[{"t":2,"kind":"safety","x":1.5,"y":11.5}]*2
     +[{"t":6,"kind":"crane","x":11.5,"y":22.5},{"t":6,"kind":"crane","x":12.5,"y":22.5},{"t":6,"kind":"forklift","x":11.5,"y":22.5},{"t":6,"kind":"forklift","x":12,"y":22.5}]+[{"t":7,"kind":"welder","x":11+i*0.15,"y":22.5} for i in range(10)]+[{"t":8,"kind":"safety","x":11.5,"y":22.5}]*2+[{"t":10,"kind":"fitter","x":11.5,"y":1.0}]*6
     +[{"t":20+i*10,"kind":"gun","x":[8.5,15.5,8.5,15.5,12,12][i],"y":[8.5,15.5,15.5,8.5,6,18][i]} for i in range(6)])
    rows = []
    for st in range(1, 8):
        row = [st]
        for ships, crews, drops in (mid, big, mx):
            bs = gland.fleet_land("2026-12") if st == 7 else gland.pirate_land(st)
            r = gland.simulate_land(bs, ships, crews, drops, 24, 24, defenders=gland.gr.PIRATE_CREWS.get(st))
            row.append((r["stars"], r["pct"]))
        rows.append(row)
    return rows


def main():
    t0 = time.time()
    sim_checks()
    fin = api_checks()
    rows = table()
    for st, *res in rows:
        print(f"해적 {st}단계: " + " / ".join(f"별 {a} {b}%" for a, b in res))
    # 난이도 곡선 (5단계 숫자 맞추기, 예시): 가장 큰 군대는 어느 단계든 별을 따고, 작은 군대는 5단계부터 별 3개가 어려움
    assert all(r[3][0] >= 1 for r in rows), rows
    assert all(r[1][0] <= 1 for r in rows if r[0] >= 5), rows
    print("land_check OK", fin["stars"], fin["pct"], f"{time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
