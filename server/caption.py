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
- 수업 뒤 자막 다시 보기: 수업 중에 만들어진 번역 글을 언어마다 lesson_captions 에 저장한다 (1분마다와 수업이 끝날 때).
  누군가 보고 있던 언어만 번역되므로 그 언어, 그 시간만큼만 남는다. 한국어는 수업 기록(lesson_lines)을 쓴다.
- "이 부분 모르겠어요": 교육생이 누르면 그때 선생님이 방금 한 말(한국어)과 함께 lesson_marks 에 남기고, 수업 뒤 교사에게
  어느 부분을 몇 명이 눌렀는지 보여 준다 (누가 눌렀는지는 보여 주지 않는다).
"""
import random
import re
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

import accounts
import attendance
import daily
import glossary
import lessons
import live
import manage
import ratelimit
import report
import costlog
import store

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
SAVE_S = 60         # 번역 글을 이만큼마다 저장
FULL_MAX = 300000   # 언어마다 저장하는 글자 수 한도
MARK_GAP = 10       # 한 교육생의 "모르겠어요" 표시 사이 최소 시간(초)
MARK_CHARS = 160    # 표시와 함께 남기는 방금 한 말 길이
MARK_NEAR = 200     # 이 글자 수 안의 표시는 같은 부분으로 묶는다
MARK_SAME = 80      # 한 교육생이 이 글자 수 안에 다시 표시하면 한 번으로 친다
MAP_STEP = 60       # 번역 글이 이만큼 늘 때마다 그때의 한국어 위치를 적어 둔다 (지난 문장에 표시할 때 한국어 문장을 찾는 데 쓴다)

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
           "pushed": time.time(), "ended": 0.0, "pend": {}, "busy": set(), "rt_max": _rt_max(), "phones": {}, "phone_on": _phone_on(),
           "full": {}, "map": {}, "dirty": set(), "saved": time.time(), "marks": {}, "started": _started(row)}
    try:  # 서버가 수업 중에 다시 켜졌으면 앞서 저장한 번역 글에 이어 붙인다
        for r in _caption_rows(row["id"]):
            cap["full"][r["lang"]] = r.get("text") or ""
            if isinstance(r.get("map"), list):
                cap["map"][r["lang"]] = r["map"]
    except Exception:  # noqa: BLE001
        pass
    old = _by_lesson.get(row["id"])
    if old and old != code:
        _caps.pop(old, None)
    _caps[code] = cap
    _by_lesson[row["id"]] = code
    return cap


def _started(row):
    try:
        from datetime import datetime
        return datetime.fromisoformat(str(row.get("started_at")).replace("Z", "+00:00")).timestamp()
    except Exception:  # noqa: BLE001
        return time.time()


def _caption_rows(lesson_id, lang=None):
    """저장된 자막 글 (언어마다 한 줄). map 칸이 아직 없으면(step38 전) 글만 읽는다."""
    flt = {"lesson_id": f"eq.{lesson_id}", **({"lang": f"in.({lang},ko)"} if lang else {})}
    try:
        return store.select("lesson_captions", {**flt, "select": "lang,text,map"})
    except Exception:  # noqa: BLE001
        return store.select("lesson_captions", {**flt, "select": "lang,text"})


def _keep(cap, lang, add):
    """수업 뒤 다시 보기용으로 글을 모아 둔다 (lock 안). 한국어도 모은다 (지난 문장에 표시할 때 쓴다)."""
    if add:
        cap["full"][lang] = (cap["full"].get(lang, "") + add)[-FULL_MAX:]
        cap["dirty"].add(lang)
        if lang != "ko":
            m = cap["map"].setdefault(lang, [])
            n = len(cap["full"][lang])
            if not m or n - m[-1][0] >= MAP_STEP:
                m.append([n, len(cap["full"].get("ko", ""))])
                if len(m) > 6000:
                    del m[:len(m) - 6000]


def _save(cap):
    with _lock:
        rows = [{"lesson_id": cap["lesson_id"], "lang": lang, "text": cap["full"].get(lang, ""), "map": list(cap["map"].get(lang, [])),
                 "updated_at": lessons._now().isoformat()} for lang in cap["dirty"]]
        cap["dirty"] = set()
        cap["saved"] = time.time()
    if not rows:
        return
    try:
        try:
            store.upsert("lesson_captions", rows, "lesson_id,lang")
        except Exception:  # noqa: BLE001 - map 칸이 아직 없으면(step38 전) 글만 저장
            store.upsert("lesson_captions", [{k: v for k, v in r.items() if k != "map"} for r in rows], "lesson_id,lang")
    except Exception as e:  # noqa: BLE001
        print("[caption] 번역 글 저장 실패", str(e)[:160], flush=True)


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
            _bg(_save, cap)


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
                _keep(cap, lang, " " + tr)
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
        # 실시간 번역은 언어마다 받아쓰기 연결이 하나씩 더 열린다 → 그 시간만큼 비용 기록에 적는다
        costlog.stt(min(time.time() - cap["pushed"], 5.0) * len(_rt(cap)), "caption_rt", user["id"], cap.get("course_id") or "")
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
                _keep(cap, lang, part.add[:2000])
            s["partial"] = part.partial[-400:]
        if fresh and body.ko.add:
            _slow_feed(cap, body.ko.add[:2000])
        if cap["dirty"] and time.time() - cap["saved"] > SAVE_S:
            cap["saved"] = time.time()
            _bg(_save, cap)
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
def read_caption(code: str, langs: str = "", since: str = "", phone: str = "", request: Request = None):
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
    # 없는 코드를 계속 넣어 보는 것 막기: 같은 IP에서 10분에 30번 틀리면 10분 쉼 (6자리 코드는 그대로, 점검 고5)
    miss = "caption-ip:" + ratelimit.client_ip(request)
    ratelimit.check(miss, 30)
    with _lock:
        cap = _caps.get(code)
        if not cap:
            ratelimit.add(miss)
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
            if phone:  # 교육생 휴대폰: 저장되는 글에서 이 자막이 몇 글자째인지 (지난 문장에 표시할 때 쓴다)
                streams[lang]["off"] = len(cap["full"].get(lang, "")) - s["n"]
            k = s["n"] - have[lang] if lang in have else -1
            if 0 <= k <= len(s["text"]):  # 지난번 뒤로 늘어난 글만 (서버가 다시 켜졌거나 너무 많이 밀렸으면 전부)
                streams[lang]["text"] = s["text"][len(s["text"]) - k:]
                streams[lang]["delta"] = True
        out = {"status": status, "course": cap["course"], "streams": streams, "max_langs": MAX_LANGS}
        course_cap = cap
    out["ox"] = None if out["status"] == "ended" or phone else _ox(course_cap, want)
    # 출석 체크 (새 기능 4번): 그 반이 출석을 받는 중이면 교실 화면에도 번호를 띄운다 (교육생 휴대폰 자막에는 안 줌)
    out["attend"] = None if phone else attendance.caption_code(course_cap["course_id"])
    return out


# ---- "이 부분 모르겠어요" 표시 ----

class MarkBody(BaseModel):
    code: str


def _mark_save(row):
    try:
        store.insert_rows("lesson_marks", row, returning=False)
    except Exception as e:  # noqa: BLE001
        print("[caption] 표시 저장 실패", str(e)[:160], flush=True)


@router.post("/class-captions/mark")
def mark(body: MarkBody, user=Depends(accounts.current_user)):
    """교육생이 자막을 보다가: 방금 선생님이 한 말을 모르겠다고 표시한다. 한 사람은 10초에 한 번."""
    with _lock:
        cap = _caps.get(body.code)
        if not cap or cap["ended"]:
            _err(404, "caption_not_found")
        course = cap["course_id"]
    if course not in manage.course_ids_of(user["id"]):
        _err(403, "forbidden")
    with _lock:
        t = time.time()
        if t - cap["marks"].get(user["id"], 0) < MARK_GAP:
            return {"ok": True, "again": True}
        cap["marks"][user["id"]] = t
        ko = cap["streams"]["ko"]
        text = (ko["text"] + ko["partial"]).strip()
        if len(text) > MARK_CHARS:  # 끝쪽만, 되도록 문장 처음부터
            text = text[-MARK_CHARS:]
            cut = max(text.find(". "), text.find("? "), text.find("! "))
            if 0 <= cut < MARK_CHARS // 2:
                text = text[cut + 2:]
        row = {"lesson_id": cap["lesson_id"], "user_id": user["id"], "at_s": max(0, int(t - cap["started"])),
               "pos": len(cap["full"].get("ko", "")) or ko["n"], "ko": text}
    _bg(_mark_save, row)
    return {"ok": True}


def _texts(lesson_id, lang):
    """그 수업의 (한국어 글, 내 언어 번역 글, 번역 위치표). 수업 중이면 서버가 들고 있는 글, 아니면 저장된 글.
    한국어 글이 저장돼 있지 않은 옛 수업은 받아쓴 줄을 이어 붙인다."""
    with _lock:
        cap = _caps.get(_by_lesson.get(lesson_id) or "")
        if cap and cap["full"].get("ko"):
            return cap["full"]["ko"], (cap["full"].get(lang, "") if lang != "ko" else ""), list(cap["map"].get(lang, []))
    got = {}
    try:
        got = {r["lang"]: r for r in _caption_rows(lesson_id, lang if lang in daily.LANG_NAMES else "ko")}
    except Exception:  # noqa: BLE001
        got = {}
    ko = (got.get("ko") or {}).get("text") or ""
    if not ko.strip():
        lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "select": "seq,text", "order": "seq.asc"})
        ko = " ".join((ln.get("text") or "").strip() for ln in lines)
    r = got.get(lang) if lang != "ko" else None
    return ko, ((r or {}).get("text") or ""), ((r or {}).get("map") if isinstance((r or {}).get("map"), list) else [])


_SENT_END = re.compile(r"[.!?。？！…]+[\"')\]]?\s+")


def _ko_for(ko, tr, tmap, lang, offset):
    """누른 문장(그 언어 글에서 offset 글자째에 시작)에 맞는 한국어 글과 그 끝 위치."""
    offset = max(0, min(int(offset), len(ko if lang == "ko" else tr)))
    if lang == "ko":
        text = ko[offset:offset + MARK_CHARS]
        m = _SENT_END.search(text, 15)
        if m:
            text = text[:m.end()]
        return text.strip(), offset + len(text)
    end = start = None
    for i, (tn, kn) in enumerate(tmap):
        if tn > offset:  # 이 문장이 들어온 때의 한국어 위치 (번역은 한국어보다 조금 늦게 온다)
            end, start = int(kn), int(tmap[i - 1][1]) if i else 0
            break
    if end is None:  # 위치표가 없는 옛 수업이거나 맨 끝 문장: 글 길이의 비율로 어림한다
        if tmap:
            end, start = len(ko), int(tmap[-1][1])
        else:
            mid = int(len(ko) * offset / max(1, len(tr)))
            end, start = min(len(ko), mid + MARK_CHARS // 2), mid - MARK_CHARS // 2
    end = max(0, min(end, len(ko)))
    start = max(0, min(start - 40, end), end - MARK_CHARS - 80)
    text = ko[start:end]
    m = _SENT_END.search(text)
    if m and m.end() < len(text) // 2:  # 되도록 문장 처음부터
        text = text[m.end():]
    return text.strip(), end


class MarkAtBody(BaseModel):
    code: str = ""
    lesson_id: str = ""
    lang: str = "ko"
    offset: int = 0


@router.post("/class-captions/mark-at")
def mark_at(body: MarkAtBody, user=Depends(accounts.current_user)):
    """교육생이 지난 문장을 눌러 모르겠다고 표시한다 (수업 중에 위로 올려 본 문장, 또는 지난 수업 자막의 문장).
    그 문장에 맞는 한국어 글(선생님이 한 말)을 찾아 lesson_marks 에 남긴다. 수업이 끝난 뒤의 표시는 교사의 "확인할 일"에 알린다."""
    lesson_id = body.lesson_id
    if body.code:
        with _lock:
            cap = _caps.get(body.code)
            lesson_id = cap["lesson_id"] if cap else ""
    if not lesson_id:
        _err(404, "caption_not_found")
    manage._uuid(lesson_id)
    row = lessons._get(lesson_id)
    if row["course_id"] not in manage.course_ids_of(user["id"]):
        _err(403, "forbidden")
    lang = body.lang if body.lang in daily.LANG_NAMES else "ko"
    ko, tr, tmap = _texts(lesson_id, lang)
    text, pos = _ko_for(ko, tr, tmap, lang, body.offset)
    if not text:
        _err(400, "caption_mark_empty")
    try:
        mine = store.select("lesson_marks", {"lesson_id": f"eq.{lesson_id}", "user_id": f"eq.{user['id']}", "select": "pos", "limit": "500"})
    except Exception:  # noqa: BLE001
        mine = []
    if any(abs((m.get("pos") or 0) - pos) <= MARK_SAME for m in mine):
        return {"ok": True, "again": True}
    secs = row.get("seconds") or 0
    store.insert_rows("lesson_marks", {"lesson_id": lesson_id, "user_id": user["id"], "pos": pos, "ko": text[-(MARK_CHARS + 80):],
                                       "at_s": int(secs * pos / max(1, len(ko))) if secs else 0}, returning=False)
    if row.get("status") == "ended":
        import inbox
        inbox.add([row.get("teacher_id")], "late_mark", lesson_id, lessons._course_names([row["course_id"]]).get(row["course_id"], ""),
                  {"at": row.get("started_at")})
    return {"ok": True}


@router.get("/lessons/{lesson_id}/marks")
def lesson_marks(lesson_id: str, user=Depends(accounts.current_user)):
    """교사: 이 수업에서 교육생들이 모르겠다고 표시한 부분 (많이 누른 순서, 누가 눌렀는지는 안 준다)."""
    lessons._mine(lesson_id, user)
    try:
        rows = store.select("lesson_marks", {"lesson_id": f"eq.{lesson_id}", "select": "user_id,at_s,pos,ko", "order": "pos.asc", "limit": "2000"})
    except Exception:  # noqa: BLE001
        rows = []
    groups = []
    for r in sorted(rows, key=lambda r: r.get("pos") or 0):
        g = groups[-1] if groups else None
        if not g or (r.get("pos") or 0) - g["pos"] > MARK_NEAR:
            g = {"pos": r.get("pos") or 0, "at_s": r.get("at_s") or 0, "ko": "", "users": set(), "taps": 0}
            groups.append(g)
        g["users"].add(r.get("user_id"))
        g["taps"] += 1
        if len(r.get("ko") or "") >= len(g["ko"]):
            g["ko"] = r.get("ko") or ""
    out = [{"at_s": g["at_s"], "ko": g["ko"], "count": len(g["users"])} for g in groups]
    out.sort(key=lambda g: (-g["count"], g["at_s"]))
    return {"marks": out, "students": len({r.get("user_id") for r in rows})}


# ---- 수업 뒤 자막 다시 보기 ----

def _can_see(row, user):
    return user["role"] == "admin" or row["course_id"] in manage.course_ids_of(user["id"])


@router.get("/class-captions")
def past_captions(user=Depends(accounts.current_user)):
    """내 반의 지난 수업 (새 것부터 20개). langs = 저장된 번역 언어."""
    if not _phone_on():
        return {"lessons": []}
    ids = manage.course_ids_of(user["id"])
    if not ids:
        return {"lessons": []}
    rows = store.select("lessons", {"course_id": f"in.({','.join(ids)})", "status": "eq.ended", "line_count": "gt.0",
                                    "select": "id,course_id,started_at,seconds", "order": "started_at.desc", "limit": "20"})
    langs = {}
    if rows:
        try:
            for r in store.select("lesson_captions", {"lesson_id": f"in.({','.join(r['id'] for r in rows)})", "select": "lesson_id,lang"}):
                if r["lang"] != "ko":
                    langs.setdefault(r["lesson_id"], []).append(r["lang"])
        except Exception:  # noqa: BLE001
            pass
    names = lessons._course_names([r["course_id"] for r in rows])
    return {"lessons": [{"id": r["id"], "course_name": names.get(r["course_id"], ""), "started_at": r["started_at"],
                         "seconds": r.get("seconds") or 0, "langs": sorted(langs.get(r["id"], []))} for r in rows]}


@router.get("/class-captions/{lesson_id}")
def past_caption(lesson_id: str, lang: str = "ko", user=Depends(accounts.current_user)):
    """지난 수업 자막: 한국어(받아쓴 글)와 내 언어 번역(수업 중에 누군가 그 언어로 보고 있던 만큼)."""
    if not _phone_on():
        _err(403, "lesson_caption_off")
    row = lessons._get(lesson_id)
    if not row or not _can_see(row, user):
        _err(404, "not_found")
    ko, tr, _ = _texts(lesson_id, lang)
    return {"lesson": {"id": row["id"], "course_name": lessons._course_names([row["course_id"]]).get(row["course_id"], ""),
                       "started_at": row["started_at"], "seconds": row.get("seconds") or 0},
            "ko": ko, "tr": tr, "lang": lang}
