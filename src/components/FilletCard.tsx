import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui";
import type { FilletResult } from "@/lib/api";
import { keepWords } from "@/lib/words";
import { colors, radius, space } from "@/theme";

/** 결과 화면: 평판 필렛 레이저 단면 (박사 2026-12-16). 위에서부터 부등각장 → 오목 → 볼록 판정, 그다음 참고값.
 * 기준값은 모두 예시 (서버 engine/fillet.py). 사진 1장이라 판정이 나오면 "게이지로 확인" 안내를 같이 띄운다. */
export function FilletCard({ f, onRetake }: { f: FilletResult; onRetake?: () => void }) {
  const { t } = useTranslation();
  const mm = (v: number | null | undefined) => (v == null ? "-" : v.toFixed(1));

  if (f.status !== "ok") {
    const key =
      f.reason === "markers" ? "fl_retake_markers"
      : f.reason === "lines" ? "fl_retake_lines"
      : f.reason === "small" ? "fl_retake_small"
      : f.reason === "quality" ? "fl_retake_quality"
      : "fl_error";
    return (
      <Card style={{ ...styles.card, borderColor: colors.danger }}>
        <Text style={styles.title}>{t("fl_title")}</Text>
        <Text style={styles.redText}>{t(key)}</Text>
        {onRetake ? (
          <Text style={styles.link} onPress={onRetake} accessibilityRole="button">
            {t("result_tryAgain")}
          </Text>
        ) : null}
      </Card>
    );
  }

  const c = f.criteria;
  const rows: { bad: boolean; text: string }[] = [
    {
      bad: !!f.unequal,
      text: f.unequal
        ? t("fl_unequal", { d: mm(Math.abs(f.leg_diff ?? 0)), lim: c?.unequal_mm ?? 2 })
        : t("fl_unequalOk", { d: mm(Math.abs(f.leg_diff ?? 0)) }),
    },
    {
      bad: !!f.concave,
      text: f.concave ? t("fl_concave", { d: mm(f.throat_short) }) : t("fl_concaveOk"),
    },
    {
      bad: !!f.convex_over,
      text: f.convex_over
        ? t("fl_convex", { d: mm(f.convex), lim: mm(f.convex_limit) })
        : t("fl_convexOk", { d: mm(f.convex), lim: mm(f.convex_limit) }),
    },
  ];
  const any = rows.some((r) => r.bad);
  return (
    <Card style={any ? { ...styles.card, borderColor: colors.warning } : styles.card}>
      <Text style={styles.title}>{t("fl_title")}</Text>
      {rows.map((r, i) => (
        <View key={i} style={styles.row}>
          <Ionicons
            name={r.bad ? "alert-circle" : "checkmark-circle"}
            size={18}
            color={r.bad ? colors.warning : colors.success}
          />
          <Text style={[styles.rowText, r.bad && { color: colors.warning, fontWeight: "700" }]}>{r.text}</Text>
        </View>
      ))}
      <View style={styles.refBox}>
        <Text style={styles.refTitle}>{t("fl_refTitle")}</Text>
        <Text style={styles.ref}>
          {t("fl_legFlange")} {mm(f.leg_flange)} mm · {t("fl_legWeb")} {mm(f.leg_web)} mm · {t("fl_throat")} {mm(f.throat)} mm
        </Text>
        <ThroatNote f={f} />
      </View>
      {any ? <Text style={styles.warnText}>{t("fl_gauge")}</Text> : null}
      {f.lens === "ultrawide" ? <Text style={styles.redText}>{t("fl_ultrawide")}</Text> : null}
      <Text style={styles.note}>{t("fl_example")}</Text>
    </Card>
  );
}

/** 볼록한 부분을 빼서 목두께가 달라졌는지 (화면에 보이는 0.1mm 단위로) */
export const hasBulge = (f: FilletResult) => f.throat != null && f.throat_actual != null && f.throat_actual - f.throat > 0.05;

/** 목두께를 어떻게 쟀는지. 부등각장일 때만 근거를 보여 준다 (박사 2026-12-25). 45° 로 잰 예전 결과는 예전 안내 그대로 */
export function ThroatNote({ f }: { f: FilletResult }) {
  const { t } = useTranslation();
  if (f.throat_method !== "effective") return f.unequal ? <Text style={styles.note}>{t("fl_throatRef")}</Text> : null;
  return (
    <>
      {f.unequal ? <Text style={styles.code}>{keepWords(t("fl_throatCode"))}</Text> : null}
      {hasBulge(f) ? <Text style={styles.note}>{keepWords(t("fl_throatActual", { v: f.throat_actual!.toFixed(1) }))}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs, borderWidth: 1, borderColor: colors.border },
  title: { color: colors.text, fontWeight: "800", fontSize: 15 },
  row: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  rowText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20 },
  refBox: { backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm, gap: 2 },
  refTitle: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  ref: { color: colors.text, fontSize: 14 },
  note: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  code: { color: colors.text, fontSize: 13, lineHeight: 19 },
  warnText: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  redText: { color: colors.danger, fontSize: 13, lineHeight: 19, fontWeight: "700" },
  link: { color: colors.primaryText, fontWeight: "700", fontSize: 14 },
});
