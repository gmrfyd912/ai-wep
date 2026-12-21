/**
 * 수업 듣기 웰디 1번: 받아쓰기 엔진 (설치용 앱 4단계).
 *
 * 마이크 소리(PCM)를 받아쓰기 서비스로 바로 보내고, 돌아온 글자를 문장으로 묶어 8초쯤마다 서버에 올린다.
 * 화면을 옮겨 다녀도 계속 듣도록 화면 밖(모듈)에 하나만 둔다.
 *
 * 화면을 꺼도 듣기: 안드로이드는 "마이크 쓰는 중" 알림(포그라운드 서비스)이 있어야 화면이 꺼져도 마이크를 쓸 수 있는데,
 * expo-audio 는 그 알림을 녹음기(AudioRecorder)에만 붙여 준다. 그래서 듣는 동안 아주 낮은 음질의 임시 녹음을 같이 켜 두고,
 * 수업이 끝나면 그 임시 파일을 바로 지운다 (어디에도 올리지 않는다). 그 때문에 마이크 소리가 끊기면(0만 들어옴)
 * 임시 녹음을 끄고 "화면을 켜 두기" 방식으로 바꾼다.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";
import { AppState } from "react-native";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { voiceLang } from "@/components/StudyBuddy";
import i18n from "@/i18n";

import {
  endLesson,
  fixMeetingLine,
  getLessonKey,
  NetworkError,
  openLessonCaption,
  pushLessonCaption,
  replaceMeetingWord,
  sendLessonLines,
  sendLessonOx,
  startLesson,
  startMeeting,
  type MeetingInfo,
  type Lesson,
  type LessonLine,
  type LessonStt,
} from "@/lib/api";

export type LessonStatus = "idle" | "starting" | "live" | "paused" | "reconnecting" | "ending";
export type LessonState = {
  status: LessonStatus;
  /** 수업 듣기인가 회의 듣기인가 (회의는 자막·돌발 OX 없음) */
  mode: "lesson" | "meeting";
  lesson: Lesson | null;
  /** 받아쓴 문장 (화면에는 끝쪽만 보여 준다) */
  lines: LessonLine[];
  /** 아직 굳지 않은 글자 */
  partial: string;
  /** 실제로 들은 시간(초) */
  seconds: number;
  /** 멈춘 까닭 (서버 오류 이름: lesson_month_limit 등, mic = 마이크 권한·시작 실패) */
  error: string | null;
  /** 화면을 꺼도 듣는가: on = 됨, off = 화면을 켜 두어야 함 */
  bg: "on" | "off";
  /** 아직 서버에 못 올린 문장 수 */
  unsent: number;
  /** 지금 마이크 소리 크기 0~1 (화면 막대용) */
  level: number;
  /** 말로 한 명령이 실행을 기다리는 중 (until 까지 취소할 수 있다) */
  cmd: { kind: "ox" | "end"; until: number; count: number } | null;
  /** 돌발 OX 진행: making = 만드는 중, sent = 보냄(oxText 가 문제), 그 밖은 실패 까닭(서버 오류 이름) */
  ox: string;
  oxText: string;
  /** 보낸 문제 수 */
  oxCount: number;
  /** 교실 화면 자막: 코드, 자막 화면이 열려 있는가, 실시간 번역 중인 언어 (null = 자막을 안 씀) */
  caption: { code: string; watching: boolean; rt: string[]; phones: number } | null;
  /** 점검 숫자 (관리자 화면에만 보임): 화면이 꺼진 동안 어디서 끊기는지. 화면이 다시 켜지면 채운다. */
  diag: Diag | null;
};

/** 화면이 꺼진 동안(앱이 뒤로 간 동안) 모은 숫자. 초 단위는 소리 길이. */
export type Diag = {
  n: number; // 화면이 꺼진 횟수
  offS: number; // 꺼져 있던 시간
  micS: number; // 마이크에서 들어온 소리
  zeroS: number; // 그중 완전히 빈 소리 (휴대폰이 마이크를 막으면 0만 온다)
  peak: number; // 가장 큰 소리 0~100
  sentS: number; // 받아쓰기 서비스로 보낸 소리
  waitS: number; // 연결이 없어 쌓아 둔 소리
  msgs: number; // 받아쓰기 서비스에서 온 답 수
  chars: number; // 그 답에 들어 있던 확정 글자 수
  drops: number; // 연결이 끊긴 횟수
  flips: number; // "화면을 꺼도 계속 듣기"가 꺼진 횟수
};

type Stream = {
  sampleRate: number;
  start: () => Promise<void>;
  stop: () => void;
  addListener: (ev: string, f: (b: { data: ArrayBuffer }) => void) => { remove: () => void };
};
type Recorder = {
  uri: string | null;
  prepareToRecordAsync: () => Promise<void>;
  record: () => void;
  pause: () => void;
  stop: () => Promise<void>;
};
type AudioMod = {
  AudioModule: { AudioStream: new (o: { sampleRate: number; channels: number; encoding: string }) => Stream; AudioRecorder: new (o: Record<string, unknown>) => Recorder };
  requestRecordingPermissionsAsync: () => Promise<{ granted: boolean }>;
  setAudioModeAsync: (m: Record<string, unknown>) => Promise<void>;
};

export const LESSON_SUPPORTED = Platform.OS !== "web";
const UPLOAD_MS = 8000;
const QUIET_MS = 20000; // 소리를 보내는데 이만큼 답이 없으면 다시 연결
const ZERO_MS = 5000; // 이만큼 0만 들어오면 마이크가 막힌 것
const HOLD_FILE = "lesson-hold";

let state: LessonState = { status: "idle", mode: "lesson", lesson: null, lines: [], partial: "", seconds: 0, error: null, bg: "off", unsent: 0, level: 0, cmd: null, ox: "", oxText: "", oxCount: 0, caption: null, diag: null };
const subs = new Set<() => void>();
const set = (p: Partial<LessonState>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const lessonState = () => state;
export function useLesson(): LessonState {
  return useSyncExternalStore(subscribe, lessonState, lessonState);
}
/** 듣는 중인가 (헤이 웰디 듣기를 끄는 데 쓴다) */
export const lessonBusy = () => state.status !== "idle";
export const onLesson = subscribe;

// ---- 안쪽 상태 ----
let audio: AudioMod | null = null;
let stream: Stream | null = null;
let streamSub: { remove: () => void } | null = null;
let recorder: Recorder | null = null;
let ws: WebSocket | null = null;
let wsOpen = false;
let lang = "ko";
let rate = 16000;
let pending: Uint8Array[] = []; // 연결을 기다리는 동안의 소리 (10초까지)
let pendingBytes = 0;
let chunk: Uint8Array[] = [];
let chunkBytes = 0;
let sentUpTo = 0; // 이 번호 앞까지는 서버에 올림
let nextSeq = 0;
// low = 받아쓰기 서비스가 자신 없다고 한 글자 범위 (회의: 점선 표시)
let cur: { text: string; speaker: string; at: number; low: [number, number][] } = { text: "", speaker: "", at: 0, low: [] };
const LOW_CONF = 0.6; // 이보다 낮으면 "자신 없음"
let baseSeconds = 0;
let liveSince = 0; // 0 이면 시간을 세지 않는 중
let lastMsgAt = 0;
let lastSoundAt = 0;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let tick: ReturnType<typeof setInterval> | null = null;
let tickAt = 0;
let uploadAt = 0;
let pumpAt = 0;
let retryAt = 0; // 다시 이을 시각 (화면이 꺼져도 pump() 가 챙긴다)
let retryRun: (() => void) | null = null;
let uploadTimer: ReturnType<typeof setInterval> | null = null;
let uploading = false;
let awake = false;
let peak = 0;
let levelAt = 0;
// 받아쓰는 중인 글(partial)은 화면에 1초에 3번쯤만 알린다 (회의가 길어지면 다시 그리는 일이 쌓여 앱이 막혔다, 2026-12-21)
const PARTIAL_MS = 350;
let partialAt = 0;
let partialTimer: ReturnType<typeof setTimeout> | null = null;
// 아직 못 올린 문장을 휴대폰에 보관 (앱이 꺼져도 다시 켜면 이어서 올린다)
const KEEP_KEY = "lesson_unsent_v1";
let keepDirty = false;
let keepAt = 0;
// ---- 점검 숫자 ----
const diagZero = (): Diag => ({ n: 0, offS: 0, micS: 0, zeroS: 0, peak: 0, sentS: 0, waitS: 0, msgs: 0, chars: 0, drops: 0, flips: 0 });
let diag = diagZero();
let diagSince = 0; // 0 이 아니면 지금 화면이 꺼져(앱이 뒤에) 있다
const diagRound = (d: Diag): Diag => ({ ...d, offS: Math.round(d.offS), micS: Math.round(d.micS), zeroS: Math.round(d.zeroS), sentS: Math.round(d.sentS), waitS: Math.round(d.waitS) });
AppState.addEventListener("change", (s) => {
  if (state.status === "idle") return;
  const now = Date.now();
  if (s !== "active") {
    if (!diagSince) {
      diagSince = now;
      diag.n += 1;
    }
  } else if (diagSince) {
    diag.offS += (now - diagSince) / 1000;
    diagSince = 0;
    set({ diag: diagRound(diag) });
  }
});

// ---- 교실 화면 자막 ----
// 새로 굳은 글(add)과 말하는 중인 글(partial)을 1초쯤마다 서버로 보낸다. 자막 화면이 고른 언어마다 실시간 번역 연결을 연다:
// 첫 언어는 받아쓰기 연결에 같이 싣고(mainTr), 나머지는 같은 소리를 보내는 번역 전용 연결(extras)을 하나씩 연다.
const CAP_MS = 1000;
const CAP_IDLE = 5; // 자막 화면이 닫혀 있으면 이만큼에 한 번만 묻는다
type TrSock = { lang: string; sock: WebSocket | null; open: boolean; timer: ReturnType<typeof setTimeout> | null; due: number };
let capTimer: ReturnType<typeof setInterval> | null = null;
let capAt = 0;
let capSeq = 0;
let capTick = 0;
let capBusy = false;
let capKo = "";
let capTr: Record<string, { add: string; partial: string }> = {};
let mainTr = ""; // 받아쓰기 연결에 같이 실은 번역 언어
let extras: TrSock[] = [];

const trBox = (l: string) => (capTr[l] ??= { add: "", partial: "" });

/** 번역 글자 받기: 굳은 글자는 add 에 쌓고, 나머지는 partial */
function onTrTokens(l: string, tokens: Token[]) {
  const box = trBox(l);
  let live = "";
  for (const tk of tokens) {
    const text = tk.text ?? "";
    if (/^<[a-z_]+>$/.test(text)) continue;
    if (tk.is_final) box.add += text;
    else live += text;
  }
  box.partial = live;
}

function extraClose(x: TrSock) {
  if (x.timer) clearTimeout(x.timer);
  x.timer = null;
  const s = x.sock;
  x.sock = null;
  x.open = false;
  if (!s) return;
  s.onclose = null;
  s.onmessage = null;
  try {
    s.close();
  } catch {
    // 무시
  }
}

/** 받아쓰기 서비스에 연결 (Soniox 2027-01-15 변경 방식): 임시 열쇠는 연결을 열 때 보내고, 첫 메시지에서는 뺀다.
 * snx_temp_ 로 시작하는 열쇠는 protocols 목록으로, 그 밖의(옛 모양) 열쇠는 Authorization 머리글로 보낸다. */
function sttOpen(stt: LessonStt): { sock: WebSocket; config: Record<string, unknown> } {
  const { api_key, ...config } = stt.config;
  const key = stt.key || (typeof api_key === "string" ? api_key : "");
  const RNWebSocket = WebSocket as unknown as new (url: string, protocols?: string[] | null, options?: { headers: Record<string, string> } | null) => WebSocket;
  const sock = key.startsWith("snx_temp_")
    ? new WebSocket(stt.url, ["soniox-api-key", key])
    : new RNWebSocket(stt.url, null, { headers: { Authorization: `Bearer ${key}` } });
  return { sock, config };
}

/** 받아쓰기 서비스가 보낸 오류가 "열쇠·연결 방식" 오류인가 (다시 이어 봐야 소용없다) */
const authError = (m: { error_code?: number; error_message?: string }) =>
  m.error_code === 401 || m.error_code === 403 || /unauthenticated|api key/i.test(m.error_message ?? "");

function extraRetry(x: TrSock) {
  if (x.timer) clearTimeout(x.timer);
  x.timer = null;
  if (extras.includes(x) && state.status === "live") extraOpen(x);
}

function extraOpen(x: TrSock) {
  const id = state.lesson?.id;
  if (!id || x.sock || x.timer) return;
  const again = () => {
    x.sock = null;
    x.open = false;
    if (extras.includes(x) && !x.timer) {
      x.due = Date.now() + 3000; // 화면이 꺼져 시계가 멈춰도 pump() 가 이 시각에 다시 연다
      x.timer = setTimeout(() => extraRetry(x), 3000);
    }
  };
  getLessonKey(id, lang, x.lang)
    .then((r) => {
      if (!extras.includes(x) || x.sock || state.lesson?.id !== id) return;
      const { sock, config } = sttOpen(r.stt);
      sock.binaryType = "arraybuffer";
      x.sock = sock;
      sock.onopen = () => {
        if (x.sock !== sock) return;
        // 번역만 쓰므로 말한 사람 나누기는 끈다
        sock.send(JSON.stringify({ ...config, sample_rate: rate, enable_speaker_diarization: false }));
        x.open = true;
      };
      sock.onmessage = (e) => {
        if (x.sock !== sock) return;
        try {
          const m = JSON.parse(String(e.data)) as { tokens?: Token[]; error_code?: number; error_message?: string };
          if (authError(m)) return void fail("lesson_stt_auth");
          onTrTokens(x.lang, (m.tokens ?? []).filter((tk) => tk.translation_status === "translation"));
        } catch {
          // 무시
        }
      };
      sock.onclose = () => x.sock === sock && again();
      sock.onerror = () => null;
    })
    .catch(again);
}

/** 실시간 번역할 언어가 바뀜: 첫 언어는 받아쓰기 연결에, 나머지는 번역 전용 연결로 */
function syncTr(rt: string[]) {
  const live = state.status === "live";
  const want = live ? rt.slice(1) : [];
  for (const x of extras.filter((e) => !want.includes(e.lang))) extraClose(x);
  extras = extras.filter((e) => want.includes(e.lang));
  for (const l of want) {
    let x = extras.find((e) => e.lang === l);
    if (!x) {
      x = { lang: l, sock: null, open: false, timer: null, due: 0 };
      extras.push(x);
    }
    extraOpen(x);
  }
  for (const l of Object.keys(capTr)) if (!rt.includes(l)) delete capTr[l];
  const first = rt[0] ?? "";
  if (live && first !== mainTr && state.lesson && !retryTimer) {
    // 받아쓰기 연결을 새 설정으로 다시 잇는다 (그 사이 소리는 모아 두었다가 보낸다)
    mainTr = first;
    const id = state.lesson.id;
    getLessonKey(id, lang, mainTr)
      .then((r) => {
        if (state.lesson?.id === id && state.status === "live") connect(r.stt);
      })
      .catch(() => {
        mainTr = ""; // 다음 차례에 다시 해 본다
      });
  }
}

function extrasOff() {
  for (const x of extras) extraClose(x);
  extras = [];
}

/** 자막 보낼 때가 됐으면 보낸다 (시계와 마이크 소리 둘 다 부르므로 1초에 한 번만) */
function capDue(now: number) {
  if (!capTimer || now - capAt < CAP_MS - 150) return;
  capAt = now;
  void capPush();
}

async function capPush() {
  const l = state.lesson;
  const c = state.caption;
  if (!l || !c || capBusy) return;
  capTick += 1;
  const has = !!capKo || Object.values(capTr).some((b) => b.add);
  if (!c.watching && !(has && capTick % 2 === 0) && capTick % CAP_IDLE !== 0) return;
  capBusy = true;
  const ko = capKo;
  const tr: Record<string, { add: string; partial: string }> = {};
  for (const [k, b] of Object.entries(capTr)) tr[k] = { add: b.add, partial: b.partial };
  const paused = state.status !== "live";
  try {
    const r = await pushLessonCaption(l.id, c.code, ++capSeq, { add: ko, partial: paused ? "" : state.partial.slice(-300) }, tr);
    capKo = capKo.slice(ko.length);
    for (const [k, b] of Object.entries(tr)) if (capTr[k]) capTr[k].add = capTr[k].add.slice(b.add.length);
    if (state.lesson?.id !== l.id || !state.caption) return;
    if (r.watching !== c.watching || r.rt.join() !== c.rt.join() || (r.phones ?? 0) !== c.phones) set({ caption: { code: c.code, watching: r.watching, rt: r.rt, phones: r.phones ?? 0 } });
    syncTr(r.rt);
  } catch (e) {
    const code = e instanceof NetworkError ? e.detail?.code : undefined;
    if (code === "caption_not_found") {
      // 서버가 다시 켜져 코드를 잊음: 같은 코드로 다시 만든다
      try {
        const r = await openLessonCaption(l.id, c.code);
        if (state.lesson?.id === l.id) set({ caption: { code: r.code, watching: false, rt: [], phones: 0 } });
        capSeq = 0;
      } catch {
        // 다음 차례에 다시
      }
    }
    if (capKo.length > 4000) capKo = capKo.slice(-2000);
  } finally {
    capBusy = false;
  }
}

function capOn(id: string) {
  capOff();
  openLessonCaption(id)
    .then((r) => {
      if (state.lesson?.id !== id) return;
      set({ caption: { code: r.code, watching: false, rt: [], phones: 0 } });
      capTimer = setInterval(() => capDue(Date.now()), CAP_MS);
    })
    .catch(() => null); // 관리자가 껐거나 연결 실패: 자막 없이 듣는다
}

function capOff() {
  if (capTimer) clearInterval(capTimer);
  capTimer = null;
  extrasOff();
  capSeq = capTick = 0;
  capKo = "";
  capTr = {};
  mainTr = "";
  capBusy = false;
  if (state.caption) set({ caption: null });
}

const secondsNow = () => baseSeconds + (liveSince ? Math.floor((Date.now() - liveSince) / 1000) : 0);
const countOn = () => {
  if (!liveSince) liveSince = Date.now();
};
const countOff = () => {
  baseSeconds = secondsNow();
  liveSince = 0;
};

function loadAudio(): AudioMod | null {
  if (audio) return audio;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    audio = require("expo-audio") as AudioMod;
  } catch {
    audio = null;
  }
  return audio;
}

function keepAwake(on: boolean) {
  if (awake === on) return;
  awake = on;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const k = require("expo-keep-awake") as { activateKeepAwakeAsync: (t: string) => Promise<void>; deactivateKeepAwake: (t: string) => Promise<void> };
    (on ? k.activateKeepAwakeAsync("lesson") : k.deactivateKeepAwake("lesson")).catch(() => null);
  } catch {
    // 없으면 그냥 둔다
  }
}

function deleteHold(uri: string | null) {
  if (!uri) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("expo-file-system") as { File: new (u: string) => { exists: boolean; delete: () => void } };
    const f = new fs.File(uri);
    if (f.exists) f.delete();
  } catch {
    // 지우지 못해도 다음 수업 때 같은 이름으로 덮어쓴다
  }
}

/** 화면이 꺼져도 마이크를 쓰게 해 주는 임시 녹음 켜기. 안 되면 화면 켜 두기로. */
async function holdOn() {
  const a = loadAudio();
  if (!a || Platform.OS !== "android") return holdOff();
  try {
    await a.setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true, playsInSilentMode: true });
    if (!recorder) {
      recorder = new a.AudioModule.AudioRecorder({
        extension: ".3gp",
        sampleRate: 8000,
        numberOfChannels: 1,
        bitRate: 8000,
        isMeteringEnabled: false,
        directory: "cache",
        fileName: HOLD_FILE,
        outputFormat: "3gp",
        audioEncoder: "amr_nb",
      });
      await recorder.prepareToRecordAsync();
    }
    recorder.record();
    keepAwake(false);
    set({ bg: "on" });
  } catch {
    await holdOff();
  }
}

async function holdOff() {
  const r = recorder;
  recorder = null;
  if (r) {
    const uri = r.uri;
    try {
      await r.stop();
    } catch {
      // 이미 멈춤
    }
    deleteHold(uri ?? r.uri);
  }
  if (state.status !== "idle" && state.status !== "ending") keepAwake(true);
  set({ bg: "off" });
}

// ---- 마이크 ----

function onBuffer(b: { data: ArrayBuffer }) {
  const u8 = new Uint8Array(b.data);
  // 0만 들어오는지 (다른 곳이 마이크를 가져가 막힌 경우)
  let sound = false;
  for (let i = 0; i < u8.length; i += 64) {
    if (u8[i] !== 0) {
      sound = true;
      break;
    }
  }
  const now = Date.now();
  if (diagSince) {
    const sec = u8.length / (rate * 2);
    diag.micS += sec;
    if (!sound) diag.zeroS += sec;
  }
  // 소리 크기: 16비트 표본을 띄엄띄엄 읽어 가장 큰 값 → 1초에 4번 화면에 알림
  for (let i = 0; i + 1 < u8.length; i += 32) {
    const v = Math.abs(((u8[i] | (u8[i + 1] << 8)) << 16) >> 16);
    if (v > peak) peak = v;
  }
  if (now - levelAt > 400) {
    const db = 20 * Math.log10(Math.max(peak, 1) / 32768); // 조용한 교실 -55 쯤, 가까이서 말하면 -10 쯤
    const level = Math.max(0, Math.min(1, (db + 55) / 45));
    if (diagSince) diag.peak = Math.max(diag.peak, Math.round(level * 100));
    peak = 0;
    levelAt = now;
    if (Math.abs(level - state.level) > 0.04) set({ level });
  }
  pump(now);
  if (sound) lastSoundAt = now;
  else if (recorder && lastSoundAt && now - lastSoundAt > ZERO_MS) {
    lastSoundAt = now;
    if (diagSince) diag.flips += 1;
    void holdOff();
  }
  chunk.push(u8);
  chunkBytes += u8.length;
  if (chunkBytes < rate * 0.4) return; // 0.2초쯤 모아서 보낸다
  const out = new Uint8Array(chunkBytes);
  let o = 0;
  for (const c of chunk) {
    out.set(c, o);
    o += c.length;
  }
  chunk = [];
  chunkBytes = 0;
  for (const x of extras) {
    if (!x.sock || !x.open) continue;
    try {
      x.sock.send(out.buffer as ArrayBuffer);
    } catch {
      // 닫히는 중: 닫힘 신호가 와서 다시 연다
    }
  }
  const outS = out.length / (rate * 2);
  if (ws && wsOpen) {
    try {
      ws.send(out.buffer as ArrayBuffer);
      if (diagSince) diag.sentS += outS;
    } catch {
      // 끊기는 중: 닫힘 신호가 와서 다시 연결한다
    }
  } else {
    pending.push(out);
    pendingBytes += out.length;
    if (diagSince) diag.waitS += outS;
    while (pendingBytes > rate * 2 * 10 && pending.length) pendingBytes -= pending.shift()!.length;
  }
}

async function micOn(): Promise<boolean> {
  const a = loadAudio();
  if (!a) return false;
  try {
    const p = await a.requestRecordingPermissionsAsync();
    if (!p.granted) return false;
    await holdOn();
    stream = new a.AudioModule.AudioStream({ sampleRate: 16000, channels: 1, encoding: "int16" });
    streamSub = stream.addListener("audioStreamBuffer", onBuffer);
    await stream.start();
    rate = stream.sampleRate || 16000;
    lastSoundAt = Date.now();
    return true;
  } catch {
    micOff();
    return false;
  }
}

function micOff() {
  streamSub?.remove();
  streamSub = null;
  try {
    stream?.stop();
  } catch {
    // 이미 멈춤
  }
  stream = null;
  chunk = [];
  chunkBytes = 0;
  peak = 0;
  if (state.level) set({ level: 0 });
}

// ---- 받아쓰기 연결 ----

/** 자신 없는 글자 범위가 걸친 단어들 (문장부호 뺌, 20개까지) */
export function unsureWords(raw: string, low: [number, number][]): string[] {
  if (!low.length) return [];
  const out: string[] = [];
  for (const m of raw.matchAll(/\S+/g)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    const w = m[0].replace(/[.,?!。？！…~]+$/, "");
    if (w && !out.includes(w) && low.some(([x, y]) => x < b && y > a)) out.push(w);
  }
  return out.slice(0, 20);
}

function flush() {
  const text = cur.text.replace(/\s+/g, " ").trim();
  if (text) {
    const unsure = state.mode === "meeting" ? unsureWords(cur.text, cur.low) : [];
    // 새 배열로 바꾼다 (화면이 바뀐 것을 알아채도록)
    state = { ...state, lines: [...state.lines, { seq: nextSeq++, at_s: cur.at, speaker: cur.speaker, text, ...(state.mode === "meeting" ? { unsure } : {}) }] };
    if (state.caption) capKo += `${text} `;
    keepDirty = true;
    hear(text);
  }
  cur = { text: "", speaker: "", at: 0, low: [] };
}

// ---- 말로 하는 명령: "웰디야 돌발 OX 내줘 / 잠깐 멈춰 / 수업 끝" ----
// 받아쓴 문장에서 부르는 말("웰디야", "헤이 웰디") 뒤의 말을 본다. OX·수업 끝은 5초 동안 취소할 수 있다.

const CALL_RE = /(?:(?:헤이|해이|hey)\s*(?:웰\s?디|웰지|웰리|웰띠|weldy)\s*(?:야|아)?|(?:웰\s?디|웰지|웰리|웰띠|weldy)\s*(?:야|아))[\s,.!?]*(.*)$/i;
const CMD_WAIT_MS = 5000;
let cmdTimer: ReturnType<typeof setTimeout> | null = null;
let oxTimer: ReturnType<typeof setTimeout> | null = null;

export function lessonCommand(text: string): "ox" | "pause" | "end" | null {
  const m = CALL_RE.exec(text);
  if (!m) return null;
  const rest = m[1];
  if (/멈춰|멈추|멈춤|정지|스톱/.test(rest)) return "pause";
  if (/(수업|회의|듣기)\s*(끝|종료|마쳐|마치|그만)|^(끝|종료|그만)/.test(rest)) return "end";
  if (/돌발|오\s?엑스|o\s?x|퀴즈|문제|가즈아|가자|시작/i.test(rest)) return "ox";
  return null;
}

const NUM: Record<string, number> = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5 };
/** "두 문제 내줘", "3문제" → 문제 수 (말하지 않으면 1, 많아도 5) */
export function lessonOxCount(text: string): number {
  const m = /(\d+|하나|다섯|한|두|둘|세|셋|네|넷)\s*(문제|문항|개)/.exec(text);
  if (!m) return 1;
  const n = NUM[m[1]] ?? Number(m[1]);
  return Number.isFinite(n) ? Math.max(1, Math.min(5, n)) : 1;
}

function speak(key: "ls_say_ox" | "ls_say_end" | "ls_say_pause" | "ls_say_sent" | "ls_say_fail" | "mt_say_end") {
  try {
    Speech.speak(i18n.t(key), { language: voiceLang(i18n.language), rate: 1.05 });
  } catch {
    // 소리를 못 내도 명령은 진행한다
  }
}

function hear(text: string) {
  if (state.status !== "live" || state.cmd || state.ox === "making") return;
  const kind = lessonCommand(text);
  if (!kind || (kind === "ox" && state.mode === "meeting")) return;
  if (kind === "pause") {
    speak("ls_say_pause");
    // 문장을 다 적은 뒤에 멈춘다
    setTimeout(pauseLesson, 0);
    return;
  }
  speak(kind === "ox" ? "ls_say_ox" : state.mode === "meeting" ? "mt_say_end" : "ls_say_end");
  state = { ...state, cmd: { kind, until: Date.now() + CMD_WAIT_MS, count: kind === "ox" ? lessonOxCount(text) : 1 } };
  cmdTimer = setTimeout(() => {
    cmdTimer = null;
    const c = state.cmd;
    set({ cmd: null });
    if (c?.kind === "ox") void lessonOxNow(c.count);
    else if (c?.kind === "end") void stopLesson();
  }, CMD_WAIT_MS);
}

/** 5초 안에 취소 */
export function cancelLessonCmd() {
  if (cmdTimer) clearTimeout(cmdTimer);
  cmdTimer = null;
  if (state.cmd) set({ cmd: null });
}

/** 지금까지 수업 내용으로 돌발 OX 를 만들어 반에 보낸다 (말로 한 명령 또는 화면 단추) */
export async function lessonOxNow(count = 1) {
  const l = state.lesson;
  if (!l || state.status !== "live" || state.ox === "making") return;
  if (oxTimer) clearTimeout(oxTimer);
  set({ ox: "making", oxText: "" });
  try {
    while (uploading) await new Promise((r) => setTimeout(r, 100));
    await upload(); // 방금 한 말까지 서버에 올린 뒤에 만든다
    const r = await sendLessonOx(l.id, count);
    set({ ox: "sent", oxText: r.question, oxCount: r.count });
    speak("ls_say_sent");
  } catch (e) {
    set({ ox: (e instanceof NetworkError ? e.detail?.code : undefined) ?? "network" });
    speak("ls_say_fail");
  }
  oxTimer = setTimeout(() => set({ ox: "", oxText: "" }), 30000);
}

type Token = { text?: string; is_final?: boolean; speaker?: string | number; translation_status?: string; confidence?: number };

function onMessage(raw: unknown) {
  lastMsgAt = Date.now();
  let m: { tokens?: Token[]; error_code?: number; error_message?: string; finished?: boolean };
  try {
    m = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (m.error_code) {
    if (m.error_code === 402 || /balance/i.test(m.error_message ?? "")) void fail("lesson_stt_balance");
    else if (authError(m)) void fail("lesson_stt_auth"); // 다시 이어 봐야 같은 오류라 멈추고 알린다
    return;
  }
  retry = 0;
  if (diagSince) {
    diag.msgs += 1;
    for (const tk of m.tokens ?? []) if (tk.is_final && tk.translation_status !== "translation" && !/^<[a-z_]+>$/.test(tk.text ?? "")) diag.chars += (tk.text ?? "").trim().length;
  }
  let live = "";
  const before = state.lines;
  const trs = (m.tokens ?? []).filter((tk) => tk.translation_status === "translation");
  if (mainTr && (trs.length || capTr[mainTr]?.partial)) onTrTokens(mainTr, trs);
  for (const tk of m.tokens ?? []) {
    if (tk.translation_status === "translation") continue;
    const text = tk.text ?? "";
    if (!tk.is_final) {
      live += text;
      continue;
    }
    if (/^<[a-z_]+>$/.test(text)) {
      flush();
      continue;
    }
    const sp = tk.speaker == null ? "" : String(tk.speaker);
    if (cur.text && sp && cur.speaker && sp !== cur.speaker) flush();
    if (!cur.text) cur = { text: "", speaker: sp, at: secondsNow(), low: [] };
    if (typeof tk.confidence === "number" && tk.confidence < LOW_CONF && text.trim()) cur.low.push([cur.text.length, cur.text.length + text.length]);
    cur.text += text;
    if ((cur.text.length > 60 && /[.?!。？！]\s*$/.test(cur.text)) || cur.text.length > 300) flush();
  }
  const partial = (cur.text + live).replace(/<[a-z_]+>/g, " ").trim();
  if (state.lines !== before) return showPartial(partial, true);
  showPartial(partial);
}

/** 받아쓰는 중인 글을 화면에 알린다. 새 문장이 생겼으면 바로, 아니면 PARTIAL_MS 에 한 번만. */
function showPartial(partial: string, now = false) {
  pendingPartial = partial;
  const t = Date.now();
  if (now || t - partialAt >= PARTIAL_MS) {
    if (partialTimer) clearTimeout(partialTimer);
    partialTimer = null;
    partialAt = t;
    if (partial !== state.partial || now) set({ partial, lines: state.lines, unsent: nextSeq - sentUpTo });
    return;
  }
  if (!partialTimer)
    partialTimer = setTimeout(() => {
      partialTimer = null;
      partialAt = Date.now();
      if (state.status !== "idle" && pendingPartial !== state.partial) set({ partial: pendingPartial });
    }, PARTIAL_MS - (t - partialAt));
}
let pendingPartial = "";

function connect(stt: LessonStt) {
  closeWs();
  const { sock, config } = sttOpen(stt);
  sock.binaryType = "arraybuffer";
  ws = sock;
  wsOpen = false;
  sock.onopen = () => {
    if (ws !== sock) return;
    sock.send(JSON.stringify({ ...config, sample_rate: rate }));
    wsOpen = true;
    lastMsgAt = Date.now();
    for (const p of pending) sock.send(p.buffer as ArrayBuffer);
    pending = [];
    pendingBytes = 0;
    if (state.status === "starting" || state.status === "reconnecting") set({ status: "live" });
  };
  sock.onmessage = (e) => ws === sock && onMessage(e.data);
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    wsOpen = false;
    if (diagSince) diag.drops += 1;
    flush();
    set({ partial: "", lines: state.lines, unsent: nextSeq - sentUpTo });
    if (state.status === "live" || state.status === "reconnecting" || state.status === "starting") reconnect();
  };
  sock.onerror = () => null;
}

function closeWs(finish = false) {
  const s = ws;
  if (!s) return;
  if (finish && wsOpen) {
    // 남은 글자를 마저 받는다: 빈 글을 보내면 서비스가 마무리하고 닫는다
    try {
      s.send("");
    } catch {
      // 무시
    }
    setTimeout(() => {
      try {
        s.close();
      } catch {
        // 무시
      }
    }, 2500);
    return;
  }
  ws = null;
  wsOpen = false;
  s.onclose = null;
  s.onmessage = null;
  try {
    s.close();
  } catch {
    // 무시
  }
}

function reconnect() {
  if (retryTimer || !state.lesson) return;
  set({ status: "reconnecting" });
  const wait = Math.min(30000, 1000 * 2 ** Math.min(retry, 5));
  retry += 1;
  const id = state.lesson.id;
  const run = async () => {
    retryClear();
    if (state.lesson?.id !== id || (state.status !== "reconnecting" && state.status !== "starting")) return;
    try {
      const r = await getLessonKey(id, lang, mainTr);
      if (state.lesson?.id !== id || state.status !== "reconnecting") return;
      connect(r.stt);
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      if (code === "lesson_ended" || code === "lesson_stt_balance" || code === "lesson_no_key" || code === "lesson_stt_auth") return void fail(code);
      reconnect();
    }
  };
  retryAt = Date.now() + wait;
  retryRun = () => void run();
  retryTimer = setTimeout(retryRun, wait);
}

function retryClear() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryRun = null;
}

// ---- 서버에 올리기 ----

async function upload(): Promise<boolean> {
  const l = state.lesson;
  if (!l || uploading) return false;
  uploading = true;
  const batch = state.lines.filter((x) => x.seq >= sentUpTo).slice(0, 150);
  const seconds = secondsNow();
  try {
    const r = await sendLessonLines(l.id, batch, seconds);
    if (batch.length) {
      sentUpTo = batch[batch.length - 1].seq + 1;
      void keep();
    }
    set({ unsent: nextSeq - sentUpTo, seconds });
    if (r.over && state.status !== "ending") void fail("lesson_month_limit");
    return true;
  } catch (e) {
    const code = e instanceof NetworkError ? e.detail?.code : undefined;
    if (code === "lesson_ended" && state.status !== "ending") void fail("lesson_ended");
    return false;
  } finally {
    uploading = false;
  }
}

// ---- 못 올린 문장 휴대폰에 보관 ----
// 앱이 막히거나 꺼져도 문장을 잃지 않게: 못 올린 문장만 저장해 두고, 올리면 지운다.
// 다시 켜서 '이어서 듣기'·'끝내기'를 누르면 보관한 문장부터 올린다.

type Kept = { id: string; lines: LessonLine[] };

async function keep() {
  keepDirty = false;
  keepAt = Date.now();
  const l = state.lesson;
  if (!l) return;
  const lines = state.lines.filter((x) => x.seq >= sentUpTo);
  try {
    if (lines.length) await AsyncStorage.setItem(KEEP_KEY, JSON.stringify({ id: l.id, lines } satisfies Kept));
    else await AsyncStorage.removeItem(KEEP_KEY);
  } catch {
    // 무시 (다음에 다시)
  }
}

function keepDue(now: number) {
  if (keepDirty && now - keepAt > 2000) void keep();
}

async function readKept(): Promise<Kept | null> {
  try {
    const v = await AsyncStorage.getItem(KEEP_KEY);
    const k = v ? (JSON.parse(v) as Kept) : null;
    return k && typeof k.id === "string" && Array.isArray(k.lines) ? k : null;
  } catch {
    return null;
  }
}

/** 이 수업·회의의 보관된 문장 (서버에 이미 있는 번호 앞은 뺀다) */
async function keptFor(id: string, from: number): Promise<LessonLine[]> {
  const k = await readKept();
  return k && k.id === id ? k.lines.filter((x) => x.seq >= from).sort((a, b) => a.seq - b.seq) : [];
}

/**
 * 보관된 문장을 서버에 올린다 (듣는 중이 아닐 때: 앱을 다시 켜서 끝내기 전, 새로 시작하기 전).
 * id 를 주면 그 수업·회의 것만. 다 올렸거나 올릴 게 없으면 true, 못 올렸으면 false (보관은 그대로).
 */
export async function sendKept(id?: string): Promise<boolean> {
  if (state.status !== "idle") return true;
  const k = await readKept();
  if (!k || (id && k.id !== id)) return true;
  try {
    for (let i = 0; i < k.lines.length; i += 150) await sendLessonLines(k.id, k.lines.slice(i, i + 150), 0);
  } catch (e) {
    const code = e instanceof NetworkError ? e.detail?.code : undefined;
    // 이미 끝난 수업·회의라 더 올릴 수 없다 (서버에 남은 것까지가 기록)
    if (code !== "lesson_ended" && code !== "lesson_not_found") return false;
  }
  try {
    await AsyncStorage.removeItem(KEEP_KEY);
  } catch {
    // 무시
  }
  return true;
}

// ---- 회의 중 틀린 단어 고치기 ----
// 앱에 있는 줄을 먼저 바꾸고(아직 안 올린 줄은 다음 올리기에 고친 글이 간다), 올리는 중이면 끝날 때까지 기다렸다가
// 서버에 고친 줄을 보낸다 (올리던 옛 글이 고친 글을 덮지 않게). 실패하면 그 줄부터 다시 올린다.

async function uploadIdle() {
  for (let i = 0; uploading && i < 150; i++) await new Promise((r) => setTimeout(r, 100));
}

function patchLines(fn: (l: LessonLine) => LessonLine) {
  set({ lines: state.lines.map(fn) });
}

/** 회의 중 한 줄 고치기. restore = 원래 받아쓴 글로 */
export async function fixLiveLine(seq: number, text: string, heard: string, fixed: string, restore = false): Promise<boolean> {
  const l = state.lesson;
  const line = state.lines.find((x) => x.seq === seq);
  if (!l || !line) return false;
  const orig = line.orig_text ?? line.text;
  patchLines((x) => (x.seq === seq ? { ...x, text: restore ? orig : text, orig_text: restore ? null : orig } : x));
  await uploadIdle();
  try {
    await fixMeetingLine(l.id, restore ? { seq, restore: true } : { seq, at_s: line.at_s, speaker: line.speaker, text, orig, heard, fixed });
    return true;
  } catch {
    if (!restore) sentUpTo = Math.min(sentUpTo, seq);
    return false;
  }
}

/** 회의 중 같은 말 한꺼번에 고치기: 앱의 줄과 서버에 올린 줄 모두 */
export async function replaceLive(heard: string, fixed: string): Promise<boolean> {
  const l = state.lesson;
  if (!l || !heard) return false;
  patchLines((x) => (x.text.includes(heard) ? { ...x, text: x.text.split(heard).join(fixed), orig_text: x.orig_text ?? x.text } : x));
  await uploadIdle();
  try {
    await replaceMeetingWord(l.id, heard, fixed);
    return true;
  } catch {
    return false;
  }
}

function tickDue(now: number) {
  if (!tick || now - tickAt < 850) return;
  tickAt = now;
  const s = secondsNow();
  if (s !== state.seconds) set({ seconds: s });
  // 소리를 보내는데 답이 없으면 (인터넷이 조용히 끊김) 다시 연결
  if (state.status === "live" && wsOpen && now - lastMsgAt > QUIET_MS) {
    closeWs();
    reconnect();
  }
}

function uploadDue(now: number) {
  if (!uploadTimer || now - uploadAt < UPLOAD_MS - 300) return;
  uploadAt = now;
  void upload();
}

function timersOn() {
  timersOff();
  tickAt = uploadAt = Date.now();
  tick = setInterval(() => tickDue(Date.now()), 1000);
  uploadTimer = setInterval(() => uploadDue(Date.now()), UPLOAD_MS);
}

/**
 * 화면이 꺼져도 돌아가게: 안드로이드는 화면이 꺼지면 앱의 시계(setTimeout·setInterval)를 멈춘다.
 * 마이크 소리는 화면이 꺼져도 0.1초쯤마다 계속 들어오므로, 소리가 들어올 때도 시계가 할 일을 챙긴다:
 * 시간 세기·조용함 검사, 글자 올리기, 교실 자막 보내기, 끊긴 연결 다시 잇기 (화면이 켜져 있으면 시계가 먼저 해서 겹치지 않는다).
 */
function pump(now: number) {
  if (now - pumpAt < 250) return;
  pumpAt = now;
  tickDue(now);
  uploadDue(now);
  capDue(now);
  keepDue(now);
  if (retryRun && now >= retryAt) retryRun();
  for (const x of extras) if (x.timer && now >= x.due) extraRetry(x);
}

function timersOff() {
  if (tick) clearInterval(tick);
  if (uploadTimer) clearInterval(uploadTimer);
  tick = uploadTimer = null;
  retryClear();
}

async function teardown() {
  timersOff();
  capOff();
  micOff();
  closeWs();
  await holdOff();
  keepAwake(false);
  try {
    await loadAudio()?.setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false });
  } catch {
    // 무시
  }
  pending = [];
  pendingBytes = 0;
  if (partialTimer) clearTimeout(partialTimer);
  partialTimer = null;
}

/** 더 들을 수 없어서 끝냄 (한도·잔액·수업이 이미 끝남): 받은 데까지 올리고 정리 */
async function fail(code: string) {
  if (state.status === "idle" || state.status === "ending") return;
  await stopLesson();
  set({ error: code });
}

// ---- 화면이 부르는 것 ----

function begin(lesson: Lesson, stt: LessonStt, kept: LessonLine[] = []) {
  sentUpTo = nextSeq = lesson.lines;
  if (kept.length) nextSeq = Math.max(nextSeq, kept[kept.length - 1].seq + 1);
  baseSeconds = lesson.seconds;
  liveSince = 0;
  retry = 0;
  cur = { text: "", speaker: "", at: 0, low: [] };
  diag = diagZero();
  diagSince = 0;
  set({ lesson, lines: kept, partial: "", seconds: lesson.seconds, error: null, unsent: nextSeq - sentUpTo, diag: null });
  countOn();
  timersOn();
  connect(stt);
  if (state.mode === "lesson") capOn(lesson.id);
}

/** 수업 듣기 시작. 실패하면 까닭(서버 오류 이름 또는 mic·network)을 돌려준다. */
export async function startLessonListen(courseId: string, language: string, resume?: Lesson): Promise<string | null> {
  if (state.status !== "idle") return null;
  lang = language;
  set({ status: "starting", mode: "lesson", error: null, lesson: null, lines: [], partial: "", seconds: 0 });
  if (!(await micOn())) {
    await teardown();
    set({ status: "idle" });
    return "mic";
  }
  try {
    if (resume) {
      const r = await getLessonKey(resume.id, language);
      begin(resume, r.stt, await keptFor(resume.id, resume.lines));
    } else {
      await sendKept();
      const r = await startLesson(courseId, language);
      begin(r.lesson, r.stt);
    }
    return null;
  } catch (e) {
    await teardown();
    set({ status: "idle" });
    return (e instanceof NetworkError ? e.detail?.code : undefined) ?? "network";
  }
}

/** 회의 듣기 시작 (수업 듣기와 같은 길, 자막·돌발 OX 없음). 실패하면 까닭을 돌려준다. */
export async function startMeetingListen(info: MeetingInfo, language: string, resume?: Lesson): Promise<string | null> {
  if (state.status !== "idle") return null;
  lang = language;
  set({ status: "starting", mode: "meeting", error: null, lesson: null, lines: [], partial: "", seconds: 0 });
  if (!(await micOn())) {
    await teardown();
    set({ status: "idle" });
    return "mic";
  }
  try {
    if (resume) {
      const r = await getLessonKey(resume.id, language);
      begin(resume, r.stt, await keptFor(resume.id, resume.lines));
    } else {
      await sendKept();
      const r = await startMeeting(info, language);
      begin(r.lesson, r.stt);
    }
    return null;
  } catch (e) {
    await teardown();
    set({ status: "idle" });
    return (e instanceof NetworkError ? e.detail?.code : undefined) ?? "network";
  }
}

/** 듣는 중인 회의의 제목·장소·참석자를 바꿨을 때 화면에 바로 반영 */
export function setMeetingInfo(l: Lesson) {
  if (state.lesson?.id === l.id) set({ lesson: { ...state.lesson, ...l } });
}

/** 잠깐 멈춤: 마이크를 끄고 연결을 닫는다 (서버에는 '듣는 중' 신호만 계속 보낸다) */
export function pauseLesson() {
  if (state.status !== "live" && state.status !== "reconnecting") return;
  retryClear();
  countOff();
  micOff();
  try {
    recorder?.pause();
  } catch {
    // 무시
  }
  cancelLessonCmd();
  extrasOff();
  for (const b of Object.values(capTr)) b.partial = "";
  if (partialTimer) clearTimeout(partialTimer);
  partialTimer = null;
  set({ status: "paused", partial: "" });
  closeWs(true);
}

export async function resumeLesson(): Promise<string | null> {
  if (state.status !== "paused" || !state.lesson) return null;
  set({ status: "reconnecting" });
  if (!(await micOn())) {
    micOff();
    set({ status: "paused" });
    return "mic";
  }
  countOn();
  retry = 0;
  reconnect();
  return null;
}

/** 수업 끝: 남은 글자를 받고, 서버에 올리고, 임시 파일을 지운다 */
export async function stopLesson(): Promise<Lesson | null> {
  const l = state.lesson;
  if (!l || state.status === "idle" || state.status === "ending") return null;
  const wasOpen = wsOpen;
  countOff();
  cancelLessonCmd();
  set({ status: "ending", ox: "", oxText: "" });
  micOff();
  retryClear();
  if (wasOpen) {
    closeWs(true);
    const until = Date.now() + 3000;
    while (ws && Date.now() < until) await new Promise((r) => setTimeout(r, 150));
  }
  flush();
  await teardown();
  // 못 올린 문장이 남지 않게 몇 번 더 해 본다
  for (let i = 0; i < 4 && (nextSeq > sentUpTo || i === 0); i++) {
    while (uploading) await new Promise((r) => setTimeout(r, 100));
    if (!(await upload())) await new Promise((r) => setTimeout(r, 1500));
  }
  if (nextSeq > sentUpTo) {
    // 못 올린 문장이 남았다: 지우지 않고 휴대폰에 보관하고, 끝내지 않는다 (끝내면 더 올릴 수 없다).
    // 화면의 '이어서 듣기'·'끝내기'를 다시 누르면 보관한 문장부터 올린다.
    await keep();
    set({ status: "idle", lesson: null, partial: "", lines: [], unsent: 0, seconds: 0, error: "lesson_unsaved_kept" });
    return null;
  }
  void keep();
  let out: Lesson | null = null;
  try {
    out = await endLesson(l.id, baseSeconds);
  } catch {
    out = { ...l, seconds: baseSeconds, lines: nextSeq, live: false };
  }
  set({ status: "idle", lesson: null, partial: "", lines: [], unsent: 0, seconds: 0 });
  return out;
}
