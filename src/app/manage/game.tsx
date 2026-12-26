import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Screen } from "@/components/ui";
import {
  adminContestFinish,
  adminContestPair,
  adminGameStats,
  adminGetContest,
  adminSeasonFinish,
  getGameSettings,
  putGameSettings,
  type AdminContest,
  type AdminGameStats,
  type GameSettings,
} from "@/lib/api";
import { colors, radius, space } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/** 숫자 칸 순서 (서버 game.DEFAULTS 와 같은 이름) */
const NUMBER_KEYS = [
  "daily_done_steel",
  "daily_ok_rods",
  "daily_ok_rods_short",
  "redo_tech",
  "live_ok_rods",
  "tutor_ok_tech",
  "unit_done_tech",
  "unit_pages_pct",
  "unit_correct",
  "practice_steel",
  "home_bonus_steel",
  "home_bonus_tech",
  "lesson_quiz_steel",
  "lesson_quiz_tech",
  "guide_reward_steel",
  "pass_day_max",
  "pass_high_score",
  "pass_jump",
  "welcome_steel",
  "welcome_rods",
] as const;

/** 본관 승급 시험 칸 (종류별 문제 수 + 합격 개수) */
const EXAM_KEYS = ["hq_exam_ox", "hq_exam_mc", "hq_exam_word", "hq_exam_short", "hq_exam_pass"] as const;
/** 자재 조달 칸 (종류별 문제 수 + 1문제 보상 + 하루 횟수) */
const SUPPLY_KEYS = ["supply_ox", "supply_mc", "supply_word", "supply_steel", "supply_rods", "supply_day_max", "swap_rate", "swap_day_max"] as const;
/** 바다 지도·공격 칸 (약탈 %·하루 정찰 횟수). 같은 과정 공격 허용은 스위치 */
const RAID_KEYS = ["raid_loot_pct", "scout_day_max", "raid_day_max", "raid_shield_hours", "raid_newbie_days", "raid_level_gap",
  "raid_rest_days", "raid_defend_rods", "gift_amount", "gift_tech", "gift_recv_max",
  "contest_study_pct", "contest_day_cap", "contest_win_steel", "contest_win_rods", "contest_win_fame", "contest_join_steel", "season_keep_pct", "gift_fame", "staff_warn_attacks", "staff_warn_days",
  "raid_class_from", "raid_class_to", "raid_night_from", "raid_night_to", "crew_hurt_minutes", "land_shield_days"] as const;
/** 바다 지도·공격 켜기/끄기 스위치 */
const RAID_SWITCHES = ["raid_pvp", "raid_same_course", "raid_need_daily", "raid_time_lock", "gift_on", "contest_on", "season_on", "land_battle", "land_test"] as const;
const HOUR_KEYS = ["raid_class_from", "raid_class_to", "raid_night_from", "raid_night_to"];
const ALL_KEYS = [...NUMBER_KEYS, ...EXAM_KEYS, ...SUPPLY_KEYS, ...RAID_KEYS];
/** 방어 시설과 연결할 교재 장 (0 = 자동) */
const DEFENSE = ["battery", "missile", "mine", "asw", "radar", "wall"] as const;

/** 관리자: 웰디의 조선소 게임 설정 (켜기·공부 보상 숫자·장 완료 기준) */
export default function GameSettingsScreen() {
  useRoleGuide("gameSettings");
  const { t } = useTranslation();
  const [st, setSt] = useState<GameSettings | null>(null);
  const [defaults, setDefaults] = useState<GameSettings | null>(null);
  const [units, setUnits] = useState<string[]>([]);
  const [text, setText] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const fill = (s: GameSettings) => {
    setSt(s);
    setText(Object.fromEntries(ALL_KEYS.map((k) => [k, String(s[k] ?? "")])));
  };

  useEffect(() => {
    getGameSettings()
      .then((r) => {
        fill(r.settings);
        setDefaults(r.defaults);
        setUnits(r.units ?? []);
      })
      .catch(() => setMsg(t("gm_err_network")));
  }, [t]);

  const save = async (next: GameSettings) => {
    setSaving(true);
    setMsg("");
    try {
      const r = await putGameSettings(next);
      fill(r.settings);
      setMsg(t("gm_setSaved"));
    } catch {
      setMsg(t("gm_setBad"));
    } finally {
      setSaving(false);
    }
  };

  const saveNumbers = () => {
    if (!st) return;
    const next: GameSettings = { ...st };
    for (const k of ALL_KEYS) {
      const v = Number(text[k]);
      if (text[k] === "" || !Number.isFinite(v) || v < 0) {
        setMsg(t("gm_setBad"));
        return;
      }
      next[k] = Math.round(v);
    }
    const total = EXAM_KEYS.slice(0, 4).reduce((a, k) => a + Number(next[k]), 0);
    const pass = Number(next.hq_exam_pass);
    if (EXAM_KEYS.some((k) => Number(next[k]) > 20) || total < 1 || pass < 1 || pass > total) {
      setMsg(t("gm_setExamBad"));
      return;
    }
    const sTotal = SUPPLY_KEYS.slice(0, 3).reduce((a, k) => a + Number(next[k]), 0);
    if (SUPPLY_KEYS.slice(0, 3).some((k) => Number(next[k]) > 20) || sTotal < 1) {
      setMsg(t("gm_setSupplyBad"));
      return;
    }
    if (Number(next.raid_loot_pct) > 100 || Number(next.raid_shield_hours) > 72 || HOUR_KEYS.some((k) => Number(next[k]) > 24)) {
      setMsg(t("gm_setBad"));
      return;
    }
    save(next);
  };

  if (!st) {
    return <Screen>{msg ? <Body>{msg}</Body> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }
  const examTotal = EXAM_KEYS.slice(0, 4).reduce((a, k) => a + (Number(text[k]) || 0), 0);
  return (
    <Screen
      footer={
        <>
          {msg ? <Text style={{ color: colors.muted, textAlign: "center" }}>{msg}</Text> : null}
          <AppButton label={t("common_save")} icon="save-outline" disabled={saving} onPress={saveNumbers} />
        </>
      }
    >
      <Card>
        <View style={styles.row}>
          <Text style={styles.label}>{t("gm_setEnabled")}</Text>
          <Switch value={!!st.enabled} onValueChange={(v) => save({ ...st, enabled: v })} trackColor={{ true: colors.primary, false: colors.border }} />
        </View>
        <Text style={styles.hint}>{t("gm_setEnabledHint")}</Text>
      </Card>
      <Card>
        <View style={styles.row}>
          <Text style={[styles.label, { flex: 1 }]}>{t("gm_set_home_bonus_on")}</Text>
          <Switch
            value={st.home_bonus_on !== false}
            disabled={saving}
            onValueChange={(v) => save({ ...st, home_bonus_on: v })}
            trackColor={{ true: colors.primary, false: colors.border }}
          />
        </View>
        <Text style={styles.hint}>{t("gm_setHomeBonusHint")}</Text>
      </Card>
      <Card>
        <View style={styles.row}>
          <Text style={[styles.label, { flex: 1 }]}>{t("gm_set_lesson_quiz_on")}</Text>
          <Switch
            value={st.lesson_quiz_on !== false}
            disabled={saving}
            onValueChange={(v) => save({ ...st, lesson_quiz_on: v })}
            trackColor={{ true: colors.primary, false: colors.border }}
          />
        </View>
        <Text style={styles.hint}>{t("gm_setLessonQuizHint")}</Text>
      </Card>
      <Card>
        <View style={styles.row}>
          <Text style={[styles.label, { flex: 1 }]}>{t("gm_set_guide_reward_on")}</Text>
          <Switch
            value={st.guide_reward_on !== false}
            disabled={saving}
            onValueChange={(v) => save({ ...st, guide_reward_on: v })}
            trackColor={{ true: colors.primary, false: colors.border }}
          />
        </View>
        <Text style={styles.hint}>{t("gm_setGuideRewardHint")}</Text>
      </Card>
      <Body muted>{t("gm_setIntro")}</Body>
      <Card style={{ gap: space.sm }}>
        {NUMBER_KEYS.map((k) => (
          <View key={k} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(`gm_set_${k}`)}</Text>
              {defaults ? <Text style={styles.hint}>{t("gm_setDefault", { n: String(defaults[k]) })}</Text> : null}
            </View>
            <TextInput
              style={styles.input}
              value={text[k]}
              onChangeText={(v) => setText((old) => ({ ...old, [k]: v.replace(/[^0-9]/g, "") }))}
              keyboardType="number-pad"
            />
          </View>
        ))}
      </Card>
      <Text style={styles.section}>{t("gm_setExamTitle")}</Text>
      <Body muted>{t("gm_setExamHint", { total: examTotal })}</Body>
      <Card style={{ gap: space.sm }}>
        {EXAM_KEYS.map((k) => (
          <View key={k} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(`gm_set_${k}`)}</Text>
              {defaults ? <Text style={styles.hint}>{t("gm_setDefault", { n: String(defaults[k]) })}</Text> : null}
            </View>
            <TextInput
              style={styles.input}
              value={text[k]}
              onChangeText={(v) => setText((old) => ({ ...old, [k]: v.replace(/[^0-9]/g, "") }))}
              keyboardType="number-pad"
            />
          </View>
        ))}
      </Card>
      <Text style={styles.section}>{t("gm_setSupplyTitle")}</Text>
      <Body muted>{t("gm_setSupplyHint")}</Body>
      <Card style={{ gap: space.sm }}>
        {SUPPLY_KEYS.map((k) => (
          <View key={k} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(`gm_set_${k}`)}</Text>
              {defaults ? <Text style={styles.hint}>{t("gm_setDefault", { n: String(defaults[k]) })}</Text> : null}
            </View>
            <TextInput
              style={styles.input}
              value={text[k]}
              onChangeText={(v) => setText((old) => ({ ...old, [k]: v.replace(/[^0-9]/g, "") }))}
              keyboardType="number-pad"
            />
          </View>
        ))}
      </Card>
      <Text style={styles.section}>{t("gm_setRaidTitle")}</Text>
      <Body muted>{t("gm_setRaidHint")}</Body>
      <Card style={{ gap: space.sm }}>
        {RAID_SWITCHES.map((k) => (
          <View key={k} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(`gm_set_${k}`)}</Text>
              {defaults ? <Text style={styles.hint}>{t("gm_setDefault", { n: defaults[k] ? "ON" : "OFF" })}</Text> : null}
            </View>
            <Switch
              value={st[k] !== false}
              disabled={saving}
              onValueChange={(v) => save({ ...st, [k]: v })}
              trackColor={{ true: colors.primary, false: colors.border }}
            />
          </View>
        ))}
        {RAID_KEYS.map((k) => (
          <View key={k} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(`gm_set_${k}`)}</Text>
              {defaults ? <Text style={styles.hint}>{t("gm_setDefault", { n: String(defaults[k]) })}</Text> : null}
            </View>
            <TextInput
              style={styles.input}
              value={text[k]}
              onChangeText={(v) => setText((old) => ({ ...old, [k]: v.replace(/[^0-9]/g, "") }))}
              keyboardType="number-pad"
            />
          </View>
        ))}
      </Card>
      <StatsAdmin />
      <ContestAdmin />
      <SeasonAdmin />
      <Text style={styles.section}>{t("gm_setLinkTitle")}</Text>
      <Body muted>{t("gm_setLinkHint")}</Body>
      <Card style={{ gap: space.sm }}>
        {units.length === 0 ? <Text style={styles.hint}>{t("gm_setLinkNone")}</Text> : null}
        {units.length
          ? DEFENSE.map((d, i) => {
              const key = `link_${d}`;
              const n = Number(st[key] ?? 0);
              const auto = n < 1 || n > units.length;
              const title = auto ? t("gm_setLinkAuto", { title: `${(i % units.length) + 1}. ${units[i % units.length]}` }) : `${n}. ${units[n - 1]}`;
              return (
                <View key={d} style={styles.row}>
                  <Text style={styles.label}>{t(`gm_b_${d}`)}</Text>
                  <Pressable
                    disabled={saving}
                    onPress={() => save({ ...st, [key]: auto ? 1 : n >= units.length ? 0 : n + 1 })}
                    style={styles.pick}
                  >
                    <Text style={styles.pickText} numberOfLines={2}>
                      {title}
                    </Text>
                  </Pressable>
                </View>
              );
            })
          : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 4 },
  label: { color: colors.text, fontSize: 14 },
  section: { color: colors.text, fontSize: 16, fontWeight: "700", marginTop: space.sm },
  hint: { color: colors.muted, fontSize: 13 },
  pick: { flex: 1, maxWidth: 260, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.sm, paddingVertical: 6, paddingHorizontal: 10 },
  pickText: { color: colors.text, fontSize: 13, textAlign: "right" },
  input: {
    width: 90,
    color: colors.text,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 16,
    textAlign: "right",
  },
});

/** 주간 반 대항전: 이번 주 짝·점수 보기, 시험용 '지금 짝 정하기'·'지금 결과 내기' */
function ContestAdmin() {
  const { t } = useTranslation();
  const [v, setV] = useState<AdminContest | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    adminGetContest().then(setV).catch((e) => setErr(String((e as Error)?.message ?? e)));
  }, []);
  const run = async (fn: () => Promise<AdminContest>) => {
    setBusy(true);
    setErr("");
    try {
      setV(await fn());
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const fmt = (n: number | null) => (n === null || n === undefined ? "-" : Number.isInteger(n) ? String(n) : n.toFixed(1));
  return (
    <>
      <Text style={styles.section}>{t("gm_ac_title")}</Text>
      <Body muted>{t("gm_ac_hint")}</Body>
      <Card style={{ gap: space.sm }}>
        {v && !v.ready ? <Text style={styles.hint}>{t("gm_err_need_sql22")}</Text> : null}
        {v?.ready && v.rows.length === 0 ? <Text style={styles.hint}>{t("gm_ac_none")}</Text> : null}
        {v?.rows.map((r, i) => (
          <Text key={i} style={styles.label}>
            {r.rival ? `${r.course} ${fmt(r.score)} : ${fmt(r.rival_score)} ${r.rival}` : `${r.course} ${fmt(r.score)} · ${r.rival_score === null ? t("gm_ac_soloFirst") : t("gm_ac_solo", { goal: fmt(r.rival_score) })}`}
            {r.done ? ` · ${r.won ? t("gm_ac_won", { name: r.course }) : r.rival ? t("gm_ac_won", { name: r.rival }) : t("gm_ac_lost", { name: r.course })}` : ` · ${t("gm_ac_live")}`}
          </Text>
        ))}
        {err ? <Text style={{ color: colors.warning }}>{err}</Text> : null}
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <AppButton label={t("gm_ac_pair")} variant="secondary" disabled={busy} onPress={() => run(adminContestPair)} />
          <AppButton label={t("gm_ac_finish")} variant="secondary" disabled={busy || !v?.rows.some((r) => !r.done)} onPress={() => run(adminContestFinish)} />
        </View>
      </Card>
    </>
  );
}

/** 월 시즌: 시험용 '지금 시즌 끝내 보기' (이번 달 지금까지로 배지를 만들어 봄, 진짜 달이 끝나면 다시 계산) */
function SeasonAdmin() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const run = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await adminSeasonFinish();
      const icon: Record<string, string> = { gold: "🥇", silver: "🥈", bronze: "🥉" };
      setMsg(t("gm_as_done", { n: r.count }) + (r.top.length ? ` ${r.top.map((b) => `${icon[b.badge] ?? ""}${b.fame}`).join(" ")}` : ""));
    } catch (e) {
      setMsg(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Text style={styles.section}>{t("gm_as_title")}</Text>
      <Body muted>{t("gm_as_hint")}</Body>
      <Card style={{ gap: space.sm }}>
        {msg ? <Text style={styles.label}>{msg}</Text> : null}
        <AppButton label={t("gm_as_finish")} variant="secondary" disabled={busy} onPress={run} />
      </Card>
    </>
  );
}

/** 게임 통계: 최근 7일 전투 수, 해적 단계별 깬 사람, 본관 레벨, 창고 가득·자원 부족·수리 대기 */
function StatsAdmin() {
  const { t } = useTranslation();
  const [v, setV] = useState<AdminGameStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = async () => {
    setBusy(true);
    setErr("");
    try {
      setV(await adminGameStats());
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const max = v ? Math.max(1, ...v.days.map((d) => d.raid + d.pirate)) : 1;
  return (
    <>
      <Text style={styles.section}>{t("gm_gs_title")}</Text>
      <Body muted>{t("gm_gs_hint")}</Body>
      <Card style={{ gap: space.sm }}>
        {busy ? <ActivityIndicator color={colors.primary} /> : null}
        {err ? <Text style={{ color: colors.warning }}>{err}</Text> : null}
        {v ? (
          <>
            <Text style={styles.label}>{t("gm_gs_days")}</Text>
            <View style={{ gap: 3 }}>
              {v.days.map((d) => (
                <View key={d.day} style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                  <Text style={[styles.hint, { width: 42 }]}>{d.day.slice(5).replace("-", "/")}</Text>
                  <View style={{ flex: 1, flexDirection: "row", height: 12 }}>
                    <View style={{ width: `${(d.raid / max) * 100}%`, backgroundColor: "#FF9B7A", borderRadius: 2 }} />
                    <View style={{ width: `${(d.pirate / max) * 100}%`, backgroundColor: "#7FC8FF", borderRadius: 2 }} />
                  </View>
                  <Text style={[styles.hint, { width: 56, textAlign: "right" }]}>{t("gm_gs_dayN", { raid: d.raid, pirate: d.pirate })}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.hint}>{t("gm_gs_legend")}</Text>
            <Text style={styles.label}>{t("gm_gs_stages", { n: v.players })}</Text>
            <Text style={styles.hint}>
              {v.stages.map((s) => t("gm_gs_stageN", { no: s.stage, n: s.players })).join(" · ")}
            </Text>
            <Text style={styles.label}>{t("gm_gs_hq", { avg: v.hq.avg })}</Text>
            <Text style={styles.hint}>{v.hq.dist.map((d) => t("gm_gs_hqN", { level: d.level, n: d.n })).join(" · ")}</Text>
            <Text style={styles.label}>{t("gm_gs_full", { pct: v.full_pct, n: v.full.n })}</Text>
            {v.full.names.length ? <Text style={styles.hint}>{v.full.names.join(", ")}</Text> : null}
            <Text style={styles.label}>{t("gm_gs_low", { steel: v.low.under.steel, rods: v.low.under.rods, n: v.low.n })}</Text>
            {v.low.names.length ? <Text style={styles.hint}>{v.low.names.join(", ")}</Text> : null}
            <Text style={styles.label}>{t("gm_gs_repair", { ships: v.repair.ships, n: v.repair.players })}</Text>
          </>
        ) : null}
        <AppButton label={v ? t("gm_gs_reload") : t("gm_gs_load")} variant="secondary" icon="stats-chart-outline" disabled={busy} onPress={load} />
      </Card>
    </>
  );
}
