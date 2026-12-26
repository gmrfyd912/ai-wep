"""평판 맞대기 사진에서 판 끝 찾기 (2026-12-24 박사 "응, 시작해").

왜: 캘리퍼스로는 '판 끝에서 10mm' 자리를 잰다. 비드가 보조판(엔드탭)까지 이어지면 '비드 끝에서 10mm'는 보조판 위라서
실제로 검사하는 자리와 다르고, 보조판 위 비드의 폭·결함까지 점수에 들어간다.

방법: 비드 끝 둘레에서 비드 양옆 판(중심에서 12~72mm)을 원본 사진에서 조금씩 읽는다. 판 끝은 비드와 거의 직각인 긴 직선이고,
그 선을 사이에 두고 색·밝기가 바뀐다. 보조판은 비드 둘레 25~30mm 안에만 있어서 그 바깥에서는 진짜 판 끝만 보인다.
비드 양쪽에서 따로 찾은 선이 서로 맞을 때만 받아들이고, 아니면 None → 부르는 쪽은 지금까지처럼 비드 끝에서 10mm를 쓴다(짐작하지 않는다).

메모리·시간: 작은 조각 4개(각 약 7만 칸)만 읽는다. 사진 전체를 바꾸지 않는다.
숫자는 사진 30장(시편 11개)으로 정하고 다른 날 찍은 7장으로 확인한 예시 값이다. 시험: tests/plate_ends_check.py, tools/photo-test (outline).
"""
import cv2
import numpy as np

Q = 4                      # 읽는 촘촘함 (칸/mm)
OUT, IN = 14, 60           # 비드 끝에서 바깥으로·안쪽으로 볼 범위 (mm)
O0, O1, BIN = 12, 72, 3    # 비드 중심에서 옆으로 볼 범위, 한 칸 묶음 (mm)
ANGLES = np.arange(-7, 7.1, 1.0)   # 판 끝 선이 비드와 직각에서 벗어난 각도 (도)
THIN, WIDE, GAP = 1.0, 4.0, 0.5    # 선 바로 옆 1mm끼리, 0.5mm 떨어진 4mm끼리 색을 비교
CAP = 10.0                 # 한 묶음이 낼 수 있는 가장 큰 색 차이 (글씨·쇳조각 하나가 이기지 못하게)
FAR_BAND = (4.0, 14.0)     # 선에서 이만큼 떨어진 곳까지 색이 달라야 한다 (분필 선·글씨 거르기)
HOLD_CAP = 5.0             # 그 몫의 한도 (휴대폰 그림자 경계는 넓게는 크게 다르지만 선이 흐리다)
MIN_BINS = 10              # 읽을 수 있는 묶음이 이만큼(30mm)은 있어야 선으로 본다
MIN_SHARE = 0.6            # 그 가운데 색이 같은 쪽으로 바뀐 묶음의 비율
SIDE_DIFF, SIDE_ANGLE = 6.0, 5.0   # 비드 양쪽 선의 자리(mm)·각도(도) 차이가 이 안이어야 같은 판 끝
FAR = 50.0                 # 비드 끝에서 이보다 더 안쪽은 판 끝으로 보지 않는다 (mm)


def _patch(img, Hi, k, geom, line, side, end, marker_mm, laser):
    """비드 한쪽(side ±1)·한쪽 끝(end 0/1)의 묶음별 색 합과 읽은 칸 수. 첫 축 = 비드 끝에서 안쪽으로(+), 둘째 축 = 옆으로."""
    s = np.arange(-OUT, IN, 1.0 / Q)
    o = np.arange(O0, O1, 1.0 / Q)
    pos = s if end == 0 else geom["length"] - s
    off = np.polyval(line, pos)[:, None] + side * o[None]
    u, n = np.asarray(geom["u"], float), np.asarray(geom["n"], float)
    p = np.asarray(geom["origin"], float) + (pos + geom["xmin"])[:, None, None] * u + off[..., None] * n
    q = p * k
    d = q[..., 0] * Hi[2, 0] + q[..., 1] * Hi[2, 1] + Hi[2, 2]
    x = ((q[..., 0] * Hi[0, 0] + q[..., 1] * Hi[0, 1] + Hi[0, 2]) / d).astype(np.float32)
    y = ((q[..., 0] * Hi[1, 0] + q[..., 1] * Hi[1, 1] + Hi[1, 2]) / d).astype(np.float32)
    h, w = img.shape[:2]
    ok = (x >= 2) & (x < w - 3) & (y >= 2) & (y < h - 3)
    if ok.mean() < 0.1:
        return None
    v = cv2.remap(img, x, y, cv2.INTER_LINEAR)
    if laser:  # 초록 선은 빼고, 번진 초록 빛에 거의 안 흔들리는 빨강만 본다
        b, g, r = [v[..., i].astype(np.int16) for i in range(3)]
        m = ((g - r > 45) & (g - b > 12) & (g > 120)).astype(np.uint8)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((1, 5), np.uint8))
        ok &= cv2.dilate(m, np.ones((7, 3), np.uint8)) == 0
        c = (100.0 * (v[..., 2].astype(np.float32) / 255.0) ** 0.8)[..., None]
    else:
        c = cv2.cvtColor(v.astype(np.float32) / 255.0, cv2.COLOR_BGR2Lab)
    # 마커(흰 테두리까지) 자리는 뺀다
    ctr = marker_mm.mean(0)
    mk = ctr + (marker_mm - ctr) * 1.25
    inside = np.ones(ok.shape, bool)
    e0, e1 = mk[1] - mk[0], mk[2] - mk[1]
    turn = np.sign(e0[0] * e1[1] - e0[1] * e1[0])
    for i in range(4):
        e = mk[(i + 1) % 4] - mk[i]
        inside &= (e[0] * (p[..., 1] - mk[i, 1]) - e[1] * (p[..., 0] - mk[i, 0])) * turn > 0
    ok &= ~inside
    nb, m = len(o) // (BIN * Q), BIN * Q
    X = (c * ok[..., None]).reshape(len(s), nb, m, -1).sum(2)
    return X, ok.reshape(len(s), nb, m).sum(2)


def _steps(X, W, gap, width):
    """자리마다 안쪽 width 칸 평균 - 바깥쪽 width 칸 평균 (묶음별, 크기는 CAP까지)과 잴 수 있는지."""
    ns, nb, ch = X.shape
    cx = np.concatenate([np.zeros((1, nb, ch)), np.cumsum(X, 0)])
    cw = np.concatenate([np.zeros((1, nb)), np.cumsum(W, 0)])
    i = np.arange(ns)

    def mean(a, b):
        a, b = np.clip(i + a, 0, ns), np.clip(i + b, 0, ns)
        w = cw[b] - cw[a]
        return (cx[b] - cx[a]) / np.maximum(w, 1)[..., None], w >= 0.4 * width * BIN * Q
    mi, wi = mean(gap, gap + width)
    mo, wo = mean(-gap - width, -gap)
    ok = wi & wo
    d = (mi - mo) * ok[..., None]
    return d * np.minimum(1.0, CAP / np.maximum(np.linalg.norm(d, axis=-1), 1e-6))[..., None], ok


def _lines(X, W):
    """비드 한쪽에서 판 끝일 수 있는 선 후보 [(비드 중심에서의 자리 mm, 점수, 각도)] (점수 큰 것부터)."""
    ns, nb, _ = X.shape
    thin, tok = _steps(X, W, 0, int(THIN * Q))
    wide, wok = _steps(X, W, int(GAP * Q), int(WIDE * Q))
    oc = O0 + BIN * (np.arange(nb) + 0.5)
    c = np.arange(nb)[None]
    best, ang = np.zeros(ns), np.zeros(ns)
    for a in ANGLES:
        j = np.arange(ns)[:, None] + np.round(np.tan(np.radians(a)) * oc * Q).astype(int)[None]
        inb = (j >= 0) & (j < ns)
        j = np.clip(j, 0, ns - 1)
        ok = wok[j, c] & inb
        n = ok.sum(1)
        d = wide[j, c] * ok[..., None]
        t = d.sum(1)
        t = t / np.maximum(np.linalg.norm(t, axis=-1, keepdims=True), 1e-6)   # 색이 바뀌는 방향
        same = ((np.einsum("sbc,sc->sb", d, t) > 2.5) & ok).sum(1) / np.maximum(n, 1)
        th = np.maximum(np.einsum("sbc,sc->sb", thin[j, c], t), 0) * (tok[j, c] & ok)
        score = th.sum(1) / np.maximum(n, MIN_BINS) * same
        score[(n < MIN_BINS) | (same < MIN_SHARE)] = 0
        up = score > best
        best[up], ang[up] = score[up], a
    s = np.arange(ns) / Q - OUT
    best[s > FAR] = 0
    out = []
    for _ in range(8):
        i = int(best.argmax())
        if best[i] < 2.0:
            break
        out.append((float(s[i]), float(best[i]), float(ang[i])))
        best[max(0, i - 4 * Q):i + 4 * Q + 1] = 0
    return out


def _holds(X, W, pos, ang):
    """선 바로 안팎(0.5~4.5mm)에서 바뀐 색이 멀리(4~14mm)까지 그대로인지 (0~CAP). 묶음마다 둘 중 작은 쪽을 쓴다.
    판 위 분필 선·글씨는 선을 넘으면 다시 같은 판이라 작고, 진짜 판 끝은 바깥이 계속 보조판·작업대라 크다."""
    nb = X.shape[1]
    c = np.round((pos + OUT + np.tan(np.radians(ang)) * (O0 + BIN * (np.arange(nb) + 0.5))) * Q).astype(int)

    def diff(a, b):
        out = np.full((nb, X.shape[2]), np.nan)
        a, b = int(a * Q), int(b * Q)
        for i in range(nb):
            si, so = slice(max(0, c[i] + a), max(0, c[i] + b)), slice(max(0, c[i] - b), max(0, c[i] - a))
            wi, wo = W[si, i].sum(), W[so, i].sum()
            if min(wi, wo) >= 0.3 * (b - a) * BIN * Q:
                v = X[si, i].sum(0) / wi - X[so, i].sum(0) / wo
                out[i] = v * min(1.0, CAP / max(float(np.linalg.norm(v)), 1e-6))
        return out
    near, far = diff(GAP, GAP + WIDE), diff(*FAR_BAND)
    ok = np.isfinite(near).all(1) & np.isfinite(far).all(1)
    if ok.sum() < 6:
        return 0.0
    t = near[ok].mean(0)
    t = t / max(float(np.linalg.norm(t)), 1e-6)
    return float(np.minimum(np.maximum(near[ok] @ t, 0), np.maximum(far[ok] @ t, 0)).mean())


def candidates(img, H, k, geom, marker_mm, laser):
    """양 끝마다 비드 양쪽 선이 서로 맞는 짝 [(점수, 비드 끝에서 안쪽으로 mm)] (점수 큰 것부터)."""
    st = np.asarray(geom["stations"])
    line = np.polyfit(st[:, 0], st[:, 2], 1)
    Hi = np.linalg.inv(H)
    marker_mm = np.asarray(marker_mm, float)
    res = []
    for end in (0, 1):
        sides = []
        for side in (-1, 1):
            p = _patch(img, Hi, k, geom, line, side, end, marker_mm, laser)
            sides.append([] if p is None else [q + (_holds(*p, q[0], q[2]),) for q in _lines(*p)])
        # 점수 = 선의 뚜렷함(약한 쪽에 더 무게) + 선 안팎의 다름이 멀리까지 이어지는 정도
        pairs = [((min(a[1], b[1]) + (a[1] + b[1]) / 2) / 2 + min(HOLD_CAP, (a[3] + b[3]) / 2), (a[0] + b[0]) / 2)
                 for a in sides[0] for b in sides[1]
                 if abs(a[0] - b[0]) <= SIDE_DIFF and abs(a[2] + b[2]) <= SIDE_ANGLE]
        res.append(sorted(pairs, reverse=True))
    return res


def find(img, H, k, geom, marker_mm, laser, min_score):
    """판 양 끝이 비드 양 끝에서 안쪽으로 몇 mm인지 (시작, 끝). + 면 비드가 판 밖(보조판)까지 이어진 것.
    확실하지 않은 끝은 None."""
    out = []
    for pairs in candidates(img, H, k, geom, marker_mm, laser):
        near = [x for x in pairs if x[1] > -5.0]   # 더 바깥은 작업대·보조판 끝
        out.append(near[0][1] if near and near[0][0] >= min_score else None)
    return tuple(out)
