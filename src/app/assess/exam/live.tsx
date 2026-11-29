import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { endAppExam, extendAppExam, getAppMonitor, NetworkError, startAppExam, type AppExamState, type AppMonitor } from "@/lib/api";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

const errKey = (e: unknown) => examErrorKey(e instanceof NetworkError ? e.detail?.code : undefined);
const STATE_COLOR: Record<AppExamState, string> = { none: colors.faint, doing: colors.primary, done: colors.success, paper: colors.muted };

function mmss(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** 교사: 앱 시험 시작(입장 코드)·감독(5초마다 새로 읽기)·시간 연장·끝내기 */
export default function ExamLive() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<AppMonitor | null>(null);
  const [failed, setFailed] = useState(false);
  const [minutes, setMinutes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ending, setEnding] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const offset = useRef(0);

  const load = useCallback(() => {
    getAppMonitor(id)
      .then((m) => {
        offset.current = new Date(m.exam.now).getTime() - Date.now();
        setD(m);
        setFailed(false);
        setMinutes((v) => v || String(m.exam.minutes || 60));
      })
      .catch(() => setFailed(true));
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      load();
      const iv = setInterval(load, 5000);
      return () => clearInterval(iv);
    }, [load]),
  );

  const open = d?.exam.app_status === "open";
  useEffect(() => {
    if (!open || !d?.exam.ends_at) return setLeft(null);
    const end = new Date(d.exam.ends_at).getTime();
    const tick = () => setLeft((end - (Date.now() + offset.current)) / 1000);
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [open, d?.exam.ends_at]);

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
      setEnding(false);
    }
  };

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const e = d.exam;
  const count = (s: AppExamState) => d.students.filter((x) => x.state === s).length;
  const leavers = d.students.filter((x) => x.leaves > 0).length;
  const toMark = d.students.reduce((n, x) => n + x.to_mark, 0);

  return (
    <Screen>
      <Stack.Screen options={{ title: t("ex_live_title") }} />
      <Card style={{ gap: space.sm }}>
        <Text style={styles.title}>{e.title}</Text>
        {open ? (
          <>
            <Text style={styles.small}>{t("ex_live_codeLabel")}</Text>
            <Text style={styles.code} accessibilityLabel={`${t("ex_live_codeLabel")} ${e.app_code ?? ""}`}>{e.app_code}</Text>
            <View style={styles.row}>
              <Ionicons name="time-outline" size={18} color={left !== null && left < 300 ? colors.danger : colors.text} />
              <Text style={[styles.timer, left !== null && left < 300 && { color: colors.danger }]}>{left === null ? "…" : mmss(left)}</Text>
              <Text style={styles.small}>{t("ex_live_left")}</Text>
            </View>
            <View style={styles.row}>
              {[5, 10].map((m) => (
                <View key={m} style={{ flex: 1 }}>
                  <AppButton label={t("ex_live_extend", { n: m })} icon="add-circle-outline" variant="secondary" disabled={busy} onPress={() => act(() => extendAppExam(id, m))} />
                </View>
              ))}
            </View>
            {ending ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.warn}>{t("ex_live_endConfirm", { n: count("doing") })}</Text>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("ex_live_endNo")} variant="secondary" onPress={() => setEnding(false)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("ex_live_endYes")} icon="stop-circle-outline" disabled={busy} onPress={() => act(() => endAppExam(id))} />
                  </View>
                </View>
              </View>
            ) : (
              <AppButton label={t("ex_live_end")} icon="stop-circle-outline" variant="secondary" disabled={busy} onPress={() => setEnding(true)} />
            )}
          </>
        ) : (
          <>
            {e.app_status === "ended" ? <Text style={styles.small}>{t("ex_live_ended")}</Text> : null}
            <View style={styles.row}>
              <Text style={styles.name}>{t("ex_live_minutes")}</Text>
              <TextInput
                style={styles.input}
                value={minutes}
                onChangeText={(v) => setMinutes(v.replace(/\D/g, "").slice(0, 3))}
                keyboardType="number-pad"
                accessibilityLabel={t("ex_live_minutes")}
              />
              <Text style={styles.small}>{t("ex_live_min")}</Text>
            </View>
            <AppButton
              label={t(e.app_status === "ended" ? "ex_live_restart" : "ex_live_start")}
              icon="play-circle-outline"
              disabled={busy || !Number(minutes)}
              onPress={() => act(() => startAppExam(id, Number(minutes)))}
            />
            <Text style={styles.small}>{t("ex_live_startHint")}</Text>
          </>
        )}
        {err ? <Text style={styles.err}>{err}</Text> : null}
      </Card>

      <Card style={{ gap: 6 }}>
        <Text style={styles.name}>
          {t("ex_live_summary", { doing: count("doing"), done: count("done"), none: count("none") })}
          {count("paper") ? ` · ${t("ex_live_paperN", { n: count("paper") })}` : ""}
        </Text>
        {leavers ? <Text style={styles.warn}>{t("ex_live_leavers", { n: leavers })}</Text> : null}
        {toMark ? (
          <>
            <Text style={styles.small}>{t("ex_live_toMark", { n: toMark })}</Text>
            <AppButton label={t("ex_scores_open")} icon="create-outline" variant="secondary" onPress={() => router.push({ pathname: "/assess/exam/scores", params: { id } })} />
          </>
        ) : null}
      </Card>

      <SectionTitle>{t("ex_live_students")}</SectionTitle>
      {d.students.map((s) => (
        <View key={s.id} style={styles.student}>
          <View style={[styles.dot, { backgroundColor: STATE_COLOR[s.state] }]} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name}>{s.name}</Text>
            <Text style={styles.small}>
              {[
                t(`ex_live_st_${s.state}`),
                s.form ? t("ex_paper_form", { f: s.form }) : "",
                s.state === "doing" || s.state === "done" ? t("ex_take_answered", { n: s.answered, total: e.total }) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          {s.leaves ? (
            <View style={styles.leave}>
              <Ionicons name="exit-outline" size={14} color={colors.warning} />
              <Text style={styles.leaveText}>{t("ex_live_leaveN", { n: s.leaves })}</Text>
            </View>
          ) : null}
          {s.score != null ? <Text style={styles.score}>{s.score}</Text> : null}
        </View>
      ))}
      <Text style={styles.small}>{t("ex_live_legend")}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: 14, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 14, fontWeight: "700" },
  code: { color: colors.primary, fontSize: 56, fontWeight: "900", letterSpacing: 14, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  timer: { color: colors.text, fontSize: 24, fontWeight: "900", fontVariant: ["tabular-nums"] },
  input: {
    color: colors.text,
    fontSize: 16,
    width: 72,
    textAlign: "center",
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 8,
  },
  student: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.sm,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  leave: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: colors.warningDim, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  leaveText: { color: colors.warning, fontSize: 12, fontWeight: "800" },
  score: { color: colors.success, fontSize: font.body, fontWeight: "900", minWidth: 36, textAlign: "right" },
});
