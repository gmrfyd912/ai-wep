// AI W.E.P 교실 투명 자막 (윈도우).
// - 설정 창 하나 + 언어마다 투명 자막 창 하나 (한국어 + 최대 5개 언어) + 돌발 OX 창.
// - 자막은 자막 웹 페이지와 같은 곳(서버 /caption/{코드})에서 1초마다 가져온다.
// - 화면(글자 그리기)은 인터넷의 페이지를 먼저 쓰고, 안 열리면 프로그램 안에 든 것을 쓴다.
//   그래서 화면 쪽을 고칠 때는 프로그램을 다시 받지 않아도 된다.
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, net, nativeImage, shell } = require("electron");
const fs = require("fs");
const path = require("path");

const API = "https://ai-wep-server.onrender.com";
// 회사 인터넷(프록시)이 윈도우 로그인으로 통과시키는 곳이면, 브라우저처럼 이 프로그램도 자동으로 통과하게 한다 (1.0.2)
app.commandLine.appendSwitch("auth-server-allowlist", "*");
// 화면을 불러오는 곳: 앱 서버 먼저 (회사 PC는 github.io 가 막혀 있음, 2026-12-14), 안 되면 github.io, 그것도 안 되면 프로그램 안의 화면
const REMOTES = [API + "/web/caption/pc/", "https://gmrfyd912.github.io/ai-wep/caption/pc/"];
const WAIT_MS = 15000; // 한 곳이 이만큼 안 열리면 다음 곳으로
const LANGS = ["en", "vi", "th", "fil", "uz", "id", "es"];
const MAX_LANGS = 5;
const KEY_LOCK = "Control+Shift+L";
const KEY_HIDE = "Control+Shift+H";
const TEST = process.env.CAPTION_PC_TEST || ""; // 시험할 때만: 프로그램 안의 화면을 쓰고, 서버 주소를 바꾼다

const LOCAL = [path.join(__dirname, "pages"), path.join(__dirname, "..", "download-page", "caption", "pc")].find((d) => fs.existsSync(d)) || __dirname;
const CFG_FILE = () => path.join(app.getPath("userData"), "config.json");
const DEFAULT = { code: "", langs: ["en"], ko: true, fs: 40, bg: 0, group: false, locked: false, win: {} };

let cfg = { ...DEFAULT };
let running = false, hidden = false, last = null, fails = 0, timer = null, busy = false;
let control = null, tray = null, oxWin = null, quitting = false;
const overlays = new Map(); // 언어 → 창
let drag = null;

function loadCfg() {
  try { cfg = { ...DEFAULT, ...JSON.parse(fs.readFileSync(CFG_FILE(), "utf8")) }; } catch { cfg = { ...DEFAULT }; }
  cfg.langs = (Array.isArray(cfg.langs) ? cfg.langs : []).filter((l, i, a) => LANGS.includes(l) && a.indexOf(l) === i).slice(0, MAX_LANGS);
  cfg.fs = Math.max(16, Math.min(120, Number(cfg.fs) || 40));
  cfg.bg = Math.max(0, Math.min(0.9, Number(cfg.bg) || 0));
  if (!cfg.win || typeof cfg.win !== "object") cfg.win = {};
}
let saveT = null;
function saveCfg() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { fs.writeFileSync(CFG_FILE(), JSON.stringify(cfg)); } catch {} }, 300);
}

const state = () => ({ cfg, running, hidden, keys: { lock: "Ctrl+Shift+L", hide: "Ctrl+Shift+H" }, version: app.getVersion(), status: !running ? "off" : fails >= 3 ? "retry" : last ? last.status : "wait", why: fails >= 3 ? lastWhy : "", course: last ? last.course : "" });
const all = () => [control, oxWin, ...overlays.values()].filter((w) => w && !w.isDestroyed());
function tell(ch, msg) { for (const w of all()) w.webContents.send(ch, msg); }
function sync() { tell("state", state()); menu(); }

function page(win, name, query) {
  const local = () => win.loadFile(path.join(LOCAL, name), { query }).catch(() => null);
  if (TEST || !app.isPackaged) return local();
  const qs = "?" + new URLSearchParams(query);
  let i = -1, timer = null, done = false;
  const next = () => {
    clearTimeout(timer);
    if (done || win.isDestroyed()) return;
    i += 1;
    if (i >= REMOTES.length) { done = true; return local(); }
    const at = i;
    timer = setTimeout(() => { if (i === at) next(); }, WAIT_MS);
    win.loadURL(REMOTES[at] + name + qs, { extraHeaders: "pragma: no-cache\n" }).catch(() => null);
  };
  const remote = (url) => i >= 0 && i < REMOTES.length && url.startsWith(REMOTES[i]);
  // 인터넷이 안 되거나 막힘 → 다음 곳
  win.webContents.on("did-fail-load", (e, code, desc, url, main) => { if (main && !done && remote(url)) next(); });
  // 열렸지만 페이지가 없음(404 등) → 다음 곳
  win.webContents.on("did-navigate", (e, url, status) => { if (!done && remote(url) && status >= 400) next(); });
  win.webContents.on("did-finish-load", () => { if (!done && remote(win.webContents.getURL())) { done = true; clearTimeout(timer); } });
  next();
}

function guard(win) {
  // 이 창들은 자막 화면만 보여 준다. 다른 주소로는 가지 않고, 바깥 링크는 기본 브라우저로 연다.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!REMOTES.some((r) => url.startsWith(r)) && !url.startsWith("file:")) e.preventDefault(); });
}

const PREFS = { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false };

// ---- 자막 창 ----

function onScreen(b) {
  if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite)) return false;
  return screen.getAllDisplays().some((d) => { const a = d.workArea; return b.x + 80 < a.x + a.width && b.x + b.w - 80 > a.x && b.y + 20 < a.y + a.height && b.y + b.h - 20 > a.y; });
}

function defaults(keys) {
  // 처음 자리: 주 화면 아래쪽에 위에서부터 차례로 쌓는다
  const a = screen.getPrimaryDisplay().workArea;
  const w = Math.round(a.width * 0.86), h = Math.round(cfg.fs * 1.35 * 2 + 46);
  const out = {};
  keys.forEach((k, i) => { out[k] = { x: a.x + Math.round((a.width - w) / 2), y: a.y + a.height - 16 - (keys.length - i) * (h + 8), w, h }; });
  return out;
}

function wanted() { return running ? [...(cfg.ko ? ["ko"] : []), ...cfg.langs] : []; }

function mouse(win) {
  win.setIgnoreMouseEvents(!!cfg.locked, { forward: true });
  win.setFocusable(!cfg.locked); // 잠겨 있을 때는 눌러도 PPT 가 계속 앞 프로그램으로 남는다
}

function top(win) { win.setAlwaysOnTop(true, "screen-saver"); }

function reconcile() {
  const keys = wanted();
  for (const [k, w] of overlays) if (!keys.includes(k)) { overlays.delete(k); if (!w.isDestroyed()) w.destroy(); }
  const def = defaults(keys);
  const open = [...overlays.values()].filter((w) => !w.isDestroyed()).map((w) => w.getBounds()); // 이번에 새로 여는 창은 빼고
  const had = open.length > 0;
  for (const k of keys) {
    if (overlays.has(k)) continue;
    let b = cfg.win[k];
    if (!onScreen(b)) {
      // 자리가 없는 새 창: 이미 떠 있는 자막 창들 바로 위에 놓는다 (화면 밖이면 처음 자리)
      const topY = open.length ? Math.min(...open.map((o) => o.y)) : null;
      const area = screen.getPrimaryDisplay().workArea;
      b = had && topY - def[k].h - 8 >= area.y ? { ...def[k], x: open[0].x, w: open[0].width, y: topY - def[k].h - 8 } : def[k];
      open.push({ x: b.x, y: b.y, width: b.w, height: b.h });
      cfg.win[k] = { ...b, fs: (cfg.win[k] || {}).fs };
    }
    const w = new BrowserWindow({
      x: b.x, y: b.y, width: b.w, height: b.h, show: false, frame: false, transparent: true, backgroundColor: "#00000000",
      resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false,
      title: "AI W.E.P 자막 " + k, webPreferences: PREFS,
    });
    w.capKey = k;
    guard(w);
    top(w);
    mouse(w);
    w.webContents.on("did-finish-load", () => { w.webContents.send("state", state()); if (last) w.webContents.send("data", last); });
    w.once("ready-to-show", () => { if (!hidden && !w.isDestroyed()) w.showInactive(); });
    page(w, "overlay.html", { lang: k });
    overlays.set(k, w);
  }
  saveCfg();
}

function showHide() { for (const w of overlays.values()) if (!w.isDestroyed()) { if (hidden) w.hide(); else { w.showInactive(); top(w); } } }

function ox(o) {
  if (!o) { if (oxWin && !oxWin.isDestroyed()) oxWin.destroy(); oxWin = null; return; }
  if (oxWin && !oxWin.isDestroyed()) return;
  const any = [...overlays.values()].find((w) => !w.isDestroyed());
  const a = (any ? screen.getDisplayMatching(any.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const w = Math.round(a.width * 0.8), h = Math.round(a.height * 0.8);
  oxWin = new BrowserWindow({
    x: a.x + Math.round((a.width - w) / 2), y: a.y + Math.round((a.height - h) / 2), width: w, height: h, show: false, frame: false, transparent: true,
    backgroundColor: "#00000000", resizable: false, skipTaskbar: true, focusable: false, hasShadow: false, title: "AI W.E.P 돌발 OX", webPreferences: PREFS,
  });
  guard(oxWin);
  top(oxWin);
  oxWin.setIgnoreMouseEvents(true);
  const win = oxWin;
  win.webContents.on("did-finish-load", () => { win.webContents.send("state", state()); if (last) win.webContents.send("data", last); });
  win.once("ready-to-show", () => { if (!win.isDestroyed()) win.showInactive(); });
  page(win, "overlay.html", { ox: "1" });
}

// ---- 서버에서 자막 가져오기 ----

// 연결 실패 이유를 짧은 우리말로 (화면에 "서버에 연결하지 못했어요" 뒤에 붙는다) — 1.0.2
let lastWhy = "";
function why(e) {
  const m = String((e && e.message) || e || "");
  const code = (m.match(/ERR_[A-Z_]+/) || [""])[0];
  const http = (m.match(/^http (\d+)$/) || [])[1];
  let ko = "";
  if (http === "407" || /PROXY_AUTH/.test(code)) ko = "회사 프록시 로그인 필요";
  else if (http) ko = "서버 응답 " + http;
  else if (/PROXY|TUNNEL/.test(code)) ko = "회사 프록시 연결 실패";
  else if (/CERT|SSL/.test(code)) ko = "보안 인증서 문제(회사 보안 프로그램일 수 있음)";
  else if (/NAME_NOT_RESOLVED|NAME_RESOLUTION/.test(code)) ko = "주소를 찾지 못함";
  else if (/BLOCKED/.test(code)) ko = "보안 프로그램이 막음";
  else if (/RESET|REFUSED|CLOSED|ABORTED|TIMED_OUT|TIMEOUT/.test(code)) ko = "연결이 끊김(보안 프로그램이 막았을 수 있음)";
  else if (/INTERNET_DISCONNECTED/.test(code)) ko = "인터넷 끊김";
  return [ko, code || (http ? "" : m.slice(0, 80))].filter(Boolean).join(" · ") || "알 수 없음";
}

async function poll() {
  if (!running || busy) return;
  busy = true;
  const code = cfg.code;
  try {
    const r = await net.fetch((TEST || API) + "/caption/" + code + "?langs=" + cfg.langs.join(","), { cache: "no-store" });
    if (!running || code !== cfg.code) return;
    if (r.status === 404) return stop("notfound");
    if (!r.ok) throw new Error("http " + r.status);
    const d = await r.json();
    const was = fails;
    fails = 0;
    const changed = !last || last.status !== d.status || last.course !== d.course || was >= 3;
    last = d;
    tell("data", d);
    ox(d.ox);
    if (changed) sync();
  } catch (e) {
    fails += 1;
    lastWhy = why(e);
    if (fails === 3) sync();
  } finally { busy = false; }
}

async function start(code) {
  code = String(code || "").replace(/\D/g, "");
  if (code.length !== 6) return { ok: false, error: "format" };
  try {
    const r = await net.fetch((TEST || API) + "/caption/" + code, { cache: "no-store" });
    if (r.status === 404) return { ok: false, error: "notfound" };
    if (!r.ok) throw new Error("http " + r.status);
  } catch (e) { lastWhy = why(e); return { ok: false, error: "network", why: lastWhy }; }
  cfg.code = code;
  running = true; hidden = false; last = null; fails = 0;
  reconcile();
  clearInterval(timer);
  timer = setInterval(poll, 1000);
  poll();
  sync();
  return { ok: true };
}

function stop(why) {
  running = false; last = null; fails = 0; hidden = false;
  clearInterval(timer); timer = null;
  ox(null);
  reconcile();
  sync();
  if (why && control && !control.isDestroyed()) { control.webContents.send("stopped", why); control.show(); }
}

// ---- 잠금·숨기기·설정 ----

function setLocked(v) { cfg.locked = !!v; for (const w of overlays.values()) if (!w.isDestroyed()) mouse(w); saveCfg(); sync(); }
function setHidden(v) { hidden = !!v; showHide(); sync(); }

function patch(p) {
  if (!p || typeof p !== "object") return;
  if (Array.isArray(p.langs)) cfg.langs = p.langs.filter((l, i, a) => LANGS.includes(l) && a.indexOf(l) === i).slice(0, MAX_LANGS);
  if ("ko" in p) cfg.ko = !!p.ko;
  if ("fs" in p) cfg.fs = Math.max(16, Math.min(120, Number(p.fs) || 40));
  if ("bg" in p) cfg.bg = Math.max(0, Math.min(0.9, Number(p.bg) || 0));
  if ("group" in p) cfg.group = !!p.group;
  if ("winfs" in p && p.winfs && overlayKey(p.winfs.key)) { const b = cfg.win[p.winfs.key] || (cfg.win[p.winfs.key] = {}); b.fs = Math.max(16, Math.min(120, Number(p.winfs.fs) || cfg.fs)); }
  if (p.fsAll) for (const k of Object.keys(cfg.win)) delete cfg.win[k].fs; // 전체 글자 크기를 바꾸면 창마다 따로 정한 크기는 지운다
  if ("locked" in p) return setLocked(p.locked);
  reconcile();
  saveCfg();
  sync();
}
const overlayKey = (k) => k === "ko" || LANGS.includes(k);

function resetPlaces() {
  const keys = wanted(), def = defaults(keys);
  for (const k of keys) { cfg.win[k] = { ...def[k], fs: (cfg.win[k] || {}).fs }; const w = overlays.get(k); if (w && !w.isDestroyed()) w.setBounds({ x: def[k].x, y: def[k].y, width: def[k].w, height: def[k].h }); }
  saveCfg();
}

// 창 옮기기·크기 바꾸기: 투명 창은 윈도우가 해 주는 끌기·크기 조절이 잘 안 되어서 직접 한다.
// 묶어서 옮기기가 켜져 있으면 모든 자막 창이 같이 움직인다 (Ctrl 을 누르고 끌면 그때만 반대로).
function dragStart(win, m) {
  const k = win.capKey;
  if (!k || cfg.locked || !m) return;
  const together = m.mode === "move" && (cfg.group ? !m.alt : !!m.alt);
  const keys = together ? [...overlays.keys()] : [k];
  drag = { mode: m.mode === "size" ? "size" : "move", x: m.x, y: m.y, start: keys.map((key) => ({ key, b: overlays.get(key).getBounds() })) };
}
function dragMove(m) {
  if (!drag || !m) return;
  const dx = Math.round(m.x - drag.x), dy = Math.round(m.y - drag.y);
  for (const { key, b } of drag.start) {
    const w = overlays.get(key);
    if (!w || w.isDestroyed()) continue;
    const n = drag.mode === "move" ? { x: b.x + dx, y: b.y + dy, width: b.width, height: b.height } : { x: b.x, y: b.y, width: Math.max(260, b.width + dx), height: Math.max(70, b.height + dy) };
    w.setBounds(n);
    cfg.win[key] = { ...(cfg.win[key] || {}), x: n.x, y: n.y, w: n.width, h: n.height };
  }
}
function dragEnd() { if (drag) { drag = null; saveCfg(); } }

// ---- 설정 창·작업 표시줄 아이콘 ----

function menu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "설정 창 열기", click: () => { control.show(); control.focus(); } },
    { type: "separator" },
    { label: "자막 창 잠그기 (마우스가 자막을 통과)\tCtrl+Shift+L", type: "checkbox", checked: !!cfg.locked, click: () => setLocked(!cfg.locked) },
    { label: "자막 잠깐 숨기기\tCtrl+Shift+H", type: "checkbox", checked: hidden, enabled: running, click: () => setHidden(!hidden) },
    { label: "자막 창을 묶어서 옮기기", type: "checkbox", checked: !!cfg.group, click: () => patch({ group: !cfg.group }) },
    { type: "separator" },
    { label: "끝내기", click: () => app.quit() },
  ]));
  tray.setToolTip("AI W.E.P 자막" + (running ? (hidden ? " (숨김)" : cfg.locked ? " (잠금)" : " (자리 옮기는 중)") : ""));
}

function createControl() {
  control = new BrowserWindow({ width: 500, height: 760, minWidth: 420, minHeight: 520, show: false, autoHideMenuBar: true, backgroundColor: "#0b1020", title: "AI W.E.P 자막", icon: path.join(__dirname, "icon.png"), webPreferences: PREFS });
  control.setMenu(null);
  guard(control);
  control.webContents.on("did-finish-load", () => control.webContents.send("state", state()));
  control.once("ready-to-show", () => control.show());
  control.on("closed", () => { control = null; if (!quitting) app.quit(); });
  page(control, "control.html", {});
}

// 회사 프록시가 아이디·비밀번호를 물으면 작은 입력 창을 띄운다 (1.0.2). 비밀번호는 저장하지 않고, 프로그램을 끄면 잊는다.
let proxyAsk = null;
function askProxy(info, cb) {
  if (proxyAsk) { proxyAsk.cbs.push(cb); return; }
  const w = new BrowserWindow({ width: 380, height: 300, resizable: false, minimizable: false, maximizable: false, alwaysOnTop: true, title: "회사 인터넷 로그인",
    autoHideMenuBar: true, icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "login-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  proxyAsk = { w, cbs: [cb], done: false };
  const finish = (u, p) => {
    if (!proxyAsk || proxyAsk.done) return;
    proxyAsk.done = true;
    const cbs = proxyAsk.cbs; proxyAsk = null;
    for (const f of cbs) { try { u ? f(u, p) : f(); } catch {} }
    if (!w.isDestroyed()) w.close();
  };
  w.on("closed", () => finish());
  ipcMain.removeHandler("proxy-login");
  ipcMain.handle("proxy-login", (e, v) => { if (v && v.user) finish(String(v.user), String(v.pass || "")); else finish(); });
  w.loadFile(path.join(__dirname, "login.html"), { query: { host: String(info.host || "") } }).catch(() => null);
}
app.on("login", (e, wc, details, info, cb) => {
  if (!info || !info.isProxy) return; // 프록시가 아닌 곳의 로그인은 다루지 않는다
  e.preventDefault();
  askProxy(info, cb);
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (control) { control.show(); control.focus(); } });
  app.whenReady().then(() => {
    loadCfg();
    createControl();
    try { tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.png")).resize({ width: 16, height: 16 })); tray.on("click", () => { control.show(); control.focus(); }); } catch { tray = null; }
    menu();
    globalShortcut.register(KEY_LOCK, () => setLocked(!cfg.locked));
    globalShortcut.register(KEY_HIDE, () => { if (running) setHidden(!hidden); });
    // 슬라이드 쇼 같은 전체 화면 프로그램이 앞으로 나와도 자막이 그 위에 있게 다시 올린다
    setInterval(() => { if (!hidden) for (const w of [...overlays.values(), oxWin]) if (w && !w.isDestroyed() && w.isVisible()) top(w); }, 2000);

    ipcMain.handle("state", () => state());
    ipcMain.handle("start", (e, code) => start(code));
    ipcMain.on("stop", () => stop(""));
    ipcMain.on("patch", (e, p) => patch(p));
    ipcMain.on("hidden", (e, v) => { if (running) setHidden(v); });
    ipcMain.on("reset", () => resetPlaces());
    ipcMain.on("drag-start", (e, m) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) dragStart(w, m); });
    ipcMain.on("drag", (e, m) => dragMove(m));
    ipcMain.on("drag-end", () => dragEnd());
  });
  app.on("before-quit", () => { quitting = true; try { fs.writeFileSync(CFG_FILE(), JSON.stringify(cfg)); } catch {} });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => app.quit());
}
