"""수업 요약 복습 문제 시험: 요약과 같이 만들기·개수 바꿔 다시 만들기·고치기·빼기·하나 더·보내기·
교육생 풀기와 채점(4종류)·교사 결과·점수 넣기·틀린 문제 다음 날 한 번 더·모르겠어요 표시 반영·조선소 보상·지난 수업 복습 OX·끄기.
실행: python -m tests.lesson_quiz_check"""
import os
from datetime import timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import game
import lesson_quiz
import lessons
import live
import push
import report
from tests import fake_db as db

SUMMARY = {"title": "아크와 극성 기초", "points": ["아크 길이는 봉 지름만큼 유지한다.", "극성에 따라 용입이 달라진다.", "언더컷은 전류가 높을 때 생긴다."],
           "qa": [], "terms": [{"term": "언더컷", "meaning": "모재가 파인 결함"}]}
BANK = {
    "ox": {"kind": "ox", "question": "아크 길이가 길어지면 스패터가 줄어든다.", "answer": 1, "explanation": "길어지면 스패터가 늘어난다."},
    "mc": {"kind": "mc", "question": "용접봉 각도로 알맞은 것은?", "choices": ["30도", "50도", "70~80도", "90도"], "answer": 2, "explanation": "진행 방향 70~80도."},
    "word": {"kind": "word", "question": "전류가 높을 때 모재가 파이는 결함은?", "model_answer": "언더컷", "accept": ["undercut"], "explanation": "언더컷이다."},
    "short": {"kind": "short", "question": "아크 길이가 길면 어떻게 되는지 쓰세요.", "model_answer": "스패터가 늘고 아크가 불안정해진다.",
              "points": ["스패터 증가", "아크 불안정"], "explanation": "길면 불안정하다."},
}


def main():
    db.install()
    os.environ.setdefault("SONIOX_API_KEY", "test_key")   # 수업 시작에 키가 있어야 함 (진짜로 부르지는 않음)
    db.SETTINGS["signup"] = {"avatar_required": False}
    pushed = []
    push.send = lambda ids, kind, name="", data=None: pushed.append((kind, name))
    live._bg = lambda fn, *a: fn(*a)
    report.configured = lambda: True
    asked = []
    grade = {"score": 8}

    def fake_ask(model, system, text, *a, **k):
        asked.append((system, text))
        if system.startswith("You summarize"):
            return dict(SUMMARY)
        if system.startswith("You write review quiz"):
            want = []
            for k2, word in (("ox", "OX"), ("mc", "multiple choice"), ("word", "one-word answer"), ("short", "descriptive answer")):
                import re
                m = re.search(rf"(\d+) {word} ", text.split("\n")[0])
                want += [dict(BANK[k2], question=f"{BANK[k2]['question']} #{i}", from_mark=(k2 == "ox" and i == 0)) for i in range(int(m.group(1)) if m else 0)]
            return {"questions": want + [{"kind": "mc", "question": "보기가 모자란 문제", "choices": ["a"], "answer": 0}]}
        if system.startswith("You check one fill-in"):
            return {"correct": False, "feedback": "다시 보세요"}
        if system.startswith("Translate welding quiz"):
            import json
            items = json.loads(text)["items"]
            return {"items": [{**i, "question": "VI " + i["question"], "choices": ["VI " + x for x in i["choices"]],
                               "explanation": "VI " + i["explanation"]} for i in items]}
        if "score" in system:
            if grade["score"] is None:
                raise RuntimeError("ai_busy")
            return {"score": grade["score"], "feedback": "좋아요"}
        return {}

    daily._ask = fake_ask
    lesson_quiz._bg = lambda fn, *a: fn(*a)
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("t2", "teacher"), ("s1", "student"), ("s2", "student"), ("s3", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 2})[0]["id"]
    for u, cid in (("t1", c1), ("s1", c1), ("s2", c1), ("t2", c2), ("s3", c2)):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": cid})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2, S1, S2, S3 = tok("admin"), tok("t1"), tok("t2"), tok("s1"), tok("s2"), tok("s3")

    def lesson(course, texts, started=None):
        row = {"course_id": course, "teacher_id": uid["t1"], "status": "ended", "seconds": 600, "line_count": len(texts),
               "started_at": (started or lessons._now()).isoformat()}
        lid = db.insert_rows("lessons", row)[0]["id"]
        db.insert_rows("lesson_lines", [{"lesson_id": lid, "seq": i, "at_s": i * 5, "text": t} for i, t in enumerate(texts)])
        return lid

    L1 = lesson(c1, ["아크 길이는 봉 지름만큼 유지합니다.", "웰디야 돌발 OX 내줘", "극성에 따라 용입이 달라집니다.", "전류가 높으면 언더컷이 생깁니다."],
                lessons._now() - timedelta(days=1))
    # 교육생이 모르겠다고 표시한 곳
    db.insert_rows("lesson_marks", [{"lesson_id": L1, "user_id": uid["s1"], "at_s": 10, "pos": 40, "ko": "극성에 따라 용입이 달라집니다."},
                                    {"lesson_id": L1, "user_id": uid["s2"], "at_s": 11, "pos": 60, "ko": "극성에 따라 용입이 달라집니다."}])

    # 1) 요약을 만들면 복습 문제도 같이 (처음 개수 OX 2 + 객관식 3)
    r = c.post(f"/lessons/{L1}/summary", headers=T1)
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    quiz_ask = [t for s, t in asked if s.startswith("You write review quiz")][-1]
    assert "2 OX" in quiz_ask and "3 multiple choice" in quiz_ask and "one-word" not in quiz_ask.split("\n")[0]
    assert "Parts trainees marked as hard to understand" in quiz_ask and "극성에 따라" in quiz_ask
    assert "웰디야" not in quiz_ask and "Key points of the class" in quiz_ask
    q = c.get(f"/lesson-summaries/{sid}/quiz", headers=T1).json()
    assert q["on"] and not q["sent"] and q["counts"] == {"ox": 2, "mc": 3, "word": 0, "short": 0}, q
    assert [x["kind"] for x in q["questions"]] == ["ox", "ox", "mc", "mc", "mc"] and q["questions"][0]["from_mark"]
    assert c.get(f"/lesson-summaries/{sid}/quiz", headers=T2).status_code == 403   # 남의 반
    assert c.get(f"/lesson-summaries/{sid}/quiz/mine", headers=S1).status_code == 403  # 아직 안 보냄

    # 2) 교사가 개수를 바꿔 다시 만들기 (4종류), 최대 넘으면 잘림
    assert c.post(f"/lesson-summaries/{sid}/quiz", json={}, headers=T1).json()["detail"]["code"] == "lq_no_count"
    r = c.post(f"/lesson-summaries/{sid}/quiz", json={"ox": 1, "mc": 1, "word": 1, "short": 1}, headers=T1).json()
    assert r["counts"] == {"ox": 1, "mc": 1, "word": 1, "short": 1}, r
    assert lesson_quiz.clean_counts({"ox": 9, "mc": 9, "word": 9, "short": 9}) == {"ox": 5, "mc": 5, "word": 0, "short": 0}
    qs = {x["kind"]: x for x in r["questions"]}
    assert qs["word"]["model_answer"] == "언더컷" and qs["word"]["choices"] == ["undercut"]

    # 3) 고치기·하나 더·빼기
    r = c.put(f"/lesson-quiz/{qs['ox']['id']}", json={"question": "아크가 길면 스패터가 늘어난다.", "answer": 0, "explanation": "맞다."}, headers=T1)
    assert r.status_code == 200 and r.json()["question"]["answer"] == 0, r.text
    assert c.put(f"/lesson-quiz/{qs['mc']['id']}", json={"question": "x", "choices": ["a", "b"], "answer": 0}, headers=T1).json()["detail"]["code"] == "lq_bad_question"
    assert c.put(f"/lesson-quiz/{qs['ox']['id']}", json={"question": "x", "answer": 0}, headers=T2).status_code == 403
    more = c.post(f"/lesson-summaries/{sid}/quiz/more", json={"kind": "ox"}, headers=T1).json()["question"]
    assert more["kind"] == "ox" and "Already written" in asked[-1][1]
    assert c.delete(f"/lesson-quiz/{more['id']}", headers=T1).status_code == 200
    assert len(c.get(f"/lesson-summaries/{sid}/quiz", headers=T1).json()["questions"]) == 4

    # 4) 보내기: 알림에 문제 수, 보낸 뒤에는 문제를 못 바꿈
    assert c.post(f"/lesson-summaries/{sid}/send", headers=T1).status_code == 200
    assert pushed[-1] == ("lesson_summary", "아크와 극성 기초 (+ Quiz 4)"), pushed
    assert c.post(f"/lesson-summaries/{sid}/quiz", json={"ox": 1}, headers=T1).json()["detail"]["code"] == "lq_sent"
    assert c.delete(f"/lesson-quiz/{qs['ox']['id']}", headers=T1).json()["detail"]["code"] == "lq_sent"

    # 5) 교육생: 자기 언어로 받고, 답하기 전에는 정답이 안 보임
    m = c.get(f"/lesson-summaries/{sid}/quiz/mine?lang=vi", headers=S1).json()
    assert m["total"] == 4 and m["answered"] == 0 and not m["done"], m
    assert all("answer" not in x and "explanation" not in x and x["mine"] is None for x in m["questions"])
    assert m["questions"][0]["question"].startswith("VI ") and m["questions"][0]["translated"]
    assert [x["choices"] for x in m["questions"] if x["kind"] == "word"] == [[]]   # 다른 정답 목록은 안 보냄
    assert c.get(f"/lesson-summaries/{sid}/quiz/mine", headers=S3).status_code == 403  # 다른 반
    ids = {x["kind"]: x["id"] for x in m["questions"]}

    # OX 틀림, 객관식 맞음, 단답형은 정답 목록과 같으면 바로, 서술형은 AI
    r = c.post(f"/lesson-quiz/{ids['ox']}/answer", json={"answer": 1, "lang": "vi"}, headers=S1).json()
    assert r["question"]["mine"]["correct"] is False and r["question"]["answer"] == 0 and r["question"]["explanation"].startswith("VI "), r
    assert c.post(f"/lesson-quiz/{ids['ox']}/answer", json={"answer": 0}, headers=S1).json()["detail"]["code"] == "dq_answered"
    assert c.post(f"/lesson-quiz/{ids['mc']}/answer", json={"answer": 9}, headers=S1).json()["detail"]["code"] == "dq_bad_answer"
    assert c.post(f"/lesson-quiz/{ids['mc']}/answer", json={"answer": 2}, headers=S1).json()["question"]["mine"]["correct"] is True
    r = c.post(f"/lesson-quiz/{ids['word']}/answer", json={"answer": " Under cut "}, headers=S1).json()
    assert r["question"]["mine"]["correct"] is True and r["question"]["mine"]["graded_by"] == "auto", r
    r = c.post(f"/lesson-quiz/{ids['short']}/answer", json={"answer": "스패터가 늘어요"}, headers=S1).json()
    assert r["question"]["mine"]["score"] == 8 and r["question"]["mine"]["graded_by"] == "ai" and r["done"] and r["correct"] == 3, r
    assert r["reward"] is None   # 조선소를 시작하지 않은 교육생

    # s2: 단답형은 AI 가 틀렸다고, 서술형은 AI 가 안 돼서 채점 대기
    assert c.post(f"/lesson-quiz/{ids['word']}/answer", json={"answer": "기공"}, headers=S2).json()["question"]["mine"]["correct"] is False
    grade["score"] = None
    r = c.post(f"/lesson-quiz/{ids['short']}/answer", json={"answer": "몰라요"}, headers=S2).json()
    assert r["question"]["mine"]["graded_by"] == "pending" and r["question"]["mine"]["correct"] is None, r
    grade["score"] = 8

    # 6) 이상한 문제 알리기 (답한 문제에 한 번)
    assert c.post(f"/lesson-quiz/{ids['mc']}/report", headers=S2).json()["detail"]["code"] == "lq_not_answered"
    assert c.post(f"/lesson-quiz/{ids['ox']}/report", headers=S1).status_code == 200
    assert c.post(f"/lesson-quiz/{ids['ox']}/report", headers=S1).status_code == 200

    # 7) 교사 결과: 많이 틀린 문제가 위, 안 푼 사람, 채점 대기 → 점수 넣기
    res = c.get(f"/lesson-summaries/{sid}/quiz/result", headers=T1).json()
    assert res["students"] == 2 and res["done"] == 1 and res["started"] == 2 and res["not_done"] == ["s2"], res
    assert res["questions"][0]["rate"] == 0 and res["questions"][0]["kind"] in ("ox", "word")
    by = {x["id"]: x for x in res["questions"]}
    assert by[ids["ox"]]["report_count"] == 1 and by[ids["ox"]]["answered"] == 1 and by[ids["mc"]]["rate"] == 100
    assert by[ids["short"]]["pending"] == [{"user_id": uid["s2"], "name": "s2", "answer": "몰라요"}] and by[ids["short"]]["rate"] == 100
    assert c.put(f"/lesson-quiz/{ids['short']}/score/{uid['s2']}", json={"score": 3}, headers=T2).status_code == 403
    assert c.put(f"/lesson-quiz/{ids['short']}/score/{uid['s2']}", json={"score": 3}, headers=T1).status_code == 200
    assert c.put(f"/lesson-quiz/{ids['ox']}/score/{uid['s1']}", json={"score": 3}, headers=T1).json()["detail"]["code"] == "dq_bad_answer"
    res = c.get(f"/lesson-summaries/{sid}/quiz/result", headers=T1).json()
    assert {x["id"]: x for x in res["questions"]}[ids["short"]]["rate"] == 50 and not {x["id"]: x for x in res["questions"]}[ids["short"]]["pending"]
    assert c.get(f"/lesson-summaries/{sid}/quiz/result", headers=S1).status_code == 403

    # 8) 틀린 문제는 다음 날부터 한 번 더 (오늘 틀린 것은 아직 안 나옴)
    assert c.get("/lesson-quiz/retry?lang=vi", headers=S1).json() == {"questions": []}
    for a in db.TABLES["lesson_quiz_answers"]:
        a["created_at"] = (lessons._now() - timedelta(days=1)).isoformat()
    rt = c.get("/lesson-quiz/retry?lang=vi", headers=S1).json()["questions"]
    assert [x["id"] for x in rt] == [ids["ox"]] and "answer" not in rt[0] and rt[0]["mine"]["correct"] is False, rt
    assert c.post(f"/lesson-quiz/{ids['mc']}/answer", json={"answer": 2, "retry": True}, headers=S1).json()["detail"]["code"] == "dq_answered"  # 맞은 문제
    r = c.post(f"/lesson-quiz/{ids['ox']}/answer", json={"answer": 0, "retry": True, "lang": "vi"}, headers=S1).json()
    assert r["retry"]["correct"] is True and r["question"]["mine"]["retried"] and r["question"]["mine"]["correct"] is False, r
    assert c.get("/lesson-quiz/retry", headers=S1).json() == {"questions": []}
    assert c.post(f"/lesson-quiz/{ids['ox']}/answer", json={"answer": 0, "retry": True}, headers=S1).json()["detail"]["code"] == "dq_answered"
    res = {x["id"]: x for x in c.get(f"/lesson-summaries/{sid}/quiz/result", headers=T1).json()["questions"]}
    assert res[ids["ox"]]["retry"] == 1 and res[ids["ox"]]["retry_correct"] == 1 and res[ids["ox"]]["rate"] == 0   # 처음 답은 그대로

    # 9) 다 풀면 '웰디의 조선소' 자원 (조선소를 시작한 교육생만, 한 번만)
    game._buildings = lambda u: [{"kind": "hq", "level": 1}] if u == uid["s2"] else []
    game.clip_for = lambda u, reward, bal, cap: dict(reward)
    game.balance = lambda rows: {}
    game.ledger = lambda u: []
    game.caps = lambda b: {}
    added = []
    game._add = lambda u, rows, **k: (added.append((u, rows)), db.upsert("game_ledger", [{**r, "user_id": u} for r in rows], "user_id,key", ignore=True))[0]
    m = c.get(f"/lesson-summaries/{sid}/quiz/mine", headers=S2).json()
    assert m["reward"] == {"reward": {"steel": 100, "tech": 10}, "claimed": False, "got": None} and not m["done"], m
    c.post(f"/lesson-quiz/{ids['ox']}/answer", json={"answer": 0}, headers=S2)
    r = c.post(f"/lesson-quiz/{ids['mc']}/answer", json={"answer": 0}, headers=S2).json()
    assert r["done"] and r["reward"]["claimed"] and r["reward"]["got"] == {"steel": 100, "tech": 10}, r
    assert added[0][1][0]["key"] == f"lesson_quiz:{sid}" and added[0][1][0]["note"] == "lesson_quiz"
    m = c.get(f"/lesson-summaries/{sid}/quiz/mine", headers=S2).json()
    assert m["reward"]["claimed"] and m["reward"]["got"] is None and len(added) == 1

    # 10) 다음 수업: 지난 수업의 OX 를 돌발 OX 로 (많이 틀린 것부터, 새로 만들지 않음)
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 200, r.text
    L2 = r.json()["lesson"]["id"]
    assert c.get(f"/lessons/{L2}/quiz-ox", headers=T1).json() == {"count": 1, "title": "아크와 극성 기초"}
    n = len(asked)
    live._seen[uid["s1"]] = (live._now(), "ko")
    r = c.post(f"/lessons/{L2}/quiz-ox", headers=T1)
    assert r.status_code == 200 and r.json()["count"] == 1 and r.json()["question"] == "아크가 길면 스패터가 늘어난다.", r.text
    assert len(asked) == n and db.TABLES["live_ox"][-1]["question"] == "아크가 길면 스패터가 늘어난다."
    assert c.post(f"/lessons/{L2}/quiz-ox", headers=T2).status_code == 403
    c.post(f"/lessons/{L2}/end", json={"seconds": 10}, headers=T1)
    assert c.post(f"/lessons/{L2}/quiz-ox", headers=T1).json()["detail"]["code"] == "lesson_ended"

    # 11) 관리자 설정: 처음 개수 바꾸기, 끄면 만들지 않고 교육생에게도 안 보임
    s = c.get("/manage/lessons", headers=A).json()
    assert s["quiz"] is True and s["quiz_ox"] == 2 and s["quiz_mc"] == 3 and s["quiz_total_max"] == 10, s
    c.put("/manage/lessons", json={"on": True, "summary": True, "keep_days": 30, "month_hours": 150, "quiz": True,
                                   "quiz_ox": 0, "quiz_mc": 1, "quiz_word": 1, "quiz_short": 0}, headers=A)
    L3 = lesson(c2, ["비드 폭은 일정하게 유지합니다.", "위빙 폭은 봉 지름의 세 배까지입니다.", "크레이터는 채워서 끝냅니다."])
    db.TABLES["lessons"][-1]["teacher_id"] = uid["t2"]
    sid3 = c.post(f"/lessons/{L3}/summary", headers=T2).json()["id"]
    assert c.get(f"/lesson-summaries/{sid3}/quiz", headers=T2).json()["counts"] == {"ox": 0, "mc": 1, "word": 1, "short": 0}
    assert c.get("/lessons/config", headers=T2).json()["quiz"] is True
    c.put("/manage/lessons", json={"on": True, "summary": True, "keep_days": 30, "month_hours": 150, "quiz": False}, headers=A)
    assert c.get("/lessons/config", headers=T2).json()["quiz"] is False
    n = len(asked)
    assert c.post(f"/lessons/{L3}/summary", headers=T2).status_code == 200
    assert not [1 for s2, _ in asked[n:] if s2.startswith("You write review quiz")]
    assert c.post(f"/lesson-summaries/{sid3}/quiz", json={"ox": 1}, headers=T2).json()["detail"]["code"] == "lq_off"
    assert c.get(f"/lesson-summaries/{sid}/quiz/mine", headers=S1).json()["total"] == 0
    assert c.post(f"/lesson-quiz/{ids['mc']}/answer", json={"answer": 1}, headers=S3).status_code == 403

    # 12) 요약을 지우면 문제도 같이 (실제 DB 는 cascade)
    print("lesson_quiz_check OK")


if __name__ == "__main__":
    main()
