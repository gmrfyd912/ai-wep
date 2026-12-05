import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { AppButton, Card } from "@/components/ui";
import { getLessonReportCard, type LessonReportCard as CardData } from "@/lib/api";
import { colors, font, space } from "@/theme";

/** 교사 수업 듣기 화면, 수업을 시작하기 전: 이 반의 지난 수업에서 교육생들이 헷갈린 것 (없으면 안 보임) */
export function LessonReportCard({ courseId }: { courseId: string }) {
  const { t, i18n } = useTranslation();
  const [card, setCard] = useState<CardData>(null);
  useFocusEffect(
    useCallback(() => {
      setCard(null);
      if (!courseId) return;
      let alive = true;
      getLessonReportCard(courseId)
        .then((r) => alive && setCard(r.card))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, [courseId]),
  );
  if (!card) return null;
  return (
    <Card style={{ gap: space.sm }}>
      <Text style={{ color: colors.text, fontSize: font.body, fontWeight: "800" }}>{t("lr_cardTitle")}</Text>
      {card.lesson_at ? <Text style={{ color: colors.muted, fontSize: 13 }}>{lessonDate(card.lesson_at, i18n.language)}</Text> : null}
      {card.made ? (
        card.topics.map((x, i) => (
          <Text key={i} style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>{`${i + 1}. ${x}`}</Text>
        ))
      ) : (
        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>{t("lr_cardNew")}</Text>
      )}
      <AppButton
        label={card.made ? t("lr_cardOpen") : t("lr_cardMake")}
        icon="help-buoy-outline"
        variant="secondary"
        onPress={() => router.push({ pathname: "/lesson-report", params: { lesson: card.lesson_id } })}
      />
    </Card>
  );
}
