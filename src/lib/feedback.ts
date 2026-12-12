/**
 * 문의하기 도우미 (2026-12-12): 최근에 본 화면 기억, 글에 자동으로 붙일 정보, 문의하기가 켜져 있는지 기억.
 * 기종·OS 는 React Native 기본 값(Platform.constants)에서 읽어 새 설치본 없이 동작한다.
 */
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { getFeedbackOn, type FeedbackInfo, type FeedbackTr } from "@/lib/api";
import { APP_VERSION } from "@/lib/appUpdate";
import { GAME_BUILD } from "@/game/build";

const RECENT_MAX = 5;
let recent: string[] = [];

/** 화면이 바뀔 때마다 (_layout 에서) 부른다. 문의 화면 자체는 적지 않는다 */
export function noteScreen(path: string) {
  if (!path || path.startsWith("/feedback")) return;
  if (recent[recent.length - 1] === path) return;
  recent = [...recent.filter((p) => p !== path), path].slice(-RECENT_MAX);
}

export const recentScreens = () => [...recent];

function deviceName(): string {
  const c = (Platform.constants ?? {}) as Record<string, unknown>;
  if (Platform.OS === "android") return [c.Brand, c.Model].filter(Boolean).join(" ");
  if (Platform.OS === "ios") return String(c.interfaceIdiom ?? "iPhone");
  return "web";
}

function osName(): string {
  const c = (Platform.constants ?? {}) as Record<string, unknown>;
  if (Platform.OS === "android") return `Android ${c.Release ?? Platform.Version}`;
  if (Platform.OS === "ios") return `iOS ${c.osVersion ?? Platform.Version}`;
  return "web";
}

/** 글에 자동으로 붙는 정보 (쓴 사람과 관리하는 사람만 본다) */
export function feedbackInfo(lang: string, err?: string, from?: string): FeedbackInfo {
  const r = recentScreens();
  const screen = from || r[r.length - 1] || "";
  return {
    app_ver: APP_VERSION,
    build: GAME_BUILD,
    screen,
    recent: r,
    device: deviceName(),
    os: osName(),
    lang,
    ...(err ? { err: err.slice(0, 300) } : {}),
  };
}

// ---- 켜져 있는지 (10분 기억) ----

type OnState = { on: boolean; manage: boolean; max_photos: number };
let onCache: { at: number; v: OnState } | null = null;
let onLoading: Promise<OnState> | null = null;
const listeners = new Set<(v: OnState) => void>();

export function loadFeedbackOn(force = false): Promise<OnState> {
  if (!force && onCache && Date.now() - onCache.at < 10 * 60 * 1000) return Promise.resolve(onCache.v);
  if (onLoading) return onLoading;
  onLoading = getFeedbackOn()
    .then((v) => {
      onCache = { at: Date.now(), v };
      listeners.forEach((f) => f(v));
      return v;
    })
    .catch(() => onCache?.v ?? { on: false, manage: false, max_photos: 3 })
    .finally(() => {
      onLoading = null;
    });
  return onLoading;
}

/** 로그아웃·다른 사람 로그인 때 */
export function forgetFeedbackOn() {
  onCache = null;
}

/** 설정의 '문의하기' 줄, 오류 안내의 [이 오류 알리기] 단추를 보일지 */
export function useFeedbackOn(signedIn: boolean): OnState | null {
  const [v, setV] = useState<OnState | null>(onCache?.v ?? null);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const f = (x: OnState) => live && setV(x);
    listeners.add(f);
    loadFeedbackOn().then(f);
    return () => {
      live = false;
      listeners.delete(f);
    };
  }, [signedIn]);
  return signedIn ? v : null;
}

/** 오류 안내에서: 문의하기 글쓰기로 (오류 문구·지금 화면을 들고) */
export function reportThisError(err: string) {
  const r = recentScreens();
  router.push({ pathname: "/feedback-write", params: { kind: "bug", err: err.slice(0, 300), from: r[r.length - 1] ?? "" } });
}

// ---- 번역 고르기 ----

/** 그 사람 언어의 제목·내용. 원문 언어면 원문, 번역이 아직 없으면 원문 + translated=false */
export function fbText(v: { title?: string; body?: string; lang?: string; tr?: FeedbackTr }, lang: string, src = v.lang ?? "ko") {
  if (lang === src) return { title: v.title ?? "", body: v.body ?? "", translated: true };
  const x = v.tr?.[lang];
  if (!x) return { title: v.title ?? "", body: v.body ?? "", translated: false };
  return { title: x.title || v.title || "", body: x.body || v.body || "", translated: true };
}

export const AREAS = ["analyze", "result", "theory", "weldy", "exam", "lesson", "game", "community", "attend", "safety", "notice", "login", "settings", "manage", "other"] as const;
export type Area = (typeof AREAS)[number];

/** 지금 화면 주소로 짐작한 부분 (글쓰기에서 미리 골라 둠) */
export function guessArea(path: string): Area {
  const p = path || "";
  if (/^\/(result|gallery)/.test(p)) return "result";
  if (/^\/(student|teacher)?\/?analyze|^\/outbox/.test(p)) return "analyze";
  if (/^\/(book|daily|popular)/.test(p)) return "theory";
  if (/^\/tutor/.test(p)) return "weldy";
  if (/^\/(exam|my-exam|cert|assess|my-assess)/.test(p)) return "exam";
  if (/^\/(lesson|class-caption|meeting)/.test(p)) return "lesson";
  if (/^\/(game|ranking)/.test(p)) return "game";
  if (/^\/(community|study-board|boards)/.test(p)) return "community";
  if (/^\/(attend|my-attendance)/.test(p)) return "attend";
  if (/^\/safety/.test(p)) return "safety";
  if (/^\/notice/.test(p)) return "notice";
  if (/^\/(login|signup|forgot|change-password)/.test(p)) return "login";
  if (/^\/(settings|language|profile)/.test(p)) return "settings";
  if (/^\/(manage|admin|staff)/.test(p)) return "manage";
  return "other";
}
