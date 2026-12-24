"""AI 윤곽을 그대로 저장해 두는 도구 (2026-12-24): 재는 단계만 고칠 때 AI를 다시 부르지 않고 같은 윤곽으로 전후를 비교하려고.

⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (JS 로 시작하는 줄이 결과). p = 앱이 고른 비드 윤곽(원본 px, 0.1px).
"""
import argparse
import csv
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an  # noqa: E402
from engine.config import Config  # noqa: E402
from shape_test import like_app  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    a = ap.parse_args()
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        img = like_app(open(os.path.join(a.kit, r["photo"]), "rb").read())
        cfg, ex = Config(), {}
        try:
            res, _, _ = an.analyze_image(img, cfg, None, None, None, ex, False, None)
        except Exception as e:  # noqa: BLE001 (키 값은 찍지 않는다)
            print("JS", json.dumps({"n": r["photo"], "st": type(e).__name__}), flush=True)
            continue
        o = {"n": r["photo"], "sz": [img.shape[1], img.shape[0]], "st": res.get("status"),
             "calls": (res.get("detections") or {}).get("vision_calls"), "beads": len(an._beads(ex.get("predictions") or [], cfg))}
        b = an._widest(ex.get("predictions") or [], cfg)
        if b is not None:
            o["conf"] = round(float(b["confidence"]), 3)
            o["p"] = [round(float(v), 1) for v in np.asarray(an._pred_points(b), float).reshape(-1)]
        print("JS", json.dumps(o, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
