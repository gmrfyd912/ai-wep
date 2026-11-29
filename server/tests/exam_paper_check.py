"""평가 E3 시험: 문제지·답안지·정답지 내려받기(Word/PDF, 서명 링크), 종이 답 입력·자동 채점(A/B형), 평가표 반영, 결시, 확정 취소 막기.
실행: python -m tests.exam_paper_check"""
import io
import time

from fastapi.testclient import TestClient

import accounts
import app as server
import exam_paper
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

    s1, s2, s3 = user("s1", "student", cid), user("s2", "student", cid), user("s3", "student", cid)
    outsider = user("x1", "student", other)
    user("t1", "teacher", cid)
    user("t2", "teacher", other)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, T1, T2 = tok("s1"), tok("t1"), tok("t2")
    item = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 10, "sort": 0})[0]["id"]
    eid = db.insert_rows("exams", {"course_id": cid, "item_id": item, "title": "용접이론", "units": [], "status": "review",
                                   "counts": {"ox": 2, "mc": 2, "word": 1, "short": 1}, "points": {"ox": 10, "mc": 15, "word": 20, "short": 30},
                                   "minutes": 60, "pass_score": 60, "exam_at": "2026-12-15T00:00:00Z", "room": "이론실 2",
                                   "forms": {}, "weak_focus": True})[0]["id"]
    Q = [dict(kind="ox", question="OX 하나", answer=0), dict(kind="ox", question="OX 둘", answer=1),
         dict(kind="mc", question="객관식 하나", choices=["가", "나", "다", "라"], answer=2),
         dict(kind="mc", question="객관식 둘", choices=["ㄱ", "ㄴ", "ㄷ", "ㄹ"], answer=0),
         dict(kind="word", question="단답", model_answer="언더컷", accept=["undercut"]),
         dict(kind="short", question="서술", model_answer="모범", rubric=[{"point": "핵심", "score": 30}])]
    ids = []
    for i, q in enumerate(Q, 1):
        ids.append(db.insert_rows("exam_questions", {"exam_id": eid, "sort": i, "choices": [], "accept": [], "rubric": [],
                                                     "model_answer": "", "explanation": "해설", "page": 3, "checked": True,
                                                     "flags": [], "difficulty": "normal", "source": "ai", **q})[0]["id"])
    # 확정 전에는 내려받기·점수 입력 안 됨
    assert c.post(f"/exams/{eid}/paper-links", headers=T1).json()["detail"]["code"] == "ex_not_locked"
    assert c.get(f"/exams/{eid}/results", headers=T1).status_code == 409
    assert c.post(f"/exams/{eid}/lock", headers=T1).status_code == 200
    # 권한
    assert c.post(f"/exams/{eid}/paper-links", headers=S1).status_code == 403
    assert c.post(f"/exams/{eid}/paper-links", headers=T2).status_code == 403
    # 내려받기 링크: 문제지·답안지 A/B × Word/PDF + 정답지 Word/PDF = 10개
    r = c.post(f"/exams/{eid}/paper-links", headers=T1)
    assert r.status_code == 200, r.text
    links = r.json()["links"]
    assert len(links) == 10 and {(l["doc"], l["form"], l["fmt"]) for l in links} >= {("questions", "B", "pdf"), ("key", None, "docx")}
    for l in links:
        f = c.get(l["path"])
        assert f.status_code == 200, (l, f.text[:200])
        assert f.content[:4] == (b"%PDF" if l["fmt"] == "pdf" else b"PK\x03\x04"), l
        assert "attachment" in f.headers["content-disposition"]
    # B형 문제지에 B형 순서가 들어감 (Word 글자로 확인)
    from docx import Document
    qb = next(l for l in links if l["doc"] == "questions" and l["form"] == "B" and l["fmt"] == "docx")
    text = "\n".join(p.text for p in Document(io.BytesIO(c.get(qb["path"]).content)).paragraphs)
    assert "문제지 (B형)" in text and "OX 하나" in text and "주의사항" in text, text[:300]
    key = next(l for l in links if l["doc"] == "key" and l["fmt"] == "docx")
    ktext = "\n".join(p.text for p in Document(io.BytesIO(c.get(key["path"]).content)).paragraphs)
    assert "교사용" in ktext and "인정 답: undercut" in ktext and "핵심 (30점)" in ktext, ktext[:400]
    # 잘못된·만료된 링크
    assert c.get(links[0]["path"] + "x").status_code == 403
    bad = exam_paper.sign({"k": "exam-paper", "e": eid, "d": "key", "f": "A", "x": "pdf", "exp": int(time.time()) - 1})
    assert c.get(f"/exams/paper?t={bad}").status_code == 410
    train = exam_paper.sign({"k": "other", "exp": int(time.time()) + 60})
    assert c.get(f"/exams/paper?t={train}").status_code == 403

    # ---- 종이 점수 입력 ----
    d = c.get(f"/exams/{eid}/results", headers=T1).json()
    assert d["exam"]["max_score"] == 2 * 10 + 2 * 15 + 20 + 30 and len(d["students"]) == 3, d["exam"]
    fa, fb = d["forms"]["A"], d["forms"]["B"]
    assert [x["id"] for x in fa] == ids and sorted(x["id"] for x in fb) == sorted(ids)
    mcb = next(x for x in fb if x["id"] == ids[2])
    assert mcb["choices"][mcb["answer"]] == "다"               # B형 화면 정답 번호는 섞인 보기에 맞춤
    # A형: 모두 맞음 (단답은 띄어쓰기 달라도 인정, 서술 25점)
    r = c.put(f"/exams/{eid}/results/{s1}", headers=T1, json={"form": "A", "answers": {ids[0]: 0, ids[1]: 1, ids[2]: 2, ids[3]: 0, ids[4]: "언더 컷"},
                                                              "marks": {ids[5]: 25}})
    assert r.status_code == 200, r.text
    assert r.json()["raw_score"] == 95 and r.json()["score"] == 95.0, r.json()
    # B형: 화면 번호로 넣으면 원래 번호로 바꿔 채점
    mc1b, mc2b = next(x for x in fb if x["id"] == ids[2]), next(x for x in fb if x["id"] == ids[3])
    r = c.put(f"/exams/{eid}/results/{s2}", headers=T1, json={"form": "B", "answers": {ids[0]: 1, ids[1]: 1, ids[2]: mc1b["answer"],
                                                                                         ids[3]: (mc2b["answer"] + 1) % 4, ids[4]: "몰라"},
                                                              "marks": {ids[5]: 99}})
    j = r.json()
    assert j["marks"][ids[0]] == 0 and j["marks"][ids[2]] == 15 and j["marks"][ids[3]] == 0 and j["marks"][ids[4]] == 0, j
    assert j["marks"][ids[5]] == 30                            # 배점보다 크면 배점까지
    assert j["raw_score"] == 10 + 15 + 30 and j["score"] == 55.0, j
    saved = next(x for x in db.TABLES["exam_results"] if x["user_id"] == s2)
    assert saved["answers"][ids[2]] == 2                       # A형 번호로 저장
    # 다시 읽으면 그 학생 형의 화면 번호로 돌려줌
    d = c.get(f"/exams/{eid}/results", headers=T1).json()
    st2 = next(s for s in d["students"] if s["id"] == s2)
    assert st2["result"]["form"] == "B" and st2["result"]["answers"][ids[2]] == mc1b["answer"], st2
    # 단답 교사 판정으로 바꾸기
    r = c.put(f"/exams/{eid}/results/{s2}", headers=T1, json={"form": "B", "answers": {ids[4]: "몰라"}, "marks": {ids[4]: 20}})
    assert r.json()["marks"][ids[4]] == 20
    # 평가표 반영 (source=exam)
    sc = {x["user_id"]: x for x in db.TABLES["assessment_scores"]}
    assert sc[s1]["score"] == 95.0 and sc[s1]["source"] == "exam"
    sheet = c.get(f"/assess/courses/{cid}/sheet", headers=T1).json()
    row = next(x for x in sheet["rows"] if x["id"] == s1)
    assert row["scores"][item]["score"] == 95.0, row
    # 결시: 점수 없음, 평가표에서 시험 점수 지움
    c.put(f"/exams/{eid}/results/{s3}", headers=T1, json={"form": "A", "answers": {ids[0]: 0}})
    assert any(x["user_id"] == s3 for x in db.TABLES["assessment_scores"])
    r = c.put(f"/exams/{eid}/results/{s3}", headers=T1, json={"form": "A", "absent": True})
    assert r.json()["score"] is None and not any(x["user_id"] == s3 for x in db.TABLES["assessment_scores"])
    # 다른 반 학생·잘못된 형·학생 권한
    assert c.put(f"/exams/{eid}/results/{outsider}", headers=T1, json={"form": "A"}).status_code == 404
    assert c.put(f"/exams/{eid}/results/{s1}", headers=T1, json={"form": "C"}).status_code == 400
    assert c.put(f"/exams/{eid}/results/{s1}", headers=S1, json={"form": "A"}).status_code == 403
    assert c.get(f"/exams/{eid}/results", headers=S1).status_code == 403
    # 결과가 있으면 확정 취소 못 함
    assert c.post(f"/exams/{eid}/unlock", headers=T1).json()["detail"]["code"] == "ex_has_results"
    print("exam_paper_check OK")


if __name__ == "__main__":
    main()
