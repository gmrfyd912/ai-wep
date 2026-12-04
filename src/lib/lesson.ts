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
import * as Speech from "expo-speech";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { VOICE } from "@/components/StudyBuddy";
import i18n from "@/i18n";

import {
  endLesson,
  getLessonKey,
  NetworkError,
  sendLessonLines,
  sendLessonOx,
  startLesson,
  type Lesson,
  type LessonLine,
  type LessonStt,
} from "@/lib/api";

export type LessonStatus = "idle" | "starting" | "live" | "paused" | "reconnecting" | "ending";
export type LessonState = {
  status: LessonStatus;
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

let state: LessonState = { status: "idle", lesson: null, lines: [], partial: "", seconds: 0, error: null, bg: "off", unsent: 0, level: 0, cmd: null, ox: "", oxText: "", oxCount: 0 };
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
let cur = { text: "", speaker: "", at: 0 };
let baseSeconds = 0;
let liveSince = 0; // 0 이면 시간을 세지 않는 중
let lastMsgAt = 0;
let lastSoundAt = 0;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let tick: ReturnType<typeof setInterval> | null = null;
let uploadTimer: ReturnType<typeof setInterval> | null = null;
let uploading = false;
let awake = false;
let peak = 0;
let levelAt = 0;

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
  // 소리 크기: 16비트 표본을 띄엄띄엄 읽어 가장 큰 값 → 1초에 4번 화면에 알림
  for (let i = 0; i + 1 < u8.length; i += 32) {
    const v = Math.abs(((u8[i] | (u8[i + 1] << 8)) << 16) >> 16);
    if (v > peak) peak = v;
  }
  if (now - levelAt > 250) {
    const db = 20 * Math.log10(Math.max(peak, 1) / 32768); // 조용한 교실 -55 쯤, 가까이서 말하면 -10 쯤
    const level = Math.max(0, Math.min(1, (db + 55) / 45));
    peak = 0;
    levelAt = now;
    if (Math.abs(level - state.level) > 0.02) set({ level });
  }
  if (sound) lastSoundAt = now;
  else if (recorder && lastSoundAt && now - lastSoundAt > ZERO_MS) {
    lastSoundAt = now;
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
  if (ws && wsOpen) {
    try {
      ws.send(out.buffer as ArrayBuffer);
    } catch {
      // 끊기는 중: 닫힘 신호가 와서 다시 연결한다
    }
  } else {
    pending.push(out);
    pendingBytes += out.length;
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

function flush() {
  const text = cur.text.replace(/\s+/g, " ").trim();
  if (text) {
    // 새 배열로 바꾼다 (화면이 바뀐 것을 알아채도록)
    state = { ...state, lines: [...state.lines, { seq: nextSeq++, at_s: cur.at, speaker: cur.speaker, text }] };
    hear(text);
  }
  cur = { text: "", speaker: "", at: 0 };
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
  if (/(수업|듣기)\s*(끝|종료|마쳐|마치|그만)|^(끝|종료|그만)/.test(rest)) return "end";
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

function speak(key: "ls_say_ox" | "ls_say_end" | "ls_say_pause" | "ls_say_sent" | "ls_say_fail") {
  try {
    Speech.speak(i18n.t(key), { language: VOICE[i18n.language] ?? i18n.language, rate: 1.05 });
  } catch {
    // 소리를 못 내도 명령은 진행한다
  }
}

function hear(text: string) {
  if (state.status !== "live" || state.cmd || state.ox === "making") return;
  const kind = lessonCommand(text);
  if (!kind) return;
  if (kind === "pause") {
    speak("ls_say_pause");
    // 문장을 다 적은 뒤에 멈춘다
    setTimeout(pauseLesson, 0);
    return;
  }
  speak(kind === "ox" ? "ls_say_ox" : "ls_say_end");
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

type Token = { text?: string; is_final?: boolean; speaker?: string | number };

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
    return;
  }
  retry = 0;
  let live = "";
  for (const tk of m.tokens ?? []) {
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
    if (!cur.text) cur = { text: "", speaker: sp, at: secondsNow() };
    cur.text += text;
    if ((cur.text.length > 60 && /[.?!。？！]\s*$/.test(cur.text)) || cur.text.length > 300) flush();
  }
  set({ partial: (cur.text + live).replace(/<[a-z_]+>/g, " ").trim(), lines: state.lines, unsent: nextSeq - sentUpTo });
}

function connect(stt: LessonStt) {
  closeWs();
  const sock = new WebSocket(stt.url);
  sock.binaryType = "arraybuffer";
  ws = sock;
  wsOpen = false;
  sock.onopen = () => {
    if (ws !== sock) return;
    sock.send(JSON.stringify({ ...stt.config, sample_rate: rate }));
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
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    if (state.lesson?.id !== id || (state.status !== "reconnecting" && state.status !== "starting")) return;
    try {
      const r = await getLessonKey(id, lang);
      if (state.lesson?.id !== id || state.status !== "reconnecting") return;
      connect(r.stt);
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      if (code === "lesson_ended" || code === "lesson_stt_balance" || code === "lesson_no_key") return void fail(code);
      reconnect();
    }
  }, wait);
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
    if (batch.length) sentUpTo = batch[batch.length - 1].seq + 1;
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

function timersOn() {
  timersOff();
  tick = setInterval(() => {
    const s = secondsNow();
    if (s !== state.seconds) set({ seconds: s });
    // 소리를 보내는데 답이 없으면 (인터넷이 조용히 끊김) 다시 연결
    if (state.status === "live" && wsOpen && Date.now() - lastMsgAt > QUIET_MS) {
      closeWs();
      reconnect();
    }
  }, 1000);
  uploadTimer = setInterval(() => void upload(), UPLOAD_MS);
}

function timersOff() {
  if (tick) clearInterval(tick);
  if (uploadTimer) clearInterval(uploadTimer);
  if (retryTimer) clearTimeout(retryTimer);
  tick = uploadTimer = null;
  retryTimer = null;
}

async function teardown() {
  timersOff();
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
}

/** 더 들을 수 없어서 끝냄 (한도·잔액·수업이 이미 끝남): 받은 데까지 올리고 정리 */
async function fail(code: string) {
  if (state.status === "idle" || state.status === "ending") return;
  await stopLesson();
  set({ error: code });
}

// ---- 화면이 부르는 것 ----

function begin(lesson: Lesson, stt: LessonStt) {
  sentUpTo = nextSeq = lesson.lines;
  baseSeconds = lesson.seconds;
  liveSince = 0;
  retry = 0;
  cur = { text: "", speaker: "", at: 0 };
  set({ lesson, lines: [], partial: "", seconds: lesson.seconds, error: null, unsent: 0 });
  countOn();
  timersOn();
  connect(stt);
}

/** 수업 듣기 시작. 실패하면 까닭(서버 오류 이름 또는 mic·network)을 돌려준다. */
export async function startLessonListen(courseId: string, language: string, resume?: Lesson): Promise<string | null> {
  if (state.status !== "idle") return null;
  lang = language;
  set({ status: "starting", error: null, lesson: null, lines: [], partial: "", seconds: 0 });
  if (!(await micOn())) {
    await teardown();
    set({ status: "idle" });
    return "mic";
  }
  try {
    if (resume) {
      const r = await getLessonKey(resume.id, language);
      begin(resume, r.stt);
    } else {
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

/** 잠깐 멈춤: 마이크를 끄고 연결을 닫는다 (서버에는 '듣는 중' 신호만 계속 보낸다) */
export function pauseLesson() {
  if (state.status !== "live" && state.status !== "reconnecting") return;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  countOff();
  micOff();
  try {
    recorder?.pause();
  } catch {
    // 무시
  }
  cancelLessonCmd();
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
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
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
  let out: Lesson | null = null;
  try {
    out = await endLesson(l.id, baseSeconds);
  } catch {
    out = { ...l, seconds: baseSeconds, lines: nextSeq, live: false };
  }
  set({ status: "idle", lesson: null, partial: "", lines: [], unsent: 0, seconds: 0 });
  return out;
}
