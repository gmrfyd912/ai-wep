"""웰디에게 많이 한 질문 (모든 사용자가 봄, 박사 요청 2026-12-05).

- 최근 30일 웰디 대화에서 같은 질문(띄어쓰기·말끝 무시)을 묶어 많이 나온 순서로 10개.
- 분야: 앱 사용(웰디가 앱 대답으로 답한 것) / 실습(사진·점수·비드 등 낱말) / 이론(나머지).
- 누가 물었는지는 절대 내보내지 않는다. 서로 다른 사람 2명 이상이 물은 질문만 보인다.
- 실패·막힘·잡담·쪽 열기·문제 내기 명령·신고된 대답은 뺀다.
- 내 언어로 물은 질문을 보여 주고, 내 언어 질문이 없으면 한국어 질문을 보여 준다.
"""
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends

import accounts
import daily
import store
from tutor import norm_q

router = APIRouter()

DAYS = 30
TOP = 10
MIN_PEOPLE = 2
SKIP_KINDS = {"failed", "blocked", "limit", "offtopic", "open", "quiz", ""}
CATS = ("all", "theory", "practice", "app")
PRACTICE_RE = re.compile(
    r"사진|촬영|찍|점수|비드\s*폭|직진|분석|자세|[1-6]\s*[GF]\b|6GR|마커|합격|불합격|실습|시편|"
    r"photo|picture|score|bead|width|straight|analy|posture|position|ảnh|chụp|điểm|รูป|ถ่าย|คะแนน|litrato|foto|skor|rasm|ball",
    re.I,
)
_cache: dict = {}
CACHE_SEC = 600


def category(row):
    if row.get("kind") == "app":
        return "app"
    return "practice" if PRACTICE_RE.search(row.get("question") or "") else "theory"


def _rows():
    since = (datetime.now(timezone.utc) - timedelta(days=DAYS)).isoformat()
    try:
        return store.select_all("tutor_messages", {"created_at": f"gte.{since}", "reported": "is.false",
                                                   "select": "question,lang,kind,user_id", "order": "created_at.asc"})
    except Exception as e:  # noqa: BLE001
        print("[popular] 읽기 실패", str(e)[:160], flush=True)
        return []


def build(lang):
    """→ {"tabs": {분야: [{"q","n","cat"}] 많은 순 10개}, "days"}."""
    groups = defaultdict(lambda: {"people": set(), "n": 0, "texts": Counter(), "cats": Counter()})
    for r in _rows():
        q = re.sub(r"\s+", " ", str(r.get("question") or "")).strip()
        if r.get("kind") in SKIP_KINDS or len(q) < 4 or len(q) > 120:
            continue
        if re.search(r"\d{3,4}[-\s]?\d{4}", q):  # 전화번호 같은 것
            continue
        key = norm_q(q)
        if len(key) < 3:
            continue
        g = groups[(r.get("lang") or "ko", key)]
        g["people"].add(r.get("user_id"))
        g["n"] += 1
        g["texts"][q] += 1
        g["cats"][category(r)] += 1

    def pick(lg):
        out = []
        for (l, _), g in groups.items():
            if l != lg or len(g["people"]) < MIN_PEOPLE:
                continue
            out.append({"q": g["texts"].most_common(1)[0][0], "n": g["n"], "cat": g["cats"].most_common(1)[0][0]})
        out.sort(key=lambda x: (-x["n"], x["q"]))
        return out

    items = pick(lang) or (pick("ko") if lang != "ko" else [])
    tabs = {c: [x for x in items if c == "all" or x["cat"] == c][:TOP] for c in CATS}
    return {"tabs": tabs, "days": DAYS}


@router.get("/tutor/popular")
def popular(lang: str = "ko", user=Depends(accounts.current_user)):
    lang = daily._lang(lang)
    hit = _cache.get(lang)
    if hit and time.time() - hit[0] < CACHE_SEC:
        return hit[1]
    out = build(lang)
    _cache[lang] = (time.time(), out)
    return out
