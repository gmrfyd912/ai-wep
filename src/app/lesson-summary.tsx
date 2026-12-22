import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { SummaryBody } from "@/components/SummaryBody";
import { Spot } from "@/components/Guide";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { summaryDoc } from "@/lib/docs";
import { getLessonSummary, getMyLessonQuiz, type LessonSummary, type MyLessonQuiz } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font } from "@/theme";

/** 수업 요약 보기 (내 언어로). 교사는 고치기 단추가 보인다 */
export default function LessonSummaryView({ summaryId, top }: { summaryId?: string; top?: ReactNode } = {}) {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ id: string }>();
  const id = summaryId ?? params.id;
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
  // 복습 문제 (교육생): 풀고 돌아오면 결과가 바로 보이게 화면에 들어올 때마다 다시 읽는다
  const [quiz, setQuiz] = useState<MyLessonQuiz | null>(null);
  useRoleGuide("summary", !!s);
  useFocusEffect(
    useCallback(() => {
      if (teach) return;
      let alive = true;
      getMyLessonQuiz(id, i18n.language)
        .then((r) => alive && setQuiz(r))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, [id, teach, i18n.language]),
  );

  if (failed) return <Screen>{top}<ErrorRetry onRetry={load} /></Screen>;
  if (!s) return <Screen>{top}<LoadingView label={i18n.language !== "ko" && !orig ? t("lsum_translating") : undefined} /></Screen>;
  return (
    <Screen>
      {top}
      <Card style={{ gap: 4 }}>
        <Text style={styles.title} selectable>{s.title}</Text>
        <Text style={styles.meta}>{`${lessonDate(s.lesson_at, i18n.language)} · ${s.course_name}`}</Text>
        {s.translated ? <Text style={styles.meta}>{t("lsum_translated")}</Text> : null}
      </Card>
      <Spot id="lsum.body">
        <SummaryBody s={s} />
      </Spot>
      <ShareSave label={t("sh_lessonSummary")} cacheKey={`${s.id}|${s.lang}`} doc={() => summaryDoc(s, t)} />
      {quiz && quiz.total > 0 ? (
        <Spot id="lsum.quiz">
        <Card style={{ gap: 8 }}>
          <Text style={styles.quizHead}>{t("lq_studentTitle", { n: quiz.total })}</Text>
          <Text style={styles.meta}>
            {quiz.done ? t("lq_studentDone", { ok: quiz.correct, n: quiz.total }) : quiz.answered ? t("lq_studentSome", { done: quiz.answered, n: quiz.total }) : t("lq_studentDesc", { n: quiz.total })}
          </Text>
          <AppButton
            label={quiz.done ? t("lq_studentReview") : quiz.answered ? t("lq_studentContinue") : t("lq_studentGo")}
            icon={quiz.done ? "eye-outline" : "pencil-outline"}
            variant={quiz.done ? "secondary" : "primary"}
            onPress={() => router.push({ pathname: "/lesson-quiz", params: { id: s.id } })}
          />
        </Card>
        </Spot>
      ) : null}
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
  quizHead: { color: colors.text, fontSize: font.body, fontWeight: "800" },
});
