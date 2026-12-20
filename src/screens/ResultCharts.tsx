import { Image } from "expo-image";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Line } from "react-native-svg";
import { useTranslation } from "react-i18next";

import { ColumnChart, LineChart, PAD, type VLine } from "@/components/charts";
import { ZoomImage } from "@/components/ZoomImage";
import { Card, Chips } from "@/components/ui";
import { heightMeasured, type CheckLayout, type EngineResult, type HeightPart, type ScoreInfo } from "@/lib/api";
import { defectName } from "@/lib/defects";
import {
  SIGNAL_COLORS,
  SIGNAL_RULES,
  defectSignal,
  straightSignal,
  widthSignal,
  type Signal,
} from "@/lib/signals";
import { colors, space } from "@/theme";

import { FilletShapePanel, FilletSizePanel } from "./FilletCharts";

type Tab = "width" | "straight" | "height" | "signal" | "fsize" | "fshape";

// 확인 그림과 같은 색
const C = { width: "#3CDC3C", mean: "#FF8A1F", min: "#FF0000", max: "#FF00FF", center: "#FFE600", base: "#0078FF", dev: "#FFFFFF", height: "#4FC3F7", limit: "#F5A524" };
const GRAY = "rgba(120,120,120,0.25)";
// 확인 사진 위 색 (서버 engine/visualize.py 와 같은 색)
const IMG = { outline: "#3CDC3C", center: "#FFE600", baseline: "#0078FF", maxDev: "#FFFFFF", min: "#FF0000", max: "#FF00FF", defect: "#FF8C00", excluded: "#2A2A2A" };
const BIN = 10; // 막대그래프 구간 (mm)
const f1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(1));

/** 검사 구간을 BIN mm 로 나눠 구간마다 값 하나 (profile = [거리, 값]) */
function bins(profile: [number, number][], z0: number, z1: number, pick: (vs: number[]) => number) {
  const out: { x0: number; x1: number; y: number }[] = [];
  for (let a = z0; a < z1 - 0.5; a += BIN) {
    const b = Math.min(a + BIN, z1);
    const vs = profile.filter((p) => p[0] >= a && p[0] < b).map((p) => p[1]);
    if (vs.length) out.push({ x0: a, x1: b, y: pick(vs) });
  }
  return out;
}
const mean = (vs: number[]) => vs.reduce((a, b) => a + b, 0) / vs.length;

/** 결과 화면 위쪽 탭: 폭 · 직진도 · 높이(레이저 사진) · 신호등.
 * 탭마다 같은 모양: 숫자 3칸(+점수) → 막대그래프 → 선그래프 → 확인 그림 (가로축을 모두 맞춤, 박사 2026-12-10). */
export function ResultCharts({ result, checkUrl, score }: { result: EngineResult; checkUrl?: string | null; score?: ScoreInfo | null }) {
  const { t } = useTranslation();
  // 평판 필렛 (점수가 필렛 방식일 때): 치수 · 형상 · 직진도 · 결함 (박사 2026-12-16)
  const fillet = score?.kind === "fillet" && result.fillet?.status === "ok" ? result.fillet : null;
  const [tab, setTab] = useState<Tab>(fillet ? "fsize" : "width");
  const bead = result.bead;
  if (!bead) return null;
  const height = fillet ? undefined : result.height;
  const cur: Tab =
    tab === "height" && !height ? "width" : fillet && tab === "width" ? "fsize" : !fillet && (tab === "fsize" || tab === "fshape") ? "width" : tab;
  const layout = checkUrl ? result.check_layout ?? null : null;
  const L = bead.length_mm;
  const xr = layout ? { xMin: layout.x_start_mm, xMax: layout.x_end_mm } : { xMin: 0, xMax: L };
  const sign = layout?.dev_sign ?? 1;
  const devProfile = bead.straightness.profile?.map((p) => [p[0], p[1] * sign] as [number, number]);
  const guides: VLine[] = [
    ...(bead.width.min_pos_mm != null ? [{ x: bead.width.min_pos_mm, color: C.min }] : []),
    ...(bead.width.max_pos_mm != null ? [{ x: bead.width.max_pos_mm, color: C.max }] : []),
    ...(bead.straightness.max_dev_pos_mm != null ? [{ x: bead.straightness.max_dev_pos_mm, color: C.dev }] : []),
  ];
  const vl = layout ? { vlines: guides } : {};
  const trim = bead.width.end_trim_mm ?? 10;
  const pipe = !!bead.pipe;
  // 검사 구간 밖은 회색 (평판 = 양 끝 10mm, 배관 = 꼭대기 양쪽 45° 밖)
  const z0 = bead.width.zone_start_mm ?? trim;
  const z1 = bead.width.zone_end_mm ?? L - trim;
  const ends =
    z1 - z0 < L - 0.5 && z1 > z0
      ? [
          ...(z0 > 0 ? [{ x0: 0, x1: z0, color: GRAY }] : []),
          ...(z1 < L ? [{ x0: z1, x1: L, color: GRAY }] : []),
        ]
      : [];
  const mmLabel = (x: number) => String(Math.round(x));
  const at = (v?: number, arc?: number) =>
    pipe && arc != null ? t("pipe_atArc", { mm: arc.toFixed(0) }) : v == null ? undefined : t("result_atPos", { mm: v.toFixed(0) });
  const parts = score?.parts;
  const hp = parts?.height && heightMeasured(parts.height) ? parts.height : null;

  // 직진도 숫자: 검사 구간 안 이탈 크기
  const devIn = (bead.straightness.profile ?? []).filter((p) => p[0] >= z0 && p[0] <= z1).map((p) => Math.abs(p[1]));
  const straightColor = (v: number) =>
    v <= SIGNAL_RULES.straight.green ? SIGNAL_COLORS.green : v <= SIGNAL_RULES.straight.yellow ? SIGNAL_COLORS.yellow : SIGNAL_COLORS.red;

  const tabs: { value: Tab; label: string }[] = fillet
    ? [
        { value: "fsize", label: t("flt_tabSize") },
        { value: "fshape", label: t("flt_tabShape") },
        { value: "straight", label: t("chart_tabStraightShort") },
        { value: "signal", label: t("flt_tabDefects") },
      ]
    : [
        { value: "width", label: t("chart_tabWidthShort") },
        { value: "straight", label: t("chart_tabStraightShort") },
        ...(height ? [{ value: "height" as Tab, label: t("chart_tabHeight") }] : []),
        { value: "signal", label: t("chart_tabSignal") },
      ];

  let body: ReactNode = null;
  if (cur === "fsize" && fillet) {
    body = <FilletSizePanel f={fillet} part={parts?.size} />;
  } else if (cur === "fshape" && fillet) {
    body = <FilletShapePanel f={fillet} part={parts?.shape} />;
  } else if (cur === "width") {
    const prof = bead.width.profile ?? [];
    // 막대 = 10mm 구간 평균 폭. 색은 전체 평균과의 차이 (한 점짜리 최소·최대는 선그래프·사진의 점으로만)
    const wm = bead.width.mean_mm;
    const cols = bins(prof, z0, z1, mean).map((c) => ({
      ...c,
      color: Math.abs(c.y - wm) <= 1 ? SIGNAL_COLORS.green : Math.abs(c.y - wm) <= 2 ? SIGNAL_COLORS.yellow : SIGNAL_COLORS.red,
      label: f1(c.y),
    }));
    body = (
      <>
        <Stats
          items={[
            [t("result_widthMean"), bead.width.mean_mm],
            [t("stat_widthMax"), bead.width.max_mm, C.max, at(bead.width.max_pos_mm, bead.width.max_pos_arc_mm)],
            [t("stat_widthMin"), bead.width.min_mm, C.min, at(bead.width.min_pos_mm, bead.width.min_pos_arc_mm)],
          ]}
          points={parts?.width}
        />
        <Text style={styles.note}>{t("stat_widthMore", { len: f1(bead.length_mm), std: f1(bead.width.std_mm) })}</Text>
        {result.bead_extra ? <BeadExtraBox x={result.bead_extra} /> : null}
        {prof.length ? (
          <>
            <Text style={styles.axis}>{t("bar_width")}</Text>
            <ColumnChart cols={cols} {...xr} xLabel={mmLabel} />
            <Legend
              items={[
                [SIGNAL_COLORS.green, t("bar_widthGreen"), "box"],
                [SIGNAL_COLORS.yellow, t("bar_widthYellow"), "box"],
                [SIGNAL_COLORS.red, t("bar_widthRed"), "box"],
              ]}
            />
            <Text style={styles.axis}>{t("chart_widthY")}</Text>
            <LineChart
              {...xr}
              {...vl}
              height={150}
              series={[{ points: prof, color: C.width }]}
              bands={ends}
              hlines={[{ y: bead.width.mean_mm, color: C.mean, dashed: true, label: `${t("chart_mean")} ${bead.width.mean_mm.toFixed(1)}` }]}
              markers={[
                ...(bead.width.min_pos_mm != null ? [{ x: bead.width.min_pos_mm, y: bead.width.min_mm, color: C.min }] : []),
                ...(bead.width.max_pos_mm != null ? [{ x: bead.width.max_pos_mm, y: bead.width.max_mm, color: C.max }] : []),
              ]}
              xLabel={mmLabel}
            />
            <Legend
              items={[
                [C.width, t("legend_actualWidth"), "line"],
                [C.mean, t("result_widthMean"), "dash"],
                [C.min, t("result_widthMin")],
                [C.max, t("result_widthMax")],
                [GRAY, t(pipe ? "legend_excludedPipe" : "legend_excluded"), "box"],
              ]}
            />
          </>
        ) : (
          <Text style={styles.empty}>{t("chart_noData")}</Text>
        )}
      </>
    );
  } else if (cur === "straight") {
    const cols = bins((bead.straightness.profile ?? []).map((p) => [p[0], Math.abs(p[1])] as [number, number]), z0, z1, (v) => Math.max(...v)).map(
      (c) => ({ ...c, color: straightColor(c.y), label: f1(c.y) }),
    );
    body = (
      <>
        <Stats
          items={[
            [t("stat_devMean"), devIn.length ? mean(devIn) : null],
            [t("stat_devMax"), bead.straightness.max_dev_mm, C.dev, at(bead.straightness.max_dev_pos_mm, bead.straightness.max_dev_pos_arc_mm)],
            [t("stat_devIn", { mm: SIGNAL_RULES.straight.green }), devIn.length ? (devIn.filter((v) => v <= SIGNAL_RULES.straight.green).length * 100) / devIn.length : null, undefined, undefined, "%"],
          ]}
          points={parts?.straight}
        />
        {devProfile?.length ? (
          <>
            <Text style={styles.axis}>{t("bar_straight")}</Text>
            <ColumnChart cols={cols} {...xr} xLabel={mmLabel} />
            <Legend
              items={[
                [SIGNAL_COLORS.green, t("bar_straightGreen", { mm: SIGNAL_RULES.straight.green }), "box"],
                [SIGNAL_COLORS.yellow, t("bar_straightYellow", { mm: SIGNAL_RULES.straight.yellow }), "box"],
                [SIGNAL_COLORS.red, t("bar_straightRed", { mm: SIGNAL_RULES.straight.yellow }), "box"],
              ]}
            />
            <Text style={styles.axis}>{t("chart_devY")}</Text>
            <LineChart
              {...xr}
              {...vl}
              height={150}
              series={[{ points: devProfile, color: C.center }]}
              bands={ends}
              ybands={[{ y0: -SIGNAL_RULES.straight.green, y1: SIGNAL_RULES.straight.green, color: "rgba(34,197,94,0.10)" }]}
              hlines={[{ y: 0, color: C.base }]}
              markers={(() => {
                const p = bead.straightness.max_dev_pos_mm;
                if (p == null) return [];
                const hit = devProfile.reduce((a, b) => (Math.abs(b[0] - p) < Math.abs(a[0] - p) ? b : a));
                return [{ x: hit[0], y: hit[1], color: C.dev }];
              })()}
              yMin={Math.min(-1.5, ...devProfile.map((q) => q[1] * 1.15))}
              yMax={Math.max(1.5, ...devProfile.map((q) => q[1] * 1.15))}
              xLabel={mmLabel}
            />
            <Legend
              items={[
                [C.center, t("legend_center"), "line"],
                [C.base, t(pipe ? "legend_baselineCurve" : "legend_baseline"), "line"],
                [C.dev, t("legend_maxDev")],
                ["rgba(34,197,94,0.35)", t("chart_greenZone", { mm: SIGNAL_RULES.straight.green }), "box"],
                [GRAY, t(pipe ? "legend_excludedPipe" : "legend_excluded"), "box"],
              ]}
            />
          </>
        ) : (
          <Text style={styles.empty}>{t("chart_noStraightData")}</Text>
        )}
      </>
    );
  } else if (cur === "height" && height) {
    const lines = height.status === "ok" ? height.lines ?? [] : [];
    if (!lines.length) {
      body = (
        <View style={{ gap: space.sm, paddingVertical: space.sm }}>
          <Text style={styles.warn}>{t(`laser_status_${height.status}`, { defaultValue: t("laser_status_unclear") })}</Text>
          {height.status !== "no_laser" ? <Text style={styles.note}>{t("laser_guide3")}</Text> : null}
        </View>
      );
    } else {
      const limits = hp?.limits_mm;
      const half = Math.max(2.5, Math.min(6, (L / Math.max(lines.length, 1)) * 0.3));
      const cols = lines.map((l, i) => ({
        x0: l.pos_mm - half,
        x1: l.pos_mm + half,
        y: l.h_mm,
        limit: limits?.[i],
        color: limits?.[i] != null && l.h_mm > limits[i] ? colors.danger : C.height,
        label: f1(l.h_mm),
      }));
      const pts = lines.map((l) => [l.pos_mm, l.h_mm] as [number, number]);
      const lim = limits ? lines.map((l, i) => [l.pos_mm, limits[i]] as [number, number]) : [];
      const warp = height.warp_deg;
      const shape = height.shape;   // 2단계 형상 (참고값, 점수에 안 들어감)
      body = (
        <>
          <Stats
            items={[
              [t("laser_mean"), height.mean_mm ?? null],
              [t("laser_max"), height.max_mm ?? null],
              [t("laser_min"), height.min_mm ?? null],
            ]}
            points={hp ?? undefined}
          />
          <Text style={styles.axis}>{t("laser_chart")}</Text>
          <ColumnChart cols={cols} {...xr} xLabel={mmLabel} limitColor={C.limit} />
          {pts.length > 1 ? (
            <>
              <Text style={styles.axis}>{t("line_height")}</Text>
              <LineChart
                {...xr}
                height={150}
                series={[
                  ...(lim.length ? [{ points: lim, color: C.limit }] : []),
                  { points: pts, color: C.height, dots: true },
                ]}
                bands={ends}
                yMin={0}
                xLabel={mmLabel}
              />
            </>
          ) : null}
          <Legend
            items={[
              [C.height, t("laser_part"), "line"],
              ...(limits ? ([[C.limit, t("laser_limitLegend"), "dash"]] as LegendItem[]) : []),
            ]}
          />
          {hp ? <Text style={styles.note}>{t("laser_scoreNote", { ok: hp.lines_ok, n: hp.lines, spread: f1(hp.spread_mm) })}</Text> : null}
          <Text style={styles.note}>{t("laser_markerSkip")}</Text>
          <Text style={styles.note}>{t("laser_gauge", { mm: f1(height.gauge_mean_mm) })}</Text>
          {warp && (warp.left != null || warp.right != null) ? (
            <Text style={styles.note}>{t("laser_warp", { l: f1(warp.left == null ? null : Math.abs(warp.left)), r: f1(warp.right == null ? null : Math.abs(warp.right)) })}</Text>
          ) : null}
          <Text style={styles.note}>{t("laser_blockUsed", { mm: height.block_mm })}</Text>
          {shape && (shape.misalign_mm != null || shape.distortion_deg != null || shape.toe_deg) ? (
            <View style={styles.shapeBox}>
              <Text style={styles.shapeTitle}>{t("shape_title")}</Text>
              {shape.misalign_mm != null ? <Text style={styles.shapeRow}>{t("shape_misalign", { mm: f1(shape.misalign_mm) })}</Text> : null}
              {shape.distortion_deg != null ? (
                <Text style={styles.shapeRow}>
                  {t("shape_distortion", { deg: f1(Math.abs(shape.distortion_deg)), w: shape.plate_w_mm ?? 150, lift: f1(shape.lift_mm) })}
                </Text>
              ) : null}
              {shape.toe_deg && (shape.toe_deg.left != null || shape.toe_deg.right != null) ? (
                <Text style={styles.shapeRow}>{t("shape_toe", { l: f1(shape.toe_deg.left), r: f1(shape.toe_deg.right) })}</Text>
              ) : null}
              <Text style={styles.note}>{t("shape_note", { n: shape.lines })}</Text>
            </View>
          ) : null}
        </>
      );
    }
  } else {
    body = <SignalPanel result={result} height={hp} fillet={!!fillet} />;
  }

  return (
    <Card>
      <Chips<Tab> options={tabs} value={cur} onChange={setTab} />
      {body}
      {layout && checkUrl && cur !== "signal" && cur !== "fshape" ? (
        <>
          <AlignedImage uri={checkUrl} layout={layout} guides={cur === "height" || cur === "fsize" ? [] : guides} />
          {/* 사진 색 설명: 이 탭에 필요한 색만 (따로 있던 '그림 색 설명' 칸 대신) */}
          <Legend
            items={[
              [IMG.outline, t("legend_outline")],
              ...((cur === "width"
                ? [[IMG.min, t("legend_minPos")], [IMG.max, t("legend_maxPos")]]
                : cur === "straight"
                  ? [[IMG.center, t("legend_center")], [IMG.baseline, t(pipe ? "legend_baselineCurve" : "legend_baseline")], [IMG.maxDev, t("legend_maxDev")]]
                  : []) as LegendItem[]),
              ...((result.defects?.length ? [[IMG.defect, t("legend_defect")]] : []) as LegendItem[]),
              [IMG.excluded, t(pipe ? "legend_excludedPipe" : "legend_excluded"), "box"],
            ]}
          />
        </>
      ) : null}
    </Card>
  );
}

/** 숫자 3칸 (평균·가장 큰·가장 작은) + 오른쪽 위 점수 */
function Stats({ items, points }: { items: [string, number | null | undefined, string?, string?, string?][]; points?: { points: number; max: number } }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: 6 }}>
      {points ? (
        <Text style={styles.pts}>
          {t("stat_points")} <Text style={styles.ptsVal}>{points.points}</Text>
          <Text style={styles.ptsMax}>/{points.max}</Text>
        </Text>
      ) : null}
      <View style={styles.stats}>
        {items.map(([label, v, color, sub, unit], i) => (
          <View key={label} style={styles.stat}>
            <View style={styles.statHead}>
              {color ? <View style={[styles.swatch, { backgroundColor: color }]} /> : null}
              <Text style={styles.statLabel} numberOfLines={2}>{label}</Text>
            </View>
            <Text style={[styles.statVal, i === 0 && { fontSize: 20 }]}>
              {unit === "%" ? (v == null ? "—" : Math.round(v)) : f1(v)}
              <Text style={styles.statUnit}> {unit ?? "mm"}</Text>
            </Text>
            {sub ? <Text style={styles.statSub}>{sub}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

/** 그래프와 같은 가로 범위로 맞춘 확인 그림. 그래프 그림 영역(PAD.l ~ 오른쪽 PAD.r)과 정확히 겹친다 */
function AlignedImage({ uri, layout, guides }: { uri: string; layout: CheckLayout; guides: VLine[] }) {
  const { t } = useTranslation();
  const [w, setW] = useState(0);
  const [zoom, setZoom] = useState(false);
  const h = w > 0 ? (w * layout.height) / layout.width : 0;
  const span = layout.x_end_mm - layout.x_start_mm;
  return (
    <View>
      <Text style={styles.axis}>{t("chart_alignedImage")}</Text>
      <Pressable
        onPress={() => setZoom(true)}
        style={{ marginLeft: PAD.l, marginRight: PAD.r }}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
      >
        {w > 0 ? (
          <View style={{ width: w, height: h }}>
            <Image source={{ uri }} style={{ width: w, height: h }} contentFit="fill" />
            <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
              {guides.map((g, i) => {
                const x = ((g.x - layout.x_start_mm) / span) * w;
                return <Line key={i} x1={x} x2={x} y1={0} y2={h} stroke={g.color} strokeWidth={1} strokeDasharray="3,3" />;
              })}
            </Svg>
          </View>
        ) : null}
      </Pressable>
      <Text style={styles.zoomHint}>{t("result_tapToZoom")}</Text>
      <ZoomImage uri={uri} visible={zoom} onClose={() => setZoom(false)} />
    </View>
  );
}

function SignalPanel({ result, height, fillet }: { result: EngineResult; height?: HeightPart | null; fillet?: boolean }) {
  const { t } = useTranslation();
  const b = result.bead!;
  const defects = result.defects ?? [];
  const range = b.width.max_mm - b.width.min_mm;
  const R = SIGNAL_RULES;
  return (
    <View style={{ gap: space.md }}>
      {fillet ? null : (
        <SignalRow
          signal={widthSignal(b.width.min_mm, b.width.max_mm)}
          title={t("signal_width")}
          value={`${range.toFixed(1)} mm`}
          rule={t("signal_widthRule", { g: R.widthRange.green, y: R.widthRange.yellow })}
        />
      )}
      <SignalRow
        signal={straightSignal(b.straightness.max_dev_mm)}
        title={t("signal_straight")}
        value={`${b.straightness.max_dev_mm.toFixed(1)} mm`}
        rule={t("signal_straightRule", { g: R.straight.green, y: R.straight.yellow })}
      />
      {height ? (
        <SignalRow
          signal={height.lines_ok / height.lines >= 0.9 ? "green" : height.lines_ok / height.lines >= 0.6 ? "yellow" : "red"}
          title={t("signal_height")}
          value={`${height.mean_mm.toFixed(1)} mm`}
          detail={t("laser_partSub", { mm: height.mean_mm.toFixed(1), ok: height.lines_ok, n: height.lines })}
          rule={t("signal_heightRule")}
        />
      ) : null}
      <SignalRow
        signal={defectSignal(defects.map((d) => d.type))}
        title={t("signal_defects")}
        value={t("signal_count", { count: defects.length })}
        detail={defects.length ? defects.map((d) => defectName(d.type)).join(", ") : undefined}
        rule={t("signal_defectRule")}
      />
      <Text style={styles.note}>{t("signal_note")}</Text>
    </View>
  );
}

export function SignalDot({ signal, size = 14 }: { signal: Signal | null; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: signal ? SIGNAL_COLORS[signal] : colors.faint,
      }}
    />
  );
}

function SignalRow({ signal, title, value, rule, detail }: { signal: Signal | null; title: string; value: string; rule: string; detail?: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.sigRow}>
      <SignalDot signal={signal} size={28} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.sigHead}>
          <Text style={styles.sigTitle}>{title}</Text>
          <Text style={[styles.sigValue, signal && { color: SIGNAL_COLORS[signal] }]}>
            {value}
            {signal ? `  ${t(`signal_${signal}`)}` : ""}
          </Text>
        </View>
        {detail ? <Text style={styles.sigDetail}>{detail}</Text> : null}
        <Text style={styles.sigRule}>{rule}</Text>
      </View>
    </View>
  );
}

/** 범례 한 줄: [색, 이름, 모양]. 모양: dot 점(기본) · line 실선 · dash 가로 점선 · vdash 세로 점선 · box 배경 */
type LegendItem = [string, string, ("dot" | "line" | "dash" | "vdash" | "box")?];

function Swatch({ color, kind = "dot" }: { color: string; kind?: LegendItem[2] }) {
  if (kind === "line") return <View style={{ width: 16, height: 3, borderRadius: 2, backgroundColor: color }} />;
  if (kind === "dash")
    return (
      <View style={{ flexDirection: "row", gap: 2 }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ width: 4, height: 2, backgroundColor: color }} />
        ))}
      </View>
    );
  if (kind === "vdash")
    return (
      <View style={{ gap: 2, width: 10, alignItems: "center" }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ width: 2, height: 3, backgroundColor: color }} />
        ))}
      </View>
    );
  if (kind === "box") return <View style={{ width: 14, height: 10, borderRadius: 2, backgroundColor: color }} />;
  return <View style={[styles.swatch, { backgroundColor: color }]} />;
}

function Legend({ items }: { items: LegendItem[] }) {
  return (
    <View style={styles.legend}>
      {items.map(([c, label, kind]) => (
        <View key={label} style={styles.legendItem}>
          <Swatch color={c} kind={kind} />
          <Text style={styles.legendText}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** 4단계 참고값: 물결 간격 · 양 끝 폭 (점수에 안 들어감, 박사 2026-12-20) */
function BeadExtraBox({ x }: { x: NonNullable<EngineResult["bead_extra"]> }) {
  const { t } = useTranslation();
  const r = x.ripple;
  const e = x.ends;
  const endRow = (key: "marker_end" | "far_end", label: string) => {
    const v = e?.[key];
    if (!v) return null;
    const pct = Math.round(v.ratio * 100);
    const k = v.status === "narrow" ? "bx_endNarrow" : v.status === "wide" ? "bx_endWide" : "bx_endOk";
    return (
      <View key={key}>
        <Text style={v.status === "ok" ? styles.shapeRow : styles.shapeWarn}>{t(k, { side: label, w: f1(v.width_mm), pct })}</Text>
        {v.defects ? <Text style={styles.shapeWarn}>{t("bx_endDefects", { side: label, n: v.defects })}</Text> : null}
      </View>
    );
  };
  if (!r && !e) return null;
  return (
    <View style={styles.shapeBox}>
      <Text style={styles.shapeTitle}>{t("bx_title")}</Text>
      {r?.status === "ok" ? (
        <>
          <Text style={styles.shapeRow}>{t("bx_spacing", { mm: f1(r.spacing_mm), min: f1(r.spacing_min_mm), max: f1(r.spacing_max_mm) })}</Text>
          <Text style={r.even ? styles.shapeRow : styles.shapeWarn}>{t(r.even ? "bx_even" : "bx_uneven", { pct: f1(r.spread_percent) })}</Text>
        </>
      ) : r ? (
        <Text style={styles.note}>{t("bx_unclear")}</Text>
      ) : null}
      {endRow("marker_end", t("bx_markerEnd"))}
      {endRow("far_end", t("bx_farEnd"))}
      <Text style={styles.note}>{t("bx_note")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  shapeWarn: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  axis: { color: colors.muted, fontSize: 13 },
  zoomHint: { color: colors.faint, fontSize: 13, textAlign: "center", marginTop: 4 },
  empty: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingVertical: space.lg, textAlign: "center" },
  note: { color: colors.faint, fontSize: 13 },
  shapeBox: { gap: 4, marginTop: space.sm, padding: space.sm, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  shapeTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  shapeRow: { color: colors.text, fontSize: 14, lineHeight: 20 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: "#555" },
  legendText: { color: colors.muted, fontSize: 13 },
  sigRow: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  sigHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  sigTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  sigValue: { color: colors.text, fontSize: 14, fontWeight: "700" },
  sigDetail: { color: colors.muted, fontSize: 13 },
  sigRule: { color: colors.faint, fontSize: 13, lineHeight: 15 },
  warn: { color: colors.warning, fontSize: 15, lineHeight: 22, fontWeight: "700" },
  pts: { color: colors.muted, fontSize: 13, textAlign: "right" },
  ptsVal: { color: colors.text, fontSize: 17, fontWeight: "800" },
  ptsMax: { color: colors.muted, fontSize: 13 },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, backgroundColor: colors.cardAlt, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 8, gap: 2 },
  statHead: { flexDirection: "row", alignItems: "center", gap: 4 },
  statLabel: { color: colors.muted, fontSize: 12, flexShrink: 1 },
  statVal: { color: colors.text, fontSize: 17, fontWeight: "800" },
  statUnit: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  statSub: { color: colors.faint, fontSize: 11 },
});
