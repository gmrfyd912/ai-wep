import { Canvas, Circle, DashPathEffect, Group, Image, LinearGradient, Oval, Path, Rect, vec } from "@shopify/react-native-skia";
import { memo, useEffect, useMemo, useRef } from "react";
import { useDerivedValue } from "react-native-reanimated";

import type { GameSea, SeaTier } from "@/lib/api";

import META from "./yardArt.json";
import { useSlowClock, useYardImages } from "./YardCanvasImpl";

/**
 * 바다 지도의 새 그림 (Skia): 출렁이는 바다 위에 교육생 조선소 섬·해적 섬 그림을 놓는다.
 * 섬 둘레 고리 색 = 내 조선소와 비교한 힘 (범례와 같음). 이름·누르기는 위에 덮은 층이 맡는다.
 */
type SpriteMeta = { w: number; h: number; pw: number; ph: number; ax: number; ay: number };
const SPRITES = META.sprites as Record<string, SpriteMeta>;
const CELL = META.cellPx;
const TIER: Record<SeaTier, string> = { easy: "#2E9D5B", even: "#E0B23A", hard: "#D0453A" };
const SHIELD = "#B8C2CC", SAME = "#57C4E5";

export type SeaCanvasProps = {
  width: number;
  height: number;
  /** 지도 단위 1 이 몇 px 인가 */
  k: number;
  sea: GameSea;
  /** 섬 크기 (지도 단위) */
  r: number;
  onReady?: () => void;
};

function SeaCanvasImpl({ width, height, k, sea, r: R, onReady }: SeaCanvasProps) {
  const { images, ready } = useYardImages();
  const clock = useSlowClock();
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => { if (ready) onReadyRef.current?.(); }, [ready]);

  const r = R * k;
  const waves = useMemo(() => {
    const out = ["", ""];
    let s = 5;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) {
      const x = rnd() * width, y = rnd() * height, len = r * (0.5 + rnd() * 0.9);
      out[i % 2] += `M${(x - len).toFixed(1)} ${y.toFixed(1)} Q${x.toFixed(1)} ${(y - r * 0.12).toFixed(1)} ${(x + len).toFixed(1)} ${y.toFixed(1)} `;
    }
    return out;
  }, [width, height, r]);
  const o1 = useDerivedValue(() => 0.3 + 0.2 * Math.sin(clock.value / 600));
  const o2 = useDerivedValue(() => 0.3 + 0.2 * Math.sin(clock.value / 800 + 2));
  const t1 = useDerivedValue(() => [{ translateX: Math.sin(clock.value / 600) * r * 0.5 }]);
  const t2 = useDerivedValue(() => [{ translateX: -Math.sin(clock.value / 800 + 2) * r * 0.4 }]);
  const pulse = useDerivedValue(() => [{ scale: 1 + 0.12 * Math.sin(clock.value / 300) }]);
  const arrow = useDerivedValue(() => [{ translateY: Math.sin(clock.value / 260) * r * 0.18 }]);

  const W = r * 1.3;   // 섬 그림의 칸 너비
  const sprite = (name: string, x: number, y: number, opacity = 1) => {
    const m = SPRITES[name], img = images[name];
    if (!m || !img) return null;
    const s = W / CELL;
    const cx = m.ax + ((m.w - m.h) * CELL) / 4, cy = m.ay + ((m.w + m.h) * CELL) / 8;
    return <Image image={img} x={x - cx * s} y={y - cy * s} width={m.pw * s} height={m.ph * s} fit="fill" opacity={opacity} />;
  };
  const ring = (x: number, y: number, rr: number, color: string, w: number, dashed = false, opacity = 1) => (
    <Oval x={x - rr} y={y - rr * 0.5} width={rr * 2} height={rr} color={color} style="stroke" strokeWidth={w} opacity={opacity}>
      {dashed ? <DashPathEffect intervals={[r * 0.3, r * 0.25]} /> : null}
    </Oval>
  );
  const sw = Math.max(1.5, r * 0.16);
  // 뒤(위쪽) 섬부터 그려 앞 섬이 덮게
  const islands = [...sea.islands].sort((a, b) => a.y - b.y);
  const myArrow = (x: number, y: number) => {
    const top = y - r * 1.9;
    return (
      <Group transform={arrow}>
        <Path path={`M${x - r * 0.38} ${top - r * 0.5} L${x + r * 0.38} ${top - r * 0.5} L${x} ${top} Z`} color="#FFD23F" />
        <Path path={`M${x - r * 0.38} ${top - r * 0.5} L${x + r * 0.38} ${top - r * 0.5} L${x} ${top} Z`} color="#7A5200" style="stroke" strokeWidth={Math.max(1, r * 0.06)} />
      </Group>
    );
  };

  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      <Rect x={0} y={0} width={width} height={height}>
        <LinearGradient start={vec(0, 0)} end={vec(width, height)} colors={["#2F97D8", "#2280C6", "#1967AB"]} />
      </Rect>
      <Group opacity={o1} transform={t1}><Path path={waves[0]} color="#BFE6FF" style="stroke" strokeWidth={Math.max(1, r * 0.08)} strokeCap="round" /></Group>
      <Group opacity={o2} transform={t2}><Path path={waves[1]} color="#FFFFFF" style="stroke" strokeWidth={Math.max(1, r * 0.06)} strokeCap="round" /></Group>
      {/* 과정별 만: 얕은 바다 */}
      {sea.bays.map((b) => {
        const mine = b.id === sea.me.course;
        return (
          <Group key={`bay${b.id}`}>
            <Circle cx={b.x * k} cy={b.y * k} r={b.r * k} color="#7FD6F2" opacity={mine ? 0.3 : 0.18} />
            <Circle cx={b.x * k} cy={b.y * k} r={b.r * k * 0.8} color="#A8E6F7" opacity={mine ? 0.16 : 0.1} />
            <Circle cx={b.x * k} cy={b.y * k} r={b.r * k} color={mine ? SAME : "#CFEAF8"} style="stroke" strokeWidth={mine ? Math.max(2, r * 0.14) : Math.max(1, r * 0.08)} opacity={mine ? 0.95 : 0.6}>
              {mine ? null : <DashPathEffect intervals={[r * 0.7, r * 0.6]} />}
            </Circle>
          </Group>
        );
      })}
      {ready ? (
        <>
          {sea.pirates.map((p) => {
            const x = p.x * k, y = p.y * k;
            return (
              <Group key={`p${p.stage}`} opacity={p.open ? 1 : 0.55}>
                <Oval x={x - r * 1.5} y={y - r * 0.75} width={r * 3} height={r * 1.5} color="#0A2F52" opacity={0.25} />
                {ring(x, y, r * 1.5, TIER[p.tier], sw)}
                {sprite("isle_pirate", x, y)}
              </Group>
            );
          })}
          {islands.map((s) => {
            const x = s.x * k, y = s.y * k;
            const safe = !!(s.shield || s.protect);
            const col = s.me ? "#FFFFFF" : safe ? SHIELD : TIER[s.tier];
            let h = 0;
            for (let i = 0; i < s.id.length; i++) h = (h * 31 + s.id.charCodeAt(i)) % 997;
            return (
              <Group key={s.id}>
                <Oval x={x - r * 1.5} y={y - r * 0.75} width={r * 3} height={r * 1.5} color="#BDEBFA" opacity={0.28} />
                {s.same && !s.me ? ring(x, y, r * 1.75, SAME, sw * 0.8) : null}
                {s.me ? <Group transform={[{ translateX: x }, { translateY: y }]}><Group transform={pulse}>{ring(0, 0, r * 1.5, col, sw * 1.3)}</Group></Group> : ring(x, y, r * 1.5, col, sw)}
                {sprite(h % 2 ? "isle_yard1" : "isle_yard2", x, y)}
                {safe ? (
                  <>
                    <Circle cx={x} cy={y - r * 0.35} r={r * 1.45} color="#FFFFFF" opacity={0.16} />
                    <Circle cx={x} cy={y - r * 0.35} r={r * 1.45} color="#FFFFFF" style="stroke" strokeWidth={Math.max(1, r * 0.09)} opacity={0.8}>
                      <DashPathEffect intervals={[r * 0.3, r * 0.3]} />
                    </Circle>
                  </>
                ) : null}
                {s.me ? myArrow(x, y) : null}
              </Group>
            );
          })}
        </>
      ) : null}
    </Canvas>
  );
}

export default memo(SeaCanvasImpl, (a, b) => a.width === b.width && a.height === b.height && a.k === b.k && a.r === b.r
  && a.sea.islands === b.sea.islands && a.sea.pirates === b.sea.pirates && a.sea.bays === b.sea.bays);
