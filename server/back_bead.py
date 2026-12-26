"""이면 비드 요약 (박사 2026-12-20 "3단계 만들어"). 참고값: 점수에 넣지 않는다.

이면 사진 분석 결과(폭 단면·레이저 높이)에서
- 이면 비드 폭이 갑자기 좁아지는 곳 = 용입이 모자랐을 수 있는 곳 (용입 부족 의심)
- 이면 비드를 못 찾음 = 용입이 안 됐거나 사진 문제 (확인 필요)
- 레이저를 비췄으면 이면 높이(뒷면으로 볼록하게 나온 양)
을 모은다. 기준값은 모두 예시 (게이지 값과 비교해 정한다).
"""
import numpy as np

NARROW_MIN_MM = 2.0     # 이 폭보다 좁으면 좁은 곳 (예시)
NARROW_SHARE = 0.5      # 또는 가운데 폭의 이 비율보다 좁으면 (예시)
NARROW_LEN_MM = 3.0     # 좁은 곳이 이만큼 이어져야 표시 (예시)
END_TRIM_MM = 10.0      # 양 끝은 빼고 본다 (정면과 같음)


def summarize(status, bres):
    """status: 이면 분석 상태(ok / no_bead / ...). 반환 dict 또는 None(분석 실패)."""
    if status == "no_bead":
        return {"status": "not_found"}
    if status != "ok" or not isinstance(bres, dict):
        return None
    bead = bres.get("bead") or {}
    width = bead.get("width") or {}
    prof = np.array([p for p in (width.get("profile") or []) if p and p[1] is not None], float).reshape(-1, 2)
    length = float(bead.get("length_mm") or (prof[:, 0].max() if len(prof) else 0))
    out = {"status": "ok", "width_mean_mm": width.get("mean_mm"), "width_min_mm": width.get("min_mm"), "narrow": []}
    pe = width.get("plate_end_mm") if isinstance(width.get("plate_end_mm"), dict) else {}  # 보조판까지 이어진 비드는 판 끝에서
    lo, hi = END_TRIM_MM + float(pe.get("start") or 0), length - END_TRIM_MM - float(pe.get("end") or 0)
    keep = prof[(prof[:, 0] >= lo) & (prof[:, 0] <= hi)] if len(prof) else prof
    if len(keep) >= 5:
        med = float(np.median(keep[:, 1]))
        lim = max(NARROW_MIN_MM, NARROW_SHARE * med)
        out["narrow_limit_mm"] = round(lim, 2)
        run = []
        for pos, w in list(keep) + [(None, None)]:
            if w is not None and w < lim and (not run or pos - run[-1][0] <= 1.6):
                run.append((pos, w))
                continue
            if run and run[-1][0] - run[0][0] + 1.0 >= NARROW_LEN_MM:
                out["narrow"].append({"from_mm": round(run[0][0], 1), "to_mm": round(run[-1][0], 1),
                                      "min_mm": round(min(x[1] for x in run), 2)})
            run = [(pos, w)] if (w is not None and w < lim) else []
        if out["narrow"]:
            out["status"] = "narrow"
    h = bres.get("height") if isinstance(bres.get("height"), dict) else {}
    if h.get("status") == "ok":
        out.update({"height_mean_mm": h.get("mean_mm"), "height_max_mm": h.get("max_mm"), "height_min_mm": h.get("min_mm")})
    elif h:
        out["height_status"] = h.get("status")
    return out
