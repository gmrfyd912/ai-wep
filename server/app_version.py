"""설치용 앱 버전 관리 (설치용 앱 1단계, 박사 승인 2026-11-29).

- 앱은 켤 때와 다시 열 때 GET /app/version 을 불러 "설치본 번호(build)"를 비교한다.
  · 내 설치본 < 최소 설치본(min_build)  → "새 앱을 설치해 주세요" 화면(닫을 수 없음)
  · 내 설치본 < 최신 설치본(latest_build) → 닫을 수 있는 안내
- 화면·기능 수정은 EAS Update(앱 안 자동 업데이트)로 들어가므로 여기 번호는 앱을 새로 깔아야 할 때만 올린다.
- 앱은 모든 요청에 X-App-Build 헤더를 붙인다. 최소 설치본보다 낮은 앱이 부르면 426 app_too_old 로 막아서,
  바뀐 서버를 옛 앱이 부르다 고장 나는 것을 막는다 (웹 버전은 헤더가 없어서 막지 않는다).
"""
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel

import accounts
import store

router = APIRouter()

PAGE_URL = "https://gmrfyd912.github.io/ai-wep/"
DEFAULT = {
    "latest_build": 0,   # 0 = 아직 설치본 없음 (안내 안 띄움)
    "min_build": 0,      # 0 = 막지 않음
    "android_url": "https://github.com/gmrfyd912/ai-wep/releases/latest/download/ai-wep.apk",
    "ios_url": PAGE_URL + "app/",  # 아이폰은 웹 버전만 (박사 결정 2026-11-29): 홈 화면에 추가해서 씀
    "page_url": PAGE_URL,
    "notice": "",        # 새 설치본 안내 한 줄 (비우면 기본 문구)
}
_cache = {"at": 0.0, "value": None}
CACHE_SECONDS = 30
OPEN_PATHS = ("/app/version", "/health")


def _err(status, code):
    raise HTTPException(status, {"code": code})


def current():
    """설정값 (30초 캐시: 모든 요청에서 min_build 를 확인하므로)."""
    now = time.time()
    if _cache["value"] is not None and now - _cache["at"] < CACHE_SECONDS:
        return _cache["value"]
    v = accounts._setting("app_version", DEFAULT)
    _cache.update(at=now, value=v)
    return v


@router.get("/app/version")
def app_version():
    """로그인 없이 부를 수 있음 (로그인 화면에서도 확인)."""
    v = current()
    return {k: v.get(k, DEFAULT[k]) for k in DEFAULT}


class VersionBody(BaseModel):
    latest_build: int
    min_build: int
    android_url: str = ""
    ios_url: str = ""
    page_url: str = ""
    notice: str = ""


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _clean_url(u):
    u = (u or "").strip()
    if u and not u.startswith("https://"):
        _err(400, "bad_url")
    return u[:500]


@router.get("/manage/app-version")
def get_app_version(user=Depends(_need_admin)):
    return app_version()


@router.put("/manage/app-version")
def put_app_version(body: VersionBody, user=Depends(_need_admin)):
    latest = max(0, int(body.latest_build))
    least = max(0, int(body.min_build))
    if least > latest:
        _err(400, "min_over_latest")
    value = {
        "latest_build": latest,
        "min_build": least,
        "android_url": _clean_url(body.android_url) or DEFAULT["android_url"],
        "ios_url": _clean_url(body.ios_url),
        "page_url": _clean_url(body.page_url) or PAGE_URL,
        "notice": (body.notice or "").strip()[:200],
    }
    now = datetime.now(timezone.utc).isoformat()
    if store.select("app_settings", {"key": "eq.app_version", "select": "key"}):
        store.patch("app_settings", {"key": "eq.app_version"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "app_version", "value": value}, returning=False)
    _cache.update(at=0.0, value=None)
    return value


def too_old(build_header):
    """X-App-Build 헤더가 최소 설치본보다 낮으면 True. 헤더가 없거나(웹) 숫자가 아니면 막지 않는다."""
    try:
        build = int(build_header)
    except (TypeError, ValueError):
        return False
    try:
        least = int(current().get("min_build") or 0)
    except Exception:  # noqa: BLE001  설정을 못 읽으면 막지 않는다
        return False
    return least > 0 and build < least


async def guard(request: Request, call_next):
    """app.py 에서 미들웨어로 등록. 너무 오래된 설치본의 요청을 426 으로 돌려보낸다."""
    path = request.url.path
    build = request.headers.get("x-app-build")
    if build and request.method != "OPTIONS" and not path.startswith(OPEN_PATHS) \
            and await run_in_threadpool(too_old, build):
        return JSONResponse({"detail": {"code": "app_too_old"}}, status_code=426)
    return await call_next(request)
