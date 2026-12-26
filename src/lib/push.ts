/**
 * 휴대폰 알림 (설치용 앱 2단계, 박사 승인 2026-11-29)
 * 설치한 앱에서만: 로그인하면 알림 허락을 받고 Expo 알림 주소를 서버에 알린다(언어 함께). 로그아웃하면 지운다.
 * 알림을 누르면 종류에 맞는 화면으로: 돌발 OX → 첫 화면(문제 창이 뜸), 매일 문제 → 오늘의 문제, 진수식 → '웰디의 조선소'.
 * Expo Go·웹에서는 아무것도 하지 않는다.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";

import { savePushToken } from "@/lib/api";
import { IS_INSTALLED } from "@/lib/appUpdate";

const TOKEN_KEY = "aiwep.pushToken";

if (IS_INSTALLED) {
  // 앱을 보고 있을 때: 돌발 OX 는 앱 안 문제 창이 뜨므로 알림은 띄우지 않고, 나머지는 위에 잠깐 보여 준다
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const live = (n.request.content.data as { kind?: string } | undefined)?.kind === "live_ox";
      return { shouldShowBanner: !live, shouldShowList: !live, shouldPlaySound: !live, shouldSetBadge: false };
    },
  });
}

/** 로그인한 뒤, 언어를 바꾼 뒤 부른다. 실패하면 조용히 넘어간다 */
export async function registerPush(lang: string): Promise<void> {
  if (!IS_INSTALLED) return;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "AI W.E.P",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 150, 250],
      });
    }
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await savePushToken(token, Platform.OS, lang);
    await AsyncStorage.setItem(TOKEN_KEY, token);
  } catch (e) {
    console.log("[push] 등록 못 함", String(e).slice(0, 200));
  }
}

/**
 * 로그아웃할 때 부른다: 휴대폰에 기억한 알림 주소를 꺼내고 지운다(두 번 부르지 않게).
 * 서버에서 지우는 일은 뒤에서 한다(logoutQueue) — 서버가 잠들어 있어도 로그아웃을 기다리게 하지 않으려고.
 */
export async function takePushToken(): Promise<string | null> {
  if (!IS_INSTALLED) return null;
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) return null;
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => null);
  return token;
}

function openFor(data: unknown) {
  const kind = (data as { kind?: string } | undefined)?.kind;
  const id = (data as { id?: string } | undefined)?.id;
  if (kind === "lesson_summary" && id) router.push({ pathname: "/lesson-summary", params: { id } });
  else if (kind === "lesson_summary") router.push("/lesson-summaries");
  else if (kind === "lesson_note" && id) router.push({ pathname: "/lesson-note", params: { id } });
  else if (kind === "lesson_note") router.push("/lesson-summaries");
  else if (kind === "daily") router.push("/daily");
  else if (kind === "launch") router.push("/game");
  else if (kind === "live_ox") router.navigate("/");
  else if (kind === "attend") router.push("/attend");
  else if (kind === "safety_ppe") router.push("/safety-ppe");
  else if ((kind === "notice" || kind === "notice_important" || kind === "notice_remind") && id) router.push({ pathname: "/notice", params: { id } });
  else if (kind === "schedule_eve" || kind === "schedule_am") router.push({ pathname: "/notices", params: { tab: "schedule" } });
  else if (kind === "safety_open" || kind === "safety_close" || kind === "safety_handover") router.push("/safety");
  else if (kind === "cert") router.push("/cert");
  else if (kind === "cost_month") {
    const month = (data as { month?: string } | undefined)?.month;
    router.push(month ? { pathname: "/manage/costs", params: { month } } : "/manage/costs");   // 지난달 내역을 펼쳐서 연다
  } else if (kind === "cost_budget" || kind === "cost_spike") router.push("/manage/costs");
  else if ((kind === "feedback_new" || kind === "feedback_fixed" || kind === "feedback_answer" || kind === "feedback_status") && id)
    router.push({ pathname: "/feedback-view", params: { id } });
  else if (kind === "feedback_week") router.push("/feedback");
  else if (kind === "ai_optout") router.push("/manage/privacy-ai-off");
  else if (kind === "signup_wait") router.push({ pathname: "/manage/members", params: { filter: "pending" } });
  else if (kind === "signup" && id) router.push({ pathname: "/manage/member/[id]", params: { id } });
  else if (kind === "photo_done" && id) router.push({ pathname: "/result/[id]", params: { id } });
}

/** 알림을 눌러 앱이 열렸을 때 화면 옮기기. 정리 함수를 돌려준다 */
export function listenPushTaps(): () => void {
  if (!IS_INSTALLED) return () => undefined;
  try {
    const last = Notifications.getLastNotificationResponse();
    if (last) setTimeout(() => openFor(last.notification.request.content.data), 300);
  } catch {
    // 무시
  }
  const sub = Notifications.addNotificationResponseReceivedListener((r) => openFor(r.notification.request.content.data));
  return () => sub.remove();
}
