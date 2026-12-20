import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as NavigationBar from "expo-navigation-bar";
import * as ScreenOrientation from "expo-screen-orientation";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, Animated, AppState, Easing, Image, PixelRatio, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { StudyBuddy } from "@/components/StudyBuddy";
import { GBtn, useWhy, WhyCtx, WhyNote, type Why, type WhyKit } from "@/components/Why";
import { AppButton, Body, Card } from "@/components/ui";
import {
  CREW_KINDS,
  getGameContest,
  getGameSeason,
  type GameContest,
  type GameSeason,
  gameBuild,
  gameWallsBuild,
  gameCollect,
  gameExamStart,
  gameLiveDeploy,
  gameLandDrop,
  gameLandPirateStart,
  gameLandRaidStart,
  gameLiveEnd,
  gameLivePirateStart,
  gameLiveRaidStart,
  gameRepair,
  gameTyphoonStart,
  gameTyphoonSubmit,
  getBattle,
  getPirate,
  gameGiftsSeen,
  gameSupplyStart,
  gameSupplySubmit,
  gameExamSubmit,
  gameMove,
  gameScrapClear,
  gameTodoClaim,
  gameReclaim,
  gameShipNext,
  gameShipStart,
  gameSpeedup,
  gameTutorial,
  gameSwap,
  gameUpgrade,
  gameWallsUpgrade,
  gameWarshipFit,
  gameWarshipHull,
  gameWeaponResearch,
  gameWeaponUpgrade,
  getGame,
  NetworkError,
  type GameBuilding,
  type GameBuildingType,
  type GameCost,
  type GameExam,
  type GameExamResult,
  type GameExamQuestion,
  type GameSupply,
  type GameSupplyResult,
  type GameShipKind,
  type GameWarKind,
  type GameState,
  type GameTip,
  type GameWeaponKind,
  type GameBattle,
  type GameLane,
  type GamePirate,
  type GameDefenseLog,
  type GameDefenseRow,
  type GameRaidTarget,
  getDefense,
  getRaidTarget,
  gameDefenseSeen,
  type GameTyphoon,
  type GameTyphoonResult,
} from "@/lib/api";
import { BattleReplay, type LiveCtl } from "@/components/BattleReplay";
import { clearTrail, markTrail } from "@/game/landTrail";
import { LandTrailNotice } from "@/components/LandTrailNotice";
import { LandBattle, type LandCtl } from "@/components/LandBattle";
import { PanZoom } from "@/components/PanZoom";
import { SeaMap } from "@/components/SeaMap";
import { ClassGift } from "@/components/ClassGift";
import { ContestBody, ContestChip } from "@/components/Contest";
import { BADGE_ICON, SeasonBody, SeasonChip } from "@/components/Season";
import { CrewTrain, PlanScreen, type PlanLaunch } from "@/components/PlanScreen";
import { CrewFigure } from "@/components/CrewFigure";
import { DefenseLog } from "@/components/DefenseLog";
import { giftLine } from "@/components/LiveOxPopup";
import { artH, artName, autoSpot, BUILDING_COLOR, canPlace, cellAt, cellBox, centerOf, GameMap, mapSize, RES_COLOR, scrapBlocks, WAR_COLOR, type PlaceRule } from "@/screens/GameMap";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { GAME_BUILD } from "@/game/build";
import { BuildingIcon, hotBtn, hudBtn, panelBox, ResIcon, resOfColor, UI } from "@/components/GameUi";
import { YardCanvas } from "@/game/YardCanvas";
import type { YardFxItem, YardFxKind } from "@/game/YardFx";
import { bgmOn, fx, fxOn, music, musicHold, setBgmOn, setFxOn, type Fx } from "@/lib/fx";
import { gameColors as colors, PaletteContext, radius, space } from "@/theme";
import { fixedStyles } from "@/lib/fontScale";
import { landKey } from "@/game/names";
import type { CrewKind, LiveLoads } from "@/lib/api";

/** 배마다 태운 대원 → 데려갈 대원 합 (땅 전체 공격은 배 자리 합만 보고, 내릴 때는 아무 배에서나) */
function crewsOf(loads: LiveLoads): Partial<Record<CrewKind, number>> {
  const out: Partial<Record<CrewKind, number>> = {};
  for (const ld of Object.values(loads)) for (const [k, n] of Object.entries(ld)) out[k as CrewKind] = (out[k as CrewKind] ?? 0) + (n ?? 0);
  return out;
}

type Mode = "home" | "build" | "place" | "ship" | "earn" | "exam" | "supply" | "arms" | "battle" | "typhoon" | "todo" | "layout" | "contest" | "season";
// 지도 빈 곳을 눌러도 닫지 않는 창: 문제 푸는 창(적던 답 보호)과 놓기 모드
const STAY_OPEN_MODES: Mode[] = ["exam", "supply", "typhoon", "place", "layout"];
type ResKey = "steel" | "rods" | "tech" | "passes" | "fame";
const TYPES: GameBuildingType[] = ["hq", "yard", "rodstore", "cutting", "welding", "academy", "dock", "pier", "battery", "missile", "mine", "asw", "radar", "wall", "trainhall", "dorm", "garage", "rally"];
const STAGES = 5;
const WAR_KINDS = ["patrol", "frigate", "destroyer", "submarine", "landing"];
const isWarKind = (k: unknown) => typeof k === "string" && WAR_KINDS.includes(k);
/** 공정 이름 (전투함은 마지막 공정이 '인도' 대신 '취역') */
const stageKey = (i: number, war?: boolean) => (war && i === STAGES - 1 ? "gm_stage_4w" : `gm_stage_${i}`);

/** 남은 초 → "1:05:03" / "4:09" */
/** 처음 보는 칸 너비: 땅이 화면보다 조금 크게 (끌어서 해안·바다를 봄) */
function fitWOf(width: number, height: number, grid: number) {
  return Math.floor(Math.max(width * 1.2, height * 2.2) / grid);
}

export function clock(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

function gameError(t: TFunction, e: unknown) {
  if (e instanceof NetworkError) {
    const code = e.detail?.code;
    if (code) {
      const key = `gm_err_${code}`;
      const msg = t(key, e.detail as Record<string, unknown>);
      if (msg !== key) return msg;
    }
    if (!e.status) return t("gm_err_network");
    if (e.status === 404) return t("gm_err_old_server");
  }
  return t("gm_err_other");
}

/** G1 웰디의 조선소: 내 조선소 (공부로 받은 자원으로 짓고 올리고 배를 만든다) */
/** 게임 화면은 어두운 남색 판넬 색(gameColors)을 쓴다. 단추·카드 같은 공통 부품도 같은 색으로 */
export default function GameScreen() {
  return (
    <PaletteContext.Provider value={colors}>
      <GameScreenInner />
    </PaletteContext.Provider>
  );
}

function GameScreenInner() {
  const { t, i18n } = useTranslation();
  // 화면 크기: 실제로 잰 크기를 씀 (휴대폰에 따라 창 크기 값이 카메라 구멍 자리만큼 작게 나와 오른쪽에 빈 띠가 생김)
  const win = useWindowDimensions();
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const width = box?.w ?? win.width, height = box?.h ?? win.height;
  const insets = useSafeAreaInsets();
  const [party, setParty] = useState<GameState["delivered_now"] | null>(null);
  const [info, setInfo] = useState<ResKey | null>(null);
  const [exam, setExam] = useState<GameExam | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [examRes, setExamRes] = useState<GameExamResult | null>(null);
  const [examErr, setExamErr] = useState("");
  const [supply, setSupply] = useState<GameSupply | null>(null);
  const [supplyRes, setSupplyRes] = useState<GameSupplyResult | null>(null);
  const [supplyUnit, setSupplyUnit] = useState("");
  const [pirate, setPirate] = useState<GamePirate | null>(null);
  const [trainOpen, setTrainOpen] = useState(false);   // 기술교육원: 대원 훈련 창
  const [seaOpen, setSeaOpen] = useState(false);       // G2c-1 바다 지도 (전체 화면)
  const [battleStage, setBattleStage] = useState<number | null>(null);   // 바다 지도에서 고른 해적 단계
  const [planStage, setPlanStage] = useState<number | null>(null);       // G2c-2 작전 짜기 (전체 화면)
  const [battle, setBattle] = useState<GameBattle | null>(null);
  // 시간차 출동 전투 중이면 그 전투 번호
  const [liveId, setLiveId] = useState<string | null>(null);
  // 땅 전체 공격 (박사 승인 2026-12-20): 진행 중이면 LandBattle, 끝나면 결과 창부터 BattleReplay
  const [landLive, setLandLive] = useState<{ id: string; battle: GameBattle } | null>(null);
  const [landEnd, setLandEnd] = useState(false);
  const [battleDef, setBattleDef] = useState(false);                     // 다시 보기가 내 조선소 방어 전투인지
  // G2c-3 친구 조선소 공격·방어 기록
  const [raidId, setRaidId] = useState<string | null>(null);
  const [raid, setRaid] = useState<{ target: GameRaidTarget; revenge?: string } | null>(null);
  const [defense, setDefense] = useState<GameDefenseLog | null>(null);
  const [defOpen, setDefOpen] = useState(false);
  const [defNotice, setDefNotice] = useState(false);
  const [typhoon, setTyphoon] = useState<GameTyphoon | null>(null);
  const [typhoonRes, setTyphoonRes] = useState<GameTyphoonResult | null>(null);
  const [data, setData] = useState<GameState | null>(null);
  // 주간 반 대항전 (위 가운데 한 줄 + 대항전 창)
  const [contest, setContest] = useState<GameContest | null>(null);
  const loadContest = useCallback(() => {
    getGameContest().then(setContest).catch(() => null);
  }, []);
  useEffect(() => {
    loadContest();
  }, [loadContest]);
  // 월 시즌 명성 순위 (위 가운데 한 줄 + 순위 창)
  const [season, setSeason] = useState<GameSeason | null>(null);
  useEffect(() => {
    getGameSeason().then(setSeason).catch(() => null);
  }, []);
  // 무료 서버는 평일 낮에만 깨어 있어, 저녁·주말 첫 접속은 오래 걸릴 수 있음 → 5초 넘으면 안내
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (data) return;
    const id = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(id);
  }, [data]);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [dropMsg, setDropMsg] = useState("");   // 창고가 가득 차 버려진 자원 안내 (다른 알림과 따로)
  const [why, setWhy] = useState<Why | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>("home");
  const [selected, setSelected] = useState<string | null>(null);
  // 지도 위 순간 효과 (새 그림에서만 보임): 공사 끝·자원 받기·짓기 시작·폐자재 치움·건물 고름·진수
  const [mapFx, setMapFx] = useState<YardFxItem[]>([]);
  const fxSeq = useRef(0);
  const addFx = useCallback((list: { kind: YardFxKind; x: number; y: number; h?: number; size?: number }[]) => {
    if (!list.length) return;
    const now = Date.now();
    // 번호 = 만든 시각이라, 3초 지난 것은 새로 넣을 때 치움
    setMapFx((old) => [...old.filter((f) => now - f.id / 100 < 3000), ...list.slice(0, 12).map((f) => ({ ...f, id: now * 100 + (fxSeq.current++ % 100) }))]);
  }, []);
  const prevData = useRef<GameState | null>(null);
  useEffect(() => {
    const was = prevData.current;
    prevData.current = data;
    if (!was || !data) return;
    const out: Parameters<typeof addFx>[0] = [];
    const snd = new Set<Fx>();   // 이번에 바뀐 것에 맞는 소리 (같은 소리는 한 번만)
    const old = new Map(was.buildings.map((b) => [b.id, b]));
    for (const b of data.buildings) {
      if (b.type === "wall" || b.type === "mine") continue;
      const o = old.get(b.id), at = { x: b.x + b.w / 2, y: b.y + b.h / 2, size: Math.max(b.w, b.h), h: artH(artName(b)) };
      if (!o) { out.push({ kind: "dust", ...at }); snd.add("hammer"); }                                                     // 새로 놓음
      else if (o.x !== b.x || o.y !== b.y) { out.push({ kind: "dust", ...at }); snd.add("build"); }                           // 옮김
      else if (b.level > o.level || (b.just_done && !o.just_done)) { out.push({ kind: "done", ...at }); snd.add("done"); }    // 공사 끝
      else if (b.busy_until && !o.busy_until) { out.push({ kind: "dust", ...at }); snd.add("hammer"); }                       // 레벨 올리기 시작
      else if (o.pending > 0 && b.pending === 0) out.push({ kind: "collect", ...at });                // 생산분 받음
    }
    const left = new Set((data.scraps ?? []).map((p) => p.id));
    for (const p of was.scraps ?? []) if (!left.has(p.id)) { out.push({ kind: "clear", x: p.x + 0.5, y: p.y + 0.5, size: 1 }); snd.add("sweep"); }
    const dock = data.buildings.find((b) => b.type === "dock");
    if (dock && was.ship) {
      const at = { x: dock.x + dock.w / 2, y: dock.y + dock.h / 2, size: 3, h: 0.6 };
      if (!data.ship || data.delivered_now) { out.push({ kind: "launch", ...at, x: dock.x + dock.w + 1 }); snd.add("launch"); }   // 진수: 도크 앞바다
      else if (data.ship.stage > was.ship.stage) { out.push({ kind: "done", ...at }); snd.add("done"); }                          // 배 한 단계 완성
    }
    // 대원 훈련 끝 (다친 대원이 나은 것은 빼고, 대원 수가 늘었을 때)
    const crewN = (d: GameState) => Object.values(d.crews?.have ?? {}).reduce((a, n) => a + n, 0);
    if (was.crews && data.crews && crewN(data) > crewN(was) && data.crews.hurt >= was.crews.hurt) snd.add("whistle");
    if (snd.has("launch")) snd.delete("done");
    snd.forEach((k) => fx(k));
    addFx(out);
  }, [data, addFx]);
  useEffect(() => {
    const b = selected ? prevData.current?.buildings.find((o) => o.id === selected) : null;
    if (b) addFx([{ kind: "tap", x: b.x + b.w / 2, y: b.y + b.h / 2, size: Math.max(b.w, b.h) }]);
  }, [selected, addFx]);
  const [placeType, setPlaceType] = useState<GameBuildingType | null>(null);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [pick, setPick] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [shipTab, setShipTab] = useState<"merchant" | "war">("merchant");
  const [tipAt, setTipAt] = useState(0);
  const [rewards, setRewards] = useState<GameState["rewards"]>(null);
  const [names, setNames] = useState(false);          // 모든 건물 이름표 보기 (기본: 고른 건물만)
  const [detail, setDetail] = useState(false);        // 고른 건물 자세한 창 (기본: 아래 단추 줄만)
  const [trayOpen, setTrayOpen] = useState(true);     // 아래 왼쪽 서랍
  const [weldyBig, setWeldyBig] = useState(true);    // 웰디 말풍선 크게
  const [pageAt, setPageAt] = useState({ line: "", at: 0 });   // 웰디 말풍선 몇 번째 장 (말이 바뀌면 처음 장)
  const [bubbleW, setBubbleW] = useState(0);          // 말풍선 글 자리 너비 (장 나누기용)
  const [focus, setFocus] = useState<{ x: number; y: number; n: number } | null>(null);
  const firstFocus = useRef(false);
  // 배치 바꾸기: 여러 건물을 화면에서만 옮겨 두었다가 [저장]으로 한꺼번에
  const [layout, setLayout] = useState<Record<string, { x: number; y: number }>>({});
  const [layoutSel, setLayoutSel] = useState<string | null>(null);
  const [fold, setFold] = useState(false);        // 자리 고르는 동안 오른쪽 창 접기 (지도를 넓게)
  const [fxState, setFxState] = useState(true);   // 소리·진동
  const [bgmState, setBgmState] = useState(true); // 바다 소리·배경 음악
  const [newArt, setNewArt] = useState(true);     // 새 그림(시험판): 끄면 옛 도형 지도
  // 새 그림을 다 불러왔나: 그 전에는 불러오기 화면으로 덮어 둠 (옛 도형이나 빈 바다가 잠깐 보이지 않게)
  const [artReady, setArtReady] = useState(false);
  const onArtReady = useCallback(() => setArtReady(true), []);
  useEffect(() => {
    // 그림판이 끝내 안 뜨는 경우(PC 웹에서 그리기 파일을 못 받음 등)에도 화면은 열어 줌
    const id = setTimeout(() => setArtReady(true), 20000);
    return () => clearTimeout(id);
  }, []);
  const [rallyShut, setRallyShut] = useState<string | null>(null);   // X로 닫은 집결장 인원 창
  useEffect(() => {
    void fxOn().then(setFxState);
    void bgmOn().then(setBgmState);
    void AsyncStorage.getItem("game_art").then((v) => setNewArt(v !== "off"));
    // 웹: 지도를 끄는 동안 페이지 자체가 밀려 올라가지 않게
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const els = [document.documentElement, document.body], prev = els.map((e) => e.style.overflow);
    els.forEach((e) => (e.style.overflow = "hidden"));
    return () => els.forEach((e, i) => (e.style.overflow = prev[i]));
  }, []);
  const [, setTick] = useState(0);
  const fetchedAt = useRef(Date.now());
  const grabOff = useRef({ x: 0, y: 0 });   // 놓을 건물을 끌 때 잡은 곳과 건물 귀퉁이 거리
  const reloading = useRef(false);
  // 지도를 끄는 중이거나 막 끝낸 직후의 '톡'은 건물 고르기·자리 고르기로 보지 않음
  const moving = useRef({ on: false, at: 0 });
  const tapOk = () => !moving.current.on && Date.now() - moving.current.at > 250;
  // 방파 장벽: 누른 칸은 화면에 바로 놓고, 손을 멈추면(0.8초) 모아서 한 번에 서버로 (칸마다 기다리지 않게)
  const [wallQ, setWallQ] = useState<{ x: number; y: number }[]>([]);
  const wallQRef = useRef<{ x: number; y: number }[]>([]);
  const wallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wallSending = useRef(false);
  const flushRef = useRef<() => void>(() => {});

  const apply = useCallback((d: GameState) => {
    fetchedAt.current = Date.now();
    setData(d);
    setError("");
    const lost = d.dropped;
    if (lost && lost.steel + lost.rods > 0) {
      const what = [lost.steel ? `${t("gm_steel")} ${lost.steel.toLocaleString()}` : "", lost.rods ? `${t("gm_rods")} ${lost.rods.toLocaleString()}` : ""]
        .filter(Boolean).join(", ");
      setDropMsg(t("gm_dropped", { what }));
    }
  }, [t]);

  const flushWalls = useCallback(async () => {
    if (wallTimer.current) {
      clearTimeout(wallTimer.current);
      wallTimer.current = null;
    }
    const spots = wallQRef.current;
    if (!spots.length) return;
    if (wallSending.current) {
      wallTimer.current = setTimeout(() => flushRef.current(), 300);
      return;
    }
    wallSending.current = true;
    try {
      const d = await gameWallsBuild(spots.map((p) => [p.x, p.y]));
      apply(d);
      if (d.skipped) setMsg(t("gm_wallSkipped", { n: d.skipped }));
    } catch (e) {
      setMsg(gameError(t, e));
    } finally {
      const sent = new Set(spots.map((p) => `${p.x},${p.y}`));
      wallQRef.current = wallQRef.current.filter((p) => !sent.has(`${p.x},${p.y}`));
      setWallQ(wallQRef.current);
      wallSending.current = false;
      if (wallQRef.current.length && !wallTimer.current) wallTimer.current = setTimeout(() => flushRef.current(), 300);
    }
  }, [apply, t]);
  flushRef.current = flushWalls;
  // 장벽 놓기를 끝내면 남은 칸 바로 보내기
  useEffect(() => {
    if (mode !== "place") flushRef.current();
  }, [mode]);

  const load = useCallback(() => {
    getGame(i18n.language)
      .then((d) => {
        apply(d);
        if (d.rewards) setRewards(d.rewards);
      })
      .catch((e) => setError(gameError(t, e)))
      .finally(() => {
        reloading.current = false;
      });
  }, [i18n.language, t, apply]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // 게임 화면은 가로로 (나가면 다시 세로)
  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => null);
      // 안드로이드: 뒤로·홈 단추 줄을 숨겨 지도를 화면 끝까지 (화면 끝을 쓸면 잠깐 나옴)
      // (가로로 돌아간 뒤에 다시 나오는 휴대폰이 있어 몇 번 더 숨김)
      const hide = () => { if (Platform.OS === "android") NavigationBar.setVisibilityAsync("hidden").catch(() => null); };
      hide();
      const timers = [400, 1200, 3000].map((ms) => setTimeout(hide, ms));
      const sub = AppState.addEventListener("change", (st) => { if (st === "active") hide(); });
      return () => {
        timers.forEach(clearTimeout);
        sub.remove();
        if (Platform.OS === "android") NavigationBar.setVisibilityAsync("visible").catch(() => null);
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => null);
      };
    }, []),
  );

  // 알림은 5초 뒤 저절로 사라짐
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(""), 5000);
    return () => clearTimeout(id);
  }, [msg]);
  useEffect(() => {
    if (!dropMsg) return;
    const id = setTimeout(() => setDropMsg(""), 7000);
    return () => clearTimeout(id);
  }, [dropMsg]);
  useEffect(() => {
    if (!rewards) return;
    fx("notify");
    const id = setTimeout(() => setRewards(null), 7000);
    return () => clearTimeout(id);
  }, [rewards]);

  // 1초마다 남은 시간 다시 그림, 끝난 공사가 있으면 서버에서 다시 받기
  useEffect(() => {
    const id = setInterval(() => {
      setTick((n) => n + 1);
      if (!data || reloading.current) return;
      const gone = (Date.now() - fetchedAt.current) / 1000;
      const due =
        data.buildings.some((b) => b.left !== undefined && b.left - gone <= 0) ||
        (data.ship && !data.ship.ready && (data.ship.stage_left ?? data.ship.left) - gone <= 0) ||
        (data.war_build && !data.war_build.ready && (data.war_build.stage_left ?? data.war_build.left) - gone <= 0) ||
        (data.reclaim?.left !== undefined && data.reclaim.left - gone <= 0);
      if (due) {
        reloading.current = true;
        load();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [data, load]);

  // 바다 소리·배경 음악: 게임 화면에 있는 동안만, 전투 중에는 전투 음악. 앱이 뒤로 가면 멈춤
  const inBattle = !!battle;
  useFocusEffect(
    useCallback(() => {
      music(inBattle ? "battle" : "yard");
      const sub = AppState.addEventListener("change", (st) => musicHold(st !== "active"));
      return () => {
        sub.remove();
        music(null);
      };
    }, [inBattle]),
  );
  // 오른쪽 창이 열리고 닫힐 때 소리
  const sheetOpen = mode !== "home" || (!!selected && detail);
  const sheetWas = useRef(false);
  useEffect(() => {
    if (sheetOpen !== sheetWas.current) fx(sheetOpen ? "open" : "close");
    sheetWas.current = sheetOpen;
  }, [sheetOpen]);

  const run = async (fn: () => Promise<GameState>, after?: (d: GameState) => void) => {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const d = await fn();
      apply(d);
      after?.(d);
    } catch (e) {
      fx("error");
      setMsg(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const gone = () => (Date.now() - fetchedAt.current) / 1000;
  const leftOf = (b: GameBuilding) => (b.left !== undefined ? Math.max(0, b.left - gone()) : null);
  const land = !!data?.land_battle;
  const labels = useMemo(() => Object.fromEntries(TYPES.map((k) => [k, t(landKey("gm_short_", k, land))])), [t, land]);
  const name = (k: string) => t(landKey("gm_b_", k, land));

  // 처음 불러오면 화면 가운데에 본관 (훅이라 아래 "불러오는 중" return 보다 먼저)
  useEffect(() => {
    if (!data || firstFocus.current) return;
    firstFocus.current = true;
    const hq = data.buildings.find((b) => b.type === "hq");
    if (hq) setFocus({ ...centerOf(hq, data.grid, Math.max(8, fitWOf(width, height, data.grid) * zoom)), n: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // 바다 지도 오류 문구 (훅이라 아래 "불러오는 중" return 보다 먼저)
  const seaError = useCallback((e: unknown) => gameError(t, e), [t]);
  // G2c-3 방어 기록 (훅이라 아래 "불러오는 중" return 보다 먼저)
  const loadDefense = useCallback(async (notice: boolean) => {
    try {
      const d = await getDefense();
      setDefense(d);
      if (notice && d.unseen) setDefNotice(true);
    } catch {
      /* 방어 기록은 없어도 게임은 됨 */
    }
  }, []);
  // 다음에 앱을 열면 웰디가 공격받은 일을 알려 줌
  useEffect(() => {
    loadDefense(true);
  }, [loadDefense]);

  if (!data) {
    return (
      <View style={[styles.full, styles.center]}>
        <StatusBar hidden />
        <Pressable onPress={() => router.back()} style={[styles.round, { position: "absolute", top: 12 + insets.top, left: 12 + insets.left }]} hitSlop={8}>
          <Ionicons name="arrow-back" size={20} color="#fff" />
        </Pressable>
        {error ? (
          <View style={{ gap: space.md, alignItems: "center", maxWidth: 420, padding: space.lg }}>
            <Body>{error}</Body>
            <AppButton label={t("gm_retry")} icon="refresh-outline" onPress={load} />
          </View>
        ) : (
          <View style={{ gap: space.md, alignItems: "center" }}>
            <ActivityIndicator color={colors.primary} />
            <Body muted>{t("gm_loading")}</Body>
            {slow ? <View style={{ maxWidth: 420, paddingHorizontal: space.lg }}><Body muted>{t("gm_wakeSlow")}</Body></View> : null}
          </View>
        )}
      </View>
    );
  }

  const sea = data.sea ?? 2;
  const W = Math.max(8, fitWOf(width, height, data.grid) * zoom);
  const mapDim = mapSize(data.grid, W, sea);
  // 새 그림판 크기: 확대와 상관없이 한 가지 (긴 쪽 약 3000점 — 휴대폰 그림 한도 안쪽)
  const artW = Math.min(fitWOf(width, height, data.grid) * 2.5, Math.floor(3072 / PixelRatio.get() / mapSize(data.grid, 1, sea).width));
  const artDim = mapSize(data.grid, artW, sea);
  // 가장 작게 줄여도 지도 그림이 화면을 다 덮게 (그림 밖 빈 곳이 안 보이게)
  const dim1 = mapSize(data.grid, fitWOf(width, height, data.grid), sea);
  const minZoom = Math.min(1, Math.max(width / dim1.width, height / dim1.height) * 1.01);
  const sel = data.buildings.find((b) => b.id === selected) ?? null;
  const wallCat = data.catalog.find((k) => k.type === "wall");
  // 아직 서버로 안 보낸 장벽 칸만큼 미리 빼서 보여 줌
  const res = wallQ.length && wallCat
    ? { ...data.resources, steel: data.resources.steel - wallCat.cost.steel * wallQ.length, rods: data.resources.rods - wallCat.cost.rods * wallQ.length }
    : data.resources;
  const mapBuildings: GameBuilding[] = mode === "layout" ? [...data.buildings] : wallQ.length
    ? [...data.buildings, ...wallQ.map((p) => ({ id: `q${p.x}_${p.y}`, type: "wall" as const, level: 1, x: p.x, y: p.y, w: 1, h: 1, fixed: false,
        busy_until: null, pending: 0, just_done: false, block: null, sea: true, instant: true }))]
    : data.buildings;
  if (mode === "layout") {
    // 배치 바꾸기: 옮겨 둔 자리로 보여 줌
    for (let i = 0; i < mapBuildings.length; i++) {
      const o = layout[mapBuildings[i].id];
      if (o) mapBuildings[i] = { ...mapBuildings[i], x: o.x, y: o.y };
    }
  }
  // 자리 검사: 건물 + 폐자재 (폐자재 칸엔 못 지음)
  const obst = [...mapBuildings, ...scrapBlocks(data.scraps)];
  const queueWall = (x: number, y: number) => {
    const q = wallQRef.current;
    if (q.some((p) => p.x === x && p.y === y)) return;
    if (wallCat && (wallCat.have ?? 0) + q.length >= (wallCat.max ?? 0)) {
      setMsg(t("gm_err_def_full", { n: wallCat.max ?? 0 }));
      return;
    }
    if (wallCat && (res.steel < wallCat.cost.steel || res.rods < wallCat.cost.rods)) {
      setMsg(t("gm_err_money"));
      return;
    }
    wallQRef.current = [...q, { x, y }];
    setWallQ(wallQRef.current);
    if (wallTimer.current) clearTimeout(wallTimer.current);
    wallTimer.current = setTimeout(() => flushRef.current(), 800);
  };
  const tut = data.tutorial;
  const tutStep = !tut.done && tut.step !== null ? tut.steps[tut.step].id : null;
  const tips = data.tips;
  const tip = tips[tipAt % tips.length];

  const canPay = (c: GameCost) => res.steel >= c.steel && res.rods >= c.rods;
  const whyKit: WhyKit = {
    show: (w) => {
      fx("error");
      setWhy(w);
    },
    say: (text) => ({ short: text, text }),
    workers: () => {
      const list = data.buildings.filter((b) => b.busy_until && !b.instant).map((b) => t(`gm_b_${b.type}`)).slice(0, 3).join(", ");
      return { short: t("gm_err_builders"), text: list ? `${t("gm_err_builders")}\n${t("gm_whyWorking", { list })}` : t("gm_err_builders") };
    },
    lack: (c) => {
      const s = Math.max(0, (c.steel ?? 0) - res.steel), r = Math.max(0, (c.rods ?? 0) - res.rods);
      const k = Math.max(0, (c.tech ?? 0) - res.tech), ps = Math.max(0, (c.passes ?? 0) - res.passes);
      const parts: string[] = [];
      if (s) parts.push(`${t("gm_steel")} ${s.toLocaleString()}`);
      if (r) parts.push(`${t("gm_rods")} ${r.toLocaleString()}`);
      if (k) parts.push(`${t("gm_tech")} ${k.toLocaleString()}`);
      if (ps) parts.push(`${t("gm_passes")} ${ps.toLocaleString()}`);
      if (!parts.length) return null;
      const short = t("gm_whyLack", { list: parts.join(", ") });
      const lines = [short];
      let go: Why["go"];
      if (s || r) {
        // 창고에 다 담을 수 없는 값이면 창고부터 올려야 함
        const big = [(c.steel ?? 0) > data.caps.steel ? t("gm_b_yard") : "", (c.rods ?? 0) > data.caps.rods ? t("gm_b_rodstore") : ""].filter(Boolean);
        if (big.length) lines.push(t("gm_whyCap", { list: big.join(", ") }));
        else {
          lines.push(t("gm_whyGetRes"));
          go = data.pending.steel + data.pending.rods > 0
            ? { label: t("gm_collectAll"), onPress: doCollect }
            : { label: t("gm_supplyGo"), onPress: () => void openSupply() };
        }
      }
      if (k) {
        lines.push(t("gm_info_tech", { m: data.speed_rule.tech_minutes }));
        go = go ?? { label: t("gm_goDaily"), onPress: () => router.push("/daily") };
      }
      if (ps) lines.push(t("gm_info_passes", { h: data.speed_rule.pass_hours }));
      return { short, text: `${short}\n${lines.slice(1).join(" ")}`, go };
    },
  };
  const ruleOf = (type: GameBuildingType, mv: GameBuilding | null): PlaceRule => {
    const cat = data.catalog.find((c) => c.type === type);
    return { w: mv?.w ?? cat?.w ?? 2, h: mv?.h ?? cat?.h ?? 2, coast: !!(mv?.coast ?? cat?.coast), sea: !!(mv?.sea ?? cat?.sea), skipId: mv?.id };
  };
  // 짓기: 빈 적당한 자리(본관 가까이)에 먼저 놓아 두고, 끌거나 다른 초록 칸을 눌러 옮김 (박사 요청 2026-11-28)
  const startPlace = (type: GameBuildingType) => {
    setPlaceType(type);
    setMoveId(null);
    const tutPick = tutStep === "yard" && tut.spot ? tut.spot : null;
    const rule = ruleOf(type, null);
    const spot = type === "wall" ? null : tutPick ?? autoSpot(obst, rule, data.grid, sea);
    setPick(spot);
    // 놓은 자리가 화면 가운데 오게 (큰 땅이라 안 보일 수 있음), 장벽은 해안으로
    const at = spot ?? (type === "wall" ? { x: data.grid, y: data.grid / 2 } : null);
    if (at) setFocus({ ...centerOf({ x: at.x, y: at.y, w: rule.w, h: rule.h }, data.grid, W), n: Date.now() });
    setSelected(null);
    setMode("place");
  };
  const startMove = (b: GameBuilding) => {
    setMoveId(b.id);
    setPlaceType(b.type);
    setPick({ x: b.x, y: b.y });
    setMode("place");
  };
  // 놓을 건물 미리보기를 손가락으로 끌기: 잡은 곳과 건물 귀퉁이 거리만큼 띄워서 따라감, 놓을 수 있는 칸에만
  const onGrab = (phase: "start" | "move" | "end", px: number, py: number) => {
    const c = cellAt(px, py, data.grid, W);
    if (mode === "place" && placeType === "wall" && !moveId) {
      // 방파 장벽: 바다 위를 손가락으로 쭉 그으면 지나간 칸마다 한 칸씩
      const x = Math.floor(c.x), y = Math.floor(c.y);
      if (phase !== "end" && canPlace(obst, { w: 1, h: 1, sea: true }, data.grid, sea, x, y)) queueWall(x, y);
      return;
    }
    if (!pick || !placeType) return;
    if (phase === "start") {
      grabOff.current = { x: c.x - pick.x, y: c.y - pick.y };
      return;
    }
    const fx = c.x - grabOff.current.x, fy = c.y - grabOff.current.y;
    const rule = ruleOf(placeType, moveId ? data.buildings.find((b) => b.id === moveId) ?? null : null);
    // 손가락 아래 칸이 막혔으면 가까운(2칸 안) 놓을 수 있는 칸으로
    let best: { x: number; y: number; d: number } | null = null;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = Math.round(fx) + dx, y = Math.round(fy) + dy;
        const d = (x - fx) ** 2 + (y - fy) ** 2;
        if ((!best || d < best.d) && canPlace(obst, rule, data.grid, sea, x, y)) best = { x, y, d };
      }
    if (best && (best.x !== pick.x || best.y !== pick.y)) setPick({ x: best.x, y: best.y });
  };
  // 놓기: 초록 땅을 톡 누르면 건물이 그 칸으로 (누른 칸이 건물 가운데쯤 오게, 막혔으면 가까운 놓을 수 있는 칸)
  const onTapPlace = (px: number, py: number) => {
    const c = cellAt(px, py, data.grid, W);
    placeAtCell(Math.floor(c.x), Math.floor(c.y));
  };
  const placeAtCell = (cx: number, cy: number) => {
    if (!placeType || (placeType === "wall" && !moveId)) return;   // 새 장벽은 칸마다 바로 놓음, 옮기는 장벽은 다른 건물처럼
    const rule = ruleOf(placeType, moveId ? data.buildings.find((b) => b.id === moveId) ?? null : null);
    const fx = cx + 0.5 - rule.w / 2, fy = cy + 0.5 - rule.h / 2;
    let best: { x: number; y: number; d: number } | null = null;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = Math.round(fx) + dx, y = Math.round(fy) + dy;
        const d = (x - fx) ** 2 + (y - fy) ** 2;
        if ((!best || d < best.d) && canPlace(obst, rule, data.grid, sea, x, y)) best = { x, y, d };
      }
    if (best) setPick({ x: best.x, y: best.y });
  };
  const placeSpec = (() => {
    if ((mode !== "place" && !(mode === "layout" && layoutSel)) || !placeType) return null;
    const mv = moveId ? data.buildings.find((b) => b.id === moveId) : null;
    const cat = data.catalog.find((c) => c.type === placeType);
    const w = mv?.w ?? cat?.w ?? 2;
    const h = mv?.h ?? cat?.h ?? 2;
    const coast = !!(mv?.coast ?? cat?.coast);
    const sea = !!(mv?.sea ?? cat?.sea);
    return { w, h, coast, sea, skipId: moveId ?? undefined, hint: !moveId && tutStep === "yard" ? tut.spot : null, pick, color: BUILDING_COLOR[placeType] };
  })();

  const confirmPlace = () => {
    if (!pick || !placeType) return;
    if (moveId) run(() => gameMove(moveId, pick.x, pick.y), () => {
      setMode("home");
      setSelected(moveId);
    });
    else run(() => gameBuild(placeType, pick.x, pick.y), () => {
      fx("build");   // 이어서 망치 소리는 지도에 새 건물이 생길 때
      setMode("home");
    });
  };

  // 폐자재 치우기 → 자원 조금
  const clearScrap = (id: string) => {
    if (!tapOk()) return;
    const before = data.resources;
    run(() => gameScrapClear(id), (d) => {
      const steel = Math.max(0, d.resources.steel - before.steel), rods = Math.max(0, d.resources.rods - before.rods);
      fx(steel + rods > 0 ? "coin" : "tap");
      setMsg(steel + rods > 0 ? t("gm_scrapGot", { steel, rods }) : t("gm_scrapFull"));
    });
  };

  // 배치 바꾸기
  const posOf = (b: GameBuilding) => layout[b.id] ?? { x: b.x, y: b.y };
  const commitLayout = () => {
    if (!layoutSel || !pick) return layout;
    const b = data.buildings.find((o) => o.id === layoutSel);
    const next = { ...layout };
    if (b && (b.x !== pick.x || b.y !== pick.y)) next[layoutSel] = { ...pick };
    else delete next[layoutSel];
    setLayout(next);
    return next;
  };
  const startLayout = () => {
    setLayout({});
    setLayoutSel(null);
    setMoveId(null);
    setPick(null);
    setSelected(null);
    setDetail(false);
    setMode("layout");
  };
  const pickLayout = (id: string) => {
    const b = data.buildings.find((o) => o.id === id);
    if (!b) return;
    if (b.fixed) return setMsg(t("gm_err_fixed"));
    commitLayout();
    fx("tap");
    setLayoutSel(b.id);
    setMoveId(b.id);
    setPlaceType(b.type);
    setPick(posOf(b));
  };
  const dropLayout = () => {
    commitLayout();
    setLayoutSel(null);
    setMoveId(null);
    setPick(null);
  };
  const endLayout = () => {
    setLayout({});
    setLayoutSel(null);
    setMoveId(null);
    setPick(null);
    setMode("home");
  };
  const saveLayout = async () => {
    const all = commitLayout();
    setLayoutSel(null);
    setMoveId(null);
    setPick(null);
    let todo = Object.entries(all);
    if (!todo.length) return endLayout();
    setBusy(true);
    let last: GameState | null = null;
    // 서로 자리를 바꾸는 경우가 있어 막힌 것은 한 번 더 시도
    for (let pass = 0; pass < 2 && todo.length; pass++) {
      const left: typeof todo = [];
      for (const [id, p] of todo) {
        try {
          last = await gameMove(id, p.x, p.y);
        } catch {
          left.push([id, p]);
        }
      }
      todo = left;
    }
    setBusy(false);
    if (last) apply(last);
    fx("build");
    setLayout({});
    setMode("home");
    setMsg(todo.length ? t("gm_layoutSomeFail", { n: todo.length }) : t("gm_layoutSaved"));
  };
  const toggleFx = () => {
    const v = !fxState;
    setFxState(v);
    void setFxOn(v);
    if (v) fx("tap");
  };
  const toggleBgm = () => {
    const v = !bgmState;
    setBgmState(v);
    void setBgmOn(v);
  };
  const toggleArt = () => {
    const v = !newArt;
    setNewArt(v);
    void AsyncStorage.setItem("game_art", v ? "on" : "off");
  };
  const claimTodo = () =>
    run(gameTodoClaim, () => {
      fx("done");
      const r = data.todo?.reward;
      if (r) setMsg(t("gm_todoGot", { tech: r.tech, steel: r.steel }));
    });

  const doCollect = () =>
    run(gameCollect, (d) => {
      const c = d.collected;
      if (!c) return;
      if (c.steel + c.rods > 0) fx("coin");
      if (d.collect_gift) setMsg(t("gm_collectGift", { steel: c.steel, rods: c.rods }));
      else if (c.steel + c.rods > 0) setMsg(t("gm_collected", { steel: c.steel, rods: c.rods }));
      else setMsg(d.run_today ? t("gm_collectedNoneRun") : t("gm_collectedNoneOff"));
    });

  const shipNext = (war: boolean) =>
    run(() => gameShipNext(war), (d) => {
      if (d.delivered_now) setParty(d.delivered_now);
      const c = d.commissioned_now;
      if (c) setMsg(t("gm_commissioned", { ship: t(`gm_ship_${c.kind}`), no: c.no, n: c.count, cap: c.cap }));
    });
  const openWar = () => {
    setSelected(null);
    setShipTab("war");
    setMode("ship");
  };
  const rc = data.reclaim;

  // 본관 승급 시험
  const hqB = data.buildings.find((b) => b.type === "hq") ?? null;
  const openExam = async () => {
    setSelected(null);
    setMode("exam");
    setExam(null);
    setExamRes(null);
    setAnswers({});
    setExamErr("");
    setBusy(true);
    try {
      setExam(await gameExamStart(i18n.language));
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const submitExam = async () => {
    if (!exam || busy) return;
    setBusy(true);
    setExamErr("");
    try {
      const r = await gameExamSubmit(exam.id, answers);
      setExamRes(r);
      apply(r.state);
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const closeExam = () => {
    setMode("home");
    setExam(null);
    setExamRes(null);
  };

  // 자재 조달: 문제 풀어 강판·용접봉 벌기
  const openSupply = async (unit = "") => {
    setSupplyUnit(unit);
    setSelected(null);
    setInfo(null);
    setMode("supply");
    setSupply(null);
    setSupplyRes(null);
    setAnswers({});
    setExamErr("");
    setBusy(true);
    try {
      setSupply(await gameSupplyStart(i18n.language, unit));
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const submitSupply = async () => {
    if (!supply || busy) return;
    setBusy(true);
    setExamErr("");
    try {
      const r = await gameSupplySubmit(supply.id, answers);
      setSupplyRes(r);
      apply(r.state);
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };

  // 해적 연습 전투 (G2b-2)
  const openBattle = async () => {
    setSelected(null);
    setInfo(null);
    setMode("battle");
    setExamErr("");
    try {
      setPirate(await getPirate());
    } catch (e) {
      setExamErr(gameError(t, e));
    }
  };
  // 기술교육원: 대원 훈련 (문제로 훈련 점수 → 바로 대원 고용)
  const openTrain = async () => {
    setSelected(null);
    setExamErr("");
    setTrainOpen(true);
    try {
      setPirate(await getPirate());
    } catch (e) {
      setExamErr(gameError(t, e));
    }
  };
  // 출동 준비: 해적 기지 지도를 보며 전투함·대원을 고르고 시작
  const openPlan = async (stage: number) => {
    setSeaOpen(false);
    setSelected(null);
    setInfo(null);
    setMode("home");
    setExamErr("");
    setPlanStage(stage);
    try {
      setPirate(await getPirate());
    } catch (e) {
      setExamErr(gameError(t, e));
    }
  };
  const replay = async (id: string, def = false) => {
    try {
      const b = (await getBattle(id)).battle;
      setBattleDef(def);
      setBattle(b);
    } catch (e) {
      setExamErr(gameError(t, e));
      setMsg(gameError(t, e));
    }
  };
  // 출동 준비(해적) → 전투 시작: 배는 바다 밖에서 기다리고, 전투 화면에서 바다를 눌러 하나씩 보냄
  const planAttack = async (p: PlanLaunch) => {
    if (!planStage || busy) return;
    setBusy(true);
    setExamErr("");
    try {
      if (data?.land_battle) {
        markTrail("launch");
        const r = await gameLandPirateStart(planStage, p.ships, crewsOf(p.loads), p.test);
        markTrail("start");
        setBattleDef(false);
        setLandLive(r);
        setPlanStage(null);
        return;
      }
      const r = await gameLivePirateStart(planStage, p.ships, p.loads);
      setBattleDef(false);
      setLiveId(r.id);
      setBattle(r.battle);
    } catch (e) {
      clearTrail();
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const landCtl: LandCtl | undefined = landLive
    ? {
        drop: async (d) => {
          try {
            return (await gameLandDrop(landLive.id, d)).battle;
          } catch (e) {
            setMsg(gameError(t, e));
            return null;
          }
        },
        end: async (tk) => {
          try {
            const r = await gameLiveEnd(landLive.id, tk);
            apply(r.state);
            getPirate().then(setPirate).catch(() => undefined);
            return r.battle;
          } catch (e) {
            setMsg(gameError(t, e));
            return null;
          }
        },
      }
    : undefined;
  const liveCtl: LiveCtl | undefined = liveId
    ? {
        deploy: async (tk, ship, y) => {
          try {
            return (await gameLiveDeploy(liveId, tk, ship, y)).battle;
          } catch (e) {
            setMsg(gameError(t, e));
            return null;
          }
        },
        end: async (tk) => {
          try {
            const r = await gameLiveEnd(liveId, tk);
            apply(r.state);
            getPirate().then(setPirate).catch(() => undefined);
            return r.battle;
          } catch (e) {
            setMsg(gameError(t, e));
            return null;
          }
        },
      }
    : undefined;
  // G2c-3 친구 조선소: 작전 짜기 열기 (정찰 창·방어 기록의 복수하기)
  const openRaid = async (id: string, revenge?: string) => {
    setSeaOpen(false);
    setDefOpen(false);
    setSelected(null);
    setInfo(null);
    setMode("home");
    setExamErr("");
    setRaid(null);
    setRaidId(id);
    try {
      const [tg, pr] = await Promise.all([getRaidTarget(id), getPirate()]);
      setPirate(pr);
      setRaid({ target: tg, revenge });
    } catch (e) {
      setExamErr(gameError(t, e));
    }
  };
  const closeRaid = () => {
    setRaid(null);
    setRaidId(null);
  };
  const raidAttack = async (p: PlanLaunch) => {
    if (busy || !raid || !p.morale_id) return;
    setBusy(true);
    setExamErr("");
    // 시간차 출동 전투: 3문제 채점 → 배는 바다 밖에서 기다림 → 전투 화면에서 하나씩 보냄
    try {
      if (data?.land_battle) {
        markTrail("launch");
        const r = await gameLandRaidStart({ target: raid.target.id, ships: p.ships, crews: crewsOf(p.loads), morale_id: p.morale_id,
          answers: p.answers ?? {}, revenge: raid.revenge ?? null });
        markTrail("start");
        setBattleDef(false);
        setLandLive({ id: r.id, battle: r.battle });
        closeRaid();
        return;
      }
      const r = await gameLiveRaidStart({ target: raid.target.id, ships: p.ships, loads: p.loads, morale_id: p.morale_id,
        answers: p.answers ?? {}, revenge: raid.revenge ?? null });
      setBattleDef(false);
      setLiveId(r.id);
      setBattle(r.battle);
      closeRaid();
    } catch (e) {
      clearTrail();
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const openDefense = async () => {
    setDefNotice(false);
    setDefOpen(true);
    await loadDefense(false);
    gameDefenseSeen().catch(() => undefined);
  };
  const closeNotice = () => {
    setDefNotice(false);
    setDefense((d) => (d ? { ...d, unseen: 0, log: d.log.map((r) => ({ ...r, seen: true })) } : d));
    gameDefenseSeen().catch(() => undefined);
  };
  const revenge = (row: GameDefenseRow) => openRaid(row.by_id, row.id);
  const openTyphoon = async () => {
    setMode("typhoon");
    setTyphoon(null);
    setTyphoonRes(null);
    setAnswers({});
    setExamErr("");
    setBusy(true);
    try {
      setTyphoon(await gameTyphoonStart(i18n.language));
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const submitTyphoon = async () => {
    if (!typhoon || busy) return;
    setBusy(true);
    setExamErr("");
    try {
      const r = await gameTyphoonSubmit(typhoon.id, answers);
      setTyphoonRes(r);
      apply(r.state);
    } catch (e) {
      setExamErr(gameError(t, e));
    } finally {
      setBusy(false);
    }
  };

  // 자원 칩을 누르면: 무엇인지·어떻게 얻는지·어디에 쓰는지 (+ 쓸 곳으로 가기)
  const busyB = data.buildings.find((b) => b.busy_until) ?? null;
  // 본관 다음 레벨까지 모자란 강판 (점검 방1: 무엇이 모자란지 바로 보이게)
  const hqNext = hqB?.next ? { lv: hqB.next.level, more: Math.max(0, (hqB.next.cost.steel ?? 0) - data.resources.steel) } : null;
  const shipBusy = data.ship && !data.ship.ready ? data.ship : data.war_build && !data.war_build.ready ? data.war_build : null;
  const infoAction = (k: ResKey): { label: string; onPress: () => void } | null => {
    if (k === "tech" || k === "passes") {
      if (busyB) return { label: t("gm_infoUseOn", { name: name(busyB.type) }), onPress: () => { setInfo(null); setMode("home"); setSelected(busyB.id); } };
      if (shipBusy) return { label: t("gm_infoUseOn", { name: t(`gm_ship_${shipBusy.kind}`) }), onPress: () => { setInfo(null); setSelected(null); setShipTab(shipBusy.war ? "war" : "merchant"); setMode("ship"); } };
      if (rc?.left !== undefined) return { label: t("gm_infoUseOn", { name: t("gm_reclaim") }), onPress: () => { setInfo(null); setSelected(null); setMode("build"); } };
      return null;
    }
    if (k === "steel" || k === "rods") return { label: t("gm_supplyGo"), onPress: () => openSupply() };
    return null;
  };

  // 웰디가 하는 말 (처음 따라 하기 중이면 그 단계, 아니면 오늘의 할 일)
  const tipText = (x: GameTip) => {
    const p: Record<string, string | number> = { ...x };
    if (typeof x.type === "string") p.name = name(x.type);
    if (typeof x.kind === "string") p.ship = t(`gm_ship_${x.kind}`);
    if (typeof x.stage === "number") p.stage = t(stageKey(x.stage, typeof x.kind === "string" && WAR_KINDS.includes(x.kind)));
    return t(`gm_tip_${x.id === "ship_ready" ? "ship_done" : x.id}`, p);
  };
  const buddyLine = tutStep ? t(`gm_tut_${tutStep}`, { steel: data.earn.daily_done_steel }) : tip ? tipText(tip) : t("gm_tip_none");
  // 말풍선은 BUBBLE_LINES 줄 크기로 고정, 넘치면 장으로 나눠 눌러서 넘김
  const pages = splitPages(buddyLine, bubbleW, BUBBLE_LINES);
  const page = Math.min(pageAt.line === buddyLine ? pageAt.at : 0, pages.length - 1);
  const bubbleNext = () => {
    if (page < pages.length - 1) setPageAt({ line: buddyLine, at: page + 1 });
    else if (tutStep) setPageAt({ line: buddyLine, at: 0 });
    else if (tips.length < 2) setWeldyBig(false);
    else setTipAt((n) => n + 1);
  };

  const tipAction = (x: GameTip | undefined): { label: string; onPress: () => void } | null => {
    if (!x) return null;
    switch (x.id) {
      case "daily":
      case "study":
        return { label: t("gm_goDaily"), onPress: () => router.push("/daily") };
      case "ship_ready":
        return { label: t(isWarKind(x.kind) ? "gm_warCommission" : "gm_shipDeliver"), onPress: () => shipNext(isWarKind(x.kind)) };
      case "collect":
        return { label: t("gm_collectAll"), onPress: doCollect };
      case "exam":
        return { label: t("gm_examStart"), onPress: openExam };
      case "supply":
        return { label: t("gm_supplyGo"), onPress: () => openSupply() };
      case "defense":
        return { label: t("gm_build"), onPress: () => { setSelected(null); setMode("build"); } };
      case "pirate":
        return { label: t("gm_bt_go"), onPress: openBattle };
      case "repair":
        return { label: t("gm_fleetSee"), onPress: openWar };
      case "weak": {
        const b = data.buildings.find((k) => k.id === x.bid);
        return b?.defense?.unit ? { label: t("gm_defStudy"), onPress: () => openSupply(b.defense!.unit!.key) } : null;
      }
      case "full": {
        const store = Number(x.steel) >= Number(x.rods) ? "yard" : "rodstore";
        const b = data.buildings.find((k) => k.type === store);
        return b
          ? { label: t("gm_seeBuilding", { name: name(store) }), onPress: () => { setSelected(b.id); setMode("home"); } }
          : { label: t("gm_build"), onPress: () => setMode("build") };
      }
      case "built":
      case "idle": {
        const b = data.buildings.find((k) => k.type === x.type);
        return b
          ? { label: t("gm_seeBuilding", { name: name(String(x.type)) }), onPress: () => { setSelected(b.id); setMode("home"); } }
          : { label: t("gm_build"), onPress: () => setMode("build") };
      }
      case "ship_idle":
        return { label: t("gm_ships"), onPress: () => { setShipTab("merchant"); setMode("ship"); } };
      case "pier":
        return { label: t("gm_buildPier"), onPress: () => startPlace("pier") };
      case "warship":
        return { label: t("gm_warTab"), onPress: openWar };
      case "reclaim":
        return { label: t("gm_reclaim"), onPress: () => { setSelected(null); setMode("build"); } };
      case "pass": {
        const b = data.buildings.find((k) => k.busy_until);
        if (!b && rc?.left !== undefined) return { label: t("gm_reclaim"), onPress: () => { setSelected(null); setMode("build"); } };
        return b ? { label: t("gm_seeBuilding", { name: name(b.type) }), onPress: () => { setSelected(b.id); setMode("home"); } } : null;
      }
      default:
        return null;
    }
  };
  const tutAction = (): { label: string; onPress: () => void } | null => {
    switch (tutStep) {
      case "daily":
        return { label: t("gm_goDaily"), onPress: () => router.push("/daily") };
      case "yard":
        return { label: t("gm_tutBuildYard"), onPress: () => startPlace("yard") };
      case "collect":
        return { label: t("gm_collectAll"), onPress: doCollect };
      case "ship":
        return data.ship
          ? { label: t("gm_ships"), onPress: () => setMode("ship") }
          : { label: t("gm_shipStartBarge"), onPress: () => setMode("ship") };
      case "hq": {
        const hq = data.buildings.find((b) => b.type === "hq");
        if (!hq) return null;
        if (hq.block === "exam") return { label: t("gm_examStart"), onPress: openExam };
        return { label: t("gm_seeBuilding", { name: name("hq") }), onPress: () => { setSelected(hq.id); setMode("home"); } };
      }
      default:
        return null;
    }
  };
  const action = tutStep ? tutAction() : tipAction(tip);
  const barOn = !!sel && mode === "home" && !detail;
  const panelOpen = mode !== "home" || (!!sel && detail);
  const idleBuilder = data.builders.busy < data.builders.total && !tutStep;
  // 건물 고르기 (짓기 목록에서 고르면 화면도 그 건물로 옮김)
  const pickBuilding = (b: GameBuilding, move = true) => {
    setSelected(b.id);
    setDetail(false);
    setMode("home");
    if (move) setFocus({ ...centerOf(b, data.grid, W), n: Date.now() });
  };
  const openCrew = () => {
    const hall = data.buildings.find((b) => b.type === "trainhall" && b.level > 0);
    if (hall) openTrain();
    else setMsg(t("gm_crewNeedHall"));
  };
  // 지도 빈 곳(바다·빈 땅)을 '톡' 눌렀을 때: 열린 오른쪽 창을 닫음 (끌기는 tapOk가 걸러서 안 닫힘)
  // 문제 푸는 창(승급 시험·자재 조달·태풍 훈련)은 적던 답이 사라지지 않게 X로만 닫음
  const tapEmpty = () => {
    setSelected(null);
    setDetail(false);
    if (!STAY_OPEN_MODES.includes(mode)) setMode("home");
  };
  // 배치 바꾸기에서 옮긴 건물 수 (지금 끌고 있는 것 포함)
  const layoutN = (() => {
    const ids = new Set(Object.keys(layout));
    const b = layoutSel ? data.buildings.find((o) => o.id === layoutSel) : null;
    if (b && pick) {
      if (b.x !== pick.x || b.y !== pick.y) ids.add(b.id);
      else ids.delete(b.id);
    }
    return ids.size;
  })();
  const sheetW = Math.min(380, Math.max(280, width * 0.42));
  const foldable = mode === "place" || mode === "layout";
  const pendingN = data.pending.steel + data.pending.rods;

  const mapProps: Omit<React.ComponentProps<typeof GameMap>, "kit" | "layer"> = {
    grid: (data.grid),
    sea: (sea),
    reclaiming: (rc?.left !== undefined),
    fleet: ((data.fleet?.ships ?? []).map((f) => f.kind)),
    W: (W),
    buildings: (mapBuildings),
    selected: (selected),
    labels: (labels),
    names: (names || mode === "place" || mode === "layout"),
    crews: (data.crews?.have),
    scraps: (data.scraps),
    onScrap: (mode === "home" ? clearScrap : undefined),
    onCollect: (doCollect),
    place: (placeSpec),
    ship: (data.ship ? { kind: data.ship.kind, stage: data.ship.stage, war: data.ship.war } : null),
    warBuild: (data.war_build ? { kind: data.war_build.kind as GameWarKind, stage: data.war_build.stage } : null),
    onSelect: ((id) => {
      if (!tapOk()) return;
      if (mode === "layout") return id ? pickLayout(id) : undefined;
      if (!id) return tapEmpty();
      const picked = data.buildings.find((b) => b.id === id)?.type;
      fx(picked === "welding" ? "weld" : picked === "cutting" ? "cut" : "tap");
      setSelected(id);
      setRallyShut(null);
      setDetail(false);
      setMode("home");
    }),
    onPlace: ((x, y) => {
      if (!tapOk()) return;
      // 방파 장벽: 칸을 누를 때마다 바로 한 칸씩 (작업 반장 없이)
      if (placeType === "wall" && !moveId) queueWall(x, y);
      else placeAtCell(x, y);
    }),
    now: ({ left: (b) => (leftOf(b) !== null ? clock(leftOf(b)!) : null), done: t("gm_doneChip") }),
  };

  return (
    <WhyCtx.Provider value={whyKit}>
    <View style={styles.full} onLayout={(e) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      if (w > 0 && h > 0 && (!box || Math.abs(box.w - w) > 0.5 || Math.abs(box.h - h) > 0.5)) setBox({ w, h });
    }}>
      <StatusBar hidden />
      {/* 지도: 한 손가락으로 끌어 옮기고, 두 손가락으로 확대·축소 (메뉴·창에 가려진 곳도 끌어서 봄) */}
      <PanZoom width={width} height={height} contentW={mapDim.width} contentH={mapDim.height} zoom={Math.max(zoom, minZoom)} minZoom={minZoom} maxZoom={2.5} edge={0} onZoom={(z) => setZoom(Math.max(z, minZoom))}
        onMove={(on) => { moving.current = { on, at: Date.now() }; }}
        onTapEmpty={() => tapOk() && tapEmpty()}
        grab={mode === "place" && placeType === "wall" && !moveId
          ? cellBox(data.grid, 0, sea, data.grid, data.grid, W, 0)
          : placeSpec && pick ? cellBox(pick.x, pick.y, placeSpec.w, placeSpec.h, data.grid, W) : null}
        onGrab={onGrab}
        onTapAt={mode === "place" && placeType && pick ? onTapPlace : undefined}
        focus={focus}>
            {/* 새 그림: 정해진 크기로 한 번 그려 두고, 끌기·확대는 지도와 같이 화면 변환으로만 옮김 (끌 때마다 다시 그리면 휴대폰에서 한두 장씩 늦어 떨림) */}
            {newArt ? (
              <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: artDim.width, height: artDim.height,
                transform: [{ translateX: (mapDim.width - artDim.width) / 2 }, { translateY: (mapDim.height - artDim.height) / 2 }, { scale: mapDim.width / artDim.width }] }}>
                <YardCanvas width={artDim.width} height={artDim.height} map={{ ...mapProps, W: artW }} fx={mapFx} onReady={onArtReady} />
              </View>
            ) : null}
            <GameMap {...mapProps} layer={newArt ? "touch" : "all"} />
      </PanZoom>

      {/* 왼쪽 위: 나가기 · 본관 레벨 · 도움말 */}
      <View style={[styles.hudTL, { top: 8 + insets.top, left: 8 + insets.left }]} pointerEvents="box-none">
        <View style={styles.resRow}>
          <Pressable onPress={() => router.back()} style={styles.roundSm} hitSlop={8} accessibilityLabel={t("common_back")}>
            <Ionicons name="arrow-back" size={18} color="#fff" />
          </Pressable>
          <Pressable onPress={() => hqB && pickBuilding(hqB)} style={styles.lvBadge} accessibilityLabel={name("hq")}>
            <Text style={styles.lvNum}>{hqB?.level ?? 1}</Text>
          </Pressable>
          <View>
            <Text style={styles.lvName}>
              {t("gm_hudHq", { n: hqB?.level ?? 1 })}
              {season?.me?.badge ? ` ${BADGE_ICON[season.me.badge]}` : ""}
            </Text>
            <Text style={[styles.lvSub, { color: data.run_today ? "#7FD18F" : "#FFB066" }]}>{data.run_today ? t("gm_runOnShort") : t("gm_runOffShort")}</Text>
          </View>
        </View>
        {/* 왼쪽 세로 작은 단추: 오늘 문제 · 교재 · 오늘 할 일 · 도움말(설정: 이름 보기·배치 바꾸기·소리) */}
        {!panelOpen ? (
          <View style={styles.sideCol}>
            <SideBtn icon="create" label={t("gm_dailyShort")} badge={!data.run_today ? "!" : undefined} onPress={() => router.push("/daily")} />
            <SideBtn
              icon="book"
              label={t("gm_bookShort")}
              onPress={() => (data.book_id ? router.push(`/book?id=${data.book_id}&page=${data.units.next?.pdf_page ?? 1}`) : null)}
            />
            {data.todo ? (
              <SideBtn icon="checkbox" label={t("gm_todoShort")} onPress={() => { setSelected(null); setMode("todo"); }}
                badge={data.todo.claimed ? undefined : data.todo.items.every((i) => i.done) ? "!" : `${data.todo.items.filter((i) => i.done).length}/${data.todo.items.length}`} />
            ) : null}
            <SideBtn icon="help" label={t("gm_helpShort")} onPress={() => setMode("earn")} />
          </View>
        ) : null}
      </View>

      {/* 위 가운데: 이번 주 반 대항전 */}
      {!panelOpen ? (
        <View style={[styles.hudTC, { top: 8 + insets.top }]} pointerEvents="box-none">
          <View style={{ flexDirection: "row", gap: 6 }}>
            <ContestChip v={contest} onPress={() => { setSelected(null); loadContest(); setMode("contest"); }} />
            <SeasonChip v={season} onPress={() => { setSelected(null); setMode("season"); }} />
          </View>
        </View>
      ) : null}

      {/* 오른쪽 위: 자원 (세로로, 창고가 얼마나 찼는지 막대) */}
      {!panelOpen ? (
        <View style={[styles.hudTR, { top: 8 + insets.top, right: 8 + insets.right }]} pointerEvents="box-none">
          {(["steel", "rods", "tech", "passes", "fame"] as ResKey[]).map((k) => (
            <ResBar
              key={k}
              color={RES_COLOR[k]}
              label={t(`gm_${k}`)}
              value={res[k]}
              cap={k === "steel" || k === "rods" ? data.caps[k] : undefined}
              on={info === k}
              onPress={() => setInfo((cur) => (cur === k ? null : k))}
            />
          ))}
          {info ? (
            <View style={styles.infoCard}>
              <View style={styles.rowBetween}>
                <View style={styles.rowStart}>
                  <ResIcon kind={info} size={14} />
                  <Text style={styles.infoTitle}>
                    {t(`gm_${info}`)} {res[info]}
                  </Text>
                </View>
                <Pressable onPress={() => setInfo(null)} hitSlop={10}>
                  <Ionicons name="close" size={18} color="#fff" />
                </Pressable>
              </View>
              <Text style={styles.infoText}>{t(`gm_info_${info}`, { m: data.speed_rule.tech_minutes, h: data.speed_rule.pass_hours })}</Text>
              {(info === "steel" || info === "rods") && res[info] >= data.caps[info] ? (
                <Text style={[styles.infoSmall, { color: "#FFD166" }]}>{t("gm_infoFull", { cap: data.caps[info] })}</Text>
              ) : (info === "steel" || info === "rods") && nearFull(res[info], data.caps[info]) ? (
                <Text style={[styles.infoSmall, { color: NEAR_FULL }]}>
                  {t("gm_infoNearFull", { pct: Math.floor((res[info] / Math.max(1, data.caps[info])) * 100), b: t(info === "steel" ? "gm_b_yard" : "gm_b_rodstore") })}
                </Text>
              ) : null}
              {(info === "steel" || info === "rods") && (data.waiting?.[info] ?? 0) > 0 ? (
                <Text style={styles.infoSmall}>{t("gm_infoWaiting", { n: data.waiting![info] })}</Text>
              ) : null}
              {(info === "tech" || info === "passes") && !busyB && !shipBusy ? <Text style={styles.infoSmall}>{t("gm_infoNothingBusy")}</Text> : null}
              {info === "steel" && hqNext ? (
                <Text style={[styles.infoSmall, { color: hqNext.more > 0 ? "#FFD166" : "#7FD18F" }]}>
                  {hqNext.more > 0 ? t("gm_hqSteelMore", { lv: hqNext.lv, n: hqNext.more.toLocaleString() }) : t("gm_hqSteelOk", { lv: hqNext.lv })}
                </Text>
              ) : null}
              {(info === "steel" || info === "rods") && data.swap && data.swap.day_max > 0 ? (
                <View style={styles.swapBox}>
                  <Text style={styles.infoText}>{t("gm_swapLine", { rate: data.swap.rate, used: data.swap.used, max: data.swap.day_max })}</Text>
                  <View style={styles.rowStart}>
                    {[100, 500, 0].map((n) => {
                      const left = Math.min(data.swap!.day_max - data.swap!.used, Math.floor(res.rods / data.swap!.rate), data.caps.steel - res.steel);
                      const ok = left > 0 && (n === 0 || left >= n);
                      return (
                        <Pressable key={n} disabled={!ok || busy} onPress={() => run(() => gameSwap(n || left))}
                          style={[styles.infoBtn, !ok && { opacity: 0.4 }]} accessibilityRole="button">
                          <Text style={styles.actText}>{n ? t("gm_swapN", { n }) : t("gm_swapMax", { n: Math.max(0, left) })}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              {infoAction(info) ? (
                <Pressable onPress={infoAction(info)!.onPress} style={styles.infoBtn}>
                  <Text style={styles.actText}>{infoAction(info)!.label}</Text>
                  <Ionicons name="chevron-forward" size={14} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 가운데 위: 알림 (몇 초 뒤 사라짐) */}
      {msg || rewards || dropMsg ? (
        <View style={[styles.toastWrap, { top: 8 + insets.top, left: 200, right: panelOpen ? sheetW + 16 : 150 }]} pointerEvents="box-none">
          {rewards ? (
            <Pressable onPress={() => setRewards(null)} style={[styles.toast, { borderColor: colors.success }]}>
              <Text style={styles.toastTitle}>{t("gm_rewardsTitle")}</Text>
              <Text style={styles.toastText}>{rewardLine(t, rewards)}</Text>
              <Text style={styles.toastSmall}>{whyLine(t, rewards.why)}</Text>
            </Pressable>
          ) : null}
          {msg ? (
            <Pressable onPress={() => setMsg("")} style={styles.toast}>
              <Text style={styles.toastText}>{msg}</Text>
            </Pressable>
          ) : null}
          {dropMsg ? (
            <Pressable onPress={() => setDropMsg("")} style={[styles.toast, { borderColor: NEAR_FULL }]}>
              <Text style={styles.toastText}>{dropMsg}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* 아래 왼쪽: 큰 [바다 지도] + 접는 서랍(배 건조·자재 조달·대원) */}
      {!panelOpen && !barOn ? (
        <View style={[styles.hudBL, { bottom: 8 + insets.bottom, left: 8 + insets.left }]} pointerEvents="box-none">
          <BigBtn icon="map" label={t("gm_sea_short")} color="#1E88E5" shadow="#0D47A1" onPress={() => { setSelected(null); setInfo(null); setSeaOpen(true); }} />
          <View style={styles.tray}>
            {trayOpen ? (
              <>
                <Fab icon="boat" label={t("gm_ships")} onPress={() => { setShipTab("merchant"); setMode("ship"); }} badge={data.ship?.ready ? "!" : undefined} />
                <Fab icon="cart" label={t("gm_supplyShort")} onPress={() => openSupply()} />
                <Fab icon="people" label={t("gm_crewShort")} onPress={openCrew} />
              </>
            ) : null}
            <Pressable onPress={() => setTrayOpen((v) => !v)} style={styles.trayArrow} hitSlop={6} accessibilityLabel={t("gm_trayToggle")}>
              <Ionicons name={trayOpen ? "chevron-back" : "chevron-forward"} size={15} color="#fff" />
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* 아래 가운데: 웰디 (작게, 할 말이 있을 때만 짧은 말풍선 · 누르면 크게) */}
      {mode !== "place" && !panelOpen && !barOn ? (
        <View style={[styles.weldy, { bottom: 8 + insets.bottom, left: 8 + insets.left + BL_W, right: 8 + insets.right + BR_W }]} pointerEvents="box-none">
          {tutStep ? (
            <View style={styles.tutRow}>
              <Text style={styles.tutTitle}>{t("gm_tutTitle", { n: (tut.step ?? 0) + 1, total: tut.steps.length })}</Text>
              <View style={styles.steps}>
                {tut.steps.map((s, i) => (
                  <View key={s.id} style={[styles.stepDot, { backgroundColor: s.ok ? colors.primary : i === tut.step ? "#FFD166" : "#FFFFFF33" }]} />
                ))}
              </View>
              <Pressable onPress={() => run(() => gameTutorial(true))} hitSlop={10}>
                <Text style={styles.link}>{t("gm_tutSkip")}</Text>
              </Pressable>
            </View>
          ) : null}
          {weldyBig || tutStep ? (
            <View style={styles.buddyRow}>
              <Pressable
                onPress={bubbleNext}
                style={{ flex: 1, alignSelf: "stretch" }}
                onLayout={(e) => setBubbleW(Math.max(0, e.nativeEvent.layout.width - BUBBLE_PAD))}
                accessibilityLabel={t("gm_bubbleNext")}
              >
                <StudyBuddy compact text={pages[page] ?? ""} size={42} lines={BUBBLE_LINES} boxLines={BUBBLE_LINES} onPress={bubbleNext} />
                {pages.length > 1 ? (
                  <Text style={styles.pageTag}>
                    {page < pages.length - 1 ? `${t("gm_bubbleNextShort")} ${page + 1}/${pages.length} ▶` : `${page + 1}/${pages.length}`}
                  </Text>
                ) : null}
              </Pressable>
              {action ? (
                <Pressable onPress={action.onPress} disabled={busy} style={({ pressed }) => [styles.actBtn, (pressed || busy) && { opacity: 0.6 }]}>
                  <Text style={styles.actText} numberOfLines={2}>
                    {action.label}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color="#fff" />
                </Pressable>
              ) : null}
              {!tutStep ? (
                <Pressable onPress={() => setWeldyBig(false)} hitSlop={10} style={styles.roundSm} accessibilityLabel={t("common_close")}>
                  <Ionicons name="chevron-down" size={18} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Pressable onPress={() => setWeldyBig(true)} style={styles.weldySmall} accessibilityLabel={t("gm_weldyOpen")}>
              <StudyBuddy compact text={buddyLine} size={36} lines={1} onPress={() => setWeldyBig(true)} />
            </Pressable>
          )}
          {weldyBig && !tutStep && tips.length > 1 && page >= pages.length - 1 ? <Text style={[styles.hint, styles.hintOver]}>{t("gm_tipNext")}</Text> : null}
        </View>
      ) : null}

      {/* 아래 오른쪽: 큰 [짓기] + 작업 반장 (쉬는 반장이 있으면 깜빡) */}
      {!panelOpen && !barOn ? (
        <View style={[styles.hudBR, { bottom: 8 + insets.bottom, right: 8 + insets.right }]} pointerEvents="box-none">
          <Text style={[styles.builderChip, idleBuilder && { borderColor: "#FFD166" }]}>
            {t("gm_builders", { busy: data.builders.busy, total: data.builders.total })}
          </Text>
          <BigBtn icon="hammer" label={t("gm_build")} color={colors.primary} shadow="#B85A00" pulse={idleBuilder} onPress={() => setMode("build")} />
        </View>
      ) : null}

      {/* 건물을 누르면: 아래 가운데에 그 건물에서 할 수 있는 단추 */}
      {barOn && sel ? (
        <ActionBar
          b={sel}
          data={data}
          left={leftOf(sel)}
          busy={busy}
          canPay={canPay}
          bottom={8 + insets.bottom}
          onInfo={() => setDetail(true)}
          onUpgrade={() => run(() => gameUpgrade(sel.id))}
          onExam={openExam}
          onCollect={doCollect}
          onMove={() => startMove(sel)}
          onShips={() => { setShipTab("merchant"); setMode("ship"); }}
          onFleet={openWar}
          onArms={() => { setSelected(null); setMode("arms"); }}
          onTrain={openTrain}
          onCrew={openCrew}
          onStudy={(unit) => openSupply(unit)}
        />
      ) : null}
      {/* 집결장을 누르면: 어떤 대원이 몇 명인지 */}
      {barOn && sel?.type === "rally" && data.crews && rallyShut !== sel.id ? (
        <View style={[styles.rallyCard, { top: 60 + insets.top, left: 70 + insets.left }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={[styles.infoTitle, { flex: 1 }]}>{t("gm_rl_title", { u: data.crews.used, c: data.crews.cap })}</Text>
            <Pressable onPress={() => setRallyShut(sel.id)} hitSlop={10} accessibilityLabel={t("common_close")}>
              <Ionicons name="close" size={20} color="#fff" />
            </Pressable>
          </View>
          {CREW_KINDS.filter((k) => (data.crews!.have[k] ?? 0) > 0).length ? (
            <View style={styles.rallyGrid}>
              {CREW_KINDS.filter((k) => (data.crews!.have[k] ?? 0) > 0).map((k) => (
                <View key={k} style={styles.rallyItem}>
                  <CrewFigure kind={k} size={22} />
                  <Text style={styles.infoText}>
                    {t(`gm_crew_${k}`)} ×{data.crews!.have[k]}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.infoSmall}>{t("gm_rl_none")}</Text>
          )}
          {data.crews.hurt > 0 ? <Text style={[styles.infoSmall, { color: "#FFAB91" }]}>{t("gm_rl_hurt", { n: data.crews.hurt })}</Text> : null}
        </View>
      ) : null}

      {/* 오른쪽 패널: 건물·짓기·배·자원 얻는 법·자리 고르기 */}
      {panelOpen && foldable && fold ? (
        // 접은 창: 지도를 가리지 않게 아래 오른쪽에 꼭 필요한 단추만
        <View style={[styles.foldBar, { right: 8 + insets.right, bottom: 8 + insets.bottom }]}>
          <Pressable onPress={() => setFold(false)} style={styles.roundSm} hitSlop={8} accessibilityLabel={t("gm_sheetOpen")}>
            <Ionicons name="chevron-back" size={18} color="#fff" />
          </Pressable>
          {mode === "layout" ? (
            <>
              <View style={styles.foldBtn}><AppButton label={t("gm_layoutSave")} icon="save" disabled={busy} onPress={saveLayout} /></View>
              <View style={styles.foldBtn}><AppButton label={t("common_cancel")} variant="secondary" onPress={endLayout} /></View>
            </>
          ) : placeType === "wall" && !moveId ? (
            <View style={styles.foldBtn}><AppButton label={t("gm_wallDone")} icon="checkmark" onPress={() => setMode("build")} /></View>
          ) : (
            <>
              <View style={styles.foldBtnWide}><GBtn label={moveId ? t("gm_moveHere") : t("gm_buildHere")} disabled={busy} why={pick ? null : whyKit.say(t("gm_placeHint"))} note={false} onPress={confirmPlace} /></View>
              <View style={styles.foldBtn}><AppButton label={t("common_cancel")} variant="secondary" onPress={() => setMode(moveId ? "home" : "build")} /></View>
            </>
          )}
        </View>
      ) : null}
      {panelOpen && foldable && !fold ? (
        <Pressable onPress={() => setFold(true)} hitSlop={8} accessibilityLabel={t("gm_sheetFold")}
          style={[styles.roundSm, { position: "absolute", top: 14 + insets.top, right: 8 + insets.right + sheetW - 12, zIndex: 5 }]}>
          <Ionicons name="chevron-forward" size={18} color="#fff" />
        </Pressable>
      ) : null}
      {panelOpen && !(foldable && fold) ? (
        <View style={[styles.sheet, { width: sheetW, top: 8 + insets.top, bottom: 8 + insets.bottom, right: 8 + insets.right }]}>
          <ScrollView contentContainerStyle={{ gap: space.sm, padding: space.sm }}>
            {mode === "place" && placeType === "wall" && !moveId ? (
              <Card style={{ gap: space.sm }}>
                <Text style={styles.cardTitle}>{t("gm_placeTitle", { name: name("wall") })}</Text>
                <Text style={styles.small}>{t("gm_wallHint")}</Text>
                {(() => {
                  const c = data.catalog.find((k) => k.type === "wall");
                  return c ? (
                    <View style={{ gap: 4 }}>
                      <Text style={styles.text}>{t("gm_defCount", { n: (c.have ?? 0) + wallQ.length, max: c.max ?? 0 })}</Text>
                      <CostIcons cost={c.cost} instant res={data.resources} />
                    </View>
                  ) : null;
                })()}
                <LegendDot color="#73C985" label={t("gm_legendFree")} />
                <AppButton label={t("gm_wallDone")} icon="checkmark" onPress={() => setMode("build")} />
              </Card>
            ) : mode === "place" && placeType ? (
              <Card style={{ gap: space.sm }}>
                <Text style={styles.cardTitle}>{moveId ? t("gm_moveTitle", { name: name(placeType) }) : t("gm_placeTitle", { name: name(placeType) })}</Text>
                <Text style={styles.small}>{pick ? t("gm_placePicked") : t("gm_placeHint")}</Text>
                <LegendDot color="#73C985" label={t("gm_legendFree")} />
                <GBtn label={moveId ? t("gm_moveHere") : t("gm_buildHere")} disabled={busy} why={pick ? null : whyKit.say(t("gm_placeHint"))} note={false} onPress={confirmPlace} />
                <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setMode(moveId ? "home" : "build")} />
              </Card>
            ) : sel && mode === "home" ? (
              <BuildingPanel
                b={sel}
                data={data}
                left={leftOf(sel)}
                busy={busy}
                canPay={canPay}
                onUpgrade={() => run(() => gameUpgrade(sel.id))}
                onSpeed={(using) => run(() => gameSpeedup(sel.id, using))}
                onCollect={doCollect}
                onMove={() => startMove(sel)}
                onShips={() => { setShipTab("merchant"); setMode("ship"); }}
                onFleet={openWar}
                onExam={openExam}
                onStudy={(unit) => openSupply(unit)}
                onBook={(page) => data.book_id && router.push(`/book?id=${data.book_id}&page=${page}`)}
                onArms={() => { setSelected(null); setMode("arms"); }}
                onWalls={() => run(gameWallsUpgrade)}
                onTrain={openTrain}
                onClose={() => setDetail(false)}
              />
            ) : mode === "build" ? (
              <BuildList
                data={data}
                canPay={canPay}
                leftOf={leftOf}
                onNew={startPlace}
                onPick={(b) => pickBuilding(b)}
                onExam={openExam}
                onClose={() => setMode("home")}
                top={rc ? (
                  <ReclaimCard
                    rc={rc}
                    data={data}
                    left={rc.left !== undefined ? Math.max(0, rc.left - gone()) : null}
                    busy={busy}
                    canPay={canPay}
                    onStart={() => run(gameReclaim, () => setMsg(t("gm_reclaimStarted")))}
                    onSpeed={(using) => run(() => gameSpeedup("reclaim", using))}
                  />
                ) : null}
              />
            ) : mode === "exam" ? (
              <ExamPanel
                exam={exam}
                answers={answers}
                setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
                result={examRes}
                error={examErr}
                busy={busy}
                spec={hqB?.next?.exam ?? null}
                onSubmit={submitExam}
                onRetry={openExam}
                onUpgrade={() => hqB && run(() => gameUpgrade(hqB.id), () => closeExam())}
                canUpgrade={!!hqB && !!hqB.next && canPay(hqB.next.cost) && data.builders.busy < data.builders.total}
                upgradeWhy={!hqB?.next ? null : data.builders.busy >= data.builders.total ? whyKit.workers() : whyKit.lack(hqB.next.cost)}
                upgradeNote={!hqB?.next ? "" : data.builders.busy >= data.builders.total ? t("gm_err_builders") : !canPay(hqB.next.cost) ? `${t("gm_err_money")} (${costLine(t, hqB.next.cost)})` : costLine(t, hqB.next.cost)}
                onClose={closeExam}
              />
            ) : mode === "supply" ? (
              <SupplyPanel
                supply={supply}
                answers={answers}
                setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
                result={supplyRes}
                error={examErr}
                busy={busy}
                onSubmit={submitSupply}
                onAgain={() => openSupply(supplyUnit)}
                onClose={() => { setMode("home"); setSupply(null); setSupplyRes(null); }}
              />
            ) : mode === "ship" ? (
              <ShipPanel data={data} busy={busy} canPay={canPay} gone={gone()} tab={shipTab} setTab={setShipTab} onClose={() => setMode("home")}
                onRepair={(id) => run(() => gameRepair(id))} onRepairSpeed={(id, using) => run(() => gameSpeedup(`repair:${id}`, using))}
                onHull={(id) => run(() => gameWarshipHull(id))} onFit={(id, w) => run(() => gameWarshipFit(id, w))} onArms={() => setMode("arms")} onCrew={openCrew}
                onStart={(k) => run(() => gameShipStart(k))} onBuildPier={() => startPlace("pier")}
                onNext={shipNext} onSpeed={(war, using) => run(() => gameSpeedup(war ? "warship" : "ship", using))} />
            ) : mode === "battle" ? (
              <BattlePanel key={battleStage ?? 0} initialStage={battleStage} data={data} pirate={pirate} busy={busy} error={examErr} onClose={() => setMode("home")}
                onReplay={replay} onTyphoon={openTyphoon} onFleet={openWar} onPlan={openPlan} />
            ) : mode === "typhoon" ? (
              <Card style={{ gap: space.sm }}>
                <PanelHead title={t("gm_ty_title")} onClose={() => { setMode("battle"); openBattle(); }} />
                <Text style={styles.small}>{t("gm_ty_rule", { wall: pirate?.typhoon.wall_part ?? 60, quiz: 100 - (pirate?.typhoon.wall_part ?? 60) })}</Text>
                {examErr ? <Text style={styles.warn}>{examErr}</Text> : null}
                {!typhoon && !examErr ? <ActivityIndicator color={colors.primary} /> : null}
                {typhoon ? <QuizList questions={typhoon.questions} answers={answers} setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))} result={typhoonRes} /> : null}
                {typhoon && !typhoonRes ? (
                  <GBtn
                    label={t("gm_examSubmit", { done: typhoon.questions.filter((q) => String(answers[q.id] ?? "").trim() !== "").length, total: typhoon.total })}
                    icon="checkmark-done-outline"
                    disabled={busy}
                    why={typhoon.questions.some((q) => String(answers[q.id] ?? "").trim() === "")
                      ? whyKit.say(t("gm_whyAnswerAll", { n: typhoon.questions.filter((q) => String(answers[q.id] ?? "").trim() === "").length })) : null}
                    onPress={submitTyphoon}
                  />
                ) : null}
                {typhoonRes ? (
                  <View style={[styles.examResult, { borderColor: typhoonRes.pct >= 80 ? colors.success : colors.warning }]}>
                    <Text style={[styles.cardTitle, { color: typhoonRes.pct >= 80 ? colors.success : colors.warning }]}>{t("gm_ty_result", { pct: typhoonRes.pct })}</Text>
                    <Text style={styles.small}>{t("gm_ty_parts", { wall: typhoonRes.wall_pct, quiz: typhoonRes.quiz_pct, right: typhoonRes.right, total: typhoonRes.total })}</Text>
                    <Text style={styles.text}>
                      {t("gm_steel")} +{typhoonRes.got.steel} · {t("gm_rods")} +{typhoonRes.got.rods}
                      {typhoonRes.got.tech ? ` · ${t("gm_tech")} +${typhoonRes.got.tech}` : ""}
                    </Text>
                    <StudyBuddy compact size={40} text={t(typhoonRes.wall_pct < (pirate?.typhoon.wall_part ?? 60) ? "gm_ty_moreWalls" : "gm_ty_good")} />
                  </View>
                ) : null}
              </Card>
            ) : mode === "arms" ? (
              <ArmsPanel data={data} busy={busy} onClose={() => setMode("home")} onFleet={openWar}
                onResearch={(k) => run(() => gameWeaponResearch(k))} onUpgrade={(k) => run(() => gameWeaponUpgrade(k))} />
            ) : mode === "contest" ? (
              <Card style={{ gap: space.sm }}>
                <PanelHead title={t("gm_ct_contestTitle")} info={t("gm_ct_info")} onClose={() => setMode("home")} />
                <ContestBody v={contest} setV={setContest} onState={apply} errorText={(e) => gameError(t, e)} />
              </Card>
            ) : mode === "season" ? (
              <Card style={{ gap: space.sm }}>
                <PanelHead title={t("gm_ss_title")} info={t("gm_ss_info")} onClose={() => setMode("home")} />
                <SeasonBody first={season} onLoaded={setSeason} errorText={(e) => gameError(t, e)} />
              </Card>
            ) : mode === "todo" && data.todo ? (
              <Card style={{ gap: space.sm }}>
                <PanelHead title={t("gm_todoTitle")} info={t("gm_todoInfo")} onClose={() => setMode("home")} />
                {data.todo.items.map((it) => (
                  <View key={it.key} style={styles.todoRow}>
                    <Ionicons name={it.done ? "checkmark-circle" : "ellipse-outline"} size={22} color={it.done ? "#4CD07D" : colors.muted} />
                    <Text style={[styles.text, { flex: 1 }, it.done && { color: colors.muted, textDecorationLine: "line-through" }]}>{t(`gm_todo_${it.key}`)}</Text>
                    {!it.done ? (
                      <AppButton label={t("gm_todoGo")} variant="secondary"
                        onPress={() => (it.key === "daily" ? router.push("/daily") : it.key === "supply" ? openSupply() : it.key === "crew" ? openCrew() : openBattle())} />
                    ) : null}
                  </View>
                ))}
                <Text style={styles.small}>{t("gm_todoReward", { tech: data.todo.reward.tech, steel: data.todo.reward.steel })}</Text>
                {!data.todo.claimed && data.todo.reward.steel > 0 ? (
                  <RoomLine room={Math.max(0, data.caps.steel - res.steel)} want={data.todo.reward.steel} />
                ) : null}
                {data.todo.claimed ? (
                  <Text style={[styles.text, { color: "#4CD07D" }]}>{t("gm_todoClaimed")}</Text>
                ) : (
                  <GBtn label={t("gm_todoClaim")} icon="gift" disabled={busy} why={!data.todo.items.every((i) => i.done) ? whyKit.say(t("gm_whyTodo"))
                    : data.todo.reward.steel > 0 && res.steel >= data.caps.steel ? whyKit.say(t("gm_whyStoreFull", { b: t("gm_b_yard") })) : null} onPress={claimTodo} />
                )}
                <ClassGift onState={apply} errorText={(e) => gameError(t, e)} />
              </Card>
            ) : mode === "layout" ? (
              <Card style={{ gap: space.sm }}>
                <Text style={styles.cardTitle}>{t("gm_layoutTitle")}</Text>
                <Text style={styles.small}>{layoutSel ? t("gm_layoutPicked", { name: name(placeType ?? "hq") }) : t("gm_layoutHint")}</Text>
                <Text style={styles.text}>{t("gm_layoutCount", { n: layoutN })}</Text>
                <LegendDot color="#73C985" label={t("gm_legendFree")} />
                {layoutSel ? <AppButton label={t("gm_layoutDrop")} icon="checkmark" variant="secondary" onPress={dropLayout} /> : null}
                <AppButton label={t("gm_layoutSave")} icon="save" disabled={busy} onPress={saveLayout} />
                <AppButton label={t("common_cancel")} variant="secondary" onPress={endLayout} />
              </Card>
            ) : mode === "earn" ? (
              <>
                <Card style={{ gap: space.sm }}>
                  <Text style={styles.cardTitle}>{t("gm_settings")}  <Text style={{ fontSize: 12, fontWeight: "400", opacity: 0.6 }}>ver {GAME_BUILD}</Text></Text>
                  <AppButton label={names ? t("gm_namesOn") : t("gm_namesOff")} icon={names ? "pricetags" : "pricetags-outline"} variant="secondary" onPress={() => setNames((v) => !v)} />
                  <AppButton label={t("gm_layoutStart")} icon="move" variant="secondary" onPress={startLayout} />
                  <AppButton label={fxState ? t("gm_fxOn") : t("gm_fxOff")} icon={fxState ? "volume-high" : "volume-mute"} variant="secondary" onPress={toggleFx} />
                  <AppButton label={bgmState ? t("gm_bgmOn") : t("gm_bgmOff")} icon={bgmState ? "musical-notes" : "musical-notes-outline"} variant="secondary" onPress={toggleBgm} />
                  <AppButton label={newArt ? t("gm_artOn") : t("gm_artOff")} icon={newArt ? "color-palette" : "color-palette-outline"} variant="secondary" onPress={toggleArt} />
                </Card>
                <EarnPanel data={data} onClose={() => setMode("home")} />
                <Card style={{ gap: space.xs }}>
                  <LegendDot color="#73C985" label={t("gm_legendFree")} />
                  <LegendDot color="#0B2033" label={t("gm_legendTimer")} />
                  <LegendDot color="#2E9D5B" label={t("gm_legendDone")} />
                  <LegendDot color={RES_COLOR.steel} round label={t("gm_legendCoin")} />
                  <Text style={styles.small}>{t("gm_footnote")}</Text>
                </Card>
              </>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {busy ? (
        <View style={[styles.busy, { top: 8 + insets.top }]} pointerEvents="none">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : null}

      {party ? <LaunchParty info={party} onClose={() => setParty(null)} /> : null}
      {seaOpen ? (
        <SeaMap
          onClose={() => setSeaOpen(false)}
          onPlan={openPlan}
          onRaid={(id) => openRaid(id)}
          onDefense={openDefense}
          defenseNew={defense?.unseen ?? 0}
          onPractice={() => { setSeaOpen(false); setBattleStage(null); openBattle(); }}
          errorText={seaError}
          newArt={newArt}
        />
      ) : null}
      {trainOpen ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: "#0B1A2AF2", zIndex: 55 }]}>
          <ScrollView style={{ width: "100%" }} contentContainerStyle={{ alignItems: "center", padding: space.md }}>
            <View style={styles.trainCard}>
              {pirate ? (
                <CrewTrain crews={pirate.crews} lang={i18n.language} onCrews={(c) => setPirate((p) => (p ? { ...p, crews: c } : p))}
                  onBack={() => { setTrainOpen(false); load(); }} errorText={seaError}
                  renderQuiz={(q) => <QuizList questions={q.questions} answers={q.answers} setAnswer={q.setAnswer} result={q.result} />} />
              ) : examErr ? (
                <>
                  <Text style={styles.warn}>{examErr}</Text>
                  <AppButton label={t("common_back")} onPress={() => setTrainOpen(false)} />
                </>
              ) : (
                <ActivityIndicator color="#fff" />
              )}
            </View>
          </ScrollView>
        </View>
      ) : null}
      {planStage && pirate ? (
        <PlanScreen
          newArt={newArt}
          target={{ kind: "pirate", title: planStage === 7 ? t("gm_fl_planTitle") : t("gm_lv_title", { n: planStage }), base: (data?.land_battle && pirate.stages[planStage - 1].land_base) || pirate.stages[planStage - 1].base,
            map: (data?.land_battle && pirate.land_map) || pirate.map, stage: planStage }}
          pirate={pirate}
          data={data}
          busy={busy}
          error={examErr}
          lang={i18n.language}
          onClose={() => setPlanStage(null)}
          onLaunch={planAttack}
          onCrews={(c) => setPirate((p) => (p ? { ...p, crews: c } : p))}
          errorText={seaError}
          renderQuiz={(q) => <QuizList questions={q.questions} answers={q.answers} setAnswer={q.setAnswer} result={q.result} />}
        />
      ) : null}
      {planStage && !pirate ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: "#0B1A2A" }]}>
          {examErr ? <Text style={styles.warn}>{examErr}</Text> : <ActivityIndicator color="#fff" />}
          {examErr ? <AppButton label={t("common_back")} onPress={() => setPlanStage(null)} /> : null}
        </View>
      ) : null}
      {raid && pirate ? (
        <PlanScreen
          newArt={newArt}
          target={{
            kind: "user", title: t(raid.revenge ? "gm_rd_revengeTitle" : "gm_rd_planTitle", { name: raid.target.name }),
            base: (data?.land_battle && raid.target.land_base) || raid.target.base,
            map: (data?.land_battle && raid.target.land_map) || raid.target.map, loot: raid.target.loot, lootHalf: raid.target.loot_half, block: raid.target.block, morale: raid.target.morale,
          }}
          pirate={pirate}
          data={data}
          busy={busy}
          error={examErr}
          lang={i18n.language}
          onClose={closeRaid}
          onLaunch={raidAttack}
          onCrews={(c) => setPirate((p) => (p ? { ...p, crews: c } : p))}
          errorText={seaError}
          renderQuiz={(q) => <QuizList questions={q.questions} answers={q.answers} setAnswer={q.setAnswer} result={q.result} />}
        />
      ) : null}
      {raidId && !raid ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: "#0B1A2A" }]}>
          {examErr ? <Text style={styles.warn}>{examErr}</Text> : <ActivityIndicator color="#fff" />}
          {examErr ? <AppButton label={t("common_back")} onPress={closeRaid} /> : null}
        </View>
      ) : null}
      {defOpen && defense ? (
        <DefenseLog data={defense} onClose={() => setDefOpen(false)} onReplay={(id) => replay(id, true)} onRevenge={revenge} />
      ) : null}
      {defNotice && defense && !party && !battle ? (
        <View style={[StyleSheet.absoluteFill, styles.partyBg]}>
          <View style={[styles.partyCard, { borderColor: "#57C4E5" }]}>
            <View style={[styles.rowStart, { justifyContent: "center" }]}>
              <Ionicons name="shield-half" size={26} color="#57C4E5" />
              <Text style={styles.partyTitle}>{t("gm_df_noticeTitle")}</Text>
            </View>
            {defense.log.filter((r) => !r.seen).slice(0, 3).map((r) => (
              <StudyBuddy key={r.id} compact size={40}
                text={t(r.stars <= 1 ? "gm_df_noticeHeld" : "gm_df_noticeBroken", { name: r.by, steel: r.lost.steel ?? 0, rods: r.lost.rods ?? 0 })} />
            ))}
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <AppButton label={t("gm_df_open")} icon="shield-half-outline" variant="secondary" onPress={openDefense} />
              </View>
              <View style={{ flex: 1 }}>
                <AppButton label={t("gm_partyOk")} icon="checkmark" onPress={closeNotice} />
              </View>
            </View>
          </View>
        </View>
      ) : null}
      {battle ? (
        <BattleReplay key={liveId ?? battle.id} battle={battle} defense={battleDef} live={liveCtl} newArt={newArt} atEnd={landEnd}
          onClose={() => { setBattle(null); setLiveId(null); setLandEnd(false); }}
          onService={battleDef ? undefined : () => { setBattle(null); setLiveId(null); setSelected(null); setSeaOpen(false); setShipTab("war"); setMode("ship"); load(); }} />
      ) : null}
      {landLive && landCtl ? (
        <LandBattle key={landLive.id} battle={landLive.battle} ctl={landCtl}
          onDone={(r) => { setLandLive(null); setLandEnd(true); setBattle(r); }}
          onClose={() => { void landCtl.end(0).then((r) => { setLandLive(null); if (r) { setLandEnd(true); setBattle(r); } }); }} />
      ) : null}
      {!landLive ? <LandTrailNotice /> : null}
      {!party && data.gifts?.length ? (
        <View style={[StyleSheet.absoluteFill, styles.partyBg]}>
          <View style={[styles.partyCard, { borderColor: "#E05A9B" }]}>
            <View style={[styles.rowStart, { justifyContent: "center" }]}>
              <Ionicons name="gift" size={26} color="#E05A9B" />
              <Text style={styles.partyTitle}>{t("gm_giftTitle")}</Text>
            </View>
            <StudyBuddy compact size={52} text={t("gm_giftBuddy")} />
            {data.gifts.map((g) => (
              <View key={g.id} style={{ gap: 2, alignItems: "center" }}>
                <Text style={styles.partyItemText}>{giftLine(t, g)}</Text>
                {g.memo ? <Text style={styles.small}>{t("gm_giftMemo", { memo: g.memo })}</Text> : null}
              </View>
            ))}
            <AppButton label={t("gm_giftOk")} icon="checkmark" disabled={busy} onPress={() => run(() => gameGiftsSeen(data.gifts!.map((g) => g.id)))} />
          </View>
        </View>
      ) : null}

      {/* 새 그림을 다 불러올 때까지 덮어 두는 불러오기 화면 */}
      {newArt && !artReady ? (
        <View style={styles.artLoading}>
          <Pressable onPress={() => router.back()} style={[styles.round, { position: "absolute", top: 12 + insets.top, left: 12 + insets.left }]} hitSlop={8} accessibilityLabel={t("common_back")}>
            <Ionicons name="arrow-back" size={20} color="#fff" />
          </Pressable>
          <Image source={require("../../assets/buddy/m0.png")} style={{ width: 84, height: Math.round(84 * 364 / 240) }} resizeMode="contain" />
          <Text style={styles.artLoadingText}>{t("gm_artLoading")}</Text>
          <ActivityIndicator color="#fff" />
        </View>
      ) : null}
      {/* 흐린 단추를 눌렀을 때: 웰디가 왜 안 되는지와 해결 방법을 말해 줌 */}
      {why ? (
        <Pressable style={styles.whyBack} onPress={() => setWhy(null)} accessibilityLabel={t("common_close")}>
          <Pressable style={styles.whyCard} onPress={() => null}>
            <StudyBuddy compact size={48} text={why.text} />
            <View style={styles.row2}>
              {why.go ? (
                <View style={{ flex: 1 }}>
                  <AppButton label={why.go.label} icon="arrow-forward-circle-outline" onPress={() => {
                    const go = why.go!;
                    setWhy(null);
                    go.onPress();
                  }} />
                </View>
              ) : null}
              <View style={{ flex: 1 }}>
                <AppButton label={t("common_close")} variant="secondary" onPress={() => setWhy(null)} />
              </View>
            </View>
          </Pressable>
        </Pressable>
      ) : null}
      {/* 웹(아이폰 사파리 등)은 가로 고정이 안 되므로 세로로 들면 돌려 달라고 안내 (점검 고8) */}
      {Platform.OS === "web" && box && box.h > box.w * 1.05 ? (
        <View style={styles.rotate}>
          <Ionicons name="phone-landscape-outline" size={64} color="#FFD166" />
          <Text style={styles.rotateText}>{t("gm_rotate", { name: t("gm_title") })}</Text>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={styles.rotateBack} accessibilityRole="button">
            <Text style={styles.rotateBackText}>{t("common_back")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
    </WhyCtx.Provider>
  );
}

/** 짓기 목록 한 줄 */
type BuildRow = {
  key: string;
  why?: Why | null;
  type: GameBuildingType;
  title: string;
  /** 무엇이 좋아지는지 · 왜 못 하는지 (한 줄) */
  note: string;
  warn?: boolean;
  level?: number;
  cost?: GameCost;
  seconds?: number;
  instant?: boolean;
  off: boolean;
  onPress: () => void;
};

/**
 * [짓기] 목록: 추천(지금 바로 할 수 있고 효과가 큰 것 3개) → 다른 건물 → 방어 시설 → 아직 못 짓는 것(조건).
 * 맨 아래에 작업 반장이 무엇을 하는지.
 */
function BuildList({
  data,
  canPay,
  leftOf,
  top,
  onNew,
  onPick,
  onExam,
  onClose,
}: {
  data: GameState;
  canPay: (c: GameCost) => boolean;
  leftOf: (b: GameBuilding) => number | null;
  top?: React.ReactNode;
  onNew: (type: GameBuildingType) => void;
  onPick: (b: GameBuilding) => void;
  onExam: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const name = (k: string) => t(`gm_b_${k}`);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const free = data.builders.busy < data.builders.total;
  const hq = data.buildings.find((b) => b.type === "hq");
  const hqLv = hq?.level ?? 1;
  const opensNext = data.catalog.filter((c) => c.unlock === hqLv + 1).map((c) => name(c.type));
  const rows: (BuildRow & { score: number; def: boolean; locked: boolean })[] = [];
  // 새로 지을 수 있는 건물·방어 시설
  for (const c of data.catalog) {
    if (c.locked) {
      rows.push({ key: `n-${c.type}`, type: c.type, title: name(c.type), note: t("gm_bl_lockedAt", { n: c.unlock }), warn: true, off: true, why: kit.say(t("gm_bl_lockedAt", { n: c.unlock })), onPress: () => null, score: 0, def: !!c.defense, locked: true });
      continue;
    }
    if (c.full) {
      // 다 지었지만 본관이 오르면 더 지을 수 있음 → 조건을 보여 줌
      if (c.more_at && !c.defense)
        rows.push({ key: `n-${c.type}`, type: c.type, title: `${name(c.type)} (${c.have}/${c.max})`, note: t("gm_bl_moreAt", { n: c.more_at }), warn: true, off: true, why: kit.say(t("gm_bl_moreAt", { n: c.more_at })), onPress: () => null, score: 0, def: false, locked: true });
      continue;
    }
    const noWorker = !c.instant && !free;
    const pay = canPay(c.cost);
    const why = !pay ? kit.lack(c.cost) : noWorker ? kit.workers() : null;
    const note = why ? why.short
      : c.defense ? t("gm_bl_newDef", { n: c.have ?? 0, max: c.max ?? 0 })
      : (c.max ?? 1) > 1 ? t("gm_bl_newMulti", { n: c.have ?? 0, max: c.max ?? 0 }) : t("gm_bl_new");
    rows.push({
      key: `n-${c.type}`, type: c.type, title: name(c.type), note, warn: !pay || noWorker, cost: c.cost, seconds: c.seconds, instant: c.instant,
      off: !pay || noWorker, why, onPress: () => onNew(c.type), score: c.defense ? 60 : 80, def: !!c.defense, locked: false,
    });
  }
  // 올릴 수 있는 건물 (방파 장벽은 많아서 한 줄로: 장벽을 누르면 '모두 올리기')
  const seenWall = { v: false };
  for (const b of data.buildings) {
    if (!b.next || b.level < 1 || leftOf(b) !== null) continue;
    if (b.type === "wall") {
      if (seenWall.v) continue;
      seenWall.v = true;
    }
    const isHq = b.type === "hq";
    const pay = canPay(b.next.cost);
    const noWorker = !b.instant && !free;
    const note =
      b.block === "hq_level" ? t("gm_blockHq")
      : b.block === "exam" ? t("gm_bl_exam")
      : !pay ? (kit.lack(b.next.cost)?.short ?? t("gm_bl_noMoney"))
      : noWorker ? t("gm_err_builders")
      : isHq && opensNext.length ? t("gm_bl_opens", { list: opensNext.slice(0, 3).join(", ") })
      : t("gm_bl_up", { a: b.level, b: b.next.level });
    const off = b.block === "hq_level" || !pay || noWorker;
    rows.push({
      key: `u-${b.id}`, type: b.type, title: `${name(b.type)} → ${t("gm_level", { n: b.next.level })}`, note,
      warn: off || b.block === "exam", level: b.level, cost: b.next.cost, seconds: b.next.seconds, instant: b.instant,
      off: off && b.block !== "exam",
      why: b.block === "hq_level" ? kit.say(t("gm_blockHq")) : !pay ? kit.lack(b.next.cost) : noWorker ? kit.workers() : null,
      onPress: () => (b.block === "exam" && !off ? onExam() : onPick(b)),
      // 추천 순서: 본관 > 새 건물 > 생산·창고 > 그 밖 (레벨 낮을수록 먼저)
      score: (isHq ? 100 : ["cutting", "welding", "yard", "rodstore"].includes(b.type) ? 50 : 40) - b.level,
      def: !!b.defense, locked: false,
    });
  }
  const can = rows.filter((r) => !r.off && !r.locked).sort((a, b) => b.score - a.score);
  const rec = can.slice(0, 3);
  const recKeys = new Set(rec.map((r) => r.key));
  const other = rows.filter((r) => !recKeys.has(r.key) && !r.locked && !r.def);
  const defs = rows.filter((r) => !recKeys.has(r.key) && !r.locked && r.def);
  const locked = rows.filter((r) => r.locked);
  const working = data.buildings.filter((b) => leftOf(b) !== null && b.busy_until);
  const Row = ({ r }: { r: BuildRow }) => (
    <Pressable onPress={() => (r.off ? (r.why ? kit.show(r.why) : null) : r.onPress())} style={({ pressed }) => [styles.blRow, r.off && { opacity: 0.5 }, pressed && { opacity: 0.7 }]}>
      <View style={styles.blIcon}>
        <BuildingIcon type={r.type} level={r.level || 1} />
        {r.level ? <Text style={styles.blLv}>{r.level}</Text> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.textB} numberOfLines={1}>
          {r.title}
        </Text>
        <Text style={[styles.small, { color: r.warn ? colors.warning : "#7FD18F" }]} numberOfLines={2}>
          {r.note}
        </Text>
        {r.cost ? <CostIcons cost={r.cost} seconds={r.seconds} instant={r.instant} res={data.resources} noLack={!!r.why} /> : null}
      </View>
      {r.cost ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : <Ionicons name="lock-closed" size={16} color={colors.muted} />}
    </Pressable>
  );
  // 같은 종류는 한 줄로 접어 두고, 누르면 펼침 (예: 해안포대 3개 → '해안포대 ×3' 한 줄)
  const Groups = ({ list }: { list: BuildRow[] }) => {
    const order: string[] = [];
    const by: Record<string, BuildRow[]> = {};
    for (const r of list) {
      if (!by[r.type]) {
        by[r.type] = [];
        order.push(r.type);
      }
      by[r.type].push(r);
    }
    return (
      <>
        {order.map((k) => {
          const g = by[k];
          if (g.length === 1) return <Row key={k} r={g[0]} />;
          const on = open[k];
          const ready = g.filter((r) => !r.off).length;
          const have = data.buildings.filter((b) => b.type === k && b.level > 0).length;
          return (
            <View key={k} style={{ gap: 6 }}>
              <Pressable onPress={() => setOpen((o) => ({ ...o, [k]: !o[k] }))} style={({ pressed }) => [styles.blRow, pressed && { opacity: 0.7 }]}>
                <View style={styles.blIcon}>
                  <BuildingIcon type={k} />
                  <Text style={styles.blLv}>{have || g.length}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.textB} numberOfLines={1}>{`${name(k)} ×${have || g.length}`}</Text>
                  <Text style={[styles.small, { color: ready ? "#7FD18F" : colors.warning }]} numberOfLines={1}>
                    {ready ? t("gm_bl_groupReady", { n: ready }) : t("gm_bl_groupNone")}
                  </Text>
                </View>
                <Ionicons name={on ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
              </Pressable>
              {on ? <View style={{ gap: 6, paddingLeft: 14 }}>{g.map((r) => <Row key={r.key} r={r} />)}</View> : null}
            </View>
          );
        })}
      </>
    );
  };
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_bl_title")} onClose={onClose} />
      {top}
      {rec.length ? (
        <>
          <Text style={styles.blSec}>{t("gm_bl_rec")}</Text>
          {rec.map((r) => <Row key={r.key} r={r} />)}
        </>
      ) : null}
      {other.length ? (
        <>
          <Text style={styles.blSec}>{t("gm_bl_other")}</Text>
          <Groups list={other} />
        </>
      ) : null}
      {defs.length ? (
        <>
          <View style={{ marginTop: space.xs }}>
            <InfoTitle big title={t("gm_defTitle")} info={t("gm_defIntro")} />
          </View>
          <Groups list={defs} />
        </>
      ) : null}
      {locked.length ? (
        <>
          <Text style={styles.blSec}>{t("gm_bl_locked")}</Text>
          {locked.map((r) => <Row key={r.key} r={r} />)}
        </>
      ) : null}
      {/* 작업 반장: 누가 쉬고 누가 무엇을 짓는지 */}
      <View style={styles.blWorkers}>
        {Array.from({ length: data.builders.total }).map((_, i) => {
          const w = working[i];
          const lf = w ? leftOf(w) : null;
          return (
            <View key={i} style={[styles.blWorker, !w && { borderColor: "#FFD166" }]}>
              <Text style={styles.small} numberOfLines={1}>
                {w ? t("gm_bl_working", { n: i + 1, name: name(w.type), time: clock(lf ?? 0) }) : t("gm_bl_idle", { n: i + 1 })}
              </Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

/** 건물을 눌렀을 때 아래 가운데 단추 줄: 정보 · 올리기 · 그 건물 전용 · 옮기기 */
function ActionBar({
  b,
  data,
  left,
  busy,
  canPay,
  bottom,
  onInfo,
  onUpgrade,
  onExam,
  onCollect,
  onMove,
  onShips,
  onFleet,
  onArms,
  onTrain,
  onCrew,
  onStudy,
}: {
  b: GameBuilding;
  data: GameState;
  left: number | null;
  busy: boolean;
  canPay: (c: GameCost) => boolean;
  bottom: number;
  onCrew: () => void;
  onInfo: () => void;
  onUpgrade: () => void;
  onExam: () => void;
  onCollect: () => void;
  onMove: () => void;
  onShips: () => void;
  onFleet: () => void;
  onArms: () => void;
  onTrain: () => void;
  onStudy: (unit: string) => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const land = !!data.land_battle;
  const btns: { key: string; icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; sub?: string; off?: boolean; why?: Why | null; hot?: boolean; onPress: () => void }[] = [];
  btns.push({ key: "info", icon: "information-circle", label: t("gm_ab_info"), onPress: onInfo });
  const nx = b.next;
  const workers = !b.instant && data.builders.busy >= data.builders.total;
  if (left !== null) btns.push({ key: "speed", icon: "flash", label: t("gm_ab_speed"), sub: clock(left), onPress: onInfo });
  else if (nx && b.block === "exam") btns.push({ key: "exam", icon: "school", label: t("gm_ab_exam"), hot: true, onPress: onExam });
  else if (nx && b.type !== "wall")
    btns.push({
      key: "up", icon: "arrow-up-circle", label: t("gm_ab_up"),
      sub: b.block === "hq_level" ? t("gm_ab_needHq") : workers ? t("gm_ab_noWorker") : costLine(t, nx.cost),
      off: busy || !!b.block || workers || !canPay(nx.cost), hot: true, onPress: onUpgrade,
      why: b.block === "hq_level" ? kit.say(t("gm_blockHq")) : b.block ? null : workers ? kit.workers() : kit.lack(nx.cost),
    });
  if ((b.type === "cutting" || b.type === "welding") && b.pending > 0) btns.push({ key: "collect", icon: "cube", label: t("gm_collectShort"), sub: `+${b.pending}`, hot: true, onPress: onCollect });
  if (b.type === "dock") btns.push({ key: "ships", icon: "boat", label: t("gm_ships"), onPress: onShips });
  if (b.type === "pier" && b.level > 0) btns.push({ key: "fleet", icon: "boat", label: t("gm_ab_warBuild"), onPress: onFleet });
  if (b.type === "academy" && b.level > 0) btns.push({ key: "arms", icon: "flask", label: t("gm_ab_arms"), onPress: onArms });
  if (b.type === "trainhall" && b.level > 0) btns.push({ key: "train", icon: "people", label: t("gm_ab_train"), onPress: onTrain });
  if (b.type === "rally" && b.level > 0) btns.push({ key: "crew", icon: "people", label: t("gm_ab_train"), onPress: onCrew });
  if (b.type === "wall") btns.push({ key: "walls", icon: "layers", label: t("gm_ab_walls"), onPress: onInfo });
  if (b.defense?.unit) btns.push({ key: "study", icon: "create", label: t("gm_ab_study"), onPress: () => onStudy(b.defense!.unit!.key) });
  if (!b.fixed && left === null) btns.push({ key: "move", icon: "move", label: t("gm_move"), onPress: onMove });
  return (
    <View style={[styles.abWrap, { bottom }]} pointerEvents="box-none">
      <Text style={styles.abTitle}>{b.level === 0 ? t("gm_building", { name: t(landKey("gm_b_", b.type, land)) }) : `${t(landKey("gm_b_", b.type, land))} · ${t("gm_level", { n: b.level })}`}</Text>
      {b.stashed ? <Text style={styles.abStash}>{t("gm_stashedOne")}</Text> : null}
      <View style={styles.abRow}>
        {btns.map((x) => (
          <Pressable key={x.key} onPress={() => (x.off ? (x.why && !busy ? kit.show(x.why) : null) : x.onPress())} style={({ pressed }) => [styles.abBtn, x.hot && !x.off && styles.abHot, x.off && { opacity: 0.45 }, pressed && { opacity: 0.7 }]}>
            <Ionicons name={x.icon} size={22} color="#fff" />
            <Text style={styles.abText} numberOfLines={1}>
              {x.label}
            </Text>
            {x.sub ? (
              <Text style={styles.abSub} numberOfLines={1}>
                {x.sub}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** 오른쪽 위 자원 막대 (창고가 있는 자원은 얼마나 찼는지 색 막대) */
function ResBar({ color, label, value, cap, on, onPress }: { color: string; label: string; value: number; cap?: number; on?: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const pct = cap ? Math.min(1, value / Math.max(1, cap)) : 0;
  const near = !!cap && nearFull(value, cap);   // 90% 넘게 참: 주황색으로 "곧 가득 차요"
  const full = !!cap && value >= cap;
  // 가득 찼을 때: 게이지가 반짝반짝(밝아졌다 어두워짐) + 가득 차는 순간 한 번 살짝 흔들림 + "가득" 표시
  const glow = useRef(new Animated.Value(0)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const wasFull = useRef(full);
  useEffect(() => {
    if (!full) {
      glow.setValue(0);
      wasFull.current = false;
      return;
    }
    if (!wasFull.current) {
      wasFull.current = true;
      Animated.sequence([-3, 3, -2, 2, 0].map((x) => Animated.timing(shake, { toValue: x, duration: 60, useNativeDriver: true }))).start();
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [full, glow, shake]);
  // 게이지 폭은 숫자로 (안쪽 폭 = 칸 폭 − 테두리 2). '100%' 는 안쪽 여백만큼 덜 차 보여서 가득이어도 조금 남은 것처럼 보였음
  const inner = (cap ? RES_W : RES_W_NOCAP) - 2;
  return (
    <Animated.View style={{ transform: [{ translateX: shake }] }}>
      <Pressable onPress={onPress} style={[styles.resBar, on && styles.resOn, !cap && { width: RES_W_NOCAP }, near && { borderColor: NEAR_FULL, borderWidth: 1 }, full && { borderColor: "#FFD166" }]} accessibilityLabel={label}>
        {cap ? <View style={[styles.resFill, full ? { right: 0, opacity: 0.75 } : { width: Math.round(pct * inner) }, { backgroundColor: near ? NEAR_FULL + "CC" : color + (full ? "" : "AA") }]} /> : null}
        {full ? <Animated.View pointerEvents="none" style={[styles.resGlow, { opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.45] }) }]} /> : null}
        {resOfColor(color) ? <ResIcon kind={resOfColor(color)!} size={15} /> : <View style={[styles.dot, { backgroundColor: color, width: 5, height: 5, borderRadius: 1 }]} />}
        <Text style={styles.resLabel} numberOfLines={1}>
          {label}
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={[styles.resValue, near && { color: NEAR_FULL }, full && { color: "#FFD166" }]}>{value}</Text>
        {full ? <Text style={styles.resFull}>{t("gm_full")}</Text> : cap ? <Text style={styles.resSub}>/{cap}</Text> : null}
      </Pressable>
    </Animated.View>
  );
}

/** 보상 받기 단추 옆: "창고 남은 자리 강판 300" (모자라면 버려질 양도) */
function RoomLine({ room, want }: { room: number; want: number }) {
  const { t } = useTranslation();
  const short = want > room;
  return (
    <Text style={[styles.small, short && { color: NEAR_FULL }]}>
      {t("gm_roomLeft", { n: room.toLocaleString() })}
      {short && room > 0 ? ` · ${t("gm_roomLost", { n: (want - room).toLocaleString() })}` : ""}
    </Text>
  );
}

/** 자원 칸 폭 (점검 디3: 글자가 작아 키움) */
const RES_W = 136;
const RES_W_NOCAP = 104;

/** 창고가 90% 넘게 찼지만 아직 가득은 아님 */
const NEAR_FULL = "#FF9F43";
function nearFull(value: number, cap: number) {
  return cap > 0 && value >= cap * 0.9 && value < cap;
}

/** 왼쪽 세로 작은 단추 */
function SideBtn({ icon, label, onPress, badge, on }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void; badge?: string; on?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[styles.side, on && { borderColor: "#FFD166" }]} accessibilityLabel={label}>
      <Ionicons name={icon} size={16} color="#fff" />
      <Text style={styles.fabText} numberOfLines={1}>
        {label}
      </Text>
      {badge ? <Text style={styles.fabBadge}>{badge}</Text> : null}
    </Pressable>
  );
}

/** 모서리의 큰 단추 ([바다 지도]·[짓기]). pulse 면 살짝 커졌다 작아짐 (쉬는 작업 반장이 있을 때) */
function BigBtn({ icon, label, color, shadow, onPress, pulse }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; color: string; shadow: string; onPress: () => void; pulse?: boolean }) {
  const k = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!pulse) {
      k.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(k, { toValue: 1.08, duration: 600, useNativeDriver: true }),
        Animated.timing(k, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.delay(900),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, k]);
  return (
    <Animated.View style={{ transform: [{ scale: k }] }}>
      <Pressable onPress={onPress} style={({ pressed }) => [styles.big, { backgroundColor: color, borderBottomColor: shadow }, pressed && { opacity: 0.8 }]} accessibilityLabel={label}>
        <Ionicons name={icon} size={18} color="#fff" />
        <Text style={styles.bigText} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/** 진수식 축하 화면: 색종이 + 웰디 + 받은 것 */
function LaunchParty({ info, onClose }: { info: NonNullable<GameState["delivered_now"]>; onClose: () => void }) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const fall = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(0.6)).current;
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        x: Math.random() * width,
        d: 0.5 + Math.random() * 0.9,
        s: 6 + Math.random() * 8,
        r: Math.random() * 360,
        c: ["#FF8A1F", "#FFD166", "#4FC3F7", "#E05297", "#7FD18F", "#FFFFFF"][i % 6],
      })),
    [width],
  );
  useEffect(() => {
    Animated.loop(Animated.timing(fall, { toValue: 1, duration: 3200, easing: Easing.linear, useNativeDriver: true })).start();
    Animated.spring(pop, { toValue: 1, friction: 4, useNativeDriver: true }).start();
  }, [fall, pop]);
  const ship = t(`gm_ship_${info.kind}`);
  const g = info.got;
  const items: [string, string, number][] = [
    [RES_COLOR.fame, t("gm_fame"), g.fame],
    [RES_COLOR.steel, t("gm_steel"), g.steel],
    [RES_COLOR.rods, t("gm_rods"), g.rods],
    [RES_COLOR.tech, t("gm_tech"), g.tech],
  ];
  if (g.passes) items.push([RES_COLOR.passes, t("gm_passes"), g.passes]);
  return (
    <View style={[StyleSheet.absoluteFill, styles.partyBg]}>
      {pieces.map((p, i) => (
        <Animated.View
          key={i}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: p.x,
            top: -20,
            width: p.s,
            height: p.s * 0.5,
            backgroundColor: p.c,
            transform: [
              { translateY: fall.interpolate({ inputRange: [0, 1], outputRange: [-40 * p.d, (height + 60) * p.d] }) },
              { rotate: `${p.r}deg` },
            ],
          }}
        />
      ))}
      <Animated.View style={[styles.partyCard, { transform: [{ scale: pop }] }]}>
        <Text style={styles.partyTitle}>{t("gm_partyTitle")}</Text>
        <Text style={styles.partyShip}>
          {t("gm_partyShip", { ship, n: info.count })}
        </Text>
        <StudyBuddy compact size={52} text={info.first ? t("gm_partyFirst", { ship }) : t("gm_partyAgain", { ship })} />
        <View style={styles.partyItems}>
          {items.map(([c, l, n]) => (
            <View key={l} style={styles.partyItem}>
              {resOfColor(c) ? <ResIcon kind={resOfColor(c)!} size={16} /> : <View style={[styles.dot, { backgroundColor: c, width: 10, height: 10 }]} />}
              <Text style={styles.partyItemText}>
                {l} +{n}
              </Text>
            </View>
          ))}
        </View>
        {info.first && g.passes ? <Text style={styles.small}>{t("gm_partyFirstPass")}</Text> : null}
        <AppButton label={t("gm_partyOk")} icon="checkmark" onPress={onClose} />
      </Animated.View>
    </View>
  );
}

function rewardLine(t: TFunction, r: NonNullable<GameState["rewards"]>) {
  const parts: string[] = [];
  if (r.steel) parts.push(`${t("gm_steel")} +${r.steel}`);
  if (r.rods) parts.push(`${t("gm_rods")} +${r.rods}`);
  if (r.tech) parts.push(`${t("gm_tech")} +${r.tech}`);
  if (r.passes) parts.push(`${t("gm_passes")} +${r.passes}`);
  return parts.join(" · ");
}

function whyLine(t: TFunction, why: Record<string, number>) {
  return Object.entries(why)
    .map(([k, n]) => {
      const key = k.startsWith("pass_") ? "gm_why_pass" : `gm_why_${k}`;
      const s = t(key, { n });
      return s === key ? "" : s;
    })
    .filter(Boolean)
    .join(" · ");
}

function costLine(t: TFunction, c: GameCost) {
  const parts = [];
  if (c.steel) parts.push(`${t("gm_steel")} ${c.steel}`);
  if (c.rods) parts.push(`${t("gm_rods")} ${c.rods}`);
  return parts.join(" + ") || t("gm_free");
}

type IonName = React.ComponentProps<typeof Ionicons>["name"];

/** 필요 자원·시간을 작은 아이콘 한 줄로 (모자라는 자원은 빨간 글씨). plus면 받는 보상(초록 +) */
function CostIcons({
  cost,
  tech,
  fame,
  passes,
  seconds,
  instant,
  zone,
  res,
  plus,
  lead,
  noLack,
}: {
  /** 모자란 자원 줄을 안 붙임 (한 줄 단추 안에 들어갈 때) */
  noLack?: boolean;
  cost?: { steel?: number; rods?: number } | null;
  tech?: number;
  fame?: number;
  passes?: number;
  seconds?: number;
  instant?: boolean;
  zone?: string;
  res?: GameState["resources"];
  plus?: boolean;
  /** 맨 앞 작은 글씨 (예: "받는 것") */
  lead?: string;
}) {
  const { t } = useTranslation();
  const items: { k: string; color?: string; icon?: IonName; text: string; label: string; low?: boolean }[] = [];
  const sign = plus ? "+" : "";
  const need = (n: number) => `${sign}${n}`;
  // 모자란 자원은 아래에 한 줄로: "모자란 자원: 강판 1,200, 용접봉 300"
  const lackParts: string[] = [];
  if (!plus && res && !noLack) {
    if (cost?.steel && res.steel < cost.steel) lackParts.push(`${t("gm_steel")} ${(cost.steel - res.steel).toLocaleString()}`);
    if (cost?.rods && res.rods < cost.rods) lackParts.push(`${t("gm_rods")} ${(cost.rods - res.rods).toLocaleString()}`);
    if (tech && res.tech < tech) lackParts.push(`${t("gm_tech")} ${(tech - res.tech).toLocaleString()}`);
  }
  if (zone) items.push({ k: "z", icon: "location-outline", text: zone, label: zone });
  if (cost?.steel) items.push({ k: "s", color: RES_COLOR.steel, text: need(cost.steel), label: t("gm_steel"), low: !plus && !!res && res.steel < cost.steel });
  if (cost?.rods) items.push({ k: "r", color: RES_COLOR.rods, text: need(cost.rods), label: t("gm_rods"), low: !plus && !!res && res.rods < cost.rods });
  if (tech) items.push({ k: "t", color: RES_COLOR.tech, text: need(tech), label: t("gm_tech"), low: !plus && !!res && res.tech < tech });
  if (passes) items.push({ k: "p", color: RES_COLOR.passes, text: `${sign}${passes}`, label: t("gm_passes") });
  if (fame) items.push({ k: "f", color: RES_COLOR.fame, text: `${sign}${fame}`, label: t("gm_fame") });
  if (instant) items.push({ k: "i", icon: "flash-outline", text: t("gm_instant"), label: t("gm_instant") });
  else if (seconds) items.push({ k: "c", icon: "time-outline", text: clock(seconds), label: clock(seconds) });
  if (!items.length || (items.length === 1 && zone)) items.push({ k: "0", icon: "gift-outline", text: t("gm_free"), label: t("gm_free") });
  const row = (
    <View style={styles.costRow}>
      {lead ? <Text style={styles.small}>{lead}</Text> : null}
      {items.map((it) => (
        <View key={it.k} style={styles.costItem} accessibilityLabel={`${it.label} ${it.text}`}>
          {it.color ? (resOfColor(it.color) ? <ResIcon kind={resOfColor(it.color)!} size={14} /> : <View style={[styles.dot, { backgroundColor: it.color }]} />) : <Ionicons name={it.icon!} size={12} color={colors.muted} />}
          <Text style={[styles.costText, plus && it.color && { color: "#7FD18F" }, it.low && { color: "#FF8A80" }]}>{it.text}</Text>
        </View>
      ))}
    </View>
  );
  if (!lackParts.length) return row;
  return (
    <View style={{ gap: 2 }}>
      {row}
      <Text style={styles.whyNote}>{t("gm_whyLack", { list: lackParts.join(", ") })}</Text>
    </View>
  );
}

/** ⓘ 단추: 누르면 긴 설명이 펼쳐져요 (평소엔 숨김) */
function InfoBtn({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityLabel={t("gm_infoA11y")}>
      <Ionicons name={open ? "information-circle" : "information-circle-outline"} size={18} color={open ? colors.primary : colors.muted} />
    </Pressable>
  );
}

/** 이름 + 핵심 값 + ⓘ. 설명은 ⓘ를 눌렀을 때만 보여요 */
function InfoTitle({ title, value, valueWarn, info, big, color }: { title: string; value?: string; valueWarn?: boolean; info?: string; big?: boolean; color?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 4, flexShrink: 1 }}>
      <View style={[styles.rowStart, { flexWrap: "wrap" }]}>
        <Text style={[big ? styles.cardTitle : styles.textB, color ? { color } : null]}>{title}</Text>
        {info ? <InfoBtn open={open} onPress={() => setOpen((o) => !o)} /> : null}
        {value ? <Text style={[styles.valueTag, valueWarn && { color: colors.warning }]}>{value}</Text> : null}
      </View>
      {open && info ? <Text style={styles.infoBox}>{info}</Text> : null}
    </View>
  );
}

function LegendDot({ color, label, round }: { color: string; label: string; round?: boolean }) {
  return (
    <View style={styles.rowStart}>
      <View style={[styles.legendDot, { backgroundColor: color, borderRadius: round ? 6 : 2 }]} />
      <Text style={styles.small}>{label}</Text>
    </View>
  );
}

function Fab({ icon, label, onPress, badge }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void; badge?: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.fab, pressed && { opacity: 0.7 }]} accessibilityLabel={label}>
      <Ionicons name={icon} size={13} color="#fff" />
      <Text style={styles.fabText} numberOfLines={1}>
        {label}
      </Text>
      {badge ? <Text style={styles.fabBadge}>{badge}</Text> : null}
    </Pressable>
  );
}

function PanelHead({ title, info, onClose, icon }: { title: string; info?: string; onClose: () => void; /** 건물 창: 제목 앞 건물 그림 */ icon?: { type: string; level: number } }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.rowBetween}>
        <View style={[styles.rowStart, { flexShrink: 1, gap: icon ? 8 : 4 }]}>
          {icon ? <BuildingIcon type={icon.type} level={icon.level} size={44} /> : null}
          <Text style={styles.cardTitle}>{title}</Text>
          {info ? <InfoBtn open={open} onPress={() => setOpen((o) => !o)} /> : null}
        </View>
        <Pressable onPress={onClose} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      {open && info ? <Text style={styles.infoBox}>{info}</Text> : null}
    </View>
  );
}

function BuildingPanel({
  b,
  data,
  left,
  busy,
  canPay,
  onUpgrade,
  onSpeed,
  onCollect,
  onMove,
  onShips,
  onFleet,
  onExam,
  onStudy,
  onBook,
  onArms,
  onWalls,
  onTrain,
  onClose,
}: {
  b: GameBuilding;
  data: GameState;
  left: number | null;
  busy: boolean;
  canPay: (c: GameCost) => boolean;
  onUpgrade: () => void;
  onSpeed: (using: "tech" | "pass") => void;
  onCollect: () => void;
  onMove: () => void;
  onShips: () => void;
  onFleet: () => void;
  onExam: () => void;
  onStudy: (unit: string) => void;
  onBook: (page: number) => void;
  onArms: () => void;
  onWalls: () => void;
  onTrain: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const name = t(`gm_b_${b.type}`);
  const df = b.defense;
  const walls = b.type === "wall" ? data.buildings.filter((x) => x.type === "wall") : [];
  const wallLow = walls.length ? Math.min(...walls.map((x) => x.level)) : 0;
  const wallTodo = walls.filter((x) => x.level === wallLow);
  const wallNext = wallTodo[0]?.next;
  const wallCost = wallNext ? { steel: wallNext.cost.steel * wallTodo.length, rods: wallNext.cost.rods * wallTodo.length } : null;
  const lines: string[] = [];
  if (b.rate) lines.push(t("gm_rate", { n: b.rate, res: t(b.type === "cutting" ? "gm_steel" : "gm_rods") }));
  if (b.cap) lines.push(t("gm_cap", { n: b.cap, res: t(b.type === "yard" ? "gm_steel" : "gm_rods") }));
  if (b.pending > 0) lines.push(t("gm_pendingLine", { n: b.pending }));
  if (b.room && b.level > 0) lines.push(t(`gm_roomLine_${b.type}`, { n: b.room, step: b.room_step ?? 0 }));
  if (b.type === "pier" && b.level > 0) lines.push(t("gm_fleetLine", { n: data.fleet?.ships.length ?? 0, cap: data.fleet?.cap ?? 0 }));
  if (b.type === "pier" && b.next && b.level > 0) lines.push(t("gm_pierNext", { n: b.next.level + 1 }));
  const speedTech = left !== null ? Math.ceil(left / (data.speed_rule.tech_minutes * 60)) : 0;
  const nx = b.next;
  const block = b.block;
  const workers = !b.instant && data.builders.busy >= data.builders.total;
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={b.level === 0 ? t("gm_building", { name }) : `${name} · ${t("gm_level", { n: b.level })}`} info={t(`gm_desc_${b.type}`)} onClose={onClose} icon={{ type: b.type, level: b.level }} />
      {lines.map((l) => (
        <Text key={l} style={styles.text}>
          {l}
        </Text>
      ))}
      {left !== null ? (
        <>
          <InfoTitle title={t("gm_leftLine", { time: clock(left) })} info={t("gm_speedRule", { m: data.speed_rule.tech_minutes, h: data.speed_rule.pass_hours })} />
          <View style={styles.row2}>
            <View style={{ flex: 1 }}>
              <GBtn
                label={t("gm_speedTech", { n: speedTech })}
                variant="secondary"
                disabled={busy}
                why={kit.lack({ tech: speedTech })}
                onPress={() => onSpeed("tech")}
              />
            </View>
            <View style={{ flex: 1 }}>
              <GBtn label={t("gm_speedPass")} variant="secondary" disabled={busy} why={kit.lack({ passes: 1 })} onPress={() => onSpeed("pass")} />
            </View>
          </View>
        </>
      ) : null}
      {b.type === "dock" ? <AppButton label={t("gm_ships")} icon="boat-outline" onPress={onShips} /> : null}
      {b.type === "pier" && b.level > 0 ? <AppButton label={t("gm_fleetSee")} icon="boat-outline" onPress={onFleet} /> : null}
      {(b.type === "cutting" || b.type === "welding") && b.pending > 0 ? <AppButton label={t("gm_collectAll")} icon="cube-outline" onPress={onCollect} disabled={busy} /> : null}
      {b.type === "academy" ? <AppButton label={t("gm_armsTitle")} icon="flask-outline" onPress={onArms} /> : null}
      {b.type === "trainhall" && b.level > 0 ? <AppButton label={t("gm_ct_title")} icon="people-outline" onPress={onTrain} /> : null}
      {df ? (
        <View style={styles.next}>
          <Text style={styles.text}>
            {df.dmg > 0 ? t("gm_defPower", { dmg: df.dmg, range: df.range }) : df.buff ? t("gm_defBuff", { n: df.buff, range: df.range }) : t("gm_defHp", { hp: df.hp })}
          </Text>
          {df.unit ? (
            <>
              <Text style={styles.small}>{t("gm_defUnit", { no: df.unit.no, title: df.unit.title })}</Text>
              <InfoTitle
                title={df.rate === null ? t("gm_defRateFew", { n: df.n }) : t("gm_defRate", { rate: df.rate, mult: df.mult.toFixed(2) })}
                color={df.mult < 1 ? "#FF8A80" : df.mult > 1 ? "#7FD18F" : undefined}
                info={t("gm_defRule")}
              />
              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("gm_defStudy")} icon="create-outline" onPress={() => onStudy(df.unit!.key)} disabled={busy} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppButton label={t("gm_defBook")} icon="book-outline" variant="secondary" onPress={() => onBook(df.unit!.pdf_page)} />
                </View>
              </View>
            </>
          ) : (
            <Text style={styles.small}>{t("gm_defNoBook")}</Text>
          )}
          {df.boost ? <Text style={styles.small}>{t("gm_defBoost")}</Text> : null}
        </View>
      ) : null}
      {b.type === "wall" && walls.length > 1 && wallNext && wallCost ? (
        <View style={styles.next}>
          <Text style={styles.text}>{t("gm_wallsAll", { n: wallTodo.length, from: wallLow, to: wallLow + 1 })}</Text>
          <CostIcons cost={wallCost} instant res={data.resources} />
          {wallTodo[0].block === "hq_level" ? <Text style={styles.warn}>{t("gm_blockHq")}</Text> : (
            <GBtn label={t("gm_wallsAllBtn")} icon="layers-outline" disabled={busy} why={kit.lack(wallCost)} onPress={onWalls} />
          )}
        </View>
      ) : null}
      {nx && left === null ? (
        <View style={styles.next}>
          <Text style={styles.text}>{t("gm_nextLevel", { n: nx.level })}</Text>
          <CostIcons cost={nx.cost} seconds={nx.seconds} instant={b.instant} res={data.resources} />
          {block === "exam" && nx.exam ? (
            <>
              <Text style={styles.warn}>{t("gm_examNeed", { rule: examRule(t, nx.exam) })}</Text>
              <AppButton label={t("gm_examStart")} icon="school-outline" onPress={onExam} disabled={busy} />
            </>
          ) : block === "hq_level" ? (
            <Text style={styles.warn}>{t("gm_blockHq")}</Text>
          ) : null}
          {!block ? (
            <GBtn
              label={t("gm_upgrade")}
              icon="arrow-up-circle-outline"
              disabled={busy}
              why={workers ? kit.workers() : kit.lack(nx.cost)}
              onPress={onUpgrade}
            />
          ) : null}
        </View>
      ) : !nx ? (
        <Text style={styles.small}>{t("gm_maxLevel")}</Text>
      ) : null}
      {!b.fixed && left === null ? <AppButton label={t("gm_move")} icon="move-outline" variant="secondary" onPress={onMove} /> : null}
    </Card>
  );
}

function ShipPanel({
  data,
  busy,
  canPay,
  gone,
  tab,
  setTab,
  onClose,
  onStart,
  onBuildPier,
  onNext,
  onSpeed,
  onHull,
  onFit,
  onArms,
  onCrew,
  onRepair,
  onRepairSpeed,
}: {
  onCrew: () => void;
  data: GameState;
  busy: boolean;
  canPay: (c: GameCost) => boolean;
  gone: number;
  onHull: (id: string) => void;
  onFit: (id: string, weapons: GameWeaponKind[]) => void;
  onArms: () => void;
  tab: "merchant" | "war";
  onRepair: (id: string) => void;
  onRepairSpeed: (id: string, using: "tech" | "pass") => void;
  setTab: (t: "merchant" | "war") => void;
  onClose: () => void;
  onStart: (k: GameShipKind | GameWarKind) => void;
  onBuildPier: () => void;
  onNext: (war: boolean) => void;
  onSpeed: (war: boolean, using: "tech" | "pass") => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const fleet = data.fleet;
  const fleetBox = fleet ? (
    <View style={styles.next}>
      <InfoTitle title={t("gm_fleetTitle", { n: fleet.ships.length, cap: fleet.cap })} />
      {fleet.ships.length ? <Text style={styles.small}>{t("gm_armsAuto")}</Text> : null}
      {fleet.cap === 0 ? <Text style={styles.small}>{t("gm_fleetNoPier")}</Text> : null}
      {fleet.ships.length === 0 && fleet.cap > 0 ? <Text style={styles.small}>{t("gm_fleetEmpty")}</Text> : null}
      {fleet.ships.map((f) => {
        const arms = f.weapons ?? ["gun"];
        const have = (data.weapons?.list ?? []).filter((w) => w.level > 0).map((w) => w.kind);
        const cycle = (i: number) => {
          // 칸을 누를 때마다 연구한 무기를 차례로 바꿔 끼움
          const cur = arms[i];
          const nxt = have[(have.indexOf(cur as GameWeaponKind) + 1) % have.length];
          const list = [...arms];
          if (i >= list.length) list.push(have[0]);
          else list[i] = nxt;
          onFit(f.id, list as GameWeaponKind[]);
        };
        const hn = f.hull_next;
        const hullCost = hn ? { steel: hn.cost.steel, rods: hn.cost.rods } : null;
        const canHull = !!hn && !hn.block && !!hullCost && canPay(hullCost) && data.resources.tech >= (hn?.cost.tech ?? 0);
        return (
          <View key={f.id} style={styles.shipCard}>
            <View style={styles.rowStart}>
              <Ionicons name="boat" size={16} color={WAR_COLOR} />
              <Text style={styles.text}>{t("gm_fleetShip", { ship: t(`gm_ship_${f.kind}`), no: f.no })}</Text>
              <Text style={[styles.stateTag, { backgroundColor: f.repair_left !== undefined ? "#B8860B" : f.repair ? "#B3261E" : "#1E8E4A" }]}>
                {t(f.repair_left !== undefined ? "gm_fleetRepairing" : f.repair ? "gm_fleetNeedRepair" : "gm_fleetReady")}
              </Text>
            </View>
            <Text style={styles.small}>
              {t("gm_shipStats2", { hull: f.hull ?? 1, hp: f.max_hp ?? f.hp, attack: f.attack ?? f.power })} · {f.seats ? t("gm_warSeats", { n: f.seats }) : t("gm_warNoSeats")}
            </Text>
            <View style={styles.chips}>
              <Text style={styles.small}>{t("gm_armsLabel")}</Text>
              {Array.from({ length: f.slots }, (_, i) => (
                <Pressable key={i} disabled={busy} onPress={() => (have.length === 0 ? kit.show(kit.say(t("gm_whyNoArms"))) : cycle(i))} style={[styles.chip, !arms[i] && { borderStyle: "dashed" }]}>
                  <Text style={styles.chipText}>{arms[i] ? t(`gm_w_${arms[i]}`) : t("gm_slotEmpty")}</Text>
                </Pressable>
              ))}
            </View>
            {f.repair_left !== undefined ? (
              <View style={{ gap: 4 }}>
                <Text style={styles.warn}>{t("gm_repairing", { time: clock(Math.max(0, f.repair_left - gone)) })}</Text>
                <View style={styles.row2}>
                  <Pressable disabled={busy} onPress={() => { const w = kit.lack({ tech: f.repair_speed?.tech ?? 0 }); if (w) kit.show(w); else onRepairSpeed(f.id, "tech"); }} style={[styles.chip, data.resources.tech < (f.repair_speed?.tech ?? 0) && { opacity: 0.5 }]}>
                    <Text style={styles.chipText}>{t("gm_speedTech", { n: f.repair_speed?.tech ?? 0 })}</Text>
                  </Pressable>
                  <Pressable disabled={busy} onPress={() => { const w = kit.lack({ passes: 1 }); if (w) kit.show(w); else onRepairSpeed(f.id, "pass"); }} style={[styles.chip, data.resources.passes < 1 && { opacity: 0.5 }]}>
                    <Text style={styles.chipText}>{t("gm_speedPass")}</Text>
                  </Pressable>
                </View>
              </View>
            ) : f.repair ? (
              <View style={{ gap: 4 }}>
                {/* 체력이 얼마 남았는지로 보여 줌 (예전 '다침 180/180'은 헷갈림, 박사 질문 2026-11-28) */}
                <Text style={styles.warn}>{t("gm_shipHurt", { hp: Math.max(0, (f.max_hp ?? f.hp) - (f.damage ?? 0)), max: f.max_hp ?? f.hp })}</Text>
                <Pressable disabled={busy} onPress={() => { const w = kit.lack({ rods: f.repair!.rods }); if (w) kit.show(w); else onRepair(f.id); }} style={[styles.linkRow, data.resources.rods < f.repair.rods && { opacity: 0.5 }]}>
                  <Ionicons name="construct-outline" size={14} color={colors.primary} />
                  <Text style={styles.linkText}>{t("gm_repairShort")}</Text>
                  <CostIcons cost={{ rods: f.repair.rods }} seconds={f.repair.seconds} res={data.resources} noLack />
                </Pressable>
                {data.resources.rods < f.repair.rods ? (
                  <Text style={styles.small}>{t("gm_repairNeedRods", { n: f.repair.rods, have: data.resources.rods })}</Text>
                ) : null}
              </View>
            ) : null}
            {hn ? (
              <Pressable disabled={busy || hn.block === "max"} onPress={() => {
                const w = hn.block === "hq_level" ? kit.say(t("gm_hullHq")) : kit.lack({ ...(hullCost ?? {}), tech: hn.cost.tech });
                if (w) kit.show(w); else onHull(f.id);
              }} style={[styles.linkRow, !canHull && { opacity: 0.5 }]}>
                <Ionicons name="arrow-up-circle-outline" size={14} color={colors.primary} />
                <Text style={styles.linkText}>
                  {hn.block === "hq_level" ? t("gm_hullHq") : hn.block === "max" ? t("gm_maxLevel") : t("gm_hullUpShort", { n: hn.level })}
                </Text>
                {!hn.block ? <CostIcons cost={hullCost} tech={hn.cost.tech} res={data.resources} noLack /> : null}
              </Pressable>
            ) : null}
            {hn && !hn.block ? <WhyNote why={kit.lack({ ...(hullCost ?? {}), tech: hn.cost.tech })} /> : null}
          </View>
        );
      })}
      {fleet.ships.length ? <AppButton label={t("gm_armsTitle")} icon="flask-outline" variant="secondary" onPress={onArms} /> : null}
      {/* 대원: 전투 뒤 정비할 때 배 수리와 함께 한곳에서 보이게 */}
      {data.crews ? (
        <View style={styles.shipCard}>
          <View style={styles.rowStart}>
            <Ionicons name="people" size={16} color={WAR_COLOR} />
            <Text style={styles.text}>{t("gm_serviceCrew", { n: Object.values(data.crews.have).reduce((a, n) => a + n, 0), cap: data.crews.cap })}</Text>
          </View>
          {data.crews.hurt > 0 ? <Text style={styles.warn}>{t("gm_rl_hurt", { n: data.crews.hurt })}</Text> : null}
          <AppButton label={t("gm_serviceCrewBtn")} icon="school-outline" variant="secondary" onPress={onCrew} />
        </View>
      ) : null}
    </View>
  ) : null;
  // 만드는 중인 배 한 척의 진행 (상선은 도크, 전투함은 군항 부두에서 따로 한 척씩: 박사 결정 2026-11-29)
  const progress = (s: NonNullable<GameState["ship"]>) => {
    const left = Math.max(0, s.left - gone);
    const ready = s.ready || left <= 0;
    const tech = Math.ceil(left / (data.speed_rule.tech_minutes * 60));
    return (
      <View style={styles.next}>
        <Text style={styles.textB}>{t(s.war ? "gm_warBuilding" : "gm_shipBuilding", { ship: t(`gm_ship_${s.kind}`) })}</Text>
        <View style={styles.steps}>
          {Array.from({ length: STAGES }, (_, i) => (
            <View key={i} style={[styles.stepBar, { backgroundColor: i < s.stage || (i === s.stage && ready) ? colors.primary : i === s.stage ? "#FFD166" : colors.border }]} />
          ))}
        </View>
        <Text style={styles.small}>{Array.from({ length: STAGES }, (_, i) => t(stageKey(i, s.war))).join(" → ")}</Text>
        {ready ? (
          <Text style={styles.text}>{t(s.war ? "gm_warAllDone" : "gm_shipAllDone")}</Text>
        ) : (
          <>
            <Text style={styles.text}>
              {t("gm_stageNow", { stage: t(stageKey(s.stage, s.war)) })} · {t("gm_shipTotalLeft", { time: clock(left) })}
            </Text>
            <Text style={styles.small}>{t("gm_stageAuto")}</Text>
          </>
        )}
        {ready ? (
          <AppButton
            label={t(s.war ? "gm_warCommission" : "gm_shipDeliver")}
            icon="arrow-forward-circle-outline"
            disabled={busy}
            onPress={() => onNext(!!s.war)}
          />
        ) : (
          <View style={styles.row2}>
            <View style={{ flex: 1 }}>
              <GBtn label={t("gm_speedTech", { n: tech })} variant="secondary" disabled={busy} why={kit.lack({ tech })} onPress={() => onSpeed(!!s.war, "tech")} />
            </View>
            <View style={{ flex: 1 }}>
              <GBtn label={t("gm_speedPass")} variant="secondary" disabled={busy} why={kit.lack({ passes: 1 })} onPress={() => onSpeed(!!s.war, "pass")} />
            </View>
          </View>
        )}
      </View>
    );
  };
  const tabs = (
    <View style={styles.row2}>
      {(["merchant", "war"] as const).map((k) => (
        <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, tab === k && styles.tabOn]}>
          <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{t(k === "war" ? "gm_warTab" : "gm_merchantTab")}</Text>
        </Pressable>
      ))}
    </View>
  );
  if (tab === "war") {
    const lockText = (x: NonNullable<GameState["warships"]>[number]) =>
      x.lock === "soon" ? t("gm_warLockSoon", { hq: x.hq, dock: x.pier }) : x.lock === "hq" ? t("gm_needHq", { n: x.hq }) : x.lock === "pier_level" ? t("gm_warLockPierLv", { n: x.pier })
        : x.lock === "pier" ? t("gm_warLockPier") : x.lock === "fleet_full" ? t("gm_warLockFull") : "";
    return (
      <Card style={{ gap: space.sm }}>
        <PanelHead title={t("gm_ships")} info={t("gm_warIntro")} onClose={onClose} />
        {tabs}
        <Text style={styles.small}>{t("gm_warAtPier")}</Text>
        {data.war_build ? progress(data.war_build) : null}
        {fleetBox}
        {fleet?.cap === 0 ? <AppButton label={t("gm_buildPier")} icon="hammer-outline" onPress={onBuildPier} /> : null}
        {(data.war_build ? [] : data.warships ?? []).map((x) => {
          const lock = lockText(x);
          const ok = !x.lock && canPay(x.cost);
          return (
            <View key={x.kind} style={[styles.item, x.lock === "soon" && { opacity: 0.55 }]}>
              <Ionicons name="boat" size={22} color={x.lock ? colors.faint : WAR_COLOR} />
              <View style={{ flex: 1, gap: 2 }}>
                <InfoTitle title={t(`gm_ship_${x.kind}`)} value={lock ? `🔒 ${lock}` : undefined} valueWarn />
                {/* 역할은 ⓘ 안에 숨기지 않고 바로 보이게 (박사 요청 2026-11-29: 어떤 배가 대원을 태우는지 알 수 없었음) */}
                <Text style={styles.text}>{t(`gm_warRole_${x.kind}`)}</Text>
                <Text style={styles.small}>
                  {t("gm_warStats", { hp: x.hp, power: x.power, slots: x.slots })} · {x.seats ? t("gm_warSeats", { n: x.seats }) : t("gm_warNoSeats")}
                </Text>
                <CostIcons cost={x.cost} seconds={x.seconds} res={data.resources} />
              </View>
              <Pressable style={[styles.smallBtn, !ok && { opacity: 0.4 }]} disabled={busy} onPress={() => {
                const w = lock ? kit.say(lock) : kit.lack(x.cost);
                if (w) kit.show(w); else onStart(x.kind);
              }}>
                <Text style={styles.smallBtnText}>{t("gm_shipStart")}</Text>
              </Pressable>
            </View>
          );
        })}
      </Card>
    );
  }
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_ships")} info={t("gm_shipIntroAuto")} onClose={onClose} />
      {tabs}
      <Text style={styles.small}>{t("gm_merchantAtDock")}</Text>
      {data.ship ? progress(data.ship) : null}
      {(data.ship ? [] : data.ships).map((x) => {
        const lock = x.lock === "dock" ? t("gm_shipLockDock", { n: x.dock }) : x.lock === "units" ? t("gm_shipLockUnits", { n: x.units }) : "";
        const ok = !x.lock && canPay(x.cost);
        return (
          <View key={x.kind} style={styles.item}>
            <Ionicons name="boat" size={22} color={x.lock ? colors.faint : colors.primary} />
            <View style={{ flex: 1, gap: 2 }}>
              <InfoTitle
                title={t(`gm_ship_${x.kind}`)}
                value={lock ? `🔒 ${lock}` : undefined}
                valueWarn
                info={`${t("gm_shipPay", { steel: x.pay.steel, rods: x.pay.rods, tech: x.pay.tech })}${x.first_bonus ? `\n${t("gm_shipFirstBonus", { n: x.first_bonus })}` : ""}`}
              />
              <CostIcons cost={x.cost} seconds={x.seconds} res={data.resources} />
              <CostIcons lead={t("gm_getShort")} plus cost={x.pay} tech={x.pay.tech} fame={x.fame} />
            </View>
            <Pressable style={[styles.smallBtn, !ok && { opacity: 0.4 }]} disabled={busy} onPress={() => {
              const w = lock ? kit.say(lock) : kit.lack(x.cost);
              if (w) kit.show(w); else onStart(x.kind);
            }}>
              <Text style={styles.smallBtnText}>{t("gm_shipStart")}</Text>
            </Pressable>
          </View>
        );
      })}
      {data.delivered.length ? <Text style={styles.small}>{t("gm_deliveredCount", { n: data.delivered.length })}</Text> : null}
    </Card>
  );
}

/** 해적 연습 전투: 단계 고르기 → 출격할 전투함·들어갈 길·먼저 칠 목표 → 출격 (자동 전투, 다시 보기) + 태풍 대비 훈련 */
function BattlePanel({
  initialStage,
  data,
  pirate,
  busy,
  error,
  onClose,
  onReplay,
  onTyphoon,
  onFleet,
  onPlan,
}: {
  /** 바다 지도에서 고른 해적 단계 (없으면 아직 별 3개가 아닌 첫 단계) */
  initialStage?: number | null;
  data: GameState;
  pirate: GamePirate | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onReplay: (id: string) => void;
  onTyphoon: () => void;
  onFleet: () => void;
  onPlan: (stage: number) => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const ships = data.fleet?.ships ?? [];
  const ready = ships.filter((f) => !f.damage && f.repair_left === undefined);
  const [stage, setStage] = useState<number | null>(initialStage ?? null);
  const open = pirate?.stages.filter((x) => x.open) ?? [];
  const cur = stage ?? (open.find((x) => x.stars < 3) ?? open[open.length - 1])?.no ?? 1;
  const ty = pirate?.typhoon;
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_bt_panel")} info={t("gm_bt_intro")} onClose={onClose} />
      {error ? <Text style={styles.warn}>{error}</Text> : null}
      {!pirate && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {pirate ? (
        <>
          <View style={styles.chips}>
            {pirate.stages.map((x) => (
              <Pressable key={x.no} onPress={() => (!x.open && !x.monthly ? kit.show(kit.say(t("gm_whyStage"))) : setStage(x.no))} style={[styles.stageChip, cur === x.no && styles.stageOn, !x.open && { opacity: 0.4 }, x.monthly && { borderColor: "#FFD166" }]}>
                <Text style={styles.chipText}>{x.monthly ? `${x.open ? "" : "🔒 "}${t("gm_fl_chip")}` : x.open ? t("gm_bt_stage", { n: x.no }) : `🔒 ${x.no}`}</Text>
                <Text style={styles.starText}>{[0, 1, 2].map((k) => (k < x.stars ? "★" : "☆")).join("")}</Text>
              </Pressable>
            ))}
          </View>
          {(() => {
            const x = pirate.stages[cur - 1];
            const parts = Object.entries(x.counts).filter(([k]) => k !== "hut").map(([k, v]) => `${t(`gm_b_${k}`)} ${v}`);
            if (x.monthly)
              return (
                <View style={styles.next}>
                  <InfoTitle title={t("gm_fl_title", { m: Number((x.month ?? "").slice(5)), lv: x.power })} info={t("gm_fl_info")} />
                  <Text style={styles.small}>{parts.join(" · ")}</Text>
                  <Text style={styles.text}>{t("gm_fl_reward", { a: x.star_fame?.[0] ?? 0, b: x.star_fame?.[1] ?? 0, c: x.star_fame?.[2] ?? 0 })}</Text>
                  {!x.open ? <Text style={styles.warn}>{t("gm_fl_locked")}</Text> : null}
                </View>
              );
            return (
              <View style={styles.next}>
                <InfoTitle title={t("gm_bt_stageTitle", { n: x.no, lv: x.power })} info={t("gm_bt_starRule")} />
                <Text style={styles.small}>{parts.join(" · ")}</Text>
                <CostIcons lead={t("gm_bt_reward")} plus cost={x.reward} tech={x.reward.tech} fame={x.reward.fame} />
              </View>
            );
          })()}
          {ships.length === 0 ? <Text style={styles.warn}>{t("gm_bt_noFleet")}</Text> : null}
          {ships.length > ready.length ? (
            <Pressable onPress={onFleet} style={styles.linkRow}>
              <Ionicons name="construct-outline" size={14} color={colors.primary} />
              <Text style={styles.linkText}>{t("gm_bt_repairGo")}</Text>
            </Pressable>
          ) : null}
          {/* 출동 준비: 배·대원을 고르고, 전투 중에 배를 한 척씩 원하는 해안으로 보냄 */}
          <GBtn label={t("gm_lv_prepare")} icon="navigate-outline" disabled={busy}
            why={!pirate.stages[cur - 1]?.open ? kit.say(t("gm_whyStage")) : ready.length === 0 ? kit.say(t("gm_whyNoFleet")) : null} onPress={() => onPlan(cur)} />
          <Text style={styles.small}>{t("gm_lv_howShort")}</Text>
          {pirate.history.length ? (
            <View style={styles.next}>
              <Text style={styles.text}>{t("gm_bt_history")}</Text>
              {pirate.history.map((h) => (
                <Pressable key={h.id} onPress={() => onReplay(h.id)} style={styles.linkRow}>
                  <Ionicons name="play-circle-outline" size={14} color={colors.primary} />
                  <Text style={styles.linkText}>
                    {h.stage === 7 ? t("gm_fl_chip") : t("gm_bt_stage", { n: h.stage })} {[0, 1, 2].map((k) => (k < h.stars ? "★" : "☆")).join("")} · {h.pct ?? 0}%
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {ty ? (
            <View style={styles.next}>
              <InfoTitle big title={t("gm_ty_title")} info={t("gm_ty_intro", { n: ty.quiz, steel: ty.steel, rods: ty.rods, tech: ty.tech })} />
              <CostIcons lead={t("gm_maxGet")} plus cost={ty} tech={ty.tech} />
              <Text style={styles.small}>{t("gm_ty_walls", { pct: ty.wall_pct, max: ty.wall_part })}</Text>
              {ty.done_today ? (
                <Text style={styles.text}>{t("gm_ty_done")}</Text>
              ) : (
                <AppButton label={t("gm_ty_start")} icon="thunderstorm-outline" disabled={busy} onPress={onTyphoon} />
              )}
            </View>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** 무기 연구: 연구소 레벨에 따라 열리고 기술 포인트로 연구, 레벨 올리기 (본관 레벨까지) */
function ArmsPanel({
  data,
  busy,
  onClose,
  onFleet,
  onResearch,
  onUpgrade,
}: {
  data: GameState;
  busy: boolean;
  onClose: () => void;
  onFleet: () => void;
  onResearch: (k: GameWeaponKind) => void;
  onUpgrade: (k: GameWeaponKind) => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const w = data.weapons;
  const r = data.resources;
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_armsTitle")} info={`${t("gm_armsIntro", { n: w?.academy ?? 0 })}\n${t("gm_armsFoot")}`} onClose={onClose} />
      {(w?.list ?? []).map((x) => {
        const nx = x.next;
        const canUp = !!nx && !nx.block && r.steel >= nx.cost.steel && r.rods >= nx.cost.rods && r.tech >= nx.cost.tech;
        const canRes = !x.level && !x.lock && r.tech >= x.tech;
        return (
          <View key={x.kind} style={styles.item}>
            <Ionicons name={x.level ? "flash" : "lock-closed-outline"} size={20} color={x.level ? "#FFD166" : colors.faint} />
            <View style={{ flex: 1, gap: 2 }}>
              <InfoTitle
                title={t(`gm_w_${x.kind}`)}
                value={x.level ? t("gm_level", { n: x.level }) : x.lock ? `🔒 ${t("gm_needAcademy", { n: x.academy })}` : undefined}
                valueWarn={!x.level && !!x.lock}
                info={t(`gm_wdesc_${x.kind}`)}
              />
              {x.power > 0 ? <Text style={styles.small}>{t("gm_wPower", { n: x.power })}{nx && !nx.block ? ` → ${nx.power}` : ""}</Text> : null}
              {!x.level ? (
                !x.lock ? <CostIcons tech={x.tech} res={r} /> : null
              ) : nx ? (
                nx.block ? (
                  <Text style={styles.warnSm}>{nx.block === "hq_level" ? t("gm_blockHq") : t("gm_maxLevel")}</Text>
                ) : (
                  <CostIcons cost={nx.cost} tech={nx.cost.tech} res={r} />
                )
              ) : null}
            </View>
            {!x.level ? (
              <Pressable style={[styles.smallBtn, !canRes && { opacity: 0.4 }]} disabled={busy} onPress={() => {
                const w = x.lock ? kit.say(t("gm_needAcademy", { n: x.academy })) : kit.lack({ tech: x.tech });
                if (w) kit.show(w); else onResearch(x.kind);
              }}>
                <Text style={styles.smallBtnText}>{t("gm_research")}</Text>
              </Pressable>
            ) : (
              <Pressable style={[styles.smallBtn, !canUp && { opacity: 0.4 }]} disabled={busy || !nx || nx.block === "max"} onPress={() => {
                const w = !nx ? null : nx.block === "hq_level" ? kit.say(t("gm_blockHq")) : kit.lack(nx.cost);
                if (w) kit.show(w); else onUpgrade(x.kind);
              }}>
                <Text style={styles.smallBtnText}>{t("gm_upgradeShort")}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
      <AppButton label={t("gm_fleetSee")} icon="boat-outline" variant="secondary" onPress={onFleet} />
    </Card>
  );
}

/** 간척(땅 넓히기): 지금 크기·다음 단계 조건·공사 중이면 남은 시간과 당기기 */
function ReclaimCard({
  rc,
  data,
  left,
  busy,
  canPay,
  onStart,
  onSpeed,
}: {
  rc: NonNullable<GameState["reclaim"]>;
  data: GameState;
  left: number | null;
  busy: boolean;
  canPay: (c: GameCost) => boolean;
  onStart: () => void;
  onSpeed: (using: "tech" | "pass") => void;
}) {
  const { t } = useTranslation();
  const kit = useContext(WhyCtx);
  const nx = rc.next;
  const tech = left !== null ? Math.ceil(left / (data.speed_rule.tech_minutes * 60)) : 0;
  const why =
    rc.block === "hq_level" && nx ? t("gm_needHq", { n: nx.hq }) : rc.block === "soon" ? t("gm_reclaimSoon") : rc.block === "builders" ? t("gm_err_builders") : "";
  return (
    <View style={[styles.next, { borderTopWidth: 0, paddingTop: 0 }]}>
      <View style={styles.rowStart}>
        <View style={[styles.swatch, { backgroundColor: "#D9C08A" }]} />
        <InfoTitle title={t("gm_reclaim")} value={t("gm_reclaimSize", { g: rc.grid })} info={t("gm_reclaimDesc")} />
      </View>
      {left !== null && nx ? (
        <>
          <Text style={styles.text}>
            {t("gm_reclaimNow", { g: nx.grid })} · {t("gm_leftLine", { time: clock(left) })}
          </Text>
          <View style={styles.row2}>
            <View style={{ flex: 1 }}>
              <GBtn label={t("gm_speedTech", { n: tech })} variant="secondary" disabled={busy} why={kit.lack({ tech })} onPress={() => onSpeed("tech")} />
            </View>
            <View style={{ flex: 1 }}>
              <GBtn label={t("gm_speedPass")} variant="secondary" disabled={busy} why={kit.lack({ passes: 1 })} onPress={() => onSpeed("pass")} />
            </View>
          </View>
        </>
      ) : nx ? (
        <>
          <Text style={styles.small}>{t("gm_reclaimNext", { g: nx.grid, sea: nx.sea })}</Text>
          <CostIcons cost={nx.cost} seconds={nx.seconds} res={data.resources} />
          {why ? <Text style={styles.warnSm}>{why}</Text> : null}
          <AppButton
            label={!rc.block && !canPay(nx.cost) ? t("gm_err_money") : t("gm_reclaimStart", { g: nx.grid })}
            icon="expand-outline"
            disabled={busy || !!rc.block || !canPay(nx.cost)}
            onPress={onStart}
          />
        </>
      ) : (
        <Text style={styles.small}>{t("gm_reclaimMax")}</Text>
      )}
    </View>
  );
}

function EarnPanel({ data, onClose }: { data: GameState; onClose: () => void }) {
  const { t } = useTranslation();
  const e = data.earn;
  const rows: [string, string][] = [
    [t("gm_earn_supply"), `${t("gm_steel")} +${e.supply_steel} · ${t("gm_rods")} +${e.supply_rods}`],
    [t("gm_earn_dailyDone"), `${t("gm_steel")} +${e.daily_done_steel} · ${t("gm_earn_factory")}`],
    [t("gm_earn_dailyOk"), `${t("gm_rods")} +${e.daily_ok_rods} (${t("gm_earn_short")} +${e.daily_ok_rods_short})`],
    [t("gm_earn_redo"), `${t("gm_tech")} +${e.redo_tech}`],
    [t("gm_earn_live"), `${t("gm_rods")} +${e.live_ok_rods}`],
    [t("gm_earn_tutor"), `${t("gm_tech")} +${e.tutor_ok_tech}`],
    [t("gm_earn_unit", { pct: data.units.rule.pages_pct, n: data.units.rule.correct }), `${t("gm_tech")} +${e.unit_done_tech}`],
    [t("gm_earn_practice"), `${t("gm_steel")} +${e.practice_steel}`],
    [t("gm_earn_pass", { high: e.pass_high_score, jump: e.pass_jump }), t("gm_earn_passMax", { n: e.pass_day_max })],
  ];
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_earnTitle")} onClose={onClose} />
      <Text style={styles.small}>{t("gm_earnIntro")}</Text>
      {rows.map(([a, b]) => (
        <View key={a} style={styles.earnRow}>
          <Text style={[styles.text, { flex: 1 }]}>{a}</Text>
          <Text style={[styles.small, { flex: 1, textAlign: "right" }]}>{b}</Text>
        </View>
      ))}
      <Text style={styles.small}>{t("gm_earnNote")}</Text>
    </Card>
  );
}

/** "OX 10 · 단답형 3 중 8개 맞히기" */
function examRule(t: TFunction, ex: { counts: Record<string, number>; total: number; pass: number }) {
  const parts = (["ox", "mc", "word", "short"] as const).filter((k) => ex.counts[k] > 0).map((k) => `${t(`gm_kind_${k}`)} ${ex.counts[k]}`);
  return t("gm_examRule", { list: parts.join(" · "), total: ex.total, pass: ex.pass });
}

function ExamPanel({
  exam,
  answers,
  setAnswer,
  result,
  error,
  busy,
  spec,
  onSubmit,
  onRetry,
  onUpgrade,
  canUpgrade,
  upgradeWhy,
  upgradeNote,
  onClose,
}: {
  exam: GameExam | null;
  answers: Record<string, string | number>;
  setAnswer: (id: string, v: string | number) => void;
  result: GameExamResult | null;
  error: string;
  busy: boolean;
  spec: { counts: Record<string, number>; total: number; pass: number } | null;
  onSubmit: () => void;
  onRetry: () => void;
  onUpgrade: () => void;
  canUpgrade: boolean;
  upgradeWhy?: Why | null;
  upgradeNote: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const kit = useWhy();
  const done = exam ? exam.questions.filter((q) => String(answers[q.id] ?? "").trim() !== "").length : 0;
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_examTitle", { n: exam?.target ?? result?.target ?? "" })} onClose={onClose} />
      {spec ? <Text style={styles.small}>{examRule(t, spec)}</Text> : null}
      {error ? <Text style={styles.warn}>{error}</Text> : null}
      {!exam && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {exam && exam.short_of > 0 ? <Text style={styles.small}>{t("gm_examShortOf", { n: exam.total })}</Text> : null}
      {result ? (
        <Text style={[styles.text, { color: result.passed ? colors.success : colors.warning, fontWeight: "700" }]}>
          {result.passed ? t("gm_examPassed") : t("gm_examFailed")} {t("gm_examScore", { right: result.right, total: result.total, pass: result.pass })}
        </Text>
      ) : null}
      {exam ? <QuizList questions={exam.questions} answers={answers} setAnswer={setAnswer} result={result} /> : null}
      {exam && !result ? (
        <GBtn
          label={t("gm_examSubmit", { done, total: exam.total })}
          icon="checkmark-done-outline"
          disabled={busy}
          why={done < exam.total ? kit.say(t("gm_whyAnswerAll", { n: exam.total - done })) : null}
          onPress={onSubmit}
        />
      ) : null}
      {busy && exam && !result ? <Text style={styles.small}>{t("gm_examGrading")}</Text> : null}
      {result ? (
        <View style={[styles.examResult, { borderColor: result.passed ? colors.success : colors.warning }]}>
          <Text style={[styles.cardTitle, { color: result.passed ? colors.success : colors.warning }]}>
            {result.passed ? t("gm_examPassed") : t("gm_examFailed")}
          </Text>
          <Text style={styles.text}>{t("gm_examScore", { right: result.right, total: result.total, pass: result.pass })}</Text>
          {result.unsure ? <Text style={styles.small}>{t("gm_examUnsure", { n: result.unsure })}</Text> : null}
          {result.passed ? (
            <>
              <GBtn label={t("gm_examUpgrade", { n: result.target })} icon="arrow-up-circle-outline" disabled={busy} why={canUpgrade ? null : upgradeWhy ?? null} note={false} onPress={onUpgrade} />
              {upgradeNote ? <Text style={styles.small}>{upgradeNote}</Text> : null}
            </>
          ) : (
            <AppButton label={t("gm_examRetry")} icon="refresh-outline" disabled={busy} onPress={onRetry} />
          )}
        </View>
      ) : null}
    </Card>
  );
}

type QuizResult = { results: { id: string; correct: boolean | null; feedback: string; correct_choice: number | null; model_answer: string }[] };

/** 문제 목록 (승급 시험·자재 조달 같이 씀): OX 단추, 객관식 목록, 단답형·서술형 입력, 채점 뒤 ✅❌·정답 표시 */
function QuizList({
  questions,
  answers,
  setAnswer,
  result,
}: {
  questions: GameExamQuestion[];
  answers: Record<string, string | number>;
  setAnswer: (id: string, v: string | number) => void;
  result: QuizResult | null;
}) {
  const { t } = useTranslation();
  const res = result ? Object.fromEntries(result.results.map((r) => [r.id, r])) : {};
  return (
    <>
      {questions.map((q, i) => {
        const r = res[q.id];
        const text = q.tr?.question || q.question;
        const choices = q.tr?.choices?.length ? q.tr.choices : q.choices;
        const mine = answers[q.id];
        return (
          <View key={q.id} style={styles.examQ}>
            <Text style={styles.text}>
              {r ? (r.correct ? "✅ " : r.correct === null ? "⏳ " : "❌ ") : ""}
              {i + 1}. [{t(`gm_kind_${q.kind}`)}] {text}
            </Text>
            {q.kind === "ox" ? (
              <View style={styles.row2}>
                {["O", "X"].map((lab, k) => (
                  <Pressable
                    key={lab}
                    disabled={!!result}
                    onPress={() => setAnswer(q.id, k)}
                    style={[styles.choice, { flex: 1, alignItems: "center" }, mine === k && styles.choiceOn, r && r.correct_choice === k && styles.choiceRight]}
                  >
                    <Text style={styles.choiceBig}>{lab}</Text>
                  </Pressable>
                ))}
              </View>
            ) : q.kind === "mc" ? (
              choices.map((c, k) => (
                <Pressable
                  key={k}
                  disabled={!!result}
                  onPress={() => setAnswer(q.id, k)}
                  style={[styles.choice, mine === k && styles.choiceOn, r && r.correct_choice === k && styles.choiceRight]}
                >
                  <Text style={styles.text}>
                    {k + 1}. {c}
                  </Text>
                </Pressable>
              ))
            ) : (
              <TextInput
                editable={!result}
                value={String(mine ?? "")}
                onChangeText={(v) => setAnswer(q.id, v)}
                multiline={q.kind === "short"}
                placeholder={t(q.kind === "short" ? "gm_examTypeLong" : "gm_examTypeWord")}
                placeholderTextColor={colors.faint}
                style={[styles.input, q.kind === "short" && { minHeight: 70, textAlignVertical: "top" }]}
              />
            )}
            {r && (q.kind === "word" || q.kind === "short") && r.model_answer ? (
              <Text style={styles.small}>{t("gm_examModel", { a: r.model_answer })}</Text>
            ) : null}
            {r?.feedback ? <Text style={styles.small}>{r.feedback}</Text> : null}
          </View>
        );
      })}
    </>
  );
}

function SupplyPanel({
  supply,
  answers,
  setAnswer,
  result,
  error,
  busy,
  onSubmit,
  onAgain,
  onClose,
}: {
  supply: GameSupply | null;
  answers: Record<string, string | number>;
  setAnswer: (id: string, v: string | number) => void;
  result: GameSupplyResult | null;
  error: string;
  busy: boolean;
  onSubmit: () => void;
  onAgain: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const kit = useWhy();
  const done = supply ? supply.questions.filter((q) => String(answers[q.id] ?? "").trim() !== "").length : 0;
  const left = supply && supply.day_max ? supply.day_max - supply.done_today - (result ? 1 : 0) : null;
  return (
    <Card style={{ gap: space.sm }}>
      <PanelHead title={t("gm_supplyTitle")} onClose={onClose} />
      <Text style={styles.small}>
        {supply ? t("gm_supplyRule", { steel: supply.steel, rods: supply.rods }) : ""}
        {left !== null ? ` ${t("gm_supplyLeft", { n: Math.max(0, left) })}` : ""}
      </Text>
      {error ? <Text style={styles.warn}>{error}</Text> : null}
      {!supply && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {supply && supply.short_of > 0 ? <Text style={styles.small}>{t("gm_examShortOf", { n: supply.total })}</Text> : null}
      {supply?.swapped ? <Text style={styles.small}>{t("gm_supplySwapped")}</Text> : null}
      {supply ? <QuizList questions={supply.questions} answers={answers} setAnswer={setAnswer} result={result} /> : null}
      {supply && !result ? (
        <GBtn label={t("gm_examSubmit", { done, total: supply.total })} icon="checkmark-done-outline" disabled={busy} why={done < supply.total ? kit.say(t("gm_whyAnswerAll", { n: supply.total - done })) : null} onPress={onSubmit} />
      ) : null}
      {busy && supply && !result ? <Text style={styles.small}>{t("gm_examGrading")}</Text> : null}
      {result ? (
        <View style={[styles.examResult, { borderColor: result.right > 0 ? colors.success : colors.warning }]}>
          <Text style={[styles.cardTitle, { color: result.right > 0 ? colors.success : colors.warning }]}>
            {t("gm_supplyScore", { right: result.right, total: result.total })}
          </Text>
          <View style={styles.rowStart}>
            <ResIcon kind="steel" size={13} />
            <Text style={styles.text}>{t("gm_steel")} +{result.got.steel}</Text>
            <View style={{ marginLeft: 10 }}><ResIcon kind="rods" size={13} /></View>
            <Text style={styles.text}>{t("gm_rods")} +{result.got.rods}</Text>
          </View>
          {result.full ? <Text style={[styles.small, { color: "#FFD166" }]}>{t("gm_supplyFull")}</Text> : null}
          {result.unsure ? <Text style={styles.small}>{t("gm_examUnsure", { n: result.unsure })}</Text> : null}
          {left === null || left > 0 ? (
            <AppButton label={t("gm_supplyAgain")} icon="refresh-outline" disabled={busy} onPress={onAgain} />
          ) : (
            <Text style={styles.small}>{t("gm_supplyDone")}</Text>
          )}
        </View>
      ) : null}
    </Card>
  );
}

const HUD = "#0B2033D9";
const BL_W = 48 + 8 + 3 * 43 + 24 + 16;   // 아래 왼쪽 [바다 지도] + 서랍 자리
const BR_W = 120 + 16;                     // 아래 오른쪽 [짓기]·작업 반장 자리
const BUBBLE_LINES = 3;                    // 웰디 말풍선 고정 줄 수
const BUBBLE_PAD = 42 + 8 + 20 + 21 + 4 + 8;   // 얼굴·간격·말풍선 안쪽·소리 단추 (글 자리 = 너비 - 이만큼)

/** 말을 말풍선 장으로 나눔: 한 장 = lines 줄. 문장 단위로만 끊음 (한 문장이 두 장에 걸치지 않게).
 *  한 문장이 혼자서도 lines 줄을 넘을 때만 쉼표·띄어쓰기에서 나눔. 글자 너비는 어림값. */
function splitPages(text: string, width: number, lines: number): string[] {
  if (!text) return [""];
  if (width < 60) return [text];
  const cw = (ch: string) => (/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF\u3000-\u9FFF\uFF00-\uFFEF]/.test(ch) ? 13 : /[A-Z0-9MW]/.test(ch) ? 8.2 : 7);
  const w = (str: string) => [...str].reduce((a, ch) => a + cw(ch), 0);
  // 단어 단위 줄바꿈으로 몇 줄이 되는지
  const rows = (str: string) => {
    let n = 1, line = 0;
    for (const word of str.split(/\s+/).filter(Boolean)) {
      const ww = w(word);
      if (line > 0 && line + cw(" ") + ww > width) {
        n += 1;
        line = ww;
      } else line += (line > 0 ? cw(" ") : 0) + ww;
      while (line > width) {
        n += 1;
        line -= width;
      }
    }
    return n;
  };
  const sentences = text.split(/(?<=[.!?。！？])\s+/).map((x) => x.trim()).filter(Boolean);
  // 너무 긴 문장만 쉼표 → 띄어쓰기 순으로 나눔
  const parts: string[] = [];
  for (const sn of sentences) {
    if (rows(sn) <= lines) {
      parts.push(sn);
      continue;
    }
    let cur = "";
    for (const piece of sn.split(/(?<=,)\s+|\s+/)) {
      const next = cur ? `${cur} ${piece}` : piece;
      if (cur && rows(next) > lines) {
        parts.push(cur);
        cur = piece;
      } else cur = next;
    }
    if (cur) parts.push(cur);
  }
  const out: string[] = [];
  let page = "";
  for (const part of parts) {
    const next = page ? `${page} ${part}` : part;
    if (page && rows(next) > lines) {
      out.push(page);
      page = part;
    } else page = next;
  }
  if (page) out.push(page);
  return out.length ? out : [text];
}
// 게임 화면은 글자 크게 보기와 상관없이 그대로 (그림·칸 크기가 정해져 있음)
const styles = fixedStyles({
  rotate: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 2000, backgroundColor: "#0B1730", alignItems: "center", justifyContent: "center", gap: 18, padding: 32 },
  rotateText: { color: "#FFFFFF", fontSize: 20, fontWeight: "800", textAlign: "center", lineHeight: 28 },
  rotateBack: { paddingHorizontal: 22, paddingVertical: 10, borderRadius: 20, borderWidth: 1, borderColor: "#9FB3D9" },
  rotateBackText: { color: "#DCE6F7", fontSize: 15, fontWeight: "700" },
  full: { flex: 1, backgroundColor: "#1F6FA8", overflow: "hidden", userSelect: "none" },
  center: { alignItems: "center", justifyContent: "center", backgroundColor: colors.bg },
  trainCard: { backgroundColor: "#0F2236", borderRadius: radius.md, borderWidth: 1, borderColor: "#FFFFFF22", padding: space.sm, gap: space.sm, width: 520, maxWidth: "100%" },
  hudTL: { position: "absolute", gap: 4 },
  artLoading: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 50, backgroundColor: "#1F6FA8", alignItems: "center", justifyContent: "center", gap: 12 },
  artLoadingText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  hudTR: { position: "absolute", gap: 2, alignItems: "flex-end" },
  hudTC: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  hudBL: { position: "absolute", flexDirection: "row", gap: 8, alignItems: "flex-end" },
  hudBR: { position: "absolute", gap: 6, alignItems: "flex-end" },
  lvBadge: { width: 40, height: 42, borderRadius: 10, backgroundColor: "#2F6FC0", borderWidth: 2, borderColor: "#fff", borderBottomWidth: 4, borderBottomColor: "#173F78", alignItems: "center", justifyContent: "center" },
  lvNum: { color: "#fff", fontSize: 20, fontWeight: "800" },
  lvName: { color: "#fff", fontSize: 13, fontWeight: "700", textShadowColor: "#000", textShadowRadius: 3 },
  lvSub: { fontSize: 11, fontWeight: "700", textShadowColor: "#000", textShadowRadius: 3 },
  sideCol: { gap: 6, marginTop: 4 },
  todoRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  side: { width: 46, height: 44, borderRadius: 9, alignItems: "center", justifyContent: "center", gap: 1, ...hudBtn },
  resBar: { width: RES_W, height: 21, borderRadius: 10, backgroundColor: UI.hud, borderWidth: 1, borderColor: "#7FB2E688", flexDirection: "row", alignItems: "center", gap: 3, paddingLeft: 1, paddingRight: 6, overflow: "hidden" },
  resFill: { position: "absolute", left: 0, top: 0, bottom: 0, opacity: 0.55 },
  resGlow: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "#FFF3B0", opacity: 0 },
  resFull: { color: "#3A2A00", backgroundColor: "#FFD166", fontSize: 9, fontWeight: "800", borderRadius: 4, paddingHorizontal: 3, overflow: "hidden" },
  tray: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: HUD, borderRadius: 12, padding: 3 },
  trayArrow: { width: 20, height: 39, alignItems: "center", justifyContent: "center" },
  weldy: { position: "absolute", gap: 4, alignItems: "stretch" },
  weldySmall: { alignSelf: "stretch" },
  builderChip: { color: "#fff", fontSize: 9, fontWeight: "700", backgroundColor: HUD, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 3, overflow: "hidden", borderWidth: 1, borderColor: "transparent" },
  big: { width: 48, height: 48, borderRadius: 10, alignItems: "center", justifyContent: "center", gap: 0, borderBottomWidth: 3 },
  bigText: { color: "#fff", fontSize: 9, fontWeight: "800" },
  abWrap: { position: "absolute", left: 0, right: 0, alignItems: "center", gap: 6 },
  abStash: { color: "#fff", fontSize: 12, backgroundColor: "#C0392BE6", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3, overflow: "hidden", marginTop: 4, maxWidth: 340, textAlign: "center" },
  abTitle: { color: "#12304D", fontSize: 14, fontWeight: "800", backgroundColor: "#FFFFFFF2", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4, overflow: "hidden", borderWidth: 1.5, borderColor: "#12304D", borderBottomWidth: 3 },
  abRow: { flexDirection: "row", gap: 8, flexWrap: "wrap", justifyContent: "center", paddingHorizontal: 8 },
  abBtn: { width: 84, height: 72, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 1, ...hudBtn, borderBottomWidth: 5 },
  abHot: hotBtn,
  abText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  abSub: { color: "#FFE7C2", fontSize: 10 },
  blSec: { color: "#FFE9B0", fontSize: 12, fontWeight: "800", textAlign: "center", backgroundColor: "#24466C", borderRadius: 8, paddingVertical: 4, overflow: "hidden", marginTop: 4 },
  blRow: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: "#1B2E4A", borderRadius: 12, padding: 8, borderWidth: 1, borderColor: "#FFFFFF1F", borderBottomWidth: 3, borderBottomColor: "#0A1626" },
  blIcon: { width: 38, height: 38 },
  blLv: { position: "absolute", left: -4, bottom: -4, color: "#12304D", backgroundColor: UI.gold, borderRadius: 7, paddingHorizontal: 4, fontSize: 11, fontWeight: "800", overflow: "hidden", borderWidth: 1, borderColor: "#12304D" },
  blWorkers: { flexDirection: "row", gap: 6, marginTop: 4 },
  blWorker: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 6 },
  rallyCard: { position: "absolute", backgroundColor: "#0B2033F0", borderRadius: radius.md, padding: 10, gap: 6, width: 300, borderWidth: 1, borderColor: "#FFFFFF33" },
  rallyGrid: { flexDirection: "row", flexWrap: "wrap", rowGap: 4 },
  rallyItem: { width: "50%", flexDirection: "row", alignItems: "center", gap: 4 },
  resRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, alignItems: "center" },
  res: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: HUD, borderRadius: 12, paddingVertical: 4, paddingHorizontal: 8 },
  resValue: { color: "#fff", fontSize: 11, fontWeight: "700" },
  resLabel: { color: "#FFFFFFDD", fontSize: 9, flexShrink: 1 },
  resOn: { borderWidth: 1, borderColor: "#FFD166" },
  swapBox: { gap: 4, borderTopWidth: 1, borderTopColor: "#FFFFFF22", paddingTop: 6 },
  infoCard: { backgroundColor: "#0B2033F2", borderRadius: radius.md, padding: 10, gap: 6, maxWidth: 360, borderWidth: 1, borderColor: "#FFFFFF33" },
  infoTitle: { color: "#fff", fontSize: 14, fontWeight: "700" },
  infoText: { color: "#fff", fontSize: 12, lineHeight: 17 },
  infoSmall: { color: "#FFFFFFAA", fontSize: 11 },
  infoBtn: { flexDirection: "row", alignItems: "center", gap: 2, alignSelf: "flex-start", backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10 },
  examResult: { borderWidth: 1.5, borderRadius: radius.md, padding: space.sm, gap: space.sm },
  examQ: { gap: 6, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border },
  choice: { backgroundColor: colors.cardAlt, borderRadius: radius.sm, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.border },
  choiceOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  choiceRight: { borderColor: colors.success },
  choiceBig: { color: colors.text, fontSize: 18, fontWeight: "800" },
  input: { backgroundColor: colors.cardAlt, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, color: colors.text, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14 },
  resSub: { color: "#FFFFFFAA", fontSize: 9 },
  pageTag: { position: "absolute", right: 10, bottom: 5, color: "#1B6FD0", fontSize: 10, fontWeight: "700" },
  dot: { width: 8, height: 8, borderRadius: 2 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", ...hudBtn },
  roundSm: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", ...hudBtn, borderBottomWidth: 2.5 },
  rowStart: { flexDirection: "row", alignItems: "center", gap: 4 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  row2: { flexDirection: "row", gap: space.sm },
  badge: { color: "#fff", fontSize: 11, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: "hidden", backgroundColor: "#0B2033CC" },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: "800", flexShrink: 1 },
  text: { color: colors.text, fontSize: 14 },
  small: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  hint: { color: "#FFFFFFAA", fontSize: 11, marginLeft: 52 },
  hintOver: { position: "absolute", top: -16, left: 0 },
  warn: { color: colors.warning, fontSize: 13 },
  warnSm: { color: colors.warning, fontSize: 12 },
  textB: { color: colors.text, fontSize: 14, fontWeight: "700" },
  valueTag: { color: colors.muted, fontSize: 12, fontWeight: "600", backgroundColor: "#ffffff12", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, overflow: "hidden" },
  infoBox: { color: colors.muted, fontSize: 12, lineHeight: 17, backgroundColor: "#ffffff0d", borderRadius: 8, padding: 8 },
  costRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
  costItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  costText: { color: colors.text, fontSize: 12, fontVariant: ["tabular-nums"] },
  link: { color: "#FFB066", fontSize: 12 },
  toastWrap: { position: "absolute", left: 300, gap: 6, alignItems: "flex-end" },
  toast: { backgroundColor: "#0B2033F2", borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.primary, maxWidth: 420 },
  toastTitle: { color: colors.success, fontSize: 12, fontWeight: "700" },
  whyNote: { color: "#FF8A80", fontSize: 12, lineHeight: 17 },
  whyBack: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 90, elevation: 90 },
  whyCard: { width: "100%", maxWidth: 440, backgroundColor: colors.card, borderRadius: 16, padding: 14, gap: 12 },
  toastText: { color: "#fff", fontSize: 13, lineHeight: 18 },
  toastSmall: { color: "#FFFFFFAA", fontSize: 11 },
  tutRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: HUD, borderRadius: 12, paddingVertical: 4, paddingHorizontal: 10, alignSelf: "flex-start" },
  tutTitle: { color: "#fff", fontSize: 12, fontWeight: "700" },
  tutNow: { color: "#FFD166", fontSize: 12, flexShrink: 1 },
  steps: { flexDirection: "row", gap: 3 },
  stepDot: { width: 14, height: 5, borderRadius: 3 },
  stepBar: { flex: 1, height: 6, borderRadius: 3 },
  buddyRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  /** 화면이 좁으면 '할 일' 단추를 말풍선 아래로 (말풍선이 너무 좁아지지 않게) */
  buddyCol: { flexDirection: "column", alignItems: "flex-start" },
  actBtn: { flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, maxWidth: 170 },
  actText: { color: "#fff", fontWeight: "700", fontSize: 13, flexShrink: 1 },
  fab: { width: 40, height: 41, borderRadius: 10, alignItems: "center", justifyContent: "center", gap: 2, ...hudBtn },
  fabText: { color: "#fff", fontSize: 9, fontWeight: "700" },
  fabBadge: { position: "absolute", top: -5, right: -5, color: "#fff", backgroundColor: colors.danger, borderRadius: 7, paddingHorizontal: 3, minWidth: 13, textAlign: "center", fontSize: 8, overflow: "hidden" },
  sheet: { position: "absolute", ...panelBox },
  stateTag: { color: "#fff", fontSize: 11, fontWeight: "700", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, overflow: "hidden", marginLeft: 4 },
  foldBar: { position: "absolute", flexDirection: "row", alignItems: "center", gap: 8 },
  foldBtn: { minWidth: 96 },
  foldBtnWide: { minWidth: 150 },
  busy: { position: "absolute", alignSelf: "center" },
  legendDot: { width: 10, height: 10 },
  item: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border },
  swatch: { width: 18, height: 18, borderRadius: 4 },
  tab: { flex: 1, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: "center" },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  tabTextOn: { color: "#fff" },
  smallBtn: { backgroundColor: colors.primary, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 8 },
  smallBtnText: { color: colors.text, fontWeight: "700", fontSize: 13 },
  next: { gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  earnRow: { flexDirection: "row", gap: space.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border },
  stageChip: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 8, alignItems: "center", backgroundColor: colors.cardAlt },
  stageOn: { borderColor: "#FFD166", borderWidth: 2 },
  starText: { color: "#FFD166", fontSize: 11 },
  shipCard: { gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderWidth: 1, borderColor: colors.primary, borderRadius: 12, paddingVertical: 3, paddingHorizontal: 10, backgroundColor: colors.cardAlt },
  chipText: { color: colors.text, fontSize: 12, fontWeight: "600" },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 },
  linkText: { color: colors.primary, fontSize: 12 },
  partyBg: { backgroundColor: "#000000AA", alignItems: "center", justifyContent: "center" },
  partyCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.md, gap: space.sm, width: 420, maxWidth: "90%", borderWidth: 2.5, borderColor: "#FFD166", borderBottomWidth: 6, borderBottomColor: "#B8860B", alignItems: "stretch" },
  partyTitle: { color: "#FFD166", fontSize: 22, fontWeight: "800", textAlign: "center" },
  partyShip: { color: colors.text, fontSize: 15, textAlign: "center" },
  partyItems: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  partyItem: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.cardAlt, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 },
  partyItemText: { color: colors.text, fontSize: 14, fontWeight: "700" },
});
