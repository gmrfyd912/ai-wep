import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, ErrorRetry, Label, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  getCourseAssess,
  NetworkError,
  openPracticeEval,
  saveAssessItems,
  type AssessItem,
  type AssessKind,
  type CourseAssess,
  type PracticeEval,
} from "@/lib/api";
import { assessErrorKey, evalCondition, localText, parseLocal, shortTime } from "@/lib/assess";
import { PROCESSES, WORK_TYPES, positionsOf, type WorkType } from "@/lib/weld";
import { KindPill, WeightSum } from "@/components/AssessParts";
import { ExamSection } from "@/components/ExamSection";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useRoleGuide } from "@/lib/guide";

const MATERIALS = ["CS", "SS", "AL"] as const;
const ANY = "any";

/** 평가 관리 (교사·관리자, 행정 관리자는 보기만): 평가 항목과 가중치 → 실습 평가 회차 → 평가표 */
export default function AssessManage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ course?: string }>();
  const courses = user?.courses ?? [];
  const [courseId, setCourseId] = useState(params.course ?? courses[0]?.id ?? "");
  const [d, setD] = useState<CourseAssess | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [openFor, setOpenFor] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!courseId) return;
    setFailed(false);
    getCourseAssess(courseId)
      .then(setD)
      .catch(() => setFailed(true));
  }, [courseId]);
  useFocusEffect(load);

  useRoleGuide("assess", !!d && d.course.id === courseId);
  if (!courseId) return <Screen><ErrorRetry text={t("board_noCourses")} /></Screen>;
  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d || d.course.id !== courseId) return <Screen><LoadingView /></Screen>;

  const practice = d.items.filter((i) => i.kind === "practice");
  return (
    <Screen>
      <Stack.Screen options={{ title: `${t("as_manage_title")} · ${d.course.name}` }} />
      {courses.length > 1 && !params.course ? (
        <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={courseId} onChange={(v) => (setCourseId(v), setD(null))} />
      ) : null}

      {/* 평가 항목과 가중치 */}
      <Spot id="as.items">
      <View style={styles.rowBetween}>
        <SectionTitle>{t("as_items_title")}</SectionTitle>
        {d.can_edit && !editing ? (
          <Pressable onPress={() => setEditing(true)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.link}>{t("as_items_edit")}</Text>
          </Pressable>
        ) : null}
      </View>
      </Spot>
      {editing ? (
        <ItemsEditor d={d} onDone={(nd) => (nd && setD(nd), setEditing(false))} />
      ) : (
        <Card style={{ gap: space.xs }}>
          {d.items.length === 0 ? <Text style={styles.small}>{t("as_items_empty")}</Text> : null}
          {d.items.map((i) => (
            <View key={i.id} style={styles.itemRow}>
              <KindPill kind={i.kind} />
              <Text style={[styles.name, { flex: 1 }]}>{i.name}</Text>
              <Text style={styles.weight}>{t("as_weightN", { n: i.weight })}</Text>
            </View>
          ))}
          <WeightSum sum={d.weight_sum} />
        </Card>
      )}

      <Spot id="as.sheet" style={{ gap: space.md }}>
      <AppButton label={t("as_sheet_open")} icon="grid-outline" variant="secondary" onPress={() => router.push({ pathname: "/assess/sheet", params: { course: d.course.id } })} />
      <AppButton label={t("fin_open")} icon="ribbon-outline" variant="secondary" onPress={() => router.push({ pathname: "/assess/final", params: { course: d.course.id } })} />
      <AppButton label={t("pf_courseTitle")} icon="briefcase-outline" variant="secondary" onPress={() => router.push({ pathname: "/portfolio-course", params: { course: d.course.id } })} />
      </Spot>

      {/* 이론 시험 */}
      <Spot id="as.exam">
        <ExamSection courseId={d.course.id} />
      </Spot>

      {/* 실습 평가 회차 */}
      <Spot id="as.evals">
        <SectionTitle>{t("as_evals_title")}</SectionTitle>
      </Spot>
      {practice.length === 0 ? <Text style={styles.small}>{t("as_evals_needItem")}</Text> : null}
      {practice.map((i) => (
        <Card key={i.id} style={{ gap: space.sm }}>
          <View style={styles.rowBetween}>
            <Text style={styles.title}>{i.name}</Text>
            <Text style={styles.weight}>{t("as_weightN", { n: i.weight })}</Text>
          </View>
          {i.evals.length === 0 ? <Text style={styles.small}>{t("as_evals_none")}</Text> : null}
          {i.evals.map((e) => (
            <EvalLine key={e.id} e={e} students={d.student_count} />
          ))}
          {d.can_grade ? (
            openFor === i.id ? (
              <OpenEvalForm item={i} onDone={(ok) => (setOpenFor(null), ok && load())} />
            ) : (
              <AppButton label={t("as_open_btn")} icon="add-circle-outline" variant="secondary" onPress={() => setOpenFor(i.id)} />
            )
          ) : null}
        </Card>
      ))}
      <Text style={styles.small}>{t("as_manage_legend")}</Text>
    </Screen>
  );
}

function stateStyle(s: PracticeEval["state"]) {
  return s === "open" ? [colors.successDim, colors.success] : s === "upcoming" ? ["#E8F0FE", "#2F6FDB"] : [colors.cardAlt, colors.muted];
}

function EvalLine({ e, students }: { e: PracticeEval; students: number }) {
  const { t } = useTranslation();
  const [bg, fg] = stateStyle(e.state);
  return (
    <Pressable
      onPress={() => router.push(`/assess/eval/${e.id}`)}
      style={({ pressed }) => [styles.evalLine, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
    >
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={[styles.pill, { backgroundColor: bg }]}>
            <Text style={[styles.pillText, { color: fg }]}>{t(`as_state_${e.state}`)}</Text>
          </View>
          <Text style={styles.small}>{`${shortTime(e.starts_at)} ~ ${shortTime(e.closed_at ?? e.ends_at)}`}</Text>
        </View>
        <Text style={styles.cond}>{evalCondition(t, e)}</Text>
        <Text style={styles.small}>
          {t("as_eval_counts", { up: e.submitted ?? 0, all: students, done: e.confirmed ?? 0 })}
          {e.waiting ? ` · ${t("as_eval_waitingN", { n: e.waiting })}` : ""}
        </Text>
      </View>
      {e.waiting ? <View style={styles.dot} /> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

type Row = { id?: string; name: string; kind: AssessKind; weight: string };

function ItemsEditor({ d, onDone }: { d: CourseAssess; onDone: (nd: CourseAssess | null) => void }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[]>(
    d.items.length
      ? d.items.map((i) => ({ id: i.id, name: i.name, kind: i.kind, weight: String(i.weight) }))
      : [{ name: "", kind: "practice", weight: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (n: number, p: Partial<Row>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...p } : r)));
  const sum = rows.reduce((s, r) => s + (Number(r.weight.replace(",", ".")) || 0), 0);
  const save = async () => {
    setErr("");
    const items = rows.map((r) => ({ id: r.id, name: r.name.trim(), kind: r.kind, weight: Number(r.weight.replace(",", ".")) || 0 }));
    if (items.some((i) => !i.name)) return setErr(t("as_err_name_required"));
    if (items.some((i) => i.weight < 0 || i.weight > 100)) return setErr(t("as_err_weight"));
    setBusy(true);
    try {
      onDone(await saveAssessItems(d.course.id, items));
    } catch (e) {
      const det = e instanceof NetworkError ? (e.detail as { code?: string; name?: string } | null) : null;
      setErr(t(assessErrorKey(det?.code), { name: det?.name ?? "" }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={{ gap: space.sm }}>
      {rows.map((r, n) => (
        <View key={r.id ?? `new${n}`} style={styles.editRow}>
          <View style={{ flex: 1, gap: 6 }}>
            <TextInput
              style={styles.input}
              value={r.name}
              onChangeText={(v) => set(n, { name: v })}
              placeholder={t("as_items_namePh")}
              placeholderTextColor={colors.faint}
              maxLength={40}
              accessibilityLabel={t("as_col_item")}
            />
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              {(["theory", "practice"] as const).map((k) => (
                <Pressable key={k} onPress={() => set(n, { kind: k })} style={[styles.kindBtn, r.kind === k && styles.kindOn]} accessibilityRole="button" accessibilityState={{ selected: r.kind === k }}>
                  <Text style={[styles.kindText, r.kind === k && { color: colors.primaryText }]}>{t(k === "theory" ? "as_kind_theory" : "as_kind_practice")}</Text>
                </Pressable>
              ))}
              <View style={{ flex: 1 }} />
              <Text style={styles.small}>{t("as_col_weight")}</Text>
              <TextInput
                style={[styles.input, { width: 64, textAlign: "right" }]}
                value={r.weight}
                onChangeText={(v) => set(n, { weight: v })}
                keyboardType="decimal-pad"
                placeholder="20"
                placeholderTextColor={colors.faint}
                maxLength={5}
                accessibilityLabel={t("as_col_weight")}
              />
            </View>
          </View>
          <Pressable onPress={() => setRows(rows.filter((_, i) => i !== n))} hitSlop={8} accessibilityLabel={t("as_items_remove")} style={{ padding: 4 }}>
            <Ionicons name="trash-outline" size={20} color={colors.danger} />
          </Pressable>
        </View>
      ))}
      <Pressable onPress={() => setRows([...rows, { name: "", kind: "practice", weight: "" }])} style={styles.addRow} accessibilityRole="button">
        <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
        <Text style={styles.link}>{t("as_items_add")}</Text>
      </Pressable>
      <WeightSum sum={Math.round(sum * 100) / 100} />
      <Text style={styles.small}>{t("as_items_hint")}</Text>
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("common_cancel")} variant="secondary" disabled={busy} onPress={() => onDone(null)} />
        </View>
        <View style={{ flex: 1 }}>
          <AppButton label={t("as_save")} icon="checkmark" disabled={busy} onPress={save} />
        </View>
      </View>
    </Card>
  );
}

type EndKey = "h1" | "h2" | "h4" | "today18" | "custom";

function OpenEvalForm({ item, onDone }: { item: AssessItem; onDone: (ok: boolean) => void }) {
  const { t } = useTranslation();
  const [work, setWork] = useState<WorkType>("plate");
  const [proc, setProc] = useState<string>(ANY);
  const [pos, setPos] = useState<string>(ANY);
  const [mat, setMat] = useState<string>(ANY);
  const [startNow, setStartNow] = useState(true);
  const [startText, setStartText] = useState(localText(new Date()));
  const [end, setEnd] = useState<EndKey>("h2");
  const [endText, setEndText] = useState("");
  const [tries, setTries] = useState("1");
  const [back, setBack] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const canBack = work === "plate" && !pos.endsWith("F"); // 이면은 평판 맞대기만

  const submit = async () => {
    setErr("");
    const start = startNow ? new Date() : parseLocal(startText);
    if (!start) return setErr(t("as_err_timeFormat"));
    let endAt: Date | null = null;
    if (end === "custom") endAt = parseLocal(endText);
    else if (end === "today18") {
      endAt = new Date(start);
      endAt.setHours(18, 0, 0, 0);
    } else endAt = new Date(start.getTime() + { h1: 1, h2: 2, h4: 4 }[end] * 3600_000);
    if (!endAt) return setErr(t("as_err_timeFormat"));
    if (endAt <= start || endAt <= new Date()) return setErr(t("as_err_bad_time"));
    setBusy(true);
    try {
      await openPracticeEval(item.id, {
        work_type: work,
        process: proc === ANY ? null : proc,
        position: pos === ANY ? null : pos,
        material: mat === ANY ? null : mat,
        starts_at: start.toISOString(),
        ends_at: endAt.toISOString(),
        max_tries: Number(tries),
        back_required: back && canBack,
        note: note.trim(),
      });
      onDone(true);
    } catch (e) {
      setErr(t(assessErrorKey(e instanceof NetworkError ? e.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };
  const anyOpt = { value: ANY, label: t("as_open_any") };
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{t("as_open_title", { name: item.name })}</Text>
      <Label>{t("work_label")}</Label>
      <Chips options={WORK_TYPES.map((w) => ({ value: w, label: t(`work_${w}`) }))} value={work} onChange={(w) => (setWork(w), setPos(ANY))} />
      <Label>{t("upload_process")}</Label>
      <Chips options={[anyOpt, ...PROCESSES.map((v) => ({ value: v, label: v }))]} value={proc} onChange={setProc} />
      <Label>{t("upload_position")}</Label>
      <Chips options={[anyOpt, ...positionsOf(work).map((v) => ({ value: v, label: v }))]} value={pos} onChange={setPos} />
      <Label>{t("upload_material")}</Label>
      <Chips options={[anyOpt, ...MATERIALS.map((v) => ({ value: v, label: v }))]} value={mat} onChange={setMat} />

      <Label>{t("as_open_start")}</Label>
      <Chips
        options={[{ value: "now", label: t("as_open_now") }, { value: "custom", label: t("as_open_custom") }]}
        value={startNow ? "now" : "custom"}
        onChange={(v) => setStartNow(v === "now")}
      />
      {!startNow ? (
        <TextInput style={styles.input} value={startText} onChangeText={setStartText} placeholder="2026-12-10 13:00" placeholderTextColor={colors.faint} accessibilityLabel={t("as_open_start")} />
      ) : null}
      <Label>{t("as_open_end")}</Label>
      <Chips
        options={(["h1", "h2", "h4", "today18", "custom"] as const).map((k) => ({ value: k, label: t(`as_open_${k}`) }))}
        value={end}
        onChange={setEnd}
      />
      {end === "custom" ? (
        <TextInput style={styles.input} value={endText} onChangeText={setEndText} placeholder="2026-12-10 17:00" placeholderTextColor={colors.faint} accessibilityLabel={t("as_open_end")} />
      ) : null}
      {end === "custom" || !startNow ? <Text style={styles.small}>{t("as_open_timeHint")}</Text> : null}

      <Label>{t("as_open_tries")}</Label>
      <Chips options={["1", "2", "3"].map((v) => ({ value: v, label: t("as_open_triesN", { n: Number(v) }) }))} value={tries} onChange={setTries} />
      {Number(tries) > 1 ? <Text style={styles.small}>{t("as_open_triesHint")}</Text> : null}
      {canBack ? (
        <View style={styles.switchRow}>
          <Text style={[styles.name, { flex: 1 }]}>{t("as_open_back")}</Text>
          <Switch value={back} onValueChange={setBack} />
        </View>
      ) : null}
      <TextInput
        style={[styles.input, { minHeight: 44 }]}
        value={note}
        onChangeText={setNote}
        placeholder={t("as_open_notePh")}
        placeholderTextColor={colors.faint}
        maxLength={300}
        multiline
        accessibilityLabel={t("as_open_notePh")}
      />
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("common_cancel")} variant="secondary" disabled={busy} onPress={() => onDone(false)} />
        </View>
        <View style={{ flex: 1.3 }}>
          <AppButton label={t("as_open_submit")} icon="ribbon-outline" disabled={busy} onPress={submit} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "800" },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  weight: { color: colors.text, fontSize: font.sub, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  cond: { color: colors.text, fontSize: font.sub, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "800" },
  sumRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  evalLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  editRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start", paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  input: {
    color: colors.text,
    fontSize: 16,
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  kindBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  kindOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  kindText: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  addRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  form: { gap: space.sm, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.md },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
