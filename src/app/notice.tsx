import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { Badge, trText } from "@/components/Notice";
import { readAloud } from "@/components/Safety";
import { AppButton, Body, Card, DangerZone, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { ZoomImage } from "@/components/ZoomImage";
import { ackNotice, deleteNotice, getNotice, noticeErrorKey, remindNotice, type NoticeFull } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** 공지 하나: 자기 언어로 크게 + 한국어 원문, 사진·PDF, 소리로 읽기, 중요 공지 [확인했어요], 쓴 사람은 읽은 사람 현황 */
export default function NoticeScreen() {
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<NoticeFull | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [zoom, setZoom] = useState("");
  const [orig, setOrig] = useState(false);
  useRoleGuide("notice", !!d);

  const load = useCallback(() => {
    setErr("");
    getNotice(String(id))
      .then(setD)
      .catch((e) => setErr(t(noticeErrorKey(e) as "error_network")));
  }, [id, t]);
  useFocusEffect(load);
  useEffect(() => () => void Speech.stop(), []);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  const lang = i18n.language;
  const tx = trText(d, lang);
  const showKo = lang !== "ko";
  const when = new Date(d.publish_at);
  const whenText = `${when.getFullYear()}.${when.getMonth() + 1}.${when.getDate()} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  const target =
    d.scope === "courses" ? d.courses.map((c) => c.name).join(", ") : t(`nb_scope_${d.scope}`);

  const ack = async () => {
    try {
      await ackNotice(d.id);
      load();
    } catch (e) {
      setMsg(t(noticeErrorKey(e) as "error_network"));
    }
  };
  const remind = async () => {
    try {
      const r = await remindNotice(d.id);
      setMsg(t("nb_remindSent", { n: r.sent }));
    } catch (e) {
      setMsg(t(noticeErrorKey(e) as "error_network"));
    }
  };
  const remove = async () => {
    try {
      await deleteNotice(d.id);
      router.back();
    } catch (e) {
      setMsg(t(noticeErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen>
      <Card style={{ gap: space.sm }}>
        <View style={styles.badges}>
          {d.pinned ? <Badge icon="pin" text={t("nb_pinned")} color={colors.primaryText} /> : null}
          {d.important ? <Badge icon="alert-circle" text={t("nb_important")} color={colors.danger} /> : null}
        </View>
        <Text style={styles.title}>{tx.title}</Text>
        <Text style={styles.meta}>{[whenText, d.author, target].filter(Boolean).join(" · ")}</Text>
        {d.ends_on ? <Text style={styles.meta}>{t("nb_endsOn", { day: d.ends_on })}</Text> : null}
        {tx.body ? <Text style={styles.body}>{tx.body}</Text> : null}
        {showKo && !tx.translated ? <Body muted>{t("nb_translating")}</Body> : null}
        <Spot id="nb.read">
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("nb_readAloud")} icon="volume-high-outline" variant="secondary" onPress={() => readAloud(`${tx.title}. ${tx.body}`, lang)} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton
                label={t("nb_askWeldy")}
                icon="chatbubble-ellipses-outline"
                variant="secondary"
                onPress={() => router.push({ pathname: "/tutor", params: { ask: t("nb_askText", { title: tx.title }) } })}
              />
            </View>
          </View>
        </Spot>
        {showKo ? (
          <Pressable onPress={() => setOrig(!orig)} style={styles.origHead}>
            <Text style={styles.origLabel}>{t("nb_original")}</Text>
            <Ionicons name={orig ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
          </Pressable>
        ) : null}
        {showKo && orig ? (
          <View style={styles.orig}>
            <Text style={styles.origTitle}>{d.title}</Text>
            {d.body ? <Text style={styles.origBody}>{d.body}</Text> : null}
          </View>
        ) : null}
      </Card>

      {d.photo_urls.length ? (
        <View style={styles.photos}>
          {d.photo_urls.map((u) => (
            <Pressable key={u} onPress={() => setZoom(u)} style={styles.photoBox} accessibilityLabel={t("nb_photo")}>
              <Image source={{ uri: u }} style={styles.photo} contentFit="cover" />
            </Pressable>
          ))}
        </View>
      ) : null}
      {d.file ? (
        <AppButton label={t("nb_openFile", { name: d.file.name })} icon="document-attach-outline" variant="secondary" onPress={() => Linking.openURL(d.file!.url)} />
      ) : null}

      {d.important && (d.acked || d.unread) ? (
        d.acked ? (
          <Card style={styles.ackedCard}>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            <Text style={styles.ackedText}>{t("nb_ackedDone")}</Text>
          </Card>
        ) : (
          <Spot id="nb.ack">
            <AppButton label={t("nb_ackBtn")} icon="checkmark-done-outline" onPress={ack} />
          </Spot>
        )
      ) : null}

      {d.can_status && d.status ? (
        <>
          <SectionTitle>{t("nb_statusTitle")}</SectionTitle>
          <Spot id="nb.status">
            <Card style={{ gap: space.sm }}>
              <Text style={styles.big}>
                {d.status.by === "ack"
                  ? t("nb_statusAck", { n: d.status.acked, total: d.status.total })
                  : t("nb_statusSeen", { n: d.status.seen, total: d.status.total })}
              </Text>
              {d.status.by === "ack" ? <Body muted>{t("nb_statusSeenToo", { n: d.status.seen })}</Body> : null}
              {d.status.left.length ? (
                <>
                  <Text style={styles.leftLabel}>{d.status.by === "ack" ? t("nb_leftAck") : t("nb_leftSeen")}</Text>
                  <Text style={styles.leftNames}>{d.status.left.join(", ")}</Text>
                  {d.published ? <AppButton label={t("nb_remind", { n: d.status.left.length })} icon="notifications-outline" variant="secondary" onPress={remind} /> : null}
                </>
              ) : (
                <Text style={styles.ok}>{t("nb_allDone")}</Text>
              )}
            </Card>
          </Spot>
        </>
      ) : null}
      {msg ? <Body muted>{msg}</Body> : null}

      {d.can_edit ? (
        <>
          <AppButton label={t("nb_edit")} icon="create-outline" variant="secondary" onPress={() => router.push({ pathname: "/notice-edit", params: { id: d.id } })} />
          <DangerZone>
            <AppButton label={t("nb_delete")} icon="trash-outline" variant="danger" onPress={remove} />
          </DangerZone>
        </>
      ) : null}
      <ZoomImage uri={zoom} visible={!!zoom} onClose={() => setZoom("")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  title: { color: colors.text, fontSize: font.hero, fontWeight: "800", lineHeight: 32 },
  meta: { color: colors.muted, fontSize: font.sub },
  body: { color: colors.text, fontSize: font.title, lineHeight: 28 },
  row: { flexDirection: "row", gap: space.sm },
  origHead: { flexDirection: "row", alignItems: "center", gap: 4, paddingTop: space.xs },
  origLabel: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  orig: { backgroundColor: colors.cardAlt, borderRadius: radius.sm, padding: space.sm, gap: 4 },
  origTitle: { color: colors.text, fontSize: font.sub, fontWeight: "700" },
  origBody: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
  photos: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  photoBox: { width: "48%", aspectRatio: 4 / 3, borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.cardAlt },
  photo: { width: "100%", height: "100%" },
  ackedCard: { flexDirection: "row", alignItems: "center", gap: space.sm },
  ackedText: { color: colors.success, fontSize: font.body, fontWeight: "700" },
  big: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  leftLabel: { color: colors.warning, fontSize: font.sub, fontWeight: "700" },
  leftNames: { color: colors.text, fontSize: font.sub, lineHeight: 20 },
  ok: { color: colors.success, fontSize: font.body, fontWeight: "700" },
});
