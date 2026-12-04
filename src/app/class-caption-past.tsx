import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getPastCaption, type PastCaptionText } from "@/lib/api";
import { colors, font } from "@/theme";

/** 지난 수업 자막 다시 보기: 내 언어 번역(수업 중에 남은 만큼)과 한국어 */
export default function ClassCaptionPastScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const lang = i18n.language;
  const [d, setD] = useState<PastCaptionText | null>(null);
  const [failed, setFailed] = useState(false);
  const [ko, setKo] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    getPastCaption(id, lang)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id, lang]);
  useEffect(load, [load]);

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const mine = lang !== "ko";
  const showKo = !mine || ko || !d.tr;
  return (
    <Screen>
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{d.lesson.course_name}</Text>
        <Text style={styles.meta}>{`${lessonDate(d.lesson.started_at, lang)} · ${clock(d.lesson.seconds)}`}</Text>
      </Card>
      {mine && !d.tr ? <Card><Text style={styles.meta}>{t("cc_pastNoTr")}</Text></Card> : null}
      {mine && d.tr ? (
        <Card><Text style={styles.body} selectable>{d.tr}</Text></Card>
      ) : null}
      {mine && d.tr ? (
        <AppButton label={ko ? t("lsum_showMine") : t("lsum_showKo")} icon="language-outline" variant="secondary" onPress={() => setKo(!ko)} />
      ) : null}
      {showKo ? (
        <Card><Text style={mine ? styles.ko : styles.body} selectable>{d.ko || t("ls_viewNone")}</Text></Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  body: { color: colors.text, fontSize: 17, lineHeight: 27 },
  ko: { color: colors.muted, fontSize: 15, lineHeight: 23 },
});
