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
    edge_checks()
    ultrawide_checks()
    score_checks()
    quality_checks()
    print("평판 필렛 시험 통과")


if __name__ == "__main__":
    main()
