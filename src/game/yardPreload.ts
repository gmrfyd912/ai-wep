import { loadYardImages } from "./yardImageCache";

/** 조선소 그림을 미리 불러 둠 (휴대폰). 들어가기 전에 불러 두면 조선소가 바로 열린다 */
export function preloadYard() {
  loadYardImages().catch(() => null);
}
