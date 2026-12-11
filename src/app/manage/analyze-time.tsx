import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Body, Card, ErrorRetry, Screen } from "@/components/ui";
import { getAnalyzeTimeStats, type AnalyzeTimeStat, type AnalyzeTimeStats } from "@/lib/api";
import { colors, font, space } from "@/theme";

/** 초로 (10초 아래는 소수 한 자리) */
const sec = (ms: number) => (ms < 10000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000));

/**
 * 분석 시간 (시스템관리자만): 사진 분석 단계마다 걸린 시간의 평균·가운데·가장 긴 값과 오래 걸린 분석.
 * 어느 단계가 느린지 보고 서버·인터넷·AI 가운데 무엇을 손봐야 하는지 가늠하는 용도.
 */
export default function AnalyzeTimeScreen() {
  const { t, i18n } = useTranslation();
  const [st, setSt] = useState<AnalyzeTimeStats | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => {
    setFailed(false);
    getAnalyzeTimeStats()
      .then(setSt)
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language) : "");
  const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const Row = ({ label, x, mark, bold }: { label: string; x: AnalyzeTimeStat; mark?: boolean; bold?: boolean }) => (
    <View style={[styles.row, mark && styles.rowMark]}>
      <View style={styles.cStage}>
        <Text style={[styles.cell, bold && styles.bold]}>{label}</Text>
        {mark ? <Text style={styles.badge}>{t("atm_slowest")}</Text> : null}
      </View>
      <Text style={[styles.cell, styles.cNum, styles.bold]}>{t("atm_sec", { n: sec(x.avg_ms) })}</Text>
      <Text style={[styles.cell, styles.cNum]}>{t("atm_sec", { n: sec(x.median_ms) })}</Text>
      <Text style={[styles.cell, styles.cNum]}>{t("atm_sec", { n: sec(x.max_ms) })}</Text>
    </View>
  );

  return (
    <Screen>
      {failed ? <ErrorRetry onRetry={load} /> : null}
      {!st && !failed ? <ActivityIndicator color={colors.primary} /> : null}
      {st ? (
        <>
          <Body muted>{t("atm_intro", { n: st.n })}</Body>
          {st.n === 0 || !st.total ? (
            <Card>
              <Body>{t("atm_empty")}</Body>
            </Card>
          ) : (
            <>
              <Card style={styles.card}>
                <Text style={styles.period}>{t("atm_period", { from: day(st.from), to: day(st.to) })}</Text>
                <View style={[styles.row, styles.head]}>
                  <Text style={[styles.th, styles.cStage]}>{t("atm_colStage")}</Text>
                  <Text style={[styles.th, styles.cNum]}>{t("atm_colAvg")}</Text>
                  <Text style={[styles.th, styles.cNum]}>{t("atm_colMedian")}</Text>
                  <Text style={[styles.th, styles.cNum]}>{t("atm_colMax")}</Text>
                </View>
                {st.stages.map((x) => (
                  <Row key={x.stage} label={t(`stage_${x.stage}`)} x={x} mark={x.stage === st.slowest} />
                ))}
                <View style={styles.line} />
                <Row label={t("atm_total")} x={st.total} bold />
                <Text style={styles.legend}>{t("atm_legend")}</Text>
              </Card>
              <Card style={styles.card}>
                <Text style={styles.title}>{t("atm_slowTitle", { n: st.slow.length })}</Text>
                <Text style={styles.legend}>{t("atm_slowHint")}</Text>
                {st.slow.map((x) => (
                  <Pressable key={x.id} onPress={() => router.push({ pathname: "/result/[id]", params: { id: x.id } })} style={({ pressed }) => [styles.slow, pressed && { opacity: 0.6 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cell}>
                        {when(x.created_at)}
                        {x.queued ? ` · ${t("atm_queued")}` : ""}
                      </Text>
                      {x.stage && x.stage_ms != null ? (
                        <Text style={styles.legend}>{t("atm_slowStage", { stage: t(`stage_${x.stage}`), n: sec(x.stage_ms) })}</Text>
                      ) : null}
                    </View>
                    <Text style={[styles.cell, styles.bold]}>{t("atm_slowRow", { n: sec(x.total_ms) })} ›</Text>
                  </Pressable>
                ))}
              </Card>
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  period: { color: colors.muted, fontSize: 13 },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 6, paddingHorizontal: 6, borderRadius: 8 },
  rowMark: { backgroundColor: colors.warningDim },
  head: { borderBottomWidth: 1, borderBottomColor: colors.border },
  th: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  cell: { color: colors.text, fontSize: font.sub },
  bold: { fontWeight: "800" },
  cStage: { flex: 1.9 },
  cNum: { flex: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
  badge: { color: colors.warning, fontSize: 12, fontWeight: "800" },
  line: { height: 1, backgroundColor: colors.border },
  legend: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  slow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
});
