import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { Spot } from "@/components/Guide";
import { Card } from "@/components/ui";
import { getNoticeHome, type EventKind, type Notice, type NoticeHome, type NoticeTr, type ScheduleItem } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

type IconName = keyof typeof Ionicons.glyphMap;

/** 자기 언어 제목·본문 (번역이 아직 없으면 한국어 원문) */
export function trText(x: { title: string; body?: string; note?: string; tr: NoticeTr }, lang: string) {
  const tr = lang !== "ko" ? x.tr?.[lang] : undefined;
  return { title: tr?.title || x.title, body: tr ? tr.body : (x.body ?? x.note ?? ""), translated: !!tr?.title };
}

/** 일정 종류별 아이콘·색 (범례와 같게) */
export const KIND_STYLE: Record<EventKind, { icon: IconName; color: string }> = {
  class: { icon: "construct-outline", color: "#2563EB" },
  exam: { icon: "document-text-outline", color: "#7C3AED" },
  cert: { icon: "ribbon-outline", color: "#B45309" },
  holiday: { icon: "sunny-outline", color: "#D33A2F" },
  event: { icon: "flag-outline", color: "#178A45" },
  other: { icon: "ellipse-outline", color: "#5F6880" },
};
export const KIND_ORDER: EventKind[] = ["class", "exam", "cert", "holiday", "event", "other"];

export const kindLabel = (t: TFunction, k: EventKind) => t(`nb_kind_${k}`);

/** "12/8 (화)" */
export function dayLabel(t: TFunction, iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()} (${t(`nb_wd${d.getDay()}`)})`;
}

export function timeText(e: ScheduleItem) {
  if (!e.start_time) return "";
  return e.end_time ? `${e.start_time}~${e.end_time}` : e.start_time;
}

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** 일정 한 줄: 색 점·시간·제목·장소·반 */
export function EventRow({ e, lang, showDay, onPress }: { e: ScheduleItem; lang: string; showDay?: boolean; onPress?: () => void }) {
  const { t } = useTranslation();
  const k = KIND_STYLE[e.kind] ?? KIND_STYLE.other;
  const title = e.auto ? e.title : trText(e, lang).title;
  const sub = [showDay ? dayLabel(t, e.day) : "", timeText(e), e.place, e.courses.map((c) => c.name).join(", ")].filter(Boolean).join(" · ");
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.ev, pressed && { opacity: 0.6 }]}>
      <View style={[styles.evIcon, { backgroundColor: k.color + "1A" }]}>
        <Ionicons name={k.icon} size={18} color={k.color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.evTitle} numberOfLines={2}>
          {title}
          <Text style={[styles.evKind, { color: k.color }]}>{`  ${kindLabel(t, e.kind)}`}</Text>
        </Text>
        {sub ? <Text style={styles.evSub} numberOfLines={2}>{sub}</Text> : null}
        {e.note ? <Text style={styles.evNote} numberOfLines={3}>{trText(e, lang).body || e.note}</Text> : null}
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={16} color={colors.faint} /> : null}
    </Pressable>
  );
}

/** 공지 한 줄: 📌·중요·안 읽음 표시 */
export function NoticeRow({ n, lang, onPress }: { n: Notice; lang: string; onPress: () => void }) {
  const { t } = useTranslation();
  const tx = trText(n, lang);
  const d = new Date(n.publish_at);
  const scheduled = !n.published || d.getTime() > Date.now();
  const unread = !scheduled && n.unread;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.nRow, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.badges}>
          {n.pinned ? <Badge icon="pin" text={t("nb_pinned")} color={colors.primaryText} /> : null}
          {n.important ? <Badge icon="alert-circle" text={t("nb_important")} color={colors.danger} /> : null}
          {scheduled ? <Badge icon="time-outline" text={t("nb_scheduledAt", { when: `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` })} color={colors.warning} /> : null}
          {n.important && n.acked ? <Badge icon="checkmark-circle" text={t("nb_acked")} color={colors.success} /> : null}
        </View>
        <Text style={[styles.nTitle, unread && { fontWeight: "800" }]} numberOfLines={2}>
          {unread ? <Text style={{ color: colors.primary }}>● </Text> : null}
          {tx.title}
        </Text>
        <Text style={styles.nSub} numberOfLines={1}>
          {[`${d.getMonth() + 1}/${d.getDate()}`, n.author, n.photos ? `📷${n.photos}` : "", n.has_file ? "PDF" : ""].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </Pressable>
  );
}

export function Badge({ icon, text, color }: { icon: IconName; text: string; color: string }) {
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Ionicons name={icon} size={12} color={color} />
      <Text style={[styles.badgeText, { color }]}>{text}</Text>
    </View>
  );
}

/** 홈 카드 (모든 역할, 관리자가 켰을 때만): 고정·안 읽은 공지 최대 3개, 오늘·내일 일정 */
export function NoticeHomeCard() {
  const { t, i18n } = useTranslation();
  const [d, setD] = useState<NoticeHome | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getNoticeHome()
        .then((r) => alive && setD(r))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, []),
  );
  if (!d || !d.on) return null;
  const lang = i18n.language;
  const today = d.events.filter((e) => e.day === d.today);
  const tomorrow = d.events.filter((e) => e.day !== d.today);
  const holiday = today.find((e) => e.kind === "holiday");
  return (
    <Spot id="home.notice">
      <Card style={styles.card}>
        <Pressable onPress={() => router.push("/notices")} style={styles.head}>
          <Ionicons name="megaphone-outline" size={22} color={colors.primary} />
          <Text style={styles.title}>{t("nb_title")}</Text>
          {d.unread ? (
            <View style={styles.count}>
              <Text style={styles.countText}>{t("nb_unreadN", { n: d.unread })}</Text>
            </View>
          ) : null}
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
        {holiday ? <Text style={styles.holiday}>{t("nb_todayHoliday", { name: holiday.auto ? holiday.title : trText(holiday, lang).title })}</Text> : null}
        {d.notices.map((n) => (
          <NoticeRow key={n.id} n={n} lang={lang} onPress={() => router.push({ pathname: "/notice", params: { id: n.id } })} />
        ))}
        {today.filter((e) => e.kind !== "holiday").length ? <Text style={styles.when}>{t("nb_today")}</Text> : null}
        {today.filter((e) => e.kind !== "holiday").map((e, i) => (
          <EventRow key={`t${e.id}${i}`} e={e} lang={lang} />
        ))}
        {tomorrow.length ? <Text style={styles.when}>{t("nb_tomorrow")}</Text> : null}
        {tomorrow.map((e, i) => (
          <EventRow key={`m${e.id}${i}`} e={e} lang={lang} />
        ))}
        {!d.notices.length && !d.events.length ? <Text style={styles.empty}>{t("nb_homeEmpty")}</Text> : null}
      </Card>
    </Spot>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800", flex: 1 },
  count: { backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  countText: { color: colors.onPrimary, fontSize: font.min, fontWeight: "800" },
  holiday: { color: colors.danger, fontSize: font.sub, fontWeight: "700" },
  when: { color: colors.muted, fontSize: font.min, fontWeight: "800", marginTop: 4 },
  empty: { color: colors.muted, fontSize: font.sub },
  ev: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
  evIcon: { width: 32, height: 32, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  evTitle: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  evKind: { fontSize: font.min, fontWeight: "700" },
  evSub: { color: colors.muted, fontSize: font.sub, marginTop: 1 },
  evNote: { color: colors.muted, fontSize: font.min, marginTop: 2 },
  nRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  nTitle: { color: colors.text, fontSize: font.body, fontWeight: "600" },
  nSub: { color: colors.faint, fontSize: font.min },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  badge: { flexDirection: "row", alignItems: "center", gap: 3, borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { fontSize: font.min, fontWeight: "700" },
});
