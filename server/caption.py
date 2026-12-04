"""교실 화면 번역 자막(웹) (박사 승인 2026-12-04).

- 교사 휴대폰이 수업 듣기를 켜면 자막 코드(숫자 6자리)를 받는다. 교실 PC 는 자막 웹 페이지에서 그 코드만 넣는다 (로그인 없음).
- 휴대폰이 1초마다 새로 받아쓴 글(한국어)과 실시간 번역 글을 여기로 보내고, 자막 페이지는 1초마다 가져간다.
  지금 자막은 서버 메모리에만 둔다 (uvicorn 1개 전제, 번역 글은 저장하지 않는다. 한국어 기록은 lessons 가 따로 저장).
- 번역: 받아쓰기 서비스(Soniox)의 실시간 번역을 쓴다. 연결 하나에 언어 하나라서, 자막 페이지가 보고 있는 언어마다
  휴대폰이 연결을 연다 (push 응답의 rt 목록). 서비스가 실시간 번역을 못 하는 언어(우즈베크어)와 관리자가 정한
  실시간 언어 수를 넘는 언어는 문장이 끝날 때마다 AI 로 번역한다 (조금 늦게 나온다).
- 돌발 OX 가 열리면 자막 화면에도 크게 띄운다.
- 교육생 휴대폰 자막 (박사 승인 2026-12-04): 교육생 앱이 3초마다 묻는 /live/now 에 자기 반 수업의 자막 코드를 실어 보낸다 (코드를 넣지 않는다).
  교육생 앱은 그 코드로 2초마다 자기 언어만, 지난번보다 늘어난 글만 가져간다 (since). 로그인 확인·DB 를 거치지 않아 가볍다.
"""
import random
import threading
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import daily
import glossary
import lessons
import live
import report

router = APIRouter()
# 받아쓰기 서비스가 실시간 번역을 해 주는 언어: 앱 언어 이름 → 서비스 언어 이름
RT_LANGS = {"en": "en", "vi": "vi", "th": "th", "fil": "tl", "id": "id", "es": "es"}
MAX_LANGS = 5       # 자막 화면 한 곳의 언어 칸 수
TAIL = 700          # 언어마다 서버가 들고 있는 글자 수 (화면에는 끝의 몇 줄만 보인다)
WATCH_S = 10        # 자막 페이지가 이만큼 안 물으면 그 언어를 안 보는 것으로
STALE_S = 15        # 휴대폰이 이만큼 안 보내면 "잠깐 멈춤"
KEEP_S = 600        # 수업이 끝난 뒤 코드를 남겨 두는 시간
OX_SHOW_S = 40      # 끝난 돌발 OX 를 자막 화면에 남겨 두는 시간
SENT_MIN = 40       # 문장마다 번역: 이만큼 모이고 문장이 끝나면 번역
SENT_MAX = 160

_lock = threading.RLock()
_caps = {}          # 코드 → 자막 상태
_by_lesson = {}     # 수업 id → 코드

TR_SYSTEM = """You translate live Korean speech from a welding class (shipyard technical training center) into {lang} for subtitles.
Translate only the given text, plainly and briefly. Keep technical abbreviations (GTAW, SMAW, HAZ...) as they are.
Reply with ONLY one JSON object: {{"text":""}}"""


def _bg(fn, *args):
    threading.Thread(target=fn, args=args, daemon=True).start()


def _err(status, code):
    raise HTTPException(status, {"code": code})


def _on():
    return bool(lessons.settings().get("caption", True))


def _phone_on():
    return bool(lessons.settings().get("caption_phone", True))


def _rt_max():
    try:
        return max(0, min(MAX_LANGS, int(lessons.settings().get("caption_rt", MAX_LANGS))))
    except (TypeError, ValueError):
        return MAX_LANGS


def _stream():
    return {"text": "", "partial": "", "n": 0}  # n = 지금까지 쌓인 글자 수 (자막 화면이 지난 자막을 이어 붙이는 데 쓴다)


def _new(code, row, user):
    names = lessons._course_names([row["course_id"]])
    cap = {"code": code, "lesson_id": row["id"], "course_id": row["course_id"], "course": names.get(row["course_id"], ""),
           "teacher_id": user["id"], "seq": 0, "streams": {"ko": _stream()}, "watch": {}, "seen": 0.0,
           "pushed": time.time(), "ended": 0.0, "pend": {}, "busy": set(), "rt_max": _rt_max(), "phones": {}, "phone_on": _phone_on()}
    old = _by_lesson.get(row["id"])
    if old and old != code:
        _caps.pop(old, None)
    _caps[code] = cap
    _by_lesson[row["id"]] = code
    return cap


def _sweep():
    t = time.time()
    for code, cap in list(_caps.items()):
        if (cap["ended"] and t - cap["ended"] > KEEP_S) or t - cap["pushed"] > 6 * 3600:
            _caps.pop(code, None)
            if _by_lesson.get(cap["lesson_id"]) == code:
                _by_lesson.pop(cap["lesson_id"], None)


def _watched(cap):
    """자막 페이지가 지금 보고 있는 언어 (먼저 고른 순서)."""
    t = time.time()
    return [lang for lang, (first, last) in sorted(cap["watch"].items(), key=lambda kv: kv[1][0]) if t - last < WATCH_S]


def _rt(cap):
    """휴대폰이 실시간 번역 연결을 열 언어."""
    return [lang for lang in _watched(cap) if lang in RT_LANGS][:cap["rt_max"]]


def _phones(cap):
    """지금 자막을 보고 있는 교육생 휴대폰 수."""
    t = time.time()
    for k in [k for k, last in cap["phones"].items() if t - last >= WATCH_S]:
        cap["phones"].pop(k, None)
    return len(cap["phones"])


def any_live():
    """지금 열려 있는 자막이 하나라도 있나 (live.py 가 3초마다 묻는다, 메모리만 봄)."""
    return bool(_caps)


def for_courses(course_ids):
    """교육생의 반 가운데 지금 수업 자막이 있으면 {code, course} (live.py 의 /live/now 가 실어 보낸다)."""
    with _lock:
        for cap in _caps.values():
            if cap["course_id"] in course_ids and not cap["ended"] and cap.get("phone_on") and time.time() - cap["pushed"] < 6 * STALE_S:
                return {"code": cap["code"], "course": cap["course"]}
    return None


live.caption_any = any_live
live.caption_for = for_courses


def end_lesson(lesson_id):
    """수업이 끝남 (lessons.end 가 부른다)."""
    with _lock:
        cap = _caps.get(_by_lesson.get(lesson_id) or "")
        if cap and not cap["ended"]:
            cap["ended"] = time.time()
            for s in cap["streams"].values():
                s["partial"] = ""


# ---- 문장마다 번역 (실시간 번역이 안 되는 언어) ----

def _cut(buf):
    """대기 칸에서 지금 번역할 길이: 마지막으로 끝난 문장까지 (SENT_MIN 이상), 너무 길어지면 전부. 아직이면 0."""
    end = max(buf.rfind("."), buf.rfind("?"), buf.rfind("!")) + 1
    if end >= SENT_MIN:
        return end
    return len(buf) if len(buf.strip()) >= SENT_MAX else 0


def _slow_feed(cap, add):
    """새 한국어 글을 문장마다 번역할 언어들의 대기 칸에 넣는다 (lock 안)."""
    rt = set(_rt(cap))
    for lang in _watched(cap):
        if lang in rt:
            continue
        cap["pend"][lang] = (cap["pend"].get(lang, "") + add)[-2000:]
        if lang not in cap["busy"] and _cut(cap["pend"][lang]):
            cap["busy"].add(lang)
            _bg(_slow_run, cap, lang)


def _slow_run(cap, lang):
    while True:
        with _lock:
            n = _cut(cap["pend"].get(lang, ""))
            text = cap["pend"].get(lang, "")[:n].strip()
            cap["pend"][lang] = cap["pend"].get(lang, "")[n:]
            if not text or cap["ended"] or not report.configured():
                cap["busy"].discard(lang)
                return
        try:
            out = daily._ask(report.model_name(), TR_SYSTEM.format(lang=daily.LANG_NAMES[lang]) + glossary.hint(lang, text), text, 600, timeout=20)
            tr = str(out.get("text") or "").strip()
        except Exception as e:  # noqa: BLE001
            print("[caption] 번역 실패", lang, str(e)[:160], flush=True)
            tr = ""
        with _lock:
            if tr:
                s = cap["streams"].setdefault(lang, _stream())
                s["text"] = (s["text"] + " " + tr)[-TAIL:]
                s["n"] += len(tr) + 1
            if not _cut(cap["pend"].get(lang, "")):
                cap["busy"].discard(lang)
                return


# ---- 교사 휴대폰 ----

class OpenBody(BaseModel):
    code: str = ""


@router.post("/lessons/{lesson_id}/caption")
def open_caption(lesson_id: str, body: OpenBody, user=Depends(accounts.current_user)):
    """이 수업의 자막 코드. 서버가 다시 켜져 코드를 잊었으면 휴대폰이 알던 코드로 다시 만든다."""
    if not _on():
        _err(403, "lesson_caption_off")
    row = lessons._mine(lesson_id, user)
    if row.get("status") != "live":
        _err(409, "lesson_ended")
    with _lock:
        _sweep()
        code = _by_lesson.get(lesson_id)
        if code and code in _caps:
            return {"code": code}
        code = body.code if (len(body.code) == 6 and body.code.isdigit() and body.code not in _caps) else ""
        while not code or code in _caps:
            code = f"{random.SystemRandom().randrange(1000000):06d}"
        _new(code, row, user)
        return {"code": code}


class Part(BaseModel):
    add: str = ""
    partial: str = ""


class PushBody(BaseModel):
    code: str
    seq: int
    ko: Part = Part()
    tr: dict[str, Part] = {}


@router.post("/lessons/{lesson_id}/caption/push")
def push_caption(lesson_id: str, body: PushBody, user=Depends(accounts.current_user)):
    """휴대폰이 1초쯤마다: 새로 확정된 글(add)과 아직 말하는 중인 글(partial). 같은 번호(seq)는 한 번만 받는다."""
    with _lock:
        cap = _caps.get(body.code)
        if not cap or cap["lesson_id"] != lesson_id or cap["teacher_id"] != user["id"]:
            _err(404, "caption_not_found")  # 휴대폰이 코드를 다시 받는다
        if cap["ended"]:
            _err(409, "lesson_ended")
        cap["pushed"] = time.time()
        fresh = body.seq > cap["seq"]
        if fresh:
            cap["seq"] = body.seq
        for lang, part in [("ko", body.ko), *body.tr.items()]:
            if lang != "ko" and lang not in RT_LANGS:
                continue
            s = cap["streams"].setdefault(lang, _stream())
            if fresh and part.add:
                s["text"] = (s["text"] + part.add[:2000])[-TAIL:]
                s["n"] += len(part.add[:2000])
            s["partial"] = part.partial[-400:]
        if fresh and body.ko.add:
            _slow_feed(cap, body.ko.add[:2000])
        return {"ack": cap["seq"], "watching": time.time() - cap["seen"] < WATCH_S, "rt": _rt(cap), "phones": _phones(cap)}


# ---- 자막 페이지 (로그인 없음, 코드로만) ----

def _ox(cap, langs):
    with live._lock:
        quiz = live._live.get(cap["course_id"])
        if not quiz:
            return None
        live._tick(quiz)
        if quiz["phase"] == "prep":
            return None
        ended = quiz["phase"] == "ended"
        if ended and live._now() - quiz["ended_at"] > OX_SHOW_S:
            return None
        parts = []
        for part in quiz["parts"]:
            q = part["q"]
            tr = {}
            for lang in langs:
                t = (q.get("translations") or {}).get(lang)
                if t and t.get("question"):
                    tr[lang] = t["question"]
            row = {"question": q["question"], "tr": tr}
            if ended:
                row.update(answer=q["answer"], explanation=q.get("explanation") or "",
                           rate=(part.get("stats") or {}).get("rate"), answered=(part.get("stats") or {}).get("answered"))
            parts.append(row)
        return {"id": quiz["id"], "phase": quiz["phase"], "seconds": quiz["seconds"],
                "left": max(0, round(quiz["ends_at"] - live._now(), 1)) if quiz["phase"] == "open" else None,
                "parts": parts}


@router.get("/caption/{code}")
def read_caption(code: str, langs: str = "", since: str = "", phone: str = ""):
    """자막 페이지가 1초마다: 지금 자막. langs = 화면에 띄운 언어들(쉼표). 그 언어만 번역한다.
    교육생 휴대폰은 2초마다: phone = 휴대폰마다 다른 아무 글자(보는 사람 수를 센다), since = "ko:120,vi:98" 처럼
    지난번에 받은 글자 수. 그러면 그 뒤로 늘어난 글만 준다(delta). 돌발 OX 는 앱이 따로 띄우므로 안 준다."""
    have = {}
    for part in since.split(","):
        k, _, v = part.partition(":")
        if v.isdigit():
            have[k] = int(v)
    want = []
    for lang in langs.split(","):
        if lang in daily.LANG_NAMES and lang != "ko" and lang not in want:
            want.append(lang)
    want = want[:MAX_LANGS]
    with _lock:
        cap = _caps.get(code)
        if not cap:
            _err(404, "caption_not_found")
        t = time.time()
        cap["seen"] = t
        if phone:
            if len(cap["phones"]) < 500:
                cap["phones"][phone[:40]] = t
        for lang in want:
            first = cap["watch"].get(lang, (t, t))
            cap["watch"][lang] = (first[0] if t - first[1] < WATCH_S else t, t)
        rt = set(_rt(cap))
        status = "ended" if cap["ended"] else "paused" if t - cap["pushed"] > STALE_S else "live"
        streams = {}
        for lang in ["ko", *want]:
            s = cap["streams"].get(lang) or _stream()
            streams[lang] = {"text": s["text"], "n": s["n"], "partial": s["partial"] if status == "live" else "",
                             "mode": "ko" if lang == "ko" else "rt" if lang in rt else "slow"}
            k = s["n"] - have[lang] if lang in have else -1
            if 0 <= k <= len(s["text"]):  # 지난번 뒤로 늘어난 글만 (서버가 다시 켜졌거나 너무 많이 밀렸으면 전부)
                streams[lang]["text"] = s["text"][len(s["text"]) - k:]
                streams[lang]["delta"] = True
        out = {"status": status, "course": cap["course"], "streams": streams, "max_langs": MAX_LANGS}
        course_cap = cap
    out["ox"] = None if out["status"] == "ended" or phone else _ox(course_cap, want)
    return out
