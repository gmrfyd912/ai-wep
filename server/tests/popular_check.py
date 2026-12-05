"""웰디에게 많이 한 질문 시험: 같은 질문 묶기(띄어쓰기·말끝), 2명 이상만, 이름 안 나옴, 분야 탭, 언어, 뺄 것.
실행: python -m tests.popular_check"""
import json
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import popular
from tests import fake_db as db


def main():
    db.install()
    c = TestClient(server.app)
    for lid in ("s1", "s2", "s3"):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": "홍길동" + lid, "role": "student", "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    H = {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": "s1", "password": "p"}).json()["token"]}
    now = datetime.now(timezone.utc)
    old = (now - timedelta(days=40)).isoformat()

    def msg(uid, q, kind="explain", lang="ko", at=None, reported=False):
        db.insert_rows("tutor_messages", {"user_id": uid, "question": q, "kind": kind, "lang": lang, "reported": reported,
                                          "created_at": at or now.isoformat()})

    for u in ("u1", "u2", "u3"):
        msg(u, "언더컷이 뭐야?")
    msg("u1", "언더컷이 뭐예요")          # 말끝만 다름 → 같은 질문
    msg("u1", "TIG 용접이 뭐야?")
    msg("u2", "TIG 용접이 뭐야")
    msg("u1", "아크 길이란?")             # 한 사람만 → 안 보임
    msg("u1", "아크 길이란?")
    msg("u1", "갤러리 어디서 봐?", "app")
    msg("u3", "갤러리 어디서 봐", "app")
    msg("u1", "비드 폭 점수는 어떻게 매겨?")
    msg("u3", "비드 폭 점수는 어떻게 매겨?")
    msg("u2", "보호 가스가 뭐야?")
    msg("u3", "보호 가스가 뭐야?")
    msg("u2", "오늘 날씨 어때?", "offtopic")
    msg("u3", "오늘 날씨 어때?", "offtopic")
    msg("u1", "5쪽 열어줘", "open")
    msg("u2", "5쪽 열어줘", "open")
    msg("u1", "오래된 질문이야", at=old)
    msg("u2", "오래된 질문이야", at=old)
    msg("u1", "신고된 질문이야", reported=True)
    msg("u2", "신고된 질문이야", reported=True)
    msg("u1", "What is undercut?", lang="en")
    msg("u2", "What is undercut?", lang="en")

    r = c.get("/tutor/popular?lang=ko", headers=H).json()
    tabs = r["tabs"]
    allq = [x["q"] for x in tabs["all"]]
    assert allq[0].startswith("언더컷") and tabs["all"][0]["n"] == 4, tabs["all"]
    assert len(allq) == 5, allq
    assert not any("아크" in q or "날씨" in q or "쪽" in q or "오래된" in q or "신고" in q for q in allq), allq
    assert [x["q"] for x in tabs["app"]] == ["갤러리 어디서 봐?"] or tabs["app"][0]["q"].startswith("갤러리"), tabs["app"]
    assert [x["q"] for x in tabs["practice"]] == ["비드 폭 점수는 어떻게 매겨?"], tabs["practice"]
    assert tabs["theory"][0]["q"].startswith("언더컷") and len(tabs["theory"]) == 3, tabs["theory"]
    body = json.dumps(r, ensure_ascii=False)
    assert "홍길동" not in body and "u1" not in body and "user" not in body, body
    popular._cache.clear()
    en = c.get("/tutor/popular?lang=en", headers=H).json()["tabs"]["all"]
    assert [x["q"] for x in en] == ["What is undercut?"], en
    popular._cache.clear()
    vi = c.get("/tutor/popular?lang=vi", headers=H).json()["tabs"]["all"]
    assert vi and vi[0]["q"].startswith("언더컷"), vi  # 내 언어 질문이 없으면 한국어
    assert c.get("/tutor/popular").status_code == 401
    print("popular_check OK", json.dumps({k: len(v) for k, v in r["tabs"].items()}))


if __name__ == "__main__":
    main()
