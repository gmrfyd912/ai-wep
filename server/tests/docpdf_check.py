"""결과물 PDF 시험 (박사 요청 2026-12-11, 공유·저장): 8개 언어 글자, 표·목록·사진 블록, 로그인 필요,
10분 링크 서명·만료, 다른 주소 사진은 무시, 너무 긴 글 막기. Supabase 는 메모리 가짜. 실행: python -m tests.docpdf_check"""
import time

from fastapi.testclient import TestClient

import accounts
import app as server
import docpdf
import exam_paper as ep
from tests import fake_db as db


def main():
    db.install()
    c = TestClient(server.app)
    db.insert_rows("users", {"login_id": "s1", "login_key": "s1", "name": "학생", "role": "student", "status": "active", "lang": "ko",
                             "password_hash": accounts.hash_password("test1234"), "email": "s1@example.com"})
    tok = c.post("/auth/login", json={"login_id": "s1", "password": "test1234"}).json()["token"]
    H = {"Authorization": f"Bearer {tok}"}
    body = {"title": "수업 요약 · Tóm tắt", "sub": "2026-12-11", "file": "2026-12-11 뉴딜/4기 요약", "blocks": [
        {"t": "h", "x": "핵심"}, {"t": "list", "items": ["아크 길이", "Thứ hai", "การเชื่อม", "oʻrtacha", "¿Señal?"]},
        {"t": "kv", "rows": [["폭", "8.2 mm"], ["Độ thẳng", None]]},
        {"t": "table", "head": ["#", "문제"], "rows": [[1, "O"], [2, "X"]], "w": [10, 90]},
        {"t": "img", "url": "https://evil.example.com/x.jpg"}, {"t": "img", "url": "http://x/sample/photo.jpg", "cap": "사진"},
        {"t": "p", "x": "😀 그림 문자는 빠져요 ①"}, {"t": "line"}, {"t": "small", "x": "작은 글"}]}
    assert c.post("/docs/pdf", json=body).status_code == 401, "로그인 필요"
    r = c.post("/docs/pdf", json=body, headers=H)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["name"] == "2026-12-11 뉴딜-4기 요약.pdf", j
    f = c.get(j["path"])
    assert f.status_code == 200 and f.content[:5] == b"%PDF-" and f.headers["content-type"] == "application/pdf"
    assert "filename*=UTF-8''" in f.headers["content-disposition"]
    # 글자 조각: 글꼴마다 나뉜다
    m = docpdf._markup("A ế ไ 한")
    assert 'name="NLat"' in m and 'name="NViet"' in m and 'name="NThai"' in m and 'name="Nanum"' in m, m
    assert "<b>" not in docpdf._markup("<b>x</b>")
    # 사진: 우리 저장소·예시만
    assert docpdf._image_bytes("https://evil.example.com/x.jpg") is None
    assert docpdf._image_bytes("http://x/sample/photo.jpg")
    # 서명 바꾸면 막힘, 만료
    bad = j["path"][:-3] + "abc"
    assert c.get(bad).status_code == 403
    old = "/docs/file?t=" + ep.sign({"k": "doc", "d": "nope", "exp": int(time.time()) - 5})
    assert c.get(old).status_code == 410
    gone = "/docs/file?t=" + ep.sign({"k": "doc", "d": "nope", "exp": int(time.time()) + 60})
    assert c.get(gone).status_code == 410
    # 다른 종류 링크로는 못 받음
    assert c.get("/docs/file?t=" + ep.sign({"k": "meeting", "d": "x", "exp": int(time.time()) + 60})).status_code == 403
    # 너무 긴 글
    big = {"title": "x", "blocks": [{"t": "p", "x": "가" * 5000}] * 100}
    assert c.post("/docs/pdf", json=big, headers=H).status_code == 413
    # 보관 개수 제한
    for _ in range(docpdf.MAX_KEEP + 5):
        docpdf.keep("u", b"%PDF-", "a.pdf")
    assert len(docpdf._store) <= docpdf.MAX_KEEP
    print("docpdf_check OK")


if __name__ == "__main__":
    main()
