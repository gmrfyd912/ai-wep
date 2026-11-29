"""설치용 앱 1단계 시험: /app/version, 관리자 '앱 버전 관리', 오래된 설치본 426 막기.
실행: python -m tests.app_version_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import app_version
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("s1", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, S = tok("admin"), tok("s1")

    # 처음: 설치본 0 → 막지 않음, 로그인 없이 읽힘
    j = c.get("/app/version").json()
    assert j["latest_build"] == 0 and j["min_build"] == 0 and j["android_url"].endswith("ai-wep.apk"), j
    assert c.get("/me", headers={**S, "X-App-Build": "1"}).status_code == 200

    # 관리자만 바꿀 수 있음
    body = {"latest_build": 5, "min_build": 3, "ios_url": "https://gmrfyd912.github.io/ai-wep/app/", "notice": "새 기능"}
    assert c.put("/manage/app-version", json=body, headers=S).status_code == 403
    assert c.put("/manage/app-version", json={**body, "min_build": 9}, headers=A).status_code == 400  # 최소 > 최신
    assert c.put("/manage/app-version", json={**body, "ios_url": "http://x"}, headers=A).status_code == 400
    r = c.put("/manage/app-version", json=body, headers=A)
    assert r.status_code == 200 and r.json()["min_build"] == 3, r.text
    j = c.get("/app/version").json()
    assert j["latest_build"] == 5 and j["ios_url"].endswith("/app/") and j["notice"] == "새 기능", j

    # 최소 설치본보다 낮은 앱은 426, 같거나 높으면 통과, 헤더 없는 웹은 통과, 버전 확인은 늘 통과
    r = c.get("/me", headers={**S, "X-App-Build": "2"})
    assert r.status_code == 426 and r.json()["detail"]["code"] == "app_too_old", r.text
    assert c.get("/me", headers={**S, "X-App-Build": "3"}).status_code == 200
    assert c.get("/me", headers=S).status_code == 200
    assert c.get("/app/version", headers={"X-App-Build": "1"}).status_code == 200
    assert app_version.too_old("abc") is False
    print("app_version_check OK")


if __name__ == "__main__":
    main()
