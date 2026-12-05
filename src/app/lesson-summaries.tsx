import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { LessonQuizRetryCard } from "@/components/LessonQuizRetryCard";
import { Body, EmptyView, ErrorRetry, ListRow, LoadingView, Screen } from "@/components/ui";
import { getLessonSummaries, type LessonSummaryRow } from "@/lib/api";
import { useSession } from "@/state/session";

/** 수업 요약 목록: 교육생은 받은 것, 교사는 아직 안 보낸 것도 */
export default function LessonSummaries() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [rows, setRows] = useState<LessonSummaryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const teach = user?.role === "teacher" || user?.role === "admin";

  const load = useCallback(() => {
    setFailed(false);
    getLessonSummaries()
      .then((r) => setRows(r.summaries))
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!rows) return <Screen><LoadingView /></Screen>;
  return (
    <Screen>
      <Body muted>{teach ? t("lsum_listIntroTeacher") : t("lsum_listIntro")}</Body>
      <LessonQuizRetryCard />
      {rows.length === 0 ? (
        <EmptyView icon="reader-outline" text={t("lsum_none")} />
      ) : (
        rows.map((r) => (
          <ListRow
            key={r.id}
            icon={r.status === "sent" ? "reader-outline" : "create-outline"}
            title={r.title || t("lsum_title")}
            desc={`${lessonDate(r.lesson_at, i18n.language)} · ${r.course_name}${r.status === "sent" ? "" : ` · ${t("lsum_draft")}`}`}
            onPress={() =>
              r.status === "sent"
                ? router.push({ pathname: "/lesson-summary", params: { id: r.id } })
                : router.push({ pathname: "/lesson-summary-edit", params: { sid: r.id } })
            }
          />
        ))
      )}
    </Screen>
  );
}
