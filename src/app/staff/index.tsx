import { router } from "expo-router";
import { useTranslation } from "react-i18next";

import { InboxCard } from "@/components/InboxCard";
import { NoticeHomeCard } from "@/components/Notice";
import { ListRow, Screen, SectionTitle } from "@/components/ui";
import { canManage } from "@/lib/api";
import { useSession } from "@/state/session";
import { CourseCards } from "@/screens/CourseCards";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";

/** 행정 관리자 홈: 전체 요약 → 과정 카드 → 아래 "관리" 묶음 (시스템관리자가 준 권한이 있으면 과정·회원 관리) */
export default function StaffHome() {
  const { t } = useTranslation();
  const { user } = useSession();
  useGuide("staff.home");
  return (
    <Screen>
      <Spot id="home.inbox">
        <InboxCard />
      </Spot>
      <NoticeHomeCard />
      <Spot id="st.courses">
        <CourseCards summary />
      </Spot>
      <Spot id="st.manage">
        <SectionTitle>{t("st_manage")}</SectionTitle>
      </Spot>
      {canManage(user, "manage_courses") ? (
        <ListRow icon="library-outline" title={t("admin_courses")} desc={t("admin_coursesDesc")} onPress={() => router.push("/manage/courses")} />
      ) : null}
      {canManage(user, "manage_members") ? (
        <ListRow icon="people-outline" title={t("admin_members")} desc={t("admin_membersDesc")} onPress={() => router.push("/manage/members")} />
      ) : null}
      <ListRow icon="people-circle-outline" title={t("mt_title")} desc={t("mt_cardDesc")} onPress={() => router.push("/meeting")} />
      <ListRow icon="megaphone-outline" title={t("nb_title")} desc={t("nb_desc")} onPress={() => router.push("/notices")} />
      <ListRow icon="calendar-outline" title={t("at_bookTitle")} desc={t("at_bookDesc")} onPress={() => router.push("/attendance")} />
      <ListRow icon="shield-checkmark-outline" title={t("sf_courseTitle")} desc={t("sf_courseDesc")} onPress={() => router.push("/safety-course")} />
      <ListRow icon="ribbon-outline" title={t("ce_title")} desc={t("ce_manageDesc")} onPress={() => router.push("/cert-course")} />
      <ListRow icon="briefcase-outline" title={t("pf_courseTitle")} desc={t("pf_courseDesc")} onPress={() => router.push("/portfolio-course")} />
      <ListRow icon="podium-outline" title={t("sb_title")} desc={t("sb_desc")} onPress={() => router.push("/study-board")} />
      <ListRow icon="share-social-outline" title={t("sl_title")} desc={t("sl_rowDesc")} onPress={() => router.push("/share-links")} />
    </Screen>
  );
}
