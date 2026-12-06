"""수료 포트폴리오 (새 기능 6번, 박사 승인 2026-12-06 "추천대로 만들기", SQL step47-portfolio.sql).

교육생이 취업할 때 회사에 내는 PDF(A4 2쪽 안팎). 교육원 안 기록인 '종합 결과 평가표'(final_report.py)와 달리 잘한 것 위주:
반 순위·많이 틀린 개념·불합격 기록·보완할 점은 넣지 않는다.
- 머리: 이름·프로필 사진·과정·교육 기간(앱 활동 첫날~마지막 날)·교육기관 이름(관리자 설정)·발급일, 진짜 확인 QR
- 할 수 있는 용접: 형상·공정·자세마다 연습 횟수·최고 점수·최근 RECENT 장 선급 예비판정 통과율
- 선급 자격: 합격한 시험만 (cert.py) — 종류·날짜·자격 범위
- 대표 작품 사진 4장: 자세마다 최고 점수를 자동 추천, 교육생(또는 담당 교사)이 바꿀 수 있다
- 점수 변화(주별 평균), 이론·실습 평가 점수, 출석률
- 교사 추천 한마디: 교사가 확정해야 들어간다. 초안은 종합 결과 평가표의 '강점' 칸. 영어 PDF 용 영어 글은 확정할 때 AI 가 옮긴다(고칠 수 있음).
- 진짜 확인 페이지 /portfolio/v/{토큰}: 이름·과정·기간·자격·발급일만 (사진·점수 없음). 교육생이 끌 수 있고, 계정이 지워지면 함께 사라진다.
- 언어: 한국어·영어 (박사 결정). 과정 중 언제든 만들 수 있다.
- 관리자 켜기/끄기: 기능 전체, 교육생이 직접 만들기, QR 확인 페이지, 교육기관 이름.
"""
import io
import secrets
import time
import zipfile
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel

import accounts
import assessment
import attendance
import board
import cert
import exam_paper as ep
import final_report
import manage
import media
import rules
import scoring
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
PICKS = 4             # 대표 작품 사진 수
RECENT = 20           # 통과율: 공정·자세마다 최근 이만큼
SKILLS_MAX = 8        # '할 수 있는 용접' 표 줄 수
CANDIDATES = 24       # 사진 바꾸기 후보 수
NOTE_MAX = 600
LANGS = ("ko", "en")
DEFAULT = {"on": True, "self_make": True, "verify_on": True, "org_name": ""}
_cache = {"at": 0.0, "value": None}


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc).isoformat()


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("portfolio", DEFAULT), time.monotonic()
    return dict(c["value"])


class PortfolioSettings(BaseModel):
    on: bool = True
    self_make: bool = True
    verify_on: bool = True
    org_name: str = ""


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


@router.get("/portfolio/settings")
def get_settings(user=Depends(_need_admin)):
    return settings()


@router.put("/portfolio/settings")
def put_settings(body: PortfolioSettings, user=Depends(_need_admin)):
    value = {"on": body.on, "self_make": body.self_make, "verify_on": body.verify_on, "org_name": body.org_name.strip()[:60]}
    if store.select("app_settings", {"key": "eq.portfolio", "select": "key"}):
        store.patch("app_settings", {"key": "eq.portfolio"}, {"value": value, "updated_at": _now()})
    else:
        store.insert_rows("app_settings", {"key": "portfolio", "value": value}, returning=False)
    _cache["value"] = None
    return value


def _need_on():
    if not settings().get("on", True):
        _err(403, "portfolio_off")


# ---- 저장된 값 (대표 사진·교사 한마디·확인 토큰) ----

def _row(cid, uid):
    try:
        rows = store.select("portfolios", {"course_id": f"eq.{cid}", "user_id": f"eq.{uid}", "select": "*"})
    except Exception as e:  # noqa: BLE001
        if "portfolios" in str(e):
            _err(409, "portfolio_need_sql")
        raise
    return rows[0] if rows else {}


def _save(cid, uid, fields):
    store.upsert("portfolios", [{"course_id": cid, "user_id": uid, **fields, "updated_at": _now()}], on_conflict="course_id,user_id")


def _note_out(row):
    return {"text": row.get("note") or "", "en": row.get("note_en") or "", "confirmed_at": row.get("note_confirmed_at"),
            "status": "confirmed" if row.get("note_confirmed_at") else ("draft" if row.get("note") else "none")}


# ---- 권한 ----

def _student_of(cid, uid):
    uid = manage._uuid(uid)
    s = next((x for x in manage._students_of(cid)[0] if x["id"] == uid and x.get("status") in ("active", "graduated")), None)
    if not s:
        _err(404, "not_found")
    return s


def _guard(user, cid, uid=None, edit=False):
    """보기: 본인(교육생이 직접 만들기가 켜져 있을 때)·그 반 교사·행정·관리자. edit: 본인 또는 그 반 교사·관리자."""
    _need_on()
    c = assessment._course(cid)
    if user["role"] == "student":
        if not settings().get("self_make", True) or (uid and uid != user["id"]) or c["id"] not in manage.course_ids_of(user["id"]):
            _err(403, "forbidden")
    elif not assessment.can_view(user, c["id"]) or (edit and not assessment.can_grade(user, c["id"])):
        _err(403, "forbidden")
    return c


# ---- 기록 모으기 ----

def _shots(uid):
    rows = board.select_all("submissions", {"user_id": f"eq.{uid}", "status": "eq.ok", "select": store.LIST_SELECT,
                                            "order": "created_at.desc"}, cap=3000)
    crit = scoring.criteria()
    out = []
    for r in rows:
        sc = scoring.score_of_row(r, crit)
        if sc:
            out.append({"id": r["id"], "score": float(sc["score"]), "day": str(final_report._day(r.get("created_at")) or ""),
                        "work_type": r.get("work_type") or "plate", "process": r.get("process") or "", "position": r.get("position") or "",
                        "photo": r.get("photo_path"), "thumb": r.get("thumb_path") or r.get("photo_path")})
    return out          # 최신 순


def _skills(shots):
    """형상·공정·자세마다 횟수·최고 점수·최근 RECENT 장 선급 예비판정 통과율 (선급규정이 꺼져 있으면 None)."""
    groups = {}
    for x in shots:
        groups.setdefault((x["work_type"], x["process"], x["position"]), []).append(x)
    rs = rules.active_set()
    judged = {}
    if rs:
        ids = [x["id"] for g in groups.values() for x in g[:RECENT]]
        for i in range(0, len(ids), 100):
            for r in store.select("submissions", {"id": f"in.({','.join(ids[i:i + 100])})", "select": cert.SUB_COLS}):
                j = cert._judge(r, rs)
                if j and j.get("verdict"):
                    judged[r["id"]] = j["verdict"] == "pass"
    out = []
    for (wt, pr, po), g in groups.items():
        js = [judged[x["id"]] for x in g[:RECENT] if x["id"] in judged]
        out.append({"work_type": wt, "process": pr, "position": po, "n": len(g), "best": max(x["score"] for x in g),
                    "judged": len(js), "pass_rate": round(sum(js) * 100 / len(js)) if js else None})
    out.sort(key=lambda x: (-x["n"], -x["best"]))
    return out[:SKILLS_MAX]


def _candidates(shots):
    """사진 바꾸기 후보: 공정·자세마다 최고 점수 3장씩, 점수 높은 순."""
    per = {}
    for x in sorted(shots, key=lambda x: (-x["score"], x["day"])):
        lst = per.setdefault((x["work_type"], x["process"], x["position"]), [])
        if len(lst) < 3:
            lst.append(x)
    return sorted((x for g in per.values() for x in g), key=lambda x: -x["score"])[:CANDIDATES]


def default_picks(shots):
    """자동 추천: 많이 연습한 공정·자세 순으로 그 자세의 최고 점수 사진, 모자라면 남은 것 중 점수 높은 순."""
    groups = {}
    for x in shots:
        groups.setdefault((x["work_type"], x["process"], x["position"]), []).append(x)
    order = sorted(groups.values(), key=lambda g: -len(g))
    picks = [max(g, key=lambda x: (x["score"], x["day"]))["id"] for g in order][:PICKS]
    for x in sorted(shots, key=lambda x: -x["score"]):
        if len(picks) >= PICKS:
            break
        if x["id"] not in picks:
            picks.append(x["id"])
    return picks


def _attendance(cid, uid):
    try:
        if not attendance.is_on():
            return None
        sessions = [s for s in store.select("attendance_sessions", {"course_id": f"eq.{cid}", "select": "id,closes_at,ended_at"})
                    if not attendance._is_open(s)]
        if not sessions:
            return None
        marks = {}
        ids = [s["id"] for s in sessions]
        for i in range(0, len(ids), 150):
            for m in store.select("attendance_marks", {"session_id": f"in.({','.join(ids[i:i + 150])})", "user_id": f"eq.{uid}",
                                                       "select": "session_id,status"}):
                marks[m["session_id"]] = m["status"]
        counts = {}
        for s in sessions:
            k = marks.get(s["id"], "absent")
            counts[k] = counts.get(k, 0) + 1
        return {"rate": attendance._rate(counts), "days": len(sessions), "counts": counts}
    except Exception as e:  # noqa: BLE001 - 출석 표가 없으면 빼고 만든다
        print("[portfolio] 출석 못 읽음", str(e)[:120], flush=True)
        return None


def _quals(uid):
    """합격한 선급 시험만 (불합격·결시는 넣지 않는다)."""
    try:
        if not cert.is_on():
            return []
        mine = store.select("cert_takers", {"user_id": f"eq.{uid}", "result": "eq.pass", "select": "exam_id"})
        if not mine:
            return []
        exams = store.select("cert_exams", {"id": f"in.({','.join(t['exam_id'] for t in mine)})", "select": "id,test_id,exam_at"})
        tests = cert._tests_by_id([e["test_id"] for e in exams])
        out = []
        for e in exams:
            t = tests.get(e["test_id"])
            if t:
                out.append({"test_no": t.get("test_no") or "", "code": t.get("code") or "", "passed_on": str(final_report._day(e["exam_at"]) or ""),
                            "q_positions": t.get("q_positions") or "", "q_thickness": t.get("q_thickness") or "",
                            "q_diameter": t.get("q_diameter") or "", "q_joint": t.get("q_joint") or "", "q_filler": t.get("q_filler") or ""})
        out.sort(key=lambda q: q["passed_on"], reverse=True)
        return out
    except Exception as e:  # noqa: BLE001
        print("[portfolio] 선급 자격 못 읽음", str(e)[:120], flush=True)
        return []


def build(cid, uid, row=None):
    """포트폴리오 한 장에 들어갈 모든 값 (화면·PDF 모두 이걸 쓴다)."""
    c = assessment._course(cid)
    s = _student_of(c["id"], uid)
    row = _row(c["id"], s["id"]) if row is None else row
    rec = final_report.record(c["id"], s["id"], ([], {}, {}, {}))
    shots = _shots(s["id"])
    by_id = {x["id"]: x for x in shots}
    saved = [p for p in (row.get("picks") or []) if p in by_id][:PICKS]
    picks = saved or default_picks(shots)
    p = rec["photos"]
    return {
        "course": {"id": c["id"], "name": c["name"]},
        "student": {"id": s["id"], "name": s["name"], "avatar_path": s.get("avatar_path")},
        "period": rec["period"], "org": settings().get("org_name") or "",
        "skills": _skills(shots), "quals": _quals(s["id"]),
        "picks": [by_id[i] for i in picks], "picked_by_hand": bool(saved), "candidates": _candidates(shots),
        "photos": {"n": p["n"], "avg": p["avg"], "best": p["best"]["score"] if p["best"] else None,
                   "first_avg": p["first_avg"], "last_avg": p["last_avg"], "trend": p["trend"]},
        "theory": [x for x in rec["theory"] if not x["absent"]], "practice": rec["practice"],
        "attendance": _attendance(c["id"], s["id"]),
        "note": _note_out(row), "verify": {"token": row.get("verify_token"), "off": bool(row.get("verify_off")), "issued_at": row.get("issued_at")},
    }


def _public(d):
    """앱에 보낼 모양: 사진 열쇠 대신 서명 주소."""
    shots = d["picks"] + d["candidates"]
    urls = media.sign("photos", [x["thumb"] for x in shots] + [d["student"].get("avatar_path")])
    strip = lambda x: {**{k: v for k, v in x.items() if k not in ("photo", "thumb")}, "url": urls.get(x["thumb"])}  # noqa: E731
    st = settings()
    out = {**d, "picks": [strip(x) for x in d["picks"]], "candidates": [strip(x) for x in d["candidates"]],
           "student": {"id": d["student"]["id"], "name": d["student"]["name"], "avatar_url": urls.get(d["student"].get("avatar_path"))}}
    v = d["verify"]
    out["verify"] = {"enabled": bool(st.get("verify_on", True)), "off": v["off"], "issued_at": v["issued_at"],
                     "path": f"/portfolio/v/{v['token']}" if v["token"] and st.get("verify_on", True) and not v["off"] else None}
    return out


def draft_note(cid, uid):
    """교사 한마디 초안: 종합 결과 평가표의 '강점' 칸 (확정된 의견, 없으면 AI 초안)."""
    r = final_report._row(cid, uid) or {}
    for text in (r.get("opinion") if r.get("confirmed_at") else None, r.get("ai_text"), r.get("opinion")):
        lines = [ln for k, _, lines in final_report.parse_opinion(text or "") if k == "strengths" for ln in lines]
        if lines:
            return "\n".join(lines)[:NOTE_MAX]
    return ""


def _translate(text):
    import daily
    import textbook
    out = daily._ask(textbook.model_name(),
                     "Translate this Korean teacher's recommendation for a welding trainee into natural, plain English for an employer. "
                     "Keep the same lines and facts; do not add anything. Reply as {\"en\": \"...\"}.", text, 800, timeout=60)
    return str((out or {}).get("en") or "").strip()[:NOTE_MAX * 2]


# ---- API: 교육생 ----

@router.get("/portfolio/me")
def me(course: str = "", user=Depends(accounts.current_user)):
    st = settings()
    if not st.get("on", True):
        return {"on": False}
    if user["role"] != "student":
        return {"on": True, "self_make": True, "courses": []}
    if not st.get("self_make", True):
        return {"on": True, "self_make": False, "courses": []}
    mine = manage.course_ids_of(user["id"])
    courses = sorted(store.select("courses", {"id": f"in.({','.join(mine)})", "select": "id,name,sort"}) if mine else [],
                     key=lambda c: (c.get("sort") or 0, c["name"]))
    if not courses:
        return {"on": True, "self_make": True, "courses": []}
    cid = course if course in mine else courses[-1]["id"]
    try:
        d = build(cid, user["id"])
    except HTTPException as e:
        if (e.detail or {}).get("code") == "portfolio_need_sql":
            return {"on": True, "self_make": True, "need_sql": True, "courses": [{"id": c["id"], "name": c["name"]} for c in courses]}
        raise
    return {"on": True, "self_make": True, "courses": [{"id": c["id"], "name": c["name"]} for c in courses], "course_id": cid,
            "data": _public(d), "can_edit_note": False}


class PicksBody(BaseModel):
    picks: list[str] = []


def _set_picks(cid, uid, picks):
    own = {x["id"] for x in _shots(uid)}
    clean = []
    for p in picks:
        if p in own and p not in clean:
            clean.append(p)
    _save(cid, uid, {"picks": clean[:PICKS]})
    return clean[:PICKS]


class VerifyBody(BaseModel):
    off: bool = False


# ---- API: 교사·행정·관리자 ----

@router.get("/portfolio/courses/{cid}")
def course_list(cid: str, user=Depends(accounts.current_user)):
    c = _guard(user, cid)
    if user["role"] == "student":
        _err(403, "forbidden")
    rows = {r["user_id"]: r for r in _rows(c["id"])}
    studs = sorted([s for s in manage._students_of(c["id"])[0] if s.get("status") in ("active", "graduated")], key=lambda x: x["name"])
    return {"course": {"id": c["id"], "name": c["name"]}, "can_edit": assessment.can_grade(user, c["id"]),
            "students": [{"id": s["id"], "name": s["name"], "note": _note_out(rows.get(s["id"]) or {})["status"],
                          "issued": bool((rows.get(s["id"]) or {}).get("issued_at"))} for s in studs]}


def _rows(cid):
    try:
        return store.select("portfolios", {"course_id": f"eq.{cid}", "select": "*"})
    except Exception as e:  # noqa: BLE001
        if "portfolios" in str(e):
            _err(409, "portfolio_need_sql")
        raise


@router.get("/portfolio/courses/{cid}/students/{uid}")
def student_view(cid: str, uid: str, user=Depends(accounts.current_user)):
    c = _guard(user, cid, uid)
    d = build(c["id"], uid)
    can = user["role"] != "student" and assessment.can_grade(user, c["id"])
    return {"data": _public(d), "can_edit_note": can, "can_pick": user["role"] == "student" or can,
            "draft": draft_note(c["id"], d["student"]["id"]) if can else ""}


@router.put("/portfolio/courses/{cid}/students/{uid}/picks")
def put_picks(cid: str, uid: str, body: PicksBody, user=Depends(accounts.current_user)):
    c = _guard(user, cid, uid, edit=True)
    s = _student_of(c["id"], uid)
    return {"picks": _set_picks(c["id"], s["id"], body.picks)}


@router.put("/portfolio/courses/{cid}/students/{uid}/verify")
def put_verify(cid: str, uid: str, body: VerifyBody, user=Depends(accounts.current_user)):
    """확인 링크 끄기/켜기: 교육생 본인만."""
    c = _guard(user, cid, uid)
    if user["role"] != "student":
        _err(403, "forbidden")
    _save(c["id"], user["id"], {"verify_off": body.off})
    return {"off": body.off}


class NoteBody(BaseModel):
    note: str = ""
    note_en: str = ""
    confirm: bool | None = None     # True 확정, False 확정 취소, None 그대로


@router.put("/portfolio/courses/{cid}/students/{uid}/note")
def put_note(cid: str, uid: str, body: NoteBody, user=Depends(accounts.current_user)):
    c = _guard(user, cid, uid, edit=True)
    if user["role"] == "student":
        _err(403, "forbidden")
    s = _student_of(c["id"], uid)
    cur = _row(c["id"], s["id"])
    text, en = body.note.strip()[:NOTE_MAX], body.note_en.strip()[:NOTE_MAX * 2]
    if body.confirm and not text:
        _err(400, "portfolio_note_empty")
    if text != (cur.get("note") or "") and en == (cur.get("note_en") or ""):
        en = ""                       # 한국어를 고쳤는데 영어는 그대로면 다시 옮긴다
    fields = {"note": text, "note_en": en, "note_by": user["id"]}
    if body.confirm is True:
        fields["note_confirmed_at"] = _now()
        if not en:
            try:
                fields["note_en"] = _translate(text)
            except Exception as e:  # noqa: BLE001 - 못 옮기면 영어 PDF 에 한국어 그대로
                print("[portfolio] 영어로 못 옮김", str(e)[:120], flush=True)
    elif body.confirm is False:
        fields["note_confirmed_at"] = None
    _save(c["id"], s["id"], fields)
    return _note_out(_row(c["id"], s["id"]))


class LinkBody(BaseModel):
    uid: str = ""
    lang: str = "ko"


@router.post("/portfolio/courses/{cid}/links")
def links(cid: str, body: LinkBody, user=Depends(accounts.current_user)):
    """내려받기 링크 (10분): uid 가 있으면 그 교육생 PDF, 없으면 반 전체 ZIP (교사·행정·관리자)."""
    lang = body.lang if body.lang in LANGS else "ko"
    if user["role"] == "student":
        body.uid = body.uid or user["id"]
    c = _guard(user, cid, body.uid or None)
    exp = int(time.time()) + ep.LINK_SECONDS
    if body.uid:
        s = _student_of(c["id"], body.uid)
        _issue(c["id"], s["id"])
        t = ep.sign({"k": "portfolio", "c": c["id"], "u": s["id"], "l": lang, "exp": exp, "by": user["id"]})
        return {"fmt": "pdf", "path": "/portfolio/file?t=" + t, "expires_at": exp}
    for s in manage._students_of(c["id"])[0]:
        if s.get("status") in ("active", "graduated"):
            _issue(c["id"], s["id"])
    t = ep.sign({"k": "portfolio", "c": c["id"], "u": "", "l": lang, "exp": exp, "by": user["id"]})
    return {"fmt": "zip", "path": "/portfolio/file?t=" + t, "expires_at": exp}


def _issue(cid, uid):
    """처음 만들 때 확인 토큰·발급일을 정한다 (그 뒤로는 그대로)."""
    row = _row(cid, uid)
    if not row.get("verify_token"):
        _save(cid, uid, {"verify_token": secrets.token_urlsafe(12), "issued_at": _now()})


def _base(request):
    import os
    base = os.environ.get("PUBLIC_API_URL") or str(request.base_url)
    base = base.rstrip("/")
    if request.headers.get("x-forwarded-proto") == "https":
        base = base.replace("http://", "https://", 1)
    return base


@router.get("/portfolio/file")
def file(t: str, request: Request):
    from urllib.parse import quote
    p = ep.unsign(t)
    if p.get("k") != "portfolio" or not p.get("c"):
        _err(403, "bad_link")
    _need_on()
    c = assessment._course(p["c"])
    lang = p.get("l") if p.get("l") in LANGS else "ko"
    base = _base(request)
    word = "수료 포트폴리오" if lang == "ko" else "Portfolio"
    if p.get("u"):
        d = build(c["id"], p["u"])
        data = pdf(d, lang, base)
        name, mt = f"{d['student']['name']} {word}{'' if lang == 'ko' else ' (EN)'}.pdf", "application/pdf"
    else:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            studs = sorted([s for s in manage._students_of(c["id"])[0] if s.get("status") in ("active", "graduated")], key=lambda x: x["name"])
            for n, s in enumerate(studs, 1):
                z.writestr(f"{n:02d} {s['name']}.pdf".replace("/", "-"), pdf(build(c["id"], s["id"]), lang, base))
        data, name, mt = buf.getvalue(), f"{c['name']} {word}{'' if lang == 'ko' else ' (EN)'}.zip", "application/zip"
    return Response(data, media_type=mt, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name.replace('/', '-'))}"})


# ---- 진짜 확인 페이지 (로그인 없이) ----

def _h(t):
    return str(t or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


@router.get("/portfolio/v/{token}", response_class=HTMLResponse)
def verify_page(token: str):
    row = None
    st = settings()
    if st.get("on", True) and st.get("verify_on", True) and 8 <= len(token) <= 40:
        try:
            rows = store.select("portfolios", {"verify_token": f"eq.{token}", "select": "*"})
            row = rows[0] if rows and not rows[0].get("verify_off") else None
        except Exception:  # noqa: BLE001
            row = None
    body = ""
    if row:
        u = store.select("users", {"id": f"eq.{row['user_id']}", "select": "id,name,role,status"})
        c = store.select("courses", {"id": f"eq.{row['course_id']}", "select": "id,name"})
        if u and c and u[0]["role"] == "student" and u[0].get("status") in ("active", "graduated"):
            rec = final_report.record(c[0]["id"], u[0]["id"], ([], {}, {}, {}))
            per = rec["period"]
            quals = "".join(f"<li><b>{_h(q['test_no'])}</b> {_h(q['code'])} · {_h(q['passed_on'])}"
                            f"{' · ' + _h(q['q_positions']) if q['q_positions'] else ''}</li>" for q in _quals(u[0]["id"]))
            org = st.get("org_name") or ""
            body = (f"<div class='ok'>✔ 교육기관이 발급한 진짜 포트폴리오예요<br><small>This portfolio was issued by the training center.</small></div>"
                    f"<table><tr><th>이름 Name</th><td>{_h(u[0]['name'])}</td></tr>"
                    f"<tr><th>과정 Course</th><td>{_h(c[0]['name'])}</td></tr>"
                    f"<tr><th>교육 기간 Period</th><td>{_h(per['from'] or '-')} ~ {_h(per['to'] or '-')}</td></tr>"
                    + (f"<tr><th>교육기관 Center</th><td>{_h(org)}</td></tr>" if org else "")
                    + f"<tr><th>발급일 Issued</th><td>{_h(str(final_report._day(row.get('issued_at')) or ''))}</td></tr></table>"
                    + (f"<h3>선급 용접사 자격 · Class welder qualifications</h3><ul>{quals}</ul>" if quals else "")
                    + "<p class='s'>사진·점수는 개인정보라 이 페이지에 보이지 않아요. Photos and scores are not shown here.</p>")
    if not body:
        body = ("<div class='no'>확인할 수 없는 포트폴리오예요<br><small>This portfolio could not be verified "
                "(the link was turned off or the record no longer exists).</small></div>")
    html = ("<!doctype html><html lang='ko'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
            "<meta name='robots' content='noindex'><title>수료 포트폴리오 확인 · Portfolio check</title><style>"
            "body{font-family:-apple-system,'Noto Sans KR',sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#1E2A4A;background:#F6F8FB}"
            "h1{font-size:20px}.ok{background:#E8F5EC;color:#2E7D4F;padding:14px;border-radius:10px;font-weight:700}"
            ".no{background:#FDECEC;color:#B03A3A;padding:14px;border-radius:10px;font-weight:700}"
            "table{width:100%;border-collapse:collapse;margin-top:14px;background:#fff}th,td{border:1px solid #D5DAE3;padding:8px;text-align:left}"
            "th{background:#EEF1F6;width:38%;font-size:14px}h3{font-size:16px;margin-top:20px}.s{color:#666;font-size:13px}small{font-weight:400}"
            f"</style></head><body><h1>수료 포트폴리오 확인<br><small>Training portfolio check</small></h1>{body}</body></html>")
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


# ---- PDF ----

L = {
    "ko": {"title": "수료 포트폴리오", "sub": "용접 실습 기록 · AI W.E.P.", "name": "이름", "course": "과정", "period": "교육 기간",
           "org": "교육기관", "issued": "발급일", "qr": "QR을 찍으면 진짜인지 확인할 수 있어요", "skills": "할 수 있는 용접",
           "kind": "형상 · 공정 · 자세", "n": "연습 횟수", "best": "최고 점수", "pass": f"선급 예비판정 통과율(최근 {RECENT}장)",
           "times": "회", "pt": "점", "skills_note": "점수 100점 = 폭 균일 40 + 직진도 30 + 결함 30. 앱이 사진으로 분석한 AI 예비 점수예요.",
           "quals": "선급 용접사 자격", "test": "시험", "passed": "합격일", "range": "자격 범위", "noqual": "아직 합격한 시험이 없어요",
           "works": "대표 작품", "trend": "점수 변화", "trend_cap": "주별 사진 분석 평균 점수 (가로: 그 주 월요일)",
           "growth": "처음 5회 평균 {a}점 → 최근 5회 평균 {b}점", "total": "사진 분석 {n}회 · 평균 {avg}점 · 최고 {best}점",
           "evals": "평가 결과", "kind2": "구분", "evname": "이름", "date": "날짜", "score": "점수", "theory": "이론", "practice": "실습",
           "attend": "출석", "attend_v": "출석률 {r}% (출석 받은 {d}일 중 결석 {a}일)", "noeval": "아직 평가 기록이 없어요",
           "note": "담당 교사 추천", "note_cap": "담당 교사가 확인하고 확정한 글이에요.", "plate": "평판", "pipe": "배관",
           "footer": "수료 포트폴리오", "page": "쪽", "nophoto": "아직 분석한 사진이 없어요", "pos": "자세"},
    "en": {"title": "Welding Training Portfolio", "sub": "Practical welding record · AI W.E.P.", "name": "Name", "course": "Course",
           "period": "Training period", "org": "Training center", "issued": "Issued", "qr": "Scan to verify this portfolio",
           "skills": "Welding skills", "kind": "Product · Process · Position", "n": "Practice welds", "best": "Best score",
           "pass": f"Class rule pre-check pass rate (last {RECENT})", "times": "", "pt": "", "skills_note":
           "Score 100 = bead width uniformity 40 + straightness 30 + defects 30. AI pre-scores from photo analysis.",
           "quals": "Class welder qualifications", "test": "Test", "passed": "Passed on", "range": "Qualified range",
           "noqual": "No class welder test passed yet", "works": "Selected welds", "trend": "Score progress",
           "trend_cap": "Weekly average photo score (x: Monday of the week)", "growth": "First 5 avg {a} → latest 5 avg {b}",
           "total": "{n} welds analysed · avg {avg} · best {best}", "evals": "Assessment results", "kind2": "Type", "evname": "Name",
           "date": "Date", "score": "Score", "theory": "Theory", "practice": "Practical", "attend": "Attendance",
           "attend_v": "Attendance {r}% (absent {a} of {d} class days)", "noeval": "No assessment record yet",
           "note": "Instructor's recommendation", "note_cap": "Written and confirmed by the instructor.", "plate": "Plate", "pipe": "Pipe",
           "footer": "Training portfolio", "page": "p.", "nophoto": "No analysed photo yet", "pos": "Position"},
}


def _small_jpeg(data, edge=1000):
    """사진을 PDF 에 맞게 줄인다 (원본 3~4MB → 수백 KB)."""
    try:
        import cv2
        import numpy as np
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return None
        h, w = img.shape[:2]
        k = edge / max(h, w)
        if k < 1:
            img = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
        ok, out = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return (out.tobytes(), img.shape[1], img.shape[0]) if ok else None
    except Exception:  # noqa: BLE001
        return None


def _kind_label(x, T):
    return " ".join(v for v in (T["pipe"] if x["work_type"] == "pipe" else T["plate"], x["process"], x["position"]) if v)


def pdf(d, lang="ko", base=""):
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.charts.lineplots import LinePlot
    from reportlab.graphics.shapes import Drawing, String
    from reportlab.graphics.widgets.markers import makeMarker
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    T = L[lang]
    ep._fonts()
    W = A4[0] - 30 * mm
    navy, line, soft = colors.HexColor("#1E2A4A"), colors.HexColor("#C9D0DC"), colors.HexColor("#EEF1F6")
    base_st = ParagraphStyle("b", fontName="Nanum", fontSize=9.5, leading=13.5, wordWrap="CJK")
    bold = ParagraphStyle("bb", parent=base_st, fontName="NanumB")
    h2 = ParagraphStyle("h2", parent=base_st, fontName="NanumB", fontSize=12, leading=17, spaceBefore=8, spaceAfter=4, textColor=navy)
    small = ParagraphStyle("s", parent=base_st, fontSize=8, leading=11, textColor=colors.HexColor("#666666"))
    P = lambda t, st=base_st: Paragraph(ep._esc(str(t)).replace("\n", "<br/>"), st)  # noqa: E731
    f = final_report._f
    grid = [("GRID", (0, 0), (-1, -1), 0.5, line), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]

    def table(rows, widths, extra=()):
        t = Table([[x if not isinstance(x, str) else P(x, bold if i == 0 else base_st) for x in r] for i, r in enumerate(rows)],
                  colWidths=[W * w / sum(widths) for w in widths], repeatRows=1)
        t.setStyle(TableStyle(grid + [("BACKGROUND", (0, 0), (-1, 0), soft)] + list(extra)))
        return t

    def photo(path, w, h):
        data = final_report._photo(path)
        small_img = _small_jpeg(data) if data else None
        if not small_img:
            return None
        b, iw, ih = small_img
        k = min(w / iw, h / ih)
        return Image(io.BytesIO(b), width=iw * k, height=ih * k)

    s = d["student"]
    story = []

    # 머리: 사진 · 기본 정보 · QR
    v = d["verify"]
    qr_cell = P("")
    if base and v.get("token") and not v.get("off") and settings().get("verify_on", True):
        q = QrCodeWidget(f"{base}/portfolio/v/{v['token']}")
        b = q.getBounds()
        size = 26 * mm
        dw = Drawing(size, size, transform=[size / (b[2] - b[0]), 0, 0, size / (b[3] - b[1]), 0, 0])
        dw.add(q)
        qr_cell = [dw, P(T["qr"], ParagraphStyle("qc", parent=small, alignment=1, fontSize=7, leading=9))]
    av = photo(s.get("avatar_path"), 26 * mm, 32 * mm) or P("")
    period = f"{d['period']['from']} ~ {d['period']['to']}" if d["period"]["from"] else "-"
    info_rows = [[P(T["name"], bold), P(s["name"], ParagraphStyle("nm", parent=bold, fontSize=13, leading=17))],
                 [P(T["course"], bold), P(d["course"]["name"])], [P(T["period"], bold), P(period)]]
    if d["org"]:
        info_rows.append([P(T["org"], bold), P(d["org"])])
    info_rows.append([P(T["issued"], bold), P(str(datetime.now(KST).date()))])
    info = Table(info_rows, colWidths=[W * 0.17, W * 0.43])
    info.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.4, line), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                              ("TEXTCOLOR", (0, 0), (0, -1), navy)]))
    head = Table([[av, info, qr_cell]], colWidths=[W * 0.2, W * 0.6, W * 0.2])
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("ALIGN", (2, 0), (2, 0), "CENTER")]))
    title = Table([[P(T["title"], ParagraphStyle("t", parent=bold, fontSize=18, leading=24, textColor=colors.white)),
                    P(T["sub"], ParagraphStyle("ts", parent=base_st, fontSize=8.5, textColor=colors.HexColor("#DDE3EE"), alignment=2))]],
                  colWidths=[W * 0.6, W * 0.4])
    title.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), navy), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                               ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                               ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                               ("LINEBELOW", (0, 0), (-1, -1), 3, colors.HexColor("#F07A1A"))]))
    story += [title, Spacer(1, 4 * mm), head]

    # 1. 할 수 있는 용접
    story.append(P(f"1. {T['skills']}", h2))
    if d["skills"]:
        rows = [[T["kind"], T["n"], T["best"], T["pass"]]]
        for x in d["skills"]:
            rows.append([_kind_label(x, T), f"{x['n']}{T['times']}", f(x["best"], T["pt"]),
                         "-" if x["pass_rate"] is None else f"{x['pass_rate']}% ({x['judged']})"])
        story.append(table(rows, [36, 16, 16, 32]))
        story.append(P(T["skills_note"], small))
    else:
        story.append(P(T["nophoto"], small))

    # 2. 선급 자격
    story.append(P(f"2. {T['quals']}", h2))
    if d["quals"]:
        rows = [[T["test"], T["passed"], T["range"]]]
        for q in d["quals"]:
            rng = " · ".join(x for x in (q["q_positions"], q["q_thickness"], q["q_diameter"]) if x) or "-"
            rows.append([f"{q['test_no']} {q['code']}".strip(), q["passed_on"], rng])
        story.append(table(rows, [34, 18, 48]))
    else:
        story.append(P(T["noqual"], small))

    # 3. 대표 작품 (2 × 2)
    if d["picks"]:
        cw, ch = W / 2 - 4 * mm, 52 * mm
        cells = []
        for x in d["picks"][:PICKS]:
            img = photo(x["photo"] or x["thumb"], cw, ch) or P("")
            cap = P(f"{_kind_label(x, T)} · {f(x['score'], T['pt'])} · {x['day']}", ParagraphStyle("pc", parent=small, alignment=1))
            cells.append([img, cap])
        while len(cells) % 2:
            cells.append(P(""))
        grid_rows = [cells[i:i + 2] for i in range(0, len(cells), 2)]
        g = Table(grid_rows, colWidths=[W / 2, W / 2])
        g.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
        story.append(KeepTogether([P(f"3. {T['works']}", h2), g]))

    # 4. 점수 변화
    p = d["photos"]
    blk = [P(f"4. {T['trend']}", h2)]
    if p["n"]:
        blk.append(P(T["total"].format(n=p["n"], avg=f(p["avg"]), best=f(p["best"]))))
    if p["n"] >= 6:
        blk.append(P(T["growth"].format(a=f(p["first_avg"]), b=f(p["last_avg"])), bold))
    pts = [(i, w["avg"]) for i, w in enumerate(p["trend"]) if w["avg"] is not None]
    if len(pts) >= 2:
        dw = Drawing(W, 50 * mm)
        lp = LinePlot()
        lp.x, lp.y, lp.width, lp.height = 28, 20, W - 40, 50 * mm - 36
        lp.data = [pts]
        lp.lines[0].strokeColor = colors.HexColor("#F07A1A")
        lp.lines[0].strokeWidth = 1.8
        lp.lines[0].symbol = makeMarker("FilledCircle", size=3.5)
        lp.yValueAxis.valueMin, lp.yValueAxis.valueMax, lp.yValueAxis.valueStep = 0, 100, 20
        lp.yValueAxis.labels.fontName = lp.xValueAxis.labels.fontName = "Nanum"
        lp.yValueAxis.labels.fontSize = lp.xValueAxis.labels.fontSize = 7
        lp.xValueAxis.valueMin, lp.xValueAxis.valueMax = 0, max(1, len(p["trend"]) - 1)
        lp.xValueAxis.valueSteps = list(range(len(p["trend"])))
        lp.xValueAxis.labelTextFormat = lambda v: p["trend"][int(v)]["week"][5:] if 0 <= int(v) < len(p["trend"]) else ""
        dw.add(lp)
        dw.add(String(28, 50 * mm - 8, T["trend_cap"], fontName="Nanum", fontSize=8))
        blk.append(dw)
    if len(blk) > 1:
        story.append(KeepTogether(blk))

    # 5. 평가 결과 (이론·실습·출석) — 합격한 것만이 아니라 받은 점수를 그대로
    rows = [[T["kind2"], T["evname"], T["date"], T["score"]]]
    for x in d["theory"]:
        rows.append([T["theory"], x["title"], x["date"], f(x["score"])])
    for x in d["practice"]:
        rows.append([T["practice"], f"{x['title']} {x['kind']}".strip(), x["date"], f(x["score"])])
    a = d["attendance"]
    if a and a.get("rate") is not None:
        rows.append([T["attend"], T["attend_v"].format(r=a["rate"], d=a["days"], a=a["counts"].get("absent", 0)), "", ""])
    span = [("SPAN", (1, len(rows) - 1), (3, len(rows) - 1))] if a and a.get("rate") is not None else []
    blk = [P(f"5. {T['evals']}", h2)]
    blk.append(table(rows, [12, 56, 18, 14], span) if len(rows) > 1 else P(T["noeval"], small))
    story.append(KeepTogether(blk))

    # 6. 교사 추천 (확정된 것만)
    n = d["note"]
    if n["status"] == "confirmed" and n["text"]:
        text = n["en"] if lang == "en" and n["en"] else n["text"]
        box = Table([[P(text, ParagraphStyle("nt", parent=base_st, fontSize=10, leading=15))]], colWidths=[W])
        box.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.8, navy), ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F7F9FC")),
                                 ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                                 ("LEFTPADDING", (0, 0), (-1, -1), 8)]))
        story.append(KeepTogether([P(f"6. {T['note']}", h2), box, Spacer(1, 1.5 * mm), P(T["note_cap"], small)]))

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Nanum", 8)
        canvas.setFillColor(colors.HexColor("#777777"))
        canvas.drawCentredString(A4[0] / 2, 8 * mm, f"AI W.E.P. {T['footer']} · {s['name']} · {doc.page}{T['page']}" if lang == "ko"
                                 else f"AI W.E.P. {T['footer']} · {s['name']} · {T['page']} {doc.page}")
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=12 * mm, bottomMargin=14 * mm,
                      title=f"{T['title']} - {s['name']}").build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()
