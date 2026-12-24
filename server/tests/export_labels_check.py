"""학습용 사진 받기: AI가 같은 것을 두 번 찾은 라벨은 하나만, 정말 따로 있는 것은 모두 (2026-12-25).
실행: python -m tests.export_labels_check"""
import itertools
import json
import os
import tempfile
import zipfile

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
    rows = [{"id": str(i), "user_id": "u", "created_at": "2026-12-25T01:00:00+00:00", "boxes": c[1], "img_w": 3000, "img_h": 4000}
            for i, c in enumerate(CASES)]
    real = store.select, originals.iter_originals
    store.select = lambda table, q: rows if table == "submissions" else []
    originals.iter_originals = lambda rs: ((r, b"JPG") for r in rs)
    fd, path = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        admin_settings.build_zip([r["id"] for r in rows], 1, path)
        with zipfile.ZipFile(path) as z:
            coco = json.loads(z.read("labeled/_annotations.coco.json"))
    finally:
        store.select, originals.iter_originals = real
        os.remove(path)
    assert len(coco["images"]) == len(CASES)
    names = {c["id"]: c["name"] for c in coco["categories"]}
    for n, (name, labels, want) in enumerate(CASES, start=1):
        got = [(names[a["category_id"]], a["bbox"]) for a in coco["annotations"] if a["image_id"] == n]
        assert got == [(labels[i]["class"], [labels[i][k] for k in "xywh"]) for i in want], name
    assert [a["id"] for a in coco["annotations"]] == list(range(1, len(coco["annotations"]) + 1))
    print(f"학습용 라벨 겹침 시험 통과 ({len(CASES)}가지)")


if __name__ == "__main__":
    main()
