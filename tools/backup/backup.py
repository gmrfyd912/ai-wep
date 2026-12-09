"""자료 정기 백업 (박사 요청 2026-12-05): 매일 Supabase의 모든 표 + 새로 생긴 사진을 비밀번호로 잠가 박사 구글 드라이브에 보관.

GitHub Actions(.github/workflows/backup.yml)가 매일 새벽 3시(한국)에 실행한다.
  python tools/backup/backup.py backup   # 백업 (표 전부 + 새 사진)
  python tools/backup/backup.py verify   # 되살리기 시험: 드라이브의 가장 최근 백업을 내려받아 열어 보고 줄 수 확인
  python tools/backup/backup.py originals-count / originals-move   # 사진 원본을 드라이브로 (photo_move.py 참고)
필요한 환경 변수(GitHub › Settings › Secrets): SUPABASE_URL, SUPABASE_SECRET_KEY, BACKUP_PASSWORD, RCLONE_CONF.
필요한 프로그램: 7z(압축·잠금), rclone(구글 드라이브).

⚠ 공개 저장소의 실행 기록은 누구나 볼 수 있으므로, 화면에는 숫자만 찍고 자료 내용·파일 이름은 찍지 않는다.

드라이브 안 모양 (폴더 이름 AI-WEP-백업):
  db/db-2026-12-05.7z        그날의 모든 표 (표마다 JSON 하나)
  photos/photos-2026-12-05.7z 그날 새로 생긴 사진만 (사진은 지우지 않고 계속 쌓는다)
  photos/manifest.json        지금까지 백업한 사진 목록 (다음 날 새 사진만 고르는 데 씀, 경로만 있음)
보관 기간(db): 최근 14일은 매일, 8주 안은 일요일 것, 12개월 안은 그달 첫 백업. 나머지는 지운다.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import requests

KST = timezone(timedelta(hours=9))
ROOT = "gdrive:AI-WEP-백업"
PAGE = 1000          # Supabase가 한 번에 주는 최대 줄 수
KEEP_DAILY = 14      # 매일 것 보관 일수
KEEP_WEEKS = 8       # 일요일 것 보관 주 수
KEEP_MONTHS = 12     # 매달 첫 것 보관 개월 수
HERE = Path(__file__).resolve().parent
SQL_DIR = HERE.parent.parent / "server" / "supabase"

http = requests.Session()


# ---------- Supabase ----------
def _base():
    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SECRET_KEY"]
    h = {"apikey": key}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    return url, h


def _get(path, params=None, headers=None, tries=4):
    url, h = _base()
    for i in range(tries):
        r = http.get(url + path, params=params, headers={**h, **(headers or {})}, timeout=120)
        if r.status_code < 300:
            return r
        if r.status_code < 500 and r.status_code != 429:
            break
        time.sleep(2 ** i * 3)
    raise RuntimeError(f"Supabase {r.status_code} ({path.split('?')[0][:60]})")


def tables_and_keys():
    """표 이름과 정렬에 쓸 기본 키. Supabase가 알려 주는 표 목록 + 저장소 SQL 파일의 표 목록을 합친다."""
    names, keys = set(), {}
    try:
        spec = _get("/rest/v1/", headers={"Accept": "application/openapi+json"}).json()
        for name, d in (spec.get("definitions") or {}).items():
            names.add(name)
            pk = [c for c, v in (d.get("properties") or {}).items() if "<pk/>" in (v.get("description") or "")]
            if pk:
                keys[name] = pk
    except Exception as e:  # noqa: BLE001
        print("표 목록(Supabase) 실패, SQL 파일 목록만 사용:", str(e)[:80])
    for f in SQL_DIR.glob("*.sql"):
        for m in re.finditer(r"create table (?:if not exists )?(?:public\.)?([a-z_0-9]+)", f.read_text(encoding="utf-8"), re.I):
            names.add(m.group(1).lower())
    return sorted(names), keys


def dump_table(name, pk, out):
    """표 하나를 통째로 JSON 파일로. 없는 표(아직 SQL 안 돌림)는 None, 서버 키에 읽기 권한이 없는 표는 "denied"."""
    order = ",".join(f"{c}.asc" for c in pk) if pk else None
    rows, off = [], 0
    while True:
        params = {"select": "*", "limit": str(PAGE), "offset": str(off)}
        if order:
            params["order"] = order
        try:
            batch = _get(f"/rest/v1/{name}", params).json()
        except RuntimeError as e:
            if off == 0 and "Supabase 404" in str(e):
                return None
            if off == 0 and "Supabase 403" in str(e):
                return "denied"
            raise
        rows += batch
        if len(batch) < PAGE:
            break
        off += PAGE
    out.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return len(rows)


def list_bucket(bucket, prefix=""):
    """창고(버킷) 안 모든 파일 경로 (폴더 안까지)."""
    url, h = _base()
    out, off = [], 0
    while True:
        r = http.post(f"{url}/storage/v1/object/list/{bucket}", headers=h, timeout=60,
                      json={"prefix": prefix, "limit": 1000, "offset": off, "sortBy": {"column": "name", "order": "asc"}})
        if r.status_code >= 300:
            raise RuntimeError(f"사진 목록 {r.status_code}")
        items = r.json()
        for it in items:
            path = f"{prefix}/{it['name']}" if prefix else it["name"]
            if it.get("id") is None:          # 폴더
                out += list_bucket(bucket, path)
            elif it["name"] != ".emptyFolderPlaceholder":
                out.append(path)
        if len(items) < 1000:
            return out
        off += 1000


def buckets():
    return [b["name"] for b in _get("/storage/v1/bucket").json()]


def download_object(bucket, path, dest):
    r = _get(f"/storage/v1/object/{bucket}/{requests.utils.quote(path)}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(r.content)
    return len(r.content)


def log_row(row):
    """백업 기록 표(backup_log)에 한 줄. 실패하면 관리자 '확인할 일'에도 올린다."""
    url, h = _base()
    try:
        r = http.post(f"{url}/rest/v1/backup_log", json=row, headers={**h, "Prefer": "return=minimal"}, timeout=30)
        if r.status_code >= 300:
            print("백업 기록 저장 실패", r.status_code)
    except Exception as e:  # noqa: BLE001
        print("백업 기록 저장 실패", str(e)[:80])
    if not row.get("ok"):
        try:
            admins = http.get(f"{url}/rest/v1/users", params={"role": "eq.admin", "status": "eq.active", "select": "id"},
                              headers=h, timeout=30).json()
            now = datetime.now(timezone.utc).isoformat()
            items = [{"user_id": a["id"], "kind": "backup_failed", "ref_id": row["kind"], "name": row.get("message", "")[:200],
                      "data": {}, "created_at": now, "seen_at": None} for a in admins]
            if items:
                http.post(f"{url}/rest/v1/inbox_items", params={"on_conflict": "user_id,kind,ref_id"}, json=items,
                          headers={**h, "Prefer": "resolution=merge-duplicates,return=minimal"}, timeout=30)
        except Exception as e:  # noqa: BLE001
            print("관리자 알림 실패", str(e)[:80])


# ---------- 7z · rclone ----------
def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        # 오류 내용에 파일 이름이 섞일 수 있어 마지막 줄 일부만
        tail = (r.stderr or r.stdout).strip().splitlines()[-1:] or [""]
        raise RuntimeError(f"{cmd[0]} 실패: {tail[0][:120]}")
    return r.stdout


def pack(src_dir, archive):
    """폴더를 비밀번호로 잠근 7z 하나로 (파일 이름까지 숨김: -mhe=on)."""
    pw = os.environ["BACKUP_PASSWORD"]
    run(["7z", "a", "-t7z", "-mx=5", "-mhe=on", f"-p{pw}", str(archive), "."], cwd=src_dir)
    return archive.stat().st_size


def unpack(archive, dest):
    pw = os.environ["BACKUP_PASSWORD"]
    run(["7z", "x", "-y", f"-p{pw}", f"-o{dest}", str(archive)])


def rclone(*args):
    return run(["rclone", "--config", os.environ.get("RCLONE_CONFIG_PATH", "rclone.conf"), *args])


def drive_free():
    try:
        info = json.loads(rclone("about", "gdrive:", "--json"))
        return info.get("free")
    except Exception:  # noqa: BLE001
        return None


def keep_set(names, today):
    """보관할 db 파일 이름들. names = ['db-2026-12-05.7z', ...]"""
    dated = {}
    for n in names:
        m = re.match(r"db-(\d{4}-\d{2}-\d{2})\.7z$", n)
        if m:
            dated[n] = date.fromisoformat(m.group(1))
    keep = set()
    month_first = {}
    for n, d in sorted(dated.items(), key=lambda x: x[1]):
        age = (today - d).days
        if age < KEEP_DAILY:
            keep.add(n)
        elif age < KEEP_WEEKS * 7 and d.weekday() == 6:
            keep.add(n)
        if (today.year * 12 + today.month) - (d.year * 12 + d.month) < KEEP_MONTHS:
            month_first.setdefault((d.year, d.month), n)
    keep |= set(month_first.values())
    return keep


# ---------- 백업 ----------
def backup():
    today = datetime.now(KST).date()
    stamp = today.isoformat()
    work = Path(tempfile.mkdtemp())
    row = {"kind": "backup", "ok": False, "tables": 0, "rows": 0, "new_photos": 0, "bytes": 0}
    try:
        # 1) 표 전부
        tdir = work / "db"
        tdir.mkdir()
        names, keys = tables_and_keys()
        counts, denied = {}, []
        for n in names:
            c = dump_table(n, keys.get(n) or [], tdir / f"{n}.json")
            if c == "denied":
                denied.append(n)     # 한 표 때문에 전체 백업을 멈추지 않는다 (그 표만 빠짐, 관리자 화면에 이름 표시)
            elif c is not None:
                counts[n] = c
        if denied:
            print(f"권한이 없어 건너뛴 표 {len(denied)}개")
        (tdir / "_counts.json").write_text(json.dumps({"date": stamp, "counts": counts}, ensure_ascii=False), encoding="utf-8")
        row["tables"], row["rows"] = len(counts), sum(counts.values())
        print(f"표 {row['tables']}개, 모두 {row['rows']}줄")
        db_arc = work / f"db-{stamp}.7z"
        row["bytes"] += pack(tdir, db_arc)
        rclone("copyto", str(db_arc), f"{ROOT}/db/{db_arc.name}")

        # 2) 새 사진만
        man_path = work / "manifest.json"
        try:
            rclone("copyto", f"{ROOT}/photos/manifest.json", str(man_path))
            manifest = set(json.loads(man_path.read_text(encoding="utf-8")))
        except RuntimeError:
            manifest = set()        # 첫날: 전부
        pdir = work / "photos"
        new = []
        for b in buckets():
            for p in list_bucket(b):
                if b == "photos" and p.startswith("originals/"):
                    continue    # 원본 대기 폴더: 원본은 구글 드라이브 AI-WEP-원본사진 에 따로 보관 (photo_move.py)
                key = f"{b}/{p}"
                if key not in manifest:
                    download_object(b, p, pdir / b / p)
                    new.append(key)
        row["new_photos"] = len(new)
        print(f"새 사진 {len(new)}장")
        if new:
            ph_arc = work / f"photos-{stamp}.7z"
            row["bytes"] += pack(pdir, ph_arc)
            # 같은 날 두 번 돌면 덮어쓰지 않고 시각을 붙인다
            name = ph_arc.name if not _exists(f"photos/{ph_arc.name}") else f"photos-{stamp}-{datetime.now(KST):%H%M}.7z"
            rclone("copyto", str(ph_arc), f"{ROOT}/photos/{name}")
            man_path.write_text(json.dumps(sorted(manifest | set(new))), encoding="utf-8")
            rclone("copyto", str(man_path), f"{ROOT}/photos/manifest.json")

        # 3) 오래된 db 정리
        have = [n for n in rclone("lsf", f"{ROOT}/db/").split() if n.endswith(".7z")]
        drop = [n for n in have if n not in keep_set(have, today)]
        for n in drop:
            rclone("deletefile", f"{ROOT}/db/{n}")
        print(f"보관 중인 날짜별 백업 {len(have) - len(drop)}개 (지운 것 {len(drop)}개)")

        row["drive_free"] = drive_free()
        row["ok"] = True
        row["message"] = ("권한이 없어 빠진 표: " + ", ".join(denied)) if denied else ""
    except Exception as e:  # noqa: BLE001
        row["message"] = str(e)[:300]
        print("백업 실패:", row["message"])
    finally:
        shutil.rmtree(work, ignore_errors=True)
    log_row(row)
    return 0 if row["ok"] else 1


def _exists(rel):
    try:
        return bool(rclone("lsf", f"{ROOT}/{rel}").strip())
    except RuntimeError:
        return False


# ---------- 되살리기 시험 ----------
def verify():
    """가장 최근 db 백업을 내려받아 비밀번호로 열고, 표마다 줄 수가 기록과 같은지 본다. 사진 묶음도 하나씩 열리는지 본다."""
    work = Path(tempfile.mkdtemp())
    row = {"kind": "verify", "ok": False, "tables": 0, "rows": 0, "new_photos": 0, "bytes": 0}
    try:
        have = sorted(n for n in rclone("lsf", f"{ROOT}/db/").split() if n.endswith(".7z"))
        if not have:
            raise RuntimeError("드라이브에 백업이 없어요")
        latest = have[-1]
        rclone("copyto", f"{ROOT}/db/{latest}", str(work / latest))
        unpack(work / latest, work / "db")
        counts = json.loads((work / "db" / "_counts.json").read_text(encoding="utf-8"))["counts"]
        bad = [n for n, c in counts.items() if len(json.loads((work / "db" / f"{n}.json").read_text(encoding="utf-8"))) != c]
        if bad:
            raise RuntimeError(f"줄 수가 다른 표 {len(bad)}개")
        row["tables"], row["rows"] = len(counts), sum(counts.values())
        # 사진 묶음: 목록만 확인 (7z t = 비밀번호로 열어서 깨진 곳 검사)
        photos = [n for n in rclone("lsf", f"{ROOT}/photos/").split() if n.endswith(".7z")]
        for n in photos[-3:]:   # 최근 3개만 (전부는 시간이 오래 걸림)
            rclone("copyto", f"{ROOT}/photos/{n}", str(work / n))
            run(["7z", "t", f"-p{os.environ['BACKUP_PASSWORD']}", str(work / n)])
            (work / n).unlink()
        row["new_photos"] = len(photos)
        row["message"] = latest[3:13]
        row["ok"] = True
        print(f"되살리기 시험 통과: 표 {row['tables']}개, {row['rows']}줄, 사진 묶음 {len(photos)}개")
    except Exception as e:  # noqa: BLE001
        row["message"] = "되살리기 시험 실패: " + str(e)[:280]
        print(row["message"])
    finally:
        shutil.rmtree(work, ignore_errors=True)
    log_row(row)
    return 0 if row["ok"] else 1


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "backup"
    if what.startswith("originals"):
        import photo_move   # 사진 원본을 구글 드라이브로 (2026-12-09)
        sys.exit({"originals": photo_move.move_waiting, "originals-count": photo_move.count,
                  "originals-move": photo_move.migrate}[what]())
    if what == "backup":
        import photo_move
        photo_move.move_waiting()   # 대기 폴더에 남은 원본을 먼저 드라이브로 (실패해도 백업은 계속)
    sys.exit(backup() if what == "backup" else verify())
