"""사진 원본 구글 드라이브 보관 시험 (2026-12-09 저장 공간 아끼기).
드라이브는 임시 폴더로 흉내 낸 가짜 rclone, Supabase 는 메모리 가짜. 실행: python -m tests.originals_check"""
import os
import shutil
import tempfile
import zipfile

import cv2
import numpy as np

import originals
from tests import fake_db as db


def fake_drive():
    root = tempfile.mkdtemp()
    calls = []

    def at(remote_path):
        assert remote_path.startswith("gdrive:AI-WEP-원본사진")
        return os.path.join(root, remote_path[len("gdrive:AI-WEP-원본사진"):].lstrip("/"))

    def rclone(*args, timeout=600):
        calls.append(args[0])
        a = list(args)
        if a[0] == "copyto":
            dst = at(a[2])
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copyfile(a[1], dst)
        elif a[0] in ("copy", "delete"):
            rels = open(a[a.index("--files-from") + 1], encoding="utf-8").read().split()
            for rel in rels:
                src = os.path.join(at(a[1]), rel)
                if not os.path.exists(src):
                    continue
                if a[0] == "copy":
                    dst = os.path.join(a[2], rel)
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.copyfile(src, dst)
                else:
                    os.remove(src)
        else:
            raise AssertionError(a)
        return ""

    return root, calls, rclone


def img(w, h, seed):
    rng = np.random.default_rng(seed)
    return (rng.random((h, w, 3)) * 255).astype(np.uint8)


def main():
    db.install()
    # 화면용: 긴 변 1600, 작은 사진은 그대로 크기
    big = img(3000, 4000, 1)
    shown = cv2.imdecode(np.frombuffer(originals.display_bytes(big), np.uint8), cv2.IMREAD_COLOR)
    assert shown.shape[:2] == (1600, 1200)
    small = cv2.imdecode(np.frombuffer(originals.display_bytes(img(800, 600, 2)), np.uint8), cv2.IMREAD_COLOR)
    assert small.shape[:2] == (600, 800)
    assert originals.back_rel("2026-12/x.jpg") == "2026-12/x_back.jpg"
    assert originals.month_of("2026-11-30T16:00:00+00:00") == "2026-12"   # 한국 시간 기준 달

    root, calls, fake = fake_drive()
    originals.rclone = fake

    # 연결 값이 없으면 옮기지 않는다 (대기 폴더에 남아 03:00 백업이 옮김)
    os.environ.pop("GDRIVE_RCLONE_CONF", None)
    sid = db.insert_rows("submissions", {"user_id": "u1", "device_id": "-", "status": "ok", "photo_path": "u1/s1.jpg",
                                         "created_at": "2026-12-09T01:00:00+00:00"})[0]["id"]
    db.FILES["photos/originals/u1/s1.jpg"] = b"ORIG-1"
    originals.queue_move(sid, "u1/s1.jpg", b"ORIG-1")
    assert not calls

    # 연결 값이 있으면 뒤에서 드라이브로 옮기고 기록·대기 폴더 정리
    os.environ["GDRIVE_RCLONE_CONF"] = "[gdrive]\ntype = drive\nscope = drive.file\n"
    originals.queue_move(sid, "u1/s1.jpg", b"ORIG-1")
    originals.queue_move(sid, "u1/s1_back.jpg", b"ORIG-1B", back=True)
    db.FILES["photos/originals/u1/s1_back.jpg"] = b"ORIG-1B"
    originals._jobs.join()
    month = originals.month_of(None)
    row = next(r for r in db.TABLES["submissions"] if r["id"] == sid)
    assert row["original_path"] == f"drive:{month}/s1.jpg"
    assert open(os.path.join(root, month, "s1.jpg"), "rb").read() == b"ORIG-1"
    assert open(os.path.join(root, month, "s1_back.jpg"), "rb").read() == b"ORIG-1B"
    assert "photos/originals/u1/s1.jpg" not in db.FILES and "photos/originals/u1/s1_back.jpg" not in db.FILES

    # 학습용 ZIP 원본 찾기: 드라이브 / 대기 폴더 / 예전 기록(사진 자리가 원본) / 화면용만 남은 것(빼기)
    legacy = cv2.imencode(".jpg", img(800, 600, 3))[1].tobytes()
    shrunk = originals.display_bytes(img(3000, 2000, 4))
    db.FILES["photos/u1/s2.jpg"] = b"SHOWN-2"
    db.FILES["photos/originals/u1/s2.jpg"] = b"ORIG-2"
    db.FILES["photos/u1/s3.jpg"] = legacy
    db.FILES["photos/u1/s4.jpg"] = shrunk
    rows = [{"id": sid, "photo_path": "u1/s1.jpg", "original_path": row["original_path"]},
            {"id": "s2", "photo_path": "u1/s2.jpg", "original_path": None},
            {"id": "s3", "photo_path": "u1/s3.jpg", "original_path": None, "img_w": 800},
            {"id": "s4", "photo_path": "u1/s4.jpg", "original_path": None, "img_w": 3000}]
    got = [d for _, d in originals.iter_originals(rows)]
    assert got == [b"ORIG-1", b"ORIG-2", legacy, None], [g[:8] if g else g for g in got]

    # 관리자 "학습용 사진 받기" ZIP 은 드라이브 원본으로
    import admin_settings
    row.update(user_id="u1", result={"image": {"width": 800, "height": 600}, "detections": {"boxes": []}})
    path = tempfile.mktemp(suffix=".zip")
    admin_settings.build_zip([sid], 1, path)
    with zipfile.ZipFile(path) as z:
        assert z.read("labeled/000001.jpg") == b"ORIG-1"
    os.remove(path)

    # 지울 때: 대기 폴더·드라이브 원본도
    db.FILES["photos/originals/u1/s5.jpg"] = b"W"
    originals.remove_for([{"photo_path": "u1/s5.jpg", "original_path": None},
                          {"photo_path": "u1/s1.jpg", "original_path": row["original_path"], "back_photo": "u1/s1_back.jpg"}])
    assert "photos/originals/u1/s5.jpg" not in db.FILES
    import time
    for _ in range(50):
        if not os.path.exists(os.path.join(root, month, "s1.jpg")):
            break
        time.sleep(0.05)
    assert not os.path.exists(os.path.join(root, month, "s1.jpg"))
    assert not os.path.exists(os.path.join(root, month, "s1_back.jpg"))
    shutil.rmtree(root, ignore_errors=True)
    os.environ.pop("GDRIVE_RCLONE_CONF", None)
    print("원본 드라이브 보관 시험 통과")


if __name__ == "__main__":
    main()
