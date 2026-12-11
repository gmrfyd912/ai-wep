/**
 * 결과물 파일(PDF·엑셀) 공유·저장 — 웹(아이폰 사파리·PC·안드로이드 크롬).
 * 공유: 브라우저 공유 창(navigator.share)에 파일 그대로 (카카오톡·메일·메시지 등). 공유 창이 없는 PC 는 내려받기.
 *       사파리는 '누른 바로 그때'만 공유 창을 열 수 있어서, 파일 받는 데 시간이 걸리면 한 번 더 누르게 한다(needTap).
 * 저장: 내려받기 (아이폰은 '파일' 앱, PC 는 다운로드 폴더).
 */
import { API_URL } from "@/lib/api";

export type ShareFile = { path: string; name: string };
export type ShareResult = "done" | "cancel" | "opened" | "needTap";

export const mimeOf = (name: string) =>
  /\.xlsx$/i.test(name)
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : /\.zip$/i.test(name)
      ? "application/zip"
      : /\.docx$/i.test(name)
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "application/pdf";

export const safeName = (name: string) => name.replace(/[\\/:*?"<>|\n\r\t]+/g, "-").trim().slice(0, 120) || "AI-WEP.pdf";

/** 받아 둔 파일 (사파리에서 두 번째 누름에 바로 공유하려고) */
let ready: { key: string; file: globalThis.File } | null = null;

async function fetchFile(f: ShareFile) {
  const r = await fetch(`${API_URL}${f.path}`);
  if (!r.ok) throw new Error(`download ${r.status}`);
  const blob = await r.blob();
  return new globalThis.File([blob], safeName(f.name), { type: mimeOf(f.name) });
}

function downloadBlob(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName(name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function shareFile(f: ShareFile, key?: string): Promise<ShareResult> {
  const k = key ?? f.name;
  const file = ready?.key === k ? ready.file : await fetchFile(f);
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name });
      ready = null;
      return "done";
    } catch (e) {
      const n = (e as Error)?.name;
      if (n === "AbortError") return "cancel";
      if (n === "NotAllowedError") {
        // 받는 사이 '누른 때'가 지나서 막힘 → 한 번 더 누르면 바로 공유
        ready = { key: k, file };
        return "needTap";
      }
    }
  }
  downloadBlob(file, f.name);
  ready = null;
  return "opened";
}

export async function saveFile(f: ShareFile): Promise<{ folder: string } | null> {
  const file = await fetchFile(f);
  downloadBlob(file, f.name);
  return { folder: "" };
}

export const forgetSaveFolder = async () => {};
