import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Animated, Image, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { CAN_WAKE, onWakeHearing, WAKE_KEY } from "@/components/WakeListener";
import { guideBusy, replayCurrent, subscribeGuide } from "@/lib/guide";
import { onScrolling } from "@/lib/scrollBus";
import { pickTip, type Tip } from "@/lib/weldyTips";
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
  const [tip, setTip] = useState<Tip | null>(null);
  const [atLeft, setAtLeft] = useState(false); // 말풍선을 단추의 어느 쪽에 띄울지

  // 가끔 하는 말: 화면이 바뀌고 2.5초 뒤, 안내 중이 아니면 (하루 최대 3번 등은 weldyTips.ts)
  const hidden = !user || !on || HIDE.some((h) => path === h || path.startsWith(h + "/"));
  useEffect(() => {
    setTip(null);
    if (hidden) return;
    let alive = true;
    const timer = setTimeout(async () => {
      if (!alive || guideBusy()) return;
      const wakeOn = (await AsyncStorage.getItem(WAKE_KEY).catch(() => null)) === "on";
      const tp = await pickTip(path, user?.role ?? null, wakeOn, CAN_WAKE);
      if (alive && tp && !guideBusy()) setTip(tp);
    }, 2500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tip) return;
    const id = setTimeout(() => setTip(null), 6000);
    return () => clearTimeout(id);
  }, [tip]);
  // 스크롤하는 동안은 화면 옆으로 거의 다 비켜서 오른쪽 끝 내용을 가리지 않게 (점검 디1), 멈추면 다시 나옴
  const tuck = useRef(new Animated.Value(0)).current;
  const atLeftRef = useRef(atLeft);
  atLeftRef.current = atLeft;
  useEffect(
    () =>
      onScrolling((moving) => {
        if (moving) setTip(null);
        const away = (SIZE - 14) * (atLeftRef.current ? -1 : 1);
        Animated.timing(tuck, { toValue: moving ? away : 0, duration: 180, useNativeDriver: false }).start();
      }),
    [tuck],
  );
  // 안내가 시작되면 말풍선은 치운다
  useEffect(() => subscribeGuide(() => guideBusy() && setTip(null)), []);
  const openTip = () => {
    const tp = tip;
    setTip(null);
    if (!tp) return;
    if (tp.id === "guide") replayCurrent();
    else if (tp.go) router.push(tp.go as never);
    else if (tp.ask) router.push({ pathname: "/tutor", params: { ask: t(tp.ask) } });
    else router.push("/tutor");
  };

  const clampY = (y: number) => Math.min(Math.max(y, insets.top + 60), height - insets.bottom - SIZE - 80);
  const snap = (x: number, y: number) => {
    const side = x + SIZE / 2 < width / 2 ? 12 : width - SIZE - 12;
    const ny = clampY(y);
    at.current = { x: side, y: ny };
    setAtLeft(side === 12);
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
          setAtLeft(v.left);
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

  if (hidden) return null;

  return (
    <>
    {tip ? (
      <Animated.View
        style={[
          styles.tipWrap,
          atLeft ? { left: SIZE + 20 } : { left: Math.max(8, width - SIZE - 20 - Math.min(260, width - SIZE - 40)) },
          { width: Math.min(260, width - SIZE - 40), transform: [{ translateY: pos.y }] },
        ]}
      >
        <Pressable onPress={openTip} style={styles.tip} accessibilityRole="button">
          <Text style={styles.tipText}>{t(tip.key)}</Text>
          <Text style={styles.tipGo}>{t(tip.id === "guide" ? "fwt_showMe" : tip.go ? "fwt_go" : "fwt_askNow")}</Text>
        </Pressable>
        <Pressable onPress={() => setTip(null)} hitSlop={10} style={styles.tipX} accessibilityRole="button" accessibilityLabel={t("gd_close")}>
          <Text style={styles.tipXText}>×</Text>
        </Pressable>
      </Animated.View>
    ) : null}
    <Animated.View
      style={[styles.wrap, { opacity: tuck.interpolate({ inputRange: [-SIZE, 0, SIZE], outputRange: [0.55, 1, 0.55] }), transform: [{ translateX: Animated.add(pos.x, tuck) }, { translateY: pos.y }] }]}
      accessibilityRole="button"
      accessibilityLabel={t("fw_label")}
      {...pan.panHandlers}
    >
      <Spot id="weldy">
        <View style={[styles.face, hearing && styles.hearing]}>
          <Image source={require("../../assets/buddy/m0.png")} style={styles.img} />
        </View>
      </Spot>
    </Animated.View>
    </>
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
  tipWrap: { position: "absolute", top: 0, zIndex: 801, elevation: 9 },
  tip: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#3BA7FF",
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 26,
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  tipText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  tipGo: { color: colors.primaryText, fontSize: 13, fontWeight: "800" },
  tipX: { position: "absolute", right: 6, top: 4, width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  tipXText: { color: colors.muted, fontSize: 18, lineHeight: 20 },
  hearing: { borderColor: colors.success, borderWidth: 3 },
  // 그림(240×364)에서 안전모 꼭대기부터 턱까지 동그라미 안에 다 보이게
  img: { width: SIZE * 1.06, height: SIZE * 1.06 * (364 / 240), marginTop: -2 },
});
