"""메뉴 정리 2단계 (1222-menu4): 관리자가 꺼 둔 기능을 한 번에 알려 준다.

앱은 이 값으로 교사·교육생·행정 메뉴에서 꺼진 기능 줄을 숨기고,
관리자에게는 흐리게 '꺼짐'으로 보여 준다. 읽기만 하고 아무것도 바꾸지 않는다.
"""
from fastapi import APIRouter, Depends

import accounts
import attendance
import cert
import lessons
import meetings
import notice
import portfolio
import safety

router = APIRouter()


def _on(mod, default: bool) -> bool:
    try:
        return bool((mod.settings() or {}).get("on", default))
    except Exception:  # 설정을 못 읽으면 켜진 것으로 본다 (메뉴를 잘못 숨기지 않게)
        return True


def flags() -> dict:
    return {
        "lesson": _on(lessons, True),
        "meeting": _on(meetings, True),
        "attendance": _on(attendance, True),
        "safety": _on(safety, False),
        "notice": _on(notice, False),
        "cert": _on(cert, True),
        "portfolio": _on(portfolio, True),
    }


@router.get("/menu/flags")
def menu_flags(user=Depends(accounts.current_user)):
    return {"on": flags()}
