"""수업 요약 복습 문제 (박사 승인 2026-12-05).

- 교사가 수업 요약을 만들면 그 수업의 받아쓴 글로 복습 문제도 같이 만든다 (종류별 개수: OX·객관식·단답형·서술형).
  교사는 요약 고치기 화면에서 개수를 바꿔 다시 만들고, 문제를 고치고·빼고·하나 더 만든다. 요약을 보내면 문제도 같이 나간다.
- 교육생은 요약 화면에서 자기 언어로 푼다. OX·객관식은 바로, 단답형은 정답 목록과 맞춰 보고 애매하면 AI, 서술형은 AI(0~10점).
  AI 가 안 되면 '채점 대기'로 두고 교사가 점수를 넣는다 (매일 문제와 같은 방식).
- 교사 결과: 몇 명이 풀었는지, 문제마다 몇 명이 맞았는지 (많이 틀린 순서), 아직 안 푼 교육생.
- 틀린 문제는 다음 날부터 한 번 더 풀 수 있다 (매일 문제 화면 맨 위).
- 교육생이 자막에서 "이 부분 모르겠어요"로 표시한 곳이 있으면 거기서 문제를 먼저 낸다.
- 다 풀면 '웰디의 조선소' 자원을 조금 준다 (관리자 게임 설정).
- 다음 수업 때 교사가 지난 수업의 OX 문제를 돌발 OX 로 다시 낼 수 있다.
"""
import re
import threading
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import daily
import lessons
import manage
import store

router = APIRouter()
KINDS = daily.KINDS                       # ox, mc, word, short
DEFAULT_COUNTS = {"ox": 2, "mc": 3, "word": 0, "short": 0}   # 예시 값 (관리자 설정에서 바꿈)
KIND_MAX = {"ox": 5, "mc": 5, "word": 3, "short": 2}
TOTAL_MAX = 10                            # 수업 하나에 문제 수 (예시 값)
TEXT_MAX = 60000                          # 문제 만들 때 읽는 받아쓴 글 길이
MARK_NEAR = 200
RETRY_MAX = 3                             # 다음 날 다시 풀 문제 수
PAST_OX_MAX = 3                           # 지난 수업 복습 OX 로 한 번에 낼 문제 수
QSEL = "id,summary_id,course_id,seq,kind,question,choices,answer,model_answer,explanation,from_mark,report_count,translations"

_locks = {}
_guard = threading.Lock()


def _lock(key):
    with _guard:
        return _locks.setdefault(key, threading.Lock())


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def on():
    s = lessons.settings()
    return bool(s.get("summary", True)) and bool(s.get("quiz", True))


def clean_counts(raw):
    """종류별 개수: 종류마다 최대, 모두 합쳐 TOTAL_MAX 까지."""
    out, left = {}, TOTAL_MAX
    for k in KINDS:
        try:
            n = int((raw or {}).get(k) or 0)
        except (TypeError, ValueError):
            n = 0
        n = max(0, min(KIND_MAX[k], n, left))
        out[k] = n
        left -= n
    return out


def default_counts():
    raw = lessons.settings().get("quiz_counts")
    return clean_counts(raw if isinstance(raw, dict) else DEFAULT_COUNTS)


# ---- 문제 만들기 ----

QUIZ_SYSTEM = """You write review quiz questions for welding trainees at a shipyard technical training center, from the speech-to-text transcript of one class they just attended.
The transcript is automatic, so it may have recognition mistakes; fix obvious ones from context (a list of known welding terms may be given).
Many trainees are foreign workers, so write in plain, short Korean sentences.
- Use ONLY what the teacher actually taught in this class. Never invent facts. Skip greetings, attendance, jokes and small talk.
- Each question tests one important idea from the class (definition, cause, effect, comparison, safety point, procedure, number). Do not repeat the same idea.
- If "Parts trainees marked as hard to understand" are given, write the first question(s) about those parts and set "from_mark": true on them.
- OX ("ox"): one statement that is clearly true or clearly false by the class. answer = 0 if true (O), 1 if false (X). Mix true and false statements.
- Multiple choice ("mc"): exactly 4 choices, exactly one correct, wrong choices plausible but clearly wrong by the class. answer = index 0-3 of the correct choice. Vary the position of the correct choice.
- Fill-in / one-word answer ("word"): the answer is one term, name, number with unit or very short phrase said in class. model_answer = that answer. accept = other correct ways to write it (synonyms, English term or abbreviation, with/without spaces), 0-6 items.
- Descriptive answer ("short"): answerable in 1-3 sentences. model_answer = a short correct answer. points = 2-4 key points a good answer must mention.
- explanation: 1-2 plain sentences why the answer is right.
If the class does not have enough content for the number asked, write fewer questions rather than weak ones.
Reply with ONLY one JSON object:
{"questions":[{"kind":"ox","question":"","answer":0,"explanation":"","from_mark":false},
{"kind":"mc","question":"","choices":["","","",""],"answer":0,"explanation":"","from_mark":false},
{"kind":"word","question":"","model_answer":"","accept":[""],"explanation":"","from_mark":false},
{"kind":"short","question":"","model_answer":"","points":[""],"explanation":"","from_mark":false}]}"""


def _marks(lesson_id):
    """교육생들이 모르겠다고 표시한 부분의 한국어 문장 (많이 누른 순서로 3개까지)."""
    if not lesson_id:
        return []
    try:
        rows = store.select("lesson_marks", {"lesson_id": f"eq.{lesson_id}", "select": "user_id,pos,ko", "order": "pos.asc", "limit": "2000"})
    except Exception:  # noqa: BLE001
        return []
    groups = []
    for r in sorted(rows, key=lambda r: r.get("pos") or 0):
        g = groups[-1] if groups else None
        if not g or (r.get("pos") or 0) - g["pos"] > MARK_NEAR:
            g = {"pos": r.get("pos") or 0, "ko": "", "users": set()}
            groups.append(g)
        g["users"].add(r.get("user_id"))
        if len(r.get("ko") or "") >= len(g["ko"]):
            g["ko"] = r.get("ko") or ""
    groups.sort(key=lambda g: -len(g["users"]))
    return [g["ko"].strip()[:300] for g in groups if g["ko"].strip()][:3]


def _material(summary):
    """문제 재료: 받아쓴 글(남아 있으면)과 요약. → (글, 표시한 부분들)"""
    lesson_id = summary.get("lesson_id")
    lines = []
    if lesson_id:
        lines = store.select_all("lesson_lines", {"lesson_id": f"eq.{lesson_id}", "select": "seq,text", "order": "seq.asc"})
    # 명령으로 한 말("웰디야 돌발 OX 내줘")은 재료에서 뺀다
    body = "\n".join(ln["text"] for ln in lines if not re.search(r"웰\s?디", ln["text"]))
    if len(body) > TEXT_MAX:
        half = TEXT_MAX // 2
        body = body[:half] + "\n(…중간 생략…)\n" + body[-half:]
    c = summary.get("content") or {}
    parts = [f"Class topic: {summary.get('title') or ''}"]
    if c.get("points"):
        parts.append("Key points of the class (teacher-checked summary):\n" + "\n".join(f"- {p}" for p in c["points"]))
    if c.get("terms"):
        parts.append("Terms explained in class:\n" + "\n".join(f"- {t['term']}: {t['meaning']}" for t in c["terms"]))
    if body.strip():
        parts.append("Transcript:\n" + body)
    return "\n\n".join(parts), _marks(lesson_id)


def generate(summary, counts, avoid=()):
    """AI 에게 문제를 받아 다듬은 목록 (저장 안 함). 실패하면 RuntimeError."""
    import report
    counts = clean_counts(counts)
    ask = ", ".join(f"{counts[k]} {daily.KIND_PROMPT[k]} (\"{k}\")" for k in KINDS if counts.get(k))
    if not ask:
        return []
    text, marks = _material(summary)
    prompt = [f"Write these questions: {ask}."]
    try:
        known = ", ".join(lessons.terms(1500))
        if known:
            prompt.append("Known welding terms (to fix recognition mistakes): " + known)
    except Exception:  # noqa: BLE001
        pass
    if marks:
        prompt.append("Parts trainees marked as hard to understand:\n" + "\n".join(f"- {m}" for m in marks))
    if avoid:
        prompt.append("Already written (do not repeat these ideas):\n" + "\n".join(f"- {a}" for a in list(avoid)[:12]))
    prompt.append(text)
    out = daily._ask(report.model_name(), QUIZ_SYSTEM, "\n\n".join(prompt), 6000, timeout=120)
    rows, left = [], dict(counts)
    for q in out.get("questions") or []:
        c = daily.clean_question(q, 0, 10 ** 6)
        if c and left.get(c["kind"], 0) > 0:
            left[c["kind"]] -= 1
            c.pop("page", None)
            rows.append({**c, "from_mark": bool(marks) and q.get("from_mark") is True})
    rows.sort(key=lambda r: (not r["from_mark"], KINDS.index(r["kind"])))
    return rows


def _questions(sid):
    return store.select("lesson_quiz_questions", {"summary_id": f"eq.{sid}", "select": QSEL, "order": "seq.asc", "limit": "50"})


def _save(summary, rows, start=0):
    out = [{"id": str(uuid.uuid4()), "summary_id": summary["id"], "course_id": summary["course_id"], "seq": start + i,
            "report_count": 0, "translations": {}, **r} for i, r in enumerate(rows)]
    if out:
        store.insert_rows("lesson_quiz_questions", out, returning=False)
    return out


def remake(summary, counts=None):
    """이 요약의 문제를 지우고 새로 만든다 → 저장한 문제들. 실패하면 RuntimeError (옛 문제는 그대로)."""
    rows = generate(summary, counts or default_counts())
    store.delete("lesson_quiz_questions", {"summary_id": f"eq.{summary['id']}"})
    return _save(summary, rows)


_making = set()   # 지금 뒤에서 문제를 만들고 있는 요약 (교사 화면이 "만드는 중"을 보여 준다)


def _bg(fn, *args):
    threading.Thread(target=fn, args=args, daemon=True).start()


def auto_make(summary):
    """요약을 만든 바로 뒤에 부른다: 뒤에서 만든다(요약을 기다리게 하지 않음). 꺼져 있거나 실패해도 요약은 그대로."""
    if not on():
        return
    sid = summary["id"]

    def work():
        try:
            with _lock(sid):
                remake(summary)
        except Exception as e:  # noqa: BLE001
            print("[lesson-quiz] 문제 만들기 실패", str(e)[:200], flush=True)
        finally:
            _making.discard(sid)
    _making.add(sid)
    _bg(work)


# ---- 교사: 보기·다시 만들기·고치기 ----

def _teach_q(q):
    return {"id": q["id"], "seq": q.get("seq") or 0, "kind": q["kind"], "question": q["question"], "choices": q.get("choices") or [],
            "answer": q.get("answer"), "model_answer": q.get("model_answer") or "", "explanation": q.get("explanation") or "",
            "from_mark": bool(q.get("from_mark")), "report_count": int(q.get("report_count") or 0)}


def _my_summary(sid, user):
    return lessons._my_summary(sid, user)


def _draft(sid, user):
    row = _my_summary(sid, user)
    if row.get("status") == "sent":
        _err(409, "lq_sent")
    return row


@router.get("/lesson-summaries/{sid}/quiz")
def teacher_quiz(sid: str, user=Depends(accounts.current_user)):
    """교사: 이 요약의 복습 문제 (정답 포함)와 종류별 처음 개수."""
    row = _my_summary(sid, user)
    qs = _questions(sid)
    counts = {k: sum(1 for q in qs if q["kind"] == k) for k in KINDS}
    return {"on": on(), "sent": row.get("status") == "sent", "making": sid in _making, "questions": [_teach_q(q) for q in qs],
            "counts": counts if qs else default_counts(), "max": KIND_MAX, "total_max": TOTAL_MAX}


class MakeBody(BaseModel):
    ox: int = 0
    mc: int = 0
    word: int = 0
    short: int = 0


@router.post("/lesson-summaries/{sid}/quiz")
def make_quiz(sid: str, body: MakeBody, user=Depends(accounts.current_user)):
    """교사: 종류별 개수를 정해 문제 다시 만들기 (지금 있는 문제는 지워진다. 보낸 뒤에는 못 한다)."""
    row = _draft(sid, user)
    if not on():
        _err(403, "lq_off")
    counts = clean_counts(body.model_dump())
    if not sum(counts.values()):
        _err(400, "lq_no_count")
    with _lock(sid):
        try:
            rows = remake(row, counts)
        except RuntimeError as e:
            print("[lesson-quiz] 다시 만들기 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
    if not rows:
        _err(502, "lq_none")
    return {"questions": [_teach_q(q) for q in rows], "counts": {k: sum(1 for q in rows if q["kind"] == k) for k in KINDS}}


class MoreBody(BaseModel):
    kind: str = "ox"


@router.post("/lesson-summaries/{sid}/quiz/more")
def more_quiz(sid: str, body: MoreBody, user=Depends(accounts.current_user)):
    """교사: 문제 하나 더 만들기 (지금 있는 문제와 겹치지 않게)."""
    row = _draft(sid, user)
    if not on():
        _err(403, "lq_off")
    if body.kind not in KINDS:
        _err(400, "lq_bad_kind")
    with _lock(sid):
        qs = _questions(sid)
        if len(qs) >= TOTAL_MAX:
            _err(400, "lq_full", max=TOTAL_MAX)
        try:
            rows = generate(row, {body.kind: 1}, avoid=[q["question"] for q in qs])
        except RuntimeError as e:
            print("[lesson-quiz] 하나 더 만들기 실패", str(e)[:200], flush=True)
            _err(502, "lesson_ai_failed")
        if not rows:
            _err(502, "lq_none")
        saved = _save(row, rows[:1], start=max([q.get("seq") or 0 for q in qs], default=-1) + 1)
    return {"question": _teach_q(saved[0])}


class EditBody(BaseModel):
    question: str = ""
    choices: list[str] = []
    answer: int | None = None
    model_answer: str = ""
    explanation: str = ""


def _my_question(qid, user, draft=True):
    rows = store.select("lesson_quiz_questions", {"id": f"eq.{qid}", "select": QSEL, "limit": "1"})
    if not rows:
        _err(404, "not_found")
    summary = _draft(rows[0]["summary_id"], user) if draft else _my_summary(rows[0]["summary_id"], user)
    return rows[0], summary


@router.put("/lesson-quiz/{qid}")
def edit_question(qid: str, body: EditBody, user=Depends(accounts.current_user)):
    """교사: 문제 고치기. 고치면 번역은 지우고 다음에 열 때 다시 만든다."""
    q, _ = _my_question(qid, user)
    raw = {"kind": q["kind"], "question": body.question, "answer": body.answer, "explanation": body.explanation,
           "model_answer": body.model_answer, "choices": body.choices, "accept": body.choices, "points": body.choices}
    c = daily.clean_question(raw, 0, 10 ** 6)
    if not c:
        _err(400, "lq_bad_question")
    c.pop("page", None)
    store.patch("lesson_quiz_questions", {"id": f"eq.{qid}"}, {**c, "translations": {}})
    return {"question": _teach_q({**q, **c})}


@router.delete("/lesson-quiz/{qid}")
def delete_question(qid: str, user=Depends(accounts.current_user)):
    _my_question(qid, user)
    store.delete("lesson_quiz_questions", {"id": f"eq.{qid}"})
    return {"ok": True}


# ---- 교육생: 풀기 ----

def _lang(lang):
    return lang if lang in daily.LANGS else "ko"


def _translate(qs, lang):
    daily.ensure_translations(qs, lang, table="lesson_quiz_questions")


def _public(q, a, lang, show=None):
    """교육생에게 주는 문제. 답한 뒤(show)에만 정답·해설을 준다."""
    tr = (q.get("translations") or {}).get(lang) if lang != "ko" else None
    src = tr or q
    out = {"id": q["id"], "kind": q["kind"], "question": src["question"],
           "choices": (src.get("choices") or q.get("choices") or []) if q["kind"] == "mc" else [],
           "translated": bool(tr), "mine": None}
    if a:
        out["mine"] = {"answer": a.get("answer"), "correct": a.get("correct"), "score": a.get("score"),
                       "feedback": a.get("feedback") or "", "graded_by": a.get("graded_by") or "auto",
                       "reported": bool(a.get("reported")), "retried": bool(a.get("retry_day")),
                       "retry_correct": a.get("retry_correct")}
    if a if show is None else show:
        out.update({"answer": q.get("answer"), "model_answer": src.get("model_answer") or q.get("model_answer") or "",
                    "explanation": src.get("explanation") or q.get("explanation") or ""})
    return out


def _student_summary(sid, user):
    row = lessons._summary(sid)
    if row.get("status") != "sent" or row["course_id"] not in manage.course_ids_of(user["id"]):
        _err(403, "forbidden")
    return row


def _my_answers(sid, uid):
    rows = store.select("lesson_quiz_answers", {"summary_id": f"eq.{sid}", "user_id": f"eq.{uid}", "select": "*", "limit": "100"})
    return {r["question_id"]: r for r in rows}


def _reward_view(sid, user, done):
    """다 풀면 받는 '웰디의 조선소' 자원. 조선소를 시작했고 관리자가 켜 두었을 때만."""
    import game
    st = game.settings()
    reward = {k: int(st[f"lesson_quiz_{k}"]) for k in ("steel", "tech") if int(st.get(f"lesson_quiz_{k}") or 0) > 0}
    if not st.get("lesson_quiz_on") or not reward:
        return None
    uid = user["id"]
    if not game._buildings(uid):
        return None
    key = f"lesson_quiz:{sid}"
    claimed = bool(store.select("game_ledger", {"user_id": f"eq.{uid}", "key": f"eq.{key}", "select": "key", "limit": "1"}))
    got = None
    if done and not claimed:
        with game._lock(uid):
            got = game.clip_for(uid, reward, game.balance(game.ledger(uid)), game.caps(game._buildings(uid)))
            game._add(uid, [{"key": key, **got, "note": "lesson_quiz"}])   # 같은 열쇠는 두 번 안 써짐
        claimed = True
    return {"reward": reward, "claimed": claimed, "got": got}


def _mine_out(row, user, lang):
    qs = _questions(row["id"])
    if lang != "ko" and qs:
        _translate(qs, lang)
    mine = _my_answers(row["id"], user["id"])
    done = bool(qs) and all(q["id"] in mine for q in qs)
    right = sum(1 for q in qs if (mine.get(q["id"]) or {}).get("correct"))
    reward = None
    if qs and user["role"] == "student":
        try:
            reward = _reward_view(row["id"], user, done)
        except Exception as e:  # noqa: BLE001
            print("[lesson-quiz] 보상 실패", str(e)[:200], flush=True)
    title = ((row.get("translations") or {}).get(lang) or {}).get("title") or row.get("title") or ""   # 요약을 그 언어로 본 적이 있으면 번역된 제목
    return {"summary_id": row["id"], "title": title, "questions": [_public(q, mine.get(q["id"]), lang) for q in qs],
            "total": len(qs), "answered": sum(1 for q in qs if q["id"] in mine), "correct": right, "done": done, "reward": reward}


@router.get("/lesson-summaries/{sid}/quiz/mine")
def my_quiz(sid: str, lang: str = "ko", user=Depends(accounts.current_user)):
    """교육생: 이 요약의 복습 문제와 내가 한 답."""
    row = _student_summary(sid, user)
    if not on():
        return {"summary_id": sid, "title": row.get("title") or "", "questions": [], "total": 0, "answered": 0, "correct": 0,
                "done": False, "reward": None}
    return _mine_out(row, user, _lang(lang))


class AnswerBody(BaseModel):
    answer: str | int = ""
    lang: str = "ko"
    retry: bool = False


def _grade(q, body, lang):
    if q["kind"] in daily.CHOICE_KINDS:
        try:
            pick = int(body.answer)
        except (TypeError, ValueError):
            _err(400, "dq_bad_answer")
        if not 0 <= pick < (4 if q["kind"] == "mc" else 2):
            _err(400, "dq_bad_answer")
        ok = pick == q.get("answer")
        return {"answer": str(pick), "correct": ok, "score": 10 if ok else 0, "feedback": "", "graded_by": "auto"}
    text = str(body.answer).strip()[:1000 if q["kind"] == "short" else 200]
    if not text:
        _err(400, "dq_bad_answer")
    if q["kind"] == "word":
        score, feedback, by = daily.grade_word(q, text, lang)
    else:
        score, feedback = daily.grade_short(q, text, lang)
        by = "pending" if score is None else "ai"
    return {"answer": text, "score": score, "feedback": feedback,
            "correct": None if score is None else score >= daily.PASS_SCORE, "graded_by": by}


@router.post("/lesson-quiz/{qid}/answer")
def answer_question(qid: str, body: AnswerBody, user=Depends(accounts.current_user)):
    """교육생: 답하기 (한 문제에 한 번). retry = 전에 틀린 문제를 다음 날부터 한 번 더 풀기."""
    rows = store.select("lesson_quiz_questions", {"id": f"eq.{qid}", "select": QSEL, "limit": "1"})
    if not rows:
        _err(404, "not_found")
    q = rows[0]
    row = _student_summary(q["summary_id"], user)
    if not on():
        _err(403, "lq_off")
    lang = _lang(body.lang)
    uid = user["id"]
    old = _my_answers(row["id"], uid).get(qid)
    if body.retry:
        if not old or old.get("correct") is not False or old.get("retry_day"):
            _err(409, "dq_answered")
        g = _grade(q, body, lang)
        store.patch("lesson_quiz_answers", {"question_id": f"eq.{qid}", "user_id": f"eq.{uid}"},
                    {"retry_day": daily.today().isoformat(), "retry_correct": bool(g["correct"])})
        _translate([q], lang)
        out = _public(q, {**old, "retry_day": daily.today().isoformat(), "retry_correct": bool(g["correct"])}, lang)
        return {"question": out, "retry": {"answer": g["answer"], "correct": g["correct"], "score": g["score"], "feedback": g["feedback"]}}
    if old:
        _err(409, "dq_answered")
    g = _grade(q, body, lang)
    a = {**g, "question_id": qid, "user_id": uid, "summary_id": row["id"], "kind": q["kind"], "created_at": _now().isoformat()}
    store.upsert("lesson_quiz_answers", [a], on_conflict="question_id,user_id", ignore=True)
    if g["graded_by"] == "pending":   # AI 가 채점하지 못한 답: 교사가 점수를 넣어야 한다
        import inbox
        inbox.add(inbox.teachers_of(row["course_id"]), "quiz_pending", row["id"], row.get("title") or "")
    out = _mine_out(row, user, lang)
    return {"question": next(x for x in out["questions"] if x["id"] == qid), "total": out["total"], "answered": out["answered"],
            "correct": out["correct"], "done": out["done"], "reward": out["reward"]}


@router.post("/lesson-quiz/{qid}/report")
def report_question(qid: str, user=Depends(accounts.current_user)):
    """교육생: 이 문제가 이상해요 (답한 문제에 한 번). 교사 결과 화면에 몇 명이 알렸는지 보인다."""
    rows = store.select("lesson_quiz_questions", {"id": f"eq.{qid}", "select": "id,summary_id,report_count", "limit": "1"})
    if not rows:
        _err(404, "not_found")
    summary = _student_summary(rows[0]["summary_id"], user)
    mine = store.select("lesson_quiz_answers", {"question_id": f"eq.{qid}", "user_id": f"eq.{user['id']}", "select": "reported", "limit": "1"})
    if not mine:
        _err(400, "lq_not_answered")
    if not mine[0].get("reported"):
        store.patch("lesson_quiz_answers", {"question_id": f"eq.{qid}", "user_id": f"eq.{user['id']}"}, {"reported": True})
        store.patch("lesson_quiz_questions", {"id": f"eq.{qid}"}, {"report_count": int(rows[0].get("report_count") or 0) + 1})
        import inbox
        inbox.add(inbox.teachers_of(summary["course_id"]), "quiz_report", summary["id"], summary.get("title") or "")
    return {"ok": True}


# ---- 틀린 문제 다음 날 한 번 더 ----

@router.get("/lesson-quiz/retry")
def retry_list(lang: str = "ko", user=Depends(accounts.current_user)):
    """교육생: 어제까지 푼 복습 문제 가운데 틀리고 아직 다시 안 푼 문제 (새 것부터 RETRY_MAX 개)."""
    if user["role"] != "student" or not on():
        return {"questions": []}
    lang = _lang(lang)
    try:
        rows = store.select("lesson_quiz_answers", {"user_id": f"eq.{user['id']}", "correct": "eq.false", "retry_day": "is.null",
                                                    "select": "*", "order": "created_at.desc", "limit": "30"})
    except Exception:  # noqa: BLE001
        return {"questions": []}
    today = daily.today()
    old = []
    for r in rows:
        try:
            at = datetime.fromisoformat(str(r.get("created_at")).replace("Z", "+00:00")).astimezone(daily.KST).date()
        except ValueError:
            continue
        if at < today:
            old.append(r)
    old = old[:RETRY_MAX]
    if not old:
        return {"questions": []}
    qs = store.select("lesson_quiz_questions", {"id": f"in.({','.join(r['question_id'] for r in old)})", "select": QSEL})
    by = {q["id"]: q for q in qs}
    mine = manage.course_ids_of(user["id"])
    keep = [r for r in old if r["question_id"] in by and by[r["question_id"]]["course_id"] in mine]
    if lang != "ko" and keep:
        _translate([by[r["question_id"]] for r in keep], lang)
    return {"questions": [_public(by[r["question_id"]], r, lang, show=False) for r in keep]}


# ---- 교사: 결과 ----

@router.get("/lesson-summaries/{sid}/quiz/result")
def quiz_result(sid: str, user=Depends(accounts.current_user)):
    """교사: 몇 명이 풀었는지, 문제마다 몇 명이 맞았는지(많이 틀린 순서), 아직 안 푼 교육생, 채점 대기 답."""
    row = _my_summary(sid, user)
    qs = _questions(sid)
    students, _ = manage._students_of(row["course_id"])
    students = [s for s in students if s.get("status") == "active"]
    names = {s["id"]: s["name"] for s in students}
    answers = store.select("lesson_quiz_answers", {"summary_id": f"eq.{sid}", "select": "*", "limit": "5000"}) if qs else []
    answers = [a for a in answers if a["user_id"] in names]
    per, by_user = {}, {}
    for a in answers:
        per.setdefault(a["question_id"], []).append(a)
        by_user.setdefault(a["user_id"], set()).add(a["question_id"])
    ids = {q["id"] for q in qs}
    out = []
    for q in qs:
        rows = per.get(q["id"], [])
        graded = [a for a in rows if a.get("correct") is not None]
        right = sum(1 for a in graded if a["correct"])
        out.append({**_teach_q(q), "answered": len(rows), "correct": right,
                    "rate": round(right * 100 / len(graded)) if graded else None,
                    "pending": [{"user_id": a["user_id"], "name": names[a["user_id"]], "answer": a.get("answer") or ""}
                                for a in rows if a.get("graded_by") == "pending"],
                    "retry": sum(1 for a in rows if a.get("retry_day")),
                    "retry_correct": sum(1 for a in rows if a.get("retry_correct"))})
    out.sort(key=lambda x: (x["rate"] is None, x["rate"] if x["rate"] is not None else 0, x["seq"]))
    done = [uid for uid, got in by_user.items() if ids and ids <= got]
    started = set(by_user)
    return {"sent": row.get("status") == "sent", "students": len(students), "done": len(done), "started": len(started),
            "not_done": sorted(n for uid, n in names.items() if uid not in done), "questions": out}


class ScoreBody(BaseModel):
    score: int


@router.put("/lesson-quiz/{qid}/score/{uid}")
def set_score(qid: str, uid: str, body: ScoreBody, user=Depends(accounts.current_user)):
    """교사: 단답형·서술형 점수 넣기·고치기 (0~10)."""
    q, summary = _my_question(qid, user, draft=False)
    if q["kind"] not in daily.TEXT_KINDS:
        _err(400, "dq_bad_answer")
    if not 0 <= body.score <= 10:
        _err(400, "dq_bad_score")
    if not store.select("lesson_quiz_answers", {"question_id": f"eq.{qid}", "user_id": f"eq.{uid}", "select": "user_id", "limit": "1"}):
        _err(404, "not_found")
    store.patch("lesson_quiz_answers", {"question_id": f"eq.{qid}", "user_id": f"eq.{uid}"},
                {"score": body.score, "correct": body.score >= daily.PASS_SCORE, "graded_by": "teacher"})
    import inbox
    inbox.add([uid], "quiz_scored", summary["id"], summary.get("title") or "")
    return {"ok": True}


# ---- 다음 수업을 지난 수업 복습 OX 로 시작하기 ----

def _past_ox(course_id, lesson_id):
    """이 반에서 가장 최근에 보낸 요약(지금 수업 것은 빼고)의 OX 문제를 많이 틀린 순서로. → (요약 제목, 문제들)"""
    sums = store.select("lesson_summaries", {"course_id": f"eq.{course_id}", "status": "eq.sent",
                                             "select": "id,lesson_id,title,lesson_at", "order": "lesson_at.desc", "limit": "10"})
    for s in sums:
        if s.get("lesson_id") == lesson_id:
            continue
        qs = [q for q in _questions(s["id"]) if q["kind"] == "ox"]
        if not qs:
            continue
        answers = store.select("lesson_quiz_answers", {"summary_id": f"eq.{s['id']}", "kind": "eq.ox",
                                                       "select": "question_id,correct", "limit": "5000"})
        wrong = {}
        for a in answers:
            if a.get("correct") is False:
                wrong[a["question_id"]] = wrong.get(a["question_id"], 0) + 1
        qs.sort(key=lambda q: (-wrong.get(q["id"], 0), q.get("seq") or 0))
        return s.get("title") or "", qs[:PAST_OX_MAX]
    return "", []


@router.get("/lessons/{lesson_id}/quiz-ox")
def past_ox_info(lesson_id: str, user=Depends(accounts.current_user)):
    """교사 수업 듣기 화면: 지난 수업 복습 OX 로 낼 문제가 있는지."""
    row = lessons._mine(lesson_id, user)
    if not on():
        return {"count": 0, "title": ""}
    try:
        title, qs = _past_ox(row["course_id"], lesson_id)
    except Exception:  # noqa: BLE001
        return {"count": 0, "title": ""}
    return {"count": len(qs), "title": title}


@router.post("/lessons/{lesson_id}/quiz-ox")
def past_ox_start(lesson_id: str, user=Depends(accounts.current_user)):
    """교사: 지난 수업의 OX 문제를 돌발 OX 로 반에 낸다 (새로 만들지 않는다)."""
    import live
    row = lessons._mine(lesson_id, user)
    if row.get("status") != "live":
        _err(409, "lesson_ended")
    if not on():
        _err(403, "lq_off")
    title, qs = _past_ox(row["course_id"], lesson_id)
    if not qs:
        _err(400, "lq_no_past")
    if not live._members(row["course_id"]):
        _err(400, "live_no_students")
    out = [{"id": None, "book_id": None, "kind": "ox", "question": q["question"], "answer": q["answer"],
            "explanation": q.get("explanation") or "", "page": None, "translations": q.get("translations") or {}} for q in qs]
    live.start_quiz(row["course_id"], user, out[0], live.DEFAULT_SECONDS, 0, rest=out[1:])
    return {"count": len(out), "title": title, "question": out[0]["question"]}
