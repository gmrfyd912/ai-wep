import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { AppButton } from "@/components/ui";
import { getAppVersion, setTooOldHandler, type AppVersionInfo } from "@/lib/api";
import { APP_BUILD, applyNow, checkAndFetch, restoreChannel } from "@/lib/appUpdate";
import { colors, radius, space } from "@/theme";

const RECHECK_MS = 10 * 60 * 1000; // 다시 열 때 10분 넘게 지났으면 다시 확인

/**
 * 설치용 앱 업데이트 안내 (어느 화면에서든 맨 위에 뜬다).
 * - 내 설치본 < 최소 설치본: 앱 전체를 덮는 "새 앱을 설치해 주세요" (닫을 수 없음)
 * - 내 설치본 < 최신 설치본: 아래쪽 띠 "새 버전 앱이 나왔어요 [새 버전 설치] [나중에]"
 * - 화면·기능 업데이트를 받아 두었으면: 아래쪽 띠 "새 버전이 준비됐어요 [지금 적용]"
 * 설치한 앱이 아니면(Expo Go·웹) 아무것도 하지 않는다.
 */
export function AppUpdateGate() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [info, setInfo] = useState<AppVersionInfo | null>(null);
  const [mustInstall, setMustInstall] = useState(false);
  const [ready, setReady] = useState(false); // 화면·기능 업데이트를 받아 둠
  const [hideNewBuild, setHideNewBuild] = useState(false);
  const lastCheck = useRef(0);

  useEffect(() => {
    if (!APP_BUILD) return;
    restoreChannel().catch(() => null);
    const check = async () => {
      lastCheck.current = Date.now();
      const v = await getAppVersion().catch(() => null);
      if (v) {
        setInfo(v);
        if (v.min_build > 0 && APP_BUILD! < v.min_build) setMustInstall(true);
      }
      if ((await checkAndFetch()) === "downloaded") setReady(true);
    };
    check();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && Date.now() - lastCheck.current > RECHECK_MS) check();
    });
    // 서버가 "설치본이 너무 오래됐어요(426)"라고 하면 바로 막는다
    setTooOldHandler(() => {
      setMustInstall(true);
      if (!info) getAppVersion().then(setInfo).catch(() => null);
    });
    return () => {
      sub.remove();
      setTooOldHandler(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!APP_BUILD) return null;

  const installUrl = (Platform.OS === "android" ? info?.android_url : info?.ios_url) || info?.page_url || "";
  const install = () => {
    if (installUrl) Linking.openURL(installUrl).catch(() => null);
  };

  if (mustInstall) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.block, { paddingTop: insets.top + space.xl }]}>
        <View style={styles.icon}>
          <Ionicons name="download-outline" size={44} color={colors.primary} />
        </View>
        <Text style={styles.blockTitle}>{t("upd_mustTitle")}</Text>
        <Text style={styles.blockBody}>{info?.notice || t("upd_mustBody")}</Text>
        <View style={{ alignSelf: "stretch" }}>
          <AppButton label={t("upd_install")} icon="download-outline" onPress={install} disabled={!installUrl} />
        </View>
        <Text style={styles.blockHint}>{t("upd_askTeacher")}</Text>
        {info?.page_url ? (
          <Pressable onPress={() => Linking.openURL(info.page_url).catch(() => null)} hitSlop={8}>
            <Text style={styles.link}>{info.page_url}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const newBuild = !!info && info.latest_build > APP_BUILD && !hideNewBuild;
  if (!ready && !newBuild) return null;

  return (
    <View pointerEvents="box-none" style={[styles.barWrap, { bottom: insets.bottom + 72 }]}>
      <View style={styles.bar}>
        <Ionicons name={ready ? "sparkles-outline" : "download-outline"} size={20} color={colors.primary} />
        <Text style={styles.barText} numberOfLines={3}>
          {ready ? t("upd_ready") : info?.notice || t("upd_newBuild")}
        </Text>
        {ready ? (
          <Pressable style={styles.barBtn} onPress={applyNow} hitSlop={6}>
            <Text style={styles.barBtnText}>{t("upd_apply")}</Text>
          </Pressable>
        ) : (
          <>
            <Pressable style={styles.barBtn} onPress={install} hitSlop={6}>
              <Text style={styles.barBtnText}>{t("upd_install")}</Text>
            </Pressable>
            <Pressable onPress={() => setHideNewBuild(true)} hitSlop={10} accessibilityLabel={t("upd_later")}>
              <Ionicons name="close" size={20} color={colors.faint} />
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    backgroundColor: colors.bg,
    alignItems: "center",
    paddingHorizontal: space.xl,
    gap: space.md,
    zIndex: 1000,
    elevation: 1000,
  },
  icon: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: colors.primaryDim,
    alignItems: "center",
    justifyContent: "center",
    marginTop: space.xl,
  },
  blockTitle: { color: colors.text, fontSize: 22, fontWeight: "800", textAlign: "center" },
  blockBody: { color: colors.muted, fontSize: 15, lineHeight: 22, textAlign: "center" },
  blockHint: { color: colors.faint, fontSize: 13, textAlign: "center" },
  link: { color: colors.primaryText, fontSize: 13, textDecorationLine: "underline" },
  barWrap: { position: "absolute", left: space.md, right: space.md, zIndex: 900, elevation: 900 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  barText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "600" },
  barBtn: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 12 },
  barBtnText: { color: colors.onPrimary, fontSize: 14, fontWeight: "700" },
});
