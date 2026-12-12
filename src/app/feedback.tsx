import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { PostRow } from "@/components/Feedback";
import { Spot } from "@/components/Guide";
import { AppButton, Body, Card, Chips, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { feedbackErrorKey, getFaqs, getFeedbackList, markFaq, type Faq, type FeedbackBrief, type FeedbackKind, type FeedbackList } from "@/lib/api";
import { fbText, useFeedbackOn } from "@/lib/feedback";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, space } from "@/theme";

type Tab = "bug" | "idea" | "faq";

/** 문의하기 (모든 역할, 관리자가 켜야 보임): [오류 문의] [개선·건의] [자주 묻는 질문] */
export default function FeedbackScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === "idea" ? "idea" : params.tab === "faq" ? "faq" : "bug");
  useRoleGuide("feedback");
  return (
    <Screen>
      <Spot id="fb.tabs">
        <Chips
          options={[
            { value: "bug" as Tab, label: t("fb_tabBug") },
            { value: "idea" as Tab, label: t("fb_tabIdea") },
            { value: "faq" as Tab, label: t("fb_tabFaq") },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Spot>
      {tab === "faq" ? <FaqPart /> : <PostPart kind={tab} key={tab} />}
    </Screen>
  );
}

function OffBanner() {
  const { t } = useTranslation();
  const { user } = useSession();
  if (user?.role !== "admin") return null;
  return (
    <Card style={{ gap: space.sm, borderColor: colors.warning, borderWidth: 1 }}>
      <Body>{t("fb_offAdmin")}</Body>
      <AppButton label={t("fb_setTitle")} icon="settings-outline" variant="secondary" onPress={() => router.push("/manage/feedback")} />
    </Card>
  );
}

function ManageRow({ n, all, onAll }: { n: number; all: boolean; onAll: () => void }) {
  const { t } = useTranslation();
  return (
    <Card style={styles.manage}>
      <Ionicons name="construct-outline" size={18} color={colors.primary} />
      <Text style={styles.manageText}>{n ? t("fb_manageNew", { n }) : t("fb_manageNone")}</Text>
      <Pressable onPress={onAll} hitSlop={8}>
        <Text style={styles.link}>{all ? t("fb_hideOld") : t("fb_showOld")}</Text>
      </Pressable>
      <Pressable onPress={() => router.push("/manage/feedback")} hitSlop={8}>
        <Text style={styles.link}>{t("fb_manageMore")}</Text>
      </Pressable>
    </Card>
  );
}

function PostPart({ kind }: { kind: Exclude<FeedbackKind, "question"> }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const [d, setD] = useState<FeedbackList | null>(null);
  const st = useFeedbackOn(true);
  const off = !!st && !st.on;
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    getFeedbackList(kind, all)
      .then(setD)
      .catch((e) => setErr(t(feedbackErrorKey(e) as "error_network")));
  }, [kind, all, t]);
  useFocusEffect(load);
  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  const lang = i18n.language;
  const openIds = new Set(d.open.map((p) => p.id));
  const mineOnly = d.mine.filter((p) => !openIds.has(p.id) && !d.recent.some((r) => r.id === p.id));
  return (
    <>
      {off ? <OffBanner /> : null}
      <Body muted>{t(kind === "bug" ? "fb_introBug" : "fb_introIdea")}</Body>
      <Spot id="fb.write">
        <AppButton
          label={t(kind === "bug" ? "fb_writeBug" : "fb_writeIdea")}
          icon="create-outline"
          onPress={() => router.push({ pathname: "/feedback-write", params: { kind } })}
        />
      </Spot>
      {d.manage ? <ManageRow n={d.new} all={all} onAll={() => setAll(!all)} /> : null}
      <SectionTitle>{t(kind === "bug" ? "fb_topBug" : "fb_topIdea")}</SectionTitle>
      <Spot id="fb.list">
        <View style={{ gap: space.sm }}>
          {d.open.length ? (
            d.open.map((p) => <PostRow key={p.id} p={p} lang={lang} />)
          ) : (
            <Body muted>{t(kind === "bug" ? "fb_emptyBug" : "fb_emptyIdea")}</Body>
          )}
        </View>
      </Spot>
      {d.recent.length ? (
        <>
          <SectionTitle>{t(kind === "bug" ? "fb_recentBug" : "fb_recentIdea")}</SectionTitle>
          {d.recent.map((p) => (
            <PostRow key={p.id} p={p} lang={lang} />
          ))}
        </>
      ) : null}
      {mineOnly.length ? (
        <>
          <SectionTitle>{t("fb_myPosts")}</SectionTitle>
          {mineOnly.map((p) => (
            <PostRow key={p.id} p={p} lang={lang} />
          ))}
        </>
      ) : null}
    </>
  );
}

function FaqPart() {
  const { t, i18n } = useTranslation();
  const [d, setD] = useState<{ items: Faq[]; questions: FeedbackBrief[]; manage: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string>("");
  const load = useCallback(() => {
    setErr("");
    getFaqs()
      .then(setD)
      .catch((e) => setErr(t(feedbackErrorKey(e) as "error_network")));
  }, [t]);
  useFocusEffect(load);
  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  const lang = i18n.language;
  const patch = (id: string, x: Partial<Faq>) => setD({ ...d, items: d.items.map((f) => (f.id === id ? { ...f, ...x } : f)) });
  const mark = async (f: Faq, kind: "same" | "helpful") => {
    try {
      const r = await markFaq(f.id, kind);
      patch(f.id, kind === "same" ? { same: r.on, asked: r.asked, helpful: r.helpful } : { was_helpful: r.on, asked: r.asked, helpful: r.helpful });
    } catch {
      // 다시 누르면 됨
    }
  };
  return (
    <>
      <Body muted>{t("fb_introFaq")}</Body>
      <Spot id="fb.ask">
        <AppButton label={t("fb_writeQuestion")} icon="help-circle-outline" onPress={() => router.push({ pathname: "/feedback-write", params: { kind: "question" } })} />
      </Spot>
      {d.manage ? (
        <ListRow icon="add-circle-outline" title={t("fb_faqNew")} desc={t("fb_faqNewDesc")} onPress={() => router.push("/feedback-faq")} />
      ) : null}
      <SectionTitle>{t("fb_faqTitle")}</SectionTitle>
      <Spot id="fb.faq">
        <View style={{ gap: space.sm }}>
          {d.items.length ? (
            d.items.map((f) => {
              const tx = fbText({ title: f.question, body: f.answer, tr: f.tr }, lang, "ko");
              const on = open === f.id;
              return (
                <Card key={f.id} style={{ gap: space.sm }}>
                  <Pressable onPress={() => setOpen(on ? "" : f.id)} style={styles.faqHead} accessibilityRole="button" accessibilityState={{ expanded: on }}>
                    <Text style={styles.q}>Q</Text>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.faqQ}>{tx.title}</Text>
                      <Text style={styles.asked}>
                        {t("fb_asked", { n: f.asked })}
                        {f.hidden ? ` · ${t("fb_faqHidden")}` : ""}
                      </Text>
                    </View>
                    <Ionicons name={on ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
                  </Pressable>
                  {on ? (
                    <>
                      <Text style={styles.faqA}>{tx.body || t("fb_noAnswerYet")}</Text>
                      {f.go ? (
                        <AppButton label={t("fb_goThere")} icon="arrow-forward-circle-outline" variant="secondary" onPress={() => router.push(f.go as never)} />
                      ) : null}
                      <View style={styles.faqBtns}>
                        <Pressable onPress={() => mark(f, "same")} style={[styles.pill, f.same && styles.pillOn]} accessibilityState={{ selected: f.same }}>
                          <Text style={[styles.pillText, f.same && styles.pillTextOn]}>{t("fb_faqSame")}</Text>
                        </Pressable>
                        <Pressable onPress={() => mark(f, "helpful")} style={[styles.pill, f.was_helpful && styles.pillOn]} accessibilityState={{ selected: f.was_helpful }}>
                          <Text style={[styles.pillText, f.was_helpful && styles.pillTextOn]}>{t("fb_faqHelpful", { n: f.helpful })}</Text>
                        </Pressable>
                      </View>
                      {d.manage ? (
                        <Pressable onPress={() => router.push({ pathname: "/feedback-faq", params: { id: f.id } })} hitSlop={8}>
                          <Text style={styles.link}>{t("fb_faqEdit")}</Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : null}
                </Card>
              );
            })
          ) : (
            <Body muted>{t("fb_faqEmpty")}</Body>
          )}
        </View>
      </Spot>
      {d.questions.length ? (
        <>
          <SectionTitle>{d.manage ? t("fb_waitingQuestions") : t("fb_myQuestions")}</SectionTitle>
          {d.questions.map((p) => (
            <PostRow key={p.id} p={p} lang={lang} />
          ))}
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  manage: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  manageText: { flex: 1, color: colors.text, fontSize: font.sub },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  faqHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  q: { fontSize: 20, fontWeight: "800", color: colors.primary, width: 22 },
  faqQ: { fontSize: font.body, fontWeight: "700", color: colors.text },
  asked: { fontSize: font.min, color: colors.muted },
  faqA: { fontSize: font.body, color: colors.text, lineHeight: 23 },
  faqBtns: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  pill: { borderWidth: 1, borderColor: colors.primary, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6 },
  pillOn: { backgroundColor: colors.primary },
  pillText: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  pillTextOn: { color: colors.onPrimary },
});

