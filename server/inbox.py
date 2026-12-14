"""홈 맨 위 "확인할 일" (박사 요청 2026-12-05).

누가 어떤 일을 하면 그 일을 봐야 하는 사람의 홈 화면 맨 위에 한 줄씩 쌓인다. 누르면 그 화면으로 가고, 확인(누르기)해야 없어진다.
- 교육생: 보관했다 올린 실습 사진의 분석이 끝났다(photo_done), 수업 요약(복습 문제 포함)이 왔다, 선생님의 보충 설명이 왔다, 선생님이 내 복습 문제 답을 채점했다, 돌발 OX 결과가 나왔다
- 교사: 복습 문제에 채점할 답이 생겼다, 교육생이 복습 문제가 이상하다고 알렸다, 우리 반에 가입 신청이 왔다, 우리 반 교육생이 실습 사진을 올렸다, 우리 반 교육생이 출석 받은 날 2일 연속 결석했다(absent_streak), 끝난 수업의 자막에 "모르겠어요" 표시가 새로 생겼다
- 선급 시험: 시험이 며칠 안 남았는데 준비 상태가 '도움 필요'인 교육생(cert_help, 교사) · 시험 결과가 나왔다(cert_result, 교육생)
- 공지·일정 게시판: 나에게 새 공지가 올라왔다(notice, 공지를 열거나 중요 공지 [확인했어요]를 누르면 없어짐)
- 관리자: 가입 신청이 왔다, 오늘 AI 학습 사진 사용에 동의하지 않은(끈) 사람이 있다(ai_optout, 하루 한 번 묶음), 웰디의 답이 이상하다는 신고가 왔다, 자료 백업(또는 되살리기 시험)이 실패했다 (tools/backup/backup.py 가 직접 쌓음)
같은 일(사람·종류·대상이 같음)은 한 줄만 둔다: 이미 있으면 다시 안 본 것으로 되돌리고 맨 위로 올린다.
쌓는 쪽은 inbox.add(...) 만 부르면 된다. 실패해도(표가 아직 없어도) 원래 하던 일은 그대로 된다.
"""
import re
import threading
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel

import accounts
import store

router = APIRouter()
ID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
KINDS = ("lesson_summary", "lesson_note", "quiz_scored", "quiz_pending", "quiz_report", "signup", "tutor_report",
         "practice_photo", "ox_result", "late_mark", "backup_failed", "purge_soon", "photo_done",
         "absent_streak", "safety_open_miss", "safety_close_miss", "safety_ppe_missing", "safety_report", "cert_help", "cert_result", "notice",
         "feedback_new", "feedback_update", "ai_optout")
SHOW_MAX = 100     # 한 번에 보여 줄 줄 수 (예시 값)
KEEP_DAYS = 30     # 이보다 오래된 줄은 안 보여 준다 (예시 값)


def _now():
    return datetime.now(timezone.utc)


def _add(user_ids, kind, ref, name, data):
    now = _now().isoformat()
    rows = [{"user_id": u, "kind": kind, "ref_id": str(ref), "name": str(name or "")[:200], "data": data or {},
             "created_at": now, "seen_at": None} for u in sorted({str(u) for u in user_ids if u})]
    if rows:
        store.upsert("inbox_items", rows, on_conflict="user_id,kind,ref_id")


def add(user_ids, kind, ref, name="", data=None, wait=False):
    """확인할 일을 쌓는다. 뒤에서 한다 (부른 쪽을 기다리게 하지 않고, 실패해도 예외를 내지 않는다)."""
    if kind not in KINDS:
        return

    def work():
        try:
            _add(user_ids, kind, ref, name, data)
        except Exception as e:  # noqa: BLE001
            print("[inbox] 쌓기 실패", str(e)[:150], flush=True)
    if wait:
        work()
    else:
        threading.Thread(target=work, daemon=True).start()


def teachers_of(course_id):
    """그 반의 교사들."""
    import manage
    _, teachers = manage._students_of(course_id)
    return [t["id"] for t in teachers]


def teachers_of_student(user_id):
    """그 교육생이 속한 반들의 교사들."""
    import manage
    out = []
    for cid in manage.course_ids_of(user_id):
        out += teachers_of(cid)
    return out


def admins():
    return [u["id"] for u in store.select("users", {"role": "eq.admin", "status": "eq.active", "select": "id"})]


@router.get("/inbox")
def my_inbox(user=Depends(accounts.current_user)):
    """내가 아직 확인하지 않은 일 (새 것부터). count = 모두 몇 개인지."""
    try:
        rows = store.select("inbox_items", {"user_id": f"eq.{user['id']}", "seen_at": "is.null",
                                            "created_at": f"gte.{(_now() - timedelta(days=KEEP_DAYS)).isoformat()}",
                                            "select": "id,kind,ref_id,name,data,created_at", "order": "created_at.desc", "limit": "100"})
    except Exception as e:  # noqa: BLE001
        print("[inbox] 읽기 실패", str(e)[:150], flush=True)
        rows = []
    rows = [r for r in rows if r.get("kind") in KINDS]
    return {"count": len(rows), "items": [{"id": r["id"], "kind": r["kind"], "ref_id": r.get("ref_id"), "name": r.get("name") or "",
                                           "data": r.get("data") or {}, "created_at": r.get("created_at")} for r in rows[:SHOW_MAX]]}


class SeenBody(BaseModel):
    ids: list[str] = []


@router.post("/inbox/seen")
def seen_some(body: SeenBody, user=Depends(accounts.current_user)):
    """고른 것만 확인함으로 한다 (내 것만)."""
    ids = [i for i in dict.fromkeys(body.ids) if ID_RE.match(i)][:SHOW_MAX]
    if ids:
        store.patch("inbox_items", {"id": f"in.({','.join(ids)})", "user_id": f"eq.{user['id']}"}, {"seen_at": _now().isoformat()})
    return {"ok": True, "count": len(ids)}


@router.post("/inbox/{item_id}/seen")
def seen(item_id: str, user=Depends(accounts.current_user)):
    """확인함: 홈에서 없어진다."""
    store.patch("inbox_items", {"id": f"eq.{item_id}", "user_id": f"eq.{user['id']}"}, {"seen_at": _now().isoformat()})
    return {"ok": True}


@router.post("/inbox/seen-all")
def seen_all(user=Depends(accounts.current_user)):
    store.patch("inbox_items", {"user_id": f"eq.{user['id']}", "seen_at": "is.null"}, {"seen_at": _now().isoformat()})
    return {"ok": True}
