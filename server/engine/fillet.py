"""평판 필렛 레이저 단면 분석 (박사 2026-12-16 "추천대로 진행해").

사진 1장: 마커 2개(아래판·세운판, 30mm), 멀티라인 녹색 레이저를 비드 시작 쪽에서 45°로, 폰은 약 45°.
레이저 선마다 비드 단면을 3D로 만들어 각장(아래판·세운판), 목두께(45° 선), 오목·볼록을 잰다.
사진 1장 값은 선들의 가운데값(벗어난 선은 뺀다).

앱 밖 시험(작업용 컴퓨터, 시편 1~9번)에서 옮긴 계산이다.
- 메모리: 사진 1장 약 160~200MB(파이썬 기본 약 40MB 포함), 2~7초
- 각장 오차: 1배 카메라 약 0.9mm, 초광각 약 1.4mm (게이지 대비 평균)
판정 기준값은 모두 예시. 오목·볼록 과다 시편(1배 카메라 + 게이지 값)으로 다시 확정한다.
"""
import gc

import cv2
import numpy as np

from . import marker as mk

# ---- 판정 기준 (예시) ----
UNEQUAL_MM = 2.0          # 아래판·세운판 각장 차이가 이 이상이면 부등각장
CONCAVE_MM = 1.5          # 실제 목두께가 정상 목두께(두 각장 삼각형)보다 이만큼 이상 작으면 오목 비드
CONVEX_BASE_MM = 1.0      # 볼록 한도 = 1mm + 비드 폭 × 0.15, 최대 4mm
CONVEX_K = 0.15
CONVEX_MAX_MM = 4.0

# ---- 계산 설정 ----
MARKER_MM = 30.0          # 마커 한 변
MARKER_T_MM = 2.0         # 마커 두께 (세운판 면 = 마커 면에서 이만큼 안쪽) 예시
ULTRAWIDE_F35 = 18.0      # 35mm 환산 초점거리가 이보다 작으면 초광각
ULTRAWIDE_F_PX = 2400.0   # 초광각일 때 카메라 값 (사진 대각선 5000px 기준). 사진 정보 값은 맞지 않았다 (시험 5~9번)
DEFAULT_F35 = 23.0        # 렌즈 정보가 없으면 1배 카메라로 본다
MIN_LINES = 1


# ---------- 마커 ----------
def _find(gray, win=None):
    p = cv2.aruco.DetectorParameters()
    p.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
    if win:
        p.adaptiveThreshWinSizeMin, p.adaptiveThreshWinSizeMax = win
        p.adaptiveThreshWinSizeStep = 10
    c, ids, _ = cv2.aruco.ArucoDetector(mk._dictionary("AIWEP_LEGACY"), p).detectMarkers(gray)
    return [] if ids is None else [x.reshape(4, 2) for x, i in zip(c, ids.flatten()) if i == 0]


def find_markers(img):
    """마커 2개 (반 크기 사진에서 찾고, 모서리는 원본에서 다시 맞춘다). 못 찾으면 밝기 구역을 넓혀 한 번 더."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gs = cv2.resize(g, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    ms = _find(gs)
    if len(ms) < 2:
        for w in ((3, 53), (10, 100)):
            m2 = _find(gs, w)
            if len(m2) >= 2:
                ms = m2
                break
    del gs
    ms = [m / 0.5 for m in ms]
    crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 40, 0.01)
    for m in ms:
        c = m.reshape(-1, 1, 2).astype(np.float32)
        cv2.cornerSubPix(g, c, (7, 7), (-1, -1), crit)
        m[:] = c.reshape(4, 2)
    return sorted(ms, key=lambda m: -m[:, 1].mean())   # 아래쪽(아래판) 먼저


# ---------- 기하 ----------
def _pose(c, Km, s=MARKER_MM):
    obj = np.array([[-s / 2, s / 2, 0], [s / 2, s / 2, 0], [s / 2, -s / 2, 0], [-s / 2, -s / 2, 0]], np.float64)
    _, rv, tv = cv2.solvePnP(obj, c.astype(np.float64), Km, None, flags=cv2.SOLVEPNP_IPPE_SQUARE)
    R, _ = cv2.Rodrigues(rv)
    n = R[:, 2]
    t = tv.ravel()
    if n @ t > 0:
        n = -n
    return n, t


def _hline(k):
    a, b = k
    return np.array([1.0, -a, -b])


def _bp_plane(Km, l):
    n = Km.T @ l
    return n / np.linalg.norm(n)


def _ray(Ki, u, v):
    r = Ki @ np.array([u, v, 1.0])
    return r / np.linalg.norm(r)


# ---------- 레이저 선 ----------
def _greenness(img):
    b, g, r = cv2.split(img)
    gr = cv2.subtract(g, cv2.max(r, b))
    del b, r
    mask = cv2.dilate((gr > 12).astype(np.uint8), np.ones((7, 7), np.uint8))
    del gr
    th = cv2.morphologyEx(g, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)))
    del g
    th = cv2.multiply(th, mask)
    del mask
    return cv2.GaussianBlur(th.astype(np.float32), (0, 0), 1.5)


def _peaks(prof, thr, mind=25):
    p = cv2.GaussianBlur(prof.astype(np.float32).reshape(1, -1), (0, 0), 2).ravel()
    idx = [i for i in range(2, len(p) - 2)
           if p[i] > thr and p[i] >= p[i - 1] and p[i] > p[i + 1] and p[i] >= p[i - 2] and p[i] > p[i + 2]]
    out = []
    for i in sorted(idx, key=lambda i: -p[i]):
        if all(abs(i - j) >= mind for j in out):
            out.append(i)
    return sorted(out)


def _subpix(row, x0, w):
    a = max(0, int(round(x0)) - w)
    b = min(len(row), int(round(x0)) + w + 1)
    seg = row[a:b]
    if seg.size == 0:
        return None, 0
    i = int(np.argmax(seg))
    m = seg[i]
    lo, hi = max(0, i - 3), min(len(seg), i + 4)
    s = seg[lo:hi] - seg[lo:hi].min()
    if s.sum() <= 0:
        return a + i, m
    return a + lo + float((s * np.arange(len(s))).sum() / s.sum()), m


def _trace(G, x0, y0, thr, ystop, w=6, maxgap=25):
    pts = [(x0, y0)]
    gap = 0
    y = y0
    while y > ystop:
        y -= 1
        if len(pts) >= 8:
            P = np.array(pts[-25:])
            pred = np.polyval(np.polyfit(P[:, 1], P[:, 0], 1), y)
        else:
            pred = pts[-1][0]
        x, m = _subpix(G[y], pred, w)
        if x is None:
            break
        if m < thr:
            gap += 1
            if gap > maxgap:
                break
            continue
        gap = 0
        pts.append((x, y))
    return np.array(pts)


def _linefit(P):
    k = np.polyfit(P[:, 1], P[:, 0], 1)
    return k


def _dist(k, P):
    a, b = k
    return (P[:, 0] - a * P[:, 1] - b) / np.hypot(1, a)


def _web_lines(G, thr, x0, x1, ytop, ybot, minlen=150):
    roi = (G[ytop:ybot, x0:x1] > thr).astype(np.uint8) * 255
    roi = cv2.morphologyEx(roi, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    L = cv2.HoughLinesP(roi, 1, np.pi / 720, 60, minLineLength=minlen, maxLineGap=45)
    if L is None:
        return []
    segs = []
    for xa, ya, xb, yb in L.reshape(-1, 4):
        if abs(yb - ya) < 20:
            continue
        a = (xb - xa) / (yb - ya)
        segs.append((a, (xa + x0) - a * (ya + ytop), np.hypot(xb - xa, yb - ya)))
    if not segs:
        return []
    S = np.array(segs)
    amed = np.median(S[:, 0])
    S = S[np.abs(np.arctan(S[:, 0]) - np.arctan(amed)) < np.radians(6)]
    ym = (ytop + ybot) / 2
    xm = S[:, 0] * ym + S[:, 1]
    o = np.argsort(xm)
    S, xm = S[o], xm[o]
    groups = [[0]]
    for i in range(1, len(S)):
        if xm[i] - xm[groups[-1][-1]] < 18:
            groups[-1].append(i)
        else:
            groups.append([i])
    out = []
    for g in groups:
        w = S[g, 2]
        out.append((float(np.average(S[g, 0], weights=w)), float(np.average(S[g, 1], weights=w))))
    return out


def _flange_line(P):
    k = _linefit(P[:40])
    n = 40
    while n < len(P):
        if abs(_dist(k, P[n:n + 1])[0]) > 2.5 and np.all(np.abs(_dist(k, P[n:min(len(P), n + 6)])) > 2.5):
            break
        n += 1
        if n % 15 == 0:
            k = _linefit(P[:n])
    return k, n


def _sections(img, Km, m1, m2):
    """레이저 선마다 단면 (hF: 아래판 위 높이, hW: 세운판에서 거리) 목록."""
    Ki = np.linalg.inv(Km)
    n1, t1 = _pose(m1, Km)
    n2, t2 = _pose(m2, Km)
    d1m = -n1 @ t1
    d2 = -n2 @ (t2 - MARKER_T_MM * n2)
    G = _greenness(img)
    ys = int(m1[:, 1].mean() - 130)
    x_lo = int(m1[:, 0].max() + 20)
    x_hi = int(m2[:, 0].min() - 20)
    if not (0 < ys < G.shape[0]) or x_hi - x_lo < 50:
        return []
    prof = G[ys, x_lo:x_hi]
    thr = max(25, 0.3 * np.percentile(prof, 99.5))
    seeds = []
    for dy in (0, -50, 50, -100):
        yy = ys + dy
        if 0 < yy < G.shape[0]:
            seeds += [(x_lo + p, yy) for p in _peaks(G[yy, x_lo:x_hi], thr)]
    ytop = int(max(50, m2[:, 1].min() - 500))
    ybot = int(ys - 60)
    if ybot - ytop < 100:
        return []
    W = _web_lines(G, thr * 0.5, int(max(0, m1[:, 0].min())), int(m2[:, 0].min()), ytop, ybot)
    cands, seen = [], []
    for x, yy in seeds:
        P = _trace(G, x, yy, thr * 0.5, max(50, yy - 1500))
        if len(P) < 80:
            continue
        kf, nf = _flange_line(P)
        xr = float(np.polyval(kf, ys))
        if any(abs(xr - q) < 20 for q in seen):
            continue
        seen.append(xr)
        nPf = _bp_plane(Km, _hline(kf))
        for j, kw in enumerate(W):
            near = np.where(np.abs(_dist(kw, P[nf:])) < 3)[0]
            if len(near) < 3:
                continue
            dd = np.abs(_dist(kw, P))
            end = len(P)
            for i in range(nf + near[0], len(P)):
                if dd[i] > 6:
                    end = i
                    break
            Q = P[:end]
            y_end = int(Q[-1, 1])
            Q = np.vstack([Q, np.array([[np.polyval(kw, y), y] for y in range(y_end - 1, y_end - 60, -1)])])
            nPw = _bp_plane(Km, _hline(kw))
            dw = np.cross(nPw, n2)
            dw /= np.linalg.norm(dw)
            p0 = np.linalg.solve(np.array([n2, nPw, dw]), np.array([-d2, 0, 0]))
            nL = np.cross(dw, np.cross(n1, nPf))
            nL /= np.linalg.norm(nL)
            dL = -nL @ p0
            X = np.array([(-dL / (nL @ r)) * r for r in (_ray(Ki, u, v) for u, v in Q)])
            dF0 = -np.median(X[5:nf] @ n1)
            cands.append(dict(x=xr, j=j, X=X, dF0=dF0))
    del G
    if len(cands) < 2:
        return []
    # 아래판 선들은 한 평면 위: 마커 면에서 떨어진 값이 x 에 따라 곧게 변하는 무리만 쓴다
    xs = np.array([c["x"] for c in cands], float)
    offs = np.array([c["dF0"] - d1m for c in cands])
    best = None
    for i in range(len(cands)):
        for k in range(i + 1, len(cands)):
            if xs[i] == xs[k]:
                continue
            sl = (offs[k] - offs[i]) / (xs[k] - xs[i])
            ic = offs[i] - sl * xs[i]
            if abs(sl) * 1000 > 8:
                continue
            sc = len(set(xs[np.abs(offs - (sl * xs + ic)) < 1.2]))
            if best is None or sc > best[0]:
                best = (sc, sl, ic)
    if not best:
        return []
    _, sl, ic = best
    good = sorted([c for c in cands if abs(c["dF0"] - d1m - (sl * c["x"] + ic)) < 1.2],
                  key=lambda c: abs(c["dF0"] - d1m - (sl * c["x"] + ic)))
    out, usedx, usedj = [], set(), set()
    for c in good:
        if c["x"] in usedx or c["j"] in usedj:
            continue
        usedx.add(c["x"])
        usedj.add(c["j"])
        out.append(dict(x=c["x"], hF=c["X"] @ n1 + c["dF0"], hW=c["X"] @ n2 + d2))
    return sorted(out, key=lambda c: c["x"])


# ---------- 단면 하나 재기 ----------
def _flat(h, c, step, keep, thr, n):
    rng = range(c, keep - 1, -1) if step < 0 else range(c, n - keep + 1)
    for i in rng:
        w = h[i - keep + 1:i + 1] if step < 0 else h[i:i + keep]
        if np.all(np.abs(w) < thr):
            return i
    return None


def measure_section(hF, hW, thr=0.2, keep=8):
    """비드 끝(토우): 가운데에서 바깥으로 가며 판 높이가 thr mm 안으로 keep 칸 이어지는 첫 곳."""
    hF, hW = np.asarray(hF), np.asarray(hW)
    n = len(hF)
    core = np.minimum(hF, hW)
    c = int(np.argmax(core))
    if core[c] < thr:
        return None
    i0 = _flat(hF, c, -1, keep, thr, n)
    i1 = _flat(hW, c, 1, keep, thr, n)
    if i0 is None or i1 is None or i1 <= i0:
        return None
    z1, z2 = float(hW[i0]), float(hF[i1])     # z1 아래판 각장, z2 세운판 각장
    if not (0.5 < z1 < 40 and 0.5 < z2 < 40):
        return None
    dd = hW - hF
    k = [i for i in np.where(np.diff(np.sign(dd)) != 0)[0] if i0 <= i <= i1]
    throat = float(np.hypot(hW[k[0]], hF[k[0]])) if k else float("nan")
    S = np.c_[hW[i0:i1 + 1], hF[i0:i1 + 1]]
    A = np.array([z1, 0.0])
    cv = np.array([-z1, z2])
    nrm = np.array([cv[1], -cv[0]]) / np.linalg.norm(cv)
    if nrm @ (-A) > 0:
        nrm = -nrm
    conv = float(((S - A) @ nrm).max())
    return dict(z1=z1, z2=z2, throat=throat, conv=conv)


def _clean(ls):
    if not ls:
        return []
    z1 = np.median([m["z1"] for m in ls])
    z2 = np.median([m["z2"] for m in ls])
    return [m for m in ls if abs(m["z1"] - z1) < 0.45 * z1 + 1 and abs(m["z2"] - z2) < 0.45 * z2 + 1]


def _r(v, d=1):
    return None if v is None or v != v else round(float(v), d)


# ---------- 사진 1장 ----------
def analyze(img, focal35=None):
    """필렛 사진 1장 분석. img 는 원본(BGR). focal35 는 휴대폰 사진 정보의 35mm 환산 초점거리(없으면 None).

    돌려주는 값 (기록의 result.fillet):
      status: ok | retake(마커·레이저 선을 못 찾음) | error
      reason: markers | lines | error
      lens: main | ultrawide | unknown
      leg_flange, leg_web, leg_diff: 아래판·세운판 각장, 차이 (mm)
      throat, throat_normal, throat_short: 실제 목두께(45° 선), 두 각장 삼각형 목두께, 모자란 양 (mm)
      convex, convex_limit, width: 볼록 높이, 볼록 한도, 비드 폭(토우~토우) (mm)
      unequal, concave, convex_over: 판정
      lines: 쓴 레이저 선 수
    """
    h, w = img.shape[:2]
    diag = float(np.hypot(w, h))
    lens = "unknown"
    try:
        f35 = float(focal35) if focal35 not in (None, "") else None
    except (TypeError, ValueError):
        f35 = None
    if f35 is not None and not 5 <= f35 <= 300:
        f35 = None
    if f35 is None:
        f = DEFAULT_F35 * diag / 43.27
    elif f35 < ULTRAWIDE_F35:
        lens = "ultrawide"
        f = ULTRAWIDE_F_PX * diag / 5000.0
    else:
        lens = "main"
        f = f35 * diag / 43.27
    out = {"status": "retake", "lens": lens, "f_px": round(f), "criteria": {
        "unequal_mm": UNEQUAL_MM, "concave_mm": CONCAVE_MM,
        "convex_base_mm": CONVEX_BASE_MM, "convex_k": CONVEX_K, "convex_max_mm": CONVEX_MAX_MM}}
    ms = find_markers(img)
    if len(ms) < 2:
        out["reason"] = "markers"
        return out
    m1, m2 = ms[0], ms[1]
    # 마커 두 개와 비드가 들어 있는 부분만 잘라 계산 (메모리 줄이기)
    x0 = max(0, int(min(m1[:, 0].min(), m2[:, 0].min())) - 60)
    x1 = min(w, int(max(m1[:, 0].max(), m2[:, 0].max())) + 60)
    y0 = max(0, int(m2[:, 1].min()) - 560)
    y1 = min(h, int(m1[:, 1].max()) + 450)
    if x1 - x0 < 200 or y1 - y0 < 200:
        out["reason"] = "markers"
        return out
    roi = img[y0:y1, x0:x1].copy()
    Km = np.array([[f, 0, w / 2 - x0], [0, f, h / 2 - y0], [0, 0, 1.0]])
    secs = _sections(roi, Km, m1 - [x0, y0], m2 - [x0, y0])
    del roi
    gc.collect()
    ls = _clean([m for m in (measure_section(s["hF"], s["hW"]) for s in secs) if m])
    if len(ls) < MIN_LINES:
        out["reason"] = "lines"
        return out
    med = lambda k: float(np.nanmedian([m[k] for m in ls]))  # noqa: E731
    z1, z2 = med("z1"), med("z2")
    throat = med("throat") if any(m["throat"] == m["throat"] for m in ls) else float("nan")
    tn = z1 * z2 / np.hypot(z1, z2)
    width = float(np.hypot(z1, z2))
    conv = med("conv")
    climit = min(CONVEX_MAX_MM, CONVEX_BASE_MM + CONVEX_K * width)
    short = tn - throat if throat == throat else float("nan")
    out.update({
        "status": "ok",
        "leg_flange": _r(z1), "leg_web": _r(z2), "leg_diff": _r(z1 - z2),
        "throat": _r(throat), "throat_normal": _r(tn), "throat_short": _r(short),
        "convex": _r(max(conv, 0.0)), "convex_limit": _r(climit), "width": _r(width),
        "unequal": abs(z1 - z2) >= UNEQUAL_MM,
        "concave": bool(short == short and short >= CONCAVE_MM),
        "convex_over": conv > climit,
        "lines": len(ls),
    })
    return out
