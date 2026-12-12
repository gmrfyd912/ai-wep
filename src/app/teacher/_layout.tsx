import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";

import { GuideTabBar } from "@/components/Guide";
import { useRoleRedirect } from "@/components/guard";

import { CenterTabButton, tabIcon, tabScreenOptions } from "@/components/tabs";

/**
 * 교사 탭 5개 (메뉴 재정리 A안, 1212-menu1): 반 보드 · 수업 · 가운데 큰 사진 분석 · 평가 · 더보기.
 * '수업' 탭은 예전 '이론' 탭 주소(/teacher/theory) 그대로. 모두의 작품·내 기록은 '더보기' 안으로 (주소는 그대로).
 */
export default function TeacherLayout() {
  const { t } = useTranslation();
  const redirect = useRoleRedirect("teacher");
  if (redirect) return redirect;
  return (
    <Tabs screenOptions={tabScreenOptions} tabBar={(p) => <GuideTabBar {...p} />}>
      <Tabs.Screen name="index" options={{ title: t("tab_teacherBoard"), tabBarIcon: tabIcon("grid-outline") }} />
      <Tabs.Screen name="theory" options={{ title: t("tab_class"), tabBarIcon: tabIcon("school-outline") }} />
      <Tabs.Screen
        name="upload"
        options={{ title: t("tab_upload"), tabBarIcon: tabIcon("camera"), tabBarButton: (p) => <CenterTabButton {...p} label={t("tab_upload")} /> }}
      />
      <Tabs.Screen name="assess" options={{ title: t("tab_assess"), tabBarIcon: tabIcon("ribbon-outline") }} />
      <Tabs.Screen name="more" options={{ title: t("tab_more"), tabBarIcon: tabIcon("ellipsis-horizontal-circle-outline") }} />
      {/* 예전 주소는 남겨 두되 탭에는 안 보임 ('더보기'에서 들어감) */}
      <Tabs.Screen name="community" options={{ href: null, title: t("tab_community") }} />
      <Tabs.Screen name="records" options={{ href: null, title: t("mn_myRecords") }} />
      <Tabs.Screen name="gallery" options={{ href: null, title: t("tab_gallery") }} />
      <Tabs.Screen name="ranking" options={{ href: null, title: t("tab_ranking") }} />
    </Tabs>
  );
}
