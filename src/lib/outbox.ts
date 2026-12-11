/** 보낼 사진함 (약한 와이파이 대비, 박사 승인 2026-12-06).
 *
 * 실습장에서 인터넷이 약하거나 끊겨 사진을 못 보냈으면, 사진(앞·이면)과 입력값을 휴대폰에 보관했다가
 * 연결되면 한 장씩 순서대로 자동으로 올린다. 앱이 켜져 있을 때만 올린다 (앱을 다시 열면 바로).
 * - 설치 앱: 사진은 앱 문서 폴더(outbox/)에 복사해 둔다 (시스템이 지우지 않는 곳). 목록은 AsyncStorage.
 * - 웹(아이폰): 사진은 브라우저 저장소(IndexedDB)에. 그 페이지가 열려 있을 때만 올라가고, 브라우저 기록을 지우면 사라진다.
 * - 같은 사진이 두 번 기록되지 않게, 처음 보낼 때 쓴 번호(job id)를 그대로 다시 쓴다 (서버가 같은 번호면 이미 만든 결과를 돌려줌).
 * - 사람마다 따로 보관한다 (같은 휴대폰에서 다른 사람이 로그인해도 남의 사진을 내 이름으로 올리지 않게).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { analyzePhoto, saveTiming, isConnectionError, NetworkError, wakeServer } from "@/lib/api";
import { isOnline } from "@/lib/netStatus";

export type OutboxInfo = {
  process: string;
  position: string;
  material: string;
  work_type: "plate" | "pipe";
  pipe_od_mm?: string;
  eval_id?: string;
  specimen_no?: string;
  /** 레이저 비드 높이: 기준 쇳조각 두께 (mm) */
  block_mm?: string;
};

export type OutboxState = "wait" | "sending" | "done" | "problem";

export type OutboxItem = {
  /** 처음 보낼 때 쓴 번호 (job id) = 이 항목의 이름 */
  id: string;
  /** 사진을 찍은(고른) 시각 */
  taken_at: string;
  /** 사진함에 넣은 시각 */
  saved_at: string;
  info: OutboxInfo;
  /** 평가 이름 (목록에 보여 주기용) */
  eval_name?: string;
  has_back: boolean;
  state: OutboxState;
  tries: number;
  /** 문제 있음: 서버가 알려 준 이유 코드 (예: eval_not_open) */
  error?: string;
  /** 분석 끝: 결과 기록 id */
  result_id?: string;
  done_at?: string;
  /** 설치 앱: 보관한 사진 파일 주소 */
  uri?: string;
  back_uri?: string | null;
};

/** 보관한 지 이만큼 지나면 "아직 못 올린 사진이 있어요" 알림 (자동으로 지우지는 않음) */
export const OLD_DAYS = 7;
/** 분석이 끝난 항목은 목록에 이만큼 남겨 둔다 */
const DONE_KEEP_DAYS = 3;
/** 앱이 켜져 있는 동안 이 간격으로 다시 보내 본다 */
export const RETRY_MS = 30000;
/** 서버 오류(500)는 이만큼 다시 해 보고 안 되면 "문제 있음" */
const MAX_SERVER_TRIES = 3;

let userId: string | null = null;
let items: OutboxItem[] = [];
let loaded = false;
let running = false;
const subs = new Set<(list: OutboxItem[]) => void>();

const key = (uid: string) => `outbox:v1:${uid}`;
const emit = () => subs.forEach((f) => f(items));

async function persist() {
  if (!userId) return;
  await AsyncStorage.setItem(key(userId), JSON.stringify(items)).catch(() => null);
  emit();
}

/** 로그인한 사람이 바뀌면 그 사람의 사진함을 불러온다 (로그아웃이면 null) */
export async function setOutboxUser(uid: string | null) {
  if (uid === userId && loaded) return;
  userId = uid;
  items = [];
  loaded = false;
  if (uid) {
    try {
      const raw = await AsyncStorage.getItem(key(uid));
      items = raw ? (JSON.parse(raw) as OutboxItem[]) : [];
    } catch {
      items = [];
    }
    // 앱이 꺼질 때 "보내는 중"이던 것은 다시 기다림으로
    items = items.map((x) => (x.state === "sending" ? { ...x, state: "wait" } : x));
    const cut = Date.now() - DONE_KEEP_DAYS * 86400000;
    items = items.filter((x) => x.state !== "done" || Date.parse(x.done_at ?? x.saved_at) > cut);
    loaded = true;
  }
  emit();
}

export function outboxItems() {
  return items;
}

export function onOutbox(f: (list: OutboxItem[]) => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export function useOutbox() {
  const [list, setList] = useState(items);
  useEffect(() => {
    setList(items);
    return onOutbox((l) => setList([...l]));
  }, []);
  return list;
}

/** 아직 올라가지 않은 것 (기다림·보내는 중·문제 있음) */
export const pendingOf = (list: OutboxItem[]) => list.filter((x) => x.state !== "done");
export const isOld = (x: OutboxItem) => x.state !== "done" && Date.now() - Date.parse(x.saved_at) > OLD_DAYS * 86400000;

// ---- 사진 보관 (설치 앱: 파일 / 웹: IndexedDB) ----

type FsFile = { uri: string; exists: boolean; delete: () => void; copy: (d: unknown) => Promise<void> | void };
type FsMod = {
  File: new (...u: unknown[]) => FsFile;
  Directory: new (...u: unknown[]) => { uri: string; exists: boolean; create: (o?: object) => void };
  Paths: { document: unknown };
};

function fs(): FsMod {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("expo-file-system") as FsMod;
}

function outboxDir() {
  const m = fs();
  const dir = new m.Directory(m.Paths.document, "outbox");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

async function keepNative(id: string, side: string, uri: string): Promise<string> {
  const m = fs();
  const dest = new m.File(outboxDir(), `${id}_${side}.jpg`);
  if (dest.exists) dest.delete();
  await Promise.resolve(new m.File(uri).copy(dest));
  return dest.uri;
}

function dropNative(uri?: string | null) {
  if (!uri) return;
  try {
    const f = new (fs().File)(uri);
    if (f.exists) f.delete();
  } catch {
    // 못 지워도 다음에 같은 이름으로 덮어쓴다
  }
}

const DB = "aiwep-outbox";
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("photos");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbDo<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise<T>((resolve, reject) => {
    const req = f(db.transaction("photos", mode).objectStore("photos"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function keepWeb(id: string, side: string, uri: string) {
  const blob = await (await fetch(uri)).blob();
  await idbDo("readwrite", (s) => s.put(blob, `${id}_${side}`));
}
/** 웹: 보관한 사진을 잠깐 쓸 주소로 (다 쓰면 URL.revokeObjectURL) */
export async function webPhotoUrl(id: string, side: "front" | "back"): Promise<string | null> {
  try {
    const blob = (await idbDo("readonly", (s) => s.get(`${id}_${side}`))) as Blob | undefined;
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}
async function dropWeb(id: string) {
  await idbDo("readwrite", (s) => s.delete(`${id}_front`)).catch(() => null);
  await idbDo("readwrite", (s) => s.delete(`${id}_back`)).catch(() => null);
}

/** 사진을 사진함에 넣는다. 실패하면 예외 (그때는 화면에 원래 오류를 보여 준다) */
export async function addToOutbox(p: {
  id: string;
  takenAt: string;
  uri: string;
  backUri?: string | null;
  info: OutboxInfo;
  evalName?: string;
}) {
  if (!userId) throw new Error("no_user");
  const item: OutboxItem = {
    id: p.id,
    taken_at: p.takenAt,
    saved_at: new Date().toISOString(),
    info: p.info,
    eval_name: p.evalName,
    has_back: !!p.backUri,
    state: "wait",
    tries: 0,
  };
  if (Platform.OS === "web") {
    await keepWeb(p.id, "front", p.uri);
    if (p.backUri) await keepWeb(p.id, "back", p.backUri);
  } else {
    item.uri = await keepNative(p.id, "front", p.uri);
    item.back_uri = p.backUri ? await keepNative(p.id, "back", p.backUri) : null;
  }
  items = [...items.filter((x) => x.id !== p.id), item];
  await persist();
  // 잠깐 뒤 한 번 다시 해 본다 (잠깐 끊긴 것이면 바로 올라가게)
  setTimeout(() => void runOutbox(), 5000);
}

function patch(id: string, f: Partial<OutboxItem>) {
  items = items.map((x) => (x.id === id ? { ...x, ...f } : x));
}

/** 목록에서 지운다 (사진 파일도) */
export async function removeFromOutbox(id: string) {
  const x = items.find((i) => i.id === id);
  if (!x || x.state === "sending") return;
  if (Platform.OS === "web") await dropWeb(id);
  else {
    dropNative(x.uri);
    dropNative(x.back_uri);
  }
  items = items.filter((i) => i.id !== id);
  await persist();
}

/** 문제 있음 → 다시 기다림으로 (사람이 [다시 보내기]를 눌렀을 때) */
export async function retryOutbox(id?: string) {
  items = items.map((x) => (x.state === "problem" && (!id || x.id === id) ? { ...x, state: "wait", tries: 0, error: undefined } : x));
  await persist();
  return runOutbox(true);
}

/** 기다리는 사진을 한 장씩 올린다. force: 끊김으로 알고 있어도 해 본다 */
export async function runOutbox(force = false): Promise<void> {
  if (running || !userId) return;
  if (!items.some((x) => x.state === "wait")) return;
  running = true;
  const me = userId;
  try {
    // 서버 깨우기 (잠들어 있으면 1분쯤). 여기서 실패하면 아직 연결이 안 된 것
    // 걸린 시간도 잰다: 깨우기 시간은 이번에 처음 올리는 사진에 넣는다
    const wakeFrom = Date.now();
    try {
      await wakeServer();
    } catch {
      return;
    }
    let wakeMs = Date.now() - wakeFrom;
    for (const x of items.filter((i) => i.state === "wait")) {
      if (userId !== me) return; // 그 사이 로그아웃·다른 사람
      patch(x.id, { state: "sending" });
      await persist();
      let front: string | null = x.uri ?? null;
      let back: string | null = x.back_uri ?? null;
      if (Platform.OS === "web") {
        front = await webPhotoUrl(x.id, "front");
        back = x.has_back ? await webPhotoUrl(x.id, "back") : null;
      }
      if (!front) {
        patch(x.id, { state: "problem", error: "photo_missing" });
        await persist();
        continue;
      }
      try {
        const from = Date.now();
        let uploaded = 0;
        const res = await analyzePhoto(front, x.info, {
          jobId: x.id,
          backUri: back,
          queued: { takenAt: x.taken_at },
          onUploadProgress: (r) => {
            if (r >= 1 && !uploaded) uploaded = Date.now();
          },
        });
        // 결과 화면에 "분석 시간 총 N초"로 보이게 기록에 남긴다 (실패해도 넘어감)
        void saveTiming(res.id, { wake_ms: wakeMs, upload_ms: uploaded ? uploaded - from : 0, total_ms: wakeMs + (Date.now() - from), queued: true }).catch(() => null);
        wakeMs = 0;
        patch(x.id, { state: "done", result_id: res.id, done_at: new Date().toISOString(), error: undefined });
        if (Platform.OS === "web") await dropWeb(x.id);
        else {
          dropNative(x.uri);
          dropNative(x.back_uri);
        }
        await persist();
      } catch (e) {
        const tries = x.tries + 1;
        if (isConnectionError(e)) {
          patch(x.id, { state: "wait", tries });
          await persist();
          return; // 다시 끊김: 다음 차례에
        }
        const status = e instanceof NetworkError ? e.status : 0;
        const code = e instanceof NetworkError ? (e.detail?.code ?? `server_${status}`) : "app";
        if (status === 401) {
          patch(x.id, { state: "wait", tries }); // 다시 로그인하면 올라간다
          await persist();
          return;
        }
        const again = status >= 500 && tries < MAX_SERVER_TRIES;
        patch(x.id, { state: again ? "wait" : "problem", tries, error: code });
        await persist();
        if (again) return;
      } finally {
        if (Platform.OS === "web") {
          if (front) URL.revokeObjectURL(front);
          if (back) URL.revokeObjectURL(back);
        }
      }
    }
  } finally {
    running = false;
    // 아직 남았는데 연결이 된다면 곧 다시
    if (!force && isOnline() && items.some((x) => x.state === "wait")) setTimeout(() => void runOutbox(), RETRY_MS);
  }
}

/** 끊김을 미리 알고 있으면(바로 전에 실패) 바로 사진함으로 보낼지 판단할 때 쓴다 */
export function knownOffline() {
  return !isOnline();
}
