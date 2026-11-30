"""평가 E6 시험: 과정 종합 결과 평가표 — 누적 기록, AI 최종 의견(관리자 켜기/끄기), 교사 고치기·확정, PDF·반 전체 ZIP, 권한.
실행: python -m tests.final_report_check"""
import io
import json
import zipfile

from fastapi.testclient import TestClient

import accounts
import admin_settings
import app as server
import daily
import final_report
import report
import scoring
import store
from tests import fake_db as db

CALLS = []


def fake_ask(model, system, text, max_tokens, timeout=180):
    assert system.startswith("You write the final evaluation comment"), system[:40]
    facts = json.loads(text.split("\n", 1)[1])
    CALLS.append(facts)
    assert "s1" not in text and "학생일" not in text            # 이름·아이디는 AI 에 보내지 않음
    return {"summary": "꾸준히 성장한 교육생입니다.", "strengths": [f"사진 분석 {facts['photo_analysis']['count']}회", "• 출석 성실"],
            "improve": ["직진도"], "career": "배관 용접"}


def shot(uid, day, width_max, defects=(), **kw):
    return db.insert_rows("submissions", {"user_id": uid, "device_id": "d", "status": "ok", "hidden": False, "work_type": "plate",
                                          "process": "SMAW", "position": "1G", "material": "CS", "created_at": f"{day}T03:00:00+00:00",
                                          "photo_path": f"p/{day}.jpg", "thumb_path": f"t/{day}.jpg", "straight_max_dev_mm": 0.5,
                                          "result": {"bead": {"width": {"min_mm": 8.0, "max_mm": width_max}, "straightness": {"max_dev_mm": 0.5}},
                                                     "defects": [{"type": t} for t in defects]}, **kw})[0]


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    report.configured = lambda: True
    daily._ask = fake_ask
    final_report._start_bulk = final_report.run_bulk
    store.download = lambda b, p: (_ for _ in ()).throw(RuntimeError("no storage in test"))
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course=cid, name=None):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": name or lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        if course:
            db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1 = user("s1", "student", name="학생일")
    s2 = user("s2", "student", name="학생이")
    user("t1", "teacher", name="김교사")
    user("t2", "teacher", other)
    user("staff1", "staff", None)
    user("admin1", "admin", None)
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, T1, T2, ST, A1 = (tok(x) for x in ("s1", "t1", "t2", "staff1", "admin1"))

    theory = db.insert_rows("assessment_items", {"course_id": cid, "name": "용접이론", "kind": "theory", "weight": 40, "sort": 0})[0]["id"]
    prac = db.insert_rows("assessment_items", {"course_id": cid, "name": "맞대기", "kind": "practice", "weight": 60, "sort": 1})[0]["id"]
    db.upsert("assessment_scores", {"item_id": theory, "user_id": s1, "score": 90, "source": "exam"}, "item_id,user_id")
    db.upsert("assessment_scores", {"item_id": prac, "user_id": s1, "score": 80, "source": "practice"}, "item_id,user_id")
    db.upsert("assessment_scores", {"item_id": theory, "user_id": s2, "score": 50, "source": "exam"}, "item_id,user_id")
    eid = db.insert_rows("exams", {"course_id": cid, "item_id": theory, "title": "용접이론 시험", "status": "locked", "pass_score": 60,
                                   "exam_at": "2026-12-15T00:00:00Z", "units": [], "counts": {}, "points": {}})[0]["id"]
    db.insert_rows("exam_results", {"exam_id": eid, "user_id": s1, "score": 90, "absent": False, "mode": "app", "form": "A"})
    db.insert_rows("exam_results", {"exam_id": eid, "user_id": s2, "score": None, "absent": True, "mode": "paper", "form": "A"})
    ev = db.insert_rows("practice_evals", {"item_id": prac, "course_id": cid, "work_type": "plate", "starts_at": "2026-12-01T00:00:00Z",
                                           "ends_at": "2026-12-02T00:00:00Z"})[0]["id"]
    # 사진 분석 7장: 처음엔 폭이 들쭉날쭉, 나중엔 고름 → 점수가 오름
    days = ["2026-10-01", "2026-10-02", "2026-10-09", "2026-10-20", "2026-11-03", "2026-11-17", "2026-12-01"]
    for i, d in enumerate(days):
        extra = {"eval_id": ev, "eval_status": "confirmed", "eval_score": 80, "specimen_no": "A-3"} if d == "2026-12-01" else {}
        shot(s1, d, 8.0 + (6 - i) * 0.6, ("porosity",) if i == 0 else (), **extra)
    db.insert_rows("submissions", {"user_id": s1, "device_id": "d", "status": "failed", "created_at": "2026-10-05T00:00:00Z"})
    bid = db.insert_rows("textbooks", {"title": "교재", "status": "ready"})[0]["id"]
    q1 = db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": "1-2", "unit_title": "용접 결함", "kind": "mc", "question": "q"})[0]["id"]
    q2 = db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": "1-1", "unit_title": "안전", "kind": "mc", "question": "q"})[0]["id"]
    for i in range(4):
        db.insert_rows("daily_answers", {"user_id": s1, "day": f"2026-10-0{i + 1}", "question_id": q1, "kind": "mc", "score": 0 if i < 3 else 10,
                                         "created_at": f"2026-10-0{i + 1}T01:00:00Z"})
        db.insert_rows("daily_answers", {"user_id": s1, "day": f"2026-10-0{i + 1}", "question_id": q2, "kind": "mc", "score": 10,
                                         "created_at": f"2026-10-0{i + 1}T01:00:00Z"})
    db.insert_rows("daily_answers", {"user_id": s1, "day": "2026-10-05", "question_id": q2, "kind": "short", "score": None,
                                     "created_at": "2026-10-05T01:00:00Z"})
    db.insert_rows("live_ox_answers", {"quiz_id": "x1", "user_id": s1, "question_id": q2, "correct": True, "created_at": "2026-10-03T02:00:00Z"})
    db.insert_rows("live_ox_answers", {"quiz_id": "x2", "user_id": s1, "question_id": q2, "correct": False, "created_at": "2026-10-04T02:00:00Z"})
    for i in range(3):
        db.insert_rows("tutor_messages", {"user_id": s1, "question": "질문", "created_at": "2026-11-10T02:00:00Z"})

    # ---- 권한 ----
    assert c.get(f"/final/courses/{cid}", headers=S1).status_code == 403
    assert c.get(f"/final/courses/{cid}", headers=T2).status_code == 403
    assert c.get(f"/final/courses/{cid}", headers=ST).json()["can_edit"] is False
    assert c.put(f"/final/courses/{cid}/students/{s1}/opinion", json={"opinion": "x"}, headers=ST).status_code == 403

    # ---- 목록 ----
    lst = c.get(f"/final/courses/{cid}", headers=T1).json()
    assert lst["can_edit"] and lst["ai_enabled"] is False and lst["weight_sum"] == 100
    st = {x["id"]: x for x in lst["students"]}
    assert st[s1]["total"] == 84.0 and st[s1]["rank"] == 1 and st[s1]["status"] == "none"
    assert st[s2]["total"] == 20.0 and st[s2]["missing"] == 1 and st[s2]["rank"] == 2

    # ---- 기록 ----
    d = c.get(f"/final/courses/{cid}/students/{s1}", headers=T1).json()
    assert d["student"]["name"] == "학생일" and d["rank"] == 1 and d["class_n"] == 2
    assert [i["reflected"] for i in d["items"]] == [36.0, 48.0]
    assert d["theory"] == [{"title": "용접이론 시험", "date": "2026-12-15", "score": 90.0, "absent": False, "passed": True}]
    assert d["practice"][0]["score"] == 80 and d["practice"][0]["specimen"] == "A-3" and d["practice"][0]["title"] == "맞대기"
    p = d["photos"]
    assert p["n"] == 7 and p["best"]["date"] == "2026-12-01" and "photo" not in p["best"], p["best"]
    assert p["last_avg"] > p["first_avg"] and p["trend"][0]["n"] >= 1 and p["trend"][-1]["n"] == 1
    assert p["by_kind"] == [{"name": "평판 SMAW 1G", "n": 7, "avg": p["avg"]}]
    assert d["daily"] == {"n": 8, "days": 5, "rate": 62}, d["daily"]
    assert d["live"] == {"n": 2, "rate": 50} and d["tutor"] == {"n": 3}
    assert d["weak"] == [{"unit": "용접 결함", "n": 4, "rate": 25}]      # '안전'은 100% 라 빠짐
    assert d["period"] == {"from": "2026-10-01", "to": "2026-12-01"} and d["active_days"] >= 8
    assert d["opinion"]["status"] == "none" and d["ai_enabled"] is False
    d2 = c.get(f"/final/courses/{cid}/students/{s2}", headers=T1).json()
    assert d2["photos"]["n"] == 0 and d2["theory"][0]["absent"] and d2["weak"] == []
    assert c.get(f"/final/courses/{cid}/students/{s1}", headers=T2).status_code == 403

    # ---- AI 의견: 관리자가 꺼 두면 막힘 ----
    assert c.post(f"/final/courses/{cid}/students/{s1}/ai", headers=T1).json()["detail"]["code"] == "final_ai_off"
    assert c.post(f"/final/courses/{cid}/ai-all", headers=T1).json()["detail"]["code"] == "final_ai_off"
    st_ = c.get("/admin/settings", headers=A1).json()
    assert st_["final_ai"] is False
    st_["final_ai"] = True
    r = c.put("/admin/settings", json=st_, headers=A1)
    assert r.status_code == 200 and r.json()["final_ai"] is True and admin_settings.final_ai_on(), r.text
    st_.pop("final_ai")                                         # 예전 앱(칸 없음)은 그대로 둔다
    assert c.put("/admin/settings", json=st_, headers=A1).json()["final_ai"] is True

    r = c.post(f"/final/courses/{cid}/students/{s1}/ai", headers=T1).json()
    want_op = "[한 줄 요약]\n꾸준히 성장한 교육생입니다.\n\n[강점]\n• 사진 분석 7회\n• 출석 성실\n\n[보완할 점]\n• 직진도\n\n[추천 진로 방향]\n• 배관 용접"
    assert r["status"] == "draft" and r["opinion"] == want_op and r["ai_text"] == r["opinion"], r["opinion"]
    assert CALLS[-1]["theory_exams"][0]["score"] == 90 and CALLS[-1]["weak_units"][0]["unit"] == "용접 결함"
    assert c.post(f"/final/courses/{cid}/students/{s1}/ai", headers=ST).status_code == 403

    # 반 전체: 아직 의견 없는 s2 만
    n0 = len(CALLS)
    r = c.post(f"/final/courses/{cid}/ai-all", headers=T1).json()
    assert r["total"] == 1 and len(CALLS) == n0 + 1
    lst = c.get(f"/final/courses/{cid}", headers=T1).json()
    assert {x["status"] for x in lst["students"]} == {"draft"} and lst["bulk"]["done"] == 1
    assert c.post(f"/final/courses/{cid}/ai-all", headers=T1).json()["detail"]["code"] == "final_ai_nothing"

    # ---- 교사 고치기·확정 ----
    assert c.put(f"/final/courses/{cid}/students/{s1}/opinion", json={"opinion": " ", "confirm": True}, headers=T1).json()["detail"]["code"] == "final_empty"
    r = c.put(f"/final/courses/{cid}/students/{s1}/opinion", json={"opinion": "교사가 고친 의견", "confirm": True}, headers=T1).json()
    assert r["status"] == "confirmed" and r["opinion"] == "교사가 고친 의견" and r["ai_text"].startswith("[한 줄 요약]")
    # 확정한 뒤 AI 를 다시 받아도 확정 의견은 그대로
    r = c.post(f"/final/courses/{cid}/students/{s1}/ai", headers=T1).json()
    assert r["status"] == "confirmed" and r["opinion"] == "교사가 고친 의견"
    r = c.put(f"/final/courses/{cid}/students/{s1}/opinion", json={"opinion": "교사가 고친 의견", "confirm": False}, headers=T1).json()
    assert r["status"] == "draft"
    c.put(f"/final/courses/{cid}/students/{s1}/opinion", json={"opinion": "[한 줄 요약]\n최종 의견 확정본\n\n[강점]\n• 비드 폭이 고름\n\n보완할 점: 직진도", "confirm": True}, headers=T1)

    # ---- 내려받기 ----
    from pypdf import PdfReader
    l1 = c.post(f"/final/courses/{cid}/links?uid={s1}", headers=ST).json()
    assert l1["fmt"] == "pdf"
    f = c.get(l1["path"])
    assert f.status_code == 200 and f.content[:4] == b"%PDF" and "attachment" in f.headers["content-disposition"], f.text[:200]
    text = "".join(pg.extract_text() for pg in PdfReader(io.BytesIO(f.content)).pages)
    for want in ("종합 결과 평가표", "학생일", "용접이론", "84", "최종 의견 확정본", "김교사", "용접 결함", "반 1등",
                 "한눈에 보기", "반 평균", "한 줄 요약", "강점", "• 비드 폭이 고름", "보완할 점", "• 직진도"):
        assert want in text, (want, text[:800])
    f2 = c.get(c.post(f"/final/courses/{cid}/links?uid={s2}", headers=T1).json()["path"])
    t2 = "".join(pg.extract_text() for pg in PdfReader(io.BytesIO(f2.content)).pages)
    assert "아직 확정되지 않았어요" in t2 and "결시" in t2
    lz = c.post(f"/final/courses/{cid}/links", headers=T1).json()
    z = zipfile.ZipFile(io.BytesIO(c.get(lz["path"]).content))
    assert sorted(z.namelist()) == ["01 학생이.pdf", "02 학생일.pdf"], z.namelist()
    assert c.get(lz["path"] + "x").status_code == 403
    assert c.post(f"/final/courses/{cid}/links", headers=S1).status_code == 403
    assert c.post(f"/final/courses/{cid}/links?uid={s1}", headers=T2).status_code == 403
    # 가장 잘한 사진이 있으면 PDF 에 들어감
    from PIL import Image as PILImage
    png = io.BytesIO()
    PILImage.new("RGB", (400, 300), (200, 120, 40)).save(png, "PNG")
    got = []
    store.download = lambda b, path: got.append((b, path)) or png.getvalue()
    f3 = c.get(c.post(f"/final/courses/{cid}/links?uid={s1}", headers=T1).json()["path"])
    assert got == [("photos", "t/2026-12-01.jpg")] and len(f3.content) > len(f.content)
    # ---- 의견 글 나누기: 새 모양·예전 "강점:" 모양·칸 없는 글 ----
    P = final_report.parse_opinion
    assert P(want_op) == [("summary", "한 줄 요약", ["꾸준히 성장한 교육생입니다."]), ("strengths", "강점", ["사진 분석 7회", "출석 성실"]),
                          ("improve", "보완할 점", ["직진도"]), ("career", "추천 진로 방향", ["배관 용접"])], P(want_op)
    assert P("강점: 성실\n- 꼼꼼함\n보완할 점: 속도\n추천 진로 방향: 조선소") == [
        ("strengths", "강점", ["성실", "꼼꼼함"]), ("improve", "보완할 점", ["속도"]), ("career", "추천 진로 방향", ["조선소"])]
    assert P("그냥 쓴 의견\n둘째 줄") == [("", "", ["그냥 쓴 의견", "둘째 줄"])]
    assert P("") == []
    g = {x["key"]: x for x in d["glance"]}
    assert g["total"]["value"] == d["total"] and g["total"]["avg"] == d["class_avg"] and g["theory"]["value"] == 90
    assert g["daily"]["value"] == 62 and g["live"]["value"] == 50
    print("final_report_check OK")


if __name__ == "__main__":
    main()
