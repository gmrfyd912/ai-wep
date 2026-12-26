"""6-4: 시스템관리자 설정 (검사기준·합격 점수·리포트 한도·비밀번호 규칙)과 학습용 사진 받기 (ZIP)."""
import base64
import csv
import hashlib
import hmac
import io
import json
import os
import tempfile
import time
import zipfile
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

import accounts
import scoring
import originals
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
AUTH_DEFAULT = {"password_min_length": 4}
OUTLINE_MODES = ("off", "staff", "all")  # 윤곽 2차 검토: 끔 / 교사·관리자만 보임 / 모두 보임
PART_SIZE = 200  # ZIP 하나에 넣는 사진 수
LINK_SECONDS = 3600  # 다운로드 링크 유효 시간


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _save_setting(key, value):
    now = datetime.now(timezone.utc).isoformat()
    if store.select("app_settings", {"key": f"eq.{key}", "select": "key"}):
        store.patch("app_settings", {"key": f"eq.{key}"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": key, "value": value}, returning=False)


# ---- 검사·운영 설정 ----

def outline_mode():
    """윤곽 2차 검토(Claude 비전) 방식. 기본 'staff': 검토는 하되 교사·관리자에게만 보인다."""
    m = scoring.criteria().get("outline_review", "staff")
    return m if m in OUTLINE_MODES else "staff"


def exam_translate_on():
    """앱 시험 문제 번역 보기 (AI 비용이 들어 관리자가 켜기/끄기, 기본 끔)."""
    return bool(scoring.criteria().get("exam_translate", False))


def exam_ai_mark_on():
    """이론 시험 서술형 AI 예비 채점 (비용이 들어 관리자가 켜기/끄기, 기본 끔 — 박사 요청 2026-11-30)."""
    return bool(scoring.criteria().get("exam_ai_mark", False))


def final_ai_on():
    """과정 종합 평가표 AI 최종 의견 (비용 → 관리자가 켜야 함, 기본 끔)."""
    return bool(scoring.criteria().get("final_ai", False))


def _view():
    c = scoring.criteria()
    a = accounts._setting("auth", AUTH_DEFAULT)
    d = c["defects"]["deduct"]
    return {
        "pass_score": int(c.get("pass_score", 80)),
        "width": {k: c["width"][k] for k in ("points", "full_mm", "zero_mm")},
        "straight": {k: c["straight"][k] for k in ("points", "full_mm", "zero_mm")},
        "defects": {"points": c["defects"]["points"],
                    "porosity": d.get("porosity", 10), "undercut": d.get("undercut", 10),
                    "overlap": d.get("overlap", 10), "spatter": d.get("spatter", 0),
                    "other": c["defects"].get("deduct_default", 10)},
        "height": {k: c["height"][k] for k in ("enabled", "points", "block_mm", "limit_a", "limit_b", "limit_max")},
        "fillet": {k: c["fillet"][k] for k in Fillet.model_fields},
        "overlap_check": {k: c["overlap_check"].get(k, v.default) for k, v in OverlapCheck.model_fields.items()},
        "crack_fail": "crack" in [x.lower() for x in c.get("fail_types") or []],
        "fail_score_cap": int(c.get("fail_score_cap", 59)),
        "report_daily_limit": int(c.get("report_daily_limit", 5)),
        "tutor_daily_limit": int(c.get("tutor_daily_limit", 50)),
        "outline_review": outline_mode(),
        "exam_ai_mark": exam_ai_mark_on(),
        "final_ai": final_ai_on(),
        "exam_translate": exam_translate_on(),
        "password_min_length": max(4, int(a.get("password_min_length") or 0)),
        "updated_at": c.get("_updated_at"),
        "updated_by": c.get("_updated_by"),
    }


class Rule(BaseModel):
    points: float
    full_mm: float
    zero_mm: float


class Defects(BaseModel):
    points: float
    porosity: float
    undercut: float
    overlap: float
    spatter: float
    other: float


class Height(BaseModel):
    enabled: bool = False
    points: float = 25
    block_mm: float = 5.8
    limit_a: float = 1.0
    limit_b: float = 0.15
    limit_max: float = 7.0


class Fillet(BaseModel):
    """평판 필렛 기준 (모두 예시, 박사 2026-12-16). 선급규정 세트에 필릿 식이 있으면 부등각장·볼록·과다는 그 식을 쓴다."""
    plate_mm: float = 12.0
    target_throat_mm: float = 5.0
    short_mm: float = 4.5
    over_mm: float = 7.0
    unequal_mm: float = 2.0
    concave_mm: float = 1.5


class OverlapCheck(BaseModel):
    """오버랩 레이저 확인 (박사 2026-12-20). 숫자는 예시."""
    enabled: bool = True
    toe_deg: float = 75.0
    step_mm: float = 0.5
    drop_unconfirmed: bool = True


class SettingsBody(BaseModel):
    pass_score: int
    width: Rule
    straight: Rule
    defects: Defects
    height: Height | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    fillet: Fillet | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    overlap_check: OverlapCheck | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    crack_fail: bool = True
    fail_score_cap: int = 59
    report_daily_limit: int
    tutor_daily_limit: int | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    outline_review: str | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    exam_ai_mark: bool | None = None  # 예전 앱은 보내지 않음 → 그대로 둔다
    final_ai: bool | None = None
    exam_translate: bool | None = None
    password_min_length: int
    reset_password: str = ""   # 예전 앱 호환 (이제 안 씀: 초기화 비밀번호는 매번 무작위 4자리)


@router.get("/admin/settings")
def get_settings(user=Depends(need_admin)):
    return _view()


@router.put("/admin/settings")
def put_settings(body: SettingsBody, user=Depends(need_admin)):
    h = body.height
    if h is None:  # 예전 앱: 지금 높이 설정 그대로
        h = Height(**{k: scoring.criteria()["height"][k] for k in Height.model_fields})
    total = body.width.points + body.straight.points + body.defects.points + (h.points if h.enabled else 0)
    if abs(total - 100) > 0.01:
        _err(400, "points_sum", total=round(total, 1))
    for r in (body.width, body.straight):
        if r.points < 0 or r.full_mm < 0 or r.zero_mm <= r.full_mm:
            _err(400, "bad_range")
    d = body.defects
    if d.points < 0 or any(v < 0 or v > 100 for v in (d.porosity, d.undercut, d.overlap, d.spatter, d.other)):
        _err(400, "bad_value")
    if (h.points < 0 or not 1 <= h.block_mm <= 20 or not 0 <= h.limit_a <= 10
            or not 0 <= h.limit_b <= 1 or not 0.5 <= h.limit_max <= 20):
        _err(400, "bad_value")
    f = body.fillet
    if f is not None and (not 1 <= f.plate_mm <= 100 or not 0.5 <= f.target_throat_mm <= 30
                          or not 0 <= f.short_mm <= f.target_throat_mm or not f.target_throat_mm <= f.over_mm <= 40
                          or not 0 <= f.unequal_mm <= 20 or not 0 <= f.concave_mm <= 20):
        _err(400, "bad_value")
    oc = body.overlap_check
    if oc is not None and (not 30 <= oc.toe_deg <= 90 or not 0.1 <= oc.step_mm <= 5):
        _err(400, "bad_value")
    if not 0 <= body.pass_score <= 100 or not 0 <= body.fail_score_cap <= 100:
        _err(400, "bad_value")
    if not 0 <= body.report_daily_limit <= 100:
        _err(400, "bad_value")
    if body.tutor_daily_limit is not None and not 0 <= body.tutor_daily_limit <= 500:
        _err(400, "bad_value")
    if not 4 <= body.password_min_length <= 32:
        _err(400, "bad_value")
    if body.outline_review is not None and body.outline_review not in OUTLINE_MODES:
        _err(400, "bad_value")

    try:
        cur = store.get_setting("criteria")
    except Exception:  # noqa: BLE001
        cur = None
    cur = dict(cur) if isinstance(cur, dict) else {}
    fail_types = [x for x in (cur.get("fail_types") or ["crack"]) if x.lower() != "crack"]
    if body.crack_fail:
        fail_types = ["crack"] + fail_types
    deduct = dict((cur.get("defects") or {}).get("deduct") or {})
    deduct.update(porosity=d.porosity, undercut=d.undercut, overlap=d.overlap, spatter=d.spatter)
    cur.update({
        "pass_score": body.pass_score,
        "width": body.width.model_dump(),
        "straight": body.straight.model_dump(),
        "defects": {"points": d.points, "deduct": deduct, "deduct_default": d.other},
        "height": {**(cur.get("height") if isinstance(cur.get("height"), dict) else {}), **h.model_dump()},
        **({"fillet": {**(cur.get("fillet") if isinstance(cur.get("fillet"), dict) else {}), **f.model_dump()}}
           if f is not None else {}),
        **({"overlap_check": oc.model_dump()} if oc is not None else {}),
        "fail_types": fail_types,
        "fail_score_cap": body.fail_score_cap,
        "report_daily_limit": body.report_daily_limit,
        "tutor_daily_limit": body.tutor_daily_limit if body.tutor_daily_limit is not None else int(cur.get("tutor_daily_limit", 50)),
        "outline_review": body.outline_review if body.outline_review is not None else cur.get("outline_review", "staff"),
        "exam_ai_mark": body.exam_ai_mark if body.exam_ai_mark is not None else bool(cur.get("exam_ai_mark", False)),
        "final_ai": body.final_ai if body.final_ai is not None else bool(cur.get("final_ai", False)),
        "exam_translate": body.exam_translate if body.exam_translate is not None else bool(cur.get("exam_translate", False)),
        "_updated_at": datetime.now(timezone.utc).isoformat(),
        "_updated_by": user["name"],
    })
    cur.pop("report_unlimited_devices", None)
    _save_setting("criteria", cur)
    auth = accounts._setting("auth", AUTH_DEFAULT)
    auth.update(password_min_length=body.password_min_length)
    auth.pop("reset_password", None)
    _save_setting("auth", auth)
    scoring.clear_cache()  # 지난 분석 점수도 새 기준으로 다시 계산된다 (점수는 볼 때마다 계산)
    return _view()


# ---- 학습용 사진 받기 ----

class ExportQuery(BaseModel):
    range: str = "all"  # all | period | new
    date_from: str | None = None  # YYYY-MM-DD (한국 날짜)
    date_to: str | None = None
    process: str = ""
    position: str = ""
    work_type: str = ""
    course: str = "all"
    outline_check: bool = False  # 윤곽 확인 필요(AI 검토)로 표시된 사진만 → 재학습 때 먼저 라벨링


def _day_start(day):
    try:
        d = datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=KST)
    except (TypeError, ValueError):
        _err(400, "bad_date")
    return d


def _last_export():
    return accounts._setting("training_export", {"last_at": None}).get("last_at")


def _rows(q: ExportQuery, select="id,created_at"):
    """받을 사진 목록 (오래된 것부터). 분석 성공·갤러리에서 내리지 않은 것만."""
    params = {"status": "eq.ok", "hidden": "is.false", "user_id": "not.is.null", "photo_path": "not.is.null",
              "select": select, "order": "created_at.asc,id.asc", "limit": "50000"}
    if q.range == "period":
        start, end = _day_start(q.date_from), _day_start(q.date_to) + timedelta(days=1)
        if end <= start:
            _err(400, "bad_date")
        params["and"] = f"(created_at.gte.{start.isoformat()},created_at.lt.{end.isoformat()})"
    elif q.range == "new":
        last = _last_export()
        if last:
            params["created_at"] = f"gt.{last}"
    elif q.range != "all":
        _err(400, "bad_range")
    if q.process:
        params["process"] = f"eq.{q.process}"
    if q.position:
        params["position"] = f"eq.{q.position}"
    if q.work_type in ("plate", "pipe"):
        params["work_type"] = f"eq.{q.work_type}"
    if q.outline_check:
        params["result->outline_review->>status"] = "eq.check"
    if q.course != "all":
        members = [r["user_id"] for r in store.select("user_courses", {"course_id": f"eq.{q.course}", "select": "user_id"})]
        if not members:
            return []
        params["user_id"] = f"in.({','.join(members)})"
    if "user_id" not in params["select"].split(","):
        params["select"] += ",user_id"
    rows = store.select("submissions", params)
    import privacy  # AI 학습에 동의한 사람 사진만 (step43 전이면 예전처럼 모두)
    ok = privacy.training_user_ids()
    return rows if ok is None else [r for r in rows if r.get("user_id") in ok]


@router.post("/admin/training-export")
def export_summary(q: ExportQuery, user=Depends(need_admin)):
    """조건에 맞는 사진 수와 나눠 받을 ZIP 목록 (각 링크는 1시간 동안 열림)."""
    rows = _rows(q, "id,created_at,labeled:result->detections->boxes")
    labeled = sum(1 for r in rows if r.get("labeled") is not None)
    exp = int(time.time()) + LINK_SECONDS
    parts = []
    for i in range(0, len(rows), PART_SIZE):
        chunk = rows[i:i + PART_SIZE]
        token = _sign({"q": q.model_dump(), "ids": [r["id"] for r in chunk], "start": i + 1, "exp": exp,
                       "by": user["id"]})
        parts.append({"index": len(parts) + 1, "first": i + 1, "last": i + len(chunk),
                      "date_from": chunk[0]["created_at"], "date_to": chunk[-1]["created_at"],
                      "path": f"/admin/training-export/download?t={token}"})
    return {"total": len(rows), "labeled": labeled, "parts": parts, "expires_at": exp,
            "last_export_at": _last_export()}


def _secret():
    key = os.environ.get("SUPABASE_SECRET_KEY") or "local-test"
    return hashlib.sha256(("training-export:" + key).encode()).digest()


def _sign(payload):
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    sig = hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()[:32]
    return f"{raw}.{sig}"


def _unsign(token):
    try:
        raw, sig = token.rsplit(".", 1)
        good = hmac.new(_secret(), raw.encode(), hashlib.sha256).hexdigest()[:32]
        if not hmac.compare_digest(sig, good):
            raise ValueError
        payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    except Exception:  # noqa: BLE001
        _err(403, "bad_link")
    if payload.get("exp", 0) < time.time():
        _err(410, "link_expired")
    return payload


def _courses_by_user(user_ids):
    if not user_ids:
        return {}
    rows = store.select("user_courses", {"user_id": f"in.({','.join(user_ids)})", "select": "user_id,courses(name)"})
    out = {}
    for r in rows:
        if r.get("courses"):
            out.setdefault(r["user_id"], []).append(r["courses"]["name"])
    return out


def _label_points(b):
    """기록에 남은 AI 윤곽 [x0, y0, x1, y1, ...]. 없거나 모자라면 None (상자만 있는 예전 기록)."""
    pts = b.get("points")
    return pts if isinstance(pts, list) and len(pts) >= 6 else None


def distinct_labels(boxes):
    """AI가 같은 것을 두 번 찾은 라벨은 하나만 남긴다 (겹친 라벨로 학습하면 '한 자리에 둘'이라고 잘못 가르친다). 순서는 그대로.
    - 이름이 같은 것끼리만 견준다. 비드 위의 결함처럼 이름이 다르면 겹쳐도 둘 다 남긴다.
    - 겹쳤는지는 앱이 비드 개수를 셀 때와 같은 방법(engine.analyze._distinct_beads). 남기는 것은 넓은 쪽 = 앱이 재는 비드.
    - 결함은 큰 결함 안의 작은 결함이 따로 있을 수 있어, 크기까지 비슷하고(절반 이상) 거의 다(80%) 겹칠 때만 같은 것으로 본다."""
    import cv2
    import numpy as np
    from engine import analyze
    from engine.config import Config
    cfg = Config()

    def area(p):
        return cv2.contourArea(analyze._pred_points(p).astype(np.float32))

    preds = []
    for i, b in enumerate(boxes):
        pts = _label_points(b)
        preds.append({"i": i, "class": b["class"], "box": (b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"]),
                      "polygon": np.asarray(pts, float).reshape(-1, 2) if pts else None})
    keep = set()
    for name in {p["class"] for p in preds}:
        same = [p for p in preds if p["class"] == name]
        if len(same) > 1 and not analyze._is_bead(name, cfg) and "marker" not in name.lower():
            kept = []
            for p in sorted(same, key=area, reverse=True):
                if not any(area(p) >= 0.5 * area(k)
                           and len(analyze._distinct_beads([k, p], min_inside=0.8)) == 1 for k in kept):
                    kept.append(p)
            same = kept
        else:
            same = analyze._distinct_beads(same)
        keep |= {p["i"] for p in same}
    return [b for i, b in enumerate(boxes) if i in keep]


def _photo_size(data):
    """사진 파일의 실제 (너비, 높이). 머리 부분만 읽는다. 못 읽으면 None."""
    from PIL import Image
    try:
        with Image.open(io.BytesIO(data)) as im:
            return im.size
    except Exception:  # noqa: BLE001
        return None


def fit_labels(boxes, analyzed, actual):
    """라벨 자리를 분석한 크기 → 넣는 사진 파일 크기로 옮긴다. 평판 필렛은 4000px로 받아 3000px로 줄여 분석하므로 둘이 다르다.
    크기가 같으면 그대로. 가로세로 비율까지 다르면 (눕거나 잘린 사진) 자리를 알 수 없어 None = 라벨 없이 넣는다."""
    if not actual or not all(analyzed) or tuple(analyzed) == tuple(actual):
        return boxes
    kx, ky = actual[0] / analyzed[0], actual[1] / analyzed[1]
    if abs(kx / ky - 1) > 0.01:
        return None
    out = []
    for b in boxes:
        b = {**b, "x": round(b["x"] * kx, 1), "y": round(b["y"] * ky, 1), "w": round(b["w"] * kx, 1), "h": round(b["h"] * ky, 1)}
        pts = _label_points(b)
        if pts:
            b["points"] = [round(v * (ky if i % 2 else kx), 1) for i, v in enumerate(pts)]
        out.append(b)
    return out


def build_zip(ids, start, path):
    """사진(번호 파일명) + COCO 라벨 + 목록표를 path 에 ZIP 으로 쓴다. 넣은 행들을 돌려준다."""
    sel = ("id,user_id,created_at,work_type,pipe_od_mm,process,position,material,photo_path,original_path,"
           "boxes:result->detections->boxes,img_w:result->image->width,img_h:result->image->height")
    got = {r["id"]: r for r in store.select("submissions", {"id": f"in.({','.join(ids)})", "select": sel})}
    rows = [got[i] for i in ids if i in got]
    courses = _courses_by_user(list({r["user_id"] for r in rows}))

    images, anns, cats = [], [], {}
    table = io.StringIO()
    w = csv.writer(table)
    w.writerow(["number", "file", "labeled", "date_kst", "work_type", "pipe_od_mm", "process", "position", "material", "course"])
    with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
        # 원본으로 (구글 드라이브·대기 폴더·예전 기록). Supabase 사진 자리는 화면용으로 줄인 것이라 쓰지 않는다
        for n, (r, data) in enumerate(originals.iter_originals(rows), start=start):
            if data is None:   # 원본을 못 찾은 사진: 빼고 목록표에만 남긴다
                w.writerow([n, "(no original)", "no", "", r.get("work_type") or "plate", "", "", "", "", ""])
                continue
            boxes, size = r.get("boxes"), (r.get("img_w"), r.get("img_h"))
            if isinstance(boxes, list):
                actual = _photo_size(data)
                boxes = fit_labels(distinct_labels(boxes), size, actual)
                size = actual or size
            labeled = isinstance(boxes, list)
            name = f"{n:06d}.jpg"
            folder = "labeled" if labeled else "unlabeled"
            z.writestr(f"{folder}/{name}", data)
            day = datetime.fromisoformat(r["created_at"].replace("Z", "+00:00")).astimezone(KST).strftime("%Y-%m-%d %H:%M")
            w.writerow([n, f"{folder}/{name}", "yes" if labeled else "no", day, r.get("work_type") or "plate",
                        r.get("pipe_od_mm") or "", r.get("process") or "",
                        r.get("position") or "", r.get("material") or "", ", ".join(courses.get(r["user_id"], []))])
            if not labeled:
                continue
            img_id = len(images) + 1
            images.append({"id": img_id, "file_name": name, "width": size[0], "height": size[1]})
            for b in boxes:
                cid = cats.setdefault(b["class"], len(cats) + 1)
                pts = _label_points(b)
                anns.append({"id": len(anns) + 1, "image_id": img_id, "category_id": cid,
                             "bbox": [b["x"], b["y"], b["w"], b["h"]], "area": round(b["w"] * b["h"], 1),
                             "iscrowd": 0, "segmentation": [pts] if pts else []})
        coco = {"info": {"description": "AI W.E.P training photos", "date_created": datetime.now(KST).isoformat()},
                "images": images, "annotations": anns,
                "categories": [{"id": i, "name": c, "supercategory": "weld"} for c, i in cats.items()]}
        z.writestr("labeled/_annotations.coco.json", json.dumps(coco, ensure_ascii=False))
        z.writestr("list.csv", "﻿" + table.getvalue())
        z.writestr("README.txt", README)
    return rows


README = """AI W.E.P 학습용 사진

labeled/   AI가 찾은 위치 라벨이 있는 사진 + _annotations.coco.json (COCO 형식)
           2026-12-08 이후 분석한 사진은 AI 윤곽(비드·결함 테두리)도 들어 있어 고치기만 하면 됩니다.
           그 전 사진은 상자(네모)만 있습니다.
           -> Roboflow 프로젝트 Upload 에 labeled 폴더를 통째로 끌어다 놓으면 라벨과 함께 올라갑니다.
           AI가 같은 것을 두 번 찾은 라벨은 하나만 넣었고, 라벨 자리는 모두 들어 있는 사진 크기에 맞췄습니다.
           라벨은 AI가 찾은 결과라 틀린 곳이 있을 수 있으니 Roboflow 에서 확인·수정한 뒤 학습하세요.
unlabeled/ 라벨 기록이 없는 예전 사진 (사진만)
list.csv   번호별 날짜·용접법·자세·재질·반 (이름은 넣지 않음)
           사진은 모두 원본(분석한 크기 그대로)입니다. 원본을 못 찾은 사진은 "(no original)"로 표시하고 뺍니다.
"""


@router.get("/admin/training-export/download")
def export_download(t: str):
    """브라우저에서 여는 다운로드 링크 (로그인 대신 1시간짜리 서명). 겹친 라벨은 하나만, 라벨 자리는 사진 크기에 맞춰 넣는다."""
    p = _unsign(t)
    ids = [i for i in p.get("ids") or [] if isinstance(i, str)]
    if not ids:
        _err(404, "not_found")
    fd, path = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    rows = build_zip(ids, int(p.get("start") or 1), path)
    # 지난번 받은 이후: 받은 사진 중 가장 최근 시각까지 받은 것으로 기록
    if rows:
        newest = max(r["created_at"] for r in rows)
        last = _last_export()
        if not last or newest > last:
            _save_setting("training_export", {"last_at": newest})
    first, last_n = int(p.get("start") or 1), int(p.get("start") or 1) + len(ids) - 1
    name = f"aiwep-training-{datetime.now(KST).strftime('%Y%m%d')}-{first:06d}-{last_n:06d}.zip"
    return FileResponse(path, media_type="application/zip", filename=name,
                        background=BackgroundTask(lambda: os.path.exists(path) and os.remove(path)))
