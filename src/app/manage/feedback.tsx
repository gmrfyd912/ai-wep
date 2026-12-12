import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, ListRow, Screen, SectionTitle } from "@/components/ui";
import { feedbackErrorKey, getFeedbackSettings, getServerErrors, saveFeedbackSettings, type FeedbackSettings, type ServerErrorRow } from "@/lib/api";
import { loadFeedbackOn } from "@/lib/feedback";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 문의하기 설정(시스템 관리자) + 서버 오류 모음(관리하는 사람). 숫자는 모두 예시 값 */
export default function FeedbackSettingsScreen() {
  useGuide("admin.feedbackSettings");
  const { t } = useTranslation();
  const { user } = useSession();
  const isAdmin = user?.role === "admin";
  const [v, setV] = useState<FeedbackSettings | null>(null);
  const [errs, setErrs] = useState<ServerErrorRow[] | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (isAdmin) getFeedbackSettings().then(setV).catch((e) => setError(t(feedbackErrorKey(e) as "error_network")));
    getServerErrors(7)
      .then((r) => setErrs(r.items))
      .catch(() => setErrs([]));
  }, [isAdmin, t]);

  const save = async (next: FeedbackSettings) => {
    setError("");
    setSaved(false);
    if (!HM.test(next.weekly_time)) return setError(t("fb_err_bad_time"));
    try {
      setV(await saveFeedbackSettings(next));
      loadFeedbackOn(true);
      setSaved(true);
    } catch (e) {
      setError(t(feedbackErrorKey(e) as "error_network"));
    }
  };

  const set = <K extends keyof FeedbackSettings>(k: K, x: FeedbackSettings[K]) => v && setV({ ...v, [k]: x });
  const num = (k: "daily_limit" | "max_photos" | "photo_keep_days" | "done_show_days") => (s: string) => set(k, parseInt(s.replace(/\D/g, "") || "0", 10));

  return (
    <Screen footer={isAdmin && v ? <AppButton label={t("fb_setSave")} icon="save-outline" onPress={() => save(v)} /> : undefined}>
      {isAdmin ? (
        !v ? (
          error ? <Text style={styles.err}>{error}</Text> : <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <Card>
              <Row label={t("fb_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
              <Text style={styles.hint}>{t("fb_setOnHint")}</Text>
            </Card>
            <Card style={{ gap: space.xs }}>
              <Row label={t("fb_setNotify")} value={v.notify_admin} onChange={(x) => set("notify_admin", x)} />
              <Text style={styles.hint}>{t("fb_setNotifyHint")}</Text>
              <Row label={t("fb_setWeekly")} value={v.weekly} onChange={(x) => set("weekly", x)} />
              {v.weekly ? <Num label={t("fb_setWeeklyTime")} value={v.weekly_time} onChange={(x) => set("weekly_time", x)} /> : null}
              <Text style={styles.hint}>{t("fb_setWeeklyHint")}</Text>
            </Card>
            <Card style={{ gap: space.xs }}>
              <Row label={t("fb_setTranslate")} value={v.translate} onChange={(x) => set("translate", x)} />
              <Row label={t("fb_setSimilar")} value={v.similar_ai} onChange={(x) => set("similar_ai", x)} />
              <Text style={styles.hint}>{t("fb_setAiHint")}</Text>
            </Card>
            <Card style={{ gap: space.xs }}>
              <Num label={t("fb_setDaily")} value={String(v.daily_limit)} onChange={num("daily_limit")} />
              <Num label={t("fb_setPhotos")} value={String(v.max_photos)} onChange={num("max_photos")} />
              <Num label={t("fb_setKeep")} value={String(v.photo_keep_days)} onChange={num("photo_keep_days")} />
              <Num label={t("fb_setDoneShow")} value={String(v.done_show_days)} onChange={num("done_show_days")} />
              <Text style={styles.hint}>{t("fb_setNumHint")}</Text>
            </Card>
            <Card style={{ gap: space.xs }}>
              <Row label={t("fb_setErrors")} value={v.collect_errors} onChange={(x) => set("collect_errors", x)} />
              <Text style={styles.hint}>{t("fb_setErrorsHint")}</Text>
              <Text style={styles.hint}>{v.hook_ready ? t("fb_setHookOn") : t("fb_setHookOff")}</Text>
            </Card>
            <ListRow icon="chatbox-ellipses-outline" title={t("fb_title")} desc={t("fb_desc")} onPress={() => router.push("/feedback")} />
            {saved ? <Body muted>{t("fb_saved")}</Body> : null}
            {error ? <Text style={styles.err}>{error}</Text> : null}
          </>
        )
      ) : null}

      <SectionTitle>{t("fb_errTitle")}</SectionTitle>
      <Body muted>{t("fb_errIntro")}</Body>
      {errs === null ? (
        <ActivityIndicator color={colors.primary} />
      ) : errs.length ? (
        <Card style={{ gap: space.sm }}>
          {errs.map((e) => (
            <View key={`${e.path}|${e.code}`} style={styles.errRow}>
              <Text style={styles.errCount}>{e.count}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.errPath}>{e.path}</Text>
                <Text style={styles.errCode} numberOfLines={2}>
                  {[e.code, e.message].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
          ))}
        </Card>
      ) : (
        <Body muted>{t("fb_errNone")}</Body>
      )}
    </Screen>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} accessibilityLabel={label} />
    </View>
  );
}

function Num({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} style={styles.num} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 6 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  num: { width: 84, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, textAlign: "center", color: colors.text, fontSize: font.body },
  err: { color: colors.danger },
  errRow: { flexDirection: "row", gap: space.md, alignItems: "center" },
  errCount: { width: 40, textAlign: "center", fontSize: 18, fontWeight: "800", color: colors.danger },
  errPath: { fontSize: font.sub, fontWeight: "700", color: colors.text },
  errCode: { fontSize: font.min, color: colors.muted },
});
