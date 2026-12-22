import { useTranslation } from "react-i18next";

import { MenuGroups, type MenuGroup } from "@/components/AdminMenu";
import { TINT } from "@/components/tiles";
import { Screen } from "@/components/ui";
import { useGuide } from "@/lib/guide";

/** 관리자 '과정·회원' 탭 (1212-menu1): 과정·회원 관리 → 반 운영 현황(출석·안전·선급·포트폴리오·학습 보드·공지·작품) */
export default function AdminPeople() {
  const { t } = useTranslation();
  useGuide("admin.people");
  const groups: MenuGroup[] = [
    {
      title: t("tab_adPeople"),
      tint: TINT.navy,
      spot: "ad.people",
      items: [
        { icon: "grid-outline", title: t("admin_boards"), desc: t("admin_boardsDesc"), href: "/boards" },
        { icon: "library-outline", title: t("admin_courses"), desc: t("admin_coursesDesc"), href: "/manage/courses" },
        { icon: "people-outline", title: t("admin_members"), desc: t("admin_membersDesc"), href: "/manage/members" },
        { icon: "person-add-outline", title: t("admin_signupSettings"), desc: t("admin_signupSettingsDesc"), href: "/manage/signup-settings" },
        { icon: "shield-checkmark-outline", title: t("pva_title"), desc: t("pva_desc"), href: "/manage/privacy" },
      ],
    },
    {
      title: t("mn_classOps"),
      tint: TINT.blue,
      spot: "ad.classOps",
      items: [
        { icon: "calendar-outline", title: t("at_bookTitle"), desc: t("at_bookDesc"), href: "/attendance", flag: "attendance" },
        { icon: "shield-checkmark-outline", title: t("sf_courseTitle"), desc: t("sf_courseDesc"), href: "/safety-course", flag: "safety" },
        { icon: "ribbon-outline", title: t("ce_title"), desc: t("ce_manageDesc"), href: "/cert-course", flag: "cert" },
        { icon: "briefcase-outline", title: t("pf_courseTitle"), desc: t("pf_courseDesc"), href: "/portfolio-course", flag: "portfolio" },
        { icon: "podium-outline", title: t("sb_title"), desc: t("sb_desc"), href: "/study-board" },
        { icon: "megaphone-outline", title: t("nb_title"), desc: t("nb_desc"), href: "/notices", flag: "notice" },
        { icon: "images-outline", title: t("tab_community"), desc: t("admin_galleryDesc"), href: "/community" },
      ],
    },
  ];
  return (
    <Screen>
      <MenuGroups groups={groups} />
    </Screen>
  );
}
