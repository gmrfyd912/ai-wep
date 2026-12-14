import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import type { TFunction } from "i18next";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { MaybeSpot } from "@/components/Guide";

import { lessonDate } from "@/app/lesson";
import { Card, type IconName } from "@/components/ui";
import { getInbox, seenInbox, type InboxItem, type InboxKind } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

export const INBOX_ICON: Record<InboxKind, IconName> = {
  lesson_summary: "reader-outline",
  lesson_note: "chatbubble-ellipses-outline",
  quiz_scored: "checkmark-done-outline",
  quiz_pending: "create-outline",
  quiz_report: "flag-outline",
  signup: "person-add-outline",
  tutor_report: "flag-outline",
  practice_photo: "camera-outline",
  ox_result: "flash-outline",
  late_mark: "help-circle-outline",
  backup_failed: "cloud-offline-outline",
  purge_soon: "time-outline",
  photo_done: "cloud-done-outline",
  absent_streak: "calendar-clear-outline",
  safety_open_miss: "sunny-outline",
  safety_close_miss: "moon-outline",
  safety_ppe_missing: "shirt-outline",
  safety_report: "warning-outline",
  cert_help: "ribbon-outline",
  cert_result: "ribbon-outline",
  notice: "megaphone-outline",
  feedback_new: "chatbox-ellipses-outline",
  feedback_update: "chatbox-ellipses-outline",
  ai_optout: "eye-off-outline",
};
const PREVIEW = 3; // 홈 카드에 미리 보여 줄 줄 수

/** 확인할 일 한 줄의 글 */
export function inboxText(t: TFunction, it: InboxItem, lang = "ko"): string {
  if (it.kind === "notice") return t(it.data.important ? "ib_notice_important" : "ib_notice", { name: it.data.tr?.[lang] || it.name });
  if (it.kind === "feedback_new") return t("ib_feedback_new", { name: it.data.no ? `#${it.data.no} ${it.name}` : it.name });
  if (it.kind === "feedback_update") return t(it.data.status === "fixed" || it.data.status === "done" ? "ib_feedback_fixed" : "ib_feedback_update", { name: it.data.tr?.[lang] || it.name });
  if (it.kind === "purge_soon") return t("ib_purge_soon", { name: it.name, date: it.data.delete_on ?? "" });
  if (it.kind === "safety_open_miss") return t("ib_safety_open_miss", { name: it.name, time: it.data.by ?? "07:50" });
  if (it.kind === "safety_close_miss") return t("ib_safety_close_miss", { name: it.name, time: it.data.by ?? "16:50" });
  if (it.kind === "safety_ppe_missing") return t("ib_safety_ppe_missing", { name: it.name, n: it.data.items?.length ?? 1 });
  if (it.kind === "safety_report") return t("ib_safety_report", { name: it.name });
  if (it.kind === "absent_streak") return t("ib_absent_streak", { name: it.name, n: it.data.n ?? 2 });
  if (it.kind === "cert_help") return t("ib_cert_help", { name: it.name, test: it.data.test_no ?? "", d: it.data.days ?? 0 });
  if (it.kind === "cert_result") return t(it.data.result === "pass" ? "ib_cert_pass" : it.data.result === "absent" ? "ib_cert_absent" : "ib_cert_fail", { name: it.name });
  if (it.kind === "late_mark") return t("ib_late_mark", { name: [it.name, it.data.at ? lessonDate(it.data.at, lang) : ""].filter(Boolean).join(" · ") });
  if (it.kind === "lesson_summary") return it.data.quiz ? t("ib_lesson_summaryQuiz", { name: it.name, n: it.data.quiz }) : t("ib_lesson_summary", { name: it.name });
  if (it.kind === "ox_result") {
    const n = it.data.n ?? 1;
    return it.data.answered ? t("ib_ox_result", { n, ok: it.data.correct ?? 0 }) : t("ib_ox_missed", { n });
  }
  return t(`ib_${it.kind}`, { name: it.name });
}

/** 그 일을 볼 화면으로 간다. 갈 화면이 따로 없으면(돌발 OX 결과, 교사의 가입 신청) false */
export function goInbox(it: InboxItem, role?: string): boolean {
  if (it.kind === "lesson_summary") router.push({ pathname: "/lesson-summary", params: { id: it.ref_id } });
  else if (it.kind === "lesson_note") router.push({ pathname: "/lesson-note", params: { id: it.ref_id } });
  else if (it.kind === "quiz_scored") router.push({ pathname: "/lesson-quiz", params: { id: it.ref_id } });
  else if (it.kind === "quiz_pending" || it.kind === "quiz_report") router.push({ pathname: "/lesson-summary-edit", params: { sid: it.ref_id } });
  else if (it.kind === "tutor_report") router.push("/manage/tutor-reports");
  else if (it.kind === "late_mark") router.push({ pathname: "/lesson-report", params: { lesson: it.ref_id } });
  else if (it.kind === "practice_photo" || it.kind === "photo_done") router.push({ pathname: "/result/[id]", params: { id: it.ref_id } });
  else if (it.kind === "signup" && role === "admin") router.push("/manage/members");
  else if (it.kind === "notice") router.push({ pathname: "/notice", params: { id: it.ref_id } });
  else if (it.kind === "feedback_new" || it.kind === "feedback_update") router.push({ pathname: "/feedback-view", params: { id: it.ref_id } });
  else if (it.kind.startsWith("safety_")) router.push({ pathname: "/safety-course", params: { course: String(it.data.course_id ?? (it.kind.endsWith("_miss") ? it.ref_id : "")) } });
  else if (it.kind === "absent_streak") router.push({ pathname: "/student-view/[id]", params: { id: it.ref_id } });
  else if (it.kind === "cert_help" && it.data.exam_id) router.push({ pathname: "/cert-exam", params: { id: String(it.data.exam_id) } });
  else if (it.kind === "cert_result") router.push("/cert");
  else if (it.kind === "backup_failed") router.push("/admin/ops");
  else if (it.kind === "ai_optout") router.push("/manage/privacy-ai-off");
  else if (it.kind === "purge_soon") router.push({ pathname: "/manage/member/[id]", params: { id: it.ref_id } });
  else return false;
  return true;
}

/** 홈 맨 위 "확인할 일": 하나면 누르면 바로 그 화면으로, 둘 이상이면 누르면 목록 화면(골라서·모두 확인)이 열린다 */
export function InboxCard({ spot }: { spot?: string } = {}) {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [count, setCount] = useState(0);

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

  const one = items.length === 1;
  const press = () => {
    const it = items[0];
    // 하나뿐이고 갈 화면이 있으면 바로 간다. 아니면 목록 화면에서 본다
    if (one && it.kind !== "ox_result" && !(it.kind === "signup" && user?.role !== "admin")) {
      setItems([]);
      setCount(0);
      seenInbox(it.id).catch(() => null);
      goInbox(it, user?.role);
    } else router.push("/inbox");
  };

  return (
    <MaybeSpot id={spot}>
    <Pressable onPress={press} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.7 }}>
      <Card style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.title}>{t("ib_title")}</Text>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{count}</Text>
          </View>
          <View style={{ flex: 1 }} />
          <Ionicons name="chevron-forward" size={20} color={colors.muted} />
        </View>
        <Text style={styles.meta}>{one ? t("ib_desc") : t("ib_descMany")}</Text>
        {items.slice(0, PREVIEW).map((it) => (
          <View key={it.id} style={styles.row}>
            <View style={styles.tile}>
              <Ionicons name={INBOX_ICON[it.kind] ?? "notifications-outline"} size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>{inboxText(t, it, i18n.language)}</Text>
              {it.created_at ? <Text style={styles.time}>{lessonDate(it.created_at, i18n.language)}</Text> : null}
            </View>
          </View>
        ))}
        {one ? null : <Text style={styles.link}>{t("ib_openAll", { n: count })}</Text>}
      </Card>
    </Pressable>
    </MaybeSpot>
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
  link: { color: colors.primaryText, fontSize: 15, fontWeight: "700", textAlign: "center", paddingTop: space.xs },
});
