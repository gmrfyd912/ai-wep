import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Tile, TINT } from "@/components/tiles";
import { Card } from "@/components/ui";
import { useClassCaption } from "@/lib/classCaption";
import { clock } from "@/app/lesson";
import { useLesson } from "@/lib/lesson";
import { colors, font } from "@/theme";


/**
 * '수업 모음' 큰 카드 (메뉴 정리 2단계 1222-menu4). 공부·수업 탭 맨 위.
 * 교사가 수업을 듣는 중이면 주황 + 듣는 시간, 교육생은 수업 자막이 열려 있으면 주황 + 안내.
 */
export function HubCard() {
  const { t } = useTranslation();
  const st = useLesson();
  const cap = useClassCaption();
  const live = (st.status !== "idle" && st.mode === "lesson") || !!cap;
  const desc = st.status !== "idle" && st.mode === "lesson" ? t("ls_cardLive", { time: clock(st.seconds) }) : cap ? t("cc_homeDesc") : t("hub_desc");
  return (
    <Card onPress={() => router.push("/class-hub")} style={styles.card}>
      <Tile icon="school-outline" tint={live ? TINT.orange : TINT.navy} />
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{t("hub_title")}</Text>
        <Text style={[styles.desc, live && { color: colors.primary }]}>{desc}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  desc: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
