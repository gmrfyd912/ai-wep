import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, DangerZone, ErrorRetry, Label, LoadingView, Screen } from "@/components/ui";
import {
  createExam,
  deleteExam,
  getCourseExams,
  getExam,
  NetworkError,
  updateExam,
  type CourseExams,
  type ExamDiff,
  type ExamKind,
} from "@/lib/api";
import { examErrorKey, localText, parseLocal } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

const KINDS: ExamKind[] = ["ox", "mc", "word", "short"];
const DIFFS: ExamDiff[] = ["easy", "normal", "hard"];
const NONE = "none";
const num = (v: string) => Math.max(0, Math.round(Number(v.replace(",", ".")) || 0));
const strMap = <K extends string>(m: Record<K, number>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, String(v)])) as Record<K, string>;

/** 시험 틀 만들기·고치기: 이름, 평가표 항목, 교재·범위, 유형별 문항 수·배점, 시간·합격점, 난이도, 출제 재료, 날짜·교실 */
export default function ExamEdit() {
  const { t } = useTranslation();
  const p = useLocalSearchParams<{ course: string; id?: string }>();
  const [ctx, setCtx] = useState<CourseExams | null>(null);
  const [failed, setFailed] = useState(false);
  const [title, setTitle] = useState("");
  const [item, setItem] = useState(NONE);
  const [book, setBook] = useState("");
  const [units, setUnits] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<ExamKind, string>>({ ox: "", mc: "", word: "", short: "" });
  const [points, setPoints] = useState<Record<ExamKind, string>>({ ox: "", mc: "", word: "", short: "" });
  const [minutes, setMinutes] = useState("60");
  const [pass, setPass] = useState("60");
  const [diff, setDiff] = useState<Record<ExamDiff, string>>({ easy: "30", normal: "50", hard: "20" });
  const [bank, setBank] = useState("20");
  const [weak, setWeak] = useState(true);
  const [lesson, setLesson] = useState("");
  const [when, setWhen] = useState("");
  const [room, setRoom] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sure, setSure] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const c = await getCourseExams(p.course);
        if (!alive) return;
        setCtx(c);
        if (p.id) {
          const { exam: e } = await getExam(p.id);
          if (!alive) return;
          setTitle(e.title);
          setItem(e.item_id ?? NONE);
          setBook(e.book_id ?? "");
          setUnits(e.units.map((u) => u.key));
          setCounts(strMap(e.counts));
          setPoints(strMap(e.points));
          setMinutes(String(e.minutes));
          setPass(String(e.pass_score));
          setDiff(strMap(e.difficulty));
          setBank(String(e.bank_percent));
          setWeak(e.weak_focus);
          setLesson(e.lesson_note);
          setWhen(e.exam_at ? localText(new Date(e.exam_at)) : "");
          setRoom(e.room);
        } else {
          const b = c.books.find((x) => x.is_current) ?? c.books[0];
          setBook(b?.id ?? "");
          setUnits(b ? b.units.map((u) => u.key) : []);
          setCounts(strMap(c.defaults.counts));
          setPoints(strMap(c.defaults.points));
          setDiff(strMap(c.defaults.difficulty));
        }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [p.course, p.id]);

  if (failed) return <Screen><ErrorRetry /></Screen>;
  if (!ctx) return <Screen><LoadingView /></Screen>;

  const bookObj = ctx.books.find((b) => b.id === book);
  const totalN = KINDS.reduce((s, k) => s + num(counts[k]), 0);
  const totalP = KINDS.reduce((s, k) => s + num(counts[k]) * num(points[k]), 0);
  const diffSum = DIFFS.reduce((s, k) => s + num(diff[k]), 0);
  const toggleUnit = (k: string) => setUnits(units.includes(k) ? units.filter((u) => u !== k) : [...units, k]);

  const save = async () => {
    setErr("");
    if (!title.trim()) return setErr(t("ex_err_ex_title_required"));
    if (diffSum !== 100) return setErr(t("ex_err_ex_diff_sum"));
    let examAt = "";
    if (when.trim()) {
      const dt = parseLocal(when);
      if (!dt) return setErr(t("as_err_timeFormat"));
      examAt = dt.toISOString();
    }
    const body = {
      title: title.trim(),
      item_id: item === NONE ? "" : item,
      book_id: book,
      units: bookObj ? bookObj.units.filter((u) => units.includes(u.key)).map((u) => u.key) : [],
      counts: Object.fromEntries(KINDS.map((k) => [k, num(counts[k])])) as Record<ExamKind, number>,
      points: Object.fromEntries(KINDS.map((k) => [k, num(points[k])])) as Record<ExamKind, number>,
      minutes: num(minutes),
      pass_score: num(pass),
      difficulty: Object.fromEntries(DIFFS.map((k) => [k, num(diff[k])])) as Record<ExamDiff, number>,
      bank_percent: num(bank),
      weak_focus: weak,
      lesson_note: lesson,
      exam_at: examAt,
      room,
    };
    setBusy(true);
    try {
      if (p.id) {
        await updateExam(p.id, body);
        router.back();
      } else {
        const r = await createExam(p.course, body);
        router.replace(`/assess/exam/${r.id}`);
      }
    } catch (e) {
      setErr(t(examErrorKey(e instanceof NetworkError ? e.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!p.id) return;
    if (!sure) return setSure(true);
    setBusy(true);
    try {
      await deleteExam(p.id);
      router.dismiss(2);
    } catch (e) {
      setErr(t(examErrorKey(e instanceof NetworkError ? e.detail?.code : undefined)));
      setBusy(false);
    }
  };

  const input = (value: string, set: (v: string) => void, label: string, w = 64) => (
    <TextInput
      style={[styles.input, { width: w, textAlign: "right" }]}
      value={value}
      onChangeText={set}
      keyboardType="number-pad"
      maxLength={3}
      accessibilityLabel={label}
    />
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t(p.id ? "ex_edit_title" : "ex_edit_title_new") }} />
      <Card style={{ gap: space.sm }}>
        <Label>{t("ex_f_title")}</Label>
        <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder={t("ex_f_titlePh")} placeholderTextColor={colors.faint} maxLength={40} accessibilityLabel={t("ex_f_title")} />
        <Label>{t("ex_f_item")}</Label>
        <Chips
          options={[{ value: NONE, label: t("ex_f_itemNone") }, ...ctx.theory_items.map((i) => ({ value: i.id, label: `${i.name} (${i.weight})` }))]}
          value={item}
          onChange={setItem}
        />
      </Card>

      <Card style={{ gap: space.sm }}>
        <Label>{t("ex_f_book")}</Label>
        {ctx.books.length === 0 ? <Text style={styles.warn}>{t("ex_f_noBook")}</Text> : null}
        {ctx.books.length > 1 ? (
          <Chips options={ctx.books.map((b) => ({ value: b.id, label: b.title || "—" }))} value={book} onChange={(v) => (setBook(v), setUnits(ctx.books.find((b) => b.id === v)?.units.map((u) => u.key) ?? []))} />
        ) : bookObj ? (
          <Text style={styles.name}>{bookObj.title}</Text>
        ) : null}
        {bookObj ? (
          <>
            <View style={styles.rowBetween}>
              <Label>{t("ex_f_units")}</Label>
              <Pressable onPress={() => setUnits(units.length === bookObj.units.length ? [] : bookObj.units.map((u) => u.key))} hitSlop={8} accessibilityRole="button">
                <Text style={styles.link}>{t(units.length === bookObj.units.length ? "ex_f_none" : "ex_f_all")}</Text>
              </Pressable>
            </View>
            {bookObj.units.map((u) => {
              const on = units.includes(u.key);
              return (
                <Pressable key={u.key} onPress={() => toggleUnit(u.key)} style={styles.unitRow} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.primary : colors.faint} />
                  <Text style={[styles.unitText, !on && { color: colors.muted }]} numberOfLines={2}>{u.title}</Text>
                </Pressable>
              );
            })}
            <Text style={styles.small}>{t("ex_f_unitsN", { n: units.length })}</Text>
          </>
        ) : null}
      </Card>

      <Card style={{ gap: space.sm }}>
        <Label>{t("ex_f_counts")}</Label>
        <View style={styles.kindHead}>
          <Text style={[styles.small, { flex: 1 }]} />
          <Text style={[styles.small, styles.col]}>{t("ex_f_count")}</Text>
          <Text style={[styles.small, styles.col]}>{t("ex_f_point")}</Text>
        </View>
        {KINDS.map((k) => (
          <View key={k} style={styles.kindRow}>
            <Text style={[styles.name, { flex: 1 }]}>{t(`ex_kind_${k}`)}</Text>
            {input(counts[k], (v) => setCounts({ ...counts, [k]: v }), `${t(`ex_kind_${k}`)} ${t("ex_f_count")}`)}
            {input(points[k], (v) => setPoints({ ...points, [k]: v }), `${t(`ex_kind_${k}`)} ${t("ex_f_point")}`)}
          </View>
        ))}
        <Text style={[styles.total, totalP !== 100 && { color: colors.warning }]}>{t("ex_f_total", { n: totalN, p: totalP })}</Text>
        {totalP !== 100 ? <Text style={styles.small}>{t("ex_f_totalWarn")}</Text> : null}
        <View style={styles.kindRow}>
          <Text style={[styles.name, { flex: 1 }]}>{t("ex_f_minutes")}</Text>
          {input(minutes, setMinutes, t("ex_f_minutes"))}
        </View>
        <View style={styles.kindRow}>
          <Text style={[styles.name, { flex: 1 }]}>{t("ex_f_pass")}</Text>
          {input(pass, setPass, t("ex_f_pass"))}
        </View>
        <Text style={styles.small}>{t("ex_example")}</Text>
      </Card>

      <Card style={{ gap: space.sm }}>
        <Label>{t("ex_f_diff")}</Label>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          {DIFFS.map((k) => (
            <View key={k} style={{ flex: 1, gap: 4 }}>
              <Text style={styles.small}>{t(`ex_diff_${k}`)}</Text>
              {input(diff[k], (v) => setDiff({ ...diff, [k]: v }), t(`ex_diff_${k}`), 80)}
            </View>
          ))}
        </View>
        {diffSum !== 100 ? <Text style={styles.warn}>{t("ex_f_diffSum", { n: diffSum })}</Text> : null}
        <Label>{t("ex_f_bank")}</Label>
        <Chips options={["0", "20", "40", "60"].map((v) => ({ value: v, label: `${v}%` }))} value={bank} onChange={setBank} />
        <Text style={styles.small}>{t("ex_f_bankHint")}</Text>
        <View style={styles.switchRow}>
          <Text style={[styles.name, { flex: 1 }]}>{t("ex_f_weak")}</Text>
          <Switch value={weak} onValueChange={setWeak} />
        </View>
        <Text style={styles.small}>{t("ex_f_weakHint")}</Text>
        <Label>{t("ex_f_lesson")}</Label>
        <TextInput
          style={[styles.input, { minHeight: 90, textAlignVertical: "top" }]}
          value={lesson}
          onChangeText={setLesson}
          placeholder={t("ex_f_lessonPh")}
          placeholderTextColor={colors.faint}
          multiline
          maxLength={6000}
          accessibilityLabel={t("ex_f_lesson")}
        />
      </Card>

      <Card style={{ gap: space.sm }}>
        <Label>{t("ex_f_when")}</Label>
        <TextInput style={styles.input} value={when} onChangeText={setWhen} placeholder="2026-12-15 09:00" placeholderTextColor={colors.faint} accessibilityLabel={t("ex_f_when")} />
        <Label>{t("ex_f_room")}</Label>
        <TextInput style={styles.input} value={room} onChangeText={setRoom} placeholder={t("ex_f_roomPh")} placeholderTextColor={colors.faint} maxLength={40} accessibilityLabel={t("ex_f_room")} />
      </Card>

      {err ? <Text style={styles.err}>{err}</Text> : null}
      <AppButton label={t("ex_f_save")} icon="checkmark" disabled={busy} onPress={save} />
      {p.id ? (
        <DangerZone>
          <Text style={styles.small}>{t("ex_deleteHint")}</Text>
          <AppButton label={t(sure ? "ex_deleteSure" : "ex_delete")} variant="danger" icon="trash-outline" disabled={busy} onPress={remove} />
        </DangerZone>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14 },
  total: { color: colors.text, fontSize: font.body, fontWeight: "800", textAlign: "right" },
  unitRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 4 },
  unitText: { color: colors.text, fontSize: font.sub, flex: 1 },
  kindHead: { flexDirection: "row", gap: space.sm },
  kindRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  col: { width: 64, textAlign: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  input: {
    color: colors.text,
    fontSize: 16,
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
});
