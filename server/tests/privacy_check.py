"""개인정보 동의·AI 학습 켜기/끄기·내 정보 내려받기·수료 1년 뒤 자동 삭제·학습용 ZIP 거르기 시험.
Supabase 는 가짜. 실행: python -m tests.privacy_check"""
import json
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import admin_settings
import app as server
import inbox
import privacy
import push
from tests import fake_db as db

V = accounts.CONSENT_VERSION


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    db.insert_rows("courses", [{"id": "11111111-1111-4111-8111-111111111111", "name": "뉴딜2기", "active": True, "sort": 1}])
    c1 = db.TABLES["courses"][0]["id"]
    c = TestClient(server.app)
    full = {"version": V, "age14": True, "terms": True, "privacy": True, "ai_training": False, "lang": "vi"}

    # 가입: 필수 하나라도 빠지면 거절, 옛 판도 거절
    base = {"login_id": "kim", "password": "1111", "name": "김민수", "role": "student", "course_ids": [c1]}
    assert c.post("/auth/signup", json=base | {"consent": full | {"terms": False}}).json()["detail"]["code"] == "consent_required"
    assert c.post("/auth/signup", json=base | {"login_id": "kim2", "consent": full | {"version": "old"}}).json()["detail"]["code"] == "consent_old"
    assert not db.TABLES.get("users")   # 거절되면 계정을 만들지 않는다
    r = c.post("/auth/signup", json=base | {"consent": full})
    assert r.status_code == 200, r.text
    u = r.json()["user"]
    assert u["consent_version"] == V and u["ai_training"] is False
    row = db.TABLES["users"][0]
    assert row["consent_version"] == V and row["consented_at"]
    log = db.TABLES["consent_log"]
    assert len(log) == 1 and log[0]["items"] == {"age14": True, "terms": True, "privacy": True, "ai_training": False}
    assert log[0]["lang"] == "vi"
    H = {"Authorization": f"Bearer {r.json()['token']}"}
    assert c.get("/me", headers=H).json()["needs_consent"] is False

    # 옛 앱 가입(동의 없음): 가입은 되고, 로그인 뒤 동의 화면
    r = c.post("/auth/signup", json=base | {"login_id": "lee", "name": "이영희"})
    lee = next(x for x in db.TABLES["users"] if x["login_id"] == "lee")
    lee["consent_version"] = None   # 진짜 표처럼 칸은 있고 값이 비어 있음
    H2 = {"Authorization": f"Bearer {r.json()['token']}"}
    assert c.get("/me", headers=H2).json()["needs_consent"] is True
    # step43 전(칸 없음)이면 묻지 않는다
    del lee["consent_version"]
    assert c.get("/me", headers=H2).json()["needs_consent"] is False
    lee["consent_version"] = None
    assert c.post("/me/consent", headers=H2, json=full | {"privacy": False}).status_code == 400
    me = c.post("/me/consent", headers=H2, json=full | {"ai_training": True}).json()
    assert me["needs_consent"] is False and me["ai_training"] is True
    # 판이 바뀌면 다시 묻는다
    lee["consent_version"] = "2000-01-01"
    assert c.get("/me", headers=H2).json()["needs_consent"] is True
    lee["consent_version"] = V
    # 관리자는 묻지 않는다
    assert accounts.public_user({"id": "x", "login_id": "admin", "name": "관리자", "role": "admin",
                                 "consent_version": None})["needs_consent"] is False

    # AI 학습 끄기/켜기 + 기록
    kim = next(x for x in db.TABLES["users"] if x["login_id"] == "kim")
    assert c.put("/me/ai-training", headers=H, json={"on": True}).json()["ai_training"] is True
    assert kim["ai_training"] is True
    h = c.get("/me/consent", headers=H).json()
    assert h["required"] == V and h["history"][0]["items"] == {"ai_training": True} and len(h["history"]) == 2
    c.put("/me/ai-training", headers=H, json={"on": False})

    # 학습용 ZIP: 동의한 사람(lee) 사진만
    db.insert_rows("submissions", [
        {"id": "s-kim", "user_id": kim["id"], "status": "ok", "hidden": False, "photo_path": "a.jpg", "created_at": "2026-12-01T00:00:00+00:00"},
        {"id": "s-lee", "user_id": lee["id"], "status": "ok", "hidden": False, "photo_path": "b.jpg", "created_at": "2026-12-02T00:00:00+00:00"},
    ])
    rows = admin_settings._rows(admin_settings.ExportQuery(range="all"))
    assert [x["id"] for x in rows] == ["s-lee"]

    # 내 정보 내려받기: 비밀번호 등은 빼고, 사진 주소 포함
    r = c.get("/me/export", headers=H)
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    d = json.loads(r.content)
    assert d["account"]["name"] == "김민수" and "password_hash" not in d["account"] and "login_key" not in d["account"]
    assert d["tables"]["submissions"][0]["photo_link"] == "https://fake/photos/a.jpg"
    assert d["courses"] == [{"id": c1, "name": "뉴딜2기"}]
    assert len(d["tables"]["consent_log"]) == 3

    # 휴대폰용 10분짜리 주소: 다른 종류의 서명은 거절
    path = c.post("/me/export-link", headers=H).json()["path"]
    assert json.loads(c.get(path).content)["account"]["login_id"] == "kim"
    assert c.get("/me/export/download?t=bad.sig").status_code == 403
    from admin_settings import _sign
    assert c.get("/me/export/download?t=" + _sign({"kind": "other", "uid": kim["id"], "exp": 9999999999})).status_code == 403

    # 관리자 현황
    db.insert_rows("users", {"login_id": "admin", "login_key": "admin", "name": "관리자", "role": "admin",
                             "status": "active", "password_hash": accounts.hash_password("adminpw")})
    HA = {"Authorization": f"Bearer {c.post('/auth/login', json={'login_id': 'admin', 'password': 'adminpw'}).json()['token']}"}
    lee["consent_version"] = None
    s = c.get("/admin/privacy", headers=HA).json()
    assert s["total"] == 2 and s["done"] == 1 and s["todo"] == [{"id": lee["id"], "name": "이영희", "role": "student"}]
    assert s["ai_off"] == 1 and s["ai_on"] == 0
    assert c.get("/admin/privacy", headers=H).status_code == 403
    # AI 학습 동의 안 한 사람 명단: 김민수는 가입 때 안 함 → 켬 → 설정에서 끔 = '나중에 끔'. 관리자만 볼 수 있다
    a = c.get("/admin/privacy/ai-off", headers=HA).json()
    assert a["ready"] and a["count"] == 1 and a["people"][0]["id"] == kim["id"], a
    assert a["people"][0]["how"] == "later" and a["people"][0]["courses"] == ["뉴딜2기"] and a["people"][0]["at"]
    assert c.get("/admin/privacy/ai-off", headers=H).status_code == 403
    assert privacy._off_event([{"items": {"age14": True, "terms": True, "ai_training": False}, "created_at": "t1"}]) == ("t1", "signup")
    assert privacy._off_event([{"items": {"ai_training": True}, "created_at": "t2"},
                               {"items": {"ai_training": False}, "created_at": "t1"}]) == (None, None)

    # 하루 한 번 묶음 알림: 새로 안 한 사람이 있으면 관리자에게 확인할 일 + 휴대폰 알림, 없으면 안 보냄
    dsent = []
    real_send = push._send
    push._send = lambda ids, kind, name="", data=None, force=False: dsent.append((list(ids), kind, name, force)) or 1
    t0 = datetime.now(timezone.utc) + timedelta(minutes=1)
    assert privacy.run_ai_digest(t0) == 1
    admin_id0 = next(x["id"] for x in db.TABLES["users"] if x["role"] == "admin")
    assert dsent == [([admin_id0], "ai_optout", "1", True)]
    it = [x for x in db.TABLES["inbox_items"] if x["kind"] == "ai_optout"]
    assert len(it) == 1 and it[0]["user_id"] == admin_id0 and it[0]["data"]["n"] == 1
    assert privacy.run_ai_digest(t0 + timedelta(days=1)) == 0 and len(dsent) == 1   # 새로 없으면 안 보냄
    # 다시 켠 사람은 세지 않는다
    c.put("/me/ai-training", headers=H, json={"on": True})
    assert privacy.run_ai_digest(t0 + timedelta(days=2)) == 0 and len(dsent) == 1
    c.put("/me/ai-training", headers=H, json={"on": False})
    push._send = real_send
    # 시각 전에는 안 하고, 시각 뒤에는 하루 한 번만
    calls = []
    real_dg = privacy.run_ai_digest
    privacy.run_ai_digest = lambda n=None: calls.append(n)
    kst9 = timezone(timedelta(hours=9))
    db.TABLES["app_settings"] = [x for x in db.TABLES.get("app_settings", []) if x.get("key") != "privacy_ai_digest"]
    privacy.maybe_ai_digest(datetime(2027, 1, 5, 17, 59, tzinfo=kst9))
    privacy.maybe_ai_digest(datetime(2027, 1, 5, 18, 1, tzinfo=kst9))
    import time as _t
    _t.sleep(0.2)
    assert len(calls) == 1, calls
    db.SETTINGS["privacy_ai_digest"] = {"day": "2027-01-05"}
    privacy.maybe_ai_digest(datetime(2027, 1, 5, 19, 0, tzinfo=kst9))
    _t.sleep(0.2)
    assert len(calls) == 1
    privacy.run_ai_digest = real_dg
    assert "ai_optout" in inbox.KINDS and "ai_optout" in push.TEXT
    lee["consent_version"] = V

    # 수료 1년 뒤 자동 삭제: 알림 → 7일 뒤 삭제. 활동 중인 사람·최근 접속한 수료생은 그대로
    now = datetime(2027, 12, 1, tzinfo=timezone.utc)
    old = (now - timedelta(days=361)).isoformat()
    kim.update({"status": "graduated", "last_login_at": old, "avatar_path": "avatars/kim.jpg"})
    lee.update({"status": "active", "last_login_at": (now - timedelta(days=400)).isoformat()})
    sent = []
    push._send = lambda ids, kind, name="", data=None, force=False: sent.append((list(ids), kind, force)) or 1
    r1 = privacy.run_purge(now)
    assert r1 == {"warned": 1, "deleted": 0}
    assert sent == [([kim["id"]], "purge_soon", True)]
    admin_id = next(x["id"] for x in db.TABLES["users"] if x["role"] == "admin")
    items = [x for x in db.TABLES["inbox_items"] if x["kind"] == "purge_soon"]
    assert len(items) == 1 and items[0]["user_id"] == admin_id and items[0]["name"] == "김민수"
    # 다음 날: 다시 알리지 않음
    assert privacy.run_purge(now + timedelta(days=1)) == {"warned": 0, "deleted": 0}
    # 1년이 지났어도 알린 뒤 7일 전이면 아직 안 지움
    assert privacy.run_purge(now + timedelta(days=5)) == {"warned": 0, "deleted": 0}
    assert any(x["id"] == kim["id"] for x in db.TABLES["users"])
    r2 = privacy.run_purge(now + timedelta(days=7))
    assert r2 == {"warned": 0, "deleted": 1}
    assert not any(x["id"] == kim["id"] for x in db.TABLES["users"])
    assert any(x["id"] == lee["id"] for x in db.TABLES["users"])   # 활동 중이면 안 지움
    assert ("photos", "avatars/kim.jpg") in [(b, p) for b, p in db.REMOVED] if hasattr(db, "REMOVED") else True

    # 알림 받고 관리자가 다시 열면(활동 중) 지우지 않고 알림 기록도 지운다
    lee.update({"status": "graduated", "last_login_at": (now - timedelta(days=362)).isoformat()})
    privacy.run_purge(now)
    assert lee["id"] in accounts._setting("privacy_purge", {})["warned"]
    lee["status"] = "active"
    privacy.run_purge(now + timedelta(days=10))
    assert any(x["id"] == lee["id"] for x in db.TABLES["users"])
    assert lee["id"] not in accounts._setting("privacy_purge", {})["warned"]

    # 하루 한 번만
    calls = []
    real = privacy.run_purge
    privacy.run_purge = lambda n=None: calls.append(n)
    privacy._day["last"] = None
    privacy.maybe_purge(now)
    privacy.maybe_purge(now + timedelta(hours=2))
    import time
    time.sleep(0.2)
    assert len(calls) == 1
    privacy.run_purge = real
    assert "purge_soon" in inbox.KINDS and "purge_soon" in push.TEXT
    print("privacy_check OK")


if __name__ == "__main__":
    main()
