import { useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";

import { colors, scoreColor } from "@/theme";

/** 최근 점수 작은 선그래프 (점 위에 점수, 색은 점수 색 기준) */
export function ScoreSpark({ scores, height = 74 }: { scores: number[]; height?: number }) {
  const [w, setW] = useState(0);
  const h = height;
  const padX = 18;
  const top = 20;
  const bottom = 10;
  const lo = Math.min(60, ...scores);
  const hi = 100;
  const x = (i: number) => padX + (i * (w - padX * 2)) / Math.max(1, scores.length - 1);
  const y = (v: number) => top + ((hi - v) * (h - top - bottom)) / Math.max(1, hi - lo);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: h }}>
      {w > 0 ? (
        <Svg width={w} height={h}>
          <Line x1={padX} x2={w - padX} y1={y(85)} y2={y(85)} stroke={colors.border} strokeDasharray="4 4" />
          <Polyline points={scores.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={colors.header} strokeWidth={2.5} />
          {scores.map((v, i) => (
            <Circle key={i} cx={x(i)} cy={y(v)} r={5} fill={scoreColor(v)} stroke="#fff" strokeWidth={2} />
          ))}
          {scores.map((v, i) => (
            <SvgText key={`t${i}`} x={x(i)} y={y(v) - 9} fontSize={13} fontWeight="700" fontFamily={Platform.OS === "web" ? "sans-serif" : undefined} fill={colors.text} textAnchor="middle">
              {v}
            </SvgText>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

