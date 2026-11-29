"""평가 E2 시험: 시험 틀, 출제(문제 은행 + AI 가짜), 자체 점검 경고, 검토(고치기·다시 만들기·은행에서 바꾸기·확인), 확정·A/B형, 확정 후 기록.
실행: python -m tests.exam_check"""
import re

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import exam
import report
from tests import fake_db as db

CALLS = []


def fake_ask(model, system, text, max_tokens, timeout=180):
    assert system.startswith("You write questions for an official"), system[:40]
    CALLS.append(text)
    page = 2 if "Chapter 1" in text else 6
    want = re.findall(r'(\d+) [A-Za-z\- ]+ \("(\w+)", difficulty "(\w+)"\)', text.split("Write these questions:")[1].split("\n")[0])
    qs = []
    for n, kind, diff in want:
        for i in range(int(n)):
            tag = f"{kind}-{diff}-{len(CALLS)}-{i}"
            if kind == "ox":
                qs.append({"kind": "ox", "difficulty": diff, "question": f"OX 문장 {tag}", "answer": i % 2, "page": page})
            elif kind == "mc":
                ch = ["가", "나", "다", "라"]
                if i == 0:
                    ch = ["아주 길게 풀어 쓴 정답 보기 문장입니다", "짧음", "짧다", "짧게"]
                qs.append({"kind": "mc", "difficulty": diff, "question": f"객관식 {tag}", "choices": ch, "answer": 0,
                           "page": page, "flags": ["two_answers"] if diff == "normal" else []})
            elif kind == "word":
                qs.append({"kind": "word", "difficulty": diff, "question": f"단답 {tag}", "model_answer": f"용어{tag}",
                           "accept": ["TERM"], "page": page})
            else:
                qs.append({"kind": "short", "difficulty": diff, "question": f"서술 {tag}", "model_answer": "모범",
                           "rubric": [{"point": "핵심1", "score": 4}, {"point": "핵심2", "score": 3}], "page": page})
    qs.append({"kind": "mc", "question": "보기 3개 (버림)", "choices": ["a", "b", "c"], "answer": 0})
    return {"questions": qs}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    report.configured = lambda: True
    daily._ask = fake_ask
    exam._start_generate = exam.run_generate        # 시험에서는 바로 실행
    exam.random.seed(1)
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course=None):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    students = [user(f"s{i}", "student", cid) for i in range(3)]
    user("t1", "teacher", cid)
    user("t2", "teacher", other)
    user("st", "staff")
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S0, T1, T2, ST = tok("s0"), tok("t1"), tok("t2"), tok("st")

    # 교재: 2장 (1장 = PDF 1~5쪽, 2장 = 6~10쪽)
    toc = [{"title": "Part 1", "page": 1, "chapters": [{"title": "Chapter 1 Basics", "page": 1, "sections": []},
                                                       {"title": "Chapter 2 Gas", "page": 6, "sections": []}]}]
    bid = db.insert_rows("textbooks", {"title": "용접 교재", "pages": 10, "processed": 10, "status": "ready",
                                       "page_offset": 0, "toc": toc, "is_current": True, "show_students": True})[0]["id"]
    db.insert_rows("textbook_pages", [{"book_id": bid, "page": p, "image_path": f"tb/{p}.jpg", "text": f"쪽 {p} 글자 " * 80,
                                       "width": 100, "height": 140, "quality": 1} for p in range(1, 11)], returning=False)
    units = daily.book_units(db.TABLES["textbooks"][0])
    assert [u[0] for u in units] == ["0-0", "0-1"], units
    # 문제 은행: 장마다 객관식 3개, 1장 객관식 하나는 학생이 이미 받음
    bank = []
    for k, _, s, e in units:
        for i in range(3):
            bank.append(db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": k, "unit_title": k, "kind": "mc",
                                                          "question": f"은행 문제 {k} {i}", "choices": ["1", "2", "3", "4"],
                                                          "answer": 1, "model_answer": "", "explanation": "", "page": s,
                                                          "status": "active"})[0])
    seen = bank[0]["id"]
    db.insert_rows("daily_sets", {"user_id": students[0], "day": "2026-11-20", "book_id": bid, "question_ids": [seen]}, returning=False)
    # 2장은 반 오답률이 높음 (6번 중 5번 틀림)
    for i in range(6):
        db.insert_rows("daily_answers", {"user_id": students[i % 3], "day": f"2026-11-2{i}", "question_id": bank[3]["id"],
                                         "book_id": bid, "kind": "mc", "correct": i == 0}, returning=False)
    # 평가 항목 (이론)
    item = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 10, "sort": 0})[0]["id"]

    # ---- 권한 ----
    assert c.get(f"/exams/courses/{cid}", headers=S0).status_code == 403
    assert c.post(f"/exams/courses/{cid}/presets", headers=T2).status_code == 403
    assert c.post(f"/exams/courses/{cid}/presets", headers=ST).status_code == 403
    r = c.post(f"/exams/courses/{cid}/presets", headers=T1)
    assert r.status_code == 200 and r.json()["created"] == 3, r.text
    assert c.post(f"/exams/courses/{cid}/presets", headers=T1).json()["created"] == 0   # 두 번 눌러도 그대로
    d = c.get(f"/exams/courses/{cid}", headers=T1).json()
    assert [e["title"] for e in d["exams"]] == ["용접이론", "조선이론", "종합이론"], d["exams"]
    weld = d["exams"][0]
    assert weld["item_id"] == item and weld["item_name"] == "용접이론" and weld["target"] == 40 and weld["target_points"] == 100, weld
    assert d["books"][0]["units"][1]["key"] == "0-1" and d["can_grade"]
    staff_view = c.get(f"/exams/courses/{cid}", headers=ST).json()
    assert staff_view["can_grade"] is False and staff_view["books"] == []
    eid = weld["id"]
    assert c.get(f"/exams/{eid}", headers=ST).status_code == 403
    assert c.get(f"/exams/{eid}", headers=T2).status_code == 403

    # ---- 틀 고치기 ----
    assert c.patch(f"/exams/{eid}", json={"difficulty": {"easy": 50, "normal": 10, "hard": 10}}, headers=T1).status_code == 400
    assert c.patch(f"/exams/{eid}", json={"title": " "}, headers=T1).status_code == 400
    assert c.patch(f"/exams/{eid}", json={"counts": {"mc": 61}}, headers=T1).json()  # 61 → 60 으로 자름
    r = c.patch(f"/exams/{eid}", json={"counts": {"ox": 4, "mc": 6, "word": 2, "short": 2}, "points": {"ox": 5, "mc": 5, "word": 10, "short": 10},
                                      "difficulty": {"easy": 50, "normal": 50, "hard": 0}, "bank_percent": 50,
                                      "lesson_note": "오늘 수업: 예열", "exam_at": "2026-12-15T00:00:00Z", "room": "이론실 2"}, headers=T1)
    assert r.status_code == 200, r.text
    assert c.post(f"/exams/courses/{cid}", json={"title": ""}, headers=T1).status_code == 400
    r = c.post(f"/exams/courses/{cid}", json={"title": "모의", "units": ["0-0", "없는장"]}, headers=T1)
    assert r.status_code == 200, r.text
    mock = next(e for e in db.TABLES["exams"] if e["title"] == "모의")
    assert [u["key"] for u in mock["units"]] == ["0-0"], mock["units"]
    assert c.delete(f"/exams/{mock['id']}", headers=T1).status_code == 200

    # ---- 출제 ----
    r = c.post(f"/exams/{eid}/generate", json={}, headers=T1)
    assert r.status_code == 200, r.text
    d = c.get(f"/exams/{eid}", headers=T1).json()
    qs = d["questions"]
    st = d["stats"]
    assert d["exam"]["status"] == "review" and len(qs) == 14, (d["exam"], len(qs))
    assert {k: v["have"] for k, v in st["by_kind"].items()} == {"ox": 4, "mc": 6, "word": 2, "short": 2}, st["by_kind"]
    bank_qs = [q for q in qs if q["source"] == "bank"]
    assert len(bank_qs) == 3 and all(q["kind"] == "mc" for q in bank_qs), bank_qs   # 객관식 6 × 50% (은행에 객관식만 있음)
    picked_bank = {x["bank_id"] for x in db.TABLES["exam_questions"] if x.get("bank_id")}
    assert seen not in picked_bank                                                    # 학생이 이미 받은 문제는 안 냄
    assert [q["sort"] for q in qs] == list(range(1, 15))
    assert [q["kind"] for q in qs] == ["ox"] * 4 + ["mc"] * 6 + ["word"] * 2 + ["short"] * 2
    assert st["points"] == 4 * 5 + 6 * 5 + 2 * 10 + 2 * 10
    u2 = next(u for u in st["units"] if u["key"] == "0-1")
    assert u2["wrong_pct"] == 83 and u2["tries"] == 6, st["units"]
    ai = [q for q in qs if q["source"] == "ai"]
    assert sum(1 for q in ai if q["unit_key"] == "0-1") > sum(1 for q in ai if q["unit_key"] == "0-0"), ai   # 많이 틀린 장에 더
    assert any("오늘 수업: 예열" in t for t in CALLS) and any("often gets this chapter wrong" in t for t in CALLS)
    # 자체 점검 경고
    flags = {f for q in qs for f in q["flags"]}
    assert {"long_answer", "two_answers"} <= flags, flags
    assert all(q["checked"] is False for q in qs)
    assert all(q["rubric"] and sum(r["score"] for r in q["rubric"]) == 7 for q in qs if q["kind"] == "short")
    # 학생 쪽에는 문제가 안 나옴
    assert c.get(f"/exams/{eid}", headers=S0).status_code == 403

    # ---- 검토 ----
    mc = next(q for q in qs if q["kind"] == "mc" and "long_answer" in q["flags"])
    bad = {"kind": "mc", "question": "고친 문제", "choices": ["a", "a", "b", "c"], "answer": 0}
    assert c.put(f"/exams/{eid}/questions/{mc['id']}", json=bad, headers=T1).json()["detail"]["code"] == "ex_choices_4"
    edit = {"kind": "mc", "question": "고친 문제", "choices": ["가", "나", "다", "라"], "answer": 2, "page": 3, "difficulty": "hard",
            "unit_key": "0-0", "explanation": "해설"}
    assert c.put(f"/exams/{eid}/questions/{mc['id']}", json=edit, headers=T1).status_code == 200
    q2 = next(q for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"] if q["id"] == mc["id"])
    assert q2["question"] == "고친 문제" and q2["answer"] == 2 and q2["flags"] == [] and q2["difficulty"] == "hard", q2
    # 단답 정답이 다른 문항에 드러나면 경고
    word = next(q for q in qs if q["kind"] == "word")
    ox = next(q for q in qs if q["kind"] == "ox")
    c.put(f"/exams/{eid}/questions/{ox['id']}", json={"kind": "ox", "question": f"{word['model_answer']} 은 맞다", "answer": 0,
                                                      "page": 2, "unit_key": "0-0"}, headers=T1)
    wq = next(q for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"] if q["id"] == word["id"])
    assert "leak" in wq["flags"], wq
    # 근거 쪽이 범위 밖이면 경고
    c.put(f"/exams/{eid}/questions/{ox['id']}", json={"kind": "ox", "question": "다른 문장", "answer": 1, "page": 99}, headers=T1)
    oq = next(q for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"] if q["id"] == ox["id"])
    assert "no_source" in oq["flags"], oq
    # 다시 만들기 / 은행에서 바꾸기
    n_calls = len(CALLS)
    r = c.post(f"/exams/{eid}/questions/{ox['id']}/regenerate", headers=T1)
    assert r.status_code == 200 and len(CALLS) == n_calls + 1, r.text
    oq = next(q for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"] if q["id"] == ox["id"])
    assert oq["kind"] == "ox" and oq["question"].startswith("OX 문장") and oq["source"] == "ai", oq
    r = c.post(f"/exams/{eid}/questions/{mc['id']}/bank", headers=T1)
    assert r.status_code == 200, r.text
    mq = next(q for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"] if q["id"] == mc["id"])
    assert mq["source"] == "bank" and mq["question"].startswith("은행 문제"), mq
    # 남은 은행 문제를 다 쓰면 바꿀 게 없음
    r = c.post(f"/exams/{eid}/questions/{mc['id']}/bank", headers=T1)
    r = c.post(f"/exams/{eid}/questions/{mc['id']}/bank", headers=T1)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "ex_bank_empty", r.text
    # 교사 직접 추가 (서술형: 채점 기준이 없으면 확인 못 함)
    r = c.post(f"/exams/{eid}/questions", json={"kind": "short", "question": "직접 쓴 서술형", "model_answer": "답"}, headers=T1)
    assert r.status_code == 200, r.text
    mine = r.json()["id"]
    assert c.post(f"/exams/{eid}/questions/{mine}/check", json={}, headers=T1).json()["detail"]["code"] == "ex_rubric_required"
    c.put(f"/exams/{eid}/questions/{mine}", json={"kind": "short", "question": "직접 쓴 서술형", "model_answer": "답",
                                                  "rubric": [{"point": "핵심", "score": 10}]}, headers=T1)
    assert c.post(f"/exams/{eid}/questions/{mine}/check", json={}, headers=T1).status_code == 200
    assert c.delete(f"/exams/{eid}/questions/{mine}", headers=T1).status_code == 200

    # ---- 확정 ----
    r = c.post(f"/exams/{eid}/lock", headers=T1)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "ex_unchecked" and r.json()["detail"]["n"] == 14, r.text
    # 한꺼번에 확인: 채점 기준 없는 서술형은 건너뜀, 학생·다른 반 교사 막힘, 확인 취소도 됨
    r = c.post(f"/exams/{eid}/questions", json={"kind": "short", "question": "기준 없는 서술형", "model_answer": "답"}, headers=T1)
    norub = r.json()["id"]
    all_ids = [q["id"] for q in c.get(f"/exams/{eid}", headers=T1).json()["questions"]]
    assert c.post(f"/exams/{eid}/questions/check-many", json={"ids": all_ids}, headers=S0).status_code == 403
    r = c.post(f"/exams/{eid}/questions/check-many", json={"ids": all_ids}, headers=T1)
    assert r.status_code == 200 and r.json() == {"done": 14, "skipped": [norub]}, r.text
    assert c.get(f"/exams/{eid}", headers=T1).json()["exam"]["checked"] == 14
    r = c.post(f"/exams/{eid}/questions/check-many", json={"ids": all_ids[:2], "checked": False}, headers=T1)
    assert r.json()["done"] == 2 and c.get(f"/exams/{eid}", headers=T1).json()["exam"]["checked"] == 12
    assert c.delete(f"/exams/{eid}/questions/{norub}", headers=T1).status_code == 200
    c.post(f"/exams/{eid}/questions/check-many", json={"ids": all_ids[:2]}, headers=T1)
    assert c.post(f"/exams/{eid}/lock", headers=T1).status_code == 200
    d = c.get(f"/exams/{eid}", headers=T1).json()
    assert d["exam"]["status"] == "locked" and d["exam"]["forms_ready"] and d["exam"]["checked"] == 14
    forms = db.TABLES["exams"][0]["forms"] if db.TABLES["exams"][0]["id"] == eid else next(e for e in db.TABLES["exams"] if e["id"] == eid)["forms"]
    ids = [q["id"] for q in d["questions"]]
    assert forms["A"]["order"] == ids and sorted(forms["B"]["order"]) == sorted(ids)
    kinds = {q["id"]: q["kind"] for q in d["questions"]}
    assert [kinds[i] for i in forms["B"]["order"]] == [kinds[i] for i in ids]        # 종류 순서는 그대로
    assert set(forms["B"]["perm"]) == {q["id"] for q in d["questions"] if q["kind"] == "mc"}
    assert all(sorted(p) == [0, 1, 2, 3] and p != [0, 1, 2, 3] for p in forms["B"]["perm"].values())
    # 확정 뒤: 틀·삭제·다시 만들기 막힘, 고치기는 기록이 남음
    assert c.patch(f"/exams/{eid}", json={"minutes": 30}, headers=T1).json()["detail"]["code"] == "exam_locked"
    assert c.delete(f"/exams/{eid}", headers=T1).status_code == 409
    assert c.post(f"/exams/{eid}/questions/{ox['id']}/regenerate", headers=T1).status_code == 409
    assert c.post(f"/exams/{eid}/generate", json={}, headers=T1).status_code == 409
    assert c.put(f"/exams/{eid}/questions/{ox['id']}", json={"kind": "mc", "question": "x", "choices": ["1", "2", "3", "4"], "answer": 0},
                 headers=T1).json()["detail"]["code"] == "ex_locked_kind"
    r = c.put(f"/exams/{eid}/questions/{ox['id']}", json={"kind": "ox", "question": "확정 뒤 고친 문장", "answer": 1, "page": 2}, headers=T1)
    assert r.status_code == 200, r.text
    d = c.get(f"/exams/{eid}", headers=T1).json()
    oq = next(q for q in d["questions"] if q["id"] == ox["id"])
    assert oq["checked"] is True and oq["question"] == "확정 뒤 고친 문장"
    assert [x["action"] for x in d["changes"]][:2] == ["edit", "lock"] and d["changes"][0]["by"] == "t1" and d["changes"][0]["no"] == oq["sort"]
    log = next(x for x in db.TABLES["exam_changes"] if x["action"] == "edit")
    assert log["before"]["question"] != log["after"]["question"]
    # 확정 취소 → 다시 검토
    assert c.post(f"/exams/{eid}/unlock", headers=T1).status_code == 200
    d = c.get(f"/exams/{eid}", headers=T1).json()
    assert d["exam"]["status"] == "review" and not d["exam"]["forms_ready"] and d["changes"][0]["action"] == "unlock"
    # 근거 쪽 그림
    r = c.get(f"/exams/{eid}/page/3", headers=T1)
    assert r.status_code == 200 and r.json()["page"] == 3, r.text
    assert c.get(f"/exams/{eid}/page/3", headers=S0).status_code == 403
    # 다시 출제(바꾸기): 확인한 문항은 남고 모자란 만큼만
    c.post(f"/exams/{eid}/questions/{ox['id']}/check", json={"checked": False}, headers=T1)
    r = c.post(f"/exams/{eid}/generate", json={"replace": True}, headers=T1)
    assert r.status_code == 200, r.text
    d = c.get(f"/exams/{eid}", headers=T1).json()
    assert len(d["questions"]) == 14 and d["exam"]["checked"] == 13, (len(d["questions"]), d["exam"]["checked"])
    print("exam_check OK")


if __name__ == "__main__":
    main()
