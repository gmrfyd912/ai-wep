"""사진 검사(engine/photo_check.py): 멀리서·기울여·흔들려·반사된 사진을 골라내는지.
실행: python -m tests.photo_check_check"""
import cv2
import numpy as np

from engine.analyze import analyze_image
from engine.config import Config
from tests.synthetic_check import camera, make_plane


def run():
    cfg = Config()
    rng = np.random.default_rng(3)
    plane, poly, _ = make_plane(cfg, rng, lambda t: 8.0 + 0 * t, lambda t: 0 * t)

    def issues(tilt=0.0, dist=1.0, blur=0.0, glare=False, tilted_ok=False):
        img, pts = camera(plane, poly, rng, tilt, 0.0, dist)
        if blur:
            img = cv2.GaussianBlur(img, (0, 0), blur)
        if glare:  # 비드 절반을 하얗게
            m = np.zeros(img.shape[:2], np.uint8)
            cv2.fillPoly(m, [np.round(pts).astype(np.int32)], 1)
            ys, xs = np.nonzero(m)
            sel = xs < np.median(xs)
            img[ys[sel], xs[sel]] = 255
        preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
        res, _, _ = analyze_image(img, cfg, predictions=preds, tilted_ok=tilted_ok)
        return res["photo_check"]["issues"], res["photo_check"]["metrics"]

    ok, m = issues()
    assert ok == [], (ok, m)
    # 사진을 크게 줄여 붙이면 AI가 보는 크기에서 1mm가 작아진다
    img, pts = camera(plane, poly, rng, 0.0, 0.0)
    big = cv2.copyMakeBorder(img, 2000, 2000, 2000, 2000, cv2.BORDER_CONSTANT, value=(40, 40, 40))
    preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts + 2000, "box": (0, 0, 1, 1)}]
    res, _, _ = analyze_image(big, cfg, predictions=preds)
    assert "marker_small" in res["photo_check"]["issues"], res["photo_check"]
    tl, m = issues(tilt=35.0)
    assert "tilted" in tl, (tl, m)
    tl2, _ = issues(tilt=35.0, tilted_ok=True)
    assert "tilted" not in tl2, tl2
    bl, m = issues(blur=4.0)
    assert "blurry" in bl, (bl, m)
    gl, m = issues(glare=True)
    assert "glare" in gl, (gl, m)
    print("photo_check_check OK")


if __name__ == "__main__":
    run()
