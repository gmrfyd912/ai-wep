"""관리자 첫 화면 현황 숫자 (디자인 8단계).

GET /admin/overview → 가입 승인 대기 · 오늘 분석 수 · 오늘 웰디 질문 수 · 신고된 문제 수 + 자료 백업 상태
숫자 하나가 실패해도(표가 아직 없는 등) 나머지는 보여 준다 (그 칸은 None).
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends

import daily
import store
from admin_settings import need_admin

router = APIRouter()
LIMIT = "5000"


def _today_start_utc():
    start = datetime.now(timezone.utc).astimezone(daily.KST).replace(hour=0, minute=0, second=0, microsecond=0)
    return start.astimezone(timezone.utc).isoformat()


def _count(table, params):
    try:
        return len(store.select(table, {**params, "select": "id", "limit": LIMIT}))
    except Exception as e:  # noqa: BLE001
        print("[admin_home] 세기 실패", table, str(e)[:120], flush=True)
        return None


STALE_HOURS = 36   # 마지막 성공 백업이 이보다 오래되면 "백업이 멈췄어요" (매일 03:00 + 여유)


def _last(kind, ok=None):
    params = {"kind": f"eq.{kind}", "select": "created_at,ok,tables,rows,new_photos,drive_free,message",
              "order": "created_at.desc", "limit": "1"}
    if ok is not None:
        params["ok"] = f"is.{str(ok).lower()}"
    rows = store.select("backup_log", params)
    return rows[0] if rows else None


def backup_status():
    """자료 정기 백업(구글 드라이브) 상태. 표가 아직 없으면 None.
    state: ok(정상) / failed(마지막 백업 실패) / stale(36시간 넘게 성공 없음) / none(아직 한 번도 안 함)"""
    try:
        last, good, check = _last("backup"), _last("backup", True), _last("verify")
    except Exception as e:  # noqa: BLE001
        print("[admin_home] 백업 상태 실패", str(e)[:120], flush=True)
        return None
    if not last:
        state = "none"
    elif not last.get("ok"):
        state = "failed"
    elif datetime.fromisoformat(good["created_at"]) < datetime.now(timezone.utc) - timedelta(hours=STALE_HOURS):
        state = "stale"
    else:
        state = "ok"
    return {
        "state": state,
        "last_ok_at": good and good["created_at"],
        "rows": good and good.get("rows"),
        "new_photos": good and good.get("new_photos"),
        "drive_free": good and good.get("drive_free"),
        "note": (good and good.get("message")) or "",   # 성공했지만 빠진 표가 있으면 그 이름
        "failed_at": last["created_at"] if state == "failed" else None,
        "verify_at": check and check["created_at"],
        "verify_ok": check and bool(check.get("ok")),
        "originals": _originals(),
    }


def _originals():
    """사진 원본 구글 드라이브 보관 (2026-12-09): 마지막 옮기기·세어 보기 결과 한 줄. 아직 없으면 None."""
    try:
        r = _last("originals")
    except Exception:  # noqa: BLE001
        return None
    return r and {"at": r["created_at"], "ok": bool(r.get("ok")), "message": r.get("message") or ""}


@router.get("/admin/overview")
def overview(user=Depends(need_admin)):
    since = _today_start_utc()
    return {
        "pending": _count("users", {"status": "eq.pending"}),
        "analyses_today": _count("submissions", {"created_at": f"gte.{since}"}),
        "tutor_today": _count("tutor_messages", {"created_at": f"gte.{since}"}),
        "reported": _count("quiz_questions", {"status": "eq.active", "report_count": "gt.0"}),
        "backup": backup_status(),
    }
