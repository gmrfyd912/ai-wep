"""6-1단계: 회원가입·로그인·내 정보·비밀번호 찾기·계정 삭제.

- 로그인은 아이디 + 비밀번호. 아이디는 대소문자·앞뒤 공백을 구분하지 않는다.
- 비밀번호는 bcrypt 로 암호화해서만 저장한다. 규칙은 app_settings 'auth'.password_min_length (기본 0 = 규칙 없음).
- 로그인하면 긴 무작위 토큰을 앱에 준다. 로그아웃·계정 삭제·비밀번호 초기화 전까지 계속 유효하다.
  서버에는 토큰 원문이 아니라 SHA-256 값만 저장한다.
"""
import base64
import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, UploadFile
from pydantic import BaseModel

import mail
import media
import ratelimit
import store

router = APIRouter()

ROLES_SIGNUP = ("student", "teacher", "staff")
DEVICE_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
MAX_TEXT = 50
CODE_MINUTES = 15
CODE_GAP_SECONDS = 60
CODE_MAX_TRIES = 5


def _now():
    return datetime.now(timezone.utc)


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


# ---- 비밀번호·토큰 ----

def hash_password(pw):
    return bcrypt.hashpw(pw.encode("utf-8")[:72], bcrypt.gensalt(rounds=10)).decode()


def check_password(pw, hashed):
    try:
        return bcrypt.checkpw(pw.encode("utf-8")[:72], hashed.encode())
    except (ValueError, TypeError):
        return False


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _setting(key, default):
    try:
        v = store.get_setting(key)
    except Exception:  # noqa: BLE001
        v = None
    return {**default, **v} if isinstance(v, dict) else dict(default)


MIN_PASSWORD = 4
SESSION_IDLE_DAYS = 90


def _check_new_password(pw):
    # 새 비밀번호는 적어도 4자 (점검 고3). 관리자가 더 길게 정할 수 있어요.
    min_len = max(MIN_PASSWORD, int(_setting("auth", {"password_min_length": MIN_PASSWORD}).get("password_min_length") or 0))
    if not pw or len(pw) < min_len:
        _err(400, "password_short", min=min_len)


def login_key(login_id):
    return (login_id or "").strip().lower()


def _clean_email(email):
    email = (email or "").strip().lower()
    if not email:
        return None
    if len(email) > 200 or not EMAIL_RE.match(email):
        _err(400, "bad_email")
    return email


# ---- 사용자 ----

def _courses_of(user_id):
    rows = store.select("user_courses", {"user_id": f"eq.{user_id}", "select": "course_id,courses(id,name,sort)"})
    cs = [r["courses"] for r in rows if r.get("courses")]
    cs.sort(key=lambda c: c.get("sort") or 0)
    return [{"id": c["id"], "name": c["name"]} for c in cs]


# 개인정보처리방침·이용약관 판. 방침을 크게 바꾸면 올린다 → 모두 다음 접속 때 다시 동의 (src/legal/*.json 과 함께)
CONSENT_VERSION = "2026-12-06"
SIGNUP_DEFAULT = {"student_approval": False, "staff_approval": True, "avatar_required": True}
AVATAR_MAX = 8 * 1024 * 1024


def avatar_required():
    return bool(_setting("signup", SIGNUP_DEFAULT).get("avatar_required", True))


def public_user(u):
    av = media.avatars_of([u]).get(u["id"]) or {}
    return {
        "avatar_url": av.get("avatar_url"), "avatar_key": av.get("avatar_key"),
        # 프로필 사진이 필수인데 없으면 앱이 사진 올리기 화면을 먼저 보여 준다 (시스템관리자 제외)
        "needs_avatar": u["role"] != "admin" and not u.get("avatar_path") and avatar_required(),
        "id": u["id"], "login_id": u["login_id"], "name": u["name"], "role": u["role"],
        "email": u.get("email"), "status": u.get("status"), "lang": u.get("lang"),
        "must_change_password": bool(u.get("must_change_password")),
        "permissions": {k: bool((u.get("permissions") or {}).get(k)) for k in ("manage_courses", "manage_members")},
        "courses": _courses_of(u["id"]),
        # 개인정보 동의 (step43 전에는 칸이 없어 묻지 않는다). 관리자는 묻지 않음
        "needs_consent": u["role"] != "admin" and "consent_version" in u and u.get("consent_version") != CONSENT_VERSION,
        "consent_version": u.get("consent_version"), "consented_at": u.get("consented_at"),
        "ai_training": u.get("ai_training"),
    }


def _new_session(user, device_id=None):
    token = secrets.token_urlsafe(32)
    store.insert_rows("sessions", {
        "token_hash": _token_hash(token), "user_id": user["id"],
        "device_id": device_id if device_id and DEVICE_RE.match(device_id) else None,
    }, returning=False)
    store.patch("users", {"id": f"eq.{user['id']}"}, {"last_login_at": _now().isoformat()})
    return {"token": token, "user": public_user(user)}


def _bearer(authorization):
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    tok = authorization[7:].strip()
    return tok or None


GRAD_LOCK_DAYS = 14     # 수료생이 이만큼 접속하지 않으면 로그인 막음 (박사 요청 2026-11-28, 예시)


def is_graduated(uid):
    """수료생: 들어 있던 과정이 있고, 그 과정이 모두 끝남(비활성)."""
    cids = [r["course_id"] for r in store.select("user_courses", {"user_id": f"eq.{uid}", "select": "course_id"})]
    if not cids:
        return False
    live = store.select("courses", {"id": f"in.({','.join(cids)})", "active": "eq.true", "select": "id"})
    return not live


def _grad_lock(u, last, kick=False):
    """수료생이 GRAD_LOCK_DAYS 일 넘게 접속하지 않았으면 '수료' 상태로 바꾸고 막음 (관리자가 다시 열 수 있음).
    kick: 자동 로그인 중이면 로그인을 끊어 로그인 화면으로 (거기서 로그인하면 '관리자에게 문의' 안내)."""
    if u.get("role") != "student" or not last or _now() - last <= timedelta(days=GRAD_LOCK_DAYS):
        return
    if not is_graduated(u["id"]):
        return
    try:
        store.patch("users", {"id": f"eq.{u['id']}"}, {"status": "graduated"})
    except Exception as e:  # noqa: BLE001  (step21 SQL 전이면 상태는 못 바꿔도 막기는 함)
        print("[auth] 수료 상태 저장 실패", str(e)[:120], flush=True)
    if kick:
        store.delete("sessions", {"user_id": f"eq.{u['id']}"})
        _err(401, "login_required")
    _err(403, "graduated")


def _when(v):
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")) if v else None
    except ValueError:
        return None


def current_user(authorization: str | None = Header(None)):
    """로그인한 사용자 (없으면 401). 다른 API 에서 Depends(current_user) 로 쓴다."""
    tok = _bearer(authorization)
    if not tok:
        _err(401, "login_required")
    th = _token_hash(tok)
    rows = store.select("sessions", {"token_hash": f"eq.{th}", "select": "user_id,last_seen_at,users(*)"})
    if not rows or not rows[0].get("users"):
        _err(401, "login_required")
    u = rows[0]["users"]
    if u.get("status") != "active":
        _err(403, u.get("status") or "disabled")
    _grad_lock(u, _when(rows[0].get("last_seen_at")), kick=True)
    # 90일 넘게 안 쓴 로그인은 끝냄 (점검 고11). 매일 쓰는 휴대폰은 계속 로그인돼 있어요.
    seen0 = _when(rows[0].get("last_seen_at"))
    if seen0 and _now() - seen0 > timedelta(days=SESSION_IDLE_DAYS):
        store.delete("sessions", {"token_hash": f"eq.{th}"})
        _err(401, "login_required")
    try:  # 하루에 한 번쯤만 마지막 사용 시각을 고친다
        seen = datetime.fromisoformat(rows[0]["last_seen_at"].replace("Z", "+00:00"))
        if _now() - seen > timedelta(hours=12):
            store.patch("sessions", {"token_hash": f"eq.{th}"}, {"last_seen_at": _now().isoformat()})
    except Exception:  # noqa: BLE001
        pass
    u["_token_hash"] = th
    return u


def _find_by_login(login_id):
    key = login_key(login_id)
    if not key:
        return None
    rows = store.select("users", {"login_key": f"eq.{key}", "select": "*"})
    return rows[0] if rows else None


# ---- 공개 API ----

@router.get("/courses")
def list_courses():
    """가입 화면 과정 목록 (운영 중인 과정만)."""
    rows = store.select("courses", {"active": "eq.true", "select": "id,name", "order": "sort.asc,name.asc"})
    return rows


@router.get("/auth/signup-rules")
def signup_rules():
    """가입 화면이 알아야 할 설정 (프로필 사진 필수 여부)."""
    return {"avatar_required": avatar_required()}


class SignupBody(BaseModel):
    login_id: str
    password: str
    name: str
    role: str
    email: str | None = None
    course_ids: list[str] = []
    device_id: str | None = None
    avatar_b64: str | None = None  # 프로필 사진 (앱이 줄여서 보낸 JPEG, base64)
    consent: dict | None = None    # 가입 동의 {"version","age14","terms","privacy","ai_training","lang"} (옛 앱은 없음 → 로그인 뒤 동의 화면)


@router.post("/auth/signup")
def signup(body: SignupBody):
    login_id = body.login_id.strip()
    name = body.name.strip()
    if not login_id or not name:
        _err(400, "required")
    if len(login_id) > MAX_TEXT or len(name) > MAX_TEXT:
        _err(400, "too_long")
    if body.role not in ROLES_SIGNUP:
        _err(400, "bad_role")
    _check_new_password(body.password)
    email = _clean_email(body.email)

    course_ids = list(dict.fromkeys(c for c in body.course_ids if UUID_RE.match(c or "")))
    if body.role == "student" and len(course_ids) != 1:
        _err(400, "course_required")
    if body.role == "teacher" and not course_ids:
        _err(400, "course_required")
    if body.role == "staff":
        course_ids = []
    if course_ids:
        ok = store.select("courses", {"id": f"in.({','.join(course_ids)})", "active": "eq.true", "select": "id"})
        if len(ok) != len(course_ids):
            _err(400, "bad_course")

    avatar = None
    if body.avatar_b64:
        try:
            avatar = base64.b64decode(body.avatar_b64.split(",")[-1], validate=False)
            if len(avatar) > AVATAR_MAX:
                _err(413, "photo_too_large")
            media.avatar_bytes(avatar)  # 사진이 맞는지 먼저 확인
        except (ValueError, TypeError):
            _err(400, "bad_avatar")
    rules = _setting("signup", SIGNUP_DEFAULT)
    if avatar is None and rules.get("avatar_required", True):
        _err(400, "avatar_required")

    if _find_by_login(login_id):
        _err(409, "id_taken")

    # 교사·행정 관리자는 설정과 상관없이 늘 승인 대기 (아무나 교사로 가입해 교육생 비밀번호를 초기화하지 못하게, 점검 고1)
    need = bool(rules.get("student_approval")) if body.role == "student" else True
    if body.consent:
        check_consent(body.consent)   # 계정을 만들기 전에 (잘못 보내면 다시 가입할 수 있게)
    try:
        user = store.insert_rows("users", {
            "login_id": login_id, "login_key": login_key(login_id), "password_hash": hash_password(body.password),
            "name": name, "role": body.role, "email": email, "status": "pending" if need else "active",
        })[0]
    except RuntimeError as e:
        if "23505" in str(e) or "duplicate" in str(e):  # 동시에 같은 아이디로 가입
            _err(409, "id_taken")
        raise
    if course_ids:
        # 교사는 일단 부담임으로 (담임은 시스템관리자가 과정 관리에서 정함)
        store.insert_rows("user_courses", [
            {"user_id": user["id"], "course_id": c, "course_role": "assistant" if body.role == "teacher" else None}
            for c in course_ids], returning=False)
    if avatar is not None:
        try:
            user["avatar_path"] = media.save_avatar(user["id"], avatar)
        except Exception as e:  # noqa: BLE001 - 사진 저장이 안 돼도 가입은 된다 (다음 로그인 때 다시 올림)
            print("[signup] 프로필 사진 저장 실패", str(e)[:200], flush=True)
    if body.consent:
        try:
            user.update(save_consent(user, body.consent))
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001 - step43 전이면 저장 못 해도 가입은 된다
            print("[signup] 동의 저장 실패", str(e)[:150], flush=True)
    import push
    push.signup_alert(user["id"], name, body.role, course_ids, need)   # 가입 알림 (모든 가입, 관리자 휴대폰)
    if need:
        try:
            import inbox
            to = set(inbox.admins())
            if body.role == "student":
                for c in course_ids or []:
                    to |= set(inbox.teachers_of(c))
            inbox.add(to, "signup", user["id"], name, {"role": body.role})
        except Exception as e:  # noqa: BLE001
            print("[signup] 확인할 일 쌓기 실패", str(e)[:150], flush=True)
        return {"pending": True}
    return _new_session(user, body.device_id)


class LoginBody(BaseModel):
    login_id: str
    password: str
    device_id: str | None = None


@router.post("/auth/login")
def login(body: LoginBody, request: Request = None):
    ip = "login-ip:" + ratelimit.client_ip(request)
    who = "login-id:" + login_key(body.login_id)
    ratelimit.check(ip, 100)   # 교실 와이파이는 여러 명이 같은 IP
    ratelimit.check(who, 5)
    u = _find_by_login(body.login_id)
    if not u or not check_password(body.password, u["password_hash"]):
        ratelimit.add(ip)
        ratelimit.add(who)
        _err(401, "bad_login")
    ratelimit.clear(who)
    if u.get("status") != "active":
        _err(403, u.get("status") or "disabled")
    _grad_lock(u, _when(u.get("last_login_at") or u.get("created_at")))
    return _new_session(u, body.device_id)


def _recover_limit(request):
    """아이디·비밀번호 찾기: 같은 IP에서 10분에 30번까지 (교실 와이파이는 여러 명이 같은 IP)."""
    key = "recover-ip:" + ratelimit.client_ip(request)
    ratelimit.check(key, 30)
    ratelimit.add(key)


class FindIdBody(BaseModel):
    email: str
    lang: str = "ko"


@router.post("/auth/find-id")
def find_id(body: FindIdBody, request: Request = None):
    """이메일로 아이디 보내기. 가입된 이메일인지 알려 주지 않으려고 결과는 항상 같다."""
    _recover_limit(request)
    email = _clean_email(body.email)
    if not email:
        _err(400, "bad_email")
    if not mail.configured():
        _err(503, "mail_not_configured")
    rows = store.select("users", {"email": f"eq.{email}", "select": "login_id"})
    if rows:
        try:
            mail.send_ids(email, [r["login_id"] for r in rows], body.lang)
        except mail.MailError as e:
            print("[mail] 실패", str(e)[:200], flush=True)
            _err(502, "mail_failed")
    return {"sent": True}


class ForgotBody(BaseModel):
    login_id: str
    lang: str = "ko"


def _mask(email):
    name, _, domain = email.partition("@")
    return f"{name[:2]}{'*' * max(1, len(name) - 2)}@{domain}"


@router.post("/auth/forgot")
def forgot_password(body: ForgotBody, request: Request = None):
    """비밀번호 재설정 번호(6자리)를 등록된 이메일로 보낸다.
    없는 아이디도 같은 대답(보냈어요)을 해서 아이디가 있는지 알 수 없게 한다 (점검 고3)."""
    _recover_limit(request)
    u = _find_by_login(body.login_id)
    if not u:
        return {"sent": True, "email": ""}
    if not u.get("email"):
        _err(400, "no_email")
    if not mail.configured():
        _err(503, "mail_not_configured")
    last = store.select("email_codes", {"user_id": f"eq.{u['id']}", "select": "created_at",
                                        "order": "created_at.desc", "limit": "1"})
    if last:
        t = datetime.fromisoformat(last[0]["created_at"].replace("Z", "+00:00"))
        if (_now() - t).total_seconds() < CODE_GAP_SECONDS:
            _err(429, "too_soon")
    code = f"{secrets.randbelow(1_000_000):06d}"
    store.insert_rows("email_codes", {
        "user_id": u["id"], "code_hash": _token_hash(f"{u['id']}:{code}"),
        "expires_at": (_now() + timedelta(minutes=CODE_MINUTES)).isoformat(),
    }, returning=False)
    try:
        mail.send_code(u["email"], u["login_id"], code, body.lang)
    except mail.MailError as e:
        print("[mail] 실패", str(e)[:200], flush=True)
        _err(502, "mail_failed")
    return {"sent": True, "email": _mask(u["email"])}


class ResetBody(BaseModel):
    login_id: str
    code: str
    new_password: str
    device_id: str | None = None


@router.post("/auth/reset")
def reset_password(body: ResetBody, request: Request = None):
    _recover_limit(request)
    u = _find_by_login(body.login_id)
    if not u:
        _err(400, "code_expired")
    rows = store.select("email_codes", {"user_id": f"eq.{u['id']}", "used": "eq.false",
                                        "expires_at": f"gt.{_now().isoformat()}", "select": "*",
                                        "order": "created_at.desc", "limit": "1"})
    if not rows or rows[0]["attempts"] >= CODE_MAX_TRIES:
        _err(400, "code_expired")
    row = rows[0]
    if not secrets.compare_digest(row["code_hash"], _token_hash(f"{u['id']}:{body.code.strip()}")):
        store.patch("email_codes", {"id": f"eq.{row['id']}"}, {"attempts": row["attempts"] + 1})
        _err(400, "bad_code")
    _check_new_password(body.new_password)
    store.patch("email_codes", {"id": f"eq.{row['id']}"}, {"used": True})
    store.patch("users", {"id": f"eq.{u['id']}"},
                {"password_hash": hash_password(body.new_password), "must_change_password": False})
    store.delete("sessions", {"user_id": f"eq.{u['id']}"})
    if u.get("status") != "active":
        _err(403, u.get("status") or "disabled")
    return _new_session(u, body.device_id)


# ---- 로그인한 사용자 API ----

@router.get("/me")
def me(user=Depends(current_user)):
    return public_user(user)


@router.post("/auth/logout")
def logout(user=Depends(current_user)):
    store.delete("sessions", {"token_hash": f"eq.{user['_token_hash']}"})
    return {"ok": True}


class PasswordBody(BaseModel):
    current: str = ""
    new: str


@router.post("/me/password")
def change_password(body: PasswordBody, user=Depends(current_user)):
    """비밀번호 변경. 첫 로그인·초기화 직후(must_change_password)에는 지금 비밀번호를 다시 묻지 않는다."""
    if not user.get("must_change_password") and not check_password(body.current, user["password_hash"]):
        _err(400, "wrong_password")
    _check_new_password(body.new)
    rows = store.patch("users", {"id": f"eq.{user['id']}"},
                       {"password_hash": hash_password(body.new), "must_change_password": False})
    # 다른 휴대폰에 남은 로그인은 끊는다 (지금 휴대폰은 유지)
    store.delete("sessions", {"user_id": f"eq.{user['id']}", "token_hash": f"neq.{user['_token_hash']}"})
    return public_user(rows[0] if rows else user)


class ProfileBody(BaseModel):
    email: str | None = None


@router.patch("/me")
def update_me(body: ProfileBody, user=Depends(current_user)):
    rows = store.patch("users", {"id": f"eq.{user['id']}"}, {"email": _clean_email(body.email)})
    return public_user(rows[0] if rows else user)


APP_LANGS = ("ko", "en", "vi", "th", "fil", "uz", "id", "es")


class LangBody(BaseModel):
    lang: str


@router.put("/me/lang")
def set_my_lang(body: LangBody, user=Depends(current_user)):
    """계정별 앱 언어 (점검 방2). step40 SQL 전이면 저장 못 해도 오류 없이 넘어감 (기기에만 기억)."""
    if body.lang not in APP_LANGS:
        _err(400, "bad_lang")
    try:
        store.patch("users", {"id": f"eq.{user['id']}"}, {"lang": body.lang})
    except Exception as e:  # noqa: BLE001
        print("[accounts] 언어 저장 못 함 (step40 SQL 전?)", str(e)[:160], flush=True)
        return {"ok": False}
    return {"ok": True}


def _check_device(device_id):
    if not DEVICE_RE.match(device_id or ""):
        _err(400, "bad_device_id")


@router.get("/me/device-records")
def device_records(device_id: str, user=Depends(current_user)):
    """로그인 전에 이 휴대폰으로 올린(아직 계정이 없는) 기록 수."""
    _check_device(device_id)
    rows = store.select("submissions", {"device_id": f"eq.{device_id}", "user_id": "is.null", "select": "id"})
    return {"count": len(rows)}


class ClaimBody(BaseModel):
    device_id: str


@router.post("/me/claim-device")
def claim_device(body: ClaimBody, user=Depends(current_user)):
    """이 휴대폰의 로그인 전 기록을 내 계정으로 옮긴다."""
    _check_device(body.device_id)
    flt = {"device_id": f"eq.{body.device_id}", "user_id": "is.null"}
    moved = store.patch("submissions", flt, {"user_id": user["id"]})
    store.patch("reports", flt, {"user_id": user["id"]})
    return {"moved": len(moved)}


class DeleteBody(BaseModel):
    password: str


@router.post("/me/delete")
def delete_me(body: DeleteBody, user=Depends(current_user)):
    """계정 영구 삭제: 사진·분석 기록·리포트·로그인 기록을 모두 지운다."""
    if user["role"] == "admin":
        _err(403, "admin_cannot_delete")
    if not check_password(body.password, user["password_hash"]):
        _err(400, "wrong_password")
    remove_user(user)
    return {"ok": True}


def check_consent(c):
    if (c or {}).get("version") != CONSENT_VERSION:
        _err(400, "consent_old")
    if not all(c.get(k) is True for k in ("age14", "terms", "privacy")):
        _err(400, "consent_required")


def save_consent(user, c):
    """동의 저장: 필수 3개(만 14세 이상·약관·처리 안내)가 모두 있어야 하고, AI 학습은 선택. 바뀐 users 칸을 돌려준다."""
    check_consent(c)
    ai = c.get("ai_training") is True
    fields = {"consent_version": CONSENT_VERSION, "consented_at": _now().isoformat(), "ai_training": ai}
    store.patch("users", {"id": f"eq.{user['id']}"}, fields)
    lang = str(c.get("lang") or "")[:5] or None
    store.insert_rows("consent_log", {"user_id": user["id"], "version": CONSENT_VERSION, "lang": lang,
                                      "items": {"age14": True, "terms": True, "privacy": True, "ai_training": ai}},
                      returning=False)
    return fields


def remove_user(user):
    """계정과 사진·분석 기록·리포트·로그인 기록을 모두 지운다 (계정 삭제, 수료 1년 뒤 자동 삭제)."""
    rows = store.select("submissions", {"user_id": f"eq.{user['id']}",
                                        "select": "photo_path,original_path,thumb_path,check_path,check_thumb_path,"
                                                  "back_photo:result->back->>photo_path,back_check:result->back->>check_path"})
    import originals   # 원본(대기 폴더·구글 드라이브)도 함께 지운다
    originals.remove_for(rows)
    store.remove_files("photos", [r.get("photo_path") for r in rows] + [r.get("thumb_path") for r in rows]
                       + [r.get("back_photo") for r in rows] + [user.get("avatar_path")])
    store.remove_files("results", [r.get("check_path") for r in rows] + [r.get("check_thumb_path") for r in rows]
                       + [r.get("back_check") for r in rows])
    store.delete("users", {"id": f"eq.{user['id']}"})  # 기록·리포트·로그인은 함께 지워진다 (on delete cascade)


@router.post("/me/avatar")
async def upload_avatar(photo: UploadFile = File(...), user=Depends(current_user)):
    """프로필 사진 올리기·바꾸기."""
    data = await photo.read(AVATAR_MAX + 1)
    if len(data) > AVATAR_MAX:
        _err(413, "photo_too_large")
    try:
        path = media.save_avatar(user["id"], data)
    except ValueError:
        _err(400, "bad_avatar")
    return public_user({**user, "avatar_path": path})
