"""같은 사진은 같은 결과 (사진 지문, 박사 승인 2026-12-12).

같은 사진이 다시 들어오면 비드 인식(Roboflow)을 다시 부르지 않고 저장해 둔 결과를 그대로 쓴다.
- 점수가 언제나 같다 (AI 가 같은 사진을 볼 때마다 윤곽을 조금씩 다르게 잡아 점수가 흔들리던 문제).
- 비드 인식 비용·윤곽 검토(Claude) 비용을 아끼고, 분석이 바로 끝난다.

지문: 서버가 읽은 사진의 화소 전체를 SHA-256 으로 (파일 안의 촬영 정보가 달라도 화소가 같으면 같은 사진).
열쇠: 지문 + 비드 인식 모델 + 분석 버전(엔진 버전 + 분석 설정 값) + 분석 조건(배관 외경·필렛·레이저 쇳조각·윤곽 검토).
그래서 모델을 바꾸거나 엔진을 고치거나 설정을 바꾸면 저절로 새로 분석한다.

누구의 결과를 다시 쓰나: 모든 사람이 함께 쓴다 (같은 사진이면 누가 올려도 측정값은 같으니까).
대신 다시 쓴 결과는 언제나 올린 사람의 새 기록으로 따로 저장한다: 사진·확인 그림도 그 사람 몫으로 복사한다.
그래서 처음 올린 사람이 기록을 지워도 다시 쓴 사람의 기록은 그대로이고, 처음 기록의 주인·번호는 화면에 나오지 않는다.
(처음 기록이 지워지면 지문 표의 줄도 함께 지워진다 — SQL step56 의 on delete cascade.)

표: analysis_cache (SQL step56). 표가 아직 없으면 그냥 지금처럼 매번 새로 분석한다.

다른 교육생과 같은 사진 (박사 승인 2026-12-12): 같은 지문의 사진을 다른 교육생이 먼저 올렸으면
결과에 same_photo {"others": 사람 수, "first_at": 처음 올라온 때} 를 남긴다. 교사·관리자 화면에만 작게 보인다.
(평가 사진을 베꼈는지 볼 때 참고. 다른 교육생의 이름·기록 번호는 남기지 않는다.)
모델·분석 버전과 관계없이 지문만 본다. 스위치를 꺼도 지문 표에는 계속 남겨서 이 표시는 계속 된다.
관리자 스위치: app_settings 'analysis_reuse' {"on": true|false} (기본 켬). 분석 시간 화면에서 켜고 끈다.
"""
import dataclasses
import hashlib
import json
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import admin_settings
import outline_review
import store
from engine.analyze import ENGINE_VERSION
from engine.config import Config

router = APIRouter()
TABLE = "analysis_cache"
SETTING = "analysis_reuse"
SETTING_TTL = 60          # 스위치 값을 이만큼(초) 기억
# 이 상태로 끝난 분석만 저장한다 (인터넷·키 오류처럼 다시 하면 달라질 수 있는 실패는 저장하지 않음)
KEEP_STATUS = ("ok", "no_bead")
# 결과 안에서 사진 분석 자체가 아닌 값 (기록마다 다름) — 다시 쓸 때 빼고 복사한다
NOT_RESULT = ("timing", "back", "fingerprint", "fillet")   # 필렛은 렌즈 정보에 따라 달라서 매번 새로

_switch = {"at": 0.0, "on": True}


def enabled():
    now = time.time()
    if now - _switch["at"] < SETTING_TTL:
        return _switch["on"]
    on = True
    try:
        v = store.get_setting(SETTING)
        if isinstance(v, dict) and "on" in v:
            on = bool(v["on"])
    except Exception as e:  # noqa: BLE001 - 설정을 못 읽으면 기본(켬)
        print("[reuse] 설정 읽기 실패", str(e)[:150], flush=True)
    _switch.update(at=now, on=on)
    return on


def photo_hash(img):
    """사진 지문: 화소 전체의 SHA-256 (크기 포함). 사진을 복사하지 않고 바로 계산한다."""
    h = hashlib.sha256(f"{img.shape}|{img.dtype}|".encode())
    h.update(img.data if img.flags["C_CONTIGUOUS"] else img.tobytes())
    return h.hexdigest()


def _settings_mark(cfg):
    """분석 설정 값(마커 크기·검사 기준 거리 등)의 짧은 지문. 값이 바뀌면 분석 버전이 달라진다."""
    raw = json.dumps(dataclasses.asdict(cfg), sort_keys=True, default=str)
    return hashlib.sha256(raw.encode()).hexdigest()[:8]


def versions(cfg=None):
    """지금 서버의 비드 인식 모델과 분석 버전."""
    cfg = cfg or Config()
    return {"vision_model": cfg.roboflow_model, "analysis_version": f"{ENGINE_VERSION}+{_settings_mark(cfg)}"}


def make_key(phash, od, fillet, laser, cfg=None):
    """열쇠 (지문 + 모델 + 분석 버전 + 분석 조건). 정면·이면은 AI 모델이 다르면(engine.config.for_side) 열쇠도 다르다."""
    v = versions(cfg)
    mode = admin_settings.outline_mode()
    opts = {
        "od": od,
        "fillet": bool(fillet),
        "laser": (laser or {}).get("block_mm"),
        "outline": None if mode == "off" else outline_review.model_name(),
    }
    raw = json.dumps({"photo": phash, **v, "opts": opts}, sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest(), v


def _source_result(row, side):
    """처음 기록에서 그 면의 결과와 확인 그림 경로."""
    res = row.get("result") if isinstance(row.get("result"), dict) else None
    if not res:
        return None, None, None
    if side == "back":
        back = res.get("back") if isinstance(res.get("back"), dict) else {}
        r = back.get("result") if isinstance(back.get("result"), dict) else None
        return r, back.get("check_path"), None
    return res, row.get("check_path"), row.get("check_thumb_path")


def find(key):
    """저장된 결과 찾기. 없거나 표가 없으면 None. {"row": 지문 표 줄, "src": 처음 기록}"""
    if not enabled():
        return None
    try:
        rows = store.select(TABLE, {"key": f"eq.{key}", "select": "*", "limit": "1"})
        if not rows:
            return None
        src = store.select("submissions", {"id": f"eq.{rows[0]['submission_id']}", "select": "*", "limit": "1"})
    except Exception as e:  # noqa: BLE001 - 표가 없거나(SQL 전) 읽기 실패: 새로 분석
        print("[reuse] 찾기 실패", str(e)[:150], flush=True)
        return None
    if not src:
        return None
    res, _, _ = _source_result(src[0], rows[0].get("side") or "front")
    if not res or res.get("status") not in KEEP_STATUS:
        return None
    return {"row": rows[0], "src": src[0]}


def reuse(hit, user_id, dest_check, dest_check_thumb=None):
    """저장된 결과를 새 기록 몫으로: 결과 복사 + 확인 그림 복사. 그림 복사가 실패하면 None (새로 분석).
    반환: (결과, 확인 그림 경로, 작은 확인 그림 경로)"""
    row, src = hit["row"], hit["src"]
    side = row.get("side") or "front"
    res, check, check_thumb = _source_result(src, side)
    out = json.loads(json.dumps({k: v for k, v in res.items() if k not in NOT_RESULT}))
    try:
        got_check = got_thumb = None
        if check:
            store.copy("results", check, dest_check)
            got_check = dest_check
        if check_thumb and dest_check_thumb:
            try:
                store.copy("results", check_thumb, dest_check_thumb)
                got_thumb = dest_check_thumb
            except Exception as e:  # noqa: BLE001 - 작은 그림은 없어도 된다 (나중에 다시 만든다)
                print("[reuse] 작은 확인 그림 복사 실패", str(e)[:150], flush=True)
    except Exception as e:  # noqa: BLE001
        print("[reuse] 확인 그림 복사 실패 → 새로 분석", str(e)[:150], flush=True)
        return None
    _count_hit(row)
    out["fingerprint"] = {
        "photo_hash": row.get("photo_hash"),
        "vision_model": row.get("vision_model"),
        "analysis_version": row.get("analysis_version"),
        "reused": True,
        "from": src.get("id"),                       # 관리자만 본다 (app.py 에서 다른 사람에게는 뺀다)
        "other_user": src.get("user_id") != user_id,   # 다른 사람이 먼저 올린 사진인지 (화면에는 아직 안 씀)
        "saved_calls": int(row.get("vision_calls") or 0),
    }
    return out, got_check, got_thumb


def _count_hit(row):
    try:
        store.patch(TABLE, {"key": f"eq.{row['key']}"},
                    {"hits": int(row.get("hits") or 0) + 1, "last_hit_at": datetime.now(timezone.utc).isoformat()})
    except Exception as e:  # noqa: BLE001
        print("[reuse] 횟수 적기 실패", str(e)[:150], flush=True)


def mark(res, phash, v):
    """새로 분석한 결과에 지문·모델·분석 버전을 남긴다."""
    res["fingerprint"] = {"photo_hash": phash, **v, "reused": False}


def remember(key, phash, v, sid, side, res):
    """새로 분석한 결과를 지문 표에 남긴다 (같은 열쇠가 이미 있으면 그대로 둔다)."""
    if res.get("status") not in KEEP_STATUS:   # 스위치가 꺼져 있어도 남긴다 (같은 사진 표시용)
        return
    if (res.get("detections") or {}).get("second_model") == "failed":   # 2차 모델이 잠깐 답을 못 한 '비드 못 찾음'은 다음에 다시
        return
    rv = res.get("outline_review")
    if isinstance(rv, dict) and rv.get("status") == "failed" and rv.get("error") not in ("ai_not_configured", "no_image"):
        return   # 윤곽 검토가 잠깐(인터넷 등) 실패한 결과는 다음에 다시 해 보게 남기지 않는다
    try:
        store.upsert(TABLE, {"key": key, "submission_id": sid, "side": side, "photo_hash": phash, **v,
                             "vision_calls": int((res.get("detections") or {}).get("vision_calls") or 0)},
                     "key", ignore=True)
    except Exception as e:  # noqa: BLE001 - 표가 없으면(SQL 전) 그냥 넘어간다
        print("[reuse] 남기기 실패", str(e)[:150], flush=True)


def same_photo(phash, user_id):
    """같은 지문의 사진을 먼저 올린 다른 교육생이 있으면 {"others": 사람 수, "first_at": 처음 올라온 때}, 없으면 None."""
    if not phash:
        return None
    try:
        rows = store.select(TABLE, {"photo_hash": f"eq.{phash}", "select": "submission_id", "limit": "200"})
        ids = sorted({r["submission_id"] for r in rows if r.get("submission_id")})
        if not ids:
            return None
        subs = store.select("submissions", {"id": f"in.({','.join(ids)})", "select": "user_id,created_at"})
        subs = [r for r in subs if r.get("user_id") and r["user_id"] != user_id]
        if not subs:
            return None
        users = store.select("users", {"id": f"in.({','.join(sorted({r['user_id'] for r in subs}))})",
                                       "select": "id,role"})
    except Exception as e:  # noqa: BLE001 - 표가 없거나 읽기 실패: 표시하지 않는다
        print("[reuse] 같은 사진 찾기 실패", str(e)[:150], flush=True)
        return None
    students = {u["id"] for u in users if u.get("role") == "student"}
    subs = [r for r in subs if r["user_id"] in students]
    if not subs:
        return None
    return {"others": len({r["user_id"] for r in subs}), "first_at": min(str(r.get("created_at") or "") for r in subs) or None}


def for_viewer(res, user):
    """다른 사람 기록 번호는 관리자에게만. 교육생에게는 '저장된 결과인지'만."""
    fp = res.get("fingerprint") if isinstance(res, dict) else None
    if not isinstance(fp, dict):
        return res
    role = (user or {}).get("role")
    if role == "admin":
        return res
    keep = {k: v for k, v in fp.items() if k not in ("from", "other_user")}
    if role in (None, "student"):
        keep = {"reused": bool(fp.get("reused"))}
    return {**res, "fingerprint": keep}


def stats():
    """관리자 분석 시간 화면: 스위치, 지금 모델·분석 버전, 저장된 사진 수, 다시 쓴 횟수, 아낀 비드 인식 횟수."""
    out = {"on": enabled(), **versions(), "ready": True, "photos": 0, "hits": 0, "saved_calls": 0}
    try:
        rows = store.select_all(TABLE, {"select": "hits,vision_calls", "order": "key.asc"})
    except Exception as e:  # noqa: BLE001 - 표가 없음 (SQL step56 전)
        print("[reuse] 통계 실패", str(e)[:150], flush=True)
        out["ready"] = False
        return out
    out["photos"] = len(rows)
    out["hits"] = sum(int(r.get("hits") or 0) for r in rows)
    out["saved_calls"] = sum(int(r.get("hits") or 0) * int(r.get("vision_calls") or 0) for r in rows)
    return out


class SwitchBody(BaseModel):
    on: bool


@router.put("/admin/analysis-reuse")
def put_switch(body: SwitchBody, user=Depends(accounts.current_user)):
    """관리자: 같은 사진 결과 다시 쓰기 켜기/끄기."""
    if user["role"] != "admin":
        raise HTTPException(403, {"code": "forbidden"})
    admin_settings._save_setting(SETTING, {"on": body.on})
    _switch.update(at=time.time(), on=body.on)
    return stats()
