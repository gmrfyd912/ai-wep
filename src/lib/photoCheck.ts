// 찍은 사진이 분석에 맞게 찍혔는지 보내기 전에 확인한다 (박사 2026-12-20 "1번과 2번을 먼저").
// 갤럭시 '근접 촬영 초점 향상'이 켜져 있으면 가까이 찍을 때 초광각 렌즈로 바뀌고
// 가운데만 잘라 3000×2250 으로 저장된다 (12-20 09:51 필렛 사진: 35mm 환산 13mm).
// 정상 1배 사진: 4000×3000, 12MP, 23mm (박사 휴대폰 SM-S908N).
// 기준 숫자는 예시: 휴대폰 기종마다 다르다. 렌즈 정보가 없으면 크기만 본다. 막지 않고 알리기만 한다.

/** 35mm 환산 초점거리가 이보다 작으면 초광각 (서버 engine/fillet.py ULTRAWIDE_F35 와 같은 값) */
export const ULTRAWIDE_F35 = 18;
/** 긴 변이 이보다 작으면 작은 사진 (예시) */
export const MIN_LONG_SIDE = 3500;
/** 화소가 이보다 적으면 작은 사진 (예시, 1000만 화소) */
export const MIN_PIXELS = 10_000_000;

/** 사진 정보(EXIF)에서 35mm 환산 초점거리. 없으면 undefined */
export function focal35Of(exif: Record<string, unknown> | null | undefined): number | undefined {
  if (!exif) return undefined;
  const v = Number(exif.FocalLengthIn35mmFilm ?? exif.FocalLenIn35mmFilm ?? exif["FocalLengthIn35mmFormat"]);
  return Number.isFinite(v) && v >= 5 && v <= 300 ? v : undefined;
}

export type PhotoIssue = { ultrawide: boolean; small: boolean; width: number; height: number };

/** 문제가 있으면 무엇이 문제인지, 없으면 null.
 *  lens=false 면 렌즈는 보지 않는다: 맞대기 정확도 키트(평균 오차 1.1mm) 21장이 전부 초광각(13mm)으로 찍혀 있어서,
 *  맞대기에서 1배가 더 정확한지 확인하기 전까지는 렌즈 경고를 평판 필렛에만 쓴다 (12-20 확인). */
export function checkPhoto(p: { width: number; height: number; focal35?: number }, lens = true): PhotoIssue | null {
  const w = Math.round(p.width || 0);
  const h = Math.round(p.height || 0);
  const ultrawide = lens && p.focal35 != null && p.focal35 < ULTRAWIDE_F35;
  // 크기를 모르면(0) 크기로는 판정하지 않는다
  const small = w > 0 && h > 0 && (Math.max(w, h) < MIN_LONG_SIDE || w * h < MIN_PIXELS);
  return ultrawide || small ? { ultrawide, small, width: w, height: h } : null;
}
