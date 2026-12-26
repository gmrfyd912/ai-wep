"""두 AI 모델에 같은 사진을 물어 답(윤곽 좌표)을 모두 저장한다 (2026-12-26, 새 모델 비교).

- 묶음(--kit): 앱이 물을 수 있는 모든 모양(그대로·돌려서·레이저 지워서·잘라서)을 AI가 못 찾은 것처럼 끝까지 가며 모은다.
  답을 저장해 두면 확신 기준·재는 단계를 바꿔도 AI를 다시 부르지 않고 같은 답으로 비교할 수 있다.
- 학습 자료(--dataset): 새 프로젝트 1번 판의 검증용·시험용 사진과 사람이 칠한 답.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다 (Z 로 시작하는 줄 = 줄여 담은 숫자 묶음). 사진은 어디에도 남기지 않는다.
"""
import argparse
import base64
import csv
import json
import os
import sys
import threading
import time
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import cv2
import numpy as np
import requests

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an, laser_height, marker as mk, roboflow_client  # noqa: E402
from engine.config import Config  # noqa: E402
from shape_test import like_app  # noqa: E402

KEY = os.environ["ROBOFLOW_API_KEY"]
OLD = "ai_welding_inspection/4"
DATASET = "s-workspace-24vsi/ai-wep-new/1"
LOW = 10  # 이 확신(%)보다 낮은 답은 버린다


def emit(o):
    s = base64.b64encode(zlib.compress(json.dumps(o, separators=(",", ":")).encode(), 9)).decode()
    n = -(-len(s) // 30000)
    for i in range(n):
        print("Z", o["n"], i, n, s[i * 30000:(i + 1) * 30000], flush=True)


def thumb(img):
    g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (12, 12), interpolation=cv2.INTER_AREA)
    return [img.shape[1], img.shape[0]] + [int(v) for v in g.reshape(-1)]


def pack(preds):
    out = []
    for p in preds:
        poly = p["polygon"]
        out.append([p["class"], round(p["confidence"], 4), [round(float(v), 1) for v in p["box"]],
                    None if poly is None else [round(float(v), 1) for v in np.asarray(poly).reshape(-1)]])
    return out


def ask(img, cfg, tries=4):
    for i in range(tries):
        try:
            t = time.time()
            r = roboflow_client.predict(img, cfg, timeout=90)
            return pack(r), round(time.time() - t, 2)
        except Exception as e:  # noqa: BLE001 (열쇠가 섞일 수 있어 종류만)
            err = type(e).__name__ + str(getattr(getattr(e, "response", None), "status_code", ""))
            time.sleep(3 * (i + 1))
    return err, None


def cfgs(new):
    c = Config()
    c.roboflow_confidence, c.class_confidence = LOW, {}
    if not new:
        return {"old": replace(c, roboflow_model=OLD)}
    host, mid = new.split("|")
    return {"new": replace(c, roboflow_model=mid, roboflow_url="https://" + host)}


_rec = threading.local()


def _collect(img, cfg):
    t = thumb(img)
    if all(t != x for x, _ in _rec.v):
        _rec.v.append((t, img))
    return []


def questions(img, fillet):
    """앱이 이 사진으로 물을 수 있는 모든 사진."""
    _rec.v = []
    cfg = Config()
    an.analyze_image(img, cfg, None, None, None, None, fillet)
    if not fillet:
        an.analyze_image(img, replace(cfg, upright=False), None, None, None, None, False)
    if not _rec.v:
        _collect(img, cfg)
    return _rec.v


def one(name, img, fillet, C, extra=None):
    q = questions(img, fillet)
    o = {"n": name, "sz": [img.shape[1], img.shape[0]], "fillet": fillet, "laser": bool(laser_height.has_laser(img)), "q": []}
    for t, im in q:
        o["q"].append({"t": t, **{k: ask(im, c) for k, c in C.items()}})
    o.update(extra or {})
    return o


def kit_jobs(kit, fillet):
    names = [r["photo"] for r in csv.DictReader(open(os.path.join(kit, "truth.csv"), encoding="utf-8-sig"))] \
        if os.path.exists(os.path.join(kit, "truth.csv")) else []
    names = list(dict.fromkeys(names)) or sorted(f for f in os.listdir(kit) if f.lower().endswith((".jpg", ".jpeg", ".png")))
    for n in names:
        yield n, (lambda n=n: like_app(open(os.path.join(kit, n), "rb").read())), fillet, None


def dataset_jobs():
    for _ in range(40):
        r = requests.get(f"https://api.roboflow.com/{DATASET}/coco", params={"api_key": KEY}, timeout=60)
        j = r.json()
        if r.status_code == 200 and (j.get("export") or {}).get("link"):
            break
        time.sleep(5)
    t = time.time()
    path = os.path.join(os.environ.get("RUNNER_TEMP", "/tmp"), "ds.zip")
    with requests.get(j["export"]["link"], stream=True, timeout=120) as r, open(path, "wb") as f:
        for b in r.iter_content(1 << 20):
            f.write(b)
    z = zipfile.ZipFile(path)
    print("자료", round(os.path.getsize(path) / 1e6), "MB", round(time.time() - t), "초", {s: sum(n.startswith(s + "/") for n in z.namelist()) for s in ("train", "valid", "test")}, flush=True)
    lock = threading.Lock()
    for split in ("valid", "test"):
        J = json.loads(z.read(f"{split}/_annotations.coco.json"))
        cat = {c["id"]: c["name"] for c in J["categories"]}
        for im in J["images"]:
            gt = [[cat[a["category_id"]], a["segmentation"] if isinstance(a["segmentation"], list) else None, a["bbox"]]
                  for a in J["annotations"] if a["image_id"] == im["id"]]

            def load(p=f"{split}/{im['file_name']}"):
                with lock:
                    raw = z.read(p)
                return like_app(raw)
            name = im.get("extra", {}).get("name") or im["file_name"]
            yield f"{split}/{im['id']}/{name.replace(' ', '_')}", load, name.startswith("SF-") or name.startswith("IMG_2"), \
                {"gt": gt, "w0": im["width"], "h0": im["height"], "tags": im.get("extra", {}).get("user_tags")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", default="")
    ap.add_argument("--dataset", action="store_true")
    ap.add_argument("--new", default="", help="주소|모델 이름 (비우면 지금 모델)")
    a = ap.parse_args()
    C = cfgs(a.new if "|" in a.new else "")
    an._predict = _collect
    jobs = dataset_jobs() if a.dataset else kit_jobs(a.kit, "필렛" in a.kit)

    def run(j):
        n, load, fillet, extra = j
        try:
            return one(n, load(), fillet, C, extra)
        except Exception as e:  # noqa: BLE001
            return {"n": n, "err": type(e).__name__ + ": " + str(e)[:80].replace(KEY, "*")}
    t = time.time()
    with ThreadPoolExecutor(6) as ex:
        n = 0
        for o in ex.map(run, jobs):
            emit(o)
            n += 1
            print(o["n"], o.get("err") or [len(o["q"]), o["laser"]], flush=True)
    print("끝", n, "장", round(time.time() - t), "초", flush=True)


if __name__ == "__main__":
    main()
