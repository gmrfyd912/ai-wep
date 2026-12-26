"""같은 사진 결과 다시 쓰기 시험 (사진 지문, photo_reuse.py).
같은 사진이 다시 오면 비드 인식을 부르지 않고 저장된 결과를 새 기록 몫으로 쓴다. 모델·분석 버전·조건이 다르면 새로 분석.
Supabase 는 메모리 가짜, Roboflow 는 합성 윤곽(부른 횟수를 센다). 실행: python -m tests.reuse_check"""
from fastapi.testclient import TestClient

import accounts
import app as server
import photo_reuse
from engine import config as engine_config
from engine import roboflow_client
from tests import fake_db as db
from tests.back_check import photo

CALLS = {"n": 0}


def fake_predictor(pts):
    def predict(im, c, timeout=60):
        CALLS["n"] += 1
        return [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    return predict


def main():
    front, pts = photo(8.0, 2)
    other, pts2 = photo(9.0, 5)
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    photo_reuse._switch["at"] = 0
    roboflow_client.predict = fake_predictor(pts)
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜2기"})[0]["id"]

    def join(login):
        me = c.post("/auth/signup", json={"login_id": login, "password": "pass", "name": login, "role": "student", "course_ids": [cid]}).json()
        return {"Authorization": f"Bearer {me['token']}"}, me["user"]["id"] if "user" in me else me.get("id")

    HA, _ = join("ra")
    HB, _ = join("rb")
    HADM, _ = join("radm")
    next(x for x in db.TABLES["users"] if x["login_id"] == "radm")["role"] = "admin"
    HT, _ = join("rt")
    next(x for x in db.TABLES["users"] if x["login_id"] == "rt")["role"] = "teacher"

    def up(H, img=front, data=None, back=None):
        files = {"photo": ("a.jpg", img, "image/jpeg")}
        if back is not None:
            files["back_photo"] = ("b.jpg", back, "image/jpeg")
        r = c.post("/analyze", headers=H, data=data or {"position": "1G"}, files=files)
        assert r.status_code == 200, r.text
        return r.json()

    # 1) 처음: 새로 분석, 지문 표에 남는다
    a1 = up(HA)
    assert a1["status"] == "ok" and CALLS["n"] == 1
    assert a1["result"]["fingerprint"] == {"reused": False}, a1["result"]["fingerprint"]   # 교육생에게는 이것만
    row1 = next(r for r in db.TABLES["submissions"] if r["id"] == a1["id"])
    fp = row1["result"]["fingerprint"]
    assert len(fp["photo_hash"]) == 64 and fp["vision_model"] == engine_config.DEFAULT_MODEL and fp["analysis_version"].startswith(photo_reuse.ENGINE_VERSION + "+")
    assert row1["result"]["detections"]["vision_calls"] == 1
    cache = db.TABLES["analysis_cache"]
    assert len(cache) == 1 and cache[0]["submission_id"] == a1["id"] and cache[0]["vision_calls"] == 1 and cache[0]["side"] == "front"

    # 2) 같은 사람이 같은 사진: 비드 인식 안 부름, 같은 값, 새 기록, 확인 그림은 새 기록 몫으로 복사
    a2 = up(HA)
    assert CALLS["n"] == 1, "다시 부르면 안 됨"
    assert a2["id"] != a1["id"] and a2["status"] == "ok"
    assert a2["result"]["bead"] == a1["result"]["bead"] and a2["score"] == a1["score"]
    assert a2["result"]["fingerprint"] == {"reused": True}
    row2 = next(r for r in db.TABLES["submissions"] if r["id"] == a2["id"])
    assert row2["check_path"].endswith(f"{a2['id']}_check.jpg") and f"results/{row2['check_path']}" in db.FILES
    assert row2["check_thumb_path"] and f"results/{row2['check_thumb_path']}" in db.FILES
    assert row2["photo_path"] != row1["photo_path"] and f"photos/{row2['photo_path']}" in db.FILES   # 사진은 자기 것
    assert row2["result"]["timing"].get("reused") is True and "roboflow" not in row2["result"]["timing"]["server"]
    assert row2["result"]["fingerprint"]["from"] == a1["id"] and row2["result"]["fingerprint"]["other_user"] is False
    assert len(db.TABLES["analysis_cache"]) == 1 and db.TABLES["analysis_cache"][0]["hits"] == 1

    # 3) 다른 사람이 같은 사진: 다시 쓰지만 그 사람 기록, 처음 기록 번호는 안 보임
    b1 = up(HB)
    assert CALLS["n"] == 1 and b1["result"]["fingerprint"] == {"reused": True}
    rowb = next(r for r in db.TABLES["submissions"] if r["id"] == b1["id"])
    assert rowb["user_id"] != row1["user_id"] and rowb["result"]["fingerprint"]["other_user"] is True
    assert rowb["check_path"].startswith(rowb["user_id"] + "/")
    assert "from" not in c.get(f"/submissions/{b1['id']}", headers=HB).json()["result"]["fingerprint"]
    # 관리자는 모델·분석 버전·처음 기록까지 본다
    adm = c.get(f"/submissions/{b1['id']}", headers=HADM).json()["result"]["fingerprint"]
    assert adm["reused"] and adm["from"] == a1["id"] and adm["vision_model"] and adm["analysis_version"]

    # 3-1) 다른 교육생과 같은 사진 표시: 교사·관리자만 본다, 교육생 본인은 못 본다, 자기 사진끼리는 표시 없음
    assert adm["same_photo"]["others"] == 1 and adm["same_photo"]["first_at"], adm
    assert "same_photo" not in c.get(f"/submissions/{b1['id']}", headers=HB).json()["result"]["fingerprint"]
    tv = c.get(f"/submissions/{b1['id']}", headers=HT)
    if tv.status_code == 200:
        assert tv.json()["result"]["fingerprint"]["same_photo"]["others"] == 1
        assert "from" not in tv.json()["result"]["fingerprint"]
    assert "same_photo" not in row2["result"]["fingerprint"], "자기 사진을 다시 올린 건 표시 안 함"

    # 4) 조건이 다르면 새로 분석: 필렛 자세, 배관 외경
    up(HA, data={"position": "1F"})
    assert CALLS["n"] == 2
    up(HA, data={"position": "1G", "work_type": "pipe", "pipe_od_mm": "114.3"})
    assert CALLS["n"] == 3
    # 다른 사진
    roboflow_client.predict = fake_predictor(pts2)
    up(HA, img=other)
    assert CALLS["n"] == 4
    roboflow_client.predict = fake_predictor(pts)

    # 5) 분석 버전이 바뀌면 새로 분석 (엔진을 고친 경우)
    old = photo_reuse.ENGINE_VERSION
    photo_reuse.ENGINE_VERSION = "9.9.9"
    v2 = up(HA)
    assert CALLS["n"] == 5 and c.get(f"/submissions/{v2['id']}", headers=HADM).json()["result"]["fingerprint"]["analysis_version"].startswith("9.9.9+")
    photo_reuse.ENGINE_VERSION = old

    # 6) 정면+이면: 둘 다 저장, 다시 올리면 둘 다 다시 쓰고 이면 확인 그림도 복사
    n = CALLS["n"]
    roboflow_client.predict = fake_predictor(pts2)
    up(HA, img=other, back=front)   # 정면=다른 사진(이미 있음), 이면=처음 사진
    same = int(engine_config.BACK_MODEL != engine_config.DEFAULT_MODEL)   # 이면은 다른 AI 모델: 정면으로 저장된 결과를 쓰지 않는다
    assert CALLS["n"] == n + same, "정면은 저장된 결과를 쓰고, 이면은 모델이 다르면 새로"
    up(HA, img=front, data={"position": "2G"}, back=other)
    n = CALLS["n"]
    sb = up(HA, img=front, data={"position": "2G"}, back=other)
    rowsb = next(r for r in db.TABLES["submissions"] if r["id"] == sb["id"])
    bk = rowsb["result"]["back"]
    assert CALLS["n"] == n, "정면·이면 모두 저장된 결과가 있어 부르지 않음"
    assert bk["check_path"] and bk["check_path"].endswith("_back_check.jpg") and f"results/{bk['check_path']}" in db.FILES
    assert bk["result"]["fingerprint"]["reused"] and sb["back"]["result"]["fingerprint"] == {"reused": True}

    # 7) 관리자 화면: 스위치·버전·다시 쓴 횟수 / 교육생은 못 바꿈
    st = c.get("/admin/analyze-time", headers=HADM).json()
    r = st["reuse"]
    assert r["on"] and r["ready"] and r["vision_model"] == engine_config.DEFAULT_MODEL and r["hits"] >= 5 and r["saved_calls"] >= 5, r
    assert all(not s.get("queued") for s in st["slow"])
    assert c.put("/admin/analysis-reuse", json={"on": False}, headers=HA).status_code == 403
    off = c.put("/admin/analysis-reuse", json={"on": False}, headers=HADM).json()
    assert off["on"] is False
    n = CALLS["n"]
    up(HA)
    assert CALLS["n"] == n + 1, "끄면 매번 새로 분석"
    c.put("/admin/analysis-reuse", json={"on": True}, headers=HADM)

    # 8) 처음 올린 사람이 계정을 지우면 지문 표 줄도 사라지고, 다시 쓴 사람의 기록·그림은 그대로
    ua = next(x for x in db.TABLES["users"] if x["login_id"] == "ra")
    accounts.remove_user(ua)
    assert not any(x["submission_id"] == a1["id"] for x in db.TABLES["analysis_cache"])
    assert f"results/{rowb['check_path']}" in db.FILES and c.get(f"/submissions/{b1['id']}", headers=HB).status_code == 200
    n = CALLS["n"]
    b2 = up(HB)   # 처음 기록이 사라졌으니 새로 분석 (또는 B 자기 기록에서 남은 것)
    assert b2["status"] == "ok"

    # 9) 지문 표가 아직 없어도(SQL 전) 분석은 지금처럼
    real_select = db.select

    def no_table(table, params):
        if table == "analysis_cache":
            raise RuntimeError("Supabase 404: relation does not exist")
        return real_select(table, params)
    import store
    store.select = no_table
    n = CALLS["n"]
    x = up(HB, img=other)
    assert x["status"] == "ok" and CALLS["n"] == n + 1
    assert c.get("/admin/analyze-time", headers=HADM).json()["reuse"]["ready"] is False
    store.select = real_select

    # 10) 교사가 올린 시범 사진과 같은 사진은 '다른 교육생' 표시를 하지 않는다 / 스위치를 꺼도 표시는 된다
    third, pts3 = photo(7.0, 3)
    roboflow_client.predict = fake_predictor(pts3)
    up(HT, img=third)
    t1 = up(HB, img=third)
    assert "same_photo" not in next(r for r in db.TABLES["submissions"] if r["id"] == t1["id"])["result"]["fingerprint"]
    c.put("/admin/analysis-reuse", json={"on": False}, headers=HADM)
    fourth, pts4 = photo(6.5, 4)
    roboflow_client.predict = fake_predictor(pts4)
    up(HB, img=fourth)
    n = CALLS["n"]
    hc, _ = join("rc")
    c1 = up(hc, img=fourth)
    assert CALLS["n"] == n + 1, "꺼져 있으니 새로 분석"
    fp4 = next(r for r in db.TABLES["submissions"] if r["id"] == c1["id"])["result"]["fingerprint"]
    assert fp4["same_photo"]["others"] == 1 and fp4["reused"] is False, fp4
    print("같은 사진 결과 다시 쓰기 시험 통과")


if __name__ == "__main__":
    main()
