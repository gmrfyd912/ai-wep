import { Circle, Group, Image, Line, Oval, Path, Rect, vec, type SkImage } from "@shopify/react-native-skia";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";

import type { CrewKind } from "@/lib/api";

import META from "./yardArt.json";

/**
 * 전투 지도 위 대원 한 명 (박사 2026-12-20 "내린 병력·장비의 움직임과 공격 모션이 없어").
 * - 사람: 걸을 때 몸이 통통 튀고 좌우로 살짝 흔들리며, 가는 쪽(때리는 쪽)을 바라봄.
 * - 장비(지게차·운반차·크레인): 차체가 덜덜 떨고 바퀴가 구르며 뒤로 흙먼지가 일고, 가는 쪽으로 차체가 돎.
 * - 공격: 용접사 = 파란 용접 불꽃·불티, 취부사·배관사 = 렌치 휘두르기·쇳소리 별, 지게차 = 물러났다 들이받기,
 *   운반차 = 밀어붙이기, 크레인 = 갈고리 내려찍기, 안전관리자 = 초록 회복 고리.
 * - 쓰러지면 옆으로 넘어져 흐려짐.
 * 모든 움직임은 시계 값으로만 (리액트가 다시 그리지 않음). 그림은 '웰디의 조선소' 대원 그림 그대로.
 */
type Pt = [number, number];
type SpriteMeta = { w: number; h: number; pw: number; ph: number; ax: number; ay: number };
const SPRITES = META.sprites as Record<string, SpriteMeta>;
const CELL = META.cellPx;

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
};

export function CrewActor(p: CrewActorProps) {
  const { images, kind, W, scale, from, to, t0, dur, clock, hit, heal, down, guard, hop, phase } = p;
  const m = SPRITES[`crew_${kind}`], img = images[`crew_${kind}`];
  const veh = !!VEHICLE[kind];
  const fx = from[0], fy = from[1], tx = to[0], ty = to[1];
  const moving = !down && Math.hypot(tx - fx, ty - fy) > W * 0.02;
  // 바라보는 쪽: 때리는 곳 > 가는 쪽 > 그대로
  const dx = hit ? hit[0] - tx : tx - fx;
  const faceRight = Math.abs(dx) > 0.01 ? dx > 0 : veh;
  const flip = veh ? !faceRight : faceRight;
  // 때리는 쪽 단위 방향 (화면)
  const hd = hit ? Math.hypot(hit[0] - tx, hit[1] - ty) || 1 : 1;
  const ux = hit ? (hit[0] - tx) / hd : 0, uy = hit ? (hit[1] - ty) / hd : 0;
  const atk = !!hit && !down;

  const pos = useDerivedValue(() => {
    const q = Math.min(1, Math.max(0, (clock.value - t0) / dur));
    let x = fx + (tx - fx) * q, y = fy + (ty - fy) * q;
    const c = clock.value + phase * 97;
    if (moving && !veh) y -= Math.abs(Math.sin(c / 105)) * W * 0.09;           // 걸음마다 통통
    if (veh && moving) y += Math.sin(c / 23) * W * 0.012;                        // 차체 덜덜
    if (hop) y -= Math.abs(Math.sin(clock.value / 170 + phase)) * hop;
    if (atk) {
      const a = ((clock.value + phase * 131) % ATTACK_MS) / ATTACK_MS;
      let d = 0;
      if (kind === "forklift") d = a < 0.45 ? -0.16 * (a / 0.45) : a < 0.58 ? -0.16 + 0.5 * ((a - 0.45) / 0.13) : 0.34 * (1 - (a - 0.58) / 0.42);
      else if (kind === "transporter") d = 0.12 * Math.sin(a * Math.PI * 2) + 0.04;
      else if (kind === "welder") d = 0.05 + Math.sin(c / 37) * 0.012;
      else if (kind !== "crane" && kind !== "safety") d = 0.07 * Math.sin(a * Math.PI);
      x += ux * d * W;
      y += uy * d * W;
    }
    return [{ translateX: x }, { translateY: y }];
  }, [fx, fy, tx, ty, t0, dur, moving, veh, hop, phase, atk, ux, uy, kind, W]);

  // 몸 기울기: 걸을 때 좌우, 렌치 휘두를 때 크게, 쓰러지면 옆으로 눕기
  const body = useDerivedValue(() => {
    const c = clock.value + phase * 97;
    let r = 0;
    if (down) r = flip ? -1.25 : 1.25;
    else if (moving && !veh) r = Math.sin(c / 105) * 0.1;
    else if (atk && (kind === "fitter" || kind === "piper")) {
      const a = ((clock.value + phase * 131) % ATTACK_MS) / ATTACK_MS;
      r = (a < 0.35 ? -0.35 * (a / 0.35) : -0.35 + 0.75 * Math.min(1, (a - 0.35) / 0.15) - 0.4 * Math.max(0, (a - 0.5) / 0.5)) * (faceRight ? 1 : -1);
    } else if (atk && kind === "crane") r = Math.sin(c / 90) * 0.04;
    return [{ rotate: r }];
  }, [down, flip, moving, veh, atk, kind, faceRight, phase]);

  if (!m || !img) return null;
  const k = (W / CELL) * scale;
  const cx = m.ax + ((m.w - m.h) * CELL) / 4, cy = m.ay + ((m.w + m.h) * CELL) / 8;
  const hx = hit ? hit[0] - tx : 0, hy = hit ? hit[1] - ty : 0;   // 때리는 곳 (이 대원 발 기준)
  return (
    <Group transform={pos}>
      {/* 발밑 그림자 (방어 대원은 빨간 고리) */}
      {guard ? <Oval x={-W * 0.3} y={-W * 0.13} width={W * 0.6} height={W * 0.3} color="#FF5252" style="stroke" strokeWidth={Math.max(1.5, W * 0.05)} opacity={down ? 0.35 : 1} />
        : <Oval x={-W * 0.26} y={-W * 0.11} width={W * 0.52} height={W * 0.26} color="#00000030" />}
      {veh && moving ? <Dust W={W} clock={clock} phase={phase} back={faceRight ? -1 : 1} /> : null}
      {heal && !down ? <HealRing W={W} clock={clock} phase={phase} /> : null}
      <Group transform={body} opacity={down ? 0.35 : 1}>
        <Group transform={flip ? [{ scaleX: -1 }] : []}>
          <Image image={img} x={-cx * k} y={-cy * k} width={m.pw * k} height={m.ph * k} fit="fill" />
          {veh && !down ? (WHEELS[kind] ?? []).map(([wx, wy, wr], i) => (
            <Wheel key={i} x={(wx - cx) * k} y={(wy - cy) * k} r={Math.max(1.2, wr * k)} clock={clock} spin={moving || (atk && kind !== "crane")} />
          )) : null}
        </Group>
      </Group>
      {atk && kind === "welder" ? <Weld W={W} clock={clock} phase={phase} x={ux * W * 0.32} y={uy * W * 0.32 - W * 0.28} /> : null}
      {atk && (kind === "fitter" || kind === "piper") ? <Clang W={W} clock={clock} phase={phase} x={ux * W * 0.4} y={uy * W * 0.4 - W * 0.3} /> : null}
      {atk && (kind === "forklift" || kind === "transporter") ? <Bump W={W} clock={clock} phase={phase} x={ux * W * 0.45} y={uy * W * 0.45 - W * 0.12} at={kind === "forklift" ? 0.58 : 0.25} /> : null}
      {atk && kind === "crane" ? <Hook W={W} clock={clock} phase={phase} hx={hx} hy={hy} top={-W * 1.15 * scale} flip={flip} /> : null}
    </Group>
  );
}

/** 공격 한 번 안에서 0..1 */
function cyc(clock: number, phase: number, ms = ATTACK_MS) {
  "worklet";
  return ((clock + phase * 131) % ms) / ms;
}

/** 구르는 바퀴: 어두운 바퀴 위로 밝은 바퀴살이 돎 */
function Wheel({ x, y, r, clock, spin }: { x: number; y: number; r: number; clock: SharedValue<number>; spin: boolean }) {
  const p1 = useDerivedValue(() => { const a = spin ? clock.value / 70 : 0; return vec(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8); }, [x, y, r, spin]);
  const p2 = useDerivedValue(() => { const a = spin ? clock.value / 70 : 0; return vec(x - Math.cos(a) * r * 0.8, y - Math.sin(a) * r * 0.8); }, [x, y, r, spin]);
  return (
    <Group>
      <Circle cx={x} cy={y} r={r} color="#1E2328" />
      <Line p1={p1} p2={p2} color="#C9D2DA" strokeWidth={Math.max(0.6, r * 0.35)} strokeCap="round" />
      <Circle cx={x} cy={y} r={r * 0.3} color="#8C969F" />
    </Group>
  );
}

/** 장비 뒤로 이는 흙먼지 (3개가 번갈아 피어남) */
function Dust({ W, clock, phase, back }: { W: number; clock: SharedValue<number>; phase: number; back: number }) {
  return (
    <Group>
      {[0, 1, 2].map((i) => <DustPuff key={i} i={i} W={W} clock={clock} phase={phase} back={back} />)}
    </Group>
  );
}
function DustPuff({ i, W, clock, phase, back }: { i: number; W: number; clock: SharedValue<number>; phase: number; back: number }) {
  const t = useDerivedValue(() => cyc(clock.value + i * 200, phase, 600));
  const cx = useDerivedValue(() => back * W * (0.25 + 0.3 * t.value));
  const cy = useDerivedValue(() => -W * (0.02 + 0.12 * t.value));
  const r = useDerivedValue(() => W * (0.06 + 0.12 * t.value));
  const o = useDerivedValue(() => 0.45 * (1 - t.value));
  return <Circle cx={cx} cy={cy} r={r} color="#C8B48A" opacity={o} />;
}

/** 안전관리자: 발밑에서 퍼지는 초록 고리와 + 표시 */
function HealRing({ W, clock, phase }: { W: number; clock: SharedValue<number>; phase: number }) {
  const t = useDerivedValue(() => cyc(clock.value, phase, 900));
  const x = useDerivedValue(() => -W * (0.3 + 0.7 * t.value));
  const y = useDerivedValue(() => -W * (0.15 + 0.35 * t.value));
  const w = useDerivedValue(() => W * (0.6 + 1.4 * t.value));
  const h = useDerivedValue(() => W * (0.3 + 0.7 * t.value));
  const o = useDerivedValue(() => 0.8 * (1 - t.value));
  const py = useDerivedValue(() => -W * (0.9 + 0.4 * t.value));
  const plus = useDerivedValue(() => [{ translateY: py.value }]);
  return (
    <Group>
      <Oval x={x} y={y} width={w} height={h} color="#5FD07A" style="stroke" strokeWidth={Math.max(1.2, W * 0.05)} opacity={o} />
      <Group transform={plus} opacity={o}>
        <Rect x={-W * 0.04} y={-W * 0.12} width={W * 0.08} height={W * 0.24} color="#5FD07A" />
        <Rect x={-W * 0.12} y={-W * 0.04} width={W * 0.24} height={W * 0.08} color="#5FD07A" />
      </Group>
    </Group>
  );
}

/** 용접 불꽃: 파랗게 번쩍이는 빛 + 튀는 불티 */
function Weld({ W, clock, phase, x, y }: { W: number; clock: SharedValue<number>; phase: number; x: number; y: number }) {
  const glow = useDerivedValue(() => { const v = Math.sin(clock.value / 29 + phase) * 0.5 + 0.5; return W * (0.1 + 0.12 * v); });
  const o = useDerivedValue(() => 0.55 + 0.45 * Math.abs(Math.sin(clock.value / 41 + phase * 3)));
  return (
    <Group>
      <Circle cx={x} cy={y} r={glow} color="#7FD4FF" opacity={o} />
      <Circle cx={x} cy={y} r={W * 0.06} color="#FFFFFF" />
      {[0, 1, 2, 3, 4].map((i) => <Spark key={i} i={i} W={W} clock={clock} phase={phase} x={x} y={y} />)}
    </Group>
  );
}
function Spark({ i, W, clock, phase, x, y }: { i: number; W: number; clock: SharedValue<number>; phase: number; x: number; y: number }) {
  const a = (i * 2.399 + phase) % (Math.PI * 2), sp = W * (0.25 + (i % 3) * 0.1);
  const t = useDerivedValue(() => cyc(clock.value + i * 70, phase, 360));
  const cx = useDerivedValue(() => x + Math.cos(a) * sp * t.value);
  const cy = useDerivedValue(() => y - Math.abs(Math.sin(a)) * sp * 0.6 * t.value + W * 0.5 * t.value * t.value);
  const o = useDerivedValue(() => 1 - t.value);
  return <Circle cx={cx} cy={cy} r={Math.max(0.8, W * 0.03)} color={i % 2 ? "#FFD166" : "#FFA62B"} opacity={o} />;
}

/** 렌치가 닿는 순간의 쇳소리 별 */
function Clang({ W, clock, phase, x, y }: { W: number; clock: SharedValue<number>; phase: number; x: number; y: number }) {
  const t = useDerivedValue(() => cyc(clock.value, phase));
  const s = useDerivedValue(() => { const q = (t.value - 0.45) / 0.3; return q < 0 || q > 1 ? 0 : 0.6 + q * 0.8; });
  const o = useDerivedValue(() => { const q = (t.value - 0.45) / 0.3; return q < 0 || q > 1 ? 0 : 1 - q; });
  const tr = useDerivedValue(() => [{ translateX: x }, { translateY: y }, { scale: s.value }]);
  const r = W * 0.22, r2 = W * 0.08;
  const star = Array.from({ length: 8 }, (_, k) => { const a = (k * Math.PI) / 4, rr = k % 2 ? r2 : r; return `${k ? "L" : "M"}${(Math.cos(a) * rr).toFixed(2)} ${(Math.sin(a) * rr).toFixed(2)}`; }).join(" ") + " Z";
  return (
    <Group transform={tr} opacity={o}>
      <Path path={star} color="#FFF3C4" />
      <Path path={star} color="#FFB347" style="stroke" strokeWidth={Math.max(0.8, W * 0.025)} />
    </Group>
  );
}

/** 들이받는 순간의 먼지·충격 */
function Bump({ W, clock, phase, x, y, at }: { W: number; clock: SharedValue<number>; phase: number; x: number; y: number; at: number }) {
  const q = useDerivedValue(() => { const v = (cyc(clock.value, phase) - at) / 0.35; return v < 0 ? v + 1 / 0.35 : v; });
  const r = useDerivedValue(() => (q.value > 1 ? 0 : W * (0.1 + 0.3 * q.value)));
  const o = useDerivedValue(() => (q.value > 1 ? 0 : 0.7 * (1 - q.value)));
  return (
    <Group>
      <Circle cx={x} cy={y} r={r} color="#D9C79E" opacity={o} />
      <Circle cx={x} cy={y} r={r} color="#FFFFFF" style="stroke" strokeWidth={Math.max(1, W * 0.04)} opacity={o} />
    </Group>
  );
}

/** 크레인 갈고리: 줄이 내려가 상대를 찍고 다시 올라감 */
function Hook({ W, clock, phase, hx, hy, top, flip }: { W: number; clock: SharedValue<number>; phase: number; hx: number; hy: number; top: number; flip: boolean }) {
  const tipX = (flip ? -1 : 1) * W * 0.35;
  const end = useDerivedValue(() => {
    const a = cyc(clock.value, phase, ATTACK_MS * 1.4);
    const d = a < 0.5 ? a / 0.5 : 1 - (a - 0.5) / 0.5;   // 0 위 → 1 맞음 → 0
    const e = d * d;
    return vec(tipX + (hx * 0.85 - tipX) * e, top + (hy - W * 0.35 - top) * e);
  }, [hx, hy, top, tipX]);
  const bx = useDerivedValue(() => end.value.x - W * 0.08);
  const by = useDerivedValue(() => end.value.y);
  const hitO = useDerivedValue(() => { const a = cyc(clock.value, phase, ATTACK_MS * 1.4); return a > 0.42 && a < 0.62 ? 1 - Math.abs(a - 0.5) / 0.12 : 0; });
  const hr = useDerivedValue(() => W * (0.15 + 0.2 * hitO.value));
  return (
    <Group>
      <Line p1={vec(tipX, top)} p2={end} color="#2B2B2B" strokeWidth={Math.max(0.8, W * 0.025)} />
      <Rect x={bx} y={by} width={W * 0.16} height={W * 0.16} color="#D23A2E" />
      <Circle cx={hx * 0.85} cy={hy - W * 0.3} r={hr} color="#FFE29A" opacity={hitO} />
    </Group>
  );
}
