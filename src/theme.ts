import { createContext, useContext } from "react";

import { installFontScale } from "@/lib/fontScale";

// 글자 크게 보기: theme 을 쓰는 파일들이 스타일을 만들기 전에 먼저 설치
installFontScale();

/**
 * 앱 색 (밝은 화면, 박사 결정 2026-11-29).
 * - primary(주황) = 한 화면에 하나뿐인 주 단추·선택 표시
 * - success·warning·danger = 점수·판정과 위험 단추에만
 * - header(남색) = 맨 위 제목 띠
 */
export const colors = {
  bg: "#F3F5F9",
  card: "#FFFFFF",
  cardAlt: "#EEF1F6",
  border: "#E1E5EC",
  primary: "#F57C00",
  /** 흰 바탕 위 작은 주황 글자 (글자가 잘 보이도록 조금 진하게) */
  primaryText: "#C25E00",
  primaryDim: "#FFF1E3",
  /** 주황·남색·빨강 바탕 위 글자 */
  onPrimary: "#FFFFFF",
  text: "#18213A",
  muted: "#5F6880",
  faint: "#8A93A6",
  success: "#178A45",
  successDim: "#E6F5EC",
  warning: "#B97800",
  warningDim: "#FFF5DC",
  danger: "#D33A2F",
  dangerDim: "#FDECEA",
  header: "#1E2A4A",
  headerText: "#FFFFFF",
  /** 사진 위에 겹치는 어두운 막 */
  overlay: "rgba(10,14,26,0.6)",
  /** 보조 단추 바탕·테두리 */
  secondaryBg: "#FFFFFF",
  secondaryBorder: "#D5DAE3",
  secondaryIcon: "#F57C00",
};

export type Palette = typeof colors;

/** 조선소 게임 화면 색 (어두운 남색 판넬, 게임 그림과 맞춤). 게임 화면 안에서만 쓴다. */
export const gameColors: Palette = {
  bg: "#0A0E1A",
  card: "#141A2B",
  cardAlt: "#1B2236",
  border: "#232B40",
  primary: "#FF8A1F",
  primaryText: "#FF8A1F",
  primaryDim: "#3A2610",
  onPrimary: "#FFFFFF",
  text: "#FFFFFF",
  muted: "#9AA4B2",
  faint: "#5B6475",
  success: "#22C55E",
  successDim: "#0F2A1A",
  warning: "#F59E0B",
  warningDim: "#2A2210",
  danger: "#EF4444",
  dangerDim: "#2A1212",
  header: "#0A0E1A",
  headerText: "#FFFFFF",
  overlay: "rgba(0,0,0,0.6)",
  secondaryBg: "#1B2236",
  secondaryBorder: "#1B2236",
  secondaryIcon: "#FFFFFF",
};

/** 공통 부품(단추·카드 등)이 어떤 색 묶음을 쓸지. 게임 화면은 gameColors 를 넣는다. */
export const PaletteContext = createContext<Palette>(colors);
export const usePalette = () => useContext(PaletteContext);

export const radius = { sm: 8, md: 12, lg: 16 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

/** 글자 크기 5단계 (13 아래로는 쓰지 않는다. 게임 화면 안 작은 숫자는 예외) */
export const font = { hero: 24, title: 18, body: 16, sub: 14, min: 13 };

/** 점수 색: 85점 이상 초록, 70~84 노랑, 70 미만 빨강 (모든 화면 같은 기준) */
export function scoreColor(score: number | null | undefined, c: Palette = colors) {
  if (score == null) return c.muted;
  return score >= 85 ? c.success : score >= 70 ? c.warning : c.danger;
}
