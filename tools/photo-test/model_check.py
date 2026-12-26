"""새 AI 모델 확인 (2026-12-26): 학습 상태, 부를 수 있는 주소, 숫자 비교.
⚠ 공개 저장소 실행 기록: 사진·열쇠는 찍지 않고 숫자만 찍는다."""
import base64
import json
import os
import sys
import time

import cv2
import numpy as np
import requests

KEY = os.environ["ROBOFLOW_API_KEY"]
API = "https://api.roboflow.com"
WS, PROJ, VER = "s-workspace-24vsi", "ai-wep-new", "1"
NEW = "ai-wep-new-1-rfdetr-seg-2xlarge-t1"


def clean(s):
    return str(s).replace(KEY, "***")


def get(path):
    try:
        r = requests.get(f"{API}/{path}", params={"api_key": KEY}, timeout=60)
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, r.text[:200]
    except Exception as e:  # noqa: BLE001
        return type(e).__name__, None


def slim(o, d=0):
    """긴 목록·주소는 줄이고 찍는다."""
    if isinstance(o, dict):
        return {k: slim(v, d + 1) for k, v in o.items() if not any(x in k.lower() for x in ("url", "key", "link", "icon", "email", "member", "annotation"))}
    if isinstance(o, list):
        return [slim(v, d + 1) for v in o[-3:]] + ([f"... {len(o)}"] if len(o) > 3 else [])
    return o if not isinstance(o, str) or "http" not in o else "(주소)"


def status():
    for p in (f"{WS}/{PROJ}/{VER}", f"{WS}/{PROJ}/{VER}/v2/trainings", f"{WS}/{PROJ}/models"):
        c, j = get(p)
        print("API", p, c, clean(json.dumps(slim(j), ensure_ascii=False))[:6000], flush=True)


def ping(img_path):
    img = cv2.imread(img_path)
    s = 1280 / max(img.shape[:2])
    img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    body = base64.b64encode(cv2.imencode(".jpg", img)[1].tobytes()).decode()
    for host in ("https://detect.roboflow.com", "https://serverless.roboflow.com"):
        for mid in (f"{WS}/{NEW}", f"{PROJ}/{VER}", "ai_welding_inspection/4"):
            for n in range(2):
                t = time.time()
                try:
                    r = requests.post(f"{host}/{mid}", params={"api_key": KEY, "confidence": 20, "overlap": 30}, data=body,
                                      headers={"Content-Type": "application/x-www-form-urlencoded"}, timeout=120)
                    try:
                        j = r.json()
                    except ValueError:
                        j = {"text": r.text[:200]}
                    ps = j.get("predictions")
                    info = [[p.get("class"), round(p.get("confidence", 0), 3), len(p.get("points") or [])] for p in ps] if ps is not None else clean(json.dumps(j))[:300]
                    print("PING", host, mid, r.status_code, round(time.time() - t, 2), "s", j.get("image"), info, flush=True)
                    if r.status_code != 200:
                        break
                except Exception as e:  # noqa: BLE001
                    print("PING", host, mid, type(e).__name__, flush=True)
                    break


if __name__ == "__main__":
    status()
    if len(sys.argv) > 1:
        ping(sys.argv[1])
