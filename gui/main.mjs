// Electron main process for the Cloud Wuthering Waves PC Client GUI.
// Account tokens stay in this process; the launcher renderer only receives
// sanitized session/wallet summaries, while the dedicated game window gets
// the dispatch sdkData needed to run the browser WebRTC handshake itself.

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  powerSaveBlocker,
  protocol,
  screen,
} from "electron";
import { EXPERIMENT_VERSION, H5, WELINK } from "../src/constants.mjs";
import {
  formatBitrateRange,
  getBitrateGearInfo,
  isKnownBitrateGear,
  normalizeBitrateGear,
  normalizeBitrateRange,
  normalizeFps,
} from "../src/quality.mjs";
import { CloudApiError, CloudSelectionError } from "../src/cloud.mjs";
import {
  H5AntiAddictionError,
  H5ApiError,
  H5CaptchaRequiredError,
  H5JdVerifyError,
  clearSession,
  defaultSessionPath,
  fullPhoneLogin,
  geetestFields,
  importSessionFile,
  loadSession,
  normalizeImportedLogin,
  saveSession,
  sendPhoneCode,
  sessionSummary,
} from "../src/h5login.mjs";
import {
  createCloudClient,
  prepareGame,
  publicStartSummary,
  startAndWait,
  summarizeWallet,
} from "../src/game-flow.mjs";
import { isAbortError, uuidV7 } from "../src/util.mjs";
import { resolveElectronDataDir, setDataDir } from "../src/storage.mjs";
import { sanitizeLogText } from "../src/log-sanitize.mjs";
import { buildGameLoginInfo } from "../src/browser-protocol.mjs";
import { formatServerLabel, sanitizeServerAddressText } from "../src/server-label.mjs";
import { GAME_STAGE_TOOLBAR_HEIGHT, computeGameWindowLayout } from "../src/window-layout.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const APP_TITLE = "云•鸣潮PC客户端";
const APP_ID = "com.lj5645.cloud-wuthering-waves-pc-client";

// Keep session, localStorage/settings and Chromium profile data in <app>/data
// beside CloudWutheringWavesPCClient.exe instead of %USERPROFILE% / %APPDATA%.
const DATA_DIR = resolveElectronDataDir({
  isPackaged: app.isPackaged,
  executableDir: path.dirname(app.getPath("exe")),
  appPath: app.getAppPath(),
});
setDataDir(DATA_DIR);
fs.mkdirSync(DATA_DIR, { recursive: true });
app.setPath("userData", DATA_DIR);
app.setPath("sessionData", DATA_DIR);
for (const [name, subdir] of [
  ["crashDumps", "crash-dumps"],
  ["logs", "logs"],
]) {
  const dir = path.join(DATA_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath(name, dir);
}

const LOG_DIR = path.join(DATA_DIR, "logs");
const APP_LOG_FILE = path.join(LOG_DIR, "app.log");
const MAX_APP_LOG_BYTES = 1024 * 1024;
const APP_LOG_TEXT_LIMIT = 1800;
const CLIPBOARD_TEXT_LIMIT = 1024 * 1024;

// Append one sanitized line to <data>/logs/app.log; rotate at 1 MiB.
// Logging must never crash or block the app on filesystem errors.
function appendAppLog(scope, text) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    try {
      if (fs.statSync(APP_LOG_FILE).size >= MAX_APP_LOG_BYTES) {
        const rotated = `${APP_LOG_FILE}.1`;
        try {
          fs.rmSync(rotated, { force: true });
        } catch {
          // ignore missing/old rotation file
        }
        fs.renameSync(APP_LOG_FILE, rotated);
      }
    } catch {
      // no existing log yet or rotation not possible
    }
    const stamp = new Date().toISOString();
    const safeScope = String(scope || "app").replace(/[^a-z0-9_-]/gi, "").slice(0, 16) || "app";
    const line = `[${stamp}] [${safeScope}] ${sanitizeLogText(text, APP_LOG_TEXT_LIMIT)}\n`;
    fs.appendFileSync(APP_LOG_FILE, line, { encoding: "utf8", mode: 0o600 });
  } catch {
    // ignore log write failures
  }
}

function fileHasContent(file) {
  try {
    return fs.existsSync(file) && fs.statSync(file).size > 0;
  } catch {
    return false;
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: "wuwa",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

let smokeFile = null;
for (let i = 0; i < process.argv.length; i++) {
  if (String(process.argv[i]).toLowerCase() === "--smoke-test") {
    const next = process.argv[i + 1];
    smokeFile =
      next && !next.startsWith("--")
        ? path.resolve(next)
        : path.join(DATA_DIR, "smoke_result.txt");
    break;
  }
}

let launcherWindow = null;
let gameWindow = null;
let powerBlockerId = null;
let activeStart = null;
let quitInProgress = false;
let gameLaunchGranted = false;
let activeGameSession = null;
let gameCloseReason = "";
let gameCloseIsError = false;
let permissionHandlersInstalled = false;
let mouseLockHelper = null;
let mouseLockHelperReady = false;
let mouseLockHelperStarting = null;
let mouseLockDesired = false;
let mouseLockHwndHex = "";
let mouseLockRect = { left: 0, top: 0, right: 1, bottom: 1 };
let mouseLockMode = "relative";
let mouseLockRequestVersion = 0;

// The game window never requests Pointer Lock (Esc is the in-game menu key and
// Alt is the in-game show-cursor key), so only fullscreen is allowed.
const ALLOWED_PERMISSIONS = new Set(["fullscreen"]);

// ---------------------------------------------------------------------------
// App protocol: wuwa://app/gui/index.html serves files from the app root
// ---------------------------------------------------------------------------

function registerAppProtocol() {
  protocol.handle("wuwa", (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "app") return new Response("Not Found", { status: 404 });
      let rel = decodeURIComponent(url.pathname || "/");
      if (rel === "/" || rel === "") rel = "/gui/index.html";
      const resolved = path.resolve(APP_ROOT, "." + rel);
      if (resolved !== APP_ROOT && !resolved.startsWith(APP_ROOT + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      const ext = path.extname(resolved).toLowerCase();
      const contentType = MIME_TYPES[ext];
      if (!contentType) return new Response("Not Found", { status: 404 });
      const data = fs.readFileSync(resolved);
      return new Response(data, {
        status: 200,
        headers: {
          "content-type": contentType,
          "cache-control": "no-store",
        },
      });
    } catch {
      return new Response("Not Found", { status: 404 });
    }
  });
}

// ---------------------------------------------------------------------------
// Session helpers
// ---------------------------------------------------------------------------

const GAME_BRIDGE_FILE = path.join(DATA_DIR, "game_bridge.json");

// Persistent UUID v7 equivalent of the official localStorage "did" value.
function getOrCreateGameTraceId() {
  try {
    const parsed = JSON.parse(fs.readFileSync(GAME_BRIDGE_FILE, "utf8"));
    if (parsed && typeof parsed.traceId === "string" && parsed.traceId.length <= 128 && parsed.traceId) {
      return parsed.traceId;
    }
  } catch {
    // not created yet or unreadable; regenerate below
  }
  const traceId = uuidV7();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(GAME_BRIDGE_FILE, JSON.stringify({ traceId }), { encoding: "utf8", mode: 0o600 });
  return traceId;
}

function parseAppUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ""));
    if (url.protocol !== "wuwa:" || url.hostname !== "app") return null;
    const roleParam = url.searchParams.get("role") || "launcher";
    return { url, role: roleParam === "game" ? "game" : roleParam === "launcher" ? "launcher" : "" };
  } catch {
    return null;
  }
}

function isAnyAppUrl(rawUrl) {
  return Boolean(parseAppUrl(rawUrl));
}

function isAllowedAppPage(rawUrl, expectedRole) {
  const page = parseAppUrl(rawUrl);
  return Boolean(
    page &&
      page.role === expectedRole &&
      page.url.pathname === "/gui/index.html",
  );
}

// Verify an IPC event comes from the top-level wuwa://app page of the expected
// application window and role (launcher vs. dedicated game window).
function isWindowAppFrame(event, win, expectedRole) {
  try {
    if (!win || win.isDestroyed()) return false;
    const contents = win.webContents;
    if (!contents || contents.isDestroyed() || event.sender !== contents) return false;
    const frame = event.senderFrame;
    if (frame && contents.mainFrame && frame !== contents.mainFrame) return false;
    const frameUrl = String(frame?.url || contents.getURL() || "");
    const page = parseAppUrl(frameUrl);
    return Boolean(page && page.role === expectedRole);
  } catch {
    return false;
  }
}

function isLauncherAppFrame(event) {
  return isWindowAppFrame(event, launcherWindow, "launcher");
}

function isGameAppFrame(event) {
  return isWindowAppFrame(event, gameWindow, "game");
}

function forbiddenError(message = "非法调用来源") {
  return { ok: false, error: { kind: "forbidden", message } };
}

function loadSessionInfo() {
  const file = defaultSessionPath();
  try {
    const session = loadSession(file);
    if (!session) return { found: false, file };
    const summary = sessionSummary(session, file);
    return {
      found: true,
      file,
      summary: {
        updatedAt: summary.updatedAt,
        username: summary.username,
        phoneMasked: summary.phone,
      },
    };
  } catch (err) {
    return { found: false, file, error: err?.message || String(err) };
  }
}

function requireSession() {
  const file = defaultSessionPath();
  const session = loadSession(file);
  if (!session) {
    throw new Error("未找到登录会话，请先用手机号登录或导入已有登录信息");
  }
  return session;
}

function saveLoginSession(sdkLogin) {
  const file = defaultSessionPath();
  let existing = null;
  try {
    existing = loadSession(file);
  } catch {
    existing = null;
  }
  saveSession(
    {
      deviceId: existing?.deviceId || uuidV7(),
      sdkLogin,
    },
    file,
  );
  return loadSessionInfo();
}

function serializeError(err) {
  if (!err) return { kind: "error", message: "未知错误" };
  if (err instanceof H5CaptchaRequiredError) {
    return {
      kind: "geetest",
      code: H5.codes.needGeetest,
      scene: err.scene,
      message:
        "需要 GeeTest v4 验证码（code=41000）。请先在官方页面完成验证码，再展开「验证码参数」填入结果（本工具不自动破解验证码）。",
    };
  }
  if (err instanceof H5AntiAddictionError) {
    return { kind: "anti_addiction", code: H5.codes.needAntiAddiction, message: err.message };
  }
  if (err instanceof H5JdVerifyError) {
    return { kind: "jd_verify", code: H5.codes.needJdVerify, message: err.message };
  }
  if (err instanceof H5ApiError) {
    return { kind: "h5", code: err.code, message: err.message };
  }
  if (err instanceof CloudApiError) {
    return {
      kind: "cloud",
      code: err.code,
      httpStatus: err.httpStatus ?? null,
      message: err.message,
    };
  }
  if (err instanceof CloudSelectionError) {
    return { kind: "wallet", message: err.message };
  }
  if (isAbortError(err)) {
    return { kind: "aborted", message: "已取消" };
  }
  return { kind: "error", message: err?.message || String(err) };
}

function cleanGeetest(input) {
  if (!input || typeof input !== "object") return undefined;
  const source = {
    lot_number: input.lot_number ?? input.lotNumber ?? input.geetestLotNumber,
    captcha_output: input.captcha_output ?? input.captchaOutput ?? input.geetestCaptchaOutput,
    pass_token: input.pass_token ?? input.passToken ?? input.geetestPassToken,
    gen_time: input.gen_time ?? input.genTime ?? input.geetestGenTime,
  };
  const values = Object.values(source).map((v) => (v === undefined || v === null ? "" : String(v)));
  if (values.every((v) => v === "")) return undefined;
  return geetestFields(source);
}

function normalizeGameOptions(input) {
  const source = input && typeof input === "object" ? input : {};
  const width = Math.max(320, Math.min(7680, Math.round(Number(source.width) || WELINK.launch.width)));
  const height = Math.max(180, Math.min(4320, Math.round(Number(source.height) || WELINK.launch.height)));
  const fps = normalizeFps(source.fps);
  const dpi = Math.max(1, Math.min(1000, Math.round(Number(source.dpi) || WELINK.launch.dpi)));
  const bitrateGear = normalizeBitrateGear(source.bitrateGear);
  const bitrateRange = normalizeBitrateRange(source.bitrateRange);
  const payType = String(source.payType ?? "auto").slice(0, 24) || "auto";
  const regionModelRaw = source.regionModel;
  let regionModel = null;
  if (
    regionModelRaw !== undefined &&
    regionModelRaw !== null &&
    regionModelRaw !== "" &&
    String(regionModelRaw).toLowerCase() !== "auto"
  ) {
    const parsedRegionModel = Number(regionModelRaw);
    if (
      Number.isInteger(parsedRegionModel) &&
      parsedRegionModel >= 0 &&
      parsedRegionModel <= 2
    ) {
      regionModel = parsedRegionModel;
    }
  }
  return {
    width,
    height,
    fps,
    dpi,
    bitrateGear,
    ...(bitrateRange !== null ? { bitrateRange } : {}),
    payType,
    regionModel,
    syncRegionModel: source.syncRegionModel !== false,
    superResolution: source.superResolution === true,
  };
}

function gameBusy() {
  return Boolean(
    activeStart ||
      (gameWindow && !gameWindow.isDestroyed()) ||
      activeGameSession ||
      gameLaunchGranted,
  );
}

// ---------------------------------------------------------------------------
// Renderer events
// ---------------------------------------------------------------------------

function sendWindowEvent(win, channel, payload) {
  try {
    if (!win || win.isDestroyed()) return;
    if (!win.webContents || win.webContents.isDestroyed()) return;
    win.webContents.send(channel, payload);
  } catch {
    // ignore events for windows that are closing
  }
}

// Start progress/log events belong to the launcher window.
function sendGameEvent(payload) {
  sendWindowEvent(launcherWindow, "game:event", payload);
}

function makeProgressLogger() {
  const log = (line) => {
    const text = sanitizeServerAddressText(String(line ?? "")).slice(0, 400);
    sendGameEvent({ type: "log", line: text });
  };
  const onProgress = (event) => {
    const next = { ...event };
    if (next.message !== undefined) next.message = sanitizeServerAddressText(next.message);
    sendGameEvent({ type: "progress", ...next });
  };
  return { log, onProgress };
}

// ---------------------------------------------------------------------------
// Window permissions and lifecycle helpers
// ---------------------------------------------------------------------------

function currentAppContents() {
  const list = [];
  for (const win of [launcherWindow, gameWindow]) {
    if (!win || win.isDestroyed()) continue;
    if (!win.webContents || win.webContents.isDestroyed()) continue;
    list.push(win.webContents);
  }
  return list;
}

function installPermissionHandlers(ses) {
  if (permissionHandlersInstalled || !ses) return;
  permissionHandlersInstalled = true;
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl = String(details?.requestingUrl || webContents?.getURL?.() || "");
    const own = currentAppContents().includes(webContents);
    callback(own && isAnyAppUrl(requestingUrl) && ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const own = !webContents || currentAppContents().includes(webContents);
    const requestingUrl = String(details?.requestingUrl || requestingOrigin || "");
    const fromApp = !requestingUrl || isAnyAppUrl(requestingUrl);
    return own && fromApp && ALLOWED_PERMISSIONS.has(permission);
  });
}

function appIconPath() {
  const iconFile = path.join(APP_ROOT, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
  return fs.existsSync(iconFile) ? iconFile : undefined;
}

function baseWebPreferences() {
  return {
    preload: path.join(__dirname, "preload.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false,
    backgroundThrottling: false,
    webSecurity: true,
    autoplayPolicy: "no-user-gesture-required",
  };
}

function attachWindowDiagnostics(win, roleLabel) {
  const label = roleLabel === "game" ? "游戏窗口" : "启动器";
  const contents = win.webContents;
  contents.on("did-finish-load", () => {
    appendAppLog("window", `${label}加载完成`);
  });
  contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    appendAppLog(
      "window",
      `${label}加载失败 code=${code} ${String(description || "").slice(0, 80)} main=${Boolean(isMainFrame)} url=${String(url || "").slice(0, 160)}`,
    );
  });
  contents.on("preload-error", (_event, preloadPath, error) => {
    appendAppLog(
      "window",
      `${label} preload 错误 ${path.basename(String(preloadPath || "?"))}: ${error?.message || error}`,
    );
  });
  contents.on("render-process-gone", (_event, details) => {
    appendAppLog(
      "window",
      `${label}渲染进程退出 reason=${details?.reason || "?"} exitCode=${details?.exitCode ?? "?"}`,
    );
  });
  contents.on("unresponsive", () => {
    appendAppLog("window", `${label}无响应`);
  });
}

function attachNavigationPolicy(win, role) {
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppPage(url, role)) event.preventDefault();
  });
}

function attachFullscreenEvents(win) {
  win.on("enter-full-screen", () => sendWindowEvent(win, "window:event", { type: "fullscreen", fullscreen: true }));
  win.on("leave-full-screen", () => sendWindowEvent(win, "window:event", { type: "fullscreen", fullscreen: false }));
}

// ---------------------------------------------------------------------------
// Native mouse confinement helper (Windows: resources/native/CloudWutheringWavesMouseLock.exe)
// ---------------------------------------------------------------------------

function gameMouseLockHelperPath() {
  if (process.platform !== "win32") return null;
  const candidate = app.isPackaged
    ? path.join(process.resourcesPath, "native", "CloudWutheringWavesMouseLock.exe")
    : path.join(APP_ROOT, "build", "native", "CloudWutheringWavesMouseLock.exe");
  try {
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function windowHandleHex(win) {
  const raw = win.getNativeWindowHandle();
  let value = 0n;
  for (let i = raw.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(raw[i]);
  if (value === 0n) throw new Error("无效的窗口句柄");
  return value.toString(16);
}

function normalizeMouseLockRect(rect) {
  if (!rect || typeof rect !== "object") return null;
  const left = Number(rect.left);
  const top = Number(rect.top);
  const right = Number(rect.right);
  const bottom = Number(rect.bottom);
  if (![left, top, right, bottom].every((value) => Number.isFinite(value))) return null;
  const safe = {
    left: Math.min(1, Math.max(0, left)),
    top: Math.min(1, Math.max(0, top)),
    right: Math.min(1, Math.max(0, right)),
    bottom: Math.min(1, Math.max(0, bottom)),
  };
  if (safe.right - safe.left < 0.02 || safe.bottom - safe.top < 0.02) return null;
  return safe;
}

function formatMouseLockRect(rect) {
  const safe = normalizeMouseLockRect(rect) || { left: 0, top: 0, right: 1, bottom: 1 };
  return [safe.left, safe.top, safe.right, safe.bottom].map((value) => value.toFixed(6)).join(" ");
}

function normalizeMouseLockMode(mode) {
  return mode === "absolute" ? "absolute" : "relative";
}

function formatMouseLockRequest(hwndHex, rect, mode) {
  return `lock ${hwndHex} ${formatMouseLockRect(rect)} ${normalizeMouseLockMode(mode)}`;
}

function handleMouseLockHelperOutput(child, rawLine) {
  if (!child || child !== mouseLockHelper || !mouseLockDesired) return;
  const line = String(rawLine || "").trim();
  if (!line) return;
  const parts = line.split(/\s+/);
  if (parts.length < 3 || parts[0] !== "delta") return;
  const dx = Number(parts[1]);
  const dy = Number(parts[2]);
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) return;
  if (Math.abs(dx) > 1000000 || Math.abs(dy) > 1000000) return;
  if (dx === 0 && dy === 0) return;
  if (!gameWindow || gameWindow.isDestroyed()) return;
  sendWindowEvent(gameWindow, "window:event", { type: "mouse-delta", dx, dy });
}

function startMouseLockHelper() {
  const helperPath = gameMouseLockHelperPath();
  if (!helperPath) return Promise.resolve(null);
  if (
    mouseLockHelper &&
    mouseLockHelperReady &&
    mouseLockHelper.exitCode === null &&
    !mouseLockHelper.killed
  ) {
    return Promise.resolve(mouseLockHelper);
  }
  if (mouseLockHelperStarting) return mouseLockHelperStarting;
  const starting = new Promise((resolve) => {
    let child;
    try {
      child = spawn(helperPath, [], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
    } catch (err) {
      appendAppLog("mouse-lock", `启动鼠标锁定辅助程序失败：${err?.message || err}`);
      resolve(null);
      return;
    }
    mouseLockHelper = child;
    mouseLockHelperReady = false;
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const handleGone = (reason) => {
      const wasCurrent = mouseLockHelper === child;
      if (wasCurrent) {
        mouseLockHelper = null;
        mouseLockHelperReady = false;
      }
      // A helper stopped by stopMouseLockHelper() may exit after a newer helper
      // has already started; only the current helper may release the lock.
      if (wasCurrent && mouseLockDesired) {
        mouseLockDesired = false;
        mouseLockHwndHex = "";
        appendAppLog("mouse-lock", `鼠标锁定辅助程序已退出，鼠标锁定已释放（${reason}）`);
        if (gameWindow && !gameWindow.isDestroyed()) {
          sendWindowEvent(gameWindow, "window:event", { type: "mouse-lock", locked: false, reason });
        }
      }
      settle(null);
    };
    child.once("spawn", () => {
      if (mouseLockHelper === child) mouseLockHelperReady = true;
      settle(child);
    });
    child.once("error", (err) => {
      appendAppLog("mouse-lock", `鼠标锁定辅助程序错误：${err?.message || err}`);
      handleGone("error");
    });
    child.once("exit", () => handleGone("exit"));
    if (child.stdin) child.stdin.on("error", () => {});
    if (child.stdout) {
      let stdoutBuffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdoutBuffer += chunk;
        let newlineIndex = stdoutBuffer.indexOf("\n");
        while (newlineIndex >= 0) {
          const line = stdoutBuffer.slice(0, newlineIndex);
          stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
          handleMouseLockHelperOutput(child, line);
          newlineIndex = stdoutBuffer.indexOf("\n");
        }
        if (stdoutBuffer.length > 512) stdoutBuffer = "";
      });
      child.stdout.on("error", () => {});
    }
  });
  mouseLockHelperStarting = starting;
  starting.then(() => {
    if (mouseLockHelperStarting === starting) mouseLockHelperStarting = null;
  });
  return starting;
}

function writeMouseLockCommand(child, command) {
  return new Promise((resolve) => {
    if (
      !child ||
      child.exitCode !== null ||
      child.killed ||
      !child.stdin ||
      child.stdin.destroyed ||
      !child.stdin.writable
    ) {
      resolve(false);
      return;
    }
    try {
      child.stdin.write(`${command}\n`, "utf8", (err) => resolve(!err));
    } catch {
      resolve(false);
    }
  });
}

function releaseGameMouseLock() {
  mouseLockDesired = false;
  mouseLockHwndHex = "";
  const child = mouseLockHelper;
  if (!child || child.exitCode !== null || child.killed) return;
  if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) return;
  try {
    child.stdin.write("release\n");
  } catch {
    // ignore release write errors on closing helpers
  }
}

function stopMouseLockHelper() {
  mouseLockDesired = false;
  mouseLockHwndHex = "";
  const child = mouseLockHelper;
  mouseLockHelper = null;
  mouseLockHelperReady = false;
  mouseLockHelperStarting = null;
  if (!child) return;
  try {
    if (child.stdin && !child.stdin.destroyed) {
      child.stdin.write("release\nquit\n");
      child.stdin.end();
    }
  } catch {
    // fall through to kill timer
  }
  const timer = setTimeout(() => {
    try {
      child.kill();
    } catch {
      // already exited
    }
  }, 800);
  if (typeof timer.unref === "function") timer.unref();
}

async function applyGameMouseLock(locked, rect, mode) {
  const version = ++mouseLockRequestVersion;
  const supersededResult = () => ({
    ok: true,
    supported: process.platform === "win32" && Boolean(gameMouseLockHelperPath()),
    locked: Boolean(mouseLockDesired && mouseLockHelper && mouseLockHelper.exitCode === null),
    superseded: true,
  });
  if (!locked) {
    const supported = process.platform === "win32" && Boolean(gameMouseLockHelperPath());
    mouseLockMode = "relative";
    releaseGameMouseLock();
    return { ok: true, supported, locked: false };
  }
  const helperPath = gameMouseLockHelperPath();
  if (process.platform !== "win32" || !helperPath) {
    releaseGameMouseLock();
    return {
      ok: false,
      supported: false,
      locked: false,
      error: { kind: "unsupported", message: "当前环境不支持原生鼠标画面内锁定" },
    };
  }
  const win = gameWindow;
  if (!win || win.isDestroyed()) {
    releaseGameMouseLock();
    return {
      ok: false,
      supported: true,
      locked: false,
      error: { kind: "no_window", message: "游戏窗口未打开" },
    };
  }
  let hwnd = "";
  try {
    hwnd = windowHandleHex(win);
  } catch (err) {
    releaseGameMouseLock();
    return {
      ok: false,
      supported: false,
      locked: false,
      error: { kind: "helper_failed", message: err?.message || "无法获取游戏窗口句柄" },
    };
  }
  const requestedRect = normalizeMouseLockRect(rect);
  if (requestedRect) mouseLockRect = requestedRect;
  mouseLockMode = normalizeMouseLockMode(mode);
  const child = await startMouseLockHelper();
  if (version !== mouseLockRequestVersion) return supersededResult();
  if (!child || gameWindow !== win || win.isDestroyed()) {
    releaseGameMouseLock();
    return {
      ok: false,
      supported: false,
      locked: false,
      error: { kind: "helper_failed", message: "鼠标锁定辅助程序不可用" },
    };
  }
  // Prefer the latest rect/mode, including a game:update-mouse-lock-rect
  // update that arrived while the helper was still starting.
  const normalizedRect = normalizeMouseLockRect(mouseLockRect) || {
    left: 0,
    top: 0,
    right: 1,
    bottom: 1,
  };
  mouseLockRect = normalizedRect;
  mouseLockDesired = true;
  mouseLockHwndHex = hwnd;
  const written = await writeMouseLockCommand(
    child,
    formatMouseLockRequest(hwnd, normalizedRect, mouseLockMode),
  );
  if (version !== mouseLockRequestVersion) return supersededResult();
  if (!written || mouseLockHelper !== child) {
    mouseLockDesired = false;
    mouseLockHwndHex = "";
    return {
      ok: false,
      supported: false,
      locked: false,
      error: { kind: "helper_failed", message: "无法向鼠标锁定辅助程序发送指令" },
    };
  }
  return { ok: true, supported: true, locked: true };
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle("app:get-state", (event) => {
    try {
      if (isGameAppFrame(event)) {
        return {
          ok: true,
          appVersion: EXPERIMENT_VERSION,
          platform: process.platform,
          role: "game",
          fullscreen: Boolean(gameWindow && !gameWindow.isDestroyed() && gameWindow.isFullScreen()),
        };
      }
      if (!isLauncherAppFrame(event)) return forbiddenError();
      return {
        ok: true,
        appVersion: EXPERIMENT_VERSION,
        platform: process.platform,
        role: "launcher",
        session: loadSessionInfo(),
      };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // Renderer log lines are persisted (sanitized) to <data>/logs/app.log.
  // Only accept messages from a known window's top-level wuwa://app page.
  ipcMain.on("app:log", (event, payload) => {
    try {
      const fromLauncher = isLauncherAppFrame(event);
      const fromGame = !fromLauncher && isGameAppFrame(event);
      if (!fromLauncher && !fromGame) return;
      if (typeof payload !== "string" || !payload) return;
      appendAppLog(fromGame ? "game" : "renderer", payload.slice(0, APP_LOG_TEXT_LIMIT));
    } catch {
      // ignore log messages from unexpected senders
    }
  });

  // Game host bridge: only the dedicated game window, after this GUI has
  // successfully started a cloud session, may fetch the minimal login fields
  // required by OnCloudGameLogin. The payload is returned over IPC, never
  // written to app.log.
  ipcMain.handle("game:get-login-bridge", (event) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      if (!gameLaunchGranted || !activeGameSession) {
        return { ok: false, error: { kind: "not_started", message: "尚未成功启动游戏" } };
      }
      const session = requireSession();
      const sdkLogin = session.sdkLogin || {};
      const cuid = String(sdkLogin.cuid ?? "").trim();
      const token = String(sdkLogin.token ?? "").trim();
      if (!cuid || !token) throw new Error("登录会话缺少游戏登录字段");
      const loginInfo = buildGameLoginInfo({
        cuid,
        token,
        username: sdkLogin.username ?? "",
        traceId: getOrCreateGameTraceId(),
      });
      appendAppLog("main", "游戏登录桥接请求：已返回 OnCloudGameLogin 所需信息（内容不记录）");
      return { ok: true, loginInfo };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // The dedicated game window asks main for the dispatch info created by the
  // last successful launch. sdkData/target stay out of the launcher renderer.
  ipcMain.handle("game:get-bootstrap", (event) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      if (!gameLaunchGranted || !activeGameSession) {
        return { ok: false, error: { kind: "not_started", message: "没有可用的启动会话" } };
      }
      const { sdkData, target, options } = activeGameSession;
      if (!sdkData || !target?.ip || !target?.port) {
        return { ok: false, error: { kind: "error", message: "启动信息不完整" } };
      }
      const serverLabel =
        activeGameSession.summary?.serverLabel ||
        formatServerLabel({
          region: activeGameSession.summary?.primaryRegion,
          source: target?.source,
        });
      const serverRegion = activeGameSession.summary?.primaryRegion || "";
      appendAppLog("main", "游戏窗口已读取本次启动信息（sdkData 内容不记录）");
      return {
        ok: true,
        appVersion: EXPERIMENT_VERSION,
        sdkData,
        target,
        options,
        serverLabel,
        serverRegion,
      };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("game:set-mouse-lock", async (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      return await applyGameMouseLock(Boolean(payload?.locked), payload?.rect, payload?.mode);
    } catch (err) {
      return {
        ok: false,
        supported: false,
        locked: false,
        error: serializeError(err),
      };
    }
  });

  ipcMain.handle("game:update-mouse-lock-rect", async (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      const rect = normalizeMouseLockRect(payload?.rect);
      if (!rect) {
        return {
          ok: false,
          error: { kind: "invalid_rect", message: "无效的鼠标锁定画面区域" },
        };
      }
      mouseLockRect = rect;
      if (payload?.mode !== undefined) mouseLockMode = normalizeMouseLockMode(payload.mode);
      if (
        !mouseLockDesired ||
        !mouseLockHelper ||
        mouseLockHelper.exitCode !== null ||
        !mouseLockHwndHex
      ) {
        return { ok: true, active: false };
      }
      const child = mouseLockHelper;
      const written = await writeMouseLockCommand(
        child,
        formatMouseLockRequest(mouseLockHwndHex, rect, mouseLockMode),
      );
      if (!written) {
        return {
          ok: false,
          error: { kind: "helper_failed", message: "无法更新鼠标锁定画面区域" },
        };
      }
      return { ok: true, active: true };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("game:report-status", (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      const allowedPhases = new Set(["connecting", "streaming", "error", "stopped", "info"]);
      const phase = allowedPhases.has(String(payload?.phase)) ? String(payload.phase) : "info";
      const message = sanitizeServerAddressText(String(payload?.message ?? "")).slice(0, 300);
      if (launcherWindow && !launcherWindow.isDestroyed()) {
        sendWindowEvent(launcherWindow, "window:event", { type: "game-status", phase, message });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // The game window switches quality live over its DataChannel, then reports
  // the chosen tier so the launcher dropdown/saved settings follow it.
  ipcMain.handle("game:report-quality", (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      if (!isKnownBitrateGear(payload?.bitrateGear)) {
        return { ok: false, error: { kind: "invalid_quality", message: "无效的画质档位" } };
      }
      const gear = normalizeBitrateGear(payload.bitrateGear);
      if (activeGameSession?.options) activeGameSession.options.bitrateGear = gear;
      const info = getBitrateGearInfo(gear);
      const bitrateRange = formatBitrateRange(activeGameSession?.options?.bitrateRange) ?? "official";
      const modeLabel = gear === 1 && bitrateRange !== "official" ? `动态码率 ${bitrateRange} kbps` : "官方码率";
      if (launcherWindow && !launcherWindow.isDestroyed()) {
        sendWindowEvent(launcherWindow, "window:event", {
          type: "game-quality",
          bitrateGear: gear,
          bitrateRange,
        });
      }
      appendAppLog("game", `游戏窗口报告画质已切换为「${info.label}」（${modeLabel}，档位 ${gear}）`);
      return { ok: true, bitrateGear: gear };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // In-game 画质增强 Beta toggle reports back so the launcher checkbox and
  // saved settings follow it; runtime failures also report false (fallback).
  ipcMain.handle("game:report-super-resolution", (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      if (typeof payload?.enabled !== "boolean") {
        return { ok: false, error: { kind: "invalid_state", message: "无效的画质增强状态" } };
      }
      const enabled = payload.enabled === true;
      if (activeGameSession?.options) activeGameSession.options.superResolution = enabled;
      if (launcherWindow && !launcherWindow.isDestroyed()) {
        sendWindowEvent(launcherWindow, "window:event", { type: "game-super-resolution", enabled });
      }
      appendAppLog("game", `游戏窗口报告画质增强 Beta 已${enabled ? "开启" : "关闭"}`);
      return { ok: true, enabled };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // Official game -> host clipboard requests (ClipBoardCopy / ClipBoard /
  // OnOthers clipboard / ARM_CLIP_DATA0): only the game window may write
  // plain text to the OS clipboard, and the text is never logged.
  ipcMain.handle("game:write-clipboard", (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return forbiddenError();
      const text = payload?.text;
      if (typeof text !== "string" || text.length === 0) {
        return { ok: false, error: { kind: "invalid_text", message: "剪贴板内容为空或无效" } };
      }
      if (text.length > CLIPBOARD_TEXT_LIMIT) {
        return { ok: false, error: { kind: "too_long", message: "剪贴板内容过长" } };
      }
      clipboard.writeText(text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("game:focus-window", (event) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (!gameWindow || gameWindow.isDestroyed()) {
      return { ok: false, error: { kind: "not_open", message: "游戏窗口未打开" } };
    }
    try {
      if (gameWindow.isMinimized()) gameWindow.restore();
      gameWindow.show();
      gameWindow.focus();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  // Launcher asks the game window to stop gracefully (send EXIT / close
  // WebRTC), with a fallback close if its renderer is stuck.
  ipcMain.handle("game:request-stop", (event, payload) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (!gameWindow || gameWindow.isDestroyed()) {
      return { ok: true, requested: false };
    }
    const targetWin = gameWindow;
    const reason = String(payload?.reason ?? "已从启动器停止游戏").slice(0, 200);
    sendWindowEvent(targetWin, "window:event", { type: "stop-request", reason });
    setTimeout(() => {
      if (gameWindow === targetWin && targetWin && !targetWin.isDestroyed()) {
        gameCloseReason = reason || "已停止游戏";
        gameCloseIsError = false;
        try {
          targetWin.close();
        } catch {
          // ignore
        }
      }
    }, 2000);
    return { ok: true, requested: true };
  });

  // Sent by the game renderer after it cleaned up the WebRTC session.
  ipcMain.on("game:notify-closed", (event, payload) => {
    try {
      if (!isGameAppFrame(event)) return;
      const reason = String(payload?.reason ?? "游戏窗口已关闭").slice(0, 300) || "游戏窗口已关闭";
      const isError = Boolean(payload?.isError);
      const win = gameWindow;
      if (!win || win.isDestroyed()) return;
      gameCloseReason = reason;
      gameCloseIsError = isError;
      setTimeout(() => {
        if (win && !win.isDestroyed()) {
          try {
            win.close();
          } catch {
            // ignore
          }
        }
      }, 0);
    } catch {
      // ignore
    }
  });

  ipcMain.handle("session:logout", (event) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (gameBusy()) {
      return { ok: false, error: { kind: "busy", message: "游戏运行中，请先停止游戏再退出登录" } };
    }
    try {
      gameLaunchGranted = false;
      activeGameSession = null;
      clearSession(defaultSessionPath());
      appendAppLog("main", "已退出登录并删除本机会话");
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("session:import-json", (event, payload) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (gameBusy()) {
      return { ok: false, error: { kind: "busy", message: "游戏运行中，请先停止游戏再导入登录信息" } };
    }
    try {
      const text = String(payload?.text ?? "").trim();
      if (!text) throw new Error("请粘贴登录信息 JSON");
      if (text.length > 2 * 1024 * 1024) throw new Error("登录信息 JSON 太大");
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        throw new Error(`JSON 解析失败: ${err.message}`);
      }
      const imported = normalizeImportedLogin(parsed);
      saveLoginSession(imported.sdkLogin);
      gameLaunchGranted = false;
      activeGameSession = null;
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("session:import-file", async (event) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (gameBusy()) {
      return { ok: false, error: { kind: "busy", message: "游戏运行中，请先停止游戏再导入登录信息" } };
    }
    try {
      if (!launcherWindow || launcherWindow.isDestroyed()) throw new Error("窗口不可用");
      const picked = await dialog.showOpenDialog(launcherWindow, {
        title: "选择登录信息 JSON 文件",
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (picked.canceled || !picked.filePaths?.length) return { ok: true, canceled: true };
      if (gameBusy()) {
        return { ok: false, error: { kind: "busy", message: "游戏正在启动或运行中，请先停止游戏再导入登录信息" } };
      }
      const imported = importSessionFile(picked.filePaths[0]);
      saveLoginSession(imported.sdkLogin);
      gameLaunchGranted = false;
      activeGameSession = null;
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("login:send-code", async (event, payload) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    try {
      const phone = String(payload?.phone ?? "").trim();
      if (!phone) throw new Error("请输入手机号");
      const geetest = cleanGeetest(payload?.geetest);
      await sendPhoneCode(phone, { ...(geetest ? { geetest } : {}) });
      return { ok: true, message: "短信验证码已发送" };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("login:verify", async (event, payload) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (gameBusy()) {
      return { ok: false, error: { kind: "busy", message: "游戏运行中，请先停止游戏再登录" } };
    }
    try {
      const phone = String(payload?.phone ?? "").trim();
      const code = String(payload?.code ?? "").trim();
      if (!phone) throw new Error("请输入手机号");
      if (!code) throw new Error("请输入短信验证码");
      const geetest = cleanGeetest(payload?.geetest);
      const login = await fullPhoneLogin({
        phone,
        code,
        ...(geetest ? { geetest } : {}),
      });
      if (gameBusy()) {
        return { ok: false, error: { kind: "busy", message: "游戏正在启动或运行中，请先停止游戏再登录" } };
      }
      const session = saveLoginSession(login.sdkLogin);
      gameLaunchGranted = false;
      activeGameSession = null;
      return { ok: true, session, warnings: login.warnings || [] };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("wallet:get", async (event) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    try {
      const session = requireSession();
      const cloud = await createCloudClient(session);
      const wallet = await cloud.walletInfo();
      return {
        ok: true,
        wallet: summarizeWallet(wallet),
        session: loadSessionInfo(),
      };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("game:start", async (event, payload) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (activeStart) {
      return { ok: false, error: { kind: "busy", message: "已有启动流程正在进行" } };
    }
    if (gameBusy()) {
      return { ok: false, error: { kind: "busy", message: "游戏窗口已打开，请先停止或关闭游戏窗口" } };
    }
    const controller = new AbortController();
    const entry = { controller, startedAt: Date.now() };
    activeStart = entry;
    gameLaunchGranted = false;
    activeGameSession = null;
    let resolveDone;
    entry.done = new Promise((resolve) => {
      resolveDone = resolve;
    });
    const { log, onProgress } = makeProgressLogger();
    try {
      const options = normalizeGameOptions(payload?.options);
      appendAppLog(
        "main",
        `请求启动：${options.width}x${options.height}@${options.fps}fps bitrateGear=${options.bitrateGear} bitrateRange=${formatBitrateRange(options.bitrateRange) ?? "official"} payType=${options.payType} regionModel=${options.regionModel ?? "auto"} superResolution=${options.superResolution ? 1 : 0}`,
      );
      const session = requireSession();
      const prepared = await prepareGame({
        session,
        options,
        signal: controller.signal,
        log,
        onProgress,
      });
      const launchParams = prepared?.launchParams || {};
      appendAppLog(
        "main",
        `云端启动参数已生成：分辨率 ${launchParams.resolution ?? "?"}，bitRate=${launchParams.bitRate ?? "?"}，` +
          `fps=${launchParams.fps ?? "?"}，codecType=${launchParams.codecType ?? "?"}，` +
          `version=${launchParams.version ?? "?"}，bitrateGear=${options.bitrateGear}，bitrateRange=${formatBitrateRange(options.bitrateRange) ?? "official"}`,
      );
      const started = await startAndWait({
        prepared,
        signal: controller.signal,
        log,
        onProgress,
      });
      if (!launcherWindow || launcherWindow.isDestroyed()) {
        appendAppLog("main", "云端已下发成功，但启动器窗口已关闭，未打开游戏窗口");
        return { ok: false, error: { kind: "aborted", message: "启动器窗口已关闭" } };
      }
      const summary = publicStartSummary(prepared, started);
      activeGameSession = {
        sdkData: started.sdkData,
        target: started.gs,
        options,
        summary,
        startedAt: Date.now(),
      };
      gameLaunchGranted = true;
      let created;
      try {
        created = createGameWindow(activeGameSession);
      } catch (createErr) {
        activeGameSession = null;
        gameLaunchGranted = false;
        appendAppLog("main", `创建游戏窗口失败：${createErr?.message || createErr}`);
        return {
          ok: false,
          error: { kind: "error", message: `创建游戏窗口失败：${createErr?.message || createErr}` },
        };
      }
      const layout = created.layout;
      appendAppLog(
        "main",
        `云端下发成功，已打开独立游戏窗口（启动器分辨率 ${options.width}×${options.height}，` +
          `画面区域 ${layout.videoWidth}×${layout.videoHeight} DIP + 底栏 ${layout.toolbarHeight}px，` +
          `窗口内容 ${layout.contentWidth}×${layout.contentHeight} DIP，scale=${layout.scaleFactor}` +
          `${layout.clamped ? "，受屏幕可用区域限制已等比缩小" : ""}；sdkData 内容不记录）`,
      );
      return {
        ok: true,
        mode: "game-window",
        options,
        gameWindow: {
          targetWidth: layout.targetWidth,
          targetHeight: layout.targetHeight,
          contentWidth: layout.contentWidth,
          contentHeight: layout.contentHeight,
          videoWidth: layout.videoWidth,
          videoHeight: layout.videoHeight,
          toolbarHeight: layout.toolbarHeight,
          scaleFactor: layout.scaleFactor,
          clamped: layout.clamped,
        },
      };
    } catch (err) {
      const error = serializeError(err);
      appendAppLog("main", `启动失败：${error?.message || error}`);
      if (error.kind === "aborted") sendGameEvent({ type: "progress", phase: "cancelled", message: "已取消启动" });
      return { ok: false, error };
    } finally {
      if (activeStart === entry) activeStart = null;
      resolveDone();
    }
  });

  ipcMain.handle("game:cancel-start", (event) => {
    if (!isLauncherAppFrame(event)) return forbiddenError();
    if (!activeStart) return { ok: true, aborted: false };
    activeStart.controller.abort();
    return { ok: true, aborted: true };
  });

  ipcMain.handle("window:set-fullscreen", (event, payload) => {
    if (!isGameAppFrame(event)) return forbiddenError();
    const win = gameWindow;
    if (!win || win.isDestroyed()) return { ok: false, fullscreen: false };
    win.setFullScreen(Boolean(payload?.flag));
    return { ok: true, fullscreen: win.isFullScreen() };
  });
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

function launcherMenuTemplate() {
  return [
    {
      label: "编辑",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "窗口",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
  ];
}

function hideLauncherForGame() {
  if (!launcherWindow || launcherWindow.isDestroyed()) return;
  try {
    launcherWindow.hide();
  } catch {
    // ignore hide failures; the game window still opens
  }
}

function showLauncherWindow() {
  if (!launcherWindow || launcherWindow.isDestroyed()) return;
  try {
    if (launcherWindow.isMinimized()) launcherWindow.restore();
    launcherWindow.show();
    launcherWindow.focus();
  } catch {
    // ignore show failures
  }
}

function createLauncherWindow() {
  const win = new BrowserWindow({
    width: 960,
    height: 620,
    minWidth: 860,
    minHeight: 560,
    title: APP_TITLE,
    backgroundColor: "#0b1018",
    autoHideMenuBar: true,
    show: false,
    icon: appIconPath(),
    webPreferences: baseWebPreferences(),
  });
  launcherWindow = win;
  installPermissionHandlers(win.webContents.session);
  try {
    if (typeof win.setMenu === "function") {
      win.setMenu(Menu.buildFromTemplate(launcherMenuTemplate()));
    } else {
      Menu.setApplicationMenu(Menu.buildFromTemplate(launcherMenuTemplate()));
    }
  } catch {
    // menu is optional
  }
  if (typeof win.setMenuBarVisibility === "function") {
    win.setMenuBarVisibility(false);
  }
  attachWindowDiagnostics(win, "launcher");
  attachNavigationPolicy(win, "launcher");
  win.once("ready-to-show", () => {
    if (!smokeFile && !win.isDestroyed()) win.show();
  });
  win.on("closed", () => {
    appendAppLog("window", "启动器窗口已关闭");
    if (activeStart) activeStart.controller.abort();
    if (launcherWindow === win) launcherWindow = null;
    // If a game window is still open it stays usable; closing it later ends
    // the app through window-all-closed.
  });

  const query = smokeFile ? "&smoke=1" : "";
  win.loadURL(`wuwa://app/gui/index.html?role=launcher${query}`);
  return win;
}

function pickDisplayForGameWindow() {
  try {
    if (launcherWindow && !launcherWindow.isDestroyed()) {
      const display = screen.getDisplayMatching(launcherWindow.getBounds());
      if (display) return display;
    }
  } catch {
    // fall through to primary display
  }
  try {
    const point = screen.getCursorScreenPoint();
    return screen.getDisplayNearestPoint(point) || screen.getPrimaryDisplay();
  } catch {
    try {
      return screen.getPrimaryDisplay();
    } catch {
      return null;
    }
  }
}

function createGameWindow(sessionEntry) {
  if (gameWindow && !gameWindow.isDestroyed()) throw new Error("游戏窗口已打开");
  const options = sessionEntry.options || {};
  const targetWidth = Math.max(1, Math.round(Number(options.width) || WELINK.launch.width));
  const targetHeight = Math.max(1, Math.round(Number(options.height) || WELINK.launch.height));
  const display = pickDisplayForGameWindow();
  const workArea = display?.workArea || { x: 0, y: 0, width: targetWidth, height: targetHeight };
  const scaleFactor = Number(display?.scaleFactor) || 1;
  const initialWidth = Math.max(320, Math.round(targetWidth / scaleFactor));
  const initialHeight =
    Math.max(180, Math.round(targetHeight / scaleFactor)) + GAME_STAGE_TOOLBAR_HEIGHT;

  const win = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 320,
    minHeight: 180 + GAME_STAGE_TOOLBAR_HEIGHT,
    useContentSize: true,
    title: `${APP_TITLE} - Game`,
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    show: false,
    icon: appIconPath(),
    webPreferences: baseWebPreferences(),
  });
  gameWindow = win;
  gameCloseReason = "";
  gameCloseIsError = false;
  installPermissionHandlers(win.webContents.session);

  // No menu on the game window: Alt is the in-game show-cursor key and Esc is
  // the in-game menu key, so Electron must not consume them as menu shortcuts.
  try {
    if (typeof win.removeMenu === "function") win.removeMenu();
  } catch {
    // ignore
  }
  try {
    if (typeof win.setMenu === "function") win.setMenu(null);
  } catch {
    // ignore
  }
  try {
    if (typeof win.setMenuBarVisibility === "function") win.setMenuBarVisibility(false);
  } catch {
    // ignore
  }

  let frameWidth = 0;
  let frameHeight = 0;
  try {
    const bounds = win.getBounds();
    const [contentWidth, contentHeight] = win.getContentSize();
    frameWidth = Math.max(0, bounds.width - contentWidth);
    frameHeight = Math.max(0, bounds.height - contentHeight);
  } catch {
    // fall back to zero frame size
  }
  const layout = computeGameWindowLayout({
    width: targetWidth,
    height: targetHeight,
    workArea,
    scaleFactor,
    frameWidth,
    frameHeight,
    toolbarHeight: GAME_STAGE_TOOLBAR_HEIGHT,
  });
  try {
    win.setBounds({ x: layout.x, y: layout.y, width: layout.width, height: layout.height });
  } catch {
    // keep created size if setBounds fails
  }

  attachWindowDiagnostics(win, "game");
  attachNavigationPolicy(win, "game");
  attachFullscreenEvents(win);
  win.once("ready-to-show", () => {
    if (win.isDestroyed()) return;
    hideLauncherForGame();
    win.show();
    win.focus();
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    const reasonName = String(details?.reason || "unknown");
    if (reasonName === "clean-exit" || win.isDestroyed()) return;
    appendAppLog("window", `游戏窗口渲染进程异常退出，正在关闭游戏窗口：${reasonName}`);
    gameCloseReason = `游戏窗口渲染进程异常退出（${reasonName}）`;
    gameCloseIsError = true;
    setTimeout(() => {
      if (!win.isDestroyed()) {
        try {
          win.close();
        } catch {
          // ignore close failures after a renderer crash
        }
      }
    }, 0);
  });
  win.on("closed", () => {
    const reason = gameCloseReason || "游戏窗口已关闭";
    const isError = Boolean(gameCloseIsError);
    stopMouseLockHelper();
    appendAppLog("window", `游戏窗口已关闭：${reason}`);
    if (gameWindow === win) gameWindow = null;
    activeGameSession = null;
    gameLaunchGranted = false;
    gameCloseReason = "";
    gameCloseIsError = false;
    if (launcherWindow && !launcherWindow.isDestroyed()) {
      sendWindowEvent(launcherWindow, "window:event", { type: "game-closed", reason, isError });
      showLauncherWindow();
    }
  });

  win.loadURL("wuwa://app/gui/index.html?role=game");
  return { window: win, layout };
}

// ---------------------------------------------------------------------------
// Smoke test (offline UI/preload check used by CI)
// ---------------------------------------------------------------------------

function writeSmokeResult(file, result) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

function waitForRendererReady(win, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poll);
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error("smoke timeout waiting for renderer ready")),
      timeoutMs,
    );
    const poll = setInterval(async () => {
      if (settled || win.isDestroyed()) return;
      try {
        const ready = await win.webContents.executeJavaScript(
          "Boolean(window.__wuwaReady === true && window.__wuwaSmokeState)",
        );
        if (ready) finish(resolve, true);
      } catch {
        // page may still be loading; keep polling until timeout
      }
    }, 200);
    win.webContents.once("did-fail-load", (_event, code, description, url) => {
      finish(reject, new Error(`renderer load failed (${code} ${description}) ${url}`));
    });
    if (!win.webContents.isLoading()) {
      win.webContents
        .executeJavaScript("Boolean(window.__wuwaReady === true && window.__wuwaSmokeState)")
        .then((ready) => {
          if (ready) finish(resolve, true);
        })
        .catch(() => {});
    }
  });
}

async function runSmokeTest(win, file) {
  let result;
  try {
    await waitForRendererReady(win);
    const info = await win.webContents.executeJavaScript(`(async () => {
      const api = window.wuwaDirect;
      let state = null;
      let stateError = null;
      let bootstrapGated = false;
      try {
        state = api && typeof api.getState === "function" ? await api.getState() : null;
      } catch (err) {
        stateError = String((err && err.message) || err);
      }
      try {
        if (api && typeof api.getGameBootstrap === "function") {
          const boot = await api.getGameBootstrap();
          bootstrapGated = Boolean(
            boot && boot.ok === false && boot.error && boot.error.kind === "forbidden",
          );
        }
      } catch {
        bootstrapGated = false;
      }
      return {
        ready: window.__wuwaReady === true,
        smokeState: window.__wuwaSmokeState || null,
        title: document.title,
        protocol: location.protocol,
        hasRequire: typeof window.require,
        hasProcess: typeof window.process,
        apiKeys: api ? Object.keys(api) : [],
        bootstrapGated,
        state: state
          ? {
              ok: Boolean(state.ok),
              appVersion: state.appVersion,
              role: state.role || "",
              found: Boolean(state.session && state.session.found),
              summaryKeys:
                state.session && state.session.summary ? Object.keys(state.session.summary) : [],
              fullscreen: Boolean(state.fullscreen),
            }
          : null,
        stateError,
      };
    })()`);
    const requiredApi = [
      "getState",
      "loginSendCode",
      "loginVerify",
      "importLoginJson",
      "importLoginFile",
      "logout",
      "getWallet",
      "getGameLoginBridge",
      "getGameBootstrap",
      "reportGameStatus",
      "reportGameQuality",
      "reportGameSuperResolution",
      "writeClipboardText",
      "notifyGameClosed",
      "focusGameWindow",
      "setMouseLock",
      "updateMouseLockRect",
      "requestStopGame",
      "startGame",
      "cancelStart",
      "setFullscreen",
      "onGameEvent",
      "onWindowEvent",
      "log",
    ];
    const missingApi = requiredApi.filter((name) => !info.apiKeys.includes(name));
    const forbiddenSummaryKeys = info.state?.summaryKeys?.filter((key) =>
      ["token", "sdkLogin", "phone"].includes(key),
    ) || [];
    const actualUserData = app.getPath("userData");
    const actualSessionData = app.getPath("sessionData");
    const webrtc = info.smokeState?.webrtc || null;
    let mouseLockHelperOk = process.platform !== "win32";
    if (process.platform === "win32") {
      const helperPath = gameMouseLockHelperPath();
      if (helperPath) {
        try {
          const probe = spawnSync(helperPath, ["--self-test"], {
            timeout: 5000,
            windowsHide: true,
          });
          mouseLockHelperOk = !probe.error && probe.status === 0;
        } catch {
          mouseLockHelperOk = false;
        }
      }
    }
    const checks = {
      protocol: info.protocol === "wuwa:",
      ready: info.ready === true,
      uiReady: Boolean(info.smokeState && info.smokeState.uiReady === true),
      title: String(info.title || "").includes(APP_TITLE),
      preloadApi: missingApi.length === 0,
      noNodeGlobals: info.hasRequire === "undefined" && info.hasProcess === "undefined",
      state: Boolean(info.state && info.state.ok),
      appVersion: info.state?.appVersion === EXPERIMENT_VERSION,
      launcherRole: info.state?.role === "launcher",
      bootstrapGated: info.bootstrapGated === true,
      sessionShape: Boolean(info.state && typeof info.state.found === "boolean" && !info.stateError),
      noSecretInSummary: forbiddenSummaryKeys.length === 0,
      dataDirOk:
        path.resolve(actualUserData) === path.resolve(DATA_DIR) &&
        path.resolve(actualSessionData) === path.resolve(DATA_DIR) &&
        fs.existsSync(DATA_DIR),
      logFileOk: fileHasContent(APP_LOG_FILE),
      mouseLockHelper: mouseLockHelperOk,
      webrtc: Boolean(
        webrtc &&
          webrtc.hasPc === true &&
          webrtc.offerH264 === true &&
          webrtc.offerOpus === true &&
          webrtc.localApplied === true &&
          webrtc.mungeRejected === false &&
          webrtc.fallbackApplied === false &&
          webrtc.sendH264 === true &&
          webrtc.sendOpus === true &&
          webrtc.sendH265 === false &&
          webrtc.localType === "offer" &&
          webrtc.dcState === "connecting",
      ),
    };
    const ok = Object.values(checks).every(Boolean);
    result = {
      ok,
      appVersion: EXPERIMENT_VERSION,
      checks,
      missingApi,
      smokeState: info.smokeState,
      webrtcProbe: webrtc,
      protocol: info.protocol,
      title: info.title,
      sessionFound: info.state?.found ?? null,
      stateRole: info.state?.role ?? null,
      stateError: info.stateError || null,
      logFile: APP_LOG_FILE,
      logFileBytes: fileHasContent(APP_LOG_FILE) ? fs.statSync(APP_LOG_FILE).size : 0,
      dataDir: actualUserData,
      sessionData: actualSessionData,
      expectedDataDir: DATA_DIR,
    };
  } catch (err) {
    result = {
      ok: false,
      appVersion: EXPERIMENT_VERSION,
      error: err?.message || String(err),
    };
  }
  try {
    writeSmokeResult(file, result);
  } catch (writeErr) {
    console.error("[smoke] failed to write result:", writeErr?.message || writeErr);
  }
  app.exit(result.ok ? 0 : 1);
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.setAppUserModelId(APP_ID);

app.whenReady().then(() => {
  appendAppLog(
    "main",
    `应用启动 v${EXPERIMENT_VERSION} electron=${process.versions.electron || "?"} chrome=${process.versions.chrome || "?"} node=${process.versions.node || "?"} platform=${process.platform}/${process.arch} packaged=${Boolean(app.isPackaged)}`,
  );
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerIpc();
  const win = createLauncherWindow();
  if (smokeFile) {
    runSmokeTest(win, smokeFile);
  } else {
    try {
      powerBlockerId = powerSaveBlocker.start("prevent-display-sleep");
    } catch {
      powerBlockerId = null;
    }
  }
});

let quitLogged = false;
app.on("before-quit", (event) => {
  if (!quitLogged) {
    quitLogged = true;
    appendAppLog("main", "应用正在退出");
  }
  releaseGameMouseLock();
  stopMouseLockHelper();
  if (quitInProgress) return;
  if (activeStart) {
    event.preventDefault();
    quitInProgress = true;
    const done = activeStart.done || Promise.resolve();
    activeStart.controller.abort();
    Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3000))]).finally(() => {
      app.quit();
    });
  }
});

app.on("window-all-closed", () => {
  stopMouseLockHelper();
  if (powerBlockerId !== null) {
    try {
      powerSaveBlocker.stop(powerBlockerId);
    } catch {
      // ignore
    }
    powerBlockerId = null;
  }
  app.quit();
});
