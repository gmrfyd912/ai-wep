import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { Spot } from "@/components/Guide";
import { MiniCard, TINT } from "@/components/tiles";
import { AppButton, Body, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { getLessonFulls, getLessons, getLessonSummaries, getPastCaptions } from "@/lib/api";
import { useClassCaption } from "@/lib/classCaption";
import { useGuide } from "@/lib/guide";
import { useMenuFlags } from "@/lib/menuFlags";
import { LessonCard } from "@/screens/TeacherBoard";
import { useSession } from "@/state/session";
import { space } from "@/theme";

/** 지난 수업 한 줄: 같은 수업의 자막·요약·정리본을 한 줄로 묶는다 */
type Row = { key: string; at: string; course: string; desc: string; go: () => void };

/**
 * 수업 모음 (메뉴 정리 2단계 1222-menu4, 박사 "추천대로" 2026-12-22).
 * ① 지금 수업 ② 지난 수업 한 목록(자막·요약·정리본을 수업마다 하나로) ③ 웰디에게 ④ (관리자) 수업 듣기 설정.
 * 교사·관리자: 지난 수업을 누르면 '수업 한 장'(정리본·받아쓴 글·요약). 교육생: 자막·요약·복습.
 */
export default function ClassHub() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const teach = user?.role === "teacher" || user?.role === "admin";
  const cap = useClassCaption();
  const isOn = useMenuFlags();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useGuide(`${user?.role ?? "x"}.classHub`, rows != null);

  const load = useCallback(() => {
    setFailed(false);
    if (teach) {
      Promise.all([getLessons(), getLessonSummaries().catch(() => ({ summaries: [] })), getLessonFulls().catch(() => ({ fulls: [] }))])
        .then(([l, s, f]) => {
          const full = new Set(f.fulls.map((x) => x.lesson_id));
          const sum = new Map(s.summaries.filter((x) => x.lesson_id).map((x) => [x.lesson_id as string, x]));
          setRows(
            l.lessons
              .filter((x) => !x.live)
              .map((x) => ({
                key: x.id,
                at: x.started_at,
                course: x.course_name,
                desc: [
                  t("ls_pastDesc", { time: clock(x.seconds), n: x.lines }),
                  [
                    full.has(x.id) ? t("hub_tagFull") : "",
                    x.summary === "sent" || sum.get(x.id)?.status === "sent" ? t("ls_tagSummarySent") : x.summary === "draft" || sum.has(x.id) ? t("ls_tagSummaryDraft") : "",
                    x.report ? t("ls_tagReport") : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ]
                  .filter(Boolean)
                  .join("\n"),
                go: () => router.push({ pathname: "/lesson-view", params: { id: x.id } }),
              })),
          );
        })
        .catch(() => setFailed(true));
      return;
    }
    Promise.all([getPastCaptions().catch(() => ({ lessons: [] })), getLessonSummaries()])
      .then(([c, s]) => {
        const m = new Map<string, { at: string; course: string; cap?: string; sum?: string; seconds?: number }>();
        for (const x of c.lessons) m.set(x.id, { at: x.started_at, course: x.course_name, cap: x.id, seconds: x.seconds });
        for (const x of s.summaries) {
          if (x.status !== "sent") continue;
          const k = x.lesson_id ?? `s:${x.id}`;
          const o = m.get(k) ?? { at: x.lesson_at ?? x.sent_at ?? "", course: x.course_name };
          m.set(k, { ...o, sum: x.id });
        }
        setRows(
          [...m.entries()]
            .sort((a, b) => (a[1].at < b[1].at ? 1 : -1))
            .map(([k, v]) => ({
              key: k,
              at: v.at,
              course: v.course,
              desc: [v.seconds ? clock(v.seconds) : "", [v.cap ? t("hub_tagCaption") : "", v.sum ? t("hub_tagSummary") : ""].filter(Boolean).join(" · ")]
                .filter(Boolean)
                .join(" · "),
              go: () => router.push({ pathname: "/lesson-one", params: { ...(v.cap ? { lesson: v.cap } : {}), ...(v.sum ? { sum: v.sum } : {}) } }),
            })),
        );
      })
      .catch(() => setFailed(true));
  }, [teach, t, i18n.language]);
  useFocusEffect(load);

  const shown = rows ? (all ? rows : rows.slice(0, 10)) : [];
  return (
    <Screen>
      {/* ① 지금 수업 */}
      <Spot id="hub.now" style={{ gap: space.sm }}>
        <SectionTitle>{t("hub_now")}</SectionTitle>
        {teach ? (
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {isOn("lesson") ? <LessonCard /> : null}
            <MiniCard icon="flash-outline" tint={TINT.orange} title={t("lo_teacherTitle").replace("⚡", "").trim()} desc={t("theory_oxDesc")} onPress={() => router.push("/live-ox")} />
          </View>
        ) : cap ? (
          <AppButton label={t("cc_open")} icon="chatbox-ellipses-outline" onPress={() => router.push("/class-caption")} />
        ) : (
          <Body muted>{t("ls_stuDesc")}</Body>
        )}
      </Spot>

      {/* ② 지난 수업 한 목록 */}
      <Spot id="hub.past" style={{ gap: space.sm }}>
        <SectionTitle>{t("hub_past")}</SectionTitle>
        {failed ? <ErrorRetry onRetry={load} /> : null}
        {!failed && !rows ? <LoadingView /> : null}
        {rows && rows.length === 0 ? <Body muted>{t("hub_none")}</Body> : null}
        {shown.map((r) => (
          <ListRow key={r.key} icon="document-text-outline" title={`${lessonDate(r.at, i18n.language)} · ${r.course}`} desc={r.desc} onPress={r.go} />
        ))}
        {rows && !all && rows.length > 10 ? <ListRow icon="chevron-down-outline" title={t("lf_listMore", { n: rows.length - 10 })} onPress={() => setAll(true)} /> : null}
      </Spot>

      {/* ③ 웰디에게 */}
      <Spot id="hub.weldy" style={{ gap: space.sm }}>
        <SectionTitle>{t("hub_weldy")}</SectionTitle>
        <ListRow icon="chatbubble-ellipses-outline" title={t("tutor_talk")} onPress={() => router.push("/tutor")} />
        <ListRow icon="trophy-outline" title={t("pq_title")} desc={t("pq_desc")} onPress={() => router.push("/popular-questions")} />
        <ListRow icon="reader-outline" title={t("hub_all")} desc={t("hub_allDesc")} onPress={() => router.push("/lesson-summaries")} />
      </Spot>

      {/* ④ 관리자만: 수업 듣기 설정 */}
      {user?.role === "admin" ? <ListRow icon="settings-outline" title={t("gd_t_lessonSet")} desc={t("lset_desc")} onPress={() => router.push("/manage/lessons")} /> : null}
    </Screen>
  );
}
