import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getMyAssess, type MyAssess } from "@/lib/api";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 교육생: 내 평가 점수 (교사가 확정한 점수만, 반영 점수 = 점수 × 가중치 ÷ 100) */
export default function MyAssessScreen() {
  const { t } = useTranslation();
  const [d, setD] = useState<MyAssess | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    getMyAssess()
      .then(setD)
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  if (!d.courses.length) return <Screen><EmptyView icon="podium-outline" text={t("as_my_empty")} /></Screen>;
  return (
    <Screen>
      {d.courses.map((c) => (
        <Card key={c.course.id} style={{ gap: space.sm }}>
          <Text style={styles.title}>{c.course.name}</Text>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{t("as_total")}</Text>
            <Text style={styles.total}>{t("as_points", { n: c.total })}</Text>
            <Text style={styles.small}>{t("as_of", { n: c.weight_sum })}</Text>
          </View>
          <View style={[styles.row, styles.head]}>
            <Text style={[styles.hcell, { flex: 1 }]}>{t("as_col_item")}</Text>
            <Text style={[styles.hcell, styles.num]}>{t("as_col_weight")}</Text>
            <Text style={[styles.hcell, styles.num]}>{t("as_col_score")}</Text>
            <Text style={[styles.hcell, styles.num]}>{t("as_col_applied")}</Text>
          </View>
          {c.items.map((i) => (
            <View key={i.id} style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{i.name}</Text>
                <Text style={styles.small}>{t(i.kind === "theory" ? "as_kind_theory" : "as_kind_practice")}</Text>
              </View>
              <Text style={[styles.cell, styles.num]}>{i.weight}</Text>
              {i.score != null ? (
                <Text style={[styles.cell, styles.num, { color: scoreColor(i.score), fontWeight: "800" }]}>{i.score}</Text>
              ) : i.waiting ? (
                <View style={[styles.num, styles.waitPill]}>
                  <Text style={styles.waitText}>{t("as_waiting")}</Text>
                </View>
              ) : (
                <Text style={[styles.cell, styles.num, { color: colors.faint }]}>—</Text>
              )}
              <Text style={[styles.cell, styles.num]}>{i.applied ?? "—"}</Text>
            </View>
          ))}
          <View style={styles.legend}>
            <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
            <Text style={[styles.small, { flex: 1 }]}>{t("as_my_legend")}</Text>
          </View>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  totalRow: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  totalLabel: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  total: { color: colors.text, fontSize: 28, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  head: { borderTopWidth: 0, paddingVertical: 4 },
  hcell: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  cell: { color: colors.text, fontSize: font.body },
  num: { width: 64, textAlign: "right" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  small: { color: colors.muted, fontSize: 13 },
  waitPill: { backgroundColor: colors.warningDim, borderRadius: radius.md, paddingVertical: 2, alignItems: "center" },
  waitText: { color: colors.warning, fontSize: 12, fontWeight: "700" },
  legend: { flexDirection: "row", gap: 6, alignItems: "flex-start", marginTop: space.xs },
});
