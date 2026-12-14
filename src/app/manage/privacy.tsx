import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Body, Card, ErrorRetry, Screen } from "@/components/ui";
import { PRIVACY_URL } from "@/legal";
import { getAdminPrivacy, type AdminPrivacy } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 시스템관리자: 개인정보 동의 현황 (아직 동의 안 한 사람, AI 학습 끈 사람, 곧 자동 삭제될 수료생) */
export default function ManagePrivacy() {
  const { t } = useTranslation();
  const [d, setD] = useState<AdminPrivacy | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(() => {
    setErr(false);
    getAdminPrivacy().then(setD).catch(() => setErr(true));
  }, []);
  useFocusEffect(load);

  if (err) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><ActivityIndicator color={colors.primary} /></Screen>;
  if (!d.ready) return <Screen><Card><Body>{t("pva_needSql")}</Body></Card></Screen>;

  const pct = d.total ? Math.round(((d.done ?? 0) / d.total) * 100) : 0;
  return (
    <Screen>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.big}>{t("pva_done", { done: d.done, total: d.total })}</Text>
        <View style={styles.bar}><View style={[styles.fill, { width: `${pct}%` }]} /></View>
        <Text style={styles.small}>{t("pva_version", { version: d.version })}</Text>
        <View style={styles.stats}>
          <Stat label={t("pva_aiOn")} value={d.ai_on ?? 0} />
          <Stat label={t("pva_aiOff")} value={d.ai_off ?? 0} more={t("pva_seeList")} onPress={() => router.push("/manage/privacy-ai-off")} />
          <Stat label={t("pva_todo")} value={d.todo_count ?? 0} warn={!!d.todo_count} />
        </View>
        <Text style={styles.small}>{t("pva_aiHint")}</Text>
      </Card>

      <Card style={{ gap: space.sm }}>
        <Text style={styles.h}>{t("pva_todoTitle")}</Text>
        {d.todo?.length ? (
          d.todo.map((u) => (
            <Pressable key={u.id} style={styles.person} onPress={() => router.push({ pathname: "/manage/member/[id]", params: { id: u.id } })}>
              <Text style={styles.name}>{u.name}</Text>
              <Text style={styles.small}>{t(`role_${u.role}` as "role_student")}</Text>
            </Pressable>
          ))
        ) : (
          <Body muted>{t("pva_allDone")}</Body>
        )}
        <Text style={styles.small}>{t("pva_todoHint")}</Text>
      </Card>

      <Card style={{ gap: space.sm }}>
        <Text style={styles.h}>{t("pva_purgeTitle")}</Text>
        <Text style={styles.small}>{t("pva_purgeRule", { days: d.purge_days, warn: d.warn_days })}</Text>
        {d.purge_soon?.length ? (
          d.purge_soon.map((u) => (
            <Pressable key={u.id} style={styles.person} onPress={() => router.push({ pathname: "/manage/member/[id]", params: { id: u.id } })}>
              <Text style={styles.name}>{u.name}</Text>
              <Text style={[styles.small, { color: colors.danger }]}>{t("pva_deleteOn", { date: u.delete_on })}</Text>
            </Pressable>
          ))
        ) : (
          <Body muted>{t("pva_purgeNone")}</Body>
        )}
      </Card>

      <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} style={styles.web} accessibilityRole="link">
        <Ionicons name="open-outline" size={16} color={colors.primaryText} />
        <Text style={styles.webText}>{t("pv_web")}</Text>
      </Pressable>
    </Screen>
  );
}

function Stat({ label, value, warn, more, onPress }: { label: string; value: number; warn?: boolean; more?: string; onPress?: () => void }) {
  const body = (
    <>
      <Text style={[styles.statNum, warn && { color: colors.warning }]}>{value}</Text>
      <Text style={styles.small}>{label}</Text>
      {more ? <Text style={styles.more}>{more} ›</Text> : null}
    </>
  );
  if (!onPress) return <View style={styles.stat}>{body}</View>;
  return (
    <Pressable style={[styles.stat, styles.statTap]} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label} ${value}`}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  big: { color: colors.text, fontSize: font.hero, fontWeight: "900" },
  h: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.cardAlt, overflow: "hidden" },
  fill: { height: 10, backgroundColor: colors.success },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, alignItems: "center", padding: space.sm, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  statTap: { borderWidth: 1, borderColor: colors.primary },
  more: { color: colors.primaryText, fontSize: 12, fontWeight: "800", marginTop: 2 },
  statNum: { color: colors.text, fontSize: 22, fontWeight: "900" },
  person: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  web: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: space.md },
  webText: { color: colors.primaryText, fontSize: 14, fontWeight: "800", textDecorationLine: "underline" },
});
