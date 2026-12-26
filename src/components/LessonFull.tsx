import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ShareSave } from "@/components/ShareSave";
import { AppButton, Card, ErrorRetry, LoadingView, type IconName } from "@/components/ui";
import { dayOf } from "@/lib/docs";
import {
  getLessonFull,
  getLessonFullOf,
  getLessonFullPdfLink,
  makeLessonFull,
  NetworkError,
  saveLessonFull,
  type LessonFull,
  type LessonFullEdit,
} from "@/lib/api";
import { colors, radius, space } from "@/theme";

const MAKE_ERR: Record<string, string> = {
  lesson_short: "lf_errShort",
  lesson_ai_failed: "lf_errAi",
  meeting_making: "lf_errMaking",
  lesson_busy: "lf_errBusy",
  lesson_full_off: "lf_off",
};

/** 일시 문구: 2026-12-22(월) 09:00~09:50 */
export function fullWhen(f: LessonFull, lang: string) {
  const a = new Date(f.lesson_at);
  const day = a.toLocaleDateString(lang, { year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  const hm = (d: Date) => d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${hm(a)}${f.ended_at ? `~${hm(new Date(f.ended_at))}` : ""}`;
}
const minutes = (f: LessonFull) => Math.max(1, Math.round(f.seconds / 60));

/**
 * 교사용 수업 정리본 (박사 2026-12-22 "추천대로"): 보기·만들기·다시 만들기·고치기·PDF·글로 보내기.
 * lessonId 로 열면 그 수업의 정리본(없으면 만들기), fullId 로 열면 수업 기록이 지워진 뒤에도 정리본만.
 */
export function LessonFullPanel({ lessonId, fullId, live, lines }: { lessonId?: string; fullId?: string; live?: boolean; lines?: number }) {
  const { t, i18n } = useTranslation();
  const [f, setF] = useState<LessonFull | null | undefined>(undefined);
  const [on, setOn] = useState(true);
  const [failed, setFailed] = useState(false);
  const [making, setMaking] = useState(false);
  const [askRemake, setAskRemake] = useState(false);
  const [edit, setEdit] = useState<LessonFullEdit | null>(null);
  const [err, setErr] = useState("");

  const load = () => {
    setFailed(false);
    if (fullId) getLessonFull(fullId).then((r) => setF(r.full)).catch(() => setFailed(true));
    else if (lessonId)
      getLessonFullOf(lessonId)
        .then((r) => {
          setF(r.full);
          setOn(r.on);
        })
        .catch(() => setFailed(true));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [lessonId, fullId]);

  const build = async () => {
    if (!lessonId) return;
    setErr("");
    setAskRemake(false);
    setMaking(true);
    try {
      setF((await makeLessonFull(lessonId)).full);
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setErr(t((MAKE_ERR[code ?? ""] ?? "error_network") as "error_network"));
    } finally {
      setMaking(false);
    }
  };
  const save = async () => {
    if (!edit || !f) return;
    setErr("");
    if (!edit.title.trim() || !edit.topics.some((x) => x.title.trim())) {
      setErr(t("lf_errEmpty"));
      return;
    }
    try {
      setF((await saveLessonFull(f.id, edit)).full);
      setEdit(null);
    } catch {
      setErr(t("error_network"));
    }
  };
  const pdf = async () => {
    const l = await getLessonFullPdfLink(f!.id);
    return { path: l.path, name: `${dayOf(f!.lesson_at)} ${f!.title || t("lf_title")} ${t("lf_title")}.pdf` };
  };
  const shareText = async () => {
    if (!f) return;
    const none = t("lf_noneItem");
    const out = [
      `[${t("lf_title")}] ${f.title}`,
      "",
      `■ ${t("lf_sOverview")}`,
      `- ${t("mt_sWhen")}: ${fullWhen(f, i18n.language)} (${t("mt_minutes", { n: minutes(f) })})`,
      `- ${t("lf_sCourse")}: ${f.course_name || "-"}`,
      `- ${t("lf_sTeacher")}: ${f.teacher_name || "-"}`,
      "",
      `■ ${t("lf_sTopics")}`,
      ...(f.topics.length ? f.topics.flatMap((a, i) => [`${i + 1}) ${a.title}`, ...a.points.map((p) => `  · ${p}`)]) : [none]),
      "",
      `■ ${t("lf_sDemo")}`,
      ...(f.demo.length ? f.demo.map((x) => `- ${x}`) : [none]),
      "",
      `■ ${t("lf_sQa")}`,
      ...(f.qa.length ? f.qa.flatMap((x, i) => [`Q${i + 1}. ${x.q}`, `  A. ${x.a}`]) : [none]),
      "",
      `■ ${t("lf_sTerms")}`,
      ...(f.terms.length ? f.terms.map((x) => `- ${x.term}: ${x.meaning}`) : [none]),
      "",
      `■ ${t("lf_sHomework")}`,
      f.homework || none,
    ];
    try {
      await Share.share({ message: out.join("\n") });
    } catch {
      // 보내기 창을 그냥 닫음
    }
  };

  if (failed) return <ErrorRetry onRetry={load} />;
  if (f === undefined) return <LoadingView />;
  const canMake = !!lessonId && on && !live && (lines ?? 0) >= 3;
  const errText = err ? <Text style={{ color: colors.danger }}>{err}</Text> : null;

  if (making)
    return (
      <Card style={styles.card}>
        <Text style={styles.body}>{t("lf_making")}</Text>
        <AppButton label={t("lf_make")} loading disabled />
      </Card>
    );
  if (edit) return (
    <>
      <FullEditor value={edit} onChange={setEdit} onSave={save} onCancel={() => setEdit(null)} />
      {errText}
    </>
  );
  if (!f)
    return (
      <Card style={styles.card}>
        <Text style={styles.body}>{t("lf_intro")}</Text>
        {!on ? <Text style={styles.meta}>{t("lf_off")}</Text> : null}
        <AppButton label={t("lf_make")} icon="document-text-outline" onPress={build} disabled={!canMake} />
        {on && (lines ?? 0) < 3 ? <Text style={styles.meta}>{t("lf_errShort")}</Text> : null}
        {live ? <Text style={styles.meta}>{t("lf_errBusy")}</Text> : null}
        {errText}
      </Card>
    );
  return (
    <>
      <FullView f={f} />
      <ShareSave label={t("lf_title")} make={pdf} cacheKey={f.updated_at ?? ""} />
      <AppButton label={t("mt_shareText")} icon="share-outline" variant="secondary" onPress={shareText} />
      <AppButton
        label={t("lf_edit")}
        icon="create-outline"
        variant="secondary"
        onPress={() => setEdit(JSON.parse(JSON.stringify({ title: f.title, topics: f.topics, demo: f.demo, qa: f.qa, terms: f.terms, homework: f.homework })) as LessonFullEdit)}
      />
      {lessonId && on ? (
        askRemake ? (
          <Card style={styles.card}>
            <Text style={styles.body}>{t("lf_remakeAsk")}</Text>
            <AppButton label={t("lf_remake")} icon="refresh-outline" onPress={build} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAskRemake(false)} />
          </Card>
        ) : (
          <AppButton label={t("lf_remake")} icon="refresh-outline" variant="secondary" onPress={() => setAskRemake(true)} disabled={!canMake} />
        )
      ) : null}
      {errText}
    </>
  );
}

/** 정리본 보기: 개요 → 주제별 내용 → 시연·실습 → 질문과 답 → 용어 → 과제·다음 수업 */
function FullView({ f }: { f: LessonFull }) {
  const { t, i18n } = useTranslation();
  const none = <Text style={styles.none}>{t("lf_noneItem")}</Text>;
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
      <Text style={styles.reportTitle} selectable>{f.title || t("lf_title")}</Text>

      <Head n={1} label={t("lf_sOverview")} icon="information-circle-outline" />
      <View style={styles.infoBox}>
        <Info k={t("mt_sWhen")} v={`${fullWhen(f, i18n.language)} (${t("mt_minutes", { n: minutes(f) })})`} />
        <Info k={t("lf_sCourse")} v={f.course_name} />
        <Info k={t("lf_sTeacher")} v={f.teacher_name} />
      </View>

      <Head n={2} label={t("lf_sTopics")} icon="list-outline" />
      {f.topics.length
        ? f.topics.map((a, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={styles.item} selectable>{`${i + 1}) ${a.title}`}</Text>
              {a.points.map((p, j) => (
                <Text key={j} style={styles.point} selectable>{`· ${p}`}</Text>
              ))}
            </View>
          ))
        : none}

      <Head n={3} label={t("lf_sDemo")} icon="construct-outline" />
      {f.demo.length ? f.demo.map((x, i) => <Text key={i} style={styles.point} selectable>{`· ${x}`}</Text>) : none}

      <Head n={4} label={t("lf_sQa")} icon="help-circle-outline" />
      {f.qa.length
        ? f.qa.map((x, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={styles.item} selectable>{`Q${i + 1}. ${x.q}`}</Text>
              <Text style={styles.point} selectable>{`A. ${x.a}`}</Text>
            </View>
          ))
        : none}

      <Head n={5} label={t("lf_sTerms")} icon="book-outline" />
      {f.terms.length ? (
        <View style={styles.table}>
          {f.terms.map((x, i) => (
            <View key={i} style={[styles.tr, i === 0 && { borderTopWidth: 0 }]}>
              <Text style={[styles.td, { flex: 1, fontWeight: "700" }]} selectable>{x.term}</Text>
              <Text style={[styles.td, { flex: 2.4 }]} selectable>{x.meaning}</Text>
            </View>
          ))}
        </View>
      ) : none}

      <Head n={6} label={t("lf_sHomework")} icon="calendar-outline" />
      {f.homework ? <Text style={styles.point} selectable>{f.homework}</Text> : none}

      <Text style={[styles.meta, { marginTop: space.sm }]}>{t("lf_aiNote")}</Text>
    </Card>
  );
}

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

/** 정리본 고치기: 칸마다 글 고치기·줄 더하기·빼기 */
function FullEditor({ value: v, onChange, onSave, onCancel }: { value: LessonFullEdit; onChange: (r: LessonFullEdit) => void; onSave: () => unknown; onCancel: () => void }) {
  const { t } = useTranslation();
  const set = (p: Partial<LessonFullEdit>) => onChange({ ...v, ...p });
  return (
    <Card style={styles.card}>
      <Text style={styles.head}>{t("lf_fTitle")}</Text>
      <Box value={v.title} onChange={(s) => set({ title: s })} multiline={false} />

      <Text style={styles.head}>{t("lf_sTopics")}</Text>
      {v.topics.map((a, i) => (
        <View key={i} style={styles.groupBox}>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={a.title} onChange={(s) => set({ topics: v.topics.map((x, j) => (j === i ? { ...x, title: s } : x)) })} multiline={false} />
            </View>
            <Remove onPress={() => set({ topics: v.topics.filter((_, j) => j !== i) })} />
          </View>
          {a.points.map((p, k) => (
            <View key={k} style={[styles.editRow, { paddingLeft: space.md }]}>
              <View style={{ flex: 1 }}>
                <Box value={p} onChange={(s) => set({ topics: v.topics.map((x, j) => (j === i ? { ...x, points: x.points.map((y, q) => (q === k ? s : y)) } : x)) })} />
              </View>
              <Remove onPress={() => set({ topics: v.topics.map((x, j) => (j === i ? { ...x, points: x.points.filter((_, q) => q !== k) } : x)) })} />
            </View>
          ))}
          <View style={{ paddingLeft: space.md }}>
            <Add label={t("mt_addItem")} onPress={() => set({ topics: v.topics.map((x, j) => (j === i ? { ...x, points: [...x.points, ""] } : x)) })} />
          </View>
        </View>
      ))}
      <Add label={t("lf_addTopic")} onPress={() => set({ topics: [...v.topics, { title: "", points: [""] }] })} />

      <Text style={styles.head}>{t("lf_sDemo")}</Text>
      {v.demo.map((x, i) => (
        <View key={i} style={styles.editRow}>
          <View style={{ flex: 1 }}>
            <Box value={x} onChange={(s) => set({ demo: v.demo.map((y, j) => (j === i ? s : y)) })} />
          </View>
          <Remove onPress={() => set({ demo: v.demo.filter((_, j) => j !== i) })} />
        </View>
      ))}
      <Add label={t("mt_addItem")} onPress={() => set({ demo: [...v.demo, ""] })} />

      <Text style={styles.head}>{t("lf_sQa")}</Text>
      {v.qa.map((x, i) => (
        <View key={i} style={styles.groupBox}>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={x.q} onChange={(s) => set({ qa: v.qa.map((y, j) => (j === i ? { ...y, q: s } : y)) })} placeholder={t("lf_q")} />
            </View>
            <Remove onPress={() => set({ qa: v.qa.filter((_, j) => j !== i) })} />
          </View>
          <Box value={x.a} onChange={(s) => set({ qa: v.qa.map((y, j) => (j === i ? { ...y, a: s } : y)) })} placeholder={t("lf_a")} />
        </View>
      ))}
      <Add label={t("lf_addQa")} onPress={() => set({ qa: [...v.qa, { q: "", a: "" }] })} />

      <Text style={styles.head}>{t("lf_sTerms")}</Text>
      {v.terms.map((x, i) => (
        <View key={i} style={styles.groupBox}>
          <View style={styles.editRow}>
            <View style={{ flex: 1 }}>
              <Box value={x.term} onChange={(s) => set({ terms: v.terms.map((y, j) => (j === i ? { ...y, term: s } : y)) })} placeholder={t("lf_term")} multiline={false} />
            </View>
            <Remove onPress={() => set({ terms: v.terms.filter((_, j) => j !== i) })} />
          </View>
          <Box value={x.meaning} onChange={(s) => set({ terms: v.terms.map((y, j) => (j === i ? { ...y, meaning: s } : y)) })} placeholder={t("lf_meaning")} />
        </View>
      ))}
      <Add label={t("lf_addTerm")} onPress={() => set({ terms: [...v.terms, { term: "", meaning: "" }] })} />

      <Text style={styles.head}>{t("lf_sHomework")}</Text>
      <Box value={v.homework} onChange={(s) => set({ homework: s })} />

      <AppButton label={t("mt_save")} icon="checkmark-outline" onPress={onSave} />
      <AppButton label={t("common_cancel")} variant="secondary" onPress={onCancel} />
    </Card>
  );
}

/** 지난 수업 기록 화면의 두 칸 ('정리본 / 받아쓴 글') 이름 */
export function useFullTabs() {
  const { t } = useTranslation();
  return [
    { value: "full" as const, label: t("lf_tabFull") },
    { value: "text" as const, label: t("mt_tabText") },
  ];
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  reportTitle: { color: colors.text, fontSize: 20, fontWeight: "800", lineHeight: 28 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  link: { color: colors.primaryText, fontSize: 14, fontWeight: "700", marginTop: 4 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: space.md, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  head: { color: colors.text, fontSize: 16, fontWeight: "800" },
  none: { color: colors.faint, fontSize: 14 },
  item: { color: colors.text, fontSize: 15, fontWeight: "700", lineHeight: 22 },
  point: { color: colors.text, fontSize: 15, lineHeight: 22, paddingLeft: 8 },
  infoBox: { borderRadius: radius.md, backgroundColor: colors.cardAlt, padding: space.sm, gap: 6 },
  infoRow: { flexDirection: "row", gap: space.sm },
  infoKey: { width: 56, color: colors.muted, fontSize: 14, fontWeight: "700", lineHeight: 21 },
  infoVal: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 21 },
  table: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: "hidden" },
  tr: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border },
  td: { padding: 8, color: colors.text, fontSize: 14, lineHeight: 20 },
  editRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  groupBox: { gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  input: { color: colors.text, fontSize: 15, lineHeight: 21, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: colors.card },
});
