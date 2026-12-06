import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { itemLabel } from "@/components/Safety";
import { AppButton, Body, Card, ListRow, Screen, SectionTitle } from "@/components/ui";
import { authErrorKey, getSafetySettings, saveSafetySettings, type SafetySettings } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const PPE = ["clothes", "boots", "lace", "earplug", "hood", "dustmask", "helmet", "mask", "apron", "sleeves", "gloves"];

/** 관리자: 안전 점검 켜기/끄기(기본 꺼짐), 실습장, 알림 시각, 보호구 항목, 사진 AI, 실습 사진 막기, 안전 OX·'웰디의 조선소' 보상 */
export default function SafetySettingsScreen() {
  useGuide("admin.safetySettings");
  const { t, i18n } = useTranslation();
  const [v, setV] = useState<SafetySettings | null>(null);
  const [rooms, setRooms] = useState("");
  const [extra, setExtra] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getSafetySettings()
      .then((x) => {
        setV(x);
        setRooms(x.rooms.join(", "));
      })
      .catch((e) => setError(t(authErrorKey(e).key as "error_network")));
  }, [t]);

  const save = async (next: SafetySettings) => {
    setError("");
    setSaved(false);
    try {
      const x = await saveSafetySettings({ ...next, rooms: rooms.split(/[,，]/).map((r) => r.trim()).filter(Boolean) });
      setV(x);
      setRooms(x.rooms.join(", "));
      setSaved(true);
    } catch (e) {
      setError(t(authErrorKey(e).key as "error_network"));
    }
  };

  if (!v) {
    return <Screen>{error ? <Text style={{ color: colors.danger }}>{error}</Text> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }
  const set = (k: keyof SafetySettings, x: unknown) => setV({ ...v, [k]: x });
  const togglePpe = (k: string) => set("ppe_off", v.ppe_off.includes(k) ? v.ppe_off.filter((x) => x !== k) : [...v.ppe_off, k]);
  const all = [...PPE.map((k) => ({ key: k })), ...v.ppe_extra];
  return (
    <Screen footer={<AppButton label={t("common_save")} icon="save-outline" onPress={() => save(v)} />}>
      <Card>
        <Row label={t("sf_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
        <Text style={styles.hint}>{t("sf_setOnHint")}</Text>
      </Card>
      {v.on ? (
        <>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.label}>{t("sf_setRooms")}</Text>
            <TextInput value={rooms} onChangeText={setRooms} style={styles.input} accessibilityLabel={t("sf_setRooms")} />
            <Text style={styles.hint}>{t("sf_setRoomsHint")}</Text>
            <Time label={t("sf_setOpenBy")} value={v.open_by} onChange={(x) => set("open_by", x)} />
            <Time label={t("sf_setCloseBy")} value={v.close_by} onChange={(x) => set("close_by", x)} />
            <Text style={styles.hint}>{t("sf_setTimeHint")}</Text>
          </Card>
          <SectionTitle>{t("sf_setPpe")}</SectionTitle>
          <Card style={{ gap: 2 }}>
            <Text style={styles.hint}>{t("sf_setPpeHint")}</Text>
            {all.map((it, k) => (
              <View key={it.key} style={styles.row}>
                <Text style={styles.label}>
                  {k + 1}. {itemLabel(t, it, i18n.language)}
                </Text>
                {"label" in it ? (
                  <Pressable onPress={() => set("ppe_extra", v.ppe_extra.filter((x) => x.key !== it.key))} hitSlop={8} accessibilityLabel={t("sf_rowDelete")}>
                    <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  </Pressable>
                ) : null}
                <Switch value={!v.ppe_off.includes(it.key)} onValueChange={() => togglePpe(it.key)} trackColor={{ true: colors.primary, false: colors.border }} />
              </View>
            ))}
            <View style={[styles.row, { gap: space.sm }]}>
              <TextInput value={extra} onChangeText={setExtra} placeholder={t("sf_setExtraPh")} placeholderTextColor={colors.faint} style={[styles.input, { flex: 1 }]} />
              <Pressable
                onPress={() => {
                  if (!extra.trim()) return;
                  set("ppe_extra", [...v.ppe_extra, { key: "", label: { ko: extra.trim() } }]);
                  setExtra("");
                }}
                hitSlop={8}
                accessibilityLabel={t("sf_setExtraAdd")}
              >
                <Ionicons name="add-circle" size={30} color={colors.primary} />
              </Pressable>
            </View>
            <Text style={styles.hint}>{t("sf_setExtraHint")}</Text>
          </Card>
          <Card style={{ gap: space.sm }}>
            <Row label={t("sf_setPhotoAi")} value={v.photo_ai} onChange={(x) => set("photo_ai", x)} />
            <Text style={styles.hint}>{t("sf_setPhotoAiHint")}</Text>
            <Row label={t("sf_setBlock")} value={v.block_upload} onChange={(x) => set("block_upload", x)} />
            <Text style={styles.hint}>{t("sf_setBlockHint")}</Text>
          </Card>
          <Card style={{ gap: space.sm }}>
            <Row label={t("sf_setQuiz", { name: t("gm_title") })} value={v.quiz_on} onChange={(x) => set("quiz_on", x)} />
            <Num label={t("sf_setRewardSteel")} value={v.reward_steel} onChange={(x) => set("reward_steel", x)} unit={t("gm_steel")} />
            <Num label={t("sf_setWeekDays")} value={v.week_days} onChange={(x) => set("week_days", x)} unit={t("at_days")} />
            <Num label={t("sf_setWeekSteel")} value={v.week_steel} onChange={(x) => set("week_steel", x)} unit={t("gm_steel")} />
            <Text style={styles.hint}>{t("sf_setRewardHint")}</Text>
          </Card>
          <ListRow icon="shield-checkmark-outline" title={t("sf_courseTitle")} desc={t("sf_courseDesc")} onPress={() => router.push("/safety-course")} />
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

function Time({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} style={styles.num} maxLength={5} accessibilityLabel={label} />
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
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: 10, color: colors.text, fontSize: font.body },
  num: { width: 76, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, textAlign: "center", color: colors.text, fontSize: font.body },
  unit: { color: colors.muted, fontSize: font.sub, width: 40 },
});
