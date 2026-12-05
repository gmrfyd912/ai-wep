/**
 * 웰디 사용법 안내 화면 조각 (박사 승인 2026-12-05): 짚을 칸(Spot), 화면 전체를 덮는 말풍선(GuideOverlay),
 * 화면 위 ? 단추(GuideHelpButton), 탭 띠를 짚을 수 있게 감싼 탭 띠(GuideTabBar).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Speech from "expo-speech";
import { router, usePathname } from "expo-router";
import { BottomTabBar, type BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Image, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";

import { voiceLang } from "@/components/StudyBuddy";
import { CAN_WAKE, setWake, WAKE_KEY } from "@/components/WakeListener";
import {
  activeGuide,
  clearGuideReward,
  useGuideReward,
  goStep,
  finishTour,
  locateSpot,
  spotExists,
  replayCurrent,
  setGuideVoice,
  stopTour,
  subscribeGuide,
  useCurrentGuide,
  useGuideVoice,
  useSpotRef,
  type Active,
  type Rect,
} from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** 말풍선이 짚을 칸. 안쪽 모양은 그대로 두고 위치만 잰다 */
export function Spot({ id, children, style }: { id: string; children: ReactNode; style?: ViewStyle }) {
  const ref = useSpotRef(id);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

/** id 가 있을 때만 Spot (여러 화면에서 쓰는 카드용) */
export function MaybeSpot({ id, children }: { id?: string; children: ReactNode }) {
  return id ? <Spot id={id}>{children}</Spot> : <>{children}</>;
}

/** 탭 띠 전체를 "tabbar" 칸으로 (안내에서 slot 으로 한 칸씩 짚음) */
export function GuideTabBar(props: BottomTabBarProps) {
  const ref = useSpotRef("tabbar");
  return (
    <View ref={ref} collapsable={false}>
      <BottomTabBar {...props} />
    </View>
  );
}

/** 화면 위 ? 단추: 지금 화면에 안내가 있으면 보임. 누르면 그 화면 안내를 처음부터 */
export function GuideHelpButton({ color }: { color: string }) {
  const { t } = useTranslation();
  const tour = useCurrentGuide();
  if (!tour) return null;
  return (
    <Pressable onPress={replayCurrent} hitSlop={10} style={{ paddingHorizontal: space.sm }} accessibilityRole="button" accessibilityLabel={t("gd_help")}>
      <Ionicons name="help-circle-outline" size={24} color={color} />
    </Pressable>
  );
}

const PAD = 6;
const DIM = "rgba(11,16,32,0.66)";

/** 앱 맨 위에 한 번만 둔다 (_layout). 안내 중이면 화면을 어둡게 하고 칸을 노란 테두리로 짚고 웰디 말풍선을 띄운다 */
export function GuideOverlay() {
  const { t, i18n } = useTranslation();
  const voice = useGuideVoice();
  const path = usePathname();
  const { width: W, height: H } = useWindowDimensions();
  const [a, setA] = useState<Active | null>(activeGuide());
  const [rect, setRect] = useState<Rect | null>(null);
  const [ready, setReady] = useState(false); // 칸을 다 찾았는지 (찾는 동안은 말풍선을 숨김)
  // 이 안내에서 화면에 없어 건너뛴 단계 (번호를 보이는 단계로만 세기, 점검 디5)
  const skipped = useRef<{ steps: unknown; set: Set<number> }>({ steps: null, set: new Set() });
  const [wakeOn, setWakeOn] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const pathAtStart = useRef(path);

  useEffect(() => subscribeGuide(() => setA(activeGuide())), []);
  useEffect(() => {
    AsyncStorage.getItem(WAKE_KEY).then((v) => setWakeOn(v === "on")).catch(() => null);
  }, [a?.tour.id]);

  const step = a ? a.steps[a.step] : null;
  const words = step ? t(!CAN_WAKE && step.keyNoWake ? step.keyNoWake : step.key, { take: t("upload_takePhoto"), pick: t("upload_pickPhoto") }) : "";

  // 소리로 읽어 주기: 말풍선이 뜨면 자기 언어로 읽고, 다음 단계·그만 보기·끄기면 멈춘다
  useEffect(() => {
    Speech.stop();
    if (!ready || !words || !voice) return;
    Speech.speak(words, { language: voiceLang(i18n.language), rate: 1.0, pitch: 1.15 });
    return () => {
      Speech.stop();
    };
  }, [ready, words, voice, i18n.language]);

  // 단계가 바뀌면 칸을 찾는다. 없으면(그 사람에게 안 보이는 칸) 같은 방향으로 건너뛴다
  useEffect(() => {
    if (!a || !step) return;
    let alive = true;
    setReady(false);
    fade.setValue(0);
    if (a.step === 0) pathAtStart.current = path;
    (async () => {
      let r: Rect | null = null;
      if (step.spot) {
        r = await locateSpot(step.spot, 600);
        if (!alive) return;
        if (!r) {
          skipped.current.set.add(a.step);
          if (a.step + a.dir < 0) goStep(1);
          else goStep(a.dir);
          return;
        }
        if (step.slot) {
          const [i, n] = step.slot;
          const w = r.w / n;
          r = { x: r.x + w * i, y: r.y - (i === Math.floor(n / 2) ? 22 : 0), w, h: r.h + (i === Math.floor(n / 2) ? 22 : 0) };
        }
      }
      setRect(r);
      setReady(true);
      Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: false }).start();
    })();
    return () => {
      alive = false;
    };
  }, [a, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // "직접 눌러 보세요": 그 화면으로 가면 끝까지 본 것
  useEffect(() => {
    if (!a || !step) return;
    if (step.until && (path === step.until || path.startsWith(step.until + "/"))) finishTour();
  }, [path, a, step]);

  if (!a || !step) return <GuideReward />;

  const hole = rect ? { x: rect.x - PAD, y: rect.y - PAD, w: rect.w + PAD * 2, h: rect.h + PAD * 2 } : null;
  const last = a.step === a.steps.length - 1;
  if (skipped.current.steps !== a.steps) {
    // 새 안내: 화면에 아예 없는 칸(그 사람에게 안 보이는 칸)은 처음부터 빼고 센다
    skipped.current = { steps: a.steps, set: new Set(a.steps.flatMap((s, i) => (s.spot && !spotExists(s.spot) ? [i] : []))) };
  }
  const gone = skipped.current.set;
  const visible = a.steps.map((_, i) => i).filter((i) => !gone.has(i) || i === a.step);
  const total = visible.length;
  const shown = visible.indexOf(a.step) + 1;
  const BW = Math.min(W - 24, 440);
  const left = (W - BW) / 2;
  // 말풍선: 칸 아래에 자리가 있으면 아래, 없으면 위, 칸이 없으면 가운데
  const below = hole ? hole.y + hole.h + 12 : 0;
  const BH = 230; // 말풍선 높이 어림
  const bubbleTop = !hole ? Math.max(60, H / 2 - BH / 2) : below + BH < H - 8 ? below : Math.max(8, hole.y - BH - 12);

  const showWake = step.wake && CAN_WAKE;

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 950, elevation: 30 }]} pointerEvents="box-none">
      {/* 어둡게: 칸 둘레 네 조각 (칸 자리는 비워 둠) */}
      {hole ? (
        <>
          <View style={[styles.dim, { left: 0, top: 0, width: W, height: Math.max(0, hole.y) }]} />
          <View style={[styles.dim, { left: 0, top: hole.y + hole.h, width: W, height: Math.max(0, H - hole.y - hole.h) }]} />
          <View style={[styles.dim, { left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h }]} />
          <View style={[styles.dim, { left: hole.x + hole.w, top: hole.y, width: Math.max(0, W - hole.x - hole.w), height: hole.h }]} />
          {/* 칸: "직접 눌러 보세요" 단계만 실제로 누를 수 있고, 나머지는 눌러도 아무 일 없음 (안내를 놓치지 않게) */}
          <Animated.View
            pointerEvents={step.until ? "none" : "auto"}
            style={[styles.ring, { left: hole.x, top: hole.y, width: hole.w, height: hole.h, opacity: fade }]}
          />
        </>
      ) : (
        <View style={[styles.dim, StyleSheet.absoluteFill]} />
      )}

      {ready ? (
        <Animated.View style={[styles.bubble, { left, width: BW, top: bubbleTop, opacity: fade }]}>
          <View style={styles.row}>
            <View style={styles.face}>
              <Image source={require("../../assets/buddy/m0.png")} style={styles.faceImg} />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              {a.fresh ? (
                <View style={styles.newTag}>
                  <Ionicons name="sparkles" size={12} color="#fff" />
                  <Text style={styles.newText}>{t("gd_newTag")}</Text>
                </View>
              ) : null}
              <Text style={styles.text}>{words}</Text>
            </View>
            <Pressable
              onPress={() => setGuideVoice(!voice)}
              hitSlop={8}
              style={styles.speaker}
              accessibilityRole="button"
              accessibilityLabel={t(voice ? "gd_voiceOff" : "gd_voiceOn")}
            >
              <Ionicons name={voice ? "volume-high" : "volume-mute"} size={22} color={voice ? "#1E2A4A" : "#9aa3b8"} />
            </Pressable>
          </View>

          {showWake ? (
            wakeOn ? (
              <Text style={styles.wakeDone}>{t("gd_wakeOn")}</Text>
            ) : (
              <View style={{ gap: 4 }}>
              <Text style={styles.small}>{t("gd_wakeNeed")}</Text>
              <Pressable
                style={styles.wakeBtn}
                onPress={() => {
                  setWakeOn(true);
                  setWake(true).catch(() => null);
                }}
                accessibilityRole="button"
              >
                <Ionicons name="mic-outline" size={18} color={colors.onPrimary} />
                <Text style={styles.wakeText}>{t("gd_wakeTurnOn")}</Text>
              </Pressable>
              </View>
            )
          ) : null}

          {step.sample ? (
            <Pressable
              style={styles.sampleBtn}
              onPress={() => {
                // 예시 사진으로 연습 분석: 기록·랭킹에는 안 남는 예시 결과 화면 (그 화면 안내가 이어서 나옴)
                finishTour();
                router.push("/result/sample");
              }}
              accessibilityRole="button"
            >
              <Ionicons name="flask-outline" size={18} color={colors.onPrimary} />
              <Text style={styles.wakeText}>{t("gd_sampleBtn")}</Text>
            </Pressable>
          ) : null}

          {(
            <View style={{ gap: space.xs }}>
              <View style={styles.progress}>
                <View style={styles.dots}>
                  {visible.map((i) => (
                    <View key={i} style={[styles.dot, i <= a.step && styles.dotOn]} />
                  ))}
                </View>
                <Text style={styles.count}>
                  {shown}/{total}
                </Text>
              </View>
              <View style={styles.foot}>
                {/* 한 번에: [그만 보기] = 이 화면 안내 끝, [모두 끄기] = 모든 안내 끄기 (점검 디5) */}
                <View style={styles.stopRow}>
                  <Pressable onPress={() => stopTour("screen")} hitSlop={8} style={styles.stopBtn} accessibilityRole="button">
                    <Text style={styles.stopText}>{t("gd_stop")}</Text>
                  </Pressable>
                  <Pressable onPress={() => stopTour("all")} hitSlop={8} style={styles.stopBtn} accessibilityRole="button">
                    <Text style={styles.stopText}>{t("gd_stopAll")}</Text>
                  </Pressable>
                </View>
                <View style={styles.footRight}>
                  {a.step > 0 ? <Btn label={t("gd_prev")} onPress={() => goStep(-1)} kind="soft" /> : null}
                  {step.until ? (
                    <View style={styles.tryTag}>
                      <Ionicons name="hand-left-outline" size={16} color="#3a1500" />
                      <Text style={styles.tryText}>{t("gd_tryIt")}</Text>
                    </View>
                  ) : (
                    <Btn label={last ? t("gd_done") : t("gd_next")} onPress={() => goStep(1)} kind="main" />
                  )}
                </View>
              </View>
            </View>
          )}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** 안내 다 보기 보상: '웰디의 조선소' 자원을 받았다고 알려 준다 */
function GuideReward() {
  const { t } = useTranslation();
  const r = useGuideReward();
  if (!r) return null;
  const parts = Object.entries(r)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${t(k === "tech" ? "gm_tech" : k === "rods" ? "gm_rods" : "gm_steel")} ${n}`)
    .join(", ");
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 950, elevation: 30, alignItems: "center", justifyContent: "center" }]} pointerEvents="box-none">
      <View style={[styles.bubble, { position: "relative", width: 320, alignItems: "center" }]}>
        <Text style={{ fontSize: 40 }}>🎉</Text>
        <Text style={[styles.text, { flex: 0, textAlign: "center", fontWeight: "700" }]}>{t("gd_rewardTitle")}</Text>
        <Text style={[styles.small, { textAlign: "center" }]}>{t("gd_rewardBody", { name: t("gm_title"), what: parts })}</Text>
        <Btn label={t("gd_rewardOk")} onPress={clearGuideReward} kind="main" />
      </View>
    </View>
  );
}

function Btn({ label, onPress, kind }: { label: string; onPress: () => void; kind: "main" | "soft" }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.btn, kind === "main" ? styles.btnMain : styles.btnSoft, pressed && { opacity: 0.7 }]}
    >
      <Text style={[styles.btnText, kind === "main" ? { color: "#fff" } : { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dim: { position: "absolute", backgroundColor: DIM },
  ring: { position: "absolute", borderWidth: 3, borderColor: "#FFD166", borderRadius: radius.md, shadowColor: "#FFD166", shadowOpacity: 0.8, shadowRadius: 10 },
  bubble: {
    position: "absolute",
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: space.md,
    gap: space.sm,
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  row: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  face: { width: 52, height: 52, borderRadius: 26, backgroundColor: "#2c3d68", overflow: "hidden", alignItems: "center" },
  faceImg: { width: 56, height: 56 * (364 / 240), marginTop: -1 },
  speaker: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#eef1f7", alignItems: "center", justifyContent: "center" },
  text: { flex: 1, color: "#1a2033", fontSize: font.body, lineHeight: font.body * 1.45 },
  progress: { flexDirection: "row", alignItems: "center", gap: space.sm },
  foot: { flexDirection: "row", alignItems: "center", gap: space.sm },
  footRight: { flexDirection: "row", alignItems: "center", gap: space.xs, marginLeft: "auto" },
  dots: { flexDirection: "row", gap: 4, flexShrink: 1, flexWrap: "wrap" },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#dfe3ec" },
  dotOn: { backgroundColor: "#3BA7FF" },
  count: { color: "#5b6478", fontSize: font.min },
  stopRow: { flexDirection: "row", gap: space.sm },
  stopBtn: { minHeight: 40, justifyContent: "center", paddingHorizontal: 4 },
  stopText: { color: "#5b6478", fontSize: font.sub, textDecorationLine: "underline" },
  btn: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  btnMain: { backgroundColor: "#1E2A4A" },
  btnSoft: { backgroundColor: "#eef1f7" },
  btnText: { fontSize: font.sub, fontWeight: "700" },
  tryTag: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#FF8A3D", borderRadius: radius.md, paddingHorizontal: 12, minHeight: 40 },
  tryText: { color: "#3a1500", fontWeight: "800", fontSize: font.sub },
  small: { color: "#5b6478", fontSize: font.min },
  wakeBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: 14, minHeight: 42 },
  wakeText: { color: colors.onPrimary, fontWeight: "800", fontSize: font.sub },
  newTag: { flexDirection: "row", alignItems: "center", gap: 3, alignSelf: "flex-start", backgroundColor: "#FF5A5F", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  newText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  sampleBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: "#2F9E6B", borderRadius: radius.md, paddingHorizontal: 14, minHeight: 42 },
  wakeDone: { color: colors.success, fontWeight: "700", fontSize: font.sub },
});
