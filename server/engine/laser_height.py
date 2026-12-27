"""레이저로 비드 높이 재기 (2026-12-09 박사 승인, 시험: bead-height/레이저시험2).

원리
- 레이저를 비스듬히 비추면 높은 곳에 닿은 선은 레이저 쪽으로 밀려 보인다. 밀린 양 = 높이 × k.
- k 는 사진마다 다르다 (레이저 각도·휴대폰 높이). 그래서 높이를 아는 기준 쇳조각(또는 계단형 마커판의 계단)
  위를 지나는 선이 밀린 양 ÷ 쇳조각 두께로 그 사진의 k 를 구한다.
- 용접하면 판이 V자로 휜다. 그래서 선마다 비드 왼쪽 판과 오른쪽 판을 따로 직선으로 맞추고,
  두 토우를 이은 선에서 비드 꼭대기까지를 높이로 잰다 ("실제 높이").
  게이지 방식 값 = 한쪽 판을 비드 쪽으로 쭉 이은 선에서 잰 값 (게이지 몸체가 휜 판을 따라 기울기 때문), 양쪽 평균.
- 여러 줄 레이저는 줄마다 k 가 거의 같다(시험 1.30 vs 1.34) → 쇳조각에 걸린 줄의 k 를 모든 줄에 쓴다.

좌표: 비드 좌표 그림(bead frame). 가로 X = 비드 폭 방향(o, mm), 세로 Y = 비드 길이 방향(s, 시작에서 mm).
레이저 선은 비드와 직각이라 이 그림에서 거의 가로선으로 보인다 → 열(X)마다 선의 세로 위치 Y 를 찾는다.
"""
import cv2
import numpy as np

S = 10.0          # 비드 좌표 그림 해상도 (px/mm)
OW = 110.0        # 비드 중심에서 양쪽으로 볼 폭 (mm)
PAD = 15.0        # 비드 앞뒤 여유 (mm)

# 끊긴 선 잇기 (예시: 손으로 끊은 사진 시험으로 고름)
BR_REACH = 8.0    # 두 토우를 이은 선에서 위아래로 이만큼(사진 mm)까지 본다
BR_CAP = 40.0     # 이보다 밝은 빛은 똑같이 친다 (번쩍이는 자리에 끌려가지 않게)
BR_STEP = 6.0     # 길이 한 칸(0.1mm) 오르내릴 때마다 드는 값
BR_MIN = 8.0      # 이보다 흐리면 빛이 없는 것으로 본다
JUMP_MM, JUMP_TOL, JUMP_RUN = 18.0, 0.7, 12   # 판 위에서 번쩍임에 묻힌 선을 건너 잇는 거리·벗어남(mm)과 이어져야 할 칸 수 예시
SEEDS = (10.0, 25.0)   # 판 위 줄을 찾기 시작하는 자리: 토우에서 이만큼(mm) 바깥
DIM_SHARE = 0.35  # 비드 양옆에 보이는 줄의 이 비율보다 적게 잡으면 흐린 선 그림으로 다시 잰다 예시
NEAR_MM = 12.0    # 토우에서 이 거리(mm) 안에 판 위 선이 3mm 는 보여야 그 줄을 잰다
ADD_MM = 4.0      # 이미 잰 줄에서 이만큼(mm) 넘게 떨어진 줄만 빠진 줄로 보고 보탠다
DIM_GAIN = 4.0    # 흐린 선 그림을 보통 선 그림의 세기에 맞추는 배수
BR_REL = 0.3      # 판 위 선 세기의 이 비율보다 흐려도 빛이 없는 것으로 본다
BR_JUMP, BR_SLOPE = 0.3, 1.0   # 이은 토막은 옆 점에서 이만큼(mm) + 떨어진 거리 × 이만큼 안에 있어야 한다
HIDE_GAP = 1.5    # 비드 위 선이 이만큼(mm) 넘게 비면 그 안에 꼭대기가 숨었는지 본다
HIDE_MM = 0.25    # 숨은 꼭대기가 보이는 꼭대기보다 이만큼 넘게 높을 수 있으면 그 줄은 재지 않는다 예시
HIDE_SLOPE = 1.0  # 비드 겉면 기울기의 한도 (높이 ÷ 폭) 예시
DIM_K = (0.55, 1.4)   # 흐린 그림에서만 찾은 쇳조각의 밀린 비율이 이 안이어야 한다 (지금까지 사진은 0.70~1.14) 예시
TR_SLOPE = 1.5    # 비드 위에서 끊긴 뒤 다시 잡을 때, 비어 있던 폭의 이 배수까지만 오르내릴 수 있다고 본다
BR_TOE = 1.0      # 토우 바로 안쪽에서 비드가 이만큼(사진 mm)까지는 바로 솟을 수 있다고 본다
BR_RUN = 1.0      # 빛이 이만큼(mm) 이어져야 선으로 본다


def _greenness(img):
    """레이저 선 가운데(밝게 포화된 초록·청록)만 강하게. 선 아래 번진 초록은 약하게."""
    g, r = cv2.extractChannel(img, 1), cv2.extractChannel(img, 2)
    s = cv2.subtract(g, 190)
    s *= 3   # 가장 커도 65 × 3 = 195
    s[cv2.subtract(g, r) <= 50] = 0
    del g, r
    return cv2.GaussianBlur(s.astype(np.float32), (5, 5), 0)


def _faint(fr):
    """흐린 레이저 선까지 보이는 그림: 위아래 둘레보다 더 초록인 만큼만 남긴다. 사진 밝기와 상관없이 선만 남아서,
    번쩍이는 비드 위에서 흐려진 선과 밝은 조명 아래 찍은 선을 찾을 때 쓴다 (0~255, 잡티는 대개 5 아래)."""
    b, g, r = cv2.split(fr)
    e = cv2.subtract(g, cv2.max(r, cv2.addWeighted(r, 0.5, b, 0.5, 0)))
    del b, g, r
    e = cv2.GaussianBlur(e, (7, 3), 0)
    n = int(round(0.9 * S))              # 선에서 0.9~1.8mm 떨어진 띠 (위쪽·아래쪽 가운데 더 초록인 쪽)
    kern = np.zeros((4 * n + 1, 1), np.float32)
    kern[:n] = 1.0 / n
    side = cv2.max(cv2.filter2D(e, -1, kern), cv2.filter2D(e, -1, kern[::-1].copy()))
    return cv2.subtract(e, side)


def _bridge(F, x0, y0, x1, y1, pts, ref):
    """비드 위에서 끊긴 자리를 흐린 빛으로 이어 찾는다 (박사 2026-12-27 "맞대기 등 모든 분석에서도").
    왼쪽 토우(x0, y0)에서 오른쪽 토우(x1, y1)까지 빛이 가장 많이 이어지는 길을 찾고, 그 길에서 빛이 실제로 있는 칸만
    보태 {열: 위치(mm)} 로 돌려준다 (이미 찾은 칸 가운데 뚝 떨어진 토막은 뺀다). 빛이 없는 칸은 메우지 않는다 → 높이를 지어내지 않는다.
    F: 흐린 선 그림(열이 앞), pts: 이미 찾은 칸 {열: 위치(mm)} (길이 그 점들을 지나게 돕는다),
    ref: 비드 바로 바깥 판 위에서 이 선의 세기."""
    w = int(round(BR_REACH * S))
    base = np.interp(np.arange(x0, x1 + 1), [x0, x1], [y0 * S, y1 * S])
    top = int(base.min()) - w
    n, m = x1 - x0 + 1, int(base.max()) + w - top + 1
    if n < 8 or top < 0 or top + m > F.shape[1]:
        return dict(pts)
    V = F[x0:x1 + 1, top:top + m].astype(np.float32)
    U = np.minimum(V, BR_CAP)
    for x, y in pts.items():
        if x0 <= x <= x1:
            i = int(round(y * S)) - top
            U[x - x0, max(0, i - 2):max(0, i + 3)] += BR_CAP
    ys = np.arange(m)
    cost = np.abs(ys - (y0 * S - top)) * BR_STEP * 2 - U[0]
    back = np.zeros((n, m), np.int8)
    big = np.full(3, 1e9, np.float32)
    for i in range(1, n):
        c = np.r_[big, cost, big]
        opt = np.stack([c[3 + d:3 + d + m] + abs(d) * BR_STEP for d in range(-3, 4)])
        k = opt.argmin(0)
        back[i] = k - 3
        cost = opt[k, ys] - U[i]
    j = int(np.argmin(cost + np.abs(ys - (y1 * S - top)) * BR_STEP * 2))
    path = np.zeros(n, int)
    for i in range(n - 1, -1, -1):
        path[i] = j
        j = min(m - 1, max(0, j + int(back[i, j])))
    v = V[np.arange(n), path]
    # 판 위 선보다 훨씬 흐린 빛은 번쩍임일 수 있다. 빛이 BR_RUN 길이로 이어진 곳만 (반짝이는 점 하나를 선으로 보지 않게)
    thr = max(BR_MIN, BR_REL * ref)
    k = max(3, int(BR_RUN * S))
    near = np.convolve(np.pad((v >= thr).astype(np.float32), k // 2, mode="edge"), np.ones(k) / k, "valid")[:n]
    got = {}
    for i in np.flatnonzero((v >= thr) & (near >= 0.7)):
        a, b = max(0, path[i] - 3), min(m, path[i] + 4)
        q = V[i, a:b]
        got[int(i)] = float((top + (np.arange(a, b) * q).sum() / q.sum()) / S)
    # 토막끼리 자연스럽게 이어져야 한다: 이미 찾은 토막을 긴 것부터, 그다음 이은 토막을 센 것부터 받고,
    # 받아 둔 점에서 뚝 떨어진 토막은 버린다 (번쩍임이나 옆줄을 선으로 본 것)
    def split(d):
        c = np.array(sorted(d), int)
        return np.split(c, np.where((np.diff(c) > 2) | (np.abs(np.diff([d[int(i)] for i in c])) > 0.5))[0] + 1) if len(c) else []
    had = {x - x0: y for x, y in pts.items() if x0 <= x <= x1}
    new = {i: y for i, y in got.items() if i not in had}
    keep = {}
    todo = [(r, had, BR_TOE, TR_SLOPE) for r in sorted(split(had), key=lambda r: -len(r))] + \
           [(r, new, BR_JUMP, BR_SLOPE) for r in sorted(split(new), key=lambda r: -float(np.median(v[r])))]
    for r, d, jump, slope in todo:
        ks = np.array(sorted(keep), int)
        lo, hi = int(r[0]), int(r[-1])
        ok = abs(d[lo] - y0) <= BR_TOE + TR_SLOPE * lo / S and abs(d[hi] - y1) <= BR_TOE + TR_SLOPE * (n - 1 - hi) / S
        for e, side in ((lo, ks[ks < lo][-1:]), (hi, ks[ks > hi][:1])):
            for q in side:
                ok &= abs(d[e] - keep[int(q)]) <= jump + slope * abs(e - int(q)) / S
        if ok:
            keep.update({int(i): d[int(i)] for i in r})
    return {x0 + i: y for i, y in keep.items()}


class _Cols:
    """초록 세기 그림을 열마다 읽기 좋게 눕혀 두고, 열마다 봉우리 자리를 한 번만 찾는다 (분석 시간 줄이기, 값은 같음)."""
    MINV, REL = 50, 0.6

    def __init__(self, G):
        self.shape = G.shape
        self.t = cv2.transpose(G)
        self.tops = {}

    def col_tops(self, x):
        v = self.tops.get(x)
        if v is None:
            c = self.t[x]
            near = np.flatnonzero(c[1:-1] > self.MINV) + 1   # 밝은 칸은 몇 안 된다
            m = c[near]
            v = self.tops[x] = near[(m >= c[near - 1]) & (m > c[near + 1])].tolist()
        return v


_IDX = np.arange(20000)


def _col_peaks(G, x, y0, y1):
    """열 x 에서 선 후보들의 가운데 위치(mm)와 세기."""
    tops = G.col_tops(x)
    if not tops or y1 - y0 < 3:
        return []
    col = G.t[x, y0:y1]
    n = len(col)
    pk = []
    for i in tops:
        i -= y0
        if not 1 <= i <= n - 2:   # 자른 구간의 맨 끝 칸은 봉우리로 보지 않는다
            continue
        m = col[i]
        low = G.REL * m
        a = b = i
        while a > 0 and col[a - 1] >= low:
            a -= 1
        while b < n - 1 and col[b + 1] >= low:
            b += 1
        w = col[a:b + 1] - low * 0.9
        pk.append((float((y0 + np.add.reduce(_IDX[a:b + 1] * w) / np.add.reduce(w)) / S), float(m)))
    pk.sort()
    out = []
    for p in pk:
        if out and p[0] - out[-1][0] < 0.6:
            if p[1] > out[-1][1]:
                out[-1] = p
        else:
            out.append(p)
    return out


def _track(G, xs, seed, h, maxstep=0.25, maxgap=25, cache=None, jump=None):
    """한 줄을 열을 따라 이어 간다. {열: 위치(mm)}
    jump: {열: 위치} 이 줄에서 이미 아는 점들. 주면, 판이 번쩍여 선이 묻힌 자리(JUMP_MM 까지)를 지금까지 온 직선을 따라
    건너가 그 직선 위에 선이 다시 보일 때만 잇는다."""
    res, cur, gap, at = {}, seed, 0, None
    for x in xs:
        if gap > maxgap:   # 건너가는 중: 직선 위에 빛이 JUMP_RUN 칸 이어질 때만 받아들인다
            if at is None:
                known = {**jump, **res} if jump is not None else {}
                ks = np.array(sorted(known, key=lambda q: abs(q - x))[:250], float)
                f = _robust_line(ks / S, np.array([known[int(q)] for q in ks])) if len(ks) >= 100 else None
                if f is None:
                    break
                at, run = f, {}
            if gap > JUMP_MM * S:
                break
            y = at[0] * x / S + at[1]
            near = [p[0] for p in _col_peaks(G, x, 0, h) if abs(p[0] - y) < JUMP_TOL]
            run = {**run, x: min(near, key=lambda q: abs(q - y))} if near else {}
            gap += 1
            if len(run) >= JUMP_RUN:
                res.update(run)
                cur, gap, at = run[x], 0, None
            continue
        pk = cache[x] if cache is not None and x in cache else _col_peaks(G, x, 0, h)
        if cache is not None:
            cache[x] = pk
        if pk:
            d = [abs(p[0] - cur) for p in pk]
            i = d.index(min(d))
            if d[i] <= maxstep * (1 + gap / 5):
                cur = pk[i][0]
                res[x] = cur
                gap = 0
                continue
        gap += 1
        if gap > maxgap and jump is None:
            break
    return res


def _robust_line(x, y, it=5, c=0.3):
    m = np.isfinite(y)
    x, y = x[m], y[m]
    if len(x) < 10:
        return None
    w = np.ones_like(x)
    p = None
    A0 = np.vstack([x, np.ones_like(x)]).T
    for _ in range(it):
        A = A0 * w[:, None]
        p = np.linalg.lstsq(A, y * w, rcond=None)[0]
        r = y - (p[0] * x + p[1])
        s = max(np.median(np.abs(r)) * 1.5, 0.05)
        w = 1 / np.maximum(1, np.abs(r) / (c + s))
    return p


def _fit(track, x0, x1, skip=None):
    xs = np.array([k for k in track if x0 * S <= k <= x1 * S and not (skip and skip[0] * S <= k <= skip[1] * S)], float)
    if len(xs) < 30:
        return None
    ys = np.array([track[int(k)] for k in xs])
    return _robust_line(xs / S, ys)


def _mid15(a, ii):
    """ii 자리마다 둘레 15칸의 가운뎃값 (빈 칸은 빼고, 8칸보다 적게 남으면 nan)."""
    if ii[0] < 7 or ii[-1] + 8 > len(a):
        return [np.nanmedian(a[i - 7:i + 8]) if np.isfinite(a[i - 7:i + 8]).sum() >= 8 else np.nan for i in ii]
    v = np.sort(np.lib.stride_tricks.sliding_window_view(a, 15)[ii - 7], axis=1)   # 빈 칸(nan)은 뒤로 간다
    n = np.isfinite(v).sum(1)
    r = np.arange(len(ii))
    lo, hi = v[r, np.maximum(n - 1, 0) // 2], v[r, np.minimum(n // 2, 14)]
    return np.where(n < 8, np.nan, np.where(n % 2 == 1, lo, (lo + hi) / 2))


def _frame(img, H, geom, k):
    """원본 사진 → 비드 좌표 그림. 반환 (그림, 비드 좌표(mm)로 바꾸는 함수)."""
    c = np.asarray(geom["origin"], float)
    u = np.asarray(geom["u"], float)
    n = np.asarray(geom["n"], float)
    xmin = float(geom["xmin"])
    length = float(geom["length"])
    A = np.array([
        [n[0] / S, u[0] / S, c[0] + (xmin - PAD) * u[0] - OW * n[0]],
        [n[1] / S, u[1] / S, c[1] + (xmin - PAD) * u[1] - OW * n[1]],
        [0, 0, 1]])
    K = np.diag([k, k, 1.0])
    M = np.linalg.inv(H) @ K @ A  # 비드 좌표 그림 px → 원본 px
    w, h = int(2 * OW * S), int((length + 2 * PAD) * S)
    fr = cv2.warpPerspective(img, M, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)

    def to_frame_mm(p_mm):  # 보정 평면 mm → (X mm, Y mm) 그림 좌표
        p = np.asarray(p_mm, float) - c
        return np.stack([p @ n + OW, p @ u - xmin + PAD], -1)
    return fr, to_frame_mm


def has_laser(img):
    """사진에 녹색 레이저 선이 있는지 (밝게 포화된 초록 픽셀이 가로·세로로 길게 이어져 있으면)."""
    small = cv2.resize(img, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    b, g, r = [small[..., i].astype(np.int16) for i in range(3)]
    m = ((g > 190) & (g - r > 50)).astype(np.uint8)
    if m.sum() < 150:
        return False
    n, _, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    longest = max([max(s[2], s[3]) for s in stats[1:]] or [0])
    return bool(longest >= 0.15 * max(small.shape[:2]))


def measure(img, H, k, geom, bead_mm, marker_mm, block_mm, params=None, laser=None, seen_lines=None):
    """레이저 높이 측정. 반환 dict (status: ok / no_laser / no_block / unclear).
    laser: 레이저가 있는지 이미 봤으면 그 답 (같은 사진을 두 번 보지 않게).
    seen_lines: 빈 목록을 주면 찾은 줄(높이를 못 낸 줄도)을 비드 좌표 그대로 담아 준다 (engine/laser_edge.py)."""
    p = {"trim_mm": 10.0, "min_cover": 0.6, "block_len": (17.0, 36.0)}
    p.update(params or {})
    out = {"block_mm": round(float(block_mm), 2)}
    if not (has_laser(img) if laser is None else laser):
        return {**out, "status": "no_laser"}
    fr, to_f = _frame(img, H, geom, k)
    faint = cv2.transpose(_faint(fr))
    G = _greenness(fr)
    del fr
    args = (faint, to_f, geom, bead_mm, marker_mm, block_mm, p, dict(out), seen_lines)
    res, got, seen = _measure(_Cols(G), *args)
    ok = res["status"] == "ok"
    if ok and got >= seen:
        return _finish(res)
    # 조명이 밝거나 레이저가 약하거나 판이 번쩍여 못 잡은 줄·쇳조각이 있는 사진: 흐린 선까지 넣은 그림으로 다시 잰다
    G = _Cols(np.maximum(G, faint.T.astype(np.float32) * DIM_GAIN))
    if ok and got >= DIM_SHARE * seen:
        # 보통 그림에서 잰 줄은 그대로 두고, 빠진 줄만 같은 쇳조각 값으로 보탠다
        res2, _, _ = _measure(G, *args, dim=True, k=res["k"])
        have = [r["pos_mm"] for r in res["lines"]]
        if res2["status"] == "ok":
            res["lines"] += [r for r in res2["lines"] if all(abs(r["pos_mm"] - q) > ADD_MM for q in have)]
        return _finish(res)
    res2, got2, _ = _measure(G, *args, dim=True)
    # 흐린 그림에서 찾은 쇳조각은 보통 그림에서도 찾은 것과 맞거나, 있을 수 있는 밀림일 때만 믿는다 (틀린 높이보다 다시 찍기가 낫다)
    k1, k2 = res.get("k"), res2.get("k")
    if got2 < max(got, 1) or res2["status"] != "ok" or \
            not (max(k1, k2) / min(k1, k2) <= K_AGREE if k1 else DIM_K[0] <= k2 <= DIM_K[1]):
        return _finish(res)
    return _finish(res2)


def _count(F, x):
    """열 x 둘레에서 위아래로 나란한 레이저 선이 몇 줄 보이는지 (흐린 선 그림에서)."""
    v = np.median(F[max(0, x - 15):x + 16], axis=0)
    v = v >= max(BR_MIN, BR_REL * float(v.max()))
    return int((v[1:] & ~v[:-1]).sum())


def _measure(G, faint, to_f, geom, bead_mm, marker_mm, block_mm, p, out, seen_lines=None, dim=False, k=None):
    """선 그림 G 로 재기. 반환 (결과, 비드를 가로질러 잡힌 줄 수, 비드 양옆에 보이는 줄 수).
    dim: 흐린 선 그림 (판이 번쩍인 자리를 건너 잇는다). k: 이미 찾은 쇳조각 값 (있으면 쇳조각을 다시 찾지 않는다)."""
    out = dict(out)
    h, w = G.shape
    length = float(geom["length"])

    # 비드 가장자리 (그림 각 행의 왼쪽·오른쪽 끝)
    poly = np.round(to_f(bead_mm) * S).astype(np.int32)
    mask = np.zeros((h, w), np.uint8)
    cv2.fillPoly(mask, [poly], 1)

    def edges_at(y_mm):
        r = np.flatnonzero(mask[min(h - 1, max(0, int(round(y_mm * S))))])
        return (r[0] / S, r[-1] / S) if len(r) else None
    ys_b = np.linspace(PAD + 10, PAD + length - 10, 15)
    es = [edges_at(y) for y in ys_b]
    es = [e for e in es if e]
    if not es:
        return {**out, "status": "unclear"}, 0, 0
    xLm = float(np.median([e[0] for e in es]))
    xRm = float(np.median([e[1] for e in es]))
    # 마커 자리는 빼고 본다 (흰 종이·금속판 가장자리가 선처럼 보일 수 있음)
    mk = to_f(marker_mm)
    mk_box = (mk[:, 0].min() - 3, mk[:, 0].max() + 3, mk[:, 1].min() - 3, mk[:, 1].max() + 3)

    def in_marker(xmm, ymm):
        return mk_box[0] <= xmm <= mk_box[1] and mk_box[2] <= ymm <= mk_box[3]

    cache = {}

    def side_tracks(sgn, x_toe):
        """비드 한쪽 판 위의 줄들. sgn: 비드에서 멀어지는 방향."""
        res = []
        last = int(np.clip((x_toe + sgn * 100) * S, 0, w))
        toe = int((x_toe + sgn * 0.5) * S)
        for off in SEEDS if dim else SEEDS[:1]:
            seed = int((x_toe + sgn * off) * S)
            if not 0 <= seed < w:
                continue
            for pk in _col_peaks(G, seed, 0, h):
                if pk[1] < 50 or in_marker(seed / S, pk[0]):
                    continue
                if any(abs(t.get(seed, -99) - pk[0]) < 0.8 for t in res):   # 다른 자리에서 이미 찾은 줄
                    continue
                t = {}
                for rng in (range(seed, last, sgn), range(seed, toe, -sgn)):
                    t.update(_track(G, rng, pk[0], h, cache=cache, jump=t if dim else None))
                # 바깥 자리에서 찾은 줄은 쇳조각 위 선일 수 있어, 쇳조각보다 길 때만 판 위 줄로 본다
                if len(t) > (60 if off == SEEDS[0] else (p["block_len"][1] + 4) * S):
                    res.append(t)
        return res

    R_tr, L_tr = side_tracks(1, xRm), side_tracks(-1, xLm)
    seen = min(max(_count(faint, int((xRm + o) * S)) for o in SEEDS), max(_count(faint, int((xLm - o) * S)) for o in SEEDS))
    if not R_tr and not L_tr:
        return {**out, "status": "unclear"}, 0, seen

    # 기준 쇳조각: 어느 줄에도 속하지 않는, 길이 15~36mm 의 평평한 선 조각 (양쪽 판 모두 찾음)
    tracks = L_tr + R_tr
    pts = []
    for xx in [] if k else [*range(max(0, int((xLm - 100) * S)), int((xLm - 6) * S), 2),
                            *range(int((xRm + 6) * S), min(w, int((xRm + 100) * S)), 2)]:
        on = [t[xx] for t in tracks if xx in t]
        for pk in cache.get(xx) or _col_peaks(G, xx, 0, h):
            if pk[1] < 50 or in_marker(xx / S, pk[0]):
                continue
            if all(abs(y - pk[0]) > 0.8 for y in on):
                pts.append((xx / S, pk[0]))
    segs = []
    if pts:
        # 열 순서로 이어 붙여 선 조각 만들기 (세로 0.5mm 안, 가로 2mm 안이면 같은 조각)
        P = np.array(sorted(pts))
        open_, done = [], []
        for xm, ym in P:
            best = None
            for sg in open_:
                if 0 < xm - sg[-1][0] <= 2.0 and abs(ym - sg[-1][1]) < 0.5 and (best is None or abs(ym - sg[-1][1]) < abs(ym - best[-1][1])):
                    best = sg
            if best is None:
                open_.append([(xm, ym)])
            else:
                best.append((xm, ym))
            still = []
            for sg in open_:
                (still if xm - sg[-1][0] <= 2.0 else done).append(sg)
            open_ = still
        for sg in done + open_:
            a = np.array(sg)
            L = a[-1, 0] - a[0, 0]
            if p["block_len"][0] <= L <= p["block_len"][1] and len(a) >= 25:
                segs.append((float(a[0, 0]), float(a[-1, 0]), float(np.median(a[:, 1]))))

    def step(sg, fits):
        """쇳조각이 판 위 직선(fits 가운데 하나)에 걸려 있는지: 조각 양 끝 바로 바깥에 판 위 선이 있고, 양쪽이 같은 높이로
        '계단'처럼 떨어져야 한다. 휜 판은 토우 옆 짧은 직선이 멀리서 어긋나므로 멀리까지 맞춘 직선으로도 본다."""
        a, b, yb = sg
        ends = []
        for x0, x1 in ((a - 12, a - 1.5), (b + 1.5, b + 12)):
            ends.append([(xx / S, q[0]) for xx in range(int(x0 * S), int(x1 * S), 3) if 0 <= xx < w
                         for q in _col_peaks(G, xx, 0, h)
                         if q[1] >= 50 and min(abs(q[0] - (f[0] * xx / S + f[1])) for f in fits) < 2.0])
        if min(len(e) for e in ends) < 5:
            return None
        E = np.array(ends[0] + ends[1])
        pe = _robust_line(E[:, 0], E[:, 1])
        if pe is None:
            return None
        d = pe[0] * (a + b) / 2 + pe[1] - yb
        if not 2.5 < abs(d) < 14:
            return None
        # 쇳조각 위로 올라간 줄은 그 자리의 판 위 선이 끊겨 있다. 판 위 선이 그대로 이어져 있으면 이 줄에 걸린
        # 쇳조각이 아니라 옆줄의 끊긴 선이나 번진 빛이다 (2026-12-24: 이걸 쇳조각으로 착각해 k 가 두 배, 높이가 절반)
        under = [any(q[1] >= 50 and abs(q[0] - (pe[0] * xx / S + pe[1])) < 1.0 for q in _col_peaks(G, xx, 0, h))
                 for xx in range(int((a + 1) * S), int((b - 1) * S), 3)]
        return None if np.mean(under) > 0.3 else (float(d), sg)

    # 왼쪽·오른쪽 줄을 짝짓기 → 줄마다 높이
    lines, used, ks = [], set(), []
    for tr in R_tr:
        pr0 = _fit(tr, xRm + 1, xRm + 25)
        if pr0 is None:
            continue
        e = edges_at(pr0[0] * xRm + pr0[1])
        if not e:
            continue
        xL, xR = e
        best = None
        pr = _fit(tr, xR + 1.5, xR + 25)
        if pr is None or _fit(tr, xR + 1.5, xR + NEAR_MM) is None:   # 토우 가까이에 판 위 빛이 없으면 어림하지 않는다
            continue
        yR = pr[0] * xR + pr[1]
        for j, tl in enumerate(L_tr):
            if j in used:
                continue
            pl = _fit(tl, xL - 25, xL - 1.5, skip=None)
            if pl is None or _fit(tl, xL - NEAR_MM, xL - 1.5) is None:
                continue
            yL = pl[0] * xL + pl[1]
            if abs(yL - yR) < 4 and (best is None or abs(yL - yR) < best[0]):
                best = (abs(yL - yR), j, pl, pr, yL, yR)
        if best is None:
            continue
        _, j, pl, pr, yL, yR = best
        used.add(j)
        tl = L_tr[j]
        ys = np.full(w, np.nan)
        for d in (tr, tl):
            for kx, v in d.items():
                ys[kx] = v
        # 비드 위: 왼쪽 토우에서 시작해 이어지는 선만
        cur, gap = yL, 0
        for xx in range(int(xL * S), int(xR * S) + 1):
            base = yL + (yR - yL) * (xx / S - xL) / max(xR - xL, 1e-6)
            pk = [q for q in _col_peaks(G, xx, max(0, int((base - 12) * S)), min(h, int((base + 12) * S))) if q[1] > 30]
            ys[xx] = np.nan
            if pk:
                dd = [abs(q[0] - cur) for q in pk]
                i = dd.index(min(dd))
                # 끊긴 만큼 더 멀리까지 보되, 비드 면이 오를 수 있는 만큼까지만 (옆 레이저 선으로 건너뛰지 않게)
                if dd[i] < min(0.5 * (1 + gap / 3), 0.8 + TR_SLOPE * gap / S):
                    ys[xx] = pk[i][0]
                    cur = pk[i][0]
                    gap = 0
                    continue
            gap += 1
        x = np.arange(w) / S
        inb = (x >= xL) & (x <= xR)
        dimmer = {}
        if not np.isfinite(ys[inb]).all():   # 끊긴 자리만 흐린 빛으로 이어 본다 (다 찾은 줄은 그대로)
            ia, ib = int(xL * S), int(xR * S)
            have = {i: ys[i] for i in range(ia, ib + 1) if np.isfinite(ys[i])}
            ref = [float(np.max(faint[i, max(0, j - 3):j + 4])) for i in [*range(ia - 60, ia - 15, 3), *range(ib + 15, ib + 60, 3)]
                   if 0 <= i < w and np.isfinite(ys[i]) for j in [int(round(ys[i] * S))] if 0 <= j < h]
            dimmer = _bridge(faint, ia, yL, ib, yR, have, 0.0)   # 선으로 치기에는 너무 흐린 빛까지 넣어 본 것
            ys[ia:ib + 1] = np.nan
            for i, v in _bridge(faint, ia, yL, ib, yR, have, float(np.median(ref)) if ref else 0.0).items():
                ys[i] = v
        cover = float(np.isfinite(ys[inb]).mean()) if inb.any() else 0.0
        base = yL + (yR - yL) * (x - xL) / max(xR - xL, 1e-6)
        line = {"y": float((yL + yR) / 2), "xL": xL, "xR": xR, "cover": cover, "pl": pl, "pr": pr, "ys": ys,
                "base": base, "inb": inb, "dimmer": dimmer,
                # 각변형용: 판 기울기를 토우에서 더 멀리(5~60mm, 예시)까지 보고 맞춘 직선 (짧은 구간은 흔들림이 큼)
                "plw": _fit(tl, xL - WARP_FAR, xL - WARP_NEAR), "prw": _fit(tr, xR + WARP_NEAR, xR + WARP_FAR)}
        fL, fR = [f for f in (pl, line["plw"]) if f is not None], [f for f in (pr, line["prw"]) if f is not None]
        line["cand_segs"] = [c for sg in segs for c in [step(sg, fL if sg[1] < xL else fR)]
                             if c and (xL - 100 < sg[1] < xL or xR < sg[0] < xR + 100)]
        lines.append(line)

    if not lines:
        return {**out, "status": "unclear"}, 0, seen
    # 같은 줄을 두 번 찾은 경우 하나만 (덮인 비율이 높은 쪽)
    lines.sort(key=lambda L: -L["cover"])
    uniq = []
    for L in lines:
        same = [U for U in uniq if abs(L["y"] - U["y"]) <= 3]
        if same:
            same[0].setdefault("cand_segs", []).extend(L.get("cand_segs", []))
        else:
            uniq.append(L)
    lines = sorted(uniq, key=lambda L: L["y"])
    if seen_lines is not None:
        seen_lines += [L for L in lines if all(abs(L["y"] - q["y"]) > ADD_MM for q in seen_lines)]
    got = sum(L["cover"] >= p["min_cover"] for L in lines)
    # 판 위 선과 같은 높이의 조각은 쇳조각이 아니라 끊긴 판 위 선이거나 선 옆에 번진 빛.
    # 용접으로 휜 판은 토우 옆 짧은 직선(pl·pr)을 멀리 이으면 어긋난다 → 그 자리를 실제로 지나는 선,
    # 멀리까지 맞춘 직선(plw·prw), 바로 위·아래 줄이 토우에서 그 자리까지 움직인 만큼(판이 휜 모양)으로도 본다
    # (2026-12-24: 이런 조각을 쇳조각으로 착각해 k 가 두 배, 높이가 절반으로 나온 사진)
    def plate_piece(a, b, yb):
        i0, i1, xc = int(a * S), int(b * S) + 1, (a + b) / 2
        same = [y for y in (np.array([t[x] for x in range(i0, i1) if x in t]) for t in tracks) if len(y) >= 0.5 * (i1 - i0)]
        levels = sorted(float(np.median(y)) for y in same)
        # 줄 간격의 두 배쯤 빈 자리 한가운데 = 통째로 빠진 줄이 있어야 할 곳
        gaps = np.diff(levels)
        if len(gaps) >= 3:
            levels += [levels[i] + g / 2 for i, g in enumerate(gaps) if 1.6 < g / np.median(gaps) < 2.5]
        near, far, tx = ("pl", "plw", "xL") if b < lines[0]["xL"] else ("pr", "prw", "xR")
        toe = [float(L[near][0] * L[tx] + L[near][1]) for L in lines]
        moved = {}
        for i, L in enumerate(lines):
            v = L["ys"][i0:i1]
            if np.isfinite(v).mean() >= 0.5:
                moved[i] = float(np.nanmedian(v)) - toe[i]
        for i, L in enumerate(lines):
            levels += [float(f[0] * xc + f[1]) for f in (L[near], L[far]) if f is not None]
            up, down = [j for j in moved if j < i], [j for j in moved if j > i]
            levels += [toe[i] + moved[j] for j in up[-1:] + down[:1]]
        return any(abs(y - yb) < 1.5 for y in levels)
    bad = {(a, b, yb) for a, b, yb in segs if plate_piece(a, b, yb)}
    for L in lines:
        L["cands"] = [d for d, sg in L.get("cand_segs", []) if sg not in bad]
    # 레이저가 어느 쪽에서 오는지: 비드는 늘 판보다 높으니 비드 위 선이 밀린 방향 = 높은 쪽
    bulk = []
    for L in lines:
        ii = np.flatnonzero(L["inb"])
        mid = ii[len(ii) // 5: len(ii) - len(ii) // 5] if len(ii) >= 5 else ii
        v = (L["base"] - L["ys"])[mid]
        if np.isfinite(v).sum() >= 5:
            bulk.append(float(np.nanmedian(v)))
    if not bulk:
        return {**out, "status": "unclear"}, got, seen
    sign = 1.0 if np.median(bulk) >= 0 else -1.0
    # 쇳조각: 비드와 같은 방향으로 밀린 조각만. 한 줄에 여러 개면 가장 많이 밀린(두꺼운) 것
    for L in lines:
        good = [d for d in L.get("cands", []) if np.sign(d) == sign]
        if good:
            ks.append(max(abs(d) for d in good) / float(block_mm))
    if not ks and k is None:
        # 쇳조각에 걸린 줄이 비드 반대쪽에서는 번쩍임에 묻혀 짝을 못 찾은 사진 (2026-12-27): 쇳조각 쪽 선만으로도
        # k 는 나온다. 짝지은 줄에서 하나도 못 찾았을 때만, 있을 수 있는 밀림일 때만 쓴다
        for right, trs in ((False, L_tr), (True, R_tr)):
            for t in trs:
                fits = [f for f in ((_fit(t, xRm + 1.5, xRm + 25), _fit(t, xRm + WARP_NEAR, xRm + WARP_FAR)) if right else
                                    (_fit(t, xLm - 25, xLm - 1.5), _fit(t, xLm - WARP_FAR, xLm - WARP_NEAR))) if f is not None]
                good = [c[0] for sg in segs if fits and sg not in bad and (sg[0] > xRm if right else sg[1] < xLm)
                        for c in [step(sg, fits)] if c and np.sign(c[0]) == sign]
                if good:
                    ks.append(max(abs(d) for d in good) / float(block_mm))
        ks = [q for q in ks if DIM_K[0] <= q <= DIM_K[1]]
    kk = k or _agree_k(ks)
    if kk is None:
        return {**out, "status": "no_block"}, got, seen
    out["k"] = round(kk, 3)

    res_lines = []
    st = np.asarray(geom["stations"])
    x = np.arange(w) / S
    za, zb = geom.get("zone") or (0.0, length)   # 판 끝에서 재는 사진은 보조판 위 줄도 뺀다
    za, zb = max(p["trim_mm"], za), min(length - p["trim_mm"], zb)
    for L in lines:
        pos = L["y"] - PAD
        if not (za <= pos <= zb) or L["cover"] < p["min_cover"]:
            continue
        ys, inb, base = L["ys"], L["inb"], L["base"]
        dev = np.where(inb, sign * (base - ys), np.nan)
        zf = sign * (base - ys) / kk  # 비드 밖 판 위까지 (토우 턱: 바로 바깥 판과 바로 안쪽 비드의 높이 차)
        ii = np.flatnonzero(inb)
        med = _mid15(dev, ii)
        if not np.isfinite(med).any():
            continue
        crest = float(np.nanmax(med))
        if _hidden(x[ii], med, kk) > crest + HIDE_MM * kk:   # 끊긴 자리에 꼭대기가 숨어 있을 수 있으면 낮게 재지 않고 뺀다
            continue
        if L["dimmer"]:   # 꼭대기 자리에 선으로 치기에는 흐린 빛이 더 높게 이어져 있으면 어느 쪽인지 몰라 뺀다
            alt = np.full(w, np.nan)
            for i, v in L["dimmer"].items():
                alt[i] = sign * (base[i] - v)
            alt = _mid15(alt, ii)
            if np.isfinite(alt).any() and float(np.nanmax(alt)) > crest + HIDE_MM * kk:
                continue
        sides = []
        for pf in (L["pl"], L["pr"]):
            d1 = np.where(inb, sign * ((pf[0] * x + pf[1]) - ys), np.nan)
            sides.append(float(np.nanmax(_mid15(d1, ii))))
        width = float(st[np.argmin(np.abs(st[:, 0] - pos)), 1]) if len(st) else float(L["xR"] - L["xL"])
        # 부재 단차: 왼쪽 판 면과 오른쪽 판 면을 비드 가운데까지 이어 높이 차 (+ = 왼쪽 판이 높음, 2026-12-20 2단계)
        xc = (L["xL"] + L["xR"]) / 2
        mis = sign * ((L["pr"][0] * xc + L["pr"][1]) - (L["pl"][0] * xc + L["pl"][1])) / kk
        res_lines.append({"pos_mm": round(pos, 1), "h_mm": round(crest / kk, 2),
                          "gauge_mm": round(float(np.mean(sides)) / kk, 2), "width_mm": round(width, 2),
                          "misalign_mm": round(float(mis), 2),
                          # 토우: 비드 양쪽 끝에서 비드 면이 판에서 솟는 각도·턱 (오버랩 작업과 같은 계산)
                          "toe": {"left": _toe(x, dev / kk, L["xL"], 1, zf), "right": _toe(x, dev / kk, L["xR"], -1, zf)},
                          "xl_mm": round(float(L["xL"] - OW), 2), "xr_mm": round(float(L["xR"] - OW), 2)})
        # 판 기울기 (바깥쪽으로 올라가면 +): 높이 기울기 = 선 기울기 × sign / k
        wide = L.get("plw") is not None and L.get("prw") is not None
        res_lines[-1]["_warp"] = [float(np.degrees(np.arctan(q * sign * f[0] / kk)))
                                  for q, f in ((1, L["pl"]), (-1, L["pr"]), *(((1, L["plw"]), (-1, L["prw"])) if wide else ()))]
    if not res_lines:
        return {**out, "status": "unclear"}, got, seen
    return {**out, "status": "ok", "lines": res_lines}, got, seen


def _finish(out):
    """잰 줄들을 모아 평균·판 모양 요약까지 채운다."""
    if out["status"] != "ok":
        return out
    lines = sorted(out["lines"], key=lambda r: r["pos_mm"])
    warp = [r.pop("_warp") for r in lines]
    wide = [q[2:] for q in warp if len(q) == 4]
    hs = np.array([r["h_mm"] for r in lines])
    side = lambda v, i: [q[i] for q in v]
    out.update({
        "lines": lines,
        "mean_mm": round(float(hs.mean()), 2), "max_mm": round(float(hs.max()), 2), "min_mm": round(float(hs.min()), 2),
        "gauge_mean_mm": round(float(np.mean([r["gauge_mm"] for r in lines])), 2),
        "warp_deg": {"left": round(float(np.median(side(warp, 0))), 1), "right": round(float(np.median(side(warp, 1))), 1)},
        "shape": _shape(lines, side(wide or warp, 0), side(wide or warp, 1), bool(wide)),
        # 점수 계산용 요약 (목록 화면에서도 꺼내 쓰기 좋게 작게): [높이, 그 자리 폭] 목록
        "summary": {"hw": [[r["h_mm"], r["width_mm"]] for r in lines]},
    })
    return out


K_AGREE = 1.25   # 쇳조각 후보끼리 k 가 이 비율 안이면 같은 쇳조각으로 본다 (예시)


def _hidden(x, dev, k):
    """끊긴 자리(HIDE_GAP 넘게) 안에 있을 수 있는 가장 큰 높이. 양쪽 끝에서 1.5mm 의 기울기를 안쪽으로 이어 만나는 자리로 본다.
    토우 쪽이 끊겼으면 토우를 0 으로 본다."""
    X, D = np.r_[x[0], x, x[-1]], np.r_[0.0, dev, 0.0]
    ok = np.flatnonzero(np.isfinite(D))
    best = -1e9
    for a, b in zip(ok[:-1], ok[1:]):
        g = X[b] - X[a]
        if g <= HIDE_GAP:
            continue
        def slope(q, d):   # 끊긴 자리 안쪽으로 갈 때 높아지는 기울기 (0 아래는 0)
            m = np.isfinite(D) & (np.abs(X - X[q]) <= 1.5) & ((X - X[q]) * d <= 0)
            return max(0.0, min(HIDE_SLOPE * k, float(np.polyfit((X[m] - X[q]) * d, D[m], 1)[0]))) if m.sum() >= 5 else HIDE_SLOPE * k * 0.5
        s1, s2 = slope(a, 1), slope(b, -1)
        t = np.clip((D[b] + s2 * g - D[a]) / max(s1 + s2, 1e-6), 0, g)
        best = max(best, float(min(D[a] + s1 * t, D[b] + s2 * (g - t))))
    return best


def _agree_k(ks):
    """줄마다 구한 k 중 서로 맞는 것끼리 묶어 가장 많은 쪽의 가운데값. 한 사진의 k 는 하나뿐이라 크게 다르면
    한쪽은 쇳조각이 아니다. 어느 쪽이 맞는지 가릴 수 없으면(같은 수) None → 틀린 높이 대신 다시 찍기 안내."""
    ks = sorted(ks)
    groups = [[k for k in ks if lo <= k <= lo * K_AGREE] for lo in ks]
    if not groups:
        return None
    n = max(len(g) for g in groups)
    best = [g for g in groups if len(g) == n]
    if best[-1][0] > best[0][-1]:   # 같은 수의 서로 다른 묶음
        return None
    return float(np.median(best[0]))


TOE_WIN = 1.5    # 토우 각도를 보는 범위: 토우에서 비드 안쪽으로 (mm)
TOE_STEP = 0.4   # 턱 높이를 보는 범위: 토우에서 이만큼 안쪽까지 (mm)
PLATE_W_MM = 150.0
WARP_NEAR, WARP_FAR = 5.0, 60.0   # 각변형용 판 직선을 맞추는 범위: 토우 바깥 (mm, 예시)   # 각변형을 '판 끝이 들린 높이'로 바꿀 때 쓰는 판 폭 (예시)


def _toe(x, z, x0, d, zfull=None):
    """토우 한쪽: 비드 면이 판에서 얼마나 가파르게 솟는지.
    x: 열 위치(mm), z: 판 기준 높이(mm, 비드 밖은 nan), x0: 토우 위치, d: 비드 안쪽 방향(+1 왼쪽 토우, -1 오른쪽).
    반환 {deg: 솟는 각도(0=판과 나란, 90=수직), step_mm: 토우 바로 안쪽 높이(턱), n: 쓴 점 수} 또는 None."""
    t = (x - x0) * d
    m = (t >= 0) & (t <= TOE_WIN) & np.isfinite(z)
    if m.sum() < 6:
        return None
    tt, zz = t[m], z[m]
    near = tt <= TOE_STEP
    step = float(np.median(zz[near])) if near.sum() >= 2 else None
    if step is not None and zfull is not None:
        # AI 비드 윤곽이 실제 토우보다 안쪽이면 '토우'에서 이미 높이가 있다 → 바로 바깥 판 높이를 뺀다
        mo = (t >= -0.8) & (t <= -0.1) & np.isfinite(zfull)
        if mo.sum() >= 3:
            step -= float(np.median(zfull[mo]))
    p = _robust_line(tt, zz)
    if p is None:
        p = np.polyfit(tt, zz, 1)
    deg = float(np.degrees(np.arctan(max(float(p[0]), 0.0))))
    return {"deg": round(deg, 1), "step_mm": None if step is None else round(step, 2), "n": int(m.sum())}


def _shape(res_lines, warp_l, warp_r, wide=False):
    """2단계 형상 값 요약 (참고값, 2026-12-20 박사 "2단계 만들어"). 줄마다 값의 가운데값.
    - misalign_mm: 부재 단차 크기 (부호 없이), misalign_side: 높은 쪽 판
    - distortion_deg: 각변형 = 왼쪽 판 기울기 + 오른쪽 판 기울기 (V자로 들리면 +), lift_mm: 판 폭(예시) 끝이 들린 높이
    - toe_deg: 토우 각도 = 180° − 솟는 각도 (클수록 매끄럽게 이어짐). 왼쪽·오른쪽·가장 나쁜 곳"""
    out = {"lines": len(res_lines)}
    mis = [r["misalign_mm"] for r in res_lines if r.get("misalign_mm") is not None]
    if mis:
        m = float(np.median(mis))
        out.update({"misalign_mm": round(abs(m), 2), "misalign_side": "left" if m > 0 else "right",
                    "misalign_spread_mm": round(float(np.max(mis) - np.min(mis)), 2)})
    if warp_l and warp_r:
        dist = float(np.median(warp_l)) + float(np.median(warp_r))
        out.update({"distortion_deg": round(dist, 1), "distortion_wide": wide,
                    "plate_deg": {"left": round(float(np.median(warp_l)), 1), "right": round(float(np.median(warp_r)), 1)},
                    "lift_mm": round(float(PLATE_W_MM * np.tan(np.radians(abs(dist)))), 1), "plate_w_mm": PLATE_W_MM})
    toe = {}
    for side in ("left", "right"):
        ds = [r["toe"][side]["deg"] for r in res_lines if (r.get("toe") or {}).get(side)]
        if ds:
            toe[side] = round(180.0 - float(np.median(ds)), 1)
            toe[side + "_worst"] = round(180.0 - float(np.max(ds)), 1)
    if toe:
        toe["worst"] = min(v for k, v in toe.items() if k.endswith("_worst"))
        out["toe_deg"] = toe
    return out


def _sub(a, b):
    """a - b (0 아래는 0) — uint8 그대로 계산해서 큰 사진에서도 메모리를 적게 쓴다 (서버 512MB)."""
    return cv2.subtract(a, b)


def _line_dir(mask):
    """레이저 선이 가로(True)인지 세로(False)인지: 가로로 이어진 픽셀이 더 많으면 가로 선."""
    sm = cv2.resize(mask, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_NEAREST) > 0
    if not sm.any():
        return True
    return int((sm[:, 1:] & sm[:, :-1]).sum()) >= int((sm[1:] & sm[:-1]).sum())


def _over_bg(x, th, shape):
    """주변(약 60px 중앙값)보다 th 넘게 센 곳."""
    small = cv2.resize(x, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    bg = cv2.resize(cv2.medianBlur(small, 15), (shape[1], shape[0]), interpolation=cv2.INTER_LINEAR)
    return cv2.subtract(x, bg) > th


def laser_mask_wide(img):
    """레이저 선 전체 폭 (번짐 포함). 판이 원래 청록이어도 '주변보다 더 센 초록'으로 찾으므로 덜 헷갈린다.
    반환 (마스크 uint8, 가로 선인지)."""
    b, g, r = cv2.split(img)
    e = cv2.subtract(g, cv2.addWeighted(r, 0.5, b, 0.5, 0))    # 초록 넘침
    e2 = cv2.subtract(cv2.addWeighted(g, 0.5, b, 0.5, 0), r)   # 청록 넘침 (선 둘레 번짐)
    line = _over_bg(e, 18, img.shape)
    line |= _over_bg(e2, 22, img.shape)
    del e, e2
    line |= (g > 235) & (cv2.subtract(g, r) > 20)
    del b, g, r
    m = line.astype(np.uint8) * 255
    del line
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    hor = _line_dir(m)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((25, 3), np.uint8) if hor else np.ones((3, 25), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8, ltype=cv2.CV_16U)
    if n > 65000:  # 조각이 너무 많으면(거의 없음) 거르지 않음
        lab = (m > 0).astype(np.uint16); n = 2; st = np.array([[0, 0, 0, 0, 0], [0, 0, 999, 999, 0]])
    keep = np.zeros(n, np.uint8)
    keep[1:] = (np.maximum(st[1:, 2], st[1:, 3]) > 80) * 255   # 길쭉한 것만 (파란 글씨·녹 점 빼기)
    m = keep[lab]
    del lab
    # 선 굵기에 맞춰 넉넉히 (굵은 1줄 레이저는 번짐도 넓다)
    cols = (m[:, ::16] > 0) if hor else (m[::16, :] > 0).T
    runs = []
    for col in cols.T[:: max(1, cols.shape[1] // 60)]:
        idx = np.flatnonzero(np.diff(np.r_[0, col.astype(np.int8), 0]))
        runs += list(idx[1::2] - idx[::2])
    k = int(np.clip((np.median(runs) if runs else 10) * 0.6, 7, 41)) | 1
    return cv2.dilate(m, np.ones((k, k), np.uint8)), hor


def _mirror_fill(img, mask, horizontal):
    """선 자리를 위쪽 절반은 바로 위, 아래쪽 절반은 바로 아래를 거울처럼 비춰 가져와 부드럽게 섞음
    (세로 선이면 왼쪽·오른쪽) → 비드 물결 무늬가 끊기지 않고 이어진다. 256열 띠씩 계산."""
    a = img if horizontal else img.transpose(1, 0, 2)
    m = (mask > 0) if horizontal else (mask > 0).T
    a = np.ascontiguousarray(a)
    m = np.ascontiguousarray(m)
    h, w = a.shape[:2]
    out = a.copy()
    rows = np.arange(h, dtype=np.int32)[:, None]
    for x0 in range(0, w, 256):
        x1 = min(w, x0 + 256)
        mm = m[:, x0:x1]
        if not mm.any():
            continue
        ry, rx = np.nonzero(mm)   # 지울 칸만 계산한다 (나머지는 원래 그대로)
        up = np.maximum.accumulate(np.where(mm, -1, rows), axis=0)[ry, rx]              # 위쪽 가장 가까운 선 밖 줄
        dn = np.minimum.accumulate(np.where(mm, h, rows)[::-1], axis=0)[::-1][ry, rx]   # 아래쪽
        su = np.clip(2 * up - ry, 0, h - 1)
        sd = np.clip(2 * dn - ry, 0, h - 1)
        su = np.where(up < 0, sd, su)
        sd = np.where(dn >= h, su, sd)
        t = ((ry - up) / np.maximum(dn - up, 1)).astype(np.float32)
        t = np.where(up < 0, 1, np.where(dn >= h, 0, t)).astype(np.float32)
        t = (t * t * (3 - 2 * t))[:, None]
        g = a[:, x0:x1]
        vu, vd = g[su, rx].astype(np.float32), g[sd, rx].astype(np.float32)
        out[ry, x0 + rx] = np.clip(vu * (1 - t) + vd * t, 0, 255).astype(np.uint8)
    return out if horizontal else np.ascontiguousarray(out.transpose(1, 0, 2))


def _remove_glow(img, mask, reach=61):
    """선 둘레에 번진 초록·청록 빛: 주변보다 더 센 만큼만 G·B에서 뺀다 (선 근처 띠에서만, 400줄 띠씩). img 를 바로 고친다."""
    band = cv2.dilate(mask, np.ones((reach, reach), np.uint8))
    h, w = img.shape[:2]
    b, g, r = cv2.split(img)
    sm_band = cv2.resize(band, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_NEAREST) > 0
    wsum = cv2.blur((~sm_band).astype(np.float32), (41, 41)) + 1e-3

    def bg_of(x):  # 띠 밖에서 구한 '원래 있던' 넘침 정도 (부드러운 지도, 1/4 크기)
        sm = cv2.resize(x, (sm_band.shape[1], sm_band.shape[0]), interpolation=cv2.INTER_AREA).astype(np.float32)
        sm[sm_band] = 0
        return cv2.blur(sm, (41, 41)) / wsum
    eg = cv2.subtract(g, cv2.addWeighted(r, 0.5, b, 0.5, 0))
    eb = cv2.subtract(b, r)
    del b, g, r
    bgg, bgb = bg_of(eg), bg_of(eb)
    out = img
    sy = sm_band.shape[0] / h
    for y0 in range(0, h, 400):
        y1 = min(h, y0 + 400)
        bb = band[y0:y1] > 0
        if not bb.any():
            continue
        s0, s1 = int(y0 * sy), min(sm_band.shape[0], int(np.ceil(y1 * sy)) + 1)
        def up(x):
            big = cv2.resize(x[s0:s1], (w, int(round((s1 - s0) / sy))), interpolation=cv2.INTER_LINEAR)
            off = int(round(y0 - s0 / sy))
            big = big[off:off + (y1 - y0)]
            if big.shape[0] < y1 - y0:
                big = np.pad(big, ((0, y1 - y0 - big.shape[0]), (0, 0)), mode="edge")
            return big
        for ch, e, bgm in ((1, eg, bgg), (0, eb, bgb)):
            exc = np.clip(e[y0:y1].astype(np.float32) - up(bgm) - 4, 0, None)
            v = out[y0:y1, :, ch]
            out[y0:y1, :, ch] = np.where(bb, np.clip(v.astype(np.float32) - exc * 0.9, 0, 255).astype(np.uint8), v)
    return out


def remove_laser(img):
    """초록 레이저 선을 지운 사진 (비드 찾는 AI가 레이저 사진을 배운 적이 없어 비드를 놓칠 때 다시 물어보는 용도).
    ① 선 굵기에 맞춰 선 전체를 잡고 ② 위·아래 무늬를 거울처럼 비춰 이어 메우고 ③ 둘레에 번진 초록·청록 빛을 뺀다.
    사진 전체 색은 그대로 둔다. 높이 계산은 이 사진이 아니라 원래 사진으로 한다.
    (마커에는 쓰지 않는다: 칸 무늬가 섞인다 → fill_laser_gray)"""
    return remove_laser_dir(img)[0]


def remove_laser_dir(img):
    """remove_laser 와 같고, 레이저가 가로 선인지도 돌려준다: (사진, 가로 선인지, 지운 자리). 비드는 레이저 선과 직각이다."""
    m, hor = laser_mask_wide(img)
    if not m.any():
        return img.copy(), hor, m
    return _remove_glow(_mirror_fill(img, m, hor), m), hor, m


def laser_mask_narrow(img):
    """진한 초록 선만 좁게 (마커 위 레이저용). 번진 초록빛까지 넓게 잡으면 마커 칸 한 줄이 같이 지워진다."""
    b, g, r = cv2.split(img)
    return ((_sub(g, r) > 90) & (_sub(g, b) > 45)).astype(np.uint8) * 255


def fill_laser_gray(img, vertical=True):
    """레이저 선 자리를 바로 위·아래(vertical=True, 가로로 지나가는 선) 또는 왼쪽·오른쪽(False, 세로 선)
    가까운 쪽 밝기로 채운 흑백 사진 (마커 다시 찾기용). 마커 칸 경계가 흐려지지 않게 섞지 않고 가까운 값을 그대로 쓴다.
    선 가운데 하얗게 포화된 부분은 위·아래 초록 사이에 끼어 있으므로 선 방향과 수직으로 닫아서 함께 잡는다.
    메모리: 세로 띠(256열)씩 계산 (4000×3000 사진에서 수십 MB)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    m = laser_mask_narrow(img)
    if not vertical:
        gray, m = np.ascontiguousarray(gray.T), np.ascontiguousarray(m.T)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((31, 3), np.uint8))
    m = cv2.dilate(m, np.ones((5, 5), np.uint8)) > 0
    h, w = gray.shape
    out = gray.copy()
    rows = np.arange(h, dtype=np.int16)[:, None]
    for x0 in range(0, w, 256):
        x1 = min(w, x0 + 256)
        mm = m[:, x0:x1]
        if not mm.any():
            continue
        up = np.maximum.accumulate(np.where(~mm, rows, np.int16(-1)), axis=0)               # 위쪽 가장 가까운 선 밖 줄
        down = np.minimum.accumulate(np.where(~mm, rows, np.int16(h))[::-1], axis=0)[::-1]  # 아래쪽
        use_up = ((rows - up) <= (down - rows)) & (up >= 0) | (down >= h)
        src = np.clip(np.where(use_up, up, down), 0, h - 1)
        g = gray[:, x0:x1]
        filled = np.take_along_axis(g, src.astype(np.intp), axis=0)
        out[:, x0:x1] = np.where(mm, filled, g)
    return out if vertical else np.ascontiguousarray(out.T)


def marker_border_ok(gray, corners, off=0.02, min_diff=40):
    """레이저를 지우고 찾은 마커 꼭짓점이 진짜 바깥 테두리인지 확인 (지운 자리 때문에 안쪽으로 잘못 잡으면 크기가 틀린다).
    네 변마다 변 길이의 2% 바깥(흰 테두리)과 안쪽(검은 테두리) 밝기를 비교한다. 금속 마커판 흰 테두리 1.5mm = 변의 5%."""
    c = np.asarray(corners, np.float64)
    center = c.mean(0)
    h, w = gray.shape[:2]
    for i in range(4):
        a, b = c[i], c[(i + 1) % 4]
        d = b - a
        L = float(np.linalg.norm(d))
        if L < 10:
            return False
        n = np.array([d[1], -d[0]]) / L
        if np.dot((a + b) / 2 - center, n) < 0:
            n = -n  # 바깥쪽
        ts = np.linspace(0.15, 0.85, 15)[:, None]
        pts = a + ts * d
        out = np.round(pts + n * off * L).astype(int)
        inn = np.round(pts - n * off * L).astype(int)
        if (out < 0).any() or (out[:, 0] >= w).any() or (out[:, 1] >= h).any():
            return False
        vo = np.median(gray[out[:, 1], out[:, 0]])
        vi = np.median(gray[inn[:, 1], inn[:, 0]])
        if vo - vi < min_diff:
            return False
    return True


def refine_marker_corners(gray, corners, mask, reach=10):
    """마커 네 변을 다시 맞춤: 변마다 검은→흰 경계를 레이저가 없는 곳(mask 밖)에서만 찾아 직선으로 맞추고,
    이웃 변 직선끼리 만나는 점을 꼭짓점으로 한다 (레이저가 모서리를 덮어 꼭짓점이 틀어진 것 바로잡기/확인용).
    반환 (꼭짓점, 성공 여부)."""
    c = np.asarray(corners, np.float64)
    ctr = c.mean(0)
    g = cv2.GaussianBlur(gray, (3, 3), 0).astype(np.float32)
    h, w = g.shape
    offs = np.arange(-reach, reach + 1, 0.5)
    lines = []
    for i in range(4):
        a, b = c[i], c[(i + 1) % 4]
        d = b - a
        L = float(np.linalg.norm(d))
        if L < 20:
            return c, False
        u = d / L
        n = np.array([u[1], -u[0]])
        if np.dot((a + b) / 2 - ctr, n) < 0:
            n = -n  # 바깥쪽
        pts = []
        for t in np.linspace(0.08, 0.92, 60):
            p = a + t * d
            q = p[None] + offs[:, None] * n[None]
            qi = np.round(q).astype(int)
            if (qi < 0).any() or (qi[:, 0] >= w).any() or (qi[:, 1] >= h).any() or mask[qi[:, 1], qi[:, 0]].any():
                continue
            prof = cv2.remap(g, q[:, :1].astype(np.float32), q[:, 1:2].astype(np.float32), cv2.INTER_LINEAR)[:, 0]
            gr = np.diff(prof)
            k = int(np.argmax(gr))
            if gr[k] < 15 or k == 0 or k >= len(gr) - 1:
                continue
            y0, y1, y2 = gr[k - 1], gr[k], gr[k + 1]
            den = y0 - 2 * y1 + y2
            sub = 0.5 * (y0 - y2) / den if abs(den) > 1e-6 else 0.0
            pts.append(p + (offs[k] + 0.25 + sub * 0.5) * n)
        if len(pts) < 8:
            return c, False
        P = np.array(pts)
        for _ in range(3):  # 멀리 벗어난 점 빼고 다시 맞춤
            m0 = P.mean(0)
            nn = np.linalg.svd(P - m0)[2][1]
            r = (P - m0) @ nn
            keep = np.abs(r) < max(1.0, 2.5 * np.median(np.abs(r)))
            if keep.sum() < 8:
                break
            P = P[keep]
        m0 = P.mean(0)
        lines.append((m0, np.linalg.svd(P - m0)[2][0]))
    out = []
    for i in range(4):
        (p1, d1), (p2, d2) = lines[(i - 1) % 4], lines[i]
        try:
            s_ = np.linalg.solve(np.array([d1, -d2]).T, p2 - p1)
        except np.linalg.LinAlgError:
            return c, False
        out.append(p1 + s_[0] * d1)
    return np.array(out), True


def find_marker_under_laser(img, detect):
    """레이저 선이 마커를 덮었을 때 마커 다시 찾기. detect(gray) → 꼭짓점 (못 찾으면 예외).
    ① 선 방향을 알아내 선만 좁게 지운 흑백 사진에서 찾고 ② 테두리 확인(border)
    ③ 모서리가 선 밑이 아니면: 선 없는 테두리로 다시 맞춘 변과 2% 안으로 맞아야 그대로 쓴다
       모서리가 선 밑이면: 다시 맞춘 변끼리 만나는 점을 꼭짓점으로 (찾은 것과 4% 안일 때만).
    반환 (꼭짓점, 흑백 사진) 또는 None (→ 다시 찍기 안내). 합성 시험 54경우: 49 찾음, 모두 1% 안."""
    narrow = laser_mask_narrow(img)
    vertical = _line_dir(narrow)
    gray = fill_laser_gray(img, vertical)
    c = detect(gray)
    if not marker_border_ok(gray, c):
        return None
    side = float(np.mean([np.linalg.norm(c[(i + 1) % 4] - c[i]) for i in range(4)]))
    k = int(side * 0.08) | 1
    near_m = cv2.dilate(narrow, np.ones((k, k), np.uint8))
    h, w = gray.shape
    near = any(near_m[min(h - 1, max(0, int(round(p[1])))), min(w - 1, max(0, int(round(p[0]))))] for p in c)
    rc, ok = refine_marker_corners(gray, c, cv2.dilate(narrow, np.ones((7, 7), np.uint8)))
    if not ok:
        return None
    dev = float(np.abs(rc - c).max())
    if not near:
        return (c, gray) if dev < 0.02 * side else None
    return (rc, gray) if dev < 0.04 * side else None
