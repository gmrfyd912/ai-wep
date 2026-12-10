import AsyncStorage from "@react-native-async-storage/async-storage";

import { cleanupAfterLogout } from "@/lib/api";

/**
 * 로그아웃 뒤 서버 정리 줄 (박사 2026-12-10).
 * 로그아웃은 휴대폰에서 바로 끝내고, 서버에 알리는 일(알림 주소 지우기·로그인 끊기)은 여기 넣어 뒤에서 한다.
 * 서버가 잠들어 있거나 인터넷이 약하면 휴대폰에 남겨 두었다가 앱을 다시 열 때 다시 한다.
 */
const KEY = "aiwep.pendingLogout";
type Item = { t: string; p: string | null; at: number };
const KEEP_DAYS = 30; // 서버 로그인도 그쯤이면 쓸모없으니 버린다

async function read(): Promise<Item[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export async function queueLogout(authToken: string, pushToken: string | null): Promise<void> {
  const list = await read();
  list.push({ t: authToken, p: pushToken, at: Date.now() });
  await AsyncStorage.setItem(KEY, JSON.stringify(list.slice(-5))).catch(() => null);
}

let running: Promise<void> | null = null;

/** 남은 정리를 서버에 보낸다 (한 번에 하나만 돈다) */
export function flushLogouts(): Promise<void> {
  if (running) return running;
  running = (async () => {
    const list = await read();
    if (!list.length) return;
    const left: Item[] = [];
    for (const it of list) {
      if (Date.now() - it.at > KEEP_DAYS * 86400_000) continue;
      if (!(await cleanupAfterLogout(it.t, it.p))) left.push(it);
    }
    // 도는 동안 새로 들어온 것은 지우지 않는다
    const now = await read();
    const done = new Set(list.filter((x) => !left.includes(x)).map((x) => x.t));
    const old = new Set(list.map((x) => x.t));
    const keep = [...left, ...now.filter((x) => !old.has(x.t))].filter((x) => !done.has(x.t));
    if (keep.length) await AsyncStorage.setItem(KEY, JSON.stringify(keep)).catch(() => null);
    else await AsyncStorage.removeItem(KEY).catch(() => null);
  })().finally(() => {
    running = null;
  });
  return running;
}
