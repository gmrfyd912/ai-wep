"""쓴 만큼 적어 두기 (관리자 비용 사용 화면, 박사 승인 2026-12-11).

- 서버가 돈 드는 서비스를 쓸 때마다 실제 사용량을 적는다: AI 글쓰기(읽은·쓴 토큰), 받아쓰기(초), 비드 인식(요청 횟수).
  내용(대화·사진)은 적지 않고 숫자만 적는다.
- 바로 저장하지 않고 메모리에 모았다가 20초쯤마다 하루치 표(usage_daily)와 한 달치 표(usage_monthly)에 더한다.
  (uvicorn 1개 전제: 읽고 더해서 다시 쓴다.) 표가 아직 없으면(SQL step54 실행 전) 버리지 않고 들고 있다가 다시 해 본다.
- 처음 한 번은 지난 기록에서 남아 있는 것만 옮긴다: 수업·회의 받아쓴 시간, 용접 리포트 토큰, 사진 분석 건수.
  그 날짜를 app_settings 'cost_log' 의 since 로 적어 두고, 화면은 그 전 날짜에 "이전 기록 없음"을 보여 준다.
- 어느 기능인지는 부른 파일 이름으로, 누가 썼는지는 부른 쪽의 user 로 알아낸다 (호출하는 곳마다 고치지 않으려고).
  뒤에서 도는 작업(문제 만들기 등)은 사람을 모른다 → 빈 값.
"""
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

import store

KST = timezone(timedelta(hours=9))
SERVER_DIR = os.path.dirname(os.path.abspath(__file__))
FLUSH_S = 20
MAX_KEYS = 5000
STT_MODEL = "soniox-rt"
VISION_MODEL = "roboflow"
COLS = ("calls", "in_tok", "out_tok", "units")

_buf: dict[tuple, list] = {}
_lock = threading.Lock()
_flush_lock = threading.Lock()
_thread = None
_ready = False
_checked_at = 0.0
_course_of: dict[str, str] = {}
after_flush = []   # 저장한 뒤 부를 함수들 (예산 알림)


def today(now=None):
    return (now or datetime.now(timezone.utc)).astimezone(KST).date().isoformat()


def _context():
    """부른 쪽을 거슬러 올라가 (기능 이름, 사람 id) 를 찾는다."""
    feature = fallback = user = None
    f = sys._getframe(2)
    while f is not None:
        fn = f.f_code.co_filename
        if fn.startswith(SERVER_DIR) and os.sep + "tests" + os.sep not in fn:
            mod = os.path.splitext(os.path.basename(fn))[0]
            if mod != "costlog":
                fallback = fallback or mod
                if feature is None and mod not in ("daily", "app"):
                    feature = mod
        if user is None:
            u = f.f_locals.get("user")
            if isinstance(u, dict) and u.get("id") and u.get("role"):
                user = str(u["id"])
        f = f.f_back
    return feature or fallback or "etc", user or ""


def add(kind, model, feature=None, user_id=None, course_id="", calls=1, in_tok=0, out_tok=0, units=0.0):
    """한 번 쓴 것을 메모리에 더한다. 절대 예외를 내지 않는다 (비용 기록 때문에 기능이 멈추면 안 됨)."""
    try:
        f, u = (feature, user_id) if feature is not None and user_id is not None else _context()
        key = (today(), kind, str(model or "")[:60], str(feature or f)[:40], str(user_id if user_id is not None else u), str(course_id or ""))
        with _lock:
            if key not in _buf and len(_buf) >= MAX_KEYS:
                return
            v = _buf.setdefault(key, [0, 0, 0, 0.0])
            v[0] += int(calls)
            v[1] += int(in_tok)
            v[2] += int(out_tok)
            v[3] += float(units)
        _start()
    except Exception as e:  # noqa: BLE001
        print("[cost] 적기 실패", str(e)[:150], flush=True)


def ai(resp, feature=None):
    """Claude 응답의 실제 토큰을 적는다. 캐시로 읽은 토큰은 값이 싸서 0.1배, 캐시에 쓴 토큰은 1.25배로 센다."""
    try:
        u = getattr(resp, "usage", None)
        if u is None:
            return
        g = lambda k: int(getattr(u, k, 0) or 0)  # noqa: E731
        inp = g("input_tokens") + round(g("cache_creation_input_tokens") * 1.25) + round(g("cache_read_input_tokens") * 0.1)
        f, uid = _context()
        add("ai", getattr(resp, "model", "") or "", feature or f, uid, in_tok=inp, out_tok=g("output_tokens"))
    except Exception as e:  # noqa: BLE001
        print("[cost] AI 적기 실패", str(e)[:150], flush=True)


def stt(seconds, feature, user_id="", course_id=""):
    """받아쓰기 시간(초). feature: lesson(수업) · meeting(회의) · caption_rt(자막 실시간 번역 연결)."""
    if seconds and seconds > 0:
        add("stt", STT_MODEL, feature, str(user_id or ""), course_id, calls=0, units=float(seconds))


def vision(feature="analyze"):
    """비드 인식 요청 1번."""
    f, uid = _context()
    add("vision", VISION_MODEL, feature, uid)


# ---- 저장 ----

def _start():
    global _thread
    if _thread is None and os.environ.get("SUPABASE_URL"):   # 시험(가짜 DB)에서는 돌리지 않는다
        _thread = threading.Thread(target=_loop, daemon=True)
        _thread.start()


def _loop():
    while True:
        time.sleep(FLUSH_S)
        try:
            if _buf:
                flush(force=False)
        except Exception as e:  # noqa: BLE001
            print("[cost] 저장 실패", str(e)[:200], flush=True)


def _course(uid):
    """사람의 과정(반). 여러 개면 그중 하나."""
    if not uid:
        return ""
    if uid not in _course_of:
        if len(_course_of) > 5000:
            _course_of.clear()
        try:   # user_courses 표에는 넣은 시각이 없다 → 과정 하나만 읽는다
            rows = store.select("user_courses", {"user_id": f"eq.{uid}", "select": "course_id", "limit": "1"})
        except Exception as e:  # noqa: BLE001  과정을 못 읽어도 비용 기록은 남긴다
            print("[cost] 과정 읽기 실패", str(e)[:150], flush=True)
            return ""
        _course_of[uid] = str(rows[0]["course_id"]) if rows else ""
    return _course_of[uid]


def _bump(table, where, vals):
    """표의 한 줄에 더한다 (없으면 새로)."""
    rows = store.select(table, {**{k: f"eq.{v}" for k, v in where.items()}, "select": "id," + ",".join(COLS), "limit": "1"})
    if rows:
        r = rows[0]
        store.patch(table, {"id": f"eq.{r['id']}"}, {"calls": int(r.get("calls") or 0) + vals[0], "in_tok": int(r.get("in_tok") or 0) + vals[1],
                                                     "out_tok": int(r.get("out_tok") or 0) + vals[2], "units": float(r.get("units") or 0) + vals[3]})
    else:
        store.insert_rows(table, {**where, **dict(zip(COLS, vals))}, returning=False)


def ensure_ready(force=True):
    """표가 있고 지난 기록을 옮겼는지 확인 (처음 한 번 옮긴다). 준비가 안 됐으면 False.
    표가 아직 없을 때 뒤에서 도는 저장은 5분에 한 번만 다시 확인한다 (화면을 열면 바로 확인)."""
    global _ready, _checked_at
    if _ready:
        return True
    if not force and time.time() - _checked_at < 300:
        return False
    _checked_at = time.time()
    try:
        st = store.get_setting("cost_log")
        store.select("usage_daily", {"select": "id", "limit": "1"})   # 표가 없으면 여기서 오류
        store.select("usage_monthly", {"select": "id", "limit": "1"})
    except Exception:  # noqa: BLE001
        return False
    if not isinstance(st, dict) or not st.get("since"):
        _backfill()
        store.insert_rows("app_settings", {"key": "cost_log", "value": {"since": today()}}, returning=False)
    _ready = True
    return True


def since():
    try:
        st = store.get_setting("cost_log")
    except Exception:  # noqa: BLE001
        st = None
    return st.get("since") if isinstance(st, dict) else None


def _day(iso):
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).astimezone(KST).date().isoformat()
    except ValueError:
        return None


def _backfill():
    """지난 기록에서 남아 있는 것만 옮긴다 (수업·회의 받아쓴 시간, 용접 리포트 토큰, 사진 분석 건수)."""
    agg: dict[tuple, list] = {}

    def put(day, kind, model, feature, uid, cid, calls=0, i=0, o=0, units=0.0):
        if not day:
            return
        v = agg.setdefault((day, kind, model, feature, str(uid or ""), str(cid or "")), [0, 0, 0, 0.0])
        v[0] += calls
        v[1] += i
        v[2] += o
        v[3] += units

    for r in store.select_all("lessons", {"select": "id,kind,teacher_id,course_id,seconds,started_at", "seconds": "gt.0", "order": "started_at.asc,id.asc"}):
        put(_day(r.get("started_at")), "stt", STT_MODEL, "meeting" if r.get("kind") == "meeting" else "lesson",
            r.get("teacher_id"), r.get("course_id"), units=float(r.get("seconds") or 0))
    for r in store.select_all("reports", {"select": "id,model,input_tokens,output_tokens,created_at,created_by,user_id", "order": "created_at.asc,id.asc"}):
        if r.get("input_tokens") or r.get("output_tokens"):
            uid = r.get("created_by") or r.get("user_id")
            put(_day(r.get("created_at")), "ai", r.get("model") or "claude-haiku-5-5", "report", uid, _course(str(uid)) if uid else "",
                calls=1, i=int(r.get("input_tokens") or 0), o=int(r.get("output_tokens") or 0))
    for r in store.select_all("submissions", {"select": "id,user_id,created_at", "order": "created_at.asc,id.asc"}):
        uid = r.get("user_id")
        put(_day(r.get("created_at")), "vision", VISION_MODEL, "analyze", uid, _course(str(uid)) if uid else "", calls=1)

    daily, monthly = [], {}
    for (day, kind, model, feature, uid, cid), v in agg.items():
        daily.append({"day": day, "kind": kind, "model": model, "feature": feature, "user_id": uid, "course_id": cid, **dict(zip(COLS, v))})
        m = monthly.setdefault((day[:7], kind, model, feature), [0, 0, 0, 0.0])
        for i in range(4):
            m[i] += v[i]
    for i in range(0, len(daily), 500):
        store.insert_rows("usage_daily", daily[i:i + 500], returning=False)
    rows = [{"month": k[0], "kind": k[1], "model": k[2], "feature": k[3], **dict(zip(COLS, v))} for k, v in monthly.items()]
    for i in range(0, len(rows), 500):
        store.insert_rows("usage_monthly", rows[i:i + 500], returning=False)


def flush(force=True):
    """메모리에 모은 것을 표에 더한다. 저장한 줄 수를 돌려준다."""
    with _flush_lock:
        if not ensure_ready(force):
            return 0
        with _lock:
            items = list(_buf.items())
            _buf.clear()
        done = 0
        monthly: dict[tuple, list] = {}
        for n, (key, v) in enumerate(items):
            day, kind, model, feature, uid, cid = key
            try:
                cid = cid or _course(uid)
                _bump("usage_daily", {"day": day, "kind": kind, "model": model, "feature": feature, "user_id": uid, "course_id": cid}, v)
            except Exception as e:  # noqa: BLE001
                print("[cost] 저장 실패", str(e)[:200], flush=True)
                with _lock:   # 못 쓴 것은 다시 넣어 둔다
                    for k2, v2 in items[n:]:
                        cur = _buf.setdefault(k2, [0, 0, 0, 0.0])
                        for i in range(4):
                            cur[i] += v2[i]
                break
            m = monthly.setdefault((day[:7], kind, model, feature), [0, 0, 0, 0.0])
            for i in range(4):
                m[i] += v[i]
            done += 1
        for (month, kind, model, feature), v in monthly.items():
            try:
                _bump("usage_monthly", {"month": month, "kind": kind, "model": model, "feature": feature}, v)
            except Exception as e:  # noqa: BLE001
                print("[cost] 한 달치 저장 실패", str(e)[:200], flush=True)
    if done:
        for fn in after_flush:
            try:
                fn()
            except Exception as e:  # noqa: BLE001
                print("[cost] 알림 확인 실패", str(e)[:150], flush=True)
    return done
