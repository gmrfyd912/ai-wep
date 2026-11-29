import Constants from "expo-constants";

/**
 * 웹에서 그리기 파일(canvaskit.wasm) 주소. 아이폰용 웹 버전은 GitHub Pages 의 /ai-wep/app 아래에 올라가므로
 * (app.json experiments.baseUrl, 웹 올릴 때만 넣음) 그 앞 경로를 붙인다. 평소(PC 개발)는 "/canvaskit.wasm".
 */
const BASE = ((Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl ?? "").replace(/\/$/, "");

export const locateWasm = (file: string) => `${BASE}/${file}`;
