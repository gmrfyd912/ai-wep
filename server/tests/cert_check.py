"""선급 시험 준비 시험 (새 기능 5번, 박사 승인 2026-12-06): 시험 종류 정리·저장, 시험 잡기·권한, 준비 상태(약한 자세 기준),
모의 기량평가(기준 시간은 표시만), 결과 넣기(하나라도 불합격이면 불합격)·자격 기록·확인할 일·조선소 보상, 엑셀·PDF, 끄기.
Supabase 는 메모리 가짜. 실행: python -m tests.cert_check"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import cert
import exam_paper
import game
import inbox
import rules
from tests import fake_db as db


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    cert._cache["value"] = None
    rules.clear_cache()
    added = []
    inbox.add = lambda ids, kind, ref, name="", data=None, wait=False: added.append((kind, sorted(ids), ref, name, data))
    c = TestClient(server.app)

    # ---- 순수 함수 ----
    assert cert.processes_of("GTFC") == ["GTAW", "FCAW"]
    assert cert.processes_of("FCAW") == ["FCAW"] and cert.processes_of("SMAW") == ["SMAW"] and cert.processes_of("SAW") == []
    assert cert.positions_of("2G+3G") == ["2G", "3G"]
    assert cert.positions_of("3F-DOWN") == ["3F"]
    assert cert.positions_of("6GR", "pipe") == ["6GR"] and cert.positions_of("1GR", "pipe") == ["1G"]
    t = cert.clean_test({"test_no": "sb01", "code": "CS-FC-2G/3G", "product": "plate", "joint": "butt", "material": "CS",
                         "process": "FCAW", "position": "2G+3G", "q_positions": "1G,2G,3G,1F,2F,3F", "q_thickness": "3mm ≤ t"})
    assert t["test_no"] == "SB01" and t["processes"] == ["FCAW"] and t["positions"] == ["2G", "3G"] and not t["auto"]
    assert cert.clean_test({"test_no": "AF11", "process": "FCAW", "position": "1F"})["joint"] == "fillet"
    assert cert.clean_test({"test_no": ""}) is None
    assert cert.next_test_of({"joint": "butt"}) == "ut" and cert.next_test_of({"joint": "fillet", "product": "plate"}) == "bend"

    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course=cid):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2, s3 = user("s1", "student"), user("s2", "student"), user("s3", "student")
    s9 = user("s9", "student", other)
    t1 = user("t1", "teacher")
    user("t2", "teacher", other)
    user("adm", "admin", None)
    user("st", "staff", None)

    def tok(lid):
        return {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, T1, T2, A, ST = tok("s1"), tok("s2"), tok("t1"), tok("t2"), tok("adm"), tok("st")

    # 1) 시험 종류: 관리자만 넣고, 교사·행정은 켠 것만 본다
    assert c.post("/cert/tests", headers=T1, json={"test_no": "SB01"}).status_code == 403
    sb01 = c.post("/cert/tests", headers=A, json={"test_no": "SB01", "code": "CS-FC-2G/3G", "material": "CS", "process": "FCAW",
                                                  "position": "2G+3G", "q_positions": "1G,2G,3G,1F,2F,3F"}).json()
    assert sb01["positions"] == ["2G", "3G"] and sb01["processes"] == ["FCAW"]
    r = c.post("/cert/tests/bulk", headers=A, json={"rows": [
        {"test_no": "SF03", "code": "CS-FC-4F", "process": "FCAW", "position": "4F", "material": "CS"},
        {"test_no": "SB01", "code": "CS-FC-2G/3G", "process": "FCAW", "position": "2G+3G"},
        {"test_no": "", "code": "x"}]}).json()
    assert r["saved"] == 2 and r["new"] == 1
    sf03 = next(x for x in c.get("/cert/tests", headers=A).json()["items"] if x["test_no"] == "SF03")
    assert sf03["joint"] == "fillet" and sf03["positions"] == ["4F"]
    c.post("/cert/tests", headers=A, json={**sf03, "active": False})
    assert [x["test_no"] for x in c.get("/cert/tests", headers=T1).json()["items"]] == ["SB01"]
    assert len(c.get("/cert/tests?all=true", headers=A).json()["items"]) == 2
    assert c.get("/cert/tests", headers=S1).status_code == 403

    # 2) 시험 잡기: 그 반 교사만, 응시자는 그 반 교육생만
    when = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    body = {"test_id": sb01["id"], "exam_at": when, "place": "2실습장", "takers": [s1, s2, s9]}
    assert c.post(f"/cert/courses/{cid}/exams", headers=T2, json=body).status_code == 403
    eid = c.post(f"/cert/courses/{cid}/exams", headers=T1, json=body).json()["id"]
    ex = c.get(f"/cert/exams/{eid}", headers=T1).json()
    assert ex["takers"] == 2 and {s["id"] for s in ex["students"]} == {s1, s2}   # 다른 반 s9 는 빠짐
    assert ex["std_minutes"] == 90 and ex["test"]["next_test"] == "ut" and ex["days_left"] == 2
    assert ex["rules_on"] is False and ex["students"][0]["readiness"]["level"] == "no_rules"
    assert c.get(f"/cert/exams/{eid}", headers=ST).status_code == 200            # 행정은 보기만
    assert c.post(f"/cert/exams/{eid}/mock", headers=ST, json={"action": "start"}).status_code == 403

    # 3) 준비 상태: 선급규정 세트 적용 → 2G 는 잘하고 3G 는 언더컷이 자주 → 전체는 약한 3G 기준
    items = rules.empty_items()
    items["crack"].update(check=True, allowed=False)
    items["overlap"].update(check=True, allowed=False)
    items["undercut"].update(check=True, allowed=True, max_depth_mm=0.5)
    db.insert_rows("rule_sets", {"name": "HD", "items": items, "manual": [], "files": [], "active": True})
    rules.clear_cache()
    base = datetime.now(timezone.utc) - timedelta(days=3)

    def sub(uid, pos, defects=(), process="FCAW", ago=0, material="CS"):
        res = {"bead": {"width": {"mean_mm": 18, "min_mm": 17, "max_mm": 19}, "straightness": {"max_dev_mm": 0.5}, "length_mm": 150},
               "defects": [{"type": d, "length_mm": 3, "pos_along_bead_mm": 50} for d in defects]}
        return db.insert_rows("submissions", {"user_id": uid, "status": "ok", "position": pos, "work_type": "plate",
                                              "process": process, "material": material, "result": res, "device_id": "x",
                                              "created_at": (base + timedelta(minutes=ago)).isoformat()})[0]["id"]
    for i in range(10):
        sub(s1, "2G", ("crack",) if i == 0 else (), ago=i)               # 2G 9/10 통과
        sub(s1, "3G", ("overlap",) if i < 4 else (), ago=i)              # 3G 6/10 통과 → 조금 더
    sub(s1, "3G", ("crack",), process="SMAW", ago=30)                      # 다른 공정은 안 셈
    sub(s2, "2G", ago=1)                                                   # s2 는 사진 부족
    ex = c.get(f"/cert/exams/{eid}", headers=T1).json()
    r1 = next(s for s in ex["students"] if s["id"] == s1)["readiness"]
    p2, p3 = r1["positions"]
    assert (p2["position"], p2["n"], p2["pass"], p2["level"]) == ("2G", 10, 9, "ready"), p2
    assert (p3["n"], p3["pass"], p3["level"]) == (10, 6, "soon") and p3["defects"][0] == ["overlap", 4], p3
    assert r1["level"] == "soon"
    r2 = next(s for s in ex["students"] if s["id"] == s2)["readiness"]
    assert r2["level"] == "few" and ex["levels"]["few"] == 1 and ex["levels"]["soon"] == 1

    # 교육생 화면: D-2, 시험 조건, 준비 상태
    me = c.get("/cert/me", headers=S1).json()
    assert me["on"] and len(me["exams"]) == 1 and me["exams"][0]["days_left"] == 2
    assert me["exams"][0]["test"]["code"] == "CS-FC-2G/3G" and me["exams"][0]["readiness"]["level"] == "soon"
    assert c.get("/cert/me", headers=T1).json()["exams"] == []

    # 4) 교사 반 보드 카드: '도움 필요'가 시험 3일 안이면 확인할 일 (s2 를 도움 필요로)
    for i in range(4):
        sub(s2, "2G", ("crack",), ago=10 + i)
        sub(s2, "3G", ("crack",), ago=10 + i)
    sm = c.get(f"/cert/courses/{cid}/summary", headers=T1).json()
    assert sm["next"]["id"] == eid and sm["next"]["levels"]["help"] == 1
    assert any(a[0] == "cert_help" and a[1] == [t1] and a[2] == f"{eid}:{s2}" for a in added)

    # 5) 모의 기량평가: 시작 뒤 올린 사진, 기준 시간은 표시만
    assert c.post(f"/cert/exams/{eid}/mock", headers=T1, json={"action": "stop"}).status_code == 409
    c.post(f"/cert/exams/{eid}/mock", headers=T1, json={"action": "start"})
    e = db.TABLES["cert_exams"][0]
    e["mock_started_at"] = (datetime.now(timezone.utc) - timedelta(minutes=120)).isoformat()
    base = datetime.now(timezone.utc) - timedelta(minutes=120)
    sub(s1, "2G", ago=60)
    sub(s1, "3G", ("undercut",), ago=110)                                   # 기준 90분보다 20분 늦음 → 표시만
    mock = next(s for s in c.get(f"/cert/exams/{eid}", headers=T1).json()["students"] if s["id"] == s1)["mock"]
    assert [m["verdict"] for m in mock] == ["pass", "review"] and mock[1]["minutes"] == 110 and mock[1]["over"] == 20
    c.put(f"/cert/exams/{eid}/takers/{s1}/mock", headers=T1, json={"position": "3G", "teacher": "pass"})
    mock = next(s for s in c.get(f"/cert/exams/{eid}", headers=T1).json()["students"] if s["id"] == s1)["mock"]
    assert mock[1]["teacher"] == "pass"

    # 6) 실제 결과: 한 자세라도 불합격이면 불합격, 합격이면 자격 기록·보상·확인할 일
    game._buildings = lambda uid: [{"kind": "hq"}]
    got = []
    game.ledger = lambda uid: []
    game._add = lambda uid, rows, *a, **k: got.append((uid, [dict(r) for r in rows]))
    r = c.put(f"/cert/exams/{eid}/takers/{s2}/result", headers=T1, json={"positions": {
        "2G": {"result": "pass"}, "3G": {"result": "fail", "stage": "ut", "defects": ["slag", "porosity", "bogus"]}}}).json()
    assert r["result"] == "fail"
    tk = next(x for x in db.TABLES["cert_takers"] if x["user_id"] == s2)
    assert tk["positions"]["3G"] == {"result": "fail", "stage": "ut", "defects": ["slag", "porosity"]}
    assert any(a[0] == "cert_result" and a[1] == [s2] and a[4] == {"result": "fail"} for a in added)
    assert c.put(f"/cert/exams/{eid}/takers/{s2}/result", headers=T2, json={}).status_code == 403
    assert c.post(f"/cert/exams/{eid}/pass-rest", headers=T1).json()["n"] == 1       # s1 만 남아 있었음
    assert got and got[0][0] == s1 and got[0][1][0]["key"] == f"cert:{eid}" and got[0][1][0]["steel"] == 1000
    me = c.get("/cert/me", headers=S1).json()
    assert me["exams"][0]["result"] == "pass" and me["quals"][0]["test"]["q_positions"] == "1G,2G,3G,1F,2F,3F"
    assert c.delete(f"/cert/exams/{eid}", headers=T1).json()["detail"]["code"] == "cert_has_results"

    # 7) 재시험: 같은 시험 종류로 다시 잡고 처음 시험을 가리킴
    rid = c.post(f"/cert/courses/{cid}/exams", headers=T1, json={**body, "takers": [s2], "retry_of": eid}).json()["id"]
    assert next(x for x in db.TABLES["cert_exams"] if x["id"] == rid)["retry_of"] == eid
    lst = c.get(f"/cert/courses/{cid}", headers=ST).json()
    assert lst["exams"][0]["id"] == rid and not lst["can_edit"]       # 다가오는(결과 전) 것이 먼저
    assert c.delete(f"/cert/tests/{sb01['id']}", headers=A).json() == {"ok": True, "deleted": False, "active": False}

    # 8) 엑셀·PDF
    d = cert.report(cid)
    assert d["summary"][0][6] == 1 and d["summary"][0][7] == 1     # 합격 1, 불합격 1
    assert any("UT" in row[4] and "슬래그" in row[4] for row in d["rows"])
    assert cert.report_xlsx(d)[:2] == b"PK" and cert.report_pdf(d)[:4] == b"%PDF"
    links = c.post(f"/cert/courses/{cid}/report-links", headers=ST).json()["links"]
    f = c.get(links[0]["path"])
    assert f.status_code == 200 and f.content[:2] == b"PK"

    # 9) 관리자가 끄면 교육생 화면은 on=false, 교사 화면은 403
    c.put("/cert/settings", headers=A, json={"on": False})
    assert c.get("/cert/me", headers=S1).json() == {"on": False}
    assert c.get(f"/cert/courses/{cid}", headers=T1).status_code == 403
    assert exam_paper is not None
    print("cert_check OK")


if __name__ == "__main__":
    main()
