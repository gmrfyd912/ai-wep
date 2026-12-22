import "@/i18n";

import { Stack, usePathname } from "expo-router";
import * as ScreenOrientation from "expo-screen-orientation";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useTranslation } from "react-i18next";

import { AppUpdateGate } from "@/components/AppUpdateGate";
import { FloatingWeldy } from "@/components/FloatingWeldy";
import { GuideHelpButton, GuideOverlay } from "@/components/Guide";
import { loadGuides } from "@/lib/guide";
import { WakeListener } from "@/components/WakeListener";
import { LiveOxPopup } from "@/components/LiveOxPopup";
import { OfflineBar } from "@/components/OfflineBar";
import { Logo } from "@/components/Logo";
import { headerOptions } from "@/components/ui";
import { preloadYard } from "@/game/yardPreload";
import { loadSavedLanguage } from "@/i18n";
import { loadFontScale, onFontScale } from "@/lib/fontScale";
import { listenPushTaps, registerPush } from "@/lib/push";
import { forgetFeedbackOn, noteScreen } from "@/lib/feedback";
import { forgetMenuFlags } from "@/lib/menuFlags";
import { SessionProvider, useSession } from "@/state/session";
import { colors } from "@/theme";

export default function RootLayout() {
  // 저장된 언어를 먼저 불러온 뒤 화면을 그린다(잠깐 다른 언어가 보이는 것을 방지).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // 앱은 세로로 쓰고, 교재 보기 화면에서만 가로로 돌릴 수 있다
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => null);
    Promise.all([loadSavedLanguage().catch(() => null), loadFontScale()])
      .catch(() => null)
      .finally(() => setReady(true));
  }, []);
  // 글자 크게 보기를 바꾸면 모든 화면을 새로 그린다 (지금 보던 화면은 그대로)
  const [tick, setTick] = useState(0);
  useEffect(() => onFontScale(() => setTick((n) => n + 1)), []);

  if (!ready) return <StartingView />;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SessionProvider>
        <StatusBar style="light" />
        <RootStack key={tick} />
      </SessionProvider>
    </GestureHandlerRootView>
  );
}

function RootStack() {
  const { t, i18n } = useTranslation();
  const { ready, user } = useSession();
  // 설치용 앱: 로그인하면(언어를 바꾸면) 휴대폰 알림 주소를 서버에 알림, 알림을 누르면 맞는 화면으로
  const uid = user?.id;
  useEffect(() => {
    if (uid) registerPush(i18n.language);
  }, [uid, i18n.language]);
  useEffect(() => listenPushTaps(), []);
  // 문의하기: 최근에 본 화면을 기억해 글에 함께 보낸다. 다른 사람이 로그인하면 켜짐 여부를 다시 읽음
  const path = usePathname();
  useEffect(() => noteScreen(path), [path]);
  useEffect(() => forgetFeedbackOn(), [uid]);
  useEffect(() => forgetMenuFlags(), [uid]); // 다른 사람 로그인 때 꺼 둔 기능 다시 읽기 (1222-menu4)
  // 웰디 사용법 안내: 이 사람이 어떤 안내를 봤는지 읽어 둠
  const role = user?.role ?? null;
  useEffect(() => {
    loadGuides(uid ?? null, role).catch(() => null);
  }, [uid, role]);
  // 로그인한 뒤 뒤에서 조선소 그림을 미리 불러 둠 (조선소에 들어갈 때 기다리지 않게). 첫 화면이 뜬 다음에 시작
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    const id = setTimeout(preloadYard, 2500);
    return () => clearTimeout(id);
  }, [signedIn]);
  // 저장된 로그인 정보를 읽기 전에는 화면을 그리지 않는다
  if (!ready) return <StartingView />;
  return (
    <>
    <Stack
      screenOptions={{
        ...headerOptions,
        headerBackButtonDisplayMode: "minimal",
        // 화면 안내가 있는 화면이면 오른쪽 위 ? 단추 (누르면 그 화면 안내를 처음부터)
        headerRight: () => <GuideHelpButton color={headerOptions.headerTintColor} />,
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="language" options={{ title: t("language_title") }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="signup" options={{ title: t("signup_title") }} />
      <Stack.Screen name="pending" options={{ headerShown: false }} />
      <Stack.Screen name="forgot" options={{ title: t("forgot_title") }} />
      <Stack.Screen name="change-password" options={{ title: t("pw_title") }} />
      <Stack.Screen name="profile-photo" options={{ title: t("avatar_title") }} />
      <Stack.Screen name="consent" options={{ title: t("cs_title"), headerBackVisible: false, gestureEnabled: false }} />
      <Stack.Screen name="student" options={{ headerShown: false }} />
      <Stack.Screen name="teacher" options={{ headerShown: false }} />
      <Stack.Screen name="staff" options={{ headerShown: false }} />
      <Stack.Screen name="admin" options={{ headerShown: false }} />
      <Stack.Screen name="result/[id]" options={{ title: t("result_title") }} />
      <Stack.Screen name="course/[id]" options={{ title: t("teacher_title") }} />
      <Stack.Screen name="boards" options={{ title: t("admin_boards") }} />
      <Stack.Screen name="gallery" options={{ title: t("tab_gallery") }} />
      <Stack.Screen name="ranking" options={{ title: t("tab_ranking") }} />
      <Stack.Screen name="community" options={{ title: t("tab_community") }} />
      <Stack.Screen name="my-records" options={{ title: t("mn_myRecords") }} />
      <Stack.Screen name="notifications" options={{ title: t("noti_title") }} />
      <Stack.Screen name="manage" options={{ headerShown: false }} />
      <Stack.Screen name="book" options={{ title: t("tb_viewerTitle") }} />
      <Stack.Screen name="daily" options={{ title: t("dq_title") }} />
      <Stack.Screen name="game" options={{ title: t("gm_title"), headerShown: false }} />
      <Stack.Screen name="tutor" options={{ title: t("buddy_name") }} />
      <Stack.Screen name="study-board" options={{ title: t("sb_title") }} />
      <Stack.Screen name="student-view/[id]" options={{ title: t("student_records") }} />
      <Stack.Screen name="settings/index" options={{ title: t("settings_title") }} />
      <Stack.Screen name="settings/profile" options={{ title: t("profile_title") }} />
      <Stack.Screen name="settings/guide" options={{ title: t("gd_setTitle") }} />
      <Stack.Screen name="share-links" options={{ title: t("sl_title") }} />
      <Stack.Screen name="popular-questions" options={{ title: t("pq_title") }} />
      <Stack.Screen name="settings/privacy" options={{ title: t("privacy_title") }} />
      <Stack.Screen name="settings/delete-account" options={{ title: t("delete_title") }} />
      <Stack.Screen name="live-ox" options={{ title: t("lo_teacherTitle") }} />
      <Stack.Screen name="lesson" options={{ title: t("ls_title") }} />
      <Stack.Screen name="class-caption" options={{ title: t("cc_title") }} />
      <Stack.Screen name="class-captions" options={{ title: t("cc_pastTitle") }} />
      <Stack.Screen name="class-hub" options={{ title: t("hub_title") }} />
      <Stack.Screen name="lesson-one" options={{ title: t("ls_past") }} />
      <Stack.Screen name="class-caption-past" options={{ title: t("cc_pastTitle") }} />
      <Stack.Screen name="lesson-view" options={{ title: t("ls_viewTitle") }} />
      <Stack.Screen name="meeting" options={{ title: t("mt_title") }} />
      <Stack.Screen name="meeting-view" options={{ title: t("mt_viewTitle") }} />
      <Stack.Screen name="lesson-summary-edit" options={{ title: t("lsum_title") }} />
      <Stack.Screen name="lesson-summaries" options={{ title: t("lsum_title") }} />
      <Stack.Screen name="lesson-summary" options={{ title: t("lsum_title") }} />
      <Stack.Screen name="lesson-full" options={{ title: t("lf_title") }} />
      <Stack.Screen name="lesson-quiz" options={{ title: t("lq_screenTitle") }} />
      <Stack.Screen name="lesson-report" options={{ title: t("lr_screenTitle") }} />
      <Stack.Screen name="lesson-note" options={{ title: t("lr_noteScreen") }} />
      <Stack.Screen name="inbox" options={{ title: t("ib_title") }} />
      <Stack.Screen name="outbox" options={{ title: t("ob_title") }} />
      <Stack.Screen name="attend" options={{ title: t("at_checkBtn") }} />
      <Stack.Screen name="attend-take" options={{ title: t("at_takeTitle") }} />
      <Stack.Screen name="attendance" options={{ title: t("at_bookTitle") }} />
      <Stack.Screen name="my-attendance" options={{ title: t("at_myTitle") }} />
      <Stack.Screen name="notices" options={{ title: t("nb_title") }} />
      <Stack.Screen name="notice" options={{ title: t("nb_noticeTitle") }} />
      <Stack.Screen name="notice-edit" options={{ title: t("nb_writeTitle") }} />
      <Stack.Screen name="feedback" options={{ title: t("fb_title") }} />
      <Stack.Screen name="feedback-write" options={{ title: t("fb_writeTitle") }} />
      <Stack.Screen name="feedback-view" options={{ title: t("fb_viewTitle") }} />
      <Stack.Screen name="feedback-faq" options={{ title: t("fb_faqEditTitle") }} />
      <Stack.Screen name="event-edit" options={{ title: t("nb_eventTitle") }} />
      <Stack.Screen name="safety" options={{ title: t("sf_title") }} />
      <Stack.Screen name="safety-ppe" options={{ title: t("sf_ppeTitle") }} />
      <Stack.Screen name="safety-duty" options={{ title: t("sf_dutyTitle") }} />
      <Stack.Screen name="safety-report" options={{ title: t("sf_reportTitle") }} />
      <Stack.Screen name="safety-course" options={{ title: t("sf_courseTitle") }} />
      <Stack.Screen name="safety-roster" options={{ title: t("sf_rosterTitle") }} />
      <Stack.Screen name="cert" options={{ title: t("ce_myTitle") }} />
      <Stack.Screen name="cert-course" options={{ title: t("ce_title") }} />
      <Stack.Screen name="cert-exam" options={{ title: t("ce_examTitle") }} />
      <Stack.Screen name="cert-exam-edit" options={{ title: t("ce_editTitle") }} />
      <Stack.Screen name="portfolio" options={{ title: t("pf_myTitle") }} />
      <Stack.Screen name="portfolio-course" options={{ title: t("pf_courseTitle") }} />
      <Stack.Screen name="my-assess" options={{ title: t("as_my_title") }} />
      <Stack.Screen name="assess/index" options={{ title: t("as_manage_title") }} />
      <Stack.Screen name="assess/eval/[id]" options={{ title: t("as_eval_title") }} />
      <Stack.Screen name="assess/sheet" options={{ title: t("as_sheet_title") }} />
      <Stack.Screen name="assess/final/index" options={{ title: t("fin_open") }} />
      <Stack.Screen name="assess/final/[uid]" options={{ title: t("fin_open") }} />
      <Stack.Screen name="assess/exam/[id]" options={{ title: t("ex_section") }} />
      <Stack.Screen name="assess/exam/edit" options={{ title: t("ex_edit_title") }} />
      <Stack.Screen name="assess/exam/scores" options={{ title: t("ex_scores_title") }} />
      <Stack.Screen name="assess/exam/live" options={{ title: t("ex_live_title") }} />
      <Stack.Screen name="exam-take" options={{ title: t("ex_take_title") }} />
      <Stack.Screen name="my-exam" options={{ title: t("ex_my_title") }} />
    </Stack>
    {/* 수업 중 돌발 OX: 교육생은 어느 화면에서든 문제가 뜬다 */}
    <LiveOxPopup />
    {/* 앱 어디서나 웰디: 누르면 대화, 끌어서 옮기기 (게임·시험·교재 화면에서는 숨김) */}
    <FloatingWeldy />
    {/* 웰디 사용법 안내: 화면을 어둡게 하고 칸을 짚으며 말풍선 (처음 보는 화면에서 저절로) */}
    <GuideOverlay />
    {/* 설정에서 켠 사람만: 앱 화면이 켜진 동안 "헤이 웰디" 듣기 */}
    <WakeListener />
    {/* 설치용 앱: 새 버전 안내 · 새 앱 설치 화면 (Expo Go·웹에서는 아무것도 안 함) */}
    <AppUpdateGate />
    {/* 약한 와이파이 대비: 끊김 띠 + 보낼 사진함 자동 올리기 */}
    <OfflineBar />
    </>
  );
}

/** 앱을 켤 때 잠깐 보이는 화면: 시작 그림(남색 + 로고)과 같게 이어지도록 */
function StartingView() {
  return (
    <View style={{ flex: 1, backgroundColor: colors.header, justifyContent: "center", alignItems: "center", gap: 24 }}>
      <StatusBar style="light" />
      <Logo size={180} />
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}
