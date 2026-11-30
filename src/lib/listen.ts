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

/**
 * 화면이 켜진 동안 계속 듣는다. 받아쓴 말을 onText(글자, 한 마디가 끝났나)로 준다.
 * 휴대폰 인식이 끝나면(안드로이드 12 이하는 한 마디마다 끝남) 바로 다시 듣는다.
 * 권한이 없거나 쓸 수 없으면 onFail 을 한 번 부르고 멈춘다.
 */
export function startStream(
  lang: string,
  onText: (s: string, isFinal: boolean) => void,
  onFail?: () => void,
  onState?: (hearing: boolean) => void,
): Stream {
  if (!mod) {
    onFail?.();
    return { stop: () => undefined, reset: () => undefined };
  }
  const m = mod;
  let stopped = false;
  let fresh = false; // 새로 시작한 뒤의 말만 받는다
  let running = false; // 휴대폰이 지금 듣는 중
  let timer: ReturnType<typeof setTimeout> | null = null;
  let fails = 0;
  const subs: { remove: () => void }[] = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    subs.forEach((s) => s.remove());
    try {
      m.abort();
    } catch {
      // 무시
    }
    onState?.(false);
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
    fresh = false;
    try {
      m.start({ lang, interimResults: true, continuous: true, addsPunctuation: false });
    } catch {
      again(3000);
    }
  };
  subs.push(
    m.addListener("start", () => {
      running = true;
      fresh = true;
      onState?.(true);
    }),
    m.addListener("result", (e: { results?: { transcript?: string }[]; isFinal?: boolean }) => {
      if (!fresh) return;
      fails = 0;
      onText(e.results?.[0]?.transcript ?? "", !!e.isFinal);
    }),
    m.addListener("error", (e: { error?: string }) => {
      const code = e.error ?? "";
      if (code === "not-allowed" || code === "service-not-allowed" || code === "language-not-supported") return fail();
      if (code !== "no-speech" && code !== "speech-timeout" && code !== "aborted") fails += 1;
    }),
    m.addListener("end", () => {
      running = false;
      fresh = false;
      onState?.(false);
      // 오류가 이어지면 점점 천천히 (배터리·소리 줄이기)
      again(fails > 3 ? 8000 : 150);
    }),
  );
  m.requestPermissionsAsync()
    .then((p) => (p.granted ? go() : fail()))
    .catch(fail);
  return {
    stop,
    reset: () => {
      if (stopped || !running) return; // 아직 시작 전이면 버릴 말도 없다
      fresh = false;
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
      st.stop();
      onHeard();
    },
    undefined,
    onState,
  );
  return st.stop;
}
