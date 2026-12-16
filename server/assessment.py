"""평가 E1: 과정별 평가 항목(가중치) + 실습 평가 (박사 승인 2026-11-29, SQL step24-assessment.sql).

- 평가 항목: 과정마다 이름·종류(이론/실습)·가중치. 받은 점수(100점 만점) × 가중치 ÷ 100 이 평가표에 들어간다.
- 실습 평가 회차: 교사가 실습 항목에 대해 연다 (공정·자세·재질·형상 조건, 기간, 1인 올리는 횟수, 이면 필수).
  교육생은 기간 중 사진 분석에서 "평가로 올리기"를 체크해 올린다 (/analyze 의 eval_id).
  서버가 계산한 점수는 AI 예비점수일 뿐이고, 교사가 확정한 점수만 성적에 들어간다.
  평가 사진은 평가 기간이 끝날 때까지 갤러리·랭킹·남의 결과 보기에서 숨긴다 (eval_hide_until).
- 이론 항목 점수는 지금은 교사가 입력한다 (종이 시험). 앱 시험은 E2~E5 에서 이어 붙인다.

권한: 시스템관리자 = 모두, 교사 = 맡은 과정, 행정 관리자 = 평가표 보기만
(과정 관리 권한이 있는 행정 관리자는 평가 항목·가중치도 고칠 수 있음).
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import manage
import media
import scoring
import store

router = APIRouter()

KINDS = ("theory", "practice")
WORK_TYPES = ("plate", "pipe")
MAX_ITEMS = 30
MAX_TRIES = 5
NAME_MAX = 40
NOTE_MAX = 300
SPECIMEN_MAX = 20
# 교사가 점수를 고칠 때 고르는 이유 (화면 글자는 앱 번역)
REASONS = ("undercut", "overlap", "start_end", "spatter", "porosity", "crack", "bead_shape", "measure_error", "other")
EVAL_COLS = ("id,user_id,status,created_at,process,position,material,work_type,photo_path,thumb_path,check_thumb_path,"
             "width_min_mm:result->bead->width->min_mm,width_max_mm:result->bead->width->max_mm,straight_max_dev_mm,"
             "defect_types:result->defects,back_status:result->back->>status,height_summary:result->height->summary,fillet_summary:result->fillet->summary,"
             "eval_id,specimen_no,eval_status,eval_ai_score,eval_score,eval_reasons,eval_note,eval_at,late_upload")


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _iso(v):
    return v.isoformat() if isinstance(v, datetime) else v


def _parse_time(v):
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _in(ids):
    return f"in.({','.join(ids)})"


# ---- 권한 ----

def can_grade(u, course_id):
    """평가를 열고 점수를 확정할 수 있는지: 시스템관리자, 그 과정 교사."""
    if u["role"] == "admin":
        return True
    return u["role"] == "teacher" and course_id in manage.course_ids_of(u["id"])


def can_edit_items(u, course_id):
    return can_grade(u, course_id) or manage.can_manage_courses(u)


def can_view(u, course_id):
    return manage.can_view_course(u, course_id)


def _course(cid):
    rows = store.select("courses", {"id": f"eq.{manage._uuid(cid)}", "select": "id,name,active"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _item(iid):
    rows = store.select("assessment_items", {"id": f"eq.{manage._uuid(iid)}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _eval(eid):
    rows = store.select("practice_evals", {"id": f"eq.{manage._uuid(eid)}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _items_of(cid):
    return store.select("assessment_items", {"course_id": f"eq.{cid}", "select": "*", "order": "sort.asc,created_at.asc"})


def is_open(ev, now=None):
    now = now or _now()
    s, e = _parse_time(ev.get("starts_at")), _parse_time(ev.get("ends_at"))
    return not ev.get("closed_at") and s is not None and e is not None and s <= now < e


def eval_state(ev, now=None):
    """upcoming(시작 전) / open(진행 중) / ended(끝남)."""
    now = now or _now()
    if ev.get("closed_at") or (_parse_time(ev.get("ends_at")) or now) <= now:
        return "ended"
    return "open" if (_parse_time(ev.get("starts_at")) or now) <= now else "upcoming"


def hidden_now(row, now=None):
    """평가 기간이 안 끝난 평가 사진: 갤러리·랭킹·남의 결과 보기에서 숨긴다."""
    t = _parse_time(row.get("eval_hide_until")) if row.get("eval_hide_until") else None
    return t is not None and t > (now or _now())


def not_hidden_filter():
    """PostgREST or= 조건: 숨김 시각이 없거나 이미 지난 사진만 (갤러리·랭킹)."""
    return f"(eval_hide_until.is.null,eval_hide_until.lt.{_now().isoformat()})"


def _ev_out(ev, item=None):
    out = {k: ev.get(k) for k in ("id", "item_id", "course_id", "work_type", "process", "position", "material",
                                  "starts_at", "ends_at", "max_tries", "back_required", "note", "closed_at")}
    out["state"] = eval_state(ev)
    if item:
        out["item_name"] = item["name"]
        out["weight"] = item["weight"]
    return out


# ---- 교육생: 열려 있는 평가 · 사진 올릴 때 확인 ----

def _tries_used(eid, uid):
    rows = store.select("submissions", {"eval_id": f"eq.{eid}", "user_id": f"eq.{uid}", "select": "id,eval_status"})
    return sum(1 for r in rows if r.get("eval_status") != "excluded")


def open_evals_for(user):
    if user["role"] != "student":
        return []
    cids = list(manage.course_ids_of(user["id"]))
    if not cids:
        return []
    evs = [e for e in store.select("practice_evals", {"course_id": _in(cids), "select": "*", "order": "ends_at.asc"})
           if is_open(e)]
    if not evs:
        return []
    items = {i["id"]: i for i in store.select("assessment_items", {"id": _in(list({e["item_id"] for e in evs})), "select": "*"})}
    out = []
    for e in evs:
        o = _ev_out(e, items.get(e["item_id"]))
        o["tries_left"] = max(0, e["max_tries"] - _tries_used(e["id"], user["id"]))
        out.append(o)
    return out


@router.get("/assess/open")
def assess_open(user=Depends(accounts.current_user)):
    """사진 분석 화면: 지금 올릴 수 있는 실습 평가 (교육생만)."""
    return {"evals": open_evals_for(user)}


LATE_DAYS = 7   # 보관했다 올린 평가 사진을 마감 뒤 며칠까지 받을지 (예시 값)


def _late_ok(ev, taken_at, now=None):
    """약한 와이파이 대비 (박사 승인 2026-12-06): 휴대폰 '보낼 사진함'에 보관했다 늦게 올린 평가 사진.
    찍은 시각이 평가 기간 안이고, 마감 뒤 LATE_DAYS 일 안에 도착했으면 받는다."""
    t = _parse_time(taken_at) if taken_at else None
    if t is None or ev.get("closed_at"):
        return False
    now = now or _now()
    s, e = _parse_time(ev.get("starts_at")), _parse_time(ev.get("ends_at"))
    return (s is not None and e is not None and s <= t < e and t <= now + timedelta(minutes=5)
            and now - e <= timedelta(days=LATE_DAYS))


def check_upload(user, eval_id, work_type, process, position, material, has_back, taken_at=""):
    """/analyze 에서 평가로 올릴 때 확인. 통과하면 평가 회차를 돌려준다.
    taken_at: 보관했다 올린 사진의 찍은 시각 (마감 뒤 도착이면 ev['_late'] = True)."""
    if user["role"] != "student":
        _err(403, "eval_students_only")
    ev = _eval(eval_id)
    if ev["course_id"] not in manage.course_ids_of(user["id"]):
        _err(404, "not_found")
    if not is_open(ev):
        if not _late_ok(ev, taken_at):
            _err(409, "eval_not_open")
        ev = {**ev, "_late": True}
    if (ev.get("work_type") or "plate") != work_type:
        _err(400, "eval_condition")
    for col, v in (("process", process), ("position", position), ("material", material)):
        if ev.get(col) and ev[col] != v:
            _err(400, "eval_condition")
    # 이면 필수: 이면을 찍을 수 있는 평판 맞대기(G 자세)일 때만
    if ev.get("back_required") and not has_back and work_type == "plate" and not (position or "").upper().endswith("F"):
        _err(400, "eval_back_required")
    if _tries_used(ev["id"], user["id"]) >= ev["max_tries"]:
        _err(409, "eval_no_tries")
    return ev


def clean_specimen(v):
    v = (v or "").strip()[:SPECIMEN_MAX]
    return v or None


# ---- 교사: 과정의 평가 항목·회차 ----

class ItemIn(BaseModel):
    id: str | None = None
    name: str
    kind: str = "practice"
    weight: float = 0


class ItemsBody(BaseModel):
    items: list[ItemIn]


def _weight_sum(items):
    return round(sum(float(i.get("weight") or 0) for i in items), 2)


@router.get("/assess/courses/{cid}")
def course_assess(cid: str, user=Depends(accounts.current_user)):
    """평가 관리 화면: 평가 항목(가중치)과 실습 평가 회차들."""
    c = _course(cid)
    if not can_view(user, c["id"]):
        _err(404, "not_found")
    items = _items_of(c["id"])
    evs = store.select("practice_evals", {"course_id": f"eq.{c['id']}", "select": "*", "order": "starts_at.desc"}) if items else []
    subs = store.select("submissions", {"eval_id": _in([e["id"] for e in evs]), "select": "id,eval_id,eval_status,user_id"}) if evs else []
    students = [s for s in manage._students_of(c["id"])[0] if s.get("status") == "active"]
    out_items = []
    for i in items:
        mine = [e for e in evs if e["item_id"] == i["id"]]
        lst = []
        for e in mine:
            ss = [s for s in subs if s["eval_id"] == e["id"] and s.get("eval_status") != "excluded"]
            o = _ev_out(e)
            o["submitted"] = len({s["user_id"] for s in ss})
            o["confirmed"] = len({s["user_id"] for s in ss if s.get("eval_status") == "confirmed"})
            o["waiting"] = sum(1 for s in ss if s.get("eval_status") == "pending")
            lst.append(o)
        out_items.append({**{k: i.get(k) for k in ("id", "name", "kind", "weight", "sort")}, "evals": lst})
    return {"course": c, "items": out_items, "weight_sum": _weight_sum(items), "student_count": len(students),
            "can_edit": can_edit_items(user, c["id"]), "can_grade": can_grade(user, c["id"]),
            "reasons": list(REASONS)}


@router.put("/assess/courses/{cid}/items")
def put_items(cid: str, body: ItemsBody, user=Depends(accounts.current_user)):
    """평가 항목 목록을 통째로 저장 (순서 = 화면 순서). 점수나 평가 회차가 있는 항목은 지울 수 없다."""
    c = _course(cid)
    if not can_edit_items(user, c["id"]):
        _err(403, "forbidden")
    if len(body.items) > MAX_ITEMS:
        _err(400, "too_many")
    old = {i["id"]: i for i in _items_of(c["id"])}
    keep = set()
    clean = []
    for n, it in enumerate(body.items):
        name = (it.name or "").strip()[:NAME_MAX]
        if not name:
            _err(400, "name_required")
        if it.kind not in KINDS:
            _err(400, "bad_kind")
        if not 0 <= it.weight <= 100:
            _err(400, "bad_weight")
        if it.id:
            if it.id not in old:
                _err(404, "not_found")
            if old[it.id]["kind"] != it.kind and _in_use(it.id):
                _err(409, "item_in_use", name=old[it.id]["name"])
            keep.add(it.id)
        clean.append((it, name, n))
    for iid, i in old.items():
        if iid not in keep and _in_use(iid):
            _err(409, "item_in_use", name=i["name"])
    for iid in old:
        if iid not in keep:
            store.delete("assessment_items", {"id": f"eq.{iid}"})
    for it, name, n in clean:
        fields = {"name": name, "kind": it.kind, "weight": round(float(it.weight), 2), "sort": n}
        if it.id:
            store.patch("assessment_items", {"id": f"eq.{it.id}"}, fields)
        else:
            store.insert_rows("assessment_items", {"course_id": c["id"], **fields}, returning=False)
    return course_assess(cid, user)


def _in_use(iid):
    return bool(store.select("assessment_scores", {"item_id": f"eq.{iid}", "select": "user_id", "limit": "1"})
                or store.select("practice_evals", {"item_id": f"eq.{iid}", "select": "id", "limit": "1"}))


class EvalBody(BaseModel):
    work_type: str = "plate"
    process: str | None = None
    position: str | None = None
    material: str | None = None
    starts_at: str
    ends_at: str
    max_tries: int = 1
    back_required: bool = False
    note: str = ""


def _check_eval_body(b: EvalBody):
    if b.work_type not in WORK_TYPES:
        _err(400, "bad_work_type")
    s, e = _parse_time(b.starts_at), _parse_time(b.ends_at)
    if s is None or e is None:
        _err(400, "bad_time")
    if e <= s or (e - s).days > 31:
        _err(400, "bad_time")
    if e <= _now():
        _err(400, "bad_time")
    if not 1 <= b.max_tries <= MAX_TRIES:
        _err(400, "bad_tries")
    for v in (b.process, b.position, b.material):
        if v and (len(v) > 8 or not v.isalnum()):
            _err(400, "bad_field")
    return s, e


@router.post("/assess/items/{iid}/evals")
def open_eval(iid: str, body: EvalBody, user=Depends(accounts.current_user)):
    """실습 평가 열기 (실습 항목만)."""
    item = _item(iid)
    if not can_grade(user, item["course_id"]):
        _err(403, "forbidden")
    if item["kind"] != "practice":
        _err(400, "not_practice")
    s, e = _check_eval_body(body)
    row = store.insert_rows("practice_evals", {
        "item_id": item["id"], "course_id": item["course_id"], "work_type": body.work_type,
        "process": body.process or None, "position": body.position or None, "material": body.material or None,
        "starts_at": s.isoformat(), "ends_at": e.isoformat(), "max_tries": body.max_tries,
        "back_required": bool(body.back_required) and body.work_type == "plate" and not (body.position or "").endswith("F"),
        "note": (body.note or "").strip()[:NOTE_MAX], "created_by": user["id"]})[0]
    return _ev_out(row, item)


class EvalPatch(BaseModel):
    ends_at: str | None = None
    close: bool = False


@router.patch("/assess/evals/{eid}")
def patch_eval(eid: str, body: EvalPatch, user=Depends(accounts.current_user)):
    """끝나는 시각 바꾸기 / 지금 끝내기. 사진의 숨김 시각도 같이 맞춘다."""
    ev = _eval(eid)
    if not can_grade(user, ev["course_id"]):
        _err(403, "forbidden")
    fields = {}
    if body.close:
        fields["closed_at"] = _now().isoformat()
        hide = fields["closed_at"]
    elif body.ends_at:
        e = _parse_time(body.ends_at)
        if e is None or e <= (_parse_time(ev["starts_at"]) or _now()) or e <= _now():
            _err(400, "bad_time")
        fields["ends_at"] = e.isoformat()
        fields["closed_at"] = None
        hide = fields["ends_at"]
    else:
        _err(400, "nothing")
    row = store.patch("practice_evals", {"id": f"eq.{ev['id']}"}, fields)[0]
    store.patch("submissions", {"eval_id": f"eq.{ev['id']}"}, {"eval_hide_until": hide})
    return _ev_out(row)


@router.delete("/assess/evals/{eid}")
def delete_eval(eid: str, user=Depends(accounts.current_user)):
    """잘못 연 평가 지우기: 아직 아무도 올리지 않았을 때만."""
    ev = _eval(eid)
    if not can_grade(user, ev["course_id"]):
        _err(403, "forbidden")
    if store.select("submissions", {"eval_id": f"eq.{ev['id']}", "select": "id", "limit": "1"}):
        _err(409, "eval_has_photos")
    store.delete("practice_evals", {"id": f"eq.{ev['id']}"})
    return {"ok": True}


def _ai_score(row, crit):
    sc = scoring.score_of_row(row, crit)
    return sc["score"] if sc else None


@router.get("/assess/evals/{eid}")
def eval_detail(eid: str, user=Depends(accounts.current_user)):
    """평가 회차 한 개: 반 교육생 모두와 각자 올린 평가 사진 (AI 예비점수·확정 점수)."""
    ev = _eval(eid)
    if not can_view(user, ev["course_id"]):
        _err(404, "not_found")
    item = _item(ev["item_id"])
    students = [s for s in manage._students_of(ev["course_id"])[0] if s.get("status") == "active"]
    subs = store.select("submissions", {"eval_id": f"eq.{ev['id']}", "select": EVAL_COLS, "order": "created_at.asc"})
    crit = scoring.criteria()
    urls = media.sign("photos", [r.get("thumb_path") or r.get("photo_path") for r in subs])
    avatars = media.avatars_of(students)
    by_user = {}
    for r in subs:
        by_user.setdefault(r["user_id"], []).append({
            "id": r["id"], "created_at": r["created_at"], "status": r.get("status"),
            "specimen_no": r.get("specimen_no"), "eval_status": r.get("eval_status") or "pending",
            "ai_score": r.get("eval_ai_score") if r.get("eval_ai_score") is not None else _ai_score(r, crit),
            "score": r.get("eval_score"), "reasons": r.get("eval_reasons") or [], "note": r.get("eval_note") or "",
            "has_back": bool(r.get("back_status")), "late": bool(r.get("late_upload")),
            "photo_url": urls.get(r.get("thumb_path") or r.get("photo_path")),
            "photo_key": r.get("thumb_path") or r.get("photo_path")})
    rows = []
    for s in sorted(students, key=lambda x: x["name"]):
        mine = by_user.get(s["id"], [])
        rows.append({"id": s["id"], "name": s["name"], **(avatars.get(s["id"]) or {}), "subs": mine,
                     "best": max((x["score"] for x in mine if x["eval_status"] == "confirmed" and x["score"] is not None), default=None)})
    return {"eval": _ev_out(ev, item), "students": rows, "can_grade": can_grade(user, ev["course_id"]),
            "reasons": list(REASONS)}


class GradeBody(BaseModel):
    action: str = "confirm"        # confirm(확정) / exclude(제외: 다시 올릴 기회) / reopen(확정 취소)
    score: float | None = None
    reasons: list[str] = []
    note: str = ""


def recompute_practice(item_id, uid, by):
    """실습 항목 점수 = 그 항목의 평가 회차들에서 교사가 확정한 사진 중 가장 높은 점수."""
    evs = [e["id"] for e in store.select("practice_evals", {"item_id": f"eq.{item_id}", "select": "id"})]
    subs = store.select("submissions", {"eval_id": _in(evs), "user_id": f"eq.{uid}", "eval_status": "eq.confirmed",
                                        "select": "id,eval_score"}) if evs else []
    subs = [s for s in subs if s.get("eval_score") is not None]
    cur = store.select("assessment_scores", {"item_id": f"eq.{item_id}", "user_id": f"eq.{uid}", "select": "*"})
    if not subs:
        if cur and cur[0].get("source") == "practice":
            store.delete("assessment_scores", {"item_id": f"eq.{item_id}", "user_id": f"eq.{uid}"})
        return None
    best = max(subs, key=lambda s: float(s["eval_score"]))
    store.upsert("assessment_scores", {"item_id": item_id, "user_id": uid, "score": float(best["eval_score"]),
                                       "source": "practice", "submission_id": best["id"], "note": "",
                                       "updated_by": by, "updated_at": _now().isoformat()}, "item_id,user_id")
    return float(best["eval_score"])


@router.post("/assess/submissions/{sid}/grade")
def grade(sid: str, body: GradeBody, user=Depends(accounts.current_user)):
    """교사가 평가 사진 점수를 확정·제외·확정 취소."""
    row = store.get(manage._uuid(sid))
    if not row or not row.get("eval_id"):
        _err(404, "not_found")
    ev = _eval(row["eval_id"])
    if not can_grade(user, ev["course_id"]):
        _err(403, "forbidden")
    if body.action not in ("confirm", "exclude", "reopen"):
        _err(400, "bad_action")
    reasons = [r for r in dict.fromkeys(body.reasons) if r in REASONS]
    fields = {"eval_by": user["id"], "eval_at": _now().isoformat(), "eval_note": (body.note or "").strip()[:NOTE_MAX],
              "eval_reasons": reasons}
    if body.action == "confirm":
        if body.score is None or not 0 <= body.score <= 100:
            _err(400, "bad_score")
        ai = row.get("eval_ai_score")
        if ai is not None and abs(float(ai) - body.score) >= 0.5 and not reasons and not fields["eval_note"]:
            _err(400, "reason_required")  # AI 예비점수와 다르게 확정하면 이유를 남긴다
        fields |= {"eval_status": "confirmed", "eval_score": round(float(body.score), 1)}
    elif body.action == "exclude":
        fields |= {"eval_status": "excluded", "eval_score": None}
    else:
        fields |= {"eval_status": "pending", "eval_score": None}
    store.update(row["id"], fields)
    best = recompute_practice(ev["item_id"], row["user_id"], user["id"])
    return {"ok": True, "eval_status": fields["eval_status"], "item_score": best}


# ---- 평가표 ----

class ScoreBody(BaseModel):
    score: float | None = None    # None = 지우기
    note: str = ""


@router.put("/assess/items/{iid}/scores/{uid}")
def put_score(iid: str, uid: str, body: ScoreBody, user=Depends(accounts.current_user)):
    """교사가 점수 직접 입력 (이론평가 종이 시험 등). 실습 항목은 사진 확정 점수가 우선."""
    item = _item(iid)
    if not can_grade(user, item["course_id"]):
        _err(403, "forbidden")
    manage._uuid(uid)
    if item["course_id"] not in manage.course_ids_of(uid):
        _err(404, "not_found")
    if body.score is None:
        store.delete("assessment_scores", {"item_id": f"eq.{item['id']}", "user_id": f"eq.{uid}"})
        if item["kind"] == "practice":
            recompute_practice(item["id"], uid, user["id"])
        return {"ok": True}
    if not 0 <= body.score <= 100:
        _err(400, "bad_score")
    store.upsert("assessment_scores", {"item_id": item["id"], "user_id": uid, "score": round(float(body.score), 1),
                                       "source": "manual", "submission_id": None,
                                       "note": (body.note or "").strip()[:NOTE_MAX],
                                       "updated_by": user["id"], "updated_at": _now().isoformat()}, "item_id,user_id")
    return {"ok": True}


def weighted(items, scores_by_item):
    """반영 점수 합계: 점수 × 가중치 ÷ 100. 점수 없는 항목은 missing 에 넣는다."""
    total, missing = 0.0, []
    for i in items:
        s = scores_by_item.get(i["id"])
        if s is None:
            missing.append(i["id"])
            continue
        total += float(s) * float(i.get("weight") or 0) / 100
    return round(total, 1), missing


@router.get("/assess/courses/{cid}/sheet")
def course_sheet(cid: str, user=Depends(accounts.current_user)):
    """반 평가표: 교육생 × 평가 항목 (받은 점수와 반영 점수, 합계)."""
    c = _course(cid)
    if not can_view(user, c["id"]):
        _err(404, "not_found")
    items = _items_of(c["id"])
    students = sorted([s for s in manage._students_of(c["id"])[0] if s.get("status") in ("active", "graduated")],
                      key=lambda x: x["name"])
    scores = store.select("assessment_scores", {"item_id": _in([i["id"] for i in items]), "select": "*"}) if items else []
    rows = []
    for s in students:
        mine = {x["item_id"]: x for x in scores if x["user_id"] == s["id"]}
        total, missing = weighted(items, {k: v["score"] for k, v in mine.items()})
        rows.append({"id": s["id"], "name": s["name"],
                     "scores": {k: {"score": float(v["score"]), "source": v.get("source"), "note": v.get("note") or ""}
                                for k, v in mine.items()},
                     "total": total, "missing": len(missing)})
    return {"course": c, "items": [{k: i.get(k) for k in ("id", "name", "kind", "weight")} for i in items],
            "weight_sum": _weight_sum(items), "rows": rows, "can_grade": can_grade(user, c["id"])}


@router.get("/assess/me")
def my_assess(user=Depends(accounts.current_user)):
    """교육생: 내 평가 점수 (교사가 확정한 것만) + 확인 중인 평가 사진."""
    out = []
    for cid in sorted(manage.course_ids_of(user["id"])):
        items = _items_of(cid)
        if not items:
            continue
        c = store.select("courses", {"id": f"eq.{cid}", "select": "id,name"})
        scores = {x["item_id"]: float(x["score"]) for x in store.select(
            "assessment_scores", {"item_id": _in([i["id"] for i in items]), "user_id": f"eq.{user['id']}", "select": "item_id,score"})}
        evs = store.select("practice_evals", {"course_id": f"eq.{cid}", "select": "id,item_id"})
        pend = store.select("submissions", {"eval_id": _in([e["id"] for e in evs]), "user_id": f"eq.{user['id']}",
                                            "eval_status": "eq.pending", "select": "id,eval_id"}) if evs else []
        ev_item = {e["id"]: e["item_id"] for e in evs}
        waiting = {ev_item[p["eval_id"]] for p in pend if p["eval_id"] in ev_item}
        total, missing = weighted(items, scores)
        out.append({"course": c[0] if c else {"id": cid, "name": ""}, "weight_sum": _weight_sum(items), "total": total,
                    "items": [{"id": i["id"], "name": i["name"], "kind": i["kind"], "weight": i["weight"],
                               "score": scores.get(i["id"]),
                               "applied": round(scores[i["id"]] * float(i["weight"] or 0) / 100, 1) if i["id"] in scores else None,
                               "waiting": i["id"] in waiting} for i in items]})
    return {"courses": out, "open": open_evals_for(user)}
