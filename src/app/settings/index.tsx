import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { Spot } from "@/components/Guide";
import { BusyOverlay, Card, ListRow, Screen } from "@/components/ui";
import { LANGUAGES } from "@/i18n";
import { useRoleGuide } from "@/lib/guide";
import { useFeedbackOn } from "@/lib/feedback";
import { applyNow, checkAndFetch, IS_INSTALLED, isPreview, setPreview, updateDebugLine, verLabel, type CheckResult } from "@/lib/appUpdate";
import { useLogout, useSession } from "@/state/session";
import { FLOAT_KEY, setFloatWeldy } from "@/components/FloatingWeldy";
import { CAN_WAKE, setWake, WAKE_KEY } from "@/components/WakeListener";
import { MIC_DIAG_KEY } from "@/lib/listen";
import { isBigText, setBigText } from "@/lib/fontScale";
import { colors, font, radius, space } from "@/theme";

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const fb = useFeedbackOn(!!user);
  const { busy: loggingOut, failed: logoutFailed, logout } = useLogout();
  useRoleGuide("settings", true);
  const langName = LANGUAGES.find((l) => l.code === i18n.language)?.nativeName;
  const [big, setBig] = useState(isBigText());
  const [floatOn, setFloatOn] = useState(true);
  const [wakeOn, setWakeOn] = useState(false);
  const [diagOn, setDiagOn] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(MIC_DIAG_KEY).then((v) => setDiagOn(v === "on")).catch(() => null);
    AsyncStorage.getItem(FLOAT_KEY).then((v) => setFloatOn(v !== "off")).catch(() => null);
    AsyncStorage.getItem(WAKE_KEY).then((v) => setWakeOn(v === "on")).catch(() => null);
  }, []);
  // 설치용 앱: 업데이트 확인 · 박사 확인용 미리보기 통로 (시스템관리자만 보임)
  const [upd, setUpd] = useState<CheckResult | "checking" | null>(null);
  const [preview, setPreviewState] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  useEffect(() => {
    isPreview().then(setPreviewState).catch(() => null);
  }, []);
  const checkUpdate = async () => {
    setUpd("checking");
    setUpd(await checkAndFetch());
  };
  const togglePreview = async (v: boolean) => {
    setPreviewState(v);
    setPreviewErr(await setPreview(v));
  };
  const updText =
    upd === "checking" ? t("upd_checking")
    : upd === "latest" ? t("upd_latest")
    : upd === "downloaded" ? t("upd_downloaded")
    : upd === "failed" ? t("upd_failed")
    : upd === "unavailable" ? t("upd_onlyInstalled")
    : undefined;

  const toggleBig = async (v: boolean) => {
    setBig(v);
    await setBigText(v); // 화면 전체를 다시 그림 (휴대폰에서는 첫 화면으로 돌아가므로 설정을 다시 엶)
    if (Platform.OS !== "web") setTimeout(() => router.push("/settings"), 300);
  };


  return (
    <Screen>
      {user ? (
        <Spot id="set.profile">
        <Card onPress={() => router.push("/settings/profile")} style={styles.profile}>
          <Avatar url={user.avatar_url} cacheKey={user.avatar_key} name={user.name} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{user.name}</Text>
            <Text style={styles.meta}>
              {user.login_id} · {t(`role_${user.role}`)}
            </Text>
            <Text style={styles.link}>{t("settings_editProfile")}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Card>
        </Spot>
      ) : null}
      {user?.role === "student" ? (
        <>
          {/* '내 기록' 탭 맨 위에도 있다 (1212-menu1). 익숙한 사람을 위해 여기도 남겨 둔다 */}
          <ListRow icon="calendar-outline" title={t("at_myTitle")} desc={t("mn_movedDesc")} onPress={() => router.push("/my-attendance")} />
          <ListRow icon="ribbon-outline" title={t("ce_myTitle")} desc={t("mn_movedDesc")} onPress={() => router.push("/cert")} />
          <ListRow icon="briefcase-outline" title={t("pf_myTitle")} desc={t("mn_movedDesc")} onPress={() => router.push("/portfolio")} />
        </>
      ) : null}
      <Spot id="set.share">
        <ListRow icon="share-social-outline" title={t("sl_title")} desc={t("sl_rowDesc")} onPress={() => router.push("/share-links")} />
      </Spot>
      <Text style={styles.section}>{t("settings_display")}</Text>
      <Spot id="set.big">
      <Card style={styles.row}>
        <View style={styles.tile}>
          <Ionicons name="text-outline" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{t("settings_bigText")}</Text>
          <Text style={styles.meta}>{t("settings_bigTextHint")}</Text>
        </View>
        <Switch
          value={big}
          onValueChange={toggleBig}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={t("settings_bigText")}
        />
      </Card>
      </Spot>
      <Card style={styles.row}>
        <View style={styles.tile}>
          <Ionicons name="happy-outline" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{t("settings_floatWeldy")}</Text>
          <Text style={styles.meta}>{t("settings_floatWeldyHint")}</Text>
        </View>
        <Switch
          value={floatOn}
          onValueChange={(v) => {
            setFloatOn(v);
            setFloatWeldy(v).catch(() => null);
          }}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={t("settings_floatWeldy")}
        />
      </Card>
      {CAN_WAKE ? (
        <Spot id="set.wake">
        <Card style={styles.row}>
          <View style={styles.tile}>
            <Ionicons name="mic-outline" size={22} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>{t("settings_heyWeldy")}</Text>
            <Text style={styles.meta}>{t("settings_heyWeldyHint")}</Text>
          </View>
          <Switch
            value={wakeOn}
            onValueChange={(v) => {
              setWakeOn(v);
              setWake(v).catch(() => null);
            }}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor={colors.card}
            accessibilityLabel={t("settings_heyWeldy")}
          />
        </Card>
        </Spot>
      ) : null}
      {CAN_WAKE ? (
        <Card style={styles.row}>
          <View style={styles.tile}>
            <Ionicons name="pulse-outline" size={22} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>{t("settings_micDiag")}</Text>
            <Text style={styles.meta}>{t("settings_micDiagHint")}</Text>
          </View>
          <Switch
            value={diagOn}
            onValueChange={(v) => {
              setDiagOn(v);
              AsyncStorage.setItem(MIC_DIAG_KEY, v ? "on" : "off").catch(() => null);
            }}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor={colors.card}
            accessibilityLabel={t("settings_micDiag")}
          />
        </Card>
      ) : null}
      {fb?.on || user?.role === "admin" ? (
        <Spot id="set.feedback">
          <ListRow icon="chatbox-ellipses-outline" title={t("fb_title")} desc={fb?.on ? t("fb_desc") : t("fb_descOff")} onPress={() => router.push("/feedback")} />
        </Spot>
      ) : null}
      <Spot id="set.guide">
        <ListRow icon="school-outline" title={t("gd_setTitle")} desc={t("gd_setDesc")} onPress={() => router.push("/settings/guide")} />
      </Spot>
      <Spot id="set.lang">
        <ListRow icon="globe-outline" title={t("settings_language")} desc={langName} onPress={() => router.push("/language")} />
      </Spot>
      <Text style={styles.section}>{t("settings_account")}</Text>
      <ListRow icon="key-outline" title={t("pw_title")} onPress={() => router.push("/change-password")} />
      <ListRow icon="shield-outline" title={t("settings_privacy")} desc={t("pv_rowDesc")} onPress={() => router.push("/settings/privacy")} />
      <ListRow
        icon="log-out-outline"
        title={t("settings_logout")}
        desc={logoutFailed ? t("logout_failed") : undefined}
        onPress={loggingOut ? undefined : logout}
        danger
      />
      <BusyOverlay visible={loggingOut} label={t("logout_busy")} />
      <Text style={styles.section}>{t("settings_app")}</Text>
      <Spot id="set.update">
        <ListRow
          icon="refresh-outline"
          title={t("settings_checkUpdate")}
          desc={updText}
          onPress={upd === "downloaded" ? applyNow : upd === "checking" ? undefined : checkUpdate}
        />
      </Spot>
      {user?.role === "admin" && IS_INSTALLED ? (
        <Card style={styles.row}>
          <View style={styles.tile}>
            <Ionicons name="flask-outline" size={22} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>{t("settings_preview")}</Text>
            <Text style={styles.meta}>{t("settings_previewHint")}</Text>
            <Text style={styles.meta}>{updateDebugLine()}</Text>
            {previewErr ? <Text style={[styles.meta, { color: colors.danger }]}>{previewErr}</Text> : null}
          </View>
          <Switch
            value={preview}
            onValueChange={togglePreview}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor={colors.card}
            accessibilityLabel={t("settings_preview")}
          />
        </Card>
      ) : null}
      <Text style={styles.ver}>{verLabel(t)}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: "row", alignItems: "center", gap: space.md },
  name: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: font.min, marginTop: 2 },
  link: {
    color: colors.primaryText,
    fontSize: font.sub,
    fontWeight: "700",
    marginTop: space.xs,
  },
  section: {
    color: colors.muted,
    fontSize: font.sub,
    fontWeight: "700",
    marginTop: space.sm,
  },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  tile: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.primaryDim,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  ver: {
    alignSelf: "center",
    color: colors.faint,
    fontSize: font.min,
    marginTop: space.sm,
  },
});
