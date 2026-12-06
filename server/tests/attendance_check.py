"""출석 체크 시험 (새 기능 4번, 박사 승인 2026-12-06): 출석 받기·번호·지각·마감 결석·한 휴대폰 한 사람·교사 고치기·
2일 연속 결석 알림·출석부(엑셀·PDF)·조선소 보상·관리자 끄기. Supabase 는 메모리 가짜. 실행: python -m tests.attendance_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import attendance
import game
import ratelimit
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    ratelimit.reset_all()
    attendance._cache["value"] = None
    sent = []
    attendance.push.send = lambda ids, kind, *a, **k: sent.append((kind, sorted(ids)))
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course=cid):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3 = user("s1", "student"), user("s2", "student"), user("s3", "student")
    user("t1", "teacher")
    user("t2", "teacher", other)
    db.insert_rows("users", {"login_id": "adm", "login_key": "adm", "name": "adm", "role": "admin",
                             "password_hash": accounts.hash_password("p")})
    db.insert_rows("users", {"login_id": "st", "login_key": "st", "name": "st", "role": "staff",
                             "password_hash": accounts.hash_password("p")})

    def tok(lid, dev=None):
        body = {"login_id": lid, "password": "p", **({"device_id": dev} if dev else {})}
        return {"Authorization": "Bearer " + c.post("/auth/login", json=body).json()["token"]}
    S1, S2, S3 = tok("s1", "dev-aaaa1111"), tok("s2", "dev-bbbb2222"), tok("s3", "dev-aaaa1111")
    T1, T2, A, ST = tok("t1"), tok("t2"), tok("adm"), tok("st")

    # 1) 다른 반 교사·교육생은 출석을 못 연다
    assert c.post(f"/attendance/courses/{cid}/start", headers=T2).status_code == 403
    assert c.post(f"/attendance/courses/{cid}/start", headers=S1).status_code == 403
    # 열린 출석이 없으면 출석 못 함
    assert c.post("/attendance/check", headers=S1, json={"code": "0000"}).json()["detail"]["code"] == "attend_none"

    # 2) 출석 받기: 번호 4자리, 반 교육생에게 알림, 두 번 눌러도 같은 출석
    r = c.post(f"/attendance/courses/{cid}/start", headers=T1).json()
    assert len(r["code"]) == 4 and r["open"] and 0 < r["left"] <= 30
    assert sent and sent[0][0] == "attend" and sent[0][1] == sorted([s1, s2, s3])
    sid = r["id"]
    assert c.post(f"/attendance/courses/{cid}/start", headers=T1).json()["id"] == sid
    me = c.get("/attendance/me", headers=S1).json()
    assert me["on"] and me["open"]["session_id"] == sid and me["open"]["mine"] is None

    # 3) 틀린 번호 → 틀림, 5번 틀리면 잠깐 쉼
    wrong = "0000" if r["code"] != "0000" else "1111"
    assert c.post("/attendance/check", headers=S2, json={"code": wrong}).json()["detail"]["code"] == "attend_wrong"

    # 4) 맞는 번호 → 출석 (조선소를 시작했으면 강판), 다시 하면 이미 함
    game._buildings = lambda uid: [{"type": "hq", "level": 1}]
    code = c.get(f"/attendance/sessions/{sid}", headers=T1).json()["code"]
    ok = c.post("/attendance/check", headers=S1, json={"code": code}).json()
    assert ok["status"] == "present" and not ok["already"], ok
    assert ok["reward"] and ok["reward"]["steel"] == 100, ok
    again = c.post("/attendance/check", headers=S1, json={"code": code}).json()
    assert again["already"] and again["reward"] is None

    # 5) 같은 휴대폰(s3 는 s1 과 같은 기기)으로 다른 사람 출석은 막음
    r3 = c.post("/attendance/check", headers=S3, json={"code": code})
    assert r3.json()["detail"]["code"] == "attend_device_used", r3.text

    # 6) 지각: 시작이 11분 전이면 지각, 보상은 반
    for row in db.TABLES["attendance_sessions"]:
        if row["id"] == sid:
            row["started_at"] = (datetime.now(timezone.utc) - timedelta(minutes=11)).isoformat()
    code = c.get(f"/attendance/sessions/{sid}", headers=T1).json()["code"]
    late = c.post("/attendance/check", headers=S2, json={"code": code, "method": "voice"}).json()
    assert late["status"] == "late" and late["reward"]["steel"] == 50, late

    # 7) 교사 마감 → 안 한 s3 결석, 명단 수
    v = c.post(f"/attendance/sessions/{sid}/close", headers=T1).json()
    assert not v["open"]
    view = c.get(f"/attendance/sessions/{sid}", headers=T1).json()
    assert view["counts"]["present"] == 1 and view["counts"]["late"] == 1 and view["counts"]["absent"] == 1, view["counts"]
    # 마감 뒤엔 출석 못 함
    assert c.post("/attendance/check", headers=S3, json={"code": code}).json()["detail"]["code"] == "attend_none"

    # 8) 교사 고치기: 행정은 못 고침, 교사는 공결+사유
    assert c.put(f"/attendance/sessions/{sid}/marks/{s3}", headers=ST, json={"status": "excused"}).status_code == 403
    assert c.put(f"/attendance/sessions/{sid}/marks/{s3}", headers=T1, json={"status": "bad"}).status_code == 400
    assert c.put(f"/attendance/sessions/{sid}/marks/{s3}", headers=T1, json={"status": "excused", "note": "병원"}).json()["ok"]
    view = c.get(f"/attendance/sessions/{sid}", headers=T1).json()
    row3 = next(x for x in view["students"] if x["id"] == s3)
    assert row3["status"] == "excused" and row3["note"] == "병원" and row3["edited"]

    # 9) 2일 연속 결석 → 교사 확인할 일 (어제 출석을 만들어 둠, s2 는 어제·오늘? 오늘 지각이라 아님)
    yday = (attendance._today() - timedelta(days=1)).isoformat()
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    y = db.insert_rows("attendance_sessions", {"course_id": cid, "day": yday, "started_at": past, "late_min": 10, "close_min": 30,
                                               "closes_at": past, "ended_at": None, "finalized": False, "secret": "x"})[0]
    db.insert_rows("attendance_marks", {"session_id": y["id"], "user_id": s1, "status": "present"}, returning=False)
    today2 = db.insert_rows("attendance_sessions", {"course_id": cid, "day": attendance._today().isoformat(),
                                                    "started_at": datetime.now(timezone.utc).isoformat(), "late_min": 10, "close_min": 30,
                                                    "closes_at": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                                                    "ended_at": None, "finalized": False, "secret": "y"})[0]
    db.insert_rows("attendance_marks", {"session_id": today2["id"], "user_id": s1, "status": "present"}, returning=False)
    db.insert_rows("attendance_marks", {"session_id": today2["id"], "user_id": s3, "status": "late"}, returning=False)
    # 어제 만든 출석은 먼저 정리 (s2·s3 결석), 오늘 두 번째 출석에선 s2 만 결석
    attendance.finalize(y)
    import inbox
    inbox.add = lambda ids, kind, ref, name="", data=None, wait=False: sent.append((kind, ref))
    attendance.sweep(cid)
    # s2: 어제 결석 + 오늘(첫 출석 지각, 두 번째 결석) → 그날 한 번 왔으니 연속 결석 아님
    assert ("absent_streak", s2) not in sent, sent
    # 오늘 첫 출석도 결석으로 바꾸면 → 어제·오늘 모두 결석 → 알림
    for m in db.TABLES["attendance_marks"]:
        if m["session_id"] == sid and m["user_id"] == s2:
            m["status"] = "absent"
    attendance._check_streaks(cid, [{"id": s2, "name": "s2"}])
    assert ("absent_streak", s2) in sent, sent
    for m in db.TABLES["attendance_marks"]:
        if m["session_id"] == sid and m["user_id"] == s2:
            m["status"] = "late"

    # 10) 교사 홈 요약·도움이 필요한 교육생
    td = c.get(f"/boards/courses/{cid}/today", headers=T1).json()
    assert td["attendance"]["on"] and td["attendance"]["sessions"] == 2, td["attendance"]

    # 11) 출석부: 교사·행정 보기, 다른 반 교사 못 봄, 엑셀·PDF 받기
    month = attendance._today().strftime("%Y-%m")
    rep = c.get(f"/attendance/courses/{cid}/report?month={month}", headers=ST).json()
    names = [r_["name"] for r_ in rep["rows"]]
    assert names == ["s1", "s2", "s3"] and rep["days"], rep
    s1row = rep["rows"][0]
    assert s1row["rate"] == 100, s1row
    assert c.get(f"/attendance/courses/{cid}/report", headers=T2).status_code == 403
    links = c.post(f"/attendance/courses/{cid}/report-links?month={month}", headers=ST).json()["links"]
    for ln in links:
        f = c.get(ln["path"])
        assert f.status_code == 200 and len(f.content) > 500, (ln, f.status_code, f.text[:200])

    # 12) 교육생 내 기록
    mine = c.get(f"/attendance/me?month={month}", headers=S2).json()
    assert mine["counts"]["late"] == 1 and mine["counts"]["absent"] >= 1, mine

    # 13) 관리자 끄기 → 교육생 카드 없음, 출석 받기 막힘, 교사 홈은 그대로
    assert c.put("/attendance/settings", headers=T1, json={"on": False}).status_code == 403
    st = c.put("/attendance/settings", headers=A, json={"on": False, "late_min": 10, "close_min": 5}).json()
    assert st["on"] is False and st["close_min"] == 11
    assert c.get("/attendance/me", headers=S1).json() == {"on": False}
    assert c.post(f"/attendance/courses/{cid}/start", headers=T1).json()["detail"]["code"] == "attend_off"
    assert c.get(f"/boards/courses/{cid}/today", headers=T1).json()["attendance"] == {"on": False}
    print("attendance_check OK")


if __name__ == "__main__":
    main()
