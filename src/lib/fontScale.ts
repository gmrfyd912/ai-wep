import AsyncStorage from "@react-native-async-storage/async-storage";
import { StyleSheet } from "react-native";

/**
 * 글자 크게 보기 (디자인 9단계, 박사 승인 2026-11-29).
 * 켜면 StyleSheet.create 로 만든 모든 글자(fontSize·lineHeight)가 한 단계(1.15배) 커진다.
 * - 스타일을 화면에 그릴 때 꺼내 쓰는 순간 크기를 계산하므로(getter), 앱을 다시 켜지 않아도 바뀐다.
 * - 게임 화면(웰디의 조선소)은 그림과 칸 크기가 정해져 있어 fixedStyles 로 만들어 그대로 둔다.
 * - 이 파일은 theme.ts 맨 위에서 불러오므로, theme 을 쓰는 모든 파일보다 먼저 실행된다.
 */
export const BIG_SCALE = 1.15;
const KEY = "aiwep.bigText";

let scale = 1;
const listeners = new Set<() => void>();

export const fontScale = () => scale;
export const isBigText = () => scale > 1;

export async function loadFontScale() {
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  scale = v === "on" ? BIG_SCALE : 1;
}

export async function setBigText(on: boolean) {
  scale = on ? BIG_SCALE : 1;
  await AsyncStorage.setItem(KEY, on ? "on" : "off").catch(() => null);
  listeners.forEach((f) => f());
}

/** 글자 크기가 바뀌면 불림 (맨 위 화면이 다시 그리도록) */
export function onFontScale(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

type AnyStyle = Record<string, unknown>;
const scaleOne = (s: AnyStyle): AnyStyle => {
  if (!s || typeof s !== "object") return s;
  const out: AnyStyle = { ...s };
  if (typeof s.fontSize === "number") out.fontSize = Math.round(s.fontSize * scale);
  if (typeof s.lineHeight === "number") out.lineHeight = Math.round(s.lineHeight * scale);
  return out;
};

const rawCreate = StyleSheet.create.bind(StyleSheet);

/** 글자 크게 보기에 따라 커지지 않는 스타일 (게임 화면용) */
export const fixedStyles = rawCreate as typeof StyleSheet.create;

let patched = false;
export function installFontScale() {
  if (patched) return;
  patched = true;
  (StyleSheet as { create: unknown }).create = <T extends Record<string, AnyStyle>>(styles: T): T => {
    const base = rawCreate(styles) as Record<string, AnyStyle>;
    const out = {} as Record<string, AnyStyle>;
    const cache: Record<string, { s: number; v: AnyStyle }> = {};
    for (const k of Object.keys(base)) {
      const hasText = typeof base[k]?.fontSize === "number" || typeof base[k]?.lineHeight === "number";
      if (!hasText) {
        out[k] = base[k];
        continue;
      }
      Object.defineProperty(out, k, {
        enumerable: true,
        get() {
          if (scale === 1) return base[k];
          const c = cache[k];
          if (c && c.s === scale) return c.v;
          const v = scaleOne(base[k]);
          cache[k] = { s: scale, v };
          return v;
        },
      });
    }
    return out as T;
  };
}
