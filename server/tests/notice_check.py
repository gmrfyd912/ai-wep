"""공지·일정 게시판 시험 (새 기능 8번, 박사 승인 2026-12-06): 기본 꺼짐·관리자 켜기, 누가 어디에 쓰나(교사는 맡은 반만),
받는 사람·알림·확인할 일, 8개 언어 번역 저장, 사진·PDF, 고정·끝나는 날·예약 올리기, 중요 공지 [확인했어요]·현황·다시 알림·다음 날 아침 자동 알림,
일정(반복·여러 날·자동 평가/선급 시험/공휴일), 일정 알림(하루 전·당일), 휴일에 안전 점검 알림 쉬기·출석 받기 한 번 더 묻기, 웰디 정보.
Supabase 는 메모리 가짜. 실행: python -m tests.notice_check"""
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import notice
import ratelimit
from tests import fake_db as db

KST = timezone(timedelta(hours=9))


def _jpg():
    import cv2
    import numpy as np
    return cv2.imencode(".jpg", np.full((60, 80, 3), 200, np.uint8))[1].tobytes()


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    ratelimit.reset_all()
    notice._cache["value"] = None
    notice._hol_cache.clear()
    sent, boxed = [], []
    notice.push.send = lambda ids, kind, name="", data=None: sent.append((kind, sorted(set(ids)), name))
    notice.inbox.add = lambda ids, kind, ref, name="", data=None, wait=False: boxed.append((kind, ref, sorted(ids)))
    notice.maybe_tick = lambda: None
    tr_calls = []

    def fake_tr(title, body):
        tr_calls.append(title)
        return {k: {"title": f"[{k}] {title}", "body": f"[{k}] {body}" if body else ""} for k in notice.LANGS[1:]}
    notice._translate = fake_tr

    notice.SYNC = True

    c = TestClient(server.app)
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, cid=None):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        if cid:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3 = user("s1", "student", c1), user("s2", "student", c1), user("s3", "student", c2)
    t1, t2 = user("t1", "teacher", c1), user("t2", "teacher", c2)
    adm, stf = user("adm", "admin"), user("st", "staff")

    def tok(lid):
        return {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, T1, T2, A, ST = (tok(x) for x in ("s1", "s2", "s3", "t1", "t2", "adm", "st"))

    # 1) 기본 꺼짐
    assert c.get("/notice/on", headers=S1).json()["on"] is False
    assert c.get("/notice/home", headers=S1).json() == {"on": False}
    assert c.get("/notices", headers=S1).json()["detail"]["code"] == "notice_off"
    assert c.put("/notice/settings", headers=T1, json={"on": True}).status_code == 403
    assert c.put("/notice/settings", headers=A, json={"on": True, "remind_eve": "6pm"}).status_code == 400
    v = c.put("/notice/settings", headers=A, json={"on": True}).json()
    assert v["on"] and v["teacher_write"] and v["remind_morning"] == "07:30"
    assert c.get("/notice/on", headers=T1).json() == {"on": True, "can_write": True}
    assert c.get("/notice/on", headers=S1).json()["can_write"] is False

    # 2) 누가 어디에 쓰나
    form = {"scope": "all", "title": "다음 주 월요일 휴강", "body": "설비 점검으로 쉽니다."}
    assert c.post("/notices", headers=S1, data=form).status_code == 403
    assert c.post("/notices", headers=T1, data=form).json()["detail"]["code"] == "own_course_only"
    assert c.post("/notices", headers=T1, data={**form, "scope": "courses", "course_ids": c2}).json()["detail"]["code"] == "own_course_only"
    assert c.post("/notices", headers=A, data={**form, "scope": "courses"}).json()["detail"]["code"] == "pick_course"
    assert c.post("/notices", headers=A, data={**form, "title": " "}).json()["detail"]["code"] == "title_required"

    # 3) 관리자 → 모두: 바로 올라감, 알림(자기 빼고)·확인할 일, 번역 저장
    sent.clear(); boxed.clear()
    n1 = c.post("/notices", headers=A, data=form).json()
    assert n1["published"] and n1["title"] == form["title"]
    everyone = sorted([s1, s2, s3, t1, t2, stf])
    assert sent[-1][0] == "notice" and sent[-1][1] == everyone, sent
    assert sent[-1][2]["vi"] == "[vi] 다음 주 월요일 휴강" and sent[-1][2]["ko"] == form["title"], sent[-1]
    assert boxed[-1] == ("notice", n1["id"], everyone)
    row = db.select("notices", {"id": f"eq.{n1['id']}"})[0]
    assert set(row["tr"]) == set(notice.LANGS[1:])

    # 4) 교사 → 맡은 반, 중요 + 사진 2장 + PDF, 고정
    sent.clear()
    jpg = _jpg()
    r = c.post("/notices", headers=T1, data={"scope": "courses", "course_ids": c1, "title": "보호구 점검 철저", "body": "안전화 8인치",
                                             "important": "1", "pinned": "1"},
               files=[("photos", ("a.jpg", jpg, "image/jpeg")), ("photos", ("b.jpg", jpg, "image/jpeg")),
                      ("file", ("안내.pdf", b"%PDF-1.4 test", "application/pdf"))])
    n2 = r.json()
    assert n2["important"] and n2["pinned"] and n2["photos"] == 2 and n2["has_file"], n2
    assert sent[-1][0] == "notice_important" and sent[-1][1] == sorted([s1, s2]), sent  # 자기(t1) 빼고 반 사람
    assert c.post("/notices", headers=A, data=form, files=[("file", ("x.pdf", b"not pdf", "application/pdf"))]).json()["detail"]["code"] == "pdf_only"
    six = [("photos", (f"{i}.jpg", jpg, "image/jpeg")) for i in range(6)]
    assert c.post("/notices", headers=A, data=form, files=six).json()["detail"]["code"] == "too_many_photos"

    # 5) 보이는 것: 다른 반 교육생은 반 공지 못 봄, 고정이 맨 위
    l1 = c.get("/notices", headers=S1).json()
    assert [x["id"] for x in l1["items"]][:2] == [n2["id"], n1["id"]] and not l1["can_write"]
    assert all(x["id"] != n2["id"] for x in c.get("/notices", headers=S3).json()["items"])
    assert c.get(f"/notices/{n2['id']}", headers=S3).status_code == 404
    lt = c.get("/notices", headers=T1).json()
    assert lt["can_write"] and [x["name"] for x in lt["courses"]] == ["뉴딜4기"]
    assert {x["name"] for x in c.get("/notices", headers=ST).json()["courses"]} == {"뉴딜4기", "페루반"}

    # 6) 열면 봄 표시, 사진·PDF 주소. 중요 공지는 [확인했어요] 해야 확인할 일이 없어짐
    d = c.get(f"/notices/{n2['id']}", headers=S1).json()
    assert len(d["photo_urls"]) == 2 and d["file"]["name"] == "안내.pdf" and d["file"]["url"].startswith("https://fake/")
    assert d["seen"] and not d["acked"] and not d["can_status"] and "status" not in d
    st = c.get(f"/notices/{n2['id']}", headers=T1).json()["status"]
    assert st == {"total": 2, "seen": 1, "acked": 0, "by": "ack", "left": ["s1", "s2"]}, st
    assert c.post(f"/notices/{n2['id']}/ack", headers=S1).json()["ok"]
    st = c.get(f"/notices/{n2['id']}", headers=T1).json()["status"]
    assert st["acked"] == 1 and st["left"] == ["s2"]
    assert c.get(f"/notices/{n2['id']}", headers=ST).json()["can_status"]
    assert c.post(f"/notices/{n2['id']}/remind", headers=S1).status_code == 403
    sent.clear()
    assert c.post(f"/notices/{n2['id']}/remind", headers=T1).json() == {"sent": 1}
    assert sent[-1][0] == "notice_remind" and sent[-1][1] == [s2]

    # 7) 홈 카드: 안 읽은 것·고정
    h = c.get("/notice/home", headers=S2).json()
    assert h["on"] and h["unread"] == 2 and h["notices"][0]["id"] == n2["id"], h
    h1 = c.get("/notice/home", headers=S1).json()
    assert h1["unread"] == 1   # n1 은 아직 안 봄, n2 는 확인함

    # 8) 고치기: 쓴 사람·관리자만, 글이 바뀌면 번역 다시. 사진 하나 빼기·PDF 빼기
    assert c.post(f"/notices/{n2['id']}", headers=T2, data={"scope": "courses", "course_ids": c1, "title": "x"}).status_code == 403
    keep = c.get(f"/notices/{n2['id']}", headers=T1).json()["photo_paths"][:1]
    tr_calls.clear()
    e = c.post(f"/notices/{n2['id']}", headers=T1, data={"scope": "courses", "course_ids": c1, "title": "보호구 점검 꼭",
                                                          "body": "안전화 8인치", "important": "1", "pinned": "1",
                                                          "keep_photos": ",".join(keep), "keep_file": "0"}).json()
    assert e["photos"] == 1 and not e["has_file"] and tr_calls == ["보호구 점검 꼭"], e
    assert db.select("notices", {"id": f"eq.{n2['id']}"})[0]["tr"]["en"]["title"] == "[en] 보호구 점검 꼭"

    # 9) 예약 올리기: 지금은 안 올라감(교육생 안 보임), 시각이 지나면 tick 이 올림
    sent.clear()
    later = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    n3 = c.post("/notices", headers=A, data={"scope": "students", "title": "수료식 안내", "publish_at": later}).json()
    assert not n3["published"] and not sent
    assert all(x["id"] != n3["id"] for x in c.get("/notices", headers=S1).json()["items"])
    assert any(x["id"] == n3["id"] for x in c.get("/notices", headers=A).json()["items"])
    assert notice.tick(datetime.now(timezone.utc) + timedelta(hours=3)) >= 1
    assert sent[0][0] == "notice" and sent[0][1] == sorted([s1, s2, s3])

    # 10) 끝나는 날 지나면 지난 공지로
    n4 = c.post("/notices", headers=A, data={"scope": "all", "title": "어제까지", "ends_on": (date.today() - timedelta(days=2)).isoformat()}).json()
    assert all(x["id"] != n4["id"] for x in c.get("/notices", headers=S1).json()["items"])
    assert any(x["id"] == n4["id"] for x in c.get("/notices?past=1", headers=S1).json()["items"])

    # 11) 중요 공지 다음 날(평일) 아침 08:00 안 읽은 사람 자동 알림 한 번
    sent.clear()
    db.patch("notices", {"id": f"eq.{n2['id']}"}, {"publish_at": "2026-12-07T01:00:00+00:00", "remind_sent": False})  # 월 10:00 KST
    tue = datetime(2026, 12, 8, 8, 5, tzinfo=KST)
    notice.tick(tue.astimezone(timezone.utc))
    assert ("notice_remind", [s2]) in [(k, ids) for k, ids, _ in sent], sent
    sent.clear()
    notice.tick(tue.astimezone(timezone.utc) + timedelta(minutes=10))
    assert not [x for x in sent if x[0] == "notice_remind"]

    # 12) 지우기
    assert c.delete(f"/notices/{n4['id']}", headers=T1).status_code == 403
    assert c.delete(f"/notices/{n4['id']}", headers=A).json()["ok"]

    # 13) 일정: 교사는 맡은 반 수업·기타만, 행사·휴일은 행정·관리자
    base = {"title": "배관 6G 실습", "day": "2026-12-08", "start_time": "09:00", "end_time": "12:00", "place": "4층"}
    assert c.post("/schedule", headers=T1, json={**base, "kind": "class"}).json()["detail"]["code"] == "own_course_only"
    assert c.post("/schedule", headers=T1, json={**base, "kind": "holiday", "course_ids": [c1]}).json()["detail"]["code"] == "staff_only_kind"
    assert c.post("/schedule", headers=T1, json={**base, "kind": "class", "course_ids": [c1], "start_time": "9시"}).status_code == 400
    ev1 = c.post("/schedule", headers=T1, json={**base, "kind": "class", "course_ids": [c1], "weekly": True, "until": "2026-12-31"}).json()["id"]
    assert db.select("schedule_events", {"id": f"eq.{ev1}"})[0]["tr"]["th"]["title"] == "[th] 배관 6G 실습"
    hol = c.post("/schedule", headers=ST, json={"kind": "holiday", "title": "교육원 휴강", "day": "2026-12-10", "end_day": "2026-12-11"}).json()["id"]
    c.post("/schedule", headers=A, json={"kind": "event", "title": "수료식", "day": "2026-12-18", "start_time": "14:00", "course_ids": [c2]})
    # 자동: 평가·선급 시험·공휴일(크리스마스)
    db.insert_rows("exams", {"course_id": c1, "title": "용접 이론 평가 1회", "exam_at": "2026-12-09T00:30:00+00:00", "room": "3강의실"})
    tid = db.insert_rows("cert_tests", {"test_no": "SB01"})[0]["id"]
    db.insert_rows("cert_exams", {"course_id": c1, "test_id": tid, "exam_at": "2026-12-16T00:00:00+00:00", "place": "시험장"})
    sch = c.get("/schedule?start=2026-12-07&end=2026-12-27", headers=S1).json()
    titles = [(x["day"], x["title"]) for x in sch["items"]]
    assert ("2026-12-08", "배관 6G 실습") in titles and ("2026-12-15", "배관 6G 실습") in titles and ("2026-12-22", "배관 6G 실습") in titles
    assert ("2026-12-10", "교육원 휴강") in titles and ("2026-12-11", "교육원 휴강") in titles
    assert ("2026-12-09", "용접 이론 평가 1회") in titles and ("2026-12-16", "SB01") in titles
    assert ("2026-12-25", "기독탄신일") in titles or any(x["day"] == "2026-12-25" and x["auto"] == "kr" for x in sch["items"]), titles
    assert ("2026-12-18", "수료식") not in titles      # 다른 반 행사
    assert next(x for x in sch["items"] if x["title"] == "용접 이론 평가 1회")["start_time"] == "09:30"
    s3sch = c.get("/schedule?start=2026-12-07&end=2026-12-27", headers=S3).json()
    assert ("2026-12-18", "수료식") in [(x["day"], x["title"]) for x in s3sch["items"]]
    assert all(x["title"] != "배관 6G 실습" for x in s3sch["items"])
    assert c.get("/schedule?start=2026-12-01&end=2027-03-01", headers=S1).status_code == 400
    assert c.get(f"/schedule/{ev1}", headers=T1).json()["weekly"] is True
    assert c.get(f"/schedule/{ev1}", headers=S1).status_code == 403
    assert c.put(f"/schedule/{ev1}", headers=T2, json={**base, "kind": "class", "course_ids": [c1]}).status_code == 403

    # 14) 휴일: 안전 점검 시설 알림을 쉬고, 출석 받기는 한 번 더 묻는다
    assert notice.is_holiday(date(2026, 12, 10), c1) == "교육원 휴강"
    assert notice.is_holiday(date(2026, 12, 25), c1)
    assert notice.is_holiday(date(2026, 12, 9), c1) is None
    import attendance
    attendance._cache["value"] = None
    real_today = attendance._today
    attendance._today = lambda now=None: date(2026, 12, 10)
    r = c.post(f"/attendance/courses/{c1}/start", headers=T1)
    assert r.status_code == 409 and r.json()["detail"] == {"code": "holiday", "name": "교육원 휴강"}, r.json()
    assert c.post(f"/attendance/courses/{c1}/start?force=1", headers=T1).status_code == 200
    attendance._today = real_today
    import safety
    safety._cache["value"] = None
    db.insert_rows("app_settings", {"key": "safety", "value": {"on": True}}, returning=False)
    db.insert_rows("safety_duty", {"course_id": c1, "anchor_week": "2026-12-07", "anchor_no": 1}, returning=False)
    for i, sid in enumerate((s1, s2), 1):
        db.insert_rows("safety_roster", {"course_id": c1, "no": i, "name": f"s{i}", "user_id": sid, "status": "active"}, returning=False)
    pushed = []
    safety.push.send = lambda ids, kind, name="", data=None: pushed.append(kind)
    safety.inbox.add = lambda *a, **k: None
    assert safety.check_alerts(datetime(2026, 12, 10, 8, 0, tzinfo=KST)) == 0 and not pushed   # 휴강 날
    assert safety.check_alerts(datetime(2026, 12, 9, 8, 0, tzinfo=KST)) == 1 and pushed == ["safety_open"]
    notice.push.send = lambda ids, kind, name="", data=None: sent.append((kind, sorted(set(ids)), name))   # 같은 push 모듈
    duty = c.get("/schedule?start=2026-12-07&end=2026-12-13", headers=S1).json()["duty"]
    assert duty and duty[0]["names"] == ["s1", "s2"], duty
    # 관리자가 '휴일에 쉬기'를 끄면 쉬지 않는다
    c.put("/notice/settings", headers=A, json={"on": True, "holiday_pause": False})
    assert notice.is_holiday(date(2026, 12, 10), c1) is None
    c.put("/notice/settings", headers=A, json={"on": True})

    # 15) 일정 알림: 당일 아침(07:30), 하루 전 저녁(18:00, 금요일엔 월요일 것까지), 한 번만
    sent.clear()
    notice.tick(datetime(2026, 12, 8, 7, 35, tzinfo=KST).astimezone(timezone.utc))
    am = [x for x in sent if x[0] == "schedule_am"]
    assert am and am[0][1] == sorted([s1, s2, t1]) and am[0][2]["ko"] == "09:00 · 배관 6G 실습 · 4층", am
    sent.clear()
    notice.tick(datetime(2026, 12, 8, 7, 45, tzinfo=KST).astimezone(timezone.utc))
    assert not [x for x in sent if x[0] == "schedule_am"]
    sent.clear()
    notice.tick(datetime(2026, 12, 9, 18, 5, tzinfo=KST).astimezone(timezone.utc))
    eve = [x for x in sent if x[0] == "schedule_eve"]
    assert len(eve) == 1 and eve[0][2]["ko"] == "교육원 휴강" and len(eve[0][1]) == 7, eve   # 모두에게, 여러 날은 첫날만
    c.post("/schedule", headers=ST, json={"kind": "event", "title": "안전 교육", "day": "2026-12-14", "start_time": "08:30"})
    sent.clear()
    notice.tick(datetime(2026, 12, 11, 18, 5, tzinfo=KST).astimezone(timezone.utc))   # 금요일 → 월요일 것까지
    eve = [x for x in sent if x[0] == "schedule_eve"]
    assert len(eve) == 1 and eve[0][2]["ko"] == "12/14 08:30 · 안전 교육", eve

    # 16) 웰디: 일정·공지 질문이면 진짜 정보를 붙인다
    ctx = notice.weldy_context({"id": s1, "role": "student"}, "내일 일정 뭐야?", "vi")
    assert "SCHEDULE" in ctx and "NOTICES" in ctx and "[vi]" in ctx, ctx
    assert notice.weldy_context({"id": s1, "role": "student"}, "용접봉 건조 온도는?", "ko") == ""

    # 17) 끄면 다 막힘
    c.put("/notice/settings", headers=A, json={"on": False})
    assert c.get("/schedule", headers=S1).status_code == 403
    assert notice.is_holiday(date(2026, 12, 10), c1) is None
    print("notice_check OK")


if __name__ == "__main__":
    main()
