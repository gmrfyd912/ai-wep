"""문의하기 시험 (박사 승인 2026-12-12): 기본 꺼짐·관리자 켜기, 3가지 글(오류·건의·질문), 스크린샷·자동 정보,
같은 문제 수 순서, [나도 같은 문제], 비슷한 글 찾기(AI·낱말), 상태·답·설정 문제였어요·고친 버전, 알림·확인할 일,
합치기, 자주 묻는 질문([나도 궁금했어요]·[도움이 됐어요]·질문을 FAQ 로), 고친 내용 자동 댓글(키), 하루 글 수,
행정 권한, 서버 오류 모으기, 주간 요약, 오래된 스크린샷 지우기.
Supabase 는 메모리 가짜. 실행: python -m tests.feedback_check"""
import json
import os
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import feedback
import ratelimit
from tests import fake_db as db

KST = timezone(timedelta(hours=9))


def _jpg(w=2000, h=1000):
    import cv2
    import numpy as np
    return cv2.imencode(".jpg", np.full((h, w, 3), 180, np.uint8))[1].tobytes()


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    ratelimit.reset_all()
    feedback._cache["value"] = None
    sent, boxed = [], []
    feedback.push.send = lambda ids, kind, name="", data=None: sent.append((kind, sorted(set(ids)), name))
    feedback.inbox.add = lambda ids, kind, ref, name="", data=None, wait=False: boxed.append((kind, ref, sorted(ids)))
    tr_calls = []

    def fake_tr(title, body, src):
        tr_calls.append((title, src))
        return {k: {"title": f"[{k}] {title}" if title else "", "body": f"[{k}] {body}" if body else ""}
                for k in feedback.LANGS if k != src}
    feedback._translate = fake_tr
    ai = {"same": None}
    feedback._ai_same = lambda kind, text, cands: ai["same"](cands) if ai["same"] else None
    feedback.SYNC = True

    c = TestClient(server.app)

    def user(lid, role):
        u = db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                     "password_hash": accounts.hash_password("p")})[0]
        return u["id"]

    s1, s2, s3 = user("s1", "student"), user("s2", "student"), user("s3", "student")
    t1, adm, stf = user("t1", "teacher"), user("adm", "admin"), user("st", "staff")

    def tok(lid):
        return {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    S1, S2, S3, T1, A, ST = (tok(x) for x in ("s1", "s2", "s3", "t1", "adm", "st"))

    # 1) 기본 꺼짐: 관리자만 미리 볼 수 있다
    assert c.get("/feedback/on", headers=S1).json()["on"] is False
    assert c.get("/feedback?kind=bug", headers=S1).json()["detail"]["code"] == "feedback_off"
    assert c.get("/feedback?kind=bug", headers=A).status_code == 200
    assert c.put("/feedback/settings", headers=T1, json={"on": True}).status_code == 403
    assert c.put("/feedback/settings", headers=A, json={"on": True, "weekly_time": "9am"}).status_code == 400
    v = c.put("/feedback/settings", headers=A, json={"on": True}).json()
    assert v["on"] and v["daily_limit"] == 10 and v["max_photos"] == 3 and v["hook_ready"] is False
    assert c.get("/feedback/on", headers=S1).json() == {"on": True, "manage": False, "max_photos": 3}
    assert c.get("/feedback/on", headers=A).json()["manage"] is True

    # 2) 오류 문의: 스크린샷 2장(긴 변 1280 으로 줄임) + 자동 정보, 관리하는 사람에게 알림·확인할 일, 번역 저장
    info = {"app_ver": "1.0.3", "build": "1212-fb1", "screen": "/result/[id]", "device": "Galaxy S23", "os": "Android 15",
            "lang": "vi", "recent": ["/", "/analyze", "/result/[id]"], "junk": "x" * 999}
    r = c.post("/feedback", headers=S1, data={"kind": "bug", "area": "result", "title": "Kết quả không hiện",
                                              "body": "Bấm phân tích thì màn hình trắng", "lang": "vi", "info": json.dumps(info)},
               files=[("photos", ("a.jpg", _jpg(), "image/jpeg")), ("photos", ("b.jpg", _jpg(), "image/jpeg"))])
    b1 = r.json()
    assert r.status_code == 200 and b1["no"] == 1 and b1["votes"] == 1 and b1["status"] == "new" and b1["photos"] == 2, b1
    row = db.select("feedback_posts", {"id": f"eq.{b1['id']}"})[0]
    assert set(row["tr"]) == set(feedback.LANGS) - {"vi"} and row["tr"]["ko"]["title"] == "[ko] Kết quả không hiện"
    assert "junk" not in row["info"] and row["info"]["recent"][-1] == "/result/[id]" and row["info"]["device"] == "Galaxy S23"
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(db.FILES["photos/" + row["photos"][0]], np.uint8), cv2.IMREAD_COLOR)
    assert max(img.shape[:2]) == 1280 and row["photos"][0].startswith("feedback/"), img.shape
    assert sent[-1][0] == "feedback_new" and sent[-1][1] == sorted([adm]), sent
    assert sent[-1][2]["ko"] == "#1 [ko] Kết quả không hiện" and sent[-1][2]["vi"] == "#1 Kết quả không hiện", sent[-1]
    assert boxed[-1] == ("feedback_new", b1["id"], [adm])
    assert c.post("/feedback", headers=S1, data={"kind": "bug", "title": " "}).json()["detail"]["code"] == "title_required"
    four = [("photos", (f"{i}.jpg", _jpg(80, 60), "image/jpeg")) for i in range(4)]
    assert c.post("/feedback", headers=S1, data={"kind": "bug", "title": "x"}, files=four).json()["detail"]["code"] == "too_many_photos"
    assert c.post("/feedback", headers=S1, data={"kind": "nope", "title": "x"}).json()["detail"]["code"] == "bad_kind"

    # 3) 다른 사람에게는 스크린샷·자동 정보·쓴 사람이 안 보인다
    d_other = c.get(f"/feedback/{b1['id']}", headers=S2).json()
    assert "photo_urls" not in d_other and "info" not in d_other and "author" not in d_other and not d_other["can_delete"]
    d_mine = c.get(f"/feedback/{b1['id']}", headers=S1).json()
    assert len(d_mine["photo_urls"]) == 2 and d_mine["info"]["os"] == "Android 15" and d_mine["can_delete"]
    d_adm = c.get(f"/feedback/{b1['id']}", headers=A).json()
    assert d_adm["author"]["name"] == "s1" and d_adm["can_manage"]

    # 4) 비슷한 글 찾기: AI 가 고른 것 / AI 가 안 되면 낱말 비교
    b2 = c.post("/feedback", headers=S2, data={"kind": "bug", "area": "game", "title": "게임 상점 화면이 멈춰요", "lang": "ko"}).json()
    ai["same"] = lambda cands: [x for x in cands if x.get("id") == b1["id"]]
    sim = c.post("/feedback/similar", headers=S3, json={"kind": "bug", "title": "결과가 안 나와요", "lang": "ko"}).json()
    assert [x["id"] for x in sim["posts"]] == [b1["id"]] and sim["faqs"] == [], sim
    ai["same"] = None
    sim = c.post("/feedback/similar", headers=S3, json={"kind": "bug", "title": "게임 상점 멈춤", "body": "상점 누르면 멈춰요"}).json()
    assert [x["id"] for x in sim["posts"]] == [b2["id"]], sim

    # 5) [나도 같은 문제]: 수가 오르고 목록 맨 위로. 내 글엔 못 누름. 다시 누르면 취소
    assert c.post(f"/feedback/{b1['id']}/vote", headers=S1).json()["detail"]["code"] == "own_post"
    assert c.post(f"/feedback/{b2['id']}/vote", headers=S3).json() == {"voted": True, "votes": 2}
    assert c.post(f"/feedback/{b2['id']}/vote", headers=T1).json() == {"voted": True, "votes": 3}
    assert c.post(f"/feedback/{b2['id']}/vote", headers=T1).json() == {"voted": False, "votes": 2}
    lst = c.get("/feedback?kind=bug", headers=S3).json()
    assert [x["id"] for x in lst["open"]] == [b2["id"], b1["id"]] and lst["open"][0]["voted"] and not lst["manage"], lst
    assert c.get("/feedback?kind=bug", headers=A).json()["new"] == 2

    # 6) 상태 바꾸기: 확인 → 수정 완료(+고친 내용 댓글·버전). 쓴 사람과 누른 사람에게 알림
    assert c.put(f"/feedback/{b2['id']}/status", headers=S1, json={"status": "seen"}).status_code == 403
    assert c.put(f"/feedback/{b2['id']}/status", headers=A, json={"status": "planned"}).json()["detail"]["code"] == "bad_status"
    sent.clear(); boxed.clear()
    d = c.put(f"/feedback/{b2['id']}/status", headers=A, json={"status": "seen"}).json()
    assert d["status"] == "seen" and d["comments"][-1]["kind"] == "status"
    assert sent[-1][0] == "feedback_status" and sent[-1][1] == sorted([s2, s3]), sent
    assert boxed[-1][0] == "feedback_update" and boxed[-1][2] == sorted([s2, s3])
    tr_calls.clear()
    d = c.put(f"/feedback/{b2['id']}/status", headers=A,
              json={"status": "fixed", "comment": "상점 화면이 멈추던 것을 고쳤어요.", "comment_kind": "fixed", "fixed_in": "1212-fb2"}).json()
    assert d["status"] == "fixed" and d["closed"] and d["fixed_in"] == "1212-fb2" and d["comments"][-1]["kind"] == "fixed"
    assert d["comments"][-1]["tr"]["vi"]["body"].startswith("[vi]") and tr_calls[-1][1] == "ko"
    assert sent[-1][0] == "feedback_fixed" and sent[-1][1] == sorted([s2, s3])
    lst = c.get("/feedback?kind=bug", headers=S3).json()
    assert [x["id"] for x in lst["open"]] == [b1["id"]] and [x["id"] for x in lst["recent"]] == [b2["id"]]
    assert c.get(f"/feedback/{b2['id']}", headers=S2).json()["can_delete"] is False   # 확인된 글은 쓴 사람도 못 지움

    # 7) 설정 문제였어요: 설정 화면으로 가는 단추 주소, 이상한 주소는 막음
    assert c.put(f"/feedback/{b1['id']}/status", headers=A,
                 json={"status": "answered", "comment": "x", "comment_kind": "setting", "go": "https://evil"}).json()["detail"]["code"] == "bad_go"
    d = c.put(f"/feedback/{b1['id']}/status", headers=A,
              json={"status": "answered", "comment": "설정 › 사진 분석에서 '정밀 분석'을 켜 주세요.", "comment_kind": "setting",
                    "go": "/settings"}).json()
    assert d["comments"][-1]["kind"] == "setting" and d["comments"][-1]["go"] == "/settings" and sent[-1][0] == "feedback_answer"

    # 8) 건의·합치기: 합친 글을 쓴 사람이 그 글의 [나도 원해요]로 옮겨 간다
    i1 = c.post("/feedback", headers=S1, data={"kind": "idea", "title": "다크 모드 만들어 주세요"}).json()
    i2 = c.post("/feedback", headers=S2, data={"kind": "idea", "title": "밤에 눈부셔요 어두운 화면"}).json()
    assert c.post(f"/feedback/{i2['id']}/vote", headers=S3).json()["votes"] == 2
    assert c.post(f"/feedback/{i2['id']}/merge", headers=A, json={"into_no": b1["no"]}).json()["detail"]["code"] == "kind_differs"
    m = c.post(f"/feedback/{i2['id']}/merge", headers=A, json={"into_no": i1["no"]}).json()
    assert m["into"] == i1["id"] and m["votes"] == 3, m
    lst = c.get("/feedback?kind=idea", headers=S2).json()
    assert [x["id"] for x in lst["open"]] == [i1["id"]] and lst["open"][0]["voted"]
    assert c.get(f"/feedback/{i2['id']}", headers=S2).json()["id"] == i1["id"]   # 합쳐진 글을 열면 합친 글이
    assert [x["id"] for x in c.get(f"/feedback/{i1['id']}", headers=A).json()["merged"]] == [i2["id"]]

    # 9) 자주 묻는 질문: 질문 → FAQ 로(답변 완료·알림), [나도 궁금했어요]로 물어본 수, [도움이 됐어요]
    q1 = c.post("/feedback", headers=S1, data={"kind": "question", "title": "출석은 어디서 해요?"}).json()
    assert c.post(f"/feedback/{q1['id']}/vote", headers=S2).json()["votes"] == 2
    fq = c.get("/faqs", headers=S1).json()
    assert fq["items"] == [] and [x["id"] for x in fq["questions"]] == [q1["id"]]
    assert c.get("/faqs", headers=S3).json()["questions"] == []        # 다른 사람 질문은 안 보임
    assert c.post("/faqs", headers=S1, json={"question": "x"}).status_code == 403
    sent.clear()
    r = c.post(f"/feedback/{q1['id']}/faq", headers=A, json={"answer": "홈 › 출석 카드에서 해요.", "go": "/attendance"}).json()
    fid = r["faq_id"]
    assert sent[-1][0] == "feedback_answer" and sent[-1][1] == sorted([s1, s2])
    fq = c.get("/faqs", headers=S3).json()
    assert fq["items"][0]["id"] == fid and fq["items"][0]["asked"] == 2 and fq["items"][0]["go"] == "/attendance"
    assert fq["items"][0]["tr"]["en"]["title"] == "[en] 출석은 어디서 해요?"
    assert c.post(f"/faqs/{fid}/mark?kind=same", headers=S3).json() == {"on": True, "asked": 3, "helpful": 0}
    assert c.post(f"/faqs/{fid}/mark?kind=helpful", headers=S3).json() == {"on": True, "asked": 3, "helpful": 1}
    assert c.post(f"/faqs/{fid}/mark?kind=same", headers=S3).json()["asked"] == 2
    f2 = c.post("/faqs", headers=A, json={"question": "비밀번호를 잊었어요", "answer": "교사에게 말해 주세요."}).json()
    assert c.put(f"/faqs/{f2['id']}", headers=A, json={"question": "비밀번호를 잊었어요", "answer": "교사·행정에게 말해 주세요.",
                                                       "hidden": True}).json()["hidden"]
    assert all(x["id"] != f2["id"] for x in c.get("/faqs", headers=S1).json()["items"])
    assert any(x["id"] == f2["id"] for x in c.get("/faqs", headers=A).json()["items"])
    ai["same"] = lambda cands: [x for x in cands if x.get("_faq")]
    sim = c.post("/feedback/similar", headers=S3, json={"kind": "question", "title": "출석 체크 어디?"}).json()
    assert [x["id"] for x in sim["faqs"]] == [fid] and sim["posts"] == [], sim
    ai["same"] = None
    assert c.delete(f"/faqs/{f2['id']}", headers=A).json()["ok"]

    # 10) 웰디에게 먼저: 서버에 AI 키가 없으면 안내 키만
    w = c.post("/feedback/weldy", headers=S1, json={"text": "출석은 어디서?", "lang": "ko"}).json()
    assert w["key"] == "tutor_fail_config", w

    # 11) 고친 내용 자동 댓글: 키가 없으면 꺼짐, 맞는 키면 수정 완료 + 댓글 + 알림, 이미 끝난 건 건너뜀
    assert c.post("/feedback/fixed", json={"nos": [1]}, headers={"X-Feedback-Key": "k"}).status_code == 401
    os.environ["FEEDBACK_HOOK_KEY"] = "secret-k"
    try:
        assert c.post("/feedback/fixed", json={"nos": [1]}, headers={"X-Feedback-Key": "wrong"}).status_code == 401
        b3 = c.post("/feedback", headers=S3, data={"kind": "bug", "title": "출석 사진이 안 올라가요"}).json()
        sent.clear()
        out = c.post("/feedback/fixed", json={"nos": [b3["no"], b2["no"], 9999], "note": "출석 사진 올리기를 고쳤어요.",
                                              "build": "1212-fb3"}, headers={"X-Feedback-Key": "secret-k"}).json()
        assert out == {"done": [b3["no"]], "skipped": sorted([b2["no"], 9999]), "commits": 0}, out
        d = c.get(f"/feedback/{b3['id']}", headers=S3).json()
        assert d["status"] == "fixed" and d["fixed_in"] == "1212-fb3" and d["comments"][-1]["body"] == "출석 사진 올리기를 고쳤어요."
        assert sent[-1][0] == "feedback_fixed" and sent[-1][1] == [s3]
        assert c.get("/feedback/settings", headers=A).json()["hook_ready"] is True

        # 11-2) 커밋 글의 '문의 #번호' 로: 커밋 제목이 고친 내용, 한 번 본 커밋은 다시 안 봄(되돌리기·같은 코드 다시 보내기)
        assert feedback.commit_fixes("화면이 멈추던 것 고침 (문의 #7, #8) (#270)") == {7: "화면이 멈추던 것 고침", 8: "화면이 멈추던 것 고침"}
        assert feedback.commit_fixes("메뉴 정리 (#271)\n\n* 출석 버튼 위치를 고쳤어요 문의 #9") == {9: "출석 버튼 위치를 고쳤어요"}
        assert feedback.commit_fixes("관계없는 커밋 (#272)") == {}
        b4 = c.post("/feedback", headers=A, data={"kind": "bug", "title": "시험 화면이 하얘져요"}).json()
        i1 = c.post("/feedback", headers=A, data={"kind": "idea", "title": "글자를 크게"}).json()
        sent.clear()
        commits = [{"sha": "c3", "text": f"글자 크기 단추 추가 (문의 #{i1['no']}) (#274)"},
                   {"sha": "c2", "text": "관계없는 커밋"},
                   {"sha": "c1", "text": f"시험 화면 흰 화면 고침 문의 #{b4['no']} (#273)\n\n본문"}]
        out = c.post("/feedback/fixed", json={"commits": commits, "build": "1212-fb4"}, headers={"X-Feedback-Key": "secret-k"}).json()
        assert out == {"done": sorted([b4["no"], i1["no"]]), "skipped": [], "commits": 3}, out
        d = c.get(f"/feedback/{b4['id']}", headers=A).json()
        assert d["status"] == "fixed" and d["fixed_in"] == "1212-fb4" and d["comments"][-1]["body"] == "시험 화면 흰 화면 고침"
        assert c.get(f"/feedback/{i1['id']}", headers=A).json()["status"] == "done"
        # 관리자가 다시 '확인'으로 돌려도, 같은 커밋으로 다시 보내면 댓글이 또 달리지 않음
        c.put(f"/feedback/{b4['id']}/status", headers=A, json={"status": "seen"})
        out = c.post("/feedback/fixed", json={"commits": commits + [{"sha": "c0", "text": "옛 커밋"}], "build": "x"},
                     headers={"X-Feedback-Key": "secret-k"}).json()
        assert out == {"done": [], "skipped": [], "commits": 1}, out
        assert c.get(f"/feedback/{b4['id']}", headers=A).json()["status"] == "seen"
    finally:
        os.environ.pop("FEEDBACK_HOOK_KEY", None)

    # 12) 하루 글 수(예시 10). 관리자는 제한 없음
    c.put("/feedback/settings", headers=A, json={"on": True, "daily_limit": 2})
    assert c.post("/feedback", headers=S3, data={"kind": "idea", "title": "하나"}).status_code == 200
    r = c.post("/feedback", headers=S3, data={"kind": "idea", "title": "둘"}).json()
    assert r["detail"] == {"code": "feedback_limit", "limit": 2}, r
    c.put("/feedback/settings", headers=A, json={"on": True})

    # 13) 행정 권한: 받기 전에는 관리 못 함, 받으면 상태 바꾸기·새 문의 알림
    assert c.put(f"/feedback/{b1['id']}/status", headers=ST, json={"status": "seen"}).status_code == 403
    db.patch("users", {"id": f"eq.{stf}"}, {"permissions": {"manage_feedback": True}})
    assert sorted(feedback.managers()) == sorted([adm, stf])
    assert c.get("/feedback/on", headers=ST).json()["manage"] is True
    assert c.put(f"/feedback/{b1['id']}/status", headers=ST, json={"status": "answered"}).status_code == 200
    assert c.get("/feedback/settings", headers=ST).status_code == 403   # 설정은 시스템 관리자만

    # 14) 지우기: 확인 전 글은 쓴 사람이, 아니면 관리하는 사람만. 스크린샷도 지움
    b4 = c.post("/feedback", headers=S2, data={"kind": "bug", "title": "지울 글"},
                files=[("photos", ("a.jpg", _jpg(80, 60), "image/jpeg"))]).json()
    path = db.select("feedback_posts", {"id": f"eq.{b4['id']}"})[0]["photos"][0]
    assert c.delete(f"/feedback/{b4['id']}", headers=S3).status_code == 403
    assert c.delete(f"/feedback/{b4['id']}", headers=S2).json()["ok"]
    assert "photos/" + path not in db.FILES and not db.select("feedback_posts", {"id": f"eq.{b4['id']}"})

    # 15) 서버 오류 모으기: 500 응답을 주소·원인별로 센다 (번호·id 는 {id} 로)
    feedback.record_error("/results/123/pdf", "http 500")
    feedback.record_error("/results/456/pdf", "http 500")
    feedback.record_error("/analyze", "TimeoutError", "too slow")
    errs = c.get("/feedback-errors", headers=ST).json()["items"]
    assert errs[0] == {"path": "/results/{id}/pdf", "code": "http 500", "count": 2, "last_at": errs[0]["last_at"], "message": ""}, errs
    assert c.get("/feedback-errors", headers=S1).status_code == 403

    # 16) 주간 요약: 월요일 09:00 뒤 한 번만, 관리하는 사람에게
    sent.clear()
    mon = datetime(2026, 12, 14, 9, 5, tzinfo=KST).astimezone(timezone.utc)
    feedback._weekly(mon)
    feedback._weekly(mon + timedelta(hours=1))
    assert [x[0] for x in sent] == ["feedback_week"] and sent[0][1] == sorted([adm, stf]), sent
    assert sent[0][2]["ko"].startswith("지난 7일 새 문의") and sent[0][2]["vi"].startswith("Last 7 days"), sent[0]
    sent.clear()
    feedback._weekly(datetime(2026, 12, 15, 9, 5, tzinfo=KST))   # 화요일엔 안 보냄
    assert sent == []

    # 17) 다 고친 글의 스크린샷: 정한 날(예시 90일) 지나면 지움 (글은 남김)
    old = (datetime.now(timezone.utc) - timedelta(days=91)).isoformat()
    db.patch("feedback_posts", {"id": f"eq.{b1['id']}"}, {"closed_at": old})
    feedback._last["purge_day"] = ""
    feedback._purge(datetime.now(timezone.utc))
    row = db.select("feedback_posts", {"id": f"eq.{b1['id']}"})[0]
    assert row["photos"] == [] and row["photos_gone"] is True
    assert c.get(f"/feedback/{b1['id']}", headers=S1).json()["photos_gone"] is True

    print("feedback_check OK")


if __name__ == "__main__":
    main()
