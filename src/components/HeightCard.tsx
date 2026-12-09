import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui";
import { heightMeasured, type LaserHeight, type ScoreInfo } from "@/lib/api";
import { colors, radius, space } from "@/theme";

const f1 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(1));

/** 레이저로 잰 비드 높이: 평균·가장 높은·가장 낮은 곳, 길이 따라 막대, 게이지 방식 값, 휜 판, 쓴 쇳조각 두께.
 * 높이를 못 쟀으면 이유와 다시 찍는 법. 높이 기능이 꺼져 있으면(결과에 height 없음) 아무것도 안 보인다. */
export function HeightCard({ height, score }: { height?: LaserHeight; score?: ScoreInfo | null }) {
  const { t } = useTranslation();
  if (!height) return null;
  if (height.status !== "ok" || !height.lines?.length) {
    return (
      <Card style={styles.warnCard}>
        <View style={styles.head}>
          <Ionicons name="flashlight-outline" size={20} color={colors.warning} />
          <Text style={styles.warnTitle}>{t("laser_title")}</Text>
        </View>
        <Text style={styles.body}>{t(`laser_status_${height.status}`, { defaultValue: t("laser_status_unclear") })}</Text>
        {height.status !== "no_laser" ? <Text style={styles.hint}>{t("laser_guide3")}</Text> : null}
      </Card>
    );
  }
  const hp = score?.parts.height && heightMeasured(score.parts.height) ? score.parts.height : null;
  const limits = hp?.limits_mm;
  const top = Math.max(...height.lines.map((l) => l.h_mm), ...(limits ?? [0]), 1);
  const warp = height.warp_deg;
  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.head}>
        <Ionicons name="flashlight-outline" size={20} color={colors.primary} />
        <Text style={styles.title}>{t("laser_title")}</Text>
        {hp ? (
          <Text style={styles.pts}>
            {hp.points}
            <Text style={styles.ptsMax}>/{hp.max}</Text>
          </Text>
        ) : null}
      </View>
      <View style={styles.row}>
        <Stat label={t("laser_mean")} value={`${f1(height.mean_mm)} mm`} big />
        <Stat label={t("laser_max")} value={`${f1(height.max_mm)} mm`} />
        <Stat label={t("laser_min")} value={`${f1(height.min_mm)} mm`} />
      </View>

      {height.lines.length > 1 ? (
        <>
          <Text style={styles.hint}>{t("laser_chart")}</Text>
          <View style={styles.chart}>
            {height.lines.map((l, i) => {
              const lim = limits?.[i];
              const over = lim != null && l.h_mm > lim;
              return (
                <View key={i} style={styles.col}>
                  <Text style={[styles.colVal, over && { color: colors.danger }]}>{f1(l.h_mm)}</Text>
                  <View style={styles.colArea}>
                    {lim != null ? <View style={[styles.limit, { bottom: `${(lim / top) * 100}%` }]} /> : null}
                    <View
                      style={[
                        styles.bar,
                        { height: `${Math.max(3, (l.h_mm / top) * 100)}%`, backgroundColor: over ? colors.danger : colors.primary },
                      ]}
                    />
                  </View>
                  <Text style={styles.colPos}>{Math.round(l.pos_mm)}</Text>
                </View>
              );
            })}
          </View>
          <Text style={styles.hint}>
            {t("laser_chartAxis")}
            {limits ? `  ·  ${t("laser_limitLegend")}` : ""}
          </Text>
        </>
      ) : limits?.[0] != null ? (
        <Text style={styles.hint}>{t("laser_limitOne", { mm: f1(limits[0]) })}</Text>
      ) : null}

      {hp ? <Text style={styles.hint}>{t("laser_scoreNote", { ok: hp.lines_ok, n: hp.lines, spread: f1(hp.spread_mm) })}</Text> : null}
      <Text style={styles.hint}>{t("laser_gauge", { mm: f1(height.gauge_mean_mm) })}</Text>
      {warp && (warp.left != null || warp.right != null) ? (
        <Text style={styles.hint}>{t("laser_warp", { l: f1(warp.left), r: f1(warp.right) })}</Text>
      ) : null}
      <Text style={styles.hint}>{t("laser_blockUsed", { mm: height.block_mm })}</Text>
    </Card>
  );
}

function Stat({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statVal, big && { fontSize: 22 }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { color: colors.text, fontSize: 16, fontWeight: "800", flex: 1 },
  pts: { color: colors.text, fontSize: 18, fontWeight: "800" },
  ptsMax: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  warnCard: { borderColor: colors.warning, borderWidth: 1, gap: space.sm },
  warnTitle: { color: colors.warning, fontSize: 15, fontWeight: "800", flex: 1 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, alignItems: "center", backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingVertical: space.sm },
  statVal: { color: colors.text, fontSize: 17, fontWeight: "800" },
  statLabel: { color: colors.muted, fontSize: 12 },
  chart: { flexDirection: "row", alignItems: "flex-end", gap: 6, height: 140, paddingTop: 4 },
  col: { flex: 1, alignItems: "center", height: "100%" },
  colVal: { color: colors.text, fontSize: 12, fontWeight: "700" },
  colArea: { flex: 1, width: "100%", justifyContent: "flex-end", alignItems: "center" },
  bar: { width: "70%", maxWidth: 28, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  limit: { position: "absolute", left: 0, right: 0, height: 0, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: colors.warning },
  colPos: { color: colors.faint, fontSize: 11 },
});
