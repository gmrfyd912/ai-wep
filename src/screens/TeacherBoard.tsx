import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { Avatar } from "@/components/Avatar";
import { CertBoardCard } from "@/components/Cert";
import { MiniCard, Tile, TINT, type Tint } from "@/components/tiles";
import { Card, EmptyView, ErrorRetry, LoadingView, SectionTitle } from "@/components/ui";
import {
  approveMember,
  getCourseToday,
  type BriefStudent,
  type CourseTeacher,
  type CourseToday,
  type HelpReason,
  type StudentCard,
} from "@/lib/api";
import { clock } from "@/app/lesson";
import { useLesson } from "@/lib/lesson";
import { DailyBoardSection } from "@/screens/DailyBoard";
import { colors, font, radius, scoreColor, space } from "@/theme";
import { Spot } from "@/components/Guide";

const TREND_ICON = { up: "trending-up", down: "trending-down", flat: "remove" } as const;
const TREND_COLOR = { up: colors.success, down: colors.danger, flat: colors.faint };

/** 담임·부담임 한 줄 */
export function TeacherLine({ teachers, light }: { teachers: CourseTeacher[]; light?: boolean }) {
  const { t } = useTranslation();
  const homeroom = teachers.filter((x) => x.course_role === "homeroom").map((x) => x.name);
  const assistants = teachers.filter((x) => x.course_role !== "homeroom").map((x) => x.name);
  const parts = [
    `${t("course_homeroom")}: ${homeroom.join(", ") || "—"}`,
    assistants.length ? `${t("course_assistant")}: ${assistants.join(", ")}` : null,
  ].filter(Boolean);
  return <Text style={[styles.meta, light && { color: "#C9D2E6" }]}>{parts.join(" · ")}</Text>;
}

/** 수업 듣기 웰디: 듣는 중이면 시간을 보여 준다 */
export function LessonCard() {
  const { t } = useTranslation();
  const st = useLesson();
  const live = st.status !== "idle" && st.mode === "lesson";
  return (
    <MiniCard
      icon="mic-outline"
      tint={live ? TINT.orange : TINT.navy}
      title={t("ls_title")}
      desc={live ? t("ls_cardLive", { time: clock(st.seconds) }) : t("ls_cardDesc")}
      onPress={() => router.push("/lesson")}
    />
  );
}

/** 회의 듣기: 듣는 중이면 시간을 보여 준다 */
export function MeetingCard() {
  const { t } = useTranslation();
  const st = useLesson();
  const live = st.status !== "idle" && st.mode === "meeting";
  return (
    <MiniCard
      icon="people-circle-outline"
      tint={live ? TINT.orange : TINT.blue}
      title={t("mt_title")}
      desc={live ? t("mt_cardLive", { time: clock(st.seconds) }) : t("mt_cardDesc")}
      onPress={() => router.push("/meeting")}
    />
  );
}

/** 오늘 출석: 받는 중이면 주황, 다 받았으면 결과 숫자. 누르면 출석 받기(열기) 화면 */
function AttendCard({ courseId, a }: { courseId: string; a: NonNullable<CourseToday["attendance"]> }) {
  const { t } = useTranslation();
  const c = a.counts;
  const desc = a.open
    ? t("at_cardOpen", { n: (c?.present ?? 0) + (c?.late ?? 0), total: c ? Object.values(c).reduce((x, y) => x + (y ?? 0), 0) : 0 })
    : c
      ? t("at_cardDone", { p: c.present + c.early, l: c.late, a: c.absent, x: c.excused })
      : t("at_cardNone");
  return (
    <View style={styles.pair}>
      <MiniCard
        icon="hand-right-outline"
        tint={a.open ? TINT.orange : c ? TINT.green : TINT.navy}
        title={a.open ? t("at_cardOpenTitle") : t("at_takeTitle")}
        desc={desc}
        onPress={() => router.push({ pathname: "/attend-take", params: a.open ? { session: a.open } : a.latest ? { session: a.latest } : { course: courseId } })}
      />
      <MiniCard icon="calendar-outline" tint={TINT.blue} title={t("at_bookTitle")} desc={t("at_bookShort")} onPress={() => router.push({ pathname: "/attendance", params: { course: courseId } })} />
    </View>
  );
}

/** 안전 점검: 아직 안 연 실습장·안 닫은 실습장·위험 신고가 있으면 주황, 다 됐으면 초록 */
function SafetyCard({ courseId, s }: { courseId: string; s: NonNullable<CourseToday["safety"]> }) {
  const { t } = useTranslation();
  const warn = !s.duty_set || !s.windows || (s.reports ?? 0) > 0 || (s.used && !s.closed && new Date().getHours() >= 16);
  const desc = !s.duty_set
    ? t("sf_cardSetup")
    : [
        s.windows ? (s.closed ? t("sf_cardClosed") : t("sf_cardOpen")) : t("sf_cardNotOpen"),
        t("sf_cardPpe", { n: s.done ?? 0, total: s.total ?? 0 }),
        s.reports ? t("sf_cardReports", { n: s.reports }) : "",
      ].filter(Boolean).join(" · ");
  return (
    <MiniCard
      icon="shield-checkmark-outline"
      tint={warn ? TINT.orange : TINT.green}
      title={t("sf_title")}
      desc={desc}
      onPress={() => router.push({ pathname: "/safety-course", params: { course: courseId } })}
    />
  );
}

type Care = "pending" | "daily_left" | "no_photo_week";
type Sort = "name" | "low" | "old";
type Part = "students" | "daily";

/**
 * 한 반의 "오늘 우리 반" (교사 홈·과정 보드에서 같이 씀):
 * 반 요약 → 챙길 것 숫자 3개(누르면 명단) → 바로 하기 → 도움이 필요한 교육생 → [교육생 목록 | 오늘의 문제]
 */
/**
 * home: 교사 홈(반 보드)에서 쓸 때. 선급 시험 카드와 평가 관리는 '평가' 탭, 바로 하기·수업 듣기는 '수업' 탭으로 옮겨서
 * 홈에서는 안 보인다 (메뉴 재정리 1212-menu1). 관리자·행정관리자의 과정 화면(/course/[id])은 그대로.
 */
export function TeacherBoard({ courseId, quick = true, home = false }: { courseId: string; quick?: boolean; home?: boolean }) {
  const { t } = useTranslation();
  const [d, setD] = useState<CourseToday | null>(null);
  const [failed, setFailed] = useState(false);
  const [care, setCare] = useState<Care | null>(null);
  const [sort, setSort] = useState<Sort>("name");
  const [part, setPart] = useState<Part>("students");
  const [helpInfo, setHelpInfo] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    getCourseToday(courseId)
      .then(setD)
      .catch(() => setFailed(true));
  }, [courseId]);

  // 화면에 들어올 때마다 새로 불러온다 (승인·초기화 뒤 바로 반영)
  useFocusEffect(load);

  if (failed && !d) return <ErrorRetry onRetry={load} />;
  if (!d) return <LoadingView />;

  const approve = async (id: string) => {
    try {
      await approveMember(id);
      load();
    } catch {
      setFailed(true);
    }
  };

  const cares: { key: Care; icon: keyof typeof Ionicons.glyphMap; tint: Tint; label: string; n: number }[] = [
    { key: "pending", icon: "person-add-outline", tint: TINT.orange, label: t("th_pending"), n: d.counts.pending },
    { key: "daily_left", icon: "help-circle-outline", tint: TINT.blue, label: t("th_dailyLeft"), n: d.counts.daily_left },
    { key: "no_photo_week", icon: "camera-outline", tint: TINT.navy, label: t("th_noPhoto"), n: d.counts.no_photo_week },
  ];
  const students = sorted(d.students.filter((s) => s.status !== "pending"), sort);

  return (
    <View style={{ gap: space.md }}>
      {/* 반 요약: 남색 띠 */}
      <Spot id="tb.hero">
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>{t("th_today", { course: d.course.name })}</Text>
        <TeacherLine teachers={d.teachers} light />
        <View style={styles.heroStats}>
          <HeroStat value={String(d.summary.student_count)} label={t("teacher_students")} />
          <HeroStat value={String(d.summary.weekly_submissions)} label={t("staff_weeklySubmissions")} />
          <HeroStat value={d.summary.avg_score == null ? "—" : String(d.summary.avg_score)} label={t("teacher_avgScore")} />
          <HeroStat value={`${d.daily.finished}/${d.daily.count}`} label={t("th_dailyDone")} />
        </View>
      </View>

      </Spot>

      {/* 출석 체크 (관리자가 켰을 때만) */}
      {d.attendance?.on && !d.attendance.need_sql ? (
        <Spot id="tb.attend">
          <AttendCard courseId={courseId} a={d.attendance} />
        </Spot>
      ) : null}

      {/* 안전 점검 (관리자가 켰을 때만): 실습장 열기·닫기, 보호구 점검 수, 새 위험 신고 */}
      {d.safety?.on && !d.safety.need_sql ? (
        <Spot id="tb.safety">
          <SafetyCard courseId={courseId} s={d.safety} />
        </Spot>
      ) : null}

      {/* 선급 시험 (관리자가 켰을 때만, 다가오는 시험·준비 상태) */}
      {home ? null : <CertBoardCard courseId={courseId} />}

      {/* 챙길 것 3가지 */}
      <Spot id="tb.care" style={{ gap: space.md }}>
      <SectionTitle>{t("th_care")}</SectionTitle>
      <View style={styles.careRow}>
        {cares.map((c) => {
          const on = care === c.key;
          return (
            <Pressable
              key={c.key}
              onPress={() => setCare(on ? null : c.key)}
              style={({ pressed }) => [styles.careBox, on && styles.careOn, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityState={{ expanded: on }}
            >
              <Tile icon={c.icon} tint={c.tint} size={34} />
              <Text style={[styles.careNum, { color: c.n ? colors.text : colors.success }]}>{c.n}</Text>
              <Text style={styles.careLabel} numberOfLines={2}>
                {c.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {care ? <CareList d={d} care={care} canApprove={d.can_care} onApprove={approve} /> : null}
      </Spot>

      {/* 바로 하기 */}
      {quick ? (
        <Spot id="tb.quick">
        <View style={styles.pair}>
          <MiniCard
            icon="flash-outline"
            tint={TINT.orange}
            title={t("lo_teacherTitle").replace("⚡", "").trim()}
            desc={t("theory_oxDesc")}
            onPress={() => router.push("/live-ox")}
          />
          <MiniCard icon="podium-outline" tint={TINT.blue} title={t("sb_title")} desc={t("theory_sbDesc")} onPress={() => router.push("/study-board")} />
        </View>
        </Spot>
      ) : null}

      {quick ? (
        <Spot id="tb.lesson">
          <View style={styles.pair}>
            <LessonCard />
            <MeetingCard />
          </View>
        </Spot>
      ) : null}

      {/* 평가 (평가 E1): 실습 평가 열기·점수 확정·평가표 */}
      {home ? null : (
        <Spot id="tb.assess">
          <MiniCard
            icon="ribbon-outline"
            tint={TINT.green}
            title={t("as_manage_title")}
            desc={t("as_board_desc")}
            onPress={() => router.push({ pathname: "/assess", params: { course: courseId } })}
          />
        </Spot>
      )}

      {/* 도움이 필요한 교육생 */}
      <Spot id="tb.help">
      <View style={styles.rowBetween}>
        <SectionTitle>{t("th_help")}</SectionTitle>
        <Pressable onPress={() => setHelpInfo(!helpInfo)} hitSlop={10} accessibilityLabel={t("th_helpWhy")}>
          <Ionicons name="information-circle-outline" size={20} color={colors.muted} />
        </Pressable>
      </View>
      </Spot>
      {helpInfo ? <Text style={styles.meta}>{t("th_helpInfo", { score: d.pass_score })}</Text> : null}
      {d.help.length === 0 ? (
        <Card style={styles.okCard}>
          <Ionicons name="checkmark-circle" size={22} color={colors.success} />
          <Text style={styles.okText}>{t("th_helpNone")}</Text>
        </Card>
      ) : (
        <Card style={styles.listCard}>
          {d.help.map((h, i) => (
            <Pressable key={h.id} onPress={() => openStudent(h.id)} style={[styles.line, i > 0 && styles.lineTop]}>
              <Avatar url={h.avatar_url} cacheKey={h.avatar_key} name={h.name} size={34} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {h.name}
                </Text>
                <View style={styles.pills}>
                  {h.reasons.map((r) => (
                    <View key={r.code} style={[styles.pill, { backgroundColor: reasonBg(r) }]}>
                      <Text style={[styles.pillText, { color: reasonColor(r) }]}>{reasonText(t, r)}</Text>
                    </View>
                  ))}
                </View>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.faint} />
            </Pressable>
          ))}
        </Card>
      )}

      {/* 교육생 목록 | 오늘의 문제 */}
      <Spot id="tb.list">
      <View style={styles.seg} accessibilityRole="tablist">
        {(["students", "daily"] as const).map((p) => (
          <Pressable
            key={p}
            onPress={() => setPart(p)}
            style={[styles.segBtn, part === p && styles.segOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: part === p }}
          >
            <Text style={[styles.segText, part === p && styles.segTextOn]}>{t(p === "students" ? "th_tabStudents" : "dq_boardTitle")}</Text>
          </Pressable>
        ))}
      </View>
      </Spot>
      {part === "students" ? (
        <>
          <View style={styles.sortRow}>
            {(["name", "low", "old"] as const).map((k) => (
              <Pressable key={k} onPress={() => setSort(k)} style={[styles.sortBtn, sort === k && styles.sortOn]} hitSlop={4}>
                <Text style={[styles.sortText, sort === k && styles.sortTextOn]}>{t(SORT_KEY[k])}</Text>
              </Pressable>
            ))}
          </View>
          {students.length === 0 ? (
            <EmptyView icon="people-outline" text={t("board_noStudents")} />
          ) : (
            <Card style={styles.listCard}>
              {students.map((s, i) => (
                <StudentLine key={s.id} s={s} first={i === 0} />
              ))}
            </Card>
          )}
          <Text style={styles.meta}>{t("th_listLegend")}</Text>
        </>
      ) : (
        <DailyBoardSection courseId={courseId} />
      )}
    </View>
  );
}

const SORT_KEY = { name: "th_sortName", low: "th_sortLow", old: "th_sortOld" } as const;

function sorted(list: StudentCard[], sort: Sort) {
  const out = [...list];
  if (sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  // 점수 낮은 순: 점수 없는 사람은 맨 아래
  if (sort === "low") out.sort((a, b) => (a.last_score ?? 999) - (b.last_score ?? 999));
  // 오래 안 낸 순: 한 번도 안 낸 사람이 맨 위
  if (sort === "old") out.sort((a, b) => (a.last_at ?? "").localeCompare(b.last_at ?? ""));
  return out;
}

function openStudent(id: string) {
  router.push({ pathname: "/student-view/[id]", params: { id } });
}

/** 교육생 한 줄: 사진 · 이름 · 이번 주 n회 · 자주 나온 결함 · 오르내림 · 최근 점수 */
function StudentLine({ s, first }: { s: StudentCard; first: boolean }) {
  const { t } = useTranslation();
  const defect = s.frequent_defect ? t(`defect_${s.frequent_defect}`, { defaultValue: s.frequent_defect }) : null;
  return (
    <Pressable onPress={() => openStudent(s.id)} style={[styles.line, !first && styles.lineTop]}>
      <Avatar url={s.avatar_url} cacheKey={s.avatar_key} name={s.name} size={34} />
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>
          {s.name}
          {s.status === "disabled" ? <Text style={styles.meta}>{"  " + t("manage_statusDisabled")}</Text> : null}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {t("board_weekCount", { count: s.week_count })}
          {defect ? ` · ${defect}` : ""}
          {s.last_at ? ` · ${shortDate(s.last_at)}` : ""}
        </Text>
      </View>
      <Ionicons name={TREND_ICON[s.trend]} size={18} color={TREND_COLOR[s.trend]} />
      <Text style={[styles.score, { color: scoreColor(s.last_score) }]}>{s.last_score ?? "—"}</Text>
    </Pressable>
  );
}

/** 챙길 것 숫자를 누르면 나오는 명단 (승인 대기는 바로 승인 단추) */
function CareList({ d, care, canApprove, onApprove }: { d: CourseToday; care: Care; canApprove: boolean; onApprove: (id: string) => void }) {
  const { t } = useTranslation();
  const list: (BriefStudent & { done?: number; total?: number })[] = d.lists[care];
  if (list.length === 0) {
    return (
      <Card style={styles.okCard}>
        <Ionicons name="checkmark-circle" size={22} color={colors.success} />
        <Text style={styles.okText}>{t("th_careNone")}</Text>
      </Card>
    );
  }
  return (
    <Card style={styles.listCard}>
      {list.map((s, i) => (
        <Pressable
          key={s.id}
          onPress={care === "pending" ? undefined : () => openStudent(s.id)}
          style={[styles.line, i > 0 && styles.lineTop]}
        >
          <Avatar url={s.avatar_url} cacheKey={s.avatar_key} name={s.name} size={30} />
          <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>
            {s.name}
          </Text>
          {care === "daily_left" ? <Text style={styles.meta}>{t("dq_dayDone", { done: s.done ?? 0, total: s.total ?? 0 })}</Text> : null}
          {care === "pending" && canApprove ? (
            <Pressable onPress={() => onApprove(s.id)} style={({ pressed }) => [styles.approve, pressed && { opacity: 0.7 }]} accessibilityRole="button">
              <Text style={styles.approveText}>{t("admin_memberApprove")}</Text>
            </Pressable>
          ) : null}
          {care !== "pending" ? <Ionicons name="chevron-forward" size={16} color={colors.faint} /> : null}
        </Pressable>
      ))}
    </Card>
  );
}

function reasonText(t: TFunction, r: HelpReason) {
  if (r.code === "absent_often") return t("th_rAbsent", { n: r.n });
  if (r.code === "low_score") return t("th_rLow", { n: r.n });
  if (r.code === "score_down") return t("th_rDown");
  if (r.code === "no_photo") return r.n == null ? t("th_rNoPhotoEver") : t("th_rNoPhoto", { n: r.n });
  return t("th_rDaily", { n: r.n });
}
const reasonColor = (r: HelpReason) => (r.code === "low_score" || r.code === "score_down" || r.code === "absent_often" ? colors.danger : colors.warning);
const reasonBg = (r: HelpReason) => (r.code === "low_score" || r.code === "score_down" || r.code === "absent_often" ? colors.dangerDim : colors.warningDim);

function HeroStat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.heroStat}>
      <Text style={styles.heroValue}>{value}</Text>
      <Text style={styles.heroLabel} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

function shortDate(iso: string) {
  const x = new Date(iso);
  return Number.isNaN(x.getTime()) ? "" : `${x.getMonth() + 1}.${x.getDate()}.`;
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.header, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  heroTitle: { color: colors.headerText, fontSize: font.title, fontWeight: "800" },
  heroStats: { flexDirection: "row", marginTop: space.xs },
  heroStat: { flex: 1, alignItems: "center", gap: 2 },
  heroValue: { color: colors.headerText, fontSize: 22, fontWeight: "800" },
  heroLabel: { color: "#C9D2E6", fontSize: 12, textAlign: "center" },
  careRow: { flexDirection: "row", gap: space.sm },
  careBox: {
    flex: 1,
    gap: 4,
    padding: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: "#EDF0F5",
    shadowColor: "#1E2A4A",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  careOn: { borderColor: colors.primary },
  careNum: { fontSize: 24, fontWeight: "900", marginTop: 2 },
  careLabel: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  pair: { flexDirection: "row", gap: space.md },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  okCard: { flexDirection: "row", alignItems: "center", gap: space.sm },
  okText: { flex: 1, color: colors.success, fontSize: font.sub, fontWeight: "700" },
  listCard: { gap: 0, paddingVertical: space.xs },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, minHeight: 48 },
  lineTop: { borderTopWidth: 1, borderTopColor: colors.border },
  name: { color: colors.text, fontWeight: "700", fontSize: font.body },
  meta: { color: colors.muted, fontSize: font.min },
  score: { width: 40, textAlign: "right", fontSize: 18, fontWeight: "800" },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "700" },
  approve: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: space.md },
  approveText: { color: colors.onPrimary, fontSize: font.sub, fontWeight: "800" },
  seg: { flexDirection: "row", backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: 4, marginTop: space.sm },
  segBtn: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  segOn: { backgroundColor: colors.card, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segText: { color: colors.muted, fontSize: font.body, fontWeight: "700" },
  segTextOn: { color: colors.text },
  sortRow: { flexDirection: "row", gap: space.sm },
  sortBtn: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.cardAlt },
  sortOn: { backgroundColor: colors.header },
  sortText: { color: colors.muted, fontSize: font.min, fontWeight: "700" },
  sortTextOn: { color: colors.headerText },
});
