import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { itemLabel, pickSafetyPhoto, readAloud } from "@/components/Safety";
import { AppButton, Body, Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { answerSafetyQuiz, checkSafetyPhoto, getSafetyMe, safetyErrorKey, saveSafetyPpe, type SafetyMe } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

const ICON: Record<string, React.ComponentProps<typeof Ionicons>["name"]> = {
  clothes: "shirt-outline", boots: "footsteps-outline", lace: "git-merge-outline", earplug: "ear-outline", hood: "person-circle-outline",
  dustmask: "medical-outline", helmet: "construct-outline", mask: "eye-off-outline", apron: "body-outline", sleeves: "hand-left-outline",
  gloves: "hand-right-outline",
};
const LACE_STEPS = 4;
type Phase = "steps" | "saving" | "after" | "photo" | "quiz" | "lace";

/**
 * 보호구 착용 점검: 착용 순서대로 한 화면에 하나씩 → [착용했어요]/[없어요] → 저장 → (선택) 보호구 사진 AI → 오늘의 안전 OX.
 * ?lace=1 은 안전화 끈 묶는 법만, ?quiz=1 은 OX 만.
 */
export default function SafetyPpe() {
  const { t, i18n } = useTranslation();
  const p = useLocalSearchParams<{ quiz?: string; lace?: string }>();
  const lang = i18n.language;
  const [d, setD] = useState<SafetyMe | null>(null);
  const [err, setErr] = useState("");
  const [i, setI] = useState(0);
  const [ok, setOk] = useState<string[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>(p.lace ? "lace" : p.quiz ? "quiz" : "steps");
  const [msg, setMsg] = useState("");
  const [ai, setAi] = useState<string[] | null>(null);
  const [quiz, setQuiz] = useState<{ right: boolean; answer: boolean; steel: number } | null>(null);
  const [bonus, setBonus] = useState(0);
  useGuide("student.safetyPpe", !!d?.on && phase === "steps");

  useEffect(() => {
    getSafetyMe()
      .then(setD)
      .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
  }, [t]);

  if (err && !d) return <ErrorRetry text={err} />;
  if (!d) return <LoadingView />;
  if (!d.on || !d.ppe) return <EmptyView icon="shield-outline" text={t("sf_off")} />;
  const items = d.ppe.items;

  if (phase === "lace") {
    return (
      <Screen footer={<AppButton label={t("common_back")} variant="secondary" onPress={() => router.back()} />}>
        <LaceGuide />
      </Screen>
    );
  }

  const save = async (okList: string[], missList: string[]) => {
    setPhase("saving");
    setMsg("");
    try {
      const r = await saveSafetyPpe(okList, missList, d.room_names?.[0] ?? "");
      setBonus(r.reward?.week_steel ?? 0);
      setPhase("after");
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
      setPhase("steps");
    }
  };
  const answer = (yes: boolean) => {
    const key = items[i].key;
    const nOk = yes ? [...ok.filter((k) => k !== key), key] : ok.filter((k) => k !== key);
    const nMiss = yes ? missing.filter((k) => k !== key) : [...missing.filter((k) => k !== key), key];
    setOk(nOk);
    setMissing(nMiss);
    if (i + 1 < items.length) setI(i + 1);
    else void save(nOk, nMiss);
  };

  if (phase === "steps" || phase === "saving") {
    const it = items[i];
    const label = itemLabel(t, it, lang);
    const hint = it.label ? "" : t(`sf_hint_${it.key}`, { defaultValue: "" });
    return (
      <Screen>
        <Text style={styles.count}>{t("sf_stepOf", { n: i + 1, total: items.length })}</Text>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${((i + 1) / items.length) * 100}%` }]} />
        </View>
        <Card style={styles.stepCard}>
          <Ionicons name={ICON[it.key] ?? "shield-outline"} size={56} color={colors.primary} />
          <Text style={styles.item}>{label}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
          {it.key === "lace" ? <LaceGuide compact /> : null}
          <Pressable onPress={() => readAloud([label, hint].filter(Boolean).join(". "), lang)} style={styles.speak} hitSlop={8} accessibilityLabel={t("sf_readAloud")}>
            <Ionicons name="volume-high-outline" size={20} color={colors.primaryText} />
            <Text style={styles.speakText}>{t("sf_readAloud")}</Text>
          </Pressable>
        </Card>
        <AppButton label={t("sf_wearing")} icon="checkmark" onPress={() => answer(true)} loading={phase === "saving"} />
        <AppButton label={t("sf_notHave")} icon="close" variant="secondary" onPress={() => answer(false)} disabled={phase === "saving"} />
        {i > 0 ? (
          <Pressable onPress={() => setI(i - 1)} hitSlop={8}>
            <Text style={styles.back}>{t("sf_prevItem")}</Text>
          </Pressable>
        ) : null}
        {msg ? <Text style={styles.err}>{msg}</Text> : null}
      </Screen>
    );
  }

  const takePhoto = async (camera: boolean) => {
    setMsg("");
    const f = await pickSafetyPhoto(camera, "ppe");
    if (f === "denied") return setMsg(t("upload_permissionDenied"));
    if (!f) return;
    setPhase("photo");
    try {
      const r = await checkSafetyPhoto(f);
      setAi(r.missing);
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    } finally {
      setPhase("after");
    }
  };
  const doQuiz = async (yes: boolean) => {
    setMsg("");
    try {
      const r = await answerSafetyQuiz(yes);
      setQuiz({ right: r.right, answer: r.answer, steel: r.reward?.steel ?? 0 });
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };
  const qn = d.quiz?.n ?? 1;
  const quizBox =
    d.quiz && (d.quiz.answered == null || quiz) ? (
      <Card style={{ gap: space.sm }}>
        <Text style={styles.qTitle}>{t("sf_quizTitle")}</Text>
        <Text style={styles.q}>{t(`sf_q${qn}`)}</Text>
        {quiz ? (
          <>
            <Text style={[styles.result, { color: quiz.right ? colors.success : colors.danger }]}>
              {quiz.right ? t("sf_quizRight") : t("sf_quizWrong", { a: quiz.answer ? "O" : "X" })}
            </Text>
            <Body muted>{t(`sf_qwhy${qn}`)}</Body>
            {quiz.steel ? <Text style={styles.reward}>{t("sf_rewardGot", { name: t("gm_title"), n: quiz.steel })}</Text> : null}
          </>
        ) : (
          <View style={styles.ox}>
            <Pressable style={[styles.oxBtn, { borderColor: colors.success }]} onPress={() => doQuiz(true)} accessibilityLabel="O">
              <Text style={[styles.oxText, { color: colors.success }]}>O</Text>
            </Pressable>
            <Pressable style={[styles.oxBtn, { borderColor: colors.danger }]} onPress={() => doQuiz(false)} accessibilityLabel="X">
              <Text style={[styles.oxText, { color: colors.danger }]}>X</Text>
            </Pressable>
          </View>
        )}
      </Card>
    ) : null;

  if (phase === "quiz") {
    return (
      <Screen footer={<AppButton label={t("sf_finish")} onPress={() => router.back()} />}>
        {quizBox ?? <Body muted>{t("sf_quizDone")}</Body>}
        {msg ? <Text style={styles.err}>{msg}</Text> : null}
      </Screen>
    );
  }

  const allOk = missing.length === 0;
  return (
    <Screen footer={<AppButton label={t("sf_finish")} onPress={() => router.back()} />}>
      <Card style={{ gap: space.sm, alignItems: "center" }}>
        <Ionicons name={allOk ? "shield-checkmark" : "alert-circle"} size={48} color={allOk ? colors.success : colors.warning} />
        <Text style={styles.item}>{allOk ? t("sf_doneAll") : t("sf_doneMissing")}</Text>
        {!allOk ? <Text style={styles.hint}>{missing.map((k) => itemLabel(t, items.find((x) => x.key === k) ?? k, lang)).join(", ")}</Text> : null}
        {!allOk ? <Body muted>{t("sf_missingTold")}</Body> : null}
        {bonus ? <Text style={styles.reward}>{t("sf_weekBonus", { name: t("gm_title"), n: bonus })}</Text> : null}
      </Card>
      {d.photo_ai ? (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.qTitle}>{t("sf_photoTitle")}</Text>
          <Body muted>{t("sf_photoHint")}</Body>
          {ai ? (
            <Text style={[styles.result, { color: ai.length ? colors.warning : colors.success }]}>
              {ai.length ? t("sf_photoMissing", { list: ai.map((k) => t(`sf_ai_${k}`)).join(", ") }) : t("sf_photoOk")}
            </Text>
          ) : (
            <>
              <AppButton label={t("sf_photoTake")} icon="camera-outline" variant="secondary" onPress={() => takePhoto(true)} loading={phase === "photo"} />
              <AppButton label={t("sf_photoPick")} icon="image-outline" variant="secondary" onPress={() => takePhoto(false)} disabled={phase === "photo"} />
            </>
          )}
        </Card>
      ) : null}
      {quizBox}
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
    </Screen>
  );
}

/** 안전화 끈 묶는 법 4단계 (박사 2026-12-06) + 이유 */
function LaceGuide({ compact }: { compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const steps = Array.from({ length: LACE_STEPS }, (_, k) => t(`sf_lace${k + 1}`));
  return (
    <View style={{ gap: space.sm, alignSelf: "stretch" }}>
      {!compact ? <Text style={styles.qTitle}>{t("sf_laceTitle")}</Text> : null}
      {steps.map((s, k) => (
        <View key={k} style={styles.laceRow}>
          <View style={styles.num}>
            <Text style={styles.numText}>{k + 1}</Text>
          </View>
          <Text style={styles.laceText}>{s}</Text>
        </View>
      ))}
      <Text style={styles.why}>{t("sf_laceWhy")}</Text>
      {!compact ? (
        <AppButton label={t("sf_readAloud")} icon="volume-high-outline" variant="secondary" onPress={() => readAloud([...steps, t("sf_laceWhy")].join(". "), i18n.language)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  count: { color: colors.muted, fontSize: font.sub, textAlign: "center" },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.cardAlt, overflow: "hidden" },
  barFill: { height: 8, backgroundColor: colors.primary },
  stepCard: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
  item: { color: colors.text, fontSize: font.hero, fontWeight: "800", textAlign: "center" },
  hint: { color: colors.warning, fontSize: font.body, fontWeight: "700", textAlign: "center" },
  speak: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6 },
  speakText: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  back: { color: colors.muted, fontSize: font.sub, textAlign: "center", paddingVertical: space.sm },
  err: { color: colors.danger, fontSize: font.sub },
  qTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  q: { color: colors.text, fontSize: font.body, lineHeight: 24 },
  result: { fontSize: font.body, fontWeight: "800" },
  reward: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  ox: { flexDirection: "row", gap: space.md },
  oxBtn: { flex: 1, borderWidth: 3, borderRadius: radius.lg, alignItems: "center", paddingVertical: space.lg },
  oxText: { fontSize: 36, fontWeight: "900" },
  laceRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  num: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  numText: { color: colors.onPrimary, fontWeight: "800", fontSize: font.sub },
  laceText: { flex: 1, color: colors.text, fontSize: font.body, lineHeight: 22 },
  why: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
});
