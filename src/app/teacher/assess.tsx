import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CertBoardCard } from "@/components/Cert";
import { Spot } from "@/components/Guide";
import { Chips, EmptyView, ListRow, Screen } from "@/components/ui";
import { useMenuFlags } from "@/lib/menuFlags";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";

/** 교사 '평가' 탭 (1212-menu1): 맡은 반을 고르고 → 선급 시험 카드(켜져 있을 때) → 평가 관리 → 수료 포트폴리오 */
export default function TeacherAssess() {
  const { t } = useTranslation();
  const isOn = useMenuFlags(); // 관리자가 꺼 둔 기능은 숨김 (1222-menu4)
  const { user } = useSession();
  const courses = user?.courses ?? [];
  const [courseId, setCourseId] = useState(courses[0]?.id ?? "");
  useGuide("teacher.assessTab");

  if (!courses.length) {
    return (
      <Screen>
        <EmptyView icon="people-outline" text={t("board_noCourses")} />
      </Screen>
    );
  }
  return (
    <Screen>
      {courses.length > 1 ? (
        <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={courseId} onChange={setCourseId} />
      ) : null}
      <CertBoardCard key={courseId} courseId={courseId} />
      <Spot id="ta.assess">
        <ListRow
          icon="ribbon-outline"
          title={t("as_manage_title")}
          desc={t("as_board_desc")}
          onPress={() => router.push({ pathname: "/assess", params: { course: courseId } })}
        />
      </Spot>
      {isOn("portfolio") ? (
        <ListRow
          icon="briefcase-outline"
          title={t("pf_courseTitle")}
          desc={t("pf_courseDesc")}
          onPress={() => router.push({ pathname: "/portfolio-course", params: { course: courseId } })}
        />
      ) : null}
    </Screen>
  );
}
