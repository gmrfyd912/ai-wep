"""개인정보처리방침·이용 동의 (새 기능 2번, 2026-12-06).
- 동의: 가입 때 또는 다음 접속 때 한 번. 판(CONSENT_VERSION)이 바뀌면 다시 묻는다. 기록은 consent_log.
- AI 학습: 동의한 사람(ai_training = true)의 사진만 학습용 ZIP 에 넣는다. 설정에서 언제든 끄고 켤 수 있다.
- 내 정보 내려받기: 내 계정·기록을 JSON 파일 하나로 (사진은 7일 동안 열리는 주소).
- 수료 1년 뒤 자동 삭제: 수료 상태(graduated)로 1년 동안 접속하지 않으면 계정과 기록을 지운다.
  7일 전에 본인(알림)과 관리자(확인할 일)에게 알린다. 관리자가 다시 열면(활동 중) 지우지 않는다.
  keep-awake 가 서버를 두드릴 때(/health) 하루에 한 번만 확인한다.
SQL: server/supabase/step43-privacy.sql
"""
import json
import threading
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import store
from admin_settings import need_admin

router = APIRouter()
KST = timezone(timedelta(hours=9))
PURGE_DAYS = 365      # 수료 상태로 이만큼 접속하지 않으면 지움 (박사 결정 2026-12-06: 1년)
WARN_DAYS = 7         # 지우기 이만큼 전에 알림
PHOTO_LINK_DAYS = 7   # 내려받기 파일 속 사진 주소가 열려 있는 기간
EXPORT_CAP = 5000     # 표 하나에서 받을 최대 줄 수
# 내 정보 내려받기에 넣는 표 (user_id 칸이 있는 표)
EXPORT_TABLES = ("submissions", "comments", "reactions", "daily_answers", "tutor_messages", "question_reports",
                 "exam_results", "assessment_scores", "final_reports", "live_ox_answers", "lesson_marks",
                 "lesson_quiz_answers", "textbook_progress", "game_bases", "consent_log", "attendance_marks", "portfolios", "safety_ppe", "safety_reports", "notice_reads")
HIDE = {"password_hash", "login_key", "token_hash", "device_id", "push_token"}


def _now():
    return datetime.now(timezone.utc)


# ---- 동의 ----

class ConsentBody(BaseModel):
    version: str
    age14: bool = False
    terms: bool = False
    privacy: bool = False
    ai_training: bool = False
    lang: str | None = None


@router.post("/me/consent")
def give_consent(body: ConsentBody, user=Depends(accounts.current_user)):
    user.update(accounts.save_consent(user, body.model_dump()))
    return accounts.public_user(user)


class AiBody(BaseModel):
    on: bool


@router.put("/me/ai-training")
def set_ai_training(body: AiBody, user=Depends(accounts.current_user)):
    """설정에서 AI 학습 사용 켜기/끄기 (선택 동의 철회·다시 동의)."""
    store.patch("users", {"id": f"eq.{user['id']}"}, {"ai_training": body.on})
    store.insert_rows("consent_log", {"user_id": user["id"], "version": user.get("consent_version") or accounts.CONSENT_VERSION,
                                      "items": {"ai_training": body.on}}, returning=False)
    user["ai_training"] = body.on
    return accounts.public_user(user)


@router.get("/me/consent")
def my_consent(user=Depends(accounts.current_user)):
    rows = store.select("consent_log", {"user_id": f"eq.{user['id']}", "select": "version,items,lang,created_at",
                                        "order": "created_at.desc", "limit": "50"})
    return {"version": user.get("consent_version"), "consented_at": user.get("consented_at"),
            "required": accounts.CONSENT_VERSION, "ai_training": user.get("ai_training"), "history": rows}


def training_user_ids():
    """AI 학습에 동의한 사람들. step43 전이면 None (= 거르지 않음, 예전처럼)."""
    try:
        rows = store.select_all("users", {"ai_training": "is.true", "select": "id", "order": "id.asc"})
    except Exception as e:  # noqa: BLE001
        print("[privacy] 학습 동의 목록 실패 (step43 전?)", str(e)[:120], flush=True)
        return None
    return {r["id"] for r in rows}


# ---- 내 정보 내려받기 ----

def _clean(row):
    return {k: v for k, v in row.items() if k not in HIDE}


def export_data(user):
    me = _clean({k: v for k, v in user.items() if not k.startswith("_")})
    out = {"app": "AI W.E.P", "exported_at": _now().astimezone(KST).isoformat(),
           "note": "사진 주소(photo_link)는 %d일 동안 열려요. / Photo links work for %d days." % (PHOTO_LINK_DAYS, PHOTO_LINK_DAYS),
           "account": me, "courses": accounts._courses_of(user["id"]), "tables": {}, "skipped": []}
    for t in EXPORT_TABLES:
        try:
            rows = store.select(t, {"user_id": f"eq.{user['id']}", "select": "*", "order": "created_at.asc",
                                    "limit": str(EXPORT_CAP)})
        except Exception:  # noqa: BLE001 - created_at 이 없는 표는 순서 없이 다시
            try:
                rows = store.select(t, {"user_id": f"eq.{user['id']}", "select": "*", "limit": str(EXPORT_CAP)})
            except Exception as e:  # noqa: BLE001
                print("[privacy] 내려받기 표 건너뜀", t, str(e)[:100], flush=True)
                out["skipped"].append(t)
                continue
        out["tables"][t] = [_clean(r) for r in rows]
    paths = [r.get("photo_path") for r in out["tables"].get("submissions", []) if r.get("photo_path")]
    if user.get("avatar_path"):
        paths.append(user["avatar_path"])
    links = {}
    if paths:
        try:
            links = store.signed_urls("photos", paths, expires=PHOTO_LINK_DAYS * 86400)
        except Exception as e:  # noqa: BLE001
            print("[privacy] 사진 주소 실패", str(e)[:100], flush=True)
    for r in out["tables"].get("submissions", []):
        r["photo_link"] = links.get(r.get("photo_path"))
    me["avatar_link"] = links.get(user.get("avatar_path")) if user.get("avatar_path") else None
    return out


@router.get("/me/export")
def my_export(user=Depends(accounts.current_user)):
    return _export_response(user)


@router.post("/me/export-link")
def my_export_link(user=Depends(accounts.current_user)):
    """휴대폰 브라우저로 여는 10분짜리 내려받기 주소 (로그인 토큰을 주소에 넣지 않음)."""
    import time
    from admin_settings import _sign
    token = _sign({"kind": "my_export", "uid": user["id"], "exp": int(time.time()) + 600})
    return {"path": f"/me/export/download?t={token}"}


@router.get("/me/export/download")
def my_export_download(t: str):
    from admin_settings import _unsign
    p = _unsign(t)
    if p.get("kind") != "my_export":
        accounts._err(403, "bad_link")
    rows = store.select("users", {"id": f"eq.{p.get('uid')}", "select": "*"})
    if not rows or rows[0].get("status") not in ("active", "graduated", "pending"):
        accounts._err(404, "not_found")
    return _export_response(rows[0])


def _export_response(user):
    data = export_data(user)
    name = f"aiwep-my-data-{_now().astimezone(KST).strftime('%Y%m%d')}.json"
    return Response(json.dumps(data, ensure_ascii=False, indent=1, default=str), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---- 관리자: 동의 현황 ----

@router.get("/admin/privacy")
def admin_privacy(user=Depends(need_admin)):
    try:
        rows = store.select_all("users", {"role": "neq.admin", "status": "in.(active,pending)",
                                          "select": "id,name,role,consent_version,ai_training", "order": "name.asc"})
    except Exception:  # noqa: BLE001
        return {"ready": False, "version": accounts.CONSENT_VERSION}
    done = [r for r in rows if r.get("consent_version") == accounts.CONSENT_VERSION]
    todo = [{"id": r["id"], "name": r["name"], "role": r["role"]} for r in rows
            if r.get("consent_version") != accounts.CONSENT_VERSION]
    return {"ready": True, "version": accounts.CONSENT_VERSION, "total": len(rows), "done": len(done),
            "todo_count": len(todo), "todo": todo[:200],
            "ai_on": sum(1 for r in done if r.get("ai_training") is True),
            "ai_off": sum(1 for r in done if r.get("ai_training") is not True),
            "purge_days": PURGE_DAYS, "warn_days": WARN_DAYS, "purge_soon": purge_candidates()[0]}


# ---- 관리자: AI 학습 동의 안 한 사람 명단·하루 한 번 묶음 알림 (박사 요청 2026-12-14) ----
# 명단 = 지금 판에 동의했지만 AI 학습을 켜지 않은 사람 (위 ai_off 숫자와 같은 사람들).
# 언제·어떻게: 동의 기록(consent_log)에서 마지막으로 끈 줄. 약관 항목이 함께 있으면 '동의할 때 안 함', ai_training 만 있으면 '나중에 설정에서 끔'.
# 관리자는 보기만 한다. 동의는 본인만 바꿀 수 있다.
AI_DIGEST_TIME = "18:00"   # 묶음 알림 시각 (한국 시간, 예시 — 바꾸려면 이 값만)


def _off_event(rows):
    """한 사람의 동의 기록(새 것부터)에서 마지막으로 AI 학습을 끈 줄 → (언제, 'signup'|'later')."""
    for r in rows:
        items = r.get("items") or {}
        if "ai_training" not in items:
            continue
        if items.get("ai_training") is True:
            return None, None   # 마지막 기록이 켬이면 끈 기록 없음
        return r.get("created_at"), ("signup" if "terms" in items else "later")
    return None, None


def ai_off_people():
    rows = store.select_all("users", {"role": "neq.admin", "status": "in.(active,pending)",
                                      "select": "id,name,role,consent_version,consented_at,ai_training", "order": "name.asc"})
    off = [r for r in rows if r.get("consent_version") == accounts.CONSENT_VERSION and r.get("ai_training") is not True]
    if not off:
        return []
    ids = [r["id"] for r in off]
    logs, courses = {}, {}
    for i in range(0, len(ids), 100):
        part = ",".join(ids[i:i + 100])
        for g in store.select("consent_log", {"user_id": f"in.({part})", "select": "user_id,items,created_at",
                                              "order": "created_at.desc", "limit": "2000"}):
            logs.setdefault(g["user_id"], []).append(g)
        try:
            for c in store.select("user_courses", {"user_id": f"in.({part})", "select": "user_id,courses(name,sort)"}):
                if c.get("courses"):
                    courses.setdefault(c["user_id"], []).append(c["courses"])
        except Exception as e:  # noqa: BLE001
            print("[privacy] 반 이름 읽기 실패", str(e)[:100], flush=True)
    out = []
    for r in off:
        at, how = _off_event(logs.get(r["id"], []))
        cs = sorted(courses.get(r["id"], []), key=lambda c: c.get("sort") or 0)
        out.append({"id": r["id"], "name": r["name"], "role": r["role"], "courses": [c["name"] for c in cs],
                    "at": at or r.get("consented_at"), "how": how or "signup"})
    out.sort(key=lambda x: str(x.get("at") or ""), reverse=True)   # 최근에 안 한 사람부터
    return out


@router.get("/admin/privacy/ai-off")
def admin_ai_off(user=Depends(need_admin)):
    try:
        people = ai_off_people()
    except Exception as e:  # noqa: BLE001
        print("[privacy] 학습 미동의 명단 실패", str(e)[:150], flush=True)
        return {"ready": False, "people": []}
    return {"ready": True, "count": len(people), "people": people, "digest_time": AI_DIGEST_TIME}


def run_ai_digest(now=None):
    """지난 알림 뒤로 새로 AI 학습을 안 한(끈) 사람이 있으면 관리자에게 묶어서 한 번 알린다. 다시 켠 사람은 빼고 센다."""
    import inbox
    import push
    now = now or _now()
    st = accounts._setting("privacy_ai_digest", {})
    since = _when(st.get("last_run")) or (now - timedelta(days=1))
    new = [p for p in ai_off_people() if (_when(p.get("at")) or since) > since and _when(p.get("at")) <= now]
    day = now.astimezone(KST).date().isoformat()
    if new:
        admins = inbox.admins()
        n = len(new)
        inbox.add(admins, "ai_optout", day, str(n), {"n": n, "ids": [p["id"] for p in new][:50]}, wait=True)
        push._send(admins, "ai_optout", str(n), force=True)
    from admin_settings import _save_setting
    _save_setting("privacy_ai_digest", {"last_run": now.isoformat(), "day": day, "n": len(new)})
    return len(new)


_ai_lock = threading.Lock()


def maybe_ai_digest(now=None):
    """/health 가 부를 때: 정한 시각이 지났고 오늘 아직 안 했으면 뒤에서 한 번 (매일, 주말 포함)."""
    now = (now or _now())
    kst = now.astimezone(KST)
    if kst.strftime("%H:%M") < AI_DIGEST_TIME:
        return
    try:
        if accounts._setting("privacy_ai_digest", {}).get("day") == kst.date().isoformat():
            return
    except Exception:  # noqa: BLE001
        return
    if not _ai_lock.acquire(blocking=False):
        return

    def work():
        try:
            run_ai_digest(now)
        except Exception as e:  # noqa: BLE001
            print("[privacy] 학습 미동의 알림 실패", str(e)[:150], flush=True)
        finally:
            _ai_lock.release()
    threading.Thread(target=work, daemon=True).start()


# ---- 수료 1년 뒤 자동 삭제 ----

def _when(v):
    return accounts._when(v)


def purge_candidates(now=None):
    """(곧 지울 사람 목록, 오늘 지울 사람 목록). 수료 상태 교육생 중 마지막 접속이 오래된 사람."""
    now = now or _now()
    rows = store.select_all("users", {"role": "eq.student", "status": "eq.graduated",
                                      "select": "id,name,status,role,avatar_path,last_login_at,created_at",
                                      "order": "id.asc"})
    soon, due = [], []
    for r in rows:
        last = _when(r.get("last_login_at")) or _when(r.get("created_at"))
        if not last:
            continue
        age = now - last
        item = {"id": r["id"], "name": r["name"],
                "delete_on": (last + timedelta(days=PURGE_DAYS)).astimezone(KST).date().isoformat()}
        if age >= timedelta(days=PURGE_DAYS):
            due.append(r)
        elif age >= timedelta(days=PURGE_DAYS - WARN_DAYS):
            soon.append(item)
    return soon, due


def run_purge(now=None):
    """하루 한 번: 7일 안에 지울 사람 알리기 + 기한 지난 사람 지우기. 알린 적 없는 사람은 알리고 7일 뒤에 지운다."""
    import inbox
    import push
    now = now or _now()
    soon, due = purge_candidates(now)
    warned = accounts._setting("privacy_purge", {"warned": {}}).get("warned") or {}
    new_warn = [s for s in soon if s["id"] not in warned] + \
        [{"id": r["id"], "name": r["name"], "delete_on": (now + timedelta(days=WARN_DAYS)).astimezone(KST).date().isoformat()}
         for r in due if r["id"] not in warned]
    for s in new_warn:
        warned[s["id"]] = now.isoformat()
        inbox.add(inbox.admins(), "purge_soon", s["id"], s["name"], {"delete_on": s["delete_on"]}, wait=True)
    if new_warn:
        push._send([s["id"] for s in new_warn], "purge_soon", force=True)
    deleted = 0
    for r in due:
        at = _when(warned.get(r["id"]))
        if not at or now - at < timedelta(days=WARN_DAYS):
            continue   # 알린 뒤 7일이 지나야 지운다
        try:
            accounts.remove_user(r)
            warned.pop(r["id"], None)
            deleted += 1
            print("[privacy] 수료 1년 지나 자동 삭제", r["id"], flush=True)
        except Exception as e:  # noqa: BLE001
            print("[privacy] 자동 삭제 실패", r["id"], str(e)[:120], flush=True)
    live = {s["id"] for s in soon} | {r["id"] for r in due}
    warned = {k: v for k, v in warned.items() if k in live}   # 다시 활동 중이 된 사람은 알림 기록도 지움
    from admin_settings import _save_setting
    _save_setting("privacy_purge", {"warned": warned, "last_run": now.isoformat(), "deleted": deleted})
    return {"warned": len(new_warn), "deleted": deleted}


_day = {"last": None}
_lock = threading.Lock()


def maybe_purge(now=None):
    """/health 가 부를 때 한국 날짜로 하루 한 번만 (뒤에서)."""
    now = now or _now()
    today = now.astimezone(KST).date()
    with _lock:
        if _day["last"] == today:
            return
        _day["last"] = today

    def work():
        try:
            run_purge(now)
        except Exception as e:  # noqa: BLE001 - step43 전이거나 DB 문제면 다음 날 다시
            print("[privacy] 자동 삭제 확인 실패", str(e)[:150], flush=True)
    threading.Thread(target=work, daemon=True).start()
