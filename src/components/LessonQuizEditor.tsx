import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, Field } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { quizResultDoc } from "@/lib/docs";
import {
  deleteLessonQuizQ,
  getLessonQuiz,
  getLessonQuizResult,
  makeLessonQuiz,
  moreLessonQuiz,
  NetworkError,
  saveLessonQuizQ,
  scoreLessonQuiz,
  type KindCounts,
  type LessonQuizEdit,
  type LessonQuizInfo,
  type LessonQuizQ,
  type LessonQuizResult,
  type QuizKind,
} from "@/lib/api";
import { kindKey } from "@/screens/QuizBank";
import { colors, font, radius, space } from "@/theme";

const KINDS: QuizKind[] = ["ox", "mc", "word", "short"];
const MARK = ["①", "②", "③", "④"];
const ERR = ["lesson_ai_failed", "lq_none", "lq_full", "lq_sent", "lq_off", "lq_no_count", "lq_bad_question"] as const;

/** 정답을 한 줄로 */
export function quizAnswerText(q: Pick<LessonQuizQ, "kind" | "answer" | "choices" | "model_answer">) {
  if (q.kind === "ox") return q.answer === 0 ? "O" : "X";
  if (q.kind === "mc") return `${MARK[q.answer ?? 0]} ${q.choices[q.answer ?? 0] ?? ""}`;
  return q.model_answer;
}

/**
 * 수업 요약 복습 문제 (교사). 요약 고치기 화면 안에 들어간다.
 * 보내기 전: 종류별 개수를 정해 다시 만들기, 문제마다 고치기·빼기, 하나 더 만들기.
 * 보낸 뒤: 몇 명이 풀었는지, 문제마다 몇 명이 맞았는지(많이 틀린 순서), 채점 대기 답에 점수 넣기.
 */
export function LessonQuizEditor({ sid, sent, title }: { sid: string; sent: boolean; title?: string }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<LessonQuizInfo | null>(null);
  const [res, setRes] = useState<LessonQuizResult | null>(null);
  const [counts, setCounts] = useState<KindCounts>({ ox: 0, mc: 0, word: 0, short: 0 });
  const [busy, setBusy] = useState<"" | "make" | "more">("");
  const [ask, setAsk] = useState(false);
  const [moreKind, setMoreKind] = useState<QuizKind>("ox");
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = (e: unknown) => {
    const code = e instanceof NetworkError ? e.detail?.code : undefined;
    setMsg(code && (ERR as readonly string[]).includes(code) ? t(`lq_err_${code as (typeof ERR)[number]}`) : t("error_network"));
  };
  const load = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    getLessonQuiz(sid)
      .then((r) => {
        setInfo(r);
        setCounts(r.counts);
        // 요약을 만든 바로 뒤에는 문제를 뒤에서 만들고 있다: 다 될 때까지 3초마다 다시 본다
        if (r.making) timer.current = setTimeout(load, 3000);
      })
      .catch(() => setInfo((v) => v));
    if (sent) getLessonQuizResult(sid).then(setRes).catch(() => null);
  }, [sid, sent]);
  useEffect(() => {
    load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  if (!info || (!info.on && !info.questions.length)) return null;

  const total = KINDS.reduce((a, k) => a + counts[k], 0);
  const remake = async () => {
    setAsk(false);
    setMsg("");
    setBusy("make");
    try {
      const r = await makeLessonQuiz(sid, counts);
      setInfo({ ...info, questions: r.questions, making: false });
      setCounts(r.counts);
    } catch (e) {
      say(e);
    } finally {
      setBusy("");
    }
  };
  const more = async () => {
    setMsg("");
    setBusy("more");
    try {
      const r = await moreLessonQuiz(sid, moreKind);
      setInfo({ ...info, questions: [...info.questions, r.question] });
    } catch (e) {
      say(e);
    } finally {
      setBusy("");
    }
  };
  const remove = async (id: string) => {
    setMsg("");
    try {
      await deleteLessonQuizQ(id);
      setInfo({ ...info, questions: info.questions.filter((q) => q.id !== id) });
    } catch (e) {
      say(e);
    }
  };
  const saved = (q: LessonQuizQ) => {
    setInfo({ ...info, questions: info.questions.map((x) => (x.id === q.id ? q : x)) });
    setEditing(null);
  };

  if (sent) {
    if (!info.questions.length) return null;
    return (
      <Card style={styles.card}>
        <Text style={styles.head}>{t("lq_resultTitle")}</Text>
        {res ? (
          <>
            <Text style={styles.body}>{t("lq_resultDone", { done: res.done, n: res.students })}</Text>
            {res.started > res.done ? <Text style={styles.meta}>{t("lq_resultStarted", { n: res.started - res.done })}</Text> : null}
            <Text style={styles.meta}>{t("lq_resultLegend")}</Text>
            {res.questions.map((q) => (
              <View key={q.id} style={styles.q}>
                <View style={styles.row}>
                  <Text style={styles.tag}>{t(kindKey[q.kind])}</Text>
                  <Text style={[styles.rate, { color: q.rate == null ? colors.muted : q.rate < 50 ? colors.danger : q.rate < 80 ? colors.warning : colors.success }]}>
                    {q.rate == null ? t("lq_resultNone") : t("lq_resultRate", { ok: q.correct, n: q.answered - q.pending.length })}
                  </Text>
                </View>
                <Text style={styles.body}>{q.question}</Text>
                <Text style={styles.meta}>{t("lq_answer", { a: quizAnswerText(q) })}</Text>
                {q.retry ? <Text style={styles.meta}>{t("lq_resultRetry", { n: q.retry, ok: q.retry_correct })}</Text> : null}
                {q.report_count ? <Text style={[styles.meta, { color: colors.warning }]}>{t("lq_resultReport", { n: q.report_count })}</Text> : null}
                {q.pending.map((p) => (
                  <PendingRow key={p.user_id} qid={q.id} p={p} onDone={load} />
                ))}
              </View>
            ))}
            {res.not_done.length ? <Text style={styles.meta}>{t("lq_resultNotDone", { names: res.not_done.join(", ") })}</Text> : null}
            <ShareSave label={t("lq_resultTitle")} cacheKey={`${res.done}|${res.started}`} doc={() => quizResultDoc(title ?? "", res, quizAnswerText, t)} />
            <AppButton label={t("lq_refresh")} icon="refresh-outline" variant="secondary" onPress={load} />
          </>
        ) : (
          <ActivityIndicator color={colors.primary} />
        )}
      </Card>
    );
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.head}>{t("lq_title", { n: info.questions.length })}</Text>
      <Text style={styles.meta}>{t("lq_intro")}</Text>
      {info.making || busy === "make" ? (
        <View style={styles.row}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.meta, { flex: 1 }]}>{t("lq_making")}</Text>
        </View>
      ) : (
        <>
          {info.questions.length === 0 ? <Text style={styles.meta}>{t("lq_empty")}</Text> : null}
          {info.questions.map((q, i) =>
            editing === q.id ? (
              <EditForm key={q.id} q={q} onSaved={saved} onCancel={() => setEditing(null)} onError={say} />
            ) : (
              <View key={q.id} style={styles.q}>
                <View style={styles.row}>
                  <Text style={styles.tag}>{`${i + 1}. ${t(kindKey[q.kind])}`}</Text>
                  {q.from_mark ? <Text style={styles.mark}>{t("lq_fromMark")}</Text> : null}
                </View>
                <Text style={styles.body}>{q.question}</Text>
                {q.kind === "mc" ? q.choices.map((c, j) => <Text key={j} style={[styles.meta, j === q.answer && styles.right]}>{`${MARK[j]} ${c}`}</Text>) : null}
                <Text style={[styles.meta, styles.right]}>{t("lq_answer", { a: quizAnswerText(q) })}</Text>
                {q.explanation ? <Text style={styles.meta}>{t("lq_expl", { a: q.explanation })}</Text> : null}
                <View style={styles.row}>
                  <Pressable onPress={() => setEditing(q.id)} hitSlop={8} style={styles.link}>
                    <Ionicons name="create-outline" size={16} color={colors.primaryText} />
                    <Text style={styles.linkText}>{t("lq_edit")}</Text>
                  </Pressable>
                  <Pressable onPress={() => remove(q.id)} hitSlop={8} style={styles.link}>
                    <Ionicons name="close-circle-outline" size={16} color={colors.muted} />
                    <Text style={[styles.linkText, { color: colors.muted }]}>{t("lq_remove")}</Text>
                  </Pressable>
                </View>
              </View>
            ),
          )}

          {info.on && info.questions.length < info.total_max ? (
            <View style={styles.box}>
              <Text style={styles.sub}>{t("lq_moreTitle")}</Text>
              <Chips options={KINDS.map((k) => ({ value: k, label: t(kindKey[k]) }))} value={moreKind} onChange={setMoreKind} />
              <AppButton label={t("lq_more")} icon="add" variant="secondary" onPress={more} loading={busy === "more"} disabled={!!busy} />
            </View>
          ) : null}

          {info.on ? (
            <View style={styles.box}>
              <Text style={styles.sub}>{t("lq_countsTitle")}</Text>
              <Text style={styles.meta}>{t("lq_countsHint", { max: info.total_max })}</Text>
              {KINDS.map((k) => (
                <View key={k} style={styles.step}>
                  <Text style={[styles.body, { flex: 1 }]}>{t(kindKey[k])}</Text>
                  <Pressable
                    onPress={() => setCounts({ ...counts, [k]: Math.max(0, counts[k] - 1) })}
                    disabled={counts[k] <= 0}
                    style={styles.stepBtn}
                    hitSlop={6}
                    accessibilityLabel={`${t(kindKey[k])} −`}
                  >
                    <Text style={[styles.stepSign, counts[k] <= 0 && { color: colors.faint }]}>−</Text>
                  </Pressable>
                  <Text style={styles.stepValue}>{counts[k]}</Text>
                  <Pressable
                    onPress={() => setCounts({ ...counts, [k]: counts[k] + 1 })}
                    disabled={counts[k] >= info.max[k] || total >= info.total_max}
                    style={styles.stepBtn}
                    hitSlop={6}
                    accessibilityLabel={`${t(kindKey[k])} +`}
                  >
                    <Text style={[styles.stepSign, (counts[k] >= info.max[k] || total >= info.total_max) && { color: colors.faint }]}>+</Text>
                  </Pressable>
                </View>
              ))}
              {ask ? (
                <>
                  <Text style={styles.meta}>{t("lq_remakeAsk")}</Text>
                  <AppButton label={t("lq_remake")} icon="refresh-outline" variant="secondary" onPress={remake} />
                  <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(false)} />
                </>
              ) : (
                <AppButton
                  label={t(info.questions.length ? "lq_remake" : "lq_make")}
                  icon={info.questions.length ? "refresh-outline" : "create-outline"}
                  variant="secondary"
                  disabled={!total || !!busy}
                  onPress={() => (info.questions.length ? setAsk(true) : remake())}
                />
              )}
            </View>
          ) : null}
        </>
      )}
      {msg ? <Text style={{ color: colors.danger }}>{msg}</Text> : null}
    </Card>
  );
}

/** 문제 하나 고치기 */
function EditForm({ q, onSaved, onCancel, onError }: { q: LessonQuizQ; onSaved: (q: LessonQuizQ) => void; onCancel: () => void; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState<LessonQuizEdit>({ question: q.question, choices: q.kind === "mc" ? q.choices : q.choices, answer: q.answer, model_answer: q.model_answer, explanation: q.explanation });
  const [extra, setExtra] = useState(q.kind === "mc" ? "" : q.choices.join(", "));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const choices = q.kind === "mc" ? v.choices.map((c) => c.trim()) : extra.split(/[,\n]/).map((c) => c.trim()).filter(Boolean);
      onSaved((await saveLessonQuizQ(q.id, { ...v, choices })).question);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[styles.q, { gap: space.sm }]}>
      <Text style={styles.tag}>{t(kindKey[q.kind])}</Text>
      <Field label={t("lq_fQuestion")} value={v.question} multiline maxLength={500} onChangeText={(x) => setV({ ...v, question: x })} />
      {q.kind === "ox" ? (
        <>
          <Text style={styles.meta}>{t("lq_fAnswer")}</Text>
          <Chips options={[{ value: "0", label: "O" }, { value: "1", label: "X" }]} value={String(v.answer ?? 0)} onChange={(x) => setV({ ...v, answer: Number(x) })} />
        </>
      ) : null}
      {q.kind === "mc" ? (
        <>
          {v.choices.map((c, i) => (
            <Field key={i} label={MARK[i]} value={c} maxLength={200} onChangeText={(x) => setV({ ...v, choices: v.choices.map((o, j) => (j === i ? x : o)) })} />
          ))}
          <Text style={styles.meta}>{t("lq_fAnswer")}</Text>
          <Chips options={MARK.map((m, i) => ({ value: String(i), label: m }))} value={String(v.answer ?? 0)} onChange={(x) => setV({ ...v, answer: Number(x) })} />
        </>
      ) : null}
      {q.kind === "word" || q.kind === "short" ? (
        <>
          <Field label={q.kind === "word" ? t("lq_fAnswer") : t("dq_modelAnswer")} value={v.model_answer} multiline={q.kind === "short"} maxLength={q.kind === "word" ? 100 : 600} onChangeText={(x) => setV({ ...v, model_answer: x })} />
          <Field label={q.kind === "word" ? t("lq_fAccept") : t("lq_fPoints")} value={extra} multiline maxLength={600} onChangeText={setExtra} />
        </>
      ) : null}
      <Field label={t("dq_explanation")} value={v.explanation} multiline maxLength={600} onChangeText={(x) => setV({ ...v, explanation: x })} />
      <AppButton label={t("av_save")} icon="save-outline" onPress={save} loading={busy} disabled={busy} />
      <AppButton label={t("common_cancel")} variant="secondary" onPress={onCancel} />
    </View>
  );
}

/** 채점 대기 답 하나: 교사가 0~10점을 넣는다 */
function PendingRow({ qid, p, onDone }: { qid: string; p: { user_id: string; name: string; answer: string }; onDone: () => void }) {
  const { t } = useTranslation();
  const [score, setScore] = useState("");
  const [busy, setBusy] = useState(false);
  const n = Number(score);
  const ok = score !== "" && Number.isInteger(n) && n >= 0 && n <= 10;
  const save = async () => {
    setBusy(true);
    try {
      await scoreLessonQuiz(qid, p.user_id, n);
      onDone();
    } catch {
      setBusy(false);
    }
  };
  return (
    <View style={styles.pending}>
      <Text style={styles.meta}>{t("lq_pending", { name: p.name })}</Text>
      <Text style={styles.body}>{p.answer}</Text>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Field label={t("lq_score")} value={score} onChangeText={(x) => setScore(x.replace(/[^0-9]/g, ""))} keyboardType="number-pad" maxLength={2} />
        </View>
        <View style={{ width: 110 }}>
          <AppButton label={t("av_save")} onPress={save} disabled={!ok || busy} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  head: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  sub: { color: colors.text, fontSize: 15, fontWeight: "700" },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  right: { color: colors.success, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, flexWrap: "wrap" },
  q: { gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  tag: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  mark: { color: colors.warning, fontSize: 13, fontWeight: "700" },
  rate: { fontSize: 14, fontWeight: "800" },
  link: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 },
  linkText: { color: colors.primaryText, fontSize: 14, fontWeight: "700" },
  box: { gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  step: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
  stepBtn: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.cardAlt, alignItems: "center", justifyContent: "center" },
  stepSign: { color: colors.text, fontSize: 22, fontWeight: "700" },
  stepValue: { color: colors.text, fontSize: 17, fontWeight: "800", width: 28, textAlign: "center" },
  pending: { gap: 4, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm },
});
