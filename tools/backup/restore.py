"""백업에서 되살리기 (사고가 났을 때만). 보통은 Claude에게 "○월 ○일 백업으로 되살려줘"라고 하면 이 순서로 한다.

1) 드라이브(AI-WEP-백업/db)에서 그날 파일을 내려받는다: rclone copy gdrive:AI-WEP-백업/db/db-2026-12-05.7z .
2) 새 Supabase로 옮기는 경우: server/supabase/step*.sql 을 번호 순서대로 먼저 실행해 빈 표를 만든다.
3) 실행 (SUPABASE_URL·SUPABASE_SECRET_KEY = 되살릴 곳, BACKUP_PASSWORD = 백업 비밀번호):
   python tools/backup/restore.py db-2026-12-05.7z                    # 모든 표
   python tools/backup/restore.py db-2026-12-05.7z --table submissions  # 표 하나만
   python tools/backup/restore.py db-2026-12-05.7z --user <회원 id>      # 한 사람 기록만 (user_id 칸이 있는 표)
   python tools/backup/restore.py --photos photos-*.7z                  # 사진 (모든 사진 묶음을 차례로)
같은 id의 줄은 백업 내용으로 덮어쓰고, 백업 뒤에 새로 생긴 줄은 그대로 둔다. 지운 것을 되살리는 데 안전하다.
"""
import argparse
import json
import mimetypes
import os
import sys
import tempfile
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backup  # noqa: E402

http = requests.Session()


def upsert(table, rows, pk):
    url, h = backup._base()
    for i in range(0, len(rows), 500):
        params = {"on_conflict": ",".join(pk)} if pk else None
        r = http.post(f"{url}/rest/v1/{table}", params=params, json=rows[i:i + 500], timeout=120,
                      headers={**h, "Prefer": "resolution=merge-duplicates,return=minimal"})
        if r.status_code >= 300:
            raise RuntimeError(f"{table} {r.status_code}: {r.text[:200]}")


def restore_db(archive, only_table=None, only_user=None):
    work = Path(tempfile.mkdtemp())
    backup.unpack(Path(archive).resolve(), work)
    _, keys = backup.tables_and_keys()
    todo = {}
    for f in sorted(work.glob("*.json")):
        if f.name.startswith("_") or (only_table and f.stem != only_table):
            continue
        rows = json.loads(f.read_text(encoding="utf-8"))
        if only_user:
            rows = [r for r in rows if str(r.get("user_id")) == only_user or (f.stem == "users" and str(r.get("id")) == only_user)]
        if rows:
            todo[f.stem] = rows
    # 다른 표를 가리키는 줄이 먼저 들어가야 하는 경우가 있어, 실패한 표는 다음 바퀴에 다시 (더 진전이 없으면 멈춤)
    for _ in range(6):
        failed = {}
        for t, rows in todo.items():
            try:
                upsert(t, rows, keys.get(t) or [])
                print(f"되살림: {t} {len(rows)}줄")
            except RuntimeError as e:
                failed[t] = rows
                last = str(e)
        if not failed:
            return 0
        if len(failed) == len(todo):
            print("더 진전이 없어요:", last)
            return 1
        todo = failed
    return 1


def restore_photos(archives):
    url, h = backup._base()
    for a in archives:
        work = Path(tempfile.mkdtemp())
        backup.unpack(Path(a).resolve(), work)
        n = 0
        for f in work.rglob("*"):
            if f.is_file():
                rel = f.relative_to(work).as_posix()
                bucket, path = rel.split("/", 1)
                r = http.post(f"{url}/storage/v1/object/{bucket}/{requests.utils.quote(path)}", data=f.read_bytes(), timeout=120,
                              headers={**h, "x-upsert": "true", "Content-Type": mimetypes.guess_type(f.name)[0] or "application/octet-stream"})
                if r.status_code >= 300:
                    print("사진 올리기 실패", r.status_code)
                n += 1
        print(f"{Path(a).name}: 사진 {n}장")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("archive", nargs="*")
    ap.add_argument("--table")
    ap.add_argument("--user")
    ap.add_argument("--photos", action="store_true")
    a = ap.parse_args()
    if not os.environ.get("BACKUP_PASSWORD"):
        sys.exit("BACKUP_PASSWORD 가 필요해요")
    sys.exit(restore_photos(a.archive) if a.photos else restore_db(a.archive[0], a.table, a.user))
