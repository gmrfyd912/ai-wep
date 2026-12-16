"""분석에 걸린 시간 시험: 서버가 단계별 시간을 기록에 남기고, 앱이 알려 준 전체 시간을 한 번만 받아 적고,
평소 시간·관리자 통계를 낸다. Supabase 는 메모리 가짜, Roboflow 는 합성 윤곽. 실행: python -m tests.analyze_time_check"""
from fastapi.testclient import TestClient

import analyze_time
import app as server
from engine import roboflow_client
import photo_reuse
from tests import fake_db as db
from tests.back_check import photo


def check_recorder():
    r = analyze_time.Recorder()
    r.stage("save_photo"); r.stage("marker"); r.stage("roboflow"); r.stage("measure"); r.stage("fillet"); r.stage("back"); r.stage("save_result")
    out = r.result()
    assert set(out["server"]) == set(analyze_time.SERVER_STAGES) and out["server_ms"] >= 0
    # 이상한 값은 버린다
    assert analyze_time.stage_ms({"wake_ms": -1, "upload_ms": 10**9, "server": {"marker": 120, "x": 5, "measure": True}}) == {"marker": 120}
    assert analyze_time.stage_ms(None) == {}


def main():
    check_recorder()
    img, pts = photo(8.0, 2)
    roboflow_client.predict = lambda im, c, timeout=60: [{"class": "Weld_Bead", "confidence": 0.9, "polygon": pts, "box": (*pts.min(0), *pts.max(0))}]
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    db.SETTINGS["analysis_reuse"] = {"on": False}   # 같은 사진을 여러 번 올려 매번 새로 분석하는 시험 (다시 쓰기는 reuse_check)
    photo_reuse._switch["at"] = 0
    c = TestClient(server.app)
    cid = db.insert_rows("courses", {"name": "뉴딜2기"})[0]["id"]

    def join(login, role="student"):
        me = c.post("/auth/signup", json={"login_id": login, "password": "pass", "name": login, "role": role, "course_ids": [cid]}).json()
        return {"Authorization": f"Bearer {me['token']}"}, me

    H, _ = join("t1")
    H2, _ = join("t2")
    analyze_time._usual_cache["at"] = 0
    assert c.get("/analyze/options", headers=H).json()["usual"] is None   # 아직 쌓인 게 없음

    ids = []
    for i in range(5):
        js = c.post("/analyze", headers=H, data={"position": "1G"}, files={"photo": ("a.jpg", img, "image/jpeg")}).json()
        assert js["status"] == "ok", js
        t = js["result"]["timing"]
        assert {"save_photo", "marker", "roboflow", "measure", "save_result"} <= set(t["server"]), t
        assert "back" not in t["server"] and t["server_ms"] >= sum(t["server"].values()) - 5
        ids.append(js["id"])
        body = {"wake_ms": 3000, "upload_ms": 1000 + i * 100, "total_ms": 15000 + i * 1000}
        assert c.post(f"/submissions/{js['id']}/timing", json=body, headers=H2).status_code == 404   # 남의 기록
        out = c.post(f"/submissions/{js['id']}/timing", json=body, headers=H).json()
        assert out["ok"] and out["timing"]["total_ms"] == 15000 + i * 1000
    # 다시 보내도 처음 값 그대로, 이상한 값은 거절
    again = c.post(f"/submissions/{ids[0]}/timing", json={"total_ms": 99000}, headers=H).json()
    assert again["timing"]["total_ms"] == 15000
    js = c.post("/analyze", headers=H, data={"position": "1G"}, files={"photo": ("a.jpg", img, "image/jpeg")}).json()
    assert c.post(f"/submissions/{js['id']}/timing", json={"total_ms": 0}, headers=H).status_code == 400
    assert c.post(f"/submissions/{js['id']}/timing", json={"total_ms": 10**9}, headers=H).status_code == 400
    # 보낼 사진함으로 올라간 사진: 표시는 남고 평소 계산에서는 뺀다
    q = c.post(f"/submissions/{js['id']}/timing", json={"total_ms": 200000, "upload_ms": 150000, "queued": True}, headers=H).json()
    assert q["timing"]["queued"] is True
    # 다시 열어도 시간이 보인다 (분석 결과 다른 값은 그대로)
    d = c.get(f"/submissions/{ids[2]}", headers=H).json()
    assert d["result"]["timing"]["total_ms"] == 17000 and d["result"]["bead"] and d["status"] == "ok"

    u = c.get("/analyze/options", headers=H).json()["usual"]
    assert u["n"] == 5 and u["total_s"] == 17 and u["stages"]["wake"] == 3.0 and u["stages"]["upload"] == 1.2, u

    # 관리자 통계
    assert c.get("/admin/analyze-time", headers=H).status_code == 403
    next(x for x in db.TABLES["users"] if x["login_id"] == "t2")["role"] = "admin"
    st = c.get("/admin/analyze-time", headers=H2).json()
    assert st["n"] == 6 and st["total"]["max_ms"] == 200000 and st["total"]["median_ms"] == 17500, st["total"]
    names = [s["stage"] for s in st["stages"]]
    assert names[:2] == ["wake", "upload"] and "roboflow" in names and "back" not in names
    assert st["slowest"] == "upload"   # 보낼 사진함 사진의 150초 때문에 평균이 가장 김
    assert st["slow"][0]["id"] == js["id"] and st["slow"][0]["queued"] and st["slow"][0]["stage"] == "upload" and len(st["slow"]) == 6
    print("분석 시간 시험 통과")


if __name__ == "__main__":
    main()
