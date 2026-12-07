import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, usePathname } from "expo-router";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useTranslation } from "react-i18next";

import { VOICE } from "@/components/StudyBuddy";
import { lessonBusy, onLesson } from "@/lib/lesson";
import { canListenInline, startWake } from "@/lib/listen";
import { useSession } from "@/state/session";

export const WAKE_KEY = "aiwep.heyWeldy"; // "on" 이면 듣기 (기본 꺼짐)
const listeners = new Set<(on: boolean) => void>();
const hearingListeners = new Set<(on: boolean) => void>();
/** 듣지 않는 화면: 웰디 화면(거기서 직접 들음), 시험, 게임(소리), 로그인 전 화면, 돌발 OX 출제 */
const OFF = ["/tutor", "/exam-take", "/assess/exam/live", "/game", "/login", "/signup", "/pending", "/forgot", "/live-ox", "/lesson", "/meeting", "/meeting-view"];

export const CAN_WAKE = canListenInline();

export async function setWake(on: boolean) {
  await AsyncStorage.setItem(WAKE_KEY, on ? "on" : "off");
  listeners.forEach((f) => f(on));
}

/** 떠 있는 웰디가 "듣는 중" 표시를 하려고 구독 */
export function onWakeHearing(f: (on: boolean) => void): () => void {
  hearingListeners.add(f);
  return () => {
    hearingListeners.delete(f);
  };
}

/** 설정에서 켠 사람만: 앱 화면이 켜진 동안 "헤이 웰디"를 들으면 웰디 대화를 연다 */
export function WakeListener() {
  const { i18n } = useTranslation();
  const { user } = useSession();
  const path = usePathname();
  const [on, setOn] = useState(false);
  const [active, setActive] = useState(AppState.currentState === "active");

  useEffect(() => {
    AsyncStorage.getItem(WAKE_KEY).then((v) => setOn(v === "on")).catch(() => null);
    const f = (v: boolean) => setOn(v);
    listeners.add(f);
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => {
      listeners.delete(f);
      sub.remove();
    };
  }, []);

  // 수업 듣기 중에는 마이크를 수업 듣기가 쓴다
  const [lesson, setLesson] = useState(lessonBusy());
  useEffect(() => onLesson(() => setLesson(lessonBusy())), []);
  const off = lesson || OFF.some((h) => path === h || path.startsWith(h + "/"));
  const lang = VOICE[i18n.language] ?? i18n.language;
  useEffect(() => {
    if (!CAN_WAKE || !on || !user || !active || off) return;
    const stop = startWake(
      lang,
      () => router.push("/tutor"),
      (h) => hearingListeners.forEach((f) => f(h)),
    );
    return () => {
      stop();
      hearingListeners.forEach((f) => f(false));
    };
  }, [on, user, active, off, lang]);

  return null;
}
