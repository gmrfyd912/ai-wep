"""Supabase 저장 (REST 직접 호출). 서버용 비밀 키는 환경 변수에서만 읽는다."""
import os

import requests
from requests.adapters import HTTPAdapter

# 연결을 한 번 열면 계속 다시 써요 (요청마다 새로 TLS 연결을 맺으면 한 번에 0.2~0.5초씩 더 걸림).
# 여러 조회를 동시에 보내도 되게 연결을 넉넉히 둡니다.
_http = requests.Session()
_http.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=24))
_http.mount("http://", HTTPAdapter(pool_connections=4, pool_maxsize=24))

TIMEOUT = 30


def _base():
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SECRET_KEY", "")
    if not url or not key:
        raise RuntimeError("SUPABASE_URL / SUPABASE_SECRET_KEY 환경 변수가 없습니다.")
    headers = {"apikey": key}
    if key.startswith("eyJ"):  # 예전 service_role 키(JWT)일 때만
        headers["Authorization"] = f"Bearer {key}"
    return url, headers


def configured():
    return bool(os.environ.get("SUPABASE_URL") and os.environ.get("SUPABASE_SECRET_KEY"))


def _check(r):
    if r.status_code >= 300:
        raise RuntimeError(f"Supabase {r.status_code}: {r.text[:300]}")
    return r


def upload(bucket, path, data, content_type="image/jpeg"):
    url, h = _base()
    _check(_http.post(f"{url}/storage/v1/object/{bucket}/{path}", data=data, timeout=TIMEOUT,
                         headers={**h, "Content-Type": content_type, "x-upsert": "true"}))


def copy(bucket, src, dst):
    """저장 공간 안에서 파일 복사 (같은 사진 결과를 다시 쓸 때 확인 그림을 새 기록 몫으로)."""
    url, h = _base()
    _check(_http.post(f"{url}/storage/v1/object/copy", json={"bucketId": bucket, "sourceKey": src, "destinationKey": dst},
                      headers=h, timeout=TIMEOUT))


def signed_url(bucket, path, expires=3600):
    if not path:
        return None
    url, h = _base()
    r = _check(_http.post(f"{url}/storage/v1/object/sign/{bucket}/{path}", json={"expiresIn": expires},
                             headers=h, timeout=TIMEOUT))
    rel = r.json().get("signedURL") or r.json().get("signedUrl")
    return f"{url}/storage/v1{rel}" if rel else None


def download(bucket, path):
    url, h = _base()
    r = _check(_http.get(f"{url}/storage/v1/object/{bucket}/{path}", headers=h, timeout=TIMEOUT))
    return r.content


def signed_urls(bucket, paths, expires=3600):
    """여러 파일의 서명 주소를 한 번에 {경로: 주소}."""
    paths = [p for p in dict.fromkeys(paths) if p]
    if not paths:
        return {}
    url, h = _base()
    out = {}
    for i in range(0, len(paths), 100):
        r = _check(_http.post(f"{url}/storage/v1/object/sign/{bucket}", json={"expiresIn": expires, "paths": paths[i:i + 100]},
                                 headers=h, timeout=TIMEOUT))
        for item in r.json():
            rel = item.get("signedURL") or item.get("signedUrl")
            if rel and item.get("path"):
                out[item["path"]] = f"{url}/storage/v1{rel}"
    return out


def insert(row):
    url, h = _base()
    _check(_http.post(f"{url}/rest/v1/submissions", json=row, timeout=TIMEOUT,
                         headers={**h, "Prefer": "return=minimal"}))


def update(sid, fields):
    url, h = _base()
    r = _check(_http.patch(f"{url}/rest/v1/submissions", params={"id": f"eq.{sid}"}, json=fields,
                              timeout=TIMEOUT, headers={**h, "Prefer": "return=representation"}))
    rows = r.json()
    return rows[0] if rows else {"id": sid, **fields}


def get(sid):
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/submissions", params={"id": f"eq.{sid}", "select": "*"},
                            headers=h, timeout=TIMEOUT))
    rows = r.json()
    return rows[0] if rows else None


def list_by_device(device_id, limit):
    return _list_submissions("device_id", device_id, limit)


# 목록·누적 분석에 쓰는 열 (결과 JSON에서 필요한 값만 꺼낸다, 그래프 배열은 빼서 가볍다)
LIST_SELECT = ("id,user_id,device_id,status,hidden,work_type,pipe_od_mm,process,position,material,created_at,width_mean_mm,straight_max_dev_mm,"
               "defect_count,width_std_mm:result->bead->width->std_mm,width_min_mm:result->bead->width->min_mm,"
               "width_max_mm:result->bead->width->max_mm,defect_types:result->defects,"
               "photo_path,thumb_path,check_path,check_thumb_path,"
               "check_w:result->check_layout->width,check_h:result->check_layout->height,"
               "outline_status:result->outline_review->>status,back_status:result->back->>status,"
               "eval_id,eval_status,eval_score,eval_hide_until,specimen_no,height_summary:result->height->summary,fillet_summary:result->fillet->summary")


def _list_submissions(col, value, limit):
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/submissions", headers=h, timeout=TIMEOUT, params={
        col: f"eq.{value}", "order": "created_at.desc", "limit": str(limit), "select": LIST_SELECT}))
    return r.json()


# ---- 5단계: 설정·AI 리포트 ----

def get_setting(key):
    """app_settings 표의 값(JSON). 없으면 None."""
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/app_settings", params={"key": f"eq.{key}", "select": "value"},
                            headers=h, timeout=TIMEOUT))
    rows = r.json()
    return rows[0]["value"] if rows else None


def get_report(sid, lang):
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/reports", headers=h, timeout=TIMEOUT, params={
        "submission_id": f"eq.{sid}", "lang": f"eq.{lang}", "select": "*", "limit": "1"}))
    rows = r.json()
    return rows[0] if rows else None


def get_any_report(sid):
    """언어와 상관없이 가장 먼저 만든 리포트 (다른 사람이 볼 때)."""
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/reports", headers=h, timeout=TIMEOUT, params={
        "submission_id": f"eq.{sid}", "select": "*", "order": "created_at.asc", "limit": "1"}))
    rows = r.json()
    return rows[0] if rows else None


def insert_report(row):
    """같은 사진·같은 언어 리포트가 이미 있으면 그대로 둔다 (두 번 눌러도 1개만)."""
    url, h = _base()
    _check(_http.post(f"{url}/rest/v1/reports", json=row, timeout=TIMEOUT,
                         params={"on_conflict": "submission_id,lang"},
                         headers={**h, "Prefer": "resolution=ignore-duplicates,return=minimal"}))


def update_report(rid, fields):
    """판정이 바뀐 리포트를 새 글로 바꾼다. created_at 은 그대로 (하루 한도에 다시 세지 않음)."""
    url, h = _base()
    fields = {k: v for k, v in fields.items() if k not in ("submission_id", "device_id", "lang")}
    _check(_http.patch(f"{url}/rest/v1/reports", params={"id": f"eq.{rid}"}, json=fields,
                          timeout=TIMEOUT, headers={**h, "Prefer": "return=minimal"}))


def count_reports_since(device_id, since_iso):
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/reports", timeout=TIMEOUT, params={
        "device_id": f"eq.{device_id}", "created_at": f"gte.{since_iso}", "select": "id"},
        headers={**h, "Prefer": "count=exact", "Range": "0-0"}))
    rng = r.headers.get("Content-Range", "")  # 예: 0-0/3 또는 */0
    try:
        return int(rng.rsplit("/", 1)[1])
    except (IndexError, ValueError):
        return len(r.json())


# ---- 6단계: 계정 (표 이름을 받아 쓰는 공통 함수) ----

def select(table, params):
    """PostgREST 조회. params 예: {"login_key": "eq.abc", "select": "*"}"""
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/{table}", params=params, headers=h, timeout=TIMEOUT))
    return r.json()


def select_all(table, params, page=1000, cap=200000):
    """끝까지 읽기: Supabase 는 한 번에 1000행까지만 주므로 1000행씩 나눠 읽는다.
    (order 를 꼭 넣을 것: 순서가 없으면 쪽마다 겹치거나 빠질 수 있음)"""
    out, off = [], 0
    while True:
        rows = select(table, {**params, "limit": str(page), "offset": str(off)})
        out += rows
        if len(rows) < page or len(out) >= cap:
            return out
        off += page


def insert_rows(table, rows, returning=True):
    url, h = _base()
    prefer = "return=representation" if returning else "return=minimal"
    r = _check(_http.post(f"{url}/rest/v1/{table}", json=rows, timeout=TIMEOUT,
                             headers={**h, "Prefer": prefer}))
    return r.json() if returning else None


def patch(table, filters, fields):
    """filters 예: {"id": "eq.xxx"}. 바뀐 행 목록을 돌려준다."""
    url, h = _base()
    r = _check(_http.patch(f"{url}/rest/v1/{table}", params=filters, json=fields, timeout=TIMEOUT,
                              headers={**h, "Prefer": "return=representation"}))
    return r.json()


def upsert(table, rows, on_conflict, ignore=False):
    """같은 열쇠(on_conflict)가 있으면 ignore=True 는 그대로 두고, 아니면 새 값으로 바꾼다."""
    url, h = _base()
    res = "ignore-duplicates" if ignore else "merge-duplicates"
    _check(_http.post(f"{url}/rest/v1/{table}", json=rows, params={"on_conflict": on_conflict}, timeout=TIMEOUT,
                         headers={**h, "Prefer": f"resolution={res},return=minimal"}))


def rpc(name, args=None):
    """DB 함수 부르기 (예: usage_storage)."""
    url, h = _base()
    r = _check(_http.post(f"{url}/rest/v1/rpc/{name}", json=args or {}, headers=h, timeout=TIMEOUT))
    return r.json()


def delete(table, filters):
    url, h = _base()
    if not filters:
        raise ValueError("delete without filter")
    _check(_http.delete(f"{url}/rest/v1/{table}", params=filters, timeout=TIMEOUT,
                           headers={**h, "Prefer": "return=minimal"}))


def remove_files(bucket, paths):
    """저장 공간의 파일 여러 개 삭제 (없는 파일은 무시)."""
    paths = [p for p in paths if p]
    if not paths:
        return
    url, h = _base()
    for i in range(0, len(paths), 100):
        _check(_http.delete(f"{url}/storage/v1/object/{bucket}", json={"prefixes": paths[i:i + 100]},
                               headers=h, timeout=TIMEOUT))


def list_by_user(user_id, limit):
    """list_by_device 와 같은 모양으로 계정의 기록을 돌려준다."""
    return _list_submissions("user_id", user_id, limit)


def count_reports_since_user(user_id, since_iso):
    """이 사람이 만든 리포트 수 (예전 리포트는 만든 사람 기록이 없어서 주인 기준으로 셈)."""
    url, h = _base()
    r = _check(_http.get(f"{url}/rest/v1/reports", timeout=TIMEOUT, params={
        "or": f"(created_by.eq.{user_id},and(created_by.is.null,user_id.eq.{user_id}))",
        "created_at": f"gte.{since_iso}", "select": "id"},
        headers={**h, "Prefer": "count=exact", "Range": "0-0"}))
    rng = r.headers.get("Content-Range", "")
    try:
        return int(rng.rsplit("/", 1)[1])
    except (IndexError, ValueError):
        return len(r.json())
