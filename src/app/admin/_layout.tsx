import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";

import { GuideTabBar } from "@/components/Guide";
import { useRoleRedirect } from "@/components/guard";
import { tabIcon, tabScreenOptions } from "@/components/tabs";

/**
 * 관리자 탭 5개 (메뉴 재정리 1212-menu1): 홈 · 과정·회원 · 교육 내용 · 기능 설정 · 운영.
 * 예전에는 첫 화면 한 장에 메뉴 37개가 있었다. 화면 주소(/manage/...)는 그대로.
 */
export default function AdminLayout() {
  const { t } = useTranslation();
  const redirect = useRoleRedirect("admin");
  if (redirect) return redirect;
  return (
    <Tabs screenOptions={tabScreenOptions} tabBar={(p) => <GuideTabBar {...p} />}>
      <Tabs.Screen name="index" options={{ title: t("admin_title"), tabBarLabel: t("tab_home"), tabBarIcon: tabIcon("home-outline") }} />
      <Tabs.Screen name="people" options={{ title: t("tab_adPeople"), tabBarIcon: tabIcon("people-outline") }} />
      <Tabs.Screen name="content" options={{ title: t("tab_adContent"), tabBarIcon: tabIcon("book-outline") }} />
      <Tabs.Screen name="features" options={{ title: t("tab_adFeatures"), tabBarIcon: tabIcon("toggle-outline") }} />
      <Tabs.Screen name="ops" options={{ title: t("tab_adOps"), tabBarIcon: tabIcon("speedometer-outline") }} />
    </Tabs>
  );
}
