/** 보낼 사진함 목록 (약한 와이파이 대비, 박사 승인 2026-12-06)
 * 인터넷이 약해서 보관한 사진들: 작은 사진·찍은 시각·상태(기다림/올리는 중/분석 끝/문제 있음), [지금 보내기] [지우기]. */
import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import type { TFunction } from "i18next";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, EmptyView, Screen } from "@/components/ui";
import { assessErrorKey, shortTime } from "@/lib/assess";
import { isOld, pendingOf, removeFromOutbox, retryOutbox, runOutbox, useOutbox, useOutboxRun, webPhotoUrl, type OutboxItem, type OutboxRun } from "@/lib/outbox";
import { colors, font, radius, space } from "@/theme";

export default function OutboxScreen() {
  const { t } = useTranslation();
  const list = useOutbox();
  const pending = pendingOf(list);
  const ordered = [...pending, ...list.filter((x) => x.state === "done").reverse()];
  const run = useOutboxRun();
  // [지금 보내기]를 누른 뒤에만 "지금 하는 일"을 보여 준다 (자동으로 보낼 때는 각 사진의 상태로 충분)
  const [pressed, setPressed] = useState(false);
  const runText = pressed ? runLine(t, run) : null;

  return (
    <Screen>
      <Body muted>{t("ob_intro")}</Body>
      {Platform.OS === "web" ? <Text style={styles.hint}>{t("ob_webNote")}</Text> : null}
      {pending.length ? (
        <AppButton
          label={t("ob_sendNow", { n: pending.length })}
          icon="cloud-upload-outline"
          onPress={() => {
            setPressed(true);
            void (pending.some((x) => x.state === "problem") ? retryOutbox() : runOutbox(true));
          }}
        />
      ) : null}
      {runText ? (
        <View style={styles.runRow} accessibilityLiveRegion="polite">
          <Ionicons name={runText.icon} size={16} color={runText.color} />
          <Text style={[styles.runText, { color: runText.color }]}>{runText.text}</Text>
        </View>
      ) : null}
      {!ordered.length ? <EmptyView icon="cloud-done-outline" text={t("ob_empty")} /> : null}
      {ordered.map((x) => (
        <Row key={x.id} x={x} />
      ))}
    </Screen>
  );
}

/** [지금 보내기]를 누른 뒤 보여 줄 "지금 하는 일" 한 줄 */
function runLine(t: TFunction, r: OutboxRun): { text: string; icon: "sync-outline" | "cloud-offline-outline" | "checkmark-circle-outline" | "time-outline" | "log-in-outline"; color: string } | null {
  switch (r.phase) {
    case "waking":
      return { text: t("ob_runWaking"), icon: "sync-outline", color: colors.primaryText };
    case "sending":
      return { text: t("ob_runSending", { n: r.n, total: r.total }), icon: "sync-outline", color: colors.primaryText };
    case "restart":
      return { text: t("ob_runRestart"), icon: "sync-outline", color: colors.primaryText };
    case "offline":
      return { text: t("ob_runOffline"), icon: "cloud-offline-outline", color: colors.warning };
    case "later":
      return { text: t("ob_runLater"), icon: "time-outline", color: colors.warning };
    case "login":
      return { text: t("ob_runLogin"), icon: "log-in-outline", color: colors.warning };
    case "done":
      return { text: t("ob_runDone"), icon: "checkmark-circle-outline", color: colors.success };
    default:
      return null;
  }
}

function Row({ x }: { x: OutboxItem }) {
  const { t } = useTranslation();
  const [uri, setUri] = useState<string | null>(x.uri ?? null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "web" || x.state === "done") return;
    let url: string | null = null;
    void webPhotoUrl(x.id, "front").then((u) => {
      url = u;
      setUri(u);
    });
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [x.id, x.state]);

  const old = isOld(x);
  const [label, color, icon] =
    x.state === "done"
      ? [t("ob_stDone"), colors.success, "checkmark-circle" as const]
      : x.state === "sending"
        ? [t("ob_stSending"), colors.primaryText, "cloud-upload-outline" as const]
        : x.state === "problem"
          ? [t("ob_stProblem"), colors.danger, "alert-circle-outline" as const]
          : [t("ob_stWait"), colors.warning, "time-outline" as const];
  const info = [x.info.process, x.info.position, x.info.material, x.info.work_type === "pipe" && x.info.pipe_od_mm ? `OD ${x.info.pipe_od_mm}` : ""]
    .filter(Boolean)
    .join(" · ");
  const why = x.error ? problemText(t, x.error) : "";

  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.row}>
        {x.state !== "done" && uri ? (
          <Image source={{ uri }} style={styles.thumb} contentFit="cover" />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <Ionicons name={x.state === "done" ? "image-outline" : "camera-outline"} size={22} color={colors.faint} />
          </View>
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.status}>
            <Ionicons name={icon} size={16} color={color} />
            <Text style={[styles.statusText, { color }]}>{label}</Text>
            {x.has_back ? <Text style={styles.small}>· {t("ob_withBack")}</Text> : null}
          </View>
          <Text style={styles.small}>{t("ob_taken", { at: shortTime(x.taken_at) })}</Text>
          <Text style={styles.small}>{info}</Text>
          {x.eval_name || x.info.eval_id ? (
            <Text style={styles.small}>
              {t("ob_eval", { name: x.eval_name ?? "" })}
              {x.info.specimen_no ? ` · ${t("as_specimenN", { n: x.info.specimen_no })}` : ""}
            </Text>
          ) : null}
          {old ? <Text style={[styles.small, { color: colors.warning }]}>{t("ob_old")}</Text> : null}
          {why ? <Text style={[styles.small, { color: colors.danger }]}>{why}</Text> : null}
        </View>
      </View>
      <View style={styles.btns}>
        {x.state === "done" && x.result_id ? (
          <View style={{ flex: 1 }}>
            <AppButton label={t("ob_seeResult")} icon="document-text-outline" onPress={() => router.push({ pathname: "/result/[id]", params: { id: x.result_id! } })} />
          </View>
        ) : null}
        {x.state === "problem" ? (
          <View style={{ flex: 1 }}>
            <AppButton label={t("ob_retry")} icon="refresh-outline" variant="secondary" onPress={() => retryOutbox(x.id)} />
          </View>
        ) : null}
        {x.state !== "sending" ? (
          confirm ? (
            <View style={{ flex: 1 }}>
              <AppButton label={t(x.state === "done" ? "ob_hideSure" : "ob_deleteSure")} icon="trash-outline" variant="danger" onPress={() => removeFromOutbox(x.id)} />
            </View>
          ) : (
            <Pressable onPress={() => setConfirm(true)} style={styles.del} hitSlop={8} accessibilityRole="button">
              <Text style={styles.delText}>{t(x.state === "done" ? "ob_hide" : "ob_delete")}</Text>
            </Pressable>
          )
        ) : null}
      </View>
    </Card>
  );
}

function problemText(t: TFunction, code: string) {
  if (code === "photo_missing") return t("ob_errMissing");
  const k = assessErrorKey(code);
  return k === "error_network" ? t("ob_errServer", { code }) : t(k);
}

const styles = StyleSheet.create({
  hint: { fontSize: font.min, color: colors.muted },
  runRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  runText: { fontSize: font.sub, fontWeight: "600", flexShrink: 1 },
  row: { flexDirection: "row", gap: space.md },
  thumb: { width: 72, height: 72, borderRadius: radius.sm, backgroundColor: colors.cardAlt },
  thumbEmpty: { alignItems: "center", justifyContent: "center" },
  status: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
  statusText: { fontSize: font.sub, fontWeight: "700" },
  small: { fontSize: font.min, color: colors.muted },
  btns: { flexDirection: "row", gap: space.sm, alignItems: "center", justifyContent: "flex-end" },
  del: { paddingHorizontal: space.sm, paddingVertical: 6 },
  delText: { fontSize: font.sub, color: colors.danger, fontWeight: "600" },
});
