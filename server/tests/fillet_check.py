"""평판 필렛 레이저 단면 시험 (박사 2026-12-16). 실제 시험 사진은 저장소에 넣지 않으므로 여기서는
틀이 맞는지만 본다: 마커 없는 사진 → 다시 찍기, 렌즈 값 읽기, 기준값(예시). 실행: python -m tests.fillet_check"""
import numpy as np

from engine import fillet


def main():
    blank = np.full((3000, 4000, 3), 120, np.uint8)
    r = fillet.analyze(blank, "26")
    assert r["status"] == "retake" and r["reason"] == "markers", r
    r = fillet.analyze(blank, "13")
    assert r["status"] == "retake" and r.get("lens") in (None, "ultrawide"), r
    r = fillet.analyze(blank, "")
    assert r["status"] == "retake", r
    assert fillet.UNEQUAL_MM == 2.0 and fillet.CONCAVE_MM == 1.5 and fillet.CONVEX_MAX_MM == 4.0
    print("평판 필렛 시험 통과")


if __name__ == "__main__":
    main()
