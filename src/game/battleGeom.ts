/**
 * 전투 지도(비스듬히 내려다본 그림)의 자리 계산. 그림판(Skia)과 누르기(화면) 양쪽에서 같이 씀.
 * 지도 칸 (x, y): x < land 는 땅, 그 오른쪽은 바다. 내 조선소 지도와 같은 방향.
 * aspect = 보여 줄 칸의 가로÷세로: 지도 둘레를 그 비율에 맞게 넓혀, 처음 화면이 빈 곳 없이 꽉 차게 한다.
 */
const PAD_X = 0.8, PAD_TOP = 2.2, PAD_BOTTOM = 0.6;   // 둘레 여유 (칸 너비 배수): 위쪽은 높은 건물만큼 더

export function battleGeom(mw: number, mh: number, aspect: number) {
  let width = (mw + mh) / 2 + 2 * PAD_X, height = (mw + mh) / 4 + PAD_TOP + PAD_BOTTOM;
  let ox = mh / 2 + PAD_X, oy = PAD_TOP;
  if (aspect > 0 && width / height < aspect) { const w = height * aspect; ox += (w - width) / 2; width = w; }
  else if (aspect > 0) { const h = width / aspect; oy += (h - height) / 2; height = h; }
  return {
    /** 칸 너비 1 일 때 지도 크기 */
    one: { width, height },
    /** 칸 너비 W 일 때 지도 크기 */
    size: (W: number) => ({ width: width * W, height: height * W }),
    /** 지도 칸 → 그림 자리(px) */
    P: (W: number) => (x: number, y: number): [number, number] => [ox * W + ((x - y) * W) / 2, oy * W + ((x + y) * W) / 4],
    /** 그림 자리(px) → 지도 칸 */
    cell: (W: number, px: number, py: number) => {
      const u = (px - ox * W) / (W / 2), v = (py - oy * W) / (W / 4);
      return { x: (u + v) / 2, y: (v - u) / 2 };
    },
  };
}
