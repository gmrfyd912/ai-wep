"""평가 E5 시험: 서술형 AI 예비 채점(관리자 켜기/끄기)·AI 점수 확정·결과 공개·교육생 결과·성적표(엑셀·PDF)·관리자 설정.
실행: python -m tests.exam_grade_check"""
import io

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import exam_grade
import report
import scoring
from tests import fake_db as db

CALLS = []


def fake_ask(model, system, text, max_tokens, timeout=180):
    assert system.startswith("You grade short written answers"), system[:40]
    CALLS.append(text)
    assert "Full points: 40" in text and "핵심 (40 points)" in text
    ids = [line.split(":")[0] for line in text.split("Student answers:")[1].splitlines() if line.startswith("a")]
    return {"marks": [{"id": k, "score": 33.3 if "핵심" in text.split(k + ":")[1].splitlines()[0] else 5, "reason": "핵심을 썼어요."}
                      for k in ids] + [{"id": "zzz", "score": 1}]}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    report.configured = lambda: True
    daily._ask = fake_ask
    exam_grade._start_ai_mark = exam_grade.run_ai_mark
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role, course=cid):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3, s4 = (user(f"s{i}", "student") for i in range(1, 5))
    user("t1", "teacher")
    user("admin1", "admin", None)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, T1, A1 = (tok(x) for x in ("s1", "s2", "s3", "t1", "admin1"))
    theory = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 40, "sort": 0})[0]["id"]
    prac = db.insert_rows("assessment_items", {"course_id": cid, "name": "맞대기", "kind": "practice", "weight": 60, "sort": 1})[0]["id"]
    eid = db.insert_rows("exams", {"course_id": cid, "item_id": theory, "title": "용접이론", "units": [], "status": "review",
                                   "counts": {}, "points": {"ox": 10, "mc": 20, "word": 30, "short": 40}, "minutes": 50, "pass_score": 60,
                                   "forms": {}, "app_status": "closed", "results_open": False, "exam_at": "2026-12-15T00:00:00Z"})[0]["id"]
    Q = [dict(kind="ox", question="OX 하나", answer=0),
         dict(kind="mc", question="객관식", choices=["가", "나", "다", "라"], answer=2),
         dict(kind="word", question="단답", model_answer="언더컷", accept=["undercut"]),
         dict(kind="short", question="서술", model_answer="모범", rubric=[{"point": "핵심", "score": 40}])]
    ids = [db.insert_rows("exam_questions", {"exam_id": eid, "sort": i, "choices": [], "accept": [], "rubric": [], "model_answer": "",
                                             "explanation": f"해설{i}", "page": 3, "checked": True, "flags": [], "difficulty": "normal",
                                             "source": "ai", **q})[0]["id"] for i, q in enumerate(Q, 1)]
    assert c.post(f"/exams/{eid}/lock", headers=T1).status_code == 200
    # 앱 시험: s1 잘 씀, s2 대충, s3 종이 결시, s4 안 봄
    code = c.post(f"/exams/{eid}/app/start", json={}, headers=T1).json()["code"]
    for S, ans in ((S1, {ids[0]: 0, ids[1]: 2, ids[2]: "언더컷", ids[3]: "핵심을 씀"}), (S2, {ids[0]: 1, ids[3]: "몰라요"})):
        p = c.post(f"/exams/{eid}/app/enter", json={"code": code}, headers=S).json()
        if p["exam"]["form"] == "B":       # B형이면 객관식 번호를 화면 번호로
            mcq = next(q for q in p["questions"] if q["id"] == ids[1])
            if ids[1] in ans:
                ans[ids[1]] = mcq["choices"].index("다")
        c.put(f"/exams/{eid}/app/answers", json={"answers": ans}, headers=S)
    # 결과 공개: 앱 시험 중이면 안 됨
    assert c.post(f"/exams/{eid}/results-open", json={}, headers=T1).json()["detail"]["code"] == "ex_app_open"
    c.post(f"/exams/{eid}/app/submit", json={}, headers=S1)
    c.post(f"/exams/{eid}/app/end", headers=T1)
    c.put(f"/exams/{eid}/results/{s3}", json={"form": "A", "absent": True}, headers=T1)

    # ---- AI 예비 채점: 관리자가 꺼 두면 안 됨 (기본 끔) ----
    assert c.get("/admin/settings", headers=A1).json()["exam_ai_mark"] is False
    assert c.post(f"/exams/{eid}/ai-mark", json={}, headers=T1).json()["detail"]["code"] == "ex_ai_mark_off"
    d = c.get(f"/exams/{eid}/results", headers=T1).json()
    assert d["exam"]["ai_enabled"] is False and d["exam"]["has_short"] is True
    # 관리자 설정에서 켜기 (다른 값은 그대로)
    cur = c.get("/admin/settings", headers=A1).json()
    cur["exam_ai_mark"] = True
    r = c.put("/admin/settings", json=cur, headers=A1)
    assert r.status_code == 200 and r.json()["exam_ai_mark"] is True, r.text
    cur.pop("exam_ai_mark")                                    # 예전 앱처럼 안 보내면 그대로
    assert c.put("/admin/settings", json=cur, headers=A1).json()["exam_ai_mark"] is True
    scoring.clear_cache()
    assert c.post(f"/exams/{eid}/ai-mark", json={}, headers=S1).status_code == 403
    r = c.post(f"/exams/{eid}/ai-mark", json={}, headers=T1)
    assert r.status_code == 200, r.text
    assert len(CALLS) == 1                                     # 서술형 1문항, 두 명을 한 번에
    d = c.get(f"/exams/{eid}/results", headers=T1).json()
    assert d["exam"]["ai_status"] == "done" and d["exam"]["ai_total"] == 1 and d["exam"]["ai_done"] == 1
    st = {s["id"]: s for s in d["students"]}
    assert st[s1]["result"]["ai_marks"][ids[3]] == {"score": 33.5, "reason": "핵심을 썼어요."}   # 0.5점 단위
    assert st[s2]["result"]["ai_marks"][ids[3]]["score"] == 5 and st[s1]["result"]["graded"] is False
    assert st[s1]["result"]["score"] == 60.0                   # AI 점수는 아직 안 들어감 (서술형 0)
    # 이미 AI 점수가 있으면 다시 부르지 않음
    c.post(f"/exams/{eid}/ai-mark", json={}, headers=T1)
    assert len(CALLS) == 1
    # 결과 공개: 서술형 확정 전에는 안 됨
    r = c.post(f"/exams/{eid}/results-open", json={}, headers=T1)
    assert r.json()["detail"]["code"] == "ex_need_marking" and r.json()["detail"]["n"] == 2, r.text
    # s2 는 교사가 직접 고쳐 확정, 나머지는 AI 점수 모두 확정
    r2 = st[s2]["result"]
    c.put(f"/exams/{eid}/results/{s2}", json={"form": r2["form"], "answers": r2["answers"], "marks": {ids[3]: 10}}, headers=T1)
    r = c.post(f"/exams/{eid}/ai-mark/accept", headers=T1)
    assert r.json() == {"ok": True, "accepted": 1, "left": 0}, r.text
    rows = {x["user_id"]: x for x in db.TABLES["exam_results"]}
    assert rows[s1]["raw_score"] == 93.5 and rows[s1]["score"] == 93.5 and rows[s1]["graded_by"]
    assert rows[s2]["marks"][ids[3]] == 10                     # 교사 점수는 AI 로 덮지 않음
    sc = {x["user_id"]: x["score"] for x in db.TABLES["assessment_scores"]}
    assert sc[s1] == 93.5

    # ---- 결과 공개 ----
    assert c.get("/exams/my-results", headers=S1).json()["exams"] == []
    assert c.get(f"/exams/{eid}/my-result", headers=S1).json()["detail"]["code"] == "ex_results_closed"
    assert c.post(f"/exams/{eid}/results-open", json={}, headers=S1).status_code == 403
    assert c.post(f"/exams/{eid}/results-open", json={}, headers=T1).json()["results_open"] is True
    mine = c.get("/exams/my-results", headers=S1).json()["exams"]
    assert len(mine) == 1 and mine[0]["score"] == 93.5 and mine[0]["passed"] is True
    assert c.get("/exams/my-results", headers=S3).json()["exams"][0]["absent"] is True
    assert c.get("/exams/my-results", headers=T1).json()["exams"] == []
    det = c.get(f"/exams/{eid}/my-result", headers=S1).json()
    qs = {q["id"]: q for q in det["questions"]}
    assert det["exam"]["passed"] and len(det["questions"]) == 4
    assert qs[ids[0]]["correct"] and qs[ids[0]]["explanation"] == "해설1" and qs[ids[2]]["mine"] == "언더컷"
    mc = qs[ids[1]]
    assert mc["choices"][mc["mine"]] == "다" and mc["answer"] == mc["mine"]
    assert qs[ids[3]]["got"] == 33.5 and not qs[ids[3]]["correct"] and qs[ids[3]]["model_answer"] == "모범"
    det2 = c.get(f"/exams/{eid}/my-result", headers=S2).json()
    assert det2["exam"]["passed"] is False and not {q["id"]: q for q in det2["questions"]}[ids[0]]["correct"]
    assert c.get(f"/exams/{eid}/my-result", headers=S3).json()["questions"] == []
    S4 = tok("s4")
    assert c.get(f"/exams/{eid}/my-result", headers=S4).json()["detail"]["code"] == "ex_no_result"
    # 공개 취소
    c.post(f"/exams/{eid}/results-open", json={"open": False}, headers=T1)
    assert c.get("/exams/my-results", headers=S1).json()["exams"] == []
    c.post(f"/exams/{eid}/results-open", json={}, headers=T1)

    # ---- 성적표 ----
    db.upsert("assessment_scores", {"item_id": prac, "user_id": s1, "score": 80, "source": "practice"}, "item_id,user_id")
    assert c.post(f"/exams/{eid}/report-links", headers=S1).status_code == 403
    links = c.post(f"/exams/{eid}/report-links", headers=T1).json()["links"]
    assert {l["fmt"] for l in links} == {"xlsx", "pdf"}
    from openpyxl import load_workbook
    for l in links:
        f = c.get(l["path"])
        assert f.status_code == 200 and "attachment" in f.headers["content-disposition"], f.text[:200]
        if l["fmt"] == "pdf":
            assert f.content[:4] == b"%PDF"
        else:
            wb = load_workbook(io.BytesIO(f.content))
            ws = wb["결과"]
            vals = [[c_.value for c_ in row] for row in ws.iter_rows()]
            flat = str(vals)
            assert "용접이론 결과표" in flat and "합격" in flat and "결시" in flat and "미입력" in flat, flat[:500]
            s1row = next(v for v in vals if v[1] == "s1")
            assert s1row[2] == "앱" and s1row[5] == 93.5 and s1row[6] == "합격", s1row
            assert "문항별 정답률" in wb.sheetnames
    clinks = c.post(f"/assess/courses/{cid}/report-links", headers=T1).json()["links"]
    assert c.post(f"/assess/courses/{cid}/report-links", headers=S1).status_code == 403
    for l in clinks:
        f = c.get(l["path"])
        assert f.status_code == 200
        if l["fmt"] == "xlsx":
            vals = [[c_.value for c_ in row] for row in load_workbook(io.BytesIO(f.content)).active.iter_rows()]
            s1row = next(v for v in vals if v[1] == "s1")
            assert s1row[2] == 93.5 and s1row[3] == 80 and s1row[4] == round(93.5 * 0.4 + 80 * 0.6, 1) and s1row[5] == 1, s1row
        else:
            assert f.content[:4] == b"%PDF"
    assert c.get(clinks[0]["path"] + "x").status_code == 403

    # ---- 시험이 끝난 뒤 평가표 항목 연결 바꾸기: 점수가 새 항목으로 옮겨감 ----
    theory2 = db.insert_rows("assessment_items", {"course_id": cid, "name": "이론2", "kind": "theory", "weight": 0, "sort": 2})[0]["id"]
    assert c.post(f"/exams/{eid}/item", json={"item_id": prac}, headers=T1).json()["detail"]["code"] == "ex_bad_item"
    assert c.post(f"/exams/{eid}/item", json={"item_id": theory2}, headers=S1).status_code == 403
    assert any(i["id"] == theory2 for i in c.get(f"/exams/{eid}", headers=T1).json()["exam"]["theory_items"])
    r = c.post(f"/exams/{eid}/item", json={"item_id": theory2}, headers=T1).json()
    assert r["moved"] == 2, r                                  # s3 는 결시라 빠짐
    by_item = lambda iid: {x["user_id"]: x["score"] for x in db.TABLES["assessment_scores"] if x["item_id"] == iid}
    assert by_item(theory2)[s1] == 93.5 and not by_item(theory)
    assert c.post(f"/exams/{eid}/item", json={"item_id": ""}, headers=T1).json()["moved"] == 0
    assert not by_item(theory2) and c.get(f"/exams/{eid}", headers=T1).json()["exam"]["item_id"] is None
    assert c.post(f"/exams/{eid}/item", json={"item_id": theory}, headers=T1).json()["moved"] == 2
    assert by_item(theory)[s1] == 93.5
    print("exam_grade_check OK")


if __name__ == "__main__":
    main()
