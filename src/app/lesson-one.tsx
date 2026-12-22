import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import ClassCaptionPastScreen from "@/app/class-caption-past";
import LessonSummaryView from "@/app/lesson-summary";
import { Chips } from "@/components/ui";

/**
 * 수업 한 장 (교육생, 메뉴 정리 2단계 1222-menu4): 한 수업의 자막과 요약·복습을 위 칸으로 바꿔 본다.
 * 수업 모음의 '지난 수업' 줄을 누르면 온다. 요약이 있으면 요약부터, 없으면 자막.
 */
export default function LessonOne() {
  const { t } = useTranslation();
  const { lesson, sum } = useLocalSearchParams<{ lesson?: string; sum?: string }>();
  const [tab, setTab] = useState<"sum" | "cap">(sum ? "sum" : "cap");
  const opts = [
    ...(sum ? [{ value: "sum" as const, label: t("hub_tabSummary") }] : []),
    ...(lesson ? [{ value: "cap" as const, label: t("hub_tabCaption") }] : []),
  ];
  const top = opts.length > 1 ? <Chips options={opts} value={tab} onChange={setTab} /> : null;
  if (tab === "sum" && sum) return <LessonSummaryView key="sum" summaryId={sum} top={top} />;
  if (lesson) return <ClassCaptionPastScreen key="cap" lessonId={lesson} top={top} />;
  return <LessonSummaryView key="sum" summaryId={sum} top={top} />;
}
