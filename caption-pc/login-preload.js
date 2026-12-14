// 회사 인터넷(프록시) 로그인 창: 입력한 값을 프로그램에 한 번 넘기는 것만 연다.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("proxyLogin", { send: (v) => ipcRenderer.invoke("proxy-login", v) });
