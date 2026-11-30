import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { ExamAfter, RetakeInfo } from "@/components/ExamAfter";
import { ExamStatePill } from "@/components/ExamSection";
import { AppButton, Card, Chips, ErrorRetry, Label, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  API_URL,
  getPaperLinks,
  type PaperLink,
  addExamQuestion,
  bankExamQuestion,
  checkExamQuestion,
  checkExamQuestions,
  deleteExamQuestion,
  editExamQuestion,
  generateExam,
  getExam,
  getExamPage,
  linkExamItem,
  lockExam,
  NetworkError,
  regenExamQuestion,
  unlockExam,
  type ExamDetail,
  type ExamDiff,
  type ExamKind,
  type ExamQuestion,
  type QuestionBody,
} from "@/lib/api";
import { examErrorKey, shortTime } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

const KINDS: ExamKind[] = ["ox", "mc", "word", "short"];
const DIFFS: ExamDiff[] = ["easy", "normal", "hard"];
type Filter = "all" | "todo" | "flag";
const errKey = (e: unknown) => examErrorKey(e instanceof NetworkError ? e.detail?.code : undefined);

/** 이론 시험 검토: 출제 → 문항마다 확인(고치기·다시 만들기·은행에서 바꾸기·근거 쪽) → 확정(A/B형) */
export default function ExamReview() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<ExamDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [itemMsg, setItemMsg] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    getExam(id)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id]);
  useFocusEffect(load);

  // 만드는 중이면 3초마다 다시 읽기
  const generating = d?.exam.status === "generating";
  useEffect(() => {
    if (!generating) return;
    timer.current = setInterval(load, 3000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [generating, load]);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const e = d.exam;
  const locked = e.status === "locked";
  const qs = d.questions.filter((q) => (filter === "todo" ? !q.checked : filter === "flag" ? q.flags.length > 0 : true));
  const left = d.questions.filter((q) => !q.checked).length;
  const canSelect = !locked && !generating;
  const picked = d.questions.filter((q) => sel.has(q.id));
  const pickedFlag = picked.filter((q) => q.flags.length > 0).length;
  const pickedTodo = picked.filter((q) => !q.checked).length;
  const pickedDone = picked.length - pickedTodo;
  const allOn = qs.length > 0 && qs.every((q) => sel.has(q.id));
  const toggle = (qid: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(qid)) n.delete(qid);
      else n.add(qid);
      return n;
    });
  const toggleAll = () =>
    setSel((s) => {
      const n = new Set(s);
      if (allOn) qs.forEach((q) => n.delete(q.id));
      else qs.forEach((q) => n.add(q.id));
      return n;
    });
  const bulk = (checked: boolean) =>
    act(async () => {
      setNote("");
      const ids = picked.filter((q) => q.checked !== checked).map((q) => q.id);
      const r = await checkExamQuestions(id, ids, checked);
      setSel(new Set(r.skipped));
      setNote(r.skipped.length ? t("ex_bulk_skipped", { n: r.skipped.length }) : t(checked ? "ex_bulk_doneOk" : "ex_bulk_undoneOk", { n: r.done }));
    });
  const mismatch = KINDS.filter((k) => d.stats.by_kind[k].have !== d.stats.by_kind[k].target)
    .map((k) => `${t(`ex_kind_${k}`)} ${d.stats.by_kind[k].have}/${d.stats.by_kind[k].target}`)
    .join(", ");

  const act = async (fn: () => Promise<unknown>) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
      load();
    } catch (x) {
      setErr(t(errKey(x)));
    } finally {
      setBusy(false);
    }
  };
  const gen = (replace: boolean) => act(() => generateExam(id, replace));

  return (
    <Screen>
      <Stack.Screen options={{ title: e.title }} />
      <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ExamStatePill s={e.status} />
          <Text style={styles.title} numberOfLines={1}>{e.title}</Text>
        </View>
        <Text style={styles.small}>{t("ex_r_info", { course: e.course_name, min: e.minutes, pass: e.pass_score })}</Text>
        {e.exam_at || e.room ? <Text style={styles.small}>{[e.exam_at ? shortTime(e.exam_at) : "", e.room].filter(Boolean).join(" · ")}</Text> : null}
        {e.retake ? null : (
          <Text style={[styles.small, !e.item_name && styles.warn]}>{e.item_name ? t("ex_line_item", { name: e.item_name }) : t("ex_line_noItem")}</Text>
        )}
        {e.book_title ? <Text style={styles.small}>{t("ex_r_range", { book: e.book_title, n: e.units.length })}</Text> : null}
        {!locked && !generating ? (
          <AppButton label={t("ex_r_settings")} icon="options-outline" variant="secondary" onPress={() => router.push({ pathname: "/assess/exam/edit", params: { course: e.course_id, id } })} />
        ) : null}
      </Card>

      <RetakeInfo d={d} />

      {/* 평가표 항목 (시험 뒤에도 바꿀 수 있음, 재시험은 원래 시험 항목으로) */}
      {e.retake_of ? null : (
        <Card style={{ gap: space.sm }}>
          <Label>{t("ex_f_item")}</Label>
          {e.theory_items.length ? (
            <Chips
              options={[{ value: "", label: t("ex_f_itemNone") }, ...e.theory_items.map((i) => ({ value: i.id, label: `${i.name} (${i.weight})` }))]}
              value={e.item_id ?? ""}
              onChange={(v) =>
                act(async () => {
                  setItemMsg("");
                  const r = await linkExamItem(id, v);
                  if (r.moved) setItemMsg(t("ex_item_moved", { n: r.moved }));
                })
              }
            />
          ) : (
            <Text style={styles.warn}>{t("ex_item_noTheory")}</Text>
          )}
          <Text style={styles.small}>{t("ex_item_hint")}</Text>
          {itemMsg ? <Text style={{ color: colors.success, fontSize: 13 }}>{itemMsg}</Text> : null}
        </Card>
      )}

      {/* 출제 */}
      {!locked ? (
        <Card style={{ gap: space.sm }}>
          {generating ? (
            <View style={styles.genBox}>
              <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
              <Text style={[styles.name, { flex: 1 }]}>{t("ex_r_generating", { done: e.gen_done, total: e.gen_total || "…" })}</Text>
            </View>
          ) : (
            <>
              {d.questions.length < e.target ? (
                <AppButton
                  label={t(d.questions.length ? "ex_r_generateMore" : "ex_r_generate", { n: e.target - d.questions.length })}
                  icon="sparkles-outline"
                  disabled={busy}
                  onPress={() => gen(false)}
                />
              ) : null}
              {d.questions.some((q) => !q.checked && q.source !== "teacher") ? (
                <AppButton label={t("ex_r_regenAll")} icon="refresh-outline" variant="secondary" disabled={busy} onPress={() => gen(true)} />
              ) : null}
              <Text style={styles.small}>{t("ex_r_genHint")}</Text>
              {e.gen_error ? <Text style={styles.warn}>{t("ex_r_genErr")}</Text> : null}
            </>
          )}
        </Card>
      ) : null}

      {/* 틀과 맞는지 */}
      {d.questions.length ? <StatsCard d={d} /> : null}

      {err ? <Text style={styles.err}>{err}</Text> : null}

      {/* 문항 */}
      {d.questions.length ? (
        <>
          <View style={styles.rowBetween}>
            <SectionTitle>{t("ex_r_questions")}</SectionTitle>
            <Text style={[styles.progress, left === 0 && { color: colors.success }]}>{t("ex_r_progress", { n: d.questions.length - left, total: d.questions.length })}</Text>
          </View>
          <Chips
            options={(["all", "todo", "flag"] as const).map((f) => ({
              value: f,
              label: `${t(`ex_filter_${f}`)} ${f === "all" ? d.questions.length : f === "todo" ? left : d.questions.filter((q) => q.flags.length).length}`,
            }))}
            value={filter}
            onChange={setFilter}
          />
          {canSelect && qs.length ? (
            <Card style={{ gap: space.sm }}>
              <Pressable onPress={toggleAll} style={styles.selAll} accessibilityRole="checkbox" accessibilityState={{ checked: allOn }}>
                <Ionicons name={allOn ? "checkbox" : "square-outline"} size={24} color={allOn ? colors.primary : colors.muted} />
                <Text style={[styles.name, { flex: 1 }]}>{t("ex_bulk_all", { n: qs.length })}</Text>
                <Text style={styles.small}>{t("ex_bulk_picked", { n: picked.length })}</Text>
              </Pressable>
              {pickedFlag > 0 ? (
                <View style={styles.flag}>
                  <Ionicons name="warning-outline" size={15} color={colors.warning} />
                  <Text style={styles.flagText}>{t("ex_bulk_flagWarn", { n: pickedFlag })}</Text>
                </View>
              ) : null}
              <AppButton
                label={t("ex_bulk_check", { n: pickedTodo })}
                icon="checkmark-done-outline"
                disabled={busy || pickedTodo === 0}
                onPress={() => bulk(true)}
              />
              {pickedDone > 0 ? (
                <AppButton label={t("ex_bulk_uncheck", { n: pickedDone })} icon="arrow-undo-outline" variant="secondary" disabled={busy} onPress={() => bulk(false)} />
              ) : null}
              {note ? <Text style={styles.small}>{note}</Text> : null}
            </Card>
          ) : null}
          {qs.map((q) => (
            <QuestionCard
              key={q.id}
              q={q}
              d={d}
              locked={locked}
              disabled={busy || generating}
              onPage={setPage}
              onChanged={load}
              selected={canSelect ? sel.has(q.id) : undefined}
              onToggle={() => toggle(q.id)}
            />
          ))}
        </>
      ) : null}

      {!locked && !generating ? (
        adding ? (
          <QuestionEditor d={d} onDone={(ok) => (setAdding(false), ok && load())} />
        ) : (
          <AppButton label={t("ex_add")} icon="create-outline" variant="secondary" onPress={() => setAdding(true)} />
        )
      ) : null}

      {/* 확정 */}
      {d.questions.length && !generating ? (
        <Card style={{ gap: space.sm }}>
          {locked ? (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Ionicons name="lock-closed" size={18} color={colors.success} />
                <Text style={[styles.name, { color: colors.success }]}>{t("ex_locked", { time: e.locked_at ? shortTime(e.locked_at) : "" })}</Text>
              </View>
              {e.forms_ready ? <Text style={styles.small}>{t("ex_locked_forms")}</Text> : null}
              <PaperDownloads examId={id} />
              <AppButton label={t("ex_live_open")} icon="phone-portrait-outline" onPress={() => router.push({ pathname: "/assess/exam/live", params: { id } })} />
              <AppButton label={t("ex_scores_open")} icon="create-outline" variant="secondary" onPress={() => router.push({ pathname: "/assess/exam/scores", params: { id } })} />
              <AppButton label={t("ex_unlock")} icon="lock-open-outline" variant="secondary" disabled={busy} onPress={() => act(() => unlockExam(id))} />
              <Text style={styles.small}>{t("ex_unlockHint")}</Text>
            </>
          ) : (
            <>
              {left ? <Text style={styles.small}>{t("ex_lock_need", { n: left })}</Text> : null}
              {!left && mismatch ? <Text style={styles.warn}>{t("ex_lock_mismatch", { what: mismatch })}</Text> : null}
              <AppButton label={t("ex_lock")} icon="lock-closed-outline" disabled={busy || left > 0} onPress={() => act(() => lockExam(id))} />
            </>
          )}
        </Card>
      ) : null}

      <ExamAfter d={d} onChanged={load} />

      {d.changes.length ? (
        <Card style={{ gap: 6 }}>
          <Label>{t("ex_changes")}</Label>
          {d.changes.map((c) => (
            <Text key={c.id} style={styles.small}>
              {`${c.action === "edit" ? t("ex_ch_edit", { no: c.no ?? "?" }) : t(`ex_ch_${c.action}`)} · ${c.by} · ${shortTime(c.at)}`}
            </Text>
          ))}
        </Card>
      ) : null}

      <View style={styles.legend}>
        <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
        <Text style={[styles.small, { flex: 1 }]}>{t("ex_legend")}</Text>
      </View>
      <PageModal examId={id} page={page} onClose={() => setPage(null)} />
    </Screen>
  );
}

/** 종이 시험 내려받기: 문제지·답안지(A/B형)·정답지, Word·PDF (10분짜리 링크를 브라우저로 연다) */
function PaperDownloads({ examId }: { examId: string }) {
  const { t } = useTranslation();
  const [links, setLinks] = useState<PaperLink[] | null>(null);
  const [exp, setExp] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fetchLinks = async () => {
    setErr("");
    setBusy(true);
    try {
      const r = await getPaperLinks(examId);
      setLinks(r.links);
      setExp(r.expires_at);
      return r.links;
    } catch (x) {
      setErr(t(errKey(x)));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const open = async (l: PaperLink) => {
    let use = l;
    if (Date.now() / 1000 > exp - 30) {
      const fresh = await fetchLinks();
      use = fresh?.find((x) => x.doc === l.doc && x.form === l.form && x.fmt === l.fmt) ?? l;
    }
    Linking.openURL(`${API_URL}${use.path}`).catch(() => setErr(t("error_network")));
  };
  const rows: { doc: PaperLink["doc"]; form: "A" | "B" | null }[] = [
    { doc: "questions", form: "A" },
    { doc: "questions", form: "B" },
    { doc: "answers", form: "A" },
    { doc: "answers", form: "B" },
    { doc: "key", form: null },
  ];
  return (
    <View style={styles.paperBox}>
      <Text style={styles.name}>{t("ex_paper_title")}</Text>
      {!links ? (
        <AppButton label={t("ex_paper_make")} icon="download-outline" variant="secondary" disabled={busy} onPress={fetchLinks} />
      ) : (
        rows.map((r) => (
          <View key={`${r.doc}${r.form}`} style={styles.paperRow}>
            <Text style={[styles.small, { flex: 1, color: colors.text, fontWeight: "700" }]}>
              {t(`ex_paper_${r.doc}`)}{r.form ? ` · ${t("ex_paper_form", { f: r.form })}` : ""}
            </Text>
            {(["docx", "pdf"] as const).map((fmt) => {
              const l = links.find((x) => x.doc === r.doc && x.form === r.form && x.fmt === fmt);
              return l ? <SmallBtn key={fmt} icon="document-outline" label={fmt === "docx" ? "Word" : "PDF"} onPress={() => open(l)} disabled={busy} /> : null;
            })}
          </View>
        ))
      )}
      <Text style={styles.small}>{t("ex_paper_hint")}</Text>
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </View>
  );
}

function StatsCard({ d }: { d: ExamDetail }) {
  const { t } = useTranslation();
  const s = d.stats;
  return (
    <Card style={{ gap: space.xs }}>
      <View style={styles.rowBetween}>
        <Label>{t("ex_r_fit")}</Label>
        <Text style={styles.name}>{t("ex_r_points", { n: s.points })}</Text>
      </View>
      <View style={styles.statRow}>
        {KINDS.map((k) => {
          const ok = s.by_kind[k].have === s.by_kind[k].target;
          return (
            <View key={k} style={[styles.statBox, !ok && { borderColor: colors.warning }]}>
              <Text style={styles.statLabel}>{t(`ex_kind_${k}`)}</Text>
              <Text style={[styles.statValue, !ok && { color: colors.warning }]}>{`${s.by_kind[k].have}/${s.by_kind[k].target}`}</Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.small}>
        {DIFFS.map((k) => `${t(`ex_diff_${k}`)} ${s.by_diff[k].pct}%(${t("ex_r_goal", { n: s.by_diff[k].target_pct })})`).join(" · ")}
      </Text>
      {s.units.map((u) => (
        <View key={u.key} style={styles.unitLine}>
          <Text style={[styles.small, { flex: 1 }]} numberOfLines={1}>{u.title}</Text>
          {u.wrong_pct != null ? <Text style={[styles.small, u.wrong_pct >= 40 && { color: colors.warning, fontWeight: "700" }]}>{t("ex_r_wrongPct", { n: u.wrong_pct })}</Text> : null}
          <Text style={[styles.small, { width: 44, textAlign: "right", fontWeight: "700", color: colors.text }]}>{t("ex_r_unitN", { n: u.have })}</Text>
        </View>
      ))}
    </Card>
  );
}

function QuestionCard({
  q,
  d,
  locked,
  disabled,
  onPage,
  onChanged,
  selected,
  onToggle,
}: {
  q: ExamQuestion;
  d: ExamDetail;
  locked: boolean;
  disabled: boolean;
  onPage: (p: number) => void;
  onChanged: () => void;
  selected?: boolean;
  onToggle?: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const pts = d.exam.points[q.kind] ?? 0;
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setErr("");
    setBusy(key);
    try {
      await fn();
      onChanged();
    } catch (x) {
      setErr(t(errKey(x)));
    } finally {
      setBusy(null);
    }
  };
  if (editing) return <QuestionEditor d={d} q={q} onDone={(ok) => (setEditing(false), ok && onChanged())} />;
  const off = disabled || busy !== null;
  const rubricSum = q.rubric.reduce((s, r) => s + r.score, 0);
  return (
    <Card style={{ gap: space.sm, ...(q.checked ? { borderWidth: 1.5, borderColor: colors.success } : {}) }}>
      <View style={styles.qHead}>
        {selected !== undefined ? (
          <Pressable onPress={onToggle} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} accessibilityLabel={t("ex_bulk_pick", { n: q.sort })}>
            <Ionicons name={selected ? "checkbox" : "square-outline"} size={24} color={selected ? colors.primary : colors.muted} />
          </Pressable>
        ) : null}
        <Text style={styles.qNo}>{q.sort}</Text>
        <View style={styles.tag}><Text style={styles.tagText}>{t(`ex_kind_${q.kind}`)}</Text></View>
        <View style={styles.tag}><Text style={styles.tagText}>{t(`ex_diff_${q.difficulty}`)}</Text></View>
        <Text style={styles.small}>{`${t(`ex_src_${q.source}`)} · ${t("ex_q_pts", { n: pts })}`}</Text>
        <View style={{ flex: 1 }} />
        {q.checked ? <Ionicons name="checkmark-circle" size={22} color={colors.success} /> : null}
      </View>
      {q.unit_title ? <Text style={styles.small} numberOfLines={1}>{q.unit_title}</Text> : null}
      {q.flags.map((f) => (
        <View key={f} style={styles.flag}>
          <Ionicons name="warning-outline" size={15} color={colors.warning} />
          <Text style={styles.flagText}>{t(`ex_flag_${f}`)}</Text>
        </View>
      ))}
      <Text style={styles.qText}>{q.question}</Text>
      {q.kind === "ox" ? <Text style={styles.answer}>{`${t("ex_q_answer")}: ${t(q.answer === 0 ? "ex_ox_o" : "ex_ox_x")}`}</Text> : null}
      {q.kind === "mc"
        ? q.choices.map((c, i) => (
            <View key={i} style={[styles.choice, i === q.answer && styles.choiceOn]}>
              <Text style={[styles.choiceNo, i === q.answer && { color: colors.success }]}>{"①②③④"[i]}</Text>
              <Text style={[styles.choiceText, i === q.answer && { fontWeight: "800" }]}>{c}</Text>
              {i === q.answer ? <Ionicons name="checkmark" size={16} color={colors.success} /> : null}
            </View>
          ))
        : null}
      {q.kind === "word" ? (
        <>
          <Text style={styles.answer}>{`${t("ex_q_answer")}: ${q.model_answer}`}</Text>
          {q.accept.length ? <Text style={styles.small}>{`${t("ex_q_accept")}: ${q.accept.join(", ")}`}</Text> : null}
        </>
      ) : null}
      {q.kind === "short" ? (
        <>
          <Text style={styles.answer}>{`${t("ex_q_model")}: ${q.model_answer}`}</Text>
          <Text style={styles.label2}>{t("ex_q_rubric")}</Text>
          {q.rubric.length === 0 ? <Text style={styles.warn}>{t("ex_q_rubricNone")}</Text> : null}
          {q.rubric.map((r, i) => (
            <Text key={i} style={styles.small}>{`· ${r.point} (${r.score})`}</Text>
          ))}
          {q.rubric.length ? <Text style={[styles.small, rubricSum !== pts && { color: colors.warning }]}>{t("ex_q_rubricSum", { n: rubricSum, p: pts })}</Text> : null}
        </>
      ) : null}
      {q.explanation ? <Text style={styles.small}>{`${t("ex_q_expl")}: ${q.explanation}`}</Text> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={styles.actions}>
        <SmallBtn icon="create-outline" label={t("ex_a_edit")} disabled={off} onPress={() => setEditing(true)} />
        {q.page ? <SmallBtn icon="document-text-outline" label={t("ex_q_page", { n: q.page })} disabled={off} onPress={() => onPage(q.page!)} /> : null}
        {!locked ? (
          <>
            <SmallBtn icon="refresh-outline" label={busy === "regen" ? t("ex_a_working") : t("ex_a_regen")} busy={busy === "regen"} disabled={off} onPress={() => run("regen", () => regenExamQuestion(d.exam.id, q.id))} />
            <SmallBtn icon="library-outline" label={t("ex_a_bank")} busy={busy === "bank"} disabled={off} onPress={() => run("bank", () => bankExamQuestion(d.exam.id, q.id))} />
            <SmallBtn icon="trash-outline" label={t("ex_a_delete")} danger busy={busy === "del"} disabled={off} onPress={() => run("del", () => deleteExamQuestion(d.exam.id, q.id))} />
          </>
        ) : null}
      </View>
      {!locked ? (
        <AppButton
          label={t(q.checked ? "ex_a_checked" : "ex_a_check")}
          icon={q.checked ? "checkmark-circle" : "checkmark-circle-outline"}
          variant={q.checked ? "secondary" : "primary"}
          disabled={off}
          onPress={() => run("check", () => checkExamQuestion(d.exam.id, q.id, !q.checked))}
        />
      ) : null}
    </Card>
  );
}

function SmallBtn({ icon, label, onPress, disabled, danger, busy }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; danger?: boolean; busy?: boolean }) {
  const c = danger ? colors.danger : colors.primaryText;
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} style={({ pressed }) => [styles.smallBtn, (pressed || disabled) && !busy && { opacity: 0.5 }]} accessibilityRole="button" accessibilityState={{ busy: !!busy, disabled: !!(disabled || busy) }}>
      {busy ? <ActivityIndicator size="small" color={c} /> : <Ionicons name={icon} size={15} color={c} />}
      <Text style={[styles.smallBtnText, danger && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

function QuestionEditor({ d, q, onDone }: { d: ExamDetail; q?: ExamQuestion; onDone: (ok: boolean) => void }) {
  const { t } = useTranslation();
  const locked = d.exam.status === "locked";
  const [kind, setKind] = useState<ExamKind>(q?.kind ?? "mc");
  const [text, setText] = useState(q?.question ?? "");
  const [choices, setChoices] = useState<string[]>(q?.choices.length === 4 ? q.choices : ["", "", "", ""]);
  const [answer, setAnswer] = useState<number | null>(q?.answer ?? null);
  const [model, setModel] = useState(q?.model_answer ?? "");
  const [accept, setAccept] = useState((q?.accept ?? []).join(", "));
  const [rubric, setRubric] = useState<{ point: string; score: string }[]>(
    q?.rubric.length ? q.rubric.map((r) => ({ point: r.point, score: String(r.score) })) : [{ point: "", score: "" }],
  );
  const [expl, setExpl] = useState(q?.explanation ?? "");
  const [page, setPage] = useState(q?.page ? String(q.page) : "");
  const [diff, setDiff] = useState<ExamDiff>(q?.difficulty ?? "normal");
  const [unit, setUnit] = useState(q?.unit_key || d.exam.units[0]?.key || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const pts = d.exam.points[kind] ?? 0;

  const save = async () => {
    setErr("");
    const body: QuestionBody = {
      kind,
      question: text.trim(),
      choices: kind === "mc" ? choices.map((c) => c.trim()) : [],
      answer: kind === "ox" || kind === "mc" ? answer : null,
      model_answer: model.trim(),
      accept: kind === "word" ? accept.split(",").map((a) => a.trim()).filter(Boolean) : [],
      rubric: kind === "short" ? rubric.filter((r) => r.point.trim() && Number(r.score) > 0).map((r) => ({ point: r.point.trim(), score: Math.round(Number(r.score)) })) : [],
      explanation: expl.trim(),
      page: page.trim() ? Number(page) || null : null,
      difficulty: diff,
      unit_key: unit,
    };
    setBusy(true);
    try {
      if (q) await editExamQuestion(d.exam.id, q.id, body);
      else await addExamQuestion(d.exam.id, body);
      onDone(true);
    } catch (x) {
      setErr(t(errKey(x)));
    } finally {
      setBusy(false);
    }
  };
  const field = (value: string, set: (v: string) => void, label: string, opts: { multi?: boolean; num?: boolean; w?: number } = {}) => (
    <TextInput
      style={[styles.input, opts.multi && { minHeight: 64, textAlignVertical: "top" }, opts.w ? { width: opts.w } : null]}
      value={value}
      onChangeText={set}
      multiline={opts.multi}
      keyboardType={opts.num ? "number-pad" : "default"}
      placeholder={label}
      placeholderTextColor={colors.faint}
      accessibilityLabel={label}
    />
  );
  return (
    <Card style={{ gap: space.sm, borderWidth: 1.5, borderColor: colors.primary }}>
      <Text style={styles.name}>{q ? t("ex_e_titleEdit", { no: q.sort }) : t("ex_add")}</Text>
      {locked ? <Text style={styles.warn}>{t("ex_e_lockedNote")}</Text> : null}
      {!q ? (
        <>
          <Label>{t("ex_e_kind")}</Label>
          <Chips options={KINDS.map((k) => ({ value: k, label: t(`ex_kind_${k}`) }))} value={kind} onChange={(k) => (setKind(k), setAnswer(null))} />
        </>
      ) : null}
      <Label>{t("ex_e_question")}</Label>
      {field(text, setText, t("ex_e_question"), { multi: true })}
      {kind === "ox" ? (
        <>
          <Label>{t("ex_q_answer")}</Label>
          <Chips options={[{ value: "0", label: t("ex_ox_o") }, { value: "1", label: t("ex_ox_x") }]} value={answer == null ? "" : String(answer)} onChange={(v) => setAnswer(Number(v))} />
        </>
      ) : null}
      {kind === "mc" ? (
        <>
          <Label>{t("ex_e_choices")}</Label>
          {choices.map((c, i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable onPress={() => setAnswer(i)} hitSlop={6} accessibilityRole="radio" accessibilityState={{ selected: answer === i }} accessibilityLabel={t("ex_e_choiceN", { n: i + 1 })}>
                <Ionicons name={answer === i ? "radio-button-on" : "radio-button-off"} size={22} color={answer === i ? colors.success : colors.faint} />
              </Pressable>
              <View style={{ flex: 1 }}>{field(c, (v) => setChoices(choices.map((x, j) => (j === i ? v : x))), t("ex_e_choiceN", { n: i + 1 }))}</View>
            </View>
          ))}
        </>
      ) : null}
      {kind === "word" ? (
        <>
          <Label>{t("ex_q_answer")}</Label>
          {field(model, setModel, t("ex_q_answer"))}
          <Label>{t("ex_e_accept")}</Label>
          {field(accept, setAccept, t("ex_e_accept"))}
        </>
      ) : null}
      {kind === "short" ? (
        <>
          <Label>{t("ex_q_model")}</Label>
          {field(model, setModel, t("ex_q_model"), { multi: true })}
          <Label>{t("ex_e_rubric", { p: pts })}</Label>
          {rubric.map((r, i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ flex: 1 }}>{field(r.point, (v) => setRubric(rubric.map((x, j) => (j === i ? { ...x, point: v } : x))), t("ex_e_point"))}</View>
              {field(r.score, (v) => setRubric(rubric.map((x, j) => (j === i ? { ...x, score: v } : x))), t("ex_e_score"), { num: true, w: 64 })}
              <Pressable onPress={() => setRubric(rubric.filter((_, j) => j !== i))} hitSlop={6} accessibilityLabel={t("ex_a_delete")}>
                <Ionicons name="close-circle-outline" size={20} color={colors.faint} />
              </Pressable>
            </View>
          ))}
          {rubric.length < 6 ? (
            <Pressable onPress={() => setRubric([...rubric, { point: "", score: "" }])} style={{ flexDirection: "row", gap: 4, alignItems: "center" }} accessibilityRole="button">
              <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
              <Text style={styles.link}>{t("ex_e_addPoint")}</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      <Label>{t("ex_q_expl")}</Label>
      {field(expl, setExpl, t("ex_e_expl"), { multi: true })}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Text style={[styles.small, { flex: 1 }]}>{t("ex_e_page")}</Text>
        {field(page, setPage, "12", { num: true, w: 80 })}
      </View>
      <Label>{t("ex_e_diff")}</Label>
      <Chips options={DIFFS.map((k) => ({ value: k, label: t(`ex_diff_${k}`) }))} value={diff} onChange={setDiff} />
      {d.exam.units.length > 1 ? (
        <>
          <Label>{t("ex_e_unit")}</Label>
          <Chips options={d.exam.units.map((u) => ({ value: u.key, label: u.title.split(" › ").pop() ?? u.title }))} value={unit} onChange={setUnit} />
        </>
      ) : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("common_cancel")} variant="secondary" disabled={busy} onPress={() => onDone(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <AppButton label={t("ex_f_save")} icon="checkmark" disabled={busy} onPress={save} />
        </View>
      </View>
    </Card>
  );
}

function PageModal({ examId, page, onClose }: { examId: string; page: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [img, setImg] = useState<{ url: string | null; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setImg(null);
    setFailed(false);
    if (page == null) return;
    getExamPage(examId, page)
      .then(setImg)
      .catch(() => setFailed(true));
  }, [examId, page]);
  return (
    <Modal visible={page != null} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.modal, { paddingBottom: insets.bottom }]}>
        <View style={[styles.modalHead, { paddingTop: space.xl + insets.top }]}>
          <Text style={styles.title}>{t("ex_page_title", { n: page ?? "" })}</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("ex_close")}>
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.md }} maximumZoomScale={3}>
          {failed ? <ErrorRetry /> : null}
          {img?.url ? (
            <Image source={{ uri: img.url }} style={{ width: "100%", aspectRatio: img.width && img.height ? img.width / img.height : 0.7 }} contentFit="contain" />
          ) : !failed ? (
            <LoadingView />
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800", flexShrink: 1 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  label2: { color: colors.muted, fontSize: 13, fontWeight: "800" },
  warn: { color: colors.warning, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14 },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "800" },
  progress: { color: colors.text, fontSize: font.sub, fontWeight: "800" },
  genBox: { flexDirection: "row", alignItems: "center", gap: 8, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.primaryDim },
  statRow: { flexDirection: "row", gap: 6 },
  statBox: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  statLabel: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  statValue: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  unitLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  selAll: { flexDirection: "row", alignItems: "center", gap: 8 },
  qHead: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  qNo: { color: colors.text, fontSize: font.body, fontWeight: "900", minWidth: 22 },
  tag: { backgroundColor: colors.cardAlt, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  tagText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  flag: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.warningDim, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  flagText: { color: colors.warning, fontSize: 13, fontWeight: "700", flex: 1 },
  qText: { color: colors.text, fontSize: font.body, lineHeight: 23, fontWeight: "600" },
  answer: { color: colors.success, fontSize: font.sub, fontWeight: "800" },
  choice: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 8 },
  choiceOn: { backgroundColor: colors.successDim },
  choiceNo: { color: colors.muted, fontSize: font.body, fontWeight: "800" },
  choiceText: { color: colors.text, fontSize: font.sub, flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  smallBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  smallBtnText: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  legend: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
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
  paperBox: { gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  paperRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  modal: { flex: 1, backgroundColor: colors.bg },
  modalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: space.md, paddingTop: space.xl },
});
