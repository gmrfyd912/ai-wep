import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Screen } from "@/components/ui";
import { cleanupOffTopic, findOffTopic, type OffTopicItem, type OffTopicReason } from "@/lib/api";
import { confirm } from "@/screens/Comments";
import { kindKey } from "@/screens/QuizBank";
import { textbookError } from "@/screens/TextbookParts";
import { useSession } from "@/state/session";
import { colors, space } from "@/theme";

const REASONS: OffTopicReason[] = ["meta", "unit", "front", "info", "quiz", "manual"];
const REASON_KEY: Record<OffTopicReason, string> = {
  meta: "ot_reasonMeta",
  unit: "ot_reasonUnit",
  front: "ot_reasonFront",
  info: "ot_reasonInfo",
  quiz: "ot_reasonQuiz",
  manual: "ot_reasonManual",
};

/** 시스템관리자: 본문과 상관없는 문제 찾기 → 고른 것 정리 (백업 먼저 저장, 푼 문제는 숨김) */
export default function OffTopicScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const [items, setItems] = useState<OffTopicItem[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(() => {
    setItems(null);
    setError("");
    findOffTopic(bookId)
      .then((r) => {
        setItems(r.items);
        setOff(new Set());
      })
      .catch((e) => setError(textbookError(t, e)));
  }, [bookId, t]);
  useEffect(load, [load]);

  if (user?.role !== "admin") return <Redirect href="/" />;

  const picked = (items ?? []).filter((q) => !off.has(q.id));
  const toggle = (id: string) =>
    setOff((old) => {
      const n = new Set(old);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await cleanupOffTopic(bookId, picked.map((q) => q.id));
      setDone(t("ot_done", { deleted: r.deleted, hidden: r.hidden }));
      load();
    } catch (e) {
      setError(textbookError(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Text style={styles.small}>{t("ot_intro")}</Text>
      {done ? <Text style={styles.ok}>{done}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!items && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {items && items.length === 0 ? <Body muted>{t("ot_none")}</Body> : null}
      {items && items.length ? (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.label}>{t("ot_found", { n: items.length, picked: picked.length })}</Text>
          <Text style={styles.small}>{REASONS.filter((r) => items.some((q) => q.reason === r)).map((r) => `${t(REASON_KEY[r])} ${items.filter((q) => q.reason === r).length}`).join(" · ")}</Text>
          <Text style={styles.small}>{t("ot_legend")}</Text>
          <AppButton
            label={t("ot_run", { n: picked.length })}
            icon="trash-outline"
            variant="danger"
            disabled={busy || picked.length === 0}
            onPress={() => confirm(t("ot_confirmTitle", { n: picked.length }), t("ot_confirm"), t("ot_runShort"), t("common_cancel"), run)}
          />
        </Card>
      ) : null}
      {REASONS.map((r) => {
        const list = (items ?? []).filter((q) => q.reason === r);
        if (!list.length) return null;
        return (
          <View key={r} style={{ gap: space.xs }}>
            <Text style={styles.head}>
              {t(REASON_KEY[r])} ({list.length})
            </Text>
            {list.map((q) => {
              const on = !off.has(q.id);
              return (
                <Card key={q.id} onPress={() => toggle(q.id)} style={{ gap: 4, opacity: on ? 1 : 0.5 }}>
                  <View style={styles.row}>
                    <Ionicons name={on ? "checkbox" : "square-outline"} size={20} color={on ? colors.danger : colors.faint} />
                    <Text style={styles.tag}>{t(kindKey[q.kind])}</Text>
                    {q.status === "hidden" ? <Text style={styles.small}>{t("qb_hiddenTag")}</Text> : null}
                    <View style={{ flex: 1 }} />
                    {q.printed_page ? <Text style={styles.small}>{t("dq_pageShort", { page: q.printed_page })}</Text> : null}
                  </View>
                  <Text style={styles.q}>{q.question}</Text>
                  {q.unit_title ? <Text style={styles.small}>{q.unit_title}</Text> : null}
                </Card>
              );
            })}
          </View>
        );
      })}
      <AppButton label={t("common_back")} variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  ok: { color: colors.success, fontSize: 14, fontWeight: "600" },
  error: { color: colors.danger },
  label: { color: colors.text, fontSize: 15, fontWeight: "600" },
  head: { color: colors.primaryText, fontSize: 13, fontWeight: "700", marginTop: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  tag: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  q: { color: colors.text, fontSize: 14, lineHeight: 20 },
});
