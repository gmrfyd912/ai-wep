"""교실 자막 웹 페이지를 서버 주소에서도 연다 (/web/caption/, /web/caption/pc/).

회사 PC는 github.io 가 막혀 있지만 이 서버 주소는 열린다 (박사님 확인 2026-12-14).
페이지 원본은 download-page/ 이고, tools/web/sync-server-web.sh 로 server/web/ 에 복사한다.
정해 둔 파일만 내준다 (다른 경로는 404). 파일이 작아서 메모리 부담이 거의 없다.
/caption/{code} 는 자막 글 API 라서 웹 페이지는 /web/ 아래에 둔다.
"""
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

router = APIRouter()
ROOT = Path(__file__).resolve().parent / "web"
TYPES = {".html": "text/html; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml"}
FILES = {
    "icon.png": "icon.png",
    "qr.svg": "qr.svg",
    "caption/": "caption/index.html",
    "caption/index.html": "caption/index.html",
    "caption/pc/": "caption/pc/index.html",
    "caption/pc/index.html": "caption/pc/index.html",
    "caption/pc/control.html": "caption/pc/control.html",
    "caption/pc/overlay.html": "caption/pc/overlay.html",
}
# 페이지 글은 고치면 바로 보이게 (투명 자막 프로그램도 이 주소에서 화면을 불러온다), 그림은 하루
NO_CACHE = {"Cache-Control": "no-cache"}
DAY = {"Cache-Control": "public, max-age=86400"}


@router.get("/web/caption")
def caption_slash():
    return RedirectResponse("/web/caption/", status_code=301)


@router.get("/web/caption/pc")
def caption_pc_slash():
    return RedirectResponse("/web/caption/pc/", status_code=301)


@router.get("/web/{path:path}")
def web_file(path: str):
    name = FILES.get(path)
    f = ROOT / name if name else None
    if not f or not f.is_file():
        raise HTTPException(404, "not found")
    return FileResponse(f, media_type=TYPES[f.suffix], headers=NO_CACHE if f.suffix == ".html" else DAY)
