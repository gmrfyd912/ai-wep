import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card } from "@/components/ui";
import { getLessonQuizRetry } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, space } from "@/theme";

/** 수업 복습 문제에서 틀린 문제가 있으면 다음 날부터 "한 번 더 풀기"를 권하는 카드 (교육생만, 없으면 안 보임) */
export function LessonQuizRetryCard() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [n, setN] = useState(0);
  const student = user?.role === "student";
  useFocusEffect(
    useCallback(() => {
      if (!student) return;
      let alive = true;
      getLessonQuizRetry(i18n.language)
        .then((r) => alive && setN(r.questions.length))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, [student, i18n.language]),
  );
  if (!student || !n) return null;
  return (
    <Card style={{ gap: space.sm }}>
      <Text style={{ color: colors.text, fontSize: font.body, fontWeight: "800" }}>{t("lq_retryCard", { n })}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>{t("lq_retryDesc")}</Text>
      <AppButton label={t("lq_retryGo")} icon="refresh-outline" onPress={() => router.push({ pathname: "/lesson-quiz", params: { retry: "1" } })} />
    </Card>
  );
}
