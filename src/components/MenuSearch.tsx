import Ionicons from "@expo/vector-icons/Ionicons";
import { router, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Body, ListRow, type IconName } from "@/components/ui";
import type { MenuFlagKey, Role } from "@/lib/api";
import { useMenuFlags } from "@/lib/menuFlags";
import type { TranslationKey } from "@/i18n/locales/ko";
import { colors, font, radius, space } from "@/theme";

/**
 * 메뉴 찾기 (메뉴 정리 2단계 1222-menu4): 이름이나 설명에 든 말로 메뉴를 바로 찾아 들어간다.
 * 역할마다 들어갈 수 있는 메뉴만, 관리자가 꺼 둔 기능은 관리자에게만 '꺼짐'을 붙여 보여 준다.
 */
type Entry = { icon: IconName; title: TranslationKey; desc: TranslationKey; href: Href; roles: Role[]; flag?: MenuFlagKey };
const S: Role = "student";
const T: Role = "teacher";
const F: Role = "staff";
const A: Role = "admin";
const ENTRIES: Entry[] = [
  { icon: "school-outline", title: "hub_title", desc: "hub_desc", href: "/class-hub", roles: [S, T, A] },
  { icon: "mic-outline", title: "ls_title", desc: "mn_lessonDesc", href: "/lesson", roles: [T, A], flag: "lesson" },
  { icon: "people-circle-outline", title: "mt_title", desc: "mt_cardDesc", href: "/meeting", roles: [T, F, A], flag: "meeting" },
  { icon: "flash-outline", title: "lo_teacherTitle", desc: "lo_adminDesc", href: "/live-ox", roles: [T, A] },
  { icon: "podium-outline", title: "sb_title", desc: "sb_desc", href: "/study-board", roles: [T, F, A] },
  { icon: "chatbubble-ellipses-outline", title: "tutor_talk", desc: "pq_desc", href: "/tutor", roles: [S, T, A] },
  { icon: "trophy-outline", title: "pq_title", desc: "pq_desc", href: "/popular-questions", roles: [S, T, A] },
  { icon: "megaphone-outline", title: "nb_title", desc: "nb_desc", href: "/notices", roles: [T, F, A], flag: "notice" },
  { icon: "calendar-outline", title: "at_bookTitle", desc: "at_bookDesc", href: "/attendance", roles: [T, F, A], flag: "attendance" },
  { icon: "shield-checkmark-outline", title: "sf_courseTitle", desc: "sf_courseDesc", href: "/safety-course", roles: [T, F, A], flag: "safety" },
  { icon: "ribbon-outline", title: "ce_title", desc: "ce_manageDesc", href: "/cert-course", roles: [F, A], flag: "cert" },
  { icon: "briefcase-outline", title: "pf_courseTitle", desc: "pf_courseDesc", href: "/portfolio-course", roles: [T, F, A], flag: "portfolio" },
  { icon: "images-outline", title: "tab_community", desc: "mn_communityDesc", href: "/community", roles: [T, F, A] },
  { icon: "document-text-outline", title: "mn_myRecords", desc: "mn_myRecordsDesc", href: "/my-records", roles: [T] },
  { icon: "share-social-outline", title: "sl_title", desc: "sl_rowDesc", href: "/share-links", roles: [T, F, A] },
  { icon: "grid-outline", title: "admin_boards", desc: "admin_boardsDesc", href: "/boards", roles: [A] },
  { icon: "library-outline", title: "admin_courses", desc: "admin_coursesDesc", href: "/manage/courses", roles: [F, A] },
  { icon: "people-outline", title: "admin_members", desc: "admin_membersDesc", href: "/manage/members", roles: [F, A] },
  { icon: "person-add-outline", title: "admin_signupSettings", desc: "admin_signupSettingsDesc", href: "/manage/signup-settings", roles: [A] },
  { icon: "shield-checkmark-outline", title: "pva_title", desc: "pva_desc", href: "/manage/privacy", roles: [A] },
  { icon: "book-outline", title: "admin_textbooks", desc: "admin_textbooksDesc", href: "/manage/textbooks", roles: [A] },
  { icon: "help-circle-outline", title: "qb_title", desc: "admin_quizDesc", href: "/manage/quiz", roles: [A] },
  { icon: "language-outline", title: "gl_title", desc: "gl_desc", href: "/manage/glossary", roles: [A] },
  { icon: "chatbubbles-outline", title: "tutor_reportsTitle", desc: "admin_tutorDesc", href: "/manage/tutor-reports", roles: [A] },
  { icon: "checkmark-done-outline", title: "tc_title", desc: "admin_tutorChecksDesc", href: "/manage/tutor-checks", roles: [A] },
  { icon: "options-outline", title: "admin_criteria", desc: "admin_criteriaDesc", href: "/manage/criteria", roles: [A] },
  { icon: "shield-checkmark-outline", title: "admin_rules", desc: "admin_rulesDesc", href: "/manage/rules", roles: [A] },
  { icon: "game-controller-outline", title: "gm_setTitle", desc: "gm_setDesc", href: "/manage/game", roles: [A] },
  { icon: "gift-outline", title: "gg_title", desc: "gg_desc", href: "/manage/game-grant", roles: [A] },
  { icon: "mic-outline", title: "gd_t_lessonSet", desc: "lset_desc", href: "/manage/lessons", roles: [A] },
  { icon: "people-circle-outline", title: "mn_meetingSet", desc: "mt_setDesc", href: "/manage/meetings", roles: [A] },
  { icon: "hand-right-outline", title: "at_setTitle", desc: "at_setDesc", href: "/manage/attendance", roles: [A] },
  { icon: "shield-outline", title: "sf_setTitle", desc: "sf_setDesc", href: "/manage/safety", roles: [A] },
  { icon: "megaphone-outline", title: "nb_setTitle", desc: "nb_setDesc", href: "/manage/notice", roles: [A] },
  { icon: "ribbon-outline", title: "ce_setTitle", desc: "ce_setDesc", href: "/manage/cert", roles: [A] },
  { icon: "briefcase-outline", title: "pf_setTitle", desc: "pf_setDesc", href: "/manage/portfolio", roles: [A] },
  { icon: "notifications-outline", title: "push_title", desc: "push_desc", href: "/manage/push", roles: [A] },
  { icon: "cash-outline", title: "cost_title", desc: "cost_desc", href: "/manage/costs", roles: [A] },
  { icon: "timer-outline", title: "atm_title", desc: "atm_desc", href: "/manage/analyze-time", roles: [A] },
  { icon: "phone-portrait-outline", title: "av_title", desc: "av_desc", href: "/manage/app-version", roles: [A] },
  { icon: "cloud-download-outline", title: "admin_training", desc: "admin_trainingDesc", href: "/manage/training", roles: [A] },
];

export function MenuSearch({ role }: { role: Role }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const isOn = useMenuFlags();
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return ENTRIES.filter((e) => e.roles.includes(role) && (role === "admin" || isOn(e.flag)))
      .map((e) => ({ e, title: t(e.title).replace("⚡", "").trim(), desc: t(e.desc) }))
      .filter((x) => x.title.toLowerCase().includes(s) || x.desc.toLowerCase().includes(s))
      .slice(0, 8);
  }, [q, role, isOn, t]);
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.box}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t("ms_placeholder")}
          placeholderTextColor={colors.faint}
          style={styles.input}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel={t("ms_placeholder")}
        />
        {q ? <Ionicons name="close-circle" size={18} color={colors.faint} onPress={() => setQ("")} accessibilityLabel={t("common_cancel")} /> : null}
      </View>
      {q.trim() && hits.length === 0 ? <Body muted>{t("ms_none")}</Body> : null}
      {hits.map(({ e, title, desc }) => (
        <ListRow
          key={String(e.href)}
          icon={e.icon}
          title={isOn(e.flag) ? title : `${title} · ${t("mf_off")}`}
          desc={desc}
          onPress={() => {
            setQ("");
            router.push(e.href);
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    backgroundColor: colors.card,
  },
  input: { flex: 1, color: colors.text, fontSize: font.body, paddingVertical: space.sm },
});
