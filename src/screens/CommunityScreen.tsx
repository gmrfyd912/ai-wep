import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";

import { GalleryScreen } from "@/screens/GalleryScreen";
import { RankingScreen } from "@/screens/RankingScreen";
import { colors, font, radius, space } from "@/theme";

type Part = "gallery" | "ranking";
let lastPart: Part = "gallery"; // 다른 탭에 갔다 와도 보던 쪽 그대로

/** 모두의 작품: 갤러리와 랭킹을 한 탭에 (위쪽 두 칸 단추로 바꿈) */
export function CommunityScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  useGuide(`${user?.role ?? "x"}.community`);
  const [part, setPart] = useState<Part>(lastPart);
  const pick = (p: Part) => {
    lastPart = p;
    setPart(p);
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Spot id="community.seg" style={styles.segWrap}>
        <View style={styles.seg} accessibilityRole="tablist">
          {(["gallery", "ranking"] as const).map((p) => {
            const on = part === p;
            return (
              <Pressable key={p} onPress={() => pick(p)} accessibilityRole="tab" accessibilityState={{ selected: on }}
                style={[styles.segBtn, on && styles.segOn]}>
                <Text style={[styles.segText, on && styles.segTextOn]}>{t(p === "gallery" ? "tab_gallery" : "tab_ranking")}</Text>
              </Pressable>
            );
          })}
        </View>
      </Spot>
      <View style={{ flex: 1 }}>{part === "gallery" ? <GalleryScreen /> : <RankingScreen />}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  segWrap: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  seg: { flexDirection: "row", backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: 4 },
  segBtn: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  segOn: { backgroundColor: colors.card, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segText: { color: colors.muted, fontSize: font.body, fontWeight: "700" },
  segTextOn: { color: colors.text },
});
