"""틀린 시도 횟수 제한 (서버 메모리, uvicorn 1개라 충분). 점검 고3·고5·고11 (박사 승인 2026-12-05).

- 로그인: 같은 아이디로 5번 틀리면 10분 쉼, 같은 인터넷 주소(IP)에서 100번 틀리면(교실 와이파이는 여러 명이 같은 IP) 10분 쉼.
- 비밀번호 찾기·재설정·아이디 찾기: 같은 IP에서 10분에 30번까지.
- 교실 자막 코드: 같은 IP에서 없는 코드 30번이면 10분 쉼 (6자리 코드는 그대로).
- 시험 입장 코드: 같은 교육생이 5번 틀리면 10분 쉼.
서버가 다시 켜지면 세던 숫자는 지워져요."""
import threading
import time

from fastapi import HTTPException, Request

_lock = threading.Lock()
_hits: dict[str, list[float]] = {}
_MAX_KEYS = 50000


def client_ip(request: Request | None) -> str:
    if request is None:
        return "-"
    fwd = request.headers.get("x-forwarded-for", "")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "-"


def _recent(key, window, now):
    lst = [t for t in _hits.get(key, ()) if now - t < window]
    if lst:
        _hits[key] = lst
    else:
        _hits.pop(key, None)
    return lst


def blocked(key: str, limit: int, window: int = 600) -> int:
    """막혀 있으면 남은 초, 아니면 0."""
    now = time.time()
    with _lock:
        lst = _recent(key, window, now)
        if len(lst) >= limit:
            return max(1, int(window - (now - lst[0])))
    return 0


def add(key: str, window: int = 600):
    now = time.time()
    with _lock:
        if len(_hits) > _MAX_KEYS:   # 너무 많이 쌓이면 오래된 것부터 정리
            for k in list(_hits)[: _MAX_KEYS // 2]:
                _recent(k, window, now)
        _hits.setdefault(key, []).append(now)


def clear(key: str):
    with _lock:
        _hits.pop(key, None)


def check(key: str, limit: int, window: int = 600):
    """막혀 있으면 429 too_many_tries {wait: 초}."""
    wait = blocked(key, limit, window)
    if wait:
        raise HTTPException(429, {"code": "too_many_tries", "wait": wait})


def reset_all():
    """시험용."""
    with _lock:
        _hits.clear()
