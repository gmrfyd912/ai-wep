import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen } from "@/components/ui";
import { getMeetingSettings, saveMeetingSettings, type MeetingSettings } from "@/lib/api";
import { colors, space } from "@/theme";

/** 회의 듣기 설정 (시스템관리자만): 켜기/끄기, 한 사람당 한 달 회의 시간 한도 */
export default function MeetingSettingsScreen() {
  const { t } = useTranslation();
  const [v, setV] = useState<(MeetingSettings & { month_used_s: number; month_meetings: number }) | null>(null);
  const [hours, setHours] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getMeetingSettings()
      .then((r) => {
        setV(r);
        setHours(String(r.month_hours));
      })
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const save = async () => {
    if (!v) return;
    const h = Number(hours);
    if (!Number.isInteger(h) || h < 0 || h > 300) return setMsg({ ok: false, text: t("mt_setErrHours") });
    setMsg(null);
    try {
      const r = await saveMeetingSettings({ on: v.on, month_hours: h });
      setV({ ...v, ...r });
      setMsg({ ok: true, text: t("av_saved") });
    } catch {
      setMsg({ ok: false, text: t("error_network") });
    }
  };

  return (
    <Screen>
      <Body muted>{t("mt_setIntro")}</Body>
      {!v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {v ? (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>{t("mt_setOn")}</Text>
              <Switch
                value={v.on}
                onValueChange={(b) => setV({ ...v, on: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("mt_setOn")}
              />
            </View>
            <Field label={t("mt_setHours")} value={hours} onChangeText={setHours} keyboardType="number-pad" placeholder="20" />
            <Text style={styles.meta}>
              {t("mt_setUsed", { h: Math.floor(v.month_used_s / 3600), m: Math.floor((v.month_used_s % 3600) / 60), n: v.month_meetings })}
            </Text>
          </Card>
          <AppButton label={t("common_save")} icon="checkmark-outline" onPress={save} />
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
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
