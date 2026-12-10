import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, SectionTitle } from "@/components/ui";
import {
  QUIZ_KINDS,
  getDailySettings,
  getQuizInfo,
  saveDailySettings,
  saveQuizScope,
  startQuiz,
  undoOffTopic,
  type DailySettings,
  type KindCounts,
  type QuizInfo,
  type QuizKind,
} from "@/lib/api";
import { confirm } from "@/screens/Comments";
import { ProgressBar, textbookError } from "@/screens/TextbookParts";
import { colors, radius, space } from "@/theme";

/** 문제 종류 이름 (OX / 객관식 / 단답형 / 서술형) */
export const kindKey: Record<QuizKind, string> = { ox: "dq_ox", mc: "dq_mc", word: "dq_word", short: "dq_short" };
const DAILY_MAX: KindCounts = { ox: 5, mc: 5, word: 3, short: 2 };
const DAILY_TOTAL_MAX = 8;

type Mode = "units" | "pages";

/** 문제 은행 화면의 한 교재: 종류별 문제 수, AI 문제 만들기(범위·종류별 개수), 문제 보기·고치기 */
export function QuizBankSection({ bookId, ready }: { bookId: string; ready: boolean }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<QuizInfo | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("units");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [counts, setCounts] = useState<KindCounts | null>(null);

  const load = useCallback(() => {
    getQuizInfo(bookId)
      .then((v) => {
        setInfo(v);
        setCounts((c) => c ?? v.per_unit_default);
      })
      .catch((e) => setError(textbookError(t, e)));
  }, [bookId, t]);
  useEffect(() => {
    setInfo(null);
    setPicked(new Set());
    setFrom("");
    setTo("");
    setError("");
    load();
  }, [load]);

  // 만드는 중이면 5초마다 진행 새로 받기
  useEffect(() => {
    if (!info?.running) return;
    const h = setTimeout(load, 5000);
    return () => clearTimeout(h);
  }, [info, load]);

  if (!info || !counts) {
    return error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.primary} />;
  }

  const total = QUIZ_KINDS.reduce((s, k) => s + info[k], 0);
  const per = QUIZ_KINDS.reduce((s, k) => s + counts[k], 0);
  const pf = Number(from);
  const pt = Number(to);
  const pagesOk = mode === "pages" && from.trim() !== "" && to.trim() !== "" && pf > 0 && pt > 0;
  const bodyUnits = info.units.filter((u) => u.body && u.body_pages > 0);
  const nUnits =
    mode === "units"
      ? bodyUnits.filter((u) => picked.has(u.key)).length
      : pagesOk
        ? bodyUnits.filter((u) => u.printed_start <= Math.max(pf, pt) && u.printed_end >= Math.min(pf, pt)).length
        : 0;
  const canMake = ready && !info.running && per > 0 && nUnits > 0;

  const start = async (replace: boolean) => {
    setError("");
    try {
      const keys = new Set(bodyUnits.map((u) => u.key));
      const range = mode === "units" ? { units: [...picked].filter((k) => keys.has(k)) } : { page_from: pf, page_to: pt };
      setInfo(await startQuiz(bookId, { ...range, counts, replace }));
    } catch (e) {
      setError(textbookError(t, e));
    }
  };
  const toggle = (k: string) =>
    setPicked((old) => {
      const n = new Set(old);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const first = info.units[0];
  const last = info.units[info.units.length - 1];
  // 장을 본문으로 넣기/빼기 (자동 판별과 다르게)
  const setBody = async (key: string, body: boolean) => {
    setError("");
    try {
      const units = Object.fromEntries(info.units.map((u) => [u.key, u.key === key ? body : u.body]));
      setInfo(await saveQuizScope(bookId, { units }));
      if (!body) setPicked((old) => new Set([...old].filter((k) => k !== key)));
    } catch (e) {
      setError(textbookError(t, e));
    }
  };

  return (
    <>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.label}>{t("qb_countsAll", { ox: info.ox, mc: info.mc, word: info.word, short: info.short })}</Text>
        {info.reported ? <Text style={[styles.small, { color: colors.warning }]}>{t("qb_reportedCount", { n: info.reported })}</Text> : null}
        {info.running ? (
          <View style={{ gap: space.xs }}>
            <Text style={styles.small}>{t("qb_running", { done: info.done, total: info.total })}</Text>
            <ProgressBar ratio={info.total ? info.done / info.total : 0} />
          </View>
        ) : null}
        {!info.running && info.error ? <Text style={styles.small}>({info.error})</Text> : null}
        <AppButton
          label={t("qb_open")}
          icon="list-outline"
          variant="secondary"
          onPress={() => router.push(`/manage/questions/${bookId}`)}
          disabled={total === 0 && !info.hidden}
        />
      </Card>

      <ScopeCard bookId={bookId} info={info} onInfo={setInfo} />
      <CleanupCard bookId={bookId} info={info} onDone={load} />

      <SectionTitle>{t("qb_makeTitle")}</SectionTitle>
      <Card style={{ gap: space.md }}>
        {info.units.length === 0 ? (
          <Text style={styles.small}>{t("qb_noUnits")}</Text>
        ) : (
          <>
            {!info.running ? (
              <AppButton label={t("qb_makeBtn")} icon="sparkles-outline" onPress={() => start(false)} disabled={!canMake} />
            ) : null}
            <Text style={styles.small}>{t("qb_estimate", { units: nUnits, per, total: nUnits * per })}</Text>
            {nUnits === 0 && !info.running ? <Text style={styles.small}>{t("qb_needRange")}</Text> : null}
            {!ready ? <Text style={styles.small}>{t("tb_notReadyHint")}</Text> : null}
            <Chips<Mode>
              options={[
                { value: "units", label: t("qb_modeUnits") },
                { value: "pages", label: t("qb_modePages") },
              ]}
              value={mode}
              onChange={setMode}
            />
            {mode === "units" ? (
              <View style={{ gap: space.xs }}>
                <Text style={styles.small}>{t("qb_unitLegend")}</Text>
                <View style={styles.row}>
                  <Pressable onPress={() => setPicked(new Set(bodyUnits.map((u) => u.key)))} hitSlop={6}>
                    <Text style={styles.link}>{t("qb_selectAll")}</Text>
                  </Pressable>
                  <Pressable onPress={() => setPicked(new Set())} hitSlop={6}>
                    <Text style={styles.link}>{t("qb_selectNone")}</Text>
                  </Pressable>
                </View>
                {info.units.map((u) => {
                  const usable = u.body && u.body_pages > 0;
                  const on = usable && picked.has(u.key);
                  return (
                    <View key={u.key} style={styles.unitRow}>
                      <Pressable
                        onPress={() => usable && toggle(u.key)}
                        disabled={!usable}
                        style={({ pressed }) => [styles.unitMain, pressed && { opacity: 0.6 }, !usable && { opacity: 0.45 }]}
                      >
                        <Ionicons
                          name={!usable ? "remove-circle-outline" : on ? "checkbox" : "square-outline"}
                          size={22}
                          color={on ? colors.primary : colors.faint}
                        />
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text style={styles.unitTitle} numberOfLines={2}>
                            {u.title}
                          </Text>
                          <Text style={styles.small}>
                            {t("qb_unitPages", { from: u.printed_start, to: u.printed_end })} · {t("qb_unitCounts", u.counts)}
                          </Text>
                          <Text style={[styles.small, !u.body && { color: colors.warning }]}>
                            {u.body
                              ? t("qb_unitBody", { n: u.body_pages })
                              : u.auto_body
                                ? t("qb_unitOffManual")
                                : u.reason === "quiz"
                                  ? t("qb_unitOffQuiz")
                                  : t("qb_unitOffTitle")}
                          </Text>
                        </View>
                      </Pressable>
                      <Pressable onPress={() => setBody(u.key, !u.body)} hitSlop={6} disabled={info.running}>
                        <Text style={styles.link}>{u.body ? t("qb_unitExclude") : t("qb_unitInclude")}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={{ gap: space.sm }}>
                <View style={styles.row}>
                  <Text style={styles.small}>{t("qb_pageFrom")}</Text>
                  <TextInput value={from} onChangeText={setFrom} keyboardType="number-pad" maxLength={4} style={styles.pageInput} placeholder={String(first?.printed_start ?? "")} placeholderTextColor={colors.faint} />
                  <Text style={styles.small}>~</Text>
                  <Text style={styles.small}>{t("qb_pageTo")}</Text>
                  <TextInput value={to} onChangeText={setTo} keyboardType="number-pad" maxLength={4} style={styles.pageInput} placeholder={String(last?.printed_end ?? "")} placeholderTextColor={colors.faint} />
                </View>
                <Text style={styles.small}>{t("qb_pagesHint", { from: first?.printed_start, to: last?.printed_end })}</Text>
              </View>
            )}

            <Text style={styles.label}>{t("qb_perUnit")}</Text>
            {QUIZ_KINDS.map((k) => (
              <Stepper key={k} label={t(kindKey[k])} value={counts[k]} min={0} max={info.per_unit_max[k]} onChange={(v) => setCounts({ ...counts, [k]: v })} />
            ))}
            {!info.running && canMake ? (
              <Pressable
                onPress={() => confirm(t("qb_replaceTitle"), t("qb_replaceConfirm"), t("qb_replaceBtn"), t("common_cancel"), () => start(true))}
                hitSlop={8}
                style={{ paddingTop: space.sm }}
              >
                <Text style={styles.danger}>{t("qb_replaceBtn")}</Text>
              </Pressable>
            ) : null}
          </>
        )}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </Card>
    </>
  );
}

const SKIP_KEY = { quiz: "qb_skipQuiz", info: "qb_skipInfo", manual: "qb_skipManual" } as const;

/** 문제 만들 본문 쪽: 자동으로 뺀 쪽 보기, 더 뺄 쪽·다시 넣을 쪽 적기 (쪽은 책에 인쇄된 번호) */
function ScopeCard({ bookId, info, onInfo }: { bookId: string; info: QuizInfo; onInfo: (v: QuizInfo) => void }) {
  const { t } = useTranslation();
  const sc = info.scope;
  const [skip, setSkip] = useState(sc?.skip ?? "");
  const [keep, setKeep] = useState(sc?.keep ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setSkip(sc?.skip ?? "");
    setKeep(sc?.keep ?? "");
  }, [sc?.skip, sc?.keep]);
  if (!sc || info.units.length === 0) return null;
  const offUnits = info.units.filter((u) => !u.body);
  const shown = sc.skipped.slice(0, 40);
  const changed = skip !== sc.skip || keep !== sc.keep;
  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      onInfo(await saveQuizScope(bookId, { skip, keep }));
      setMsg(t("qb_scopeSaved"));
    } catch (e) {
      setMsg(textbookError(t, e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionTitle>{t("qb_scopeTitle")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.label}>{t("qb_scopeBody", { n: sc.body_count })}</Text>
        <Text style={styles.small}>{t("qb_scopeHow")}</Text>
        {sc.front_end ? <Text style={styles.small}>• {t("qb_scopeFront", { to: sc.front_end })}</Text> : null}
        <Text style={styles.small}>• {t("qb_scopeUnits", { n: offUnits.length, names: offUnits.map((u) => u.title).slice(0, 6).join(", ") || "-" })}</Text>
        <Text style={styles.small}>
          • {t("qb_scopeSkipped", { n: sc.skipped.length })}
          {shown.length ? " " + shown.map((x) => `p.${x.page}(${t(SKIP_KEY[x.reason])})`).join(", ") : ""}
          {sc.skipped.length > shown.length ? " " + t("qb_scopeMore", { n: sc.skipped.length - shown.length }) : ""}
        </Text>
        <Text style={styles.label}>{t("qb_scopeSkipLabel")}</Text>
        <TextInput value={skip} onChangeText={setSkip} style={styles.textInput} placeholder="45, 120-125" placeholderTextColor={colors.faint} maxLength={500} />
        <Text style={styles.label}>{t("qb_scopeKeepLabel")}</Text>
        <TextInput value={keep} onChangeText={setKeep} style={styles.textInput} placeholder="63" placeholderTextColor={colors.faint} maxLength={500} />
        <Text style={styles.small}>{t("qb_scopePagesHint")}</Text>
        <AppButton label={t("common_save")} icon="save-outline" variant="secondary" onPress={save} disabled={busy || !changed || info.running} />
        {msg ? <Text style={styles.small}>{msg}</Text> : null}
      </Card>
    </>
  );
}

/** 본문과 상관없는 기존 문제 찾기·정리 (목록 화면으로) + 방금 정리한 것 되돌리기 */
function CleanupCard({ bookId, info, onDone }: { bookId: string; info: QuizInfo; onDone: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const last = info.last_cleanup;
  const undo = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await undoOffTopic(bookId);
      setMsg(t("qb_undoDone", { n: r.restored + r.shown }));
      onDone();
    } catch (e) {
      setMsg(textbookError(t, e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionTitle>{t("qb_cleanTitle")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.small}>{t("qb_cleanIntro")}</Text>
        <AppButton label={t("qb_cleanFind")} icon="search-outline" variant="secondary" onPress={() => router.push(`/manage/off-topic/${bookId}`)} />
        {last ? (
          <>
            <Text style={styles.small}>{t("qb_cleanLast", { deleted: last.deleted, hidden: last.hidden, at: last.at ? new Date(last.at).toLocaleString() : "" })}</Text>
            <Pressable
              onPress={() => confirm(t("qb_undoTitle"), t("qb_undoConfirm"), t("qb_undoBtn"), t("common_cancel"), undo)}
              disabled={busy}
              hitSlop={8}
            >
              <Text style={styles.link}>{t("qb_undoBtn")}</Text>
            </Pressable>
          </>
        ) : null}
        {msg ? <Text style={styles.small}>{msg}</Text> : null}
      </Card>
    </>
  );
}

/** 문제 은행 화면의 '매일 문제 개수' 칸 (종류 4가지) */
export function DailySettingsCard() {
  const { t } = useTranslation();
  const [v, setV] = useState<DailySettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getDailySettings()
      .then(setV)
      .catch((e) => setError(textbookError(t, e)));
  }, [t]);

  const change = async (next: DailySettings) => {
    const before = v;
    setV(next);
    setError("");
    try {
      setV(await saveDailySettings(next));
    } catch (e) {
      setV(before);
      setError(textbookError(t, e));
    }
  };
  const sum = v ? QUIZ_KINDS.reduce((s, k) => s + v[k], 0) : 0;

  return (
    <>
      <SectionTitle>{t("qb_settings")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        {v ? (
          <>
            {QUIZ_KINDS.map((k) => (
              <Stepper
                key={k}
                label={t(kindKey[k])}
                value={v[k]}
                min={0}
                max={Math.min(DAILY_MAX[k], v[k] + DAILY_TOTAL_MAX - sum)}
                onChange={(n) => (sum - v[k] + n >= 1 ? change({ ...v, [k]: n }) : undefined)}
              />
            ))}
            <Text style={styles.small}>{t("qb_settingsHint", { n: sum })}</Text>
          </>
        ) : !error ? (
          <ActivityIndicator color={colors.primary} />
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </Card>
    </>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <View style={styles.stepRow}>
      <Text style={styles.stepLabel}>{label}</Text>
      <Pressable onPress={() => value > min && onChange(value - 1)} style={styles.stepBtn} disabled={value <= min} hitSlop={6}>
        <Text style={[styles.stepSign, value <= min && { color: colors.faint }]}>−</Text>
      </Pressable>
      <Text style={styles.stepValue}>{value}</Text>
      <Pressable onPress={() => value < max && onChange(value + 1)} style={styles.stepBtn} disabled={value >= max} hitSlop={6}>
        <Text style={[styles.stepSign, value >= max && { color: colors.faint }]}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  label: { color: colors.text, fontSize: 15, fontWeight: "600" },
  error: { color: colors.danger },
  danger: { color: colors.danger, fontSize: 13, textAlign: "center", paddingVertical: 4 },
  link: { color: colors.primaryText, fontSize: 13, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  unitRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
  unitMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
  textInput: { color: colors.text, backgroundColor: colors.cardAlt, borderRadius: radius.sm, padding: space.sm, fontSize: 15 },
  unitTitle: { color: colors.text, fontSize: 14 },
  pageInput: {
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.sm,
    width: 64,
    textAlign: "center",
    paddingVertical: 6,
    fontSize: 15,
  },
  stepRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  stepLabel: { color: colors.text, fontSize: 15, flex: 1 },
  stepBtn: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.cardAlt, alignItems: "center", justifyContent: "center" },
  stepSign: { color: colors.text, fontSize: 20, fontWeight: "700" },
  stepValue: { color: colors.text, fontSize: 17, fontWeight: "700", minWidth: 24, textAlign: "center" },
});
