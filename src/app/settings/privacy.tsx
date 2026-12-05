import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { LegalBody } from "@/components/Legal";
import { Card, Chips, Screen } from "@/components/ui";
import { legalDoc, PRIVACY_URL } from "@/legal";
import { API_URL, myExportLink, setAiTraining } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

/** 설정 › 개인정보처리방침: 내 동의 내역 · AI 학습 켜기/끄기 · 내 정보 내려받기 · 방침/약관 본문 (로그인 전에도 볼 수 있음) */
export default function PrivacyScreen() {
  const { t, i18n } = useTranslation();
  const { user, setUser } = useSession();
  const doc = legalDoc(i18n.language);
  const [tab, setTab] = useState<"privacy" | "terms">("privacy");
  const [busy, setBusy] = useState<"ai" | "export" | null>(null);
  const [msg, setMsg] = useState("");

  const toggleAi = async (on: boolean) => {
    setBusy("ai");
    setMsg("");
    try {
      setUser(await setAiTraining(on));
    } catch {
      setMsg(t("error_network"));
    } finally {
      setBusy(null);
    }
  };
  const download = async () => {
    setBusy("export");
    setMsg("");
    try {
      const { path } = await myExportLink();
      await Linking.openURL(`${API_URL}${path}`);
    } catch {
      setMsg(t("error_network"));
    } finally {
      setBusy(null);
    }
  };
  const when = user?.consented_at ? new Date(user.consented_at).toLocaleDateString(i18n.language) : null;

  return (
    <Screen>
      {user && user.role !== "admin" ? (
        <Card style={{ gap: space.md }}>
          <Text style={styles.title}>{t("pv_mine")}</Text>
          <Text style={styles.body}>
            {when ? t("pv_agreedAt", { date: when, version: user.consent_version }) : t("pv_notYet")}
          </Text>
          <View style={styles.row}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.label}>{t("pv_aiToggle")}</Text>
              <Text style={styles.small}>{t("pv_aiHint")}</Text>
            </View>
            {busy === "ai" ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <Switch value={!!user.ai_training} onValueChange={toggleAi} trackColor={{ true: colors.primary }} accessibilityLabel={t("pv_aiToggle")} />
            )}
          </View>
          <Pressable onPress={download} disabled={!!busy} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.7 }]} accessibilityRole="button">
            {busy === "export" ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="download-outline" size={20} color={colors.primary} />}
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t("pv_export")}</Text>
              <Text style={styles.small}>{t("pv_exportHint")}</Text>
            </View>
          </Pressable>
          {msg ? <Text style={styles.err}>{msg}</Text> : null}
        </Card>
      ) : null}

      <Chips<"privacy" | "terms">
        options={[
          { value: "privacy", label: doc.privacyTitle },
          { value: "terms", label: doc.termsTitle },
        ]}
        value={tab}
        onChange={setTab}
      />
      <Card style={{ gap: space.md }}>
        <Text style={styles.small}>{doc.effective}</Text>
        {doc.note ? <Text style={styles.small}>{doc.note}</Text> : null}
        <LegalBody sections={tab === "terms" ? doc.terms : doc.privacy} />
      </Card>
      <Pressable onPress={() => Linking.openURL(`${PRIVACY_URL}?lang=${i18n.language}`)} style={styles.web} accessibilityRole="link">
        <Ionicons name="open-outline" size={16} color={colors.primaryText} />
        <Text style={styles.webText}>{t("pv_web")}</Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  body: { color: colors.text, fontSize: font.body, lineHeight: 22 },
  label: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  err: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  btn: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  web: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: space.md },
  webText: { color: colors.primaryText, fontSize: 14, fontWeight: "800", textDecorationLine: "underline" },
});
