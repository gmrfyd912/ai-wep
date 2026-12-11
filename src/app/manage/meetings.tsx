import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen, SectionTitle } from "@/components/ui";
import {
  addManageWord,
  deleteManageWord,
  editManageWord,
  getManageWords,
  getMeetingSettings,
  NetworkError,
  saveMeetingSettings,
  type MeetingSettings,
  type MeetingWord,
} from "@/lib/api";
import { colors, space } from "@/theme";

/** 회의 듣기 설정 (시스템관리자만): 켜기/끄기, 한 사람당 한 달 회의 시간 한도 */
export default function MeetingSettingsScreen() {
  const { t } = useTranslation();
  const [v, setV] = useState<(MeetingSettings & { month_used_s: number; month_meetings: number }) | null>(null);
  const [hours, setHours] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getMeetingSettings()
      .then((r) => {
        setV(r);
        setHours(String(r.month_hours));
      })
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const save = async () => {
    if (!v) return;
    const h = Number(hours);
    if (!Number.isInteger(h) || h < 0 || h > 300) return setMsg({ ok: false, text: t("mt_setErrHours") });
    setMsg(null);
    try {
      const r = await saveMeetingSettings({ on: v.on, month_hours: h });
      setV({ ...v, ...r });
      setMsg({ ok: true, text: t("av_saved") });
    } catch {
      setMsg({ ok: false, text: t("error_network") });
    }
  };

  return (
    <Screen>
      <Body muted>{t("mt_setIntro")}</Body>
      {!v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {v ? (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>{t("mt_setOn")}</Text>
              <Switch
                value={v.on}
                onValueChange={(b) => setV({ ...v, on: b })}
                trackColor={{ true: colors.primary, false: colors.border }}
                thumbColor={colors.card}
                accessibilityLabel={t("mt_setOn")}
              />
            </View>
            <Field label={t("mt_setHours")} value={hours} onChangeText={setHours} keyboardType="number-pad" placeholder="20" />
            <Text style={styles.meta}>
              {t("mt_setUsed", { h: Math.floor(v.month_used_s / 3600), m: Math.floor((v.month_used_s % 3600) / 60), n: v.month_meetings })}
            </Text>
          </Card>
          <AppButton label={t("common_save")} icon="checkmark-outline" onPress={save} />
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
      <MeetingWords />
    </Screen>
  );
}

/** 회의 단어장 (관리자): 고친 말 목록 보기·고치기·지우기·더하기 */
function MeetingWords() {
  const { t } = useTranslation();
  const [words, setWords] = useState<MeetingWord[] | null>(null);
  const [form, setForm] = useState<{ id?: string; heard: string; fixed: string } | null>(null);
  const [askDel, setAskDel] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const load = () =>
    getManageWords()
      .then((r) => setWords(r.words))
      .catch(() => setErr(t("error_network")));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), []);

  const save = async () => {
    if (!form) return;
    const heard = form.heard.trim();
    const fixed = form.fixed.trim();
    if (!fixed || heard === fixed) return setErr(t("mw_err"));
    setErr("");
    try {
      if (form.id) await editManageWord(form.id, { heard, fixed });
      else await addManageWord({ heard, fixed });
      setForm(null);
      await load();
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setErr(t(code === "word_exists" ? "mw_exists" : code === "word_empty" ? "mw_err" : "error_network"));
    }
  };
  const remove = async (id: string) => {
    setAskDel(null);
    try {
      await deleteManageWord(id);
      await load();
    } catch {
      setErr(t("error_network"));
    }
  };

  return (
    <>
      <SectionTitle>{t("mw_title")}</SectionTitle>
      <Body muted>{t("mw_intro")}</Body>
      {form ? (
        <Card style={styles.card}>
          <Field label={t("mw_heard")} placeholder={t("mw_heardPh")} value={form.heard} onChangeText={(x) => setForm({ ...form, heard: x })} maxLength={40} autoCorrect={false} />
          <Field label={t("mw_fixed")} placeholder={t("mw_fixedPh")} value={form.fixed} onChangeText={(x) => setForm({ ...form, fixed: x })} maxLength={40} autoCorrect={false} />
          <AppButton label={t("common_save")} icon="checkmark-outline" onPress={save} />
          <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setForm(null)} />
        </Card>
      ) : (
        <AppButton label={t("mw_add")} icon="add-outline" variant="secondary" onPress={() => setForm({ heard: "", fixed: "" })} />
      )}
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      {!words ? (
        err ? null : <ActivityIndicator color={colors.primary} />
      ) : words.length === 0 ? (
        <Text style={styles.meta}>{t("mw_empty")}</Text>
      ) : (
        words.map((w) => (
          <Card key={w.id} style={styles.card}>
            <Text style={styles.label}>{`${w.heard || t("mw_onlyFixed")}  →  ${w.fixed}`}</Text>
            <Text style={styles.meta}>{t("mw_count", { n: w.count })}</Text>
            {askDel === w.id ? (
              <>
                <Text style={styles.meta}>{t("mw_deleteAsk")}</Text>
                <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="danger" onPress={() => remove(w.id)} />
                <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAskDel(null)} />
              </>
            ) : (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("mw_edit")} icon="create-outline" variant="secondary" onPress={() => setForm({ id: w.id, heard: w.heard, fixed: w.fixed })} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="secondary" onPress={() => setAskDel(w.id)} />
                </View>
              </View>
            )}
          </Card>
        ))
      )}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, minHeight: 44 },
  label: { flex: 1, color: colors.text, fontSize: 15 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
