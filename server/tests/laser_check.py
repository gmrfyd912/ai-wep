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


def _bead_h(y, yc, w):
    u = (y - yc) / (w / 2)
    return np.where(np.abs(u) < 1, CREST * (1 - u ** 2), 0.0)


def draw_laser(plane, lines_x, yc, w, block=None, warp=0.0, mis=0.0, uc=0.0):
    """lines_x: 선의 x(mm, 판 높이 0 기준). block: (x0, x1, y0, y1) 쇳조각 자리. warp: 판 V자 휨(°)."""
    if block:
        x0, x1, y0, y1 = block
        cv2.rectangle(plane, (int(x0 * S), int(y0 * S)), (int(x1 * S), int(y1 * S)), (120, 125, 130), -1)
    ys = np.arange(25.0, 135.0, 0.05)
    for lx in lines_x:
        h = _bead_h(ys, yc, w) + np.tan(np.radians(warp)) * np.abs(ys - yc)
        h = h + mis * np.clip((ys - (yc - w / 2)) / w, 0, 1)   # 부재 단차: 한쪽 판을 mis 만큼 높게 (비드 안에서 이어짐)
        if uc:   # 언더컷: 한쪽 토우 바로 바깥 1.2mm 폭 홈 (깊이 uc)
            g = (ys - (yc + w / 2)) / 1.2
            h = h - uc * np.where((g >= 0) & (g <= 1), np.sin(np.pi * np.clip(g, 0, 1)), 0.0)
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


def case(name, lines_x, block=True, warp=0.0, tilt=0.0, block_mm=BLOCK, mis=0.0, uc=0.0):
    cfg = Config()
    rng = np.random.default_rng(5)
    plane, poly, (t, w, yc) = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)
    yc0, w0 = float(yc[0]), 8.0
    bk = (min(lines_x) - 11.5, min(lines_x) + 11.5, 45.0, 68.0) if block else None
    draw_laser(plane, lines_x, yc0, w0, bk, warp, mis, uc)
    img, pts = camera(plane, poly, rng, tilt, 0.0, 1.0, 0.5)
    preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    res, _, _ = analyze_image(img, cfg, predictions=preds, laser={"block_mm": block_mm})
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
    """AI가 레이저 사진에서 비드를 못 찾으면 초록 선을 지운 사진으로 다시 묻는지 (가짜 AI: 초록 선이 보이면 빈 결과)."""
    from engine import laser_height, roboflow_client
    cfg = Config()
    rng = np.random.default_rng(5)
    plane, poly, (t, w, yc) = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)
    draw_laser(plane, [100.0, 130.0, 160.0], float(yc[0]), 8.0, (88.5, 111.5, 45.0, 68.0))
    img, pts = camera(plane, poly, rng, 0, 0.0, 1.0, 0.5)
    clean = laser_height.remove_laser(img)
    assert laser_height.has_laser(img) and not laser_height.has_laser(clean), "레이저 선이 안 지워짐"
    calls = []

    def fake(im, c, timeout=60):
        calls.append(bool(laser_height.has_laser(im)))
        if laser_height.has_laser(im) or im.shape != img.shape:
            return []
        return [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    real = roboflow_client.predict
    roboflow_client.predict = fake
    try:
        res, _, _ = analyze_image(img, cfg, laser={"block_mm": BLOCK})
    finally:
        roboflow_client.predict = real
    print("레이저 지우고 다시 묻기:", res["detections"].get("laser_retry"), "높이", (res.get("height") or {}).get("mean_mm"))
    assert res["status"] == "ok" and res["detections"]["laser_retry"] == "found" and res.get("bead")
    assert res["height"]["status"] == "ok" and abs(res["height"]["mean_mm"] - CREST) <= 0.3  # 높이는 원래 사진으로
    assert calls == [True, False], calls  # 원래 사진 1번 + 레이저 지운 사진 1번 (원래 사진 자르기는 건너뜀)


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


def run():
    scoring_check()
    laser_retry_check()
    marker_laser_check()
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
    # 5단계 언더컷 깊이: 토우 바로 바깥 홈 깊이를 레이저로 (가상 시편, 판 직선 기준)
    for uc in (0.3, 0.5, 1.0):
        sh = case(f"언더컷 {uc}mm", [100.0, 130.0, 160.0], uc=uc)["height"].get("shape") or {}
        print("  토우 바깥 가장 깊은 곳", sh.get("toe_dip_max_mm"))
        ok &= sh.get("toe_dip_max_mm") is not None and abs(sh["toe_dip_max_mm"] - uc) <= 0.2 * uc + 0.05   # 좁은 홈은 레이저 선 굵기 때문에 조금 얕게 나온다 (1.0 → 0.84)
    from engine import laser_height as lh
    hh = {"status": "ok", "lines": [{"pos_mm": 30.0, "xl_mm": -4.0, "xr_mm": 4.0, "dip": {"left": {"mm": 0.1, "n": 20}, "right": {"mm": 0.6, "n": 20}}},
                                    {"pos_mm": 60.0, "xl_mm": -4.0, "xr_mm": 4.0, "dip": {"left": None, "right": {"mm": 0.2, "n": 20}}}]}
    dd = [({"type": "Undercut"}, [[28.0, 4.2], [33.0, 4.6]]), ({"type": "Undercut"}, [[80.0, -4.5], [85.0, -4.2]]),
          ({"type": "Porosity"}, [[30.0, 0.0], [31.0, 0.5]])]
    lh.undercut_depth(hh, dd)
    ok &= dd[0][0]["depth"]["status"] == "measured" and dd[0][0]["depth"]["depth_mm"] == 0.6 and dd[0][0]["depth"]["side"] == "right"
    ok &= dd[1][0]["depth"]["status"] == "no_line" and "depth" not in dd[2][0]
    lh.undercut_depth({"status": "no_block"}, dd[:1])
    ok &= dd[0][0]["depth"]["status"] == "no_laser"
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
