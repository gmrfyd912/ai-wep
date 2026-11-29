import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { AppButton, Card, ErrorRetry, LoadingView, Screen, type IconName } from "@/components/ui";
import { getStudentHome, type StudentHome } from "@/lib/api";
import { ProgressBar } from "@/screens/TextbookParts";
import { printed } from "@/screens/TheoryHome";
import { useSession } from "@/state/session";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 교육생 홈 (디자인 3단계): 들어오자마자 오늘 할 일 · 최근 실력 · 이어서 할 공부가 보이게 */
export default function StudentHome() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [data, setData] = useState<StudentHome | null>(null);
  const [failed, setFailed] = useState(false);
  const loaded = useRef(false);

  const load = useCallback(() => {
    let alive = true;
    setFailed(false);
    getStudentHome()
      .then((d) => {
        if (!alive) return;
        loaded.current = true;
        setData(d);
      })
      // 이미 한 번 받았으면 예전 값을 그대로 둔다 (잠깐 끊겨도 화면이 비지 않게)
      .catch(() => alive && !loaded.current && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  // 탭에 돌아올 때마다 새로 (방금 푼 문제·올린 사진이 바로 반영되게)
  useFocusEffect(load);

  const course = user?.courses.map((c) => c.name).join(", ") ?? "";
  return (
    <Screen>
      <View style={styles.hero}>
        <Avatar url={user?.avatar_url} cacheKey={user?.avatar_key} name={user?.name} size={52} />
        <View style={{ flex: 1 }}>
          <Text style={styles.heroName} numberOfLines={1}>{t("home_greeting", { name: user?.name ?? "" })}</Text>
          {course ? <Text style={styles.heroCourse} numberOfLines={1}>{course}</Text> : null}
        </View>
      </View>

      {failed ? <ErrorRetry onRetry={load} /> : !data ? <LoadingView /> : <HomeBody d={data} />}
    </Screen>
  );
}

function HomeBody({ d }: { d: StudentHome }) {
  const { t } = useTranslation();
  const rows: { key: string; label: string; done: boolean; sub?: string; icon: IconName; go: () => void }[] = [];
  if (d.today.daily) {
    rows.push({ key: "daily", label: t("hm_todayDaily"), done: d.today.daily.done >= d.today.daily.total, icon: "help-circle-outline",
      sub: t("hm_count", { done: d.today.daily.done, total: d.today.daily.total }), go: () => router.push("/daily") });
  }
  if (d.today.photo != null) {
    rows.push({ key: "photo", label: t("hm_todayPhoto"), done: d.today.photo, icon: "camera-outline", go: () => router.push("/student/upload") });
  }
  if (d.today.yard) {
    rows.push({ key: "yard", label: t("hm_todayYard"), done: d.today.yard.done >= d.today.yard.total, icon: "boat-outline",
      sub: t("hm_count", { done: d.today.yard.done, total: d.today.yard.total }), go: () => router.push("/game") });
  }
  const allDone = rows.length > 0 && rows.every((r) => r.done);

  return (
    <>
      {rows.length ? (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>{t("hm_today")}</Text>
          {rows.map((r) => (
            <Pressable key={r.key} onPress={r.go} style={({ pressed }) => [styles.todo, pressed && { opacity: 0.6 }]}>
              <Ionicons name={r.done ? "checkmark-circle" : "ellipse-outline"} size={26} color={r.done ? colors.success : colors.faint} />
              <Text style={[styles.todoText, r.done && styles.todoDone]}>{r.label}</Text>
              {r.sub ? <Text style={styles.todoSub}>{r.sub}</Text> : null}
              {!r.done ? <Ionicons name="chevron-forward" size={18} color={colors.faint} /> : null}
            </Pressable>
          ))}
          {allDone ? (
            <View style={styles.cheer}>
              <Ionicons name="sparkles" size={18} color={colors.success} />
              <Text style={styles.cheerText}>{t("hm_allDone")}</Text>
            </View>
          ) : null}
        </Card>
      ) : null}

      <Practice p={d.practice} />
      <Study s={d.study} />
      <Yard y={d.yard} />
      <News n={d.news} />
    </>
  );
}

function Practice({ p }: { p: StudentHome["practice"] }) {
  const { t } = useTranslation();
  const latest = p?.latest;
  const c = scoreColor(latest?.score);
  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>{t("hm_practice")}</Text>
      {latest ? (
        <Pressable onPress={() => router.push(`/result/${latest.id}`)} style={styles.scoreRow}>
          <View>
            <Text style={styles.small}>{t("hm_latest")}</Text>
            <Text style={[styles.bigScore, { color: c }]}>
              {latest.score}
              <Text style={styles.bigUnit}> {t("hm_points")}</Text>
            </Text>
          </View>
          <View style={{ flex: 1, alignItems: "flex-end", gap: 4 }}>
            {latest.verdict ? (
              <View style={[styles.pill, { backgroundColor: latest.verdict === "pass" ? colors.successDim : colors.dangerDim }]}>
                <Text style={[styles.pillText, { color: latest.verdict === "pass" ? colors.success : colors.danger }]}>
                  {t(latest.verdict === "pass" ? "report_pass" : "report_fail")}
                </Text>
              </View>
            ) : null}
            <Text style={styles.small}>{[latest.process, latest.position, shortDate(latest.created_at)].filter(Boolean).join(" · ")}</Text>
          </View>
        </Pressable>
      ) : (
        <Text style={styles.body}>{t("hm_noPractice")}</Text>
      )}
      {p && p.recent.length >= 2 ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.small}>{t("hm_trend", { n: p.recent.length })}</Text>
          <Spark scores={p.recent.map((r) => r.score)} />
        </View>
      ) : null}
      <AppButton label={t("home_uploadCta")} icon="camera" onPress={() => router.push("/student/upload")} />
    </Card>
  );
}

/** 최근 점수 작은 선그래프 (점 위에 점수, 색은 점수 색 기준) */
function Spark({ scores }: { scores: number[] }) {
  const [w, setW] = useState(0);
  const h = 74;
  const padX = 18;
  const top = 20;
  const bottom = 10;
  const lo = Math.min(60, ...scores);
  const hi = 100;
  const x = (i: number) => padX + (i * (w - padX * 2)) / Math.max(1, scores.length - 1);
  const y = (v: number) => top + ((hi - v) * (h - top - bottom)) / Math.max(1, hi - lo);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: h }}>
      {w > 0 ? (
        <Svg width={w} height={h}>
          <Line x1={padX} x2={w - padX} y1={y(85)} y2={y(85)} stroke={colors.border} strokeDasharray="4 4" />
          <Polyline points={scores.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={colors.header} strokeWidth={2.5} />
          {scores.map((v, i) => (
            <Circle key={i} cx={x(i)} cy={y(v)} r={5} fill={scoreColor(v)} stroke="#fff" strokeWidth={2} />
          ))}
          {scores.map((v, i) => (
            <SvgText key={`t${i}`} x={x(i)} y={y(v) - 9} fontSize={13} fontWeight="700" fontFamily={Platform.OS === "web" ? "sans-serif" : undefined} fill={colors.text} textAnchor="middle">
              {v}
            </SvgText>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

function Study({ s }: { s: StudentHome["study"] }) {
  const { t } = useTranslation();
  if (!s || !s.can_view) return null;
  const go = () => router.push(`/book?id=${s.id}&page=${s.last_page ?? 1}`);
  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>{t("hm_study")}</Text>
      <View style={styles.rowGap}>
        <Ionicons name="book" size={22} color={colors.header} />
        <Text style={styles.bookTitle} numberOfLines={2}>{s.title}</Text>
      </View>
      <ProgressBar ratio={s.pages ? s.done_count / s.pages : 0} />
      <Text style={styles.small}>{t("hm_studyPages", { done: s.done_count, total: s.pages })}</Text>
      <AppButton
        variant="secondary"
        icon="play"
        label={s.last_page ? t("hm_studyFrom", { page: printed(s.last_page, s.page_offset) }) : t("hm_studyStart")}
        onPress={go}
      />
    </Card>
  );
}

function Yard({ y }: { y: StudentHome["yard"] }) {
  const { t } = useTranslation();
  if (!y) return null;
  return (
    <Card style={styles.card} onPress={() => router.push("/game")}>
      <View style={styles.rowBetween}>
        <Text style={styles.cardTitle}>{t("gm_title")}</Text>
        <Ionicons name="chevron-forward" size={20} color={colors.faint} />
      </View>
      {y.started ? (
        <View style={styles.rowGap}>
          <View style={styles.yardBadge}>
            <Ionicons name="boat" size={26} color={colors.onPrimary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.bodyStrong}>
              {t("hm_yardLevel", { level: y.hq_level })} · {t("hm_yardTodo", { done: y.todo_done, total: y.todo_total })}
            </Text>
            <Text style={[styles.small, { color: y.factory_on ? colors.success : colors.warning }]}>
              {t(y.factory_on ? "hm_yardOn" : "hm_yardOff")}
            </Text>
          </View>
        </View>
      ) : (
        <Text style={styles.body}>{t("hm_yardStart")}</Text>
      )}
    </Card>
  );
}

function News({ n }: { n: StudentHome["news"] }) {
  const { t } = useTranslation();
  const ct = n.contest;
  const cm = n.comments;
  if (!ct && !cm) return null;
  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>{t("hm_news")}</Text>
      {ct ? (
        <Pressable onPress={() => router.push("/game")} style={styles.newsRow}>
          <Ionicons name="flag-outline" size={22} color={colors.header} />
          <View style={{ flex: 1 }}>
            <Text style={styles.small}>{t("hm_contest")}</Text>
            <Text style={styles.bodyStrong}>
              {ct.them
                ? t("hm_contestVs", { us: ct.us, a: ct.us_score, b: ct.them_score ?? 0, them: ct.them })
                : t("hm_contestTarget", { us: ct.us, a: ct.us_score, b: ct.them_score ?? 0 })}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {cm ? (
        <Pressable onPress={() => router.push("/notifications")} style={styles.newsRow}>
          <Ionicons name="chatbubble-ellipses-outline" size={22} color={colors.header} />
          <View style={{ flex: 1 }}>
            <Text style={styles.bodyStrong}>{cm.unread ? t("hm_comments", { n: cm.unread }) : t("hm_noNews")}</Text>
            {cm.items[0] ? (
              <Text style={styles.small} numberOfLines={1}>
                {cm.items[0].actor_name ? `${cm.items[0].actor_name}: ` : ""}
                {cm.items[0].body}
              </Text>
            ) : null}
          </View>
        </Pressable>
      ) : null}
    </Card>
  );
}

function shortDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}. ${d.getDate()}.`;
}

const styles = StyleSheet.create({
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    backgroundColor: colors.header,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  heroName: { color: colors.headerText, fontSize: font.title, fontWeight: "800" },
  heroCourse: { color: "#C9D2E6", fontSize: font.sub, fontWeight: "600", marginTop: 2 },
  card: { gap: space.md },
  cardTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  todo: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  todoText: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "600" },
  todoDone: { color: colors.muted, textDecorationLine: "line-through" },
  todoSub: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  cheer: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.successDim, borderRadius: radius.md, padding: space.md },
  cheerText: { flex: 1, color: colors.success, fontSize: font.sub, fontWeight: "700" },
  scoreRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  bigScore: { fontSize: 44, fontWeight: "900", lineHeight: 50 },
  bigUnit: { fontSize: font.body, fontWeight: "700", color: colors.muted },
  pill: { borderRadius: 999, paddingHorizontal: space.md, paddingVertical: 4 },
  pillText: { fontSize: font.sub, fontWeight: "800" },
  small: { color: colors.muted, fontSize: font.min },
  body: { color: colors.muted, fontSize: font.body },
  bodyStrong: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  bookTitle: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "700" },
  rowGap: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  yardBadge: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.header, alignItems: "center", justifyContent: "center" },
  newsRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
});
