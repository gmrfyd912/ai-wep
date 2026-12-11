import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { myAssessDoc } from "@/lib/docs";
import { useSession } from "@/state/session";
import { getMyAssess, getMyExamResults, type MyAssess, type MyExamResult } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 교육생: 내 평가 점수 (교사가 확정한 점수만, 반영 점수 = 점수 × 가중치 ÷ 100) */
export default function MyAssessScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [d, setD] = useState<MyAssess | null>(null);
  const [failed, setFailed] = useState(false);
  const [exams, setExams] = useState<MyExamResult[]>([]);
  const load = useCallback(() => {
    setFailed(false);
    getMyAssess()
      .then(setD)
      .catch(() => setFailed(true));
    getMyExamResults()
      .then((r) => setExams(r.exams))
      .catch(() => undefined);
  }, []);
  useFocusEffect(load);
  useRoleGuide("myAssess", !!d);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  if (!d.courses.length && !exams.length) return <Screen><EmptyView icon="podium-outline" text={t("as_my_empty")} /></Screen>;
  return (
    <Screen>
      <ShareSave label={t("sh_myAssess")} cacheKey={`${exams.length}|${d.courses.map((c) => c.total).join(",")}`} doc={() => myAssessDoc(d, exams, t, user?.name)} />
      {exams.length ? (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.title}>{t("ex_my_title")}</Text>
          {exams.map((e) => (
            <Pressable
              key={e.id}
              onPress={() => router.push({ pathname: "/my-exam", params: { id: e.id } })}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{e.title}</Text>
                <Text style={styles.small}>{e.absent ? t("ex_scores_absent") : t("ex_my_pass", { n: e.pass_score })}</Text>
              </View>
              {!e.absent ? (
                <>
                  <Text style={[styles.pill, { color: e.passed ? colors.success : colors.danger, backgroundColor: e.passed ? colors.successDim : colors.dangerDim }]}>
                    {t(e.passed ? "ex_my_passed" : "ex_my_failed")}
                  </Text>
                  <Text style={[styles.cell, styles.num, { color: scoreColor(e.score ?? 0), fontWeight: "800" }]}>{e.score}</Text>
                </>
              ) : null}
              <Ionicons name="chevron-forward" size={18} color={colors.faint} />
            </Pressable>
          ))}
        </Card>
      ) : null}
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
  pill: { fontSize: 12, fontWeight: "800", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  legend: { flexDirection: "row", gap: 6, alignItems: "flex-start", marginTop: space.xs },
});
