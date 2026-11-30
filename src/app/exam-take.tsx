import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useLocalSearchParams, usePreventRemove } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { LANGUAGES } from "@/i18n";
import { appExamEvent, enterAppExam, getAppExam, getAppTranslation, NetworkError, saveAppAnswers, submitAppExam, type AppPaper } from "@/lib/api";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

type Ans = Record<string, number | string>;
const CIRCLE = ["①", "②", "③", "④"];
const codeOf = (e: unknown) => (e instanceof NetworkError ? e.detail?.code : undefined);

function mmss(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** 교육생: 앱으로 시험 보기 (입장 코드 → 문제 → 자동 저장 → 제출). 시간은 서버 시각 기준 */
export default function ExamTake() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [paper, setPaper] = useState<AppPaper | null>(null);
  const [need, setNeed] = useState<{ title: string; open: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Ans>({});
  const [save, setSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [left, setLeft] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const offset = useRef(0); // 서버 시각 - 기기 시각 (ms)
  const pending = useRef<Record<string, number | string | null>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitting = useRef(false);
  // 번역 보기 (문제·보기만, 채점은 한국어 기준)
  const [trLang, setTrLang] = useState("");
  const [tr, setTr] = useState<Record<string, { question: string; choices: string[] }>>({});
  const [trBusy, setTrBusy] = useState(false);
  const [trErr, setTrErr] = useState("");
  const pickLang = async (lang: string) => {
    setTrErr("");
    setTrLang(lang);
    if (!lang) return;
    setTrBusy(true);
    try {
      const r = await getAppTranslation(id, lang);
      setTr(r.items);
      if (r.missing) setTrErr(t("ex_tr_some"));
    } catch (e) {
      setTrLang("");
      setTrErr(t(examErrorKey(codeOf(e))));
    } finally {
      setTrBusy(false);
    }
  };

  const take = useCallback((p: AppPaper) => {
    offset.current = new Date(p.exam.now).getTime() - Date.now();
    setPaper(p);
    setAnswers(p.answers);
    setDone(p.exam.submitted || !p.exam.open);
  }, []);

  const load = useCallback(() => {
    setFailed(false);
    getAppExam(id)
      .then((p) => (setNeed(null), take(p)))
      .catch((e) => {
        if (codeOf(e) === "ex_not_entered") {
          const d = (e as NetworkError).detail as { open?: boolean; title?: string } | null;
          setNeed({ title: d?.title ?? "", open: !!d?.open });
        } else setFailed(true);
      });
  }, [id, take]);
  useEffect(load, [load]);

  const inExam = !!paper && !done;

  // 저장: 고를 때마다 모아서 0.8초 뒤 보냄 (실패하면 다음에 같이)
  const flush = useCallback(async () => {
    const batch = pending.current;
    if (!Object.keys(batch).length) return true;
    pending.current = {};
    setSave("saving");
    try {
      await saveAppAnswers(id, batch);
      setSave("saved");
      return true;
    } catch (e) {
      pending.current = { ...batch, ...pending.current };
      const c = codeOf(e);
      if (c === "ex_submitted" || c === "ex_time_over") setDone(true);
      setSave("error");
      return false;
    }
  }, [id]);
  const set = (qid: string, v: number | string | null) => {
    setAnswers((a) => {
      const n = { ...a };
      if (v === null || v === "") delete n[qid];
      else n[qid] = v;
      return n;
    });
    pending.current[qid] = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 800);
  };

  const submit = useCallback(async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setErr("");
    try {
      if (timer.current) clearTimeout(timer.current);
      await submitAppExam(id, pending.current);
      pending.current = {};
      setDone(true);
    } catch (e) {
      const c = codeOf(e);
      if (c === "ex_submitted") setDone(true);
      else setErr(t(examErrorKey(c)));
    } finally {
      submitting.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }, [id, t]);

  // 남은 시간 (끝나면 자동 제출)
  useEffect(() => {
    if (!inExam || !paper?.exam.ends_at) return;
    const end = new Date(paper.exam.ends_at).getTime();
    const tick = () => {
      const s = (end - (Date.now() + offset.current)) / 1000;
      setLeft(s);
      if (s <= 0) submit();
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [inExam, paper?.exam.ends_at, submit]);

  // 앱을 나가면 기록 (막지는 않음, 교사가 감독 화면에서 봄)
  useEffect(() => {
    if (!inExam) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") appExamEvent(id, "leave").catch(() => undefined);
      else if (s === "active") appExamEvent(id, "back").catch(() => undefined);
    });
    return () => sub.remove();
  }, [inExam, id]);

  // 시험 중에는 뒤로 가기 막기 (제출해야 나갈 수 있음)
  usePreventRemove(inExam, () => undefined);
  useEffect(() => {
    if (!inExam) return;
    const hb = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => hb.remove();
  }, [inExam]);

  const enter = async () => {
    setErr("");
    setBusy(true);
    try {
      take(await enterAppExam(id, code));
      setNeed(null);
    } catch (e) {
      setErr(t(examErrorKey(codeOf(e))));
    } finally {
      setBusy(false);
    }
  };

  const header = <Stack.Screen options={{ title: paper?.exam.title || need?.title || t("ex_take_title"), headerBackVisible: !inExam, gestureEnabled: !inExam }} />;

  if (need) {
    return (
      <Screen>
        {header}
        <Card style={{ gap: space.sm }}>
          <Text style={styles.title}>{t("ex_take_codeTitle")}</Text>
          {need.open ? (
            <>
              <Text style={styles.small}>{t("ex_take_codeHint")}</Text>
              <TextInput
                style={styles.code}
                value={code}
                onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 4))}
                keyboardType="number-pad"
                maxLength={4}
                placeholder="0000"
                placeholderTextColor={colors.faint}
                accessibilityLabel={t("ex_take_codeTitle")}
              />
              <AppButton label={t("ex_take_enter")} icon="enter-outline" disabled={busy || code.length !== 4} onPress={enter} />
              <Text style={styles.small}>{t("ex_take_rules")}</Text>
            </>
          ) : (
            <Text style={styles.small}>{t("ex_take_notOpen")}</Text>
          )}
          {err ? <Text style={styles.err}>{err}</Text> : null}
        </Card>
      </Screen>
    );
  }
  if (failed && !paper) return <Screen>{header}<ErrorRetry onRetry={load} /></Screen>;
  if (!paper) return <Screen>{header}<LoadingView /></Screen>;

  if (done) {
    return (
      <Screen>
        {header}
        <Card style={{ gap: space.sm, alignItems: "center" }}>
          <Ionicons name="checkmark-circle" size={48} color={colors.success} />
          <Text style={styles.title}>{t("ex_take_doneTitle")}</Text>
          <Text style={[styles.small, { textAlign: "center" }]}>{t("ex_take_doneHint")}</Text>
          <AppButton label={t("ex_take_home")} icon="home-outline" onPress={() => router.replace("/student")} />
        </Card>
      </Screen>
    );
  }

  const qs = paper.questions;
  const answered = qs.filter((q) => answers[q.id] !== undefined && String(answers[q.id]).trim() !== "").length;
  const low = left !== null && left < 300;
  const footer = (
    <View style={styles.footer}>
      <View style={styles.footRow}>
        <Ionicons name="time-outline" size={18} color={low ? colors.danger : colors.text} />
        <Text style={[styles.timer, low && { color: colors.danger }]}>{left === null ? "…" : mmss(left)}</Text>
        <Text style={styles.small}>{t("ex_take_answered", { n: answered, total: qs.length })}</Text>
        <View style={{ flex: 1 }} />
        <Text style={[styles.small, save === "error" && { color: colors.danger }]}>
          {save === "saving" ? t("ex_take_saving") : save === "error" ? t("ex_take_saveErr") : save === "saved" ? t("ex_take_saved") : ""}
        </Text>
      </View>
      {confirm ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.warn}>
            {qs.length - answered > 0 ? t("ex_take_confirmLeft", { n: qs.length - answered }) : t("ex_take_confirmAll")}
          </Text>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("ex_take_keep")} variant="secondary" onPress={() => setConfirm(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton label={t("ex_take_submitNow")} icon="paper-plane-outline" disabled={busy} onPress={submit} />
            </View>
          </View>
        </View>
      ) : (
        <AppButton label={t("ex_take_submit")} icon="paper-plane-outline" disabled={busy} onPress={() => (flush(), setConfirm(true))} />
      )}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </View>
  );

  return (
    <Screen footer={footer}>
      {header}
      <Card style={{ gap: 4 }}>
        <Text style={styles.title}>{t("ex_take_head", { form: paper.exam.form, n: qs.length, max: paper.exam.max_score })}</Text>
        <Text style={styles.small}>{t("ex_take_autosave")}</Text>
      </Card>
      {paper.exam.can_translate ? (
        <Card style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Ionicons name="language-outline" size={18} color={colors.primary} />
            <Text style={[styles.name, { flex: 1 }]}>{t("ex_tr_title")}</Text>
            {trBusy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {[{ code: "", nativeName: t("ex_tr_off") }, ...LANGUAGES.filter((l) => l.code !== "ko")]
              .sort((a, b) => (a.code === i18n.language ? -1 : b.code === i18n.language ? 1 : 0))
              .map((l) => (
                <Pressable
                  key={l.code}
                  disabled={trBusy}
                  onPress={() => pickLang(l.code)}
                  style={[styles.langChip, trLang === l.code && styles.picked]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: trLang === l.code }}
                >
                  <Text style={[styles.small, trLang === l.code && { color: colors.primary, fontWeight: "800" }]}>{l.nativeName}</Text>
                </Pressable>
              ))}
          </ScrollView>
          <Text style={styles.small}>{trBusy ? t("ex_tr_making") : t("ex_tr_hint")}</Text>
          {trErr ? <Text style={styles.warn}>{trErr}</Text> : null}
        </Card>
      ) : null}
      {qs.map((q) => {
        const a = answers[q.id];
        return (
          <Card key={q.id} style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Text style={styles.qNo}>{q.no}.</Text>
              <Text style={[styles.qText, { flex: 1 }]}>{q.question}</Text>
              <Text style={styles.small}>{t("ex_q_pts", { n: q.points })}</Text>
            </View>
            {trLang && tr[q.id] ? <Text style={styles.trText}>{tr[q.id].question}</Text> : null}
            {q.kind === "ox" ? (
              <View style={{ flexDirection: "row", gap: space.sm }}>
                {["O", "X"].map((label, i) => (
                  <Pressable
                    key={label}
                    onPress={() => set(q.id, a === i ? null : i)}
                    style={[styles.ox, a === i && styles.picked]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: a === i }}
                    accessibilityLabel={`${q.no} ${label}`}
                  >
                    <Text style={[styles.oxText, a === i && { color: colors.primary }]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : q.kind === "mc" ? (
              <View style={{ gap: 6 }}>
                {q.choices.map((c, i) => (
                  <Pressable
                    key={i}
                    onPress={() => set(q.id, a === i ? null : i)}
                    style={[styles.choice, a === i && styles.picked]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: a === i }}
                  >
                    <Text style={[styles.circle, a === i && { color: colors.primary }]}>{CIRCLE[i]}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.choiceText, a === i && { color: colors.primary, fontWeight: "800" }]}>{c}</Text>
                      {trLang && tr[q.id]?.choices[i] ? <Text style={styles.trSmall}>{tr[q.id].choices[i]}</Text> : null}
                    </View>
                  </Pressable>
                ))}
              </View>
            ) : (
              <TextInput
                style={[styles.input, q.kind === "short" && { minHeight: 110, textAlignVertical: "top" }]}
                value={String(a ?? "")}
                onChangeText={(v) => set(q.id, v)}
                multiline={q.kind === "short"}
                maxLength={q.kind === "short" ? 2000 : 200}
                placeholder={t(q.kind === "short" ? "ex_take_shortPh" : "ex_take_wordPh")}
                placeholderTextColor={colors.faint}
                accessibilityLabel={`${q.no} ${q.question}`}
              />
            )}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: 14, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14, fontWeight: "700" },
  code: {
    color: colors.text,
    fontSize: 32,
    fontWeight: "900",
    letterSpacing: 12,
    textAlign: "center",
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 12,
  },
  footer: { gap: 8 },
  footRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  timer: { color: colors.text, fontSize: 20, fontWeight: "900", fontVariant: ["tabular-nums"] },
  qNo: { color: colors.text, fontSize: font.body, fontWeight: "900" },
  qText: { color: colors.text, fontSize: font.body, fontWeight: "700", lineHeight: 24 },
  ox: { flex: 1, alignItems: "center", paddingVertical: 12, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border },
  oxText: { color: colors.text, fontSize: 22, fontWeight: "900" },
  picked: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  choice: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border },
  circle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  choiceText: { color: colors.text, fontSize: font.body },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  langChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  trText: { color: "#2C5DAA", fontSize: font.body - 1, lineHeight: 21, paddingLeft: 4, borderLeftWidth: 3, borderLeftColor: "#BFD3F2" },
  trSmall: { color: "#2C5DAA", fontSize: 13, lineHeight: 18 },
  input: {
    color: colors.text,
    fontSize: 16,
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: 10,
  },
});
