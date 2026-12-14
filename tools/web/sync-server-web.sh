#!/usr/bin/env bash
# 교실 자막 웹 페이지를 서버(server/web/)에도 복사한다.
# 회사 PC는 github.io 가 막혀 있어서, 같은 페이지를 서버 주소(ai-wep-server.onrender.com/web/caption/)로도 연다.
# download-page/ 의 자막 페이지를 고치면 이 스크립트를 한 번 돌려서 같이 올린다.
# (서버 시험 python -m tests.web_check 가 두 곳이 같은지 확인한다)
# 실행: bash tools/web/sync-server-web.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
rm -rf server/web
mkdir -p server/web/caption/pc
cp download-page/icon.png download-page/qr.svg server/web/
cp download-page/caption/index.html server/web/caption/
cp download-page/caption/pc/index.html download-page/caption/pc/control.html download-page/caption/pc/overlay.html server/web/caption/pc/
echo "server/web 복사 끝"
