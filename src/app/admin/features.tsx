import { useTranslation } from "react-i18next";

import { MenuGroups, type MenuGroup } from "@/components/AdminMenu";
import { TINT } from "@/components/tiles";
import { Body, Screen } from "@/components/ui";
import { useGuide } from "@/lib/guide";

/** 관리자 '기능 설정' 탭 (1212-menu1, 순서 1222-menu3: 수업·회의 듣기 먼저): 기능마다 켜기/끄기와 세부 값을 정하는 화면 모음 */
export default function AdminFeatures() {
  const { t } = useTranslation();
  useGuide("admin.features");
  const groups: MenuGroup[] = [
    {
      title: t("tab_adFeatures"),
      tint: TINT.orange,
      spot: "ad.features",
      items: [
        { icon: "mic-outline", title: t("gd_t_lessonSet"), desc: t("lset_desc"), href: "/manage/lessons", flag: "lesson" },
        { icon: "people-circle-outline", title: t("mn_meetingSet"), desc: t("mt_setDesc"), href: "/manage/meetings", flag: "meeting" },
        { icon: "hand-right-outline", title: t("at_setTitle"), desc: t("at_setDesc"), href: "/manage/attendance", flag: "attendance" },
        { icon: "shield-outline", title: t("sf_setTitle"), desc: t("sf_setDesc"), href: "/manage/safety", flag: "safety" },
        { icon: "megaphone-outline", title: t("nb_setTitle"), desc: t("nb_setDesc"), href: "/manage/notice", flag: "notice" },
        { icon: "ribbon-outline", title: t("ce_setTitle"), desc: t("ce_setDesc"), href: "/manage/cert", flag: "cert" },
        { icon: "briefcase-outline", title: t("pf_setTitle"), desc: t("pf_setDesc"), href: "/manage/portfolio", flag: "portfolio" },
        { icon: "notifications-outline", title: t("push_title"), desc: t("push_desc"), href: "/manage/push" },
      ],
    },
  ];
  return (
    <Screen>
      <Body>{t("mn_featuresIntro")}</Body>
      <MenuGroups groups={groups} />
    </Screen>
  );
}
