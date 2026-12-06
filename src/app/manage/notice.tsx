import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, ListRow, Screen } from "@/components/ui";
import { getNoticeSettings, noticeErrorKey, saveNoticeSettings, type NoticeSettings } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 관리자: 공지·일정 게시판 켜기/끄기(기본 꺼짐), 교사 쓰기, 번역, 공휴일, 휴일에 쉬기, 알림 시각 */
export default function NoticeSettingsScreen() {
  useGuide("admin.noticeSettings");
  const { t } = useTranslation();
  const [v, setV] = useState<NoticeSettings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getNoticeSettings()
      .then(setV)
      .catch((e) => setError(t(noticeErrorKey(e) as "error_network")));
  }, [t]);

  const save = async (next: NoticeSettings) => {
    setError("");
    setSaved(false);
    if (![next.remind_eve, next.remind_morning, next.unread_time].every((x) => HM.test(x))) return setError(t("nb_err_bad_time"));
    try {
      setV(await saveNoticeSettings(next));
      setSaved(true);
    } catch (e) {
      setError(t(noticeErrorKey(e) as "error_network"));
    }
  };

  if (!v) {
    return <Screen>{error ? <Text style={{ color: colors.danger }}>{error}</Text> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }
  const set = <K extends keyof NoticeSettings>(k: K, x: NoticeSettings[K]) => setV({ ...v, [k]: x });
  return (
    <Screen footer={<AppButton label={t("nb_setSave")} icon="save-outline" onPress={() => save(v)} />}>
      <Card>
        <Row label={t("nb_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
        <Text style={styles.hint}>{t("nb_setOnHint")}</Text>
      </Card>
      {v.on ? (
        <>
          <Card style={{ gap: space.xs }}>
            <Row label={t("nb_setTeacher")} value={v.teacher_write} onChange={(x) => set("teacher_write", x)} />
            <Text style={styles.hint}>{t("nb_setTeacherHint")}</Text>
            <Row label={t("nb_setTranslate")} value={v.translate} onChange={(x) => set("translate", x)} />
            <Text style={styles.hint}>{t("nb_setTranslateHint")}</Text>
          </Card>
          <Card style={{ gap: space.xs }}>
            <Row label={t("nb_setHolidays")} value={v.holidays} onChange={(x) => set("holidays", x)} />
            <Row label={t("nb_setPause")} value={v.holiday_pause} onChange={(x) => set("holiday_pause", x)} />
            <Text style={styles.hint}>{t("nb_setPauseHint")}</Text>
          </Card>
          <Card style={{ gap: space.xs }}>
            <Time label={t("nb_setEve")} value={v.remind_eve} onChange={(x) => set("remind_eve", x)} />
            <Time label={t("nb_setMorning")} value={v.remind_morning} onChange={(x) => set("remind_morning", x)} />
            <Text style={styles.hint}>{t("nb_setRemindHint")}</Text>
            <Row label={t("nb_setUnread")} value={v.remind_unread} onChange={(x) => set("remind_unread", x)} />
            {v.remind_unread ? <Time label={t("nb_setUnreadTime")} value={v.unread_time} onChange={(x) => set("unread_time", x)} /> : null}
            <Text style={styles.hint}>{t("nb_setUnreadHint")}</Text>
          </Card>
          <ListRow icon="megaphone-outline" title={t("nb_title")} desc={t("nb_desc")} onPress={() => router.push("/notices")} />
        </>
      ) : null}
      {saved ? <Body muted>{t("nb_saved")}</Body> : null}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
    </Screen>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} />
    </View>
  );
}

function Time({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} style={styles.num} placeholder="18:00" accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 6 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  num: { width: 84, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, textAlign: "center", color: colors.text, fontSize: font.body },
});
