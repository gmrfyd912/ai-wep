// 자막 화면(웹 페이지)이 프로그램에 부탁할 수 있는 일만 골라서 열어 준다.
const { contextBridge, ipcRenderer } = require("electron");

const SEND = ["stop", "patch", "hidden", "reset", "drag-start", "drag", "drag-end"];
const ON = ["state", "data", "stopped"];

contextBridge.exposeInMainWorld("capPC", {
  state: () => ipcRenderer.invoke("state"),
  start: (code) => ipcRenderer.invoke("start", code),
  send: (ch, msg) => { if (SEND.includes(ch)) ipcRenderer.send(ch, msg); },
  on: (ch, fn) => { if (ON.includes(ch)) ipcRenderer.on(ch, (e, msg) => fn(msg)); },
});
