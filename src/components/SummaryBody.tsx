import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui";
import type { LessonSummary } from "@/lib/api";
import { colors, font, space } from "@/theme";

/** 수업 요약 본문: 핵심 · 질문과 답 · 용어 (교육생 보기, 교사 미리 보기 같이 씀) */
export function SummaryBody({ s }: { s: Pick<LessonSummary, "points" | "qa" | "terms"> }) {
  const { t } = useTranslation();
  return (
    <>
      <Card style={styles.card}>
        <Text style={styles.head}>{t("lsum_points")}</Text>
        {s.points.map((p, i) => (
          <View key={i} style={styles.row}>
            <Text style={styles.num}>{i + 1}</Text>
            <Text style={styles.text} selectable>{p}</Text>
          </View>
        ))}
      </Card>
      {s.qa.length ? (
        <Card style={styles.card}>
          <Text style={styles.head}>{t("lsum_qa")}</Text>
          {s.qa.map((x, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={styles.q} selectable>{`Q. ${x.q}`}</Text>
              <Text style={styles.text} selectable>{`A. ${x.a}`}</Text>
            </View>
          ))}
        </Card>
      ) : null}
      {s.terms.length ? (
        <Card style={styles.card}>
          <Text style={styles.head}>{t("lsum_terms")}</Text>
          {s.terms.map((x, i) => (
            <View key={i} style={{ gap: 2 }}>
              <Text style={styles.q} selectable>{x.term}</Text>
              <Text style={styles.text} selectable>{x.meaning}</Text>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  head: { color: colors.primaryText, fontSize: font.sub, fontWeight: "800" },
  row: { flexDirection: "row", gap: space.sm },
  num: { width: 20, color: colors.faint, fontSize: 15, lineHeight: 23, fontWeight: "700" },
  text: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 23 },
  q: { color: colors.text, fontSize: 15, lineHeight: 23, fontWeight: "700" },
});
