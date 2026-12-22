import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { MarkableText, SentenceMarkBar, useSentenceMark } from "@/components/MarkableText";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { captionDoc } from "@/lib/docs";
import { getPastCaption, type PastCaptionText } from "@/lib/api";
import { colors, font } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/** 지난 수업 자막 다시 보기: 내 언어 번역(수업 중에 남은 만큼)과 한국어 */
export default function ClassCaptionPastScreen({ lessonId, top }: { lessonId?: string; top?: ReactNode } = {}) {
  const { t, i18n } = useTranslation();
  const params = useLocalSearchParams<{ id: string }>();
  const id = lessonId ?? params.id;
  const lang = i18n.language;
  const [d, setD] = useState<PastCaptionText | null>(null);
  const [failed, setFailed] = useState(false);
  const [ko, setKo] = useState(false);
  const sm = useSentenceMark({ lesson_id: id });
  const load = useCallback(() => {
    setFailed(false);
    getPastCaption(id, lang)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id, lang]);
  useEffect(load, [load]);

  useRoleGuide("captionPast", !!d);
  if (failed) return <Screen>{top}<ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen>{top}<LoadingView /></Screen>;
  const mine = lang !== "ko";
  const showKo = !mine || ko || !d.tr;
  return (
    <Screen footer={sm.pick || sm.note ? <SentenceMarkBar m={sm} /> : undefined}>
      {top}
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{d.lesson.course_name}</Text>
        <Text style={styles.meta}>{`${lessonDate(d.lesson.started_at, lang)} · ${clock(d.lesson.seconds)}`}</Text>
      </Card>
      {d.ko || d.tr ? <ShareSave label={t("sh_caption")} doc={() => captionDoc(d, lang, t)} /> : null}
      {d.ko || d.tr ? <Text style={styles.meta}>{t("cc_markHint")}</Text> : null}
      {mine && !d.tr ? <Card><Text style={styles.meta}>{t("cc_pastNoTr")}</Text></Card> : null}
      {mine && d.tr ? (
        <Card><MarkableText text={d.tr} base={0} lang={lang} pick={sm.pick} done={sm.done} onPick={sm.choose} style={styles.body} /></Card>
      ) : null}
      {mine && d.tr ? (
        <AppButton label={ko ? t("lsum_showMine") : t("lsum_showKo")} icon="language-outline" variant="secondary" onPress={() => setKo(!ko)} />
      ) : null}
      {showKo ? (
        <Card>
          {d.ko ? (
            <MarkableText text={d.ko} base={0} lang="ko" pick={sm.pick} done={sm.done} onPick={sm.choose} style={mine ? styles.ko : styles.body} />
          ) : (
            <Text style={styles.meta}>{t("ls_viewNone")}</Text>
          )}
        </Card>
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
