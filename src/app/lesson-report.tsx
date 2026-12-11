import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { AppButton, Body, Card, ErrorRetry, Field, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { lessonReportDoc } from "@/lib/docs";
import { LANGUAGES } from "@/i18n";
import {
  deleteLessonNote,
  getLessonNote,
  getLessonReport,
  getLessonWeekReport,
  makeLessonReport,
  makeLessonWeekReport,
  makeReportNote,
  NetworkError,
  saveLessonNote,
  sendLessonNote,
  sendReportOx,
  type LessonNote,
  type LessonReport,
  type LessonReportTopic,
  type LessonWeekReport,
} from "@/lib/api";
import { kindKey } from "@/screens/QuizBank";
import { colors, font, radius, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useRoleGuide } from "@/lib/guide";

const ERR = ["lesson_ai_failed", "live_no_students", "lr_off", "lr_kept", "lesson_busy", "lr_note_sent", "lr_note_empty", "lr_week_few"] as const;
const langName = (code: string) => LANGUAGES.find((l) => l.code === code)?.nativeName ?? code;

/** 교사용 "헷갈린 것 보고": 표시·복습 문제·돌발 OX 에서 교육생들이 헷갈린 것을 주제로 묶어 보여 준다 */
export default function LessonReportScreen() {
  const { t, i18n } = useTranslation();
  const { lesson } = useLocalSearchParams<{ lesson: string }>();
  const [r, setR] = useState<LessonReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState("");
  const tried = useRef(false);

  const say = useCallback(
    (e: unknown) => {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      return code && (ERR as readonly string[]).includes(code) ? t(`lr_err_${code as (typeof ERR)[number]}`) : t("error_network");
    },
    [t],
  );
  const make = useCallback(async () => {
    setErr("");
    setMaking(true);
    try {
      setR(await makeLessonReport(lesson));
    } catch (e) {
      setErr(say(e));
    } finally {
      setMaking(false);
    }
  }, [lesson, say]);
  const load = useCallback(() => {
    setFailed(false);
    getLessonReport(lesson)
      .then((x) => {
        setR(x);
        // 처음 열 때: 자료가 있으면 웰디가 바로 주제로 묶는다 (한 번만)
        if (x.on && !x.made && x.evidence > 0 && !tried.current) {
          tried.current = true;
          make();
        }
      })
      .catch(() => setFailed(true));
  }, [lesson, make]);
  useEffect(load, [load]);

  useRoleGuide("report", !!r);
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!r) return <Screen><LoadingView /></Screen>;
  const s = r.sources;
  const empty = s.marks + s.quiz_students + s.ox === 0;
  return (
    <Screen>
      <Spot id="lr.head">
      <Card style={{ gap: 4 }}>
        <Text style={styles.head}>{r.title || t("lr_screenTitle")}</Text>
        <Text style={styles.meta}>{`${r.lesson_at ? lessonDate(r.lesson_at, i18n.language) : ""} · ${r.course_name}`}</Text>
        <Text style={styles.meta}>
          {t("lr_sources", { marks: s.marks, markStudents: s.mark_students, quiz: s.quiz_students, ox: s.ox, tutor: s.tutor, students: s.students })}
        </Text>
        {r.made && r.made_at ? <Text style={styles.meta}>{t("lr_madeAt", { at: lessonDate(r.made_at, i18n.language) })}</Text> : null}
      </Card>
      </Spot>
      {!r.on ? <Body muted>{t("lr_err_lr_off")}</Body> : null}
      {r.kept ? <Body muted>{t("lr_kept")}</Body> : <Body muted>{t("lr_intro")}</Body>}
      {making ? (
        <Card style={styles.row}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.meta, { flex: 1 }]}>{t("lr_making")}</Text>
        </Card>
      ) : null}
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      {r.evidence === 0 && !making ? <Body muted>{empty ? t("lr_none") : t("lr_noneGood")}</Body> : null}
      {r.thin ? <Text style={[styles.meta, { color: colors.warning }]}>{t("lr_thin")}</Text> : null}
      {r.on && !r.kept && !making && r.evidence > 0 && (!r.made || r.stale) ? (
        <Card style={styles.card}>
          {r.stale ? <Text style={styles.body}>{t("lr_stale")}</Text> : null}
          <Spot id="lr.make">
            <AppButton label={r.made ? t("lr_remake") : t("lr_make")} icon="sparkles-outline" onPress={make} />
          </Spot>
          {r.made && r.topics.some((x) => x.note?.status === "draft") ? <Text style={styles.meta}>{t("lr_remakeNote")}</Text> : null}
        </Card>
      ) : null}

      {r.topics.length ? (
        <Spot id="lr.topics" style={{ gap: space.md }}>
          {r.topics.map((tp, i) => (
            <TopicCard key={`${tp.index}-${i}`} no={i + 1} tp={tp} lesson={lesson} can={r.on && !r.kept && tp.index >= 0} say={say} onChange={load} />
          ))}
        </Spot>
      ) : null}

      {r.topics.length ? <ShareSave label={t("lr_screenTitle")} cacheKey={r.made_at ?? ""} doc={() => lessonReportDoc(r, t)} /> : null}

      {r.help.length ? (
        <Card style={styles.card}>
          <Text style={styles.head}>{t("lr_help")}</Text>
          <Text style={styles.meta}>{t("lr_helpDesc", { n: r.help_min })}</Text>
          {r.help.map((h) => (
            <Text key={h.name} style={styles.body}>{t("lr_helpRow", { name: h.name, marks: h.marks, wrong: h.wrong })}</Text>
          ))}
        </Card>
      ) : null}

      {r.on ? (
        <Spot id="lr.week">
          <WeekCard courseId={r.course_id} stamp={r.made_at} say={say} />
        </Spot>
      ) : null}
    </Screen>
  );
}

function TopicCard({ no, tp, lesson, can, say, onChange }: { no: number; tp: LessonReportTopic; lesson: string; can: boolean; say: (e: unknown) => string; onChange: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"ox" | "note" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [note, setNote] = useState<LessonNote | null>(null);
  const [ask, setAsk] = useState(false);

  const ox = async () => {
    setBusy("ox");
    setMsg(null);
    try {
      const x = await sendReportOx(lesson, tp.index);
      setMsg({ ok: true, text: t("lr_oxSent", { n: x.count, q: x.question }) });
    } catch (e) {
      setMsg({ ok: false, text: say(e) });
    } finally {
      setBusy(null);
    }
  };
  // 보충 설명: 없으면 웰디가 쓰고, 아직 안 보낸 글이 있으면 그것을 이어서 고친다
  const openNote = async () => {
    setBusy("note");
    setMsg(null);
    try {
      setNote(tp.note ? (await getLessonNote(tp.note.id, "ko")).note : (await makeReportNote(lesson, tp.index)).note);
    } catch (e) {
      setMsg({ ok: false, text: say(e) });
    } finally {
      setBusy(null);
    }
  };
  const sendNote = async () => {
    if (!note) return;
    setAsk(false);
    setBusy("note");
    try {
      await saveLessonNote(note.id, { title: note.title.trim(), body: note.body.trim() });
      await sendLessonNote(note.id);
      setNote(null);
      setMsg({ ok: true, text: t("lr_noteSent") });
      onChange();
    } catch (e) {
      setMsg({ ok: false, text: say(e) });
    } finally {
      setBusy(null);
    }
  };
  const dropNote = async () => {
    if (!note) return;
    try {
      await deleteLessonNote(note.id);
      setNote(null);
      onChange();
    } catch (e) {
      setMsg({ ok: false, text: say(e) });
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.rowTop}>
        <Text style={[styles.head, { flex: 1 }]}>{tp.index < 0 ? t("lr_other") : `${no}. ${tp.title}`}</Text>
        <Text style={styles.count}>{t("lr_topicStudents", { n: tp.students })}</Text>
      </View>
      {tp.tip ? <Text style={styles.body}>{tp.tip}</Text> : null}
      <View style={styles.chips}>
        {tp.marks.map((m, i) => (
          <Text key={`m${i}`} style={styles.chip}>{t("lr_evMarks", { n: m.count })}</Text>
        ))}
        {tp.quiz.map((q) => (
          <Text key={q.id} style={styles.chip}>{t("lr_evQuiz", { n: q.answered, ok: q.correct })}</Text>
        ))}
        {tp.ox.map((q, i) => (
          <Text key={i} style={styles.chip}>{t("lr_evOx", { n: q.answered, ok: q.correct })}</Text>
        ))}
        {tp.tutor ? <Text style={styles.chip}>{t("lr_evTutor", { n: tp.tutor })}</Text> : null}
      </View>
      {tp.lang_hint ? <Text style={[styles.meta, { color: colors.warning }]}>{t("lr_langHint", { lang: langName(tp.lang_hint) })}</Text> : null}

      <Pressable onPress={() => setOpen(!open)} style={styles.link} accessibilityRole="button">
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.primaryText} />
        <Text style={styles.linkText}>{open ? t("lr_less") : t("lr_more")}</Text>
      </Pressable>
      {open ? (
        <View style={{ gap: space.sm }}>
          {tp.marks.map((m, i) => (
            <View key={`m${i}`} style={styles.ev}>
              <Text style={styles.tag}>{t("lr_said")}</Text>
              <Text style={styles.body} selectable>{m.ko}</Text>
              <Text style={styles.meta}>{t("lr_markNames", { n: m.count, names: m.names.join(", ") })}</Text>
            </View>
          ))}
          {tp.quiz.map((q) => (
            <View key={q.id} style={styles.ev}>
              <Text style={styles.tag}>{`${t("lr_quizTag")} · ${t(kindKey[q.kind])}`}</Text>
              <Text style={styles.body} selectable>{q.question}</Text>
              <Text style={styles.meta}>{t("lr_wrongNames", { n: q.names.length, names: q.names.join(", ") })}</Text>
              {q.retry ? <Text style={styles.meta}>{t("lr_retry", { n: q.retry, ok: q.retry_correct })}</Text> : null}
            </View>
          ))}
          {tp.ox.map((q, i) => (
            <View key={`o${i}`} style={styles.ev}>
              <Text style={styles.tag}>{t("lr_oxTag")}</Text>
              <Text style={styles.body} selectable>{q.question}</Text>
              <Text style={styles.meta}>{t("lr_wrongNames", { n: q.names.length, names: q.names.join(", ") })}</Text>
            </View>
          ))}
          {tp.langs.length ? (
            <Text style={styles.meta}>{t("lr_langs", { list: tp.langs.map((l) => `${langName(l.lang)} ${l.n}`).join(", ") })}</Text>
          ) : null}
        </View>
      ) : null}

      {note ? (
        <View style={styles.noteBox}>
          <Text style={styles.meta}>{t("lr_noteIntro")}</Text>
          <Field label={t("lr_noteTitle")} value={note.title} maxLength={60} onChangeText={(x) => setNote({ ...note, title: x })} />
          <Field label={t("lr_noteBody")} value={note.body} multiline numberOfLines={6} maxLength={1200} onChangeText={(x) => setNote({ ...note, body: x })} />
          {ask ? (
            <>
              <Text style={styles.meta}>{t("lr_noteSendAsk")}</Text>
              <AppButton label={t("lr_noteSend")} icon="send-outline" onPress={sendNote} loading={busy === "note"} disabled={!!busy} />
              <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(false)} />
            </>
          ) : (
            <>
              <AppButton label={t("lr_noteSend")} icon="send-outline" onPress={() => setAsk(true)} disabled={!note.title.trim() || !note.body.trim() || !!busy} />
              <AppButton label={t("lr_noteDelete")} icon="trash-outline" variant="secondary" onPress={dropNote} disabled={!!busy} />
            </>
          )}
        </View>
      ) : can ? (
        <>
          <AppButton label={t("lr_ox")} icon="flash-outline" variant="secondary" onPress={ox} loading={busy === "ox"} disabled={!!busy} />
          {tp.note?.status === "sent" ? (
            <Text style={[styles.meta, { color: colors.success }]}>{t("lr_noteSentTag")}</Text>
          ) : (
            <AppButton
              label={tp.note ? t("lr_noteOpen") : t("lr_note")}
              icon="chatbubble-ellipses-outline"
              variant="secondary"
              onPress={openNote}
              loading={busy === "note"}
              disabled={!!busy}
            />
          )}
          {busy === "note" && !tp.note ? <Text style={styles.meta}>{t("lr_noteMaking")}</Text> : null}
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger, fontSize: 14, lineHeight: 20 }}>{msg.text}</Text> : null}
    </Card>
  );
}

/** 이 반에서 최근 7일 동안 여러 수업에 걸쳐 헷갈린 것 */
function WeekCard({ courseId, stamp, say }: { courseId: string; stamp: string | null; say: (e: unknown) => string }) {
  const { t, i18n } = useTranslation();
  const [w, setW] = useState<LessonWeekReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    getLessonWeekReport(courseId)
      .then((x) => alive && setW(x))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [courseId, stamp]); // 이 수업 보고를 새로 정리하면 모아 볼 보고 수도 바뀐다
  if (!w) return null;
  const make = async () => {
    setBusy(true);
    setErr("");
    try {
      setW(await makeLessonWeekReport(courseId));
    } catch (e) {
      setErr(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionTitle>{t("lr_week", { days: w.days })}</SectionTitle>
      <Card style={styles.card}>
        <Text style={styles.meta}>{t("lr_weekDesc", { days: w.days, n: w.lessons })}</Text>
        {w.themes.map((th, i) => (
          <View key={i} style={styles.ev}>
            <View style={styles.rowTop}>
              <Text style={[styles.sub, { flex: 1 }]}>{th.title}</Text>
              <Text style={[styles.count, th.lessons < 2 && { color: colors.muted }]}>{t("lr_weekTimes", { n: th.lessons })}</Text>
            </View>
            {th.tip ? <Text style={styles.body}>{th.tip}</Text> : null}
            {th.items.map((it, j) => (
              <Text key={j} style={styles.meta}>
                {t("lr_weekItem", { date: it.lesson_at ? lessonDate(it.lesson_at, i18n.language) : "", topic: it.topic, n: it.students })}
              </Text>
            ))}
          </View>
        ))}
        {w.lessons < 2 ? (
          <Text style={styles.meta}>{t("lr_weekFew", { n: w.lessons })}</Text>
        ) : busy ? (
          <View style={styles.row}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.meta, { flex: 1 }]}>{t("lr_weekMaking")}</Text>
          </View>
        ) : !w.made || w.stale ? (
          <>
            {w.made && w.stale ? <Text style={styles.meta}>{t("lr_weekStale")}</Text> : null}
            <AppButton label={w.made ? t("lr_weekRemake") : t("lr_weekMake")} icon="layers-outline" variant="secondary" onPress={make} />
          </>
        ) : null}
        {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  head: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  sub: { color: colors.text, fontSize: 15, fontWeight: "700" },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  count: { color: colors.primaryText, fontSize: 14, fontWeight: "800" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { color: colors.text, fontSize: 13, fontWeight: "600", backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 4, overflow: "hidden" },
  link: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 },
  linkText: { color: colors.primaryText, fontSize: 14, fontWeight: "700" },
  ev: { gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  tag: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  noteBox: { gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
});
