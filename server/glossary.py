"""용접 용어집: 한국어 용접 용어를 언어마다 어떻게 옮길지 정해 둔 표 (박사 승인 2026-12-04).

- 관리자가 표를 고친다. "AI가 기본 용어 채우기"는 받아쓰기 기본 용어(lessons.BASE_TERMS)를 7개 언어로 채워 주고,
  AI 가 채운 칸은 '확인 전'으로 표시한다 (ai 목록). 관리자가 그 칸을 고치거나 '확인'하면 표시가 없어진다.
- 쓰이는 곳: 교실 화면 자막의 실시간 번역(받아쓰기 서비스에 용어 짝을 알려 줌), 문장마다 하는 번역(우즈베크어 등),
  수업 요약 번역. 한국어 용어는 받아쓰기 용어에도 자동으로 들어간다.
- app_settings 의 glossary 에 한 덩어리로 둔다 (SQL 없음). 용어 수 한도는 예시 값.
"""
import re
import threading
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import daily
import report
import store

router = APIRouter()
LANGS = ["en", "vi", "th", "fil", "uz", "id", "es"]
MAX_ITEMS = 300     # 예시 값
MAX_KO = 40
MAX_TR = 60
FILL_BATCH = 30
SKIP_BASE = {"웰디", "헤이 웰디"}

FILL_SYSTEM = """You are a welding terminology expert. For each Korean welding/shipbuilding term, give the term welders actually use on the shop floor in each language:
en (English), vi (Vietnamese), th (Thai), fil (Filipino), uz (Uzbek, Latin script), id (Indonesian), es (Spanish).
Use the standard technical term, short (a few words), no explanations. If workers normally use the English term in that language, give the English term.
Reply with ONLY one JSON object: {"items":[{"ko":"","en":"","vi":"","th":"","fil":"","uz":"","id":"","es":""}]}"""

_cache = {"at": 0.0, "items": None}
_fill_lock = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _clean(s, n):
    return re.sub(r"\s+", " ", str(s or "")).strip()[:n]


def items(fresh=False):
    """[{ko, tr: {언어: 말}, ai: [확인 전인 언어]}] (30초 기억)."""
    if not fresh and _cache["items"] is not None and time.time() - _cache["at"] < 30:
        return _cache["items"]
    try:
        v = store.get_setting("glossary")
    except Exception:  # noqa: BLE001
        v = None
    out = []
    for it in (v or {}).get("items") or []:
        ko = _clean(it.get("ko"), MAX_KO)
        if not ko:
            continue
        tr = {k: _clean(t, MAX_TR) for k, t in (it.get("tr") or {}).items() if k in LANGS and _clean(t, MAX_TR)}
        out.append({"ko": ko, "tr": tr, "ai": [k for k in (it.get("ai") or []) if k in tr]})
    _cache.update(at=time.time(), items=out)
    return out


def _save(rows):
    value = {"items": rows}
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if store.select("app_settings", {"key": "eq.glossary", "select": "key"}):
        store.patch("app_settings", {"key": "eq.glossary"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "glossary", "value": value}, returning=False)
    _cache.update(at=time.time(), items=rows)


def ko_terms():
    """받아쓰기가 잘 알아듣게 알려 줄 한국어 용어."""
    try:
        return [it["ko"] for it in items()]
    except Exception:  # noqa: BLE001
        return []


def pairs(lang, budget=3000):
    """실시간 번역에 알려 줄 용어 짝 [{source, target}] (받아쓰기 서비스가 받는 길이 안에서)."""
    out, size = [], 0
    try:
        rows = items()
    except Exception:  # noqa: BLE001
        return out
    for it in rows:
        t = it["tr"].get(lang)
        if not t or t == it["ko"]:
            continue
        size += len(it["ko"]) + len(t) + 2
        if size > budget:
            break
        out.append({"source": it["ko"], "target": t})
    return out


def hint(lang, text):
    """AI 번역에 붙일 용어 안내: 글에 나온 용어만. 없으면 빈 글."""
    try:
        rows = [(it["ko"], it["tr"][lang]) for it in items() if it["tr"].get(lang) and it["ko"] in text]
    except Exception:  # noqa: BLE001
        return ""
    if not rows:
        return ""
    rows.sort(key=lambda r: -len(r[0]))
    return "\nUse these translations for welding terms:\n" + "\n".join(f"- {k} = {t}" for k, t in rows[:60])


# ---- 관리자 ----

class Item(BaseModel):
    ko: str
    tr: dict[str, str] = {}
    ai: list[str] = []


class Body(BaseModel):
    items: list[Item] = []


def _view(rows):
    return {"items": rows, "langs": LANGS, "max": MAX_ITEMS, "ai_on": report.configured()}


@router.get("/manage/glossary")
def get_glossary(user=Depends(_need_admin)):
    return _view(items(fresh=True))


@router.put("/manage/glossary")
def put_glossary(body: Body, user=Depends(_need_admin)):
    if len(body.items) > MAX_ITEMS:
        _err(400, "glossary_too_many", max=MAX_ITEMS)
    rows, seen = [], set()
    for it in body.items:
        ko = _clean(it.ko, MAX_KO)
        if not ko or ko in seen:
            continue
        seen.add(ko)
        tr = {k: _clean(t, MAX_TR) for k, t in it.tr.items() if k in LANGS and _clean(t, MAX_TR)}
        rows.append({"ko": ko, "tr": tr, "ai": [k for k in it.ai if k in tr]})
    _save(rows)
    return _view(rows)


def _ask_batch(kos):
    try:
        out = daily._ask(report.model_name(), FILL_SYSTEM, "\n".join(kos), 6000, timeout=90)
    except Exception as e:  # noqa: BLE001
        print("[glossary] 채우기 실패", str(e)[:160], flush=True)
        return {}
    got = {}
    for it in out.get("items") or []:
        if isinstance(it, dict) and it.get("ko") in kos:
            got[it["ko"]] = {k: _clean(it.get(k), MAX_TR) for k in LANGS if _clean(it.get(k), MAX_TR)}
    return got


@router.post("/manage/glossary/fill")
def fill_glossary(user=Depends(_need_admin)):
    """AI 가 기본 용어 채우기: 기본 용접 용어 중 표에 없는 것을 더하고, 빈 칸을 채운다 (이미 적힌 칸은 건드리지 않는다)."""
    if not report.configured():
        _err(503, "ai_not_configured")
    import lessons
    if not _fill_lock.acquire(blocking=False):
        _err(409, "glossary_busy")
    try:
        rows = [dict(it, tr=dict(it["tr"]), ai=list(it["ai"])) for it in items(fresh=True)]
        have = {it["ko"] for it in rows}
        for t in lessons.BASE_TERMS:
            if t not in have and t not in SKIP_BASE and len(rows) < MAX_ITEMS:
                rows.append({"ko": t, "tr": {}, "ai": []})
                have.add(t)
        todo = [it["ko"] for it in rows if any(k not in it["tr"] for k in LANGS)]
        batches = [todo[i:i + FILL_BATCH] for i in range(0, len(todo), FILL_BATCH)]
        got = {}
        threads = [threading.Thread(target=lambda b=b: got.update(_ask_batch(b)), daemon=True) for b in batches]
        for th in threads:
            th.start()
        for th in threads:
            th.join(120)
        filled = 0
        for it in rows:
            for k, t in (got.get(it["ko"]) or {}).items():
                if k not in it["tr"]:
                    it["tr"][k] = t
                    it["ai"].append(k)
                    filled += 1
        if todo and not filled:
            _err(502, "dq_ai_failed")
        _save(rows)
        return {**_view(rows), "filled": filled}
    finally:
        _fill_lock.release()
