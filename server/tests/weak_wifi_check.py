"""약한 와이파이 대비 시험 (박사 승인 2026-12-06): 같은 번호(job_id) 두 번 기록 막기, 보관했다 늦게 온 평가 사진,
분석 끝 확인할 일(photo_done), 멈춘 예전 기록 다시 분석. Supabase 는 메모리 가짜. 실행: python -m tests.weak_wifi_check"""
import time
from datetime import datetime, timedelta, timezone

import cv2
import numpy as np
from fastapi.testclient import TestClient

import accounts
import app as server
import scoring
from tests import fake_db as db

NOW = datetime.now(timezone.utc)


def iso(**kw):
    return (NOW + timedelta(**kw)).isoformat()


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    scoring._CACHE["value"] = None
    db.TABLES["app_settings"] = [{"key": "criteria", "value": {"outline_review": "off"}}]
    calls = {"n": 0}

    def fake_analyze(img, *a, **kw):
        calls["n"] += 1
        return ({"status": "ok", "bead": {"width": {"min_mm": 8.0, "max_mm": 8.8, "mean_mm": 8.4},
                                          "straightness": {"max_dev_mm": 0.4}}, "defects": []}, None, None)
    server.analyze_image = fake_analyze
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1 = user("s1", "student")
    user("t1", "teacher")
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, T1 = tok("s1"), tok("t1")
    jpg = cv2.imencode(".jpg", np.full((60, 80, 3), 128, np.uint8))[1].tobytes()

    def upload(h, job="", eval_id="", queued=False, taken=""):
        return c.post("/analyze", headers=h, files={"photo": ("p.jpg", jpg, "image/jpeg")}, data={
            "process": "SMAW", "position": "2F", "material": "CS", "work_type": "plate", "job_id": job,
            "eval_id": eval_id, "specimen_no": "A-1", "queued": "1" if queued else "", "taken_at": taken})

    subs = lambda: db.TABLES.get("submissions", [])

    # 1) 같은 번호로 두 번 오면 (대답만 끊긴 경우) 한 번만 기록하고 같은 결과
    r1 = upload(S1, job="job-aaaa1111-bbbb2222")
    assert r1.status_code == 200, r1.text
    n_rows, n_calls = len(subs()), calls["n"]
    r2 = upload(S1, job="job-aaaa1111-bbbb2222")
    assert r2.status_code == 200 and r2.json()["id"] == r1.json()["id"], r2.text
    assert len(subs()) == n_rows and calls["n"] == n_calls
    # 번호 없이 보내면 예전처럼 매번 새로
    assert upload(S1).json()["id"] != r1.json()["id"]

    # 2) 처음 것이 아직 분석 중이면 409 still_processing (휴대폰은 조금 뒤 다시), 5분 넘게 멈췄으면 새로 분석
    stuck = db.insert_rows("submissions", {"user_id": s1, "status": "processing", "job_id": "job-stuck000-00000000",
                                           "created_at": iso(seconds=-30), "photo_path": "x"})[0]
    server.PROGRESS["job-stuck000-00000000"] = ("measure", time.time())   # 이 서버가 아직 분석 중
    r = upload(S1, job="job-stuck000-00000000")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "still_processing", r.text
    srow = next(x for x in subs() if x["id"] == stuck["id"])
    srow["created_at"] = iso(minutes=-10)
    r = upload(S1, job="job-stuck000-00000000")
    assert r.status_code == 200 and r.json()["id"] != stuck["id"], r.text
    assert srow["job_id"] is None and srow["status"] == "error" and srow["hidden"] is True

    # 2-1) 서버가 다시 시작돼 분석이 끊긴 기록 (진행 단계 기록 없음): 5분을 기다리지 않고 바로 새로 분석 (박사 승인 2026-12-15)
    lost = db.insert_rows("submissions", {"user_id": s1, "status": "processing", "job_id": "job-lost0000-00000000",
                                          "created_at": iso(seconds=-30), "photo_path": "x"})[0]
    server.PROGRESS.pop("job-lost0000-00000000", None)
    r = upload(S1, job="job-lost0000-00000000")
    assert r.status_code == 200 and r.json()["id"] != lost["id"], r.text
    lrow = next(x for x in subs() if x["id"] == lost["id"])
    assert lrow["job_id"] is None and lrow["status"] == "error" and lrow["hidden"] is True
    # 같은 번호로 또 오면 새 기록의 결과를 그대로 (두 번 기록하지 않음)
    r2 = upload(S1, job="job-lost0000-00000000")
    assert r2.status_code == 200 and r2.json()["id"] == r.json()["id"], r2.text

    # 3) 보관했다 올린 사진: 본인 확인할 일에 '분석 끝'
    r = upload(S1, job="job-queued00-00000001", queued=True, taken=iso(minutes=-20))
    assert r.status_code == 200, r.text
    row = next(x for x in subs() if x["id"] == r.json()["id"])
    assert row.get("taken_at") and row.get("job_id") == "job-queued00-00000001"
    for _ in range(50):
        if any(i["kind"] == "photo_done" for i in db.TABLES.get("inbox_items", [])):
            break
        time.sleep(0.05)
    box = c.get("/inbox", headers=S1).json()["items"]
    assert any(i["kind"] == "photo_done" and i["ref_id"] == r.json()["id"] for i in box), box

    # 4) 평가: 마감 뒤 도착해도 찍은 시각이 기간 안이면 받고 "늦게 도착" 표시
    items = c.put(f"/assess/courses/{cid}/items", headers=T1,
                  json={"items": [{"name": "필렛 평가", "kind": "practice", "weight": 20}]}).json()["items"]
    ev = c.post(f"/assess/items/{items[0]['id']}/evals", headers=T1, json={
        "work_type": "plate", "process": "SMAW", "position": "2F", "material": "CS",
        "starts_at": iso(minutes=-5), "ends_at": iso(hours=2), "max_tries": 2}).json()
    erow = next(x for x in db.TABLES["practice_evals"] if x["id"] == ev["id"])
    erow["starts_at"], erow["ends_at"] = iso(hours=-3), iso(hours=-1)   # 이미 끝난 평가로
    # 보관 표시 없이 오면 예전처럼 거절
    assert upload(S1, eval_id=ev["id"], taken=iso(hours=-2)).json()["detail"]["code"] == "eval_not_open"
    # 찍은 시각이 기간 밖이면 거절
    assert upload(S1, eval_id=ev["id"], queued=True, taken=iso(minutes=-30)).json()["detail"]["code"] == "eval_not_open"
    assert upload(S1, eval_id=ev["id"], queued=True, taken="").json()["detail"]["code"] == "eval_not_open"
    r = upload(S1, job="job-late0000-00000001", eval_id=ev["id"], queued=True, taken=iso(hours=-2))
    assert r.status_code == 200, r.text
    row = next(x for x in subs() if x["id"] == r.json()["id"])
    assert row["late_upload"] is True and row["eval_id"] == ev["id"]
    d = c.get(f"/assess/evals/{ev['id']}", headers=T1).json()
    sub = [s for s in d["students"] if s["name"] == "s1"][0]["subs"][0]
    assert sub["late"] is True, sub
    # 마감 뒤 7일이 넘으면 안 받음
    erow["starts_at"], erow["ends_at"] = iso(days=-9), iso(days=-8)
    assert upload(S1, eval_id=ev["id"], queued=True, taken=iso(days=-8, hours=-1)).json()["detail"]["code"] == "eval_not_open"

    print("weak_wifi_check OK")


if __name__ == "__main__":
    main()
