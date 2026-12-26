"""3단계 분석 서버: 앱에서 사진을 받아 엔진으로 분석하고 Supabase에 저장한다.

환경 변수 (Render 설정 화면에 넣는다. 코드·채팅에는 절대 넣지 않는다):
  SUPABASE_URL         예: https://xxxx.supabase.co
  SUPABASE_SECRET_KEY  Supabase 서버용 비밀 키 (sb_secret_... 또는 예전 service_role 키)
  ROBOFLOW_API_KEY     Roboflow 키
  ANTHROPIC_API_KEY    AI 리포트(5단계)용 Anthropic 키
  BREVO_API_KEY, MAIL_FROM  아이디·비밀번호 찾기 메일 (6-1단계, mail.py 참고)

6-1단계부터 로그인한 계정으로 기록을 저장·조회한다 (accounts.py).
device_id 는 로그인 전 기록을 계정으로 가져올 때와, 한도 없는 시험용 휴대폰 확인에만 쓴다.
"""
import asyncio
import ctypes
import gc
import json
import os

# 아주 큰 그림(작은 파일인데 풀면 수 GB인 '압축 폭탄')을 거절: 6천만 화소 넘으면 읽지 않음 (점검 고9).
# cv2 를 처음 불러오기 전에 정해야 해서 맨 위에 둔다. 휴대폰 사진은 앱이 줄여서 보내요.
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(60_000_000))
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import cv2
import numpy as np
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

import accounts
import admin_settings
import analyze_time
import mail
import manage
import media
import originals
import outline_review
import photo_reuse
import social
import report
import rules
import scoring
import store
import textbook
import daily
import tutor
import board
import live
import game
import game_battle
import game_sea
import game_raid
import game_pvp
import game_preset
import game_live
import game_land_api
import game_contest
import game_gift
import web
import game_season
import game_staff
import home
import teacher_today
import admin_home
import app_version
import lessons
import meetings
import meeting_words
import costs
import caption
import inbox
import guide
import popular
import lesson_quiz
import lesson_report
import lesson_full
import glossary
import privacy
import attendance
import safety
import notice
import back_bead
import feedback
import menu_flags
import cert
import portfolio
import docpdf
import push
import assessment
import exam
import exam_paper
import exam_app
import exam_grade
import final_report
from engine.analyze import ENGINE_VERSION, analyze_image
from engine.config import for_side
from engine import fillet as fillet_engine

MAX_BYTES = 15 * 1024 * 1024
FILLET_MIN_SIDE = 3500  # 평판 필렛: 이보다 작은 사진(줄인 사진·예전 앱)은 각장을 내지 않고 다시 찍기 (박사 2026-12-17)
FILLET_MIN_QUALITY = 85  # 평판 필렛: JPEG 화질이 이보다 낮게 다시 저장된 사진(메신저 등)도 다시 찍기. 예시 (화질 80~98 시험)
# 메모리 덩어리(arena)를 2개로 줄인다: 분석은 여러 스레드에서 돌아 스레드마다 따로 쌓이던 남은 메모리를 줄인다 (2026-12-17)
try:
    _LIBC = ctypes.CDLL("libc.so.6")
    _LIBC.mallopt(-8, 2)  # M_ARENA_MAX
except OSError:  # 리눅스가 아니면 (시험 컴퓨터) 건너뜀
    _LIBC = None
# 그림 계산은 한 갈래로 (2026-12-24): 무료 서버는 CPU 가 1개도 안 돼서 여러 갈래로 나누면 더 느리고 메모리도 더 쓴다. 결과는 같다
cv2.setNumThreads(1)
MAIN_SIDE = 3000  # 평판 필렛: 폭·결함 분석은 이 크기로 (레이저 단면만 원본 4000px)
MAX_SIDE = 4000  # 이보다 큰 사진은 줄여서 분석 (앱은 약 3000px, 평판 필렛은 4000px로 보낸다)
DEVICE_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
CODE_RE = re.compile(r"^[A-Za-z0-9]{1,8}$")
# 6-5: 평판/배관 자세 (박사 확정 2026-11-21). 평판·배관 기록은 섞지 않는다
POSITIONS = {"plate": ("1G", "2G", "3G", "4G", "1F", "2F", "3F", "4F"),
             "pipe": ("1G", "2G", "5G", "6G", "6GR", "1F", "2F", "4F", "5F")}

AI_LOAD_AFTER_S = 5


def _load_ai():
    """AI 부르는 프로그램(anthropic)을 서버가 켜진 뒤 뒤에서 미리 불러온다 (2026-12-24 분석 시간 줄이기).
    무료 서버에서는 불러오는 데 20~30초가 걸려, 서버가 켜진 뒤 첫 사진(윤곽 검토)·첫 리포트가 그만큼 늦었다."""
    try:
        import anthropic  # noqa: F401
        import anthropic.types  # noqa: F401
    except Exception as e:  # noqa: BLE001 - 못 불러와도 쓸 때 다시 불러온다
        print("[start] AI 미리 불러오기 실패", str(e)[:150], flush=True)


@asynccontextmanager
async def _lifespan(_app):
    if outline_review.configured():
        t = threading.Timer(AI_LOAD_AFTER_S, _load_ai)   # 서버가 먼저 뜨고 나서
        t.daemon = True
        t.start()
    yield


app = FastAPI(title="AI W.E.P analysis server", lifespan=_lifespan)
# 웹 브라우저(npx expo start --web)에서도 서버를 부를 수 있게 허용.
# 로그인은 쿠키가 아니라 Authorization 헤더(토큰)라서 어느 주소에서 열어도 토큰 없이는 아무것도 못 한다.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
                   allow_credentials=False, max_age=600)


class _GameGzip:
    """전투 답만 압축 (박사 2026-12-20 하얀 화면): 땅 전체 공격은 내릴 때마다 전투 전체(약 220KB)를 보내서,
    압축하면 약 15KB. 다른 길(글 흘려 보내기 등)은 그대로 둠."""
    PREFIXES = ("/game/land/", "/game/live/", "/game/battle/")

    def __init__(self, app):
        self.app = app
        self.gz = GZipMiddleware(app, minimum_size=2000)

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http" and scope.get("path", "").startswith(self.PREFIXES):
            await self.gz(scope, receive, send)
        else:
            await self.app(scope, receive, send)


app.add_middleware(_GameGzip)
app.include_router(accounts.router)
app.include_router(manage.router)
app.include_router(social.router)
app.include_router(admin_settings.router)
app.include_router(rules.router)
app.include_router(textbook.router)
app.include_router(daily.router)
app.include_router(tutor.router)
app.include_router(board.router)
app.include_router(live.router)
app.include_router(assessment.router)
app.include_router(exam_grade.router)  # /exams/my-results 를 /exams/{eid} 보다 먼저
app.include_router(final_report.router)
app.include_router(exam_paper.router)  # /exams/paper 를 /exams/{eid} 보다 먼저
app.include_router(exam_app.router)  # /exams/me 도 먼저
app.include_router(exam.router)
app.include_router(game.router)
app.include_router(game_battle.router)
app.include_router(game_sea.router)
app.include_router(game_raid.router)
app.include_router(game_pvp.router)
app.include_router(game_preset.router)
app.include_router(game_live.router)
app.include_router(game_land_api.router)
app.include_router(game_gift.router)
app.include_router(game_contest.router)
app.include_router(game_season.router)
app.include_router(game_staff.router)
app.include_router(teacher_today.router)
app.include_router(admin_home.router)
app.include_router(app_version.router)
app.include_router(push.router)
app.include_router(lessons.router)
app.include_router(meetings.router)
app.include_router(meeting_words.router)
app.include_router(costs.router)
app.include_router(caption.router)
app.include_router(lesson_quiz.router)
app.include_router(lesson_report.router)
app.include_router(lesson_full.router)  # 교사용 수업 정리본
app.include_router(inbox.router)
app.include_router(guide.router)
app.include_router(popular.router)
app.include_router(glossary.router)
app.include_router(privacy.router)
app.include_router(attendance.router)
app.include_router(safety.router)
app.include_router(notice.router)
app.include_router(cert.router)
app.include_router(portfolio.router)
app.include_router(docpdf.router)
app.include_router(analyze_time.router)
app.include_router(photo_reuse.router)
app.include_router(web.router)  # 교실 자막 웹 페이지 (/web/caption/, 회사 PC용)
app.include_router(feedback.router)  # 문의하기 (오류 문의·개선·건의·자주 묻는 질문)
app.include_router(menu_flags.router)  # 메뉴 정리 2단계: 꺼 둔 기능 (메뉴에서 숨기기)
# 너무 오래된 설치본(최소 설치본 번호 미만)의 요청은 426 으로 돌려보낸다 (app_version.py)
app.middleware("http")(app_version.guard)
# 서버 오류(500 대)를 문의하기 › 서버 오류 표에 센다 (feedback.py, 관리자가 끌 수 있음)
app.middleware("http")(feedback.error_guard)

# 진행 단계 기록 (앱이 1초마다 조회). 서버 1대라 메모리에 둔다. 10분 지나면 지움.
PROGRESS: dict[str, tuple[str, float]] = {}


def _set_progress(job_id, stage):
    if not job_id:
        return
    now = time.time()
    PROGRESS[job_id] = (stage, now)
    for k in [k for k, (_, t) in PROGRESS.items() if now - t > 600]:
        PROGRESS.pop(k, None)


@app.get("/progress/{job_id}")
def get_progress(job_id: str):
    stage = PROGRESS.get(job_id)
    out = {"stage": stage[0] if stage else None}
    if out["stage"] == "wait":   # 줄 서서 기다리는 중: 앞에 몇 장 있는지
        out["ahead"] = waiting_ahead(job_id)
    return out


@app.get("/health")
def health():
    push.maybe_daily()  # 매일 문제 알림: keep-awake 가 두드릴 때 시각이 지났으면 한 번
    cert.maybe_remind()  # 선급 시험 D-7·D-3·D-1 알림 (하루 한 번)
    privacy.maybe_purge()  # 수료 1년 뒤 자동 삭제 확인: 하루 한 번 (뒤에서)
    privacy.maybe_ai_digest()  # AI 학습 동의 안 한 사람: 매일 18:00(예시) 뒤 관리자에게 묶어서 한 번
    notice.maybe_tick()  # 공지·일정: 예약 공지 올리기, 중요 공지 다음 날 아침 다시 알림, 일정 하루 전 저녁·당일 아침 알림
    costs.maybe_monthly()  # 매달 1일 09:00 뒤 지난달 비용 요약을 관리자에게 한 번
    feedback.maybe_tick()  # 문의하기: 매주 월요일 아침 요약 알림, 다 고친 글의 오래된 스크린샷 지우기
    safety.maybe_alerts()  # 안전 점검: 07:50 창문·16:50 닫기 사진 없으면 교사·당번 알림, 금요일 인수인계
    return {"ok": True, "engine_version": ENGINE_VERSION, "storage": store.configured(),
            "ai_report": report.configured(), "mail": mail.configured(), "accounts": True}


async def _step(name, fn, *args):
    """단계별 실행: 실패하면 원인을 짧게 앱에 돌려준다 (비밀 키는 메시지에 들어가지 않음)."""
    try:
        return await run_in_threadpool(fn, *args)
    except Exception as e:  # noqa: BLE001
        msg = f"{name}: {type(e).__name__}: {e}"[:300]
        print("[analyze] 실패", msg, flush=True)
        raise HTTPException(500, msg)


def _check_device(device_id):
    if not DEVICE_RE.match(device_id or ""):
        raise HTTPException(400, "bad_device_id")


def _device_or_none(device_id):
    return device_id if device_id and DEVICE_RE.match(device_id) else None


def _summary(row):
    """목록·결과 화면에 쓰는 형태. 사진 주소는 1시간짜리 서명 주소."""
    out = {k: row.get(k) for k in (
        "id", "status", "process", "position", "material", "created_at", "pipe_od_mm",
        "width_mean_mm", "straight_max_dev_mm", "defect_count")}
    if row.get("eval_id"):  # 평가 사진: 확인 상태·확정 점수 (평가 E1)
        out["eval"] = {"status": row.get("eval_status") or "pending", "score": row.get("eval_score"),
                       "specimen_no": row.get("specimen_no")}
    out["work_type"] = row.get("work_type") or "plate"  # 예전 기록은 평판
    if row.get("back_status") or back_of(row):
        out["has_back"] = True  # 목록에 "정면·이면" 표시
    return out


def _list_item(row, show_outline=False):
    """내 기록 목록: 요약 + 추이·비교·결함 통계에 쓰는 값 (그래프 배열은 넣지 않아 가볍다)."""
    out = _summary(row)
    st = row.get("outline_status") or (((row.get("result") or {}).get("outline_review") or {}).get("status"))
    if show_outline and st == "check":
        out["outline_check"] = True
    for k in ("width_std_mm", "width_min_mm", "width_max_mm", "height_summary", "fillet_summary"):
        out[k] = row.get(k)
    out["defect_types"] = [d.get("type") for d in (row.get("defect_types") or []) if isinstance(d, dict)]
    sc = scoring.score_of_row(out | {"status": row.get("status")})
    out["score"] = sc["score"] if sc else None
    out["verdict"] = sc["verdict"] if sc else None
    return out


async def _read_photo(photo, want_quality=False):
    """올린 사진을 읽어 너무 크면 줄인다. want_quality 면 (사진, JPEG 저장 화질 추정, 사진 방향 값) 을 돌려준다."""
    data = await photo.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "photo_too_large")
    img = media.decode(data)
    if img is None:
        raise HTTPException(400, "image_read_failed")
    h, w = img.shape[:2]
    if max(h, w) > MAX_SIDE:
        s = MAX_SIDE / max(h, w)
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    if want_quality:
        return img, media.jpeg_quality(data), media.jpeg_orientation(data)
    return img


def _fit(img, side):
    h, w = img.shape[:2]
    if max(h, w) <= side:
        return img
    s = side / max(h, w)
    return cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)


def _jpg(img, quality):
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()


_frozen = False


def _free_memory():
    """분석에 쓰고 놓은 메모리를 운영체제에 바로 돌려준다 (서버 512MB, 2026-12-17).
    안 하면 분석할 때마다 쓰고 남은 메모리가 쌓여 원본(4000px) 맞대기 사진에서 526MB까지 올라 서버가 다시 켜졌다."""
    global _frozen
    try:
        gc.collect()
        if not _frozen:   # 서버를 켤 때 만든 것(계속 쓰는 것)은 다음부터 다시 훑지 않는다 (한 번에 13만 개, 분석마다 5번)
            gc.freeze()
            _frozen = True
        _LIBC.malloc_trim(0)
    except Exception:  # noqa: BLE001
        pass


async def _analyze_side(img, od, on_stage, fillet=False, laser=None, side="front"):
    """한 면(정면 또는 이면) 분석 + 윤곽 2차 검토. (결과, 확인 그림) 을 돌려준다.
    fillet: 필렛 자세(F)면 일부러 기울여 찍으므로 사진 검사의 '기울어짐'을 보지 않는다.
    laser: {"block_mm": 기준 쇳조각 두께} 면 레이저 선으로 비드 높이도 잰다 (평판 맞대기 정면만)."""
    _free_memory()  # 앞 분석이 남긴 메모리부터 돌려준다
    extras = {}
    res, vis, _ = await _step("analyze", analyze_image, img, for_side(side), None, on_stage, od, extras, fillet, laser)
    # 윤곽 2차 검토 (Claude 비전): 측정에 쓴 가장자리가 비드 끝을 따라가는지. 실패해도 결과는 그대로 저장
    if res.get("status") == "ok" and res.get("bead") and admin_settings.outline_mode() != "off":
        try:
            res["outline_review"] = await run_in_threadpool(outline_review.review, extras.get("review_img"))
        except Exception as e:  # noqa: BLE001
            print("[analyze] 윤곽 검토 실패", str(e)[:200], flush=True)
            res["outline_review"] = {"status": "failed", "error": "exception"}
    del extras
    _free_memory()
    return res, vis


def _find_saved(img, od, fillet, laser, side="front"):
    """같은 사진 찾기 (photo_reuse.py): (지문, 열쇠, 모델·분석 버전, 저장된 결과 또는 None)."""
    phash = photo_reuse.photo_hash(img)
    key, v = photo_reuse.make_key(phash, od, fillet, laser, for_side(side))
    return phash, key, v, photo_reuse.find(key)


async def _side(img, od, on_stage, fillet, laser, user_id, sid, side):
    """한 면 분석. 같은 사진의 저장된 결과가 있으면 그것을 이 기록 몫으로 쓰고(확인 그림도 복사), 없으면 새로 분석.
    반환: (결과, 확인 그림 또는 None, 복사한 확인 그림 경로, 복사한 작은 확인 그림 경로, 나중에 지문 표에 남길 값 또는 None)"""
    try:
        phash, key, v, hit = await run_in_threadpool(_find_saved, img, od, fillet, laser, side)
    except Exception as e:  # noqa: BLE001 - 지문을 못 내도 분석은 지금처럼
        print("[reuse] 지문 실패", str(e)[:150], flush=True)
        res, vis = await _analyze_side(img, od, on_stage, fillet, laser, side)
        return res, vis, None, None, None
    if hit is not None:
        front = side == "front"
        got = await run_in_threadpool(photo_reuse.reuse, hit, user_id,
                                      f"{user_id}/{sid}_check.jpg" if front else f"{user_id}/{sid}_back_check.jpg",
                                      f"{user_id}/{sid}_check_thumb.jpg" if front else None)
        if got is not None:
            await _same_photo(got[0], phash, user_id)
            return got[0], None, got[1], got[2], None
    res, vis = await _analyze_side(img, od, on_stage, fillet, laser, side)
    photo_reuse.mark(res, phash, v)
    await _same_photo(res, phash, user_id)
    return res, vis, None, None, (key, phash, v)


async def _same_photo(res, phash, user_id):
    """다른 교육생이 먼저 올린 같은 사진이면 표시를 남긴다 (교사·관리자 화면에만 보임)."""
    same = await run_in_threadpool(photo_reuse.same_photo, phash, user_id)
    if same and isinstance(res.get("fingerprint"), dict):
        res["fingerprint"]["same_photo"] = same


def _remember(sid, saved):
    """새로 분석한 결과를 지문 표에 남긴다 (기록을 저장한 뒤에)."""
    for side, mem, res in saved:
        if mem is not None and isinstance(res, dict):
            key, phash, v = mem
            photo_reuse.remember(key, phash, v, sid, side, res)


def _laser_opts(work_type, fillet, block_mm):
    """레이저 비드 높이: 관리자가 켰고 평판 맞대기일 때만. 쇳조각 두께는 휴대폰이 보낸 값(없거나 이상하면 기본값)."""
    hc = scoring.criteria().get("height") or {}
    if not hc.get("enabled") or work_type != "plate" or fillet:
        return None
    try:
        b = float(block_mm)
    except (TypeError, ValueError):
        b = 0.0
    if not 1.0 <= b <= 20.0:
        b = float(hc.get("block_mm", 5.8))
    oc = scoring.criteria().get("overlap_check") or {}
    out = {"block_mm": round(b, 2)}
    if oc.get("enabled", True):  # 오버랩 레이저 확인 기준값 (예시, 관리자 설정)
        out["overlap"] = {"toe_deg": float(oc.get("toe_deg", 75.0)), "step_mm": float(oc.get("step_mm", 0.5))}
    return out


def _fillet(img, focal35, orient=None):
    """필렛 분석 (사진 1장). 계산이 실패해도 분석 전체는 멈추지 않는다."""
    try:
        return fillet_engine.analyze(img, focal35, orient)
    except Exception as e:  # noqa: BLE001
        print("[fillet] 실패", type(e).__name__, str(e)[:200], flush=True)
        return {"status": "error", "reason": "error"}
    finally:
        try:   # 계산에 쓴 메모리를 바로 돌려준다 (서버 512MB)
            import ctypes
            ctypes.CDLL("libc.so.6").malloc_trim(0)
        except Exception:  # noqa: BLE001
            pass


def _status_of(res):
    status = res.get("status", "error")
    return "no_bead" if status == "ok" and not res.get("bead") else status


def back_allowed(work_type, position):
    """이면 사진은 평판 맞대기(G 자세)만. 필렛은 이면이 없고, 배관은 안쪽을 찍기 어렵다."""
    return work_type == "plate" and not (position or "").upper().endswith("F")


@app.post("/analyze")
async def analyze(
    photo: UploadFile = File(...),
    back_photo: UploadFile | None = File(None),
    device_id: str = Form(""),
    process: str = Form(""),
    position: str = Form(""),
    material: str = Form(""),
    job_id: str = Form(""),
    work_type: str = Form("plate"),
    pipe_od_mm: str = Form(""),
    eval_id: str = Form(""),
    specimen_no: str = Form(""),
    queued: str = Form(""),
    taken_at: str = Form(""),
    block_mm: str = Form(""),
    focal35: str = Form(""),
    user=Depends(accounts.current_user),
):
    device_id = _device_or_none(device_id)
    if job_id and not DEVICE_RE.match(job_id):
        raise HTTPException(400, "bad_job_id")
    # 약한 와이파이 대비: 같은 번호(job_id)로 다시 온 사진은 새로 만들지 않고 이미 만든 결과를 돌려준다
    # (사진은 들어왔는데 대답만 끊긴 경우, 휴대폰이 다시 보내도 두 번 기록되지 않게)
    if job_id:
        dup = await run_in_threadpool(_by_job, user["id"], job_id)
        if dup is not None and not await run_in_threadpool(_release_stuck, dup, job_id):
            return await run_in_threadpool(_dup_reply, dup, user)
    # 사진은 한 번에 한 장씩 분석한다 (박사 2026-12-21 "추천대로 해").
    # 12-21 맞대기·필렛 두 장을 동시에 분석하다 메모리(512MB)를 넘겨 서버가 다시 켜졌다 (각각 최고 약 360·400MB).
    # 뒤에 온 사진은 줄을 서고, 앱에는 진행 단계 "wait"(앞 사진 분석 기다리는 중)로 보인다.
    if job_id and job_id in _WAITING:   # 같은 사진이 줄에 이미 있다: 휴대폰은 조금 뒤 다시 보낸다
        raise HTTPException(409, {"code": "still_processing"})
    key = job_id or f"-{uuid.uuid4()}"
    _WAITING.append(key)
    _set_progress(job_id, "wait")
    try:
        async with _ANALYZE_ONE:
            _WAITING.remove(key)
            originals.hold()
            try:
                return await _analyze_run(photo, back_photo, device_id, process, position, material, job_id, work_type,
                                          pipe_od_mm, eval_id, specimen_no, queued, taken_at, block_mm, focal35, user)
            finally:
                if not _WAITING:   # 줄 선 사진이 있으면 그 사진까지 끝난 뒤에
                    originals.release()
    finally:
        if key in _WAITING:
            _WAITING.remove(key)


# 한 번에 한 장씩 분석 (위 analyze 참고). 줄 선 사진 번호는 순서대로
_ANALYZE_ONE = asyncio.Semaphore(1)
_WAITING: list[str] = []


def waiting_ahead(job_id):
    """줄에서 내 앞에 있는 사진 수 (분석 중인 1장 제외). 줄에 없으면 None."""
    return _WAITING.index(job_id) if job_id in _WAITING else None


async def _analyze_run(photo, back_photo, device_id, process, position, material, job_id, work_type,
                       pipe_od_mm, eval_id, specimen_no, queued, taken_at, block_mm, focal35, user):
    """사진 한 장 분석 (줄 차례가 된 뒤). 위 analyze 가 부른다."""
    from_box = queued == "1"   # 휴대폰의 "보낼 사진함"에 보관했다가 올린 사진
    clock = analyze_time.Recorder()   # 단계마다 걸린 시간 (기록의 result.timing 에 남긴다)

    def stage(name):
        clock.stage(name)
        _set_progress(job_id, name)

    stage("save_photo")
    for v in (process, position, material):
        if v and not CODE_RE.match(v):
            raise HTTPException(400, "bad_field")
    work_type = work_type or "plate"
    if work_type not in POSITIONS:
        raise HTTPException(400, "bad_work_type")
    if position and position not in POSITIONS[work_type]:
        raise HTTPException(400, "bad_position")
    if back_photo is not None and not back_allowed(work_type, position):
        raise HTTPException(400, "back_not_allowed")
    od = None
    if work_type == "pipe":  # 배관은 외경이 있어야 검사 구간(가운데 ±45°)을 정할 수 있다
        try:
            od = round(float(pipe_od_mm.replace(",", ".")), 1)
        except ValueError:
            raise HTTPException(400, "pipe_od_required")
        if not 10 <= od <= 2000:
            raise HTTPException(400, "pipe_od_required")
    ev = None
    # 안전 점검 (관리자가 켰을 때만): 그날 보호구 점검을 안 했으면 실습 사진은 막는다. 평가 사진은 막지 않는다
    if not eval_id and await run_in_threadpool(safety.upload_blocked, user, taken_at if from_box else ""):
        raise HTTPException(403, {"code": "safety_first"})
    if eval_id:  # 평가로 올리기: 기간·조건·횟수 확인 (평가 E1)
        ev = await run_in_threadpool(assessment.check_upload, user, eval_id, work_type, process, position, material,
                                     back_photo is not None, taken_at if from_box else "")
    img, img_quality, img_orient = await _read_photo(photo, want_quality=True)
    back_img = await _read_photo(back_photo) if back_photo is not None else None

    sid = str(uuid.uuid4())
    photo_path = f"{user['id']}/{sid}.jpg"
    # 저장 공간 아끼기 (2026-12-09): 원본은 대기 폴더 → 뒤에서 구글 드라이브로, 사진 자리에는 화면용(긴 변 1600px).
    # 분석은 아래에서 지금처럼 메모리의 원본(img)으로 한다.
    orig = originals.jpg(img, originals.ORIGINAL_QUALITY)
    await _step("save_photo", originals.keep, photo_path, orig)
    await _step("save_photo", store.upload, "photos", photo_path, originals.display_bytes(img))
    back_photo_path = back_orig = None
    if back_img is not None:
        back_photo_path = f"{user['id']}/{sid}_back.jpg"
        back_orig = originals.jpg(back_img, originals.ORIGINAL_QUALITY)
        await _step("save_photo", originals.keep, back_photo_path, back_orig)
        await _step("save_photo", store.upload, "photos", back_photo_path, originals.display_bytes(back_img))
    await _step("save_record", store.insert, {
        "id": sid, "user_id": user["id"], "device_id": device_id or "-", "process": process or None,
        "position": position or None, "material": material or None,
        "work_type": work_type, "pipe_od_mm": od,
        "status": "processing", "photo_path": photo_path,
        **({"eval_id": ev["id"], "eval_status": "pending", "eval_hide_until": ev["ends_at"],
            "specimen_no": assessment.clean_specimen(specimen_no),
            **({"late_upload": True} if ev.get("_late") else {})} if ev else {}),
        **({"job_id": job_id} if job_id else {}),
        **({"taken_at": _taken_at(taken_at)} if from_box and _taken_at(taken_at) else {}),
    })

    originals.queue_move(sid, photo_path, orig)
    if back_orig is not None:
        originals.queue_move(sid, back_photo_path, back_orig, back=True)
    del orig, back_orig
    # 이면 사진은 이면 분석 차례에 다시 읽는다: 정면 분석 중에는 메모리에 두지 않는다 (서버 512MB, 2026-12-23)
    has_back = back_img is not None
    back_img = None
    _free_memory()

    # 정면 분석
    fillet = (position or "").upper().endswith("F")
    laser = _laser_opts(work_type, fillet, block_mm)
    plate_fillet = fillet and work_type == "plate"
    # 평판 필렛 사진은 레이저 단면용으로 4000px로 온다. 폭·결함 분석은 지금처럼 약 3000px로 줄여서 (메모리·속도)
    main_img = _fit(img, MAIN_SIDE) if plate_fillet else img
    res, vis, check_path, check_thumb_path, mem = await _side(main_img, od, stage, fillet, laser, user["id"], sid, "front")
    del main_img
    reused = mem is None and (res.get("fingerprint") or {}).get("reused")
    saved = [("front", mem, res)]
    # 메모리 줄이기 (서버 512MB, 2026-12-23): 확인 그림·작은 사진은 지금 JPEG로 만들어 두고 큰 그림은 놓는다.
    # 저장은 아래에서 지금처럼 같은 순서로 한다 (분석 결과는 그대로, 필렛·이면 분석 중 메모리만 줄어듦)
    check_jpg = check_thumb_jpg = None
    if vis is not None:
        check_jpg = _jpg(vis, 88)
        try:  # 목록·랭킹용 비드 이미지 (확인 그림 작은 것)
            check_thumb_jpg = media.check_thumb_bytes(vis)
        except Exception as e:  # noqa: BLE001
            print("[analyze] 비드 이미지 실패", str(e)[:200], flush=True)
        vis = None
    try:  # 갤러리용 작은 사진 (긴 변 480px)
        thumb_jpg = media.thumb_bytes(img)
    except Exception as e:  # noqa: BLE001 - 작은 사진은 없어도 원본으로 보인다
        print("[analyze] 작은 사진 실패", str(e)[:200], flush=True)
        thumb_jpg = None
    _free_memory()

    # 평판 필렛: 레이저 단면으로 각장·목두께·오목·볼록 (박사 2026-12-16). 실패해도 폭·결함 결과는 그대로 낸다
    # 새 앱은 평판 필렛 사진을 찍은 원본 그대로(4000px 이하) 보낸다
    # 줄이거나 화질을 낮춰 다시 저장한 사진은 각장 값이 틀어진다 (12-16 시험) → 값을 내지 않고 다시 찍기 안내
    if plate_fillet:
        if max(img.shape[:2]) <= FILLET_MIN_SIDE:
            res["fillet"] = {"status": "retake", "reason": "small", "size": int(max(img.shape[:2]))}
        elif img_quality is not None and img_quality < FILLET_MIN_QUALITY:
            res["fillet"] = {"status": "retake", "reason": "quality", "quality": img_quality}
        else:
            stage("fillet")
            res["fillet"] = await run_in_threadpool(_fillet, img, focal35, img_orient)
    img = None   # 정면 사진은 여기까지만 쓴다 (작은 사진은 위에서 만들어 둠)
    _free_memory()

    # 이면 분석 (올렸을 때만). 결과는 정면 기록의 result.back 안에 함께 둔다 (따로 기록을 만들지 않음)
    if has_back:
        stage("back")
        await back_photo.seek(0)
        back_img = await _read_photo(back_photo)   # 처음 읽은 것과 같은 사진 (같은 파일을 다시 풂)
        # 3단계 (박사 2026-12-20): 이면에도 레이저를 비췄으면 이면 높이를 잰다 (정면과 같은 기준 쇳조각 설정)
        bres, bvis, bcheck, _, bmem = await _side(back_img, od, lambda name: None, False, laser, user["id"], sid, "back")
        saved.append(("back", bmem, bres))
        if isinstance(bres.get("height"), dict):
            bres["height"].pop("shape", None)   # 단차·각변형·토우는 정면 값만 (이면에서는 뜻이 다름)
        try:
            bsum = back_bead.summarize(_status_of(bres), bres)
            if bsum:
                bres["back_check"] = bsum   # 이면 비드 요약 (참고값, 점수에 안 들어감)
        except Exception as e:  # noqa: BLE001
            print("[analyze] 이면 요약 실패", str(e)[:150], flush=True)
        back = {"status": _status_of(bres), "photo_path": back_photo_path, "check_path": bcheck}
        back_img = None
        if bvis is not None:
            back["check_path"] = f"{user['id']}/{sid}_back_check.jpg"
            bjpg = _jpg(bvis, 88)
            bvis = None
            await _step("save_check_image", store.upload, "results", back["check_path"], bjpg)
        back["result"] = bres
        res["back"] = back
    stage("save_result")

    # 갤러리용 작은 사진 (긴 변 480px)
    thumb_path = None
    if thumb_jpg is not None:
        try:
            thumb_path = f"{user['id']}/{sid}_thumb.jpg"
            await _step("save_photo", store.upload, "photos", thumb_path, thumb_jpg)
        except Exception as e:  # noqa: BLE001 - 작은 사진은 없어도 원본으로 보인다
            print("[analyze] 작은 사진 실패", str(e)[:200], flush=True)
            thumb_path = None

    if check_jpg is not None:
        check_path = f"{user['id']}/{sid}_check.jpg"
        await _step("save_check_image", store.upload, "results", check_path, check_jpg)
        check_thumb_path = None
        if check_thumb_jpg is not None:
            try:
                check_thumb_path = f"{user['id']}/{sid}_check_thumb.jpg"
                await _step("save_check_image", store.upload, "results", check_thumb_path, check_thumb_jpg)
            except Exception as e:  # noqa: BLE001
                print("[analyze] 비드 이미지 실패", str(e)[:200], flush=True)
                check_thumb_path = None

    bead = res.get("bead") or {}
    res["timing"] = clock.result()   # 결과 저장 자체에 걸리는 시간은 조금 빠진다 (전체 시간은 앱이 따로 알려 준다)
    if reused:   # 저장된 결과를 다시 쓴 분석: 분석 시간 통계(평소 시간)에서 뺀다
        res["timing"]["reused"] = True
    update = {
        "status": _status_of(res),
        "check_path": check_path,
        "thumb_path": thumb_path,
        "check_thumb_path": check_thumb_path,
        "result": res,
        "width_mean_mm": (bead.get("width") or {}).get("mean_mm"),
        "straight_max_dev_mm": (bead.get("straightness") or {}).get("max_dev_mm"),
        "defect_count": len(res.get("defects") or []),
    }
    if ev:  # 올릴 때의 AI 예비점수를 남긴다 (나중에 검사기준이 바뀌어도 교사 화면은 이 값)
        sc = scoring.score_of_row({"status": update["status"], "result": res})
        update["eval_ai_score"] = sc["score"] if sc else None
    row = await _step("save_result", store.update, sid, update)
    await run_in_threadpool(_remember, sid, saved)
    out = await _step("make_links", _detail, row, user)
    _set_progress(job_id, "done")
    if user.get("role") == "student" and not ev:  # 교사의 "확인할 일": 우리 반 교육생이 실습 사진을 올렸다 (평가 제출은 평가 관리에서 본다)
        _inbox_photo(user, sid)
    if from_box:  # 보관했다 올린 사진: 분석이 끝났다고 본인에게 알림 + 확인할 일
        inbox.add([user["id"]], "photo_done", sid, "")
        push.send([user["id"]], "photo_done", data={"id": sid})
    return out


def _taken_at(v):
    """휴대폰이 보낸 '찍은 시각'(ISO). 이상하면 None."""
    try:
        t = datetime.fromisoformat((v or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        return None
    return t.astimezone(timezone.utc).isoformat()


def _by_job(user_id, job_id):
    """같은 사람이 같은 번호로 이미 올린 기록. 표에 job_id 칸이 아직 없으면(SQL 전) None."""
    try:
        rows = store.select("submissions", {"user_id": f"eq.{user_id}", "job_id": f"eq.{job_id}", "select": "*", "limit": "1"})
    except Exception as e:  # noqa: BLE001
        print("[analyze] job_id 조회 실패", str(e)[:150], flush=True)
        return None
    return rows[0] if rows else None


JOB_STUCK_SEC = 300   # 이보다 오래 "분석 중"이면 그때 분석이 중간에 멈춘 것으로 보고 새로 분석한다


def _release_stuck(row, job_id=""):
    """멈춘 예전 기록에서 번호를 떼어 낸다. 떼어 냈으면 True (새로 분석).
    - 이 서버가 지금 그 번호를 분석하고 있지 않으면(진행 단계 기록이 없음 = 서버가 다시 시작돼 분석이 끊김) 바로 뗀다
      (박사 승인 2026-12-15: 메모리 넘침으로 서버가 다시 시작되면 5분을 기다리지 않게).
    - 진행 중이어도 5분 넘게 "분석 중"이면 멈춘 것으로 본다.
    떼어 낸 예전 기록은 "분석 실패"로 바꾸고 내 기록에서 숨긴다 (같은 사진이 새 기록으로 다시 분석되므로).
    평가 사진이면 횟수를 쓰지 않게 평가에서 뺀다."""
    if row.get("status") != "processing":
        return False
    alive = bool(job_id) and job_id in PROGRESS
    if alive:
        try:
            made = datetime.fromisoformat(str(row.get("created_at")).replace("Z", "+00:00"))
        except ValueError:
            return False
        if (datetime.now(timezone.utc) - made).total_seconds() < JOB_STUCK_SEC:
            return False
    fields = {"job_id": None, "status": "error", "hidden": True}
    if row.get("eval_id"):
        fields["eval_status"] = "excluded"
    try:
        store.patch("submissions", {"id": f"eq.{row['id']}"}, fields)
    except Exception as e:  # noqa: BLE001 - 정리가 안 돼도 번호만은 떼어 새로 분석한다
        print("[analyze] 멈춘 기록 정리 실패", str(e)[:150], flush=True)
        store.patch("submissions", {"id": f"eq.{row['id']}"}, {"job_id": None})
    return True


def _dup_reply(row, user):
    if row.get("status") == "processing":  # 처음 보낸 것이 아직 분석 중: 휴대폰은 조금 뒤 다시 보낸다
        raise HTTPException(409, {"code": "still_processing"})
    return _detail(row, user)


def _inbox_photo(user, sid):
    def work():
        try:
            inbox.add(inbox.teachers_of_student(user["id"]), "practice_photo", sid, user.get("name") or "", wait=True)
        except Exception as e:  # noqa: BLE001
            print("[inbox] 실습 사진 알림 실패", str(e)[:150], flush=True)
    threading.Thread(target=work, daemon=True).start()


def _can_see_outline(user):
    """윤곽 확인 결과를 볼 수 있는지: 'all' 이면 모두, 'staff' 이면 교사·행정·관리자만."""
    mode = admin_settings.outline_mode()
    return mode == "all" or (mode == "staff" and user is not None and user.get("role") != "student")


def _strip_outline(result, user):
    if isinstance(result, dict) and "outline_review" in result and not _can_see_outline(user):
        return {k: v for k, v in result.items() if k != "outline_review"}
    return result


def back_of(row):
    """이면 결과 (올리지 않았으면 None). 정면 기록의 result.back 에 들어 있다."""
    res = row.get("result")
    back = res.get("back") if isinstance(res, dict) else None
    return back if isinstance(back, dict) and back.get("photo_path") else None


def _back_detail(row, user):
    back = back_of(row)
    if not back:
        return None
    bres = back.get("result") if isinstance(back.get("result"), dict) else {}
    bead = bres.get("bead") or {}
    status = back.get("status") or "error"
    out = {
        "status": status,
        "result": photo_reuse.for_viewer(_strip_outline(bres, user), user),
        "photo_url": store.signed_url("photos", back.get("photo_path")),
        "check_url": store.signed_url("results", back.get("check_path")),
        "width_mean_mm": (bead.get("width") or {}).get("mean_mm"),
        "straight_max_dev_mm": (bead.get("straightness") or {}).get("max_dev_mm"),
        "defect_count": len(bres.get("defects") or []),
        # 이면 높이(레이저)는 정면 덧살 기준과 달라 점수에 넣지 않는다 (참고값)
        "score": scoring.score_of_row({"status": status, "result": {k: v for k, v in bres.items() if k != "height"}}),
    }
    cj = rules.judgment_for(row, "back") if status == "ok" else None
    if cj:
        out["class_judgment"] = cj
    return out


def _detail(row, user=None):
    out = _summary(row)
    res = row.get("result")
    if isinstance(res, dict) and "back" in res:
        res = {k: v for k, v in res.items() if k != "back"}
    out["result"] = scoring.fillet_view(photo_reuse.for_viewer(_strip_outline(res, user), user))
    out["photo_url"] = store.signed_url("photos", row.get("photo_path"))
    out["check_url"] = store.signed_url("results", row.get("check_path"))
    out["score"] = scoring.score_of_row(row)
    # 평판 필렛: 비드를 못 찾아도 레이저로 잰 치수·형상 탭은 보여 준다 (박사 2026-12-20)
    lp = scoring.fillet_laser_parts(row)
    if lp:
        out["laser_score"] = lp
    cj = rules.judgment_for(row) if row.get("status") == "ok" else None
    if cj:  # 적용 중인 선급규정이 있을 때만 (6-4b)
        out["class_judgment"] = cj
    back = _back_detail(row, user)
    if back:
        out["back"] = back
    return out


def list_items(rows, bg: BackgroundTasks | None = None, user=None):
    """기록 목록 항목 + 비드 이미지. 예전 기록에 작은 그림이 없으면 뒤에서 만들어 둔다."""
    show = _can_see_outline(user)
    items = media.attach_bead([_list_item(r, show) for r in rows], rows)
    if bg is not None and media.needs_backfill(rows):
        bg.add_task(media.backfill, rows)
    return items


@app.get("/analyze/options")
def analyze_options(user=Depends(accounts.current_user)):
    """사진 올리기 화면용: 레이저 비드 높이를 켰는지와 기준 쇳조각 기본 두께 (관리자 설정)."""
    hc = scoring.criteria().get("height") or {}
    return {"height": {"enabled": bool(hc.get("enabled")), "block_mm": float(hc.get("block_mm", 5.8))},
            "usual": analyze_time.usual()}


@app.get("/home")
def student_home(user=Depends(accounts.current_user)):
    """교육생 홈 화면 값 한 번에 (디자인 3단계)."""
    return home.build(user, _list_item)


@app.post("/home/bonus")
def student_home_bonus(user=Depends(accounts.current_user)):
    """오늘 할 일 3가지(오늘의 문제·사진 1장·조선소 할 일)를 다 하면 조선소 보너스 (하루 한 번)."""
    return home.claim_bonus(user, _list_item)


@app.get("/submissions")
def list_submissions(bg: BackgroundTasks, limit: int = 200, user=Depends(accounts.current_user)):
    rows = store.list_by_user(user["id"], max(1, min(limit, 500)))
    return list_items(rows, bg, user)


def _own_row(sid, user):
    """볼 수 있는 기록: 본인·담당 교사·관리자는 언제나, 그 밖의 사람은 갤러리에 있는 것 (6-3: 누구나 결과 보기)."""
    try:
        uuid.UUID(sid)
    except ValueError:
        raise HTTPException(404, "not_found")
    row = store.get(sid)
    if not social.can_view_submission(user, row):
        raise HTTPException(404, "not_found")
    return row


SAMPLE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sample")


@app.get("/sample/{name}")
def sample_file(name: str):
    """예시 사진·확인 그림 (합성 그림, 누구나 봄)."""
    if name not in ("photo.jpg", "check.jpg"):
        raise HTTPException(404, "not_found")
    return FileResponse(os.path.join(SAMPLE_DIR, name), media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=86400"})


@app.get("/submissions/sample")
def sample_submission(request: Request, user=Depends(accounts.current_user)):
    """웰디 사용법 안내의 '예시 사진으로 연습 분석' 결과 (박사 승인 2026-12-05).
    합성 예시 사진을 실제 분석 엔진으로 미리 분석해 둔 결과. 기록·랭킹·갤러리에는 안 남는다."""
    with open(os.path.join(SAMPLE_DIR, "result.json"), encoding="utf-8") as f:
        res = json.load(f)
    b = res.get("bead") or {}
    w = b.get("width") or {}
    row = {"id": "sample", "status": "ok", "process": "SMAW", "position": "1G", "material": None, "work_type": "plate",
           "created_at": datetime.now(timezone.utc).isoformat(), "width_mean_mm": w.get("mean_mm"),
           "straight_max_dev_mm": (b.get("straightness") or {}).get("max_dev_mm"), "defect_count": len(res.get("defects") or []),
           "result": res}
    out = _summary(row)
    out["result"] = _strip_outline(res, user)
    base = str(request.base_url).rstrip("/")
    if request.headers.get("x-forwarded-proto") == "https":
        base = base.replace("http://", "https://", 1)
    out["photo_url"], out["check_url"] = f"{base}/sample/photo.jpg", f"{base}/sample/check.jpg"
    out["score"] = scoring.score_of_row(row)
    out["user_id"] = user["id"]
    out["can_report"] = False
    out["sample"] = True
    return out


@app.get("/submissions/{sid}")
def get_submission(sid: str, user=Depends(accounts.current_user)):
    row = _own_row(sid, user)
    out = _detail(row, user)
    out["user_id"] = row["user_id"]
    out["can_report"] = social.can_make_report(user, row)
    if row["user_id"] != user["id"]:  # 교사 등이 학생 결과를 볼 때 화면 위에 이름 표시
        owner = store.select("users", {"id": f"eq.{row['user_id']}", "select": "id,name,avatar_path"})
        out["owner_name"] = owner[0]["name"] if owner else None
        if owner:
            av = media.avatars_of(owner).get(owner[0]["id"]) or {}
            out["owner_avatar_url"], out["owner_avatar_key"] = av.get("avatar_url"), av.get("avatar_key")
    return out


@app.get("/students/{uid}/submissions")
def list_student_submissions(uid: str, bg: BackgroundTasks, limit: int = 200, user=Depends(accounts.current_user)):
    """그 사람의 기록 목록 (랭킹·교사 보드에서). 본인·담당 교사·관리자는 전부, 그 밖의 사람은 갤러리에 있는 것만."""
    if not accounts.UUID_RE.match(uid or ""):
        raise HTTPException(404, "not_found")
    rows = store.list_by_user(uid, max(1, min(limit, 500)))
    if not manage.can_view_student(user, uid):
        rows = [r for r in rows if r.get("status") == "ok" and not r.get("hidden") and not assessment.hidden_now(r)]
    return list_items(rows, bg, user)


# ---- 5단계: AI 종합리포트 ----

KST = timezone(timedelta(hours=9))


class ReportRequest(BaseModel):
    device_id: str = ""
    lang: str = "ko"


def _kst_midnight_iso():
    now = datetime.now(KST)
    return now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()


def _history(row, limit=10):
    """같은 계정·같은 용접법·자세의 성공한 이전 기록 (이번 것 제외, 오래된 → 최근, 최대 10개)."""
    rows = store.list_by_user(row["user_id"], 500) if row.get("user_id") else []
    same = [r for r in rows if r.get("status") == "ok" and r.get("id") != row["id"]
            and r.get("process") == row.get("process") and r.get("position") == row.get("position")
            and (r.get("work_type") or "plate") == (row.get("work_type") or "plate")
            and (r.get("created_at") or "") <= (row.get("created_at") or "")]
    same.sort(key=lambda r: r.get("created_at") or "")
    same = same[-limit:]
    for r in same:
        r["_score"] = scoring.score_of_row(r)
    return same


@app.post("/submissions/{sid}/report")
def make_report(sid: str, body: ReportRequest, user=Depends(accounts.current_user)):
    """AI 리포트 탭을 열면 부른다. 같은 사진·같은 언어로 만든 적이 있으면 저장된 것을 돌려준다(비용 0).
    없으면 하루 한도를 확인하고 새로 만든다."""
    row = _own_row(sid, user)
    lang = body.lang if body.lang in report.LANGS else "en"
    sc = scoring.score_of_row(row)
    if sc is None:
        raise HTTPException(409, {"code": "not_analyzed"})
    if not social.can_make_report(user, row):
        # 다른 사람은 만들어진 리포트만 본다 (선택한 언어 → 아무 언어나)
        saved = store.get_report(sid, lang) or store.get_any_report(sid)
        if not saved:
            raise HTTPException(404, {"code": "no_report"})
        return {"report": saved.get("report"), "score": sc, "cached": True, "lang": saved.get("lang")}
    crit = scoring.criteria()
    limit = int(crit.get("report_daily_limit", 5))
    # 하루 한도는 교육생 계정마다. 시스템관리자·교사·행정 관리자는 한도 없음
    unlimited = user["role"] in ("admin", "teacher", "staff")

    saved = store.get_report(sid, lang)
    # 검사기준이 바뀌어 점수·판정이 달라졌으면, 예전 글과 맞지 않으니 다시 만든다 (한도에 세지 않음)
    rs = rules.active_set()
    rkey = rules.rule_key(rs)
    stale = bool(saved) and (saved.get("verdict") != sc["verdict"] or saved.get("score") != sc["score"]
                             or (saved.get("report") or {}).get("_rule") != rkey)
    if saved and not stale:
        return {"report": saved.get("report"), "score": sc, "cached": True, "limit": limit}

    if not report.configured():
        if saved:  # AI를 못 쓰면 예전 글이라도 보여 준다
            return {"report": saved.get("report"), "score": sc, "cached": True, "limit": limit}
        raise HTTPException(503, {"code": "ai_not_configured"})
    used = store.count_reports_since_user(user["id"], _kst_midnight_iso())
    if not stale and not unlimited and used >= limit:
        raise HTTPException(429, {"code": "daily_limit", "limit": limit})

    back = None
    br = rules.back_result(row)
    if br:  # 이면 사진도 올렸으면 같은 리포트에 이면도 함께
        back = {"result": br, "score": scoring.score_of_row({"status": "ok", "result": br}),
                "class_judgment": rules.judgment_for(row, "back", rs)}
    data = report.build_input(row, sc, _history(row), rules.judgment_for(row, "front", rs), back)
    try:
        out, usage = report.generate(data, lang)
    except report.ReportError as e:
        print("[report] 실패", str(e)[:300], flush=True)
        raise HTTPException(503 if e.code == "ai_not_configured" else 502, {"code": e.code})
    if rkey:
        out["_rule"] = rkey
    if back:
        out["_back"] = True  # 어떤 선급규정으로 만든 글인지 (규정이 바뀌면 다시 만든다)
    new = {"submission_id": sid, "user_id": row["user_id"], "created_by": user["id"], "device_id": _device_or_none(body.device_id) or "-", "lang": lang, "model": report.model_name(),
           "report": out, "score": sc["score"], "verdict": sc["verdict"], **usage}
    if stale:
        store.update_report(saved["id"], new)
        return {"report": out, "score": sc, "cached": False, "limit": limit}
    store.insert_report(new)
    if unlimited:
        return {"report": out, "score": sc, "cached": False, "limit": limit}
    return {"report": out, "score": sc, "cached": False, "limit": limit, "remaining": max(0, limit - used - 1)}
