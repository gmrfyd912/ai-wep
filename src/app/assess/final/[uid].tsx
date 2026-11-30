import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ScoreSpark } from "@/components/ScoreSpark";
import {
  AppButton,
  Card,
  ErrorRetry,
  LoadingView,
  Screen,
  SectionTitle,
} from "@/components/ui";
import {
  API_URL,
  finalAiOne,
  getFinalLink,
  getFinalStudent,
  NetworkError,
  saveFinalOpinion,
  type FinalStudent,
} from "@/lib/api";
import { examErrorKey } from "@/lib/assess";
import { colors, font, radius, scoreColor, space } from "@/theme";

const f = (v: number | null | undefined) =>
  v === null || v === undefined ? "-" : String(Math.round(v * 10) / 10);

/** 교육생 한 명의 종합 결과 평가표: 점수·회차·누적 기록 보기, 최종 의견(AI 초안 → 교사 고치기·확정), PDF (평가 E6) */
export default function FinalStudentScreen() {
  const { t, i18n } = useTranslation();
  const { uid, course } = useLocalSearchParams<{
    uid: string;
    course: string;
  }>();
  const [d, setD] = useState<FinalStudent | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    setFailed(false);
    getFinalStudent(course, uid)
      .then((x) => {
        setD(x);
        setText(x.opinion.opinion);
      })
      .catch(() => setFailed(true));
  }, [course, uid]);
  useFocusEffect(load);

  if (failed && !d)
    return (
      <Screen>
        <ErrorRetry onRetry={load} />
      </Screen>
    );
  if (!d)
    return (
      <Screen>
        <LoadingView />
      </Screen>
    );

  const op = d.opinion;
  const confirmed = op.status === "confirmed";
  const act = async (fn: () => Promise<unknown>, okMsg = "") => {
    setErr("");
    setMsg("");
    setBusy(true);
    try {
      await fn();
      if (okMsg) setMsg(okMsg);
    } catch (x) {
      setErr(
        t(examErrorKey(x instanceof NetworkError ? x.detail?.code : undefined)),
      );
    } finally {
      setBusy(false);
    }
  };
  const apply = (o: FinalStudent["opinion"]) => {
    setD({ ...d, opinion: o });
    setText(o.opinion);
  };
  const p = d.photos;
  const trend = p.trend
    .filter((w) => w.avg !== null)
    .map((w) => w.avg as number);

  return (
    <Screen>
      <Stack.Screen options={{ title: d.student.name }} />
      <Card style={{ gap: 4 }}>
        <Text
          style={styles.title}
        >{`${d.student.name} (${d.student.login_id})`}</Text>
        <Text style={styles.small}>{d.course.name}</Text>
        {d.period.from ? (
          <Text style={styles.small}>
            {t("fin_period", { from: d.period.from, to: d.period.to })}
          </Text>
        ) : null}
        <AppButton
          label={t("fin_pdf")}
          icon="document-outline"
          variant="secondary"
          disabled={busy}
          onPress={() =>
            act(async () =>
              Linking.openURL(
                `${API_URL}${(await getFinalLink(course, uid)).path}`,
              ),
            )
          }
        />
      </Card>

      <SectionTitle>{t("fin_scores")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.items.map((i, n) => (
          <View key={n} style={styles.line}>
            <Text
              style={[styles.body, { flex: 1 }]}
            >{`${i.name} (${t(i.kind === "theory" ? "fin_theory" : "fin_practice")} ${f(i.weight)})`}</Text>
            <Text style={styles.small}>
              {t("fin_itemLine", { score: f(i.score), ref: f(i.reflected) })}
            </Text>
          </View>
        ))}
        <Text style={[styles.name, { color: scoreColor(d.total) }]}>
          {d.rank
            ? t("fin_sumLine", {
                total: f(d.total),
                rank: d.rank,
                n: d.class_n,
              })
            : t("fin_total", { n: f(d.total) })}
        </Text>
        {d.missing ? (
          <Text style={styles.small}>{t("fin_missing", { n: d.missing })}</Text>
        ) : null}
      </Card>

      <SectionTitle>{t("fin_rounds")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.theory.length + d.practice.length === 0 ? (
          <Text style={styles.small}>{t("fin_noRounds")}</Text>
        ) : null}
        {d.theory.map((x, n) => (
          <View key={`t${n}`} style={styles.line}>
            <Text
              style={[styles.body, { flex: 1 }]}
            >{`${t("fin_theory")} · ${x.title}`}</Text>
            <Text
              style={[
                styles.body,
                {
                  color: x.absent
                    ? colors.muted
                    : x.passed
                      ? colors.success
                      : colors.danger,
                },
              ]}
            >
              {x.absent
                ? t("ex_scores_absent")
                : `${f(x.score)} ${t(x.passed ? "ex_my_passed" : "ex_my_failed")}`}
            </Text>
          </View>
        ))}
        {d.practice.map((x, n) => (
          <View key={`p${n}`} style={styles.line}>
            <Text style={[styles.body, { flex: 1 }]}>
              {`${t("fin_practice")} · ${x.title} ${x.kind}${x.specimen ? ` (${t("fin_specimen", { n: x.specimen })})` : ""}`}
            </Text>
            <Text style={[styles.body, { color: scoreColor(x.score) }]}>
              {f(x.score)}
            </Text>
          </View>
        ))}
      </Card>

      <SectionTitle>{t("fin_record")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        <Text style={styles.body}>
          {t("fin_photos", { n: p.n, avg: f(p.avg) })}
        </Text>
        {p.best ? (
          <Text style={styles.small}>
            {t("fin_best", {
              score: f(p.best.score),
              date: p.best.date,
              kind: p.best.kind,
            })}
          </Text>
        ) : null}
        {p.n >= 6 ? (
          <Text style={styles.small}>
            {t("fin_growth", { a: f(p.first_avg), b: f(p.last_avg) })}
          </Text>
        ) : null}
        {trend.length >= 2 ? (
          <View style={{ gap: 2 }}>
            <Text style={styles.small}>{t("fin_trend")}</Text>
            <ScoreSpark scores={trend} />
          </View>
        ) : null}
        <Text style={styles.body}>
          {t("fin_daily", {
            n: d.daily.n,
            days: d.daily.days,
            rate: f(d.daily.rate),
          })}
        </Text>
        <Text style={styles.body}>
          {t("fin_live", { n: d.live.n, rate: f(d.live.rate) })}
        </Text>
        <Text style={styles.body}>{t("fin_tutor", { n: d.tutor.n })}</Text>
        {d.weak.length ? (
          <Text style={styles.body}>
            {t("fin_weak", {
              list: d.weak.map((w) => `${w.unit} (${w.rate}%)`).join(", "),
            })}
          </Text>
        ) : null}
        <Text style={styles.body}>{t("fin_days", { n: d.active_days })}</Text>
      </Card>

      <SectionTitle>{t("fin_opinion")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        {confirmed && op.confirmed_at ? (
          <Text style={[styles.name, { color: colors.success }]}>
            {t("fin_confirmedAt", {
              date: new Date(op.confirmed_at).toLocaleString(i18n.language),
            })}
          </Text>
        ) : null}
        {d.can_edit ? (
          <>
            {!confirmed ? (
              <Text style={styles.small}>{t("fin_opinionHint")}</Text>
            ) : null}
            {confirmed ? null : d.ai_enabled ? (
              !confirmed ? (
                <>
                  <AppButton
                    label={t(op.ai_text ? "fin_aiAgain" : "fin_aiOne")}
                    icon="sparkles-outline"
                    variant="secondary"
                    disabled={busy}
                    onPress={() =>
                      act(async () => apply(await finalAiOne(course, uid)))
                    }
                  />
                  {op.ai_text ? (
                    <Text style={styles.small}>{t("fin_aiAgainHint")}</Text>
                  ) : null}
                </>
              ) : null
            ) : (
              <Text style={styles.warn}>{t("fin_aiOff")}</Text>
            )}
            {confirmed ? (
              <Text style={[styles.body, styles.done]}>{op.opinion}</Text>
            ) : (
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={(v) => (setMsg(""), setText(v))}
                multiline
                placeholder={t("fin_opinionPh")}
                placeholderTextColor={colors.faint}
                maxLength={2000}
                accessibilityLabel={t("fin_opinion")}
              />
            )}
            {!confirmed && op.ai_text && op.ai_text !== text ? (
              <View style={styles.aiBox}>
                <Text style={styles.label}>{t("fin_aiDraft")}</Text>
                <Text style={styles.small}>{op.ai_text}</Text>
              </View>
            ) : null}
            {confirmed ? (
              <AppButton
                label={t("fin_unconfirm")}
                icon="lock-open-outline"
                variant="secondary"
                disabled={busy}
                onPress={() =>
                  act(async () =>
                    apply(await saveFinalOpinion(course, uid, text, false)),
                  )
                }
              />
            ) : (
              <View style={{ flexDirection: "row", gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <AppButton
                    label={t("common_save")}
                    icon="save-outline"
                    variant="secondary"
                    disabled={busy}
                    onPress={() =>
                      act(
                        async () =>
                          apply(await saveFinalOpinion(course, uid, text)),
                        t("fin_saved"),
                      )
                    }
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <AppButton
                    label={t("fin_confirm")}
                    icon="checkmark-circle-outline"
                    disabled={busy || !text.trim()}
                    onPress={() =>
                      act(
                        async () =>
                          apply(
                            await saveFinalOpinion(course, uid, text, true),
                          ),
                        t("fin_confirmed"),
                      )
                    }
                  />
                </View>
              </View>
            )}
          </>
        ) : (
          <>
            <Text style={styles.body}>
              {op.opinion || t("fin_status_none")}
            </Text>
            <Text style={styles.small}>{t("fin_readOnly")}</Text>
          </>
        )}
        {err ? <Text style={styles.err}>{err}</Text> : null}
        {msg ? (
          <Text
            style={{ color: colors.success, fontSize: 13, fontWeight: "700" }}
          >
            {msg}
          </Text>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  body: { color: colors.text, fontSize: font.body, lineHeight: 22 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },
  err: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  label: { color: colors.muted, fontSize: 12, fontWeight: "800" },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm },
  input: {
    minHeight: 220,
    color: colors.text,
    fontSize: font.body,
    lineHeight: 22,
    textAlignVertical: "top",
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.sm,
  },
  done: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.successDim,
  },
  aiBox: {
    gap: 4,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: "dashed",
  },
});
