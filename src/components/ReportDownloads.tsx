import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ShareSave } from "@/components/ShareSave";
import { type ReportLink } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/**
 * 성적표·결과표 (PDF·엑셀) 공유·저장 (평가 E5, 2026-12-11 공유·저장으로 바꿈).
 * 누를 때마다 10분짜리 링크를 새로 받는다.
 */
export function ReportDownloads({
  title,
  hint,
  getLinks,
}: {
  title: string;
  hint?: string;
  getLinks: () => Promise<{ links: ReportLink[]; name?: string }>;
}) {
  const { t } = useTranslation();
  const file = (fmt: ReportLink["fmt"]) => async () => {
    const r = await getLinks();
    const l = r.links.find((x) => x.fmt === fmt);
    if (!l) throw new Error("no link");
    return { path: l.path, name: `${r.name || title}.${fmt}` };
  };
  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <Ionicons name="document-text-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{title}</Text>
      </View>
      {hint ? <Text style={styles.small}>{hint}</Text> : null}
      <ShareSave compact fmt="PDF" make={file("pdf")} />
      <ShareSave compact fmt={t("ex_report_excel")} make={file("xlsx")} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
