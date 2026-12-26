"""회의 받아쓰기 틀린 단어 고치기 + 회의 단어장 (박사 승인 2026-12-11).

- 받아쓴 글에서 단어를 꾹 누르면 후보를 보여 준다: ① 회의 단어장·용접 용어에서 소리가 비슷한 말(무료, 바로)
  ② AI(Haiku)가 앞뒤 문장·회의 제목·참석자·단어장을 보고 고른 말 ③ 직접 쓰기.
- 회의 도중에도 고친다(핵심). 고친 줄은 원래 받아쓴 글(orig_text)을 따로 보관해 [원래대로] 되돌릴 수 있다.
- 고칠 때마다 "들린 말 → 맞는 말"을 회의 단어장(meeting_words)에 쌓는다. 단어장은 회의 쓰는 사람 모두가 함께 쓰고,
  목록 관리(고치기·지우기·더하기)는 관리자만 한다.
- 단어장은 다음 회의부터 ① 받아쓰기 서비스에 맞는 말을 미리 알려 주고 ② 보고서 AI에게 고쳐 읽을 말로 주고
  ③ 앱 화면에서 들린 말이 다시 나오면 노란 표시로 "이 말일 수도 있어요"를 보여 주는 데 쓴다(마음대로 바꾸지 않음).
"""
import os
import re
import time
import unicodedata

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import lessons
import meetings
import store

router = APIRouter()
MODEL = "claude-haiku-5-5"
MAX_WORD = 40
BOOK_LIMIT = 500
PUNCT = ".,?!。？！…~"


def _err(status, code):
    raise HTTPException(status, {"code": code})


def _w(s, n=MAX_WORD):
    return re.sub(r"\s+", " ", str(s or "")).strip().strip(PUNCT).strip()[:n]


def _now():
    return meetings._now().isoformat()


# ---- 단어장 ----

def book(limit=BOOK_LIMIT):
    return store.select("meeting_words", {"select": "id,heard,fixed,count,updated_at", "order": "count.desc,updated_at.desc",
                                          "limit": str(limit)})


def terms(limit=200):
    """받아쓰기 서비스에 미리 알려 줄 맞는 말 (많이 고친 것부터)."""
    out = []
    for r in book(limit * 2):
        f = r.get("fixed") or ""
        if f and f not in out:
            out.append(f)
    return out[:limit]


def report_hint(limit=80):
    """보고서 AI에게 줄 '자주 틀리게 받아쓰는 말' 한 줄."""
    pairs = [f"{r['heard']} → {r['fixed']}" for r in book(limit) if r.get("heard") and r.get("fixed")]
    return ("받아쓰기에서 자주 틀리게 적히는 말(들린 말 → 맞는 말, 문맥이 맞으면 맞는 말로 읽기): " + ", ".join(pairs)) if pairs else ""


def record(heard, fixed, user_id):
    heard, fixed = _w(heard), _w(fixed)
    if not fixed or heard == fixed:
        return
    old = store.select("meeting_words", {"heard": f"eq.{heard}", "fixed": f"eq.{fixed}", "select": "id,count", "limit": "1"})
    if old:
        store.patch("meeting_words", {"id": f"eq.{old[0]['id']}"}, {"count": int(old[0].get("count") or 0) + 1, "updated_at": _now()})
    else:
        store.insert_rows("meeting_words", {"heard": heard, "fixed": fixed, "count": 1, "created_by": user_id}, returning=False)


# ---- 소리 비슷한 말 (한글을 자모로 풀어 비교) ----

_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_JONG = ["", *"ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"]


def jamo(s):
    out = []
    for ch in unicodedata.normalize("NFC", (s or "").replace(" ", "").lower()):
        c = ord(ch) - 0xAC00
        if 0 <= c < 11172:
            out += [_CHO[c // 588], _JUNG[c % 588 // 28], _JONG[c % 28]]
        elif ch not in PUNCT:
            out.append(ch)
    return "".join(out)


def _dist(a, b):
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def alike(a, b):
    """0~1: 1 이면 소리가 같다."""
    ja, jb = jamo(a), jamo(b)
    if not ja or not jb:
        return 0.0
    return 1 - _dist(ja, jb) / max(len(ja), len(jb))


def from_book(pick, rows=None, glossary_terms=None):
    """단어장·용접 용어에서 후보 찾기 (무료). before = 전에 똑같이 고친 적 있음."""
    pick = _w(pick)
    rows = book() if rows is None else rows
    seen, out = {pick}, []
    for r in rows:  # 전에 똑같은 말을 고친 적이 있으면 맨 위
        if r.get("heard") == pick and r.get("fixed") not in seen:
            seen.add(r["fixed"])
            out.append({"text": r["fixed"], "before": True, "times": int(r.get("count") or 0), "score": 2.0})
    scored = []
    for r in rows:
        f = r.get("fixed") or ""
        if f and f not in seen:
            s = max(alike(pick, f), alike(pick, r.get("heard") or "") * 0.95)
            if s >= 0.6:
                scored.append({"text": f, "before": False, "times": int(r.get("count") or 0), "score": s})
    for g in glossary_terms or []:
        if g not in seen and abs(len(g) - len(pick)) <= 3:
            s = alike(pick, g)
            if s >= 0.7:
                scored.append({"text": g, "before": False, "times": 0, "score": s - 0.05})
    for x in sorted(scored, key=lambda x: (-x["score"], -x["times"])):
        if x["text"] not in seen:
            seen.add(x["text"])
            out.append(x)
    return [{k: v for k, v in x.items() if k != "score"} for x in out[:4]]


# ---- AI 후보 ----

SYSTEM = """You fix Korean speech-to-text mistakes in a staff meeting or a welding class at a shipyard welding training center (조선소 용접 기술교육원).
The user selected a part of a transcribed sentence that was probably misheard.
Suggest up to 5 replacements for ONLY the selected part that (1) would sound similar when spoken in Korean and (2) fit the context.
- Consider welding/shipbuilding terms, Korean names from the attendee list (if any), and the past corrections list.
- If the part could be a number, include digit forms with units (e.g. 24, 3.2mm, 150A).
- Keep Korean particles (은/는/이/가/을/를/에 ...) attached when the selected part had them.
- Never return the selected part unchanged. Most likely first.
Reply with ONLY this JSON: {"candidates":[{"text":"바꿀 말","why":"짧은 이유 (한국어 12자 안팎)"}]}"""

_hits = {}


def _slow_down(uid, per_min=30):
    now = time.time()
    q = [t for t in _hits.get(uid, []) if now - t < 60]
    if len(q) >= per_min:
        _err(429, "word_busy")
    q.append(now)
    _hits[uid] = q


def from_ai(pick, line, before, after, row, rows):
    import daily
    names = meetings._names(row.get("attendees"))
    past = [f"{r['heard']} → {r['fixed']}" for r in rows[:60] if r.get("heard")]
    text = "\n".join(x for x in [
        "종류: 용접 이론·실습 수업 (교사가 말한 것)" if row.get("kind") != "meeting" else "",
        f"회의 제목: {row.get('title')}" if row.get("title") else "",
        f"참석자: {', '.join(names)}" if names else "",
        f"전에 고친 말: {', '.join(past)}" if past else "",
        "앞 문장: " + " / ".join(before) if before else "",
        f"문장: {line}",
        "뒤 문장: " + " / ".join(after) if after else "",
        f"고를 부분: {pick}",
    ] if x)
    try:
        d = daily._ask(os.environ.get("MEETING_FIX_MODEL") or MODEL, SYSTEM, text, 700, timeout=25)
    except RuntimeError as e:
        print("[meeting-words] 후보 실패", str(e)[:160], flush=True)
        return None
    out, seen = [], {pick}
    for c in (d.get("candidates") or []) if isinstance(d, dict) else []:
        if isinstance(c, dict):
            t = _w(c.get("text"))
            if t and t not in seen:
                seen.add(t)
                out.append({"text": t, "why": _w(c.get("why"), 30)})
    return out[:5]


class SuggestBody(BaseModel):
    pick: str
    line: str = ""
    before: list[str] = []
    after: list[str] = []


def _owned(mid, user):
    """회의는 연 사람, 수업은 그 수업을 시작한 교사만 고친다 (수업 고치기 박사 승인 2026-12-22)."""
    row = lessons._get(mid)
    if row.get("kind") not in (None, "lesson", "meeting") or row.get("teacher_id") != user["id"]:
        _err(403, "forbidden")
    return row


@router.post("/meetings/{mid}/suggest")
def suggest(mid: str, body: SuggestBody, user=Depends(meetings._need_role)):
    """꾹 누른 말의 후보: 단어장(바로) + AI. 회의 중에도 된다 (글자가 아직 서버에 없어도 앱이 문장을 같이 보낸다)."""
    row = _owned(mid, user)
    pick = _w(body.pick)
    if not pick:
        _err(400, "word_empty")
    rows = book()
    try:
        gl = lessons.terms(3000)
    except Exception:  # noqa: BLE001 - 용어를 못 읽어도 후보는 보여 준다
        gl = []
    got = from_book(pick, rows, gl)
    _slow_down(user["id"])
    ai = from_ai(pick, _w(body.line, 400), [_w(x, 300) for x in body.before[-2:]], [_w(x, 300) for x in body.after[:2]], row, rows)
    have = {x["text"] for x in got}
    return {"book": got, "ai": [x for x in (ai or []) if x["text"] not in have], "ai_failed": ai is None}


# ---- 고치기 ----

class FixBody(BaseModel):
    seq: int
    at_s: int = 0
    speaker: str = ""
    text: str = ""
    orig: str = ""
    heard: str = ""
    fixed: str = ""
    restore: bool = False


def _edited(mid):
    store.patch("lessons", {"id": f"eq.{mid}"}, {"text_edited_at": _now()})


@router.post("/meetings/{mid}/fix")
def fix(mid: str, body: FixBody, user=Depends(meetings._need_role)):
    """한 줄 고치기 (회의 중에도). 줄이 아직 서버에 없으면 새로 넣는다. restore = 원래 받아쓴 글로 되돌리기."""
    _owned(mid, user)
    if body.seq < 0:
        _err(400, "bad_line")
    old = store.select("lesson_lines", {"lesson_id": f"eq.{mid}", "seq": f"eq.{body.seq}", "select": "seq,text,orig_text", "limit": "1"})
    old = old[0] if old else None
    if body.restore:
        if not old or not old.get("orig_text"):
            _err(400, "bad_line")
        store.patch("lesson_lines", {"lesson_id": f"eq.{mid}", "seq": f"eq.{body.seq}"}, {"text": old["orig_text"], "orig_text": None})
        _edited(mid)
        return {"text": old["orig_text"], "orig_text": None}
    text = lessons.clean_text(body.text)
    if not text:
        _err(400, "word_empty")
    orig = (old or {}).get("orig_text") or (old or {}).get("text") or lessons.clean_text(body.orig) or None
    if orig == text:
        orig = None
    if old:
        store.patch("lesson_lines", {"lesson_id": f"eq.{mid}", "seq": f"eq.{body.seq}"}, {"text": text, "orig_text": orig})
    else:
        store.upsert("lesson_lines", [{"lesson_id": mid, "seq": body.seq, "at_s": max(0, body.at_s), "speaker": (body.speaker or "")[:8],
                                       "text": text, "orig_text": orig}], "lesson_id,seq")
    record(body.heard, body.fixed, user["id"])
    _edited(mid)
    return {"text": text, "orig_text": orig}


class ReplaceBody(BaseModel):
    heard: str
    fixed: str


@router.post("/meetings/{mid}/replace")
def replace_all(mid: str, body: ReplaceBody, user=Depends(meetings._need_role)):
    """같은 말 한꺼번에 고치기: 이 회의에서 들린 말을 모두 맞는 말로."""
    _owned(mid, user)
    heard, fixed = _w(body.heard), _w(body.fixed)
    if not heard or not fixed or heard == fixed:
        _err(400, "word_empty")
    n = 0
    for ln in store.select_all("lesson_lines", {"lesson_id": f"eq.{mid}", "select": "seq,text,orig_text", "order": "seq.asc"}):
        t = ln.get("text") or ""
        if heard in t:
            store.patch("lesson_lines", {"lesson_id": f"eq.{mid}", "seq": f"eq.{ln['seq']}"},
                        {"text": t.replace(heard, fixed), "orig_text": ln.get("orig_text") or t})
            n += t.count(heard)
    if n:
        _edited(mid)
    return {"changed": n}


@router.get("/meetings-words")
def list_words(user=Depends(meetings._need_role)):
    """앱 화면 표시용: 들린 말이 다시 나오면 노란 표시."""
    return {"words": [{"heard": r["heard"], "fixed": r["fixed"]} for r in book() if r.get("heard")]}


# ---- 관리자: 회의 단어장 ----

class WordBody(BaseModel):
    heard: str = ""
    fixed: str


@router.get("/manage/meeting-words")
def manage_list(user=Depends(meetings._need_admin)):
    return {"words": book()}


@router.post("/manage/meeting-words")
def manage_add(body: WordBody, user=Depends(meetings._need_admin)):
    heard, fixed = _w(body.heard), _w(body.fixed)
    if not fixed or heard == fixed:
        _err(400, "word_empty")
    if store.select("meeting_words", {"heard": f"eq.{heard}", "fixed": f"eq.{fixed}", "select": "id", "limit": "1"}):
        _err(409, "word_exists")
    row = store.insert_rows("meeting_words", {"heard": heard, "fixed": fixed, "count": 0, "created_by": user["id"]})[0]
    return {"word": row}


@router.put("/manage/meeting-words/{wid}")
def manage_edit(wid: str, body: WordBody, user=Depends(meetings._need_admin)):
    heard, fixed = _w(body.heard), _w(body.fixed)
    if not fixed or heard == fixed:
        _err(400, "word_empty")
    store.patch("meeting_words", {"id": f"eq.{wid}"}, {"heard": heard, "fixed": fixed, "updated_at": _now()})
    return {"ok": True}


@router.delete("/manage/meeting-words/{wid}")
def manage_delete(wid: str, user=Depends(meetings._need_admin)):
    store.delete("meeting_words", {"id": f"eq.{wid}"})
    return {"ok": True}
