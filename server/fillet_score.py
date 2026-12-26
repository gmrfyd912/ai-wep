"""평판 필렛 점수 (박사 2026-12-16 "추천대로 다 진행해"): 치수 25 · 형상 25 · 직진도 25 · 결함 25.

- 치수: 목두께가 정한 범위(부족 한도 ~ 과다 한도) 안인지 + 비드 길이를 따라 목두께가 고른지
- 형상: 부등각장 · 오목 · 볼록 과다 · 목두께 과다 (하나 걸릴 때마다 감점)
- 직진도 · 결함: 맞대기와 같은 방법 (배점만 25)
- 높이 점수와 "레이저 없이 찍어 높이는 못 쟀어요" 안내는 필렛에 없다.

기준값은 시스템관리자 화면(검사기준 criteria.fillet)에서 바꾼다. 아래 기본값은 모두 예시다.
교육원은 목두께·각장을 정해 두지 않아서(박사 2026-12-16) 모재 12mm 기준으로 추천값을 넣어 두었다.

적용 중인 선급규정 세트(rule_sets)에 필릿 항목(다리 길이 불균형, 과다 볼록, 목두께 과다)이 있으면
그 식을 실행할 때 읽어서 기본값 대신 쓴다. 선급 규정 숫자는 공개 저장소에 적지 않는다 (대외비).
"""
import re

DEFAULT = {
    "plate_mm": 12.0,            # 모재 두께 (화면 안내용)
    "target_throat_mm": 5.0,     # 목표 목두께 (각장 약 7mm)
    "short_mm": 4.5,             # 이보다 작으면 목두께 부족
    "over_mm": 7.0,              # 이보다 크면 목두께 과다 (선급규정 세트에 식이 있으면 목표 + 그 식)
    "over_by": "actual",         # 과다는 볼록한 부분까지 잰 실제 목두께로 본다 ("effective" 면 유효 목두께로) 예시
    "unequal_mm": 2.0,           # 두 각장 차이 한도 (선급규정 세트에 식이 있으면 그 식)
    "concave_mm": 1.5,           # 정상 목두께보다 이만큼 이상 작으면 오목
    "convex_base_mm": 1.0,       # 볼록 한도 = base + k × 비드 폭, 최대 max (선급규정 세트에 식이 있으면 그 식)
    "convex_k": 0.15,
    "convex_max_mm": 4.0,
    "range_share": 0.6,          # 치수 점수 중 '범위 안' 몫 (나머지는 길이 따라 고르기)
    "range_zero_mm": 1.5,        # 범위 밖으로 이만큼 벗어나면 '범위 안' 몫 0점
    "spread_full_mm": 0.5,       # 선끼리 목두께 차이가 이 이하면 고르기 만점
    "spread_zero_mm": 2.0,       # 이 이상이면 0점
    "shape_minus": 10,           # 형상 문제 하나에 감점
    "points": {"size": 25, "shape": 25, "straight": 25, "defects": 25},
}

_NUM = r"(\d+(?:\.\d+)?)"


def _parse_linear(text, var):
    """'h ≤ A mm + B a, 최대 C mm' 같은 글에서 (A, B, C). 못 읽으면 None."""
    t = (text or "").replace(",", " ")
    m = re.search(_NUM + r"\s*(?:t\s*)?mm\s*\+\s*" + _NUM + r"\s*" + var + r"\b", t)
    if not m:
        return None
    cap = re.search(r"(?:최대|max\.?)\s*" + _NUM, t, re.I)
    return float(m.group(1)), float(m.group(2)), float(cap.group(1)) if cap else None


def _formula(item, var):
    f = item.get("formula") if isinstance(item.get("formula"), dict) else None
    if f and isinstance(f.get("base"), (int, float)) and isinstance(f.get("coef"), (int, float)):
        cap = f.get("cap")
        return float(f["base"]), float(f["coef"]), float(cap) if isinstance(cap, (int, float)) else None
    src = item.get("source") if isinstance(item.get("source"), dict) else {}
    return _parse_linear(item.get("rule"), var) or _parse_linear(src.get("quote"), var)


def rule_limits(rs):
    """적용 중인 선급규정 세트에서 필릿 한도 식을 읽는다. {unequal|convex|over: (base, k, cap), source: 세트 이름}"""
    out = {}
    if not isinstance(rs, dict):
        return out
    for m in rs.get("manual") or []:
        if not isinstance(m, dict) or (m.get("joint") or "") not in ("", "fillet"):
            continue
        name = f"{m.get('name') or ''} {(m.get('source') or {}).get('quote') or ''}".lower()
        if ("불균형" in name or "unequal" in name or "leg" in name) and "unequal" not in out:
            f = _formula(m, "a")
            if f:
                out["unequal"] = f
        elif ("볼록" in name or "convex" in name) and m.get("joint") == "fillet":
            f = _formula(m, "b")
            if f:
                out["convex"] = f
        elif ("목두께 과다" in name or "excess throat" in name or "excessive throat" in name):
            f = _formula(m, "a")
            if f:
                out["over"] = f
    if out:
        out["source"] = rs.get("name")
    return out


def _lin(base, k, cap, x):
    v = base + k * x
    return min(v, cap) if cap is not None else v


def limits(fc, rl, throat, width):
    """이 비드에 쓰는 한도 (mm). throat = 실제 목두께(볼록한 부분까지): 두 각장 차이 한도 식의 목두께.
    ISO 5817 의 같은 항목이 완성된 용접의 실제 목두께를 쓴다 (웹에 공개된 발췌로 확인, 2026-12-25)."""
    a = float(fc["target_throat_mm"])
    over = a + _lin(*rl["over"], a) if "over" in rl else float(fc["over_mm"])
    unequal = _lin(*rl["unequal"], throat) if "unequal" in rl else float(fc["unequal_mm"])
    if "convex" in rl:
        convex = _lin(*rl["convex"], width)
    else:
        convex = min(float(fc["convex_base_mm"]) + float(fc["convex_k"]) * width, float(fc["convex_max_mm"]))
    return {"short": float(fc["short_mm"]), "over": round(over, 2), "unequal": round(unequal, 2),
            "convex": round(convex, 2), "concave": float(fc["concave_mm"]), "target": a}


def _ramp(value, full, zero):
    if value <= full:
        return 1.0
    if value >= zero:
        return 0.0
    return (zero - value) / (zero - full)


def size_shape(summary, fc, rl):
    """필렛 요약(result.fillet.summary) → 치수·형상 점수 부분. 요약이 없으면 None."""
    if not isinstance(summary, dict) or summary.get("throat") is None:
        return None
    th = float(summary["throat"])
    z1, z2 = float(summary["leg_flange"]), float(summary["leg_web"])
    width = float(summary.get("width") or (z1 * z1 + z2 * z2) ** 0.5)
    act = summary.get("throat_actual")     # 예전 기록에는 없다 (값 하나를 부족·과다에 같이 쓴다)
    act = float(act) if isinstance(act, (int, float)) else None
    lim = limits(fc, rl, th if act is None else act, width)
    pts = fc["points"]

    # 치수
    # 부족은 유효 목두께(볼록한 부분을 뺀 값), 과다는 실제 목두께(볼록한 부분까지)
    tho = th if act is None or fc.get("over_by") == "effective" else act
    out_by = max(lim["short"] - th, tho - lim["over"], 0.0)
    in_range = _ramp(out_by, 0.0, float(fc["range_zero_mm"]))
    throats = [float(x) for x in (summary.get("throats") or []) if isinstance(x, (int, float))]
    spread = (max(throats) - min(throats)) if len(throats) >= 2 else 0.0
    even = _ramp(spread, float(fc["spread_full_mm"]), float(fc["spread_zero_mm"]))
    share = float(fc["range_share"])
    size_pts = float(pts["size"]) * (share * in_range + (1 - share) * even)
    size = {"points": round(size_pts, 1), "max": pts["size"], "throat_mm": round(th, 1), "throat_actual_mm": None if act is None else round(act, 1),
            "short_mm": lim["short"], "over_mm": lim["over"], "target_mm": lim["target"],
            "spread_mm": round(spread, 2), "lines": len(throats) or None,
            "state": "short" if th < lim["short"] else "over" if tho > lim["over"] else "ok"}

    # 형상
    tn = z1 * z2 / max((z1 * z1 + z2 * z2) ** 0.5, 1e-6)
    conv = float(summary.get("convex") or 0.0)
    issues = []
    if abs(z1 - z2) > lim["unequal"]:
        issues.append("unequal")
    if tn - th >= lim["concave"]:
        issues.append("concave")
    if conv > lim["convex"]:
        issues.append("convex")
    if tho > lim["over"]:
        issues.append("throat_over")
    shape_pts = max(0.0, float(pts["shape"]) - float(fc["shape_minus"]) * len(issues))
    shape = {"points": round(shape_pts, 1), "max": pts["shape"], "issues": issues,
             "leg_diff_mm": round(abs(z1 - z2), 1), "unequal_mm": lim["unequal"],
             "concave_mm": round(max(tn - th, 0.0), 1), "concave_limit_mm": lim["concave"],
             "convex_mm": round(max(conv, 0.0), 1), "convex_limit_mm": lim["convex"],
             "rule_set": rl.get("source")}
    return size, shape


def judged(fillet, shape):
    """저장된 필렛 결과의 판정 표시를 점수와 같은 한도로 맞춘 사본. 분석할 때 적은 판정은 고정 기준(2mm 등)이라,
    적용 중인 선급규정 세트나 관리자 기준을 쓰는 점수와 달라질 수 있다 (박사 2026-12-25 "추천대로 해")."""
    issues = shape["issues"]
    return {**fillet, "unequal": "unequal" in issues, "concave": "concave" in issues, "convex_over": "convex" in issues,
            "convex_limit": round(shape["convex_limit_mm"], 1),
            "criteria": {**(fillet.get("criteria") or {}), "unequal_mm": round(shape["unequal_mm"], 1),
                         "concave_mm": shape["concave_limit_mm"]}}
