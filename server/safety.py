"""안전 점검 체크 (새 기능 7번, 박사 승인 2026-12-06 "진행안대로 만들기"). 관리자가 켜야 보이고, 기본은 꺼짐.

박사가 알려 준 현장 방식 (2026-12-06):
- 당번 2명이 시설을 연다·닫는다. 반 명단 번호 순서로 2명씩 한 주 (1·2번 → 3·4번 → … → 끝 번호 다음엔 다시 1·2번),
  매주 금요일 인수인계. 퇴교한 사람은 빼고 이어진다.
- 아침 출근하자마자(07:00~07:50) 실습장 창문을 모두 열고 사진을 올린다 (windows).
- 실습장 투입 때 공기·산소·에틸렌 밸브(필요하면 알곤)를 열고 메인 전원을 켠다 (open).
- 실습이 끝나면 창문을 닫고, 밸브를 잠그고, 메인 전원을 내리고 사진을 올린다 (close).
- 07:50 까지 창문 사진이 없으면, 16:50 까지 닫기 사진이 없으면 교사와 당번에게 알림 (시각은 관리자 설정).
- 실습장은 4층(주로)·2층.
- 교육생은 하루 첫 실습장 투입 때 한 번 보호구 착용 순서대로 점검한다. 오후엔 다시 점검하지 않는다 (착용은 필수).
  순서: 작업복·8인치 안전화(단화·4·6인치 안 됨)·안전화 끈 묶기+각반 → 이어플러그 → 용접두건 → 방진마스크 → 안전모 →
  용접면 → 가죽앞치마 → 가죽팔토시 → 가죽용접장갑.
- 보호구 사진 AI 확인은 선택. 이어플러그는 두건에, 끈과 바짓단을 같이 묶었는지는 각반에 가려 사진으로 판단하지 않는다.
  얼굴이 나오는 사진이라 서버에 남기지 않고 결과만 남긴다.
- "여기 위험해요" 신고, 매일 안전 OX 1문제와 '웰디의 조선소' 보상, 관리자가 켜면 보호구 점검 안 한 날 실습 사진 막기(평가 사진은 안 막음).
알림은 /health (keep-awake 가 두드림) 에서 maybe_alerts() 가 확인한다. 반 명단·당번을 정한 반만 알림이 간다.
"""
import base64
import csv
import io
import json
import re
import threading
import time
import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

import accounts
import inbox
import notice
import manage
import push
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
TIME_RE = re.compile(r"^\d{2}:\d{2}$")
LANGS = ("ko", "en", "vi", "th", "fil", "uz", "id", "es")

# 보호구 착용 순서 (박사 2026-12-06). 글자는 앱 번역(sf_item_<열쇠>)에 있다.
PPE = ("clothes", "boots", "lace", "earplug", "hood", "dustmask", "helmet", "mask", "apron", "sleeves", "gloves")
# 사진으로 판단하지 않는 것 (가려져 안 보임)
PPE_HIDDEN = ("earplug", "lace")
FACILITY = {
    "windows": ("windows_open",),
    "open": ("air_open", "oxygen_open", "ethylene_open", "argon_open", "power_on"),
    "close": ("windows_close", "air_close", "oxygen_close", "ethylene_close", "argon_close", "power_off"),
}
OPTIONAL = {"argon_open", "argon_close"}       # 알곤은 쓸 때만
PHOTO_NEED = {"windows": (1, 10), "open": (0, 10), "close": (1, 10)}   # (최소, 최대) 장
REPORT_KINDS = ("gas", "electric", "fire", "tool", "floor", "other")
# 매일 안전 OX 정답 (문제·풀이 글자는 앱 번역 sf_q<번호>·sf_qwhy<번호>)
QUIZ = (False, False, True, False, True, False, True, False, False, True, False, True)

DEFAULT = {
    "on": False,                 # 박사: 기본은 꺼짐
    "rooms": ["4층", "2층"],     # 첫 번째가 기본 실습장
    "open_by": "07:50",          # 이 시각까지 창문 사진이 없으면 알림
    "close_by": "16:50",         # 이 시각까지 닫기 사진이 없으면 알림 (퇴근 시각)
    "ppe_off": [],               # 관리자가 뺀 보호구
    "ppe_extra": [],             # 관리자가 더한 보호구 [{key, label:{언어: 글}}]
    "photo_ai": True,            # 보호구 사진 AI 확인 (선택)
    "block_upload": False,       # 보호구 점검 안 한 날 실습 사진 막기 (평가 사진은 안 막음)
    "quiz_on": True,             # 매일 안전 OX
    "reward_steel": 50,          # 예시 값: OX 맞히면 강판
    "week_steel": 300,           # 예시 값: 한 주에 week_days 일 보호구 점검하면 보너스
    "week_days": 5,
}
_cache = {"at": 0.0, "value": None}
_alert_lock = threading.Lock()
MAX_PHOTO = 15 * 1024 * 1024
MAX_SIDE = 1600


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _today(now=None):
    return (now or _now()).astimezone(KST).date()


def _monday(d: date):
    return d - timedelta(days=d.weekday())


def _in(ids):
    return f"in.({','.join(ids)})"


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("safety", DEFAULT), time.monotonic()
    return dict(c["value"])


def is_on():
    return bool(settings().get("on"))


def _need_on():
    if not is_on():
        _err(403, "safety_off")


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def ppe_items(st=None):
    """점검할 보호구 [{key, label?}] (관리자가 뺀 것 빼고, 더한 것은 끝에)."""
    st = st or settings()
    off = set(st.get("ppe_off") or [])
    out = [{"key": k} for k in PPE if k not in off]
    for x in st.get("ppe_extra") or []:
        if x.get("key") not in off:
            out.append({"key": x["key"], "label": x.get("label") or {}})
    return out


class ExtraItem(BaseModel):
    key: str = ""
    label: dict = {}


class SafetySettings(BaseModel):
    on: bool = False
    rooms: list[str] = ["4층", "2층"]
    open_by: str = "07:50"
    close_by: str = "16:50"
    ppe_off: list[str] = []
    ppe_extra: list[ExtraItem] = []
    photo_ai: bool = True
    block_upload: bool = False
    quiz_on: bool = True
    reward_steel: int = 50
    week_steel: int = 300
    week_days: int = 5


def _translate_label(ko):
    """관리자가 더한 보호구 이름(한국어) → 8개 언어. AI 가 안 되면 모두 한국어."""
    try:
        import daily
        import report
        out = daily._ask(report.model_name(),
                         "Translate this Korean name of a welding safety item into short plain words for trainees. "
                         "Reply as JSON {\"en\":\"\",\"vi\":\"\",\"th\":\"\",\"fil\":\"\",\"uz\":\"\",\"id\":\"\",\"es\":\"\"}.",
                         ko, 400, timeout=40)
        return {"ko": ko, **{k: str(out.get(k) or ko)[:60] for k in LANGS if k != "ko"}}
    except Exception as e:  # noqa: BLE001
        print("[safety] 번역 실패", str(e)[:120], flush=True)
        return {k: ko for k in LANGS}


@router.get("/safety/settings")
def get_settings(user=Depends(_need_admin)):
    return settings()


@router.put("/safety/settings")
def put_settings(body: SafetySettings, user=Depends(_need_admin)):
    old = settings()
    for t in (body.open_by, body.close_by):
        if not TIME_RE.match(t) or not (0 <= int(t[:2]) < 24 and 0 <= int(t[3:]) < 60):
            _err(400, "bad_time")
    rooms = [r.strip()[:20] for r in body.rooms if r.strip()][:6] or ["4층"]
    known = {x["key"]: x for x in old.get("ppe_extra") or []}
    extra = []
    for x in body.ppe_extra[:10]:
        ko = str((x.label or {}).get("ko") or "").strip()[:40]
        if not ko:
            continue
        key = x.key if x.key in known else "x" + uuid.uuid4().hex[:8]
        same = known.get(key, {}).get("label", {})
        label = {k: str(v)[:60] for k, v in (x.label or {}).items() if k in LANGS and str(v).strip()}
        if same.get("ko") != ko and len(label) < len(LANGS):
            label = _translate_label(ko)          # 새로 더했거나 한국어를 바꿨으면 다시 번역
        label["ko"] = ko
        extra.append({"key": key, "label": label})
    keys = set(PPE) | {x["key"] for x in extra}
    value = {"on": body.on, "rooms": rooms, "open_by": body.open_by, "close_by": body.close_by,
             "ppe_off": [k for k in body.ppe_off if k in keys], "ppe_extra": extra,
             "photo_ai": body.photo_ai, "block_upload": body.block_upload, "quiz_on": body.quiz_on,
             "reward_steel": max(0, min(5000, body.reward_steel)), "week_steel": max(0, min(20000, body.week_steel)),
             "week_days": max(1, min(7, body.week_days))}
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.safety", "select": "key"}):
        store.patch("app_settings", {"key": "eq.safety"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "safety", "value": value}, returning=False)
    _cache["value"] = None
    return value


# ---- 권한 ----

def _can_teach(user, cid):
    return user["role"] == "admin" or (user["role"] == "teacher" and cid in manage.course_ids_of(user["id"]))


def _can_view(user, cid):
    return user["role"] in ("admin", "staff") or _can_teach(user, cid)


def _course(cid):
    if not ID_RE.match(cid or ""):
        _err(404, "not_found")
    c = store.select("courses", {"id": f"eq.{cid}", "select": "id,name,active"})
    if not c:
        _err(404, "not_found")
    return c[0]


def _active_students(cid):
    students, _ = manage._students_of(cid)
    return [s for s in students if s.get("status") == "active"]


# ---- 반 명단 (번호·이름) ----

def roster(cid, all_rows=False):
    q = {"course_id": f"eq.{cid}", "select": "*", "order": "no.asc"}
    if not all_rows:
        q["status"] = "eq.active"
    return store.select("safety_roster", q)


def _link_names(cid, rows=None):
    """명단에서 계정이 안 이어진 줄을 이름이 같은 반 교육생(한 명뿐일 때)과 잇는다."""
    rows = rows if rows is not None else roster(cid, True)
    used = {r["user_id"] for r in rows if r.get("user_id")}
    by_name = {}
    for s in _active_students(cid):
        by_name.setdefault(re.sub(r"\s+", "", s["name"]), []).append(s["id"])
    for r in rows:
        if r.get("user_id"):
            continue
        ids = [i for i in by_name.get(re.sub(r"\s+", "", r["name"]), []) if i not in used]
        if len(ids) == 1:
            store.patch("safety_roster", {"id": f"eq.{r['id']}"}, {"user_id": ids[0]})
            r["user_id"] = ids[0]
            used.add(ids[0])
    return rows


def _duty_row(cid):
    r = store.select("safety_duty", {"course_id": f"eq.{cid}", "select": "*"})
    return r[0] if r else None


def duty_for(cid, week: date, rows=None, d=None):
    """그 주(월요일)의 당번 명단 줄 [첫째, 둘째] (명단·첫 당번을 안 정했으면 [])."""
    d = d if d is not None else _duty_row(cid)
    rows = rows if rows is not None else roster(cid)
    if not d or not rows:
        return []
    nos = [r["no"] for r in rows]
    a = int(d["anchor_no"])
    p = nos.index(a) if a in nos else next((i for i, n in enumerate(nos) if n > a), 0)
    w = (week - date.fromisoformat(d["anchor_week"])).days // 7
    n = len(rows)
    i = (p + 2 * w) % n
    return [rows[i]] if n == 1 else [rows[i], rows[(i + 1) % n]]


def _set_anchor(cid, week, no, user_id=None):
    row = {"course_id": cid, "anchor_week": week.isoformat(), "anchor_no": int(no), "updated_at": _now().isoformat(),
           "updated_by": user_id}
    store.upsert("safety_duty", row, on_conflict="course_id")


def _reanchor(cid, before):
    """명단이 바뀌기 전 이번 주 당번 첫째(before)를 기억해 두었다가, 바뀐 뒤에도 이번 주부터 그 사람(없으면 다음 번호)으로 이어지게."""
    if before is None or not _duty_row(cid):
        return
    _set_anchor(cid, _monday(_today()), before)


def _first_duty_no(cid):
    pair = duty_for(cid, _monday(_today()))
    return pair[0]["no"] if pair else None


def is_duty(user, cid, week=None):
    pair = duty_for(cid, week or _monday(_today()))
    return any(r.get("user_id") == user["id"] for r in pair)


def _duty_ids(pair):
    return [r["user_id"] for r in pair if r.get("user_id")]


def _brief_row(r):
    return {"id": r["id"], "no": r["no"], "name": r["name"], "user_id": r.get("user_id"), "status": r.get("status", "active")}


def _clean_rows(raw):
    out, seen = [], set()
    for x in raw or []:
        try:
            no = int(str(x.get("no", "")).strip())
        except ValueError:
            continue
        name = re.sub(r"\s+", " ", str(x.get("name") or "")).strip()[:30]
        if not name or not 1 <= no <= 999 or no in seen:
            continue
        seen.add(no)
        uid = x.get("user_id") if ID_RE.match(str(x.get("user_id") or "")) else None
        out.append({"no": no, "name": name, "user_id": uid})
    out.sort(key=lambda r: r["no"])
    return out


@router.get("/safety/courses/{cid}/roster")
def get_roster(cid: str, user=Depends(accounts.current_user)):
    _need_on()
    c = _course(cid)
    if not _can_view(user, cid):
        _err(403, "forbidden")
    rows = _link_names(cid)
    active = [r for r in rows if r.get("status", "active") == "active"]
    d = _duty_row(cid)
    mon = _monday(_today())
    weeks = []
    for k in range(0, 8):
        pair = duty_for(cid, mon + timedelta(days=7 * k), active, d)
        if pair:
            weeks.append({"week": (mon + timedelta(days=7 * k)).isoformat(), "nos": [r["no"] for r in pair],
                          "names": [r["name"] for r in pair]})
    students = [{"id": s["id"], "name": s["name"]} for s in _active_students(cid)]
    return {"course": {"id": cid, "name": c["name"]}, "rows": [_brief_row(r) for r in rows], "students": students,
            "duty": {"anchor_week": d["anchor_week"], "anchor_no": d["anchor_no"]} if d else None, "weeks": weeks,
            "can_edit": _can_teach(user, cid)}


class RosterBody(BaseModel):
    rows: list[dict]
    replace: bool = True
    first_no: int | None = None      # 첫 당번 첫째 번호 (이번 주부터)


@router.put("/safety/courses/{cid}/roster")
def put_roster(cid: str, body: RosterBody, user=Depends(accounts.current_user)):
    """명단 저장. replace = 과정 시작 때 통째로 넣기(파일·사진·직접). 같은 번호가 있으면 이름만 바꾼다."""
    _need_on()
    _course(cid)
    if not _can_teach(user, cid):
        _err(403, "forbidden")
    rows = _clean_rows(body.rows)
    if not rows:
        _err(400, "safety_roster_empty")
    before = _first_duty_no(cid)
    old = {r["no"]: r for r in roster(cid, True)}
    keep = set()
    for r in rows:
        o = old.get(r["no"])
        if o:
            fields = {"name": r["name"], "status": "active"}
            if r["user_id"] or o["name"] != r["name"]:
                fields["user_id"] = r["user_id"]
            store.patch("safety_roster", {"id": f"eq.{o['id']}"}, fields)
            keep.add(o["id"])
        else:
            store.insert_rows("safety_roster", {"course_id": cid, "no": r["no"], "name": r["name"], "user_id": r["user_id"],
                                                "status": "active"}, returning=False)
    if body.replace:
        for o in old.values():
            if o["id"] not in keep:
                store.delete("safety_roster", {"id": f"eq.{o['id']}"})
    _link_names(cid)
    if body.first_no is not None:
        _set_anchor(cid, _monday(_today()), body.first_no, user["id"])
    else:
        _reanchor(cid, before)
    return get_roster(cid, user)


class RowEdit(BaseModel):
    no: int | None = None
    name: str | None = None
    user_id: str | None = None
    status: str | None = None        # active | left (퇴교)


def _roster_row(rid):
    if not ID_RE.match(rid or ""):
        _err(404, "not_found")
    r = store.select("safety_roster", {"id": f"eq.{rid}", "select": "*"})
    if not r:
        _err(404, "not_found")
    return r[0]


@router.patch("/safety/roster/{rid}")
def edit_row(rid: str, body: RowEdit, user=Depends(accounts.current_user)):
    """한 줄 고치기: 번호·이름·계정 잇기, 퇴교(left)·되돌리기. 당번은 퇴교한 사람을 빼고 이어진다."""
    r = _roster_row(rid)
    cid = r["course_id"]
    if not _can_teach(user, cid):
        _err(403, "forbidden")
    before = _first_duty_no(cid)
    fields = {}
    if body.no is not None:
        if not 1 <= body.no <= 999:
            _err(400, "safety_bad_no")
        if body.no != r["no"] and store.select("safety_roster", {"course_id": f"eq.{cid}", "no": f"eq.{body.no}", "select": "id"}):
            _err(409, "safety_no_taken")
        fields["no"] = body.no
    if body.name is not None:
        name = re.sub(r"\s+", " ", body.name).strip()[:30]
        if not name:
            _err(400, "safety_bad_name")
        fields["name"] = name
    if body.user_id is not None:
        fields["user_id"] = body.user_id if ID_RE.match(body.user_id) else None
    if body.status is not None:
        if body.status not in ("active", "left"):
            _err(400, "safety_bad_status")
        fields["status"] = body.status
        fields["left_on"] = _today().isoformat() if body.status == "left" else None
    if fields:
        store.patch("safety_roster", {"id": f"eq.{rid}"}, fields)
    # 이번 주 당번 첫째가 퇴교하면 duty_for 가 다음 번호부터 이어 준다
    _reanchor(cid, fields.get("no") if before == r["no"] and "no" in fields else before)
    return {"ok": True}


@router.delete("/safety/roster/{rid}")
def delete_row(rid: str, user=Depends(accounts.current_user)):
    r = _roster_row(rid)
    if not _can_teach(user, r["course_id"]):
        _err(403, "forbidden")
    before = _first_duty_no(r["course_id"])
    store.delete("safety_roster", {"id": f"eq.{rid}"})
    _reanchor(r["course_id"], before)
    return {"ok": True}


class DutyBody(BaseModel):
    no: int


@router.put("/safety/courses/{cid}/duty")
def set_duty(cid: str, body: DutyBody, user=Depends(accounts.current_user)):
    """이번 주 당번 첫째 번호를 정한다 (첫 당번 정하기, 당번이 빠진 주에 바꾸기). 다음 주부터 번호 순서로 이어진다."""
    _need_on()
    _course(cid)
    if not _can_teach(user, cid):
        _err(403, "forbidden")
    if not any(r["no"] == body.no for r in roster(cid)):
        _err(400, "safety_bad_no")
    _set_anchor(cid, _monday(_today()), body.no, user["id"])
    return get_roster(cid, user)


# ---- 명단 파일·사진 읽기 (저장 안 함: 교사가 확인하고 저장) ----

ROSTER_SYSTEM = """You read a class roster of welding trainees from a photo, scan or PDF (a list or table of numbers and names).
Return every person you can read, top to bottom: their number in the list (번호, No.) and name exactly as written.
Names may be Korean or foreign names written in Korean or Latin letters. If there is no number column, number them 1, 2, 3 in order.
Never invent people. If the image is not a roster, return an empty list."""


def _rows_from_table(rows):
    """엑셀·CSV 표 → [{no, name}]: '번호'·'이름' 머리 칸을 찾고, 없으면 숫자 칸 + 글자 칸."""
    rows = [[str(c if c is not None else "").strip() for c in r] for r in rows if any(str(c or "").strip() for c in r)]
    if not rows:
        return []
    head = [c.replace(" ", "").lower() for c in rows[0]]
    ni = next((i for i, c in enumerate(head) if c in ("번호", "no", "no.", "순번", "number")), None)
    mi = next((i for i, c in enumerate(head) if c in ("이름", "성명", "name", "교육생", "교육생명")), None)
    body = rows[1:] if ni is not None or mi is not None else rows
    out = []
    for k, r in enumerate(body, 1):
        no = r[ni] if ni is not None and ni < len(r) else ""
        name = r[mi] if mi is not None and mi < len(r) else ""
        if mi is None:
            name = next((c for c in r if c and not re.fullmatch(r"[\d.]+", c)), "")
        if ni is None:
            no = next((c for c in r if re.fullmatch(r"\d+(\.0)?", c)), str(k))
        no = re.sub(r"\.0$", "", no)
        if name:
            out.append({"no": no or str(k), "name": name})
    return out


def _read_ai(mt, data):
    import daily
    import rules
    mt, data = rules.shrink_image(mt, data)
    b64 = base64.standard_b64encode(data).decode()
    block = ({"type": "document", "source": {"type": "base64", "media_type": mt, "data": b64}} if mt == "application/pdf"
             else {"type": "image", "source": {"type": "base64", "media_type": mt, "data": b64}})
    out = daily._ask(rules.model_name(), ROSTER_SYSTEM,
                     [block, {"type": "text", "text": "Read the roster. Reply with ONLY JSON like {\"rows\":[{\"no\":\"1\",\"name\":\"\"}]}."}],
                     4000, timeout=120)
    return out.get("rows") if isinstance(out, dict) and isinstance(out.get("rows"), list) else []


@router.post("/safety/courses/{cid}/roster/read")
def read_roster(cid: str, file: UploadFile = File(...), user=Depends(accounts.current_user)):
    """명단 파일(엑셀·CSV) 또는 사진·PDF(AI 가 읽음) → 줄 목록 초안."""
    _need_on()
    _course(cid)
    if not _can_teach(user, cid):
        _err(403, "forbidden")
    data = file.file.read(MAX_PHOTO + 1)
    if len(data) > MAX_PHOTO:
        _err(413, "too_large", max_mb=MAX_PHOTO // (1024 * 1024))
    name = (file.filename or "").lower()
    rows = None
    if data[:2] == b"PK" or name.endswith(".xlsx"):
        try:
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            rows = _rows_from_table(list(wb.worksheets[0].iter_rows(values_only=True)))
        except Exception:  # noqa: BLE001
            _err(415, "bad_file", name=file.filename or "")
    elif name.endswith((".csv", ".txt")):
        text = None
        for enc in ("utf-8-sig", "cp949"):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            _err(415, "bad_file", name=file.filename or "")
        rows = _rows_from_table(list(csv.reader(io.StringIO(text))))
    else:
        import report
        import rules
        mt = rules._media_type(file.filename, file.content_type, data)
        if not mt:
            _err(415, "bad_file", name=file.filename or "")
        if not report.configured():
            _err(503, "ai_not_configured")
        try:
            rows = _read_ai(mt, data)
        except RuntimeError as e:
            code = str(e).split(":")[0]
            _err(502, code if code in ("ai_busy", "ai_key_invalid", "ai_not_configured") else "ai_failed")
    out = _clean_rows(rows)
    if not out:
        _err(422, "safety_roster_unread")
    return {"rows": out}


# ---- 사진 저장 ----

def _photo_bytes(data):
    import cv2
    import media
    if len(data) > MAX_PHOTO:
        _err(413, "photo_too_large")
    img = media.decode(data)
    if img is None:
        _err(400, "image_read_failed")
    h, w = img.shape[:2]
    if max(h, w) > MAX_SIDE:
        s = MAX_SIDE / max(h, w)
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()


def _save_photo(cid, data, folder):
    path = f"safety/{cid}/{folder}/{_today().isoformat()}/{uuid.uuid4().hex}.jpg"
    store.upload("photos", path, _photo_bytes(data))
    return path


# ---- 당번: 시설 열기·닫기 ----

def _facility_today(cid, day=None):
    return store.select("safety_facility", {"course_id": f"eq.{cid}", "day": f"eq.{(day or _today()).isoformat()}",
                                            "select": "*", "order": "at.asc"})


def room_state(cid, rows=None, st=None):
    """실습장마다 오늘 상태 {room: {windows, open, close, closed}} (각 = 마지막 기록 {at, by_name, items, argon} 또는 None)."""
    st = st or settings()
    rows = rows if rows is not None else _facility_today(cid)
    names = {}
    ids = sorted({r["by_user"] for r in rows if r.get("by_user")})
    if ids:
        names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(ids), "select": "id,name"})}
    out = {}
    for room in list(st.get("rooms") or ["4층"]) + sorted({r["room"] for r in rows} - set(st.get("rooms") or [])):
        mine = [r for r in rows if r["room"] == room]
        state = {}
        for kind in FACILITY:
            last = [r for r in mine if r["kind"] == kind]
            r = last[-1] if last else None
            state[kind] = ({"id": r["id"], "at": r["at"], "by_name": names.get(r.get("by_user"), ""), "items": r.get("items") or [],
                            "argon": bool(r.get("argon")), "photos": len(r.get("photos") or [])} if r else None)
        opened = [r for r in mine if r["kind"] in ("windows", "open")]
        closes = [r for r in mine if r["kind"] == "close"]
        state["used"] = bool(opened)
        state["closed"] = bool(closes) and (not opened or closes[-1]["at"] >= opened[-1]["at"])
        state["argon"] = any(r.get("argon") for r in mine if r["kind"] == "open")
        out[room] = state
    return out


def _my_course(user):
    """교육생의 반 (명단에 있는 반을 먼저, 없으면 첫 반)."""
    cids = sorted(manage.course_ids_of(user["id"]))
    if not cids:
        return None
    rows = store.select("safety_roster", {"course_id": _in(cids), "user_id": f"eq.{user['id']}", "select": "course_id"})
    return rows[0]["course_id"] if rows else cids[0]


@router.post("/safety/facility")
def facility(course_id: str = Form(...), room: str = Form(...), kind: str = Form(...), items: str = Form("[]"),
             argon: str = Form(""), photos: list[UploadFile] = File(default=[]), user=Depends(accounts.current_user)):
    """당번(또는 그 반 교사)이 실습장 열기·닫기를 체크하고 사진을 올린다."""
    _need_on()
    _course(course_id)
    if kind not in FACILITY:
        _err(400, "safety_bad_kind")
    st = settings()
    if room not in (st.get("rooms") or []):
        _err(400, "safety_bad_room")
    teach = _can_teach(user, course_id)
    if not teach and not (user["role"] == "student" and course_id in manage.course_ids_of(user["id"]) and is_duty(user, course_id)):
        _err(403, "safety_not_duty")
    try:
        got = [k for k in json.loads(items or "[]") if k in FACILITY[kind]]
    except (ValueError, TypeError):
        got = []
    use_argon = argon == "1" or "argon_open" in got
    if kind == "close":
        use_argon = use_argon or room_state(course_id, st=st).get(room, {}).get("argon", False)
    need = [k for k in FACILITY[kind] if k not in OPTIONAL or (use_argon and k in ("argon_open", "argon_close"))]
    if any(k not in got for k in need):
        _err(400, "safety_items_left")
    lo, hi = PHOTO_NEED[kind]
    photos = [p for p in photos if p is not None][:hi]
    if len(photos) < lo:
        _err(400, "safety_photo_needed")
    paths = [_save_photo(course_id, p.file.read(MAX_PHOTO + 1), kind) for p in photos]
    row = store.insert_rows("safety_facility", {"course_id": course_id, "day": _today().isoformat(), "room": room, "kind": kind,
                                                "items": got, "argon": use_argon, "photos": paths, "by_user": user["id"],
                                                "at": _now().isoformat()})[0]
    return {"ok": True, "id": row["id"], "rooms": room_state(course_id, st=st)}


@router.get("/safety/facility/{fid}/photos")
def facility_photos(fid: str, user=Depends(accounts.current_user)):
    if not ID_RE.match(fid):
        _err(404, "not_found")
    r = store.select("safety_facility", {"id": f"eq.{fid}", "select": "course_id,photos"})
    if not r:
        _err(404, "not_found")
    if not _can_view(user, r[0]["course_id"]) and not (user["role"] == "student" and r[0]["course_id"] in manage.course_ids_of(user["id"])):
        _err(403, "forbidden")
    urls = store.signed_urls("photos", r[0].get("photos") or [])
    return {"urls": [urls.get(p) for p in r[0].get("photos") or [] if urls.get(p)]}


class HandoverBody(BaseModel):
    course_id: str


@router.post("/safety/handover")
def handover(body: HandoverBody, user=Depends(accounts.current_user)):
    """다음 주 당번이 [인수인계 받았어요]를 누른다 (금요일~다음 월요일)."""
    _need_on()
    cid = body.course_id
    _course(cid)
    mon = _monday(_today())
    nxt = mon + timedelta(days=7) if _today().weekday() >= 4 else mon
    if not (_can_teach(user, cid) or is_duty(user, cid, nxt)):
        _err(403, "safety_not_duty")
    store.upsert("safety_handover", {"course_id": cid, "week": nxt.isoformat(), "by_user": user["id"], "at": _now().isoformat()},
                 on_conflict="course_id,week")
    return {"ok": True}


def _handover(cid, week):
    r = store.select("safety_handover", {"course_id": f"eq.{cid}", "week": f"eq.{week.isoformat()}", "select": "at,by_user"})
    return r[0] if r else None


# ---- 교육생: 보호구 점검 ----

def _ppe_today(uid, day=None):
    r = store.select("safety_ppe", {"user_id": f"eq.{uid}", "day": f"eq.{(day or _today()).isoformat()}", "select": "*"})
    return r[0] if r else None


def ppe_done(uid, day=None):
    """그날 보호구 점검을 끝냈는지 (빠진 보호구 없이). 표가 없으면 True (막지 않음)."""
    try:
        r = _ppe_today(uid, day)
    except Exception:  # noqa: BLE001
        return True
    return bool(r and r.get("done"))


class PpeBody(BaseModel):
    ok: list[str] = []
    missing: list[str] = []
    room: str = ""


@router.post("/safety/ppe")
def save_ppe(body: PpeBody, user=Depends(accounts.current_user)):
    _need_on()
    if user["role"] != "student":
        _err(403, "students_only")
    cid = _my_course(user)
    if not cid:
        _err(409, "safety_no_course")
    keys = [x["key"] for x in ppe_items()]
    ok = [k for k in keys if k in body.ok]
    missing = [k for k in keys if k in body.missing or k not in ok]
    done = not missing
    old = _ppe_today(user["id"])
    store.upsert("safety_ppe", {"user_id": user["id"], "day": _today().isoformat(), "course_id": cid, "items": ok,
                                "missing": missing, "done": done, "by": "self", "by_user": user["id"],
                                "room": body.room[:20], "at": _now().isoformat()}, on_conflict="user_id,day")
    if missing and (not old or old.get("missing") != missing):
        inbox.add(inbox.teachers_of(cid), "safety_ppe_missing", user["id"], user["name"], {"items": missing, "course_id": cid})
    reward = None
    if done:
        try:
            reward = _week_reward(user["id"], cid)
        except Exception as e:  # noqa: BLE001
            print("[safety] 보너스 실패", str(e)[:150], flush=True)
    return {"ok": True, "done": done, "missing": missing, "reward": reward}


PPE_SYSTEM = """You check a photo of a welding trainee who should be wearing full welding protective gear.
For each item say true if you can clearly see it worn, false if you can see it is NOT worn, null if you cannot tell from this photo.
Items: clothes (long-sleeve work clothes), boots (high-top safety boots, about 8 inch / 20 cm, not low shoes), gaiters (leg covers over the boot top),
pants_out (trouser legs outside the boots, not tucked in), hood (welding hood/cloth covering head and neck), dustmask (dust mask over nose and mouth),
helmet (hard hat), mask (welding face shield or helmet), apron (leather apron), sleeves (leather arm covers), gloves (leather welding gloves on both hands).
Do not judge earplugs or how laces are tied. Do not comment on the person's face or identity."""
PPE_AI_KEYS = ("clothes", "boots", "gaiters", "pants_out", "hood", "dustmask", "helmet", "mask", "apron", "sleeves", "gloves")


@router.post("/safety/ppe/photo")
def ppe_photo(photo: UploadFile = File(...), user=Depends(accounts.current_user)):
    """보호구 사진 AI 확인 (선택). 사진은 저장하지 않고, 결과만 오늘 점검에 남긴다."""
    _need_on()
    st = settings()
    if not st.get("photo_ai", True):
        _err(403, "safety_ai_off")
    import daily
    import report
    if not report.configured():
        _err(503, "ai_not_configured")
    data = _photo_bytes(photo.file.read(MAX_PHOTO + 1))
    block = {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(data).decode()}}
    template = json.dumps({k: None for k in PPE_AI_KEYS})
    try:
        out = daily._ask(report.model_name(), PPE_SYSTEM,
                         [block, {"type": "text", "text": "Reply with ONLY one JSON object with true/false/null for each key: " + template}],
                         600, timeout=60)
    except RuntimeError as e:
        code = str(e).split(":")[0]
        _err(502, code if code in ("ai_busy", "ai_key_invalid") else "ai_failed")
    seen = {k: (out.get(k) if isinstance(out.get(k), bool) else None) for k in PPE_AI_KEYS}
    try:
        if _ppe_today(user["id"]):
            store.patch("safety_ppe", {"user_id": f"eq.{user['id']}", "day": f"eq.{_today().isoformat()}"},
                        {"ai": {"seen": seen, "at": _now().isoformat()}})
    except Exception:  # noqa: BLE001
        pass
    return {"seen": seen, "missing": [k for k, v in seen.items() if v is False]}


# ---- 매일 안전 OX ----

def quiz_index(day=None):
    return (day or _today()).toordinal() % len(QUIZ)


class QuizBody(BaseModel):
    answer: bool


@router.post("/safety/quiz")
def answer_quiz(body: QuizBody, user=Depends(accounts.current_user)):
    _need_on()
    st = settings()
    if not st.get("quiz_on", True) or user["role"] != "student":
        _err(403, "safety_quiz_off")
    row = _ppe_today(user["id"])
    if not row:
        _err(409, "safety_ppe_first")
    i = quiz_index()
    right = QUIZ[i] == body.answer
    if row.get("quiz") is not None:
        return {"ok": True, "already": True, "right": bool(row.get("quiz")), "answer": QUIZ[i], "reward": None}
    store.patch("safety_ppe", {"user_id": f"eq.{user['id']}", "day": f"eq.{_today().isoformat()}"}, {"quiz": right})
    reward = None
    if right:
        try:
            reward = _quiz_reward(user["id"])
        except Exception as e:  # noqa: BLE001
            print("[safety] 보상 실패", str(e)[:150], flush=True)
    return {"ok": True, "already": False, "right": right, "answer": QUIZ[i], "reward": reward}


def _give(uid, key, steel, note):
    import game
    if steel <= 0 or not game.settings().get("enabled", True) or not game._buildings(uid):
        return 0
    if any(r["key"] == key for r in game.ledger(uid)):
        return 0
    rows = [{"key": key, "steel": steel, "note": note}]
    with game._lock(uid):
        game._add(uid, rows)
    return int(rows[0].get("steel") or 0)


def _quiz_reward(uid):
    n = _give(uid, f"safety_quiz:{_today().isoformat()}", int(settings().get("reward_steel") or 0), "safety_quiz")
    return {"steel": n} if n else None


def _week_reward(uid, cid):
    st = settings()
    mon = _monday(_today())
    rows = store.select("safety_ppe", {"user_id": f"eq.{uid}", "day": f"gte.{mon.isoformat()}", "done": "is.true", "select": "day"})
    if len({r["day"] for r in rows}) < int(st.get("week_days") or 5):
        return None
    n = _give(uid, f"safety_week:{mon.isoformat()}", int(st.get("week_steel") or 0), "safety_week")
    return {"week_steel": n} if n else None


# ---- "여기 위험해요" 신고 ----

def _to_ko(text):
    try:
        import daily
        import report
        out = daily._ask(report.model_name(), "Translate this short safety report from a welding trainee into natural Korean. "
                         "Reply as {\"ko\": \"...\"}.", text, 400, timeout=40)
        return str(out.get("ko") or "").strip()[:400]
    except Exception:  # noqa: BLE001
        return ""


@router.post("/safety/reports")
def create_report(kind: str = Form(...), text: str = Form(""), room: str = Form(""), lang: str = Form("ko"),
                  photo: UploadFile | None = File(None), user=Depends(accounts.current_user)):
    _need_on()
    if kind not in REPORT_KINDS:
        _err(400, "safety_bad_kind")
    cid = _my_course(user) if user["role"] == "student" else None
    if not cid:
        _err(409, "safety_no_course")
    text = text.strip()[:300]
    if not text and photo is None:
        _err(400, "safety_report_empty")
    path = _save_photo(cid, photo.file.read(MAX_PHOTO + 1), "report") if photo is not None else None
    ko = text if (lang or "ko") == "ko" or not text else _to_ko(text)
    row = store.insert_rows("safety_reports", {"course_id": cid, "user_id": user["id"], "kind": kind, "room": room[:20],
                                               "text": text, "text_ko": ko or text, "photo_path": path, "status": "open",
                                               "created_at": _now().isoformat()})[0]
    inbox.add(inbox.teachers_of(cid), "safety_report", row["id"], user["name"], {"kind": kind, "course_id": cid})
    return {"ok": True, "id": row["id"]}


class ReportStatus(BaseModel):
    status: str      # seen | fixed


@router.put("/safety/reports/{rid}")
def report_status(rid: str, body: ReportStatus, user=Depends(accounts.current_user)):
    if not ID_RE.match(rid) or body.status not in ("open", "seen", "fixed"):
        _err(400, "safety_bad_status")
    r = store.select("safety_reports", {"id": f"eq.{rid}", "select": "course_id"})
    if not r:
        _err(404, "not_found")
    if not _can_teach(user, r[0]["course_id"]):
        _err(403, "forbidden")
    store.patch("safety_reports", {"id": f"eq.{rid}"}, {"status": body.status, "handled_by": user["id"], "handled_at": _now().isoformat()})
    return {"ok": True}


def _reports(cid, only_open=False, since=None, limit=50):
    q = {"course_id": f"eq.{cid}", "select": "*", "order": "created_at.desc", "limit": str(limit)}
    if only_open:
        q["status"] = "neq.fixed"
    if since:
        q["created_at"] = f"gte.{since}"
    rows = store.select("safety_reports", q)
    ids = sorted({r["user_id"] for r in rows if r.get("user_id")})
    names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(ids), "select": "id,name"})} if ids else {}
    urls = store.signed_urls("photos", [r["photo_path"] for r in rows if r.get("photo_path")])
    return [{"id": r["id"], "kind": r["kind"], "room": r.get("room") or "", "text": r.get("text") or "", "text_ko": r.get("text_ko") or "",
             "photo_url": urls.get(r.get("photo_path")), "status": r["status"], "created_at": r["created_at"],
             "name": names.get(r.get("user_id"), "")} for r in rows]


# ---- 교육생 화면 ----

def _labels(items):
    return [{"key": x["key"], **({"label": x["label"]} if x.get("label") else {})} for x in items]


@router.get("/safety/me")
def me(user=Depends(accounts.current_user)):
    """교육생 홈 카드·안전 점검 화면: 오늘 실습장 상태, 내 보호구 점검, 내가 당번인지, 오늘 OX."""
    st = settings()
    if not st.get("on"):
        return {"on": False}
    if user["role"] != "student":
        return {"on": True, "student": False}
    try:
        cid = _my_course(user)
        if not cid:
            return {"on": True, "student": True, "course": None}
        today = _today()
        mon = _monday(today)
        rows = roster(cid)
        d = _duty_row(cid)
        pair = duty_for(cid, mon, rows, d)
        nxt = duty_for(cid, mon + timedelta(days=7), rows, d)
        mine = next((r for r in rows if r.get("user_id") == user["id"]), None)
        my_week = None
        if mine and d:
            for k in range(0, 60):
                if any(r["id"] == mine["id"] for r in duty_for(cid, mon + timedelta(days=7 * k), rows, d)):
                    my_week = (mon + timedelta(days=7 * k)).isoformat()
                    break
        ppe = _ppe_today(user["id"])
    except Exception as e:  # noqa: BLE001
        if "safety_" in str(e):
            return {"on": True, "student": True, "need_sql": True}
        raise
    i = quiz_index(today)
    friday = today.weekday() >= 4
    return {
        "on": True, "student": True, "course": cid, "day": today.isoformat(),
        "rooms": room_state(cid, st=st), "room_names": st.get("rooms") or [],
        "open_by": st.get("open_by"), "close_by": st.get("close_by"),
        "duty": {"names": [r["name"] for r in pair], "me": any(r.get("user_id") == user["id"] for r in pair),
                 "next_names": [r["name"] for r in nxt], "next_me": any(r.get("user_id") == user["id"] for r in nxt),
                 "my_week": my_week, "my_no": mine["no"] if mine else None,
                 "handover_done": bool(_handover(cid, mon + timedelta(days=7) if friday else mon)), "friday": friday},
        "ppe": {"items": _labels(ppe_items(st)), "done": bool(ppe and ppe.get("done")), "at": ppe.get("at") if ppe else None,
                "missing": (ppe or {}).get("missing") or [], "ai": (ppe or {}).get("ai")},
        "photo_ai": bool(st.get("photo_ai", True)), "block_upload": bool(st.get("block_upload")),
        "quiz": ({"n": i + 1, "answered": ppe.get("quiz") if ppe else None,
                  "answer": QUIZ[i] if ppe and ppe.get("quiz") is not None else None} if st.get("quiz_on", True) else None),
        "reward": {"steel": int(st.get("reward_steel") or 0), "week_steel": int(st.get("week_steel") or 0),
                   "week_days": int(st.get("week_days") or 5)},
        "report_kinds": list(REPORT_KINDS),
    }


def upload_blocked(user, taken_at=""):
    """실습 사진을 막을지 (관리자가 '점검 안 하면 실습 사진 막기'를 켰고, 그날 보호구 점검을 안 함). 평가 사진은 부르지 않는다."""
    try:
        st = settings()
        if not st.get("on") or not st.get("block_upload") or user.get("role") != "student":
            return False
        day = _today()
        if taken_at:
            try:
                t = datetime.fromisoformat(taken_at.replace("Z", "+00:00"))
                day = (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).astimezone(KST).date()
            except ValueError:
                pass
        return not ppe_done(user["id"], day)
    except Exception:  # noqa: BLE001
        return False


# ---- 교사·행정·관리자: 반 현황 ----

@router.get("/safety/courses/{cid}/today")
def course_today(cid: str, user=Depends(accounts.current_user)):
    _need_on()
    c = _course(cid)
    if not _can_view(user, cid):
        _err(403, "forbidden")
    st = settings()
    today = _today()
    mon = _monday(today)
    rows = roster(cid)
    d = _duty_row(cid)
    pair = duty_for(cid, mon, rows, d)
    nxt = duty_for(cid, mon + timedelta(days=7), rows, d)
    students = _active_students(cid)
    ppe = {r["user_id"]: r for r in store.select("safety_ppe", {"course_id": f"eq.{cid}", "day": f"eq.{today.isoformat()}", "select": "*"})}
    no_of = {r["user_id"]: r["no"] for r in rows if r.get("user_id")}
    people = []
    for s in students:
        p = ppe.get(s["id"])
        people.append({"id": s["id"], "name": s["name"], "no": no_of.get(s["id"]),
                       "state": "done" if p and p.get("done") else "missing" if p else "none",
                       "missing": (p or {}).get("missing") or [], "at": (p or {}).get("at"), "by": (p or {}).get("by"),
                       "ai_missing": [k for k, v in ((p or {}).get("ai") or {}).get("seen", {}).items() if v is False]})
    people.sort(key=lambda x: (x["no"] is None, x["no"] or 0, x["name"]))
    friday = today.weekday() >= 4
    return {
        "course": {"id": cid, "name": c["name"]}, "day": today.isoformat(),
        "rooms": room_state(cid, st=st), "open_by": st.get("open_by"), "close_by": st.get("close_by"),
        "roster_count": len(rows), "duty_set": bool(d and rows),
        "duty": {"names": [r["name"] for r in pair], "nos": [r["no"] for r in pair],
                 "linked": [bool(r.get("user_id")) for r in pair],
                 "next_names": [r["name"] for r in nxt], "next_nos": [r["no"] for r in nxt],
                 "handover": _handover(cid, mon + timedelta(days=7) if friday else mon), "friday": friday},
        "people": people,
        "counts": {k: sum(1 for x in people if x["state"] == k) for k in ("done", "missing", "none")},
        "reports": _reports(cid, only_open=True),
        "ppe_items": _labels(ppe_items(st)),
        "can_edit": _can_teach(user, cid),
    }


class MarkBody(BaseModel):
    done: bool = True


@router.put("/safety/courses/{cid}/ppe/{uid}")
def mark_ppe(cid: str, uid: str, body: MarkBody, user=Depends(accounts.current_user)):
    """교사가 "보호구 확인함"으로 대신 표시 (휴대폰 없는 날 등) / 지우기."""
    _need_on()
    if not ID_RE.match(cid) or not ID_RE.match(uid) or not _can_teach(user, cid):
        _err(403, "forbidden")
    if uid not in {s["id"] for s in _active_students(cid)}:
        _err(404, "not_found")
    day = _today().isoformat()
    if body.done:
        store.upsert("safety_ppe", {"user_id": uid, "day": day, "course_id": cid, "items": [x["key"] for x in ppe_items()],
                                    "missing": [], "done": True, "by": "teacher", "by_user": user["id"], "at": _now().isoformat()},
                     on_conflict="user_id,day")
    else:
        store.delete("safety_ppe", {"user_id": f"eq.{uid}", "day": f"eq.{day}"})
    return {"ok": True}


@router.post("/safety/courses/{cid}/remind")
def remind(cid: str, user=Depends(accounts.current_user)):
    """[점검 독촉 알림]: 오늘 보호구 점검을 안 한 교육생에게 알림."""
    _need_on()
    if not ID_RE.match(cid) or not _can_teach(user, cid):
        _err(403, "forbidden")
    done = {r["user_id"] for r in store.select("safety_ppe", {"course_id": f"eq.{cid}", "day": f"eq.{_today().isoformat()}",
                                                              "done": "is.true", "select": "user_id"})}
    ids = [s["id"] for s in _active_students(cid) if s["id"] not in done]
    if ids:
        push.send(ids, "safety_ppe")
    return {"ok": True, "n": len(ids)}


def today_summary(cid):
    """교사 홈 카드 한 줄 (teacher_today 가 부른다). 꺼져 있으면 {"on": False}."""
    if not is_on():
        return {"on": False}
    try:
        today = _today()
        st = settings()
        rooms = room_state(cid, st=st)
        students = _active_students(cid)
        done = {r["user_id"] for r in store.select("safety_ppe", {"course_id": f"eq.{cid}", "day": f"eq.{today.isoformat()}",
                                                                  "done": "is.true", "select": "user_id"})}
        rows = roster(cid)
        pair = duty_for(cid, _monday(today), rows)
        open_reports = len(store.select("safety_reports", {"course_id": f"eq.{cid}", "status": "eq.open", "select": "id"}))
        return {"on": True, "windows": any(r.get("windows") for r in rooms.values()),
                "closed": all(r["closed"] or not r["used"] for r in rooms.values()) and any(r["used"] for r in rooms.values()),
                "used": any(r["used"] for r in rooms.values()),
                "done": sum(1 for s in students if s["id"] in done), "total": len(students),
                "duty": [r["name"] for r in pair], "duty_set": bool(pair), "reports": open_reports}
    except Exception as e:  # noqa: BLE001
        print("[safety] 교사 홈 요약 실패", str(e)[:150], flush=True)
        return {"on": True, "need_sql": True}


# ---- 알림 (07:50 창문, 16:50 닫기, 금요일 인수인계) ----

def _alerted(cid, day, kind):
    """같은 알림은 하루 한 번. 처음이면 True 를 돌려주고 적어 둔다."""
    if store.select("safety_alerts", {"course_id": f"eq.{cid}", "day": f"eq.{day.isoformat()}", "kind": f"eq.{kind}", "select": "kind"}):
        return False
    store.upsert("safety_alerts", {"course_id": cid, "day": day.isoformat(), "kind": kind, "at": _now().isoformat()},
                 on_conflict="course_id,day,kind", ignore=True)
    return True


def check_alerts(now=None):
    """평일, 명단·당번을 정한 반만: 창문 사진이 open_by 까지 없으면, 연 실습장의 닫기 사진이 close_by 까지 없으면
    교사(확인할 일+휴대폰)와 당번(휴대폰)에게 알림. 금요일 close_by 에는 이번 주·다음 주 당번에게 인수인계 알림."""
    now = now or _now()
    k = now.astimezone(KST)
    if k.weekday() >= 5:
        return 0
    st = settings()
    if not st.get("on"):
        return 0
    hm = k.strftime("%H:%M")
    day = k.date()
    mon = _monday(day)
    sent = 0
    for d in store.select("safety_duty", {"select": "*"}):
        cid = d["course_id"]
        c = store.select("courses", {"id": f"eq.{cid}", "select": "id,name,active"})
        if not c or not c[0].get("active", True):
            continue
        name = c[0]["name"]
        if notice.is_holiday(day, cid):   # 공지·일정 게시판의 휴일·휴강 날은 시설 알림을 쉰다
            continue
        rows = roster(cid)
        pair = duty_for(cid, mon, rows, d)
        if not pair:
            continue
        duty_ids = _duty_ids(pair)
        teachers = inbox.teachers_of(cid)
        facility_rows = _facility_today(cid, day)
        if hm >= st.get("open_by", "07:50") and not any(r["kind"] == "windows" for r in facility_rows):
            if _alerted(cid, day, "open_miss"):
                inbox.add(teachers, "safety_open_miss", cid, name, {"by": st.get("open_by"), "day": day.isoformat()})
                push.send(teachers + duty_ids, "safety_open", name)
                sent += 1
        rooms = room_state(cid, facility_rows, st)
        if hm >= st.get("close_by", "16:50") and any(r["used"] and not r["closed"] for r in rooms.values()):
            if _alerted(cid, day, "close_miss"):
                inbox.add(teachers, "safety_close_miss", cid, name, {"by": st.get("close_by"), "day": day.isoformat()})
                push.send(teachers + duty_ids, "safety_close", name)
                sent += 1
        if k.weekday() == 4 and hm >= st.get("close_by", "16:50"):
            nxt = duty_for(cid, mon + timedelta(days=7), rows, d)
            if _alerted(cid, day, "handover"):
                push.send(duty_ids + _duty_ids(nxt), "safety_handover", name)
                sent += 1
    return sent


def maybe_alerts():
    """/health 에서 부른다 (keep-awake 가 평일 10분마다 두드림, 아침 07:50 에도 깨움). 뒤에서 한다."""
    try:
        if not is_on():
            return
    except Exception:  # noqa: BLE001
        return
    if not _alert_lock.acquire(blocking=False):
        return

    def work():
        try:
            check_alerts()
        except Exception as e:  # noqa: BLE001
            print("[safety] 알림 확인 실패", str(e)[:150], flush=True)
        finally:
            _alert_lock.release()
    threading.Thread(target=work, daemon=True).start()


# ---- 안전 점검표 (행정·관리자·교사) ----

def _month_range(month):
    if not MONTH_RE.match(month or ""):
        month = _today().strftime("%Y-%m")
    y, m = (int(x) for x in month.split("-"))
    first = date(y, m, 1)
    return month, first, date(y + (m == 12), m % 12 + 1, 1)


def report(cid, month):
    c = _course(cid)
    month, first, nxt = _month_range(month)
    fac = store.select("safety_facility", {"course_id": f"eq.{cid}", "day": f"gte.{first.isoformat()}", "select": "*", "order": "at.asc"})
    fac = [r for r in fac if r["day"] < nxt.isoformat()]
    ppe = store.select("safety_ppe", {"course_id": f"eq.{cid}", "day": f"gte.{first.isoformat()}", "select": "*"})
    ppe = [r for r in ppe if r["day"] < nxt.isoformat()]
    ids = sorted({r["by_user"] for r in fac if r.get("by_user")})
    names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(ids), "select": "id,name"})} if ids else {}
    days = sorted({r["day"] for r in fac} | {r["day"] for r in ppe})
    facility_rows = []
    for day in days:
        for room in sorted({r["room"] for r in fac if r["day"] == day}):
            cell = {}
            for kind in FACILITY:
                rs = [r for r in fac if r["day"] == day and r["room"] == room and r["kind"] == kind]
                cell[kind] = (", ".join(f"{datetime.fromisoformat(r['at'].replace('Z', '+00:00')).astimezone(KST).strftime('%H:%M')} "
                                        f"{names.get(r.get('by_user'), '')}" for r in rs)) if rs else ""
            facility_rows.append({"day": day, "room": room, **cell})
    students = _active_students(cid)
    rows = roster(cid)
    no_of = {r["user_id"]: r["no"] for r in rows if r.get("user_id")}
    by = {(r["user_id"], r["day"]): r for r in ppe}
    people = []
    for s in sorted(students, key=lambda s: (no_of.get(s["id"]) is None, no_of.get(s["id"]) or 0, s["name"])):
        cells = []
        for day in days:
            r = by.get((s["id"], day))
            cells.append("done" if r and r.get("done") else "missing" if r else None)
        people.append({"name": s["name"], "no": no_of.get(s["id"]), "cells": cells, "done": cells.count("done")})
    reps = [r for r in _reports(cid, since=first.isoformat(), limit=500) if r["created_at"][:10] < nxt.isoformat()]
    return {"course": {"id": cid, "name": c["name"]}, "month": month, "days": days, "facility": facility_rows,
            "people": people, "reports": reps, "title": f"{c['name']} 안전 점검표 {month}"}


@router.get("/safety/courses/{cid}/report")
def course_report(cid: str, month: str = "", user=Depends(accounts.current_user)):
    _need_on()
    if not ID_RE.match(cid) or not _can_view(user, cid):
        _err(403, "forbidden")
    return report(cid, month)


@router.post("/safety/courses/{cid}/report-links")
def course_report_links(cid: str, month: str = "", user=Depends(accounts.current_user)):
    _need_on()
    if not ID_RE.match(cid) or not _can_view(user, cid):
        _err(403, "forbidden")
    import exam_grade
    month, _, _ = _month_range(month)
    return exam_grade._links("safety", f"{cid}|{month}", user, f"안전 점검표 {month}")


MARK = {"done": "○", "missing": "△", None: "×"}
LEGEND = "보호구 점검: ○ 함  △ 빠진 보호구 있음  × 안 함 · 시설: 시각과 체크한 사람"
KIND_KO = {"gas": "가스", "electric": "전기", "fire": "불", "tool": "장비", "floor": "바닥", "other": "기타"}
STATUS_KO = {"open": "새 신고", "seen": "확인함", "fixed": "고침"}


def _people_table(d):
    cols = ["번호", "이름"] + [x[5:].replace("-", "/") for x in d["days"]] + ["점검한 날"]
    return cols, [[p["no"] or "", p["name"]] + [MARK[c] for c in p["cells"]] + [p["done"]] for p in d["people"]]


def _facility_table(d):
    cols = ["날짜", "실습장", "창문 열기", "밸브·전원 열기", "닫기"]
    return cols, [[r["day"], r["room"], r["windows"], r["open"], r["close"]] for r in d["facility"]]


def report_xlsx(d):
    import exam_grade
    pc, pr = _people_table(d)
    fc, fr = _facility_table(d)
    sheets = [("보호구 점검", [[d["title"]], [LEGEND], []], [pc] + pr, [6, 14] + [6] * len(d["days"]) + [10]),
              ("당번 시설 점검", [[d["title"] + " · 당번 시설 점검"], []], [fc] + fr, [12, 8, 22, 22, 22])]
    if d["reports"]:
        rows = [[r["created_at"][:16].replace("T", " "), r["name"], KIND_KO.get(r["kind"], r["kind"]), r["room"], r["text_ko"] or r["text"],
                 STATUS_KO.get(r["status"], r["status"])] for r in d["reports"]]
        sheets.append(("위험 신고", [[d["title"] + " · 위험 신고"], []], [["시각", "이름", "종류", "실습장", "내용", "처리"]] + rows,
                       [16, 10, 8, 8, 50, 10]))
    return exam_grade._xlsx(sheets)


def report_pdf(d):
    import exam_grade
    pc, pr = _people_table(d)
    fc, fr = _facility_table(d)
    lines = [LEGEND, "당번 시설 점검: " + (" / ".join(f"{r[0][5:]} {r[1]} 열기 {r[2] or '-'} · {r[3] or '-'} · 닫기 {r[4] or '-'}"
                                                   for r in fr[-12:]) or "기록 없음")]
    return exam_grade._pdf_table(d["title"], lines, [pc] + pr, [5, 14] + [4] * len(d["days"]) + [7], landscape=True, footer=d["title"])
