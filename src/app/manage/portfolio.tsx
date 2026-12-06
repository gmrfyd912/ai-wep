import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, ListRow, Screen } from "@/components/ui";
import { getPfSettings, pfErrorKey, savePfSettings, type PfSettings } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 관리자: 수료 포트폴리오 켜기/끄기, 교육생이 직접 만들기, QR 확인 페이지, 교육기관 이름 */
export default function PortfolioSettingsScreen() {
  const { t } = useTranslation();
  const [v, setV] = useState<PfSettings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getPfSettings()
      .then(setV)
      .catch((e) => setError(t(pfErrorKey(e) as "error_network")));
  }, [t]);

  const save = async (next: PfSettings) => {
    setError("");
    setSaved(false);
    try {
      setV(await savePfSettings(next));
      setSaved(true);
    } catch (e) {
      setError(t(pfErrorKey(e) as "error_network"));
    }
  };

  if (!v) {
    return <Screen>{error ? <Text style={{ color: colors.danger }}>{error}</Text> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }
  return (
    <Screen footer={<AppButton label={t("pf_save")} icon="save-outline" onPress={() => save(v)} />}>
      <Card>
        <Row label={t("pf_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
        <Text style={styles.hint}>{t("pf_setOnHint")}</Text>
      </Card>
      {v.on ? (
        <>
          <Card style={{ gap: space.sm }}>
            <Row label={t("pf_setSelf")} value={v.self_make} onChange={(x) => setV({ ...v, self_make: x })} />
            <Text style={styles.hint}>{t("pf_setSelfHint")}</Text>
            <Row label={t("pf_setVerify")} value={v.verify_on} onChange={(x) => setV({ ...v, verify_on: x })} />
            <Text style={styles.hint}>{t("pf_setVerifyHint")}</Text>
          </Card>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.label}>{t("pf_setOrg")}</Text>
            <TextInput
              value={v.org_name}
              onChangeText={(x) => setV({ ...v, org_name: x })}
              maxLength={60}
              placeholder={t("pf_setOrgExample")}
              placeholderTextColor={colors.faint}
              style={styles.input}
              accessibilityLabel={t("pf_setOrg")}
            />
            <Text style={styles.hint}>{t("pf_setOrgHint")}</Text>
          </Card>
          <ListRow icon="briefcase-outline" title={t("pf_courseTitle")} desc={t("pf_courseDesc")} onPress={() => router.push("/portfolio-course")} />
        </>
      ) : null}
      {saved ? <Body muted>{t("pf_settingsSaved")}</Body> : null}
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

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 6 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: space.sm, color: colors.text, fontSize: font.body },
});
