"""맞대기 사진 화질·크기 시험 (2026-12-17, 박사: "정확한 값이 나올 수 있는 방법으로 바꿔").

같은 사진을 원본 / 앱처럼 긴 변 3000px + 화질 92 / 원본 크기 화질 98·95·92·90·85 / 여러 크기로 다시 저장해
서버 분석 코드로 돌리고, 폭·직진도·높이·결함·점수가 얼마나 흔들리는지, 정답(캘리퍼스)과 오차가 어떤지 본다.

두 가지로 잰다.
  1) 실제 경로: 원본과 '앱처럼' 사진을 각각 AI(Roboflow)부터 끝까지 (앱이 실제로 받는 결과)
  2) 같은 AI 윤곽: 원본에서 받은 AI 윤곽을 모든 사진에 그대로 써서, 측정 부분(가장자리·레이저)만 비교
     (AI 호출을 아끼고, 화질 차이가 측정에 주는 영향만 따로 본다)
시간·메모리: 몇 장은 새 프로세스에서 서버와 같은 일(읽기·분석·원본 저장·화면용 사진)을 하며 최대 메모리를 잰다.

묶음: truth.csv 에 w_a10 이 있으면 평판 폭 정답, block_mm 이 있으면 레이저 높이 사진.
⚠ 공개 저장소 실행 기록: 숫자만 찍는다.
"""
import argparse
import csv
import json
import multiprocessing as mp
import os
import resource
import sys
import time

import cv2
import numpy as np

sys.path.insert(0, os.getcwd())  # server 폴더에서 실행
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import analyze as an  # noqa: E402
from engine.config import Config  # noqa: E402
import scoring  # noqa: E402
import photo_test as pt  # noqa: E402

APP_SIDE = 3000
# (이름, 긴 변 또는 None=원본 크기, JPEG 화질 또는 None=원본 바이트 그대로, 줄이는 방법)
VARIANTS = [
    ("원본", None, None, None),
    ("원본크기_q98", None, 98, None),
    ("원본크기_q95", None, 95, None),
    ("원본크기_q92", None, 92, None),
    ("원본크기_q90", None, 90, None),
    ("원본크기_q85", None, 85, None),
    ("앱_3000_q92", APP_SIDE, 92, cv2.INTER_LINEAR),   # 지금 앱 (expo-image-manipulator: 이중선형 줄임 + 0.92)
    ("3000_q100", APP_SIDE, 100, cv2.INTER_LINEAR),
    ("3000_q92_area", APP_SIDE, 92, cv2.INTER_AREA),
    ("2000_q92", 2000, 92, cv2.INTER_LINEAR),
]
REAL = ("원본", "앱_3000_q92")  # AI부터 끝까지 도는 사진
CRIT = scoring._merge(scoring.DEFAULT_CRITERIA, {"height": {"enabled": True}})


def make_variant(raw, img, side, q, interp):
    """(보낼 바이트, 서버가 읽은 이미지, 축척)."""
    if q is None:
        return raw, img, 1.0
    out, s = img, 1.0
    if side is not None and max(img.shape[:2]) > side:
        s = side / max(img.shape[:2])
        out = cv2.resize(img, (round(img.shape[1] * s), round(img.shape[0] * s)), interpolation=interp)
    data = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, q])[1].tobytes()
    return data, cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR), s


def preds_from_boxes(boxes, s=1.0):
    out = []
    for b in boxes:
        pts = b.get("points")
        poly = np.array(pts, float).reshape(-1, 2) * s if pts and len(pts) >= 6 else None
        out.append({"class": b["class"], "confidence": b["confidence"], "polygon": poly,
                    "box": (b["x"] * s, b["y"] * s, (b["x"] + b["w"]) * s, (b["y"] + b["h"]) * s)})
    return out


def summarize(res):
    """결과에서 비교할 숫자만."""
    o = {"결과": res.get("status")}
    bead = res.get("bead") or {}
    w, st = bead.get("width") or {}, bead.get("straightness") or {}
    o["폭평균"], o["폭최소"], o["폭최대"] = w.get("mean_mm"), w.get("min_mm"), w.get("max_mm")
    o["직진도"] = st.get("max_dev_mm")
    o["결함"] = sorted(d.get("type") for d in res.get("defects") or [])
    o["사진검사"] = sorted((res.get("photo_check") or {}).get("issues") or [])
    h = res.get("height") if isinstance(res.get("height"), dict) else None
    if h is not None:
        o["높이상태"] = h.get("status")
        if h.get("status") == "ok":
            o["높이평균"] = h.get("mean_mm")
            o["높이줄"] = [[ln["pos_mm"], ln["h_mm"]] for ln in h.get("lines") or []]
    sc = scoring.score_of_row({"status": "ok", "result": res}, CRIT) if res.get("status") == "ok" else None
    o["점수"] = sc["score"] if sc else None
    o["판정"] = sc["verdict"] if sc else None
    return o


def _hwm_mb():
    """이 프로세스의 최대 메모리(MB). ru_maxrss 는 새 프로세스를 띄울 때 부모 값이 남아서 /proc 값을 쓴다."""
    for line in open("/proc/self/status"):
        if line.startswith("VmHWM:"):
            return int(line.split()[1]) / 1024
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024


def _child(path, preds, laser, q):
    """새 프로세스: 서버처럼 읽기 → 분석 → 원본(화질 92) 저장 → 화면용 1600px. 걸린 시간·최대 메모리."""
    import originals
    base = _hwm_mb()
    t0 = time.time()
    data = open(path, "rb").read()
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if max(img.shape[:2]) > 4000:
        s = 4000 / max(img.shape[:2])
        img = cv2.resize(img, (round(img.shape[1] * s), round(img.shape[0] * s)), interpolation=cv2.INTER_AREA)
    t1 = time.time()
    orig = originals.jpg(img, originals.ORIGINAL_QUALITY)
    disp = originals.display_bytes(img)
    t2 = time.time()
    extras = {}
    res, vis, _ = an.analyze_image(img, Config(), preds, None, None, extras, False, laser)
    t3 = time.time()
    if vis is not None:
        cv2.imencode(".jpg", vis, [cv2.IMWRITE_JPEG_QUALITY, 88])
    peak = _hwm_mb()
    q.put({"읽기_s": round(t1 - t0, 2), "저장_s": round(t2 - t1, 2), "분석_s": round(t3 - t2, 2),
           "전체_s": round(time.time() - t0, 2), "기본_MB": round(base), "최대_MB": round(peak),
           "늘어난_MB": round(peak - base), "저장크기_KB": round((len(orig) + len(disp)) / 1024)})
    del data, orig, disp, res


def measure_child(path, preds, laser):
    ctx = mp.get_context("spawn")
    q = ctx.Queue()
    p = ctx.Process(target=_child, args=(path, preds, laser, q))
    p.start()
    p.join(300)
    return q.get(timeout=5) if p.exitcode == 0 else {"오류": p.exitcode}


def run(kit, out, cfg, mem_n):
    with open(os.path.join(kit, "truth.csv"), encoding="utf-8-sig") as f:
        truth_rows = list(csv.DictReader(f))
    tmp = os.path.join(out, "_tmp")
    os.makedirs(tmp, exist_ok=True)
    rows, mem_rows, calls = [], [], 0
    for idx, r in enumerate(truth_rows):
        name = r["photo"]
        raw = open(os.path.join(kit, name), "rb").read()
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            print(f"{name}: 사진 없음")
            continue
        flat = bool(r.get("w_a10"))
        truth = [float(r[k]) for k in ("w_a10", "w_mid", "w_end10")] if flat else None
        block = [float(x) for x in str(r.get("block_mm") or "").split("/") if x] or None
        base_preds, laser = None, None
        for vname, side, qual, interp in VARIANTS:
            data, vimg, s = make_variant(raw, img, side, qual, interp)
            row = {"사진": name, "시편": r.get("specimen", ""), "방식": vname, "크기": f"{vimg.shape[1]}x{vimg.shape[0]}",
                   "올릴크기_KB": round(len(data) / 1024)}
            if vname == "원본" and block:   # 쇳조각 두께: 높이가 잡히는 쪽 (5.8 먼저)
                laser = {"block_mm": block[0]}
            modes = (["실제", "같은윤곽"] if vname in REAL else ["같은윤곽"])
            for mode in modes:
                t0 = time.time()
                if mode == "실제":
                    try:
                        res, _, _ = an.analyze_image(vimg, cfg, None, None, None, None, False, laser)
                    except Exception as e:  # noqa: BLE001
                        print(f"{name} {vname}: AI 호출 실패 ({type(e).__name__})")
                        continue
                    calls += (res.get("detections") or {}).get("vision_calls", 0)
                    if vname == "원본":
                        base_preds = preds_from_boxes((res.get("detections") or {}).get("boxes") or [])
                        if block and len(block) > 1 and (res.get("height") or {}).get("status") != "ok":
                            for b in block[1:]:
                                r2, _, _ = an.analyze_image(img, cfg, base_preds, None, None, None, False, {"block_mm": b})
                                if (r2.get("height") or {}).get("status") == "ok":
                                    laser = {"block_mm": b}
                                    res = an.analyze_image(img, cfg, base_preds, None, None, None, False, laser)[0]
                                    break
                else:
                    if base_preds is None:
                        continue
                    res, _, _ = an.analyze_image(vimg, cfg, _scaled(base_preds, s), None, None, None, False, laser)
                o = dict(row, 경로=mode, 분석_s=round(time.time() - t0, 2), 쇳조각=(laser or {}).get("block_mm"), **summarize(res))
                if flat and o["결과"] == "ok":
                    preds = _scaled(base_preds, s) if mode == "같은윤곽" else preds_from_boxes(res["detections"]["boxes"])
                    try:
                        ws = pt._bead_widths(vimg, preds, cfg, r["a_end"], float(r["plate_len_mm"]), True)
                    except Exception:  # noqa: BLE001
                        ws = None
                    if ws:
                        for k, x, t in zip(("A10", "가운데", "끝10"), ws, truth):
                            o[f"폭_{k}"] = round(x, 2)
                            o[f"오차_{k}"] = round(x - t, 2) if x == x else None
                rows.append(o)
            if idx < mem_n and vname in ("원본", "원본크기_q92", "앱_3000_q92") and base_preds is not None:
                p = os.path.join(tmp, "m.jpg")
                open(p, "wb").write(data)
                m = measure_child(p, _scaled(base_preds, s), laser)
                mem_rows.append({"사진": name, "방식": vname, "크기": row["크기"], "올릴크기_KB": row["올릴크기_KB"], **m})
                os.remove(p)
        brief = [(x["방식"], x["경로"], x.get("폭평균"), x.get("높이평균"), x.get("점수")) for x in rows if x["사진"] == name]
        print(f"{name}: {brief}")
    return rows, mem_rows, calls


def _scaled(preds, s):
    if preds is None:
        return None
    out = []
    for p in preds:
        q = dict(p)
        q["polygon"] = None if p["polygon"] is None else p["polygon"] * s
        q["box"] = tuple(v * s for v in p["box"])
        out.append(q)
    return out


def _f(v, nd=2):
    return "-" if v is None or v != v else f"{v:.{nd}f}"


def report(rows, mem_rows, calls, kit_name):
    """원본(같은 경로) 대비 차이 요약표."""
    L = [f"# 맞대기 사진 화질·크기 시험 ({kit_name}, 엔진 {an.ENGINE_VERSION})", "", f"- AI 호출 {calls}번", ""]
    by = {}
    for x in rows:
        by.setdefault((x["사진"], x["경로"]), {})[x["방식"]] = x
    for mode in ("같은윤곽", "실제"):
        L += [f"## {'같은 AI 윤곽 (측정 부분만)' if mode == '같은윤곽' else '실제 경로 (AI부터 끝까지)'}: 원본 대비 차이", "",
              "| 방식 | 사진 | 결과 다름 | 폭평균 최대차 | 폭최소 최대차 | 직진도 최대차 | 높이평균 최대차 | 결함 다름 | 점수 최대차 | 판정 다름 | 사진검사 다름 | 정답 평균오차 | ±1mm 이내 |",
              "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for vname, *_ in VARIANTS:
            n = diff_st = dd = dv = di = 0
            mx = {"폭평균": 0, "폭최소": 0, "직진도": 0, "높이평균": 0, "점수": 0}
            errs = []
            for (photo, m), d in by.items():
                if m != mode or vname not in d or "원본" not in d:
                    continue
                a, b = d["원본"], d[vname]
                n += 1
                diff_st += a["결과"] != b["결과"]
                dd += a["결함"] != b["결함"]
                dv += a["판정"] != b["판정"]
                di += a["사진검사"] != b["사진검사"]
                for k in mx:
                    if a.get(k) is not None and b.get(k) is not None:
                        mx[k] = max(mx[k], abs(b[k] - a[k]))
                errs += [b[k] for k in ("오차_A10", "오차_가운데", "오차_끝10") if b.get(k) is not None]
            if not n:
                continue
            e = np.abs(np.array(errs, float))
            L.append(f"| {vname} | {n} | {diff_st} | {_f(mx['폭평균'])} | {_f(mx['폭최소'])} | {_f(mx['직진도'])} | "
                     f"{_f(mx['높이평균'])} | {dd} | {mx['점수']:.0f} | {dv} | {di} | "
                     f"{_f(e.mean() if len(e) else None)} | {int((e <= 1).sum())}/{len(e)} |")
        L.append("")
    if mem_rows:
        L += ["## 시간·메모리 (이 컴퓨터, 서버와 같은 일: 읽기·원본 저장·화면용·분석)", "",
              "| 사진 | 방식 | 크기 | 올릴 크기 | 분석 | 전체 | 늘어난 메모리 | 최대 메모리 |", "|---|---|---|---|---|---|---|---|"]
        for m in mem_rows:
            L.append(f"| {m['사진']} | {m['방식']} | {m['크기']} | {m['올릴크기_KB']}KB | {m.get('분석_s')}s | "
                     f"{m.get('전체_s')}s | {m.get('늘어난_MB')}MB | {m.get('최대_MB')}MB |")
        L.append("")
    return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True)
    ap.add_argument("--kit-name", default="평판")
    ap.add_argument("--out", default="quality_out")
    ap.add_argument("--mem", type=int, default=4, help="시간·메모리를 잴 사진 수 (앞에서부터)")
    a = ap.parse_args()
    cfg = Config()
    os.makedirs(a.out, exist_ok=True)
    rows, mem_rows, calls = run(a.kit, a.out, cfg, a.mem)
    md = report(rows, mem_rows, calls, a.kit_name)
    keys = []
    for r in rows:
        keys += [k for k in r if k not in keys]
    with open(os.path.join(a.out, "화질시험_결과표.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(a.out, "화질시험_시간메모리.json"), "w", encoding="utf-8") as f:
        json.dump(mem_rows, f, ensure_ascii=False, indent=1)
    with open(os.path.join(a.out, "화질시험.md"), "w", encoding="utf-8") as f:
        f.write(md)
    summ = os.environ.get("GITHUB_STEP_SUMMARY")
    if summ:
        with open(summ, "a", encoding="utf-8") as f:
            f.write(md)
    print(md)


if __name__ == "__main__":
    main()
