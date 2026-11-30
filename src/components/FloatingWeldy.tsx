import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Animated, Image, PanResponder, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { onWakeHearing } from "@/components/WakeListener";
import { useSession } from "@/state/session";
import { colors } from "@/theme";

const SIZE = 58;
const POS_KEY = "aiwep.floatWeldyPos";
export const FLOAT_KEY = "aiwep.floatWeldy"; // "off" 이면 숨김 (설정 화면)
/** 이 화면에서는 숨긴다: 웰디 화면 자체, 게임(화면을 가림), 시험(도움 금지), 로그인 전 화면, 교재 보기(쪽 넘기기 단추와 겹침) */
const HIDE = ["/tutor", "/game", "/exam-take", "/assess/exam/live", "/login", "/signup", "/pending", "/forgot", "/book", "/live-ox", "/language"];
const listeners = new Set<(on: boolean) => void>();

/** 설정 화면에서 켜기/끄기 */
export async function setFloatWeldy(on: boolean) {
  await AsyncStorage.setItem(FLOAT_KEY, on ? "on" : "off");
  listeners.forEach((f) => f(on));
}

/**
 * 앱 어디서나 떠 있는 웰디 단추 (설치용 앱 2단계, 박사 승인 2026-11-29).
 * 누르면 웰디와 대화(바로 듣기 시작), 끌어서 옮길 수 있고 놓으면 가까운 옆쪽에 붙는다(위치 기억).
 */
export function FloatingWeldy() {
  const { t } = useTranslation();
  const { user } = useSession();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [on, setOn] = useState(true);
  const [hearing, setHearing] = useState(false); // "헤이 웰디" 듣는 중이면 초록 테두리
  useEffect(() => onWakeHearing(setHearing), []);
  const pos = useRef(new Animated.ValueXY({ x: width - SIZE - 12, y: height * 0.62 })).current;
  const at = useRef({ x: width - SIZE - 12, y: height * 0.62 });
  const moved = useRef(false);

  const clampY = (y: number) => Math.min(Math.max(y, insets.top + 60), height - insets.bottom - SIZE - 80);
  const snap = (x: number, y: number) => {
    const side = x + SIZE / 2 < width / 2 ? 12 : width - SIZE - 12;
    const ny = clampY(y);
    at.current = { x: side, y: ny };
    Animated.spring(pos, { toValue: at.current, useNativeDriver: false, friction: 7 }).start();
    AsyncStorage.setItem(POS_KEY, JSON.stringify({ left: side === 12, y: ny / height })).catch(() => null);
  };

  useEffect(() => {
    AsyncStorage.multiGet([FLOAT_KEY, POS_KEY])
      .then(([[, f], [, p]]) => {
        setOn(f !== "off");
        if (p) {
          const v = JSON.parse(p) as { left: boolean; y: number };
          const x = v.left ? 12 : width - SIZE - 12;
          at.current = { x, y: clampY(v.y * height) };
          pos.setValue(at.current);
        }
      })
      .catch(() => null);
    const f = (v: boolean) => setOn(v);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        moved.current = false;
      },
      onPanResponderMove: (_, g) => {
        if (Math.abs(g.dx) + Math.abs(g.dy) > 6) moved.current = true;
        pos.setValue({ x: at.current.x + g.dx, y: at.current.y + g.dy });
      },
      onPanResponderRelease: (_, g) => {
        if (!moved.current) {
          pos.setValue(at.current);
          router.push("/tutor");
          return;
        }
        snap(at.current.x + g.dx, at.current.y + g.dy);
      },
      onPanResponderTerminate: () => pos.setValue(at.current),
    }),
  ).current;

  if (!user || !on || HIDE.some((h) => path === h || path.startsWith(h + "/"))) return null;

  return (
    <Animated.View
      style={[styles.wrap, { transform: pos.getTranslateTransform() }]}
      accessibilityRole="button"
      accessibilityLabel={t("fw_label")}
      {...pan.panHandlers}
    >
      <View style={[styles.face, hearing && styles.hearing]}>
        <Image source={require("../../assets/buddy/m0.png")} style={styles.img} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    top: 0,
    width: SIZE,
    height: SIZE,
    zIndex: 800,
    elevation: 8,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  face: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: colors.primaryDim,
    borderWidth: 2,
    borderColor: colors.card,
    overflow: "hidden",
    alignItems: "center",
  },
  hearing: { borderColor: colors.success, borderWidth: 3 },
  // 그림(240×364)에서 안전모 꼭대기부터 턱까지 동그라미 안에 다 보이게
  img: { width: SIZE * 1.06, height: SIZE * 1.06 * (364 / 240), marginTop: -2 },
});
