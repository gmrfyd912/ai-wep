"""사진 검사: 측정이 틀리기 쉬운 사진을 골라 '다시 찍기' 이유를 알려 준다.

2026-12-08 정확도 시험(accuracy-check/2026-12-08-시험)에서 정한 기준. 값은 Config 에서 바꿀 수 있다.
- marker_small: 비드가 사진에 너무 작게 찍힘 (멀리서 찍음). AI는 사진을 약 640칸으로 줄여서 보므로,
  그 크기에서 1mm가 몇 칸인지로 본다. 검증 사진 21장은 1.8~2.7칸.
- tilted: 휴대폰이 많이 기울어짐. 마커 네 변 길이 비율. 1.15를 넘은 사진 2장이 오차가 가장 컸다.
- blurry: 흔들림·초점 안 맞음. 마커(검은 칸과 흰 칸) 가장자리의 날카로움. 선명한 사진 3.7~4.1,
  일부러 흐리게 한 사진 1.7~2.3.
- glare: 비드 위가 하얗게 날아감(반사). 검증 사진은 비드 안 0.1~5%.
"""
import cv2
import numpy as np


def _side_px(corners):
    c = np.asarray(corners, float).reshape(-1, 2)
    return float(np.mean([np.linalg.norm(c[(i + 1) % 4] - c[i]) for i in range(4)]))


def marker_sharpness(gray, corners):
    """마커 주변을 마커 한 변 160px 크기로 맞춘 뒤, 가장 날카로운 가장자리의 밝기 기울기 / 명암 차."""
    c = np.asarray(corners, float).reshape(-1, 2)
    side = _side_px(c)
    if side < 8:
        return 0.0
    x0, y0 = c.min(0) - side * 0.15
    x1, y1 = c.max(0) + side * 0.15
    h, w = gray.shape[:2]
    crop = gray[int(max(0, y0)):int(min(h, y1)), int(max(0, x0)):int(min(w, x1))].astype(np.float32)
    if crop.size == 0:
        return 0.0
    s = 160.0 / side
    crop = cv2.resize(crop, None, fx=s, fy=s, interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR)
    lo, hi = np.percentile(crop, 5), np.percentile(crop, 95)
    gm = np.hypot(cv2.Sobel(crop, cv2.CV_32F, 1, 0), cv2.Sobel(crop, cv2.CV_32F, 0, 1))
    return float(np.percentile(gm, 99) / max(hi - lo, 1.0))


def glare_percent(gray, bead_poly_px):
    """비드 안에서 완전히 하얀(250 이상) 칸의 비율(%)."""
    m = np.zeros(gray.shape[:2], np.uint8)
    cv2.fillPoly(m, [np.round(np.asarray(bead_poly_px)).astype(np.int32)], 1)
    inside = gray[m > 0]
    return float((inside >= 250).mean() * 100) if inside.size else 0.0


def check(gray, corners, cfg, side_ratio, bead_poly_px=None):
    """반환: {"issues": [코드...], "metrics": {...}}. 문제가 없으면 issues 는 빈 목록."""
    px_mm = _side_px(corners) / cfg.marker_size_mm
    px_mm_ai = px_mm * 640.0 / max(gray.shape[:2])
    sharp = marker_sharpness(gray, corners)
    metrics = {"px_per_mm": round(px_mm, 2), "px_per_mm_ai": round(px_mm_ai, 2),
               "side_ratio": round(float(side_ratio), 3), "sharpness": round(sharp, 2)}
    issues = []
    if px_mm_ai < cfg.check_min_px_per_mm_ai:
        issues.append("marker_small")
    if side_ratio > cfg.check_max_side_ratio:
        issues.append("tilted")
    if sharp < cfg.check_min_sharpness:
        issues.append("blurry")
    if bead_poly_px is not None:
        g = glare_percent(gray, bead_poly_px)
        metrics["glare_percent"] = round(g, 2)
        if g > cfg.check_max_glare_percent:
            issues.append("glare")
    return {"issues": issues, "metrics": metrics}
