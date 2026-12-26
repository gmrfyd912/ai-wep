"""설치용 앱 2단계 시험: 휴대폰 알림 기기 등록·관리자 설정·보내기(언어별 문구)·매일 문제 알림.
실행: python -m tests.push_check"""
from datetime import datetime, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import push
from tests import fake_db as db

T1 = "ExponentPushToken[aaa]"
T2 = "ExponentPushToken[bbb]"


class FakeResp:
    def __init__(self, n, bad=()):
        self._n, self._bad = n, bad

    def json(self):
        return {"data": [{"status": "error", "details": {"error": "DeviceNotRegistered"}} if i in self._bad
                         else {"status": "ok"} for i in range(self._n)]}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    sent = []
    bad = set()

    def fake_post(url, json=None, **kw):
        sent.extend(json)
        return FakeResp(len(json), {i for i, m in enumerate(json) if m["to"] in bad})
    push._http.post = fake_post

    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("s1", "student"), ("s2", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, S1, S2 = tok("admin"), tok("s1"), tok("s2")
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}

    # 기기 등록: 이상한 주소 막기, 같은 주소는 덮어쓰기, 언어 저장
    assert c.post("/push/token", json={"token": "abc"}, headers=S1).status_code == 400
    assert c.post("/push/token", json={"token": T1, "lang": "vi"}, headers=S1).status_code == 200
    assert c.post("/push/token", json={"token": T1, "lang": "vi"}, headers=S1).status_code == 200
    assert c.post("/push/token", json={"token": T2, "lang": "zz"}, headers=S2).status_code == 200
    rows = db.TABLES["push_tokens"]
    assert len(rows) == 2 and {r["lang"] for r in rows} == {"vi", "ko"}, rows

    # 보내기: 언어별 문구, 이름 넣기
    assert push._send([uid["s1"], uid["s2"]], "launch", name="민수") == 2
    by = {m["to"]: m for m in sent}
    assert by[T1]["title"].startswith("Xưởng") and "민수" in by[T1]["body"], by[T1]
    assert by[T2]["title"] == "'웰디의 조선소' 진수식" and by[T2]["data"]["kind"] == "launch", by[T2]

    # 관리자 설정: 관리자만, 끄면 안 보냄, 시각 형식 확인
    assert c.get("/manage/push", headers=S1).status_code == 403
    j = c.get("/manage/push", headers=A).json()
    assert j["live_ox"] and not j["daily"] and j["devices"] == 2, j  # 매일 문제 알림은 기본 꺼짐
    assert c.put("/manage/push", json={"live_ox": False, "daily": True, "launch": True, "daily_time": "25:00"}, headers=A).status_code == 400
    assert c.put("/manage/push", json={"live_ox": False, "daily": True, "launch": True, "daily_time": "9:5"}, headers=A).json()["daily_time"] == "09:05"
    sent.clear()
    assert push._send([uid["s1"]], "live_ox") == 0 and not sent

    # 앱을 지운 휴대폰은 목록에서 빠짐
    bad.add(T2)
    assert push._send([uid["s2"]], "daily") == 0
    assert [r["token"] for r in db.TABLES["push_tokens"]] == [T1]

    # 매일 문제 알림: 주말 X, 시각 전 X, 시각 뒤 한 번만, 이미 푼 사람 빼기
    sent.clear()
    import threading
    real_thread = threading.Thread

    class Now(real_thread):  # 뒤에서 하지 않고 바로
        def start(self):
            self.run()
    push.threading.Thread = Now
    sat = datetime(2026, 12, 5, 3, 0, tzinfo=timezone.utc)   # 토 12:00 KST
    early = datetime(2026, 12, 7, 0, 0, tzinfo=timezone.utc)  # 월 09:00 KST < 09:05
    late = datetime(2026, 12, 7, 0, 10, tzinfo=timezone.utc)  # 월 09:10 KST
    push.maybe_daily(sat)
    push.maybe_daily(early)
    assert not sent
    push.maybe_daily(late)
    assert [m["to"] for m in sent] == [T1], sent
    push.maybe_daily(late)
    assert len(sent) == 1  # 오늘은 이미 보냄
    db.TABLES["app_settings"] = [r for r in db.TABLES["app_settings"] if r["key"] != "push_daily_sent"]
    db.insert_rows("daily_answers", {"user_id": uid["s1"], "day": "2026-12-07", "question_id": "q"})
    push.maybe_daily(late)
    assert len(sent) == 1  # 이미 푼 사람은 안 보냄
    push.threading.Thread = real_thread

    # 지우기: 내 기기만
    assert c.post("/push/token/remove", json={"token": T1}, headers=S2).status_code == 200
    assert len(db.TABLES["push_tokens"]) == 1
    assert c.post("/push/token/remove", json={"token": T1}, headers=S1).status_code == 200
    assert not db.TABLES["push_tokens"]

    # 가입 알림 (모든 가입 → 시스템 관리자 휴대폰): 바로 가입 / 승인 대기 / 끄면 안 보냄
    T3 = "ExponentPushToken[adm]"
    assert c.post("/push/token", json={"token": T3, "lang": "ko"}, headers=A).status_code == 200
    cid = db.insert_rows("courses", {"name": "뉴딜3기", "active": True})[0]["id"]
    push.threading.Thread = Now
    sent.clear()
    base = {"password": "pass1234", "role": "student", "course_ids": [cid]}
    assert c.post("/auth/signup", json=base | {"login_id": "n1", "name": "김신입"}).status_code == 200
    assert len(sent) == 1 and sent[0]["to"] == T3, sent
    assert sent[0]["title"] == "새 가입자가 있어요" and sent[0]["body"] == "김신입 · 교육생 · 뉴딜3기", sent[0]
    assert sent[0]["data"]["kind"] == "signup" and not sent[0]["data"]["pending"]
    sent.clear()
    r = c.post("/auth/signup", json=base | {"login_id": "t1", "name": "박교사", "role": "teacher"})
    assert r.json().get("pending"), r.json()
    assert sent[0]["title"] == "가입 승인 요청이 왔어요" and sent[0]["body"] == "박교사 · 교사 · 뉴딜3기" and sent[0]["data"]["pending"], sent
    sent.clear()
    j = c.get("/manage/push", headers=A).json()
    assert j["signup"] is True
    assert c.put("/manage/push", json={**{k: j[k] for k in ("live_ox", "daily", "launch", "lesson_summary", "daily_time")},
                                     "signup": False, "photo_done": False}, headers=A).status_code == 200
    j = c.get("/manage/push", headers=A).json()
    assert j["signup"] is False and j["photo_done"] is False, j   # 사진 분석 끝 스위치도 이제 저장됨
    assert c.post("/auth/signup", json=base | {"login_id": "n2", "name": "이신입"}).status_code == 200
    assert not sent, sent   # 끄면 안 보냄 (승인 대기는 앱 안 '확인할 일'에는 그대로)
    push.threading.Thread = real_thread
    print("push_check OK")


if __name__ == "__main__":
    main()
