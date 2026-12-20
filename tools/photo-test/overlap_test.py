"""오버랩 레이저 확인 시험 (2026-12-20, 박사 "만들어").

레이저 맞대기 사진을 앱이 보내는 그대로(4000px 이하는 원본 바이트, 넘으면 4000px·화질 100) 분석해서
1) 레이저 선마다 비드 양쪽 토우의 솟는 각도·턱 높이를 모으고 (정상 비드에서 기준값을 넘는 토우 = 잘못 확인될 수 있는 곳)
2) AI가 오버랩을 찾았으면 그 오버랩의 레이저 확인 결과(확인됨/아님/선 없음)를 센다.
지금 모델(ai_welding_inspection/4)에는 오버랩 칸이 없어 2)는 새 모델이 나온 뒤 --model 로 다시 돌린다.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import argparse
import csv
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())  # server 폴더에서 실행
from engine import analyze as an  # noqa: E402
from engine.config import Config  # noqa: E402
import scoring  # noqa: E402

MAX_SIDE = 4000
OPTS = {k: scoring.DEFAULT_CRITERIA["overlap_check"][k] for k in ("toe_deg", "step_mm")}


def like_app(raw):
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None or max(img.shape[:2]) <= MAX_SIDE:
        return img
    s = MAX_SIDE / max(img.shape[:2])
    small = cv2.resize(img, (round(img.shape[1] * s), round(img.shape[0] * s)), interpolation=cv2.INTER_AREA)
    data = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 100])[1]
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def preds_from_boxes(boxes):
    out = []
    for b in boxes:
        pts = b.get("points")
        poly = np.array(pts, float).reshape(-1, 2) if pts and len(pts) >= 6 else None
        out.append({"class": b["class"], "confidence": b["confidence"], "polygon": poly,
                    "box": (b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--kit-name", default="")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="")
    a = ap.parse_args()
    cfg = Config()
    if a.model.strip():
        cfg.roboflow_model = a.model.strip()
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    toes, ovs, photos, classes = [], [], [], set()
    for r in rows:
        name = r["photo"]
        blocks = [float(x) for x in str(r.get("block_mm") or "").split("/") if x]
        if not blocks:
            continue
        img = like_app(open(os.path.join(a.kit, name), "rb").read())
        if img is None:
            print(f"{name}: 사진 없음")
            continue
        res, preds = None, None
        for b in blocks:
            laser = {"block_mm": b, "overlap": OPTS}
            try:
                res, _, _ = an.analyze_image(img, cfg, preds, None, None, None, False, laser)
            except Exception as e:  # noqa: BLE001
                print(f"{name}: 분석 실패 ({type(e).__name__})")
                res = None
                break
            if preds is None:
                preds = preds_from_boxes((res.get("detections") or {}).get("boxes") or [])
            if (res.get("height") or {}).get("status") == "ok":
                break
        if res is None:
            continue
        classes |= set((res.get("detections") or {}).get("classes") or [])
        h = res.get("height") or {}
        n_line = 0
        for ln in h.get("lines") or []:
            n_line += 1
            for side in ("left", "right"):
                t = (ln.get("toe") or {}).get(side)
                if t:
                    toes.append({"사진": name, "줄_mm": ln["pos_mm"], "쪽": side, "각도": t["deg"], "턱_mm": t["step_mm"]})
        for d in (res.get("defects") or []) + (res.get("defects_end_zone") or []):
            if "overlap" in str(d.get("type", "")).lower():
                ovs.append({"사진": name, **(d.get("laser_check") or {"status": "none"})})
        photos.append({"사진": name, "높이": h.get("status"), "줄": n_line, "결과": res.get("status")})
        print(f"{name}: 결과 {res.get('status')} 높이 {h.get('status')} 줄 {n_line} "
              f"토우 {[(t['쪽'][0], t['각도'], t['턱_mm']) for t in toes if t['사진'] == name]}")

    deg = np.array([t["각도"] for t in toes], float)
    step = np.array([t["턱_mm"] if t["턱_mm"] is not None else np.nan for t in toes], float)
    over = [t for t in toes if t["각도"] >= OPTS["toe_deg"] or (t["턱_mm"] is not None and t["턱_mm"] >= OPTS["step_mm"])]
    L = [f"# 오버랩 레이저 확인 시험 ({a.kit_name}, 엔진 {an.ENGINE_VERSION}, 모델 {cfg.roboflow_model})", "",
         f"- 사진 {len(photos)}장, 높이를 잰 사진 {sum(p['높이'] == 'ok' for p in photos)}장, 토우 {len(toes)}곳",
         f"- AI가 찾은 종류: {', '.join(sorted(classes)) or '-'}",
         f"- 기준(예시): 각도 {OPTS['toe_deg']}° 이상 또는 턱 {OPTS['step_mm']}mm 이상이면 확인됨", ""]
    if len(deg):
        L += [f"- 정상 토우 각도: 가운데 {np.median(deg):.1f}°, 90% {np.percentile(deg, 90):.1f}°, 최대 {deg.max():.1f}°",
              f"- 정상 토우 턱: 가운데 {np.nanmedian(step):.2f}mm, 90% {np.nanpercentile(step, 90):.2f}mm, 최대 {np.nanmax(step):.2f}mm",
              f"- 기준을 넘은 토우 (오버랩이 칠해졌다면 잘못 확인될 곳): {len(over)}곳 / {len(toes)}곳", ""]
    L += [f"- AI가 찾은 오버랩: {len(ovs)}개 " + str({s: sum(o['status'] == s for o in ovs) for s in {o['status'] for o in ovs}})]
    txt = "\n".join(L)
    print(txt)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8").write(txt + "\n")
    open(os.path.join(a.out, "요약.md"), "w", encoding="utf-8").write(txt + "\n")
    json.dump({"photos": photos, "toes": toes, "overlaps": ovs, "over": over}, open(os.path.join(a.out, "토우.json"), "w"),
              ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
