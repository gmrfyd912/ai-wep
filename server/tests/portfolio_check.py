"""수료 포트폴리오 시험 (새 기능 6번, 박사 승인 2026-12-06): 기록 모으기(할 수 있는 용접·대표 사진 자동 추천·합격한 선급 자격만·출석률),
권한(본인·그 반 교사·행정·관리자), 대표 사진 바꾸기, 교사 한마디(확정해야 PDF·영어로 옮기기), 한국어·영어 PDF·반 전체 ZIP,
QR 확인 페이지(끄기·계정 지우면 사라짐), 관리자 켜기/끄기. Supabase 는 메모리 가짜. 실행: python -m tests.portfolio_check"""
import io
import os
import zipfile

from fastapi.testclient import TestClient

import accounts
import app as server
import cert
import daily
import portfolio
import report
import rules
import store
from tests import fake_db as db


def png_jpeg():
    import cv2
    import numpy as np
    img = np.full((1200, 1600, 3), 180, np.uint8)
    cv2.line(img, (100, 600), (1500, 600), (40, 40, 200), 60)
    return cv2.imencode(".jpg", img)[1].tobytes()


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    portfolio._cache["value"] = None
    cert._cache["value"] = None
    rules.clear_cache()
    report.configured = lambda: True
    asked = []

    def fake_ask(model, system, text, max_tokens, timeout=180):
        asked.append(text)
        assert system.startswith("Translate")
        return {"en": "A diligent welder with steady progress."}
    daily._ask = fake_ask
    jpg = png_jpeg()
    store.download = lambda b, p: jpg
    c = TestClient(server.app)

    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course=cid, name=None):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": name or lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p"), "avatar_path": f"av/{lid}.jpg"})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2 = user("s1", "student", name="응우옌 반 안"), user("s2", "student", name="학생이")
    s9 = user("s9", "student", other)
    user("t1", "teacher", name="김교사")
    user("t2", "teacher", other)
    user("st", "staff", None)
    user("adm", "admin", None)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}  # noqa: E731
    S1, S2, S9, T1, T2, ST, A = (tok(x) for x in ("s1", "s2", "s9", "t1", "t2", "st", "adm"))

    def shot(uid, day, wmax, position="2G", process="FCAW", work_type="plate"):
        return db.insert_rows("submissions", {"user_id": uid, "device_id": "d", "status": "ok", "work_type": work_type, "process": process,
                                              "position": position, "material": "CS", "created_at": f"{day}T03:00:00+00:00",
                                              "photo_path": f"p/{uid}/{day}{position}.jpg", "thumb_path": f"t/{day}{position}.jpg",
                                              "straight_max_dev_mm": 0.5,
                                              "result": {"bead": {"width": {"min_mm": 8.0, "max_mm": wmax}, "straightness": {"max_dev_mm": 0.5}},
                                                         "defects": []}})[0]["id"]
    ids2g = [shot(s1, f"2026-10-{10 + i:02d}", 8.0 + (6 - i) * 0.5) for i in range(7)]    # 2G 7장, 갈수록 점수 오름
    ids3g = [shot(s1, f"2026-11-{10 + i:02d}", 9.0 - i * 0.3, "3G") for i in range(3)]
    pipe = shot(s1, "2026-11-20", 8.4, "5G", "GTAW", "pipe")
    db.insert_rows("submissions", {"user_id": s1, "device_id": "d", "status": "failed", "created_at": "2026-10-05T00:00:00Z"})
    other_shot = shot(s2, "2026-11-01", 8.2)

    # 선급 시험: 합격 1개, 불합격 1개 (불합격은 안 나옴)
    t_ok = db.insert_rows("cert_tests", {"test_no": "SB01", "code": "CS-FC-2G/3G", "product": "plate", "joint": "butt", "positions": ["2G", "3G"],
                                         "processes": ["FCAW"], "q_positions": "1G~3G, 1F~3F", "q_thickness": "3mm ≤ t", "active": True})[0]["id"]
    t_no = db.insert_rows("cert_tests", {"test_no": "SF03", "code": "CS-FC-4F", "product": "plate", "joint": "fillet", "positions": ["4F"],
                                         "processes": ["FCAW"], "active": True})[0]["id"]
    e1 = db.insert_rows("cert_exams", {"course_id": cid, "test_id": t_ok, "exam_at": "2026-12-03T00:00:00Z"})[0]["id"]
    e2 = db.insert_rows("cert_exams", {"course_id": cid, "test_id": t_no, "exam_at": "2026-12-04T00:00:00Z"})[0]["id"]
    db.insert_rows("cert_takers", {"exam_id": e1, "user_id": s1, "result": "pass", "positions": {}, "mock": {}})
    db.insert_rows("cert_takers", {"exam_id": e2, "user_id": s1, "result": "fail", "positions": {}, "mock": {}})
    # 출석: 받은 날 4일, 결석 1일 → 75%
    for i, stt in enumerate(["present", "late", None, "present"]):
        sid = db.insert_rows("attendance_sessions", {"course_id": cid, "day": f"2026-11-0{i + 1}", "started_at": f"2026-11-0{i + 1}T00:00:00Z",
                                                     "closes_at": f"2026-11-0{i + 1}T00:30:00Z", "ended_at": f"2026-11-0{i + 1}T00:30:00Z",
                                                     "late_min": 10, "finalized": True})[0]["id"]
        if stt:
            db.insert_rows("attendance_marks", {"session_id": sid, "user_id": s1, "status": stt})

    # ---- 자동 추천·기록 ----
    me = c.get("/portfolio/me", headers=S1).json()
    assert me["on"] and me["course_id"] == cid and [x["name"] for x in me["courses"]] == ["뉴딜4기"]
    d = me["data"]
    assert d["student"]["name"] == "응우옌 반 안" and d["student"]["avatar_url"]
    sk = d["skills"]
    assert [(x["position"], x["n"]) for x in sk] == [("2G", 7), ("3G", 3), ("5G", 1)], sk
    assert sk[0]["pass_rate"] is None            # 선급규정이 없으면 통과율 없음
    picks = [x["id"] for x in d["picks"]]
    assert len(picks) == 4 and picks[:3] == [ids2g[-1], ids3g[-1], pipe], picks   # 자세마다 최고 점수, 모자라면 점수 높은 순
    assert all(x["url"] for x in d["picks"]) and "photo" not in d["picks"][0]
    assert d["picked_by_hand"] is False and len(d["candidates"]) >= 3
    assert [q["test_no"] for q in d["quals"]] == ["SB01"] and d["quals"][0]["q_positions"] == "1G~3G, 1F~3F"
    assert d["attendance"]["rate"] == 75 and d["attendance"]["days"] == 4
    assert d["photos"]["n"] == 11 and d["photos"]["last_avg"] is not None
    assert d["note"]["status"] == "none" and d["verify"]["path"] is None     # 아직 안 만듦
    assert "rank" not in d and "weak" not in d                               # 순위·틀린 개념은 넣지 않음

    # ---- 권한 ----
    assert c.get(f"/portfolio/courses/{cid}/students/{s2}", headers=S1).status_code == 403   # 다른 교육생
    assert c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=S1).status_code == 200   # 본인
    assert c.get(f"/portfolio/courses/{cid}", headers=S1).status_code == 403
    assert c.get(f"/portfolio/courses/{cid}", headers=T2).status_code == 403
    assert c.get(f"/portfolio/courses/{cid}/students/{s9}", headers=T1).status_code == 404
    lst = c.get(f"/portfolio/courses/{cid}", headers=T1).json()
    assert lst["can_edit"] and [x["name"] for x in lst["students"]] == ["응우옌 반 안", "학생이"]
    assert c.get(f"/portfolio/courses/{cid}", headers=ST).json()["can_edit"] is False
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=ST, json={"note": "x"}).status_code == 403
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=S1, json={"note": "x"}).status_code == 403

    # ---- 대표 사진 바꾸기: 내 사진만, 4장까지 ----
    r = c.put(f"/portfolio/courses/{cid}/students/{s1}/picks", headers=S1,
              json={"picks": [ids2g[0], other_shot, ids2g[0], ids3g[1], ids2g[1], ids2g[2], ids2g[3]]}).json()
    assert r["picks"] == [ids2g[0], ids3g[1], ids2g[1], ids2g[2]], r
    d = c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=S1).json()["data"]
    assert [x["id"] for x in d["picks"]] == r["picks"] and d["picked_by_hand"]
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/picks", headers=T1, json={"picks": []}).status_code == 200   # 교사도, 비우면 자동
    assert c.get("/portfolio/me", headers=S1).json()["data"]["picked_by_hand"] is False
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/picks", headers=ST, json={"picks": []}).status_code == 403

    # ---- 교사 한마디: 초안은 평가표 '강점', 확정해야 PDF, 확정하면 영어로 ----
    db.upsert("final_reports", {"course_id": cid, "user_id": s1, "ai_text": "[한 줄 요약]\n좋아요\n[강점]\n• 꾸준히 연습했어요\n• 2G 점수가 많이 올랐어요\n[보완할 점]\n• 직진도",
                                "opinion": ""}, "course_id,user_id")
    v = c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=T1).json()
    assert v["can_edit_note"] and v["draft"] == "꾸준히 연습했어요\n2G 점수가 많이 올랐어요", v["draft"]
    assert c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=S1).json()["draft"] == ""
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=T1, json={"note": "", "confirm": True}).status_code == 400
    n = c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=T1, json={"note": "성실하고 꾸준히 실력이 오른 교육생입니다."}).json()
    assert n["status"] == "draft" and not asked
    n = c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=T1, json={"note": n["text"], "confirm": True}).json()
    assert n["status"] == "confirmed" and n["en"] == "A diligent welder with steady progress." and len(asked) == 1
    n = c.put(f"/portfolio/courses/{cid}/students/{s1}/note", headers=T1, json={"note": n["text"], "note_en": "Hard-working welder.", "confirm": True}).json()
    assert n["en"] == "Hard-working welder." and len(asked) == 1           # 교사가 고친 영어는 그대로

    # ---- PDF: 본인·한국어/영어, 처음 만들 때 확인 토큰 ----
    l = c.post(f"/portfolio/courses/{cid}/links", headers=S1, json={"lang": "ko"}).json()
    assert l["fmt"] == "pdf"
    r = c.get(l["path"])
    assert r.status_code == 200 and r.content[:4] == b"%PDF" and len(r.content) > 5000, r.text[:200]
    assert "attachment" in r.headers["content-disposition"]
    l_en = c.post(f"/portfolio/courses/{cid}/links", headers=S1, json={"lang": "en"}).json()
    r_en = c.get(l_en["path"])
    assert r_en.status_code == 200 and r_en.content[:4] == b"%PDF" and "%28EN%29" in r_en.headers["content-disposition"]
    if os.environ.get("PORTFOLIO_OUT"):                                  # 예시 PDF 를 눈으로 볼 때
        for name, data in (("ko", r.content), ("en", r_en.content)):
            with open(os.path.join(os.environ["PORTFOLIO_OUT"], f"portfolio-{name}.pdf"), "wb") as f:
                f.write(data)
    assert c.post(f"/portfolio/courses/{cid}/links", headers=S1, json={"uid": s2}).status_code == 403
    me = c.get("/portfolio/me", headers=S1).json()["data"]
    path = me["verify"]["path"]
    assert path and path.startswith("/portfolio/v/") and me["verify"]["issued_at"]
    tok1 = path.rsplit("/", 1)[1]
    c.post(f"/portfolio/courses/{cid}/links", headers=S1, json={"lang": "ko"})
    assert c.get("/portfolio/me", headers=S1).json()["data"]["verify"]["path"] == path         # 다시 만들어도 같은 주소

    # 원본 사진 대신 줄인 사진: PDF 가 원본 크기 ×4 보다 작음
    assert len(r.content) < len(jpg) * 8

    # ---- 반 전체 ZIP (교사·행정) ----
    z = c.post(f"/portfolio/courses/{cid}/links", headers=ST, json={"lang": "ko"}).json()
    assert z["fmt"] == "zip"
    zr = c.get(z["path"])
    names = zipfile.ZipFile(io.BytesIO(zr.content)).namelist()
    assert names == ["01 응우옌 반 안.pdf", "02 학생이.pdf"], names
    assert c.post(f"/portfolio/courses/{cid}/links", headers=T2, json={}).status_code == 403

    # ---- 확인 페이지 ----
    h = c.get(path)
    assert h.status_code == 200 and "진짜 포트폴리오" in h.text and "응우옌 반 안" in h.text and "SB01" in h.text and "SF03" not in h.text
    assert "p/" not in h.text                                            # 사진 주소 없음
    assert "확인할 수 없는" in c.get("/portfolio/v/nonexistent-token").text
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/verify", headers=T1, json={"off": True}).status_code == 403
    assert c.put(f"/portfolio/courses/{cid}/students/{s1}/verify", headers=S1, json={"off": True}).json() == {"off": True}
    assert "확인할 수 없는" in c.get(path).text
    assert c.get("/portfolio/me", headers=S1).json()["data"]["verify"]["path"] is None
    c.put(f"/portfolio/courses/{cid}/students/{s1}/verify", headers=S1, json={"off": False})
    assert "진짜 포트폴리오" in c.get(path).text

    # ---- 관리자 설정 ----
    assert c.get("/portfolio/settings", headers=T1).status_code == 403
    st = c.get("/portfolio/settings", headers=A).json()
    assert st == portfolio.DEFAULT
    st = c.put("/portfolio/settings", headers=A, json={**st, "org_name": "  HD현대 기술교육원 ", "verify_on": False}).json()
    assert st["org_name"] == "HD현대 기술교육원"
    assert "확인할 수 없는" in c.get(path).text                         # QR 확인 페이지 끔
    assert c.get("/portfolio/me", headers=S1).json()["data"]["verify"]["path"] is None
    c.put("/portfolio/settings", headers=A, json={**st, "verify_on": True, "self_make": False})
    assert c.get("/portfolio/me", headers=S1).json()["self_make"] is False
    assert c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=S1).status_code == 403
    assert c.get(f"/portfolio/courses/{cid}/students/{s1}", headers=T1).status_code == 200   # 교사는 그대로
    c.put("/portfolio/settings", headers=A, json={**st, "on": False})
    assert c.get("/portfolio/me", headers=S1).json() == {"on": False}
    assert c.get(f"/portfolio/courses/{cid}", headers=T1).json()["detail"]["code"] == "portfolio_off"
    c.put("/portfolio/settings", headers=A, json=portfolio.DEFAULT)

    # ---- 기록이 없는 교육생도 PDF 가 만들어짐 ----
    l2 = c.post(f"/portfolio/courses/{cid}/links", headers=S2, json={"lang": "en"}).json()
    assert c.get(l2["path"]).content[:4] == b"%PDF"
    d2 = c.get("/portfolio/me", headers=S2).json()["data"]
    assert d2["quals"] == [] and [x["id"] for x in d2["picks"]] == [other_shot]

    # ---- 계정이 지워지면 확인 페이지도 사라짐 ----
    db.TABLES["portfolios"] = [x for x in db.TABLES["portfolios"] if x["user_id"] != s1]     # on delete cascade
    assert "확인할 수 없는" in c.get(path).text
    print("portfolio_check OK", tok1[:4])


if __name__ == "__main__":
    main()
