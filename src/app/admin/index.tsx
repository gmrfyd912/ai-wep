import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { InboxCard } from "@/components/InboxCard";
import { Tile, TINT, type Tint } from "@/components/tiles";
import { Screen, SectionTitle, type IconName } from "@/components/ui";
import { getAdminOverview, type AdminOverview } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";

type Item = { icon: IconName; title: string; desc: string; href: Href };

/**
 * 관리자 첫 화면 (디자인 8단계): 맨 위 현황 숫자 4개 → 묶음별 2칸 바둑판 → 맨 아래 시스템 묶음.
 * 메뉴 설명은 접근성 안내로만 (화면에는 이름만, 칸을 작게).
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

  const groups: { title: string; tint: Tint; items: Item[] }[] = [
    {
      title: t("ad_gToday"),
      tint: TINT.orange,
      items: [
        { icon: "people-outline", title: t("admin_members"), desc: t("admin_membersDesc"), href: "/manage/members" },
        { icon: "flash-outline", title: t("lo_teacherTitle").replace("⚡", "").trim(), desc: t("lo_adminDesc"), href: "/live-ox" },
      ],
    },
    {
      title: t("ad_gBoards"),
      tint: TINT.blue,
      items: [
        { icon: "grid-outline", title: t("admin_boards"), desc: t("admin_boardsDesc"), href: "/boards" },
        { icon: "podium-outline", title: t("sb_title"), desc: t("sb_desc"), href: "/study-board" },
        { icon: "images-outline", title: t("tab_community"), desc: t("admin_galleryDesc"), href: "/community" },
      ],
    },
    {
      title: t("ad_gPeople"),
      tint: TINT.navy,
      items: [
        { icon: "library-outline", title: t("admin_courses"), desc: t("admin_coursesDesc"), href: "/manage/courses" },
        { icon: "people-outline", title: t("admin_members"), desc: t("admin_membersDesc"), href: "/manage/members" },
        { icon: "person-add-outline", title: t("admin_signupSettings"), desc: t("admin_signupSettingsDesc"), href: "/manage/signup-settings" },
        { icon: "phone-portrait-outline", title: t("av_title"), desc: t("av_desc"), href: "/manage/app-version" },
        { icon: "notifications-outline", title: t("push_title"), desc: t("push_desc"), href: "/manage/push" },
        { icon: "mic-outline", title: t("ls_title"), desc: t("lset_desc"), href: "/manage/lessons" },
        { icon: "language-outline", title: t("gl_title"), desc: t("gl_desc"), href: "/manage/glossary" },
      ],
    },
    {
      title: t("ad_gTheory"),
      tint: TINT.blue,
      items: [
        { icon: "book-outline", title: t("admin_textbooks"), desc: t("admin_textbooksDesc"), href: "/manage/textbooks" },
        { icon: "help-circle-outline", title: t("qb_title"), desc: t("admin_quizDesc"), href: "/manage/quiz" },
        { icon: "chatbubbles-outline", title: t("tutor_reportsTitle"), desc: t("admin_tutorDesc"), href: "/manage/tutor-reports" },
        { icon: "checkmark-done-outline", title: t("tc_title"), desc: t("admin_tutorChecksDesc"), href: "/manage/tutor-checks" },
      ],
    },
    {
      title: t("ad_gPractice"),
      tint: TINT.orange,
      items: [
        { icon: "options-outline", title: t("admin_criteria"), desc: t("admin_criteriaDesc"), href: "/manage/criteria" },
        { icon: "shield-checkmark-outline", title: t("admin_rules"), desc: t("admin_rulesDesc"), href: "/manage/rules" },
      ],
    },
    {
      title: t("gm_title"),
      tint: TINT.navy,
      items: [
        { icon: "boat-outline", title: t("ad_playYard"), desc: t("gm_adminPlayDesc"), href: "/game" },
        { icon: "game-controller-outline", title: t("gm_setTitle"), desc: t("gm_setDesc"), href: "/manage/game" },
        { icon: "gift-outline", title: t("gg_title"), desc: t("gg_desc"), href: "/manage/game-grant" },
      ],
    },
  ];

  const stats: { key: keyof AdminOverview; icon: IconName; label: string; href: Href; alert: boolean }[] = [
    { key: "pending", icon: "person-add-outline", label: t("ad_sPending"), href: "/manage/members", alert: true },
    { key: "analyses_today", icon: "camera-outline", label: t("ad_sAnalyses"), href: "/community", alert: false },
    { key: "tutor_today", icon: "chatbubble-ellipses-outline", label: t("ad_sTutor"), href: "/manage/tutor-checks", alert: false },
    { key: "reported", icon: "flag-outline", label: t("ad_sReported"), href: "/manage/quiz", alert: true },
  ];

  return (
    <Screen>
      {/* 현황 숫자 4개: 할 일이 있으면 주황 점, 누르면 그 화면 */}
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

      {groups.map((g, gi) => (
        <Spot key={g.title} id={`ad.g${gi}`} style={{ gap: space.sm }}>
          <SectionTitle>{g.title}</SectionTitle>
          <View style={styles.grid}>
            {g.items.map((it) => (
              <MenuTile key={it.title + String(it.href)} it={it} tint={g.tint} />
            ))}
          </View>
        </Spot>
      ))}

      {/* 시스템: 결과가 큰 메뉴는 맨 아래에 따로 */}
      <Spot id="ad.system" style={styles.system}>
        <Text style={styles.systemTitle}>{t("ad_gSystem")}</Text>
        <MenuTile
          it={{ icon: "cloud-download-outline", title: t("admin_training"), desc: t("admin_trainingDesc"), href: "/manage/training" }}
          tint={TINT.red}
          wide
        />
      </Spot>
    </Screen>
  );
}

function MenuTile({ it, tint, wide }: { it: Item; tint: Tint; wide?: boolean }) {
  return (
    <Pressable
      onPress={() => router.push(it.href)}
      style={({ pressed }) => [styles.menu, wide && { width: "100%" }, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={it.title}
      accessibilityHint={it.desc}
    >
      <Tile icon={it.icon} tint={tint} size={36} />
      <Text style={styles.menuText} numberOfLines={2}>
        {it.title}
      </Text>
    </Pressable>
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
  menu: { ...card, width: "48.5%", minHeight: 64, flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md },
  menuText: { flex: 1, color: colors.text, fontSize: font.sub, fontWeight: "700" },
  system: { gap: space.sm, marginTop: space.lg, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border },
  systemTitle: { color: colors.muted, fontSize: font.sub, fontWeight: "800" },
});
