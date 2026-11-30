import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, ErrorRetry, Label, LoadingView, Screen } from "@/components/ui";
import {
  acceptAiMarks,
  aiMarkExam,
  getExamReportLinks,
  getExamResults,
  NetworkError,
  saveExamResult,
  setResultsOpen,
  type ExamResults,
  type ResultQuestion,
} from "@/lib/api";
import { ReportDownloads } from "@/components/ReportDownloads";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, scoreColor, space } from "@/theme";

const CIRCLE = "①②③④";
const norm = (v: string) => v.replace(/[\s\-·.,()]/g, "").toLowerCase();

/** 종이 시험 점수 입력: 교육생마다 형(A/B)과 답을 넣으면 OX·4지선다·단답형은 자동 채점, 서술형은 점수 입력 → 평가표에 반영 */
export default function ExamScores() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<ExamResults | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    getExamResults(id)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id]);
  useFocusEffect(load);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const done = d.students.filter((s) => s.result).length;
  const scored = d.students.filter((s) => s.result && s.result.score != null);
  const avg = scored.length ? Math.round((scored.reduce((a, s) => a + (s.result!.score ?? 0), 0) / scored.length) * 10) / 10 : null;
  const idx = d.students.findIndex((s) => s.id === open);

  return (
    <Screen>
      <Stack.Screen options={{ title: t("ex_scores_title") }} />
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{d.exam.title}</Text>
        <Text style={styles.small}>{t("ex_scores_info", { course: d.exam.course_name, max: d.exam.max_score, pass: d.exam.pass_score })}</Text>
        <Text style={styles.name}>{t("ex_scores_done", { n: done, all: d.students.length })}{avg != null ? ` · ${t("ex_scores_avg", { n: avg })}` : ""}</Text>
        {!d.exam.item_id ? <Text style={styles.warn}>{t("ex_scores_noItem")}</Text> : null}
      </Card>
      <GradingPanel d={d} onChanged={load} />
      {d.students.map((s, i) =>
        open === s.id ? (
          <ResultEditor
            key={s.id}
            d={d}
            student={s}
            onClose={() => setOpen(null)}
            onSaved={(next) => {
              load();
              setOpen(next && i + 1 < d.students.length ? d.students[i + 1].id : null);
            }}
          />
        ) : (
          <Pressable key={s.id} onPress={() => setOpen(s.id)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} accessibilityRole="button">
            <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{s.name}</Text>
            {s.result ? (
              s.result.absent ? (
                <Text style={styles.small}>{t("ex_scores_absent")}</Text>
              ) : !s.result.submitted ? (
                <Text style={styles.small}>{t("ex_scores_appDoing")}</Text>
              ) : (
                <>
                  {s.result.mode === "app" && d.exam.has_short && !s.result.graded ? (
                    <Text style={styles.needPill}>{t("ex_mark_need")}</Text>
                  ) : null}
                  <Text style={styles.small}>{`${s.result.mode === "app" ? `${t("ex_scores_app")} · ` : ""}${t("ex_paper_form", { f: s.result.form })}`}</Text>
                  <Text style={[styles.score, { color: scoreColor(s.result.score ?? 0) }]}>{s.result.score}</Text>
                </>
              )
            ) : (
              <Text style={styles.faint}>{t("ex_scores_none")}</Text>
            )}
            <Ionicons name="chevron-forward" size={18} color={colors.faint} />
          </Pressable>
        ),
      )}
      {idx < 0 ? (
        <View style={styles.legend}>
          <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
          <Text style={[styles.small, { flex: 1 }]}>{t("ex_scores_legend")}</Text>
        </View>
      ) : null}
    </Screen>
  );
}

function ResultEditor({
  d,
  student,
  onClose,
  onSaved,
}: {
  d: ExamResults;
  student: ExamResults["students"][number];
  onClose: () => void;
  onSaved: (next: boolean) => void;
}) {
  const { t } = useTranslation();
  const r = student.result;
  const [form, setForm] = useState<"A" | "B">(r?.form ?? "A");
  const [absent, setAbsent] = useState(r?.absent ?? false);
  const app = r?.mode === "app";
  const [answers, setAnswers] = useState<Record<string, number | string>>(r?.answers ?? {});
  // 교사가 아직 확정하지 않은 앱 답안이면 서술형 칸에 AI 예비 점수를 미리 넣어 둔다 (저장해야 확정)
  const [marks, setMarks] = useState<Record<string, string>>(() => {
    const m = Object.fromEntries(Object.entries(r?.marks ?? {}).map(([k, v]) => [k, String(v)]));
    if (app && r && !r.graded) for (const [k, v] of Object.entries(r.ai_marks ?? {})) m[k] = String(v.score);
    return m;
  });
  const [wordOverride, setWordOverride] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const qs = d.forms[form];
  const set = (qid: string, v: number | string) => setAnswers({ ...answers, [qid]: v });

  const wordOk = (q: ResultQuestion) => {
    if (q.id in wordOverride) return wordOverride[q.id];
    if (r && r.form === form && q.id in (r.marks ?? {}) && answers[q.id] === r.answers[q.id]) return (r.marks[q.id] ?? 0) > 0;
    const a = String(answers[q.id] ?? "");
    return !!a.trim() && [q.model_answer, ...q.accept].some((x) => norm(x) === norm(a));
  };
  // 화면에서 바로 보이는 합계 (저장하면 서버가 다시 계산)
  const live = absent
    ? null
    : qs.reduce((sum, q) => {
        if (q.kind === "ox" || q.kind === "mc") return sum + (answers[q.id] === q.answer ? q.points : 0);
        if (q.kind === "word") return sum + (wordOk(q) ? q.points : 0);
        return sum + Math.min(q.points, Math.max(0, Number(marks[q.id]) || 0));
      }, 0);

  const save = async (next: boolean) => {
    setErr("");
    setBusy(true);
    try {
      const m: Record<string, number | null> = {};
      for (const q of qs) {
        if (q.kind === "short") m[q.id] = marks[q.id]?.trim() ? Number(marks[q.id]) : null;
        if (q.kind === "word") m[q.id] = wordOk(q) ? q.points : 0;
      }
      await saveExamResult(d.exam.id, student.id, { form, absent, answers: absent ? {} : answers, marks: absent ? {} : m });
      onSaved(next);
    } catch (x) {
      setErr(t(examErrorKey(x instanceof NetworkError ? x.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: space.sm, borderWidth: 1.5, borderColor: colors.primary }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[styles.title, { flex: 1 }]}>{student.name}</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={t("ex_close")}>
          <Ionicons name="close" size={22} color={colors.muted} />
        </Pressable>
      </View>
      {app ? (
        <Text style={styles.small}>{t("ex_scores_appNote", { f: form })}</Text>
      ) : (
        <View style={styles.switchRow}>
          <Text style={[styles.name, { flex: 1 }]}>{t("ex_scores_absentSwitch")}</Text>
          <Switch value={absent} onValueChange={setAbsent} />
        </View>
      )}
      {!absent ? (
        <>
          {!app ? (
            <>
              <Label>{t("ex_scores_form")}</Label>
              <Chips options={(["A", "B"] as const).map((f) => ({ value: f, label: t("ex_paper_form", { f }) }))} value={form} onChange={(f) => (setForm(f), setAnswers({}), setWordOverride({}))} />
            </>
          ) : null}
          {qs.map((q) => (
            <View key={q.id} style={styles.qRow}>
              <Text style={styles.qNo}>{q.no}</Text>
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={styles.qText} numberOfLines={1}>{q.question}</Text>
                {q.kind === "ox" || q.kind === "mc" ? (
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {(q.kind === "ox" ? ["O", "X"] : CIRCLE.split("")).map((label, i) => {
                      const on = answers[q.id] === i;
                      const right = on && i === q.answer;
                      return (
                        <Pressable
                          key={i}
                          onPress={() => set(q.id, i)}
                          style={[styles.pick, on && (right ? styles.pickRight : styles.pickWrong)]}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                          accessibilityLabel={`${q.no} ${label}`}
                        >
                          <Text style={[styles.pickText, on && { color: right ? colors.success : colors.danger }]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                {q.kind === "word" ? (
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                    <TextInput
                      style={[styles.input, { flex: 1, minWidth: 0 }]}
                      value={String(answers[q.id] ?? "")}
                      onChangeText={(v) => (set(q.id, v), setWordOverride(({ [q.id]: _, ...rest }) => rest))}
                      placeholder={t("ex_scores_wordPh")}
                      placeholderTextColor={colors.faint}
                      accessibilityLabel={`${q.no} ${t("ex_scores_wordPh")}`}
                    />
                    <Pressable onPress={() => setWordOverride({ ...wordOverride, [q.id]: !wordOk(q) })} style={[styles.pick, wordOk(q) ? styles.pickRight : styles.pickWrong]} accessibilityRole="button">
                      <Text style={[styles.pickText, { color: wordOk(q) ? colors.success : colors.danger }]}>{t(wordOk(q) ? "ex_scores_right" : "ex_scores_wrong")}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {q.kind === "word" ? <Text style={styles.small}>{`${t("ex_q_answer")}: ${[q.model_answer, ...q.accept].join(", ")}`}</Text> : null}
                {q.kind === "short" ? (
                  <>
                    {app ? <Text style={styles.essay}>{String(answers[q.id] ?? "") || t("ex_scores_noEssay")}</Text> : null}
                    {app && r?.ai_marks?.[q.id] ? (
                      <View style={styles.aiBox}>
                        <Ionicons name="sparkles-outline" size={14} color={colors.primary} />
                        <Text style={[styles.small, { flex: 1, color: colors.text }]}>
                          {t("ex_ai_suggest", { n: r.ai_marks[q.id].score, max: q.points })}
                          {r.ai_marks[q.id].reason ? ` · ${r.ai_marks[q.id].reason}` : ""}
                        </Text>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                      <TextInput
                        style={[styles.input, { width: 80, textAlign: "right" }]}
                        value={marks[q.id] ?? ""}
                        onChangeText={(v) => setMarks({ ...marks, [q.id]: v })}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        placeholderTextColor={colors.faint}
                        accessibilityLabel={`${q.no} ${t("ex_e_score")}`}
                      />
                      <Text style={styles.small}>{`/ ${q.points}`}</Text>
                    </View>
                    <Text style={styles.small}>{q.rubric.map((x) => `${x.point}(${x.score})`).join(" · ")}</Text>
                  </>
                ) : null}
              </View>
              <Text style={styles.pts}>{q.points}</Text>
            </View>
          ))}
          <Text style={styles.total}>{t("ex_scores_live", { raw: Math.round((live ?? 0) * 10) / 10, max: d.exam.max_score, n: d.exam.max_score ? Math.round(((live ?? 0) * 1000) / d.exam.max_score) / 10 : 0 })}</Text>
        </>
      ) : (
        <Text style={styles.small}>{t("ex_scores_absentHint")}</Text>
      )}
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("ex_f_save")} variant="secondary" icon="checkmark" disabled={busy} onPress={() => save(false)} />
        </View>
        <View style={{ flex: 1.3 }}>
          <AppButton label={t("ex_scores_saveNext")} icon="arrow-forward" disabled={busy} onPress={() => save(true)} />
        </View>
      </View>
    </Card>
  );
}

/** 채점 마무리: 서술형 AI 예비 채점(관리자가 켠 경우)·AI 점수 모두 확정·결과 공개·결과표 내려받기 (평가 E5) */
function GradingPanel({ d, onChanged }: { d: ExamResults; onChanged: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const e = d.exam;
  const appDone = d.students.filter((s) => s.result?.mode === "app" && s.result.submitted);
  const need = e.has_short ? appDone.filter((s) => !s.result!.graded) : [];
  const shortIds = d.forms.A.filter((q) => q.kind === "short").map((q) => q.id);
  const ready = need.filter((s) => shortIds.every((q) => q in (s.result!.ai_marks ?? {})));
  const running = e.ai_status === "running";

  // AI 채점 중이면 3초마다 다시 읽기
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(onChanged, 3000);
    return () => clearInterval(iv);
  }, [running, onChanged]);

  const act = async (fn: () => Promise<unknown>, done?: (r: unknown) => string) => {
    setErr("");
    setMsg("");
    setBusy(true);
    try {
      const r = await fn();
      if (done) setMsg(done(r));
      onChanged();
    } catch (x) {
      const det = x instanceof NetworkError ? (x.detail as { code?: string; n?: number } | null) : null;
      setErr(t(examErrorKey(det?.code), { n: det?.n ?? 0 }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: space.sm }}>
      <Text style={styles.name}>{t("ex_mark_title")}</Text>
      {e.has_short && appDone.length ? (
        <>
          {!e.ai_enabled ? (
            <Text style={styles.small}>{t("ex_ai_off")}</Text>
          ) : running ? (
            <Text style={[styles.small, { color: colors.primary, fontWeight: "800" }]}>{t("ex_ai_running", { done: e.ai_done, total: e.ai_total || "…" })}</Text>
          ) : !need.length ? null : ready.length === need.length ? (
            <Text style={styles.small}>{t("ex_ai_hint")}</Text>
          ) : (
            <>
              <AppButton
                label={t(e.ai_status === "done" ? "ex_ai_runMore" : "ex_ai_run")}
                icon="sparkles-outline"
                variant="secondary"
                disabled={busy}
                onPress={() => act(() => aiMarkExam(e.id))}
              />
              <Text style={styles.small}>{t("ex_ai_hint")}</Text>
            </>
          )}
          {e.ai_error ? <Text style={styles.warn}>{t("ex_ai_err")}</Text> : null}
          {ready.length ? (
            <AppButton
              label={t("ex_ai_acceptAll", { n: ready.length })}
              icon="checkmark-done-outline"
              disabled={busy || running}
              onPress={() => act(() => acceptAiMarks(e.id), (r) => t("ex_ai_accepted", { n: (r as { accepted: number }).accepted }))}
            />
          ) : null}
          <Text style={[styles.small, need.length ? { color: colors.warning, fontWeight: "800" } : null]}>
            {need.length ? t("ex_mark_left", { n: need.length }) : t("ex_mark_allDone")}
          </Text>
        </>
      ) : null}
      <View style={styles.openRow}>
        <Ionicons name={e.results_open ? "eye-outline" : "eye-off-outline"} size={18} color={e.results_open ? colors.success : colors.muted} />
        <Text style={[styles.name, { flex: 1, color: e.results_open ? colors.success : colors.text }]}>
          {t(e.results_open ? "ex_open_on" : "ex_open_off")}
        </Text>
      </View>
      <AppButton
        label={t(e.results_open ? "ex_open_close" : "ex_open_do")}
        icon={e.results_open ? "eye-off-outline" : "eye-outline"}
        variant={e.results_open ? "secondary" : "primary"}
        disabled={busy || (!e.results_open && (need.length > 0 || e.app_status === "open"))}
        onPress={() => act(() => setResultsOpen(e.id, !e.results_open))}
      />
      <Text style={styles.small}>{t(e.results_open ? "ex_open_onHint" : need.length ? "ex_open_needHint" : "ex_open_hint")}</Text>
      {msg ? <Text style={[styles.small, { color: colors.success, fontWeight: "800" }]}>{msg}</Text> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <ReportDownloads title={t("ex_report_exam")} hint={t("ex_report_examHint")} getLinks={() => getExamReportLinks(e.id)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  faint: { color: colors.faint, fontSize: 13 },
  warn: { color: colors.warning, fontSize: 13, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14 },
  score: { fontSize: font.body, fontWeight: "800", minWidth: 40, textAlign: "right" },
  total: { color: colors.text, fontSize: font.body, fontWeight: "800", textAlign: "right" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  qRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start", paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border },
  qNo: { color: colors.text, fontSize: font.body, fontWeight: "900", width: 24, paddingTop: 2 },
  qText: { color: colors.muted, fontSize: 13 },
  pts: { color: colors.faint, fontSize: 12, paddingTop: 2 },
  pick: { minWidth: 44, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: "center" },
  pickRight: { borderColor: colors.success, backgroundColor: colors.successDim },
  pickWrong: { borderColor: colors.danger, backgroundColor: "#FDECEC" },
  pickText: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  legend: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  openRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.border },
  needPill: { color: colors.warning, backgroundColor: colors.warningDim, fontSize: 12, fontWeight: "800", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, overflow: "hidden" },
  aiBox: { flexDirection: "row", gap: 6, alignItems: "flex-start", backgroundColor: colors.primaryDim, borderRadius: radius.md, padding: 8 },
  essay: { color: colors.text, fontSize: font.body, lineHeight: 22, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm },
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
