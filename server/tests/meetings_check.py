"""회의 듣기 모드 시험: 시작·정보 고치기·글자 올리기(수업 길 그대로)·끝·보고서(한 번에 / 10분씩 나눠)·고치기·PDF·
연 사람만·수업 목록과 섞이지 않음·보관 기간에 안 지워짐·한도·관리자 설정·끄기.
실행: python -m tests.meetings_check"""
import os
from datetime import timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import lessons
import meetings
import report
from tests import fake_db as db


class FakeResp:
    status_code = 200
    text = "{}"

    def json(self):
        return {"api_key": "temp_key_123"}


REPORT = {"title": "12월 실습 일정", "purpose": "실습실 사용 순서를 정한다.", "attendees": ["박OO"],
          "agenda": [{"title": "실습실 사용 순서", "points": ["2반은 오후가 좋다는 의견"]}],
          "decisions": ["2반은 화·목 오후 사용하기로 함"], "actions": [{"task": "용접봉 주문", "owner": "박OO", "due": "12/10"}],
          "next": "", "pending": []}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    os.environ["SONIOX_API_KEY"] = "real_secret"
    lessons._http.post = lambda url, **kw: FakeResp()
    report.configured = lambda: True
    asked = []

    def fake_ask(model, system, text, *a, **k):
        asked.append((model, system, text, a, k))
        if "one part of a longer meeting" in system:
            return {"agenda": [{"title": "부분 안건", "points": ["요점"]}], "decisions": [], "actions": [], "pending": [], "names": [], "next": ""}
        return dict(REPORT)
    daily._ask = fake_ask

    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("st", "staff"), ("s1", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, ST, S1 = tok("admin"), tok("t1"), tok("st"), tok("s1")

    # 교육생은 못 씀, 행정 관리자는 씀
    assert c.get("/meetings/config", headers=S1).json()["can"] is False
    assert c.post("/meetings/start", json={}, headers=S1).status_code == 403
    j = c.get("/meetings/config", headers=ST).json()
    assert j["can"] and j["active"] is None and j["left_s"] == 20 * 3600, j

    # 시작 (정보 건너뛰기) → 회의에 맞는 받아쓰기 설명
    r = c.post("/meetings/start", json={"lang": "ko"}, headers=ST)
    assert r.status_code == 200, r.text
    mid = r.json()["lesson"]["id"]
    assert r.json()["lesson"]["kind"] == "meeting"
    assert "회의" in r.json()["stt"]["config"]["context"]["general"][0]["value"]
    assert c.get("/meetings/config", headers=ST).json()["active"]["id"] == mid

    # 회의 중에 정보 적기 → 다시 이을 때 참석자 이름이 받아쓰기 단어로
    r = c.put(f"/meetings/{mid}/info", json={"title": "실습 회의", "place": "교사실", "attendees": ["박OO", "김OO", ""]}, headers=ST)
    assert r.status_code == 200 and r.json()["attendees"] == ["박OO", "김OO"], r.text
    k = c.post(f"/lessons/{mid}/key", json={"lang": "ko"}, headers=ST).json()
    assert k["stt"]["config"]["context"]["terms"][:2] == ["박OO", "김OO"], k

    # 글자 올리기는 수업 길 그대로, 다른 사람은 못 봄 (관리자도)
    body = {"seconds": 30, "lines": [{"seq": i, "at_s": i * 5, "speaker": "1", "text": f"안건 이야기 {i}"} for i in range(5)]}
    assert c.post(f"/lessons/{mid}/lines", json=body, headers=ST).json() == {"saved": 5, "over": False}
    for h in (A, T1):
        assert c.post(f"/lessons/{mid}/lines", json=body, headers=h).status_code == 403
        assert c.get(f"/meetings/{mid}", headers=h).status_code == 403
        assert c.get(f"/lessons/{mid}", headers=h).status_code == 403

    # 듣는 중엔 보고서 못 만듦 → 끝
    assert c.post(f"/meetings/{mid}/report", headers=ST).status_code == 409
    assert c.post(f"/lessons/{mid}/end", json={"seconds": 40}, headers=ST).status_code == 200

    # 수업 목록·수업 설정 화면에 섞이지 않음
    assert c.get("/lessons", headers=A).json()["lessons"] == []
    assert c.get("/lessons/config", headers=A).json()["active"] is None

    # 보고서 (짧은 회의: 한 번에, Sonnet)
    r = c.post(f"/meetings/{mid}/report", headers=ST)
    assert r.status_code == 200, r.text
    rep = r.json()["report"]
    assert rep["decisions"] and rep["actions"][0]["owner"] == "박OO" and "김OO" in rep["attendees"], rep
    assert asked[-1][0] == "claude-sonnet-5-5" and "참석자(적은 것): 박OO, 김OO" in asked[-1][2]
    # 생각하는 몫까지 넉넉히 (6000 이면 생각하다 한도를 넘겨 보고서가 안 만들어졌다)
    assert asked[-1][3][0] >= 16000 and asked[-1][4].get("effort") == "medium", asked[-1][3:]
    g = c.get(f"/meetings/{mid}", headers=ST).json()
    assert g["report"]["title"] == "12월 실습 일정" and len(g["lines"]) == 5 and g["meeting"]["has_report"]

    # 고치기
    r = c.put(f"/meetings/{mid}/report", json={**REPORT, "decisions": ["고친 결정"], "actions": [{"task": "", "owner": "x"}]}, headers=ST)
    assert r.json()["report"]["decisions"] == ["고친 결정"] and r.json()["report"]["actions"] == [], r.text

    # PDF
    link = c.post(f"/meetings/{mid}/links", headers=ST).json()["path"]
    f = c.get(link)
    assert f.status_code == 200 and f.content[:4] == b"%PDF", f.text[:200]
    assert c.post(f"/meetings/{mid}/links", headers=T1).status_code == 403

    # 긴 회의: 10분씩 나눠 먼저 정리한 뒤 합침
    m2 = c.post("/meetings/start", json={"title": "긴 회의"}, headers=T1).json()["lesson"]["id"]
    long_lines = [{"seq": i, "at_s": i * 20, "speaker": str(i % 2 + 1), "text": "가" * 300} for i in range(100)]
    for i in range(0, 100, 50):
        c.post(f"/lessons/{m2}/lines", json={"seconds": 2000, "lines": long_lines[i:i + 50]}, headers=T1)
    c.post(f"/lessons/{m2}/end", json={"seconds": 2000}, headers=T1)
    asked.clear()
    assert c.post(f"/meetings/{m2}/report", headers=T1).status_code == 200
    parts = [a for a in asked if "one part of a longer meeting" in a[1]]
    assert len(parts) == 4 and "10분씩 먼저 정리한 메모" in asked[-1][2], len(parts)
    assert all(x[3][0] >= 8000 for x in parts), [x[3] for x in parts]
    assert [m["id"] for m in c.get("/meetings", headers=T1).json()["meetings"]] == [m2]

    # 수업 보관 기간이 지나도 회의는 안 지워짐
    old = (lessons._now() - timedelta(days=400)).isoformat()
    for row in db.TABLES["lessons"]:
        row["started_at"] = old
    lessons._cleaned_day[0] = ""
    lessons._cleanup()
    assert len([x for x in db.TABLES["lessons"] if x["kind"] == "meeting"]) == 2

    # 한도
    c.put("/manage/meetings", json={"on": True, "month_hours": 1}, headers=A)
    for row in db.TABLES["lessons"]:
        row["started_at"], row["seconds"] = lessons._now().isoformat(), 4000
    r = c.post("/meetings/start", json={}, headers=ST)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "lesson_month_limit", r.text

    # 관리자 설정·끄기
    assert c.get("/manage/meetings", headers=T1).status_code == 403
    s = c.get("/manage/meetings", headers=A).json()
    assert s["month_hours"] == 1 and s["month_meetings"] == 2, s
    c.put("/manage/meetings", json={"on": False, "month_hours": 20}, headers=A)
    r = c.post("/meetings/start", json={}, headers=ST)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "meeting_off"

    # 지우기 (연 사람만)
    assert c.delete(f"/meetings/{mid}", headers=T1).status_code == 403
    assert c.delete(f"/meetings/{mid}", headers=ST).status_code == 200
    assert c.get(f"/meetings/{mid}", headers=ST).status_code == 404
    print("meetings_check OK")


if __name__ == "__main__":
    main()
