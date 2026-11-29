"""관리자 첫 화면 현황 숫자 (디자인 8단계).

GET /admin/overview → 가입 승인 대기 · 오늘 분석 수 · 오늘 웰디 질문 수 · 신고된 문제 수
숫자 하나가 실패해도(표가 아직 없는 등) 나머지는 보여 준다 (그 칸은 None).
"""
from datetime import datetime, timezone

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


@router.get("/admin/overview")
def overview(user=Depends(need_admin)):
    since = _today_start_utc()
    return {
        "pending": _count("users", {"status": "eq.pending"}),
        "analyses_today": _count("submissions", {"created_at": f"gte.{since}"}),
        "tutor_today": _count("tutor_messages", {"created_at": f"gte.{since}"}),
        "reported": _count("quiz_questions", {"status": "eq.active", "report_count": "gt.0"}),
    }
