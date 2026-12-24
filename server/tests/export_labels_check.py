"""학습용 사진 받기: AI가 같은 것을 두 번 찾은 라벨은 하나만, 정말 따로 있는 것은 모두, 라벨 자리는 사진 크기에 맞게 (2026-12-25).
실행: python -m tests.export_labels_check"""
import itertools
import json
import os
import tempfile
import zipfile

import cv2
import numpy as np

import admin_settings
import originals
import store


def box(cls, x0, y0, x1, y1, outline=True, conf=0.9):
    b = {"class": cls, "confidence": conf, "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}
    if outline:
        b["points"] = [x0, y0, x1, y0, x1, y1, x0, y1]
    return b


BEAD, MARK, PORE, CUT = "Weld_Bead", "Reference_Marker", "Porosity", "Undercut"
# (이름, 라벨들, 남아야 할 번호)
CASES = [
    ("없음", [], []),
    ("비드 두 번 → 넓은 쪽", [box(BEAD, 100, 100, 300, 3000), box(BEAD, 105, 120, 300, 2900, conf=.95)], [0]),
    ("비드 두 번, 상자만 있는 예전 기록", [box(BEAD, 100, 100, 300, 3000, False), box(BEAD, 90, 60, 300, 3100, False)], [1]),
    ("하나는 윤곽, 하나는 상자", [box(BEAD, 100, 100, 300, 3000), box(BEAD, 110, 100, 300, 2900, False)], [0]),
    ("마커 두 번", [box(MARK, 600, 550, 880, 830), box(MARK, 600, 552, 890, 835)], [1]),
    ("마커 두 개 (필렛)", [box(MARK, 500, 1400, 850, 1660), box(MARK, 2100, 880, 2500, 1100)], [0, 1]),
    ("나란한 비드 둘", [box(BEAD, 100, 100, 300, 3000), box(BEAD, 900, 100, 1100, 3000)], [0, 1]),
    ("맞닿은 비드 둘", [box(BEAD, 100, 100, 300, 3000), box(BEAD, 295, 100, 495, 3000)], [0, 1]),
    ("길이 방향으로 끊긴 비드 둘", [box(BEAD, 100, 100, 300, 1500), box(BEAD, 100, 1300, 300, 3000)], [0, 1]),
    ("비드 위의 결함들", [box(BEAD, 100, 100, 300, 3000), box(PORE, 150, 500, 170, 520), box(CUT, 100, 800, 120, 1200)], [0, 1, 2]),
    ("같은 자리, 이름이 다른 결함", [box(PORE, 150, 500, 190, 540), box("Crater", 150, 500, 190, 540)], [0, 1]),
    ("가까이 붙은 기공 둘", [box(PORE, 150, 500, 180, 530), box(PORE, 178, 500, 208, 530)], [0, 1]),
    ("반쯤 겹친 기공 둘", [box(PORE, 150, 500, 180, 530), box(PORE, 162, 500, 192, 530)], [0, 1]),
    ("큰 기공 무리 안의 작은 기공", [box(PORE, 100, 500, 200, 600), box(PORE, 120, 520, 140, 540)], [0, 1]),
    ("같은 기공 두 번", [box(PORE, 150, 500, 190, 540), box(PORE, 151, 501, 190, 539)], [0]),
    ("같은 언더컷 두 번 + 따로 하나", [box(CUT, 100, 800, 120, 1200), box(CUT, 101, 810, 120, 1200), box(CUT, 100, 1300, 120, 1500)], [0, 2]),
]


def main():
    for name, labels, want in CASES:
        for order in itertools.permutations(range(len(labels))):   # AI가 답한 순서와 상관없어야 한다
            given = [labels[i] for i in order]
            got = admin_settings.distinct_labels(given)
            assert got == [labels[i] for i in order if i in want], f"{name} {order}: {len(got)}개 (맞는 값 {len(want)}개)"
    assert CASES[1][1][0]["w"] == 200   # 받은 기록은 고치지 않는다

    # ZIP 안의 라벨 파일까지: 겹친 것만 빠지고 나머지 줄은 그대로
    coco, _ = zip_of([{"boxes": c[1], "img_w": 3000, "img_h": 4000} for c in CASES], [b"JPG"] * len(CASES))
    assert len(coco["images"]) == len(CASES)
    names = {c["id"]: c["name"] for c in coco["categories"]}
    for n, (name, labels, want) in enumerate(CASES, start=1):
        got = [(names[a["category_id"]], a["bbox"]) for a in coco["annotations"] if a["image_id"] == n]
        assert got == [(labels[i]["class"], [labels[i][k] for k in "xywh"]) for i in want], name
    assert [a["id"] for a in coco["annotations"]] == list(range(1, len(coco["annotations"]) + 1))
    sizes()
    print(f"학습용 라벨 겹침·크기 시험 통과 ({len(CASES)}가지 + 크기 6가지)")


def zip_of(rows, photos):
    rows = [{"id": str(i), "user_id": "u", "created_at": "2026-12-25T01:00:00+00:00", **r} for i, r in enumerate(rows)]
    real = store.select, originals.iter_originals
    store.select = lambda table, q: rows if table == "submissions" else []
    originals.iter_originals = lambda rs: zip(rs, photos)
    fd, path = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        admin_settings.build_zip([r["id"] for r in rows], 1, path)
        with zipfile.ZipFile(path) as z:
            return json.loads(z.read("labeled/_annotations.coco.json")), set(z.namelist())
    finally:
        store.select, originals.iter_originals = real
        os.remove(path)


def photo(w, h, square=None):
    """검은 사진에 흰 네모 하나 (라벨이 정말 그 자리에 놓이는지 보려고)."""
    img = np.zeros((h, w, 3), np.uint8)
    if square:
        x, y, bw, bh = square
        img[y:y + bh, x:x + bw] = 255
    return cv2.imencode(".jpg", img)[1].tobytes()


def sizes():
    """분석한 크기와 사진 파일 크기가 다를 때."""
    lab = [box(BEAD, 600, 900, 2400, 1050), box(MARK, 300, 1200, 600, 1500, False)]
    row = {"boxes": lab, "img_w": 3000, "img_h": 2250}
    photos = [photo(4000, 3000, (800, 1200, 2400, 200)),   # 필렛: 4000으로 받아 3000으로 분석
              photo(3000, 2250), b"JPG",                    # 크기가 같음 / 크기를 못 읽음 → 그대로
              photo(2250, 3000),                            # 누워 있음: 자리를 알 수 없음 → 라벨 없이
              photo(4000, 3000), photo(4000, 3000)]
    rows = [row, row, row, row, {**row, "boxes": []}, {**row, "boxes": None}]
    coco, names = zip_of(rows, photos)
    by = {i["file_name"]: (i, [a for a in coco["annotations"] if a["image_id"] == i["id"]]) for i in coco["images"]}
    im, an = by["000001.jpg"]
    assert (im["width"], im["height"]) == (4000, 3000)
    assert [a["bbox"] for a in an] == [[800, 1200, 2400, 200], [400, 1600, 400, 400]]
    assert an[0]["segmentation"] == [[800, 1200, 3200, 1200, 3200, 1400, 800, 1400]] and an[1]["segmentation"] == []
    assert an[0]["area"] == 480000
    img = cv2.imdecode(np.frombuffer(photos[0], np.uint8), 0)   # 흰 네모와 라벨이 겹치는가
    mask = np.zeros(img.shape, np.uint8)
    cv2.fillPoly(mask, [np.array(an[0]["segmentation"][0], np.int32).reshape(-1, 2)], 1)
    assert (mask & (img > 127)).sum() / (mask | (img > 127)).sum() > 0.98
    for name in ("000002.jpg", "000003.jpg"):
        im, an = by[name]
        assert (im["width"], im["height"]) == (3000, 2250)
        assert [a["bbox"] for a in an] == [[b[k] for k in "xywh"] for b in lab] and an[0]["segmentation"] == [lab[0]["points"]]
    assert "unlabeled/000004.jpg" in names and "000004.jpg" not in by
    assert by["000005.jpg"][1] == [] and by["000005.jpg"][0]["width"] == 4000
    assert "unlabeled/000006.jpg" in names


if __name__ == "__main__":
    main()
