import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { AppButton, Card, Chips, DangerZone, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { lessonTextDoc } from "@/lib/docs";
import { deleteLesson, fixMeetingLine, getLesson, getLessonMarks, getLessonSummaries, replaceMeetingWord, type Lesson, type LessonLine, type LessonMark, type LessonSummaryRow } from "@/lib/api";
import { FixableLine, PickBar, pickedText, useMeetingWords, useWordPick, WordFixSheet } from "@/components/WordFix";
import { useSession } from "@/state/session";
import { colors, font, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useRoleGuide } from "@/lib/guide";
import { LessonFullPanel, useFullTabs } from "@/components/LessonFull";

/** 지난 수업 받아쓴 글 보기 (교사) */
export default function LessonView() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<{ lesson: Lesson; lines: LessonLine[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState("");
  // 정리본 / 받아쓴 글 두 칸 (박사 2026-12-22, 회의처럼)
  // 수업 한 장 (메뉴 정리 2단계 1222-menu4): 정리본 · 받아쓴 글 · 요약 세 칸
  const [tab, setTab] = useState<"full" | "text" | "sum">("full");
  const tabs = [...useFullTabs(), { value: "sum" as const, label: t("hub_tagSummary") }];
  const [sum, setSum] = useState<LessonSummaryRow | null | undefined>(undefined);
  const [marks, setMarks] = useState<{ marks: LessonMark[]; students: number } | null>(null);
  // 틀린 말 고치기 (박사 2026-12-22): 그 수업을 시작한 교사만, 수업이 끝난 뒤
  const { user } = useSession();
  const book = useMeetingWords();
  const wp = useWordPick();
  const [edits, setEdits] = useState(0); // 고친 횟수 (글로 내보내기를 새로 만들게)
  const setLines = (lines: LessonLine[]) => {
    setD((x) => (x ? { ...x, lines } : x));
    setEdits((n) => n + 1);
  };

  const load = () => {
    setFailed(false);
    getLesson(id).then(setD).catch(() => setFailed(true));
    getLessonMarks(id).then(setMarks).catch(() => null); // 교육생이 자막에서 "모르겠어요"를 누른 부분
    getLessonSummaries()
      .then((r) => setSum(r.summaries.find((x) => x.lesson_id === id) ?? null))
      .catch(() => setSum(null));
  };
  useEffect(load, [id]);

  const remove = async () => {
    try {
      await deleteLesson(id);
      router.back();
    } catch {
      setErr(t("error_network"));
    }
  };

  useRoleGuide("lessonView", !!d);
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const canFix = !d.lesson.live && !!user && d.lesson.teacher_id === user.id;
  return (
    <Screen
      footer={
        tab === "text" && wp.pick && !wp.fixing ? (
          <PickBar word={pickedText(d.lines.find((x) => x.seq === wp.pick!.line.seq) ?? wp.pick.line, wp.pick.from, wp.pick.to)} onFix={wp.open} onCancel={wp.clear} />
        ) : undefined
      }
    >
      <Spot id="lv.head">
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{d.lesson.course_name}</Text>
        <Text style={styles.meta}>{lessonDate(d.lesson.started_at, i18n.language)}</Text>
        <Text style={styles.meta}>{t("ls_pastDesc", { time: clock(d.lesson.seconds), n: d.lines.length })}</Text>
      </Card>
      </Spot>
      <Spot id="lv.full">
        <Chips options={tabs} value={tab} onChange={setTab} />
      </Spot>
      {tab === "full" ? <LessonFullPanel lessonId={id} live={d.lesson.live} lines={d.lines.length} /> : null}
      {tab === "sum" ? (
        <Card style={{ gap: space.sm }}>
          {sum ? (
            <>
              <Text style={styles.speaker}>{sum.title}</Text>
              <Text style={styles.meta}>{sum.status === "sent" ? t("ls_tagSummarySent") : t("ls_tagSummaryDraft")}</Text>
              <AppButton label={t("hub_tagSummary")} icon="reader-outline" onPress={() => router.push({ pathname: "/lesson-summary", params: { id: sum.id } })} />
              <AppButton label={t("lsum_edit")} icon="create-outline" variant="secondary" onPress={() => router.push({ pathname: "/lesson-summary-edit", params: { sid: sum.id } })} />
            </>
          ) : sum === null ? (
            <>
              <Text style={styles.meta}>{t("hub_noSummary")}</Text>
              {!d.lesson.live && d.lines.length >= 3 ? (
                <AppButton label={t("lsum_open")} icon="sparkles-outline" onPress={() => router.push({ pathname: "/lesson-summary-edit", params: { lesson: id } })} />
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}
      {tab === "text" && !d.lesson.live && d.lines.length ? (
        <ShareSave label={t("sh_lessonText")} cacheKey={`${d.lines.length}|${edits}`} doc={() => lessonTextDoc(d.lesson, d.lines, marks?.marks ?? [], t)} />
      ) : null}
      {tab === "text" && marks && marks.marks.length > 0 ? (
        <Spot id="lv.marks">
        <Card style={{ gap: space.sm }}>
          <Text style={styles.speaker}>{t("ls_marksTitle")}</Text>
          <Text style={styles.meta}>{t("ls_marksDesc", { n: marks.students })}</Text>
          {marks.marks.slice(0, 20).map((m, i) => (
            <View key={i} style={styles.row}>
              <Text style={styles.time}>{clock(m.at_s)}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.speaker}>{t("ls_marksCount", { n: m.count })}</Text>
                <Text style={styles.line} selectable>{m.ko}</Text>
              </View>
            </View>
          ))}
        </Card>
        </Spot>
      ) : null}
      {tab !== "text" ? null : d.lines.length === 0 ? (
        <EmptyView icon="document-text-outline" text={t("ls_viewNone")} />
      ) : (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.meta}>{t("ls_viewLegend")}</Text>
          {canFix ? <Text style={styles.meta}>{t("wf_hint")}</Text> : null}
          {d.lines.map((l, i) => {
            const turn = l.speaker && l.speaker !== d.lines[i - 1]?.speaker;
            return (
              <View key={l.seq} style={styles.row}>
                <Text style={styles.time}>{clock(l.at_s)}</Text>
                <View style={{ flex: 1 }}>
                  {turn ? <Text style={styles.speaker}>{t("ls_speaker", { n: l.speaker })}</Text> : null}
                  {canFix ? (
                    <FixableLine
                      line={l}
                      book={book.words}
                      style={styles.line}
                      onFix={(from, to) => wp.onFix(l, from, to)}
                      onPick={(from, to) => wp.onPick(l, from, to)}
                      pickFrom={wp.shade?.line.seq === l.seq ? wp.shade.from : -1}
                      pickTo={wp.shade?.line.seq === l.seq ? wp.shade.to : -1}
                    />
                  ) : (
                    <Text style={styles.line} selectable>{l.text}</Text>
                  )}
                </View>
              </View>
            );
          })}
        </Card>
      )}
      {canFix ? (
        <WordFixSheet
          kind="lesson"
          meetingId={id}
          target={wp.fixing}
          context={(seq) => {
            const i = d.lines.findIndex((x) => x.seq === seq);
            return { before: d.lines.slice(Math.max(0, i - 2), i).map((x) => x.text), after: d.lines.slice(i + 1, i + 3).map((x) => x.text) };
          }}
          onApply={async (l, text, heard, fixed) => {
            try {
              const r2 = await fixMeetingLine(id, { seq: l.seq, at_s: l.at_s, speaker: l.speaker, text, heard, fixed });
              book.add(heard, fixed);
              setLines(d.lines.map((x) => (x.seq === l.seq ? { ...x, ...r2 } : x)));
              return true;
            } catch {
              return false;
            }
          }}
          onRestore={async (l) => {
            try {
              const r2 = await fixMeetingLine(id, { seq: l.seq, restore: true });
              setLines(d.lines.map((x) => (x.seq === l.seq ? { ...x, ...r2 } : x)));
              return true;
            } catch {
              return false;
            }
          }}
          countOthers={(heard, seq) => d.lines.reduce((n, x) => n + (x.seq === seq ? 0 : x.text.split(heard).length - 1), 0)}
          onReplaceAll={async (heard, fixed) => {
            try {
              const r2 = await replaceMeetingWord(id, heard, fixed);
              setLines((await getLesson(id)).lines);
              return r2.changed;
            } catch {
              return null;
            }
          }}
          onClose={wp.close}
        />
      ) : null}
      {!d.lesson.live ? (
        <Spot id="lv.report">
          <AppButton label={t("lr_open")} icon="help-buoy-outline" variant="secondary" onPress={() => router.push({ pathname: "/lesson-report", params: { lesson: id } })} />
        </Spot>
      ) : null}
      {!d.lesson.live && d.lines.length >= 3 ? (
        <Spot id="lv.summary">
        <AppButton label={t("lsum_open")} icon="sparkles-outline" onPress={() => router.push({ pathname: "/lesson-summary-edit", params: { lesson: id } })} />
        </Spot>
      ) : null}
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      <DangerZone>
        {ask ? (
          <>
            <Text style={styles.meta}>{t("ls_deleteAsk")}</Text>
            <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="danger" onPress={remove} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(false)} />
          </>
        ) : (
          <AppButton label={t("ls_delete")} icon="trash-outline" variant="secondary" onPress={() => setAsk(true)} />
        )}
      </DangerZone>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: "row", gap: space.sm },
  time: { width: 52, color: colors.faint, fontSize: 12, lineHeight: 24, fontVariant: ["tabular-nums"] },
  speaker: { color: colors.primaryText, fontSize: 12, fontWeight: "700" },
  line: { color: colors.text, fontSize: 16, lineHeight: 24 },
});
