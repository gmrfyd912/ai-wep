import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { Spot } from "@/components/Guide";
import { StudyBuddy } from "@/components/StudyBuddy";
import { useGuide } from "@/lib/guide";
import { MiniCard, Tile, TINT } from "@/components/tiles";
import { AppButton, Body, Card, Chips, ListRow, Screen, SectionTitle } from "@/components/ui";
import { getLastWeek, getMyDaily, getMyTextbookAfterSave, type LastWeek, type MyDaily, type MyTextbook, type TocPart } from "@/lib/api";
import { LessonCard } from "@/screens/TeacherBoard";
import { ProgressBar, textbookError } from "@/screens/TextbookParts";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

/** 이론 탭 (교육생·교사 같이 씀): 웰디 인사 → 오늘의 문제 → 이어서 보기 → 작은 카드 둘 → 편·장별 진도 */
export function TheoryHome() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [data, setData] = useState<MyTextbook | null>(null);
  const [daily, setDaily] = useState<MyDaily | null | "failed">(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [greeted, setGreeted] = useState("");
  // 월요일이면 인사말로 지난주 결산 (실패하면 보통 인사말)
  const [recap, setRecap] = useState<LastWeek | null | "none">(null);
  // 과정별 교재가 여러 권이면 고른 교재 (처음엔 서버가 마지막으로 보던 교재를 줌)
  const [bookId, setBookId] = useState<string | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      getMyTextbookAfterSave(bookId)
        .then((d) => {
          setData(d);
          setError("");
        })
        .catch((e) => setError(textbookError(t, e)));
      getMyDaily(i18n.language)
        .then(setDaily)
        .catch(() => setDaily((d) => d ?? "failed"));
      getLastWeek()
        .then((r) => setRecap((old) => old ?? (r.monday ? r : "none")))
        .catch(() => setRecap((old) => old ?? "none"));
    }, [t, i18n.language, bookId]),
  );

  const book = data?.book ? data : null;
  const name = user?.name ?? "";
  // 인사말: 처음 받은 내용으로 한 번 정한다 (돌아올 때마다 말이 바뀌지 않게)
  let line = greeted;
  const todayQ = daily && daily !== "failed" && daily.ready ? daily : null;
  if (!line && data && daily && recap) {
    const week = recap !== "none" && book?.can_view ? recapLine(t, recap, name, user?.role) : "";
    if (week) line = week;
    else if (!data.book) line = t("buddy_helloNoBook", { name });
    else if (!book?.can_view) line = t("buddy_helloHidden", { name });
    else if (book.last_page) line = t("buddy_helloContinue", { name, page: printed(book.last_page, book.book.page_offset) });
    else if (user?.role === "teacher" || user?.role === "admin") line = t("buddy_helloTeacher", { name, board: t("sb_title"), ox: t("lo_teacherTitle").replace("⚡", "").trim() });   // 교사에게는 교사용 인사 (점검 방7)
    else line = t("buddy_helloFirst", { name });
    if (todayQ && todayQ.done < todayQ.total) line += " " + t("buddy_dailyWaiting", { n: todayQ.total - todayQ.done });
    setGreeted(line);
  }

  const openAt = (page: number) => {
    if (!book) return;
    router.push(`/book?id=${book.book.id}&page=${page}`);
  };

  const isStaff = user ? user.role === "teacher" || user.role === "admin" : false;
  // 웰디 사용법 안내: 교재·매일 문제를 받은 뒤 시작
  useGuide(`${user?.role ?? "x"}.theory`, !!line || !!error);
  const dailyDone = todayQ ? todayQ.done >= todayQ.total : false;

  return (
    <Screen>
      {/* 교사 '수업' 탭 (1212-menu1): 수업 듣기 웰디를 맨 위에 (반 보드에서 옮김) */}
      {user?.role === "teacher" ? (
        <Spot id="cl.lesson">
          <LessonCard />
        </Spot>
      ) : null}
      {/* 웰디: 작은 얼굴 + 말풍선 (말은 끝까지), 누르면 대화 */}
      {line ? (
        <Spot id="theory.buddy">
          <StudyBuddy text={line} compact size={64} onPress={() => router.push("/tutor")} />
        </Spot>
      ) : (
        <ActivityIndicator color={colors.primary} />
      )}
      {book && book.can_view ? (
        <Pressable style={styles.askRow} onPress={() => router.push(data?.books && data.books.length > 1 && book ? `/tutor?book=${book.book.id}` : "/tutor")} accessibilityRole="button">
          <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.primary} />
          <Text style={styles.askText}>{t("tutor_talk")}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </Pressable>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {/* ① 오늘의 문제 */}
      {todayQ ? (
        <Spot id="theory.daily">
        <Card onPress={() => router.push("/daily")} style={styles.card}>
          <View style={styles.headRow}>
            <Tile icon="help-circle-outline" tint={TINT.blue} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{t("dq_title")}</Text>
              <Text style={[styles.small, dailyDone && { color: colors.success }]}>
                {dailyDone
                  ? t("theory_dailyAllDone", { score: todayQ.score, max: todayQ.max_score })
                  : t("theory_dailyLeft", { n: todayQ.total - todayQ.done })}
              </Text>
            </View>
            {todayQ.streak > 0 ? <Text style={styles.streak}>{t("dq_streak", { n: todayQ.streak })}</Text> : null}
          </View>
          <View style={styles.unitRow}>
            <View style={{ flex: 1 }}>
              <ProgressBar ratio={todayQ.total ? todayQ.done / todayQ.total : 0} color={dailyDone ? colors.success : colors.primary} />
            </View>
            <Text style={styles.small}>{t("dq_dayDone", { done: todayQ.done, total: todayQ.total })}</Text>
          </View>
          <AppButton
            label={dailyDone ? t("dq_review") : t("dq_start")}
            icon={dailyDone ? "checkmark-done-outline" : "create-outline"}
            variant={dailyDone ? "secondary" : "primary"}
            onPress={() => router.push("/daily")}
          />
        </Card>
        </Spot>
      ) : null}

      {data && !data.book ? <Body muted>{t("theory_noBook")}</Body> : null}
      {book && !book.can_view ? <Body muted>{t("theory_hidden")}</Body> : null}

      {/* 과정별 교재: 여러 권이면 바꿔 보기 */}
      {data?.books && data.books.length > 1 ? (
        <View style={{ gap: space.xs }}>
          <Text style={styles.small}>{t("theory_pickBook")}</Text>
          <Chips<string>
            options={data.books.map((b) => ({ value: b.id, label: b.title }))}
            value={data.book?.id ?? ""}
            onChange={setBookId}
          />
        </View>
      ) : null}

      {/* ② 이어서 보기 */}
      {book && book.can_view ? (
        <Spot id="theory.book">
        <Card style={styles.card}>
          <View style={styles.headRow}>
            <Tile icon="book-outline" tint={TINT.orange} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle} numberOfLines={1}>{book.book.title}</Text>
              <Text style={styles.small}>
                {t("theory_pagesDone", { done: book.done_count, pages: book.book.pages })} · {pct(book.done_count, book.book.pages)}%
              </Text>
            </View>
          </View>
          <ProgressBar ratio={book.book.pages ? book.done_count / book.book.pages : 0} />
          <AppButton
            label={book.last_page ? t("theory_continue", { page: printed(book.last_page, book.book.page_offset) }) : t("theory_start")}
            icon="book-outline"
            variant={todayQ && !dailyDone ? "secondary" : "primary"}
            onPress={() => openAt(book.last_page ?? firstPage(book.toc))}
          />
          {book.last_page ? (
            <Pressable onPress={() => openAt(firstPage(book.toc))} hitSlop={8} style={styles.linkRow}>
              <Ionicons name="play-skip-back-outline" size={14} color={colors.muted} />
              <Text style={styles.link}>{t("theory_start")}</Text>
            </Pressable>
          ) : null}
        </Card>
        </Spot>
      ) : null}

      {/* ③ 작은 카드 두 개: 교육생 = 학습 보드·조선소, 교사 = 돌발 OX·학습 보드 */}
      {data?.book || isStaff || user?.role === "student" ? (
        <Spot id="theory.cards" style={styles.pair}>
          {isStaff ? (
            <MiniCard icon="flash-outline" tint={TINT.orange} title={t("lo_teacherTitle").replace("⚡", "").trim()} desc={t("theory_oxDesc")} onPress={() => router.push("/live-ox")} />
          ) : null}
          {data?.book || isStaff ? (
            <MiniCard icon="podium-outline" tint={TINT.blue} title={t("sb_title")} desc={t("theory_sbDesc")} onPress={() => router.push("/study-board")} />
          ) : null}
          {user?.role === "student" ? (
            <MiniCard icon="boat-outline" tint={TINT.navy} title={t("gm_title")} desc={t("theory_yardDesc")} onPress={() => router.push("/game")} />
          ) : null}
        </Spot>
      ) : null}

      <Spot id="theory.summary">
        <ListRow icon="reader-outline" title={t("lsum_title")} desc={t("lsum_listDesc")} onPress={() => router.push("/lesson-summaries")} />
      </Spot>
      <Spot id="theory.popular">
        <ListRow icon="trophy-outline" title={t("pq_title")} desc={t("pq_desc")} onPress={() => router.push("/popular-questions")} />
      </Spot>
      {user?.role === "student" || user?.role === "teacher" ? (
        <Spot id="theory.captions">
          <ListRow icon="chatbox-ellipses-outline" title={t("cc_pastTitle")} desc={t("cc_pastDesc")} onPress={() => router.push("/class-captions")} />
        </Spot>
      ) : null}

      {/* ④ 단원 목록 */}
      {book && book.can_view ? (
        <>
          <Spot id="theory.units">
            <SectionTitle>{t("theory_units")}</SectionTitle>
          </Spot>
          <Legend />
          {book.toc.length === 0 ? <Body muted>{t("theory_noToc")}</Body> : null}
          {book.toc.length > 0 ? (
            <Card style={{ gap: 0, paddingVertical: space.xs }}>
              {book.toc.map((part, pi) => (
                <View key={pi} style={[styles.part, pi > 0 && styles.partLine]}>
                  <Pressable
                    style={styles.rowBetween}
                    onPress={() => (part.chapters.length === 0 ? part.pdf_page && openAt(part.pdf_page) : setOpen(open === pi ? null : pi))}
                  >
                    <Text style={styles.partTitle} numberOfLines={2}>
                      {part.title}
                    </Text>
                    <Ionicons
                      name={part.chapters.length === 0 ? "chevron-forward" : open === pi ? "chevron-up" : "chevron-down"}
                      size={18}
                      color={colors.faint}
                    />
                  </Pressable>
                  <UnitBar done={part.done ?? 0} total={part.total ?? 0} />
                  {open === pi && part.chapters.length > 0 ? (
                    <View style={{ gap: space.xs, marginTop: space.xs }}>
                      {part.chapters.map((ch, ci) => (
                        <Pressable key={ci} style={styles.chapter} onPress={() => ch.pdf_page && openAt(ch.pdf_page)} disabled={!ch.pdf_page}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.chTitle} numberOfLines={2}>
                              {ch.title}
                            </Text>
                            {ch.page !== null ? <Text style={styles.small}>p.{ch.page}</Text> : null}
                          </View>
                          <UnitBar done={ch.done ?? 0} total={ch.total ?? 0} />
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function UnitBar({ done, total }: { done: number; total: number }) {
  const full = total > 0 && done >= total;
  return (
    <View style={styles.unitRow}>
      <View style={{ flex: 1 }}>
        <ProgressBar ratio={total ? done / total : 0} color={full ? colors.success : colors.primary} />
      </View>
      <Text style={[styles.small, full && { color: colors.success }]}>{full ? "✓" : `${pct(done, total)}%`}</Text>
    </View>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <View style={styles.legend}>
      <View style={styles.legendItem}>
        <View style={[styles.swatch, { backgroundColor: colors.primary }]} />
        <Text style={styles.small}>{t("theory_legendDoing")}</Text>
      </View>
      <View style={styles.legendItem}>
        <View style={[styles.swatch, { backgroundColor: colors.success }]} />
        <Text style={styles.small}>{t("theory_legendDone")}</Text>
      </View>
      <Text style={styles.small}>{t("theory_legendRule")}</Text>
    </View>
  );
}

/** 월요일 인사말: 지난주 결산 (교육생은 내 기록, 교사·관리자는 맡은 반) */
function recapLine(t: TFunction, r: LastWeek, name: string, role?: string): string {
  const parts: string[] = [];
  if (r.me) {
    const m = r.me;
    if (!m.solved) return t("recap_none", { name });
    parts.push(t("recap_student", { name, solved: m.solved, rate: m.rate }));
    if (m.prev_rate != null && m.prev_solved > 0 && m.prev_rate !== m.rate) {
      parts.push(m.rate > m.prev_rate ? t("recap_up", { n: m.rate - m.prev_rate }) : t("recap_down", { n: m.prev_rate - m.rate }));
    }
    if (m.live) parts.push(t("recap_live", { n: m.live }));
    if (m.rank) parts.push(t("recap_rank", { rank: m.rank, total: m.ranked }));
    if (m.weak_unit) parts.push(t("recap_weak", { unit: m.weak_unit.split("›").pop()!.trim() }));
    parts.push(t("recap_cheer"));
    return parts.join(" ");
  }
  if (role === "teacher" || role === "admin" || role === "staff") {
    if (!r.courses.length && !r.top) return "";
    parts.push(t("recap_teacherHello", { name }));
    r.courses.forEach((c) => parts.push(t("recap_course", { course: c.name, p: c.participation, rate: c.avg_rate })));
    if (r.top) parts.push(t("recap_top", { top: r.top.name, n: r.top.solved }));
    return parts.join(" ");
  }
  return "";
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
/** 책에 인쇄된 쪽 번호 (PDF 쪽 − 차이) */
export const printed = (pdfPage: number, offset: number) => pdfPage - offset;
/** 목차에서 가장 앞 쪽 (목차가 없으면 1쪽) */
const firstPage = (toc: TocPart[]) => {
  const all = toc.flatMap((p) => [p.pdf_page, ...p.chapters.map((c) => c.pdf_page)]).filter((n): n is number => !!n && n > 0);
  return all.length ? Math.min(...all) : 1;
};

const styles = StyleSheet.create({
  error: { color: colors.danger },
  card: { gap: space.md },
  headRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  cardTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  streak: { color: colors.primaryText, fontSize: font.min, fontWeight: "700" },
  askRow: { flexDirection: "row", alignItems: "center", alignSelf: "flex-end", gap: 6, marginTop: -space.xs, paddingVertical: 4 },
  askText: { color: colors.primary, fontSize: font.sub, fontWeight: "700" },
  linkRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, marginTop: -space.xs },
  link: { color: colors.muted, fontSize: font.sub, fontWeight: "600" },
  pair: { flexDirection: "row", gap: space.md },
  part: { gap: 6, paddingVertical: space.sm },
  partLine: { borderTopWidth: 1, borderTopColor: colors.border },
  partTitle: { color: colors.text, fontSize: 15, fontWeight: "700", flex: 1 },
  chTitle: { color: colors.text, fontSize: 14, flex: 1 },
  chapter: { gap: 6, paddingVertical: 6, paddingLeft: space.sm, borderLeftWidth: 2, borderLeftColor: colors.border },
  small: { color: colors.muted, fontSize: 13 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  unitRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  legend: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  swatch: { width: 14, height: 6, borderRadius: 3 },
});
