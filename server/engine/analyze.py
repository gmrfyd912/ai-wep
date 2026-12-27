"""분석 파이프라인: 마커 → 정면 보정 → Roboflow → 측정 → JSON + 그림."""
import threading
import time
from dataclasses import replace

import cv2
import numpy as np

from . import laser_edge, laser_height, marker as mk
from . import bead_view, edges, measure, photo_check, plate_ends, rectify, review_image, roboflow_client, visualize
from .config import Config

ENGINE_VERSION = "0.8.17"


_calls = threading.local()   # 이번 분석에서 비드 인식(Roboflow)을 부른 횟수 (분석은 한 스레드에서 돈다)


def _predict(img, cfg):
    """비드 인식 한 번. 부른 횟수를 센다 (같은 사진 결과를 다시 쓸 때 아낀 횟수를 알려고)."""
    _calls.n = getattr(_calls, "n", 0) + 1
    return roboflow_client.predict(img, cfg)


def _is_bead(cls, cfg):
    c = cls.lower()
    return any(k in c for k in cfg.bead_class_keywords)


def _pred_points(p):
    if p["polygon"] is not None and len(p["polygon"]) >= 3:
        return p["polygon"]
    x0, y0, x1, y1 = p["box"]
    return np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], float)


def _has_bead(preds, cfg):
    return any(_is_bead(p["class"], cfg) and not any(k in p["class"].lower() for k in cfg.ignore_class_keywords)
               for p in preds)


def _predict_crop(img, corners, cfg):
    """마커 중심에서 (마커 한 변 × crop_half_markers) 만큼 잘라 Roboflow에 보내고,
    결과 좌표를 원본 사진 좌표로 되돌린다. 자를 범위가 사진 전체면 None."""
    c = np.asarray(corners, float).reshape(-1, 2)
    side = float(np.mean(np.linalg.norm(c - np.roll(c, 1, axis=0), axis=1)))
    cx, cy = c.mean(0)
    hw = cfg.crop_half_markers * side
    h, w = img.shape[:2]
    x0, y0 = max(0, int(cx - hw)), max(0, int(cy - hw))
    x1, y1 = min(w, int(cx + hw)), min(h, int(cy + hw))
    if x1 - x0 >= w and y1 - y0 >= h:
        return None
    preds = _predict(img[y0:y1, x0:x1], cfg)
    out = []
    for p in preds:
        q = dict(p)
        if q.get("polygon") is not None:
            q["polygon"] = np.asarray(q["polygon"], float) + [x0, y0]
        bx0, by0, bx1, by1 = q["box"]
        q["box"] = (bx0 + x0, by0 + y0, bx1 + x0, by1 + y0)
        out.append(q)
    return out


def _map_preds(preds, fn):
    """AI가 찾은 것들의 좌표를 fn 으로 옮긴다 (돌리거나 줄여서 물어본 사진 → 원본)."""
    out = []
    for p in preds:
        q = dict(p)
        if q.get("polygon") is not None:
            q["polygon"] = fn(np.asarray(q["polygon"], float))
        x0, y0, x1, y1 = q["box"]
        c = fn(np.array([[x0, y0], [x1, y1]], float))
        q["box"] = (*c.min(0), *c.max(0))
        out.append(q)
    return out


def _beads(preds, cfg):
    return [p for p in preds if _is_bead(p["class"], cfg) and not any(k in p["class"].lower() for k in cfg.ignore_class_keywords)]


def _widest(preds, cfg):
    b = _beads(preds, cfg)
    return max(b, key=lambda p: cv2.contourArea(_pred_points(p).astype(np.float32))) if b else None


def _distinct_beads(beads, min_inside=0.5, side=800):
    """서로 다른 비드만 큰 것부터. AI가 같은 비드를 두 번 답하면 윤곽이 거의 그대로 겹친다 (2026-12-25 '비드가 여러 개' 잘못된 안내).
    작은 윤곽 넓이의 min_inside 이상이 더 큰 비드 안에 있으면 같은 비드로 본다.
    옆에 따로 있는 비드나, 한 비드가 길이 방향으로 끊겨 나온 조각은 겹치지 않으므로 따로 센다 (한쪽만 쟀다는 안내가 필요하다).
    개수·안내에만 쓴다. 재는 비드는 지금까지처럼 가장 큰 것."""
    if len(beads) < 2:
        return list(beads)
    polys = [_pred_points(p).astype(np.float32) for p in beads]
    lo = np.min([p.min(0) for p in polys], axis=0)
    s = min(1.0, side / max(float(np.max([p.max(0) - lo for p in polys])), 1.0))
    size = np.ceil((np.max([p.max(0) for p in polys], axis=0) - lo) * s).astype(int) + 1
    masks = []
    for p in polys:
        m = np.zeros((size[1], size[0]), np.uint8)
        cv2.fillPoly(m, [np.round((p - lo) * s).astype(np.int32)], 1)
        masks.append(m)
    kept = []
    for i in sorted(range(len(beads)), key=lambda i: -cv2.contourArea(polys[i])):
        area = max(cv2.countNonZero(masks[i]), 1)
        if all(cv2.countNonZero(masks[i] & masks[j]) < min_inside * area for j in kept):
            kept.append(i)
    return [beads[i] for i in kept]


def _distinct_defects(others):
    """같은 자리에 같은 이름의 결함을 두 번 답한 것은 하나로 (2026-12-26). 결함 하나마다 점수를 깎으므로 두 번 깎이지 않게.
    새 AI 모델은 겹친 답을 스스로 거르지 않는다. 순서는 AI가 답한 그대로."""
    keep = set()
    for name in {p["class"].lower() for p in others}:
        keep |= {id(p) for p in _distinct_beads([p for p in others if p["class"].lower() == name])}
    return [p for p in others if id(p) in keep]


def _cut_neck(poly, side=64.0, share=0.14):
    """비드 윤곽에 가는 목으로 이어 붙은 조각(비드 밖 그림자·판 틈)이 있으면 떼어낸다 (2026-12-26, 새 AI 모델에서 가끔 나옴).
    비드 폭의 share × 2 보다 가는 곳을 끊어 봐서 두 조각 이상이 되면 가장 큰 조각만 남긴다. 떨어지는 조각이 없으면 윤곽을 그대로 둔다."""
    p = np.asarray(poly, np.float32)
    short = min(cv2.minAreaRect(p)[1])
    if short < 4:
        return poly
    s = side / short
    lo = p.min(0)
    q = np.round((p - lo) * s).astype(np.int32) + 4
    m = np.zeros(tuple(q.max(0)[::-1] + 5), np.uint8)
    cv2.fillPoly(m, [q], 1)
    r = max(2, int(round(side * share)))
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    n, lab, stat, _ = cv2.connectedComponentsWithStats(cv2.erode(m, k))
    if n <= 2:
        return poly
    big = 1 + int(np.argmax(stat[1:, cv2.CC_STAT_AREA]))
    if stat[big, cv2.CC_STAT_AREA] < 0.8 * stat[1:, cv2.CC_STAT_AREA].sum():
        return poly  # 비슷한 크기로 갈라지면 어느 쪽이 비드인지 모르므로 그대로
    keep = cv2.dilate((lab == big).astype(np.uint8), k) & m
    cs = cv2.findContours(keep, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]
    c = max(cs, key=cv2.contourArea).reshape(-1, 2).astype(np.float64)
    return (c - 4) / s + lo


def _long_px(p):
    return max(cv2.minAreaRect(_pred_points(p).astype(np.float32))[1])


def _ask_turned(img, cfg, quarter, scale=1.0):
    """시계 방향 90° × quarter 돌려서 묻고, 결과를 돌리기·줄이기 전 좌표로."""
    t, back = bead_view.turn(img, quarter)
    return _map_preds(_predict(t, cfg), lambda p: back(p) / scale)


def _find_laser_bead(img, corners, cfg):
    """평판 레이저 사진: 레이저를 지우고 밝기를 고르게 한 사진을, 비드가 세로로 서게 돌려서 묻는다 (비드는 레이저 선과 직각).
    못 찾거나 레이저 선 구간의 일부만 덮으면 거꾸로 세워 한 번 더, 그래도 없으면 마커 주변만 잘라 한 번 더.
    반환 (예측, 기록). 비드처럼 길쭉하지 않은 윤곽은 비드로 받지 않는다."""
    c = np.asarray(corners, float).reshape(-1, 2)
    px_mm = float(np.mean(np.linalg.norm(c - np.roll(c, 1, axis=0), axis=1))) / cfg.marker_size_mm
    view, s, hor, pts = bead_view.laser_free(img, px_mm, cfg.laser_view_side)
    q0 = 0 if hor else 1
    log = {"quarter": q0, "tries": 0, "cover": []}
    first, best = None, None  # best: (덮은 비율, 예측)
    for q in (q0, q0 + 2):
        try:
            preds = _ask_turned(view, cfg, q, s)
        except Exception:  # noqa: BLE001 (첫 번째는 그대로 알리고, 다시 묻기 실패는 앞 결과 유지)
            if first is None:
                raise
            break
        log["tries"] += 1
        first = preds if first is None else first
        b = _widest(preds, cfg)
        if b is None or not bead_view.is_long(_pred_points(b)):
            log["cover"].append(None)
            continue
        cover = bead_view.laser_cover(_pred_points(b) * s, pts, px_mm * s)
        log["cover"].append(-1.0 if cover is None else round(cover, 2))
        if cover is None or cover >= cfg.min_laser_cover:
            return preds, log
        if cover >= 0.5 and (best is None or cover > best[0] + 0.05):  # 절반도 못 덮으면 비드가 아닌 것일 때가 많다
            best = (cover, preds)
    if best is not None:
        return best[1], log
    if cfg.crop_retry:
        t, back = bead_view.turn(view, q0)
        cs = c * s
        try:
            preds = _predict_crop(t, cs if q0 == 0 else np.stack([view.shape[0] - cs[:, 1], cs[:, 0]], 1), cfg)
        except Exception:  # noqa: BLE001
            preds = None
        if preds is not None:
            log["tries"] += 1
            preds = _map_preds(preds, lambda p: back(p) / s)
            b = _widest(preds, cfg)
            if b is not None and bead_view.is_long(_pred_points(b)):
                cover = bead_view.laser_cover(_pred_points(b) * s, pts, px_mm * s)
                if cover is None or cover >= cfg.min_laser_cover:  # 자르면서 비드가 잘려 나간 것은 쓰지 않는다
                    return preds, log
    beads = {id(p) for p in _beads(first, cfg)}
    return [p for p in first if id(p) not in beads], log


def _box_of(p, max_points=120):
    """AI가 찾은 것 하나 (원본 px). 학습용 사진 받기에서 라벨로 쓴다.
    points: AI 윤곽 [x0, y0, x1, y1, ...] (COCO 모양). 꼭짓점이 많으면 0.5px 단위로 줄인다."""
    x0, y0, x1, y1 = p["box"]
    out = {"class": p["class"], "confidence": round(float(p.get("confidence", 0.0)), 3),
           "x": round(x0, 1), "y": round(y0, 1), "w": round(x1 - x0, 1), "h": round(y1 - y0, 1)}
    poly = p.get("polygon")
    if poly is not None and len(poly) >= 3:
        pts = np.asarray(poly, np.float32).reshape(-1, 1, 2)
        eps = 0.5
        while len(pts) > max_points:
            pts = cv2.approxPolyDP(np.asarray(poly, np.float32).reshape(-1, 1, 2), eps, True)
            eps *= 1.5
        if len(pts) >= 3:
            out["points"] = [round(float(v), 1) for v in pts.reshape(-1)]
    return out


def _height(img, H, k, geom, bead_mm, marker_mm, laser, has_laser):
    """레이저 높이. 반환 (높이 결과, AI 윤곽이 레이저 선이 솟은 폭보다 훨씬 넓으면 (줄인 윤곽, 줄인 길이) 아니면 None)."""
    try:
        lines = []
        h = laser_height.measure(img, H, k, geom, bead_mm, marker_mm, float(laser["block_mm"]), laser=has_laser, seen_lines=lines)
        return h, laser_edge.trim(bead_mm, geom, lines)
    except Exception as e:  # noqa: BLE001 (높이를 못 재도 폭·직진도·결함 결과는 그대로)
        print("[laser_height] 실패", type(e).__name__, str(e)[:200], flush=True)
        return {"status": "unclear", "block_mm": laser.get("block_mm")}, None


def analyze_image(img, cfg=None, predictions=None, progress=None, pipe_od_mm=None, extras=None, tilted_ok=False,
                  laser=None):
    """img: BGR 배열 또는 파일 경로. predictions: 테스트용(주면 Roboflow 호출 생략).
    progress: 단계 이름을 받는 함수 (marker → roboflow → measure). 앱 진행 표시용.
    pipe_od_mm: 배관 외경. 있으면 배관 방식(가운데 ±45°만 검사, 곡선 기준선).
    extras: dict 를 주면 extras["review_img"] 에 윤곽 2차 검토용 그림(BGR)을 넣어 준다.
    tilted_ok: 필렛처럼 일부러 기울여 찍는 사진이면 True (사진 검사에서 '기울어짐'을 빼고 본다).
    laser: {"block_mm": 기준 쇳조각 두께} 를 주면 레이저 선으로 비드 높이도 잰다 (평판 맞대기만, result.height).
    반환: (result dict, 확인용 그림, 보정 이미지)"""
    cfg = cfg or Config()
    out = _analyze(img, cfg, predictions, progress, pipe_od_mm, extras, tilted_ok, laser)
    if cfg.second_model and predictions is None and out[0].get("status") == "no_bead":
        out = _ask_second(out, img, cfg, pipe_od_mm, extras, tilted_ok, laser)
    return out


def _ask_second(out, img, cfg, pipe_od_mm, extras, tilted_ok, laser):
    """비드를 하나도 못 찾은 사진을 cfg.second_model 로 처음부터 한 번 더 분석한다 (지금은 이면만, config.for_side).
    그 모델도 못 찾거나 실패하면 처음 결과(비드 못 찾음)를 그대로 준다. 비드를 찾은 사진은 여기까지 오지 않아 값이 바뀌지 않는다."""
    first, calls = out[0], getattr(_calls, "n", 0)
    more = {} if extras is not None else None
    try:
        again = _analyze(img, replace(cfg, roboflow_model=cfg.second_model, second_model="", edge_expect_in_mm=None, class_confidence=None),
                         None, None, pipe_od_mm, more, tilted_ok, laser)
        found = again[0].get("status") == "ok"
        state = "found" if found else "not_found" if again[0].get("status") == "no_bead" else "failed"
    except Exception as e:  # noqa: BLE001 (한 번 더 묻기가 실패해도 처음 결과는 그대로)
        print("[second_model] 실패", type(e).__name__, flush=True)
        again, found, state = None, False, "failed"
    if found:
        out = again
        if extras is not None:
            extras.update(more)
    det = out[0].setdefault("detections", {})
    det["second_model"], det["vision_calls"] = state, calls + getattr(_calls, "n", 0)
    if found:
        out[0]["timing_s"] = round((first.get("timing_s") or 0) + (out[0].get("timing_s") or 0), 2)
    return out


def _analyze(img, cfg, predictions, progress, pipe_od_mm, extras, tilted_ok, laser):
    """AI 모델 하나로 분석 (analyze_image 의 본체)."""
    t0 = time.time()
    _calls.n = 0
    if isinstance(img, str):
        img = cv2.imread(img, cv2.IMREAD_COLOR)
        if img is None:
            return _error("image_read_failed"), None, None
    res = {"engine_version": ENGINE_VERSION, "status": "ok", "warnings": [],
           "image": {"width": img.shape[1], "height": img.shape[0]},
           "marker": {"dict": cfg.marker_dict, "id": cfg.marker_id, "size_mm": cfg.marker_size_mm}}
    step = progress or (lambda name: None)
    step("marker")
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    marker_laser = None  # 레이저 선이 마커를 덮어 못 찾았을 때 선을 지우고 다시 찾은 기록
    try:
        corners = mk.detect_marker(gray, cfg, tilted_ok)
    except mk.MarkerNotFound as e:
        corners = None
        if laser_height.has_laser(img):
            # 레이저 선이 마커를 덮으면 마커를 못 찾는다 → 선을 좁게 지운 흑백 사진으로 한 번 더 (모서리·테두리 확인 포함)
            marker_laser = "not_found"
            try:
                found = laser_height.find_marker_under_laser(img, lambda g: mk.detect_marker(g, cfg, tilted_ok))
                if found is not None:
                    corners, gray = found
                    marker_laser = "found"
            except mk.MarkerNotFound:
                pass
            except Exception:  # noqa: BLE001 — 다시 찾기가 실패해도 원래 안내로
                marker_laser = "failed"
        if corners is None:
            err = _error("marker_not_found", str(e))
            if marker_laser:  # 그래도 못 찾으면 다시 찍기 안내
                err["hint"] = "laser_on_marker"
            return err, None, None
    res["marker"].update(mk.marker_quality(corners))
    # 사진 검사 (반사는 비드를 찾은 뒤에 더한다). 결과는 막지 않고 '다시 찍기' 안내로만 쓴다
    res["photo_check"] = photo_check.check(gray, corners, cfg, res["marker"]["side_ratio"])
    if tilted_ok:
        res["photo_check"]["issues"] = [i for i in res["photo_check"]["issues"] if i != "tilted"]
    H = rectify.marker_homography(corners, cfg)  # 원본 px -> 보정 px (1px=0.1mm)
    k = cfg.px_per_mm

    def to_mm(pts):
        return rectify.transform_points(H, pts) / k

    marker_mm = to_mm(corners)
    step("roboflow")
    crop_retry = None  # None: 안 함, found / not_found / failed
    view_log, turn_retry = None, None  # 비드를 세워서 물은 기록 (평판)
    plate = cfg.upright and not pipe_od_mm and not tilted_ok
    has_laser = laser_height.has_laser(img) if predictions is None and plate else None   # 한 번 본 답은 높이 잴 때도 쓴다
    if has_laser:
        laser_retry = None
        try:
            predictions, view_log = _find_laser_bead(img, corners, cfg)
        except Exception as e:  # 네트워크·키 오류
            return _error("roboflow_failed", str(e)), None, None
        if view_log["tries"] > 1:
            laser_retry = "found" if _has_bead(predictions, cfg) else "not_found"
    elif predictions is None:
        try:
            predictions = _predict(img, cfg)
        except Exception as e:  # 네트워크·키 오류
            return _error("roboflow_failed", str(e)), None, None
        lasered = None if _has_bead(predictions, cfg) else laser_height.has_laser(img) if has_laser is None else has_laser
        if plate and not _has_bead(predictions, cfg):
            # 비드가 가로로 누우면 AI가 놓친다 → 90° 돌려 세워서 다시 (사진 전체라 비드가 잘리지 않는다)
            try:
                retry = _ask_turned(img, cfg, 1)
                turned = _widest(retry, cfg)
                turned = turned if turned is not None and bead_view.is_long(_pred_points(turned)) else None
                turn_retry = "found" if turned is not None else "not_found"
            except Exception:  # noqa: BLE001 (다시 묻기 실패는 원래 결과 유지)
                retry, turned, turn_retry = None, None, "failed"
        else:
            retry, turned = None, None
        sure = turned is not None and turned["confidence"] >= cfg.turn_sure
        # 레이저 사진은 원래 사진을 잘라 다시 묻지 않고 바로 레이저 지운 사진으로 (AI 호출 한 번 아끼기, 박사 2026-12-10)
        if cfg.crop_retry and not _has_bead(predictions, cfg) and not lasered and not sure:
            # 멀리서 찍으면 비드가 작아 AI가 놓친다 → 마커 주변만 잘라 다시 보낸다
            # 결과는 경고가 아니라 detections.crop_retry 에 남긴다 (앱 화면에 보일 문구가 아님)
            try:
                near = _predict_crop(img, corners, cfg)
                crop_retry = "found" if near is not None and _has_bead(near, cfg) else "not_found"
            except Exception:  # noqa: BLE001 (재검출 실패는 원래 결과 유지)
                near, crop_retry = None, "failed"
            if crop_retry == "found":
                if turned is not None:  # 둘 다 찾았으면 더 확실한 쪽 (잘려서 짧아진 것은 쓰지 않는다)
                    n = _widest(near, cfg)
                    if n["confidence"] <= turned["confidence"] or _long_px(n) < 0.9 * _long_px(turned):
                        crop_retry = "not_used"
                if crop_retry == "found":
                    if turned is not None:
                        turn_retry = "not_used"
                    predictions, turned = near, None
        if turned is not None:
            predictions = retry
        laser_retry = None  # None: 안 함, found / not_found / failed
        if not _has_bead(predictions, cfg) and lasered:
            # 레이저 사진: AI가 레이저 비친 비드를 배운 적이 없어 놓칠 수 있다 → 초록 선을 지운 사진으로 한 번 더
            # (윤곽만 이 사진에서 받고, 높이는 아래에서 원래 사진으로 잰다)
            try:
                clean = laser_height.remove_laser(img)
                retry = _predict(clean, cfg)
                if not _has_bead(retry, cfg) and cfg.crop_retry:
                    retry = _predict_crop(clean, corners, cfg) or retry
                laser_retry = "found" if _has_bead(retry, cfg) else "not_found"
                if laser_retry == "found":
                    predictions = retry
            except Exception:  # noqa: BLE001 (다시 묻기 실패는 원래 결과 유지)
                laser_retry = "failed"
    else:
        laser_retry = None
    step("measure")
    if extras is not None:
        extras["predictions"] = predictions  # 시험 도구에서 같은 AI 결과로 다시 재 볼 때
    res["detections"] = {"vision_calls": getattr(_calls, "n", 0), "crop_retry": crop_retry, "laser_retry": laser_retry, "turn_retry": turn_retry, "bead_view": view_log, "marker_laser": marker_laser, "classes": sorted({p["class"] for p in predictions}),
                         # AI가 찾은 상자 (원본 px, 왼쪽 위 x·y + 폭·높이): 학습용 사진 받기의 라벨
                         "boxes": [_box_of(p) for p in predictions]}
    predictions = [p for p in predictions if not any(k in p["class"].lower() for k in cfg.ignore_class_keywords)]
    beads = [p for p in predictions if _is_bead(p["class"], cfg)]
    others = _distinct_defects([p for p in predictions if not _is_bead(p["class"], cfg)])
    distinct = _distinct_beads(beads)  # 같은 비드를 두 번 답한 것은 하나로 (AI가 답한 그대로는 boxes 에 남는다)
    res["detections"]["bead_count"] = len(distinct)

    bead_mm, geom = None, None
    if not beads:
        res["status"] = "no_bead"
    else:
        best = max(beads, key=lambda p: cv2.contourArea(_pred_points(p).astype(np.float32)))
        if best["polygon"] is None:
            res["warnings"].append("bead_box_only")
        else:
            best = {**best, "polygon": _cut_neck(best["polygon"])}
        if len(distinct) > 1:
            res["warnings"].append("multiple_beads")
        bead_mm = to_mm(_pred_points(best))
        try:
            refine = None
            if cfg.edge_refine and not pipe_od_mm:  # 평판만 (배관은 아직 실측 검증 전)
                # '있을 법한 자리' 가중은 맞대기만: 필렛은 AI 윤곽 치우침을 실측으로 확인한 적이 없어 예전 그대로
                ecfg = replace(cfg, edge_expect_sigma_mm=0.0) if tilted_ok else cfg
                refine = lambda st, to_plane: edges.refine_stations(gray, H, to_plane, st, ecfg)  # noqa: E731
            ends = None
            if cfg.plate_end and not pipe_od_mm and not tilted_ok:  # 평판 맞대기만
                has_laser = laser_height.has_laser(img) if has_laser is None else has_laser

                def ends(g):
                    try:
                        return plate_ends.find(img, H, k, g, marker_mm, has_laser, cfg.plate_end_min_score)
                    except Exception as e:  # noqa: BLE001 (못 찾으면 지금까지처럼 비드 끝에서)
                        print("[plate_ends] 실패", type(e).__name__, str(e)[:200], flush=True)
                        return None, None
            res["bead"], geom = measure.measure_bead(bead_mm, marker_mm.mean(0), cfg, pipe_od_mm, refine, ends)
            if laser is not None and not pipe_od_mm:
                res["height"], cut = _height(img, H, k, geom, bead_mm, marker_mm, laser, has_laser)
                if cut is not None:   # AI 윤곽이 그라인더 자국·탄 자리까지 비드로 본 사진 → 줄인 윤곽으로 처음부터 다시
                    try:
                        again = measure.measure_bead(cut[0], marker_mm.mean(0), cfg, None, refine, ends)
                    except ValueError:   # 줄인 윤곽으로 못 재면 AI 윤곽 그대로
                        again = None
                    if again is not None:
                        (res["bead"], geom), bead_mm = again, cut[0]
                        res["bead"]["laser_cut_mm"] = cut[1]
                        best = {**best, "polygon": rectify.transform_points(np.linalg.inv(H), bead_mm * k)}
                        res["height"], _ = _height(img, H, k, geom, bead_mm, marker_mm, laser, has_laser)
            res["bead"]["edge_refined"] = refine is not None
            res["bead"]["confidence"] = round(best["confidence"], 3)
        except ValueError as e:
            res["status"] = str(e)
        g = photo_check.glare_percent(gray, _pred_points(best))
        res["photo_check"]["metrics"]["glare_percent"] = round(g, 2)
        if g > cfg.check_max_glare_percent:
            res["photo_check"]["issues"].append("glare")

    defects = []
    for p in others:
        pts = to_mm(_pred_points(p))
        defects.append((measure.measure_defect(p, pts, geom, cfg), pts))
    res["defects"] = [d for d, _ in defects if not d["in_end_zone"]]
    res["defects_end_zone"] = [d for d, _ in defects if d["in_end_zone"]]

    # 보정 이미지: 마커 + 비드 + 결함을 감싸는 영역
    region = [marker_mm] + ([bead_mm] if bead_mm is not None else []) + [p for _, p in defects]
    region_px = np.vstack(region) * k
    try:
        rect_img, Hc = rectify.warp_region(img, H, region_px, cfg)
    except ValueError:
        res["warnings"].append("rectify_too_large")
        res["timing_s"] = round(time.time() - t0, 2)
        return res, None, None
    offset = (Hc @ np.linalg.inv(H))[:2, 2]

    def to_px(p_mm):
        return p_mm * k + offset

    vis = visualize.draw(rect_img, cfg, to_px, bead_mm, geom, defects, marker_mm)
    if geom is not None:
        # 확인 그림을 비드가 가로로 눕고 시작(마커 쪽)이 왼쪽에 오게 돌린다 → 앱 그래프와 위치가 맞음
        # 마커는 빼고 비드(+결함)만 잘라서, 그림 폭이 그래프의 가로(비드 길이)와 거의 같게 한다
        keep_pts = np.vstack([bead_mm] + [p for _, p in defects])
        vis, res["check_layout"] = _align_to_bead(vis, geom, keep_pts, k, offset, cfg)
        if extras is not None:
            try:
                def align(im):
                    out, layout = _align_to_bead(im, geom, keep_pts, k, offset, cfg)
                    return out if layout else None
                extras["review_img"] = review_image.make(rect_img, geom, to_px, align)
            except Exception:  # noqa: BLE001 (검토 그림이 없으면 검토만 건너뛴다)
                extras["review_img"] = None
    res["rectified"] = {"px_per_mm": k, "width": rect_img.shape[1], "height": rect_img.shape[0]}
    res["timing_s"] = round(time.time() - t0, 2)
    return res, vis, rect_img


def _align_to_bead(vis, geom, region_mm, k, offset, cfg, max_side_px=6000):
    """보정 그림(px)을 비드 좌표계로 회전·자르기. 가로 = 시작에서 거리(mm), 세로 = 비드 폭 방향.
    반환 layout: 그림 왼쪽·오른쪽 끝이 시작에서 몇 mm인지(x_start_mm, x_end_mm),
    dev_sign = 직진도 이탈값에 곱하면 그림의 위쪽이 그래프의 + 가 됨."""
    u = np.asarray(geom["u"], float)
    v = np.array([-u[1], u[0]])  # 회전만 (뒤집기 없음)
    c = np.asarray(geom["origin"], float)
    xmin = float(geom["xmin"])
    mx, my = 5.0, 8.0  # 비드 둘레 여백 (mm): 가로, 세로
    s = (region_mm - c) @ u - xmin
    o = (region_mm - c) @ v
    s0, s1 = float(s.min() - mx), float(s.max() + mx)
    o0, o1 = float(o.min() - my), float(o.max() + my)
    w, h = int(np.ceil((s1 - s0) * k)), int(np.ceil((o1 - o0) * k))
    if max(w, h) > max_side_px:
        return vis, None
    off = np.asarray(offset, float)
    M = np.array([
        [u[0], u[1], -u @ off - k * (c @ u + xmin + s0)],
        [v[0], v[1], -v @ off - k * (c @ v + o0)],
    ])
    out = cv2.warpAffine(vis, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0))
    n = np.asarray(geom["n"], float)
    layout = {
        "x_start_mm": round(s0, 2), "x_end_mm": round(s1, 2),
        "width": w, "height": h,
        "dev_sign": -1 if float(n @ v) > 0 else 1,
    }
    return out, layout


def _error(code, detail=""):
    return {"engine_version": ENGINE_VERSION, "status": code, "detail": detail}
