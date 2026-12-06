import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, ListRow, Screen } from "@/components/ui";
import { authErrorKey, getAttendSettings, saveAttendSettings, type AttendSettings } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** 관리자: 출석 체크 켜기/끄기, 지각·마감 분, 한 휴대폰 한 사람, '웰디의 조선소' 출석 보상 */
export default function AttendanceSettings() {
  useGuide("admin.attendSettings");
  const { t } = useTranslation();
  const [v, setV] = useState<AttendSettings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getAttendSettings()
      .then(setV)
      .catch((e) => setError(t(authErrorKey(e).key as "error_network")));
  }, [t]);

  const save = async (next: AttendSettings) => {
    setError("");
    setSaved(false);
    try {
      setV(await saveAttendSettings(next));
      setSaved(true);
    } catch (e) {
      setError(t(authErrorKey(e).key as "error_network"));
    }
  };

  if (!v) {
    return <Screen>{error ? <Text style={{ color: colors.danger }}>{error}</Text> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }
  const set = (k: keyof AttendSettings, x: unknown) => setV({ ...v, [k]: x });
  return (
    <Screen footer={<AppButton label={t("at_save")} icon="save-outline" onPress={() => save(v)} />}>
      <Card>
        <Row label={t("at_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
        <Text style={styles.hint}>{t("at_setOnHint")}</Text>
      </Card>
      {v.on ? (
        <>
          <Card style={{ gap: space.sm }}>
            <Num label={t("at_setLate")} value={v.late_min} onChange={(x) => set("late_min", x)} unit={t("at_min")} />
            <Num label={t("at_setClose")} value={v.close_min} onChange={(x) => set("close_min", x)} unit={t("at_min")} />
            <Text style={styles.hint}>{t("at_setTimeHint")}</Text>
            <Row label={t("at_setOneDevice")} value={v.one_device} onChange={(x) => set("one_device", x)} />
            <Text style={styles.hint}>{t("at_setOneDeviceHint")}</Text>
          </Card>
          <Card style={{ gap: space.sm }}>
            <Row label={t("at_setReward", { name: t("gm_title") })} value={v.reward_on} onChange={(x) => set("reward_on", x)} />
            {v.reward_on ? (
              <>
                <Num label={t("at_setRewardSteel")} value={v.reward_steel} onChange={(x) => set("reward_steel", x)} unit={t("gm_steel")} />
                <Num label={t("at_setWeekDays")} value={v.week_days} onChange={(x) => set("week_days", x)} unit={t("at_days")} />
                <Num label={t("at_setWeekSteel")} value={v.week_steel} onChange={(x) => set("week_steel", x)} unit={t("gm_steel")} />
                <Text style={styles.hint}>{t("at_setRewardHint")}</Text>
              </>
            ) : null}
          </Card>
          <ListRow icon="grid-outline" title={t("at_bookTitle")} desc={t("at_bookDesc")} onPress={() => router.push("/attendance")} />
        </>
      ) : null}
      {saved ? <Body muted>{t("at_saved")}</Body> : null}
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

function Num({ label, value, onChange, unit }: { label: string; value: number; onChange: (v: number) => void; unit: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={String(value)}
        onChangeText={(x) => onChange(Number(x.replace(/\D/g, "")) || 0)}
        keyboardType="number-pad"
        style={styles.num}
        accessibilityLabel={label}
      />
      <Text style={styles.unit}>{unit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 6 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  num: { width: 76, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, textAlign: "center", color: colors.text, fontSize: font.body },
  unit: { color: colors.muted, fontSize: font.sub, width: 40 },
});
