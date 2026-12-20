import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { GAME_BUILD } from "./build";
import { liteOn } from "./landLite";

/**
 * 꺼지기 직전 단계 기록 (박사 2026-12-20 "만들어"): 공격하는 동안 지금 단계를 폰에 계속 적어 두고,
 * 끝까지 가면 지움. 앱이 중간에 꺼지면 기록이 남아 있어 다음에 열 때 "지난 공격은 ○○ 단계에서 멈췄어요"로 보여 줌.
 */
export type TrailStep = "launch" | "start" | "dock" | "map" | "drop" | "send" | "recv";
export type Trail = { step: TrailStep; n: number; build: string; os: string; at: number; lite: string[]; crews: number; err?: string };

const KEY = "aiwep_land_trail_v1";
let last = "";

let cur: Trail | null = null;

export function markTrail(step: TrailStep, n = 0, crews = 0) {
  const sig = `${step}:${n}:${crews}`;
  if (sig === last) return;
  last = sig;
  cur = { step, n, build: GAME_BUILD, os: `${Platform.OS} ${String(Platform.Version)}`, at: Date.now(), lite: liteOn(), crews, err: cur?.err };
  AsyncStorage.setItem(KEY, JSON.stringify(cur)).catch(() => undefined);
}

/** 오류 내용을 기록에 붙임 (공격 중이 아니어도 남김). 지금 화면에 보여 줄 곳이 있으면 알려 줌 */
const errWatch = new Set<(msg: string) => void>();
export function recordError(e: unknown, where: string) {
  const msg = `[${where}] ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`.slice(0, 600);
  const base: Trail = cur ?? { step: "start", n: 0, build: GAME_BUILD, os: `${Platform.OS} ${String(Platform.Version)}`, at: Date.now(), lite: liteOn(), crews: 0 };
  cur = { ...base, at: Date.now(), err: msg };
  AsyncStorage.setItem(KEY, JSON.stringify(cur)).catch(() => undefined);
  errWatch.forEach((f) => f(msg));
}
export function onError(f: (msg: string) => void) { errWatch.add(f); return () => { errWatch.delete(f); }; }

/** 앱 전체 오류 기록 (박사 2026-12-20 land13): 어디서 난 오류든 적어 두고, 원래 처리는 그대로 */
let installed = false;
export function installErrorRecorder() {
  if (installed) return;
  installed = true;
  const EU = (globalThis as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (f: (e: unknown, fatal?: boolean) => void) => void } }).ErrorUtils;
  if (!EU) return;
  const prev = EU.getGlobalHandler();
  EU.setGlobalHandler((e, fatal) => {
    try { recordError(e, fatal ? "fatal" : "js"); } catch { /* 기록 실패는 무시 */ }
    prev(e, fatal);
  });
}

export function clearTrail() {
  last = "";
  cur = null;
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
