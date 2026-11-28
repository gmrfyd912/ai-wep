"""건물 작은 그림 만들기: assets/yard 의 건물 그림에서 빈 둘레·그림자를 잘라 96px 정사각형으로 (짓기 목록·건물 창에 씀).

쓰는 법: python tools/art/icons.py   (Pillow 필요)
결과: assets/yardicon/<이름>.png 와 src/game/yardIcons.ts
"""
import glob, os
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC, OUT = os.path.join(ROOT, "assets", "yard"), os.path.join(ROOT, "assets", "yardicon")
SKIP = ("ship_", "war_", "atk_", "crew_", "lift_", "scrap_", "tree", "cont_", "site_", "rubble_", "isle_", "dock_crane")
SIZE = 96

os.makedirs(OUT, exist_ok=True)
names = []
for p in sorted(glob.glob(os.path.join(SRC, "*.png"))):
    n = os.path.basename(p)[:-4]
    if n.startswith(SKIP):
        continue
    im = Image.open(p).convert("RGBA")
    # 옅은 그림자는 빼고 물체만 감싸는 네모
    box = im.split()[3].point(lambda a: 255 if a > 200 else 0).getbbox()
    im = im.crop(box)
    k = (SIZE - 8) / max(im.size)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    out = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    out.paste(im, ((SIZE - im.width) // 2, (SIZE - im.height) // 2), im)
    out.save(os.path.join(OUT, n + ".png"), optimize=True)
    names.append(n)
with open(os.path.join(ROOT, "src", "game", "yardIcons.ts"), "w") as f:
    f.write("/** 건물 작은 그림 목록 (assets/yardicon). tools/art/icons.py 가 만듦 */\nexport const YARD_ICONS: Record<string, number> = {\n")
    for n in names:
        f.write(f'  {n}: require("../../assets/yardicon/{n}.png"),\n')
    f.write("};\n")
print(len(names), "icons")
