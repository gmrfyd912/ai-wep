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

/** 행정 관리자 홈(과정 보드): 확인할 일 → 공지 → 과정 카드 → 권한이 있으면 과정·회원 관리 */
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
      {canManage(user, "manage_courses") || canManage(user, "manage_members") ? (
        <Spot id="st.manage">
          <SectionTitle>{t("st_manage")}</SectionTitle>
        </Spot>
      ) : null}
      {canManage(user, "manage_courses") ? (
        <ListRow icon="library-outline" title={t("admin_courses")} desc={t("admin_coursesDesc")} onPress={() => router.push("/manage/courses")} />
      ) : null}
      {canManage(user, "manage_members") ? (
        <ListRow icon="people-outline" title={t("admin_members")} desc={t("admin_membersDesc")} onPress={() => router.push("/manage/members")} />
      ) : null}
      {/* 출석부·안전·선급·포트폴리오·학습 보드는 '현황·서류' 탭, 공지·회의 듣기·링크 공유는 '소통' 탭으로 옮김 (1212-menu1) */}
    </Screen>
  );
}
