"""전투 지도·바다 지도 그림 (sprites.py 가 불러 씀).

- atk_<배>: 바다에서 조선소(-X) 쪽으로 다가오는 전투함 (2×1 칸)
- pirate_hq / pirate_hut: 해적 기지 (연습 전투)
- rubble_<w>x<h>: 부서진 건물 자리
- isle_yard1·2 / isle_pirate: 바다 지도의 섬 (3×3 칸)
"""
import math, random
import artlib as A
from artlib import box, cyl, ball
import units as U


def attacking(fn):
    def f():
        U.group(fn, loc=(1.0, -0.5, -0.06), scale=0.45, rz=math.pi)
        return 2, 1, 0.75
    return f


def flag(x, y, z, h, m, s=1.0):
    cyl(x, y, z, 0.014 * s, h, "steel", 6)
    box(x + 0.11 * s, y, z + h - 0.15 * s, 0.22 * s, 0.012, 0.15 * s, m, 0)


def pirate_hq():
    """해적 본거지 2×2: 돌 받침 + 어두운 나무 요새 + 빨간 지붕 + 망루 + 검은 깃발"""
    box(1.0, -1.0, 0, 1.8, 1.8, 0.14, "rock", 0.04)
    box(1.0, -1.0, 0.14, 1.4, 1.4, 0.55, "plank", 0.03)
    for i in range(5):                                       # 통나무 띠
        box(1.0, -1.705, 0.2 + i * 0.1, 1.42, 0.02, 0.03, "wood", 0)
        box(1.705, -1.0, 0.2 + i * 0.1, 0.02, 1.42, 0.03, "wood", 0)
    box(1.0, -1.71, 0.14, 0.36, 0.03, 0.36, "black", 0.01)   # 문
    box(1.5, -1.71, 0.42, 0.16, 0.03, 0.12, "lamp", 0)       # 불 켜진 창
    box(1.71, -0.7, 0.42, 0.03, 0.16, 0.12, "lamp", 0)
    box(1.71, -1.3, 0.42, 0.03, 0.16, 0.12, "lamp", 0)
    cyl(1.0, -1.0, 0.69, 1.08, 0.5, "red", 4, r2=0.12, rot=(0, 0, math.pi / 4))   # 사각 뿔 지붕
    box(0.42, -0.42, 0.14, 0.42, 0.42, 1.25, "plank", 0.02)  # 망루
    box(0.42, -0.42, 1.39, 0.56, 0.56, 0.06, "wood", 0.01)
    for dx, dy in ((-0.24, -0.24), (0.24, -0.24), (-0.24, 0.24), (0.24, 0.24)):
        cyl(0.42 + dx, -0.42 + dy, 1.45, 0.02, 0.16, "wood", 6)
    flag(0.42, -0.42, 1.45, 0.6, "black", 1.3)
    cyl(1.62, -1.62, 0.14, 0.11, 0.2, "wood", 12)            # 통
    cyl(1.38, -1.72, 0.14, 0.09, 0.16, "oxide", 12)
    return 2, 2, 2.1


def pirate_hut():
    """해적 오두막 1×1: 나무 집 + 빨간 박공 지붕 + 작은 깃발"""
    box(0.5, -0.5, 0, 0.86, 0.86, 0.06, "sand", 0.02)
    box(0.5, -0.5, 0.06, 0.62, 0.62, 0.3, "plank", 0.02)
    box(0.5, -0.815, 0.06, 0.16, 0.02, 0.2, "black", 0)
    box(0.815, -0.5, 0.2, 0.02, 0.14, 0.1, "lamp", 0)
    cyl(0.5, -0.5, 0.36, 0.52, 0.3, "red", 4, r2=0.05, rot=(0, 0, math.pi / 4))
    flag(0.24, -0.24, 0.36, 0.42, "black", 0.8)
    cyl(0.84, -0.84, 0.06, 0.07, 0.13, "wood", 10)
    return 1, 1, 0.9


def rubble(w, h):
    """부서진 자리: 그을린 바닥 + 콘크리트 덩어리 + 휜 철판 + 꺼져 가는 불씨"""
    def f():
        rnd = random.Random(w * 10 + h)
        cyl(w / 2, -h / 2, 0, 0.5, 0.025, "soot", 28).scale = (w * 0.92, h * 0.92, 1)
        n = 5 + 4 * w * h
        for _ in range(n):
            x, y = rnd.uniform(0.2, w - 0.2), -rnd.uniform(0.2, h - 0.2)
            s = rnd.uniform(0.1, 0.26)
            m = rnd.choice(["conc", "conc2", "dark", "steel", "conc", "soot"])
            o = box(x, y, 0.02, s * rnd.uniform(0.8, 1.6), s, s * rnd.uniform(0.4, 1.0), m, 0.015, rot=rnd.uniform(0, 3))
            o.rotation_euler[0] = rnd.uniform(-0.3, 0.3)
        for _ in range(1 + w * h // 2):                      # 비스듬히 선 철판·기둥
            x, y = rnd.uniform(0.3, w - 0.3), -rnd.uniform(0.3, h - 0.3)
            o = box(x, y, 0.02, 0.05, 0.3, rnd.uniform(0.25, 0.5), "oxide", 0.01, rot=rnd.uniform(0, 3))
            o.rotation_euler[1] = rnd.uniform(0.3, 0.8)
        for _ in range(1 + w * h // 3):
            ball(rnd.uniform(0.3, w - 0.3), -rnd.uniform(0.3, h - 0.3), 0.06, 0.035, "spark")
        return w, h, 0.5
    return f


def island(cx=1.5, cy=-1.5, r=1.35, m="sand", top="grass"):
    cyl(cx, cy, -0.1, r, 0.16, m, 36, r2=r * 0.9)            # 모래톱 (물 위로 조금)
    if top:
        cyl(cx - 0.05, cy + 0.05, 0.06, r * 0.78, 0.08, top, 32, r2=r * 0.7)


def isle_yard(v):
    """교육생 조선소 섬 3×3: 모래 섬 + 작은 공장·본관 + 도크 크레인 + 배 한 척"""
    def f():
        island()
        z = 0.14

        def stuff():
            if v == 1:
                box(1.2, -1.15, z, 0.62, 0.5, 0.42, "white", 0.02)          # 본관
                box(1.2, -1.405, z + 0.14, 0.5, 0.02, 0.16, "glass", 0)
                box(1.515, -1.15, z + 0.14, 0.02, 0.4, 0.16, "glass", 0)
                box(1.2, -1.15, z + 0.42, 0.66, 0.54, 0.04, "navy", 0.01)
                flag(1.0, -1.0, z + 0.46, 0.4, "orange")
                box(1.85, -1.85, z, 0.5, 0.5, 0.3, "orange", 0.02)          # 공장
                box(1.85, -1.85, z + 0.3, 0.54, 0.54, 0.05, "roof", 0.01)
                cyl(2.0, -1.7, z + 0.35, 0.04, 0.3, "white", 10)
            else:
                box(1.75, -1.1, z, 0.55, 0.55, 0.36, "blue", 0.02)
                box(1.75, -1.1, z + 0.36, 0.59, 0.59, 0.05, "roof", 0.01)
                cyl(1.9, -0.95, z + 0.41, 0.04, 0.3, "white", 10)
                box(1.15, -1.75, z, 0.7, 0.46, 0.44, "white", 0.02)
                box(1.15, -1.985, z + 0.14, 0.58, 0.02, 0.18, "glass", 0)
                box(1.15, -1.75, z + 0.44, 0.74, 0.5, 0.04, "navy", 0.01)
                flag(0.9, -1.6, z + 0.48, 0.4, "orange")
            # 문형 크레인 + 선대의 배
            gx, gy = (0.75, -1.9) if v == 1 else (0.8, -0.95)
            for dx in (-0.22, 0.22):
                box(gx + dx, gy, z, 0.05, 0.3, 0.62, "yel", 0.01)
            box(gx, gy, z + 0.62, 0.56, 0.12, 0.08, "yel", 0.01)
            for tx, ty in ((0.7, -1.2), (2.2, -1.25)) if v == 1 else ((1.2, -0.8), (2.1, -1.9)):
                cyl(tx, ty, z, 0.03, 0.12, "wood", 6)
                ball(tx, ty, z + 0.22, 0.14, "tree")

        U.group(stuff, loc=(-0.75, 0.75, -0.07), scale=1.5)
        U.group(U.ship_patrol if v == 1 else U.ship_bulk, loc=(2.75, -2.75, -0.05) if v == 1 else (2.85, -2.5, -0.05), scale=0.4, rz=-0.9)
        return 3, 3, 1.5
    return f


def isle_pirate():
    """해적 섬 3×3: 바위섬 + 어두운 요새 + 검은 깃발 + 해골 대신 빨간 횃불"""
    island(m="rock", top=None)
    rnd = random.Random(7)
    for _ in range(9):                                       # 뾰족 바위
        a, d = rnd.uniform(0, 6.28), rnd.uniform(0.5, 1.1)
        s = rnd.uniform(0.18, 0.34)
        cyl(1.5 + math.cos(a) * d, -1.5 + math.sin(a) * d, 0.04, s, s * rnd.uniform(1.2, 2.2), "rock", 6, r2=s * 0.25)
    def fort():
        box(1.5, -1.5, 0.06, 0.8, 0.8, 0.5, "plank", 0.03)
        cyl(1.5, -1.5, 0.56, 0.64, 0.34, "red", 4, r2=0.08, rot=(0, 0, math.pi / 4))
        box(1.5, -1.905, 0.06, 0.2, 0.02, 0.26, "black", 0)
        box(1.905, -1.5, 0.3, 0.02, 0.16, 0.12, "lamp", 0)
        box(1.05, -1.05, 0.06, 0.26, 0.26, 0.95, "plank", 0.02)
        flag(1.05, -1.05, 1.01, 0.55, "black", 1.5)
        ball(2.0, -2.0, 0.3, 0.05, "spark")
        cyl(2.0, -2.0, 0.06, 0.02, 0.22, "wood", 6)
    U.group(fort, loc=(-0.6, 0.6, -0.02), scale=1.4)
    U.group(U.ship_patrol, loc=(2.8, -0.6, -0.05), scale=0.38, rz=0.7)
    return 3, 3, 2.2


SPRITES = {
    **{f"atk_{k}": attacking(fn) for k, fn in U.WAR.items()},
    "pirate_hq": pirate_hq, "pirate_hut": pirate_hut,
    **{f"rubble_{w}x{h}": rubble(w, h) for w, h in ((1, 1), (1, 2), (2, 2), (2, 3), (3, 3))},
    "isle_yard1": isle_yard(1), "isle_yard2": isle_yard(2), "isle_pirate": isle_pirate,
}
