import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { PortfolioBody } from "@/components/Portfolio";
import { Chips, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getPfMe, getPfStudent, pfErrorKey, type PfMe, type PfView } from "@/lib/api";
import { colors, font } from "@/theme";

/** 수료 포트폴리오: 교육생은 '내 포트폴리오'(과정을 고름), 교사·행정·관리자는 course·uid 로 그 교육생 것 (새 기능 6번) */
export default function PortfolioScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ course?: string; uid?: string }>();
  const staff = typeof params.uid === "string" && !!params.uid;
  const [course, setCourse] = useState(typeof params.course === "string" ? params.course : "");
  const [me, setMe] = useState<PfMe | null>(null);
  const [view, setView] = useState<PfView | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    setErr("");
    if (staff) {
      getPfStudent(course, params.uid as string)
        .then(setView)
        .catch((e) => setErr(t(pfErrorKey(e) as "error_network")));
    } else {
      getPfMe(course)
        .then(setMe)
        .catch((e) => setErr(t(pfErrorKey(e) as "error_network")));
    }
  }, [staff, course, params.uid, t]);
  useFocusEffect(load);

  if (err && !me && !view) return <ErrorRetry text={err} onRetry={load} />;
  if (staff) {
    if (!view) return <LoadingView />;
    return (
      <Screen>
        <Stack.Screen options={{ title: view.data.student.name }} />
        <PortfolioBody d={view.data} student={false} canPick={view.can_pick} canEditNote={view.can_edit_note} draft={view.draft} onChange={load} />
      </Screen>
    );
  }
  if (!me) return <LoadingView />;
  if (!me.on) return <EmptyView icon="briefcase-outline" text={t("pf_off")} />;
  if (me.self_make === false) return <EmptyView icon="briefcase-outline" text={t("pf_selfOff")} />;
  if (me.need_sql) return <EmptyView icon="construct-outline" text={t("pf_needSql")} />;
  if (!me.courses?.length || !me.data) return <EmptyView icon="briefcase-outline" text={t("pf_noCourse")} />;
  return (
    <Screen>
      <Text style={styles.intro}>{t("pf_intro")}</Text>
      {me.courses.length > 1 ? (
        <Chips options={me.courses.map((c) => ({ value: c.id, label: c.name }))} value={me.course_id ?? ""} onChange={(v) => setCourse(v)} />
      ) : null}
      <PortfolioBody d={me.data} student canPick canEditNote={false} onChange={load} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
});
