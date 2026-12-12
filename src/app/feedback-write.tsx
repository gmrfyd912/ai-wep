import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { InfoLines, PostRow } from "@/components/Feedback";
import { Spot } from "@/components/Guide";
import { pickSafetyPhotos } from "@/components/Safety";
import { AppButton, Body, Card, Chips, Label, Screen, SectionTitle } from "@/components/ui";
import {
  askWeldyFirst,
  feedbackErrorKey,
  findSimilarFeedback,
  sendFeedback,
  NetworkError,
  type Faq,
  type FeedbackBrief,
  type FeedbackKind,
  type PickedFile,
} from "@/lib/api";
import { AREAS, fbText, feedbackInfo, guessArea, useFeedbackOn, type Area } from "@/lib/feedback";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

type Step = "form" | "weldy" | "similar";

/** 문의 글쓰기: 종류 · 어느 부분 · 제목 · 내용 · 스크린샷(필수 아님) · 함께 보내는 정보.
 *  [다음]: 질문은 웰디에게 먼저 → 비슷한 글이 있으면 [나도 같은 문제] → 그래도 새로 쓰기 */
export default function FeedbackWriteScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const params = useLocalSearchParams<{ kind?: string; err?: string; from?: string }>();
  const st = useFeedbackOn(true);
  const maxPhotos = st?.max_photos ?? 3;
  const [kind, setKind] = useState<FeedbackKind>(params.kind === "idea" ? "idea" : params.kind === "question" ? "question" : "bug");
  const errText = params.err ? String(params.err) : "";
  const info = useMemo(() => feedbackInfo(lang, errText, params.from ? String(params.from) : undefined), [lang, errText, params.from]);
  const [area, setArea] = useState<Area>(guessArea(info.screen ?? ""));
  const [title, setTitle] = useState("");
  const [body, setBody] = useState(errText ? t("fb_errPrefill", { err: errText }) : "");
  const [photos, setPhotos] = useState<PickedFile[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [step, setStep] = useState<Step>("form");
  const [weldy, setWeldy] = useState<{ text: string; go: string | null } | null>(null);
  const [similar, setSimilar] = useState<{ posts: FeedbackBrief[]; faqs: Faq[] } | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useRoleGuide("feedbackWrite");

  const addPhotos = async () => {
    setMsg("");
    const left = maxPhotos - photos.length;
    if (left <= 0) return setMsg(t("fb_err_too_many_photos", { max: maxPhotos }));
    const r = await pickSafetyPhotos(false, "feedback", left);
    if (r === "denied") return setMsg(t("fb_photoDenied"));
    if (r) setPhotos([...photos, ...r].slice(0, maxPhotos));
  };

  const submit = async () => {
    setMsg("");
    setBusy(true);
    try {
      const p = await sendFeedback({ kind, area, title: title.trim(), body: body.trim(), lang, info }, photos);
      router.replace({ pathname: "/feedback-view", params: { id: p.id, made: "1" } });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : "";
      setMsg(code === "feedback_limit" ? t("fb_err_feedback_limit", { n: e instanceof NetworkError ? e.detail?.limit ?? 10 : 10 }) : t(feedbackErrorKey(e) as "error_network", { max: maxPhotos }));
      setStep("form");
    } finally {
      setBusy(false);
    }
  };

  const checkSimilar = async () => {
    try {
      const r = await findSimilarFeedback({ kind, title: title.trim(), body: body.trim(), lang });
      if (r.posts.length || r.faqs.length) {
        setSimilar(r);
        setStep("similar");
        return;
      }
    } catch {
      // 비슷한 글 찾기가 안 되면 그냥 올린다
    }
    await submit();
  };

  const next = async () => {
    setMsg("");
    if (!title.trim() && !body.trim()) return setMsg(t("fb_err_title_required"));
    setBusy(true);
    try {
      if (kind === "question" && step === "form") {
        try {
          const r = await askWeldyFirst(`${title.trim()}\n${body.trim()}`.trim(), lang);
          const text = r.reply || (r.key ? t(r.key as "error_network", r.params ?? {}) : "");
          if (text) {
            setWeldy({ text, go: r.go });
            setStep("weldy");
            return;
          }
        } catch {
          // 웰디가 안 되면 바로 다음
        }
      }
      await checkSimilar();
    } finally {
      setBusy(false);
    }
  };

  const kindHint = kind === "bug" ? "fb_hintBug" : kind === "idea" ? "fb_hintIdea" : "fb_hintQuestion";

  if (step === "weldy" && weldy) {
    return (
      <Screen>
        <Card style={{ gap: space.sm }}>
          <View style={styles.weldyHead}>
            <Ionicons name="chatbubble-ellipses-outline" size={20} color={colors.primary} />
            <Text style={styles.weldyTitle}>{t("fb_weldyTitle")}</Text>
          </View>
          <Text style={styles.weldyText}>{weldy.text}</Text>
          {weldy.go ? <AppButton label={t("fb_goThere")} icon="arrow-forward-circle-outline" variant="secondary" onPress={() => router.push(weldy.go as never)} /> : null}
        </Card>
        <Body muted>{t("fb_weldyAsk")}</Body>
        <AppButton label={t("fb_weldySolved")} icon="checkmark-circle-outline" onPress={() => router.back()} />
        <AppButton
          label={t("fb_weldyStill")}
          icon="create-outline"
          variant="secondary"
          loading={busy}
          onPress={async () => {
            setBusy(true);
            try {
              await checkSimilar();
            } finally {
              setBusy(false);
            }
          }}
        />
      </Screen>
    );
  }

  if (step === "similar" && similar) {
    return (
      <Screen>
        <Body>{t(kind === "question" ? "fb_similarQuestion" : "fb_similarIntro")}</Body>
        {similar.faqs.map((f) => {
          const tx = fbText({ title: f.question, body: f.answer, tr: f.tr }, lang, "ko");
          return (
            <Card key={f.id} style={{ gap: space.xs }}>
              <Text style={styles.faqQ}>Q. {tx.title}</Text>
              {tx.body ? <Text style={styles.faqA}>{tx.body}</Text> : null}
              {f.go ? <AppButton label={t("fb_goThere")} icon="arrow-forward-circle-outline" variant="secondary" onPress={() => router.push(f.go as never)} /> : null}
            </Card>
          );
        })}
        {similar.posts.length ? <SectionTitle>{t("fb_similarPosts")}</SectionTitle> : null}
        {similar.posts.map((p) => (
          <PostRow key={p.id} p={p} lang={lang} />
        ))}
        <Body muted>{t("fb_similarHint")}</Body>
        <AppButton label={t("fb_similarDone")} icon="checkmark-circle-outline" onPress={() => router.back()} />
        <AppButton label={t("fb_similarStill")} icon="send-outline" variant="secondary" loading={busy} onPress={submit} />
        {msg ? <Text style={styles.err}>{msg}</Text> : null}
      </Screen>
    );
  }

  return (
    <Screen footer={<AppButton label={t("fb_next")} icon="arrow-forward" loading={busy} onPress={next} />}>
      <Spot id="fbw.kind">
        <Chips
          options={[
            { value: "bug" as FeedbackKind, label: t("fb_kind_bug") },
            { value: "idea" as FeedbackKind, label: t("fb_kind_idea") },
            { value: "question" as FeedbackKind, label: t("fb_kind_question") },
          ]}
          value={kind}
          onChange={setKind}
        />
      </Spot>
      <Body muted>{t(kindHint)}</Body>
      {errText ? (
        <Card style={styles.errCard}>
          <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
          <Text style={styles.errCardText}>{t("fb_fromError", { err: errText })}</Text>
        </Card>
      ) : null}
      <Label>{t("fb_area")}</Label>
      <Chips options={AREAS.map((a) => ({ value: a, label: t(`fb_area_${a}`) }))} value={area} onChange={setArea} />
      <Label>{t("fb_titleLabel")}</Label>
      <TextInput
        value={title}
        onChangeText={setTitle}
        maxLength={120}
        style={styles.input}
        placeholder={t(kind === "bug" ? "fb_titlePhBug" : kind === "idea" ? "fb_titlePhIdea" : "fb_titlePhQuestion")}
        placeholderTextColor={colors.faint}
        accessibilityLabel={t("fb_titleLabel")}
      />
      <Label>{t("fb_bodyLabel")}</Label>
      <TextInput
        value={body}
        onChangeText={setBody}
        maxLength={3000}
        multiline
        style={[styles.input, styles.body]}
        placeholder={t(kind === "bug" ? "fb_bodyPhBug" : kind === "idea" ? "fb_bodyPhIdea" : "fb_bodyPhQuestion")}
        placeholderTextColor={colors.faint}
        textAlignVertical="top"
        accessibilityLabel={t("fb_bodyLabel")}
      />
      {maxPhotos > 0 ? (
        <Spot id="fbw.photo">
          <View style={{ gap: space.sm }}>
            <Label>{t("fb_photos", { n: photos.length, max: maxPhotos })}</Label>
            <Body muted>{t("fb_photoHint")}</Body>
            {photos.length ? (
              <View style={styles.photos}>
                {photos.map((p, i) => (
                  <View key={p.uri} style={styles.photoBox}>
                    <Image source={{ uri: p.uri }} style={styles.photo} contentFit="cover" />
                    <Pressable
                      onPress={() => setPhotos(photos.filter((_, k) => k !== i))}
                      style={styles.photoX}
                      hitSlop={8}
                      accessibilityLabel={t("fb_photoRemove")}
                    >
                      <Ionicons name="close" size={16} color={colors.onPrimary} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            {photos.length < maxPhotos ? <AppButton label={t("fb_addPhoto")} icon="image-outline" variant="secondary" onPress={addPhotos} /> : null}
          </View>
        </Spot>
      ) : null}
      <Pressable onPress={() => setShowInfo(!showInfo)} style={styles.infoHead} accessibilityRole="button" accessibilityState={{ expanded: showInfo }}>
        <Ionicons name="information-circle-outline" size={18} color={colors.muted} />
        <Text style={styles.infoTitle}>{t("fb_infoTitle")}</Text>
        <Ionicons name={showInfo ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
      </Pressable>
      {showInfo ? <InfoLines info={info} /> : null}
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.card, color: colors.text, fontSize: font.body, paddingHorizontal: space.md, paddingVertical: 10 },
  body: { minHeight: 130 },
  photos: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  photoBox: { width: 96, height: 96, borderRadius: radius.sm, overflow: "hidden" },
  photo: { width: "100%", height: "100%" },
  photoX: { position: "absolute", top: 4, right: 4, backgroundColor: colors.overlay, borderRadius: 12, padding: 2 },
  infoHead: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingVertical: space.xs },
  infoTitle: { flex: 1, color: colors.muted, fontSize: font.sub },
  err: { color: colors.danger, fontSize: font.sub },
  errCard: { flexDirection: "row", gap: space.sm, alignItems: "flex-start", borderColor: colors.danger, borderWidth: 1 },
  errCardText: { flex: 1, color: colors.text, fontSize: font.sub },
  weldyHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  weldyTitle: { fontSize: font.body, fontWeight: "700", color: colors.text },
  weldyText: { fontSize: font.body, color: colors.text, lineHeight: 23 },
  faqQ: { fontSize: font.body, fontWeight: "700", color: colors.text },
  faqA: { fontSize: font.sub, color: colors.text, lineHeight: 21 },
});
