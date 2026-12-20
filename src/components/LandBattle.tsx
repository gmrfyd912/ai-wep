import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, PixelRatio, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PanZoom } from "@/components/PanZoom";
import { CREW_COLOR } from "@/components/CrewFigure";
import { BattleCanvas } from "@/game/BattleCanvas";
import { battleGeom } from "@/game/battleGeom";
import { blocked, canDrop, landView, liveScore, outline } from "@/game/landView";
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
const HOLD_MS = 250;      // 길게 누르면 이 간격마다 1명씩 (예시)
const INTRO_MS = 3000;    // 접안 장면 (예시)

export function LandBattle({ battle: first, ctl, onDone, onClose }: {
  battle: GameBattle; ctl: LandCtl; onDone: (r: GameBattle) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [raw, setRaw] = useState(first);
  const battle = useMemo(() => landView(raw), [raw]);
  const startAt = useRef(Date.now());
  const [k, setK] = useState(0);               // 지금 시계 칸
  const [intro, setIntro] = useState(true);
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
  const moving = useRef({ on: false, at: 0 });

  // 시계: 서버가 전투를 시작한 때부터 0.5초마다 한 칸
  useEffect(() => {
    const id = setInterval(() => setK(Math.floor((Date.now() - startAt.current) / (raw.tick_sec * 1000))), 100);
    const it = setTimeout(() => setIntro(false), INTRO_MS);
    return () => { clearInterval(id); clearTimeout(it); };
  }, [raw.tick_sec]);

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
    const r = await ctl.drop(batch);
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
    bump((x) => x + 1);
    setMsg("");
    fx(card === "gun" ? "cannon" : "deploy");
    if (!timer.current) timer.current = setTimeout(() => void flush(), FLUSH_MS);
    return true;
  };

  // 지도 그림 크기 (BattleReplay 와 같은 방법: 정해진 크기로 한 번 그리고 끌기·확대는 화면 변환)
  const areaW = width - insets.left - insets.right, areaH = Math.max(160, height - insets.top - insets.bottom - 132);
  const geo = useMemo(() => battleGeom(battle.map.w, battle.map.h, areaW / areaH), [battle.map.w, battle.map.h, areaW, areaH]);
  const isoFit = areaW / geo.one.width;
  const iso = geo.size(isoFit * zoom);
  const artCell = Math.max(isoFit, Math.min(isoFit * 2.5, Math.floor(3072 / PixelRatio.get() / Math.max(geo.one.width, geo.one.height))));
  const art = geo.size(artCell);
  const P = geo.P(isoFit * zoom);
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

  return (
    <View style={[StyleSheet.absoluteFill, styles.bg, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.top}>
        <View style={styles.box}>
          <Text style={styles.boxHead}>{raw.kind === "raid" ? t("gm_ld_loot") : t("gm_ld_reward")}</Text>
          <Text style={styles.boxText}>{t("gm_ld_res", { s: (raw.loot ?? raw.reward)?.steel ?? 0, r: (raw.loot ?? raw.reward)?.rods ?? 0 })}</Text>
        </View>
        <View style={[styles.box, { alignItems: "center" }]}><Text style={styles.clock}>{clock}</Text></View>
        <View style={[styles.box, { alignItems: "flex-end" }]}><Text style={styles.boxText}>{t("gm_ld_pct", { pct: score.pct, stars: score.stars })}</Text></View>
      </View>
      <View style={{ width: areaW, height: areaH, overflow: "hidden" }}>
        <PanZoom width={areaW} height={areaH} contentW={iso.width} contentH={iso.height} zoom={zoom} minZoom={1} maxZoom={5} edge={0}
          onZoom={(z) => setZoom(Math.min(5, Math.max(1, z)))} onMove={(on) => { moving.current = { on, at: Date.now() }; if (on) stopHold(); }}>
          <View style={{ width: iso.width, height: iso.height }}>
            <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: art.width, height: art.height,
              transform: [{ translateX: (iso.width - art.width) / 2 }, { translateY: (iso.height - art.height) / 2 }, { scale: iso.width / art.width }] }}>
              <BattleCanvas width={art.width} height={art.height} W={artCell} battle={battle} i={i} cheer={0} tickMs={raw.tick_sec * 1000} />
            </View>
            <Svg pointerEvents="none" width={iso.width} height={iso.height} style={StyleSheet.absoluteFill}>
              {card !== "gun" ? <Path d={segs.map(([a, b, c, d]) => { const p = P(a, b), q = P(c, d); return `M${p[0]} ${p[1]}L${q[0]} ${q[1]}`; }).join("")}
                stroke={showNo ? "#FF2D2D" : "#FF6B57"} strokeWidth={showNo ? 3 : 2} fill="none" /> : null}
              {[...queue, ...sending.current].map((d, j) => {
                const p = P(d.x, d.y);
                return d.kind === "gun"
                  ? <Circle key={`q${j}`} cx={p[0]} cy={p[1]} r={9} fill="none" stroke="#FFD166" strokeWidth={3} />
                  : <Circle key={`q${j}`} cx={p[0]} cy={p[1] - 6} r={6} fill={CREW_COLOR[d.kind as CrewKind]} stroke="#0B2033" strokeWidth={1.5} />;
              })}
              {showNo && no ? (() => { const p = P(no.x, no.y), r = 8; return (
                <>
                  <Line x1={p[0] - r} y1={p[1] - r} x2={p[0] + r} y2={p[1] + r} stroke="#FF2D2D" strokeWidth={4} />
                  <Line x1={p[0] + r} y1={p[1] - r} x2={p[0] - r} y2={p[1] + r} stroke="#FF2D2D" strokeWidth={4} />
                </>); })() : null}
            </Svg>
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
        {intro ? <Docking ships={raw.ships.length} text={t("gm_ld_docking")} /> : null}
      </View>
      <Text style={[styles.hint, msg ? { color: "#FF8A80" } : null]} numberOfLines={1}>
        {msg || (card === "gun" ? t("gm_ld_gunHint") : t("gm_ld_hint"))}
      </Text>
      <View style={[styles.bar, { paddingBottom: 6 + insets.bottom }]}>
        <Pressable onPress={() => void finish(k)} style={styles.end} disabled={intro}>
          <Text style={styles.endText}>{t("gm_ld_end")}</Text>
        </Pressable>
        {cards.map((c) => {
          const left = leftOf(c), on = card === c;
          return (
            <Pressable key={c} onPress={() => setCard(c)} disabled={left <= 0} style={[styles.card, on && styles.cardOn, left <= 0 && { opacity: 0.4 }]}>
              {c === "gun" ? <Ionicons name="flame" size={16} color="#E0483A" /> : <View style={[styles.dot, { backgroundColor: CREW_COLOR[c] }]} />}
              <Text style={styles.cardName} numberOfLines={1}>{c === "gun" ? t("gm_ld_gun") : t(`gm_crew_${c}`)}</Text>
              <Text style={styles.cardN}>×{left}</Text>
            </Pressable>
          );
        })}
        <Pressable onPress={onClose} style={styles.close} hitSlop={8} accessibilityLabel={t("common_back")} disabled={!intro && !ending.current}>
          <Ionicons name="close" size={18} color="#fff" />
        </Pressable>
      </View>
    </View>
  );
}

/** 접안 장면: 바다에서 배들이 해안(왼쪽)으로 들어와 멈춤 */
function Docking({ ships, text }: { ships: number; text: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: INTRO_MS - 400, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v]);
  const x = v.interpolate({ inputRange: [0, 1], outputRange: [260, 0] });
  return (
    <View style={[StyleSheet.absoluteFill, styles.dock]}>
      <View style={styles.dockLand} />
      <View style={styles.dockSea}>
        {Array.from({ length: Math.max(1, Math.min(6, ships)) }, (_, k) => (
          <Animated.View key={k} style={{ transform: [{ translateX: x }], marginVertical: 4 }}>
            <Ionicons name="boat" size={34} color="#F4F8FB" />
          </Animated.View>
        ))}
      </View>
      <Text style={styles.dockText}>{text}</Text>
    </View>
  );
}

const styles = fixedStyles({
  bg: { backgroundColor: "#0B2033" },
  top: { flexDirection: "row", gap: 6, paddingHorizontal: 8, paddingVertical: 4 },
  box: { flex: 1, backgroundColor: "#12304D", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, justifyContent: "center" },
  boxHead: { color: "#FFD166", fontSize: 11, fontWeight: "800" },
  boxText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  clock: { color: "#fff", fontSize: 15, fontWeight: "800" },
  hint: { color: "#FFD166", fontSize: 12, textAlign: "center", paddingVertical: 2 },
  bar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 4, backgroundColor: "#12304D" },
  end: { backgroundColor: "#C0392B", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 10 },
  endText: { color: "#fff", fontWeight: "800", fontSize: 12 },
  card: { flex: 1, maxWidth: 96, alignItems: "center", backgroundColor: "#FFFFFF", borderRadius: 10, paddingVertical: 4, borderWidth: 2, borderColor: "transparent" },
  cardOn: { backgroundColor: "#FFD166", borderColor: "#0B2033" },
  cardName: { color: "#12304D", fontSize: 11, fontWeight: "800" },
  cardN: { color: "#40525A", fontSize: 11 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: "#0B2033" },
  close: { width: 30, height: 30, borderRadius: 15, backgroundColor: "#FFFFFF22", alignItems: "center", justifyContent: "center" },
  dock: { flexDirection: "row", backgroundColor: "#2487CC", alignItems: "center" },
  dockLand: { position: "absolute", left: 0, top: 0, bottom: 0, width: "38%", backgroundColor: "#BFE3A0" },
  dockSea: { position: "absolute", left: "38%", top: 0, bottom: 0, justifyContent: "center", paddingLeft: 8 },
  dockText: { position: "absolute", bottom: 16, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 16, fontWeight: "800" },
});
