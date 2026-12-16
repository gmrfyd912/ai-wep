import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from "react-native-svg";
import { useTranslation } from "react-i18next";

import { colors, font, radius, space } from "@/theme";

export type ShotKind = "plate" | "pipe" | "fillet";

const STEEL = "#B8C0CC";
const STEEL_DARK = "#8D96A5";
const BEAD = "#F57C00";
const CAM = "#1E2A4A";

/** 아루코 마커 (흑백 네모) */
function Marker({ x, y, s = 12 }: { x: number; y: number; s?: number }) {
  const c = s / 4;
  return (
    <G>
      <Rect x={x} y={y} width={s} height={s} fill="#111" />
      <Rect x={x + c} y={y + c} width={c} height={c} fill="#fff" />
      <Rect x={x + c * 2} y={y + c * 2} width={c} height={c} fill="#fff" />
    </G>
  );
}

/** 카메라 (위에서 내려다봄): 몸통 + 렌즈 */
function Camera({ x, y, rot = 0 }: { x: number; y: number; rot?: number }) {
  return (
    <G transform={`translate(${x} ${y}) rotate(${rot})`}>
      <Rect x={-11} y={-7} width={22} height={14} rx={3} fill={CAM} />
      <Rect x={-5} y={-10} width={8} height={4} rx={1} fill={CAM} />
      <Circle cx={0} cy={0} r={4.2} fill="#9CC7FF" stroke="#fff" strokeWidth={1.5} />
    </G>
  );
}

/** 촬영 그림 3가지 (그림 파일 없이 코드로 그림). 사진 1장, 마커는 비드 옆 */
function Art({ kind }: { kind: ShotKind }) {
  if (kind === "plate") {
    return (
      <Svg width="100%" height="100%" viewBox="0 0 100 80">
        <Camera x={50} y={12} />
        <Line x1={50} y1={22} x2={50} y2={42} stroke={CAM} strokeWidth={1.5} strokeDasharray="3 3" />
        <Path d="M46 38l4 5 4-5" fill="none" stroke={CAM} strokeWidth={1.5} />
        <Path d="M20 50 L80 50 L90 70 L10 70 Z" fill={STEEL} stroke={STEEL_DARK} />
        <Path d="M22 61 L78 61" stroke={BEAD} strokeWidth={5} strokeLinecap="round" />
        <Marker x={60} y={64.5} s={8} />
      </Svg>
    );
  }
  if (kind === "pipe") {
    return (
      <Svg width="100%" height="100%" viewBox="0 0 100 80">
        <Camera x={50} y={12} />
        <Line x1={50} y1={22} x2={50} y2={40} stroke={CAM} strokeWidth={1.5} strokeDasharray="3 3" />
        <Path d="M46 36l4 5 4-5" fill="none" stroke={CAM} strokeWidth={1.5} />
        <Rect x={12} y={46} width={76} height={24} fill={STEEL} stroke={STEEL_DARK} />
        <Ellipse cx={12} cy={58} rx={4} ry={12} fill={STEEL_DARK} />
        <Path d="M50 46 L50 70" stroke={BEAD} strokeWidth={5} strokeLinecap="round" />
        <Marker x={57} y={52} s={9} />
      </Svg>
    );
  }
  // 필렛: 옆에서 본 모습 (바닥 판 + 세운 판, 모서리에 비드). 카메라는 비스듬히 20~45°
  return (
    <Svg width="100%" height="100%" viewBox="0 0 100 80">
      <Camera x={80} y={18} rot={-35} />
      <Line x1={74} y1={27} x2={46} y2={55} stroke={CAM} strokeWidth={1.5} strokeDasharray="3 3" />
      <Rect x={10} y={62} width={80} height={8} fill={STEEL} stroke={STEEL_DARK} />
      <Rect x={26} y={24} width={8} height={38} fill="#C9D0DA" stroke={STEEL_DARK} />
      <Path d="M34 62 L34 52 Q36 60 45 62 Z" fill={BEAD} />
      <Marker x={58} y={56} s={6} />
      <Marker x={27} y={36} s={6} />
      <Path d="M62 40 A26 26 0 0 1 70 62" fill="none" stroke={STEEL_DARK} strokeWidth={1} />
    </Svg>
  );
}

/** 사진 분석 ①: 촬영 그림 3장. 지금 고른 종류(평판·배관·필렛)를 주황 테두리로 */
/** warnKeys: 꼭 지켜야 하는 촬영 안내 (빨간색). 평판 필렛: 1배 카메라 · 레이저 끊김 없이 · 원본 사진 (박사 2026-12-17) */
export function ShotGuide({ current, onPick, tipKey, warnKeys }: { current: ShotKind; onPick?: (k: ShotKind) => void; tipKey?: string; warnKeys?: string[] }) {
  const { t } = useTranslation();
  const kinds: ShotKind[] = ["plate", "pipe", "fillet"];
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.row}>
        {kinds.map((k) => {
          const on = k === current;
          return (
            <Pressable key={k} onPress={() => onPick?.(k)} style={[styles.item, on && styles.itemOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <View style={styles.art}>
                <Art kind={k} />
              </View>
              <Text style={[styles.name, on && { color: colors.primaryText }]}>{t(`shot_${k}`)}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.tip}>{t(tipKey ?? `shot_${current}Tip`)}</Text>
      {(warnKeys ?? []).map((k) => (
        <Text key={k} style={styles.warn}>
          {"• "}
          {t(k)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm },
  item: { flex: 1, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.cardAlt, padding: 4, alignItems: "center" },
  itemOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  art: { width: "100%", aspectRatio: 1.25 },
  name: { color: colors.muted, fontSize: font.min, fontWeight: "700", marginTop: 2, textAlign: "center" },
  tip: { color: colors.text, fontSize: font.sub, lineHeight: 20 },
  warn: { color: colors.danger, fontSize: font.sub, lineHeight: 20, fontWeight: "700" },
});
