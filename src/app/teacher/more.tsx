import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ListRow, Screen, SectionTitle } from "@/components/ui";
import { useFeedbackOn } from "@/lib/feedback";
import { useGuide } from "@/lib/guide";
import { SUPPORT_HREF } from "@/lib/menus";
import { useSession } from "@/state/session";

/** 교사 '더보기' 탭 (1212-menu1): 반 운영 화면들 → 내 것(분석 기록) → 링크 공유·문의하기 */
export default function TeacherMore() {
  const { t } = useTranslation();
  useGuide("teacher.more");
  const { user } = useSession();
  const fb = useFeedbackOn(!!user);
  return (
    <Screen>
      <Spot id="tm.class">
        <ListRow icon="megaphone-outline" title={t("nb_title")} desc={t("nb_desc")} onPress={() => router.push("/notices")} />
        <ListRow icon="calendar-outline" title={t("at_bookTitle")} desc={t("at_bookDesc")} onPress={() => router.push("/attendance")} />
        <ListRow icon="shield-checkmark-outline" title={t("sf_courseTitle")} desc={t("sf_courseDesc")} onPress={() => router.push("/safety-course")} />
        <ListRow icon="people-circle-outline" title={t("mt_title")} desc={t("mt_cardDesc")} onPress={() => router.push("/meeting")} />
        <ListRow icon="images-outline" title={t("tab_community")} desc={t("mn_communityDesc")} onPress={() => router.push("/community")} />
      </Spot>
      <SectionTitle>{t("mn_myShort")}</SectionTitle>
      <Spot id="tm.mine">
        <ListRow icon="document-text-outline" title={t("mn_myRecords")} desc={t("mn_myRecordsDesc")} onPress={() => router.push("/my-records")} />
      </Spot>
      <ListRow icon="share-social-outline" title={t("sl_title")} desc={t("sl_rowDesc")} onPress={() => router.push("/share-links")} />
      {SUPPORT_HREF && (fb?.on || fb?.manage) ? (
        <ListRow icon="chatbubble-ellipses-outline" title={t("mn_support")} desc={t("mn_supportDesc")} onPress={() => router.push(SUPPORT_HREF!)} />
      ) : null}
    </Screen>
  );
}
