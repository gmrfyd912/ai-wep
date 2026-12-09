"""사진 원본을 구글 드라이브로 (박사 요청 2026-12-09, Supabase 저장 공간 아끼기). backup.py 가 부른다.

  python tools/backup/backup.py originals        # 매일 03:00 백업 전에 자동: 대기 폴더(photos/originals/)에 남은 원본을 드라이브로
  python tools/backup/backup.py originals-count  # 이미 올라간 사진 세어 보기 (아무것도 바꾸지 않음)
  python tools/backup/backup.py originals-move   # 이미 올라간 사진 옮기기: 원본은 드라이브로, 사진 자리는 화면용(긴 변 1600px)

드라이브 안 모양 (폴더 AI-WEP-원본사진, 잠그지 않은 보통 사진이라 드라이브에서 바로 열어 볼 수 있음):
  2026-12/{기록 id}.jpg       정면 원본 (분석한 크기 그대로)
  2026-12/{기록 id}_back.jpg  이면 원본
기록 표 submissions.original_path = "drive:2026-12/{id}.jpg" (step51).

옮기기 순서 (중간에 끊겨도 다시 돌리면 이어서 함, 원본을 잃지 않게):
  ① 사진을 받아 드라이브에 원본으로 올림 (드라이브에 이미 있으면 덮어쓰지 않음)
  ② 사진 자리를 같은 이름의 화면용 사진으로 바꿈 (휴대폰에 받아 둔 사진·기록 연결 그대로)
  ③ 기록에 드라이브 위치를 적음 → 다음에 돌리면 건너뜀
결과 그림(results)과 작은 사진은 손대지 않는다. 화면에는 숫자만 찍는다 (공개 저장소의 실행 기록).
"""
import io
import shutil
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from PIL import Image

import backup as B

KST = timezone(timedelta(hours=9))
DRIVE = "gdrive:AI-WEP-원본사진"
WAIT = "originals/"
DISPLAY_SIDE = 1600
DISPLAY_QUALITY = 85
CHUNK = 100            # 한 번에 읽는 기록 수
ORPHAN_DAYS = 2        # 기록이 없는 대기 원본(올리다 실패한 것)은 이만큼 지나면 지운다


def month_of(created_at):
    d = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
    return d.astimezone(KST).strftime("%Y-%m")


def list_sized(bucket, prefix=""):
    """[(경로, 크기, 만든 시각)] 폴더 안까지."""
    url, h = B._base()
    out, off = [], 0
    while True:
        r = B.http.post(f"{url}/storage/v1/object/list/{bucket}", headers=h, timeout=60,
                        json={"prefix": prefix, "limit": 1000, "offset": off, "sortBy": {"column": "name", "order": "asc"}})
        if r.status_code >= 300:
            raise RuntimeError(f"사진 목록 {r.status_code}")
        items = r.json()
        for it in items:
            path = f"{prefix}/{it['name']}" if prefix else it["name"]
            if it.get("id") is None:
                out += list_sized(bucket, path)
            elif it["name"] != ".emptyFolderPlaceholder":
                out.append((path, int((it.get("metadata") or {}).get("size") or 0), it.get("created_at")))
        if len(items) < 1000:
            return out
        off += 1000


def _rest(method, path, **kw):
    url, h = B._base()
    for i in range(4):
        r = B.http.request(method, url + path, headers={**h, **kw.pop("headers", {})}, timeout=120, **kw)
        if r.status_code < 300:
            return r
        if r.status_code < 500 and r.status_code != 429:
            break
        time.sleep(2 ** i * 3)
    raise RuntimeError(f"Supabase {r.status_code} ({path.split('?')[0][:60]})")


SEL = "id,created_at,photo_path,original_path,back_photo:result->back->>photo_path"


def subs_by_ids(ids):
    out = {}
    for i in range(0, len(ids), 100):
        part = ids[i:i + 100]
        for r in _rest("GET", "/rest/v1/submissions", params={"id": f"in.({','.join(part)})", "select": SEL}).json():
            out[r["id"]] = r
    return out


def waiting_set():
    """대기 폴더에 원본이 있는 사진 자리들 (새로 올린 사진: 사진 자리는 이미 화면용이라 옮기기에서 빼야 함)."""
    return {p[len(WAIT):] for p, _, _ in list_sized("photos", "originals")}


def to_migrate(after_id=None):
    """아직 옮기지 않은 기록 (사진이 있고 original_path 가 빈 것), id 순서로 CHUNK 개."""
    params = {"select": SEL, "original_path": "is.null", "photo_path": "not.is.null", "order": "id.asc", "limit": str(CHUNK)}
    if after_id:
        params["id"] = f"gt.{after_id}"
    return _rest("GET", "/rest/v1/submissions", params=params).json()


def set_original(sid, rel):
    _rest("PATCH", "/rest/v1/submissions", params={"id": f"eq.{sid}"}, json={"original_path": f"drive:{rel}"},
          headers={"Prefer": "return=minimal"})


def download(path):
    return _rest("GET", f"/storage/v1/object/photos/{requests.utils.quote(path)}").content


def upload(path, data):
    _rest("POST", f"/storage/v1/object/photos/{requests.utils.quote(path)}", data=data,
          headers={"Content-Type": "image/jpeg", "x-upsert": "true"})


def remove(paths):
    if paths:
        _rest("DELETE", "/storage/v1/object/photos", json={"prefixes": paths})


def drive_has(rel):
    try:
        return bool(B.rclone("lsf", f"{DRIVE}/{rel}").strip())
    except RuntimeError:
        return False


def put_drive(data, rel, work):
    tmp = Path(work) / "up.jpg"
    tmp.write_bytes(data)
    B.rclone("copyto", str(tmp), f"{DRIVE}/{rel}")


def shrink(data):
    """화면용(긴 변 1600px). 이미 작으면 None (바꿀 것 없음)."""
    img = Image.open(io.BytesIO(data))
    if max(img.size) <= DISPLAY_SIDE:
        return None
    img = img.convert("RGB")
    img.thumbnail((DISPLAY_SIDE, DISPLAY_SIDE), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=DISPLAY_QUALITY)
    return buf.getvalue()


# ---------- 매일: 대기 폴더 → 드라이브 ----------
def move_waiting():
    row = {"kind": "originals", "ok": False, "tables": 0, "rows": 0, "new_photos": 0, "bytes": 0}
    work = tempfile.mkdtemp()
    try:
        files = list_sized("photos", "originals")
        sids = sorted({p.rsplit("/", 1)[-1].split(".")[0].removesuffix("_back") for p, _, _ in files})
        subs = subs_by_ids(sids)
        moved = left = orphan = 0
        old = (datetime.now(timezone.utc) - timedelta(days=ORPHAN_DAYS)).isoformat()
        for path, size, made in files:
            name = path.rsplit("/", 1)[-1]
            sid = name.split(".")[0].removesuffix("_back")
            sub = subs.get(sid)
            if not sub:
                if made and made < old:
                    remove([path])
                    orphan += 1
                else:
                    left += 1
                continue
            try:
                rel = f"{month_of(sub['created_at'])}/{name}"
                if not drive_has(rel):
                    put_drive(download(path), rel, work)
                if not name.endswith("_back.jpg"):
                    set_original(sid, rel)
                remove([path])
                moved += 1
                row["bytes"] += size
            except Exception as e:  # noqa: BLE001
                left += 1
                print("원본 하나 옮기기 실패:", str(e)[:80])
        row.update(new_photos=moved, rows=left, ok=left == 0, drive_free=B.drive_free(),
                   message=f"대기 원본 {moved}장 드라이브로 옮김, 남은 것 {left}장" + (f", 주인 없는 것 {orphan}장 지움" if orphan else ""))
        print(row["message"])
    except Exception as e:  # noqa: BLE001
        row["message"] = "대기 원본 옮기기 실패: " + str(e)[:200]
        print(row["message"])
    finally:
        shutil.rmtree(work, ignore_errors=True)
    B.log_row(row)
    return 0   # 백업은 이어서 한다


# ---------- 한 번: 이미 올라간 사진 ----------
def _gb(n):
    return f"{n / 1024 ** 3:.2f}GB"


def count():
    row = {"kind": "originals", "ok": False, "tables": 0, "rows": 0, "new_photos": 0, "bytes": 0}
    try:
        sizes = {}
        totals = {}
        for b in B.buckets():
            for p, s, _ in list_sized(b):
                sizes[f"{b}/{p}"] = s
                totals[b] = totals.get(b, 0) + s
        n = backs = 0
        move_bytes = 0
        after = None
        waiting = waiting_set()
        while True:
            rows = to_migrate(after)
            for r in rows:
                if r["photo_path"] in waiting:
                    continue
                n += 1
                move_bytes += sizes.get(f"photos/{r['photo_path']}", 0)
                if r.get("back_photo"):
                    backs += 1
                    move_bytes += sizes.get(f"photos/{r['back_photo']}", 0)
            if len(rows) < CHUNK:
                break
            after = rows[-1]["id"]
        total = sum(totals.values())
        est = total - move_bytes * 0.73     # 화면용은 원본의 약 27% (시험 사진 8장 평균)
        free = B.drive_free()
        row.update(ok=True, rows=n, new_photos=0, bytes=move_bytes, drive_free=free,
                   message=(f"세어 보기: 옮길 사진 {n + backs}장(정면 {n}·이면 {backs}, {_gb(move_bytes)}). "
                            f"지금 Supabase 파일 {_gb(total)} → 옮긴 뒤 약 {_gb(est)}. "
                            f"드라이브 남은 공간 {_gb(free) if free else '-'}"))
        print(row["message"])
    except Exception as e:  # noqa: BLE001
        row["message"] = "세어 보기 실패: " + str(e)[:200]
        print(row["message"])
    B.log_row(row)
    return 0 if row["ok"] else 1


def migrate():
    row = {"kind": "originals", "ok": False, "tables": 0, "rows": 0, "new_photos": 0, "bytes": 0}
    work = tempfile.mkdtemp()
    done = failed = 0
    saved = 0
    try:
        waiting = waiting_set()
        after = None
        while True:
            rows = to_migrate(after)
            for r in rows:
                if r["photo_path"] in waiting:   # 새로 올린 사진: 매일 옮기기가 대기 폴더의 원본으로 처리
                    continue
                try:
                    rel = f"{month_of(r['created_at'])}/{r['id']}.jpg"
                    pairs = [(r["photo_path"], rel)]
                    if r.get("back_photo"):
                        pairs.append((r["back_photo"], rel[:-4] + "_back.jpg"))
                    for path, drel in pairs:
                        data = download(path)
                        if not drive_has(drel):     # ① 원본을 드라이브로 (이미 있으면 그대로: 다시 돌려도 원본을 덮지 않음)
                            put_drive(data, drel, work)
                        small = shrink(data)         # ② 같은 자리에 화면용
                        if small is not None:
                            upload(path, small)
                            saved += len(data) - len(small)
                    set_original(r["id"], rel)       # ③ 기록
                    done += 1
                except Exception as e:  # noqa: BLE001 - 그 사진만 그대로 두고 다음으로
                    failed += 1
                    print("사진 하나 옮기기 실패:", str(e)[:80])
            print(f"옮김 {done}장, 실패 {failed}장")
            if len(rows) < CHUNK:
                break
            after = rows[-1]["id"]
        row.update(ok=failed == 0, rows=failed, new_photos=done, bytes=saved, drive_free=B.drive_free(),
                   message=f"사진 옮기기: {done}건 옮김, 실패 {failed}건(그대로 둠), Supabase {_gb(saved)} 줄임")
    except Exception as e:  # noqa: BLE001
        row["message"] = f"사진 옮기기 중단({done}건 옮긴 뒤, 다시 돌리면 이어서 함): " + str(e)[:160]
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(row["message"])
    B.log_row(row)
    return 0 if row["ok"] else 1
