import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen } from "@/components/ui";
import { getPushSettings, NetworkError, savePushSettings, testPush, type PushSettings } from "@/lib/api";
import { colors, space } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/** 휴대폰 알림 (시스템관리자만): 종류별 켜기/끄기, 매일 문제 알림 시각, 내 휴대폰으로 시험 알림 */
export default function PushSettingsScreen() {
  useRoleGuide("push");
  const { t } = useTranslation();
  const [v, setV] = useState<PushSettings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getPushSettings()
      .then(setV)
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const save = async () => {
    if (!v) return;
    if (!/^\d{1,2}:\d{1,2}$/.test(v.daily_time.trim())) return setMsg({ ok: false, text: t("push_errTime") });
    setBusy(true);
    setMsg(null);
    try {
      const r = await savePushSettings({ ...v, daily_time: v.daily_time.trim() });
      setV({ ...v, ...r });
      setMsg({ ok: true, text: t("av_saved") });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({ ok: false, text: code === "bad_time" ? t("push_errTime") : t("error_network") });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await testPush();
      setMsg(r.sent > 0 ? { ok: true, text: t("push_testSent", { n: r.sent }) } : { ok: false, text: t("push_testNone") });
    } catch {
      setMsg({ ok: false, text: t("error_network") });
    } finally {
      setBusy(false);
    }
  };

  const row = (key: "live_ox" | "daily" | "launch" | "lesson_summary" | "photo_done" | "signup", label: string) =>
    v ? (
      <View style={styles.row}>
        <Text style={styles.label}>{label}</Text>
        <Switch
          value={v[key] ?? true}
          onValueChange={(b) => setV({ ...v, [key]: b })}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={label}
        />
      </View>
    ) : null;

  return (
    <Screen>
      <Body muted>{t("push_intro")}</Body>
      {!v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {v ? (
        <>
          <Card style={styles.card}>
            {row("live_ox", t("push_liveOx"))}
            {row("daily", t("push_daily"))}
            {row("launch", t("push_launch"))}
            {row("lesson_summary", t("push_lessonSummary"))}
            {"photo_done" in v ? row("photo_done", t("push_photoDone")) : null}
            {"signup" in v ? row("signup", t("push_signup")) : null}
          </Card>
          <Card style={styles.card}>
            <Field label={t("push_dailyTime")} value={v.daily_time} onChangeText={(s) => setV({ ...v, daily_time: s })} maxLength={5} />
            <Text style={styles.hint}>{t("push_dailyTimeHint")}</Text>
          </Card>
          <Text style={styles.hint}>{t("push_devices", { n: v.devices ?? 0 })}</Text>
          <AppButton label={t("av_save")} icon="save-outline" onPress={save} disabled={busy} />
          <AppButton label={t("push_test")} icon="notifications-outline" onPress={test} disabled={busy} variant="secondary" />
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, minHeight: 44 },
  label: { flex: 1, color: colors.text, fontSize: 15 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
