import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { Image } from "expo-image";

import { Avatar } from "@/components/Avatar";
import { Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import {
  getRanking,
  listCourses,
  type Course,
  type RankPeriod,
  type RankRow,
} from "@/lib/api";
import { PROCESSES, WORK_TYPES, positionsOf, type WorkType } from "@/lib/weld";
import { useSession } from "@/state/session";
import { colors, radius, scoreColor, space } from "@/theme";

const MEDAL = ["🥇", "🥈", "🥉"];

/** 랭킹 필터 (박사 2026-11-22): 기본 전체·전과정·종합·전체·전체, 마지막 선택을 기억 (로그아웃해도 남음) */
type Filters = {
  work: WorkType | "";
  course: string;
  period: RankPeriod;
  proc: string;
  pos: string;
};
const DEFAULT: Filters = {
  work: "",
  course: "all",
  period: "all",
  proc: "",
  pos: "",
};
const KEY = "aiwep.rankingFilters";
let saved: Filters | null = null; // 앱이 켜져 있는 동안은 바로 쓰고, 처음엔 저장해 둔 값을 읽는다

/** 거름 단추 하나 (누르면 선택지 창). 갤러리·랭킹 공통 */
export type Group = {
  key: string;
  title: string;
  value: string;
  def: string;
  current: string;
  options: { value: string; label: string }[];
  pick: (v: string) => void;
};
export const mk = (
  key: string,
  title: string,
  value: string,
  def: string,
  options: { value: string; label: string }[],
  pick: (v: string) => void,
): Group => ({
  key,
  title,
  value,
  def,
  options,
  pick,
  current: options.find((o) => o.value === value)?.label ?? options[0]?.label ?? "",
});

/** 거름 단추 줄: "공정 전체 ▾"처럼 작은 단추, 바꾼 것은 주황. 누르면 아래에서 선택지 창 */
export function FilterPills({ groups }: { groups: Group[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <View style={styles.pills}>
        {groups.map((g) => (
          <Pressable
            key={g.key}
            onPress={() => setOpen(g.key)}
            style={[styles.pill, g.value !== g.def && styles.pillOn]}
            accessibilityLabel={`${g.title} ${g.current}`}
          >
            <Text style={styles.pillTitle}>{g.title}</Text>
            <Text style={[styles.pillValue, g.value !== g.def && { color: colors.primaryText }]} numberOfLines={1}>
              {g.current}
            </Text>
            <Ionicons name="chevron-down" size={14} color={g.value !== g.def ? colors.primary : colors.muted} />
          </Pressable>
        ))}
      </View>
      <OptionSheet
        group={groups.find((g) => g.key === open) ?? null}
        onPick={(v) => {
          const g = groups.find((x) => x.key === open);
          setOpen(null);
          if (g) g.pick(v);
        }}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

/** 랭킹: 교육생 순위 (기간 안 최고 점수). 기본은 전체·전과정·종합·전체·전체.
 * 필터는 작은 버튼 한두 줄(누르면 선택지 창). 공정·자세를 고르면 그것끼리만 비교. 사람을 누르면 그 사람의 기록 전체 */
export function RankingScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const mine = user?.courses?.map((c) => c.id) ?? [];
  const [courses, setCourses] = useState<Course[]>([]);
  const [f, setF] = useState<Filters | null>(saved);
  const [data, setData] = useState<{
    rows: RankRow[];
    me: RankRow | null;
    total: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const req = useRef(0);

  useEffect(() => {
    if (!saved) {
      AsyncStorage.getItem(KEY)
        .then((v) => {
          const got = v
            ? { ...DEFAULT, ...(JSON.parse(v) as Partial<Filters>) }
            : DEFAULT;
          saved = got;
          setF(got);
        })
        .catch(() => setF((saved = DEFAULT)));
    }
    listCourses()
      .then(setCourses)
      .catch(() => null);
  }, []);

  const change = (patch: Partial<Filters>) => {
    if (!f) return;
    const next = { ...f, ...patch };
    // 고른 재료 형상에 없는 자세면 자세는 전체로
    if (next.pos && !positionsOf(next.work).includes(next.pos)) next.pos = "";
    saved = next;
    setF(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => null);
  };

  // 저장된 반이 없어졌으면 전과정으로
  const course =
    f &&
    (f.course === "all" ||
      !courses.length ||
      courses.some((c) => c.id === f.course))
      ? f.course
      : "all";

  const load = useCallback(() => {
    if (!f) return;
    const n = ++req.current;
    setFailed(false);
    setData(null);
    getRanking({
      process: f.proc,
      position: f.pos,
      period: f.period,
      course,
      work_type: f.work,
    })
      .then((r) => n === req.current && setData(r))
      .catch(() => n === req.current && setFailed(true));
  }, [f, course]);
  useFocusEffect(load);

  const courseOptions = [
    ...courses
      .filter((c) => mine.includes(c.id))
      .map((c) => ({
        value: c.id,
        label: t("gallery_myCourse", { name: c.name }),
      })),
    { value: "all", label: t("ranking_allCourses") },
    ...courses
      .filter((c) => !mine.includes(c.id))
      .map((c) => ({ value: c.id, label: c.name })),
  ];
  const all = { value: "", label: t("common_all") };
  const groups: Group[] = f
    ? [
        mk(
          "work",
          t("ranking_fWork"),
          f.work,
          "",
          [
            all,
            ...WORK_TYPES.map((w) => ({ value: w, label: t(`work_${w}`) })),
          ],
          (v) => change({ work: v as WorkType | "" }),
        ),
        mk("course", t("ranking_fCourse"), course, "all", courseOptions, (v) =>
          change({ course: v }),
        ),
        mk(
          "period",
          t("ranking_fPeriod"),
          f.period,
          "all",
          [
            { value: "all", label: t("ranking_all") },
            { value: "day", label: t("ranking_day") },
            { value: "week", label: t("ranking_week") },
            { value: "month", label: t("ranking_month") },
          ],
          (v) => change({ period: v as RankPeriod }),
        ),
        mk(
          "proc",
          t("upload_process"),
          f.proc,
          "",
          [all, ...PROCESSES.map((v) => ({ value: v, label: v }))],
          (v) => change({ proc: v }),
        ),
        mk(
          "pos",
          t("upload_position"),
          f.pos,
          "",
          [all, ...positionsOf(f.work).map((v) => ({ value: v, label: v }))],
          (v) => change({ pos: v }),
        ),
      ]
    : [];
  const meShown =
    data?.me && data.rows.some((r) => r.user_id === data.me!.user_id);

  const mixed = !f?.work || !f?.proc || !f?.pos;
  const rows = data?.rows ?? [];
  const podium = rows.filter((r) => r.rank <= 3).slice(0, 3);
  const rest = rows.filter((r) => !podium.includes(r));

  return (
    <View style={{ flex: 1 }}>
      <Screen>
        {!f ? <ActivityIndicator color={colors.primary} /> : <FilterPills groups={groups} />}

        {failed ? <ErrorRetry onRetry={load} /> : null}
        {!data && !failed ? <LoadingView /> : null}
        {data && rows.length === 0 ? <EmptyView icon="trophy-outline" text={t("ranking_empty")} /> : null}

        {podium.length ? <Podium rows={podium} myId={user?.id} /> : null}
        {rest.length ? (
          <Card style={styles.listCard}>
            {rest.map((r, i) => (
              <RankLine key={r.user_id} r={r} me={r.user_id === user?.id} mixed={mixed} first={i === 0} />
            ))}
          </Card>
        ) : null}
        {data && data.total > data.rows.length ? (
          <Text style={styles.hint}>{t("ranking_top", { n: data.rows.length, total: data.total })}</Text>
        ) : null}
        <Text style={styles.hint}>{t(f && f.work && f.proc && f.pos ? "ranking_rule" : "ranking_ruleAll")}</Text>
      </Screen>

      {/* 내 순위: 화면 아래에 고정 (목록 어디에 있어도 바로 보이게) */}
      {data?.me ? (
        <View style={styles.meBar}>
          <RankLine r={data.me} me mixed={mixed} first bar />
        </View>
      ) : null}
    </View>
  );
}

/** 1~3위 시상대: 가운데 1위가 가장 높게 */
function Podium({ rows, myId }: { rows: RankRow[]; myId?: string }) {
  const { t } = useTranslation();
  const order = [rows.find((r) => r.rank === 2), rows.find((r) => r.rank === 1), rows.find((r) => r.rank === 3)];
  const H = { 1: 64, 2: 44, 3: 30 } as Record<number, number>;
  return (
    <Card style={styles.podiumCard}>
      <View style={styles.podium}>
        {order.map((r, i) =>
          r ? (
            <Pressable
              key={r.user_id}
              style={styles.podCol}
              onPress={() => router.push({ pathname: "/student-view/[id]", params: { id: r.user_id } })}
            >
              <Text style={styles.podMedal}>{MEDAL[r.rank - 1]}</Text>
              <View style={[styles.podAvatar, r.user_id === myId && { borderColor: colors.primary }]}>
                <Avatar url={r.avatar_url} cacheKey={r.avatar_key} name={r.name} size={r.rank === 1 ? 60 : 48} />
              </View>
              <Text style={styles.podName} numberOfLines={1}>
                {r.name}
              </Text>
              <Text style={[styles.podScore, { color: scoreColor(r.score) }]}>{t("common_points", { score: r.score })}</Text>
              <View style={[styles.podStep, { height: H[r.rank] ?? 30 }, r.rank === 1 && { backgroundColor: colors.primary }]}>
                <Text style={[styles.podRank, r.rank === 1 && { color: colors.onPrimary }]}>{r.rank}</Text>
              </View>
            </Pressable>
          ) : (
            <View key={`e${i}`} style={styles.podCol} />
          ),
        )}
      </View>
    </Card>
  );
}

/** 4위부터 한 줄: 순위 · 사진 · 이름(반·공정) · 작은 비드 · 점수 */
function RankLine({ r, me, mixed, first, bar }: { r: RankRow; me?: boolean; mixed?: boolean; first?: boolean; bar?: boolean }) {
  const { t, i18n } = useTranslation();
  const date = new Date(r.created_at).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" });
  const meta = [
    r.courses.join(", "),
    mixed ? [r.work_type === "pipe" ? t("work_pipe") : t("work_plate"), r.process, r.position].filter(Boolean).join(" ") : null,
    date,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/student-view/[id]", params: { id: r.user_id } })}
      style={({ pressed }) => [styles.line, !first && styles.lineSep, me && !bar && styles.lineMe, pressed && { opacity: 0.7 }]}
    >
      <Text style={styles.lineRank}>{r.rank <= 3 ? MEDAL[r.rank - 1] : r.rank}</Text>
      <Avatar url={r.avatar_url} cacheKey={r.avatar_key} name={r.name} size={34} />
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>
          {r.name}
          {me ? <Text style={styles.meTag}> {t("ranking_me")}</Text> : null}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {meta}
        </Text>
      </View>
      {r.bead_url ? (
        <View style={styles.lineBead}>
          <Image source={{ uri: r.bead_url, cacheKey: r.bead_key ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
        </View>
      ) : null}
      <Text style={[styles.score, { color: scoreColor(r.score) }]}>{t("common_points", { score: r.score })}</Text>
    </Pressable>
  );
}

/** 필터 버튼을 누르면 아래에서 올라오는 선택지 창 */
export function OptionSheet({
  group,
  onPick,
  onClose,
}: {
  group: {
    title: string;
    value: string;
    options: { value: string; label: string }[];
  } | null;
  onPick: (v: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={!!group}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: space.lg + insets.bottom }]} onPress={() => null}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{group?.title}</Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityLabel={t("common_close")}
            >
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 420 }}>
            {group?.options.map((o) => {
              const on = o.value === group.value;
              return (
                <Pressable
                  key={o.value || "_all"}
                  onPress={() => onPick(o.value)}
                  style={({ pressed }) => [
                    styles.option,
                    pressed && { backgroundColor: colors.primaryDim },
                  ]}
                >
                  <Text style={[styles.optionText, on && styles.optionOn]}>
                    {o.label}
                  </Text>
                  {on ? (
                    <Ionicons
                      name="checkmark"
                      size={20}
                      color={colors.primary}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.faint, fontSize: 13 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  pillOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  pillTitle: { color: colors.faint, fontSize: 13 },
  pillValue: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
    flexShrink: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: "800" },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: space.xs,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionText: { color: colors.text, fontSize: 15 },
  optionOn: { color: colors.primaryText, fontWeight: "800" },
  error: { color: colors.danger },
  listCard: { paddingVertical: space.xs, gap: 0 },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 10 },
  lineSep: { borderTopWidth: 1, borderTopColor: colors.border },
  lineMe: { backgroundColor: colors.primaryDim, marginHorizontal: -space.lg, paddingHorizontal: space.lg },
  lineRank: { width: 30, textAlign: "center", color: colors.muted, fontWeight: "800", fontSize: 15 },
  lineBead: { width: 48, height: 24, borderRadius: 6, overflow: "hidden", backgroundColor: colors.cardAlt },
  meBar: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xs + 16, // 교육생 탭 가운데 큰 단추가 위로 솟아 있어 그만큼 띄움
    backgroundColor: colors.primaryDim,
    borderTopWidth: 1,
    borderTopColor: colors.primary,
  },
  podiumCard: { paddingBottom: 0, overflow: "hidden" },
  podium: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  podCol: { flex: 1, alignItems: "center", gap: 4 },
  podMedal: { fontSize: 24 },
  podAvatar: { borderRadius: 999, borderWidth: 3, borderColor: "transparent" },
  podName: { color: colors.text, fontWeight: "800", fontSize: 15, maxWidth: "100%" },
  podScore: { fontWeight: "900", fontSize: 18 },
  podStep: {
    alignSelf: "stretch",
    marginTop: 4,
    backgroundColor: colors.cardAlt,
    borderTopLeftRadius: radius.sm,
    borderTopRightRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  podRank: { color: colors.muted, fontWeight: "900", fontSize: 18 },
  top: { flexDirection: "row", alignItems: "center", gap: space.sm },
  me: { borderColor: colors.primary, borderWidth: 1 },
  rank: {
    color: colors.muted,
    fontWeight: "800",
    fontSize: 15,
    minWidth: 40,
    textAlign: "center",
  },
  medal: { fontSize: 26 },
  name: { color: colors.text, fontWeight: "700", fontSize: 15 },
  meTag: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 13 },
  score: { fontWeight: "800", fontSize: 16 },
});
