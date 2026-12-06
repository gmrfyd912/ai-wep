import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { MiniCard, TINT } from "@/components/tiles";
import { Card } from "@/components/ui";
import {
  getCertMe,
  getCertSummary,
  type CertLevel,
  type CertMe,
  type CertMock,
  type CertPosResult,
  type CertReadiness,
  type CertResult,
  type CertRules,
  type CertSummary,
  type CertTest,
} from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 준비 상태 → [바탕색, 글자색] (준비됨 초록, 조금 더 주황, 도움 필요 빨강, 사진 부족·규정 없음 회색) */
export function levelColor(l: CertLevel | null | undefined): [string, string] {
  if (l === "ready") return [colors.successDim, colors.success];
  if (l === "soon") return [colors.warningDim, colors.warning];
  if (l === "help") return [colors.dangerDim, colors.danger];
  return [colors.cardAlt, colors.muted];
}

export function resultColor(r: CertResult | "pass" | "fail" | null | undefined): [string, string] {
  if (r === "pass") return [colors.successDim, colors.success];
  if (r === "fail") return [colors.dangerDim, colors.danger];
  return [colors.cardAlt, colors.muted];
}

export function Pill({ text, tint }: { text: string; tint: [string, string] }) {
  return (
    <View style={[styles.pill, { backgroundColor: tint[0] }]}>
      <Text style={[styles.pillText, { color: tint[1] }]}>{text}</Text>
    </View>
  );
}

export const LevelPill = ({ level }: { level: CertLevel | null | undefined }) => {
  const { t } = useTranslation();
  return <Pill text={t(`ce_lv_${level ?? "few"}`)} tint={levelColor(level)} />;
};

export const ResultPill = ({ result }: { result: CertResult | null | undefined }) => {
  const { t } = useTranslation();
  return <Pill text={t(`ce_res_${result ?? "none"}`)} tint={resultColor(result)} />;
};

/** "D-3" · "오늘" · "끝남" */
export const dday = (t: TFunction, n: number) => (n > 0 ? `D-${n}` : n === 0 ? t("ce_today") : t("ce_past"));

export function examTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const testName = (x: Pick<CertTest, "test_no" | "code"> | null | undefined) => (x ? `${x.test_no} ${x.code}`.trim() : "");

/** 준비 상태 범례 한 줄 */
export function LevelLegend({ s }: { s?: CertRules }) {
  const { t } = useTranslation();
  if (!s) return null;
  return <Text style={styles.small}>{t("ce_levelHow", { n: s.recent, ready: s.ready_pct, soon: s.soon_pct, min: s.min_photos })}</Text>;
}

/** 자세마다 준비 상태: 2G ■■■■■■■■□□ 8/10 통과 · 자주 나온 결함 */
export function ReadinessView({ r, compact }: { r: CertReadiness | null | undefined; compact?: boolean }) {
  const { t } = useTranslation();
  if (!r) return null;
  if (r.level === "no_rules") return <Text style={styles.small}>{t("ce_noRules")}</Text>;
  return (
    <View style={{ gap: compact ? 4 : space.sm }}>
      {r.positions.map((p) => {
        const [, fg] = levelColor(p.level);
        return (
          <View key={p.position} style={{ gap: 2 }}>
            <View style={styles.posRow}>
              <Text style={styles.pos}>{p.position}</Text>
              <View style={styles.bar}>
                {Array.from({ length: Math.max(p.n, 1) }).map((_, i) => (
                  <View key={i} style={[styles.dot, { backgroundColor: i < p.pass ? fg : colors.border }]} />
                ))}
              </View>
              <Text style={[styles.count, { color: fg }]}>{p.n ? t("ce_passOf", { pass: p.pass, n: p.n }) : t("ce_noPhoto")}</Text>
            </View>
            {!compact && p.defects.length ? (
              <Text style={styles.small}>
                {t("ce_oftenDefects")}: {p.defects.map(([k, n]) => `${t(`rules_item_${k}`, { defaultValue: k })} ${n}`).join(", ")}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** 모의 기량평가 결과: 자세마다 예비판정·걸린 시간(기준보다 늦으면 표시만)·교사 확정 */
export function MockView({ m, std }: { m: CertMock[] | null | undefined; std: number }) {
  const { t } = useTranslation();
  if (!m) return null;
  return (
    <View style={{ gap: 4 }}>
      {m.map((x) => (
        <View key={x.position} style={styles.posRow}>
          <Text style={styles.pos}>{x.position}</Text>
          {x.submission_id ? (
            <>
              <Pill text={t(`ce_verdict_${x.verdict ?? "none"}`)} tint={x.verdict === "pass" ? resultColor("pass") : x.verdict === "fail" ? resultColor("fail") : levelColor("soon")} />
              <Text style={[styles.small, x.over > 0 && { color: colors.warning }]}>
                {x.over > 0 ? t("ce_mockOver", { m: x.minutes, std, over: x.over }) : t("ce_mockMin", { m: x.minutes })}
              </Text>
              {x.teacher ? <Pill text={t("ce_mockTeacher", { r: t(`ce_res_${x.teacher}`) })} tint={resultColor(x.teacher)} /> : null}
            </>
          ) : (
            <Text style={styles.small}>{t("ce_mockNone")}</Text>
          )}
        </View>
      ))}
    </View>
  );
}

/** 실제 결과: 자세마다 합격·불합격 (떨어진 단계·결함) */
export function PosResults({ x }: { x: { result: string | null; positions: Record<string, CertPosResult> } }) {
  const { t } = useTranslation();
  if (x.result === "absent") return null;
  return (
    <View style={{ gap: 2 }}>
      {Object.entries(x.positions).map(([p, r]) => (
        <Text key={p} style={[styles.small, r.result === "fail" && { color: colors.danger }]}>
          {p} {t(`ce_res_${r.result ?? "none"}`)}
          {r.result === "fail" && (r.stage || r.defects.length)
            ? ` (${[r.stage ? t(`ce_stage_${r.stage}`) : "", ...r.defects.map((k) => t(`ce_def_${k}`))].filter(Boolean).join(", ")})`
            : ""}
        </Text>
      ))}
    </View>
  );
}

/** 시험 조건 (재질·공정·자세·두께·다음 검사·기준 시간) */
export function Conditions({ test, std, showRange = true }: { test: CertTest; std?: number; showRange?: boolean }) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    [t("ce_c_product"), `${t(`work_${test.product}`)} · ${t(`ce_joint_${test.joint}`)}${test.auto ? ` · ${t("ce_auto")}` : ""}`],
    [t("ce_c_material"), test.material],
    [t("ce_c_process"), test.process],
    [t("ce_c_position"), test.positions.join(" + ") || "—"],
    [t("ce_c_thickness"), [test.thickness, test.diameter && test.diameter !== "-" ? test.diameter : ""].filter(Boolean).join(" · ")],
    [t("ce_c_filler"), test.filler],
    [t("ce_c_next"), `${t("ce_stage_visual")} → ${t(`ce_stage_${test.next_test ?? "ut"}`)}`],
  ];
  if (std) rows.push([t("ce_c_std"), t("ce_minutes", { n: std })]);
  return (
    <View style={{ gap: 4 }}>
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <View key={k} style={styles.kv}>
          <Text style={styles.k}>{k}</Text>
          <Text style={styles.v}>{v}</Text>
        </View>
      ))}
      {showRange && (test.q_positions || test.q_thickness) ? (
        <Text style={styles.small}>{t("ce_rangeLine", { pos: test.q_positions || "—", th: test.q_thickness || "—" })}</Text>
      ) : null}
    </View>
  );
}

/** 교육생 홈: 다가오는 선급 시험 D-day 카드 (결과 전 시험만, 끄면 안 보임) */
export function CertHomeCard() {
  const { t } = useTranslation();
  const [d, setD] = useState<CertMe | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getCertMe()
        .then((r) => alive && setD(r))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, []),
  );
  const up = (d?.exams ?? []).filter((x) => !x.result && x.days_left >= 0);
  if (!d?.on || d.need_sql || !up.length) return null;
  return (
    <Card style={styles.home} onPress={() => router.push("/cert")}>
      <View style={styles.homeHead}>
        <Ionicons name="ribbon-outline" size={22} color={colors.primary} />
        <Text style={styles.homeTitle}>{t("ce_homeTitle")}</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.faint} />
      </View>
      {up.slice(0, 3).map((x) => (
        <View key={x.id} style={styles.homeRow}>
          <Text style={styles.dday}>{dday(t, x.days_left)}</Text>
          <Text style={styles.homeName} numberOfLines={1}>{testName(x.test)}</Text>
          {x.readiness ? <LevelPill level={x.readiness.level} /> : null}
        </View>
      ))}
    </Card>
  );
}

/** 교사 반 보드: 다가오는 선급 시험과 준비 상태 숫자. 누르면 시험 관리 */
export function CertBoardCard({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const [d, setD] = useState<CertSummary | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getCertSummary(courseId)
        .then((r) => alive && setD(r))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, [courseId]),
  );
  if (!d?.on || d.need_sql) return null;
  const n = d.next;
  const desc = n
    ? `${testName(n.test)} · ${dday(t, n.days_left)}\n${t("ce_boardLevels", { ready: n.levels.ready, soon: n.levels.soon, help: n.levels.help, few: n.levels.few })}`
    : t("ce_boardNone");
  return (
    <MiniCard
      icon="ribbon-outline"
      tint={n && n.levels.help ? TINT.red : n ? TINT.blue : TINT.navy}
      title={t("ce_title")}
      desc={desc}
      onPress={() => router.push({ pathname: "/cert-course", params: { course: courseId } })}
    />
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: "flex-start" },
  pillText: { fontSize: font.min, fontWeight: "700" },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 19 },
  posRow: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  pos: { color: colors.text, fontSize: font.body, fontWeight: "800", width: 40 },
  bar: { flexDirection: "row", gap: 3, flex: 1, minWidth: 80 },
  dot: { flex: 1, height: 10, borderRadius: 3, maxWidth: 18 },
  count: { fontSize: font.sub, fontWeight: "700" },
  kv: { flexDirection: "row", gap: space.sm },
  k: { color: colors.muted, fontSize: font.sub, width: 92 },
  v: { color: colors.text, fontSize: font.sub, fontWeight: "600", flex: 1 },
  home: { gap: space.sm, borderRadius: radius.md },
  homeHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  homeTitle: { flex: 1, color: colors.text, fontSize: font.title, fontWeight: "800" },
  homeRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dday: { color: colors.primary, fontSize: font.title, fontWeight: "900", minWidth: 56 },
  homeName: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "600" },
});
