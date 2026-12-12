"""문의하기: 오류 문의 · 개선·건의 · 자주 묻는 질문 (박사 승인 2026-12-12 "추천대로 진행해. 아이디어도 진행해").

- 모든 역할(교육생·교사·행정·관리자)이 쓴다. 관리자가 켜야 보이고 기본은 꺼짐(app_settings 'feedback').
- 관리: 시스템 관리자, 그리고 관리자가 권한(permissions.manage_feedback)을 준 행정 관리자.
- 목록은 같은 문제 수(votes)가 많은 순. 다 고친 글은 정한 날(예시 30일) 동안 '최근 고쳐졌어요'에 남는다.
- 글쓰기 전에 비슷한 글을 보여 준다(AI 가 여러 언어 글을 비교, Haiku 1번). 같으면 [나도 같은 문제] → 새 글 대신 수가 오른다.
- 자동으로 붙는 정보(info): 앱 버전·화면 버전·마지막으로 본 화면·휴대폰 기종·언어·(오류 안내에서 왔으면) 오류 문구.
- 스크린샷 최대 3장(예시), 긴 변 1280px 로 줄여 photos 버킷 feedback/ 아래. 원본은 남기지 않는다.
  다 고친(닫힌) 뒤 정한 날(예시 90일)이 지나면 스크린샷만 지운다(글은 남김).
- 다른 사람에게는 제목·내용·수·상태만. 쓴 사람 이름·스크린샷·자동 정보는 쓴 사람과 관리하는 사람만.
- 글은 쓴 언어 말고 나머지 7개 언어로 자동 번역(Haiku 1번). 관리자 답·고친 내용 댓글도 7개 언어로(Haiku 1번).
- 상태가 바뀌거나 답이 달리면 쓴 사람과 [나도 같은 문제]를 누른 사람에게 휴대폰 알림 + 홈 '확인할 일'.
- 고친 내용 자동 댓글: 모두에게 보내기(app-promote)가 끝나면 GitHub 자동 실행이 POST /feedback/fixed 를 부른다.
  커밋 글에 '문의 #12' 처럼 적힌 번호의 글이 수정 완료가 되고, 그 커밋 제목이 고친 내용 댓글로 달린다(8개 언어).
  FEEDBACK_HOOK_KEY 가 Render 와 GitHub 비밀값에 같게 있어야 한다. 없으면 꺼짐.
- 서버 오류 자동 모으기(server_errors), 매주 월요일 아침 관리하는 사람에게 요약 알림.
"""
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel

import accounts
import inbox
import push
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
HM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
LANGS = ("ko", "en", "vi", "th", "fil", "uz", "id", "es")
KINDS = ("bug", "idea", "question")
AREAS = ("analyze", "result", "theory", "weldy", "exam", "lesson", "game", "community", "attend", "safety",
         "notice", "login", "settings", "manage", "other")
STATUS = {
    "bug": ("new", "seen", "fixed", "answered"),
    "idea": ("new", "review", "planned", "done", "declined"),
    "question": ("new", "answered"),
}
CLOSED = ("fixed", "answered", "done", "declined")
COMMENT_KINDS = ("answer", "fixed", "setting")
MAX_PHOTO = 15 * 1024 * 1024
MAX_SIDE = 1280          # 예시 값: 스크린샷 긴 변
DEFAULT = {
    "on": False,               # 기본 꺼짐 (관리자가 켜면 바로 보임)
    "notify_admin": True,      # 새 문의가 오면 관리하는 사람에게 휴대폰 알림
    "daily_limit": 10,         # 예시 값: 한 사람 하루 글 수
    "max_photos": 3,           # 예시 값
    "photo_keep_days": 90,     # 예시 값: 다 고친 뒤 스크린샷 보관 날 수
    "done_show_days": 30,      # 예시 값: 다 고친 글을 목록 '최근 고쳐졌어요'에 남기는 날 수
    "translate": True,
    "similar_ai": True,        # 글쓰기 전 비슷한 글 찾기에 AI 쓰기 (끄면 낱말 비교만)
    "weekly": True,            # 매주 월요일 아침 요약 알림
    "weekly_time": "09:00",    # 예시 값
    "collect_errors": True,    # 서버 오류 자동 모으기
}
_cache = {"at": 0.0, "value": None}
SYNC = False   # 시험에서만 True (뒤에서 하지 않고 바로)


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _when(s):
    if not s:
        return None
    t = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _in(ids):
    return f"in.({','.join(ids)})"


def _later(fn):
    if SYNC:
        fn()
    else:
        threading.Thread(target=fn, daemon=True).start()


def _lang(v):
    return v if v in LANGS else "ko"


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("feedback", DEFAULT), time.monotonic()
    return dict(c["value"])


def is_on():
    try:
        return bool(settings().get("on"))
    except Exception:  # noqa: BLE001
        return False


def can_manage(user):
    if user["role"] == "admin":
        return True
    return user["role"] == "staff" and bool((user.get("permissions") or {}).get("manage_feedback"))


def _need_on(user):
    if not is_on() and user["role"] != "admin":
        _err(403, "feedback_off")


def _need_manage(user=Depends(accounts.current_user)):
    if not can_manage(user):
        _err(403, "forbidden")
    return user


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def managers():
    """관리하는 사람들 (관리자 + 권한 받은 행정)."""
    rows = store.select("users", {"status": "eq.active", "role": "in.(admin,staff)", "select": "id,role,permissions"})
    return [r["id"] for r in rows if r["role"] == "admin" or (r.get("permissions") or {}).get("manage_feedback")]


class FeedbackSettings(BaseModel):
    on: bool = False
    notify_admin: bool = True
    daily_limit: int = 10
    max_photos: int = 3
    photo_keep_days: int = 90
    done_show_days: int = 30
    translate: bool = True
    similar_ai: bool = True
    weekly: bool = True
    weekly_time: str = "09:00"
    collect_errors: bool = True


@router.get("/feedback/settings")
def get_settings(user=Depends(_need_admin)):
    return {**settings(), "hook_ready": bool(os.environ.get("FEEDBACK_HOOK_KEY"))}


@router.put("/feedback/settings")
def put_settings(body: FeedbackSettings, user=Depends(_need_admin)):
    if not HM_RE.match(body.weekly_time or ""):
        _err(400, "bad_time")
    value = body.model_dump()
    value["daily_limit"] = max(1, min(100, value["daily_limit"]))
    value["max_photos"] = max(0, min(5, value["max_photos"]))
    value["photo_keep_days"] = max(7, min(3650, value["photo_keep_days"]))
    value["done_show_days"] = max(1, min(365, value["done_show_days"]))
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.feedback", "select": "key"}):
        store.patch("app_settings", {"key": "eq.feedback"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "feedback", "value": value}, returning=False)
    _cache["value"] = None
    return {**value, "hook_ready": bool(os.environ.get("FEEDBACK_HOOK_KEY"))}


@router.get("/feedback/on")
def feedback_on(user=Depends(accounts.current_user)):
    """앱이 설정의 '문의하기' 줄과 오류 안내의 [이 오류 알리기] 단추를 보일지 정한다."""
    st = settings()
    return {"on": bool(st.get("on")), "manage": can_manage(user), "max_photos": st.get("max_photos", 3)}


# ---- 번역 ----

def _ask(system, text, max_tokens=3000):
    import daily
    import report
    return daily._ask(report.model_name(), system, text, max_tokens, timeout=90)


TR_SYSTEM = (
    "You translate short messages in a welding training app (bug reports, suggestions, questions and the admin's answers). "
    "Translate the TITLE and BODY into plain, easy words in each language listed. Keep numbers, version names (e.g. ver 1211-time2), "
    "app button names in quotes, and welding terms (e.g. 6G, SMAW) as they are. Keep line breaks. "
    "Reply only as JSON {{{keys}}} where each value is {{\"title\":\"\",\"body\":\"\"}}.")


def _translate(title, body, src):
    """글쓴 언어(src) → 나머지 7개 언어 {lang: {title, body}}. AI 가 안 되면 {}."""
    targets = [k for k in LANGS if k != src]
    keys = ",".join(f'"{k}":{{...}}' for k in targets)
    try:
        out = _ask(TR_SYSTEM.format(keys=keys), f"TITLE:\n{title or '-'}\n\nBODY:\n{body or '-'}", 4000)
    except Exception as e:  # noqa: BLE001
        print("[feedback] 번역 실패", str(e)[:150], flush=True)
        return {}
    tr = {}
    for k in targets:
        v = out.get(k) or {}
        if isinstance(v, dict) and (v.get("title") or v.get("body")):
            tr[k] = {"title": str(v.get("title") or "")[:200] if title else "",
                     "body": str(v.get("body") or "")[:3000] if body else ""}
    return tr


def _translate_into(table, rid, title, body, src, then=None):
    def work():
        tr = {}
        try:
            if settings().get("translate"):
                tr = _translate(title, body, src)
                if tr:
                    store.patch(table, {"id": f"eq.{rid}"}, {"tr": tr})
        except Exception as e:  # noqa: BLE001
            print("[feedback] 번역 저장 실패", str(e)[:150], flush=True)
        finally:
            if then:
                try:
                    then(tr)
                except Exception as e:  # noqa: BLE001
                    print("[feedback] 알림 실패", str(e)[:150], flush=True)
    _later(work)


def _title_in(p, lang):
    if p.get("lang") == lang:
        return p["title"]
    return ((p.get("tr") or {}).get(lang) or {}).get("title") or p["title"]


def _titles(p):
    return {k: _title_in(p, k) for k in LANGS}


# ---- 스크린샷 ----

def _photo_bytes(data):
    import cv2
    import media
    if len(data) > MAX_PHOTO:
        _err(413, "photo_too_large")
    img = media.decode(data)
    if img is None:
        _err(400, "image_read_failed")
    h, w = img.shape[:2]
    if max(h, w) > MAX_SIDE:
        s = MAX_SIDE / max(h, w)
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()


def _save_photos(files):
    out = []
    day = _now().astimezone(KST).date().isoformat()
    for f in files:
        data = _photo_bytes(f.file.read(MAX_PHOTO + 1))
        path = f"feedback/{day}/{uuid.uuid4().hex}.jpg"
        store.upload("photos", path, data)
        out.append(path)
    return out


def _remove_photos(paths):
    if paths:
        try:
            store.remove_files("photos", list(paths))
        except Exception:  # noqa: BLE001
            pass


# ---- 글 하나 / 목록 ----

def _post(pid):
    if not ID_RE.match(pid or ""):
        _err(404, "not_found")
    rows = store.select("feedback_posts", {"id": f"eq.{pid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _is_closed(p):
    return p.get("status") in CLOSED


def _my_votes(user, ids):
    ids = [i for i in ids if ID_RE.match(str(i))]
    if not ids:
        return set()
    out = set()
    for i in range(0, len(ids), 100):
        out |= {r["post_id"] for r in store.select("feedback_votes", {"user_id": f"eq.{user['id']}", "post_id": _in(ids[i:i + 100]),
                                                                        "select": "post_id"})}
    return out


def _brief(p, user, voted=(), comments=None):
    mine = p.get("created_by") == user["id"]
    return {"id": p["id"], "no": p.get("no"), "kind": p["kind"], "area": p.get("area") or "other", "title": p["title"],
            "body": (p.get("body") or "")[:200], "lang": p.get("lang") or "ko", "tr": p.get("tr") or {},
            "status": p["status"], "votes": int(p.get("votes") or 1), "closed": _is_closed(p),
            "fixed_in": p.get("fixed_in") or "", "closed_at": p.get("closed_at"), "created_at": p.get("created_at"),
            "mine": mine, "voted": p["id"] in voted, "photos": len(p.get("photos") or []),
            "comments": (comments or {}).get(p["id"], 0)}


def _comment_counts(ids):
    ids = [i for i in ids if ID_RE.match(str(i))]
    out = {}
    for i in range(0, len(ids), 100):
        for r in store.select("feedback_comments", {"post_id": _in(ids[i:i + 100]), "select": "post_id,kind"}):
            if r.get("kind") != "status":
                out[r["post_id"]] = out.get(r["post_id"], 0) + 1
    return out


def _sort_key(p):
    return (-int(p.get("votes") or 1), str(p.get("created_at") or ""))


@router.get("/feedback")
def list_posts(kind: str = "bug", all: int = 0, user=Depends(accounts.current_user)):
    """같은 문제 수가 많은 순. open = 아직 안 끝난 글, recent = 최근 끝난 글(정한 날 동안), mine = 내 글(끝난 것 포함).
    관리하는 사람이 all=1 이면 오래 전에 끝난 글까지."""
    _need_on(user)
    if kind not in KINDS:
        _err(400, "bad_kind")
    st = settings()
    rows = store.select("feedback_posts", {"kind": f"eq.{kind}", "merged_into": "is.null", "select": "*",
                                           "order": "votes.desc,created_at.desc", "limit": "500"})
    manage = can_manage(user)
    cut = _now() - timedelta(days=int(st.get("done_show_days") or 30))
    open_, recent, old = [], [], []
    for p in rows:
        if not _is_closed(p):
            open_.append(p)
        elif (_when(p.get("closed_at")) or _now()) >= cut:
            recent.append(p)
        elif manage and all:
            old.append(p)
    mine_rows = [p for p in rows if p.get("created_by") == user["id"]]
    ids = [p["id"] for p in rows]
    voted = _my_votes(user, ids)
    counts = _comment_counts(ids)
    open_.sort(key=_sort_key)
    recent.sort(key=lambda p: str(p.get("closed_at") or ""), reverse=True)
    return {"open": [_brief(p, user, voted, counts) for p in open_],
            "recent": [_brief(p, user, voted, counts) for p in recent + old],
            "mine": [_brief(p, user, voted, counts) for p in mine_rows],
            "manage": manage, "new": sum(1 for p in open_ if p["status"] == "new") if manage else 0}


def _names(ids):
    ids = sorted({i for i in ids if i and ID_RE.match(str(i))})
    if not ids:
        return {}
    return {u["id"]: u for u in store.select("users", {"id": _in(ids), "select": "id,name,role"})}


def _comments_of(pid):
    return store.select("feedback_comments", {"post_id": f"eq.{pid}", "select": "*", "order": "created_at.asc"})


@router.get("/feedback/{pid}")
def get_post(pid: str, user=Depends(accounts.current_user)):
    _need_on(user)
    p = _post(pid)
    manage = can_manage(user)
    if p.get("merged_into") and not manage:
        p = _post(p["merged_into"])
    mine = p.get("created_by") == user["id"]
    out = _brief(p, user, _my_votes(user, [p["id"]]))
    out["body"] = p.get("body") or ""
    comments = _comments_of(p["id"])
    names = _names([c.get("by_user") for c in comments] + [p.get("created_by")])
    out["comments"] = [{"id": c["id"], "kind": c["kind"], "body": c.get("body") or "", "tr": c.get("tr") or {},
                        "go": c.get("go") or "", "created_at": c.get("created_at"),
                        "by": (names.get(c.get("by_user")) or {}).get("name", "") if manage else ""} for c in comments]
    out["can_manage"] = manage
    out["can_delete"] = manage or (mine and p["status"] == "new")
    out["faq_id"] = p.get("faq_id")
    out["merged_into"] = p.get("merged_into")
    if p.get("merged_into"):
        tgt = store.select("feedback_posts", {"id": f"eq.{p['merged_into']}", "select": "id,no"})
        out["merged_no"] = tgt[0]["no"] if tgt else None
    if mine or manage:
        paths = list(p.get("photos") or [])
        urls = store.signed_urls("photos", paths) if paths else {}
        out["photo_urls"] = [urls.get(x) for x in paths if urls.get(x)]
        out["photos_gone"] = bool(p.get("photos_gone"))
        out["info"] = p.get("info") or {}
    if manage:
        a = names.get(p.get("created_by")) or {}
        out["author"] = {"name": a.get("name", ""), "role": a.get("role", "")}
        voters = store.select("feedback_votes", {"post_id": f"eq.{p['id']}", "select": "user_id"})
        out["voters"] = len(voters)
        merged = store.select("feedback_posts", {"merged_into": f"eq.{p['id']}", "select": "id,no,title"})
        out["merged"] = [{"id": m["id"], "no": m.get("no"), "title": m["title"]} for m in merged]
    return out


# ---- 쓰기 ----

def _clean_info(raw):
    try:
        v = json.loads(raw or "{}")
    except ValueError:
        v = {}
    if not isinstance(v, dict):
        v = {}
    out = {}
    for k in ("app_ver", "build", "screen", "device", "os", "lang", "err"):
        if v.get(k) is not None:
            out[k] = str(v[k])[:300 if k == "err" else 120]
    rec = v.get("recent")
    if isinstance(rec, list):
        out["recent"] = [str(x)[:120] for x in rec[:5]]
    return out


def _used_today(user):
    start = _now().astimezone(KST).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    return len(store.select("feedback_posts", {"created_by": f"eq.{user['id']}", "created_at": f"gte.{start.isoformat()}",
                                               "select": "id"}))


@router.post("/feedback")
def create_post(kind: str = Form("bug"), area: str = Form("other"), title: str = Form(""), body: str = Form(""),
                lang: str = Form("ko"), info: str = Form("{}"), photos: list[UploadFile] = File(default=[]),
                user=Depends(accounts.current_user)):
    _need_on(user)
    st = settings()
    if kind not in KINDS:
        _err(400, "bad_kind")
    title = (title or "").strip()[:120]
    body = (body or "").strip()[:3000]
    if not title and body:
        title = body.splitlines()[0][:60]
    if not title:
        _err(400, "title_required")
    if user["role"] != "admin" and _used_today(user) >= int(st.get("daily_limit") or 10):
        _err(429, "feedback_limit", limit=int(st.get("daily_limit") or 10))
    photos = [p for p in photos if p is not None and p.filename]
    mx = int(st.get("max_photos", 3))
    if len(photos) > mx:
        _err(400, "too_many_photos", max=mx)
    now = _now().isoformat()
    paths = _save_photos(photos)
    row = {"kind": kind, "area": area if area in AREAS else "other", "title": title, "body": body, "lang": _lang(lang),
           "tr": {}, "photos": paths, "info": _clean_info(info), "status": "new", "votes": 1,
           "created_by": user["id"], "created_at": now, "updated_at": now}
    try:
        p = store.insert_rows("feedback_posts", row)[0]
    except Exception:
        _remove_photos(paths)
        raise

    def then(tr):
        p2 = {**p, "tr": tr or {}}
        ids = [u for u in managers() if u != user["id"]]
        if not ids:
            return
        name = f"#{p.get('no') or ''} {_title_in(p2, 'ko')}".strip()
        inbox.add(ids, "feedback_new", p["id"], name, {"kind": kind, "no": p.get("no")})
        if settings().get("notify_admin"):
            push.send(ids, "feedback_new", {k: f"#{p.get('no') or ''} {_title_in(p2, k)}".strip() for k in LANGS}, {"id": p["id"]})
    _translate_into("feedback_posts", p["id"], title, body, row["lang"], then)
    return _brief(p, user)


@router.delete("/feedback/{pid}")
def delete_post(pid: str, user=Depends(accounts.current_user)):
    p = _post(pid)
    if not (can_manage(user) or (p.get("created_by") == user["id"] and p["status"] == "new")):
        _err(403, "forbidden")
    store.patch("feedback_posts", {"merged_into": f"eq.{pid}"}, {"merged_into": None})
    store.delete("feedback_comments", {"post_id": f"eq.{pid}"})
    store.delete("feedback_votes", {"post_id": f"eq.{pid}"})
    store.delete("feedback_posts", {"id": f"eq.{pid}"})
    _remove_photos(p.get("photos") or [])
    for k in ("feedback_new", "feedback_update"):
        try:
            store.delete("inbox_items", {"kind": f"eq.{k}", "ref_id": f"eq.{pid}"})
        except Exception:  # noqa: BLE001
            pass
    return {"ok": True}


def _recount(pid):
    n = len(store.select("feedback_votes", {"post_id": f"eq.{pid}", "select": "user_id"}))
    store.patch("feedback_posts", {"id": f"eq.{pid}"}, {"votes": n + 1})
    return n + 1


@router.post("/feedback/{pid}/vote")
def vote(pid: str, user=Depends(accounts.current_user)):
    """[나도 같은 문제]·[나도 원해요] 누르기/취소. 내 글에는 못 누른다."""
    _need_on(user)
    p = _post(pid)
    if p.get("merged_into"):
        p = _post(p["merged_into"])
    if p.get("created_by") == user["id"]:
        _err(400, "own_post")
    had = store.select("feedback_votes", {"post_id": f"eq.{p['id']}", "user_id": f"eq.{user['id']}", "select": "post_id"})
    if had:
        store.delete("feedback_votes", {"post_id": f"eq.{p['id']}", "user_id": f"eq.{user['id']}"})
    else:
        store.upsert("feedback_votes", [{"post_id": p["id"], "user_id": user["id"], "created_at": _now().isoformat()}],
                     "post_id,user_id", ignore=True)
    return {"voted": not had, "votes": _recount(p["id"])}


# ---- 비슷한 글 찾기 (글쓰기 전) ----

class SimilarBody(BaseModel):
    kind: str = "bug"
    title: str = ""
    body: str = ""
    lang: str = "ko"


WORD_RE = re.compile(r"[0-9A-Za-z가-힣ㄱ-ㅎ฀-๿]+")


def _words(s):
    return {w.lower() for w in WORD_RE.findall(s or "") if len(w) >= 2}


def _all_text(p):
    parts = [p.get("title") or "", p.get("body") or ""]
    for v in (p.get("tr") or {}).values():
        if isinstance(v, dict):
            parts += [v.get("title") or "", v.get("body") or ""]
    return " ".join(parts)


SIMILAR_SYSTEM = (
    "You help a welding training app avoid duplicate posts. The user is about to post a NEW {what}. "
    "Below is a numbered LIST of existing posts (any language). Pick the posts that describe the SAME problem or request "
    "(not just the same screen). Pick at most 5, best first. If none is the same, pick none. "
    "Reply only as JSON {{\"same\":[numbers]}}.")


def _ai_same(kind, text, cands):
    """후보 중 같은 것 (AI). 실패하면 None."""
    lines = []
    for i, c in enumerate(cands, 1):
        t = c.get("_q") or _title_in(c, "ko")
        b = (c.get("_a") or ((c.get("tr") or {}).get("ko") or {}).get("body") or c.get("body") or "")[:120]
        lines.append(f"{i}. {t} — {b}")
    what = {"bug": "bug report", "idea": "suggestion", "question": "question about how to use the app"}[kind]
    try:
        out = _ask(SIMILAR_SYSTEM.format(what=what), f"NEW:\n{text[:800]}\n\nLIST:\n" + "\n".join(lines), 200)
    except Exception as e:  # noqa: BLE001
        print("[feedback] 비슷한 글 찾기 실패", str(e)[:150], flush=True)
        return None
    picks = []
    for n in out.get("same") or []:
        try:
            n = int(n)
        except (TypeError, ValueError):
            continue
        if 1 <= n <= len(cands) and cands[n - 1] not in picks:
            picks.append(cands[n - 1])
    return picks[:5]


def _word_same(text, cands):
    w = _words(text)
    if not w:
        return []
    scored = []
    for c in cands:
        cw = _words(c.get("_q", "") + " " + c.get("_a", "") if c.get("_q") else _all_text(c))
        hit = len(w & cw)
        if hit >= 2 or (hit and len(w) <= 2):
            scored.append((hit, c))
    scored.sort(key=lambda x: -x[0])
    return [c for _, c in scored[:5]]


@router.post("/feedback/similar")
def similar(body: SimilarBody, user=Depends(accounts.current_user)):
    """글쓰기 전에: 같은 문제로 보이는 글(posts)과 자주 묻는 질문(faqs)."""
    _need_on(user)
    if body.kind not in KINDS:
        _err(400, "bad_kind")
    text = f"{body.title}\n{body.body}".strip()
    if len(text) < 2:
        return {"posts": [], "faqs": []}
    st = settings()
    cut = _now() - timedelta(days=int(st.get("done_show_days") or 30) * 3)
    posts = [p for p in store.select("feedback_posts", {"kind": f"eq.{body.kind}", "merged_into": "is.null", "select": "*",
                                                         "order": "votes.desc,created_at.desc", "limit": "80"})
             if not _is_closed(p) or (_when(p.get("closed_at")) or _now()) >= cut]
    faqs = []
    if body.kind == "question":
        for f in store.select("faqs", {"hidden": "is.false", "select": "*", "order": "asked.desc", "limit": "60"}):
            faqs.append({**f, "_q": f["question"], "_a": f.get("answer") or "", "_faq": True})
    cands = faqs + posts
    if not cands:
        return {"posts": [], "faqs": []}
    picked = None
    if st.get("similar_ai", True):
        picked = _ai_same(body.kind, text, cands)
    if picked is None:
        picked = _word_same(text, cands)
    voted = _my_votes(user, [p["id"] for p in picked if not p.get("_faq")])
    return {"posts": [_brief(p, user, voted) for p in picked if not p.get("_faq")],
            "faqs": [_faq_out(f, user, set()) for f in picked if f.get("_faq")]}


# ---- 웰디에게 먼저 묻기 (자주 묻는 질문 탭의 질문하기 전) ----

class WeldyBody(BaseModel):
    text: str
    lang: str = "ko"


@router.post("/feedback/weldy")
def ask_weldy(body: WeldyBody, user=Depends(accounts.current_user)):
    """앱 사용법 질문을 웰디(앱 화면 지도)에게 먼저. 교육생은 웰디 하루 질문 수에 들어간다."""
    _need_on(user)
    text = (body.text or "").strip()[:500]
    if not text:
        _err(400, "tutor_empty")
    import tutor
    base = {"id": None, "reply": "", "key": None, "params": {}, "pages": [], "outside": False, "open": None,
            "quiz": None, "book_id": None, "left": None, "cached": False, "made": False, "go": None, "book_title": ""}
    last = None
    for ev in tutor.run_app(text, _lang(body.lang), [], user, base):
        if ev.get("t") == "done":
            last = ev
    last = dict(last or base)
    last.pop("t", None)
    return last


# ---- 관리: 상태 바꾸기·답·합치기 ----

def _followers(p):
    """쓴 사람 + [나도 같은 문제]를 누른 사람 (합쳐진 글을 쓴 사람은 합칠 때 표로 옮겨 둠)."""
    ids = {p.get("created_by")}
    ids |= {r["user_id"] for r in store.select("feedback_votes", {"post_id": f"eq.{p['id']}", "select": "user_id"})}
    return sorted(i for i in ids if i)


def _notify(p, kind, skip=None):
    """kind: feedback_fixed(고쳐졌어요) · feedback_answer(답이 달렸어요) · feedback_status(상태가 바뀜)."""
    ids = [u for u in _followers(p) if u != skip]
    if not ids:
        return
    try:
        inbox.add(ids, "feedback_update", p["id"], _title_in(p, "ko"),
                  {"status": p["status"], "no": p.get("no"), "tr": {k: _title_in(p, k) for k in LANGS}})
    except Exception as e:  # noqa: BLE001
        print("[feedback] 확인할 일 실패", str(e)[:150], flush=True)
    push.send(ids, kind, _titles(p), {"id": p["id"]})


def _add_comment(p, kind, text, user_id, go=""):
    """댓글을 남기고(번역은 뒤에서) 그 줄을 돌려준다."""
    text = (text or "").strip()[:2000]
    row = store.insert_rows("feedback_comments", {"post_id": p["id"], "kind": kind, "body": text, "tr": {}, "go": go[:120],
                                                  "by_user": user_id, "created_at": _now().isoformat()})[0]
    if text and kind not in ("status", "merged"):
        _translate_into("feedback_comments", row["id"], "", text, "ko")
    return row


class StatusBody(BaseModel):
    status: str
    comment: str = ""
    comment_kind: str = "answer"     # answer · fixed · setting
    go: str = ""                     # 설정 문제였어요: 그 설정 화면 주소 (/settings/guide 등)
    fixed_in: str = ""               # 고쳐진 화면 버전
    notify: bool = True


GO_RE = re.compile(r"^/[a-z0-9/_\-\[\]]{1,80}$")


def set_status(p, status, comment="", comment_kind="answer", go="", fixed_in="", by=None, notify=True):
    if status not in STATUS[p["kind"]]:
        _err(400, "bad_status")
    if comment_kind not in COMMENT_KINDS:
        _err(400, "bad_comment_kind")
    if go and not GO_RE.match(go):
        _err(400, "bad_go")
    fields = {"status": status, "updated_at": _now().isoformat()}
    if status in CLOSED and not _is_closed(p):
        fields["closed_at"] = _now().isoformat()
    elif status not in CLOSED:
        fields["closed_at"] = None
    if fixed_in:
        fields["fixed_in"] = fixed_in.strip()[:40]
    changed = status != p["status"]
    p = store.patch("feedback_posts", {"id": f"eq.{p['id']}"}, fields)[0]
    if comment.strip():
        _add_comment(p, comment_kind, comment, by, go if comment_kind == "setting" else "")
    elif changed:
        _add_comment(p, "status", status, by)   # 글 대신 바뀐 상태 이름 (앱이 그 사람 언어로 보여 줌)
    if notify and (changed or comment.strip()):
        kind = "feedback_fixed" if status in ("fixed", "done") and changed else "feedback_answer" if comment.strip() else "feedback_status"
        _notify(p, kind, skip=by)
    return p


@router.put("/feedback/{pid}/status")
def change_status(pid: str, body: StatusBody, user=Depends(_need_manage)):
    p = _post(pid)
    if p.get("merged_into"):
        _err(400, "merged")
    p = set_status(p, body.status, body.comment, body.comment_kind, body.go, body.fixed_in, user["id"], body.notify)
    return get_post(p["id"], user)


class MergeBody(BaseModel):
    into_no: int


@router.post("/feedback/{pid}/merge")
def merge(pid: str, body: MergeBody, user=Depends(_need_manage)):
    """이 글을 다른 글(번호)로 합친다: 이 글을 쓴 사람과 누른 사람이 그 글의 [나도 같은 문제]로 옮겨 간다."""
    p = _post(pid)
    rows = store.select("feedback_posts", {"no": f"eq.{body.into_no}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    t = rows[0]
    if t["id"] == p["id"] or t.get("merged_into"):
        _err(400, "bad_merge")
    if t["kind"] != p["kind"]:
        _err(400, "kind_differs")
    moved = {r["user_id"] for r in store.select("feedback_votes", {"post_id": f"eq.{p['id']}", "select": "user_id"})}
    if p.get("created_by"):
        moved.add(p["created_by"])
    moved.discard(t.get("created_by"))
    now = _now().isoformat()
    if moved:
        store.upsert("feedback_votes", [{"post_id": t["id"], "user_id": u, "created_at": now} for u in sorted(moved)],
                     "post_id,user_id", ignore=True)
    store.delete("feedback_votes", {"post_id": f"eq.{p['id']}"})
    # 이 글에 합쳐져 있던 글도 함께 옮긴다
    store.patch("feedback_posts", {"merged_into": f"eq.{p['id']}"}, {"merged_into": t["id"]})
    store.patch("feedback_posts", {"id": f"eq.{p['id']}"}, {"merged_into": t["id"], "updated_at": now})
    if p.get("photos") and not t.get("photos_gone"):
        store.patch("feedback_posts", {"id": f"eq.{t['id']}"}, {"photos": list(t.get("photos") or []) + list(p["photos"]),
                                                                 "updated_at": now})
        store.patch("feedback_posts", {"id": f"eq.{p['id']}"}, {"photos": []})
    _add_comment(p, "merged", str(t.get("no") or ""), user["id"])   # 합친 글 번호
    n = _recount(t["id"])
    return {"ok": True, "into": t["id"], "votes": n}


class FixedCommit(BaseModel):
    sha: str
    text: str = ""          # 커밋 제목 + 본문 (git log %B)


class FixedHook(BaseModel):
    nos: list[int] = []                 # 직접 번호를 줄 때 (note 하나로)
    note: str = ""
    build: str = ""                     # 화면 버전 (src/game/build.ts GAME_BUILD)
    commits: list[FixedCommit] = []     # 모두에게 보내기 할 때 그 코드의 최근 커밋들


TAG_RE = re.compile(r"문의\s*((?:#\d{1,9}[\s,·와과및]*)+)")
NUM_RE = re.compile(r"#(\d{1,9})")
PR_SUFFIX_RE = re.compile(r"\s*\(#\d+\)\s*$")
DEFAULT_NOTE = "앱을 고쳤어요. 설정 › 업데이트 확인을 눌러 최신으로 바꿔 주세요."


def commit_fixes(text):
    """커밋 글에서 '문의 #12' · '문의 #3, #5' 를 찾아 {번호: 고친 내용} 으로. 고친 내용 = 그 줄에서 표시를 뺀 글."""
    out = {}
    lines = [ln.strip() for ln in (text or "").splitlines()]
    title = PR_SUFFIX_RE.sub("", lines[0]) if lines else ""
    for ln in lines:
        for m in TAG_RE.finditer(ln):
            note = PR_SUFFIX_RE.sub("", TAG_RE.sub("", ln.lstrip("*-• "))).strip(" :·,-()[]")
            if len(note) < 4:
                note = TAG_RE.sub("", title).strip(" :·,-()[]")
            for n in NUM_RE.findall(m.group(1)):
                out.setdefault(int(n), note[:300])
    return out


@router.post("/feedback/fixed")
def fixed_hook(body: FixedHook, x_feedback_key: str | None = Header(default=None)):
    """GitHub 자동 실행(모두에게 보내기)이 부른다: 고친 문의 번호들을 수정 완료로 + 고친 내용 댓글(8개 언어) + 알림.
    FEEDBACK_HOOK_KEY 가 서버와 GitHub 양쪽에 같아야 한다. 이미 수정 완료면 건너뛴다.
    commits 로 오면 커밋 글의 '문의 #번호' 를 찾는다. 한 번 처리한 커밋은 기억해 두고(feedback_hook_done) 다시 안 본다
    → 롤백 지점으로 되돌릴 때나 같은 코드를 또 보낼 때 이미 고친 글에 댓글이 또 달리지 않는다."""
    key = os.environ.get("FEEDBACK_HOOK_KEY") or ""
    if not key or not x_feedback_key or not _same(key, x_feedback_key):
        _err(401, "bad_key")
    notes = {int(n): (body.note or "").strip() for n in body.nos if 0 < int(n) < 10**9}
    seen = list(accounts._setting("feedback_hook_done", {}).get("shas") or [])
    new_shas = []
    for c in reversed(body.commits[:200]):          # 오래된 것부터: 같은 글을 여러 커밋이 고쳤으면 마지막 커밋 글이 남음
        sha = (c.sha or "").strip()[:40]
        if not sha or sha in seen or sha in new_shas:
            continue
        new_shas.append(sha)
        for no, note in commit_fixes(c.text).items():
            notes[no] = note
    done, skipped = [], []
    for no in sorted(notes)[:30]:
        rows = store.select("feedback_posts", {"no": f"eq.{no}", "select": "*"})
        if not rows:
            skipped.append(no)
            continue
        p = rows[0]
        if p.get("merged_into"):
            p = _post(p["merged_into"])
        target = "done" if p["kind"] == "idea" else "fixed" if p["kind"] == "bug" else "answered"
        if p["status"] == target:
            skipped.append(no)
            continue
        set_status(p, target, notes[no] or DEFAULT_NOTE, "fixed", "", body.build, None, True)
        done.append(no)
    if new_shas:
        _save_setting("feedback_hook_done", {"shas": (seen + new_shas)[-500:]})
    return {"done": done, "skipped": skipped, "commits": len(new_shas)}


def _save_setting(key, value):
    if store.select("app_settings", {"key": f"eq.{key}", "select": "key"}):
        store.patch("app_settings", {"key": f"eq.{key}"}, {"value": value})
    else:
        store.insert_rows("app_settings", {"key": key, "value": value}, returning=False)


def _same(a, b):
    import hmac
    return hmac.compare_digest(str(a), str(b))


# ---- 자주 묻는 질문 ----

def _faq_out(f, user, marks):
    return {"id": f["id"], "question": f["question"], "answer": f.get("answer") or "", "tr": f.get("tr") or {},
            "go": f.get("go") or "", "asked": int(f.get("asked") or 0), "helpful": int(f.get("helpful") or 0),
            "hidden": bool(f.get("hidden")), "same": (f["id"], "same") in marks,
            "was_helpful": (f["id"], "helpful") in marks}


def _faq(fid):
    if not ID_RE.match(fid or ""):
        _err(404, "not_found")
    rows = store.select("faqs", {"id": f"eq.{fid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _faq_recount(fid):
    marks = store.select("faq_marks", {"faq_id": f"eq.{fid}", "select": "kind"})
    linked = store.select("feedback_posts", {"faq_id": f"eq.{fid}", "select": "id,votes"})
    asked = sum(int(p.get("votes") or 1) for p in linked) + sum(1 for m in marks if m["kind"] == "same")
    helpful = sum(1 for m in marks if m["kind"] == "helpful")
    store.patch("faqs", {"id": f"eq.{fid}"}, {"asked": asked, "helpful": helpful})
    return asked, helpful


@router.get("/faqs")
def list_faqs(user=Depends(accounts.current_user)):
    """자주 묻는 질문(많이 물어본 순) + 내 질문(아직 FAQ 가 안 된 것). 관리하는 사람은 답을 기다리는 질문 전부."""
    _need_on(user)
    manage = can_manage(user)
    q = {"select": "*", "order": "asked.desc,created_at.asc", "limit": "300"}
    if not manage:
        q["hidden"] = "is.false"
    faqs = store.select("faqs", q)
    marks = {(m["faq_id"], m["kind"]) for m in store.select("faq_marks", {"user_id": f"eq.{user['id']}", "select": "faq_id,kind"})}
    qp = {"kind": "eq.question", "merged_into": "is.null", "select": "*", "order": "created_at.desc", "limit": "200"}
    if not manage:
        qp["created_by"] = f"eq.{user['id']}"
    questions = [p for p in store.select("feedback_posts", qp) if not p.get("faq_id")]
    if manage:
        questions = [p for p in questions if not _is_closed(p)]
    return {"items": [_faq_out(f, user, marks) for f in faqs],
            "questions": [_brief(p, user, set(), _comment_counts([p["id"] for p in questions])) for p in questions],
            "manage": manage}


@router.post("/faqs/{fid}/mark")
def mark_faq(fid: str, kind: str = "same", user=Depends(accounts.current_user)):
    """[나도 궁금했어요](same) · [도움이 됐어요](helpful) 누르기/취소."""
    _need_on(user)
    if kind not in ("same", "helpful"):
        _err(400, "bad_kind")
    f = _faq(fid)
    had = store.select("faq_marks", {"faq_id": f"eq.{fid}", "user_id": f"eq.{user['id']}", "kind": f"eq.{kind}", "select": "kind"})
    if had:
        store.delete("faq_marks", {"faq_id": f"eq.{fid}", "user_id": f"eq.{user['id']}", "kind": f"eq.{kind}"})
    else:
        store.upsert("faq_marks", [{"faq_id": f["id"], "user_id": user["id"], "kind": kind, "created_at": _now().isoformat()}],
                     "faq_id,user_id,kind", ignore=True)
    asked, helpful = _faq_recount(fid)
    return {"on": not had, "asked": asked, "helpful": helpful}


class FaqBody(BaseModel):
    question: str
    answer: str = ""
    go: str = ""
    hidden: bool = False


def _clean_faq(body):
    q = (body.question or "").strip()[:300]
    if not q:
        _err(400, "title_required")
    if body.go and not GO_RE.match(body.go):
        _err(400, "bad_go")
    return {"question": q, "answer": (body.answer or "").strip()[:3000], "go": body.go or "", "hidden": bool(body.hidden)}


@router.post("/faqs")
def create_faq(body: FaqBody, user=Depends(_need_manage)):
    row = _clean_faq(body)
    now = _now().isoformat()
    f = store.insert_rows("faqs", {**row, "tr": {}, "asked": 0, "helpful": 0, "created_by": user["id"],
                                   "created_at": now, "updated_at": now})[0]
    _translate_into("faqs", f["id"], f["question"], f["answer"], "ko", None)
    return _faq_out(f, user, set())


@router.put("/faqs/{fid}")
def update_faq(fid: str, body: FaqBody, user=Depends(_need_manage)):
    f = _faq(fid)
    row = _clean_faq(body)
    changed = row["question"] != f["question"] or row["answer"] != (f.get("answer") or "")
    if changed:
        row["tr"] = {}
    row["updated_at"] = _now().isoformat()
    f = store.patch("faqs", {"id": f"eq.{fid}"}, row)[0]
    if changed:
        _translate_into("faqs", fid, f["question"], f["answer"], "ko", None)
    return _faq_out(f, user, set())


@router.delete("/faqs/{fid}")
def delete_faq(fid: str, user=Depends(_need_manage)):
    _faq(fid)
    store.patch("feedback_posts", {"faq_id": f"eq.{fid}"}, {"faq_id": None})
    store.delete("faq_marks", {"faq_id": f"eq.{fid}"})
    store.delete("faqs", {"id": f"eq.{fid}"})
    return {"ok": True}


class ToFaqBody(BaseModel):
    faq_id: str = ""        # 있으면 이미 있는 FAQ 에 묶기, 없으면 새로 만들기
    question: str = ""
    answer: str = ""
    go: str = ""


@router.post("/feedback/{pid}/faq")
def to_faq(pid: str, body: ToFaqBody, user=Depends(_need_manage)):
    """질문(또는 아무 글)을 자주 묻는 질문으로: 새로 만들거나 이미 있는 것에 묶는다. 그 글은 답변 완료 + 알림."""
    p = _post(pid)
    if body.faq_id:
        f = _faq(body.faq_id)
    else:
        f = create_faq(FaqBody(question=body.question or _title_in(p, "ko"), answer=body.answer, go=body.go), user)
        store.patch("faqs", {"id": f"eq.{f['id']}"}, {"source_post": p["id"]})
    store.patch("feedback_posts", {"id": f"eq.{p['id']}"}, {"faq_id": f["id"]})
    _faq_recount(f["id"])
    fr = _faq(f["id"])
    if p["kind"] == "question":
        set_status(p, "answered", fr.get("answer") or fr["question"], "answer", fr.get("go") or "", "", user["id"], True)
    return {"ok": True, "faq_id": f["id"]}


# ---- 서버 오류 자동 모으기 ----

_err_buf: dict = {}
_err_lock = threading.Lock()
_err_flush = {"running": False}
ID_PART = re.compile(r"/([0-9a-fA-F-]{36}|\d+)(?=/|$)")


def _norm_path(path):
    return ID_PART.sub("/{id}", path or "")[:120]


def record_error(path, code, message=""):
    """서버 오류(5xx) 한 번. 메모리에 모았다가 20초 뒤 한꺼번에 표에 더한다 (실패해도 조용히)."""
    if not is_on() or not settings().get("collect_errors", True):
        return
    day = _now().astimezone(KST).date().isoformat()
    key = (day, _norm_path(path), str(code)[:80])
    with _err_lock:
        n, _ = _err_buf.get(key, (0, ""))
        _err_buf[key] = (n + 1, str(message or "")[:300])
        if _err_flush["running"]:
            return
        _err_flush["running"] = True

    def work():
        if not SYNC:
            time.sleep(20)
        flush_errors()
    _later(work)


def flush_errors():
    with _err_lock:
        items = list(_err_buf.items())
        _err_buf.clear()
        _err_flush["running"] = False
    now = _now().isoformat()
    for (day, path, code), (n, msg) in items:
        try:
            rows = store.select("server_errors", {"day": f"eq.{day}", "path": f"eq.{path}", "code": f"eq.{code}", "select": "id,count"})
            if rows:
                store.patch("server_errors", {"id": f"eq.{rows[0]['id']}"},
                            {"count": int(rows[0].get("count") or 0) + n, "last_at": now, "message": msg})
            else:
                store.insert_rows("server_errors", {"day": day, "path": path, "code": code, "message": msg, "count": n,
                                                    "first_at": now, "last_at": now}, returning=False)
        except Exception as e:  # noqa: BLE001
            print("[feedback] 서버 오류 기록 실패", str(e)[:150], flush=True)


async def error_guard(request, call_next):
    """모든 요청: 500 대 응답이나 처리 못 한 오류를 server_errors 에 센다."""
    try:
        resp = await call_next(request)
    except Exception as e:
        try:
            record_error(request.url.path, type(e).__name__, str(e))
        except Exception:  # noqa: BLE001
            pass
        raise
    if resp.status_code >= 500:
        try:
            record_error(request.url.path, f"http {resp.status_code}")
        except Exception:  # noqa: BLE001
            pass
    return resp


@router.get("/feedback-errors")
def list_errors(days: int = 7, user=Depends(_need_manage)):
    """최근 며칠 서버 오류: 주소·원인마다 모두 몇 번 (많은 순)."""
    days = max(1, min(90, days))
    since = (_now().astimezone(KST).date() - timedelta(days=days - 1)).isoformat()
    try:
        rows = store.select("server_errors", {"day": f"gte.{since}", "select": "*", "limit": "2000"})
    except Exception:  # noqa: BLE001
        return {"items": [], "days": days}
    agg = {}
    for r in rows:
        k = (r["path"], r["code"])
        a = agg.setdefault(k, {"path": r["path"], "code": r["code"], "count": 0, "last_at": "", "message": ""})
        a["count"] += int(r.get("count") or 0)
        if str(r.get("last_at") or "") >= a["last_at"]:
            a["last_at"], a["message"] = str(r.get("last_at") or ""), r.get("message") or ""
    items = sorted(agg.values(), key=lambda a: (-a["count"], a["path"]))[:100]
    return {"items": items, "days": days}


# ---- 매일·매주 할 일 (/health 가 두드릴 때) ----

_tick_lock = threading.Lock()
_last = {"tick": -1e9, "purge_day": ""}


def week_summary(now=None):
    """지난 7일 새 문의 수와 같은 문제가 가장 많은 열린 오류 3개 → 언어별 글."""
    now = now or _now()
    since = (now - timedelta(days=7)).isoformat()
    new = store.select("feedback_posts", {"created_at": f"gte.{since}", "merged_into": "is.null", "select": "kind"})
    n = {k: sum(1 for r in new if r["kind"] == k) for k in KINDS}
    top = [p for p in store.select("feedback_posts", {"kind": "eq.bug", "merged_into": "is.null", "select": "*",
                                                      "order": "votes.desc,created_at.desc", "limit": "50"})
           if not _is_closed(p)][:3]
    tops = {k: ", ".join(f"#{p.get('no')} {_title_in(p, k)} ({int(p.get('votes') or 1)})" for p in top) for k in LANGS}
    en = (f"Last 7 days: {n['bug']} bugs · {n['idea']} ideas · {n['question']} questions." + (f" Top: {tops['en']}" if top else ""))
    text = {k: en for k in LANGS}
    text.update({
        "ko": f"지난 7일 새 문의: 오류 {n['bug']} · 건의 {n['idea']} · 질문 {n['question']}." + (f" 많은 문제: {tops['ko']}" if top else ""),
    })
    return text, sum(n.values())


def maybe_tick(now=None):
    """/health 에서 부른다 (10분마다). 매주 요약 알림, 하루 한 번 다 고친 글의 오래된 스크린샷 지우기."""
    if not is_on():
        return
    if time.monotonic() - _last["tick"] < 240 and now is None:
        return
    if not _tick_lock.acquire(blocking=False):
        return
    _last["tick"] = time.monotonic()
    now = now or _now()

    def work():
        try:
            _weekly(now)
            _purge(now)
        except Exception as e:  # noqa: BLE001
            print("[feedback] 할 일 실패", str(e)[:150], flush=True)
        finally:
            _tick_lock.release()
    _later(work)


def _weekly(now):
    st = settings()
    k = now.astimezone(KST)
    if not st.get("weekly") or k.weekday() != 0 or k.strftime("%H:%M") < st.get("weekly_time", "09:00"):
        return
    week = f"{k.isocalendar()[0]}-W{k.isocalendar()[1]:02d}"
    if accounts._setting("feedback_week_sent", {}).get("week") == week:
        return
    value = {"week": week}
    if store.select("app_settings", {"key": "eq.feedback_week_sent", "select": "key"}):
        store.patch("app_settings", {"key": "eq.feedback_week_sent"}, {"value": value})
    else:
        store.insert_rows("app_settings", {"key": "feedback_week_sent", "value": value}, returning=False)
    text, total = week_summary(now)
    ids = managers()
    if ids:
        push.send(ids, "feedback_week", text, {})


def _purge(now):
    st = settings()
    day = now.astimezone(KST).date().isoformat()
    if _last["purge_day"] == day:
        return
    _last["purge_day"] = day
    cut = (now - timedelta(days=int(st.get("photo_keep_days") or 90))).isoformat()
    rows = store.select("feedback_posts", {"photos_gone": "is.false", "closed_at": f"lt.{cut}", "select": "id,photos,status"})
    for r in rows:
        if r.get("photos") and r.get("status") in CLOSED:
            _remove_photos(r["photos"])
            store.patch("feedback_posts", {"id": f"eq.{r['id']}"}, {"photos": [], "photos_gone": True})
