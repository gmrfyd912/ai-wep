"""땅 전체 공격 전투 (박사 승인 2026-12-20, 공격 방식 바꾸기 계획안 2판 https://claude.ai/artifact/9Gh9Pr7KPfzQGBi9R45B36).

- 해안선 싸움과 '배 보내기'를 없앤다. 공격하기 → 배가 접안하는 짧은 장면 → 상대 조선소 땅 전체가 보이는 공격 화면.
- 대원은 손가락으로 지도 어디든 내린다. 단, 살아 있는 건물·장벽 둘레 PAD 칸 안과 지도 밖(바다)은 안 된다.
  건물·장벽이 부서지면 그 둘레가 풀린다. 내리는 기록 = [{t, kind, x, y}] (t = 몇 칸째).
- 처음 PREP_TICKS 는 둘러보는 준비 시간. 첫 대원을 내리는 순간(늦어도 준비 시간이 끝나면) 전투 BATTLE_TICKS 시작.
- 배는 싸우지 않고 다치지 않는다. 배 자리 합 = 데려갈 대원 한도. 군함마다 함포 지원 1번(대함 미사일이 있으면 2번):
  누른 곳 둘레 GUN_R 칸 건물에 배 공격력 × GUN_MULT 피해 (어뢰가 있으면 장벽에 2배).
  소나를 단 배나 잠수함이 있으면 숨은 함정이 미리 보이고 대원이 피해 간다.
- 대원은 칸 지도에서 길을 찾아 간다 (건물은 못 지나감, 장벽은 비싼 칸: 돌아가는 길이 너무 길면 부수고 지나감).
- 방어 시설은 대원만 쏜다: 해안포대 = 가까운 대원, 미사일 기지 = 장비 대원 먼저(근접 방어포가 있으면 피해 줄임),
  경계 초소(옛 대잠 기지) = 사람 대원에게 강함, 레이더 = 주변 강화. 숨은 함정(옛 기뢰밭)은 밟으면 둘레 대원이 다침.
- 계산은 서버가 한다 (같은 입력이면 늘 같은 결과, 무작위 없음). 잘못된 내리기(테두리 안·남은 대원 없음)는 계산에서 빠지고
  events 에 refused 로 남는다. 숫자는 모두 예시.
"""
import heapq
import math

import game
import game_battle as gb
import game_raid as gr

PAD = 1                  # 건물·장벽 둘레 못 내리는 칸 (예시)
PREP_TICKS = 60          # 준비 30초 (예시)
BATTLE_TICKS = 300       # 전투 2분 30초 (예시)
GUN_R = 1.5              # 함포 지원 둘레 (칸, 예시)
GUN_MULT = 3.0           # 함포 지원 피해 = 배 공격력 × 이 배수 (예시)
WALL_STEP = 10           # 길찾기에서 장벽 한 칸 = 빈칸 10칸 거리 (예시)
WALL_X2 = ("forklift", "crane")   # 장벽에 2배로 센 대원 (예시)
TRAP_R = 1.0             # 숨은 함정 터질 때 둘레 (예시)
TRAP_TOUCH = 0.6
EQUIP = ("forklift", "crane", "transporter")
PEOPLE_X = {"asw": 1.5}  # 경계 초소: 사람 대원에게 1.5배, 장비에는 0.5배 (예시)
CIWS_CUT = 0.6           # 근접 방어포: 미사일 기지 피해 × 0.6
DEF_RATE = 0.25          # 방어 시설이 대원에게 주는 피해 배수 (배가 맞아 주던 몫이 없어져서 줄임, 예시)
BUILD_RATE = 2.5         # 대원이 건물·장벽에 주는 피해 배수 (배가 쏘던 몫을 대원이 맡아서 늘림, 예시)
TRAP_RATE = 0.4          # 숨은 함정 피해 배수 (기뢰는 배 체력 기준이라 대원에게는 줄임, 예시)
GUNS = "gun"             # 내리기 기록에서 함포 지원 종류 이름
LAND_TICKS = PREP_TICKS + BATTLE_TICKS


def _center(o):
    return o["x"] + o["w"] / 2, o["y"] + o["h"] / 2


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _edge(pos, o):
    dx = max(o["x"] - pos[0], 0, pos[0] - (o["x"] + o["w"]))
    dy = max(o["y"] - pos[1], 0, pos[1] - (o["y"] + o["h"]))
    return math.hypot(dx, dy)


def _alive(o):
    return o["hp"] > 0


def solid(o):
    """대원이 지나갈 수 없는 것 (숨은 함정은 땅에 묻혀 있어 지나감)."""
    return o["type"] != "mine" and _alive(o)


def blocked_cells(base, w, h):
    """못 내리는 칸 집합: 살아 있는 건물·장벽 둘레 PAD 칸 (숨은 함정은 공격하는 쪽이 모르므로 빼지 않음)."""
    bad = set()
    for o in base:
        if not solid(o):
            continue
        for i in range(int(o["x"]) - PAD, int(o["x"] + o["w"]) + PAD):
            for j in range(int(o["y"]) - PAD, int(o["y"] + o["h"]) + PAD):
                if 0 <= i < w and 0 <= j < h:
                    bad.add((i, j))
    return bad


def can_drop(base, w, h, x, y):
    if not (0 <= x < w and 0 <= y < h):
        return False
    return (int(x), int(y)) not in blocked_cells(base, w, h)


def gun_shots(ships):
    """함포 지원 횟수: 공격력이 있는 배마다 1번, 대함 미사일을 달았으면 1번 더."""
    return sum((1 + (1 if "asm" in s["weapons"] else 0)) for s in ships if s.get("attack", 0) > 0 and s["kind"] != "submarine")


def battle_window(drops):
    """(전투 시작 칸, 마지막 칸+1). 첫 대원을 내리면 바로, 아니면 준비 시간이 끝날 때 시작."""
    firsts = [int(d["t"]) for d in drops if d.get("kind") != GUNS] or [PREP_TICKS]
    start = min(PREP_TICKS, max(0, min(firsts)))
    return start, start + BATTLE_TICKS


def simulate_land(base, ships, crews, drops, map_w, map_h, info=None, crew_mult=1.0, defenders=None, end_tick=None):
    """base = 구조물 [{id,type,level,x,y,w,h,hp,dmg,range,max}] (0번 = 본관/본부), ships = 출격한 배 [{id,kind,max_hp,attack,weapons}],
    crews = 데려온 대원 {종류: 수}, drops = [{t, kind, x, y}] (kind = 대원 종류 또는 'gun').
    → 결과 + 다시 보기 기록 (frames: b 건물 체력, c 내린 대원 [x,y,체력,종류 번호], d 방어 대원, f 쏜 것)."""
    start, stop = battle_window(drops)
    last = stop if end_tick is None else max(1, min(stop, int(end_tick) + 1))
    scout = any("sonar" in s["weapons"] for s in ships) or any(s["kind"] == "submarine" for s in ships)
    ciws = any("ciws" in s["weapons"] for s in ships)
    torpedo = any("torpedo" in s["weapons"] for s in ships)
    gun_pool = []    # 함포 지원 (쓰는 순서: 공격력 큰 배부터)
    for s in sorted([s for s in ships if s.get("attack", 0) > 0 and s["kind"] != "submarine"], key=lambda s: (-s["attack"], s["id"])):
        gun_pool += [s["attack"]] * (1 + (1 if "asm" in s["weapons"] else 0))
    left = {k: max(0, int((crews or {}).get(k, 0) or 0)) for k in gr.CREW_KINDS}
    events, frames, hits = [], [], {}
    radar = [o for o in base if o["type"] == "radar"]
    for o in base:
        o["boost"] = any(r is not o and _dist(_center(r), _center(o)) <= r["range"] for r in radar)
    traps = [o for o in base if o["type"] == "mine"]
    if scout:
        for o in traps:
            events.append({"t": 0, "spot": o["id"]})
    scored = [o for o in base if o["type"] not in ("wall", "mine")]
    team = []
    guards = []
    for k in gr.CREW_KINDS:
        n = int((defenders or {}).get(k, 0) or 0)
        if n <= 0:
            continue
        homes = [o for o in base if o["type"] in ("rally", "dorm", "garage")] or [o for o in base if o["type"] == "hut"] or [base[0]]
        for j in range(n):
            hx, hy = _center(homes[(j + gr.CREW_KINDS.index(k)) % len(homes)])
            guards.append({"kind": k, "ki": gr.CREW_KINDS.index(k), **gr.CREWS[k], "hp": gr.CREWS[k]["hp"], "max": gr.CREWS[k]["hp"],
                           "x": hx + ((j % 3) - 1) * 0.3, "y": hy + ((j // 3) % 3 - 1) * 0.3, "down": False})
    pending = sorted(enumerate(drops), key=lambda p: (int(p[1]["t"]), p[0]))
    pi = 0
    landed_at = None
    used = []           # 받아들인 내리기 (다시 보기 표시용)
    world = {"ver": 0}  # 건물·장벽이 부서질 때마다 올림 → 대원 길 다시 찾기

    def destroy_check(o, tick):
        if not _alive(o):
            events.append({"t": tick, "down": o["id"]})
            world["ver"] += 1

    # ---- 길찾기 (칸 지도) ----
    def cell_cost(i, j):
        """0 = 빈칸, None = 못 지나감, 그 밖 = 장벽 (id, 비용)."""
        return occ.get((i, j))

    occ = {}

    def rebuild_occ():
        occ.clear()
        for o in base:
            if not solid(o):
                continue
            for i in range(int(o["x"]), int(o["x"] + o["w"])):
                for j in range(int(o["y"]), int(o["y"] + o["h"])):
                    occ[(i, j)] = o["id"]
    rebuild_occ()
    seen_ver = {"v": 0}
    trap_cells = {(int(o["x"]), int(o["y"])) for o in traps} if scout else set()

    def find_path(c, tgt):
        """대원 c 가 목표 tgt 옆에 닿는 길 [(i,j), ...]. 장벽 칸은 WALL_STEP 만큼 비쌈. 없으면 None."""
        si, sj = int(c["x"]), int(c["y"])
        goal = set()
        for i in range(int(tgt["x"]) - 1, int(tgt["x"] + tgt["w"]) + 1):
            for j in range(int(tgt["y"]) - 1, int(tgt["y"] + tgt["h"]) + 1):
                if 0 <= i < map_w and 0 <= j < map_h and occ.get((i, j)) is None:
                    goal.add((i, j))
        if (si, sj) in goal:
            return []
        cx, cy = _center(tgt)
        h0 = lambda p: math.hypot(p[0] + 0.5 - cx, p[1] + 0.5 - cy)
        openq = [(h0((si, sj)), 0.0, si, sj)]
        came = {(si, sj): None}
        g = {(si, sj): 0.0}
        n = 0
        while openq:
            _, gc, i, j = heapq.heappop(openq)
            if (i, j) in goal:
                path = []
                p = (i, j)
                while p != (si, sj):
                    path.append(p)
                    p = came[p]
                return path[::-1]
            if gc > g.get((i, j), 1e9):
                continue
            n += 1
            if n > 4000:
                break
            for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                ni, nj = i + di, j + dj
                if not (0 <= ni < map_w and 0 <= nj < map_h):
                    continue
                oid = occ.get((ni, nj))
                step = 1.414 if di and dj else 1.0
                if oid is not None:
                    if base[oid]["type"] != "wall" or (di and dj):
                        continue   # 건물은 못 지나감, 장벽은 곧게만
                    step = WALL_STEP
                elif di and dj and (occ.get((i + di, j)) is not None or occ.get((i, j + dj)) is not None):
                    continue       # 모서리 틈으로 비껴가지 않음
                if (ni, nj) in trap_cells:
                    step += 6      # 보이는 함정은 피해 감
                ng = gc + step
                if ng < g.get((ni, nj), 1e9):
                    g[(ni, nj)] = ng
                    came[(ni, nj)] = (i, j)
                    heapq.heappush(openq, (ng + h0((ni, nj)), ng, ni, nj))
        return None

    def crew_target(c):
        land = [o for o in base if _alive(o) and o["type"] not in ("wall", "mine")]
        if not land:
            return None
        pos = (c["x"], c["y"])
        pref = c.get("pref")
        if pref == "hq":
            pool = [o for o in land if o["type"] in ("hq", "hut", "yard", "rodstore")] or land
        elif pref == "defense":
            pool = [o for o in land if o["type"] in gr.DEF_TYPES] or land
        elif pref == "coast":
            pool = [o for o in land if o["type"] in c.get("x2", ())] or land
        else:
            pool = land
        return min(pool, key=lambda o: (_edge(pos, o), o["id"]))

    def near_foe(c, foes, rng):
        best = None
        for f in foes:
            if f["down"] or not f.get("on", True):
                continue
            d = _dist((c["x"], c["y"]), (f["x"], f["y"]))
            if d <= rng and (best is None or d < best[0]):
                best = (d, f)
        return best[1] if best else None

    def heal(team_, c):
        for a in team_:
            if a is not c and not a["down"] and a.get("on", True) and a["hp"] < a["max"] \
                    and _dist((c["x"], c["y"]), (a["x"], a["y"])) <= gr.HEAL_R:
                a["hp"] = min(a["max"], a["hp"] + c["heal"])

    def free_step(c, tx, ty):
        """막힌 칸에는 들어가지 않고 곧게 한 걸음."""
        dx, dy = tx - c["x"], ty - c["y"]
        n = math.hypot(dx, dy) or 1
        sp = min(c["speed"], n)
        nx, ny = c["x"] + dx / n * sp, c["y"] + dy / n * sp
        if occ.get((int(nx), int(ny))) is None and 0 <= nx < map_w and 0 <= ny < map_h:
            c["x"], c["y"] = nx, ny
            return True
        return False

    def trap_check(c, tick):
        for o in traps:
            if _alive(o) and _dist((c["x"], c["y"]), _center(o)) < TRAP_TOUCH:
                o["hp"] = 0
                dmg = o["dmg"] * gb.DMG_RATE * TRAP_RATE
                for a in team:
                    if a["on"] and not a["down"] and _dist((a["x"], a["y"]), _center(o)) <= TRAP_R:
                        a["hp"] = max(0, a["hp"] - dmg)
                        hits["mine"] = hits.get("mine", 0) + dmg
                events.append({"t": tick, "boom": o["id"]})

    for tick in range(last):
        shots = []
        # 0) 이번 칸의 내리기 (전투가 끝난 뒤엔 안 받음)
        while pi < len(pending) and int(pending[pi][1]["t"]) <= tick:
            di, d = pending[pi]
            pi += 1
            k, x, y = d.get("kind"), float(d.get("x", -1)), float(d.get("y", -1))
            why = None
            if tick >= stop:
                why = "over"
            elif k == GUNS:
                if not gun_pool:
                    why = "none"
                elif not (0 <= x < map_w and 0 <= y < map_h):
                    why = "spot"
            elif k not in left or left[k] <= 0:
                why = "none"
            elif not can_drop(base, map_w, map_h, x, y):
                why = "spot"
            if why:
                events.append({"t": tick, "refused": di, "why": why})
                continue
            if k == GUNS:
                atk = gun_pool.pop(0)
                for o in base:
                    if solid(o) and _edge((x, y), o) <= GUN_R:
                        dmg = atk * GUN_MULT * (2 if o["type"] == "wall" and torpedo else 1)
                        o["hp"] = max(0, o["hp"] - dmg)
                        destroy_check(o, tick)
                events.append({"t": tick, "gun": [round(x, 2), round(y, 2)]})
                used.append({"t": tick, "kind": k, "x": round(x, 2), "y": round(y, 2)})
                continue
            left[k] -= 1
            sp = gr.CREWS[k]
            team.append({"kind": k, "ki": gr.CREW_KINDS.index(k), **sp, "dmg": sp["dmg"] * crew_mult,
                         "hp": sp["hp"], "max": sp["hp"], "x": x, "y": y, "on": True, "down": False,
                         "tgt": None, "path": None, "ver": -1})
            if landed_at is None:
                landed_at = tick
            used.append({"t": tick, "kind": k, "x": round(x, 2), "y": round(y, 2)})
            events.append({"t": tick, "drop": len(team) - 1})
        if seen_ver["v"] != world["ver"]:
            rebuild_occ()
            seen_ver["v"] = world["ver"]
        if tick >= start:
            # 1) 대원
            for ci, c in enumerate(team):
                if c["down"]:
                    continue
                if c.get("heal"):
                    mates = [a for a in team if a is not c and not a["down"]]
                    if mates:
                        a = min(mates, key=lambda a: (a["hp"] >= a["max"], _dist((c["x"], c["y"]), (a["x"], a["y"]))))
                        if _dist((c["x"], c["y"]), (a["x"], a["y"])) > 0.5:
                            free_step(c, a["x"], a["y"])
                    heal(team, c)
                    continue
                g = near_foe(c, guards, gr.ENGAGE) if guards and c["dmg"] > 0 else None
                if g is not None:
                    if _dist((c["x"], c["y"]), (g["x"], g["y"])) <= gr.REACH + 0.2:
                        g["hp"] = max(0, g["hp"] - c["dmg"])
                        shots.append(["cg", ci, guards.index(g)])
                        continue
                    if free_step(c, g["x"], g["y"]):
                        continue
                    # 막혀서 못 다가가면(장벽 너머) 하던 일을 계속함
                if c["tgt"] is None or not _alive(base[c["tgt"]]):
                    t = crew_target(c)
                    c["tgt"] = t["id"] if t else None
                    c["path"] = None
                if c["tgt"] is None:
                    continue
                o = base[c["tgt"]]
                if _edge((c["x"], c["y"]), o) <= gr.REACH:
                    dmg = c["dmg"] * BUILD_RATE * (2 if o["type"] in c.get("x2", ()) or (c.get("big") and o["w"] * o["h"] >= 4) else 1)
                    o["hp"] = max(0, o["hp"] - dmg)
                    shots.append(["c", ci, o["id"]])
                    destroy_check(o, tick)
                    continue
                if c["path"] is None or c["ver"] != world["ver"]:
                    c["path"] = find_path(c, o)
                    c["ver"] = world["ver"]
                    if c["path"] is None:      # 갈 길이 없음 → 곧게 다가감
                        c["path"] = []
                if c["path"]:
                    ni, nj = c["path"][0]
                    oid = occ.get((ni, nj))
                    if oid is not None and base[oid]["type"] == "wall":
                        w = base[oid]   # 길을 막은 장벽을 부숨
                        dmg = c["dmg"] * BUILD_RATE * (2 if c["kind"] in WALL_X2 else 1)
                        w["hp"] = max(0, w["hp"] - dmg)
                        shots.append(["c", ci, w["id"]])
                        destroy_check(w, tick)
                        continue
                    tx, ty = ni + 0.5, nj + 0.5
                    dx, dy = tx - c["x"], ty - c["y"]
                    n = math.hypot(dx, dy)
                    if n <= c["speed"]:
                        c["x"], c["y"] = tx, ty
                        c["path"].pop(0)
                    else:
                        c["x"] += dx / n * c["speed"]
                        c["y"] += dy / n * c["speed"]
                else:
                    free_step(c, *_center(o))
                trap_check(c, tick)
            # 2) 방어 대원
            if landed_at is not None:
                for gi, g in enumerate(guards):
                    if g["down"]:
                        continue
                    if g.get("heal"):
                        mates = [a for a in guards if a is not g and not a["down"]]
                        if mates:
                            a = min(mates, key=lambda a: (a["hp"] >= a["max"], _dist((g["x"], g["y"]), (a["x"], a["y"]))))
                            if _dist((g["x"], g["y"]), (a["x"], a["y"])) > 0.5:
                                gr_step(g, a["x"], a["y"])
                        heal(guards, g)
                        continue
                    foes = [c for c in team if not c["down"]]
                    if not foes:
                        continue
                    tank = [c for c in foes if c.get("taunt") and _dist((g["x"], g["y"]), (c["x"], c["y"])) <= 2.0]
                    f = min(tank or foes, key=lambda c: _dist((g["x"], g["y"]), (c["x"], c["y"])))
                    if _dist((g["x"], g["y"]), (f["x"], f["y"])) <= gr.REACH + 0.2:
                        if g["dmg"] > 0:
                            f["hp"] = max(0, f["hp"] - g["dmg"])
                            shots.append(["gc", gi, team.index(f)])
                    else:
                        gr_step(g, f["x"], f["y"])
            # 3) 방어 시설이 대원을 쏨
            for o in base:
                if not _alive(o) or o["dmg"] <= 0 or o["type"] in ("mine", "wall"):
                    continue
                oc = _center(o)
                men = [(ci, c) for ci, c in enumerate(team) if not c["down"] and _edge((c["x"], c["y"]), o) <= o["range"] + 0.5]
                if not men:
                    continue
                tank = [m for m in men if m[1].get("taunt")]
                if o["type"] == "missile":
                    eq = [m for m in men if m[1]["kind"] in EQUIP]
                    ci, u = min(eq or men, key=lambda p: (_dist((p[1]["x"], p[1]["y"]), oc), p[0]))
                elif tank:
                    ci, u = min(tank, key=lambda p: (_dist((p[1]["x"], p[1]["y"]), oc), p[0]))
                else:
                    ci, u = min(men, key=lambda p: (_dist((p[1]["x"], p[1]["y"]), oc), p[0]))
                dmg = o["dmg"] * gb.DMG_RATE * DEF_RATE * (1.15 if o["boost"] else 1)
                if o["type"] == "missile" and ciws:
                    dmg *= CIWS_CUT
                if o["type"] in PEOPLE_X:
                    dmg *= 0.5 if u["kind"] in EQUIP else PEOPLE_X[o["type"]]
                u["hp"] = max(0, u["hp"] - dmg)
                hits[o["type"]] = hits.get(o["type"], 0) + dmg
                shots.append(["dc", o["id"], ci])
            for ci, c in enumerate(team):
                if not c["down"] and c["hp"] <= 0:
                    c["down"] = True
                    events.append({"t": tick, "fall": ci})
            for gi, g in enumerate(guards):
                if not g["down"] and g["hp"] <= 0:
                    g["down"] = True
                    events.append({"t": tick, "gfall": gi})
        frames.append({"b": [int(math.ceil(o["hp"])) for o in base], "f": shots,
                       "c": [[round(c["x"], 2), round(c["y"], 2), int(math.ceil(c["hp"])), c["ki"]] for c in team],
                       "d": [[round(g["x"], 2), round(g["y"], 2), int(math.ceil(g["hp"])), g["ki"]] for g in guards]})
        if not any(_alive(o) for o in scored):
            break
        if tick >= start and pi >= len(pending):
            # 남은 대원·함포를 다 썼고 내린 대원이 모두 쓰러졌으면 끝 (아직 남은 게 있으면 시간까지 기다림)
            spent = not any(left.values()) and not gun_pool
            if spent and not any(not c["down"] for c in team):
                break
    down = sum(1 for o in scored if not _alive(o))
    pct = round(down * 100 / len(scored)) if scored else 0
    hq_down = not _alive(base[0])
    stars = (1 if pct >= 50 else 0) + (1 if hq_down else 0) + (1 if pct >= 100 else 0)
    sent = {k: 0 for k in gr.CREW_KINDS}
    lost = {k: 0 for k in gr.CREW_KINDS}
    for c in team:
        sent[c["kind"]] += 1
        if c["down"]:
            lost[c["kind"]] += 1
    out = {"land": True, "live": True, "stars": stars, "pct": pct, "hq_down": hq_down, "lane": "middle", "landing": None, "order": [],
           "ticks": len(frames), "tick_sec": gb.TICK, "max_ticks": stop, "start_tick": start, "prep_ticks": PREP_TICKS,
           "sonar": scout, "raid": True, "landed_at": landed_at, "drops": used, "deploys": [],
           "left": left, "guns_left": len(gun_pool), "pad": PAD,
           # 숨은 함정: 소나·잠수함이 없으면 hidden (화면에 안 그림, 터지면 events 의 boom 으로 보임)
           "base": [{**{k: o[k] for k in ("id", "type", "level", "x", "y", "w", "h", "max")},
                     **({"hidden": True} if o["type"] == "mine" and not scout else {})} for o in base],
           "traps": [o["id"] for o in traps],
           "ships": [{"id": s["id"], "kind": s["kind"], "max_hp": s["max_hp"], "hp": s["max_hp"], "out": False, "sent": True,
                      "weapons": s["weapons"]} for s in ships],
           "crews": [{"kind": c["kind"], "max": c["max"]} for c in team],
           "guards": [{"kind": g["kind"], "max": g["max"]} for g in guards],
           "guard_sent": {k: int((defenders or {}).get(k, 0) or 0) for k in gr.CREW_KINDS},
           "guard_lost": {k: sum(1 for g in guards if g["down"] and g["kind"] == k) for k in gr.CREW_KINDS},
           "loot_bonus": max([gr.CREWS[c["kind"]].get("loot", 0) for c in team if not c["down"]] or [0]),
           "crew_sent": sent, "crew_lost": lost,
           "frames": frames, "events": events, "hits": {k: int(v) for k, v in hits.items()},
           "map": {"w": map_w, "h": map_h, "land": map_w}, "target": "plan"}
    if info:
        out.update(info)
    return out


def gr_step(c, tx, ty):
    """방어 대원은 자기 조선소 길을 알아서 곧게 감 (자기 장벽 문으로 드나든다고 봄)."""
    dx, dy = tx - c["x"], ty - c["y"]
    n = math.hypot(dx, dy) or 1
    sp = min(c["speed"], n)
    c["x"] += dx / n * sp
    c["y"] += dy / n * sp


def note_of(res):
    """웰디 한 줄 평 (gm_bt_note_{id}). 새 공격 방식용."""
    if res["stars"] == 3:
        return {"id": "perfect"}
    if res["landed_at"] is None:
        return {"id": "nodrop"}
    sent = sum(res["crew_sent"].values())
    if sent and sum(res["crew_lost"].values()) >= sent and not res["crew_sent"].get("forklift"):
        return {"id": "forklift"}
    if res["hits"].get("mine", 0) and not res["sonar"]:
        return {"id": "trap"}
    xs = [(d["x"], d["y"]) for d in res["drops"] if d["kind"] != GUNS]
    if len(xs) >= 6 and max(_dist(a, xs[0]) for a in xs) < 2.5:
        return {"id": "onespot"}
    if not res["hq_down"]:
        return {"id": "land_hq"}
    return {"id": "land_more"}


# ---- 해적 기지 (땅 기지, 24×24칸, 예시) ----
PIRATE_W = PIRATE_H = 24


def _ring(x0, y0, x1, y1, gaps=()):
    """(x0,y0)~(x1,y1) 네모 둘레 장벽 칸 (gaps 칸은 비움)."""
    out = []
    for x in range(x0, x1 + 1):
        out += [(x, y0), (x, y1)]
    for y in range(y0 + 1, y1):
        out += [(x0, y), (x1, y)]
    return [p for p in dict.fromkeys(out) if p not in gaps]


def _pirate_defs(stage):
    """단계별 배치 (종류, 레벨, x, y). 본부는 (10,10) 3×3. 단계가 오를수록 장벽 고리·함정·미사일이 늘어남 (예시)."""
    lv = lambda a: min(5, a + (stage - 1) // 2)
    d = [("hut", 1, 4, 5), ("hut", 1, 18, 5), ("hut", 1, 4, 18), ("hut", 1, 18, 18)]
    d += [("battery", lv(1), 8, 8), ("battery", lv(1), 15, 15)]
    if stage >= 2:
        d += [("battery", lv(1), 15, 8), ("battery", lv(1), 8, 15)]
        d += [("wall", 1, x, y) for x, y in _ring(7, 7, 16, 16, gaps={(11, 7), (12, 7), (7, 11), (7, 12), (16, 11), (16, 12), (11, 16), (12, 16)})]
        d += [("mine", 1, 6, 12), ("mine", 1, 17, 11)]
    if stage >= 3:
        d = [x for x in d if not (x[0] == "wall" and (x[2], x[3]) in {(7, 11), (7, 12), (16, 11), (16, 12)})]
        d += [("wall", 1, 7, 11), ("wall", 1, 7, 12), ("wall", 1, 16, 11), ("wall", 1, 16, 12)]
        d += [("missile", lv(1), 13, 8), ("radar", lv(1), 9, 13), ("mine", 1, 11, 6), ("mine", 1, 12, 17)]
    if stage >= 4:
        d += [("asw", lv(1), 9, 9), ("mine", 1, 9, 11), ("mine", 1, 14, 12)]
        d = [x for x in d if not (x[0] == "wall" and (x[2], x[3]) in {(11, 7), (12, 7)})] + [("wall", 2, 11, 7), ("wall", 2, 12, 7)]
    if stage >= 5:
        d += [("wall", 2, x, y) for x, y in _ring(5, 5, 18, 18, gaps={(5, 11), (18, 12), (11, 5), (12, 18)}) if (x, y) not in {(4, 5), (18, 5), (4, 18), (18, 18)}]
        d = [x for x in d if not (x[0] == "hut" and x[2] in (4, 18) and x[3] in (5, 18) and (x[2], x[3]) in {(18, 5), (18, 18)})]
        d += [("missile", lv(1), 9, 16), ("battery", lv(1), 13, 13), ("mine", 1, 4, 11), ("mine", 1, 19, 12)]
    if stage >= 6:
        d += [("asw", lv(1), 14, 10), ("radar", lv(1), 13, 6), ("battery", lv(2), 20, 20), ("battery", lv(2), 2, 2),
              ("missile", lv(2), 2, 20), ("mine", 1, 11, 19), ("mine", 1, 12, 4)]
    # 같은 칸에 두 개가 겹치지 않게 (뒤의 것 버림) + 본부 자리 비움
    taken, out = set(), []
    for t, lvl, x, y in d:
        w, h = (1, 1) if t == "hut" else game.BUILDINGS[t]["size"]
        cells = {(i, j) for i in range(x, x + w) for j in range(y, y + h)}
        if cells & taken or cells & {(i, j) for i in range(10, 13) for j in range(10, 13)}:
            continue
        if t != "mine":
            taken |= cells
        out.append((t, lvl, x, y))
    return out


# 땅 전체 공격 난이도 맞추기 (박사 2026-12-20 5단계): 단계별 방어 시설 세기·본부 체력 배수. 7 = 이달의 해적 선단 (예시)
LAND_POWER = {5: 0.75, 6: 0.6, 7: 0.65}
LAND_HQ = {5: 1.0, 6: 1.0, 7: 1.0}


def pirate_land(stage):
    """해적 기지 구조물 목록 (0번 = 본부)."""
    st = gb.PIRATE_STAGES[min(stage, len(gb.PIRATE_STAGES)) - 1]
    return _make_base(stage, _pirate_defs(min(stage, 6)), st["power"] * LAND_POWER.get(stage, 1.0),
                      int(st["hq_hp"] * LAND_HQ.get(stage, 1.0)))


def fleet_land(month):
    """이달의 해적 선단: 6단계 배치를 달마다 뒤집고(좌우·위아래) 레벨 +1 (같은 달이면 늘 같은 배치)."""
    seed = gb.fleet_seed(month)
    fx, fy = seed % 2 == 1, seed % 3 == 1
    defs = []
    for t, lv, x, y in _pirate_defs(6):
        w, h = (1, 1) if t == "hut" else game.BUILDINGS[t]["size"]
        if fx:
            x = PIRATE_W - x - w
        if fy:
            y = PIRATE_H - y - h
        defs.append((t, min(lv + 1, 5) if t in ("battery", "missile", "asw") else lv, x, y))
    return _make_base(6, defs, gb.FLEET["power"] * LAND_POWER.get(7, 1.0), int(gb.FLEET["hq_hp"] * LAND_HQ.get(7, 1.0)))


def _make_base(level, defs, power, hq_hp):
    out = [{"id": 0, "type": "hq", "level": level, "x": 10, "y": 10, "w": 3, "h": 3, "hp": hq_hp, "dmg": 0, "range": 0}]
    for t, lv, x, y in defs:
        o = {"id": len(out), "type": t, "level": lv, "x": x, "y": y}
        if t == "hut":
            o.update({"w": 1, "h": 1, "hp": gb.HUT["hp"], "dmg": 0, "range": 0})
        else:
            s = game.DEFENSE_STATS[t]
            w, h = game.BUILDINGS[t]["size"]
            o.update({"w": w, "h": h, "hp": max(1, int(s["hp"] * gb._lv(lv) * power)) if s["hp"] else 1,
                      "dmg": s["dmg"] * gb._lv(lv) * power, "range": s["range"]})
        out.append(o)
    for o in out:
        o["max"] = o["hp"]
    return out


def land_base_of(base_list, grid):
    """친구 조선소 구조물에서 땅 밖(바다)에 있는 것을 뺌 (바다 장벽·기뢰는 새 방식 전투에 안 나옴). id 를 다시 매김."""
    keep = [dict(o) for o in base_list if o["x"] + o["w"] <= grid and o["y"] + o["h"] <= grid and o["x"] >= 0 and o["y"] >= 0]
    for i, o in enumerate(keep):
        o["id"] = i
    return keep
