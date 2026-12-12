import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { InfoLines, STATUS_PICK, StatusBadge, StatusSteps, kindIcon, statusLabel, voteLabel } from "@/components/Feedback";
import { Spot } from "@/components/Guide";
import { AppButton, Body, Card, Chips, DangerZone, ErrorRetry, Label, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { ZoomImage } from "@/components/ZoomImage";
import {
  deleteFeedback,
  feedbackErrorKey,
  getFeedback,
  mergeFeedback,
  setFeedbackStatus,
  voteFeedback,
  type FeedbackComment,
  type FeedbackFull,
  type FeedbackStatus,
} from "@/lib/api";
import { fbText } from "@/lib/feedback";
import { useRoleGuide } from "@/lib/guide";
import { GAME_BUILD } from "@/game/build";
import { colors, font, radius, space } from "@/theme";

type CKind = "answer" | "fixed" | "setting";

/** 문의 글 하나: 상태 진행, 같은 문제 수, 내용(번역+원문), 스크린샷·자동 정보(쓴 사람·관리하는 사람), 답·고친 내용 댓글.
 *  관리하는 사람: 상태 바꾸기·답 달기(고친 내용·설정 문제였어요)·합치기·자주 묻는 질문으로·공지로 만들기·지우기 */
export default function FeedbackViewScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { id, made } = useLocalSearchParams<{ id: string; made?: string }>();
  const [d, setD] = useState<FeedbackFull | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [orig, setOrig] = useState(false);
  const [zoom, setZoom] = useState("");
  const [showInfo, setShowInfo] = useState(false);
  useRoleGuide("feedbackView", !!d);

  const load = useCallback(() => {
    setErr("");
    getFeedback(String(id))
      .then(setD)
      .catch((e) => setErr(t(feedbackErrorKey(e) as "error_network")));
  }, [id, t]);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  const tx = fbText(d, lang);
  const showOrig = d.lang !== lang;
  const fixedDone = (d.status === "fixed" || d.status === "done") && !!d.fixed_in;

  const vote = async () => {
    setMsg("");
    try {
      const r = await voteFeedback(d.id);
      setD({ ...d, ...r });
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };
  const remove = async () => {
    try {
      await deleteFeedback(d.id);
      router.back();
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen>
      {made ? (
        <Card style={styles.madeCard}>
          <Ionicons name="checkmark-circle" size={22} color={colors.success} />
          <Text style={styles.madeText}>{t("fb_made")}</Text>
        </Card>
      ) : null}
      {d.merged_into ? (
        <Card style={{ gap: space.xs }}>
          <Body>{t("fb_mergedInto", { no: d.merged_no ?? "" })}</Body>
          <AppButton label={t("fb_openMerged")} variant="secondary" onPress={() => router.replace({ pathname: "/feedback-view", params: { id: d.merged_into! } })} />
        </Card>
      ) : null}
      <Card style={{ gap: space.sm }}>
        <View style={styles.head}>
          <Ionicons name={kindIcon(d.kind)} size={18} color={colors.primary} />
          <Text style={styles.headText}>
            {d.no ? `#${d.no} · ` : ""}
            {t(`fb_kind_${d.kind}`)} · {t(`fb_area_${d.area}`)}
          </Text>
          <StatusBadge kind={d.kind} status={d.status} />
        </View>
        <Text style={styles.title}>{tx.title}</Text>
        {tx.body ? <Text style={styles.body}>{tx.body}</Text> : null}
        {showOrig && !tx.translated ? <Body muted>{t("fb_translating")}</Body> : null}
        {showOrig ? (
          <Pressable onPress={() => setOrig(!orig)} style={styles.origHead}>
            <Text style={styles.origLabel}>{t("fb_original")}</Text>
            <Ionicons name={orig ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
          </Pressable>
        ) : null}
        {showOrig && orig ? (
          <View style={styles.orig}>
            <Text style={styles.origTitle}>{d.title}</Text>
            {d.body ? <Text style={styles.origBody}>{d.body}</Text> : null}
          </View>
        ) : null}
      </Card>

      <Spot id="fbv.steps">
        <Card>
          <StatusSteps kind={d.kind} status={d.status} />
        </Card>
      </Spot>

      {fixedDone ? (
        <Card style={styles.fixedCard}>
          <Text style={styles.fixedText}>{t("fb_fixedIn", { v: d.fixed_in })}</Text>
          <Text style={styles.fixedSub}>{t("fb_myVersion", { v: GAME_BUILD })}</Text>
          <Text style={styles.fixedSub}>{t("fb_fixedHow")}</Text>
          <AppButton label={t("fb_checkUpdate")} icon="refresh-outline" variant="secondary" onPress={() => router.push("/settings")} />
        </Card>
      ) : null}

      <Spot id="fbv.vote">
        {d.mine ? (
          <Card>
            <Body>{t(d.kind === "bug" ? "fb_mineVotesBug" : "fb_mineVotes", { n: Math.max(0, d.votes - 1) })}</Body>
          </Card>
        ) : (
          <AppButton
            label={`${t(voteLabel(d.kind))} · ${t("fb_peopleN", { n: d.votes })}`}
            icon={d.voted ? "hand-left" : "hand-left-outline"}
            variant={d.voted ? "primary" : "secondary"}
            onPress={vote}
          />
        )}
      </Spot>

      {d.photo_urls?.length ? (
        <View style={styles.photos}>
          {d.photo_urls.map((u) => (
            <Pressable key={u} onPress={() => setZoom(u)} style={styles.photoBox} accessibilityLabel={t("fb_photo")}>
              <Image source={{ uri: u }} style={styles.photo} contentFit="cover" />
            </Pressable>
          ))}
        </View>
      ) : null}
      {d.photos_gone ? <Body muted>{t("fb_photosGone")}</Body> : null}
      {d.info ? (
        <>
          <Pressable onPress={() => setShowInfo(!showInfo)} style={styles.origHead} accessibilityRole="button" accessibilityState={{ expanded: showInfo }}>
            <Text style={styles.origLabel}>{t("fb_infoTitle")}</Text>
            <Ionicons name={showInfo ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
          </Pressable>
          {showInfo ? <InfoLines info={d.info} /> : null}
        </>
      ) : null}

      <SectionTitle>{t("fb_comments")}</SectionTitle>
      <Spot id="fbv.comments">
        <View style={{ gap: space.sm }}>
          {d.comments.length ? (
            d.comments.map((c) => <CommentRow key={c.id} c={c} d={d} lang={lang} />)
          ) : (
            <Body muted>{t("fb_noComments")}</Body>
          )}
        </View>
      </Spot>

      {d.can_manage ? <ManagePanel d={d} onSaved={setD} /> : null}

      {msg ? <Text style={styles.err}>{msg}</Text> : null}
      {d.can_delete ? (
        <DangerZone>
          <AppButton label={t("fb_delete")} icon="trash-outline" variant="danger" onPress={remove} />
        </DangerZone>
      ) : null}
      <ZoomImage uri={zoom} visible={!!zoom} onClose={() => setZoom("")} />
    </Screen>
  );
}

function CommentRow({ c, d, lang }: { c: FeedbackComment; d: FeedbackFull; lang: string }) {
  const { t } = useTranslation();
  const [orig, setOrig] = useState(false);
  const when = new Date(c.created_at);
  const whenText = `${when.getMonth() + 1}.${when.getDate()} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  if (c.kind === "status" || c.kind === "merged") {
    return (
      <View style={styles.sysLine}>
        <Ionicons name={c.kind === "merged" ? "git-merge-outline" : "swap-horizontal-outline"} size={14} color={colors.muted} />
        <Text style={styles.sysText}>
          {c.kind === "merged"
            ? t("fb_cMerged", { no: c.body })
            : t("fb_cStatus", { s: statusLabel(t as (k: string) => string, d.kind, (c.body || d.status) as FeedbackStatus) })}
          {` · ${whenText}`}
        </Text>
      </View>
    );
  }
  const tx = fbText({ body: c.body, tr: c.tr }, lang, "ko");
  const label = c.kind === "fixed" ? "fb_cFixed" : c.kind === "setting" ? "fb_cSetting" : "fb_cAnswer";
  const icon = c.kind === "fixed" ? "construct-outline" : c.kind === "setting" ? "settings-outline" : "chatbubble-ellipses-outline";
  return (
    <Card style={{ gap: space.xs, borderLeftWidth: 4, borderLeftColor: c.kind === "fixed" ? colors.success : colors.primary }}>
      <View style={styles.head}>
        <Ionicons name={icon} size={16} color={colors.primary} />
        <Text style={styles.cLabel}>{t(label)}</Text>
        <Text style={styles.cWhen}>{[c.by, whenText].filter(Boolean).join(" · ")}</Text>
      </View>
      <Text style={styles.body}>{tx.body}</Text>
      {c.go ? <AppButton label={t("fb_goSetting")} icon="arrow-forward-circle-outline" variant="secondary" onPress={() => router.push(c.go as never)} /> : null}
      {lang !== "ko" ? (
        <Pressable onPress={() => setOrig(!orig)} hitSlop={6}>
          <Text style={styles.origLabel}>{orig ? c.body : t("fb_original")}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

function ManagePanel({ d, onSaved }: { d: FeedbackFull; onSaved: (d: FeedbackFull) => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<FeedbackStatus>(d.status);
  const [ckind, setCkind] = useState<CKind>(d.kind === "bug" ? "fixed" : "answer");
  const [comment, setComment] = useState("");
  const [go, setGo] = useState("/settings");
  const [fixedIn, setFixedIn] = useState(d.fixed_in || GAME_BUILD);
  const [into, setInto] = useState("");
  const [msg, setMsg] = useState("");

  const save = async () => {
    setMsg("");
    try {
      const r = await setFeedbackStatus(d.id, {
        status,
        comment: comment.trim(),
        comment_kind: ckind,
        go: ckind === "setting" ? go.trim() : "",
        fixed_in: status === "fixed" || status === "done" ? fixedIn.trim() : "",
      });
      setComment("");
      onSaved(r);
      setMsg(t("fb_saved"));
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };
  const merge = async () => {
    setMsg("");
    const n = parseInt(into.replace("#", ""), 10);
    if (!n) return setMsg(t("fb_err_bad_merge"));
    try {
      const r = await mergeFeedback(d.id, n);
      router.replace({ pathname: "/feedback-view", params: { id: r.into } });
    } catch (e) {
      setMsg(t(feedbackErrorKey(e) as "error_network"));
    }
  };
  // 많이 겪는 문제를 공지로 (공지 쓰기 화면에 제목·내용을 채워서)
  const toNotice = () =>
    router.push({
      pathname: "/notice-edit",
      params: { title: t("fb_noticeTitle", { title: d.title }), body: t("fb_noticeBody", { title: d.title, n: d.votes }) },
    });

  return (
    <Spot id="fbv.manage">
      <Card style={{ gap: space.sm, borderColor: colors.primary, borderWidth: 1 }}>
        <Text style={styles.manageTitle}>{t("fb_manageTitle")}</Text>
        {d.author ? <Body muted>{t("fb_author", { name: d.author.name, role: t(`role_${d.author.role}`), n: d.voters ?? 0 })}</Body> : null}
        {d.merged?.length ? <Body muted>{t("fb_hasMerged", { list: d.merged.map((m) => `#${m.no}`).join(", ") })}</Body> : null}
        <Label>{t("fb_statusLabel")}</Label>
        <Chips options={STATUS_PICK[d.kind].map((s) => ({ value: s, label: statusLabel(t as (k: string) => string, d.kind, s) }))} value={status} onChange={setStatus} />
        <Label>{t("fb_commentLabel")}</Label>
        <Chips
          options={[
            { value: "answer" as CKind, label: t("fb_cAnswer") },
            { value: "fixed" as CKind, label: t("fb_cFixed") },
            { value: "setting" as CKind, label: t("fb_cSetting") },
          ]}
          value={ckind}
          onChange={setCkind}
        />
        <TextInput
          value={comment}
          onChangeText={setComment}
          multiline
          maxLength={2000}
          style={[styles.input, { minHeight: 90 }]}
          placeholder={t(ckind === "fixed" ? "fb_cPhFixed" : ckind === "setting" ? "fb_cPhSetting" : "fb_cPhAnswer")}
          placeholderTextColor={colors.faint}
          textAlignVertical="top"
          accessibilityLabel={t("fb_commentLabel")}
        />
        {ckind === "setting" ? (
          <>
            <Label>{t("fb_goLabel")}</Label>
            <TextInput value={go} onChangeText={setGo} autoCapitalize="none" style={styles.input} accessibilityLabel={t("fb_goLabel")} />
            <Text style={styles.hint}>{t("fb_goHint")}</Text>
          </>
        ) : null}
        {status === "fixed" || status === "done" ? (
          <>
            <Label>{t("fb_fixedInLabel")}</Label>
            <TextInput value={fixedIn} onChangeText={setFixedIn} autoCapitalize="none" style={styles.input} accessibilityLabel={t("fb_fixedInLabel")} />
            <Text style={styles.hint}>{t("fb_fixedInHint")}</Text>
          </>
        ) : null}
        <AppButton label={t("fb_saveStatus")} icon="send-outline" onPress={save} />
        <Text style={styles.hint}>{t("fb_saveHint")}</Text>

        <Label>{t("fb_mergeLabel")}</Label>
        <View style={styles.mergeRow}>
          <TextInput value={into} onChangeText={setInto} keyboardType="number-pad" placeholder="#12" placeholderTextColor={colors.faint} style={[styles.input, { flex: 1 }]} accessibilityLabel={t("fb_mergeLabel")} />
          <AppButton label={t("fb_merge")} icon="git-merge-outline" variant="secondary" onPress={merge} />
        </View>
        <Text style={styles.hint}>{t("fb_mergeHint")}</Text>
        <AppButton
          label={d.faq_id ? t("fb_faqLinked") : t("fb_toFaq")}
          icon="help-circle-outline"
          variant="secondary"
          onPress={() => router.push({ pathname: "/feedback-faq", params: d.faq_id ? { id: d.faq_id } : { from: d.id } })}
        />
        <AppButton label={t("fb_toNotice")} icon="megaphone-outline" variant="secondary" onPress={toNotice} />
        <Text style={styles.hint}>{t("fb_toNoticeHint")}</Text>
        {msg ? <Text style={msg === t("fb_saved") ? styles.ok : styles.err}>{msg}</Text> : null}
      </Card>
    </Spot>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  headText: { flex: 1, fontSize: font.sub, color: colors.muted },
  title: { fontSize: font.title, fontWeight: "800", color: colors.text },
  body: { fontSize: font.body, color: colors.text, lineHeight: 23 },
  origHead: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingVertical: space.xs },
  origLabel: { color: colors.muted, fontSize: font.sub },
  orig: { backgroundColor: colors.cardAlt, borderRadius: radius.sm, padding: space.md, gap: space.xs },
  origTitle: { fontWeight: "700", color: colors.text, fontSize: font.sub },
  origBody: { color: colors.text, fontSize: font.sub },
  madeCard: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.successDim },
  madeText: { flex: 1, color: colors.text, fontSize: font.sub },
  fixedCard: { gap: space.xs, backgroundColor: colors.successDim },
  fixedText: { fontSize: font.body, fontWeight: "800", color: colors.success },
  fixedSub: { fontSize: font.sub, color: colors.text },
  photos: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  photoBox: { width: 104, height: 104, borderRadius: radius.sm, overflow: "hidden" },
  photo: { width: "100%", height: "100%" },
  sysLine: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.sm },
  sysText: { color: colors.muted, fontSize: font.min },
  cLabel: { fontWeight: "700", color: colors.text, fontSize: font.sub },
  cWhen: { flex: 1, textAlign: "right", color: colors.faint, fontSize: font.min },
  manageTitle: { fontSize: font.body, fontWeight: "800", color: colors.primaryText },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.card, color: colors.text, fontSize: font.body, paddingHorizontal: space.md, paddingVertical: 8 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  mergeRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  err: { color: colors.danger, fontSize: font.sub },
  ok: { color: colors.success, fontSize: font.sub },
});
