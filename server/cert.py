"""선급 용접사 시험 준비 (새 기능 5번, 박사 승인 2026-12-06 "추천대로 만들기").

교육원 과정은 국가자격이 아니라 선급 용접사 자격시험(예: SB01 CS-FC-2G/3G)을 준비한다. 선급 시험은 기량평가만 있다.
- 시험 종류 표(Appendix 1)는 대외비 → 공개 저장소에 넣지 않고 cert_tests 표에만. 관리자가 표 사진을 올리면 AI 가 읽어 초안을 보여 주고,
  관리자가 확인해서 저장한다 (직접 넣기·고치기도 됨).
- 교사가 과정에 시험(종류·날짜·장소·응시자)을 잡는다. 한 과정에 여러 시험(2G/3G, 4F, 5F ...)과 재시험도 된다.
- 준비 상태(합격 예상): 시험과 같은 공정·자세·형상으로 올린 연습 사진 최근 N장의 '선급 예비판정' 통과 비율을 자세마다.
  자세가 둘 이상이면 하나라도 떨어지면 불합격이라 더 약한 자세가 전체 상태가 된다.
- 모의 기량평가: 교사가 [모의 시험 시작]을 누른 뒤 그 교육생이 올린 같은 조건 사진(자세마다 가장 최근 1장)이 모의 결과.
  기준 시간은 보여 주기만 하고 막지 않는다 (박사: 1시간 30분 시험을 2시간에 내도 괜찮음). 교사가 자세마다 합격·불합격을 확정. 성적에는 안 들어감.
- 실제 결과: 교사가 자세마다 합격·불합격, 떨어진 단계(육안·UT·파단·마크로)와 결함을 넣는다. UT 결과는 당일 나온다. 하나라도 불합격이면 불합격.
  합격하면 그 교육생의 자격 기록(할 수 있는 자세·두께 범위)으로 남는다. 유효기간은 챙기지 않는다 (박사 결정).
- 알림: 시험 D-7·D-3·D-1 아침에 응시자 휴대폰으로 (keep-awake 가 /health 를 두드릴 때 한 번).
  시험 3일 전부터 '도움 필요' 교육생은 담임·부담임 홈 '확인할 일'에. 결과가 나오면 교육생 '확인할 일'에.
- 보상: 합격하면 '웰디의 조선소' 강판 (관리자 설정).
"""
import base64
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel

import accounts
import inbox
import manage
import push
import rules
import costlog
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
APP_PROCESSES = ("SMAW", "GTAW", "GMAW", "FCAW")
PLATE_POS = ("1G", "2G", "3G", "4G", "1F", "2F", "3F", "4F")
PIPE_POS = ("1G", "2G", "5G", "6G", "6GR", "1F", "2F", "4F", "5F")
APP_MATERIALS = ("CS", "SS", "AL")
STAGES = ("visual", "ut", "bend", "macro")          # 육안 · UT · 파단 · 마크로
DEFECTS = ("crack", "porosity", "undercut", "overlap", "slag", "fusion", "penetration", "other")
LEVELS = ("help", "few", "soon", "ready")            # 나쁜 것부터 (전체 상태 = 가장 나쁜 자세)
DEFAULT = {
    "on": True,
    "recent": 10,        # 예시 값: 자세마다 최근 몇 장을 보나
    "ready_pct": 80,     # 예시 값: 통과 비율이 이만큼 이상이면 '준비됨'
    "soon_pct": 50,      # 예시 값: 이만큼 이상이면 '조금 더', 아래면 '도움 필요'
    "min_photos": 3,     # 예시 값: 사진이 이보다 적으면 '사진 부족'
    "std_minutes": 90,   # 예시 값: 기준 시간 (시험 종류에 없을 때)
    "notify": True,      # D-7·D-3·D-1 알림
    "help_days": 3,      # 시험 며칠 전부터 '도움 필요'를 교사 확인할 일에
    "reward_on": True,
    "reward_steel": 1000,  # 예시 값: 합격 보상 강판
}
NOTIFY_DAYS = (7, 3, 1)
_cache = {"at": 0.0, "value": None}
_remind_lock = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _when(s):
    if not s:
        return None
    t = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _in(ids):
    return f"in.({','.join(ids)})"


def days_left(exam_at, now=None):
    """한국 날짜로 시험까지 남은 날 (오늘 = 0, 지났으면 음수)."""
    now = now or _now()
    return (_when(exam_at).astimezone(KST).date() - now.astimezone(KST).date()).days


# ---- 설정 ----

def settings():
    c = _cache
    if c["value"] is None or time.monotonic() - c["at"] > 15:
        c["value"], c["at"] = accounts._setting("cert", DEFAULT), time.monotonic()
    return dict(c["value"])


def is_on():
    return bool(settings().get("on", True))


def _need_on():
    if not is_on():
        _err(403, "cert_off")


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _need_staff(user=Depends(accounts.current_user)):
    if user["role"] not in ("admin", "teacher", "staff"):
        _err(403, "forbidden")
    return user


class CertSettings(BaseModel):
    on: bool = True
    recent: int = 10
    ready_pct: int = 80
    soon_pct: int = 50
    min_photos: int = 3
    std_minutes: int = 90
    notify: bool = True
    help_days: int = 3
    reward_on: bool = True
    reward_steel: int = 1000


@router.get("/cert/settings")
def get_settings(user=Depends(_need_admin)):
    return settings()


@router.put("/cert/settings")
def put_settings(body: CertSettings, user=Depends(_need_admin)):
    ready = max(10, min(100, body.ready_pct))
    value = {"on": body.on, "recent": max(3, min(30, body.recent)), "ready_pct": ready,
             "soon_pct": max(0, min(ready - 1, body.soon_pct)), "min_photos": max(1, min(10, body.min_photos)),
             "std_minutes": max(10, min(600, body.std_minutes)), "notify": body.notify,
             "help_days": max(0, min(30, body.help_days)), "reward_on": body.reward_on,
             "reward_steel": max(0, min(20000, body.reward_steel))}
    value["min_photos"] = min(value["min_photos"], value["recent"])
    now = _now().isoformat()
    if store.select("app_settings", {"key": "eq.cert", "select": "key"}):
        store.patch("app_settings", {"key": "eq.cert"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "cert", "value": value}, returning=False)
    _cache["value"] = None
    return value


# ---- 시험 종류 (관리자) ----

TEST_TEXT = ("code", "material", "process", "filler", "diameter", "thickness",
             "q_joint", "q_filler", "q_positions", "q_diameter", "q_thickness")
TEST_COLS = ("id,test_no,code,product,joint,auto,material,process,processes,positions,filler,diameter,thickness,"
             "q_joint,q_filler,q_positions,q_diameter,q_thickness,std_minutes,active,sort,updated_at")


def processes_of(process):
    """표의 공정 글 → 앱 연습 사진의 공정. GTFC = GTAW(첫 층) + FCAW, SMFC = SMAW + FCAW."""
    p = (process or "").upper().replace(" ", "")
    out = []
    for key, app in (("GT", "GTAW"), ("SM", "SMAW"), ("GM", "GMAW"), ("FC", "FCAW")):
        if key in p and app not in out:
            out.append(app)
    return out


def positions_of(position, product="plate"):
    """'2G+3G' → [2G, 3G], '3F-DOWN' → [3F], '1GR' → (배관) [1G] ... 앱 자세 목록에 있는 것만."""
    allowed = PIPE_POS if product == "pipe" else PLATE_POS
    out = []
    for m in re.finditer(r"(\d)\s*(GR|G|F)", (position or "").upper()):
        pos = m.group(1) + m.group(2)
        if pos not in allowed and pos.endswith("R"):
            pos = pos[:-1]          # 1GR 은 앱 자세 목록에 없음 → 1G
        if pos in allowed and pos not in out:
            out.append(pos)
    return out


def clean_test(raw):
    """AI 초안·관리자 입력을 같은 규칙으로 정리. test_no 가 없으면 None."""
    if not isinstance(raw, dict):
        return None
    no = re.sub(r"[^A-Za-z0-9_-]", "", str(raw.get("test_no") or "")).upper()[:20]
    if not no:
        return None
    product = raw.get("product") if raw.get("product") in ("plate", "pipe") else ("pipe" if no.startswith("P") else "plate")
    joint = raw.get("joint") if raw.get("joint") in ("butt", "fillet") else ("fillet" if no[1:2] == "F" else "butt")
    out = {"test_no": no, "product": product, "joint": joint, "auto": bool(raw.get("auto")) or no.startswith("A")}
    for k in TEST_TEXT:
        out[k] = str(raw.get(k) or "").strip()[:120]
    procs = raw.get("processes")
    if isinstance(procs, list):
        procs = [p for p in (str(x).upper() for x in procs) if p in APP_PROCESSES]
    else:
        procs = processes_of(out["process"])
    out["processes"] = list(dict.fromkeys(procs))
    pos = raw.get("positions")
    allowed = PIPE_POS if product == "pipe" else PLATE_POS
    if isinstance(pos, list):
        pos = [p for p in (str(x).upper() for x in pos) if p in allowed]
    else:
        pos = positions_of(str(raw.get("position") or ""), product)
    out["positions"] = list(dict.fromkeys(pos))[:4]
    try:
        sm = int(raw.get("std_minutes")) if raw.get("std_minutes") not in (None, "") else None
    except (TypeError, ValueError):
        sm = None
    out["std_minutes"] = max(10, min(600, sm)) if sm else None
    out["active"] = bool(raw.get("active", True))
    try:
        out["sort"] = int(raw.get("sort") or 0)
    except (TypeError, ValueError):
        out["sort"] = 0
    return out


def _test(tid):
    if not ID_RE.match(tid or ""):
        _err(404, "not_found")
    rows = store.select("cert_tests", {"id": f"eq.{tid}", "select": TEST_COLS})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _sort_key(t):
    no = t.get("test_no") or ""
    return (t.get("sort") or 0, no[:2], no)


@router.get("/cert/tests")
def list_tests(all: bool = False, user=Depends(_need_staff)):
    """시험 종류 목록 (교사·행정·관리자). all = 꺼 둔 것도 (관리자 화면)."""
    try:
        rows = store.select("cert_tests", {"select": TEST_COLS, "limit": "1000"})
    except Exception as e:  # noqa: BLE001
        if "cert_" in str(e):
            return {"need_sql": True, "items": []}
        raise
    if not (all and user["role"] == "admin"):
        rows = [r for r in rows if r.get("active")]
    rows.sort(key=_sort_key)
    return {"items": rows}


@router.post("/cert/tests")
def save_test(body: dict, user=Depends(_need_admin)):
    """한 줄 넣기·고치기 (id 가 있으면 그 줄, 없으면 시험 번호로)."""
    t = clean_test(body)
    if not t:
        _err(400, "cert_bad_test")
    t.update({"updated_by": user["id"], "updated_at": _now().isoformat()})
    tid = body.get("id")
    if tid and ID_RE.match(str(tid)):
        dup = store.select("cert_tests", {"test_no": f"eq.{t['test_no']}", "id": f"neq.{tid}", "select": "id"})
        if dup:
            _err(409, "cert_dup_no")
        rows = store.patch("cert_tests", {"id": f"eq.{tid}"}, t)
        if not rows:
            _err(404, "not_found")
        return rows[0]
    store.upsert("cert_tests", t, on_conflict="test_no")
    return store.select("cert_tests", {"test_no": f"eq.{t['test_no']}", "select": TEST_COLS})[0]


class BulkBody(BaseModel):
    rows: list[dict] = []


@router.post("/cert/tests/bulk")
def save_bulk(body: BulkBody, user=Depends(_need_admin)):
    """AI 초안에서 고른 줄을 한꺼번에 저장 (같은 시험 번호는 덮어씀, 관리자가 고친 기준 시간·켜기는 그대로)."""
    rows = [t for t in (clean_test(r) for r in body.rows[:300]) if t]
    if not rows:
        _err(400, "cert_bad_test")
    have = {r["test_no"]: r for r in store.select("cert_tests", {"select": TEST_COLS, "limit": "1000"})}
    now = _now().isoformat()
    for t in rows:
        old = have.get(t["test_no"])
        if old:
            t["std_minutes"] = t["std_minutes"] or old.get("std_minutes")
            t["active"] = bool(old.get("active"))
            t["sort"] = old.get("sort") or 0
            for k in TEST_TEXT:              # 이번 사진에서 못 읽은 칸은 전에 있던 값을 둔다
                if not t[k] and old.get(k):
                    t[k] = old[k]
        t.update({"updated_by": user["id"], "updated_at": now})
    store.upsert("cert_tests", rows, on_conflict="test_no")
    return {"ok": True, "saved": len(rows), "new": sum(1 for t in rows if t["test_no"] not in have)}


@router.delete("/cert/tests/{tid}")
def delete_test(tid: str, user=Depends(_need_admin)):
    t = _test(tid)
    if store.select("cert_exams", {"test_id": f"eq.{t['id']}", "select": "id", "limit": "1"}):
        store.patch("cert_tests", {"id": f"eq.{t['id']}"}, {"active": False})   # 잡힌 시험이 있으면 끄기만
        return {"ok": True, "deleted": False, "active": False}
    store.delete("cert_tests", {"id": f"eq.{t['id']}"})
    return {"ok": True, "deleted": True}


# ---- 시험 종류 표 사진 → AI 초안 (Claude Sonnet, 사진마다 따로 동시에) ----

EXTRACT_SYSTEM = """You read a welder qualification test list table (for example "Appendix 1. 용접사 자격시험 종류") from a photo of a screen or paper.
Each table row is one test with: No., Test No. (like SB01, SF03, PB11, PF05, AB01, AF11, BR01), Test Code (like CS-FC-2G/3G),
then Test Condition: Product Type, Joint Type, Parent Material, Process, Position, Filler Group, Diameter (A), Thickness (mm),
then Qualified Range: Joint Type, Filler Group, Position, Diameter (A), Thickness (mm).
Merged cells apply to every row they span (e.g. "Structure Plate" or "CS" written once for many rows): repeat the value in each row.
Return every row you can read in the photo, top to bottom. Copy text exactly as written (keep symbols like ≤ and spaces as in the table).
product: "plate" for Structure Plate, "pipe" for Pipe. joint: "butt" or "fillet" (test condition joint type). auto: true when the product says (Auto).
position: the test condition position exactly (like "2G+3G", "3F-DOWN", "6GR"). Use "" for "-" or empty cells.
Never invent rows or values. If the photo is not such a table, return an empty rows list."""
_ROW_KEYS = ("test_no", "code", "product", "joint", "auto", "material", "process", "position", "filler", "diameter", "thickness",
             "q_joint", "q_filler", "q_positions", "q_diameter", "q_thickness")
EXTRACT_TEMPLATE = json.dumps({"rows": [{k: (False if k == "auto" else "plate|pipe" if k == "product" else "butt|fillet" if k == "joint" else "")
                                         for k in _ROW_KEYS}]}, ensure_ascii=False)
MAX_FILES = 10
MAX_BYTES = 25 * 1024 * 1024


def _parse_rows(text):
    t = (text or "").strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", t)
    i, j = t.find("{"), t.rfind("}")
    if i < 0 or j <= i:
        return None
    try:
        out = json.loads(t[i:j + 1])
    except json.JSONDecodeError:
        return None
    return out.get("rows") if isinstance(out, dict) and isinstance(out.get("rows"), list) else None


def _extract_one(mt, data):
    import anthropic
    mt, data = rules.shrink_image(mt, data)
    b64 = base64.standard_b64encode(data).decode()
    block = ({"type": "document", "source": {"type": "base64", "media_type": mt, "data": b64}} if mt == "application/pdf"
             else {"type": "image", "source": {"type": "base64", "media_type": mt, "data": b64}})
    client = anthropic.Anthropic(timeout=240, max_retries=1)
    try:
        resp = client.beta.messages.create(
            model=rules.model_name(), betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            max_tokens=16000, output_config={"effort": "low"}, system=EXTRACT_SYSTEM,
            messages=[{"role": "user", "content": [block, {"type": "text", "text":
                       "Read every row of the table. Reply with ONLY one JSON object, no markdown, shaped like this "
                       "(values are placeholders):\n" + EXTRACT_TEMPLATE}]}])
    except anthropic.AuthenticationError as e:
        raise rules.ExtractError("ai_key_invalid", str(e)[:200])
    except anthropic.RateLimitError as e:
        raise rules.ExtractError("ai_busy", str(e)[:200])
    except (anthropic.APIStatusError, anthropic.APIConnectionError) as e:
        raise rules.ExtractError("ai_failed", str(e)[:200])
    costlog.ai(resp)
    if resp.stop_reason in ("refusal", "max_tokens"):
        raise rules.ExtractError("ai_failed", resp.stop_reason)
    rows = _parse_rows("".join(b.text for b in resp.content if b.type == "text"))
    if rows is None:
        raise rules.ExtractError("ai_failed", "bad_json")
    return rows


@router.post("/cert/tests/extract")
def extract_tests(files: list[UploadFile] = File(...), user=Depends(_need_admin)):
    """표 사진(여러 장)·PDF → 읽은 줄 목록 (저장 안 함: 관리자가 확인하고 고른 줄만 /cert/tests/bulk 로 저장)."""
    import report
    if not report.configured():
        _err(503, "ai_not_configured")
    if not files or len(files) > MAX_FILES:
        _err(400, "cert_files", max=MAX_FILES)
    got, total = [], 0
    for f in files:
        data = f.file.read()
        total += len(data)
        if total > MAX_BYTES:
            _err(413, "too_large", max_mb=MAX_BYTES // (1024 * 1024))
        mt = rules._media_type(f.filename, f.content_type, data)
        if not mt:
            _err(415, "bad_file", name=f.filename or "")
        got.append((mt, data))
    with ThreadPoolExecutor(max_workers=min(4, len(got))) as ex:
        futures = [ex.submit(_extract_one, mt, data) for mt, data in got]
    rows, failed = [], 0
    for fu in futures:
        try:
            rows += fu.result()
        except rules.ExtractError as e:
            print("[cert] 표 읽기 실패", e, flush=True)
            failed += 1
            if e.code in ("ai_key_invalid",):
                _err(502, e.code)
    out, seen = [], set()
    have = {r["test_no"]: r for r in store.select("cert_tests", {"select": "test_no,code", "limit": "1000"})}
    for r in rows:
        t = clean_test(r)
        if not t or t["test_no"] in seen:
            continue
        seen.add(t["test_no"])
        t["exists"] = t["test_no"] in have
        out.append(t)
    out.sort(key=_sort_key)
    if not out and failed:
        _err(502, "ai_failed")
    return {"rows": out, "failed_files": failed}


# ---- 권한 ----

def _can_teach(user, cid):
    return user["role"] == "admin" or (user["role"] == "teacher" and cid in manage.course_ids_of(user["id"]))


def _can_view(user, cid):
    return user["role"] in ("admin", "staff") or _can_teach(user, cid)


def _course(cid):
    if not ID_RE.match(cid or ""):
        _err(404, "not_found")
    rows = store.select("courses", {"id": f"eq.{cid}", "select": "id,name"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def _exam(eid):
    if not ID_RE.match(eid or ""):
        _err(404, "not_found")
    rows = store.select("cert_exams", {"id": f"eq.{eid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


def next_test_of(t):
    """육안 다음 시험: 맞대기 UT (박사 2026-12-06: RT 는 안 하고 UT, 당일 결과), 평판 필렛 파단, 배관 필렛 마크로."""
    if t.get("joint") == "fillet":
        return "macro" if t.get("product") == "pipe" else "bend"
    return "ut"


def test_brief(t):
    if not t:
        return None
    out = {k: t.get(k) for k in ("id", "test_no", "code", "product", "joint", "auto", "material", "process", "processes",
                                 "positions", "filler", "diameter", "thickness", "q_joint", "q_filler", "q_positions",
                                 "q_diameter", "q_thickness", "std_minutes")}
    out["next_test"] = next_test_of(t)
    return out


# ---- 준비 상태 (연습 사진의 선급 예비판정) ----

SUB_COLS = ("id,user_id,position,work_type,process,material,created_at,bead:result->bead,defects:result->defects,"
            "ends:result->defects_end_zone,pipe:result->pipe")


def _subs(uids, test, since=None, per=10):
    """응시자들의 같은 조건 연습 사진 (자세마다 최근 per 장). {(uid, 자세): [행 ...]} 최신 순."""
    if not uids or not test.get("positions"):
        return {}
    q = {"user_id": _in(uids), "status": "eq.ok", "position": _in(test["positions"]),
         "work_type": f"eq.{test.get('product') or 'plate'}", "select": SUB_COLS, "order": "created_at.desc",
         "limit": str(min(3000, len(uids) * len(test["positions"]) * per * 2))}
    if test.get("processes"):
        q["process"] = _in(test["processes"])
    if (test.get("material") or "").upper() in APP_MATERIALS:
        q["material"] = f"eq.{test['material'].upper()}"
    if since:
        q["created_at"] = f"gte.{since}"
    out = {}
    for r in store.select("submissions", q):
        lst = out.setdefault((r["user_id"], r["position"]), [])
        if len(lst) < per:
            lst.append(r)
    return out


def _judge(row, rs):
    if not row.get("bead"):
        return None
    res = {"bead": row.get("bead"), "defects": row.get("defects") or [], "defects_end_zone": row.get("ends") or [],
           "pipe": row.get("pipe")}
    return rules.judge(res, rs, row.get("position"), row.get("work_type"))


def _level(n, ok, st):
    if n < int(st.get("min_photos") or 3):
        return "few"
    pct = ok * 100 / n
    return "ready" if pct >= st["ready_pct"] else "soon" if pct >= st["soon_pct"] else "help"


def readiness_many(uids, test, st=None, rs=None):
    """{uid: {level, positions: [{position, n, pass, review, fail, level, defects: [[이름, 수] ...]}]}}.
    선급규정이 적용 안 돼 있으면 level = "no_rules"."""
    st = st or settings()
    rs = rules.active_set() if rs is None else rs
    if not rs:
        return {u: {"level": "no_rules", "positions": []} for u in uids}
    per = int(st.get("recent") or 10)
    subs = _subs(uids, test, per=per)
    out = {}
    for u in uids:
        poss = []
        for p in test.get("positions") or []:
            n = ok = rev = bad = 0
            defects = {}
            for r in subs.get((u, p), []):
                j = _judge(r, rs)
                if not j or not j.get("verdict"):
                    continue
                n += 1
                v = j["verdict"]
                ok += v == "pass"
                rev += v == "review"
                bad += v == "fail"
                for it in j.get("items") or []:
                    if it.get("ok") is not True:
                        defects[it["key"]] = defects.get(it["key"], 0) + 1
            poss.append({"position": p, "n": n, "pass": ok, "review": rev, "fail": bad, "level": _level(n, ok, st),
                         "defects": sorted(defects.items(), key=lambda x: -x[1])[:3]})
        level = min((x["level"] for x in poss), key=LEVELS.index) if poss else "few"
        out[u] = {"level": level, "positions": poss}
    return out


# ---- 모의 기량평가 ----

def _mock_subs(exam, test, uids):
    """모의 시험 시작 뒤 올린 같은 조건 사진 (자세마다 가장 최근 1장). 끝났으면 끝난 시각까지."""
    if not exam.get("mock_started_at"):
        return {}
    subs = _subs(uids, test, since=exam["mock_started_at"], per=5)
    end = _when(exam.get("mock_ended_at"))
    out = {}
    for k, rows in subs.items():
        rows = [r for r in rows if not end or _when(r["created_at"]) <= end]
        if rows:
            out[k] = rows[0]
    return out


def mock_of(exam, test, uid, sub_map, rs, mine):
    """한 교육생의 모의 결과: 자세마다 {submission_id, verdict, minutes, over, teacher}. 시작 전이면 None."""
    if not exam.get("mock_started_at"):
        return None
    start = _when(exam["mock_started_at"])
    std = exam.get("std_minutes") or test.get("std_minutes") or settings()["std_minutes"]
    out = []
    for p in test.get("positions") or []:
        r = sub_map.get((uid, p))
        j = _judge(r, rs) if r and rs else None
        minutes = round((_when(r["created_at"]) - start).total_seconds() / 60) if r else None
        out.append({"position": p, "submission_id": r["id"] if r else None, "verdict": (j or {}).get("verdict"),
                    "minutes": minutes, "over": max(0, minutes - int(std)) if minutes is not None else 0,
                    "teacher": ((mine or {}).get(p) or {}).get("teacher")})
    return out


# ---- 교사: 과정의 시험 ----

def _takers(eid):
    return store.select("cert_takers", {"exam_id": f"eq.{eid}", "select": "*"})


def _exam_brief(e, test, takers, now=None):
    now = now or _now()
    res = [t.get("result") for t in takers]
    return {"id": e["id"], "course_id": e["course_id"], "exam_at": e["exam_at"], "place": e.get("place") or "",
            "std_minutes": e.get("std_minutes") or (test or {}).get("std_minutes") or settings()["std_minutes"],
            "note": e.get("note") or "", "retry_of": e.get("retry_of"), "days_left": days_left(e["exam_at"], now),
            "mock": {"started_at": e.get("mock_started_at"), "ended_at": e.get("mock_ended_at")},
            "test": test_brief(test), "takers": len(takers), "pass": res.count("pass"), "fail": res.count("fail"),
            "absent": res.count("absent"), "done": bool(takers) and all(res)}


def _tests_by_id(ids):
    ids = sorted({i for i in ids if i})
    return {t["id"]: t for t in store.select("cert_tests", {"id": _in(ids), "select": TEST_COLS})} if ids else {}


@router.get("/cert/courses/{cid}")
def course_exams(cid: str, user=Depends(accounts.current_user)):
    """과정의 선급 시험 목록 (다가오는 것 먼저, 지난 것은 아래)."""
    _need_on()
    c = _course(cid)
    if not _can_view(user, cid):
        _err(403, "forbidden")
    try:
        exams = store.select("cert_exams", {"course_id": f"eq.{cid}", "select": "*", "order": "exam_at.asc"})
    except Exception as e:  # noqa: BLE001
        if "cert_" in str(e):
            return {"course": c, "need_sql": True, "exams": [], "can_edit": False}
        raise
    tests = _tests_by_id([e["test_id"] for e in exams])
    takers = {}
    if exams:
        for t in store.select("cert_takers", {"exam_id": _in([e["id"] for e in exams]), "select": "exam_id,user_id,result"}):
            takers.setdefault(t["exam_id"], []).append(t)
    now = _now()
    out = [_exam_brief(e, tests.get(e["test_id"]), takers.get(e["id"], []), now) for e in exams]
    up = [x for x in out if x["days_left"] >= 0 and not x["done"]]
    past = [x for x in out if x not in up]
    past.reverse()
    return {"course": c, "exams": up + past, "can_edit": _can_teach(user, cid)}


class ExamBody(BaseModel):
    test_id: str
    exam_at: str
    place: str = ""
    std_minutes: int | None = None
    note: str = ""
    takers: list[str] = []
    retry_of: str | None = None


def _clean_exam(body: ExamBody, cid):
    t = _test(body.test_id)
    try:
        at = _when(body.exam_at)
    except ValueError:
        _err(400, "cert_bad_time")
    if not at or at < _now() - timedelta(days=400) or at > _now() + timedelta(days=400):
        _err(400, "cert_bad_time")
    students = {s["id"] for s in manage._students_of(cid)[0] if s.get("status") == "active"}
    takers = [u for u in dict.fromkeys(body.takers) if u in students]
    if not takers:
        _err(400, "cert_no_takers")
    sm = body.std_minutes
    row = {"test_id": t["id"], "exam_at": at.isoformat(), "place": body.place.strip()[:80],
           "std_minutes": max(10, min(600, sm)) if sm else None, "note": body.note.strip()[:300]}
    if body.retry_of and ID_RE.match(body.retry_of):
        old = store.select("cert_exams", {"id": f"eq.{body.retry_of}", "course_id": f"eq.{cid}", "select": "id,retry_of"})
        if old:
            row["retry_of"] = old[0].get("retry_of") or old[0]["id"]
    return row, takers


@router.post("/cert/courses/{cid}/exams")
def create_exam(cid: str, body: ExamBody, user=Depends(accounts.current_user)):
    _need_on()
    _course(cid)
    if not _can_teach(user, cid):
        _err(403, "forbidden")
    row, takers = _clean_exam(body, cid)
    e = store.insert_rows("cert_exams", {**row, "course_id": cid, "created_by": user["id"]})[0]
    store.upsert("cert_takers", [{"exam_id": e["id"], "user_id": u} for u in takers], on_conflict="exam_id,user_id", ignore=True)
    return {"id": e["id"]}


@router.put("/cert/exams/{eid}")
def edit_exam(eid: str, body: ExamBody, user=Depends(accounts.current_user)):
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    row, takers = _clean_exam(body, e["course_id"])
    row.pop("retry_of", None)
    row["updated_at"] = _now().isoformat()
    store.patch("cert_exams", {"id": f"eq.{eid}"}, row)
    have = {t["user_id"]: t for t in _takers(eid)}
    gone = [u for u, t in have.items() if u not in takers and not t.get("result")]   # 결과가 있는 사람은 안 지움
    if gone:
        store.delete("cert_takers", {"exam_id": f"eq.{eid}", "user_id": _in(gone)})
    new = [u for u in takers if u not in have]
    if new:
        store.upsert("cert_takers", [{"exam_id": eid, "user_id": u} for u in new], on_conflict="exam_id,user_id", ignore=True)
    return {"ok": True}


@router.delete("/cert/exams/{eid}")
def delete_exam(eid: str, user=Depends(accounts.current_user)):
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    if any(t.get("result") for t in _takers(eid)):
        _err(409, "cert_has_results")
    store.delete("cert_exams", {"id": f"eq.{eid}"})
    return {"ok": True}


@router.get("/cert/exams/{eid}")
def exam_view(eid: str, user=Depends(accounts.current_user)):
    """시험 한 개: 응시자마다 준비 상태(자세별)·모의 결과·실제 결과."""
    _need_on()
    e = _exam(eid)
    if not _can_view(user, e["course_id"]):
        _err(403, "forbidden")
    test = _tests_by_id([e["test_id"]]).get(e["test_id"]) or {}
    takers = _takers(eid)
    uids = [t["user_id"] for t in takers]
    users = {u["id"]: u for u in store.select("users", {"id": _in(uids), "select": "id,name,avatar_path"})} if uids else {}
    import media
    av = media.avatars_of(list(users.values()))
    rs = rules.active_set()
    st = settings()
    ready = readiness_many(uids, test, st, rs)
    mocks = _mock_subs(e, test, uids)
    rows = []
    for t in takers:
        u = users.get(t["user_id"]) or {"id": t["user_id"], "name": "?"}
        rows.append({"id": u["id"], "name": u.get("name") or "", **(av.get(u["id"]) or {}),
                     "readiness": ready.get(u["id"]), "mock": mock_of(e, test, u["id"], mocks, rs, t.get("mock")),
                     "result": t.get("result"), "positions": t.get("positions") or {}, "note": t.get("note") or "",
                     "entered_at": t.get("entered_at")})
    rows.sort(key=lambda r: r["name"])
    c = _course(e["course_id"])
    counts = {lv: sum(1 for r in rows if (r["readiness"] or {}).get("level") == lv) for lv in LEVELS}
    return {**_exam_brief(e, test, takers), "course": c, "students": rows, "levels": counts, "rules_on": bool(rs),
            "can_edit": _can_teach(user, e["course_id"]),
            "settings": {k: st[k] for k in ("recent", "ready_pct", "soon_pct", "min_photos")}}


class MockBody(BaseModel):
    action: str   # start | stop | reset


@router.post("/cert/exams/{eid}/mock")
def mock_action(eid: str, body: MockBody, user=Depends(accounts.current_user)):
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    now = _now().isoformat()
    if body.action == "start":
        fields = {"mock_started_at": now, "mock_ended_at": None}
        store.patch("cert_takers", {"exam_id": f"eq.{eid}"}, {"mock": {}})
    elif body.action == "stop":
        if not e.get("mock_started_at"):
            _err(409, "cert_mock_none")
        fields = {"mock_ended_at": now}
    elif body.action == "reset":
        fields = {"mock_started_at": None, "mock_ended_at": None}
        store.patch("cert_takers", {"exam_id": f"eq.{eid}"}, {"mock": {}})
    else:
        _err(400, "bad_action")
    store.patch("cert_exams", {"id": f"eq.{eid}"}, fields)
    return {"ok": True}


class MockMark(BaseModel):
    position: str
    teacher: str | None = None   # pass | fail | None(지움)


@router.put("/cert/exams/{eid}/takers/{uid}/mock")
def mock_mark(eid: str, uid: str, body: MockMark, user=Depends(accounts.current_user)):
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    rows = store.select("cert_takers", {"exam_id": f"eq.{eid}", "user_id": f"eq.{uid}", "select": "mock"}) if ID_RE.match(uid) else []
    if not rows:
        _err(404, "not_found")
    if body.teacher not in (None, "pass", "fail"):
        _err(400, "bad_result")
    mock = dict(rows[0].get("mock") or {})
    mock[body.position[:5]] = {"teacher": body.teacher}
    store.patch("cert_takers", {"exam_id": f"eq.{eid}", "user_id": f"eq.{uid}"}, {"mock": mock})
    return {"ok": True}


class PosResult(BaseModel):
    result: str | None = None     # pass | fail
    stage: str | None = None      # 떨어진 단계
    defects: list[str] = []


class ResultBody(BaseModel):
    absent: bool = False
    positions: dict[str, PosResult] = {}
    note: str = ""


def _overall(test, positions, absent):
    if absent:
        return "absent"
    rs = [(positions.get(p) or {}).get("result") for p in test.get("positions") or positions.keys()]
    if not rs or any(r is None for r in rs):
        return "fail" if "fail" in rs else None
    return "fail" if "fail" in rs else "pass"


def _set_result(e, test, uid, body: ResultBody, user):
    poss = {}
    for p, r in body.positions.items():
        if p not in (test.get("positions") or []) and test.get("positions"):
            continue
        if r.result not in (None, "pass", "fail"):
            _err(400, "bad_result")
        poss[p] = {"result": r.result,
                   "stage": r.stage if r.result == "fail" and r.stage in STAGES else None,
                   "defects": [d for d in dict.fromkeys(r.defects) if d in DEFECTS][:8] if r.result == "fail" else []}
    result = _overall(test, poss, body.absent)
    old = store.select("cert_takers", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{uid}", "select": "result"})
    if not old:
        _err(404, "not_found")
    store.patch("cert_takers", {"exam_id": f"eq.{e['id']}", "user_id": f"eq.{uid}"},
                {"result": result, "positions": {} if body.absent else poss, "note": body.note.strip()[:300],
                 "entered_by": user["id"], "entered_at": _now().isoformat()})
    if result and result != old[0].get("result"):
        name = f"{test.get('test_no', '')} {test.get('code', '')}".strip()
        inbox.add([uid], "cert_result", e["id"], name, {"result": result})
        if result == "pass":
            try:
                _reward(uid, e)
            except Exception as ex:  # noqa: BLE001
                print("[cert] 보상 실패", str(ex)[:150], flush=True)
    return result


@router.put("/cert/exams/{eid}/takers/{uid}/result")
def put_result(eid: str, uid: str, body: ResultBody, user=Depends(accounts.current_user)):
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    if not ID_RE.match(uid):
        _err(404, "not_found")
    test = _tests_by_id([e["test_id"]]).get(e["test_id"]) or {}
    return {"ok": True, "result": _set_result(e, test, uid, body, user)}


@router.post("/cert/exams/{eid}/pass-rest")
def pass_rest(eid: str, user=Depends(accounts.current_user)):
    """결과가 아직 없는 응시자를 모두 합격으로 (떨어진 사람만 따로 넣으면 되게)."""
    e = _exam(eid)
    if not _can_teach(user, e["course_id"]):
        _err(403, "forbidden")
    test = _tests_by_id([e["test_id"]]).get(e["test_id"]) or {}
    n = 0
    for t in _takers(eid):
        if t.get("result"):
            continue
        body = ResultBody(positions={p: PosResult(result="pass") for p in (test.get("positions") or ["-"])})
        _set_result(e, test, t["user_id"], body, user)
        n += 1
    return {"ok": True, "n": n}


def _reward(uid, e):
    """'웰디의 조선소' 합격 보상 (조선소를 시작한 교육생만, 시험마다 한 번)."""
    st = settings()
    steel = int(st.get("reward_steel") or 0)
    if not st.get("reward_on") or steel <= 0:
        return None
    import game
    if not game.settings().get("enabled", True) or not game._buildings(uid):
        return None
    key = f"cert:{e['id']}"
    if any(r.get("key") == key for r in game.ledger(uid)):
        return None
    rows = [{"key": key, "steel": steel, "note": "cert"}]
    with game._lock(uid):
        game._add(uid, rows)
    return int(rows[0].get("steel") or 0)


# ---- 교육생 ----

@router.get("/cert/me")
def me(user=Depends(accounts.current_user)):
    """내 선급 시험: 다가오는 시험(D-day·조건·준비 상태·모의 결과), 지난 결과, 내 자격(합격한 시험)."""
    if not is_on():
        return {"on": False}
    if user["role"] != "student":
        return {"on": True, "exams": [], "quals": []}
    try:
        mine = store.select("cert_takers", {"user_id": f"eq.{user['id']}", "select": "*"})
    except Exception as e:  # noqa: BLE001
        if "cert_" in str(e):
            return {"on": True, "need_sql": True, "exams": [], "quals": []}
        raise
    if not mine:
        return {"on": True, "exams": [], "quals": []}
    exams = {e["id"]: e for e in store.select("cert_exams", {"id": _in([t["exam_id"] for t in mine]), "select": "*"})}
    tests = _tests_by_id([e["test_id"] for e in exams.values()])
    rs = rules.active_set()
    st = settings()
    now = _now()
    out, quals = [], []
    for t in mine:
        e = exams.get(t["exam_id"])
        if not e:
            continue
        test = tests.get(e["test_id"]) or {}
        b = _exam_brief(e, test, [t], now)
        item = {**b, "result": t.get("result"), "positions": t.get("positions") or {}, "note": t.get("note") or "",
                "readiness": None, "mock": None}
        if not t.get("result"):
            item["readiness"] = readiness_many([user["id"]], test, st, rs)[user["id"]]
            item["mock"] = mock_of(e, test, user["id"], _mock_subs(e, test, [user["id"]]), rs, t.get("mock"))
        out.append(item)
        if t.get("result") == "pass":
            quals.append({"exam_id": e["id"], "test": test_brief(test), "passed_on": e["exam_at"]})
    out.sort(key=lambda x: (bool(x["result"]), x["exam_at"] if not x["result"] else ""))
    done = sorted([x for x in out if x["result"]], key=lambda x: x["exam_at"], reverse=True)
    out = [x for x in out if not x["result"]] + done
    quals.sort(key=lambda q: q["passed_on"], reverse=True)
    return {"on": True, "exams": out, "quals": quals, "rules_on": bool(rs),
            "settings": {k: st[k] for k in ("recent", "ready_pct", "soon_pct", "min_photos")}}


# ---- 교사 반 보드 카드: 다가오는 시험 + 도움 필요 → 확인할 일 ----

@router.get("/cert/courses/{cid}/summary")
def course_summary(cid: str, user=Depends(accounts.current_user)):
    if not is_on():
        return {"on": False}
    if not ID_RE.match(cid) or not _can_view(user, cid):
        _err(403, "forbidden")
    now = _now()
    try:
        exams = store.select("cert_exams", {"course_id": f"eq.{cid}", "exam_at": f"gte.{(now - timedelta(days=1)).isoformat()}",
                                            "select": "*", "order": "exam_at.asc", "limit": "5"})
    except Exception as e:  # noqa: BLE001
        if "cert_" in str(e):
            return {"on": True, "need_sql": True}
        raise
    exams = [e for e in exams if days_left(e["exam_at"], now) >= 0]
    if not exams:
        return {"on": True, "next": None, "more": 0}
    e = exams[0]
    test = _tests_by_id([e["test_id"]]).get(e["test_id"]) or {}
    takers = _takers(e["id"])
    left = [t["user_id"] for t in takers if not t.get("result")]
    ready = readiness_many(left, test)
    counts = {lv: sum(1 for u in left if ready[u]["level"] == lv) for lv in LEVELS}
    st = settings()
    help_ids = [u for u in left if ready[u]["level"] == "help"]
    if help_ids and days_left(e["exam_at"], now) <= int(st.get("help_days") or 3):
        names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(help_ids), "select": "id,name"})}
        teachers = inbox.teachers_of(cid)
        for u in help_ids:
            inbox.add(teachers, "cert_help", f"{e['id']}:{u}", names.get(u, ""),
                      {"exam_id": e["id"], "test_no": test.get("test_no", ""), "days": days_left(e["exam_at"], now)})
    return {"on": True, "next": {**_exam_brief(e, test, takers, now), "levels": counts}, "more": len(exams) - 1}


# ---- D-7·D-3·D-1 알림 (/health 에서) ----

def maybe_remind(now=None):
    now = (now or _now()).astimezone(KST)
    if now.hour < 8:
        return
    try:
        st = settings()
        if not st.get("on") or not st.get("notify"):
            return
        day = now.date().isoformat()
        if accounts._setting("cert_remind_sent", {}).get("day") == day:
            return
    except Exception:  # noqa: BLE001
        return
    if not _remind_lock.acquire(blocking=False):
        return

    def work():
        try:
            value = {"day": day}
            if store.select("app_settings", {"key": "eq.cert_remind_sent", "select": "key"}):
                store.patch("app_settings", {"key": "eq.cert_remind_sent"}, {"value": value})
            else:
                store.insert_rows("app_settings", {"key": "cert_remind_sent", "value": value}, returning=False)
            lo = now.replace(hour=0, minute=0, second=0, microsecond=0)
            exams = store.select("cert_exams", {"exam_at": f"gte.{lo.isoformat()}",
                                                "select": "id,test_id,exam_at", "order": "exam_at.asc", "limit": "200"})
            exams = [e for e in exams if days_left(e["exam_at"]) in NOTIFY_DAYS]
            tests = _tests_by_id([e["test_id"] for e in exams])
            for e in exams:
                uids = [t["user_id"] for t in _takers(e["id"]) if not t.get("result")]
                t = tests.get(e["test_id"]) or {}
                push._send(uids, "cert", f"{t.get('test_no', '')} {t.get('code', '')} · D-{days_left(e['exam_at'])}".strip(),
                           {"id": e["id"]})
        except Exception as ex:  # noqa: BLE001
            print("[cert] 알림 실패", str(ex)[:150], flush=True)
        finally:
            _remind_lock.release()
    threading.Thread(target=work, daemon=True).start()


# ---- 엑셀·PDF (행정·관리자·교사) ----

STAGE_KO = {"visual": "육안", "ut": "UT", "bend": "파단", "macro": "마크로"}
DEFECT_KO = {"crack": "균열", "porosity": "기공", "undercut": "언더컷", "overlap": "오버랩", "slag": "슬래그",
             "fusion": "융합 불량", "penetration": "용입 부족", "other": "기타"}
RESULT_KO = {"pass": "합격", "fail": "불합격", "absent": "결시", None: "결과 전"}


def report(cid):
    c = _course(cid)
    exams = store.select("cert_exams", {"course_id": f"eq.{cid}", "select": "*", "order": "exam_at.asc"})
    tests = _tests_by_id([e["test_id"] for e in exams])
    takers = store.select("cert_takers", {"exam_id": _in([e["id"] for e in exams]), "select": "*"}) if exams else []
    uids = sorted({t["user_id"] for t in takers})
    names = {u["id"]: u["name"] for u in store.select("users", {"id": _in(uids), "select": "id,name"})} if uids else {}
    by_exam = {}
    for t in takers:
        by_exam.setdefault(t["exam_id"], []).append(t)
    summary, rows = [], []
    for e in exams:
        test = tests.get(e["test_id"]) or {}
        tk = sorted(by_exam.get(e["id"], []), key=lambda t: names.get(t["user_id"], ""))
        when = _when(e["exam_at"]).astimezone(KST).strftime("%Y-%m-%d %H:%M")
        res = [t.get("result") for t in tk]
        took = sum(1 for r in res if r in ("pass", "fail"))
        summary.append([test.get("test_no", ""), test.get("code", ""), when, e.get("place") or "", len(tk), took,
                        res.count("pass"), res.count("fail"), res.count("absent"),
                        round(res.count("pass") * 100 / took) if took else ""])
        for t in tk:
            poss = t.get("positions") or {}
            detail = []
            for p in test.get("positions") or poss.keys():
                r = poss.get(p) or {}
                txt = f"{p} {RESULT_KO.get(r.get('result'), '')}"
                if r.get("result") == "fail":
                    extra = [STAGE_KO.get(r.get("stage"), "")] + [DEFECT_KO.get(d, d) for d in r.get("defects") or []]
                    extra = [x for x in extra if x]
                    if extra:
                        txt += f"({', '.join(extra)})"
                detail.append(txt)
            rows.append([test.get("test_no", ""), when[:10], names.get(t["user_id"], ""), RESULT_KO.get(t.get("result")),
                         " / ".join(detail) if t.get("result") != "absent" else "", t.get("note") or ""])
    return {"course": c, "title": f"{c['name']} 선급 시험 결과", "summary": summary, "rows": rows}


SUM_COLS = ["시험 번호", "시험 코드", "시험 일시", "장소", "응시자", "응시", "합격", "불합격", "결시", "합격률(%)"]
ROW_COLS = ["시험 번호", "시험일", "이름", "결과", "자세별 결과(떨어진 단계·결함)", "메모"]


def report_xlsx(d):
    import exam_grade
    return exam_grade._xlsx([("시험별", [[d["title"]], []], [SUM_COLS] + d["summary"], [10, 16, 17, 12, 8, 6, 6, 8, 6, 10]),
                             ("응시자별", [[d["title"]], []], [ROW_COLS] + d["rows"], [10, 12, 14, 9, 50, 30])])


def report_pdf(d):
    import exam_grade
    table = [ROW_COLS[:5]] + [r[:5] for r in d["rows"]]
    lines = [f"{s[0]} {s[1]} · {s[2]} · 응시 {s[5]} · 합격 {s[6]} · 불합격 {s[7]} · 결시 {s[8]}" for s in d["summary"]]
    return exam_grade._pdf_table(d["title"], lines or ["잡힌 시험이 없어요"], table, [9, 11, 14, 9, 57], landscape=True, footer=d["title"])


@router.post("/cert/courses/{cid}/report-links")
def report_links(cid: str, user=Depends(accounts.current_user)):
    _need_on()
    c = _course(cid)
    if not _can_view(user, cid):
        _err(403, "forbidden")
    import exam_grade
    return exam_grade._links("cert", c["id"], user, f"{c['name']} 선급 시험 결과")
