"""비드 세워서 묻기 전후 비교 (2026-12-24): 앱이 보내는 그대로의 사진을, 고치기 전(upright 끔)과 고친 뒤로 나란히 분석한다.

사진마다 결과·비드 길이·폭·높이·결함·AI 호출 수·시간, 실측(truth.csv 에 w_a10 이 있으면) 대비 폭 오차.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (JS 로 시작하는 줄이 결과).
"""
import argparse
import csv
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an  # noqa: E402
from engine.config import Config  # noqa: E402
from photo_test import _bead_widths  # noqa: E402
from shape_test import like_app  # noqa: E402


def no_bead(img, box):
    """비드 자리를 바로 옆 판으로 덮은 사진 (비드가 없을 때 엉뚱한 것을 비드라고 하지 않는지)."""
    out = img.copy()
    if box[3] - box[1] < box[2] - box[0]:  # 가로 비드 → 세워서 계산하고 되돌림
        return np.ascontiguousarray(np.swapaxes(no_bead(np.swapaxes(img, 0, 1), [box[1], box[0], box[3], box[2]]), 0, 1))
    w = box[2] - box[0]
    x0, x1 = max(0, box[0] - w // 3), min(img.shape[1], box[2] + w // 3)
    mid = (x0 + x1) // 2
    y0, y1 = max(0, box[1] - w), min(img.shape[0], box[3] + w)
    out[y0:y1, x0:mid] = img[y0:y1, 2 * x0 - mid:x0][:, ::-1]
    out[y0:y1, mid:x1] = img[y0:y1, x1:2 * x1 - mid][:, ::-1]
    return out


def vary(img, how):
    """같은 사진을 휴대폰 방향만 돌리거나(r1·r2·r3) 조금 더 줄여 저장한 것처럼(q)."""
    if how in ("r1", "r2", "r3"):
        return np.ascontiguousarray(np.rot90(img, int(how[1])))
    if how == "q":
        small = cv2.resize(img, None, fx=0.75, fy=0.75, interpolation=cv2.INTER_AREA)
        return cv2.imdecode(cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 88])[1], cv2.IMREAD_COLOR)
    return img


def one(kit, r, upright, how=""):
    name = r["photo"]
    img = like_app(open(os.path.join(kit, name), "rb").read())
    if how == "x":
        here = os.path.dirname(os.path.abspath(__file__))
        img = no_bead(img, json.load(open(os.path.join(here, "plans", "beads.json")))[name])
    img = vary(img, how)
    cfg = Config()
    cfg.upright = upright
    ex, t = {}, time.time()
    blocks = [float(x) for x in str(r.get("block_mm") or "").split("/") if x] or [5.8]
    det = None  # AI를 부른 첫 번째 분석의 기록 (쇳조각 두께만 바꾼 다시 계산은 AI를 안 부른다)
    for b in blocks:
        res, _, _ = an.analyze_image(img, cfg, ex.get("predictions"), None, None, ex, False, {"block_mm": b})
        det = det or res.get("detections") or {}
        if (res.get("height") or {}).get("status") == "ok":
            break
    det = det or {}
    bead, h = res.get("bead") or {}, res.get("height") or {}
    o = {"n": name + how, "after": upright, "st": res.get("status"), "sz": [img.shape[1], img.shape[0]],
         "calls": det.get("vision_calls"), "crop": det.get("crop_retry"), "laser": det.get("laser_retry"),
         "turn": det.get("turn_retry"), "view": det.get("bead_view"), "s": round(time.time() - t, 1),
         "conf": bead.get("confidence"), "len": bead.get("length_mm"), "w": (bead.get("width") or {}).get("mean_mm"),
         "str": (bead.get("straightness") or {}).get("max_dev_mm"), "h": h.get("mean_mm"), "hs": h.get("status"),
         "warn": res.get("warnings"), "def": [f"{d['type']}:{d['length_mm']}:{d['confidence']}" for d in res.get("defects") or []]}
    if r.get("w_a10") and not how and res.get("status") == "ok":
        try:
            ws = _bead_widths(img, ex["predictions"], cfg, r["a_end"], float(r["plate_len_mm"]), True)
            o["err"] = [None if x != x else round(x - float(r[k]), 2) for x, k in zip(ws, ("w_a10", "w_mid", "w_end10"))]
        except Exception as e:  # noqa: BLE001
            o["err"] = type(e).__name__
    b = an._widest(ex.get("predictions") or [], cfg)
    if b is not None and res.get("status") == "ok":
        o["p"] = [int(v) for v in cv2.approxPolyDP(np.asarray(an._pred_points(b), np.float32).reshape(-1, 1, 2), 4, True).reshape(-1)]
    return o


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--vary", default="", help="쉼표로: 빈칸=그대로, r1,r2,r3=돌림, q=줄임")
    a = ap.parse_args()
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    jobs = [(r, u, how) for how in ("" if a.vary == "a" else a.vary).split(",") for r in rows for u in (False, True)]

    def run(j):
        try:
            return one(a.kit, *j)
        except Exception as e:  # noqa: BLE001
            return {"n": j[0]["photo"] + j[2], "after": j[1], "st": f"{type(e).__name__}: {str(e)[:80]}".replace(os.environ.get("ROBOFLOW_API_KEY") or "\0", "*")}
    with ThreadPoolExecutor(3) as ex:
        for o in ex.map(run, jobs):
            print("JS", json.dumps(o, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
