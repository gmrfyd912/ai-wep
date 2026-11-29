"""평가 E4 시험: 앱으로 시험 보기 — 시작(코드)·입장·형 배정·정답 숨김·자동 저장·나가기 기록·제출·채점·시간 끝 자동 제출·감독·연장·끝내기.
실행: python -m tests.exam_app_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3, s4 = (user(f"s{i}", "student", cid) for i in range(1, 5))
    user("x1", "student", other)
    user("t1", "teacher", cid)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, S4, X1, T1 = (tok(x) for x in ("s1", "s2", "s3", "s4", "x1", "t1"))
    item = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 10, "sort": 0})[0]["id"]
    eid = db.insert_rows("exams", {"course_id": cid, "item_id": item, "title": "용접이론", "units": [], "status": "review",
                                   "counts": {"ox": 1, "mc": 1, "word": 1, "short": 1}, "points": {"ox": 10, "mc": 20, "word": 30, "short": 40},
                                   "minutes": 50, "pass_score": 60, "forms": {}, "app_status": "closed"})[0]["id"]
    Q = [dict(kind="ox", question="OX 하나", answer=0),
         dict(kind="mc", question="객관식", choices=["가", "나", "다", "라"], answer=2),
         dict(kind="word", question="단답", model_answer="언더컷", accept=["undercut"]),
         dict(kind="short", question="서술", model_answer="모범", rubric=[{"point": "핵심", "score": 40}])]
    ids = [db.insert_rows("exam_questions", {"exam_id": eid, "sort": i, "choices": [], "accept": [], "rubric": [], "model_answer": "",
                                             "explanation": "해설 비밀", "page": 1, "checked": True, "flags": [], "difficulty": "normal",
                                             "source": "ai", **q})[0]["id"] for i, q in enumerate(Q, 1)]
    # 확정 전에는 시작 안 됨
    assert c.post(f"/exams/{eid}/app/start", json={}, headers=T1).json()["detail"]["code"] == "ex_not_locked"
    assert c.post(f"/exams/{eid}/lock", headers=T1).status_code == 200
    assert c.get("/exams/me", headers=S1).json()["exams"] == []
    assert c.post(f"/exams/{eid}/app/start", json={}, headers=S1).status_code == 403
    r = c.post(f"/exams/{eid}/app/start", json={}, headers=T1)
    assert r.status_code == 200, r.text
    code = r.json()["code"]
    assert len(code) == 4 and code.isdigit()
    assert c.post(f"/exams/{eid}/app/start", json={}, headers=T1).json()["detail"]["code"] == "ex_app_open"
    # 홈 카드: 내 반 교육생만
    mine = c.get("/exams/me", headers=S1).json()["exams"]
    assert len(mine) == 1 and mine[0]["state"] == "none" and mine[0]["minutes"] == 50
    assert c.get("/exams/me", headers=X1).json()["exams"] == []
    assert c.get("/exams/me", headers=T1).json()["exams"] == []
    # 입장: 코드 틀림·다른 반·교사 막힘
    assert c.get(f"/exams/{eid}/app/me", headers=S1).json()["detail"]["code"] == "ex_not_entered"
    bad = "0000" if code != "0000" else "1111"
    assert c.post(f"/exams/{eid}/app/enter", json={"code": bad}, headers=S1).json()["detail"]["code"] == "ex_bad_code"
    assert c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=X1).status_code == 403
    assert c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=T1).status_code == 403
    p1 = c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=S1).json()
    p2 = c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=S2).json()
    assert p1["exam"]["form"] == "A" and p2["exam"]["form"] == "B"           # 명단 순서로 번갈아
    txt = str(p1)
    assert "해설 비밀" not in txt and "모범" not in txt and "언더컷" not in txt and "answer\"" not in txt
    assert all("answer" not in q and "rubric" not in q for q in p1["questions"])
    assert p1["exam"]["open"] and p1["exam"]["ends_at"]
    # 다시 들어오면 코드 없이도 이어서 (같은 형)
    assert c.post(f"/exams/{eid}/app/enter", json={"code": ""}, headers=S2).json()["exam"]["form"] == "B"
    # s1 A형: 자동 저장 (여러 번 나눠서)
    assert c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[0]: 0, ids[1]: 2}}, headers=S1).status_code == 200
    assert c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[2]: "언더 컷", ids[3]: "핵심을 씀", "zzz": 1}}, headers=S1).status_code == 200
    assert c.get(f"/exams/{eid}/app/me", headers=S1).json()["answers"] == {ids[0]: 0, ids[1]: 2, ids[2]: "언더 컷", ids[3]: "핵심을 씀"}
    # s2 B형: 화면 번호로 고르면 원래 번호로 저장, 다시 읽으면 화면 번호
    mcb = next(q for q in p2["questions"] if q["id"] == ids[1])
    shown = mcb["choices"].index("다")
    c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[1]: shown, ids[0]: 1}}, headers=S2)
    row2 = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s2)
    assert row2["answers"][ids[1]] == 2 and c.get(f"/exams/{eid}/app/me", headers=S2).json()["answers"][ids[1]] == shown
    # 답 지우기
    c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[0]: None}}, headers=S2)
    assert ids[0] not in next(x for x in db.TABLES["exam_results"] if x["user_id"] == s2)["answers"]
    # 나가기 기록
    c.post(f"/exams/{eid}/app/event", json={"kind": "leave"}, headers=S2)
    c.post(f"/exams/{eid}/app/event", json={"kind": "back"}, headers=S2)
    c.post(f"/exams/{eid}/app/event", json={"kind": "leave"}, headers=S2)
    assert c.post(f"/exams/{eid}/app/event", json={"kind": "x"}, headers=S2).status_code == 400
    # 감독 화면
    m = c.get(f"/exams/{eid}/app/monitor", headers=T1).json()
    assert m["exam"]["app_code"] == code and m["exam"]["app_status"] == "open" and m["exam"]["total"] == 4
    st = {s["id"]: s for s in m["students"]}
    assert st[s1]["state"] == "doing" and st[s1]["answered"] == 4 and st[s2]["leaves"] == 2 and st[s3]["state"] == "none"
    assert c.get(f"/exams/{eid}/app/monitor", headers=S1).status_code == 403
    # 응시 중에는 교사가 점수 못 고침, 결과 있으면 확정 취소 못 함
    assert c.put(f"/exams/{eid}/results/{s1}", json={"form": "A"}, headers=T1).json()["detail"]["code"] == "ex_app_doing"
    assert c.post(f"/exams/{eid}/unlock", headers=T1).json()["detail"]["code"] == "ex_has_results"
    # s3 는 종이 결과가 있으면 앱 입장 못 함
    c.put(f"/exams/{eid}/results/{s3}", json={"form": "A", "absent": True}, headers=T1)
    assert c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=S3).json()["detail"]["code"] == "ex_has_paper"
    # 제출: OX10 + MC20 + 단답30 + 서술 0(교사 채점 전) = 60/100
    r = c.post(f"/exams/{eid}/app/submit", json={"answers": {}}, headers=S1)
    assert r.status_code == 200, r.text
    row1 = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s1)
    assert row1["submitted_at"] and row1["raw_score"] == 60 and row1["score"] == 60.0 and row1["answers"][ids[3]] == "핵심을 씀", row1
    sc = {x["user_id"]: x for x in db.TABLES["assessment_scores"]}
    assert sc[s1]["score"] == 60.0 and sc[s1]["source"] == "exam"
    assert c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[0]: 1}}, headers=S1).json()["detail"]["code"] == "ex_submitted"
    assert c.post(f"/exams/{eid}/app/submit", json={}, headers=S1).json()["already"] is True
    assert c.get("/exams/me", headers=S1).json()["exams"][0]["state"] == "done"
    m = c.get(f"/exams/{eid}/app/monitor", headers=T1).json()
    st = {s["id"]: s for s in m["students"]}
    assert st[s1]["state"] == "done" and st[s1]["to_mark"] == 1 and st[s3]["state"] == "paper"
    # 교사가 서술형 점수 입력 (형·서술 답은 그대로)
    res = c.get(f"/exams/{eid}/results", headers=T1).json()
    r1 = next(s for s in res["students"] if s["id"] == s1)["result"]
    assert r1["mode"] == "app" and r1["answers"][ids[3]] == "핵심을 씀"
    r = c.put(f"/exams/{eid}/results/{s1}", json={"form": "B", "answers": r1["answers"], "marks": {ids[3]: 35}}, headers=T1)
    assert r.json()["score"] == 95.0, r.text
    row1 = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s1)
    assert row1["mode"] == "app" and row1["form"] == "A" and row1["answers"][ids[3]] == "핵심을 씀" and row1["submitted_at"]
    assert c.put(f"/exams/{eid}/results/{s1}", json={"form": "A", "absent": True}, headers=T1).json()["detail"]["code"] == "ex_app_absent"
    assert c.get(f"/exams/{eid}/app/monitor", headers=T1).json()["students"][0]["to_mark"] == 0
    # 연장
    e = next(x for x in db.TABLES["exams"] if x["id"] == eid)
    before = e["app_ends_at"]
    assert c.post(f"/exams/{eid}/app/extend", json={"minutes": 5}, headers=T1).status_code == 200
    assert e["app_ends_at"] > before
    assert c.post(f"/exams/{eid}/app/extend", json={"minutes": 0}, headers=T1).status_code == 400
    # 시간 끝(+30초 지남) → 다음에 읽을 때 s2 자동 제출, 시험 끝남
    e["app_ends_at"] = (datetime.now(timezone.utc) - timedelta(seconds=31)).isoformat()
    assert c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[0]: 0}}, headers=S2).json()["detail"]["code"] in ("ex_time_over", "ex_submitted")
    m = c.get(f"/exams/{eid}/app/monitor", headers=T1).json()
    assert m["exam"]["app_status"] == "ended" and m["exam"]["app_code"] is None
    row2 = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s2)
    assert row2["submitted_at"] and row2["raw_score"] == 20, row2                       # B형 객관식만 맞음
    assert c.get("/exams/me", headers=S2).json()["exams"] == []
    assert c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=S4).json()["detail"]["code"] == "ex_app_closed"
    # 다시 시작 → 새 코드, 끝내기 버튼은 남은 응시를 바로 제출
    code2 = c.post(f"/exams/{eid}/app/start", json={"minutes": 10}, headers=T1).json()["code"]
    c.post(f"/exams/{eid}/app/enter", json={"code": code2}, headers=S4)
    c.put(f"/exams/{eid}/app/answers", json={"answers": {ids[0]: 0}}, headers=S4)
    assert c.post(f"/exams/{eid}/app/end", headers=T1).status_code == 200
    row4 = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s4)
    assert row4["submitted_at"] and row4["raw_score"] == 10
    assert c.post(f"/exams/{eid}/app/end", headers=T1).json()["detail"]["code"] == "ex_app_closed"
    print("exam_app_check OK")


if __name__ == "__main__":
    main()
