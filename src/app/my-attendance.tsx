import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ATTEND_MARK, AttendLegend, AttendPill, attendColor, attendLabel, hhmm } from "@/components/Attend";
import { Card, EmptyView, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { myAttendDoc } from "@/lib/docs";
import { useSession } from "@/state/session";
import { getAttendMe, type AttendMe, type AttendRecord } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const pad = (n: number) => String(n).padStart(2, "0");
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const shift = (m: string, k: number) => {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(y, mm - 1 + k, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

/** 교육생 내 출석 기록: 달력(○△×◇☆), 출석률, 날짜별 줄 */
export default function MyAttendance() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [month, setMonth] = useState(thisMonth());
  const [d, setD] = useState<AttendMe | null>(null);
  const [failed, setFailed] = useState(false);
  useGuide("student.myAttend", !!d);

  const load = useCallback(() => {
    setFailed(false);
    getAttendMe(month)
      .then(setD)
      .catch(() => setFailed(true));
  }, [month]);
  useEffect(load, [load]);

  if (failed) return <ErrorRetry onRetry={load} />;
  if (!d) return <LoadingView />;
  if (!d.on) return <EmptyView icon="calendar-outline" text={t("at_off")} />;

  const recs = d.records ?? [];
  const byDay: Record<string, AttendRecord[]> = {};
  recs.forEach((r) => (byDay[r.day] = [...(byDay[r.day] ?? []), r]));
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1).getDay(); // 0 = 일요일
  const days = new Date(y, m, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const c = d.counts ?? {};
  const week = t("at_week").split(",");

  return (
    <Screen>
      <View style={styles.monthRow}>
        <Pressable onPress={() => setMonth(shift(month, -1))} hitSlop={12} accessibilityLabel={t("at_prevMonth")}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.month}>{month.replace("-", ".")}</Text>
        <Pressable onPress={() => setMonth(shift(month, 1))} hitSlop={12} disabled={month >= thisMonth()} accessibilityLabel={t("at_nextMonth")}>
          <Ionicons name="chevron-forward" size={24} color={month >= thisMonth() ? colors.border : colors.text} />
        </Pressable>
      </View>

      <Card style={styles.summary}>
        <View style={{ alignItems: "center" }}>
          <Text style={styles.rate}>{d.rate == null ? "—" : `${d.rate}%`}</Text>
          <Text style={styles.small}>{t("at_rate")}</Text>
        </View>
        <View style={styles.sumCounts}>
          {(["present", "late", "absent", "early", "excused"] as const).map((k) => (
            <Text key={k} style={styles.small}>
              {t(`at_s_${k}`)} <Text style={{ color: attendColor(k)[1], fontWeight: "800" }}>{c[k] ?? 0}</Text>
            </Text>
          ))}
        </View>
      </Card>

      <Card>
        <View style={styles.grid}>
          {week.map((w) => (
            <Text key={w} style={[styles.cell, styles.weekHead]}>{w}</Text>
          ))}
          {cells.map((n, i) => {
            const key = n ? `${month}-${pad(n)}` : "";
            const rs = n ? byDay[key] : undefined;
            const s = rs?.[0]?.status;
            return (
              <View key={i} style={styles.cell}>
                {n ? <Text style={styles.dayNum}>{n}</Text> : null}
                {rs ? (
                  <View style={[styles.mark, { backgroundColor: attendColor(s)[0] }]}>
                    <Text style={{ color: attendColor(s)[1], fontWeight: "800" }}>{rs.map((r) => ATTEND_MARK[r.status]).join("")}</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
        <AttendLegend />
      </Card>

      <ShareSave label={`${t("sh_myAttend")} · ${month.replace("-", ".")}`} cacheKey={`${month}|${recs.length}`} doc={() => myAttendDoc(month, d, (s) => attendLabel(t, s as AttendRecord["status"]), t, user?.name)} />
      <SectionTitle>{t("at_listTitle")}</SectionTitle>
      {recs.length === 0 ? (
        <EmptyView icon="calendar-outline" text={t("at_noRecords")} />
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {[...recs].reverse().map((r, i) => (
            <View key={r.started_at} style={[styles.line, i > 0 && styles.lineTop]}>
              <Text style={styles.lineDay}>{r.day.slice(5).replace("-", ".")}</Text>
              <Text style={styles.lineMeta} numberOfLines={1}>
                {[r.checked_at ? hhmm(r.checked_at) : "", r.note].filter(Boolean).join(" · ")}
              </Text>
              <AttendPill s={r.status} />
            </View>
          ))}
        </Card>
      )}
      {d.reward?.on && d.reward.week_steel > 0 ? (
        <Text style={styles.small}>{t("at_weekHint", { days: d.reward.week_days, n: d.reward.week_steel, name: t("gm_title") })}</Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xl },
  month: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  summary: { flexDirection: "row", alignItems: "center", gap: space.lg },
  rate: { color: colors.text, fontSize: 32, fontWeight: "900" },
  sumCounts: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: space.md },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 19 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: `${100 / 7}%`, alignItems: "center", paddingVertical: 4, minHeight: 52, textAlign: "center" },
  weekHead: { color: colors.muted, fontSize: font.min, minHeight: 0, fontWeight: "700" },
  dayNum: { color: colors.muted, fontSize: font.min },
  mark: { marginTop: 2, minWidth: 28, height: 24, borderRadius: radius.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  line: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  lineTop: { borderTopWidth: 1, borderTopColor: colors.border },
  lineDay: { color: colors.text, fontSize: font.body, fontWeight: "700", width: 52 },
  lineMeta: { flex: 1, color: colors.muted, fontSize: font.sub },
});
