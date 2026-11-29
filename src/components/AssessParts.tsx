import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import type { AssessKind } from "@/lib/api";
import { colors } from "@/theme";

/** 평가 항목 종류 표시 (이론 = 파랑, 실습 = 주황) */
export function KindPill({ kind }: { kind: AssessKind }) {
  const { t } = useTranslation();
  const theory = kind === "theory";
  return (
    <View style={[styles.pill, { backgroundColor: theory ? "#E8F0FE" : colors.primaryDim }]}>
      <Text style={[styles.pillText, { color: theory ? "#2F6FDB" : colors.primaryText }]}>{t(theory ? "as_kind_theory" : "as_kind_practice")}</Text>
    </View>
  );
}

export function WeightSum({ sum }: { sum: number }) {
  const { t } = useTranslation();
  const ok = Math.abs(sum - 100) < 0.01;
  return (
    <View style={styles.sumRow}>
      <Ionicons name={ok ? "checkmark-circle" : "alert-circle"} size={18} color={ok ? colors.success : colors.warning} />
      <Text style={[styles.small, { color: ok ? colors.success : colors.warning, fontWeight: "700" }]}>
        {t(ok ? "as_sum_ok" : "as_sum_off", { n: sum })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "800" },
  sumRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
