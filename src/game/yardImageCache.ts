import { Skia, type SkImage } from "@shopify/react-native-skia";
import { Platform as SkPlatform } from "@shopify/react-native-skia/lib/module/Platform";

import { YARD_IMAGES } from "./yardImages";

/**
 * 조선소 그림 보관함: 그림 파일을 한 번만 불러와 앱이 켜져 있는 동안 계속 들고 있는다.
 * 앱을 켠 뒤 미리 불러 두면(yardPreload) 조선소에 들어갈 때 기다리지 않고,
 * 조선소를 나갔다 다시 들어와도 새로 불러오지 않는다.
 */
const cache: Record<string, SkImage> = {};
const NAMES = Object.keys(YARD_IMAGES);
let loading: Promise<void> | null = null;
let done = false;
const waiters = new Set<() => void>();

async function loadOne(name: string, tries = 2): Promise<void> {
  for (let i = 0; i < tries && !cache[name]; i++) {
    try {
      // Skia 가 그림을 읽을 때 쓰는 주소 찾기와 같은 방법 (휴대폰·PC 웹 모두)
      const uri = SkPlatform.resolveAsset(YARD_IMAGES[name] as any);
      const img = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(uri));
      if (img) cache[name] = img;
    } catch (e) {
      if (__DEV__ && i === tries - 1) console.warn("yard image", name, String(e));
      // 한 번 더 해 보고, 그래도 안 되면 그 그림만 비워 둠 (지도는 그대로 열림)
    }
  }
}

/** 모든 그림 불러오기 (여러 번 불러도 한 번만 함). 한꺼번에 6장씩 */
export function loadYardImages(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      const queue = [...NAMES];
      const worker = async () => {
        for (let n = queue.shift(); n; n = queue.shift()) await loadOne(n);
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      done = true;
      waiters.forEach((f) => f());
      waiters.clear();
    })();
  }
  return loading;
}

export const yardImagesReady = () => done;
export const yardImages = (): Record<string, SkImage> => cache;
/** 다 불러왔을 때 한 번 알려 줌. 돌려주는 함수를 부르면 알림 취소 */
export function onYardImagesReady(f: () => void): () => void {
  if (done) { f(); return () => {}; }
  waiters.add(f);
  return () => { waiters.delete(f); };
}
