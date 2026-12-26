"""수업 듣기 웰디 1번: 받아쓰기와 수업 기록 (설치용 앱 4단계, 박사 승인 2026-12-04).

- 교사 휴대폰이 마이크 소리를 받아쓰기 서비스(Soniox)로 바로 보내고, 돌아온 글자를 문장 단위로 여기에 올린다.
  서버는 소리를 받지 않는다. 녹음은 어디에도 올리지 않고 글자만 저장한다 (보관 기간 예시 30일).
  (화면을 꺼도 듣기 위해 수업 중 교사 휴대폰에만 임시 녹음이 생기고, 수업이 끝나면 앱이 바로 지운다.)
- 서버가 하는 일: 수업 시작·끝, 받아쓰기 임시 열쇠 발급(진짜 키 SONIOX_API_KEY 는 서버에만), 글자 저장,
  용접 용어 사전(받아쓰기가 용어를 잘 알아듣게), 관리자 설정(켜기/끄기·보관 기간·반마다 한 달 시간 한도).
- 실시간 번역 자막(나중 단계)은 여기 lesson_lines 에 올라오는 글자를 그대로 받아 번역하면 된다:
  GET /lessons/{id}/lines?after=번호 로 새 글자만 가져갈 수 있게 해 두었다.
"""
import os
import re
import threading
from datetime import datetime, timedelta, timezone

import requests
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

import accounts
import manage
import costlog
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
SONIOX_KEY_URL = "https://api.soniox.com/v1/auth/temporary-api-key"
WS_URL = "wss://stt-rt.soniox.com/transcribe-websocket"
MODEL = "stt-rt-v6"
# 보관 기간·한도는 예시 값 (관리자가 바꾼다)
DEFAULT = {"on": True, "keep_days": 30, "month_hours": 150, "terms": "", "summary": True, "caption": True, "caption_rt": 5, "caption_phone": True,
           "quiz": True, "quiz_counts": {"ox": 2, "mc": 3, "word": 0, "short": 0}, "report": True, "full": True}  # 복습 문제 개수는 예시 값
STALE_S = 180  # 이만큼 글자·신호가 없으면 듣는 중이 아닌 것으로 본다 (앱이 꺼졌을 때)
MAX_LINE = 2000
MAX_BATCH = 200
# 받아쓰기 서비스에 미리 알려 주는 기본 용접 용어 (교재 목차 제목·관리자가 넣은 말과 합친다)
BASE_TERMS = [
    "웰디", "헤이 웰디", "아크", "열원", "모재", "용가재", "용접봉", "용접 와이어", "입열량", "용입", "용융지", "용착 금속",
    "비드", "비드 폭", "덧살", "루트", "루트 간격", "루트면", "개선각", "개선면", "이면 비드", "패스", "층간 온도", "예열", "후열",
    "극성", "정극성", "역극성", "직류", "교류", "전류", "전압", "아크 길이", "아크 쏠림", "핀치 효과", "스패터", "슬래그", "플럭스",
    "피복 아크 용접", "가스 메탈 아크 용접", "플럭스 코어드 아크 용접", "서브머지드 아크 용접", "티그 용접", "미그 용접",
    "보호 가스", "이산화탄소", "아르곤", "텅스텐", "토치", "위빙", "운봉", "전진법", "후진법", "가접", "맞대기 용접", "필렛 용접",
    "각장", "목두께", "언더컷", "오버랩", "기공", "균열", "용입 불량", "융합 불량", "크레이터", "열영향부", "잔류 응력", "변형",
    "결정립", "탄소 당량", "비파괴 검사", "방사선 투과 검사", "초음파 탐상", "자분 탐상", "침투 탐상", "선급", "용접 절차서",
    "아래보기", "수평", "수직", "위보기", "평판", "배관", "조선소", "블록", "선체", "피뢰침",
]
# 말 사이 군말: 저장할 때 뺀다
FILLER_RE = re.compile(r"(?<![가-힣A-Za-z])(어+|음+|으음|에+|그+)\s*[,，]\s*")
END_MARK_RE = re.compile(r"<[a-z_]+>")

_http = requests.Session()
_clean_lock = threading.Lock()
_cleaned_day = [""]


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def settings():
    return accounts._setting("lessons", DEFAULT)


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _can_teach(user, course_id):
    return user["role"] == "admin" or (user["role"] == "teacher" and course_id in manage.course_ids_of(user["id"]))


def clean_text(s):
    """받아쓴 글자에서 끝 표시(<end>)와 군말("어,")을 빼고 다듬는다."""
    s = END_MARK_RE.sub(" ", s or "")
    s = FILLER_RE.sub("", " " + s)
    return re.sub(r"\s+", " ", s).strip()[:MAX_LINE]


# ---- 용접 용어 사전 ----

def _book_terms():
    """준비된 교재들의 목차 제목 (편·장 이름, ★ 기본 교재 먼저)."""
    try:
        rows = store.select("textbooks", {"status": "eq.ready", "select": "toc,is_current", "order": "is_current.desc,created_at.asc"})
    except Exception:  # noqa: BLE001
        return []
    out = []
    for part in [p for r in rows for p in (r.get("toc") or [])]:
        for item in [part, *(part.get("chapters") or [])]:
            t = re.sub(r"^\s*(제?\s*\d+\s*[편장절.]?|[IVX]+\.)\s*", "", str(item.get("title") or "")).strip()
            if 2 <= len(t) <= 30:
                out.append(t)
    return out


def terms(limit=6000):
    import glossary
    extra = [t.strip() for t in re.split(r"[,\n]", settings().get("terms") or "") if t.strip()]
    seen, out, size = set(), [], 0
    for t in [*extra, *glossary.ko_terms(), *BASE_TERMS, *_book_terms()]:
        t = t[:40]
        if t in seen or size + len(t) > limit:  # 받아쓰기 서비스가 받는 글자 수 안에서
            continue
        seen.add(t)
        out.append(t)
        size += len(t) + 1
    return out


# ---- 받아쓰기 임시 열쇠 ----

def _stt(lang="ko", tr="", tr_app="", row=None):
    """tr = 실시간 번역할 언어 (받아쓰기 서비스의 언어 이름, 교실 화면 자막용). 연결 하나에 언어 하나만 된다.
    row 가 회의면 회의에 맞는 설명과 참석자 이름을 받아쓰기 서비스에 알려 준다."""
    key = os.environ.get("SONIOX_API_KEY")
    if not key:
        _err(503, "lesson_no_key")
    try:
        r = _http.post(SONIOX_KEY_URL, headers={"Authorization": f"Bearer {key}"},
                       json={"usage_type": "transcribe_websocket", "expires_in_seconds": 300}, timeout=15)
    except requests.RequestException:
        _err(502, "lesson_stt_down")
    if r.status_code == 402 or "balance" in r.text.lower():
        _err(502, "lesson_stt_balance")
    if r.status_code in (401, 403):  # 서버에 넣은 받아쓰기 키가 틀렸거나 막혔다
        _err(502, "lesson_stt_auth")
    if r.status_code != 200 and r.status_code != 201:
        _err(502, "lesson_stt_down")
    temp = (r.json() or {}).get("api_key")
    if not temp:
        _err(502, "lesson_stt_down")
    # 연결 방식 (Soniox 2027-01-15 변경): 앱은 임시 열쇠(key)를 연결을 열 때 함께 보내고, 첫 메시지(config)에는 넣지 않는다.
    # config 의 api_key 는 아직 업데이트를 안 받은 휴대폰(옛 방식)을 위해 2027-01-15 까지만 남긴다. 그 뒤에 뺀다.
    out = {
        "url": WS_URL,
        "key": temp,
        "config": {
            "api_key": temp,
            "model": MODEL,
            "audio_format": "pcm_s16le",
            "sample_rate": 16000,
            "num_channels": 1,
            "language_hints": [lang if lang in ("ko", "en", "vi", "th", "id", "es", "uz") else "ko"],
            "enable_speaker_diarization": True,
            "enable_endpoint_detection": True,
            "context": {"general": [{"key": "domain", "value": "용접 이론·실습 수업 (조선소 기술교육원)"}], "terms": terms()},
        },
    }
    if row and row.get("kind") == "meeting":
        names = [n.strip()[:20] for n in re.split(r"[,\n]", row.get("attendees") or "") if n.strip()][:30]
        import meeting_words
        words = [w for w in meeting_words.terms() if w not in names]  # 회의 단어장의 맞는 말 (많이 고친 것부터)
        out["config"]["context"] = {"general": [{"key": "domain", "value": "조선소 용접 기술교육원 교직원 회의"}],
                                    "terms": [*names, *words[:150], *[t for t in terms(3500) if t not in names and t not in words]]}
    lesson_words = []
    if not row or row.get("kind") != "meeting":
        # 수업에서 고친 말(단어장의 맞는 말)도 다음 수업 받아쓰기에 미리 알려 준다 (박사 승인 2026-12-22)
        import meeting_words
        try:
            lesson_words = meeting_words.terms(100)
        except Exception:  # noqa: BLE001 - 단어장을 못 읽어도 수업은 시작한다
            lesson_words = []
        if lesson_words:
            out["config"]["context"]["terms"] = [*lesson_words, *[t for t in terms(5000) if t not in lesson_words]]
    if tr:
        import glossary
        out["config"]["translation"] = {"type": "one_way", "target_language": tr}
        # 용어집: 이 언어로 옮길 말을 알려 준다. 서비스가 받는 길이(8000 토큰) 안에 들도록 용어 목록을 줄인다.
        pairs = glossary.pairs(tr_app or tr)
        if pairs:
            out["config"]["context"]["terms"] = [*lesson_words[:60], *[t for t in terms(2400 if lesson_words else 3000) if t not in lesson_words]]
            out["config"]["context"]["translation_terms"] = pairs
    return out


# ---- 수업 ----

def _month_start(now=None):
    k = (now or _now()).astimezone(KST)
    return k.replace(day=1, hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)


def _month_used(course_id):
    rows = store.select("lessons", {"course_id": f"eq.{course_id}", "kind": "eq.lesson", "started_at": f"gte.{_month_start().isoformat()}",
                                    "select": "seconds"})
    return sum(int(r.get("seconds") or 0) for r in rows)


def _is_live(row, now=None):
    if row.get("status") != "live":
        return False
    last = row.get("last_at") or row.get("started_at")
    try:
        at = datetime.fromisoformat(str(last).replace("Z", "+00:00"))
    except ValueError:
        return False
    return ((now or _now()) - at).total_seconds() < STALE_S


def _cleanup():
    """보관 기간이 지난 수업 기록 지우기 (하루에 한 번, 수업을 시작할 때)."""
    day = _now().date().isoformat()
    with _clean_lock:
        if _cleaned_day[0] == day:
            return
        _cleaned_day[0] = day
    keep = max(1, int(settings().get("keep_days") or DEFAULT["keep_days"]))
    try:
        store.delete("lessons", {"kind": "eq.lesson", "started_at": f"lt.{(_now() - timedelta(days=keep)).isoformat()}"})
    except Exception:  # noqa: BLE001
        pass


def _get(lesson_id):
    rows = store.select("lessons", {"id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    if not rows:
        _err(404, "lesson_not_found")
    return rows[0]


def _mine(lesson_id, user):
    row = _get(lesson_id)
    if row.get("kind") == "meeting":  # 회의는 연 사람만
        if row.get("teacher_id") != user["id"]:
            _err(403, "forbidden")
        return row
    if not _can_teach(user, row["course_id"]):
        _err(403, "forbidden")
    return row


def _out(row, names=None):
    return {"id": row["id"], "kind": row.get("kind") or "lesson", "course_id": row.get("course_id"),
            "course_name": (names or {}).get(row.get("course_id"), ""),
            "teacher_id": row.get("teacher_id"), "started_at": row.get("started_at"), "ended_at": row.get("ended_at"),
            "seconds": int(row.get("seconds") or 0), "lines": int(row.get("line_count") or 0),
            "live": _is_live(row)}


def _course_names(ids):
    ids = [i for i in set(ids) if i]
    if not ids:
        return {}
    rows = store.select("courses", {"id": f"in.({','.join(ids)})", "select": "id,name"})
    return {r["id"]: r["name"] for r in rows}


@router.get("/lessons/config")
def config(user=Depends(accounts.current_user)):
    """교사 화면: 수업 듣기를 쓸 수 있는지, 맡은 반, 반마다 이번 달 남은 시간, 지금 듣는 중인 내 수업."""
    s = settings()
    if user["role"] not in ("teacher", "admin"):
        return {"on": bool(s["on"]), "can": False, "courses": [], "active": None}
    if user["role"] == "admin":
        courses = store.select("courses", {"active": "eq.true", "select": "id,name", "order": "sort.asc,name.asc"})
    else:
        ids = manage.course_ids_of(user["id"])
        courses = store.select("courses", {"id": f"in.({','.join(ids)})", "active": "eq.true", "select": "id,name",
                                           "order": "sort.asc,name.asc"}) if ids else []
    limit = int(s.get("month_hours") or 0) * 3600
    out = []
    for c in courses:
        used = _month_used(c["id"])
        out.append({"id": c["id"], "name": c["name"], "used_s": used, "left_s": max(0, limit - used) if limit else None})
    live = store.select("lessons", {"teacher_id": f"eq.{user['id']}", "status": "eq.live", "kind": "eq.lesson", "select": "*",
                                    "order": "started_at.desc", "limit": "1"})
    names = {c["id"]: c["name"] for c in courses}
    return {"on": bool(s["on"]), "can": True, "courses": out, "keep_days": int(s["keep_days"]),
            "summary": bool(s.get("summary", True)), "caption": bool(s.get("caption", True)),
            "quiz": bool(s.get("summary", True)) and bool(s.get("quiz", True)),
            "report": bool(s.get("report", True)),
            "active": _out(live[0], names) if live else None}


class StartBody(BaseModel):
    course_id: str
    lang: str = "ko"


@router.post("/lessons/start")
def start(body: StartBody, user=Depends(accounts.current_user)):
    s = settings()
    if not s["on"]:
        _err(403, "lesson_off")
    if not _can_teach(user, body.course_id):
        _err(403, "forbidden")
    limit = int(s.get("month_hours") or 0) * 3600
    if limit and _month_used(body.course_id) >= limit:
        _err(403, "lesson_month_limit", hours=int(s["month_hours"]))
    _cleanup()
    stt = _stt(body.lang)  # 열쇠를 못 받으면 수업을 만들지 않는다
    now = _now().isoformat()
    # 이 반에서 듣던 수업이 남아 있으면 끝낸다 (앱이 꺼졌던 수업, 같은 교사가 다시 시작)
    for old in store.select("lessons", {"course_id": f"eq.{body.course_id}", "status": "eq.live", "select": "*"}):
        if old.get("teacher_id") != user["id"] and _is_live(old):
            _err(409, "lesson_busy")
        store.patch("lessons", {"id": f"eq.{old['id']}"}, {"status": "ended", "ended_at": old.get("last_at") or now})
    row = store.insert_rows("lessons", {"course_id": body.course_id, "teacher_id": user["id"], "started_at": now,
                                        "last_at": now, "seconds": 0, "line_count": 0, "status": "live"})[0]
    return {"lesson": _out(row, _course_names([body.course_id])), "stt": stt}


class KeyBody(BaseModel):
    lang: str = "ko"
    tr: str = ""    # 실시간 번역할 언어 (앱 언어 이름: en, vi, th, fil, id, es)


@router.post("/lessons/{lesson_id}/key")
def new_key(lesson_id: str, body: KeyBody, user=Depends(accounts.current_user)):
    """받아쓰기 연결이 끊겨 다시 이을 때 새 임시 열쇠."""
    row = _mine(lesson_id, user)
    if row.get("status") != "live":
        _err(409, "lesson_ended")
    import caption
    if body.tr and body.tr not in caption.RT_LANGS:
        _err(400, "caption_bad_lang")
    if row.get("kind") == "meeting":
        return {"stt": _stt(body.lang, row=row)}
    return {"stt": _stt(body.lang, caption.RT_LANGS.get(body.tr, ""), body.tr)}


class Line(BaseModel):
    seq: int
    at_s: int = 0
    speaker: str = ""
    text: str
    unsure: list[str] = []  # 회의·수업: 받아쓰기 서비스가 자신 없다고 한 단어 (화면에 점선 표시)


class LinesBody(BaseModel):
    lines: list[Line] = []
    seconds: int = 0


@router.post("/lessons/{lesson_id}/lines")
def add_lines(lesson_id: str, body: LinesBody, user=Depends(accounts.current_user)):
    """받아쓴 문장 올리기 (10초쯤마다). 문장이 없어도 '듣는 중' 신호와 들은 시간을 올린다.
    같은 번호(seq)를 다시 올리면 덮어쓴다 (인터넷이 끊겼다 다시 보낼 때 겹치지 않게)."""
    row = _mine(lesson_id, user)
    if row.get("status") != "live":
        _err(409, "lesson_ended")
    if len(body.lines) > MAX_BATCH:
        _err(400, "too_many")
    rows = []
    for ln in body.lines:
        text = clean_text(ln.text)
        if not text or ln.seq < 0:
            continue
        r = {"lesson_id": lesson_id, "seq": ln.seq, "at_s": max(0, ln.at_s), "speaker": (ln.speaker or "")[:8], "text": text}
        r["unsure"] = [w for w in dict.fromkeys(str(x).strip()[:30] for x in ln.unsure) if w][:20]  # 회의·수업 모두 (수업 2026-12-22)
        rows.append(r)
    if rows:
        store.upsert("lesson_lines", rows, "lesson_id,seq")
    top = max([int(row.get("line_count") or 0), *[r["seq"] + 1 for r in rows]])
    seconds = max(int(row.get("seconds") or 0), min(int(body.seconds or 0), 24 * 3600))
    _cost(row, seconds)
    store.patch("lessons", {"id": f"eq.{lesson_id}"},
                {"last_at": _now().isoformat(), "seconds": seconds, "line_count": top})
    if row.get("kind") == "meeting":
        import meetings
        return {"saved": len(rows), "over": meetings.over_limit(user["id"])}
    limit = int(settings().get("month_hours") or 0) * 3600
    over = bool(limit) and _month_used(row["course_id"]) >= limit
    return {"saved": len(rows), "over": over}


def _cost(row, seconds):
    """받아쓴 시간이 늘어난 만큼 비용 기록에 적는다 (관리자 비용 사용 화면)."""
    costlog.stt(seconds - int(row.get("seconds") or 0), "meeting" if row.get("kind") == "meeting" else "lesson",
                row.get("teacher_id"), row.get("course_id"))


class EndBody(BaseModel):
    seconds: int = 0


@router.post("/lessons/{lesson_id}/end")
def end(lesson_id: str, body: EndBody, user=Depends(accounts.current_user)):
    row = _mine(lesson_id, user)
    seconds = max(int(row.get("seconds") or 0), min(int(body.seconds or 0), 24 * 3600))
    if row.get("status") == "live":
        _cost(row, seconds)
        now = _now().isoformat()
        store.patch("lessons", {"id": f"eq.{lesson_id}"}, {"status": "ended", "ended_at": now, "seconds": seconds})
        row = {**row, "status": "ended", "ended_at": now, "seconds": seconds}
    if row.get("kind") != "meeting":
        import caption
        caption.end_lesson(lesson_id)
    return _out(row, _course_names([row.get("course_id")]))


def _marks_of(rows):
    """지난 수업 목록에 붙일 표시: 요약을 만들었는지·보냈는지, 헷갈린 것 보고를 만들었는지."""
    ids = [r["id"] for r in rows]
    out = {i: {"summary": None, "report": False} for i in ids}
    if not ids:
        return out
    flt = f"in.({','.join(ids)})"
    try:
        for s in store.select("lesson_summaries", {"lesson_id": flt, "select": "lesson_id,status"}):
            out[s["lesson_id"]]["summary"] = "sent" if s.get("status") == "sent" else "draft"
        for s in store.select("lesson_reports", {"lesson_id": flt, "select": "lesson_id"}):
            out[s["lesson_id"]]["report"] = True
    except Exception as e:  # noqa: BLE001
        print("[lesson] 표시 못 읽음", str(e)[:150], flush=True)
    return out


@router.get("/lessons")
def list_lessons(course_id: str = "", user=Depends(accounts.current_user)):
    """지난 수업 (맡은 반만, 새 것부터 50개)."""
    if user["role"] not in ("teacher", "admin"):
        _err(403, "forbidden")
    params = {"select": "*", "kind": "eq.lesson", "order": "started_at.desc", "limit": "50"}
    if course_id:
        if not _can_teach(user, course_id):
            _err(403, "forbidden")
        params["course_id"] = f"eq.{course_id}"
    elif user["role"] == "teacher":
        ids = manage.course_ids_of(user["id"])
        if not ids:
            return {"lessons": [], "keep_days": int(settings()["keep_days"])}
        params["course_id"] = f"in.({','.join(ids)})"
    rows = store.select("lessons", params)
    names = _course_names([r["course_id"] for r in rows])
    marks = _marks_of(rows)
    return {"lessons": [{**_out(r, names), **marks[r["id"]]} for r in rows], "keep_days": int(settings()["keep_days"])}


@router.get("/lessons/live-now")
def live_now(user=Depends(accounts.current_user)):
    """교육생 홈: 지금 우리 반 수업을 웰디가 듣고 있는지."""
    ids = manage.course_ids_of(user["id"])
    if not ids:
        return {"live": False}
    rows = store.select("lessons", {"course_id": f"in.({','.join(ids)})", "status": "eq.live",
                                    "select": "id,course_id,status,started_at,last_at"})
    rows = [r for r in rows if _is_live(r)]
    if not rows:
        return {"live": False}
    return {"live": True, "course_name": _course_names([rows[0]["course_id"]]).get(rows[0]["course_id"], "")}


@router.get("/lessons/{lesson_id}")
def get_lesson(lesson_id: str, user=Depends(accounts.current_user)):
    row = _mine(lesson_id, user)
    lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "select": "seq,at_s,speaker,text,orig_text,unsure",
                                              "order": "seq.asc"})
    return {"lesson": _out(row, _course_names([row.get("course_id")])), "lines": lines}


@router.get("/lessons/{lesson_id}/lines")
def get_lines(lesson_id: str, after: int = Query(-1), user=Depends(accounts.current_user)):
    """새로 올라온 글자만 (나중에 실시간 번역 자막이 이걸 받아 쓴다)."""
    row = _mine(lesson_id, user)
    lines = store.select("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "seq": f"gt.{int(after)}",
                                          "select": "seq,at_s,speaker,text", "order": "seq.asc", "limit": "500"})
    return {"lines": lines, "live": _is_live(row)}


@router.delete("/lessons/{lesson_id}")
def delete_lesson(lesson_id: str, user=Depends(accounts.current_user)):
    row = _mine(lesson_id, user)
    if user["role"] != "admin" and row.get("teacher_id") != user["id"]:
        _err(403, "forbidden")
    store.delete("lessons", {"id": f"eq.{lesson_id}"})
    return {"ok": True}


# ---- 관리자 설정 ----

class LessonSettings(BaseModel):
    on: bool = True
    summary: bool = True
    keep_days: int = 30
    month_hours: int = 150
    terms: str = ""
    caption: bool = True    # 교실 화면 자막
    caption_rt: int = 5     # 실시간으로 번역할 언어 수 (넘는 언어는 문장마다 번역)
    caption_phone: bool = True  # 교육생 휴대폰 자막
    quiz: bool = True           # 수업 요약 복습 문제
    quiz_ox: int = 2            # 처음 만들 때 종류별 개수 (교사가 수업마다 바꿀 수 있다)
    quiz_mc: int = 3
    quiz_word: int = 0
    quiz_short: int = 0
    report: bool = True         # 교사용 헷갈린 것 보고
    full: bool = True           # 교사용 수업 정리본 (박사 2026-12-22)


@router.get("/manage/lessons")
def get_settings(user=Depends(_need_admin)):
    import lesson_quiz
    s = settings()
    since = _month_start().isoformat()
    rows = store.select("lessons", {"started_at": f"gte.{since}", "kind": "eq.lesson", "select": "seconds"})
    return {"on": bool(s["on"]), "summary": bool(s.get("summary", True)), "keep_days": int(s["keep_days"]),
            "month_hours": int(s["month_hours"]),
            "caption": bool(s.get("caption", True)), "caption_rt": int(s.get("caption_rt", 5)),
            "caption_phone": bool(s.get("caption_phone", True)),
            "report": bool(s.get("report", True)), "full": bool(s.get("full", True)),
            "quiz": bool(s.get("quiz", True)), **{f"quiz_{k}": v for k, v in lesson_quiz.default_counts().items()},
            "quiz_max": lesson_quiz.KIND_MAX, "quiz_total_max": lesson_quiz.TOTAL_MAX,
            "terms": s.get("terms") or "", "has_key": bool(os.environ.get("SONIOX_API_KEY")),
            "month_used_s": sum(int(r.get("seconds") or 0) for r in rows), "month_lessons": len(rows),
            "base_terms": len(BASE_TERMS), "book_terms": len(_book_terms())}


@router.put("/manage/lessons")
def put_settings(body: LessonSettings, user=Depends(_need_admin)):
    import lesson_quiz
    if not 1 <= body.keep_days <= 365:
        _err(400, "lesson_bad_days")
    if not 0 <= body.month_hours <= 744:
        _err(400, "lesson_bad_hours")
    if not 0 <= body.caption_rt <= 5:
        _err(400, "lesson_bad_caption")
    value = {"on": body.on, "summary": body.summary, "keep_days": body.keep_days, "month_hours": body.month_hours, "terms": body.terms.strip()[:3000],
             "caption": body.caption, "caption_rt": body.caption_rt, "caption_phone": body.caption_phone, "quiz": body.quiz, "report": body.report, "full": body.full,
             "quiz_counts": lesson_quiz.clean_counts({"ox": body.quiz_ox, "mc": body.quiz_mc, "word": body.quiz_word, "short": body.quiz_short})}
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.lessons", "select": "key"}):
        store.patch("app_settings", {"key": "eq.lessons"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "lessons", "value": value}, returning=False)
    return value


# ---- 수업 듣기 웰디 2번: 수업 요약과 보내기 ----
# 수업이 끝나면 받아쓴 글로 요약(핵심·질문과 답·용어)을 만들고, 교사가 고친 뒤 보내면 교육생이 자기 언어로 본다.
# 요약은 수업 기록(30일 뒤 지움)과 따로 남는다. 번역은 교육생이 처음 열 때 언어별로 한 번 만들어 저장한다.

SUM_SYSTEM = """You summarize one welding class for trainees at a shipyard technical training center, from its speech-to-text transcript.
The transcript is automatic, so it may have recognition mistakes; fix obvious ones from context, and never invent content that was not said.
Write in plain, short Korean sentences (many trainees are foreign workers). Skip greetings, attendance, jokes and small talk.
Reply with ONLY this JSON object:
{"title":"수업 주제 (20자 안팎)","points":["핵심 내용 한 문장", "..."],"qa":[{"q":"수업 중 나온 질문","a":"그 답"}],"terms":[{"term":"용어","meaning":"쉬운 뜻 한 문장"}]}
- points: 3 to 8 items, the things a trainee must remember, in class order.
- qa: only questions actually asked in class and their answers (0 to 6). Empty list if none.
- terms: welding terms explained or used importantly in class (0 to 8)."""
SUM_TR_SYSTEM = """Translate this welding class summary for a foreign welding trainee from Korean into {lang}.
Keep it plain and short. Keep technical abbreviations (GTAW, SMAW, HAZ...) and numbers/units as they are.
For each term, keep the original Korean term and add the translation in parentheses, e.g. "용가재 (filler metal)".
Input and output have the same JSON shape. Reply with ONLY the JSON object."""
SUM_MAX_INPUT = 120000
MIN_LINES = 3
_sum_locks = {}
_sum_guard = threading.Lock()


def _sum_lock(key):
    with _sum_guard:
        return _sum_locks.setdefault(key, threading.Lock())


def _clean_content(d):
    """AI 답·교사가 고친 글을 같은 모양으로 다듬는다."""
    d = d if isinstance(d, dict) else {}
    txt = lambda v, n: re.sub(r"\s+", " ", str(v or "")).strip()[:n]
    points = [p for p in (txt(x, 400) for x in (d.get("points") or []) if not isinstance(x, (dict, list))) if p][:12]
    qa = [{"q": txt(x.get("q"), 300), "a": txt(x.get("a"), 600)} for x in (d.get("qa") or []) if isinstance(x, dict)]
    terms = [{"term": txt(x.get("term"), 80), "meaning": txt(x.get("meaning"), 300)} for x in (d.get("terms") or []) if isinstance(x, dict)]
    return {"points": points, "qa": [x for x in qa if x["q"] and x["a"]][:10],
            "terms": [x for x in terms if x["term"] and x["meaning"]][:12]}


def _sum_out(row, names=None, content=None, lang="ko", translated=False):
    c = content or row.get("content") or {}
    return {"id": row["id"], "lesson_id": row.get("lesson_id"), "course_id": row["course_id"],
            "course_name": (names or {}).get(row["course_id"], ""), "lesson_at": row.get("lesson_at"),
            "title": c.get("title") or row.get("title") or "", "points": c.get("points") or [], "qa": c.get("qa") or [],
            "terms": c.get("terms") or [], "status": row.get("status"), "sent_at": row.get("sent_at"),
            "lang": lang, "translated": translated}


def _summary(sid):
    rows = store.select("lesson_summaries", {"id": f"eq.{sid}", "select": "*", "limit": "1"})
    if not rows:
        _err(404, "lesson_not_found")
    return rows[0]


def _my_summary(sid, user):
    row = _summary(sid)
    if not _can_teach(user, row["course_id"]):
        _err(403, "forbidden")
    return row


def _make_summary(lesson_id):
    import daily
    import report
    lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "select": "seq,speaker,text", "order": "seq.asc"})
    if len(lines) < MIN_LINES:
        _err(400, "lesson_short")
    text, prev = [], None
    for ln in lines:
        mark = f"[말하는 사람 {ln['speaker']}] " if ln.get("speaker") and ln["speaker"] != prev else ""
        prev = ln.get("speaker") or prev
        text.append(mark + ln["text"])
    body = "\n".join(text)
    if len(body) > SUM_MAX_INPUT:  # 아주 긴 수업: 앞뒤를 남기고 가운데를 줄인다
        half = SUM_MAX_INPUT // 2
        body = body[:half] + "\n(…중간 생략…)\n" + body[-half:]
    try:
        out = daily._ask(report.model_name(), SUM_SYSTEM, body, 3000, timeout=120)
    except RuntimeError as e:
        print("[lesson] 요약 실패", str(e)[:200], flush=True)
        _err(502, "lesson_ai_failed")
    content = _clean_content(out)
    if not content["points"]:
        _err(502, "lesson_ai_failed")
    return re.sub(r"\s+", " ", str(out.get("title") or "")).strip()[:60], content


@router.get("/lessons/{lesson_id}/summary")
def get_lesson_summary(lesson_id: str, user=Depends(accounts.current_user)):
    row = _mine(lesson_id, user)
    rows = store.select("lesson_summaries", {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
    return {"summary": _sum_out(rows[0], _course_names([row["course_id"]])) if rows else None,
            "on": bool(settings().get("summary", True))}


@router.post("/lessons/{lesson_id}/summary")
def make_lesson_summary(lesson_id: str, user=Depends(accounts.current_user)):
    """받아쓴 글로 요약 만들기 (이미 있으면 다시 만든다. 보낸 요약은 다시 만들지 않는다)."""
    row = _mine(lesson_id, user)
    if not settings().get("summary", True):
        _err(403, "lesson_summary_off")
    if row.get("status") == "live" and _is_live(row):
        _err(409, "lesson_busy")
    with _sum_lock(lesson_id):
        old = store.select("lesson_summaries", {"lesson_id": f"eq.{lesson_id}", "select": "*", "limit": "1"})
        if old and old[0].get("status") == "sent":
            _err(409, "lesson_summary_sent")
        title, content = _make_summary(lesson_id)
        now = _now().isoformat()
        if old:
            store.patch("lesson_summaries", {"id": f"eq.{old[0]['id']}"},
                        {"title": title, "content": content, "translations": {}, "updated_at": now})
            out = {**old[0], "title": title, "content": content}
        else:
            out = store.insert_rows("lesson_summaries", {
                "lesson_id": lesson_id, "course_id": row["course_id"], "teacher_id": user["id"],
                "lesson_at": row.get("started_at"), "title": title, "content": content, "translations": {},
                "status": "draft"})[0]
    import lesson_quiz
    lesson_quiz.auto_make(out)   # 복습 문제도 같이 (꺼져 있거나 실패해도 요약은 그대로)
    return _sum_out(out, _course_names([row["course_id"]]))


class QA(BaseModel):
    q: str = ""
    a: str = ""


class Term(BaseModel):
    term: str = ""
    meaning: str = ""


class SummaryBody(BaseModel):
    title: str = ""
    points: list[str] = []
    qa: list[QA] = []
    terms: list[Term] = []


@router.put("/lesson-summaries/{sid}")
def edit_summary(sid: str, body: SummaryBody, user=Depends(accounts.current_user)):
    """교사가 요약 고치기. 고치면 번역은 지우고 다음에 열 때 다시 만든다."""
    row = _my_summary(sid, user)
    content = _clean_content(body.model_dump())
    title = re.sub(r"\s+", " ", body.title).strip()[:60]
    if not title or not content["points"]:
        _err(400, "lesson_summary_empty")
    store.patch("lesson_summaries", {"id": f"eq.{sid}"},
                {"title": title, "content": content, "translations": {}, "updated_at": _now().isoformat()})
    return _sum_out({**row, "title": title, "content": content}, _course_names([row["course_id"]]))


@router.post("/lesson-summaries/{sid}/send")
def send_summary(sid: str, user=Depends(accounts.current_user)):
    """교육생에게 보내기: 이론 탭 '수업 요약'에 보이고 휴대폰 알림이 간다."""
    row = _my_summary(sid, user)
    first = row.get("status") != "sent"
    if first:
        now = _now().isoformat()
        store.patch("lesson_summaries", {"id": f"eq.{sid}"}, {"status": "sent", "sent_at": now})
        row = {**row, "status": "sent", "sent_at": now}
        try:
            import push
            students, _ = manage._students_of(row["course_id"])
            name = row.get("title") or ""
            n = 0
            try:
                n = len(store.select("lesson_quiz_questions", {"summary_id": f"eq.{sid}", "select": "id", "limit": "50"}))
                name += f" (+ Quiz {n})" if n else ""
            except Exception:  # noqa: BLE001
                pass
            ids = [s["id"] for s in students if s.get("status") == "active"]
            push.send(ids, "lesson_summary", name=name, data={"id": sid})
            import inbox
            inbox.add(ids, "lesson_summary", sid, row.get("title") or "", {"quiz": n})
        except Exception as e:  # noqa: BLE001
            print("[lesson] 알림 실패", str(e)[:150], flush=True)
    return _sum_out(row, _course_names([row["course_id"]]))


@router.delete("/lesson-summaries/{sid}")
def delete_summary(sid: str, user=Depends(accounts.current_user)):
    _my_summary(sid, user)
    store.delete("lesson_summaries", {"id": f"eq.{sid}"})
    return {"ok": True}


@router.get("/lesson-summaries")
def list_summaries(user=Depends(accounts.current_user)):
    """수업 요약 목록 (새 것부터 60개). 교육생은 보낸 것만, 교사·관리자는 아직 안 보낸 것도."""
    params = {"select": "id,lesson_id,course_id,lesson_at,title,status,sent_at", "order": "lesson_at.desc", "limit": "60"}
    teach = user["role"] in ("teacher", "admin")
    if user["role"] != "admin":
        ids = manage.course_ids_of(user["id"])
        if not ids:
            return {"summaries": []}
        params["course_id"] = f"in.({','.join(ids)})"
    if not teach:
        params["status"] = "eq.sent"
    rows = store.select("lesson_summaries", params)
    names = _course_names([r["course_id"] for r in rows])
    return {"summaries": [{"id": r["id"], "lesson_id": r.get("lesson_id"), "course_name": names.get(r["course_id"], ""),
                           "lesson_at": r.get("lesson_at"), "title": r.get("title") or "", "status": r.get("status"),
                           "sent_at": r.get("sent_at")} for r in rows]}


def _translated(row, lang):
    """요약을 그 언어로 (없으면 한 번 만들어 저장). 실패하면 None → 한국어 그대로."""
    import daily
    import json
    import report
    got = (row.get("translations") or {}).get(lang)
    if got:
        return got
    with _sum_lock((row["id"], lang)):
        fresh = _summary(row["id"])
        got = (fresh.get("translations") or {}).get(lang)
        if got:
            return got
        src = {"title": fresh.get("title") or "", **(fresh.get("content") or {})}
        try:
            import glossary
            text = json.dumps(src, ensure_ascii=False)
            out = daily._ask(report.model_name(), SUM_TR_SYSTEM.format(lang=daily.LANG_NAMES[lang]) + glossary.hint(lang, text),
                             text, 4000, timeout=90)
        except Exception as e:  # noqa: BLE001
            print("[lesson] 요약 번역 실패", str(e)[:200], flush=True)
            return None
        tr = _clean_content(out)
        if len(tr["points"]) != len(src.get("points") or []):
            return None
        tr["title"] = re.sub(r"\s+", " ", str(out.get("title") or "")).strip()[:120] or src["title"]
        store.patch("lesson_summaries", {"id": f"eq.{row['id']}"},
                    {"translations": {**(fresh.get("translations") or {}), lang: tr}})
        return tr


@router.get("/lesson-summaries/{sid}")
def get_summary(sid: str, lang: str = "ko", user=Depends(accounts.current_user)):
    import daily
    row = _summary(sid)
    teach = _can_teach(user, row["course_id"])
    if not teach and (row.get("status") != "sent" or row["course_id"] not in manage.course_ids_of(user["id"])):
        _err(403, "forbidden")
    names = _course_names([row["course_id"]])
    if lang != "ko" and lang in daily.LANG_NAMES and row.get("status") == "sent":
        tr = _translated(row, lang)
        if tr:
            return _sum_out(row, names, tr, lang, True)
    return _sum_out(row, names)


# ---- 수업 중 음성 명령: "웰디야 돌발 OX 내줘" ----
# 앱이 받아쓴 글에서 명령을 알아듣고(5초 확인 뒤) 여기를 부른다. 최근 수업 내용으로 OX 를 만들어 반에 보낸다.

OX_MINUTES = 10   # 예시 값: 최근 몇 분의 수업 내용으로 문제를 만들지
OX_MIN_CHARS = 60


OX_MAX = 5        # 한 번에 낼 수 있는 문제 수


class OxBody(BaseModel):
    minutes: int = OX_MINUTES
    count: int = 1   # "두 문제 내줘"처럼 말한 문제 수


@router.post("/lessons/{lesson_id}/ox")
def lesson_ox(lesson_id: str, body: OxBody, user=Depends(accounts.current_user)):
    import live
    import textbook
    row = _mine(lesson_id, user)
    if row.get("status") != "live":
        _err(409, "lesson_ended")
    minutes = max(1, min(60, body.minutes))
    since = max(0, int(row.get("seconds") or 0) - minutes * 60)
    lines = store.select("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "at_s": f"gte.{since}",
                                          "select": "seq,text", "order": "seq.asc", "limit": "1000"})
    # 명령으로 한 말("웰디야 돌발 OX 내줘")은 문제 재료에서 뺀다
    text = "\n".join(ln["text"] for ln in lines if not re.search(r"웰\s?디", ln["text"]))
    if len(text) < OX_MIN_CHARS:
        _err(400, "lesson_ox_short")
    if not live._members(row["course_id"]):
        _err(400, "live_no_students")
    try:
        qs = live.make_ox(text[-12000:], "오늘 수업", max(1, min(OX_MAX, body.count)))
    except RuntimeError as e:
        print("[lesson] OX 만들기 실패", str(e)[:200], flush=True)
        _err(502, "lesson_ai_failed")
    if not qs:
        _err(502, "lesson_ai_failed")
    book = (textbook.books_for_courses([row["course_id"]]) or [None])[0]  # 이 반 첫 교재
    out = []
    for q in qs:
        q = {**q, "page": None}
        if book:  # 저장해 두면 번역·학습 보드에 쓸 수 있다 (매일 문제에는 안 나옴)
            q = live.save_question(book["id"], q, source="live", status="live", user_id=user["id"])
        else:
            q = {**q, "id": None, "book_id": None, "translations": {}}
        out.append(q)
    live.start_quiz(row["course_id"], user, out[0], live.DEFAULT_SECONDS, (book or {}).get("page_offset") or 0,
                    rest=out[1:])
    return {"question": out[0]["question"], "answer": out[0]["answer"], "count": len(out)}
