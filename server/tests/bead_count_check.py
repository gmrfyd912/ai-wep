"""비드 개수 세기: AI가 같은 비드를 두 번 답하면 하나로, 정말 따로 있으면 그대로 여러 개로 (2026-12-25).
실행: python -m tests.bead_count_check"""
import itertools

import numpy as np

from engine import analyze as an
from engine.analyze import analyze_image
from engine.config import Config
from tests.synthetic_check import camera, make_plane


def bar(x0, y0, x1, y1, conf=0.9, box_only=False):
    """축에 나란한 네모 비드 하나."""
    poly = None if box_only else np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], float)
    return {"class": "Weld_Bead", "confidence": conf, "polygon": poly, "box": (x0, y0, x1, y1)}


CASES = [
    ("하나", [bar(100, 100, 300, 3000)], 1),
    ("똑같이 두 번", [bar(100, 100, 300, 3000), bar(100, 100, 300, 3000, .4)], 1),
    ("조금 어긋나게 두 번", [bar(100, 100, 300, 3000), bar(130, 160, 330, 3060, .4)], 1),
    ("세 번", [bar(100, 100, 300, 3000), bar(110, 100, 300, 2900, .5), bar(90, 130, 300, 3000, .4)], 1),
    ("전체 하나 + 그 안의 조각 둘", [bar(100, 100, 300, 1500), bar(100, 100, 300, 3000, .5), bar(100, 1550, 300, 3000)], 1),
    ("상자만 있는 답이 두 번", [bar(100, 100, 300, 3000, box_only=True), bar(120, 90, 310, 2900, .5, True)], 1),
    ("나란히 떨어진 둘", [bar(100, 100, 300, 3000), bar(900, 100, 1100, 3000)], 2),
    ("나란히 맞닿은 둘", [bar(100, 100, 300, 3000), bar(295, 100, 495, 3000)], 2),
    ("나란한 둘, 하나는 두 번", [bar(100, 100, 300, 3000), bar(900, 100, 1100, 3000), bar(905, 100, 1100, 2900, .5)], 2),
    ("십자로 만나는 둘", [bar(1000, 100, 1200, 3000), bar(100, 1400, 2500, 1600)], 2),
    ("길이 방향으로 끊긴 둘", [bar(100, 100, 300, 1500), bar(100, 1520, 300, 3000)], 2),
    ("끊긴 둘이 끝에서 조금 겹침", [bar(100, 100, 300, 1500), bar(100, 1300, 300, 3000)], 2),
    ("멀리 있는 작은 것", [bar(100, 100, 300, 3000), bar(1400, 5, 1530, 180, .7)], 2),
]


def main():
    for name, beads, want in CASES:
        for order in itertools.permutations(beads):  # AI가 답한 순서와 상관없어야 한다
            got = len(an._distinct_beads(list(order)))
            assert got == want, f"{name}: {got}개 (맞는 값 {want}개)"
        print("  ok", name, want)

    # 사진 전체로: 두 번 답해도 재는 값·그림은 한 번 답했을 때와 같고, 안내만 사라진다 (맞대기·배관·필렛처럼 기울인 사진)
    cfg, rng = Config(), np.random.default_rng(1)
    plane, poly, _ = make_plane(cfg, rng, lambda t: 12 + 0 * t, lambda t: 0 * t)
    img, pts = camera(plane, poly, rng, 5, 0)[:2]
    pts = np.asarray(pts, float)

    def bead(p, conf):
        return {"class": "Weld_Bead", "confidence": conf, "polygon": p, "box": (*p.min(0), *p.max(0))}
    c = pts.mean(0)
    again = bead(c + (pts - c) * 0.97, 0.45)
    far = bead(pts - [0, 0.25 * np.ptp(pts[:, 0])], 0.5)
    for label, kw in (("맞대기", {}), ("배관", {"pipe_od_mm": 165.2}), ("필렛", {"tilted_ok": True})):
        one, pic1, _ = analyze_image(img, cfg, [bead(pts, 0.9)], **kw)
        two, pic2, _ = analyze_image(img, cfg, [again, bead(pts, 0.9)], **kw)
        sep, _, _ = analyze_image(img, cfg, [bead(pts, 0.9), far], **kw)
        assert one["status"] == two["status"] == "ok", (label, one["status"])
        assert two["detections"]["bead_count"] == 1 and "multiple_beads" not in two["warnings"], label
        assert len(two["detections"]["boxes"]) == 2, "AI가 답한 그대로는 남는다"
        assert one["bead"] == two["bead"] and one["defects"] == two["defects"] and np.array_equal(pic1, pic2), label
        assert sep["detections"]["bead_count"] == 2 and "multiple_beads" in sep["warnings"], label
        assert sep["bead"] == one["bead"], label
        print("  ok", label, "사진 전체")
    print("bead_count_check 통과")


if __name__ == "__main__":
    main()
