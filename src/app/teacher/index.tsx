import { useState } from "react";
import { useTranslation } from "react-i18next";

import { InboxCard } from "@/components/InboxCard";
import { NoticeHomeCard } from "@/components/Notice";
import { Chips, EmptyView, Screen } from "@/components/ui";
import { useSession } from "@/state/session";
import { TeacherBoard } from "@/screens/TeacherBoard";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";

/** 교사 홈 "오늘 우리 반": 맡은 반(담임·부담임)이 여럿이면 위에서 바꿔 가며 본다 */
export default function TeacherHome() {
  const { t } = useTranslation();
  const { user } = useSession();
  const courses = user?.courses ?? [];
  const [courseId, setCourseId] = useState(courses[0]?.id ?? "");
  useGuide("teacher.home");

  if (!courses.length) {
    return (
      <Screen>
        <InboxCard />
        <NoticeHomeCard />
        <EmptyView icon="people-outline" text={t("board_noCourses")} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Spot id="home.inbox">
        <InboxCard />
      </Spot>
      <NoticeHomeCard />
      {courses.length > 1 ? (
        <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={courseId} onChange={setCourseId} />
      ) : null}
      {/* 수업 듣기·돌발 OX는 '수업' 탭, 평가·선급 시험은 '평가' 탭, 링크 공유는 '더보기' 탭 (1212-menu1) */}
      <TeacherBoard key={courseId} courseId={courseId} quick={false} home />
    </Screen>
  );
}
