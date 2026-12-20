import type { GameBattle } from "@/lib/api";

/**
 * 땅 전체 공격(박사 승인 2026-12-20)을 그리기 위한 도움 함수.
 * - landView: 서버 지도(땅만)의 오른쪽에 바다 SEA_PAD 칸을 덧붙이고, 접안한 내 배를 그 바다에 세워 둔다 (배는 싸우지 않음, 꾸밈).
 * - blocked / canDrop: 서버(game_land.py blocked_cells)와 같은 규칙. 살아 있는 건물·장벽 둘레 pad 칸 안은 못 내림.
 *   (숨은 함정은 공격하는 쪽이 모르므로 빼지 않음.) 최종 판단은 서버가 하고, 화면은 미리 알려 주기만 한다.
 */
/** 땅 오른쪽 바다 칸 수: 접안 장면에서 배가 먼바다에서 들어올 만큼 (예시) */
export const SEA_PAD = 8;

export function landView(b: GameBattle): GameBattle {
  if (!b.land) return b;
  const w = b.map.w, h = b.map.h;
  const n = b.ships.length;
  const s = b.ships.map((sh, k) => [...dockAt(k, n, w, h), sh.max_hp, 0, 0] as [number, number, number, number, number]);
  return { ...b, map: { ...b.map, w: w + SEA_PAD, land: w }, frames: b.frames.map((f) => ({ ...f, s })) };
}

/** 배가 닿는 자리 (k번째 배, 배 n척, 땅 w×h) */
export function dockAt(k: number, n: number, w: number, h: number): [number, number] {
  return [w + 1.4, Math.max(1, Math.min(h - 1, ((k + 1) * h) / (n + 1)))];
}

/** 접안 장면: 먼바다(0번 장면)에서 부두(1번 장면)로 들어오는 두 장면 */
export function dockingView(v: GameBattle): GameBattle {
  const w = v.map.land, h = v.map.h, n = v.ships.length;
  const f = v.frames[0];
  const at = (far: boolean) => v.ships.map((sh, k) => {
    const [x, y] = dockAt(k, n, w, h);
    return [far ? x + SEA_PAD - 2.2 + (k % 2) * 0.8 : x, far ? y + (k - (n - 1) / 2) * 0.6 : y, sh.max_hp, 0, 0] as [number, number, number, number, number];
  });
  return { ...v, frames: [{ ...f, c: [], d: f.d, f: [], s: at(true) }, { ...f, c: [], d: f.d, f: [], s: at(false) }], events: [] };
}

/** 못 내리는 칸 ("x,y") — hp = 지금 장면의 건물 체력 (frames[i].b) */
export function blocked(b: GameBattle, hp: number[], w = b.map.land, h = b.map.h): Set<string> {
  const pad = b.pad ?? 1;
  const out = new Set<string>();
  for (const o of b.base) {
    if (o.type === "mine" || (hp[o.id] ?? 0) <= 0) continue;
    for (let i = Math.floor(o.x) - pad; i < Math.floor(o.x + o.w) + pad; i++)
      for (let j = Math.floor(o.y) - pad; j < Math.floor(o.y + o.h) + pad; j++)
        if (i >= 0 && i < w && j >= 0 && j < h) out.add(`${i},${j}`);
  }
  return out;
}

export function canDrop(bad: Set<string>, x: number, y: number, w: number, h: number) {
  return x >= 0 && x < w && y >= 0 && y < h && !bad.has(`${Math.floor(x)},${Math.floor(y)}`);
}

/** 못 내리는 칸 묶음의 테두리 선분 (칸 좌표) */
export function outline(bad: Set<string>): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [];
  for (const key of bad) {
    const [i, j] = key.split(",").map(Number);
    if (!bad.has(`${i},${j - 1}`)) segs.push([i, j, i + 1, j]);
    if (!bad.has(`${i},${j + 1}`)) segs.push([i, j + 1, i + 1, j + 1]);
    if (!bad.has(`${i - 1},${j}`)) segs.push([i, j, i, j + 1]);
    if (!bad.has(`${i + 1},${j}`)) segs.push([i + 1, j, i + 1, j + 1]);
  }
  return segs;
}

/** 지금 장면의 부순 정도·별 (서버 계산과 같은 기준: 장벽·함정은 빼고 셈) */
export function liveScore(b: GameBattle, hp: number[]) {
  const scored = b.base.filter((o) => o.type !== "wall" && o.type !== "mine");
  const down = scored.filter((o) => (hp[o.id] ?? 0) <= 0).length;
  const pct = scored.length ? Math.round((down * 100) / scored.length) : 0;
  const hq = (hp[0] ?? 1) <= 0;
  return { pct, stars: (pct >= 50 ? 1 : 0) + (hq ? 1 : 0) + (pct >= 100 ? 1 : 0) };
}
