"""교사용 수업 정리본 시험: 만들기(한 번에 / 10분씩 나눠)·다시 만들기·고치기·PDF·목록·권한(맡은 반 교사·관리자만)·
듣는 중엔 못 만듦·짧은 수업·끄기·회의는 안 됨·수업 기록이 지워져도 남음·지우기.
실행: python -m tests.lesson_full_check"""
from datetime import timedelta

from fastapi.testclient import TestClient

import accounts
import app as server
import daily
import lessons
import report
from tests import fake_db as db

FULL = {"title": "언더컷 줄이기", "topics": [{"title": "전류와 언더컷", "points": ["전류가 높으면 언더컷이 생김", "  "]}, {"title": "", "points": ["x"]}],
        "demo": ["토치 각도 70도 유지"], "qa": [{"q": "왜 파여요?", "a": "전류가 높아서"}, {"q": "", "a": "빈 질문"}],
        "terms": [{"term": "언더컷", "meaning": "모재가 파인 결함"}], "homework": ""}


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    report.configured = lambda: True
    asked = []

    def fake_ask(model, system, text, *a, **k):
        asked.append((model, system, text, k))
        if "one part of a longer class" in system:
            return {"topics": [{"title": "부분 주제", "points": ["요점"]}], "demo": [], "qa": [], "terms": [], "homework": ""}
        return {**FULL, "topics": [dict(t) for t in FULL["topics"]]}
    daily._ask = fake_ask

    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("t2", "teacher"), ("s1", "student"), ("st", "staff")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid + "선생", "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    c1 = db.insert_rows("courses", {"name": "뉴딜4기", "active": True, "sort": 1})[0]["id"]
    c2 = db.insert_rows("courses", {"name": "페루반", "active": True, "sort": 2})[0]["id"]
    for u, cid in (("t1", c1), ("s1", c1), ("t2", c2)):
        db.insert_rows("user_courses", {"user_id": uid[u], "course_id": cid})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1, T2, S1, ST = tok("admin"), tok("t1"), tok("t2"), tok("s1"), tok("st")
    now = lessons._now()

    def lesson(lines, seconds=3000, step=5, **kw):
        row = db.insert_rows("lessons", {"kind": "lesson", "teacher_id": uid["t1"], "course_id": c1, "seconds": seconds, "status": "ended",
                                         "started_at": (now - timedelta(hours=2)).isoformat(), "ended_at": (now - timedelta(hours=1)).isoformat(),
                                         "last_at": (now - timedelta(hours=1)).isoformat(), "line_count": lines, **kw})[0]
        for i in range(lines):
            db.insert_rows("lesson_lines", {"lesson_id": row["id"], "seq": i, "at_s": i * step, "speaker": "1", "text": f"언더컷 설명 {i}"})
        return row["id"]

    lid = lesson(5)
    # 아직 없음, 교육생·다른 반 교사·행정 관리자는 못 봄
    j = c.get(f"/lessons/{lid}/full", headers=T1).json()
    assert j["full"] is None and j["on"] is True, j
    for h in (S1, T2, ST):
        assert c.get(f"/lessons/{lid}/full", headers=h).status_code == 403
        assert c.post(f"/lessons/{lid}/full", headers=h).status_code == 403

    # 짧은 글 한 번에 → 회의와 같은 AI, 빈 줄·빈 주제·빈 질문은 빠짐
    r = c.post(f"/lessons/{lid}/full", headers=T1)
    assert r.status_code == 200, r.text
    f = r.json()["full"]
    assert len(asked) == 1 and asked[0][0] == "claude-sonnet-5-5" and asked[0][3].get("effort") == "medium", asked[0][0]
    assert "뉴딜4기" in asked[0][2] and "언더컷 설명 4" in asked[0][2]
    assert f["title"] == "언더컷 줄이기" and f["course_name"] == "뉴딜4기" and f["teacher_name"] == "t1선생", f
    assert f["topics"] == [{"title": "전류와 언더컷", "points": ["전류가 높으면 언더컷이 생김"]}], f["topics"]
    assert len(f["qa"]) == 1 and f["demo"] == ["토치 각도 70도 유지"] and f["seconds"] == 3000
    fid = f["id"]
    # 관리자는 볼 수 있음, 다시 만들면 같은 줄을 바꿈
    assert c.get(f"/lessons/{lid}/full", headers=A).json()["full"]["id"] == fid
    assert c.post(f"/lessons/{lid}/full", headers=A).json()["full"]["id"] == fid
    assert len(db.TABLES["lesson_full_notes"]) == 1

    # 고치기 (맡은 교사), 빈 제목은 안 됨
    body = {"title": "고친 제목", "topics": [{"title": "주제", "points": ["요점", ""]}], "demo": [], "qa": [], "terms": [], "homework": "다음 시간 FCAW"}
    r = c.put(f"/lesson-fulls/{fid}", json=body, headers=T1)
    assert r.status_code == 200 and r.json()["full"]["title"] == "고친 제목" and r.json()["full"]["topics"][0]["points"] == ["요점"], r.text
    assert c.put(f"/lesson-fulls/{fid}", json={**body, "title": " "}, headers=T1).status_code == 400
    assert c.put(f"/lesson-fulls/{fid}", json=body, headers=T2).status_code == 403
    assert c.get(f"/lessons/{lid}/full", headers=T1).json()["full"]["homework"] == "다음 시간 FCAW"

    # PDF
    link = c.post(f"/lesson-fulls/{fid}/links", headers=T1).json()["path"]
    r = c.get(link)
    assert r.status_code == 200 and r.content[:4] == b"%PDF" and "attachment" in r.headers["content-disposition"], r.status_code
    assert c.post(f"/lesson-fulls/{fid}/links", headers=T2).status_code == 403
    assert c.get(link.replace("t=", "t=x")).status_code == 403

    # 목록: 맡은 반 교사·관리자, 다른 반 교사는 빈 목록, 교육생은 못 봄
    assert [x["id"] for x in c.get("/lesson-fulls", headers=T1).json()["fulls"]] == [fid]
    assert [x["id"] for x in c.get("/lesson-fulls", headers=A).json()["fulls"]] == [fid]
    assert c.get("/lesson-fulls", headers=T2).json()["fulls"] == []
    assert c.get("/lesson-fulls", headers=S1).status_code == 403

    # 긴 수업 → 10분씩 나눠 먼저 정리한 뒤 합침
    asked.clear()
    long_id = lesson(400, seconds=4000, step=10)
    for i in range(400):
        db.patch("lesson_lines", {"lesson_id": f"eq.{long_id}", "seq": f"eq.{i}"}, {"text": "가" * 60})
    r = c.post(f"/lessons/{long_id}/full", headers=T1)
    assert r.status_code == 200, r.text
    parts = [a for a in asked if "one part of a longer class" in a[1]]
    assert len(parts) == 7 and len(asked) == 8, (len(parts), len(asked))
    assert "10분씩 먼저 정리한 메모" in asked[-1][2]

    # 짧은 수업, 듣는 중, 회의, 끄기
    assert c.post(f"/lessons/{lesson(2)}/full", headers=T1).json()["detail"]["code"] == "lesson_short"
    live_id = lesson(5, status="live", last_at=now.isoformat())
    assert c.post(f"/lessons/{live_id}/full", headers=T1).json()["detail"]["code"] == "lesson_busy"
    mid = db.insert_rows("lessons", {"kind": "meeting", "teacher_id": uid["t1"], "course_id": None, "status": "ended", "seconds": 60})[0]["id"]
    assert c.post(f"/lessons/{mid}/full", headers=T1).status_code == 404
    s = c.get("/manage/lessons", headers=A).json()
    assert s["full"] is True
    s2 = {k: s[k] for k in ("on", "summary", "keep_days", "month_hours", "terms", "caption", "caption_rt", "caption_phone", "quiz", "report",
                            "quiz_ox", "quiz_mc", "quiz_word", "quiz_short")}
    assert c.put("/manage/lessons", json={**s2, "full": False}, headers=A).status_code == 200
    assert c.get(f"/lessons/{lid}/full", headers=T1).json()["on"] is False
    assert c.post(f"/lessons/{lid}/full", headers=T1).json()["detail"]["code"] == "lesson_full_off"
    assert c.get(f"/lesson-fulls/{fid}", headers=T1).status_code == 200      # 꺼도 만든 것은 볼 수 있음
    c.put("/manage/lessons", json={**s2, "full": True}, headers=A)

    # 수업 기록이 지워져도 정리본은 남고, 목록에서 열 수 있음
    assert c.delete(f"/lessons/{lid}", headers=T1).status_code == 200
    db.patch("lesson_full_notes", {"id": f"eq.{fid}"}, {"lesson_id": None})  # 실제 DB 는 on delete set null
    j = c.get(f"/lesson-fulls/{fid}", headers=T1).json()["full"]
    assert j["title"] == "고친 제목" and j["lesson_id"] is None
    # 지우기: 다른 반 교사는 못 지움
    assert c.delete(f"/lesson-fulls/{fid}", headers=T2).status_code == 403
    assert c.delete(f"/lesson-fulls/{fid}", headers=T1).status_code == 200
    assert c.get(f"/lesson-fulls/{fid}", headers=T1).status_code == 404
    print("lesson_full_check OK")


if __name__ == "__main__":
    main()
