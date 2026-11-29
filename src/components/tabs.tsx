import Ionicons from "@expo/vector-icons/Ionicons";
import type { BottomTabBarButtonProps } from "expo-router/js-tabs";
import { Pressable, StyleSheet, Text, View, type ColorValue } from "react-native";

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

/** 가운데 큰 탭 단추 (교육생 "사진 분석"): 주황 동그라미가 탭 띠 위로 조금 솟아 있음 */
export function CenterTabButton({ onPress, accessibilityState, label }: BottomTabBarButtonProps & { label: string }) {
  const on = !!accessibilityState?.selected;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={accessibilityState}
      accessibilityLabel={label}
      style={({ pressed }) => [centerStyles.wrap, pressed && { opacity: 0.8 }]}
    >
      <View style={[centerStyles.circle, on && centerStyles.circleOn]}>
        <Ionicons name="camera" size={28} color={colors.onPrimary} />
      </View>
      <Text style={[centerStyles.label, { color: on ? colors.primaryText : colors.muted }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const centerStyles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "flex-end", paddingBottom: 5, overflow: "visible" },
  circle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    marginTop: -22,
    flexShrink: 0,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: colors.card,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  circleOn: { backgroundColor: "#D96A00" },
  label: { fontSize: 11, lineHeight: 13, fontWeight: "500", marginTop: 1, flexShrink: 0 },
});
