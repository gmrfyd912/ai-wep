import Ionicons from "@expo/vector-icons/Ionicons";
import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import i18n from "@/i18n";
import { GAME_BUILD } from "@/game/build";
import { getLite } from "@/game/landLite";
import { clearTrail, markTrail, onError as onAppError, recordError } from "@/game/landTrail";
import { Animated, Easing, Image, PixelRatio, Pressable, StyleSheet, Text, useWindowDimensions, View, Platform } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PanZoom } from "@/components/PanZoom";
import { CREW_COLOR } from "@/components/CrewFigure";
import { BattleCanvas } from "@/game/BattleCanvas";
import { battleGeom } from "@/game/battleGeom";
import { blocked, canDrop, dockingView, landView, liveScore, outline, SEA_PAD } from "@/game/landView";
import { CREW_KINDS, type CrewKind, type GameBattle, type LandDrop } from "@/lib/api";
import { fx } from "@/lib/fx";
import { fixedStyles } from "@/lib/fontScale";

/**
 * 땅 전체 공격 화면 (박사 승인 2026-12-20, 계획안 2판).
 * 1) 공격하기 → 내 배들이 상대 해안에 접안하는 장면 3초 → 2) 상대 조선소 땅 전체 지도.
 * 3) 아래 카드(대원·함포 지원)를 고르고 빨간 테두리 밖 땅을 누르면 그 자리에 내림 (길게 누르면 계속).
 *    누르자마자 화면에 먼저 그리고, 0.4초 동안 누른 것을 모아 서버로 한 번에 보냄. 서버가 다시 계산한 장면을 이어 보여 줌.
 * 4) 시간이 다 되거나 다 부수거나 [전투 끝내기] → onDone(결과).
 * 그림·화면은 '웰디의 조선소' 고유 그림(BattleCanvas)을 그대로 씀.
 */
export type LandCtl = {
  drop: (d: LandDrop[]) => Promise<GameBattle | null>;
  end: (t?: number) => Promise<GameBattle | null>;
};

type Card = CrewKind | "gun";
const FLUSH_MS = 400;     // 이만큼 모아서 한 번에 보냄 (예시)
const HOLD_FLUSH_MS = 1000; // 길게 눌러 계속 내릴 때는 이만큼 모아서 보냄 (박사 2026-12-20 하얀 화면, 예시)
const HOLD_MS = 250;      // 길게 누르면 이 간격마다 1명씩 (예시)
const INTRO_MS = 4200;    // 접안 장면 전체 (예시)
const SAIL_MS = 2800;     // 배가 먼바다에서 부두까지 (예시)
const PAN_AT = 1700;      // 이때부터 화면이 바다에서 상대 땅으로 옮겨 감 (예시)
const PAN_MS = 1700;
const BUDDY = require("../../assets/buddy/m0.png");
const FILL = 0.96;        // 처음 화면: 상대 땅 가로가 화면 가로의 이만큼 (예시)

/** 지도 그림판 최대 크기(px): 안드로이드는 메모리를 덜 쓰게 줄임 (박사 2026-12-20 하얀 화면, 예시) */
const ART_PX = Platform.OS === "android" ? 2048 : 3072;
const ART_PX_SMALL = 1024;   // 관리자 가볍게 보기: 작은 지도 (예시)

type LBProps = { battle: GameBattle; ctl: LandCtl; onDone: (r: GameBattle) => void; onClose: () => void };

/** 오류 잡기 (박사 2026-12-20 하얀 화면): 화면이 망가지면 하얀 화면 대신 오류 내용과 버전을 보여 줌 → 사진 찍어 보낼 수 있게 */
class LandCatch extends Component<{ onClose: () => void; children: ReactNode }, { err: string | null; where: string }> {
  state = { err: null as string | null, where: "" };
  static getDerivedStateFromError(e: unknown) { return { err: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }; }
  componentDidCatch(_e: unknown, info: ErrorInfo) {
    const where = (info.componentStack ?? "").split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 6).join("\n");
    this.setState({ where });
  }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#0E2233", padding: 24, paddingTop: 60, gap: 12 }]}>
        <Text style={{ color: "#FFD166", fontSize: 20, fontWeight: "800" }}>{i18n.t("gm_ld_crash")}</Text>
        <Text style={{ color: "#fff", fontSize: 15 }}>{i18n.t("gm_ld_crashInfo")}</Text>
        <Text selectable style={{ color: "#FF8A80", fontSize: 13 }}>{this.state.err}</Text>
        <Text selectable style={{ color: "#9FB4C7", fontSize: 11 }}>{this.state.where}</Text>
        <Text style={{ color: "#9FB4C7", fontSize: 12 }}>ver {GAME_BUILD} · {Platform.OS}</Text>
        <Pressable onPress={this.props.onClose} style={{ alignSelf: "flex-start", backgroundColor: "#2E86DE", borderRadius: 10, paddingHorizontal: 22, paddingVertical: 12, marginTop: 8 }}>
          <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>{i18n.t("gm_ld_crashClose")}</Text>
        </Pressable>
      </View>
    );
  }
}

export function LandBattle(p: LBProps) {
  return <LandCatch onClose={p.onClose}><LandBattleInner {...p} /></LandCatch>;
}

function LandBattleInner({ battle: first, ctl, onDone, onClose }: {
  battle: GameBattle; ctl: LandCtl; onDone: (r: GameBattle) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [raw, setRaw] = useState(first);
  const battle = useMemo(() => landView(raw), [raw]);
  const docking = useMemo(() => dockingView(landView(first)), [first]);
  const [sail, setSail] = useState(0);         // 접안 장면: 0 = 먼바다, 1 = 부두로
  const startAt = useRef(Date.now());
  const [k, setK] = useState(0);               // 지금 시계 칸
  const lite = useMemo(() => getLite(), []);
  const [intro, setIntro] = useState(!lite.noDock);
  const introRef = useRef(true);
  introRef.current = intro;
  const [card, setCard] = useState<Card | null>(null);
  const qRef = useRef<LandDrop[]>([]);        // 아직 안 보낸 내리기 (화면에 먼저 그림)
  const sending = useRef<LandDrop[]>([]);       // 보냈지만 아직 답을 못 받은 것
  const [, bump] = useState(0);
  const queue = qRef.current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = useRef<ReturnType<typeof setInterval> | null>(null);
  const [no, setNo] = useState<{ x: number; y: number; at: number } | null>(null);
  const [msg, setMsg] = useState("");
  const ending = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState<{ x: number; y: number; n: number; ms?: number } | null>(null);
  const landFocus = useRef<(ms: number) => { x: number; y: number; n: number; ms?: number } | null>(() => null);
  const [zoomNonce, setZoomNonce] = useState(0);   // 처음 배율은 되돌리지 않고 바로 보이게
  const moving = useRef({ on: false, at: 0 });

  // 시계: 서버가 전투를 시작한 때부터 0.5초마다 한 칸
  useEffect(() => {
    const id = setInterval(() => setK(Math.floor((Date.now() - startAt.current) / (raw.tick_sec * 1000))), 100);
    return () => clearInterval(id);
  }, [raw.tick_sec]);
  // 접안 장면: 뱃고동 → 배들이 물보라를 남기며 들어옴 → 화면이 상대 땅으로 → 부두에 닿으면 상륙 소리. 누르면 건너뜀
  const introT = useRef<ReturnType<typeof setTimeout>[]>([]);
  const skipIntro = () => { introT.current.forEach(clearTimeout); introT.current = []; setIntro(false); setFocus(landFocus.current(300)); };
  // 꺼지기 직전 단계 기록: 들어올 때 적고, 정상으로 나가면 지움
  const drops = useRef(0);
  // 지도 그림 안 오류·앱 오류가 나면 기록하고 오류 잡기 화면으로 (하얀 화면 대신)
  const [boom, setBoom] = useState<string | null>(null);
  useEffect(() => onAppError((m) => setBoom(m)), []);
  if (boom) throw new Error(boom);
  useEffect(() => { markTrail(intro ? "dock" : "map"); }, [intro]);
  useEffect(() => () => clearTrail(), []);
  useEffect(() => {
    if (lite.noDock) return;
    fx("horn");
    introT.current = [
      setTimeout(() => setSail(1), 120),
      setTimeout(() => fx("splash"), 900),
      setTimeout(() => setFocus(landFocus.current(PAN_MS)), PAN_AT),
      setTimeout(() => fx("landing"), SAIL_MS + 100),
      setTimeout(() => setIntro(false), INTRO_MS),
    ];
    return () => introT.current.forEach(clearTimeout);
  }, []);

  const n = battle.frames.length;
  const i = Math.max(0, Math.min(k, n - 1));
  const fr = battle.frames[i];
  const total = raw.max_ticks ?? n;
  const start = raw.start_tick ?? 0;
  const prep = raw.landed_at == null && !queue.length && k < (raw.prep_ticks ?? 0);
  const score = liveScore(battle, fr.b);
  const W0 = raw.map.w, H0 = raw.map.h;
  const bad = useMemo(() => blocked(battle, fr.b, W0, H0), [battle, fr.b, W0, H0]);

  // 남은 수 (서버가 받은 뒤 남은 것 − 아직 답을 못 받은 것)
  const leftOf = (c: Card) => {
    const q = qRef.current.filter((d) => d.kind === c).length + sending.current.filter((d) => d.kind === c).length;
    return Math.max(0, (c === "gun" ? raw.guns_left ?? 0 : raw.left?.[c] ?? 0) - q);
  };
  const cards: Card[] = [...CREW_KINDS.filter((c) => (raw.left?.[c] ?? 0) + (raw.crew_sent?.[c] ?? 0) > 0), ...((raw.guns ?? 0) > 0 ? ["gun" as const] : [])];
  useEffect(() => {
    if (card && leftOf(card) > 0) return;
    setCard(cards.find((c) => leftOf(c) > 0) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, queue.length]);

  const finish = async (at?: number) => {
    if (ending.current) return;
    ending.current = true;
    if (timer.current) clearTimeout(timer.current);
    await flush();
    const r = await ctl.end(at);
    if (!r) {
      ending.current = false;
      setMsg(t("gm_lv_err"));
      return;
    }
    onDone(r);
  };
  // 시간이 다 됐거나, 계산이 먼저 끝남(다 부숨·모두 쓰러짐) → 한 번만 저절로 끝냄
  useEffect(() => {
    if (intro || ending.current || qRef.current.length || sending.current.length) return;
    if (k >= total || (n < total && k >= n - 1 && n > start + 1)) void finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  const flush = async () => {
    timer.current = null;
    const batch = qRef.current;
    qRef.current = [];
    if (!batch.length) return;
    sending.current = [...sending.current, ...batch];
    markTrail("send", drops.current);
    const r = await ctl.drop(batch);
    if (r) markTrail("recv", drops.current, r.frames?.[r.frames.length - 1]?.c?.length ?? 0);
    sending.current = sending.current.filter((d) => !batch.includes(d));
    bump((x) => x + 1);
    if (r) setRaw(r);
    else { fx("error"); setMsg(t("gm_lv_err")); }
  };

  const tryDrop = (x: number, y: number) => {
    if (intro || ending.current || !card) return false;
    if (leftOf(card) <= 0) { setMsg(t("gm_ld_none")); return false; }
    if (card !== "gun" && !canDrop(bad, x, y, W0, H0)) {
      setNo({ x, y, at: Date.now() });
      setMsg(t("gm_ld_no"));
      fx("error");
      return false;
    }
    if (card === "gun" && (x < 0 || x >= W0 || y < 0 || y >= H0)) return false;
    const d: LandDrop = { t: Math.max(0, k), kind: card, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    qRef.current = [...qRef.current, d];
    drops.current += 1;
    markTrail("drop", drops.current);
    bump((x) => x + 1);
    setMsg("");
    fx(card === "gun" ? "cannon" : "deploy");
    if (!timer.current) timer.current = setTimeout(() => void flush(), hold.current ? HOLD_FLUSH_MS : FLUSH_MS);
    return true;
  };

  // 지도 그림 크기: 화면 전체를 지도로 씀 (박사 2026-12-20 "지도가 너무 좁고 작아"). 위 정보·아래 카드는 지도 위에 반투명으로 겹침.
  // 정해진 크기로 한 번 그리고 끌기·확대는 화면 변환 (BattleReplay 와 같은 방법)
  const areaW = width, areaH = height;
  const geo = useMemo(() => battleGeom(battle.map.w, battle.map.h, areaW / areaH), [battle.map.w, battle.map.h, areaW, areaH]);
  const isoFit = areaW / geo.one.width;
  const iso = geo.size(isoFit * zoom);
  const artCell = Math.max(isoFit, Math.min(isoFit * 2.5, Math.floor((lite.smallMap ? ART_PX_SMALL : ART_PX) / PixelRatio.get() / Math.max(geo.one.width, geo.one.height))));
  const art = geo.size(artCell);
  const P = geo.P(isoFit * zoom);
  const PA = geo.P(artCell);            // 지도 그림판 안 자리
  const sc = iso.width / art.width;     // 그림판을 화면에 늘려 보이는 배율 (선 굵기·점 크기를 화면에서 그대로 보이게)
  // 처음 배율: 상대 땅(마름모)의 가로가 화면 가로를 거의 채우게, 그 가운데가 화면 가운데에 오게
  useEffect(() => {
    const z0 = Math.min(2.5, Math.max(1, (areaW * FILL) / (((W0 + H0) / 2) * isoFit)));
    setZoom(z0);
    setZoomNonce((v) => v + 1);
    const PZ = geo.P(isoFit * z0);
    landFocus.current = (ms: number) => { const c = PZ(W0 / 2, H0 / 2); return { x: c[0], y: c[1], n: Date.now(), ms }; };
    // 접안 장면 동안은 배가 들어오는 바다부터 보여 주고, 끝나면(또는 화면을 돌리면) 상대 땅 가운데
    const c = introRef.current ? PZ(W0 + SEA_PAD * 0.55, H0 / 2) : PZ(W0 / 2, H0 / 2);
    setFocus({ x: c[0], y: c[1], n: Date.now(), ms: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaW, areaH]);
  const cellAt = (e: { nativeEvent: unknown }) => {
    const ne = e.nativeEvent as { locationX?: number; locationY?: number; offsetX?: number; offsetY?: number };
    const px = ne.locationX ?? ne.offsetX, py = ne.locationY ?? ne.offsetY;
    if (typeof px !== "number" || typeof py !== "number" || Number.isNaN(px) || Number.isNaN(py)) return null;
    return geo.cell(isoFit * zoom, px, py);
  };
  const tryRef = useRef(tryDrop);
  tryRef.current = tryDrop;   // 길게 누르는 동안 바뀌는 시계·남은 수를 늘 새로 봄
  const stopHold = () => { if (hold.current) { clearInterval(hold.current); hold.current = null; } };
  useEffect(() => () => { stopHold(); if (timer.current) clearTimeout(timer.current); }, []);

  const segs = outline(bad);
  const sec = Math.max(0, Math.ceil(((prep ? raw.prep_ticks ?? 0 : total) - k) * raw.tick_sec));
  const clock = prep ? t("gm_ld_prep", { s: sec }) : t("gm_ld_left", { m: Math.floor(sec / 60), s: String(sec % 60).padStart(2, "0") });
  const showNo = no && Date.now() - no.at < 900;

  // 웰디 실황 (계획안 가안, 규칙으로만): 장면이 넘어갈 때 그 칸에서 일어난 일 하나를 짧게
  const said = useRef(new Set<string>());
  const seenAt = useRef(-1);
  const [say, setSay] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (intro || i <= seenAt.current) return;
    const from = seenAt.current < 0 ? i : seenAt.current + 1;
    seenAt.current = i;
    let key = "";
    let text = "";
    const pick = (k: string, s: string) => { if (!said.current.has(k)) { key = k; text = s; } };
    for (let j = from; j <= i; j++) {
      const f = battle.frames[j], p = battle.frames[j - 1];
      if (!f) continue;
      if (f.c?.length && !p?.c?.length) pick("first", t("gm_ld_say_first"));
      const hq = battle.base[0];
      if (hq && p && (p.b[0] ?? 0) > hq.max / 2 && (f.b[0] ?? 0) <= hq.max / 2 && (f.b[0] ?? 0) > 0) pick("hqHalf", t("gm_ld_say_hqHalf"));
      for (const e of battle.events) {
        if (e.t !== j) continue;
        if (e.boom !== undefined) pick(`m${e.boom}`, t("gm_ld_say_trap"));
        if (e.down === undefined) continue;
        const o = battle.base[e.down];
        if (!o) continue;
        if (e.down === 0) pick("hq", t("gm_ld_say_hq"));
        else if (["battery", "missile", "asw", "radar"].includes(o.type)) pick(`d${e.down}`, t("gm_ld_say_def"));
      }
    }
    const pct = liveScore(battle, fr.b).pct;
    if (pct >= 50) pick("half", t("gm_ld_say_half"));
    if (!prep && sec <= 20 && sec > 0) pick("t20", t("gm_ld_say_20"));
    if (key) {
      said.current.add(key);
      setSay({ text, at: Date.now() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, intro]);
  useEffect(() => {
    if (!say) return;
    const id = setTimeout(() => setSay(null), 2600);
    return () => clearTimeout(id);
  }, [say]);

  const res = raw.loot ?? raw.reward;
  return (
    <View style={[StyleSheet.absoluteFill, styles.bg]}>
      <View style={{ width: areaW, height: areaH, overflow: "hidden" }}>
      <PanZoom width={areaW} height={areaH} contentW={iso.width} contentH={iso.height} zoom={zoom} minZoom={1} maxZoom={5} edge={0} focus={focus} zoomNonce={zoomNonce}
        onZoom={(z) => setZoom(Math.min(5, Math.max(1, z)))} onMove={(on) => { moving.current = { on, at: Date.now() }; if (on) stopHold(); }}>
        <View style={{ width: iso.width, height: iso.height }}>
          <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: art.width, height: art.height,
            transform: [{ translateX: (iso.width - art.width) / 2 }, { translateY: (iso.height - art.height) / 2 }, { scale: iso.width / art.width }] }}>
            <BattleCanvas width={art.width} height={art.height} W={artCell} battle={intro ? docking : battle} i={intro ? sail : i} cheer={0} tickMs={intro ? SAIL_MS : raw.tick_sec * 1000}
              onError={(m) => recordError(m, "map")} />
            {/* 빨간 테두리·내린 자리·×표: 지도 그림판과 같은 크기로 고정해 함께 늘려 보임 (박사 2026-12-20 확대하면 앱 꺼짐) */}
            <Svg pointerEvents="none" width={art.width} height={art.height} style={StyleSheet.absoluteFill}>
              {card !== "gun" ? <Path d={segs.map(([a, b, c, d]) => { const p = PA(a, b), q = PA(c, d); return `M${p[0]} ${p[1]}L${q[0]} ${q[1]}`; }).join("")}
                stroke={showNo ? "#FF2D2D" : "#FF6B57"} strokeWidth={(showNo ? 3 : 2) / sc} fill="none" /> : null}
              {[...queue, ...sending.current].map((d, j) => {
                const p = PA(d.x, d.y);
                return d.kind === "gun"
                  ? <Circle key={`q${j}`} cx={p[0]} cy={p[1]} r={9 / sc} fill="none" stroke="#FFD166" strokeWidth={3 / sc} />
                  : <Circle key={`q${j}`} cx={p[0]} cy={p[1] - 6 / sc} r={6 / sc} fill={CREW_COLOR[d.kind as CrewKind]} stroke="#0B2033" strokeWidth={1.5 / sc} />;
              })}
              {showNo && no ? (() => { const p = PA(no.x, no.y), r = 8 / sc; return (
                <>
                  <Line x1={p[0] - r} y1={p[1] - r} x2={p[0] + r} y2={p[1] + r} stroke="#FF2D2D" strokeWidth={4 / sc} />
                  <Line x1={p[0] + r} y1={p[1] - r} x2={p[0] - r} y2={p[1] + r} stroke="#FF2D2D" strokeWidth={4 / sc} />
                </>); })() : null}
            </Svg>
          </View>
          <Pressable style={StyleSheet.absoluteFill} delayLongPress={350}
            onPress={(e) => {
              if (moving.current.on || Date.now() - moving.current.at < 250) return;
              const c = cellAt(e);
              if (c) tryDrop(c.x, c.y);
            }}
            onLongPress={(e) => {
              const c = cellAt(e);
              if (!c || card === "gun") return;
              stopHold();
              if (tryRef.current(c.x, c.y)) hold.current = setInterval(() => { if (!tryRef.current(c.x, c.y)) stopHold(); }, HOLD_MS);
            }}
            onPressOut={stopHold}
            accessibilityLabel={t("gm_ld_hint")} />
        </View>
      </PanZoom>
      </View>
      {/* 위: 약탈(보상) 자원 · 시간 · 부순 정도 — 지도 위에 반투명으로 */}
      {!intro ? <>
      <View pointerEvents="none" style={[styles.top, { top: 6 + insets.top, left: 10 + insets.left, right: 10 + insets.right }]}>
        <View style={styles.box}>
          <Text style={styles.boxHead}>{raw.test ? t("gm_ts_title") : raw.kind === "raid" ? t("gm_ld_loot") : t("gm_ld_reward")}</Text>
          <Text style={styles.boxText}>{raw.test ? t("gm_ts_none") : t("gm_ld_res", { s: res?.steel ?? 0, r: res?.rods ?? 0 })}</Text>
        </View>
        <Text style={styles.clock}>{clock}</Text>
        <View style={[styles.box, { alignItems: "flex-end" }]}><Text style={styles.boxText}>{t("gm_ld_pct", { pct: score.pct, stars: score.stars })}</Text></View>
      </View>
      {say ? (
        <View pointerEvents="none" style={[styles.say, { top: 58 + insets.top, left: 10 + insets.left }]}>
          <Image source={BUDDY} style={styles.sayBuddy} resizeMode="contain" />
          <Text style={styles.sayText} numberOfLines={2}>{say.text}</Text>
        </View>
      ) : null}
      <Text pointerEvents="none" style={[styles.hint, { bottom: 70 + insets.bottom }, msg ? { color: "#FF8A80" } : null]} numberOfLines={1}>
        {msg || (card === "gun" ? t("gm_ld_gunHint") : t("gm_ld_hint"))}
      </Text>
      {/* 아래: 전투 끝내기 · 대원 카드 — 지도 위에 반투명 띠 */}
      <View style={[styles.bar, { paddingBottom: 6 + insets.bottom, paddingLeft: 8 + insets.left, paddingRight: 8 + insets.right }]}>
        <Pressable onPress={() => void finish(k)} style={styles.end} disabled={intro}>
          <Text style={styles.endText}>{t("gm_ld_end")}</Text>
        </Pressable>
        <View style={styles.cards}>
          {cards.map((c) => {
            const left = leftOf(c), on = card === c;
            return (
              <Pressable key={c} onPress={() => setCard(c)} disabled={left <= 0} style={[styles.card, on && styles.cardOn, left <= 0 && { opacity: 0.4 }]}>
                {c === "gun" ? <Ionicons name="flame" size={18} color="#E0483A" /> : <View style={[styles.dot, { backgroundColor: CREW_COLOR[c] }]} />}
                <Text style={styles.cardName} numberOfLines={1}>{c === "gun" ? t("gm_ld_gun") : t(`gm_crew_${c}`)}</Text>
                <Text style={styles.cardN}>×{left}</Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={onClose} style={[styles.close, !intro && !ending.current && { opacity: 0 }]} hitSlop={8} accessibilityLabel={t("common_back")} disabled={!intro && !ending.current}>
          <Ionicons name="close" size={18} color="#fff" />
        </Pressable>
      </View>
      </> : null}
      {intro ? (
        <Pressable style={StyleSheet.absoluteFill} onPress={skipIntro} accessibilityLabel={t("gm_ld_skip")}>
          <Banner text={t("gm_ld_docking")} />
          <Text style={[styles.skip, { bottom: 14 + insets.bottom, right: 16 + insets.right }]}>{t("gm_ld_skip")}</Text>
          <Pressable onPress={onClose} style={[styles.close, { position: "absolute", top: 12 + insets.top, left: 12 + insets.left }]} hitSlop={8} accessibilityLabel={t("common_back")}>
            <Ionicons name="close" size={18} color="#fff" />
          </Pressable>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 접안 장면 위쪽 글씨: 천천히 나타났다가 그대로 */
function Banner({ text }: { text: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v]);
  const y = v.interpolate({ inputRange: [0, 1], outputRange: [-20, 0] });
  return (
    <Animated.View pointerEvents="none" style={[styles.banner, { opacity: v, transform: [{ translateY: y }] }]}>
      <Text style={styles.bannerText}>{text}</Text>
    </Animated.View>
  );
}

const styles = fixedStyles({
  bg: { backgroundColor: "#0B2033" },
  top: { position: "absolute", flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  box: { minWidth: 120, backgroundColor: "#0B203399", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  boxHead: { color: "#FFD166", fontSize: 12, fontWeight: "800" },
  boxText: { color: "#fff", fontSize: 14, fontWeight: "800" },
  clock: { color: "#fff", fontSize: 20, fontWeight: "900", textShadowColor: "#000000AA", textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 }, marginTop: 2 },
  hint: { position: "absolute", left: 0, right: 0, color: "#FFFFFF", fontSize: 14, fontWeight: "800", textAlign: "center",
    textShadowColor: "#000000CC", textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
  bar: { position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6, backgroundColor: "#0B203380" },
  cards: { flex: 1, flexDirection: "row", justifyContent: "center", gap: 6 },
  end: { backgroundColor: "#C0392BEE", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12 },
  endText: { color: "#fff", fontWeight: "800", fontSize: 13 },
  card: { width: 74, alignItems: "center", backgroundColor: "#FFFFFFE6", borderRadius: 10, paddingVertical: 4, borderWidth: 2, borderColor: "transparent" },
  cardOn: { backgroundColor: "#FFD166", borderColor: "#0B2033" },
  cardName: { color: "#12304D", fontSize: 11, fontWeight: "800" },
  cardN: { color: "#40525A", fontSize: 12, fontWeight: "700" },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: "#0B2033" },
  close: { width: 30, height: 30, borderRadius: 15, backgroundColor: "#FFFFFF22", alignItems: "center", justifyContent: "center" },
  say: { position: "absolute", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFFFFFEE", borderRadius: 14,
    paddingLeft: 4, paddingRight: 12, paddingVertical: 4, maxWidth: 320 },
  sayBuddy: { width: 34, height: 34 },
  sayText: { color: "#12304D", fontSize: 13, fontWeight: "800", flexShrink: 1 },
  banner: { position: "absolute", top: 18, left: 0, right: 0, alignItems: "center" },
  bannerText: { color: "#fff", fontSize: 22, fontWeight: "900", textShadowColor: "#000000CC", textShadowRadius: 6, textShadowOffset: { width: 0, height: 2 },
    backgroundColor: "#0B203366", paddingHorizontal: 18, paddingVertical: 6, borderRadius: 12, overflow: "hidden" },
  skip: { position: "absolute", color: "#FFFFFFCC", fontSize: 12, fontWeight: "700", textShadowColor: "#000000AA", textShadowRadius: 3 },
});
