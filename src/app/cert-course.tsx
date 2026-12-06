import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { dday, examTime, Pill, testName } from "@/components/Cert";
import { ReportDownloads } from "@/components/ReportDownloads";
import { AppButton, Card, Chips, EmptyView, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { certErrorKey, getCertCourse, getCertReportLinks, listCourseCards, type CertCourse, type CertExamBrief } from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, space } from "@/theme";

/** 선급 시험 관리 (교사·행정·관리자): 과정을 고르면 시험 목록, [시험 잡기], 엑셀·PDF */
export default function CertCourseScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ course?: string }>();
  const [courses, setCourses] = useState<{ id: string; name: string }[] | null>(user?.role === "teacher" ? (user.courses ?? []) : null);
  const [cid, setCid] = useState(typeof params.course === "string" ? params.course : (user?.role === "teacher" ? user.courses?.[0]?.id : "") ?? "");
  const [d, setD] = useState<CertCourse | null>(null);
  const [err, setErr] = useState("");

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
    getCertCourse(cid)
      .then(setD)
      .catch((e) => setErr(t(certErrorKey(e) as "error_network")));
  }, [cid, t]);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!courses) return <LoadingView />;
  if (!courses.length) return <EmptyView icon="people-outline" text={t("board_noCourses")} />;
  const show = d && d.course.id === cid ? d : null;
  const up = show?.exams.filter((x) => !x.done && x.days_left >= 0) ?? [];
  const past = show?.exams.filter((x) => !up.includes(x)) ?? [];
  return (
    <Screen>
      {courses.length > 1 ? <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={cid} onChange={setCid} /> : null}
      {!show ? (
        <LoadingView />
      ) : show.need_sql ? (
        <Text style={styles.warn}>{t("ce_needSql")}</Text>
      ) : (
        <>
          {show.can_edit ? (
            <AppButton label={t("ce_newExam")} icon="add-circle-outline" onPress={() => router.push({ pathname: "/cert-exam-edit", params: { course: cid } })} />
          ) : null}
          {!show.exams.length ? <EmptyView icon="ribbon-outline" text={t("ce_courseEmpty")} /> : null}
          {up.length ? <SectionTitle>{t("ce_upcoming")}</SectionTitle> : null}
          {up.map((x) => (
            <ExamCard key={x.id} x={x} />
          ))}
          {past.length ? <SectionTitle>{t("ce_pastTitle")}</SectionTitle> : null}
          {past.map((x) => (
            <ExamCard key={x.id} x={x} />
          ))}
          <ReportDownloads title={t("ce_download")} hint={t("ce_downloadHint")} getLinks={() => getCertReportLinks(cid)} />
        </>
      )}
    </Screen>
  );
}

function ExamCard({ x }: { x: CertExamBrief }) {
  const { t } = useTranslation();
  const result = x.pass + x.fail + x.absent;
  return (
    <Card style={{ gap: 4 }} onPress={() => router.push({ pathname: "/cert-exam", params: { id: x.id } })}>
      <View style={styles.row}>
        <Text style={styles.dday}>{x.done ? "" : dday(t, x.days_left)}</Text>
        <Text style={styles.name} numberOfLines={1}>{testName(x.test)}</Text>
        {x.retry_of ? <Pill text={t("ce_retry")} tint={[colors.warningDim, colors.warning]} /> : null}
      </View>
      <Text style={styles.sub}>{[examTime(x.exam_at), x.place].filter(Boolean).join(" · ")}</Text>
      <Text style={styles.sub}>
        {result
          ? t("ce_countDone", { n: x.takers, pass: x.pass, fail: x.fail, absent: x.absent })
          : t("ce_countTakers", { n: x.takers })}
        {x.mock.started_at && !x.mock.ended_at ? ` · ${t("ce_mockOn")}` : ""}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dday: { color: colors.primary, fontSize: font.title, fontWeight: "900" },
  name: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.sub },
  warn: { color: colors.warning, fontSize: font.body },
});
