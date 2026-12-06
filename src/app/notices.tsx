import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { dayLabel, EventRow, isoDay, KIND_ORDER, KIND_STYLE, kindLabel, NoticeRow } from "@/components/Notice";
import { AppButton, Body, Card, Chips, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getNotices, getSchedule, noticeErrorKey, type Notice, type ScheduleItem, type ScheduleView } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

type Tab = "notice" | "schedule";
type Mode = "week" | "month";

const monday = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** 공지·일정 (모든 역할): [공지] 목록 · [일정] 이번 주 / 한 달 달력 */
export default function NoticesScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === "schedule" ? "schedule" : "notice");
  useRoleGuide("notices");
  return (
    <Screen>
      <Spot id="nb.tabs">
        <Chips
          options={[
            { value: "notice" as Tab, label: t("nb_tabNotice") },
            { value: "schedule" as Tab, label: t("nb_tabSchedule") },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Spot>
      {tab === "notice" ? <NoticeList /> : <SchedulePart />}
    </Screen>
  );
}

function NoticeList() {
  const { t, i18n } = useTranslation();
  const [past, setPast] = useState(false);
  const [d, setD] = useState<{ items: Notice[]; can_write: boolean } | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    getNotices(past)
      .then(setD)
      .catch((e) => setErr(t(noticeErrorKey(e) as "error_network")));
  }, [past, t]);
  useFocusEffect(load);
  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  return (
    <>
      {d.can_write && !past ? (
        <Spot id="nb.write">
          <AppButton label={t("nb_write")} icon="create-outline" onPress={() => router.push("/notice-edit")} />
        </Spot>
      ) : null}
      <Card style={{ gap: 0 }}>
        {d.items.length ? (
          d.items.map((n) => <NoticeRow key={n.id} n={n} lang={i18n.language} onPress={() => router.push({ pathname: "/notice", params: { id: n.id } })} />)
        ) : (
          <Body muted>{past ? t("nb_pastEmpty") : t("nb_empty")}</Body>
        )}
      </Card>
      <AppButton
        label={past ? t("nb_showNow") : t("nb_showPast")}
        icon={past ? "arrow-back-outline" : "archive-outline"}
        variant="secondary"
        onPress={() => {
          setD(null);
          setPast(!past);
        }}
      />
    </>
  );
}

function SchedulePart() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [mode, setMode] = useState<Mode>("week");
  const [anchor, setAnchor] = useState(() => monday(new Date()));   // 주: 월요일, 달: 그달 1일
  const [picked, setPicked] = useState(() => isoDay(new Date()));
  const [d, setD] = useState<ScheduleView | null>(null);
  const [err, setErr] = useState("");
  const lang = i18n.language;

  const range = (): [Date, Date] => {
    if (mode === "week") return [anchor, addDays(anchor, 6)];
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const start = monday(first);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    return [start, addDays(monday(last), 6)];
  };
  const [from, to] = range();
  const key = `${isoDay(from)}_${isoDay(to)}`;
  const load = useCallback(() => {
    setErr("");
    const [a, b] = key.split("_");
    getSchedule(a, b)
      .then(setD)
      .catch((e) => setErr(t(noticeErrorKey(e) as "error_network")));
  }, [key, t]);
  useFocusEffect(load);

  const move = (dir: 1 | -1) => {
    setD(null);
    setAnchor(mode === "week" ? addDays(anchor, 7 * dir) : new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
  };
  const switchMode = (m: Mode) => {
    setD(null);
    setMode(m);
    const now = new Date();
    setAnchor(m === "week" ? monday(now) : new Date(now.getFullYear(), now.getMonth(), 1));
    setPicked(isoDay(now));
  };
  const open = (e: ScheduleItem) => {
    if (e.notice_id) router.push({ pathname: "/notice", params: { id: e.notice_id } });
    else if (e.can_edit && !e.auto) router.push({ pathname: "/event-edit", params: { id: e.id } });
    else if (e.auto === "cert") router.push(user?.role === "student" ? "/cert" : "/cert-course");
  };
  const tappable = (e: ScheduleItem) => !!e.notice_id || (e.can_edit && !e.auto) || e.auto === "cert";

  const title =
    mode === "week" ? `${dayLabel(t, isoDay(from))} ~ ${dayLabel(t, isoDay(to))}` : t("nb_monthTitle", { y: anchor.getFullYear(), m: anchor.getMonth() + 1 });

  return (
    <>
      <Chips
        options={[
          { value: "week" as Mode, label: t("nb_week") },
          { value: "month" as Mode, label: t("nb_month") },
        ]}
        value={mode}
        onChange={switchMode}
      />
      <View style={styles.nav}>
        <Pressable onPress={() => move(-1)} hitSlop={12} accessibilityLabel={t("nb_prev")}>
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text style={styles.navTitle}>{title}</Text>
        <Pressable onPress={() => move(1)} hitSlop={12} accessibilityLabel={t("nb_next")}>
          <Ionicons name="chevron-forward" size={26} color={colors.text} />
        </Pressable>
      </View>
      {err && !d ? <ErrorRetry text={err} onRetry={load} /> : null}
      {!d && !err ? <LoadingView /> : null}
      {d ? (
        <>
          {d.can_write ? (
            <Spot id="nb.addEvent">
              <AppButton label={t("nb_addEvent")} icon="add-circle-outline" variant="secondary" onPress={() => router.push({ pathname: "/event-edit", params: { day: picked } })} />
            </Spot>
          ) : null}
          {mode === "week" ? (
            <WeekList d={d} from={from} lang={lang} open={open} tappable={tappable} />
          ) : (
            <MonthGrid d={d} anchor={anchor} from={from} to={to} picked={picked} setPicked={setPicked} lang={lang} open={open} tappable={tappable} />
          )}
          <Legend />
          {d.duty.length ? (
            <Card style={{ gap: 4 }}>
              <View style={styles.dutyHead}>
                <Ionicons name="shield-checkmark-outline" size={18} color={colors.primary} />
                <Text style={styles.dutyTitle}>{t("nb_dutyTitle")}</Text>
              </View>
              {d.duty.map((x) => (
                <Text key={x.course} style={styles.dutyLine}>
                  {x.course}: {x.names.join(", ")}
                </Text>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function WeekList({ d, from, lang, open, tappable }: { d: ScheduleView; from: Date; lang: string; open: (e: ScheduleItem) => void; tappable: (e: ScheduleItem) => boolean }) {
  const { t } = useTranslation();
  const days = Array.from({ length: 7 }, (_, i) => isoDay(addDays(from, i)));
  return (
    <Spot id="nb.week">
      <Card style={{ gap: space.sm }}>
        {days.map((day) => {
          const evs = d.items.filter((e) => e.day === day);
          const isToday = day === d.today;
          return (
            <View key={day} style={[styles.dayBlock, isToday && styles.todayBlock]}>
              <Text style={[styles.dayHead, isToday && { color: colors.primaryText }]}>
                {dayLabel(t, day)}
                {isToday ? ` · ${t("nb_today")}` : ""}
              </Text>
              {evs.length ? (
                evs.map((e, i) => <EventRow key={`${e.id}${i}`} e={e} lang={lang} onPress={tappable(e) ? () => open(e) : undefined} />)
              ) : (
                <Text style={styles.none}>{t("nb_noEvent")}</Text>
              )}
            </View>
          );
        })}
      </Card>
    </Spot>
  );
}

function MonthGrid(p: {
  d: ScheduleView; anchor: Date; from: Date; to: Date; picked: string; setPicked: (s: string) => void; lang: string;
  open: (e: ScheduleItem) => void; tappable: (e: ScheduleItem) => boolean;
}) {
  const { t } = useTranslation();
  const n = Math.round((p.to.getTime() - p.from.getTime()) / 86400000) + 1;
  const cells = Array.from({ length: n }, (_, i) => addDays(p.from, i));
  const byDay: Record<string, ScheduleItem[]> = {};
  for (const e of p.d.items) (byDay[e.day] ??= []).push(e);
  const list = byDay[p.picked] ?? [];
  return (
    <>
      <Card style={{ gap: 4, paddingHorizontal: space.sm }}>
        <View style={styles.weekRow}>
          {[1, 2, 3, 4, 5, 6, 0].map((w) => (
            <Text key={w} style={[styles.wd, w === 0 && { color: colors.danger }]}>
              {t(`nb_wd${w}`)}
            </Text>
          ))}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={styles.weekRow}>
            {cells.slice(r * 7, r * 7 + 7).map((c) => {
              const iso = isoDay(c);
              const evs = byDay[iso] ?? [];
              const out = c.getMonth() !== p.anchor.getMonth();
              const hol = evs.some((e) => e.kind === "holiday") || c.getDay() === 0;
              const kinds = KIND_ORDER.filter((k) => evs.some((e) => e.kind === k));
              return (
                <Pressable key={iso} onPress={() => p.setPicked(iso)} style={[styles.cell, iso === p.picked && styles.cellPicked]} accessibilityLabel={dayLabel(t, iso)}>
                  <Text style={[styles.cellNum, out && { color: colors.faint }, hol && !out && { color: colors.danger }, iso === p.d.today && styles.cellToday]}>{c.getDate()}</Text>
                  <View style={styles.dots}>
                    {kinds.slice(0, 4).map((k) => (
                      <View key={k} style={[styles.dot, { backgroundColor: KIND_STYLE[k].color }]} />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </Card>
      <Card style={{ gap: 2 }}>
        <Text style={styles.dayHead}>{dayLabel(t, p.picked)}</Text>
        {list.length ? (
          list.map((e, i) => <EventRow key={`${e.id}${i}`} e={e} lang={p.lang} onPress={p.tappable(e) ? () => p.open(e) : undefined} />)
        ) : (
          <Text style={styles.none}>{t("nb_noEvent")}</Text>
        )}
      </Card>
    </>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <View style={styles.legend}>
      {KIND_ORDER.map((k) => (
        <View key={k} style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: KIND_STYLE[k].color }]} />
          <Text style={styles.legendText}>{kindLabel(t, k)}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.sm },
  navTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  dayBlock: { gap: 2, paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  todayBlock: { backgroundColor: colors.primaryDim, borderRadius: radius.sm, paddingHorizontal: space.sm, paddingTop: space.xs },
  dayHead: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  none: { color: colors.faint, fontSize: font.sub },
  weekRow: { flexDirection: "row" },
  wd: { flex: 1, textAlign: "center", color: colors.muted, fontSize: font.min, fontWeight: "700" },
  cell: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: radius.sm, minHeight: 46 },
  cellPicked: { backgroundColor: colors.primaryDim },
  cellNum: { color: colors.text, fontSize: font.body, fontWeight: "600" },
  cellToday: { color: colors.primaryText, fontWeight: "900", textDecorationLine: "underline" },
  dots: { flexDirection: "row", gap: 2, marginTop: 3, minHeight: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md, paddingHorizontal: space.sm },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendText: { color: colors.muted, fontSize: font.min },
  dutyHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  dutyTitle: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  dutyLine: { color: colors.text, fontSize: font.sub },
});
