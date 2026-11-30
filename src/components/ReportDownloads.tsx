import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { API_URL, type ReportLink } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 성적표·결과표 내려받기 (엑셀·PDF). 누를 때마다 10분짜리 링크를 새로 받아 연다 (평가 E5) */
export function ReportDownloads({ title, hint, getLinks }: { title: string; hint?: string; getLinks: () => Promise<{ links: ReportLink[] }> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<ReportLink["fmt"] | null>(null);
  const [err, setErr] = useState("");
  const open = async (fmt: ReportLink["fmt"]) => {
    setErr("");
    setBusy(fmt);
    try {
      const l = (await getLinks()).links.find((x) => x.fmt === fmt);
      if (l) await Linking.openURL(`${API_URL}${l.path}`);
    } catch {
      setErr(t("error_network"));
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <Ionicons name="download-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{title}</Text>
        {(["xlsx", "pdf"] as const).map((f) => (
          <Pressable
            key={f}
            onPress={() => open(f)}
            disabled={!!busy}
            style={({ pressed }) => [styles.btn, (pressed || (busy && busy !== f)) && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${f === "xlsx" ? t("ex_report_excel") : "PDF"}`}
          >
            {busy === f ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name={f === "xlsx" ? "grid-outline" : "document-outline"} size={15} color={colors.primary} />}
            <Text style={styles.btnText}>{f === "xlsx" ? t("ex_report_excel") : "PDF"}</Text>
          </Pressable>
        ))}
      </View>
      {hint ? <Text style={styles.small}>{hint}</Text> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  err: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  btnText: { color: colors.primary, fontSize: 14, fontWeight: "800" },
});
