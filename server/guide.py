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
    rows = store.select("user_guides", {"user_id": f"eq.{uid}", "select": "seen,off"})
    return rows[0] if rows else {"seen": {}, "off": False}


def _save(uid, seen, off):
    store.upsert("user_guides", [{"user_id": uid, "seen": seen, "off": bool(off), "updated_at": _now()}], on_conflict="user_id")


@router.get("/guide")
def my_guide(user=Depends(accounts.current_user)):
    try:
        r = _row(user["id"])
        return {"ok": True, "seen": r.get("seen") or {}, "off": bool(r.get("off"))}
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
