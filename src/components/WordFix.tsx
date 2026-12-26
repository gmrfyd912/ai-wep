import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance, type TextStyle } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Field } from "@/components/ui";
import { getMeetingWords, suggestMeetingWord, type LessonLine, type WordPair, type WordSuggest } from "@/lib/api";
import { colors, radius, space } from "@/theme";

/**
 * 회의·수업 받아쓰기 틀린 말 고치기 (회의 박사 승인 2026-12-11, 수업 2026-12-22. 듣는 중에도 된다).
 * - 단어를 한 번 톡 = 파란 음영으로 고르기, 두 번 톡·꾹 누르면 고치기 창: 단어장·용어 후보(바로) + AI 후보 + 직접 쓰기, ◀ ▶ 로 옆 단어까지 넓히기.
 * - 노란 말 = 회의 단어장의 "들린 말"이 다시 나옴(마음대로 바꾸지 않고 표시만), 점선 = 받아쓰기가 자신 없던 말.
 */

const PUNCT_END = /[.,?!。？！…~]+$/;
type Mark = { kind: "book" | "unsure"; from: number; to: number; fixed?: string };

/** 회의 단어장 (노란 표시용). 고치면 바로 더해서 다른 줄에도 노란 표시가 생긴다. */
export function useMeetingWords() {
  const [words, setWords] = useState<WordPair[]>([]);
  useEffect(() => {
    getMeetingWords()
      .then((r) => setWords(r.words))
      .catch(() => null);
  }, []);
  const add = (heard: string, fixed: string) => {
    if (heard.length >= 2 && fixed && heard !== fixed) setWords((w) => (w.some((x) => x.heard === heard && x.fixed === fixed) ? w : [{ heard, fixed }, ...w]));
  };
  return { words, add };
}

const splitWords = (text: string) => text.split(/\s+/).filter(Boolean);

/** 단어마다 표시: 단어장 들린 말(여러 단어도), 자신 없는 말 */
function markWords(text: string, ws: string[], book: WordPair[], unsure: string[] | undefined): (Mark | null)[] {
  const out: (Mark | null)[] = ws.map(() => null);
  // 단어의 글자 위치
  const pos: [number, number][] = [];
  let at = 0;
  for (const w of ws) {
    const a = text.indexOf(w, at);
    pos.push([a, a + w.length]);
    at = a + w.length;
  }
  for (const p of book) {
    if (p.heard.length < 2 || p.heard === p.fixed) continue;
    for (let i = text.indexOf(p.heard); i >= 0; i = text.indexOf(p.heard, i + p.heard.length)) {
      const j = i + p.heard.length;
      const idx = pos.map(([a, b], k) => (a < j && b > i ? k : -1)).filter((k) => k >= 0);
      if (!idx.length) continue;
      // 이미 고친 말이 들어 있으면(예: 들린 말 "성급"이 맞는 말 "성급하게"의 일부) 표시하지 않음
      const span = ws.slice(idx[0], idx[idx.length - 1] + 1).join(" ");
      if (p.fixed.includes(p.heard) && span.includes(p.fixed)) continue;
      for (const k of idx) out[k] = { kind: "book", from: idx[0], to: idx[idx.length - 1], fixed: p.fixed };
    }
  }
  if (unsure?.length) {
    ws.forEach((w, k) => {
      if (!out[k] && unsure.includes(w.replace(PUNCT_END, ""))) out[k] = { kind: "unsure", from: k, to: k };
    });
  }
  return out;
}

/** 두 번 톡: 같은 단어를 이 시간 안에 다시 누르면 바로 고치기 창 (예시 0.4초) */
const DOUBLE_MS = 400;
let lastTap = { key: "", at: 0 };

/**
 * 고칠 수 있는 한 줄 (박사 2026-12-22: 누르면 음영으로 골라진 게 보이고, 두 번 톡으로도 고르게).
 * - 한 번 톡 = 그 단어에 파란 음영(onPick), 두 번 톡·꾹 누르기 = 바로 고치기 창(onFix).
 * - pick = 이 줄에서 골라진 단어 범위 (없으면 null). 다른 줄은 다시 그리지 않게 줄마다 따로 받는다.
 */
export function FixableLine({
  line,
  book,
  style,
  onFix,
  onPick,
  pickFrom = -1,
  pickTo = -1,
}: {
  line: LessonLine;
  book: WordPair[];
  style: TextStyle;
  onFix: (from: number, to: number) => void;
  onPick?: (from: number, to: number) => void;
  pickFrom?: number;
  pickTo?: number;
}) {
  const ws = useMemo(() => splitWords(line.text), [line.text]);
  const marks = useMemo(() => markWords(line.text, ws, book, line.unsure), [line.text, ws, book, line.unsure]);
  const span = (i: number): [number, number] => {
    const m = marks[i];
    return m?.kind === "book" ? [m.from, m.to] : [i, i];
  };
  const tap = (i: number) => {
    const [a, b] = span(i);
    const key = `${line.seq}:${a}`;
    const now = Date.now();
    if (lastTap.key === key && now - lastTap.at < DOUBLE_MS) {
      lastTap = { key: "", at: 0 };
      onFix(a, b);
      return;
    }
    lastTap = { key, at: now };
    if (onPick) onPick(a, b);
  };
  return (
    <Text style={style}>
      {ws.map((w, i) => {
        const m = marks[i];
        const picked = i >= pickFrom && i <= pickTo;
        return (
          <Text key={i}>
            <Text
              onPress={() => tap(i)}
              onLongPress={() => {
                lastTap = { key: "", at: 0 };
                const [a, b] = span(i);
                onFix(a, b);
              }}
              suppressHighlighting={false}
              style={picked ? styles.pickedLine : m?.kind === "book" ? styles.book : m?.kind === "unsure" ? styles.unsure : undefined}
            >
              {w}
            </Text>
            {i < ws.length - 1 ? (picked && i < pickTo ? <Text style={styles.pickedLine}> </Text> : " ") : ""}
          </Text>
        );
      })}
    </Text>
  );
}

/** 단어를 한 번 톡 눌러 골랐을 때 아래에 뜨는 줄: 「‘○○’ 고치기」 단추 + 고르기 그만 */
export function PickBar({ word, onFix, onCancel }: { word: string; onFix: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.pickBar}>
      <View style={{ flex: 1 }}>
        <AppButton label={t("wf_fixPick", { w: word.length > 14 ? `${word.slice(0, 14)}…` : word })} icon="create-outline" onPress={onFix} />
      </View>
      <Pressable onPress={onCancel} style={styles.pickX} accessibilityRole="button" accessibilityLabel={t("common_cancel")} hitSlop={8}>
        <Text style={styles.smallText}>✕</Text>
      </Pressable>
    </View>
  );
}

/** 골라진 부분의 글 (단추에 보여 줄 말) */
export function pickedText(line: LessonLine, from: number, to: number) {
  return splitWords(line.text).slice(from, to + 1).join(" ").replace(PUNCT_END, "");
}

export type FixTarget = { line: LessonLine; from: number; to: number };

export const LIVE_SHOW = 60; // 듣는 중 화면에 보여 주는 최근 문장 수 (예시)
export const LIVE_MORE = 100; // '앞 내용 보기' 한 번에 더 보여 주는 수

/** 듣는 중 받아쓴 한 줄. 이미 그린 줄은 다시 그리지 않는다 (줄이 많아지면 다시 그리기가 쌓여 앱이 막혔다, 2026-12-21) */
export const LiveLine = memo(function LiveLine({
  line,
  book,
  onFix,
  onPick,
  pickFrom = -1,
  pickTo = -1,
  style,
}: {
  line: LessonLine;
  book: WordPair[];
  onFix: (line: LessonLine, from: number, to: number) => void;
  onPick: (line: LessonLine, from: number, to: number) => void;
  pickFrom?: number;
  pickTo?: number;
  style: TextStyle;
}) {
  return (
    <FixableLine
      line={line}
      book={book}
      style={style}
      onFix={(from, to) => onFix(line, from, to)}
      onPick={(from, to) => onPick(line, from, to)}
      pickFrom={pickFrom}
      pickTo={pickTo}
    />
  );
});

/** 한 번 톡으로 고른 단어·고치기 창을 연 단어 (화면이 맨 아래로 내려가지 않게 하는 데도 쓴다) */
export function useWordPick() {
  const [fixing, setFixing] = useState<FixTarget | null>(null);
  const [pick, setPick] = useState<FixTarget | null>(null);
  const busy = useRef(false);
  busy.current = !!(fixing || pick);
  const onFix = useCallback((line: LessonLine, from: number, to: number) => {
    setPick({ line, from, to });
    setFixing({ line, from, to });
  }, []);
  const onPick = useCallback((line: LessonLine, from: number, to: number) => {
    // 고른 단어를 다시 한 번 톡 = 고르기 그만 (두 번 톡은 줄에서 먼저 고치기 창으로 간다)
    setPick((p) => (p && p.line.seq === line.seq && p.from === from && p.to === to ? null : { line, from, to }));
  }, []);
  const close = useCallback(() => {
    setFixing(null);
    setPick(null);
  }, []);
  const shade = fixing ?? pick;
  return { fixing, pick, shade, busy, onFix, onPick, close, open: () => pick && setFixing(pick), clear: () => setPick(null) };
}



/** 고치기 창. onApply 는 고친 줄 글을 받아 저장하고 성공 여부를 돌려준다. */
export function WordFixSheet({
  meetingId,
  target,
  context,
  onApply,
  onRestore,
  countOthers,
  onReplaceAll,
  onClose,
  kind = "meeting",
}: {
  kind?: "meeting" | "lesson";
  meetingId: string;
  target: FixTarget | null;
  context: (seq: number) => { before: string[]; after: string[] };
  onApply: (line: LessonLine, text: string, heard: string, fixed: string) => Promise<boolean>;
  onRestore: (line: LessonLine) => Promise<boolean>;
  countOthers: (heard: string, seq: number) => number;
  onReplaceAll: (heard: string, fixed: string) => Promise<number | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [sug, setSug] = useState<WordSuggest | null>(null);
  const [loading, setLoading] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [after, setAfter] = useState<{ heard: string; fixed: string; n: number; msg: string } | null>(null);
  const [msg, setMsg] = useState("");
  const ask = useRef(0);
  // 자판이 올라오면 고치기 창을 자판 높이만큼 위로 올리고, 직접 쓰기 칸이 보이게 굴린다 (박사 2026-12-12: 자판이 칸을 가림)
  const [kb, setKb] = useState(0);
  const win = useWindowDimensions();
  const scroll = useRef<ScrollViewInstance | null>(null);
  const typeY = useRef(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      setKb(e.endCoordinates.height);
      setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, typeY.current - 8), animated: true }), 50);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const ws = useMemo(() => (target ? splitWords(target.line.text) : []), [target]);
  useEffect(() => {
    if (!target) return;
    setRange([target.from, target.to]);
    setAfter(null);
    setMsg("");
  }, [target]);

  const raw = ws.slice(range[0], range[1] + 1).join(" ");
  const tail = raw.match(PUNCT_END)?.[0] ?? "";
  const pick = raw.replace(PUNCT_END, "");

  // 고를 부분이 바뀌면 (잠깐 기다렸다가) 후보를 다시 묻는다
  useEffect(() => {
    if (!target || !pick) return;
    setTyped(pick);
    setSug(null);
    setLoading(true);
    const my = ++ask.current;
    const tm = setTimeout(() => {
      const c = context(target.line.seq);
      suggestMeetingWord(meetingId, { pick, line: target.line.text, before: c.before, after: c.after })
        .then((r) => my === ask.current && setSug(r))
        .catch(() => my === ask.current && setSug({ book: [], ai: [], ai_failed: true }))
        .finally(() => my === ask.current && setLoading(false));
    }, 350);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, pick, meetingId]);

  if (!target) return null;
  const line = target.line;

  const apply = async (fixed: string) => {
    const f = fixed.trim();
    if (!f || f === pick || busy) return;
    setBusy(true);
    setMsg("");
    const text = [...ws.slice(0, range[0]), f + (PUNCT_END.test(f) ? "" : tail), ...ws.slice(range[1] + 1)].join(" ");
    const ok = await onApply(line, text, pick, f);
    setBusy(false);
    const n = countOthers(pick, line.seq);
    if (n > 0) return setAfter({ heard: pick, fixed: f, n, msg: ok ? "" : t("wf_failed") });
    if (!ok) return setMsg(t("wf_failed"));
    onClose();
  };
  const all = async () => {
    if (!after || busy) return;
    setBusy(true);
    const n = await onReplaceAll(after.heard, after.fixed);
    setBusy(false);
    if (n == null) return setAfter({ ...after, msg: t("wf_failed") });
    onClose();
  };
  const restore = async () => {
    setBusy(true);
    const ok = await onRestore(line);
    setBusy(false);
    if (ok) onClose();
    else setMsg(t("error_network"));
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t("common_close")} />
      <View style={[styles.sheet, kb ? { marginBottom: kb, maxHeight: Math.max(220, win.height - kb - 48) } : null]}>
        <ScrollView ref={scroll} contentContainerStyle={{ gap: space.sm }} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>{after ? t("wf_done") : t("wf_title")}</Text>
          {after ? (
            <>
              <Text style={styles.body}>{t(kind === "lesson" ? "wf_moreLesson" : "wf_more", { w: after.heard, n: after.n })}</Text>
              <AppButton label={t("wf_replaceAll", { w: after.fixed })} icon="swap-horizontal-outline" onPress={all} loading={busy} />
              <AppButton label={t("common_close")} variant="secondary" onPress={onClose} />
              {after.msg ? <Text style={styles.warn}>{after.msg}</Text> : null}
            </>
          ) : (
            <>
              {/* 문장에서 고를 부분 */}
              <Text style={styles.sentence}>
                {ws.map((w, i) => (
                  <Text key={i} style={i >= range[0] && i <= range[1] ? styles.picked : undefined}>
                    {w}
                    {i < ws.length - 1 ? " " : ""}
                  </Text>
                ))}
              </Text>
              <View style={styles.row}>
                <SmallBtn label={t("wf_widerL")} disabled={range[0] === 0} onPress={() => setRange([range[0] - 1, range[1]])} />
                <SmallBtn label={t("wf_narrow")} disabled={range[0] === range[1]} onPress={() => setRange([range[0], range[1] - 1])} />
                <SmallBtn label={t("wf_widerR")} disabled={range[1] >= ws.length - 1} onPress={() => setRange([range[0], range[1] + 1])} />
              </View>
              <Text style={styles.meta}>{t("wf_pick", { w: pick })}</Text>

              {/* 후보 */}
              <View style={styles.wrap}>
                {(sug?.book ?? []).map((c) => (
                  <Cand key={`b${c.text}`} text={c.text} note={c.before ? t("wf_before", { n: c.times }) : t("wf_term")} strong={c.before} onPress={() => apply(c.text)} disabled={busy} />
                ))}
                {(sug?.ai ?? []).map((c) => (
                  <Cand key={`a${c.text}`} text={c.text} note={c.why} onPress={() => apply(c.text)} disabled={busy} />
                ))}
              </View>
              {loading ? (
                <View style={styles.row}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.meta}>{t("wf_finding")}</Text>
                </View>
              ) : sug && !sug.book.length && !sug.ai.length ? (
                <Text style={styles.meta}>{sug.ai_failed ? t("wf_aiFail") : t("wf_none")}</Text>
              ) : sug?.ai_failed ? (
                <Text style={styles.meta}>{t("wf_aiFail")}</Text>
              ) : null}

              {/* 직접 쓰기 */}
              <View style={{ gap: space.sm }} onLayout={(e) => (typeY.current = e.nativeEvent.layout.y)}>
                <Field label={t("wf_type")} value={typed} onChangeText={setTyped} maxLength={40} autoCorrect={false} />
                <AppButton label={t("wf_apply")} icon="checkmark-outline" onPress={() => apply(typed)} disabled={!typed.trim() || typed.trim() === pick} loading={busy} />
              </View>

              {line.orig_text ? (
                <View style={styles.origBox}>
                  <Text style={styles.meta}>{t("wf_orig", { t: line.orig_text })}</Text>
                  <AppButton label={t("wf_restore")} icon="arrow-undo-outline" variant="secondary" onPress={restore} disabled={busy} />
                </View>
              ) : null}
              {msg ? <Text style={styles.warn}>{msg}</Text> : null}
              <AppButton label={t("common_cancel")} variant="secondary" onPress={onClose} />
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function SmallBtn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.small, disabled && { opacity: 0.4 }]} accessibilityRole="button" hitSlop={4}>
      <Text style={styles.smallText}>{label}</Text>
    </Pressable>
  );
}

function Cand({ text, note, onPress, disabled, strong }: { text: string; note: string; onPress: () => void; disabled?: boolean; strong?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.cand, strong && styles.candStrong]} accessibilityRole="button" accessibilityLabel={`${text}, ${note}`}>
      <Text style={styles.candText}>{text}</Text>
      {note ? <Text style={styles.candNote}>{note}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  book: { backgroundColor: colors.warningDim, color: colors.text },
  unsure: { textDecorationLine: "underline", textDecorationStyle: "dotted", textDecorationColor: colors.faint },
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: { maxHeight: "85%", backgroundColor: colors.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.lg },
  title: { color: colors.text, fontSize: 18, fontWeight: "800" },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  sentence: { color: colors.text, fontSize: 17, lineHeight: 28 },
  // 고른 단어: 휴대폰 글자 고르기처럼 파란 음영 (노란 단어장 표시와 헷갈리지 않게, 밝은·어두운 화면 모두 잘 보이는 색)
  pickedLine: { backgroundColor: "#2F6FED", color: "#FFFFFF" },
  picked: { backgroundColor: colors.primaryDim, color: colors.primaryText, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  small: { paddingHorizontal: space.md, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.secondaryBorder, backgroundColor: colors.secondaryBg },
  smallText: { color: colors.text, fontSize: 14, fontWeight: "700" },
  cand: { minWidth: 72, paddingHorizontal: space.md, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.cardAlt },
  candStrong: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  candText: { color: colors.text, fontSize: 17, fontWeight: "800" },
  candNote: { color: colors.muted, fontSize: 12, marginTop: 2 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: 13 },
  pickBar: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pickX: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.secondaryBorder, backgroundColor: colors.secondaryBg },
  origBox: { gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
});
