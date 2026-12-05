import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { setUnread } from "@/components/NotificationBell";
import { Avatar } from "@/components/Avatar";
import { Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { listNotifications, markNotificationsRead, type NotificationItem } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, space } from "@/theme";

/** 알림: 내 글에 댓글, 내 댓글에 답글. 열면 모두 읽음으로 바뀌고, 누르면 그 결과(댓글)로 간다 */
export default function Notifications() {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setError(false);
    listNotifications()
      .then((r) => {
        setItems(r);
        if (r.some((n) => !n.read)) {
          markNotificationsRead()
            .then(() => setUnread(0))
            .catch(() => null);
        } else setUnread(0);
      })
      .catch(() => setError(true));
  }, []);
  useFocusEffect(load);
  useRoleGuide("notifications", !!items?.length);

  if (error)
    return (
      <Screen>
        <ErrorRetry onRetry={load} />
      </Screen>
    );
  if (!items)
    return (
      <Screen>
        <LoadingView />
      </Screen>
    );

  // 오늘 / 지난 알림으로 나눔 (오늘 것은 "○분 전"처럼 짧게)
  const now = Date.now();
  const today = new Date().toDateString();
  const when = (iso: string) => {
    const d = new Date(iso);
    const min = Math.max(0, Math.floor((now - d.getTime()) / 60000));
    if (d.toDateString() !== today)
      return d.toLocaleDateString(i18n.language, {
        month: "short",
        day: "numeric",
      });
    if (min < 1) return t("noti_now");
    if (min < 60) return t("noti_minAgo", { n: min });
    return t("noti_hourAgo", { n: Math.floor(min / 60) });
  };
  const groups = [
    {
      key: "today",
      label: t("noti_today"),
      list: items.filter((n) => new Date(n.created_at).toDateString() === today),
    },
    {
      key: "older",
      label: t("noti_older"),
      list: items.filter((n) => new Date(n.created_at).toDateString() !== today),
    },
  ].filter((g) => g.list.length);

  return (
    <Screen>
      {items.length === 0 ? <EmptyView icon="notifications-off-outline" text={t("noti_empty")} /> : null}
      {groups.map((g) => (
        <View key={g.key} style={{ gap: space.sm }}>
          <Text style={styles.section}>{g.label}</Text>
          {g.list.map((n) => (
            <Card
              key={n.id}
              style={n.read ? styles.row : { ...styles.row, ...styles.unread }}
              onPress={
                n.submission_id
                  ? () =>
                      router.push({
                        pathname: "/result/[id]",
                        params: { id: n.submission_id!, focus: "comments" },
                      })
                  : undefined
              }
            >
              <View>
                <Avatar url={n.avatar_url} cacheKey={n.avatar_key} name={n.actor_name} size={36} />
                <View style={styles.kind}>
                  <Ionicons name={n.kind === "reply" ? "return-down-forward" : "chatbubble"} size={11} color="#fff" />
                </View>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.title}>
                  {t(n.kind === "reply" ? "noti_reply" : "noti_comment", {
                    name: n.actor_name ?? "?",
                  })}
                </Text>
                {n.body ? (
                  <Text style={styles.body} numberOfLines={2}>
                    “{n.body}”
                  </Text>
                ) : null}
                <Text style={styles.meta}>
                  {[n.process, n.position].filter(Boolean).join(" · ")}
                  {n.process || n.position ? " · " : ""}
                  {when(n.created_at)}
                </Text>
              </View>
              {!n.read ? (
                <View style={styles.dot} />
              ) : n.submission_id ? (
                <Ionicons name="chevron-forward" size={18} color={colors.faint} style={{ alignSelf: "center" }} />
              ) : null}
            </Card>
          ))}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  unread: {
    borderColor: colors.primary,
    borderWidth: 1,
    backgroundColor: colors.primaryDim,
  },
  section: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  title: { color: colors.text, fontSize: font.body - 1, fontWeight: "700" },
  body: { color: colors.muted, fontSize: font.sub },
  meta: { color: colors.faint, fontSize: font.min },
  kind: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.danger,
    marginTop: 6,
  },
});
