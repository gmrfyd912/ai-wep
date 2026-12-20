import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { GAME_BUILD } from "./build";
import { liteOn } from "./landLite";

/**
 * 꺼지기 직전 단계 기록 (박사 2026-12-20 "만들어"): 공격하는 동안 지금 단계를 폰에 계속 적어 두고,
 * 끝까지 가면 지움. 앱이 중간에 꺼지면 기록이 남아 있어 다음에 열 때 "지난 공격은 ○○ 단계에서 멈췄어요"로 보여 줌.
 */
export type TrailStep = "launch" | "start" | "dock" | "map" | "drop" | "send" | "recv";
export type Trail = { step: TrailStep; n: number; build: string; os: string; at: number; lite: string[]; crews: number };

const KEY = "aiwep_land_trail_v1";
let last = "";

export function markTrail(step: TrailStep, n = 0, crews = 0) {
  const sig = `${step}:${n}:${crews}`;
  if (sig === last) return;
  last = sig;
  const v: Trail = { step, n, build: GAME_BUILD, os: `${Platform.OS} ${String(Platform.Version)}`, at: Date.now(), lite: liteOn(), crews };
  AsyncStorage.setItem(KEY, JSON.stringify(v)).catch(() => undefined);
}

export function clearTrail() {
  last = "";
  AsyncStorage.removeItem(KEY).catch(() => undefined);
}

export async function readTrail(): Promise<Trail | null> {
  try {
    const v = await AsyncStorage.getItem(KEY);
    return v ? (JSON.parse(v) as Trail) : null;
  } catch {
    return null;
  }
}
