"""평가 E1 시험: 평가 항목 가중치, 실습 평가 열기, "평가로 올리기", 교사 확정, 평가표, 갤러리 숨김.
Supabase 는 메모리 가짜, 사진 분석은 정해진 결과를 돌려주는 가짜. 실행: python -m tests.assessment_check"""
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
    widths = {"next": (8.0, 8.8, 0.4)}   # 다음 분석 결과: 최소폭·최대폭·직진도 (100점)

    def fake_analyze(img, *a, **kw):
        wmin, wmax, dev = widths["next"]
        return ({"status": "ok", "bead": {"width": {"min_mm": wmin, "max_mm": wmax, "mean_mm": (wmin + wmax) / 2},
                                          "straightness": {"max_dev_mm": dev}}, "defects": []}, None, None)
    server.analyze_image = fake_analyze
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜4기", "sort": 1, "active": True})[0]["id"]
    other = db.insert_rows("courses", {"name": "특기병", "sort": 2, "active": True})[0]["id"]

    def user(lid, role, course):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role,
                                     "password_hash": accounts.hash_password("p")})[0]
        db.insert_rows("user_courses", {"user_id": u["id"], "course_id": course, "course_role": "homeroom"}, returning=False)
        return u["id"]

    s1, s2 = user("s1", "student", cid), user("s2", "student", cid)
    s3 = user("s3", "student", other)
    user("t1", "teacher", cid)
    user("t2", "teacher", other)
    staff = db.insert_rows("users", {"login_id": "st", "login_key": "st", "name": "st", "role": "staff",
                                     "password_hash": accounts.hash_password("p")})[0]["id"]
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, T1, T2, ST = tok("s1"), tok("s2"), tok("s3"), tok("t1"), tok("t2"), tok("st")
    jpg = cv2.imencode(".jpg", np.full((60, 80, 3), 128, np.uint8))[1].tobytes()

    def upload(h, eval_id="", position="2F", specimen="A-12", back=False):
        files = {"photo": ("p.jpg", jpg, "image/jpeg")}
        if back:
            files["back_photo"] = ("b.jpg", jpg, "image/jpeg")
        return c.post("/analyze", headers=h, files=files, data={
            "process": "SMAW", "position": position, "material": "CS", "work_type": "plate",
            "eval_id": eval_id, "specimen_no": specimen})

    # 1) 평가 항목: 교사가 저장, 다른 반 교사·교육생은 못 함, 행정 관리자는 보기만
    items = [{"name": "용접이론", "kind": "theory", "weight": 10}, {"name": "필렛 평가", "kind": "practice", "weight": 20},
             {"name": "맞대기 평가", "kind": "practice", "weight": 25}]
    assert c.put(f"/assess/courses/{cid}/items", headers=T2, json={"items": items}).status_code == 403
    assert c.put(f"/assess/courses/{cid}/items", headers=S1, json={"items": items}).status_code == 403
    r = c.put(f"/assess/courses/{cid}/items", headers=T1, json={"items": items})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["weight_sum"] == 55 and [i["name"] for i in j["items"]] == ["용접이론", "필렛 평가", "맞대기 평가"]
    theory, fillet, butt = (i["id"] for i in j["items"])
    v = c.get(f"/assess/courses/{cid}", headers=ST).json()
    assert v["can_edit"] is False and v["can_grade"] is False and v["student_count"] == 2
    assert c.get(f"/assess/courses/{cid}", headers=T2).status_code == 404

    # 2) 실습 평가 열기: 이론 항목엔 못 염, 끝 시각이 지나면 안 됨
    body = {"work_type": "plate", "process": "SMAW", "position": "2F", "material": "CS",
            "starts_at": iso(minutes=-5), "ends_at": iso(hours=2), "max_tries": 1}
    assert c.post(f"/assess/items/{theory}/evals", headers=T1, json=body).json()["detail"]["code"] == "not_practice"
    assert c.post(f"/assess/items/{fillet}/evals", headers=T1, json={**body, "ends_at": iso(minutes=-1)}).status_code == 400
    assert c.post(f"/assess/items/{fillet}/evals", headers=T2, json=body).status_code == 403
    ev = c.post(f"/assess/items/{fillet}/evals", headers=T1, json=body).json()
    assert ev["state"] == "open" and ev["item_name"] == "필렛 평가"
    later = c.post(f"/assess/items/{butt}/evals", headers=T1,
                   json={**body, "position": "1G", "starts_at": iso(days=1), "ends_at": iso(days=1, hours=3)}).json()
    assert later["state"] == "upcoming"

    # 3) 교육생: 열린 평가만 보이고, 다른 반·교사는 없음
    op = c.get("/assess/open", headers=S1).json()["evals"]
    assert [e["id"] for e in op] == [ev["id"]] and op[0]["tries_left"] == 1
    assert c.get("/assess/open", headers=S3).json()["evals"] == []
    assert c.get("/assess/open", headers=T1).json()["evals"] == []

    # 4) 평가로 올리기: 조건이 다르면 거절, 다른 반·시작 전 평가도 거절
    assert upload(S1, ev["id"], position="1F").json()["detail"]["code"] == "eval_condition"
    assert upload(S3, ev["id"]).status_code == 404
    assert upload(S1, later["id"], position="1G").json()["detail"]["code"] == "eval_not_open"
    r = upload(S1, ev["id"])
    assert r.status_code == 200, r.text
    sub1 = r.json()
    assert sub1["eval"] == {"status": "pending", "score": None, "specimen_no": "A-12"}
    row = db.TABLES["submissions"][-1]
    assert row["eval_ai_score"] == 100 and row["eval_hide_until"] == ev["ends_at"]
    # 횟수 다 씀
    assert upload(S1, ev["id"]).json()["detail"]["code"] == "eval_no_tries"
    widths["next"] = (6.0, 8.0, 1.0)          # s2 는 낮은 점수
    sub2 = upload(S2, ev["id"]).json()
    widths["next"] = (8.0, 8.8, 0.4)
    normal = upload(S2).json()                 # 평가 아닌 연습 사진
    assert "eval" not in normal

    # 5) 평가 기간 중: 갤러리·랭킹·남의 결과 보기에서 평가 사진 숨김 (본인·교사는 봄)
    gal = {i["id"] for i in c.get("/gallery", headers=S2).json()["items"]}
    assert sub1["id"] not in gal and normal["id"] in gal, gal
    rk = c.get("/ranking?period=all", headers=S2).json()
    assert all(x["submission_id"] != sub1["id"] for x in rk["rows"])
    assert c.get(f"/submissions/{sub1['id']}", headers=S2).status_code == 404
    assert c.get(f"/submissions/{sub1['id']}", headers=S1).status_code == 200
    assert c.get(f"/submissions/{sub1['id']}", headers=T1).status_code == 200

    # 6) 교사 확인: AI 점수와 다르게 확정하려면 이유 필요
    d = c.get(f"/assess/evals/{ev['id']}", headers=T1).json()
    st = {s["name"]: s for s in d["students"]}
    assert st["s1"]["subs"][0]["ai_score"] == 100 and st["s2"]["subs"][0]["eval_status"] == "pending"
    g = lambda sid, h=T1, **b: c.post(f"/assess/submissions/{sid}/grade", headers=h, json=b)
    assert g(sub1["id"], h=T2, action="confirm", score=100).status_code == 403
    assert g(sub1["id"], action="confirm", score=90).json()["detail"]["code"] == "reason_required"
    r = g(sub1["id"], action="confirm", score=90, reasons=["undercut"], note="끝부분 언더컷")
    assert r.status_code == 200 and r.json()["item_score"] == 90, r.text
    ai2 = db.TABLES["submissions"][[x["id"] for x in db.TABLES["submissions"]].index(sub2["id"])]["eval_ai_score"]
    assert g(sub2["id"], action="confirm", score=ai2).json()["item_score"] == ai2

    # 7) 제외하면 다시 올릴 기회가 생김, 확정 취소하면 항목 점수도 빠짐
    assert g(sub2["id"], action="exclude").json()["item_score"] is None
    assert c.get("/assess/open", headers=S2).json()["evals"][0]["tries_left"] == 1

    # 8) 이론 점수 직접 입력 + 평가표 (반영 = 점수 × 가중치 ÷ 100)
    assert c.put(f"/assess/items/{theory}/scores/{s3}", headers=T1, json={"score": 80}).status_code == 404
    assert c.put(f"/assess/items/{theory}/scores/{s1}", headers=T1, json={"score": 82}).status_code == 200
    sheet = c.get(f"/assess/courses/{cid}/sheet", headers=ST).json()
    r1 = next(x for x in sheet["rows"] if x["name"] == "s1")
    assert r1["total"] == round(82 * 0.10 + 90 * 0.20, 1) and r1["missing"] == 1, r1
    me = c.get("/assess/me", headers=S1).json()["courses"][0]
    assert me["total"] == r1["total"] and next(i for i in me["items"] if i["id"] == fillet)["applied"] == 18.0
    me2 = c.get("/assess/me", headers=S2).json()["courses"][0]
    assert next(i for i in me2["items"] if i["id"] == fillet)["score"] is None

    # 9) 점수·회차가 있는 항목은 지울 수 없음
    r = c.put(f"/assess/courses/{cid}/items", headers=T1, json={"items": [{"id": theory, "name": "용접이론", "kind": "theory", "weight": 10}]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "item_in_use"

    # 10) 지금 끝내기: 평가 사진이 갤러리에 다시 보임
    assert c.patch(f"/assess/evals/{ev['id']}", headers=T1, json={"close": True}).status_code == 200
    gal = {i["id"] for i in c.get("/gallery", headers=S2).json()["items"]}
    assert sub1["id"] in gal
    assert upload(S2, ev["id"]).json()["detail"]["code"] == "eval_not_open"
    # 사진이 있는 회차는 지울 수 없고, 없는 회차는 지울 수 있음
    assert c.delete(f"/assess/evals/{ev['id']}", headers=T1).status_code == 409
    assert c.delete(f"/assess/evals/{later['id']}", headers=T1).status_code == 200
    print("assessment_check OK")


if __name__ == "__main__":
    main()
