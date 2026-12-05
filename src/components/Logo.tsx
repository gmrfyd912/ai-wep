import { useEffect } from "react";
import { Image, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, Line, Path, RadialGradient, Stop } from "react-native-svg";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);
const AnimatedLine = Animated.createAnimatedComponent(Line);

/** 그림 바탕색 (앱 아이콘·시작 화면의 남색) */
export const LOGO_BG = "#040E29";

/**
 * 로고 모양 두 가지
 * - tile: 박사가 고른 그림 그대로 (남색 둥근 네모). 앱 켤 때 화면·앱 아이콘과 같음
 * - login: 박사가 고른 하얀 바탕 그림(회로 속 "AI" 글자, 2026-12-05). 바탕을 투명하게 뺐다. 로그인 화면에 크게
 */
type Variant = "tile" | "login";

const LOOK = {
  tile: {
    art: require("../../assets/logo/logo-art.jpg"),
    circuit: require("../../assets/logo/logo-circuit.png"),
    bands: [0.2, 0.45, 0.75, 1, 0.75, 0.45, 0.2],
    bandPart: 0.05,
    flow: 3400,
    strong: false,
  },
  login: {
    art: require("../../assets/logo/logo-login.png"),
    circuit: require("../../assets/logo/logo-login-circuit.png"),
    bands: [0.35, 0.7, 1, 1, 1, 1, 0.7, 0.35],
    bandPart: 0.055,
    flow: 2600,
    strong: true,
  },
} as const;

/** 그림 좌표(700×700)에서 아크 불꽃 한가운데 */
const ARC = { tile: [430, 553], login: [432, 566] } as const;
/** login 그림에서 "AI" 글자 칸 (그림 좌표 700×700) — 숨 쉬듯 밝아졌다 어두워짐 */
const AI_BOX = { x: 140, y: 205, w: 130, h: 130 };

/** 불꽃 반짝임 한 바퀴 (ms) */
const FLICKER = 2400;

/** login 그림의 회로 마디(동그라미) 자리 — 하나씩 반짝임 */
const NODES: [number, number][] = [
  [221, 170], [166, 183], [267, 126], [223, 207], [267, 154], [151, 137], [266, 199], [173, 89], [186, 126], [196, 289], [49, 323],
];

/** 튀는 불똥: 방향(도), 거리(그림 좌표), 시작 어긋남, 크기 */
const SPARKS_SOFT: [number, number, number, number][] = [
  [-20, 150, 0.0, 5], [10, 170, 0.35, 4], [-45, 130, 0.6, 4], [35, 120, 0.15, 3.5],
  [-5, 190, 0.8, 3], [-70, 100, 0.5, 3.5], [60, 110, 0.7, 3], [200, 90, 0.25, 3],
];
/** login 불똥: 실제 불똥처럼 가늘고 빠르게 날아가며 꼬리를 끌고 사라짐 (박사 요청 2026-12-05: 동그란 불똥 대신, 범위 작게).
 *  방향(도), 거리(그림 좌표), 시작 어긋남, 굵기 — 대부분 그림의 주황 불꽃 쪽(오른쪽 위·오른쪽)으로 */
const SPARKS_STRONG: [number, number, number, number][] = [
  [-25, 130, 0.0, 3], [-5, 150, 0.27, 2.5], [-45, 115, 0.55, 2.5], [10, 120, 0.12, 2],
  [-15, 160, 0.8, 2], [-60, 100, 0.42, 2], [25, 105, 0.68, 2], [-35, 140, 0.9, 2.5],
  [0, 135, 0.36, 2], [-70, 90, 0.18, 2], [-20, 120, 0.6, 3], [15, 145, 0.48, 2],
];

/**
 * 앱 로고: 박사가 고른 그림 위에 코드로 움직임을 얹는다.
 * - 회로 선을 따라 빛 띠가 위에서 아래(토치 쪽)로 흐르고, light 는 회로 마디도 반짝인다.
 * - 토치 끝 아크 불꽃이 깜빡이고 불똥이 튄다 (light 는 더 크고 많이).
 * 움직임은 휴대폰 화면 그리기 쪽(reanimated)에서 돌아서 입력·서버 연결을 막지 않는다.
 * animate=false 또는 기기에서 "동작 줄이기"를 켜면 멈춘 그림만 보여 준다.
 */
export function Logo({
  size = 112,
  animate = true,
  waiting = false,
  variant = "tile",
}: {
  size?: number;
  animate?: boolean;
  /** 서버를 기다리는 동안 더 빨리 움직여서 "준비 중"임을 보여 줌 */
  waiting?: boolean;
  variant?: Variant;
}) {
  const look = LOOK[variant];
  const reduced = useReducedMotion();
  const still = !animate || reduced;
  const flow = useSharedValue(0);
  const flick = useSharedValue(0);

  useEffect(() => {
    if (still) {
      cancelAnimation(flow);
      cancelAnimation(flick);
      return;
    }
    const speed = waiting ? 0.5 : 1;
    flow.value = 0;
    flick.value = 0;
    flow.value = withRepeat(withTiming(1, { duration: look.flow * speed, easing: Easing.linear }), -1, false);
    flick.value = withRepeat(withTiming(1, { duration: FLICKER * speed, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(flow);
      cancelAnimation(flick);
    };
  }, [still, waiting, flow, flick, look.flow]);

  const tile = variant === "tile";
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: tile ? Math.round(size * 0.22) : 0,
        overflow: "hidden",
        backgroundColor: tile ? LOGO_BG : "transparent",
      }}
      accessibilityRole="image"
      accessibilityLabel="AI W.E.P"
    >
      <Image source={look.art} style={{ position: "absolute", width: size, height: size }} />
      {still ? null : (
        <>
          {look.bands.map((o, i) => (
            <FlowBand key={i} index={i} count={look.bands.length} part={look.bandPart} opacity={o} size={size} flow={flow} source={look.circuit} />
          ))}
          {variant === "login" ? <AiPulse size={size} t={flick} source={look.circuit} /> : null}
          <ArcSpark size={size} t={flick} strong={look.strong} arc={ARC[variant]} />
        </>
      )}
    </View>
  );
}

/** 빛 띠 한 겹: 움직이는 창(overflow 숨김) 안에서 회로 층을 거꾸로 움직여 제자리에 보이게 한다 */
function FlowBand({
  index,
  count,
  part,
  opacity,
  size,
  flow,
  source,
}: {
  index: number;
  count: number;
  part: number;
  opacity: number;
  size: number;
  flow: SharedValue<number>;
  source: number;
}) {
  const h = size * part;
  const total = h * count;
  // 한 바퀴의 앞 70% 동안 위 → 아래로 지나가고, 나머지는 쉼 (화면 밖)
  const top = (v: number) => {
    "worklet";
    const p = Math.min(v / 0.7, 1);
    return -total + p * (size + total) + index * h;
  };
  const outer = useAnimatedStyle(() => ({ transform: [{ translateY: top(flow.value) }] }));
  const inner = useAnimatedStyle(() => ({ transform: [{ translateY: -top(flow.value) }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, top: 0, width: size, height: h + 0.5, overflow: "hidden", opacity }, outer]}
    >
      <Animated.Image source={source} style={[{ position: "absolute", left: 0, top: 0, width: size, height: size }, inner]} />
    </Animated.View>
  );
}

/** 토치 끝 아크: 빛이 깜빡이듯 커졌다 작아지고, 불똥이 바깥으로 튀며 사라진다. strong = 하얀 바탕용으로 더 크고 진하게 */
function ArcSpark({ size, t, strong, arc }: { size: number; t: SharedValue<number>; strong: boolean; arc: readonly [number, number] }) {
  const [ARC_X, ARC_Y] = arc;
  // 한 바퀴에 딱 맞는 정수 배 사인을 섞어 끊김 없이 깜빡임
  const flicker = (v: number) => {
    "worklet";
    const a = Math.sin(v * Math.PI * 2 * 3);
    const b = Math.sin(v * Math.PI * 2 * 7 + 1.3);
    const c = Math.sin(v * Math.PI * 2 * 13 + 0.4);
    return 0.7 + 0.16 * a + 0.09 * b + 0.05 * c;
  };
  const g0 = strong ? 90 : 70;
  const g1 = strong ? 80 : 50;
  const o0 = strong ? 0.55 : 0.35;
  const c0 = strong ? 20 : 16;
  const glowProps = useAnimatedProps(() => {
    const f = flicker(t.value);
    return { r: g0 + g1 * f, opacity: o0 + 0.45 * f };
  });
  const coreProps = useAnimatedProps(() => ({ r: c0 + 14 * flicker(t.value) }));
  const starProps = useAnimatedProps(() => ({ opacity: 0.35 + 0.65 * flicker(t.value) }));
  const ray = strong ? 130 : 120;
  const rayV = strong ? 95 : 95;
  const sparks = strong ? SPARKS_STRONG : SPARKS_SOFT;
  return (
    <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 700 700" style={{ position: "absolute", left: 0, top: 0 }}>
      <Defs>
        <RadialGradient id="arcGlow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset="0.3" stopColor={strong ? "#7CC8FF" : "#9ED8FF"} stopOpacity={strong ? 0.85 : 0.55} />
          <Stop offset="1" stopColor={strong ? "#1E7BFF" : "#3A8BFF"} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="nodeGlow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset="0.35" stopColor="#22C4FF" stopOpacity={0.9} />
          <Stop offset="1" stopColor="#0077FF" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      {strong ? NODES.map(([x, y], i) => <Node key={i} x={x} y={y} offset={i / NODES.length} t={t} />) : null}
      <AnimatedCircle cx={ARC_X} cy={ARC_Y} fill="url(#arcGlow)" animatedProps={glowProps} />
      <AnimatedG animatedProps={starProps}>
        <Path
          d={`M${ARC_X - ray} ${ARC_Y}H${ARC_X + ray}M${ARC_X} ${ARC_Y - rayV}V${ARC_Y + rayV}`}
          stroke={strong ? "#2E8BFF" : "#E8F6FF"}
          strokeWidth={strong ? 4 : 5}
          strokeLinecap="round"
        />

      </AnimatedG>
      {strong ? null : <AnimatedCircle cx={ARC_X} cy={ARC_Y} fill="#FFFFFF" animatedProps={coreProps} />}
      {sparks.map((s, i) => (
        <Spark key={i} spec={s} t={t} strong={strong} arc={arc} />
      ))}
    </Svg>
  );
}

/** "AI" 글자: 회로 층의 글자 칸만 잘라 숨 쉬듯 밝아졌다 어두워지게 (한 바퀴에 두 번) */
function AiPulse({ size, t, source }: { size: number; t: SharedValue<number>; source: number }) {
  const k = size / 700;
  const style = useAnimatedStyle(() => {
    const p = (t.value * 2) % 1;
    return { opacity: 0.25 + 0.75 * Math.pow(Math.sin(p * Math.PI), 2) };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: AI_BOX.x * k, top: AI_BOX.y * k, width: AI_BOX.w * k, height: AI_BOX.h * k, overflow: "hidden" }, style]}
    >
      <Image source={source} style={{ position: "absolute", left: -AI_BOX.x * k, top: -AI_BOX.y * k, width: size, height: size }} />
    </Animated.View>
  );
}

/** 회로 마디 반짝임: 한 바퀴에 두 번, 짧게 확 밝아짐 */
function Node({ x, y, offset, t }: { x: number; y: number; offset: number; t: SharedValue<number> }) {
  const props = useAnimatedProps(() => {
    const p = (t.value * 2 + offset) % 1;
    const k = p < 0.25 ? Math.sin((p / 0.25) * Math.PI) : 0;
    return { r: 6 + 22 * k, opacity: k };
  });
  return <AnimatedCircle cx={x} cy={y} fill="url(#nodeGlow)" animatedProps={props} />;
}

function Spark({
  spec,
  t,
  strong,
  arc,
}: {
  spec: [number, number, number, number];
  t: SharedValue<number>;
  strong: boolean;
  arc: readonly [number, number];
}) {
  const [ARC_X, ARC_Y] = arc;
  const [deg, dist, offset, r] = spec;
  const dx = Math.cos((deg * Math.PI) / 180) * dist;
  const dy = Math.sin((deg * Math.PI) / 180) * dist;
  const times = strong ? 4 : 2; // 한 바퀴에 몇 번 튀는지
  const dotProps = useAnimatedProps(() => {
    const p = (t.value * times + offset) % 1;
    const e = 1 - (1 - p) * (1 - p);
    return { cx: ARC_X + dx * e, cy: ARC_Y + dy * e + 70 * p * p, opacity: p < 0.08 ? p / 0.08 : 1 - p, r: r * (1 - 0.5 * p) };
  });
  // 불똥 선: 머리 = 날아간 자리, 꼬리 = 날아온 방향으로 (빠를수록 길게). 처음엔 확 튀고 점점 느려지며 살짝 떨어짐
  const line = (v: number) => {
    "worklet";
    const p = (v * times + offset) % 1;
    const e = 1 - (1 - p) * (1 - p) * (1 - p);
    const hx = ARC_X + dx * e;
    const hy = ARC_Y + dy * e + 40 * p * p;
    const vx = dx * 3 * (1 - p) * (1 - p);
    const vy = dy * 3 * (1 - p) * (1 - p) + 80 * p;
    const vl = Math.max(Math.sqrt(vx * vx + vy * vy), 1);
    const tail = Math.min(10 + 0.2 * vl, dist * e * 0.8);
    return {
      x1: hx - (vx / vl) * tail,
      y1: hy - (vy / vl) * tail,
      x2: hx,
      y2: hy,
      opacity: p < 0.05 ? p / 0.05 : Math.pow(1 - p, 1.5),
    };
  };
  const outerProps = useAnimatedProps(() => line(t.value));
  const innerProps = useAnimatedProps(() => line(t.value));
  return strong ? (
    <>
      <AnimatedLine stroke="#F26200" strokeWidth={r + 5} strokeLinecap="round" strokeOpacity={0.9} animatedProps={outerProps} />
      <AnimatedLine stroke="#FFD780" strokeWidth={r * 1.3} strokeLinecap="round" animatedProps={innerProps} />
    </>
  ) : (
    <AnimatedCircle fill="#FFC266" animatedProps={dotProps} />
  );
}
