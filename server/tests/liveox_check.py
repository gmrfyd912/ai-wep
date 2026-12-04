"""돌발 OX 시험: 고르면 바로 제출(못 바꿈)·바로 맞았는지 보기·모두 답하면 끝, 여러 문제 이어 내기와 한꺼번에 결과.
실행: python -m tests.liveox_check"""
import time

from fastapi.testclient import TestClient

import accounts
import app as server
import live
import push
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    push.send = lambda *a, **k: None
    live._bg = lambda fn, *a: fn(*a)  # 뒤에서 하던 일을 바로
    c = TestClient(server.app)
    for lid, role in (("t1", "teacher"), ("s1", "student"), ("s2", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    for u in uid.values():
        db.insert_rows("user_courses", {"user_id": u, "course_id": cid})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    T, S1, S2 = tok("t1"), tok("s1"), tok("s2")
    now = lambda h: c.get("/live/now", headers=h).json()["quiz"]

    # 한 문제: 고르면 바로 맞았는지, 다시 고르기는 안 됨
    r = c.post("/live/start", json={"course_id": cid, "text": "아크는 전기 불꽃이다.", "answer": 0, "seconds": 20}, headers=T)
    assert r.status_code == 200, r.text
    q = now(S1)
    assert q["phase"] == "open" and q["result"] is None and q["set_total"] == 1, q
    r = c.post("/live/answer", json={"quiz_id": q["id"], "answer": 1}, headers=S1)
    assert r.status_code == 200 and r.json()["quiz"]["result"]["correct"] is False, r.text
    assert r.json()["quiz"]["result"]["rate"] is None  # 반 정답률은 끝난 뒤에
    r = c.post("/live/answer", json={"quiz_id": q["id"], "answer": 0}, headers=S1)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "live_answered"
    assert now(S1)["my_answer"] == 1 and now(S2)["result"] is None
    # 모두 답하면 시간을 기다리지 않고 끝
    c.post("/live/answer", json={"quiz_id": q["id"], "answer": 0}, headers=S2)
    q = now(S2)
    assert q["phase"] == "ended" and q["result"]["correct"] is True and q["result"]["rate"] == 50, q

    # 여러 문제: 한 문제가 끝나면 다음 문제, 다 끝나면 결과를 한꺼번에
    q1 = {"question": "역극성은 용입이 얕다.", "answer": 0, "explanation": "", "page": None, "id": None, "book_id": None, "translations": {}}
    q2 = {**q1, "question": "정극성은 얇은 판에 쓴다.", "answer": 1}
    live.start_quiz(cid, {"id": uid["t1"]}, q1, 20, 0, rest=[q2])
    a = now(S1)
    assert a["phase"] == "open" and a["set_index"] == 0 and a["set_total"] == 2
    r = c.post("/live/answer", json={"quiz_id": a["id"], "answer": 0}, headers=S1).json()["quiz"]
    assert r["result"] is None and r["set_results"] is None and r["my_answer"] == 0  # 아직 결과 안 보임
    c.post("/live/answer", json={"quiz_id": a["id"], "answer": 1}, headers=S2)  # 모두 답함 → 다음 문제
    b = now(S1)
    assert b["id"] != a["id"] and b["set_index"] == 1 and b["phase"] in ("wait", "open"), b
    time.sleep(0.01)
    b = now(S1)
    assert b["phase"] == "open" and b["question"] == "정극성은 얇은 판에 쓴다."
    c.post("/live/answer", json={"quiz_id": b["id"], "answer": 1}, headers=S1)
    c.post("/live/answer", json={"quiz_id": b["id"], "answer": 1}, headers=S2)
    e = now(S1)
    assert e["phase"] == "ended" and [x["correct"] for x in e["set_results"]] == [True, True], e
    assert [x["correct"] for x in now(S2)["set_results"]] == [False, True]
    assert len([r for r in db.TABLES["live_ox"]]) == 3
    print("liveox_check OK")


if __name__ == "__main__":
    main()
