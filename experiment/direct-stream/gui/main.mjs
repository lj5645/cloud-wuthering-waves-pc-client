// Electron main process for the CloudWuwaDirect GUI experiment.
// Account tokens stay in this process; the renderer only receives the
// dispatch sdkData needed to run the browser WebRTC handshake itself.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  powerSaveBlocker,
  protocol,
} from "electron";
import { EXPERIMENT_VERSION, H5 } from "../src/constants.mjs";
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const APP_TITLE = "云·鸣潮直连（实验）";
const APP_ID = "com.lj5645.cloud-wuwa-direct";

// Keep session, localStorage/settings and Chromium profile data in <app>/data
// beside CloudWuwaDirect.exe instead of %USERPROFILE% / %APPDATA%.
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

let mainWindow = null;
let powerBlockerId = null;
let activeStart = null;
let quitInProgress = false;
let gameLaunchGranted = false;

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

function isMainAppFrame(event) {
  try {
    const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
    if (!contents || event.sender !== contents) return false;
    const frameUrl = String(event.senderFrame?.url || contents.getURL() || "");
    return frameUrl.startsWith("wuwa://app/");
  } catch {
    return false;
  }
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

// ---------------------------------------------------------------------------
// Renderer events
// ---------------------------------------------------------------------------

function sendEvent(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

function sendGameEvent(payload) {
  sendEvent("game:event", payload);
}

function makeProgressLogger() {
  const log = (line) => {
    const text = String(line ?? "").slice(0, 400);
    sendGameEvent({ type: "log", line: text });
  };
  const onProgress = (event) => {
    sendGameEvent({ type: "progress", ...event });
  };
  return { log, onProgress };
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle("app:get-state", () => ({
    ok: true,
    appVersion: EXPERIMENT_VERSION,
    platform: process.platform,
    fullscreen: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()),
    session: loadSessionInfo(),
  }));

  // Renderer log lines are persisted (sanitized) to <data>/logs/app.log.
  // Only accept messages from this window's own wuwa://app frame.
  ipcMain.on("app:log", (event, payload) => {
    try {
      const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
      if (!contents || event.sender !== contents) return;
      const frameUrl = String(event.senderFrame?.url || contents.getURL() || "");
      if (!frameUrl.startsWith("wuwa://app/")) return;
      if (typeof payload !== "string" || !payload) return;
      appendAppLog("renderer", payload.slice(0, APP_LOG_TEXT_LIMIT));
    } catch {
      // ignore log messages from unexpected senders
    }
  });

  // Game host bridge: only after this GUI has started a cloud session may the
  // renderer fetch the minimal login fields required by OnCloudGameLogin.
  // The payload is returned over IPC, never written to app.log.
  ipcMain.handle("game:get-login-bridge", (event) => {
    try {
      if (!isMainAppFrame(event)) return { ok: false, error: { kind: "forbidden", message: "非法调用来源" } };
      if (!gameLaunchGranted) {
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

  ipcMain.handle("session:logout", () => {
    try {
      gameLaunchGranted = false;
      clearSession(defaultSessionPath());
      appendAppLog("main", "已退出登录并删除本机会话");
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("session:import-json", (_, payload) => {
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
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("session:import-file", async () => {
    try {
      if (!mainWindow) throw new Error("窗口不可用");
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: "选择登录信息 JSON 文件",
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (picked.canceled || !picked.filePaths?.length) return { ok: true, canceled: true };
      const imported = importSessionFile(picked.filePaths[0]);
      saveLoginSession(imported.sdkLogin);
      gameLaunchGranted = false;
      return { ok: true, session: loadSessionInfo() };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("login:send-code", async (_, payload) => {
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

  ipcMain.handle("login:verify", async (_, payload) => {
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
      const session = saveLoginSession(login.sdkLogin);
      gameLaunchGranted = false;
      return { ok: true, session, warnings: login.warnings || [] };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  });

  ipcMain.handle("wallet:get", async () => {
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

  ipcMain.handle("game:start", async (_, payload) => {
    if (activeStart) {
      return { ok: false, error: { kind: "busy", message: "已有启动流程正在进行" } };
    }
    const controller = new AbortController();
    const entry = { controller, startedAt: Date.now() };
    activeStart = entry;
    gameLaunchGranted = false;
    let resolveDone;
    entry.done = new Promise((resolve) => {
      resolveDone = resolve;
    });
    const { log, onProgress } = makeProgressLogger();
    try {
      const options = payload?.options || {};
      appendAppLog(
        "main",
        `请求启动：${Number(options.width) || "?"}x${Number(options.height) || "?"}@${Number(options.fps) || "?"}fps bitrateGear=${options.bitrateGear ?? "?"} payType=${String(options.payType ?? "?").slice(0, 16)} regionModel=${options.regionModel ?? "?"}`,
      );
      const session = requireSession();
      const prepared = await prepareGame({
        session,
        options: payload?.options || {},
        signal: controller.signal,
        log,
        onProgress,
      });
      const started = await startAndWait({
        prepared,
        signal: controller.signal,
        log,
        onProgress,
      });
      const summary = publicStartSummary(prepared, started);
      appendAppLog("main", "云端下发成功，准备在渲染进程建立 WebRTC 直连");
      gameLaunchGranted = true;
      return {
        ok: true,
        sdkData: started.sdkData,
        target: started.gs,
        ...summary,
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

  ipcMain.handle("game:cancel-start", () => {
    if (!activeStart) return { ok: true, aborted: false };
    activeStart.controller.abort();
    return { ok: true, aborted: true };
  });

  ipcMain.handle("window:set-fullscreen", (_, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, fullscreen: false };
    mainWindow.setFullScreen(Boolean(payload?.flag));
    return { ok: true, fullscreen: mainWindow.isFullScreen() };
  });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function registerMenu() {
  const template = [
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
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconFile = path.join(APP_ROOT, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
  const icon = fs.existsSync(iconFile) ? iconFile : undefined;
  registerMenu();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 660,
    title: APP_TITLE,
    backgroundColor: "#0b1018",
    autoHideMenuBar: true,
    show: false,
    icon,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      webSecurity: true,
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  if (typeof mainWindow.setMenuBarVisibility === "function") {
    mainWindow.setMenuBarVisibility(false);
  }
  const windowContents = mainWindow.webContents;
  windowContents.on("did-finish-load", () => {
    appendAppLog("window", "主界面加载完成");
  });
  windowContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    appendAppLog(
      "window",
      `界面加载失败 code=${code} ${String(description || "").slice(0, 80)} main=${Boolean(isMainFrame)} url=${String(url || "").slice(0, 160)}`,
    );
  });
  windowContents.on("preload-error", (_event, preloadPath, error) => {
    appendAppLog(
      "window",
      `preload 错误 ${path.basename(String(preloadPath || "?"))}: ${error?.message || error}`,
    );
  });
  windowContents.on("render-process-gone", (_event, details) => {
    appendAppLog(
      "window",
      `渲染进程退出 reason=${details?.reason || "?"} exitCode=${details?.exitCode ?? "?"}`,
    );
  });
  windowContents.on("unresponsive", () => {
    appendAppLog("window", "窗口无响应");
  });

  // Chromium asks the embedder before granting pointer lock (mouse capture for
  // the game). Only allow pointer lock/fullscreen for this window's wuwa page.
  const allowedPermissions = new Set(["pointerLock", "fullscreen"]);
  const ownContents = mainWindow.webContents;
  const ses = ownContents.session;
  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(webContents === ownContents && allowedPermissions.has(permission));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const own = !webContents || webContents === ownContents;
    const requestingUrl = String(details?.requestingUrl || requestingOrigin || "");
    const fromApp =
      !requestingUrl ||
      requestingUrl === "wuwa://app" ||
      requestingUrl.startsWith("wuwa://app/");
    return own && fromApp && allowedPermissions.has(permission);
  });

  mainWindow.once("ready-to-show", () => {
    if (!smokeFile && mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!String(url).startsWith("wuwa://app/")) event.preventDefault();
  });
  mainWindow.on("enter-full-screen", () => sendEvent("window:event", { type: "fullscreen", fullscreen: true }));
  mainWindow.on("leave-full-screen", () => sendEvent("window:event", { type: "fullscreen", fullscreen: false }));
  mainWindow.on("closed", () => {
    appendAppLog("window", "主窗口已关闭");
    if (activeStart) activeStart.controller.abort();
    if (mainWindow) mainWindow = null;
  });

  const query = smokeFile ? "?smoke=1" : "";
  mainWindow.loadURL(`wuwa://app/gui/index.html${query}`);
  return mainWindow;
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
      try {
        state = api && typeof api.getState === "function" ? await api.getState() : null;
      } catch (err) {
        stateError = String((err && err.message) || err);
      }
      return {
        ready: window.__wuwaReady === true,
        smokeState: window.__wuwaSmokeState || null,
        title: document.title,
        protocol: location.protocol,
        hasRequire: typeof window.require,
        hasProcess: typeof window.process,
        apiKeys: api ? Object.keys(api) : [],
        state: state
          ? {
              ok: Boolean(state.ok),
              appVersion: state.appVersion,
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
    const checks = {
      protocol: info.protocol === "wuwa:",
      ready: info.ready === true,
      uiReady: Boolean(info.smokeState && info.smokeState.uiReady === true),
      title: String(info.title || "").includes("云·鸣潮"),
      preloadApi: missingApi.length === 0,
      noNodeGlobals: info.hasRequire === "undefined" && info.hasProcess === "undefined",
      state: Boolean(info.state && info.state.ok),
      appVersion: info.state?.appVersion === EXPERIMENT_VERSION,
      sessionShape: Boolean(info.state && typeof info.state.found === "boolean" && !info.stateError),
      noSecretInSummary: forbiddenSummaryKeys.length === 0,
      dataDirOk:
        path.resolve(actualUserData) === path.resolve(DATA_DIR) &&
        path.resolve(actualSessionData) === path.resolve(DATA_DIR) &&
        fs.existsSync(DATA_DIR),
      logFileOk: fileHasContent(APP_LOG_FILE),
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
  registerAppProtocol();
  registerIpc();
  const win = createWindow();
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
