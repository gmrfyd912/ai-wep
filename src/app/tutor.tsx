import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import * as IntentLauncher from "expo-intent-launcher";
import * as Speech from "expo-speech";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { StudyBuddy, VOICE } from "@/components/StudyBuddy";
import {
  answerTutorQuiz,
  askTutorStream,
  attendErrorKey,
  checkAttend,
  getAttendMe,
  getPopularQuestions,
  getTutorReview,
  getMyTextbook,
  reportQuestion,
  reportTutor,
  type DailyItem,
  type ReviewUnit,
  type TutorReply,
  type TutorTurn,
} from "@/lib/api";
import { WAKE_KEY } from "@/components/WakeListener";
import { Spot } from "@/components/Guide";
import { requestTour, useRoleGuide } from "@/lib/guide";
import { canListenInline, LEAD_WAKE_RE, MIC_DIAG_KEY, micLog, note, onMicLog, startStream, WAKE_RE, type MicState, type Stream } from "@/lib/listen";
import { textbookError } from "@/screens/TextbookParts";
import { useSession } from "@/state/session";
import { colors, radius, space } from "@/theme";
import { ShareSave } from "@/components/ShareSave";
import { tutorDoc } from "@/lib/docs";

const AUTO_KEY = "tutor_auto"; // 말이 멈추면 자동으로 보내기
const FOLLOW_KEY = "tutor_follow"; // 대답 뒤 이어 듣기
const QUIET_MS = 1500; // 받아쓴 글자가 이만큼 안 바뀌면 말이 끝난 것으로 본다
const FOLLOW_S = 8; // 대답 뒤 이어 말하기를 기다리는 시간
const RATE_KEY = "tutor_rate"; // "slow" 이면 웰디가 천천히 말한다
const SLOW_RATE = 0.8;
/** "다시 말해줘": 방금 대답을 다시 말한다 */
const REPEAT_RE =
  /^\s*(다시\s*(한\s*번\s*)?(말해\s*(줘|주세요|줄래)?|해\s*(줘|주세요)|들려\s*(줘|주세요))?|한\s*번\s*더(\s*(말해|해)\s*(줘|주세요)?)?|뭐라고(요)?|repeat( that)?( please)?|say (that|it) again|again|nói lại|lặp lại|ulangi|sekali lagi|otra vez|repite|ulitin|ulit|takrorla|qaytaring|พูดอีกครั้ง|พูดใหม่)[.!?\s]*$/i;
/** "천천히": 앞으로 천천히 말한다 (방금 대답도 천천히 다시) */
const SLOW_RE =
  /^\s*((좀\s*)?천천히(\s*(말해|해|얘기해)\s*(줘|주세요|줄래)?)?|slow(er)?( down)?( please)?|speak slower|chậm (lại|thôi|hơn)|pelan(-pelan)?|lebih pelan|(más )?despacio|dahan-dahan|sekinroq|ช้า(ๆ|ลง)?(หน่อย)?)[.!?\s]*$/i;
/** "원래대로": 보통 빠르기로 */
const FAST_RE =
  /^\s*(원래대로(\s*(말해|해)\s*(줘|주세요)?)?|(원래|보통)\s*(속도|빠르기)로?(\s*(말해|해)\s*(줘|주세요)?)?|빠르게(\s*(말해|해)\s*(줘|주세요)?)?|normal speed|faster|nhanh (lên|hơn)|lebih cepat|más rápido|bilisan|tezroq|เร็วขึ้น)[.!?\s]*$/i;
/** 앱 사용법 대답 뒤 "거기로 가 줘": 그 화면으로 (서버에 묻지 않음) */
const GO_RE =
  /^\s*((거기|그\s*화면|그리로|그쪽|그\s*곳)\s*(으로|로|에)?\s*(가|이동|열어|보여|데려)|(바로\s*)?(가\s*(줘|주세요|줄래|자)|이동해\s*(줘|주세요)|데려가\s*(줘|주세요))[.!?\s]*$)|take me there|go there|open (it|that( screen)?)|đi (đến )?(đó|đấy)|mở (màn hình )?(đó|đấy)|ไปที่นั่น|ไปหน้านั้น|pumunta (tayo )?(doon|dun)|dalhin mo ako|bawa saya ke sana|buka (layar )?itu|ll[eé]vame|ir all[ií]|o'?sha (yerga|ekranga)/i;
/** 출석 체크 (2026-12-06): "웰디야 출석" → 칠판 번호 4자리를 말하면 출석 (서버 AI 에 묻지 않음) */
const ATTEND_RE = /출석|attendance|điểm danh|เช็คชื่อ|asistencia|davomat|kehadiran|absen\b|pagdalo/i;
const KO_DIGIT: Record<string, string> = { 공: "0", 영: "0", 빵: "0", 일: "1", 이: "2", 삼: "3", 사: "4", 오: "5", 육: "6", 륙: "6", 칠: "7", 팔: "8", 구: "9" };
/** 말한 문장에서 번호 4자리 ("1 2 3 4", "일이삼사", "1234번") */
function spokenCode(q: string): string {
  const d = q.replace(/\D/g, "");
  if (d.length === 4) return d;
  const ko = [...q.replace(/출석|번호|칠판|입니다|이에요|예요|요|\s/g, "")].map((ch) => KO_DIGIT[ch] ?? "").join("");
  return ko.length === 4 ? ko : "";
}
/** "안내 보여 줘": 그 화면으로 가서 말풍선 안내 시작 */
const GUIDE_RE =
  /안내\s*(해|보여|시작|틀어|부탁)|사용법\s*(보여|알려)|show me how|guide me|hướng dẫn|แนะนำ|gabay|panduan|gu[ií]a|qo'?llanma/i;
const SILENT_SEND_MS = 3000; // 설치한 앱에서 들을 때: 말한 뒤 이만큼 조용하면 보낸다
const FIRST_WAIT_MS = 12000;
const MIC_WAIT_MS = 6000; // 이만큼 지나도 마이크로 소리가 안 들어오면 구글 음성 입력 창으로 // 설치한 앱: 처음 물어볼 때 말을 기다리는 시간
const MARK = ["①", "②", "③", "④"];
/** 안드로이드는 앱 안 🎤 버튼으로 구글 음성 입력 창을 연다 (Expo Go 에서도 됨). 아이폰은 자판 받아쓰기 */
const ANDROID = Platform.OS === "android";
const OX = ["O", "X"];
/** 말 끝에 붙이면 바로 보내는 말 */
const END_RE =
  /\s*((?:얘기|이야기|말)\s*(?:다\s*)?끝(?:났어요?|났습니다|났다|이야|이에요)?|할\s*말\s*(?:다\s*)?했어요?|다\s*말했어요?|끝났어요?|끝|다\s*했어요?|이상입니다|이상이야|over|done|that'?s all|selesai|xong|tamom|listo|tapos na|เสร็จแล้ว)[.!?。\s]*$/i;
/** 이 말만 하면 대화를 끝낸다 */
/** 문장 끝 (여기까지 오면 웰디가 먼저 말한다) */
const SENT_RE = /^[\s\S]*?(?:[.!?。！？…]+(?=\s)|\n)/;
const CLOSE_RE =
  /^\s*(고마워요?|고맙습니다|감사합니다|감사해요|그만(해|할게|하자)?|됐어요?|thanks?( you)?|thank you|bye|stop|cảm ơn|terima kasih|rahmat|gracias|salamat|ขอบคุณ(ครับ|ค่ะ)?)[.!?\s]*$/i;

type Msg = {
  n: number;
  who: "me" | "buddy";
  text: string;
  res?: TutorReply;
  quiz?: DailyItem;
  reported?: boolean;
  quizReported?: boolean;
};
type Phase = "ready" | "thinking" | "speaking" | "follow" | "closed";

/** AI 학습 보조 '웰디'와 대화: 자판 마이크로 말하면 받아쓴 글자가 1.5초 멈출 때 자동으로 보낸다 */
export default function TutorScreen() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { user } = useSession();
  const attendWait = useRef(false); // 웰디가 출석 번호를 물어보고 기다리는 중
  const params = useLocalSearchParams<{ page?: string; ask?: string; book?: string }>();
  const ctxPage = params.page ? Number(params.page) || undefined : undefined;

  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [line, setLine] = useState(t("tutor_hello", { name: user?.name ?? "" }));
  const [nonce, setNonce] = useState(0);
  const [howTo, setHowTo] = useState(false);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("speaking");
  const [auto, setAuto] = useState(true);
  const [follow, setFollow] = useState(true);
  const [left, setLeft] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [kb, setKb] = useState(0);
  const [noVoice, setNoVoice] = useState(false); // 안드로이드인데 음성 입력 창을 못 여는 휴대폰
  const [hearing, setHearing] = useState(false); // 설치한 앱: 구글 창 없이 앱 안에서 듣는 중
  const [mic, setMic] = useState<MicState>("starting"); // 마이크로 소리가 실제로 들어오나
  const micRef = useRef<MicState>("starting");
  const inline = useRef(canListenInline());
  const [making, setMaking] = useState(false); // 새 문제를 만드는 중

  const input = useRef<TextInputInstance | null>(null);
  const list = useRef<ScrollViewInstance | null>(null);
  const quiet = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const dictating = useRef(false); // 받아쓰기처럼 글자가 한꺼번에 들어오면 true (손으로 칠 때는 자동으로 안 보냄)
  const counter = useRef(0);
  // 처음 인사가 끝나면: 안드로이드는 바로 듣기, 아이폰은 자판 받아쓰기를 기다림 (8초 기다리기 없음)
  const afterSpeak = useRef<null | (() => void)>(() => (ANDROID ? voice() : setPhase("ready")));
  const textRef = useRef("");
  const focused = useRef(true);
  const voiceOpen = useRef(false);
  // 대답을 쓰는 대로 받아 문장마다 바로 말한다
  const queue = useRef<string[]>([]); // 아직 안 한 문장
  const pending = useRef(""); // 아직 문장이 안 끝난 글자
  const ended = useRef(true); // 대답을 다 받았나
  const waiting = useRef(false); // 말을 다 하고 다음 문장을 기다리는 중
  const silent = useRef(false); // 웰디를 눌러 멈췄으면 남은 대답은 말하지 않고 글자로만
  const finalThen = useRef<null | (() => void)>(null); // 마지막 문장까지 말한 뒤 할 일
  const speaking = useRef(false); // 웰디가 지금 말하는 중
  const seen = useRef<number | null>(null); // 대화에서 열어 본 교재 쪽 ("이 페이지에는 없잖아" 할 때 같이 보낸다)
  // 설치한 앱: 대화하는 동안 계속 듣는다. 학생 차례에는 받아쓰고, 웰디 차례에는 "웰디야"만 듣는다
  const stream = useRef<Stream | null>(null);
  const mode = useRef<"off" | "user" | "wait">("off");
  const acc = useRef(""); // 이번 차례에 끝난 마디들
  const turnStart = useRef(0);
  const lastHeard = useRef(0);
  const turnTick = useRef<ReturnType<typeof setInterval> | null>(null);
  const echoUntil = useRef(0); // 웰디가 제 이름을 말한 동안은 "웰디야"로 치지 않는다
  const sayingNow = useRef(""); // 지금 말하는 문장 (들린 "웰디"가 웰디 목소리인지 가려 볼 때)
  const wakeOn = useRef(false); // 설정의 '헤이 웰디' (켜져 있으면 대화가 끝나도 "웰디야"를 듣는다)
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const heard = useRef<(s: string, fin: boolean) => void>(() => undefined);
  const [rate, setRate] = useState(1.0);
  const [diagOn, setDiagOn] = useState(false); // 설정의 '마이크 진단 보기'

  const asked = useRef<string[]>([]); // 이번 대화에서 물어본 것 (끝인사 때 한 줄로 정리)
  const cuePlayer = useRef<AudioPlayer | null>(null);
  const latest = useRef<{ send: (raw: string) => void; voice: (f?: boolean) => void }>({ send: () => undefined, voice: () => undefined });

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      // 교재를 보고 돌아왔을 때: '헤이 웰디'를 켠 사람은 "웰디야"로 다시 부를 수 있게
      if (inline.current && wakeOn.current && !stream.current && counter.current > 0) {
        ensureStream();
        mode.current = "wait";
      }
      return () => {
        focused.current = false;
        stopStream();
      };
    }, []), // eslint-disable-line react-hooks/exhaustive-deps
  );

  useRoleGuide("tutor"); // 저절로는 안 나옴 (웰디가 먼저 말하므로), 화면 위 ? 단추로
  const [popular, setPopular] = useState<string[]>([]);
  useEffect(() => {
    getPopularQuestions(lang)
      .then((r) => setPopular((r.tabs.all ?? []).slice(0, 3).map((x) => x.q)))
      .catch(() => setPopular([]));
  }, [lang]);

  // 예시 말의 쪽 번호: 지금 교재 쪽수 안의 숫자로 (점검 방6). 교재를 못 받으면 12·25쪽
  const [examplePages, setExamplePages] = useState({ p1: 12, p2: 25 });
  const [multiBook, setMultiBook] = useState(false); // 교재가 여러 권이면 쪽 단추에 교재 이름도
  useEffect(() => {
    getMyTextbook(params.book)
      .then((r) => {
        setMultiBook((r.books?.length ?? 0) > 1);
        if (!r.book) return;
        const n = Math.max(1, r.book.pages - r.book.page_offset);
        setExamplePages({ p1: Math.max(1, Math.round(n * 0.3)), p2: Math.max(1, Math.round(n * 0.7)) });
      })
      .catch(() => null);
  }, [params.book]);

  const [reviewUnits, setReviewUnits] = useState<ReviewUnit[]>([]);
  useEffect(() => {
    if (user?.role !== "student") return;
    getTutorReview()
      .then((r) => setReviewUnits(r.units))
      .catch(() => setReviewUnits([]));
  }, [user?.role]);

  useEffect(() => {
    AsyncStorage.multiGet([AUTO_KEY, FOLLOW_KEY, WAKE_KEY, RATE_KEY, MIC_DIAG_KEY]).then(([[, a], [, f], [, w], [, r], [, dg]]) => {
      setDiagOn(dg === "on");
      setAuto(a !== "off");
      if (r === "slow") setRate(SLOW_RATE);
      setFollow(f !== "off");
      wakeOn.current = w === "on";
    });
    if (inline.current) {
      // 첫 인사 중에도 "웰디야"로 끊을 수 있게 바로 듣기 시작 (부를 때 한 말이 섞이지 않게 2.5초는 무시)
      echoUntil.current = Date.now() + 2500;
      ensureStream();
      mode.current = "wait";
    }
    const show = Keyboard.addListener("keyboardDidShow", (e) => setKb(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
      stopTimers();
      Speech.stop();
      stopStream();
      cuePlayer.current?.remove();
      cuePlayer.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stopTimers = () => {
    if (quiet.current) clearTimeout(quiet.current);
    if (tick.current) clearInterval(tick.current);
    quiet.current = null;
    tick.current = null;
    setCountdown(0);
  };

  const say = useCallback((s: string, then?: () => void) => {
    speaking.current = true;
    // 웰디가 제 이름이 든 말을 하는 동안(+끝나고 1.5초)은 마이크에 들어온 "웰디"를 부름으로 치지 않는다
    if (WAKE_RE.test(s)) echoUntil.current = Number.MAX_SAFE_INTEGER;
    else if (echoUntil.current === Number.MAX_SAFE_INTEGER) echoUntil.current = Date.now() + 1500;
    afterSpeak.current = then ?? null;
    sayingNow.current = s;
    setLine(s);
    setNonce((n) => n + 1);
    setPhase("speaking");
  }, []);

  const push = (m: Omit<Msg, "n">) => {
    counter.current += 1;
    const n = counter.current;
    setMsgs((cur) => [...cur, { ...m, n }]);
    setTimeout(() => list.current?.scrollToEnd({ animated: true }), 80);
    return n;
  };

  /** 안드로이드: 구글 음성 입력 창으로 듣고, 받아쓴 말을 바로 보낸다. 말이 없거나 취소하면 대화 끝 */
  const voice = async (followUp = false) => {
    if (!focused.current || voiceOpen.current) return;
    if (inline.current) {
      // 설치한 앱: 구글 창 없이 앱 안에서 듣고, 받아쓰는 글자를 입력 칸에 보여 준다
      hush();
      enterUser(followUp);
      return;
    }
    hush();
    stopTimers();
    Keyboard.dismiss();
    setPhase(followUp ? "follow" : "ready");
    voiceOpen.current = true;
    try {
      const r = await IntentLauncher.startActivityAsync("android.speech.action.RECOGNIZE_SPEECH", {
        extra: {
          "android.speech.extra.LANGUAGE_MODEL": "free_form",
          "android.speech.extra.LANGUAGE": VOICE[lang] ?? lang,
          "android.speech.extra.PROMPT": t("tutor_voicePrompt"),
          "android.speech.extra.MAX_RESULTS": 1,
        },
      });
      voiceOpen.current = false;
      const list = (r.extra as Record<string, unknown> | undefined)?.["android.speech.extra.RESULTS"];
      const said = Array.isArray(list) && typeof list[0] === "string" ? list[0] : "";
      if (r.resultCode === IntentLauncher.ResultCode.Success && said.trim()) send(said);
      else setPhase("closed");
    } catch {
      // 구글 음성 입력이 없는 휴대폰: 자판으로
      voiceOpen.current = false;
      setNoVoice(true);
      setPhase("ready");
      input.current?.focus();
    }
  };

  const endTurnTick = () => {
    if (turnTick.current) clearInterval(turnTick.current);
    turnTick.current = null;
  };

  const stopStream = () => {
    endTurnTick();
    stream.current?.stop();
    stream.current = null;
    mode.current = "off";
    setHearing(false);
  };

  const ensureStream = () => {
    if (stream.current) return;
    stream.current = startStream(
      VOICE[lang] ?? lang,
      (s, fin) => heard.current(s, fin),
      () => {
        // 앱 안에서 못 들으면 이번부터 구글 음성 입력 창으로
        const wasUser = mode.current === "user";
        stream.current = null;
        endTurnTick();
        mode.current = "off";
        inline.current = false;
        setHearing(false);
        setText("");
        if (wasUser && focused.current) latest.current.voice();
      },
      (st) => {
        micRef.current = st;
        setMic(st);
      },
      { watch: true },
    );
  };

  /** 이제 말해도 된다는 신호: 짧은 소리 + 진동 */
  const cue = () => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (!cuePlayer.current) {
        cuePlayer.current = createAudioPlayer(require("../../assets/sfx/ui_open.wav"));
        cuePlayer.current.volume = 0.5;
      }
      const pl = cuePlayer.current;
      void pl.seekTo(0).then(() => pl.play());
    } catch {
      // 소리·진동이 안 되면 그냥 넘어간다
    }
  };

  /** 학생이 말할 차례: 받아쓴 글자를 입력 칸에 보여 주고, "끝"이나 3초 조용하면 보낸다 */
  const enterUser = (followUp: boolean) => {
    if (!focused.current) return;
    note(followUp ? "내 차례 (이어 듣기)" : "내 차례");
    if (micRef.current === "failed" && stream.current) {
      // 마이크를 못 켰던 듣기는 버리고 처음부터 다시
      stream.current.stop();
      stream.current = null;
      micRef.current = "starting";
      setMic("starting");
    }
    ensureStream();
    stream.current?.reset(); // 웰디 목소리가 섞인 말은 버리고 새로 듣기
    stopTimers();
    endTurnTick();
    Keyboard.dismiss();
    mode.current = "user";
    acc.current = "";
    textRef.current = "";
    setText("");
    turnStart.current = Date.now();
    lastHeard.current = 0;
    setPhase(followUp ? "follow" : "ready");
    setHearing(true);
    cue();
    const wait = followUp ? FOLLOW_S * 1000 : FIRST_WAIT_MS;
    const turnBegin = Date.now();
    turnTick.current = setInterval(() => {
      if (mode.current !== "user") return endTurnTick();
      const now = Date.now();
      if (micRef.current !== "live" && !textRef.current.trim()) {
        // 마이크가 아직 안 켜졌으면 기다리는 시간을 세지 않는다. 너무 오래 안 켜지면 구글 음성 입력 창으로
        turnStart.current += 250;
        if (now - turnBegin > MIC_WAIT_MS) {
          note("마이크가 안 켜져 구글 음성 입력 창으로");
          endTurnTick();
          stream.current?.stop();
          stream.current = null;
          mode.current = "off";
          inline.current = false;
          setHearing(false);
          setText("");
          latest.current.voice(followUp);
        }
        return;
      }
      if (!textRef.current.trim()) {
        const leftMs = wait - (now - turnStart.current);
        if (followUp) setCountdown(Math.max(0, Math.ceil(leftMs / 1000)));
        if (leftMs <= 0) quietClose();
      } else if (autoRef.current && now - lastHeard.current > SILENT_SEND_MS) userDone(textRef.current);
    }, 250);
  };

  /** 학생 말이 끝남 → 웰디 차례 (웰디가 말하는 동안에도 "웰디야"는 듣는다) */
  const userDone = (raw: string) => {
    endTurnTick();
    setCountdown(0);
    mode.current = "wait";
    setHearing(false);
    latest.current.send(raw);
  };

  /** 말이 없어서 대화를 닫는다 */
  const quietClose = () => {
    endTurnTick();
    setCountdown(0);
    textRef.current = "";
    setText("");
    setPhase("closed");
    toIdle();
  };

  /** 대화가 끝난 뒤: '헤이 웰디'를 켠 사람은 "웰디야"를 계속 듣고, 아니면 마이크를 끈다 */
  const toIdle = () => {
    endTurnTick();
    setHearing(false);
    if (wakeOn.current && inline.current) {
      ensureStream();
      mode.current = "wait";
    } else stopStream();
  };

  /** 웰디가 말하거나 생각하는 중에 "헤이 웰디"/"웰디야" → 멈추고 "말씀하세요" 뒤 듣기 */
  const bargeIn = () => {
    mode.current = "off";
    hush();
    stopTimers();
    say(t("tutor_goAhead"), () => enterUser(false));
  };

  heard.current = (s: string, fin: boolean) => {
    if (mode.current === "user") {
      lastHeard.current = Date.now();
      const whole = `${acc.current} ${s}`.trim();
      if (fin) acc.current = whole;
      const clean = whole.replace(LEAD_WAKE_RE, "");
      textRef.current = clean;
      setText(clean);
      if (END_RE.test(clean)) {
        if (clean.replace(END_RE, "").trim()) userDone(clean);
        else {
          // "끝"만 말했으면 지운다
          acc.current = "";
          textRef.current = "";
          setText("");
        }
      }
      return;
    }
    if (mode.current === "wait" && WAKE_RE.test(s)) {
      // 웰디가 제 이름이 든 문장을 말하는 중이면, 들린 말이 그 문장과 같을 때만 웰디 목소리로 친다
      const busy = echoUntil.current === Number.MAX_SAFE_INTEGER && speaking.current;
      if (Date.now() < echoUntil.current && !(busy && !isEcho(s, sayingNow.current))) {
        note("웰디 목소리라 부름으로 안 침");
        return;
      }
      note(`부름 들음 → 멈추고 듣기 "${s.slice(-16)}"`);
      bargeIn();
    }
  };

  // 대화가 닫히면(문제 풀기·대답 뒤 듣기 끔·인사 등) 마이크 정리
  useEffect(() => {
    if (phase === "closed" && mode.current !== "user" && stream.current) toIdle();
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const listen = () => {
    stopTimers();
    if (ANDROID && !noVoice) return voice();
    setPhase("ready");
    input.current?.focus();
  };

  /** 말 하나가 끝났을 때 */
  const onSpoken = () => {
    speaking.current = false;
    if (echoUntil.current === Number.MAX_SAFE_INTEGER) echoUntil.current = Date.now() + 1500;
    const then = afterSpeak.current;
    afterSpeak.current = null;
    if (then) return then();
    afterAnswer();
  };

  /** 다음 문장을 말한다. 다 말했으면 마지막 할 일 (대답을 아직 받는 중이면 기다린다) */
  const pump = () => {
    if (silent.current) return;
    const next = queue.current.shift();
    if (next) {
      waiting.current = false;
      say(next, pump);
      return;
    }
    if (!ended.current) {
      waiting.current = true;
      return;
    }
    waiting.current = false;
    const fin = finalThen.current;
    finalThen.current = null;
    if (fin) fin();
    else afterAnswer();
  };

  /** 받은 글자에서 끝난 문장을 꺼내 말할 차례에 넣는다 */
  const takeSentences = (flush: boolean) => {
    let m: RegExpExecArray | null;
    while ((m = SENT_RE.exec(pending.current))) {
      const one = m[0].trim();
      pending.current = pending.current.slice(m[0].length);
      if (one) queue.current.push(one);
    }
    if (flush && pending.current.trim()) {
      queue.current.push(pending.current.trim());
      pending.current = "";
    }
    if (waiting.current && queue.current.length) pump();
  };

  /** 지금 하는 말과 남은 문장을 멈춘다 (대답 글자는 계속 받는다) */
  const hush = () => {
    Speech.stop();
    if (echoUntil.current === Number.MAX_SAFE_INTEGER) echoUntil.current = Date.now() + 1500;
    afterSpeak.current = null;
    silent.current = true;
    speaking.current = false;
    queue.current = [];
    waiting.current = false;
    finalThen.current = null;
  };

  /** 대답을 다 말한 뒤: 이어 듣기가 켜져 있으면 8초 동안 기다린다 */
  const afterAnswer = () => {
    if (!follow) {
      setPhase("closed");
      Keyboard.dismiss();
      return;
    }
    if (ANDROID && !noVoice) return voice(true); // 음성 입력 창을 다시 연다 (말이 없으면 창이 알아서 닫힘)
    setPhase("follow");
    input.current?.focus();
    let s = FOLLOW_S;
    setCountdown(s);
    if (tick.current) clearInterval(tick.current);
    tick.current = setInterval(() => {
      s -= 1;
      setCountdown(s);
      if (s <= 0) {
        stopTimers();
        if (!textRef.current.trim()) {
          setPhase("closed");
          Keyboard.dismiss();
        }
      }
    }, 1000);
  };

  const history = (): TutorTurn[] => {
    const out: TutorTurn[] = [];
    for (let i = 0; i < msgs.length - 1; i++) {
      const a = msgs[i + 1];
      if (msgs[i].who === "me" && a.who === "buddy" && a.res?.reply) out.push({ q: msgs[i].text, a: a.res.reply });
    }
    return out.slice(-5);
  };

  /** 바로 전 웰디 대답의 확인된 교재 쪽 ("그 페이지 펼쳐줘"). 더 앞 대화로 거슬러 가지 않는다.
   *  이 화면에서 아직 대답이 없으면 null (서버가 30분 안의 마지막 대화를 본다) */
  const lastPages = (): number[] | null => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const r = msgs[i].res;
      if (msgs[i].who !== "buddy" || !r) continue;
      const out = [...(r.open ? [r.open.page] : []), ...r.pages.map((p) => p.page), ...(r.quiz?.page ? [r.quiz.page] : [])];
      return [...new Set(out)];
    }
    return null;
  };

  /** 교재가 여러 권일 때 이어서 물을 교재: 바로 전 대답의 교재, 없으면 보던 교재 */
  const lastBook = (): string | null => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const r = msgs[i].res;
      if (msgs[i].who === "buddy" && r?.book_id) return r.book_id;
    }
    return params.book ?? null;
  };

  const replyText = (r: TutorReply) => r.reply || t(r.key ?? "tutor_aiFailed", { ...examplePages, ...r.params });

  const send = async (raw: string) => {
    stopTimers();
    dictating.current = false;
    const q = raw.replace(END_RE, "").trim();
    setText("");
    textRef.current = "";
    if (!q) return;
    push({ who: "me", text: q });
    if (CLOSE_RE.test(q)) {
      // 끝인사: 이번 대화에서 물어본 것을 한 줄로 정리해 말하고 기록에 남긴다
      const qs = asked.current;
      const bye = qs.length
        ? t("tutor_byeSum", {
            n: qs.length,
            list: qs
              .slice(-3)
              .map((x) => (x.length > 18 ? `${x.slice(0, 18)}…` : x))
              .join(", "),
          })
        : t("tutor_bye");
      asked.current = [];
      push({ who: "buddy", text: bye });
      Keyboard.dismiss();
      silent.current = false;
      say(bye, () => setPhase("closed"));
      return;
    }
    const slow = SLOW_RE.test(q);
    const fast = !slow && FAST_RE.test(q);
    if (slow || fast || REPEAT_RE.test(q)) {
      // "천천히" / "원래대로" / "다시 말해줘": 서버에 묻지 않고 방금 대답을 다시 말한다
      const r = slow ? SLOW_RATE : fast ? 1.0 : rate;
      if (slow || fast) {
        setRate(r);
        AsyncStorage.setItem(RATE_KEY, slow ? "slow" : "normal");
      }
      const prev = [...msgs].reverse().find((m) => m.who === "buddy" && (m.res || m.quiz));
      const again = prev ? (prev.quiz ? `${prev.text} ${quizText(prev.quiz, lang)}` : prev.text) : "";
      const head = slow ? t("tutor_slowOk") : fast ? t("tutor_fastOk") : "";
      const line = again ? `${head} ${again}`.trim() : head || t("tutor_noRepeat");
      Keyboard.dismiss();
      silent.current = false;
      say(line, prev?.quiz ? () => setPhase("closed") : undefined);
      return;
    }
    if (user?.role === "student" && (ATTEND_RE.test(q) || attendWait.current)) {
      // 출석: 번호까지 같이 말했으면 바로, 아니면 번호를 물어본다 (한 번만 기다림)
      const code = spokenCode(q);
      const waited = attendWait.current;
      attendWait.current = false;
      Keyboard.dismiss();
      silent.current = false;
      const reply = (s: string) => {
        push({ who: "buddy", text: s });
        say(s);
      };
      if (code) {
        try {
          const r = await checkAttend(code, "voice");
          const what = t(`at_s_${r.status}`);
          reply(r.already ? t("at_already", { status: what }) : r.status === "late" ? t("at_wLate") : t("at_wDone"));
        } catch (e) {
          reply(t(attendErrorKey(e).key as "error_network", { n: 10 }));
        }
        return;
      }
      if (waited && !ATTEND_RE.test(q)) {
        reply(t("at_wNoCode"));
        return;
      }
      const me = await getAttendMe().catch(() => null);
      if (!me?.on) reply(t("at_off"));
      else if (!me.open) reply(t("at_noneNow"));
      else if (me.open.mine) reply(t("at_already", { status: t(`at_s_${me.open.mine}`) }));
      else {
        attendWait.current = true;
        reply(t("at_wAsk"));
      }
      return;
    }
    const lastGo = [...msgs].reverse().find((m) => m.who === "buddy" && m.res)?.res?.go;
    if (lastGo && (GO_RE.test(q) || GUIDE_RE.test(q))) {
      // 방금 대답한 화면으로 바로 간다 ("안내"를 말하면 도착해서 말풍선 안내까지)
      const tour = !!lastGo.tour && GUIDE_RE.test(q);
      const line = t(tour ? "tutor_goingGuide" : "tutor_goingNow");
      push({ who: "buddy", text: line });
      Keyboard.dismiss();
      silent.current = false;
      say(line);
      setTimeout(() => goScreen(lastGo, tour), 1400);
      return;
    }
    asked.current = [...asked.current, q];
    Speech.stop();
    speaking.current = false;
    afterSpeak.current = null;
    Keyboard.dismiss();
    setPhase("thinking");
    silent.current = false;
    queue.current = [];
    pending.current = "";
    ended.current = false;
    waiting.current = false;
    finalThen.current = null;
    let live: number | null = null; // 흘려 받는 중인 웰디 말풍선
    let streamed = "";
    try {
      const r = await askTutorStream(q, lang, history(), ctxPage, lastPages(), (ev) => {
        if (ev.t === "status") {
          setMaking(ev.key === "tutor_making");
          return;
        }
        streamed += ev.text;
        if (live === null) live = push({ who: "buddy", text: streamed });
        else {
          const n = live;
          const now = streamed;
          setMsgs((cur) => cur.map((x) => (x.n === n ? { ...x, text: now } : x)));
          setTimeout(() => list.current?.scrollToEnd({ animated: true }), 30);
        }
        if (silent.current) return;
        pending.current += ev.text;
        takeSentences(false);
        if (!speaking.current && queue.current.length) pump(); // 첫 문장이 오면 바로 말하기 시작
      }, seen.current, undefined, lastBook());
      setMaking(false);
      if (r.left !== null) setLeft(r.left);
      const s = replyText(r);
      if (live !== null) {
        // 흘려 받은 대답: 남은 글자를 말하고, 문제가 있으면 문제도 읽는다
        const n = live;
        setMsgs((cur) => cur.map((x) => (x.n === n ? { ...x, text: s, res: r, quiz: r.quiz ?? undefined } : x)));
        ended.current = true;
        if (silent.current) return;
        takeSentences(true);
        if (r.open && r.book_id) {
          // "그 페이지 보여줘" 를 AI 가 알아들었으면: 다 말한 뒤 이어 듣기 대신 교재를 연다
          const bookId = r.book_id;
          const page = r.open.page;
          finalThen.current = () => openBook(bookId, page);
        } else if (r.quiz) {
          queue.current.push(quizText(r.quiz, lang));
          finalThen.current = () => setPhase("closed"); // 문제는 보기를 누르는 동안 기다린다
        }
        if (waiting.current || !speaking.current) pump();
        return;
      }
      ended.current = true;
      push({ who: "buddy", text: s, res: r, quiz: r.quiz ?? undefined });
      const spoken = r.quiz ? `${s} ${quizText(r.quiz, lang)}` : s;
      if (r.open && r.book_id) {
        // "3장 보여줘", "그 페이지 펼쳐줘" → 말하고 바로 교재를 연다 (이어 듣기 안 함)
        const bookId = r.book_id;
        const page = r.open.page;
        say(s, () => openBook(bookId, page));
      } else if (silent.current) {
        // "웰디야"로 멈췄으면 말하지 않는다 (글자로만)
      } else if (r.quiz) {
        say(spoken, () => setPhase("closed")); // 문제는 보기를 누르는 동안 기다린다
      } else {
        say(spoken);
      }
    } catch (e) {
      setMaking(false);
      ended.current = true;
      const s = textbookError(t, e);
      if (live !== null && streamed.trim()) {
        if (!silent.current) {
          takeSentences(true);
          if (waiting.current || !speaking.current) pump();
        }
        return; // 받은 데까지 보여 준다
      }
      push({ who: "buddy", text: s });
      if (!silent.current) say(s);
    }
  };

  const onChange = (v: string) => {
    if (phase === "speaking") {
      // 웰디가 말하는 중에 말하기 시작하면 웰디 목소리를 멈춘다 (받아쓰기에 섞이지 않게)
      hush();
    }
    const added = v.length - textRef.current.length;
    if (added >= 2) dictating.current = true; // 받아쓰기는 낱말째 들어온다
    textRef.current = v;
    setText(v);
    if (tick.current) {
      clearInterval(tick.current);
      tick.current = null;
      setCountdown(0);
    }
    if (phase !== "ready" && phase !== "thinking") setPhase("ready");
    if (quiet.current) clearTimeout(quiet.current);
    if (!v.trim()) return;
    if (END_RE.test(v) && v.replace(END_RE, "").trim()) {
      send(v);
      return;
    }
    if (auto && dictating.current) quiet.current = setTimeout(() => send(textRef.current), QUIET_MS);
  };

  /** 캐릭터 누르기: 말하는 중이면 멈추고, 쓴 말이 있으면 바로 보내고, 아니면 듣기 시작 */
  const tapBuddy = () => {
    if (phase === "speaking") {
      hush();
      listen();
      return;
    }
    if (phase === "thinking") return;
    if (text.trim()) send(text);
    else listen();
  };

  const toggle = (key: string, v: boolean, set: (b: boolean) => void) => {
    set(v);
    AsyncStorage.setItem(key, v ? "on" : "off");
  };

  const pick = async (m: Msg, choice: number | string) => {
    if (!m.quiz || m.quiz.result) return;
    hush();
    try {
      const r = await answerTutorQuiz(m.quiz.id, choice, lang);
      setMsgs((cur) => cur.map((x) => (x.n === m.n ? { ...x, quiz: r } : x)));
      const res = r.result!;
      const mine = lang !== "ko" && res.tr ? res.tr.explanation : res.explanation;
      const right = res.correct_choice ?? 0;
      const model = lang !== "ko" && res.tr?.model_answer ? res.tr.model_answer : res.model_answer;
      const head =
        r.kind === "word"
          ? res.correct === null
            ? t("dq_pending")
            : res.correct
              ? t("dq_right")
              : t("tutor_wordWrong", { answer: model })
          : res.correct
            ? t("dq_right")
            : t("dq_wrong", { answer: r.kind === "ox" ? OX[right] : `${MARK[right]} ${choicesOf(r, lang)[right] ?? ""}` });
      silent.current = false;
      say(`${head} ${res.feedback || mine}`.trim());
    } catch (e) {
      say(textbookError(t, e));
    }
  };

  /** 웰디가 만든 문제·은행 문제가 이상하면 신고 (웰디가 만든 문제는 바로 숨김) */
  const reportQuiz = async (m: Msg) => {
    if (!m.quiz || m.quizReported) return;
    try {
      await reportQuestion(m.quiz.id, "");
      setMsgs((cur) => cur.map((x) => (x.n === m.n ? { ...x, quizReported: true } : x)));
    } catch {
      // 신고가 안 되면 그대로 둔다
    }
  };

  const report = async (m: Msg) => {
    if (!m.res?.id || m.reported) return;
    try {
      await reportTutor(m.res.id);
      setMsgs((cur) => cur.map((x) => (x.n === m.n ? { ...x, reported: true } : x)));
    } catch {
      // 신고가 안 되면 그대로 둔다
    }
  };

  /** 말을 마친 뒤 교재 쪽 열기 (대화는 끝, 돌아오면 웰디를 눌러 다시 이야기) */
  const openBook = (bookId: string, page: number) => {
    stopTimers();
    setPhase("closed");
    seen.current = page;
    if (focused.current) router.push(`/book?id=${bookId}&page=${page}`);
  };

  const openPage = (bookId: string | null, page: number) => {
    if (!bookId) return;
    hush();
    seen.current = page;
    stopTimers();
    router.push(`/book?id=${bookId}&page=${page}`);
  };

  /** 앱 사용법 대답 아래 단추: 그 화면으로 (안내를 고르면 도착해서 바로 안내 시작) */
  const goScreen = (go: NonNullable<TutorReply["go"]>, tour: boolean) => {
    hush();
    stopTimers();
    if (tour && go.tour) requestTour(go.tour);
    if (router.canDismiss()) router.dismissAll();
    router.navigate(go.route as never);
  };

  latest.current = { send, voice };
  // 떠 있는 웰디의 말풍선을 눌러서 왔으면: 첫 인사가 끝나자마자 그 질문을 보낸다
  const askedOnce = useRef(false);
  useEffect(() => {
    const ask = typeof params.ask === "string" ? params.ask.trim() : "";
    if (!ask || askedOnce.current) return;
    askedOnce.current = true;
    afterSpeak.current = () => latest.current.send(ask.slice(0, 200));
  }, [params.ask]);

  const status =
    phase === "thinking"
      ? t(making ? "tutor_making" : "tutor_thinking")
      : phase === "follow" && countdown > 0
        ? t("tutor_follow", { n: countdown })
        : phase === "closed"
          ? t("tutor_closed")
          : phase === "speaking"
            ? t("tutor_speaking")
            : hearing
              ? t(mic === "live" ? "fw_listening" : mic === "failed" ? "tutor_micFailed" : "tutor_micStarting")
              : t("tutor_listen");

  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={[styles.root, kb ? { paddingBottom: kb } : null]}>
      <Spot id="tutor.buddy" style={styles.top}>
        <StudyBuddy text={line} nonce={nonce} rate={rate} onPress={tapBuddy} onDone={onSpoken} hint={t("tutor_tapHint")} size={kb ? 56 : 72} />
      </Spot>

      <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {msgs.length === 0 && reviewUnits.length ? <ReviewChips units={reviewUnits} onPick={(q) => send(q)} /> : null}
        {msgs.length === 0 ? (
          <Spot id="tutor.examples">
            <Examples text={t("tutor_examples", examplePages)} onPick={(q) => send(q)} />
          </Spot>
        ) : null}
        {msgs.length === 0 ? (
          <Spot id="tutor.faq">
            <FaqBox role={user?.role ?? "student"} popular={popular} onPick={(q) => send(q)} />
          </Spot>
        ) : null}
        {msgs.map((m) =>
          m.who === "me" ? (
            <View key={m.n} style={styles.meRow}>
              <Text style={styles.meText}>{m.text}</Text>
            </View>
          ) : (
            <View key={m.n} style={styles.buddyBox}>
              <Text style={styles.buddyText}>{m.text}</Text>
              {m.res?.outside ? <Text style={styles.outside}>{t("tutor_outside")}</Text> : null}
              {m.res?.cached ? <Text style={styles.tag}>{t("tutor_cachedTag")}</Text> : null}
              {m.quiz ? (
                <QuizCard
                  item={m.quiz}
                  lang={lang}
                  made={!!m.res?.made}
                  reported={!!m.quizReported}
                  onPick={(c) => pick(m, c)}
                  onReport={() => reportQuiz(m)}
                />
              ) : null}
              <View style={styles.chipRow}>
                {(m.res?.pages ?? []).map((p) => (
                  <Pressable key={p.page} style={styles.chip} onPress={() => openPage(m.res!.book_id, p.page)}>
                    <Ionicons name="book-outline" size={13} color={colors.primary} />
                    <Text style={styles.chipText}>{m.res?.book_title && multiBook ? `${m.res.book_title} ` : ""}p.{p.printed}</Text>
                  </Pressable>
                ))}
                {m.res?.open ? (
                  <Pressable style={styles.chip} onPress={() => openPage(m.res!.book_id, m.res!.open!.page)}>
                    <Ionicons name="open-outline" size={13} color={colors.primary} />
                    <Text style={styles.chipText}>{t("tutor_openBtn", { page: m.res.open.printed })}</Text>
                  </Pressable>
                ) : null}
                {m.res?.go ? (
                  <Pressable style={[styles.chip, styles.goChip]} onPress={() => goScreen(m.res!.go!, false)} accessibilityRole="button">
                    <Ionicons name="arrow-forward-circle-outline" size={14} color="#fff" />
                    <Text style={[styles.chipText, { color: "#fff" }]}>{t("tutor_goScreen")}</Text>
                  </Pressable>
                ) : null}
                {m.res?.go?.tour ? (
                  <Pressable style={styles.chip} onPress={() => goScreen(m.res!.go!, true)} accessibilityRole="button">
                    <Ionicons name="sparkles-outline" size={13} color={colors.primary} />
                    <Text style={styles.chipText}>{t("tutor_goGuide")}</Text>
                  </Pressable>
                ) : null}
                {m.res?.reply && m.res.id ? (
                  <Pressable style={styles.flag} onPress={() => report(m)} hitSlop={8} disabled={m.reported}>
                    <Ionicons name={m.reported ? "flag" : "flag-outline"} size={13} color={m.reported ? colors.warning : colors.faint} />
                    <Text style={[styles.flagText, m.reported && { color: colors.warning }]}>
                      {m.reported ? t("tutor_reported") : t("tutor_report")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ),
        )}
        {phase === "thinking" ? <ActivityIndicator color={colors.primary} style={{ alignSelf: "flex-start" }} /> : null}
        {msgs.length >= 2 && phase !== "thinking" ? (
          <ShareSave label={t("sh_tutorTitle")} cacheKey={String(msgs.length)} doc={() => tutorDoc(msgs, t)} />
        ) : null}
      </ScrollView>

      <View style={styles.bottom}>
        {diagOn && ANDROID ? <MicDiag /> : null}
        <View style={styles.statusRow}>
          <Text style={[styles.status, phase === "follow" && { color: colors.primaryText }]} numberOfLines={1}>
            {status}
          </Text>
          {left !== null && left <= 10 ? <Text style={styles.small}>{t("tutor_left", { n: left })}</Text> : null}
        </View>
        <Spot id="tutor.input" style={styles.inputRow}>
          <TextInput
            ref={input}
            value={text}
            onChangeText={onChange}
            placeholder={t("tutor_ph")}
            placeholderTextColor={colors.faint}
            style={styles.input}
            multiline
            autoFocus={!ANDROID || noVoice}
            editable={phase !== "thinking"}
            onFocus={() => {
              if (mode.current === "user") {
                // 손으로 치려면 받아쓰기를 멈춘다
                endTurnTick();
                mode.current = "wait";
                setHearing(false);
              }
              if (phase === "closed") setPhase("ready");
            }}
          />
          {ANDROID && !noVoice && (!text.trim() || hearing) ? (
            <Pressable
              onPress={() => {
                if (hearing) {
                  // 듣는 중에 누르면 지금까지 말한 것으로 보냄 (말이 없으면 닫기)
                  if (textRef.current.trim()) userDone(textRef.current);
                  else quietClose();
                  return;
                }
                hush();
                voice();
              }}
              disabled={phase === "thinking"}
              style={({ pressed }) => [styles.micBtn, (pressed || phase === "thinking") && { opacity: 0.6 }]}
              accessibilityLabel={t("tutor_mic")}
            >
              <Ionicons name={hearing ? "stop" : "mic"} size={24} color={colors.onPrimary} />
            </Pressable>
          ) : null}
          {ANDROID && !noVoice && (!text.trim() || hearing) ? null : (
            <Pressable
              onPress={() => send(text)}
              disabled={!text.trim() || phase === "thinking"}
              style={[styles.sendBtn, (!text.trim() || phase === "thinking") && { opacity: 0.4 }]}
              accessibilityLabel={t("tutor_send")}
            >
              <Ionicons name="arrow-up" size={20} color={colors.onPrimary} />
            </Pressable>
          )}
        </Spot>
        <Spot id="tutor.toggles" style={styles.toggles}>
          {ANDROID && !noVoice ? null : (
            <Toggle label={t("tutor_autoSend")} on={auto} onPress={() => toggle(AUTO_KEY, !auto, setAuto)} />
          )}
          <Toggle label={t("tutor_followOn")} on={follow} onPress={() => toggle(FOLLOW_KEY, !follow, setFollow)} />
        </Spot>
        {kb ? null : (
          <Pressable onPress={() => setHowTo(!howTo)} hitSlop={8} style={styles.howTo}>
            <Ionicons name="information-circle-outline" size={15} color={colors.muted} />
            <Text style={styles.small}>{t("tutor_howTo")}</Text>
            <Ionicons name={howTo ? "chevron-up" : "chevron-down"} size={13} color={colors.muted} />
          </Pressable>
        )}
        {howTo && !kb ? (
          <>
            <Text style={styles.micHint}>{inline.current ? t("tutor_voiceTips") : ANDROID && !noVoice ? t("tutor_micHintAndroid") : t(noVoice ? "tutor_noVoice" : "tutor_micHint")}</Text>
            <Text style={styles.legend}>{t("tutor_legend")}</Text>
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

/** 설정에서 켠 사람만: 마이크 진단 (휴대폰 음성 인식이 보낸 신호). 눌러서 접기/펴기 */
function MicDiag() {
  const [lines, setLines] = useState<string[]>([...micLog()]);
  const [open, setOpen] = useState(true);
  useEffect(() => onMicLog(() => setLines([...micLog()])), []);
  return (
    <Pressable onPress={() => setOpen(!open)} style={styles.diag}>
      <Text style={styles.diagHead}>마이크 진단 {open ? "▲" : "▼"}</Text>
      {open ? <Text style={styles.diagText}>{lines.slice(-10).join("\n") || "-"}</Text> : null}
    </Pressable>
  );
}

const squeeze = (x: string) => x.toLowerCase().replace(/[\s.,!?'"‘’“”·~()…-]+/g, "");
const NAME_RE = /(헤이|해이|hey|hi)?\s*(웰\s?디|웰지|웰리|웰띠|웰드|weldy|welldy|wel\s?dee|wendy)(야|아)?/gi;
/** 들린 "웰디"가 웰디 자신의 목소리(지금 말하는 문장)인지.
 *  앱 사용법 대답처럼 문장에 "웰디"가 자주 들어가도, 사람이 "웰디야"·"헤이 웰디"라고 부르면 끊을 수 있게
 *  들린 이름 앞뒤 글자가 지금 문장에 그대로 있을 때만 웰디 목소리로 본다. */
function isEcho(heard: string, line: string) {
  const L = squeeze(line);
  if (!L) return false;
  for (const m of heard.matchAll(NAME_RE)) {
    const i = m.index ?? 0;
    const before = squeeze(heard.slice(Math.max(0, i - 8), i)).slice(-3);
    const after = squeeze(heard.slice(i + m[0].length, i + m[0].length + 8)).slice(0, 3);
    const name = squeeze(m[0]);
    // "웰디야"·"헤이 웰디"처럼 부르는 꼴이 지금 문장에 없으면 사람이 부른 것
    if ((m[1] || m[3]) && !L.includes(name)) return false;
    if (before.length >= 2 && L.includes(before + name)) continue;
    if (after.length >= 2 && L.includes(name + after)) continue;
    if (!before && !after && !m[1] && !m[3]) continue; // "웰디" 한 마디: 어느 쪽인지 몰라 웰디 목소리로
    if (before.length < 2 && after.length < 2 && L.includes(name)) continue;
    return false;
  }
  return true;
}

/** 처음 화면: "이렇게 말해 보세요" 예시를 누르면 바로 물어보는 단추로 (따옴표 안 글을 단추로) */
function Examples({ text, onPick }: { text: string; onPick: (q: string) => void }) {
  const qs = [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (!qs.length) return <Text style={styles.examples}>{text}</Text>;
  const head = text.slice(0, text.indexOf('"')).replace(/[:：\s]+$/, "");
  return (
    <View style={{ gap: space.sm }}>
      <Text style={styles.examplesHead}>{head}</Text>
      <View style={styles.exRow}>
        {qs.map((q) => (
          <Pressable key={q} onPress={() => onPick(q)} style={({ pressed }) => [styles.exChip, pressed && { opacity: 0.6 }]}>
            <Ionicons name="chatbubble-outline" size={14} color={colors.primary} />
            <Text style={styles.exText}>{q}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** 자주 묻는 질문: 많이 한 질문 위 3개 + 역할마다 앱 사용법 질문 3개. 오른쪽 위 '전체 보기'는 많이 한 질문 화면 */
function FaqBox({ role, popular, onPick }: { role: string; popular: string[]; onPick: (q: string) => void }) {
  const { t } = useTranslation();
  const fixed = t(`tutor_faq_${["teacher", "staff", "admin"].includes(role) ? role : "student"}`)
    .split("|")
    .map((x) => x.trim())
    .filter(Boolean);
  const qs = [...new Set([...popular, ...fixed])].slice(0, 6);
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[styles.examplesHead, { flex: 1 }]}>{t("tutor_faqHead")}</Text>
        <Pressable onPress={() => router.push("/popular-questions")} hitSlop={8} accessibilityRole="button">
          <Text style={styles.faqAll}>{t("tutor_faqAll")} ›</Text>
        </Pressable>
      </View>
      <View style={styles.exRow}>
        {qs.map((q, i) => (
          <Pressable key={q} onPress={() => onPick(q)} style={({ pressed }) => [styles.exChip, pressed && { opacity: 0.6 }]}>
            <Ionicons name={i < popular.length ? "trophy-outline" : "help-circle-outline"} size={14} color={colors.primary} />
            <Text style={styles.exText}>{q}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** 틀린 개념 복습: 시험에서 반이 많이 틀린 장 → "○○ 문제 내 줘" 추천 질문 */
function ReviewChips({ units, onPick }: { units: ReviewUnit[]; onPick: (q: string) => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.reviewBox}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Ionicons name="refresh-circle-outline" size={18} color={colors.warning} />
        <Text style={[styles.examplesHead, { color: colors.text, flex: 1 }]}>{t("tutor_rvHead")}</Text>
      </View>
      <View style={styles.exRow}>
        {units.map((u) => {
          const q = t("tutor_rvQuiz", { name: u.name });
          return (
            <Pressable key={u.key} onPress={() => onPick(q)} style={({ pressed }) => [styles.exChip, styles.reviewChip, pressed && { opacity: 0.6 }]}>
              <Ionicons name="help-circle-outline" size={14} color={colors.warning} />
              <Text style={styles.exText}>{q}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.small}>{t("tutor_rvHint")}</Text>
    </View>
  );
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.toggle, on && styles.toggleOn]} hitSlop={6}>
      <Ionicons name={on ? "checkbox" : "square-outline"} size={15} color={on ? colors.primary : colors.faint} />
      <Text style={[styles.toggleText, on && { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const questionOf = (q: DailyItem, lang: string) => (lang !== "ko" && q.tr ? q.tr.question : q.question);
const choicesOf = (q: DailyItem, lang: string) => (lang !== "ko" && q.tr?.choices?.length ? q.tr.choices : q.choices);
const quizText = (q: DailyItem, lang: string) => questionOf(q, lang);

function QuizCard({
  item,
  lang,
  made,
  reported,
  onPick,
  onReport,
}: {
  item: DailyItem;
  lang: string;
  made: boolean;
  reported: boolean;
  onPick: (c: number | string) => void;
  onReport: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [word, setWord] = useState("");
  const res = item.result;
  const choose = (c: number | string) => {
    if (busy || res) return;
    setBusy(true);
    onPick(c);
  };
  useEffect(() => {
    if (res) setBusy(false);
  }, [res]);
  const tone = (i: number) => {
    if (!res) return null;
    if (i === res.correct_choice) return styles.optRight;
    if (String(i) === res.answer) return styles.optWrong;
    return null;
  };
  const explanation = res ? (lang !== "ko" && res.tr ? res.tr.explanation : res.explanation) : "";
  const model = res ? (lang !== "ko" && res.tr?.model_answer ? res.tr.model_answer : res.model_answer) : "";
  const kindLabel = item.kind === "ox" ? t("dq_ox") : item.kind === "word" ? t("dq_word") : t("dq_mc");
  return (
    <View style={styles.quiz}>
      <Text style={styles.quizKind}>
        {kindLabel} · {t("tutor_practice")}
        {item.printed_page ? ` · ${t("dq_pageShort", { page: item.printed_page })}` : ""}
      </Text>
      {made ? <Text style={styles.tag}>{t("tutor_madeTag")}</Text> : null}
      <Text style={styles.quizQ}>{questionOf(item, lang)}</Text>
      {item.kind === "ox" ? (
        <View style={styles.oxRow}>
          {OX.map((o, i) => (
            <Pressable key={o} style={[styles.oxBtn, tone(i)]} onPress={() => choose(i)} disabled={!!res}>
              <Text style={styles.oxText}>{o}</Text>
            </Pressable>
          ))}
        </View>
      ) : item.kind === "word" ? (
        res ? (
          <Text style={styles.optText}>
            {t("dq_myAnswer")}: {res.answer}
          </Text>
        ) : (
          <View style={styles.wordRow}>
            <TextInput
              value={word}
              onChangeText={setWord}
              placeholder={t("dq_wordPh")}
              placeholderTextColor={colors.faint}
              style={styles.wordInput}
              onSubmitEditing={() => word.trim() && choose(word.trim())}
              returnKeyType="send"
            />
            <Pressable
              style={[styles.sendBtn, (!word.trim() || busy) && { opacity: 0.4 }]}
              onPress={() => word.trim() && choose(word.trim())}
              disabled={!word.trim() || busy}
              accessibilityLabel={t("dq_submit")}
            >
              <Ionicons name="arrow-up" size={20} color={colors.onPrimary} />
            </Pressable>
          </View>
        )
      ) : (
        choicesOf(item, lang).map((c, i) => (
          <Pressable key={i} style={[styles.opt, tone(i)]} onPress={() => choose(i)} disabled={!!res}>
            <Text style={styles.optText}>
              {MARK[i]} {c}
            </Text>
          </Pressable>
        ))
      )}
      {res ? (
        <Text
          style={[
            styles.quizRes,
            { color: res.correct === null ? colors.warning : res.correct ? colors.success : colors.danger },
          ]}
        >
          {res.correct === null ? t("dq_legendPending") : res.correct ? t("dq_right") : t("dq_legendWrong")}
          {item.kind === "word" && model ? ` · ${t("dq_modelAnswer")}: ${model}` : ""}
          {res.feedback ? ` · ${res.feedback}` : explanation ? ` · ${explanation}` : ""}
        </Text>
      ) : busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : null}
      <Pressable style={styles.flag} onPress={onReport} hitSlop={8} disabled={reported}>
        <Ionicons name={reported ? "flag" : "flag-outline"} size={13} color={reported ? colors.warning : colors.faint} />
        <Text style={[styles.flagText, reported && { color: colors.warning }]}>
          {reported ? t("dq_reported") : t("dq_report")}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xs, backgroundColor: colors.card },
  list: { padding: space.lg, gap: space.sm },
  examples: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  examplesHead: { color: colors.muted, fontSize: 14, fontWeight: "700" },
  faqAll: { color: colors.primaryText, fontSize: 13, fontWeight: "600" },
  exRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  exChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: space.md,
    paddingVertical: 8,
  },
  exText: { color: colors.text, fontSize: 14 },
  reviewBox: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.warning,
    backgroundColor: colors.warningDim,
    marginBottom: space.sm,
  },
  reviewChip: { borderColor: colors.warning },
  howTo: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
  meRow: { alignSelf: "flex-end", maxWidth: "85%", backgroundColor: colors.primaryDim, borderRadius: radius.md, borderBottomRightRadius: 2, padding: space.md },
  meText: { color: colors.text, fontSize: 15 },
  buddyBox: { alignSelf: "flex-start", maxWidth: "92%", backgroundColor: colors.cardAlt, borderRadius: radius.md, borderBottomLeftRadius: 2, padding: space.md, gap: space.sm },
  buddyText: { color: colors.text, fontSize: 15, lineHeight: 22 },
  outside: { color: colors.warning, fontSize: 13 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: colors.primary, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { color: colors.primaryText, fontSize: 13, fontWeight: "600" },
  goChip: { backgroundColor: colors.primary, borderColor: colors.primary },
  flag: { flexDirection: "row", alignItems: "center", gap: 3, marginLeft: "auto" },
  flagText: { color: colors.faint, fontSize: 13 },
  bottom: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card, paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.sm, gap: 6 },
  diag: { backgroundColor: "#F2F4F7", borderRadius: 6, padding: 6, marginBottom: 4 },
  diagHead: { fontSize: 11, color: colors.muted, fontWeight: "600" },
  diagText: { fontSize: 10, color: colors.text, fontFamily: Platform.OS === "android" ? "monospace" : "Menlo" },
  statusRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  status: { color: colors.muted, fontSize: 13, flex: 1 },
  small: { color: colors.muted, fontSize: 13 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  input: { flex: 1, color: colors.text, backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 10, fontSize: 16, maxHeight: 110 },
  micBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  micHint: { color: colors.faint, fontSize: 13 },
  toggles: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  toggle: { flexDirection: "row", alignItems: "center", gap: 4 },
  toggleOn: {},
  toggleText: { color: colors.muted, fontSize: 13 },
  legend: { color: colors.faint, fontSize: 13, lineHeight: 16 },
  quiz: { gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: space.sm },
  quizKind: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
  quizQ: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: "600" },
  oxRow: { flexDirection: "row", gap: space.md },
  oxBtn: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", backgroundColor: colors.card },
  oxText: { color: colors.text, fontSize: 26, fontWeight: "800" },
  opt: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: space.sm, backgroundColor: colors.card },
  optText: { color: colors.text, fontSize: 14 },
  optRight: { borderColor: colors.success, backgroundColor: colors.successDim },
  optWrong: { borderColor: colors.danger, backgroundColor: colors.dangerDim },
  quizRes: { fontSize: 13, lineHeight: 19 },
  tag: { color: colors.primaryText, fontSize: 13 },
  wordRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  wordInput: { flex: 1, color: colors.text, backgroundColor: colors.card, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: space.md, paddingVertical: 8, fontSize: 15 },
});
