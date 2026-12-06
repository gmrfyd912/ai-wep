import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { Conditions, dday, examTime, LevelLegend, LevelPill, MockView, Pill, PosResults, ReadinessView, resultColor, ResultPill, testName } from "@/components/Cert";
import { AppButton, Card, DangerZone, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  CERT_DEFECTS,
  CERT_STAGES,
  certErrorKey,
  certMock,
  deleteCertExam,
  getCertExam,
  markCertMock,
  passRestCert,
  putCertResult,
  type CertDefect,
  type CertExamView,
  type CertLevel,
  type CertPosResult,
  type CertTaker,
} from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

const LEVEL_ORDER: CertLevel[] = ["help", "few", "soon", "ready"];

/** 선급 시험 한 개 (교사·행정·관리자): 응시자마다 준비 상태·모의 기량평가·실제 결과 입력 */
export default function CertExamScreen() {
  const { t } = useTranslation();
  const p = useLocalSearchParams<{ id?: string }>();
  const id = typeof p.id === "string" ? p.id : "";
  const [d, setD] = useState<CertExamView | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [sure, setSure] = useState<"" | "rest" | "reset" | "delete">("");

  const load = useCallback(() => {
    if (!id) return;
    setErr("");
    getCertExam(id)
      .then(setD)
      .catch((e) => setErr(t(certErrorKey(e) as "error_network")));
  }, [id, t]);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d || !d.test) return <LoadingView />;
  const test = d.test;
  const edit = d.can_edit;
  const mockOn = !!d.mock.started_at && !d.mock.ended_at;
  const waiting = d.students.filter((s) => !s.result).length;

  const run = async (f: () => Promise<unknown>) => {
    setErr("");
    try {
      await f();
      load();
    } catch (e) {
      setErr(t(certErrorKey(e) as "error_network"));
    }
  };
  const twice = (k: "rest" | "reset" | "delete", f: () => Promise<unknown>) => {
    if (sure !== k) return setSure(k);
    setSure("");
    return run(f);
  };

  return (
    <Screen>
      <Card style={{ gap: space.sm }}>
        <View style={styles.row}>
          {!d.done ? <Text style={styles.dday}>{dday(t, d.days_left)}</Text> : null}
          <Text style={styles.title}>{testName(test)}</Text>
          {d.retry_of ? <Pill text={t("ce_retry")} tint={[colors.warningDim, colors.warning]} /> : null}
        </View>
        <Text style={styles.sub}>{[d.course.name, examTime(d.exam_at), d.place].filter(Boolean).join(" · ")}</Text>
        {d.note ? <Text style={styles.sub}>{d.note}</Text> : null}
        <Conditions test={test} std={d.std_minutes} />
      </Card>

      {/* 준비 상태 숫자 */}
      <SectionTitle>{t("ce_readiness")}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        {d.rules_on ? (
          <>
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              {LEVEL_ORDER.map((lv) => (
                <View key={lv} style={styles.row}>
                  <LevelPill level={lv} />
                  <Text style={styles.num}>{d.levels[lv] ?? 0}</Text>
                </View>
              ))}
            </View>
            <LevelLegend s={d.settings} />
          </>
        ) : (
          <Text style={styles.sub}>{t("ce_noRules")}</Text>
        )}
      </Card>

      {/* 모의 기량평가 */}
      {edit ? (
        <>
          <SectionTitle>{t("ce_mockTitle")}</SectionTitle>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.sub}>
              {mockOn
                ? t("ce_mockRunning", { at: examTime(d.mock.started_at!) })
                : d.mock.started_at
                  ? t("ce_mockEnded", { at: examTime(d.mock.ended_at!) })
                  : t("ce_mockHow")}
            </Text>
            <View style={styles.btns}>
              {mockOn ? (
                <AppButton label={t("ce_mockStop")} icon="stop-circle-outline" onPress={() => run(() => certMock(id, "stop"))} />
              ) : (
                <AppButton label={t("ce_mockStart")} icon="play-circle-outline" onPress={() => run(() => certMock(id, "start"))} />
              )}
              {d.mock.started_at ? (
                <AppButton
                  label={t(sure === "reset" ? "ce_mockResetSure" : "ce_mockReset")}
                  variant="secondary"
                  icon="refresh"
                  onPress={() => twice("reset", () => certMock(id, "reset"))}
                />
              ) : null}
            </View>
          </Card>
        </>
      ) : null}

      {/* 응시자 */}
      <SectionTitle>{t("ce_takers", { n: d.students.length })}</SectionTitle>
      {edit && waiting && d.days_left <= 0 ? (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.sub}>{t("ce_restHint", { n: waiting })}</Text>
          <AppButton
            label={t(sure === "rest" ? "ce_restSure" : "ce_rest", { n: waiting })}
            variant="secondary"
            icon="checkmark-done"
            onPress={() => twice("rest", () => passRestCert(id))}
          />
        </Card>
      ) : null}
      {d.students.map((s) => (
        <TakerCard
          key={s.id}
          s={s}
          d={d}
          open={open === s.id}
          onToggle={() => setOpen(open === s.id ? null : s.id)}
          onSaved={load}
        />
      ))}

      {err ? <Text style={styles.err}>{err}</Text> : null}

      {edit ? (
        <>
          <View style={styles.btns}>
            <AppButton label={t("ce_editExam")} variant="secondary" icon="create-outline" onPress={() => router.push({ pathname: "/cert-exam-edit", params: { id } })} />
            {d.fail + d.absent > 0 ? (
              <AppButton label={t("ce_makeRetry")} variant="secondary" icon="repeat" onPress={() => router.push({ pathname: "/cert-exam-edit", params: { retry: id } })} />
            ) : null}
          </View>
          <DangerZone>
            <Text style={styles.sub}>{t("ce_deleteHint")}</Text>
            <AppButton
              label={t(sure === "delete" ? "ce_deleteSure" : "ce_delete")}
              variant="danger"
              icon="trash-outline"
              onPress={() =>
                twice("delete", async () => {
                  await deleteCertExam(id);
                  router.back();
                })
              }
            />
          </DangerZone>
        </>
      ) : null}
    </Screen>
  );
}

/** 응시자 한 명: 접힌 줄(이름·준비 상태·결과) → 펼치면 자세별 준비·모의 결과(교사 확정)·실제 결과 입력 */
function TakerCard({ s, d, open, onToggle, onSaved }: { s: CertTaker; d: CertExamView; open: boolean; onToggle: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const edit = d.can_edit;
  return (
    <Card style={{ gap: space.sm }}>
      <Pressable onPress={onToggle} style={styles.row} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Avatar url={s.avatar_url} cacheKey={s.avatar_key} name={s.name} size={34} />
        <Text style={styles.name} numberOfLines={1}>{s.name}</Text>
        {s.result ? <ResultPill result={s.result} /> : s.readiness ? <LevelPill level={s.readiness.level} /> : null}
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} />
      </Pressable>
      {!open && s.result ? <PosResults x={s} /> : null}
      {open ? (
        <View style={{ gap: space.md }}>
          <View style={{ gap: 4 }}>
            <Text style={styles.label}>{t("ce_readiness")}</Text>
            <ReadinessView r={s.readiness} />
          </View>
          {s.mock ? (
            <View style={{ gap: 4 }}>
              <Text style={styles.label}>{t("ce_mockTitle")}</Text>
              <MockView m={s.mock} std={d.std_minutes} />
              {edit
                ? s.mock
                    .filter((m) => m.submission_id)
                    .map((m) => (
                      <View key={m.position} style={styles.row}>
                        <Text style={styles.pos}>{m.position}</Text>
                        <Text style={styles.sub}>{t("ce_mockMark")}</Text>
                        {(["pass", "fail"] as const).map((r) => (
                          <Chip
                            key={r}
                            on={m.teacher === r}
                            label={t(`ce_res_${r}`)}
                            tint={resultColor(r)}
                            onPress={() => markCertMock(d.id, s.id, m.position, m.teacher === r ? null : r).then(onSaved, onSaved)}
                          />
                        ))}
                      </View>
                    ))
                : null}
            </View>
          ) : null}
          {edit ? <ResultEditor s={s} d={d} onSaved={onSaved} /> : s.result ? <PosResults x={s} /> : null}
          {s.note ? <Text style={styles.sub}>{s.note}</Text> : null}
        </View>
      ) : null}
    </Card>
  );
}

function ResultEditor({ s, d, onSaved }: { s: CertTaker; d: CertExamView; onSaved: () => void }) {
  const { t } = useTranslation();
  const positions = d.test?.positions.length ? d.test.positions : ["-"];
  const [absent, setAbsent] = useState(s.result === "absent");
  const [pos, setPos] = useState<Record<string, CertPosResult>>(() =>
    Object.fromEntries(positions.map((p) => [p, s.positions[p] ?? { result: null, stage: null, defects: [] }])),
  );
  const [note, setNote] = useState(s.note);
  const [msg, setMsg] = useState("");
  const set = (p: string, v: Partial<CertPosResult>) => {
    setMsg("");
    setPos((x) => ({ ...x, [p]: { ...x[p], ...v } }));
  };
  const save = async () => {
    setMsg("");
    try {
      await putCertResult(d.id, s.id, { absent, positions: absent ? {} : pos, note });
      setMsg(t("ce_saved"));
      onSaved();
    } catch (e) {
      setMsg(t(certErrorKey(e) as "error_network"));
    }
  };
  return (
    <View style={{ gap: space.sm }}>
      <Text style={styles.label}>{t("ce_resultTitle")}</Text>
      <Text style={styles.small}>{t("ce_resultHow")}</Text>
      <Pressable onPress={() => setAbsent(!absent)} style={styles.row} accessibilityRole="checkbox" accessibilityState={{ checked: absent }}>
        <Ionicons name={absent ? "checkbox" : "square-outline"} size={20} color={absent ? colors.primary : colors.faint} />
        <Text style={styles.sub}>{t("ce_absent")}</Text>
      </Pressable>
      {!absent
        ? positions.map((p) => {
            const r = pos[p];
            return (
              <View key={p} style={styles.posBox}>
                <View style={styles.row}>
                  <Text style={styles.pos}>{p === "-" ? "" : p}</Text>
                  {(["pass", "fail"] as const).map((x) => (
                    <Chip key={x} on={r.result === x} label={t(`ce_res_${x}`)} tint={resultColor(x)} onPress={() => set(p, { result: r.result === x ? null : x })} />
                  ))}
                </View>
                {r.result === "fail" ? (
                  <>
                    <Text style={styles.small}>{t("ce_failStage")}</Text>
                    <View style={styles.wrap}>
                      {CERT_STAGES.filter((st) => st === "visual" || st === (d.test?.next_test ?? "ut")).map((st) => (
                        <Chip key={st} on={r.stage === st} label={t(`ce_stage_${st}`)} onPress={() => set(p, { stage: r.stage === st ? null : st })} />
                      ))}
                    </View>
                    <Text style={styles.small}>{t("ce_failDefects")}</Text>
                    <View style={styles.wrap}>
                      {CERT_DEFECTS.map((k: CertDefect) => {
                        const on = r.defects.includes(k);
                        return (
                          <Chip
                            key={k}
                            on={on}
                            label={t(`ce_def_${k}`)}
                            onPress={() => set(p, { defects: on ? r.defects.filter((y) => y !== k) : [...r.defects, k] })}
                          />
                        );
                      })}
                    </View>
                  </>
                ) : null}
              </View>
            );
          })
        : null}
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder={t("ce_resultNote")}
        placeholderTextColor={colors.faint}
        style={styles.input}
        maxLength={300}
        accessibilityLabel={t("ce_resultNote")}
      />
      <AppButton label={t("ce_saveResult")} icon="checkmark" onPress={save} />
      {msg ? <Text style={styles.sub}>{msg}</Text> : null}
    </View>
  );
}

function Chip({ on, label, onPress, tint }: { on: boolean; label: string; onPress: () => void; tint?: [string, string] }) {
  const bg = on ? (tint ? tint[0] : colors.primary) : colors.cardAlt;
  const fg = on ? (tint ? tint[1] : "#fff") : colors.text;
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, { backgroundColor: bg, borderColor: on && tint ? tint[1] : colors.border }]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      hitSlop={4}
    >
      <Text style={[styles.chipText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  btns: { gap: space.sm },
  dday: { color: colors.primary, fontSize: font.title, fontWeight: "900" },
  title: { flex: 1, color: colors.text, fontSize: font.title, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  num: { color: colors.text, fontSize: font.title, fontWeight: "800", marginRight: space.sm },
  name: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "700" },
  label: { color: colors.text, fontSize: font.sub, fontWeight: "800" },
  pos: { color: colors.text, fontSize: font.body, fontWeight: "800", minWidth: 36 },
  posBox: { gap: 6, padding: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  chip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: font.sub, fontWeight: "700" },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 10, color: colors.text, fontSize: font.body },
  err: { color: colors.danger, fontSize: font.sub },
});
