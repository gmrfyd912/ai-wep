"""홈 맨 위 "확인할 일" 시험: 요약 보내기·보충 설명·채점 대기·문제 신고·교사 채점·가입 신청·웰디 답 신고가 맞는 사람에게 쌓이는지,
같은 일은 한 줄만, 확인하면 없어지는지, 남의 것은 못 지우는지, 표가 없어도 원래 일은 되는지. 지난 수업 목록의 요약·보고 표시도 본다.
실행: python -m tests.inbox_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import inbox
import lesson_quiz
import lessons
import live
import push
import report
import store
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False, "student_approval": True, "staff_approval": True}
    push.send = lambda *a, **k: None
    live._bg = lambda fn, *a: fn(*a)
    lesson_quiz._bg = lambda fn, *a: fn(*a)
    report.configured = lambda: True
    real_add = inbox.add
    inbox.add = lambda *a, **k: real_add(*a, **{**k, "wait": True})
    grade = {"fail": True}

    def fake_ask(model, system, text, *a, **k):
        if system.startswith("You help a welding teacher"):
            return {"topics": [{"title": "언더컷", "tip": "", "items": ["m1"]}]}
        if system.startswith("You are Weldy, a study helper"):
            return {"body": "보충 설명 글"}
        if "score" in system:
            if grade["fail"]:
                raise RuntimeError("ai_busy")
            return {"score": 8, "feedback": "좋아요"}
        return {}

    daily._ask = fake_ask
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("t2", "teacher"), ("s1", "student"), ("s2", "student"), ("s3", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 2})[0]["id"]
    for u, cid in (("t1", c1), ("s1", c1), ("s2", c1), ("t2", c2), ("s3", c2)):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": cid, "course_role": "homeroom" if u[0] == "t" else None})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2, S1, S2, S3 = tok("admin"), tok("t1"), tok("t2"), tok("s1"), tok("s2"), tok("s3")
    box = lambda h: c.get("/inbox", headers=h).json()
    kinds = lambda h: sorted(i["kind"] for i in box(h)["items"])
    assert box(S1) == {"count": 0, "items": []}

    now = lessons._now()
    L = db.insert_rows("lessons", {"course_id": c1, "teacher_id": uid["t1"], "status": "ended", "seconds": 600, "line_count": 3,
                                   "started_at": now.isoformat(), "ended_at": now.isoformat()})[0]["id"]
    L0 = db.insert_rows("lessons", {"course_id": c1, "teacher_id": uid["t1"], "status": "ended", "seconds": 60, "line_count": 1,
                                    "started_at": now.isoformat(), "ended_at": now.isoformat()})[0]["id"]
    sid = db.insert_rows("lesson_summaries", {"lesson_id": L, "course_id": c1, "teacher_id": uid["t1"], "lesson_at": now.isoformat(), "title": "아크와 극성",
                                              "content": {"points": ["a"], "qa": [], "terms": []}, "translations": {}, "status": "draft"})[0]["id"]
    q = db.insert_rows("lesson_quiz_questions", {"summary_id": sid, "course_id": c1, "seq": 0, "kind": "short", "question": "쓰세요", "choices": ["핵심"],
                                                 "answer": None, "model_answer": "답", "explanation": "", "from_mark": False, "report_count": 0,
                                                 "translations": {}})[0]["id"]

    # 지난 수업 목록 표시: 요약 만듦(안 보냄) → 보냄, 보고 만듦
    rows = {r["id"]: r for r in c.get("/lessons", headers=T1).json()["lessons"]}
    assert rows[L]["summary"] == "draft" and rows[L]["report"] is False and rows[L0]["summary"] is None, rows

    # 1) 요약 보내기 → 그 반 교육생에게만 (복습 문제 수와 함께). 두 번 보내도 한 줄
    assert c.post(f"/lesson-summaries/{sid}/send", headers=T1).status_code == 200
    b = box(S1)
    assert b["count"] == 1 and b["items"][0]["kind"] == "lesson_summary" and b["items"][0]["ref_id"] == sid, b
    assert b["items"][0]["name"] == "아크와 극성" and b["items"][0]["data"] == {"quiz": 1}
    assert kinds(S2) == ["lesson_summary"] and kinds(S3) == [] and kinds(T1) == [] and kinds(A) == []
    c.post(f"/lesson-summaries/{sid}/send", headers=T1)
    assert box(S1)["count"] == 1
    assert {r["id"]: r for r in c.get("/lessons", headers=T1).json()["lessons"]}[L]["summary"] == "sent"

    # 확인하면 없어진다. 남의 것은 못 지운다
    item = box(S1)["items"][0]["id"]
    c.post(f"/inbox/{item}/seen", headers=S2)
    assert box(S1)["count"] == 1
    assert c.post(f"/inbox/{item}/seen", headers=S1).json() == {"ok": True}
    assert box(S1)["count"] == 0 and box(S2)["count"] == 1

    # 2) 채점 대기(AI 가 채점 못 함) → 그 반 교사. 여러 답이 와도 요약 하나에 한 줄
    for h in (S1, S2):
        r = c.post(f"/lesson-quiz/{q}/answer", json={"answer": "제 답입니다", "lang": "ko"}, headers=h)
        assert r.status_code == 200 and r.json()["question"]["mine"]["graded_by"] == "pending", r.text
    b = box(T1)
    assert b["count"] == 1 and b["items"][0]["kind"] == "quiz_pending" and b["items"][0]["ref_id"] == sid, b
    assert kinds(T2) == [] and kinds(A) == []

    # 3) 문제 신고 → 그 반 교사
    assert c.post(f"/lesson-quiz/{q}/report", headers=S1).status_code == 200
    assert kinds(T1) == ["quiz_pending", "quiz_report"]

    # 4) 교사가 채점 → 그 교육생에게만
    assert c.put(f"/lesson-quiz/{q}/score/{uid['s1']}", json={"score": 7}, headers=T1).status_code == 200
    assert kinds(S1) == ["quiz_scored"] and kinds(S2) == ["lesson_summary"]

    # 확인한 일이 다시 생기면 다시 보인다 (한 줄 그대로)
    for i in box(T1)["items"]:
        c.post(f"/inbox/{i['id']}/seen", headers=T1)
    assert box(T1)["count"] == 0
    assert c.post(f"/lesson-quiz/{q}/report", headers=S2).status_code == 200
    assert kinds(T1) == ["quiz_report"] and len([r for r in db.TABLES["inbox_items"] if r["user_id"] == uid["t1"]]) == 2

    # 5) 보충 설명 보내기 → 그 반 교육생, 지난 수업 목록에 보고 표시
    db.insert_rows("lesson_marks", {"lesson_id": L, "user_id": uid["s1"], "at_s": 5, "pos": 50, "ko": "언더컷이 생겨요"})
    r = c.post(f"/lessons/{L}/report", headers=T1).json()
    nid = c.post(f"/lessons/{L}/report/topics/{r['topics'][0]['index']}/note", headers=T1).json()["note"]["id"]
    assert c.post(f"/lesson-notes/{nid}/send", headers=T1).status_code == 200
    assert "lesson_note" in kinds(S1) and "lesson_note" in kinds(S2) and kinds(S3) == []
    assert [i["ref_id"] for i in box(S1)["items"] if i["kind"] == "lesson_note"] == [nid]
    rows = {r["id"]: r for r in c.get("/lessons", headers=T1).json()["lessons"]}
    assert rows[L]["report"] is True and rows[L0]["report"] is False

    # 6) 가입 신청(승인 필요) → 관리자와 그 반 교사
    r = c.post("/auth/signup", json={"login_id": "newbie1", "password": "pass1234!", "name": "새 교육생", "role": "student", "course_ids": [c2],
                                     "email": "", "device_id": "d"})
    assert r.status_code == 200 and r.json() == {"pending": True}, r.text
    assert [(i["kind"], i["name"], i["data"]) for i in box(A)["items"]] == [("signup", "새 교육생", {"role": "student"})]
    assert kinds(T2) == ["signup"] and "signup" not in kinds(T1)

    # 7) 웰디 답 신고 → 관리자
    mid = db.insert_rows("tutor_messages", {"user_id": uid["s1"], "question": "q", "answer": "a", "kind": "explain", "reported": False})[0]["id"]
    assert c.post("/tutor/report", json={"message_id": mid, "note": "이상해요"}, headers=S1).status_code == 200
    assert kinds(A) == ["signup", "tutor_report"] and box(A)["items"][0]["kind"] == "tutor_report"   # 새 것부터

    # 8) 돌발 OX 가 끝나면 반 교육생 모두에게 결과 (답한 사람·놓친 사람)
    c.post("/inbox/seen-all", headers=S1), c.post("/inbox/seen-all", headers=S2)
    r = c.post("/live/start", json={"course_id": c1, "text": "아크는 전기 불꽃이다.", "answer": 0, "seconds": 20}, headers=T1)
    assert r.status_code == 200, r.text
    import time
    lv = {}
    for _ in range(40):
        lv = (c.get("/live/now", headers=S1).json() or {}).get("quiz") or {}
        if lv.get("phase") == "open":
            break
        time.sleep(0.2)
    qid = lv["id"]
    c.post("/live/answer", json={"quiz_id": qid, "answer": 0}, headers=S1)
    c.post(f"/live/end/{qid}", headers=T1)
    it = [i for i in box(S1)["items"] if i["kind"] == "ox_result"]
    assert len(it) == 1 and it[0]["ref_id"] == qid, box(S1)
    d = it[0]["data"]
    assert (d["n"], d["answered"], d["correct"], d["mine"]) == (1, 1, 1, [0]) and d["qs"][0]["question"] == "아크는 전기 불꽃이다.", d
    d2 = [i for i in box(S2)["items"] if i["kind"] == "ox_result"][0]["data"]
    assert (d2["answered"], d2["mine"]) == (0, [None]) and "ox_result" not in kinds(S3) and "ox_result" not in kinds(T1)

    # 9) 교육생이 실습 사진을 올리면 그 반 교사에게
    c.post("/inbox/seen-all", headers=T1)
    server._inbox_photo({"id": uid["s1"], "name": "s1"}, "11111111-1111-4111-8111-111111111111")
    for _ in range(20):
        if box(T1)["count"]:
            break
        time.sleep(0.1)
    assert [(i["kind"], i["ref_id"], i["name"]) for i in box(T1)["items"]] == [("practice_photo", "11111111-1111-4111-8111-111111111111", "s1")]
    assert "practice_photo" not in kinds(T2)

    # 10) 골라서 확인: 내 것만 없어진다
    server._inbox_photo({"id": uid["s1"], "name": "s1"}, "22222222-2222-4222-8222-222222222222")
    for _ in range(20):
        if box(T1)["count"] == 2:
            break
        time.sleep(0.1)
    ids = [i["id"] for i in box(T1)["items"]]
    other = box(T2)["items"][0]["id"]
    assert c.post("/inbox/seen", json={"ids": [ids[0], other, "bad id"]}, headers=T1).json()["ok"] is True
    assert [i["id"] for i in box(T1)["items"]] == [ids[1]] and box(T2)["count"] == 1

    # 모두 확인
    assert c.post("/inbox/seen-all", headers=A).json() == {"ok": True}
    assert box(A)["count"] == 0 and box(T2)["count"] == 1

    # 표가 아직 없어도(쌓기가 실패해도) 원래 하던 일은 된다
    real_upsert = store.upsert

    def broken(table, *a, **k):
        if table == "inbox_items":
            raise RuntimeError("relation does not exist")
        return real_upsert(table, *a, **k)
    store.upsert = broken
    assert c.post(f"/lesson-quiz/{q}/report", headers=S1).status_code == 200
    assert c.put(f"/lesson-quiz/{q}/score/{uid['s2']}", json={"score": 3}, headers=T1).status_code == 200
    store.upsert = real_upsert
    real_select = store.select

    def no_table(table, *a, **k):
        if table == "inbox_items":
            raise RuntimeError("relation does not exist")
        return real_select(table, *a, **k)
    store.select = no_table
    assert c.get("/inbox", headers=S1).json() == {"count": 0, "items": []}
    store.select = real_select
    print("inbox_check OK")


if __name__ == "__main__":
    main()
