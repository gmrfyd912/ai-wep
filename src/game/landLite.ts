import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * 관리자용 가볍게 보기 (박사 2026-12-20 "만들어", 공격하면 앱이 꺼지는 원인 찾기용).
 * 하나씩 끄고 시험해서, 어느 것을 끄면 안 꺼지는지 찾는다. 폰에만 저장, 그림에만 영향 (싸움 계산은 그대로).
 */
export const LITE_KEYS = ["noDock", "noTrees", "noWake", "noFx", "noStrike", "noUnder", "noSpokes", "simpleCrew", "smallMap"] as const;
export type LiteKey = (typeof LITE_KEYS)[number];
export type LandLite = Record<LiteKey, boolean>;

const KEY = "aiwep_land_lite_v1";
let lite: LandLite = { noDock: false, noTrees: false, noWake: false, noFx: false, noStrike: false, noUnder: false, noSpokes: false, simpleCrew: false, smallMap: false };
let loaded = false;

export const getLite = (): LandLite => lite;
export const liteOn = () => LITE_KEYS.filter((k) => lite[k]);

export async function loadLite(): Promise<LandLite> {
  if (!loaded) {
    loaded = true;
    try {
      const v = await AsyncStorage.getItem(KEY);
      if (v) lite = { ...lite, ...(JSON.parse(v) as Partial<LandLite>) };
    } catch { /* 없으면 기본값 */ }
  }
  return lite;
}

export function setLite(k: LiteKey, on: boolean): LandLite {
  lite = { ...lite, [k]: on };
  AsyncStorage.setItem(KEY, JSON.stringify(lite)).catch(() => undefined);
  return lite;
}
