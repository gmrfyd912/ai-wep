"""2단계 형상 시험: 부재 단차 · 각변형 · 토우 각도 (2026-12-20, 박사 "2단계 만들어").

레이저 맞대기 사진을 앱이 보내는 그대로(4000px 이하는 원본 바이트, 넘으면 4000px·화질 100) 분석해서
사진마다 높이·형상 값과 레이저 줄끼리 차이를 모은다. truth.csv 에 게이지 값 칸(misalign_mm, distortion_deg)이 있으면 오차도 낸다.
--before 에 고치기 전 laser_height.py 를 주면 같은 AI 윤곽으로 전·후를 나란히 비교한다 (2026-12-24).
⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import argparse
import csv
import importlib.util
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())  # server 폴더에서 실행
from engine import analyze as an  # noqa: E402
from engine.config import Config  # noqa: E402

MAX_SIDE = 4000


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


def load_before(path):
    """고치기 전 laser_height.py 를 다른 이름으로 불러온다."""
    spec = importlib.util.spec_from_file_location("laser_height_before", path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def brief(h):
    """높이 결과에서 전·후 비교할 숫자만."""
    sh = h.get("shape") or {}
    return {"상태": h.get("status"), "k": h.get("k"), "높이": h.get("mean_mm"), "게이지식": h.get("gauge_mean_mm"),
            "각변형": sh.get("distortion_deg"), "단차": sh.get("misalign_mm"), "토우": (sh.get("toe_deg") or {}).get("worst")}


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--kit-name", default="")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="")
    ap.add_argument("--before", default="", help="고치기 전 laser_height.py (있으면 전·후 비교)")
    a = ap.parse_args()
    cfg = Config()
    if a.model.strip():
        cfg.roboflow_model = a.model.strip()
    before, after = (load_before(a.before) if a.before else None), an.laser_height
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    out, cmp, outline = [], [], {}
    for r in rows:
        name = r["photo"]
        blocks = [float(x) for x in str(r.get("block_mm") or "").split("/") if x] or [5.8]
        try:
            img = like_app(open(os.path.join(a.kit, name), "rb").read())
        except OSError:
            img = None
        if img is None:
            out.append({"사진": name, "결과": "사진 없음"})
            continue
        res, preds = None, None
        for b in blocks:
            try:
                res, _, _ = an.analyze_image(img, cfg, preds, None, None, None, False, {"block_mm": b})
            except Exception as e:  # noqa: BLE001
                res = {"status": f"실패 {type(e).__name__}"}
                break
            if preds is None:
                preds = preds_from_boxes((res.get("detections") or {}).get("boxes") or [])
            if (res.get("height") or {}).get("status") == "ok":
                break
        h = (res or {}).get("height") or {}
        sh = h.get("shape") or {}
        lines = h.get("lines") or []
        mis = [ln.get("misalign_mm") for ln in lines if ln.get("misalign_mm") is not None]
        row = {"사진": name, "결과": (res or {}).get("status"), "높이": h.get("status"), "줄": len(lines),
               "단차_mm": sh.get("misalign_mm"), "단차_줄차이_mm": sh.get("misalign_spread_mm"),
               "줄별_단차": ";".join(f"{m:+.2f}" for m in mis),
               "각변형_deg": sh.get("distortion_deg"), "왼쪽판_deg": (sh.get("plate_deg") or {}).get("left"),
               "오른쪽판_deg": (sh.get("plate_deg") or {}).get("right"),
               "좁은_왼쪽_deg": (h.get("warp_deg") or {}).get("left"), "좁은_오른쪽_deg": (h.get("warp_deg") or {}).get("right"),
               "토우_왼쪽": (sh.get("toe_deg") or {}).get("left"), "토우_오른쪽": (sh.get("toe_deg") or {}).get("right"),
               "토우_가장나쁜": (sh.get("toe_deg") or {}).get("worst"),
               "게이지_단차": _f(r.get("misalign_mm")), "게이지_각변형": _f(r.get("distortion_deg"))}
        det = (res or {}).get("detections") or {}
        outline[name] = {"boxes": det.get("boxes"), "laser_retry": det.get("laser_retry"), "crop_retry": det.get("crop_retry")}
        row.update({"비드길이_mm": ((res or {}).get("bead") or {}).get("length_mm"), "레이저지우고": det.get("laser_retry"),
                    "k": h.get("k"), "높이_mm": h.get("mean_mm"), "게이지식_mm": h.get("gauge_mean_mm"),
                    "비드폭_mm": (((res or {}).get("bead") or {}).get("width") or {}).get("mean_mm"),
                    "줄별_높이": ";".join(f"{ln['pos_mm']}:{ln['gauge_mm']}" for ln in lines)})
        out.append(row)
        if before is not None and preds:
            new, _, _ = an.analyze_image(img, cfg, preds, None, None, None, False, {"block_mm": b})
            an.laser_height = before
            try:
                old, _, _ = an.analyze_image(img, cfg, preds, None, None, None, False, {"block_mm": b})
            finally:
                an.laser_height = after
            cmp.append({"사진": name, "조각_mm": b, "폭_전": ((old.get("bead") or {}).get("width") or {}).get("mean_mm"),
                        "폭_후": ((new.get("bead") or {}).get("width") or {}).get("mean_mm"), **{f"{k}_전": v for k, v in brief(old.get("height") or {}).items()},
                        **{f"{k}_후": v for k, v in brief(new.get("height") or {}).items()}})
        print({k: v for k, v in row.items() if not k.startswith("줄별_")})
    ok = [r for r in out if r.get("높이") == "ok"]
    L = [f"# 2단계 형상 시험 ({a.kit_name}, 엔진 {an.ENGINE_VERSION}, 모델 {cfg.roboflow_model})", "",
         f"- 사진 {len(out)}장, 값이 나온 사진 {len(ok)}장", ""]
    if ok:
        def st(k):
            v = np.array([r[k] for r in ok if r.get(k) is not None], float)
            return f"가운데 {np.median(v):.2f}, 최소 {v.min():.2f}, 최대 {v.max():.2f}" if len(v) else "-"
        L += [f"- 단차(mm): {st('단차_mm')}", f"- 한 사진 안 줄끼리 단차 차이(mm): {st('단차_줄차이_mm')}",
              f"- 각변형(°): {st('각변형_deg')}", f"- 토우 각도 가장 나쁜 곳(°): {st('토우_가장나쁜')}", ""]
        for k, g in (("단차_mm", "게이지_단차"), ("각변형_deg", "게이지_각변형")):
            e = np.array([abs(r[k] - r[g]) for r in ok if r.get(k) is not None and r.get(g) is not None], float)
            if len(e):
                L.append(f"- {k} 게이지 대비 평균 오차 {e.mean():.2f}, 최대 {e.max():.2f} ({len(e)}장)")
    if cmp:
        ks = ["상태", "k", "높이", "게이지식", "각변형", "단차", "토우", "폭"]
        L += ["", "## 고치기 전 → 후 (같은 AI 윤곽)", "", "| 사진 | " + " | ".join(ks) + " |", "|---" * (len(ks) + 1) + "|"]
        for c in cmp:
            L.append(f"| {c['사진']} | " + " | ".join(
                f"{c[k + '_전']}" if c[k + "_전"] == c[k + "_후"] else f"**{c[k + '_전']} → {c[k + '_후']}**" for k in ks) + " |")
    txt = "\n".join(L)
    print(txt)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8").write(txt + "\n")
    open(os.path.join(a.out, "요약.md"), "w", encoding="utf-8").write(txt + "\n")
    with open(os.path.join(a.out, "AI윤곽.json"), "w", encoding="utf-8") as f:  # 집에서 같은 윤곽으로 다시 돌려 볼 때
        json.dump(outline, f, ensure_ascii=False)
    if cmp:
        with open(os.path.join(a.out, "전후비교.csv"), "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=list(cmp[0]))
            w.writeheader()
            w.writerows(cmp)
    keys = []
    for r in out:
        keys += [k for k in r if k not in keys]
    with open(os.path.join(a.out, "형상표.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(out)


if __name__ == "__main__":
    main()
