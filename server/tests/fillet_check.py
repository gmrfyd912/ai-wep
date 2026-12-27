"""평판 필렛 레이저 단면 시험 (박사 2026-12-16). 실제 시험 사진은 저장소에 넣지 않으므로 여기서는
틀이 맞는지만 본다: 마커 없는 사진 → 다시 찍기, 렌즈 값 읽기, 기준값(예시). 실행: python -m tests.fillet_check"""
import numpy as np

import fillet_score
import scoring
from engine import fillet

# 시험용 가짜 규정 세트 (실제 선급 숫자가 아니다)
FAKE_RS = {"name": "시험 세트", "manual": [
    {"name": "다리 길이 불균형 (필릿)", "joint": "fillet", "rule": "h ≤ 3mm + 0.1a", "formula": None},
    {"name": "과다 볼록 (필릿)", "joint": "fillet", "rule": "", "formula": {"base": 2.0, "coef": 0.1, "cap": 3.0}},
    {"name": "목두께 과다", "joint": "fillet", "rule": "h ≤ 2mm + 0.1a, 최대 3mm", "formula": None},
    {"name": "과다 덧살 (맞대기)", "joint": "butt", "rule": "h ≤ 9mm + 0.9b", "formula": {"base": 9, "coef": 0.9, "cap": 9}},
]}


def score_checks():
    rl = fillet_score.rule_limits(FAKE_RS)
    assert rl["unequal"] == (3.0, 0.1, None) and rl["convex"] == (2.0, 0.1, 3.0) and rl["over"] == (2.0, 0.1, 3.0), rl
    assert fillet_score.rule_limits(None) == {} and fillet_score.rule_limits({"manual": []}) == {}
    crit = scoring._merge(scoring.DEFAULT_CRITERIA, None)
    good = {"leg_flange": 7.0, "leg_web": 7.2, "throat": 5.1, "throats": [5.0, 5.1, 5.2], "convex": 0.4, "width": 10.0}
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=good, rl={})
    assert sc["kind"] == "fillet" and sc["score"] == 100, sc
    p = sc["parts"]
    assert p["size"]["state"] == "ok" and p["shape"]["issues"] == [] and p["width"]["max"] == 0 and not p["height"]["enabled"]
    # 목두께 부족 + 부등각장
    bad = dict(good, leg_flange=9.0, leg_web=5.0, throat=3.6, throats=[3.0, 4.2])
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=bad, rl={})
    assert sc["parts"]["size"]["state"] == "short" and "unequal" in sc["parts"]["shape"]["issues"] and sc["score"] < 80, sc
    # 규정 세트 식: 과다 한도 = 목표 5 + min(2 + 0.1×5, 3) = 7.5, 부등각장 한도 = 3 + 0.1×목두께
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=bad, rl=rl)
    assert sc["parts"]["size"]["over_mm"] == 7.5 and "unequal" in sc["parts"]["shape"]["issues"]
    assert sc["parts"]["shape"]["unequal_mm"] == round(3 + 0.1 * 3.6, 2)
    # 균열은 불합격
    sc = scoring.score(9.0, 10.0, 0.3, ["crack"], crit, fillet=good, rl={})
    assert sc["verdict"] == "fail" and sc["score"] <= crit["fail_score_cap"]
    # 필렛 요약이 없는 필렛 자세: 예전 점수 그대로, 높이 안내는 끔
    old = scoring.score(9.0, 10.0, 0.3, [], crit)
    new = scoring.score(9.0, 10.0, 0.3, [], crit, joint="fillet")
    assert old["score"] == new["score"] and new["parts"]["height"]["enabled"] is False
    # 목록 행(결과 없음)에서도 같은 점수
    row = {"status": "ok", "position": "2F", "width_min_mm": 9.0, "width_max_mm": 10.0, "straight_max_dev_mm": 0.3,
           "defect_types": [], "fillet_summary": good}
    scoring._rule_limits = lambda: {}
    assert scoring.score_of_row(row, crit)["kind"] == "fillet"


def quality_checks():
    """다시 저장한 사진 알아보기: JPEG 화질 추정 (app.py 가 85 아래면 다시 찍기)"""
    import cv2
    import media
    img = np.random.default_rng(1).integers(0, 255, (64, 64, 3), np.uint8)
    for q in (95, 92, 85, 70):
        got = media.jpeg_quality(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, q])[1].tobytes())
        assert abs(got - q) <= 1, (q, got)
    assert media.jpeg_quality(cv2.imencode(".png", img)[1].tobytes()) is None
    assert media.jpeg_quality(b"") is None
    import app
    assert app.FILLET_MIN_SIDE == 3500 and app.FILLET_MIN_QUALITY == 85


def root_checks():
    """마커가 판에 조금 떠서 기울어도, 레이저가 보여 주는 '두 판이 만나는 선'으로 판을 다시 맞추는지 (그린 값)."""
    Km = np.array([[2658.0, 0, 2000], [0, 2658.0, 1500], [0, 0, 1]])
    c, s = np.cos(np.radians(45)), np.sin(np.radians(45))
    n1, n2 = np.array([0, -c, -s]), np.array([0, s, -c])       # 아래판·세운판 (서로 90°)
    t1, t2 = np.array([-90.0, 30, 190]), np.array([90.0, -30, 185])
    T = fillet.MARKER_T_MM

    def line(a, ta, b, tb):   # 두 판이 만나는 선이 사진에 찍힌 자리 (기울기, 절편, 왼쪽, 오른쪽)
        X0 = np.linalg.lstsq(np.array([a, b]), np.array([a @ ta - T, b @ tb - T]), rcond=None)[0]
        D = np.cross(a, b)
        P = [Km @ (X0 + k * D / np.linalg.norm(D)) for k in (-60, 60)]
        P = sorted([p[:2] / p[2] for p in P], key=lambda p: p[0])
        k = (P[1][1] - P[0][1]) / (P[1][0] - P[0][0])
        return k, P[0][1] - k * P[0][0], P[0][0], P[1][0]

    root = line(n1, t1, n2, t2)
    same = fillet._refine_planes(n1, t1, n2, t2, Km, root)
    assert np.abs(same[0] - n1).max() < 1e-4 and np.abs(same[2] - n2).max() < 1e-4   # 이미 맞으면 그대로
    a = np.radians(2.0)
    tilted = n1 + a * np.array([1.0, 0, 0])
    tilted /= np.linalg.norm(tilted)
    y = lambda r: np.array([r[0] * x + r[1] for x in (root[2], root[3])])
    before = np.abs(y(line(tilted, t1, n2, t2)) - y(root)).max()
    fix = fillet._refine_planes(tilted, t1, n2, t2, Km, root)
    after = np.abs(y(line(*fix)) - y(root)).max()
    assert before > 10 and after < 2, (before, after)
    # 마커가 많이 비뚤어 붙은 사진(5° 넘게)은 억지로 맞추지 않는다 → 다시 찍기
    b = np.radians(9.0)
    crooked = n1 + b * np.array([1.0, 0, 0])
    assert fillet._refine_planes(crooked / np.linalg.norm(crooked), t1, n2, t2, Km, root) is None
    # 선이 모자라거나 터무니없이 어긋나면 고치지 않는다
    assert fillet._root_line([((0.0, 100.0), (2.0, 0.0))] * 2) is None
    far = (root[0] + 0.3, root[1] + 400, root[2], root[3])
    assert fillet._refine_planes(n1, t1, n2, t2, Km, far) is None
    # 옆 선과 잘못 이어진 점 하나는 무시한다
    L = [((0.0, x), (2.0, x - 2 * (0.02 * x + 900))) for x in range(500, 1500, 150)] + [((0.0, 1600.0), (2.0, 1600.0 - 2 * 1100))]
    k = fillet._root_line(L)
    assert abs(k[0] - 0.02) < 1e-3 and abs(k[1] - 900) < 1, k


def throat_checks():
    """목두께: 실제 = 구석에서 비드 겉면까지 가장 짧은 거리, 유효 = 볼록한 부분을 뺀 값 (AWS A3.0 의 뜻)."""
    rng = np.random.default_rng(3)
    k = np.linspace(0, 1, 300)
    for z1, z2 in ((8.0, 8.0), (8.0, 14.0), (13.0, 7.0)):
        flat = np.c_[z1 * (1 - k), z2 * k]
        nrm = np.array([z2, z1]) / np.hypot(z1, z2)
        want = z1 * z2 / np.hypot(z1, z2)
        a, e, foot = fillet._throats(flat, z1, z2)
        assert abs(a - want) < 0.03 and abs(e - want) < 0.03 and abs(np.hypot(*foot) - e) < 0.01, (z1, z2)
        t45 = 2 ** 0.5 * z1 * z2 / (z1 + z2)
        assert abs(t45 - want) < 1e-6 if z1 == z2 else t45 - want > 0.2
        noisy = flat + rng.normal(0, 0.05, flat.shape)
        noisy[150] *= 0.7                       # 튄 점 하나에 끌려가지 않는다
        assert abs(fillet._throats(noisy, z1, z2)[0] - want) < 0.12, (z1, z2)
        bump = np.sin(np.pi * k)[:, None] * nrm
        a, e, foot = fillet._throats(flat + 1.5 * bump, z1, z2)      # 볼록: 실제는 커지고 유효는 그대로
        assert a > want + 0.5 and abs(e - want) < 0.03 and abs(foot @ nrm - want) < 0.03, (a, e)
        a, e, _ = fillet._throats(flat - 1.5 * bump, z1, z2)         # 오목: 둘이 같고 얇아진다
        assert a == e and want - 1.55 < e < want - 1.0, (a, e)
    # 점수: 부족은 유효, 과다는 실제. 예전 기록(값 하나)은 그대로
    crit = scoring._merge(scoring.DEFAULT_CRITERIA, None)
    base = {"leg_flange": 6.0, "leg_web": 6.2, "throat": 4.3, "throats": [4.3, 4.3], "convex": 0.6, "width": 8.6}
    st = lambda s, c=crit: scoring.score(9.0, 10.0, 0.3, [], c, fillet=s, rl={})["parts"]["size"]["state"]
    assert st(dict(base, throat_actual=4.9)) == "short"
    big = dict(base, throat=6.8, throats=[6.8, 6.8])
    assert st(dict(big, throat_actual=7.3)) == "over" and st(big) == "ok"
    eff = scoring._merge(crit, {"fillet": {"over_by": "effective"}})
    assert st(dict(big, throat_actual=7.3), eff) == "ok"
    # 부등각장 한도 식의 목두께는 실제 목두께. 규정 세트가 있으면 화면 표시도 그 식을 쓴다 (점수와 늘 같게)
    rl = fillet_score.rule_limits(FAKE_RS)
    old = scoring._rule_limits
    for rs, d, want in ((rl, 3.7, False), (rl, 3.8, True), ({}, 2.0, False), ({}, 2.1, True)):
        scoring._rule_limits = lambda: rs
        s = dict(big, leg_flange=10.0, leg_web=10.0 + d, throat=6.8, throat_actual=7.2, width=14.0)
        f = {"status": "ok", "unequal": not want, "summary": s, "criteria": {"unequal_mm": 2.0}}
        res = {"fillet": f}
        got = scoring.fillet_view(res, crit)["fillet"]
        sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=s)
        assert got["unequal"] is want and ("unequal" in sc["parts"]["shape"]["issues"]) is want, (d, got)
        assert got["criteria"]["unequal_mm"] == (3.7 if rs else 2.0) and f["unequal"] is (not want)
    scoring._rule_limits = old
    assert scoring.fillet_view({"bead": 1}, crit) == {"bead": 1} and scoring.fillet_view(None, crit) is None


def edge_checks():
    """세운판 비드 끝: 뚜렷한 밝기 경계가 가까이 있을 때만 그 자리로 옮긴다."""
    n = 600
    h = np.linspace(0, 30, n)            # 0.05mm 마다 한 점, 1mm = 20px 위로
    m = {"i0": 0, "F": h, "W": np.maximum(0, 5 - h * 0.5), "z1": 8.0, "z2": 9.5}
    Q = np.c_[np.full(n, 300.0), 900 - h * 20]
    red = np.full((1000, 600), 40, np.uint8)
    red[900 - 11 * 20:] = 110            # 높이 11mm 아래가 밝은 비드
    z = fillet._web_edge(red, Q, m, 0.0)
    assert z is not None and abs(z - 11.0) < 0.15, z
    assert fillet._web_edge(np.full((1000, 600), 90, np.uint8), Q, m, 0.0) is None   # 경계 없음 (갈아 낸 판)
    red[:] = 40
    red[900 - 15 * 20:] = 110
    assert fillet._web_edge(red, Q, m, 0.0) is None                                  # 너무 먼 경계


def line_checks():
    """따라간 레이저 선 자체로 세운판 쪽 직선을 맞추는지 (아래판 → 비드 → 세운판으로 두 번 꺾인 선을 그려서)."""
    def draw(top, x0=1000.0):   # 아래에서 위로 한 줄에 한 점: 아래판 100, 비드 150, 세운판 나머지
        y = np.arange(1200.0, top, -1.0)
        x = np.where(y > 1100, x0, np.where(y > 950, x0 + 0.7 * (y - 1100), x0 - 105 + 1.6 * (y - 950)))
        return np.c_[x + 0.3 * np.sin(y), y]
    P = draw(500)
    k = fillet._own_web(P, 100, 1.55)
    assert k is not None and abs(k[0] - 1.6) < 0.01 and abs(np.polyval(k, 950) - 895) < 1, k
    assert fillet._own_web(P, 100, 0.7) is None or abs(fillet._own_web(P, 100, 0.7)[0] - 0.7) < 0.05
    assert fillet._own_web(draw(900), 100, 1.6) is None      # 세운판을 조금만 지난 선은 예전 방식으로
    bead = draw(960)                                          # 비드에서 끊긴 선: 비드 면을 세운판으로 보지 않는다
    assert fillet._own_web(bead, 100, 1.6) is None
    assert fillet._same_line(P, P[60:]) and not fillet._same_line(P, draw(500, 1030.0))


def ultrawide_checks():
    """초광각: 렌즈 한가운데의 어긋남이 사진 방향을 따라 돌고, 카메라 값이 안 맞는 사진은 값을 내지 않는다."""
    import cv2
    import media
    x, y = fillet.ULTRAWIDE_CENTER
    w, h = 4000, 3000
    # 센서에 찍힌 점 하나를 사진 정보대로 돌렸을 때의 자리와 같은지
    px, py = w / 2 + x, h / 2 + y
    for o, (a, b), (W, H) in ((1, (px, py), (w, h)), (3, (w - px, h - py), (w, h)), (6, (h - py, px), (h, w)), (8, (py, w - px), (h, w))):
        cx, cy = fillet._uw_center(o, W, H)
        assert abs(W / 2 + cx - a) < 1e-6 and abs(H / 2 + cy - b) < 1e-6, o
    assert fillet._uw_center(None, w, h) == (x, y) and fillet._uw_center(6, w, h) == (x, y)   # 이미 돌려 저장한 사진
    assert fillet._uw_center(None, h, w) == fillet._uw_center(6, h, w)
    # 사진 방향 값 읽기
    jpg = cv2.imencode(".jpg", np.zeros((8, 16, 3), np.uint8))[1].tobytes()
    assert media.jpeg_orientation(jpg) is None and media.jpeg_orientation(b"") is None
    for bo, tag in (("little", b"II*\0"), ("big", b"MM\0*")):
        i = lambda v, k: v.to_bytes(k, bo)
        t = tag + i(8, 4) + i(1, 2) + i(0x0112, 2) + i(3, 2) + i(1, 4) + i(6, 2) + b"\0\0" + i(0, 4)
        ex = b"Exif\0\0" + t
        d = jpg[:2] + b"\xff\xe1" + (len(ex) + 2).to_bytes(2, "big") + ex + jpg[2:]
        assert media.jpeg_orientation(d) == 6 and media.decode(d).shape[:2] == (16, 8)
    assert fillet.MIN_LINES_UW == 3


def join_checks():
    """비드 위에서 끊긴 레이저 선 잇기 (박사 2026-12-27): 옆 선과 잇지 않기, 판 앞쪽 옆면에서 시작한 선"""
    G = np.zeros((900, 1500), np.float32)
    root = (0.0, 500.0)                      # 두 판이 만나는 선 y = 500
    xs = [700, 800, 900, 1000, 1100]         # 레이저 선이 만나는 선을 지나는 자리
    lows, ups = [], []
    for x0 in xs:
        kf, kw = (0.1, x0 - 0.1 * 500), (1.3, x0 - 1.3 * 500)
        lows.append(kf)
        ups.append(kw)
        toe_f, toe_w = 580, 420              # 비드 끝 (아래판·세운판)
        for y in range(60, 860):
            if 440 <= y <= 470 or 520 <= y <= 540:
                continue                     # 비드 위에서 빛이 끊긴 곳
            if y >= toe_f:
                x = np.polyval(kf, y)
            elif y <= toe_w:
                x = np.polyval(kw, y)
            else:
                x = np.interp(y, [toe_w, toe_f], [np.polyval(kw, toe_w), np.polyval(kf, toe_f)])
            i = int(round(x))
            G[y, max(0, i - 1):i + 2] = 60
    # 마커로 본 만나는 선이 25px 어긋나 있어도 제 짝을 찾는다
    tries = fillet._match(lows, ups, [], (0.0, 525.0), 100.0, 1400.0, 10.0)
    assert {i: i for i in range(5)} in tries, tries
    good, s1 = fillet._bridge(G, lows[2], ups[2], 600, 380, 12, 40)
    _, s2 = fillet._bridge(G, lows[2], ups[1], 600, 380, 12, 40)
    assert good is not None and s1 > s2 + 0.05, (s1, s2)
    chord = np.interp(good[:, 1], [420, 580], [np.polyval(ups[2], 420), np.polyval(lows[2], 580)])
    on = (good[:, 1] > 425) & (good[:, 1] < 575)
    assert on.sum() > 60 and np.abs(good[on, 0] - chord[on]).max() < 3
    # 판 앞쪽 옆면(세운판 선과 나란함) → 윗면 → 비드: 윗면부터 남긴다
    y = np.arange(800, 500, -1.0)
    x = np.where(y > 700, 500 + 1.3 * (y - 700), np.where(y > 600, 500 + 0.1 * (y - 700), 490 + 0.8 * (y - 600)))
    P = fillet._skip_edge(np.c_[x, y], 1.3)
    assert 685 < P[0, 1] < 705, P[0]
    # 옆면이 없는 보통 선은 그대로
    Q = np.c_[np.where(y > 600, 500 + 0.1 * (y - 700), 490 + 0.8 * (y - 600)), y][100:]
    assert len(fillet._skip_edge(Q, 1.3)) == len(Q)


def section_checks():
    """형상 그림용 단면 점 (박사 2026-12-27 "그림이 부자연스러운데"): 끊긴 자리는 메우지 않고, 끝점은 그대로"""
    t = np.linspace(0, np.pi / 2, 300)
    S = np.c_[7 * np.cos(t), 7 * np.sin(t)] + np.random.default_rng(1).normal(0, 0.03, (300, 2))
    P = fillet._draw_pts(S)
    d = np.hypot(*np.diff(P, axis=0).T)
    assert 40 <= len(P) <= 62 and d.max() < fillet.GAP_MM and d.max() < 2 * np.median(d), (len(P), d.max())
    assert np.allclose(P[0], S[0]) and np.allclose(P[-1], S[-1])
    cut = np.r_[S[:100], S[160:]]               # 가운데 빛이 끊긴 단면
    Q = fillet._draw_pts(cut)
    d = np.hypot(*np.diff(Q, axis=0).T)
    assert (d > fillet.GAP_MM).sum() == 1 and abs(fillet._gap_mm(cut) - d.max()) < 0.1
    assert fillet._gap_mm(S) == 0


def main():
    blank = np.full((3000, 4000, 3), 120, np.uint8)
    r = fillet.analyze(blank, "26")
    assert r["status"] == "retake" and r["reason"] == "markers", r
    r = fillet.analyze(blank, "13")
    assert r["status"] == "retake" and r.get("lens") in (None, "ultrawide"), r
    r = fillet.analyze(blank, "")
    assert r["status"] == "retake", r
    assert fillet.UNEQUAL_MM == 2.0 and fillet.CONCAVE_MM == 1.5 and fillet.CONVEX_MAX_MM == 4.0
    root_checks()
    line_checks()
    section_checks()
    join_checks()
    edge_checks()
    throat_checks()
    ultrawide_checks()
    score_checks()
    quality_checks()
    print("평판 필렛 시험 통과")


if __name__ == "__main__":
    main()
