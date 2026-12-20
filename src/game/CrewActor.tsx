import { Circle, Group, Image, Line, Oval, Path, Rect, type SkImage } from "@shopify/react-native-skia";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";

import type { CrewKind } from "@/lib/api";

import META from "./yardArt.json";
import { getLite } from "./landLite";

/**
 * 전투 지도 위 대원 한 명 (박사 2026-12-20 "내린 병력·장비의 움직임과 공격 모션이 없어").
 * - 사람: 걸을 때 몸이 통통 튀고 좌우로 살짝 흔들리며, 가는 쪽(때리는 쪽)을 바라봄.
 * - 장비(지게차·운반차·크레인): 차체가 덜덜 떨고 바퀴가 구르며 뒤로 흙먼지가 일고, 가는 쪽으로 차체가 돎.
 * - 공격: 용접사 = 파란 용접 불꽃·불티, 취부사·배관사 = 렌치 휘두르기·쇳소리 별, 지게차 = 물러났다 들이받기,
 *   운반차 = 밀어붙이기, 크레인 = 갈고리 내려찍기, 안전관리자 = 초록 회복 고리.
 * - 쓰러지면 옆으로 넘어져 흐려짐.
 *
 * 가볍게 (박사 2026-12-20 "병력을 내리는데 하얀색 화면이 되면서 렉"): 대원 하나에 움직임 계산 2개(자리·기울기)만 두고,
 * 불꽃·먼지·바퀴살 같은 효과는 fx 가 켜진 대원(한 화면에 FX_MAX 명까지)만 그림.
 *
 * 앱 꺼짐 (박사 2026-12-20, 대원 효과를 끄면 정상): 효과를 움직이는 그림 판(usePathValue)으로 그리던 것을
 * 동그라미·타원·네모·선 같은 단순한 모양 + 숫자만 바뀌는 움직임 계산으로 바꿈 (걷기·기울기와 같은 방식).
 */
type Pt = [number, number];
type SpriteMeta = { w: number; h: number; pw: number; ph: number; ax: number; ay: number };
const SPRITES = META.sprites as Record<string, SpriteMeta>;
const CELL = META.cellPx;

/** 효과(불꽃·먼지·바퀴살)를 그리는 대원 수 상한 (예시) */
export const FX_MAX = 16;

/** 그림의 기본 방향: 사람은 왼쪽 아래, 장비는 오른쪽 아래를 봄 */
const VEHICLE: Partial<Record<CrewKind, boolean>> = { forklift: true, transporter: true, crane: true };
/** 그림 안 바퀴 자리 (원본 그림 px, 반지름) — 화면에 보이는 쪽 바퀴만 */
const WHEELS: Partial<Record<CrewKind, [number, number, number][]>> = {
  forklift: [[84, 117, 4], [90, 133, 4]],
  transporter: [[82, 103, 3], [87, 113, 3], [93, 123, 3], [100, 131, 3]],
  crane: [[79, 173, 5], [86, 183, 5], [93, 195, 5]],
};
const ATTACK_MS = 520;   // 공격 동작 한 번 (예시)

export type CrewActorProps = {
  images: Record<string, SkImage>;
  kind: CrewKind;
  W: number;
  scale: number;
  from: Pt;
  to: Pt;
  t0: number;
  dur: number;
  clock: SharedValue<number>;
  /** 이 장면에서 때리는 곳 (화면 자리) */
  hit: Pt | null;
  /** 안전관리자가 곁의 대원을 돌보는 중 */
  heal: boolean;
  down: boolean;
  guard: boolean;
  /** 이긴 뒤 환호 */
  hop: number;
  phase: number;
  /** 불꽃·먼지·바퀴살 효과를 그릴지 (한 화면에 FX_MAX 명까지) */
  fx: boolean;
};

export function CrewActor(p: CrewActorProps) {
  const { images, kind, W, scale, from, to, t0, dur, clock, hit, heal, down, guard, hop, phase, fx } = p;
  const m = SPRITES[`crew_${kind}`], img = images[`crew_${kind}`];
  const veh = !!VEHICLE[kind];
  const fx0 = from[0], fy0 = from[1], tx = to[0], ty = to[1];
  const moving = !down && Math.hypot(tx - fx0, ty - fy0) > W * 0.02;
  // 바라보는 쪽: 때리는 곳 > 가는 쪽 > 그대로
  const dx = hit ? hit[0] - tx : tx - fx0;
  const faceRight = Math.abs(dx) > 0.01 ? dx > 0 : veh;
  const flip = veh ? !faceRight : faceRight;
  const hd = hit ? Math.hypot(hit[0] - tx, hit[1] - ty) || 1 : 1;
  const ux = hit ? (hit[0] - tx) / hd : 0, uy = hit ? (hit[1] - ty) / hd : 0;
  const atk = !!hit && !down;
  const ph = phase;

  // 계산 1: 자리 (걸음 통통·차체 덜덜·들이받기·환호 깡충)
  const pos = useDerivedValue(() => {
    const q = Math.min(1, Math.max(0, (clock.value - t0) / dur));
    let x = fx0 + (tx - fx0) * q, y = fy0 + (ty - fy0) * q;
    const c = clock.value + ph * 97;
    if (moving && !veh) y -= Math.abs(Math.sin(c / 105)) * W * 0.09;
    if (veh && moving) y += Math.sin(c / 23) * W * 0.012;
    if (hop) y -= Math.abs(Math.sin(clock.value / 170 + ph)) * hop;
    if (atk) {
      const a = ((clock.value + ph * 131) % ATTACK_MS) / ATTACK_MS;
      let d = 0;
      if (kind === "forklift") d = a < 0.45 ? -0.16 * (a / 0.45) : a < 0.58 ? -0.16 + 0.5 * ((a - 0.45) / 0.13) : 0.34 * (1 - (a - 0.58) / 0.42);
      else if (kind === "transporter") d = 0.12 * Math.sin(a * Math.PI * 2) + 0.04;
      else if (kind === "welder") d = 0.05 + Math.sin(c / 37) * 0.012;
      else if (kind !== "crane" && kind !== "safety") d = 0.07 * Math.sin(a * Math.PI);
      x += ux * d * W;
      y += uy * d * W;
    }
    return [{ translateX: x }, { translateY: y }];
  }, [fx0, fy0, tx, ty, t0, dur, moving, veh, hop, ph, atk, ux, uy, kind, W]);

  // 계산 2: 몸 기울기 (걸을 때 좌우, 렌치 휘두르기, 쓰러지면 눕기)
  const body = useDerivedValue(() => {
    const c = clock.value + ph * 97;
    let r = 0;
    if (down) r = flip ? -1.25 : 1.25;
    else if (moving && !veh) r = Math.sin(c / 105) * 0.1;
    else if (atk && (kind === "fitter" || kind === "piper")) {
      const a = ((clock.value + ph * 131) % ATTACK_MS) / ATTACK_MS;
      r = (a < 0.35 ? -0.35 * (a / 0.35) : -0.35 + 0.75 * Math.min(1, (a - 0.35) / 0.15) - 0.4 * Math.max(0, (a - 0.5) / 0.5)) * (faceRight ? 1 : -1);
    } else if (atk && kind === "crane") r = Math.sin(c / 90) * 0.04;
    return [{ rotate: r }];
  }, [down, flip, moving, veh, atk, kind, faceRight, ph]);

  if (!m || !img) return null;
  const lite = getLite();   // 관리자 원인 찾기: 효과별 끄기
  const k = (W / CELL) * scale;
  const cx = m.ax + ((m.w - m.h) * CELL) / 4, cy = m.ay + ((m.w + m.h) * CELL) / 8;
  const wheels = veh && !down ? (WHEELS[kind] ?? []).map(([wx, wy, wr]) => [(wx - cx) * k, (wy - cy) * k, Math.max(1.2, wr * k)] as [number, number, number]) : [];
  return (
    <Group transform={pos}>
      {guard ? <Oval x={-W * 0.3} y={-W * 0.13} width={W * 0.6} height={W * 0.3} color="#FF5252" style="stroke" strokeWidth={Math.max(1.5, W * 0.05)} opacity={down ? 0.35 : 1} />
        : <Oval x={-W * 0.26} y={-W * 0.11} width={W * 0.52} height={W * 0.26} color="#00000030" />}
      {fx && !lite.noUnder && !down && ((veh && moving) || (heal && kind === "safety")) ? (
        <Under W={W} clock={clock} phase={ph} back={faceRight ? -1 : 1} heal={heal && kind === "safety"} />
      ) : null}
      <Group transform={body} opacity={down ? 0.35 : 1}>
        <Group transform={flip ? [{ scaleX: -1 }] : []}>
          <Image image={img} x={-cx * k} y={-cy * k} width={m.pw * k} height={m.ph * k} fit="fill" />
          {wheels.map(([x, y, r], i) => <Circle key={i} cx={x} cy={y} r={r} color="#1E2328" />)}
          {fx && !lite.noSpokes && wheels.length ? <Spokes wheels={wheels} clock={clock} spin={moving || (atk && kind !== "crane")} /> : null}
        </Group>
      </Group>
      {fx && !lite.noStrike && atk ? <Strike kind={kind} W={W} clock={clock} phase={ph} ux={ux} uy={uy} hx={hit![0] - tx} hy={hit![1] - ty} top={-W * 1.15 * scale} flip={flip} /> : null}
    </Group>
  );
}

/** 공격 한 번 안에서 0..1 */
function cyc(clock: number, phase: number, ms = ATTACK_MS) {
  "worklet";
  return ((clock + phase * 131) % ms) / ms;
}

/** 바퀴살: 바퀴마다 가로선 하나를 같은 회전값(계산 1개)으로 돌림 */
function Spokes({ wheels, clock, spin }: { wheels: [number, number, number][]; clock: SharedValue<number>; spin: boolean }) {
  const rot = useDerivedValue(() => [{ rotate: spin ? clock.value / 70 : 0 }], [spin]);
  const sw = Math.max(0.6, (wheels[0]?.[2] ?? 2) * 0.35);
  return (
    <Group>
      {wheels.map(([x, y, r], i) => (
        <Group key={i} transform={[{ translateX: x }, { translateY: y }]}>
          <Group transform={rot}>
            <Line p1={{ x: -r * 0.8, y: 0 }} p2={{ x: r * 0.8, y: 0 }} color="#C9D2DA" style="stroke" strokeWidth={sw} strokeCap="round" />
          </Group>
        </Group>
      ))}
    </Group>
  );
}

/** 흙먼지 한 덩이 (번갈아 피어남) */
function Puff({ W, clock, phase, back, i }: { W: number; clock: SharedValue<number>; phase: number; back: number; i: number }) {
  const tf = useDerivedValue(() => {
    const t = cyc(clock.value + i * 200, phase, 600);
    return [{ translateX: back * W * (0.25 + 0.3 * t) }, { translateY: -W * (0.02 + 0.12 * t) }, { scale: W * (0.06 + 0.12 * t) }];
  }, [W, phase, back, i]);
  return <Group transform={tf}><Circle cx={0} cy={0} r={1} color="#C8B48A" opacity={0.35} /></Group>;
}

/** 발밑 효과: 장비 흙먼지 3덩이 또는 안전관리자 회복 고리 */
function Under({ W, clock, phase, back, heal }: { W: number; clock: SharedValue<number>; phase: number; back: number; heal: boolean }) {
  const ring = useDerivedValue(() => {
    const t = heal ? cyc(clock.value, phase, 900) : 0;
    return [{ scaleX: 0.3 + 0.7 * t }, { scaleY: (0.15 + 0.35 * t) / 0.5 }];
  }, [heal, phase]);
  if (heal) {
    return (
      <Group transform={ring}>
        <Oval x={-W} y={-W * 0.5} width={W * 2} height={W} color="#5FD07A" style="stroke" strokeWidth={Math.max(1.2, W * 0.05)} opacity={0.8} />
      </Group>
    );
  }
  return <Group>{[0, 1, 2].map((i) => <Puff key={i} W={W} clock={clock} phase={phase} back={back} i={i} />)}</Group>;
}

/** 용접 불티 하나 */
function Spark({ W, clock, phase, x, y, i }: { W: number; clock: SharedValue<number>; phase: number; x: number; y: number; i: number }) {
  const a = (i * 2.399 + phase) % (Math.PI * 2), sp = W * (0.25 + (i % 3) * 0.1);
  const ca = Math.cos(a), sa = Math.abs(Math.sin(a));
  const tf = useDerivedValue(() => {
    const t = cyc(clock.value + i * 70, phase, 360);
    if (t > 0.85) return [{ translateX: x }, { translateY: y }, { scale: 0 }];
    return [{ translateX: x + ca * sp * t }, { translateY: y - sa * sp * 0.6 * t + W * 0.5 * t * t }, { scale: 1 }];
  }, [W, phase, x, y, i, ca, sa, sp]);
  return <Group transform={tf}><Circle cx={0} cy={0} r={Math.max(0.8, W * 0.03)} color="#FFD166" /></Group>;
}

/** 공격 효과 (대원 종류마다), 단순한 모양 + 숫자 움직임 */
function Strike({ kind, W, clock, phase, ux, uy, hx, hy, top, flip }: {
  kind: CrewKind; W: number; clock: SharedValue<number>; phase: number; ux: number; uy: number; hx: number; hy: number; top: number; flip: boolean;
}) {
  if (kind === "welder") return <WeldFx W={W} clock={clock} phase={phase} ux={ux} uy={uy} />;
  if (kind === "fitter" || kind === "piper") return <StarFx W={W} clock={clock} phase={phase} ux={ux} uy={uy} />;
  if (kind === "forklift" || kind === "transporter") return <BumpFx kind={kind} W={W} clock={clock} phase={phase} ux={ux} uy={uy} />;
  if (kind === "crane") return <HookFx W={W} clock={clock} phase={phase} hx={hx} hy={hy} top={top} flip={flip} />;
  return null;
}

function WeldFx({ W, clock, phase, ux, uy }: { W: number; clock: SharedValue<number>; phase: number; ux: number; uy: number }) {
  const x = ux * W * 0.32, y = uy * W * 0.32 - W * 0.28;
  const glow = useDerivedValue(() => W * (0.1 + 0.12 * (Math.sin(clock.value / 29 + phase) * 0.5 + 0.5)), [W, phase]);
  return (
    <Group>
      <Circle cx={x} cy={y} r={glow} color="#7FD4FF" opacity={0.75} />
      <Circle cx={x} cy={y} r={W * 0.06} color="#FFD166" />
      {[0, 1, 2, 3].map((i) => <Spark key={i} W={W} clock={clock} phase={phase} x={x} y={y} i={i} />)}
    </Group>
  );
}

/** 렌치 쇳소리 별 (별 모양은 한 번만 만들어 두고 크기·보이기만 바꿈) */
function StarFx({ W, clock, phase, ux, uy }: { W: number; clock: SharedValue<number>; phase: number; ux: number; uy: number }) {
  const x = ux * W * 0.4, y = uy * W * 0.4 - W * 0.3;
  let d = "";
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, rr = k % 2 ? 0.08 : 0.22;
    d += `${k ? "L" : "M"}${(Math.cos(a) * rr).toFixed(3)} ${(Math.sin(a) * rr).toFixed(3)} `;
  }
  d += "Z";
  const tf = useDerivedValue(() => {
    const q = (cyc(clock.value, phase) - 0.45) / 0.3;
    const s = q < 0 || q > 1 ? 0 : (0.6 + q * 0.8) * W;
    return [{ translateX: x }, { translateY: y }, { scale: s }];
  }, [W, phase, x, y]);
  return <Group transform={tf}><Path path={d} color="#FFF3C4" /></Group>;
}

/** 지게차·운반차가 들이받을 때 먼지 */
function BumpFx({ kind, W, clock, phase, ux, uy }: { kind: CrewKind; W: number; clock: SharedValue<number>; phase: number; ux: number; uy: number }) {
  const at = kind === "forklift" ? 0.58 : 0.25;
  const r = useDerivedValue(() => {
    let q = (cyc(clock.value, phase) - at) / 0.35;
    if (q < 0) q += 1 / 0.35;
    return q <= 1 ? W * (0.1 + 0.3 * q) : 0;
  }, [W, phase, at]);
  return <Circle cx={ux * W * 0.45} cy={uy * W * 0.45 - W * 0.12} r={r} color="#D9C79E" opacity={0.6} />;
}

/** 크레인 갈고리 내려찍기: 줄 + 갈고리 상자 + 맞은 빛 */
function HookFx({ W, clock, phase, hx, hy, top, flip }: { W: number; clock: SharedValue<number>; phase: number; hx: number; hy: number; top: number; flip: boolean }) {
  const tipX = (flip ? -1 : 1) * W * 0.35;
  const end = useDerivedValue(() => {
    const a = cyc(clock.value, phase, ATTACK_MS * 1.4);
    const d = a < 0.5 ? a / 0.5 : 1 - (a - 0.5) / 0.5, e = d * d;
    return { x: tipX + (hx * 0.85 - tipX) * e, y: top + (hy - W * 0.35 - top) * e };
  }, [W, phase, hx, hy, top, tipX]);
  const box = useDerivedValue(() => [{ translateX: end.value.x }, { translateY: end.value.y }]);
  const flash = useDerivedValue(() => {
    const a = cyc(clock.value, phase, ATTACK_MS * 1.4);
    return a > 0.42 && a < 0.62 ? W * 0.25 : 0;
  }, [W, phase]);
  return (
    <Group>
      <Line p1={{ x: tipX, y: top }} p2={end} color="#2B2B2B" style="stroke" strokeWidth={Math.max(0.8, W * 0.03)} opacity={0.6} />
      <Circle cx={hx * 0.85} cy={hy - W * 0.3} r={flash} color="#2B2B2B" opacity={0.35} />
      <Group transform={box}><Rect x={-W * 0.08} y={0} width={W * 0.16} height={W * 0.16} color="#D23A2E" /></Group>
    </Group>
  );
}
