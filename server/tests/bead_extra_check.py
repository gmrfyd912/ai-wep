"""4단계 물결 간격·양 끝 시험 (engine/bead_extra.py). 합성 평판 비드에 물결 무늬를 그려 정답 간격과 비교.
실행: python -m tests.bead_extra_check"""
import cv2
import numpy as np

from engine.analyze import analyze_image
from engine.config import Config
from tests.synthetic_check import S, camera, make_plane


def case(name, period_fn, width_fn=lambda t: 8.0 + 0 * t, tilt=0.0, seed=7):
    cfg = Config()
    rng = np.random.default_rng(seed)
    plane, poly, (t, w, yc) = make_plane(cfg, rng, width_fn, lambda t: 0 * t)
    if period_fn is not None:
        xs = np.arange(int(70 * S), int(190 * S))
        tt = xs / S - 70
        phase = np.cumsum(1.0 / period_fn(tt)) / S * 2 * np.pi   # 간격이 바뀌어도 이어지는 물결
        mod = (28 * np.cos(phase)).astype(np.float32)
        y0, y1 = int((95 - 4) * S), int((95 + 4) * S)
        band = plane[y0:y1, xs[0]:xs[-1] + 1].astype(np.float32)
        inside = band.sum(2) < 300   # 비드 색 자리만
        band += (mod[None, :, None] * inside[..., None])
        plane[y0:y1, xs[0]:xs[-1] + 1] = np.clip(band, 0, 255).astype(np.uint8)
    img, pts = camera(plane, poly, rng, tilt, 0.0, 1.0, 0.5)
    preds = [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    res, _, _ = analyze_image(img, cfg, predictions=preds)
    ex = res.get("bead_extra") or {}
    r = ex.get("ripple") or {}
    print(f"{name:12s} 물결 {r.get('status')} 간격 {r.get('spacing_mm')} ({r.get('spacing_min_mm')}~{r.get('spacing_max_mm')}) "
          f"흩어짐 {r.get('spread_percent')}% 고름 {r.get('even')} | 양 끝 "
          f"{(ex.get('ends') or {}).get('marker_end')} / {(ex.get('ends') or {}).get('far_end')}")
    return ex


def main():
    ok = True
    ex = case("고른 3mm", lambda t: 3.0 + 0 * t)
    r = ex["ripple"]
    ok &= r["status"] == "ok" and abs(r["spacing_mm"] - 3.0) <= 0.3 and r["even"]
    ok &= ex["ends"]["marker_end"]["status"] == "ok" and ex["ends"]["far_end"]["status"] == "ok"
    ex = case("고른 2mm", lambda t: 2.0 + 0 * t)
    ok &= ex["ripple"]["status"] == "ok" and abs(ex["ripple"]["spacing_mm"] - 2.0) <= 0.3
    ex = case("2→5mm", lambda t: 2.0 + 3.0 * (t / 120))   # 속도가 점점 빨라짐
    r = ex["ripple"]
    ok &= r["status"] == "ok" and not r["even"] and r["spacing_max_mm"] - r["spacing_min_mm"] >= 1.5
    ex = case("기울기20", lambda t: 3.0 + 0 * t, tilt=20.0)
    ok &= ex["ripple"]["status"] == "ok" and abs(ex["ripple"]["spacing_mm"] - 3.0) <= 0.4
    ex = case("물결 없음", None)
    ok &= ex["ripple"]["status"] in ("unclear", "ok") and (ex["ripple"]["status"] == "unclear")
    # 양 끝: 마커 쪽 끝 11mm 가 가늘고(4mm), 반대쪽 끝 11mm 가 넓음(12mm)
    wf = lambda t: np.where(t < 11, 4.0, np.where(t > 109, 12.0, 8.0))  # noqa: E731
    ex = case("양 끝", lambda t: 3.0 + 0 * t, width_fn=wf)
    e = ex["ends"]
    ok &= e["marker_end"]["status"] == "narrow" and e["far_end"]["status"] == "wide"
    assert ok, "물결·양 끝 시험 실패"
    print("bead_extra_check OK")


if __name__ == "__main__":
    main()
