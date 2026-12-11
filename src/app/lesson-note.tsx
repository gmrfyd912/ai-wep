import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { noteDoc } from "@/lib/docs";
import { getLessonNote, type LessonNote } from "@/lib/api";
import { colors, font } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/** 선생님이 보낸 보충 설명 보기 (교육생, 내 언어로) */
export default function LessonNoteScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [n, setN] = useState<LessonNote | null>(null);
  const [failed, setFailed] = useState(false);
  const [orig, setOrig] = useState(false);
  const lang = orig ? "ko" : i18n.language;

  const load = useCallback(() => {
    setFailed(false);
    setN(null);
    getLessonNote(id, lang)
      .then((r) => setN(r.note))
      .catch(() => setFailed(true));
  }, [id, lang]);
  useEffect(load, [load]);

  useRoleGuide("note", !!n);
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!n) return <Screen><LoadingView label={i18n.language !== "ko" && !orig ? t("lsum_translating") : undefined} /></Screen>;
  return (
    <Screen>
      <Card style={{ gap: 4 }}>
        <Text style={styles.title} selectable>{n.title}</Text>
        <Text style={styles.meta}>{`${n.sent_at ? lessonDate(n.sent_at, i18n.language) : ""} · ${n.course_name}`}</Text>
        {n.lesson_title ? <Text style={styles.meta}>{t("lr_noteLesson", { title: n.lesson_title })}</Text> : null}
        {n.translated ? <Text style={styles.meta}>{t("lsum_translated")}</Text> : null}
      </Card>
      <Card>
        <Text style={styles.body} selectable>{n.body}</Text>
      </Card>
      <ShareSave label={n.title} cacheKey={lang} doc={() => noteDoc(n, t)} />
      {i18n.language !== "ko" ? (
        <AppButton label={orig ? t("lsum_showMine") : t("lsum_showKo")} icon="language-outline" variant="secondary" onPress={() => setOrig(!orig)} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  body: { color: colors.text, fontSize: 17, lineHeight: 27 },
});
