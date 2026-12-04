import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { SummaryBody } from "@/components/SummaryBody";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getLessonSummary, type LessonSummary } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font } from "@/theme";

/** 수업 요약 보기 (내 언어로). 교사는 고치기 단추가 보인다 */
export default function LessonSummaryView() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [s, setS] = useState<LessonSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [orig, setOrig] = useState(false);
  const teach = user?.role === "teacher" || user?.role === "admin";
  const lang = orig ? "ko" : i18n.language;

  const load = useCallback(() => {
    setFailed(false);
    setS(null);
    getLessonSummary(id, lang)
      .then(setS)
      .catch(() => setFailed(true));
  }, [id, lang]);
  useEffect(load, [load]);

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!s) return <Screen><LoadingView label={i18n.language !== "ko" && !orig ? t("lsum_translating") : undefined} /></Screen>;
  return (
    <Screen>
      <Card style={{ gap: 4 }}>
        <Text style={styles.title} selectable>{s.title}</Text>
        <Text style={styles.meta}>{`${lessonDate(s.lesson_at, i18n.language)} · ${s.course_name}`}</Text>
        {s.translated ? <Text style={styles.meta}>{t("lsum_translated")}</Text> : null}
      </Card>
      <SummaryBody s={s} />
      {i18n.language !== "ko" ? (
        <AppButton label={orig ? t("lsum_showMine") : t("lsum_showKo")} icon="language-outline" variant="secondary" onPress={() => setOrig(!orig)} />
      ) : null}
      {teach ? (
        <AppButton label={t("lsum_edit")} icon="create-outline" variant="secondary" onPress={() => router.push({ pathname: "/lesson-summary-edit", params: { sid: s.id } })} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
