"""이면에서 비드를 못 찾을 때만 2차 모델에 한 번 더 묻기 시험 (2026-12-27).

이면 사진을 밝기·크기·기울기·화질을 조금씩 바꿔 가며, 지금 이면 모델이 못 찾은 경우에 2차 모델이 얼마로 재는지 본다.
기준값은 바꾸지 않은 사진을 지금 모델로 잰 폭. ⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ask_dump import emit  # noqa: E402
from engine import analyze as an  # noqa: E402
from engine.config import SECOND_MODEL, for_side  # noqa: E402
from shape_test import like_app  # noqa: E402


def light(im, g, b=0):
    return np.clip(255 * (im / 255.0) ** g + b, 0, 255).astype(np.uint8)


def jpg(im, q):
    return cv2.imdecode(cv2.imencode(".jpg", im, [cv2.IMWRITE_JPEG_QUALITY, q])[1], cv2.IMREAD_COLOR)


def spin(im, deg):
    h, w = im.shape[:2]
    return cv2.warpAffine(im, cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1), (w, h), borderMode=cv2.BORDER_REFLECT)


def far(im, s):
    """멀리서 찍은 것처럼: 사진을 줄여 가운데 두고 둘레는 흐린 회색."""
    h, w = im.shape[:2]
    out = np.full_like(im, 90)
    t = cv2.resize(im, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    y, x = (h - t.shape[0]) // 2, (w - t.shape[1]) // 2
    out[y:y + t.shape[0], x:x + t.shape[1]] = t
    return out


VARY = {"원본": lambda i: i,
        "어둡게1": lambda i: light(i, 1.4), "어둡게2": lambda i: light(i, 2.0), "밝게1": lambda i: light(i, .7), "밝게2": lambda i: light(i, .5),
        "흐린대비": lambda i: np.clip(i * .6 + 50, 0, 255).astype(np.uint8), "센대비": lambda i: np.clip(i * 1.5 - 60, 0, 255).astype(np.uint8),
        "흑백": lambda i: cv2.cvtColor(cv2.cvtColor(i, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR),
        "누렇게": lambda i: np.clip(i * np.array([.75, 1, 1.15]), 0, 255).astype(np.uint8), "푸르게": lambda i: np.clip(i * np.array([1.2, 1, .8]), 0, 255).astype(np.uint8),
        "기울임5": lambda i: spin(i, 5), "기울임-5": lambda i: spin(i, -5), "기울임12": lambda i: spin(i, 12), "기울임-12": lambda i: spin(i, -12),
        "멀리75": lambda i: far(i, .75), "멀리60": lambda i: far(i, .6), "멀리50": lambda i: far(i, .5),
        "화질60": lambda i: jpg(i, 60), "흐림": lambda i: cv2.GaussianBlur(i, (0, 0), 4), "눕힘": lambda i: cv2.rotate(i, 0), "거꾸로": lambda i: cv2.rotate(i, 1),
        "어둡고멀리": lambda i: far(light(i, 1.6), .65), "밝고멀리": lambda i: far(light(i, .6), .65), "흑백어둡게": lambda i: light(cv2.cvtColor(cv2.cvtColor(i, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR), 1.6)}


def short(res):
    b = res.get("bead") or {}
    w = b.get("width") or {}
    d = res.get("detections") or {}
    return {"st": res.get("status"), "w": w.get("mean_mm"), "max": w.get("max_mm"), "min": w.get("min_mm"), "s": (b.get("straightness") or {}).get("max_dev_mm"),
            "L": b.get("length_mm"), "h": (res.get("height") or {}).get("mean_mm"), "c": b.get("confidence"), "2": d.get("second_model"), "calls": d.get("vision_calls"),
            "d": [[x["type"], x["length_mm"]] for x in res.get("defects") or []]}


def one(a):
    f, v = a
    img = VARY[v](like_app(open(os.path.join(sys.argv[1], f), "rb").read()))
    o = {"n": f"{f[:12]}/{v}"}
    try:
        cfg, lz = for_side("back"), {"block_mm": 5.8}
        now = an.analyze_image(img, replace(cfg, second_model=""), None, None, None, {}, False, lz)[0]
        o["now"] = short(now)
        if now["status"] == "no_bead" or v == "원본":
            o["new"] = short(an.analyze_image(img, cfg, None, None, None, {}, False, lz)[0])
        ex = {}
        second = an.analyze_image(img, replace(cfg, roboflow_model=SECOND_MODEL, second_model="", edge_expect_in_mm=None, class_confidence=None), None, None, None, ex, False, lz)[0]
        o["second"] = short(second)
        if v == "원본" or now["status"] == "no_bead":
            o["p"] = [[p["class"], round(float(p["confidence"]), 3), [round(float(q)) for q in np.asarray(an._pred_points(p), float).reshape(-1)]] for p in ex.get("predictions") or []]
    except Exception as e:  # noqa: BLE001
        o["err"] = type(e).__name__
    return o


if __name__ == "__main__":
    J = [(f, v) for f in sorted(os.listdir(sys.argv[1])) if "back" in f.lower() for v in VARY]
    with ThreadPoolExecutor(4) as ex:
        for o in ex.map(one, J):
            emit(o)
            print(o["n"], {k: ([o[k].get(q) for q in ("st", "w", "max", "2")] if isinstance(o[k], dict) else o[k]) for k in ("now", "new", "second", "err") if k in o}, flush=True)
    print("끝", len(J), flush=True)
