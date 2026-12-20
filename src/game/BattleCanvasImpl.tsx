import { Canvas, Circle, DashPathEffect, Fill, Group, Image, Line, LinearGradient, Oval, Path, Rect, vec, type SkImage } from "@shopify/react-native-skia";
import { Component, type ReactNode, useEffect, useMemo, useRef } from "react";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";

import { CREW_KINDS, type GameBattle } from "@/lib/api";
import { artH, artName } from "@/screens/GameMap";

import { battleGeom } from "./battleGeom";
import META from "./yardArt.json";
import { useSlowClock, useYardImages } from "./YardCanvasImpl";
import { CrewActor, FX_MAX } from "./CrewActor";
import { YardFx } from "./YardFx";
import { getLite } from "./landLite";

/**
 * 전투 지도의 새 그림 (Skia). 내 조선소와 같은 비스듬한 지도에 건물·배·대원 그림을 놓고,
 * 서버가 0.5초마다 계산한 장면 사이를 부드럽게 이어 움직인다. 포탄은 날아가는 빛, 부서지면 폭발 + 잔해.
 */
type Pt = [number, number];
type SpriteMeta = { w: number; h: number; pw: number; ph: number; ax: number; ay: number; z?: number };
const SPRITES = META.sprites as Record<string, SpriteMeta>;
const CELL = META.cellPx;

export type BattleCanvasProps = {
  width: number;
  height: number;
  /** 칸 너비(px) */
  W: number;
  battle: GameBattle;
  /** 지금 장면 번호 */
  i: number;
  /** 이긴 뒤 환호 중 (0 = 아님) */
  cheer: number;
  /** 장면 하나가 지나가는 시간(ms) */
  tickMs: number;
  onReady?: () => void;
  /** 지도 그림 안에서 오류가 나면 부름 (박사 2026-12-20 하얀 화면) */
  onError?: (msg: string) => void;
};

/** 지도 그림 안 오류 잡기: 그림 전용 장치 안에서 난 오류는 바깥 오류 잡기에 안 닿아서 여기서 따로 잡아 알림 */
class CanvasCatch extends Component<{ onError?: (msg: string) => void; children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    const where = (info.componentStack ?? "").split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 4).join(" < ");
    const msg = `${e instanceof Error ? `${e.name}: ${e.message}` : String(e)} @ ${where}`;
    this.props.onError?.(msg);
  }
  render() { return this.state.bad ? null : this.props.children; }
}

/** 건물 그림 이름 (해적 기지는 따로) */
function baseArt(o: { type: string; level: number; w: number; h: number }, pvp: boolean) {
  if (!pvp && o.type === "hq") return "pirate_hq";
  if (o.type === "hut") return "pirate_hut";
  return artName({ ...o, level: Math.max(1, o.level) });
}
const rubbleArt = (o: { w: number; h: number }) => {
  const a = Math.min(o.w, o.h), b = Math.max(o.w, o.h);
  const n = `rubble_${a}x${b}`;
  return SPRITES[n] ? n : a >= 3 ? "rubble_3x3" : a >= 2 ? "rubble_2x2" : "rubble_1x1";
};

/** 발자국 가운데가 (0, 0) 에 오게 놓은 그림 */
function Sprite({ images, name, W, scale = 1, opacity = 1, flip = false }: { images: Record<string, SkImage>; name: string; W: number; scale?: number; opacity?: number; flip?: boolean }) {
  const m = SPRITES[name], img = images[name];
  if (!m || !img) return null;
  const k = (W / CELL) * scale;
  const cx = m.ax + ((m.w - m.h) * CELL) / 4, cy = m.ay + ((m.w + m.h) * CELL) / 8;
  const im = <Image image={img} x={-cx * k} y={-cy * k} width={m.pw * k} height={m.ph * k} fit="fill" opacity={opacity} />;
  return flip ? <Group transform={[{ scaleX: -1 }]}>{im}</Group> : im;
}

/** 체력 막대 (가운데 위) */
function Hp({ y, w, v, color, W }: { y: number; w: number; v: number; color: string; W: number }) {
  const h = Math.max(2.5, W * 0.09);
  return (
    <Group>
      <Rect x={-w / 2 - 1} y={y - 1} width={w + 2} height={h + 2} color="#0B1A2ACC" />
      <Rect x={-w / 2} y={y} width={w * Math.max(0, Math.min(1, v))} height={h} color={color} />
    </Group>
  );
}

/** 앞 장면 자리에서 지금 장면 자리로 미끄러지듯 옮김 (+ 물 위 출렁임, 환호 깡충) */
function Mover({ from, to, t0, dur, clock, bob = 0, hop = 0, phase = 0, children }: {
  from: Pt; to: Pt; t0: number; dur: number; clock: SharedValue<number>; bob?: number; hop?: number; phase?: number; children: React.ReactNode;
}) {
  const fx = from[0], fy = from[1], tx = to[0], ty = to[1];
  const tf = useDerivedValue(() => {
    const p = Math.min(1, Math.max(0, (clock.value - t0) / dur));
    const b = bob ? Math.sin(clock.value / 600 + phase) * bob : 0;
    const h = hop ? -Math.abs(Math.sin(clock.value / 170 + phase)) * hop : 0;
    return [{ translateX: fx + (tx - fx) * p }, { translateY: fy + (ty - fy) * p + b + h }];
  }, [fx, fy, tx, ty, t0, dur, bob, hop, phase]);
  return <Group transform={tf}>{children}</Group>;
}

/** 배가 나아갈 때 뒤로 남는 물보라 자국 (V 모양 하얀 물결, 출렁임) */
function Wake({ W, clock, t0, dur, back }: { W: number; clock: SharedValue<number>; t0: number; dur: number; back: [number, number] }) {
  const [bx, by] = back, px = -by, py = bx;   // 뒤쪽 방향과 그 옆 방향
  const L = W * 2.4;
  // 다 와서 멈추면 물보라도 잦아듦
  const o = useDerivedValue(() => { const q = Math.min(1, Math.max(0, (clock.value - t0) / dur)); return (0.55 + 0.2 * Math.sin(clock.value / 140)) * (1 - q * q * q); }, [t0, dur]);
  const sway = useDerivedValue(() => [{ translateX: Math.sin(clock.value / 160) * W * 0.03 }]);
  const v = `M${(bx * W * 0.3).toFixed(1)} ${(by * W * 0.3).toFixed(1)} L${(bx * L + px * W * 0.7).toFixed(1)} ${(by * L + py * W * 0.7).toFixed(1)} `
    + `M${(bx * W * 0.3).toFixed(1)} ${(by * W * 0.3).toFixed(1)} L${(bx * L - px * W * 0.7).toFixed(1)} ${(by * L - py * W * 0.7).toFixed(1)}`;
  const mid = `M${(bx * W * 0.4).toFixed(1)} ${(by * W * 0.4).toFixed(1)} L${(bx * L * 0.8).toFixed(1)} ${(by * L * 0.8).toFixed(1)}`;
  return (
    <Group transform={sway} opacity={o}>
      <Path path={mid} color="#DFF3FF" style="stroke" strokeWidth={W * 0.35} strokeCap="round" opacity={0.35} />
      <Path path={v} color="#FFFFFF" style="stroke" strokeWidth={Math.max(1, W * 0.07)} strokeCap="round" />
      <Oval x={-bx * W * 0.5 - W * 0.35} y={-by * W * 0.5 - W * 0.12} width={W * 0.7} height={W * 0.24} color="#FFFFFF" opacity={0.6} />
    </Group>
  );
}

/** 맞은 건물: 잠깐 흔들리고 하얗게 번쩍 */
function Shake({ t0, clock, W, children }: { t0: number; clock: SharedValue<number>; W: number; children: React.ReactNode }) {
  const tf = useDerivedValue(() => {
    const q = (clock.value - t0) / 260;
    const a = q < 0 || q > 1 ? 0 : (1 - q) * W * 0.05;
    return [{ translateX: Math.sin(clock.value / 18) * a }, { translateY: Math.cos(clock.value / 23) * a * 0.4 }];
  }, [t0, W]);
  const o = useDerivedValue(() => { const q = (clock.value - t0) / 180; return q < 0 || q > 1 ? 0 : 0.45 * (1 - q); }, [t0]);
  return (
    <Group transform={tf}>
      {children}
      <Circle cx={0} cy={-W * 0.4} r={W * 0.45} color="#FFFFFF" opacity={o} />
    </Group>
  );
}

/** 날아가는 포탄: 쏜 곳의 불빛 → 꼬리 달린 빛이 날아감 → 맞은 곳의 작은 불꽃 */
function Shot({ a, b, t0, dur, clock, color, r, arc }: { a: Pt; b: Pt; t0: number; dur: number; clock: SharedValue<number>; color: string; r: number; arc: number }) {
  const ax = a[0], ay = a[1], bx = b[0], by = b[1];
  const fly = dur * 0.75;
  const at = (p: number): Pt => {
    "worklet";
    const q = Math.min(1, Math.max(0, p));
    return [ax + (bx - ax) * q, ay + (by - ay) * q - Math.sin(q * Math.PI) * arc];
  };
  const head = useDerivedValue(() => { const p = at((clock.value - t0) / fly); return vec(p[0], p[1]); }, [ax, ay, bx, by, t0, fly, arc]);
  const tail = useDerivedValue(() => { const p = at((clock.value - t0) / fly - 0.22); return vec(p[0], p[1]); }, [ax, ay, bx, by, t0, fly, arc]);
  const hx = useDerivedValue(() => head.value.x);
  const hy = useDerivedValue(() => head.value.y);
  const o = useDerivedValue(() => { const p = (clock.value - t0) / fly; return p >= 0 && p < 1 ? 1 : 0; }, [t0, fly]);
  const flashR = useDerivedValue(() => { const p = (clock.value - t0) / (dur * 0.3); return p >= 0 && p < 1 ? r * 2.6 * (1 - p) : 0; }, [t0, dur, r]);
  const hitR = useDerivedValue(() => { const p = (clock.value - t0 - fly) / (dur * 0.35); return p >= 0 && p < 1 ? r * (1.2 + 2.4 * p) : 0; }, [t0, dur, fly, r]);
  const hitO = useDerivedValue(() => { const p = (clock.value - t0 - fly) / (dur * 0.35); return p >= 0 && p < 1 ? 0.9 * (1 - p) : 0; }, [t0, dur, fly]);
  return (
    <Group>
      <Circle cx={ax} cy={ay} r={flashR} color="#FFF3C4" opacity={0.9} />
      <Group opacity={o}>
        <Line p1={tail} p2={head} color={color} strokeWidth={r * 1.1} strokeCap="round" style="stroke" opacity={0.55} />
        <Circle cx={hx} cy={hy} r={r} color="#FFFFFF" />
        <Circle cx={hx} cy={hy} r={r * 1.8} color={color} opacity={0.45} />
      </Group>
      <Circle cx={bx} cy={by} r={hitR} color="#FFB347" opacity={hitO} />
    </Group>
  );
}

/** 땅·바다 바탕 */
function Ground({ mw, mh, land, W, pvp, clock, P, width, height }: { mw: number; mh: number; land: number; W: number; pvp: boolean; clock: SharedValue<number>; P: (x: number, y: number) => Pt; width: number; height: number }) {
  const st = useMemo(() => {
    const poly = (a: Pt[]) => "M" + a.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" L") + " Z";
    const M = (mw + mh) * 2;
    const outer = poly([P(-M, -M), P(land, -M), P(land, mh + M), P(-M, mh + M)]);
    const ground = poly([P(0, 0), P(land, 0), P(land, mh), P(0, mh)]);
    const fence = poly([P(land, 0), P(0, 0), P(0, mh), P(land, mh)]).replace(" Z", "");
    const quay = poly([P(land - 0.3, 0), P(land + 0.12, 0), P(land + 0.12, mh), P(land - 0.3, mh)]);
    const q0 = P(land + 0.12, 0), q1 = P(land + 0.12, mh);
    const quaySide = poly([q0, q1, [q1[0], q1[1] + W * 0.14], [q0[0], q0[1] + W * 0.14]]);
    const shore = poly([P(land - 0.2, -M), P(land + 0.5, -M), P(land + 0.5, mh + M), P(land - 0.2, mh + M)]);
    const foam = `M${P(land + (pvp ? 0.3 : 0.6), -2).join(" ")} L${P(land + (pvp ? 0.3 : 0.6), mh + 2).join(" ")}`;
    let lines = "";
    const step = land > 12 ? 4 : 2;
    for (let k = step; k < Math.max(land, mh); k += step) {
      if (k < land) lines += `M${P(k, 0).join(" ")} L${P(k, mh).join(" ")} `;
      if (k < mh) lines += `M${P(0, k).join(" ")} L${P(land, k).join(" ")} `;
    }
    const waves = ["", ""];
    let r = 11;
    const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    const n = Math.min(160, Math.round((mw - land + 6) * (mh + 8) * 0.5));
    for (let k = 0; k < n; k++) {
      const c = P(land + 0.9 + rnd() * (mw - land + 6), -4 + rnd() * (mh + 8));
      const len = W * (0.25 + rnd() * 0.45);
      waves[k % 2] += `M${(c[0] - len).toFixed(1)} ${c[1].toFixed(1)} Q${c[0].toFixed(1)} ${(c[1] - W * 0.06).toFixed(1)} ${(c[0] + len).toFixed(1)} ${c[1].toFixed(1)} `;
    }
    return { outer, ground, fence, quay, quaySide, shore, foam, lines, waves };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mw, mh, land, W, pvp, width, height]);
  const o1 = useDerivedValue(() => 0.5 + 0.25 * Math.sin(clock.value / 570));
  const o2 = useDerivedValue(() => 0.5 + 0.25 * Math.sin(clock.value / 750 + 2.1));
  const t1 = useDerivedValue(() => [{ translateX: Math.sin(clock.value / 570) * W * 0.25 }, { translateY: Math.sin(clock.value / 570) * W * 0.12 }]);
  const t2 = useDerivedValue(() => [{ translateX: -Math.sin(clock.value / 750 + 2.1) * W * 0.2 }, { translateY: -Math.sin(clock.value / 750 + 2.1) * W * 0.1 }]);
  const foamO = useDerivedValue(() => 0.55 + 0.2 * Math.sin(clock.value / 750 + 2.1));
  const g0 = P(land, 0), g1 = P(mw + 4, mh);
  return (
    <Group>
      <Fill color="#2487CC" />
      <Rect x={0} y={0} width={width} height={height}>
        <LinearGradient start={vec(g0[0], g0[1])} end={vec(g1[0], g1[1])} colors={["#3BA3E0", "#2487CC", "#1B6FB4"]} />
      </Rect>
      <Group opacity={o1} transform={t1}><Path path={st.waves[0]} color="#BFE6FF" style="stroke" strokeWidth={Math.max(1, W * 0.045)} strokeCap="round" /></Group>
      <Group opacity={o2} transform={t2}><Path path={st.waves[1]} color="#FFFFFF" style="stroke" strokeWidth={Math.max(1, W * 0.035)} strokeCap="round" /></Group>
      {pvp ? (
        <>
          <Path path={st.outer} color="#7DB85A" />
          <Path path={st.ground} color="#CFCABD" />
          <Path path={st.lines} color="#0000001A" style="stroke" strokeWidth={Math.max(0.6, W * 0.02)} />
          <Path path={st.fence} color="#F4B81F" style="stroke" strokeWidth={Math.max(1.2, W * 0.06)}>
            <DashPathEffect intervals={[W * 0.3, W * 0.2]} />
          </Path>
          <Path path={st.quaySide} color="#6F7780" />
          <Path path={st.quay} color="#A9B0B6" />
        </>
      ) : (
        <>
          {/* 해적 섬: 모래밭 + 물가의 젖은 모래 */}
          <Path path={st.shore} color="#CDB67C" />
          <Path path={st.outer} color="#DCC68C" />
          <Path path={st.ground} color="#E6D29A" />
          <Path path={st.lines} color="#0000000F" style="stroke" strokeWidth={Math.max(0.6, W * 0.02)} />
        </>
      )}
      <Path path={st.foam} color="#FFFFFF" style="stroke" strokeWidth={W * 0.12} opacity={foamO} strokeCap="round" />
    </Group>
  );
}

/** 땅 둘레(지도 밖 1~7칸)에 흩어 심을 나무 자리. 같은 지도면 늘 같은 자리 */
function edgeTrees(land: number, mh: number) {
  let r = 7;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const out: { x: number; y: number; n: string; s: number }[] = [];
  for (let k = 0; k < 400 && out.length < 70; k++) {
    const x = -8 + rnd() * (land + 7.5), y = -8 + rnd() * (mh + 16);
    const inside = x > -1.2 && y > -1.2 && y < mh + 1.2;
    if (inside || x > land - 0.8) continue;
    if (out.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) < 1.6)) continue;
    out.push({ x, y, n: rnd() < 0.5 ? "tree1" : "tree2", s: 0.8 + rnd() * 0.5 });
  }
  return out;
}

const SHIP_SCALE: Record<string, number> = { patrol: 0.95, frigate: 1.05, destroyer: 1.15, submarine: 1.05, landing: 1.15 };

export default function BattleCanvasImpl({ width, height, W, battle, i, cheer, tickMs, onReady, onError }: BattleCanvasProps) {
  const { images, ready } = useYardImages();
  const clock = useSlowClock();
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => { if (ready) onReadyRef.current?.(); }, [ready]);

  const { w: MW, h: MH, land } = battle.map;
  const pvp = battle.kind === "raid";
  const landMode = !!battle.land;
  const lite = getLite();   // 관리자용 가볍게 보기 (원인 찾기용)
  // 공격 효과 깜빡임: 지도 전체에 계산 하나 (박사 2026-12-20 land14)
  const blink = useDerivedValue(() => 0.45 + 0.55 * Math.abs(Math.sin(clock.value / 90)));
  const P = useMemo(() => battleGeom(MW, MH, width / height).P(W), [MW, MH, W, width, height]);
  const n = battle.frames.length;
  const cur = Math.min(i, n - 1);
  // 장면이 바뀐 때의 시계 값 (그때부터 다음 자리로 옮겨 감). 건너뛰었으면 바로 그 자리에
  const tick = useRef({ i: cur, t0: -1e9, prev: cur });
  if (tick.current.i !== cur) tick.current = { i: cur, t0: clock.value, prev: cur - tick.current.i === 1 ? cur - 1 : cur };
  const { t0, prev } = tick.current;
  const fr = battle.frames[cur], pf = battle.frames[prev];
  const C = (o: { x: number; y: number; w: number; h: number }): Pt => P(o.x + o.w / 2, o.y + o.h / 2);

  // 폭발: 처음 본 때부터 한 번
  const fxStart = useRef(new Map<string, number>());
  // down = 건물이 부서짐, boom = 기뢰가 터짐, retreat = 배가 물러남
  const booms = battle.events.filter((e) => (e.boom !== undefined || e.down !== undefined) && e.t <= cur && cur - e.t < 4)
    .map((e) => ({ id: (e.down ?? e.boom)!, key: `${e.down !== undefined ? "d" : "m"}${e.down ?? e.boom}` }));
  const outs = battle.events.filter((e) => e.retreat !== undefined && e.t <= cur && cur - e.t < 3);
  // 땅 전체 공격: 함포 지원이 떨어진 곳
  const guns = battle.events.map((e, k) => ({ e, k })).filter(({ e }) => e.gun && e.t <= cur && cur - e.t < 4);
  for (const { k } of guns) if (!fxStart.current.has(`g${k}`)) fxStart.current.set(`g${k}`, clock.value);
  for (const e of booms) if (!fxStart.current.has(e.key)) fxStart.current.set(e.key, clock.value);
  for (const e of outs) if (!fxStart.current.has(`o${e.retreat}`)) fxStart.current.set(`o${e.retreat}`, clock.value);
  if (cur === 0) fxStart.current.clear();

  if (!ready) return <Canvas style={{ width, height }} pointerEvents="none"><Fill color="#2487CC" /></Canvas>;

  // 깊이 순서대로 그릴 것들 (뒤 → 앞)
  const items: { z: number; el: React.ReactNode }[] = [];
  for (const o of battle.base) {
    const hp = fr.b[o.id], alive = hp > 0;
    const c = C(o);
    if (!alive && o.type === "mine") continue;
    if (o.hidden && alive) continue;   // 땅 전체 공격: 숨은 함정은 터지기 전엔 안 보임
    const name = alive ? baseArt(o, pvp) : o.type === "wall" ? null : rubbleArt(o);
    if (!name) continue;
    const top = artH(name) * W;
    items.push({
      z: o.x + o.w + o.y + o.h - (alive ? 0 : 0.5),
      el: (
        <Group key={`b${o.id}`} transform={[{ translateX: c[0] }, { translateY: c[1] }]}>
          {landMode && alive && o.type !== "mine" && hp < (pf.b[o.id] ?? hp) ? <Shake t0={t0} clock={clock} W={W}><Sprite images={images} name={name} W={W} /></Shake>
            : <Sprite images={images} name={name} W={W} />}
          {alive && o.type !== "wall" && o.type !== "mine" && hp < o.max ? <Hp y={-top - W * 0.55} w={Math.max(W * 0.7, o.w * W * 0.55)} v={hp / o.max} color="#E0483A" W={W} /> : null}
        </Group>
      ),
    });
  }
  (fr.s ?? []).forEach((sv, k) => {
    if (sv[4] === 1) return;   // 아직 안 보낸 배
    const sh = battle.ships[k], ps = pf.s?.[k] && pf.s[k][4] !== 1 ? pf.s[k] : sv;
    const out = !!sv[3];
    items.push({
      z: sv[0] + sv[1] + 1,
      el: (
        <Mover key={`s${k}`} from={P(ps[0], ps[1])} to={P(sv[0], sv[1])} t0={t0} dur={tickMs} clock={clock} bob={W * 0.035} phase={k * 1.7}>
          {landMode && !lite.noWake && (ps[0] !== sv[0] || ps[1] !== sv[1]) ? <Wake W={W} clock={clock} t0={t0} dur={tickMs} back={[Math.sign(ps[0] - sv[0]) * 0.894, Math.sign(ps[0] - sv[0]) * 0.447]} /> : null}
          <Oval x={-W * 0.7} y={-W * 0.12} width={W * 1.4} height={W * 0.5} color="#FFFFFF" opacity={out ? 0.08 : 0.22} />
          <Sprite images={images} name={`atk_${sh.kind}`} W={W} scale={SHIP_SCALE[sh.kind] ?? 1} opacity={out ? 0.4 : sh.kind === "submarine" ? 0.75 : 1} flip={out} />
          {!out ? <Hp y={-W * 0.85} w={W * 0.9} v={sv[2] / sh.max_hp} color="#5FD07A" W={W} /> : null}
        </Mover>
      ),
    });
  });
  // 땅 전체 공격: 이 장면에서 누가 어디를 때리는지 (대원 공격 동작에 씀)
  const hitC = new Map<number, Pt>(), hitD = new Map<number, Pt>();
  if (landMode) for (const [who, a, b] of fr.f) {
    if (who === "c" && battle.base[b]) hitC.set(a, C(battle.base[b]));
    else if (who === "cg" && fr.d?.[b]) hitC.set(a, P(fr.d[b][0], fr.d[b][1]));
    else if (who === "gc" && fr.c?.[b]) hitD.set(a, P(fr.c[b][0], fr.c[b][1]));
  }
  // 효과(불꽃·먼지·바퀴살)는 한 화면에 FX_MAX 명까지만: 때리는 대원 먼저, 그다음 움직이는 대원 (휴대폰이 버거워지지 않게)
  const fxSet = new Set<string>();
  if (landMode) {
    let left = lite.noFx ? 0 : FX_MAX;
    const pick = (key: string) => { if (left > 0 && !fxSet.has(key)) { fxSet.add(key); left--; } };
    for (const k of hitC.keys()) if ((fr.c?.[k]?.[2] ?? 0) > 0) pick(`c${k}`);
    for (const k of hitD.keys()) if ((fr.d?.[k]?.[2] ?? 0) > 0) pick(`d${k}`);
    (fr.c ?? []).forEach((o, k) => { const b = pf.c?.[k]; if (o[2] > 0 && b && (b[0] !== o[0] || b[1] !== o[1])) pick(`c${k}`); });
    (fr.c ?? []).forEach((o, k) => { if (o[2] > 0 && CREW_KINDS[o[3]] === "safety") pick(`c${k}`); });
  }
  const fxOn = (guard: boolean, k: number, down: boolean) => !down && fxSet.has(`${guard ? "d" : "c"}${k}`);
  const crew = (list: [number, number, number, number][] | undefined, before: [number, number, number, number][] | undefined, guard: boolean) =>
    (list ?? []).forEach(([x, y, hp, ki], k) => {
      const down = hp <= 0;
      // 같은 길로 가서 겹치지 않게 조금씩 비켜 그림
      const dx = ((k % 3) - 1) * 0.26, dy = ((Math.floor(k / 3) % 3) - 1) * 0.26;
      const b = before?.[k] ?? [x, y, hp, ki];
      const kind = CREW_KINDS[ki];
      const big = kind === "forklift" || kind === "transporter" || kind === "crane";
      if (landMode && !lite.simpleCrew) {
        const mates = guard ? list : fr.c;
        const heal = kind === "safety" && !down && !!mates?.some((o, j) => j !== k && o[2] > 0 && Math.abs(o[0] - x) + Math.abs(o[1] - y) < 2.2);
        items.push({
          z: x + dx + y + dy + 0.6,
          el: <CrewActor key={`${guard ? "d" : "c"}${k}`} images={images} kind={kind} W={W} scale={big ? 1.05 : 1.25}
            from={P(b[0] + dx, b[1] + dy)} to={P(x + dx, y + dy)} t0={t0} dur={tickMs} clock={clock}
            hit={(guard ? hitD : hitC).get(k) ?? null} heal={heal} down={down} guard={guard} fx={fxOn(guard, k, down)}
            hop={!guard && cheer > 0 && !down ? W * 0.28 : 0} phase={k * 0.9 + (guard ? 5 : 0)} blink={blink} />,
        });
        return;
      }
      items.push({
        z: x + dx + y + dy + 0.6,
        el: (
          <Mover key={`${guard ? "d" : "c"}${k}`} from={P(b[0] + dx, b[1] + dy)} to={P(x + dx, y + dy)} t0={t0} dur={tickMs} clock={clock}
            hop={!guard && cheer > 0 && !down ? W * 0.28 : 0} phase={k * 0.9}>
            {guard ? <Oval x={-W * 0.3} y={-W * 0.13} width={W * 0.6} height={W * 0.3} color="#FF5252" style="stroke" strokeWidth={Math.max(1.5, W * 0.05)} opacity={down ? 0.35 : 1} />
              : <Oval x={-W * 0.26} y={-W * 0.11} width={W * 0.52} height={W * 0.26} color="#00000030" />}
            <Sprite images={images} name={`crew_${kind}`} W={W} scale={big ? 1.05 : 1.25} opacity={down ? 0.3 : 1} />
          </Mover>
        ),
      });
    });
  // 땅 전체 공격: 상대 땅 둘레의 빈 곳에 나무를 심어 화면 끝까지 꽉 찬 섬처럼 (그림만, 싸움과 상관없음)
  if (battle.land && !lite.noTrees) for (const t of edgeTrees(land, MH)) items.push({
    z: t.x + t.y,
    el: <Group key={`t${t.x},${t.y}`} transform={[{ translateX: P(t.x, t.y)[0] }, { translateY: P(t.x, t.y)[1] }]}><Sprite images={images} name={t.n} W={W} scale={t.s} /></Group>,
  });
  crew(fr.c, pf.c, false);
  crew(fr.d, pf.d, true);
  items.sort((a, b) => a.z - b.z);

  // 쏜 것 (환호 중에는 안 그림)
  const shots = (cheer ? [] : fr.f).map(([who, a, b], k) => {
    let from: Pt | null = null, to: Pt | null = null, color = "#FFD166", r = W * 0.09, arc = W * 0.5;
    const lift = (p: Pt, h: number): Pt => [p[0], p[1] - h * W];
    if (landMode && (who === "c" || who === "cg" || who === "gc")) return null;   // 땅 전체 공격: 대원 공격은 대원 동작으로 보여 줌
    if (who === "c") {
      const m = fr.c?.[a];
      if (m) { from = lift(P(m[0], m[1]), 0.3); to = lift(C(battle.base[b]), 0.3); color = "#9EE6FF"; r = W * 0.05; arc = W * 0.1; }
    } else if (who === "cg" || who === "gc") {
      const m = who === "cg" ? fr.c?.[a] : fr.d?.[a], g = who === "cg" ? fr.d?.[b] : fr.c?.[b];
      if (m && g) { from = lift(P(m[0], m[1]), 0.3); to = lift(P(g[0], g[1]), 0.3); color = who === "cg" ? "#9EE6FF" : "#FF6B6B"; r = W * 0.05; arc = W * 0.1; }
    } else if (who === "dc") {
      const m = fr.c?.[b];
      if (m) { from = lift(C(battle.base[a]), 0.5); to = lift(P(m[0], m[1]), 0.2); color = "#FF6B6B"; r = W * 0.07; arc = W * 0.3; }
    } else if (who === "s") {
      const s = fr.s?.[a];
      if (s) { from = lift(P(s[0], s[1]), 0.35); to = lift(C(battle.base[b]), 0.3); }
    } else {
      const s = fr.s?.[b];
      if (s) { from = lift(C(battle.base[a]), 0.5); to = lift(P(s[0], s[1]), 0.3); color = "#FF6B6B"; }
    }
    return from && to ? <Shot key={`f${k}`} a={from} b={to} t0={t0} dur={tickMs} clock={clock} color={color} r={Math.max(1.5, r)} arc={arc} /> : null;
  });

  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      <CanvasCatch onError={onError}>
      <Ground mw={MW} mh={MH} land={land} W={W} pvp={pvp} clock={clock} P={P} width={width} height={height} />
      {items.map((it) => it.el)}
      {shots}
      {booms.map((e) => {
        const o = battle.base[e.id];
        return o ? <YardFx key={e.key} item={{ id: e.id, kind: "boom", x: o.x + o.w / 2, y: o.y + o.h / 2, h: 0.8, size: Math.max(1.2, (o.w + o.h) / 2) }} P={P} W={W}
          start={fxStart.current.get(e.key) ?? 0} clock={clock} /> : null;
      })}
      {guns.map(({ e, k }) => (
        <YardFx key={`g${k}`} item={{ id: 9000 + k, kind: "boom", x: e.gun![0], y: e.gun![1], h: 0.2, size: 2.2 }} P={P} W={W} start={fxStart.current.get(`g${k}`) ?? 0} clock={clock} />
      ))}
      {outs.map((e) => {
        const s = fr.s?.[e.retreat!];
        return s ? <YardFx key={`o${e.retreat}`} item={{ id: e.retreat!, kind: "splash", x: s[0], y: s[1], size: 1.6 }} P={P} W={W} start={fxStart.current.get(`o${e.retreat}`) ?? 0} clock={clock} /> : null;
      })}
      </CanvasCatch>
    </Canvas>
  );
}
