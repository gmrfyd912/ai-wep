"""평가 E5: 채점·결과 공개·성적표 (박사 승인 2026-11-30, SQL step28-exam-grade.sql).

- 서술형 AI 예비 채점: 앱으로 낸 서술형 답을 채점 기준·모범 답과 비교해 점수와 이유를 붙인다 (Haiku, 문항마다 한 번에 여러 명).
  비용이 들어 관리자 설정에서 켜야 쓸 수 있다 (기본 끔). AI 점수는 참고용이고, 교사가 확정해야 점수에 들어간다
  (한 명씩 고쳐 저장하거나, 'AI 점수 모두 확정').
- 결과 공개: 교사가 켜면 교육생이 점수·합격 여부·문항별 내 답·정답·해설을 본다 (박사 결정 9). 서술형 채점이 끝나야 켤 수 있다.
- 성적표 내려받기 (10분 서명 링크): 시험별 결과표(엑셀·PDF), 반 성적표(이론+실습 가중치 합계, 엑셀·PDF).
"""
import io
import threading
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import accounts
import admin_settings
import assessment
import daily
import exam as ex
import exam_paper as ep
import manage
import store
import textbook

router = APIRouter()
PER_CALL = 15
_running = set()
_lock = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


def _locked(eid, user):
    import exam_app
    e = ex._exam(eid)
    ex._guard(user, e)
    if e["status"] != "locked":
        _err(409, "ex_not_locked")
    return exam_app.sweep(e)


def _results(exam_id):
    return store.select("exam_results", {"exam_id": f"eq.{exam_id}", "select": "*"})


def _submitted_app(rows):
    return [r for r in rows if r.get("mode") == "app" and r.get("submitted_at")]


def need_marking(exam, qs, rows):
    """서술형이 있는 시험에서 교사가 아직 확정하지 않은 앱 답안 수."""
    if not any(q["kind"] == "short" for q in qs):
        return 0
    return sum(1 for r in _submitted_app(rows) if not r.get("graded_by"))


# ---- 서술형 AI 예비 채점 ----

SYSTEM = (
    "You grade short written answers for an official welding/shipbuilding vocational theory exam in Korea. "
    "Compare each student answer with the model answer and the scoring guide. Give partial credit per guide point "
    "only when the idea is clearly present (wording may differ; Korean spelling mistakes are fine). "
    "Do not reward length or guessing. Never exceed the full points. Reasons are one short Korean sentence naming "
    "which guide points were met or missed. Reply with JSON only."
)


def _ask_text(q, full, answers):
    guide = "\n".join(f"- {r.get('point')} ({r.get('score')} points)" for r in q.get("rubric") or [])
    lines = "\n".join(f'{k}: """{v}"""' for k, v in answers)
    return (
        f"Question: {q['question']}\nFull points: {full}\nModel answer: {q.get('model_answer') or ''}\n"
        f"Scoring guide:\n{guide or '- (none: judge against the model answer)'}\n\nStudent answers:\n{lines}\n\n"
        'Reply as {"marks": [{"id": "a1", "score": 0, "reason": "..."}]} with one entry per answer id.'
    )


def ai_mark_answers(q, full, answers):
    """[(키, 답)] → {키: (점수, 이유)} (0.5점 단위, 0~배점)."""
    out = daily._ask(textbook.model_name(), SYSTEM, _ask_text(q, full, answers), 4000, timeout=120)
    got = {}
    for m in (out or {}).get("marks") or []:
        try:
            s = float(m.get("score"))
        except (TypeError, ValueError):
            continue
        got[str(m.get("id"))] = (max(0.0, min(float(full), round(s * 2) / 2)), str(m.get("reason") or "")[:200])
    return got


def run_ai_mark(exam_id, redo=False):
    try:
        e = ex._exam(exam_id)
        qs = [q for q in ex._questions(exam_id) if q["kind"] == "short"]
        pts = e.get("points") or {}
        rows = [r for r in _submitted_app(_results(exam_id)) if redo or not r.get("graded_by")]
        ai = {r["user_id"]: dict(r.get("ai_marks") or {}) for r in rows}
        jobs = []
        for q in qs:
            todo = []
            for r in rows:
                if not redo and q["id"] in ai[r["user_id"]]:
                    continue
                text = str((r.get("answers") or {}).get(q["id"]) or "").strip()
                if not text:
                    ai[r["user_id"]][q["id"]] = {"score": 0, "reason": "답이 없어요."}
                else:
                    todo.append((r["user_id"], text))
            for i in range(0, len(todo), PER_CALL):
                jobs.append((q, todo[i:i + PER_CALL]))
        store.patch("exams", {"id": f"eq.{exam_id}"}, {"ai_mark_done": 0, "ai_mark_total": len(jobs), "ai_mark_error": ""})
        errors = []
        for n, (q, todo) in enumerate(jobs, 1):
            keys = {f"a{i + 1}": uid for i, (uid, _) in enumerate(todo)}
            try:
                got = ai_mark_answers(q, pts.get("short", 0), [(f"a{i + 1}", t) for i, (_, t) in enumerate(todo)])
                for k, uid in keys.items():
                    if k in got:
                        ai[uid][q["id"]] = {"score": got[k][0], "reason": got[k][1]}
            except Exception as err:  # noqa: BLE001
                errors.append(str(err)[:160])
            store.patch("exams", {"id": f"eq.{exam_id}"}, {"ai_mark_done": n})
        for uid, marks in ai.items():
            store.patch("exam_results", {"exam_id": f"eq.{exam_id}", "user_id": f"eq.{uid}"}, {"ai_marks": marks})
        store.patch("exams", {"id": f"eq.{exam_id}"}, {"ai_mark_status": "done",
                                                       "ai_mark_error": f"{len(errors)}/{len(jobs)}: {errors[0]}" if errors else ""})
    except Exception as err:  # noqa: BLE001
        print("[exam] AI 채점 실패", type(err).__name__, str(err)[:300], flush=True)
        try:
            store.patch("exams", {"id": f"eq.{exam_id}"}, {"ai_mark_status": "done", "ai_mark_error": str(err)[:200]})
        except Exception:  # noqa: BLE001
            pass
    finally:
        with _lock:
            _running.discard(exam_id)


def _start_ai_mark(exam_id, redo):
    threading.Thread(target=run_ai_mark, args=(exam_id, redo), daemon=True).start()


class AiMarkBody(BaseModel):
    redo: bool = False


@router.post("/exams/{eid}/ai-mark")
def ai_mark(eid: str, body: AiMarkBody, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    if not admin_settings.exam_ai_mark_on():
        _err(409, "ex_ai_mark_off")
    import report
    if not report.configured():
        _err(503, "ai_not_configured")
    if not any(q["kind"] == "short" for q in ex._questions(e["id"])):
        _err(409, "ex_no_short")
    if not _submitted_app(_results(e["id"])):
        _err(409, "ex_no_app_answers")
    with _lock:
        if e["id"] in _running:
            _err(409, "ex_ai_marking")
        _running.add(e["id"])
    store.patch("exams", {"id": f"eq.{e['id']}"}, {"ai_mark_status": "running", "ai_mark_done": 0, "ai_mark_total": 0})
    _start_ai_mark(e["id"], body.redo)
    return {"ok": True}


@router.post("/exams/{eid}/ai-mark/accept")
def ai_mark_accept(eid: str, user=Depends(accounts.current_user)):
    """교사가 아직 확정하지 않은 앱 답안에 AI 서술형 점수를 그대로 넣어 확정한다."""
    e = _locked(eid, user)
    qs = ex._questions(e["id"])
    shorts = [q["id"] for q in qs if q["kind"] == "short"]
    n = 0
    for r in _submitted_app(_results(e["id"])):
        if r.get("graded_by"):
            continue
        ai = r.get("ai_marks") or {}
        if any(q not in ai for q in shorts):
            continue
        marks_in = {q: ai[q]["score"] for q in shorts}
        saved, marks, raw, mx, score = ep.grade(e, qs, "A", r.get("answers") or {}, marks_in)
        store.patch("exam_results", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{r['user_id']}"}, {
            "answers": saved, "marks": marks, "raw_score": raw, "max_score": mx, "score": score,
            "graded_by": user["id"], "updated_at": _now()})
        ep._apply_score(e, r["user_id"], score, user["id"])
        n += 1
    return {"ok": True, "accepted": n, "left": need_marking(e, qs, _results(e["id"]))}


# ---- 결과 공개 ----

class OpenBody(BaseModel):
    open: bool = True


@router.post("/exams/{eid}/results-open")
def results_open(eid: str, body: OpenBody, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    if body.open:
        if e.get("app_status") == "open":
            _err(409, "ex_app_open")
        rows = _results(e["id"])
        if not rows:
            _err(409, "ex_no_results")
        left = need_marking(e, ex._questions(e["id"]), rows)
        if left:
            _err(409, "ex_need_marking", n=left)
    store.patch("exams", {"id": f"eq.{e['id']}"}, {"results_open": body.open, "results_opened_at": _now() if body.open else None})
    return {"ok": True, "results_open": body.open}


def _passed(e, r):
    return r.get("score") is not None and float(r["score"]) >= float(e.get("pass_score") or 0)


@router.get("/exams/my-results")
def my_results(user=Depends(accounts.current_user)):
    """교육생: 결과가 공개된 내 이론 시험."""
    if user["role"] != "student":
        return {"exams": []}
    cids = sorted(manage.course_ids_of(user["id"]))
    if not cids:
        return {"exams": []}
    exams = store.select("exams", {"course_id": ex._in(cids), "status": "eq.locked", "results_open": "eq.true", "select": "*"})
    if not exams:
        return {"exams": []}
    mine = {r["exam_id"]: r for r in store.select("exam_results", {"exam_id": ex._in([e["id"] for e in exams]),
                                                                   "user_id": f"eq.{user['id']}", "select": "*"})}
    out = []
    for e in sorted(exams, key=lambda x: x.get("results_opened_at") or "", reverse=True):
        r = mine.get(e["id"])
        if not r or (r.get("mode") == "app" and not r.get("submitted_at")):
            continue
        out.append({"id": e["id"], "title": e["title"], "absent": bool(r.get("absent")), "score": r.get("score"),
                    "raw_score": r.get("raw_score"), "max_score": r.get("max_score"), "pass_score": e.get("pass_score"),
                    "passed": _passed(e, r), "opened_at": e.get("results_opened_at")})
    return {"exams": out}


@router.get("/exams/{eid}/my-result")
def my_result(eid: str, user=Depends(accounts.current_user)):
    """교육생: 점수·합격 여부·문항별 내 답(내 형 번호)·정답·해설."""
    e = ex._exam(eid)
    if user["role"] != "student" or e["course_id"] not in manage.course_ids_of(user["id"]):
        _err(403, "forbidden")
    if e["status"] != "locked" or not e.get("results_open"):
        _err(404, "ex_results_closed")
    rows = store.select("exam_results", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{user['id']}", "select": "*"})
    r = rows[0] if rows else None
    if not r or (r.get("mode") == "app" and not r.get("submitted_at")):
        _err(404, "ex_no_result")
    qs = ex._questions(e["id"])
    pts = e.get("points") or {}
    form = r.get("form") or "A"
    perm = ((e.get("forms") or {}).get(form) or {}).get("perm") or {}
    ans = r.get("answers") or {}
    marks = r.get("marks") or {}
    items = []
    for n, q, ch, shown_ans in ep.form_items(e, qs, form):
        a = ans.get(q["id"])
        if q["kind"] == "mc" and isinstance(a, int) and q["id"] in perm:
            a = perm[q["id"]].index(a)
        full = pts.get(q["kind"], 0)
        got = float(marks.get(q["id"], 0) or 0)
        items.append({"no": n, "id": q["id"], "kind": q["kind"], "question": q["question"], "choices": ch if q["kind"] == "mc" else [],
                      "points": full, "got": got, "correct": got >= full and full > 0, "mine": a,
                      "answer": shown_ans if q["kind"] in ("ox", "mc") else None,
                      "model_answer": q.get("model_answer") or "", "accept": q.get("accept") or [],
                      "rubric": q.get("rubric") or [], "explanation": q.get("explanation") or "", "page": q.get("page")})
    return {"exam": {"id": e["id"], "title": e["title"], "form": form, "mode": r.get("mode"), "absent": bool(r.get("absent")),
                     "score": r.get("score"), "raw_score": r.get("raw_score"), "max_score": r.get("max_score") or ex.total_points(e, qs),
                     "pass_score": e.get("pass_score"), "passed": _passed(e, r)},
            "questions": [] if r.get("absent") else items}


# ---- 성적표 ----

def exam_report(e):
    """시험별 결과표: 교육생 줄 + 요약 + 문항별 정답률."""
    qs = ex._questions(e["id"])
    order = [q for _, q, _, _ in ep.form_items(e, qs, "A")]
    students = sorted(ex.exam_students(e), key=lambda s: s.get("name") or "")
    res = {r["user_id"]: r for r in _results(e["id"])}
    pts = e.get("points") or {}
    rows = []
    for i, s in enumerate(students, 1):
        r = res.get(s["id"])
        if not r:
            state = "미입력"
        elif r.get("absent"):
            state = "결시"
        elif r.get("mode") == "app" and not r.get("submitted_at"):
            state = "응시 중"
        else:
            state = "합격" if _passed(e, r) else "불합격"
        done = state in ("합격", "불합격")
        rows.append({"no": i, "name": s["name"], "mode": {"paper": "종이", "app": "앱"}.get((r or {}).get("mode"), ""),
                     "form": (r or {}).get("form") or "", "raw": (r or {}).get("raw_score") if done else None,
                     "score": (r or {}).get("score") if done else None, "state": state,
                     "marks": [((r or {}).get("marks") or {}).get(q["id"]) if done else None for q in order]})
    scored = [x["score"] for x in rows if x["score"] is not None]
    per_q = []
    for j, q in enumerate(order):
        got = [x["marks"][j] for x in rows if x["score"] is not None]
        full = pts.get(q["kind"], 0)
        per_q.append({"no": j + 1, "kind": ep.KIND_TITLE[q["kind"]], "question": q["question"], "points": full,
                      "rate": round(sum(1 for g in got if (g or 0) >= full and full) * 100 / len(got)) if got else None,
                      "avg": round(sum(float(g or 0) for g in got) / len(got), 1) if got else None})
    summary = {"n": len(scored), "avg": round(sum(scored) / len(scored), 1) if scored else None,
               "max": max(scored) if scored else None, "min": min(scored) if scored else None,
               "pass": sum(1 for x in rows if x["state"] == "합격"), "absent": sum(1 for x in rows if x["state"] == "결시")}
    return {"title": f"{e['title']} 결과표", "course": assessment._course(e["course_id"])["name"], "when": ep._when(e),
            "max_score": ex.total_points(e, qs), "pass_score": e.get("pass_score"), "rows": rows, "per_q": per_q,
            "summary": summary, "order_points": [pts.get(q["kind"], 0) for q in order]}


def course_report(cid):
    """반 성적표: 교육생 × 평가 항목(받은 점수·반영 점수) + 합계·순위."""
    c = assessment._course(cid)
    items = assessment._items_of(c["id"])
    students = sorted([s for s in manage._students_of(c["id"])[0] if s.get("status") in ("active", "graduated")],
                      key=lambda x: x["name"])
    scores = store.select("assessment_scores", {"item_id": assessment._in([i["id"] for i in items]), "select": "*"}) if items else []
    rows = []
    for s in students:
        mine = {x["item_id"]: float(x["score"]) for x in scores if x["user_id"] == s["id"]}
        total, missing = assessment.weighted(items, mine)
        rows.append({"name": s["name"], "scores": [mine.get(i["id"]) for i in items], "total": total, "missing": len(missing)})
    ranked = sorted((r["total"] for r in rows), reverse=True)
    for r in rows:
        r["rank"] = ranked.index(r["total"]) + 1 if rows else None
    return {"title": f"{c['name']} 성적표", "course": c["name"],
            "items": [{"name": i["name"], "kind": "이론" if i["kind"] == "theory" else "실습", "weight": float(i.get("weight") or 0)}
                      for i in items],
            "weight_sum": assessment._weight_sum(items), "rows": rows}


def _fmt(v):
    if v is None:
        return ""
    f = float(v)
    return str(int(f)) if f == int(f) else f"{f:.1f}"


def _xlsx(sheets):
    """[(시트 이름, [머리 줄...], [[칸...]...], 열 너비)] → 엑셀 bytes."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    wb = Workbook()
    wb.remove(wb.active)
    for name, heads, rows, widths in sheets:
        ws = wb.create_sheet(name[:31])
        for i, h in enumerate(heads):
            ws.append(h)
            for cell in ws[ws.max_row]:
                cell.font = Font(bold=True, size=12 if i == 0 else 10)
        start = ws.max_row
        for r in rows:
            ws.append(r)
        for cell in ws[start]:
            cell.fill = PatternFill("solid", fgColor="EEF1F6")
            cell.font = Font(bold=True)
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
        ws.freeze_panes = ws.cell(row=start + 1, column=3)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def exam_xlsx(d):
    s = d["summary"]
    heads = [[d["title"]], [f"과정 {d['course']}  시험일 {d['when'] or '-'}  만점 {d['max_score']}점  합격 {d['pass_score']}점(100점 기준)"],
             [f"응시 {s['n']}명  평균 {_fmt(s['avg'])}  최고 {_fmt(s['max'])}  최저 {_fmt(s['min'])}  합격 {s['pass']}명  결시 {s['absent']}명"], []]
    cols = ["번호", "이름", "방식", "형", "받은 점수", "100점 환산", "결과"] + [f"{i + 1}번({p})" for i, p in enumerate(d["order_points"])]
    rows = [cols] + [[r["no"], r["name"], r["mode"], r["form"], r["raw"], r["score"], r["state"]] + r["marks"] for r in d["rows"]]
    q_rows = [["번호", "종류", "문제", "배점", "만점 받은 비율(%)", "평균 점수"]] + [
        [q["no"], q["kind"], q["question"], q["points"], q["rate"], q["avg"]] for q in d["per_q"]]
    return _xlsx([("결과", heads, rows, [6, 14, 7, 5, 10, 10, 9] + [8] * len(d["order_points"])),
                  ("문항별 정답률", [[d["title"] + " · 문항별 정답률"], ["번호는 A형 기준이에요."], []], q_rows, [6, 8, 60, 6, 16, 10])])


def course_xlsx(d):
    heads = [[d["title"]], [f"반영 점수 = 점수 × 가중치 ÷ 100  (가중치 합 {_fmt(d['weight_sum'])})"], []]
    cols = ["번호", "이름"] + [f"{i['name']} ({i['kind']}, 가중치 {_fmt(i['weight'])})" for i in d["items"]] + ["합계", "순위", "빈 항목"]
    rows = [cols] + [[n, r["name"]] + r["scores"] + [r["total"], r["rank"], r["missing"]] for n, r in enumerate(d["rows"], 1)]
    return _xlsx([("성적표", heads, rows, [6, 14] + [16] * len(d["items"]) + [8, 6, 8])])


def _pdf_table(title, meta_lines, table, widths, landscape=False, footer=""):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape as land
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    ep._fonts()
    size = land(A4) if landscape else A4
    base = ParagraphStyle("b", fontName="Nanum", fontSize=9, leading=12, wordWrap="CJK")
    head = ParagraphStyle("h", parent=base, fontName="NanumB")
    width = size[0] - 30 * mm
    story = [Paragraph(ep._esc(title), ParagraphStyle("t", parent=base, fontName="NanumB", fontSize=15, leading=21, alignment=1)),
             Spacer(1, 2 * mm)]
    story += [Paragraph(ep._esc(m), ParagraphStyle("m", parent=base, alignment=1, textColor=colors.HexColor("#333333")))
              for m in meta_lines]
    story.append(Spacer(1, 4 * mm))
    data = [[Paragraph(ep._esc(_fmt(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else (v if v is not None else "")),
                       head if i == 0 else base) for v in row] for i, row in enumerate(table)]
    t = Table(data, colWidths=[width * w / sum(widths) for w in widths], repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#888888")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                           ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EEF1F6")),
                           ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    story.append(t)

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Nanum", 8)
        canvas.setFillColor(colors.HexColor("#777777"))
        canvas.drawCentredString(size[0] / 2, 8 * mm, f"{footer}  ·  {doc.page}쪽")
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=size, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                      title=title).build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()


def exam_pdf(d):
    s = d["summary"]
    table = [["번호", "이름", "방식", "형", "받은 점수", "100점 환산", "결과"]] + [
        [r["no"], r["name"], r["mode"], r["form"], r["raw"], r["score"], r["state"]] for r in d["rows"]]
    return _pdf_table(d["title"], [f"과정 {d['course']}   시험일 {d['when'] or '-'}   만점 {d['max_score']}점   합격 {d['pass_score']}점 (100점 기준)",
                                   f"응시 {s['n']}명   평균 {_fmt(s['avg'])}   최고 {_fmt(s['max'])}   최저 {_fmt(s['min'])}   합격 {s['pass']}명   결시 {s['absent']}명"],
                      table, [6, 16, 8, 6, 11, 11, 10], footer=d["title"])


def course_pdf(d):
    table = [["번호", "이름"] + [f"{i['name']}\n({i['kind']} {_fmt(i['weight'])})" for i in d["items"]] + ["합계", "순위"]] + [
        [n, r["name"]] + r["scores"] + [r["total"], r["rank"]] for n, r in enumerate(d["rows"], 1)]
    return _pdf_table(d["title"], [f"반영 점수 = 점수 × 가중치 ÷ 100   (가중치 합 {_fmt(d['weight_sum'])})   빈칸은 아직 점수 없음"],
                      table, [5, 14] + [12] * len(d["items"]) + [8, 6], landscape=len(d["items"]) > 4, footer=d["title"])


def _links(kind, oid, user, name):
    exp = int(time.time()) + ep.LINK_SECONDS
    return {"links": [{"fmt": f, "path": "/reports/file?t=" + ep.sign({"k": "report", "w": kind, "o": oid, "x": f, "exp": exp, "by": user["id"]})}
                      for f in ("xlsx", "pdf")], "expires_at": exp, "name": name}


@router.post("/exams/{eid}/report-links")
def exam_report_links(eid: str, user=Depends(accounts.current_user)):
    e = _locked(eid, user)
    return _links("exam", e["id"], user, e["title"])


@router.post("/assess/courses/{cid}/report-links")
def course_report_links(cid: str, user=Depends(accounts.current_user)):
    c = assessment._course(cid)
    if user["role"] == "student" or not assessment.can_view(user, c["id"]):
        _err(403, "forbidden")
    return _links("course", c["id"], user, c["name"])


@router.get("/reports/file")
def report_file(t: str):
    from urllib.parse import quote
    p = ep.unsign(t)
    if p.get("k") != "report" or p.get("w") not in ("exam", "course", "attend", "cert", "safety") or p.get("x") not in ("xlsx", "pdf"):
        _err(403, "bad_link")
    if p["w"] == "cert":     # 선급 시험 결과 (o = 과정 id)
        import cert
        d = cert.report(p["o"])
        data = cert.report_xlsx(d) if p["x"] == "xlsx" else cert.report_pdf(d)
    elif p["w"] == "safety":   # 안전 점검표 (o = "과정 id|달")
        import safety
        cid, _, month = str(p["o"]).partition("|")
        d = safety.report(cid, month)
        data = safety.report_xlsx(d) if p["x"] == "xlsx" else safety.report_pdf(d)
    elif p["w"] == "attend":   # 출석부 (o = "과정 id|달")
        import attendance
        cid, _, month = str(p["o"]).partition("|")
        d = attendance.report(cid, month)
        data = attendance.report_xlsx(d) if p["x"] == "xlsx" else attendance.report_pdf(d)
    elif p["w"] == "exam":
        d = exam_report(ex._exam(p["o"]))
    else:
        d = course_report(p["o"])
    if p["w"] not in ("attend", "cert", "safety"):
        data = (exam_xlsx if p["w"] == "exam" else course_xlsx)(d) if p["x"] == "xlsx" else (exam_pdf if p["w"] == "exam" else course_pdf)(d)
    media = "application/pdf" if p["x"] == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    name = f"{d['title']}.{p['x']}".replace("/", "-")
    return Response(data, media_type=media, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})
