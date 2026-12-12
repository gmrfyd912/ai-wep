import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card, type IconName } from "@/components/ui";
import { voteFeedback, type FeedbackBrief, type FeedbackInfo, type FeedbackKind, type FeedbackStatus } from "@/lib/api";
import { fbText } from "@/lib/feedback";
import { colors, font, radius, space } from "@/theme";

/** 글 종류마다 상태 순서 (진행 표시) */
export const STATUS_FLOW: Record<FeedbackKind, FeedbackStatus[]> = {
  bug: ["new", "seen", "fixed"],
  idea: ["new", "review", "planned", "done"],
  question: ["new", "answered"],
};
/** 관리하는 사람이 고를 수 있는 상태 */
export const STATUS_PICK: Record<FeedbackKind, FeedbackStatus[]> = {
  bug: ["new", "seen", "fixed", "answered"],
  idea: ["new", "review", "planned", "done", "declined"],
  question: ["new", "answered"],
};

export function statusColor(s: FeedbackStatus): string {
  if (s === "fixed" || s === "done" || s === "answered") return colors.success;
  if (s === "declined") return colors.muted;
  if (s === "new") return colors.warning;
  return colors.primary;
}

const KIND_ICON: Record<FeedbackKind, IconName> = { bug: "bug-outline", idea: "bulb-outline", question: "help-circle-outline" };
export const kindIcon = (k: FeedbackKind) => KIND_ICON[k];

/** 상태 이름: 종류마다 말이 조금 다르다 (오류의 new = 확인 전, 건의의 new = 검토 전, 질문의 new = 답 기다림) */
export function statusLabel(t: (k: string) => string, kind: FeedbackKind, s: FeedbackStatus): string {
  if (s === "new") return t(`fb_st_new_${kind}`);
  return t(`fb_st_${s}`);
}

export function StatusBadge({ kind, status }: { kind: FeedbackKind; status: FeedbackStatus }) {
  const { t } = useTranslation();
  const c = statusColor(status);
  return (
    <View style={[styles.badge, { borderColor: c }]}>
      <Text style={[styles.badgeText, { color: c }]}>{statusLabel(t as (k: string) => string, kind, status)}</Text>
    </View>
  );
}

/** 진행 표시: 확인 전 → 확인 → 수정 완료 */
export function StatusSteps({ kind, status }: { kind: FeedbackKind; status: FeedbackStatus }) {
  const { t } = useTranslation();
  const flow = STATUS_FLOW[kind];
  const off = !flow.includes(status); // 답변 완료(오류) · 안 하기로 함(건의)
  const at = off ? flow.length - 1 : flow.indexOf(status);
  return (
    <View style={styles.steps}>
      {flow.map((s, i) => {
        const shown = off && i === flow.length - 1 ? status : s;
        const done = i <= at;
        const c = done ? (off ? statusColor(status) : statusColor(s === "new" ? "seen" : s)) : colors.border;
        return (
          <View key={s} style={styles.step}>
            <View style={[styles.dot, { backgroundColor: done ? c : "transparent", borderColor: c }]}>
              {done ? <Ionicons name="checkmark" size={12} color={colors.onPrimary} /> : null}
            </View>
            <Text style={[styles.stepText, !done && { color: colors.faint }]} numberOfLines={2}>
              {statusLabel(t as (k: string) => string, kind, shown)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** [나도 같은 문제] · [나도 원해요] · [나도 궁금해요] 단추 문구 */
export const voteLabel = (kind: FeedbackKind) => (kind === "bug" ? "fb_voteBug" : kind === "idea" ? "fb_voteIdea" : "fb_voteQuestion");

/** 목록 한 줄: 같은 문제 수 · 제목 · 상태 · 부분. 오른쪽 [나도] 단추(내 글이 아니면) */
export function PostRow({ p, lang, onChanged }: { p: FeedbackBrief; lang: string; onChanged?: (p: FeedbackBrief) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ voted: p.voted, votes: p.votes });
  const [busy, setBusy] = useState(false);
  const tx = fbText(p, lang);
  const vote = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await voteFeedback(p.id);
      setV(r);
      onChanged?.({ ...p, ...r });
    } catch {
      // 목록에서는 조용히 (글을 열면 다시 시도 가능)
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card onPress={() => router.push({ pathname: "/feedback-view", params: { id: p.id } })} style={styles.row}>
      <View style={[styles.count, v.voted && { backgroundColor: colors.primaryDim, borderColor: colors.primary }]}>
        <Text style={[styles.countNum, v.voted && { color: colors.primary }]}>{v.votes}</Text>
        <Text style={styles.countUnit}>{t("fb_people")}</Text>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.title} numberOfLines={2}>
          {p.no ? `#${p.no} ` : ""}
          {tx.title}
        </Text>
        <View style={styles.meta}>
          <StatusBadge kind={p.kind} status={p.status} />
          <Text style={styles.metaText}>{t(`fb_area_${p.area}`)}</Text>
          {p.comments ? (
            <View style={styles.metaIcon}>
              <Ionicons name="chatbubble-outline" size={12} color={colors.muted} />
              <Text style={styles.metaText}>{p.comments}</Text>
            </View>
          ) : null}
          {p.mine ? <Text style={[styles.metaText, { color: colors.primary }]}>{t("fb_mine")}</Text> : null}
        </View>
      </View>
      {!p.mine && !p.closed ? (
        <Pressable
          onPress={vote}
          hitSlop={8}
          style={[styles.vote, v.voted && styles.voteOn]}
          accessibilityRole="button"
          accessibilityLabel={t(voteLabel(p.kind))}
          accessibilityState={{ selected: v.voted }}
        >
          <Ionicons name={v.voted ? "hand-left" : "hand-left-outline"} size={18} color={v.voted ? colors.onPrimary : colors.primary} />
          <Text style={[styles.voteText, v.voted && { color: colors.onPrimary }]}>{t("fb_me2")}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

/** 함께 보내는 정보 (쓴 사람·관리하는 사람만 봄) */
export function InfoLines({ info }: { info: FeedbackInfo }) {
  const { t } = useTranslation();
  const rows: [string, string | undefined][] = [
    [t("fb_infoApp"), [info.app_ver, info.build].filter(Boolean).join(" · ")],
    [t("fb_infoScreen"), info.screen],
    [t("fb_infoRecent"), (info.recent ?? []).join(" → ")],
    [t("fb_infoDevice"), [info.device, info.os].filter(Boolean).join(" · ")],
    [t("fb_infoLang"), info.lang],
    [t("fb_infoErr"), info.err],
  ];
  return (
    <Card style={{ gap: 4 }}>
      {rows
        .filter(([, v]) => !!v)
        .map(([k, v]) => (
          <Text key={k} style={styles.infoLine}>
            <Text style={{ color: colors.muted }}>{k}: </Text>
            {v}
          </Text>
        ))}
      <Text style={styles.infoNote}>{t("fb_infoNote")}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  infoLine: { color: colors.text, fontSize: font.min },
  infoNote: { color: colors.faint, fontSize: font.min, marginTop: 4 },
  badge: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 1 },
  badgeText: { fontSize: font.min, fontWeight: "700" },
  steps: { flexDirection: "row", gap: space.xs },
  step: { flex: 1, alignItems: "center", gap: 4 },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: font.min, color: colors.text, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  count: { width: 52, alignItems: "center", paddingVertical: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  countNum: { fontSize: 20, fontWeight: "800", color: colors.text },
  countUnit: { fontSize: font.min, color: colors.muted },
  title: { fontSize: font.body, fontWeight: "700", color: colors.text },
  meta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
  metaIcon: { flexDirection: "row", alignItems: "center", gap: 2 },
  metaText: { fontSize: font.min, color: colors.muted },
  vote: { alignItems: "center", paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.primary, minWidth: 48 },
  voteOn: { backgroundColor: colors.primary },
  voteText: { fontSize: font.min, color: colors.primary, fontWeight: "700" },
});
