import { useCallback, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { ConsentChecks } from "@/components/Legal";
import { AppButton, Body, BusyOverlay, Card, Screen } from "@/components/ui";
import { goAfterLogin } from "@/lib/afterLogin";
import { authErrorKey, giveConsent, type ConsentForm } from "@/lib/api";
import { useLogout, useSession } from "@/state/session";
import { colors, space } from "@/theme";

/** 이미 가입한 사람: 개인정보처리방침·이용약관 동의 (처음 한 번, 방침이 크게 바뀌면 다시). 동의 전에는 다른 화면으로 못 간다 */
export default function ConsentScreen() {
  const { t } = useTranslation();
  const { user, setUser } = useSession();
  const { busy: loggingOut, failed: logoutFailed, logout } = useLogout();
  const [form, setForm] = useState<ConsentForm | null>(null);
  const [error, setError] = useState("");
  const onChange = useCallback((f: ConsentForm | null) => setForm(f), []);

  if (!user) return null;
  const again = !!user.consent_version; // 예전 판에 동의했던 사람 = 방침이 바뀜

  const submit = async () => {
    if (!form) return setError(t("cs_needRequired"));
    setError("");
    try {
      const me = await giveConsent(form);
      setUser(me);
      goAfterLogin(me, t);
    } catch (e) {
      const { key, values } = authErrorKey(e);
      setError(t(key as "error_network", values));
    }
  };

  return (
    <Screen>
      <Card style={{ gap: space.md }}>
        <Text style={styles.title}>{t("cs_title")}</Text>
        <Body muted>{again ? t("cs_changed") : t("cs_first")}</Body>
        <ConsentChecks onChange={onChange} />
      </Card>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <AppButton label={t("cs_submit")} onPress={submit} disabled={!form} />
      {logoutFailed ? <Text style={styles.error}>{t("logout_failed")}</Text> : null}
      <AppButton label={t("settings_logout")} variant="secondary" onPress={logout} disabled={loggingOut} />
      <BusyOverlay visible={loggingOut} label={t("logout_busy")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 20, fontWeight: "800" },
  error: { color: colors.danger, fontSize: 14, fontWeight: "700", textAlign: "center" },
});
