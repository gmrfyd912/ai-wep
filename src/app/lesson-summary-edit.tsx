import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { LessonQuizEditor } from "@/components/LessonQuizEditor";
import { AppButton, Body, Card, DangerZone, ErrorRetry, Field, LoadingView, Screen } from "@/components/ui";
import {
  deleteLessonSummary,
  getLessonSummary,
  getLessonSummaryOf,
  makeLessonSummary,
  NetworkError,
  saveLessonSummary,
  sendLessonSummary,
  type LessonSummary,
  type LessonSummaryEdit,
} from "@/lib/api";
import { colors, font, space } from "@/theme";
import { Spot } from "@/components/Guide";
import { useRoleGuide } from "@/lib/guide";

const ERR = ["lesson_short", "lesson_ai_failed", "lesson_busy", "lesson_summary_off", "lesson_summary_sent", "lesson_summary_empty"] as const;

/** 수업 요약 (교사): 웰디가 만든 요약을 확인하고 고친 뒤 교육생에게 보낸다 */
export default function LessonSummaryEditScreen() {
  const { t } = useTranslation();
  const { lesson, sid } = useLocalSearchParams<{ lesson?: string; sid?: string }>();
  const [s, setS] = useState<LessonSummary | null>(null);
  const [v, setV] = useState<LessonSummaryEdit | null>(null);
  const [state, setState] = useState<"loading" | "none" | "ready" | "failed">("loading");
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState(0); // 요약을 다시 만들면 복습 문제도 새로 읽는다
  const [dirty, setDirty] = useState(false);
  const [ask, setAsk] = useState<"send" | "delete" | "remake" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const take = (r: LessonSummary) => {
    setS(r);
    setV({ title: r.title, points: r.points, qa: r.qa, terms: r.terms });
    setDirty(false);
    setState("ready");
  };
  const say = (e: unknown) => {
    const code = e instanceof NetworkError ? e.detail?.code : undefined;
    setMsg({ ok: false, text: code && (ERR as readonly string[]).includes(code) ? t(`lsum_err_${code as (typeof ERR)[number]}`) : t("error_network") });
  };

  const load = useCallback(() => {
    setState("loading");
    const job = sid
      ? getLessonSummary(sid, "ko")
      : getLessonSummaryOf(lesson ?? "").then((r) => r.summary);
    job.then((r) => (r ? take(r) : setState("none"))).catch(() => setState("failed"));
  }, [lesson, sid]);
  useEffect(load, [load]);

  const make = async () => {
    const lid = lesson ?? s?.lesson_id;
    if (!lid) return;
    setAsk(null);
    setMsg(null);
    setMaking(true);
    try {
      take(await makeLessonSummary(lid));
      setMade((n) => n + 1);
    } catch (e) {
      say(e);
    } finally {
      setMaking(false);
    }
  };
  const clean = (): LessonSummaryEdit | null =>
    v && {
      title: v.title.trim(),
      points: v.points.map((p) => p.trim()).filter(Boolean),
      qa: v.qa.filter((x) => x.q.trim() && x.a.trim()),
      terms: v.terms.filter((x) => x.term.trim() && x.meaning.trim()),
    };
  const save = async (): Promise<boolean> => {
    const body = clean();
    if (!s || !body) return false;
    setMsg(null);
    try {
      take(await saveLessonSummary(s.id, body));
      setMsg({ ok: true, text: t("av_saved") });
      return true;
    } catch (e) {
      say(e);
      return false;
    }
  };
  const send = async () => {
    if (!s) return;
    setAsk(null);
    if (dirty && !(await save())) return;
    try {
      take(await sendLessonSummary(s.id));
      setMsg({ ok: true, text: t("lsum_sent") });
    } catch (e) {
      say(e);
    }
  };
  const remove = async () => {
    if (!s) return;
    try {
      await deleteLessonSummary(s.id);
      router.back();
    } catch (e) {
      say(e);
    }
  };

  useRoleGuide("summaryEdit", state !== "failed" && state !== "loading" && state !== "none" && !making && !!s);
  if (state === "failed") return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (state === "loading") return <Screen><LoadingView /></Screen>;
  if (making) return <Screen><LoadingView label={t("lsum_making")} /></Screen>;
  if (state === "none" || !s || !v)
    return (
      <Screen>
        <Body muted>{t("lsum_makeIntro")}</Body>
        <AppButton label={t("lsum_make")} icon="sparkles-outline" onPress={make} />
        {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
      </Screen>
    );

  const edit = (p: Partial<LessonSummaryEdit>) => {
    setV({ ...v, ...p });
    setDirty(true);
    setMsg(null);
  };
  const X = ({ onPress }: { onPress: () => void }) => (
    <Pressable onPress={onPress} hitSlop={10} style={styles.x} accessibilityLabel={t("lsum_remove")}>
      <Ionicons name="close-circle" size={22} color={colors.faint} />
    </Pressable>
  );
  const sent = s.status === "sent";

  return (
    <Screen>
      <Body muted>{sent ? t("lsum_introSent") : t("lsum_intro")}</Body>
      <Card style={styles.card}>
        <Field label={t("lsum_topic")} value={v.title} onChangeText={(x) => edit({ title: x })} maxLength={60} />
      </Card>

      <Spot id="lse.points">
      <Card style={styles.card}>
        <Text style={styles.head}>{t("lsum_points")}</Text>
        {v.points.map((p, i) => (
          <View key={i} style={styles.item}>
            <View style={{ flex: 1 }}>
              <Field label={`${i + 1}`} value={p} multiline maxLength={400} onChangeText={(x) => edit({ points: v.points.map((o, j) => (j === i ? x : o)) })} />
            </View>
            <X onPress={() => edit({ points: v.points.filter((_, j) => j !== i) })} />
          </View>
        ))}
        {v.points.length < 12 ? <AppButton label={t("lsum_add")} icon="add" variant="secondary" onPress={() => edit({ points: [...v.points, ""] })} /> : null}
      </Card>
      </Spot>

      <Card style={styles.card}>
        <Text style={styles.head}>{t("lsum_qa")}</Text>
        {v.qa.map((x, i) => (
          <View key={i} style={styles.item}>
            <View style={{ flex: 1, gap: space.xs }}>
              <Field label={`Q${i + 1}`} value={x.q} multiline maxLength={300} onChangeText={(q) => edit({ qa: v.qa.map((o, j) => (j === i ? { ...o, q } : o)) })} />
              <Field label={`A${i + 1}`} value={x.a} multiline maxLength={600} onChangeText={(a) => edit({ qa: v.qa.map((o, j) => (j === i ? { ...o, a } : o)) })} />
            </View>
            <X onPress={() => edit({ qa: v.qa.filter((_, j) => j !== i) })} />
          </View>
        ))}
        {v.qa.length < 10 ? <AppButton label={t("lsum_add")} icon="add" variant="secondary" onPress={() => edit({ qa: [...v.qa, { q: "", a: "" }] })} /> : null}
      </Card>

      <Card style={styles.card}>
        <Text style={styles.head}>{t("lsum_terms")}</Text>
        {v.terms.map((x, i) => (
          <View key={i} style={styles.item}>
            <View style={{ flex: 1, gap: space.xs }}>
              <Field label={t("lsum_term")} value={x.term} maxLength={80} onChangeText={(term) => edit({ terms: v.terms.map((o, j) => (j === i ? { ...o, term } : o)) })} />
              <Field label={t("lsum_meaning")} value={x.meaning} multiline maxLength={300} onChangeText={(meaning) => edit({ terms: v.terms.map((o, j) => (j === i ? { ...o, meaning } : o)) })} />
            </View>
            <X onPress={() => edit({ terms: v.terms.filter((_, j) => j !== i) })} />
          </View>
        ))}
        {v.terms.length < 12 ? <AppButton label={t("lsum_add")} icon="add" variant="secondary" onPress={() => edit({ terms: [...v.terms, { term: "", meaning: "" }] })} /> : null}
      </Card>

      <Spot id="lse.quiz">
        <LessonQuizEditor key={`${s.id}:${s.status}:${made}`} sid={s.id} sent={sent} title={s.title} />
      </Spot>

      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
      {ask === "send" ? (
        <Card style={styles.card}>
          <Text style={styles.head}>{t("lsum_sendAsk", { name: s.course_name })}</Text>
          <AppButton label={t("lsum_sendYes")} icon="send-outline" onPress={send} />
          <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(null)} />
        </Card>
      ) : (
        <>
          {sent ? (
            <AppButton label={t("lsum_saveSent")} icon="save-outline" onPress={save} disabled={!dirty} />
          ) : (
            <>
              <Spot id="lse.send">
                <AppButton label={t("lsum_send")} icon="send-outline" onPress={() => setAsk("send")} />
              </Spot>
              <AppButton label={t("av_save")} icon="save-outline" variant="secondary" onPress={save} disabled={!dirty} />
            </>
          )}
        </>
      )}
      {s.lesson_id ? (
        <Spot id="lse.report">
          <AppButton label={t("lr_open")} icon="help-buoy-outline" variant="secondary" onPress={() => router.push({ pathname: "/lesson-report", params: { lesson: s.lesson_id as string } })} />
        </Spot>
      ) : null}
      {!sent && s.lesson_id ? (
        ask === "remake" ? (
          <Card style={styles.card}>
            <Text style={styles.meta}>{t("lsum_remakeAsk")}</Text>
            <AppButton label={t("lsum_remake")} icon="refresh-outline" variant="secondary" onPress={make} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(null)} />
          </Card>
        ) : (
          <AppButton label={t("lsum_remake")} icon="refresh-outline" variant="secondary" onPress={() => setAsk("remake")} />
        )
      ) : null}
      <DangerZone>
        {ask === "delete" ? (
          <>
            <Text style={styles.meta}>{sent ? t("lsum_deleteAskSent") : t("lsum_deleteAsk")}</Text>
            <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="danger" onPress={remove} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(null)} />
          </>
        ) : (
          <AppButton label={t("lsum_delete")} icon="trash-outline" variant="secondary" onPress={() => setAsk("delete")} />
        )}
      </DangerZone>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  head: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  item: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  x: { marginTop: 30 },
});
