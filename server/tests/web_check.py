"""교실 자막 웹 페이지(/web/caption/) 시험: 열리는지, 정해진 파일만 주는지, download-page 와 같은지.
실행: python -m tests.web_check"""
from pathlib import Path

from fastapi.testclient import TestClient

import app as server
from tests import fake_db as db

REPO = Path(__file__).resolve().parents[2]


def main():
    db.install()
    c = TestClient(server.app)
    for url, kind in (("/web/caption/", "text/html"), ("/web/caption/pc/", "text/html"), ("/web/caption/pc/overlay.html", "text/html"),
                      ("/web/caption/pc/control.html", "text/html"), ("/web/icon.png", "image/png"), ("/web/qr.svg", "image/svg+xml")):
        r = c.get(url)
        assert r.status_code == 200 and r.headers["content-type"].startswith(kind), (url, r.status_code)
        assert "github.io" not in r.text if kind == "text/html" else True, url
    r = c.get("/web/caption", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "/web/caption/", r.headers
    r = c.get("/web/caption/pc", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "/web/caption/pc/"
    for bad in ("/web/", "/web/../app.py", "/web/caption/../../app.py", "/web/web.py", "/web/caption/x.html"):
        assert c.get(bad).status_code == 404, bad
    # 자막 글 API 는 그대로
    assert c.get("/caption/000000").status_code in (404, 200)
    # download-page 원본과 같은지 (다르면 bash tools/web/sync-server-web.sh)
    pairs = {"icon.png": "icon.png", "qr.svg": "qr.svg", "caption/index.html": "caption/index.html",
             "caption/pc/index.html": "caption/pc/index.html", "caption/pc/control.html": "caption/pc/control.html",
             "caption/pc/overlay.html": "caption/pc/overlay.html"}
    for a, b in pairs.items():
        assert (REPO / "server" / "web" / a).read_bytes() == (REPO / "download-page" / b).read_bytes(), \
            f"server/web/{a} 가 download-page 와 다름 → bash tools/web/sync-server-web.sh"
    print("web_check OK")


if __name__ == "__main__":
    main()
