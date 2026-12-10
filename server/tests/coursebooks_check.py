"""과정별 교재 시험 (박사 요청 2026-12-10): 과정마다 교재 여러 권, 고르지 않은 과정은 ★ 기본 교재,
교재 보기·쪽 그림 권한, 매일 문제 고르게 섞기, 웰디 교재 고르기, 돌발 OX·학습 보드·조선소·시험 교재.
실행: python -m tests.coursebooks_check"""
from datetime import date, timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import textbook
import tutor
from tests import fake_db as db
from tests.textbook_check import H


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)

    def user(lid, role):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        tok = c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]
        return u["id"], H(tok)

    s1, S1 = user("s1", "student")
    s2, S2 = user("s2", "student")
    t1, T1 = user("t1", "teacher")
    ad, A = user("ad", "admin")
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 0})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 1})[0]["id"]
    db.insert_rows("user_courses", [{"user_id": s1, "course_id": c1, "course_role": None},
                                    {"user_id": s2, "course_id": c2, "course_role": None},
                                    {"user_id": t1, "course_id": c1, "course_role": "homeroom"}])

    def book(title, cur, words):
        b = db.insert_rows("textbooks", {"title": title, "pages": 3, "processed": 3, "page_offset": 0,
                                         "toc": [{"title": title, "page": 1, "chapters": [{"title": "1장", "page": 1, "sections": []}]}],
                                         "is_current": cur, "status": "ready", "show_students": True, "use_for_ai": True,
                                         "created_at": f"2026-12-0{1 + int(cur)}", "updated_at": title})[0]
        db.insert_rows("textbook_pages", [{"book_id": b["id"], "page": p, "text": words, "image_path": f"{b['id']}/{p}.jpg"}
                                          for p in (1, 2, 3)])
        for i in range(6):
            db.insert_rows("quiz_questions", {"book_id": b["id"], "unit_key": "0-0", "unit_title": "1장", "kind": "mc",
                                              "question": f"{title} 문제 {i}", "choices": ["가", "나", "다", "라"], "answer": 0,
                                              "page": 1, "status": "active", "translations": {}})
        return b["id"]
    D = book("기술사 교재", True, "용접 일반 이론")
    BA = book("A 교재", False, "피복 아크 용접 봉 전류")
    BB = book("B 교재", False, "선박 구조 늑골 외판 갑판")

    # 처음엔 모두 ★ 기본 교재
    r = c.get("/textbook", headers=S1).json()
    assert r["book"]["id"] == D and [b["id"] for b in r["books"]] == [D], r
    # 과정 교재 고르기: 권한, 잘못된 교재
    assert c.get(f"/manage/courses/{c1}/textbooks", headers=T1).status_code == 403
    assert c.put(f"/manage/courses/{c1}/textbooks", json={"book_ids": ["x"]}, headers=A).status_code == 400
    r = c.put(f"/manage/courses/{c1}/textbooks", json={"book_ids": [BA, BB]}, headers=A)
    assert r.status_code == 200 and r.json()["picked"] == [BA, BB], r.text
    assert len(c.get(f"/manage/courses/{c1}/textbooks", headers=A).json()["books"]) == 3

    # 교육생 1(과정 1) = A·B, 교육생 2(과정 2, 안 고름) = 기본 교재, 교사(과정 1) = A·B, 관리자 = 모두
    r = c.get("/textbook", headers=S1).json()
    assert [b["id"] for b in r["books"]] == [BA, BB] and r["book"]["id"] == BA, r
    assert c.get(f"/textbook?book_id={BB}", headers=S1).json()["book"]["id"] == BB
    assert c.get(f"/textbook?book_id={D}", headers=S1).json()["book"]["id"] == BA  # 볼 수 없는 교재는 무시
    assert [b["id"] for b in c.get("/textbook", headers=S2).json()["books"]] == [D]
    assert [b["id"] for b in c.get("/textbook", headers=T1).json()["books"]] == [BA, BB]
    assert len(c.get("/textbook", headers=A).json()["books"]) == 3
    # 쪽 그림: 자기 과정 교재만
    assert c.get(f"/textbook/pages?book_id={BB}&start=1&end=2", headers=S1).status_code == 200
    assert c.get(f"/textbook/pages?book_id={D}&start=1&end=2", headers=S1).status_code == 403
    assert c.get(f"/textbook/pages?book_id={BA}&start=1&end=2", headers=S2).status_code == 403
    # 마지막으로 보던 교재를 기억
    c.post("/textbook/progress", json={"book_id": BB, "done": [1], "last": 1}, headers=S1)
    assert c.get("/textbook", headers=S1).json()["book"]["id"] == BB

    # 매일 문제: 하루 객관식 3개 → A·B 에서 고르게 (날마다 시작 교재 바꿈)
    daily._save_setting("daily", {"ox": 0, "mc": 3, "word": 0, "short": 0})
    books = textbook.books_for({"id": s1, "role": "student"})
    by_book = {q["id"]: q["book_id"] for q in db.TABLES["quiz_questions"]}
    totals = {BA: 0, BB: 0}
    for d in range(4):
        day = date(2026, 12, 1) + timedelta(days=d)
        ids = daily.pick_multi(s1, books, day)
        db.insert_rows("daily_sets", {"user_id": s1, "day": day.isoformat(), "book_id": BA, "question_ids": ids})
        assert len(ids) == 3 and {by_book[i] for i in ids} == {BA, BB}, ids
        for i in ids:
            totals[by_book[i]] += 1
    assert totals[BA] == totals[BB] == 6, totals  # 4일 × 3개 = 12개, 6개씩
    # 한 교재에 문제가 없으면 다른 교재에서 채움
    db.TABLES["quiz_questions"] = [q for q in db.TABLES["quiz_questions"] if q["book_id"] != BB]
    ids = daily.pick_multi(s1, books, date(2026, 12, 9))
    assert len(ids) == 3, ids
    d = c.get("/daily", headers=S1).json()
    assert d["ready"] and d["total"] == 3, d
    assert c.get("/daily", headers=S2).json()["total"] == 3

    # 웰디: 보던 교재가 있으면 그것, 없으면 질문 낱말이 잘 맞는 교재
    u1 = {"id": s1, "role": "student"}
    assert tutor.pick_book(u1, "늑골 외판이 뭐야?")["id"] == BB
    assert tutor.pick_book(u1, "피복 아크 용접 전류")["id"] == BA
    assert tutor.pick_book(u1, "아무 말", book_id=BA)["id"] == BA
    assert tutor.pick_book({"id": s2, "role": "student"}, "늑골")["id"] == D

    # 돌발 OX: 반 교재 중에서 고르기 (교사 = 과정 1 → A·B)
    db.insert_rows("quiz_questions", {"book_id": BB, "unit_key": "0-0", "unit_title": "1장", "kind": "ox",
                                      "question": "갑판은 배 위 바닥이다", "answer": 1, "page": 2, "status": "active", "translations": {}})
    r = c.get(f"/live/setup?course_id={c1}", headers=T1).json()
    assert [b["id"] for b in r["books"]] == [BA, BB] and r["book"]["id"] == BA, r
    r = c.get(f"/live/setup?course_id={c1}&book_id={BB}", headers=T1).json()
    assert r["book"]["id"] == BB and r["units"][0]["ox"] == 1, r
    assert c.get(f"/live/setup?course_id={c1}&book_id={D}", headers=T1).json()["book"]["id"] == BA  # 반 교재 아님
    r = c.post("/live/pick", json={"course_id": c1, "book_id": BB}, headers=T1).json()
    assert r["question"]["question"] == "갑판은 배 위 바닥이다", r
    assert c.get(f"/live/bank?course_id={c1}&book_id={BB}", headers=T1).json()["items"][0]["page"] == 2
    assert c.get(f"/live/bank?course_id={c2}&book_id={BB}", headers=T1).status_code == 404  # 안 맡은 반
    # 학습 보드: 교재 목록, 반 고르면 그 반 첫 교재
    r = c.get("/study-board", headers=S1).json()
    assert [b["id"] for b in r["books"]] == [BA, BB], r["books"]
    assert c.get(f"/study-board?book_id={BA}", headers=S1).json()["book"]["id"] == BA
    assert c.get(f"/study-board?course={c1}", headers=A).json()["book"]["id"] == BA
    # '웰디의 조선소'·이론 시험 기본 교재 = 그 반 첫 교재
    assert textbook.main_book(s1)["id"] == BA and textbook.main_book(s2)["id"] == D
    import exam
    assert exam._default_row(c1, "용접이론", None, ad)["book_id"] == BA
    assert exam._default_row(c2, "용접이론", None, ad)["book_id"] == D

    # 과정 교재를 비우면 다시 기본 교재
    c.put(f"/manage/courses/{c1}/textbooks", json={"book_ids": []}, headers=A)
    assert [b["id"] for b in c.get("/textbook", headers=S1).json()["books"]] == [D]
    print("coursebooks_check OK")


if __name__ == "__main__":
    main()
