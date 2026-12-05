"""교실 화면 자막 시험: 코드 받기·글 보내기·자막 페이지 읽기·보는 언어만 번역·문장마다 번역·돌발 OX·수업 끝.
실행: python -m tests.caption_check"""
import os

from fastapi.testclient import TestClient

import accounts
import app as server
import caption
import daily
import lessons
import live
import push
import report
from tests import fake_db as db


class FakeResp:
    status_code = 200
    text = "{}"

    def json(self):
        return {"api_key": "temp_key_123"}


def main():
    db.install()
    os.environ["SONIOX_API_KEY"] = "test_key"
    db.SETTINGS["signup"] = {"avatar_required": False}
    calls = []
    lessons._http.post = lambda url, **kw: (calls.append(kw), FakeResp())[1]
    push.send = lambda *a, **k: None
    live._bg = lambda fn, *a: fn(*a)
    report.configured = lambda: True
    asked = []
    daily._ask = lambda model, system, text, *a, **k: (asked.append((system, text)), {"text": "UZ:" + text[:10]})[1]

    caption._bg = lambda fn, *a: fn(*a)
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("t2", "teacher"), ("s1", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    for u in ("t1", "s1"):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": c1})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2 = tok("admin"), tok("t1"), tok("t2")

    lid = c.post("/lessons/start", json={"course_id": c1}, headers=T1).json()["lesson"]["id"]
    assert c.get("/lessons/config", headers=T1).json()["caption"] is True
    # 코드: 교사만, 같은 수업은 같은 코드
    assert c.post(f"/lessons/{lid}/caption", json={}, headers=T2).status_code == 403
    code = c.post(f"/lessons/{lid}/caption", json={}, headers=T1).json()["code"]
    assert len(code) == 6 and code.isdigit()
    assert c.post(f"/lessons/{lid}/caption", json={}, headers=T1).json()["code"] == code
    assert c.get("/caption/000000").status_code == 404 or code == "000000"

    push_ = lambda seq, ko, tr=None, h=T1: c.post(f"/lessons/{lid}/caption/push", json={"code": code, "seq": seq, "ko": ko, "tr": tr or {}}, headers=h)
    # 아무도 안 보면 번역 연결을 열지 않는다
    r = push_(1, {"add": "아크는 전기의 흐름입니다. ", "partial": "전기가"}).json()
    assert r == {"ack": 1, "watching": False, "rt": [], "phones": 0}, r
    assert push_(2, {"add": "x"}, h=T2).status_code == 404
    # 자막 페이지: 로그인 없이 코드로, 고른 언어만
    v = c.get(f"/caption/{code}?langs=en,uz,xx,ko").json()
    assert v["status"] == "live" and v["course"] == "뉴딜4기" and list(v["streams"]) == ["ko", "en", "uz"], v
    assert v["streams"]["ko"] == {"text": "아크는 전기의 흐름입니다. ", "n": 15, "partial": "전기가", "mode": "ko"}
    assert v["streams"]["en"]["mode"] == "rt" and v["streams"]["uz"]["mode"] == "slow"
    # 이제 휴대폰에게 영어 실시간 번역을 열라고 알려 준다 (우즈베크어는 서버가 문장마다 번역)
    r = push_(2, {"add": "전기가 흘러가면서 저항 열이 발생합니다. 그래서 불꽃과 열이 생기는 겁니다. ", "partial": ""},
              {"en": {"add": "The arc is the flow of electricity.", "partial": " As electricity"}}).json()
    assert r["watching"] is True and r["rt"] == ["en"], r
    assert len(asked) == 1 and "Uzbek" in asked[0][0] and asked[0][1].startswith("전기가 흘러가면서"), asked
    v = c.get(f"/caption/{code}?langs=en,uz").json()
    assert v["streams"]["en"] == {"text": "The arc is the flow of electricity.", "n": 35, "partial": " As electricity", "mode": "rt"}
    assert v["streams"]["uz"]["text"].strip().startswith("UZ:전기가")
    # 같은 번호를 다시 보내면 글이 겹치지 않는다
    push_(2, {"add": "겹침", "partial": "말하는 중"})
    v = c.get(f"/caption/{code}?langs=en").json()
    assert "겹침" not in v["streams"]["ko"]["text"] and v["streams"]["ko"]["partial"] == "말하는 중"
    # 실시간 언어 수를 관리자가 줄이면 넘는 언어는 문장마다 번역
    s = c.get("/manage/lessons", headers=A).json()
    assert s["caption"] is True and s["caption_rt"] == 5
    keep = {k: s[k] for k in ("on", "summary", "keep_days", "month_hours", "terms")}
    assert c.put("/manage/lessons", json={**keep, "caption": True, "caption_rt": 9}, headers=A).status_code == 400
    # 번역 연결 열쇠
    calls.clear()
    k = c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "fil"}, headers=T1).json()["stt"]["config"]
    assert k["translation"] == {"type": "one_way", "target_language": "tl"}
    assert "translation" not in c.post(f"/lessons/{lid}/key", json={"lang": "ko"}, headers=T1).json()["stt"]["config"]
    assert c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "uz"}, headers=T1).status_code == 400

    # 교육생 휴대폰 자막: /live/now 가 자기 반 수업의 자막 코드를 알려 주고, 다른 반 교육생·교사에게는 안 준다
    db.insert_rows("users", {"login_id": "s9", "login_key": "s9", "name": "s9", "role": "student", "status": "active",
                             "password_hash": accounts.hash_password("p")})
    S1, S9 = tok("s1"), tok("s9")
    assert c.get("/live/now", headers=S1).json()["caption"] == {"code": code, "course": "뉴딜4기"}
    assert c.get("/live/now", headers=S9).json().get("caption") is None
    assert "caption" not in c.get("/live/now", headers=T1).json()
    # 휴대폰은 지난번 뒤로 늘어난 글만 받는다
    full = c.get(f"/caption/{code}?langs=vi&phone=p1").json()
    assert full["ox"] is None and "delta" not in full["streams"]["ko"] and full["streams"]["ko"]["n"] > 0
    kn, vn = full["streams"]["ko"]["n"], full["streams"]["vi"]["n"]
    assert push_(50, {"add": "새 문장입니다. "}, {"vi": {"add": "Cau moi. ", "partial": "dang"}}).json()["phones"] == 1
    d = c.get(f"/caption/{code}?langs=vi&phone=p1&since=ko:{kn},vi:{vn}").json()["streams"]
    assert d["ko"] == {**d["ko"], "text": "새 문장입니다. ", "delta": True, "n": kn + 9} and d["vi"]["text"] == "Cau moi. " and d["vi"]["partial"] == "dang", d
    d = c.get(f"/caption/{code}?langs=vi&phone=p2&since=ko:{kn + 9},vi:{vn + 9}").json()["streams"]
    assert d["ko"]["text"] == "" and d["ko"]["delta"] is True and d["vi"]["text"] == ""
    assert "delta" not in c.get(f"/caption/{code}?langs=vi&phone=p2&since=ko:999999").json()["streams"]["ko"]  # 서버가 다시 켜진 경우: 전부
    assert push_(51, {}).json()["phones"] == 2

    # 돌발 OX 가 자막 화면에도 뜬다
    q = {"question": "역극성은 용입이 얕다.", "answer": 0, "explanation": "풀이", "page": None, "id": None, "book_id": None, "translations": {}}
    quiz = live.start_quiz(c1, {"id": uid["t1"]}, q, 20, 0, rest=[{**q, "question": "둘째", "answer": 1}])
    c.get("/live/now", headers=tok("s1"))
    ox = c.get(f"/caption/{code}").json()["ox"]
    assert ox["phase"] == "open" and [p["question"] for p in ox["parts"]] == ["역극성은 용입이 얕다.", "둘째"] and "answer" not in ox["parts"][0], ox
    c.post(f"/live/end/{quiz['id']}", headers=T1)
    ox = c.get(f"/caption/{code}").json()["ox"]
    assert ox["phase"] == "ended" and [p["answer"] for p in ox["parts"]] == [0, 1], ox

    # "이 부분 모르겠어요": 그 반 교육생만, 10초에 한 번, 그때 선생님이 방금 한 말과 함께 남는다
    assert c.post("/class-captions/mark", json={"code": code}, headers=S9).status_code == 403
    assert c.post("/class-captions/mark", json={"code": code}, headers=S1).json() == {"ok": True}
    assert c.post("/class-captions/mark", json={"code": code}, headers=S1).json() == {"ok": True, "again": True}
    assert len(db.TABLES["lesson_marks"]) == 1 and "새 문장입니다." in db.TABLES["lesson_marks"][0]["ko"]
    m = c.get(f"/lessons/{lid}/marks", headers=T1).json()
    assert m["students"] == 1 and m["marks"][0]["count"] == 1 and "user_id" not in m["marks"][0], m
    assert c.get(f"/lessons/{lid}/marks", headers=S1).status_code == 403
    assert c.post(f"/lessons/{lid}/lines", json={"lines": [{"seq": 0, "at_s": 1, "text": "아크는 전기 불꽃입니다."}]}, headers=T1).status_code == 200

    # 수업 끝 → 자막 화면에 끝났다고 알리고, 더 못 보냄
    c.post(f"/lessons/{lid}/end", json={"seconds": 60}, headers=T1)
    v = c.get(f"/caption/{code}?langs=en").json()
    assert v["status"] == "ended" and v["ox"] is None
    assert push_(9, {"add": "끝난 뒤"}).status_code == 409
    # 수업 뒤 자막 다시 보기: 수업 중의 번역 글이 언어마다 남고, 그 반 교육생이 자기 언어로 본다
    saved = {r["lang"]: r["text"] for r in db.TABLES["lesson_captions"] if r["lesson_id"] == lid}
    assert "Cau moi." in saved["vi"] and saved["ko"].strip(), saved.keys()
    past = c.get("/class-captions", headers=S1).json()["lessons"]
    assert [x["id"] for x in past] == [lid] and "vi" in past[0]["langs"], past
    assert c.get("/class-captions", headers=S9).json()["lessons"] == []
    one = c.get(f"/class-captions/{lid}?lang=vi", headers=S1).json()
    assert one["ko"] == saved["ko"] and "Cau moi." in one["tr"], one
    assert "ko" not in past[0]["langs"]
    # 지난 수업의 문장을 눌러 "모르겠어요": 한국어 문장은 그 문장 그대로, 번역 문장은 위치표로 찾은 한국어 글이 남는다
    import inbox
    real_add = inbox.add
    inbox.add = lambda *a, **k: real_add(*a, **{**k, "wait": True})
    db.TABLES["lesson_marks"][:] = []
    n0 = 0
    at = one["ko"].index("아크")
    r = c.post("/class-captions/mark-at", json={"lesson_id": lid, "lang": "ko", "offset": at}, headers=S1)
    assert r.json() == {"ok": True}, r.text
    m = db.TABLES["lesson_marks"][-1]
    assert m["ko"].startswith("아크") and m["user_id"] == uid["s1"] and len(db.TABLES["lesson_marks"]) == n0 + 1, m
    assert c.post("/class-captions/mark-at", json={"lesson_id": lid, "lang": "ko", "offset": at + 3}, headers=S1).json() == {"ok": True, "again": True}
    r = c.post("/class-captions/mark-at", json={"lesson_id": lid, "lang": "vi", "offset": one["tr"].index("Cau moi.")}, headers=S1)
    assert r.json() in ({"ok": True}, {"ok": True, "again": True}), r.text
    ko2, pos2 = caption._ko_for(one["ko"], one["tr"], [r_ for r_ in db.TABLES["lesson_captions"] if r_["lesson_id"] == lid and r_["lang"] == "vi"][0].get("map") or [], "vi", one["tr"].index("Cau moi."))
    m2 = {"ko": ko2}
    assert pos2 > 0 and m2["ko"] and m2["ko"] in one["ko"], m2
    assert c.post("/class-captions/mark-at", json={"lesson_id": lid, "lang": "ko", "offset": 0}, headers=S9).status_code == 403
    # 끝난 수업의 표시는 교사의 "확인할 일"에 한 줄 (수업마다 하나)
    box = [i for i in c.get("/inbox", headers=T1).json()["items"] if i["kind"] == "late_mark"]
    assert len(box) == 1 and box[0]["ref_id"] == lid and box[0]["data"]["at"], box
    inbox.add = real_add
    assert c.get(f"/class-captions/{lid}?lang=es", headers=S1).json()["tr"] == ""
    assert c.get(f"/class-captions/{lid}?lang=vi", headers=S9).status_code == 404

    # 관리자가 끄면 코드를 안 준다
    c.put("/manage/lessons", json={**keep, "caption": False, "caption_rt": 2}, headers=A)
    lid2 = c.post("/lessons/start", json={"course_id": c1}, headers=T1).json()["lesson"]["id"]
    r = c.post(f"/lessons/{lid2}/caption", json={}, headers=T1)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "lesson_caption_off"
    assert c.get("/lessons/config", headers=T1).json()["caption"] is False
    # 교육생 휴대폰 자막만 끄면 코드는 주지만 교육생에게 알리지 않는다
    c.put("/manage/lessons", json={**keep, "caption": True, "caption_rt": 2, "caption_phone": False}, headers=A)
    assert c.get("/manage/lessons", headers=A).json()["caption_phone"] is False
    code2 = c.post(f"/lessons/{lid2}/caption", json={}, headers=T1).json()["code"]
    assert code2 and c.get("/live/now", headers=S1).json().get("caption") is None
    print("caption_check OK")


if __name__ == "__main__":
    main()
