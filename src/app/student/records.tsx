import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ScoreSpark } from "@/components/ScoreSpark";
import { useGuide } from "@/lib/guide";
import { AppButton, Card, EmptyView, ErrorRetry, ListRow, LoadingView, Screen } from "@/components/ui";
import { listSubmissions, type SubmissionListItem } from "@/lib/api";
import { DatedRecords, RecordLegend } from "@/screens/Cumulative";
import { useSession } from "@/state/session";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 내 기록: 모든 분석을 날짜별로 모은 목록. 누르면 그 결과 화면(누적 분석 포함)이 열린다 (교육생·교사 공통) */
export default function RecordsScreen() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<SubmissionListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [legend, setLegend] = useState(false);
  const [reload, setReload] = useState(0);
  const { user } = useSession();
  const upload = user?.role === "teacher" ? "/teacher/upload" : "/student/upload";
  useGuide(`${user?.role ?? "x"}.records`, rows != null || failed);

  // 탭에 들어올 때마다 새로 불러온다 (방금 올린 분석이 바로 보이게)
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setFailed(false);
      listSubmissions()
        .then((r) => alive && setRows(r))
        .catch(() => alive && setFailed(true));
      return () => {
        alive = false;
      };
    }, [reload]),
  );

  if (failed) return <Screen><ErrorRetry onRetry={() => setReload((n) => n + 1)} /></Screen>;
  if (rows == null) return <Screen><LoadingView /></Screen>;
  if (rows.length === 0) {
    return (
      <Screen>
        <Spot id="records.empty">
          <EmptyView icon="camera-outline" text={t("records_empty")} action={t("home_uploadCta")} onAction={() => router.push(upload)} />
        </Spot>
      </Screen>
    );
  }

  const byTime = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const scored = byTime.filter((r) => r.status === "ok" && r.score != null) as (SubmissionListItem & { score: number })[];
  const latestOk = byTime.find((r) => r.status === "ok");
  const recent = scored.slice(0, 10).reverse();
  const avg = scored.length ? Math.round(scored.reduce((n, r) => n + r.score, 0) / scored.length) : null;
  const best = scored.length ? Math.max(...scored.map((r) => r.score)) : null;
  return (
    <Screen>
      {user?.role === "student" ? (
        <ListRow icon="briefcase-outline" title={t("pf_myTitle")} desc={t("pf_myDesc")} onPress={() => router.push("/portfolio")} />
      ) : null}
      <Spot id="records.trend">
      <Card style={{ gap: space.md }}>
        <Text style={styles.cardTitle}>{t("records_scoreTrend")}</Text>
        <View style={styles.stats}>
          <Stat label={t("records_nCount")} value={String(rows.length)} />
          <Stat label={t("records_avg")} value={avg != null ? String(avg) : "—"} color={scoreColor(avg)} />
          <Stat label={t("records_best")} value={best != null ? String(best) : "—"} color={scoreColor(best)} />
        </View>
        {recent.length >= 2 ? (
          <>
            <ScoreSpark scores={recent.map((r) => r.score)} height={96} />
            <Text style={styles.hint}>{t("records_trendNote", { n: recent.length })}</Text>
          </>
        ) : null}
        {latestOk ? (
          <AppButton label={t("records_openLatest")} icon="analytics-outline" variant="secondary" onPress={() => router.push(`/result/${latestOk.id}`)} />
        ) : null}
      </Card>
      </Spot>

      <Spot id="records.legend" style={{ alignSelf: "flex-start" }}>
      <Pressable onPress={() => setLegend((v) => !v)} style={styles.legendBtn} accessibilityRole="button" accessibilityState={{ expanded: legend }}>
        <Ionicons name="information-circle-outline" size={20} color={colors.primaryText} />
        <Text style={styles.legendBtnText}>{t("records_legendToggle")}</Text>
        <Ionicons name={legend ? "chevron-up" : "chevron-down"} size={18} color={colors.primaryText} />
      </Pressable>
      </Spot>
      {legend ? (
        <Card>
          <RecordLegend />
          <Text style={styles.hint}>{t("records_listHint")}</Text>
        </Card>
      ) : null}
      <Spot id="records.list">
        <DatedRecords rows={rows} />
      </Spot>
    </Screen>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, color ? { color } : null]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.muted, fontSize: font.min },
  cardTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, alignItems: "center", backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingVertical: space.sm },
  statValue: { color: colors.text, fontSize: 24, fontWeight: "900" },
  statLabel: { color: colors.muted, fontSize: font.min, marginTop: 2 },
  legendBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, alignSelf: "flex-start" },
  legendBtnText: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
});
