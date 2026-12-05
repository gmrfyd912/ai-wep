import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card, EmptyView, ErrorRetry, LoadingView } from "@/components/ui";
import { listCourseCards, type CourseCard } from "@/lib/api";
import { TeacherLine } from "@/screens/TeacherBoard";
import { colors, font, radius, space } from "@/theme";

/** 행정 관리자·시스템관리자 과정 보드: 운영 중인 과정마다 카드 한 장 (누르면 그 반 교사 보드) */
export function CourseCards({ summary = false }: { summary?: boolean }) {
  const { t } = useTranslation();
  const [cards, setCards] = useState<CourseCard[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    listCourseCards()
      .then(setCards)
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  if (failed) return <ErrorRetry onRetry={load} />;
  if (!cards) return <LoadingView />;
  if (cards.length === 0) return <EmptyView icon="school-outline" text={t("board_noCourses")} />;

  // 전체 요약: 교육생 수 합, 이번 주 분석 합, 평균 점수(과정 카드·교사 보드와 같은 계산: 분석 점수 전부의 평균, 점검 고6)
  const students = cards.reduce((a, c) => a + c.student_count, 0);
  const weekly = cards.reduce((a, c) => a + c.weekly_submissions, 0);
  const scored = cards.filter((c) => c.avg_score != null);
  const w = scored.reduce((a, c) => a + (c.scored_count ?? c.student_count), 0);
  const avg = w ? Math.round(scored.reduce((a, c) => a + (c.avg_score ?? 0) * (c.scored_count ?? c.student_count), 0) / w) : null;

  return (
    <>
      {summary ? (
        <View style={styles.hero}>
          <Text style={styles.heroTitle}>{t("st_allCourses", { n: cards.length })}</Text>
          <View style={styles.stats}>
            <HeroStat label={t("teacher_students")} value={String(students)} />
            <HeroStat label={t("staff_weeklySubmissions")} value={String(weekly)} />
            <HeroStat label={t("teacher_avgScore")} value={avg == null ? "—" : String(avg)} />
          </View>
        </View>
      ) : null}
      {cards.map((c) => (
        <Card key={c.id} onPress={() => router.push({ pathname: "/course/[id]", params: { id: c.id, name: c.name } })}>
          <View style={styles.top}>
            <Text style={styles.name}>{c.name}</Text>
            {c.pending_count ? (
              <View style={styles.pendingPill}>
                <Text style={styles.pending}>{t("board_pending", { count: c.pending_count })}</Text>
              </View>
            ) : null}
            <View style={{ flex: 1 }} />
            <Text style={styles.link}>{t("staff_openBoard")}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.primary} />
          </View>
          <View style={styles.stats}>
            <Stat label={t("teacher_students")} value={String(c.student_count)} />
            <Stat label={t("staff_weeklySubmissions")} value={String(c.weekly_submissions)} />
            <Stat label={t("teacher_avgScore")} value={c.avg_score == null ? "—" : String(c.avg_score)} />
          </View>
          <TeacherLine teachers={c.teachers} />
        </Card>
      ))}
    </>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
      <Text style={styles.heroValue}>{value}</Text>
      <Text style={styles.heroLabel} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: colors.text, fontSize: 18, fontWeight: "800" },
  pending: { color: colors.warning, fontSize: 12, fontWeight: "800" },
  pendingPill: { backgroundColor: colors.warningDim, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  hero: { backgroundColor: colors.header, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  heroTitle: { color: colors.headerText, fontSize: font.title, fontWeight: "800" },
  heroValue: { color: colors.headerText, fontSize: 22, fontWeight: "800" },
  heroLabel: { color: "#C9D2E6", fontSize: 12, textAlign: "center" },
  link: { color: colors.primaryText, fontSize: 13, fontWeight: "600" },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, alignItems: "center", backgroundColor: colors.cardAlt, borderRadius: 10, paddingVertical: space.sm },
  statValue: { color: colors.primaryText, fontSize: 20, fontWeight: "800" },
  statLabel: { color: colors.muted, fontSize: 13, textAlign: "center" },
});
