import Ionicons from "@expo/vector-icons/Ionicons";
import { InboxCard } from "@/components/InboxCard";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AttendHomeCard } from "@/components/Attend";
import { SafetyHomeCard } from "@/components/Safety";
import { NoticeHomeCard } from "@/components/Notice";
import { CertHomeCard } from "@/components/Cert";
import { Avatar } from "@/components/Avatar";
import { EvalHomeCard } from "@/components/EvalHomeCard";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";
import { OutboxBanner } from "@/components/OutboxBanner";
import { ScoreSpark } from "@/components/ScoreSpark";
import { AppButton, Card, ErrorRetry, LoadingView, Screen, type IconName } from "@/components/ui";
import { useClassCaption } from "@/lib/classCaption";
import { claimHomeBonus, getLessonLive, getStudentHome, type StudentHome } from "@/lib/api";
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
  // 웰디 사용법 안내 (처음 로그인하면 저절로): 홈 칸들을 다 받은 뒤 시작
  useGuide("student.home", !!data || failed);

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

      <InboxCard spot="home.inbox" />
      <OutboxBanner />
      {failed ? <ErrorRetry onRetry={load} /> : !data ? <LoadingView /> : <HomeBody d={data} onChange={setData} />}
    </Screen>
  );
}

function HomeBody({ d, onChange }: { d: StudentHome; onChange: (d: StudentHome) => void }) {
  const { t } = useTranslation();
  const rows: { key: string; label: string; done: boolean; sub?: string; icon: IconName; tint: [string, string]; go: () => void }[] = [];
  if (d.today.daily) {
    rows.push({ key: "daily", label: t("hm_todayDaily"), done: d.today.daily.done >= d.today.daily.total, icon: "help-circle-outline", tint: TINT.blue,
      sub: t("hm_count", { done: d.today.daily.done, total: d.today.daily.total }), go: () => router.push("/daily") });
  }
  if (d.today.photo != null) {
    rows.push({ key: "photo", label: t("hm_todayPhoto"), done: d.today.photo, icon: "camera-outline", tint: TINT.orange, go: () => router.push("/student/upload") });
  }
  if (d.today.yard) {
    rows.push({ key: "yard", label: t("hm_todayYard", { name: t("gm_title") }), done: d.today.yard.done >= d.today.yard.total, icon: "boat-outline", tint: TINT.navy,
      sub: t("hm_count", { done: d.today.yard.done, total: d.today.yard.total }), go: () => router.push("/game") });
  }
  const allDone = rows.length > 0 && rows.every((r) => r.done);

  return (
    <>
      {/* 순서 (1212-menu1): 지금 하는 수업 → 오늘 꼭 할 것(출석·안전 점검·평가) → 공지 → 선급 시험 */}
      <LessonLive />
      <AttendHomeCard />
      <SafetyHomeCard />
      <EvalHomeCard spot="home.eval" />
      <NoticeHomeCard />
      <CertHomeCard />
      {rows.length ? (
        <Spot id="home.today">
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>{t("hm_today")}</Text>
          {rows.map((r) => (
            <Pressable key={r.key} onPress={r.go} style={({ pressed }) => [styles.todo, pressed && { opacity: 0.6 }]}>
              <View style={[styles.tile, { backgroundColor: r.tint[0] }]}>
                <Ionicons name={r.icon} size={22} color={r.tint[1]} />
              </View>
              <Text style={[styles.todoText, r.done && styles.todoDone]}>{r.label}</Text>
              {r.sub && !r.done ? <Text style={styles.todoSub}>{r.sub}</Text> : null}
              {r.done ? (
                <Ionicons name="checkmark-circle" size={26} color={colors.success} />
              ) : (
                <Ionicons name="chevron-forward" size={18} color={colors.faint} />
              )}
            </Pressable>
          ))}
          {allDone && !d.today.bonus ? (
            <View style={styles.cheer}>
              <Ionicons name="sparkles" size={18} color={colors.success} />
              <Text style={styles.cheerText}>{t("hm_allDone")}</Text>
            </View>
          ) : null}
          {d.today.bonus ? <Bonus b={d.today.bonus} onChange={onChange} /> : null}
        </Card>
        </Spot>
      ) : null}

      <Practice p={d.practice} />
      {d.study?.can_view ? (
        <Spot id="home.study">
          <Study s={d.study} />
        </Spot>
      ) : null}
      <Yard y={d.yard} />
      <News n={d.news} />
    </>
  );
}

/** 웰디가 지금 우리 반 수업을 듣고 있으면 알려 주는 띠 (30초마다 확인) */
function LessonLive() {
  const { t } = useTranslation();
  const [name, setName] = useState<string | null>(null);
  const cap = useClassCaption(); // 수업 자막이 있으면 바로 볼 수 있는 단추 (3초마다 새로 확인됨)
  useEffect(() => {
    let alive = true;
    const check = () =>
      getLessonLive()
        .then((r) => alive && setName(r.live ? r.course_name ?? "" : null))
        .catch(() => null);
    check();
    const id = setInterval(check, 30000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  if (name == null && !cap) return null;
  return (
    <Card style={styles.lesson}>
      <View style={styles.lessonRow}>
        <Ionicons name="ear-outline" size={22} color={colors.primaryText} />
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>{t("ls_stuTitle")}</Text>
          <Text style={styles.todoSub}>{cap ? t("cc_homeDesc") : t("ls_stuDesc")}</Text>
        </View>
      </View>
      {cap ? <AppButton label={t("cc_open")} icon="chatbox-ellipses-outline" onPress={() => router.push("/class-caption")} /> : null}
    </Card>
  );
}

/** 오늘 할 일을 다 하면 받는 조선소 보너스 (아직 / 받기 단추 / 받음) */
function Bonus({ b, onChange }: { b: NonNullable<StudentHome["today"]["bonus"]>; onChange: (d: StudentHome) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const reward = [
    b.reward.steel ? `${t("gm_steel")} ${b.reward.steel}` : null,
    b.reward.tech ? `${t("gm_tech")} ${b.reward.tech}` : null,
  ].filter(Boolean).join(" · ");
  const claim = async () => {
    setBusy(true);
    setErr("");
    try {
      onChange(await claimHomeBonus());
    } catch {
      setErr(t("error_network"));
    } finally {
      setBusy(false);
    }
  };
  if (b.claimed) {
    const lost = b.dropped?.steel ?? 0;
    return (
      <View style={{ gap: space.xs }}>
        <View style={styles.cheer}>
          <Ionicons name="gift" size={18} color={colors.success} />
          <Text style={styles.cheerText}>{t("hm_bonusGot", { reward })}</Text>
        </View>
        {lost > 0 ? <Text style={[styles.small, { color: colors.warning, textAlign: "center" }]}>{t("hm_bonusDropped", { n: lost.toLocaleString() })}</Text> : null}
      </View>
    );
  }
  if (b.ready) {
    // 창고 남은 자리: 강판 보상이 있는데 자리가 0이면 단추를 흐리게 (기술 포인트만 있으면 상관없음)
    const want = b.reward.steel ?? 0;
    const room = b.room?.steel;
    const full = want > 0 && room !== undefined && room <= 0;
    return (
      <View style={{ gap: space.xs }}>
        <AppButton label={busy ? t("auth_working") : t("hm_bonusClaim")} icon="gift-outline" onPress={claim} disabled={busy || full} />
        <Text style={[styles.small, { textAlign: "center" }]}>{reward}</Text>
        {full ? (
          <Text style={[styles.small, { color: colors.warning, textAlign: "center" }]}>{t("hm_bonusFull")}</Text>
        ) : want > 0 && room !== undefined ? (
          <Text style={[styles.small, { textAlign: "center" }, want > room && { color: colors.warning }]}>
            {t("hm_bonusRoom", { n: room.toLocaleString() })}
            {want > room ? ` · ${t("gm_roomLost", { n: (want - room).toLocaleString() })}` : ""}
          </Text>
        ) : null}
        {err ? <Text style={[styles.small, { color: colors.danger }]}>{err}</Text> : null}
      </View>
    );
  }
  return (
    <View style={styles.bonusHint}>
      <Ionicons name="gift-outline" size={18} color={colors.primary} />
      <Text style={styles.bonusText}>{t("hm_bonusHint", { reward })}</Text>
    </View>
  );
}

function Practice({ p }: { p: StudentHome["practice"] }) {
  const { t } = useTranslation();
  const latest = p?.latest;
  const c = scoreColor(latest?.score);
  return (
    <Spot id="home.practice">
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
          <ScoreSpark scores={p.recent.map((r) => r.score)} />
        </View>
      ) : null}
      <AppButton label={t("home_uploadCta")} icon="camera" onPress={() => router.push("/student/upload")} />
    </Card>
    </Spot>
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

/** 할 일 칸 왼쪽 색 아이콘 (바탕색, 아이콘색) */
const TINT: Record<"blue" | "orange" | "navy", [string, string]> = {
  blue: ["#E8F0FE", "#2F6FDB"],
  orange: [colors.primaryDim, colors.primary],
  navy: ["#E6EBF5", colors.header],
};

function shortDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}. ${d.getDate()}.`;
}

const styles = StyleSheet.create({
  lesson: { backgroundColor: colors.primaryDim, gap: space.sm },
  lessonRow: { flexDirection: "row", alignItems: "center", gap: space.md },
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
  todo: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
  tile: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  todoText: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "600" },
  todoDone: { color: colors.muted, textDecorationLine: "line-through" },
  todoSub: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  cheer: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.successDim, borderRadius: radius.md, padding: space.md },
  bonusHint: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.primaryDim, borderRadius: radius.md, padding: space.md },
  bonusText: { flex: 1, color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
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
