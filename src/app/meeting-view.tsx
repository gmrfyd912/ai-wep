import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { MeetingInfoForm } from "@/app/meeting";
import { ShareSave } from "@/components/ShareSave";
import { AppButton, Card, Chips, DangerZone, EmptyView, ErrorRetry, LoadingView, Screen, type IconName } from "@/components/ui";
import { FixableLine, PickBar, pickedText, useMeetingWords, useWordPick, WordFixSheet } from "@/components/WordFix";
import { dayOf, meetingTextDoc } from "@/lib/docs";
import {
  deleteMeeting,
  fixMeetingLine,
  getMeeting,
  getMeetingPdfLink,
  makeMeetingReport,
  NetworkError,
  replaceMeetingWord,
  saveMeetingInfo,
  saveMeetingReport,
  type LessonLine,
  type Meeting,
  type MeetingReport,
} from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

type Data = { meeting: Meeting; lines: LessonLine[]; report: MeetingReport | null };
const MAKE_ERR: Record<string, string> = { lesson_short: "mt_err_short", lesson_ai_failed: "mt_err_ai", meeting_making: "mt_err_making", lesson_busy: "mt_err_making" };

/** 일시 문구: 2026-12-07(월) 14:00~14:42 */
function when(m: Meeting, lang: string) {
  const a = new Date(m.started_at);
  const day = a.toLocaleDateString(lang, { year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  const hm = (d: Date) => d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${hm(a)}${m.ended_at ? `~${hm(new Date(m.ended_at))}` : ""}`;
}

/** 지난 회의: 보고서(보기·고치기·PDF·글로 보내기)와 받아쓴 글 */
export default function MeetingView() {
  const { t, i18n } = useTranslation();
  const { id, make } = useLocalSearchParams<{ id: string; make?: string }>();
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<"report" | "text">("report");
  const [making, setMaking] = useState(false);
  const [askRemake, setAskRemake] = useState(false);
  const [edit, setEdit] = useState<MeetingReport | null>(null);
  const [infoEdit, setInfoEdit] = useState<{ title: string; place: string; people: string } | null>(null);
  const [askDel, setAskDel] = useState(false);
  const [err, setErr] = useState("");
  const auto = useRef(make === "1");
  // 받아쓴 글의 틀린 말 꾹 눌러 고치기
  const book = useMeetingWords();
  const wp = useWordPick();
  const setLines = (lines: LessonLine[]) => setD((x) => (x ? { ...x, lines, meeting: { ...x.meeting, text_edited_at: new Date().toISOString() } } : x));

  const load = () => {
    setFailed(false);
    getMeeting(id)
      .then((x) => {
        setD(x);
        if (auto.current && !x.report) {
          auto.current = false;
          void build();
        }
      })
      .catch(() => setFailed(true));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [id]);

  const build = async () => {
    setErr("");
    setAskRemake(false);
    setMaking(true);
    try {
      const r = await makeMeetingReport(id);
      setD((x) => (x ? { ...x, report: r.report, meeting: { ...x.meeting, ...r.meeting } } : x));
      setTab("report");
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setErr(t((MAKE_ERR[code ?? ""] ?? "error_network") as "error_network"));
    } finally {
      setMaking(false);
    }
  };
  const save = async () => {
    if (!edit) return;
    setErr("");
    try {
      const r = await saveMeetingReport(id, edit);
      setD((x) => (x ? { ...x, report: r.report } : x));
      setEdit(null);
    } catch {
      setErr(t("error_network"));
    }
  };
  const saveInfo = async () => {
    if (!infoEdit) return;
    try {
      const m = await saveMeetingInfo(id, { title: infoEdit.title.trim(), place: infoEdit.place.trim(), attendees: infoEdit.people.split(/[,\n]/).map((x) => x.trim()).filter(Boolean) });
      setD((x) => (x ? { ...x, meeting: { ...x.meeting, ...m } } : x));
      setInfoEdit(null);
    } catch {
      setErr(t("error_network"));
    }
  };
  const pdf = async () => {
    const l = await getMeetingPdfLink(id);
    const m = d!.meeting;
    return { path: l.path, name: `${dayOf(m.started_at)} ${d!.report?.title || m.title || t("mt_untitled")} ${t("mt_reportTitle")}.pdf` };
  };
  const shareText = async () => {
    if (!d?.report) return;
    const r = d.report;
    const m = d.meeting;
    const none = t("mt_none");
    const out = [
      `[${t("mt_reportTitle")}] ${r.title || m.title || t("mt_untitled")}`,
      "",
      `■ ${t("mt_sOverview")}`,
      `- ${t("mt_sWhen")}: ${when(m, i18n.language)} (${t("mt_minutes", { n: Math.max(1, Math.round(m.seconds / 60)) })})`,
      m.place ? `- ${t("mt_sPlace")}: ${m.place}` : "",
      `- ${t("mt_sPeople")}: ${r.attendees.join(", ") || "-"}`,
      r.purpose ? `- ${t("mt_sPurpose")}: ${r.purpose}` : "",
      "",
      `■ ${t("mt_sAgenda")}`,
      ...(r.agenda.length ? r.agenda.flatMap((a, i) => [`${i + 1}) ${a.title}`, ...a.points.map((p) => `  · ${p}`)]) : [none]),
      "",
      `■ ${t("mt_sDecisions")}`,
      ...(r.decisions.length ? r.decisions.map((x, i) => `${i + 1}. ${x}`) : [none]),
      "",
      `■ ${t("mt_sActions")}`,
      ...(r.actions.length ? r.actions.map((a) => `- ${a.task} / ${t("mt_aOwner")}: ${a.owner || "-"} / ${t("mt_aDue")}: ${a.due || "-"}`) : [none]),
      "",
      `■ ${t("mt_sNext")}`,
      r.next || none,
      "",
      `■ ${t("mt_sPending")}`,
      ...(r.pending.length ? r.pending.map((x) => `- ${x}`) : [none]),
    ].filter((x, i, arr) => x !== "" || arr[i - 1] !== "");
    try {
      await Share.share({ message: out.join("\n") });
    } catch {
      // 보내기 창을 그냥 닫음
    }
  };
  const remove = async () => {
    try {
      await deleteMeeting(id);
      router.back();
    } catch {
      setErr(t("error_network"));
    }
  };

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const m = d.meeting;
  const r = d.report;

  return (
    <Screen
      footer={
        wp.pick && !wp.fixing ? (
          <PickBar word={pickedText(d.lines.find((x) => x.seq === wp.pick!.line.seq) ?? wp.pick.line, wp.pick.from, wp.pick.to)} onFix={wp.open} onCancel={wp.clear} />
        ) : undefined
      }
    >
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{m.title || r?.title || t("mt_untitled")}</Text>
        <Text style={styles.meta}>{lessonDate(m.started_at, i18n.language)}{m.place ? ` · ${m.place}` : ""}</Text>
        <Text style={styles.meta}>{t("ls_pastDesc", { time: clock(m.seconds), n: d.lines.length })}</Text>
        {m.attendees.length ? <Text style={styles.meta}>{`${t("mt_sPeople")}: ${m.attendees.join(", ")}`}</Text> : null}
        {infoEdit ? (
          <View style={{ gap: space.sm, marginTop: space.sm }}>
            <MeetingInfoForm value={infoEdit} onChange={setInfoEdit} />
            <AppButton label={t("mt_infoSave")} icon="checkmark-outline" onPress={saveInfo} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setInfoEdit(null)} />
          </View>
        ) : (
          <Pressable onPress={() => setInfoEdit({ title: m.title, place: m.place, people: m.attendees.join(", ") })} hitSlop={8}>
            <Text style={styles.link}>{t("mt_infoEdit")}</Text>
          </Pressable>
        )}
      </Card>

      <Chips options={[{ value: "report", label: t("mt_tabReport") }, { value: "text", label: t("mt_tabText") }]} value={tab} onChange={setTab} />

      {tab === "report" ? (
        making ? (
          <Card style={styles.card}>
            <Text style={styles.body}>{t("mt_making")}</Text>
            <AppButton label={t("mt_makeReport")} loading disabled />
          </Card>
        ) : edit ? (
          <ReportEditor value={edit} onChange={setEdit} onSave={save} onCancel={() => setEdit(null)} />
        ) : r ? (
          <>
            {m.text_edited_at && r.made_at && m.text_edited_at > r.made_at ? (
              <Card style={{ ...styles.card, backgroundColor: colors.warningDim }}>
                <Text style={styles.body}>{t("mt_reportStale")}</Text>
                <AppButton label={t("mt_remake")} icon="refresh-outline" onPress={build} disabled={m.live} />
              </Card>
            ) : null}
            <ReportView r={r} m={m} />
            <ShareSave label={t("mt_reportTitle")} make={pdf} />
            <AppButton label={t("mt_shareText")} icon="share-outline" variant="secondary" onPress={shareText} />
            <AppButton label={t("mt_edit")} icon="create-outline" variant="secondary" onPress={() => setEdit(JSON.parse(JSON.stringify(r)) as MeetingReport)} />
            {askRemake ? (
              <Card style={styles.card}>
                <Text style={styles.body}>{t("mt_remakeAsk")}</Text>
                <AppButton label={t("mt_remake")} icon="refresh-outline" onPress={build} />
                <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAskRemake(false)} />
              </Card>
            ) : (
              <AppButton label={t("mt_remake")} icon="refresh-outline" variant="secondary" onPress={() => setAskRemake(true)} disabled={m.live} />
            )}
          </>
        ) : (
          <Card style={styles.card}>
            <Text style={styles.body}>{t("mt_noReport")}</Text>
            <AppButton label={t("mt_makeReport")} icon="document-text-outline" onPress={build} disabled={m.live || d.lines.length < 3} />
            {d.lines.length < 3 ? <Text style={styles.meta}>{t("mt_err_short")}</Text> : null}
          </Card>
        )
      ) : d.lines.length === 0 ? (
        <EmptyView icon="document-text-outline" text={t("ls_viewNone")} />
      ) : (
        <>
        <ShareSave label={t("sh_transcript")} cacheKey={`${d.lines.length}|${m.text_edited_at ?? ""}`} doc={() => meetingTextDoc(d.meeting, d.lines, when(d.meeting, i18n.language), t)} />
        <Card style={{ gap: space.sm }}>
          <Text style={styles.meta}>{t("mt_viewLegend")}</Text>
          {!m.live ? <Text style={styles.meta}>{t("wf_hint")}</Text> : null}
          {d.lines.map((l, i) => {
            const turn = l.speaker && l.speaker !== d.lines[i - 1]?.speaker;
            return (
              <View key={l.seq} style={styles.row}>
                <Text style={styles.time}>{clock(l.at_s)}</Text>
                <View style={{ flex: 1 }}>
                  {turn ? <Text style={styles.speaker}>{t("ls_speaker", { n: l.speaker })}</Text> : null}
                  {m.live ? (
                    <Text style={styles.line} selectable>{l.text}</Text>
                  ) : (
                    <FixableLine
                      line={l}
                      book={book.words}
                      style={styles.line}
                      onFix={(from, to) => wp.onFix(l, from, to)}
                      onPick={(from, to) => wp.onPick(l, from, to)}
                      pickFrom={wp.shade?.line.seq === l.seq ? wp.shade.from : -1}
                      pickTo={wp.shade?.line.seq === l.seq ? wp.shade.to : -1}
                    />
                  )}
                </View>
              </View>
            );
          })}
        </Card>
        </>
      )}
      <WordFixSheet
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
            const g = await getMeeting(id);
            setD(g);
            return r2.changed;
          } catch {
            return null;
          }
        }}
        onClose={wp.close}
      />
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}

      <DangerZone>
        {askDel ? (
          <>
            <Text style={styles.meta}>{t("mt_deleteAsk")}</Text>
            <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="danger" onPress={remove} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAskDel(false)} />
          </>
        ) : (
          <AppButton label={t("mt_delete")} icon="trash-outline" variant="secondary" onPress={() => setAskDel(true)} />
        )}
      </DangerZone>
    </Screen>
  );
}

/** 보고서 보기: 개요 표 → 안건별 논의 → 결정 사항 → 할 일 표 → 다음 회의 → 기타·보류 */
function ReportView({ r, m }: { r: MeetingReport; m: Meeting }) {
  const { t, i18n } = useTranslation();
  const none = <Text style={styles.none}>{t("mt_none")}</Text>;
  const Head = ({ n, label, icon }: { n: number; label: string; icon: IconName }) => (
    <View style={styles.headRow}>
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text style={styles.head}>{`${n}. ${label}`}</Text>
    </View>
  );
  const Info = ({ k, v }: { k: string; v: string }) => (
    <View style={styles.infoRow}>
      <Text style={styles.infoKey}>{k}</Text>
      <Text style={styles.infoVal} selectable>{v || "-"}</Text>
    </View>
  );
  return (
    <Card style={styles.card}>
      <Text style={styles.reportTitle} selectable>{r.title || m.title || t("mt_untitled")}</Text>

      <Head n={1} label={t("mt_sOverview")} icon="information-circle-outline" />
      <View style={styles.infoBox}>
        <Info k={t("mt_sWhen")} v={`${when(m, i18n.language)} (${t("mt_minutes", { n: Math.max(1, Math.round(m.seconds / 60)) })})`} />
        <Info k={t("mt_sPlace")} v={m.place} />
        <Info k={t("mt_sPeople")} v={r.attendees.join(", ")} />
        {r.purpose ? <Info k={t("mt_sPurpose")} v={r.purpose} /> : null}
      </View>

      <Head n={2} label={t("mt_sAgenda")} icon="list-outline" />
      {r.agenda.length
        ? r.agenda.map((a, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={styles.item} selectable>{`${i + 1}) ${a.title}`}</Text>
              {a.points.map((p, j) => (
                <Text key={j} style={styles.point} selectable>{`· ${p}`}</Text>
              ))}
            </View>
          ))
        : none}

      <Head n={3} label={t("mt_sDecisions")} icon="checkmark-done-outline" />
      {r.decisions.length ? r.decisions.map((x, i) => <Text key={i} style={styles.decision} selectable>{`${i + 1}. ${x}`}</Text>) : none}

      <Head n={4} label={t("mt_sActions")} icon="clipboard-outline" />
      {r.actions.length ? (
        <View style={styles.table}>
          <View style={[styles.tr, styles.th]}>
            <Text style={[styles.td, { flex: 3 }, styles.thText]}>{t("mt_aTask")}</Text>
            <Text style={[styles.td, { flex: 1.2 }, styles.thText]}>{t("mt_aOwner")}</Text>
            <Text style={[styles.td, { flex: 1.2 }, styles.thText]}>{t("mt_aDue")}</Text>
          </View>
          {r.actions.map((a, i) => (
            <View key={i} style={styles.tr}>
              <Text style={[styles.td, { flex: 3 }]} selectable>{a.task}</Text>
              <Text style={[styles.td, { flex: 1.2 }]} selectable>{a.owner || "-"}</Text>
              <Text style={[styles.td, { flex: 1.2 }]} selectable>{a.due || "-"}</Text>
            </View>
          ))}
        </View>
      ) : none}

      <Head n={5} label={t("mt_sNext")} icon="calendar-outline" />
      {r.next ? <Text style={styles.point} selectable>{r.next}</Text> : none}

      <Head n={6} label={t("mt_sPending")} icon="hourglass-outline" />
      {r.pending.length ? r.pending.map((x, i) => <Text key={i} style={styles.point} selectable>{`· ${x}`}</Text>) : none}

      <Text style={[styles.meta, { marginTop: space.sm }]}>{t("mt_aiNote")}</Text>
    </Card>
  );
}

/** 여러 줄 글 칸 하나 */
function Box({ value, onChange, placeholder, multiline = true }: { value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  return <TextInput style={styles.input} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.faint} multiline={multiline} />;
}

function Remove({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("mt_remove")}>
      <Ionicons name="close-circle-outline" size={22} color={colors.danger} />
    </Pressable>
  );
}

function Add({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

/** 보고서 고치기: 칸마다 글 고치기·줄 더하기·빼기 */
function ReportEditor({ value: v, onChange, onSave, onCancel }: { value: MeetingReport; onChange: (r: MeetingReport) => void; onSave: () => unknown; onCancel: () => void }) {
  const { t } = useTranslation();
  const set = (p: Partial<MeetingReport>) => onChange({ ...v, ...p });
  const list = (key: "decisions" | "pending", label: string) => (
    <>
      <Text style={styles.head}>{label}</Text>
      {v[key].map((x, i) => (
        <View key={i} style={styles.editRow}>
          <View style={{ flex: 1 }}>
            <Box value={x} onChange={(s) => set({ [key]: v[key].map((y, j) => (j === i ? s : y)) } as Partial<MeetingReport>)} />
          </View>
          <Remove onPress={() => set({ [key]: v[key].filter((_, j) => j !== i) } as Partial<MeetingReport>)} />
        </View>
      ))}
      <Add label={t("mt_addItem")} onPress={() => set({ [key]: [...v[key], ""] } as Partial<MeetingReport>)} />
    </>
  );
  return (
    <Card style={styles.card}>
      <Text style={styles.head}>{t("mt_fTitle")}</Text>
      <Box value={v.title} onChange={(s) => set({ title: s })} multiline={false} />
      <Text style={styles.head}>{t("mt_sPurpose")}</Text>
      <Box value={v.purpose} onChange={(s) => set({ purpose: s })} />
      <Text style={styles.head}>{t("mt_sPeople")}</Text>
      <Box value={v.attendees.join(", ")} onChange={(s) => set({ attendees: s.split(/[,\n]/).map((x) => x.trim()) })} placeholder={t("mt_fPeoplePh")} />

      <Text style={styles.head}>{t("mt_sAgenda")}</Text>
      {v.agenda.map((a, i) => (
        <View key={i} style={styles.agendaBox}>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={a.title} onChange={(s) => set({ agenda: v.agenda.map((x, j) => (j === i ? { ...x, title: s } : x)) })} multiline={false} />
            </View>
            <Remove onPress={() => set({ agenda: v.agenda.filter((_, j) => j !== i) })} />
          </View>
          {a.points.map((p, k) => (
            <View key={k} style={[styles.editRow, { paddingLeft: space.md }]}>
              <View style={{ flex: 1 }}>
                <Box value={p} onChange={(s) => set({ agenda: v.agenda.map((x, j) => (j === i ? { ...x, points: x.points.map((y, q) => (q === k ? s : y)) } : x)) })} />
              </View>
              <Remove onPress={() => set({ agenda: v.agenda.map((x, j) => (j === i ? { ...x, points: x.points.filter((_, q) => q !== k) } : x)) })} />
            </View>
          ))}
          <View style={{ paddingLeft: space.md }}>
            <Add label={t("mt_addItem")} onPress={() => set({ agenda: v.agenda.map((x, j) => (j === i ? { ...x, points: [...x.points, ""] } : x)) })} />
          </View>
        </View>
      ))}
      <Add label={t("mt_addAgenda")} onPress={() => set({ agenda: [...v.agenda, { title: "", points: [""] }] })} />

      {list("decisions", t("mt_sDecisions"))}

      <Text style={styles.head}>{t("mt_sActions")}</Text>
      {v.actions.map((a, i) => (
        <View key={i} style={styles.agendaBox}>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={a.task} onChange={(s) => set({ actions: v.actions.map((x, j) => (j === i ? { ...x, task: s } : x)) })} placeholder={t("mt_aTask")} />
            </View>
            <Remove onPress={() => set({ actions: v.actions.filter((_, j) => j !== i) })} />
          </View>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={a.owner} onChange={(s) => set({ actions: v.actions.map((x, j) => (j === i ? { ...x, owner: s } : x)) })} placeholder={t("mt_aOwner")} multiline={false} />
            </View>
            <View style={{ flex: 1 }}>
              <Box value={a.due} onChange={(s) => set({ actions: v.actions.map((x, j) => (j === i ? { ...x, due: s } : x)) })} placeholder={t("mt_aDue")} multiline={false} />
            </View>
          </View>
        </View>
      ))}
      <Add label={t("mt_addAction")} onPress={() => set({ actions: [...v.actions, { task: "", owner: "", due: "" }] })} />

      <Text style={styles.head}>{t("mt_sNext")}</Text>
      <Box value={v.next} onChange={(s) => set({ next: s })} />
      {list("pending", t("mt_sPending"))}

      <AppButton label={t("mt_save")} icon="checkmark-outline" onPress={onSave} />
      <AppButton label={t("common_cancel")} variant="secondary" onPress={onCancel} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  title: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  reportTitle: { color: colors.text, fontSize: 20, fontWeight: "800", lineHeight: 28 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  link: { color: colors.primaryText, fontSize: 14, fontWeight: "700", marginTop: 4 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: space.md, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  head: { color: colors.text, fontSize: 16, fontWeight: "800" },
  none: { color: colors.faint, fontSize: 14 },
  item: { color: colors.text, fontSize: 15, fontWeight: "700", lineHeight: 22 },
  point: { color: colors.text, fontSize: 15, lineHeight: 22, paddingLeft: 8 },
  decision: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: "600" },
  infoBox: { borderRadius: radius.md, backgroundColor: colors.cardAlt, padding: space.sm, gap: 6 },
  infoRow: { flexDirection: "row", gap: space.sm },
  infoKey: { width: 56, color: colors.muted, fontSize: 14, fontWeight: "700", lineHeight: 21 },
  infoVal: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 21 },
  table: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: "hidden" },
  tr: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border },
  th: { backgroundColor: colors.cardAlt, borderTopWidth: 0 },
  thText: { fontWeight: "800", color: colors.muted },
  td: { padding: 8, color: colors.text, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", gap: space.sm },
  time: { width: 52, color: colors.faint, fontSize: 12, lineHeight: 24, fontVariant: ["tabular-nums"] },
  speaker: { color: colors.primaryText, fontSize: 12, fontWeight: "700" },
  line: { color: colors.text, fontSize: 16, lineHeight: 24 },
  editRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  agendaBox: { gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  input: { color: colors.text, fontSize: 15, lineHeight: 21, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: colors.card },
});
