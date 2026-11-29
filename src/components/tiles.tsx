import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";

import { Card } from "@/components/ui";
import { colors, font, radius } from "@/theme";

export type Tint = [string, string];
/** 카드 왼쪽 색 아이콘 칸 색 (바탕색, 아이콘색) — 홈·이론·교사 홈 같은 색 */
export const TINT: Record<"blue" | "orange" | "navy" | "green" | "red", Tint> = {
  blue: ["#E8F0FE", "#2F6FDB"],
  orange: [colors.primaryDim, colors.primary],
  navy: ["#E6EBF5", colors.header],
  green: [colors.successDim, colors.success],
  red: [colors.dangerDim, colors.danger],
};

/** 색 아이콘 칸 (40px) */
export function Tile({ icon, tint, size = 40 }: { icon: keyof typeof Ionicons.glyphMap; tint: Tint; size?: number }) {
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: tint[0] }]}>
      <Ionicons name={icon} size={Math.round(size * 0.55)} color={tint[1]} />
    </View>
  );
}

/** 나란히 놓는 작은 카드: 아이콘 + 이름 + 한 줄 설명 */
export function MiniCard({ icon, tint, title, desc, onPress }: { icon: keyof typeof Ionicons.glyphMap; tint: Tint; title: string; desc: string; onPress: () => void }) {
  return (
    <Card onPress={onPress} style={styles.mini}>
      <Tile icon={icon} tint={tint} />
      <Text style={styles.miniTitle} numberOfLines={1}>{title}</Text>
      <Text style={styles.desc} numberOfLines={2}>{desc}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  mini: { flex: 1, gap: 6 },
  miniTitle: { color: colors.text, fontSize: font.body, fontWeight: "800", marginTop: 2 },
  desc: { color: colors.muted, fontSize: font.min },
});
