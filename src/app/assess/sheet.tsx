import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Card, EmptyView, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getAssessSheet, getCourseReportLinks, NetworkError, putAssessScore, type AssessSheet } from "@/lib/api";
import { ReportDownloads } from "@/components/ReportDownloads";
import { applied, assessErrorKey } from "@/lib/assess";
import { colors, font, radius, scoreColor, space } from "@/theme";
import { KindPill, WeightSum } from "@/components/AssessParts";

const NAME_W = 92;
const CELL_W = 74;

/** 반 평가표: 교육생 × 평가 항목. 칸 = 받은 점수(100점 만점), 작은 숫자 = 반영 점수. 교사는 칸을 눌러 점수 입력 */
export default function AssessSheetScreen() {
  const { t } = useTranslation();
  const { course } = useLocalSearchParams<{ course: string }>();
  const [d, setD] = useState<AssessSheet | null>(null);
  const [failed, setFailed] = useState(false);
  const [cell, setCell] = useState<{ uid: string; item: string } | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    getAssessSheet(course)
      .then(setD)
      .catch(() => setFailed(true));
  }, [course]);
  useFocusEffect(load);

  if (failed && !d) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!d) return <Screen><LoadingView /></Screen>;
  if (!d.items.length) return <Screen><EmptyView icon="grid-outline" text={t("as_items_empty")} /></Screen>;

  const sel = cell ? { row: d.rows.find((r) => r.id === cell.uid), item: d.items.find((i) => i.id === cell.item) } : null;
  return (
    <Screen>
      <Stack.Screen options={{ title: `${t("as_sheet_title")} · ${d.course.name}` }} />
      <WeightSum sum={d.weight_sum} />
      {sel?.row && sel.item ? (
        <ScoreEditor
          key={`${cell!.uid}-${cell!.item}`}
          name={sel.row.name}
          itemName={sel.item.name}
          itemId={sel.item.id}
          uid={sel.row.id}
          kind={sel.item.kind}
          current={sel.row.scores[sel.item.id]?.score ?? null}
          source={sel.row.scores[sel.item.id]?.source}
          onDone={(changed) => (setCell(null), changed && load())}
        />
      ) : null}
      <Card style={{ padding: 0, overflow: "hidden" }}>
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View>
            <View style={[styles.tr, styles.thead]}>
              <Text style={[styles.th, { width: NAME_W, textAlign: "left" }]}>{t("as_col_name")}</Text>
              {d.items.map((i) => (
                <View key={i.id} style={[styles.thBox, { width: CELL_W }]}>
                  <Text style={styles.th} numberOfLines={2}>{i.name}</Text>
                  <Text style={styles.thSub}>{t("as_weightN", { n: i.weight })}</Text>
                </View>
              ))}
              <View style={[styles.thBox, { width: CELL_W }]}>
                <Text style={styles.th}>{t("as_total")}</Text>
                <Text style={styles.thSub}>{t("as_of", { n: d.weight_sum })}</Text>
              </View>
            </View>
            {d.rows.map((r) => (
              <View key={r.id} style={styles.tr}>
                <Text style={[styles.nameCell, { width: NAME_W }]} numberOfLines={1}>{r.name}</Text>
                {d.items.map((i) => {
                  const s = r.scores[i.id];
                  const on = cell?.uid === r.id && cell.item === i.id;
                  return (
                    <Pressable
                      key={i.id}
                      disabled={!d.can_grade}
                      onPress={() => setCell(on ? null : { uid: r.id, item: i.id })}
                      style={[styles.td, { width: CELL_W }, on && styles.tdOn]}
                      accessibilityRole={d.can_grade ? "button" : undefined}
                      accessibilityLabel={`${r.name} ${i.name} ${s ? s.score : "—"}`}
                    >
                      <Text style={[styles.score, { color: s ? scoreColor(s.score) : colors.faint }]}>{s ? s.score : "—"}</Text>
                      {s ? <Text style={styles.appliedText}>{applied(s.score, i.weight)}</Text> : null}
                    </Pressable>
                  );
                })}
                <View style={[styles.td, { width: CELL_W }]}>
                  <Text style={styles.total}>{r.total}</Text>
                  {r.missing ? <Text style={styles.missing}>{t("as_missingN", { n: r.missing })}</Text> : null}
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      </Card>
      <View style={styles.legend}>
        <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
        <Text style={[styles.small, { flex: 1 }]}>{t(d.can_grade ? "as_sheet_legendEdit" : "as_sheet_legend")}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {d.items.map((i) => (
          <View key={i.id} style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
            <KindPill kind={i.kind} />
            <Text style={styles.small}>{i.name}</Text>
          </View>
        ))}
      </View>
      <ReportDownloads title={t("ex_report_course")} hint={t("ex_report_courseHint")} getLinks={() => getCourseReportLinks(d.course.id)} />
    </Screen>
  );
}

function ScoreEditor({
  name,
  itemName,
  itemId,
  uid,
  kind,
  current,
  source,
  onDone,
}: {
  name: string;
  itemName: string;
  itemId: string;
  uid: string;
  kind: "theory" | "practice";
  current: number | null;
  source?: string;
  onDone: (changed: boolean) => void;
}) {
  const { t } = useTranslation();
  const [v, setV] = useState(current == null ? "" : String(current));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (clear = false) => {
    setErr("");
    const n = Number(v.replace(",", "."));
    if (!clear && (!v.trim() || !Number.isFinite(n) || n < 0 || n > 100)) return setErr(t("as_err_score"));
    setBusy(true);
    try {
      await putAssessScore(itemId, uid, clear ? null : n);
      onDone(true);
    } catch (e) {
      setErr(t(assessErrorKey(e instanceof NetworkError ? e.detail?.code : undefined)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={{ gap: space.sm, borderWidth: 1.5, borderColor: colors.primary }}>
      <Text style={styles.editTitle}>{`${name} · ${itemName}`}</Text>
      {kind === "practice" ? <Text style={styles.small}>{t(source === "practice" ? "as_sheet_fromPhoto" : "as_sheet_practiceManual")}</Text> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <TextInput
          style={styles.input}
          value={v}
          onChangeText={setV}
          keyboardType="decimal-pad"
          maxLength={5}
          autoFocus
          placeholder="0~100"
          placeholderTextColor={colors.faint}
          accessibilityLabel={t("as_grade_score")}
        />
        <Text style={styles.small}>/ 100</Text>
      </View>
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("common_cancel")} variant="secondary" disabled={busy} onPress={() => onDone(false)} />
        </View>
        {current != null ? (
          <View style={{ flex: 1 }}>
            <AppButton label={t("as_sheet_clear")} variant="secondary" disabled={busy} onPress={() => save(true)} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <AppButton label={t("as_save")} icon="checkmark" disabled={busy} onPress={() => save()} />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  tr: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border },
  thead: { borderTopWidth: 0, backgroundColor: colors.cardAlt },
  th: { color: colors.muted, fontSize: 12, fontWeight: "800", textAlign: "center", paddingHorizontal: 6, paddingTop: 6 },
  thBox: { alignItems: "center", paddingBottom: 6 },
  thSub: { color: colors.faint, fontSize: 11 },
  nameCell: { color: colors.text, fontSize: font.sub, fontWeight: "700", paddingHorizontal: 8, paddingVertical: 10 },
  td: { alignItems: "center", justifyContent: "center", paddingVertical: 6 },
  tdOn: { backgroundColor: colors.primaryDim },
  score: { fontSize: font.body, fontWeight: "800" },
  appliedText: { color: colors.faint, fontSize: 11 },
  total: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  missing: { color: colors.warning, fontSize: 11 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  legend: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  editTitle: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  input: {
    width: 100,
    color: colors.text,
    fontSize: 18,
    textAlign: "right",
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
});
