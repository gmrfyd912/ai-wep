import Ionicons from "@expo/vector-icons/Ionicons";
import { router, usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Image, Modal, Pressable, ScrollView, StyleSheet, Text, Vibration, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { setClassCaption } from "@/lib/classCaption";
import { answerLive, getLiveNow, NetworkError, type GameGift, type LaunchNews, type LiveNow } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, radius, space } from "@/theme";

/** 수업 시간(평일 8시~18시 반, 한국)이거나 돌발 OX·수업 자막이 있을 때는 3초, 아니면 30초마다 (점검 방3: 무료 서버·휴대폰 데이터 아끼기) */
const POLL_MS = 3000;
const IDLE_MS = 30000;
function classHours(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600 * 1000); // 한국 시각
  const day = k.getUTCDay();
  const m = k.getUTCHours() * 60 + k.getUTCMinutes();
  return day >= 1 && day <= 5 && m >= 8 * 60 && m <= 18 * 60 + 30;
}
const GIFT_RES = ["steel", "rods", "tech", "passes", "fame"] as const;

/** 선생님이 보낸 자원 한 줄: "강판 +5000 · 용접봉 +300" */
export function giftLine(t: (k: string) => string, g: GameGift) {
  return GIFT_RES.filter((k) => (g[k] ?? 0) > 0).map((k) => `${t(`gm_${k}`)} +${g[k]}`).join(" · ");
}
const BUDDY = require("../../assets/buddy/m0.png");

/**
 * T5 수업 중 돌발 OX (교육생): 앱이 켜져 있으면 어느 화면에서든 3초마다 서버에 묻고,
 * 교사가 보낸 OX 문제가 있으면 화면 가득 띄운다. (Expo Go 는 푸시 알림이 안 돼서 앱이 열려 있을 때만)
 * 끝나면 정답·해설·반 정답률, 교사가 "웰디가 설명하기"를 누르면 웰디 설명이 다시 뜬다.
 */
export function LiveOxPopup() {
  const { user } = useSession();
  if (user?.role !== "student") return null;
  return <LiveOxPoller />;
}

/** 같은 문제 묶음에서 a 가 b 보다 예전 상태인가 */
function behind(a: LiveNow, b: LiveNow) {
  if (b.set_results && !a.set_results) return true;
  if (b.result && !a.result) return true;
  const ai = a.set_index ?? 0;
  const bi = b.set_index ?? 0;
  return ai < bi || (ai === bi && b.my_answer != null && a.my_answer == null && a.phase === "open");
}

function LiveOxPoller() {
  const { t, i18n } = useTranslation();
  const [quiz, setQuiz] = useState<LiveNow | null>(null);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [sending, setSending] = useState(false);
  const [lateMsg, setLateMsg] = useState(false);
  const seen = useRef<string>("");
  const [news, setNews] = useState<LaunchNews | null>(null);
  const newsQueue = useRef<LaunchNews[]>([]);
  const newsSeen = useRef<Set<string>>(new Set());
  const newsFirst = useRef(true);
  const [gift, setGift] = useState<GameGift | null>(null);
  const giftQueue = useRef<GameGift[]>([]);
  const giftSeen = useRef<Set<string>>(new Set());
  // 조선소 화면에서는 그 화면이 직접 '선물' 창을 띄우므로 위 알림은 안 보임
  const inGame = usePathname() === "/game";
  const active = useRef(AppState.currentState === "active");

  const busy = useRef(false); // 돌발 OX 나 수업 자막이 있으면 빨리 묻는다
  const poll = useCallback(async () => {
    if (!active.current) return;
    try {
      const { quiz: q, launches, gifts, caption } = await getLiveNow(i18n.language);
      busy.current = !!q || !!caption;
      setClassCaption(caption); // 지금 내 반 수업 자막 (홈 화면 카드와 자막 화면이 쓴다)
      // 선생님이 보낸 자원: 앱 어디서든 한 번씩 (게임 화면에서 '받았어요'를 누르면 서버가 더 안 보냄)
      for (const g of gifts ?? []) {
        if (giftSeen.current.has(g.id)) continue;
        giftSeen.current.add(g.id);
        giftQueue.current.push(g);
      }
      setGift((cur) => cur ?? giftQueue.current.shift() ?? null);
      // 답을 누르는 사이에 출발한 예전 응답이 늦게 와서 화면을 앞 문제로 되돌리지 않게 한다
      setQuiz((cur) => (cur && q && cur.id === q.id && behind(q, cur) ? cur : q));
      // 같은 반 친구 진수식: 처음 켤 때 이미 지난 것은 건너뛰고, 새로 생긴 것만 하나씩
      for (const l of launches ?? []) {
        if (newsSeen.current.has(l.id)) continue;
        newsSeen.current.add(l.id);
        if (!newsFirst.current) newsQueue.current.push(l);
      }
      newsFirst.current = false;
      setNews((cur) => cur ?? newsQueue.current.shift() ?? null);
      if (q?.phase === "open" && q.left != null) setDeadline(Date.now() + q.left * 1000);
      if (q && q.phase === "open" && seen.current !== q.id) {
        seen.current = q.id;
        setLateMsg(false);
        Vibration.vibrate([0, 300, 150, 300]);
      }
    } catch {
      // 연결이 잠깐 끊겨도 다음 차례에 다시 묻는다
    }
  }, [i18n.language]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    let alive = true;
    // 3초마다 깨어나서, 바쁠 때는 바로 묻고 한가할 때는 30초가 지났을 때만 묻는다
    const tick = async () => {
      if (Date.now() - last >= (busy.current || classHours() ? POLL_MS : IDLE_MS) - 200) {
        last = Date.now();
        await poll();
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    const sub = AppState.addEventListener("change", (s) => {
      active.current = s === "active";
      if (active.current) {
        last = Date.now();
        poll();
      }
    });
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [poll]);

  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(newsQueue.current.shift() ?? null), 6000);
    return () => clearTimeout(timer);
  }, [news]);

  useEffect(() => {
    if (!gift) return;
    const timer = setTimeout(() => setGift(giftQueue.current.shift() ?? null), 9000);
    return () => clearTimeout(timer);
  }, [gift]);

  const giftBanner = gift && !inGame ? (
    <Pressable
      style={[styles.news, styles.gift, news ? { top: 112 } : null]}
      onPress={() => {
        setGift(giftQueue.current.shift() ?? null);
        router.push("/game");
      }}
    >
      <Ionicons name="gift" size={30} color="#FFD166" />
      <View style={{ flex: 1 }}>
        <Text style={styles.newsTitle}>{t("gm_giftTitle")}</Text>
        <Text style={styles.newsText}>{giftLine(t, gift)}</Text>
        {gift.memo ? <Text style={styles.newsText}>{t("gm_giftMemo", { memo: gift.memo })}</Text> : null}
        <Text style={styles.giftTap}>{t("gm_giftTap")}</Text>
      </View>
    </Pressable>
  ) : null;

  const newsBanner = news ? (
    <Pressable
      style={styles.news}
      onPress={() => {
        setNews(newsQueue.current.shift() ?? null);
        router.push("/game");
      }}
    >
      <Image source={BUDDY} style={styles.newsBuddy} resizeMode="contain" />
      <View style={{ flex: 1 }}>
        <Text style={styles.newsTitle}>{t("gm_newsTitle")}</Text>
        <Text style={styles.newsText}>{t("gm_newsText", { name: news.name, ship: t(`gm_ship_${news.kind}`) })}</Text>
      </View>
    </Pressable>
  ) : null;
  const banner =
    newsBanner || giftBanner ? (
      <>
        {newsBanner}
        {giftBanner}
      </>
    ) : null;

  const open = quiz?.phase === "open";
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [open]);

  if (!quiz) return banner;
  const res = quiz.result;
  const rows = quiz.set_results ?? null;
  const total = quiz.set_total ?? 1;
  // 결과가 보이는가: 한 문제는 답을 고르면 바로, 여러 문제는 다 끝난 뒤
  const shown = !!res || !!rows;
  // 닫은 뒤에도 웰디 설명이 새로 오면 한 번 더 띄운다
  const key = `${quiz.id}:${shown ? (res?.explain ? "explain" : "end") : "open"}`;
  if (closed.has(key) || (shown && !res?.explain && closed.has(`${quiz.id}:explain`))) return banner;
  const close = () => setClosed((s) => new Set(s).add(key));

  const left = open ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
  const ratio = open && quiz.seconds ? Math.max(0, Math.min(1, (deadline - now) / 1000 / quiz.seconds)) : 0;
  const choose = async (a: number) => {
    // 한 번 고르면 바로 제출되고 바꿀 수 없다
    if (sending || !open || quiz.my_answer != null) return;
    setSending(true);
    setQuiz({ ...quiz, my_answer: a });
    try {
      const r = await answerLive(quiz.id, a, i18n.language, quiz.set_index ?? 0);
      if (r.quiz) setQuiz(r.quiz);
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      if (code === "live_answered") return; // 이미 제출됨 (다음 확인 때 화면이 맞춰진다)
      if (e instanceof NetworkError && e.status === 409) setLateMsg(true);
      setQuiz({ ...quiz, my_answer: quiz.my_answer });
    } finally {
      setSending(false);
    }
  };

  const question = quiz.tr || quiz.question;
  return (
    <Modal visible animationType="slide" onRequestClose={shown ? close : () => null}>
      <SafeAreaView style={styles.wrap}>
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={styles.head}>{t("lo_title")}</Text>
          {total > 1 && !rows ? <Text style={styles.small}>{`${(quiz.set_index ?? 0) + 1} / ${total}`}</Text> : null}
          {quiz.phase === "wait" || (quiz.phase === "ended" && !shown) ? <Text style={styles.left}>{t("lo_waitNext")}</Text> : null}
          {rows || quiz.phase === "wait" ? null : (
            <>
              {quiz.tr ? <Text style={styles.small}>{quiz.question}</Text> : null}
              <Text style={styles.question}>{question}</Text>
            </>
          )}

          {rows ? (
            <>
              <Text style={styles.verdictText}>
                {t("lo_setScore", { n: rows.filter((r) => r.correct).length, total: rows.length })}
              </Text>
              {rows.map((r, i) => (
                <View key={i} style={[styles.box, { borderWidth: 2, borderColor: r.correct ? colors.success : r.correct === false ? colors.danger : colors.border }]}>
                  <Text style={styles.boxHead}>{`${i + 1}. ${r.correct ? t("lo_right") : r.correct === false ? t("lo_wrong") : t("lo_missed")}`}</Text>
                  <Text style={styles.text}>{r.tr || r.question}</Text>
                  <Text style={styles.answer}>
                    {t("lo_answer", { mark: r.answer === 0 ? "O" : "X" })}
                    {r.my_answer != null ? ` · ${t("lo_myAnswer", { mark: r.my_answer === 0 ? "O" : "X" })}` : ""}
                  </Text>
                  {r.tr_explanation || r.explanation ? <Text style={styles.small2}>{r.tr_explanation || r.explanation}</Text> : null}
                </View>
              ))}
              <Pressable style={styles.primary} onPress={close}>
                <Text style={[styles.btnText, { color: colors.onPrimary }]}>{t("lo_close")}</Text>
              </Pressable>
            </>
          ) : null}

          {quiz.phase === "open" && !shown ? (
            <>
              <View style={styles.timer}>
                <View style={[styles.timerFill, { flex: ratio, backgroundColor: left <= 5 ? colors.danger : colors.primary }]} />
                <View style={{ flex: 1 - ratio }} />
              </View>
              <Text style={styles.left}>{t("lo_left", { n: left })}</Text>
              <View style={styles.oxRow}>
                <OxButton mark="O" picked={quiz.my_answer === 0} onPress={() => choose(0)} />
                <OxButton mark="X" picked={quiz.my_answer === 1} onPress={() => choose(1)} />
              </View>
              <Text style={styles.note}>
                {lateMsg ? t("lo_late") : quiz.my_answer != null ? t("lo_sent") : t("lo_pick")}
              </Text>
            </>
          ) : null}

          {res ? (
            <>
              <View style={[styles.verdict, { borderColor: res.correct ? colors.success : res.correct === false ? colors.danger : colors.border }]}>
                <Ionicons
                  name={res.correct ? "checkmark-circle" : res.correct === false ? "close-circle" : "remove-circle-outline"}
                  size={40}
                  color={res.correct ? colors.success : res.correct === false ? colors.danger : colors.muted}
                />
                <Text style={styles.verdictText}>
                  {res.correct ? t("lo_right") : res.correct === false ? t("lo_wrong") : t("lo_missed")}
                </Text>
                <Text style={styles.answer}>{t("lo_answer", { mark: res.answer === 0 ? "O" : "X" })}</Text>
                {res.rate != null ? <Text style={styles.small}>{t("lo_classRate", { rate: res.rate, n: res.answered ?? 0 })}</Text> : null}
              </View>
              {res.tr_explanation || res.explanation ? (
                <View style={styles.box}>
                  <Text style={styles.boxHead}>{t("lo_explanation")}</Text>
                  <Text style={styles.text}>{res.tr_explanation || res.explanation}</Text>
                </View>
              ) : null}
              {res.explain ? (
                <View style={[styles.box, styles.buddyBox]}>
                  <Image source={BUDDY} style={styles.buddy} resizeMode="contain" />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.boxHead}>{t("lo_weldyExplain")}</Text>
                    <Text style={styles.text}>{res.explain}</Text>
                  </View>
                </View>
              ) : res.explain_status === "making" ? (
                <Text style={styles.small}>{t("lo_weldyMaking")}</Text>
              ) : null}
              {res.book_id && res.page ? (
                <Pressable
                  style={styles.secondary}
                  onPress={() => {
                    close();
                    router.push(`/book?id=${res.book_id}&page=${res.page}`);
                  }}
                >
                  <Ionicons name="book-outline" size={18} color={colors.text} />
                  <Text style={styles.btnText}>{t("lo_openPage", { page: res.printed_page ?? res.page })}</Text>
                </Pressable>
              ) : null}
              <Pressable style={styles.primary} onPress={close}>
                <Text style={[styles.btnText, { color: colors.onPrimary }]}>{t("lo_close")}</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function OxButton({ mark, picked, onPress }: { mark: "O" | "X"; picked: boolean; onPress: () => void }) {
  const color = mark === "O" ? "#3B82F6" : colors.danger;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.ox,
        { borderColor: color, backgroundColor: picked ? color : colors.card, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.oxText, { color: picked ? colors.text : color }]}>{mark}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  news: {
    position: "absolute",
    top: 44,
    left: 12,
    right: 12,
    maxWidth: 520,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#0B2033F2",
    borderColor: "#FFD166",
    borderWidth: 1.5,
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    zIndex: 50,
    elevation: 8,
  },
  newsBuddy: { width: 34, height: 50 },
  gift: { borderColor: "#E05A9B" },
  giftTap: { color: "#FFD166", fontSize: 13, marginTop: 2 },
  newsTitle: { color: "#FFD166", fontSize: 13, fontWeight: "800" },
  newsText: { color: "#fff", fontSize: 13, lineHeight: 18 },
  wrap: { flex: 1, backgroundColor: colors.bg },
  body: { padding: space.lg, gap: space.md, flexGrow: 1, justifyContent: "center" },
  head: { color: colors.primaryText, fontSize: 22, fontWeight: "800", textAlign: "center" },
  question: { color: colors.text, fontSize: 22, fontWeight: "700", lineHeight: 32, textAlign: "center", marginVertical: space.md },
  small: { color: colors.muted, fontSize: 13, textAlign: "center" },
  timer: { flexDirection: "row", height: 10, borderRadius: 5, backgroundColor: colors.cardAlt, overflow: "hidden" },
  timerFill: { borderRadius: 5 },
  left: { color: colors.text, fontSize: 16, fontWeight: "700", textAlign: "center" },
  oxRow: { flexDirection: "row", gap: space.lg, justifyContent: "center", marginVertical: space.md },
  ox: { flex: 1, aspectRatio: 1, maxWidth: 160, borderRadius: 999, borderWidth: 4, alignItems: "center", justifyContent: "center" },
  oxText: { fontSize: 88, fontWeight: "900" },
  note: { color: colors.muted, fontSize: 14, textAlign: "center" },
  verdict: { alignItems: "center", gap: 6, padding: space.lg, borderRadius: radius.lg, borderWidth: 2, backgroundColor: colors.card },
  verdictText: { color: colors.text, fontSize: 22, fontWeight: "800" },
  answer: { color: colors.text, fontSize: 18, fontWeight: "700" },
  box: { backgroundColor: colors.card, borderRadius: radius.md, padding: space.md, gap: 4 },
  buddyBox: { flexDirection: "row", gap: space.md, alignItems: "flex-start", borderWidth: 1, borderColor: colors.primary },
  buddy: { width: 56, height: 85 },
  boxHead: { color: colors.primaryText, fontSize: 14, fontWeight: "700" },
  text: { color: colors.text, fontSize: 15, lineHeight: 22 },
  small2: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  primary: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
  secondary: {
    backgroundColor: colors.cardAlt,
    borderRadius: radius.md,
    paddingVertical: 14,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: { color: colors.text, fontSize: 16, fontWeight: "700" },
});
