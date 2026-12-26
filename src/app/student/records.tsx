import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { ScoreSpark } from "@/components/ScoreSpark";
import { useGuide } from "@/lib/guide";
import { AppButton, Card, EmptyView, ErrorRetry, LoadingView, Screen, type IconName } from "@/components/ui";
import { listSubmissions, type MenuFlagKey, type SubmissionListItem } from "@/lib/api";
import { useMenuFlags } from "@/lib/menuFlags";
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
        {user?.role === "student" ? <MyShortcuts /> : null}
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
      {user?.role === "student" ? <MyShortcuts /> : null}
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

/** 교육생 '내 기록' 맨 위 바로가기 4칸 (1212-menu1): 설정 안에 있던 내 것들을 여기로 모았다 */
function MyShortcuts() {
  const { t } = useTranslation();
  const isOn = useMenuFlags(); // 관리자가 꺼 둔 기능은 숨김 (1222-menu4)
  const items: { icon: IconName; label: string; href: Href; flag?: MenuFlagKey }[] = [
    { icon: "school-outline", label: t("mn_myAssess"), href: "/my-assess" },
    { icon: "calendar-outline", label: t("mn_myAttend"), href: "/my-attendance", flag: "attendance" },
    { icon: "ribbon-outline", label: t("mn_myCert"), href: "/cert", flag: "cert" },
    { icon: "briefcase-outline", label: t("mn_myPortfolio"), href: "/portfolio", flag: "portfolio" },
  ];
  return (
    <Spot id="records.shortcuts" style={short.grid}>
      {items.filter((it) => isOn(it.flag)).map((it) => (
        <Pressable
          key={it.label}
          onPress={() => router.push(it.href)}
          style={({ pressed }) => [short.btn, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel={it.label}
        >
          <Ionicons name={it.icon} size={20} color={colors.primary} />
          <Text style={short.label} numberOfLines={2}>
            {it.label}
          </Text>
        </Pressable>
      ))}
    </Spot>
  );
}

const short = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  btn: {
    width: "48.5%",
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  label: { flex: 1, color: colors.text, fontSize: font.sub, fontWeight: "700" },
});
