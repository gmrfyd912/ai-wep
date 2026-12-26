import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { MenuSearch } from "@/components/MenuSearch";
import { ListRow, Screen, SectionTitle } from "@/components/ui";
import { useFeedbackOn } from "@/lib/feedback";
import { useGuide } from "@/lib/guide";
import { useMenuFlags } from "@/lib/menuFlags";
import { SUPPORT_HREF } from "@/lib/menus";
import { useSession } from "@/state/session";

/** 교사 '더보기' 탭 (1222-menu3): 소통(공지·회의·문의) → 내 기록 모음(모두의 작품·분석 기록) → 링크 공유 */
export default function TeacherMore() {
  const { t } = useTranslation();
  const isOn = useMenuFlags(); // 관리자가 꺼 둔 기능은 숨김 (1222-menu4)
  useGuide("teacher.more");
  const { user } = useSession();
  const fb = useFeedbackOn(!!user);
  return (
    <Screen>
      {/* 메뉴 찾기 (1222-menu4) */}
      <MenuSearch role="teacher" />
      {/* 1222-menu3: 소통 → 사진 → 내 기록 → 링크 공유. 출석부·안전 점검 현황은 '반 보드' 카드에만 둔다 */}
      <SectionTitle>{t("tab_talk")}</SectionTitle>
      <Spot id="tm.class">
        {isOn("notice") ? <ListRow icon="megaphone-outline" title={t("nb_title")} desc={t("nb_desc")} onPress={() => router.push("/notices")} /> : null}
        {isOn("meeting") ? <ListRow icon="people-circle-outline" title={t("mt_title")} desc={t("mt_cardDesc")} onPress={() => router.push("/meeting")} /> : null}
        {SUPPORT_HREF && (fb?.on || fb?.manage) ? (
          <ListRow icon="chatbubble-ellipses-outline" title={t("mn_support")} desc={t("mn_supportDesc")} onPress={() => router.push(SUPPORT_HREF!)} />
        ) : null}
      </Spot>
      <SectionTitle>{t("mn_myShort")}</SectionTitle>
      <Spot id="tm.mine">
        <ListRow icon="images-outline" title={t("tab_community")} desc={t("mn_communityDesc")} onPress={() => router.push("/community")} />
        <ListRow icon="document-text-outline" title={t("mn_myRecords")} desc={t("mn_myRecordsDesc")} onPress={() => router.push("/my-records")} />
      </Spot>
      <ListRow icon="share-social-outline" title={t("sl_title")} desc={t("sl_rowDesc")} onPress={() => router.push("/share-links")} />
    </Screen>
  );
}
