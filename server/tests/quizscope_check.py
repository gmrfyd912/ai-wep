"""본문 쪽에서만 문제 만들기 + 엉뚱한 문제 정리 + 매일 문제 한 바퀴 시험 (박사 요청 2026-12-10). Claude 는 가짜.
실행: python -m tests.quizscope_check"""
import random
from datetime import date, timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import quiz_scope
import report
from tests import fake_db as db
from tests.textbook_check import H

BODY = "용접은 두 금속을 열로 녹여 붙이는 방법이다. 아크 용접은 전기 아크의 열을 쓴다. 보호 가스는 용융지를 공기로부터 지킨다."
QUIZ = ("1. 아크 용접의 원리를 설명하시오.\n2. 보호 가스의 역할을 설명하시오.\n3. 다음 중 옳은 것은?\n"
        "① 가 ② 나 ③ 다 ④ 라\n4. 틀린 것은? ① 가 ② 나 ③ 다 ④ 라")
INFO = "지은이 홍길동\n발행인 김철수\nISBN 978-89-0000-000-0\n무단 전재 금지"
SENT = []


def fake_ask(model, system, text, max_tokens, timeout=180):
    assert system is daily.QUIZ_SYSTEM
    SENT.append(text)
    pages = [int(x) for x in __import__("re").findall(r"\[p\.(\d+)\]", text)]
    return {"questions": [
        {"kind": "mc", "question": f"아크 용접 문제 {pages[0]}", "choices": ["가", "나", "다", "라"], "answer": 1,
         "explanation": "", "page": pages[0]},
        {"kind": "mc", "question": "이 교재를 펴낸 곳은?", "choices": ["가", "나", "다", "라"], "answer": 0,
         "explanation": "", "page": pages[0]},  # 책 자체를 묻는 문제 → 버림
        {"kind": "mc", "question": "보호 가스 문제", "choices": ["가", "나", "다", "라"], "answer": 2,
         "explanation": "", "page": 9},  # 문제 쪽(9)을 근거로 → 가까운 본문 쪽으로
    ]}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    report.configured = lambda: True
    daily._ask = fake_ask
    daily.UNIT_TEXT_MIN = 1
    daily._start_quiz_job = daily.run_quiz_job
    c = TestClient(server.app)

    def user(lid, role):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        tok = c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]
        return u["id"], H(tok)

    s1, S1 = user("s1", "student")
    ad, A = user("ad", "admin")

    # 쪽 판별
    assert quiz_scope.page_kind(BODY) is None
    assert quiz_scope.page_kind(QUIZ) == "quiz"
    assert quiz_scope.page_kind(INFO) == "info"
    assert quiz_scope.parse_pages("45, 120-122 300~301") == {45, 120, 121, 122, 300, 301}
    assert quiz_scope.parse_pages("4a") is None

    # 교재 14쪽: 1 표지, 2 책 정보, 3 차례 | 1장 4~9 (9 = 장 끝 문제) | 2장 10~11 | 부록 12~13 | 기출 14
    texts = {1: "용접 교재", 2: INFO, 3: "차례 1장 ... 4", 4: BODY, 5: BODY, 6: BODY, 7: BODY, 8: BODY, 9: QUIZ,
             10: BODY, 11: BODY, 12: BODY, 13: BODY, 14: QUIZ}
    toc = [{"title": "제1편 용접", "page": 4, "chapters": [{"title": "제1장 용접 개요", "page": 4, "sections": []},
                                                        {"title": "제2장 아크 용접", "page": 10, "sections": []}]},
           {"title": "부록", "page": 12, "chapters": []},
           {"title": "2023년 제1회 기출문제", "page": 14, "chapters": []}]
    bid = db.insert_rows("textbooks", {"title": "교재", "pages": 14, "processed": 14, "page_offset": 0, "toc": toc,
                                       "is_current": True, "status": "ready", "show_students": True, "use_for_ai": True,
                                       "updated_at": "1"})[0]["id"]
    db.insert_rows("textbook_pages", [{"book_id": bid, "page": p, "text": t} for p, t in texts.items()])

    info = c.get(f"/admin/textbooks/{bid}/quiz", headers=A).json()
    units = {u["title"]: u for u in info["units"]}
    assert units["제1편 용접 › 제1장 용접 개요"]["body"] and units["제1편 용접 › 제1장 용접 개요"]["body_pages"] == 5, units
    assert not units["부록"]["body"] and units["부록"]["reason"] == "title", units
    assert not units["2023년 제1회 기출문제"]["body"], units
    sc = info["scope"]
    assert sc["front_end"] == 3 and sc["body_count"] == 7, sc
    assert {"page": 9, "reason": "quiz"} in sc["skipped"], sc

    # 문제 만들기: 본문 장만, 본문 쪽 글만
    r = c.post(f"/admin/textbooks/{bid}/quiz", json={"counts": {"mc": 3}}, headers=A)
    assert r.status_code == 200, r.text
    assert len(SENT) == 2, (len(SENT), db.TABLES["textbooks"][0].get("quiz_error"))  # 1장·2장만 (부록·기출 안 감)
    assert "[p.9]" not in SENT[0] and "[p.4]" in SENT[0] and "[p.2]" not in SENT[0], SENT[0]
    qs = db.TABLES["quiz_questions"]
    assert len(qs) == 4 and not any("펴낸" in q["question"] for q in qs), qs
    assert all(q["page"] in (4, 5, 6, 7, 8, 10, 11) for q in qs), [q["page"] for q in qs]
    # 부록만 고르면 만들 것이 없음
    k_app = units["부록"]["key"]
    assert c.post(f"/admin/textbooks/{bid}/quiz", json={"units": [k_app]}, headers=A).status_code == 400

    # 관리자 조정: 부록을 본문으로, 5쪽 빼기, 9쪽 다시 넣기
    assert c.put(f"/admin/textbooks/{bid}/quiz-scope", json={"skip": "5,x"}, headers=A).status_code == 400
    r = c.put(f"/admin/textbooks/{bid}/quiz-scope", json={"units": {k_app: True}, "skip": "5", "keep": "9"}, headers=A)
    assert r.status_code == 200, r.text
    u2 = {u["title"]: u for u in r.json()["units"]}
    assert u2["부록"]["body"] and not u2["부록"]["auto_body"] and u2["제1편 용접 › 제1장 용접 개요"]["body_pages"] == 5, u2
    assert {"page": 5, "reason": "manual"} in r.json()["scope"]["skipped"]
    r = c.put(f"/admin/textbooks/{bid}/quiz-scope", json={"units": {k_app: False}, "skip": "", "keep": ""}, headers=A)
    assert r.json()["scope"]["body_count"] == 7

    # 기존 엉뚱한 문제 찾기·정리
    def add(q, page, unit, src="admin"):
        return db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": unit, "unit_title": "", "kind": "mc",
                                                 "question": q, "choices": ["가", "나", "다", "라"], "answer": 0, "page": page,
                                                 "status": "active", "translations": {}, "source": src})[0]["id"]
    k1 = units["제1편 용접 › 제1장 용접 개요"]["key"]
    bad_author = add("이 책을 쓴 저자는 누구인가?", 4, k1)
    bad_app = add("표 A의 용접 전류 값은?", 12, k_app)
    bad_quizpage = add("문제 쪽에서 나온 문제", 9, k1)
    keep_exam = add("시험에서 은행으로 보낸 기출 문제", 14, k_app, src="exam")
    good = add("아크 용접에서 보호 가스의 역할은?", 4, k1)
    db.insert_rows("daily_answers", {"user_id": s1, "day": "2026-12-01", "question_id": bad_app, "kind": "mc", "answer": "0"})
    r = c.get(f"/admin/textbooks/{bid}/off-topic", headers=A).json()
    ids = [x["id"] for x in r["items"]]
    assert set(ids) == {bad_author, bad_app, bad_quizpage}, r
    assert r["counts"]["meta"] == 1 and r["counts"]["unit"] == 1 and r["counts"]["quiz"] == 1, r
    assert c.get(f"/admin/textbooks/{bid}/off-topic", headers=S1).status_code == 403
    r = c.post(f"/admin/textbooks/{bid}/off-topic/cleanup", json={"ids": ids + [good]}, headers=A).json()
    assert r["deleted"] == 2 and r["hidden"] == 1 and r["backup"], r
    left = {q["id"]: q for q in db.TABLES["quiz_questions"]}
    assert bad_author not in left and bad_quizpage not in left and left[bad_app]["status"] == "hidden", left.keys()
    assert good in left and keep_exam in left
    assert any(k.endswith(".json") for k in db.FILES), db.FILES.keys()
    assert c.get(f"/admin/textbooks/{bid}/quiz", headers=A).json()["last_cleanup"]["deleted"] == 2
    r = c.post(f"/admin/textbooks/{bid}/off-topic/undo", headers=A).json()
    assert r == {"restored": 2, "shown": 1}, r
    left = {q["id"]: q for q in db.TABLES["quiz_questions"]}
    assert bad_author in left and left[bad_app]["status"] == "active"
    assert c.post(f"/admin/textbooks/{bid}/off-topic/undo", headers=A).status_code == 404
    c.post(f"/admin/textbooks/{bid}/off-topic/cleanup", json={"ids": [bad_author, bad_app, bad_quizpage]}, headers=A)

    # 매일 문제 한 바퀴: 객관식 은행 N개, 하루 2개 → N/2 일 동안 겹치지 않고, 그다음엔 오래전 것부터
    db.TABLES["quiz_questions"].clear()
    for i in range(12):
        add(f"용접 문제 {i}", 4 if i < 6 else 10, k1 if i < 6 else units["제1편 용접 › 제2장 아크 용접"]["key"])
    add("용접 문제 0", 5, k1)  # 글이 같은 문제 (은행에 겹쳐 들어감) → 하나로 봄
    daily._save_setting("daily", {"ox": 0, "mc": 2, "word": 0, "short": 0})
    random.seed(3)
    book = db.TABLES["textbooks"][0]
    day0 = date(2026, 12, 1)
    seen_text = []
    for d in range(6):
        day = day0 + timedelta(days=d)
        ids = daily.pick_questions(s1, book, day, focus=())
        db.insert_rows("daily_sets", {"user_id": s1, "day": day.isoformat(), "book_id": bid, "question_ids": ids})
        texts_ = [next(q["question"] for q in db.TABLES["quiz_questions"] if q["id"] == i) for i in ids]
        assert len(ids) == 2, ids
        seen_text += texts_
    assert len(set(seen_text)) == 12, seen_text  # 6일 × 2개 = 12개, 하나도 안 겹침 (같은 글 문제 포함)
    first_two = set(seen_text[:2])
    day = day0 + timedelta(days=6)
    ids = daily.pick_questions(s1, book, day, focus=())
    again = {next(q["question"] for q in db.TABLES["quiz_questions"] if q["id"] == i) for i in ids}
    assert again == first_two, (again, first_two)  # 한 바퀴 뒤엔 가장 오래전에 받은 문제부터
    print("quizscope_check OK")


if __name__ == "__main__":
    main()
