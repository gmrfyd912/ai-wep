import { Platform as SkPlatform } from "@shopify/react-native-skia/lib/module/Platform";

import { YARD_IMAGES } from "./yardImages";

/**
 * 조선소 그림을 미리 불러 둠 (PC 웹). 웹은 그리기 파일(canvaskit)이 조선소에 들어갈 때 준비되므로,
 * 여기서는 브라우저가 그림 파일만 먼저 받아 두게 한다.
 */
export function preloadYard() {
  if (typeof Image === "undefined") return;
  for (const src of Object.values(YARD_IMAGES)) {
    try {
      new Image().src = SkPlatform.resolveAsset(src as any);
    } catch {
      // 미리 받기는 실패해도 됨 (조선소에 들어갈 때 다시 불러옴)
    }
  }
}
