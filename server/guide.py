"""웰디 사용법 안내 (박사 승인 2026-12-05).

화면마다 웰디가 말풍선으로 단추를 하나씩 짚어 주는 안내. 어떤 안내를 끝까지 봤는지(또는 그만 봤는지)를
사람마다 서버에 기억한다 → 휴대폰을 바꾸거나 웹으로 들어가도 이어진다.
- seen: {"student.home": 1, ...}  안내 이름 → 본 안내의 판 번호 (안내 내용이 크게 바뀌면 앱에서 번호를 올려 다시 보여 준다)
- off: 이 사람이 "안내 모두 끄기"를 했는지
표가 아직 없으면(SQL 실행 전) 빈 값으로 답하고, 앱은 휴대폰에 기억한 값으로 계속 돈다.
"""
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel

import accounts
import store

router = APIRouter()
ID_RE = re.compile(r"^[a-z][a-z0-9_.-]{1,60}$")
MAX_KEYS = 300


def _now():
    return datetime.now(timezone.utc).isoformat()


def _row(uid):
    rows = store.select("user_guides", {"user_id": f"eq.{uid}", "select": "seen,off,updated_at"})
    r = rows[0] if rows else {"seen": {}, "off": False}
    # 관리자가 "모든 사람 본 표시 지우기"를 한 뒤로 안 바뀐 기억이면 처음부터
    at = _global().get("reset_at")
    if at and (r.get("updated_at") or "") < at:
        r = {"seen": {}, "off": False}
    return r


# 관리자 전체 설정 (app_settings 'guide'): on = 안내가 저절로 뜨는지 (끄면 ? 단추·설정에서만), reset_at = 본 표시 지운 때
GLOBAL_DEFAULT = {"on": True, "reset_at": None}


_cache = {"at": 0.0, "v": None}


def _global(fresh=False):
    """30초 동안은 기억한 값 (안내 기억을 읽을 때마다 표를 또 읽지 않게)"""
    import time
    if fresh or _cache["v"] is None or time.time() - _cache["at"] > 30:
        _cache["v"] = accounts._setting("guide", GLOBAL_DEFAULT)
        _cache["at"] = time.time()
    return _cache["v"]


def _put_global(v):
    import admin_settings
    admin_settings._save_setting("guide", v)
    _cache["v"] = dict(v)


def _save(uid, seen, off):
    store.upsert("user_guides", [{"user_id": uid, "seen": seen, "off": bool(off), "updated_at": _now()}], on_conflict="user_id")


@router.get("/guide")
def my_guide(user=Depends(accounts.current_user)):
    try:
        r = _row(user["id"])
        g = _global()
        return {"ok": True, "seen": r.get("seen") or {}, "off": bool(r.get("off")),
                "global_on": bool(g.get("on", True)), "reset_at": g.get("reset_at")}
    except Exception as e:  # noqa: BLE001
        print("[guide] 읽기 실패", str(e)[:150], flush=True)
        return {"ok": False, "seen": {}, "off": False}


class SeenBody(BaseModel):
    id: str
    ver: int = 1
    done: bool = False   # 끝까지 봤다 (그만 보기가 아니라)


# 이 안내를 다 보면 '웰디의 조선소' 보상 (교육생, 한 번만, 관리자 켜기/끄기)
REWARD_TOURS = ("student.home", "student.theory", "student.upload", "student.community", "student.records")
REWARD_KEY = "guide:student.tabs"


def _reward(user, seen_map):
    if user.get("role") != "student" or not all(seen_map.get(t) for t in REWARD_TOURS):
        return None
    import game
    st = game.settings()
    reward = {k: int(st.get(f"guide_reward_{k}") or 0) for k in ("steel", "tech")}
    reward = {k: v for k, v in reward.items() if v > 0}
    if not st.get("guide_reward_on") or not reward:
        return None
    uid = user["id"]
    if not game._buildings(uid):  # 조선소를 아직 시작 안 했으면 (시작 때 기본 자원을 받음)
        return None
    if store.select("game_ledger", {"user_id": f"eq.{uid}", "key": f"eq.{REWARD_KEY}", "select": "key", "limit": "1"}):
        return None   # 처음부터 다시 봐도 한 번만
    with game._lock(uid):
        got = game.clip_for(uid, reward, game.balance(game.ledger(uid)), game.caps(game._buildings(uid)))
        game._add(uid, [{"key": REWARD_KEY, **got, "note": "guide"}])
    return {k: v for k, v in got.items() if isinstance(v, int) and v > 0} or None


@router.post("/guide/seen")
def seen(body: SeenBody, user=Depends(accounts.current_user)):
    if not ID_RE.match(body.id):
        return {"ok": False}
    try:
        r = _row(user["id"])
        s = dict(r.get("seen") or {})
        s[body.id] = max(1, min(int(body.ver), 999))
        if len(s) > MAX_KEYS:
            return {"ok": False}
        _save(user["id"], s, r.get("off"))
    except Exception as e:  # noqa: BLE001
        print("[guide] 저장 실패", str(e)[:150], flush=True)
        return {"ok": False}
    reward = None
    if body.done:
        try:
            reward = _reward(user, s)
        except Exception as e:  # noqa: BLE001  (보상이 안 돼도 안내 기억은 된다)
            print("[guide] 보상 실패", str(e)[:150], flush=True)
    return {"ok": True, "reward": reward}


class ResetBody(BaseModel):
    ids: list[str] = []   # 비어 있으면 모두 처음부터


@router.post("/guide/reset")
def reset(body: ResetBody, user=Depends(accounts.current_user)):
    try:
        r = _row(user["id"])
        s = dict(r.get("seen") or {})
        if body.ids:
            for i in body.ids:
                s.pop(i, None)
        else:
            s = {}
        _save(user["id"], s, False)
        return {"ok": True}
    except Exception as e:  # noqa: BLE001
        print("[guide] 다시 보기 실패", str(e)[:150], flush=True)
        return {"ok": False}


class OffBody(BaseModel):
    off: bool


@router.post("/guide/off")
def set_off(body: OffBody, user=Depends(accounts.current_user)):
    try:
        r = _row(user["id"])
        _save(user["id"], r.get("seen") or {}, body.off)
        return {"ok": True}
    except Exception as e:  # noqa: BLE001
        print("[guide] 끄기 실패", str(e)[:150], flush=True)
        return {"ok": False}


# ---- 관리자: 모든 사람 안내 켜기/끄기, 본 표시 지우기 (박사 승인 2026-12-05) ----

def _need_admin(user):
    if user.get("role") != "admin":
        from fastapi import HTTPException
        raise HTTPException(403, {"code": "forbidden"})


@router.get("/manage/guide")
def manage_get(user=Depends(accounts.current_user)):
    _need_admin(user)
    g = _global(True)
    return {"on": bool(g.get("on", True)), "reset_at": g.get("reset_at")}


class GlobalBody(BaseModel):
    on: bool


@router.put("/manage/guide")
def manage_put(body: GlobalBody, user=Depends(accounts.current_user)):
    _need_admin(user)
    g = _global(True)
    _put_global({**g, "on": bool(body.on)})
    return {"on": bool(body.on), "reset_at": g.get("reset_at")}


@router.post("/manage/guide/reset")
def manage_reset(user=Depends(accounts.current_user)):
    """모든 사람의 '본 안내' 표시를 지운다 → 다음에 들어갈 때 안내가 처음부터 다시 나온다 (보상은 다시 안 줌)"""
    _need_admin(user)
    g = _global(True)
    at = _now()
    _put_global({**g, "reset_at": at})
    return {"on": bool(g.get("on", True)), "reset_at": at}
