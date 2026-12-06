import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { AppButton, Card, DangerZone, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  deletePracticeEval,
  getEvalDetail,
  gradeEvalSub,
  NetworkError,
  patchPracticeEval,
  type EvalDetail,
  type EvalSub,
} from "@/lib/api";
import { assessErrorKey, evalCondition, shortTime } from "@/lib/assess";
import { colors, font, radius, scoreColor, space } from "@/theme";

/** 실습 평가 한 회차: 반 교육생 모두의 평가 사진 → AI 예비점수 확인 → 교사가 점수 확정 */
export default function EvalScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<EvalDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    getEvalDetail(id)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id]);
  useFocusEffect(load);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const e = d.eval;
  const up = d.students.filter((s) => s.subs.some((x) => x.eval_status !== "excluded")).length;
  const done = d.students.filter((s) => s.best != null).length;
  const hasPhotos = d.students.some((s) => s.subs.length);

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
      after ? after() : load();
    } catch (x) {
      setErr(t(assessErrorKey(x instanceof NetworkError ? x.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };
  const extend = () => {
    const base = Math.max(new Date(e.ends_at).getTime(), Date.now());
    act(() => patchPracticeEval(e.id, { ends_at: new Date(base + 3600_000).toISOString() }));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: e.item_name ?? t("as_eval_title") }} />
      <Card style={{ gap: space.xs }}>
        <Text style={styles.title}>{e.item_name}</Text>
        <Text style={styles.cond}>{evalCondition(t, e)}</Text>
        <Text style={styles.small}>
          {t(`as_state_${e.state}`)} · {shortTime(e.starts_at)} ~ {shortTime(e.closed_at ?? e.ends_at)}
        </Text>
        <Text style={styles.small}>
          {t("as_open_triesN", { n: e.max_tries })}
          {e.back_required ? ` · ${t("as_open_back")}` : ""}
        </Text>
        {e.note ? <Text style={styles.small}>{t("as_up_teacherNote", { note: e.note })}</Text> : null}
        <Text style={styles.count}>{t("as_eval_counts", { up, all: d.students.length, done })}</Text>
        {d.can_grade && e.state !== "ended" ? (
          <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.xs }}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("as_eval_extend")} icon="time-outline" variant="secondary" disabled={busy} onPress={extend} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton label={t("as_eval_close")} icon="stop-circle-outline" variant="secondary" disabled={busy} onPress={() => act(() => patchPracticeEval(e.id, { close: true }))} />
            </View>
          </View>
        ) : null}
        {d.can_grade && e.state === "ended" ? (
          <AppButton label={t("as_eval_reopen")} icon="refresh-outline" variant="secondary" disabled={busy} onPress={extend} />
        ) : null}
      </Card>
      {err ? <Text style={styles.err}>{err}</Text> : null}

      <SectionTitle>{t("as_eval_students")}</SectionTitle>
      <Card style={{ gap: 0, paddingVertical: space.xs }}>
        {d.students.map((s, n) => (
          <View key={s.id} style={[styles.student, n > 0 && styles.lineTop]}>
            <View style={styles.studentHead}>
              <Avatar url={s.avatar_url} cacheKey={s.avatar_key} name={s.name} size={32} />
              <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{s.name}</Text>
              {s.best != null ? (
                <Text style={[styles.best, { color: scoreColor(s.best) }]}>{t("as_points", { n: s.best })}</Text>
              ) : s.subs.length === 0 ? (
                <Text style={styles.small}>{t("as_eval_notYet")}</Text>
              ) : null}
            </View>
            {s.subs.map((x) => (
              <SubLine
                key={x.id}
                x={x}
                open={openSub === x.id}
                canGrade={d.can_grade}
                reasons={d.reasons}
                onToggle={() => setOpenSub(openSub === x.id ? null : x.id)}
                onDone={() => (setOpenSub(null), load())}
              />
            ))}
          </View>
        ))}
      </Card>
      <Text style={styles.small}>{t("as_eval_legend")}</Text>

      {d.can_grade && !hasPhotos ? (
        <DangerZone>
          <AppButton label={t("as_eval_delete")} icon="trash-outline" variant="danger" disabled={busy} onPress={() => act(() => deletePracticeEval(e.id), () => router.back())} />
        </DangerZone>
      ) : null}
    </Screen>
  );
}

function statusColors(s: EvalSub["eval_status"]) {
  return s === "confirmed" ? [colors.successDim, colors.success] : s === "excluded" ? [colors.cardAlt, colors.muted] : [colors.warningDim, colors.warning];
}

function SubLine({
  x,
  open,
  canGrade,
  reasons,
  onToggle,
  onDone,
}: {
  x: EvalSub;
  open: boolean;
  canGrade: boolean;
  reasons: string[];
  onToggle: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [score, setScore] = useState(String(x.score ?? x.ai_score ?? ""));
  const [picked, setPicked] = useState<string[]>(x.reasons);
  const [note, setNote] = useState(x.note);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [bg, fg] = statusColors(x.eval_status);
  const send = async (action: "confirm" | "exclude" | "reopen") => {
    setErr("");
    const n = Number(score.replace(",", "."));
    if (action === "confirm" && (!score.trim() || !Number.isFinite(n) || n < 0 || n > 100)) return setErr(t("as_err_score"));
    setBusy(true);
    try {
      await gradeEvalSub(x.id, { action, score: action === "confirm" ? n : undefined, reasons: picked, note: note.trim() });
      onDone();
    } catch (e) {
      setErr(t(assessErrorKey(e instanceof NetworkError ? e.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.sub}>
      <Pressable onPress={onToggle} style={styles.subHead} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        {x.photo_url ? (
          <Image source={{ uri: x.photo_url, cacheKey: x.photo_key ?? undefined }} style={styles.thumb} contentFit="cover" />
        ) : (
          <View style={[styles.thumb, { backgroundColor: colors.cardAlt }]} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <View style={[styles.pill, { backgroundColor: bg }]}>
              <Text style={[styles.pillText, { color: fg }]}>{t(`as_status_${x.eval_status}`)}</Text>
            </View>
            {x.specimen_no ? <Text style={styles.small}>{t("as_specimenN", { n: x.specimen_no })}</Text> : null}
            {x.late ? <Text style={[styles.small, { color: colors.warning, fontWeight: "700" }]}>{t("ob_lateArrived")}</Text> : null}
          </View>
          <Text style={styles.small}>
            {t("as_ai")} {x.ai_score ?? t("as_ai_none")}
            {x.score != null ? ` · ${t("as_final")} ${x.score}` : ""} · {shortTime(x.created_at)}
          </Text>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} />
      </Pressable>
      {open ? (
        <View style={styles.grade}>
          <AppButton label={t("as_eval_viewResult")} icon="open-outline" variant="secondary" onPress={() => router.push(`/result/${x.id}`)} />
          {canGrade ? (
            <>
              <View style={styles.scoreRow}>
                <Text style={[styles.name, { flex: 1 }]}>{t("as_grade_score")}</Text>
                <TextInput
                  style={styles.scoreInput}
                  value={score}
                  onChangeText={setScore}
                  keyboardType="decimal-pad"
                  maxLength={5}
                  accessibilityLabel={t("as_grade_score")}
                />
                <Text style={styles.small}>/ 100</Text>
              </View>
              <Text style={styles.small}>{t("as_grade_reasons")}</Text>
              <View style={styles.reasons}>
                {reasons.map((r) => {
                  const on = picked.includes(r);
                  return (
                    <Pressable
                      key={r}
                      onPress={() => setPicked(on ? picked.filter((p) => p !== r) : [...picked, r])}
                      style={[styles.reason, on && styles.reasonOn]}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                    >
                      <Text style={[styles.reasonText, on && { color: colors.primaryText }]}>{t(`as_reason_${r}`)}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                style={[styles.scoreInput, { width: "100%", textAlign: "left" }]}
                value={note}
                onChangeText={setNote}
                placeholder={t("as_grade_notePh")}
                placeholderTextColor={colors.faint}
                maxLength={300}
                accessibilityLabel={t("as_grade_notePh")}
              />
              {err ? <Text style={styles.err}>{err}</Text> : null}
              <AppButton label={t("as_grade_confirm")} icon="checkmark-circle-outline" disabled={busy} onPress={() => send("confirm")} />
              <View style={{ flexDirection: "row", gap: space.sm }}>
                {x.eval_status !== "excluded" ? (
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("as_grade_exclude")} variant="secondary" disabled={busy} onPress={() => send("exclude")} />
                  </View>
                ) : null}
                {x.eval_status !== "pending" ? (
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("as_grade_reopen")} variant="secondary" disabled={busy} onPress={() => send("reopen")} />
                  </View>
                ) : null}
              </View>
              <Text style={styles.small}>{t("as_grade_hint")}</Text>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  cond: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  count: { color: colors.text, fontSize: font.sub, fontWeight: "800", marginTop: 4 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  err: { color: colors.danger, fontSize: 14 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  best: { fontSize: font.body, fontWeight: "800" },
  student: { paddingVertical: space.sm, gap: space.xs },
  lineTop: { borderTopWidth: 1, borderTopColor: colors.border },
  studentHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  sub: { marginLeft: 40, gap: space.xs },
  subHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  thumb: { width: 56, height: 42, borderRadius: 6 },
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "800" },
  grade: { gap: space.sm, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm },
  scoreRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  scoreInput: {
    width: 80,
    color: colors.text,
    fontSize: 18,
    textAlign: "right",
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  reasons: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  reason: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  reasonOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  reasonText: { color: colors.muted, fontSize: 13, fontWeight: "700" },
});
