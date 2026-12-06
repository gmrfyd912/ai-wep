import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ATTEND_MARK, AttendLegend, attendColor } from "@/components/Attend";
import { ReportDownloads } from "@/components/ReportDownloads";
import { Card, Chips, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { attendErrorKey, getAttendReport, getAttendReportLinks, listCourseCards, type AttendReport } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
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
const NAME_W = 110;
const DAY_W = 38;
const NUM_W = 44;

/** 출석부 (행정·관리자·교사): 과정·달을 고르면 이름 × 날짜 표, 합계·출석률, 엑셀·PDF 내려받기. 교사·관리자는 날짜를 눌러 고친다. */
export default function AttendanceBook() {
  const { t } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ course?: string }>();
  const [courses, setCourses] = useState<{ id: string; name: string }[] | null>(user?.role === "teacher" ? (user.courses ?? []) : null);
  const [cid, setCid] = useState(typeof params.course === "string" ? params.course : (user?.role === "teacher" ? user.courses?.[0]?.id : "") ?? "");
  const [month, setMonth] = useState(thisMonth());
  const [d, setD] = useState<AttendReport | null>(null);
  const [err, setErr] = useState("");
  useRoleGuide("attendBook", !!d);

  useEffect(() => {
    if (courses) return;
    listCourseCards()
      .then((cs) => {
        setCourses(cs.map((c) => ({ id: c.id, name: c.name })));
        setCid((x) => x || cs[0]?.id || "");
      })
      .catch(() => setErr(t("error_network")));
  }, [courses, t]);

  const load = useCallback(() => {
    if (!cid) return;
    setErr("");
    getAttendReport(cid, month)
      .then(setD)
      .catch((e) => setErr(t(attendErrorKey(e).key as "error_network")));
  }, [cid, month, t]);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!courses) return <LoadingView />;
  if (!courses.length) return <EmptyView icon="people-outline" text={t("board_noCourses")} />;

  const show = d && d.course.id === cid && d.month === month ? d : null;
  const openDay = (day: string) => {
    if (!show?.can_edit) return;
    const s = show.sessions.filter((x) => x.day === day);
    if (s.length) router.push({ pathname: "/attend-take", params: { session: s[s.length - 1].id } });
  };
  return (
    <Screen>
      {courses.length > 1 ? <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={cid} onChange={setCid} /> : null}
      <View style={styles.monthRow}>
        <Pressable onPress={() => setMonth(shift(month, -1))} hitSlop={12} accessibilityLabel={t("at_prevMonth")}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.month}>{month.replace("-", ".")}</Text>
        <Pressable onPress={() => setMonth(shift(month, 1))} hitSlop={12} disabled={month >= thisMonth()} accessibilityLabel={t("at_nextMonth")}>
          <Ionicons name="chevron-forward" size={24} color={month >= thisMonth() ? colors.border : colors.text} />
        </Pressable>
      </View>
      {user?.role !== "staff" && cid ? (
        <Card style={styles.take} onPress={() => router.push({ pathname: "/attend-take", params: { course: cid } })}>
          <Ionicons name="hand-right-outline" size={22} color={colors.primary} />
          <Text style={styles.takeText}>{t("at_takeTitle")}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </Card>
      ) : null}

      {!show ? (
        <LoadingView />
      ) : show.days.length === 0 ? (
        <EmptyView icon="calendar-outline" text={t("at_bookEmpty")} />
      ) : (
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <ScrollView horizontal>
            <View>
              <View style={[styles.row, styles.headRow]}>
                <Text style={[styles.th, { width: NAME_W, textAlign: "left", paddingLeft: space.sm }]}>{t("at_name")}</Text>
                {show.days.map((day) => (
                  <Pressable key={day} onPress={() => openDay(day)} disabled={!show.can_edit}>
                    <Text style={[styles.th, { width: DAY_W }, show.can_edit && { color: colors.primaryText }]}>
                      {Number(day.slice(8))}
                    </Text>
                  </Pressable>
                ))}
                {(["present", "late", "absent"] as const).map((k) => (
                  <Text key={k} style={[styles.th, { width: NUM_W }]}>{ATTEND_MARK[k]}</Text>
                ))}
                <Text style={[styles.th, { width: NUM_W + 8 }]}>%</Text>
              </View>
              {show.rows.map((r, i) => (
                <View key={r.id} style={[styles.row, i % 2 === 1 && { backgroundColor: colors.cardAlt }]}>
                  <Text style={[styles.td, { width: NAME_W, textAlign: "left", paddingLeft: space.sm }]} numberOfLines={1}>{r.name}</Text>
                  {r.cells.map((cell, j) => (
                    <Text key={j} style={[styles.td, { width: DAY_W, color: attendColor(cell[0])[1], fontWeight: "800" }]}>
                      {cell.map((s) => (s ? ATTEND_MARK[s] : "·")).join("")}
                    </Text>
                  ))}
                  <Text style={[styles.td, { width: NUM_W }]}>{r.counts.present}</Text>
                  <Text style={[styles.td, { width: NUM_W }]}>{r.counts.late}</Text>
                  <Text style={[styles.td, { width: NUM_W, color: r.counts.absent ? colors.danger : colors.text }]}>{r.counts.absent}</Text>
                  <Text style={[styles.td, { width: NUM_W + 8, fontWeight: "800" }]}>{r.rate ?? "—"}</Text>
                </View>
              ))}
            </View>
          </ScrollView>
        </Card>
      )}
      <AttendLegend />
      <Text style={styles.small}>{t("at_rateHow")}</Text>
      {show?.can_edit ? <Text style={styles.small}>{t("at_bookEditHint")}</Text> : null}
      {cid ? (
        <ReportDownloads title={t("at_download")} hint={t("at_downloadHint")} getLinks={() => getAttendReportLinks(cid, month)} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xl },
  month: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  take: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md },
  takeText: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", minHeight: 36 },
  headRow: { backgroundColor: colors.cardAlt, borderBottomWidth: 1, borderBottomColor: colors.border },
  th: { color: colors.muted, fontSize: font.min, fontWeight: "700", textAlign: "center", paddingVertical: space.sm },
  td: { color: colors.text, fontSize: font.sub, textAlign: "center" },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 19 },
});
