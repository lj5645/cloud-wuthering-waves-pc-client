import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { EXPERIMENT_VERSION } from "../src/constants.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function matchAll(text, pattern, group = 1) {
  return Array.from(text.matchAll(pattern), (match) => match[group]);
}

test("package.json version and electron-builder settings match the GUI app", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, EXPERIMENT_VERSION);
  assert.equal(pkg.main, "gui/main.mjs");
  assert.equal(pkg.type, "module");
  assert.match(pkg.scripts.start, /electron \./);
  assert.match(pkg.scripts.smoke, /electron \. --smoke-test/);
  assert.match(pkg.scripts["dist:win"], /electron-builder/);
  assert.match(pkg.scripts["dist:win"], /--win zip/);
  assert.equal(pkg.devDependencies.electron, "45.8.2");
  assert.equal(pkg.devDependencies["electron-builder"], "26.18.0");
  assert.equal(pkg.build.appId, "com.lj5645.cloud-wuwa-direct");
  assert.equal(pkg.build.productName, "CloudWuwaDirect");
  assert.equal(pkg.build.win.executableName, "CloudWuwaDirect");
  assert.equal(pkg.build.win.icon, "build/icon.ico");
  assert.equal(pkg.build.artifactName, "cloud-wuwa-direct-${version}-win-${arch}.${ext}");
  assert.equal(pkg.build.win.target[0].target, "zip");
  assert.deepEqual(pkg.build.extraResources, [
    {
      from: "build/native/CloudWuwaMouseLock.exe",
      to: "native/CloudWuwaMouseLock.exe",
    },
  ]);
  assert.ok(pkg.build.files.includes("gui/**/*"));
  assert.ok(pkg.build.files.includes("src/**/*"));
});

test("GUI files, icons and imports are present", () => {
  for (const file of [
    "gui/main.mjs",
    "gui/preload.cjs",
    "gui/renderer.mjs",
    "gui/index.html",
    "gui/style.css",
    "gui/assets/logo-pc.svg",
    "build/icon.ico",
    "build/icon.png",
    "src/browser-protocol.mjs",
    "src/browser-input.mjs",
    "src/game-flow.mjs",
    "src/storage.mjs",
    "src/diagnostics.mjs",
    "src/log-sanitize.mjs",
    "src/window-layout.mjs",
    "src/server-label.mjs",
    "src/quality.mjs",
    "native/MouseLock.cs",
  ]) {
    assert.ok(exists(file), `missing ${file}`);
  }
  const main = read("gui/main.mjs");
  assert.match(main, /preload:\s*path\.join\(__dirname,\s*"preload\.cjs"\)/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /setPermissionCheckHandler/);
  assert.match(main, /wuwa:\/\/app\/gui\/index\.html/);
  assert.match(main, /from "\.\.\/src\/window-layout\.mjs"/);
  assert.match(main, /computeGameWindowLayout/);
  assert.match(main, /GAME_STAGE_TOOLBAR_HEIGHT/);
  assert.match(main, /from "\.\.\/src\/server-label\.mjs"/);
  assert.match(main, /CloudWuwaMouseLock\.exe/);
});

test("data directory is stored beside the main program, not under the user profile", () => {
  const main = read("gui/main.mjs");
  const h5login = read("src/h5login.mjs");
  const cli = read("cli.mjs");
  assert.match(main, /from "\.\.\/src\/storage\.mjs"/);
  assert.match(main, /resolveElectronDataDir\(/);
  assert.match(main, /setDataDir\(DATA_DIR\)/);
  assert.match(main, /fs\.mkdirSync\(DATA_DIR,\s*\{\s*recursive:\s*true\s*\}\)/);
  assert.match(main, /app\.setPath\("userData",\s*DATA_DIR\)/);
  assert.match(main, /app\.setPath\("sessionData",\s*DATA_DIR\)/);
  assert.match(main, /app\.setPath\(name,\s*dir\)/);
  assert.match(main, /path\.join\(DATA_DIR,\s*"smoke_result\.txt"\)/);
  assert.match(main, /dataDirOk/);
  assert.doesNotMatch(main, /getPath\("appData"\)|getPath\("temp"\)|\bhomedir\b/);
  assert.doesNotMatch(h5login, /node:os|homedir|\.cloud-wuwa-direct/);
  assert.match(h5login, /getDataDir\(\),\s*"session\.json"/);
  assert.doesNotMatch(cli, /node:os|homedir|os\.tmpdir/);
  assert.match(cli, /getDataDir\(\)/);
  assert.match(cli, /默认 <主程序目录>\/data\/session\.json/);
});

test("renderer DOM ids all exist in index.html", () => {
  const html = read("gui/index.html");
  const renderer = read("gui/renderer.mjs");
  const htmlIds = new Set(matchAll(html, /\bid="([^"]+)"/g));
  const queriedIds = matchAll(renderer, /\$\("([^"]+)"\)/g);
  assert.ok(queriedIds.length > 30);
  const missing = queriedIds.filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, []);
  assert.match(html, /<script type="module" src="renderer\.mjs"><\/script>/);
  assert.match(html, /href="style\.css"/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /unsafe-eval/);
});

test("preload invoke/event channels are handled by the main process", () => {
  const preload = read("gui/preload.cjs");
  const main = read("gui/main.mjs");
  const invoked = matchAll(preload, /invoke\("([^"]+)"/g);
  const listened = matchAll(preload, /ipcRenderer\.on\("([^"]+)"/g);
  const sentFromPreload = matchAll(preload, /ipcRenderer\.send\("([^"]+)"/g);
  const handled = new Set(matchAll(main, /ipcMain\.handle\("([^"]+)"/g));
  const handledOn = new Set(matchAll(main, /ipcMain\.on\("([^"]+)"/g));
  const sent = new Set(matchAll(main, /sendWindowEvent\([^,]+,\s*"([^"]+)"/g));
  assert.ok(invoked.length >= 10);
  assert.deepEqual(invoked.filter((channel) => !handled.has(channel)), []);
  assert.ok(listened.includes("game:event"));
  assert.ok(listened.includes("window:event"));
  assert.ok(sent.has("game:event"));
  assert.ok(sent.has("window:event"));
  assert.deepEqual(listened.filter((channel) => !sent.has(channel)), []);
  assert.ok(sentFromPreload.includes("app:log"));
  assert.ok(sentFromPreload.includes("game:notify-closed"));
  assert.deepEqual(sentFromPreload.filter((channel) => !handledOn.has(channel)), []);
  for (const channel of [
    "game:get-bootstrap",
    "game:report-status",
    "game:set-mouse-lock",
    "game:update-mouse-lock-rect",
    "game:focus-window",
    "game:request-stop",
    "game:cancel-start",
    "window:set-fullscreen",
  ]) {
    assert.ok(handled.has(channel), `main must handle ${channel}`);
  }
  assert.ok(handledOn.has("game:notify-closed"));
  assert.match(preload, /setMouseLock: \(payload\) => invoke\("game:set-mouse-lock", payload\)/);
  assert.match(preload, /updateMouseLockRect: \(payload\) => invoke\("game:update-mouse-lock-rect", payload\)/);
});

test("runtime logs persist under data/logs/app.log without any on-screen log UI", () => {
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");
  const renderer = read("gui/renderer.mjs");
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  assert.match(main, /from "\.\.\/src\/log-sanitize\.mjs"/);
  assert.match(main, /path\.join\(DATA_DIR, "logs"\)/);
  assert.match(main, /path\.join\(LOG_DIR, "app\.log"\)/);
  assert.match(main, /function appendAppLog\(/);
  assert.match(main, /sanitizeLogText\(text, APP_LOG_TEXT_LIMIT\)/);
  assert.match(main, /ipcMain\.on\("app:log"/);
  assert.match(main, /event\.sender !== contents/);
  assert.match(main, /frame !== contents\.mainFrame/);
  assert.match(main, /parseAppUrl\(frameUrl\)/);
  assert.match(
    main,
    /const fromLauncher = isLauncherAppFrame\(event\);[\s\S]*?const fromGame = !fromLauncher && isGameAppFrame\(event\);[\s\S]*?appendAppLog\(fromGame \? "game" : "renderer", payload\.slice\(0, APP_LOG_TEXT_LIMIT\)\);/,
  );
  assert.match(main, /logFileOk:/);
  assert.match(main, /webrtcProbe:/);
  assert.match(preload, /log:\s*\(line\)\s*=>\s*ipcRenderer\.send\("app:log"/);
  assert.match(renderer, /function logLine\(text\)/);
  assert.match(renderer, /api\.log\(line\)/);
  assert.match(renderer, /formatSdpSummary/);
  assert.match(renderer, /formatStatsSummary/);
  assert.doesNotMatch(renderer, /logLines|renderLogViews|setStageLogOpen|isStageLogDrawerOpen/);
  assert.doesNotMatch(
    renderer,
    /btnClearLog|btnOverlayLog|btnStageLog|btnCloseStageLog|stageLogPanel|stageLogOutput|logOutput/,
  );
  assert.match(html, /<video id="gameVideo"[^>]*autoplay muted playsinline/);
  assert.doesNotMatch(html, /data\\logs\\app\.log/);
  assert.doesNotMatch(html, /启动器只负责登录与启动/);
  for (const id of [
    "btnFullscreen",
    "logOutput",
    "btnClearLog",
    "btnOverlayLog",
    "btnStageLog",
    "btnCloseStageLog",
    "stageLogPanel",
    "stageLogOutput",
  ]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `obsolete on-screen UI #${id} must be removed`);
  }
  assert.doesNotMatch(css, /\.stage-log-panel|\.stage-log-head|\.stage-log-output|\.log-output|\.log-card/);
  assert.match(css, /\.overlay-actions\s*\{/);
});

test("renderer uses browser WebRTC/signaling modules without Node globals", () => {
  const renderer = read("gui/renderer.mjs");
  assert.match(renderer, /new RTCPeerConnection\(\)/);
  assert.match(renderer, /createDataChannel\("welink"\)/);
  assert.match(renderer, /pc\.ondatachannel\s*=\s*\(event\)\s*=>/);
  assert.match(renderer, /setupRemoteDataChannel\(rt,\s*event\.channel\)/);
  assert.match(renderer, /channel\.binaryType\s*=\s*"arraybuffer"/);
  assert.match(renderer, /data instanceof Blob/);
  assert.match(renderer, /收到云端 protoVersion/);
  assert.match(renderer, /addTransceiver\("video",\s*\{\s*direction:\s*"sendrecv"\s*\}\)/);
  assert.match(renderer, /addTransceiver\("audio",\s*\{\s*direction:\s*"sendrecv"\s*\}\)/);
  assert.match(renderer, /new WebSocket\(WELINK\.signalDomain \+ WELINK\.signalingPath\)/);
  assert.match(renderer, /gsUrl:\s*`ws:\/\/\$\{target\.ip\}:\$\{target\.port\}`/);
  assert.match(renderer, /connected to gs/);
  assert.match(renderer, /dc\.send\("READY"\)/);
  assert.match(renderer, /HEARTBEAT_BYTES/);
  assert.match(renderer, /EXIT_BYTES/);
  assert.ok(!/requestPointerLock|exitPointerLock|pointerLock(?:Element|Pending|ed)|pointerlock(?:change|error)/i.test(renderer));
  assert.match(renderer, /from "\.\.\/src\/diagnostics\.mjs"/);
  assert.match(renderer, /prepareOfferSdps/);
  assert.match(renderer, /scheduleStreamDiagnostics/);
  assert.match(renderer, /smokeWebrtcProbe/);
  assert.match(renderer, /gameVideo\.muted\s*=\s*true/);
  assert.ok(!/waitForIceGathering|appendCandidatesToFirstMediaBrowser/.test(renderer));
  assert.ok(!/\brequire\(/.test(renderer));
  assert.ok(!/\bprocess\./.test(renderer));
  assert.ok(!/from\s+["']node:/.test(renderer));
});

test("renderer follows the official LocalIm/ChannelType handshake and sends input without requiring pointer lock", () => {
  const renderer = read("gui/renderer.mjs");
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const proto = read("src/browser-protocol.mjs");
  const input = read("src/browser-input.mjs");
  assert.match(renderer, /buildLocalImCmdBytes/);
  assert.match(renderer, /buildChannelTypeCmdBytes/);
  assert.match(renderer, /buildInterceptAppCmdBytes/);
  assert.match(renderer, /buildLocalImCmdBytes\(\)[\s\S]*buildChannelTypeCmdBytes\(\)[\s\S]*buildPackedDataCmdBytes\(/);
  assert.match(renderer, /function maybeSendInterceptApp/);
  assert.match(renderer, /function handleCursorCommand/);
  assert.match(renderer, /function applyGameCursorStyle/);
  assert.match(renderer, /function canSendGameInput/);
  assert.match(renderer, /function updateMouseFromEvent/);
  assert.match(renderer, /computeVideoContentRect/);
  assert.match(renderer, /case "no_input_notify"/);
  assert.match(renderer, /case "cursor"/);
  assert.match(renderer, /case "server_note"/);
  assert.match(renderer, /已开始向云端发送键鼠输入（CtrlMsg）/);
  assert.match(renderer, /键鼠输入已发送（最近 5 秒）/);
  assert.match(renderer, /cursorStatus/);
  assert.match(renderer, /rt\.cursorStatus === "hide"/);
  assert.ok(!/pointerLock/i.test(html));
  assert.ok(!/btnStageLock|pointerLock/i.test(css));
  assert.match(proto, /export function parseCursorIcon/);
  assert.match(proto, /export function buildLocalImCmdBytes/);
  assert.match(proto, /export function buildChannelTypeCmdBytes/);
  assert.match(proto, /export function buildInterceptAppCmdBytes/);
  assert.match(input, /export function computeVideoContentRect/);
  assert.match(html, /id="gameVideo"/);
  // Input handlers are gated on playing/DataChannel, not on Pointer Lock.
  // F11 is the only host shortcut; Escape/Alt are forwarded as CtrlMsg keys,
  // while Win+Shift is the deliberate native mouse-lock toggle chord.
  const inputSection = renderer.slice(
    renderer.indexOf("function onKeyDown(event)"),
    renderer.indexOf("function onMouseMove(event)"),
  );
  assert.ok(inputSection.length > 1000);
  assert.ok(!/requestPointerLock|exitPointerLock|pointerLock/i.test(inputSection));
  assert.match(inputSection, /canSendGameInput\(rt\)/);
  assert.match(inputSection, /sendInputEntries\(/);
  assert.match(inputSection, /if \(isGameRole && event\.key === "F11"\)/);
  assert.match(inputSection, /if \(isGameRole && event\.key === "F11"\) return;/);
  assert.match(inputSection, /toggleFullscreen\(\)/);
  assert.match(renderer, /async function toggleFullscreen\(\) \{\s*if \(!isGameRole \|\| !api\) return;/);
  assert.doesNotMatch(inputSection, /event\.(?:altKey|ctrlKey|metaKey)/);
  assert.doesNotMatch(inputSection, /Escape|event\.key === "Alt"|event\.code === "Escape"/);
  assert.match(renderer, /function modifierKeyId\(event\)/);
  assert.match(renderer, /function chordModifiersHeld\(\)/);
  assert.match(renderer, /function modifierKeyId\(event\) \{\s*return normalizeChordModifierKey\(event\);/);
  assert.match(renderer, /function chordModifiersHeld\(\) \{\s*return isMouseLockChordHeld\(heldModifierKeys\);/);
  assert.match(input, /export function normalizeChordModifierKey\(event\)/);
  assert.match(input, /export function isMouseLockChordHeld\(heldKeys\)/);
  assert.match(inputSection, /if \(chordModifiersHeld\(\)\)/);
  assert.match(inputSection, /toggleMouseLockFromChord\(\)/);
  assert.match(renderer, /function toggleMouseLockFromChord\(\)[\s\S]*?releaseAllInputs\(rt\)/);
  assert.match(renderer, /Esc\/Alt 原样发送给游戏/);
  assert.match(input, /Escape:\s*27,/);
  assert.match(input, /if \(code === "AltLeft"\) return 164;/);
  assert.match(input, /if \(code === "AltRight"\) return 165;/);
  assert.match(html, /Esc\/Alt 原样发送给游戏/);
  assert.ok(!/Ctrl\+Alt/.test(html));
  const toolbarStart = html.indexOf('<div class="stage-toolbar">');
  assert.ok(toolbarStart > 0);
  const hintIndex = html.indexOf('id="inputHint"');
  assert.ok(hintIndex > toolbarStart, "input hint must live in the bottom toolbar, not the video overlay");
  assert.ok(!html.slice(html.indexOf('id="videoStage"'), toolbarStart).includes('id="inputHint"'));
  assert.match(html, /id="inputHint"[\s\S]*?鼠标已居中锁定在画面内（Win\+Shift 释放\/重新锁定）[\s\S]*?Esc\/Alt 原样发送给游戏[\s\S]*?F11 全屏/);
  assert.match(css, /\.stage-toolbar\s*\{[\s\S]*?flex:\s*0 0 48px;[\s\S]*?height:\s*48px;/);
  assert.match(css, /\.input-hint\s*\{[\s\S]*?flex:\s*0 1 auto;/);
});

test("host game login bridge is gated by main, persistent, and never logs credentials", () => {
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");
  assert.match(main, /GAME_BRIDGE_FILE = path\.join\(DATA_DIR, "game_bridge\.json"\)/);
  assert.match(main, /function getOrCreateGameTraceId\(\)/);
  assert.match(main, /ipcMain\.handle\("game:get-login-bridge"/);
  assert.match(main, /if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(main, /if \(!gameLaunchGranted \|\| !activeGameSession\)/);
  assert.match(main, /const loginInfo = buildGameLoginInfo\(/);
  assert.match(main, /游戏登录桥接请求：已返回 OnCloudGameLogin 所需信息（内容不记录）/);
  assert.match(main, /ipcMain\.handle\("game:get-login-bridge"[\s\S]*?return \{ ok: true, loginInfo \}/);
  assert.match(main, /"getGameLoginBridge"/);
  assert.match(preload, /getGameLoginBridge: \(\) => invoke\("game:get-login-bridge"\)/);
  assert.ok(!/appendAppLog\([^)]*(?:loginInfo|sdkLogin|\.Token|\.token|\.Uid|\.cuid)/.test(main));
});

test("renderer implements official host login replies, game app-data and first-frame settings", () => {
  const renderer = read("gui/renderer.mjs");
  const proto = read("src/browser-protocol.mjs");
  assert.match(renderer, /buildDataToGameWithKeyCmdBytes/);
  assert.match(renderer, /function sendAppDataWithKey/);
  assert.match(renderer, /function handleServerData/);
  assert.match(renderer, /function sendCloudGameLoginReply/);
  assert.match(renderer, /function sendPreLaunchLoginReply/);
  assert.match(renderer, /function queueLoginBridgeReply/);
  assert.match(renderer, /api\.getGameLoginBridge\(\)/);
  assert.match(renderer, /sendAppDataWithKey\(rt, "OnCloudGameLogin"/);
  assert.match(renderer, /sendAppDataWithKey\(rt, "SetIsWebPlatform", "1"/);
  assert.match(renderer, /sendAppDataWithKey\(rt, "OnCloudGameLoginPreLaunch"/);
  assert.match(renderer, /"OnGamePadDeviceChange"/);
  assert.match(renderer, /if \(!rt\.isPreopen\) return;/);
  assert.match(renderer, /function sendCloudGameLoginReply[\s\S]*?if \(rt\.isPreopen === 1\) return;/);
  assert.match(renderer, /function handleRawGameDataBytes/);
  assert.match(renderer, /parseBusinessDataPayload/);
  assert.match(renderer, /classifyRawGameData/);
  assert.match(renderer, /function handleGameMessageText/);
  assert.match(renderer, /case "RequestLogin"/);
  assert.match(renderer, /case "RequestLoginPreLaunch"/);
  assert.match(renderer, /case "RequestGamePadDevice"/);
  assert.match(proto, /case "来自游戏的数据"/);
  assert.match(proto, /case "BusinessData"/);
  assert.match(renderer, /case "confirm"/);
  assert.match(renderer, /case "confirm_ack"/);
  assert.match(renderer, /handleRawGameDataBytes\(rt, bytes\)/);
  assert.match(renderer, /case "pipe_state"/);
  assert.match(renderer, /queueLoginBridgeReply\(rt, "prelaunch"\)/);
  assert.match(renderer, /sendGameResolutionSetting\(rt, "pipe"\)/);
  assert.match(renderer, /case "client_resolution"/);
  assert.match(renderer, /queueLoginBridgeReply\(rt, "prelaunch"\)/);
  assert.doesNotMatch(renderer, /queueLoginBridgeReply\(rt, "prelaunch", \{/);
  assert.match(renderer, /case "game_state"/);
  assert.match(renderer, /function applyFirstFrameSettings/);
  assert.match(renderer, /buildResetVideoBitrateCmdBytes\(gear\.upperLimit\)/);
  assert.match(renderer, /buildAutoBitrateAdjustCmdBytes\(gear\.lowerLimit\)/);
  assert.match(renderer, /buildSetFpsCmdBytes\(fps\)/);
  assert.match(renderer, /buildSetGameResolutionCmdBytes\(physical\.width, physical\.height\)/);
  assert.match(renderer, /sendGameResolutionSetting\(rt, "repeat"\)/);
  assert.match(renderer, /}, 3000\);/);
  assert.match(renderer, /function getGameVideoResolution\(rt\)/);
  assert.match(
    renderer,
    /function getGameVideoResolution\(rt\)[\s\S]*?const options = rt\?\.options \|\| state\.currentOptions \|\| \{\};[\s\S]*?Number\(options\.width\)[\s\S]*?Number\(options\.height\)/,
  );
  assert.match(renderer, /function getPhysicalResolutionForGame\(rt\)[\s\S]*?return getGameVideoResolution\(rt\)/);
  assert.match(renderer, /const sdpResolution = getGameVideoResolution\(rt\);/);
  assert.doesNotMatch(renderer, /computePhysicalResolution\(/);
  assert.doesNotMatch(renderer, /Number\(ui\.gameVideo\?\.videoWidth\)/);
  assert.doesNotMatch(renderer, /Number\(ui\.gameVideo\?\.clientWidth\)/);
  assert.match(renderer, /登录内容不记录/);
  assert.ok(!/logLine\([^)]*(?:loginInfo|\.Token|\.token|\.Uid|\.cuid)/.test(renderer));
});

test("launcher and dedicated game window are isolated, role-scoped and size to the target resolution", () => {
  const main = read("gui/main.mjs");
  const renderer = read("gui/renderer.mjs");
  const preload = read("gui/preload.cjs");
  const html = read("gui/index.html");
  const css = read("gui/style.css");

  // Role-scoped URLs and frame checks.
  assert.match(main, /win\.loadURL\(`wuwa:\/\/app\/gui\/index\.html\?role=launcher\$\{query\}`\)/);
  assert.match(main, /win\.loadURL\("wuwa:\/\/app\/gui\/index\.html\?role=game"\)/);
  assert.match(main, /function isWindowAppFrame\(event, win, expectedRole\)/);
  assert.match(main, /event\.sender !== contents/);
  assert.match(main, /frame !== contents\.mainFrame/);
  assert.match(main, /parseAppUrl\(frameUrl\)/);
  assert.match(main, /return isWindowAppFrame\(event, launcherWindow, "launcher"\)/);
  assert.match(main, /return isWindowAppFrame\(event, gameWindow, "game"\)/);

  // Launcher state never includes WebRTC bootstrap secrets; only the game
  // renderer may fetch them after a successful launch.
  const stateHandler = main.slice(
    main.indexOf('ipcMain.handle("app:get-state"'),
    main.indexOf('ipcMain.on("app:log"'),
  );
  assert.match(stateHandler, /role: "launcher"/);
  assert.match(stateHandler, /role: "game"/);
  assert.doesNotMatch(stateHandler, /sdkData|\btarget\b/);
  assert.match(
    main,
    /ipcMain\.handle\("game:get-bootstrap"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?if \(!gameLaunchGranted \|\| !activeGameSession\)[\s\S]*?return \{ ok: true, appVersion: EXPERIMENT_VERSION, sdkData, target, options, serverLabel \};/,
  );
  assert.match(main, /游戏窗口已读取本次启动信息（sdkData 内容不记录）/);
  assert.match(main, /ipcMain\.handle\("game:report-status"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(main, /ipcMain\.handle\("game:focus-window"[\s\S]*?if \(!isLauncherAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(main, /ipcMain\.handle\("game:request-stop"[\s\S]*?if \(!isLauncherAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(main, /ipcMain\.on\("game:notify-closed"[\s\S]*?if \(!isGameAppFrame\(event\)\) return;/);

  const startHandler = main.slice(
    main.indexOf('ipcMain.handle("game:start"'),
    main.indexOf('ipcMain.handle("game:cancel-start"'),
  );
  assert.ok(startHandler.length > 1000);
  assert.match(startHandler, /activeGameSession = \{[\s\S]*?sdkData: started\.sdkData,[\s\S]*?target: started\.gs,/);
  assert.match(startHandler, /const summary = publicStartSummary\(prepared, started\);/);
  assert.match(startHandler, /created = createGameWindow\(activeGameSession\)/);
  const normalizedStart = startHandler.replace(/\r\n/g, "\n");
  const startReturn = normalizedStart.slice(normalizedStart.indexOf("return {\n        ok: true,\n        mode: \"game-window\""));
  assert.ok(startReturn.length > 100);
  assert.match(startReturn, /mode: "game-window"/);
  assert.match(startReturn, /gameWindow: \{/);
  assert.match(startReturn, /videoWidth: layout\.videoWidth/);
  assert.match(startReturn, /videoHeight: layout\.videoHeight/);
  assert.match(startReturn, /toolbarHeight: layout\.toolbarHeight/);
  assert.doesNotMatch(startReturn, /sdkData|\btarget\b|packedData|token|cuid/i);
  assert.match(startHandler, /画面区域 \$\{layout\.videoWidth\}×\$\{layout\.videoHeight\} DIP \+ 底栏 \$\{layout\.toolbarHeight\}px/);

  // Game window is measured against the display work area and the selected
  // target resolution, using DIP content size and preserving aspect ratio.
  assert.match(main, /const display = screen\.getDisplayMatching\(launcherWindow\.getBounds\(\)\);/);
  assert.match(main, /useContentSize:\s*true/);
  assert.match(main, /frameWidth = Math\.max\(0, bounds\.width - contentWidth\);/);
  assert.match(main, /frameHeight = Math\.max\(0, bounds\.height - contentHeight\);/);
  assert.match(main, /const layout = computeGameWindowLayout\(\{/);
  assert.match(main, /toolbarHeight:\s*GAME_STAGE_TOOLBAR_HEIGHT,/);
  assert.match(main, /initialHeight =\s*[\s\S]*?GAME_STAGE_TOOLBAR_HEIGHT/);
  assert.match(main, /minHeight:\s*180 \+ GAME_STAGE_TOOLBAR_HEIGHT/);
  assert.match(
    main,
    /win\.setBounds\(\{ x: layout\.x, y: layout\.y, width: layout\.width, height: layout\.height \}\);/,
  );
  assert.match(main, /if \(typeof win\.removeMenu === "function"\) win\.removeMenu\(\);/);
  assert.match(main, /if \(typeof win\.setMenu === "function"\) win\.setMenu\(null\);/);
  assert.match(main, /Menu\.setApplicationMenu\(null\);/);

  // Launcher renderer only starts the game and hands status to the game
  // window; it never creates a WebRTC stream itself.
  assert.match(renderer, /const windowRole = queryParams\.get\("role"\) === "game" \? "game" : "launcher";/);
  assert.match(renderer, /document\.body\.dataset\.role = windowRole;/);
  const startBody = renderer.slice(
    renderer.indexOf("async function handleStartGame()"),
    renderer.indexOf("async function handleCancelStart()"),
  );
  assert.ok(startBody.length > 500);
  assert.match(startBody, /res = await api\.startGame\(\{ options \}\);/);
  assert.match(startBody, /state\.gameRunning = true/);
  assert.match(startBody, /winInfo\.clamped/);
  assert.doesNotMatch(startBody, /connectBrowserStream|getGameBootstrap|RTCPeerConnection/);

  const bootBody = renderer.slice(
    renderer.indexOf("async function bootGameWindow()"),
    renderer.indexOf("async function boot()"),
  );
  assert.ok(bootBody.length > 500);
  assert.match(bootBody, /bootInfo = await api\.getGameBootstrap\(\);/);
  assert.match(bootBody, /await connectBrowserStream\(bootInfo, options\);/);
  assert.match(bootBody, /sdkData 内容不记录/);
  assert.match(renderer, /if \(isGameRole\) \{\s*await bootGameWindow\(\);\s*return;\s*\}/);

  const exitBody = renderer.slice(
    renderer.indexOf("function exitGameWindow("),
    renderer.indexOf("function handleRuntimeLost("),
  );
  assert.match(exitBody, /void setMouseLockState\(false\);/);
  assert.match(exitBody, /reportGameStatus\(isError \? "error" : "stopped", finalReason\);/);
  assert.match(exitBody, /api\.notifyGameClosed\(\{ reason: finalReason, isError \}\);/);
  assert.match(renderer, /payload\.type === "stop-request"/);
  assert.match(renderer, /payload\.type === "game-status"/);
  assert.match(renderer, /payload\.type === "game-closed"/);

  assert.match(preload, /getGameBootstrap: \(\) => invoke\("game:get-bootstrap"\)/);
  assert.match(preload, /reportGameStatus: \(payload\) => invoke\("game:report-status", payload\)/);
  assert.match(preload, /notifyGameClosed: \(payload\) => ipcRenderer\.send\("game:notify-closed", payload\)/);
  assert.match(preload, /focusGameWindow: \(\) => invoke\("game:focus-window"\)/);
  assert.match(preload, /requestStopGame: \(payload\) => invoke\("game:request-stop", payload\)/);

  // Launcher-only controls exist for progress/running state; stage controls
  // stay on the game window.
  for (const id of [
    "launcherStartProgress",
    "launcherProgressTitle",
    "launcherProgressMessage",
    "btnCancelStart",
    "launcherRunning",
    "launcherGameStatus",
    "btnFocusGame",
    "btnStopLauncherGame",
    "btnStopGame",
    "btnStageFullscreen",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  for (const id of ["btnStageLog", "btnOverlayLog", "btnFullscreen", "stageLogPanel", "logOutput"]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `obsolete UI #${id} must be removed`);
  }
  assert.match(css, /body\[data-role="game"\] #loginPanel/);
  assert.match(css, /body\[data-role="game"\] #launcherPanel/);
  assert.match(css, /body\[data-role="game"\] \.topbar/);
  assert.match(css, /body\[data-role="launcher"\] #stagePanel\s*\{\s*display:\s*none !important;/);
  assert.match(main, /launcherRole: info\.state\?\.role === "launcher"/);
  assert.match(main, /bootstrapGated: info\.bootstrapGated === true/);
  assert.match(main, /function normalizeGameOptions\(/);
});

test("launcher auto-hides while the game window runs and returns when it exits; fullscreen is game-only", () => {
  const main = read("gui/main.mjs");
  const renderer = read("gui/renderer.mjs");
  const html = read("gui/index.html");

  const launcherCreate = main.slice(
    main.indexOf("function createLauncherWindow()"),
    main.indexOf("function pickDisplayForGameWindow()"),
  );
  const gameCreate = main.slice(
    main.indexOf("function createGameWindow("),
    main.indexOf("// Smoke test (offline UI/preload check used by CI)"),
  );
  assert.ok(launcherCreate.length > 500);
  assert.ok(gameCreate.length > 1000);

  assert.match(main, /function hideLauncherForGame\(\)/);
  assert.match(main, /function showLauncherWindow\(\)/);
  assert.match(launcherCreate, /win\.once\("ready-to-show", \(\) => \{[\s\S]*?win\.show\(\);/);
  assert.ok(!launcherCreate.includes("attachFullscreenEvents"), "launcher must not attach fullscreen listeners");
  assert.ok(!launcherCreate.includes("window:set-fullscreen"));
  assert.match(gameCreate, /win\.once\("ready-to-show", \(\) => \{\s*if \(win\.isDestroyed\(\)\) return;\s*hideLauncherForGame\(\);\s*win\.show\(\);\s*win\.focus\(\);\s*\}\);/);
  assert.match(gameCreate, /win\.on\("closed", \(\) => \{[\s\S]*?sendWindowEvent\(launcherWindow, "window:event", \{ type: "game-closed", reason, isError \}\);\s*showLauncherWindow\(\);/);
  assert.match(gameCreate, /win\.webContents\.on\("render-process-gone",[\s\S]*?gameCloseReason = `游戏窗口渲染进程异常退出（\$\{reasonName\}）`;[\s\S]*?gameCloseIsError = true;[\s\S]*?win\.close\(\);/);
  assert.match(gameCreate, /stopMouseLockHelper\(\);/);
  assert.match(main, /attachFullscreenEvents\(win\);/);
  assert.match(main, /ipcMain\.handle\("window:set-fullscreen", \(event, payload\) => \{\s*if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(
    renderer,
    /function handleWindowEvent\(payload\) \{[\s\S]*?if \(payload\.type === "fullscreen"\) \{\s*if \(!isGameRole\) return;/,
  );
  assert.match(renderer, /async function toggleFullscreen\(\) \{\s*if \(!isGameRole \|\| !api\) return;/);
  assert.match(renderer, /function updateFullscreenUi\(\) \{\s*if \(!isGameRole \|\| !ui\.btnStageFullscreen\) return;/);
  assert.match(renderer, /if \(isGameRole && event\.key === "F11"\)/);
  assert.doesNotMatch(html, /id="btnFullscreen"/);
});

test("game mouse confinement uses raw input centered in the video content rect with Win+Shift toggle", () => {
  const main = read("gui/main.mjs");
  const renderer = read("gui/renderer.mjs");
  const preload = read("gui/preload.cjs");
  const helper = read("native/MouseLock.cs");
  const workflowPath = path.resolve(ROOT, "..", "..", ".github", "workflows", "direct-stream-build.yml");
  assert.ok(fs.existsSync(workflowPath), "CI workflow must exist");
  const workflow = fs.readFileSync(workflowPath, "utf8");

  assert.match(main, /path\.join\(process\.resourcesPath, "native", "CloudWuwaMouseLock\.exe"\)/);
  assert.match(main, /function startMouseLockHelper\(\)/);
  assert.match(main, /stdio:\s*\["pipe", "pipe", "ignore"\]/);
  assert.match(main, /function handleMouseLockHelperOutput\(child, rawLine\)/);
  assert.match(main, /parts\[0\] !== "delta"/);
  assert.match(main, /sendWindowEvent\(gameWindow, "window:event", \{ type: "mouse-delta", dx, dy \}\)/);
  assert.match(main, /function normalizeMouseLockRect\(rect\)/);
  assert.match(main, /function formatMouseLockRect\(rect\)/);
  assert.match(main, /function formatMouseLockRequest\(hwndHex, rect\)/);
  assert.match(main, /writeMouseLockCommand\(child, formatMouseLockRequest\(hwnd, normalizedRect\)\)/);
  assert.match(main, /function applyGameMouseLock\(locked, rect\)/);
  assert.match(main, /ipcMain\.handle\("game:set-mouse-lock"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?applyGameMouseLock\(Boolean\(payload\?\.locked\), payload\?\.rect\)/);
  assert.match(main, /ipcMain\.handle\("game:update-mouse-lock-rect"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?writeMouseLockCommand\(child, formatMouseLockRequest\(mouseLockHwndHex, rect\)\)/);
  assert.match(main, /mouseLockHelper: mouseLockHelperOk/);
  assert.match(preload, /setMouseLock: \(payload\) => invoke\("game:set-mouse-lock", payload\)/);
  assert.match(preload, /updateMouseLockRect: \(payload\) => invoke\("game:update-mouse-lock-rect", payload\)/);

  assert.match(helper, /\[DllImport\("user32\.dll", SetLastError = true\)\]\s*static extern bool ClipCursor\(ref RECT rect\);/);
  assert.match(helper, /ClipCursor\(ref rect\);/);
  assert.match(helper, /ClipCursor\(IntPtr\.Zero\);/);
  assert.match(helper, /GetForegroundWindow\(\)/);
  assert.match(helper, /RegisterRawInputDevices/);
  assert.match(helper, /RIDEV_INPUTSINK/);
  assert.match(helper, /WM_INPUT/);
  assert.match(helper, /GetRawInputData/);
  assert.match(helper, /HandleRawInput/);
  assert.match(helper, /SetCursorPos/);
  assert.match(helper, /CenterCursor\(RECT rect\)/);
  assert.match(helper, /SetCursorPos\(centerX, centerY\);/);
  assert.match(helper, /SetTimer\(sinkWindow, new IntPtr\(1\), \(uint\)TICK_MS, IntPtr\.Zero\)/);
  assert.match(helper, /"delta " \+ dx\.ToString\(CultureInfo\.InvariantCulture\)/);
  assert.match(helper, /TryComputeVideoRect/);
  assert.match(helper, /if \(args\[0\] == "--self-test"\) return 0;/);
  assert.doesNotMatch(helper, /mouse_event|SendInput/i);

  assert.match(renderer, /void setMouseLockState\(true, \{ reason: "启动游戏默认锁定" \}\);/);
  assert.match(renderer, /function setMouseLockState\(locked,/);
  assert.match(renderer, /api\.setMouseLock\(\{ locked: targetLocked, rect: lockRect \}\)/);
  assert.match(renderer, /state\.mouseLocked = targetLocked;\s*if \(runtime\) applyGameCursorStyle\(runtime\);/);
  assert.match(renderer, /function currentMouseLockRectPayload\(\)/);
  assert.match(renderer, /function scheduleMouseLockRectSync\(\)/);
  assert.match(renderer, /api\.updateMouseLockRect\(\{ rect \}\)/);
  assert.match(renderer, /window\.addEventListener\("resize", scheduleMouseLockRectSync\)/);
  assert.match(renderer, /scheduleMouseLockRectSync\(\);/);
  assert.match(renderer, /function isRelativeMouseMode\(rt\)[\s\S]*?state\.mouseLocked && rt && rt\.cursorStatus !== "show"/);
  assert.match(renderer, /if \(rt && state\.mouseLocked && rt\.cursorStatus === "hide"\) \{/);
  assert.match(renderer, /else if \(rt && \(rt\.cursorStatus === "show" \|\| !state\.mouseLocked\)\) \{/);
  assert.match(renderer, /el\.style\.cursor = "default";/);
  assert.match(renderer, /function handleRawMouseDelta\(payload\)/);
  assert.match(renderer, /handleRawMouseDelta\(payload\)/);
  assert.match(renderer, /updateLockedMouseState\(rt\.mouseState, \{/);
  assert.match(renderer, /function onMouseMove\(event\)[\s\S]*?if \(isRelativeMouseMode\(rt\)\) return;/);
  assert.match(renderer, /if \(!isRelativeMouseMode\(rt\)\) updateMouseFromEvent\(rt, event\);/);
  assert.match(renderer, /function toggleMouseLockFromChord\(\)/);
  assert.match(renderer, /const next = !state\.mouseLocked;/);
  assert.match(renderer, /if \(payload\.type === "mouse-lock" && payload\.locked === false\)/);
  assert.match(renderer, /Win\+Shift 可重新锁定在游戏画面内/);
  assert.ok(!/Ctrl\+Alt/.test(renderer));
  assert.ok(!/requestPointerLock|exitPointerLock|pointerLock/i.test(renderer));

  assert.match(workflow, /csc\.exe/);
  assert.match(workflow, /\/target:winexe \/out:build\\native\\CloudWuwaMouseLock\.exe native\\MouseLock\.cs/);
  assert.match(workflow, /--self-test/);
  assert.ok((workflow.match(/'mouseLockHelper'/g) || []).length >= 2);
  assert.match(workflow, /resources\/native\/CloudWuwaMouseLock\.exe/);
});

test("login view uses a compact official-style card with bundled local assets", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");
  const logo = read("gui/assets/logo-pc.svg");

  assert.match(html, /<form id="phoneLoginForm" class="official-login-card"/);
  assert.match(html, /<img class="official-logo" src="assets\/logo-pc\.svg" alt="云·鸣潮" width="170" height="54">/);
  assert.match(html, /<span class="official-prefix">\+86<\/span>/);
  assert.match(html, /<span class="official-wall" aria-hidden="true"><\/span>/);
  assert.match(html, /id="phoneInput"[^>]*maxlength="11"[^>]*placeholder="请输入手机号"/);
  assert.match(html, /id="codeInput"[^>]*maxlength="6"[^>]*placeholder="请输入验证码"/);
  assert.match(html, /id="btnSendCode"[^>]*>获取验证码<\/button>/);
  assert.match(html, /id="agreeCheckbox" type="checkbox"/);
  assert.match(html, /《用户协议》[\s\S]*?《隐私政策》/);
  assert.match(html, /id="btnVerify" class="official-login-btn" type="button">登录<\/button>/);
  assert.match(html, /id="geetestDetails"/);
  assert.match(html, /id="importDetails"/);
  assert.match(html, /从不记录|不记录|只保存在本机/);
  assert.doesNotMatch(html, /(?:src|href)=["']https?:\/\//i);
  assert.doesNotMatch(html, /<iframe|<object|<embed/i);

  assert.match(logo, /<svg\b/);
  assert.ok(logo.length > 1000 && logo.length < 20000);
  assert.doesNotMatch(logo, /<script|<foreignObject|\bon(?:load|error|click)=|\bhref=["']https?:/i);

  assert.match(css, /\.official-login-card\s*\{[\s\S]*?width:\s*min\(376px,\s*100%\);[\s\S]*?background:\s*#fff;[\s\S]*?border-radius:\s*4px;/);
  assert.match(css, /\.official-logo\s*\{[\s\S]*?width:\s*170px;/);
  assert.match(css, /\.official-input-wrap\s*\{[\s\S]*?height:\s*48px;[\s\S]*?background:\s*#f7f7f7;[\s\S]*?border-radius:\s*1px;/);
  assert.match(css, /\.official-prefix\s*\{[\s\S]*?color:\s*#7e7e7e;/);
  assert.match(css, /\.official-wall\s*\{[\s\S]*?width:\s*1px;[\s\S]*?height:\s*16px;[\s\S]*?background:\s*#b9b9b9;/);
  assert.match(css, /\.official-input-wrap input::placeholder\s*\{[\s\S]*?color:\s*#b9b9b9;/);
  assert.match(css, /\.official-code-btn\s*\{[\s\S]*?background:\s*#fff;[\s\S]*?color:\s*#e1bb75;/);
  assert.match(css, /\.official-login-btn\s*\{[\s\S]*?height:\s*48px;[\s\S]*?background:\s*#242424;[\s\S]*?color:\s*#faeed7;/);
  assert.match(css, /\.official-small-btn\s*\{[\s\S]*?border-radius:\s*6px;[\s\S]*?background:\s*#297bff;[\s\S]*?color:\s*#fff;/);
  assert.match(css, /\.official-small-btn-ghost\s*\{[\s\S]*?background:\s*#f0f1f2;[\s\S]*?color:\s*#7e7e7e;/);

  assert.match(renderer, /if \(!ui\.agreeCheckbox\?\.checked\)\s*\{/);
  assert.match(renderer, /请先阅读并勾选同意《用户协议》与《隐私政策》/);
  assert.match(renderer, /ui\.sendCodeStatus\.hidden = !text/);
  assert.match(renderer, /ui\.btnSendCode\.textContent = "重新获取"/);
});

test("in-game floating quality button switches official 超清/均衡 tiers live and syncs launcher settings", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");
  const cli = read("cli.mjs");

  // Launcher dropdown exposes the two official tiers, defaulting to 超清.
  assert.match(
    html,
    /<select id="optBitrateGear"[^>]*>[\s\S]*?<option value="1" selected>超清 · 高清档（约 40MB\/分钟）<\/option>[\s\S]*?<option value="2">均衡（约 24MB\/分钟）<\/option>[\s\S]*?<\/select>/,
  );
  assert.match(
    cli,
    /--bitrate-gear 1\|2[\s\S]*?画质档位（1=超清 10000\/5000，2=均衡 8000\/2000；默认 1）/,
  );

  // The floating button/panel lives inside #videoStage (not the 48px toolbar),
  // starts hidden, and carries both official tier labels.
  const stageStart = html.indexOf('<div id="videoStage"');
  const toolbarStart = html.indexOf('<div class="stage-toolbar">');
  const qualityStart = html.indexOf('<div id="stageQuality"');
  assert.ok(stageStart >= 0 && toolbarStart > stageStart && qualityStart > stageStart && qualityStart < toolbarStart);
  const videoStageHtml = html.slice(stageStart, toolbarStart);
  assert.match(videoStageHtml, /<div id="stageQuality" class="stage-quality" hidden>/);
  assert.match(videoStageHtml, /id="btnQualityToggle"[^>]*aria-expanded="false"/);
  assert.match(videoStageHtml, /id="stageQualityPanel"[^>]*hidden>/);
  assert.match(videoStageHtml, /id="btnQualityGear1"[^>]*data-quality-gear="1"[\s\S]*?超清[\s\S]*?40MB\/分钟/);
  assert.match(videoStageHtml, /id="btnQualityGear2"[^>]*data-quality-gear="2"[\s\S]*?均衡[\s\S]*?24MB\/分钟/);
  assert.match(videoStageHtml, /Win\+Shift/);
  assert.doesNotMatch(videoStageHtml, /Win\+Shift\+Alt/);
  assert.ok(!html.slice(toolbarStart).includes('id="stageQuality"'));

  assert.match(css, /\.stage-quality\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?top:\s*10px;[\s\S]*?right:\s*10px;[\s\S]*?z-index:\s*6;/);
  assert.match(css, /\.stage-quality\[hidden\],\s*\.stage-quality-panel\[hidden\]\s*\{[\s\S]*?display:\s*none\s*!important;/);
  assert.match(css, /\.stage-quality\.mouse-locked \.stage-quality-toggle\s*\{[\s\S]*?opacity:/);
  assert.match(css, /\.stage-quality-option\.active\s*\{[\s\S]*?border-color:\s*var\(--accent\);/);
  assert.match(css, /\.stage-toolbar\s*\{[\s\S]*?flex:\s*0 0 48px;[\s\S]*?height:\s*48px;/);

  // Shared quality module is imported by renderer and main.
  assert.match(
    renderer,
    /import\s*\{[\s\S]*?SETTINGS_SCHEMA_VERSION,[\s\S]*?buildQualitySwitchPackets,[\s\S]*?getBitrateGearInfo,[\s\S]*?isKnownBitrateGear,[\s\S]*?migrateLegacyBitrateGear,[\s\S]*?normalizeBitrateGear,[\s\S]*?\}\s*from "\.\.\/src\/quality\.mjs"/,
  );
  assert.match(main, /from "\.\.\/src\/quality\.mjs"/);

  // Settings: <=0.3.9 implicit gear 2 migrates once to gear 1 with schema v2.
  const saveSettings = renderer.slice(renderer.indexOf("function saveSettings"), renderer.indexOf("function readSettings"));
  assert.match(saveSettings, /settingsSchemaVersion: SETTINGS_SCHEMA_VERSION/);
  assert.match(saveSettings, /bitrateGear: normalizeBitrateGear\(ui\.optBitrateGear\.value\)/);
  assert.match(renderer, /const migratedGear = migrateLegacyBitrateGear\(raw\);/);
  assert.match(
    renderer,
    /if \(migratedGear !== null\)\s*\{[\s\S]*?ui\.optBitrateGear\.value = String\(migratedGear\);[\s\S]*?saveSettings\(\);/,
  );
  assert.match(renderer, /bitrateGear: normalizeBitrateGear\(ui\.optBitrateGear\.value\)/);

  // First-frame settings use the labelled tier ranges; live switching sends
  // buildQualitySwitchPackets (ResetVideoBitrate upper -> autoBitrateAdjust lower).
  const firstFrame = renderer.slice(
    renderer.indexOf("function applyFirstFrameSettings"),
    renderer.indexOf("function applyQualityGear"),
  );
  assert.match(firstFrame, /const gear = getBitrateGearRange\(rt\);/);
  assert.match(firstFrame, /packets\.push\(\{ name: "ResetVideoBitrate", bytes: buildResetVideoBitrateCmdBytes\(gear\.upperLimit\) \}\);/);
  assert.match(firstFrame, /packets\.push\(\{ name: "autoBitrateAdjust", bytes: buildAutoBitrateAdjustCmdBytes\(gear\.lowerLimit\) \}\);/);
  assert.match(firstFrame, /画质「\$\{gear\.label\}」/);
  assert.match(firstFrame, /updateQualityUi\(rt\);/);

  const applyQuality = renderer.slice(
    renderer.indexOf("function applyQualityGear"),
    renderer.indexOf("function toggleQualityPanel"),
  );
  assert.match(applyQuality, /if \(!isKnownBitrateGear\(gear\)\)/);
  assert.match(applyQuality, /if \(!rt\.dc \|\| rt\.dc\.readyState !== "open"\)/);
  assert.match(applyQuality, /if \(!rt\.videoPlaying \|\| !rt\.firstFrameSettingsSent\)/);
  assert.match(applyQuality, /packets = buildQualitySwitchPackets\(next\.gear\);/);
  assert.match(applyQuality, /for \(const packet of packets\)\s*\{[\s\S]*?sendDcBytes\(rt, packet\.bytes\)/);
  assert.match(applyQuality, /rt\.options\.bitrateGear = next\.gear;/);
  assert.match(applyQuality, /state\.currentOptions\.bitrateGear = next\.gear;/);
  assert.match(applyQuality, /reportGameQuality\(next\.gear\);/);
  assert.match(applyQuality, /updateQualityUi\(rt, \{ closePanel: true \}\);/);
  assert.match(applyQuality, /refreshStageStatus\(rt\);/);
  assert.doesNotMatch(applyQuality, /applyFirstFrameSettings|new RTCPeerConnection|intercept_app/);

  const updateQuality = renderer.slice(
    renderer.indexOf("function updateQualityUi"),
    renderer.indexOf("function cleanupStageUi"),
  );
  assert.match(updateQuality, /rt &&[\s\S]*?!rt\.closed &&[\s\S]*?rt\.videoPlaying &&[\s\S]*?rt\.dc\.readyState === "open" &&[\s\S]*?rt\.dcOpen &&[\s\S]*?rt\.firstFrameSettingsSent/);
  assert.match(updateQuality, /const locked = isRelativeMouseMode\(rt\);/);
  assert.match(updateQuality, /ui\.stageQuality\.classList\.toggle\("mouse-locked", locked\);/);
  assert.match(updateQuality, /option\.disabled = locked;/);
  assert.match(updateQuality, /closeQualityPanel\(\);/);

  const togglePanel = renderer.slice(
    renderer.indexOf("function toggleQualityPanel"),
    renderer.indexOf("function selectQualityGear"),
  );
  assert.match(togglePanel, /if \(isRelativeMouseMode\(rt\) \|\| !ui\.btnQualityToggle \|\| !ui\.stageQualityPanel\) return;/);
  assert.match(togglePanel, /const open = ui\.stageQualityPanel\.hidden;/);
  assert.match(togglePanel, /ui\.stageQualityPanel\.hidden = !open;/);
  assert.match(togglePanel, /aria-expanded/);

  const selectQuality = renderer.slice(
    renderer.indexOf("function selectQualityGear"),
    renderer.indexOf("function nextGameDataIndex"),
  );
  assert.match(selectQuality, /if \(isRelativeMouseMode\(rt\)\) return;/);
  assert.match(selectQuality, /if \(!applyQualityGear\(rt, gear\)\) updateQualityUi\(rt\);/);

  // Game -> main -> launcher sync and log line.
  const reportQuality = renderer.slice(
    renderer.indexOf("function reportGameQuality"),
    renderer.indexOf("function exitGameWindow"),
  );
  assert.match(reportQuality, /api\.reportGameQuality\(\{ bitrateGear: normalizeBitrateGear\(gear\) \}\)/);
  const launcherQuality = renderer.slice(
    renderer.indexOf("function applyLauncherGameQuality"),
    renderer.indexOf("function applyLauncherGameStatus"),
  );
  assert.match(launcherQuality, /if \(!isKnownBitrateGear\(gear\) \|\| !ui\.optBitrateGear\) return;/);
  assert.match(launcherQuality, /ui\.optBitrateGear\.value = String\(info\.gear\);/);
  assert.match(launcherQuality, /saveSettings\(\);/);
  assert.match(renderer, /if \(payload\.type === "game-quality"\)\s*\{\s*applyLauncherGameQuality\(payload\.bitrateGear\);/);
  assert.match(renderer, /ui\.btnQualityToggle\.addEventListener\("click", toggleQualityPanel\);/);
  assert.match(renderer, /ui\.btnQualityGear1\.addEventListener\("click", \(\) => selectQualityGear\(1\)\);/);
  assert.match(renderer, /ui\.btnQualityGear2\.addEventListener\("click", \(\) => selectQualityGear\(2\)\);/);
  assert.match(renderer, /ui\.gameVideo\.addEventListener\("mousedown", closeQualityPanel\);/);
  assert.match(renderer, /\.stage-overlay, \.stage-toolbar, \.stage-quality/);
  assert.match(renderer, /refreshStageStatus[\s\S]*?parts\.push\(`画质 \$\{quality\.label\}`\)/);
  assert.match(renderer, /function cleanupStageUi[\s\S]*?ui\.stageQuality\.hidden = true;[\s\S]*?closeQualityPanel\(\);/);
  const uiReadyStart = renderer.indexOf("uiReady: Boolean(");
  const uiReady = renderer.slice(
    uiReadyStart,
    renderer.indexOf("window.__wuwaReady = true", uiReadyStart),
  );
  for (const id of [
    "stageQuality",
    "btnQualityToggle",
    "stageQualityPanel",
    "btnQualityGear1",
    "btnQualityGear2",
  ]) {
    assert.match(uiReady, new RegExp(`ui\\.${id}\\b`), `uiReady missing ${id}`);
  }

  const reportHandler = main.slice(
    main.indexOf('ipcMain.handle("game:report-quality"'),
    main.indexOf('ipcMain.handle("game:focus-window"'),
  );
  assert.match(reportHandler, /if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(reportHandler, /if \(!isKnownBitrateGear\(payload\?\.bitrateGear\)\)/);
  assert.match(reportHandler, /activeGameSession\.options\.bitrateGear = gear;/);
  assert.match(reportHandler, /sendWindowEvent\(launcherWindow, "window:event", \{ type: "game-quality", bitrateGear: gear \}\);/);
  assert.match(reportHandler, /appendAppLog\("game",[\s\S]*?info\.label/);
  assert.match(main, /normalizeGameOptions[\s\S]*?const bitrateGear = normalizeBitrateGear\(source\.bitrateGear\);/);
  assert.match(main, /"reportGameQuality",/);
  assert.match(preload, /reportGameQuality: \(payload\) => invoke\("game:report-quality", payload\)/);
});
