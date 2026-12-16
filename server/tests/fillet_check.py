"""평판 필렛 레이저 단면 시험 (박사 2026-12-16). 실제 시험 사진은 저장소에 넣지 않으므로 여기서는
틀이 맞는지만 본다: 마커 없는 사진 → 다시 찍기, 렌즈 값 읽기, 기준값(예시). 실행: python -m tests.fillet_check"""
import numpy as np

import fillet_score
import scoring
from engine import fillet

# 시험용 가짜 규정 세트 (실제 선급 숫자가 아니다)
FAKE_RS = {"name": "시험 세트", "manual": [
    {"name": "다리 길이 불균형 (필릿)", "joint": "fillet", "rule": "h ≤ 3mm + 0.1a", "formula": None},
    {"name": "과다 볼록 (필릿)", "joint": "fillet", "rule": "", "formula": {"base": 2.0, "coef": 0.1, "cap": 3.0}},
    {"name": "목두께 과다", "joint": "fillet", "rule": "h ≤ 2mm + 0.1a, 최대 3mm", "formula": None},
    {"name": "과다 덧살 (맞대기)", "joint": "butt", "rule": "h ≤ 9mm + 0.9b", "formula": {"base": 9, "coef": 0.9, "cap": 9}},
]}


def score_checks():
    rl = fillet_score.rule_limits(FAKE_RS)
    assert rl["unequal"] == (3.0, 0.1, None) and rl["convex"] == (2.0, 0.1, 3.0) and rl["over"] == (2.0, 0.1, 3.0), rl
    assert fillet_score.rule_limits(None) == {} and fillet_score.rule_limits({"manual": []}) == {}
    crit = scoring._merge(scoring.DEFAULT_CRITERIA, None)
    good = {"leg_flange": 7.0, "leg_web": 7.2, "throat": 5.1, "throats": [5.0, 5.1, 5.2], "convex": 0.4, "width": 10.0}
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=good, rl={})
    assert sc["kind"] == "fillet" and sc["score"] == 100, sc
    p = sc["parts"]
    assert p["size"]["state"] == "ok" and p["shape"]["issues"] == [] and p["width"]["max"] == 0 and not p["height"]["enabled"]
    # 목두께 부족 + 부등각장
    bad = dict(good, leg_flange=9.0, leg_web=5.0, throat=3.6, throats=[3.0, 4.2])
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=bad, rl={})
    assert sc["parts"]["size"]["state"] == "short" and "unequal" in sc["parts"]["shape"]["issues"] and sc["score"] < 80, sc
    # 규정 세트 식: 과다 한도 = 목표 5 + min(2 + 0.1×5, 3) = 7.5, 부등각장 한도 = 3 + 0.1×목두께
    sc = scoring.score(9.0, 10.0, 0.3, [], crit, fillet=bad, rl=rl)
    assert sc["parts"]["size"]["over_mm"] == 7.5 and "unequal" in sc["parts"]["shape"]["issues"]
    assert sc["parts"]["shape"]["unequal_mm"] == round(3 + 0.1 * 3.6, 2)
    # 균열은 불합격
    sc = scoring.score(9.0, 10.0, 0.3, ["crack"], crit, fillet=good, rl={})
    assert sc["verdict"] == "fail" and sc["score"] <= crit["fail_score_cap"]
    # 필렛 요약이 없는 필렛 자세: 예전 점수 그대로, 높이 안내는 끔
    old = scoring.score(9.0, 10.0, 0.3, [], crit)
    new = scoring.score(9.0, 10.0, 0.3, [], crit, joint="fillet")
    assert old["score"] == new["score"] and new["parts"]["height"]["enabled"] is False
    # 목록 행(결과 없음)에서도 같은 점수
    row = {"status": "ok", "position": "2F", "width_min_mm": 9.0, "width_max_mm": 10.0, "straight_max_dev_mm": 0.3,
           "defect_types": [], "fillet_summary": good}
    scoring._rule_limits = lambda: {}
    assert scoring.score_of_row(row, crit)["kind"] == "fillet"


def quality_checks():
    """다시 저장한 사진 알아보기: JPEG 화질 추정 (app.py 가 85 아래면 다시 찍기)"""
    import cv2
    import media
    img = np.random.default_rng(1).integers(0, 255, (64, 64, 3), np.uint8)
    for q in (95, 92, 85, 70):
        got = media.jpeg_quality(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, q])[1].tobytes())
        assert abs(got - q) <= 1, (q, got)
    assert media.jpeg_quality(cv2.imencode(".png", img)[1].tobytes()) is None
    assert media.jpeg_quality(b"") is None
    import app
    assert app.FILLET_MIN_SIDE == 3500 and app.FILLET_MIN_QUALITY == 85


def main():
    blank = np.full((3000, 4000, 3), 120, np.uint8)
    r = fillet.analyze(blank, "26")
    assert r["status"] == "retake" and r["reason"] == "markers", r
    r = fillet.analyze(blank, "13")
    assert r["status"] == "retake" and r.get("lens") in (None, "ultrawide"), r
    r = fillet.analyze(blank, "")
    assert r["status"] == "retake", r
    assert fillet.UNEQUAL_MM == 2.0 and fillet.CONCAVE_MM == 1.5 and fillet.CONVEX_MAX_MM == 4.0
    score_checks()
    quality_checks()
    print("평판 필렛 시험 통과")


if __name__ == "__main__":
    main()
