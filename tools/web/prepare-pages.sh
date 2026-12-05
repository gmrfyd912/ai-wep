#!/usr/bin/env bash
# 아이폰용 웹 버전 + 내려받기 페이지를 GitHub Pages 용 폴더(_site)로 만든다.
#   _site/            ← download-page/ (내려받기 페이지, QR)
#   _site/app/        ← 웹 버전 (npx expo export -p web, 주소 앞부분 /ai-wep/app)
# 실행: bash tools/web/prepare-pages.sh   (GitHub Actions pages.yml 에서 부름)
set -euo pipefail
BASE=/ai-wep/app
cp app.json /tmp/app.json.orig
node -e "const f='app.json';const d=JSON.parse(require('fs').readFileSync(f,'utf8'));d.expo.experiments=d.expo.experiments||{};d.expo.experiments.baseUrl='$BASE';require('fs').writeFileSync(f,JSON.stringify(d,null,2))"
npx expo export -p web --output-dir dist-web
cp /tmp/app.json.orig app.json
rm -rf _site && mkdir -p _site/app
cp -r download-page/. _site/
cp -r dist-web/. _site/app/
cp download-page/icon.png _site/app/icon.png
cat > _site/app/manifest.webmanifest <<JSON
{"name":"AI W.E.P","short_name":"AI W.E.P","start_url":"$BASE/","scope":"$BASE/","display":"standalone",
 "background_color":"#1E2A4A","theme_color":"#1E2A4A","icons":[{"src":"$BASE/icon.png","sizes":"1024x1024","type":"image/png"}]}
JSON
# 아이폰 "홈 화면에 추가" 때 앱처럼 보이게 (주소창 없이, 아이콘·이름)
HEAD='<link rel="manifest" href="'$BASE'/manifest.webmanifest"><link rel="apple-touch-icon" href="'$BASE'/icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="AI W.E.P"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#1E2A4A">'
sed -i "s|</head>|$HEAD</head>|" _site/app/index.html
sed -i 's|<html lang="en">|<html lang="ko">|' _site/app/index.html
# GitHub Pages 는 없는 주소를 404.html 로 보내므로, 화면 주소로 바로 열어도 앱이 뜨게 같은 파일을 둔다
cp _site/app/index.html _site/404.html
# 공개 개인정보처리방침·이용약관 (스토어 등록 주소: /ai-wep/privacy/)
node tools/web/build-privacy.mjs _site/privacy
touch _site/.nojekyll
echo "pages ready: $(du -sh _site | cut -f1)"
