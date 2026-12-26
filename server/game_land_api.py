"""땅 전체 공격 (박사 승인 2026-12-20) 시작·대원 내리기 주소. 진행 중 전투 저장·끝내기는 game_live 와 같이 씀
(같은 game_live 표의 deploys 칸에 내리기 기록 [{t, kind, x, y}]를 적음, 새 표 없음).
끝내기는 지금 주소 /game/live/end 를 그대로 씀. 옛 주소(/game/live/...)는 업데이트 안 한 앱을 위해 그대로 둠."""
import time
import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel

import game
import game_battle as gb
import game_land as gland
import game_live as gl
import game_raid as gr
from game import _err, _lock, need_player

router = APIRouter()
MAX_BATCH = 20        # 한 번에 받는 내리기 수 (0.4초 동안 모은 것, 예시)


def _crews(base, ships, crews):
    """데려갈 대원 확인: 다친 대원 빼고 가진 만큼, 출격한 배 자리 합만큼."""
    free = gr.available(gr.get_crews(base))
    want = {k: max(0, int((crews or {}).get(k, 0) or 0)) for k in gr.CREW_KINDS}
    room = gr.ship_capacity(ships)
    if gr.seats_of(want) > room:
        _err(400, "crew_room", n=room)
    if any(want[k] > free[k] for k in want):
        _err(400, "crew_short")
    return want


def _ships(uid, base, ids, mult=1.0):
    fleet = {f["id"]: f for f in game._fleet(uid)}
    picked = [fleet[i] for i in dict.fromkeys(ids) if i in fleet][:gl.gb_max_ships()]
    if not picked:
        _err(400, "no_ships")
    if any(f.get("repair_until") for f in picked):   # 새 방식에서는 배가 안 다치지만, 옛 전투로 수리 중인 배는 기다림
        _err(400, "ship_damaged")
    wl = game.weapon_levels(base)
    out = []
    for f in picked:
        ws = game.warship_stats(f, wl)
        out.append({"id": f["id"], "kind": f["kind"], "max_hp": ws["max_hp"], "attack": ws["attack"] * mult, "weapons": ws["weapons"]})
    return out


def _start(s, kind, extra):
    with gl._live_lock:
        gl._live[s["id"]] = s
    gl._save_new(s, kind, extra)
    res = gl._run(s)
    res["guns"] = gland.gun_shots(s["ships"])
    return res


class PirateBody(BaseModel):
    stage: int
    ships: list[str]
    crews: dict[str, int] = {}
    test_army: str | None = None   # 관리자 시험 출동: "mid" | "big" | "max"


# 관리자 시험 군대 (박사 2026-12-20): 5단계 숫자 맞추기에 쓴 군대와 같음 (예시)
_D = {"kind": "destroyer", "max_hp": 480, "attack": 102, "weapons": ["gun"]}
_L = {"kind": "landing", "max_hp": 600, "attack": 70, "weapons": ["gun"]}
TEST_ARMIES = {
    "mid": ([_D, _L], {"welder": 10, "fitter": 4, "forklift": 2}),
    "big": ([_D, _L, _L], {"welder": 12, "fitter": 4, "forklift": 2, "crane": 2, "safety": 2}),
    "max": ([_D, _D, _D, _L, _L, _L], {"welder": 24, "fitter": 6, "forklift": 4, "crane": 4, "safety": 4}),
}


def can_test(user):
    """관리자 시험 출동을 쓸 수 있나: 관리자이고 새 공격 방식이 켜졌을 때만."""
    return user.get("role") == "admin" and game.land_mode(user)


def _test_ships(army):
    ships, crews = TEST_ARMIES[army]
    return [{**s, "id": f"test-{k}"} for k, s in enumerate(ships)], dict(crews)


@router.post("/game/land/pirate/start")
def pirate_start(body: PirateBody, user=Depends(need_player)):
    uid = user["id"]
    if not 1 <= body.stage <= gb.FLEET_STAGE:
        _err(400, "bad_stage")
    gl._finish_old(uid)
    test = body.test_army
    if test is not None and (test not in TEST_ARMIES or not can_test(user)):
        _err(400, "bad_plan")
    if test:
        ships, crews = _test_ships(test)   # 단계 잠금·내 배·내 대원과 상관없이, 기록도 안 남김
    else:
        with _lock(uid):
            now = game._now()
            base, _ = game._prep(uid, now)
            best = gb._stage_best(game.ledger(uid))
            if body.stage > 1 and best.get(body.stage - 1, 0) < 1:
                _err(400, "stage_locked")
            if body.stage == gb.FLEET_STAGE and not game.settings()["season_on"]:
                _err(400, "stage_locked")
            ships = _ships(uid, base, body.ships)
            crews = _crews(base, ships, body.crews)
            game.mark_todo(uid, "battle")
    stage, month = body.stage, game.season_key()
    extra = {"user": gl._who(user), "stage": stage, "month": month, **({"test": True} if test else {})}
    tbase = gland.fleet_land(month) if stage == gb.FLEET_STAGE else gland.pirate_land(stage)
    s = {"id": str(uuid.uuid4()), "uid": uid, "at": time.time(), "base": tbase, "ships": ships, "loads": [], "crews": crews,
         "deploys": [], "map": (gland.PIRATE_W, gland.PIRATE_H, gland.PIRATE_W), "mode": "land",
         "info": {"stage": stage, "reward": {} if stage == gb.FLEET_STAGE else gb.PIRATE_STAGES[stage - 1]["reward"],
                  **({"test": True} if test else {})},
         "defenders": gr.PIRATE_CREWS.get(stage), "finish": gl._make_finish("pirate", extra)}
    return {"id": s["id"], "battle": _start(s, "pirate", extra)}


class RaidBody(BaseModel):
    target: str
    ships: list[str]
    crews: dict[str, int] = {}
    morale_id: str = ""
    answers: dict[str, str | int] = {}
    revenge: str | None = None


@router.post("/game/land/raid/start")
def raid_start(body: RaidBody, user=Depends(need_player)):
    import game_pvp as pv
    uid = user["id"]
    try:
        uuid.UUID(body.target)
    except ValueError:
        _err(404, "not_found")
    st = game.settings()
    pv.need_sql19()
    gl._finish_old(uid)
    tg0 = pv._target(user, body.target, st)
    code, extra0 = pv.target_block(uid, body.target, st, tg0)
    if code:
        _err(400, "raid_" + code, **extra0)
    if gl._busy(body.target, uid):
        _err(400, "raid_busy")
    results, right, mult = pv.grade_morale(uid, body.morale_id, body.answers)
    game.mark_todo(uid, "battle")
    revenge = pv.revenge_of(uid, body.target, body.revenge)
    la, lb = pv._pair_locks(uid, body.target)
    with la, lb:
        now = game._now()
        tg = pv._target(user, body.target, st)
        code, extra0 = pv.target_block(uid, body.target, st, tg, now=now)
        if code:
            _err(400, "raid_" + code, **extra0)
        base, _ = game._prep(uid, now)
        ships = _ships(uid, base, body.ships, mult)
        crews = _crews(base, ships, body.crews)
        grid = game.grid_of(tg["base"])
        tbase, _ = pv.battle_base(tg["blds"], st, tg["units"], grid, game.sea_of(tg["base"]))
        tbase = gland.land_base_of(tbase, grid)
        guards = gr.available(gr.get_crews(tg["base"], now))
        loot, _ = pv.loot_full(tg)   # 별 3개일 때 가져올 수 있는 강판·용접봉 (화면 위 '약탈 가능')
    morale = {"right": right, "total": len(results), "mult": mult}
    extra = {"user": gl._who(user), "target": body.target, "morale": morale, "revenge": revenge}
    s = {"id": str(uuid.uuid4()), "uid": uid, "at": time.time(), "base": tbase, "ships": ships, "loads": [], "crews": crews,
         "deploys": [], "map": (grid, grid, grid), "mult": mult, "defenders": guards, "target": body.target, "mode": "land",
         "info": {"stage": 0, "kind": "raid", "morale": morale, "loot": {k: int(loot[k]) for k in ("steel", "rods")}, "attacker": {"id": uid, "name": user.get("name") or ""},
                  "defender": {"id": body.target, "name": tg["user"].get("name") or ""}},
         "finish": gl._make_finish("raid", extra)}
    res = _start(s, "raid", extra)
    pv.end_newbie(uid)   # 먼저 공격하면 신입 보호는 끝남
    return {"id": s["id"], "battle": res, "results": results}


class Drop(BaseModel):
    t: int
    kind: str
    x: float
    y: float


class DropBody(BaseModel):
    id: str
    drops: list[Drop]


@router.post("/game/land/drop")
def drop(body: DropBody, user=Depends(need_player)):
    """대원·함포 지원 내리기 (휴대폰이 0.4초 동안 모은 것을 한 번에). 자리·남은 수는 계산 안에서 확인."""
    s = gl._session(user, body.id)
    if s.get("mode") != "land":
        _err(400, "live_gone")
    if not 1 <= len(body.drops) <= MAX_BATCH:
        _err(400, "bad_plan")
    total = sum((s.get("crews") or {}).values()) + gland.gun_shots(s["ships"])
    if len(s["deploys"]) + len(body.drops) > total + 40:
        _err(400, "live_sent")
    now_t = gl._tick_now(s)
    last = max([d["t"] for d in s["deploys"]] or [0])
    add = []
    for d in sorted(body.drops, key=lambda d: d.t):
        if d.kind != gland.GUNS and d.kind not in gr.CREW_KINDS:
            _err(400, "bad_plan")
        # 화면 시계를 믿되, 지난 장면으로 되돌아가 내리기는 막음 (몇 초 차이는 봐줌)
        t = max(d.t, last, now_t - gl.LATE_OK, 0)
        if t >= gland.LAND_TICKS:
            _err(400, "live_over")
        last = t
        add.append({"t": t, "kind": d.kind, "x": round(d.x, 2), "y": round(d.y, 2)})
    s["deploys"] += add
    dl = list(s["deploys"])
    gl._db_try("내리기 기록", lambda: gl.store.patch("game_live", {"id": f"eq.{s['id']}"}, {"deploys": dl}))
    res = gl._run(s)
    res["guns"] = gland.gun_shots(s["ships"])
    return {"id": s["id"], "battle": res}
