/**
 * 떠 있는 웰디가 가끔 하는 말 (박사 승인 2026-12-05, 하루 최대 3번).
 * 화면이 바뀔 때 가끔 웰디 단추 옆에 말풍선 → 6초 뒤 저절로 사라짐, × 로 닫기, 누르면 그 질문으로 웰디 대화(또는 그 화면).
 * 같은 말은 이틀 안에 다시 안 함. 설정 › 웰디 사용법 안내에서 "가끔 / 자주 / 안 보기".
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

import type { Role } from "@/lib/api";

export const TIP_FREQ_KEY = "aiwep.weldyTipFreq"; // "some"(기본) | "often" | "off"
const LOG_KEY = "aiwep.weldyTipLog";
export type TipFreq = "some" | "often" | "off";
const RULE: Record<Exclude<TipFreq, "off">, { perDay: number; gapMs: number; chance: number }> = {
  some: { perDay: 3, gapMs: 3 * 60_000, chance: 0.5 }, // 예시 값
  often: { perDay: 8, gapMs: 60_000, chance: 0.8 },
};
const REPEAT_MS = 2 * 86400_000;

/** key: 말(i18n), ask: 누르면 웰디에게 물어볼 말(i18n), go: 누르면 갈 화면. paths: 이 화면에서만 (없으면 어디서나) */
export type Tip = { id: string; key: string; ask?: string; go?: string; paths?: string[]; roles?: Role[]; wake?: "on" | "off" };

export const TIPS: Tip[] = [
  { id: "call", key: "fwt_call", ask: "fwt_callAsk", wake: "on" },
  { id: "tap", key: "fwt_tap", ask: "fwt_callAsk", wake: "off" },
  { id: "any", key: "fwt_any", ask: "fwt_anyAsk" },
  { id: "shot", key: "fwt_shot", ask: "fwt_shotAsk", paths: ["/student/upload", "/teacher/upload"] },
  { id: "result", key: "fwt_result", ask: "fwt_resultAsk", paths: ["/result"] },
  { id: "theory", key: "fwt_theory", ask: "fwt_theoryAsk", paths: ["/student/theory", "/teacher/theory"] },
  { id: "daily", key: "fwt_daily", ask: "fwt_dailyAsk", paths: ["/daily"] },
  { id: "records", key: "fwt_records", ask: "fwt_recordsAsk", paths: ["/student/records", "/teacher/records", "/my-records"] },
  { id: "community", key: "fwt_community", paths: ["/student/community", "/teacher/community", "/staff/community", "/community"] },
  { id: "guide", key: "fwt_guide", roles: ["student"], paths: ["/student", "/student/theory", "/student/community", "/student/records"] },
  { id: "lessonVoice", key: "fwt_lessonVoice", go: "/lesson", roles: ["teacher", "admin"], paths: ["/teacher", "/teacher/theory"] },
];

type Log = { day: string; count: number; last: number; shown: Record<string, number> };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export async function getTipFreq(): Promise<TipFreq> {
  const v = await AsyncStorage.getItem(TIP_FREQ_KEY).catch(() => null);
  return v === "often" || v === "off" ? v : "some";
}
export const setTipFreq = (f: TipFreq) => AsyncStorage.setItem(TIP_FREQ_KEY, f).catch(() => null);

// 역할 홈("/student" 등)은 그 주소만, 나머지는 그 아래 주소까지
const HOMES = ["/student", "/teacher", "/staff", "/admin"];
const matches = (tip: Tip, path: string) => !tip.paths || tip.paths.some((p) => path === p || (!HOMES.includes(p) && path.startsWith(p + "/")));

/** 이 화면에서 지금 말할 것 (없으면 null). 말하기로 했으면 기록까지 해 둔다 */
export async function pickTip(path: string, role: Role | null, wakeOn: boolean, canWake: boolean): Promise<Tip | null> {
  const freq = await getTipFreq();
  if (freq === "off" || !role) return null;
  const rule = RULE[freq];
  let log: Log = { day: today(), count: 0, last: 0, shown: {} };
  try {
    const raw = await AsyncStorage.getItem(LOG_KEY);
    if (raw) log = { ...log, ...(JSON.parse(raw) as Log) };
  } catch {
    // 처음
  }
  if (log.day !== today()) log = { ...log, day: today(), count: 0 };
  const now = Date.now();
  const first = Object.keys(log.shown).length === 0; // 아직 한 번도 말 안 했으면 자기 소개부터 (확률 없이)
  if (!first && (log.count >= rule.perDay || now - log.last < rule.gapMs || Math.random() > rule.chance)) return null;
  const wake = canWake && wakeOn ? "on" : "off";
  const ok = TIPS.filter(
    (tp) => (!tp.roles || tp.roles.includes(role)) && (!tp.wake || tp.wake === wake) && now - (log.shown[tp.id] ?? 0) > REPEAT_MS && matches(tp, path),
  );
  if (!ok.length) return null;
  // 처음엔 부르는 법 소개, 그다음은 이 화면에 맞는 말을 먼저
  const intro = ok.find((tp) => tp.id === "call" || tp.id === "tap");
  const local = ok.filter((tp) => tp.paths);
  const tip = first && intro ? intro : local.length ? local[Math.floor(Math.random() * local.length)] : ok[Math.floor(Math.random() * ok.length)];
  log = { ...log, count: log.count + 1, last: now, shown: { ...log.shown, [tip.id]: now } };
  AsyncStorage.setItem(LOG_KEY, JSON.stringify(log)).catch(() => null);
  return tip;
}
