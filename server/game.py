"""G1(게임): 웰디의 조선소 — 내 조선소 키우기 (혼자 하기).

원칙 (박사 승인 2026-11-27, 계획안 https://claude.ai/artifact/FuBHW7hFvEm1V7r5f2GtKL):
- 자원은 공부로만 생긴다. 서버가 학습 기록(매일 문제·웰디 문제·돌발 OX·교재 진도·실습 점수)을 읽어
  아직 안 준 것만 '자원 장부'(game_ledger)에 한 줄씩 적는다. 줄마다 열쇠(key)가 있어 같은 공부로 두 번 받지 않는다.
  잔액 = 장부 합계 (쓴 것도 음수 줄로 적는다). 현금 결제 없음.
- 공장은 그날 매일 문제를 다 푼 날(한국 날짜)에만 돌아간다.
- 본관 레벨을 올리려면 '본관 승급 시험'을 통과해야 한다 (박사 변경 2026-11-27: 교재 장 완료 조건은 뺌).
  문제 수·종류(OX·객관식·단답형·서술형)·합격 개수는 관리자 '게임 설정'에서 정한다. 문제는 지금 교재의 문제 은행에서 뽑는다.
- 즉시 완료권은 실습 점수로만 (90점 이상·실력 급상승·개인 최고점·새 자세 첫 합격, 하루 2장).
- 공사·배 건조는 '끝나는 시각'만 저장하고, 화면을 열 때 계산한다 (무료 서버가 자고 있어도 됨).
- 교육생만 (관리자는 시험용으로 들어갈 수 있음). 학습 보드 점수와는 따로.
- 모든 숫자는 예시이며 관리자 '게임 설정'에서 바꾼다 (보상·장 완료 기준·게임 켜기).
G2a(박사 승인 2026-11-28, 계획안 https://claude.ai/artifact/Uz22bbfiiBVUkzEffRMnV3):
- 배는 두 갈래. 상선은 지금처럼 인도(판매)해서 대금·명성, 전투함은 진수 뒤 '군항 부두'에 정박해 함대가 된다.
- 군항 부두(새 건물, 해안에만): 함대에 둘 수 있는 전투함 수 = 부두 레벨 + 1 (1레벨 2척 → 5레벨 6척).
- 간척: 땅 14×14 → 16 → 18 (G2a는 2단계까지, 최대 22×22). 작업 반장 1명이 맡고, 끝나면 도크·부두는 새 해안선으로 옮겨진다.
G2b-1(박사 승인 2026-11-28):
- 방어 시설 6종: 해안포대·대잠 기지(해안), 미사일 기지·레이더 탑(육지), 기뢰밭·방파 장벽(바다, 배가 드나드는 물길 빼고).
  본관 레벨마다 지을 수 있는 개수가 늘고, 레벨은 본관 레벨까지. 장벽은 작업 반장 없이 바로 쌓고 바로 올림.
- 방어 시설 힘 = 기본 × 레벨 × '연결된 교재 장의 내 정답률'(0.7~1.3배, 3문제 미만이면 1배). 연결할 장은 관리자가 고름(0 = 자동).
- 무기 5종(함포·소나/레이더·어뢰·근접 방어포·대함 미사일): 연구소(academy) 레벨에 따라 기술 포인트로 연구, 레벨 올리기.
  전투함마다 무기 칸(slots)에 골라 달고, 선체 레벨(체력)을 올림. 모두 본관 레벨까지. step17 SQL 필요.
G2b-2(해적 연습 전투·태풍 대비 훈련)·G2c(공격)·G3(대항전)는 다음 단계.
"""
from typing import Optional
import contextvars
import math
import random
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import daily
import manage
import scoring
import push
import store
import textbook
from admin_settings import _save_setting, need_admin

router = APIRouter()
KST = timezone(timedelta(hours=9))
GRID = 32                    # 땅 32 × 32 칸 (박사 결정 2026-11-28: 간척 없이 처음부터 큰 땅)
SEA = 4                      # 바다 줄 수 (해안 한쪽)
LAND_STAGE = 9               # game_bases.reclaim 이 이 값이면 큰 땅으로 옮긴 조선소 (그 전 값은 옛 간척 단계)
BUILDERS = 2                 # 작업 반장 (동시에 공사 2곳)
MAX_LEVEL = 8
FACTORY_BUFFER_H = 8         # 공장에 쌓이는 최대 시간
TECH_SECONDS = 600           # 기술 포인트 1개 = 10분 줄이기
PASS_SECONDS = 8 * 3600      # 즉시 완료권 1장 = 바로 끝 (남은 시간이 더 길면 8시간만 줄임)
PRACTICE_PASS = 80           # 실습 점수 이 이상이면 강판 보너스 (하루 1번)
LEVEL_MULT = [0, 1, 2, 4, 7, 11, 16, 22, 30]
LEVEL_TIME = [0, 60, 600, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 24 * 3600]
HQ_UNITS = [0, 0, 1, 2, 3, 5, 7, 9, 11]          # 본관 레벨 n 이 되려면 장 완료 수
HQ_CAP = {"steel": 1000, "rods": 600}            # 본관 기본 저장량
CAP_TABLE = [0, 1500, 3000, 6000, 10000, 15000, 22000, 30000, 40000]
PROD_TABLE = [0, 60, 90, 130, 180, 240, 310, 390, 480]   # 시간당 생산 (강판, 용접봉은 절반)

# 건물: 크기(w,h)·비용 기본값·본관 몇 레벨부터·옮길 수 있나
BUILDINGS = {
    "hq":       {"size": (3, 3), "steel": 400, "rods": 100, "unlock": 1, "max": 8},
    "yard":     {"size": (2, 2), "steel": 200, "rods": 0, "unlock": 1, "max": 8},
    "rodstore": {"size": (2, 2), "steel": 200, "rods": 0, "unlock": 1, "max": 8},
    "cutting":  {"size": (2, 2), "steel": 150, "rods": 50, "unlock": 1, "max": 8},
    "welding":  {"size": (2, 2), "steel": 250, "rods": 0, "unlock": 2, "max": 8},
    "academy":  {"size": (2, 2), "steel": 300, "rods": 100, "unlock": 2, "max": 8},
    "dock":     {"size": (2, 5), "steel": 300, "rods": 100, "unlock": 1, "max": 5, "fixed": True},
    # 군항 부두: 해안(땅 오른쪽 끝)에만 놓음. 전투함이 옆 바다에 정박
    "pier":     {"size": (2, 3), "steel": 400, "rods": 150, "unlock": 1, "max": 5, "coast": True},
    # G2b 방어 시설 (숫자는 예시). coast = 땅 오른쪽 끝, sea = 바다 (배가 드나드는 물길 빼고)
    "battery":  {"size": (1, 1), "steel": 250, "rods": 100, "unlock": 2, "max": 8, "coast": True, "defense": True},
    "missile":  {"size": (2, 2), "steel": 600, "rods": 300, "unlock": 3, "max": 8, "defense": True},
    "mine":     {"size": (1, 1), "steel": 120, "rods": 60, "unlock": 2, "max": 8, "sea": True, "defense": True},
    "asw":      {"size": (1, 2), "steel": 500, "rods": 250, "unlock": 4, "max": 8, "coast": True, "defense": True},
    "radar":    {"size": (1, 1), "steel": 350, "rods": 200, "unlock": 3, "max": 8, "defense": True},
    "wall":     {"size": (1, 1), "steel": 60, "rods": 0, "unlock": 2, "max": 8, "sea": True, "defense": True, "instant": True},
    # 대원 (박사 승인 2026-11-28 대원 확장 계획안): 기술교육원 = 대원 훈련, 기숙사 = 사람 대원, 장비 정비고 = 장비 대원
    "trainhall": {"size": (2, 2), "steel": 300, "rods": 100, "unlock": 2, "max": 8},
    # 집결장: 대원·장비가 모여 있는 광장 (박사 결정 2026-11-28: 기숙사·장비 정비고 대신, 본관 레벨에 따라 최대 4개)
    "rally":     {"size": (3, 3), "steel": 250, "rods": 50, "unlock": 2, "max": 8},
    # 옛 건물 (새로 못 지음, 불러올 때 집결장으로 바뀜)
    "dorm":      {"size": (2, 2), "steel": 250, "rods": 50, "unlock": 2, "max": 8, "gone": True},
    "garage":    {"size": (2, 3), "steel": 350, "rods": 100, "unlock": 3, "max": 8, "gone": True},
    # 폐자재: 건물이 아니라 땅 위 장애물 (치우면 자원). 자리 검사에만 씀
    "scrap":     {"size": (1, 1), "steel": 0, "rods": 0, "unlock": 99, "max": 1, "gone": True},
}
COAST_TYPES = ("dock", "pier", "battery", "asw")
SEA_TYPES = ("mine", "wall")      # 바다에 놓는 것 (간척하면 바다와 같이 옮김)
DEFENSE_TYPES = ("battery", "missile", "mine", "asw", "radar", "wall")
# 본관 레벨(0~8)마다 지을 수 있는 개수
DEFENSE_COUNT = {
    "battery": [0, 0, 2, 3, 4, 5, 6, 7, 8],
    "missile": [0, 0, 0, 1, 2, 2, 3, 3, 4],
    "mine":    [0, 0, 3, 5, 7, 9, 11, 13, 15],
    "asw":     [0, 0, 0, 0, 1, 2, 2, 3, 3],
    "radar":   [0, 0, 0, 1, 1, 2, 2, 2, 3],
    "wall":    [0, 0, 8, 12, 16, 20, 24, 28, 32],
}
# 방어 시설이 아니지만 여러 개 지을 수 있는 건물: 본관 레벨(0~8)마다 개수 (숫자는 예시)
MULTI_COUNT = {"rally": [0, 0, 1, 1, 2, 2, 3, 3, 4]}
# 방어 시설 기본 능력 (1레벨, 장 정답률 1배). dmg = 한 번 쏠 때 피해, range = 사거리(칸), buff = 주변 시설 힘 +%
DEFENSE_STATS = {
    "battery": {"hp": 300, "dmg": 30, "range": 3},
    "missile": {"hp": 420, "dmg": 55, "range": 6},
    "mine":    {"hp": 0, "dmg": 120, "range": 0},
    "asw":     {"hp": 350, "dmg": 45, "range": 3},
    "radar":   {"hp": 260, "dmg": 0, "range": 3, "buff": 15},
    "wall":    {"hp": 400, "dmg": 0, "range": 0},
}
# 무기 (G2b-1): 연구소 레벨·연구 기술 포인트·기본 위력. 함포는 처음부터 1레벨.
WEAPONS = {
    "gun":     {"academy": 1, "tech": 0, "power": 12},
    "sonar":   {"academy": 1, "tech": 30, "power": 0},     # 기뢰·잠수함 찾기
    "torpedo": {"academy": 2, "tech": 60, "power": 20},    # 바다 위·수중 표적
    "ciws":    {"academy": 3, "tech": 90, "power": 0},     # 날아오는 미사일 막기
    "asm":     {"academy": 3, "tech": 120, "power": 28},   # 대함 미사일: 멀리 있는 방어 시설 먼저
}   # 해안에 붙는 건물 (간척하면 새 해안선으로 옮김)
START = [("hq", 14, 14, 1), ("cutting", 11, 15, 1), ("dock", 30, 12, 1)]
# 배: 도크 레벨·장 완료 수·비용·공정 5개 시간 배수·인도 명성
# 진수식(인도) 보상 "pay": 선주가 주는 대금 = 강판·용접봉·기술 포인트 (만든 비용보다 많이). 숫자는 예시.
SHIPS = {
    "barge":     {"dock": 1, "units": 0, "steel": 200, "rods": 100, "mult": 1, "fame": 10,
                  "pay": {"steel": 350, "rods": 180, "tech": 5}},
    "bulk":      {"dock": 2, "units": 1, "steel": 800, "rods": 400, "mult": 6, "fame": 25,
                  "pay": {"steel": 1300, "rods": 650, "tech": 15}},
    "container": {"dock": 3, "units": 3, "steel": 2000, "rods": 1000, "mult": 15, "fame": 50,
                  "pay": {"steel": 3200, "rods": 1600, "tech": 30}},
    "lng":       {"dock": 4, "units": 5, "steel": 4500, "rods": 2500, "mult": 30, "fame": 90,
                  "pay": {"steel": 7000, "rods": 3800, "tech": 60}},
    "offshore":  {"dock": 5, "units": 7, "steel": 8000, "rods": 4500, "mult": 50, "fame": 150,
                  "pay": {"steel": 12500, "rods": 7000, "tech": 100}},
}
# 전투함 (G2a): 도크 레벨·본관 레벨·비용·공정 시간 배수·체력·공격력·무기 칸. 숫자는 예시.
# soon = 아직 준비 중인 배에 붙이는 표시 (지금은 모두 열림)
WARSHIPS = {
    "patrol":    {"pier": 1, "hq": 1, "steel": 300, "rods": 150, "mult": 2, "hp": 100, "power": 20, "slots": 1},
    "frigate":   {"pier": 2, "hq": 2, "steel": 900, "rods": 500, "mult": 6, "hp": 260, "power": 45, "slots": 2},
    "destroyer": {"pier": 3, "hq": 3, "steel": 2200, "rods": 1200, "mult": 15, "hp": 480, "power": 90, "slots": 3},
    "submarine": {"pier": 3, "hq": 4, "steel": 2600, "rods": 1500, "mult": 18, "hp": 300, "power": 110, "slots": 2},
    "landing":   {"pier": 4, "hq": 5, "steel": 3500, "rods": 2000, "mult": 22, "hp": 600, "power": 70, "slots": 2},
}
# 간척 단계: (땅 크기, 바다 줄 수, 본관 레벨, 강판, 용접봉, 공사 초). 숫자는 예시.
RECLAIM = [
    (14, 2, 0, 0, 0, 0),
    (16, 3, 2, 1500, 0, 3600),
    (18, 3, 3, 4000, 1500, 3 * 3600),
    (20, 4, 4, 9000, 4000, 6 * 3600),
    (22, 4, 5, 18000, 8000, 12 * 3600),
]
RECLAIM_OPEN = 2             # (옛 간척 단계: 큰 땅으로 옮기기 전 조선소의 땅 크기를 알 때만 씀)
FIRST_SHIP_PASSES = 1        # 그 종류 배를 처음 인도하면 즉시 완료권 1장 (종류마다 한 번)
TUTORIAL_COLLECT = {"steel": 100, "rods": 50}   # 처음 따라 하기 '생산분 받기'에 받을 게 없으면 첫 생산분 선물
STAGE_SECONDS = [60, 120, 180, 120, 60]          # 블록 제작 → 대조립 → 도크 탑재 → 진수 → 인도
STAGES = ("block", "assembly", "erection", "launch", "delivery")
DEFAULTS = {
    "enabled": True,
    "welcome_steel": 500, "welcome_rods": 300,
    "daily_done_steel": 300,          # 오늘 매일 문제 다 풀기
    "daily_ok_rods": 100,             # 매일 문제 맞힘 (OX·객관식·단답형, 처음 푼 답)
    "daily_ok_rods_short": 200,       # 서술형 맞힘
    "redo_tech": 5,                   # 전에 틀린 문제를 다시 맞힘
    "live_ok_rods": 50,               # 돌발 OX 맞힘
    "tutor_ok_tech": 1,               # 웰디가 낸 연습 문제 맞힘 (문제마다 처음 한 번)
    "unit_done_tech": 30,             # 교재 한 장 완료
    "unit_pages_pct": 80,             # 장 완료: 쪽을 이만큼 이상 봄
    "unit_correct": 2,                # 장 완료: 그 장 문제를 이만큼 이상 맞힘
    "practice_steel": 200,            # 실습 80점 이상 (하루 1번)
    # 홈 "오늘 할 일" 3가지(오늘의 문제·사진 1장·조선소 할 일)를 다 하면 보너스 (박사 승인 2026-11-29, 숫자는 예시)
    "home_bonus_on": True,
    "home_bonus_steel": 300,
    "home_bonus_tech": 20,
    # 수업 요약 복습 문제를 다 풀면 주는 자원 (박사 승인 2026-12-05, 숫자는 예시)
    "lesson_quiz_on": True,
    "lesson_quiz_steel": 100,
    "lesson_quiz_tech": 10,
    # 웰디 사용법 안내(홈·탭 5개)를 끝까지 다 보면 한 번 주는 자원 (박사 승인 2026-12-05, 숫자는 예시)
    "guide_reward_on": True,
    "guide_reward_steel": 200,
    "pass_day_max": 2,                # 즉시 완료권 하루 최대
    "pass_high_score": 90,            # 고득점 기준
    "pass_jump": 10,                  # 실력 급상승: 같은 자세 지난 5번 평균보다 이만큼 이상
    # 본관 승급 시험 (문제 은행에서 종류별로 뽑음, 이만큼 맞히면 통과). 예시 값.
    "hq_exam_ox": 10,
    "hq_exam_mc": 0,
    "hq_exam_word": 0,                # 단답형
    "hq_exam_short": 0,               # 서술형
    "hq_exam_pass": 8,
    # 자재 조달: 게임 안에서 문제를 풀어 강판·용접봉 벌기 (맞힌 문제마다)
    "supply_ox": 3,
    "supply_mc": 2,
    "supply_word": 0,                 # 단답형
    "supply_steel": 40,               # 1문제 맞힘 → 강판
    "supply_rods": 20,                # 1문제 맞힘 → 용접봉
    "supply_day_max": 0,              # 하루 최대 횟수 (0 = 무제한)
    # 용접봉 → 강판 바꾸기 (점검 방1, 박사 승인 2026-12-05: 골고루 지으면 강판만 모자라고 용접봉은 넘쳐서. 숫자는 예시)
    "swap_rate": 2,                   # 강판 1을 얻는 데 드는 용접봉
    "swap_day_max": 1000,             # 하루에 바꿀 수 있는 강판 (0 = 바꾸기 끔)
    # 방어 시설과 연결할 교재 장 (장 번호, 0 = 자동: 해안포대 1장, 미사일 기지 2장 … 차례로)
    "link_battery": 0, "link_missile": 0, "link_mine": 0, "link_asw": 0, "link_radar": 0, "link_wall": 0,
    # G2c 바다 지도·공격 (박사 결정 2026-11-28: 같은 과정 동료도 기본 공격 가능, 약탈 창고 자원의 20%)
    "raid_same_course": True,         # 같은 과정(반) 동료끼리 공격 허용
    "raid_loot_pct": 20,              # 약탈: 상대 창고 강판·용접봉의 %
    "scout_day_max": 20,              # 하루 정찰 횟수 (0 = 무제한, 같은 날 같은 섬은 한 번만 셈)
    # 교육생끼리 공격 (G2c 계획안 '공정함 안전장치', 숫자는 예시)
    "raid_pvp": True,                 # 교육생끼리 공격 켜기 (끄면 해적만)
    "raid_need_daily": True,          # 오늘 매일 문제를 다 풀어야 친구 조선소 공격 가능
    "raid_day_max": 3,                # 한 사람이 하루에 다른 교육생을 공격하는 최대 횟수 (같은 친구는 하루 1번)
    "raid_shield_hours": 8,           # 공격받은 조선소 보호막 시간
    # G3 자재 지원 (같은 반 친구끼리 하루 한 번, 숫자는 예시)
    "gift_on": True,                  # 자재 지원 켜기
    "gift_amount": 100,               # 한 번에 보내는 강판·용접봉
    "gift_tech": 2,                   # 보낸 사람이 받는 기술 포인트
    "gift_recv_max": 3,               # 한 사람이 하루에 받을 수 있는 횟수 (0 = 무제한)
    # G3 주간 반 대항전 (박사 승인 2026-11-28, 숫자는 예시)
    "contest_on": True,               # 대항전 켜기
    "contest_study_pct": 60,          # 하루 점수 중 공부 몫 % (나머지는 전투)
    "contest_day_cap": 30,            # 한 사람이 하루에 올릴 수 있는 점수
    "contest_win_steel": 300,         # 이긴 반 모두
    "contest_win_rods": 150,
    "contest_win_fame": 20,
    "contest_join_steel": 100,        # 진 반에서 점수를 올린 사람
    # G3 월 시즌·명성 순위 (박사 승인 2026-11-28, 숫자는 예시)
    "season_on": True,                # 시즌·순위 켜기
    "season_keep_pct": 50,            # 새 시즌(매달 1일 0시)에 남기는 명성 %
    "gift_fame": 1,                   # 자재 지원을 보낸 사람이 받는 명성
    # G3 교사 보드 게임 칸: 이번 주 공격이 이만큼 이상인데 매일 문제는 이만큼 이하면 표시 (예시, 0 = 끔)
    "staff_warn_attacks": 10,
    "staff_warn_days": 2,
    # G3 공정한 공격 (박사 승인 2026-11-28, 숫자는 예시, 0 = 끔)
    "raid_newbie_days": 3,            # 처음 게임을 연 날부터 신입 보호 (내가 먼저 공격하면 끝남)
    "raid_level_gap": 3,              # 본관이 이만큼 이상 낮은 상대는 공격 못 함
    "raid_rest_days": 7,              # 이만큼 게임을 안 연 교육생은 쉬는 중 보호 (다시 들어오면 풀림)
    "raid_defend_rods": 20,           # 막아 냄(상대 별 0~1개) 보상 용접봉
    "raid_time_lock": False,          # 수업 시간·밤에는 친구 공격 잠금 (박사 결정 2026-11-28: 기본은 24시간 365일 가능, 관리자에서 켬)
    "raid_class_from": 9,             # 수업 시간 (평일) 시작 시
    "raid_class_to": 18,              # 수업 시간 끝 시
    "raid_night_from": 22,            # 밤 잠금 시작 시
    "raid_night_to": 7,               # 밤 잠금 끝 시
    "crew_hurt_minutes": 60,          # 방어하다 쓰러진 대원이 돌아오는 시간 (분)
    # 땅 전체 공격·땅 방어 배치 (박사 승인 2026-12-20, 공격 방식 바꾸기 계획안 2판). 켜면: 장벽·기뢰(숨은 함정)는 땅에만,
    # 해안포대·대잠 기지(경계 초소)는 땅 어디든. 바다에 있던 장벽·기뢰는 그 자리(바다 = 보관함)에 그대로 두고 전투에는 안 나옴.
    # 저장된 자리는 하나도 안 바꿈 (교육생이 땅으로 옮김). 켠 날부터 land_shield_days 일 모든 조선소 보호막 (다시 꾸밀 시간).
    "land_battle": False,
    "land_test": False,               # 끈 채로 관리자 계정만 새 방식으로 시험 (교육생에게는 아무 변화 없음)
    "land_on_date": "",               # 켠 날 (한국 날짜, 관리자 저장 때 저절로 적음)
    "land_shield_days": 3,
}
EXAM_KINDS = ("ox", "mc", "word", "short")
EXAM_MAX_EACH = 20
_exams: dict[str, dict] = {}         # 보는 중인 승급 시험 (메모리, 사람마다 하나)
SUPPLY_KINDS = ("ox", "mc", "word")  # 서술형은 AI 채점이라 자재 조달에는 절대 안 냄
SUPPLY_FALLBACK = ("ox", "mc", "word")  # 종류 순서. 새 문제가 바닥나면 객관식으로 채움 (단답형은 관리자가 켰을 때만)
_supplies: dict[str, dict] = {}      # 푸는 중인 자재 조달 (메모리, 사람마다 하나)
_supply_open: dict[str, dict] = {}   # 사람별 '열었지만 아직 안 낸' 문제 {문제 id: 낸 시각} (서버 메모리)
SETTING_KEYS = tuple(DEFAULTS)
GAME_ROLES = ("student", "admin")

LAUNCH_KEEP = 600            # 같은 반 친구에게 진수 알림을 보여 주는 시간 (초)
_launches: list[dict] = []   # 최근 진수 (메모리, 서버가 다시 켜지면 비워짐)
_launch_lock = threading.Lock()

GIFT_KEEP = 1800             # 관리자 지급 알림을 앱 어디서든 띄우는 시간 (초). 게임 화면에서는 '받았어요' 누를 때까지 보임
GIFT_DAYS = 7                # 게임 화면 선물 알림: 이 날짜 안의 지급만
_gifts: list[dict] = []      # 최근 지급 (메모리)

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _err(status, code, **extra):
    raise HTTPException(status, {"code": code, **extra})


def _now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.astimezone(timezone.utc).isoformat() if dt else None


def _dt(v):
    if not v:
        return None
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _lock(uid):
    with _locks_guard:
        return _locks.setdefault(uid, threading.Lock())


_settings_cache = {"at": 0.0, "raw": None}
SETTINGS_TTL = 15   # 초. 관리자가 저장하면 바로 지움


# 서로 상관없는 Supabase 조회는 동시에 보내요 (하나씩 차례로 기다리면 왕복 시간이 개수만큼 쌓임).
_pool = ThreadPoolExecutor(max_workers=16, thread_name_prefix="game-db")


def _par(**jobs):
    """jobs 를 동시에 실행해 {이름: 결과}. 첫 번째 일은 지금 스레드에서 직접 (그 안에서 또 나눠 보낼 수 있게).
    이미 조회 스레드 안이면 차례로 실행 (조회 스레드끼리 서로 기다리다 멈추는 일 막기)."""
    items = list(jobs.items())
    if threading.current_thread().name.startswith("game-db"):
        return {k: f() for k, f in items}
    futs = {k: _pool.submit(f) for k, f in items[1:]}
    out = {items[0][0]: items[0][1]()}
    out.update({k: f.result() for k, f in futs.items()})
    return out


def settings():
    # 게임 설정은 자주 안 바뀌어서 15초 동안 다시 쓰기 (요청마다 Supabase를 부르지 않게)
    c = _settings_cache
    if c["raw"] is None or time.monotonic() - c["at"] > SETTINGS_TTL:
        c["raw"], c["at"] = store.get_setting("game") or {}, time.monotonic()
    raw = c["raw"]
    out = dict(DEFAULTS)
    for k, v in raw.items():
        if k in DEFAULTS and isinstance(v, type(DEFAULTS[k])):
            out[k] = v
    return out


def need_player(user=Depends(accounts.current_user)):
    if user["role"] not in GAME_ROLES:
        _err(403, "students_only")
    if not settings()["enabled"] and user["role"] != "admin":
        _err(403, "game_off")
    return user


# ---- 비용·시간 ----

def cost(btype, level):
    """level 이 되는 공사 비용 (1 = 새로 짓기)."""
    b = BUILDINGS[btype]
    m = LEVEL_MULT[level]
    return {"steel": b["steel"] * m, "rods": b["rods"] * m}


def build_seconds(level):
    return LEVEL_TIME[level]


def caps(buildings):
    out = dict(HQ_CAP)
    for b in buildings:
        lv = b["level"]  # 새로 짓는 중이면 0
        if b["type"] == "yard" and lv:
            out["steel"] += CAP_TABLE[lv]
        if b["type"] == "rodstore" and lv:
            out["rods"] += int(CAP_TABLE[lv] * 0.6)
    return out


def ship_spec(kind):
    return SHIPS.get(kind) or WARSHIPS[kind]


def ship_stage_seconds(kind, stage):
    return STAGE_SECONDS[stage] * ship_spec(kind)["mult"]


def is_war(kind):
    return kind in WARSHIPS


# ---- 간척·땅 크기·함대 ----

def reclaim_stage(base):
    return int((base or {}).get("reclaim") or 0)


def grid_of(base):
    if reclaim_stage(base) >= LAND_STAGE:
        return GRID
    return RECLAIM[min(reclaim_stage(base), len(RECLAIM) - 1)][0]   # 아직 큰 땅으로 안 옮긴 조선소 (옛 좌표)


def sea_of(base):
    if reclaim_stage(base) >= LAND_STAGE:
        return SEA
    return RECLAIM[min(reclaim_stage(base), len(RECLAIM) - 1)][1]


def reclaim_busy(base):
    return bool((base or {}).get("reclaim_until"))


def busy_count(buildings, base):
    """일하는 작업 반장 수 = 공사 중 건물 + 간척 중이면 1."""
    return sum(1 for b in buildings if b.get("busy_until")) + (1 if reclaim_busy(base) else 0)


def _pier(buildings):
    return next((b for b in buildings if b["type"] == "pier"), None)


def fleet_cap(buildings):
    p = _pier(buildings)
    return p["level"] + 1 if p and p["level"] >= 1 else 0


def _delivered(uid):
    """진수 끝난 배 모두 (상선·전투함), 오래된 것부터."""
    return store.select("game_ships", {"user_id": f"eq.{uid}", "delivered_at": "not.is.null", "select": "*",
                                       "order": "created_at.asc", "limit": "500"})


def _fleet(uid, rows=None):
    """군항 부두에 있는 전투함 (진수 끝난 것), 오래된 것부터."""
    rows = _delivered(uid) if rows is None else rows
    now = _now()
    out = []
    for r in rows:
        if not is_war(r["kind"]):
            continue
        end = _dt(r.get("repair_until"))
        if end and end <= now:   # 수리 끝 → 다시 출격 가능
            store.patch("game_ships", {"id": f"eq.{r['id']}"}, {"damage": 0, "repair_until": None})
            r["damage"], r["repair_until"] = 0, None
        out.append(r)
    return out


def _finish_reclaim(uid, base, buildings, now):
    """옛 간척 땅(14~18칸) 조선소를 큰 땅(GRID칸)으로 한 번 옮긴다.
    땅 건물은 새 땅 가운데 쪽으로, 해안·바다 건물(도크·부두·포대·기뢰·장벽)은 새 해안선으로 (서로의 자리 관계 유지).
    간척 공사 중이었으면 공사를 멈추고 낸 자원을 돌려준다."""
    if base is None or reclaim_stage(base) >= LAND_STAGE:
        return
    old = grid_of(base)
    stage = reclaim_stage(base)
    if base.get("reclaim_until") and stage + 1 < len(RECLAIM):
        _, _, _, steel, rods, _ = RECLAIM[stage + 1]
        _add(uid, [{"key": f"reclaim_refund:{uuid.uuid4()}", "steel": steel, "rods": rods, "tech": 0, "passes": 0, "note": "reclaim_refund"}])
    dx_land = (GRID - old) // 2
    dx_coast = GRID - old
    dy = (GRID - old) // 2
    for b in buildings:
        spec = BUILDINGS[b["type"]]
        w = spec["size"][0]
        coastal = b["type"] == "dock" or (b["type"] in COAST_TYPES and b["x"] + w == old) or (b["type"] in SEA_TYPES and b["x"] >= old)
        b["x"] += dx_coast if coastal else dx_land
        b["y"] += dy
        store.patch("game_buildings", {"id": f"eq.{b['id']}"}, {"x": b["x"], "y": b["y"]})
    store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"reclaim": LAND_STAGE, "reclaim_until": None})
    base["reclaim"], base["reclaim_until"] = LAND_STAGE, None


def _merge_homes(uid, buildings):
    """옛 기숙사·장비 정비고 → 집결장 하나 (레벨은 둘 중 높은 쪽, 본관 가까운 빈 자리). 박사 결정 2026-11-28."""
    old = [b for b in buildings if b["type"] in ("dorm", "garage")]
    if not old or any(b["type"] == "rally" for b in buildings):
        if old and any(b["type"] == "rally" for b in buildings):   # 이미 집결장이 있으면 옛 건물만 치움
            for b in old:
                store.delete("game_buildings", {"id": f"eq.{b['id']}"})
                buildings.remove(b)
        return
    lv = max(max(int(b["level"]), 1) for b in old)
    rest = [b for b in buildings if b["type"] not in ("dorm", "garage")]
    spot = free_spot(rest, "rally") or (old[0]["x"], old[0]["y"])
    for b in old:
        store.delete("game_buildings", {"id": f"eq.{b['id']}"})
        buildings.remove(b)
    row = {"id": str(uuid.uuid4()), "user_id": uid, "type": "rally", "level": lv, "x": spot[0], "y": spot[1], "collected_at": _iso(_now())}
    store.insert_rows("game_buildings", [row], returning=False)
    buildings.append(row)


def _prep(uid, now):
    """조선소 불러오기 + 끝난 공사·간척 마무리 → (base, buildings)."""
    got = _par(base=lambda: _base(uid), buildings=lambda: _buildings(uid))   # 이미 있는 조선소라 동시에 받아도 됨
    base, _ = got["base"]
    buildings = got["buildings"]
    _finish_due(uid, buildings, None, now)
    _finish_reclaim(uid, base, buildings, now)
    _merge_homes(uid, buildings)
    return base, buildings


# ---- 장부 ---- (1000행이 넘는 기록은 모두 select_all 로 끝까지 읽는다, 점검 고10)

def ledger(uid):
    # 1000행이 넘어도 끝까지 (Supabase 는 한 번에 1000행까지만 줌: 넘으면 새 기록이 빠져 자원·낸 문제 장부가 틀어짐)
    return store.select_all("game_ledger", {"user_id": f"eq.{uid}", "select": "key,steel,rods,tech,passes,fame,note,created_at",
                                            "order": "created_at.asc,key.asc"})   # 같은 시각 행도 쪽마다 겹치지 않게


def balance(rows):
    out = {"steel": 0, "rods": 0, "tech": 0, "passes": 0, "fame": 0}
    for r in rows:
        for k in out:
            out[k] += int(r.get(k) or 0)
    return out


# ---- 창고 지키기 (박사 결정 2026-11-29): 강판·용접봉은 어떤 길로 들어와도 창고 용량을 못 넘는다 ----
# 자원은 모두 _add 한 곳으로만 장부에 들어가므로, 여기서 늘어나는 강판·용접봉을 창고 자리만큼 자른다.
# 잘려서 버려진 양은 이번 요청 동안 기억해 두었다가 게임 상태(view)의 "dropped" 로 앱에 알린다
# ("창고가 가득 차 강판 120이 버려졌어요"). 기술 포인트·완료권·명성은 창고와 상관없음.
STORE_KEYS = ("steel", "rods")
_DROPPED = contextvars.ContextVar("game_dropped", default=None)


def note_drop(uid, lost):
    """버려진 강판·용접봉 기억 (이번 요청 안에서만)."""
    lost = {k: max(0, int((lost or {}).get(k) or 0)) for k in STORE_KEYS}
    if not any(lost.values()):
        return
    d = _DROPPED.get()
    if d is None:
        d = {}
        _DROPPED.set(d)
    cur = d.setdefault(uid, {k: 0 for k in STORE_KEYS})
    for k in STORE_KEYS:
        cur[k] += lost[k]


def take_dropped(uid):
    """이번 요청에서 버려진 양을 꺼낸다 (한 번 꺼내면 지워짐). 없으면 None."""
    d = _DROPPED.get()
    return d.pop(uid, None) if d else None


def clip_for(uid, got, bal, cap):
    """clip_storage + 잘린 만큼을 '버려짐'으로 기억 (보상을 받는 본인 것일 때)."""
    out = clip_storage(got, bal, cap)
    note_drop(uid, {k: int(got.get(k) or 0) - int(out.get(k) or 0) for k in STORE_KEYS})
    return out


def _add(uid, rows, room=None, cap_check=True):
    """새 장부 줄 쓰기. 같은 열쇠가 이미 있으면 그 줄은 무시 (두 번 받기 방지).
    강판·용접봉이 늘어나는 줄은 창고 자리만큼 잘라서 쓴다 (room = (잔액, 창고 용량)을 이미 알면 넘겨서 다시 안 읽음).
    돌려주는 값: 창고가 차서 버려진 양 {"steel", "rods"}."""
    lost = {k: 0 for k in STORE_KEYS}
    if not rows:
        return lost
    for r in rows:
        r["user_id"] = uid
        for k in ("steel", "rods", "tech", "passes", "fame"):
            r.setdefault(k, 0)
        r.setdefault("note", "")
    if cap_check and any(int(r.get(k) or 0) > 0 for r in rows for k in STORE_KEYS):
        bal, cap = room if room else (balance(ledger(uid)), caps(_buildings(uid)))
        bal = dict(bal)
        for r in rows:
            for k in STORE_KEYS:
                v = int(r.get(k) or 0)
                if v > 0:
                    keep = max(0, min(v, cap[k] - bal[k]))
                    lost[k] += v - keep
                    r[k] = keep
                bal[k] += int(r.get(k) or 0)
        note_drop(uid, lost)
    store.upsert("game_ledger", rows, on_conflict="user_id,key", ignore=True)
    return lost


def cap_fix_row(bal, cap, fill=False):
    """창고 용량에 맞추는 장부 줄 (맞출 게 없으면 None).
    용량을 넘은 만큼은 덜어 내고, fill 이면 모자란 만큼 채운다 (관리자 레벨 맞추기)."""
    d = {}
    for k in STORE_KEYS:
        gap = cap[k] - bal[k]
        if gap < 0 or (fill and gap > 0):
            d[k] = gap
    if not d:
        return None
    return {"key": f"{'cap_fill' if fill else 'cap_trim'}:{uuid.uuid4()}", **d, "note": "cap_fill" if fill else "cap_trim"}


def _spend(uid, key, price, note):
    _add(uid, [{"key": key, "steel": -price.get("steel", 0), "rods": -price.get("rods", 0),
                "tech": -price.get("tech", 0), "passes": -price.get("passes", 0), "note": note}])


def _afford(bal, price):
    return all(bal.get(k, 0) >= v for k, v in price.items() if v)


# ---- 공부 → 자원 (아직 안 준 것만) ----

def daily_done_days(uid):
    """매일 문제를 다 푼 한국 날짜 모음."""
    got = _par(sets=lambda: store.select("daily_sets", {"user_id": f"eq.{uid}", "select": "day,question_ids"}),
               ans=lambda: store.select_all("daily_answers", {"user_id": f"eq.{uid}", "select": "day",
                                                             "order": "day.asc,question_id.asc"}))
    sets = got["sets"]
    cnt = {}
    for r in got["ans"]:
        cnt[r["day"]] = cnt.get(r["day"], 0) + 1
    return {s["day"] for s in sets if s.get("question_ids") and cnt.get(s["day"], 0) >= len(s["question_ids"])}


def unit_progress(uid, st):
    """지금 교재 장마다 {key,title,pdf_page,pages,seen,correct,done}."""
    book = textbook.main_book(uid)
    if not book:
        return None, []
    units = daily.book_units(book)
    flt = {"user_id": f"eq.{uid}", "book_id": f"eq.{book['id']}"}

    def _answers(table):
        try:
            return store.select_all(table, {**flt, "select": "question_id,correct", "order": "question_id.asc"})
        except Exception as e:  # noqa: BLE001  (step9·13·17 SQL 전)
            print("[game] 기록 못 읽음", table, str(e)[:120], flush=True)
            return []
    got = _par(seen=lambda: store.select_all("textbook_progress", {**flt, "select": "page", "order": "page.asc"}),
               daily=lambda: store.select_all("daily_answers", {**flt, "select": "question_id,score",
                                                                 "order": "day.asc,question_id.asc"}),
               tutor_answers=lambda: _answers("tutor_answers"),
               live_ox_answers=lambda: _answers("live_ox_answers"),
               game_answers=lambda: _answers("game_answers"))
    seen = {r["page"] for r in got["seen"]}
    right = {}
    qids = set()
    tries = []   # (문제 id, 맞음) — 장 정답률(방어 시설 힘)용, 푼 횟수 모두
    for r in got["daily"]:
        if r.get("score") is None:
            continue
        ok = r["score"] >= daily.PASS_SCORE
        tries.append((r["question_id"], ok))
        if ok:
            qids.add(r["question_id"])
    for table in ("tutor_answers", "live_ox_answers", "game_answers"):
        for r in got[table]:
            if not r.get("question_id") or r.get("correct") is None:
                continue
            tries.append((r["question_id"], bool(r["correct"])))
            if r.get("correct") and table != "game_answers":
                qids.add(r["question_id"])
    ids = sorted({q for q, _ in tries} | qids)
    unit_of = {}
    chunks = {f"c{i}": (lambda part=ids[i:i + 150]: store.select("quiz_questions", {"id": f"in.({','.join(part)})", "select": "id,unit_key"}))
              for i in range(0, len(ids), 150)}
    for part in (_par(**chunks).values() if chunks else []):
        for q in part:
            unit_of[q["id"]] = q["unit_key"]
    for q in qids:
        if q in unit_of:
            right[unit_of[q]] = right.get(unit_of[q], 0) + 1
    acc = {}
    for q, ok in tries:
        k = unit_of.get(q)
        if k is None:
            continue
        a = acc.setdefault(k, [0, 0])
        a[0] += 1 if ok else 0
        a[1] += 1
    out = []
    for key, title, s, e in units:
        pages = e - s + 1
        n = sum(1 for p in seen if s <= p <= e)
        ok = right.get(key, 0)
        done = n * 100 >= pages * st["unit_pages_pct"] and ok >= st["unit_correct"]
        a = acc.get(key, [0, 0])
        out.append({"key": key, "title": title, "pdf_page": s, "pages": pages, "seen": n, "correct": ok, "done": done,
                    "acc_ok": a[0], "acc_n": a[1]})
    return book, out


def _practice_rewards(uid, st):
    """실습 기록 → 강판 보너스(80점↑ 하루 1번)와 즉시 완료권 (하루 최대 pass_day_max)."""
    rows = store.select_all("submissions", {"user_id": f"eq.{uid}", "select": store.LIST_SELECT,
                                            "order": "created_at.asc,id.asc"})
    out = []
    seen_meas = set()
    hist = {}        # (평판/배관, 공정, 자세) → 지난 점수들
    passed_pos = set()
    best = {}
    per_day = {}
    for r in rows:
        if r.get("status") != "ok" or r.get("hidden"):
            continue
        sc = scoring.score_of_row(r)
        if not sc:
            continue
        # 같은 사진을 다시 올린 것으로 보이면 (측정값이 완전히 같음) 건너뜀
        meas = (r.get("work_type") or "plate", r.get("position"), r.get("width_mean_mm"), r.get("straight_max_dev_mm"),
                r.get("defect_count"))
        if meas in seen_meas:
            continue
        seen_meas.add(meas)
        score = sc["score"]
        day = (_dt(r["created_at"]) or _now()).astimezone(KST).date().isoformat()
        pos = (r.get("work_type") or "plate", r.get("process"), r.get("position"))
        if score >= PRACTICE_PASS:
            out.append({"key": f"prac:{day}", "steel": st["practice_steel"], "note": "practice"})
        got = []
        prev = hist.get(pos, [])
        if score >= st["pass_high_score"]:
            got.append(("high", 1))
        if len(prev) >= 3 and score - sum(prev[-5:]) / len(prev[-5:]) >= st["pass_jump"]:
            got.append(("jump", 2))
        if prev and score > best.get(pos, -1):
            got.append(("best", 1))
        if sc["verdict"] == "pass" and pos not in passed_pos:
            got.append(("first", 1))
            passed_pos.add(pos)
        hist.setdefault(pos, []).append(score)
        best[pos] = max(best.get(pos, -1), score)
        for why, n in got:
            left = st["pass_day_max"] - per_day.get(day, 0)
            n = min(n, left)
            if n <= 0:
                break
            per_day[day] = per_day.get(day, 0) + n
            out.append({"key": f"pass:{why}:{r['id']}", "passes": n, "note": f"pass_{why}"})
    return out


def study_rewards(uid, st, have):
    """아직 장부에 없는 공부 보상 줄 목록."""
    out = []
    if "welcome" not in have:
        out.append({"key": "welcome", "steel": st["welcome_steel"], "rods": st["welcome_rods"], "note": "welcome"})

    def _opt(table, sel, label):
        try:
            return store.select_all(table, {"user_id": f"eq.{uid}", "select": sel, "order": sel.split(",")[0] + ".asc"})
        except Exception as e:  # noqa: BLE001
            print(f"[game] {label} 못 읽음", str(e)[:120], flush=True)
            return []
    got = _par(prog=lambda: unit_progress(uid, st),
               done=lambda: daily_done_days(uid),
               rows=lambda: store.select_all("daily_answers", {"user_id": f"eq.{uid}", "select": "day,question_id,kind,score,created_at",
                                                               "order": "created_at.asc,question_id.asc"}),
               live=lambda: _opt("live_ox_answers", "quiz_id,correct", "돌발 OX"),
               tutor=lambda: _opt("tutor_answers", "question_id,correct", "웰디 문제"),
               practice=lambda: _practice_rewards(uid, st))
    for d in got["done"]:
        out.append({"key": f"daily_done:{d}", "steel": st["daily_done_steel"], "note": "daily_done"})
    rows = got["rows"]
    wrong_before = set()
    first = set()
    for r in rows:
        if r.get("score") is None:
            continue
        ok = r["score"] >= daily.PASS_SCORE
        q = r["question_id"]
        if ok and q not in first:
            amt = st["daily_ok_rods_short"] if r.get("kind") == "short" else st["daily_ok_rods"]
            out.append({"key": f"daily_ok:{q}", "rods": amt, "note": "daily_ok"})
            if q in wrong_before:
                out.append({"key": f"redo:{q}", "tech": st["redo_tech"], "note": "redo"})
        if ok:
            first.add(q)
        else:
            wrong_before.add(q)
    for r in got["live"]:
        if r.get("correct"):
            out.append({"key": f"live:{r['quiz_id']}", "rods": st["live_ok_rods"], "note": "live_ok"})
    for r in got["tutor"]:
        if r.get("correct") and r.get("question_id"):
            out.append({"key": f"tutor:{r['question_id']}", "tech": st["tutor_ok_tech"], "note": "tutor_ok"})
    book, units = got["prog"]
    for u in units:
        if u["done"]:
            out.append({"key": f"unit:{book['id']}:{u['key']}", "tech": st["unit_done_tech"], "note": "unit_done"})
    out += got["practice"]
    uniq = {}
    for r in out:
        if r["key"] not in have:
            uniq.setdefault(r["key"], r)
    return list(uniq.values()), book, units


# ---- 공사·배 마무리 ----

def _finish_due(uid, buildings, ships, now):
    for b in buildings:
        end = _dt(b.get("busy_until"))
        if end and end <= now:
            fields = {"level": b["level"] + 1, "busy_until": None, "finished_at": _iso(end)}
            if b["type"] in ("cutting", "welding"):
                fields["collected_at"] = _iso(end)   # 레벨을 올리는 동안은 생산이 멈춤 → 공사 끝난 때부터 다시 쌓임
            store.patch("game_buildings", {"id": f"eq.{b['id']}"}, fields)
            b.update(fields)


def _base(uid):
    rows = store.select("game_bases", {"user_id": f"eq.{uid}", "select": "*"})
    if rows:
        return rows[0], False
    now = _now()
    base = {"user_id": uid, "tutorial_done": False, "last_seen_at": _iso(now), "reclaim": LAND_STAGE}
    store.upsert("game_bases", [base], on_conflict="user_id", ignore=True)
    if not store.select("game_buildings", {"user_id": f"eq.{uid}", "select": "id", "limit": "1"}):
        store.insert_rows("game_buildings", [{"id": str(uuid.uuid4()), "user_id": uid, "type": t, "level": lv, "x": x, "y": y,
                                               "collected_at": _iso(now)} for t, x, y, lv in START], returning=False)
    return base, True


def _buildings(uid):
    return store.select("game_buildings", {"user_id": f"eq.{uid}", "select": "*", "order": "created_at.asc"})


def _ships(uid, now=None):
    """만드는 중인 배 → {"dock": 상선 또는 None, "pier": 전투함 또는 None}.
    상선은 도크에서, 전투함은 군항 부두에서 따로 한 척씩 만든다 (박사 결정 2026-11-29: 상선을 만드는 동안 전투함을 못 만들어 불편)."""
    rows = store.select("game_ships", {"user_id": f"eq.{uid}", "delivered_at": "is.null", "select": "*",
                                       "order": "created_at.desc", "limit": "10"})
    now = now or _now()
    out = {"dock": None, "pier": None}
    for r in rows:
        k = "pier" if is_war(r["kind"]) else "dock"
        if out[k] is None:
            out[k] = _advance(r, now)
    return out


def _ship(uid, now=None, war=False):
    """만드는 중인 상선(war=False) 또는 전투함(war=True)."""
    return _ships(uid, now)["pier" if war else "dock"]


def _advance(ship, now):
    """공정은 저절로 이어진다 (박사 요청 2026-11-28: 공정마다 누르지 않게).
    지금 공정이 끝났으면 다음 공정을 그 끝난 시각부터 시작한 것으로 하고, 마지막 공정까지 이어서 계산한다.
    마지막 공정이 끝나면 '인도하기'(상선) / '군항 부두로'(전투함) 한 번만 누르면 된다."""
    until = _dt(ship.get("stage_until"))
    stage = ship["stage"]
    changed = False
    while until and until <= now and stage < len(STAGES) - 1:
        stage += 1
        until = until + timedelta(seconds=ship_stage_seconds(ship["kind"], stage))
        changed = True
    if changed:
        store.patch("game_ships", {"id": f"eq.{ship['id']}"}, {"stage": stage, "stage_until": _iso(until)})
        ship["stage"], ship["stage_until"] = stage, _iso(until)
    return ship


def ship_total_left(ship, now):
    """다 만들 때까지 남은 초 (지금 공정 남은 시간 + 남은 공정들)."""
    until = _dt(ship.get("stage_until"))
    left = max(0, int((until - now).total_seconds())) if until else 0
    return left + sum(ship_stage_seconds(ship["kind"], i) for i in range(ship["stage"] + 1, len(STAGES)))


def _run_days(uid):
    return daily_done_days(uid)


def factory_pending(b, run_days, now):
    """공장에 쌓인 생산량 (매일 문제 다 푼 날만, 최대 FACTORY_BUFFER_H 시간)."""
    if b["type"] not in ("cutting", "welding") or b["level"] < 1 or b.get("busy_until"):
        return 0   # 짓는 중·레벨 올리는 중에는 생산하지 않음 (박사 결정 2026-11-29)
    start = _dt(b.get("collected_at")) or now
    if start >= now:
        return 0
    secs = 0.0
    t = start
    while t < now:
        kday = t.astimezone(KST).date()
        nxt = datetime.combine(kday + timedelta(days=1), datetime.min.time(), KST).astimezone(timezone.utc)
        end = min(nxt, now)
        if kday.isoformat() in run_days:
            secs += (end - t).total_seconds()
        t = end
    secs = min(secs, FACTORY_BUFFER_H * 3600)
    rate = PROD_TABLE[b["level"]] * (0.5 if b["type"] == "welding" else 1)
    return int(rate * secs / 3600)


def _rect(b):
    w, h = BUILDINGS[b["type"]]["size"]
    return b["x"], b["y"], w, h


def _berth(buildings, grid):
    """배가 드나드는 물길 (기뢰·장벽을 못 놓는 바다 칸): 도크 앞 한 줄, 군항 부두 옆 두 줄."""
    out = set()
    for o in buildings:
        if o["type"] == "dock":
            out |= {(grid, o["y"] + j) for j in range(BUILDINGS["dock"]["size"][1])}
        if o["type"] == "pier":
            out |= {(grid + i, o["y"] + j) for i in range(2) for j in range(BUILDINGS["pier"]["size"][1])}
    return out


def land_mode(user=None):
    """땅 전체 공격·땅 방어 배치가 켜졌나 (관리자 스위치). land_test 면 관리자 계정만 켜진 것으로 봄."""
    st = settings()
    return bool(st.get("land_battle") or (st.get("land_test") and user and user.get("role") == "admin"))


def stashed(b, grid):
    """땅 방어 배치에서 '보관함'에 있는 것: 바다에 남아 있는 장벽·기뢰 (전투에 안 나옴, 땅으로 옮기면 다시 쓰임)."""
    return b["type"] in SEA_TYPES and b["x"] >= grid


def _free(buildings, btype, x, y, skip_id=None, grid=GRID, sea=SEA, land=None):
    spec = BUILDINGS[btype]
    w, h = spec["size"]
    if y < 0 or y + h > grid:
        return False
    if land is None:
        land = land_mode()
    if land and (spec.get("sea") or btype in ("battery", "asw")):
        # 땅 방어 배치: 장벽·숨은 함정·해안포대·경계 초소는 땅 어디든 (바다에는 새로 못 놓음)
        if x < 0 or x + w > grid:
            return False
    elif spec.get("sea"):
        # 기뢰밭·방파 장벽: 바다 어디든 (도크 앞·부두 옆 물길 빼고)
        if x < grid or x + w > grid + sea:
            return False
        others = [o for o in buildings if o["id"] != skip_id]
        if any((x + i, y + j) in _berth(others, grid) for i in range(w) for j in range(h)):
            return False
    else:
        if x < 0 or x + w > grid:
            return False
        if spec.get("coast") and x + w != grid:
            return False  # 군항 부두·해안포대·대잠 기지는 해안(땅 오른쪽 끝)에만
        if btype == "pier":   # 부두 옆 물길에 기뢰·장벽이 있으면 안 됨
            lane = {(grid + i, y + j) for i in range(2) for j in range(h)}
            if any(o["type"] in SEA_TYPES and (o["x"], o["y"]) in lane for o in buildings if o["id"] != skip_id):
                return False
    for o in buildings:
        if o["id"] == skip_id:
            continue
        ox, oy, ow, oh = _rect(o)
        if x < ox + ow and ox < x + w and y < oy + oh and oy < y + h:
            return False
    return True


def free_spot(buildings, btype, grid=GRID, sea=SEA):
    """처음 따라 하기 등에서 쓸 빈 자리 하나 (가운데에 가까운 곳)."""
    best = None
    for y in range(grid):
        for x in range(grid + sea):
            if _free(buildings, btype, x, y, grid=grid, sea=sea):
                d = (x - grid // 2) ** 2 + (y - grid // 2) ** 2
                if best is None or d < best[0]:
                    best = (d, x, y)
    return (best[1], best[2]) if best else None


# ---- 폐자재 치우기 (땅 위 장애물, 치우면 자원) ----

SCRAP_START = 10                          # 처음 조선소에 흩어진 폐자재 수
SCRAP_DAYS = 3                            # 하루 1개씩 새로 생김 (최근 며칠 것까지만 남음)
SCRAP_REWARD = {"steel": 40, "rods": 20}  # 1개 치울 때 (예시)
SCRAP_KINDS = ("pipe", "plate", "drum")


def scraps(uid, buildings, rows, grid=GRID, now=None):
    """아직 안 치운 폐자재 목록. 자리는 사용자마다 정해져 있고(같은 씨앗), 건물과 겹치면 없는 것으로 봄."""
    cleared = {r["key"][6:] for r in rows if r["key"].startswith("scrap:")}
    taken = set()
    for b in buildings:
        bx, by, bw, bh = _rect(b)
        taken |= {(bx + i, by + j) for i in range(bw) for j in range(bh)}
    c = grid // 2
    out = []

    def pick(sid, rnd):
        for _ in range(30):
            x, y = rnd.randint(1, grid - 5), rnd.randint(1, grid - 2)
            if max(abs(x - c), abs(y - c)) < 5 or (x, y) in taken:
                continue
            taken.add((x, y))
            if sid not in cleared:
                out.append({"id": sid, "x": x, "y": y, "kind": rnd.choice(SCRAP_KINDS)})
            return

    rnd = random.Random(f"scrap:{uid}")
    for i in range(SCRAP_START):
        pick(f"s{i}", rnd)
    first = (_dt(rows[0]["created_at"]) if rows and rows[0].get("created_at") else None)
    if first:
        today = (now or _now()).astimezone(KST).date()
        start = first.astimezone(KST).date()
        for k in range(SCRAP_DAYS):
            d = today - timedelta(days=k)
            if d > start:   # 시작한 날 다음 날부터 하루 1개
                pick(f"d{d.isoformat()}", random.Random(f"scrap:{uid}:{d.isoformat()}"))
    return out


def scrap_blocks(uid, buildings, rows, grid=GRID):
    """자리 검사용: 폐자재를 1칸짜리 가짜 건물로."""
    return [{"id": "scrap:" + p["id"], "type": "scrap", "x": p["x"], "y": p["y"]} for p in scraps(uid, buildings, rows, grid)]


# ---- 오늘 할 일 (4가지 다 하면 작은 보상, 하루 한 번) ----

TODO_REWARD = {"tech": 10, "steel": 200}  # 예시
TODO_KEYS = ("daily", "supply", "crew", "battle")


def _kday(now=None):
    return (now or _now()).astimezone(KST).date().isoformat()


def mark_todo(uid, kind):
    """대원 훈련·전투처럼 장부에 따로 안 남는 일을 '오늘 했음'으로 표시."""
    _add(uid, [{"key": f"todo_{kind}:{_kday()}", "note": "todo"}])


def todo_view(rows, run_today, now=None):
    day = _kday(now)
    keys = {r["key"] for r in rows}
    done = {"daily": bool(run_today), "supply": supply_today(rows, now) > 0,
            "crew": f"todo_crew:{day}" in keys, "battle": f"todo_battle:{day}" in keys}
    return {"items": [{"key": k, "done": done[k]} for k in TODO_KEYS], "reward": TODO_REWARD,
            "claimed": f"todo:{day}" in keys}


# ---- 상태 모으기 ----

def load(user, sync=True):
    uid = user["id"]
    st = settings()
    with _lock(uid):
        now = _now()
        got0 = _par(base=lambda: _base(uid), buildings=lambda: _buildings(uid))
        base, new = got0["base"]
        buildings = _buildings(uid) if new else got0["buildings"]   # 처음 만든 조선소면 새 건물까지 다시 받기
        _finish_due(uid, buildings, None, now)
        _finish_reclaim(uid, base, buildings, now)
        _merge_homes(uid, buildings)
        new_rows = []
        waiting = {"steel": 0, "rods": 0}
        # 장부·배·함대·공장 가동일·공부 기록을 한꺼번에 받기 (공부 보상은 장부와 비교해 나중에 거름)
        got = _par(study=(lambda: study_rewards(uid, st, set())) if sync else (lambda: (None,) + unit_progress(uid, st)),
                   rows=lambda: ledger(uid),
                   ship=lambda: _ships(uid, now),
                   dlv=lambda: _delivered(uid),
                   run_days=lambda: _run_days(uid))
        rows = got["rows"]
        found, book, units = got["study"]
        half = season_half_row(rows, now, st)   # 새 달이면 명성 절반 (한 번만)
        if half:
            _add(uid, [dict(half)])
            rows = rows + [{**half, "created_at": _iso(now)}]
        if sync:
            have = {r["key"] for r in rows}
            found = [r for r in found if r["key"] not in have]
            new_rows, waiting = fit_storage(found, balance(rows), caps(buildings))
            if new_rows:
                _add(uid, [dict(r) for r in new_rows], room=(balance(rows), caps(buildings)))
                rows = rows + [{**r, "created_at": _iso(now)} for r in new_rows]
        # 창고 용량을 넘은 강판·용접봉은 덜어 낸다 (예전 관리자 지급·레벨 낮추기 등으로 넘친 것, 박사 결정 2026-11-29)
        trim = cap_fix_row(balance(rows), caps(buildings)) if buildings else None
        if trim:
            _add(uid, [dict(trim)])
            rows = rows + [{**trim, "created_at": _iso(now)}]
            note_drop(uid, {k: -int(trim.get(k) or 0) for k in STORE_KEYS})
        dlv = got["dlv"]
    return {"uid": uid, "role": user.get("role"), "st": st, "base": base, "new": new, "now": now, "buildings": buildings, "rows": rows,
            "book": book, "units": units, "new_rows": new_rows, "waiting": waiting, "ship": got["ship"]["dock"], "war_build": got["ship"]["pier"],
            "fleet": _fleet(uid, dlv), "delivered_rows": dlv, "run_days": got["run_days"]}


# ---- 월 시즌: 매달 1일 0시(한국 시간)에 명성을 season_keep_pct 만큼만 남김 ----

def season_key(now=None):
    return (now or _now()).astimezone(KST).strftime("%Y-%m")


def season_start(now=None):
    d = (now or _now()).astimezone(KST)
    return datetime(d.year, d.month, 1, tzinfo=KST)


def season_cut(rows, start, keep_pct):
    """시즌 시작 전까지 모인 명성 중 덜어 낼 양 (양수)."""
    before = sum(int(r.get("fame") or 0) for r in rows if (_dt(r.get("created_at")) or start) < start)
    return before - before * int(keep_pct) // 100 if before > 0 else 0


def season_half_row(rows, now, st):
    """이번 시즌 명성 줄이기 장부 줄 (이미 했거나 덜 것이 없으면 None). 열쇠 season:<YYYY-MM>."""
    if not st.get("season_on", True):
        return None
    key = f"season:{season_key(now)}"
    if any(r.get("key") == key for r in rows):
        return None
    cut = season_cut(rows, season_start(now), st.get("season_keep_pct", 50))
    return {"key": key, "fame": -cut, "note": "season"} if cut else None


def fit_storage(found, bal, cap):
    """창고에 들어갈 공부 보상만 고른다.
    강판·용접봉이 창고 자리보다 많은 보상 줄은 장부에 아직 안 쓰고 '창고 대기'로 남긴다
    (사라지지 않음: 자원을 쓰거나 창고를 올려 자리가 나면 다음에 들어온다).
    기술 포인트·완료권만 있는 줄은 창고와 상관없이 바로 들어온다."""
    room = {k: max(0, cap[k] - bal[k]) for k in ("steel", "rods")}
    ok, waiting = [], {"steel": 0, "rods": 0}
    for r in found:
        need = {k: int(r.get(k) or 0) for k in ("steel", "rods")}
        if all(need[k] <= room[k] for k in need):
            ok.append(r)
            for k in need:
                room[k] -= need[k]
        else:
            for k in need:
                waiting[k] += need[k]
    return ok, waiting


def clip_storage(got, bal, cap):
    """한 번에 받는 보상(진수 대금·첫 생산분 선물)을 창고 자리만큼 자른다. 넘치는 만큼은 못 받음."""
    out = dict(got)
    for k in ("steel", "rods"):
        if out.get(k):
            out[k] = max(0, min(int(out[k]), cap[k] - bal[k]))
    return out


def _hq(buildings):
    return next((b for b in buildings if b["type"] == "hq"), None)


def _dock(buildings):
    return next((b for b in buildings if b["type"] == "dock"), None)


def units_done(units):
    return sum(1 for u in units if u["done"])


def hq_need(target, units):
    """본관 target 레벨에 필요한 장 완료 수 (교재 장 수를 넘지 않게)."""
    need = HQ_UNITS[min(target, len(HQ_UNITS) - 1)]
    return min(need, len(units)) if units else need


def exam_passed(rows, target):
    """본관 target 레벨 승급 시험을 통과했나 (장부에 hq_exam:target 줄)."""
    key = f"hq_exam:{target}"
    return any(r["key"] == key for r in rows)


def exam_spec(st):
    counts = {k: int(st[f"hq_exam_{k}"]) for k in EXAM_KINDS}
    total = sum(counts.values())
    return {"counts": counts, "total": total, "pass": min(int(st["hq_exam_pass"]), total)}


def need_idle(buildings, btype):
    """레벨을 올리는 중인 건물은 쓸 수 없음 (박사 요청 2026-11-29). 처음 짓는 중(0레벨)은 원래 못 씀."""
    if any(b["type"] == btype and b["level"] >= 1 and b.get("busy_until") for b in buildings):
        _err(400, "upgrading", type=btype)


def upgrade_block(b, buildings, rows):
    """올릴 수 없는 이유 코드 (없으면 None). rows = 자원 장부 (승급 시험 통과 확인용)."""
    spec = BUILDINGS[b["type"]]
    if b.get("busy_until"):
        return "busy"
    nxt = b["level"] + 1
    if nxt > spec["max"]:
        return "max"
    hq = _hq(buildings)
    if b["type"] == "hq":
        if not exam_passed(rows, nxt):
            return "exam"
    elif hq and nxt > hq["level"]:
        return "hq_level"
    return None


# ---- G2b 방어 시설·무기 ----

def defense_max(btype, hq_lv):
    table = DEFENSE_COUNT.get(btype) or MULTI_COUNT.get(btype)
    if not table:
        return 1
    return table[max(0, min(hq_lv, len(table) - 1))]


def count_table(btype):
    return DEFENSE_COUNT.get(btype) or MULTI_COUNT.get(btype)


def defense_link(btype, st, units):
    """방어 시설과 연결된 교재 장 (index, unit). 관리자 설정 link_* = 장 번호, 0(또는 없는 번호) = 자동."""
    if not units:
        return None, None
    n = int(st.get(f"link_{btype}") or 0)
    i = n - 1 if 1 <= n <= len(units) else DEFENSE_TYPES.index(btype) % len(units)
    return i, units[i]


def chapter_mult(u):
    """장 정답률 → 힘 배수 0.7~1.3 (0.05 단위). 푼 문제가 3개 미만이면 1배."""
    if not u or u.get("acc_n", 0) < 3:
        return None, 1.0
    rate = u["acc_ok"] / u["acc_n"]
    return rate, round((0.7 + 0.6 * rate) * 20) / 20


def _boosted(b, buildings):
    """레이더 탑 사거리 안에 있으면 True (레이더 탑 자신은 제외)."""
    if b["type"] == "radar":
        return False
    w, h = BUILDINGS[b["type"]]["size"]
    cx, cy = b["x"] + w / 2, b["y"] + h / 2
    rng = DEFENSE_STATS["radar"]["range"]
    return any(o["type"] == "radar" and o["level"] >= 1 and max(abs(o["x"] + 0.5 - cx), abs(o["y"] + 0.5 - cy)) <= rng
               for o in buildings)


def defense_info(b, st, units, buildings):
    stats = DEFENSE_STATS[b["type"]]
    lm = 1 + 0.25 * (max(b["level"], 1) - 1)
    idx, u = defense_link(b["type"], st, units)
    rate, mult = chapter_mult(u)
    boost = _boosted(b, buildings)
    dmg = stats["dmg"] * lm * mult * (1 + (DEFENSE_STATS["radar"]["buff"] / 100 if boost else 0))
    out = {"hp": int(stats["hp"] * lm * (mult if b["type"] == "wall" else 1)), "dmg": int(round(dmg)), "range": stats["range"],
           "mult": mult, "rate": None if rate is None else round(rate * 100), "n": u["acc_n"] if u else 0,
           "boost": boost, "unit": None}
    if b["type"] == "radar":
        out["buff"] = int(round(stats["buff"] * lm * mult))
    if u:
        out["unit"] = {"key": u["key"], "title": u["title"], "pdf_page": u["pdf_page"], "no": idx + 1}
    return out


def weapon_levels(base):
    w = dict((base or {}).get("weapons") or {})
    w["gun"] = max(1, int(w.get("gun") or 1))
    return {k: int(w.get(k) or 0) for k in WEAPONS}


def weapon_power(kind, lv):
    return int(round(WEAPONS[kind]["power"] * (1 + 0.25 * (max(lv, 1) - 1)))) if lv else 0


def weapon_up_cost(lv):
    return {"steel": 200 * lv, "rods": 100 * lv, "tech": 10 * lv}


def hull_up_cost(kind, h):
    sp = WARSHIPS[kind]
    return {"steel": sp["steel"] // 2 * h, "rods": sp["rods"] // 2 * h, "tech": 5 * h}


def ship_weapons(f):
    w = f.get("weapons")
    if not isinstance(w, list) or not w:
        w = ["gun"]   # 처음엔 함포 하나
    return [k for k in w if k in WEAPONS][:WARSHIPS[f["kind"]]["slots"]]


def _seats(kind):
    """전투함 한 척에 태울 수 있는 대원 자리."""
    import game_raid
    return game_raid.CAPACITY.get(kind, 0)


def auto_arms(kind, wl, have=None):
    """빈 무기 칸에 연구한 무기를 자동으로 채움 (이미 단 것은 그대로, 연구 순서대로)."""
    arms = list(have or ["gun"])
    for k in WEAPONS:
        if len(arms) >= WARSHIPS[kind]["slots"]:
            break
        if wl.get(k) and k not in arms:
            arms.append(k)
    return arms


def warship_stats(f, wl):
    """전투함 체력·공격력 (선체 레벨 + 단 무기 레벨)."""
    sp = WARSHIPS[f["kind"]]
    hull = int(f.get("hull") or 1)
    arms = ship_weapons(f)
    return {"hull": hull, "weapons": arms, "max_hp": int(sp["hp"] * (1 + 0.2 * (hull - 1))),
            "attack": int(sp["power"] * (1 + 0.15 * (hull - 1))) + sum(weapon_power(k, wl.get(k, 0)) for k in arms),
            "damage": int(f.get("damage") or 0)}


def weapons_view(base, buildings, hq_lv):
    wl = weapon_levels(base)
    academy = next((b for b in buildings if b["type"] == "academy"), None)
    ac = academy["level"] if academy else 0
    out = []
    for k, sp in WEAPONS.items():
        lv = wl[k]
        item = {"kind": k, "level": lv, "power": weapon_power(k, lv or 1), "academy": sp["academy"], "tech": sp["tech"],
                "lock": None, "next": None}
        if not lv:
            item["lock"] = "academy" if ac < sp["academy"] else None
        else:
            nxt = lv + 1
            item["next"] = {"level": nxt, "cost": weapon_up_cost(lv), "power": weapon_power(k, nxt),
                            "block": "max" if nxt > MAX_LEVEL else "hq_level" if nxt > hq_lv else None}
        out.append(item)
    return {"academy": ac, "list": out}


def view(s, lang="ko"):
    st, now, buildings = s["st"], s["now"], s["buildings"]
    bal = balance(s["rows"])
    cap = caps(buildings)
    hq = _hq(buildings)
    hq_lv = hq["level"] if hq else 1
    base = s["base"]
    busy_n = busy_count(buildings, base)
    run_today = daily.today(now).isoformat() in s["run_days"]
    units = s["units"]
    done_n = units_done(units)
    land = bool(st.get("land_battle") or (st.get("land_test") and s.get("role") == "admin"))   # 땅 방어 배치 (관리자 스위치)
    out_b = []
    pending = {"steel": 0, "rods": 0}
    last_seen = _dt(s["base"].get("last_seen_at"))
    for b in buildings:
        p = factory_pending(b, s["run_days"], now)
        if b["type"] == "cutting":
            pending["steel"] += p
        elif b["type"] == "welding":
            pending["rods"] += p
        nxt = b["level"] + 1
        spec = BUILDINGS[b["type"]]
        item = {"id": b["id"], "type": b["type"], "level": b["level"], "x": b["x"], "y": b["y"],
                "w": spec["size"][0], "h": spec["size"][1], "fixed": bool(spec.get("fixed")),
                "coast": bool(spec.get("coast")) and not (land and b["type"] in ("battery", "asw")),
                "busy_until": b.get("busy_until"), "pending": p,
                "just_done": bool(b.get("finished_at") and last_seen and _dt(b["finished_at"]) > last_seen),
                "block": upgrade_block(b, buildings, s["rows"])}
        if nxt <= spec["max"]:
            item["next"] = {"level": nxt, "cost": cost(b["type"], nxt), "seconds": build_seconds(nxt)}
            if b["type"] == "hq":
                item["next"]["exam"] = {**exam_spec(st), "passed": exam_passed(s["rows"], nxt)}
        if b.get("busy_until"):
            left = max(0, int((_dt(b["busy_until"]) - now).total_seconds()))
            item["left"] = left
            item["total"] = max(left, build_seconds(min(b["level"] + 1, len(LEVEL_TIME) - 1)))   # 진행 막대용
            item["speed"] = {"tech": math.ceil(left / TECH_SECONDS), "passes": 1}
        if b["type"] in ("cutting", "welding"):
            item["rate"] = int(PROD_TABLE[max(b["level"], 1)] * (0.5 if b["type"] == "welding" else 1))
        if b["type"] == "yard":
            item["cap"] = CAP_TABLE[max(b["level"], 1)]
        if b["type"] == "rodstore":
            item["cap"] = int(CAP_TABLE[max(b["level"], 1)] * 0.6)
        if b["type"] == "pier":
            item["fleet_cap"] = max(b["level"], 1) + 1
        if b["type"] == "rally":   # 집결장: 대원 자리 (사람 1자리, 장비 2자리)
            import game_raid
            a, k = game_raid.RALLY_ROOM
            item["room"] = a + k * (max(b["level"], 1) - 1)
            item["room_step"] = k
        if spec.get("defense"):
            item["defense"] = defense_info(b, st, units, buildings)
            item["sea"] = bool(spec.get("sea")) and not land
            if land and stashed(b, grid_of(s["base"])):
                item["stashed"] = True   # 보관함 (바다): 전투에 안 나옴, 땅으로 옮기면 다시 쓰임
            if spec.get("instant"):
                item["instant"] = True
        out_b.append(item)
    catalog = []
    for t, spec in BUILDINGS.items():
        if t in ("hq", "dock") or spec.get("gone"):
            continue
        have = sum(1 for b in buildings if b["type"] == t)
        item = {"type": t, "cost": cost(t, 1), "seconds": 0 if spec.get("instant") else build_seconds(1), "unlock": spec["unlock"],
                "locked": hq_lv < spec["unlock"], "w": spec["size"][0], "h": spec["size"][1],
                "coast": bool(spec.get("coast")) and not (land and t in ("battery", "asw"))}
        if spec.get("defense"):
            mx = defense_max(t, hq_lv)
            nxt_hq = next((lv for lv in range(hq_lv + 1, len(DEFENSE_COUNT[t])) if DEFENSE_COUNT[t][lv] > mx), None)
            item.update({"defense": True, "have": have, "max": mx, "full": not item["locked"] and have >= mx,
                         "more_at": nxt_hq, "sea": bool(spec.get("sea")) and not land,
                         "instant": bool(spec.get("instant"))})
        elif t in MULTI_COUNT:
            mx = defense_max(t, hq_lv)
            nxt_hq = next((lv for lv in range(hq_lv + 1, len(MULTI_COUNT[t])) if MULTI_COUNT[t][lv] > mx), None)
            if have and have >= mx and not nxt_hq:
                continue
            item.update({"have": have, "max": mx, "full": not item["locked"] and have >= mx, "more_at": nxt_hq})
        elif have:
            continue
        catalog.append(item)
    ship = s["ship"]
    dock = _dock(buildings)
    dlv = s.get("delivered_rows")
    if dlv is None:
        dlv = _delivered(s["uid"])
    delivered = [d for d in dlv if not is_war(d["kind"])]
    delivered_kinds = {d["kind"] for d in delivered}
    ships = []
    for k, sp in SHIPS.items():
        lock = None
        if not dock or dock["level"] < sp["dock"]:
            lock = "dock"
        ships.append({"kind": k, "cost": {"steel": sp["steel"], "rods": sp["rods"]}, "fame": sp["fame"], "pay": sp["pay"],
                      "first_bonus": FIRST_SHIP_PASSES if k not in delivered_kinds else 0,
                      "dock": sp["dock"], "units": sp["units"], "lock": lock,
                      "seconds": sum(ship_stage_seconds(k, i) for i in range(len(STAGES)))})
    def _ship_out(ship):
        if not ship:
            return None
        until = _dt(ship.get("stage_until"))
        stage_left = max(0, int((until - now).total_seconds())) if until else 0
        left = ship_total_left(ship, now)
        # left = 다 만들 때까지 (공정은 저절로 이어짐), stage_left = 지금 공정이 끝날 때까지 (지도 그림을 바꿀 때)
        return {"id": ship["id"], "kind": ship["kind"], "war": is_war(ship["kind"]), "stage": ship["stage"],
                "left": left, "stage_left": stage_left, "ready": left == 0,
                "stage_seconds": ship_stage_seconds(ship["kind"], ship["stage"]),
                "speed": {"tech": math.ceil(left / TECH_SECONDS), "passes": 1}}
    ship_out = _ship_out(ship)                 # 도크: 상선
    war_out = _ship_out(s.get("war_build"))    # 군항 부두: 전투함
    fleet = s.get("fleet") or []
    fcap = fleet_cap(buildings)
    building_war = 1 if war_out else 0
    warships = []
    for k, sp in WARSHIPS.items():
        warships.append({"kind": k, "cost": {"steel": sp["steel"], "rods": sp["rods"]}, "hp": sp["hp"], "power": sp["power"],
                         "slots": sp["slots"], "pier": sp["pier"], "hq": sp["hq"], "seats": _seats(k),
                         "lock": warship_block(k, buildings, hq_lv, len(fleet) + building_war, fcap),
                         "seconds": sum(ship_stage_seconds(k, i) for i in range(len(STAGES)))})
    count = {}
    fleet_out = []
    wl = weapon_levels(base)
    for f in fleet:
        count[f["kind"]] = count.get(f["kind"], 0) + 1
        sp = WARSHIPS[f["kind"]]
        ws = warship_stats(f, wl)
        nh = ws["hull"] + 1
        rep_end = _dt(f.get("repair_until"))
        if rep_end:
            left = max(0, int((rep_end - now).total_seconds()))
            ws["repair_left"] = left
            ws["repair_speed"] = {"tech": math.ceil(left / TECH_SECONDS), "passes": 1}
        elif ws["damage"]:
            ws["repair"] = {"rods": ws["damage"] * 1, "seconds": ws["damage"] * 6}
        fleet_out.append({"id": f["id"], "kind": f["kind"], "no": count[f["kind"]], "hp": sp["hp"], "power": sp["power"],
                          "slots": sp["slots"], "seats": _seats(f["kind"]), **ws,
                          "hull_next": {"level": nh, "cost": hull_up_cost(f["kind"], ws["hull"]),
                                        "block": "max" if nh > MAX_LEVEL else "hq_level" if nh > hq_lv else None}})
    rewards = summarize(s["new_rows"])
    tut = tutorial(s, buildings, ship, delivered)
    data = {
        "enabled": st["enabled"], "now": _iso(now), "resources": bal, "caps": cap, "pending": pending,
        "waiting": s.get("waiting") or {"steel": 0, "rods": 0},
        "dropped": take_dropped(s["uid"]),   # 이번에 창고가 차서 버려진 강판·용접봉 (없으면 null)
        "builders": {"total": BUILDERS, "busy": busy_n}, "run_today": run_today,
        "hq_level": hq_lv, "grid": grid_of(base), "sea": sea_of(base), "buildings": out_b, "catalog": catalog,
        "land_battle": land,
        "ships": ships, "ship": ship_out, "war_build": war_out, "delivered": [d["kind"] for d in delivered],
        "warships": warships, "fleet": {"cap": fcap, "ships": fleet_out, "building": building_war},
        "reclaim": reclaim_view(base, hq_lv, busy_n, now),
        "crews": _crews_brief(base, buildings),
        "weapons": weapons_view(base, buildings, hq_lv),
        "units": {"done": done_n, "total": len(units),
                  "next": next(({"key": u["key"], "title": u["title"], "pdf_page": u["pdf_page"], "seen": u["seen"],
                                 "pages": u["pages"], "correct": u["correct"]} for u in units if not u["done"]), None),
                  "rule": {"pages_pct": st["unit_pages_pct"], "correct": st["unit_correct"]}},
        "book_id": s["book"]["id"] if s["book"] else None,
        "rewards": rewards, "tutorial": tut,
        "speed_rule": {"tech_minutes": TECH_SECONDS // 60, "pass_hours": PASS_SECONDS // 3600},
        "earn": {k: st[k] for k in ("daily_done_steel", "daily_ok_rods", "daily_ok_rods_short", "redo_tech", "live_ok_rods",
                                     "tutor_ok_tech", "unit_done_tech", "practice_steel", "pass_day_max", "pass_high_score",
                                     "pass_jump", "supply_steel", "supply_rods", "supply_day_max")},
        "supply": {**supply_spec(st), "done_today": supply_today(s["rows"], now)},
        "swap": {"rate": max(1, int(st["swap_rate"])), "day_max": int(st["swap_day_max"]), "used": swap_today(s["rows"], now)},
        "gifts": unseen_gifts(s["rows"], now),
        "scraps": scraps(s["uid"], buildings, s["rows"], grid_of(base), now),
        "scrap_reward": SCRAP_REWARD,
        "todo": todo_view(s["rows"], run_today, now),
    }
    data["tips"] = tips(data, s)
    return data


def warship_block(kind, buildings, hq_lv, used, cap):
    """전투함을 만들 수 없는 이유 (없으면 None). used = 함대 + 지금 군항 부두에서 만드는 전투함.
    전투함은 군항 부두에서 만든다: 부두가 없으면 pier, 부두 레벨이 모자라면 pier_level."""
    sp = WARSHIPS[kind]
    if sp.get("soon"):
        return "soon"
    if hq_lv < sp["hq"]:
        return "hq"
    pier = _pier(buildings)
    if cap <= 0 or not pier or pier["level"] < 1:
        return "pier"
    if pier["level"] < sp["pier"]:
        return "pier_level"
    if used >= cap:
        return "fleet_full"
    return None


def _crews_brief(base, buildings):
    """집결장에 보일 대원: 종류별 싸울 수 있는 수·부상·자리."""
    import game_raid
    c = game_raid.get_crews(base)
    hurt = game_raid.hurt_counts(c)
    return {"have": game_raid.available(c), "hurt": sum(hurt.values()), "used": game_raid.seats_used(c),
            "cap": game_raid.crew_cap(buildings), "hurt_until": min([h[2] for h in c["hurt"]], default=None)}


def reclaim_view(base, hq_lv, busy_n, now):
    """간척은 없앰(큰 땅). 옛 조선소도 불러올 때 큰 땅으로 옮기므로 보통 None."""
    if reclaim_stage(base) >= LAND_STAGE:
        return None
    stage = reclaim_stage(base)
    out = {"stage": stage, "max": len(RECLAIM) - 1, "open": RECLAIM_OPEN, "grid": grid_of(base), "sea": sea_of(base),
           "next": None, "block": None}
    end = _dt(base.get("reclaim_until"))
    if end:
        left = max(0, int((end - now).total_seconds()))
        out["left"] = left
        out["speed"] = {"tech": math.ceil(left / TECH_SECONDS), "passes": 1}
    if stage + 1 < len(RECLAIM):
        g, sea, hq, steel, rods, secs = RECLAIM[stage + 1]
        out["next"] = {"stage": stage + 1, "grid": g, "sea": sea, "hq": hq, "cost": {"steel": steel, "rods": rods},
                       "seconds": secs}
        out["block"] = reclaim_block(base, hq_lv, busy_n)
    return out


def reclaim_block(base, hq_lv, busy_n):
    stage = reclaim_stage(base)
    if reclaim_busy(base):
        return "busy"
    if stage + 1 >= len(RECLAIM):
        return "max"
    if stage + 1 > RECLAIM_OPEN:
        return "soon"
    if hq_lv < RECLAIM[stage + 1][2]:
        return "hq_level"
    if busy_n >= BUILDERS:
        return "builders"
    return None


def summarize(rows):
    """새로 받은 공부 보상 묶음 (화면 위 '공부해서 받은 자원')."""
    if not rows:
        return None
    tot = {"steel": 0, "rods": 0, "tech": 0, "passes": 0}
    why = {}
    for r in rows:
        for k in tot:
            tot[k] += int(r.get(k) or 0)
        n = r.get("note") or ""
        why[n] = why.get(n, 0) + 1
    return {**tot, "why": why}


def tutorial(s, buildings, ship, delivered):
    """처음 따라 하기 5단계 (게임 상태로 판단, 저장하는 건 '끝/끄기' 하나)."""
    keys = {r["key"].split(":")[0] for r in s["rows"]}
    hq = _hq(buildings)
    steps = [
        ("daily", "daily_done" in keys),
        ("yard", any(b["type"] == "yard" for b in buildings)),
        ("collect", "collect" in keys),
        ("ship", bool(ship) or bool(delivered) or bool(s.get("fleet"))),
        ("hq", bool(hq and hq["level"] >= 2) or bool(hq and hq.get("busy_until"))),  # 승급 시험 → 올리기
    ]
    # 이미 한 일은 건너뜀 (점검 방8): 뒤 단계를 했으면 앞 단계도 한 것으로 보고, 본관을 올렸으면 따라 하기는 끝
    last_ok = max((i for i, (_, ok) in enumerate(steps) if ok), default=-1)
    steps = [(k, ok or i < last_ok) for i, (k, ok) in enumerate(steps)]
    cur = next((i for i, (_, ok) in enumerate(steps) if not ok), None)
    done = bool(s["base"].get("tutorial_done")) or cur is None or steps[-1][1]
    spot = None
    if not done and steps[cur][0] == "yard":
        spot = free_spot(buildings, "yard", grid_of(s["base"]), sea_of(s["base"]))
    return {"done": done, "step": cur, "steps": [{"id": k, "ok": ok} for k, ok in steps],
            "spot": {"x": spot[0], "y": spot[1]} if spot else None}


def tips(d, s):
    """웰디의 '오늘의 할 일' (우선순위 순, 앞의 것부터 말함). 글은 앱 언어 파일에서."""
    out = []
    if not d["run_today"]:
        out.append({"id": "daily", "steel": d["earn"]["daily_done_steel"]})
    done = [b for b in d["buildings"] if b["just_done"]]
    if done:
        out.append({"id": "built", "type": done[0]["type"], "level": done[0]["level"]})
    for sh in (d["ship"], d.get("war_build")):
        if sh and sh["ready"]:
            out.append({"id": "ship_ready", "kind": sh["kind"], "stage": sh["stage"]})
            break
    if d["pending"]["steel"] + d["pending"]["rods"] >= 30:
        out.append({"id": "collect", "steel": d["pending"]["steel"], "rods": d["pending"]["rods"]})
    w = d.get("waiting") or {}
    if w.get("steel", 0) + w.get("rods", 0) > 0:
        out.append({"id": "full", "steel": w.get("steel", 0), "rods": w.get("rods", 0)})
    hq = next((b for b in d["buildings"] if b["type"] == "hq"), None)
    if hq and hq["block"] == "exam" and hq.get("next") and d["builders"]["busy"] < d["builders"]["total"] \
            and _afford(d["resources"], hq["next"]["cost"]):
        ex = hq["next"]["exam"]
        out.append({"id": "exam", "level": hq["next"]["level"], "total": ex["total"], "pass": ex["pass"]})
    if d["builders"]["busy"] < d["builders"]["total"]:
        bal = d["resources"]
        cands = [b for b in d["buildings"] if not b["block"] and b.get("next") and _afford(bal, b["next"]["cost"])]
        cands += [c for c in d["catalog"] if not c["locked"] and not c.get("defense") and _afford(bal, c["cost"])]
        if cands:
            c = min(cands, key=lambda c: (c.get("next") or c)["cost"]["steel"])
            out.append({"id": "idle", "type": c["type"]})
    if not d["ship"]:
        free = [x for x in d["ships"] if not x["lock"]]
        if free:
            out.append({"id": "ship_idle", "kind": free[-1]["kind"]})
    fl = d["fleet"]
    if fl["cap"] == 0 and any(c["type"] == "pier" and not c["locked"] for c in d["catalog"]):
        out.append({"id": "pier", "n": 2})
    elif fl["cap"] > len(fl["ships"]) + fl["building"] and not d.get("war_build"):
        free = [x for x in d["warships"] if not x["lock"]]
        if free:
            out.append({"id": "warship", "kind": free[-1]["kind"], "n": len(fl["ships"]), "cap": fl["cap"]})
    ships = fl["ships"]
    hurt = [x for x in ships if x.get("repair")]
    if hurt:
        out.append({"id": "repair", "kind": hurt[0]["kind"], "no": hurt[0]["no"]})
    ready = [x for x in ships if not x.get("damage") and "repair_left" not in x]
    if ready:
        import game_battle
        best = game_battle._stage_best(s["rows"])
        nxt = next((i for i in range(1, len(game_battle.PIRATE_STAGES) + 1) if best.get(i, 0) < 3
                    and (i == 1 or best.get(i - 1, 0) >= 1)), None)
        if nxt:
            out.append({"id": "pirate", "lv": nxt, "n": len(ready)})
    defs = [b for b in d["buildings"] if b.get("defense") and b["level"] >= 1]
    if d["hq_level"] >= 2 and not defs:
        out.append({"id": "defense"})
    weak = [b for b in defs if b["defense"]["mult"] < 1 and b["defense"]["unit"]]
    if weak:
        w0 = min(weak, key=lambda b: b["defense"]["mult"])
        out.append({"id": "weak", "type": w0["type"], "unit": w0["defense"]["unit"]["title"], "rate": w0["defense"]["rate"],
                    "mult": w0["defense"]["mult"], "bid": w0["id"]})
    rc = d["reclaim"] or {}
    if d["resources"]["passes"] > 0 and (any(b.get("busy_until") for b in d["buildings"]) or "left" in rc):
        out.append({"id": "pass", "n": d["resources"]["passes"]})
    if d["builders"]["busy"] < d["builders"]["total"] and not any(t["id"] in ("idle", "exam", "collect") for t in out):
        # 지을 것도 만들 배도 못 고를 만큼 자원이 모자람 → 자재 조달 문제로 벌기
        out.append({"id": "supply", "steel": d["earn"]["supply_steel"], "rods": d["earn"]["supply_rods"]})
    if not out:
        out.append({"id": "study"})
    return out


def _seen(uid, now):
    store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"last_seen_at": _iso(now)})


# ---- 같은 반 친구 진수 알림 ----

def _announce(user, kind, ship_id):
    try:
        courses = manage.course_ids_of(user["id"])
    except Exception as e:  # noqa: BLE001
        print("[game] 반 못 읽음", str(e)[:120], flush=True)
        return
    if not courses:
        return
    now = _now()
    with _launch_lock:
        _launches.append({"id": ship_id, "user_id": user["id"], "name": user.get("name") or "", "kind": kind,
                          "courses": set(courses), "at": now})
        _launches[:] = [e for e in _launches if (now - e["at"]).total_seconds() <= LAUNCH_KEEP][-50:]
    # 같은 반 친구 휴대폰에도 알림 (나 빼고, 뒤에서)
    threading.Thread(target=_push_launch, args=(dict(user), set(courses)), daemon=True).start()


def _push_launch(user, courses):
    try:
        mates = {s["id"] for cid in courses for s in manage._students_of(cid)[0]
                 if s.get("status") == "active" and s["id"] != user["id"]}
        push.send(mates, "launch", name=user.get("name") or "")
    except Exception as e:  # noqa: BLE001
        print("[game] 진수 알림 실패", str(e)[:120], flush=True)


def has_recent_launch():
    now = _now()
    with _launch_lock:
        return any((now - e["at"]).total_seconds() <= LAUNCH_KEEP for e in _launches)


def recent_launches(me):
    """me = {"id", "courses"}: 같은 반 친구(나 빼고)의 최근 진수 (최대 3개, 오래된 것부터)."""
    if not settings()["enabled"]:
        return []
    now = _now()
    mine = set(me.get("courses") or ())
    with _launch_lock:
        out = [{"id": e["id"], "name": e["name"], "kind": e["kind"], "at": _iso(e["at"])} for e in _launches
               if (now - e["at"]).total_seconds() <= LAUNCH_KEEP and e["user_id"] != me["id"] and e["courses"] & mine]
    return out[-3:]


# ---- 관리자 지급 알림 (박사 승인 2026-11-28: "선생님이 강판 5000을 보냈어요!") ----

def _gift_amt(r):
    """지급 줄에서 받은 것(양수)만."""
    return {k: int(r.get(k) or 0) for k in GRANT_KEYS if int(r.get(k) or 0) > 0}


def unseen_gifts(rows, now):
    """아직 '받았어요'를 안 누른 지급 (최근 GIFT_DAYS 일, 받은 것이 있는 줄만, 오래된 것부터)."""
    seen = {r["key"][len("gift_seen:"):] for r in rows if r["key"].startswith("gift_seen:")}
    out = []
    for r in rows:
        if not r["key"].startswith("admin:"):
            continue
        gid = r["key"][len("admin:"):]
        at = _dt(r.get("created_at"))
        amt = _gift_amt(r)
        if gid in seen or not amt or (at and (now - at).total_seconds() > GIFT_DAYS * 86400):
            continue
        note = r.get("note") or ""
        out.append({"id": gid, **amt, "memo": note.split("|", 2)[2] if note.count("|") >= 2 else "", "at": r.get("created_at")})
    return out


def _push_gift(uid, gid, amt, memo):
    now = _now()
    with _launch_lock:
        _gifts.append({"id": gid, "user_id": uid, "amt": amt, "memo": memo, "at": now})
        _gifts[:] = [g for g in _gifts if (now - g["at"]).total_seconds() <= GIFT_KEEP][-200:]


def has_recent_gift():
    now = _now()
    with _launch_lock:
        return any((now - g["at"]).total_seconds() <= GIFT_KEEP for g in _gifts)


def recent_gifts(uid):
    """앱 어디서든 띄울 내 지급 알림 (최근 GIFT_KEEP 초, 게임 화면에서 받았어요를 누르면 빠짐)."""
    now = _now()
    with _launch_lock:
        return [{"id": g["id"], **g["amt"], "memo": g["memo"], "at": _iso(g["at"])} for g in _gifts
                if g["user_id"] == uid and (now - g["at"]).total_seconds() <= GIFT_KEEP]


class GiftSeenBody(BaseModel):
    ids: list[str]


@router.post("/game/gifts/seen")
def gifts_seen(body: GiftSeenBody, user=Depends(need_player)):
    uid = user["id"]
    with _lock(uid):
        mine = {r["key"][len("admin:"):] for r in ledger(uid) if r["key"].startswith("admin:")}
        ids = [i for i in body.ids[:50] if i in mine]
        _add(uid, [{"key": f"gift_seen:{i}", "note": "gift_seen"} for i in ids])
    with _launch_lock:
        _gifts[:] = [g for g in _gifts if not (g["user_id"] == uid and g["id"] in ids)]
    return _fresh(user)


# ---- API ----

@router.get("/game/state")
def game_state(lang: str = "ko", user=Depends(need_player)):
    try:
        s = load(user)
    except RuntimeError as e:
        m = str(e)
        print("[game] state 실패", m[:300], flush=True)
        if "game_" in m and ("PGRST205" in m or "42P01" in m or "42501" in m or "does not exist" in m or "schema cache" in m):
            _err(503, "need_sql")  # step15-game.sql 을 아직 안 돌림 (또는 권한 줄 빠짐)
        raise
    out = view(s, lang)
    _seen(s["uid"], s["now"])
    return out


def _fresh(user):
    return view(load(user, sync=False))


class BuildBody(BaseModel):
    type: str
    x: int
    y: int


@router.post("/game/build")
def build(body: BuildBody, user=Depends(need_player)):
    uid = user["id"]
    spec = BUILDINGS.get(body.type)
    if not spec or body.type in ("hq", "dock") or spec.get("gone"):
        _err(400, "bad_type")
    with _lock(uid):
        now = _now()
        got = _par(prep=lambda: _prep(uid, now), rows=lambda: ledger(uid))
        base, buildings = got["prep"]
        hq = _hq(buildings)
        hq_lv = hq["level"] if hq else 1
        have = sum(1 for b in buildings if b["type"] == body.type)
        if spec.get("defense") or body.type in MULTI_COUNT:
            if hq_lv < spec["unlock"]:
                _err(400, "hq_level")
            if have >= defense_max(body.type, hq_lv):
                _err(400, "def_full", n=defense_max(body.type, hq_lv))
        elif have:
            _err(400, "already")
        if hq_lv < spec["unlock"]:
            _err(400, "hq_level")
        if not spec.get("instant") and busy_count(buildings, base) >= BUILDERS:
            _err(400, "builders")
        blocks = scrap_blocks(uid, buildings, got["rows"], grid_of(base))
        if not _free(buildings + blocks, body.type, body.x, body.y, grid=grid_of(base), sea=sea_of(base), land=land_mode(user)):
            _err(400, "spot")
        price = cost(body.type, 1)
        if not _afford(balance(got["rows"]), price):
            _err(400, "money")
        bid = str(uuid.uuid4())
        _spend(uid, f"build:{bid}", price, body.type)
        if spec.get("instant"):   # 방파 장벽: 작업 반장 없이 바로 한 칸
            store.insert_rows("game_buildings", [{"id": bid, "user_id": uid, "type": body.type, "level": 1, "x": body.x,
                                                   "y": body.y, "collected_at": _iso(now)}], returning=False)
        else:
            store.insert_rows("game_buildings", [{"id": bid, "user_id": uid, "type": body.type, "level": 0, "x": body.x, "y": body.y,
                                                   "busy_until": _iso(now + timedelta(seconds=build_seconds(1))),
                                                   "collected_at": _iso(now + timedelta(seconds=build_seconds(1)))}], returning=False)
    return _fresh(user)


class IdBody(BaseModel):
    id: str


def _get_building(uid, bid):
    try:
        uuid.UUID(bid)
    except ValueError:
        _err(404, "not_found")
    rows = store.select("game_buildings", {"id": f"eq.{bid}", "user_id": f"eq.{uid}", "select": "*"})
    if not rows:
        _err(404, "not_found")
    return rows[0]


@router.post("/game/upgrade")
def upgrade(body: IdBody, user=Depends(need_player)):
    uid = user["id"]
    st = settings()
    with _lock(uid):
        now = _now()
        base, buildings = _prep(uid, now)
        b = next((x for x in buildings if x["id"] == body.id), None)
        if not b:
            _err(404, "not_found")
        why = upgrade_block(b, buildings, ledger(uid))
        if why:
            _err(400, why)
        if b["type"] in ("dock", "pier"):
            making = _ships(uid, now)
            if b["type"] == "dock" and making["dock"]:
                _err(400, "dock_ship")   # 배를 만드는 중에는 도크를 올릴 수 없음 (박사 결정 2026-11-29)
            if b["type"] == "pier" and making["pier"]:
                _err(400, "pier_ship")   # 전투함을 만드는 중에는 군항 부두를 올릴 수 없음
        instant = BUILDINGS[b["type"]].get("instant")
        if not instant and busy_count(buildings, base) >= BUILDERS:
            _err(400, "builders")
        nxt = b["level"] + 1
        price = cost(b["type"], nxt)
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        _spend(uid, f"up:{b['id']}:{nxt}", price, b["type"])
        if instant:   # 방파 장벽은 바로 올라감
            store.patch("game_buildings", {"id": f"eq.{b['id']}"}, {"level": nxt, "finished_at": _iso(now)})
        else:
            fields = {"busy_until": _iso(now + timedelta(seconds=build_seconds(nxt)))}
            if b["type"] in ("cutting", "welding"):  # 올리기 전에 쌓인 것은 먼저 받기
                _collect_one(uid, b, buildings, now)
            store.patch("game_buildings", {"id": f"eq.{b['id']}"}, fields)
    return _fresh(user)


class MoveBody(BaseModel):
    id: str
    x: int
    y: int


@router.post("/game/move")
def move(body: MoveBody, user=Depends(need_player)):
    uid = user["id"]
    with _lock(uid):
        base, buildings = _prep(uid, _now())
        b = next((x for x in buildings if x["id"] == body.id), None)
        if not b:
            _err(404, "not_found")
        if BUILDINGS[b["type"]].get("fixed"):
            _err(400, "fixed")
        blocks = scrap_blocks(uid, buildings, ledger(uid), grid_of(base))
        if not _free(buildings + blocks, b["type"], body.x, body.y, skip_id=b["id"], grid=grid_of(base), sea=sea_of(base), land=land_mode(user)):
            _err(400, "spot")
        store.patch("game_buildings", {"id": f"eq.{b['id']}"}, {"x": body.x, "y": body.y})
    return _fresh(user)


@router.post("/game/scrap/clear")
def scrap_clear(body: IdBody, user=Depends(need_player)):
    """폐자재 1개 치우기 → 자원 조금 (창고가 차면 넘치는 만큼은 사라짐)."""
    uid = user["id"]
    with _lock(uid):
        base, buildings = _prep(uid, _now())
        rows = ledger(uid)
        if not any(p["id"] == body.id for p in scraps(uid, buildings, rows, grid_of(base))):
            _err(404, "not_found")
        bal, cap = balance(rows), caps(buildings)
        got = clip_for(uid, SCRAP_REWARD, bal, cap)
        _add(uid, [{"key": f"scrap:{body.id}", **got, "note": "scrap"}])
    return _fresh(user)


@router.post("/game/todo/claim")
def todo_claim(user=Depends(need_player)):
    uid = user["id"]
    s = load(user, sync=False)
    run_today = daily.today(s["now"]).isoformat() in s["run_days"]
    t = todo_view(s["rows"], run_today, s["now"])
    if t["claimed"]:
        _err(400, "already")
    if not all(i["done"] for i in t["items"]):
        _err(400, "todo_left")
    _add(uid, [{"key": f"todo:{_kday(s['now'])}", **TODO_REWARD, "note": "todo"}])   # 같은 열쇠는 두 번 안 써짐
    return _fresh(user)


def _collect_one(uid, b, buildings, now, run_days=None, bal=None, cap=None):
    run_days = run_days if run_days is not None else _run_days(uid)
    amt = factory_pending(b, run_days, now)
    kind = "steel" if b["type"] == "cutting" else "rods"
    if amt > 0:
        bal = bal if bal is not None else balance(ledger(uid))
        cap = cap if cap is not None else caps(buildings)
        room = max(0, cap[kind] - bal[kind])
        note_drop(uid, {kind: amt - min(amt, room)})
        amt = min(amt, room)
    if amt > 0:
        _add(uid, [{"key": f"collect:{b['id']}:{_iso(now)}", kind: amt, "note": "collect"}], room=(bal, cap))
        if bal is not None:
            bal[kind] += amt
    store.patch("game_buildings", {"id": f"eq.{b['id']}"}, {"collected_at": _iso(now)})
    return kind, amt


@router.post("/game/collect")
def collect(user=Depends(need_player)):
    """공장 생산분 모두 받기. 창고가 가득 차면 넘치는 만큼은 사라진다 (창고를 올리세요)."""
    uid = user["id"]
    got = {"steel": 0, "rods": 0}
    with _lock(uid):
        now = _now()
        buildings = _buildings(uid)
        _finish_due(uid, buildings, None, now)
        run_days = _run_days(uid)
        bal = balance(ledger(uid))
        cap = caps(buildings)
        for b in buildings:
            if b["type"] in ("cutting", "welding") and b["level"] >= 1 and not b.get("busy_until"):
                kind, amt = _collect_one(uid, b, buildings, now, run_days, bal, cap)
                got[kind] += amt
        gift = False
        if got["steel"] + got["rods"] == 0:
            # 처음 따라 하기 중 첫 '생산분 받기'인데 받을 게 없으면 (막 지은 공장·공부 안 한 날) 첫 생산분을 선물로 준다.
            # 안내가 여기서 끊기지 않게 하려는 것. 한 사람당 한 번.
            base, _ = _base(uid)
            keys = {r["key"].split(":")[0] for r in ledger(uid)}
            if not base.get("tutorial_done") and "collect" not in keys:
                got = clip_for(uid, TUTORIAL_COLLECT, balance(ledger(uid)), cap)
                _add(uid, [{"key": "collect:tutorial", **got, "note": "collect_first"}])
                gift = True
    out = _fresh(user)
    out["collected"] = got
    out["collect_gift"] = gift
    return out


class SpeedBody(BaseModel):
    target: str          # 건물 id 또는 "ship"
    using: str           # tech | pass


@router.post("/game/speedup")
def speedup(body: SpeedBody, user=Depends(need_player)):
    uid = user["id"]
    if body.using not in ("tech", "pass"):
        _err(400, "bad_using")
    with _lock(uid):
        now = _now()
        total = None
        if body.target in ("ship", "warship"):
            making = _ships(uid, now)
            # "ship" = 도크의 상선 (옛 앱은 전투함도 "ship" 으로 보내므로, 상선이 없으면 전투함)
            ship = making["pier"] if body.target == "warship" else (making["dock"] or making["pier"])
            if not ship:
                _err(404, "not_found")
            until = _dt(ship.get("stage_until"))
            table, row_id, col = "game_ships", ship["id"], "stage_until"
            total = ship_total_left(ship, now)
        elif body.target.startswith("repair:"):
            f = _my_warship(uid, body.target[7:])
            until = _dt(f.get("repair_until"))
            table, row_id, col = "game_ships", f["id"], "repair_until"
        elif body.target == "reclaim":
            base, _ = _base(uid)
            until = _dt(base.get("reclaim_until"))
            table, row_id, col = "game_bases", uid, "reclaim_until"
        else:
            b = _get_building(uid, body.target)
            until = _dt(b.get("busy_until"))
            table, row_id, col = "game_buildings", b["id"], "busy_until"
        left = int((until - now).total_seconds()) if until else 0
        if total is not None:
            left = total  # 배는 남은 공정 전체를 당김 (공정은 저절로 이어지므로)
        if left <= 0:
            _err(400, "not_busy")
        bal = balance(ledger(uid))
        if body.using == "tech":
            need = math.ceil(left / TECH_SECONDS)
            if bal["tech"] < need:
                _err(400, "money")
            price, cut = {"tech": need}, left
        else:
            if bal["passes"] < 1:
                _err(400, "money")
            price, cut = {"passes": 1}, min(left, PASS_SECONDS)
        _spend(uid, f"speed:{row_id}:{_iso(now)}", price, body.using)
        store.patch(table, {"user_id" if table == "game_bases" else "id": f"eq.{row_id}"},
                    {col: _iso(until - timedelta(seconds=cut))})
    return view(load(user, sync=False))


class ShipBody(BaseModel):
    kind: str


class ShipNextBody(BaseModel):
    war: Optional[bool] = None   # True = 군항 부두의 전투함, False = 도크의 상선, 없으면 다 된 배


@router.post("/game/ship/start")
def ship_start(body: ShipBody, user=Depends(need_player)):
    uid = user["id"]
    sp = SHIPS.get(body.kind) or WARSHIPS.get(body.kind)
    if not sp:
        _err(400, "bad_kind")
    with _lock(uid):
        war = is_war(body.kind)
        if _ship(uid, war=war):
            _err(400, "busy")
        base, buildings = _prep(uid, _now())
        if war:   # 전투함: 군항 부두에서
            hq = _hq(buildings)
            why = warship_block(body.kind, buildings, hq["level"] if hq else 1, len(_fleet(uid)), fleet_cap(buildings))
            if why:
                _err(400, why, n=sp["pier"])
            need_idle(buildings, "pier")
        else:     # 상선: 도크에서
            dock = _dock(buildings)
            if not dock or dock["level"] < sp["dock"]:
                _err(400, "dock")
            need_idle(buildings, "dock")
        price = {"steel": sp["steel"], "rods": sp["rods"]}
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        sid = str(uuid.uuid4())
        _spend(uid, f"ship:{sid}", price, body.kind)
        now = _now()
        store.insert_rows("game_ships", [{"id": sid, "user_id": uid, "kind": body.kind, "stage": 0,
                                          "stage_until": _iso(now + timedelta(seconds=ship_stage_seconds(body.kind, 0)))}],
                          returning=False)
    return _fresh(user)


@router.post("/game/ship/next")
def ship_next(body: Optional[ShipNextBody] = None, user=Depends(need_player)):
    """모든 공정이 끝났으면 인도(상선 → 대금·명성) 또는 군항 부두로(전투함). 공정 사이는 저절로 이어지므로 누를 필요 없음."""
    uid = user["id"]
    with _lock(uid):
        now = _now()
        making = _ships(uid, now)
        done = lambda sh: bool(sh) and not ((_dt(sh.get("stage_until")) or now) > now or sh["stage"] < len(STAGES) - 1)
        want = body.war if body else None
        if want is None:   # 옛 앱: 다 된 배부터
            ship = next((sh for sh in (making["dock"], making["pier"]) if done(sh)), making["dock"] or making["pier"])
        else:
            ship = making["pier" if want else "dock"]
        if not ship:
            _err(404, "not_found")
        if not done(ship):
            _err(400, "not_ready")
        stage = ship["stage"] + 1
        war = is_war(ship["kind"])
        if stage >= len(STAGES) and war:
            # 전투함: 대금 대신 군항 부두로 (함대에 들어감). 연구해 둔 무기를 빈 칸에 자동으로 장착
            fields = {"delivered_at": _iso(now), "stage_until": None}
            arms = auto_arms(ship["kind"], weapon_levels(_base(uid)[0]))
            if len(arms) > 1:
                fields["weapons"] = arms
            store.patch("game_ships", {"id": f"eq.{ship['id']}"}, fields)
            delivered = False
        elif stage >= len(STAGES):
            store.patch("game_ships", {"id": f"eq.{ship['id']}"}, {"delivered_at": _iso(now), "stage_until": None})
            sp = SHIPS[ship["kind"]]
            keys = {r["key"] for r in ledger(uid)}
            first = f"first_ship:{ship['kind']}" not in keys
            got = {"fame": sp["fame"], **clip_for(uid, sp["pay"], balance(ledger(uid)), caps(_buildings(uid)))}
            rows = [{"key": f"deliver:{ship['id']}", **got, "note": ship["kind"]}]
            if first and FIRST_SHIP_PASSES:
                rows.append({"key": f"first_ship:{ship['kind']}", "passes": FIRST_SHIP_PASSES, "note": "first_ship"})
                got["passes"] = FIRST_SHIP_PASSES
            _add(uid, rows)
            delivered = True
        else:
            store.patch("game_ships", {"id": f"eq.{ship['id']}"},
                        {"stage": stage, "stage_until": _iso(now + timedelta(seconds=ship_stage_seconds(ship["kind"], stage)))})
            delivered = False
    if delivered:
        _announce(user, ship["kind"], ship["id"])
    out = _fresh(user)
    if war and stage >= len(STAGES):
        mine = [f for f in out["fleet"]["ships"] if f["id"] == ship["id"]]
        out["commissioned_now"] = {"kind": ship["kind"], "no": mine[0]["no"] if mine else 1,
                                   "count": len(out["fleet"]["ships"]), "cap": out["fleet"]["cap"]}
    if delivered:
        out["delivered_now"] = {"kind": ship["kind"], "fame": got["fame"], "first": first, "got": got,
                                "count": len(out["delivered"])}
    return out


# ---- 간척 ----

@router.post("/game/reclaim")
def reclaim(user=Depends(need_player)):
    """간척은 없앰 (박사 결정 2026-11-28: 처음부터 큰 땅). 옛 앱이 불러도 '더 넓힐 수 없음'."""
    _err(400, "reclaim_max")
    uid = user["id"]
    with _lock(uid):
        now = _now()
        base, buildings = _prep(uid, now)
        hq = _hq(buildings)
        why = reclaim_block(base, hq["level"] if hq else 1, busy_count(buildings, base))
        if why:
            _err(400, "reclaim_" + why if why in ("soon", "max") else why)
        stage = reclaim_stage(base) + 1
        _, _, _, steel, rods, secs = RECLAIM[stage]
        price = {"steel": steel, "rods": rods}
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        try:
            store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"reclaim_until": _iso(now + timedelta(seconds=secs))})
        except RuntimeError as e:
            print("[game] 간척 저장 실패", str(e)[:200], flush=True)
            _err(503, "need_sql16")  # step16-game-fleet.sql 을 아직 안 돌림
        _spend(uid, f"reclaim:{stage}", price, "reclaim")
    return _fresh(user)


# ---- G2b 무기 연구·올리기, 전투함 선체·무기 달기, 장벽 한꺼번에 올리기 ----

def _sql17(fn, code="need_sql17"):
    """step17 SQL 을 아직 안 돌렸으면 (새 칸 없음) need_sql17. (G2c-2 대원은 code=need_sql18)"""
    try:
        return fn()
    except RuntimeError as e:
        m = str(e)
        print("[game] G2b 저장 실패", m[:300], flush=True)
        if "PGRST204" in m or "42703" in m or "column" in m or "schema cache" in m:
            _err(503, code)
        raise


class KindBody(BaseModel):
    kind: str


@router.post("/game/weapon/research")
def weapon_research(body: KindBody, user=Depends(need_player)):
    uid = user["id"]
    sp = WEAPONS.get(body.kind)
    if not sp:
        _err(400, "bad_type")
    with _lock(uid):
        base, buildings = _prep(uid, _now())
        wl = weapon_levels(base)
        if wl[body.kind]:
            _err(400, "already")
        academy = next((b for b in buildings if b["type"] == "academy"), None)
        if (academy["level"] if academy else 0) < sp["academy"]:
            _err(400, "need_academy", n=sp["academy"])
        need_idle(buildings, "academy")
        price = {"tech": sp["tech"]}
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        new = {**(base.get("weapons") or {}), body.kind: 1}
        _sql17(lambda: store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"weapons": new}))
        _spend(uid, f"research:{body.kind}", price, f"research {body.kind}")
        # 새로 연구한 무기는 빈 칸이 있는 전투함에 자동으로 장착
        for f in _fleet(uid):
            arms = ship_weapons(f)
            if body.kind not in arms and len(arms) < WARSHIPS[f["kind"]]["slots"]:
                store.patch("game_ships", {"id": f"eq.{f['id']}"}, {"weapons": arms + [body.kind]})
    return _fresh(user)


@router.post("/game/weapon/upgrade")
def weapon_upgrade(body: KindBody, user=Depends(need_player)):
    uid = user["id"]
    if body.kind not in WEAPONS:
        _err(400, "bad_type")
    with _lock(uid):
        base, buildings = _prep(uid, _now())
        lv = weapon_levels(base)[body.kind]
        if not lv:
            _err(400, "not_researched")
        need_idle(buildings, "academy")
        hq = _hq(buildings)
        if lv + 1 > MAX_LEVEL:
            _err(400, "max")
        if lv + 1 > (hq["level"] if hq else 1):
            _err(400, "hq_level")
        price = weapon_up_cost(lv)
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        new = {**(base.get("weapons") or {}), body.kind: lv + 1}
        _sql17(lambda: store.patch("game_bases", {"user_id": f"eq.{uid}"}, {"weapons": new}))
        _spend(uid, f"wup:{body.kind}:{lv + 1}", price, f"weapon {body.kind}")
    return _fresh(user)


def _my_warship(uid, sid):
    try:
        uuid.UUID(sid)
    except ValueError:
        _err(404, "not_found")
    f = next((x for x in _fleet(uid) if x["id"] == sid), None)
    if not f:
        _err(404, "not_found")
    return f


@router.post("/game/warship/hull")
def warship_hull(body: IdBody, user=Depends(need_player)):
    uid = user["id"]
    with _lock(uid):
        base, buildings = _prep(uid, _now())
        f = _my_warship(uid, body.id)
        h = int(f.get("hull") or 1)
        hq = _hq(buildings)
        if h + 1 > MAX_LEVEL:
            _err(400, "max")
        if h + 1 > (hq["level"] if hq else 1):
            _err(400, "hq_level")
        price = hull_up_cost(f["kind"], h)
        if not _afford(balance(ledger(uid)), price):
            _err(400, "money")
        _sql17(lambda: store.patch("game_ships", {"id": f"eq.{f['id']}"}, {"hull": h + 1}))
        _spend(uid, f"hull:{f['id']}:{h + 1}", price, f"hull {f['kind']}")
    return _fresh(user)


class FitBody(BaseModel):
    id: str
    weapons: list[str]


@router.post("/game/warship/fit")
def warship_fit(body: FitBody, user=Depends(need_player)):
    uid = user["id"]
    with _lock(uid):
        base, _ = _prep(uid, _now())
        f = _my_warship(uid, body.id)
        wl = weapon_levels(base)
        arms = [k for k in body.weapons if k]
        if not arms or len(arms) > WARSHIPS[f["kind"]]["slots"]:
            _err(400, "bad_slots", n=WARSHIPS[f["kind"]]["slots"])
        if any(k not in WEAPONS or not wl[k] for k in arms):
            _err(400, "not_researched")
        _sql17(lambda: store.patch("game_ships", {"id": f"eq.{f['id']}"}, {"weapons": arms}))
    return _fresh(user)


class WallSpotsBody(BaseModel):
    spots: list[list[int]]


@router.post("/game/walls/build")
def walls_build(body: WallSpotsBody, user=Depends(need_player)):
    """방파 장벽 여러 칸을 한 번에 쌓기 (앱이 화면에 먼저 놓고 모아서 보냄 → 칸마다 서버를 기다리지 않게).
    놓을 수 없는 칸은 건너뛰고, 쌓은 칸 수만큼만 강판을 써요."""
    uid = user["id"]
    spec = BUILDINGS["wall"]
    spots = [(int(p[0]), int(p[1])) for p in body.spots[:40] if len(p) == 2]
    if not spots:
        _err(400, "spot")
    with _lock(uid):
        now = _now()
        got = _par(prep=lambda: _prep(uid, now), rows=lambda: ledger(uid))
        base, buildings = got["prep"]
        hq = _hq(buildings)
        hq_lv = hq["level"] if hq else 1
        if hq_lv < spec["unlock"]:
            _err(400, "hq_level")
        room = defense_max("wall", hq_lv) - sum(1 for b in buildings if b["type"] == "wall")
        if room <= 0:
            _err(400, "def_full", n=defense_max("wall", hq_lv))
        price1 = cost("wall", 1)
        bal = balance(got["rows"])
        placed = []
        trial = list(buildings)
        for x, y in spots:
            if len(placed) >= room:
                break
            need = {k: v * (len(placed) + 1) for k, v in price1.items()}
            if not _afford(bal, need):
                break
            if not _free(trial, "wall", x, y, grid=grid_of(base), sea=sea_of(base), land=land_mode(user)):
                continue
            row = {"id": str(uuid.uuid4()), "user_id": uid, "type": "wall", "level": 1, "x": x, "y": y, "collected_at": _iso(now)}
            placed.append(row)
            trial.append(row)
        if not placed:
            _err(400, "money" if not _afford(bal, price1) else "spot")
        total = {k: v * len(placed) for k, v in price1.items()}
        _spend(uid, f"walls:{placed[0]['id']}", total, f"wall x{len(placed)}")
        store.insert_rows("game_buildings", placed, returning=False)
    out = _fresh(user)
    out["placed"] = len(placed)
    out["skipped"] = len(spots) - len(placed)
    return out


@router.post("/game/walls/upgrade")
def walls_upgrade(user=Depends(need_player)):
    """방파 장벽 중 레벨이 가장 낮은 것들을 한꺼번에 한 레벨씩 (바로 올라감)."""
    uid = user["id"]
    with _lock(uid):
        now = _now()
        got = _par(prep=lambda: _prep(uid, now), rows=lambda: ledger(uid))
        base, buildings = got["prep"]
        walls = [b for b in buildings if b["type"] == "wall"]
        if not walls:
            _err(404, "not_found")
        low = min(b["level"] for b in walls)
        todo = [b for b in walls if b["level"] == low]
        hq = _hq(buildings)
        if low + 1 > BUILDINGS["wall"]["max"]:
            _err(400, "max")
        if low + 1 > (hq["level"] if hq else 1):
            _err(400, "hq_level")
        one = cost("wall", low + 1)
        price = {k: v * len(todo) for k, v in one.items()}
        if not _afford(balance(got["rows"]), price):
            _err(400, "money")
        _spend(uid, f"walls:{low + 1}:{_iso(now)}", price, "walls")
        store.patch("game_buildings", {"id": f"in.({','.join(b['id'] for b in todo)})"}, {"level": low + 1, "finished_at": _iso(now)})
    return _fresh(user)


def _record_answers(uid, book_id, results, source):
    """게임 안에서 푼 문제 → game_answers (장 정답률·방어 시설 힘에 들어감). step17 전이면 건너뜀."""
    rows = [{"user_id": uid, "book_id": book_id, "question_id": r["id"], "correct": bool(r["correct"]), "source": source}
            for r in results if r.get("correct") is not None]
    if not rows:
        return
    try:
        store.insert_rows("game_answers", rows, returning=False)
    except Exception as e:  # noqa: BLE001
        print("[game] game_answers 못 씀 (step17 전?)", str(e)[:120], flush=True)


# ---- 본관 승급 시험 ----

class ExamStartBody(BaseModel):
    lang: str = "ko"
    unit: str = ""      # 자재 조달: 이 장 문제만 (방어 시설 '이 장 문제 풀기')


def _grade_all(qids, answers, lang):
    """여러 문제 채점 → (결과 목록, 맞힌 수, 채점 못 한 수)."""
    qs = daily._questions(qids)
    results, right, unsure = [], 0, 0
    for qid in qids:
        q = qs.get(qid)
        if not q:
            continue
        ok, fb = _grade(q, answers.get(qid), lang)
        right += 1 if ok else 0
        unsure += 1 if ok is None else 0
        tr = (q.get("translations") or {}).get(lang) if lang != "ko" else None
        results.append({"id": qid, "correct": ok, "feedback": fb,
                        "correct_choice": q.get("answer") if q["kind"] in daily.CHOICE_KINDS else None,
                        "model_answer": (tr or {}).get("model_answer") or q.get("model_answer") or "",
                        "explanation": (tr or {}).get("explanation") or q.get("explanation") or ""})
    return results, right, unsure


@router.post("/game/hq-exam/start")
def hq_exam_start(body: ExamStartBody, user=Depends(need_player)):
    """지금 본관 다음 레벨 승급 시험 문제를 문제 은행에서 뽑는다 (볼 때마다 새로 뽑음)."""
    uid = user["id"]
    st = settings()
    lang = daily._lang(body.lang)
    hq = _hq(_buildings(uid))
    if not hq:
        _err(404, "not_found")
    target = hq["level"] + 1
    if target > BUILDINGS["hq"]["max"]:
        _err(400, "max")
    rows = ledger(uid)
    if exam_passed(rows, target):
        _err(400, "already")
    book = textbook.main_book(uid)
    if not book:
        _err(400, "no_questions")
    spec = exam_spec(st)
    # 자재 조달·태풍 훈련과 같은 '낸 문제 장부'로: 아직 안 낸 문제부터, 다 냈으면 가장 오래전에 낸 것부터
    with _lock(uid):
        seen = game_seen(uid, rows)
    picked, _ = pick_supply(book, spec["counts"], seen, kinds=[k for k in EXAM_KINDS if spec["counts"].get(k, 0) > 0], swap=False)
    if not picked:
        _err(400, "no_questions")
    need = min(spec["pass"], len(picked))
    daily.ensure_translations(picked, lang)
    exam_id = str(uuid.uuid4())
    with _lock(uid):
        _exams[uid] = {"id": exam_id, "target": target, "qids": [q["id"] for q in picked], "pass": need,
                       "lang": lang, "at": _now(), "book_id": book["id"]}
        opened = _supply_open.setdefault(uid, {})   # 열었다가 그만둬도 다음 판에 또 안 나오게
        for q in picked:
            opened[q["id"]] = _now()
    off = book.get("page_offset") or 0
    return {"id": exam_id, "target": target, "pass": need, "total": len(picked), "short_of": spec["total"] - len(picked),
            "questions": [daily._public(q, None, lang, off) for q in picked]}


class ExamSubmitBody(BaseModel):
    id: str
    answers: dict[str, str | int]


def _grade(q, ans, lang):
    """승급 시험 한 문제 채점 → (맞음 True/False/None(채점 못 함), 해설)."""
    if q["kind"] in daily.CHOICE_KINDS:
        try:
            pick = int(ans)
        except (TypeError, ValueError):
            return False, ""
        return pick == q.get("answer"), ""
    text = str(ans or "").strip()[:1000 if q["kind"] == "short" else 200]
    if not text:
        return False, ""
    if q["kind"] == "word":
        score, fb, _ = daily.grade_word(q, text, lang)
    else:
        score, fb = daily.grade_short(q, text, lang)
    return (None if score is None else score >= daily.PASS_SCORE), fb


@router.post("/game/hq-exam/submit")
def hq_exam_submit(body: ExamSubmitBody, user=Depends(need_player)):
    uid = user["id"]
    with _lock(uid):
        ex = _exams.get(uid)
    if not ex or ex["id"] != body.id:
        _err(400, "exam_gone")  # 서버가 다시 켜졌거나 다른 시험을 새로 시작함 → 다시 보기
    results, right, unsure = _grade_all(ex["qids"], body.answers, ex["lang"])
    _record_answers(uid, ex.get("book_id"), results, "hq_exam")
    passed = right >= ex["pass"]
    with _lock(uid):
        opened = _supply_open.get(uid, {})
        for q in ex["qids"]:
            if not any(r["id"] == q and r.get("correct") is None for r in results):   # 채점 못 한(서술형) 건 기록이 없어 메모리에 둠
                opened.pop(q, None)
    with _lock(uid):
        if _exams.get(uid, {}).get("id") == ex["id"]:
            _exams.pop(uid, None)
        if passed:
            _add(uid, [{"key": f"hq_exam:{ex['target']}", "note": "hq_exam"}])
    return {"passed": passed, "right": right, "total": len(results), "pass": ex["pass"], "unsure": unsure,
            "target": ex["target"], "results": results, "state": _fresh(user)}


# ---- 자재 조달 (게임 안에서 문제 풀어 강판·용접봉 벌기) ----

def supply_spec(st):
    counts = {k: int(st[f"supply_{k}"]) for k in SUPPLY_KINDS}
    return {"counts": counts, "total": sum(counts.values()), "steel": int(st["supply_steel"]),
            "rods": int(st["supply_rods"]), "day_max": int(st["supply_day_max"])}


def swap_today(rows, now=None):
    """오늘(한국 날짜) 용접봉으로 바꾼 강판 (장부 열쇠 swap:날짜:id)."""
    pre = f"swap:{(now or _now()).astimezone(KST).date().isoformat()}:"
    return sum(int(r.get("steel") or 0) for r in rows if str(r.get("key", "")).startswith(pre))


class SwapBody(BaseModel):
    steel: int


@router.post("/game/swap")
def swap(body: SwapBody, user=Depends(need_player)):
    """용접봉 → 강판 바꾸기 (점검 방1). 하루 한도·창고 자리·가진 용접봉만큼."""
    uid = user["id"]
    st = settings()
    rate, day_max = max(1, int(st["swap_rate"])), int(st["swap_day_max"])
    if day_max <= 0:
        _err(400, "swap_off")
    with _lock(uid):
        now = _now()
        rows = ledger(uid)
        bal, cap = balance(rows), caps(_buildings(uid))
        left = day_max - swap_today(rows, now)
        if left <= 0:
            _err(400, "swap_day_max", n=day_max)
        room = cap["steel"] - bal["steel"]
        if room <= 0:
            _err(400, "swap_full")
        n = min(int(body.steel), left, room, bal["rods"] // rate)
        if n <= 0:
            _err(400, "money")
        _add(uid, [{"key": f"swap:{_kday(now)}:{uuid.uuid4()}", "steel": n, "rods": -n * rate, "note": "swap"}],
             room=(bal, cap))
    return _fresh(user)


def supply_today(rows, now=None):
    """오늘(한국 날짜) 자재 조달을 몇 번 했나 (장부 열쇠 supply:날짜:id)."""
    pre = f"supply:{(now or _now()).astimezone(KST).date().isoformat()}:"
    return sum(1 for r in rows if str(r.get("key", "")).startswith(pre))


def game_seen(uid, rows):
    """게임에서 이미 낸 문제 → 마지막으로 낸 시각(ISO 글자, 클수록 최근).
    자재 조달·승급 시험·태풍 훈련이 한 장부를 같이 써요 → 한 바퀴 다 돌 때까지 같은 문제가 안 나와요.
    (1) 장부 메모의 자재 조달 문제  (2) game_answers(게임에서 푼 기록: 승급 시험·태풍·자재 조달)
    (3) 메모리: 열었지만 아직 안 낸 판."""
    seen = {}

    def mark(q, at):
        if q and at > seen.get(q, ""):
            seen[q] = at
    for r in rows:
        note = str(r.get("note") or "")
        if str(r.get("key", "")).startswith("supply:") and note.startswith("supply|"):
            for q in note[7:].split(","):
                mark(q, str(r.get("created_at") or "1"))
    try:
        for r in store.select_all("game_answers", {"user_id": f"eq.{uid}", "select": "question_id,created_at", "order": "id.asc"}):
            mark(r.get("question_id"), str(r.get("created_at") or "1"))
    except Exception as e:  # noqa: BLE001  (step17 전)
        print("[game] game_answers 못 읽음", str(e)[:120], flush=True)
    for q, at in _supply_open.get(uid, {}).items():
        mark(q, _iso(at) if isinstance(at, datetime) else str(at))
    return seen


supply_seen = game_seen   # 예전 이름


def _norm(text):
    return "".join(ch for ch in str(text or "").lower() if ch.isalnum())


def pick_supply(book, counts, seen, unit="", kinds=None, swap=True):
    """자재 조달 문제 고르기.
    1) 아직 안 낸 문제만, 종류별로 정한 수만큼 (글이 같은 문제는 하나로 봄)
    2) 그 종류의 새 문제가 바닥나면 객관식 새 문제로 채움 (단답형은 관리자가 단답형 수를 1 이상으로 했을 때만:
       답이 조금 달라도 AI 채점이 들 수 있어서)
    3) 전부 다 냈으면(한 바퀴) 종류를 가리지 않고 가장 오래전에 낸 문제부터 다시 (방금 낸 문제가 연달아 나오지 않게)
    서술형은 절대 안 냄."""
    import random
    kinds = tuple(kinds or SUPPLY_FALLBACK)
    pools = {}
    for k in kinds:
        q = {"book_id": f"eq.{book['id']}", "kind": f"eq.{k}", "status": "eq.active", "select": daily.QSEL, "limit": "2000"}
        if unit:
            q["unit_key"] = f"eq.{unit}"
        rows = store.select("quiz_questions", q)
        random.shuffle(rows)
        pools[k] = rows
    picked, used_text = [], set()
    # 글이 같은 문제(문제 은행에 겹쳐 들어간 것)는 하나라도 냈으면 같이 낸 것으로 본다
    text_seen = {}
    for rows in pools.values():
        for q in rows:
            if q["id"] in seen:
                t = _norm(q.get("question"))
                text_seen[t] = max(text_seen.get(t, ""), seen[q["id"]])
    when = lambda q: max(seen.get(q["id"], ""), text_seen.get(_norm(q.get("question")), ""))

    def take(k, n, fresh):
        got = []
        cands = [q for q in pools[k] if (when(q) == "") == fresh]
        if not fresh:   # 다시 낼 때는 오래전에 낸 것부터
            cands.sort(key=when)
        for q in cands:
            if len(got) >= n:
                break
            t = _norm(q.get("question"))
            if t in used_text or any(q["id"] == x["id"] for x in picked):
                continue
            used_text.add(t)
            got.append(q)
        picked.extend(got)
        return n - len(got)

    swapped = False
    if not swap:   # 승급 시험: 관리자가 정한 종류별 수 그대로 (새 문제 먼저, 모자라면 오래전에 낸 것부터)
        for k in kinds:
            n = counts.get(k, 0)
            if n > 0:
                take(k, take(k, n, True), False)
        rank = {k: i for i, k in enumerate(kinds)}
        picked.sort(key=lambda q: rank.get(q["kind"], 9))
        return picked, False
    short = 0
    for k in kinds:
        if counts.get(k, 0) > 0:
            short += take(k, counts[k], True)
    allowed = [k for k in kinds if k != "word" or counts.get("word", 0) > 0]
    for k in allowed:                  # 새 문제가 모자라면 다른 종류의 새 문제로
        if short <= 0:
            break
        before = short
        short = take(k, short, True)
        swapped = swapped or short < before
    if short > 0:
        # 그래도 모자라면(문제 은행을 한 바퀴 다 돎) 종류를 가리지 않고 가장 오래전에 낸 문제부터 다시.
        # (예전엔 OX 부터 채워서, 한 바퀴 돈 뒤로는 OX 만 계속 돌고 객관식·단답형은 다시 안 나왔음: 박사 확인 2026-11-29)
        old = sorted((q for k in allowed for q in pools[k] if when(q) != ""), key=when)
        for q in old:
            if short <= 0:
                break
            t = _norm(q.get("question"))
            if t in used_text or any(q["id"] == x["id"] for x in picked):
                continue
            used_text.add(t)
            picked.append(q)
            short -= 1
    rank = {k: i for i, k in enumerate(kinds)}
    picked.sort(key=lambda q: rank.get(q["kind"], 9))
    return picked, swapped


@router.post("/game/supply/start")
def supply_start(body: ExamStartBody, user=Depends(need_player)):
    """자재 조달 문제 뽑기. 하루 횟수(0 = 무제한)를 넘으면 day_max."""
    uid = user["id"]
    st = settings()
    lang = daily._lang(body.lang)
    spec = supply_spec(st)
    if spec["total"] <= 0:
        _err(400, "no_questions")
    rows = ledger(uid)
    done = supply_today(rows)
    if spec["day_max"] and done >= spec["day_max"]:
        _err(400, "supply_day_max", n=spec["day_max"])
    book = textbook.main_book(uid)
    if not book:
        _err(400, "no_questions")
    now = _now()
    with _lock(uid):
        seen = supply_seen(uid, rows)
    unit = (body.unit or "")[:40]
    picked, swapped = pick_supply(book, spec["counts"], seen, unit)
    if not picked:
        _err(400, "unit_no_questions" if unit else "no_questions")
    daily.ensure_translations(picked, lang)
    sid = str(uuid.uuid4())
    with _lock(uid):
        _supplies[uid] = {"id": sid, "qids": [q["id"] for q in picked], "lang": lang, "at": now, "book_id": book["id"]}
        opened = _supply_open.setdefault(uid, {})
        for q in picked:
            opened[q["id"]] = now
    off = book.get("page_offset") or 0
    return {"id": sid, "total": len(picked), "short_of": spec["total"] - len(picked), "swapped": swapped,
            "steel": spec["steel"], "rods": spec["rods"], "done_today": done, "day_max": spec["day_max"],
            "questions": [daily._public(q, None, lang, off) for q in picked]}


@router.post("/game/supply/submit")
def supply_submit(body: ExamSubmitBody, user=Depends(need_player)):
    """채점하고 맞힌 만큼 강판·용접봉 (창고 자리만큼만)."""
    uid = user["id"]
    st = settings()
    with _lock(uid):
        sp = _supplies.get(uid)
        if not sp or sp["id"] != body.id:
            _err(400, "exam_gone")
        _supplies.pop(uid, None)   # 한 번만 채점 (두 번 받기 막기)
    results, right, unsure = _grade_all(sp["qids"], body.answers, sp["lang"])
    _record_answers(uid, sp.get("book_id"), results, "supply")
    earn = {"steel": right * int(st["supply_steel"]), "rods": right * int(st["supply_rods"])}
    with _lock(uid):
        buildings = _buildings(uid)
        got = clip_for(uid, earn, balance(ledger(uid)), caps(buildings))
        day = _now().astimezone(KST).date().isoformat()
        # 낸 문제 id 를 메모에 남겨 서버가 다시 켜져도 같은 문제를 또 내지 않게
        _add(uid, [{"key": f"supply:{day}:{sp['id']}", **got, "note": "supply|" + ",".join(sp["qids"])}])
        opened = _supply_open.get(uid, {})
        for q in sp["qids"]:
            opened.pop(q, None)
    return {"right": right, "total": len(results), "unsure": unsure, "earn": earn, "got": got,
            "full": got != earn, "results": results, "state": _fresh(user)}


class TutorialBody(BaseModel):
    done: bool


@router.post("/game/tutorial")
def set_tutorial(body: TutorialBody, user=Depends(need_player)):
    with _lock(user["id"]):
        _base(user["id"])
        store.patch("game_bases", {"user_id": f"eq.{user['id']}"}, {"tutorial_done": body.done})
    return _fresh(user)


# ---- 관리자 ----

@router.get("/admin/game-settings")
def get_game_settings(user=Depends(need_admin)):
    # 방어 시설과 연결할 장 고르기용: 지금 교재 장 이름 (번호 = 1부터)
    book = textbook.current_book()
    units = [title for _, title, _, _ in daily.book_units(book)] if book else []
    return {"settings": settings(), "defaults": DEFAULTS, "units": units, "defense": list(DEFENSE_TYPES)}


@router.put("/admin/game-settings")
def put_game_settings(body: dict, user=Depends(need_admin)):
    cur = settings()
    for k, v in (body or {}).items():
        if k not in DEFAULTS or k == "land_on_date":   # 켠 날은 서버가 적음
            continue
        if isinstance(DEFAULTS[k], bool):
            if not isinstance(v, bool):
                _err(400, "bad_value", key=k)
        else:
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0 or v > 100000:
                _err(400, "bad_value", key=k)
            v = int(v)
        cur[k] = v
    if not 1 <= cur["unit_pages_pct"] <= 100:
        _err(400, "bad_value", key="unit_pages_pct")
    for k in EXAM_KINDS:
        if cur[f"hq_exam_{k}"] > EXAM_MAX_EACH:
            _err(400, "bad_value", key=f"hq_exam_{k}")
    total = sum(cur[f"hq_exam_{k}"] for k in EXAM_KINDS)
    if total < 1:
        _err(400, "bad_value", key="hq_exam_ox")
    if not 1 <= cur["hq_exam_pass"] <= total:
        _err(400, "bad_value", key="hq_exam_pass")
    for k in SUPPLY_KINDS:
        if cur[f"supply_{k}"] > EXAM_MAX_EACH:
            _err(400, "bad_value", key=f"supply_{k}")
    if sum(cur[f"supply_{k}"] for k in SUPPLY_KINDS) < 1:
        _err(400, "bad_value", key="supply_ox")
    if not 1 <= cur["swap_rate"] <= 100:
        _err(400, "bad_value", key="swap_rate")
    if cur["raid_loot_pct"] > 100:
        _err(400, "bad_value", key="raid_loot_pct")
    for k in ("raid_class_from", "raid_class_to", "raid_night_from", "raid_night_to"):
        if cur[k] > 24:
            _err(400, "bad_value", key=k)
    if cur["crew_hurt_minutes"] > 1440:
        _err(400, "bad_value", key="crew_hurt_minutes")
    if cur["raid_shield_hours"] > 72:
        _err(400, "bad_value", key="raid_shield_hours")
    for k, mx in (("raid_newbie_days", 30), ("raid_level_gap", 10), ("raid_rest_days", 365), ("gift_amount", 10000),
                  ("gift_tech", 100), ("gift_recv_max", 50), ("contest_study_pct", 100), ("contest_day_cap", 1000),
                  ("contest_win_steel", 10000), ("contest_win_rods", 10000), ("contest_win_fame", 1000),
                  ("contest_join_steel", 10000), ("season_keep_pct", 100), ("gift_fame", 100),
                  ("staff_warn_attacks", 1000), ("staff_warn_days", 7)):
        if cur[k] > mx:
            _err(400, "bad_value", key=k)
    for t in DEFENSE_TYPES:
        if cur[f"link_{t}"] > 200:
            _err(400, "bad_value", key=f"link_{t}")
    if cur["land_shield_days"] > 30:
        _err(400, "bad_value", key="land_shield_days")
    # 땅 전체 공격을 켜는 순간의 날짜를 적어 둠 (그날부터 모든 조선소 보호막), 끄면 지움
    if cur["land_battle"] and not settings().get("land_battle"):
        cur["land_on_date"] = _now().astimezone(KST).date().isoformat()
    elif not cur["land_battle"]:
        cur["land_on_date"] = ""
    _save_setting("game", cur)
    _settings_cache["raw"] = None
    return {"settings": cur, "defaults": DEFAULTS}


# ---- 관리자: 계정에 자원 지급 (박사 요청 2026-11-28) ----
# 장부에 'admin:' 열쇠로 한 줄 적는다 (누가·언제·메모가 남음).
# 강판·용접봉은 창고 자리만큼만 들어간다 (박사 결정 2026-11-29). 못 들어간 양은 응답 "dropped" 로 관리자 화면에 알림.
# 음수를 넣으면 회수 (잔액보다 많이 빼지는 못함).
GRANT_KEYS = ("steel", "rods", "tech", "passes", "fame")
GRANT_MAX = 1000000


@router.get("/admin/game/players")
def admin_players(q: str = "", user=Depends(need_admin)):
    rows = store.select("users", {"role": "in.(student,admin)", "select": "id,name,login_id,role,status",
                                  "order": "name.asc", "limit": "5000"})
    q = q.strip().lower()
    out = [r for r in rows if r.get("status") != "deleted"
           and (not q or q in (r.get("name") or "").lower() or q in (r.get("login_id") or "").lower())]
    return {"players": [{"id": r["id"], "name": r.get("name") or "", "login_id": r.get("login_id") or "", "role": r["role"]}
                        for r in out[:50]], "total": len(out)}


def _player(uid):
    try:
        uuid.UUID(uid)
    except ValueError:
        _err(404, "not_found")
    rows = store.select("users", {"id": f"eq.{uid}", "select": "id,name,login_id,role"})
    if not rows or rows[0]["role"] not in GAME_ROLES:
        _err(404, "not_found")
    return rows[0]


def _player_view(u):
    rows = ledger(u["id"])
    buildings = _buildings(u["id"])
    hq = _hq(buildings)
    grants = [{"at": r.get("created_at"), **{k: int(r.get(k) or 0) for k in GRANT_KEYS},
               "by": (r.get("note") or "").split("|")[1] if (r.get("note") or "").count("|") >= 2 else "",
               "memo": (r.get("note") or "").split("|", 2)[2] if (r.get("note") or "").count("|") >= 2 else ""}
              for r in rows if r["key"].startswith("admin:")]
    return {"player": {"id": u["id"], "name": u.get("name") or "", "login_id": u.get("login_id") or "", "role": u["role"]},
            "started": bool(buildings), "hq_level": hq["level"] if hq else 0,
            "resources": balance(rows), "caps": caps(buildings), "grants": grants[::-1][:30]}


@router.get("/admin/game/player/{uid}")
def admin_player(uid: str, user=Depends(need_admin)):
    return _player_view(_player(uid))


class GrantBody(BaseModel):
    user_id: str
    steel: int = 0
    rods: int = 0
    tech: int = 0
    passes: int = 0
    fame: int = 0
    memo: str = ""


@router.post("/admin/game/grant")
def admin_grant(body: GrantBody, user=Depends(need_admin)):
    u = _player(body.user_id)
    amt = {k: int(getattr(body, k)) for k in GRANT_KEYS}
    if not any(amt.values()):
        _err(400, "grant_empty")
    if any(abs(v) > GRANT_MAX for v in amt.values()):
        _err(400, "grant_big", n=GRANT_MAX)
    memo = (body.memo or "").replace("|", "/").strip()[:100]
    with _lock(u["id"]):
        bal = balance(ledger(u["id"]))
        short = [k for k, v in amt.items() if v < 0 and bal[k] + v < 0]
        if short:
            _err(400, "grant_below_zero", res=short[0], have=bal[short[0]])
        gid = str(uuid.uuid4())
        lost = _add(u["id"], [{"key": f"admin:{gid}", **amt, "created_at": _iso(_now()),
                               "note": f"admin|{user.get('login_id') or user.get('name') or ''}|{memo}"}],
                    room=(bal, caps(_buildings(u["id"]))))
        take_dropped(u["id"])   # 관리자 요청에서 쓴 기억은 지움 (교육생 화면 알림이 아님)
    import game_pvp
    game_pvp.clear_protection(u["id"])   # 관리자가 자원을 바꾸면 보호막·신입 보호 없앰 (박사 요청 2026-11-28)
    got = {k: v - (lost.get(k, 0) if k in STORE_KEYS else 0) for k, v in amt.items() if v > 0}
    got = {k: v for k, v in got.items() if v > 0}
    if got:
        _push_gift(u["id"], gid, got, memo)   # 교육생 앱 어디서든 "선생님이 보냈어요" 알림
    return {**_player_view(u), "dropped": lost if any(lost.values()) else None}

