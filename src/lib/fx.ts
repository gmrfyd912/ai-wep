import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

/**
 * 게임 효과음·진동, 바다 소리·배경 음악 (각각 설정에서 끌 수 있음, 기억함).
 * 소리 파일은 assets/sfx (모두 22kHz 한 채널 WAV: 반복 음악이 끊김 없이 이어지도록 WAV 그대로).
 */
export type Fx =
  // 화면
  | "tap" | "open" | "close" | "error" | "notify"
  // 내 조선소
  | "build" | "hammer" | "done" | "coin" | "weld" | "cut" | "sweep" | "launch" | "whistle" | "horn" | "splash"
  // 전투
  | "cannon" | "coastal" | "missile" | "hit" | "boom" | "zap" | "deploy" | "landing" | "victory" | "defeat" | "star";

const KEY = "game_fx";
/** [파일, 소리 크기 0~1] : 크기는 파일마다 원래 크기가 달라 귀에 비슷하게 들리도록 맞춘 값 */
const SRC: Record<Fx, [number, number]> = {
  tap: [require("../../assets/sfx/ui_click.wav"), 0.4],
  open: [require("../../assets/sfx/ui_open.wav"), 0.45],
  close: [require("../../assets/sfx/ui_close.wav"), 0.4],
  error: [require("../../assets/sfx/ui_error.wav"), 0.6],
  notify: [require("../../assets/sfx/ui_notification.wav"), 0.45],
  build: [require("../../assets/sfx/build_place.wav"), 0.55],
  hammer: [require("../../assets/sfx/build_hammer.wav"), 0.6],
  done: [require("../../assets/sfx/level_up.wav"), 0.5],
  coin: [require("../../assets/sfx/resource_pickup.wav"), 0.5],
  weld: [require("../../assets/sfx/welding_spark.wav"), 0.6],
  cut: [require("../../assets/sfx/metal_cut.wav"), 0.35],
  sweep: [require("../../assets/sfx/debris_sweep.wav"), 0.5],
  launch: [require("../../assets/sfx/ship_launch.wav"), 0.55],
  whistle: [require("../../assets/sfx/train_complete.wav"), 0.25],
  horn: [require("../../assets/sfx/ship_horn.wav"), 0.35],
  splash: [require("../../assets/sfx/water_splash.wav"), 0.5],
  cannon: [require("../../assets/sfx/cannon_ship.wav"), 0.45],
  coastal: [require("../../assets/sfx/cannon_coastal.wav"), 0.45],
  missile: [require("../../assets/sfx/missile_launch.wav"), 0.45],
  hit: [require("../../assets/sfx/explosion_small.wav"), 0.4],
  boom: [require("../../assets/sfx/explosion_big.wav"), 0.6],
  zap: [require("../../assets/sfx/unit_weld_attack.wav"), 0.4],
  deploy: [require("../../assets/sfx/ship_deploy.wav"), 0.4],
  landing: [require("../../assets/sfx/unit_landing.wav"), 0.7],
  victory: [require("../../assets/sfx/battle_victory.wav"), 0.55],
  defeat: [require("../../assets/sfx/battle_defeat.wav"), 0.45],
  star: [require("../../assets/sfx/result_star.wav"), 0.5],
};
/** 같은 소리를 이 시간(ms) 안에 다시 내지 않음: 전투에서 여러 발이 쉬지 않고 나갈 때 시끄럽게 뭉개지지 않게 */
const GAP = 90;
const GAPS: Partial<Record<Fx, number>> = { cannon: 900, coastal: 1100, missile: 2000, hit: 900, zap: 400, boom: 300 };
const players: Partial<Record<Fx, AudioPlayer>> = {};
const lastAt: Partial<Record<Fx, number>> = {};
let on: boolean | null = null;

export async function fxOn() {
  if (on === null) on = (await AsyncStorage.getItem(KEY)) !== "off";
  return on;
}

export async function setFxOn(v: boolean) {
  on = v;
  await AsyncStorage.setItem(KEY, v ? "on" : "off");
}

function buzz(kind: Fx) {
  if (Platform.OS === "web") return;
  if (kind === "tap") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  else if (kind === "build") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  else if (kind === "done" || kind === "coin" || kind === "launch" || kind === "victory") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  else if (kind === "error") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
}

export function fx(kind: Fx) {
  kickMusic();
  if (on === false) return;
  const now = Date.now();
  if (now - (lastAt[kind] ?? 0) < (GAPS[kind] ?? GAP)) return;
  lastAt[kind] = now;
  void (async () => {
    if (!(await fxOn())) return;
    try {
      buzz(kind);
      let p = players[kind];
      if (!p) {
        p = createAudioPlayer(SRC[kind][0]);
        p.volume = SRC[kind][1];
        players[kind] = p;
      }
      void p.seekTo(0);
      p.play();
    } catch {
      // 소리가 안 나도 게임은 그대로
    }
  })();
}

// ───────── 바다 소리·배경 음악 (계속 반복) ─────────

export type Scene = "yard" | "battle" | null;
type Loop = "ocean" | "yard" | "battle";

const BGM_KEY = "game_bgm";
const LOOP_SRC: Record<Loop, number> = {
  ocean: require("../../assets/sfx/ambience_ocean_loop.wav"),
  yard: require("../../assets/sfx/bgm_shipyard_loop.wav"),
  battle: require("../../assets/sfx/bgm_battle_loop.wav"),
};
/** 장면마다 반복 소리 크기 (0 = 안 냄). 효과음보다 작게 깔리도록 */
const MIX: Record<"yard" | "battle", Record<Loop, number>> = {
  yard: { ocean: 0.3, yard: 0.22, battle: 0 },
  battle: { ocean: 0.15, yard: 0, battle: 0.25 },
};
const loops: Partial<Record<Loop, AudioPlayer>> = {};
let bgm: boolean | null = null;
let scene: Scene = null;
let held = false;   // 앱이 뒤로 가 있는 동안 멈춤

export async function bgmOn() {
  if (bgm === null) bgm = (await AsyncStorage.getItem(BGM_KEY)) !== "off";
  return bgm;
}

export async function setBgmOn(v: boolean) {
  bgm = v;
  await AsyncStorage.setItem(BGM_KEY, v ? "on" : "off");
  syncMusic();
}

function syncMusic() {
  void (async () => {
    const play = (await bgmOn()) && !held ? scene : null;
    for (const k of ["ocean", "yard", "battle"] as Loop[]) {
      try {
        const vol = play ? MIX[play][k] : 0;
        let p = loops[k];
        if (vol > 0) {
          if (!p) {
            p = createAudioPlayer(LOOP_SRC[k]);
            p.loop = true;
            loops[k] = p;
          }
          p.volume = vol;
          if (!p.playing) p.play();
        } else if (p?.playing) {
          p.pause();
          // 음악은 다음에 처음부터, 바다 소리는 이어서
          if (k !== "ocean") void p.seekTo(0);
        }
      } catch {
        // 음악이 안 나도 게임은 그대로
      }
    }
  })();
}

/** 지금 장면에 맞는 바다 소리·배경 음악을 틀기 (null = 모두 멈춤) */
export function music(next: Scene) {
  if (scene === next) return;
  scene = next;
  syncMusic();
}

/** 앱이 뒤로 가면 멈추고, 돌아오면 다시 */
export function musicHold(v: boolean) {
  if (held === v) return;
  held = v;
  syncMusic();
}

/** PC 웹은 화면을 한 번 눌러야 소리를 낼 수 있어, 처음 누를 때 음악을 다시 틀어 봄 */
let kicked = Platform.OS !== "web";
function kickMusic() {
  if (kicked) return;
  kicked = true;
  syncMusic();
}
