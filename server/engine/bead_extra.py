"""4단계: 비드 물결 간격 · 양 끝(시작·끝) 처리 (박사 2026-12-20 "4단계 만들어"). 참고값: 점수에 넣지 않는다.

물결 간격
- 비드 가운데 줄을 따라(폭의 가운데 절반) 빨강 밝기를 읽는다. 초록 레이저는 빨강이 거의 없어 덜 섞인다.
- 큰 밝기 변화(그림자·휨)는 빼고(10mm 이동 평균), 20mm 구간마다 자기 자신과 겹쳐 보며(자기상관) 되풀이 간격을 찾는다.
- 구간 간격이 고른지 = 간격의 흩어짐(%). 물결이 흐리면 '잴 수 없음'.
양 끝
- 폭 단면에서 양 끝 1~10mm 의 폭을 가운데 폭과 비교한다. 0mm 쪽 = 마커 쪽 끝.
- 양 끝 10mm 안에서 AI가 찾은 결함 수.
기준값은 모두 예시 (사진 비교·교사 판정으로 정한다).
"""
import cv2
import numpy as np

S = 20.0                 # 비드 좌표 그림 해상도 (px/mm)
TRIM_MM = 10.0           # 물결은 양 끝을 빼고 본다
WIN_MM = 20.0            # 구간 길이
LAG_MM = (1.2, 8.0)      # 찾을 물결 간격 범위 (예시)
MIN_PEAK = 0.25          # 자기상관 봉우리가 이보다 낮으면 그 구간은 물결이 흐림 (예시)
EVEN_CV = 15.0           # 간격 흩어짐(%)이 이 이하면 고름 (예시)
END_ZONE = (5.0, 10.0)   # 양 끝에서 볼 범위 (mm). 1~5mm 는 비드 끝이 원래 둥글게 줄어 빼고 본다 (실사진 시험 12-20)
NARROW_RATIO, WIDE_RATIO = 0.75, 1.3   # 가운데 폭 대비 (예시)


def _strip(img, H, k, geom):
    """비드 가운데 줄을 따라 편 빨강 밝기 그림 (세로 = 비드 길이 방향). 반환 (그림, 행마다 위치 mm, 가운데 x px, 반폭 px)."""
    st = np.asarray(geom["stations"], float)
    c = np.asarray(geom["origin"], float)
    u = np.asarray(geom["u"], float)
    n = np.asarray(geom["n"], float)
    xmin, length = float(geom["xmin"]), float(geom["length"])
    off = st[:, 2] if st.shape[1] > 2 else np.zeros(len(st))
    ow = float(np.max(np.abs(off)) + np.max(st[:, 1]) / 2 + 2.0)
    A = np.array([[n[0] / S, u[0] / S, c[0] + xmin * u[0] - ow * n[0]],
                  [n[1] / S, u[1] / S, c[1] + xmin * u[1] - ow * n[1]],
                  [0, 0, 1]])
    M = np.linalg.inv(H) @ np.diag([k, k, 1.0]) @ A
    w, h = int(2 * ow * S), int(length * S)
    red = np.ascontiguousarray(img[..., 2])
    fr = cv2.warpPerspective(red, M, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP).astype(np.float32)
    ys = (np.arange(h) + 0.5) / S
    cx = (np.interp(ys, st[:, 0], off) + ow) * S
    hw = np.interp(ys, st[:, 0], st[:, 1]) * S / 4
    return fr, ys, cx, hw


def ripple(img, H, k, geom):
    fr, ys, cx, hw = _strip(img, H, k, geom)
    h, w = fr.shape
    sig = np.full(h, np.nan, np.float32)
    for i in range(h):
        a, b = int(max(0, cx[i] - hw[i])), int(min(w, cx[i] + hw[i] + 1))
        if b - a >= 3:
            sig[i] = float(fr[i, a:b].mean())
    del fr
    L = float(geom["length"])
    m = (ys >= TRIM_MM) & (ys <= L - TRIM_MM) & np.isfinite(sig)
    if m.sum() < WIN_MM * S:
        return {"status": "short"}
    y, s = ys[m], sig[m]
    s = s - cv2.blur(s.reshape(-1, 1), (1, int(10 * S) | 1), borderType=cv2.BORDER_REFLECT).ravel()
    win, lo, hi = int(WIN_MM * S), int(LAG_MM[0] * S), int(LAG_MM[1] * S)
    rows = []
    for i0 in range(0, len(s) - win + 1, win // 2):
        x = s[i0:i0 + win] - s[i0:i0 + win].mean()
        den = float((x * x).sum())
        if den <= 1e-6:
            continue
        ac = np.array([float((x[:-t] * x[t:]).sum()) / den for t in range(lo, min(hi, win // 2) + 1)])
        # 첫 번째 뚜렷한 봉우리 (가장 작은 간격의 되풀이)
        pk = [j for j in range(1, len(ac) - 1) if ac[j] >= ac[j - 1] and ac[j] > ac[j + 1] and ac[j] >= MIN_PEAK]
        if not pk:
            continue
        j = pk[0]
        # 봉우리 꼭대기를 포물선으로 다듬기
        d = ac[j - 1] - 2 * ac[j] + ac[j + 1]
        frac = 0.5 * (ac[j - 1] - ac[j + 1]) / d if d < 0 else 0.0
        rows.append([round(float(y[i0 + win // 2]), 1), round((lo + j + frac) / S, 2), round(float(ac[j]), 2)])
    if len(rows) < 2:
        return {"status": "unclear", "windows": len(rows)}
    sp = np.array([r[1] for r in rows])
    cv = float(sp.std() / sp.mean() * 100)
    return {"status": "ok", "spacing_mm": round(float(np.median(sp)), 2), "spacing_min_mm": round(float(sp.min()), 2),
            "spacing_max_mm": round(float(sp.max()), 2), "spread_percent": round(cv, 1), "even": bool(cv <= EVEN_CV),
            "even_limit_percent": EVEN_CV, "windows": rows}


def ends(bead, defects_end_zone, length):
    """양 끝 폭 비교. bead: measure 결과(width.profile), 0mm 쪽 = 마커 쪽 끝."""
    prof = np.array([p for p in ((bead or {}).get("width") or {}).get("profile") or [] if p[1] is not None], float).reshape(-1, 2)
    if len(prof) < 10 or not length:
        return None
    mid = prof[(prof[:, 0] > END_ZONE[1]) & (prof[:, 0] < length - END_ZONE[1])]
    if len(mid) < 5:
        return None
    med = float(np.median(mid[:, 1]))
    out = {"mid_width_mm": round(med, 2)}
    for name, dist in (("marker_end", prof[:, 0]), ("far_end", length - prof[:, 0])):
        z = prof[(dist >= END_ZONE[0]) & (dist <= END_ZONE[1])]
        if len(z) < 3:
            out[name] = None
            continue
        wmed, wmin = float(np.median(z[:, 1])), float(z[:, 1].min())
        r = wmed / med
        st = "narrow" if r < NARROW_RATIO else "wide" if r > WIDE_RATIO else "ok"
        near = [d for d in (defects_end_zone or [])
                if d.get("pos_along_bead_mm") is not None
                and (d["pos_along_bead_mm"] if name == "marker_end" else length - d["pos_along_bead_mm"]) <= END_ZONE[1] + 5]
        out[name] = {"status": st, "width_mm": round(wmed, 2), "min_mm": round(wmin, 2), "ratio": round(r, 2),
                     "defects": len(near), "defect_types": sorted({str(d.get("type")) for d in near})}
    out["limits"] = {"narrow": NARROW_RATIO, "wide": WIDE_RATIO, "zone_mm": list(END_ZONE)}
    return out
