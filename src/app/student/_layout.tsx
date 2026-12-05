import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";

import { GuideTabBar } from "@/components/Guide";
import { useRoleRedirect } from "@/components/guard";

import { CenterTabButton, tabIcon, tabScreenOptions } from "@/components/tabs";

/** 교육생 탭 5개 (디자인 3단계): 홈 · 이론 · 가운데 큰 사진 분석 · 모두의 작품(갤러리|랭킹) · 내 기록 */
export default function StudentLayout() {
  const { t } = useTranslation();
  const redirect = useRoleRedirect("student");
  if (redirect) return redirect;
  return (
    <Tabs screenOptions={tabScreenOptions} tabBar={(p) => <GuideTabBar {...p} />}>
      <Tabs.Screen name="index" options={{ title: t("tab_home"), tabBarIcon: tabIcon("home-outline") }} />
      <Tabs.Screen name="theory" options={{ title: t("tab_theory"), tabBarIcon: tabIcon("book-outline") }} />
      <Tabs.Screen
        name="upload"
        options={{ title: t("tab_upload"), tabBarIcon: tabIcon("camera"), tabBarButton: (p) => <CenterTabButton {...p} label={t("tab_upload")} /> }}
      />
      <Tabs.Screen name="community" options={{ title: t("tab_community"), tabBarIcon: tabIcon("images-outline") }} />
      <Tabs.Screen name="records" options={{ title: t("tab_records"), tabBarIcon: tabIcon("document-text-outline") }} />
      {/* 예전 주소(/student/gallery, /student/ranking)는 남겨 두되 탭에는 안 보임 */}
      <Tabs.Screen name="gallery" options={{ href: null, title: t("tab_gallery") }} />
      <Tabs.Screen name="ranking" options={{ href: null, title: t("tab_ranking") }} />
    </Tabs>
  );
}
