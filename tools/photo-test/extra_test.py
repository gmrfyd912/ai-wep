"""4단계 시험: 물결 간격 · 양 끝 (2026-12-20, 박사 "4단계 만들어").
사진을 앱이 보내는 그대로(4000px 이하는 원본 바이트, 넘으면 4000px·화질 100) 분석해서 사진마다 값을 모은다.
같은 시편을 여러 각도로 찍은 묶음(평판)은 시편끼리 물결 간격이 같아야 한다 → 시편 안 차이를 본다.
truth.csv 에 ripple_mm(자로 잰 물결 간격) 칸이 있으면 오차도 낸다. ⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import argparse
import csv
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
    return cv2.imdecode(cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 100])[1], cv2.IMREAD_COLOR)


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
    a = ap.parse_args()
    cfg = Config()
    if a.model.strip():
        cfg.roboflow_model = a.model.strip()
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.kit, "truth.csv"), encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        name = r["photo"]
        try:
            img = like_app(open(os.path.join(a.kit, name), "rb").read())
        except OSError:
            img = None
        if img is None:
            out.append({"사진": name, "결과": "사진 없음"})
            continue
        try:
            res, _, _ = an.analyze_image(img, cfg)
        except Exception as e:  # noqa: BLE001
            out.append({"사진": name, "결과": f"실패 {type(e).__name__}"})
            continue
        ex = res.get("bead_extra") or {}
        rp = ex.get("ripple") or {}
        en = ex.get("ends") or {}
        me, fe = en.get("marker_end") or {}, en.get("far_end") or {}
        row = {"사진": name, "시편": r.get("specimen") or "", "결과": res.get("status"),
               "물결": rp.get("status"), "간격_mm": rp.get("spacing_mm"), "간격_최소": rp.get("spacing_min_mm"),
               "간격_최대": rp.get("spacing_max_mm"), "흩어짐_%": rp.get("spread_percent"), "고름": rp.get("even"),
               "구간수": len(rp.get("windows") or []),
               "마커쪽끝": me.get("status"), "마커쪽비율": me.get("ratio"), "반대쪽끝": fe.get("status"), "반대쪽비율": fe.get("ratio"),
               "끝결함": (me.get("defects") or 0) + (fe.get("defects") or 0),
               "자_간격": _f(r.get("ripple_mm")),
               "캘리퍼스_끝비율": (round(min(_f(r.get("w_a10")) or 0, _f(r.get("w_end10")) or 0) / _f(r["w_mid"]), 2)
                              if _f(r.get("w_mid")) else None)}
        out.append(row)
        print(row)
    ok = [r for r in out if r.get("물결") == "ok"]
    L = [f"# 4단계 물결·양 끝 시험 ({a.kit_name}, 엔진 {an.ENGINE_VERSION}, 모델 {cfg.roboflow_model})", "",
         f"- 사진 {len(out)}장, 비드를 찾은 사진 {sum(r.get('결과') == 'ok' for r in out)}장, 물결 간격이 나온 사진 {len(ok)}장", ""]
    if ok:
        sp = np.array([r["간격_mm"] for r in ok], float)
        L.append(f"- 물결 간격(mm): 가운데 {np.median(sp):.2f}, 최소 {sp.min():.2f}, 최대 {sp.max():.2f}")
        by = {}
        for r in ok:
            if r["시편"]:
                by.setdefault(r["시편"], []).append(r["간격_mm"])
        d = [max(v) - min(v) for v in by.values() if len(v) >= 2]
        if d:
            L.append(f"- 같은 시편 여러 사진의 간격 차이(mm): 가운데 {np.median(d):.2f}, 최대 {max(d):.2f} ({len(d)}개 시편)")
        e = [abs(r["간격_mm"] - r["자_간격"]) for r in ok if r.get("자_간격")]
        if e:
            L.append(f"- 자로 잰 간격 대비 평균 오차 {np.mean(e):.2f}mm, 최대 {max(e):.2f}mm ({len(e)}장)")
    st = {}
    for r in out:
        for k in ("마커쪽끝", "반대쪽끝"):
            if r.get(k):
                st[r[k]] = st.get(r[k], 0) + 1
    L.append(f"- 양 끝 판정 수: {st}")
    txt = "\n".join(L)
    print(txt)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8").write(txt + "\n")
    open(os.path.join(a.out, "요약.md"), "w", encoding="utf-8").write(txt + "\n")
    keys = []
    for r in out:
        keys += [k for k in r if k not in keys]
    with open(os.path.join(a.out, "물결표.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(out)


if __name__ == "__main__":
    main()
