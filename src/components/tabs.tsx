import Ionicons from "@expo/vector-icons/Ionicons";
import type { ColorValue } from "react-native";

import { SettingsButton, type IconName } from "@/components/ui";
import { colors } from "@/theme";

/** 역할별 탭 화면에서 공통으로 쓰는 탭 스타일 */
export const tabScreenOptions = {
  headerStyle: { backgroundColor: colors.header },
  headerTintColor: colors.headerText,
  headerTitleStyle: { fontWeight: "700" as const, fontSize: 18 },
  headerShadowVisible: false,
  headerRight: () => <SettingsButton />,
  sceneStyle: { backgroundColor: colors.bg },
  tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
  tabBarActiveTintColor: colors.primary,
  tabBarInactiveTintColor: colors.muted,
};

export const tabIcon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={name} color={typeof color === "string" ? color : undefined} size={size} />
  );
