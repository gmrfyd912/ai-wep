"""같은 AI 결과로 재는 단계 전후 비교 + AI 윤곽을 그대로 저장해 두는 도구 (2026-12-24): 재는 단계만 고칠 때 AI를 다시 부르지 않고 같은 윤곽으로 전후를 비교하려고.
지금 비교: 판 끝에서 재기(engine/plate_ends.py) 끔(old) · 켬(new). 가장자리 가중 비교는 0.8.3 때 끝났다.

⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (JS 로 시작하는 줄이 결과). p = 앱이 고른 비드 윤곽(원본 px, 0.1px).
"""
import argparse
import csv
import json
import os
import sys
from dataclasses import replace

import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an  # noqa: E402
import scoring  # noqa: E402
from engine.config import Config  # noqa: E402
from photo_test import _bead_widths  # noqa: E402
from shape_test import like_app  # noqa: E402

CRIT = scoring._merge(scoring.DEFAULT_CRITERIA, {
    "height": {"enabled": True}, "width": {"points": 25}, "straight": {"points": 25}, "defects": {"points": 25}})  # 지금 앱 배점 25×4


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    a = ap.parse_args()
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        img = like_app(open(os.path.join(a.kit, r["photo"]), "rb").read())
        cfg, ex = Config(), {}
        blocks = [float(x) for x in str(r.get("block_mm") or "").split("/") if x] or [5.8]
        try:
            res, _, _ = an.analyze_image(img, cfg, None, None, None, ex, False, {"block_mm": blocks[0]})
        except Exception as e:  # noqa: BLE001 (키 값은 찍지 않는다)
            print("JS", json.dumps({"n": r["photo"], "st": type(e).__name__}), flush=True)
            continue
        o = {"n": r["photo"], "sz": [img.shape[1], img.shape[0]], "st": res.get("status"),
             "calls": (res.get("detections") or {}).get("vision_calls"), "beads": len(an._beads(ex.get("predictions") or [], cfg)),
             "distinct": (res.get("detections") or {}).get("bead_count"), "warn": res.get("warnings")}
        if o["beads"] > 1:  # 비드를 여러 개 답했으면 윤곽을 모두 (같은 비드를 두 번 답한 것인지 보려고)
            o["all"] = [[round(float(b["confidence"]), 3), [round(float(v), 1) for v in np.asarray(an._pred_points(b), float).reshape(-1)]]
                        for b in an._beads(ex["predictions"], cfg)]
        b = an._widest(ex.get("predictions") or [], cfg)
        if b is not None:
            o["conf"] = round(float(b["confidence"]), 3)
            o["p"] = [round(float(v), 1) for v in np.asarray(an._pred_points(b), float).reshape(-1)]
        if res.get("status") == "ok":  # 같은 AI 결과로 전(판 끝 끔)·후 (AI를 다시 부르지 않는다)
            for tag, c in (("old", replace(cfg, plate_end=False)), ("new", cfg)):
                for bl in blocks:
                    q, _, _ = an.analyze_image(img, c, ex["predictions"], None, None, None, False, {"block_mm": bl})
                    if (q.get("height") or {}).get("status") == "ok":
                        break
                w, h = q["bead"]["width"], q.get("height") or {}
                sc = scoring.score_of_row({"status": "ok", "result": q}, CRIT) or {}
                o[tag] = {"w": w["mean_mm"], "min": w["min_mm"], "max": w["max_mm"], "str": q["bead"]["straightness"]["max_dev_mm"],
                          "h": h.get("mean_mm"), "hs": h.get("status"), "score": sc.get("score"), "verdict": sc.get("verdict"),
                          "len": q["bead"]["length_mm"], "zone": [w["zone_start_mm"], w["zone_end_mm"]], "pe": w.get("plate_end_mm"),
                          "at": [w["at_start_10mm"], w["at_middle"], w["at_end_10mm"]], "lines": len(h.get("lines") or []),
                          "def": [[d["type"], d["pos_along_bead_mm"]] for d in q["defects"]],
                          "def_end": [[d["type"], d["pos_along_bead_mm"]] for d in q["defects_end_zone"]],
                          "parts": {k: v.get("points") for k, v in (sc.get("parts") or {}).items()}}
                if r.get("w_a10"):
                    ws = _bead_widths(img, ex["predictions"], c, r["a_end"], float(r["plate_len_mm"]), True)
                    o[tag]["err"] = [None if x != x else round(x - float(r[k]), 2) for x, k in zip(ws, ("w_a10", "w_mid", "w_end10"))]
        print("JS", json.dumps(o, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
