"""비드·결함 찾는 AI 모델 바꾸기: 모델마다 맞춘 값, 이름 맞추기, 확신 기준, 겹친 결함, 윤곽의 가는 목 (2026-12-26).
실행: python -m tests.vision_model_check"""
import os

import numpy as np

from engine import analyze as an
from engine import config as ec
from engine import roboflow_client as rc
from tests.bead_count_check import bar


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
    tail = np.array([[0, 0], [1000, 0], [1000, 100], [900, 100], [900, 104], [950, 104], [950, 180], [800, 180], [800, 104], [890, 104], [890, 100], [0, 100]], float)
    cut = an._cut_neck(tail)
    assert cut[:, 1].max() < 112 and abs(np.ptp(cut[:, 0]) - 1000) < 6, cut.max(0)
    half = np.array([[0, 0], [480, 0], [480, 48], [520, 48], [520, 0], [1000, 0], [1000, 100], [520, 100], [520, 52], [480, 52], [480, 100], [0, 100]], float)
    assert an._cut_neck(half) is half, "비슷한 크기로 갈라지면 그대로"
    print("  ok 윤곽의 가는 목")
    print("vision_model_check 통과")


if __name__ == "__main__":
    main()
