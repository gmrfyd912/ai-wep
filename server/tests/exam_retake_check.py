"""평가 E7 시험: 재시험(고른 교육생만·합격점까지만 인정·원래 항목으로) · 끝난 문항 문제 은행 보내기 · 앱 시험 번역 보기.
실행: python -m tests.exam_retake_check"""
import json

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
from tests import fake_db as db

AI_CALLS = []


def fake_ask(model, system, text, max_tokens, timeout=180):
    assert system.startswith("Translate exam questions"), system[:40]
    data = json.loads(text)
    AI_CALLS.append(data)
    return {"items": [{"id": i["id"], "question": "VI " + i["question"], "choices": ["vi-" + c for c in i["choices"]]} for i in data["items"]]}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    daily._ask = fake_ask
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role, course=cid):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3, s4 = (user(f"s{i}", "student") for i in range(1, 5))
    user("t1", "teacher")
    user("admin1", "admin", None)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, T1, A1 = (tok(x) for x in ("s1", "s2", "s3", "t1", "admin1"))
    bid = db.insert_rows("textbooks", {"title": "교재", "pages": 10, "processed": 10, "status": "ready", "page_offset": 0, "toc": [],
                                       "is_current": True})[0]["id"]
    item = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 10, "sort": 0})[0]["id"]
    item2 = db.insert_rows("assessment_items", {"course_id": cid, "name": "종합이론", "kind": "theory", "weight": 10, "sort": 1})[0]["id"]
    units = [{"key": "0-0", "title": "1장", "start": 1, "end": 10}]

    def exam(**kw):
        return db.insert_rows("exams", {"course_id": cid, "title": "용접이론", "units": units, "book_id": bid, "status": "review",
                                        "counts": {"ox": 1, "mc": 1, "word": 1}, "points": {"ox": 30, "mc": 40, "word": 30},
                                        "minutes": 40, "pass_score": 60, "forms": {}, "app_status": "closed", **kw})[0]["id"]

    def questions(eid, tag):
        Q = [dict(kind="ox", question=f"{tag} OX", answer=0),
             dict(kind="mc", question=f"{tag} 객관식", choices=["가", "나", "다", "라"], answer=2),
             dict(kind="word", question=f"{tag} 단답", model_answer="언더컷", accept=["언더컷", "undercut"])]
        return [db.insert_rows("exam_questions", {"exam_id": eid, "sort": i, "choices": [], "accept": [], "rubric": [], "model_answer": "",
                                                  "explanation": "해설 비밀", "page": 2, "checked": True, "flags": [], "difficulty": "normal",
                                                  "source": "ai", "unit_key": "0-0", "unit_title": "1장", **q})[0]["id"] for i, q in enumerate(Q, 1)]

    E = exam(item_id=item)
    eq = questions(E, "원래")
    assert c.post(f"/exams/{E}/lock", headers=T1).status_code == 200
    # 시험 전에는 문제 은행으로 못 보냄 · 재시험도 못 만듦
    assert c.post(f"/exams/{E}/to-bank", json={"question_ids": eq}, headers=T1).json()["detail"]["code"] == "ex_bank_not_done"
    assert c.post(f"/exams/{E}/retake", json={"user_ids": [s2]}, headers=T1).json()["detail"]["code"] == "ex_retake_not_done"

    def paper(eid, uid, ox, mc, word, absent=False):
        r = c.put(f"/exams/{eid}/results/{uid}", json={"form": "A", "absent": absent, "answers": {} if absent else {qs[eid][0]: ox, qs[eid][1]: mc, qs[eid][2]: word}}, headers=T1)
        assert r.status_code == 200, r.text
        return r.json()["score"]

    qs = {E: eq}
    assert paper(E, s1, 0, 2, "언더컷") == 100
    assert paper(E, s2, 0, 0, "x") == 30
    c.put(f"/exams/{E}/results/{s3}", json={"form": "A", "absent": True}, headers=T1)
    score = lambda uid, it=item: next((x["score"] for x in db.TABLES["assessment_scores"] if x["item_id"] == it and x["user_id"] == uid), None)
    assert score(s1) == 100 and score(s2) == 30 and score(s3) is None

    # ---- 재시험 대상 후보 ----
    cand = {x["name"]: x["state"] for x in c.get(f"/exams/{E}/retake-candidates", headers=T1).json()["students"]}
    assert cand == {"s1": "passed", "s2": "failed", "s3": "absent", "s4": "none"}, cand
    assert c.post(f"/exams/{E}/retake", json={"user_ids": []}, headers=T1).json()["detail"]["code"] == "ex_retake_nobody"
    assert c.post(f"/exams/{E}/retake", json={"user_ids": [s2]}, headers=S1).status_code == 403
    r = c.post(f"/exams/{E}/retake", json={"user_ids": [s2, s3, "00000000-0000-0000-0000-000000000000"]}, headers=T1).json()
    R = r["id"]
    assert r["n"] == 2 and r["title"] == "용접이론 재시험"
    re_ = next(x for x in db.TABLES["exams"] if x["id"] == R)
    assert re_["retake_of"] == E and sorted(re_["targets"]) == sorted([s2, s3]) and re_["item_id"] is None
    assert re_["pass_score"] == 60 and re_["minutes"] == 40 and re_["counts"] == {"ox": 1, "mc": 1, "word": 1} and re_["status"] == "draft"
    assert c.post(f"/exams/{R}/item", json={"item_id": item2}, headers=T1).json()["detail"]["code"] == "ex_retake_item"
    d = c.get(f"/exams/{R}", headers=T1).json()["exam"]
    assert d["retake"]["id"] == E and d["retake"]["item_name"] == "용접이론" and d["target_names"] == ["s2", "s3"]
    assert c.get(f"/exams/{E}", headers=T1).json()["exam"]["retakes"][0]["id"] == R
    lst = {x["id"]: x for x in c.get(f"/exams/courses/{cid}", headers=T1).json()["exams"]}
    assert lst[R]["retake_of"] == E and lst[R]["targets_n"] == 2
    # 재시험 문항 (원래 문항과 다르게) 확정
    qs[R] = questions(R, "재시험")
    db.TABLES["exams"][[x["id"] for x in db.TABLES["exams"]].index(R)]["status"] = "review"
    assert c.post(f"/exams/{R}/lock", headers=T1).status_code == 200
    # 점수 입력 화면에는 고른 교육생만
    assert sorted(x["name"] for x in c.get(f"/exams/{R}/results", headers=T1).json()["students"]) == ["s2", "s3"]
    assert c.put(f"/exams/{R}/results/{s1}", json={"form": "A", "answers": {}}, headers=T1).status_code == 404

    # ---- 합격점까지만 인정 ----
    assert paper(R, s2, 0, 2, "x") == 70                 # 재시험 70점 → 평가표 60점 (합격점)
    assert score(s2) == 60
    assert paper(R, s3, 0, 0, "x") == 30                 # 원래 결시 → 재시험 30점 그대로
    assert score(s3) == 30
    assert paper(R, s2, 0, 0, "x") == 30                 # 재시험을 더 낮게 고치면 원래 30점
    assert score(s2) == 30
    paper(R, s2, 0, 2, "언더컷")                          # 100점 → 60점
    assert score(s2) == 60
    assert paper(E, s2, 0, 2, "x") == 70                 # 원래 점수를 70으로 고치면 원래 점수가 더 높음
    assert score(s2) == 70
    paper(E, s2, 0, 0, "x")
    assert score(s2) == 60
    cand = {x["name"]: x for x in c.get(f"/exams/{R}/retake-candidates", headers=T1).json()["students"]}
    assert cand["s2"]["state"] == "passed" and cand["s2"]["score"] == 60 and cand["s3"]["state"] == "failed"
    # 원래 시험 항목을 바꾸면 재시험만 본 교육생 점수도 함께 옮김
    m = c.post(f"/exams/{E}/item", json={"item_id": item2}, headers=T1).json()
    assert m["moved"] == 3 and score(s3, item2) == 30 and score(s2, item2) == 60 and score(s3) is None
    # 종합 평가표에 재시험 줄
    fr = c.get(f"/final/courses/{cid}/students/{s3}", headers=T1).json()
    assert [x["title"] for x in fr["theory"]] == ["용접이론", "용접이론 재시험"], fr["theory"]

    # ---- 앱 재시험: 고른 교육생만 ----
    code = c.post(f"/exams/{R}/app/start", json={}, headers=T1).json()["code"]
    assert c.get("/exams/me", headers=S1).json()["exams"] == []
    assert len(c.get("/exams/me", headers=S2).json()["exams"]) == 1
    assert c.post(f"/exams/{R}/app/enter", json={"code": code}, headers=S1).status_code == 403
    mon = c.get(f"/exams/{R}/app/monitor", headers=T1).json()
    assert sorted(x["name"] for x in mon["students"]) == ["s2", "s3"]

    # ---- 번역 보기 ----
    R2 = c.post(f"/exams/{E}/retake", json={"user_ids": [s3, s4]}, headers=T1).json()["id"]   # 두 번째 재시험 (s3·s4)
    assert next(x for x in db.TABLES["exams"] if x["id"] == R2)["title"] == "용접이론 재시험 2"
    q2 = questions(R2, "둘째")
    db.TABLES["exams"][[x["id"] for x in db.TABLES["exams"]].index(R2)]["status"] = "review"
    c.post(f"/exams/{R2}/lock", headers=T1)
    code2 = c.post(f"/exams/{R2}/app/start", json={}, headers=T1).json()["code"]
    S4 = tok("s4")
    p3 = c.post(f"/exams/{R2}/app/enter", json={"code": code2}, headers=S3).json()
    p4 = c.post(f"/exams/{R2}/app/enter", json={"code": code2}, headers=S4).json()
    assert p3["exam"]["can_translate"] is False
    assert c.get(f"/exams/{R2}/app/translation?lang=vi", headers=S3).json()["detail"]["code"] == "ex_tr_off"
    st_ = c.get("/admin/settings", headers=A1).json()
    assert st_["exam_translate"] is False
    st_["exam_translate"] = True
    assert c.put("/admin/settings", json=st_, headers=A1).json()["exam_translate"] is True
    assert c.get(f"/exams/{R2}/app/me", headers=S3).json()["exam"]["can_translate"] is True
    assert c.get(f"/exams/{R2}/app/translation?lang=ko", headers=S3).json()["detail"]["code"] == "ex_tr_lang"
    tr = c.get(f"/exams/{R2}/app/translation?lang=vi", headers=S3).json()
    assert len(AI_CALLS) == 1 and tr["missing"] == 0
    sent = json.dumps(AI_CALLS[0], ensure_ascii=False)
    assert "해설 비밀" not in sent and "언더컷" not in sent and "answer" not in sent       # 정답·해설은 AI 에 안 보냄
    form4 = p4["exam"]["form"]
    tr4 = c.get(f"/exams/{R2}/app/translation?lang=vi", headers=S4).json()
    assert len(AI_CALLS) == 1                                                          # 저장된 번역 다시 씀
    for p, t in ((p3, tr), (p4, tr4)):
        mc = next(q for q in p["questions"] if q["kind"] == "mc")
        assert t["items"][mc["id"]]["choices"] == ["vi-" + x for x in mc["choices"]], (form4, t["items"][mc["id"]], mc["choices"])
        ox = next(q for q in p["questions"] if q["kind"] == "ox")
        assert t["items"][ox["id"]] == {"question": "VI 둘째 OX", "choices": []}
    assert c.post(f"/exams/{R2}/translate", json={"allow": False}, headers=T1).json()["allow"] is False
    assert c.get(f"/exams/{R2}/app/translation?lang=vi", headers=S3).json()["detail"]["code"] == "ex_tr_off"
    assert c.post(f"/exams/{R2}/translate", json={"allow": True}, headers=S3).status_code == 403
    assert c.get(f"/exams/{R2}/app/translation?lang=vi", headers=S1).status_code == 403

    # ---- 끝난 문항 → 문제 은행 ----
    assert c.post(f"/exams/{E}/to-bank", json={"question_ids": eq}, headers=S1).status_code == 403
    r = c.post(f"/exams/{E}/to-bank", json={"question_ids": eq[1:] + ["x"]}, headers=T1).json()
    assert r == {"ok": True, "added": 2, "skipped": 1}, r
    bank = [x for x in db.TABLES["quiz_questions"] if x.get("source") == "exam"]
    mc = next(x for x in bank if x["kind"] == "mc")
    word = next(x for x in bank if x["kind"] == "word")
    assert mc["choices"] == ["가", "나", "다", "라"] and mc["answer"] == 2 and mc["book_id"] == bid and mc["unit_key"] == "0-0"
    assert word["choices"] == ["언더컷", "undercut"] and word["model_answer"] == "언더컷" and word["status"] == "active"
    r = c.post(f"/exams/{E}/to-bank", json={"question_ids": eq}, headers=T1).json()
    assert r["added"] == 1 and r["skipped"] == 2                                        # 이미 보낸 2개는 건너뜀
    assert all(q["exported"] for q in c.get(f"/exams/{E}", headers=T1).json()["questions"])
    print("exam_retake_check OK")


if __name__ == "__main__":
    main()
