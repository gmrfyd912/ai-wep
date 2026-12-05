"""웰디 사용법 안내의 '예시 사진으로 연습 분석'에 쓰는 예시 사진·결과를 만든다 (합성 사진, 실제 사람 사진 아님).
실행: cd server && python -m tools.make_sample  → sample/photo.jpg, sample/check.jpg, sample/result.json"""
import json

import cv2
import numpy as np

from engine.analyze import analyze_image
from engine.config import Config
from engine.marker import _dictionary

S = 20


def plane_img(cfg, rng):
    W, H = 220, 140
    img = np.zeros((H * S, W * S, 3), np.float32)
    # 쇠판: 은회색 + 가로 결(연마 자국)
    base = np.array([168, 166, 160], np.float32)
    img[:] = base
    streak = (rng.normal(0, 1, (H * S, 1)) * 6)[..., None] + cv2.resize(
        rng.normal(0, 1, (H * S // 8, W * S // 64)).astype(np.float32), (W * S, H * S))[..., None] * 5
    img += streak + rng.normal(0, 4, img.shape)
    # 가장자리 어둡게 (빛)
    yy, xx = np.mgrid[0:H * S, 0:W * S]
    vig = 1 - 0.18 * (((xx / (W * S) - 0.5) ** 2 + (yy / (H * S) - 0.5) ** 2) * 2)
    img *= vig[..., None]
    # 마커
    m = cfg.marker_size_mm
    mx, my = 15.0, 15.0
    d = _dictionary(cfg.marker_dict)
    mimg = cv2.aruco.generateImageMarker(d, cfg.marker_id, int(m * S))
    cv2.rectangle(img, (int((mx - 5) * S), int((my - 5) * S)), (int((mx + m + 5) * S), int((my + m + 5) * S)), (245, 245, 245), -1)
    img[int(my * S):int(my * S) + mimg.shape[0], int(mx * S):int(mx * S) + mimg.shape[1]] = mimg[..., None]
    # 비드: 폭이 살짝 변하고 약간 휘어짐, 물결 무늬
    L = 130.0
    t = np.linspace(0, L, 500)
    w = 9.0 + 0.9 * np.sin(t / 13.0) + 0.4 * np.sin(t / 4.1)
    yc = 92 + 1.6 * np.sin(t / 45.0)
    x = 68 + t
    poly = np.vstack([np.stack([x, yc - w / 2], 1), np.stack([x, yc + w / 2], 1)[::-1]])
    # 열 변색(비드 둘레 노랑·파랑 띠)
    for k, col in ((3.2, (120, 140, 175)), (2.0, (95, 120, 170)), (1.0, (130, 110, 95))):
        p2 = np.vstack([np.stack([x, yc - w / 2 - k], 1), np.stack([x, yc + w / 2 + k], 1)[::-1]])
        cv2.fillPoly(img, [np.round(p2 * S).astype(np.int32)], col, cv2.LINE_AA)
    mask = np.zeros(img.shape[:2], np.uint8)
    cv2.fillPoly(mask, [np.round(poly * S).astype(np.int32)], 255, cv2.LINE_AA)
    bead = np.zeros_like(img)
    ripple = 0.5 + 0.5 * np.cos(((xx / S - 68) - 0.35 * np.abs(yy / S - 92)) * 2 * np.pi / 2.2)
    shade = 1 - (np.abs(yy / S - 92) / 6.0).clip(0, 1) ** 2  # 가운데가 볼록하게 밝음
    tone = 70 + 70 * shade + 35 * ripple
    bead[..., 0], bead[..., 1], bead[..., 2] = tone * 0.92, tone * 0.95, tone
    a = (mask / 255.0)[..., None]
    img = img * (1 - a) + bead * a
    return np.clip(img, 0, 255).astype(np.uint8), poly


def main():
    cfg = Config()
    rng = np.random.default_rng(7)
    plane, poly = plane_img(cfg, rng)
    h, w = plane.shape[:2]
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    k = np.tan(np.radians(8)) * 0.35
    dst = np.array([[w * k, 0], [w * (1 - k), 0], [w, h], [0, h]], np.float32)
    Hall = np.diag([0.45, 0.45, 1.0]) @ np.vstack([cv2.getRotationMatrix2D((w / 2, h / 2), 3, 0.85), [0, 0, 1]]) @ cv2.getPerspectiveTransform(src, dst)
    img = cv2.warpPerspective(plane, Hall, (int(w * 0.45), int(h * 0.45)), flags=cv2.INTER_AREA, borderValue=(55, 58, 62))
    img = cv2.GaussianBlur(img, (3, 3), 0.7)
    pts = cv2.perspectiveTransform((poly * S).reshape(-1, 1, 2), Hall).reshape(-1, 2)
    pts = pts[np.linspace(0, len(pts) - 1, 90).astype(int)] + rng.normal(0, 0.8, (90, 2))
    preds = [{"class": "weld_bead", "confidence": 0.93, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    res, vis, _ = analyze_image(img, cfg, predictions=preds)
    assert res["status"] == "ok", res
    cv2.imwrite("sample/photo.jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
    cv2.imwrite("sample/check.jpg", vis, [cv2.IMWRITE_JPEG_QUALITY, 85])
    with open("sample/result.json", "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, default=lambda o: o.tolist() if hasattr(o, "tolist") else float(o))
    b = res["bead"]
    print("ok", b["width"]["mean_mm"], b["straightness"]["max_dev_mm"], img.shape)


if __name__ == "__main__":
    main()
