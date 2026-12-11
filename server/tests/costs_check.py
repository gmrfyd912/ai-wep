"""관리자 비용 사용 화면 시험: 지난 기록 옮기기·쓸 때마다 적기(AI·받아쓰기·비드 인식)·일/월/연 누적·항목별 내역·
사람·과정별·요금표·고정비·무료 범위·예상·예산 알림·갑자기 많이 쓴 날 알림·엑셀·관리자만.
실행: python -m tests.costs_check"""
import io
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import accounts
import app as server
import costlog
import costs
import push
from tests import fake_db as db

KST = timezone(timedelta(hours=9))


class Usage:
    def __init__(self, i, o, cr=0):
        self.input_tokens, self.output_tokens, self.cache_read_input_tokens, self.cache_creation_input_tokens = i, o, cr, 0


class Resp:
    def __init__(self, model, i, o, cr=0):
        self.model, self.usage = model, Usage(i, o, cr)


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    costlog._ready = False
    costlog._buf.clear()
    sent = []
    push._send = lambda ids, kind, name="", data=None, force=False: sent.append((sorted(ids), kind, name, force)) or 1

    c = TestClient(server.app)
    for lid, role in (("admin", "admin"), ("t1", "teacher"), ("s1", "student")):
        db.insert_rows("users", {"login_id": lid, "login_key": lid, "name": lid, "role": role, "status": "active",
                                 "password_hash": accounts.hash_password("p")})
    uid = {u["login_id"]: u["id"] for u in db.TABLES["users"]}
    course = db.insert_rows("courses", {"name": "뉴딜 4기"})[0]["id"]
    db.insert_rows("user_courses", {"user_id": uid["s1"], "course_id": course})
    tok = lambda lid: {"Authorization": "Bearer " + c.post("/auth/login", json={"login_id": lid, "password": "p"}).json()["token"]}
    A, T1 = tok("admin"), tok("t1")

    # 관리자만
    assert c.get("/manage/costs", headers=T1).status_code == 403
    assert c.get("/manage/costs/settings", headers=T1).status_code == 403

    # 지난 기록: 지난달 수업 2시간, 어제 회의 1시간, 어제 리포트 1건(토큰), 사진 3장
    now = datetime.now(timezone.utc)
    today = now.astimezone(KST).date()
    yday = (now - timedelta(days=1))
    if today.day == 1:   # 매달 1일에는 '어제'가 지난달이라 아래 숫자가 달라진다 → 건너뜀
        print("costs_check SKIP (1일)")
        return
    last_month = (today.replace(day=1) - timedelta(days=1)).replace(day=15)
    lm_iso = datetime(last_month.year, last_month.month, 15, 3, tzinfo=timezone.utc).isoformat()
    db.insert_rows("lessons", {"teacher_id": uid["t1"], "course_id": course, "seconds": 7200, "started_at": lm_iso, "status": "ended"})
    db.insert_rows("lessons", {"teacher_id": uid["t1"], "course_id": None, "kind": "meeting", "seconds": 3600, "started_at": yday.isoformat(), "status": "ended"})
    sub = db.insert_rows("submissions", [{"user_id": uid["s1"], "created_at": yday.isoformat()} for _ in range(3)])
    db.insert_rows("reports", {"submission_id": sub[0]["id"], "lang": "ko", "model": "claude-haiku-5-5", "user_id": uid["s1"], "created_by": uid["s1"],
                               "input_tokens": 1_000_000, "output_tokens": 200_000, "created_at": yday.isoformat()})

    j = c.get("/manage/costs", headers=A).json()
    assert j["ready"] and j["since"] == today.isoformat(), j
    # 지난달 수업 2시간 = 0.24달러 = 348원
    jm = c.get("/manage/costs?tab=month&year=" + str(last_month.year), headers=A).json()
    lm = next(r for r in jm["rows"] if r["key"] == last_month.isoformat()[:7])
    assert lm["kinds"]["stt"] == 348 and lm["krw"] == 348, lm
    # 다시 불러도 두 번 옮기지 않는다
    costlog._ready = False
    c.get("/manage/costs", headers=A)
    assert sum(r["units"] for r in db.TABLES["usage_daily"] if r["kind"] == "stt") == 10800

    # 어제 내역: 회의 1시간 174원 + 리포트 (1M×0.1 + 0.2M×0.5 = 0.2달러 = 290원), 비드 인식 3장 0원(무료 범위)
    yk = yday.astimezone(KST).date().isoformat()
    d = c.get("/manage/costs/detail?key=" + yk, headers=A).json()
    kinds = {(i["kind"], i["model"]): i for i in d["items"]}
    assert kinds[("stt", "soniox-rt")]["krw"] == 174 and kinds[("stt", "soniox-rt")]["features"][0]["feature"] == "meeting", d
    assert kinds[("ai", "claude-haiku-5-5")]["krw"] == 290 and kinds[("ai", "claude-haiku-5-5")]["features"][0]["feature"] == "report"
    v = kinds[("vision", "roboflow")]
    assert v["calls"] == 3 and v["krw"] == 0 and v["exact"] is False
    assert d["total"] == 464 and d["before_since"] is (yk < today.isoformat())
    assert {u["name"]: u["krw"] for u in d["users"]} == {"s1": 290, "t1": 174}, d["users"]
    assert next(x for x in d["courses"] if x["name"] == "뉴딜 4기")["krw"] == 290
    assert d["per_person"] == 232

    # 쓸 때마다 적기: AI(기능·사람은 부른 쪽에서 알아냄), 받아쓰기, 비드 인식
    def tutor_like(user):
        costlog.ai(Resp("claude-sonnet-5-5", 100_000, 50_000, cr=1_000_000), feature="tutor")   # 0.2+0.5+캐시 0.2 = 0.9달러
    tutor_like({"id": uid["s1"], "role": "student"})
    costlog.stt(1800, "lesson", uid["t1"], course)     # 30분 = 0.06달러 = 87원
    costlog.vision()
    costlog.ai(Resp("claude-new-model", 10, 10), feature="tutor")   # 요금표에 없는 모델
    j = c.get("/manage/costs", headers=A).json()   # 볼 때 바로 저장된다
    t = next(r for r in j["rows"] if r["key"] == today.isoformat())
    assert t["kinds"]["ai"] == 1305 and t["kinds"]["stt"] == 87 and t["kinds"]["vision"] == 0, t
    assert j["summary"]["today"] == 1392 and j["unknown_models"] == ["claude-new-model"], j["summary"]
    row = next(r for r in db.TABLES["usage_daily"] if r["feature"] == "tutor" and r["model"] == "claude-sonnet-5-5")
    assert row["user_id"] == uid["s1"] and row["course_id"] == course and row["in_tok"] == 200_000, row
    # 같은 열쇠는 한 줄에 더해진다
    costlog.stt(1800, "lesson", uid["t1"], course)
    costlog.flush()
    rows = [r for r in db.TABLES["usage_daily"] if r["feature"] == "lesson" and r["day"] == today.isoformat()]
    assert len(rows) == 1 and rows[0]["units"] == 3600
    # 누적: 일별 목록의 오늘 누적 = 이번 달 합계
    j = c.get("/manage/costs", headers=A).json()
    assert j["rows"][0]["key"] == today.isoformat() and j["rows"][0]["cum"] == j["summary"]["month"]
    assert j["summary"]["forecast"] >= j["summary"]["month"]

    # 수업 듣기 글자 올리기 → 늘어난 초만큼만 적힌다
    les = db.insert_rows("lessons", {"teacher_id": uid["t1"], "course_id": course, "seconds": 100, "status": "live", "last_at": now.isoformat(),
                                     "started_at": now.isoformat(), "line_count": 0})[0]
    db.insert_rows("user_courses", {"user_id": uid["t1"], "course_id": course})
    r = c.post(f"/lessons/{les['id']}/lines", json={"seconds": 160, "lines": []}, headers=T1)
    assert r.status_code == 200, r.text
    costlog.flush()
    assert rows[0]["units"] == 3660, rows[0]

    # 설정: 환율·고정비·비드 인식 크레딧·예산
    s = c.get("/manage/costs/settings", headers=A).json()
    assert s["usd_krw"] == 1450 and s["admin_key"] is False
    assert c.put("/manage/costs/settings", json={**s, "usd_krw": 5}, headers=A).status_code == 400
    days_in = (today.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    s2 = {**s, "fixed": [{"name": "서버(Render)", "krw": days_in.day * 100}], "rf_credit_per_call": 5, "rf_free_credits": 10, "rf_credit_usd": 4,
          "prices": {**s["prices"], "claude-new-model": [1, 1]}}
    assert c.put("/manage/costs/settings", json=s2, headers=A).status_code == 200
    j = c.get("/manage/costs", headers=A).json()
    t = j["rows"][0]
    assert t["kinds"]["fixed"] == 100 and j["unknown_models"] == [], t   # 기록 시작일(오늘)부터 하루 100원
    # 비드 인식: 이번 달 4장 × 5크레딧 = 20, 무료 10을 넘은 절반만 돈 → 오늘 1장 = 5×4달러×0.5 = 10달러
    assert t["kinds"]["vision"] == 14500, t
    free = {f["key"]: f for f in j["free"]}
    assert free["vision"]["calls"] == 4 and free["vision"]["used"] == 20 and free["stt"]["meeting_s"] == (3600 if yk[:7] == today.isoformat()[:7] else 0)

    # 예산 알림: 80% → 100% 한 번씩만
    month_total = j["summary"]["month"]
    c.put("/manage/costs/settings", json={**s2, "budget_krw": int(month_total / 0.9)}, headers=A)
    assert costs.check_alerts(force=True) == [("cost_budget", "80%")]
    assert costs.check_alerts(force=True) == []
    c.put("/manage/costs/settings", json={**s2, "budget_krw": month_total - 10}, headers=A)
    assert costs.check_alerts(force=True) == [("cost_budget", "100%")]
    import time
    time.sleep(0.2)
    assert sent[0] == ([uid["admin"]], "cost_budget", "80%", True), sent
    assert c.get("/manage/costs", headers=A).json()["summary"]["budget_pct"] >= 100

    # 갑자기 많이 쓴 날: 지난 3일 평균(하루 받아쓰기 10분씩)의 3배를 넘으면 한 번
    for n in (2, 3, 4):
        db.insert_rows("usage_daily", {"day": (today - timedelta(days=n)).isoformat(), "kind": "stt", "model": "soniox-rt", "feature": "lesson",
                                       "user_id": "", "course_id": "", "calls": 0, "in_tok": 0, "out_tok": 0, "units": 600})
    db.TABLES["usage_daily"] = [r for r in db.TABLES["usage_daily"] if r["day"] != yk]   # 어제 값은 빼고 견준다
    got = costs.check_alerts(force=True)
    assert len(got) == 1 and got[0][0] == "cost_spike" and int(got[0][1]) >= 3, got
    assert costs.check_alerts(force=True) == []

    # 엑셀
    r = c.post("/manage/costs/links", headers=A)
    assert r.status_code == 200 and r.json()["name"].endswith(".xlsx"), r.text
    f = c.get(r.json()["path"])
    assert f.status_code == 200 and "spreadsheetml" in f.headers["content-type"]
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(f.content))
    assert wb.sheetnames == ["월별", "일별", "항목별"] and wb["항목별"].max_row > 4

    # 매달 1일 지난달 요약 알림: 총액·전달과 견주기·예산·많이 쓴 곳, 한 번만, 끄면 안 보냄, 1일 09:00 전·8일 뒤엔 안 보냄
    lm_key = last_month.isoformat()[:7]
    sm = costs.monthly_summary(lm_key)
    assert sm["total"] == 348 and sm["prev"] is None and sm["top"] == [("stt", 348)], sm
    db.insert_rows("usage_monthly", {"month": costs._prev_month(lm_key), "kind": "stt", "model": "soniox-rt", "feature": "lesson",
                                     "calls": 0, "in_tok": 0, "out_tok": 0, "units": 3600})   # 그 전달 1시간 = 174원
    sm = costs.monthly_summary(lm_key)
    assert sm["prev"] == 174 and sm["budget_pct"] == round(348 / sm["budget_krw"] * 100), sm
    ko = costs.monthly_text(sm)
    m, pm = last_month.month, int(costs._prev_month(lm_key)[5:7])
    assert ko.startswith(f"{m}월에 348원 썼어요. {pm}월보다 174원(100%) 늘었어요. 예산 ") and ko.endswith("많이 쓴 곳: 받아쓰기 348원"), ko
    assert "Down ₩100 (50%)" in costs.monthly_text({**sm, "total": 100, "prev": 200}, "en")
    assert all(costs.monthly_text(sm, lang) for lang in push.LANGS) and set(costs.MONTHLY_TEXT) == set(push.LANGS) == set(push.TEXT["cost_month"])
    first = datetime(today.year, today.month, 1, tzinfo=KST)
    sent.clear()
    assert costs.maybe_monthly(first.replace(hour=8, minute=59)) is False       # 1일 09:00 전
    assert costs.maybe_monthly(first.replace(day=8, hour=10)) is False          # 8일 뒤
    assert costs.maybe_monthly(first.replace(hour=9, minute=5)) is True
    time.sleep(0.3)
    assert len(sent) == 1 and sent[0][:2] == ([uid["admin"]], "cost_month") and sent[0][2]["ko"] == ko and sent[0][3] is True, sent
    assert costs.maybe_monthly(first.replace(day=2, hour=10)) is False          # 한 번만
    db.TABLES["app_settings"] = [r for r in db.TABLES["app_settings"] if r["key"] != "cost_monthly_sent"]
    c.put("/manage/costs/settings", json={**s2, "monthly_on": False}, headers=A)
    assert costs.maybe_monthly(first.replace(day=3, hour=10)) is True           # 1일에 서버가 쉬었어도 7일까지는 본다
    time.sleep(0.3)
    assert len(sent) == 1 and costs.accounts._setting("cost_monthly_sent", {}) == {"month": lm_key}   # 꺼 두면 안 보낸다
    # 지금 받아 보기: 누른 관리자에게만, 화면에 같은 글
    assert c.post("/manage/costs/monthly-test", headers=T1).status_code == 403
    r = c.post("/manage/costs/monthly-test?lang=en", headers=A).json()
    assert r["month"] == lm_key and r["text"].startswith(f"Month {m}: ₩348 spent.") and len(sent) == 2, r

    # 실제 청구액: 관리자용 열쇠가 없으면 안내만
    assert c.get("/manage/costs/actual", headers=A).json()["configured"] is False
    print("costs_check OK")


if __name__ == "__main__":
    main()
