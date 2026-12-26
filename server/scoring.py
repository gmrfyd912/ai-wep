"""5단계: 점수(100점)와 AI 예비판정(합격/불합격).

점수·판정은 AI가 아니라 이 공식으로 계산한다. 같은 비드는 항상 같은 점수가 나와야
랭킹이 공정하기 때문이다. AI 리포트는 이 결과를 받아서 설명만 한다.

검사기준(박사 결정 2026-11-21)
- 폭 균일 40점: 검사구간 최대폭−최소폭이 full_mm 이하면 만점, zero_mm 이상이면 0점, 사이는 비례
- 직진도 30점: 기준선 대비 최대 이탈이 full_mm 이하면 만점, zero_mm 이상이면 0점, 사이는 비례
- 결함 30점: 결함 1개당 종류별 감점 (스패터는 감점 없음), 0점 아래로는 안 내려감
- 불합격: fail_types(지금은 균열만)가 1개라도 있으면 불합격, 점수는 fail_score_cap(59점)까지만
- 불합격: 점수가 pass_score(80점) 미만이어도 불합격 (박사 결정 2026-11-21)
- 선급 검사표를 받기 전까지의 임시 기준이다.

기준값은 교사가 아니라 시스템관리자가 정한다. Supabase app_settings 표의 'criteria' 값이
있으면 아래 기본값 위에 덮어쓴다 (6단계 시스템관리자 화면이 이 값을 고친다).
"""
import copy
import time

import fillet_score
import store

DEFAULT_CRITERIA = {
    "width": {"points": 40, "full_mm": 1.0, "zero_mm": 4.0},
    "straight": {"points": 30, "full_mm": 0.5, "zero_mm": 3.0},
    "defects": {
        "points": 30,
        # 결함 이름(Roboflow 클래스)에 이 글자가 들어 있으면 그 감점. 없으면 default.
        "deduct": {"porosity": 10, "undercut": 10, "overlap": 10, "spatter": 0},
        "deduct_default": 10,
    },
    # 비드 높이 (레이저 사진, 박사 결정 2026-12-09). 켜면 폭·직진도·결함 점수와 합쳐 100점이 되게 관리자가 배점을 맞춘다
    # (박사 결정: 폭 25 · 직진도 25 · 높이 25 · 결함 25). 높이를 못 잰 사진은 나머지 세 항목을 100점으로 환산한다.
    "height": {
        "enabled": False,
        "points": 25,
        "block_mm": 5.8,          # 기준 쇳조각 두께 기본값 (교육생 화면의 처음 값)
        "limit_a": 1.0,           # 허용 높이 = limit_a + limit_b × 그 자리 비드 폭, 최대 limit_max (선급 기준과 같은 식)
        "limit_b": 0.15,
        "limit_max": 7.0,
        "range_share": 0.6,       # 높이 점수 중 '허용 범위 안에 든 줄 비율' 몫 (나머지는 높이 고르기)
        "spread_full_mm": 0.5,    # 줄끼리 높이 차이가 이 이하면 고르기 만점
        "spread_zero_mm": 2.0,    # 이 이상이면 0점
    },
    # 오버랩 레이저 확인 (박사 2026-12-20 "만들어"). 숫자는 모두 예시 — 관리자가 바꾼다.
    # AI가 칠한 오버랩 범위를 지나는 레이저 선에서 그쪽 토우가 toe_deg 이상 서 있거나 턱이 step_mm 이상이면 '레이저로 확인됨'.
    # 선은 지나는데 기준보다 완만하면 '레이저로는 아님' → drop_unconfirmed 가 켜져 있으면 감점에서 뺀다.
    "overlap_check": {"enabled": True, "toe_deg": 75.0, "step_mm": 0.5, "drop_unconfirmed": True},
    # 평판 필렛 (박사 2026-12-16): 치수 25 · 형상 25 · 직진도 25 · 결함 25. 기준값은 모두 예시 (fillet_score.py)
    "fillet": copy.deepcopy(fillet_score.DEFAULT),
    "fail_types": ["crack"],
    "fail_score_cap": 59,
    # 이 점수 미만이면 불합격
    "pass_score": 80,
    # 기기 1대가 하루(한국 시간)에 새로 만들 수 있는 AI 리포트 수 (박사 2026-11-21: 2 → 5)
    "report_daily_limit": 5,
    # 하루 한도 없이 쓰는 기기 번호 (박사 시험용 휴대폰). 6단계에서는 관리자 계정으로 바뀜
    "report_unlimited_devices": [],
}

_CACHE = {"at": 0.0, "value": None}
CACHE_SECONDS = 300


def _merge(base, over):
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def criteria():
    """현재 검사기준. Supabase 값을 5분 동안 기억해 둔다. 표가 없거나 읽기 실패면 기본값."""
    now = time.time()
    if _CACHE["value"] is not None and now - _CACHE["at"] < CACHE_SECONDS:
        return _CACHE["value"]
    over = None
    try:
        over = store.get_setting("criteria")
    except Exception as e:  # noqa: BLE001 - 설정 표가 없어도 기본값으로 동작
        print("[criteria] 기본값 사용:", type(e).__name__, str(e)[:200], flush=True)
    value = _merge(DEFAULT_CRITERIA, over if isinstance(over, dict) else None)
    _CACHE.update(at=now, value=value)
    return value


def clear_cache():
    """시스템관리자가 기준을 바꾸면 바로 쓰도록 기억해 둔 값을 지운다."""
    _CACHE.update(at=0.0, value=None)


def _linear(value, rule):
    pts = rule["points"]
    if value is None:
        return None
    full, zero = rule["full_mm"], rule["zero_mm"]
    if value <= full:
        return float(pts)
    if value >= zero:
        return 0.0
    return pts * (zero - value) / (zero - full)


def _is(kind, name):
    return kind.lower() in (name or "").lower()


def height_limit(width_mm, hc):
    """그 자리 비드 폭으로 계산한 허용 높이 (mm)."""
    return min(float(hc["limit_a"]) + float(hc["limit_b"]) * float(width_mm), float(hc["limit_max"]))


def height_part(height, hc):
    """레이저 높이 요약({"hw": [[높이, 폭], ...]}) → 높이 점수 부분. 높이를 못 쟀거나 꺼져 있으면 None."""
    if not hc.get("enabled") or not isinstance(height, dict):
        return None
    hw = [x for x in (height.get("hw") or []) if isinstance(x, (list, tuple)) and len(x) == 2]
    if not hw:
        return None
    pts = float(hc["points"])
    hs = [float(h) for h, _ in hw]
    ok = [0 < float(h) <= height_limit(w, hc) for h, w in hw]
    ratio = sum(ok) / len(ok)
    spread = max(hs) - min(hs)
    if len(hw) >= 2:
        share = float(hc.get("range_share", 0.6))
        even = _linear(spread, {"points": 1.0, "full_mm": hc["spread_full_mm"], "zero_mm": hc["spread_zero_mm"]})
        got = pts * share * ratio + pts * (1 - share) * even
    else:  # 1줄 레이저: 고르기는 볼 수 없어 범위 안이면 만점
        got = pts * ratio
    return {"points": round(got, 1), "max": pts, "lines": len(hw), "lines_ok": int(sum(ok)),
            "spread_mm": round(spread, 2), "mean_mm": round(sum(hs) / len(hs), 2),
            "limits_mm": [round(height_limit(w, hc), 2) for _, w in hw]}


def _rule_limits():
    try:
        import rules
        return fillet_score.rule_limits(rules.active_set())
    except Exception as e:  # noqa: BLE001 - 규정 세트가 없어도 기본값으로
        print("[scoring] 선급 필릿 한도 못 읽음:", type(e).__name__, str(e)[:200], flush=True)
        return {}


def score(width_min, width_max, straight_max_dev, defect_types, crit=None, height=None, fillet=None, joint=None, rl=None):
    """측정값 → {score, verdict, parts, fail_reasons}. 값이 없으면 None.
    defect_types = 검사구간 결함 이름 목록 (끝 구간 결함은 이미 빠져 있음).
    height = 레이저 높이 요약 (result.height.summary). 없으면 폭·직진도·결함을 100점으로 환산.
    fillet = 평판 필렛 단면 요약 (result.fillet.summary). 있으면 치수·형상·직진도·결함 4×25.
    joint = "fillet" 이면 높이 점수를 쓰지 않는다 (필렛은 높이를 재지 않음)."""
    if width_min is None or width_max is None or straight_max_dev is None:
        return None
    c = crit or criteria()
    if isinstance(fillet, dict) and fillet.get("throat") is not None:
        return _fillet_score(width_min, width_max, straight_max_dev, defect_types, c, fillet, rl)
    wr = max(0.0, float(width_max) - float(width_min))
    sd = abs(float(straight_max_dev))
    w_pts = _linear(wr, c["width"])
    s_pts = _linear(sd, c["straight"])

    types = [t for t in (defect_types or []) if t]
    d = c["defects"]
    items = []
    for t in types:
        minus = next((v for k, v in d["deduct"].items() if _is(k, t)), d["deduct_default"])
        if any(_is(f, t) for f in c["fail_types"]):
            minus = 0  # 불합격 결함은 감점 대신 불합격으로 처리
        items.append({"type": t, "minus": minus})
    d_pts = max(0.0, d["points"] - sum(i["minus"] for i in items))

    fail_reasons = sorted({t for t in types if any(_is(f, t) for f in c["fail_types"])})
    hc = _merge(DEFAULT_CRITERIA["height"], c.get("height") if isinstance(c.get("height"), dict) else None)
    hp = height_part(height, hc) if joint != "fillet" else None
    got = w_pts + s_pts + d_pts + (hp["points"] if hp else 0.0)
    full = float(c["width"]["points"]) + float(c["straight"]["points"]) + float(d["points"]) + (hp["max"] if hp else 0.0)
    total = round(got * 100.0 / full) if full > 0 else 0
    if fail_reasons:
        total = min(total, int(c["fail_score_cap"]))
    pass_score = int(c.get("pass_score", 80))
    low = total < pass_score
    return {
        "score": int(total),
        "verdict": "fail" if fail_reasons or low else "pass",
        "fail_reasons": fail_reasons,
        "fail_low_score": low,
        "pass_score": pass_score,
        "parts": {
            "width": {"points": round(w_pts, 1), "max": c["width"]["points"], "value_mm": round(wr, 2)},
            "straight": {"points": round(s_pts, 1), "max": c["straight"]["points"], "value_mm": round(sd, 2)},
            "defects": {"points": round(d_pts, 1), "max": d["points"], "items": items},
            # 높이: 잰 사진만. 못 쟀으면 measured=False (나머지 세 항목을 100점으로 환산했다는 뜻)
            "height": hp if hp else {"measured": False, "enabled": bool(hc.get("enabled")) and joint != "fillet"},
        },
        "scaled": bool(abs(full - 100.0) > 0.01),
    }


def _defect_part(types, c, points):
    d = c["defects"]
    items = []
    for t in types:
        minus = next((v for k, v in d["deduct"].items() if _is(k, t)), d["deduct_default"])
        if any(_is(f, t) for f in c["fail_types"]):
            minus = 0
        items.append({"type": t, "minus": minus})
    return max(0.0, float(points) - sum(i["minus"] for i in items)), items


def _fillet_score(width_min, width_max, straight_max_dev, defect_types, c, summary, rl=None):
    fc = _merge(fillet_score.DEFAULT, c.get("fillet") if isinstance(c.get("fillet"), dict) else None)
    rl = _rule_limits() if rl is None else rl
    got = fillet_score.size_shape(summary, fc, rl)
    if not got:
        return None
    size, shape = got
    pts = fc["points"]
    sd = abs(float(straight_max_dev))
    st = {"points": pts["straight"], "full_mm": c["straight"]["full_mm"], "zero_mm": c["straight"]["zero_mm"]}
    s_pts = _linear(sd, st)
    types = [t for t in (defect_types or []) if t]
    d_pts, items = _defect_part(types, c, pts["defects"])
    fail_reasons = sorted({t for t in types if any(_is(f, t) for f in c["fail_types"])})
    got_pts = size["points"] + shape["points"] + s_pts + d_pts
    full = float(pts["size"]) + float(pts["shape"]) + float(pts["straight"]) + float(pts["defects"])
    total = round(got_pts * 100.0 / full) if full > 0 else 0
    if fail_reasons:
        total = min(total, int(c["fail_score_cap"]))
    pass_score = int(c.get("pass_score", 80))
    low = total < pass_score
    wr = max(0.0, float(width_max) - float(width_min))
    return {
        "score": int(total),
        "verdict": "fail" if fail_reasons or low else "pass",
        "fail_reasons": fail_reasons,
        "fail_low_score": low,
        "pass_score": pass_score,
        "kind": "fillet",
        "parts": {
            "size": size,
            "shape": shape,
            "straight": {"points": round(s_pts, 1), "max": pts["straight"], "value_mm": round(sd, 2)},
            "defects": {"points": round(d_pts, 1), "max": pts["defects"], "items": items},
            # 예전 앱이 읽는 칸 (필렛은 폭 점수가 없어 0/0)
            "width": {"points": 0.0, "max": 0, "value_mm": round(wr, 2)},
            "height": {"measured": False, "enabled": False},
        },
        "scaled": bool(abs(full - 100.0) > 0.01),
    }


def counted_types(defects, crit=None):
    """점수에 셀 결함 이름. 레이저로 '오버랩 아님'이 나온 오버랩은 관리자 설정에 따라 뺀다."""
    c = crit or criteria()
    oc = c.get("overlap_check") if isinstance(c.get("overlap_check"), dict) else {}
    drop = bool(oc.get("enabled", True)) and bool(oc.get("drop_unconfirmed", True))
    out = []
    for x in defects or []:
        if isinstance(x, dict):
            lc = x.get("laser_check") if isinstance(x.get("laser_check"), dict) else {}
            if drop and lc.get("status") == "not_confirmed":
                continue
            out.append(x.get("type"))
        else:
            out.append(x)
    return out


def fillet_laser_parts(row, crit=None):
    """평판 필렛인데 로보플로우가 비드를 못 찾은 기록: 레이저로 잰 치수·형상 점수만 (박사 2026-12-20 "추천대로 진행해").
    직진도·결함·총점은 비드가 있어야 재므로 내지 않는다. 해당 없으면 None."""
    if row.get("status") != "no_bead":
        return None
    res = row.get("result") if isinstance(row.get("result"), dict) else {}
    fl = res.get("fillet") if isinstance(res.get("fillet"), dict) else {}
    summary = fl.get("summary") if fl.get("status") == "ok" else None
    if not isinstance(summary, dict) or summary.get("throat") is None:
        return None
    c = crit or criteria()
    fc = _merge(fillet_score.DEFAULT, c.get("fillet") if isinstance(c.get("fillet"), dict) else None)
    got = fillet_score.size_shape(summary, fc, _rule_limits())
    if not got:
        return None
    size, shape = got
    return {"kind": "fillet", "laser_only": True, "parts": {"size": size, "shape": shape}}


def fillet_view(res, crit=None):
    """결과(result)의 필렛 판정 표시(부등각장·오목·볼록)를 점수와 같은 한도로 맞춘 사본. 필렛 결과가 없으면 그대로."""
    fl = res.get("fillet") if isinstance(res, dict) else None
    if not isinstance(fl, dict) or fl.get("status") != "ok" or not isinstance(fl.get("summary"), dict):
        return res
    c = crit or criteria()
    fc = _merge(fillet_score.DEFAULT, c.get("fillet") if isinstance(c.get("fillet"), dict) else None)
    got = fillet_score.size_shape(fl["summary"], fc, _rule_limits())
    return {**res, "fillet": fillet_score.judged(fl, got[1])} if got else res


def score_of_row(row, crit=None):
    """submissions 행(전체 result 포함) 또는 목록 행(width_min_mm 등 꺼낸 값)에서 점수 계산."""
    if row.get("status") != "ok":
        return None
    res = row.get("result")
    if isinstance(res, dict):
        bead = res.get("bead") or {}
        w = bead.get("width") or {}
        st = bead.get("straightness") or {}
        types = counted_types([x for x in (res.get("defects") or []) if isinstance(x, dict)], crit)
        h = res.get("height") if isinstance(res.get("height"), dict) else {}
        fl = res.get("fillet") if isinstance(res.get("fillet"), dict) else {}
        return score(w.get("min_mm"), w.get("max_mm"), st.get("max_dev_mm"), types, crit,
                     h.get("summary") if h.get("status") == "ok" else None,
                     fillet=fl.get("summary") if fl.get("status") == "ok" else None, joint=_joint(row))
    types = counted_types(row.get("defect_types") or [], crit)
    return score(row.get("width_min_mm"), row.get("width_max_mm"), row.get("straight_max_dev_mm"), types, crit,
                 row.get("height_summary"), fillet=row.get("fillet_summary"), joint=_joint(row))


def _joint(row):
    """자세 이름 끝이 F면 필렛 (높이 점수를 쓰지 않음). 자세를 모르면 None (지금까지와 같음)."""
    p = (row.get("position") or "").upper()
    return None if not p else "fillet" if p.endswith("F") else "butt"
