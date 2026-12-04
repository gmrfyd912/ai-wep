"""용접 용어집 시험: 관리자만·저장·AI 채우기(빈 칸만, 확인 전 표시)·받아쓰기 용어·실시간 번역 용어 짝·AI 번역 안내.
실행: python -m tests.glossary_check"""
import os

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import glossary
import lessons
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
    lessons._http.post = lambda url, **kw: FakeResp()
    report.configured = lambda: True
    asked = []

    def ask(model, system, text, *a, **k):
        asked.append((system, text))
        return {"items": [{"ko": ko, **{lang: f"{lang}:{ko}" for lang in glossary.LANGS}} for ko in text.split("\n")]}
    daily._ask = ask
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    db.insert_rows("user_courses", {"user_id": uid["t1"], "course_id": c1})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1 = tok("admin"), tok("t1")

    assert c.get("/manage/glossary", headers=T1).status_code == 403
    g = c.get("/manage/glossary", headers=A).json()
    assert g["items"] == [] and g["langs"] == glossary.LANGS and g["max"] == 300
    # 저장: 빈 말·겹친 말·모르는 언어는 빼고
    r = c.put("/manage/glossary", json={"items": [
        {"ko": " 아크 ", "tr": {"vi": "hồ quang", "xx": "?", "en": " "}, "ai": ["vi", "en"]},
        {"ko": "아크", "tr": {"vi": "다른 말"}}, {"ko": "", "tr": {"vi": "x"}},
        {"ko": "가우징토치", "tr": {}}]}, headers=A).json()
    assert r["items"] == [{"ko": "아크", "tr": {"vi": "hồ quang"}, "ai": ["vi"]}, {"ko": "가우징토치", "tr": {}, "ai": []}], r
    assert c.put("/manage/glossary", json={"items": [{"ko": f"용어{i}"} for i in range(301)]}, headers=A).status_code == 400
    # 받아쓰기 용어에 자동으로 들어간다, 실시간 번역 용어 짝
    assert "가우징토치" in lessons.terms()
    assert glossary.pairs("vi") == [{"source": "아크", "target": "hồ quang"}] and glossary.pairs("en") == []
    lid = c.post("/lessons/start", json={"course_id": c1}, headers=T1).json()["lesson"]["id"]
    k = c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "vi"}, headers=T1).json()["stt"]["config"]
    assert k["context"]["translation_terms"] == [{"source": "아크", "target": "hồ quang"}]
    assert sum(len(t) + 1 for t in k["context"]["terms"]) <= 3100
    k = c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "en"}, headers=T1).json()["stt"]["config"]
    assert "translation_terms" not in k["context"]
    # AI 번역 안내: 글에 나온 용어만
    assert "아크 = hồ quang" in glossary.hint("vi", "오늘은 아크를 배워요") and glossary.hint("vi", "전류 이야기") == ""
    # AI 가 기본 용어 채우기: 이미 적힌 칸은 그대로, 채운 칸은 확인 전
    r = c.post("/manage/glossary/fill", headers=A)
    assert r.status_code == 200, r.text
    r = r.json()
    by = {it["ko"]: it for it in r["items"]}
    assert by["아크"]["tr"]["vi"] == "hồ quang" and by["아크"]["tr"]["en"] == "en:아크" and "en" in by["아크"]["ai"]
    assert "모재" in by and set(by["모재"]["ai"]) == set(glossary.LANGS) and "웰디" not in by
    assert r["filled"] > 500 and len(asked) >= 3 and len(r["items"]) <= 300
    assert c.get("/manage/glossary", headers=A).json()["items"] == r["items"]
    # 다시 누르면 더 채울 것이 없다
    n = len(asked)
    assert c.post("/manage/glossary/fill", headers=A).json()["filled"] == 0 and len(asked) == n
    # 길이 한도: 용어 짝이 많아도 정해진 길이를 넘지 않는다
    k = c.post(f"/lessons/{lid}/key", json={"lang": "ko", "tr": "vi"}, headers=T1).json()["stt"]["config"]["context"]
    assert sum(len(p["source"]) + len(p["target"]) + 2 for p in k["translation_terms"]) <= 3000
    print("glossary_check OK")


if __name__ == "__main__":
    main()
