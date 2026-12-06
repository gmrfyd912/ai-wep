import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { useTranslation } from "react-i18next";

import { attendLabel, hhmm } from "@/components/Attend";
import { AppButton, Card, LoadingView, Screen } from "@/components/ui";
import { attendErrorKey, checkAttend, getAttendMe, type AttendCheck, type AttendMe } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** 교육생 출석하기: 칠판(교사 화면·교실 자막)의 번호 4자리를 넣는다. 번호는 30초마다 바뀐다. */
export default function Attend() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ c?: string }>();
  const [me, setMe] = useState<AttendMe | null>(null);
  const [code, setCode] = useState(typeof params.c === "string" ? params.c.replace(/\D/g, "").slice(0, 4) : "");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<AttendCheck | null>(null);
  const input = useRef<TextInputInstance | null>(null);
  useGuide("student.attend", !!me);

  useEffect(() => {
    getAttendMe()
      .then(setMe)
      .catch(() => setMe({ on: true, open: null }));
  }, []);

  const send = async () => {
    setErr("");
    try {
      setDone(await checkAttend(code));
    } catch (e) {
      const k = attendErrorKey(e);
      setErr(t(k.key as "error_network", { n: Math.max(1, Math.ceil((k.seconds ?? 0) / 60)) }));
      setCode("");
      input.current?.focus();
    }
  };

  if (!me) return <LoadingView />;
  if (done) return <Done r={done} />;
  if (!me.on || !me.open || me.open.mine) {
    const mine = me.open?.mine;
    return (
      <Screen>
        <Card style={styles.center}>
          <Ionicons name={mine ? "checkmark-circle" : "time-outline"} size={48} color={mine ? colors.success : colors.faint} />
          <Text style={styles.big}>{mine ? t("at_already", { status: attendLabel(t, mine) }) : t("at_noneNow")}</Text>
          {!mine ? <Text style={styles.sub}>{t("at_noneHint")}</Text> : null}
        </Card>
        <AppButton label={t("at_myTitle")} icon="calendar-outline" variant="secondary" onPress={() => router.replace("/my-attendance")} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Card style={{ gap: space.md }}>
        <Text style={styles.title}>{t("at_enterTitle")}</Text>
        <Text style={styles.sub}>{t("at_enterHint")}</Text>
        <TextInput
          ref={input}
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 4))}
          keyboardType="number-pad"
          maxLength={4}
          autoFocus
          placeholder="0000"
          placeholderTextColor={colors.border}
          style={styles.code}
          accessibilityLabel={t("at_enterTitle")}
          onSubmitEditing={() => code.length === 4 && send()}
        />
        {err ? <Text style={styles.err}>{err}</Text> : null}
        <AppButton label={t("at_checkBtn")} icon="checkmark-outline" onPress={send} disabled={code.length !== 4} />
        <Text style={styles.small}>{t("at_until", { late: hhmm(me.open.late_at), close: hhmm(me.open.closes_at) })}</Text>
      </Card>
      <Text style={styles.small}>{t("at_voiceHint")}</Text>
    </Screen>
  );
}

function Done({ r }: { r: AttendCheck }) {
  const { t } = useTranslation();
  const late = r.status === "late";
  return (
    <Screen>
      <Card style={styles.center}>
        <Ionicons name="checkmark-circle" size={64} color={late ? colors.warning : colors.success} />
        <Text style={styles.big}>{r.already ? t("at_already", { status: attendLabel(t, r.status) }) : late ? t("at_doneLate") : t("at_done")}</Text>
        {r.checked_at ? <Text style={styles.sub}>{hhmm(r.checked_at)}</Text> : null}
        {r.reward?.steel ? <Text style={styles.reward}>{t("at_rewardGot", { name: t("gm_title"), n: r.reward.steel })}</Text> : null}
        {r.reward?.week_steel ? <Text style={styles.reward}>{t("at_weekGot", { n: r.reward.week_steel })}</Text> : null}
      </Card>
      <AppButton label={t("common_close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      <AppButton label={t("at_myTitle")} icon="calendar-outline" variant="secondary" onPress={() => router.replace("/my-attendance")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", gap: space.sm, paddingVertical: space.xl },
  big: { color: colors.text, fontSize: font.hero, fontWeight: "800", textAlign: "center" },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.body, textAlign: "center" },
  small: { color: colors.muted, fontSize: font.min, textAlign: "center", lineHeight: 19 },
  code: {
    fontSize: 48, fontWeight: "800", letterSpacing: 16, textAlign: "center", color: colors.text,
    borderWidth: 2, borderColor: colors.primary, borderRadius: radius.md, paddingVertical: space.md, backgroundColor: colors.card,
  },
  err: { color: colors.danger, fontSize: font.sub, textAlign: "center" },
  reward: { color: colors.success, fontSize: font.body, fontWeight: "700", textAlign: "center" },
});
