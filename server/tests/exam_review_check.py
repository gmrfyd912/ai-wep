"""틀린 개념 복습 시험: 시험에서 반이 많이 틀린 장 → 7일 동안 매일 문제·웰디 추천 질문에 더.
실행: python -m tests.exam_review_check"""
import random
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import exam_review
import tutor
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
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
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S4, T1 = (tok(x) for x in ("s1", "s2", "s4", "t1"))
    toc = [{"title": "1편 용접", "page": 1, "chapters": [
        {"title": "1장 아크 용접", "page": 1, "sections": []},
        {"title": "2장 용접 결함", "page": 4, "sections": []},
        {"title": "3장 안전", "page": 7, "sections": []}]}]
    bid = db.insert_rows("textbooks", {"title": "교재", "pages": 9, "processed": 9, "status": "ready", "page_offset": 0, "toc": toc,
                                       "is_current": True})[0]["id"]
    book = db.TABLES["textbooks"][-1]
    units = daily.book_units(book)
    keys = [k for k, *_ in units]
    assert len(keys) == 3, units
    k_arc, k_def, k_safe = keys
    # 문제 은행: 장마다 객관식 4개·서술형 2개
    for k, _, s, e in units:
        for i in range(4):
            db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": k, "unit_title": k, "kind": "mc", "question": f"{k} mc{i}",
                                              "choices": ["a", "b", "c", "d"], "answer": 0, "page": s, "status": "active",
                                              "translations": {}, "report_count": 0})
        for i in range(2):
            db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": k, "unit_title": k, "kind": "short", "question": f"{k} sh{i}",
                                              "choices": [], "model_answer": "x", "page": s, "status": "active",
                                              "translations": {}, "report_count": 0})
    # 1장만 읽음 → 원래는 1장 문제만 나와야 함
    for p in (1, 2):
        for u in (s1, s2, s3, s4):
            db.insert_rows("textbook_progress", {"user_id": u, "book_id": bid, "page": p}, returning=False)

    now = datetime.now(timezone.utc)
    E = db.insert_rows("exams", {"course_id": cid, "title": "1차 이론", "book_id": bid, "status": "locked", "units": [],
                                 "counts": {"mc": 3}, "points": {"mc": 10}, "pass_score": 60, "forms": {},
                                 "app_status": "ended", "exam_at": now.isoformat()})[0]["id"]
    q_arc, q_def, q_safe = (db.insert_rows("exam_questions", {"exam_id": E, "sort": i, "kind": "mc", "question": f"q{i}",
                                                              "choices": ["a", "b", "c", "d"], "answer": 0, "unit_key": k,
                                                              "unit_title": t, "checked": True})[0]["id"]
                            for i, (k, t, *_) in enumerate(units, 1))

    def result(uid, marks, absent=False, when=now):
        db.insert_rows("exam_results", {"exam_id": E, "user_id": uid, "mode": "app", "form": "A", "absent": absent, "answers": {},
                                        "marks": marks, "raw_score": sum(marks.values()), "max_score": 30, "score": 0,
                                        "updated_at": when.isoformat(), "submitted_at": when.isoformat()}, returning=False)

    # 결과 2명뿐 → 아직 계산 안 함 (3명 이상)
    result(s1, {q_arc: 10, q_def: 0, q_safe: 10})
    result(s2, {q_arc: 10, q_def: 0, q_safe: 0})
    exam_review.clear_cache()
    assert exam_review.focus_for(s3, bid) == {}, "2명 결과로는 복습 안 함"
    # 3명 + 결시 1명: 결함 장 오답 100%, 안전 장 67%, 아크 0%
    result(s3, {q_arc: 10, q_def: 0, q_safe: 0})
    result(s4, {}, absent=True)
    exam_review.clear_cache()
    f3 = exam_review.focus_for(s3, bid)
    assert set(f3) == {k_def, k_safe}, f3
    assert f3[k_def]["rate"] == 100 and f3[k_safe]["rate"] == 67, f3
    # s1 은 안전 장을 다 맞힘 → 결함 장만
    assert set(exam_review.focus_for(s1, bid)) == {k_def}
    # 결시생 s4 는 둘 다
    assert set(exam_review.focus_for(s4, bid)) == {k_def, k_safe}

    # 매일 문제: 하루 3문제(객관식 2 + 서술형 1) 중 절반(올림)=2개가 복습 장에서
    st = daily.settings()
    total = daily.daily_total(st)
    day = daily.today()
    unit_of_q = {q["id"]: q["unit_key"] for q in db.TABLES["quiz_questions"]}
    ids = daily.pick_questions(s3, book, day, rng=random.Random(1))
    hot = [i for i in ids if unit_of_q[i] in (k_def, k_safe)]
    assert len(ids) == total and len(hot) == (total + 1) // 2, (total, [unit_of_q[i] for i in ids])
    # 복습 장이 없으면 읽은 장(1장)만
    plain = daily.pick_questions(s3, book, day, rng=random.Random(1), focus=set())
    assert all(unit_of_q[i] == k_arc for i in plain), [unit_of_q[i] for i in plain]

    # 앱: 오늘 문제에 '시험 복습' 표시
    r = c.get("/daily", headers={"Authorization": tok("s3")["Authorization"]}).json()
    assert r["ready"], r
    flags = [(i["exam_review"], unit_of_q[i["id"]] in (k_def, k_safe)) for i in r["items"]]
    assert all(a == b for a, b in flags) and sum(a for a, _ in flags) == (total + 1) // 2, flags

    # 웰디 추천 질문: 복습 장 이름 (번호 뗀 짧은 이름, 오답률 높은 순)
    r = c.get("/tutor/review", headers=S4).json()
    assert [u["name"] for u in r["units"]] == ["용접 결함", "안전"], r
    assert c.get("/tutor/review", headers=T1).json() == {"units": []}
    # "용접 결함 문제 내 줘" → 그 장 범위 (목차 제목)
    assert tutor.toc_range(book, "용접 결함 문제 내 줘") == next((s, e) for k, _, s, e in units if k == k_def)
    # 범위 없이 문제를 달라 하면 절반은 복습 장
    hits = sum(tutor.pick_quiz({"id": s4}, book, rng=random.Random(i))["unit_key"] in (k_def, k_safe) for i in range(60))
    assert hits >= 35, hits

    # 교사: 시험 화면에 복습 장
    d = c.get(f"/exams/{E}", headers=T1).json()["exam"]["review"]
    assert d["active"] and [u["title"] for u in d["units"]] == ["1편 용접 › 2장 용접 결함", "1편 용접 › 3장 안전"], d
    assert d["taken"] == 3

    # 7일이 지나면 끝
    old = now - timedelta(days=8)
    for row in db.TABLES["exam_results"]:
        row["updated_at"] = row["submitted_at"] = old.isoformat()
    db.TABLES["exams"][-1]["exam_at"] = old.isoformat()
    exam_review.clear_cache()
    assert exam_review.focus_for(s3, bid) == {}
    d = c.get(f"/exams/{E}", headers=T1).json()["exam"]["review"]
    assert not d["active"] and d["units"], d
    # 다른 반 학생에겐 없음
    cid2 = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]
    s9 = user("s9", "student", cid2)
    for row in db.TABLES["exam_results"]:
        row["updated_at"] = row["submitted_at"] = now.isoformat()
    exam_review.clear_cache()
    assert exam_review.focus_for(s9, bid) == {} and exam_review.focus_for(s3, bid)
    print("exam_review_check OK")


if __name__ == "__main__":
    main()
