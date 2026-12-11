import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { myQuizDoc } from "@/lib/docs";
import {
  answerLessonQuiz,
  getLessonQuizRetry,
  getMyLessonQuiz,
  reportLessonQuiz,
  retryLessonQuiz,
  type LessonQuizReward,
  type MyLessonQuizQ,
} from "@/lib/api";
import { kindKey } from "@/screens/QuizBank";
import { colors, radius, space } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

const MARK = ["①", "②", "③", "④"];
const OX = ["O", "X"];
type Again = { answer: string; correct: boolean | null; score: number | null; feedback: string };

/**
 * 수업 요약 복습 문제 풀기 (교육생, 내 언어로). 한 문제씩 풀고 바로 채점·해설.
 * retry=1 이면 전에 틀린 문제를 한 번 더 푸는 화면 (처음 답은 그대로 남는다).
 */
export default function LessonQuizScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { id, retry } = useLocalSearchParams<{ id?: string; retry?: string }>();
  const again = retry === "1";
  const [qs, setQs] = useState<MyLessonQuizQ[] | null>(null);
  const [title, setTitle] = useState("");
  const [redo, setRedo] = useState<Record<string, Again>>({});
  const [reward, setReward] = useState<LessonQuizReward>(null);
  const [got, setGot] = useState<{ steel?: number; tech?: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);

  const load = useCallback(() => {
    setFailed(false);
    setQs(null);
    const job = again
      ? getLessonQuizRetry(lang).then((r) => ({ questions: r.questions, title: "", reward: null as LessonQuizReward }))
      : getMyLessonQuiz(id ?? "", lang);
    job
      .then((r) => {
        setQs(r.questions);
        setTitle(r.title);
        setReward(r.reward);
        const first = again ? 0 : r.questions.findIndex((q) => !q.mine);
        setAt(first < 0 ? r.questions.length : first);
      })
      .catch(() => setFailed(true));
  }, [again, id, lang]);
  useEffect(load, [load]);

  useRoleGuide("lessonQuiz", !!qs?.length);
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!qs) return <Screen><LoadingView label={lang !== "ko" ? t("lq_loading") : undefined} /></Screen>;
  if (!qs.length) return <Screen><EmptyView icon="help-circle-outline" text={again ? t("lq_retryNone") : t("lq_noneStudent")} /></Screen>;

  const answered = (q: MyLessonQuizQ) => (again ? !!redo[q.id] : !!q.mine);
  const okOf = (q: MyLessonQuizQ) => (again ? redo[q.id]?.correct : q.mine?.correct);
  const pendingOf = (q: MyLessonQuizQ) => (again ? redo[q.id]?.correct == null : q.mine?.graded_by === "pending");
  const done = qs.every(answered);
  const right = qs.filter((q) => okOf(q)).length;
  const next = () => {
    const n = qs.findIndex((q, i) => i > at && !answered(q));
    const any = qs.findIndex((q) => !answered(q));
    setAt(n >= 0 ? n : any >= 0 ? any : qs.length);
  };
  const send = async (q: MyLessonQuizQ, answer: number | string) => {
    if (again) {
      const r = await retryLessonQuiz(q.id, answer, lang);
      setQs(qs.map((x) => (x.id === q.id ? r.question : x)));
      setRedo({ ...redo, [q.id]: r.retry });
      return;
    }
    const r = await answerLessonQuiz(q.id, answer, lang);
    setQs(qs.map((x) => (x.id === q.id ? r.question : x)));
    setReward(r.reward);
    if (r.reward?.got) setGot(r.reward.got);
  };
  const rewardText = (v: { steel?: number; tech?: number }) =>
    [v.steel ? t("lq_rewardSteel", { n: v.steel }) : "", v.tech ? t("lq_rewardTech", { n: v.tech }) : ""].filter(Boolean).join(" · ");

  return (
    <Screen>
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{again ? t("lq_retryTitle") : title}</Text>
        <Text style={styles.small}>{again ? t("lq_retryDesc") : t("lq_studentDesc", { n: qs.length })}</Text>
        {!again && reward && !reward.claimed ? <Text style={[styles.small, { color: colors.primaryText }]}>{t("lq_rewardHint", { reward: rewardText(reward.reward) })}</Text> : null}
      </Card>
      <View style={styles.dots}>
        {qs.map((q, i) => (
          <Pressable
            key={q.id}
            onPress={() => setAt(i)}
            accessibilityLabel={`${i + 1}`}
            style={[styles.dot, { borderColor: i === at ? colors.text : "transparent", backgroundColor: !answered(q) ? colors.border : pendingOf(q) ? colors.warning : okOf(q) ? colors.success : colors.danger }]}
          >
            {answered(q) ? <Ionicons name={pendingOf(q) ? "time-outline" : okOf(q) ? "checkmark" : "close"} size={18} color="#FFFFFF" /> : <Text style={styles.dotText}>{i + 1}</Text>}
          </Pressable>
        ))}
      </View>
      <View style={styles.legend}>
        {([[colors.success, t("dq_legendRight")], [colors.danger, t("dq_legendWrong")], [colors.warning, t("dq_legendPending")], [colors.border, t("dq_legendTodo")]] as const).map(([c, l]) => (
          <View key={l} style={styles.legendItem}>
            <View style={[styles.mini, { backgroundColor: c }]} />
            <Text style={styles.small}>{l}</Text>
          </View>
        ))}
      </View>

      {at < qs.length ? (
        <QuestionCard key={qs[at].id} q={qs[at]} index={at} again={again ? redo[qs[at].id] ?? null : undefined} onSend={send} onNext={next} last={done} />
      ) : null}

      {done ? (
        <Card style={{ gap: space.sm, alignItems: "center" }}>
          <Text style={styles.big}>{again ? t("lq_retryDone") : t("lq_doneTitle")}</Text>
          <Text style={styles.score}>{`${right} / ${qs.length}`}</Text>
          {qs.some(pendingOf) ? <Text style={styles.small}>{t("dq_pending")}</Text> : null}
          {got ? (
            <View style={styles.reward}>
              <Ionicons name="gift-outline" size={22} color={colors.primaryText} />
              <Text style={[styles.body, { flex: 1 }]}>{t("lq_rewardGot", { reward: rewardText(got) })}</Text>
            </View>
          ) : null}
          {!again && right < qs.length && !qs.some(pendingOf) ? <Text style={styles.small}>{t("lq_retryTomorrow")}</Text> : null}
          {at >= qs.length ? <AppButton label={t("dq_review")} variant="secondary" onPress={() => setAt(0)} /> : null}
          {!again ? (
            <View style={{ alignSelf: "stretch" }}>
              <ShareSave label={t("sh_quiz")} cacheKey={String(right)} doc={() => myQuizDoc(title, qs, t)} />
            </View>
          ) : null}
          <AppButton label={t("lq_back")} icon="arrow-back-outline" variant="secondary" onPress={() => router.back()} />
        </Card>
      ) : null}
    </Screen>
  );
}

function QuestionCard({
  q,
  index,
  again,
  onSend,
  onNext,
  last,
}: {
  q: MyLessonQuizQ;
  index: number;
  /** undefined = 보통 풀기, null = 다시 풀기(아직 안 풂), 값 = 다시 푼 결과 */
  again?: Again | null;
  onSend: (q: MyLessonQuizQ, answer: number | string) => Promise<void>;
  onNext: () => void;
  last: boolean;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reported, setReported] = useState(!!q.mine?.reported);
  const r: Again | null = again === undefined ? (q.mine ? { answer: q.mine.answer ?? "", correct: q.mine.correct, score: q.mine.score, feedback: q.mine.feedback } : null) : again;
  const typed = q.kind === "word" || q.kind === "short";
  const picked = r && !typed ? Number(r.answer) : null;
  const pending = !!r && r.correct == null;

  const send = async (answer: number | string) => {
    setBusy(true);
    setError("");
    try {
      await onSend(q, answer);
    } catch {
      setError(t("error_network"));
    } finally {
      setBusy(false);
    }
  };
  const report = async () => {
    try {
      await reportLessonQuiz(q.id);
      setReported(true);
    } catch {
      setError(t("error_network"));
    }
  };
  const mark = (i: number) => {
    const isRight = !!r && q.answer === i;
    const isWrongPick = !!r && picked === i && !r.correct;
    return { isRight, isWrongPick, style: [isRight && styles.okBox, isWrongPick && styles.badBox] };
  };
  const answerText = q.kind === "mc" ? MARK[q.answer ?? 0] : q.kind === "ox" ? OX[q.answer ?? 0] : q.model_answer ?? "";

  return (
    <Card style={{ gap: space.md }}>
      <Text style={styles.tag}>{`${index + 1}. ${t(kindKey[q.kind])}`}</Text>
      <Text style={styles.question}>{q.question}</Text>

      {q.kind === "mc"
        ? q.choices.map((c, i) => {
            const m = mark(i);
            return (
              <Pressable key={i} disabled={!!r || busy} onPress={() => send(i)} style={({ pressed }) => [styles.choice, ...m.style, pressed && { opacity: 0.7 }]}>
                <Text style={[styles.choiceText, { flex: 1 }]}>{`${MARK[i]} ${c}`}</Text>
                {m.isRight ? <Ionicons name="checkmark-circle" size={22} color={colors.success} /> : null}
                {m.isWrongPick ? <Ionicons name="close-circle" size={22} color={colors.danger} /> : null}
              </Pressable>
            );
          })
        : null}

      {q.kind === "ox" ? (
        <View style={styles.oxRow}>
          {OX.map((o, i) => {
            const m = mark(i);
            return (
              <Pressable key={o} disabled={!!r || busy} onPress={() => send(i)} accessibilityLabel={o} style={({ pressed }) => [styles.oxBtn, ...m.style, pressed && { opacity: 0.7 }]}>
                <Text style={[styles.oxMark, { color: i === 0 ? colors.success : colors.danger }]}>{o}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {typed && !r ? (
        <>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline={q.kind === "short"}
            placeholder={q.kind === "word" ? t("dq_wordPh") : t("dq_shortPh")}
            placeholderTextColor={colors.faint}
            style={[styles.input, q.kind === "word" && { minHeight: 0 }]}
            maxLength={q.kind === "word" ? 200 : 1000}
            editable={!busy}
          />
          <AppButton label={busy ? t("dq_grading") : t("dq_submit")} icon="checkmark-outline" onPress={() => send(text)} disabled={busy || !text.trim()} />
        </>
      ) : null}
      {busy && !typed ? <ActivityIndicator color={colors.primary} /> : null}

      {r ? (
        <View style={{ gap: space.sm }}>
          {pending ? (
            <Banner color={colors.warning} bg={colors.warningDim} icon="time-outline" text={t("dq_pending")} />
          ) : q.kind === "short" ? (
            <Banner color={r.correct ? colors.success : colors.danger} bg={r.correct ? colors.successDim : colors.dangerDim} icon={r.correct ? "checkmark-circle" : "alert-circle"} text={t("dq_shortScore", { score: r.score })} />
          ) : (
            <Banner
              color={r.correct ? colors.success : colors.danger}
              bg={r.correct ? colors.successDim : colors.dangerDim}
              icon={r.correct ? "checkmark-circle" : "close-circle"}
              text={r.correct ? t("dq_right") : t("lq_wrong", { answer: answerText })}
            />
          )}
          {typed ? (
            <>
              <Text style={styles.label}>{t("dq_myAnswer")}</Text>
              <Text style={styles.body}>{r.answer}</Text>
              {r.feedback ? <Text style={styles.body}>{r.feedback}</Text> : null}
              {q.kind === "short" && q.model_answer ? (
                <>
                  <Text style={styles.label}>{t("dq_modelAnswer")}</Text>
                  <Text style={styles.body}>{q.model_answer}</Text>
                </>
              ) : null}
            </>
          ) : null}
          {q.explanation ? (
            <>
              <Text style={styles.label}>{t("dq_explanation")}</Text>
              <Text style={styles.body}>{q.explanation}</Text>
            </>
          ) : null}
          {!last ? <AppButton label={t("dq_next")} icon="arrow-forward-outline" onPress={onNext} /> : null}
          {reported ? (
            <Text style={styles.small}>{t("lq_reported")}</Text>
          ) : (
            <Pressable onPress={report} hitSlop={8} style={styles.reportBtn}>
              <Ionicons name="flag-outline" size={14} color={colors.faint} />
              <Text style={styles.faint}>{t("dq_report")}</Text>
            </Pressable>
          )}
        </View>
      ) : null}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
    </Card>
  );
}

/** 채점 결과 띠: 색 바탕 + 아이콘 + 글 (색만으로 구분하지 않게 아이콘도) */
function Banner({ color, bg, icon, text }: { color: string; bg: string; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.result, { color, flex: 1 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 17, fontWeight: "800" },
  dots: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  dot: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  dotText: { color: colors.text, fontWeight: "700" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  mini: { width: 10, height: 10, borderRadius: 5 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  faint: { color: colors.faint, fontSize: 13 },
  tag: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  question: { color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: "600" },
  choice: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, padding: space.md, backgroundColor: colors.card },
  choiceText: { color: colors.text, fontSize: 15, lineHeight: 22 },
  okBox: { borderColor: colors.success, backgroundColor: "rgba(34,197,94,0.15)" },
  badBox: { borderColor: colors.danger, backgroundColor: "rgba(239,68,68,0.15)" },
  oxRow: { flexDirection: "row", gap: space.md },
  oxBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: space.lg, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  oxMark: { fontSize: 40, fontWeight: "800" },
  input: { color: colors.text, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.md, minHeight: 80, fontSize: 15, textAlignVertical: "top" },
  label: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  body: { color: colors.text, fontSize: 14, lineHeight: 21 },
  banner: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md, padding: space.md },
  result: { fontSize: 16, fontWeight: "700" },
  reportBtn: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-end" },
  big: { color: colors.text, fontSize: 17, fontWeight: "700" },
  score: { color: colors.primaryText, fontSize: 28, fontWeight: "800" },
  reward: { flexDirection: "row", alignItems: "center", gap: space.sm, alignSelf: "stretch", backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.md },
});
