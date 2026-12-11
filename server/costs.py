"""관리자 비용 사용 화면 (박사 승인 2026-12-11, 추가 아이디어 1~7번 포함).

- 일별·월별·연별 누적 금액, 누르면 항목별(AI 글쓰기·받아쓰기·비드 인식·고정비) 내역과 기능별·사람별·과정(반)별.
- 금액 = costlog 가 적은 실제 사용량 × 요금표(관리자가 고침) × 환율(예시 1달러 = 1,450원). 요금표를 고치면 지난 금액도 그 요금으로 다시 계산된다.
- 비드 인식(Roboflow)은 요청 횟수는 실제, 금액은 추정: 한 달 무료 크레딧 안이면 0원, 넘은 만큼만 돈으로 친다.
- 고정비(서버·저장·백업)는 관리자가 한 달 금액을 넣으면 하루씩 나눠 더한다.
- 1 월 예산 알림(80%·100%) · 2 이번 달 예상 · 3 과정·사람별·1인당 · 4 무료 범위 남은 양 · 5 엑셀 · 6 갑자기 많이 쓴 날 알림(평소의 3배)
  · 7 실제 청구액과 맞춰 보기(Anthropic 관리자용 열쇠 ANTHROPIC_ADMIN_KEY 가 서버에 있을 때만).
- 8 매달 1일 지난달 요약 알림(박사 승인 2026-12-11): 한국 시간 1일 09:00 뒤 keep-awake 가 /health 를 두드릴 때 한 번.
  총액·전달보다 늘거나 준 금액·예산의 몇 %·많이 쓴 항목 2개. 누르면 비용 사용 화면이 지난달 내역으로 열린다. 관리자가 켜고 끈다.
- 시스템 관리자만 본다.
"""
import calendar
import os
import threading
import time
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import costlog
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
KINDS = ("ai", "stt", "vision", "fixed")
# 요금은 2026-12-11 에 확인한 값 (달러). AI 는 [읽기, 쓰기] 100만 토큰당. 관리자가 화면에서 고친다.
DEFAULT = {
    "usd_krw": 1450,   # 예시 환율
    "prices": {"claude-haiku-5-5": [0.10, 0.50], "claude-sonnet-5-5": [2.0, 10.0], "claude-sonnet-5": [2.0, 10.0],
               "claude-opus-5-5": [4.0, 20.0], "claude-opus-4-8": [5.0, 25.0]},
    "stt_hour_usd": 0.12,
    "rf_credit_per_call": 0.0,   # 사진 1장에 드는 크레딧. 0 = 아직 모름(무료 범위 안으로만 표시)
    "rf_free_credits": 10,
    "rf_credit_usd": 4.0,
    "fixed": [{"name": "서버(Render)", "krw": 0}, {"name": "자료 저장(Supabase)", "krw": 0}, {"name": "백업(구글 드라이브)", "krw": 0}],
    "budget_krw": 0,             # 0 = 예산 알림 끔 (예시 30,000원)
    "spike_on": True,
    "monthly_on": True,          # 매달 1일 지난달 요약 알림
}
FREE_DB_BYTES = 500 * 1024 * 1024       # Supabase 무료: 자료 500MB
FREE_STORAGE_BYTES = 1024 * 1024 * 1024  # Supabase 무료: 파일 1GB
SPIKE_TIMES = 3
SPIKE_MIN_KRW = 300    # 이보다 적으면 평소의 3배여도 알리지 않는다
SPIKE_DAYS = 14
ALERT_EVERY_S = 600
_alert_at = 0.0
_actual_cache: dict[str, tuple] = {}
_storage_cache = [0.0, None]


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def settings():
    s = accounts._setting("costs", DEFAULT)
    s["prices"] = {**DEFAULT["prices"], **(s.get("prices") or {})}
    return s


def _today():
    return datetime.now(timezone.utc).astimezone(KST).date()


# ---- 금액 계산 ----

def _price(st, model):
    p = st["prices"]
    if model in p:
        return p[model]
    for k in sorted(p, key=len, reverse=True):   # 날짜가 붙은 이름(claude-haiku-5-5-2026...)도 맞춘다
        if model.startswith(k):
            return p[k]
    return None


def _vision_paid(st, calls_by_month):
    """달마다 비드 인식 요청 중 돈을 내는 비율 (무료 크레딧을 넘은 만큼)."""
    per = float(st.get("rf_credit_per_call") or 0)
    out = {}
    for m, calls in calls_by_month.items():
        credits = calls * per
        out[m] = max(0.0, credits - float(st.get("rf_free_credits") or 0)) / credits if credits > 0 else 0.0
    return out


def _usd(st, r, paid):
    """한 줄(사용량)의 달러 금액. 요금표에 없는 AI 모델은 None."""
    kind = r["kind"]
    if kind == "ai":
        p = _price(st, r.get("model") or "")
        if p is None:
            return None
        return int(r.get("in_tok") or 0) / 1e6 * float(p[0]) + int(r.get("out_tok") or 0) / 1e6 * float(p[1])
    if kind == "stt":
        return float(r.get("units") or 0) / 3600 * float(st.get("stt_hour_usd") or 0)
    if kind == "vision":
        month = (r.get("day") or r.get("month") or "")[:7]
        return int(r.get("calls") or 0) * float(st.get("rf_credit_per_call") or 0) * float(st.get("rf_credit_usd") or 0) * paid.get(month, 0.0)
    return 0.0


def _fixed_month(st):
    return sum(max(0, int(f.get("krw") or 0)) for f in st.get("fixed") or [])


def _fixed_days(st, since, first, last):
    """first~last 날짜 가운데 고정비가 붙는 날(기록 시작일부터 오늘까지)의 고정비 합(원)."""
    total, per = 0.0, _fixed_month(st)
    if not per or not since:
        return 0.0
    d, end = max(first, date.fromisoformat(since)), min(last, _today())
    while d <= end:
        total += per / calendar.monthrange(d.year, d.month)[1]
        d += timedelta(days=1)
    return total


class Book:
    """한 번의 요청에서 쓰는 자료 묶음: 설정, 한 달치 표 전체, 무료 범위 계산."""

    def __init__(self):
        self.st = settings()
        self.since = costlog.since()
        self.monthly = store.select_all("usage_monthly", {"select": "month,kind,model,feature,calls,in_tok,out_tok,units", "order": "month.asc,id.asc"})
        calls = {}
        for r in self.monthly:
            if r["kind"] == "vision":
                calls[r["month"]] = calls.get(r["month"], 0) + int(r.get("calls") or 0)
        self.vision_calls = calls
        self.paid = _vision_paid(self.st, calls)
        self.rate = float(self.st.get("usd_krw") or 0)

    def krw(self, r):
        u = _usd(self.st, r, self.paid)
        return (u or 0.0) * self.rate

    def days(self, first, last):
        nxt = last + timedelta(days=1)
        return store.select_all("usage_daily", {"select": "day,kind,model,feature,user_id,course_id,calls,in_tok,out_tok,units",
                                                "and": f"(day.gte.{first.isoformat()},day.lt.{nxt.isoformat()})", "order": "day.asc,id.asc"})

    def fixed(self, first, last):
        return _fixed_days(self.st, self.since, first, last)

    def month_total(self, month):
        """그 달의 종류별 금액(원)."""
        out = dict.fromkeys(KINDS, 0.0)
        for r in self.monthly:
            if r["month"] == month:
                out[r["kind"]] = out.get(r["kind"], 0.0) + self.krw(r)
        y, m = int(month[:4]), int(month[5:7])
        out["fixed"] = self.fixed(date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1]))
        return out


def _sum(k):
    return sum(k.values())


def _round(k):
    return {a: round(b) for a, b in k.items()}


def _month_bounds(month):
    y, m = int(month[:4]), int(month[5:7])
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def _valid_month(s, default):
    try:
        datetime.strptime(s, "%Y-%m")
        return s
    except (ValueError, TypeError):
        return default


def _forecast(book, today):
    """이번 달 예상: 지금까지 쓴 돈(고정비 빼고) ÷ 지난 날 수 × 이번 달 날 수 + 고정비 한 달."""
    month = today.isoformat()[:7]
    k = book.month_total(month)
    var = _sum(k) - k["fixed"]
    days_in = calendar.monthrange(today.year, today.month)[1]
    first = date(today.year, today.month, 1)
    start = max(first, date.fromisoformat(book.since)) if book.since else first
    passed = max(1, (today - start).days + 1)
    left = days_in - today.day
    fixed_full = k["fixed"] + _fixed_month(book.st) / days_in * left if book.since else 0
    return round(var + var / passed * left + fixed_full)


@router.get("/manage/costs")
def get_costs(tab: str = "day", month: str = "", year: str = "", user=Depends(_need_admin)):
    try:
        costlog.flush()
    except Exception as e:  # noqa: BLE001
        print("[cost] 저장 실패", str(e)[:150], flush=True)
    if not costlog.ensure_ready():
        return {"ready": False}
    book = Book()
    today = _today()
    this_month = today.isoformat()[:7]
    month = _valid_month(month, this_month)
    year = year if year.isdigit() and len(year) == 4 else str(today.year)

    months = sorted({r["month"] for r in book.monthly} | {this_month})
    if book.since:
        months = sorted(set(months) | {book.since[:7]})
    totals = {m: book.month_total(m) for m in months}
    today_rows = book.days(today, today)
    today_k = dict.fromkeys(KINDS, 0.0)
    for r in today_rows:
        today_k[r["kind"]] += book.krw(r)
    today_k["fixed"] = book.fixed(today, today)

    rows = []
    if tab == "month":
        cum = 0.0
        for m in [x for x in months if x[:4] == year]:
            cum += _sum(totals[m])
            rows.append({"key": m, "krw": round(_sum(totals[m])), "cum": round(cum), "kinds": _round(totals[m])})
    elif tab == "year":
        cum = 0.0
        for y in sorted({m[:4] for m in months}):
            k = dict.fromkeys(KINDS, 0.0)
            for m in months:
                if m[:4] == y:
                    for a, b in totals[m].items():
                        k[a] += b
            cum += _sum(k)
            rows.append({"key": y, "krw": round(_sum(k)), "cum": round(cum), "kinds": _round(k)})
    else:
        tab = "day"
        first, last = _month_bounds(month)
        last = min(last, today)
        by = {}
        for r in book.days(first, last) if first <= last else []:
            k = by.setdefault(r["day"], dict.fromkeys(KINDS, 0.0))
            k[r["kind"]] += book.krw(r)
        cum, d = 0.0, first
        while d <= last:
            key = d.isoformat()
            k = by.get(key, dict.fromkeys(KINDS, 0.0))
            k["fixed"] = book.fixed(d, d)
            cum += _sum(k)
            rows.append({"key": key, "krw": round(_sum(k)), "cum": round(cum), "kinds": _round(k)})
            d += timedelta(days=1)
    rows.reverse()

    year_now = sum(_sum(totals[m]) for m in months if m[:4] == str(today.year))
    month_now = _sum(totals[this_month])
    budget = int(book.st.get("budget_krw") or 0)
    return {
        "ready": True, "since": book.since, "today": today.isoformat(), "tab": tab, "month": month, "year": year,
        "months": months, "years": sorted({m[:4] for m in months}), "usd_krw": book.rate,
        "summary": {"today": round(_sum(today_k)), "month": round(month_now), "year": round(year_now), "forecast": _forecast(book, today),
                    "budget_krw": budget, "budget_pct": round(month_now / budget * 100) if budget else None},
        "rows": rows, "free": _free(book, this_month), "unknown_models": _unknown(book),
    }


def _unknown(book):
    return sorted({r["model"] for r in book.monthly if r["kind"] == "ai" and _price(book.st, r.get("model") or "") is None})


def _storage():
    """Supabase 자료·파일 크기 (step54 의 usage_storage 함수). 10분에 한 번만 묻는다. 못 읽으면 None."""
    if time.time() - _storage_cache[0] < 600:
        return _storage_cache[1]
    try:
        v = store.rpc("usage_storage", {})
        v = v if isinstance(v, dict) else None
    except Exception:  # noqa: BLE001
        v = None
    _storage_cache[:] = [time.time(), v]
    return v


def _free(book, month):
    """무료 범위 남은 양: 저장 공간, 비드 인식 무료 크레딧, 이번 달 받아쓴 시간."""
    out = []
    s = _storage()
    if s:
        out.append({"key": "files", "used": int(s.get("storage_bytes") or 0), "limit": FREE_STORAGE_BYTES, "unit": "bytes"})
        out.append({"key": "db", "used": int(s.get("db_bytes") or 0), "limit": FREE_DB_BYTES, "unit": "bytes"})
    calls = book.vision_calls.get(month, 0)
    per = float(book.st.get("rf_credit_per_call") or 0)
    free = float(book.st.get("rf_free_credits") or 0)
    out.append({"key": "vision", "calls": calls, "used": round(calls * per, 3) if per else None, "limit": free, "unit": "credits"})
    sec = {"lesson": 0.0, "meeting": 0.0, "caption_rt": 0.0}
    for r in book.monthly:
        if r["month"] == month and r["kind"] == "stt":
            sec[r["feature"]] = sec.get(r["feature"], 0.0) + float(r.get("units") or 0)
    out.append({"key": "stt", "lesson_s": round(sec["lesson"]), "meeting_s": round(sec["meeting"]), "caption_s": round(sec["caption_rt"]), "unit": "seconds"})
    return out


# ---- 항목별 내역 ----

def _range_of(key):
    """'2026-12-10' · '2026-12' · '2026' → (첫날, 끝날)."""
    try:
        if len(key) == 10:
            d = date.fromisoformat(key)
            return d, d
        if len(key) == 7:
            return _month_bounds(key)
        if len(key) == 4 and key.isdigit():
            return date(int(key), 1, 1), date(int(key), 12, 31)
    except ValueError:
        pass
    _err(400, "bad_key")


def detail(key, book=None):
    book = book or Book()
    first, last = _range_of(key)
    rows = book.days(first, min(last, _today()))
    items, users, courses = {}, {}, {}
    for r in rows:
        krw = book.krw(r)
        known = r["kind"] != "ai" or _price(book.st, r.get("model") or "") is not None
        it = items.setdefault((r["kind"], r["model"]), {"kind": r["kind"], "model": r["model"], "calls": 0, "in_tok": 0, "out_tok": 0,
                                                        "units": 0.0, "krw": 0.0, "known": known, "features": {}})
        f = it["features"].setdefault(r["feature"], {"feature": r["feature"], "calls": 0, "units": 0.0, "krw": 0.0})
        for t in (it, f):
            t["calls"] += int(r.get("calls") or 0)
            t["units"] += float(r.get("units") or 0)
            t["krw"] += krw
        it["in_tok"] += int(r.get("in_tok") or 0)
        it["out_tok"] += int(r.get("out_tok") or 0)
        if r.get("user_id"):
            u = users.setdefault(r["user_id"], {"id": r["user_id"], "krw": 0.0, "calls": 0})
            u["krw"] += krw
            u["calls"] += int(r.get("calls") or 0)
        c = courses.setdefault(r.get("course_id") or "", {"id": r.get("course_id") or "", "krw": 0.0, "users": set()})
        c["krw"] += krw
        if r.get("user_id"):
            c["users"].add(r["user_id"])
    out = []
    order = {"stt": 0, "ai": 1, "vision": 2}
    for it in sorted(items.values(), key=lambda x: (-x["krw"], order.get(x["kind"], 9), x["model"])):
        feats = sorted(it["features"].values(), key=lambda x: -x["krw"])
        out.append({**it, "units": round(it["units"]), "krw": round(it["krw"]), "exact": it["kind"] != "vision",
                    "features": [{**f, "units": round(f["units"]), "krw": round(f["krw"])} for f in feats]})
    fixed = book.fixed(first, last)
    per = _fixed_month(book.st)
    fixed_items = [{"name": str(f.get("name") or "")[:30], "krw": round(fixed * int(f.get("krw") or 0) / per)}
                   for f in book.st.get("fixed") or [] if per and int(f.get("krw") or 0) > 0]
    variable = sum(i["krw"] for i in out)
    top = sorted(users.values(), key=lambda x: -x["krw"])
    names = _names("users", [u["id"] for u in top[:30]])
    cnames = _names("courses", [c["id"] for c in courses.values() if c["id"]])
    return {
        "key": key, "total": round(variable + fixed), "items": out, "fixed": round(fixed), "fixed_items": fixed_items,
        "users": [{"id": u["id"], "name": names.get(u["id"], ""), "krw": round(u["krw"]), "calls": u["calls"]} for u in top[:30]],
        "user_count": len(users), "per_person": round(variable / len(users)) if users else None,
        "courses": [{"id": c["id"], "name": cnames.get(c["id"], ""), "krw": round(c["krw"]), "people": len(c["users"])}
                    for c in sorted(courses.values(), key=lambda x: -x["krw"]) if c["krw"] > 0 or c["users"]],
        "before_since": bool(book.since and last.isoformat() < book.since), "since": book.since,
    }


def _names(table, ids):
    ids = [i for i in dict.fromkeys(ids) if i]
    out = {}
    for i in range(0, len(ids), 100):
        for r in store.select(table, {"id": f"in.({','.join(ids[i:i + 100])})", "select": "id,name"}):
            out[str(r["id"])] = r.get("name") or ""
    return out


@router.get("/manage/costs/detail")
def get_detail(key: str, user=Depends(_need_admin)):
    if not costlog.ensure_ready():
        _err(503, "cost_not_ready")
    return detail(key)


# ---- 설정 ----

class Fixed(BaseModel):
    name: str = ""
    krw: int = 0


class CostSettings(BaseModel):
    usd_krw: float = 1450
    prices: dict[str, list[float]] = {}
    stt_hour_usd: float = 0.12
    rf_credit_per_call: float = 0
    rf_free_credits: float = 10
    rf_credit_usd: float = 4
    fixed: list[Fixed] = []
    budget_krw: int = 0
    spike_on: bool = True
    monthly_on: bool = True


def _settings_out():
    s = settings()
    return {k: s[k] for k in DEFAULT} | {"admin_key": bool(os.environ.get("ANTHROPIC_ADMIN_KEY"))}


@router.get("/manage/costs/settings")
def get_settings(user=Depends(_need_admin)):
    return _settings_out()


@router.put("/manage/costs/settings")
def put_settings(body: CostSettings, user=Depends(_need_admin)):
    if not 100 <= body.usd_krw <= 10000:
        _err(400, "cost_bad_rate")
    prices = {}
    for k, v in list(body.prices.items())[:20]:
        k = str(k).strip()[:60]
        if not k or len(v) != 2 or not all(0 <= float(x) <= 1000 for x in v):
            _err(400, "cost_bad_price")
        prices[k] = [float(v[0]), float(v[1])]
    nums = (body.stt_hour_usd, body.rf_credit_per_call, body.rf_free_credits, body.rf_credit_usd)
    if not all(0 <= x <= 100000 for x in nums) or not 0 <= body.budget_krw <= 100_000_000:
        _err(400, "cost_bad_price")
    fixed = [{"name": f.name.strip()[:30], "krw": max(0, min(int(f.krw), 100_000_000))} for f in body.fixed[:8] if f.name.strip()]
    value = {"usd_krw": float(body.usd_krw), "prices": prices or DEFAULT["prices"], "stt_hour_usd": float(body.stt_hour_usd),
             "rf_credit_per_call": float(body.rf_credit_per_call), "rf_free_credits": float(body.rf_free_credits),
             "rf_credit_usd": float(body.rf_credit_usd), "fixed": fixed, "budget_krw": int(body.budget_krw), "spike_on": bool(body.spike_on),
             "monthly_on": bool(body.monthly_on)}
    _save_setting("costs", value)
    return _settings_out()


def _save_setting(key, value):
    if store.select("app_settings", {"key": f"eq.{key}", "select": "key"}):
        store.patch("app_settings", {"key": f"eq.{key}"}, {"value": value, "updated_at": datetime.now(timezone.utc).isoformat()})
    else:
        store.insert_rows("app_settings", {"key": key, "value": value}, returning=False)


# ---- 5번: 엑셀 ----

KIND_KO = {"ai": "AI 글쓰기", "stt": "받아쓰기", "vision": "비드 인식", "fixed": "고정비"}


def xlsx(year, book=None):
    import exam_grade
    book = book or Book()
    months = sorted({r["month"] for r in book.monthly if r["month"][:4] == year})
    head = ["기간", "합계(원)"] + [KIND_KO[k] for k in KINDS]
    by_month, by_day, by_item = [], [], []
    for m in months:
        k = book.month_total(m)
        by_month.append([m, round(_sum(k))] + [round(k[x]) for x in KINDS])
    y = int(year)
    days, items = {}, {}
    for r in book.days(date(y, 1, 1), min(date(y, 12, 31), _today())):
        k = days.setdefault(r["day"], dict.fromkeys(KINDS, 0.0))
        k[r["kind"]] += book.krw(r)
        it = items.setdefault((r["day"][:7], r["kind"], r["model"], r["feature"]), [0, 0, 0, 0.0, 0.0])
        it[0] += int(r.get("calls") or 0)
        it[1] += int(r.get("in_tok") or 0)
        it[2] += int(r.get("out_tok") or 0)
        it[3] += float(r.get("units") or 0)
        it[4] += book.krw(r)
    for d in sorted(days):
        k = days[d]
        k["fixed"] = book.fixed(date.fromisoformat(d), date.fromisoformat(d))
        by_day.append([d, round(_sum(k))] + [round(k[x]) for x in KINDS])
    for (m, kind, model, feature), v in sorted(items.items()):
        by_item.append([m, KIND_KO.get(kind, kind), model, feature, v[0], v[1], v[2], round(v[3] / 60, 1) if kind == "stt" else "", round(v[4])])
    note = f"환율 1달러 = {book.rate:,.0f}원 · 앱이 센 값이라 실제 청구서와 조금 다를 수 있어요"
    return exam_grade._xlsx([
        ("월별", [[f"{year}년 비용 사용"], [note], []], [head] + by_month, [12, 12, 12, 12, 12, 12]),
        ("일별", [[f"{year}년 비용 사용 (일별)"], []], [head] + by_day, [12, 12, 12, 12, 12, 12]),
        ("항목별", [[f"{year}년 비용 사용 (월·항목·기능별)"], []],
         [["월", "항목", "모델", "기능", "횟수", "읽은 토큰", "쓴 토큰", "받아쓴 분", "금액(원)"]] + by_item, [10, 12, 22, 16, 8, 12, 12, 10, 12]),
    ])


@router.post("/manage/costs/links")
def links(year: str = "", user=Depends(_need_admin)):
    import docpdf
    if not costlog.ensure_ready():
        _err(503, "cost_not_ready")
    year = year if year.isdigit() and len(year) == 4 else str(_today().year)
    return docpdf.keep(user["id"], xlsx(year), f"비용 사용 {year}.xlsx")


# ---- 7번: 실제 청구액과 맞춰 보기 ----

def _actual(month):
    """Anthropic 이 알려 주는 그 달의 실제 AI 비용(달러, 할인 뒤·크레딧 차감 전). 조직 전체 값이다."""
    key = os.environ.get("ANTHROPIC_ADMIN_KEY")
    if not key:
        return {"configured": False}
    hit = _actual_cache.get(month)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    import anthropic
    first, last = _month_bounds(month)
    start = datetime(first.year, first.month, first.day, tzinfo=timezone.utc)
    end = min(datetime(last.year, last.month, last.day, tzinfo=timezone.utc) + timedelta(days=1),
              datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0))
    out = {"configured": True, "usd": 0.0, "error": None}
    try:
        if end > start:
            client = anthropic.Anthropic(api_key=key, timeout=30, max_retries=1)
            for row in client.beta.organization.analytics.cost.list(starting_at=start.isoformat(), ending_at=end.isoformat(), limit=1000):
                out["usd"] += float(row.cost.amount) / 100   # 센트 → 달러
    except anthropic.AuthenticationError:
        out["error"] = "key"
    except anthropic.PermissionDeniedError:
        out["error"] = "key"
    except (anthropic.APIError, AttributeError) as e:
        print("[cost] 실제 청구액 읽기 실패", str(e)[:200], flush=True)
        out["error"] = "failed"
    if not out["error"]:
        _actual_cache[month] = (time.time(), out)
    return out


@router.get("/manage/costs/actual")
def get_actual(month: str = "", user=Depends(_need_admin)):
    month = _valid_month(month, _today().isoformat()[:7])
    a = _actual(month)
    if not a.get("configured") or a.get("error"):
        return {"month": month, **a}
    book = Book()
    counted = sum(book.krw(r) for r in book.monthly if r["month"] == month and r["kind"] == "ai")
    return {"month": month, "configured": True, "error": None, "usd": round(a["usd"], 4), "krw": round(a["usd"] * book.rate),
            "counted_krw": round(counted), "before_since": bool(book.since and book.since[:7] > month),
            "partial": bool(book.since and book.since[:7] == month and book.since[8:] != "01")}


# ---- 1번 예산 알림 · 6번 갑자기 많이 쓴 날 알림 ----

def _admins():
    return [r["id"] for r in store.select("users", {"role": "eq.admin", "status": "eq.active", "select": "id"})]


def check_alerts(force=False):
    """사용량을 저장한 뒤 10분에 한 번쯤: 예산의 80%·100% 를 넘었거나 오늘 평소의 3배를 썼으면 관리자에게 알림."""
    global _alert_at
    if not force and time.time() - _alert_at < ALERT_EVERY_S:
        return []
    _alert_at = time.time()
    book = Book()
    st, today = book.st, _today()
    month = today.isoformat()[:7]
    state = accounts._setting("cost_alert", {"month": "", "level": 0, "spike_day": ""})
    sent, new = [], dict(state)
    budget = int(st.get("budget_krw") or 0)
    if budget:
        total = _sum(book.month_total(month))
        level = 100 if total >= budget else 80 if total >= budget * 0.8 else 0
        prev = int(state.get("level") or 0) if state.get("month") == month else 0
        if level > prev:
            sent.append(("cost_budget", f"{level}%"))
            new.update(month=month, level=level)
    if st.get("spike_on") and state.get("spike_day") != today.isoformat():
        rows = book.days(today - timedelta(days=SPIKE_DAYS), today)
        by = {}
        for r in rows:
            by[r["day"]] = by.get(r["day"], 0.0) + book.krw(r)
        now = by.pop(today.isoformat(), 0.0)
        past = [v for v in by.values() if v > 0]
        avg = sum(past) / len(past) if len(past) >= 3 else 0   # 견줄 날이 3일은 있어야 한다
        if avg and now >= SPIKE_MIN_KRW and now >= avg * SPIKE_TIMES:
            sent.append(("cost_spike", str(round(now / avg))))
            new["spike_day"] = today.isoformat()
    if sent:
        _save_setting("cost_alert", new)
        import push
        ids = _admins()
        for kind, name in sent:
            threading.Thread(target=push._send, args=(ids, kind, name, None, True), daemon=True).start()
    return sent


costlog.after_flush.append(check_alerts)


# ---- 8번: 매달 1일 지난달 요약 알림 ----

MONTHLY_HOUR = 9      # 한국 시간 09:00 뒤에 보낸다 (예시)
MONTHLY_LAST_DAY = 7  # 1일에 서버가 쉬었으면 7일까지는 늦게라도 보낸다. 그 뒤에는 건너뛴다
_monthly_lock = threading.Lock()
KIND_NAME = {
    "ko": {"ai": "AI 글쓰기", "stt": "받아쓰기", "vision": "비드 인식", "fixed": "고정비"},
    "en": {"ai": "AI writing", "stt": "Transcription", "vision": "Bead recognition", "fixed": "Fixed costs"},
    "vi": {"ai": "AI viết", "stt": "Ghi lời nói", "vision": "Nhận dạng mối hàn", "fixed": "Chi phí cố định"},
    "th": {"ai": "AI เขียน", "stt": "ถอดเสียง", "vision": "ตรวจจับแนวเชื่อม", "fixed": "ค่าใช้จ่ายคงที่"},
    "fil": {"ai": "AI na pagsulat", "stt": "Transkripsyon", "vision": "Pagkilala ng bead", "fixed": "Fixed na gastos"},
    "uz": {"ai": "AI yozuvi", "stt": "Nutqni yozish", "vision": "Chokni aniqlash", "fixed": "Doimiy xarajat"},
    "id": {"ai": "Tulisan AI", "stt": "Transkripsi", "vision": "Pengenalan bead", "fixed": "Biaya tetap"},
    "es": {"ai": "Escritura con IA", "stt": "Transcripción", "vision": "Reconocimiento de cordón", "fixed": "Costos fijos"},
}
# {m} 지난달(숫자) {pm} 그 전달 {t} 총액 {d} 차이 금액 {p} % {b} 예산 {top} 많이 쓴 항목
MONTHLY_TEXT = {
    "ko": {"total": "{m}월에 {t}원 썼어요.", "up": "{pm}월보다 {d}원({p}%) 늘었어요.", "down": "{pm}월보다 {d}원({p}%) 줄었어요.",
           "same": "{pm}월과 같아요.", "budget": "예산 {b}원의 {p}%예요.", "top": "많이 쓴 곳: {top}", "item": "{k} {n}원"},
    "en": {"total": "Month {m}: ₩{t} spent.", "up": "Up ₩{d} ({p}%) from month {pm}.", "down": "Down ₩{d} ({p}%) from month {pm}.",
           "same": "Same as month {pm}.", "budget": "{p}% of the ₩{b} budget.", "top": "Top: {top}", "item": "{k} ₩{n}"},
    "vi": {"total": "Tháng {m}: đã dùng ₩{t}.", "up": "Tăng ₩{d} ({p}%) so với tháng {pm}.", "down": "Giảm ₩{d} ({p}%) so với tháng {pm}.",
           "same": "Bằng tháng {pm}.", "budget": "{p}% ngân sách ₩{b}.", "top": "Nhiều nhất: {top}", "item": "{k} ₩{n}"},
    "th": {"total": "เดือน {m}: ใช้ไป ₩{t}", "up": "เพิ่มขึ้น ₩{d} ({p}%) จากเดือน {pm}", "down": "ลดลง ₩{d} ({p}%) จากเดือน {pm}",
           "same": "เท่ากับเดือน {pm}", "budget": "{p}% ของงบ ₩{b}", "top": "ใช้มากที่สุด: {top}", "item": "{k} ₩{n}"},
    "fil": {"total": "Buwan {m}: ₩{t} ang nagastos.", "up": "Tumaas ng ₩{d} ({p}%) mula buwan {pm}.", "down": "Bumaba ng ₩{d} ({p}%) mula buwan {pm}.",
            "same": "Kapareho ng buwan {pm}.", "budget": "{p}% ng badyet na ₩{b}.", "top": "Pinakamalaki: {top}", "item": "{k} ₩{n}"},
    "uz": {"total": "{m}-oy: ₩{t} sarflandi.", "up": "{pm}-oydan ₩{d} ({p}%) ko'p.", "down": "{pm}-oydan ₩{d} ({p}%) kam.",
           "same": "{pm}-oy bilan bir xil.", "budget": "₩{b} byudjetning {p}%.", "top": "Eng ko'p: {top}", "item": "{k} ₩{n}"},
    "id": {"total": "Bulan {m}: terpakai ₩{t}.", "up": "Naik ₩{d} ({p}%) dari bulan {pm}.", "down": "Turun ₩{d} ({p}%) dari bulan {pm}.",
           "same": "Sama dengan bulan {pm}.", "budget": "{p}% dari anggaran ₩{b}.", "top": "Terbanyak: {top}", "item": "{k} ₩{n}"},
    "es": {"total": "Mes {m}: se gastaron ₩{t}.", "up": "Subió ₩{d} ({p}%) respecto al mes {pm}.", "down": "Bajó ₩{d} ({p}%) respecto al mes {pm}.",
           "same": "Igual que el mes {pm}.", "budget": "{p}% del presupuesto de ₩{b}.", "top": "Mayores: {top}", "item": "{k} ₩{n}"},
}


def _prev_month(month):
    y, m = int(month[:4]), int(month[5:7])
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def monthly_summary(month, book=None):
    """그 달 요약: 총액, 전달 총액(기록이 없으면 None), 예산의 몇 %, 많이 쓴 항목 2개."""
    book = book or Book()
    k = book.month_total(month)
    total = round(_sum(k))
    prev_m = _prev_month(month)
    has_prev = any(r["month"] == prev_m for r in book.monthly) or bool(book.since and book.since[:7] <= prev_m)
    prev = round(_sum(book.month_total(prev_m))) if has_prev else None
    budget = int(book.st.get("budget_krw") or 0)
    top = [(a, round(b)) for a, b in sorted(k.items(), key=lambda x: -x[1]) if round(b) > 0][:2]
    return {"month": month, "total": total, "prev_month": prev_m, "prev": prev, "budget_krw": budget,
            "budget_pct": round(total / budget * 100) if budget else None, "top": top}


def monthly_text(sm, lang="ko"):
    """알림에 쓰는 한 줄 글 (그 사람 언어)."""
    T = MONTHLY_TEXT.get(lang) or MONTHLY_TEXT["ko"]
    names = KIND_NAME.get(lang) or KIND_NAME["ko"]
    m, pm = int(sm["month"][5:7]), int(sm["prev_month"][5:7])
    out = [T["total"].format(m=m, t=f"{sm['total']:,}")]
    if sm["prev"] is not None:
        d = sm["total"] - sm["prev"]
        if d == 0:
            out.append(T["same"].format(pm=pm))
        else:
            pct = f"{round(abs(d) / sm['prev'] * 100):,}" if sm["prev"] else "—"
            out.append(T["up" if d > 0 else "down"].format(pm=pm, d=f"{abs(d):,}", p=pct))
    if sm["budget_pct"] is not None:
        out.append(T["budget"].format(b=f"{sm['budget_krw']:,}", p=sm["budget_pct"]))
    if sm["top"]:
        out.append(T["top"].format(top=", ".join(T["item"].format(k=names.get(a, a), n=f"{b:,}") for a, b in sm["top"])))
    return " ".join(out)


def _send_monthly(ids, month):
    import push
    sm = monthly_summary(month)
    return push._send(ids, "cost_month", {lang: monthly_text(sm, lang) for lang in MONTHLY_TEXT}, {"month": month}, True), sm


def maybe_monthly(now=None):
    """/health 에서 부른다. 매달 1일(늦어도 7일) 09:00 뒤, 지난달 요약을 아직 안 보냈으면 관리자에게 한 번 보낸다."""
    now = (now or datetime.now(timezone.utc)).astimezone(KST)
    if now.day > MONTHLY_LAST_DAY or (now.day == 1 and now.hour < MONTHLY_HOUR):
        return False
    month = _prev_month(now.strftime("%Y-%m"))
    try:
        if accounts._setting("cost_monthly_sent", {}).get("month") == month:
            return False
    except Exception:  # noqa: BLE001
        return False
    if not _monthly_lock.acquire(blocking=False):
        return False

    def work():
        try:
            if not costlog.ensure_ready():   # step54 를 아직 안 돌렸으면 다음에 다시 본다
                return
            costlog.flush()
            _save_setting("cost_monthly_sent", {"month": month})   # 먼저 적어 두 번 보내지 않는다
            since = costlog.since()
            if not settings().get("monthly_on") or not since or since[:7] > month and not any(r["month"] == month for r in Book().monthly):
                return   # 꺼 두었거나 그 달 기록이 아예 없으면 보내지 않는다
            n, sm = _send_monthly(_admins(), month)
            print(f"[cost] {month} 요약 알림 {n}개 ({sm['total']}원)", flush=True)
        except Exception as e:  # noqa: BLE001
            print("[cost] 지난달 요약 알림 실패", str(e)[:150], flush=True)
        finally:
            _monthly_lock.release()
    threading.Thread(target=work, daemon=True).start()
    return True


@router.post("/manage/costs/monthly-test")
def monthly_test(lang: str = "ko", user=Depends(_need_admin)):
    """[지난달 요약 지금 받아 보기]: 누른 관리자 휴대폰으로만 보낸다. 화면에는 같은 글을 보여 준다."""
    if not costlog.ensure_ready():
        _err(503, "cost_not_ready")
    month = _prev_month(_today().isoformat()[:7])
    n, sm = _send_monthly([user["id"]], month)
    return {"sent": n, "month": month, "text": monthly_text(sm, lang if lang in MONTHLY_TEXT else "ko")}
