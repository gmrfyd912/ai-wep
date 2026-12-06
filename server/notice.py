"""공지·일정 게시판 (새 기능 8번, 박사 승인 2026-12-06 "추천대로 만들기"). 관리자가 켜야 보이고 기본은 꺼짐.

공지
- 관리자·행정은 모두/교육생만/교사·행정만/고른 반에, 교사는 맡은 반에만 쓴다 (관리자가 교사 쓰기를 끌 수 있음).
- 한국어로 쓰면 AI(Haiku)가 7개 언어로 번역해 tr 에 저장한다 (한 번만, 고치면 다시). 앱은 자기 언어로 크게, 한국어 원문은 작게.
- 사진 최대 5장·PDF 1개, 📌 맨 위 고정, 끝나는 날(지나면 '지난 공지'로), 예약 올리기(publish_at).
- 올라가는 순간(바로 또는 예약 시각) 받는 사람 휴대폰 알림 + 홈 '확인할 일'(notice).
- 중요 공지: [확인했어요] 단추와 읽은 사람 현황, [안 읽은 사람에게 다시 알림]. 다음 날(평일) 아침 unread_time 에
  아직 확인 안 한 사람에게 한 번 더 자동 알림 (박사 답 2 '예').
- 교육생 댓글은 없다. 궁금한 것은 [웰디에게 물어보기].
일정
- 종류: class(수업·실습, 교사도) · event(행사) · holiday(휴일·휴강) · other(기타). 행사·휴일은 행정·관리자만.
- 평가(exams.exam_at)·선급 시험(cert_exams.exam_at)·한국 공휴일(holidays 패키지)은 자동으로 달력에 보인다.
- 알림: 하루 전 저녁(remind_eve, 금요일엔 주말·월요일 것까지)과 당일 아침(remind_morning), 평일에 keep-awake 가 /health 를 두드릴 때.
- 휴일·휴강 날은 안전 점검 시설 알림을 쉬고, 출석 받기를 누르면 한 번 더 묻는다 (박사 답 3 '예', is_holiday).
- 공지 확인에 '웰디의 조선소' 보상은 없다 (박사 답 4 '아니요').
"""
import re
import threading
import time
import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

import accounts
import inbox
import manage
import push
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
LANGS = ("ko", "en", "vi", "th", "fil", "uz", "id", "es")
SCOPES = ("all", "students", "staff", "courses")
KINDS = ("class", "event", "holiday", "other")
TEACHER_KINDS = ("class", "other")
MAX_PHOTOS = 5          # 예시 값
MAX_PHOTO = 15 * 1024 * 1024
MAX_PDF = 20 * 1024 * 1024
MAX_SIDE = 1600
MAX_RANGE = 62          # 달력 한 번에 볼 수 있는 날 수
DEFAULT = {
    "on": False,               # 기본 꺼짐 (관리자가 켜면 바로 보임)
    "teacher_write": True,     # 교사가 맡은 반에 공지·수업 일정 쓰기
    "translate": True,         # 8개 언어 자동 번역
    "holidays": True,          # 한국 공휴일 자동 표시
    "holiday_pause": True,     # 휴일·휴강 날 출석·안전 점검 알림 쉬기
    "remind_eve": "18:00",     # 예시 값: 하루 전 저녁 일정 알림
    "remind_morning": "07:30",  # 예시 값: 당일 아침 일정 알림
    "remind_unread": True,     # 중요 공지 안 읽은 사람 다음 날 아침 한 번 더
    "unread_time": "08:00",    # 예시 값
}
_cache = {"at": 0.0, "value": None}
_tick_lock = threading.Lock()
_last = {"tick": -1e9}
_hol_cache = {}


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _when(s):
    if not s:
        return None
    t = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _today(now=None):
    return (now or _now()).astimezone(KST).date()


def _in(ids):
    return f"in.({','.join(ids)})"


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("notice", DEFAULT), time.monotonic()
    return dict(c["value"])


def is_on():
    try:
        return bool(settings().get("on"))
    except Exception:  # noqa: BLE001
        return False


def _need_on():
    if not is_on():
        _err(403, "notice_off")


class NoticeSettings(BaseModel):
    on: bool = False
    teacher_write: bool = True
    translate: bool = True
    holidays: bool = True
    holiday_pause: bool = True
    remind_eve: str = "18:00"
    remind_morning: str = "07:30"
    remind_unread: bool = True
    unread_time: str = "08:00"


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


@router.get("/notice/settings")
def get_settings(user=Depends(_need_admin)):
    return settings()


@router.put("/notice/settings")
def put_settings(body: NoticeSettings, user=Depends(_need_admin)):
    for t in (body.remind_eve, body.remind_morning, body.unread_time):
        if not HM_RE.match(t or ""):
            _err(400, "bad_time")
    value = body.model_dump()
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.notice", "select": "key"}):
        store.patch("app_settings", {"key": "eq.notice"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "notice", "value": value}, returning=False)
    _cache["value"] = None
    return value


@router.get("/notice/on")
def notice_on(user=Depends(accounts.current_user)):
    """앱이 홈 카드·메뉴를 보일지 정한다."""
    st = settings()
    return {"on": bool(st.get("on")), "can_write": _can_write_any(user, st) if st.get("on") else False}


# ---- 누가 쓰고 누가 보나 ----

def _my_courses(user):
    if user["role"] in ("admin", "staff"):
        return None   # 모두
    return manage.course_ids_of(user["id"])


def _can_write_any(user, st=None):
    st = st or settings()
    return user["role"] in ("admin", "staff") or (user["role"] == "teacher" and bool(st.get("teacher_write")))


def _check_target(user, scope, course_ids):
    if scope not in SCOPES:
        _err(400, "bad_scope")
    if scope == "courses" and not course_ids:
        _err(400, "pick_course")
    if user["role"] in ("admin", "staff"):
        return
    if user["role"] != "teacher" or not settings().get("teacher_write"):
        _err(403, "forbidden")
    if scope != "courses" or not set(course_ids) <= manage.course_ids_of(user["id"]):
        _err(403, "own_course_only")


def _sees(user, n, mine=None):
    if user["role"] in ("admin", "staff") or n.get("created_by") == user["id"]:
        return True
    s = n.get("scope")
    if s == "all":
        return True
    if s == "students":
        return user["role"] == "student"
    if s == "staff":
        return user["role"] != "student"
    mine = mine if mine is not None else manage.course_ids_of(user["id"])
    return bool(set(n.get("course_ids") or []) & set(mine))


def _can_edit(user, n):
    return user["role"] == "admin" or n.get("created_by") == user["id"]


def _can_status(user, n):
    """읽은 사람 현황·다시 알림: 쓴 사람, 관리자·행정, 그 반 교사."""
    if _can_edit(user, n) or user["role"] == "staff":
        return True
    return user["role"] == "teacher" and n.get("scope") == "courses" and \
        bool(set(n.get("course_ids") or []) & manage.course_ids_of(user["id"]))


def audience(n):
    """받는 사람 id 목록 (활동 중인 계정만, 쓴 사람 빼고)."""
    s = n.get("scope")
    if s == "courses":
        cids = [c for c in (n.get("course_ids") or []) if ID_RE.match(str(c))]
        if not cids:
            return []
        links = store.select("user_courses", {"course_id": _in(cids), "select": "user_id,users(id,role,status)"})
        ids = {r["user_id"] for r in links if r.get("users") and r["users"].get("status", "active") == "active"}
    else:
        q = {"status": "eq.active", "select": "id,role"}
        if s == "students":
            q["role"] = "eq.student"
        rows = store.select("users", q)
        if s == "staff":
            rows = [r for r in rows if r["role"] != "student"]
        ids = {r["id"] for r in rows}
    ids.discard(n.get("created_by"))
    return sorted(ids)


# ---- 번역 ----

def _translate(title, body):
    """한국어 제목·본문 → {lang: {title, body}} (7개 언어). AI 가 안 되면 {}."""
    try:
        import daily
        import report
        out = daily._ask(report.model_name(),
                         "You translate notices of a Korean welding training institute for foreign trainees. "
                         "Translate the Korean TITLE and BODY into plain, easy words in each language. Keep numbers, dates, "
                         "times, room names and welding terms (e.g. 6G, SMAW) as they are. Keep line breaks. "
                         "Reply only as JSON {\"en\":{\"title\":\"\",\"body\":\"\"},\"vi\":{...},\"th\":{...},\"fil\":{...},"
                         "\"uz\":{...},\"id\":{...},\"es\":{...}}.",
                         f"TITLE:\n{title}\n\nBODY:\n{body or '-'}", 4000, timeout=90)
        tr = {}
        for k in LANGS[1:]:
            v = out.get(k) or {}
            if isinstance(v, dict) and v.get("title"):
                tr[k] = {"title": str(v["title"])[:200], "body": str(v.get("body") or "")[:5000] if body else ""}
        return tr
    except Exception as e:  # noqa: BLE001
        print("[notice] 번역 실패", str(e)[:150], flush=True)
        return {}


SYNC = False   # 시험에서만 True (뒤에서 하지 않고 바로)


def _later(fn):
    if SYNC:
        fn()
    else:
        threading.Thread(target=fn, daemon=True).start()


def _translate_now(table, rid, title, body):
    """번역해서 저장하고 tr 을 돌려준다 (번역을 껐거나 실패하면 {})."""
    if not settings().get("translate"):
        return {}
    tr = _translate(title, body)
    if tr:
        try:
            store.patch(table, {"id": f"eq.{rid}"}, {"tr": tr})
        except Exception as e:  # noqa: BLE001
            print("[notice] 번역 저장 실패", str(e)[:150], flush=True)
    return tr


def _translate_later(table, rid, title, body, then=None):
    """뒤에서 번역해 저장한 뒤 then(tr) (바로 올리는 공지는 번역이 끝난 뒤에 알림을 보내야 자기 언어로 간다)."""
    def work():
        tr = {}
        try:
            tr = _translate_now(table, rid, title, body)
        finally:
            if then:
                then(tr)
    _later(work)


def _title_in(n, lang):
    return ((n.get("tr") or {}).get(lang) or {}).get("title") or n["title"]


# ---- 사진·파일 ----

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


def _save_photos(files):
    out = []
    for f in files:
        data = f.file.read(MAX_PHOTO + 1)
        path = f"notice/{_today().isoformat()}/{uuid.uuid4().hex}.jpg"
        store.upload("photos", path, _photo_bytes(data))
        out.append(path)
    return out


def _save_pdf(f):
    data = f.file.read(MAX_PDF + 1)
    if len(data) > MAX_PDF:
        _err(413, "file_too_large")
    if not data.startswith(b"%PDF"):
        _err(400, "pdf_only")
    path = f"notice/{_today().isoformat()}/{uuid.uuid4().hex}.pdf"
    store.upload("photos", path, data, content_type="application/pdf")
    name = re.sub(r"[\\/\r\n]", "_", f.filename or "file.pdf")[:120]
    return {"path": path, "name": name if name.lower().endswith(".pdf") else name + ".pdf"}


# ---- 공지 올리기 (알림·확인할 일) ----

def publish(n):
    """올라가는 순간 한 번: 받는 사람 휴대폰 알림 + 홈 '확인할 일'."""
    done = store.patch("notices", {"id": f"eq.{n['id']}", "published": "is.false"}, {"published": True})
    if not done:
        return False
    n["published"] = True
    ids = audience(n)
    if not ids:
        return True
    try:
        trt = {k: v.get("title") for k, v in (n.get("tr") or {}).items() if v.get("title")}
        inbox.add(ids, "notice", n["id"], n["title"], {"important": bool(n.get("important")), "tr": trt})
    except Exception as e:  # noqa: BLE001
        print("[notice] 확인할 일 실패", str(e)[:150], flush=True)
    names = {k: _title_in(n, k) for k in LANGS}
    push.send(ids, "notice_important" if n.get("important") else "notice", names, {"id": n["id"]})
    return True


def _clean_notice(scope, course_ids, title, body, pinned, important, publish_at, ends_on):
    title = (title or "").strip()[:200]
    if not title:
        _err(400, "title_required")
    body = (body or "").strip()[:5000]
    cids = [c for c in (course_ids or "").split(",") if ID_RE.match(c.strip())] if isinstance(course_ids, str) else list(course_ids or [])
    cids = sorted({c.strip() for c in cids})
    pub = _now()
    if publish_at:
        try:
            pub = _when(publish_at)
        except ValueError:
            _err(400, "bad_time")
        if pub < _now():
            pub = _now()
    pub = pub.astimezone(timezone.utc)
    if ends_on and not DAY_RE.match(ends_on):
        _err(400, "bad_day")
    return {"scope": scope, "course_ids": cids if scope == "courses" else [], "title": title, "body": body,
            "pinned": _flag(pinned), "important": _flag(important), "publish_at": pub.isoformat(), "ends_on": ends_on or None}


def _flag(v):
    return str(v).lower() in ("1", "true", "yes", "on")


@router.post("/notices")
def create_notice(scope: str = Form("all"), course_ids: str = Form(""), title: str = Form(""), body: str = Form(""),
                  pinned: str = Form(""), important: str = Form(""), publish_at: str = Form(""), ends_on: str = Form(""),
                  photos: list[UploadFile] = File(default=[]), file: UploadFile | None = File(default=None),
                  user=Depends(accounts.current_user)):
    _need_on()
    row = _clean_notice(scope, course_ids, title, body, pinned, important, publish_at, ends_on)
    _check_target(user, row["scope"], row["course_ids"])
    photos = [p for p in photos if p is not None and p.filename]
    if len(photos) > MAX_PHOTOS:
        _err(400, "too_many_photos", max=MAX_PHOTOS)
    row["photos"] = _save_photos(photos)
    row["file"] = _save_pdf(file) if file is not None and file.filename else None
    now = _now().isoformat()
    n = store.insert_rows("notices", {**row, "created_by": user["id"], "created_at": now, "updated_at": now,
                                      "published": False, "remind_sent": False, "tr": {}})[0]
    now_pub = _when(n["publish_at"]) <= _now() + timedelta(seconds=30)

    def then(tr):
        if now_pub:
            try:
                publish({**n, "tr": tr or {}})
            except Exception as e:  # noqa: BLE001
                print("[notice] 올리기 실패", str(e)[:150], flush=True)
    _translate_later("notices", n["id"], n["title"], n["body"], then)
    return {**_brief(n, user), "published": now_pub}


def _notice(nid):
    if not ID_RE.match(nid or ""):
        _err(404, "not_found")
    rows = store.select("notices", {"id": f"eq.{nid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


@router.post("/notices/{nid}")
def update_notice(nid: str, scope: str = Form("all"), course_ids: str = Form(""), title: str = Form(""), body: str = Form(""),
                  pinned: str = Form(""), important: str = Form(""), publish_at: str = Form(""), ends_on: str = Form(""),
                  keep_photos: str = Form(""), keep_file: str = Form("1"),
                  photos: list[UploadFile] = File(default=[]), file: UploadFile | None = File(default=None),
                  user=Depends(accounts.current_user)):
    """고치기 (쓴 사람·관리자). 이미 올라간 공지는 다시 알리지 않는다. 글이 바뀌면 번역을 다시 만든다."""
    _need_on()
    n = _notice(nid)
    if not _can_edit(user, n):
        _err(403, "forbidden")
    row = _clean_notice(scope, course_ids, title, body, pinned, important, publish_at if not n.get("published") else "", ends_on)
    if n.get("published"):
        row["publish_at"] = n["publish_at"]
    _check_target(user if user["id"] == n.get("created_by") else {**user, "role": "admin"}, row["scope"], row["course_ids"])
    keep = [p for p in (n.get("photos") or []) if p in set(keep_photos.split(","))]
    photos = [p for p in photos if p is not None and p.filename]
    if len(keep) + len(photos) > MAX_PHOTOS:
        _err(400, "too_many_photos", max=MAX_PHOTOS)
    gone = [p for p in (n.get("photos") or []) if p not in keep]
    row["photos"] = keep + _save_photos(photos)
    if file is not None and file.filename:
        row["file"] = _save_pdf(file)
        if n.get("file"):
            gone.append(n["file"]["path"])
    elif not _flag(keep_file) and n.get("file"):
        row["file"] = None
        gone.append(n["file"]["path"])
    changed = row["title"] != n["title"] or row["body"] != n["body"]
    if changed:
        row["tr"] = {}
    row["updated_at"] = _now().isoformat()
    n = store.patch("notices", {"id": f"eq.{nid}"}, row)[0]
    if gone:
        try:
            store.remove_files("photos", gone)
        except Exception:  # noqa: BLE001
            pass
    if changed:
        _translate_later("notices", nid, n["title"], n["body"])
    return _brief(n, user)


@router.delete("/notices/{nid}")
def delete_notice(nid: str, user=Depends(accounts.current_user)):
    n = _notice(nid)
    if not _can_edit(user, n):
        _err(403, "forbidden")
    store.delete("notices", {"id": f"eq.{nid}"})
    paths = list(n.get("photos") or []) + ([n["file"]["path"]] if n.get("file") else [])
    if paths:
        try:
            store.remove_files("photos", paths)
        except Exception:  # noqa: BLE001
            pass
    try:
        store.delete("inbox_items", {"kind": "eq.notice", "ref_id": f"eq.{nid}"})
    except Exception:  # noqa: BLE001
        pass
    return {"ok": True}


def _courses_named(ids):
    ids = [i for i in ids if ID_RE.match(str(i))]
    if not ids:
        return []
    return [{"id": c["id"], "name": c["name"]} for c in store.select("courses", {"id": _in(ids), "select": "id,name"})]


def _for_me(user, n):
    """내가 받는 사람인지 (쓴 사람, 관리로 보는 행정·관리자는 아님)."""
    if n.get("created_by") == user["id"]:
        return False
    s = n.get("scope")
    if user["role"] in ("admin", "staff") and s in ("courses", "students"):
        return False
    if s == "students":
        return user["role"] == "student"
    if s == "staff":
        return user["role"] != "student"
    return True


def _brief(n, user, reads=None, names=None):
    r = (reads or {}).get(n["id"]) or {}
    mine = _for_me(user, n)
    return {"id": n["id"], "scope": n["scope"], "course_ids": n.get("course_ids") or [], "title": n["title"],
            "body": n.get("body") or "", "tr": n.get("tr") or {}, "pinned": bool(n.get("pinned")),
            "important": bool(n.get("important")), "publish_at": n["publish_at"], "ends_on": n.get("ends_on"),
            "published": bool(n.get("published")), "photos": len(n.get("photos") or []), "has_file": bool(n.get("file")),
            "created_by": n.get("created_by"), "author": (names or {}).get(n.get("created_by"), ""),
            "created_at": n.get("created_at"), "seen": bool(r.get("seen_at")) or not mine,
            "acked": bool(r.get("ack_at")), "can_edit": _can_edit(user, n),
            # 아직 할 일: 안 봤거나, 중요 공지인데 [확인했어요]를 안 눌렀음 (받는 사람일 때만)
            "unread": mine and (not r.get("seen_at") or (bool(n.get("important")) and not r.get("ack_at")))}


def _visible(user, past=False, limit=200):
    now = _now()
    rows = store.select("notices", {"select": "*", "order": "publish_at.desc", "limit": str(limit)})
    mine = _my_courses(user)
    today = _today(now).isoformat()
    out = []
    for n in rows:
        if not _sees(user, n, mine):
            continue
        scheduled = _when(n["publish_at"]) > now
        if scheduled and not (_can_edit(user, n) or user["role"] == "staff"):
            continue
        ended = bool(n.get("ends_on")) and n["ends_on"] < today
        if ended != past:
            continue
        out.append(n)
    return out


def _reads_of(user, ids):
    if not ids:
        return {}
    out = {}
    for i in range(0, len(ids), 100):
        for r in store.select("notice_reads", {"user_id": f"eq.{user['id']}", "notice_id": _in(ids[i:i + 100]), "select": "*"}):
            out[r["notice_id"]] = r
    return out


def _names(ids):
    ids = sorted({i for i in ids if i})
    if not ids:
        return {}
    return {u["id"]: u["name"] for u in store.select("users", {"id": _in(ids), "select": "id,name"})}


@router.get("/notices")
def list_notices(past: int = 0, user=Depends(accounts.current_user)):
    _need_on()
    maybe_tick()
    rows = _visible(user, past=bool(past))
    reads = _reads_of(user, [n["id"] for n in rows])
    names = _names([n.get("created_by") for n in rows])
    items = [_brief(n, user, reads, names) for n in rows]   # 이미 최신순
    items = [x for x in items if x["pinned"]] + [x for x in items if not x["pinned"]]
    return {"items": items, "can_write": _can_write_any(user), "courses": _write_courses(user)}


def _write_courses(user):
    """쓸 때 고를 수 있는 반."""
    if user["role"] in ("admin", "staff"):
        return [{"id": c["id"], "name": c["name"]} for c in store.select("courses", {"select": "id,name,active", "order": "sort.asc"})
                if c.get("active", True)]
    if user["role"] == "teacher":
        return _courses_named(sorted(manage.course_ids_of(user["id"])))
    return []


@router.get("/notices/{nid}")
def get_notice(nid: str, user=Depends(accounts.current_user)):
    """공지 하나: 사진·PDF 주소, 내가 봄 표시. 쓴 사람·관리자·행정·그 반 교사에겐 읽은 사람 현황."""
    _need_on()
    n = _notice(nid)
    if not _sees(user, n) or (_when(n["publish_at"]) > _now() and not (_can_edit(user, n) or user["role"] == "staff")):
        _err(404, "not_found")
    now = _now().isoformat()
    if n.get("created_by") != user["id"] and n.get("published"):
        cur = store.select("notice_reads", {"notice_id": f"eq.{nid}", "user_id": f"eq.{user['id']}", "select": "*"})
        if not cur:
            store.upsert("notice_reads", {"notice_id": nid, "user_id": user["id"], "seen_at": now, "ack_at": None},
                         on_conflict="notice_id,user_id", ignore=True)
        elif not cur[0].get("seen_at"):
            store.patch("notice_reads", {"notice_id": f"eq.{nid}", "user_id": f"eq.{user['id']}"}, {"seen_at": now})
        if not n.get("important"):
            _inbox_done(user["id"], nid)
    reads = _reads_of(user, [nid])
    out = _brief(n, user, reads, _names([n.get("created_by")]))
    urls = store.signed_urls("photos", list(n.get("photos") or []) + ([n["file"]["path"]] if n.get("file") else []))
    out["photo_urls"] = [urls.get(p) for p in n.get("photos") or [] if urls.get(p)]
    out["photo_paths"] = list(n.get("photos") or [])
    out["file"] = {"name": n["file"]["name"], "url": urls.get(n["file"]["path"])} if n.get("file") else None
    out["courses"] = _courses_named(n.get("course_ids") or [])
    out["can_status"] = _can_status(user, n)
    if out["can_status"]:
        out["status"] = read_status(n)
    return out


def _inbox_done(uid, nid):
    try:
        store.patch("inbox_items", {"user_id": f"eq.{uid}", "kind": "eq.notice", "ref_id": f"eq.{nid}", "seen_at": "is.null"},
                    {"seen_at": _now().isoformat()})
    except Exception:  # noqa: BLE001
        pass


def read_status(n):
    ids = audience(n)
    reads = {}
    for i in range(0, len(ids), 100):
        for r in store.select("notice_reads", {"notice_id": f"eq.{n['id']}", "user_id": _in(ids[i:i + 100]), "select": "*"}):
            reads[r["user_id"]] = r
    names = _names(ids)
    key = "ack_at" if n.get("important") else "seen_at"
    done = [i for i in ids if (reads.get(i) or {}).get(key)]
    left = [i for i in ids if i not in set(done)]
    return {"total": len(ids), "seen": sum(1 for i in ids if (reads.get(i) or {}).get("seen_at")),
            "acked": sum(1 for i in ids if (reads.get(i) or {}).get("ack_at")), "by": key[:-3],
            "left": sorted((names.get(i, "") for i in left))}


@router.post("/notices/{nid}/ack")
def ack_notice(nid: str, user=Depends(accounts.current_user)):
    """중요 공지 [확인했어요]. 보상은 없다."""
    _need_on()
    n = _notice(nid)
    if not _sees(user, n):
        _err(404, "not_found")
    now = _now().isoformat()
    store.upsert("notice_reads", {"notice_id": nid, "user_id": user["id"], "seen_at": now, "ack_at": now},
                 on_conflict="notice_id,user_id")
    _inbox_done(user["id"], nid)
    return {"ok": True}


@router.post("/notices/{nid}/remind")
def remind_notice(nid: str, user=Depends(accounts.current_user)):
    """[안 읽은 사람에게 다시 알림]: 중요 공지는 확인 안 한 사람, 아니면 안 본 사람에게."""
    _need_on()
    n = _notice(nid)
    if not _can_status(user, n):
        _err(403, "forbidden")
    if not n.get("published"):
        _err(409, "not_published")
    left = _not_done(n)
    if left:
        push.send(left, "notice_remind", {k: _title_in(n, k) for k in LANGS}, {"id": nid})
    return {"sent": len(left)}


def _not_done(n):
    ids = audience(n)
    key = "ack_at" if n.get("important") else "seen_at"
    done = set()
    for i in range(0, len(ids), 100):
        done |= {r["user_id"] for r in store.select("notice_reads", {"notice_id": f"eq.{n['id']}", "user_id": _in(ids[i:i + 100]),
                                                                     "select": "user_id,seen_at,ack_at"}) if r.get(key)}
    return [i for i in ids if i not in done]


# ---- 일정 ----

def kr_holidays(year):
    if year not in _hol_cache:
        try:
            import holidays
            _hol_cache[year] = {d.isoformat(): name for d, name in holidays.country_holidays("KR", years=year, language="ko").items()}
        except Exception as e:  # noqa: BLE001
            print("[notice] 공휴일 실패", str(e)[:120], flush=True)
            _hol_cache[year] = {}
    return _hol_cache[year]


def _event_days(e, first, last):
    """그 일정이 [first, last] 안에서 걸치는 날들."""
    start = date.fromisoformat(e["day"])
    end = date.fromisoformat(e["end_day"]) if e.get("end_day") else start
    span = max(0, (end - start).days)
    out = []
    if e.get("weekly"):
        until = date.fromisoformat(e["until"]) if e.get("until") else last
        d = start
        if d < first - timedelta(days=span):
            d += timedelta(days=((first - timedelta(days=span) - d).days + 6) // 7 * 7)
        while d <= min(last, until):
            for k in range(span + 1):
                x = d + timedelta(days=k)
                if first <= x <= last:
                    out.append(x)
            d += timedelta(days=7)
    else:
        for k in range(span + 1):
            x = start + timedelta(days=k)
            if first <= x <= last:
                out.append(x)
    return sorted(set(out))


def _sees_event(user, e, mine):
    cids = e.get("course_ids") or []
    if not cids or mine is None or e.get("created_by") == user["id"]:
        return True
    return bool(set(cids) & set(mine))


def _events_between(first, last):
    rows = store.select("schedule_events", {"day": f"lt.{(last + timedelta(days=1)).isoformat()}", "select": "*", "order": "day.asc"})
    return [e for e in rows if _event_days(e, first, last)]


def is_holiday(day, cid=None):
    """그날이 휴일·휴강이면 이름 (아니면 None). 관리자가 꺼 두었거나 게시판이 꺼져 있으면 None."""
    try:
        st = settings()
        if not st.get("on") or not st.get("holiday_pause"):
            return None
        if st.get("holidays"):
            name = kr_holidays(day.year).get(day.isoformat())
            if name:
                return name
        for e in _events_between(day, day):
            if e["kind"] != "holiday":
                continue
            cids = e.get("course_ids") or []
            if not cids or cid is None or cid in cids:
                return e["title"]
    except Exception as e:  # noqa: BLE001
        print("[notice] 휴일 확인 실패", str(e)[:120], flush=True)
    return None


def _auto_items(user, first, last, mine):
    """평가·선급 시험·한국 공휴일 (자동)."""
    out = []
    lo_t = datetime.combine(first, datetime.min.time(), KST)
    hi_t = datetime.combine(last + timedelta(days=1), datetime.min.time(), KST)
    lo = lo_t.astimezone(timezone.utc).isoformat()
    names = {}

    def cname(cid):
        if cid not in names:
            c = store.select("courses", {"id": f"eq.{cid}", "select": "name"})
            names[cid] = c[0]["name"] if c else ""
        return names[cid]
    try:
        for x in store.select("exams", {"exam_at": f"gte.{lo}", "select": "id,course_id,title,exam_at,room"}):
            if not x.get("exam_at") or _when(x["exam_at"]) >= hi_t or (mine is not None and x["course_id"] not in mine):
                continue
            t = _when(x["exam_at"]).astimezone(KST)
            out.append({"id": f"exam:{x['id']}", "kind": "exam", "auto": "exam", "title": x["title"], "note": "", "tr": {},
                        "day": t.date().isoformat(), "start_time": t.strftime("%H:%M"), "end_time": "", "place": x.get("room") or "",
                        "courses": [{"id": x["course_id"], "name": cname(x["course_id"])}], "can_edit": False})
    except Exception as e:  # noqa: BLE001
        print("[notice] 평가 일정 실패", str(e)[:120], flush=True)
    try:
        tests = {}
        for x in store.select("cert_exams", {"exam_at": f"gte.{lo}", "select": "id,course_id,test_id,exam_at,place"}):
            if _when(x["exam_at"]) >= hi_t or (mine is not None and x["course_id"] not in mine):
                continue
            if x["test_id"] not in tests:
                tr = store.select("cert_tests", {"id": f"eq.{x['test_id']}", "select": "test_no"})
                tests[x["test_id"]] = tr[0]["test_no"] if tr else ""
            t = _when(x["exam_at"]).astimezone(KST)
            out.append({"id": f"cert:{x['id']}", "kind": "cert", "auto": "cert", "title": tests[x["test_id"]], "note": "", "tr": {},
                        "day": t.date().isoformat(), "start_time": t.strftime("%H:%M"), "end_time": "", "place": x.get("place") or "",
                        "courses": [{"id": x["course_id"], "name": cname(x["course_id"])}], "can_edit": False, "cert_id": x["id"]})
    except Exception as e:  # noqa: BLE001
        print("[notice] 선급 시험 일정 실패", str(e)[:120], flush=True)
    if settings().get("holidays"):
        for y in range(first.year, last.year + 1):
            for d, name in kr_holidays(y).items():
                if first.isoformat() <= d <= last.isoformat():
                    out.append({"id": f"kr:{d}", "kind": "holiday", "auto": "kr", "title": name, "note": "", "tr": {},
                                "day": d, "start_time": "", "end_time": "", "place": "", "courses": [], "can_edit": False})
    return out


def _duty(user, first):
    """이번 주 안전 점검 당번 (안전 점검을 켰을 때, 내 반만)."""
    try:
        import safety
        if not safety.is_on():
            return []
        mine = _my_courses(user)
        cids = sorted(mine) if mine is not None else [r["course_id"] for r in store.select("safety_duty", {"select": "course_id"})]
        mon = first - timedelta(days=first.weekday())
        out = []
        for cid in cids:
            pair = safety.duty_for(cid, mon)
            if pair:
                c = store.select("courses", {"id": f"eq.{cid}", "select": "name"})
                out.append({"course": c[0]["name"] if c else "", "names": [r["name"] for r in pair], "week": mon.isoformat()})
        return out
    except Exception as e:  # noqa: BLE001
        print("[notice] 당번 실패", str(e)[:120], flush=True)
        return []


def schedule_items(user, first, last):
    mine = _my_courses(user)
    rows = [e for e in _events_between(first, last) if _sees_event(user, e, mine)]
    cnames = {c["id"]: c["name"] for c in _courses_named(sorted({c for e in rows for c in (e.get("course_ids") or [])}))}
    out = []
    for e in rows:
        for d in _event_days(e, first, last):
            out.append({"id": e["id"], "kind": e["kind"], "auto": None, "title": e["title"], "note": e.get("note") or "",
                        "tr": e.get("tr") or {}, "day": d.isoformat(), "start_time": e.get("start_time") or "",
                        "end_time": e.get("end_time") or "", "place": e.get("place") or "",
                        "courses": [{"id": c, "name": cnames.get(c, "")} for c in e.get("course_ids") or []],
                        "weekly": bool(e.get("weekly")), "until": e.get("until"), "end_day": e.get("end_day"),
                        "first_day": e["day"], "notice_id": e.get("notice_id"), "remind": bool(e.get("remind", True)),
                        "can_edit": _can_edit(user, e)})
    out += _auto_items(user, first, last, mine)
    out.sort(key=lambda x: (x["day"], x["kind"] != "holiday", x["start_time"] or "99", x["title"]))
    return out


@router.get("/schedule")
def get_schedule(start: str = "", end: str = "", user=Depends(accounts.current_user)):
    """달력: start~end (최대 62일). 수업·행사·휴일·기타 + 평가·선급 시험·공휴일(자동) + 이번 주 당번."""
    _need_on()
    today = _today()
    first = date.fromisoformat(start) if DAY_RE.match(start or "") else today - timedelta(days=today.weekday())
    last = date.fromisoformat(end) if DAY_RE.match(end or "") else first + timedelta(days=6)
    if last < first or (last - first).days > MAX_RANGE:
        _err(400, "bad_range")
    st = settings()
    return {"items": schedule_items(user, first, last), "duty": _duty(user, today), "today": today.isoformat(),
            "can_write": _can_write_any(user, st), "can_holiday": user["role"] in ("admin", "staff"),
            "courses": _write_courses(user)}


class EventBody(BaseModel):
    kind: str = "class"
    title: str
    note: str = ""
    day: str
    end_day: str | None = None
    start_time: str = ""
    end_time: str = ""
    place: str = ""
    course_ids: list[str] = []
    weekly: bool = False
    until: str | None = None
    notice_id: str | None = None
    remind: bool = True


def _clean_event(body: EventBody, user):
    if body.kind not in KINDS:
        _err(400, "bad_kind")
    title = body.title.strip()[:200]
    if not title:
        _err(400, "title_required")
    for d in (body.day, body.end_day, body.until):
        if d and not DAY_RE.match(d):
            _err(400, "bad_day")
    for t in (body.start_time, body.end_time):
        if t and not HM_RE.match(t):
            _err(400, "bad_time")
    if body.end_day and body.end_day < body.day:
        _err(400, "bad_range")
    if body.end_day and (date.fromisoformat(body.end_day) - date.fromisoformat(body.day)).days > 60:
        _err(400, "bad_range")
    cids = sorted({c for c in body.course_ids if ID_RE.match(c)})
    if user["role"] not in ("admin", "staff"):
        if user["role"] != "teacher" or not settings().get("teacher_write"):
            _err(403, "forbidden")
        if body.kind not in TEACHER_KINDS:
            _err(403, "staff_only_kind")
        if not cids or not set(cids) <= manage.course_ids_of(user["id"]):
            _err(403, "own_course_only")
    nid = body.notice_id if body.notice_id and ID_RE.match(body.notice_id) else None
    return {"kind": body.kind, "title": title, "note": body.note.strip()[:2000], "day": body.day,
            "end_day": body.end_day if body.end_day and body.end_day != body.day else None,
            "start_time": body.start_time, "end_time": body.end_time, "place": body.place.strip()[:100], "course_ids": cids,
            "weekly": body.weekly, "until": body.until if body.weekly else None, "notice_id": nid, "remind": body.remind}


@router.post("/schedule")
def create_event(body: EventBody, user=Depends(accounts.current_user)):
    _need_on()
    row = _clean_event(body, user)
    now = _now().isoformat()
    e = store.insert_rows("schedule_events", {**row, "tr": {}, "created_by": user["id"], "created_at": now, "updated_at": now})[0]
    _translate_later("schedule_events", e["id"], e["title"], e.get("note") or "")
    return {"ok": True, "id": e["id"]}


def _event(eid):
    if not ID_RE.match(eid or ""):
        _err(404, "not_found")
    rows = store.select("schedule_events", {"id": f"eq.{eid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


@router.get("/schedule/{eid}")
def get_event(eid: str, user=Depends(accounts.current_user)):
    """고치기 화면용 일정 하나 (쓴 사람·관리자)."""
    _need_on()
    e = _event(eid)
    if not _can_edit(user, e):
        _err(403, "forbidden")
    return {k: e.get(k) for k in ("id", "kind", "title", "note", "day", "end_day", "start_time", "end_time", "place",
                                  "course_ids", "weekly", "until", "notice_id", "remind")}


@router.put("/schedule/{eid}")
def update_event(eid: str, body: EventBody, user=Depends(accounts.current_user)):
    _need_on()
    e = _event(eid)
    if not _can_edit(user, e):
        _err(403, "forbidden")
    row = _clean_event(body, user if user["id"] == e.get("created_by") else {**user, "role": "admin"})
    changed = row["title"] != e["title"] or row["note"] != (e.get("note") or "")
    if changed:
        row["tr"] = {}
    row["updated_at"] = _now().isoformat()
    store.patch("schedule_events", {"id": f"eq.{eid}"}, row)
    if changed:
        _translate_later("schedule_events", eid, row["title"], row["note"])
    return {"ok": True}


@router.delete("/schedule/{eid}")
def delete_event(eid: str, user=Depends(accounts.current_user)):
    e = _event(eid)
    if not _can_edit(user, e):
        _err(403, "forbidden")
    store.delete("schedule_events", {"id": f"eq.{eid}"})
    return {"ok": True}


# ---- 홈 카드 ----

@router.get("/notice/home")
def home(user=Depends(accounts.current_user)):
    """홈 카드: 고정·안 읽은 공지(최대 3), 오늘·내일 일정, 오늘이 휴일이면 그 이름."""
    st = settings()
    if not st.get("on"):
        return {"on": False}
    maybe_tick()
    rows = _visible(user, limit=60)
    reads = _reads_of(user, [n["id"] for n in rows])
    items = [_brief(n, user, reads) for n in rows if _when(n["publish_at"]) <= _now()]
    unread = [x for x in items if x["unread"]]
    top = [x for x in items if x["pinned"]][:2]
    show = top + [x for x in unread if x not in top]
    today = _today()
    ev = schedule_items(user, today, today + timedelta(days=1))
    return {"on": True, "notices": show[:3], "unread": len(unread), "events": ev[:6], "today": today.isoformat(),
            "can_write": _can_write_any(user, st)}


# ---- 웰디 ----

ASK_RE = re.compile(r"일정|공지|스케줄|휴일|휴강|쉬는\s*날|수료식|행사|달력|내일|이번\s*주|다음\s*주|"
                    r"schedule|notice|announce|holiday|calendar|tomorrow|this week|next week|"
                    r"lịch|thông báo|ngày mai|ตาราง|ประกาศ|พรุ่งนี้|iskedyul|anunsiyo|bukas|jadval|e'lon|ertaga|"
                    r"jadwal|pengumuman|besok|horario|aviso|mañana|calendario", re.I)


def weldy_context(user, text, lang="ko"):
    """웰디에게 '내일 일정 뭐야?', '새 공지 읽어 줘' 를 물으면 진짜 일정·공지를 붙여 준다 (아니면 '')."""
    if not ASK_RE.search(text or "") or not is_on():
        return ""
    try:
        today = _today()
        ev = schedule_items(user, today, today + timedelta(days=7))
        lines = [f"TODAY IS {today.isoformat()} ({'월화수목금토일'[today.weekday()]}요일)."]
        lines.append("SCHEDULE (next 7 days, real data from the app; trust this):")
        for x in ev[:30]:
            title = ((x.get("tr") or {}).get(lang) or {}).get("title") or x["title"]
            when = " ".join(v for v in (x["start_time"], ("~" + x["end_time"]) if x["end_time"] else "") if v)
            where = f" @ {x['place']}" if x["place"] else ""
            cs = f" [{', '.join(c['name'] for c in x['courses'])}]" if x["courses"] else ""
            lines.append(f"- {x['day']} {when} {x['kind']}: {title}{where}{cs}".replace("  ", " "))
        if not ev:
            lines.append("- (nothing)")
        rows = [n for n in _visible(user, limit=20) if _when(n["publish_at"]) <= _now()][:5]
        lines.append("NOTICES (newest first, real data from the app; trust this):")
        for n in rows:
            tr = (n.get("tr") or {}).get(lang) or {}
            body = (tr.get("body") or n.get("body") or "").replace("\n", " ")[:300]
            when = _when(n["publish_at"]).astimezone(KST).strftime("%m-%d")
            lines.append(f"- {when}{' IMPORTANT' if n.get('important') else ''}: {tr.get('title') or n['title']} — {body}")
        if not rows:
            lines.append("- (no notices)")
        lines.append("If the user asks about the schedule or notices, answer from this data in the user's language, "
                     "and set screen to \"notices\".")
        return "\n".join(lines)
    except Exception as e:  # noqa: BLE001
        print("[notice] 웰디 정보 실패", str(e)[:120], flush=True)
        return ""


# ---- 예약 올리기·알림 (keep-awake 가 /health 를 두드릴 때) ----

def _alert_once(eid, day, kind):
    if store.select("schedule_alerts", {"event_id": f"eq.{eid}", "day": f"eq.{day.isoformat()}", "kind": f"eq.{kind}", "select": "kind"}):
        return False
    store.upsert("schedule_alerts", {"event_id": eid, "day": day.isoformat(), "kind": kind, "at": _now().isoformat()},
                 on_conflict="event_id,day,kind", ignore=True)
    return True


def _event_audience(e):
    cids = e.get("course_ids") or []
    if cids:
        links = store.select("user_courses", {"course_id": _in(cids), "select": "user_id,users(status)"})
        return sorted({r["user_id"] for r in links if (r.get("users") or {}).get("status", "active") == "active"})
    return sorted({u["id"] for u in store.select("users", {"status": "eq.active", "select": "id"})})


def _event_line(e, lang):
    title = ((e.get("tr") or {}).get(lang) or {}).get("title") or e["title"]
    return " · ".join(x for x in (e.get("start_time") or "", title, e.get("place") or "") if x)


def tick(now=None):
    """예약 공지 올리기, 중요 공지 안 읽은 사람 다음 날 아침 알림, 일정 하루 전 저녁·당일 아침 알림. 보낸 수."""
    now = now or _now()
    st = settings()
    if not st.get("on"):
        return 0
    sent = 0
    for n in store.select("notices", {"published": "is.false", "publish_at": f"lt.{now.isoformat()}", "select": "*", "limit": "20"}):
        if publish(n):
            sent += 1
    k = now.astimezone(KST)
    if k.weekday() >= 5:
        return sent
    hm = k.strftime("%H:%M")
    today = k.date()
    if st.get("remind_unread") and hm >= st.get("unread_time", "08:00"):
        start_today = datetime.combine(today, datetime.min.time(), KST)
        week_ago = start_today - timedelta(days=7)
        for n in store.select("notices", {"important": "is.true", "remind_sent": "is.false", "published": "is.true",
                                          "publish_at": f"gte.{week_ago.astimezone(timezone.utc).isoformat()}", "select": "*"}):
            if _when(n["publish_at"]) >= start_today:
                continue
            if not store.patch("notices", {"id": f"eq.{n['id']}", "remind_sent": "is.false"}, {"remind_sent": True}):
                continue
            left = _not_done(n)
            if left:
                push.send(left, "notice_remind", {x: _title_in(n, x) for x in LANGS}, {"id": n["id"]})
                sent += 1
    jobs = []
    if st.get("remind_morning", "07:30") <= hm < "12:00":
        jobs.append(("am", [today]))
    if hm >= st.get("remind_eve", "18:00"):
        ahead = [today + timedelta(days=1)]
        if k.weekday() == 4:   # 금요일: 토·일·월 것까지
            ahead = [today + timedelta(days=i) for i in (1, 2, 3)]
        jobs.append(("eve", ahead))
    for kind, days in jobs:
        for e in _events_between(days[0], days[-1]):
            if not e.get("remind", True):
                continue
            for d in _event_days(e, days[0], days[-1]):
                if not e.get("weekly") and d != date.fromisoformat(e["day"]):
                    continue   # 여러 날 이어지는 일정(휴강 기간 등)은 첫날만 알린다
                if not _alert_once(e["id"], d, kind):
                    continue
                ids = _event_audience(e)
                lines = {x: _event_line(e, x) for x in LANGS}
                if kind == "eve" and d != today + timedelta(days=1):
                    lines = {x: f"{d.month}/{d.day} {v}" for x, v in lines.items()}
                push.send(ids, "schedule_am" if kind == "am" else "schedule_eve", lines, {"day": d.isoformat()})
                sent += 1
    return sent


def maybe_tick():
    """/health·목록·홈에서 부른다. 1분에 한 번만, 뒤에서."""
    if not is_on() or time.monotonic() - _last["tick"] < 60:
        return
    if not _tick_lock.acquire(blocking=False):
        return
    _last["tick"] = time.monotonic()

    def work():
        try:
            tick()
        except Exception as e:  # noqa: BLE001
            print("[notice] 알림 확인 실패", str(e)[:150], flush=True)
        finally:
            _tick_lock.release()
    threading.Thread(target=work, daemon=True).start()
