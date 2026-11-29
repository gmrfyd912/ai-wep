import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";

import { colors } from "@/theme";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** W 모양 비드 선 (길이 약 188) */
const W_PATH = "M18 38 L38 86 L60 50 L82 86 L102 38";
const W_LEN = 190;
const RAYS = "M102 24v-8M113 31l6-5M116 42h8M91 31l-6-5";

/** 한 바퀴 시간 (ms). 서버를 기다리는 동안은 더 빨리 돌아서 "준비 중"임을 보여 줌 */
const CYCLE = 3200;
const CYCLE_WAITING = 1800;
/** 한 바퀴 안의 구간 (0~1): 비드 그리기 → 불꽃 튐 → 잠깐 머묾 → 흐려지며 처음으로 */
const DRAW_END = 0.3;
const FADE_START = 0.9;

/**
 * 앱 로고 "아크 W": W.E.P 의 W 를 용접 비드로 그리고 끝에서 불꽃이 튄다.
 * 그림 파일 없이 코드로 그려서 로그인 화면이 느려지지 않는다.
 * 박사 결정 2026-11-29: 로고는 계속 움직인다 (그리기 → 불꽃 → 머묾 → 다시).
 * 움직임은 휴대폰 화면 그리기 쪽(reanimated)에서 돌아서 입력·서버 연결을 막지 않는다.
 * - animate=false 또는 기기에서 "동작 줄이기"를 켜면 멈춘 그림만 보여 준다.
 */
export function Logo({ size = 112, animate = true, waiting = false }: { size?: number; animate?: boolean; waiting?: boolean }) {
  const reduced = useReducedMotion();
  const still = !animate || reduced;
  // 한 바퀴 진행 (0 → 1, 끝없이 반복). 멈춘 그림은 불꽃까지 다 보이는 순간(0.5)
  const t = useSharedValue(still ? 0.5 : 0);

  useEffect(() => {
    if (still) {
      cancelAnimation(t);
      t.value = 0.5;
      return;
    }
    t.value = 0;
    t.value = withRepeat(withTiming(1, { duration: waiting ? CYCLE_WAITING : CYCLE, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(t);
  }, [still, waiting, t]);

  const beadProps = useAnimatedProps(() => {
    const x = Math.min(t.value / DRAW_END, 1);
    const fade = t.value > FADE_START ? 1 - (t.value - FADE_START) / (1 - FADE_START) : 1;
    return { strokeDashoffset: W_LEN * Math.pow(1 - x, 3), strokeOpacity: fade };
  });

  // 불꽃 크기: 비드를 다 그린 뒤 확 커졌다가 제자리, 머무는 동안 살짝 반짝, 끝에 사라짐
  // (t 값을 넘겨받는 꼴이어야 웹에서도 t 가 바뀔 때마다 다시 그려짐)
  const sparkScale = (v: number) => {
    "worklet";
    if (v < DRAW_END) return 0;
    if (v < DRAW_END + 0.06) return ((v - DRAW_END) / 0.06) * 1.25;
    if (v < DRAW_END + 0.14) return 1.25 - ((v - DRAW_END - 0.06) / 0.08) * 0.25;
    if (v < FADE_START) return 1 + 0.12 * Math.sin((v - DRAW_END - 0.14) * 40);
    return Math.max(0, 1 - (v - FADE_START) / (1 - FADE_START));
  };
  const coreProps = useAnimatedProps(() => ({ r: 9 * sparkScale(t.value) }));
  const rayProps = useAnimatedProps(() => ({ strokeOpacity: Math.min(1, sparkScale(t.value)) }));

  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel="AI W.E.P">
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Rect x={0} y={0} width={120} height={120} rx={26} fill={colors.header} />
        <G transform="translate(3 9) scale(0.9)">
          <AnimatedPath d={W_PATH} fill="none" stroke="#FF8A1F" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={`${W_LEN} ${W_LEN}`} animatedProps={beadProps} />
          <AnimatedPath d={W_PATH} fill="none" stroke="#FFD9A8" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={`${W_LEN} ${W_LEN}`} opacity={0.9} animatedProps={beadProps} />
          <AnimatedCircle cx={102} cy={38} fill="#FFF6D8" animatedProps={coreProps} />
          <AnimatedPath d={RAYS} stroke="#FFE08A" strokeWidth={3} strokeLinecap="round" animatedProps={rayProps} />
        </G>
      </Svg>
    </View>
  );
}
