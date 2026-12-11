import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { InboxCard } from "@/components/InboxCard";
import { Tile, TINT, type Tint } from "@/components/tiles";
import { Screen, SectionTitle, type IconName } from "@/components/ui";
import { getAdminOverview, type AdminOverview, type BackupStatus } from "@/lib/api";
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
        { icon: "people-circle-outline", title: t("mt_title"), desc: t("mt_cardDesc"), href: "/meeting" },
      ],
    },
    {
      title: t("ad_gBoards"),
      tint: TINT.blue,
      items: [
        { icon: "grid-outline", title: t("admin_boards"), desc: t("admin_boardsDesc"), href: "/boards" },
        { icon: "megaphone-outline", title: t("nb_title"), desc: t("nb_desc"), href: "/notices" },
        { icon: "calendar-outline", title: t("at_bookTitle"), desc: t("at_bookDesc"), href: "/attendance" },
        { icon: "shield-checkmark-outline", title: t("sf_courseTitle"), desc: t("sf_courseDesc"), href: "/safety-course" },
        { icon: "ribbon-outline", title: t("ce_title"), desc: t("ce_manageDesc"), href: "/cert-course" },
        { icon: "briefcase-outline", title: t("pf_courseTitle"), desc: t("pf_courseDesc"), href: "/portfolio-course" },
        { icon: "podium-outline", title: t("sb_title"), desc: t("sb_desc"), href: "/study-board" },
        { icon: "images-outline", title: t("tab_community"), desc: t("admin_galleryDesc"), href: "/community" },
      ],
    },
    {
      title: t("ad_gPeople"),
      tint: TINT.navy,
      items: [
        { icon: "cash-outline", title: t("cost_title"), desc: t("cost_desc"), href: "/manage/costs" },
        { icon: "timer-outline", title: t("atm_title"), desc: t("atm_desc"), href: "/manage/analyze-time" },
        { icon: "library-outline", title: t("admin_courses"), desc: t("admin_coursesDesc"), href: "/manage/courses" },
        { icon: "hand-right-outline", title: t("at_setTitle"), desc: t("at_setDesc"), href: "/manage/attendance" },
        { icon: "shield-outline", title: t("sf_setTitle"), desc: t("sf_setDesc"), href: "/manage/safety" },
        { icon: "megaphone-outline", title: t("nb_setTitle"), desc: t("nb_setDesc"), href: "/manage/notice" },
        { icon: "ribbon-outline", title: t("ce_setTitle"), desc: t("ce_setDesc"), href: "/manage/cert" },
        { icon: "briefcase-outline", title: t("pf_setTitle"), desc: t("pf_setDesc"), href: "/manage/portfolio" },
        { icon: "person-add-outline", title: t("admin_signupSettings"), desc: t("admin_signupSettingsDesc"), href: "/manage/signup-settings" },
        { icon: "shield-checkmark-outline", title: t("pva_title"), desc: t("pva_desc"), href: "/manage/privacy" },
        { icon: "phone-portrait-outline", title: t("av_title"), desc: t("av_desc"), href: "/manage/app-version" },
        { icon: "share-social-outline", title: t("sl_title"), desc: t("sl_rowDesc"), href: "/share-links" },
        { icon: "notifications-outline", title: t("push_title"), desc: t("push_desc"), href: "/manage/push" },
        { icon: "mic-outline", title: t("ls_title"), desc: t("lset_desc"), href: "/manage/lessons" },
        { icon: "people-circle-outline", title: t("mt_title"), desc: t("mt_setDesc"), href: "/manage/meetings" },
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

  const stats: { key: "pending" | "analyses_today" | "tutor_today" | "reported"; icon: IconName; label: string; href: Href; alert: boolean }[] = [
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
        {ov?.backup ? <BackupLine b={ov.backup} /> : null}
        <MenuTile
          it={{ icon: "cloud-download-outline", title: t("admin_training"), desc: t("admin_trainingDesc"), href: "/manage/training" }}
          tint={TINT.red}
          wide
        />
      </Spot>
    </Screen>
  );
}

/** 자료 정기 백업(매일 03:00 구글 드라이브) 상태 한 칸: 정상이면 초록 구름, 실패·멈춤이면 빨간 글 */
function BackupLine({ b }: { b: BackupStatus }) {
  const { t, i18n } = useTranslation();
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const gb = (n: number | null) => (n == null ? "—" : `${(n / 1024 ** 3).toFixed(1)}GB`);
  const bad = b.state !== "ok";
  const head =
    b.state === "ok"
      ? t("bk_ok", { when: when(b.last_ok_at) })
      : b.state === "failed"
        ? t("bk_failed", { when: when(b.failed_at) })
        : b.state === "stale"
          ? t("bk_stale", { when: when(b.last_ok_at) })
          : t("bk_none");
  return (
    <View style={[styles.menu, styles.backup, bad && { borderColor: colors.danger }]} accessibilityLabel={`${t("bk_title")} ${head}`}>
      <Ionicons name={bad ? "cloud-offline-outline" : "cloud-done-outline"} size={26} color={bad ? colors.danger : colors.success} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.menuText}>{t("bk_title")}</Text>
        <Text style={[styles.statLabel, bad && { color: colors.danger, fontWeight: "700" }]}>{head}</Text>
        {b.last_ok_at ? (
          <Text style={styles.statLabel}>{t("bk_detail", { rows: (b.rows ?? 0).toLocaleString(), photos: b.new_photos ?? 0, free: gb(b.drive_free) })}</Text>
        ) : null}
        {b.note ? <Text style={[styles.statLabel, { color: colors.danger }]}>{b.note}</Text> : null}
        {b.verify_at ? (
          <Text style={[styles.statLabel, !b.verify_ok && { color: colors.danger }]}>
            {t(b.verify_ok ? "bk_verifyOk" : "bk_verifyBad", { when: when(b.verify_at) })}
          </Text>
        ) : null}
        {b.originals ? (
          <Text style={[styles.statLabel, !b.originals.ok && { color: colors.danger }]}>
            {t("bk_originals", { when: when(b.originals.at) })}
            {"\n"}
            {b.originals.message}
          </Text>
        ) : null}
        <Text style={styles.statLabel}>{t("bk_help")}</Text>
      </View>
    </View>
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
  backup: { width: "100%", alignItems: "flex-start" },
  systemTitle: { color: colors.muted, fontSize: font.sub, fontWeight: "800" },
});
