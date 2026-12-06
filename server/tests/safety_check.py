"""안전 점검 체크 시험 (새 기능 7번, 박사 승인 2026-12-06): 기본 꺼짐·관리자 켜기, 반 명단(엑셀·CSV·직접)·당번 순번(2명씩 한 주,
끝 번호 다음 1번, 퇴교 빼고 이어짐), 당번 시설 사진, 보호구 점검(빠진 것 교사 알림), 실습 사진 막기(평가는 안 막음),
안전 OX·조선소 보상, 위험 신고, 교사 현황·대신 확인·독촉, 07:50·16:50·금요일 알림, 안전 점검표(엑셀·PDF).
Supabase 는 메모리 가짜. 실행: python -m tests.safety_check"""
import io
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import game
import ratelimit
import safety
from tests import fake_db as db

KST = timezone(timedelta(hours=9))
JPG = None


def _jpg():
    import cv2
    import numpy as np
    img = np.full((60, 80, 3), 200, np.uint8)
    return cv2.imencode(".jpg", img)[1].tobytes()


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    ratelimit.reset_all()
    safety._cache["value"] = None
    sent, boxed = [], []
    safety.push.send = lambda ids, kind, name="", data=None: sent.append((kind, sorted(set(ids)), name))
    safety.inbox.add = lambda ids, kind, ref, name="", data=None, wait=False: boxed.append((kind, ref, sorted(ids)))
    c = TestClient(server.app)
    jpg = _jpg()
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]

    def user(lid, role, name=None):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": name or lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        if role in ("student", "teacher"):
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": cid, "course_role": "homeroom"}, returning=False)
        return u["id"]

    sids = [user(f"s{i}", "student", f"교육생{i}") for i in range(1, 6)]
    t1 = user("t1", "teacher")
    user("adm", "admin")
    user("st", "staff")

    def tok(lid):
        return {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S = [tok(f"s{i}") for i in range(1, 6)]
    T1, A, ST = tok("t1"), tok("adm"), tok("st")

    # 1) 기본 꺼짐: 교육생 화면 없음, 명단도 막힘
    assert c.get("/safety/me", headers=S[0]).json() == {"on": False}
    assert c.get(f"/safety/courses/{cid}/roster", headers=T1).json()["detail"]["code"] == "safety_off"
    assert c.put("/safety/settings", headers=T1, json={"on": True}).status_code == 403
    v = c.put("/safety/settings", headers=A, json={"on": True, "open_by": "07:50", "close_by": "16:50"}).json()
    assert v["on"] and v["rooms"] == ["4층", "2층"] and not v["block_upload"]
    assert c.put("/safety/settings", headers=A, json={"on": True, "open_by": "7:5"}).status_code == 400

    # 2) 명단 파일 읽기: 엑셀 머리 칸(번호·이름), CSV(cp949)
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.append(["번호", "성명", "비고"])
    for i in range(1, 6):
        ws.append([i, f"교육생{i}", ""])
    buf = io.BytesIO()
    wb.save(buf)
    r = c.post(f"/safety/courses/{cid}/roster/read", headers=T1, files={"file": ("명단.xlsx", buf.getvalue())}).json()
    assert [x["no"] for x in r["rows"]] == [1, 2, 3, 4, 5] and r["rows"][0]["name"] == "교육생1", r
    csvb = "번호,이름\n1,김철수\n2,Nguyen Van A\n".encode("cp949", errors="ignore")
    r2 = c.post(f"/safety/courses/{cid}/roster/read", headers=T1, files={"file": ("a.csv", csvb)}).json()
    assert [x["name"] for x in r2["rows"]] == ["김철수", "Nguyen Van A"], r2
    assert c.post(f"/safety/courses/{cid}/roster/read", headers=S[0], files={"file": ("a.csv", csvb)}).status_code == 403

    # 3) 명단 저장 + 첫 당번 1번 → 1·2 → 3·4 → 5·1 → 2·3 (이름이 같은 계정과 자동으로 이어짐)
    g = c.put(f"/safety/courses/{cid}/roster", headers=T1, json={"rows": r["rows"], "first_no": 1}).json()
    assert all(x["user_id"] for x in g["rows"]), g["rows"]
    assert [w["nos"] for w in g["weeks"][:4]] == [[1, 2], [3, 4], [5, 1], [2, 3]], g["weeks"]
    assert c.get(f"/safety/courses/{cid}/roster", headers=ST).json()["can_edit"] is False

    # 4) 3번 퇴교 → 이번 주(1·2)는 그대로, 다음 주는 4·5
    rid3 = next(x["id"] for x in g["rows"] if x["no"] == 3)
    assert c.patch(f"/safety/roster/{rid3}", headers=T1, json={"status": "left"}).json()["ok"]
    g = c.get(f"/safety/courses/{cid}/roster", headers=T1).json()
    assert [w["nos"] for w in g["weeks"][:3]] == [[1, 2], [4, 5], [1, 2]], g["weeks"]
    # 이번 주 당번 바꾸기 (당번이 빠진 주)
    g = c.put(f"/safety/courses/{cid}/duty", headers=T1, json={"no": 4}).json()
    assert g["weeks"][0]["nos"] == [4, 5] and g["weeks"][1]["nos"] == [1, 2]
    g = c.put(f"/safety/courses/{cid}/duty", headers=T1, json={"no": 1}).json()
    assert c.put(f"/safety/courses/{cid}/duty", headers=T1, json={"no": 3}).status_code == 400   # 퇴교한 번호
    # 순번 계산: 지난주·몇 주 뒤도 이어짐
    rows = safety.roster(cid)
    mon = safety._monday(safety._today())
    assert [x["no"] for x in safety.duty_for(cid, mon - timedelta(days=7), rows)] == [4, 5]

    # 5) 교육생 화면: s1 은 이번 주 당번, s4 는 다음 주
    me1 = c.get("/safety/me", headers=S[0]).json()
    assert me1["duty"]["me"] and me1["duty"]["my_no"] == 1 and not me1["ppe"]["done"], me1
    assert me1["ppe"]["items"][0]["key"] == "clothes" and len(me1["ppe"]["items"]) == 11
    me4 = c.get("/safety/me", headers=S[3]).json()
    assert not me4["duty"]["me"] and me4["duty"]["next_me"]

    # 6) 당번 시설: 창문 사진 필수, 당번 아니면 못 함, 다 체크해야 함
    def fac(h, kind, items, photos=1, room="4층", argon=""):
        files = [("photos", (f"p{i}.jpg", jpg, "image/jpeg")) for i in range(photos)]
        import json
        return c.post("/safety/facility", headers=h, data={"course_id": cid, "room": room, "kind": kind, "items": json.dumps(items),
                                                           "argon": argon}, files=files or None)
    assert fac(S[0], "windows", ["windows_open"], 0).json()["detail"]["code"] == "safety_photo_needed"
    assert fac(S[3], "windows", ["windows_open"]).json()["detail"]["code"] == "safety_not_duty"
    assert fac(S[0], "windows", ["windows_open"], room="9층").json()["detail"]["code"] == "safety_bad_room"
    ok = fac(S[0], "windows", ["windows_open"], 4).json()
    assert ok["rooms"]["4층"]["windows"]["photos"] == 4, ok   # 여러 장
    assert len(c.get(f"/safety/facility/{ok['rooms']['4층']['windows']['id']}/photos", headers=T1).json()["urls"]) == 4
    assert ok["ok"] and ok["rooms"]["4층"]["windows"] and ok["rooms"]["4층"]["used"] and not ok["rooms"]["4층"]["closed"]
    assert fac(S[1], "open", ["air_open", "oxygen_open"], 0).json()["detail"]["code"] == "safety_items_left"
    ok = fac(S[1], "open", ["air_open", "oxygen_open", "ethylene_open", "argon_open", "power_on"], 0).json()
    assert ok["rooms"]["4층"]["argon"]
    # 알곤을 열었으면 닫을 때 알곤도
    assert fac(T1, "close", ["windows_close", "air_close", "oxygen_close", "ethylene_close", "power_off"]).json()["detail"]["code"] == "safety_items_left"

    # 7) 보호구 점검: 빠진 것 → 교사 확인할 일, 다 하면 done
    keys = [x["key"] for x in me1["ppe"]["items"]]
    r = c.post("/safety/ppe", headers=S[2], json={"ok": keys[:-1], "missing": ["gloves"], "room": "4층"}).json()
    assert not r["done"] and r["missing"] == ["gloves"] and ("safety_ppe_missing", sids[2], [t1]) in boxed, (r, boxed)
    game._buildings = lambda uid: [{"type": "hq", "level": 1}]
    r = c.post("/safety/ppe", headers=S[0], json={"ok": keys}).json()
    assert r["done"] and not r["missing"]
    assert c.post("/safety/ppe", headers=T1, json={"ok": keys}).status_code == 403

    # 8) 안전 OX: 점검 뒤에만, 한 번만, 맞히면 강판
    assert c.post("/safety/quiz", headers=S[1], json={"answer": True}).json()["detail"]["code"] == "safety_ppe_first"
    right = safety.QUIZ[safety.quiz_index()]
    q = c.post("/safety/quiz", headers=S[0], json={"answer": right}).json()
    assert q["right"] and q["reward"] and q["reward"]["steel"] == 50, q
    assert c.post("/safety/quiz", headers=S[0], json={"answer": not right}).json()["already"]

    # 9) 실습 사진 막기: 관리자가 켜면 점검 안 한 교육생만 막힘 (평가 사진은 부르지 않음)
    assert not safety.upload_blocked({"id": sids[1], "role": "student"})
    c.put("/safety/settings", headers=A, json={**v, "block_upload": True})
    assert safety.upload_blocked({"id": sids[1], "role": "student"})
    assert not safety.upload_blocked({"id": sids[0], "role": "student"})
    assert not safety.upload_blocked({"id": t1, "role": "teacher"})
    up = c.post("/analyze", headers=S[1], files={"photo": ("a.jpg", jpg, "image/jpeg")}, data={"process": "", "position": ""})
    assert up.status_code == 403 and up.json()["detail"]["code"] == "safety_first", up.text
    # 보관했다 올린 사진은 찍은 날 기준 (어제 찍은 사진: 어제 점검 기록 없음 → 막힘)
    yday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    assert safety.upload_blocked({"id": sids[0], "role": "student"}, yday)
    c.put("/safety/settings", headers=A, json={**v, "block_upload": False})

    # 10) 위험 신고 → 교사 확인할 일, 교사 고침 표시
    rp = c.post("/safety/reports", headers=S[3], data={"kind": "gas", "text": "가스 냄새가 나요", "room": "4층", "lang": "ko"},
                files={"photo": ("r.jpg", jpg, "image/jpeg")}).json()
    assert rp["ok"] and any(b[0] == "safety_report" for b in boxed)
    assert c.post("/safety/reports", headers=S[3], data={"kind": "bad"}).status_code == 400
    assert c.put(f"/safety/reports/{rp['id']}", headers=S[3], json={"status": "fixed"}).status_code == 403

    # 11) 교사 현황: 실습장·당번·명단, 대신 확인, 독촉
    td = c.get(f"/safety/courses/{cid}/today", headers=T1).json()
    assert td["duty"]["nos"] == [1, 2] and td["counts"] == {"done": 1, "missing": 1, "none": 3}, td["counts"]
    assert td["reports"] and td["reports"][0]["text_ko"] == "가스 냄새가 나요"
    assert c.put(f"/safety/courses/{cid}/ppe/{sids[4]}", headers=T1, json={"done": True}).json()["ok"]
    assert c.put(f"/safety/courses/{cid}/ppe/{sids[4]}", headers=ST, json={"done": True}).status_code == 403
    n = c.post(f"/safety/courses/{cid}/remind", headers=T1).json()["n"]
    assert n == 3 and sent[-1][0] == "safety_ppe"
    assert c.put(f"/safety/reports/{rp['id']}", headers=T1, json={"status": "fixed"}).json()["ok"]
    home = c.get(f"/boards/courses/{cid}/today", headers=T1).json()["safety"]
    assert home["on"] and home["done"] == 2 and home["total"] == 5 and home["windows"] and home["duty"] == ["교육생1", "교육생2"], home

    # 12) 알림: 오늘 기록을 지운 다음 날로 07:51 → 창문 알림(교사+당번), 한 번만
    db.TABLES["safety_facility"] = []
    sent.clear()
    boxed.clear()
    today = safety._today()
    wd = today + timedelta(days=(0 - today.weekday()) % 7 or 7)   # 다음 월요일
    at = lambda hm: datetime(wd.year, wd.month, wd.day, int(hm[:2]), int(hm[3:]), tzinfo=KST).astimezone(timezone.utc)
    assert safety.check_alerts(at("07:40")) == 0
    assert safety.check_alerts(at("07:51")) == 1
    pair = [x["user_id"] for x in safety.duty_for(cid, wd, safety.roster(cid))]
    assert sent[0][0] == "safety_open" and set(pair) <= set(sent[0][1]) and t1 in sent[0][1], (sent, pair)
    assert boxed[0][0] == "safety_open_miss"
    assert safety.check_alerts(at("08:10")) == 0          # 같은 날 두 번 안 감
    # 창문만 열고 안 닫음 → 16:51 닫기 알림
    db.insert_rows("safety_facility", {"course_id": cid, "day": wd.isoformat(), "room": "4층", "kind": "windows", "items": ["windows_open"],
                                       "argon": False, "photos": [], "by_user": sids[0], "at": at("07:30").isoformat()})
    assert safety.check_alerts(at("16:51")) == 1 and sent[-1][0] == "safety_close"
    # 금요일 16:50 → 인수인계 알림 (닫았으면 닫기 알림은 없음)
    fri = wd + timedelta(days=4)
    fat = lambda hm: datetime(fri.year, fri.month, fri.day, int(hm[:2]), int(hm[3:]), tzinfo=KST).astimezone(timezone.utc)
    for kind in ("windows", "close"):
        db.insert_rows("safety_facility", {"course_id": cid, "day": fri.isoformat(), "room": "4층", "kind": kind, "items": [],
                                           "argon": False, "photos": [], "by_user": sids[0],
                                           "at": fat("07:30" if kind == "windows" else "16:40").isoformat()})
    sent.clear()
    assert safety.check_alerts(fat("16:55")) == 1 and sent[0][0] == "safety_handover", sent
    # 토요일엔 알림 없음
    sat = fri + timedelta(days=1)
    assert safety.check_alerts(datetime(sat.year, sat.month, sat.day, 9, 0, tzinfo=KST)) == 0

    # 13) 인수인계 받았어요: 다음 주 당번만
    if today.weekday() >= 4:
        nxt_ids = [x["user_id"] for x in safety.duty_for(cid, safety._monday(today) + timedelta(days=7), safety.roster(cid))]
    else:
        nxt_ids = [x["user_id"] for x in safety.duty_for(cid, safety._monday(today), safety.roster(cid))]
    h = S[sids.index(nxt_ids[0])]
    assert c.post("/safety/handover", headers=h, json={"course_id": cid}).json()["ok"]

    # 14) 안전 점검표: 행정 보기, 엑셀·PDF
    month = today.strftime("%Y-%m")
    rep = c.get(f"/safety/courses/{cid}/report?month={month}", headers=ST).json()
    assert rep["people"] and rep["people"][0]["no"] == 1, rep["people"]
    links = c.post(f"/safety/courses/{cid}/report-links?month={month}", headers=ST).json()["links"]
    for ln in links:
        f = c.get(ln["path"])
        assert f.status_code == 200 and len(f.content) > 500, (ln, f.status_code, f.text[:200])

    # 15) 관리자 끄기 → 다시 아무것도 안 보임, 막기도 안 함
    c.put("/safety/settings", headers=A, json={**v, "on": False, "block_upload": True})
    assert c.get("/safety/me", headers=S[1]).json() == {"on": False}
    assert not safety.upload_blocked({"id": sids[1], "role": "student"})
    assert c.get(f"/boards/courses/{cid}/today", headers=T1).json()["safety"] == {"on": False}
    print("safety_check OK")


if __name__ == "__main__":
    main()
