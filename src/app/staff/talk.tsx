import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ListRow, Screen } from "@/components/ui";
import { useFeedbackOn } from "@/lib/feedback";
import { useGuide } from "@/lib/guide";
import { SUPPORT_HREF } from "@/lib/menus";
import { useSession } from "@/state/session";

/** 행정 관리자 '소통' 탭 (1212-menu1): 공지·일정, 회의 듣기, 링크 공유, 문의하기 */
export default function StaffTalk() {
  const { t } = useTranslation();
  useGuide("staff.talk");
  const { user } = useSession();
  const fb = useFeedbackOn(!!user);
  return (
    <Screen>
      <Spot id="sf.talk">
        <ListRow icon="megaphone-outline" title={t("nb_title")} desc={t("nb_desc")} onPress={() => router.push("/notices")} />
        <ListRow icon="people-circle-outline" title={t("mt_title")} desc={t("mt_cardDesc")} onPress={() => router.push("/meeting")} />
      </Spot>
      <ListRow icon="share-social-outline" title={t("sl_title")} desc={t("sl_rowDesc")} onPress={() => router.push("/share-links")} />
      {SUPPORT_HREF && (fb?.on || fb?.manage) ? (
        <ListRow icon="chatbubble-ellipses-outline" title={t("mn_support")} desc={t("mn_supportDesc")} onPress={() => router.push(SUPPORT_HREF!)} />
      ) : null}
    </Screen>
  );
}
