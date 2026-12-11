import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Conditions, dday, examTime, LevelLegend, LevelPill, MockView, PosResults, ReadinessView, ResultPill, testName } from "@/components/Cert";
import { AppButton, Card, EmptyView, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import { ShareSave } from "@/components/ShareSave";
import { myCertDoc } from "@/lib/docs";
import { useSession } from "@/state/session";
import { getCertMe, type CertMe, type CertMyExam } from "@/lib/api";
import { colors, font, space } from "@/theme";

/** 교육생: 내 선급 시험 (D-day·시험 조건·준비 상태·모의 결과·결과) + 내 자격 */
export default function MyCert() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [d, setD] = useState<CertMe | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(() => {
    setErr(false);
    getCertMe()
      .then(setD)
      .catch(() => setErr(true));
  }, []);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry onRetry={load} />;
  if (!d) return <LoadingView />;
  if (!d.on) return <EmptyView icon="ribbon-outline" text={t("ce_off")} />;
  const exams = d.exams ?? [];
  const up = exams.filter((x) => !x.result);
  const done = exams.filter((x) => x.result);
  return (
    <Screen>
      {!exams.length ? <EmptyView icon="ribbon-outline" text={t("ce_myEmpty")} /> : null}
      {up.map((x) => (
        <Upcoming key={x.id} x={x} />
      ))}
      {up.length ? <LevelLegend s={d.settings} /> : null}

      {d.quals?.length || done.length ? (
        <ShareSave
          label={t("sh_myCert")}
          doc={() =>
            myCertDoc(
              (d.quals ?? []).map((q) => ({ name: testName(q.test), passed: examTime(q.passed_on).slice(0, 10), range: t("ce_rangeLine", { pos: q.test.q_positions || "—", th: q.test.q_thickness || "—" }) })),
              done.map((x) => ({
                name: testName(x.test),
                when: examTime(x.exam_at),
                result: t(`ce_res_${x.result ?? "none"}`),
                detail: x.result === "absent" ? [] : Object.entries(x.positions).map(([p, r]) => `${p} ${t(`ce_res_${r.result ?? "none"}`)}${r.result === "fail" && (r.stage || r.defects.length) ? ` (${[r.stage ? t(`ce_stage_${r.stage}`) : "", ...r.defects.map((k) => t(`ce_def_${k}`))].filter(Boolean).join(", ")})` : ""}`),
                note: x.note ?? "",
              })),
              t,
              user?.name,
            )
          }
        />
      ) : null}
      {d.quals?.length ? (
        <>
          <SectionTitle>{t("ce_myQuals")}</SectionTitle>
          {d.quals.map((q) => (
            <Card key={q.exam_id} style={{ gap: 4 }}>
              <View style={styles.row}>
                <Ionicons name="ribbon" size={20} color={colors.success} />
                <Text style={styles.name}>{testName(q.test)}</Text>
              </View>
              <Text style={styles.sub}>{t("ce_passedOn", { d: examTime(q.passed_on).slice(0, 10) })}</Text>
              <Text style={styles.sub}>{t("ce_rangeLine", { pos: q.test.q_positions || "—", th: q.test.q_thickness || "—" })}</Text>
            </Card>
          ))}
        </>
      ) : null}

      {done.length ? (
        <>
          <SectionTitle>{t("ce_pastTitle")}</SectionTitle>
          {done.map((x) => (
            <Card key={x.id} style={{ gap: 6 }}>
              <View style={styles.row}>
                <Text style={styles.name}>{testName(x.test)}</Text>
                <ResultPill result={x.result} />
              </View>
              <Text style={styles.sub}>{examTime(x.exam_at)}</Text>
              <PosResults x={x} />
              {x.note ? <Text style={styles.sub}>{x.note}</Text> : null}
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function Upcoming({ x }: { x: CertMyExam }) {
  const { t } = useTranslation();
  const weak = x.readiness?.positions.filter((p) => p.level !== "ready") ?? [];
  const tip = weak.find((p) => p.defects.length);
  return (
    <Card style={{ gap: space.md }}>
      <View style={styles.row}>
        <Text style={styles.dday}>{dday(t, x.days_left)}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{testName(x.test)}</Text>
          <Text style={styles.sub}>{[examTime(x.exam_at), x.place].filter(Boolean).join(" · ")}</Text>
        </View>
      </View>
      {x.note ? <Text style={styles.sub}>{x.note}</Text> : null}
      {x.test ? <Conditions test={x.test} std={x.std_minutes} /> : null}
      {x.test && x.test.positions.length > 1 ? <Text style={styles.warn}>{t("ce_allPositions")}</Text> : null}

      <View style={styles.row}>
        <Text style={styles.label}>{t("ce_readiness")}</Text>
        <LevelPill level={x.readiness?.level} />
      </View>
      <ReadinessView r={x.readiness} />
      {x.readiness?.level && x.readiness.level !== "ready" && x.readiness.level !== "no_rules" ? (
        <Text style={styles.sub}>{t(`ce_tip_${x.readiness.level}`, { pos: weak.map((p) => p.position).join(", ") })}</Text>
      ) : null}

      {x.mock?.length ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.label}>{t("ce_mockTitle")}</Text>
          <MockView m={x.mock} std={x.std_minutes} />
        </View>
      ) : null}

      <View style={styles.btns}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("ce_practice")} icon="camera-outline" onPress={() => router.push("/student/upload")} />
        </View>
        {tip ? (
          <View style={{ flex: 1 }}>
            <AppButton
              label={t("ce_askWeldy")}
              icon="chatbubble-ellipses-outline"
              variant="secondary"
              onPress={() =>
                router.push({
                  pathname: "/tutor",
                  params: { ask: t("ce_askText", { pos: tip.position, defect: t(`rules_item_${tip.defects[0][0]}`, { defaultValue: tip.defects[0][0] }), process: x.test?.process ?? "" }) },
                })
              }
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dday: { color: colors.primary, fontSize: 30, fontWeight: "900", minWidth: 72 },
  name: { flex: 1, color: colors.text, fontSize: font.title, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
  label: { color: colors.text, fontSize: font.body, fontWeight: "700", flex: 1 },
  warn: { color: colors.warning, fontSize: font.sub, fontWeight: "600" },
  btns: { flexDirection: "row", gap: space.sm },
});
