"""문제 은행 한 바퀴 시험: 게임 안 문제(대원 훈련 등)는 은행을 다 돌기 전엔 같은 문제가 안 나오고,
한 바퀴 뒤에는 종류를 가리지 않고 오래전에 낸 문제부터 다시 나온다.
실행: python -m tests.quizlap_check"""
import uuid
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient
import accounts, app as server, game
from tests import fake_db as db
from tests.textbook_check import H
NOW=[datetime(2026,12,1,1,0,tzinfo=timezone.utc)]


def main():
    db.install()
    db.SETTINGS["signup"] = {"avatar_required": False}
    game._now = lambda: NOW[0]
    c = TestClient(server.app)
    u = db.insert_rows("users", {"login_id": "s1", "login_key": "s1", "name": "s1", "role": "student", "status": "active",
                                 "password_hash": accounts.hash_password("p")})[0]
    S = H(c.post("/auth/login", json={"login_id": "s1", "password": "p"}).json()["token"])
    uid = u["id"]
    bid = db.insert_rows("textbooks", {"title": "교재", "pages": 9, "page_offset": 0, "toc": [], "is_current": True,
                                       "status": "ready", "show_students": True, "use_for_ai": True})[0]["id"]
    NO, NM = 20, 30
    for i in range(NO):
        db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": "0-0", "unit_title": "1", "kind": "ox", "question": f"OX {i}",
                                          "choices": ["O", "X"], "answer": 0, "status": "active", "translations": {}})
    for i in range(NM):
        db.insert_rows("quiz_questions", {"book_id": bid, "unit_key": "0-0", "unit_title": "1", "kind": "mc", "question": f"MC {i}",
                                          "choices": ["a", "b", "c", "d"], "answer": 2, "status": "active", "translations": {}})
    c.get("/game/state", headers=S)
    db.insert_rows("game_buildings", {"id": str(uuid.uuid4()), "user_id": uid, "type": "trainhall", "level": 3, "x": 0, "y": 10,
                                      "collected_at": "2026-11-30T00:00:00+00:00"})
    last, gaps, kinds_late = {}, [], set()
    rounds = 60   # 문제 3개씩 60판 = 180문제 → 문제 은행 50개를 세 바퀴 넘게
    for rnd in range(rounds):
        NOW[0] += timedelta(minutes=5)
        t = c.post("/game/crew/train/start", headers=S, json={"lang": "ko"}).json()
        assert len(t["questions"]) == 3, t
        for q in t["questions"]:
            if q["id"] in last:
                gaps.append(rnd - last[q["id"]])
            last[q["id"]] = rnd
            if rnd >= 40:
                kinds_late.add(q["kind"])
        game._supply_open.clear()   # 서버가 잠들었다 깨어나도(메모리 지워짐) 같아야 함
        c.post("/game/crew/train/submit", headers=S, json={"id": t["id"], "answers": {q["id"]: 0 for q in t["questions"]}})
    lap = (NO + NM) // 3
    # 문제 은행을 한 바퀴 다 돌기 전에는 같은 문제가 다시 나오지 않음
    assert len(last) == NO + NM, len(last)
    assert min(gaps) >= lap, (min(gaps), lap)
    # 한 바퀴 돈 뒤에도 OX 만 도는 게 아니라 객관식도 다시 나옴 (박사 확인 2026-11-29)
    assert kinds_late == {"ox", "mc"}, kinds_late
    print("quizlap_check OK", min(gaps), lap)


if __name__ == "__main__":
    main()
