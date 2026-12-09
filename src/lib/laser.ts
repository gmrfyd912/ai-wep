import AsyncStorage from "@react-native-async-storage/async-storage";

/** 레이저 비드 높이: 교육생이 쓰는 기준 쇳조각 두께. 한 번 적으면 바꾸기 전까지 이 휴대폰에 남는다. */
const KEY = "laser_block_mm:v1";

export const BLOCK_MIN = 1;
export const BLOCK_MAX = 20;

export async function getBlockMm(): Promise<number | null> {
  try {
    const v = Number(await AsyncStorage.getItem(KEY));
    return Number.isFinite(v) && v >= BLOCK_MIN && v <= BLOCK_MAX ? v : null;
  } catch {
    return null;
  }
}

export async function setBlockMm(v: number): Promise<void> {
  await AsyncStorage.setItem(KEY, String(v)).catch(() => null);
}

/** 입력 글자 → 두께(mm). 범위 밖이면 null */
export function parseBlockMm(s: string): number | null {
  const v = Number(s.replace(",", ".").trim());
  return Number.isFinite(v) && v >= BLOCK_MIN && v <= BLOCK_MAX ? Math.round(v * 100) / 100 : null;
}
