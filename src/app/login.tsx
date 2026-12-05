import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { verLabel } from "@/lib/appUpdate";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LOGO_BG, Logo } from "@/components/Logo";
import { WeldTip } from "@/components/WeldTip";
import { AppButton, Card, Field, Screen } from "@/components/ui";
import { LANGUAGES } from "@/i18n";
import { goAfterLogin } from "@/lib/afterLogin";
import { authErrorKey, login } from "@/lib/api";
import { CAN_SAVE_PASSWORD, loadSavedLogin, rememberLogin } from "@/lib/savedLogin";
import { useSession } from "@/state/session";
import { colors, space } from "@/theme";

export default function LoginScreen() {
  const { t, i18n } = useTranslation();
  const { signIn, notice, lastLoginId } = useSession();
  const [id, setId] = useState(lastLoginId);
  // 저장된 아이디가 늦게 읽히면 비어 있을 때만 채운다
  useEffect(() => {
    if (lastLoginId) setId((cur) => cur || lastLoginId);
  }, [lastLoginId]);
  const [pw, setPw] = useState("");
  // 아이디·비밀번호 저장 (웹은 아이디만)
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    loadSavedLogin()
      .then((s) => {
        setRemember(s.on);
        if (s.id) setId(s.id);
        if (s.pw) setPw((cur) => cur || s.pw);
      })
      .catch(() => null);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const insets = useSafeAreaInsets();
  const langName = LANGUAGES.find((l) => l.code === i18n.language)?.nativeName ?? "";

  const submit = async () => {
    if (!id.trim() || !pw) return setError(t("login_errorRequired"));
    setError("");
    setBusy(true);
    try {
      const r = await login(id, pw);
      await rememberLogin(remember, id.trim(), pw).catch(() => null);
      await signIn(r.token, r.user);
      goAfterLogin(r.user, t);
    } catch (e) {
      const { key, values } = authErrorKey(e);
      if (key === "auth_err_pending") router.replace("/pending");
      else setError(t(key as "error_network", values));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {/* 맨 위 남색 칸: 로고 그림 바탕과 같은 색이라 로고가 테두리 없이 이어져 보임 (박사 요청 2026-12-05) */}
      <StatusBar style="light" />
      <View style={[styles.hero, { paddingTop: insets.top + space.xs }]}>
        <Pressable style={styles.lang} onPress={() => router.push("/language")}>
          <Ionicons name="globe-outline" size={20} color="#C9D3EA" />
          <Text style={styles.langText}>{langName}</Text>
        </Pressable>
        <View style={styles.brand}>
          {/* 서버를 기다리는 동안 빛·불꽃이 더 빨리 움직임 */}
          <Logo size={168} frame={false} waiting={busy} />
          <Text style={styles.logo}>AI W.E.P</Text>
          <Text style={styles.sub}>{t("common_appSubtitle")}</Text>
        </View>
      </View>

      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle-outline" size={20} color={colors.primary} />
          <Text style={styles.noticeText}>{t(notice === "updated" ? "login_reloginUpdated" : "login_reloginChanged")}</Text>
        </View>
      ) : null}
      <Card style={notice ? styles.form : { ...styles.form, ...styles.formUp }}>
        <Field label={t("login_id")} value={id} onChangeText={setId} autoCorrect={false} />
        <Field label={t("login_password")} value={pw} onChangeText={setPw} secureTextEntry onSubmitEditing={submit} />
        <Pressable
          style={styles.remember}
          onPress={() => setRemember((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: remember }}
          hitSlop={8}
        >
          <Ionicons name={remember ? "checkbox" : "square-outline"} size={22} color={remember ? colors.primary : colors.muted} />
          <Text style={styles.rememberText}>{t(CAN_SAVE_PASSWORD ? "login_remember" : "login_rememberId")}</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <AppButton label={busy ? t("auth_working") : t("login_button")} onPress={submit} disabled={busy} />
        {busy ? <Text style={styles.muted}>{t("auth_waking")}</Text> : null}
        {busy ? <WeldTip /> : null}
      </Card>

      <Pressable onPress={() => router.push("/forgot")} style={{ alignSelf: "center" }}>
        <Text style={styles.link}>{t("login_forgot")}</Text>
      </Pressable>

      <View style={styles.signupRow}>
        <Text style={styles.muted}>{t("login_noAccount")}</Text>
        <Pressable onPress={() => router.push("/signup")}>
          <Text style={styles.link}>{t("login_signup")}</Text>
        </Pressable>
      </View>
      <Text style={styles.ver}>{verLabel(t)}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  remember: { flexDirection: "row", alignItems: "center", gap: space.sm, alignSelf: "flex-start" },
  rememberText: { color: colors.text, fontSize: 15 },
  ver: { alignSelf: "center", color: colors.faint, fontSize: 13, marginTop: 8 },
  lang: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end", minHeight: 40, paddingHorizontal: space.sm },
  langText: { color: "#C9D3EA", fontSize: 15 },
  hero: {
    backgroundColor: LOGO_BG,
    marginHorizontal: -space.lg,
    marginTop: -space.lg,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl + space.lg,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
  },
  brand: { alignItems: "center", gap: 4 },
  logo: { color: "#FFFFFF", fontSize: 34, fontWeight: "900", letterSpacing: 1.5 },
  sub: { color: "#AEBBD6", fontSize: 15 },
  form: { gap: space.md, padding: space.lg },
  // 카드가 남색 칸에 살짝 걸쳐 올라가 하나로 이어져 보이게 (위에 안내 글이 없을 때)
  formUp: { marginTop: -space.xl - space.md },
  signupRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: space.sm, minHeight: 44 },
  muted: { color: colors.muted, textAlign: "center", fontSize: 14, lineHeight: 20 },
  link: { color: colors.primaryText, fontWeight: "800", fontSize: 15, paddingVertical: space.sm },
  notice: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: 12, backgroundColor: colors.primaryDim, borderWidth: 1, borderColor: colors.primary },
  noticeText: { color: colors.text, fontSize: 14, flex: 1, lineHeight: 20 },
  error: { color: colors.danger, fontSize: 14 },
});
