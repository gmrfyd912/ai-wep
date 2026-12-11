import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card, Chips, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { myExamDoc } from "@/lib/docs";
import { useSession } from "@/state/session";
import { getMyExamResult, type MyExamDetail } from "@/lib/api";
import { colors, font, radius, scoreColor, space } from "@/theme";

const CIRCLE = ["①", "②", "③", "④"];
type Filter = "wrong" | "all";

/** 교육생: 공개된 이론 시험 결과 (점수·합격 여부·문항별 내 답·정답·해설). 틀린 문항부터 보여 준다 (평가 E5) */
export default function MyExam() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<MyExamDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("wrong");
  const load = useCallback(() => {
    setFailed(false);
    getMyExamResult(id)
      .then(setD)
      .catch(() => setFailed(true));
  }, [id]);
  useFocusEffect(load);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  const e = d.exam;
  const wrong = d.questions.filter((q) => !q.correct);
  const shown = filter === "wrong" ? wrong : d.questions;
  const ans = (q: MyExamDetail["questions"][number], v: number | string | null) => {
    if (v === null || v === undefined || v === "") return t("ex_my_noAnswer");
    if (q.kind === "ox") return v === 0 ? "O" : "X";
    if (q.kind === "mc" && typeof v === "number") return `${CIRCLE[v]} ${q.choices[v] ?? ""}`;
    return String(v);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: e.title }} />
      <Card style={{ gap: 6, alignItems: "center" }}>
        {e.absent ? (
          <Text style={styles.title}>{t("ex_scores_absent")}</Text>
        ) : (
          <>
            <Text style={[styles.big, { color: scoreColor(e.score ?? 0) }]}>{t("ex_my_score", { n: e.score })}</Text>
            <Text style={[styles.pill, { color: e.passed ? colors.success : colors.danger, backgroundColor: e.passed ? colors.successDim : colors.dangerDim }]}>
              {t(e.passed ? "ex_my_passed" : "ex_my_failed")}
            </Text>
            <Text style={styles.small}>{t("ex_my_detail", { raw: e.raw_score, max: e.max_score, pass: e.pass_score, form: e.form })}</Text>
            <Text style={styles.small}>{t("ex_my_wrongN", { n: wrong.length, total: d.questions.length })}</Text>
          </>
        )}
      </Card>
      <ShareSave label={e.title} doc={() => myExamDoc(d, t, user?.name)} />
      {d.questions.length ? (
        <Chips
          options={[
            { value: "wrong" as const, label: `${t("ex_my_fWrong")} ${wrong.length}` },
            { value: "all" as const, label: `${t("ex_my_fAll")} ${d.questions.length}` },
          ]}
          value={filter}
          onChange={setFilter}
        />
      ) : null}
      {filter === "wrong" && !wrong.length && d.questions.length ? <Text style={styles.small}>{t("ex_my_allRight")}</Text> : null}
      {shown.map((q) => (
        <Card key={q.id} style={{ gap: 6, borderWidth: 1.5, borderColor: q.correct ? colors.success : colors.danger }}>
          <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
            <Ionicons name={q.correct ? "checkmark-circle" : "close-circle"} size={20} color={q.correct ? colors.success : colors.danger} />
            <Text style={[styles.qText, { flex: 1 }]}>{`${q.no}. ${q.question}`}</Text>
            <Text style={styles.small}>{`${q.got}/${q.points}`}</Text>
          </View>
          {q.kind === "mc"
            ? q.choices.map((c, i) => (
                <Text
                  key={i}
                  style={[styles.choice, i === q.answer && { color: colors.success, fontWeight: "800" }, i === q.mine && i !== q.answer && { color: colors.danger, textDecorationLine: "line-through" }]}
                >
                  {`${CIRCLE[i]} ${c}`}
                </Text>
              ))
            : null}
          <Text style={styles.line}>
            <Text style={styles.label}>{t("ex_my_mine")} </Text>
            <Text style={{ color: q.correct ? colors.success : colors.danger }}>{ans(q, q.mine)}</Text>
          </Text>
          {q.kind === "ox" || q.kind === "mc" ? (
            <Text style={styles.line}>
              <Text style={styles.label}>{t("ex_my_answer")} </Text>
              <Text style={{ color: colors.success, fontWeight: "800" }}>{ans(q, q.answer)}</Text>
            </Text>
          ) : (
            <Text style={styles.line}>
              <Text style={styles.label}>{t(q.kind === "word" ? "ex_my_answer" : "ex_my_model")} </Text>
              <Text style={{ color: colors.success, fontWeight: "700" }}>{[q.model_answer, ...(q.kind === "word" ? q.accept : [])].filter(Boolean).join(", ")}</Text>
            </Text>
          )}
          {q.kind === "short" && q.rubric.length ? (
            <Text style={styles.small}>{`${t("ex_my_rubric")}: ${q.rubric.map((r) => `${r.point}(${r.score})`).join(" · ")}`}</Text>
          ) : null}
          {q.explanation ? <Text style={styles.expl}>{`${t("ex_my_expl")}: ${q.explanation}${q.page ? ` (${t("ex_q_page", { n: q.page })})` : ""}`}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  big: { fontSize: 36, fontWeight: "900" },
  pill: { fontSize: 14, fontWeight: "800", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 3, overflow: "hidden" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  qText: { color: colors.text, fontSize: font.body, fontWeight: "700", lineHeight: 22 },
  choice: { color: colors.text, fontSize: font.body, paddingLeft: 26 },
  line: { color: colors.text, fontSize: font.body, lineHeight: 22 },
  label: { color: colors.muted, fontWeight: "700" },
  expl: { color: colors.text, fontSize: 14, lineHeight: 20, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm },
});
