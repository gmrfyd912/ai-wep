import { locateWasm } from "./wasmPath";
import { WithSkiaWeb } from "@shopify/react-native-skia/lib/module/web";

import type { BattleCanvasProps } from "./BattleCanvasImpl";

/** 전투 지도의 새 그림판 (PC 웹): 그리기 파일(canvaskit.wasm)을 먼저 불러온 뒤 그림 */
export function BattleCanvas(props: BattleCanvasProps) {
  return <WithSkiaWeb opts={{ locateFile: locateWasm }} getComponent={() => import("./BattleCanvasImpl")} componentProps={props} />;
}
