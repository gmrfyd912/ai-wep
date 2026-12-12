import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";

import { GuideTabBar } from "@/components/Guide";
import { useRoleRedirect } from "@/components/guard";

import { tabIcon, tabScreenOptions } from "@/components/tabs";

/** 행정 관리자 탭 4개 (1212-menu1): 과정 보드 · 현황·서류 · 소통 · 모두의 작품 */
export default function StaffLayout() {
  const { t } = useTranslation();
  const redirect = useRoleRedirect("staff");
  if (redirect) return redirect;
  return (
    <Tabs screenOptions={tabScreenOptions} tabBar={(p) => <GuideTabBar {...p} />}>
      <Tabs.Screen name="index" options={{ title: t("tab_courseBoard"), tabBarIcon: tabIcon("apps-outline") }} />
      <Tabs.Screen name="status" options={{ title: t("tab_status"), tabBarIcon: tabIcon("folder-open-outline") }} />
      <Tabs.Screen name="talk" options={{ title: t("tab_talk"), tabBarIcon: tabIcon("chatbubbles-outline") }} />
      <Tabs.Screen name="community" options={{ title: t("tab_community"), tabBarIcon: tabIcon("images-outline") }} />
      {/* 예전 주소는 남겨 두되 탭에는 안 보임 */}
      <Tabs.Screen name="gallery" options={{ href: null, title: t("tab_gallery") }} />
      <Tabs.Screen name="ranking" options={{ href: null, title: t("tab_ranking") }} />
    </Tabs>
  );
}
