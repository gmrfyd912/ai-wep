/**
 * 웰디 사용법 안내 (박사 승인 2026-12-05).
 * 화면마다 웰디가 말풍선으로 단추·칸을 하나씩 노란 테두리로 짚어 준다.
 * - 처음 로그인하면 홈 안내, 그 뒤 탭·화면에 처음 들어갈 때 그 화면 안내가 저절로 나온다 (한 번 본 화면은 다시 안 나옴).
 * - 말풍선의 [그만 보기] → "이 화면만 그만" / "안내 모두 끄기". 화면 위 ? 단추 → 그 화면 안내 다시. 설정 › 웰디 사용법 안내.
 * - 본 안내는 서버(/guide)와 휴대폰 둘 다에 기억한다 (서버 표가 아직 없어도 휴대폰 기억으로 돈다).
 *
 * 화면 쪽에서 쓰는 것:
 *   useGuide("student.home", ready)  — 그 화면의 안내 이름 (ready 가 true 가 된 뒤에 저절로 시작)
 *   <Spot id="home.today">…</Spot>    — 말풍선이 짚을 칸 (안내 단계의 spot 과 같은 이름)
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Dimensions, type ScrollViewInstance, type ViewInstance } from "react-native";

import { getGuideState, markGuideSeen, resetGuides, setGuidesOff, type Role } from "@/lib/api";
import { TOURS, type GuideStep, type Tour } from "@/lib/guideTours";
import { useSession } from "@/state/session";

export type { GuideStep, Tour } from "@/lib/guideTours";
export { TOURS } from "@/lib/guideTours";

export type Rect = { x: number; y: number; w: number; h: number };

// ---------------- 짚을 칸 (Spot) ----------------

/** Screen(스크롤 화면)이 알려 주는 스크롤 상자: 짚을 칸이 화면 밖이면 거기까지 스크롤한다 */
export const GuideScrollContext = createContext<{ scroll: RefObject<ScrollViewInstance | null>; content: RefObject<ViewInstance | null> } | null>(null);

type SpotEntry = { node: ViewInstance; scroll?: RefObject<ScrollViewInstance | null>; content?: RefObject<ViewInstance | null> };
const spots = new Map<string, SpotEntry[]>();

/** 칸에 붙이는 ref. 같은 이름이 여러 개면(탭 화면이 살아 있는 경우) 마지막에 붙은 것을 쓴다 */
export function useSpotRef(id: string) {
  const sc = useContext(GuideScrollContext);
  const mine = useRef<SpotEntry | null>(null);
  const ref = useCallback(
    (node: ViewInstance | null) => {
      const list = spots.get(id) ?? [];
      if (mine.current) {
        const i = list.indexOf(mine.current);
        if (i >= 0) list.splice(i, 1);
        mine.current = null;
      }
      if (node) {
        mine.current = { node, scroll: sc?.scroll, content: sc?.content };
        list.push(mine.current);
      }
      spots.set(id, list);
    },
    [id, sc],
  );
  return ref;
}

/** 이 이름의 칸이 지금 화면 어딘가에 붙어 있는지 (안내 단계 수 세기) */
export function spotExists(id: string) {
  return (spots.get(id)?.length ?? 0) > 0;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function windowRect(node: ViewInstance): Promise<Rect | null> {
  return new Promise((resolve) => {
    try {
      node.measureInWindow((x: number, y: number, w: number, h: number) => resolve(w > 0 && h > 0 ? { x, y, w, h } : null));
    } catch {
      resolve(null);
    }
  });
}

/** 칸을 찾아(필요하면 스크롤해서) 화면 위치를 돌려준다. 없으면 null (그 단계는 건너뜀) */
export async function locateSpot(id: string, waitMs = 1200): Promise<Rect | null> {
  const W = Dimensions.get("window").width;
  let e: SpotEntry | undefined;
  let first: Rect | null = null;
  for (let waited = 0; ; waited += 150) {
    // 같은 이름이 여럿이면(뒤에 숨은 탭 화면) 지금 보이는 것을 고른다
    const list = [...(spots.get(id) ?? [])].reverse();
    for (const c of list) {
      const r = await windowRect(c.node);
      if (r && r.x > -10 && r.x < W) {
        e = c;
        first = r;
        break;
      }
    }
    if (e || waited >= waitMs) break;
    await wait(150);
  }
  if (!e) return null;
  const { node, scroll, content } = e;
  if (scroll?.current && content?.current) {
    const H = Dimensions.get("window").height;
    // 화면 위쪽 1/4 ~ 아래쪽 탭 띠 위 사이에 이미 다 보이면 그대로 둔다
    if (!first || first.y < 90 || first.y + Math.min(first.h, H * 0.45) > H - 140) {
      const y = await new Promise<number | null>((resolve) => {
        try {
          node.measureLayout(content.current as never, (_x: number, yy: number) => resolve(yy), () => resolve(null));
        } catch {
          resolve(null);
        }
      });
      if (y != null) {
        scroll.current.scrollTo({ y: Math.max(0, y - 110), animated: true });
        await wait(420);
      }
    }
  }
  return windowRect(node);
}

// ---------------- 기억 (본 안내·끄기) ----------------

const LOCAL_KEY = (uid: string) => `aiwep.guide.${uid}`;
/** rs: 관리자가 "모든 사람 본 표시 지우기"를 한 때 (이 휴대폰이 이미 반영한 것) */
type Mem = { seen: Record<string, number>; off: boolean; rs?: string | null };
/** 관리자가 "안내 저절로 띄우기"를 끄면 false (? 단추·설정에서만 나옴) */
let globalOn = true;
let uid: string | null = null;
let role: Role | null = null;
let mem: Mem = { seen: {}, off: false };
let loaded = false;

const saveLocal = () => {
  if (uid) AsyncStorage.setItem(LOCAL_KEY(uid), JSON.stringify(mem)).catch(() => null);
};

/** 로그인한 사람이 바뀌면 다시 읽는다 (휴대폰 기억 먼저, 서버 기억과 합침) */
export async function loadGuides(userId: string | null, userRole: Role | null) {
  if (userId === uid && loaded) return;
  uid = userId;
  role = userRole;
  loaded = false;
  mem = { seen: {}, off: false };
  stopTour(null);
  if (!userId) return;
  try {
    const raw = await AsyncStorage.getItem(LOCAL_KEY(userId));
    if (raw) {
      const m = JSON.parse(raw) as Partial<Mem>;
      mem = { seen: m.seen ?? {}, off: !!m.off, rs: m.rs ?? null };
    }
  } catch {
    // 휴대폰 기억이 없거나 깨졌으면 처음부터
  }
  try {
    const s = await getGuideState();
    if (s.ok && userId === uid) {
      // 둘 중 더 많이 본 쪽을 쓴다. 끄기는 서버 값이 이긴다 (다른 기기에서 켜고 끈 것)
      // 관리자가 본 표시를 지웠으면 이 휴대폰 기억도 지운다 (한 번만)
      const wiped = !!s.reset_at && s.reset_at !== mem.rs;
      const seen = wiped ? {} : { ...mem.seen };
      for (const [k, v] of Object.entries(s.seen)) seen[k] = Math.max(seen[k] ?? 0, v);
      mem = { seen, off: s.off, rs: s.reset_at ?? mem.rs ?? null };
      globalOn = s.global_on !== false;
      saveLocal();
    }
  } catch {
    // 서버가 잠들어 있거나 표가 없으면 휴대폰 기억만
  }
  if (userId === uid) {
    loaded = true;
    emit();
  }
}

export const guidesOff = () => mem.off;
export const isSeen = (t: Tour) => (mem.seen[t.id] ?? 0) >= t.ver;
export const toursFor = (r: Role | null) => TOURS.filter((t) => r && t.roles.includes(r));

function markSeen(t: Tour, done = false) {
  mem = { ...mem, seen: { ...mem.seen, [t.id]: t.ver } };
  saveLocal();
  markGuideSeen(t.id, t.ver, done)
    .then((r) => {
      // 홈·탭 5개 안내를 끝까지 다 보면 '웰디의 조선소' 보상 (서버가 한 번만 줌)
      if (r?.reward) {
        reward = r.reward;
        emit();
      }
    })
    .catch(() => null);
}

// ---------------- 안내 다 보기 보상 (박사 승인 2026-12-05) ----------------
let reward: Record<string, number> | null = null;
export function useGuideReward() {
  return useSyncExternalStore(subscribeGuide, () => reward);
}
export function clearGuideReward() {
  reward = null;
  emit();
}

export async function setAllOff(off: boolean) {
  mem = { ...mem, off };
  saveLocal();
  if (off) stopTour(null);
  emit();
  await setGuidesOff(off).catch(() => null);
}

/** 처음부터 다시 보기 (ids 없으면 모두). 안내도 다시 켠다 */
export async function resetSeen(ids: string[] = []) {
  const seen = { ...mem.seen };
  if (ids.length) ids.forEach((i) => delete seen[i]);
  mem = { seen: ids.length ? seen : {}, off: false, rs: mem.rs };
  saveLocal();
  emit();
  await resetGuides(ids).catch(() => null);
}

// ---------------- 소리로 읽어 주기 (박사 요청 2026-12-05, 기본 켜짐) ----------------

const VOICE_KEY = "aiwep.guideVoice"; // "off" 이면 소리 없이 글만
let voiceOn = true;
AsyncStorage.getItem(VOICE_KEY)
  .then((v) => {
    voiceOn = v !== "off";
    emit();
  })
  .catch(() => null);
export function setGuideVoice(on: boolean) {
  voiceOn = on;
  AsyncStorage.setItem(VOICE_KEY, on ? "on" : "off").catch(() => null);
  emit();
}
export function useGuideVoice() {
  return useSyncExternalStore(subscribeGuide, () => voiceOn);
}

// ---------------- 지금 보여 주는 안내 ----------------

/** steps: 이번에 보여 줄 단계 (새 기능만 다시 안내면 새 단계만). fresh: "새로 생겼어요!" 안내인지 */
export type Active = { tour: Tour; steps: GuideStep[]; step: number; dir: 1 | -1; fresh: boolean };
let active: Active | null = null;
let current: string | null = null; // 지금 보고 있는 화면의 안내 이름 (? 단추용)
let pendingForce: string | null = null; // 설정에서 골라서 그 화면으로 가는 중이면 그 안내 이름
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function subscribeGuide(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
export const activeGuide = () => active;
export const currentGuide = () => current;

/** full: 처음부터 모두 (설정에서 고르거나 ? 단추). 아니면 예전에 본 사람에게는 그 뒤에 생긴 단계만 */
export function startTour(id: string, full = false) {
  const tour = TOURS.find((t) => t.id === id);
  if (!tour) return;
  const was = mem.seen[tour.id] ?? 0;
  const fresh = !full && was > 0 && was < tour.ver ? tour.steps.filter((s) => (s.since ?? 1) > was) : [];
  const steps = fresh.length ? [{ key: "gd_newIntro" }, ...fresh] : tour.steps;
  active = { tour, steps, step: 0, dir: 1, fresh: fresh.length > 0 };
  emit();
}

export function goStep(delta: 1 | -1) {
  if (!active) return;
  const n = active.step + delta;
  if (n < 0) return;
  if (n >= active.steps.length) {
    finishTour();
    return;
  }
  active = { ...active, step: n, dir: delta };
  emit();
}

/** 끝까지 봤다 (또는 "직접 눌러 보기"를 했다) */
export function finishTour() {
  if (active) markSeen(active.tour, true);
  active = null;
  emit();
}

/** 그만 보기. "screen" = 이 화면 안내만 본 것으로, "all" = 안내 모두 끄기, null = 기억 없이 닫기(다른 화면으로 감) */
export function stopTour(mode: "screen" | "all" | null) {
  const a = active;
  active = null;
  if (a && mode) markSeen(a.tour);
  if (mode === "all") {
    setAllOff(true).catch(() => null);
    return;
  }
  emit();
}

/** 설정의 "골라 보기": 그 화면으로 간 뒤 바로 시작 */
export function requestTour(id: string) {
  pendingForce = id;
}

/** 화면의 ? 단추: 지금 화면 안내를 처음부터 */
export function replayCurrent() {
  if (current) startTour(current, true);
}

/** 그 화면이 보이는 동안 안내 이름을 알리고, 처음이면 저절로 시작한다 */
export function useGuide(id: string, ready = true) {
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      current = id;
      setFocused(true);
      emit();
      return () => {
        if (current === id) current = null;
        if (active?.tour.id === id) {
          // "직접 눌러 보세요" 단계에서 눌러서 넘어간 것이면 끝까지 본 것, 아니면 닫기만 (다음에 다시 나옴)
          if (active.steps[active.step]?.until) finishTour();
          else stopTour(null);
        }
        setFocused(false);
        emit();
      };
    }, [id]),
  );
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeGuide(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    if (!focused || !ready || !loaded) return;
    const tour = TOURS.find((t) => t.id === id);
    if (!tour || !role || !tour.roles.includes(role)) return;
    const forced = pendingForce === id;
    if (!forced && (mem.off || !globalOn || isSeen(tour) || active || tour.auto === false)) return;
    const timer = setTimeout(() => {
      if (current !== id) return;
      const full = pendingForce === id;
      if (full) pendingForce = null;
      else if (active || mem.off || !globalOn || isSeen(tour)) return;
      startTour(id, full);
    }, 700);
    return () => clearTimeout(timer);
  }, [focused, ready, id, tick]);
}

/** 화면 위 ? 단추를 보일지 (지금 화면에 안내가 있으면).
 *  ⚠ 모듈 변수는 useSyncExternalStore 로만 읽는다 (React Compiler 가 렌더 안의 계산을 기억해 두므로) */
export function useCurrentGuide() {
  const key = useSyncExternalStore(subscribeGuide, () => (current && role ? `${current}|${role}` : ""));
  if (!key) return null;
  const [id, r] = key.split("|");
  const t = TOURS.find((x) => x.id === id);
  return t && t.roles.includes(r as Role) ? t : null;
}

/** 본 안내·끄기 기억 (바뀔 때마다 새 객체) */
export function useGuideMem() {
  return useSyncExternalStore(subscribeGuide, () => mem);
}

/** 안내 중이거나, 지금 화면의 안내가 곧 저절로 나올 참이면 true (떠 있는 웰디가 이때는 말하지 않음) */
export function guideBusy() {
  if (active) return true;
  if (!current || mem.off || !globalOn || !loaded) return !loaded;
  const t = TOURS.find((x) => x.id === current);
  return !!t && !!role && t.roles.includes(role) && !isSeen(t) && t.auto !== false;
}

/** 역할마다 따로인 화면 안내: useRoleGuide("daily") → 교육생은 "student.daily", 교사는 "teacher.daily" */
export function useRoleGuide(name: string, ready = true) {
  const { user } = useSession();
  useGuide(`${user?.role ?? "student"}.${name}`, ready);
}
