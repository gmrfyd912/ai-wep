import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { Card, type IconName } from "@/components/ui";
import { getInbox, seenInbox, seenInboxAll, type InboxItem, type InboxKind } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const ICON: Record<InboxKind, IconName> = {
  lesson_summary: "reader-outline",
  lesson_note: "chatbubble-ellipses-outline",
  quiz_scored: "checkmark-done-outline",
  quiz_pending: "create-outline",
  quiz_report: "flag-outline",
  signup: "person-add-outline",
  tutor_report: "flag-outline",
};

/** 홈 맨 위 "확인할 일": 누가 무엇을 보냈거나 내가 확인해야 할 일이 생기면 한 줄씩 보인다. 누르면 그 화면으로 가고 목록에서 없어진다 */
export function InboxCard() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [count, setCount] = useState(0);
  const [ask, setAsk] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getInbox()
        .then((r) => {
          if (!alive) return;
          setItems(r.items);
          setCount(r.count);
        })
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, []),
  );
  if (!items.length) return null;

  const text = (it: InboxItem) => {
    if (it.kind === "lesson_summary") return it.data.quiz ? t("ib_lesson_summaryQuiz", { name: it.name, n: it.data.quiz }) : t("ib_lesson_summary", { name: it.name });
    return t(`ib_${it.kind}`, { name: it.name });
  };
  const open = (it: InboxItem) => {
    setItems((v) => v.filter((x) => x.id !== it.id));
    setCount((n) => Math.max(0, n - 1));
    seenInbox(it.id).catch(() => null);
    if (it.kind === "lesson_summary") router.push({ pathname: "/lesson-summary", params: { id: it.ref_id } });
    else if (it.kind === "lesson_note") router.push({ pathname: "/lesson-note", params: { id: it.ref_id } });
    else if (it.kind === "quiz_scored") router.push({ pathname: "/lesson-quiz", params: { id: it.ref_id } });
    else if (it.kind === "quiz_pending" || it.kind === "quiz_report") router.push({ pathname: "/lesson-summary-edit", params: { sid: it.ref_id } });
    else if (it.kind === "tutor_report") router.push("/manage/tutor-reports");
    else if (it.kind === "signup" && user?.role === "admin") router.push("/manage/members");
    // 교사의 가입 신청: 바로 아래 "오늘 우리 반"의 가입 승인 대기에서 승인한다
  };
  const clear = () => {
    setAsk(false);
    setItems([]);
    setCount(0);
    seenInboxAll().catch(() => null);
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>{t("ib_title")}</Text>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count}</Text>
        </View>
      </View>
      <Text style={styles.meta}>{t("ib_desc")}</Text>
      {items.map((it) => (
        <Pressable key={it.id} onPress={() => open(it)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <View style={styles.tile}>
            <Ionicons name={ICON[it.kind] ?? "notifications-outline"} size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.text}>{text(it)}</Text>
            {it.created_at ? <Text style={styles.time}>{lessonDate(it.created_at, i18n.language)}</Text> : null}
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
      ))}
      {count > items.length ? <Text style={styles.meta}>{t("ib_more", { n: count - items.length })}</Text> : null}
      {ask ? (
        <View style={styles.askRow}>
          <Text style={[styles.meta, { flex: 1 }]}>{t("ib_clearAsk")}</Text>
          <Pressable onPress={clear} hitSlop={8} accessibilityRole="button">
            <Text style={styles.link}>{t("ib_clearYes")}</Text>
          </Pressable>
          <Pressable onPress={() => setAsk(false)} hitSlop={8} accessibilityRole="button">
            <Text style={[styles.link, { color: colors.muted }]}>{t("common_cancel")}</Text>
          </Pressable>
        </View>
      ) : items.length > 1 ? (
        <Pressable onPress={() => setAsk(true)} hitSlop={8} style={{ alignSelf: "flex-end" }} accessibilityRole="button">
          <Text style={[styles.link, { color: colors.muted }]}>{t("ib_clear")}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, borderWidth: 1.5, borderColor: colors.primary },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  tile: { width: 38, height: 38, borderRadius: radius.md, backgroundColor: colors.primaryDim, alignItems: "center", justifyContent: "center" },
  text: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: "600" },
  time: { color: colors.faint, fontSize: 12, marginTop: 2 },
  askRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  link: { color: colors.primaryText, fontSize: 14, fontWeight: "700" },
});
