"""점검 보안 고침 시험 (2026-12-05, 고1·고2·고3·고5·고9·고11).
실행: python -m tests.security_check"""
import os

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(60_000_000))   # app.py 와 같이 (cv2 불러오기 전에)

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import ratelimit
from tests import fake_db as db


def H(tok):
    return {"Authorization": f"Bearer {tok}"}


def main():
    db.install()
    ratelimit.reset_all()
    db.SETTINGS["signup"] = {"avatar_required": False, "staff_approval": False}   # 꺼 둬도
    c = TestClient(server.app)
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role, courses=()):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("pass1")})[0]
        for cid in courses:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid}, returning=False)
        return u["id"], H(c.post("/auth/login", json={"login_id": lid, "password": "pass1"}).json()["token"])

    s1, S1 = user("s1", "student", [c1])
    t1, T1 = user("t1", "teacher", [c1])
    st, ST = user("st", "staff")

    # 고1: 교사·행정 가입은 설정을 꺼 둬도 승인 대기 → 로그인·초기화 못 함
    r = c.post("/auth/signup", json={"login_id": "fake", "password": "pppp", "name": "가짜", "role": "teacher", "course_ids": [c1]})
    assert r.json() == {"pending": True}, r.text
    assert c.post("/auth/login", json={"login_id": "fake", "password": "pppp"}).json()["detail"]["code"] == "pending"
    r = c.post("/auth/signup", json={"login_id": "fake2", "password": "pppp", "name": "가짜", "role": "staff"})
    assert r.json() == {"pending": True}

    # 고2: 행정 관리자는 교육생 점수를 못 고침 (보기는 됨), 같은 반 교사는 됨
    day = "2026-12-01"
    db.insert_rows("daily_answers", {"user_id": s1, "day": day, "question_id": "q1", "kind": "short", "score": 2})
    assert c.put(f"/daily/student/{s1}/{day}/q1", headers=ST, json={"score": 10}).status_code == 404
    assert c.put(f"/daily/student/{s1}/{day}/q1", headers=T1, json={"score": 10}).status_code == 200
    assert c.get(f"/daily/student/{s1}", headers=ST).status_code == 200

    # 고3: 같은 아이디로 5번 틀리면 잠깐 막힘 (맞는 비밀번호도), 없는 아이디 비밀번호 찾기는 같은 대답
    for _ in range(5):
        assert c.post("/auth/login", json={"login_id": "s1", "password": "x"}).status_code == 401
    r = c.post("/auth/login", json={"login_id": "s1", "password": "pass1"})
    assert r.status_code == 429 and r.json()["detail"]["code"] == "too_many_tries" and r.json()["detail"]["wait"] > 0
    ratelimit.reset_all()
    assert c.post("/auth/login", json={"login_id": "s1", "password": "pass1"}).status_code == 200
    os.environ.update(BREVO_API_KEY="test", MAIL_FROM="noreply@example.com")
    assert c.post("/auth/forgot", json={"login_id": "nobody"}).json() == {"sent": True, "email": ""}
    for _ in range(29):
        c.post("/auth/forgot", json={"login_id": "nobody"})
    assert c.post("/auth/forgot", json={"login_id": "nobody"}).status_code == 429
    ratelimit.reset_all()
    # 짧은 새 비밀번호 거절, 초기화 비밀번호는 매번 무작위 4자리
    assert c.post("/me/password", headers=S1, json={"current": "pass1", "new": "abc"}).json()["detail"] == {"code": "password_short", "min": 4}
    pws = {c.post(f"/manage/members/{s1}/reset-password", headers=T1).json()["password"] for _ in range(6)}
    assert all(len(p) == 4 and p.isdigit() for p in pws) and len(pws) > 1

    # 고5: 자막 코드는 6자리 그대로, 없는 코드 30번 넘게 넣으면 잠깐 막힘
    for i in range(30):
        assert c.get(f"/caption/{100000 + i}").status_code == 404
    assert c.get("/caption/123456").status_code == 429
    ratelimit.reset_all()

    # 고11: 90일 넘게 안 쓴 로그인은 끝남
    _, S9 = user("s9", "student", [c1])
    old = (datetime.now(timezone.utc) - timedelta(days=91)).isoformat()
    sess = next(x for x in db.TABLES["sessions"] if x["user_id"] == db.TABLES["users"][-1]["id"])
    sess["last_seen_at"] = old
    assert c.get("/me", headers=S9).status_code == 401

    # 고9: 아주 큰 그림은 읽지 않음 (6천만 화소 제한)
    import cv2
    import numpy as np

    import media
    big = cv2.imencode(".png", np.zeros((9000, 9000), np.uint8))[1].tobytes()   # 8,100만 화소
    assert media.decode(big) is None
    r = c.post("/auth/signup", json={"login_id": "bomb", "password": "pppp", "name": "x", "role": "student",
                                     "course_ids": [c1], "avatar_b64": __import__("base64").b64encode(big).decode()})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bad_avatar", r.text
    print("보안 고침 시험 통과")


if __name__ == "__main__":
    main()
