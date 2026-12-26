import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Share, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { useTranslation } from "react-i18next";

import { LessonReportCard } from "@/components/LessonReportCard";
import { BatteryTip } from "@/components/BatteryTip";
import { DiagCard } from "@/components/DiagCard";
import { VOICE } from "@/components/StudyBuddy";
import { AppButton, Body, Card, Chips, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { LANGUAGES } from "@/i18n";
import { CAPTION_PC_URL, CAPTION_URL, endLesson, getLessonConfig, getLessons, getPastLessonOx, NetworkError, sendPastLessonOx, type Lesson, type LessonConfig } from "@/lib/api";
import { cancelLessonCmd, fixLiveLine, lessonOxNow, LESSON_SUPPORTED, pauseLesson, replaceLive, resumeLesson, sendKept, startLessonListen, stopLesson, useLesson } from "@/lib/lesson";
import { LIVE_MORE, LIVE_SHOW, LiveLine, PickBar, pickedText, useMeetingWords, useWordPick, WordFixSheet } from "@/components/WordFix";
import { colors, font, radius, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useRoleGuide } from "@/lib/guide";

const NOTICE_KEY = "aiwep.lessonNotice";
const ERR = ["lesson_no_key", "lesson_stt_down", "lesson_stt_balance", "lesson_stt_auth", "lesson_off", "lesson_month_limit", "lesson_busy", "lesson_ended", "mic", "lesson_ox_short", "live_no_students", "lesson_ai_failed", "lesson_unsaved_kept"] as const;

export const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
};
export const lessonDate = (iso: string, lang: string) =>
  new Date(iso).toLocaleString(lang, { month: "short", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });

/** 수업 듣기 웰디 (교사): 시작·잠깐 멈춤·끝, 받아쓰는 글자, 지난 수업 */
export default function LessonScreen() {
  const { t, i18n } = useTranslation();
  const st = useLesson();
  const [cfg, setCfg] = useState<LessonConfig | null>(null);
  const [past, setPast] = useState<Lesson[]>([]);
  const [failed, setFailed] = useState(false);
  const [course, setCourse] = useState("");
  const [notice, setNotice] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  // 자막 주소를 카카오톡 같은 곳으로 보내거나 복사한다 (PC 에서 손으로 치지 않게)
  const sendLink = async (url: string) => {
    const link = `https://${url}`;
    try {
      if (Platform.OS === "web") {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
      } else await Share.share({ message: link });
    } catch {
      // 보내기 창을 그냥 닫은 경우
    }
  };
  const [done, setDone] = useState<Lesson | null>(null);
  const box = useRef<ScrollViewInstance | null>(null);
  // 받아쓰는 중에도 손가락으로 올려 지난 말을 볼 수 있게: 올려 보는 동안엔 맨 아래로 끌어내리지 않는다
  const [back, setBack] = useState(false);
  const backRef = useRef(false);
  const onBoxScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const b = contentOffset.y + layoutMeasurement.height < contentSize.height - 48;
    if (b !== backRef.current) {
      backRef.current = b;
      setBack(b);
    }
  };
  // 틀린 말 고치기 (박사 2026-12-22): 한 번 톡 = 파란 음영으로 고르기, 두 번 톡·꾹 누르기 = 고치기 창
  const book = useMeetingWords();
  const wp = useWordPick();
  const [more, setMore] = useState(0);
  const toLatest = () => {
    backRef.current = false;
    setBack(false);
    setMore(0);
    box.current?.scrollToEnd({ animated: true });
  };
  const lang = (VOICE[i18n.language] ?? i18n.language).slice(0, 2);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([getLessonConfig(), getLessons()])
      .then(([c, l]) => {
        setCfg(c);
        setPast(l.lessons);
        setCourse((v) => v || c.active?.course_id || c.courses[0]?.id || "");
      })
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  const say = (code: string | null | undefined) =>
    code ? ((ERR as readonly string[]).includes(code) ? t(`ls_err_${code as (typeof ERR)[number]}`) : t("error_network")) : "";
  useEffect(() => {
    if (st.error) setErr(say(st.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.error]);

  const begin = async (resume?: Lesson) => {
    setErr("");
    setDone(null);
    if (!resume && (await AsyncStorage.getItem(NOTICE_KEY)) !== "ok") return setNotice(true);
    const e = await startLessonListen(resume?.course_id ?? course, lang, resume);
    if (e) setErr(say(e));
  };
  const agree = async () => {
    await AsyncStorage.setItem(NOTICE_KEY, "ok");
    setNotice(false);
    await begin();
  };
  const finish = async () => {
    setConfirmEnd(false);
    const l = await stopLesson();
    setDone(l);
    load();
  };
  const endOld = async (l: Lesson) => {
    setErr("");
    // 휴대폰에 보관한 못 올린 문장부터 올린다 (못 올리면 끝내지 않는다)
    if (!(await sendKept(l.id))) return setErr(t("ls_err_lesson_unsaved_kept"));
    try {
      await endLesson(l.id, l.seconds);
    } catch {
      setErr(t("error_network"));
    }
    load();
  };

  // 지난 수업 복습 OX: 이 반에서 지난번에 보낸 복습 문제 가운데 OX 를 돌발 OX 로 다시 낸다
  const liveId = st.status === "live" ? st.lesson?.id : undefined;
  const [pastOx, setPastOx] = useState<{ count: number; title: string } | null>(null);
  const [pastBusy, setPastBusy] = useState(false);
  const [pastMsg, setPastMsg] = useState("");
  useEffect(() => {
    setPastOx(null);
    setPastMsg("");
    if (!liveId) return;
    let alive = true;
    getPastLessonOx(liveId)
      .then((r) => alive && setPastOx(r))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [liveId]);
  const sendPast = async () => {
    if (!liveId) return;
    setPastBusy(true);
    setPastMsg("");
    try {
      const r = await sendPastLessonOx(liveId);
      setPastMsg(t("lq_pastOxSent", { n: r.count }));
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setPastMsg(code === "live_no_students" ? t("ls_err_live_no_students") : t("error_network"));
    } finally {
      setPastBusy(false);
    }
  };

  useRoleGuide("lesson", !!cfg && st.status === "idle");
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!cfg) return <Screen><LoadingView /></Screen>;

  const busy = st.status !== "idle";
  const pick = cfg.courses.find((c) => c.id === course);
  const old = !busy && cfg.active ? cfg.active : null;
  // 최근 문장만 그린다 (회의 듣기와 같이, 문장이 많아져도 밀리지 않게)
  const shown = st.lines.slice(-(LIVE_SHOW + more));
  const hidden = st.lines.length - shown.length;

  if (busy && st.mode === "meeting")
    return (
      <Screen>
        <Card style={styles.card}>
          <Text style={styles.body}>{t("ls_meetingBusy")}</Text>
          <AppButton label={t("ls_goMeeting")} icon="people-circle-outline" variant="secondary" onPress={() => router.push("/meeting")} />
        </Card>
      </Screen>
    );

  // 수업 중: 잠깐 멈춤·수업 끝은 화면 맨 아래에 붙여 늘 보이게 (회의 듣기와 같이, 박사 2026-12-22)
  const footer = busy ? (
    confirmEnd ? (
      <>
        <Text style={styles.status}>{t("ls_endAsk")}</Text>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <AppButton label={t("ls_endNo")} variant="secondary" onPress={() => setConfirmEnd(false)} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton label={t("ls_endYes")} icon="stop-circle-outline" variant="danger" onPress={finish} />
          </View>
        </View>
      </>
    ) : (
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          {st.status === "paused" ? (
            <AppButton label={t("ls_resume")} icon="play-outline" onPress={async () => setErr(say(await resumeLesson()))} />
          ) : (
            <AppButton label={t("ls_pause")} icon="pause-outline" variant="secondary" onPress={pauseLesson} disabled={st.status !== "live" && st.status !== "reconnecting"} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <AppButton label={t("ls_end")} icon="stop-circle-outline" variant="secondary" onPress={() => setConfirmEnd(true)} disabled={st.status === "ending" || st.status === "starting"} loading={st.status === "ending"} />
        </View>
      </View>
    )
  ) : undefined;

  return (
    <Screen footer={footer}>
      {busy ? (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: st.status === "live" ? colors.danger : colors.faint }]} />
              <Text style={styles.status}>
                {st.status === "live" ? t("ls_live") : st.status === "paused" ? t("ls_paused") : st.status === "ending" ? t("ls_ending") : st.status === "starting" ? t("ls_starting") : t("ls_reconnecting")}
              </Text>
              <Text style={styles.clock}>{clock(st.seconds)}</Text>
            </View>
            <Text style={styles.meta}>{st.lesson?.course_name ?? ""}</Text>
            <View style={styles.row}>
              <Ionicons name={st.bg === "on" ? "moon-outline" : "sunny-outline"} size={16} color={colors.muted} />
              <Text style={[styles.meta, { flex: 1 }]}>{st.bg === "on" ? t("ls_bgOn") : t("ls_bgOff")}</Text>
            </View>
            {st.status === "live" || st.status === "reconnecting" ? (
              <View style={styles.row} accessibilityLabel={t("ls_level")}>
                <Ionicons name="mic-outline" size={16} color={colors.muted} />
                <View style={styles.levelTrack}>
                  <View style={[styles.levelFill, { width: `${Math.round(st.level * 100)}%`, backgroundColor: st.level < 0.25 ? colors.faint : st.level > 0.92 ? colors.danger : colors.success }]} />
                </View>
                <Text style={[styles.meta, { width: 76, textAlign: "right" }]}>
                  {st.level < 0.25 ? t("ls_levelLow") : st.level > 0.92 ? t("ls_levelHigh") : t("ls_levelOk")}
                </Text>
              </View>
            ) : null}
            {st.unsent > 20 ? <Text style={[styles.meta, { color: colors.warning }]}>{t("ls_unsent", { n: st.unsent })}</Text> : null}
          </Card>
          <BatteryTip />
          <DiagCard d={st.diag} />
          {st.caption ? (
            <Card style={styles.card}>
              <View style={styles.row}>
                <Ionicons name="tv-outline" size={18} color={colors.primary} />
                <Text style={[styles.meta, { flex: 1, fontWeight: "800", color: colors.text }]}>{t("ls_capTitle")}</Text>
                <Text style={styles.capCode} selectable>{`${st.caption.code.slice(0, 3)} ${st.caption.code.slice(3)}`}</Text>
              </View>
              <Text style={styles.meta} selectable>{t("ls_capHow", { url: CAPTION_URL })}</Text>
              <AppButton label={t("ls_capSend")} icon="share-outline" variant="secondary" onPress={() => sendLink(CAPTION_URL)} />
              <Text style={styles.meta} selectable>{t("ls_capPc", { url: CAPTION_PC_URL })}</Text>
              <AppButton label={t("ls_capSendPc")} icon="share-outline" variant="secondary" onPress={() => sendLink(CAPTION_PC_URL)} />
              {copied ? <Text style={[styles.meta, { color: colors.success }]}>{t("ls_capCopied")}</Text> : null}
              <Text style={[styles.meta, { color: st.caption.watching ? colors.success : colors.muted }]}>
                {st.caption.watching ? t("ls_capWatching") : t("ls_capIdle")}
                {st.caption.rt.length ? ` · ${t("ls_capRt", { langs: st.caption.rt.map((c) => LANGUAGES.find((l) => l.code === c)?.nativeName ?? c).join(", ") })}` : ""}
              </Text>
              {st.caption.phones > 0 ? <Text style={[styles.meta, { color: colors.success }]}>{t("ls_capPhones", { n: st.caption.phones })}</Text> : null}
              {st.caption.rt.length > 1 ? <Text style={styles.meta}>{t("ls_capWifi")}</Text> : null}
            </Card>
          ) : null}

          <Card style={styles.card}>
            <ScrollView
              ref={box}
              style={[styles.box, back && styles.boxBack]}
              nestedScrollEnabled
              onScroll={onBoxScroll}
              scrollEventThrottle={100}
              onContentSizeChange={() => !backRef.current && !wp.busy.current && box.current?.scrollToEnd({ animated: false })}
            >
              {shown.length === 0 && !st.partial ? <Text style={styles.meta}>{t("ls_waiting")}</Text> : null}
              {hidden > 0 ? (
                <AppButton label={t("mt_showEarlier", { n: hidden })} icon="arrow-up-outline" variant="secondary" onPress={() => setMore((m) => m + LIVE_MORE)} />
              ) : null}
              {shown.map((l) => (
                <LiveLine
                  key={l.seq}
                  style={styles.line}
                  line={l}
                  book={book.words}
                  onFix={wp.onFix}
                  onPick={wp.onPick}
                  pickFrom={wp.shade?.line.seq === l.seq ? wp.shade.from : -1}
                  pickTo={wp.shade?.line.seq === l.seq ? wp.shade.to : -1}
                />
              ))}
              {st.partial ? <Text style={[styles.line, { color: colors.faint }]}>{st.partial}</Text> : null}
            </ScrollView>
            {back ? <AppButton label={t("ls_toLatest")} icon="arrow-down-outline" variant="secondary" onPress={toLatest} /> : null}
            {wp.pick && !wp.fixing ? (
              <PickBar word={pickedText(st.lines.find((x) => x.seq === wp.pick!.line.seq) ?? wp.pick.line, wp.pick.from, wp.pick.to)} onFix={wp.open} onCancel={wp.clear} />
            ) : (
              <Text style={styles.meta}>{t("wf_hint")}</Text>
            )}
          </Card>
          {st.lesson ? (
            <WordFixSheet
              kind="lesson"
              meetingId={st.lesson.id}
              target={wp.fixing}
              context={(seq) => {
                const i = st.lines.findIndex((x) => x.seq === seq);
                return { before: st.lines.slice(Math.max(0, i - 2), i).map((x) => x.text), after: st.lines.slice(i + 1, i + 3).map((x) => x.text) };
              }}
              onApply={async (l, text, heard, fixed) => {
                book.add(heard, fixed);
                return fixLiveLine(l.seq, text, heard, fixed);
              }}
              onRestore={(l) => fixLiveLine(l.seq, "", "", "", true)}
              countOthers={(heard, seq) => st.lines.reduce((n, x) => n + (x.seq === seq ? 0 : x.text.split(heard).length - 1), 0)}
              onReplaceAll={async (heard, fixed) => ((await replaceLive(heard, fixed)) ? 1 : null)}
              onClose={wp.close}
            />
          ) : null}

          {st.cmd ? (
            <Card style={styles.card}>
              <Text style={styles.status}>
                {t(st.cmd.kind === "ox" ? "ls_cmdOxAsk" : "ls_cmdEndAsk", { n: Math.max(1, Math.ceil((st.cmd.until - Date.now()) / 1000)), count: st.cmd.count })}
              </Text>
              <AppButton label={t("common_cancel")} icon="close-outline" variant="secondary" onPress={cancelLessonCmd} />
            </Card>
          ) : st.ox ? (
            <Card style={styles.card}>
              <Text style={[styles.body, st.ox !== "making" && st.ox !== "sent" && { color: colors.danger }]}>
                {st.ox === "making" ? t("ls_cmdOxMaking") : st.ox === "sent" ? (st.oxCount > 1 ? t("ls_cmdOxSentN", { n: st.oxCount, q: st.oxText }) : t("ls_cmdOxSent", { q: st.oxText })) : say(st.ox)}
              </Text>
            </Card>
          ) : null}
          {st.status === "live" && !st.cmd ? <Text style={styles.meta}>{t("ls_cmdHint")}</Text> : null}

          {/* 잠깐 멈춤·수업 끝은 화면 맨 아래에 붙어 있다 (회의 듣기와 같이, 2026-12-22) */}
          {st.status === "live" ? (
            <AppButton label={t("ls_cmdOxNow")} icon="flash-outline" variant="secondary" onPress={() => lessonOxNow(1)} disabled={st.ox === "making" || !!st.cmd} />
          ) : null}
          {st.status === "live" && pastOx && pastOx.count > 0 ? (
            <>
              <AppButton label={t("lq_pastOx", { n: pastOx.count })} icon="repeat-outline" variant="secondary" onPress={sendPast} loading={pastBusy} disabled={pastBusy || st.ox === "making" || !!st.cmd} />
              <Text style={styles.meta}>{pastMsg || t("lq_pastOxHint", { title: pastOx.title })}</Text>
            </>
          ) : null}
        </>
      ) : !cfg.on ? (
        <Body muted>{t("ls_err_lesson_off")}</Body>
      ) : !LESSON_SUPPORTED ? (
        <Body muted>{t("ls_webOnly")}</Body>
      ) : notice ? (
        <Card style={styles.card}>
          <Text style={styles.status}>{t("ls_noticeTitle")}</Text>
          <Text style={styles.body}>{t("ls_notice1")}</Text>
          <Text style={styles.body}>{t("ls_notice2", { days: cfg.keep_days ?? 30 })}</Text>
          <Text style={styles.body}>{t("ls_notice3")}</Text>
          <AppButton label={t("ls_noticeOk")} icon="mic-outline" onPress={agree} />
          <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setNotice(false)} />
        </Card>
      ) : (
        <>
          <Body muted>{t("ls_intro", { days: cfg.keep_days ?? 30 })}</Body>
          {done ? (
            <Card style={styles.card} onPress={() => router.push({ pathname: "/lesson-view", params: { id: done.id } })}>
              <View style={styles.row}>
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
                <Text style={[styles.status, { flex: 1 }]}>{t("ls_saved", { time: clock(done.seconds) })}</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.faint} />
              </View>
            </Card>
          ) : null}
          {done && cfg.summary !== false && done.lines >= 3 ? (
            <AppButton label={t("lsum_make")} icon="sparkles-outline" variant="secondary" onPress={() => router.push({ pathname: "/lesson-summary-edit", params: { lesson: done.id } })} />
          ) : null}
          {old ? (
            <Card style={styles.card}>
              <Text style={styles.status}>{t("ls_oldTitle")}</Text>
              <Text style={styles.meta}>{`${old.course_name} · ${lessonDate(old.started_at, i18n.language)} · ${clock(old.seconds)}`}</Text>
              <AppButton label={t("ls_oldResume")} icon="mic-outline" onPress={() => begin(old)} />
              <AppButton label={t("ls_oldEnd")} variant="secondary" onPress={() => endOld(old)} />
            </Card>
          ) : cfg.courses.length === 0 ? (
            <Body muted>{t("ls_noCourse")}</Body>
          ) : (
            <>
              {cfg.courses.length > 1 ? (
                <Chips options={cfg.courses.map((c) => ({ value: c.id, label: c.name }))} value={course} onChange={setCourse} />
              ) : null}
              {pick && pick.left_s != null ? (
                <Text style={styles.meta}>{t("ls_left", { name: pick.name, h: Math.floor(pick.left_s / 3600), m: Math.floor((pick.left_s % 3600) / 60) })}</Text>
              ) : null}
              <Spot id="ls.start">
                <AppButton label={t("ls_start")} icon="mic-outline" onPress={() => begin()} disabled={!pick} />
              </Spot>
            </>
          )}
        </>
      )}
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}

      {!busy && cfg.can ? (
        <>
          {cfg.report !== false && course ? (
            <Spot id="ls.report">
              <LessonReportCard courseId={course} />
            </Spot>
          ) : null}
          <Spot id="ls.past">
            <SectionTitle>{t("ls_past")}</SectionTitle>
          </Spot>
          {past.filter((l) => !l.live && l.id !== old?.id).length === 0 ? (
            <Text style={styles.meta}>{t("ls_pastNone")}</Text>
          ) : (
            past
              .filter((l) => !l.live && l.id !== old?.id)
              .map((l) => (
                <ListRow
                  key={l.id}
                  icon="document-text-outline"
                  title={`${lessonDate(l.started_at, i18n.language)} · ${l.course_name}`}
                  desc={[
                    t("ls_pastDesc", { time: clock(l.seconds), n: l.lines }),
                    [l.summary === "sent" ? t("ls_tagSummarySent") : l.summary === "draft" ? t("ls_tagSummaryDraft") : "", l.report ? t("ls_tagReport") : ""].filter(Boolean).join(" · "),
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  onPress={() => router.push({ pathname: "/lesson-view", params: { id: l.id } })}
                />
              ))
          )}
          <Text style={styles.meta}>{t("ls_keep", { days: cfg.keep_days ?? 30 })}</Text>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dot: { width: 12, height: 12, borderRadius: radius.md },
  status: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  clock: { marginLeft: "auto", color: colors.text, fontSize: 22, fontWeight: "800", fontVariant: ["tabular-nums"] },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  box: { height: 260 },
  boxBack: { borderWidth: 2, borderColor: colors.warning, borderRadius: radius.md },
  capCode: { fontSize: 24, fontWeight: "800", letterSpacing: 2, color: colors.text },
  levelTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.cardAlt, overflow: "hidden" },
  levelFill: { height: 10, borderRadius: 5 },
  line: { color: colors.text, fontSize: 16, lineHeight: 24, marginBottom: 6 },
});
