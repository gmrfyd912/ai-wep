import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, SectionTitle } from "@/components/ui";
import { getCourseExams, makeExamPresets, type CourseExams, type ExamStatus, type ExamSummary } from "@/lib/api";
import { shortTime } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

/** 평가 관리 안 "이론 시험" 칸: 시험 목록(상태·확인 수) + 기본 3개 만들기 + 새 시험 */
export function ExamSection({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const [d, setD] = useState<CourseExams | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    getCourseExams(courseId)
      .then(setD)
      .catch(() => undefined);
  }, [courseId]);
  useFocusEffect(load);
  if (!d || d.course.id !== courseId) return null;
  const presets = async () => {
    setBusy(true);
    try {
      await makeExamPresets(courseId);
      load();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionTitle>{t("ex_section")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        {d.exams.length === 0 ? <Text style={styles.small}>{t("ex_none")}</Text> : null}
        {d.exams.map((e) => (
          <ExamLine key={e.id} e={e} canOpen={d.can_grade} />
        ))}
        {d.can_grade ? (
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {d.exams.length === 0 ? (
              <View style={{ flex: 1.3 }}>
                <AppButton label={t("ex_presets")} icon="copy-outline" disabled={busy} onPress={presets} />
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              <AppButton
                label={t("ex_new")}
                icon="add-circle-outline"
                variant="secondary"
                onPress={() => router.push({ pathname: "/assess/exam/edit", params: { course: courseId } })}
              />
            </View>
          </View>
        ) : null}
      </Card>
    </>
  );
}

export function examStateColors(s: ExamStatus): [string, string] {
  if (s === "locked") return [colors.successDim, colors.success];
  if (s === "review") return [colors.warningDim, colors.warning];
  if (s === "generating") return ["#E8F0FE", "#2F6FDB"];
  return [colors.cardAlt, colors.muted];
}

export function ExamStatePill({ s }: { s: ExamStatus }) {
  const { t } = useTranslation();
  const [bg, fg] = examStateColors(s);
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text style={[styles.pillText, { color: fg }]}>{t(`ex_status_${s}`)}</Text>
    </View>
  );
}

function ExamLine({ e, canOpen }: { e: ExamSummary; canOpen: boolean }) {
  const { t } = useTranslation();
  return (
    <Pressable
      disabled={!canOpen}
      onPress={() => router.push(`/assess/exam/${e.id}`)}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.7 }]}
      accessibilityRole={canOpen ? "button" : undefined}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ExamStatePill s={e.status} />
          <Text style={styles.name} numberOfLines={1}>{e.title}</Text>
        </View>
        <Text style={styles.small}>
          {t("ex_line_counts", { have: e.question_count, target: e.target, checked: e.checked })}
          {` · ${t("ex_line_meta", { min: e.minutes, pass: e.pass_score })}`}
        </Text>
        <Text style={styles.small}>
          {e.retake_of ? t("ex_rt_line", { n: e.targets_n ?? 0 }) : e.item_name ? t("ex_line_item", { name: e.item_name }) : t("ex_line_noItem")}
          {e.exam_at ? ` · ${shortTime(e.exam_at)}` : ""}
        </Text>
      </View>
      {canOpen ? <Ionicons name="chevron-forward" size={18} color={colors.faint} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800", flexShrink: 1 },
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "800" },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
