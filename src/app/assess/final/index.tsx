import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { API_URL, finalAiAll, getFinalLink, getFinalList, NetworkError, type FinalList, type FinalStatus } from "@/lib/api";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 과정 종합 결과 평가표 목록: 교육생별 합계·순위·최종 의견 상태, AI 초안 모두 받기, 반 전체 ZIP (평가 E6) */
export default function FinalListScreen() {
  const { t } = useTranslation();
  const { course } = useLocalSearchParams<{ course: string }>();
  const [d, setD] = useState<FinalList | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    setFailed(false);
    getFinalList(course)
      .then(setD)
      .catch(() => setFailed(true));
  }, [course]);
  useFocusEffect(load);
  const running = !!d?.bulk?.running;
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(load, 3000);
    return () => clearInterval(iv);
  }, [running, load]);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;

  const none = d.students.filter((s) => s.status === "none").length;
  const done = d.students.filter((s) => s.status === "confirmed").length;
  const act = async (fn: () => Promise<unknown>) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
      load();
    } catch (x) {
      setErr(t(examErrorKey(x instanceof NetworkError ? x.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };
  const zip = () =>
    act(async () => {
      const l = await getFinalLink(course);
      await Linking.openURL(`${API_URL}${l.path}`);
    });

  return (
    <Screen>
      <Stack.Screen options={{ title: `${t("fin_open")} · ${d.course.name}` }} />
      <Text style={styles.small}>{t("fin_intro")}</Text>
      {d.item_count === 0 ? <Text style={styles.warn}>{t("fin_noItems")}</Text> : null}
      {d.item_count > 0 && Math.abs(d.weight_sum - 100) > 0.01 ? <Text style={styles.warn}>{t("fin_weightWarn", { n: d.weight_sum })}</Text> : null}

      <Card style={{ gap: space.sm }}>
        <Text style={styles.name}>{t("fin_count", { done, all: d.students.length })}</Text>
        {d.can_edit ? (
          !d.ai_enabled ? (
            <Text style={styles.warn}>{t("fin_aiOff")}</Text>
          ) : running ? (
            <Text style={styles.name}>{t("fin_aiRunning", { done: d.bulk!.done, total: d.bulk!.total })}</Text>
          ) : (
            <>
              {none > 0 ? <AppButton label={t("fin_aiAll", { n: none })} icon="sparkles-outline" onPress={() => act(() => finalAiAll(course))} disabled={busy} /> : null}
              <Text style={styles.small}>{t("fin_aiAllHint")}</Text>
              {d.bulk?.error ? <Text style={styles.warn}>{t("fin_aiErr")}</Text> : null}
            </>
          )
        ) : (
          <Text style={styles.small}>{t("fin_readOnly")}</Text>
        )}
        {d.students.length ? <AppButton label={t("fin_zip")} icon="download-outline" variant="secondary" onPress={zip} disabled={busy} /> : null}
        {err ? <Text style={styles.err}>{err}</Text> : null}
      </Card>

      {d.students.length === 0 ? <Text style={styles.small}>{t("fin_noStudents")}</Text> : null}
      {d.students.map((s) => (
        <Pressable
          key={s.id}
          onPress={() => router.push({ pathname: "/assess/final/[uid]", params: { uid: s.id, course } })}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel={s.name}
        >
          <Text style={styles.rank}>{t("fin_rank", { n: s.rank })}</Text>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name}>{s.name}</Text>
            <Text style={styles.small}>
              {t("fin_total", { n: s.total })}
              {s.missing ? ` · ${t("fin_missing", { n: s.missing })}` : ""}
            </Text>
          </View>
          <Text style={[styles.score, { color: scoreColor(s.total) }]}>{s.total}</Text>
          <StatusPill s={s.status} />
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      ))}
    </Screen>
  );
}

function StatusPill({ s }: { s: FinalStatus }) {
  const { t } = useTranslation();
  const c = s === "confirmed" ? colors.success : s === "draft" ? colors.warning : colors.muted;
  const bg = s === "confirmed" ? colors.successDim : s === "draft" ? colors.warningDim : colors.cardAlt;
  return <Text style={[styles.pill, { color: c, backgroundColor: bg }]}>{t(`fin_status_${s}`)}</Text>;
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  err: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rank: { color: colors.muted, fontSize: 14, fontWeight: "800", width: 34, textAlign: "center" },
  score: { fontSize: 18, fontWeight: "900" },
  pill: { fontSize: 12, fontWeight: "800", borderRadius: 9, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
});
