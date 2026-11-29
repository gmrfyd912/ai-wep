/**
 * 설치용 앱 업데이트 (설치용 앱 1단계, 박사 승인 2026-11-29)
 *
 * 1) 화면·기능 수정: EAS Update. 앱을 켤 때·다시 열 때 몰래 받아 두고 "새 버전이 준비됐어요 [지금 적용]" 띠.
 *    안 눌러도 다음에 켤 때 적용된다. 통로(channel)는 production(모두) / preview(박사 확인용) 두 개.
 * 2) 앱을 새로 깔아야 하는 변경: 서버 /app/version 의 설치본 번호와 비교.
 *    내 설치본 < min_build → "새 앱을 설치해 주세요"(막음), < latest_build → 닫을 수 있는 안내.
 *
 * Expo Go·웹·개발 모드에서는 설치본 번호가 없어서(null) 둘 다 하지 않는다.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { Platform } from "react-native";

import { GAME_BUILD } from "@/game/build";

const PREVIEW_KEY = "aiwep.updatePreview";

/** 설치한 앱인가 (Expo Go·웹·개발 모드가 아님) */
export const IS_INSTALLED: boolean =
  Platform.OS !== "web" && Constants.executionEnvironment !== "storeClient" && !__DEV__;

/** 설치본 번호 (안드로이드 versionCode). 설치한 앱이 아니면 null */
export const APP_BUILD: number | null = (() => {
  if (!IS_INSTALLED) return null;
  const n = Number(Application.nativeBuildVersion);
  return Number.isFinite(n) && n > 0 ? n : null;
})();

/** 앱 버전 (app.json version). 앱을 새로 깔아야 하는 변경 때만 올린다 */
export const APP_VERSION: string = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "";

/** 화면 맨 아래 ver 문구: "ver 1129-full · 앱 1.0.0 (설치본 3)" — 설치한 앱이 아니면 지금처럼 "ver 1129-full" */
export function verLabel(t: (k: "ver_build", o: { v: string; b: number }) => string): string {
  const base = `ver ${GAME_BUILD}`;
  return APP_BUILD ? `${base} · ${t("ver_build", { v: APP_VERSION, b: APP_BUILD })}` : base;
}

/** 지금 받는 통로 */
export function currentChannel(): string | null {
  return IS_INSTALLED ? (Updates.channel ?? null) : null;
}

export async function isPreview(): Promise<boolean> {
  return (await AsyncStorage.getItem(PREVIEW_KEY)) === "1";
}

/** 박사 확인용: 미리보기 통로로 바꾸기. 다음에 앱을 켤 때부터 그 통로의 업데이트를 받는다 */
export async function setPreview(on: boolean): Promise<void> {
  await AsyncStorage.setItem(PREVIEW_KEY, on ? "1" : "0");
  applyChannel(on);
}

function applyChannel(preview: boolean) {
  if (!IS_INSTALLED || !Updates.isEnabled) return;
  try {
    Updates.setUpdateRequestHeadersOverride(preview ? { "expo-channel-name": "preview" } : null);
  } catch {
    // 지원하지 않는 설치본이면 무시 (설치본에 들어 있는 통로 그대로)
  }
}

/** 앱 시작 때 한 번: 저장해 둔 통로를 다시 적용 */
export async function restoreChannel(): Promise<void> {
  if (!IS_INSTALLED) return;
  applyChannel(await isPreview());
}

export type CheckResult = "latest" | "downloaded" | "unavailable" | "failed";

/** 새 업데이트가 있으면 받아 둔다 (적용은 reloadAsync 또는 다음 실행 때) */
export async function checkAndFetch(): Promise<CheckResult> {
  if (!IS_INSTALLED || !Updates.isEnabled) return "unavailable";
  try {
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) return "latest";
    const f = await Updates.fetchUpdateAsync();
    return f.isNew ? "downloaded" : "latest";
  } catch {
    return "failed";
  }
}

export async function applyNow(): Promise<void> {
  if (!IS_INSTALLED) return;
  await Updates.reloadAsync().catch(() => null);
}
