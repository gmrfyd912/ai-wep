"""G2c-3(게임): 교육생끼리 상륙 공격·보호막·방어 기록·복수.

원칙 (박사 승인 2026-11-28, G2c 계획안 https://claude.ai/artifact/M4UxyCQHotZ8N5LXWn3soR):
- 바다 지도에서 친구 섬을 정찰 → [작전 짜기] → 친구 조선소 지도에서 바닷길·상륙 부두·목표 순서 → 출동 전 3문제(사기) → 상륙 전투.
- 친구 조선소의 실제 건물·방어 시설로 싸운다. 방어 시설 힘 = 레벨 × 그 친구의 장 정답률 배수 (공부한 만큼 단단함).
- 사기: 출동 전 3문제(OX 2 + 객관식 1)를 맞힌 만큼 0.8배(0개) ~ 1.2배(3개). 전투함 공격력과 대원 힘에 곱함.
- 약탈: 상대 창고 강판·용접봉의 raid_loot_pct %(기본 20) × 별 비율(별 1개 40% · 2개 70% · 3개 100%).
  본관이 2레벨 이상 낮은 상대는 절반. 내 창고 자리만큼만 가져오고, 상대는 내가 가져온 만큼만 잃는다. 기술 포인트·건물은 안 뺏김.
  건물·배는 실제로 부서지지 않는다(전투 화면에서만 무너짐).
- 공정함: 관리자 스위치(raid_pvp), 오늘 매일 문제 다 푼 사람만(raid_need_daily), 하루 raid_day_max 번, 같은 친구 하루 1번,
  공격받은 조선소는 raid_shield_hours 시간 보호막, 수업 시간(평일)·밤 잠금(raid_time_lock), 같은 과정 끄기(raid_same_course).
- 방어하는 쪽: 방어 기록(누가·언제·어느 길·별·뺏긴 것), 다시 보기, 다음에 열면 웰디 알림, 막아 내면(별 0~1개) 용접봉+명성,
  복수 1번(규칙은 그대로 지킴), 웰디 한 줄 팁(규칙으로 계산, AI 안 씀).
- 숫자는 모두 예시. step19 SQL 필요 (game_bases.shield_until, game_battles.defender_id·defender_seen·revenge_used).
"""
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel

import daily
import accounts
import game
import game_raid
import manage
import store
import textbook
from game import _err, _iso, _lock, need_player

router = APIRouter()

MORALE_QUIZ = {"ox": 2, "mc": 1}
STAR_LOOT = (0, 0.4, 0.7, 1.0)         # 별 수 → 가져오는 비율
OPEN_SEA = 4                           # 친구 조선소 바다 오른쪽에 덧붙이는 넓은 바다 (배가 들어오는 길)
ATTACK_FAME = 5                        # 별 1개마다 명성
DEFEND_FAME = 5
_morale: dict[str, dict] = {}          # 푸는 중인 출동 전 3문제 (메모리)


def _today():
    return game._now().astimezone(game.KST).date().isoformat()


def morale_mult(right, total):
    if not total:
        return 1.0
    return round(0.8 + 0.4 * right / total, 2)


def time_locked(st, now=None):
    """수업 시간(평일)·밤이면 잠김 사유, 아니면 None."""
    if not st["raid_time_lock"]:
        return None
    t = (now or game._now()).astimezone(game.KST)
    h = t.hour
    a, b = int(st["raid_class_from"]), int(st["raid_class_to"])
    if t.weekday() < 5 and a < b and a <= h < b:
        return "class"
    na, nb = int(st["raid_night_from"]), int(st["raid_night_to"])
    if na != nb and ((na < nb and na <= h < nb) or (na > nb and (h >= na or h < nb))):
        return "night"
    return None


def land_shield_end(st=None):
    """땅 방어 배치를 켠 날부터 land_shield_days 일 (한국 자정 기준) 모든 조선소 보호막 끝 시각, 없으면 None."""
    st = st or game.settings()
    day, n = st.get("land_on_date") or "", int(st.get("land_shield_days") or 0)
    if not st.get("land_battle") or not day or not n:
        return None
    try:
        start = datetime.fromisoformat(day).replace(tzinfo=game.KST)
    except ValueError:
        return None
    return start + timedelta(days=n)


def shield_left(base, now=None):
    now = now or game._now()
    ends = [e for e in (game._dt((base or {}).get("shield_until")), land_shield_end()) if e]
    if not ends:
        return 0
    return max(0, int((max(ends) - now).total_seconds()))


NEWBIE_KEY = "newbie_off"     # 장부 열쇠: 신입 보호 끝 (먼저 공격했거나 관리자가 조선소를 바꿈)


def newbie_left(base, st, now=None, off=None):
    """신입 보호 남은 초 (처음 게임을 연 날부터 raid_newbie_days 일, 먼저 공격하면 끝)."""
    days = int(st.get("raid_newbie_days") or 0)
    made = game._dt((base or {}).get("created_at"))
    if not days or not made:
        return 0
    left = int((made + timedelta(days=days) - (now or game._now())).total_seconds())
    if left <= 0:
        return 0
    if off is None:
        uid = (base or {}).get("user_id")
        off = bool(uid and store.select("game_ledger", {"user_id": f"eq.{uid}", "key": f"eq.{NEWBIE_KEY}", "select": "key"}))
    return 0 if off else left


def resting(base, st, now=None):
    """raid_rest_days 일 넘게 게임을 안 연 교육생 (다시 들어오면 저절로 풀림)."""
    days = int(st.get("raid_rest_days") or 0)
    seen = game._dt((base or {}).get("last_seen_at"))
    return bool(days and seen and (now or game._now()) - seen > timedelta(days=days))


def end_newbie(uid):
    """신입 보호 끝내기 (먼저 공격할 때)."""
    game._add(uid, [{"key": NEWBIE_KEY, "note": "newbie_off"}])


def clear_protection(uid):
    """관리자가 조선소를 바꾸면(레벨 맞추기·자원 지급) 보호막·신입 보호를 없앰 (박사 요청 2026-11-28)."""
    end_newbie(uid)
    try:
        store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"shield_until": None})
    except Exception as e:  # noqa: BLE001  (step19 전)
        print("[pvp] 보호막 지우기 실패", str(e)[:120], flush=True)
    try:
        import game_sea
        game_sea.forget_world()
    except Exception:  # noqa: BLE001
        pass


def _hq_level(uid):
    rows = store.select("game_buildings", {"user_id": f"eq.{uid}", "type": "eq.hq", "select": "level"})
    return max([int(r["level"]) for r in rows] or [1])


def _my_raids_today(uid):
    """오늘 내가 교육생을 공격한 기록 [{defender_id}] (step19 전이면 빈 목록)."""
    start = game._now().astimezone(game.KST).replace(hour=0, minute=0, second=0, microsecond=0)
    try:
        return store.select("game_battles", {"user_id": f"eq.{uid}", "kind": "eq.raid", "created_at": f"gte.{_iso(start)}",
                                             "select": "defender_id"})
    except Exception as e:  # noqa: BLE001
        print("[pvp] 기록 못 읽음 (step19 전?)", str(e)[:120], flush=True)
        return []


def block_reason(me_id, target_id, st, target_base, same, today_rows=None, daily_done=None, now=None,
                 my_hq=None, target_hq=None, newbie_off=None, grad=None):
    """친구 조선소를 지금 공격할 수 없는 이유 (code, 덧붙일 값) — 없으면 (None, {}).
    my_hq·target_hq·newbie_off 를 안 주면 여기서 읽음."""
    if target_id == me_id:
        return "self", {}
    if not st["raid_pvp"]:
        return "pvp_off", {}
    if same and not st["raid_same_course"]:
        return "same_course", {}
    why = time_locked(st, now)
    if why:
        return "time_lock", {"why": why, "class_from": st["raid_class_from"], "class_to": st["raid_class_to"],
                             "night_from": st["raid_night_from"], "night_to": st["raid_night_to"]}
    # 수료생 조선소는 수료한 때 모습으로 유지 (신입·쉬는 중 보호 없이 공격받을 수 있고, 잃는 것은 없음)
    if grad is None:
        grad = accounts.is_graduated(target_id)
    nb = 0 if grad else newbie_left(target_base, st, now, newbie_off)
    if nb:
        return "newbie", {"left": nb, "d": nb // 86400, "h": (nb % 86400) // 3600}
    if not grad and resting(target_base, st, now):
        return "resting", {"days": int(st["raid_rest_days"])}
    left = shield_left(target_base, now)
    if left:
        return "shield", {"left": left, "h": left // 3600, "m": (left % 3600) // 60}
    gap = int(st.get("raid_level_gap") or 0)
    if gap:
        mine = _hq_level(me_id) if my_hq is None else my_hq
        theirs = _hq_level(target_id) if target_hq is None else target_hq
        if mine - theirs >= gap:
            return "level_gap", {"gap": gap, "mine": mine, "theirs": theirs}
    rows = _my_raids_today(me_id) if today_rows is None else today_rows
    if any(r.get("defender_id") == target_id for r in rows):
        return "same_today", {}
    mx = int(st["raid_day_max"])
    if mx and len(rows) >= mx:
        return "day_max", {"n": mx}
    if st["raid_need_daily"]:
        done = (_today() in game.daily_done_days(me_id)) if daily_done is None else daily_done
        if not done:
            return "need_daily", {}
    return None, {}


# ---- 친구 조선소 → 전투 지도 ----

def _lv(level):
    return 1 + 0.25 * (max(level, 1) - 1)


def battle_base(buildings, st, units, grid, sea):
    """친구 조선소 건물 → 상륙 전투 구조물 목록 (본관이 0번). 방어 시설 힘 = 레벨 × 장 정답률 배수.
    (레이더 강화는 전투 계산에서 따로 더하므로 여기 힘에는 안 넣음)"""
    blds = [b for b in buildings if int(b.get("level") or 0) >= 1]
    blds.sort(key=lambda b: (b["type"] != "hq", b.get("created_at") or "", b["id"]))
    out = []
    for b in blds:
        t = b["type"]
        w, h = game.BUILDINGS[t]["size"]
        lv = int(b["level"])
        o = {"id": len(out), "type": t, "level": lv, "x": b["x"], "y": b["y"], "w": w, "h": h, "dmg": 0, "range": 0}
        if t in game.DEFENSE_STATS:
            s = game.DEFENSE_STATS[t]
            _, u = game.defense_link(t, st, units)
            _, mult = game.chapter_mult(u)
            o["hp"] = max(1, int(s["hp"] * _lv(lv) * (mult if t == "wall" else 1))) if s["hp"] else 1
            o["dmg"] = s["dmg"] * _lv(lv) * mult
            o["range"] = s["range"]
            if b.get("busy_until"):   # 레벨을 올리는 중인 방어 시설은 전투에서 쏘지 못함 (박사 결정 2026-11-29). 건물은 그대로 서 있음
                o["dmg"], o["range"], o["off"] = 0, 0, True
        elif t == "hq":
            o["hp"] = 300 + 150 * lv
        else:
            o["hp"] = 150 + 60 * lv
        o["max"] = o["hp"]
        out.append(o)
    if not out or out[0]["type"] != "hq":   # 본관이 없을 수는 없지만, 계산이 깨지지 않게
        out.insert(0, {"id": 0, "type": "hq", "level": 1, "x": 0, "y": 0, "w": 3, "h": 3, "dmg": 0, "range": 0, "hp": 450, "max": 450})
        for i, o in enumerate(out):
            o["id"] = i
    mh = grid
    mp = {"w": grid + sea + OPEN_SEA, "h": mh, "land": grid,
          "lanes": {"north": round(mh * 0.2, 1), "middle": round(mh / 2, 1), "south": round(mh * 0.8, 1)}}
    return out, mp


def _target(me, target_id, st):
    """상대 정보 한꺼번에: (사용자, base, 건물, 장부, 내 건물, 같은 과정, 장 목록)."""
    rows = store.select("users", {"id": f"eq.{target_id}", "select": "id,name,role,status"})
    if not rows or rows[0]["role"] != "student" or rows[0].get("status") == "deleted":
        _err(404, "not_found")
    got = game._par(base=lambda: store.select("game_bases", {"user_id": f"eq.{target_id}", "select": "*"}),
                    blds=lambda: game._buildings(target_id), rows=lambda: game.ledger(target_id),
                    mine=lambda: game._buildings(me["id"]),
                    mc=lambda: manage.course_ids_of(me["id"]), tc=lambda: manage.course_ids_of(target_id),
                    prog=lambda: game.unit_progress(target_id, st), grad=lambda: accounts.is_graduated(target_id))
    if not got["base"]:
        _err(404, "not_found")
    return {"user": rows[0], "base": got["base"][0], "blds": got["blds"], "rows": got["rows"], "mine": got["mine"],
            "same": bool(got["mc"] & got["tc"]), "units": got["prog"][1],
            "hq": _hq_lv(got["blds"]), "my_hq": _hq_lv(got["mine"]),
            "newbie_off": any(r.get("key") == NEWBIE_KEY for r in got["rows"]), "grad": bool(got["grad"])}


def target_block(me_id, target_id, st, tg, **kw):
    """_target 로 받은 정보로 block_reason (다시 읽지 않게)."""
    return block_reason(me_id, target_id, st, tg["base"], tg["same"], my_hq=tg["my_hq"], target_hq=tg["hq"],
                        newbie_off=tg["newbie_off"], grad=tg["grad"], **kw)


def need_sql19():
    """step19 SQL(방어 기록·보호막 칸)을 돌렸는지 먼저 확인 (안 돌렸으면 need_sql19)."""
    game._sql17(lambda: store.select("game_battles", {"select": "defender_id,defender_seen,revenge_used", "limit": "1"}),
                code="need_sql19")
    game._sql17(lambda: store.select("game_bases", {"select": "shield_until", "limit": "1"}), code="need_sql19")


def _hq_lv(blds):
    return max([int(b["level"]) for b in blds if b["type"] == "hq"] or [1])


def loot_full(tg):
    st = game.settings()
    bal = game.balance(tg["rows"])
    half = _hq_lv(tg["blds"]) <= _hq_lv(tg["mine"]) - 2
    pct = int(st["raid_loot_pct"]) / 100
    return {k: int(max(0, bal[k]) * pct * (0.5 if half else 1)) for k in ("steel", "rods")}, half


@router.get("/game/raid/target/{target_id}")
def raid_target(target_id: str, user=Depends(need_player)):
    """작전 짜기에 쓸 친구 조선소 지도 + 지금 공격할 수 있는지."""
    try:
        uuid.UUID(target_id)
    except ValueError:
        _err(404, "not_found")
    st = game.settings()
    need_sql19()
    tg = _target(user, target_id, st)
    base, mp = battle_base(tg["blds"], st, tg["units"], game.grid_of(tg["base"]), game.sea_of(tg["base"]))
    code, extra = target_block(user["id"], target_id, st, tg)
    loot, half = loot_full(tg)
    out = {"id": target_id, "name": tg["user"].get("name") or "", "hq": _hq_lv(tg["blds"]),
            "base": [{k: o[k] for k in ("id", "type", "level", "x", "y", "w", "h")} for o in base], "map": mp,
            "loot": loot, "loot_half": half, "same": tg["same"], "block": code, "block_info": extra,
            "morale": sum(MORALE_QUIZ.values()),
            "guards": {k: v for k, v in game_raid.available(game_raid.get_crews(tg["base"])).items() if v}}
    if game.land_mode(user):
        # 땅 전체 공격: 미니지도도 실제 전투와 같은 땅 배치 (바다 건물·기뢰 뺌, 박사 2026-12-20)
        import game_land as gland
        from game_battle import _plan_base
        grid = game.grid_of(tg["base"])
        out["land_base"] = _plan_base(gland.land_base_of(base, grid))
        out["land_map"] = {"w": grid + 3, "h": grid, "land": grid}
    return out


# ---- 출동 전 3문제 (사기) ----

class LangBody(BaseModel):
    lang: str = "ko"


@router.post("/game/raid/morale/start")
def morale_start(body: LangBody, user=Depends(need_player)):
    uid = user["id"]
    lang = daily._lang(body.lang)
    book = textbook.main_book(uid)
    if not book:
        _err(400, "no_questions")
    rows = game.ledger(uid)
    with _lock(uid):
        seen = game.game_seen(uid, rows)
    picked, _ = game.pick_supply(book, MORALE_QUIZ, seen, kinds=list(MORALE_QUIZ))
    if not picked:
        _err(400, "no_questions")
    daily.ensure_translations(picked, lang)
    mid = str(uuid.uuid4())
    now = game._now()
    with _lock(uid):
        _morale[uid] = {"id": mid, "qids": [q["id"] for q in picked], "lang": lang, "book_id": book["id"]}
        opened = game._supply_open.setdefault(uid, {})
        for q in picked:
            opened[q["id"]] = now
    off = book.get("page_offset") or 0
    return {"id": mid, "total": len(picked), "questions": [daily._public(q, None, lang, off) for q in picked]}


# ---- 공격 ----

def grade_morale(uid, morale_id, answers):
    """출동 전 3문제 채점 (틀려도 문제는 푼 것으로 기록) → (결과, 맞힌 수, 사기 배수)."""
    with _lock(uid):
        mo = _morale.get(uid)
        if not mo or mo["id"] != morale_id:
            _err(400, "exam_gone")
        _morale.pop(uid, None)
    results, right, _ = game._grade_all(mo["qids"], answers, mo["lang"])
    game._record_answers(uid, mo.get("book_id"), results, "morale")
    opened = game._supply_open.get(uid, {})
    for q in mo["qids"]:
        opened.pop(q, None)
    return results, right, morale_mult(right, len(results))


def revenge_of(uid, target, rid):
    """복수하기: 내가 방어한 그 상대 전투이고 아직 복수 안 했는지."""
    if not rid:
        return None
    try:
        rv = store.select("game_battles", {"id": f"eq.{rid}", "select": "id,user_id,defender_id,revenge_used"})
    except Exception:  # noqa: BLE001
        rv = []
    if not rv or rv[0].get("defender_id") != uid or rv[0]["user_id"] != target or rv[0].get("revenge_used"):
        _err(400, "revenge_used")
    return rv[0]["id"]


def _pair_locks(a, b):
    first, second = sorted([a, b])
    return _lock(first), _lock(second)


def apply_raid(user, target, res, morale, revenge):
    """시간차 출동 전투가 끝났을 때: 두 조선소를 잠그고 결과 반영."""
    uid = user["id"]
    st = game.settings()
    la, lb = _pair_locks(uid, target)
    with la, lb:
        now = game._now()
        tg = _target(user, target, st)
        base, buildings = game._prep(uid, now)
        have = game_raid.get_crews(base)
        tcrews = game_raid.get_crews(tg["base"], now)
        apply_raid_locked(user, target, tg, base, buildings, have, tcrews, res, morale, revenge, st, now)
    import game_sea
    game_sea.forget_world()   # 보호막이 생겼으니 바다 지도 다시 받기
    return {"battle": res, "state": game._fresh(user)}


def apply_raid_locked(user, target, tg, base, buildings, have, tcrews, res, morale, revenge, st, now):
    """공격 결과 반영 (두 조선소 잠근 채): 방어 대원 부상, 내 대원·배, 약탈, 막아 냄 보상, 보호막, 기록."""
    uid = user["id"]
    grad = bool(tg.get("grad"))   # 수료생: 부서진 것·대원·창고를 수료한 때 모습으로 유지 (박사 요청 2026-11-28)

    if any(res["guard_lost"].values()) and not grad:   # 방어하다 쓰러진 대원은 부상 → 정한 시간 뒤 돌아옴
        game_raid.add_hurt(tcrews, res["guard_lost"], int(st["crew_hurt_minutes"]), now)
        game_raid._save_crews(target, tcrews)
    for s in res["ships"]:        # 보여 줄 공격력은 원래 값으로
        s.pop("attack", None)
    if any(res["crew_lost"].values()):
        for k, v in res["crew_lost"].items():
            have[k] = max(0, have[k] - v)
        game_raid._save_crews(uid, have)
    for s in res["ships"]:
        dmg = s["max_hp"] - s["hp"]
        if dmg > 0:
            game._sql17(lambda s=s, dmg=dmg: store.patch("game_ships", {"id": f"eq.{s['id']}"}, {"damage": dmg}))
    # 약탈: 별 비율만큼, 내 창고 자리만큼 (상대는 내가 가져온 만큼만 잃음)
    full, half = loot_full(tg)
    share = STAR_LOOT[res["stars"]]
    want = {k: int(full[k] * share * (1 + ((res.get("loot_bonus") or 0) if res["stars"] else 0))) for k in full}
    mine_bal = game.balance(game.ledger(uid))
    take = game.clip_storage(want, mine_bal, game.caps(buildings))
    bid = str(uuid.uuid4())
    got = {"steel": take["steel"], "rods": take["rods"], "tech": 0, "fame": ATTACK_FAME * res["stars"]}
    if any(got.values()):
        game._add(uid, [{"key": f"raid:{bid}", **got, "note": "raid"}])
    if (take["steel"] or take["rods"]) and not grad:
        game._add(target, [{"key": f"raided:{bid}", "steel": -take["steel"], "rods": -take["rods"], "note": "raided"}])
    # 막아 냄 보상 (상대 별 0~1개)
    defend = {"rods": 0, "fame": 0}
    if res["stars"] <= 1 and not grad:
        tcap = game.caps(tg["blds"])
        tbal = game.balance(tg["rows"])
        tbal = {**tbal, "steel": tbal["steel"] - take["steel"], "rods": tbal["rods"] - take["rods"]}
        room = game.clip_storage({"rods": int(st["raid_defend_rods"])}, tbal, tcap)
        defend = {"rods": room.get("rods", 0), "fame": DEFEND_FAME}
        game._add(target, [{"key": f"defend:{bid}", **defend, "note": "defend"}])
    # 보호막
    shield_until = now + timedelta(hours=int(st["raid_shield_hours"]))
    if st["raid_shield_hours"]:
        game._sql17(lambda: store.patch("game_bases", {"user_id": f"eq.{target}"}, {"shield_until": _iso(shield_until)}),
                    code="need_sql19")
    res.update({"id": bid, "kind": "raid", "got": got, "grad": grad,
                "lost": {"steel": 0, "rods": 0} if grad else {"steel": take["steel"], "rods": take["rods"]},
                "defend": defend, "loot_half": half, "first_stars": 0, "hurt_minutes": int(st["crew_hurt_minutes"]),
                "morale": morale,
                "attacker": {"id": uid, "name": user.get("name") or ""},
                "defender": {"id": target, "name": tg["user"].get("name") or ""}, "revenge": bool(revenge)})
    game._sql17(lambda: store.insert_rows("game_battles", [{"id": bid, "user_id": uid, "kind": "raid", "stage": 0,
                                                             "stars": res["stars"], "result": res, "defender_id": target,
                                                             "defender_seen": False, "revenge_used": False,
                                                             "created_at": _iso(now)}],
                                           returning=False), code="need_sql19")
    if revenge:
        game._sql17(lambda: store.patch("game_battles", {"id": f"eq.{revenge}"}, {"revenge_used": True}), code="need_sql19")


# ---- 방어 기록 ----

def defense_tip(log, land=False):
    """방어 기록으로 웰디 한 줄 (규칙). 같은 길로 2번 이상 뚫렸으면 그 길을 알려 줌.
    land = 땅 전체 공격이 켜진 사람: 바다·해안 대신 땅 방어로 알려 줌 (땅 전투 기록은 길이 없음)."""
    lost = [b for b in log if b["stars"] >= 2]
    if not log:
        return {"id": "land_none" if land else "none"}
    if not lost:
        return {"id": "strong"}
    if land or not any(b.get("lane") for b in lost):
        return {"id": "land_more"}
    lanes = {}
    for b in lost:
        if not b.get("lane"):
            continue
        lanes[b["lane"]] = lanes.get(b["lane"], 0) + 1
    lane, n = max(lanes.items(), key=lambda kv: (kv[1], kv[0]))
    if n >= 2:
        return {"id": "lane", "lane": lane, "n": n}
    return {"id": "more"}


@router.get("/game/defense")
def defense_log(user=Depends(need_player)):
    uid = user["id"]
    try:
        rows = store.select("game_battles", {"defender_id": f"eq.{uid}", "kind": "eq.raid",
                                             "select": "id,user_id,stars,created_at,defender_seen,revenge_used,r_pct:result->pct,r_lane:result->lane,"
                                                       "r_att:result->attacker,r_lost:result->lost,r_def:result->defend",
                                             "order": "created_at.desc", "limit": "20"})
    except Exception as e:  # noqa: BLE001
        print("[pvp] 방어 기록 못 읽음 (step19 전?)", str(e)[:120], flush=True)
        return {"log": [], "unseen": 0, "tip": {"id": "none"}, "shield": 0, "ready": False}
    st = game.settings()
    base, _ = game._base(uid)
    today_rows = None
    log = []
    for r in rows:
        # 다시 보기 장면(수백 개)까지 받지 않도록 필요한 값만 골라 받음
        res = {"pct": r.get("r_pct"), "lane": r.get("r_lane"), "attacker": r.get("r_att"), "lost": r.get("r_lost"),
               "defend": r.get("r_def")}
        item = {"id": r["id"], "at": r.get("created_at"), "stars": r["stars"], "pct": res.get("pct"),
                "lane": res.get("lane"), "by": (res.get("attacker") or {}).get("name") or "",
                "by_id": r["user_id"], "lost": res.get("lost") or {}, "defend": res.get("defend") or {},
                "seen": bool(r.get("defender_seen")), "revenge_used": bool(r.get("revenge_used"))}
        if not item["revenge_used"]:
            if today_rows is None:
                today_rows = _my_raids_today(uid)
            tb = store.select("game_bases", {"user_id": f"eq.{r['user_id']}", "select": "user_id,shield_until,created_at,last_seen_at"})
            same = bool(manage.course_ids_of(uid) & manage.course_ids_of(r["user_id"]))
            code, extra = block_reason(uid, r["user_id"], st, tb[0] if tb else {}, same, today_rows=today_rows)
            item["revenge_block"] = code
            item["revenge_info"] = extra
        log.append(item)
    return {"log": log, "unseen": sum(1 for b in log if not b["seen"]), "tip": defense_tip(log, game.land_mode(user)),
            "shield": shield_left(base), "ready": True}


@router.post("/game/defense/seen")
def defense_seen(user=Depends(need_player)):
    game._sql17(lambda: store.patch("game_battles", {"defender_id": f"eq.{user['id']}", "defender_seen": "eq.false"},
                                    {"defender_seen": True}), code="need_sql19")
    return {"ok": True}
