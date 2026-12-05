"""교사용 "헷갈린 것 보고" 시험: 자료 모으기(표시·복습 문제·돌발 OX·웰디 질문)·주제로 묶기·숫자와 이름·언어별·
새 자료가 생기면 다시 정리·따로 봐 주면 좋은 교육생·복습 OX 내기·보충 설명(만들기·고치기·보내기·번역)·
다음 수업 시작 전 카드·최근 7일 모아 보기·수업 기록이 지워진 뒤·끄기·권한.
실행: python -m tests.lesson_report_check"""
import json
import re
from datetime import timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import lesson_report
import lessons
import live
import push
import report
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    pushed = []
    push.send = lambda ids, kind, name="", data=None: pushed.append((kind, name, sorted(ids), data))
    live._bg = lambda fn, *a: fn(*a)
    report.configured = lambda: True
    asked = []
    fail = {"on": False}

    def fake_ask(model, system, text, *a, **k):
        asked.append((system, text))
        if fail["on"]:
            raise RuntimeError("ai_busy")
        if system.startswith("You help a welding teacher at a shipyard technical training center see what trainees found confusing"):
            ids = re.findall(r"^([mqot]\d+): (.*)$", text, re.M)
            under = [i for i, t in ids if "언더컷" in t]
            pol = [i for i, t in ids if "극성" in t]
            rest = [i for i, t in ids if i not in under + pol and i[0] != "t"]
            topics = [{"title": "언더컷이 생기는 까닭", "tip": "전류와 언더컷의 관계를 다시 설명하세요.", "items": under + ["zz9"]},
                      {"title": "극성과 용입", "tip": "극성에 따라 용입이 달라지는 것을 다시 설명하세요.", "items": pol + under[:1]},
                      {"title": "웰디 질문만", "tip": "", "items": [i for i, _ in ids if i[0] == "t" and i not in under + pol]}]
            if rest:
                topics.append({"title": "그 밖의 내용", "tip": "", "items": rest})
            return {"topics": topics}
        if system.startswith("You are Weldy, a study helper"):
            return {"body": "언더컷은 전류가 너무 높을 때 모재가 파이는 결함이에요. 전류를 낮추면 줄어요."}
        if system.startswith("Translate this short welding explanation"):
            src = json.loads(text)
            return {"title": "VI " + src["title"], "body": "VI " + src["body"]}
        if system.startswith("You help a welding teacher see which ideas"):
            ids = re.findall(r"^\s+(\d+\.\d+): (.*)$", text, re.M)
            return {"themes": [{"title": "언더컷", "tip": "언더컷을 다시 짚으세요.", "topics": [i for i, t in ids if "언더컷" in t]},
                               {"title": "극성", "tip": "", "topics": [i for i, t in ids if "언더컷" not in t] + ["9.9"]}]}
        if "OX" in system:
            return {"questions": [{"question": "전류가 높으면 언더컷이 생기기 쉽다.", "answer": 0, "explanation": "맞다."}]}
        return {}

    daily._ask = fake_ask
    c = TestClient(server.app)
    people = [("admin", "admin"), ("t1", "teacher"), ("t2", "teacher")] + [(f"s{i}", "student") for i in range(1, 7)]
    for lid, role in people:
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 2})[0]["id"]
    for u, cid in (("t1", c1), ("s1", c1), ("s2", c1), ("s3", c1), ("s4", c1), ("s5", c1), ("t2", c2), ("s6", c2)):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": cid})
    for u, lang in (("s1", "vi"), ("s2", "vi"), ("s3", "vi"), ("s4", "th"), ("s5", "ko")):
        db.insert_rows("push_tokens", {"token": f"ExponentPushToken[{u}]", "user_id": uid[u], "lang": lang, "updated_at": "2026-12-01T00:00:00+00:00"})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2, S1, S6 = tok("admin"), tok("t1"), tok("t2"), tok("s1"), tok("s6")
    now = lessons._now()

    def lesson(course, started, title, status="ended"):
        row = {"course_id": course, "teacher_id": uid["t1"], "status": status, "seconds": 3600, "line_count": 10,
               "started_at": started.isoformat(), "ended_at": (started + timedelta(hours=1)).isoformat(), "last_at": started.isoformat()}
        lid = db.insert_rows("lessons", row)[0]["id"]
        sid = db.insert_rows("lesson_summaries", {"lesson_id": lid, "course_id": course, "teacher_id": uid["t1"], "lesson_at": started.isoformat(),
                                                  "title": title, "content": {"points": ["언더컷은 전류가 높을 때 생긴다."], "qa": [], "terms": []},
                                                  "translations": {}, "status": "sent"})[0]["id"]
        return lid, sid

    start = now - timedelta(days=1)
    L1, sid = lesson(c1, start, "아크와 극성 기초")

    # 아직 자료가 없을 때: 만들지 않았고 근거 0, AI 를 부르지 않는다
    r = c.get(f"/lessons/{L1}/report", headers=T1).json()
    assert r["on"] and not r["made"] and r["evidence"] == 0 and r["topics"] == [] and r["sources"]["students"] == 5, r
    r = c.post(f"/lessons/{L1}/report", headers=T1).json()
    assert r["made"] and r["topics"] == [] and not asked, r
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"] is None  # 주제가 없으면 카드도 없음

    # 자료 넣기: 표시 (언더컷 3명 = 베트남어만, 극성 1명), 가까운 표시는 한곳으로
    marks = [("s1", 1000, "전류가 너무 높으면 언더컷이 생겨요"), ("s2", 1050, "전류가 너무 높으면 언더컷이 생겨요. 그래서"),
             ("s3", 1100, "언더컷"), ("s4", 3000, "극성에 따라 용입이 달라집니다")]
    db.insert_rows("lesson_marks", [{"lesson_id": L1, "user_id": uid[u], "at_s": pos // 10, "pos": pos, "ko": ko} for u, pos, ko in marks])
    # 복습 문제: q1(언더컷 OX) 4명 중 1명 맞음, q2(극성 객관식) 4명 중 3명 맞음(근거 아님), q3(아크 길이) 2명 중 1명 맞음
    qrow = lambda seq, kind, question, **kw: db.insert_rows("lesson_quiz_questions", {
        "summary_id": sid, "course_id": c1, "seq": seq, "kind": kind, "question": question, "choices": [], "answer": 0, "model_answer": "",
        "explanation": "설명", "from_mark": False, "report_count": 0, "translations": {}, **kw})[0]["id"]
    q1 = qrow(0, "ox", "전류가 높으면 언더컷이 생기기 쉽다.")
    q2 = qrow(1, "mc", "극성에 따라 달라지는 것은?", choices=["용입", "색", "소리", "냄새"])
    q3 = qrow(2, "word", "아크 길이는 무엇만큼 유지하나요?", model_answer="봉 지름")
    ans = lambda q, u, ok, **kw: db.insert_rows("lesson_quiz_answers", {"question_id": q, "user_id": uid[u], "summary_id": sid, "kind": "ox",
                                                                        "answer": "0", "correct": ok, "score": 10 if ok else 0, **kw})
    for u, ok in (("s1", False), ("s2", False), ("s3", False), ("s4", True)):
        ans(q1, u, ok)
    for u, ok in (("s1", True), ("s2", True), ("s3", True), ("s4", False)):
        ans(q2, u, ok)
    ans(q3, "s1", False, retry_day="2026-12-05", retry_correct=True)
    ans(q3, "s5", True)
    ans(q3, "s6", False)   # 다른 반 교육생의 답은 세지 않는다
    # 돌발 OX: 수업 중 1개(2명 중 0명 맞음), 수업 한참 뒤 1개(안 셈)
    o1 = db.insert_rows("live_ox", {"course_id": c1, "question": "극성이 바뀌어도 용입은 같다.", "answer": 1, "started_at": (start + timedelta(minutes=30)).isoformat()})[0]["id"]
    o2 = db.insert_rows("live_ox", {"course_id": c1, "question": "나중 문제", "answer": 0, "started_at": (start + timedelta(hours=3)).isoformat()})[0]["id"]
    for o in (o1, o2):
        db.insert_rows("live_ox_answers", [{"quiz_id": o, "user_id": uid["s4"], "correct": False}, {"quiz_id": o, "user_id": uid["s5"], "correct": False}])
    # 웰디에게 한 질문: 수업 뒤 2시간(씀), 수업 전(안 씀), 딴 이야기(안 씀)
    tm = lambda u, q, at, kind="explain": db.insert_rows("tutor_messages", {"user_id": uid[u], "question": q, "kind": kind, "created_at": at.isoformat()})
    tm("s5", "언더컷이 왜 생겨요?", start + timedelta(hours=3))
    tm("s5", "언더컷 예전 질문", start - timedelta(hours=3))
    tm("s4", "점심 뭐 먹어요", start + timedelta(hours=2), "offtopic")

    # 카드: 아직 정리 전인 보고(주제 없음)라서 없음 → 다시 정리하면 생긴다
    r = c.get(f"/lessons/{L1}/report", headers=T1).json()
    assert r["made"] and r["stale"] and r["evidence"] == 5, r   # 표시 2곳 + 문제 2개 + OX 1개
    assert r["sources"] == {"marks": 2, "mark_students": 4, "quiz_students": 5, "quiz_questions": 3, "ox": 1, "tutor": 1, "students": 5, "answers": 8}, r["sources"]
    assert [t["index"] for t in r["topics"]] == [-1] and r["topics"][0]["students"] == 5   # 묶기 전 근거는 '그 밖에'

    fail["on"] = True
    assert c.post(f"/lessons/{L1}/report", headers=T1).json()["detail"]["code"] == "lesson_ai_failed"
    fail["on"] = False
    r = c.post(f"/lessons/{L1}/report", headers=T1).json()
    text = asked[-1][1]
    assert "Key points of the class" in text and "(1 of 4 correct)" in text and "(3 trainees)" in text and "점심" not in text and "예전" not in text, text
    assert "나중 문제" not in text and "극성에 따라 달라지는 것은" not in text   # 수업 밖 OX, 잘 맞힌 문제는 근거가 아님
    assert not r["stale"] and [t["title"] for t in r["topics"]] == ["언더컷이 생기는 까닭", "극성과 용입", "그 밖의 내용"], r["topics"]
    t0, t1, t2 = r["topics"]
    # 주제 1: 표시 3명(이름), 문제 4명 중 1명 맞음, 웰디 질문 1명, 언어가 베트남어에 몰림
    assert t0["students"] == 3 and t0["marks"] == [{"ko": "전류가 너무 높으면 언더컷이 생겨요. 그래서", "at_s": 100, "count": 3, "names": ["s1", "s2", "s3"]}], t0
    assert t0["quiz"][0]["answered"] == 4 and t0["quiz"][0]["correct"] == 1 and t0["quiz"][0]["names"] == ["s1", "s2", "s3"], t0["quiz"]
    assert t0["tutor"] == 1 and t0["langs"] == [{"lang": "vi", "n": 3}] and t0["lang_hint"] == "vi" and t0["note"] is None, t0
    # 주제 2: 표시 1명 + 돌발 OX 2명 틀림. 언어는 안 몰림. 같은 근거를 두 주제에 넣어도 한 번만
    assert t1["students"] == 2 and t1["ox"] == [{"question": "극성이 바뀌어도 용입은 같다.", "answered": 2, "correct": 0, "names": ["s4", "s5"]}], t1
    assert t1["lang_hint"] is None and t1["quiz"] == [] and len(t1["marks"]) == 1
    # 주제 3: 다음 날 다시 풀어 맞힌 수
    assert t2["quiz"][0]["retry"] == 1 and t2["quiz"][0]["retry_correct"] == 1 and t2["quiz"][0]["names"] == ["s1"], t2
    # 따로 봐 주면 좋은 교육생: 표시 + 틀린 문제가 3 이상 (s1: 표시1+틀림2, s4: 표시1+틀림2)
    assert r["help"] == [{"name": "s1", "marks": 1, "wrong": 2}, {"name": "s4", "marks": 1, "wrong": 2}], r["help"]
    assert c.get(f"/lessons/{L1}/report", headers=T2).status_code == 403 and c.get(f"/lessons/{L1}/report", headers=S1).status_code == 403
    assert c.get(f"/lessons/{L1}/report", headers=A).json()["made"]

    # 새 자료(표시 한 곳 더)가 생기면 '그 밖에'로 보이고 다시 정리하라고 알린다
    db.insert_rows("lesson_marks", {"lesson_id": L1, "user_id": uid["s5"], "at_s": 900, "pos": 9000, "ko": "루트 간격은 2~3mm 로 둡니다"})
    r = c.get(f"/lessons/{L1}/report", headers=T1).json()
    assert r["stale"] and r["topics"][-1]["index"] == -1 and r["topics"][-1]["marks"][0]["names"] == ["s5"], r["topics"][-1]

    # 다음 수업 시작 전 카드
    card = c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"]
    assert card["made"] and card["lesson_id"] == L1 and card["topics"] == ["언더컷이 생기는 까닭", "극성과 용입", "그 밖의 내용"], card
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T2).status_code == 403

    # 복습 OX 내기: 주제에 OX 문제가 있으면 그것을, 없으면 하나 새로 만든다
    i0 = t0["index"]
    r = c.post(f"/lessons/{L1}/report/topics/{i0}/ox", headers=T1).json()
    assert r == {"count": 1, "question": "전류가 높으면 언더컷이 생기기 쉽다.", "made": False}, r
    assert pushed[-1][0] == "live_ox" and db.TABLES["live_ox"][-1]["question"] == r["question"]
    n = len(asked)
    r = c.post(f"/lessons/{L1}/report/topics/{t1['index']}/ox", headers=T1).json()
    assert r["made"] and r["count"] == 1 and len(asked) == n + 1 and "극성과 용입" in asked[-1][1] and "Correct answer: X" in asked[-1][1], asked[-1][1]
    assert c.post(f"/lessons/{L1}/report/topics/9/ox", headers=T1).status_code == 404
    assert c.post(f"/lessons/{L1}/report/topics/{i0}/ox", headers=T2).status_code == 403

    # 보충 설명: 만들기(같은 주제는 한 번만) → 고치기 → 보내기 → 교육생이 자기 언어로
    r = c.post(f"/lessons/{L1}/report/topics/{i0}/note", headers=T1).json()["note"]
    assert r["status"] == "draft" and r["title"] == "언더컷이 생기는 까닭" and "언더컷은" in r["body"] and r["lesson_title"] == "아크와 극성 기초", r
    assert "Correct answer: O" in asked[-1][1] and "What the teacher said" in asked[-1][1]
    nid = r["id"]
    n = len(asked)
    assert c.post(f"/lessons/{L1}/report/topics/{i0}/note", headers=T1).json()["note"]["id"] == nid and len(asked) == n
    assert c.get(f"/lessons/{L1}/report", headers=T1).json()["topics"][0]["note"] == {"id": nid, "status": "draft"}
    assert c.get(f"/lesson-notes/{nid}", headers=S1).status_code == 403 and c.get("/lesson-notes", headers=S1).json()["notes"] == []
    assert c.put(f"/lesson-notes/{nid}", json={"title": "", "body": "x"}, headers=T1).json()["detail"]["code"] == "lr_note_empty"
    assert c.put(f"/lesson-notes/{nid}", json={"title": "언더컷", "body": "전류를 낮추면 언더컷이 줄어요."}, headers=T2).status_code == 403
    assert c.put(f"/lesson-notes/{nid}", json={"title": "언더컷", "body": "전류를 낮추면 언더컷이 줄어요."}, headers=T1).json()["note"]["body"].startswith("전류를")
    r = c.post(f"/lesson-notes/{nid}/send", headers=T1).json()["note"]
    assert r["status"] == "sent" and pushed[-1][:2] == ("lesson_note", "언더컷") and len(pushed[-1][2]) == 5 and pushed[-1][3] == {"id": nid}
    n = len(pushed)
    c.post(f"/lesson-notes/{nid}/send", headers=T1)
    assert len(pushed) == n   # 두 번 눌러도 알림은 한 번
    assert c.put(f"/lesson-notes/{nid}", json={"title": "a", "body": "b"}, headers=T1).json()["detail"]["code"] == "lr_note_sent"
    assert [x["title"] for x in c.get("/lesson-notes", headers=S1).json()["notes"]] == ["언더컷"]
    assert c.get("/lesson-notes", headers=S6).json()["notes"] == [] and c.get(f"/lesson-notes/{nid}", headers=S6).status_code == 403
    r = c.get(f"/lesson-notes/{nid}?lang=vi", headers=S1).json()["note"]
    assert r["translated"] and r["title"] == "VI 언더컷" and r["body"].startswith("VI 전류를") and r["course_name"] == "뉴딜4기", r
    n = len(asked)
    c.get(f"/lesson-notes/{nid}?lang=vi", headers=S1)
    assert len(asked) == n   # 번역은 언어마다 한 번
    assert c.get(f"/lesson-notes/{nid}", headers=S1).json()["note"]["body"].startswith("전류를")
    assert push.SAME_SETTING["lesson_note"] == "lesson_summary" and set(push.TEXT["lesson_note"]) == set(push.LANGS)

    # 다시 정리하면: 안 보낸 보충 설명은 지워지고 보낸 것은 주제에서 떨어진다
    d2 = c.post(f"/lessons/{L1}/report/topics/{t1['index']}/note", headers=T1).json()["note"]["id"]
    r = c.post(f"/lessons/{L1}/report", headers=T1).json()
    assert not r["stale"] and all(t["note"] is None for t in r["topics"]) and len(r["topics"]) == 3, r["topics"]
    assert c.get(f"/lesson-notes/{d2}", headers=T1).status_code == 404 and c.get(f"/lesson-notes/{nid}", headers=T1).status_code == 200

    # 최근 7일 모아 보기: 보고가 2개 이상 있어야 한다
    w = c.get(f"/lesson-reports/week?course_id={c1}", headers=T1).json()
    assert w["lessons"] == 1 and not w["made"] and w["days"] == 7, w
    assert c.post("/lesson-reports/week", json={"course_id": c1}, headers=T1).json()["detail"]["code"] == "lr_week_few"
    L2, sid2 = lesson(c1, now - timedelta(hours=5), "필렛 용접")
    db.insert_rows("lesson_marks", [{"lesson_id": L2, "user_id": uid[u], "at_s": 5, "pos": 50, "ko": "필렛에서도 언더컷을 조심해야 해요"} for u in ("s1", "s2")])
    r2 = c.post(f"/lessons/{L2}/report", headers=T1).json()
    assert [t["title"] for t in r2["topics"]] == ["언더컷이 생기는 까닭"] and r2["thin"] and r2["topics"][0]["lang_hint"] is None, r2
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"]["lesson_id"] == L2   # 가장 최근 수업
    old, _ = lesson(c1, now - timedelta(days=9), "오래된 수업")
    db.insert_rows("lesson_reports", {"lesson_id": old, "course_id": c1, "title": "오래된 수업", "lesson_at": (now - timedelta(days=9)).isoformat(),
                                      "content": {}, "stats": {}, "snapshot": {"topics": [{"title": "오래된 주제", "students": 9}]}, "updated_at": now.isoformat()})
    w = c.post("/lesson-reports/week", json={"course_id": c1}, headers=T1).json()
    assert "오래된" not in asked[-1][1] and "Class 2: 필렛 용접" in asked[-1][1], asked[-1][1]
    assert w["made"] and not w["stale"] and w["lessons"] == 2 and [t["title"] for t in w["themes"]] == ["언더컷", "극성"], w
    assert w["themes"][0]["lessons"] == 2 and w["themes"][0]["students"] == 3 and len(w["themes"][0]["items"]) == 2, w["themes"][0]
    assert w["themes"][1]["lessons"] == 1 and len(w["themes"][1]["items"]) == 2
    assert c.get(f"/lesson-reports/week?course_id={c1}", headers=T1).json()["themes"] == w["themes"]
    c.post(f"/lessons/{L2}/report", headers=T1)
    assert c.get(f"/lesson-reports/week?course_id={c1}", headers=T1).json()["stale"]   # 보고가 바뀌면 다시 모으라고 알림
    assert c.get(f"/lesson-reports/week?course_id={c1}", headers=T2).status_code == 403

    # 아직 보고를 안 만든 최근 수업: 자료가 있으면 카드가 "보고 열기"를 권한다
    L3, _ = lesson(c1, now - timedelta(hours=2), "새 수업")
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"] is None
    db.insert_rows("lesson_marks", {"lesson_id": L3, "user_id": uid["s1"], "at_s": 5, "pos": 50, "ko": "모르는 곳"})
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"] == {
        "lesson_id": L3, "lesson_at": (now - timedelta(hours=2)).isoformat(), "made": False, "topics": []}

    # 수업 중에는 만들지 않는다
    L4, _ = lesson(c2, now, "지금 수업", status="live")
    db.TABLES["lessons"][-1]["last_at"] = lessons._now().isoformat()
    assert c.post(f"/lessons/{L4}/report", headers=T2).json()["detail"]["code"] == "lesson_busy"

    # 수업 기록이 지워진 뒤: 만든 때의 모습 그대로 보이고, 다시 정리·OX 는 안 된다
    db.delete("lessons", {"id": f"eq.{L1}"})
    r = c.get(f"/lessons/{L1}/report", headers=T1).json()
    assert r["kept"] and r["made"] and not r["stale"] and [t["title"] for t in r["topics"]][:2] == ["언더컷이 생기는 까닭", "극성과 용입"], r
    assert r["topics"][0]["marks"][0]["names"] == ["s1", "s2", "s3"]
    assert c.post(f"/lessons/{L1}/report", headers=T1).json()["detail"]["code"] == "lr_kept"
    assert c.post(f"/lessons/{L1}/report/topics/0/ox", headers=T1).json()["detail"]["code"] == "lr_kept"
    assert c.get(f"/lessons/{L1}/report", headers=T2).status_code == 403
    assert c.get("/lessons/00000000-0000-0000-0000-000000000000/report", headers=T1).status_code == 404

    # 관리자가 끄면: 카드·보충 설명 목록이 비고, 만들기·보내기가 막힌다. 설정에 보임
    s = c.get("/manage/lessons", headers=A).json()
    assert s["report"] is True and c.get("/lessons/config", headers=T1).json()["report"] is True
    body = {k: s[k] for k in ("on", "summary", "keep_days", "month_hours", "terms", "caption", "caption_rt", "caption_phone", "quiz",
                              "quiz_ox", "quiz_mc", "quiz_word", "quiz_short")}
    assert c.put("/manage/lessons", json={**body, "report": False}, headers=A).status_code == 200
    assert c.get("/lessons/config", headers=T1).json()["report"] is False and c.get("/manage/lessons", headers=A).json()["report"] is False
    assert c.get(f"/lesson-reports/card?course_id={c1}", headers=T1).json()["card"] is None
    assert c.get("/lesson-notes", headers=S1).json()["notes"] == []
    assert c.post(f"/lessons/{L2}/report", headers=T1).json()["detail"]["code"] == "lr_off"
    assert c.post("/lesson-reports/week", json={"course_id": c1}, headers=T1).json()["detail"]["code"] == "lr_off"
    assert c.get(f"/lessons/{L2}/report", headers=T1).json()["on"] is False
    print("lesson_report_check OK")


if __name__ == "__main__":
    main()
