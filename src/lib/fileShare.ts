/**
 * 결과물 파일(PDF·엑셀) 공유·저장 — 휴대폰(안드로이드 설치 앱).
 * 웹(아이폰·PC)은 fileShare.web.ts.
 *
 * 공유: 새 설치본(expo-sharing 들어 있음)이면 카카오톡 등 고르는 창에 파일 그대로.
 *       예전 설치본이면 PDF 보기 앱으로 열어서 거기 [공유] 단추로 (같은 파일), 그것도 안 되면 브라우저로 연다.
 * 저장: 처음 한 번 저장할 폴더(예: Download)를 고르면 다음부터 그 폴더에 바로. 안 되면 브라우저로 내려받기.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireOptionalNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { Linking } from "react-native";

import { API_URL } from "@/lib/api";

export type ShareFile = { path: string; name: string };
export type ShareResult = "done" | "cancel" | "opened" | "needTap";

const SAVE_DIR_KEY = "fileShare.saveDir";
type SharingModule = { shareAsync(url: string, options: { mimeType?: string; dialogTitle?: string; UTI?: string }): Promise<void> };
const Sharing = requireOptionalNativeModule<SharingModule>("ExpoSharing");

export const mimeOf = (name: string) =>
  /\.xlsx$/i.test(name)
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : /\.zip$/i.test(name)
      ? "application/zip"
      : /\.docx$/i.test(name)
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "application/pdf";

/** 파일 이름에 못 쓰는 글자 빼기 */
export const safeName = (name: string) => name.replace(/[\\/:*?"<>|\n\r\t]+/g, "-").trim().slice(0, 120) || "AI-WEP.pdf";

/** 서버에서 받아 휴대폰 임시 폴더에 둔다 */
async function download(f: ShareFile): Promise<File> {
  const dir = new Directory(Paths.cache, "share");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const dest = new File(dir, safeName(f.name));
  if (dest.exists) dest.delete();
  return File.downloadFileAsync(`${API_URL}${f.path}`, dest);
}

export async function shareFile(f: ShareFile, _key?: string): Promise<ShareResult> {
  const mimeType = mimeOf(f.name);
  let local: File;
  try {
    local = await download(f);
  } catch {
    await Linking.openURL(`${API_URL}${f.path}`);
    return "opened";
  }
  if (Sharing?.shareAsync) {
    await Sharing.shareAsync(local.uri, { mimeType, dialogTitle: f.name });
    return "done";
  }
  try {
    await local.preview({ mimeType });
    return "opened";
  } catch {
    await Linking.openURL(`${API_URL}${f.path}`);
    return "opened";
  }
}

/** 고른 폴더에 저장. 돌려주는 값: 저장한 폴더 이름(보여 주기용) 또는 null(취소) */
export async function saveFile(f: ShareFile): Promise<{ folder: string } | null> {
  const name = safeName(f.name);
  const mime = mimeOf(name);
  let local: File;
  try {
    local = await download(f);
  } catch {
    await Linking.openURL(`${API_URL}${f.path}`);
    return { folder: "" };
  }
  const bytes = await local.bytes();
  const write = (dir: Directory) => {
    const out = dir.createFile(name.replace(/\.[a-z0-9]+$/i, ""), mime);
    out.write(bytes);
    return { folder: folderLabel(dir.uri) };
  };
  const saved = await AsyncStorage.getItem(SAVE_DIR_KEY).catch(() => null);
  if (saved) {
    try {
      return write(new Directory(saved));
    } catch {
      // 폴더 허락이 없어졌으면 다시 고르게
    }
  }
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync(saved ?? undefined);
  } catch (e) {
    if (/cancel/i.test(String((e as Error)?.message ?? e))) return null;
    await Linking.openURL(`${API_URL}${f.path}`);
    return { folder: "" };
  }
  if (!dir) return null;
  const r = write(dir);
  AsyncStorage.setItem(SAVE_DIR_KEY, dir.uri).catch(() => {});
  return r;
}

/** content://…/tree/primary%3ADownload → "Download" */
function folderLabel(uri: string) {
  try {
    const d = decodeURIComponent(uri);
    const m = d.match(/[:/]([^:/]+)\/?$/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

/** 저장할 폴더를 다시 고르게 (설정 등에서 쓸 수 있게) */
export const forgetSaveFolder = () => AsyncStorage.removeItem(SAVE_DIR_KEY).catch(() => {});
