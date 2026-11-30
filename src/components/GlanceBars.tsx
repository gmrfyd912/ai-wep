import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import type { FinalGlance } from "@/lib/api";
import { colors, font, scoreColor } from "@/theme";

const f = (v: number) => String(Math.round(v * 10) / 10);

/** 한눈에 보기: 100점(100%) 기준 가로 막대. 합계 막대에는 반 평균 세로줄 */
export function GlanceBars({ rows }: { rows: FinalGlance[] }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: 9 }}>
      {rows.map((r) => {
        const v = r.value;
        const c = scoreColor(v);
        return (
          <View key={r.key} style={{ gap: 3 }}>
            <View style={styles.top}>
              <Text style={[styles.label, r.key === "total" && { fontWeight: "900" }]}>{t(`fin_g_${r.key}`)}</Text>
              <Text style={[styles.value, { color: v === null ? colors.faint : c }]}>
                {v === null ? t("fin_g_none") : `${f(v)}${r.unit === "%" ? "%" : t("fin_g_pt")}`}
              </Text>
            </View>
            <View style={styles.track} accessibilityLabel={`${t(`fin_g_${r.key}`)} ${v === null ? t("fin_g_none") : f(v)}`}>
              {v !== null ? <View style={[styles.fill, { width: `${Math.max(0, Math.min(100, v))}%`, backgroundColor: c }]} /> : null}
              {r.avg != null ? <View style={[styles.avg, { left: `${Math.max(0, Math.min(100, r.avg))}%` }]} /> : null}
            </View>
            {r.avg != null ? <Text style={styles.avgText}>{t("fin_classAvg", { n: f(r.avg) })}</Text> : null}
          </View>
        );
      })}
      <Text style={styles.hint}>{t("fin_glanceHint")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  label: { color: colors.text, fontSize: font.body - 1, fontWeight: "700" },
  value: { fontSize: font.body, fontWeight: "900" },
  track: { height: 12, borderRadius: 6, backgroundColor: colors.cardAlt, overflow: "visible" },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 6 },
  avg: { position: "absolute", top: -3, bottom: -3, width: 3, marginLeft: -1.5, borderRadius: 1.5, backgroundColor: colors.header },
  avgText: { color: colors.muted, fontSize: 12, textAlign: "right" },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
});
