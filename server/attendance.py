"""출석 체크 (새 기능 4번, 박사 승인 2026-12-06 "추천대로 만들기" + 관리자 켜기/끄기 + '웰디의 조선소' 출석 보상·개근 보너스).

- 교사가 [출석 받기]를 누른 시각이 그날 수업 시작이다 (시간표를 미리 넣지 않는다). 출석을 안 받은 날은 기록이 없다.
- 교사 화면(과 그 반 교실 자막 웹)에 30초마다 바뀌는 번호 4자리가 뜬다. 교육생은 앱에 그 번호를 넣거나 웰디에게 말해서 출석한다.
  번호는 세션마다 다른 비밀값으로 시각에서 만든다 (지금 번호와 바로 앞 번호까지 받는다: 넣는 동안 바뀌어도 되게).
- 시작 뒤 late_min 분 안 = 출석, close_min 분 안 = 지각, 그 뒤엔 마감 → 안 한 사람은 결석 (마감을 처음 본 요청이 결석 줄을 쓴다).
- 대리 출석 막기: 바뀌는 번호 + 한 휴대폰은 하루 한 사람만(로그인할 때 남긴 휴대폰 번호) + 교사가 명단에서 고치기(조퇴·공결은 사유 메모).
- 결석이 출석 받은 날 기준 2일 연속이면 담임·부담임 홈 "확인할 일"에 올린다 (absent_streak).
- 보상: 출석하면 강판, 지각하면 그 반, 한 주(월~일)에 출석 받은 날 week_days 일을 결석 없이 채우면 개근 보너스 한 번.
"""
import hashlib
import hmac
import re
import secrets
import threading
import time
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import inbox
import manage
import push
import ratelimit
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
STATUSES = ("present", "late", "absent", "early", "excused")   # 출석·지각·결석·조퇴·공결
ATTENDED = ("present", "late", "early")                        # 출석률에서 '온 것'
WINDOW = 30            # 번호가 바뀌는 초
WRONG_LIMIT = 5        # 번호를 10분에 이만큼 틀리면 잠깐 쉼
STREAK = 2             # 결석이 이만큼 연속이면 교사에게 알림
DEFAULT = {
    "on": True,
    "late_min": 10,        # 예시 값: 시작 뒤 10분이 넘으면 지각
    "close_min": 30,       # 예시 값: 30분이 넘으면 마감(결석)
    "one_device": True,    # 한 휴대폰은 하루 한 사람만 출석
    "reward_on": True,     # '웰디의 조선소' 출석 보상
    "reward_steel": 100,   # 예시 값: 출석 강판 (지각은 반)
    "week_steel": 500,     # 예시 값: 한 주 개근 보너스 강판
    "week_days": 5,        # 한 주에 출석 받은 날 이만큼을 결석 없이 채우면 개근
}
_cache = {"at": 0.0, "value": None}
_open = {}             # 과정 id → (세션 또는 None, 가져온 시각): 자막 웹이 1초마다 물어도 DB 를 안 부르게
_open_lock = threading.Lock()
OPEN_TTL = 10


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _when(s):
    if not s:
        return None
    t = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _today(now=None):
    return (now or _now()).astimezone(KST).date()


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("attendance", DEFAULT), time.monotonic()
    return dict(c["value"])


def is_on():
    return bool(settings().get("on", True))


def _need_on():
    if not is_on():
        _err(403, "attend_off")


class AttendSettings(BaseModel):
    on: bool = True
    late_min: int = 10
    close_min: int = 30
    one_device: bool = True
    reward_on: bool = True
    reward_steel: int = 100
    week_steel: int = 500
    week_days: int = 5


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


@router.get("/attendance/settings")
def get_settings(user=Depends(_need_admin)):
    return settings()


@router.put("/attendance/settings")
def put_settings(body: AttendSettings, user=Depends(_need_admin)):
    late = max(1, min(120, body.late_min))
    value = {"on": body.on, "late_min": late, "close_min": max(late + 1, min(240, body.close_min)),
             "one_device": body.one_device, "reward_on": body.reward_on,
             "reward_steel": max(0, min(5000, body.reward_steel)), "week_steel": max(0, min(20000, body.week_steel)),
             "week_days": max(1, min(7, body.week_days))}
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.attendance", "select": "key"}):
        store.patch("app_settings", {"key": "eq.attendance"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "attendance", "value": value}, returning=False)
    _cache["value"] = None
    return value


# ---- 번호 ----

def code_at(secret, window):
    h = hmac.new(secret.encode(), str(window).encode(), hashlib.sha256).hexdigest()
    return f"{int(h[:8], 16) % 10000:04d}"


def _code_now(s, now=None):
    t = (now or _now()).timestamp()
    w = int(t // WINDOW)
    return code_at(s["secret"], w), int(WINDOW - (t - w * WINDOW))


def _code_ok(s, code, now=None):
    w = int((now or _now()).timestamp() // WINDOW)
    return code in (code_at(s["secret"], w), code_at(s["secret"], w - 1))


# ---- 세션 ----

def _is_open(s, now=None):
    now = now or _now()
    return not s.get("ended_at") and _when(s["closes_at"]) > now


def _session(sid):
    if not ID_RE.match(sid or ""):
        _err(404, "not_found")
    rows = store.select("attendance_sessions", {"id": f"eq.{sid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _can_teach(user, cid):
    return user["role"] == "admin" or (user["role"] == "teacher" and cid in manage.course_ids_of(user["id"]))


def _can_view(user, cid):
    return user["role"] in ("admin", "staff") or _can_teach(user, cid)


def _active_students(cid):
    students, _ = manage._students_of(cid)
    return [s for s in students if s.get("status") == "active"]


def _open_of(cid, now=None):
    """그 반의 지금 열린 출석 (없으면 None)."""
    now = now or _now()
    rows = store.select("attendance_sessions", {"course_id": f"eq.{cid}", "ended_at": "is.null",
                                                "closes_at": f"gt.{now.isoformat()}", "select": "*",
                                                "order": "started_at.desc", "limit": "1"})
    return rows[0] if rows else None


def _forget(cid):
    with _open_lock:
        _open.pop(cid, None)


def caption_code(cid):
    """교실 자막 웹에 띄울 번호 {code, left} (출석을 받는 중이 아니면 None). 1초마다 불려서 메모리를 먼저 본다."""
    if not cid:
        return None
    try:
        if not is_on():
            return None
        t = time.monotonic()
        with _open_lock:
            hit = _open.get(cid)
        if not hit or t - hit[1] > OPEN_TTL:
            hit = (_open_of(cid), t)
            with _open_lock:
                _open[cid] = hit
        s = hit[0]
        if not s or not _is_open(s):
            return None
        code, left = _code_now(s)
        return {"code": code, "left": left}
    except Exception:  # noqa: BLE001  (표가 없어도 자막은 그대로)
        return None


def finalize(s, now=None):
    """마감된 출석: 안 한 교육생을 결석으로 적고, 2일 연속 결석이면 교사에게 알린다. 한 번만 한다."""
    now = now or _now()
    if s.get("finalized") or _is_open(s, now):
        return False
    done = store.patch("attendance_sessions", {"id": f"eq.{s['id']}", "finalized": "is.false"}, {"finalized": True})
    if not done:      # 다른 요청이 먼저 했다
        return False
    s["finalized"] = True
    marked = {m["user_id"] for m in store.select("attendance_marks", {"session_id": f"eq.{s['id']}", "select": "user_id"})}
    absent = [st for st in _active_students(s["course_id"]) if st["id"] not in marked]
    if absent:
        store.upsert("attendance_marks", [{"session_id": s["id"], "user_id": st["id"], "status": "absent", "method": "auto",
                                           "checked_at": None} for st in absent], on_conflict="session_id,user_id", ignore=True)
        _check_streaks(s["course_id"], absent)
    return True


def sweep(cid, now=None):
    """그 반의 마감됐는데 아직 정리 안 된 출석을 정리한다."""
    now = now or _now()
    for s in store.select("attendance_sessions", {"course_id": f"eq.{cid}", "finalized": "is.false",
                                                  "select": "*", "order": "started_at.asc", "limit": "20"}):
        if not _is_open(s, now):
            finalize(s, now)


def _check_streaks(cid, students):
    sessions = store.select("attendance_sessions", {"course_id": f"eq.{cid}", "finalized": "is.true",
                                                    "select": "id,day", "order": "started_at.desc", "limit": "20"})
    days = []
    for s in sessions:
        if s["day"] not in days:
            days.append(s["day"])
    days = days[:STREAK]
    if len(days) < STREAK:
        return
    sids = [s["id"] for s in sessions if s["day"] in days]
    ids = [st["id"] for st in students]
    rows = store.select("attendance_marks", {"session_id": f"in.({','.join(sids)})", "user_id": f"in.({','.join(ids)})",
                                             "select": "session_id,user_id,status"})
    day_of = {s["id"]: s["day"] for s in sessions}
    by_user = {}   # 교육생 → {날짜: 그날 모두 결석인지} (그날 여러 번 받았으면 한 번이라도 왔으면 온 것)
    for r in rows:
        d = by_user.setdefault(r["user_id"], {})
        day = day_of[r["session_id"]]
        d[day] = d.get(day, True) and r["status"] == "absent"
    teachers = inbox.teachers_of(cid)
    for st in students:
        d = by_user.get(st["id"], {})
        if all(d.get(day) for day in days):
            inbox.add(teachers, "absent_streak", st["id"], st["name"], {"n": STREAK, "course_id": cid})


# ---- 교사: 출석 받기 ----

def _brief(s, now=None):
    now = now or _now()
    out = {"id": s["id"], "course_id": s["course_id"], "day": s["day"], "started_at": s["started_at"],
           "late_at": (_when(s["started_at"]) + timedelta(minutes=int(s["late_min"]))).isoformat(),
           "closes_at": s["closes_at"], "open": _is_open(s, now)}
    if out["open"]:
        out["code"], out["left"] = _code_now(s, now)
    return out


@router.post("/attendance/courses/{cid}/start")
def start(cid: str, force: int = 0, user=Depends(accounts.current_user)):
    """[출석 받기]: 열린 출석이 있으면 그것을, 없으면 새로 연다. 반 교육생 휴대폰에 알림.
    공지·일정 게시판에서 오늘을 휴일·휴강으로 정했으면 한 번 묻는다 (409 holiday → 앱이 [그래도 받기] 하면 force=1)."""
    _need_on()
    if not ID_RE.match(cid) or not _can_teach(user, cid):
        _err(403, "forbidden")
    now = _now()
    s = _open_of(cid, now)
    if not s and not force:
        import notice
        hol = notice.is_holiday(_today(now), cid)
        if hol:
            _err(409, "holiday", name=hol)
    if not s:
        st = settings()
        s = store.insert_rows("attendance_sessions", {
            "course_id": cid, "day": _today(now).isoformat(), "started_at": now.isoformat(),
            "late_min": int(st["late_min"]), "close_min": int(st["close_min"]),
            "closes_at": (now + timedelta(minutes=int(st["close_min"]))).isoformat(),
            "secret": secrets.token_hex(16), "started_by": user["id"], "finalized": False})[0]
        _forget(cid)
        try:
            push.send([x["id"] for x in _active_students(cid)], "attend")
        except Exception as e:  # noqa: BLE001
            print("[attend] 알림 실패", str(e)[:150], flush=True)
    return _brief(s, now)


@router.post("/attendance/sessions/{sid}/close")
def close(sid: str, user=Depends(accounts.current_user)):
    """출석 마감 (지금 끝내기): 안 한 사람은 결석."""
    s = _session(sid)
    if not _can_teach(user, s["course_id"]):
        _err(403, "forbidden")
    now = _now()
    if _is_open(s, now):
        store.patch("attendance_sessions", {"id": f"eq.{sid}"}, {"ended_at": now.isoformat()})
        s["ended_at"] = now.isoformat()
        _forget(s["course_id"])
    finalize(s, now)
    return _brief(s, now)


def _roster(s):
    students = _active_students(s["course_id"])
    marks = {m["user_id"]: m for m in store.select("attendance_marks", {"session_id": f"eq.{s['id']}", "select": "*"})}
    known = {st["id"] for st in students}
    others = [m["user_id"] for m in marks.values() if m["user_id"] not in known]   # 그 뒤 반을 옮겼거나 멈춘 사람
    if others:
        students += store.select("users", {"id": f"in.({','.join(others)})", "select": "id,name,avatar_path"})
    import media
    av = media.avatars_of(students)
    rows = []
    for st in students:
        m = marks.get(st["id"]) or {}
        rows.append({"id": st["id"], "name": st["name"], **(av.get(st["id"]) or {}),
                     "status": m.get("status"), "checked_at": m.get("checked_at"), "method": m.get("method"),
                     "note": m.get("note") or "", "edited": bool(m.get("edited_by"))})
    rows.sort(key=lambda r: r["name"])
    counts = {k: sum(1 for r in rows if r["status"] == k) for k in STATUSES}
    counts["none"] = sum(1 for r in rows if not r["status"])
    return rows, counts


@router.get("/attendance/sessions/{sid}")
def session_view(sid: str, user=Depends(accounts.current_user)):
    """교사 출석 화면 (3초마다): 번호·남은 초·명단."""
    s = _session(sid)
    if not _can_view(user, s["course_id"]):
        _err(403, "forbidden")
    now = _now()
    finalize(s, now)
    rows, counts = _roster(s)
    names = store.select("courses", {"id": f"eq.{s['course_id']}", "select": "name"})
    return {**_brief(s, now), "course": names[0]["name"] if names else "", "students": rows, "counts": counts,
            "can_edit": _can_teach(user, s["course_id"])}


class MarkEdit(BaseModel):
    status: str
    note: str = ""


@router.put("/attendance/sessions/{sid}/marks/{uid}")
def edit_mark(sid: str, uid: str, body: MarkEdit, user=Depends(accounts.current_user)):
    """교사가 명단에서 고치기 (휴대폰을 잊은 교육생, 조퇴·공결 사유)."""
    s = _session(sid)
    if not _can_teach(user, s["course_id"]):
        _err(403, "forbidden")
    if body.status not in STATUSES or not ID_RE.match(uid):
        _err(400, "bad_status")
    if uid not in {x["id"] for x in _active_students(s["course_id"])} and not store.select(
            "attendance_marks", {"session_id": f"eq.{sid}", "user_id": f"eq.{uid}", "select": "user_id"}):
        _err(404, "not_found")
    now = _now().isoformat()
    old = store.select("attendance_marks", {"session_id": f"eq.{sid}", "user_id": f"eq.{uid}", "select": "*"})
    row = {"session_id": sid, "user_id": uid, "status": body.status, "note": body.note.strip()[:200],
           "edited_by": user["id"], "edited_at": now}
    if not old:
        row.update({"method": "teacher", "checked_at": now if body.status in ATTENDED else None})
    store.upsert("attendance_marks", row, on_conflict="session_id,user_id")
    if body.status in ("present", "late"):
        _reward(uid, s, body.status)
    return {"ok": True}


# ---- 교육생: 출석하기 ----

def _device_of(user):
    try:
        r = store.select("sessions", {"token_hash": f"eq.{user['_token_hash']}", "select": "device_id"})
        return (r[0].get("device_id") or None) if r else None
    except Exception:  # noqa: BLE001
        return None


class CheckBody(BaseModel):
    code: str
    method: str = "code"     # code | voice


def _my_open(user, now):
    best = None
    for cid in manage.course_ids_of(user["id"]):
        s = _open_of(cid, now)
        if s and (not best or s["started_at"] > best["started_at"]):
            best = s
    return best


@router.post("/attendance/check")
def check(body: CheckBody, user=Depends(accounts.current_user)):
    _need_on()
    if user["role"] != "student":
        _err(403, "students_only")
    now = _now()
    s = _my_open(user, now)
    if not s:
        _err(409, "attend_none")
    mine = store.select("attendance_marks", {"session_id": f"eq.{s['id']}", "user_id": f"eq.{user['id']}", "select": "*"})
    if mine:
        return {"ok": True, "already": True, "status": mine[0]["status"], "checked_at": mine[0].get("checked_at"), "reward": None}
    key = "attend:" + user["id"]
    left = ratelimit.blocked(key, WRONG_LIMIT)
    if left:
        _err(429, "attend_wait", seconds=left)
    code = re.sub(r"\D", "", body.code or "")
    if len(code) != 4 or not _code_ok(s, code, now):
        ratelimit.add(key)
        _err(400, "attend_wrong")
    dev = _device_of(user)
    st = settings()
    if dev and st.get("one_device", True):
        today_ids = [x["id"] for x in store.select("attendance_sessions", {"day": f"eq.{s['day']}", "select": "id"})]
        if today_ids and store.select("attendance_marks", {"session_id": f"in.({','.join(today_ids)})", "device_id": f"eq.{dev}",
                                                           "user_id": f"neq.{user['id']}", "select": "user_id", "limit": "1"}):
            _err(409, "attend_device_used")
    late_at = _when(s["started_at"]) + timedelta(minutes=int(s["late_min"]))
    status = "present" if now <= late_at else "late"
    store.upsert("attendance_marks", {"session_id": s["id"], "user_id": user["id"], "status": status, "checked_at": now.isoformat(),
                                      "method": "voice" if body.method == "voice" else "code", "device_id": dev},
                 on_conflict="session_id,user_id", ignore=True)
    ratelimit.clear(key)
    reward = None
    try:
        reward = _reward(user["id"], s, status)
    except Exception as e:  # noqa: BLE001  (보상이 안 돼도 출석은 된다)
        print("[attend] 보상 실패", str(e)[:150], flush=True)
    return {"ok": True, "already": False, "status": status, "checked_at": now.isoformat(), "reward": reward}


def _week_of(day: date):
    mon = day - timedelta(days=day.weekday())
    return mon, mon + timedelta(days=6)


def _reward(uid, s, status):
    """'웰디의 조선소' 보상: 출석 강판(지각은 반) + 한 주 개근 보너스. 조선소를 시작한 교육생만, 같은 출석은 한 번만."""
    st = settings()
    if not st.get("reward_on"):
        return None
    import game
    if not game.settings().get("enabled", True) or not game._buildings(uid):
        return None
    got = {}
    steel = int(st.get("reward_steel") or 0) // (2 if status == "late" else 1)
    rows = []
    if steel > 0:
        rows.append({"key": f"attend:{s['id']}", "steel": steel, "note": "attend"})
    mon, sun = _week_of(date.fromisoformat(s["day"]))
    need = int(st.get("week_days") or 5)
    wkey = f"attend_week:{mon.isoformat()}"
    bonus = int(st.get("week_steel") or 0)
    if bonus > 0 and not store.select("game_ledger", {"user_id": f"eq.{uid}", "key": f"eq.{wkey}", "select": "key", "limit": "1"}):
        week = store.select("attendance_sessions", {"course_id": f"eq.{s['course_id']}", "day": f"gte.{mon.isoformat()}",
                                                    "select": "id,day"})
        week = [w for w in week if w["day"] <= sun.isoformat()]
        if week:
            marks = store.select("attendance_marks", {"session_id": f"in.({','.join(w['id'] for w in week)})",
                                                      "user_id": f"eq.{uid}", "select": "session_id,status"})
            day_of = {w["id"]: w["day"] for w in week}
            came = {day_of[m["session_id"]] for m in marks if m["status"] in ("present", "late", "excused")}
            missed = any(m["status"] == "absent" for m in marks)
            if len(came) >= need and not missed:
                rows.append({"key": wkey, "steel": bonus, "note": "attend_week"})
    if not rows:
        return None
    have = {r["key"] for r in game.ledger(uid)}
    rows = [r for r in rows if r["key"] not in have]
    if not rows:
        return None
    with game._lock(uid):
        game._add(uid, rows)       # 창고 자리만큼 잘라서 쓴다 (rows 의 값이 잘린 값으로 바뀜)
    for r in rows:
        got[r["note"]] = int(r.get("steel") or 0)
    return {"steel": got.get("attend", 0), "week_steel": got.get("attend_week", 0)}


def _month_range(month):
    if not MONTH_RE.match(month or ""):
        month = _today().strftime("%Y-%m")
    y, m = (int(x) for x in month.split("-"))
    first = date(y, m, 1)
    nxt = date(y + (m == 12), m % 12 + 1, 1)
    return month, first, nxt


def _rate(counts):
    total = sum(counts.get(k, 0) for k in STATUSES) - counts.get("excused", 0)
    came = sum(counts.get(k, 0) for k in ATTENDED)
    return round(came * 100 / total) if total > 0 else None


@router.get("/attendance/me")
def me(month: str = "", user=Depends(accounts.current_user)):
    """교육생 홈 카드·내 출석 기록: 지금 열린 출석, 오늘 내 출석, 이 달 기록·출석률."""
    if not is_on():
        return {"on": False}
    if user["role"] != "student":
        return {"on": True, "open": None, "today": [], "month": month, "records": [], "counts": {}, "rate": None}
    now = _now()
    cids = manage.course_ids_of(user["id"])
    try:
        for cid in cids:
            sweep(cid, now)
    except Exception as e:  # noqa: BLE001
        if "attendance_" in str(e):
            return {"on": True, "need_sql": True, "open": None, "today": [], "month": month, "records": [], "counts": {}, "rate": None}
        raise
    s = _my_open(user, now)
    open_ = None
    if s:
        mine = store.select("attendance_marks", {"session_id": f"eq.{s['id']}", "user_id": f"eq.{user['id']}", "select": "status"})
        open_ = {"session_id": s["id"], "closes_at": s["closes_at"],
                 "late_at": (_when(s["started_at"]) + timedelta(minutes=int(s["late_min"]))).isoformat(),
                 "mine": mine[0]["status"] if mine else None}
    month, first, nxt = _month_range(month)
    sessions = []
    if cids:
        sessions = store.select("attendance_sessions", {"course_id": f"in.({','.join(cids)})", "day": f"gte.{first.isoformat()}",
                                                        "select": "id,day,started_at,closes_at,ended_at,finalized", "order": "started_at.asc"})
        sessions = [x for x in sessions if x["day"] < nxt.isoformat()]
    marks = {}
    if sessions:
        marks = {m["session_id"]: m for m in store.select("attendance_marks", {
            "session_id": f"in.({','.join(x['id'] for x in sessions)})", "user_id": f"eq.{user['id']}",
            "select": "session_id,status,checked_at,note"})}
    records = []
    for x in sessions:
        m = marks.get(x["id"])
        if not m and _is_open(x, now):
            continue        # 아직 받는 중이고 안 한 출석은 기록에 넣지 않는다 (카드로 보임)
        records.append({"day": x["day"], "started_at": x["started_at"], "status": m["status"] if m else "absent",
                        "checked_at": m.get("checked_at") if m else None, "note": (m or {}).get("note") or ""})
    counts = {k: sum(1 for r in records if r["status"] == k) for k in STATUSES}
    today = [r for r in records if r["day"] == _today(now).isoformat()]
    st = settings()
    return {"on": True, "open": open_, "today": today, "month": month, "records": records, "counts": counts, "rate": _rate(counts),
            "reward": {"on": bool(st.get("reward_on")), "steel": int(st.get("reward_steel") or 0),
                       "week_steel": int(st.get("week_steel") or 0), "week_days": int(st.get("week_days") or 5)}}


# ---- 교사 홈 "오늘 우리 반" 요약 (teacher_today 가 부른다) ----

def today_summary(cid, active_ids):
    """{on, open, today:{sessions, present, late, absent, early, excused, none}, absent_often:{id: n}} — 표가 없으면 None."""
    if not is_on():
        return {"on": False}
    try:
        now = _now()
        sweep(cid, now)
        day = _today(now).isoformat()
        sessions = store.select("attendance_sessions", {"course_id": f"eq.{cid}", "day": f"eq.{day}",
                                                        "select": "*", "order": "started_at.desc"})
        open_ = next((x for x in sessions if _is_open(x, now)), None)
        latest = sessions[0] if sessions else None
        counts = None
        if latest:
            marks = store.select("attendance_marks", {"session_id": f"eq.{latest['id']}", "select": "user_id,status"})
            by = {m["user_id"]: m["status"] for m in marks}
            counts = {k: sum(1 for u in active_ids if by.get(u) == k) for k in STATUSES}
            counts["none"] = sum(1 for u in active_ids if u not in by)
        # 지난 7일 결석 수 (도움이 필요한 교육생)
        since = (_today(now) - timedelta(days=7)).isoformat()
        week = [x["id"] for x in store.select("attendance_sessions", {"course_id": f"eq.{cid}", "day": f"gte.{since}",
                                                                       "finalized": "is.true", "select": "id"})]
        often = {}
        if week and active_ids:
            for m in store.select("attendance_marks", {"session_id": f"in.({','.join(week)})", "status": "eq.absent",
                                                       "select": "user_id"}):
                often[m["user_id"]] = often.get(m["user_id"], 0) + 1
        return {"on": True, "open": open_["id"] if open_ else None, "latest": latest["id"] if latest else None,
                "sessions": len(sessions), "counts": counts, "absent_often": often}
    except Exception as e:  # noqa: BLE001  (표가 아직 없으면 교사 홈은 그대로)
        print("[attend] 교사 홈 요약 실패", str(e)[:150], flush=True)
        return {"on": True, "need_sql": True}


# ---- 출석부 (행정·관리자·교사) ----

def report(cid, month):
    c = store.select("courses", {"id": f"eq.{cid}", "select": "id,name"})
    if not c:
        _err(404, "not_found")
    sweep(cid)
    month, first, nxt = _month_range(month)
    sessions = store.select("attendance_sessions", {"course_id": f"eq.{cid}", "day": f"gte.{first.isoformat()}",
                                                    "select": "id,day,started_at,closes_at,ended_at,finalized", "order": "started_at.asc"})
    now = _now()
    sessions = [x for x in sessions if x["day"] < nxt.isoformat()]
    marks = []
    if sessions:
        marks = store.select("attendance_marks", {"session_id": f"in.({','.join(x['id'] for x in sessions)})",
                                                  "select": "session_id,user_id,status,note"})
    by = {(m["session_id"], m["user_id"]): m for m in marks}
    students = _active_students(cid)
    known = {s["id"] for s in students}
    gone = sorted({m["user_id"] for m in marks} - known)
    if gone:
        students += store.select("users", {"id": f"in.({','.join(gone)})", "select": "id,name"})
    days = []
    for x in sessions:
        if x["day"] not in days:
            days.append(x["day"])
    rows = []
    for st in sorted(students, key=lambda s: s["name"]):
        cells = {d: [] for d in days}
        counts = {k: 0 for k in STATUSES}
        notes = []
        for x in sessions:
            m = by.get((x["id"], st["id"]))
            stt = m["status"] if m else (None if _is_open(x, now) else "absent")
            if stt:
                counts[stt] += 1
            cells[x["day"]].append(stt)
            if m and m.get("note"):
                notes.append(f"{x['day'][5:]} {m['note']}")
        rows.append({"id": st["id"], "name": st["name"], "cells": [cells[d] for d in days], "counts": counts,
                     "rate": _rate(counts), "notes": notes})
    return {"course": {"id": cid, "name": c[0]["name"]}, "month": month, "days": days,
            "sessions": [{"id": x["id"], "day": x["day"], "started_at": x["started_at"], "open": _is_open(x, now)} for x in sessions],
            "rows": rows, "title": f"{c[0]['name']} 출석부 {month}"}


@router.get("/attendance/courses/{cid}/report")
def course_report(cid: str, month: str = "", user=Depends(accounts.current_user)):
    _need_on()
    if not ID_RE.match(cid) or not _can_view(user, cid):
        _err(403, "forbidden")
    return {**report(cid, month), "can_edit": _can_teach(user, cid)}


@router.post("/attendance/courses/{cid}/report-links")
def course_report_links(cid: str, month: str = "", user=Depends(accounts.current_user)):
    _need_on()
    if not ID_RE.match(cid) or not _can_view(user, cid):
        _err(403, "forbidden")
    import exam_grade
    month, _, _ = _month_range(month)
    return exam_grade._links("attend", f"{cid}|{month}", user, f"출석부 {month}")


MARK = {"present": "○", "late": "△", "absent": "×", "early": "◇", "excused": "☆", None: ""}   # 앱 범례와 같은 기호


def _table(d):
    cols = ["번호", "이름"] + [x[5:].replace("-", "/") for x in d["days"]] + ["출석", "지각", "결석", "조퇴", "공결", "출석률(%)"]
    rows = []
    for n, r in enumerate(d["rows"], 1):
        rows.append([n, r["name"]] + ["/".join(MARK[s] for s in c) for c in r["cells"]] +
                    [r["counts"][k] for k in STATUSES] + [r["rate"] if r["rate"] is not None else ""])
    return cols, rows


LEGEND = "○ 출석  △ 지각  × 결석  ◇ 조퇴  ☆ 공결 · 출석률 = (출석+지각+조퇴) ÷ (출석 받은 횟수 - 공결)"


def report_xlsx(d):
    import exam_grade
    cols, rows = _table(d)
    notes = [["이름", "날짜·사유"]] + [[r["name"], n] for r in d["rows"] for n in r["notes"]]
    sheets = [("출석부", [[d["title"]], [LEGEND], []], [cols] + rows, [6, 14] + [6] * len(d["days"]) + [6, 6, 6, 6, 6, 10])]
    if len(notes) > 1:
        sheets.append(("사유", [[d["title"] + " · 사유"], []], notes, [14, 50]))
    return exam_grade._xlsx(sheets)


def report_pdf(d):
    import exam_grade
    cols, rows = _table(d)
    return exam_grade._pdf_table(d["title"], [LEGEND], [cols] + rows, [5, 14] + [4] * len(d["days"]) + [5, 5, 5, 5, 5, 7],
                                 landscape=True, footer=d["title"])
