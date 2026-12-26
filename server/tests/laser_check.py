"""레이저 비드 높이(engine/laser_height.py)와 높이 점수(scoring) 시험.
합성 평판에 비드(꼭대기 높이 정답)와 기준 쇳조각을 놓고, 초록 레이저 선을 높이 × k 만큼 밀어 그린다.
실행: python -m tests.laser_check"""
import cv2
import numpy as np

import scoring
from engine.analyze import analyze_image
from engine.config import Config
from tests.synthetic_check import S, camera, make_plane

CREST = 2.0      # 비드 꼭대기 높이 정답 (mm)
BLOCK = 5.8      # 쇳조각 두께 (mm)
K = 0.9          # 높이 1mm 당 선이 밀리는 양 (평면 mm)


LIP = None      # 오버랩 시험: (토우 턱 높이 mm) — 왼쪽 토우부터 비드 폭 20% 안쪽까지 비드 면을 이 높이로 받친다


def _bead_h(y, yc, w):
    u = (y - yc) / (w / 2)
    h = np.where(np.abs(u) < 1, CREST * (1 - u ** 2), 0.0)
    if LIP:
        h = np.where((u > -1) & (u < -0.6), np.maximum(h, LIP), h)
    return h


def draw_laser(plane, lines_x, yc, w, block=None, warp=0.0, mis=0.0):
    """lines_x: 선의 x(mm, 판 높이 0 기준). block: (x0, x1, y0, y1) 쇳조각 자리. warp: 판 V자 휨(°)."""
    if block:
        x0, x1, y0, y1 = block
        cv2.rectangle(plane, (int(x0 * S), int(y0 * S)), (int(x1 * S), int(y1 * S)), (120, 125, 130), -1)
    ys = np.arange(25.0, 135.0, 0.05)
    for lx in lines_x:
        h = _bead_h(ys, yc, w) + np.tan(np.radians(warp)) * np.abs(ys - yc)
        h = h + mis * np.clip((ys - (yc - w / 2)) / w, 0, 1)   # 부재 단차: 한쪽 판을 mis 만큼 높게 (비드 안에서 이어짐)
        if block and block[0] - 3 <= lx <= block[1] + 3:
            on = (ys >= block[2]) & (ys <= block[3])
            h = h + np.where(on, BLOCK, 0.0)
        pts = np.stack([lx + K * h, ys], 1)
        for a, b in zip(pts[:-1], pts[1:]):
            if abs(a[0] - b[0]) > 1.0:  # 쇳조각 모서리에서 선이 끊긴다
                continue
            cv2.line(plane, tuple(np.round(a * S).astype(int)), tuple(np.round(b * S).astype(int)),
                     (90, 255, 140), 12, cv2.LINE_AA)
    return plane


def case(name, lines_x, block=True, warp=0.0, tilt=0.0, block_mm=BLOCK, mis=0.0, extra=None):
    cfg = Config()
    rng = np.random.default_rng(5)
    plane, poly, (t, w, yc) = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)
    yc0, w0 = float(yc[0]), 8.0
    bk = (min(lines_x) - 11.5, min(lines_x) + 11.5, 45.0, 68.0) if block else None
    draw_laser(plane, lines_x, yc0, w0, bk, warp, mis)
    img, pts = camera(plane, poly, rng, tilt, 0.0, 1.0, 0.5)
    preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    if extra:
        preds += extra(plane, poly, rng, tilt)
    res, _, _ = analyze_image(img, cfg, predictions=preds, laser={"block_mm": block_mm, "overlap": {"toe_deg": 75.0, "step_mm": 0.5}})
    h = res.get("height") or {}
    print(f"{name:14s} {h.get('status')} 평균 {h.get('mean_mm')} 게이지식 {h.get('gauge_mean_mm')} "
          f"k {h.get('k')} 줄 {len(h.get('lines') or [])} 형상 {h.get('shape')}")
    return res


def scoring_check():
    hc = dict(scoring.DEFAULT_CRITERIA["height"], enabled=True)
    crit = scoring._merge(scoring.DEFAULT_CRITERIA, {
        "width": {"points": 25}, "straight": {"points": 25}, "defects": {"points": 25}, "height": hc})
    # 허용 높이: 폭 10mm → 1 + 1.5 = 2.5mm
    assert abs(scoring.height_limit(10, hc) - 2.5) < 1e-9 and scoring.height_limit(60, hc) == 7.0
    good = scoring.score(10, 10, 0, [], crit, {"hw": [[2.0, 10], [2.2, 10], [2.1, 10]]})
    assert good["score"] == 100 and good["parts"]["height"]["points"] == 25, good
    # 너무 높은 줄 1개 (3줄 중) + 높이 차이 1.25mm → 범위 15×2/3 = 10, 고르기 10×0.5 = 5
    bad = scoring.score(10, 10, 0, [], crit, {"hw": [[2.0, 10], [3.25, 10], [2.1, 10]]})
    assert bad["parts"]["height"]["points"] == 15.0, bad["parts"]["height"]
    assert bad["score"] == 90, bad
    # 높이를 못 잰 사진: 폭·직진도·결함 75점 → 100점 환산
    none = scoring.score(10, 10, 0, ["porosity"], crit, None)
    assert none["parts"]["height"]["measured"] is False and none["scaled"] is True
    assert none["score"] == round((75 - 10) * 100 / 75), none
    # 1줄 레이저: 범위만
    one = scoring.score(10, 10, 0, [], crit, {"hw": [[3.0, 10]]})
    assert one["parts"]["height"]["points"] == 0 and one["score"] == 75
    # 높이 꺼짐(기본): 예전 그대로 (40·30·30)
    off = scoring.score(10, 10, 0, [], scoring._merge(scoring.DEFAULT_CRITERIA, None), {"hw": [[9.0, 10]]})
    assert off["score"] == 100 and off["parts"]["height"]["measured"] is False and not off["scaled"]
    print("높이 점수 시험 통과")


def laser_retry_check():
    """평판 레이저 사진: 레이저를 지우고 비드를 세운 사진으로 바로 묻는지, 일부만 찾거나 못 찾으면 거꾸로 세워 다시 묻는지,
    레이저 선 구간을 덮지 못하는 엉뚱한 윤곽은 비드로 받지 않는지 (가짜 AI)."""
    from engine import laser_height, roboflow_client
    cfg = Config()
    rng = np.random.default_rng(5)
    plane, poly, (t, w, yc) = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)
    draw_laser(plane, [85.0, 100.0, 130.0, 160.0, 175.0], float(yc[0]), 8.0, (88.5, 111.5, 45.0, 68.0))
    img, pts = camera(plane, poly, rng, 0, 0.0, 1.0, 0.5)  # 비드가 가로로 누운 사진 (레이저는 세로 선)
    H, W = img.shape[:2]
    s = min(1.0, cfg.laser_view_side / max(H, W))
    clean = laser_height.remove_laser(img)
    assert laser_height.has_laser(img) and not laser_height.has_laser(clean), "레이저 선이 안 지워짐"
    up = np.stack([H - pts[:, 1], pts[:, 0]], 1) * s        # 시계 방향 90°
    down = np.stack([pts[:, 1], W - pts[:, 0]], 1) * s      # 거꾸로 (270°)
    ref, _, _ = analyze_image(img, cfg, predictions=[{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts,
                                                      "box": (*pts.min(0), *pts.max(0))}], laser={"block_mm": BLOCK})
    half = up.copy()
    half[:, 1] = np.minimum(half[:, 1], up[:, 1].min() + 0.3 * np.ptp(up[:, 1]))
    half60 = up.copy()
    half60[:, 1] = np.minimum(half60[:, 1], up[:, 1].min() + 0.7 * np.ptp(up[:, 1]))
    blob = np.array([[20, 20], [120, 20], [120, 130], [20, 130]], float)

    def ask(answers):
        """answers: 물을 때마다 차례로 돌려줄 윤곽 (None = 못 찾음)."""
        calls = []

        def fake(im, c, timeout=60):
            calls.append((im.shape[0] > im.shape[1], bool(laser_height.has_laser(im))))
            q = answers[len(calls) - 1] if len(calls) <= len(answers) else None
            if q is None:
                return []
            return [{"class": "Weld_Bead", "confidence": 0.9, "polygon": q, "box": (*q.min(0), *q.max(0))}]
        real = roboflow_client.predict
        roboflow_client.predict = fake
        try:
            res, _, _ = analyze_image(img, cfg, laser={"block_mm": BLOCK})
        finally:
            roboflow_client.predict = real
        return res, calls

    def same(res):
        assert res["status"] == "ok", res["status"]
        assert abs(res["bead"]["length_mm"] - ref["bead"]["length_mm"]) < 0.1, res["bead"]["length_mm"]
        assert abs(res["bead"]["width"]["mean_mm"] - ref["bead"]["width"]["mean_mm"]) < 0.1
        assert res["height"]["status"] == ref["height"]["status"] == "ok", (res["height"]["status"], ref["height"]["status"])
        assert abs(res["height"]["mean_mm"] - ref["height"]["mean_mm"]) <= 0.1  # 높이는 원래 사진으로
    res, calls = ask([up])
    same(res)
    assert calls == [(True, False)] and res["detections"]["laser_retry"] is None, calls   # 세운 사진·레이저 지운 사진 한 번
    for name, first in (("못 찾음", None), ("일부만", half60), ("엉뚱한 윤곽", blob)):
        res, calls = ask([first, down])
        same(res)
        assert len(calls) == 2 and res["detections"]["laser_retry"] == "found", (name, calls)
    res, calls = ask([half60, None])       # 다시 물어도 없으면 일부라도 (예전과 같음)
    assert res["status"] == "ok" and res["bead"]["length_mm"] < 0.8 * ref["bead"]["length_mm"]
    for wrong in (blob, half):
        res, calls = ask([wrong, None, None])
        assert res["status"] == "no_bead" and res["detections"]["laser_retry"] == "not_found", (res["status"], res["detections"]["bead_view"])
        assert len(calls) <= 3 and res["detections"]["bead_count"] == 0
    print("레이저 사진 세워서 묻기: 통과")


def marker_laser_check():
    """레이저 선이 마커를 가로지르면 선을 좁게 지운 흑백 사진으로 마커를 다시 찾는지 (가로 선·세로 선 둘 다)."""
    import cv2
    from engine import marker as mk, roboflow_client
    cfg = Config()
    side = 340  # 마커 검은 사각형 px (실제 사진 4000px에서 약 340px)
    code = cv2.aruco.generateImageMarker(mk._dictionary(cfg.marker_dict), cfg.marker_id, side)
    for vertical in (True, False):
        img = np.full((2400, 2000, 3), (120, 125, 118), np.uint8)
        y0, x0 = 900, 700
        img[y0 - 60:y0 + side + 60, x0 - 60:x0 + side + 60] = 235
        img[y0:y0 + side, x0:x0 + side] = cv2.cvtColor(code, cv2.COLOR_GRAY2BGR)
        plain = img.copy()  # 레이저 없는 같은 그림 (마커 크기 비교용)
        ly = y0 + int(side * 0.30)  # 마커 위쪽 칸 줄을 지나가게
        if vertical:
            cv2.line(img, (0, ly), (2000, ly), (60, 235, 70), 34)   # 번진 초록
            cv2.line(img, (0, ly), (2000, ly), (250, 255, 250), 12)  # 하얗게 포화된 가운데
        else:
            lx = x0 + int(side * 0.50)
            cv2.line(img, (lx, 0), (lx, 2400), (60, 235, 70), 34)
            cv2.line(img, (lx, 0), (lx, 2400), (250, 255, 250), 12)
        ref = mk.marker_quality(mk.detect_marker(cv2.cvtColor(plain, cv2.COLOR_BGR2GRAY), cfg))["side_px"]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        try:
            mk.detect_marker(gray, cfg)
            raise AssertionError("시험 그림이 레이저 없이도 찾아짐")
        except mk.MarkerNotFound:
            pass
        real = roboflow_client.predict
        roboflow_client.predict = lambda im, c, timeout=60: []
        try:
            res, _, _ = analyze_image(img, cfg)
        finally:
            roboflow_client.predict = real
        print("마커 위 레이저 지우고 찾기:", "가로 선" if vertical else "세로 선", res.get("status"), (res.get("detections") or {}).get("marker_laser"))
        assert res["status"] != "marker_not_found" and res["detections"]["marker_laser"] == "found", res.get("status")
        assert all(abs(a - b) <= 1.5 for a, b in zip(res["marker"]["side_px"], ref)), (res["marker"]["side_px"], ref)  # 마커 크기가 그대로인지

    # 선이 칸 한가운데를 지나 테두리를 안쪽으로 잘못 잡는 그림은 쓰지 않고 다시 찍기 안내
    img = np.full((2400, 2000, 3), (120, 125, 118), np.uint8)
    img[840:1300, 640:1100] = 235
    img[900:900 + side, 700:700 + side] = cv2.cvtColor(code, cv2.COLOR_GRAY2BGR)
    cv2.line(img, (0, 1138), (2000, 1138), (60, 235, 70), 34)
    cv2.line(img, (0, 1138), (2000, 1138), (250, 255, 250), 12)
    res, _, _ = analyze_image(img, cfg)
    print("마커 위 레이저 (잘못 잡힌 테두리):", res.get("status"), res.get("hint"))
    assert res["status"] == "marker_not_found" and res.get("hint") == "laser_on_marker"


def _bent_photo(cuts=(), block=True, lines_y=tuple(60 + 13 * i for i in range(6)), k=0.75, px=10, right=0.0):
    """정면에서 본 여러 줄 레이저 판 (10px/mm, 비드는 가운데 세로). 왼쪽 판은 토우에서 멀어지면 3° 휘고,
    4번째 줄은 토우 옆이 조금 눌려 있어 짧은 직선이 어긋난다 (2026-12-24 실제 사진과 같은 모양).
    cuts: 4번째 줄이 끊긴 자리 [(o0, o1)] (비드 가운데에서 mm). right: 오른쪽 판도 휜 각도(°)."""
    img = np.full((1650, 2200, 3), (110, 115, 110), np.uint8)
    o = np.arange(-95.0, 95.0, 0.05)
    base = np.where(np.abs(o) < 8, 2.5 * (1 - (o / 8) ** 2), 0) + np.tan(np.radians(3)) * np.clip(-o - 24, 0, None)
    base = base + np.tan(np.radians(right)) * np.clip(o - 24, 0, None)
    for i, y in enumerate(lines_y):
        z, on = base.copy(), np.ones(len(o), bool)
        if block and i == 2:
            z = z + np.where((o > 50) & (o < 73), BLOCK, 0)
        if i == 3:
            z = z + np.interp(-o, [8, 26, 34], [0, -0.9, 0], left=0, right=0)
            for a, b in cuts:
                on &= ~((o >= a) & (o <= b))
        pts = np.round(np.stack([(o + 110) * px, (y - k * z) * px], 1)).astype(int)
        for a, b, ok in zip(pts[:-1], pts[1:], on[:-1]):
            if ok and abs(a[1] - b[1]) < 12:
                cv2.line(img, tuple(map(int, a)), tuple(map(int, b)), (90, 255, 140), 6)
    return img


def broken_line_check():
    """끊긴 판 위 레이저 선 조각을 쇳조각으로 착각하지 않는지 (착각하면 k 가 두 배쯤, 높이가 절반)."""
    from engine import laser_height as lh
    geom = {"origin": [110.0, 30.0], "u": [0.0, 1.0], "n": [1.0, 0.0], "xmin": 0.0, "length": 115.0,
            "stations": [[x, 16.0] for x in range(115)]}
    bead = np.array([[102, 30], [118, 30], [118, 145], [102, 145]], float)
    marker = np.array([[20, 5], [50, 5], [50, 35], [20, 35]], float)
    cuts = [(-55.0, -51.0), (-81.0, -77.0)]
    got = {}
    for name, c, block in (("안 끊김", (), True), ("끊김", cuts, True), ("끊김·쇳조각 없음", cuts, False)):
        r = lh.measure(_bent_photo(c, block), np.eye(3), 10.0, geom, bead, marker, BLOCK)
        got[name] = r
        print("휜 판", name, r["status"], "k", r.get("k"), "높이", r.get("mean_mm"))
    assert got["안 끊김"]["status"] == got["끊김"]["status"] == "ok"
    assert abs(got["끊김"]["k"] / 0.75 - 1) < 0.05 and abs(got["끊김"]["mean_mm"] - got["안 끊김"]["mean_mm"]) <= 0.05
    assert got["끊김·쇳조각 없음"]["status"] == "no_block"   # 조각을 쇳조각으로 착각하면 틀린 높이가 나온다
    r = lh.measure(_bent_photo(right=6.0), np.eye(3), 10.0, geom, bead, marker, BLOCK)   # 쇳조각 쪽 판이 많이 휨
    print("쇳조각 쪽 판 휨 6°", r["status"], "k", r.get("k"))
    assert r["status"] == "ok" and abs(r["k"] / 0.75 - 1) < 0.05
    # 후보끼리 크게 다르면 많은 쪽, 가릴 수 없으면 값을 내지 않는다
    assert lh._agree_k([]) is None and lh._agree_k([0.8]) == 0.8
    assert abs(lh._agree_k([0.78, 0.8, 2.1]) - 0.79) < 1e-9 and lh._agree_k([0.72, 2.2]) is None
    assert abs(lh._agree_k([1.0, 1.1, 1.2]) - 1.1) < 1e-9



def overlap_check():
    """오버랩 레이저 확인: 왼쪽 토우에 1mm 턱이 있으면 '확인됨', 정상 비드면 '아님', 선이 안 지나면 '확인 못 함'."""
    global LIP

    def ov(x0, x1, side):  # 평면 mm: 비드 길이 x0~x1, 왼쪽(위쪽 y) 토우 근처 띠를 오버랩으로 칠한 AI 결과
        def make(plane, poly, rng, tilt):
            yc = float(poly[:, 1].mean())
            y0 = yc - 4.0 if side == "left" else yc + 3.0
            band = np.array([[x0, y0 - 1.0], [x1, y0 - 1.0], [x1, y0 + 1.0], [x0, y0 + 1.0]], float)
            _, pts = camera(plane, band, np.random.default_rng(5), tilt, 0.0, 1.0, 0.0)
            return [{"class": "overlap", "confidence": 0.8, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
        return make
    # 시험 그림에서 레이저 선은 x = 100·130·160mm 를 지나고 비드는 x 방향으로 놓인다
    out = {}
    try:
        LIP = 1.0
        r = case("오버랩 턱1mm", [100.0, 130.0, 160.0], extra=ov(120, 140, "left"))
        out["턱"] = r["defects"][0].get("laser_check")
        r = case("오버랩 반대쪽", [100.0, 130.0, 160.0], extra=ov(120, 140, "right"))
        out["반대쪽"] = r["defects"][0].get("laser_check")
        LIP = None
        r = case("정상 비드", [100.0, 130.0, 160.0], extra=ov(120, 140, "left"))
        out["정상"] = r["defects"][0].get("laser_check")
        toes = [ln["toe"] for ln in r["height"]["lines"]]
        r = case("선 없는 곳", [100.0, 160.0], extra=ov(120, 140, "left"))
        out["선없음"] = r["defects"][0].get("laser_check")
    finally:
        LIP = None
    for k, v in out.items():
        print("  오버랩", k, v)
    print("  정상 비드 토우 각도:", [(t["left"] or {}).get("deg") for t in toes], [(t["right"] or {}).get("deg") for t in toes])
    assert out["턱"]["status"] == "confirmed" and out["턱"]["side"] == "left", out["턱"]
    assert out["반대쪽"]["status"] == "not_confirmed" and out["반대쪽"]["side"] == "right", out["반대쪽"]
    assert out["정상"]["status"] == "not_confirmed", out["정상"]
    assert out["선없음"]["status"] == "no_line", out["선없음"]
    # 점수: '아님' 오버랩은 감점에서 빠지고, 설정을 끄면 다시 감점
    d_no = {"type": "overlap", "laser_check": {"status": "not_confirmed"}}
    d_ok = {"type": "overlap", "laser_check": {"status": "confirmed"}}
    c = scoring._merge(scoring.DEFAULT_CRITERIA, None)
    assert scoring.counted_types([d_no, d_ok, {"type": "porosity"}], c) == ["overlap", "porosity"]
    c2 = scoring._merge(scoring.DEFAULT_CRITERIA, {"overlap_check": {"drop_unconfirmed": False}})
    assert scoring.counted_types([d_no], c2) == ["overlap"]
    row = {"status": "ok", "result": {"bead": {"width": {"min_mm": 10, "max_mm": 10}, "straightness": {"max_dev_mm": 0}},
                                      "defects": [d_no]}}
    assert scoring.score_of_row(row, c)["score"] == 100 and scoring.score_of_row(row, c2)["score"] < 100
    print("오버랩 레이저 확인 시험 통과")


def run():
    overlap_check()
    scoring_check()
    laser_retry_check()
    marker_laser_check()
    broken_line_check()
    ok = True
    r = case("1줄", [130.0])
    h = r["height"]
    ok &= h["status"] == "ok" and abs(h["mean_mm"] - CREST) <= 0.3 and abs(h["k"] / (K * 1.0) - 1) < 0.5
    r = case("여러줄", [100.0, 130.0, 160.0])
    h = r["height"]
    ok &= h["status"] == "ok" and len(h["lines"]) >= 2 and abs(h["mean_mm"] - CREST) <= 0.3
    # 휜 판: 토우를 이은 선 기준 정답 = 꼭대기 − 토우 자리 휨 (2.0 − tan3° × 4 = 1.79)
    r = case("휜 판 3°", [100.0, 130.0, 160.0], warp=3.0)
    h = r["height"]
    ok &= h["status"] == "ok" and abs(h["mean_mm"] - (CREST - np.tan(np.radians(3)) * 4)) <= 0.3 and h["gauge_mean_mm"] > h["mean_mm"]
    # 2단계 형상(참고값): 평평한 판 → 단차·각변형 0 근처, 휜 판 3° → 각변형 약 6°
    sh = case("여러줄", [100.0, 130.0, 160.0])["height"]["shape"]
    ok &= abs(sh["misalign_mm"]) <= 0.2 and abs(sh["distortion_deg"]) <= 0.5 and 120 <= sh["toe_deg"]["worst"] <= 160
    ok &= abs(h["shape"]["distortion_deg"] - 6.0) <= 1.0
    for mis in (1.0, 2.0):
        r = case(f"단차 {mis}mm", [100.0, 130.0, 160.0], mis=mis)
        sh = r["height"].get("shape") or {}
        ok &= r["height"]["status"] == "ok" and abs(sh.get("misalign_mm", 99) - mis) <= 0.3
    r = case("단차1+휨2°", [100.0, 130.0, 160.0], mis=1.0, warp=2.0)
    sh = r["height"].get("shape") or {}
    ok &= abs(sh.get("misalign_mm", 99) - 1.0) <= 0.3 and abs(sh.get("distortion_deg", 99) - 4.0) <= 1.0
    r = case("기울기20", [100.0, 130.0, 160.0], tilt=20.0)
    ok &= r["height"]["status"] == "ok" and abs(r["height"]["mean_mm"] - CREST) <= 0.4
    r = case("쇳조각 없음", [130.0], block=False)
    ok &= r["height"]["status"] == "no_block"
    # 쇳조각 두께를 2배로 적으면 높이도 2배
    r = case("두께 2배", [130.0], block_mm=BLOCK * 2)
    ok &= r["height"]["status"] == "ok" and abs(r["height"]["mean_mm"] - 2 * CREST) <= 0.6
    # 레이저 없는 사진
    cfg = Config()
    rng = np.random.default_rng(5)
    plane, poly, _ = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)
    img, pts = camera(plane, poly, rng, 0, 0, 1.0, 0.5)
    preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    res, _, _ = analyze_image(img, cfg, predictions=preds, laser={"block_mm": BLOCK})
    print("레이저 없음", res["height"]["status"])
    ok &= res["height"]["status"] == "no_laser"
    res2, _, _ = analyze_image(img, cfg, predictions=preds)
    ok &= "height" not in res2
    assert ok, "레이저 높이 시험 실패"
    print("laser_check OK")


if __name__ == "__main__":
    run()
