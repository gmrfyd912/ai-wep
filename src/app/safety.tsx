import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { dutyNext, hhmm, itemLabel, RoomLine } from "@/components/Safety";
import { AppButton, Body, Card, EmptyView, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { getSafetyMe, safetyErrorKey, safetyHandover, type SafetyMe } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, space } from "@/theme";

/** 교육생 안전 점검: 오늘 실습장 상태, 내 보호구 점검, 이번 주 당번이면 할 일, 위험 신고 */
export default function SafetyScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [d, setD] = useState<SafetyMe | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  useGuide("student.safety", !!d?.on);

  const load = useCallback(() => {
    setErr("");
    getSafetyMe()
      .then(setD)
      .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
  }, [t]);
  useFocusEffect(load);

  if (user && user.role !== "student") return <Redirect href="/safety-course" />;
  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  if (!d.on || !d.student) return <EmptyView icon="shield-outline" text={t("sf_off")} />;
  if (d.need_sql) return <EmptyView icon="construct-outline" text={t("sf_needSql")} />;
  if (!d.course || !d.ppe || !d.duty) return <EmptyView icon="people-outline" text={t("sf_noCourse")} />;
  const lang = i18n.language;
  const todo = d.duty.me ? dutyNext(d) : null;
  const showHandover = d.duty.friday && d.duty.next_me && !d.duty.handover_done;

  const receive = async () => {
    setMsg("");
    try {
      await safetyHandover(d.course as string);
      setMsg(t("sf_handoverDone"));
      load();
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen>
      <Card style={{ gap: space.sm }}>
        <View style={styles.row}>
          <Ionicons name={d.ppe.done ? "shield-checkmark" : "shield-outline"} size={26} color={d.ppe.done ? colors.success : colors.primary} />
          <Text style={styles.big}>{d.ppe.done ? `${t("sf_homeDone")} ${hhmm(d.ppe.at)}` : t("sf_homeTodo")}</Text>
        </View>
        {d.ppe.missing.length ? (
          <Text style={styles.warn}>{t("sf_missingList", { list: d.ppe.missing.map((k) => itemLabel(t, d.ppe!.items.find((x) => x.key === k) ?? k, lang)).join(", ") })}</Text>
        ) : null}
        <Body muted>{t("sf_onceHint")}</Body>
        {!d.ppe.done ? <AppButton label={t("sf_ppeStart")} icon="shirt-outline" onPress={() => router.push("/safety-ppe")} /> : null}
        {d.ppe.done && d.quiz && d.quiz.answered == null ? (
          <AppButton label={t("sf_quizBtn")} icon="help-circle-outline" variant="secondary" onPress={() => router.push({ pathname: "/safety-ppe", params: { quiz: "1" } })} />
        ) : null}
        {d.block_upload && !d.ppe.done ? <Text style={styles.warn}>{t("sf_blockHint")}</Text> : null}
      </Card>

      <SectionTitle>{t("sf_roomsTitle")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        {Object.entries(d.rooms ?? {}).map(([name, r]) => (
          <RoomLine key={name} name={name} r={r} />
        ))}
        <Body muted>{t("sf_roomsHint", { open: d.open_by, close: d.close_by })}</Body>
      </Card>

      <SectionTitle>{t("sf_dutyTitle")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.line}>
          {t("sf_dutyThis")}: {d.duty.names.join(", ") || t("sf_dutyNone")}
          {d.duty.me ? ` (${t("sf_dutyMe")})` : ""}
        </Text>
        <Text style={styles.line}>
          {t("sf_dutyNext")}: {d.duty.next_names.join(", ") || "-"}
          {d.duty.next_me ? ` (${t("sf_dutyMe")})` : ""}
        </Text>
        {d.duty.my_no ? (
          <Body muted>{d.duty.my_week ? t("sf_myTurn", { no: d.duty.my_no, week: d.duty.my_week.slice(5).replace("-", "/") }) : t("sf_myNo", { no: d.duty.my_no })}</Body>
        ) : (
          <Body muted>{t("sf_notInRoster")}</Body>
        )}
        {d.duty.me ? (
          <>
            {todo ? <AppButton label={t(`sf_dutyDo_${todo}`)} icon="key-outline" onPress={() => router.push({ pathname: "/safety-duty", params: { kind: todo } })} /> : <Text style={styles.ok}>{t("sf_dutyAllDone")}</Text>}
            <AppButton label={t("sf_dutyOpenAll")} icon="list-outline" variant="secondary" onPress={() => router.push("/safety-duty")} />
          </>
        ) : null}
        {showHandover ? <AppButton label={t("sf_handoverBtn")} icon="swap-horizontal-outline" onPress={receive} /> : null}
        {d.duty.friday && d.duty.next_me && d.duty.handover_done ? <Text style={styles.ok}>{t("sf_handoverDone")}</Text> : null}
        {msg ? <Body muted>{msg}</Body> : null}
      </Card>

      <ListRow icon="warning-outline" title={t("sf_reportTitle")} desc={t("sf_reportDesc")} onPress={() => router.push("/safety-report")} />
      <ListRow icon="footsteps-outline" title={t("sf_laceTitle")} desc={t("sf_laceDesc")} onPress={() => router.push({ pathname: "/safety-ppe", params: { lace: "1" } })} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  big: { color: colors.text, fontSize: font.title, fontWeight: "800", flex: 1 },
  line: { color: colors.text, fontSize: font.body },
  warn: { color: colors.warning, fontSize: font.sub, fontWeight: "700" },
  ok: { color: colors.success, fontSize: font.body, fontWeight: "700" },
});
