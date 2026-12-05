import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { Chips, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getPopularQuestions, type PopularCat, type PopularItem } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const CATS: PopularCat[] = ["all", "theory", "practice", "app"];

/** 웰디에게 많이 한 질문: 위에 분야 탭(전체·이론·실습·앱 사용), 많이 나온 순 10개. 누르면 웰디에게 바로 물어본다. */
export default function PopularQuestions() {
  const { t, i18n } = useTranslation();
  const [tabs, setTabs] = useState<Record<PopularCat, PopularItem[]> | null>(null);
  const [err, setErr] = useState(false);
  const [cat, setCat] = useState<PopularCat>("all");

  const load = useCallback(() => {
    setErr(false);
    getPopularQuestions(i18n.language)
      .then((r) => setTabs(r.tabs))
      .catch(() => setErr(true));
  }, [i18n.language]);
  useFocusEffect(load);
  useRoleGuide("popular", !!tabs);

  const label = (c: PopularCat) => t(`pq_cat_${c}`);
  const list = tabs?.[cat] ?? [];

  return (
    <Screen>
      <Text style={styles.lead}>{t("pq_lead")}</Text>
      <Spot id="pq.tabs">
      <Chips
        options={CATS.map((c) => ({ value: c, label: tabs ? `${label(c)} ${tabs[c]?.length ?? 0}` : label(c) }))}
        value={cat}
        onChange={setCat}
      />
      </Spot>
      {err ? (
        <ErrorRetry onRetry={load} />
      ) : !tabs ? (
        <LoadingView />
      ) : !list.length ? (
        <EmptyView icon="chatbubbles-outline" text={t("pq_empty")} />
      ) : (
        <Spot id="pq.list" style={styles.card}>
          {list.map((x, i) => (
            <Pressable
              key={x.q}
              onPress={() => router.push({ pathname: "/tutor", params: { ask: x.q } })}
              style={({ pressed }) => [styles.row, i > 0 && styles.line, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
              accessibilityLabel={`${i + 1}. ${x.q}`}
            >
              <Text style={[styles.rank, i < 3 && { color: colors.primary }]}>{i + 1}</Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.q}>{x.q}</Text>
                <Text style={styles.meta}>
                  {cat === "all" ? `${label(x.cat)} · ` : ""}
                  {t("pq_times", { n: x.n })}
                </Text>
              </View>
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.primary} />
            </Pressable>
          ))}
        </Spot>
      )}
      <Text style={styles.note}>{t("pq_note")}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "#EDF0F5",
    shadowColor: "#1E2A4A",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md, paddingVertical: 12 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  rank: { width: 24, textAlign: "center", fontSize: 18, fontWeight: "800", color: colors.muted },
  q: { color: colors.text, fontSize: font.body, fontWeight: "600" },
  meta: { color: colors.muted, fontSize: 13 },
  note: { color: colors.faint, fontSize: 13, lineHeight: 18 },
});
