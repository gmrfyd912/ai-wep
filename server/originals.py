"""사진 원본은 구글 드라이브에, Supabase에는 화면용 사진만 (박사 요청 2026-12-09, 저장 공간 아끼기).

- 분석은 지금처럼 올라온 원본으로 한다 (이 파일은 분석에 손대지 않음).
- Supabase photos/{uid}/{sid}.jpg 는 화면용(긴 변 1600px). 앱에서 원래 사진은 분석이 안 됐을 때 작은 칸(높이 260)에만
  보여서, 화면에서는 지금과 똑같이 보인다. 확대해서 보는 결과 그림·작은 사진은 그대로.
- 원본(지금까지 저장하던 것과 같은 긴 변 3000px·품질 92)은 먼저 Supabase photos/originals/{uid}/{sid}.jpg 에 잠깐 두고,
  서버가 뒤에서 드라이브 AI-WEP-원본사진/YYYY-MM/{sid}.jpg 로 옮긴 뒤 지운다.
  옮기기에 실패하면(서버 재시작·연결 값 없음) 매일 03:00 백업(tools/backup/backup.py originals)이 대신 옮긴다.
- submissions.original_path (step51): "drive:2026-12/{sid}.jpg" = 드라이브에 있음. 비어 있으면
  ① 아직 대기 폴더에 있거나 ② 예전 기록이라 photo_path 가 원본 (사진 옮기기 전).
- 이면 사진 원본은 같은 달 폴더의 {sid}_back.jpg (기록은 따로 남기지 않고 정면 위치에서 계산).
- 드라이브 연결: Render 환경 변수 GDRIVE_RCLONE_CONF = 백업에 쓰는 RCLONE_CONF 와 같은 글.
  rclone 프로그램은 처음 쓸 때 공식 사이트(downloads.rclone.org)에서 받아 SHA256 을 확인하고 /tmp 에 둔다.
  scope=drive.file 이라 이 연결이 만든 파일만 볼 수 있다 (박사의 다른 드라이브 파일은 못 봄).
"""
import hashlib
import io
import os
import queue
import shutil
import stat
import subprocess
import tempfile
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import cv2
import numpy as np
import requests

import store

KST = timezone(timedelta(hours=9))
DISPLAY_SIDE = 1600       # 화면용 사진 긴 변 (예시 값: 결과 화면 칸 높이 260의 2배 넘게)
DISPLAY_QUALITY = 85
ORIGINAL_QUALITY = 92     # 지금까지 저장하던 원본과 같은 품질
WAIT_PREFIX = "originals/"
DRIVE_DIR = "AI-WEP-원본사진"
RCLONE_VERSION = "v1.68.2"
BATCH = 20                # 학습용 ZIP: 드라이브에서 한 번에 받는 사진 수 (무료 서버 디스크·메모리 아끼기)

_dir = os.path.join(tempfile.gettempdir(), "aiwep-rclone")
_lock = threading.Lock()
_jobs: "queue.Queue[tuple]" = queue.Queue()
_worker = None
_free = threading.Event()   # 사진 분석을 안 하는 동안만 켜짐: 드라이브로 옮기는 일이 분석과 CPU·메모리를 나눠 쓰지 않게
_free.set()
HOLD_MAX_S = 600            # 분석이 쉬지 않고 이어져도 이만큼 기다렸으면 옮긴다
_pool = ThreadPoolExecutor(max_workers=6)


# ---------- 화면용 사진 ----------
def jpg(img, quality):
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("encode")
    return buf.tobytes()


def display_bytes(img):
    h, w = img.shape[:2]
    s = DISPLAY_SIDE / max(h, w)
    if s < 1:
        img = cv2.resize(img, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    return jpg(img, DISPLAY_QUALITY)


# ---------- 위치 ----------
def wait_path(photo_path):
    return WAIT_PREFIX + photo_path


def month_of(created_at=None):
    if created_at:
        d = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
    else:
        d = datetime.now(timezone.utc)
    return d.astimezone(KST).strftime("%Y-%m")


def drive_rel(created_at, name):
    return f"{month_of(created_at)}/{name}"


def back_rel(front_rel):
    return front_rel[:-4] + "_back.jpg" if front_rel.endswith(".jpg") else front_rel + "_back"


def drive_of(row):
    op = row.get("original_path") or ""
    return op[6:] if op.startswith("drive:") else None


# ---------- rclone (구글 드라이브) ----------
def configured():
    return bool(os.environ.get("GDRIVE_RCLONE_CONF", "").strip())


def _remote():
    for line in os.environ.get("GDRIVE_RCLONE_CONF", "").splitlines():
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            return line[1:-1]
    return "gdrive"


def _conf_path():
    path = os.path.join(_dir, "rclone.conf")
    if not os.path.exists(path):
        os.makedirs(_dir, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(os.environ["GDRIVE_RCLONE_CONF"].strip() + "\n")
    return path


def _binary():
    """rclone 프로그램 위치. 없으면 공식 사이트에서 받아 SHA256 확인 후 /tmp 에 푼다 (서버가 다시 켜지면 다시 받음)."""
    if os.environ.get("RCLONE_BIN"):
        return os.environ["RCLONE_BIN"]
    found = shutil.which("rclone")
    if found:
        return found
    exe = os.path.join(_dir, "rclone")
    if os.path.exists(exe):
        return exe
    os.makedirs(_dir, exist_ok=True)
    name = f"rclone-{RCLONE_VERSION}-linux-amd64.zip"
    base = f"https://downloads.rclone.org/{RCLONE_VERSION}/"
    sums = requests.get(base + "SHA256SUMS", timeout=60).text
    want = next((ln.split()[0] for ln in sums.splitlines() if ln.strip().endswith(name)), None)
    data = requests.get(base + name, timeout=300).content
    if not want or hashlib.sha256(data).hexdigest() != want:
        raise RuntimeError("rclone 내려받기 확인 실패")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        member = next(m for m in z.namelist() if m.endswith("/rclone"))
        with z.open(member) as src, open(exe + ".part", "wb") as dst:
            shutil.copyfileobj(src, dst)
    os.chmod(exe + ".part", os.stat(exe + ".part").st_mode | stat.S_IEXEC)
    os.replace(exe + ".part", exe)
    return exe


def rclone(*args, timeout=600):
    with _lock:
        cmd = [_binary(), "--config", _conf_path(), *args]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        tail = (r.stderr or r.stdout).strip().splitlines()[-1:] or [""]
        raise RuntimeError(f"rclone 실패: {tail[0][:160]}")
    return r.stdout


def _root():
    return f"{_remote()}:{DRIVE_DIR}"


# ---------- 올릴 때: 원본 맡기기 ----------
def keep(photo_path, data):
    """원본을 Supabase 대기 폴더에 저장 (분석 요청 안에서, 실패하면 오류)."""
    store.upload("photos", wait_path(photo_path), data)


def queue_move(sid, photo_path, data, back=False, created_at=None):
    """원본을 드라이브로 옮기는 일을 뒤에 맡긴다 (교육생은 기다리지 않음). 연결 값이 없으면 03:00 백업이 옮김."""
    if not configured():
        return
    fd, tmp = tempfile.mkstemp(suffix=".jpg")
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    _jobs.put((sid, photo_path, tmp, back, created_at))
    _start()


def hold():
    """사진 분석을 시작한다: 끝날 때까지 드라이브로 옮기는 일을 미룬다 (원본은 이미 대기 폴더에 있어 안전하다)."""
    _free.clear()


def release():
    _free.set()


def _start():
    global _worker
    with _lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_work, daemon=True, name="originals")
            _worker.start()


def _work():
    while True:
        job = _jobs.get()
        _free.wait(HOLD_MAX_S)
        try:
            move_one(*job)
        except Exception as e:  # noqa: BLE001 - 남은 원본은 03:00 백업이 옮긴다
            print("[originals] 드라이브로 옮기기 실패", str(e)[:200], flush=True)
        finally:
            try:
                os.remove(job[2])
            except OSError:
                pass
            _jobs.task_done()


def move_one(sid, photo_path, tmp, back=False, created_at=None):
    name = photo_path.rsplit("/", 1)[-1]
    rel = drive_rel(created_at, name)
    rclone("copyto", tmp, f"{_root()}/{rel}")
    if not back:
        store.update(sid, {"original_path": f"drive:{rel}"})   # 기록이 안 되면(step51 전) 대기 사진을 지우지 않는다
    store.remove_files("photos", [wait_path(photo_path)])


# ---------- 학습용 ZIP: 원본 받기 ----------
def _from_store(row):
    """대기 폴더 → (예전 기록이면) photo_path. 화면용 사진은 원본이 아니라서 넣지 않는다."""
    p = row.get("photo_path")
    if not p:
        return None
    try:
        return store.download("photos", wait_path(p))
    except Exception:  # noqa: BLE001
        pass
    try:
        data = store.download("photos", p)
    except Exception as e:  # noqa: BLE001
        print("[originals] 사진 받기 실패", row.get("id"), str(e)[:120], flush=True)
        return None
    w = row.get("img_w")
    if w:   # 분석한 사진 너비와 다르면 화면용으로 줄인 사진 → 원본 아님
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_REDUCED_COLOR_8)
        if img is not None and abs(img.shape[1] * 8 - int(w)) > 16:
            return None
    return data


def _from_drive(rels):
    """드라이브에서 여러 장을 한 번에 받아 {rel: bytes}. 실패하면 빈 것."""
    if not rels or not configured():
        return {}
    work = tempfile.mkdtemp()
    try:
        lst = os.path.join(work, "_list.txt")
        with open(lst, "w", encoding="utf-8") as f:
            f.write("\n".join(rels) + "\n")
        try:
            rclone("copy", _root(), os.path.join(work, "f"), "--files-from", lst, "--transfers", "6")
        except Exception as e:  # noqa: BLE001
            print("[originals] 드라이브 받기 실패", str(e)[:160], flush=True)
        out = {}
        for rel in rels:
            path = os.path.join(work, "f", rel)
            if os.path.exists(path):
                with open(path, "rb") as fh:
                    out[rel] = fh.read()
        return out
    finally:
        shutil.rmtree(work, ignore_errors=True)


def iter_originals(rows):
    """rows 순서대로 (row, 원본 bytes 또는 None). 드라이브 것은 BATCH 장씩 묶어 받는다."""
    for i in range(0, len(rows), BATCH):
        chunk = rows[i:i + BATCH]
        got = _from_drive([drive_of(r) for r in chunk if drive_of(r)])
        local = {r["id"]: _pool.submit(_from_store, r) for r in chunk if not drive_of(r)}
        for r in chunk:
            rel = drive_of(r)
            yield r, (got.get(rel) if rel else local[r["id"]].result())


# ---------- 지울 때 (계정 삭제·수료 1년 뒤 자동 삭제) ----------
def remove_for(rows):
    """기록들의 원본(대기 폴더·드라이브)을 지운다. rows: photo_path, original_path, back_photo."""
    store.remove_files("photos", [wait_path(r["photo_path"]) for r in rows if r.get("photo_path")]
                       + [wait_path(r["back_photo"]) for r in rows if r.get("back_photo")])
    rels = []
    for r in rows:
        rel = drive_of(r)
        if rel:
            rels.append(rel)
            if r.get("back_photo"):
                rels.append(back_rel(rel))
    if rels and configured():
        threading.Thread(target=_delete_drive, args=(rels,), daemon=True).start()


def _delete_drive(rels):
    work = tempfile.mkdtemp()
    try:
        lst = os.path.join(work, "_list.txt")
        with open(lst, "w", encoding="utf-8") as f:
            f.write("\n".join(rels) + "\n")
        rclone("delete", _root(), "--files-from", lst)
    except Exception as e:  # noqa: BLE001
        print("[originals] 드라이브 원본 지우기 실패", len(rels), str(e)[:160], flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
