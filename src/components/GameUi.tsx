import Ionicons from "@expo/vector-icons/Ionicons";
import { Image, View, type ViewStyle } from "react-native";

import { YARD_ICONS } from "@/game/yardIcons";
import { artName, BUILDING_COLOR, RES_COLOR } from "@/screens/GameMap";

/**
 * 웰디의 조선소 화면 공통 모양 (단추·창·작은 그림).
 * - 단추: 아래쪽이 두꺼운 테두리(눌리는 느낌의 턱) + 밝은 윗테두리
 * - 자원: 색 네모 대신 색 동그라미 안의 그림
 * - 건물: 색 네모 대신 지도와 같은 건물 그림
 */
export const UI = {
  /** 지도 위에 떠 있는 단추·칩 바탕 */
  hud: "#17324FF2",
  hudEdge: "#7FB2E6",
  hudLip: "#081726",
  hot: "#F08A24",
  hotEdge: "#FFD9A0",
  hotLip: "#9A4E0C",
  panel: "#0F1D30F7",
  panelEdge: "#4F7FB5",
  gold: "#FFD166",
};

/** 지도 위 단추 공통 (턱 있는 네모) */
export const hudBtn: ViewStyle = {
  backgroundColor: UI.hud, borderWidth: 1.5, borderColor: UI.hudEdge, borderBottomWidth: 3.5, borderBottomColor: UI.hudLip,
};
export const hotBtn: ViewStyle = { backgroundColor: UI.hot, borderColor: UI.hotEdge, borderBottomColor: UI.hotLip };
/** 창 공통 (두꺼운 파란 테두리 + 그림자) */
export const panelBox: ViewStyle = {
  backgroundColor: UI.panel, borderWidth: 2, borderColor: UI.panelEdge, borderRadius: 16,
  shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8,
};

export type ResKind = keyof typeof RES_COLOR;
const RES_ICON: Record<ResKind, React.ComponentProps<typeof Ionicons>["name"]> = {
  steel: "layers", rods: "flash", tech: "bulb", passes: "ticket", fame: "trophy",
};
const RES_EDGE: Record<ResKind, string> = { steel: "#5B6F84", rods: "#A86A00", tech: "#1F7FA3", passes: "#9A2C63", fame: "#B8860B" };

/** 색 → 자원 종류 (예전 색 점을 쓰던 곳에서) */
export function resOfColor(color: string): ResKind | null {
  const k = (Object.keys(RES_COLOR) as ResKind[]).find((x) => RES_COLOR[x] === color);
  return k ?? null;
}

/** 자원 그림: 강판 = 겹친 판, 용접봉 = 불꽃, 기술 포인트 = 전구, 즉시 완료권 = 표, 명성 = 우승컵 */
export function ResIcon({ kind, size = 14 }: { kind: ResKind; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: RES_COLOR[kind], borderWidth: Math.max(1, size * 0.09), borderColor: RES_EDGE[kind], alignItems: "center", justifyContent: "center" }}>
      <Ionicons name={RES_ICON[kind]} size={size * 0.62} color={kind === "fame" || kind === "rods" ? "#4A2E00" : "#fff"} />
    </View>
  );
}

/** 건물 작은 그림 (지도와 같은 그림). 그림이 없는 건물은 색 네모 */
export function BuildingIcon({ type, level = 1, size = 38 }: { type: string; level?: number; size?: number }) {
  const meta = type === "dock" ? "dock_base" : artName({ type, level: Math.max(1, level), w: 1, h: 1 });
  const src = meta ? YARD_ICONS[meta] : undefined;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.22, backgroundColor: src ? "#BFE3F7" : BUILDING_COLOR[type] ?? "#999", borderWidth: 1.5, borderColor: "#FFFFFF66", overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
      {src ? <Image source={src} style={{ width: size - 4, height: size - 4 }} resizeMode="contain" /> : null}
    </View>
  );
}
