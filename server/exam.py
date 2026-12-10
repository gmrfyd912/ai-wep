"""평가 E2: 이론 시험 출제·검토 (박사 승인 2026-11-29, SQL step25-exam.sql).

- 시험 틀: 과정마다 (용접이론·조선이론·종합이론 등) 유형별 문항 수·배점·시간·합격점·난이도 비율·출제 범위(교재 장).
- 출제 재료: 교재 범위 글자, 문제 은행(이 반 학생이 매일 문제·웰디에서 이미 받은 문제는 빼고), 반 오답률(많이 틀린 장에 문항 더),
  수업 내용(교사가 붙여넣기), 교사 직접 입력.
- AI 초안은 처음부터 '확인 전' 상태. 자체 점검 경고(정답 2개 가능·근거 없음·답 드러남·정답 보기만 긺·문제 은행과 거의 같음)를 붙인다.
- 교사가 모든 문항을 '확인'해야 확정할 수 있다. 확정하면 A형(원래 순서)·B형(순서·보기 섞기)을 만든다.
  확정 뒤 고치면 누가·언제·무엇을 바꿨는지 exam_changes 에 남는다.
- 문제·정답은 교사(그 과정)·시스템관리자에게만 보낸다. 교육생 쪽 응답에는 없다 (앱 응시는 다음 단계).
"""
import difflib
import random
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import requests
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import assessment
import daily
import manage
import store
import textbook

router = APIRouter()

KINDS = ("ox", "mc", "word", "short")
DIFFS = ("easy", "normal", "hard")
DEFAULT_COUNTS = {"ox": 10, "mc": 20, "word": 5, "short": 5}
DEFAULT_POINTS = {"ox": 1, "mc": 2, "word": 3, "short": 7}     # 예시: 합 100점
DEFAULT_DIFF = {"easy": 30, "normal": 50, "hard": 20}
PRESETS = ("용접이론", "조선이론", "종합이론")
KIND_MAX = 60
TOTAL_MAX = 120
PER_CALL_MAX = 20          # AI 한 번에 만드는 문항 수
LESSON_MAX = 6000
TITLE_MAX = 40
FLAG_CODES = ("two_answers", "no_source", "leak", "long_answer", "near_bank")
AI_FLAGS = ("two_answers",)
NEAR_RATIO = 0.85
WEAK_MIN_TRIES = 5

_running: set[str] = set()
_run_lock = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


def _in(ids):
    return f"in.({','.join(ids)})"


# ---- 읽기·권한 ----

def _exam(eid):
    rows = store.select("exams", {"id": f"eq.{manage._uuid(eid)}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _guard(user, exam):
    if not assessment.can_grade(user, exam["course_id"]):
        _err(403, "forbidden")


def _questions(eid):
    return store.select("exam_questions", {"exam_id": f"eq.{eid}", "select": "*", "order": "sort.asc,created_at.asc"})


def _question(exam, qid):
    rows = store.select("exam_questions", {"id": f"eq.{manage._uuid(qid)}", "exam_id": f"eq.{exam['id']}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _not_locked(exam):
    if exam["status"] == "locked":
        _err(409, "exam_locked")
    if exam["status"] == "generating":
        _err(409, "exam_generating")


def exam_students(exam):
    """이 시험을 볼 교육생 (재시험이면 고른 교육생만)."""
    studs = manage._students_of(exam["course_id"])[0]
    targets = set(exam.get("targets") or [])
    return [x for x in studs if x["id"] in targets] if targets else studs


def is_done(exam):
    """시험을 치렀는지 (결과가 있거나 앱 시험이 끝남) → 문항을 문제 은행으로 보낼 수 있음."""
    if exam.get("status") != "locked":
        return False
    import exam_paper
    return exam.get("app_status") == "ended" or exam_paper.has_results(exam["id"])


def ready_books():
    return store.select("textbooks", {"status": "eq.ready", "select": textbook.SELECT, "order": "created_at.desc"})


def books_out(books, course_id=None):
    """교재 목록 (반을 주면 그 반 교재가 앞에, in_course 표시)."""
    mine = [b["id"] for b in textbook.books_for_courses([course_id])] if course_id else []
    books = sorted(books, key=lambda b: mine.index(b["id"]) if b["id"] in mine else len(mine))
    out = []
    for b in books:
        units = [{"key": k, "title": t, "start": s, "end": e} for k, t, s, e in daily.book_units(b)]
        out.append({"id": b["id"], "title": b.get("title") or "", "is_current": bool(b.get("is_current")),
                    "in_course": b["id"] in mine, "units": units})
    return out


def _ranges(exam):
    return [(u.get("start") or 0, u.get("end") or 0) for u in exam.get("units") or []]


def _in_range(page, ranges):
    return page is not None and any(s <= page <= e for s, e in ranges)


def total_points(exam, qs=None):
    pts = exam.get("points") or {}
    if qs is None:
        return sum((exam.get("counts") or {}).get(k, 0) * pts.get(k, 0) for k in KINDS)
    return sum(pts.get(q["kind"], 0) for q in qs)


def _summary(exam, qs, items):
    counts = exam.get("counts") or {}
    item = items.get(exam.get("item_id"))
    return {
        "id": exam["id"], "title": exam["title"], "status": exam["status"], "item_id": exam.get("item_id"),
        "item_name": item["name"] if item else None, "exam_at": exam.get("exam_at"), "room": exam.get("room") or "",
        "minutes": exam.get("minutes"), "pass_score": exam.get("pass_score"),
        "target": sum(counts.get(k, 0) for k in KINDS), "target_points": total_points(exam),
        "question_count": len(qs), "checked": sum(1 for q in qs if q.get("checked")),
        "gen_done": exam.get("gen_done") or 0, "gen_total": exam.get("gen_total") or 0, "gen_error": exam.get("gen_error") or "",
        "retake_of": exam.get("retake_of"), "targets_n": len(exam.get("targets") or []),
    }


# ---- 틀 검사 ----

class ExamBody(BaseModel):
    title: str | None = None
    item_id: str | None = None
    book_id: str | None = None
    units: list[str] | None = None            # 장 key 목록
    counts: dict[str, int] | None = None
    points: dict[str, int] | None = None
    minutes: int | None = None
    pass_score: int | None = None
    difficulty: dict[str, int] | None = None
    bank_percent: int | None = None
    weak_focus: bool | None = None
    lesson_note: str | None = None
    exam_at: str | None = None
    room: str | None = None


def _clean_body(body: ExamBody, course_id, cur=None):
    """바꿀 칸만 검사해서 dict 로. cur 는 지금 시험(없으면 새로 만들기)."""
    out = {}
    if body.title is not None:
        t = body.title.strip()[:TITLE_MAX]
        if not t:
            _err(400, "ex_title_required")
        out["title"] = t
    if body.item_id is not None:
        if body.item_id == "":
            out["item_id"] = None
        else:
            it = store.select("assessment_items", {"id": f"eq.{manage._uuid(body.item_id)}", "select": "id,course_id,kind"})
            if not it or it[0]["course_id"] != course_id or it[0]["kind"] != "theory":
                _err(400, "ex_bad_item")
            out["item_id"] = it[0]["id"]
    book = None
    if body.book_id is not None:
        if body.book_id == "":
            out["book_id"], out["units"] = None, []
        else:
            rows = store.select("textbooks", {"id": f"eq.{manage._uuid(body.book_id)}", "status": "eq.ready",
                                              "select": textbook.SELECT})
            if not rows:
                _err(400, "ex_bad_book")
            book = rows[0]
            out["book_id"] = book["id"]
    if body.units is not None:
        if book is None:
            bid = out.get("book_id", (cur or {}).get("book_id"))
            rows = store.select("textbooks", {"id": f"eq.{bid}", "select": textbook.SELECT}) if bid else []
            book = rows[0] if rows else None
        if book is None and body.units:
            _err(400, "ex_bad_book")
        all_units = {k: (k, t, s, e) for k, t, s, e in daily.book_units(book)} if book else {}
        picked = []
        for k in body.units[:200]:
            if k in all_units and all(p["key"] != k for p in picked):
                _, t, s, e = all_units[k]
                picked.append({"key": k, "title": t[:300], "start": s, "end": e})
        out["units"] = picked
    if body.counts is not None:
        c = {k: max(0, min(KIND_MAX, int(body.counts.get(k, 0) or 0))) for k in KINDS}
        if sum(c.values()) > TOTAL_MAX:
            _err(400, "ex_too_many")
        out["counts"] = c
    if body.points is not None:
        out["points"] = {k: max(0, min(50, int(body.points.get(k, 0) or 0))) for k in KINDS}
    if body.minutes is not None:
        out["minutes"] = max(5, min(300, body.minutes))
    if body.pass_score is not None:
        out["pass_score"] = max(0, min(100, body.pass_score))
    if body.difficulty is not None:
        d = {k: max(0, min(100, int(body.difficulty.get(k, 0) or 0))) for k in DIFFS}
        if sum(d.values()) != 100:
            _err(400, "ex_diff_sum")
        out["difficulty"] = d
    if body.bank_percent is not None:
        out["bank_percent"] = max(0, min(100, body.bank_percent))
    if body.weak_focus is not None:
        out["weak_focus"] = bool(body.weak_focus)
    if body.lesson_note is not None:
        out["lesson_note"] = body.lesson_note.strip()[:LESSON_MAX]
    if body.exam_at is not None:
        if body.exam_at == "":
            out["exam_at"] = None
        else:
            d = assessment._parse_time(body.exam_at)
            if d is None:
                _err(400, "bad_time")
            out["exam_at"] = d.isoformat()
    if body.room is not None:
        out["room"] = body.room.strip()[:40]
    return out


def _default_row(course_id, title, item_id, user_id):
    books = textbook.books_for_courses([course_id])  # 이 반 교재 맨 앞 (안 골랐으면 ★ 기본 교재)
    cur = books[0] if books else None
    units = []
    if cur:
        units = [{"key": k, "title": t[:300], "start": s, "end": e} for k, t, s, e in daily.book_units(cur)]
    return {"id": str(uuid.uuid4()), "course_id": course_id, "title": title, "item_id": item_id,
            "book_id": cur["id"] if cur else None, "units": units, "counts": dict(DEFAULT_COUNTS),
            "points": dict(DEFAULT_POINTS), "minutes": 60, "pass_score": 60, "difficulty": dict(DEFAULT_DIFF),
            "bank_percent": 20, "weak_focus": True, "lesson_note": "", "room": "", "status": "draft",
            "created_by": user_id, "created_at": _now(), "updated_at": _now()}


# ---- 문항 검사 ----

def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def clean_question(q, strict=True):
    """문항 하나 검사 → 저장할 칸 dict. strict(AI) 면 틀린 문항은 None, 아니면(교사) 오류 코드로 400."""
    def bad(code):
        if strict:
            return None
        _err(400, code)

    if not isinstance(q, dict):
        return bad("ex_bad_question")
    kind = q.get("kind")
    if kind not in KINDS:
        return bad("ex_bad_question")
    text = str(q.get("question") or "").strip()[:600]
    if not text:
        return bad("ex_question_required")
    diff = q.get("difficulty") if q.get("difficulty") in DIFFS else "normal"
    page = _int(q.get("page"))
    out = {"kind": kind, "question": text, "choices": [], "answer": None, "model_answer": "", "accept": [], "rubric": [],
           "explanation": str(q.get("explanation") or "").strip()[:800], "page": page if page and page > 0 else None,
           "difficulty": diff}
    if kind == "ox":
        a = _int(q.get("answer"))
        if a not in (0, 1):
            return bad("ex_answer_required")
        out["answer"] = a
    elif kind == "mc":
        ch = [str(c).strip()[:200] for c in (q.get("choices") or [])]
        a = _int(q.get("answer"))
        if len(ch) != 4 or not all(ch) or len(set(ch)) != 4:
            return bad("ex_choices_4")
        if a is None or not 0 <= a < 4:
            return bad("ex_answer_required")
        out["choices"], out["answer"] = ch, a
    elif kind == "word":
        m = str(q.get("model_answer") or "").strip()[:100]
        if not m:
            return bad("ex_answer_required")
        out["model_answer"] = m
        out["accept"] = [str(a).strip()[:100] for a in (q.get("accept") or []) if str(a).strip() and str(a).strip() != m][:8]
    else:
        m = str(q.get("model_answer") or "").strip()[:1000]
        if not m:
            return bad("ex_answer_required")
        out["model_answer"] = m
        rub = []
        for r in (q.get("rubric") or [])[:6]:
            if isinstance(r, dict):
                p, s = str(r.get("point") or "").strip()[:200], _int(r.get("score"))
                if p and s and 0 < s <= 50:
                    rub.append({"point": p, "score": s})
        if strict and not rub:
            return None
        out["rubric"] = rub
    return out


def _norm(t):
    return re.sub(r"\s+", "", str(t or "")).lower()


def local_flags(q, others, bank_texts, ranges):
    """서버가 보는 자체 점검: 근거 쪽 없음, 다른 문항에 답이 드러남, 정답 보기만 긺, 문제 은행과 거의 같음."""
    flags = []
    if q.get("source") != "teacher" and ranges and not _in_range(q.get("page"), ranges):
        flags.append("no_source")
    ans = ""
    if q["kind"] == "word":
        ans = q.get("model_answer") or ""
    elif q["kind"] == "mc" and q.get("answer") is not None and len(q.get("choices") or []) == 4:
        ans = q["choices"][q["answer"]]
    a = _norm(ans)
    if len(a) >= 3:
        for o in others:
            if o["id"] != q.get("id") and a in _norm(o.get("question")):
                flags.append("leak")
                break
    if q["kind"] == "mc" and len(q.get("choices") or []) == 4 and q.get("answer") is not None:
        lens = [len(c) for c in q["choices"]]
        right = lens[q["answer"]]
        rest = max(lens[i] for i in range(4) if i != q["answer"])
        if right >= rest * 1.5 and right - rest >= 8:
            flags.append("long_answer")
    if q.get("source") == "ai" and bank_texts:
        mine = _norm(q.get("question"))
        for t in bank_texts.get(q.get("unit_key") or "", []):
            if difflib.SequenceMatcher(None, mine, t).ratio() >= NEAR_RATIO:
                flags.append("near_bank")
                break
    return flags


def _bank_texts(exam):
    keys = [u["key"] for u in exam.get("units") or []]
    if not exam.get("book_id") or not keys:
        return {}
    rows = store.select("quiz_questions", {"book_id": f"eq.{exam['book_id']}", "unit_key": _in(keys),
                                           "select": "unit_key,question"})
    out = {}
    for r in rows:
        out.setdefault(r["unit_key"], []).append(_norm(r["question"]))
    return out


def refresh_flags(exam, qs=None):
    """시험 전체의 서버 점검 경고를 다시 계산해 바뀐 문항만 저장."""
    qs = qs if qs is not None else _questions(exam["id"])
    bank = _bank_texts(exam)
    ranges = _ranges(exam)
    for q in qs:
        keep = [f for f in (q.get("flags") or []) if f in AI_FLAGS]
        new = keep + [f for f in local_flags(q, qs, bank, ranges) if f not in keep]
        if new != (q.get("flags") or []):
            store.patch("exam_questions", {"id": f"eq.{q['id']}"}, {"flags": new})
            q["flags"] = new
    return qs


# ---- 반 통계 (이름 없이) ----

def class_stats(course_id, book_id):
    """이 반 교육생의 장별 오답 (매일 문제 + 웰디 문제) 과 이미 받은 문제 은행 id."""
    students = [s["id"] for s in manage._students_of(course_id)[0]]
    wrong, seen = {}, set()
    if not students or not book_id:
        return wrong, seen
    answers, tutor = [], []
    for i in range(0, len(students), 50):
        part = _in(students[i:i + 50])
        answers += store.select("daily_answers", {"user_id": part, "book_id": f"eq.{book_id}", "select": "question_id,correct"})
        tutor += store.select("tutor_answers", {"user_id": part, "book_id": f"eq.{book_id}",
                                                "select": "question_id,unit_key,correct"})
        for s in store.select("daily_sets", {"user_id": part, "book_id": f"eq.{book_id}", "select": "question_ids"}):
            seen.update(str(x) for x in (s.get("question_ids") or []))
    qids = sorted({a["question_id"] for a in answers if a.get("question_id")})
    unit_of = {}
    for i in range(0, len(qids), 100):
        for r in store.select("quiz_questions", {"id": _in(qids[i:i + 100]), "select": "id,unit_key"}):
            unit_of[r["id"]] = r["unit_key"]
    for a in answers:
        seen.add(a["question_id"])
        k = unit_of.get(a["question_id"])
        if k and a.get("correct") is not None:
            w = wrong.setdefault(k, [0, 0])
            w[1] += 1
            w[0] += 0 if a["correct"] else 1
    for a in tutor:
        if a.get("question_id"):
            seen.add(a["question_id"])
        if a.get("unit_key"):
            w = wrong.setdefault(a["unit_key"], [0, 0])
            w[1] += 1
            w[0] += 0 if a["correct"] else 1
    return wrong, seen


def wrong_rate(stats, key):
    w = stats.get(key)
    return (w[0] / w[1]) if w and w[1] >= WEAK_MIN_TRIES else 0.0


# ---- 나누기 ----

def split_by_ratio(n, ratio):
    """n 개를 비율 dict 대로 정수로 나누기 (큰 나머지 순)."""
    tot = sum(max(0, v) for v in ratio.values())
    if n <= 0 or tot <= 0:
        return {k: 0 for k in ratio}
    raw = {k: n * max(0, v) / tot for k, v in ratio.items()}
    out = {k: int(v) for k, v in raw.items()}
    left = n - sum(out.values())
    for k in sorted(raw, key=lambda k: raw[k] - out[k], reverse=True)[:left]:
        out[k] += 1
    return out


def plan_slots(exam, need, weights):
    """종류·난이도별 필요한 수를 장(가중치)마다 나눈다 → {unit_key: [(kind, diff), ...]}."""
    plan = {k: [] for k in weights}
    diff = exam.get("difficulty") or DEFAULT_DIFF
    for kind in KINDS:
        if need.get(kind, 0) <= 0:
            continue
        for d, n in split_by_ratio(need[kind], diff).items():
            if n <= 0:
                continue
            for u, m in split_by_ratio(n, weights).items():
                plan[u] += [(kind, d)] * m
    return {u: s for u, s in plan.items() if s}


# ---- AI ----

EXAM_SYSTEM = """You write questions for an official theory exam for welding / shipbuilding trainees, from their Korean textbook.
Many trainees are foreign workers: write plain, short, unambiguous Korean. This exam counts toward real grades, so accuracy matters more than variety.
- Use ONLY facts stated in the given textbook text (and the teacher's lesson notes if given). No page/figure-number trivia.
- Each question tests one important idea. Do not repeat ideas, and do not repeat the "already in this exam" questions.
- A question must not reveal the answer of another question.
- difficulty: "easy" = recall a key definition/fact; "normal" = understand cause/effect or compare; "hard" = apply to a situation or combine two ideas.
- OX ("ox"): one statement clearly true or clearly false by the text. answer = 0 if true (O), 1 if false (X). Mix true and false.
- Multiple choice ("mc"): exactly 4 choices of similar length and style, exactly one correct, wrong choices plausible but clearly wrong by the text.
  answer = index 0-3. Vary the correct position. No "all of the above"/"none of the above".
- One-word answer ("word"): the answer is one term, number with unit or very short phrase from the text. model_answer = that answer.
  accept = other correct ways to write it (synonyms, English term or abbreviation from the text, with/without spaces), 0-6 items.
- Descriptive answer ("short"): answerable in 2-4 sentences. model_answer = a model answer. rubric = 2-4 key points, each with an integer score;
  the scores must add up to {short_points}.
- explanation: 1-2 sentences why the answer is right.
- page: the [p.N] marker of the page where the answer is found.
- flags: add "two_answers" if a careful reader could argue for a second correct answer; otherwise [].
Write exactly the number of questions asked for each kind and difficulty.
Reply with ONLY one JSON object:
{{"questions":[{{"kind":"mc","difficulty":"normal","question":"","choices":["","","",""],"answer":0,"explanation":"","page":0,"flags":[]}},
{{"kind":"ox","difficulty":"easy","question":"","answer":0,"explanation":"","page":0,"flags":[]}},
{{"kind":"word","difficulty":"easy","question":"","model_answer":"","accept":[""],"explanation":"","page":0,"flags":[]}},
{{"kind":"short","difficulty":"hard","question":"","model_answer":"","rubric":[{{"point":"","score":0}}],"explanation":"","page":0,"flags":[]}}]}}"""
DIFF_PROMPT = {"easy": "easy", "normal": "normal", "hard": "hard"}


def _ask_text(exam, unit, slots, existing, weak):
    want = {}
    for k, d in slots:
        want[(k, d)] = want.get((k, d), 0) + 1
    ask = ", ".join(f"{n} {daily.KIND_PROMPT[k]} (\"{k}\", difficulty \"{d}\")" for (k, d), n in sorted(want.items()))
    parts = [f"Exam: {exam['title']}", f"Chapter: {unit['title']}", f"Write these questions: {ask}."]
    if weak:
        parts.append("This class often gets this chapter wrong: focus on its most important, commonly misunderstood ideas.")
    if existing:
        parts.append("Already in this exam (do not repeat):\n" + "\n".join(f"- {t[:120]}" for t in existing[:40]))
    if exam.get("lesson_note"):
        parts.append("Teacher's lesson notes (may use if consistent with the textbook):\n" + exam["lesson_note"][:3000])
    import quiz_scope
    try:
        body = quiz_scope.body_in(textbook._get(exam["book_id"]), unit["start"], unit["end"])  # 본문 쪽만
    except Exception:  # noqa: BLE001
        body = None
    parts.append("Textbook text:\n" + daily.unit_text(exam["book_id"], unit["start"], unit["end"], body))
    return "\n\n".join(parts)


def ai_questions(exam, unit, slots, existing, weak=False):
    """장 하나에서 slots [(kind, diff)] 만큼 문항 만들기 → 저장할 dict 목록 (모자라면 적게)."""
    pts = (exam.get("points") or {}).get("short") or DEFAULT_POINTS["short"]
    system = EXAM_SYSTEM.format(short_points=pts)
    out = daily._ask(textbook.model_name(), system, _ask_text(exam, unit, slots, existing, weak), 16000, timeout=240)
    left = {}
    for s in slots:
        left[s] = left.get(s, 0) + 1
    rows = []
    loose = []
    for q in out.get("questions") or []:
        c = clean_question(q)
        if not c:
            continue
        c["flags"] = [f for f in (q.get("flags") or []) if f in AI_FLAGS]
        key = (c["kind"], c["difficulty"])
        if left.get(key, 0) > 0:
            left[key] -= 1
            rows.append(c)
        else:
            loose.append(c)
    # 난이도만 다르게 온 문항은 남은 같은 종류 자리에 넣는다
    for c in loose:
        for key, n in left.items():
            if n > 0 and key[0] == c["kind"]:
                left[key] -= 1
                c["difficulty"] = key[1]
                rows.append(c)
                break
    for c in rows:
        c.update({"unit_key": unit["key"], "unit_title": unit["title"][:300], "source": "ai"})
    return rows


def _row(exam_id, c, sort):
    return {"id": str(uuid.uuid4()), "exam_id": exam_id, "sort": sort, "checked": False, "created_at": _now(),
            "updated_at": _now(), "bank_id": None, "flags": [], **c}


def bank_pick(exam, kind, n, seen, used, units=None):
    """문제 은행에서 kind 문항 n 개 (이 반이 이미 받은 문제·이미 넣은 문제 빼고)."""
    units = units or exam.get("units") or []
    if n <= 0 or not units or not exam.get("book_id"):
        return []
    keys = [u["key"] for u in units]
    rows = store.select("quiz_questions", {"book_id": f"eq.{exam['book_id']}", "unit_key": _in(keys), "kind": f"eq.{kind}",
                                           "status": "eq.active", "select": "*"})
    rng = {u["key"]: (u["start"], u["end"]) for u in units}
    rows = [r for r in rows if r["id"] not in seen and r["id"] not in used
            and (r.get("page") is None or rng[r["unit_key"]][0] <= r["page"] <= rng[r["unit_key"]][1])]
    random.shuffle(rows)
    out = []
    pts = (exam.get("points") or {}).get("short") or DEFAULT_POINTS["short"]
    for r in rows:
        q = {"kind": r["kind"], "question": r["question"], "answer": r.get("answer"), "explanation": r.get("explanation") or "",
             "page": r.get("page"), "difficulty": "normal", "model_answer": r.get("model_answer") or ""}
        if r["kind"] == "mc":
            q["choices"] = r.get("choices") or []
        elif r["kind"] == "word":
            q["accept"] = r.get("choices") or []
        elif r["kind"] == "short":
            points = [p for p in (r.get("choices") or []) if str(p).strip()][:4] or [r.get("model_answer") or ""]
            share = split_by_ratio(pts, {i: 1 for i in range(len(points))})
            q["rubric"] = [{"point": p, "score": share[i]} for i, p in enumerate(points) if share[i] > 0]
        c = clean_question(q)
        if not c:
            continue
        c.update({"unit_key": r["unit_key"], "unit_title": (r.get("unit_title") or "")[:300], "source": "bank",
                  "bank_id": r["id"]})
        out.append(c)
        used.add(r["id"])
        if len(out) >= n:
            break
    return out


def run_generate(exam_id, replace):
    """뒤에서: 모자란 만큼 문제 은행 + AI 로 채운다."""
    ping = textbook._keep_awake_url()
    try:
        exam = _exam(exam_id)
        qs = _questions(exam_id)
        if replace:
            drop = [q["id"] for q in qs if not q.get("checked") and q.get("source") != "teacher"]
            for i in range(0, len(drop), 100):
                store.delete("exam_questions", {"id": _in(drop[i:i + 100])})
            qs = [q for q in qs if q["id"] not in set(drop)]
        counts = exam.get("counts") or {}
        have = {k: sum(1 for q in qs if q["kind"] == k) for k in KINDS}
        need = {k: max(0, counts.get(k, 0) - have[k]) for k in KINDS}
        stats, seen = class_stats(exam["course_id"], exam.get("book_id"))
        used = {q["bank_id"] for q in qs if q.get("bank_id")}
        orig_texts = []
        if exam.get("retake_of"):                       # 재시험: 원래 시험 문항과 겹치지 않게
            oq = _questions(exam["retake_of"])
            used |= {x for q in oq for x in (q.get("bank_id"), q.get("exported_id")) if x}
            orig_texts = [q["question"] for q in oq]
        sort = max([q.get("sort") or 0 for q in qs] + [0])
        new_rows = []
        # 1) 문제 은행
        for k in KINDS:
            n = round(need[k] * (exam.get("bank_percent") or 0) / 100)
            for c in bank_pick(exam, k, n, seen, used):
                sort += 1
                new_rows.append(_row(exam_id, c, sort))
                need[k] -= 1
        if new_rows:
            store.insert_rows("exam_questions", new_rows, returning=False)
        # 2) AI: 장마다 (쪽 수 × (1 + 반 오답률))
        units = {u["key"]: u for u in exam.get("units") or []}
        weights = {}
        for k, u in units.items():
            w = max(1, (u["end"] - u["start"] + 1))
            if exam.get("weak_focus", True):
                w *= 1 + wrong_rate(stats, k)
            weights[k] = w
        plan = plan_slots(exam, need, weights)
        jobs = []
        for k, slots in plan.items():
            for i in range(0, len(slots), PER_CALL_MAX):
                jobs.append((units[k], slots[i:i + PER_CALL_MAX], wrong_rate(stats, k) >= 0.4))
        store.patch("exams", {"id": f"eq.{exam_id}"}, {"gen_done": 0, "gen_total": len(jobs), "gen_error": ""})
        existing = [q["question"] for q in qs] + [r["question"] for r in new_rows] + orig_texts
        done, errors, short = [0], [], [0]
        lock = threading.Lock()
        last_ping = [time.time()]
        order = [0]

        def work(job):
            unit, slots, weak = job
            try:
                rows = ai_questions(exam, unit, slots, existing, weak)
                short[0] += len(slots) - len(rows)
                with lock:
                    out = []
                    for c in rows:
                        order[0] += 1
                        out.append(_row(exam_id, c, sort + order[0]))
                    if out:
                        store.insert_rows("exam_questions", out, returning=False)
            except Exception as e:  # noqa: BLE001
                errors.append(str(e)[:200])
            with lock:
                done[0] += 1
                store.patch("exams", {"id": f"eq.{exam_id}"}, {"gen_done": done[0]})
                if ping and time.time() - last_ping[0] > 240:
                    last_ping[0] = time.time()
                    try:
                        requests.get(ping, timeout=10)
                    except Exception:  # noqa: BLE001
                        pass

        with ThreadPoolExecutor(3) as pool:
            list(pool.map(work, jobs))
        _resort(exam_id)
        refresh_flags(exam)
        err = ""
        if errors:
            err = f"{len(errors)}/{len(jobs)}: {errors[0]}"
        elif short[0]:
            err = f"short:{short[0]}"
        store.patch("exams", {"id": f"eq.{exam_id}"}, {"status": "review", "gen_error": err, "updated_at": _now()})
        print(f"[exam] {exam_id} 출제 끝 {len(jobs)}번, 실패 {len(errors)}", flush=True)
    except Exception as e:  # noqa: BLE001
        print("[exam] 출제 실패", type(e).__name__, str(e)[:300], flush=True)
        try:
            store.patch("exams", {"id": f"eq.{exam_id}"}, {"status": "review", "gen_error": str(e)[:200]})
        except Exception:  # noqa: BLE001
            pass
    finally:
        with _run_lock:
            _running.discard(exam_id)


def _start_generate(exam_id, replace):
    threading.Thread(target=run_generate, args=(exam_id, replace), daemon=True).start()


def _resort(exam_id):
    """종류 순서(OX → 4지선다 → 단답형 → 서술형), 같은 종류는 장 순서로 번호를 다시 매긴다."""
    qs = _questions(exam_id)
    exam = _exam(exam_id)
    upos = {u["key"]: i for i, u in enumerate(exam.get("units") or [])}
    qs.sort(key=lambda q: (KINDS.index(q["kind"]), upos.get(q.get("unit_key"), 999), q.get("sort") or 0))
    for i, q in enumerate(qs, 1):
        if q.get("sort") != i:
            store.patch("exam_questions", {"id": f"eq.{q['id']}"}, {"sort": i})


def make_forms(exam, qs):
    """A형 = 원래 순서, B형 = 같은 종류 안에서 순서 섞기 + 4지선다 보기 섞기 (정답 번호는 자동으로 맞춤)."""
    rnd = random.Random(f"{exam['id']}:{len(qs)}")
    a = [q["id"] for q in qs]
    b = []
    for k in KINDS:
        part = [q["id"] for q in qs if q["kind"] == k]
        rnd.shuffle(part)
        b += part
    perm = {}
    for q in qs:
        if q["kind"] == "mc":
            p = list(range(4))
            while p == [0, 1, 2, 3]:
                rnd.shuffle(p)
            perm[q["id"]] = p
    return {"A": {"order": a, "perm": {}}, "B": {"order": b, "perm": perm}}


def _log(exam, user, action, qid=None, before=None, after=None):
    store.insert_rows("exam_changes", [{"id": str(uuid.uuid4()), "exam_id": exam["id"], "question_id": qid,
                                        "user_id": user["id"], "action": action, "before": before, "after": after,
                                        "created_at": _now()}], returning=False)


Q_FIELDS = ("kind", "question", "choices", "answer", "model_answer", "accept", "rubric", "explanation", "page", "difficulty")


def _q_out(q):
    return {k: q.get(k) for k in ("id", "sort", "kind", "question", "choices", "answer", "model_answer", "accept", "rubric",
                                  "explanation", "page", "unit_key", "unit_title", "difficulty", "source", "flags",
                                  "checked", "checked_at")} | {"exported": bool(q.get("exported_id"))}


def stats_of(exam, qs, wrong):
    counts = exam.get("counts") or {}
    by_kind = {k: {"have": sum(1 for q in qs if q["kind"] == k), "target": counts.get(k, 0)} for k in KINDS}
    total = len(qs) or 1
    by_diff = {d: {"have": sum(1 for q in qs if q.get("difficulty") == d),
                   "target_pct": (exam.get("difficulty") or DEFAULT_DIFF).get(d, 0),
                   "pct": round(100 * sum(1 for q in qs if q.get("difficulty") == d) / total)} for d in DIFFS}
    units = []
    for u in exam.get("units") or []:
        w = wrong.get(u["key"])
        units.append({"key": u["key"], "title": u["title"], "have": sum(1 for q in qs if q.get("unit_key") == u["key"]),
                      "wrong_pct": round(100 * w[0] / w[1]) if w and w[1] >= WEAK_MIN_TRIES else None,
                      "tries": w[1] if w else 0})
    return {"by_kind": by_kind, "by_diff": by_diff, "units": units, "points": total_points(exam, qs),
            "flagged": sum(1 for q in qs if q.get("flags") and not q.get("checked"))}


# ---- API ----

@router.get("/exams/courses/{cid}")
def course_exams(cid: str, user=Depends(accounts.current_user)):
    course = assessment._course(cid)
    if not assessment.can_view(user, course["id"]):
        _err(403, "forbidden")
    exams = store.select("exams", {"course_id": f"eq.{course['id']}", "select": "*", "order": "created_at.asc"})
    items = {i["id"]: i for i in assessment._items_of(course["id"])}
    qmap = {}
    if exams:
        for q in store.select("exam_questions", {"exam_id": _in([e["id"] for e in exams]), "select": "exam_id,checked"}):
            qmap.setdefault(q["exam_id"], []).append(q)
    grade = assessment.can_grade(user, course["id"])
    return {
        "course": {"id": course["id"], "name": course["name"]},
        "can_grade": grade,
        "exams": [_summary(e, qmap.get(e["id"], []), items) for e in exams],
        "theory_items": [{"id": i["id"], "name": i["name"], "weight": i["weight"]} for i in items.values() if i["kind"] == "theory"],
        "books": books_out(ready_books(), course["id"]) if grade else [],
        "defaults": {"counts": DEFAULT_COUNTS, "points": DEFAULT_POINTS, "difficulty": DEFAULT_DIFF, "minutes": 60,
                     "pass_score": 60, "bank_percent": 20},
    }


@router.post("/exams/courses/{cid}/presets")
def make_presets(cid: str, user=Depends(accounts.current_user)):
    """용접이론·조선이론·종합이론 시험 틀 3개를 기본값으로 만든다 (이미 있는 이름은 건너뜀, 같은 이름의 이론 항목과 연결)."""
    course = assessment._course(cid)
    if not assessment.can_grade(user, course["id"]):
        _err(403, "forbidden")
    have = {e["title"] for e in store.select("exams", {"course_id": f"eq.{course['id']}", "select": "title"})}
    items = {i["name"]: i["id"] for i in assessment._items_of(course["id"]) if i["kind"] == "theory"}
    rows = [_default_row(course["id"], t, items.get(t), user["id"]) for t in PRESETS if t not in have]
    if rows:
        store.insert_rows("exams", rows, returning=False)
    return {"ok": True, "created": len(rows)}


@router.post("/exams/courses/{cid}")
def create_exam(cid: str, body: ExamBody, user=Depends(accounts.current_user)):
    course = assessment._course(cid)
    if not assessment.can_grade(user, course["id"]):
        _err(403, "forbidden")
    if not (body.title or "").strip():
        _err(400, "ex_title_required")
    row = _default_row(course["id"], "시험", None, user["id"])
    row.update(_clean_body(body, course["id"], row))
    store.insert_rows("exams", [row], returning=False)
    return {"ok": True, "id": row["id"]}


@router.patch("/exams/{eid}")
def update_exam(eid: str, body: ExamBody, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    fields = _clean_body(body, exam["course_id"], exam)
    if fields:
        fields["updated_at"] = _now()
        store.patch("exams", {"id": f"eq.{exam['id']}"}, fields)
        if "units" in fields or "book_id" in fields:
            refresh_flags({**exam, **fields})
    return {"ok": True}


class ItemLinkBody(BaseModel):
    item_id: str = ""


@router.post("/exams/{eid}/item")
def link_item(eid: str, body: ItemLinkBody, user=Depends(accounts.current_user)):
    """평가표 항목 연결·바꾸기. 확정·시험 뒤에도 할 수 있고, 이미 낸 점수를 새 항목으로 옮긴다."""
    exam = _exam(eid)
    _guard(user, exam)
    if exam.get("retake_of"):
        _err(409, "ex_retake_item")                     # 재시험 점수는 원래 시험의 항목으로 들어감
    new_id = _clean_body(ExamBody(item_id=body.item_id), exam["course_id"], exam).get("item_id")
    old_id = exam.get("item_id")
    if new_id == old_id:
        return {"ok": True, "moved": 0}
    rows = store.select("exam_results", {"exam_id": f"eq.{exam['id']}", "select": "user_id,score,absent"})
    rids = [r["id"] for r in store.select("exams", {"retake_of": f"eq.{exam['id']}", "select": "id"})]
    uids = {r["user_id"] for r in rows}
    if rids:                                            # 재시험만 본 교육생 점수도 함께 옮긴다
        uids |= {r["user_id"] for r in store.select("exam_results", {"exam_id": _in(rids), "select": "user_id"})}
    if old_id:
        for uid in sorted(uids):
            store.delete("assessment_scores", {"item_id": f"eq.{old_id}", "user_id": f"eq.{uid}", "source": "eq.exam"})
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"item_id": new_id, "updated_at": _now()})
    moved = 0
    if new_id:
        import exam_paper
        e2 = {**exam, "item_id": new_id}
        for uid in sorted(uids):
            if exam_paper.best_score(e2, uid) is not None:
                exam_paper._apply_score(e2, uid, None, user["id"])
                moved += 1
    return {"ok": True, "moved": moved}


@router.delete("/exams/{eid}")
def delete_exam(eid: str, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    store.delete("exams", {"id": f"eq.{exam['id']}"})
    return {"ok": True}


def _review(exam):
    """틀린 개념 복습 (시험을 치른 뒤): 반에서 많이 틀린 장·끝나는 때."""
    if not is_done(exam):
        return None
    import exam_review
    try:
        return exam_review.exam_review(exam)
    except Exception as x:  # noqa: BLE001
        print("[exam] 복습 계산 실패", str(x)[:160], flush=True)
        return None


@router.get("/exams/{eid}")
def exam_detail(eid: str, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    qs = _questions(exam["id"])
    items = {i["id"]: i for i in assessment._items_of(exam["course_id"])}
    wrong, _ = class_stats(exam["course_id"], exam.get("book_id")) if exam.get("weak_focus", True) else ({}, set())
    course = assessment._course(exam["course_id"])
    changes = store.select("exam_changes", {"exam_id": f"eq.{exam['id']}", "select": "id,question_id,user_id,action,created_at",
                                            "order": "created_at.desc", "limit": "30"})
    names = {}
    uids = sorted({c["user_id"] for c in changes if c.get("user_id")})
    if uids:
        names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(uids), "select": "id,name"})}
    sort_of = {q["id"]: q.get("sort") for q in qs}
    book = None
    if exam.get("book_id"):
        rows = store.select("textbooks", {"id": f"eq.{exam['book_id']}", "select": "id,title"})
        book = rows[0] if rows else None
    import admin_settings
    orig = None
    if exam.get("retake_of"):
        rows = store.select("exams", {"id": f"eq.{exam['retake_of']}", "select": "id,title,item_id,pass_score"})
        orig = rows[0] if rows else None
    retakes = store.select("exams", {"retake_of": f"eq.{exam['id']}", "select": "id,title,status,targets", "order": "created_at.asc"})
    tset = set(exam.get("targets") or [])
    tnames = sorted(x["name"] for x in manage._students_of(exam["course_id"])[0] if x["id"] in tset) if tset else []
    return {
        "exam": {**_summary(exam, qs, items), "course_id": exam["course_id"], "course_name": course["name"],
                 "retake": {"id": orig["id"], "title": orig["title"], "item_name": (items.get(orig.get("item_id")) or {}).get("name"),
                            "pass_score": orig.get("pass_score")} if orig else None,
                 "target_names": tnames,
                 "retakes": [{"id": r["id"], "title": r["title"], "status": r["status"], "n": len(r.get("targets") or [])} for r in retakes],
                 "done": is_done(exam), "app_status": exam.get("app_status") or "closed",
                 "review": _review(exam),
                 "allow_translate": exam.get("allow_translate", True), "translate_on": admin_settings.exam_translate_on(),
                 "book_id": exam.get("book_id"), "book_title": book["title"] if book else None,
                 "units": exam.get("units") or [], "counts": exam.get("counts") or {}, "points": exam.get("points") or {},
                 "difficulty": exam.get("difficulty") or {}, "bank_percent": exam.get("bank_percent"),
                 "weak_focus": exam.get("weak_focus", True), "lesson_note": exam.get("lesson_note") or "",
                 "locked_at": exam.get("locked_at"), "forms_ready": bool((exam.get("forms") or {}).get("B")),
                 "theory_items": [{"id": i["id"], "name": i["name"], "weight": i["weight"]} for i in items.values() if i["kind"] == "theory"]},
        "questions": [_q_out(q) for q in qs],
        "stats": stats_of(exam, qs, wrong),
        "changes": [{"id": c["id"], "action": c["action"], "at": c["created_at"], "by": names.get(c.get("user_id"), ""),
                     "no": sort_of.get(c.get("question_id"))} for c in changes],
    }


class GenBody(BaseModel):
    replace: bool = False


@router.post("/exams/{eid}/generate")
def generate(eid: str, body: GenBody, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    if not exam.get("book_id") or not exam.get("units"):
        _err(400, "ex_no_range")
    if not sum((exam.get("counts") or {}).values()):
        _err(400, "ex_no_counts")
    import report
    if not report.configured():
        _err(503, "ai_not_configured")
    with _run_lock:
        if exam["id"] in _running:
            _err(409, "exam_generating")
        _running.add(exam["id"])
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"status": "generating", "gen_done": 0, "gen_total": 0, "gen_error": ""})
    _start_generate(exam["id"], body.replace)
    return {"ok": True}


class QuestionBody(BaseModel):
    kind: str
    question: str = ""
    choices: list[str] = []
    answer: int | None = None
    model_answer: str = ""
    accept: list[str] = []
    rubric: list[dict] = []
    explanation: str = ""
    page: int | None = None
    difficulty: str = "normal"
    unit_key: str = ""


def _unit_title(exam, key):
    for u in exam.get("units") or []:
        if u["key"] == key:
            return u["title"]
    return ""


@router.post("/exams/{eid}/questions")
def add_question(eid: str, body: QuestionBody, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    c = clean_question(body.model_dump(), strict=False)
    qs = _questions(exam["id"])
    if len(qs) >= TOTAL_MAX:
        _err(400, "ex_too_many")
    c.update({"unit_key": body.unit_key if _unit_title(exam, body.unit_key) else "",
              "unit_title": _unit_title(exam, body.unit_key)[:300], "source": "teacher"})
    row = _row(exam["id"], c, max([q.get("sort") or 0 for q in qs] + [0]) + 1)
    store.insert_rows("exam_questions", [row], returning=False)
    _resort(exam["id"])
    refresh_flags(exam)
    if exam["status"] == "draft":
        store.patch("exams", {"id": f"eq.{exam['id']}"}, {"status": "review"})
    return {"ok": True, "id": row["id"]}


@router.put("/exams/{eid}/questions/{qid}")
def edit_question(eid: str, qid: str, body: QuestionBody, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    if exam["status"] == "generating":
        _err(409, "exam_generating")
    q = _question(exam, qid)
    c = clean_question(body.model_dump(), strict=False)
    if body.unit_key and _unit_title(exam, body.unit_key):
        c.update({"unit_key": body.unit_key, "unit_title": _unit_title(exam, body.unit_key)[:300]})
    locked = exam["status"] == "locked"
    if locked and c["kind"] != q["kind"]:
        _err(409, "ex_locked_kind")
    if locked and c["kind"] == "short" and not c["rubric"]:
        _err(400, "ex_rubric_required")
    same = c["question"] == q["question"] and c["choices"] == (q.get("choices") or [])
    c["flags"] = [f for f in (q.get("flags") or []) if f in AI_FLAGS] if same else []
    if not locked:
        c.update({"checked": False, "checked_by": None, "checked_at": None})
    c["updated_at"] = _now()
    store.patch("exam_questions", {"id": f"eq.{q['id']}"}, c)
    if locked:
        _log(exam, user, "edit", q["id"], {k: q.get(k) for k in Q_FIELDS}, {k: c.get(k) for k in Q_FIELDS})
    _resort(exam["id"])
    refresh_flags(exam)
    return {"ok": True}


@router.delete("/exams/{eid}/questions/{qid}")
def delete_question(eid: str, qid: str, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    q = _question(exam, qid)
    store.delete("exam_questions", {"id": f"eq.{q['id']}"})
    _resort(exam["id"])
    refresh_flags(exam)
    return {"ok": True}


class CheckBody(BaseModel):
    checked: bool = True


@router.post("/exams/{eid}/questions/{qid}/check")
def check_question(eid: str, qid: str, body: CheckBody, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    q = _question(exam, qid)
    if body.checked and q["kind"] == "short" and not q.get("rubric"):
        _err(400, "ex_rubric_required")
    store.patch("exam_questions", {"id": f"eq.{q['id']}"}, {
        "checked": body.checked, "checked_by": user["id"] if body.checked else None,
        "checked_at": _now() if body.checked else None})
    return {"ok": True}


class CheckManyBody(BaseModel):
    ids: list[str]
    checked: bool = True


@router.post("/exams/{eid}/questions/check-many")
def check_many(eid: str, body: CheckManyBody, user=Depends(accounts.current_user)):
    """여러 문항을 한 번에 확인(또는 확인 취소). 서술형인데 채점 기준이 없으면 건너뛴다."""
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    want = set(body.ids)
    qs = [q for q in _questions(exam["id"]) if q["id"] in want]
    skipped = [q["id"] for q in qs if body.checked and q["kind"] == "short" and not q.get("rubric")]
    ok = [q["id"] for q in qs if q["id"] not in skipped]
    if ok:
        store.patch("exam_questions", {"id": _in(ok)}, {
            "checked": body.checked, "checked_by": user["id"] if body.checked else None,
            "checked_at": _now() if body.checked else None})
    return {"done": len(ok), "skipped": skipped}


def _replace_content(q, c):
    c.update({"checked": False, "checked_by": None, "checked_at": None, "updated_at": _now()})
    store.patch("exam_questions", {"id": f"eq.{q['id']}"}, c)


@router.post("/exams/{eid}/questions/{qid}/regenerate")
def regenerate_question(eid: str, qid: str, user=Depends(accounts.current_user)):
    """같은 장·종류·난이도로 AI 가 다시 만든다."""
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    q = _question(exam, qid)
    units = {u["key"]: u for u in exam.get("units") or []}
    unit = units.get(q.get("unit_key")) or (list(units.values())[0] if units else None)
    if not unit or not exam.get("book_id"):
        _err(400, "ex_no_range")
    import report
    if not report.configured():
        _err(503, "ai_not_configured")
    existing = [x["question"] for x in _questions(exam["id"])]
    try:
        rows = ai_questions(exam, unit, [(q["kind"], q.get("difficulty") or "normal")], existing)
    except RuntimeError as e:
        _err(502, str(e).split(":")[0])
    if not rows:
        _err(502, "dq_ai_failed")
    c = rows[0]
    c["bank_id"] = None
    _replace_content(q, c)
    refresh_flags(exam)
    return {"ok": True}


@router.post("/exams/{eid}/questions/{qid}/bank")
def bank_question(eid: str, qid: str, user=Depends(accounts.current_user)):
    """문제 은행의 같은 종류 문항으로 바꾼다 (같은 장 먼저, 이 반이 이미 받은 문제 빼고)."""
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    q = _question(exam, qid)
    _, seen = class_stats(exam["course_id"], exam.get("book_id"))
    used = {x["bank_id"] for x in _questions(exam["id"]) if x.get("bank_id")}
    same = [u for u in exam.get("units") or [] if u["key"] == q.get("unit_key")]
    picked = bank_pick(exam, q["kind"], 1, seen, used, same) if same else []
    if not picked:
        picked = bank_pick(exam, q["kind"], 1, seen, used)
    if not picked:
        _err(404, "ex_bank_empty")
    _replace_content(q, {**picked[0], "flags": []})
    refresh_flags(exam)
    return {"ok": True}


@router.get("/exams/{eid}/page/{page}")
def exam_page(eid: str, page: int, user=Depends(accounts.current_user)):
    """근거 쪽 그림 주소 (교사용)."""
    exam = _exam(eid)
    _guard(user, exam)
    if not exam.get("book_id"):
        _err(404, "not_found")
    rows = store.select("textbook_pages", {"book_id": f"eq.{exam['book_id']}", "page": f"eq.{page}",
                                           "select": "page,image_path,width,height"})
    if not rows:
        _err(404, "not_found")
    url = store.signed_urls(textbook.BUCKET, [rows[0]["image_path"]], 3600).get(rows[0]["image_path"])
    return {"page": page, "url": url, "width": rows[0].get("width") or 0, "height": rows[0].get("height") or 0}


@router.post("/exams/{eid}/lock")
def lock_exam(eid: str, user=Depends(accounts.current_user)):
    exam = _exam(eid)
    _guard(user, exam)
    _not_locked(exam)
    qs = _questions(exam["id"])
    if not qs:
        _err(400, "ex_empty")
    left = sum(1 for q in qs if not q.get("checked"))
    if left:
        _err(409, "ex_unchecked", n=left)
    forms = make_forms(exam, qs)
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"status": "locked", "forms": forms, "locked_at": _now(),
                                                      "locked_by": user["id"], "updated_at": _now()})
    _log(exam, user, "lock")
    return {"ok": True}


@router.post("/exams/{eid}/unlock")
def unlock_exam(eid: str, user=Depends(accounts.current_user)):
    """확정 취소 (시험을 치르기 전에만). 기록이 남는다."""
    exam = _exam(eid)
    _guard(user, exam)
    if exam["status"] != "locked":
        _err(409, "ex_not_locked")
    import exam_paper
    if exam_paper.has_results(exam["id"]):
        _err(409, "ex_has_results")
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"status": "review", "forms": {}, "locked_at": None, "locked_by": None, "app_status": "closed", "app_code": None,
                                                      "updated_at": _now()})
    _log(exam, user, "unlock")
    return {"ok": True}


# ---- 평가 7단계: 재시험 · 문제 은행 보내기 · 번역 허용 ----

def _retake_root(exam):
    return _exam(exam["retake_of"]) if exam.get("retake_of") else exam


@router.get("/exams/{eid}/retake-candidates")
def retake_candidates(eid: str, user=Depends(accounts.current_user)):
    """재시험 대상 후보: 불합격·결시·응시 안 한 교육생 (기본 선택), 합격한 교육생은 따로."""
    exam = _exam(eid)
    _guard(user, exam)
    root = _retake_root(exam)
    if root["status"] != "locked":
        _err(409, "ex_not_locked")
    import exam_paper
    pas = float(root.get("pass_score") or 0)
    out = []
    for st in sorted(exam_students(root), key=lambda x: x.get("name") or ""):
        best = exam_paper.best_score(root, st["id"])
        state = "none" if best is None and not exam_paper.has_row(root["id"], st["id"]) else (
            "absent" if best is None else ("passed" if best >= pas else "failed"))
        out.append({"id": st["id"], "name": st["name"], "state": state, "score": best})
    return {"exam": {"id": root["id"], "title": root["title"], "pass_score": root.get("pass_score")}, "students": out}


class RetakeBody(BaseModel):
    user_ids: list[str] = []


@router.post("/exams/{eid}/retake")
def make_retake(eid: str, body: RetakeBody, user=Depends(accounts.current_user)):
    """재시험 만들기: 원래 시험 설정을 그대로 복사하고 고른 교육생만 볼 수 있게. 문항은 새로 출제(원래 문항과 겹치지 않게)."""
    exam = _exam(eid)
    _guard(user, exam)
    root = _retake_root(exam)
    if root["status"] != "locked" or not is_done(root):
        _err(409, "ex_retake_not_done")
    allowed = {x["id"] for x in exam_students(root)}
    ids = sorted(set(body.user_ids) & allowed)
    if not ids:
        _err(400, "ex_retake_nobody")
    n = len(store.select("exams", {"retake_of": f"eq.{root['id']}", "select": "id"})) + 1
    title = f"{root['title']} 재시험" + (f" {n}" if n > 1 else "")
    row = _default_row(root["course_id"], title[:TITLE_MAX], None, user["id"])
    for k in ("book_id", "units", "counts", "points", "minutes", "pass_score", "difficulty", "bank_percent", "weak_focus",
              "lesson_note", "room", "allow_translate"):
        if k in root:
            row[k] = root[k]
    row.update({"retake_of": root["id"], "targets": ids})
    store.insert_rows("exams", [row], returning=False)
    return {"ok": True, "id": row["id"], "title": row["title"], "n": len(ids)}


class BankBody(BaseModel):
    question_ids: list[str] = []


BANK_SOURCE = "exam"


def bank_row(exam, q, user_id):
    """시험 문항 → 문제 은행(quiz_questions) 한 줄. 단답형 인정 답·서술형 채점 기준은 choices 칸에 (은행 규칙과 같게)."""
    if q["kind"] == "mc":
        choices = q.get("choices") or []
    elif q["kind"] == "word":
        choices = [a for a in q.get("accept") or [] if str(a).strip()]
    elif q["kind"] == "short":
        choices = [r.get("point") for r in q.get("rubric") or [] if str(r.get("point") or "").strip()]
    else:
        choices = []
    return {"id": str(uuid.uuid4()), "book_id": exam["book_id"], "unit_key": q.get("unit_key") or "",
            "unit_title": q.get("unit_title") or "", "kind": q["kind"], "question": q["question"], "choices": choices,
            "answer": q.get("answer"), "model_answer": q.get("model_answer") or "", "explanation": q.get("explanation") or "",
            "page": q.get("page"), "status": "active", "report_count": 0, "translations": {}, "source": BANK_SOURCE,
            "created_by": user_id}


@router.post("/exams/{eid}/to-bank")
def to_bank(eid: str, body: BankBody, user=Depends(accounts.current_user)):
    """끝난 시험의 문항을 골라 문제 은행으로 보낸다 (시험을 치른 뒤에만 — 미리 새면 안 되니까)."""
    exam = _exam(eid)
    _guard(user, exam)
    if not is_done(exam):
        _err(409, "ex_bank_not_done")
    if not exam.get("book_id"):
        _err(400, "ex_bank_no_book")
    want = set(body.question_ids)
    qs = [q for q in _questions(exam["id"]) if q["id"] in want]
    added, skipped = 0, 0
    for q in qs:
        if q.get("exported_id") or q.get("source") == "bank" or not q.get("unit_key"):
            skipped += 1
            continue
        r = bank_row(exam, q, user["id"])
        store.insert_rows("quiz_questions", [r], returning=False)
        store.patch("exam_questions", {"id": f"eq.{q['id']}"}, {"exported_id": r["id"]})
        added += 1
    return {"ok": True, "added": added, "skipped": skipped + len(want) - len(qs)}


class TranslateBody(BaseModel):
    allow: bool


@router.post("/exams/{eid}/translate")
def set_translate(eid: str, body: TranslateBody, user=Depends(accounts.current_user)):
    """이 시험에서 교육생이 번역을 볼 수 있게 할지 (시험 중에도 바꿀 수 있음)."""
    exam = _exam(eid)
    _guard(user, exam)
    store.patch("exams", {"id": f"eq.{exam['id']}"}, {"allow_translate": body.allow, "updated_at": _now()})
    return {"ok": True, "allow": body.allow}
