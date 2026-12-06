/** 보낼 사진함 띠 (약한 와이파이 대비): 홈·실습 사진 화면 위에.
 * "올릴 사진 2장 · 연결 기다리는 중" / 7일 넘으면 "아직 못 올린 사진이 있어요" / 분석 끝난 것 있으면 "분석 끝 1장". 누르면 목록 화면. */
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { isOld, pendingOf, useOutbox } from "@/lib/outbox";
import { colors, font, radius, space } from "@/theme";

export function OutboxBanner() {
  const { t } = useTranslation();
  const list = useOutbox();
  const pending = pendingOf(list);
  const done = list.filter((x) => x.state === "done");
  if (!pending.length && !done.length) return null;
  const old = pending.some(isOld);
  const problem = pending.some((x) => x.state === "problem");
  const sending = pending.some((x) => x.state === "sending");
  const tone = old || problem ? "warn" : pending.length ? "wait" : "done";
  const text = pending.length
    ? old
      ? t("ob_bannerOld", { n: pending.length })
      : problem
        ? t("ob_bannerProblem", { n: pending.length })
        : t(sending ? "ob_bannerSending" : "ob_bannerWait", { n: pending.length })
    : t("ob_bannerDone", { n: done.length });
  const bg = tone === "warn" ? colors.warningDim : tone === "wait" ? colors.primaryDim : colors.successDim;
  const fg = tone === "warn" ? colors.warning : tone === "wait" ? colors.primaryText : colors.success;
  return (
    <Pressable onPress={() => router.push("/outbox")} accessibilityRole="button" style={[styles.box, { backgroundColor: bg }]}>
      <Ionicons name={pending.length ? "cloud-upload-outline" : "cloud-done-outline"} size={22} color={fg} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: fg }]}>{text}</Text>
        {pending.length ? <Text style={styles.sub}>{t("ob_bannerSub")}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={fg} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.md },
  title: { fontSize: font.body, fontWeight: "700" },
  sub: { fontSize: font.min, color: colors.muted, marginTop: 2 },
});
