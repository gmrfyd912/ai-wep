import { useTranslation } from "react-i18next";

import { MenuGroups, type MenuGroup } from "@/components/AdminMenu";
import { TINT } from "@/components/tiles";
import { Screen } from "@/components/ui";
import { useGuide } from "@/lib/guide";

/** 관리자 '교육 내용' 탭 (1212-menu1): 교재·문제·웰디 → 실습 분석(판정 기준·선급 규정) → '웰디의 조선소' */
export default function AdminContent() {
  const { t } = useTranslation();
  useGuide("admin.content");
  const groups: MenuGroup[] = [
    {
      title: t("mn_contentTheory"),
      tint: TINT.blue,
      spot: "ad.theory",
      items: [
        { icon: "book-outline", title: t("admin_textbooks"), desc: t("admin_textbooksDesc"), href: "/manage/textbooks" },
        { icon: "help-circle-outline", title: t("qb_title"), desc: t("admin_quizDesc"), href: "/manage/quiz" },
        { icon: "language-outline", title: t("gl_title"), desc: t("gl_desc"), href: "/manage/glossary" },
        { icon: "reader-outline", title: t("lsum_title"), desc: t("lsum_listDesc"), href: "/lesson-summaries" },
        { icon: "chatbubbles-outline", title: t("tutor_reportsTitle"), desc: t("admin_tutorDesc"), href: "/manage/tutor-reports" },
        { icon: "checkmark-done-outline", title: t("tc_title"), desc: t("admin_tutorChecksDesc"), href: "/manage/tutor-checks" },
      ],
    },
    {
      title: t("ad_gPractice"),
      tint: TINT.orange,
      spot: "ad.judge",
      items: [
        { icon: "options-outline", title: t("admin_criteria"), desc: t("admin_criteriaDesc"), href: "/manage/criteria" },
        { icon: "shield-checkmark-outline", title: t("admin_rules"), desc: t("admin_rulesDesc"), href: "/manage/rules" },
      ],
    },
    {
      title: t("gm_title"),
      tint: TINT.navy,
      spot: "ad.game",
      items: [
        { icon: "boat-outline", title: t("ad_playYard"), desc: t("gm_adminPlayDesc"), href: "/game" },
        { icon: "game-controller-outline", title: t("gm_setTitle"), desc: t("gm_setDesc"), href: "/manage/game" },
        { icon: "gift-outline", title: t("gg_title"), desc: t("gg_desc"), href: "/manage/game-grant" },
      ],
    },
  ];
  return (
    <Screen>
      <MenuGroups groups={groups} />
    </Screen>
  );
}
