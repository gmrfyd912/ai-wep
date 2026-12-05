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
import Svg, { Circle, Defs, G, Path, RadialGradient, Stop } from "react-native-svg";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);

/** 박사가 고른 로고 그림 (회로 두뇌 + 용접 마스크 + 토치 불꽃). 앱 아이콘·시작 화면도 같은 그림 */
const ART = require("../../assets/logo/logo-art.jpg");
/** 그림에서 회로 선만 뽑은 밝은 층 — 빛 띠가 지나갈 때만 보임 */
const CIRCUIT = require("../../assets/logo/logo-circuit.png");
/** 그림 바탕색 (그림 가장자리와 이어지게) */
export const LOGO_BG = "#040E29";

/** 그림 좌표(700×700)에서 아크 불꽃 한가운데 */
const ARC_X = 430;
const ARC_Y = 553;

/** 회로 빛 흐름 한 번 (ms). 서버를 기다리는 동안은 더 빨리 흘러서 "준비 중"임을 보여 줌 */
const FLOW = 3400;
const FLOW_WAITING = 1700;
/** 불꽃 반짝임 한 바퀴 (ms) */
const FLICKER = 2400;
const FLICKER_WAITING = 1200;

/** 빛 띠를 몇 겹으로 나눠 가장자리를 부드럽게 (가운데 밝고 위아래로 흐려짐) */
const BANDS = [0.2, 0.45, 0.75, 1, 0.75, 0.45, 0.2];
const BAND_PART = 0.05; // 띠 한 겹 높이 = 로고 크기 × 0.05

/** 튀는 불똥: 방향(도), 거리(그림 좌표), 시작 어긋남, 크기 */
const SPARKS: [number, number, number, number][] = [
  [-20, 150, 0.0, 5],
  [10, 170, 0.35, 4],
  [-45, 130, 0.6, 4],
  [35, 120, 0.15, 3.5],
  [-5, 190, 0.8, 3],
  [-70, 100, 0.5, 3.5],
  [60, 110, 0.7, 3],
  [200, 90, 0.25, 3],
];

/**
 * 앱 로고: 박사가 고른 그림 위에 코드로 가벼운 움직임만 얹는다 (박사 결정 2026-12-05).
 * - 회로 선을 따라 빛 띠가 위에서 아래(토치 쪽)로 흐른다.
 * - 토치 끝 아크 불꽃이 반짝이고 불똥이 튄다.
 * 움직임은 휴대폰 화면 그리기 쪽(reanimated)에서 돌아서 입력·서버 연결을 막지 않는다.
 * animate=false 또는 기기에서 "동작 줄이기"를 켜면 멈춘 그림만 보여 준다.
 */
export function Logo({
  size = 112,
  animate = true,
  waiting = false,
  frame = true,
}: {
  size?: number;
  animate?: boolean;
  waiting?: boolean;
  /** false = 둥근 네모 테두리 없이. 바탕이 LOGO_BG 인 곳(로그인 화면 위 남색 칸)에 놓으면 그림 가장자리가 바탕과 이어진다 */
  frame?: boolean;
}) {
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
    flow.value = 0;
    flick.value = 0;
    flow.value = withRepeat(withTiming(1, { duration: waiting ? FLOW_WAITING : FLOW, easing: Easing.linear }), -1, false);
    flick.value = withRepeat(withTiming(1, { duration: waiting ? FLICKER_WAITING : FLICKER, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(flow);
      cancelAnimation(flick);
    };
  }, [still, waiting, flow, flick]);

  const radius = frame ? Math.round(size * 0.22) : 0;
  return (
    <View
      style={{ width: size, height: size, borderRadius: radius, overflow: "hidden", backgroundColor: LOGO_BG }}
      accessibilityRole="image"
      accessibilityLabel="AI W.E.P"
    >
      <Image source={ART} style={{ position: "absolute", width: size, height: size }} />
      {still ? null : (
        <>
          {BANDS.map((o, i) => (
            <FlowBand key={i} index={i} opacity={o} size={size} flow={flow} />
          ))}
          <ArcSpark size={size} t={flick} />
        </>
      )}
    </View>
  );
}

/** 빛 띠 한 겹: 움직이는 창(overflow 숨김) 안에서 회로 층을 거꾸로 움직여 제자리에 보이게 한다 */
function FlowBand({ index, opacity, size, flow }: { index: number; opacity: number; size: number; flow: SharedValue<number> }) {
  const h = size * BAND_PART;
  const total = h * BANDS.length;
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
      <Animated.Image source={CIRCUIT} style={[{ position: "absolute", left: 0, top: 0, width: size, height: size }, inner]} />
    </Animated.View>
  );
}

/** 토치 끝 아크: 빛이 깜빡이듯 커졌다 작아지고, 불똥이 바깥으로 튀며 사라진다 */
function ArcSpark({ size, t }: { size: number; t: SharedValue<number> }) {
  // 한 바퀴에 딱 맞는 정수 배 사인을 섞어 끊김 없이 깜빡임
  const flicker = (v: number) => {
    "worklet";
    const a = Math.sin(v * Math.PI * 2 * 3);
    const b = Math.sin(v * Math.PI * 2 * 7 + 1.3);
    return 0.72 + 0.18 * a + 0.1 * b;
  };
  const glowProps = useAnimatedProps(() => {
    const f = flicker(t.value);
    return { r: 70 + 50 * f, opacity: 0.35 + 0.5 * f };
  });
  const coreProps = useAnimatedProps(() => ({ r: 16 + 12 * flicker(t.value) }));
  const starProps = useAnimatedProps(() => ({ opacity: 0.4 + 0.6 * flicker(t.value) }));
  return (
    <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 700 700" style={{ position: "absolute", left: 0, top: 0 }}>
      <Defs>
        <RadialGradient id="arcGlow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.95} />
          <Stop offset="0.35" stopColor="#9ED8FF" stopOpacity={0.55} />
          <Stop offset="1" stopColor="#3A8BFF" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <AnimatedCircle cx={ARC_X} cy={ARC_Y} fill="url(#arcGlow)" animatedProps={glowProps} />
      <AnimatedG animatedProps={starProps}>
        <Path
          d={`M${ARC_X - 120} ${ARC_Y}H${ARC_X + 120}M${ARC_X} ${ARC_Y - 95}V${ARC_Y + 95}`}
          stroke="#E8F6FF"
          strokeWidth={5}
          strokeLinecap="round"
        />
      </AnimatedG>
      <AnimatedCircle cx={ARC_X} cy={ARC_Y} fill="#FFFFFF" animatedProps={coreProps} />
      {SPARKS.map((s, i) => (
        <Spark key={i} spec={s} t={t} />
      ))}
    </Svg>
  );
}

function Spark({ spec, t }: { spec: [number, number, number, number]; t: SharedValue<number> }) {
  const [deg, dist, offset, r] = spec;
  const dx = Math.cos((deg * Math.PI) / 180) * dist;
  const dy = Math.sin((deg * Math.PI) / 180) * dist;
  const props = useAnimatedProps(() => {
    const p = (t.value * 2 + offset) % 1; // 한 바퀴에 두 번 튐
    const e = 1 - (1 - p) * (1 - p);
    return { cx: ARC_X + dx * e, cy: ARC_Y + dy * e + 60 * p * p, opacity: p < 0.1 ? p * 10 : 1 - p, r: r * (1 - 0.5 * p) };
  });
  return <AnimatedCircle fill="#FFC266" animatedProps={props} />;
}
