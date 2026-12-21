import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { BatteryTip } from "@/components/BatteryTip";
import { DiagCard } from "@/components/DiagCard";
import { VOICE } from "@/components/StudyBuddy";
import { AppButton, Body, Card, ErrorRetry, Field, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { endLesson, getMeetingConfig, getMeetings, saveMeetingInfo, type Meeting, type MeetingConfig, type MeetingInfo } from "@/lib/api";
import { cancelLessonCmd, fixLiveLine, LESSON_SUPPORTED, pauseLesson, replaceLive, resumeLesson, sendKept, setMeetingInfo, startMeetingListen, stopLesson, useLesson } from "@/lib/lesson";
import type { LessonLine } from "@/lib/api";
import { FixableLine, useMeetingWords, WordFixSheet, type FixTarget } from "@/components/WordFix";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const NOTICE_KEY = "aiwep.meetingNotice";
const ERR: Record<string, string> = {
  lesson_no_key: "ls_err_lesson_no_key",
  lesson_stt_down: "ls_err_lesson_stt_down",
  lesson_stt_balance: "ls_err_lesson_stt_balance",
  lesson_stt_auth: "ls_err_lesson_stt_auth",
  lesson_ended: "ls_err_lesson_ended",
  mic: "ls_err_mic",
  meeting_off: "mt_err_meeting_off",
  lesson_month_limit: "mt_err_limit",
  lesson_unsaved_kept: "ls_err_lesson_unsaved_kept",
};

/** 회의 중 받아쓴 한 줄. 이미 그린 줄은 다시 그리지 않는다 (줄이 많아지면 다시 그리기가 쌓여 앱이 막혔다, 2026-12-21) */
const LIVE_SHOW = 60; // 회의 중 화면에 보여 주는 최근 문장 수 (예시)
const LIVE_MORE = 100; // '앞 내용 보기' 한 번에 더 보여 주는 수
const LiveLine = memo(function LiveLine({ line, book, onFix }: { line: LessonLine; book: ReturnType<typeof useMeetingWords>["words"]; onFix: (line: LessonLine, from: number, to: number) => void }) {
  return <FixableLine line={line} book={book} style={styles.line} onFix={(from, to) => onFix(line, from, to)} />;
});

const splitNames = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

/** 회의 정보 칸 (제목·장소·참석자): 시작 전에도, 회의 중에도 */
export function MeetingInfoForm({ value, onChange }: { value: { title: string; place: string; people: string }; onChange: (v: { title: string; place: string; people: string }) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t("mt_fTitle")} placeholder={t("mt_fTitlePh")} value={value.title} onChangeText={(x) => onChange({ ...value, title: x })} maxLength={80} />
      <Field label={t("mt_fPlace")} placeholder={t("mt_fPlacePh")} value={value.place} onChangeText={(x) => onChange({ ...value, place: x })} maxLength={60} />
      <Field label={t("mt_fPeople")} placeholder={t("mt_fPeoplePh")} value={value.people} onChangeText={(x) => onChange({ ...value, people: x })} multiline />
    </>
  );
}

const toInfo = (v: { title: string; place: string; people: string }): MeetingInfo => ({ title: v.title.trim(), place: v.place.trim(), attendees: splitNames(v.people) });
const fromMeeting = (m?: Partial<Meeting> | null) => ({ title: m?.title ?? "", place: m?.place ?? "", people: (m?.attendees ?? []).join(", ") });

/** 회의 듣기 (관리자·교사·행정 관리자): 회의 정보 → 시작·잠깐 멈춤·끝, 받아쓰는 글, 지난 회의 */
export default function MeetingScreen() {
  const { t, i18n } = useTranslation();
  const st = useLesson();
  const [cfg, setCfg] = useState<MeetingConfig | null>(null);
  const [past, setPast] = useState<Meeting[]>([]);
  const [failed, setFailed] = useState(false);
  const [info, setInfo] = useState({ title: "", place: "", people: "" });
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoMsg, setInfoMsg] = useState("");
  const [notice, setNotice] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<Meeting | null>(null);
  const lang = (VOICE[i18n.language] ?? i18n.language).slice(0, 2);
  // 회의 중 틀린 말 꾹 눌러 고치기
  const book = useMeetingWords();
  const [fixing, setFixing] = useState<FixTarget | null>(null);
  const onFix = useCallback((line: LessonLine, from: number, to: number) => setFixing({ line, from, to }), []);
  const [more, setMore] = useState(0);
  const meetingLive = st.status !== "idle" && st.mode === "meeting";
  const lessonLive = st.status !== "idle" && st.mode === "lesson";
  // 회의 듣기 화면에 처음 들어오면 웰디가 "꾹 눌러 고칠 수 있어요"를 한 번 짚어 준다
  // (시작 전에는 시작 칸의 안내 줄을, 회의 중에는 받아쓰는 칸을 짚는다. 수업 듣는 중·꺼져 있을 때는 짚을 칸이 없어 기다린다)
  useGuide("meeting.fix", !!cfg?.can && !lessonLive && (meetingLive || (cfg.on && LESSON_SUPPORTED && !notice)));

  // 받아쓰는 중에도 손가락으로 올려 지난 말을 볼 수 있게 (올려 보는 동안엔 맨 아래로 끌어내리지 않는다)
  const box = useRef<ScrollViewInstance | null>(null);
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
  const toLatest = () => {
    backRef.current = false;
    setBack(false);
    setMore(0);
    box.current?.scrollToEnd({ animated: true });
  };

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([getMeetingConfig(), getMeetings().catch(() => ({ meetings: [] as Meeting[] }))])
      .then(([c, m]) => {
        setCfg(c);
        setPast(m.meetings);
      })
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  const say = (code: string | null | undefined) => (code ? t((ERR[code] ?? "error_network") as "error_network") : "");
  useEffect(() => {
    if (st.error && st.mode === "meeting") setErr(say(st.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.error]);
  // 듣는 중인 회의의 정보로 칸을 채운다 (회의 중에 적기)
  const liveId = meetingLive ? st.lesson?.id : undefined;
  useEffect(() => {
    if (liveId) setInfo(fromMeeting(st.lesson as Meeting));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveId]);

  const begin = async (resume?: Meeting) => {
    setErr("");
    setDone(null);
    if (!resume && (await AsyncStorage.getItem(NOTICE_KEY)) !== "ok") return setNotice(true);
    const e = await startMeetingListen(toInfo(info), lang, resume);
    if (e) setErr(say(e));
  };
  const agree = async () => {
    await AsyncStorage.setItem(NOTICE_KEY, "ok");
    setNotice(false);
    await begin();
  };
  const saveInfo = async () => {
    const id = st.lesson?.id;
    if (!id) return;
    setInfoMsg("");
    try {
      const m = await saveMeetingInfo(id, toInfo(info));
      setMeetingInfo(m);
      setInfoMsg(t("mt_infoSaved"));
      setInfoOpen(false);
    } catch {
      setInfoMsg(t("error_network"));
    }
  };
  const finish = async () => {
    setConfirmEnd(false);
    const l = await stopLesson();
    setDone(l as Meeting | null);
    setInfo({ title: "", place: "", people: "" });
    load();
  };
  const endOld = async (m: Meeting) => {
    setErr("");
    // 휴대폰에 보관한 못 올린 문장부터 올린다 (못 올리면 끝내지 않는다: 끝내면 더 올릴 수 없다)
    if (!(await sendKept(m.id))) return setErr(t("ls_err_lesson_unsaved_kept"));
    try {
      await endLesson(m.id, m.seconds);
    } catch {
      setErr(t("error_network"));
    }
    load();
  };

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!cfg) return <Screen><LoadingView /></Screen>;
  if (!cfg.can) return <Screen><Body muted>{t("mt_err_meeting_off")}</Body></Screen>;

  const old = st.status === "idle" && cfg.active ? cfg.active : null;
  const shown = st.lines.slice(-(LIVE_SHOW + more));
  const hidden = st.lines.length - shown.length;

  // 회의 중: 잠깐 멈춤·회의 끝은 화면 맨 아래에 붙여 늘 보이게 (박사 2026-12-21: 아래 버튼 줄에 가려 안 눌림)
  const footer = meetingLive ? (
    confirmEnd ? (
      <>
        <Text style={styles.status}>{t("mt_endAsk")}</Text>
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
          <AppButton label={t("mt_end")} icon="stop-circle-outline" variant="secondary" onPress={() => setConfirmEnd(true)} disabled={st.status === "ending" || st.status === "starting"} loading={st.status === "ending"} />
        </View>
      </View>
    )
  ) : undefined;

  return (
    <Screen footer={footer}>
      {lessonLive ? (
        <Card style={styles.card}>
          <Text style={styles.body}>{t("mt_lessonBusy")}</Text>
          <AppButton label={t("mt_goLesson")} icon="mic-outline" variant="secondary" onPress={() => router.push("/lesson")} />
        </Card>
      ) : meetingLive ? (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: st.status === "live" ? colors.danger : colors.faint }]} />
              <Text style={styles.status}>
                {st.status === "live" ? t("ls_live") : st.status === "paused" ? t("ls_paused") : st.status === "ending" ? t("ls_ending") : st.status === "starting" ? t("ls_starting") : t("ls_reconnecting")}
              </Text>
              <Text style={styles.clock}>{clock(st.seconds)}</Text>
            </View>
            <Text style={styles.meta}>{(st.lesson as Meeting | null)?.title || t("mt_untitled")}</Text>
            <View style={styles.row}>
              <Ionicons name={st.bg === "on" ? "moon-outline" : "sunny-outline"} size={16} color={colors.muted} />
              <Text style={[styles.meta, { flex: 1 }]}>{st.bg === "on" ? t("ls_bgOn") : t("mt_bgOff")}</Text>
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

          <Card style={styles.card}>
            <Spot id="mt.box">
            <ScrollView
              ref={box}
              style={[styles.box, back && styles.boxBack]}
              nestedScrollEnabled
              onScroll={onBoxScroll}
              scrollEventThrottle={100}
              onContentSizeChange={() => !backRef.current && box.current?.scrollToEnd({ animated: false })}
            >
              {shown.length === 0 && !st.partial ? <Text style={styles.meta}>{t("ls_waiting")}</Text> : null}
              {hidden > 0 ? (
                <AppButton label={t("mt_showEarlier", { n: hidden })} icon="arrow-up-outline" variant="secondary" onPress={() => setMore((m) => m + LIVE_MORE)} />
              ) : null}
              {shown.map((l) => (
                <LiveLine key={l.seq} line={l} book={book.words} onFix={onFix} />
              ))}
              {st.partial ? <Text style={[styles.line, { color: colors.faint }]}>{st.partial}</Text> : null}
            </ScrollView>
            </Spot>
            {back ? <AppButton label={t("ls_toLatest")} icon="arrow-down-outline" variant="secondary" onPress={toLatest} /> : null}
            <Text style={styles.meta}>{t("wf_hint")}</Text>
          </Card>
          {st.lesson ? (
            <WordFixSheet
              meetingId={st.lesson.id}
              target={fixing}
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
              onClose={() => setFixing(null)}
            />
          ) : null}

          {/* 시작 전에 건너뛴 회의 정보는 회의 중에 적는다 */}
          {infoOpen ? (
            <Card style={styles.card}>
              <Text style={styles.status}>{t("mt_infoTitle")}</Text>
              <MeetingInfoForm value={info} onChange={setInfo} />
              <AppButton label={t("mt_infoSave")} icon="checkmark-outline" onPress={saveInfo} />
              <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setInfoOpen(false)} />
            </Card>
          ) : (
            <AppButton label={t("mt_infoEdit")} icon="create-outline" variant="secondary" onPress={() => setInfoOpen(true)} />
          )}
          {infoMsg ? <Text style={styles.meta}>{infoMsg}</Text> : null}

          {st.cmd ? (
            <Card style={styles.card}>
              <Text style={styles.status}>{t("mt_cmdEndAsk", { n: Math.max(1, Math.ceil((st.cmd.until - Date.now()) / 1000)) })}</Text>
              <AppButton label={t("common_cancel")} icon="close-outline" variant="secondary" onPress={cancelLessonCmd} />
            </Card>
          ) : null}
          {st.status === "live" && !st.cmd ? <Text style={styles.meta}>{t("mt_cmdHint")}</Text> : null}

        </>
      ) : !cfg.on ? (
        <Body muted>{t("mt_err_meeting_off")}</Body>
      ) : !LESSON_SUPPORTED ? (
        <Body muted>{t("mt_webOnly")}</Body>
      ) : notice ? (
        <Card style={styles.card}>
          <Text style={styles.status}>{t("ls_noticeTitle")}</Text>
          <Text style={styles.body}>{t("mt_notice1")}</Text>
          <Text style={styles.body}>{t("mt_notice2")}</Text>
          <Text style={styles.body}>{t("mt_notice3")}</Text>
          <AppButton label={t("ls_noticeOk")} icon="mic-outline" onPress={agree} />
          <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setNotice(false)} />
        </Card>
      ) : (
        <>
          <Body muted>{t("mt_intro")}</Body>
          {done ? (
            <Card style={styles.card} onPress={() => router.push({ pathname: "/meeting-view", params: { id: done.id } })}>
              <View style={styles.row}>
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
                <Text style={[styles.status, { flex: 1 }]}>{t("mt_saved", { time: clock(done.seconds) })}</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.faint} />
              </View>
            </Card>
          ) : null}
          {done && done.lines >= 3 ? (
            <AppButton label={t("mt_makeReport")} icon="document-text-outline" onPress={() => router.push({ pathname: "/meeting-view", params: { id: done.id, make: "1" } })} />
          ) : null}
          {old ? (
            <Card style={styles.card}>
              <Text style={styles.status}>{t("mt_oldTitle")}</Text>
              <Text style={styles.meta}>{`${old.title || t("mt_untitled")} · ${lessonDate(old.started_at, i18n.language)} · ${clock(old.seconds)}`}</Text>
              <AppButton label={t("ls_oldResume")} icon="mic-outline" onPress={() => begin(old)} />
              <AppButton label={t("mt_oldEnd")} variant="secondary" onPress={() => endOld(old)} />
            </Card>
          ) : (
            <Card style={styles.card}>
              <Text style={styles.status}>{t("mt_infoTitle")}</Text>
              <Text style={styles.meta}>{t("mt_infoHint")}</Text>
              <Spot id="mt.box">
                <View style={styles.row}>
                  <Ionicons name="create-outline" size={16} color={colors.primaryText} />
                  <Text style={[styles.meta, { flex: 1, color: colors.text }]}>{t("mt_fixIntro")}</Text>
                </View>
              </Spot>
              <MeetingInfoForm value={info} onChange={setInfo} />
              {cfg.left_s != null ? (
                <Text style={styles.meta}>{t("mt_left", { h: Math.floor(cfg.left_s / 3600), m: Math.floor((cfg.left_s % 3600) / 60) })}</Text>
              ) : null}
              <AppButton label={t("mt_start")} icon="mic-outline" onPress={() => begin()} />
            </Card>
          )}
        </>
      )}
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}

      {st.status === "idle" ? (
        <>
          <SectionTitle>{t("mt_past")}</SectionTitle>
          {past.filter((m) => !m.live && m.id !== old?.id).length === 0 ? (
            <Text style={styles.meta}>{t("mt_pastNone")}</Text>
          ) : (
            past
              .filter((m) => !m.live && m.id !== old?.id)
              .map((m) => (
                <ListRow
                  key={m.id}
                  icon="people-outline"
                  title={m.title || m.report_title || t("mt_untitled")}
                  desc={[`${lessonDate(m.started_at, i18n.language)} · ${t("ls_pastDesc", { time: clock(m.seconds), n: m.lines })}`, m.has_report ? t("mt_tagReport") : ""].filter(Boolean).join("\n")}
                  onPress={() => router.push({ pathname: "/meeting-view", params: { id: m.id } })}
                />
              ))
          )}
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
  box: { height: 300 },
  boxBack: { borderWidth: 2, borderColor: colors.warning, borderRadius: radius.md },
  levelTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.cardAlt, overflow: "hidden" },
  levelFill: { height: 10, borderRadius: 5 },
  line: { color: colors.text, fontSize: 16, lineHeight: 24, marginBottom: 6 },
});
