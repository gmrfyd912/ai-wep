"""앱에 올라온 원본 사진 여러 장을 두 모델로 앱과 똑같이 분석해 숫자로 남긴다 (2026-12-27, 2차 학습 비교).

plan 칸: 기록 번호 앞 8자리를 쉼표로. 필렛은 뒤에 f, 배관은 p+바깥지름(예: 1abf8ee5p60.5). 이면 사진(_back)은 예전 모델도 묻는다.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (Z 줄 = 줄여 담은 숫자 묶음). 사진은 실행이 끝나면 지운다.
"""
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ask_dump import KEY, emit, thumb  # noqa: E402
from engine import analyze as an  # noqa: E402
from engine.config import Config, OLD_MODEL  # noqa: E402
from shape_test import like_app  # noqa: E402

A = "s-workspace-24vsi/ai-wep-new-1-rfdetr-seg-2xlarge-t1"
B = "s-workspace-24vsi/ai-wep-new-2-rfdetr-seg-2xlarge-t1"


def one(a):
    f, how = a
    img = like_app(open(os.path.join(sys.argv[1], f), "rb").read())
    back = f.endswith("_back.jpg")
    fillet = how.startswith("f")
    od = float(how[1:]) if how.startswith("p") else None
    o = {"n": f[:8] + ("B" if back else ""), "how": how, "t": thumb(img), "r": {}}
    for tag, model in (("o", OLD_MODEL), ("a", A), ("b", B)):
        if tag == "o" and not back:
            continue
        ex, r = {}, {}
        try:
            res, _, _ = an.analyze_image(img, Config(roboflow_model=model), None, None, od, ex, fillet, None if fillet or od else {"block_mm": 5.8})
            r = {"st": res.get("status"), "calls": (res.get("detections") or {}).get("vision_calls")}
            if res.get("status") == "ok":
                w = res["bead"]["width"]
                r.update(w=w["mean_mm"], min=w["min_mm"], max=w["max_mm"], L=res["bead"].get("length_mm"),
                         s=(res["bead"].get("straightness") or {}).get("max_dev_mm"), h=(res.get("height") or {}).get("mean_mm"),
                         d=[[d["type"], d["length_mm"], d["confidence"]] for d in res.get("defects") or []])
            r["p"] = [[p["class"], round(float(p["confidence"]), 3), [round(float(v)) for v in np.asarray(an._pred_points(p), float).reshape(-1)]]
                      for p in ex.get("predictions") or []]
        except Exception as e:  # noqa: BLE001 (열쇠가 섞일 수 있어 줄여 찍는다)
            r["st"] = type(e).__name__ + ": " + str(e)[:80].replace(KEY, "*")
        o["r"][tag] = r
    return o


if __name__ == "__main__":
    how = {m[1]: m[2] or "" for m in re.finditer(r"([0-9a-f]{8})(f|p[0-9.]+)?", os.environ["PLAN"])}
    J = [(f, how.get(f[:8], "")) for f in sorted(os.listdir(sys.argv[1]))]
    with ThreadPoolExecutor(4) as ex:
        for o in ex.map(one, J):
            emit(o)
            print(o["n"], o["how"], {k: (v.get("st"), v.get("w"), len(v.get("d") or [])) for k, v in o["r"].items()}, flush=True)
    print("끝", len(J), flush=True)
