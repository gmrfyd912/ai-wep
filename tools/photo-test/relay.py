"""잠근 사진 묶음을 AI 모델에 대신 물어 준다 + 학습한 사진 목록 작은 그림 받기 (2026-12-27, 바탕화면 사진 시험).

앱 분석은 다른 컴퓨터에서 그대로 돌리고, AI에 보낼 그림(앱이 만드는 JPEG 그대로)만 잠가서 여기로 보낸다.
열쇠(ROBOFLOW_API_KEY)는 Actions 밖으로 나가지 않고, 사진은 잠긴 채로만 저장소를 지나간다 (kit.py 의 받기열쇠를 함께 쓴다).
- ask: relay/*.enc 를 풀어 index.json 의 [그림 번호, 모델] 대로 묻고 답을 숫자로 찍는다 (Z 줄).
- thumbs: 두 프로젝트의 학습 사진을 작은 그림으로 줄여 드라이브 결과 폴더에 넣는다 (시험 사진과 겹치는지 보려고).
⚠ 공개 저장소 실행 기록: 숫자와 번호만 찍는다.
"""
import base64
import glob
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor

import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
KEY = os.environ["ROBOFLOW_API_KEY"]
MODELS = {"old": "ai_welding_inspection/4", "new": "s-workspace-24vsi/ai-wep-new-1-rfdetr-seg-2xlarge-t1"}
LOW = 10


def emit(n, o):
    s = base64.b64encode(zlib.compress(json.dumps(o, separators=(",", ":")).encode(), 9)).decode()
    k = -(-len(s) // 30000)
    for i in range(k):
        print("Z", n, i, k, s[i * 30000:(i + 1) * 30000], flush=True)


def ask(raw, model, tries=4):
    err = None
    for i in range(tries):
        try:
            r = requests.post(f"https://detect.roboflow.com/{MODELS[model]}",
                              params={"api_key": KEY, "confidence": LOW, "overlap": 30},
                              data=base64.b64encode(raw).decode("ascii"),
                              headers={"Content-Type": "application/x-www-form-urlencoded"}, timeout=90)
            r.raise_for_status()
            j = r.json()
            return [[p["class"], round(p["confidence"], 4)] + [round(p[k], 1) for k in ("x", "y", "width", "height")]
                    + [[round(v, 1) for q in p.get("points") or [] for v in (q["x"], q["y"])]] for p in j.get("predictions", [])]
        except Exception as e:  # noqa: BLE001 (열쇠가 섞일 수 있어 종류만)
            err = type(e).__name__ + str(getattr(getattr(e, "response", None), "status_code", ""))
            time.sleep(3 * (i + 1))
    return err


def do_ask():
    from kit import KEYDIR, rc, sh
    if not os.path.exists("relay/key.enc"):  # 물을 그림이 없으면 다 끝난 것: 준비 때 만든 받는 열쇠를 지운다 (kit.py load 와 같은 끝맺음)
        rc("deletefile", f"{KEYDIR}/private.pem")
        print("받는 열쇠 지움", flush=True)
        return
    with tempfile.TemporaryDirectory() as d:
        priv, key = os.path.join(d, "p.pem"), os.path.join(d, "k")
        rc("copyto", f"{KEYDIR}/private.pem", priv)
        sh("openssl", "pkeyutl", "-decrypt", "-inkey", priv, "-pkeyopt", "rsa_padding_mode:oaep", "-pkeyopt", "rsa_oaep_md:sha256",
           "-in", "relay/key.enc", "-out", key)
        n = 0
        for f in sorted(glob.glob("relay/*.zip.enc")):
            raw = subprocess.run(["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-in", f, "-pass", f"file:{key}"],
                                 check=True, capture_output=True).stdout
            z = zipfile.ZipFile(io.BytesIO(raw))
            jobs = json.loads(z.read("index.json"))
            with ThreadPoolExecutor(6) as ex:
                for (q, m), a in zip(jobs, ex.map(lambda j: ask(z.read(j[0] + ".jpg"), j[1]), jobs)):
                    emit(f"{q}:{m}", a)
                    n += 1
        print("물은 횟수", n, flush=True)


def do_thumbs():
    import cv2
    import numpy as np
    from kit import rc
    out = tempfile.mkdtemp()
    for tag, ds in (("new", "s-workspace-24vsi/ai-wep-new/1"), ("old", "s-workspace-24vsi/ai_welding_inspection/4")):
        j = {}
        for _ in range(40):
            r = requests.get(f"https://api.roboflow.com/{ds}/coco", params={"api_key": KEY}, timeout=60)
            j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            if r.status_code == 200 and (j.get("export") or {}).get("link"):
                break
            time.sleep(5)
        else:
            print(tag, "받지 못함", r.status_code, flush=True)
            continue
        z = zipfile.ZipFile(io.BytesIO(requests.get(j["export"]["link"], timeout=600).content))
        idx, part, size, n = [], 0, 0, 0
        w = zipfile.ZipFile(f"{out}/{tag}_0.zip", "w")
        for sp in ("train", "valid", "test"):
            if f"{sp}/_annotations.coco.json" not in z.namelist():
                continue
            J = json.loads(z.read(f"{sp}/_annotations.coco.json"))
            cat = {c["id"]: c["name"] for c in J["categories"]}
            lab = {}
            for a in J["annotations"]:
                lab.setdefault(a["image_id"], []).append([cat[a["category_id"]], [round(v) for v in a["bbox"]]])
            for im in J["images"]:
                g = cv2.imdecode(np.frombuffer(z.read(f"{sp}/{im['file_name']}"), np.uint8), cv2.IMREAD_COLOR)
                s = min(1, 640 / max(g.shape[:2]))
                b = cv2.imencode(".jpg", cv2.resize(g, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 75])[1].tobytes()
                if size + len(b) > 6_500_000:
                    w.close()
                    part, size = part + 1, 0
                    w = zipfile.ZipFile(f"{out}/{tag}_{part}.zip", "w")
                w.writestr(f"{n:04d}.jpg", b)
                size += len(b)
                e = im.get("extra") or {}
                idx.append([f"{n:04d}", e.get("name") or im["file_name"], sp, im["width"], im["height"], e.get("user_tags"), lab.get(im["id"], [])])
                n += 1
        w.close()
        json.dump(idx, open(f"{out}/{tag}_목록.json", "w"), ensure_ascii=False)
        print(tag, n, "장", part + 1, "묶음", flush=True)
    rc("copy", out, "gdrive:AI-WEP-시험사진/결과/학습사진_작은그림_1227")


if __name__ == "__main__":
    do_ask() if sys.argv[1] == "ask" else do_thumbs()
