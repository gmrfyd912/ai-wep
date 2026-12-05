import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { MaybeSpot } from "@/components/Guide";

import { Tile, TINT } from "@/components/tiles";
import { Card } from "@/components/ui";
import { getMyAssess, getMyExamResults, getMyExams, type MyAssess, type MyExam, type MyExamResult } from "@/lib/api";
import { evalCondition, untilTime } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

/** 교육생 홈: 지금 열린 실습 평가(누르면 평가로 올리기) + 내 평가 점수 (평가 E1). 평가 항목이 없으면 안 보임 */
export function EvalHomeCard({ spot }: { spot?: string } = {}) {
  const { t } = useTranslation();
  const [d, setD] = useState<MyAssess | null>(null);
  const [exams, setExams] = useState<MyExam[]>([]);
  const [results, setResults] = useState<MyExamResult[]>([]);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getMyAssess()
        .then((r) => alive && setD(r))
        .catch(() => undefined); // 실패하면 카드만 안 보임 (홈의 다른 칸은 그대로)
      getMyExams()
        .then((r) => alive && setExams(r.exams.filter((e) => e.state === "none" || e.state === "doing")))
        .catch(() => undefined);
      // 공개된 지 3일 안의 시험 결과
      getMyExamResults()
        .then((r) => alive && setResults(r.exams.filter((e) => e.opened_at && Date.now() - new Date(e.opened_at).getTime() < 3 * 86400000)))
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []),
  );
  if (!exams.length && !results.length && (!d || (!d.open.length && !d.courses.length))) return null;
  const c = d?.courses[0];
  return (
    <MaybeSpot id={spot}>
    <Card style={styles.card}>
      <Text style={styles.title}>{t("as_home_title")}</Text>
      {exams.map((e) => (
        <Pressable
          key={e.id}
          onPress={() => router.push({ pathname: "/exam-take", params: { id: e.id } })}
          style={({ pressed }) => [styles.open, styles.exam, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Tile icon="document-text-outline" tint={TINT.navy} size={36} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name}>{t(e.state === "doing" ? "ex_home_continue" : "ex_home_take", { name: e.title })}</Text>
            <Text style={styles.small}>{t("ex_home_until", { time: untilTime(e.ends_at) })}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
      ))}
      {results.map((e) => (
        <Pressable
          key={e.id}
          onPress={() => router.push({ pathname: "/my-exam", params: { id: e.id } })}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Tile icon="ribbon-outline" tint={TINT.green} size={36} />
          <Text style={[styles.name, { flex: 1 }]}>{t("ex_home_result", { name: e.title })}</Text>
          {!e.absent ? <Text style={styles.total}>{t("as_points", { n: e.score })}</Text> : null}
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
      ))}
      {(d?.open ?? []).map((e) => {
        const left = e.tries_left ?? 0;
        return (
          <Pressable
            key={e.id}
            onPress={() => router.push({ pathname: "/student/upload", params: { eval: e.id } })}
            style={({ pressed }) => [styles.open, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
          >
            <Tile icon="ribbon-outline" tint={TINT.orange} size={36} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name}>{t("as_home_open", { name: e.item_name ?? "" })}</Text>
              <Text style={styles.small}>{evalCondition(t, e)}</Text>
              <Text style={styles.small}>{left > 0 ? t("as_up_until", { time: untilTime(e.ends_at), n: left }) : t("as_up_noTries")}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.faint} />
          </Pressable>
        );
      })}
      {c ? (
        <Pressable onPress={() => router.push("/my-assess")} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <Tile icon="podium-outline" tint={TINT.navy} size={36} />
          <Text style={[styles.name, { flex: 1 }]}>{t("as_home_mine")}</Text>
          <Text style={styles.total}>{t("as_points", { n: c.total })}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
      ) : null}
    </Card>
    </MaybeSpot>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  open: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primaryDim,
  },
  exam: { borderWidth: 1.5, borderColor: colors.primary },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 4 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13 },
  total: { color: colors.text, fontSize: font.body, fontWeight: "800" },
});
