import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { hasSections, parseOpinion, type OpinionKey } from "@/lib/opinion";
import { colors, font, radius, space } from "@/theme";

const TONE: Record<Exclude<OpinionKey, "">, { icon: keyof typeof Ionicons.glyphMap; fg: string; bg: string }> = {
  summary: { icon: "ribbon-outline", fg: colors.primaryText, bg: colors.primaryDim },
  strengths: { icon: "thumbs-up-outline", fg: colors.success, bg: colors.successDim },
  improve: { icon: "construct-outline", fg: colors.warning, bg: colors.warningDim },
  career: { icon: "compass-outline", fg: "#2C5DAA", bg: "#E8F0FB" },
};

/** 최종 의견을 칸별 카드로: 한 줄 요약(크게) · 강점(초록) · 보완할 점(주황) · 추천 진로 방향(파랑), 줄마다 • */
export function FinalOpinionView({ text }: { text: string }) {
  const { t } = useTranslation();
  const secs = parseOpinion(text);
  if (!hasSections(secs)) return <Text style={styles.plain}>{text}</Text>;
  return (
    <View style={{ gap: space.sm }}>
      {secs.map((s, n) => {
        if (!s.key) return <Text key={n} style={styles.plain}>{s.lines.join("\n")}</Text>;
        const tone = TONE[s.key];
        const summary = s.key === "summary";
        return (
          <View key={n} style={[styles.sec, { backgroundColor: tone.bg, borderLeftColor: tone.fg }]}>
            <View style={styles.head}>
              <Ionicons name={tone.icon} size={16} color={tone.fg} />
              <Text style={[styles.label, { color: tone.fg }]}>{t(`fin_sec_${s.key}`)}</Text>
            </View>
            {s.lines.map((l, i) =>
              summary ? (
                <Text key={i} style={styles.summary}>{l}</Text>
              ) : (
                <View key={i} style={styles.bulletRow}>
                  <Text style={[styles.dot, { color: tone.fg }]}>•</Text>
                  <Text style={styles.line}>{l}</Text>
                </View>
              ),
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  plain: { color: colors.text, fontSize: font.body, lineHeight: 22 },
  sec: { gap: 4, padding: space.sm, paddingLeft: space.sm + 2, borderRadius: radius.md, borderLeftWidth: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 },
  label: { fontSize: 13, fontWeight: "900" },
  summary: { color: colors.text, fontSize: font.body + 1, lineHeight: 23, fontWeight: "800" },
  bulletRow: { flexDirection: "row", gap: 6 },
  dot: { fontSize: font.body, lineHeight: 22, fontWeight: "900" },
  line: { flex: 1, color: colors.text, fontSize: font.body, lineHeight: 22 },
});
