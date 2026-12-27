"""평판 필렛 레이저 단면 분석 (박사 2026-12-16 "추천대로 진행해").

사진 1장: 마커 2개(아래판·세운판, 30mm), 멀티라인 녹색 레이저를 비드 시작 쪽에서 45°로, 폰은 약 45°.
레이저 선마다 비드 단면을 3D로 만들어 각장(아래판·세운판), 목두께(볼록한 부분을 뺀 겉면까지 가장 짧은 거리), 오목·볼록을 잰다.
사진 1장 값은 선들의 가운데값(벗어난 선은 뺀다).

앱 밖 시험(작업용 컴퓨터, 시편 1~9번)에서 옮긴 계산이다.
- 메모리: 사진 1장 약 160~200MB(파이썬 기본 약 40MB 포함), 2~7초
- 각장 오차(게이지 대비 평균): 1배 카메라 아래판 0.4mm·세운판 0.2mm, 초광각(갤럭시 근접 촬영) 아래판 0.4mm·세운판 0.4mm (엔진 0.8.10, 2026-12-25)
- 비드 위에서 끊긴 레이저 선은 세운판에서 따로 찾은 선과 짝지어 이어 잰다 (엔진 0.8.13, 2026-12-27)
- 목두께는 게이지보다 크게 나온다. 게이지는 판이 오므라들거나 스패터에 뜨면 작게 읽히므로 맞추지 않는다 (박사 2026-12-25)
판정 기준값은 모두 예시. 오목·볼록 과다 시편(1배 카메라 + 게이지 값)으로 다시 확정한다.
"""
import gc

import cv2
import numpy as np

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
# 초광각일 때 카메라 값 (사진 대각선 5000px 기준). 갤럭시는 가까이 찍으면(근접 촬영 초점 향상) 초광각 사진의 일부를 잘라
# 1배처럼 보여 주는데, 사진 정보에는 13mm 로 남고 잘라 낸 자리는 렌즈 한가운데가 아니다.
# 같은 시편(5·7·8·9번)을 두 렌즈로 찍은 사진 22장에서 같은 점들을 맞춰 구했다 (게이지 값은 쓰지 않음, 2026-12-25)
ULTRAWIDE_F_PX = 2730.0
ULTRAWIDE_CENTER = (-220.0, 60.0)   # 렌즈 한가운데가 사진 가운데에서 벗어난 양 (가로로 찍은 사진의 오른쪽·아래쪽이 +)
DEFAULT_F35 = 23.0        # 렌즈 정보가 없으면 1배 카메라로 본다
MIN_LINES = 2             # 서로 맞는 레이저 선이 이만큼은 있어야 값을 낸다 (1줄이면 틀린 값이 나왔다: 시범_45도·7-마커비뚤게)
FEW_LINES = 3             # 서로 맞는 선이 이만큼 이하이면서
FEW_SHARE = 0.4           # 잰 단면의 이 비율에 못 미치면 값을 내지 않는다 예시
AGREE_MM = 2.0            # 각장이 무리 가운데값에서 이만큼 안이면 '서로 맞는 선' 예시
SEED_DY = (0, -50, 50, -100)   # 레이저 선을 찾기 시작하는 줄 (마커 위 기준 px)
PRE_SIG = 1.5   # 사진 잡티(JPEG 다시 저장 흔적)를 먼저 살짝 지우는 세기 (px). 화질 80~98 다시 저장 시험으로 고름
MIN_LINES_UW = 3          # 초광각은 3줄. 2줄만 맞은 초광각 사진 3장은 모두 크게 틀렸다 (10번 2장, 7-마커비뚤게)
OWN_MIN_PX = 100          # 따라간 선이 세운판을 이만큼(점 수)은 지나야 그 선 자체로 세운판 쪽 직선을 맞춘다
OWN_NEAR_PX = 250         # 그 가운데 비드에 가까운 점 이만큼만 쓴다 (길게 쓰면 렌즈 휨이 섞인다)
OWN_TILT = 5.0            # 다른 세운판 선들과 기울기가 이만큼(°) 안이어야 한다 (비드 면을 세운판으로 잘못 보지 않게)
SAME_PX = 6.0             # 따라간 두 선의 가로 차이가 이만큼 안이면 같은 레이저 선
EDGE_FACE_UP = 18.0       # 판 앞쪽 옆면의 선은 세운판 선과 기울기가 비슷하다. 이만큼(°) 넘게 일어서면 판 윗면으로 본다 예시
EDGE_FACE_N = 25          # 그렇게 일어선 채 이만큼(점 수)은 이어져야 한다
JOIN_ROOT_MM = 8.0        # 끊긴 선의 짝을 찾을 때, 마커로 본 '두 판이 만나는 선'을 위아래로 이만큼까지 옮겨 본다
JOIN_PX = 2.0             # 두 선이 만나는 선 위에서 이만큼(mm) 안에서 만나야 짝으로 본다 예시
JOIN_FAR_MM = 12.0        # 만나는 선에서 이만큼(사진 mm) 위까지 비드가 있을 수 있다고 보고 빛을 이어 본다 예시
JOIN_OUT_MM = 4.0         # 비드 겉면이 두 끝을 이은 선에서 바깥으로 나올 수 있다고 보는 양 예시
SHORT_SHARE = 0.15        # 마커 한 변의 이만큼(사진 px, 최대 80)보다 짧게 따라간 선은 버린다
JOIN_TRY = 3              # 서로 다른 짝짓기를 이만큼까지 견줘 본다
ROOT_MIN_LINES = 3        # 두 판이 만나는 선을 레이저로 다시 맞출 때 필요한 레이저 선 수
ROOT_PX = 8.0             # 만나는 선에서 이만큼(px) 안에 드는 선만 쓴다
ROOT_TILT_MAX = 4.2       # 마커로 본 판을 이보다 많이(°) 기울여야 레이저와 맞으면 값을 내지 않는다 예시
                          # (잘 맞은 사진은 4.0° 까지, 마커를 비뚤게 붙인 사진·실습장 사진·레이저를 정면에서 비춘 사진은 4.4° 부터)
EDGE_IN_MM = 0.8          # 세운판 비드 끝을 밝기 경계로 다시 볼 때 레이저로 찾은 자리에서 안쪽으로 보는 거리
EDGE_OUT_MM = 2.5         # 바깥쪽(판 쪽)으로 보는 거리
EDGE_WIN_MM = 1.2         # 경계 양쪽에서 밝기를 평균 내는 길이
EDGE_MIN = 12.0           # 판보다 비드가 이만큼(0~255) 넘게 밝아야 경계로 본다 예시
EDGE_REL = 0.10           # 두 밝기 합에 대한 차이 비율도 이만큼은 넘어야 한다 예시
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


def _own_web(P, nf, tilt=None):
    """따라간 선 P 의 비드 위쪽(세운판)에서 가장 길게 곧은 부분을 찾아 세운판 쪽 직선을 맞춘다. 못 믿을 선이면 None.
    사진 전체에서 따로 찾은 직선(_web_lines)과 짝지으면 옆 선과 이어지는 일이 많다 (박사 2026-12-25 "추천대로").
    tilt: 세운판 선들의 기울기 가운데값."""
    Q = P[nf:]
    n = len(Q)
    best = None
    for w in (60, 120, 240, 400):
        for i in range(20, n - w, max(5, n // 60)):
            a = (Q[i + w, 0] - Q[i, 0]) / (Q[i + w, 1] - Q[i, 1])
            if tilt is not None and abs(np.arctan(a) - np.arctan(tilt)) > np.radians(OWN_TILT):
                continue
            r = np.abs(Q[:, 0] - Q[i, 0] - a * (Q[:, 1] - Q[i, 1])) / np.hypot(1, a)
            sc = float(np.maximum(0, 1 - r / 2.0).sum())
            if best is None or sc > best[0]:
                best = (sc, r < 2.0)
    if best is None or best[1].sum() < 60:
        return None
    # 비드에서 드문드문 스친 점은 빼고, 빽빽한 부분만
    g = np.where(best[1] & (np.convolve(best[1].astype(float), np.ones(21) / 21, "same") > 0.8))[0]
    if len(g) < OWN_MIN_PX:
        return None
    N = Q[g[:OWN_NEAR_PX]]
    k = _linefit(N)
    for _ in range(2):
        r = np.abs(_dist(k, N))
        keep = r < max(0.8, 2.5 * np.median(r))
        if keep.sum() < 30:
            return None
        k = _linefit(N[keep])
    return k if np.median(np.abs(_dist(k, N))) < 1.0 else None


def _same_line(P, R):
    """따라간 두 선이 같은 레이저 선인지 (같은 높이에서 가로 자리를 견준다)."""
    lo, hi = max(P[-1, 1], R[-1, 1]), min(P[0, 1], R[0, 1])
    if hi - lo <= 40:
        return False
    y = np.linspace(lo, hi, 9)
    x = [np.interp(y, q[::-1, 1], q[::-1, 0]) for q in (P, R)]
    return bool(np.median(np.abs(x[0] - x[1])) < SAME_PX)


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


# ---------- 끊긴 선 잇기 ----------
def _skip_edge(P, tilt):
    """아래판이 좁게 보이면 레이저 선을 찾기 시작한 자리가 판 앞쪽 옆면일 때가 있다. 옆면은 세운판과 나란해서 선도 세운판 선과
    비슷하게 누워 있다. 처음이 그렇게 누웠다가 뚜렷이 일어서는 선은, 일어선 곳(판 윗면)부터만 남긴다."""
    if tilt is None or len(P) < EDGE_FACE_N + 30:
        return P
    P = _skip_start(P)
    n = min(len(P), 260)
    w = 12
    ty = np.degrees(np.arctan(tilt))
    a = np.full(n, np.nan)
    for i in range(w, n - w):
        a[i] = np.degrees(np.arctan((P[i + w, 0] - P[i - w, 0]) / (P[i + w, 1] - P[i - w, 1])))
    d = np.sign(ty) * (ty - a)          # 세운판 선보다 얼마나 일어서 있나 (°)
    up = d > EDGE_FACE_UP
    if not np.nanmedian(d[w:w + 15]) < EDGE_FACE_UP - 5:
        return P
    run = 0
    for i in range(w, n - w):
        run = run + 1 if up[i] else 0
        if run >= EDGE_FACE_N:
            i0 = i - run + 1
            j = i
            while j + 1 < n - w and up[j + 1]:
                j += 1
            # 꺾인 곳 = 옆면 직선과 윗면 직선이 만나는 높이
            k1, k2 = _linefit(P[:max(10, i0 - w)]), _linefit(P[i0 + w // 2:j + 1])
            y = (k2[1] - k1[1]) / (k1[0] - k2[0]) if abs(k1[0] - k2[0]) > 0.05 else P[i0, 1]
            m = int(np.searchsorted(-P[:, 1], -y)) if P[j, 1] < y < P[0, 1] else i0
            return _skip_start(P[m + 3:])
    return P


def _skip_start(P, n=12):
    """맨 앞 몇 점이 옆면·판 모서리에 걸쳐 있으면(뒤따르는 직선에서 벗어나면) 그 점들을 뺀다."""
    if len(P) < n + 40:
        return P
    r = np.abs(_dist(_linefit(P[n:n + 28]), P[:n]))
    bad = np.where(r > 2.0)[0]
    return P[bad[-1] + 1:] if r[0] > 4.0 else P


def _marker_root(n1, t1, n2, t2, Km):
    """마커로 본 두 판이 만나는 선의 사진 속 직선 (기울기, 절편)."""
    X0 = np.linalg.lstsq(np.array([n1, n2]), np.array([n1 @ t1 - MARKER_T_MM, n2 @ t2 - MARKER_T_MM]), rcond=None)[0]
    D = np.cross(n1, n2)
    ln = np.cross(Km @ X0, Km @ (X0 + 30 * D / np.linalg.norm(D)))
    return (-ln[0] / ln[1], -ln[2] / ln[1]) if abs(ln[1]) > 1e-9 else None


def _cross_x(k, root):
    """사진 속 직선 x = a*y + b 가 만나는 선 y = r0*x + r1 을 지나는 x 자리."""
    a, b = k
    r0, r1 = root
    return (a * r1 + b) / (1 - a * r0)


def _match(lows, ups, own, root, xa, xb, pxmm):
    """아래판 선과 세운판 선의 짝. 같은 레이저 선이면 두 직선이 '두 판이 만나는 선' 위의 한 점에서 만난다.
    마커로 본 만나는 선은 몇 mm 어긋나 있으므로 양 끝 높이를 조금씩 옮겨 보며 가장 많이 맞는 자리를 고른다.
    own: 이미 끝까지 따라간 선들의 (아래판 직선, 세운판 직선).
    레이저 선은 간격이 고르므로 한 칸씩 밀린 짝도 그럴듯해 보인다. 그래서 서로 다른 짝짓기를 좋은 순서로 JOIN_TRY 개까지 돌려준다.
    돌려주는 값: [{아래판 번호: 세운판 번호}, ...]."""
    e = np.arange(-JOIN_ROOT_MM, JOIN_ROOT_MM + 1e-6, 0.25) * pxmm
    E1, E2 = (v.ravel() for v in np.meshgrid(e, e))
    r0 = root[0] + (E2 - E1) / (xb - xa)
    r1 = root[1] + E1 - (E2 - E1) / (xb - xa) * xa
    f = lambda ks: np.array([(a * r1 + b) / (1 - a * r0) for a, b in ks])     # 선 × 자리
    L, U = f(lows), f(ups)
    cap = JOIN_PX * pxmm
    D = np.abs(L[:, None] - U[None])
    sc = np.minimum(D.min(1), cap).sum(0)
    if own:
        A, B = f([o[0] for o in own]), f([o[1] for o in own])
        sc = sc + np.minimum(np.abs(A - B), cap).sum(0)
    sc = sc / cap + 0.15 * (np.hypot(E1, E2) / (JOIN_ROOT_MM * pxmm)) ** 2
    J = D.argmin(1)                                     # 선 × 자리
    J = np.where(np.take_along_axis(D, J[:, None], 1)[:, 0] < cap, J, -1)
    out, left = [], np.ones(len(sc), bool)
    while left.any() and len(out) < JOIN_TRY:
        g = int(np.argmin(np.where(left, sc, np.inf)))
        near = {}
        for i, j in enumerate(J[:, g]):
            if j >= 0 and int(np.argmin(D[:, j, g])) == i:
                near[i] = int(j)
        if not near:
            break
        out.append(near)
        i = np.array(sorted(near))
        left &= (J[i] == J[i, g][:, None]).sum(0) < len(i) / 2     # 짝이 절반 넘게 다른 자리만 남긴다
    return out


def _bridge(G, kf, kw, y0, y1, thr, out):
    """아래판 선 끝(y0)에서 세운판 선(y1)까지, 비드 위에 남은 빛을 가장 많이 지나는 길. 빛이 없는 줄은 건너뛴다.
    비드는 구석을 메운 것이라 두 직선의 바깥(구석의 반대쪽)에만 있다. 아래 끝과 위 끝을 이은 선보다 out(px) 넘게 나온 곳도 보지 않는다.
    돌려주는 값: 빛이 있는 점들 (아래 → 위), 한 줄 평균 점수(1 이면 끝까지 밝은 빛을 매끈하게 따라감, 끊기거나 옆 선으로 건너뛰면 낮다)."""
    ys = np.arange(y0, y1 - 1, -1)
    if len(ys) < 20:
        return None, 0.0
    xf, xw = np.polyval(kf, ys), np.polyval(kw, ys)
    ch = np.interp(ys, [ys[-1], ys[0]], [xw[-1], xf[0]])
    if kw[0] > kf[0]:      # 구석이 오른쪽
        lo, hi = np.minimum(ch - out, np.minimum(xf, xw) - 12), np.minimum(xf, xw) + 12
    else:
        lo, hi = np.maximum(xf, xw) - 12, np.maximum(ch + out, np.maximum(xf, xw) + 12)
    x0, x1 = max(0, int(lo.min())), min(G.shape[1], int(hi.max()) + 1)
    if x1 - x0 < 10:
        return None, 0.0
    X = np.arange(x0, x1)
    s1, s2 = sorted((-kf[0], -kw[0]))      # 한 줄 올라갈 때 가로로 움직이는 양
    dx = np.arange(int(np.floor(s1)) - 2, int(np.ceil(s2)) + 3)
    pen = 0.25 * np.maximum(0, np.maximum(s1 - dx, dx - s2)) + 0.02 * np.abs(dx - (s1 + s2) / 2)
    n = len(X)
    big = 1e6
    C = np.where(np.abs(X - xf[0]) <= 3, 0.0, big)
    back = np.zeros((len(ys), n), np.int8)
    pad = int(max(abs(dx[0]), abs(dx[-1])))
    for i in range(1, len(ys)):
        Q = np.pad(C, pad, constant_values=big)
        T = np.stack([Q[pad - d:pad - d + n] + p for d, p in zip(dx, pen)])
        b = T.argmin(0)
        back[i] = b
        r = np.minimum(G[ys[i], x0:x1] / thr, 2.0) / 2.0
        C = T[b, np.arange(n)] + 1.0 - r + np.where((X < lo[i]) | (X > hi[i]), 3.0, 0.0)
    end = np.abs(X - xw[-1]) <= 3
    if not end.any() or C[end].min() >= big:
        return None, 0.0
    k = int(np.where(end)[0][np.argmin(C[end])])
    path = np.empty(len(ys), int)
    for i in range(len(ys) - 1, -1, -1):
        path[i] = k
        if i:
            k -= int(dx[back[i, k]])
    pts = []
    for y, xx in zip(ys, path + x0):
        x, m = _subpix(G[y], xx, 3)
        if x is not None and m >= thr:
            pts.append((x, y))
    return np.array(pts, float).reshape(-1, 2), 1.0 - float(C[end].min()) / len(ys)


def _refine_up(G, kw, ya, yb, thr):
    """세운판 직선을 ya(아래)~yb(위) 사이의 빛 점으로 다시 맞춘다. (직선, 점들) 또는 (None, None)."""
    P = []
    for y in range(int(ya), int(yb), -1):
        x, m = _subpix(G[y], np.polyval(kw, y), 8)
        if x is not None and m >= thr:
            P.append((x, y))
    if len(P) < 40:
        return None, None
    P = np.array(P, float)
    k = np.asarray(kw, float)
    for lim in (8.0, 3.0, 2.0):
        r = np.abs(_dist(k, P))
        if (r < lim).sum() < 40:
            return None, None
        k = _linefit(P[r < lim])
    return k, P[np.abs(_dist(k, P)) < 2.0]


# ---------- 두 판이 만나는 선 ----------
def _root_line(lines):
    """레이저 선마다 (아래판 위 직선)과 (세운판 위 직선)이 만나는 점은 모두 두 판이 만나는 선 위에 있다.
    그 점들을 지나는 사진 속 직선 (기울기, 절편, 왼쪽 x, 오른쪽 x). 점이 모자라면 None."""
    P = []
    for (a1, b1), (a2, b2) in lines:
        if abs(a1 - a2) >= 0.1:
            y = (b2 - b1) / (a1 - a2)
            P.append((a1 * y + b1, y))
    if len(P) < ROOT_MIN_LINES:
        return None
    P = np.array(P)
    best = None
    for i in range(len(P)):
        for j in range(i + 1, len(P)):
            dx = P[j, 0] - P[i, 0]
            if abs(dx) < 60:
                continue
            a = (P[j, 1] - P[i, 1]) / dx
            if abs(a) > 0.35:
                continue
            r = np.abs(P[:, 1] - P[i, 1] - a * (P[:, 0] - P[i, 0]))
            sc = float(np.minimum(r, ROOT_PX).sum())
            if best is None or sc < best[0]:
                best = (sc, r < ROOT_PX)
    if best is None or best[1].sum() < ROOT_MIN_LINES:
        return None
    G = P[best[1]]
    a, b = np.polyfit(G[:, 0], G[:, 1], 1)
    return float(a), float(b), float(G[:, 0].min()), float(G[:, 0].max())


def _refine_planes(n1, t1, n2, t2, Km, root):
    """마커가 판에 1~3° 떠서 붙거나 모서리가 조금 어긋나면, 마커만으로 구한 판은 비드 자리에서 몇 mm 틀어진다.
    두 판이 만나는 선이 레이저로 본 선(root)과 겹치도록 두 판의 기울기·높이를 조금씩만 고친다
    (기울기 1.5°, 높이 0.7mm, 만나는 선 2px, 두 판 사이 90° ± 2° 를 한 단위로 본 최소제곱). 너무 많이 고쳐야 하면 None."""
    a, b, xa, xb = root
    ends = np.array([[xa, a * xa + b, 1.0], [xb, a * xb + b, 1.0]])
    st = np.radians(1.5)
    base = []
    for n in (n1, n2):
        u = np.cross(n, [1.0, 0.0, 0.0])
        u /= np.linalg.norm(u)
        base.append((u, np.cross(n, u)))

    def planes(q):   # q: 판마다 기울기 2개(1.5° 단위), 높이(0.7mm 단위)
        out = []
        for n, t, (u, v), (p, r, h) in ((n1, t1, base[0], q[:3]), (n2, t2, base[1], q[3:])):
            m = n + st * (p * u + r * v)
            out += [m / np.linalg.norm(m), t + 0.7 * h * n]
        return out

    def res(q):
        N1, c1, N2, c2 = planes(q)
        X0 = np.linalg.lstsq(np.array([N1, N2]), np.array([N1 @ c1 - MARKER_T_MM, N2 @ c2 - MARKER_T_MM]), rcond=None)[0]
        D = np.cross(N1, N2)
        ln = np.cross(Km @ X0, Km @ (X0 + 30 * D / np.linalg.norm(D)))
        ang = np.degrees(np.arcsin(np.clip(N1 @ N2, -1, 1)))
        return np.r_[q, ends @ (ln / np.hypot(ln[0], ln[1])) / 2.0, ang / 2.0]

    q = np.zeros(6)
    r = res(q)
    lam = 1e-3
    for _ in range(30):
        J = np.array([(res(q + d) - res(q - d)) / 2e-4 for d in np.eye(6) * 1e-4]).T
        H, g = J.T @ J, J.T @ r
        for _ in range(8):
            dq = np.linalg.solve(H + lam * np.diag(np.diag(H)), -g)
            r2 = res(q + dq)
            if r2 @ r2 < r @ r:
                break
            lam *= 10
        else:
            break
        gain = r @ r - r2 @ r2
        q, r, lam = q + dq, r2, max(lam / 10, 1e-9)
        if gain < 1e-8 * (1 + r @ r):
            break
    if not np.all(np.isfinite(q)) or max(np.hypot(q[0], q[1]), np.hypot(q[3], q[4])) * 1.5 > ROOT_TILT_MAX:
        return None
    return planes(q)


def _join(G, W, rest, own, root, m1, m2, ytop, thr):
    """비드 위에서 끊긴 레이저 선(rest)을 세운판에서 따로 찾은 선(W)과 이어 준다 (박사 2026-12-27 "응, 시작해").
    번쩍이거나 울퉁불퉁한 비드에서는 선이 비드 위에서 끊겨 세운판까지 따라가지 못한다."""
    if not W or not rest:
        return []
    pxmm = float(np.mean([np.linalg.norm(m - np.roll(m, 1, 0), axis=1).mean() for m in (m1, m2)])) / MARKER_MM
    done = {}

    def link(i, j):
        """아래판 선 i 와 세운판 선 j 를 비드 위의 빛으로 잇는다 → (점수, 이은 선)."""
        if (i, j) not in done:
            xr, P, kf, nf = rest[i]
            done[i, j] = (0.0, None)
            yr = root[0] * _cross_x(W[j], root) + root[1]
            yb = int(yr - JOIN_FAR_MM * pxmm)          # 비드가 끝나고 판만 남는 높이
            kw, wp = _refine_up(G, W[j], yb, max(ytop, yb - 25 * pxmm), thr)
            if kw is None or abs(kw[0] - kf[0]) < 0.3:
                return done[i, j]
            n0 = max(10, min(nf, len(P)) - 5)
            y0 = int(P[n0 - 1, 1]) - 1
            B, sc = _bridge(G, kf, kw, y0, yb, thr, JOIN_OUT_MM * pxmm)
            if B is not None and len(B) >= 20:
                done[i, j] = (max(sc, 0.0), (xr, j, np.vstack([P[:n0], B, wp[wp[:, 1] < yb]]), kf, min(nf, n0), kw))
        return done[i, j]

    pair = {}
    if root is not None:   # 한 칸 밀린 짝은 비드 위에 이어 줄 빛이 없다 → 빛이 가장 많이 이어지는 짝짓기
        tries = _match([r[2] for r in rest], W, [(o[3], o[5]) for o in own], root,
                       float(m1[:, 0].min()), float(m2[:, 0].max()), pxmm)
        if tries:
            pair = max(tries, key=lambda t: sum(link(i, j)[0] for i, j in t.items()))
    out = []
    for i, (xr, P, kf, nf) in enumerate(rest):
        de = [abs(_dist(kw, P[-1:])[0]) for kw in W]
        j0 = int(np.argmin(de))
        j = pair.get(i)
        if de[j0] <= 10 and j in (None, j0):   # 따라간 선이 세운판 선에 닿아서 끝났다 (점점이 끊긴 세운판 선)
            kw, wp = _refine_web(G, W[j0], int(P[-1, 1]), ytop, thr, P[nf:])
            if kw is not None:
                out.append((xr, j0, np.vstack([P, wp]), kf, nf, kw))
                continue
        if j is not None and link(i, j)[1] is not None:
            out.append(link(i, j)[1])
    return out


def _sections(img, Km, m1, m2, must_fit=False):
    """레이저 선마다 단면 (hF: 아래판 위 높이, hW: 세운판에서 거리) 목록.
    must_fit: 두 판을 레이저로 본 구석에 맞출 수 없으면 빈 목록 (초광각: 카메라 값이 그 사진에 맞지 않는다는 뜻).
    판을 ROOT_TILT_MAX 보다 많이 기울여야 맞으면 None."""
    Ki = np.linalg.inv(Km)
    G = _greenness(img)
    ys = int(m1[:, 1].mean() - 130)
    x_lo = int(m1[:, 0].max() + 20)
    x_hi = int(min(m2[:, 0].max(), G.shape[1] - 20))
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
    short = min(80, SHORT_SHARE * np.linalg.norm(m1 - np.roll(m1, 1, 0), axis=1).mean())
    for x, yy in seeds:
        if any(abs(x - b[3]) < 6 and abs(yy - b[4]) < 6 for b in best):
            continue
        P = _trace(G, x, yy, thr * 0.5, max(50, yy - 1500))
        if len(P) < short:
            continue
        kf, nf = _flange_line(P)
        xr = float(np.polyval(kf, ys))
        if any(abs(b[0] - xr) < 20 for b in best):
            continue
        k = next((i for i, b in enumerate(best) if _same_line(P, b[1])), None)
        if k is None:
            best.append([xr, P, (kf, nf), x, yy])
        elif len(P) > len(best[k][1]):   # 같은 선이면 길게 따라간 쪽
            best[k] = [xr, P, (kf, nf), x, yy]
    tilt = float(np.median([kw[0] for kw in W])) if W else None
    n1, t1 = _pose(m1, Km)
    n2, t2 = _pose(m2, Km)
    lines, rest = [], []
    for xr, P, (kf, nf), _x, _y in best:
        P2 = _skip_edge(P, tilt)
        if len(P2) != len(P):
            if len(P2) < 40:
                continue
            P = P2
            kf, nf = _flange_line(P)
            xr = float(np.polyval(kf, ys))
        kw = _own_web(P, nf, tilt)
        if kw is not None and abs(kw[0] - kf[0]) >= 0.3:   # 두 판의 선은 뚜렷이 꺾인다
            lines.append((xr, -1, P, kf, nf, kw))
        else:
            rest.append((xr, P, kf, nf))
    joined = _join(G, W, rest, lines, _marker_root(n1, t1, n2, t2, Km), m1, m2, ytop, thr * 0.5)
    # 비드 위에서부터 따라가기 시작한 선은 아래판이 없다. 같은 세운판 선을 아래판부터 이은 것이 있으면 그쪽만 쓴다
    lines = [a for a in lines if not any(b[2][0, 1] > a[2][0, 1] + 30 and abs(np.polyval(a[5], ybot) - np.polyval(b[5], ybot)) < SAME_PX
                                         for b in joined)] + joined
    root = _root_line([(ln[3], ln[5]) for ln in lines])
    fit = _refine_planes(n1, t1, n2, t2, Km, root) if root else None
    if fit is None and root:   # 마커가 판에서 떠 있거나 비뚤게 붙었거나, 카메라 값이 사진과 맞지 않는다
        return None
    if fit is None and must_fit:
        return []
    n1, t1, n2, t2 = fit or (n1, t1, n2, t2)
    d1m = -n1 @ t1
    d2 = -n2 @ (t2 - MARKER_T_MM * n2)
    slope = root[0] if root else 0.0
    along = np.cross(n1, n2)   # 비드 길이 방향 (사진 왼쪽 → 오른쪽)
    along /= np.linalg.norm(along) * (1 if along[0] >= 0 else -1)
    cands = []
    for xr, j, Q, kf, nf, kw in lines:
        nPf = _bp_plane(Km, _hline(kf))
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
        cands.append(dict(x=xr, j=j, X=X, dF0=dF0, Q=Q))
    del G
    if len(cands) < 2:
        return []
    xs = [c["x"] for c in cands]
    offs = [c["dF0"] - d1m for c in cands]
    res = _plane_res(xs, offs)
    out = []
    for c, o, r in zip(cands, offs, res):
        out.append(dict(x=c["x"], j=c["j"], off=float(o), res=float(r), s=c["X"] @ along,
                        hF=c["X"] @ n1 + c["dF0"], hW=c["X"] @ n2 + d2, Q=c["Q"], slope=slope))
    return sorted(out, key=lambda c: c["x"])


# ---------- 단면 하나 재기 ----------
# 토우(비드 끝) 찾기: 판 바깥쪽 20% 를 판으로 보고, 바깥에서 안으로 가며 판에서 t 이상 떨어진 칸이 K 칸 이어지는 첫 곳.
# t = max(0.3mm, 판 부분 흔들림 × 4). 다시 저장한 사진(JPEG 화질)에도 흔들리지 않게 (박사 2026-12-16 점검)
TOE_T_MIN = 0.3
TOE_K = 6
TOE_SIG = 4.0
TOE_SURE_MM = 1.0   # 판에서 이만큼 솟으면 틀림없이 비드
TOE_FAR_MM = 2.5    # 두 방법의 비드 끝이 이만큼 넘게 다르면 틀림없는 비드에 이어진 쪽을 쓴다 예시
RES_MAX = 1.5      # 아래판 평면에서 이만큼(mm) 넘게 벗어난 단면은 버림
THROAT_WIN_MM = 1.0  # 목두께를 볼 때 비드 겉면을 고르는 길이 (예시: 0.5~2mm 로 바꿔도 결과 차이가 거의 없다)
GAP_MM = 1.0       # 단면 점 사이가 이만큼 넘게 벌어지면 레이저 빛이 없던 자리 (앱 형상 그림의 점선과 같은 값)
DRAW_WIN_MM = 0.8  # 형상 그림에서 잔 떨림을 고르는 길이 (값을 재는 데는 쓰지 않는다)
REP_GAP = 0.3      # 형상 그림에 쓸 단면을 고를 때 끊긴 길이를 얼마나 싫어하는지 예시
TN_WIN = 1.5       # 두 각장 삼각형 목두께가 잰 목두께와 이만큼 넘게 다르면 토우를 잘못 찾은 단면


def _median7(r):
    p = np.pad(r, 3, mode="edge")
    return np.median(np.lib.stride_tricks.sliding_window_view(p, 7), axis=1)


def _run_start(above):
    """TOE_K 칸 이어지는 첫 곳."""
    run = 0
    for i, a in enumerate(above):
        run = run + 1 if a else 0
        if run >= TOE_K:
            return i - TOE_K + 1
    return None


def _side(r, nb, pos=None):
    s = _median7(r)
    b = s[:nb]
    off = float(np.median(b))
    sig = 1.4826 * float(np.median(np.abs(b - off)))
    t = max(TOE_T_MIN, TOE_SIG * sig)
    above = (s - off) > t
    i0 = _run_start(above)
    if i0 is None:
        return None, off
    # 판이 조금 휘어 0.3mm 남짓 뜬 자리를 비드 끝으로 보지 않게, 비드가 뚜렷이 솟은 곳에서 거꾸로 내려와 다시 확인한다
    k = _run_start((s - off) > TOE_SURE_MM)
    if k is not None and pos is not None:
        while k > 0 and above[k - 1]:
            k -= 1
        if abs(pos[k] - pos[i0]) > TOE_FAR_MM:
            i0 = k
    return i0, off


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
    i0, offF = _side(hF, min(nbF, n // 2), hW)
    j, offW = _side(hW[::-1], min(nbW, n // 2), hF[::-1])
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
    return dict(z1=z1, z2=z2, throat=throat, conv=_convex(S, z1, z2), pts=S, i0=i0, F=F, W=W)


def _convex(S, z1, z2):
    """두 비드 끝을 잇는 직선에서 비드가 바깥으로 가장 많이 나온 높이 (mm)."""
    A = np.array([z1, 0.0])
    cv = np.array([-z1, z2])
    nrm = np.array([cv[1], -cv[0]]) / np.linalg.norm(cv)
    if nrm @ (-A) > 0:
        nrm = -nrm
    return float(((S - A) @ nrm).max())


def _throats(S, z1, z2):
    """단면 하나의 목두께: (실제, 유효, 유효 목두께를 잰 자리 [아래판 쪽, 세운판 쪽]) (mm).
    실제 = 두 판이 만나는 구석에서 비드 겉면까지 가장 짧은 거리.
    유효 = 볼록한 부분(두 비드 끝을 이은 선의 바깥)을 뺀 겉면까지 가장 짧은 거리 (AWS A3.0 의 유효 목두께 뜻, 박사 2026-12-25).
      볼록한 부분을 빼면 그 자리의 겉면은 두 끝을 이은 선이므로, 실제 값과 '구석에서 그 선까지 거리' 가운데 작은 쪽과 같다.
    45° 선 하나로 재면 부등각장 비드는 가장 얇은 곳을 비켜 가서 크게 나온다 (박사 시편 2·9·10번).
    점 하나가 튄 자리에 끌려가지 않게, 비드 겉면을 따라 THROAT_WIN_MM 길이마다 가운데값으로 고른 뒤 가장 작은 곳을 본다."""
    S = np.asarray(S, float)
    r = np.hypot(S[:, 0], S[:, 1])
    n2 = z1 * z1 + z2 * z2
    chord = z1 * z2 / np.sqrt(n2)
    foot = np.array([z1 * z2 * z2, z1 * z1 * z2]) / n2
    if len(r) < 5:
        q, sm = r, S
    else:
        k = np.ones(5) / 5
        sm = np.c_[np.convolve(np.pad(S[:, 0], 2, mode="edge"), k, "valid"), np.convolve(np.pad(S[:, 1], 2, mode="edge"), k, "valid")]
        d = np.r_[0.0, np.cumsum(np.hypot(*np.diff(sm, axis=0).T))]
        h = THROAT_WIN_MM / 2
        lo, hi = np.searchsorted(d, d - h), np.searchsorted(d, d + h, "right")
        q = np.array([np.median(r[a:b]) for a, b in zip(lo, hi)])
        ok = (d >= h) & (d <= d[-1] - h)
        if ok.any():
            q = np.where(ok, q, np.inf)
    i = int(np.argmin(q))
    act = float(q[i])
    if act >= chord:
        return act, float(chord), foot
    return act, act, sm[i] * act / max(float(np.hypot(*sm[i])), 1e-6)


def _web_edge(red, Q, m, slope):
    """세운판 쪽 비드 끝을 판(어두운 흑피)과 비드(밝은 금속)의 밝기 경계로 다시 찾는다.
    비드 끝은 아주 얇게 퍼지거나 살짝 파여서, 레이저 높이만 보면 끝보다 1~2mm 안쪽에서 멈춘다 (박사 시편 8·9·10번).
    레이저로 찾은 자리 가까이에 뚜렷한 경계가 있을 때만 그 자리를 돌려주고, 아니면 None."""
    i0, F = m["i0"], m["F"]
    o = i0 + np.argsort(F[i0:], kind="stable")
    st = 0.05
    n = int(round(EDGE_WIN_MM / st))
    h = np.arange(max(1.0, m["z2"] - EDGE_IN_MM - EDGE_WIN_MM), m["z2"] + EDGE_OUT_MM + EDGE_WIN_MM, st)
    if len(h) < 2 * n + 5 or h[-1] > F[o[-1]]:
        return None
    x, y = np.interp(h, F[o], Q[o, 0]), np.interp(h, F[o], Q[o, 1])
    off = np.array([a for a in range(-46, 47, 4) if abs(a) >= 18], float)   # 레이저 빛을 피해 선 양옆만 본다
    V = cv2.remap(red, (x[None] + off[:, None]).astype(np.float32), (y[None] + off[:, None] * slope).astype(np.float32),
                  cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    c = np.r_[0.0, np.cumsum(np.median(V.astype(np.float64), axis=0))]
    i = np.arange(n, len(h) - n)
    bead, plate = (c[i] - c[i - n]) / n, (c[i + n] - c[i]) / n
    k = int(np.argmax(bead - plate))
    d = bead[k] - plate[k]
    if k in (0, len(i) - 1) or d < EDGE_MIN or d < EDGE_REL * (bead[k] + plate[k]):
        return None
    return float(h[i[k]])


def _rob(v):
    v = np.asarray(v, float)
    m = np.median(v)
    s = max(0.5, 1.4826 * float(np.median(np.abs(v - m))))
    keep = np.abs(v - m) <= 2.5 * s
    return float(np.median(v[keep])), keep


def _pick(ls):
    """믿을 만한 단면만 남김: 판 평면에 맞고, 목두께가 무리와 같고, 두 각장이 목두께와 맞는 것."""
    flat = [m for m in ls if m and abs(m.get("res", 0.0)) < RES_MAX]
    ls, t = _pick45([m for m in flat if m["throat"] == m["throat"]])
    if len(ls) >= max(3, len(flat) / 2):
        return ls, t
    # 울퉁불퉁하게 솟은 비드는 45° 자리의 겉면 높이가 줄마다 크게 달라 멀쩡한 단면이 거의 다 빠진다.
    # 그럴 때는 볼록한 부분을 뺀 목두께(두 비드 끝으로 정해진다)로 견준다
    te = [_throats(m["pts"], m["z1"], m["z2"])[1] for m in flat]
    if len(te) >= 3:
        t2 = _rob(te)[0]
        ok = [m for m, v in zip(flat, te) if abs(v - t2) <= 1.0 and max(m["z1"], m["z2"]) <= 3.0 * v]
        if len(ok) >= 3 and len(ok) > len(ls):
            return ok, t2
    return ls, t


def _pick45(ls):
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


def _gap_mm(S):
    """단면 점들 사이가 GAP_MM 넘게 끊긴 길이의 합 (mm)."""
    d = np.hypot(*np.diff(np.asarray(S, float), axis=0).T)
    return float(d[d > GAP_MM].sum())


def _draw_pts(S, n=60):
    """형상 그림에 쓸 단면 점: 끊긴 자리 사이마다 잔 떨림을 고르고(DRAW_WIN_MM), 겉면을 따라 같은 간격으로 뽑는다.
    끊긴 자리는 메우지 않는다. 앱은 GAP_MM 넘게 떨어진 두 점 사이를 점선으로 그린다."""
    S = np.asarray(S, float)
    d = np.hypot(*np.diff(S, axis=0).T)
    runs = np.split(S, np.where(d > GAP_MM)[0] + 1)
    step = max(0.15, float(d[d <= GAP_MM].sum()) / max(1, n - 2 * len(runs)))
    out = []
    for R in runs:
        if len(R) < 3:
            out.append(R)
            continue
        c = np.r_[0.0, np.cumsum(np.hypot(*np.diff(R, axis=0).T))]
        t = np.linspace(0, c[-1], max(2, int(round(c[-1] / step)) + 1))
        Q = []
        for v in t:   # 양 끝에서는 창을 좁혀 끝점을 그대로 둔다
            h = min(DRAW_WIN_MM / 2, v, c[-1] - v)
            k = np.abs(c - v) <= h + 1e-9
            Q.append(R[k].mean(0) if k.sum() >= 3 else [np.interp(v, c, R[:, 0]), np.interp(v, c, R[:, 1])])
        out.append(np.array(Q))
    return np.vstack(out)


# ---------- 사진 1장 ----------
def _uw_center(orient, w, h):
    """초광각 렌즈 한가운데의 어긋남을 사진이 돌아간 방향에 맞춘다. orient: 사진 정보의 방향 값 (1·3 가로, 6·8 세로).
    방향을 모르거나 사진 모양과 맞지 않으면 가로는 1, 세로는 6(보통 세로로 든 모양)으로 본다."""
    x, y = ULTRAWIDE_CENTER
    if w >= h:
        return (-x, -y) if orient == 3 else (x, y)
    return (y, -x) if orient == 8 else (-y, x)


def analyze(img, focal35=None, orient=None):
    """필렛 사진 1장 분석. img 는 원본(BGR). focal35 는 휴대폰 사진 정보의 35mm 환산 초점거리(없으면 None).
    orient 는 사진 정보의 방향 값(1·3·6·8, 모르면 None). 초광각에서만 쓴다.

    돌려주는 값 (기록의 result.fillet):
      status: ok | retake(마커·레이저 선을 못 찾음) | error
      reason: markers | lines | error
      lens: main | ultrawide | unknown
      leg_flange, leg_web, leg_diff: 아래판·세운판 각장, 차이 (mm)
      throat, throat_actual: 유효 목두께(볼록한 부분을 뺀 가장 짧은 거리), 실제 목두께(볼록한 부분까지) (mm)
      throat_method: "effective" (이 칸이 없는 예전 기록의 throat 는 45° 선으로 잰 값)
      throat_normal, throat_short: 두 각장 삼각형 목두께, 모자란 양 (mm)
      convex, convex_limit, width: 볼록 높이, 볼록 한도, 비드 폭(토우~토우) (mm)
      unequal, concave, convex_over: 판정
      lines: 쓴 레이저 선 수
    """
    h, w = img.shape[:2]
    diag = float(np.hypot(w, h))
    lens = "unknown"
    cx = cy = 0.0   # 렌즈 한가운데가 사진 가운데에서 벗어난 양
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
        cx, cy = (v * diag / 5000.0 for v in _uw_center(orient, w, h))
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
    Km = np.array([[f, 0, w / 2 + cx - x0], [0, f, h / 2 + cy - y0], [0, 0, 1.0]])
    # 초광각은 휴대폰마다 잘라 내는 자리가 다를 수 있고, 진짜 0.6배로 찍어도 사진 정보가 같다.
    # 카메라 값이 틀리면 판을 15° 넘게 기울여야 맞는다(맞는 사진은 4° 아래) → 그런 사진은 값을 내지 않는다
    uw = lens == "ultrawide"
    secs = _sections(roi, Km, m1 - [x0, y0], m2 - [x0, y0], must_fit=uw)
    if secs is None:
        out.update(reason="lines", detail="tilt")   # 앱에는 '레이저 선' 안내가 나온다 (마커 안내 글은 앱 업데이트 때)
        return out
    red = cv2.GaussianBlur(roi[:, :, 2], (0, 0), 1.5)
    del roi
    gc.collect()
    ms = []
    for s in secs:
        m = measure_section(s["hF"], s["hW"])
        if m:
            m["res"] = s["res"]
            m["pos"] = float(s["s"][m["i0"]])   # 아래판 쪽 비드 끝이 비드 길이 방향으로 어디인지
            m["x"], m["off"] = s["x"], s["off"]
            m["Q"], m["slope"] = s["Q"], s["slope"]
            ms.append(m)
    # 평면 무리는 잴 수 있었던 단면끼리 다시 찾는다 (못 잰 선이 무리를 차지하면 좋은 단면을 버리게 됨: 시험 6-2·7-2·8-1)
    if len(ms) >= 2:
        for m, r in zip(ms, _plane_res([m["x"] for m in ms], [m["off"] for m in ms])):
            m["res"] = float(r)
    n_all = sum(abs(m["res"]) < RES_MAX for m in ms)
    ls, _t = _pick(ms)
    for m in ls:   # 세운판 쪽 비드 끝을 밝기 경계로 다시 맞춘다
        z = _web_edge(red, m["Q"], m, m["slope"])
        if z is not None:
            m["z2"] = z
            # 비드 윗면이 세운판 쪽 끝보다 높이 솟은 비드도 있다 → 마지막으로 그 높이를 넘는 자리까지가 비드 (3F 볼록 비드: 윗면이 잘렸다)
            k = np.where((np.arange(len(m["F"])) >= m["i0"]) & (m["F"] < z))[0]
            i1 = min(int(k[-1]) + 1, len(m["F"]) - 1) if len(k) else len(m["F"]) - 1
            m["pts"] = np.c_[m["W"][m["i0"]:i1 + 1], m["F"][m["i0"]:i1 + 1]]
            m["conv"] = _convex(m["pts"], m["z1"], z)
    del red
    if len(ls) >= 2:   # 각장도 서로 맞는 선만
        c1, c2 = _rob([m["z1"] for m in ls])[0], _rob([m["z2"] for m in ls])[0]
        ls = [m for m in ls if abs(m["z1"] - c1) <= AGREE_MM and abs(m["z2"] - c2) <= AGREE_MM]
    # 잰 단면은 많은데 몇 줄만 서로 맞으면 우연히 맞은 것일 수 있다 (1-4 밝게: 11줄 중 3줄, 세운판 3mm 틀림)
    if len(ls) < (MIN_LINES_UW if uw else MIN_LINES) or (len(ls) <= FEW_LINES and len(ls) < FEW_SHARE * n_all):
        out["reason"] = "lines"
        return out
    for m in ls:   # 선 고르기는 45° 값으로 하고(무리와 견주는 용도), 내는 값은 유효 목두께
        m["throat_act"], m["throat"], m["foot"] = _throats(m["pts"], m["z1"], m["z2"])
    z1 = _rob([m["z1"] for m in ls])[0]
    z2 = _rob([m["z2"] for m in ls])[0]
    throat = float(np.median([m["throat"] for m in ls]))
    actual = float(np.median([m["throat_act"] for m in ls]))
    tn = z1 * z2 / np.hypot(z1, z2)
    width = float(np.hypot(z1, z2))
    conv = float(np.median([m["conv"] for m in ls]))
    climit = min(CONVEX_MAX_MM, CONVEX_BASE_MM + CONVEX_K * width)
    short = tn - throat
    # 대표 단면 → 형상 탭 그림
    rep = min(ls, key=lambda m: abs(m["throat"] - throat) + abs(m["z1"] - z1) + abs(m["z2"] - z2) + REP_GAP * _gap_mm(m["pts"]))
    P = _draw_pts(rep["pts"])
    # 레이저 선 자리: 가장 왼쪽 선을 0 으로 본 거리 (예전에는 마커에서의 거리만 적어 왼쪽·오른쪽 선이 섞였다)
    lines = sorted(ls, key=lambda m: m["pos"])
    out.update({
        "status": "ok",
        "leg_flange": _r(z1), "leg_web": _r(z2), "leg_diff": _r(z1 - z2),
        "throat": _r(throat), "throat_actual": _r(actual), "throat_method": "effective",
        "throat_normal": _r(tn), "throat_short": _r(short),
        "convex": _r(max(conv, 0.0)), "convex_limit": _r(climit), "width": _r(width),
        "unequal": abs(z1 - z2) >= UNEQUAL_MM,
        "concave": bool(short >= CONCAVE_MM),
        "convex_over": conv > climit,
        "lines": len(ls),
        # 점수(scoring.py)·결과 화면이 쓰는 값
        "summary": {"leg_flange": _r(z1, 2), "leg_web": _r(z2, 2), "throat": _r(throat, 2), "throat_actual": _r(actual, 2),
                    "throats": [_r(m["throat"], 2) for m in ls], "convex": _r(max(conv, 0.0), 2), "width": _r(width, 2)},
        "per_line": [{"pos_mm": _r(m["pos"] - lines[0]["pos"]), "leg_flange": _r(m["z1"]), "leg_web": _r(m["z2"]), "throat": _r(m["throat"])}
                     for m in lines],
        "section": {"pts": [[_r(a), _r(b)] for a, b in P], "toe_flange": _r(rep["z1"]), "toe_web": _r(rep["z2"]),
                    "throat_pt": [_r(rep["foot"][0], 2), _r(rep["foot"][1], 2)]},
    })
    return out
