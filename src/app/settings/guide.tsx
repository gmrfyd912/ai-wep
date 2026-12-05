import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, DangerZone, Screen } from "@/components/ui";
import { getGuideGlobal, resetAllGuides, setGuideGlobal, type GuideGlobal } from "@/lib/api";
import { requestTour, resetSeen, setAllOff, setGuideVoice, toursFor, useGuideMem, useGuideVoice } from "@/lib/guide";
import { getTipFreq, setTipFreq, type TipFreq } from "@/lib/weldyTips";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

/** 설정 › 웰디 사용법 안내 (박사 승인 2026-12-05): 켜기/끄기, 처음부터 다시, 화면 골라 보기, 떠 있는 웰디 말풍선 횟수 */
export default function GuideSettings() {
  const { t } = useTranslation();
  const { user } = useSession();
  const mem = useGuideMem();
  const voice = useGuideVoice();
  const [freq, setFreq] = useState<TipFreq>("some");
  const [done, setDone] = useState(false);
  useEffect(() => {
    getTipFreq().then(setFreq).catch(() => null);
  }, []);
  const on = !mem.off;
  const tours = toursFor(user?.role ?? null);

  const open = (id: string, route: string) => {
    if (!on) setAllOff(false).catch(() => null);
    requestTour(id);
    if (router.canDismiss()) router.dismissAll();
    router.navigate(route as never);
  };

  return (
    <Screen>
      <Text style={styles.lead}>{t("gd_setLead")}</Text>
      <Card style={styles.row}>
        <View style={styles.tile}>
          <Ionicons name="school-outline" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{t("gd_setOn")}</Text>
          <Text style={styles.meta}>{t("gd_setOnHint")}</Text>
        </View>
        <Switch
          value={on}
          onValueChange={(v) => {
            setAllOff(!v).catch(() => null);
          }}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={t("gd_setOn")}
        />
      </Card>

      <Card style={styles.row}>
        <View style={styles.tile}>
          <Ionicons name="volume-high-outline" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{t("gd_setVoice")}</Text>
          <Text style={styles.meta}>{t("gd_setVoiceHint")}</Text>
        </View>
        <Switch
          value={voice}
          onValueChange={(v) => setGuideVoice(v)}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={t("gd_setVoice")}
        />
      </Card>

      <Text style={styles.section}>{t("gd_setPick")}</Text>
      <Text style={styles.meta}>{t("gd_setPickHint")}</Text>
      {tours.length ? (
        <Card style={{ gap: 0, paddingVertical: space.xs }}>
          {tours.map((tr, i) => {
            const seen = (mem.seen[tr.id] ?? 0) >= tr.ver;
            return (
              <Pressable
                key={tr.id}
                onPress={() => open(tr.id, tr.route)}
                style={({ pressed }) => [styles.tour, i > 0 && styles.line, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
              >
                <Ionicons name={seen ? "checkmark-circle" : "ellipse-outline"} size={22} color={seen ? colors.success : colors.faint} />
                <Text style={styles.tourName}>{t(tr.titleKey)}</Text>
                <Text style={styles.meta}>{seen ? t("gd_setSeen") : t("gd_setNotYet")}</Text>
                <Ionicons name="play-circle-outline" size={22} color={colors.primary} />
              </Pressable>
            );
          })}
        </Card>
      ) : (
        <Text style={styles.meta}>{t("gd_setSoon")}</Text>
      )}
      <Text style={styles.meta}>{t("gd_setMore")}</Text>

      <AppButton
        label={done ? t("gd_setResetDone") : t("gd_setReset")}
        icon="refresh-outline"
        variant="secondary"
        onPress={() => {
          resetSeen().catch(() => null);
          setDone(true);
        }}
      />

      <Text style={styles.section}>{t("gd_setTips")}</Text>
      <Text style={styles.meta}>{t("gd_setTipsHint")}</Text>
      <Chips
        options={[
          { value: "some", label: t("gd_freqSome") },
          { value: "often", label: t("gd_freqOften") },
          { value: "off", label: t("gd_freqOff") },
        ]}
        value={freq}
        onChange={(v) => {
          setFreq(v);
          setTipFreq(v);
        }}
      />
      {user?.role === "admin" ? <AdminGuide /> : null}
    </Screen>
  );
}

/** 관리자만: 모든 사람에게 안내가 저절로 뜰지, 모든 사람의 본 표시 지우기 (박사 승인 2026-12-05) */
function AdminGuide() {
  const { t, i18n } = useTranslation();
  const [g, setG] = useState<GuideGlobal | null>(null);
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    getGuideGlobal().then(setG).catch(() => setMsg(t("error_network")));
  }, [t]);
  if (!g) return msg ? <Text style={styles.meta}>{msg}</Text> : null;
  const when = g.reset_at ? new Date(g.reset_at).toLocaleString(i18n.language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <>
      <Text style={styles.section}>{t("gd_adTitle")}</Text>
      <Card style={styles.row}>
        <View style={styles.tile}>
          <Ionicons name="people-outline" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{t("gd_adOn")}</Text>
          <Text style={styles.meta}>{t("gd_adOnHint")}</Text>
        </View>
        <Switch
          value={g.on}
          onValueChange={(v) => {
            setG({ ...g, on: v });
            setGuideGlobal(v)
              .then(setG)
              .catch(() => (setG({ ...g, on: !v }), setMsg(t("error_network"))));
          }}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.card}
          accessibilityLabel={t("gd_adOn")}
        />
      </Card>
      {msg ? <Text style={[styles.meta, { color: colors.danger }]}>{msg}</Text> : null}
      <DangerZone>
        <Text style={styles.meta}>{t("gd_adResetHint")}</Text>
        {when ? <Text style={styles.meta}>{t("gd_adResetLast", { when })}</Text> : null}
        {ask ? (
          <>
            <Text style={styles.rowTitle}>{t("gd_adResetAsk")}</Text>
            <AppButton
              label={t("gd_adResetYes")}
              icon="refresh-outline"
              variant="danger"
              onPress={() => {
                setAsk(false);
                resetAllGuides()
                  .then((r) => (setG(r), setNote(t("gd_adResetDone"))))
                  .catch(() => setMsg(t("error_network")));
              }}
            />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(false)} />
          </>
        ) : (
          <AppButton label={t("gd_adReset")} icon="refresh-outline" variant="secondary" onPress={() => setAsk(true)} />
        )}
        {note ? <Text style={[styles.meta, { color: colors.success }]}>{note}</Text> : null}
      </DangerZone>
    </>
  );
}

const styles = StyleSheet.create({
  lead: { color: colors.text, fontSize: font.body, lineHeight: font.body * 1.5 },
  section: { color: colors.muted, fontSize: font.sub, fontWeight: "700", marginTop: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  tile: { width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.primaryDim, alignItems: "center", justifyContent: "center" },
  rowTitle: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: font.min },
  tour: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  tourName: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "700" },
});
