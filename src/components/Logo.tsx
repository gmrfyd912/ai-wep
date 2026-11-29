import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";

import { colors } from "@/theme";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** W 모양 비드 선 (길이 약 188) */
const W_PATH = "M18 38 L38 86 L60 50 L82 86 L102 38";
const W_LEN = 190;
const ORANGE = "#FF8A1F";
const RAYS = "M102 24v-8M113 31l6-5M116 42h8M91 31l-6-5";

/**
 * 앱 로고 "아크 W": W.E.P 의 W 를 용접 비드로 그리고 끝에서 불꽃이 튄다.
 * 그림 파일 없이 코드로 그려서 로그인 화면이 느려지지 않는다.
 * - animate: 처음 1초 동안 비드가 그려지고, 다 그려지면 불꽃이 한 번 튐
 * - waiting: 서버를 기다리는 동안 불꽃이 천천히 반짝임 (멈춘 게 아니라 준비 중)
 * 기기에서 "움직임 줄이기"를 켜면 멈춘 그림만 보여 준다.
 */
export function Logo({ size = 112, animate = true, waiting = false }: { size?: number; animate?: boolean; waiting?: boolean }) {
  const reduced = useReducedMotion();
  const still = !animate || reduced;
  // 비드 그리기 진행 (0 → 1). 화면 그리는 시계(requestAnimationFrame) 하나로 비드와 불꽃 순서를 맞춤
  const [progress, setProgress] = useState(still ? 1 : 0);

  useEffect(() => {
    if (still) {
      setProgress(1);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const step = (now: number) => {
      if (start == null) start = now;
      const x = Math.min((now - start) / 900, 1);
      setProgress(x);
      if (x < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [still]);

  const dash = W_LEN * Math.pow(1 - progress, 3);
  // 불꽃은 비드를 다 그린 뒤에 나타남
  const sparkOn = progress >= 1;

  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel="AI W.E.P">
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Rect x={0} y={0} width={120} height={120} rx={26} fill={colors.header} />
        <G transform="translate(3 9) scale(0.9)">
          <Path d={W_PATH} fill="none" stroke={ORANGE} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={`${W_LEN} ${W_LEN}`} strokeDashoffset={dash} />
          <Path d={W_PATH} fill="none" stroke="#FFD9A8" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={`${W_LEN} ${W_LEN}`} strokeDashoffset={dash} opacity={0.9} />
          {sparkOn ? <Spark pop={!still} waiting={waiting && !reduced} /> : null}
        </G>
      </Svg>
    </View>
  );
}

/** 불꽃: 나타날 때 확 커졌다가 제자리, 기다리는 동안은 천천히 반짝임 */
function Spark({ pop, waiting }: { pop: boolean; waiting: boolean }) {
  const s = useSharedValue(pop ? 0 : 1);
  useEffect(() => {
    if (pop) s.value = withSequence(withTiming(1.25, { duration: 200 }), withTiming(1, { duration: 300 }));
  }, [pop, s]);

  const wasWaiting = useRef(false);
  useEffect(() => {
    if (waiting) {
      wasWaiting.current = true;
      s.value = withRepeat(withSequence(withTiming(0.55, { duration: 700 }), withTiming(1.15, { duration: 700 })), -1, true);
    } else if (wasWaiting.current) {
      wasWaiting.current = false;
      cancelAnimation(s);
      s.value = withTiming(1, { duration: 200 });
    }
  }, [waiting, s]);

  const coreProps = useAnimatedProps(() => ({ r: 9 * s.value }));
  const rayProps = useAnimatedProps(() => ({ strokeOpacity: Math.min(1, s.value) }));
  return (
    <>
      <AnimatedCircle cx={102} cy={38} fill="#FFF6D8" animatedProps={coreProps} />
      <AnimatedPath d={RAYS} stroke="#FFE08A" strokeWidth={3} strokeLinecap="round" animatedProps={rayProps} />
    </>
  );
}
