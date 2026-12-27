"""AI 비드 윤곽을 레이저 선이 솟은 자리로 확인하기 (평판 맞대기, 2026-12-27).

AI가 비드 옆 그라인더 자국이나 탄 자리까지 비드로 볼 때가 있다(폭 13mm 를 18mm, 11mm 를 25mm 로). 레이저 선은 판 위에서는 곧고
비드 위에서만 솟으므로, 윤곽 가장자리에서 안쪽으로 한참 들어가야 선이 솟기 시작하면 그 사이는 비드가 아니다.
- 잘 찾은 윤곽도 토우의 얇은 자락 때문에 선이 솟는 자리보다 0~5mm 바깥이다. 그래서 CUT_MM 넘게 벗어난 줄이 CUT_RUN 줄 이어질 때만 줄인다.
- 한쪽만 벗어났으면 그쪽만, 벗어난 줄 사이만 줄인다. 줄인 뒤 진짜 가장자리는 engine/edges.py 가 사진에서 다시 찾는다.
- 줄이 적거나 선이 끊겨 확실하지 않으면 AI 윤곽을 그대로 쓴다.
"""
import numpy as np

from .laser_height import OW, PAD, S, _robust_line

RISE = 0.3        # 판 위 직선에서 이만큼(사진 mm) 솟으면 비드로 본다
RISE_RUN = 10     # 솟은 채로 이만큼(0.1mm 칸) 이어져야 한다
MIN_W = 4.0       # 양쪽에서 찾은 자리 사이가 이보다 좁으면 믿지 않는다 (mm)
MAX_GAP = 4.0     # 가장자리와 솟는 자리 사이에 선이 안 보이는 칸이 이보다 많으면 믿지 않는다 (mm)
CUT_MM = 7.0      # 예시. 잘 찾은 윤곽 66장(두 AI 모델)은 줄 셋이 이어서 이만큼 벗어난 적이 없다
CUT_RUN = 3
WAVE = 1.0        # 솟는 자리가 줄들을 이은 직선보다 이만큼 넘게 안쪽이면 토우가 납작해 늦게 솟은 것으로 보고 직선 쪽을 쓴다 (mm)
TOE_OFF = 4.0     # 벗어난 줄들의 솟는 자리는 한 직선 위에 이 안으로 모여야 한다 (mm)
LEAVE = (0.5, 3.0, 2.0)   # 솟는 자리에서 바깥으로 남길 길이: 같은 쪽 멀쩡한 줄들만큼, 이 범위 안. 그런 줄이 모자라면 셋째 값 (mm)


def _rise(L, sign, side):
    """윤곽 가장자리에서 안쪽으로 선이 솟기 시작하는 자리까지 (mm). side: -1 왼쪽, +1 오른쪽. 확실하지 않으면 None."""
    ys = L["ys"]
    x = np.arange(len(ys)) / S
    e = L["xL"] if side < 0 else L["xR"]
    d = (x - e) * side
    m = (d > 1.5) & (d < 25) & np.isfinite(ys)
    if m.sum() < 40:
        return None
    f = _robust_line(x[m], ys[m])
    if f is None:
        return None
    dev = sign * ((f[0] * x + f[1]) - ys)
    i0, hit, gap = int(round(e * S)), 0, 0
    for j in range(int((L["xR"] - L["xL"]) * S)):
        i = i0 - side * j
        v = dev[max(0, i - 3):i + 4]
        v = v[np.isfinite(v)]
        if len(v) < 3:
            gap += 1
            if gap > MAX_GAP * S:
                return None
            continue
        hit = hit + 1 if np.median(v) > RISE else 0
        if hit >= RISE_RUN:
            return (j - RISE_RUN + 1) / S
    return None


def _rises(lines):
    """줄마다 (왼쪽, 오른쪽) 벗어난 길이. 선이 솟는 방향은 두 방향으로 다 해 보고 양쪽이 맞는 줄이 많은 쪽."""
    best = (0, None)
    for sign in (1.0, -1.0):
        r = []
        for L in lines:
            a, b = _rise(L, sign, -1), _rise(L, sign, 1)
            r.append((a, b) if a is not None and b is not None and L["xR"] - L["xL"] - a - b >= MIN_W else None)
        n = sum(q is not None for q in r)
        if n > best[0]:
            best = (n, r)
    return best[1]


def _line(y, x):
    """점 몇 개를 지나는 직선 x = a*y + b. 한두 점이 튀어도 흔들리지 않게 두 점씩 이은 기울기의 가운데 값."""
    i, j = np.triu_indices(len(y), 1)
    a = float(np.median((x[j] - x[i]) / (y[j] - y[i])))
    return a, float(np.median(x - a * y))


def _crossings(p, y):
    """윤곽(X, Y mm)이 높이 y 에서 지나는 가장 왼쪽·오른쪽 X."""
    a, b = p, np.roll(p, -1, axis=0)
    m = ((a[:, 1] <= y) & (y < b[:, 1])) | ((b[:, 1] <= y) & (y < a[:, 1]))
    if not m.any():
        return None
    a, b = a[m], b[m]
    x = a[:, 0] + (y - a[:, 1]) / (b[:, 1] - a[:, 1]) * (b[:, 0] - a[:, 0])
    return float(x.min()), float(x.max())


def trim(bead_mm, geom, lines):
    """AI 윤곽이 레이저 선이 솟은 폭보다 훨씬 넓으면 (줄인 윤곽 mm, 가장 많이 줄인 길이 mm), 아니면 None."""
    lines = sorted(lines, key=lambda L: L["y"])
    r = _rises(lines) if len(lines) >= CUT_RUN else None
    if r is None:
        return None
    pick = [(L, q) for L, q in zip(lines, r) if q is not None]
    if len(pick) < CUT_RUN:
        return None
    y = np.array([L["y"] for L, _ in pick])
    e = np.array([(L["xL"], L["xR"]) for L, _ in pick])
    r = np.array([q for _, q in pick])
    far = r > CUT_MM
    wide = np.zeros_like(far)
    for s, side in ((0, -1), (1, 1)):
        if not any(far[i:i + CUT_RUN, s].all() for i in range(len(pick) - CUT_RUN + 1)):
            continue
        toe = e[:, s] - side * r[:, s]
        f = _line(y[far[:, s]], toe[far[:, s]])
        line = f[0] * y + f[1]
        wide[:, s] = far[:, s] & (np.abs(toe - line) < TOE_OFF)
        i = np.flatnonzero(wide[:, s])
        if len(i) < CUT_RUN:
            wide[:, s] = False
            continue
        # 벗어난 줄들 사이에서 혼자 빛 번짐 따위를 먼저 만난 줄: 이웃 줄들이 가리키는 자리를 쓴다
        miss = ~wide[:, s] & (np.arange(len(y)) > i[0]) & (np.arange(len(y)) < i[-1]) & (side * (toe - line) > TOE_OFF)
        r[miss, s] = side * (e[miss, s] - line[miss])
        wide[miss, s] = r[miss, s] > CUT_MM
    if not wide.any():
        return None
    c, u, n = (np.asarray(geom[q], float) for q in ("origin", "u", "n"))
    xmin = float(geom["xmin"])
    p = np.stack([(bead_mm - c) @ n + OW, (bead_mm - c) @ u - xmin + PAD], 1)
    ys = np.arange(p[:, 1].min() + 0.25, p[:, 1].max(), 0.5)
    ends = [(q, v) for q in ys for v in [_crossings(p, q)] if v is not None]
    yy, edge = np.array([q for q, _ in ends]), np.array([v for _, v in ends])
    old = edge.copy()
    for s, side in ((0, -1), (1, 1)):
        if not wide[:, s].any():
            continue
        toe = e[:, s] - side * r[:, s]
        ok = r[~far[:, s], s]
        leave = float(np.clip(np.median(ok), *LEAVE[:2])) if len(ok) >= CUT_RUN else LEAVE[2]
        f = _line(y, toe)
        base = f[0] * y + f[1]
        toe = np.where(side * (base - toe) > WAVE, base - side * WAVE, toe)
        new = np.where(wide[:, s], toe + side * leave, e[:, s])
        lim = np.interp(yy, y, new)
        near = np.interp(yy, y, wide[:, s].astype(float))   # 줄인 줄과 멀쩡한 줄 사이는 이어지게
        # 레이저 선 바깥: 줄들의 솟는 자리를 이은 직선으로
        lim = np.where((yy < y[0]) | (yy > y[-1]), f[0] * yy + f[1] + side * leave, lim)
        edge[:, s] -= side * np.clip(side * (edge[:, s] - lim), 0, None) * (near > 0)
    thin = edge[:, 1] - edge[:, 0] < MIN_W
    ok = np.flatnonzero(~thin | (old == edge).all(1))   # 양 끝에서 줄인 자리 바깥에만 걸친 윤곽은 버린다
    if not len(ok):
        return None
    yy, edge, old = (q[ok[0]:ok[-1] + 1] for q in (yy, edge, old))
    thin = (edge[:, 1] - edge[:, 0] < MIN_W) & (old != edge).any(1)
    edge[thin] = old[thin]
    most = float(np.abs(old - edge).max())
    q = np.vstack([np.c_[edge[:, 0], yy], np.c_[edge[:, 1], yy][::-1]])
    return c + (q[:, 1:] - PAD + xmin) * u + (q[:, :1] - OW) * n, round(most, 1)
