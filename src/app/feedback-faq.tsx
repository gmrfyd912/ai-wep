import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, DangerZone, Label, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { deleteFaq, feedbackErrorKey, feedbackToFaq, getFaqs, getFeedback, saveFaq, type Faq } from "@/lib/api";
import { fbText } from "@/lib/feedback";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** 관리하는 사람: 자주 묻는 질문 쓰기·고치기. from = 이 문의 글로 만들기(또는 이미 있는 질문에 묶기) */
export default function FeedbackFaqScreen() {
  useGuide("admin.feedbackFaq");  // 행정도 같은 안내 (roles 에 staff 포함)
  const { t } = useTranslation();
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
  const [ready, setReady] = useState(!id && !from);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [go, setGo] = useState("");
  const [hidden, setHidden] = useState(false);
  const [others, setOthers] = useState<Faq[]>([]);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (id) {
      getFaqs()
        .then((r) => {
          const f = r.items.find((x) => x.id === id);
          if (f) {
            setQuestion(f.question);
            setAnswer(f.answer);
            setGo(f.go);
            setHidden(f.hidden);
          }
        })
        .catch((e) => setMsg(t(feedbackErrorKey(e) as "error_network")))
        .finally(() => setReady(true));
    } else if (from) {
      Promise.all([getFeedback(String(from)), getFaqs()])
        .then(([p, r]) => {
          setQuestion(fbText(p, "ko").title);
          setOthers(r.items);
        })
        .catch((e) => setMsg(t(feedbackErrorKey(e) as "error_network")))
        .finally(() => setReady(true));
    }
  }, [id, from, t]);

  const save = async () => {
    setMsg("");
    if (!question.trim()) return setMsg(t("fb_err_title_required"));
    try {
      if (from) await feedbackToFaq(String(from), { question: question.trim(), answer: answer.trim(), go: go.trim() });
      else await saveFaq(id ? String(id) : null, { question: question.trim(), answer: answer.trim(), go: go.trim(), hidden });
      router.back();
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };
  const linkTo = async (faqId: string) => {
    setMsg("");
    try {
      await feedbackToFaq(String(from), { faq_id: faqId });
      router.back();
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };
  const remove = async () => {
    try {
      await deleteFaq(String(id));
      router.back();
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };

  if (!ready) return <LoadingView />;
  return (
    <Screen footer={<AppButton label={t("fb_faqSave")} icon="save-outline" onPress={save} />}>
      {from ? <Body muted>{t("fb_faqFromHint")}</Body> : null}
      <Card style={{ gap: space.sm }}>
        <Label>{t("fb_faqQ")}</Label>
        <TextInput value={question} onChangeText={setQuestion} maxLength={300} multiline style={styles.input} accessibilityLabel={t("fb_faqQ")} />
        <Label>{t("fb_faqA")}</Label>
        <TextInput value={answer} onChangeText={setAnswer} maxLength={3000} multiline textAlignVertical="top" style={[styles.input, { minHeight: 120 }]} accessibilityLabel={t("fb_faqA")} />
        <Label>{t("fb_goLabel")}</Label>
        <TextInput value={go} onChangeText={setGo} autoCapitalize="none" placeholder="/settings" placeholderTextColor={colors.faint} style={styles.input} accessibilityLabel={t("fb_goLabel")} />
        <Text style={styles.hint}>{t("fb_goHintFaq")}</Text>
        {!from ? (
          <View style={styles.row}>
            <Text style={styles.label}>{t("fb_faqHide")}</Text>
            <Switch value={hidden} onValueChange={setHidden} trackColor={{ true: colors.primary, false: colors.border }} />
          </View>
        ) : null}
        <Text style={styles.hint}>{t("fb_faqTrHint")}</Text>
      </Card>
      {from && others.length ? (
        <>
          <SectionTitle>{t("fb_faqLinkTitle")}</SectionTitle>
          {others.map((f) => (
            <ListRow key={f.id} icon="link-outline" title={f.question} desc={t("fb_asked", { n: f.asked })} onPress={() => linkTo(f.id)} />
          ))}
        </>
      ) : null}
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
      {id ? (
        <DangerZone>
          <AppButton label={t("fb_faqDelete")} icon="trash-outline" variant="danger" onPress={remove} />
        </DangerZone>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.card, color: colors.text, fontSize: font.body, paddingHorizontal: space.md, paddingVertical: 8 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  err: { color: colors.danger, fontSize: font.sub },
});
