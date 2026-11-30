import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Label } from "@/components/ui";
import {
  examToBank,
  getRetakeCandidates,
  makeRetake,
  NetworkError,
  setExamTranslate,
  type ExamDetail,
  type RetakeCandidate,
} from "@/lib/api";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

const errKey = (e: unknown) => examErrorKey(e instanceof NetworkError ? e.detail?.code : undefined);

/** 재시험 정보 띠 (재시험 화면 맨 위): 원래 시험·대상·점수 규칙 */
export function RetakeInfo({ d }: { d: ExamDetail }) {
  const { t } = useTranslation();
  const r = d.exam.retake;
  if (!r) return null;
  return (
    <Card style={{ gap: 6, borderColor: colors.primary, borderWidth: 1 }}>
      <View style={styles.row}>
        <Ionicons name="repeat-outline" size={18} color={colors.primaryText} />
        <Text style={[styles.name, { flex: 1, color: colors.primaryText }]}>{t("ex_rt_badge")}</Text>
        <Pressable onPress={() => router.push({ pathname: "/assess/exam/[id]", params: { id: r.id } })} accessibilityRole="link">
          <Text style={styles.link}>{t("ex_rt_orig", { title: r.title })}</Text>
        </Pressable>
      </View>
      <Text style={styles.small}>{t("ex_rt_targets", { n: d.exam.target_names?.length ?? 0, names: (d.exam.target_names ?? []).join(", ") })}</Text>
      <Text style={styles.small}>
        {r.item_name ? t("ex_rt_rule", { item: r.item_name, pass: r.pass_score }) : t("ex_rt_ruleNoItem", { pass: r.pass_score })}
      </Text>
    </Card>
  );
}

/** 시험을 치른 뒤: 재시험 만들기 · 번역 보기 허용 · 문항을 문제 은행으로 보내기 (평가 7단계) */
export function ExamAfter({ d, onChanged }: { d: ExamDetail; onChanged: () => void }) {
  const e = d.exam;
  if (e.status !== "locked") return null;
  return (
    <>
      {e.done && e.review ? <ReviewCard d={d} /> : null}
      <TranslateCard d={d} onChanged={onChanged} />
      {e.done ? <RetakeCard d={d} /> : null}
      {e.done ? <BankCard d={d} onChanged={onChanged} /> : null}
    </>
  );
}

/** 틀린 개념 복습: 반에서 많이 틀린 장 → 7일 동안 매일 문제·웰디 추천 질문에 더 */
function ReviewCard({ d }: { d: ExamDetail }) {
  const { t } = useTranslation();
  const r = d.exam.review;
  if (!r) return null;
  const until = new Date(r.until);
  const date = `${until.getMonth() + 1}/${until.getDate()}`;
  const over = until.getTime() < Date.now();
  return (
    <Card style={{ gap: 6 }}>
      <View style={styles.row}>
        <Ionicons name="refresh-circle-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{t("ex_rv_title")}</Text>
        {r.active ? <Text style={[styles.small, { color: colors.success, fontWeight: "800" }]}>{t("ex_rv_on")}</Text> : null}
      </View>
      {r.units.length ? (
        r.units.map((u) => (
          <View key={u.key} style={styles.rvRow}>
            <Text style={[styles.body, { flex: 1 }]} numberOfLines={2}>
              {u.title}
            </Text>
            <Text style={[styles.small, { color: colors.danger, fontWeight: "800" }]}>{t("ex_rv_rate", { n: u.rate })}</Text>
          </View>
        ))
      ) : (
        <Text style={styles.small}>{r.taken < r.min ? t("ex_rv_few", { n: r.min }) : t("ex_rv_none")}</Text>
      )}
      {r.units.length ? (
        <Text style={styles.small}>
          {r.active ? t("ex_rv_active", { date }) : !r.same_book ? t("ex_rv_otherBook") : over ? t("ex_rv_over", { date }) : null}
        </Text>
      ) : null}
      <Text style={styles.small}>{t("ex_rv_rule")}</Text>
    </Card>
  );
}

function TranslateCard({ d, onChanged }: { d: ExamDetail; onChanged: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const e = d.exam;
  if (e.translate_on === undefined) return null;
  return (
    <Card style={{ gap: 6 }}>
      <View style={styles.row}>
        <Ionicons name="language-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{t("ex_tr_allow")}</Text>
        {e.translate_on ? (
          <Switch
            value={!!e.allow_translate}
            disabled={busy}
            onValueChange={async (v) => {
              setErr("");
              setBusy(true);
              try {
                await setExamTranslate(e.id, v);
                onChanged();
              } catch (x) {
                setErr(t(errKey(x)));
              } finally {
                setBusy(false);
              }
            }}
            trackColor={{ true: colors.primary, false: colors.border }}
          />
        ) : null}
      </View>
      <Text style={styles.small}>{e.translate_on ? t("ex_tr_allowHint") : t("ex_tr_adminOff")}</Text>
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Card>
  );
}

function RetakeCard({ d }: { d: ExamDetail }) {
  const { t } = useTranslation();
  const e = d.exam;
  const [list, setList] = useState<RetakeCandidate[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const open = async () => {
    setErr("");
    try {
      const r = await getRetakeCandidates(e.id);
      setList(r.students);
      setPick(new Set(r.students.filter((s) => s.state !== "passed").map((s) => s.id)));
    } catch (x) {
      setErr(t(errKey(x)));
    }
  };
  const create = async () => {
    setErr("");
    try {
      const r = await makeRetake(e.id, [...pick]);
      setList(null);
      router.push({ pathname: "/assess/exam/[id]", params: { id: r.id } });
    } catch (x) {
      setErr(t(errKey(x)));
    }
  };
  const toggle = (id: string) =>
    setPick((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const tone = { passed: colors.success, failed: colors.danger, absent: colors.warning, none: colors.muted } as const;
  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Ionicons name="repeat-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{t("ex_rt_title")}</Text>
      </View>
      <Text style={styles.small}>{t("ex_rt_hint", { pass: e.retake?.pass_score ?? e.pass_score })}</Text>
      {(e.retakes ?? []).map((r) => (
        <Pressable key={r.id} onPress={() => router.push({ pathname: "/assess/exam/[id]", params: { id: r.id } })} style={styles.retakeRow} accessibilityRole="link">
          <Text style={[styles.body, { flex: 1 }]}>{`${r.title} · ${t("ex_rt_n", { n: r.n })}`}</Text>
          <Text style={styles.small}>{t(`ex_status_${r.status}`)}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
      ))}
      {list ? (
        <>
          <Label>{t("ex_rt_pick")}</Label>
          {list.map((s) => {
            const on = pick.has(s.id);
            return (
              <Pressable key={s.id} onPress={() => toggle(s.id)} style={styles.pickRow} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.primary : colors.muted} />
                <Text style={[styles.body, { flex: 1 }]}>{s.name}</Text>
                <Text style={[styles.small, { color: tone[s.state], fontWeight: "800" }]}>
                  {t(`ex_rt_st_${s.state}`, { n: s.score ?? "-" })}
                </Text>
              </Pressable>
            );
          })}
          <AppButton label={t("ex_rt_make", { n: pick.size })} icon="add-circle-outline" disabled={pick.size === 0} onPress={create} />
          <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setList(null)} />
        </>
      ) : (
        <AppButton label={t("ex_rt_open")} icon="repeat-outline" variant="secondary" onPress={open} />
      )}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Card>
  );
}

function BankCard({ d, onChanged }: { d: ExamDetail; onChanged: () => void }) {
  const { t } = useTranslation();
  const [openList, setOpenList] = useState(false);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const can = (q: ExamDetail["questions"][number]) => !q.exported && q.source !== "bank" && !!q.unit_key;
  const avail = d.questions.filter(can);
  const sent = d.questions.filter((q) => q.exported).length;
  const allOn = avail.length > 0 && avail.every((q) => pick.has(q.id));
  const toggle = (id: string) =>
    setPick((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const send = async () => {
    setErr("");
    setMsg("");
    try {
      const r = await examToBank(d.exam.id, [...pick]);
      setMsg(t("ex_bk_done", { n: r.added }));
      setPick(new Set());
      onChanged();
    } catch (x) {
      setErr(t(errKey(x)));
    }
  };
  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Ionicons name="library-outline" size={18} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{t("ex_bk_title")}</Text>
        {sent ? <Text style={styles.small}>{t("ex_bk_sent", { n: sent })}</Text> : null}
      </View>
      <Text style={styles.small}>{d.exam.book_id ? t("ex_bk_hint") : t("ex_bk_noBook")}</Text>
      {!d.exam.book_id ? null : openList ? (
        <>
          <Pressable
            onPress={() => setPick(allOn ? new Set() : new Set(avail.map((q) => q.id)))}
            style={styles.pickRow}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: allOn }}
          >
            <Ionicons name={allOn ? "checkbox" : "square-outline"} size={22} color={allOn ? colors.primary : colors.muted} />
            <Text style={[styles.name, { flex: 1 }]}>{t("ex_bk_all", { n: avail.length })}</Text>
          </Pressable>
          {d.questions.map((q) => {
            const ok = can(q);
            const on = pick.has(q.id);
            return (
              <Pressable
                key={q.id}
                disabled={!ok}
                onPress={() => toggle(q.id)}
                style={[styles.pickRow, !ok && { opacity: 0.55 }]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled: !ok }}
              >
                <Ionicons name={!ok ? "checkmark-done-outline" : on ? "checkbox" : "square-outline"} size={22} color={on ? colors.primary : colors.muted} />
                <Text style={[styles.body, { flex: 1 }]} numberOfLines={2}>{`${q.sort}. [${t(`ex_kind_${q.kind}`)}] ${q.question}`}</Text>
                {!ok ? <Text style={styles.small}>{q.exported ? t("ex_bk_already") : t("ex_src_bank")}</Text> : null}
              </Pressable>
            );
          })}
          <AppButton label={t("ex_bk_send", { n: pick.size })} icon="library-outline" disabled={pick.size === 0} onPress={send} />
          <AppButton label={t("common_close")} variant="secondary" onPress={() => setOpenList(false)} />
        </>
      ) : (
        <AppButton label={t("ex_bk_open")} icon="library-outline" variant="secondary" disabled={avail.length === 0} onPress={() => setOpenList(true)} />
      )}
      {msg ? <Text style={{ color: colors.success, fontSize: 13, fontWeight: "700" }}>{msg}</Text> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  body: { color: colors.text, fontSize: font.body - 1, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  err: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  link: { color: colors.primaryText, fontSize: 13, fontWeight: "800", textDecorationLine: "underline" },
  pickRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  rvRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  retakeRow: { flexDirection: "row", alignItems: "center", gap: 8, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
});
