"""돌발 OX 시험: 고르면 바로 제출(못 바꿈)·바로 맞았는지 보기·모두 답하면 끝, 여러 문제는 교육생마다 기다리지 않고 넘어가고 마지막 뒤 바로 결과.
실행: python -m tests.liveox_check"""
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

    # 여러 문제: 답을 고르면 다른 사람을 기다리지 않고 바로 자기 다음 문제, 마지막 문제를 풀면 바로 자기 결과
    q1 = {"question": "역극성은 용입이 얕다.", "answer": 0, "explanation": "", "page": None, "id": None, "book_id": None, "translations": {}}
    q2 = {**q1, "question": "정극성은 얇은 판에 쓴다.", "answer": 1}
    q3 = {**q1, "question": "아르곤은 불활성 가스이다.", "answer": 0}
    live.start_quiz(cid, {"id": uid["t1"]}, q1, 20, 0, rest=[q2, q3])
    a = now(S1)
    assert a["phase"] == "open" and a["set_index"] == 0 and a["set_total"] == 3 and a["seconds"] == 60, a
    ans = lambda h, v, i=None: c.post("/live/answer", json={"quiz_id": a["id"], "answer": v, **({"index": i} if i is not None else {})}, headers=h)
    r = ans(S1, 0, 0).json()["quiz"]
    assert r["set_index"] == 1 and r["question"] == q2["question"] and r["my_answer"] is None and r["set_results"] is None, r
    assert ans(S1, 0, 0).status_code == 409  # 같은 문제를 두 번 누른 것은 다음 문제 답으로 치지 않는다
    b = now(S1)
    assert b["id"] == a["id"] and b["phase"] == "open" and b["set_index"] == 1 and b["my_answer"] is None, b
    assert now(S2)["set_index"] == 0 and now(S2)["question"] == q1["question"]  # s2 는 아직 첫 문제
    ans(S1, 1, 1)
    r = ans(S1, 1, 2).json()["quiz"]  # 마지막 문제 → 바로 자기 결과 (s2 는 아직 푸는 중)
    assert r["phase"] == "open" and [x["correct"] for x in r["set_results"]] == [True, True, False], r
    assert r["set_results"][0]["rate"] is None  # 반 정답률은 모두 끝난 뒤에
    assert ans(S1, 0).status_code == 409 and [x["my_answer"] for x in now(S1)["set_results"]] == [0, 1, 1]
    st = c.get(f"/live/status/{a['id']}", headers=T).json()["quiz"]
    assert st["answered"] == 1 and st["waiting"] == ["s2"] and st["phase"] == "open", st
    ans(S2, 1)  # 번호를 안 보내는 예전 앱도 자기 차례 문제에 들어간다
    ans(S2, 1)
    assert now(S2)["set_index"] == 2 and now(S2)["set_results"] is None
    ans(S2, 0)  # 모두 끝까지 풀었으니 시간을 기다리지 않고 끝
    e = now(S2)
    assert e["phase"] == "ended" and [x["correct"] for x in e["set_results"]] == [False, True, True], e
    assert [x["rate"] for x in e["set_results"]] == [50, 100, 50], e
    assert len(db.TABLES["live_ox"]) == 4 and all(r.get("ended_at") for r in db.TABLES["live_ox"])
    assert len(db.TABLES["live_ox_answers"]) == 8

    # 시간이 끝나면: 못 푼 문제는 안 푼 것으로 결과에 나온다
    live.start_quiz(cid, {"id": uid["t1"]}, q1, 20, 0, rest=[q2])
    a = now(S1)
    ans(S1, 0, 0)
    c.post(f"/live/end/{a['id']}", headers=T)
    e = now(S1)
    assert e["phase"] == "ended" and [x["correct"] for x in e["set_results"]] == [True, None], e
    assert [x["correct"] for x in now(S2)["set_results"]] == [None, None]
    print("liveox_check OK")


if __name__ == "__main__":
    main()
