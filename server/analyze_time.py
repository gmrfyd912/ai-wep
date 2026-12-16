"""사진 분석에 걸린 시간 (박사 요청 2026-12-11).

기록의 result.timing 에 둔다 (새 SQL 없음):
  {"server": {"save_photo": ms, "marker": ms, ...}, "server_ms": 서버 안에서 걸린 시간,
   "wake_ms": 서버 깨우기, "upload_ms": 사진 올리기, "total_ms": [분석 시작]부터 결과까지, "queued": 보낼 사진함으로 올린 사진}
server·server_ms 는 서버가 분석하면서 재고, 나머지는 분석이 끝난 뒤 앱이 알려 준다 (서버는 깨우기·올리기 시간을 알 수 없다).
- 결과 화면: 다시 열어도 "분석 시간 총 N초"와 단계별 시간
- 사진 올리기 화면: 평소 걸리는 시간 (평소보다 오래 걸리면 이유 안내)
- 관리자 화면: 단계별 평균·느린 단계
"""
import statistics
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

import accounts
import mem_log
import store

router = APIRouter()

SERVER_STAGES = ("save_photo", "marker", "roboflow", "measure", "back", "fillet", "save_result")
STAGES = ("wake", "upload") + SERVER_STAGES
MAX_MS = 15 * 60 * 1000   # 이보다 큰 값은 잘못 잰 것으로 보고 받지 않는다
RECENT = 200              # 평균을 낼 때 보는 최근 기록 수
USUAL_MIN = 5             # 이만큼은 쌓여야 '평소'를 말한다
USUAL_TTL = 600           # 평소 값은 10분마다 다시 계산


class Recorder:
    """서버 안 단계가 바뀔 때마다 시각을 적는다. 같은 단계가 다시 오면(이면 분석 중 등) 앞의 것에 더한다."""

    def __init__(self):
        self.t0 = time.time()
        self.cur = None
        self.at = self.t0
        self.ms = {}
        self.mem = mem_log.Meter()   # 단계별 서버 메모리 (재 보기 기간에만)

    def stage(self, name):
        now = time.time()
        if self.cur:
            self.ms[self.cur] = self.ms.get(self.cur, 0) + int((now - self.at) * 1000)
            self.mem.stage_end(self.cur)
        self.cur = name if name in SERVER_STAGES else None
        self.at = now

    def result(self):
        self.stage(None)
        out = {"server": dict(self.ms), "server_ms": int((time.time() - self.t0) * 1000)}
        mem = self.mem.result()
        if mem:
            out["mem"] = mem
        return out


def _ms(v):
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= MAX_MS else None


def stage_ms(timing):
    """단계 이름 → ms. 재지 못한 단계는 뺀다."""
    if not isinstance(timing, dict):
        return {}
    out = {}
    for k in ("wake", "upload"):
        v = _ms(timing.get(f"{k}_ms"))
        if v is not None:
            out[k] = v
    srv = timing.get("server") if isinstance(timing.get("server"), dict) else {}
    for k in SERVER_STAGES:
        v = _ms(srv.get(k))
        if v is not None:
            out[k] = v
    return out


class TimingBody(BaseModel):
    wake_ms: int = 0
    upload_ms: int = 0
    total_ms: int = 0
    queued: bool = False


def _save(sid, user, body):
    row = store.get(sid)
    if not row or row.get("user_id") != user["id"]:
        raise HTTPException(404, {"code": "not_found"})
    res = row.get("result")
    if not isinstance(res, dict):
        return {"ok": False}
    timing = dict(res.get("timing") or {})
    if _ms(timing.get("total_ms")) is not None:   # 처음 잰 값만 남긴다 (다시 보내도 안 바뀜)
        return {"ok": True, "timing": timing}
    total = _ms(body.total_ms)
    if not total:
        raise HTTPException(400, {"code": "bad_timing"})
    timing.update(wake_ms=_ms(body.wake_ms) or 0, upload_ms=_ms(body.upload_ms) or 0, total_ms=total)
    if body.queued:
        timing["queued"] = True
    store.update(sid, {"result": {**res, "timing": timing}})
    _usual_cache["at"] = 0
    return {"ok": True, "timing": timing}


@router.post("/submissions/{sid}/timing")
async def save_timing(sid: str, body: TimingBody, user=Depends(accounts.current_user)):
    """분석이 끝난 뒤 앱이 알려 주는 시간 (서버 깨우기·사진 올리기·전체). 내 기록에만, 한 번만."""
    return await run_in_threadpool(_save, sid, user, body)


def _recent():
    """최근 기록 가운데 전체 시간이 적힌 것. [{id, created_at, timing}]"""
    rows = store.select("submissions", {"select": "id,created_at,timing:result->timing",
                                        "order": "created_at.desc", "limit": str(RECENT)})
    # 같은 사진이라 저장된 결과를 다시 쓴 분석(photo_reuse.py)은 분석을 하지 않아 빠르므로 빼고 본다
    return [r for r in rows if isinstance(r.get("timing"), dict) and _ms(r["timing"].get("total_ms"))
            and not r["timing"].get("reused")]


_usual_cache = {"at": 0.0, "value": None}


def usual():
    """평소 걸리는 시간(초): 최근 기록의 가운데값. 아직 적게 쌓였으면 None.
    보낼 사진함으로 올라간 사진은 뺀다 (기다린 사진이라 평소와 다름)."""
    now = time.time()
    if now - _usual_cache["at"] < USUAL_TTL:
        return _usual_cache["value"]
    value = None
    try:
        rows = [r["timing"] for r in _recent() if not r["timing"].get("queued")]
        if len(rows) >= USUAL_MIN:
            stages = {}
            for k in STAGES:
                vals = [m[k] for m in map(stage_ms, rows) if k in m]
                if vals:
                    stages[k] = round(statistics.median(vals) / 1000, 1)
            value = {"total_s": round(statistics.median(t["total_ms"] for t in rows) / 1000), "stages": stages, "n": len(rows)}
    except Exception as e:  # noqa: BLE001 - 평소 값이 없어도 사진 올리기는 된다
        print("[analyze_time] 평소 시간 계산 실패", str(e)[:150], flush=True)
    _usual_cache.update(at=now, value=value)
    return value


def _stat(vals):
    return {"n": len(vals), "avg_ms": round(sum(vals) / len(vals)), "median_ms": round(statistics.median(vals)), "max_ms": max(vals)}


def stats():
    rows = _recent()
    if not rows:
        return {"n": 0, "recent": RECENT, "total": None, "stages": [], "slowest": None, "slow": []}
    per = [stage_ms(r["timing"]) for r in rows]
    stages = []
    for k in STAGES:
        vals = [m[k] for m in per if k in m]
        if vals:
            stages.append({"stage": k, **_stat(vals)})
    slowest = max(stages, key=lambda s: s["avg_ms"])["stage"] if stages else None
    slow = []
    for r, m in sorted(zip(rows, per), key=lambda x: -x[0]["timing"]["total_ms"])[:10]:
        slow.append({"id": r["id"], "created_at": r.get("created_at"), "total_ms": r["timing"]["total_ms"],
                     "queued": bool(r["timing"].get("queued")), "stage": max(m, key=m.get) if m else None,
                     "stage_ms": max(m.values()) if m else None})
    return {"n": len(rows), "recent": RECENT, "total": _stat([r["timing"]["total_ms"] for r in rows]),
            "stages": stages, "slowest": slowest, "slow": slow,
            "from": rows[-1].get("created_at"), "to": rows[0].get("created_at")}


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        raise HTTPException(403, {"code": "forbidden"})
    return user


@router.get("/admin/analyze-time")
def get_stats(user=Depends(_need_admin)):
    """관리자: 최근 분석의 단계별 평균·가운데·가장 긴 시간과 오래 걸린 분석 10건
    + 같은 사진 결과 다시 쓰기 (스위치·지금 모델·분석 버전·다시 쓴 횟수)."""
    import photo_reuse
    return {**stats(), "reuse": photo_reuse.stats()}
