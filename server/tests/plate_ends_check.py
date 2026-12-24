"""판 끝 찾기(engine/plate_ends.py) 확인: 그린 판으로 — 보조판까지 이어진 비드, 보조판 없는 비드, 판보다 짧은 비드, 분필 선, 판 끝이 안 보이는 사진.
실행: python -m tests.plate_ends_check"""
import sys

import cv2
import numpy as np

from engine.analyze import analyze_image
from engine.config import Config
from engine.marker import _dictionary

PX = 10  # px/mm
W, H = 340, 230  # 작업대 mm


def draw(x0, x1, b0, b1, tabs=True, chalk=(), glare=0):
    """판 [x0, x1]mm, 비드 [b0, b1]mm (가로, 가운데 y=115). 반환 (사진, 비드 윤곽 px)."""
    rng = np.random.default_rng(3)
    im = np.full((H * PX, W * PX, 3), 175, np.uint8)
    r = lambda a, b, c, d, col: cv2.rectangle(im, (int(a * PX), int(b * PX)), (int(c * PX), int(d * PX)), col, -1)  # noqa: E731
    if tabs:
        r(x0 - 45, 90, x1 + 45, 140, (60, 75, 105))
    r(x0, 20, x1, 210, (120, 105, 90))
    for c in chalk:
        r(c, 30, c + 2, 85, (215, 215, 215))
        r(c, 145, c + 2, 200, (215, 215, 215))
    r(b0, 107, b1, 123, (70, 75, 80))
    m = cv2.aruco.generateImageMarker(_dictionary(Config().marker_dict), Config().marker_id, 30 * PX)
    mx = int((x0 + x1) / 2) - 15
    r(mx - 3, 32, mx + 33, 68, (255, 255, 255))
    im[35 * PX:65 * PX, mx * PX:(mx + 30) * PX] = m[..., None]
    im = np.clip(im + rng.normal(0, 6, im.shape), 0, 255).astype(np.uint8)
    return im, np.array([[b0, 107], [b1, 107], [b1, 123], [b0, 123]], float) * PX


def run(im, poly, **kw):
    p = [{"class": "weld_bead", "confidence": 0.9, "polygon": poly, "box": (*poly.min(0), *poly.max(0))}] + kw.pop("more", [])
    res, vis, _ = analyze_image(im, Config(**kw), predictions=p)
    assert res["status"] == "ok" and vis is not None, res
    return res


def ends(res):
    """사진 왼쪽·오른쪽 끝 순서로 (판 끝까지 mm)."""
    return res["bead"]["width"].get("plate_end_mm")


def main():
    # 1) 비드가 보조판으로 왼쪽 15, 오른쪽 25mm 이어짐 → 판 끝에서 10mm
    im, poly = draw(70, 270, 55, 295)
    dot = np.array([[60, 113], [62, 113], [62, 115], [60, 115]], float) * PX   # 보조판 위 결함
    dot2 = dot + [90 * PX, 0]                                                    # 판 위 결함
    more = [{"class": "porosity", "confidence": 0.9, "polygon": q, "box": (*q.min(0), *q.max(0))} for q in (dot, dot2)]
    r = run(im, poly, more=more)
    e, w = ends(r), r["bead"]["width"]
    got = sorted([e["start"], e["end"]])
    assert abs(got[0] - 15) < 1.5 and abs(got[1] - 25) < 1.5, e
    assert abs(w["zone_start_mm"] - (e["start"] + 10)) < 0.11 and abs(w["zone_end_mm"] - (r["bead"]["length_mm"] - e["end"] - 10)) < 0.11, w
    assert len(r["defects"]) == 1 and len(r["defects_end_zone"]) == 1, (r["defects"], r["defects_end_zone"])
    off = run(im, poly, plate_end=False)
    assert ends(off) is None and off["bead"]["width"]["zone_start_mm"] == 10.0
    # 필렛·배관은 예전 그대로
    p = [{"class": "weld_bead", "confidence": 0.9, "polygon": poly, "box": (*poly.min(0), *poly.max(0))}]
    for kw in ({"tilted_ok": True}, {"pipe_od_mm": 500}):
        x, _, _ = analyze_image(im, Config(), predictions=p, **kw)
        assert ends(x) is None, kw
    print("보조판까지 이어진 비드", e, "ok")

    # 2) 보조판 없이 판 끝에서 끝나는 비드, 판보다 짧은 비드 → 예전처럼 비드 끝에서 10mm
    for b0, b1 in ((70, 270), (85, 250)):
        im, poly = draw(70, 270, b0, b1, tabs=False)
        r = run(im, poly)
        o = run(im, poly, plate_end=False)
        r.pop("timing_s"), o.pop("timing_s")
        assert ends(r) is None and r == o, ends(r)
    print("보조판 없는 비드·짧은 비드 ok")

    # 3) 판 끝이 사진 안에 없고 분필 선만 있으면 짐작하지 않는다
    im, poly = draw(5, 335, 60, 280, tabs=False, chalk=(80, 250))
    assert ends(run(im, poly)) is None
    # 4) 분필 선이 있어도 진짜 판 끝을 고른다
    im, poly = draw(70, 270, 55, 295, chalk=(95, 240))
    e = ends(run(im, poly))
    got = sorted([e["start"], e["end"]])
    assert abs(got[0] - 15) < 1.5 and abs(got[1] - 25) < 1.5, e
    print("분필 선 ok")

    # 5) 선급 검사 범위(가운데 150mm)는 판 가운데 기준, 리포트 설명도 판 기준
    import report
    import rules
    im, poly = draw(70, 270, 65, 305)
    r = run(im, poly)
    e = ends(r)
    rs = {"id": "t", "items": {"crack": {"check": True, "allowed": False}}, "options": {"plate_zone_mm": 150}}
    z = (rules.judge(r, rs) or {}).get("zone")
    L = r["bead"]["length_mm"]
    mid = ((e["start"] or 0) + L - (e["end"] or 0)) / 2
    assert z and abs((z["start_mm"] + z["end_mm"]) / 2 - mid) < 0.2, (z, mid)
    assert "run-off tabs" in report._plate_zone(r["bead"]) and "first and last" in report._plate_zone({"width": {}})
    print("선급 범위·리포트 ok")
    print("plate_ends ok")


if __name__ == "__main__":
    sys.exit(main())
