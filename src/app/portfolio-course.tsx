import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, Chips, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { API_URL, getPfLink, getPfList, listCourseCards, pfErrorKey, type PfList } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

/** 수료 포트폴리오 (교사·행정·관리자): 과정을 고르면 교육생 목록·추천 한마디 상태, 반 전체 PDF(ZIP) */
export default function PortfolioCourseScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ course?: string }>();
  const [courses, setCourses] = useState<{ id: string; name: string }[] | null>(user?.role === "teacher" ? (user.courses ?? []) : null);
  const [cid, setCid] = useState(typeof params.course === "string" ? params.course : (user?.role === "teacher" ? user.courses?.[0]?.id : "") ?? "");
  const [d, setD] = useState<PfList | null>(null);
  const [err, setErr] = useState("");
  const [zipErr, setZipErr] = useState("");

  useEffect(() => {
    if (courses) return;
    listCourseCards()
      .then((cs) => {
        setCourses(cs.map((c) => ({ id: c.id, name: c.name })));
        setCid((x) => x || cs[0]?.id || "");
      })
      .catch(() => setErr(t("error_network")));
  }, [courses, t]);

  const load = useCallback(() => {
    if (!cid) return;
    setErr("");
    getPfList(cid)
      .then(setD)
      .catch((e) => setErr(t(pfErrorKey(e) as "error_network")));
  }, [cid, t]);
  useFocusEffect(load);

  const zip = async (lang: "ko" | "en") => {
    setZipErr("");
    try {
      const l = await getPfLink(cid, { lang });
      await Linking.openURL(`${API_URL}${l.path}`);
    } catch (e) {
      setZipErr(t(pfErrorKey(e) as "error_network"));
    }
  };

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!courses) return <LoadingView />;
  if (!courses.length) return <EmptyView icon="people-outline" text={t("board_noCourses")} />;
  const show = d && d.course.id === cid ? d : null;
  const done = show?.students.filter((s) => s.note === "confirmed").length ?? 0;
  return (
    <Screen>
      {courses.length > 1 ? <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={cid} onChange={setCid} /> : null}
      <Text style={styles.small}>{t("pf_courseIntro")}</Text>
      {!show ? (
        <LoadingView />
      ) : (
        <>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.name}>{t("pf_noteCount", { done, all: show.students.length })}</Text>
            {show.students.length ? (
              <View style={styles.btns}>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("pf_zipKo")} icon="download-outline" variant="secondary" onPress={() => zip("ko")} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("pf_zipEn")} icon="globe-outline" variant="secondary" onPress={() => zip("en")} />
                </View>
              </View>
            ) : null}
            <Text style={styles.small}>{show.can_edit ? t("pf_courseEditHint") : t("pf_courseReadOnly")}</Text>
            {zipErr ? <Text style={styles.err}>{zipErr}</Text> : null}
          </Card>
          {!show.students.length ? <Text style={styles.small}>{t("fin_noStudents")}</Text> : null}
          {show.students.map((s) => (
            <Pressable
              key={s.id}
              onPress={() => router.push({ pathname: "/portfolio", params: { course: cid, uid: s.id } })}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityLabel={s.name}
            >
              <Text style={[styles.name, { flex: 1 }]}>{s.name}</Text>
              {s.issued ? <Ionicons name="document-text" size={16} color={colors.muted} accessibilityLabel={t("pf_issued")} /> : null}
              <Text
                style={[
                  styles.pill,
                  s.note === "confirmed"
                    ? { color: colors.success, backgroundColor: colors.successDim }
                    : s.note === "draft"
                      ? { color: colors.warning, backgroundColor: colors.warningDim }
                      : { color: colors.muted, backgroundColor: colors.cardAlt },
                ]}
              >
                {t(`pf_noteState_${s.note}`)}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  err: { color: colors.danger, fontSize: font.sub, fontWeight: "700" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  btns: { flexDirection: "row", gap: space.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pill: { fontSize: 12, fontWeight: "800", borderRadius: 9, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
});
