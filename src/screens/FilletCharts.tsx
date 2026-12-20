import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Line, Path, Polyline, Text as SvgText } from "react-native-svg";
import { useTranslation } from "react-i18next";

import { LineChart, PLOT_BG } from "@/components/charts";
import { Card, Chips } from "@/components/ui";
import type { FilletResult, FilletShapePart, FilletSizePart } from "@/lib/api";
import { colors, radius, space } from "@/theme";

// 필렛 그래프 색
export const FC = { flange: "#3CDC3C", web: "#4FC3F7", throat: "#FF8A1F", limit: "#F5A524", plate: "#8A94B0", ideal: "#FFE600" };
const f1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(1));

/** 필렛 치수 탭: 두 각장과 목두께를 비드 길이 방향으로 (레이저 줄마다), 목두께 허용 띠 */
export function FilletSizePanel({ f, part }: { f: FilletResult; part?: FilletSizePart }) {
  const { t } = useTranslation();
  const rows = f.per_line ?? [];
  const s = f.summary;
  const pts = (k: "leg_flange" | "leg_web" | "throat") => rows.map((r) => [r.pos_mm, r[k]] as [number, number]);
  const xs = rows.map((r) => r.pos_mm);
  const pad = 5;
  return (
    <View style={{ gap: space.sm }}>
      {part ? (
        <Text style={styles.pts}>
          {t("stat_points")} <Text style={styles.ptsVal}>{part.points}</Text>
          <Text style={styles.ptsMax}>/{part.max}</Text>
        </Text>
      ) : null}
      <View style={styles.stats}>
        <Stat label={t("fl_legFlange")} v={s?.leg_flange ?? f.leg_flange} color={FC.flange} />
        <Stat label={t("fl_legWeb")} v={s?.leg_web ?? f.leg_web} color={FC.web} />
        <Stat label={t("fl_throat")} v={s?.throat ?? f.throat} color={FC.throat} big />
      </View>
      {part ? (
        <Text style={[styles.note, part.state !== "ok" && { color: colors.warning, fontWeight: "700" }]}>
          {t(`flt_state_${part.state}`, { lo: part.short_mm, hi: part.over_mm })}
        </Text>
      ) : null}
      {rows.length > 1 ? (
        <>
          <Text style={styles.axis}>{t("flt_lineChart")}</Text>
          <LineChart
            height={170}
            xMin={Math.min(...xs) - pad}
            xMax={Math.max(...xs) + pad}
            yMin={0}
            series={[
              { points: pts("leg_flange"), color: FC.flange, dots: true },
              { points: pts("leg_web"), color: FC.web, dots: true },
              { points: pts("throat"), color: FC.throat, dots: true },
            ]}
            ybands={part ? [{ y0: part.short_mm, y1: part.over_mm, color: "rgba(34,197,94,0.12)" }] : []}
            hlines={
              part
                ? [
                    { y: part.short_mm, color: FC.limit, dashed: true },
                    { y: part.over_mm, color: FC.limit, dashed: true },
                  ]
                : []
            }
            xLabel={(x) => String(Math.round(x))}
          />
          <Legend
            items={[
              [FC.flange, t("fl_legFlange")],
              [FC.web, t("fl_legWeb")],
              [FC.throat, t("fl_throat")],
              ...(part ? ([[FC.limit, t("flt_throatRange", { lo: part.short_mm, hi: part.over_mm })]] as [string, string][]) : []),
            ]}
          />
          {part ? <Text style={styles.note}>{t("flt_spread", { mm: f1(part.spread_mm), n: part.lines ?? rows.length })}</Text> : null}
        </>
      ) : (
        <Text style={styles.empty}>{t("chart_noData")}</Text>
      )}
      <Text style={styles.note}>{t("flt_target", { mm: part?.target_mm ?? "—" })}</Text>
      <Text style={styles.note}>{t("fl_example")}</Text>
    </View>
  );
}

/** 필렛 형상 탭: 대표 단면 그림 + 부등각장·오목·볼록·목두께 과다 판정 */
export function FilletShapePanel({ f, part }: { f: FilletResult; part?: FilletShapePart }) {
  const { t } = useTranslation();
  const issues = new Set(part?.issues ?? []);
  const rows: { k: string; bad: boolean; text: string }[] = part
    ? [
        { k: "unequal", bad: issues.has("unequal"), text: t("flt_row_unequal", { v: f1(part.leg_diff_mm), lim: f1(part.unequal_mm) }) },
        { k: "concave", bad: issues.has("concave"), text: t("flt_row_concave", { v: f1(part.concave_mm), lim: f1(part.concave_limit_mm) }) },
        { k: "convex", bad: issues.has("convex"), text: t("flt_row_convex", { v: f1(part.convex_mm), lim: f1(part.convex_limit_mm) }) },
        { k: "throat_over", bad: issues.has("throat_over"), text: t("flt_row_over") },
      ]
    : [];
  return (
    <View style={{ gap: space.sm }}>
      {part ? (
        <Text style={styles.pts}>
          {t("stat_points")} <Text style={styles.ptsVal}>{part.points}</Text>
          <Text style={styles.ptsMax}>/{part.max}</Text>
        </Text>
      ) : null}
      {f.section?.pts?.length ? <Section f={f} /> : <Text style={styles.empty}>{t("chart_noData")}</Text>}
      <Legend
        items={[
          [FC.plate, t("flt_plates")],
          [FC.throat, t("flt_measured")],
          [FC.ideal, t("flt_ideal")],
        ]}
      />
      {rows.map((r) => (
        <View key={r.k} style={styles.row}>
          <Ionicons name={r.bad ? "alert-circle" : "checkmark-circle"} size={18} color={r.bad ? colors.warning : colors.success} />
          <Text style={[styles.rowText, r.bad && { color: colors.warning, fontWeight: "700" }]}>
            {t(`flt_issue_${r.k}`)}: {r.text}
          </Text>
        </View>
      ))}
      {issues.size ? <Text style={styles.warn}>{t("fl_gauge")}</Text> : null}
      {part?.rule_set ? <Text style={styles.note}>{t("flt_ruleSet")}</Text> : null}
      {f.lens === "ultrawide" ? <Text style={styles.red}>{t("fl_ultrawide")}</Text> : null}
      <Text style={styles.note}>{t("fl_example")}</Text>
    </View>
  );
}

/** 단면 그림: 가로판(아래) · 세로판(왼쪽), 잰 비드 모양, 양쪽 끝을 이은 이상적인 삼각형 */
function Section({ f }: { f: FilletResult }) {
  const [w, setW] = useState(0);
  const sec = f.section!;
  const tf = sec.toe_flange;
  const tw = sec.toe_web;
  const span = Math.max(tf, tw, ...sec.pts.map((p) => Math.max(p[0], p[1]))) * 1.25 + 2;
  const h = w;
  const m = 18;
  const k = (w - 2 * m) / span;
  const X = (x: number) => m + x * k;
  const Y = (y: number) => h - m - y * k;
  const plate = 3; // 판 두께 그림 (모양만)
  return (
    <View onLayout={(e) => setW(Math.min(e.nativeEvent.layout.width, 320))} style={{ alignItems: "center" }}>
      {w > 0 ? (
        <Svg width={w} height={h} style={{ backgroundColor: PLOT_BG, borderRadius: 8 }}>
          {/* 가로판 · 세로판 */}
          <Path d={`M ${X(-plate)} ${Y(0)} L ${X(span)} ${Y(0)} L ${X(span)} ${Y(-plate)} L ${X(-plate)} ${Y(-plate)} Z`} fill={FC.plate} opacity={0.5} />
          <Path d={`M ${X(-plate)} ${Y(0)} L ${X(0)} ${Y(0)} L ${X(0)} ${Y(span)} L ${X(-plate)} ${Y(span)} Z`} fill={FC.plate} opacity={0.5} />
          {/* 이상적인 삼각형 (두 끝을 잇는 선) */}
          <Line x1={X(tf)} y1={Y(0)} x2={X(0)} y2={Y(tw)} stroke={FC.ideal} strokeWidth={1.5} strokeDasharray="4,3" />
          {/* 잰 비드 */}
          <Polyline points={sec.pts.map((p) => `${X(p[0])},${Y(p[1])}`).join(" ")} fill="none" stroke={FC.throat} strokeWidth={2.5} />
          <SvgText x={X(tf)} y={Y(0) + 14} fill={FC.flange} fontSize={11} textAnchor="middle">
            {f1(f.summary?.leg_flange ?? f.leg_flange)}
          </SvgText>
          <SvgText x={X(0) + 4} y={Y(tw) - 4} fill={FC.web} fontSize={11}>
            {f1(f.summary?.leg_web ?? f.leg_web)}
          </SvgText>
        </Svg>
      ) : null}
    </View>
  );
}

function Stat({ label, v, color, big }: { label: string; v?: number | null; color: string; big?: boolean }) {
  return (
    <View style={styles.stat}>
      <View style={styles.statHead}>
        <View style={[styles.swatch, { backgroundColor: color }]} />
        <Text style={styles.statLabel} numberOfLines={2}>
          {label}
        </Text>
      </View>
      <Text style={[styles.statVal, big && { fontSize: 20 }]}>
        {f1(v)}
        <Text style={styles.statUnit}> mm</Text>
      </Text>
    </View>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <View style={styles.legend}>
      {items.map(([c, label]) => (
        <View key={label} style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: c }]} />
          <Text style={styles.legendText}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  laserOnlyTitle: { color: colors.text, fontWeight: "700", fontSize: 15 },
  laserOnlyNote: { color: colors.danger, fontWeight: "700", fontSize: 13 },
  axis: { color: colors.muted, fontSize: 13 },
  empty: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingVertical: space.lg, textAlign: "center" },
  note: { color: colors.faint, fontSize: 13, lineHeight: 18 },
  red: { color: colors.danger, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  warn: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: "#555" },
  legendText: { color: colors.muted, fontSize: 13 },
  pts: { color: colors.muted, fontSize: 13, textAlign: "right" },
  ptsVal: { color: colors.text, fontSize: 17, fontWeight: "800" },
  ptsMax: { color: colors.muted, fontSize: 13 },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 8, gap: 2 },
  statHead: { flexDirection: "row", alignItems: "center", gap: 4 },
  statLabel: { color: colors.muted, fontSize: 12, flexShrink: 1 },
  statVal: { color: colors.text, fontSize: 17, fontWeight: "800" },
  statUnit: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  row: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  rowText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20 },
});

/** 비드를 못 찾은 평판 필렛: 레이저로 잰 치수·형상 탭만 (직진도·결함·총점은 확인 못 함, 박사 2026-12-20) */
export function FilletLaserTabs({ f, parts }: { f: FilletResult; parts: { size?: FilletSizePart; shape?: FilletShapePart } }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"fsize" | "fshape">("fsize");
  return (
    <Card style={{ gap: space.sm }}>
      <Text style={styles.laserOnlyTitle}>{t("flt_laserOnlyTitle")}</Text>
      <Text style={styles.laserOnlyNote}>{t("flt_laserOnlyNote")}</Text>
      <Chips<"fsize" | "fshape">
        options={[
          { value: "fsize", label: t("flt_tabSize") },
          { value: "fshape", label: t("flt_tabShape") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "fsize" ? <FilletSizePanel f={f} part={parts.size} /> : <FilletShapePanel f={f} part={parts.shape} />}
    </Card>
  );
}
