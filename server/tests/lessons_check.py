"""수업 듣기 웰디 1번 시험: 시작·글자 올리기·끝·지난 수업·권한·한도·관리자 설정·교육생 '듣는 중'.
실행: python -m tests.lessons_check"""
import os
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import lesson_quiz
import lessons
from tests import fake_db as db


class FakeResp:
    status_code = 200
    text = "{}"

    def json(self):
        return {"api_key": "temp_key_123"}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    calls = []
    lessons._http.post = lambda url, **kw: (calls.append(kw), FakeResp())[1]
    lesson_quiz._bg = lambda fn, *a: fn(*a)
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("t2", "teacher"), ("s1", "student"), ("s2", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 2})[0]["id"]
    for u, cid in (("t1", c1), ("t2", c2), ("s1", c1), ("s2", c2)):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": cid})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2, S1, S2 = tok("admin"), tok("t1"), tok("t2"), tok("s1"), tok("s2")

    # 군말·끝 표시 빼기
    assert lessons.clean_text("어, 오늘은 어, 아크에 대해서 배워요.<end>") == "오늘은 아크에 대해서 배워요."
    assert lessons.clean_text("그, 전어를 먹어요. 음, 네.") == "전어를 먹어요. 네."
    assert "용가재" in lessons.terms() and "웰디" in lessons.terms()

    # 서버의 받아쓰기 키가 틀렸으면 (Soniox 401) 연결 오류로 알려 준다
    class Bad(FakeResp):
        status_code = 401
        text = '{"error":"unauthenticated"}'
    os.environ["SONIOX_API_KEY"] = "wrong"
    keep = lessons._http.post
    lessons._http.post = lambda url, **kw: Bad()
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 502 and r.json()["detail"]["code"] == "lesson_stt_auth", r.text
    lessons._http.post = keep

    # 키가 없으면 시작 못 함
    os.environ.pop("SONIOX_API_KEY", None)
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 503 and r.json()["detail"]["code"] == "lesson_no_key", r.text
    assert not db.TABLES.get("lessons")
    os.environ["SONIOX_API_KEY"] = "real_secret"

    # 설정 화면: 교사는 맡은 반만, 교육생은 못 씀
    j = c.get("/lessons/config", headers=T1).json()
    assert j["can"] and [x["name"] for x in j["courses"]] == ["뉴딜4기"] and j["active"] is None, j
    assert c.get("/lessons/config", headers=S1).json()["can"] is False
    assert c.post("/lessons/start", json={"course_id": c2}, headers=T1).status_code == 403
    assert c.post("/lessons/start", json={"course_id": c1}, headers=S1).status_code == 403

    # 시작: 임시 열쇠만 내려가고 진짜 키는 안 내려감
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 200, r.text
    j = r.json()
    lid = j["lesson"]["id"]
    assert j["stt"]["config"]["api_key"] == "temp_key_123" and "real_secret" not in r.text
    assert j["stt"]["key"] == "temp_key_123"  # 새 연결 방식: 연결을 열 때 보낼 임시 열쇠
    assert calls[-1]["headers"]["Authorization"] == "Bearer real_secret"
    assert "용가재" in j["stt"]["config"]["context"]["terms"] and j["stt"]["config"]["sample_rate"] == 16000
    assert j["lesson"]["live"] and j["lesson"]["course_name"] == "뉴딜4기"
    assert c.get("/lessons/config", headers=T1).json()["active"]["id"] == lid

    # 교육생 홈: 우리 반만 '듣는 중'
    assert c.get("/lessons/live-now", headers=S1).json() == {"live": True, "course_name": "뉴딜4기"}
    assert c.get("/lessons/live-now", headers=S2).json() == {"live": False}

    # 글자 올리기: 군말 빼기, 같은 번호는 덮어쓰기, 다른 교사는 못 올림
    body = {"seconds": 20, "lines": [{"seq": 0, "at_s": 1, "speaker": "1", "text": "어, 오늘은 아크를 배워요.<end>"},
                                     {"seq": 1, "at_s": 9, "speaker": "2", "text": "선생님 질문 있어요"},
                                     {"seq": 2, "at_s": 12, "speaker": "1", "text": "어, "}]}
    r = c.post(f"/lessons/{lid}/lines", json=body, headers=T1)
    assert r.status_code == 200 and r.json() == {"saved": 2, "over": False}, r.text
    assert c.post(f"/lessons/{lid}/lines", json=body, headers=T2).status_code == 403
    c.post(f"/lessons/{lid}/lines", json={"seconds": 30, "lines": [{"seq": 1, "at_s": 9, "speaker": "2", "text": "선생님, 질문 있어요."}]}, headers=T1)
    j = c.get(f"/lessons/{lid}", headers=T1).json()
    assert [x["text"] for x in j["lines"]] == ["오늘은 아크를 배워요.", "선생님, 질문 있어요."], j
    assert j["lesson"]["seconds"] == 30 and j["lesson"]["lines"] == 2
    # 새 글자만 (번역 자막용)
    assert [x["seq"] for x in c.get(f"/lessons/{lid}/lines?after=0", headers=T1).json()["lines"]] == [1]
    # 교육생·다른 반 교사는 기록을 못 봄
    assert c.get(f"/lessons/{lid}", headers=S1).status_code == 403
    assert c.get(f"/lessons/{lid}", headers=T2).status_code == 403
    assert c.get("/lessons", headers=S1).status_code == 403

    # 다시 잇기용 새 열쇠, 끝내기
    assert c.post(f"/lessons/{lid}/key", json={}, headers=T1).json()["stt"]["config"]["api_key"] == "temp_key_123"
    j = c.post(f"/lessons/{lid}/end", json={"seconds": 45}, headers=T1).json()
    assert j["live"] is False and j["seconds"] == 45 and j["ended_at"], j
    assert c.post(f"/lessons/{lid}/lines", json=body, headers=T1).status_code == 409
    assert c.post(f"/lessons/{lid}/key", json={}, headers=T1).status_code == 409
    assert c.get("/lessons/live-now", headers=S1).json() == {"live": False}
    j = c.get("/lessons", headers=T1).json()
    assert len(j["lessons"]) == 1 and j["lessons"][0]["seconds"] == 45 and j["keep_days"] == 30, j
    assert c.get("/lessons", headers=T2).json()["lessons"] == []
    assert len(c.get("/lessons", headers=A).json()["lessons"]) == 1

    # 앱이 꺼진 채 남은 수업: 3분 넘게 신호가 없으면 듣는 중이 아님, 다시 시작하면 예전 것은 끝남
    lid2 = c.post("/lessons/start", json={"course_id": c1}, headers=T1).json()["lesson"]["id"]
    old = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    db.patch("lessons", {"id": f"eq.{lid2}"}, {"last_at": old})
    assert c.get("/lessons/live-now", headers=S1).json() == {"live": False}
    lid3 = c.post("/lessons/start", json={"course_id": c1}, headers=A).json()["lesson"]["id"]
    rows = {r["id"]: r for r in db.TABLES["lessons"]}
    assert rows[lid2]["status"] == "ended" and rows[lid3]["status"] == "live"
    # 다른 사람이 지금 듣는 반은 시작 못 함
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "lesson_busy", r.text
    c.post(f"/lessons/{lid3}/end", json={}, headers=A)

    # 관리자 설정: 관리자만, 끄면 시작 못 함, 한 달 한도
    assert c.get("/manage/lessons", headers=T1).status_code == 403
    j = c.get("/manage/lessons", headers=A).json()
    assert j["on"] and j["keep_days"] == 30 and j["month_hours"] == 150 and j["has_key"] and j["month_used_s"] == 45, j
    assert c.put("/manage/lessons", json={"on": True, "keep_days": 0, "month_hours": 150}, headers=A).status_code == 400
    assert c.put("/manage/lessons", json={"on": False, "keep_days": 14, "month_hours": 150, "terms": "저수소계, 가우징"}, headers=A).status_code == 200
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "lesson_off"
    assert lessons.terms()[:2] == ["저수소계", "가우징"]
    c.put("/manage/lessons", json={"on": True, "keep_days": 14, "month_hours": 1}, headers=A)
    db.patch("lessons", {"id": f"eq.{lid}"}, {"seconds": 3600})
    r = c.post("/lessons/start", json={"course_id": c1}, headers=T1)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "lesson_month_limit", r.text
    assert c.get("/lessons/config", headers=T1).json()["courses"][0]["left_s"] == 0
    assert c.post("/lessons/start", json={"course_id": c2}, headers=T2).status_code == 200  # 다른 반은 됨

    # 보관 기간이 지난 수업은 지워짐 (글자도 함께)
    c.put("/manage/lessons", json={"on": True, "keep_days": 14, "month_hours": 0}, headers=A)
    db.patch("lessons", {"id": f"eq.{lid}"}, {"started_at": (datetime.now(timezone.utc) - timedelta(days=20)).isoformat()})
    lessons._cleaned_day[0] = ""
    lessons._cleanup()
    assert lid not in {r["id"] for r in db.TABLES["lessons"]}
    assert not [x for x in db.TABLES["lesson_lines"] if x["lesson_id"] == lid]

    # ---- 2번: 수업 요약과 보내기 ----
    import daily
    import push
    import report
    report.configured = lambda: True
    asked = []

    def fake_ask(model, system, text, max_tokens, timeout=180):
        asked.append((system, text))
        if "Translate" in system:
            src = __import__("json").loads(text)
            return {"title": "EN " + src["title"], "points": ["EN " + p for p in src["points"]],
                    "qa": [{"q": "EN " + x["q"], "a": "EN " + x["a"]} for x in src["qa"]],
                    "terms": [{"term": x["term"] + " (en)", "meaning": "EN"} for x in src["terms"]]}
        return {"title": "아크와 극성", "points": ["아크는 전기 불꽃이다.", "역극성은 용입이 얕다.", " "],
                "qa": [{"q": "정극성은 언제 쓰나요?", "a": "두꺼운 판에 써요."}, {"q": "", "a": "x"}],
                "terms": [{"term": "아크", "meaning": "전기 불꽃"}]}
    daily._ask = fake_ask
    pushed = []
    push.send = lambda ids, kind, name="", data=None: pushed.append((sorted(ids), kind, name, data))

    assert c.post(f"/lessons/{lid3}/summary", headers=T2).status_code == 403  # 남의 반
    r = c.post(f"/lessons/{lid3}/summary", headers=T1)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "lesson_short", r.text
    live2 = [x for x in db.TABLES["lessons"] if x["course_id"] == c2 and x["status"] == "live"][0]["id"]
    c.post(f"/lessons/{live2}/lines", json={"seconds": 60, "lines": [
        {"seq": i, "at_s": i, "speaker": "1", "text": t} for i, t in enumerate(["오늘은 아크와 극성을 배워요.", "역극성은 용입이 얕아요.", "정극성은 언제 쓰나요?", "두꺼운 판에 써요."])]}, headers=T2)
    assert c.post(f"/lessons/{live2}/summary", headers=T2).json()["detail"]["code"] == "lesson_busy"  # 듣는 중
    # 음성 명령 돌발 OX: 최근 수업 내용으로 만들어 반에 보낸다 (명령으로 한 말은 재료에서 뺌)
    import live
    made = []
    live.make_ox = lambda text, title="", n=1, pages=(0, 0): (made.append(text), [{"question": "역극성은 용입이 얕다.", "answer": 0, "explanation": "", "page": None}])[1]
    started = []
    live.start_quiz = lambda cid, teacher, q, seconds=20, offset=0, rest=None: started.append((cid, q["question"]))
    assert c.post(f"/lessons/{live2}/ox", json={}, headers=T1).status_code == 403
    assert c.post(f"/lessons/{live2}/ox", json={}, headers=T2).json()["detail"]["code"] == "lesson_ox_short"
    c.post(f"/lessons/{live2}/lines", json={"seconds": 70, "lines": [
        {"seq": 4, "at_s": 65, "speaker": "1", "text": "정극성은 모재 쪽에 열이 많이 가서 용입이 깊고, 역극성은 용접봉 쪽에 열이 많이 가서 용입이 얕습니다."},
        {"seq": 5, "at_s": 69, "speaker": "1", "text": "웰디야 돌발 OX 내줘."}]}, headers=T2)
    r = c.post(f"/lessons/{live2}/ox", json={}, headers=T2)
    assert r.status_code == 200 and r.json()["question"] == "역극성은 용입이 얕다.", r.text
    assert started == [(c2, "역극성은 용입이 얕다.")] and "웰디야" not in made[0] and "정극성은 모재" in made[0]
    c.post(f"/lessons/{live2}/end", json={"seconds": 60}, headers=T2)
    assert c.get(f"/lessons/{live2}/summary", headers=T2).json() == {"summary": None, "on": True}
    r = c.post(f"/lessons/{live2}/summary", headers=T2)
    assert r.status_code == 200, r.text
    sm = r.json()
    assert sm["title"] == "아크와 극성" and len(sm["points"]) == 2 and len(sm["qa"]) == 1 and sm["status"] == "draft", sm
    assert "[말하는 사람 1] 오늘은 아크와 극성을 배워요." in [t for s, t in asked if s.startswith("You summarize")][-1]
    sid = sm["id"]
    # 아직 안 보낸 요약: 교육생은 못 봄
    assert c.get("/lesson-summaries", headers=S2).json()["summaries"] == []
    assert c.get(f"/lesson-summaries/{sid}", headers=S2).status_code == 403
    assert len(c.get("/lesson-summaries", headers=T2).json()["summaries"]) == 1
    # 고치기
    assert c.put(f"/lesson-summaries/{sid}", json={"title": "", "points": ["a"]}, headers=T2).json()["detail"]["code"] == "lesson_summary_empty"
    assert c.put(f"/lesson-summaries/{sid}", json={"title": "x", "points": ["a"]}, headers=T1).status_code == 403
    r = c.put(f"/lesson-summaries/{sid}", json={"title": "아크와 극성 기초", "points": ["아크는 전기 불꽃이다.", "역극성은 용입이 얕다."],
                                               "qa": sm["qa"], "terms": sm["terms"]}, headers=T2)
    assert r.status_code == 200 and r.json()["title"] == "아크와 극성 기초", r.text
    # 보내기: 그 반 교육생에게 알림, 두 번 눌러도 한 번만
    assert c.post(f"/lesson-summaries/{sid}/send", headers=T2).json()["status"] == "sent"
    c.post(f"/lesson-summaries/{sid}/send", headers=T2)
    assert pushed == [([uid["s2"]], "lesson_summary", "아크와 극성 기초", {"id": sid})], pushed
    assert c.post(f"/lessons/{live2}/summary", headers=T2).json()["detail"]["code"] == "lesson_summary_sent"
    # 교육생: 우리 반 것만, 내 언어로 (번역은 한 번만 만든다)
    assert [x["title"] for x in c.get("/lesson-summaries", headers=S2).json()["summaries"]] == ["아크와 극성 기초"]
    assert c.get("/lesson-summaries", headers=S1).json()["summaries"] == []
    assert c.get(f"/lesson-summaries/{sid}", headers=S1).status_code == 403
    j = c.get(f"/lesson-summaries/{sid}", headers=S2).json()
    assert j["points"][0] == "아크는 전기 불꽃이다." and not j["translated"]
    n = len(asked)
    j = c.get(f"/lesson-summaries/{sid}?lang=en", headers=S2).json()
    assert j["translated"] and j["title"] == "EN 아크와 극성 기초" and j["terms"][0]["term"] == "아크 (en)", j
    c.get(f"/lesson-summaries/{sid}?lang=en", headers=S2)
    assert len(asked) == n + 1
    # 고치면 번역을 다시 만든다
    c.put(f"/lesson-summaries/{sid}", json={"title": "아크", "points": ["하나"]}, headers=T2)
    assert c.get(f"/lesson-summaries/{sid}?lang=en", headers=S2).json()["points"] == ["EN 하나"]
    # 수업 기록을 지워도 요약은 남는다 / 요약 끄기
    c.delete(f"/lessons/{live2}", headers=T2)
    assert len(c.get("/lesson-summaries", headers=S2).json()["summaries"]) == 1
    c.put("/manage/lessons", json={"on": True, "summary": False, "keep_days": 14, "month_hours": 0}, headers=A)
    assert c.post(f"/lessons/{lid3}/summary", headers=A).json()["detail"]["code"] == "lesson_summary_off"
    assert c.delete(f"/lesson-summaries/{sid}", headers=S2).status_code == 403
    assert c.delete(f"/lesson-summaries/{sid}", headers=T2).status_code == 200

    # 지우기: 그 수업 교사·관리자만
    assert c.delete(f"/lessons/{lid3}", headers=T1).status_code == 403
    assert c.delete(f"/lessons/{lid3}", headers=A).status_code == 200
    print("lessons_check OK")


if __name__ == "__main__":
    main()
