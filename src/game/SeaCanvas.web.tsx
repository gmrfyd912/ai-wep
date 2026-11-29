import { locateWasm } from "./wasmPath";
import { WithSkiaWeb } from "@shopify/react-native-skia/lib/module/web";

import type { SeaCanvasProps } from "./SeaCanvasImpl";

/** 바다 지도의 새 그림판 (PC 웹): 그리기 파일(canvaskit.wasm)을 먼저 불러온 뒤 그림 */
export function SeaCanvas(props: SeaCanvasProps) {
  return <WithSkiaWeb opts={{ locateFile: locateWasm }} getComponent={() => import("./SeaCanvasImpl")} componentProps={props} />;
}
