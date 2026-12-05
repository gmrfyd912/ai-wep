import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { LessonQuizRetryCard } from "@/components/LessonQuizRetryCard";
import { Body, EmptyView, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { getLessonNotes, getLessonSummaries, type LessonNoteRow, type LessonSummaryRow } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";

/** 수업 요약 목록: 교육생은 받은 것, 교사는 아직 안 보낸 것도 */
export default function LessonSummaries() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [rows, setRows] = useState<LessonSummaryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [notes, setNotes] = useState<LessonNoteRow[]>([]);
  const teach = user?.role === "teacher" || user?.role === "admin";

  const load = useCallback(() => {
    setFailed(false);
    getLessonSummaries()
      .then((r) => setRows(r.summaries))
      .catch(() => setFailed(true));
    getLessonNotes(i18n.language)
      .then((r) => setNotes(r.notes))
      .catch(() => null);
  }, [i18n.language]);
  useFocusEffect(load);
  useRoleGuide("summaries", rows !== null);

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!rows) return <Screen><LoadingView /></Screen>;
  return (
    <Screen>
      <Body muted>{teach ? t("lsum_listIntroTeacher") : t("lsum_listIntro")}</Body>
      <LessonQuizRetryCard />
      {notes.length ? (
        <>
          <SectionTitle>{t("lr_notesTitle")}</SectionTitle>
          {notes.slice(0, 5).map((n) => (
            <ListRow
              key={n.id}
              icon="chatbubble-ellipses-outline"
              title={n.title}
              desc={`${n.sent_at ? lessonDate(n.sent_at, i18n.language) : ""}${n.lesson_title ? ` · ${n.lesson_title}` : ""}`}
              onPress={() => router.push({ pathname: "/lesson-note", params: { id: n.id } })}
            />
          ))}
          <SectionTitle>{t("lsum_title")}</SectionTitle>
        </>
      ) : null}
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
