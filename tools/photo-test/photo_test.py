"""사진 분석 시험: 시험 사진 + 캘리퍼스 실측값으로 앱 분석 엔진의 비드 폭 정확도를 잰다.

GitHub Actions의 "사진 분석 시험"(.github/workflows/photo-test.yml)이 돌린다. 손으로 돌릴 때(저장소 server 폴더에서):
  ROBOFLOW_API_KEY=... python ../tools/photo-test/photo_test.py --kit 시험사진폴더 --out 결과폴더

시험 사진 폴더에는 사진과 truth.csv 가 함께 있다 (사진·실측값은 공개 저장소에 넣지 않는다.
박사 구글 드라이브 AI-WEP-시험사진/<묶음>/ 에 있고 실행 때 내려받는다).

truth.csv 열 (평판 묶음, 2026-11-23 형식 그대로):
  photo, specimen, a_end(사진에서 A끝 방향: top/bottom/left/right), plate_len_mm,
  w_a10(A끝에서 10mm), w_mid(판 가운데), w_end10(반대끝에서 10mm), note
위치는 판 기준이며, 판 가운데 = 비드 가운데로 본다.

앱과 똑같이: Roboflow 한 번 → 비드를 못 찾으면 마커 주변을 잘라 한 번 더 → 앱 엔진(analyze_image)으로 분석.
같은 AI 결과로 '가장자리 다시 찾기 끔'(AI 윤곽만)도 함께 계산해 비교한다 (AI 호출은 사진당 1~2번).

공개 저장소라 실행 기록은 누구나 볼 수 있다 → 숫자만 찍는다. 확인 그림은 결과 폴더(드라이브)에만.
나중에 레이저·배관 묶음을 넣을 때는 KITS 에 함수를 하나 더 붙인다.
"""
import argparse
import csv
import datetime as dt
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())  # server 폴더에서 실행
from engine import analyze as an  # noqa: E402
from engine import edges, measure, rectify  # noqa: E402
from engine import marker as mk  # noqa: E402
from engine.config import Config  # noqa: E402

# 2026-11-23 첫 검증(같은 사진 21장, 가장자리 다시 찾기 켬) — 비교 기준
BASELINE = {"date": "2026-11-23", "n": 54, "bias": -0.7, "mae": 1.1, "in05": 22, "in1": 34}


def _bead_widths(img, preds, cfg, a_end, plate_len, use_refine):
    """판 기준 A끝 10mm / 가운데 / 반대끝 10mm 위치의 폭 (캘리퍼스처럼 ±1mm 평균). 못 재면 None."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    corners = mk.detect_marker(gray, cfg)
    H = rectify.marker_homography(corners, cfg)
    beads = [p for p in preds if an._is_bead(p["class"], cfg)
             and not any(k in p["class"].lower() for k in cfg.ignore_class_keywords)]
    if not beads:
        return None
    best = max(beads, key=lambda p: cv2.contourArea(an._pred_points(p).astype(np.float32)))
    poly = rectify.transform_points(H, an._pred_points(best)) / cfg.px_per_mm
    gf = gray.astype(np.float32)
    ref = (lambda st, tp: edges.refine_stations(gf, H, tp, st, cfg)) if use_refine else None
    _, g = measure.measure_bead(poly, rectify.transform_points(H, corners).mean(0) / cfg.px_per_mm, cfg, None, ref)
    st, L = g["stations"], g["length"]
    Hi = np.linalg.inv(H)
    p0 = rectify.transform_points(Hi, [g["to_plane"](0, st[0, 2]) * cfg.px_per_mm])[0]
    p1 = rectify.transform_points(Hi, [g["to_plane"](L, st[-1, 2]) * cfg.px_per_mm])[0]
    a_is_start = {"top": p0[1] < p1[1], "bottom": p0[1] > p1[1],
                  "left": p0[0] < p1[0], "right": p0[0] > p1[0]}[a_end]
    pos = st[:, 0] if a_is_start else L - st[:, 0]
    hp = plate_len / 2 - 10
    out = []
    for x in (L / 2 - hp, L / 2, L / 2 + hp):
        sel = np.abs(pos - x) <= 1.0
        out.append(float(st[sel, 1].mean()) if sel.any() else float("nan"))
    return out


def _predict_like_app(img, cfg):
    """앱과 같은 순서: 사진 전체 → 비드가 없으면 마커 주변 잘라 한 번 더."""
    preds = an._predict(img, cfg)
    retry = None
    if cfg.crop_retry and not an._has_bead(preds, cfg):
        try:
            corners = mk.detect_marker(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cfg)
            r = an._predict_crop(img, corners, cfg)
            retry = "found" if r is not None and an._has_bead(r, cfg) else "not_found"
            if retry == "found":
                preds = r
        except Exception:  # noqa: BLE001
            retry = "failed"
    return preds, retry


def run_flat(kit, out, cfg):
    rows, errs = [], {"ai": [], "app": []}
    img_dir = os.path.join(out, "확인그림")
    os.makedirs(img_dir, exist_ok=True)
    with open(os.path.join(kit, "truth.csv"), encoding="utf-8-sig") as f:
        truth_rows = list(csv.DictReader(f))
    for r in truth_rows:
        name = r["photo"]
        row = {"사진": name, "시편": r["specimen"], "촬영": r.get("note", "")}
        truth = [float(r[k]) for k in ("w_a10", "w_mid", "w_end10")]
        row.update({"실측_A10": truth[0], "실측_가운데": truth[1], "실측_끝10": truth[2]})
        img = cv2.imread(os.path.join(kit, name), cv2.IMREAD_COLOR)
        if img is None:
            row["결과"] = "사진 없음"
            rows.append(row)
            print(f"{name}: 사진 없음")
            continue
        try:
            preds, retry = _predict_like_app(img, cfg)
        except Exception as e:  # noqa: BLE001 — 키·네트워크 문제 (키 값은 찍지 않는다)
            row["결과"] = "AI 호출 실패"
            rows.append(row)
            print(f"{name}: AI 호출 실패 ({type(e).__name__})")
            continue
        res, vis, _ = an.analyze_image(img, cfg, predictions=preds)
        row["결과"] = {"ok": "분석됨", "no_bead": "비드 못 찾음", "marker_not_found": "마커 못 찾음"}.get(
            res.get("status"), res.get("status"))
        if retry:
            row["잘라서_다시"] = retry
        w = res.get("bead", {}).get("width", {})
        row["앱_평균폭"] = w.get("mean_mm")
        row["사진검사"] = ",".join(res.get("photo_check", {}).get("issues", []))
        if vis is not None:
            cv2.imwrite(os.path.join(img_dir, os.path.splitext(name)[0] + "_check.jpg"), vis,
                        [cv2.IMWRITE_JPEG_QUALITY, 88])
        for tag, use in (("ai", False), ("app", True)):
            try:
                ws = _bead_widths(img, preds, cfg, r["a_end"], float(r["plate_len_mm"]), use)
            except Exception:  # noqa: BLE001
                ws = None
            label = "AI윤곽만" if tag == "ai" else "앱"
            if ws is None:
                continue
            for k, x, t in zip(("A10", "가운데", "끝10"), ws, truth):
                row[f"{label}_{k}"] = round(x, 2)
                row[f"{label}_{k}_오차"] = round(x - t, 2)
                if not np.isnan(x):
                    errs[tag].append(x - t)
        rows.append(row)
        e = [row.get(f"앱_{k}_오차") for k in ("A10", "가운데", "끝10")]
        print(f"{name}: {row['결과']}  실측 {truth}  앱 {[row.get(f'앱_{k}') for k in ('A10', '가운데', '끝10')]}  오차 {e}")
    return rows, errs


KITS = {"평판": run_flat}


def _stats(e):
    e = np.array(e, float)
    if not len(e):
        return None
    return {"n": int(len(e)), "bias": round(float(e.mean()), 2), "mae": round(float(np.abs(e).mean()), 2),
            "in05": int((np.abs(e) <= 0.5).sum()), "in1": int((np.abs(e) <= 1.0).sum())}


def _summary_md(kit_name, cfg, rows, errs, stamp):
    s_app, s_ai = _stats(errs["app"]), _stats(errs["ai"])
    ok = sum(1 for r in rows if r.get("결과") == "분석됨")
    lines = [f"# 사진 분석 시험 결과 ({kit_name}, {stamp})", "",
             f"- AI 모델: `{cfg.roboflow_model}` · 분석 엔진 {an.ENGINE_VERSION}",
             f"- 사진 {len(rows)}장 중 {ok}장 분석됨", ""]
    if s_app:
        lines += ["| 방식 | 비교한 곳 | 치우침 | 평균 오차 | ±0.5mm 이내 | ±1mm 이내 |", "|---|---|---|---|---|---|"]
        for name, s in (("앱 (가장자리 다시 찾기)", s_app), ("AI 윤곽만", s_ai),
                        (f"참고: {BASELINE['date']} 첫 시험(앱)", BASELINE)):
            if s:
                lines.append(f"| {name} | {s['n']} | {s['bias']:+.1f}mm | {s['mae']:.1f}mm | "
                             f"{s['in05']}/{s['n']} ({100 * s['in05'] / s['n']:.0f}%) | "
                             f"{s['in1']}/{s['n']} ({100 * s['in1'] / s['n']:.0f}%) |")
        lines += ["", "치우침: + 는 실측보다 넓게, − 는 좁게 잰 것. 평균 오차: 크기만 본 평균.", ""]
    lines += ["## 사진별 (실측 → 앱, mm: A끝 10mm / 가운데 / 반대끝 10mm)", "",
              "| 사진 | 촬영 | 결과 | 실측 | 앱 | 오차 |", "|---|---|---|---|---|---|"]
    for r in rows:
        t = " / ".join(f"{r[k]:g}" for k in ("실측_A10", "실측_가운데", "실측_끝10"))
        a = " / ".join(f"{r[k]:.1f}" if k in r and r[k] == r[k] else "-" for k in ("앱_A10", "앱_가운데", "앱_끝10"))
        e = " / ".join(f"{r[k]:+.1f}" if k in r and r[k] == r[k] else "-" for k in ("앱_A10_오차", "앱_가운데_오차", "앱_끝10_오차"))
        lines.append(f"| {r['사진']} | {r.get('촬영', '')} | {r.get('결과', '')} | {t} | {a} | {e} |")
    return "\n".join(lines) + "\n", s_app


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, help="시험 사진 + truth.csv 가 든 폴더")
    ap.add_argument("--kit-name", default="평판", choices=sorted(KITS))
    ap.add_argument("--out", default="photo_test_out")
    ap.add_argument("--model", default="", help="AI 모델 (예: ai_welding_inspection/5). 비우면 앱과 같은 모델")
    a = ap.parse_args()
    cfg = Config()
    if a.model.strip():
        cfg.roboflow_model = a.model.strip()
    os.makedirs(a.out, exist_ok=True)
    stamp = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).strftime("%Y-%m-%d %H:%M")
    rows, errs = KITS[a.kit_name](a.kit, a.out, cfg)
    md, s_app = _summary_md(a.kit_name, cfg, rows, errs, stamp)
    keys = []
    for r in rows:
        keys += [k for k in r if k not in keys]
    with open(os.path.join(a.out, "결과표.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(a.out, "결과.md"), "w", encoding="utf-8") as f:
        f.write(md)
    with open(os.path.join(a.out, "요약.json"), "w", encoding="utf-8") as f:
        json.dump({"kit": a.kit_name, "model": cfg.roboflow_model, "engine": an.ENGINE_VERSION, "at_kst": stamp,
                   "app": s_app, "ai_only": _stats(errs["ai"]), "photos": len(rows)}, f, ensure_ascii=False)
    summ = os.environ.get("GITHUB_STEP_SUMMARY")
    if summ:
        with open(summ, "a", encoding="utf-8") as f:
            f.write(md)
    print(md)
    if not s_app:
        sys.exit("비교할 수 있는 결과가 하나도 없습니다.")


if __name__ == "__main__":
    main()
