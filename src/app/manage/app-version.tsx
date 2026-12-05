import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen } from "@/components/ui";
import { getAppVersionAdmin, NetworkError, saveAppVersion, type AppVersionInfo } from "@/lib/api";
import { verLabel } from "@/lib/appUpdate";
import { colors, space } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/**
 * 앱 버전 관리 (시스템관리자만). 화면·기능 수정은 자동 업데이트로 들어가므로,
 * 여기 번호는 앱을 새로 깔아야 하는 설치본이 나왔을 때만 올린다.
 */
export default function AppVersionScreen() {
  useRoleGuide("appVersion");
  const { t } = useTranslation();
  const [v, setV] = useState<AppVersionInfo | null>(null);
  const [latest, setLatest] = useState("");
  const [least, setLeast] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fill = (x: AppVersionInfo) => {
    setV(x);
    setLatest(String(x.latest_build));
    setLeast(String(x.min_build));
  };

  useEffect(() => {
    getAppVersionAdmin()
      .then(fill)
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const save = async () => {
    if (!v) return;
    const lb = Math.max(0, parseInt(latest, 10) || 0);
    const mb = Math.max(0, parseInt(least, 10) || 0);
    if (mb > lb) return setMsg({ ok: false, text: t("av_errMin") });
    const urls = [v.android_url, v.ios_url, v.page_url].filter(Boolean);
    if (urls.some((u) => !u.startsWith("https://"))) return setMsg({ ok: false, text: t("av_errUrl") });
    setBusy(true);
    setMsg(null);
    try {
      fill(await saveAppVersion({ ...v, latest_build: lb, min_build: mb }));
      setMsg({ ok: true, text: t("av_saved") });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({
        ok: false,
        text: code === "min_over_latest" ? t("av_errMin") : code === "bad_url" ? t("av_errUrl") : t("error_network"),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Body muted>{t("av_mine", { v: verLabel(t) })}</Body>
      {!v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {v ? (
        <>
          <Card style={styles.card}>
            <Field label={t("av_latest")} value={latest} onChangeText={setLatest} keyboardType="number-pad" />
            <Text style={styles.hint}>{t("av_latestHint")}</Text>
            <Field label={t("av_min")} value={least} onChangeText={setLeast} keyboardType="number-pad" />
            <Text style={styles.hint}>{t("av_minHint")}</Text>
          </Card>
          <Card style={styles.card}>
            <Field label={t("av_notice")} value={v.notice} onChangeText={(s) => setV({ ...v, notice: s })} maxLength={200} />
            <Field label={t("av_page")} value={v.page_url} onChangeText={(s) => setV({ ...v, page_url: s })} />
            <Field label={t("av_android")} value={v.android_url} onChangeText={(s) => setV({ ...v, android_url: s })} />
            <Field label={t("av_ios")} value={v.ios_url} onChangeText={(s) => setV({ ...v, ios_url: s })} />
          </Card>
          <AppButton label={t("av_save")} icon="save-outline" onPress={save} disabled={busy} />
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
