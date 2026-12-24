"""비드 못 찾음 원인 조사 (2026-12-24, 박사 "응, 시작해"): 같은 사진을 한 가지씩만 바꿔 AI에 물어보고 결과를 모은다.

색: raw 원본 / N 레이저 지움 / E 밝기 고르게 / C 밝기·색 고르게 / R 빨강 채널만 / RE 빨강+밝기 고르게 / G 흑백 / H 대비 / Y 어두운 곳 밝게
모양: full 전체 / r90·r180 돌림 / crop 앱의 마커 둘레 자르기 / box 정답 둘레 자르기(원인 확인용)
그림자 합성(--shadow): 그림자 없는 사진에 휴대폰 그림자를 입혀 보기.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import bead_view as bv, laser_height as lh, marker as mk, roboflow_client as rf  # noqa: E402
from engine.config import Config  # noqa: E402
from shape_test import like_app  # noqa: E402


def bg_of(ch, px_mm, s=1 / 8, k_mm=40):
    k = min(int(px_mm * k_mm * s) | 1, 255)
    return cv2.GaussianBlur(cv2.medianBlur(ch, k).astype(np.float32), (0, 0), px_mm * 3 * s)


def even(img, px_mm, color=False, lim=5):
    sm = cv2.resize(img, None, fx=1 / 8, fy=1 / 8, interpolation=cv2.INTER_AREA)
    if color:
        bg = cv2.merge([bg_of(sm[..., i], px_mm) for i in range(3)])
        t = np.percentile(bg.max(2), 75)
    else:
        bg = bg_of(sm.max(2), px_mm)[..., None]
        t = np.percentile(bg, 75)
    g = np.clip(t / np.maximum(bg, 8), 0.5, lim)
    g = cv2.resize(g, (img.shape[1], img.shape[0]), interpolation=cv2.INTER_LINEAR)
    if g.ndim == 2:
        g = g[..., None]
    return np.clip(img.astype(np.float32) * g, 0, 255).astype(np.uint8)


def g3(x):
    return cv2.merge([x, x, x])


def clahe(img):
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    lab[..., 0] = cv2.createCLAHE(3.0, (8, 8)).apply(lab[..., 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


def colors(raw, px, names):
    n = lh.remove_laser(raw) if lh.has_laser(raw) else raw
    f = {"raw": lambda: raw, "N": lambda: n, "E": lambda: even(n, px), "C": lambda: even(n, px, True),
         "R": lambda: g3(raw[..., 2]), "RN": lambda: g3(n[..., 2]), "RE": lambda: even(g3(n[..., 2]), px),
         "G": lambda: g3(cv2.cvtColor(n, cv2.COLOR_BGR2GRAY)), "GE": lambda: even(g3(cv2.cvtColor(n, cv2.COLOR_BGR2GRAY)), px),
         "H": lambda: clahe(n), "Y": lambda: (255 * (n / 255.0) ** 0.5).astype(np.uint8), "rawE": lambda: even(raw, px),
         "V": lambda: bv.laser_free(raw, px, 2048)[0], "V15": lambda: bv.laser_free(raw, px, 1536)[0],
         "Vr": lambda: bv.even_light(raw.copy(), px), "rawC": lambda: even(raw, px, True)}
    return {k: f[k]() for k in names}


def shadow(img, px, corners, green, dark=0.35):
    """사진 가운데에 지름 약 150mm 휴대폰 그림자 (가장자리 부드럽게)."""
    h, w = img.shape[:2]
    m = np.zeros((h // 8, w // 8), np.float32)
    cv2.ellipse(m, (w // 16, h // 16), (int(75 * px / 8), int(60 * px / 8)), 20, 0, 360, 1.0, -1)
    m = cv2.GaussianBlur(m, (0, 0), 5 * px / 8)
    m = cv2.resize(m, (w, h))[..., None]
    out = img.astype(np.float32) * (1 - m * (1 - dark))
    if green:
        out[..., 1:2] += 45 * m
    return np.clip(out, 0, 255).astype(np.uint8)


def geom(img, how, corners, px, box):
    """반환 (보낼 그림, 결과 좌표를 원본으로 되돌리는 함수)."""
    h, w = img.shape[:2]
    if how == "full":
        return img, lambda p: p
    if how == "r90":
        return cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE), lambda p: np.stack([p[:, 1], h - p[:, 0]], 1)
    if how == "r270":
        return cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE), lambda p: np.stack([w - p[:, 1], p[:, 0]], 1)
    if how == "r180":
        return cv2.rotate(img, cv2.ROTATE_180), lambda p: np.stack([w - p[:, 0], h - p[:, 1]], 1)
    if how == "crop":
        cx, cy = corners.mean(0)
        r = 120 * px
        b = (cx - r, cy - r, cx + r, cy + r)
    else:  # box<여백mm>
        r = float(how[3:]) * px
        b = (box[0] - r, box[1] - r, box[2] + r, box[3] + r)
    x0, y0, x1, y1 = int(max(0, b[0])), int(max(0, b[1])), int(min(w, b[2])), int(min(h, b[3]))
    return img[y0:y1, x0:x1], lambda p: p + [x0, y0]


def ask(job):
    name, col, how, im, back, cfg, k = job
    t = time.time()
    for i in range(3):
        try:
            ps = rf.predict(im, cfg)
            break
        except Exception as e:  # noqa: BLE001
            err = type(e).__name__
            time.sleep(2)
    else:
        return {"n": name, "c": col, "g": how, "err": err}
    out = []
    for p in ps:
        poly = p["polygon"]
        if poly is None or len(poly) < 3 or "bead" not in p["class"].lower():
            continue
        q = cv2.approxPolyDP(np.asarray(back(np.asarray(poly, float)) * k, np.float32).reshape(-1, 1, 2), 6, True).reshape(-1)
        out.append([round(p["confidence"], 2), [int(v) for v in q]])
    return {"n": name, "c": col, "g": how, "s": round(time.time() - t, 2), "sz": [im.shape[1], im.shape[0]],
            "o": len(ps) - len(out), "b": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--plan", required=True, help="plan json: {photos?:[], refs:{이름:[x0,y0,x1,y1]}, runs:[[색,모양],...], shadow:null|dark|green}")
    ap.add_argument("--conf", type=int, default=5)
    a = ap.parse_args()
    plan = json.load(open(a.plan, encoding="utf-8"))
    cfg = Config()
    cfg.roboflow_confidence = plan.get("conf", a.conf)
    names = plan.get("photos") or sorted(f for f in os.listdir(a.kit) if f.lower().endswith(".jpg"))
    with ThreadPoolExecutor(6) as ex:
        for name in names:
            img = like_app(open(os.path.join(a.kit, name), "rb").read())
            det = lambda g: mk.detect_marker(g, cfg)  # noqa: E731
            try:
                c = det(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
            except mk.MarkerNotFound:
                try:
                    c = lh.find_marker_under_laser(img, det)[0]
                except Exception:  # noqa: BLE001
                    c = None
                if c is None:
                    try:  # 필렛: 같은 마커 두 개
                        c = mk.detect_marker(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cfg, True)
                    except mk.MarkerNotFound:
                        pass
                if c is None:
                    print("JS", json.dumps({"n": name, "err": "marker"}))
                    continue
            px = float(np.mean(np.linalg.norm(c - np.roll(c, 1, 0), axis=1))) / cfg.marker_size_mm
            print("JS", json.dumps({"n": name, "px": round(px, 2), "shape": img.shape[:2], "marker": c.mean(0).round().tolist()}))
            box = (plan.get("refs") or {}).get(name)
            for sh in plan.get("shadow") or [None]:
                im = img if not sh else shadow(img, px, c, sh == "green")
                cs = colors(im, px, sorted({r[0] for r in plan["runs"]}))
                jobs = []
                for col, how in plan["runs"]:
                    if how.startswith("box") and box is None:
                        continue
                    g, back = geom(cs[col], how, c, px, box)
                    jobs.append((name, (sh or "") + ":" + col, how, g, back, cfg, im.shape[1] / cs[col].shape[1]))
                for r in ex.map(ask, jobs):
                    print("JS", json.dumps(r, separators=(",", ":")))


if __name__ == "__main__":
    main()
