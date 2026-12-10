"""교육생 홈 (디자인 3단계): 홈에 필요한 값을 한 번에 돌려준다.
각 칸은 따로 계산하고, 한 칸이 실패해도 나머지는 보여 준다 (그 칸은 None).
- today: 오늘 할 일 3가지 (오늘의 문제 · 용접 사진 1장 · 조선소 할 일)
- practice: 최근 점수 + 최근 5회 점수
- study: 이어서 볼 교재 쪽
- yard: 내 조선소 본관 레벨 · 공장 가동 여부 · 조선소 할 일
- news: 이번 주 반 대항전 · 읽지 않은 댓글 알림
- today.bonus: 오늘 할 일 3가지를 다 하면 받는 조선소 보너스 (디자인 8단계, 관리자 게임 설정에서 켜기·끄기·숫자)
"""
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException

import daily
import game
import game_contest
import social
import store
import textbook

_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="home")


def _safe(name, f):
    try:
        return f()
    except Exception as e:  # 한 칸 실패는 그 칸만 비움
        print(f"[home] {name} 실패", str(e)[:200], flush=True)
        return None


def _daily(user):
    books = textbook.books_for(user)
    if not books:
        return {"ready": False}
    day = daily.today()
    s = daily.get_or_make_set(user, books, day)
    if not s:
        return {"ready": False}
    ids = s.get("question_ids") or []
    answers = daily._answers(user["id"], day)
    return {"ready": True, "done": sum(1 for i in ids if i in answers), "total": len(ids)}


def _practice(user, list_item):
    rows = store.list_by_user(user["id"], 30)
    items = [list_item(r) for r in rows]
    items.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    ok = [r for r in items if r.get("status") == "ok" and r.get("score") is not None]
    today = daily.today().isoformat()
    photo_today = any(daily.today(_dt(r.get("created_at"))).isoformat() == today for r in items if r.get("created_at"))
    latest = ok[0] if ok else None
    return {
        "photo_today": photo_today,
        "count": len(items),
        "latest": {"id": latest["id"], "score": latest["score"], "verdict": latest.get("verdict"),
                   "process": latest.get("process"), "position": latest.get("position"),
                   "created_at": latest.get("created_at")} if latest else None,
        # 오래된 것 → 최근 순 (그래프 왼쪽이 옛날)
        "recent": [{"id": r["id"], "score": r["score"]} for r in reversed(ok[:5])],
    }


def _dt(s):
    from datetime import datetime
    return datetime.fromisoformat(str(s).replace("Z", "+00:00"))


def _study(user):
    book, _ = textbook.book_for(user)  # 교재가 여러 권이면 마지막으로 보던 교재
    if not book:
        return None
    pages = book.get("pages") or 0
    done = store.select("textbook_progress", {"user_id": f"eq.{user['id']}", "book_id": f"eq.{book['id']}", "select": "page"})
    last = store.select("textbook_last", {"user_id": f"eq.{user['id']}", "book_id": f"eq.{book['id']}", "select": "page"})
    return {"id": book["id"], "title": book.get("title") or "", "pages": pages, "page_offset": book.get("page_offset") or 0,
            "done_count": len({r["page"] for r in done}), "last_page": last[0]["page"] if last else None,
            "can_view": textbook.can_view(user, book)}


def _yard(user):
    st = game.settings()
    if user["role"] not in game.GAME_ROLES or not st["enabled"]:
        return None
    uid = user["id"]
    buildings = game._buildings(uid)
    if not buildings:
        return {"started": False}
    rows = game.ledger(uid)
    run_today = daily.today().isoformat() in game._run_days(uid)
    hq = game._hq(buildings)
    todo = game.todo_view(rows, run_today)
    return {"started": True, "hq_level": hq["level"] if hq else 1, "factory_on": bool(run_today),
            "todo_done": sum(1 for i in todo["items"] if i["done"]), "todo_total": len(todo["items"]),
            "todo_claimed": todo["claimed"],
            "bonus_claimed": any(r["key"] == bonus_key() for r in rows),
            "room": _room(rows, buildings)}


def _room(rows, buildings):
    """창고에 남은 자리 (강판·용접봉). 받기 단추에 '창고 자리 ○○ 남음'으로 보여 줌."""
    bal, cap = game.balance(rows), game.caps(buildings)
    return {k: max(0, cap[k] - bal[k]) for k in game.STORE_KEYS}


def _contest(user):
    if user["role"] not in game.GAME_ROLES or not game.settings()["enabled"]:
        return None
    v = game_contest.view(user)
    row = v.get("row") if v.get("on") else None
    if not row or row.get("done"):
        return None
    return {"us": row["us"]["name"], "us_score": row["us"].get("score") or 0,
            "them": (row.get("them") or {}).get("name"), "them_score": row.get("rival_score"),
            "ends_at": row.get("ends_at")}


def _comments(user):
    unread = [n for n in social.notifications(user) if not n["read"]]
    return {"unread": len(unread),
            "items": [{k: n.get(k) for k in ("id", "kind", "submission_id", "actor_name", "body", "created_at")}
                      for n in unread[:3]]}


def build(user, list_item):
    jobs = {
        "daily": lambda: _daily(user),
        "practice": lambda: _practice(user, list_item),
        "study": lambda: _study(user),
        "yard": lambda: _yard(user),
        "contest": lambda: _contest(user),
        "comments": lambda: _comments(user),
    }
    futs = {k: _pool.submit(_safe, k, f) for k, f in jobs.items()}
    got = {k: f.result() for k, f in futs.items()}
    d, p, y = got["daily"], got["practice"], got["yard"]
    today = {
        "daily": {"done": d["done"], "total": d["total"]} if d and d.get("ready") else None,
        "photo": p["photo_today"] if p else None,
        "yard": {"done": y["todo_done"], "total": y["todo_total"], "claimed": y["todo_claimed"]} if y and y.get("started") else None,
    }
    today["bonus"] = _bonus_view(today, y)
    return {"today": today, "practice": p, "study": got["study"], "yard": y,
            "news": {"contest": got["contest"], "comments": got["comments"]}}


# ---- 오늘 할 일 다 하면 조선소 보너스 ----

def bonus_key():
    return f"home_bonus:{daily.today().isoformat()}"


def _bonus_reward(st):
    return {k: int(st[f"home_bonus_{k}"]) for k in ("steel", "tech") if int(st[f"home_bonus_{k}"]) > 0}


def _bonus_view(today, y):
    """조선소를 시작했고 관리자가 켜 두었을 때만. ready = 세 가지 모두 끝남."""
    st = game.settings()
    if not y or not y.get("started") or not st.get("home_bonus_on") or not _bonus_reward(st):
        return None
    d, yd = today.get("daily"), today.get("yard")
    ready = bool(d and d["done"] >= d["total"] and today.get("photo") and yd and yd["done"] >= yd["total"])
    return {"reward": _bonus_reward(st), "ready": ready, "claimed": bool(y.get("bonus_claimed")), "room": y.get("room")}


def claim_bonus(user, list_item):
    with game._lock(user["id"]):
        h = build(user, list_item)
        b = h["today"].get("bonus")
        if not b:
            raise HTTPException(400, {"code": "bonus_off"})
        if b["claimed"]:
            raise HTTPException(400, {"code": "already"})
        if not b["ready"]:
            raise HTTPException(400, {"code": "bonus_not_ready"})
        uid = user["id"]
        buildings = game._buildings(uid)
        got = game.clip_for(uid, b["reward"], game.balance(game.ledger(uid)), game.caps(buildings))
        game._add(uid, [{"key": bonus_key(), **got, "note": "home_bonus"}])   # 같은 열쇠는 두 번 안 써짐
    h["today"]["bonus"] = {**b, "claimed": True, "got": got, "dropped": game.take_dropped(uid)}
    return h
