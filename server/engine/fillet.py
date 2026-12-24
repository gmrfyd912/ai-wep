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

import sys; sys.path.insert(0,'/home/user/ai-wep/server')
from engine import marker as mk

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
MIN_LINES = 2             # 서로 맞는 레이저 선이 이만큼은 있어야 값을 낸다 (1줄이면 틀린 값이 나왔다: 시범_45도·7-마커비뚤게)
AGREE_MM = 2.0            # 각장이 무리 가운데값에서 이만큼 안이면 '서로 맞는 선' 예시
SEED_DY = (0, -50, 50, -100)   # 레이저 선을 찾기 시작하는 줄 (마커 위 기준 px)
PRE_SIG = 1.5   # 사진 잡티(JPEG 다시 저장 흔적)를 먼저 살짝 지우는 세기 (px). 화질 80~98 다시 저장 시험으로 고름
BASE_SHARE = 0.4   # 판 부분으로 볼 바깥쪽 길이 비율 (판 길이 mm 기준). 0.2·0.3·0.4 비교로 고름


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
    if PRE_SIG > 0:
        img = cv2.GaussianBlur(img, (0, 0), PRE_SIG)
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


_IDX = np.arange(16)
_add = np.add.reduce   # .sum() 과 같은 값, 부르는 시간만 짧다 (줄마다 수만 번 부른다)


def _subpix(row, x0, w):
    c = int(round(x0))
    a = max(0, c - w)
    seg = row[a:min(len(row), c + w + 1)]
    n = len(seg)
    if n == 0:
        return None, 0
    i = int(seg.argmax())
    m = seg[i]
    lo = max(0, i - 3)
    s = seg[lo:min(n, i + 4)]
    s = s - np.minimum.reduce(s)
    t = _add(s)
    if t <= 0:
        return a + i, m
    return a + lo + float(_add(s * _IDX[:len(s)]) / t), m


def _trace(G, x0, y0, thr, ystop, w=6, maxgap=25):
    """레이저 선을 위로 따라간다 (최근 25점 직선으로 다음 자리를 예상)."""
    P = np.empty((2, max(0, int(np.ceil(y0 - ystop))) + 2))
    xs, ys = P
    xs[0], ys[0] = x0, y0
    n = 1
    gap = 0
    y = y0
    while y > ystop:
        y -= 1
        if n >= 8:
            k = min(25, n)
            X, Y = xs[n - k:n], ys[n - k:n]
            ym, xm = _add(Y) / k, _add(X) / k
            dy = Y - ym
            den = _add(dy * dy)
            pred = xm + (_add(dy * (X - xm)) / den) * (y - ym) if den > 0 else xm
        else:
            pred = xs[n - 1]
        x, m = _subpix(G[y], pred, w)
        if x is None:
            break
        if m < thr:
            gap += 1
            if gap > maxgap:
                break
            continue
        gap = 0
        xs[n], ys[n] = x, y
        n += 1
    return P[:, :n].T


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


def _refine_web(G, kw, y_end, ytop, thr, Ptail, n=150):
    """세운판 레이저 선을 실제 빛 점으로 다시 맞춘다 (허프 선은 화질에 따라 흔들린다).
    따라간 선이 세운판까지 올라갔으면 그 점도 쓴다."""
    near = Ptail[np.abs(_dist(kw, Ptail)) < 3]
    pts = [tuple(p) for p in near]
    for y in range(y_end - 2, max(ytop, y_end - 2 - n), -1):
        x, m = _subpix(G[y], np.polyval(kw, y), 5)
        if x is not None and m >= thr:
            pts.append((x, y))
    if len(pts) < 30:
        return None, None
    P = np.array(pts, float)
    k = _linefit(P)
    for _ in range(2):
        r = np.abs(_dist(k, P))
        keep = r < max(1.0, 2.5 * np.median(r))
        if keep.sum() < 20:
            return None, None
        k = _linefit(P[keep])
    P = P[np.abs(_dist(k, P)) < 2.0]
    P = P[P[:, 1] < y_end - 1]   # 따라간 선과 겹치는 점은 빼고 위쪽만 덧붙인다
    return k, P


def _plane_res(xs, offs):
    """아래판 선들은 한 평면 위: 마커 면에서 떨어진 값이 x 에 따라 곧게 변하는 가장 큰 무리를 찾고, 그 직선에서 벗어난 값."""
    xs = np.asarray(xs, float)
    offs = np.asarray(offs, float)
    best = None
    for i in range(len(xs)):
        for k in range(i + 1, len(xs)):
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
        best = (0, 0.0, float(np.median(offs)) if len(offs) else 0.0)
    _, sl, ic = best
    return offs - (sl * xs + ic)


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
    for dy in SEED_DY:
        yy = ys + dy
        if 0 < yy < G.shape[0]:
            seeds += [(x_lo + p, yy) for p in _peaks(G[yy, x_lo:x_hi], thr)]
    ytop = int(max(50, m2[:, 1].min() - 500))
    ybot = int(ys - 60)
    if ybot - ytop < 100:
        return []
    W = _web_lines(G, thr * 0.5, int(max(0, m1[:, 0].min())), int(m2[:, 0].min()), ytop, ybot)
    # 레이저 선마다 자취 하나 (먼저 찾은 것)
    best = []
    for x, yy in seeds:
        if any(abs(x - b[3]) < 6 and abs(yy - b[4]) < 6 for b in best):
            continue
        P = _trace(G, x, yy, thr * 0.5, max(50, yy - 1500))
        if len(P) < 80:
            continue
        kf, nf = _flange_line(P)
        xr = float(np.polyval(kf, ys))
        k = next((i for i, b in enumerate(best) if abs(b[0] - xr) < 20), None)
        if k is None:
            best.append([xr, P, (kf, nf), x, yy])
    cands = []
    for xr, P, (kf, nf), _x, _y in best:
        nPf = _bp_plane(Km, _hline(kf))
        if not W:
            continue
        de = [abs(_dist(kw, P[-1:])[0]) for kw in W]
        j = int(np.argmin(de))
        if de[j] > 10:
            continue
        kw, wp = _refine_web(G, W[j], int(P[-1, 1]), ytop, thr * 0.5, P[nf:])
        if kw is None:
            continue
        if True:
            Q = np.vstack([P, wp])
            nPw = _bp_plane(Km, _hline(kw))
            dw = np.cross(nPw, n2)
            dw /= np.linalg.norm(dw)
            p0 = np.linalg.solve(np.array([n2, nPw, dw]), np.array([-d2, 0, 0]))
            nL = np.cross(dw, np.cross(n1, nPf))
            nL /= np.linalg.norm(nL)
            dL = -nL @ p0
            Rr = (Ki @ np.c_[Q, np.ones(len(Q))].T).T
            Rr /= np.linalg.norm(Rr, axis=1, keepdims=True)
            X = (-dL / (Rr @ nL))[:, None] * Rr
            dF0 = -np.median(X[5:nf] @ n1)
            dc = np.cross(n1, n2)
            dc /= np.linalg.norm(dc)
            cands.append(dict(x=xr, j=j, X=X, dF0=dF0, pos=float(abs((p0 - t1) @ dc))))
    del G
    if len(cands) < 2:
        return []
    xs = [c["x"] for c in cands]
    offs = [c["dF0"] - d1m for c in cands]
    res = _plane_res(xs, offs)
    out = []
    for c, o, r in zip(cands, offs, res):
        out.append(dict(x=c["x"], j=c["j"], off=float(o), res=float(r), pos=c["pos"],
                        hF=c["X"] @ n1 + c["dF0"], hW=c["X"] @ n2 + d2))
    return sorted(out, key=lambda c: c["x"])


# ---------- 단면 하나 재기 ----------
# 토우(비드 끝) 찾기: 판 바깥쪽 20% 를 판으로 보고, 바깥에서 안으로 가며 판에서 t 이상 떨어진 칸이 K 칸 이어지는 첫 곳.
# t = max(0.3mm, 판 부분 흔들림 × 4). 다시 저장한 사진(JPEG 화질)에도 흔들리지 않게 (박사 2026-12-16 점검)
TOE_T_MIN = 0.3
TOE_K = 6
TOE_SIG = 4.0
RES_MAX = 1.5      # 아래판 평면에서 이만큼(mm) 넘게 벗어난 단면은 버림
TN_WIN = 1.5       # 두 각장 삼각형 목두께가 잰 목두께와 이만큼 넘게 다르면 토우를 잘못 찾은 단면


def _median7(r):
    p = np.pad(r, 3, mode="edge")
    return np.median(np.lib.stride_tricks.sliding_window_view(p, 7), axis=1)


def _side(r, nb):
    s = _median7(r)
    b = s[:nb]
    off = float(np.median(b))
    sig = 1.4826 * float(np.median(np.abs(b - off)))
    t = max(TOE_T_MIN, TOE_SIG * sig)
    above = (s - off) > t
    run = 0
    for i in range(len(s)):
        run = run + 1 if above[i] else 0
        if run >= TOE_K:
            return i - TOE_K + 1, off
    return None, off


def measure_section(hF, hW):
    """단면 하나 → 아래판 각장 z1, 세운판 각장 z2, 목두께(45° 선), 볼록, 단면 점 (mm)."""
    hW = np.asarray(hW, float)
    hF = np.asarray(hF, float)
    n = len(hW)
    if n < 60:
        return None
    # 판 부분 = 판 쪽 바깥 끝에서 그 판 길이(mm)의 BASE_SHARE 안쪽까지 (점 개수 비율로 하면 세운판 선이 길 때 비드가 섞임: 시험 5-2)
    nbF = max(15, int(np.sum(hW >= hW[0] - BASE_SHARE * max(hW[0], 1.0))))
    nbW = max(15, int(np.sum(hF >= hF[-1] - BASE_SHARE * max(hF[-1], 1.0))))
    i0, offF = _side(hF, min(nbF, n // 2))
    j, offW = _side(hW[::-1], min(nbW, n // 2))
    if i0 is None or j is None:
        return None
    i1 = n - 1 - j
    if i1 <= i0 + 3:
        return None
    F = hF - offF
    W = hW - offW

    def toe(a, b, idx, step):
        seg = [k for k in range(idx, idx + step * 15, step) if 0 <= k < n]
        A, B = a[seg], b[seg]
        if len(seg) < 4 or np.ptp(A) < 1e-6:
            return float(b[idx])
        return float(np.polyval(np.polyfit(A, B, 1), 0.0))

    z1 = toe(F, W, i0, 1)    # 아래판: F=0 일 때 W
    z2 = toe(W, F, i1, -1)   # 세운판: W=0 일 때 F
    if not (0.5 < z1 < 40 and 0.5 < z2 < 40):
        return None
    dd = W - F
    k = [i for i in np.where(np.diff(np.sign(dd)) != 0)[0] if i0 <= i <= i1]
    throat = float(np.hypot(W[k[0]], F[k[0]])) if k else float("nan")
    S = np.c_[W[i0:i1 + 1], F[i0:i1 + 1]]
    A = np.array([z1, 0.0])
    cv = np.array([-z1, z2])
    nrm = np.array([cv[1], -cv[0]]) / np.linalg.norm(cv)
    if nrm @ (-A) > 0:
        nrm = -nrm
    conv = float(((S - A) @ nrm).max())
    return dict(z1=z1, z2=z2, throat=throat, conv=conv, pts=S)


def _rob(v):
    v = np.asarray(v, float)
    m = np.median(v)
    s = max(0.5, 1.4826 * float(np.median(np.abs(v - m))))
    keep = np.abs(v - m) <= 2.5 * s
    return float(np.median(v[keep])), keep


def _pick(ls):
    """믿을 만한 단면만 남김: 판 평면에 맞고, 목두께가 무리와 같고, 두 각장이 목두께와 맞는 것."""
    ls = [m for m in ls if m and abs(m.get("res", 0.0)) < RES_MAX and m["throat"] == m["throat"]]
    ls = [m for m in ls if 0.9 * m["throat"] <= min(m["z1"], m["z2"]) and max(m["z1"], m["z2"]) <= 3.0 * m["throat"] + 2]
    if not ls:
        return [], None
    th = [m["throat"] for m in ls]
    t = _rob(th)[0] if len(ls) >= 3 else float(np.median(th))
    ls = [m for m in ls if abs(m["throat"] - t) <= 1.0]
    ok = [m for m in ls if abs(m["z1"] * m["z2"] / np.hypot(m["z1"], m["z2"]) - t) <= TN_WIN]
    return (ok if len(ok) >= 2 else ls), t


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
    ms = []
    for s in secs:
        m = measure_section(s["hF"], s["hW"])
        if m:
            m["res"] = s["res"]
            m["pos"] = s.get("pos")
            m["x"], m["off"] = s["x"], s["off"]
            ms.append(m)
    # 평면 무리는 잴 수 있었던 단면끼리 다시 찾는다 (못 잰 선이 무리를 차지하면 좋은 단면을 버리게 됨: 시험 6-2·7-2·8-1)
    if len(ms) >= 2:
        for m, r in zip(ms, _plane_res([m["x"] for m in ms], [m["off"] for m in ms])):
            m["res"] = float(r)
    ls, _t = _pick(ms)
    if len(ls) >= 2:   # 각장도 서로 맞는 선만
        c1, c2 = _rob([m["z1"] for m in ls])[0], _rob([m["z2"] for m in ls])[0]
        ls = [m for m in ls if abs(m["z1"] - c1) <= AGREE_MM and abs(m["z2"] - c2) <= AGREE_MM]
    if len(ls) < MIN_LINES:
        out["reason"] = "lines"
        return out
    z1 = _rob([m["z1"] for m in ls])[0]
    z2 = _rob([m["z2"] for m in ls])[0]
    throat = float(np.median([m["throat"] for m in ls]))
    tn = z1 * z2 / np.hypot(z1, z2)
    width = float(np.hypot(z1, z2))
    conv = float(np.median([m["conv"] for m in ls]))
    climit = min(CONVEX_MAX_MM, CONVEX_BASE_MM + CONVEX_K * width)
    short = tn - throat
    # 대표 단면 (목두께가 가운데값에 가장 가까운 것) → 형상 탭 그림
    rep = min(ls, key=lambda m: abs(m["throat"] - throat))
    P = rep["pts"]
    P = P[np.linspace(0, len(P) - 1, min(len(P), 60)).astype(int)]
    lines = sorted([m for m in ls if m.get("pos") is not None], key=lambda m: m["pos"])
    out.update({
        "status": "ok",
        "leg_flange": _r(z1), "leg_web": _r(z2), "leg_diff": _r(z1 - z2),
        "throat": _r(throat), "throat_normal": _r(tn), "throat_short": _r(short),
        "convex": _r(max(conv, 0.0)), "convex_limit": _r(climit), "width": _r(width),
        "unequal": abs(z1 - z2) >= UNEQUAL_MM,
        "concave": bool(short >= CONCAVE_MM),
        "convex_over": conv > climit,
        "lines": len(ls),
        # 점수(scoring.py)·결과 화면이 쓰는 값
        "summary": {"leg_flange": _r(z1, 2), "leg_web": _r(z2, 2), "throat": _r(throat, 2),
                    "throats": [_r(m["throat"], 2) for m in ls], "convex": _r(max(conv, 0.0), 2), "width": _r(width, 2)},
        "per_line": [{"pos_mm": _r(m["pos"]), "leg_flange": _r(m["z1"]), "leg_web": _r(m["z2"]), "throat": _r(m["throat"])}
                     for m in lines],
        "section": {"pts": [[_r(a), _r(b)] for a, b in P], "toe_flange": _r(rep["z1"]), "toe_web": _r(rep["z2"])},
    })
    return out
