"""앱에 올라온 원본 사진 몇 장을 예전 AI 모델과 지금 모델에 나란히 물어 윤곽·폭·직진도를 비교한다 (2026-12-27).

⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (JS 로 시작하는 줄). 사진은 실행이 끝나면 지운다.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an  # noqa: E402
from engine.config import Config, NEW_MODEL, OLD_MODEL  # noqa: E402
from shape_test import like_app  # noqa: E402

for f in sorted(os.listdir(sys.argv[1])):
    img = like_app(open(os.path.join(sys.argv[1], f), "rb").read())
    for tag, model in (("old", OLD_MODEL), ("new", NEW_MODEL)):
        cfg, ex = Config(roboflow_model=model), {}
        o = {"n": f[:8], "m": tag}
        try:
            r, _, _ = an.analyze_image(img, cfg, None, None, None, ex, False, {"block_mm": 5.8})
            b = an._widest(ex.get("predictions") or [], cfg)
            o.update(st=r.get("status"), calls=(r.get("detections") or {}).get("vision_calls"))
            if b is not None:
                o.update(conf=round(float(b["confidence"]), 3),
                         p=[round(float(v)) for v in np.asarray(an._pred_points(b), float).reshape(-1)])
            if r.get("status") == "ok":
                w = r["bead"]["width"]
                o.update(w=w["mean_mm"], min=w["min_mm"], max=w["max_mm"], sd=w["std_mm"],
                         s=r["bead"]["straightness"]["max_dev_mm"], h=(r.get("height") or {}).get("status"))
        except Exception as e:  # noqa: BLE001 (키 값은 찍지 않는다)
            o["st"] = type(e).__name__
        print("JS", json.dumps(o), flush=True)
