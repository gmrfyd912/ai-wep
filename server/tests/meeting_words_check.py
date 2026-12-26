"""회의 받아쓰기 틀린 단어 고치기 시험: 후보(단어장·용어·AI)·회의 중 고치기·원래대로·같은 말 한꺼번에·
단어장 쌓기·다음 회의 받아쓰기 단어·보고서 힌트·자신 없는 단어 저장·보고서 다시 만들기 안내·관리자 단어장.
실행: python -m tests.meeting_words_check"""
import os

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import lessons
import meeting_words as mw
import report
from tests import fake_db as db


class FakeResp:
    status_code = 200
    text = "{}"

    def json(self):
        return {"api_key": "temp_key_123"}


REPORT = {"title": "회의", "purpose": "", "attendees": [], "agenda": [{"title": "안건", "points": ["요점"]}],
          "decisions": ["결정"], "actions": [], "next": "", "pending": []}


def main():
    # 소리 비슷한 말
    assert mw.jamo("선급") == "ㅅㅓㄴㄱㅡㅂ"
    assert mw.alike("성급", "선급") > 0.8 > mw.alike("성급", "용접봉")
    assert mw.alike("", "선급") == 0

    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    os.environ["SONIOX_API_KEY"] = "real_secret"
    lessons._http.post = lambda url, **kw: FakeResp()
    report.configured = lambda: True
    asked = []

    def fake_ask(model, system, text, *a, **k):
        asked.append((model, system, text))
        if "speech-to-text mistakes" in system:
            return {"candidates": [{"text": "선급", "why": "선급 시험 이야기"}, {"text": "성급", "why": "그대로"}, {"text": "24", "why": "숫자"}]}
        return dict(REPORT)
    daily._ask = fake_ask

    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("st", "staff"), ("s1", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, ST, S1 = tok("admin"), tok("t1"), tok("st"), tok("s1")

    mid = c.post("/meetings/start", json={"title": "선급 시험 회의", "attendees": ["박OO"]}, headers=ST).json()["lesson"]["id"]
    # 자신 없는 단어도 같이 올라간다 (회의만)
    body = {"seconds": 20, "lines": [
        {"seq": 0, "at_s": 0, "speaker": "1", "text": "다음 주 성급 시험은 이십 사명이 봐요", "unsure": ["성급", "이십", "성급"]},
        {"seq": 1, "at_s": 5, "speaker": "1", "text": "성급 시험 준비물 확인", "unsure": []},
        {"seq": 2, "at_s": 9, "speaker": "2", "text": "네 알겠습니다", "unsure": []}]}
    assert c.post(f"/lessons/{mid}/lines", json=body, headers=ST).status_code == 200
    g = c.get(f"/meetings/{mid}", headers=ST).json()
    assert g["lines"][0]["unsure"] == ["성급", "이십"], g["lines"][0]

    # 후보: 교육생·다른 사람은 못 씀
    sug = {"pick": "성급", "line": body["lines"][0]["text"], "before": [], "after": ["성급 시험 준비물 확인"]}
    assert c.post(f"/meetings/{mid}/suggest", json=sug, headers=S1).status_code == 403
    assert c.post(f"/meetings/{mid}/suggest", json=sug, headers=T1).status_code == 403
    r = c.post(f"/meetings/{mid}/suggest", json=sug, headers=ST)
    assert r.status_code == 200, r.text
    j = r.json()
    # 용접 용어에 "선급"이 있어 바로 나오고, AI 후보는 겹치는 것·고른 말 그대로는 뺀다
    assert j["book"][0]["text"] == "선급" and [x["text"] for x in j["ai"]] == ["24"], j
    assert "선급 시험 회의" in asked[-1][2] and "박OO" in asked[-1][2] and asked[-1][0] == "claude-haiku-5-5"

    # 회의 중 고치기 (아직 서버에 없는 줄도 넣어진다)
    r = c.post(f"/meetings/{mid}/fix", json={"seq": 0, "text": "다음 주 선급 시험은 이십 사명이 봐요", "heard": "성급", "fixed": "선급"}, headers=ST)
    assert r.status_code == 200 and r.json()["orig_text"] == body["lines"][0]["text"], r.text
    r = c.post(f"/meetings/{mid}/fix", json={"seq": 0, "text": "다음 주 선급 시험은 24명이 봐요", "heard": "이십 사", "fixed": "24"}, headers=ST)
    assert r.json()["orig_text"] == body["lines"][0]["text"], r.text  # 원래 글은 처음 것 그대로
    r = c.post(f"/meetings/{mid}/fix", json={"seq": 7, "at_s": 30, "speaker": "1", "text": "선급 원서", "orig": "성급 원서", "heard": "성급", "fixed": "선급"}, headers=ST)
    assert r.json() == {"text": "선급 원서", "orig_text": "성급 원서"}, r.text
    # 그 뒤에 앱이 같은 줄을 올려도 고친 글 그대로 (앱도 고친 글을 갖고 있다)
    c.post(f"/lessons/{mid}/lines", json={"seconds": 40, "lines": [{"seq": 7, "at_s": 30, "speaker": "1", "text": "선급 원서"}]}, headers=ST)
    row7 = next(x for x in db.TABLES["lesson_lines"] if x["lesson_id"] == mid and x["seq"] == 7)
    assert row7["text"] == "선급 원서" and row7["orig_text"] == "성급 원서", row7

    # 단어장에 쌓임 (같은 쌍은 횟수만)
    words = {(w["heard"], w["fixed"]): w["count"] for w in db.TABLES["meeting_words"]}
    assert words == {("성급", "선급"): 2, ("이십 사", "24"): 1}, words

    # 다시 후보를 물으면 "전에 이렇게 고쳤어요"가 맨 위 (AI 후보와 겹치면 하나만)
    j = c.post(f"/meetings/{mid}/suggest", json=sug, headers=ST).json()
    assert j["book"][0] == {"text": "선급", "before": True, "times": 2}, j
    assert "선급" not in [x["text"] for x in j["ai"]], j

    # 같은 말 한꺼번에
    r = c.post(f"/meetings/{mid}/replace", json={"heard": "성급", "fixed": "선급"}, headers=ST)
    assert r.json() == {"changed": 1}, r.text
    row1 = next(x for x in db.TABLES["lesson_lines"] if x["lesson_id"] == mid and x["seq"] == 1)
    assert row1["text"] == "선급 시험 준비물 확인" and row1["orig_text"] == "성급 시험 준비물 확인"

    # 원래대로
    r = c.post(f"/meetings/{mid}/fix", json={"seq": 1, "restore": True}, headers=ST)
    assert r.json()["text"] == "성급 시험 준비물 확인" and row1["orig_text"] is None, r.text
    assert c.post(f"/meetings/{mid}/fix", json={"seq": 2, "restore": True}, headers=ST).status_code == 400

    # 다음 회의: 받아쓰기 서비스에 맞는 말을 미리 알려 줌
    k = c.post(f"/lessons/{mid}/key", json={"lang": "ko"}, headers=ST).json()
    terms = k["stt"]["config"]["context"]["terms"]
    assert terms[0] == "박OO" and "선급" in terms[:5] and "24" in terms[:5], terms[:6]
    # 앱 화면 노란 표시용 목록
    assert {"heard": "성급", "fixed": "선급"} in c.get("/meetings-words", headers=T1).json()["words"]
    assert c.get("/meetings-words", headers=S1).status_code == 403

    # 보고서: 단어장 힌트를 같이 주고, 보고서 뒤에 글을 고치면 안내
    c.post(f"/lessons/{mid}/end", json={"seconds": 60}, headers=ST)
    assert c.post(f"/meetings/{mid}/report", headers=ST).status_code == 200
    assert "성급 → 선급" in asked[-1][2], asked[-1][2]
    m = c.get(f"/meetings/{mid}", headers=ST).json()
    assert m["meeting"]["text_edited_at"] < m["report"]["made_at"]
    c.post(f"/meetings/{mid}/fix", json={"seq": 2, "text": "네 알겠습니다요", "heard": "", "fixed": ""}, headers=ST)
    m = c.get(f"/meetings/{mid}", headers=ST).json()
    assert m["meeting"]["text_edited_at"] > m["report"]["made_at"]

    # 관리자 단어장
    assert c.get("/manage/meeting-words", headers=T1).status_code == 403
    ws = c.get("/manage/meeting-words", headers=A).json()["words"]
    assert ws[0]["fixed"] == "선급" and ws[0]["count"] == 2, ws
    r = c.post("/manage/meeting-words", json={"heard": "", "fixed": "SB01"}, headers=A)
    assert r.status_code == 200, r.text
    assert c.post("/manage/meeting-words", json={"heard": "", "fixed": "SB01"}, headers=A).status_code == 409
    assert c.post("/manage/meeting-words", json={"heard": "x", "fixed": "x"}, headers=A).status_code == 400
    wid = r.json()["word"]["id"]
    assert c.put(f"/manage/meeting-words/{wid}", json={"heard": "에스비 공일", "fixed": "SB01"}, headers=A).status_code == 200
    assert any(w["heard"] == "에스비 공일" for w in db.TABLES["meeting_words"])
    assert c.delete(f"/manage/meeting-words/{wid}", headers=A).status_code == 200
    assert not any(w["fixed"] == "SB01" for w in db.TABLES["meeting_words"])

    # 수업 듣기도 고친다 (2026-12-22): 그 수업을 시작한 교사만, 고친 말은 다음 수업 받아쓰기에도 미리 알려 준다
    db.SETTINGS["lesson"] = {**(db.SETTINGS.get("lesson") or {}), "on": True}
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    t2 = db.insert_rows("users", {"login_id": "t2", "login_key": "t2", "name": "t2", "role": "teacher", "status": "active",
                                  "password_hash": accounts.hash_password("p")})[0]["id"]
    T2 = tok("t2")
    for u in (t2, next(x["id"] for x in db.TABLES["users"] if x["login_id"] == "t1")):
        db.insert_rows("user_courses", {"user_id": u, "course_id": cid})
    r = c.post("/lessons/start", json={"course_id": cid}, headers=T1)
    assert r.status_code == 200, r.text
    lid = r.json()["lesson"]["id"]
    terms = r.json()["stt"]["config"]["context"]["terms"]
    assert "선급" in terms[:5], terms[:6]
    k = c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "en"}, headers=T1).json()
    assert "선급" in k["stt"]["config"]["context"]["terms"][:5]
    c.post(f"/lessons/{lid}/lines", json={"seconds": 9, "lines": [{"seq": 0, "at_s": 0, "speaker": "1", "text": "성급 시험 이야기", "unsure": ["성급"]}]}, headers=T1)
    assert c.get(f"/lessons/{lid}", headers=T1).json()["lines"][0]["unsure"] == ["성급"]  # 수업도 점선 표시 (2026-12-22)
    sug = {"pick": "성급", "line": "성급 시험 이야기"}
    assert c.post(f"/meetings/{lid}/suggest", json=sug, headers=T2).status_code == 403  # 같은 반 다른 교사
    assert c.post(f"/meetings/{lid}/suggest", json=sug, headers=S1).status_code == 403
    j = c.post(f"/meetings/{lid}/suggest", json=sug, headers=T1).json()
    assert "수업" in asked[-1][2] and j["book"][0]["text"] == "선급", (asked[-1][2], j)
    r = c.post(f"/meetings/{lid}/fix", json={"seq": 0, "text": "선급 시험 이야기", "heard": "성급", "fixed": "선급"}, headers=T1)
    assert r.json() == {"text": "선급 시험 이야기", "orig_text": "성급 시험 이야기"}, r.text
    assert c.post(f"/meetings/{lid}/fix", json={"seq": 0, "text": "x", "heard": "", "fixed": ""}, headers=T2).status_code == 403
    g = c.get(f"/lessons/{lid}", headers=T1).json()
    assert g["lines"][0]["text"] == "선급 시험 이야기" and g["lines"][0]["orig_text"] == "성급 시험 이야기", g["lines"]
    assert c.post(f"/meetings/{lid}/replace", json={"heard": "시험", "fixed": "검정"}, headers=T1).json() == {"changed": 1}

    print("meeting words OK")


if __name__ == "__main__":
    main()
