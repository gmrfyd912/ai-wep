import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { ShareSave } from "@/components/ShareSave";
import { AppButton, Body, Card, Chips, ErrorRetry, Field, Screen, SectionTitle } from "@/components/ui";
import {
  getCostActual,
  getCostDetail,
  getCosts,
  getCostSettings,
  getCostXlsx,
  NetworkError,
  saveCostSettings,
  sendCostMonthlyTest,
  type CostActual,
  type CostDetail,
  type CostFree,
  type CostItem,
  type CostKind,
  type CostOverview,
  type CostRow,
  type CostSettings,
  type DocSpec,
} from "@/lib/api";
import { colors, radius, space } from "@/theme";

type Tab = "day" | "month" | "year";
const KINDS: CostKind[] = ["ai", "stt", "vision", "fixed"];
/** 항목 색 (그래프·범례·내역이 같은 색) */
const KIND_COLOR: Record<CostKind, string> = { ai: "#4C78DD", stt: "#F57C00", vision: "#178A45", fixed: "#8A93A6" };

const won = (t: TFunction, n: number) => t("cost_won", { n: Math.round(n).toLocaleString() });
const hm = (t: TFunction, s: number) => t("cost_hm", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
const featureName = (t: TFunction, f: string) => t(`cost_f_${f}`, { defaultValue: f });
const modelName = (t: TFunction, it: Pick<CostItem, "kind" | "model">) =>
  it.kind === "ai" ? t("cost_k_ai") + ` (${it.model.replace(/^claude-/, "")})` : t(`cost_k_${it.kind}`);

/** 사용량 한 줄: AI = 횟수·토큰, 받아쓰기 = 시간, 비드 인식 = 장 수 */
function usageText(t: TFunction, it: { kind?: string; calls: number; units: number; in_tok?: number; out_tok?: number }, kind: string) {
  if (kind === "stt") return hm(t, it.units);
  if (kind === "vision") return t("cost_photos", { n: it.calls });
  const tok = it.in_tok != null ? ` · ${t("cost_tokens", { i: (it.in_tok ?? 0).toLocaleString(), o: (it.out_tok ?? 0).toLocaleString() })}` : "";
  return t("cost_calls", { n: it.calls }) + tok;
}

function keyLabel(t: TFunction, key: string) {
  if (key.length === 10) return t("cost_dayLabel", { m: Number(key.slice(5, 7)), d: Number(key.slice(8, 10)) });
  if (key.length === 7) return t("cost_monthLabel", { y: key.slice(0, 4), m: Number(key.slice(5, 7)) });
  return t("cost_yearLabel", { y: key });
}

/** 비용 사용 (시스템관리자만): 일·월·연 누적, 누르면 항목별 내역 */
export default function CostsScreen() {
  const { t } = useTranslation();
  // 지난달 요약 알림을 눌러 들어오면(month=2026-11) 월별 탭에서 그 달 내역을 펼쳐 보여 준다
  const params = useLocalSearchParams<{ month?: string }>();
  const from = /^\d{4}-\d{2}$/.test(params.month ?? "") ? (params.month as string) : "";
  const [tab, setTab] = useState<Tab>(from ? "month" : "day");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState(from.slice(0, 4));
  const [v, setV] = useState<CostOverview | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<string | null>(from || null);

  const load = useCallback(() => {
    setErr(false);
    getCosts(tab, month, year)
      .then(setV)
      .catch(() => setErr(true));
  }, [tab, month, year]);
  useEffect(() => load(), [load]);

  if (err) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!v) return <Screen><ActivityIndicator color={colors.primary} /></Screen>;
  if (!v.ready || !v.summary) {
    return (
      <Screen>
        <Card style={styles.card}>
          <Text style={styles.strong}>{t("cost_notReady")}</Text>
          <Body muted>{t("cost_notReadyHint")}</Body>
        </Card>
      </Screen>
    );
  }
  const s = v.summary;
  const rows = v.rows ?? [];
  const list = tab === "day" ? v.months ?? [] : v.years ?? [];
  const cur = tab === "day" ? v.month ?? "" : v.year ?? "";
  const idx = list.indexOf(cur);
  const move = (d: number) => {
    const next = list[idx + d];
    if (!next) return;
    setOpen(null);
    if (tab === "day") setMonth(next);
    else setYear(next);
  };

  const doc = async (): Promise<DocSpec> => ({
    title: t("cost_title"),
    sub: `${tab === "year" ? t("cost_tabYear") : keyLabel(t, cur)} · ${t("cost_rateNote", { r: (v.usd_krw ?? 0).toLocaleString() })}`,
    footer: t("cost_footnote"),
    blocks: [
      { t: "kv", rows: [[t("cost_today"), won(t, s.today)], [t("cost_thisMonth"), won(t, s.month)], [t("cost_thisYear"), won(t, s.year)], [t("cost_forecast"), won(t, s.forecast)]] },
      { t: "table", head: [t("cost_colWhen"), t("cost_colSpent"), t("cost_colCum"), ...KINDS.map((k) => t(`cost_k_${k}`))],
        rows: rows.map((r) => [keyLabel(t, r.key), won(t, r.krw), won(t, r.cum), ...KINDS.map((k) => won(t, r.kinds[k]))]) },
      { t: "small", x: t("cost_footnote") },
    ],
  });

  return (
    <Screen>
      <Body muted>{t("cost_intro")}</Body>

      {/* 맨 위 요약 */}
      <Card style={styles.card}>
        <View style={styles.sumRow}>
          {([["cost_today", s.today], ["cost_thisMonth", s.month], ["cost_thisYear", s.year]] as const).map(([k, n]) => (
            <View key={k} style={styles.sumCell}>
              <Text style={styles.meta}>{t(k)}</Text>
              <Text style={styles.big} numberOfLines={1} adjustsFontSizeToFit>{won(t, n)}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.meta}>{t("cost_forecastLine", { n: Math.round(s.forecast).toLocaleString() })}</Text>
        {s.budget_krw > 0 && s.budget_pct != null ? (
          <View style={{ gap: 4 }}>
            <Bar pct={s.budget_pct} color={s.budget_pct >= 100 ? colors.danger : s.budget_pct >= 80 ? colors.warning : colors.success} />
            <Text style={[styles.meta, s.budget_pct >= 100 && { color: colors.danger }]}>
              {t("cost_budgetLine", { p: s.budget_pct, b: s.budget_krw.toLocaleString() })}
            </Text>
          </View>
        ) : (
          <Text style={styles.meta}>{t("cost_budgetNone")}</Text>
        )}
      </Card>
      {v.unknown_models?.length ? (
        <Text style={[styles.meta, { color: colors.warning }]}>{t("cost_unknownModel", { m: v.unknown_models.join(", ") })}</Text>
      ) : null}

      {/* 기간 목록 */}
      <Chips<Tab>
        options={[{ value: "day", label: t("cost_tabDay") }, { value: "month", label: t("cost_tabMonth") }, { value: "year", label: t("cost_tabYear") }]}
        value={tab}
        onChange={(x) => {
          setOpen(null);
          setTab(x);
        }}
      />
      {tab !== "year" ? (
        <View style={styles.pager}>
          <Pressable onPress={() => move(-1)} disabled={idx <= 0} hitSlop={10} accessibilityLabel={t("cost_prev")} style={idx <= 0 && { opacity: 0.3 }}>
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
          <Text style={styles.strong}>{keyLabel(t, cur)}</Text>
          <Pressable onPress={() => move(1)} disabled={idx < 0 || idx >= list.length - 1} hitSlop={10} accessibilityLabel={t("cost_next")} style={(idx < 0 || idx >= list.length - 1) && { opacity: 0.3 }}>
            <Ionicons name="chevron-forward" size={22} color={colors.text} />
          </Pressable>
        </View>
      ) : null}
      <Card style={styles.card}>
        <StackChart rows={[...rows].reverse()} tab={tab} />
        <View style={styles.legend}>
          {KINDS.map((k) => (
            <View key={k} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: KIND_COLOR[k] }]} />
              <Text style={styles.meta}>{t(`cost_k_${k}`)}</Text>
            </View>
          ))}
        </View>
      </Card>
      <View style={styles.headRow}>
        <Text style={[styles.meta, { flex: 1.3 }]}>{t("cost_colWhen")}</Text>
        <Text style={[styles.meta, styles.num]}>{t("cost_colSpent")}</Text>
        <Text style={[styles.meta, styles.num]}>{t("cost_colCum")}</Text>
        <View style={{ width: 18 }} />
      </View>
      {rows.map((r) => {
        const before = !!v.since && (r.key.length === 10 ? r.key < v.since : false);
        return (
          <View key={r.key}>
            <Pressable
              onPress={() => setOpen(open === r.key ? null : r.key)}
              accessibilityRole="button"
              accessibilityLabel={`${keyLabel(t, r.key)} ${won(t, r.krw)}`}
              style={({ pressed }) => [styles.row, open === r.key && styles.rowOpen, pressed && { opacity: 0.7 }]}
            >
              <Text style={[styles.label, { flex: 1.3 }]}>
                {keyLabel(t, r.key)}
                {r.key === v.today ? ` · ${t("cost_today")}` : ""}
              </Text>
              <Text style={[styles.label, styles.num, r.krw === 0 && { color: colors.faint }]}>{before && r.krw === 0 ? "—" : won(t, r.krw)}</Text>
              <Text style={[styles.meta, styles.num]}>{won(t, r.cum)}</Text>
              <Ionicons name={open === r.key ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} />
            </Pressable>
            {open === r.key ? <Detail k={r.key} /> : null}
          </View>
        );
      })}
      {v.since ? <Text style={styles.meta}>{t("cost_sinceNote", { d: keyLabel(t, v.since) })}</Text> : null}

      <ShareSave label={t("cost_title")} fmt="PDF" doc={doc} cacheKey={`${tab}|${cur}`} />
      <ShareSave
        fmt={t("ex_report_excel")}
        cacheKey={`x|${v.year}`}
        make={async () => {
          const r = await getCostXlsx(v.year ?? "");
          return { path: r.path, name: r.name };
        }}
      />

      {/* 무료 범위 남은 양 */}
      <SectionTitle>{t("cost_freeTitle")}</SectionTitle>
      <Card style={styles.card}>{(v.free ?? []).map((f) => <FreeLine key={f.key} f={f} />)}</Card>

      <Actual month={v.today?.slice(0, 7) ?? ""} months={v.months ?? []} />
      <Settings onSaved={load} />
      <Text style={styles.meta}>{t("cost_footnote")}</Text>
    </Screen>
  );
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: color }]} />
    </View>
  );
}

/** 항목별 색으로 쌓은 막대 그래프 (왼쪽이 옛날) */
function StackChart({ rows, tab }: { rows: CostRow[]; tab: Tab }) {
  const { t } = useTranslation();
  const max = Math.max(...rows.map((r) => r.krw), 1);
  const H = 120;
  if (!rows.some((r) => r.krw > 0)) return <Text style={styles.meta}>{t("cost_chartEmpty")}</Text>;
  const tick = (key: string) => (tab === "day" ? String(Number(key.slice(8, 10))) : tab === "month" ? String(Number(key.slice(5, 7))) : key);
  const every = rows.length > 16 ? 5 : rows.length > 8 ? 2 : 1;
  return (
    <View>
      <Text style={styles.meta}>{t("cost_chartMax", { n: Math.round(max).toLocaleString() })}</Text>
      <View style={[styles.chart, { height: H }]}>
        {rows.map((r) => (
          <View key={r.key} style={styles.col}>
            {KINDS.map((k) =>
              r.kinds[k] > 0 ? <View key={k} style={{ height: Math.max((r.kinds[k] / max) * H, 1), backgroundColor: KIND_COLOR[k] }} /> : null,
            )}
          </View>
        ))}
      </View>
      <View style={styles.ticks}>
        {rows.map((r, i) => (
          <Text key={r.key} style={styles.tick} numberOfLines={1}>
            {i % every === 0 || i === rows.length - 1 ? tick(r.key) : ""}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** 한 날(달·해)의 항목별 내역 */
function Detail({ k }: { k: string }) {
  const { t } = useTranslation();
  const [d, setD] = useState<CostDetail | null>(null);
  const [err, setErr] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  useEffect(() => {
    getCostDetail(k)
      .then(setD)
      .catch(() => setErr(true));
  }, [k]);
  if (err) return <Text style={[styles.meta, styles.detail, { color: colors.danger }]}>{t("error_network")}</Text>;
  if (!d) return <ActivityIndicator color={colors.primary} style={styles.detail} />;
  const badge = (text: string, ok: boolean) => (
    <Text style={[styles.badge, { color: ok ? colors.success : colors.warning, backgroundColor: ok ? colors.successDim : colors.warningDim }]}>{text}</Text>
  );
  return (
    <View style={styles.detail}>
      {d.items.length === 0 && d.fixed === 0 ? <Text style={styles.meta}>{t(d.before_since ? "cost_noRecordBefore" : "cost_noUse")}</Text> : null}
      {d.items.map((it) => {
        const id = `${it.kind}|${it.model}`;
        return (
          <View key={id}>
            <Pressable onPress={() => setOpenItem(openItem === id ? null : id)} style={styles.item} accessibilityRole="button">
              <View style={[styles.dot, { backgroundColor: KIND_COLOR[it.kind] }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{modelName(t, it)}</Text>
                <Text style={styles.meta}>{usageText(t, it, it.kind)}</Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 2 }}>
                <Text style={styles.label}>{it.kind === "vision" && it.krw === 0 ? t("cost_freeIn") : won(t, it.krw)}</Text>
                {!it.known ? badge(t("cost_bUnknown"), false) : badge(t(it.exact ? "cost_bExact" : "cost_bEst"), it.exact)}
              </View>
              <Ionicons name={openItem === id ? "chevron-up" : "chevron-down"} size={16} color={colors.faint} />
            </Pressable>
            {openItem === id
              ? it.features.map((f) => (
                  <View key={f.feature} style={styles.feature}>
                    <Text style={[styles.meta, { flex: 1 }]}>{featureName(t, f.feature)}</Text>
                    <Text style={styles.meta}>{usageText(t, f, it.kind)}</Text>
                    <Text style={[styles.meta, styles.featNum]}>{won(t, f.krw)}</Text>
                  </View>
                ))
              : null}
          </View>
        );
      })}
      {d.fixed > 0 ? (
        <View style={styles.item}>
          <View style={[styles.dot, { backgroundColor: KIND_COLOR.fixed }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t("cost_k_fixed")}</Text>
            <Text style={styles.meta}>{d.fixed_items.map((f) => `${f.name} ${won(t, f.krw)}`).join(" · ")}</Text>
          </View>
          <View style={{ alignItems: "flex-end", gap: 2 }}>
            <Text style={styles.label}>{won(t, d.fixed)}</Text>
            {badge(t("cost_bInput"), true)}
          </View>
        </View>
      ) : null}
      {d.courses.length ? (
        <>
          <Text style={styles.sub}>{t("cost_byCourse")}</Text>
          {d.courses.map((c) => (
            <View key={c.id || "-"} style={styles.feature}>
              <Text style={[styles.meta, { flex: 1 }]}>{c.name || t("cost_noCourse")}</Text>
              <Text style={styles.meta}>{t("cost_people", { n: c.people })}</Text>
              <Text style={[styles.meta, styles.featNum]}>{won(t, c.krw)}</Text>
            </View>
          ))}
        </>
      ) : null}
      {d.users.length ? (
        <>
          <Text style={styles.sub}>
            {t("cost_byUser")}
            {d.per_person != null ? ` · ${t("cost_perPerson", { n: d.per_person.toLocaleString(), c: d.user_count })}` : ""}
          </Text>
          {d.users.slice(0, 10).map((u) => (
            <View key={u.id} style={styles.feature}>
              <Text style={[styles.meta, { flex: 1 }]}>{u.name || t("cost_goneUser")}</Text>
              <Text style={[styles.meta, styles.featNum]}>{won(t, u.krw)}</Text>
            </View>
          ))}
          <Text style={styles.meta}>{t("cost_byUserNote")}</Text>
        </>
      ) : null}
    </View>
  );
}

function FreeLine({ f }: { f: CostFree }) {
  const { t } = useTranslation();
  if (f.unit === "bytes") {
    const pct = (f.used / f.limit) * 100;
    const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)}GB` : `${Math.round(n / 1024 ** 2)}MB`);
    return (
      <View style={{ gap: 4 }}>
        <Text style={styles.label}>{t(`cost_free_${f.key}`)}</Text>
        <Bar pct={pct} color={pct >= 90 ? colors.danger : pct >= 70 ? colors.warning : colors.success} />
        <Text style={styles.meta}>{t("cost_freeUsed", { u: mb(f.used), l: mb(f.limit), p: Math.round(pct) })}</Text>
      </View>
    );
  }
  if (f.unit === "credits") {
    const pct = f.used != null && f.limit ? (f.used / f.limit) * 100 : null;
    return (
      <View style={{ gap: 4 }}>
        <Text style={styles.label}>{t("cost_free_vision")}</Text>
        {pct != null ? <Bar pct={pct} color={pct >= 100 ? colors.danger : pct >= 80 ? colors.warning : colors.success} /> : null}
        <Text style={styles.meta}>
          {pct != null
            ? t("cost_freeVision", { n: f.calls, u: f.used, l: f.limit, p: Math.round(pct) })
            : t("cost_freeVisionUnknown", { n: f.calls, l: f.limit })}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{t("cost_free_stt")}</Text>
      <Text style={styles.meta}>{t("cost_freeStt", { a: hm(t, f.lesson_s), b: hm(t, f.meeting_s), c: hm(t, f.caption_s) })}</Text>
    </View>
  );
}

/** 실제 청구액과 맞춰 보기 (Anthropic 관리자용 열쇠가 서버에 있을 때) */
function Actual({ month, months }: { month: string; months: string[] }) {
  const { t } = useTranslation();
  const [m, setM] = useState(month);
  const [a, setA] = useState<CostActual | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const run = async (mm: string) => {
    setM(mm);
    setBusy(true);
    setErr(false);
    try {
      setA(await getCostActual(mm));
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  const prev = months[months.indexOf(m) - 1];
  return (
    <>
      <SectionTitle>{t("cost_actualTitle")}</SectionTitle>
      <Card style={styles.card}>
        <Body muted>{t("cost_actualIntro")}</Body>
        {a && a.configured && !a.error ? (
          <>
            <View style={styles.sumRow}>
              <View style={styles.sumCell}>
                <Text style={styles.meta}>{t("cost_actualBilled", { m: keyLabel(t, a.month) })}</Text>
                <Text style={styles.big}>{won(t, a.krw ?? 0)}</Text>
                <Text style={styles.meta}>{`$${(a.usd ?? 0).toFixed(2)}`}</Text>
              </View>
              <View style={styles.sumCell}>
                <Text style={styles.meta}>{t("cost_actualCounted")}</Text>
                <Text style={styles.big}>{won(t, a.counted_krw ?? 0)}</Text>
              </View>
            </View>
            <Text style={styles.meta}>{t(a.before_since || a.partial ? "cost_actualPartial" : "cost_actualNote")}</Text>
          </>
        ) : null}
        {a && !a.configured ? <Text style={styles.meta}>{t("cost_actualNoKey")}</Text> : null}
        {a?.error ? <Text style={[styles.meta, { color: colors.danger }]}>{t(a.error === "key" ? "cost_actualBadKey" : "cost_actualFail")}</Text> : null}
        {err ? <Text style={[styles.meta, { color: colors.danger }]}>{t("error_network")}</Text> : null}
        <AppButton label={busy ? t("cost_actualBusy") : t("cost_actualLoad", { m: keyLabel(t, month) })} icon="receipt-outline" variant="secondary" onPress={() => run(month)} disabled={busy} />
        {a?.configured && prev ? (
          <AppButton label={t("cost_actualLoad", { m: keyLabel(t, prev) })} variant="secondary" onPress={() => run(prev)} disabled={busy} />
        ) : null}
      </Card>
    </>
  );
}

const num = (s: string) => Number(String(s).replace(/,/g, "").trim());

/** 요금표·환율·고정비·예산 (바꾸면 지난 금액도 그 값으로 다시 계산) */
function Settings({ onSaved }: { onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ busy?: boolean; text?: string; note?: string; bad?: boolean } | null>(null);
  const [v, setV] = useState<CostSettings | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const fill = (s: CostSettings) => {
    const x: Record<string, string> = {
      usd_krw: String(s.usd_krw), stt: String(s.stt_hour_usd), rfc: String(s.rf_credit_per_call), rff: String(s.rf_free_credits),
      rfu: String(s.rf_credit_usd), budget: String(s.budget_krw),
    };
    Object.entries(s.prices).forEach(([m, p]) => {
      x[`in:${m}`] = String(p[0]);
      x[`out:${m}`] = String(p[1]);
    });
    s.fixed.forEach((fx, i) => (x[`fx:${i}`] = String(fx.krw)));
    setV(s);
    setF(x);
  };
  useEffect(() => {
    if (show && !v) getCostSettings().then(fill).catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [show, v, t]);

  const set = (k: string) => (x: string) => setF((o) => ({ ...o, [k]: x }));
  const save = async () => {
    if (!v) return;
    const prices: CostSettings["prices"] = {};
    Object.keys(v.prices).forEach((m) => (prices[m] = [num(f[`in:${m}`]), num(f[`out:${m}`])]));
    const next: CostSettings = {
      ...v, usd_krw: num(f.usd_krw), stt_hour_usd: num(f.stt), rf_credit_per_call: num(f.rfc), rf_free_credits: num(f.rff), rf_credit_usd: num(f.rfu),
      budget_krw: Math.round(num(f.budget)), prices, fixed: v.fixed.map((fx, i) => ({ name: fx.name, krw: Math.round(num(f[`fx:${i}`])) })),
    };
    const all = [next.usd_krw, next.stt_hour_usd, next.rf_credit_per_call, next.rf_free_credits, next.rf_credit_usd, next.budget_krw,
      ...Object.values(prices).flat(), ...next.fixed.map((x) => x.krw)];
    if (all.some((n) => !Number.isFinite(n) || n < 0)) return setMsg({ ok: false, text: t("cost_setErr") });
    setMsg(null);
    try {
      fill(await saveCostSettings(next));
      setMsg({ ok: true, text: t("av_saved") });
      onSaved();
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({ ok: false, text: t(code === "cost_bad_rate" ? "cost_setErrRate" : code ? "cost_setErr" : "error_network") });
    }
  };

  const sendTest = async () => {
    setTest({ busy: true });
    try {
      const r = await sendCostMonthlyTest(i18n.language);
      setTest({ text: r.text, note: t(r.sent > 0 ? "cost_monthlySent" : "cost_monthlyNoPhone", { n: r.sent }), bad: r.sent === 0 });
    } catch {
      setTest({ note: t("error_network"), bad: true });
    }
  };

  return (
    <>
      <SectionTitle>{t("cost_setTitle")}</SectionTitle>
      <AppButton label={t(show ? "cost_setHide" : "cost_setShow")} icon="options-outline" variant="secondary" onPress={() => setShow(!show)} />
      {show && !v && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {show && v ? (
        <>
          <Body muted>{t("cost_setIntro")}</Body>
          <Card style={styles.card}>
            <Text style={styles.strong}>{t("cost_setBudget")}</Text>
            <Field label={t("cost_setBudgetField")} value={f.budget ?? ""} onChangeText={set("budget")} keyboardType="number-pad" placeholder="30000" />
            <View style={styles.switchRow}>
              <Text style={[styles.label, { flex: 1 }]}>{t("cost_setSpike")}</Text>
              <Switch value={v.spike_on} onValueChange={(b) => setV({ ...v, spike_on: b })} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.card} accessibilityLabel={t("cost_setSpike")} />
            </View>
            <View style={styles.switchRow}>
              <Text style={[styles.label, { flex: 1 }]}>{t("cost_setMonthly")}</Text>
              <Switch value={v.monthly_on} onValueChange={(b) => setV({ ...v, monthly_on: b })} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.card} accessibilityLabel={t("cost_setMonthly")} />
            </View>
            <Text style={styles.meta}>{t("cost_setMonthlyHint")}</Text>
            <AppButton label={t("cost_monthlyTest")} icon="notifications-outline" variant="secondary" onPress={sendTest} disabled={!!test?.busy} />
            {test?.text ? (
              <View style={styles.detail}>
                <Text style={styles.sub}>{t("cost_monthlyTitle")}</Text>
                <Text style={styles.label}>{test.text}</Text>
              </View>
            ) : null}
            {test?.note ? <Text style={[styles.meta, { color: test.bad ? colors.warning : colors.success }]}>{test.note}</Text> : null}
          </Card>
          <Card style={styles.card}>
            <Text style={styles.strong}>{t("cost_setFixed")}</Text>
            <Text style={styles.meta}>{t("cost_setFixedHint")}</Text>
            {v.fixed.map((fx, i) => (
              <Field key={fx.name} label={t("cost_setFixedField", { name: fx.name })} value={f[`fx:${i}`] ?? ""} onChangeText={set(`fx:${i}`)} keyboardType="number-pad" placeholder="0" />
            ))}
          </Card>
          <Card style={styles.card}>
            <Text style={styles.strong}>{t("cost_setRates")}</Text>
            <Field label={t("cost_setRate")} value={f.usd_krw ?? ""} onChangeText={set("usd_krw")} keyboardType="decimal-pad" placeholder="1450" />
            {Object.keys(v.prices).map((m) => (
              <View key={m} style={styles.two}>
                <View style={{ flex: 1 }}>
                  <Field label={t("cost_setIn", { m: m.replace(/^claude-/, "") })} value={f[`in:${m}`] ?? ""} onChangeText={set(`in:${m}`)} keyboardType="decimal-pad" />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label={t("cost_setOut")} value={f[`out:${m}`] ?? ""} onChangeText={set(`out:${m}`)} keyboardType="decimal-pad" />
                </View>
              </View>
            ))}
            <Field label={t("cost_setStt")} value={f.stt ?? ""} onChangeText={set("stt")} keyboardType="decimal-pad" placeholder="0.12" />
            <Field label={t("cost_setRfc")} value={f.rfc ?? ""} onChangeText={set("rfc")} keyboardType="decimal-pad" placeholder="0" />
            <View style={styles.two}>
              <View style={{ flex: 1 }}>
                <Field label={t("cost_setRff")} value={f.rff ?? ""} onChangeText={set("rff")} keyboardType="decimal-pad" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label={t("cost_setRfu")} value={f.rfu ?? ""} onChangeText={set("rfu")} keyboardType="decimal-pad" />
              </View>
            </View>
            <Text style={styles.meta}>{t("cost_setRatesHint")}</Text>
          </Card>
          <AppButton label={t("common_save")} icon="checkmark-outline" onPress={save} />
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  sumRow: { flexDirection: "row", gap: space.sm },
  sumCell: { flex: 1, gap: 2 },
  big: { color: colors.text, fontSize: 20, fontWeight: "800" },
  strong: { color: colors.text, fontSize: 16, fontWeight: "800" },
  label: { color: colors.text, fontSize: 15 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  sub: { color: colors.text, fontSize: 14, fontWeight: "800", marginTop: space.sm },
  num: { flex: 1, textAlign: "right" },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xl, minHeight: 44 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  chart: { flexDirection: "row", alignItems: "flex-end", gap: 2, borderBottomWidth: 1, borderBottomColor: colors.border },
  col: { flex: 1, justifyContent: "flex-end", flexDirection: "column-reverse", borderTopLeftRadius: 2, borderTopRightRadius: 2, overflow: "hidden" },
  ticks: { flexDirection: "row", gap: 2, marginTop: 2 },
  tick: { flex: 1, textAlign: "center", color: colors.muted, fontSize: 10 },
  headRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingHorizontal: space.md, backgroundColor: colors.card,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  rowOpen: { borderColor: colors.primary },
  detail: { gap: space.sm, padding: space.md, marginTop: 4, backgroundColor: colors.cardAlt, borderRadius: radius.md },
  item: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
  feature: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: 18, minHeight: 26 },
  featNum: { minWidth: 72, textAlign: "right" },
  badge: { fontSize: 11, fontWeight: "700", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, overflow: "hidden" },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.cardAlt, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  two: { flexDirection: "row", gap: space.sm },
});
