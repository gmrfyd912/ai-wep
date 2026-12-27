"""비드·결함 찾는 AI 모델 바꾸기: 모델마다 맞춘 값, 이름 맞추기, 확신 기준, 겹친 결함, 윤곽의 가는 목 (2026-12-26).
실행: python -m tests.vision_model_check"""
import os

import numpy as np

from engine import analyze as an
from engine import config as ec
from engine import roboflow_client as rc
from tests.bead_count_check import bar


def second_model_check():
    """이면에서 비드를 하나도 못 찾았을 때만 2차 모델에 한 번 더 묻는다."""
    back, front = ec.for_side("back"), ec.for_side("front")
    assert (back.roboflow_model, back.second_model) == (ec.BACK_MODEL, ec.SECOND_MODEL) and front.second_model == ""
    seen, real = [], an._analyze

    def fake(answers):
        def run(img, cfg, predictions, progress, od, extras, tilted, laser):
            seen.append((cfg.roboflow_model, cfg.second_model, cfg.edge_expect_in_mm, cfg.class_confidence.get("porosity"), laser))
            an._calls.n = 2
            st = answers[cfg.roboflow_model]
            if st == "터짐":
                raise RuntimeError("x")
            if extras is not None:
                extras["review_img"] = cfg.roboflow_model
            return {"status": st, "who": cfg.roboflow_model, "timing_s": 1.0, "detections": {"vision_calls": 2}}, None, None
        return run
    try:
        for first, second, cfg, who, state, asked in (
                ("ok", "ok", back, ec.BACK_MODEL, None, 1),                       # 찾은 이면은 그대로, 묻지도 않음
                ("no_bead", "ok", back, ec.SECOND_MODEL, "found", 2),
                ("no_bead", "no_bead", back, ec.BACK_MODEL, "not_found", 2),
                ("no_bead", "roboflow_failed", back, ec.BACK_MODEL, "failed", 2),
                ("no_bead", "터짐", back, ec.BACK_MODEL, "failed", 2),
                ("marker_not_found", "ok", back, ec.BACK_MODEL, None, 1),
                ("no_bead", "ok", front, front.roboflow_model, None, 1)):         # 정면은 묻지 않음
            seen.clear()
            an._analyze = fake({ec.BACK_MODEL: first, front.roboflow_model: first, ec.SECOND_MODEL: second})
            ex = {}
            r = an.analyze_image(np.zeros((9, 9, 3), np.uint8), cfg, extras=ex, laser={"block_mm": 5.8})[0]
            assert (r["who"], r["detections"].get("second_model"), len(seen)) == (who, state, asked), (first, second, r, seen)
            assert r["detections"]["vision_calls"] == 2 * asked and ex["review_img"] == who
        seen.clear()
        an._analyze = fake({ec.BACK_MODEL: "no_bead", ec.SECOND_MODEL: "ok"})
        an.analyze_image(np.zeros((9, 9, 3), np.uint8), back)
        assert seen[1][:4] == (ec.SECOND_MODEL, "", 0.15, 30), seen
        an.analyze_image(np.zeros((9, 9, 3), np.uint8), back, predictions=[])   # 저장된 답으로 다시 잴 때는 묻지 않는다
        assert len(seen) == 3
    finally:
        an._analyze = real
    print("  ok 이면에서 못 찾을 때만 2차 모델")


def main():
    # 모델 이름 하나로 맞춘 값이 함께 바뀐다
    for m in ec.MODEL_VALUES:
        c = ec.Config(roboflow_model=m)
        assert c.edge_expect_in_mm == ec.MODEL_VALUES[m]["edge_expect_in_mm"] and c.class_confidence == ec.MODEL_VALUES[m]["class_confidence"]
    assert ec.Config(edge_expect_in_mm=0.0).edge_expect_in_mm == 0.0, "직접 준 값은 그대로"
    keep = os.environ.get("AIWEP_ROBOFLOW_MODEL")
    os.environ["AIWEP_ROBOFLOW_MODEL"] = ec.OLD_MODEL   # 되돌리기: 환경 변수 하나
    try:
        c = ec.Config()
        assert (c.roboflow_model, c.edge_expect_in_mm, c.class_confidence) == (ec.OLD_MODEL, 0.7, {})
    finally:
        os.environ.pop("AIWEP_ROBOFLOW_MODEL")
        if keep:
            os.environ["AIWEP_ROBOFLOW_MODEL"] = keep
    assert ec.for_side("back").roboflow_model == ec.BACK_MODEL and ec.for_side("front").roboflow_model == ec.Config().roboflow_model
    print("  ok 모델마다 맞춘 값")

    # 소문자로 답하는 새 모델도 저장되는 이름은 예전과 같다
    js = {"predictions": [{"class": n, "confidence": 0.9, "x": 5, "y": 5, "width": 2, "height": 2} for n in
                          ("weld_bead", "undercut", "Overlap", "porosity", "Lack of Fusion")]}
    assert [p["class"] for p in rc.parse_predictions(js)] == ["Weld_Bead", "Undercut", "Overlap", "Porosity", "Lack of Fusion"]

    # 물을 때는 가장 낮은 기준으로, 받을 때는 이름별 기준으로
    asked = {}

    class R:
        def raise_for_status(self):
            pass

        def json(self):
            return {"predictions": [{"class": n, "confidence": v, "x": 5, "y": 5, "width": 2, "height": 2} for n, v in
                                    (("weld_bead", .39), ("weld_bead", .41), ("undercut", .39), ("undercut", .4), ("overlap", .31), ("porosity", .29), ("porosity", .3))]}
    real, had = rc.requests.post, os.environ.get("ROBOFLOW_API_KEY")
    rc.requests.post = lambda url, params=None, **k: asked.update(url=url, **params) or R()
    os.environ["ROBOFLOW_API_KEY"] = "test"
    try:
        got = rc.predict(np.zeros((20, 20, 3), np.uint8), ec.Config(roboflow_model=ec.NEW_MODEL))
        assert asked["confidence"] == 30 and asked["url"].endswith("/" + ec.NEW_MODEL)
        assert [(p["class"], p["confidence"]) for p in got] == [("Weld_Bead", .41), ("Undercut", .4), ("Overlap", .31), ("Porosity", .3)]
        rc.predict(np.zeros((20, 20, 3), np.uint8), ec.Config(roboflow_model=ec.OLD_MODEL))
        assert asked["confidence"] == 40 and asked["url"].endswith("/" + ec.OLD_MODEL)
    finally:
        rc.requests.post = real
        os.environ.pop("ROBOFLOW_API_KEY")
        if had:
            os.environ["ROBOFLOW_API_KEY"] = had
    print("  ok 이름·확신 기준")

    # 겹쳐 답한 같은 결함은 하나, 이름이 다르거나 떨어져 있으면 그대로
    def d(name, *box, conf=.5):
        return {**bar(*box, conf=conf), "class": name}
    a, b, c1, e = d("Undercut", 0, 0, 100, 10), d("Undercut", 5, 1, 98, 11), d("Overlap", 0, 0, 100, 10), d("Undercut", 200, 0, 300, 10)
    assert an._distinct_defects([b, a, c1, e]) == [a, c1, e]
    assert an._distinct_defects([]) == []
    print("  ok 겹친 결함")

    # 가는 목으로 붙은 조각은 떼고, 멀쩡한 윤곽은 한 점도 바꾸지 않는다
    bead = np.array([[0, 0], [1000, 0], [1000, 100], [0, 100]], float)
    assert an._cut_neck(bead) is bead
    tail = np.array([[0, 0], [1000, 0], [1000, 100], [900, 100], [900, 120], [950, 120], [950, 200], [800, 200], [800, 120], [890, 120], [890, 100], [0, 100]], float)
    cut = an._cut_neck(tail)
    assert cut[:, 1].max() < 112 and abs(np.ptp(cut[:, 0]) - 1000) < 6, cut.max(0)
    half = np.array([[0, 0], [480, 0], [480, 48], [520, 48], [520, 0], [1000, 0], [1000, 100], [520, 100], [520, 52], [480, 52], [480, 100], [0, 100]], float)
    assert an._cut_neck(half) is half, "비슷한 크기로 갈라지면 그대로"
    print("  ok 윤곽의 가는 목")
    second_model_check()
    print("vision_model_check 통과")


if __name__ == "__main__":
    main()
