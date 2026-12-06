import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { LessonQuizRetryCard } from "@/components/LessonQuizRetryCard";
import { AppButton, Body, Card, Screen, SectionTitle } from "@/components/ui";
import { answerDaily, getDailyHistory, getMyDaily, isConnectionError, reportQuestion, type DailyItem, type MyDaily } from "@/lib/api";
import { onOnline } from "@/lib/netStatus";
import { useSession } from "@/state/session";
import { useRoleGuide } from "@/lib/guide";
import { kindKey } from "@/screens/QuizBank";
import { textbookError } from "@/screens/TextbookParts";
import { colors, radius, space } from "@/theme";

const MARK = ["①", "②", "③", "④"];
const OX = ["O", "X"];

// ---- 약한 와이파이 대비 (박사 승인 2026-12-06) ----
// 오늘 문제를 받아 두고(끊겨도 그날은 다시 보임), 끊겼을 때 푼 답은 보관했다가 연결되면 보내 채점한다.
type Held = Record<string, { answer: number | string; lang: string }>;
const today = () => new Date().toDateString();
const cacheKey = (uid: string | undefined, lang: string) => `daily_cache:v1:${uid ?? "-"}:${lang}`;
const heldKey = (uid: string | undefined) => `daily_held:v1:${uid ?? "-"}`;

async function readJson<T>(k: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** 오늘의 문제: 한 문제씩 풀고 바로 채점·해설, 근거 쪽으로 가기, 신고, 지난 문제 */
export default function DailyScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [data, setData] = useState<MyDaily | null>(null);
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);
  const [mine, setMine] = useState(lang !== "ko"); // 내 언어로 보기
  const [history, setHistory] = useState<{ day: string; items: DailyItem[]; done: number }[] | null>(null);
  const { user } = useSession();
  const uid = user?.id;
  const [held, setHeld] = useState<Held>({});
  const heldRef = useRef<Held>({});
  const flushing = useRef(false);
  const saveHeld = (h: Held) => {
    heldRef.current = h;
    setHeld(h);
    void AsyncStorage.setItem(heldKey(uid), JSON.stringify({ day: today(), held: h })).catch(() => null);
  };

  const load = useCallback(() => {
    getMyDaily(lang)
      .then((d) => {
        void AsyncStorage.setItem(cacheKey(uid, lang), JSON.stringify({ day: today(), data: d })).catch(() => null);
        return d;
      })
      .catch(async (e) => {
        // 끊겼으면 오늘 받아 둔 문제로
        const c = await readJson<{ day: string; data: MyDaily }>(cacheKey(uid, lang));
        if (c && c.day === today()) return c.data;
        throw e;
      })
      .then((d) => {
        setData(d);
        if (d.ready) {
          const first = d.items.findIndex((i) => !i.result && !heldRef.current[i.id]);
          setAt(first < 0 ? d.items.length : first);
        }
        void flush();
      })
      .catch((e) => setError(textbookError(t, e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, t, uid]);
  useFocusEffect(load);
  useRoleGuide("daily", !!data?.ready);

  // 보관한 답 불러오기 (오늘 것만)
  useEffect(() => {
    void readJson<{ day: string; held: Held }>(heldKey(uid)).then((v) => {
      const h = v && v.day === today() ? v.held : {};
      heldRef.current = h;
      setHeld(h);
    });
  }, [uid]);

  /** 보관한 답을 보내 채점한다. 다시 끊기면 멈추고 다음에 */
  const flush = async () => {
    if (flushing.current || !Object.keys(heldRef.current).length) return;
    flushing.current = true;
    try {
      for (const [qid, h] of Object.entries(heldRef.current)) {
        try {
          const it = await answerDaily(qid, h.answer, h.lang);
          setData((cur) => (cur ? withItem(cur, it) : cur));
        } catch (e) {
          if (isConnectionError(e)) return;
          // 이미 낸 답·날이 바뀐 문제 등: 보관한 답은 버린다
        }
        const rest = { ...heldRef.current };
        delete rest[qid];
        saveHeld(rest);
      }
    } finally {
      flushing.current = false;
    }
  };
  useEffect(() => {
    if (!Object.keys(held).length) return;
    const off = onOnline((v) => v && void flush());
    const id = setInterval(() => void flush(), 20000);
    return () => {
      off();
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);

  if (error && !data) return <Screen>{<Text style={styles.error}>{error}</Text>}</Screen>;
  if (!data) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} />
        <Body muted>{t("dq_loading")}</Body>
      </Screen>
    );
  }
  if (!data.ready) {
    return (
      <Screen>
        <LessonQuizRetryCard />
        <Body muted>{t(data.reason === "no_book" ? "theory_noBook" : "dq_noQuestions")}</Body>
      </Screen>
    );
  }

  const replace = (item: DailyItem) => setData(withItem(data, item));

  const finished = data.done >= data.total;
  const showHistory = async () => {
    try {
      setHistory((await getDailyHistory(lang)).days);
    } catch (e) {
      setError(textbookError(t, e));
    }
  };

  return (
    <Screen>
      <LessonQuizRetryCard />
      <Spot id="daily.dots">
      <View style={styles.dots}>
        {data.items.map((it, i) => (
          <Pressable key={it.id} onPress={() => setAt(i)} style={[styles.dot, { borderColor: i === at ? colors.text : "transparent", backgroundColor: dotColor(it) }]}>
            {it.result && it.result.graded_by !== "missed" ? (
              <Ionicons name={dotIcon(it)} size={18} color="#FFFFFF" />
            ) : (
              <Text style={styles.dotText}>{i + 1}</Text>
            )}
          </Pressable>
        ))}
        <View style={{ flex: 1 }} />
        {lang !== "ko" ? (
          <Pressable onPress={() => setMine(!mine)} style={styles.langBtn} hitSlop={8}>
            <Ionicons name="language-outline" size={16} color={colors.muted} />
            <Text style={styles.small}>{mine ? t("dq_showKorean") : t("dq_showMine")}</Text>
          </Pressable>
        ) : null}
      </View>
      </Spot>
      <Spot id="daily.legend">
        <Legend />
      </Spot>

      {at < data.items.length ? (
        <Spot id="daily.card">
        <QuestionCard
          key={data.items[at].id}
          item={data.items[at]}
          index={at}
          mine={mine}
          lang={lang}
          bookId={data.book_id}
          onAnswered={replace}
          held={held[data.items[at].id]?.answer}
          onHold={(answer) => saveHeld({ ...heldRef.current, [data.items[at].id]: { answer, lang } })}
          onNext={() => {
            const open = (x: DailyItem) => !x.result && !held[x.id];
            const next = data.items.findIndex((x, i) => i > at && open(x));
            const any = data.items.findIndex(open);
            setAt(next >= 0 ? next : any >= 0 ? any : data.items.length);
          }}
        />
        </Spot>
      ) : null}

      {finished ? (
        <Card style={{ gap: space.sm, alignItems: "center" }}>
          <Text style={styles.big}>{t("dq_doneTitle")}</Text>
          <Text style={styles.score}>
            {data.score} / {data.max_score}
          </Text>
          {/* 서술형이 채점 대기면 점수가 낮아 보이지 않게 알려 줌 (점검 방5) */}
          {data.items.some((x) => x.result?.graded_by === "pending") ? (
            <Text style={[styles.small, { color: colors.warning, fontWeight: "700" }]}>
              {t("dq_endPending", { n: data.items.filter((x) => x.result?.graded_by === "pending").length })}
            </Text>
          ) : null}
          <Text style={styles.small}>{t("dq_streak", { n: Math.max(1, data.streak) })}</Text>
          {at < data.items.length ? null : <AppButton label={t("dq_review")} variant="secondary" onPress={() => setAt(0)} />}
        </Card>
      ) : null}

      <Spot id="daily.history">
        <SectionTitle>{t("dq_history")}</SectionTitle>
      </Spot>
      {history === null ? <AppButton label={t("dq_showHistory")} variant="secondary" icon="time-outline" onPress={showHistory} /> : null}
      {history && history.length === 0 ? <Body muted>{t("dq_noHistory")}</Body> : null}
      {history?.map((d) => (
        <Card key={d.day} style={{ gap: space.xs }}>
          <Text style={styles.unit}>
            {d.day} · {t("dq_dayDone", { done: d.done, total: d.items.length })}
          </Text>
          {d.items.map((it) => (
            <View key={it.id} style={styles.histRow}>
              <View style={[styles.mini, { backgroundColor: dotColor(it) }]} />
              <Text style={styles.histText} numberOfLines={2}>
                {mine && it.tr ? it.tr.question : it.question}
              </Text>
              {it.page ? (
                <Pressable onPress={() => router.push(`/book?id=${data.book_id}&page=${it.page}`)} hitSlop={8}>
                  <Text style={styles.link}>{t("dq_pageShort", { page: it.printed_page })}</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </Card>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Screen>
  );
}

function withItem(data: MyDaily, item: DailyItem): MyDaily {
  if (!data.ready) return data;
  const items = data.items.map((x) => (x.id === item.id ? item : x));
  const answered = items.filter((x) => x.result);
  return { ...data, items, done: answered.length, score: answered.reduce((s, x) => s + (x.result?.score ?? 0), 0) };
}

function dotColor(it: DailyItem) {
  const r = it.result;
  if (!r || r.graded_by === "missed") return colors.border;
  if (r.graded_by === "pending") return colors.warning;
  return r.correct ? colors.success : colors.danger;
}

function dotIcon(it: DailyItem): keyof typeof Ionicons.glyphMap {
  const r = it.result!;
  if (r.graded_by === "pending") return "time-outline";
  return r.correct ? "checkmark" : "close";
}

function Legend() {
  const { t } = useTranslation();
  const items: [string, string][] = [
    [colors.success, t("dq_legendRight")],
    [colors.danger, t("dq_legendWrong")],
    [colors.warning, t("dq_legendPending")],
    [colors.border, t("dq_legendTodo")],
  ];
  return (
    <View style={styles.legend}>
      {items.map(([c, l]) => (
        <View key={l} style={styles.legendItem}>
          <View style={[styles.mini, { backgroundColor: c }]} />
          <Text style={styles.small}>{l}</Text>
        </View>
      ))}
    </View>
  );
}

function QuestionCard({
  item,
  index,
  mine,
  lang,
  bookId,
  onAnswered,
  onNext,
  held,
  onHold,
}: {
  item: DailyItem;
  index: number;
  mine: boolean;
  lang: string;
  bookId: string;
  onAnswered: (it: DailyItem) => void;
  onNext: () => void;
  /** 끊겼을 때 보관한 답 (연결되면 채점) */
  held?: number | string;
  onHold: (answer: number | string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [reported, setReported] = useState(false);
  const r = item.result;
  const q = mine && item.tr ? item.tr.question : item.question;
  const choices = mine && item.tr?.choices?.length ? item.tr.choices : item.choices;

  const send = async (answer: number | string) => {
    setBusy(true);
    setError("");
    try {
      onAnswered(await answerDaily(item.id, answer, lang));
    } catch (e) {
      if (isConnectionError(e)) onHold(answer);
      else setError(textbookError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const doReport = async () => {
    try {
      await reportQuestion(item.id, reason.trim());
      setReported(true);
      setReporting(false);
    } catch (e) {
      setError(textbookError(t, e));
    }
  };

  const picked = r?.answer != null && (item.kind === "mc" || item.kind === "ox") ? Number(r.answer) : null;
  const typed = item.kind === "word" || item.kind === "short";
  const expl = mine && r?.tr?.explanation ? r.tr.explanation : r?.explanation;
  const model = mine && r?.tr?.model_answer ? r.tr.model_answer : r?.model_answer;

  return (
    <Card style={{ gap: space.md }}>
      <View style={styles.rowBetween}>
        <Text style={styles.tag}>
          {index + 1}. {t(kindKey[item.kind])}
        </Text>
        <Text style={styles.unit} numberOfLines={1}>
          {item.review ? t("dq_liveReview") : item.exam_review ? t("dq_examReview", { unit: item.unit_title }) : item.unit_title}
        </Text>
      </View>
      <Text style={styles.question}>{q}</Text>

      {item.kind === "mc"
        ? choices.map((c, i) => {
            const isRight = r && r.correct_choice === i;
            const isWrongPick = r && picked === i && !r.correct;
            return (
              <Pressable
                key={i}
                disabled={!!r || busy || held != null}
                onPress={() => send(i)}
                style={({ pressed }) => [
                  styles.choice,
                  !r && held === i && { borderColor: colors.primary, backgroundColor: colors.primaryDim },
                  isRight && { borderColor: colors.success, backgroundColor: "rgba(34,197,94,0.15)" },
                  isWrongPick && { borderColor: colors.danger, backgroundColor: "rgba(239,68,68,0.15)" },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.choiceText, { flex: 1 }]}>
                  {MARK[i]} {c}
                </Text>
                {isRight ? <Ionicons name="checkmark-circle" size={22} color={colors.success} /> : null}
                {isWrongPick ? <Ionicons name="close-circle" size={22} color={colors.danger} /> : null}
              </Pressable>
            );
          })
        : null}

      {item.kind === "ox" ? (
        <View style={styles.oxRow}>
          {OX.map((m, i) => {
            const isRight = r && r.correct_choice === i;
            const isWrongPick = r && picked === i && !r.correct;
            return (
              <Pressable
                key={m}
                disabled={!!r || busy || held != null}
                onPress={() => send(i)}
                style={({ pressed }) => [
                  styles.oxBtn,
                  !r && held === i && { borderColor: colors.primary, backgroundColor: colors.primaryDim },
                  isRight && { borderColor: colors.success, backgroundColor: "rgba(34,197,94,0.15)" },
                  isWrongPick && { borderColor: colors.danger, backgroundColor: "rgba(239,68,68,0.15)" },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.oxMark, { color: i === 0 ? colors.success : colors.danger }]}>{m}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {!r && held != null ? (
        <View style={styles.heldBox}>
          <Ionicons name="cloud-upload-outline" size={18} color={colors.primaryText} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.body, { color: colors.primaryText, fontWeight: "700" }]}>{t("dq_held")}</Text>
            {typed ? <Text style={styles.small}>{t("dq_myAnswer")}: {String(held)}</Text> : null}
          </View>
        </View>
      ) : null}
      {!r && held != null ? <AppButton label={t("dq_next")} variant="secondary" icon="arrow-forward-outline" onPress={onNext} /> : null}

      {typed && !r && held == null ? (
        <>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline={item.kind === "short"}
            placeholder={item.kind === "word" ? t("dq_wordPh") : t("dq_shortPh")}
            placeholderTextColor={colors.faint}
            style={[styles.input, item.kind === "word" && { minHeight: 0 }]}
            maxLength={item.kind === "word" ? 200 : 1000}
            editable={!busy}
            returnKeyType={item.kind === "word" ? "done" : "default"}
          />
          <Text style={styles.small}>{t("dq_micHint")}</Text>
          <AppButton label={busy ? t("dq_grading") : t("dq_submit")} icon="checkmark-outline" onPress={() => send(text)} disabled={busy || !text.trim()} />
        </>
      ) : null}
      {busy && !typed ? <ActivityIndicator color={colors.primary} /> : null}

      {r ? (
        <View style={{ gap: space.sm }}>
          <ResultLine item={item} />
          {typed ? (
            <>
              <Text style={styles.label}>{t("dq_myAnswer")}</Text>
              <Text style={styles.body}>{r.answer}</Text>
              {r.feedback ? <Text style={styles.body}>{r.feedback}</Text> : null}
              <Text style={styles.label}>{t("dq_modelAnswer")}</Text>
              <Text style={styles.body}>{model}</Text>
            </>
          ) : null}
          {expl ? (
            <>
              <Text style={styles.label}>{t("dq_explanation")}</Text>
              <Text style={styles.body}>{expl}</Text>
            </>
          ) : null}
          {item.page ? (
            <AppButton
              label={t("dq_openPage", { page: item.printed_page })}
              icon="book-outline"
              variant="secondary"
              onPress={() => router.push(`/book?id=${bookId}&page=${item.page}`)}
            />
          ) : null}
          <AppButton label={t("dq_next")} icon="arrow-forward-outline" onPress={onNext} />
        </View>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {reported ? (
        <Text style={styles.small}>{t("dq_reported")}</Text>
      ) : reporting ? (
        <View style={{ gap: space.sm }}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder={t("dq_reportPh")}
            placeholderTextColor={colors.faint}
            style={styles.input}
            maxLength={300}
          />
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setReporting(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton label={t("dq_reportSend")} variant="danger" onPress={doReport} />
            </View>
          </View>
        </View>
      ) : (
        <Pressable onPress={() => setReporting(true)} hitSlop={8} style={styles.reportBtn}>
          <Ionicons name="flag-outline" size={14} color={colors.faint} />
          <Text style={styles.faint}>{t("dq_report")}</Text>
        </Pressable>
      )}
    </Card>
  );
}

function ResultLine({ item }: { item: DailyItem }) {
  const { t } = useTranslation();
  const r = item.result!;
  if (r.graded_by === "pending") return <Banner color={colors.warning} bg={colors.warningDim} icon="time-outline" text={t("dq_pending")} />;
  if (item.kind === "mc" || item.kind === "ox" || item.kind === "word") {
    const answer = item.kind === "mc" ? MARK[r.correct_choice ?? 0] : item.kind === "ox" ? OX[r.correct_choice ?? 0] : r.model_answer;
    return (
      <Banner
        color={r.correct ? colors.success : colors.danger}
        bg={r.correct ? colors.successDim : colors.dangerDim}
        icon={r.correct ? "checkmark-circle" : "close-circle"}
        text={(r.correct ? t("dq_right") : t("dq_wrong", { answer })) + (r.graded_by === "teacher" ? `  (${t("dq_byTeacher")})` : "")}
      />
    );
  }
  return (
    <Banner
      color={r.correct ? colors.success : colors.danger}
      bg={r.correct ? colors.successDim : colors.dangerDim}
      icon={r.correct ? "checkmark-circle" : "alert-circle"}
      text={t("dq_shortScore", { score: r.score }) + (r.graded_by === "teacher" ? `  (${t("dq_byTeacher")})` : "")}
    />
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
  heldBox: { flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: colors.primaryDim, borderRadius: radius.sm, padding: space.sm },
  error: { color: colors.danger },
  dots: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dot: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  dotText: { color: colors.text, fontWeight: "700" },
  banner: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md, padding: space.md },
  langBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  mini: { width: 10, height: 10, borderRadius: 5 },
  small: { color: colors.muted, fontSize: 13 },
  faint: { color: colors.faint, fontSize: 13 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  tag: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  unit: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  question: { color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: "600" },
  choice: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: colors.card,
  },
  choiceText: { color: colors.text, fontSize: 15, lineHeight: 22 },
  oxRow: { flexDirection: "row", gap: space.md },
  oxBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.cardAlt,
  },
  oxMark: { fontSize: 40, fontWeight: "800" },
  input: {
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.md,
    padding: space.md,
    minHeight: 80,
    fontSize: 15,
    textAlignVertical: "top",
  },
  label: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  body: { color: colors.text, fontSize: 14, lineHeight: 21 },
  result: { fontSize: 16, fontWeight: "700" },
  reportBtn: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-end" },
  big: { color: colors.text, fontSize: 17, fontWeight: "700" },
  score: { color: colors.primaryText, fontSize: 28, fontWeight: "800" },
  histRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  histText: { color: colors.text, fontSize: 13, flex: 1 },
  link: { color: colors.primaryText, fontSize: 13 },
});
