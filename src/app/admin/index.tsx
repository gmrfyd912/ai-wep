import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { InboxCard } from "@/components/InboxCard";
import { MenuGroups, type MenuGroup } from "@/components/AdminMenu";
import { TINT } from "@/components/tiles";
import { ListRow, Screen, type IconName } from "@/components/ui";
import { getAdminOverview, type AdminOverview } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { MenuSearch } from "@/components/MenuSearch";
import { useGuide } from "@/lib/guide";

/**
 * 관리자 '홈' 탭 (메뉴 재정리 1212-menu1): 확인할 일 → 현황 숫자 4개 → 바로 쓰기 → 백업 문제가 있을 때만 빨간 줄.
 * 다른 메뉴는 아래 탭(과정·회원 / 교육 내용 / 기능 설정 / 운영)에 있다.
 */
export default function AdminHome() {
  const { t } = useTranslation();
  const [ov, setOv] = useState<AdminOverview | null>(null);
  useGuide("admin.home");

  useFocusEffect(
    useCallback(() => {
      getAdminOverview()
        .then(setOv)
        .catch(() => setOv(null));
    }, []),
  );

  // 바로 쓰기: 수업·회의 중에 바로 여는 것만 (나머지 메뉴는 아래 탭 4개로 옮김, 1212-menu1)
  const groups: MenuGroup[] = [
    {
      title: t("mn_quick"),
      tint: TINT.orange,
      spot: "ad.quick",
      items: [
        { icon: "school-outline", title: t("hub_title"), desc: t("hub_desc"), href: "/class-hub" },
        { icon: "flash-outline", title: t("lo_teacherTitle").replace("⚡", "").trim(), desc: t("lo_adminDesc"), href: "/live-ox" },
        { icon: "people-circle-outline", title: t("mt_title"), desc: t("mt_cardDesc"), href: "/meeting", flag: "meeting" },
      ],
    },
  ];
  const backupBad = !!ov?.backup && ov.backup.state !== "ok";

  const stats: { key: "pending" | "analyses_today" | "tutor_today" | "reported"; icon: IconName; label: string; href: Href; alert: boolean }[] = [
    { key: "pending", icon: "person-add-outline", label: t("ad_sPending"), href: "/manage/members", alert: true },
    { key: "analyses_today", icon: "camera-outline", label: t("ad_sAnalyses"), href: "/community", alert: false },
    { key: "tutor_today", icon: "chatbubble-ellipses-outline", label: t("ad_sTutor"), href: "/manage/tutor-checks", alert: false },
    { key: "reported", icon: "flag-outline", label: t("ad_sReported"), href: "/manage/quiz", alert: true },
  ];

  return (
    <Screen>
      {/* 현황 숫자 4개: 할 일이 있으면 주황 점, 누르면 그 화면 */}
      {/* 메뉴 찾기 (1222-menu4) */}
      <MenuSearch role="admin" />
      <Spot id="home.inbox">
        <InboxCard />
      </Spot>
      <Spot id="ad.stats" style={styles.grid}>
        {stats.map((s) => {
          const n = ov ? ov[s.key] : null;
          const hot = s.alert && !!n;
          return (
            <Pressable
              key={s.key}
              onPress={() => router.push(s.href)}
              style={({ pressed }) => [styles.stat, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityLabel={`${s.label} ${n ?? ""}`}
            >
              <View style={styles.statTop}>
                <Ionicons name={s.icon} size={18} color={colors.muted} />
                {hot ? <View style={styles.dot} /> : null}
              </View>
              <Text style={[styles.statNum, hot && { color: colors.primary }]}>{n ?? "—"}</Text>
              <Text style={styles.statLabel} numberOfLines={2}>
                {s.label}
              </Text>
            </Pressable>
          );
        })}
      </Spot>

      <MenuGroups groups={groups} />

      {/* 백업에 문제가 있을 때만 빨간 줄 (자세한 상태는 '운영' 탭) */}
      {backupBad ? (
        <Spot id="ad.backup">
          <ListRow icon="cloud-offline-outline" title={t("bk_title")} desc={t("mn_backupBad")} danger onPress={() => router.push("/admin/ops")} />
        </Spot>
      ) : null}
    </Screen>
  );
}

const card = {
  backgroundColor: colors.card,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: "#EDF0F5",
  shadowColor: "#1E2A4A",
  shadowOpacity: 0.08,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 4 },
  elevation: 3,
} as const;

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  stat: { ...card, width: "48.5%", padding: space.md, gap: 2 },
  statTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  statNum: { color: colors.text, fontSize: 26, fontWeight: "900" },
  statLabel: { color: colors.muted, fontSize: font.min },
});
