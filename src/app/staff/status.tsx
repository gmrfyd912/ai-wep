import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ListRow, Screen } from "@/components/ui";
import { useGuide } from "@/lib/guide";

/** 행정 관리자 '현황·서류' 탭 (1212-menu1): 반마다 보고 엑셀·PDF로 받는 화면 모음 */
export default function StaffStatus() {
  const { t } = useTranslation();
  useGuide("staff.status");
  return (
    <Screen>
      <Spot id="sf.status">
        <ListRow icon="calendar-outline" title={t("at_bookTitle")} desc={t("at_bookDesc")} onPress={() => router.push("/attendance")} />
        <ListRow icon="shield-checkmark-outline" title={t("sf_courseTitle")} desc={t("sf_courseDesc")} onPress={() => router.push("/safety-course")} />
        <ListRow icon="ribbon-outline" title={t("ce_title")} desc={t("ce_manageDesc")} onPress={() => router.push("/cert-course")} />
        <ListRow icon="briefcase-outline" title={t("pf_courseTitle")} desc={t("pf_courseDesc")} onPress={() => router.push("/portfolio-course")} />
        <ListRow icon="podium-outline" title={t("sb_title")} desc={t("sb_desc")} onPress={() => router.push("/study-board")} />
      </Spot>
    </Screen>
  );
}
