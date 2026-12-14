import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { Body, Card, ErrorRetry, Screen } from "@/components/ui";
import { getAdminAiOff, type AiOffPerson } from "@/lib/api";
import { colors, font, space } from "@/theme";

/** 시스템관리자: AI 학습 사진 사용에 동의하지 않은 사람 명단 (보기만. 동의는 본인만 바꿀 수 있다) */
export default function ManagePrivacyAiOff() {
  const { t, i18n } = useTranslation();
  const [people, setPeople] = useState<AiOffPerson[] | null>(null);
  const [time, setTime] = useState("18:00");
  const [ready, setReady] = useState(true);
  const [err, setErr] = useState(false);
  const load = useCallback(() => {
    setErr(false);
    getAdminAiOff()
      .then((r) => {
        setReady(r.ready);
        setPeople(r.people ?? []);
        if (r.digest_time) setTime(r.digest_time);
      })
      .catch(() => setErr(true));
  }, []);
  useFocusEffect(load);

  if (err) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!people) return <Screen><ActivityIndicator color={colors.primary} /></Screen>;
  if (!ready) return <Screen><Card><Body>{t("pva_needSql")}</Body></Card></Screen>;

  return (
    <Screen>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.h}>{t("pva_offTitle")} · {people.length}</Text>
        {people.length ? (
          people.map((p) => (
            <Pressable key={p.id} style={styles.person} onPress={() => router.push({ pathname: "/manage/member/[id]", params: { id: p.id } })}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{p.name}</Text>
                <Text style={styles.small}>
                  {[t(`role_${p.role}` as "role_student"), ...p.courses].join(" · ")}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 2 }}>
                <Text style={[styles.small, { color: p.how === "later" ? colors.warning : colors.muted, fontWeight: "700" }]}>
                  {t(p.how === "later" ? "pva_offHow_later" : "pva_offHow_signup")}
                </Text>
                {p.at ? <Text style={styles.small}>{lessonDate(p.at, i18n.language)}</Text> : null}
              </View>
            </Pressable>
          ))
        ) : (
          <Body muted>{t("pva_offNone")}</Body>
        )}
        <Text style={styles.small}>{t("pva_offHint", { time })}</Text>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  person: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
});
