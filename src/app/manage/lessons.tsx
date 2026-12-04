import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen } from "@/components/ui";
import { CAPTION_URL, getLessonSettings, NetworkError, saveLessonSettings, type LessonSettingsInfo } from "@/lib/api";
import { colors, space } from "@/theme";

/** 수업 듣기 웰디 설정 (시스템관리자만): 켜기/끄기, 보관 기간, 반마다 한 달 시간 한도, 용접 용어 추가 */
export default function LessonSettingsScreen() {
  const { t } = useTranslation();
  const [v, setV] = useState<LessonSettingsInfo | null>(null);
  const [days, setDays] = useState("");
  const [hours, setHours] = useState("");
  const [rt, setRt] = useState("5");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getLessonSettings()
      .then((r) => {
        setV(r);
        setDays(String(r.keep_days));
        setHours(String(r.month_hours));
        setRt(String(r.caption_rt));
      })
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const save = async () => {
    if (!v) return;
    const d = Number(days);
    const h = Number(hours);
    if (!Number.isInteger(d) || d < 1 || d > 365) return setMsg({ ok: false, text: t("lset_errDays") });
    if (!Number.isInteger(h) || h < 0 || h > 744) return setMsg({ ok: false, text: t("lset_errHours") });
    const n = Number(rt);
    if (!Number.isInteger(n) || n < 0 || n > 5) return setMsg({ ok: false, text: t("lset_errCaption") });
    setBusy(true);
    setMsg(null);
    try {
      const r = await saveLessonSettings({ on: v.on, summary: v.summary, keep_days: d, month_hours: h, terms: v.terms, caption: v.caption, caption_rt: n, caption_phone: v.caption_phone });
      setV({ ...v, ...r });
      setMsg({ ok: true, text: t("av_saved") });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({ ok: false, text: code === "lesson_bad_days" ? t("lset_errDays") : code === "lesson_bad_hours" ? t("lset_errHours") : t("error_network") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Body muted>{t("lset_intro")}</Body>
      {!v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {v ? (
        <>
          {!v.has_key ? <Text style={{ color: colors.danger }}>{t("lset_noKey")}</Text> : null}
          <Card style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>{t("lset_on")}</Text>
              <Switch
                value={v.on}
                onValueChange={(b) => setV({ ...v, on: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("lset_on")}
              />
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>{t("lset_summary")}</Text>
              <Switch
                value={v.summary}
                onValueChange={(b) => setV({ ...v, summary: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("lset_summary")}
              />
            </View>
            <Text style={styles.hint}>{t("lset_summaryHint")}</Text>
          </Card>
          <Card style={styles.card}>
            <Field label={t("lset_days")} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={3} />
            <Text style={styles.hint}>{t("lset_daysHint")}</Text>
            <Field label={t("lset_hours")} value={hours} onChangeText={setHours} keyboardType="number-pad" maxLength={3} />
            <Text style={styles.hint}>{t("lset_hoursHint")}</Text>
          </Card>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>{t("lset_caption")}</Text>
              <Switch
                value={v.caption}
                onValueChange={(b) => setV({ ...v, caption: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("lset_caption")}
              />
            </View>
            <Text style={styles.hint}>{t("lset_captionHint", { url: CAPTION_URL })}</Text>
            <Field label={t("lset_captionRt")} value={rt} onChangeText={setRt} keyboardType="number-pad" maxLength={1} />
            <Text style={styles.hint}>{t("lset_captionRtHint")}</Text>
            <View style={styles.row}>
              <Text style={styles.label}>{t("lset_capPhone")}</Text>
              <Switch
                value={v.caption_phone}
                onValueChange={(b) => setV({ ...v, caption_phone: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("lset_capPhone")}
              />
            </View>
            <Text style={styles.hint}>{t("lset_capPhoneHint")}</Text>
          </Card>
          <Card style={styles.card}>
            <Field label={t("lset_terms")} value={v.terms} onChangeText={(s) => setV({ ...v, terms: s })} multiline maxLength={3000} />
            <Text style={styles.hint}>{t("lset_termsHint", { base: v.base_terms, book: v.book_terms })}</Text>
          </Card>
          <Text style={styles.hint}>
            {t("lset_used", { n: v.month_lessons, h: Math.floor(v.month_used_s / 3600), m: Math.floor((v.month_used_s % 3600) / 60) })}
          </Text>
          <AppButton label={t("av_save")} icon="save-outline" onPress={save} disabled={busy} />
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
