/**
 * 구글 창 없이 말 듣기 (설치용 앱 2단계): 휴대폰 내장 음성 인식(expo-speech-recognition).
 * 설치한 앱에서만 쓴다. Expo Go 에는 이 기능이 없어서(불러오면 멈춤) 예전처럼 구글 음성 입력 창을 쓴다.
 */
import { IS_INSTALLED } from "@/lib/appUpdate";

type Mod = {
  start: (o: Record<string, unknown>) => void;
  stop: () => void;
  abort: () => void;
  isRecognitionAvailable: () => boolean;
  requestPermissionsAsync: () => Promise<{ granted: boolean }>;
  getPermissionsAsync: () => Promise<{ granted: boolean }>;
  addListener: (ev: string, f: (e: never) => void) => { remove: () => void };
};

let mod: Mod | null = null;
if (IS_INSTALLED) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("expo-speech-recognition").ExpoSpeechRecognitionModule as Mod;
  } catch {
    mod = null;
  }
}

/**
 * 마이크 진단 기록 (관리자 웰디 화면에 보여 준다): 휴대폰 음성 인식이 보낸 신호를 시간과 함께 최근 14줄.
 */
export const MIC_DIAG_KEY = "aiwep.micDiag"; // "on" 이면 웰디 화면에 마이크 진단 칸 (설정, 기본 꺼짐)
const diag: string[] = [];
const diagSubs = new Set<() => void>();
let volCount = 0;
export function micLog(): string[] {
  return diag;
}
export function onMicLog(f: () => void): () => void {
  diagSubs.add(f);
  return () => {
    diagSubs.delete(f);
  };
}
export function note(s: string) {
  const d = new Date();
  const hh = (n: number) => String(n).padStart(2, "0");
  diag.push(`${hh(d.getHours())}:${hh(d.getMinutes())}:${hh(d.getSeconds())} ${s}`);
  if (diag.length > 14) diag.shift();
  diagSubs.forEach((f) => f());
}
if (mod) {
  const m0 = mod;
  try {
    for (const ev of ["start", "end", "audiostart", "audioend", "speechstart", "speechend", "nomatch"]) {
      m0.addListener(ev, () => {
        if (ev === "start") volCount = 0;
        note(ev);
      });
    }
    m0.addListener("error", (e: { error?: string; message?: string }) => note(`error ${e.error ?? ""} ${e.message ?? ""}`.trim()));
    let lastPartial = 0;
    m0.addListener("result", (e: { results?: { transcript?: string }[]; isFinal?: boolean }) => {
      // 중간 글자는 1.5초에 한 번만 (웰디가 말하는 동안 기록이 넘치지 않게), 끝난 마디는 다
      const now = Date.now();
      if (!e.isFinal && now - lastPartial < 1500) return;
      lastPartial = now;
      note(`result${e.isFinal ? "(끝)" : ""} "${(e.results?.[0]?.transcript ?? "").slice(-24)}"`);
    });
    m0.addListener("volumechange", () => {
      volCount += 1;
      if (volCount === 1) note("소리 들어옴");
    });
  } catch {
    // 진단은 없어도 된다
  }
}

/** 이 앱을 켠 뒤 마이크 허락을 확인했나 */
let permOk = false;

/** 이 휴대폰에서 앱 안에서 바로 들을 수 있나 */
export function canListenInline(): boolean {
  try {
    return !!mod && mod.isRecognitionAvailable();
  } catch {
    return false;
  }
}

/**
 * 한 번 듣고 받아쓴 말을 돌려준다 (말이 없으면 ""). 듣는 동안 onPartial 로 중간 글자를 준다.
 * 권한이 없거나 쓸 수 없으면 "unavailable" 오류를 낸다 (그때는 예전 방법으로).
 */
export async function listenOnce(lang: string, onPartial: (s: string) => void): Promise<string> {
  if (!mod) throw new Error("unavailable");
  const m = mod;
  const perm = await m.requestPermissionsAsync();
  if (!perm.granted) throw new Error("unavailable");
  return new Promise<string>((resolve, reject) => {
    let best = "";
    let done = false;
    const subs: { remove: () => void }[] = [];
    const finish = (v: string | Error) => {
      if (done) return;
      done = true;
      subs.forEach((s) => s.remove());
      if (v instanceof Error) reject(v);
      else resolve(v);
    };
    subs.push(
      m.addListener("result", (e: { results?: { transcript?: string }[]; isFinal?: boolean }) => {
        const s = e.results?.[0]?.transcript ?? "";
        if (s) best = s;
        onPartial(best);
        if (e.isFinal) finish(best);
      }),
      m.addListener("error", (e: { error?: string }) => {
        const code = e.error ?? "";
        // 말이 없었으면 빈 말, 권한·서비스 문제면 예전 방법으로
        if (code === "no-speech" || code === "speech-timeout" || code === "aborted") finish(best);
        else if (code === "not-allowed" || code === "service-not-allowed" || code === "language-not-supported")
          finish(new Error("unavailable"));
        else finish(best);
      }),
      m.addListener("end", () => finish(best)),
    );
    try {
      m.start({
        lang,
        interimResults: true,
        continuous: false,
        addsPunctuation: true,
        androidIntentOptions: { EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 1500 },
      });
    } catch {
      finish(new Error("unavailable"));
    }
  });
}

/** 듣기 멈추기 (화면을 나갈 때) */
export function stopListening() {
  try {
    mod?.abort();
  } catch {
    // 무시
  }
}

/** 듣기를 끝내고 지금까지 말한 것을 받는다 */
export function finishListening() {
  try {
    mod?.stop();
  } catch {
    // 무시
  }
}

/** "헤이 웰디"로 들리는 말 (받아쓰기가 조금 다르게 써도 알아듣게) */
export const WAKE_RE = /(헤이|해이|hey|hi)?\s*(웰\s?디|웰지|웰리|웰띠|웰드|weldy|welldy|wel\s?dee|wendy)/i;

/** 말 앞에 붙은 부르는 말("헤이 웰디", "웰디야")을 떼어 낸다 */
export const LEAD_WAKE_RE = /^\s*(헤이|해이|hey|hi)?\s*(웰\s?디|웰지|웰리|웰띠|웰드|weldy|welldy|wel\s?dee|wendy)(야|아|님)?[,.!?\s]*/i;

export type Stream = {
  /** 듣기를 끝낸다 */
  stop: () => void;
  /** 지금 듣던 말을 버리고 새로 듣기 시작한다 (웰디 목소리가 섞이지 않게) */
  reset: () => void;
};

/** 마이크 상태: 켜는 중 / 소리가 실제로 들어오는 중 / 여러 번 해도 못 켬 */
export type MicState = "starting" | "live" | "failed";

/**
 * 화면이 켜진 동안 계속 듣는다. 받아쓴 말을 onText(글자, 한 마디가 끝났나)로 준다.
 * 휴대폰 인식이 끝나면(안드로이드 12 이하는 한 마디마다 끝남) 바로 다시 듣는다.
 * 권한이 없거나 쓸 수 없으면 onFail 을 한 번 부르고 멈춘다.
 *
 * watch: 마이크 감시 (웰디 대화). 휴대폰이 "듣는 중"이라고 해 놓고 소리가 안 들어오는 경우가 있어서
 *   (예: '헤이 웰디' 마이크가 막 꺼진 직후) 소리 크기 신호가 2.5초 넘게 없으면 다시 켜고,
 *   두 번 넘게 그러면 휴대폰 음성 인식이 직접 마이크를 쓰는 방식(한 마디씩, 시작할 때 '띵')으로 바꾼다.
 */
export function startStream(
  lang: string,
  onText: (s: string, isFinal: boolean) => void,
  onFail?: () => void,
  onState?: (st: MicState) => void,
  opts: { watch?: boolean } = {},
): Stream {
  if (!mod) {
    onFail?.();
    return { stop: () => undefined, reset: () => undefined };
  }
  const m = mod;
  let stopped = false;
  let discard = false; // reset 뒤 새로 시작하기 전까지 들어온 말은 버린다
  let running = false; // 휴대폰이 "듣는 중"이라고 알렸나
  let calledAt = 0; // start 를 부른 때
  let startedAt = 0; // "듣는 중" 신호를 받은 때
  let heardAt = 0; // 소리 크기·글자를 마지막으로 받은 때
  let live = false;
  let dead = 0; // 소리가 안 들어와 다시 켠 횟수 (소리가 들어오면 0)
  let continuous = true; // false: 휴대폰 음성 인식이 직접 마이크를 쓴다
  let timer: ReturnType<typeof setTimeout> | null = null;
  let fails = 0;
  const subs: { remove: () => void }[] = [];
  const setLive = (v: boolean) => {
    if (live === v) return;
    live = v;
    onState?.(v ? "live" : dead >= 6 ? "failed" : "starting");
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    clearInterval(dog);
    subs.forEach((s) => s.remove());
    try {
      m.abort();
    } catch {
      // 무시
    }
    onState?.("starting");
  };
  const fail = () => {
    stop();
    onFail?.();
  };
  const again = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(go, ms);
  };
  const go = () => {
    if (stopped) return;
    running = false;
    calledAt = Date.now();
    if (opts.watch) note(`듣기 시작 요청 (${continuous ? "계속" : "한 마디씩"})`);
    try {
      m.start({
        lang,
        interimResults: true,
        continuous,
        addsPunctuation: false,
        volumeChangeEventOptions: { enabled: !!opts.watch, intervalMillis: 250 },
        ...(continuous ? {} : { androidIntentOptions: { EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 2000 } }),
      });
    } catch (e) {
      note(`시작 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 80));
      again(3000);
    }
  };
  /** 소리가 안 들어오는 듣기를 끊고 다시 켠다 */
  const kick = () => {
    dead += 1;
    note(`소리가 안 들어와 다시 켜기 #${dead}`);
    if (dead >= 2) continuous = false;
    if (dead >= 6) onState?.("failed");
    running = false;
    try {
      m.abort(); // "end" 에서 다시 켠다
    } catch {
      again(500);
    }
  };
  const dog = setInterval(() => {
    if (stopped || !opts.watch) return;
    const now = Date.now();
    if (!running) {
      // start 를 불렀는데 3초가 넘도록 "듣는 중" 신호가 없다
      if (calledAt && now - calledAt > 3000) {
        calledAt = 0;
        kick();
      }
      return;
    }
    if (live && now - heardAt > 1500) setLive(false);
    if (now - Math.max(heardAt, startedAt) > 2500) kick();
  }, 500);
  subs.push(
    m.addListener("start", () => {
      running = true;
      discard = false;
      startedAt = Date.now();
      if (!opts.watch) {
        // 감시를 안 하면 "듣는 중" 신호를 믿는다
        heardAt = startedAt;
        setLive(true);
      }
    }),
    m.addListener("volumechange", () => {
      heardAt = Date.now();
      dead = 0;
      setLive(true);
    }),
    m.addListener("result", (e: { results?: { transcript?: string }[]; isFinal?: boolean }) => {
      if (discard) return;
      heardAt = Date.now();
      dead = 0;
      fails = 0;
      setLive(true);
      onText(e.results?.[0]?.transcript ?? "", !!e.isFinal);
    }),
    m.addListener("error", (e: { error?: string }) => {
      const code = e.error ?? "";
      if (code === "not-allowed" || code === "service-not-allowed" || code === "language-not-supported") return fail();
      if (code !== "no-speech" && code !== "speech-timeout" && code !== "aborted" && code !== "no-match") fails += 1;
    }),
    m.addListener("end", () => {
      running = false;
      setLive(false);
      // 오류가 이어지면 점점 천천히 (배터리·소리 줄이기). "사용 중" 거절은 잠깐 쉬었다가
      again(fails > 3 ? 8000 : fails > 0 ? 600 : 150);
    }),
  );
  if (permOk) {
    // 이 앱을 켠 뒤 이미 허락을 확인했으면 다시 묻지 않는다
    go();
  } else {
    if (opts.watch) note("마이크 권한 확인");
    let settled = false;
    // 휴대폰에 따라 권한 확인 답이 안 오는 때가 있다 (웰디 화면에서 실제로 생김):
    // 1.5초 안에 답이 없으면 그냥 듣기 시작 (허락이 없으면 듣기가 not-allowed 오류로 끝나 예전 방법으로 간다)
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      note("권한 답이 없어 바로 시작");
      go();
    }, 1500);
    m.getPermissionsAsync()
      .then((p) => (p.granted ? p : m.requestPermissionsAsync()))
      .then((p) => {
        if (p.granted) permOk = true;
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (opts.watch) note(`권한 ${p.granted ? "있음" : "없음"}`);
        return p.granted ? go() : fail();
      })
      .catch((e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        note(`권한 확인 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 80));
        go();
      });
  }
  return {
    stop,
    reset: () => {
      if (stopped || !running) return; // 아직 시작 전이면 버릴 말도 없다
      discard = true;
      running = false;
      try {
        m.abort(); // 끝나면 위 "end" 에서 바로 다시 듣는다
      } catch {
        again(150);
      }
    },
  };
}

/**
 * 앱 화면이 켜진 동안 "헤이 웰디"/"웰디야" 듣기 (설정에서 켠 사람만). 들리면 onHeard 를 부르고 멈춘다.
 * 정리 함수를 돌려준다.
 */
export function startWake(lang: string, onHeard: () => void, onState?: (hearing: boolean) => void): () => void {
  if (!mod) return () => undefined;
  let done = false;
  const st = startStream(
    lang,
    (s) => {
      if (done || !WAKE_RE.test(s)) return;
      done = true;
      note(`헤이 웰디 들음 "${s.slice(0, 16)}"`);
      st.stop();
      onHeard();
    },
    undefined,
    onState ? (x) => onState(x === "live") : undefined,
  );
  return st.stop;
}
