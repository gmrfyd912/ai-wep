"""문제 만들 본문 쪽 (박사 요청 2026-12-10).

교재 1쪽부터 끝까지가 아니라 '이론 본문'이 있는 쪽에서만 AI 문제를 만든다.
- 자동으로 빼는 쪽
  · 앞쪽: 첫 장이 시작하기 전 (표지·머리말·저자·차례)
  · 본문 아닌 장: 목차 제목이 부록·기출·과년도·모의고사·정답·해설·찾아보기·참고문헌·머리말… 이거나
    장의 쪽 대부분이 문제 쪽인 장
  · 장 안의 문제 쪽: "~하시오" 문제 문장이 여러 개, 또는 ①②③④ 보기가 많은 쪽 (장 끝 핵심 문제·연습 문제)
  · 책 정보 쪽: ISBN·발행인·지은이·집필진 같은 글이 있는 쪽
- 관리자는 장마다 '본문/뺌'을 바꾸고, 더 뺄 쪽·다시 넣을 쪽을 인쇄 쪽 번호로 적을 수 있다
  (app_settings 'quiz_scope' = {교재 id: {"units": {장: true|false}, "skip": "45, 120-125", "keep": "63"}}).
- 기존 문제 정리: 본문 아닌 쪽의 문제나 책 자체를 묻는 문제(누가 만든 책인지 등)를 찾아
  백업(저장 공간 JSON)을 남기고 지운다. 교육생이 이미 푼 문제는 지우면 지난 점수가 사라지므로 숨긴다.
  방금 정리한 것은 '되돌리기'로 되살린다.
"""
import json
import re
import uuid
from datetime import datetime, timezone

import store

SETTING_KEY = "quiz_scope"
BACKUP_BUCKET = "photos"

# 본문이 아닌 장(편) 제목
NON_BODY_TITLE = re.compile(
    r"부\s*록|기\s*출|과\s*년\s*도|모의\s*(고사|시험|평가)|예상\s*문제|실전\s*문제|적중\s*문제|종합\s*문제|연습\s*문제|"
    r"핵심\s*문제|문제\s*(풀이|해설|은행|모음)|정\s*답|해\s*설\s*$|찾아\s*보기|색\s*인|참\s*고\s*문\s*헌|머\s*리\s*말|"
    r"서\s*문|들어\s*가며|일러\s*두기|목\s*차|차\s*례|저\s*자|집\s*필|발\s*간|출제\s*기준|시험\s*(안내|정보|일정)|CBT|"
    r"\d{4}\s*년\s*(제?\s*\d+\s*회|\d+\s*월)|제\s*\d+\s*회\s*(시험|필기|기능|기출)?|appendix|index|answers?\b|"
    r"references?|bibliography|preface|exercises?\b",
    re.I)
# 문제 쪽: "~설명하시오"·"~하시오" 같은 문제 문장, 보기 번호
QUIZ_SENT = re.compile(r"(?:설명|논|기술|서술|비교|쓰|답|고르)\s*하?\s*시\s*오|하시오|것은\s*\?|옳은\s*것|틀린\s*것|아닌\s*것은")
CHOICE_MARK = re.compile(r"[①②③④⑤]")
ANSWER_HEAD = re.compile(r"정\s*답\s*(및\s*해\s*설)?|해\s*설\s*편")
# 책 정보 쪽
BOOK_INFO = re.compile(r"ISBN|발\s*행\s*인|발\s*행\s*처|발\s*행\s*일|펴\s*낸\s*(이|곳|날)|지\s*은\s*이|집\s*필\s*(진|위원)|"
                       r"편\s*찬\s*위\s*원|저\s*작\s*권|무단\s*(전재|복제)|copyright|인\s*쇄\s*일|초\s*판")
# 책 자체·시험 안내를 묻는 문제 (본문 이론이 아님)
BOOK_META_Q = re.compile(
    r"저\s*자|지은\s*이|집\s*필|편\s*찬|발\s*행|출\s*판|펴\s*낸|머\s*리\s*말|서\s*문|ISBN|"
    r"(이|본|해당)\s*(책|교재)|교재\s*(의|는|가|를|에서)\s*(목적|구성|특징|제목|이름|만든|펴낸|발간)|"
    r"누가\s*(만든|쓴|지은|펴낸|집필)|만든\s*(사람|기관|곳)|"
    r"기\s*출|과\s*년\s*도|출제\s*(기준|경향|빈도)|제\s*\d+\s*회|\d{4}\s*년\s*(제?\s*\d+\s*회|\d+\s*월)|"
    r"시험\s*(일정|시간|과목|문항|합격\s*기준)|합격\s*(기준|점수)|부\s*록|목\s*차|몇\s*(쪽|페이지)")


def _now():
    return datetime.now(timezone.utc).isoformat()


# ---- 관리자 조정값 ----

def _all_overrides():
    try:
        v = store.get_setting(SETTING_KEY)
    except Exception:  # noqa: BLE001
        v = None
    return v if isinstance(v, dict) else {}


def overrides(book_id):
    o = _all_overrides().get(book_id)
    o = o if isinstance(o, dict) else {}
    units = o.get("units") if isinstance(o.get("units"), dict) else {}
    return {"units": {str(k): bool(v) for k, v in units.items()},
            "skip": str(o.get("skip") or "")[:500], "keep": str(o.get("keep") or "")[:500]}


def save_overrides(book_id, units=None, skip=None, keep=None):
    from admin_settings import _save_setting
    allv = _all_overrides()
    cur = overrides(book_id)
    if units is not None:
        cur["units"] = {str(k): bool(v) for k, v in units.items()}
    if skip is not None:
        cur["skip"] = skip[:500]
    if keep is not None:
        cur["keep"] = keep[:500]
    allv[book_id] = cur
    _save_setting(SETTING_KEY, allv)
    return cur


def parse_pages(text, limit=3000):
    """'45, 120-125, 300~302' → {45, 120, ..., 125, 300, 301, 302}. 이상한 조각은 None 으로 알린다."""
    out = set()
    for raw in re.split(r"[,\s]+", (text or "").strip()):
        if not raw:
            continue
        m = re.fullmatch(r"(\d{1,4})(?:\s*[-~]\s*(\d{1,4}))?", raw)
        if not m:
            return None
        a = int(m.group(1))
        b = int(m.group(2) or a)
        a, b = min(a, b), max(a, b)
        if b - a > limit:
            return None
        out.update(range(a, b + 1))
    return out


# ---- 쪽 판별 ----

def page_kind(text):
    """쪽 글 → None(본문) 또는 빼는 이유: 'quiz'(문제·정답 쪽) / 'info'(책 정보). (글 없는 쪽은 어차피 안 쓰임)"""
    t = text or ""
    if BOOK_INFO.search(t) and (len(BOOK_INFO.findall(t)) >= 2 or "ISBN" in t.upper()):
        return "info"
    q = len(QUIZ_SENT.findall(t))
    marks = len(CHOICE_MARK.findall(t))
    if q >= 3 or (q >= 2 and marks >= 4) or marks >= 12 or (ANSWER_HEAD.search(t[:200]) and marks >= 4):
        return "quiz"
    return None


def _texts(book):
    import tutor
    texts, _ = tutor._index(book)
    return texts


def scope(book, texts=None, units=None):
    """교재 → 본문 쪽 판별 결과.
    {"units": [{key, title, start, end, body, auto_body, reason, body_pages: [PDF 쪽]}],
     "pages": {PDF 쪽: 빼는 이유} (본문 장 안·앞쪽만), "body": set(PDF 쪽), "front_end": PDF 쪽, ...}"""
    import daily
    units = daily.book_units(book) if units is None else units
    texts = _texts(book) if texts is None else texts
    pages_n = book.get("pages") or 0
    offset = book.get("page_offset") or 0
    ov = overrides(book["id"])
    skip = parse_pages(ov["skip"]) or set()
    keep = parse_pages(ov["keep"]) or set()
    skip = {p + offset for p in skip}
    keep = {p + offset for p in keep}
    kinds = {p: page_kind(texts.get(p, "")) for p in range(1, pages_n + 1)}
    out_units, body, why = [], set(), {}
    first = min((s for _, _, s, _ in units), default=pages_n + 1)
    for p in range(1, min(first, pages_n + 1)):
        why[p] = "front"
    for k, title, s, e in units:
        rng = range(s, e + 1)
        n = len(rng) or 1
        quiz_n = sum(1 for p in rng if kinds.get(p) == "quiz")
        reason = ""
        if NON_BODY_TITLE.search(title or ""):
            reason = "title"
        elif quiz_n / n >= 0.6 and n >= 2:
            reason = "quiz"
        auto_body = not reason
        is_body = ov["units"].get(k, auto_body)
        mine = []
        for p in rng:
            r = None
            if p in keep:
                r = None
            elif p in skip:
                r = "manual"
            elif kinds.get(p):
                r = kinds[p]
            if is_body:
                if r:
                    why[p] = r
                else:
                    mine.append(p)
        if is_body:
            body.update(mine)
        out_units.append({"key": k, "title": title, "start": s, "end": e, "body": is_body, "auto_body": auto_body,
                          "reason": reason, "body_pages": mine})
    return {"units": out_units, "body": body, "pages": why, "front_end": first - 1, "offset": offset,
            "skip": ov["skip"], "keep": ov["keep"]}


def view(book, sc=None):
    """관리자 화면용 (쪽은 책에 인쇄된 번호)."""
    sc = sc or scope(book)
    off = sc["offset"]
    listed = sorted((p, r) for p, r in sc["pages"].items() if r in ("quiz", "info", "manual"))
    return {
        "front_end": sc["front_end"] - off if sc["front_end"] > 0 else None,
        "body_count": len(sc["body"]),
        "skipped": [{"page": p - off, "reason": r} for p, r in listed][:400],
        "skip": sc["skip"], "keep": sc["keep"],
    }


# ---- 기존 문제 정리 ----

def is_meta_question(q):
    blob = " ".join([str(q.get("question") or ""), str(q.get("model_answer") or ""),
                     " ".join(str(c) for c in (q.get("choices") or []))])
    return bool(BOOK_META_Q.search(blob))


def off_topic(book, sc=None):
    """본문과 상관없는 문제 → [(문제, 이유)]. 이유: meta(책·시험 안내를 묻는 문제) / unit(본문 아닌 장) /
    front(앞쪽) / quiz(문제·정답 쪽) / info(책 정보 쪽) / manual(관리자가 뺀 쪽).
    시험에서 은행으로 보낸 문제(교사가 확인한 문제)와 교사가 직접 친 돌발 OX 는 건드리지 않는다."""
    sc = sc or scope(book)
    unit_body = {u["key"]: u["body"] for u in sc["units"]}
    rows = store.select_all("quiz_questions", {"book_id": f"eq.{book['id']}", "status": "neq.live",
                                               "select": "*", "order": "id.asc"})
    out = []
    for q in rows:
        if (q.get("source") or "admin") == "exam":
            continue
        reason = None
        if is_meta_question(q):
            reason = "meta"
        elif q.get("unit_key") in unit_body and not unit_body[q["unit_key"]]:
            reason = "unit"
        elif q.get("page") and sc["pages"].get(q["page"]) in ("front", "quiz", "info", "manual"):
            reason = sc["pages"][q["page"]]
        if reason:
            out.append((q, reason))
    return out


def _answered(ids):
    """교육생이 푼 적 있는 문제 id."""
    hit = set()
    for table in ("daily_answers", "tutor_answers", "live_ox_answers"):
        for i in range(0, len(ids), 100):
            try:
                hit.update(r["question_id"] for r in store.select(table, {"question_id": f"in.({','.join(ids[i:i + 100])})",
                                                                            "select": "question_id"}))
            except Exception:  # noqa: BLE001  (표가 없는 예전 DB)
                pass
    return hit


def cleanup(book, ids, user_id):
    """고른 문제 정리: 백업 JSON 을 먼저 저장하고(실패하면 아무것도 안 함), 아무도 안 푼 문제는 지우고 푼 문제는 숨긴다."""
    found = {q["id"]: (q, r) for q, r in off_topic(book)}
    ids = [i for i in dict.fromkeys(ids) if i in found]
    if not ids:
        return {"deleted": 0, "hidden": 0, "backup": None}
    answered = _answered(ids)
    gone = [i for i in ids if i not in answered]
    hide = [i for i in ids if i in answered and found[i][0].get("status") != "hidden"]
    data = {"book_id": book["id"], "book_title": book.get("title") or "", "at": _now(), "by": user_id,
            "deleted": [found[i][0] for i in gone], "hidden": hide,
            "reasons": {i: found[i][1] for i in ids}}
    path = f"backups/quiz-cleanup/{book['id']}/{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}.json"
    store.upload(BACKUP_BUCKET, path, json.dumps(data, ensure_ascii=False, default=str).encode("utf-8"), "application/json")
    for i in range(0, len(hide), 100):
        store.patch("quiz_questions", {"id": f"in.({','.join(hide[i:i + 100])})"}, {"status": "hidden"})
    for i in range(0, len(gone), 100):
        store.delete("quiz_questions", {"id": f"in.({','.join(gone[i:i + 100])})"})
    from admin_settings import _save_setting
    _save_setting(f"quiz_cleanup_last:{book['id']}", {"path": path, "at": data["at"], "deleted": len(gone), "hidden": len(hide)})
    return {"deleted": len(gone), "hidden": len(hide), "backup": path}


def last_cleanup(book_id):
    try:
        v = store.get_setting(f"quiz_cleanup_last:{book_id}")
    except Exception:  # noqa: BLE001
        v = None
    return v if isinstance(v, dict) and v.get("path") else None


def undo(book):
    """방금 정리한 문제 되살리기 (지운 문제는 다시 넣고, 숨긴 문제는 다시 보이게)."""
    last = last_cleanup(book["id"])
    if not last:
        return None
    data = json.loads(store.download(BACKUP_BUCKET, last["path"]).decode("utf-8"))
    rows = data.get("deleted") or []
    for i in range(0, len(rows), 100):
        store.upsert("quiz_questions", rows[i:i + 100], on_conflict="id", ignore=True)
    hide = data.get("hidden") or []
    for i in range(0, len(hide), 100):
        store.patch("quiz_questions", {"id": f"in.({','.join(hide[i:i + 100])})"}, {"status": "active"})
    from admin_settings import _save_setting
    _save_setting(f"quiz_cleanup_last:{book['id']}", {"path": "", "undone": last["path"], "at": _now()})
    return {"restored": len(rows), "shown": len(hide)}


def body_in(book, s, e):
    """쪽 s~e 중 본문 쪽 목록. 판별이 안 되거나 본문 쪽이 하나도 없으면 None (그때는 범위 전체를 씀)."""
    try:
        body = scope(book)["body"]
    except Exception as ex:  # noqa: BLE001
        print("[quiz_scope] 본문 쪽 판별 실패", str(ex)[:200], flush=True)
        return None
    mine = [p for p in range(s, e + 1) if p in body]
    return mine or None
