import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ListRow, Screen } from "@/components/ui";
import { useGuide } from "@/lib/guide";
import { useMenuFlags } from "@/lib/menuFlags";

/** 행정 관리자 '현황·서류' 탭 (1212-menu1): 반마다 보고 엑셀·PDF로 받는 화면 모음 */
export default function StaffStatus() {
  const { t } = useTranslation();
  const isOn = useMenuFlags(); // 관리자가 꺼 둔 기능은 숨김 (1222-menu4)
  useGuide("staff.status");
  return (
    <Screen>
      <Spot id="sf.status">
        {isOn("attendance") ? <ListRow icon="calendar-outline" title={t("at_bookTitle")} desc={t("at_bookDesc")} onPress={() => router.push("/attendance")} /> : null}
        {isOn("safety") ? <ListRow icon="shield-checkmark-outline" title={t("sf_courseTitle")} desc={t("sf_courseDesc")} onPress={() => router.push("/safety-course")} /> : null}
        {isOn("cert") ? <ListRow icon="ribbon-outline" title={t("ce_title")} desc={t("ce_manageDesc")} onPress={() => router.push("/cert-course")} /> : null}
        {isOn("portfolio") ? <ListRow icon="briefcase-outline" title={t("pf_courseTitle")} desc={t("pf_courseDesc")} onPress={() => router.push("/portfolio-course")} /> : null}
        <ListRow icon="podium-outline" title={t("sb_title")} desc={t("sb_desc")} onPress={() => router.push("/study-board")} />
      </Spot>
    </Screen>
  );
}
