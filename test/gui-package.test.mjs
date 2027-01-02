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
  assert.equal(pkg.build.appId, "com.lj5645.cloud-wuthering-waves-pc-client");
  assert.equal(pkg.build.productName, "CloudWutheringWavesPCClient");
  assert.equal(pkg.build.win.executableName, "CloudWutheringWavesPCClient");
  assert.equal(pkg.build.win.icon, "build/icon.ico");
  assert.equal(pkg.build.artifactName, "cloud-wuthering-waves-pc-client-${version}-win-${arch}.${ext}");
  assert.equal(pkg.build.win.target[0].target, "zip");
  assert.deepEqual(pkg.build.extraResources, [
    {
      from: "build/native/CloudWutheringWavesMouseLock.exe",
      to: "native/CloudWutheringWavesMouseLock.exe",
    },
  ]);
  assert.ok(pkg.build.files.includes("gui/**/*"));
  assert.ok(pkg.build.files.includes("src/**/*"));
  assert.ok(pkg.build.files.includes("!node_modules/**/*"));
  assert.ok(pkg.build.files.includes("!src/playback.mjs"));
  assert.ok(pkg.build.files.includes("!src/relay.mjs"));
  assert.deepEqual(pkg.build.electronLanguages, ["zh-CN", "en-US"]);
  assert.equal(pkg.build.compression, "maximum");
});

test("GUI main process does not pull the CLI-only werift stack", () => {
  const main = read("gui/main.mjs");
  const gameFlow = read("src/game-flow.mjs");
  const renderer = read("gui/renderer.mjs");
  assert.match(gameFlow, /from "\.\/welink-dispatch\.mjs"/);
  assert.doesNotMatch(gameFlow, /welink-client\.mjs/);
  assert.doesNotMatch(main, /\bwerift\b|welink-client\.mjs/);
  assert.doesNotMatch(renderer, /\bwerift\b/);
});

test("GUI files, icons and imports are present", () => {
  for (const file of [
    "gui/main.mjs",
    "gui/preload.cjs",
    "gui/renderer.mjs",
    "gui/index.html",
    "gui/style.css",
    "gui/assets/logo-pc.svg",
    "gui/assets/logo-pc-light.svg",
    "gui/assets/login-bg.webp",
    "gui/assets/game-icon.png",
    "build/icon.ico",
    "build/icon.png",
    "src/browser-protocol.mjs",
    "src/browser-input.mjs",
    "src/game-flow.mjs",
    "src/welink-dispatch.mjs",
    "src/storage.mjs",
    "src/diagnostics.mjs",
    "src/log-sanitize.mjs",
    "src/window-layout.mjs",
    "src/server-label.mjs",
    "src/quality.mjs",
    "src/super-resolution.mjs",
    "src/video-pacing.mjs",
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
  assert.match(main, /CloudWutheringWavesMouseLock\.exe/);
  assert.match(main, /const APP_TITLE = "云•鸣潮PC客户端";/);
  assert.match(read("gui/index.html"), /<title>云•鸣潮PC客户端<\/title>/);
  assert.match(read("gui/index.html"), /<h1>云•鸣潮PC客户端<\/h1>/);
  assert.match(
    read("gui/index.html"),
    /<img class="brand-dot" src="assets\/game-icon\.png" alt="" width="34" height="34">/,
  );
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

test("header shows the unofficial client label instead of the experiment version tag", () => {
  const html = read("gui/index.html");
  const renderer = read("gui/renderer.mjs");
  assert.match(html, /<span class="tag">云•鸣潮非官方客户端<\/span>/);
  assert.match(html, /<span id="appVersion" hidden>-<\/span>/);
  assert.doesNotMatch(html, /Windows 桌面实验版/);
  // The hidden #appVersion element is still updated by the renderer on boot.
  assert.match(renderer, /appVersion: \$\("appVersion"\)/);
  assert.match(renderer, /ui\.appVersion\.textContent = state\.appVersion \|\| "-"/);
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
    "game:write-clipboard",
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
  assert.match(preload, /writeClipboardText: \(text\) => invoke\("game:write-clipboard", \{ text \}\)/);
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
  assert.doesNotMatch(renderer, /Esc\/Alt 原样发送给游戏/);
  assert.match(input, /Escape:\s*27,/);
  assert.match(input, /if \(code === "AltLeft"\) return 164;/);
  assert.match(input, /if \(code === "AltRight"\) return 165;/);
  assert.doesNotMatch(html, /Esc\/Alt 原样发送给游戏/);
  assert.ok(!/Ctrl\+Alt/.test(html));
  const toolbarStart = html.indexOf('<div class="stage-toolbar">');
  assert.ok(toolbarStart > 0);
  const netSpeedIndex = html.indexOf('id="stageNetSpeed"');
  assert.ok(netSpeedIndex > toolbarStart, "bandwidth display must live in the bottom toolbar");
  assert.match(
    html,
    /<span id="stageStatus" class="stage-status"><\/span>\s*<span id="stageNetSpeed" class="stage-net-speed" hidden>带宽：-- MB\/s<\/span>/,
  );
  assert.doesNotMatch(html, /id="inputHint"|input-hint/);
  assert.doesNotMatch(renderer, /inputHint|input-hint/);
  assert.doesNotMatch(html, /鼠标已居中锁定在画面内|Esc\/Alt 原样发送给游戏/);
  assert.match(css, /\.stage-toolbar\s*\{[\s\S]*?flex:\s*0 0 48px;[\s\S]*?height:\s*48px;/);
  assert.match(css, /\.stage-net-speed\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums;/);
  assert.doesNotMatch(css, /\.input-hint/);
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
  assert.match(renderer, /handleRawGameDataBytes\(rt, bytes, \{ countInternal: true \}\)/);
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
    /ipcMain\.handle\("game:get-bootstrap"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?if \(!gameLaunchGranted \|\| !activeGameSession\)[\s\S]*?const serverRegion = activeGameSession\.summary\?\.primaryRegion \|\| "";[\s\S]*?return \{\s*ok: true,\s*appVersion: EXPERIMENT_VERSION,\s*sdkData,\s*target,\s*options,\s*serverLabel,\s*serverRegion,\s*\};/,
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

test("topbar status aligns right before the account badge and empty wallet cards stay hidden", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");

  // Status text is the last item before the account badge (to its left), so
  // both "等待登录" and "就绪" render on the right side of the topbar.
  const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf("</header>"));
  assert.ok(header.indexOf('class="brand"') >= 0);
  assert.ok(header.indexOf('class="top-status"') > header.indexOf('class="brand"'));
  assert.ok(header.indexOf('class="top-actions"') > header.indexOf('class="top-status"'));
  assert.match(header, /<div class="top-status">\s*<span id="statusDot"[^>]*><\/span>\s*<span id="statusText">正在初始化\.\.\.<\/span>\s*<\/div>\s*<div class="top-actions">\s*<div id="accountMenu" class="account-menu" hidden>\s*<span id="accountBadge"/);
  assert.match(
    css,
    /\.top-status\s*\{[\s\S]*?justify-content:\s*flex-end;[\s\S]*?flex:\s*1;[\s\S]*?text-align:\s*right;/,
  );
  assert.match(renderer, /setStatus\("等待登录", ""\);/);
  assert.match(renderer, /setStatus\("就绪", "ok"\);/);

  // Account info sits in the top-right; hovering or focusing it opens the
  // popup containing the logout action. Logout is no longer inside the wallet.
  assert.match(header, /id="accountPopup" class="account-popup"/);
  assert.match(header, /<span id="accountDetail" class="account-detail">-<\/span>/);
  assert.match(header, /<button id="btnLogout"[^>]*>退出登录<\/button>/);
  assert.doesNotMatch(html, /account-line/);
  assert.match(
    css,
    /\.account-popup\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?opacity:\s*0;[\s\S]*?visibility:\s*hidden;[\s\S]*?pointer-events:\s*none;/,
  );
  assert.match(
    css,
    /\.account-menu:hover \.account-popup,\s*\.account-menu:focus-within \.account-popup\s*\{[\s\S]*?opacity:\s*1;[\s\S]*?visibility:\s*visible;[\s\S]*?pointer-events:\s*auto;/,
  );
  assert.match(renderer, /if \(ui\.accountMenu\) ui\.accountMenu\.hidden = false;/);
  assert.match(renderer, /if \(ui\.accountMenu\) ui\.accountMenu\.hidden = true;/);

  // Duration moved into the launcher hero where the old two chips were shown;
  // the chips and separate wallet card are gone.
  const hero = html.slice(html.indexOf('<div class="launcher-hero">'), html.indexOf('<div class="launcher-grid">'));
  assert.match(hero, /class="launcher-wallet"/);
  assert.match(hero, /id="btnRefreshWallet"/);
  assert.match(hero, /id="walletFree"/);
  assert.match(hero, /id="walletPay"/);
  assert.doesNotMatch(hero, /超清 \/ 均衡|官方自动策略/);
  assert.doesNotMatch(html, /launcher-hero-chips|hero-chip/);
  assert.doesNotMatch(html, /class="card wallet-card"/);
  assert.doesNotMatch(css, /\.launcher-hero-chips|\.hero-chip|\.wallet-card/);
  assert.match(
    css,
    /\.launcher-grid\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0,\s*1fr\);\s*gap:\s*18px;\s*\}/,
  );

  // Wallet: only render a card row when the account actually has a card;
  // pay mode is auto-selected by official logic and shown as a pill.
  assert.match(html, /<div id="walletCardLine" class="wallet-line" hidden>/);
  assert.match(html, /<span id="walletAutoPay" class="wallet-pill">-<\/span>/);
  const describe = renderer.slice(
    renderer.indexOf("function describeCard"),
    renderer.indexOf("function formatLocalDateTime"),
  );
  assert.match(describe, /if \(!card\) return "";/);
  assert.doesNotMatch(describe, /无可用卡片/);
  assert.match(describe, /畅玩卡/);
  assert.match(describe, /体验卡/);
  const renderWallet = renderer.slice(
    renderer.indexOf("function renderWallet"),
    renderer.indexOf("function applySession"),
  );
  assert.match(renderWallet, /const cardText = describeCard\(wallet\.card\);/);
  assert.match(renderWallet, /ui\.walletCardLine\.hidden = !cardText;/);
  assert.match(renderWallet, /ui\.walletAutoPay\.textContent = payLabel\(wallet\.autoPayTypeLabel \?\? wallet\.autoPayType\);/);
  assert.doesNotMatch(renderer, /无可用卡片/);
  assert.match(renderer, /卡片：\$\{describeCard\(res\.wallet\.card\) \|\| "无"\}/);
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
  assert.match(
    launcherCreate,
    /width:\s*960,\s*height:\s*620,\s*minWidth:\s*860,\s*minHeight:\s*560,/,
  );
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
  const workflowPath = path.resolve(ROOT, ".github", "workflows", "direct-stream-build.yml");
  assert.ok(fs.existsSync(workflowPath), "CI workflow must exist");
  const workflow = fs.readFileSync(workflowPath, "utf8");

  assert.match(main, /path\.join\(process\.resourcesPath, "native", "CloudWutheringWavesMouseLock\.exe"\)/);
  assert.match(main, /function startMouseLockHelper\(\)/);
  assert.match(main, /stdio:\s*\["pipe", "pipe", "ignore"\]/);
  assert.match(main, /function handleMouseLockHelperOutput\(child, rawLine\)/);
  assert.match(main, /parts\[0\] !== "delta"/);
  assert.match(main, /sendWindowEvent\(gameWindow, "window:event", \{ type: "mouse-delta", dx, dy \}\)/);
  assert.match(main, /function normalizeMouseLockRect\(rect\)/);
  assert.match(main, /function formatMouseLockRect\(rect\)/);
  assert.match(main, /function normalizeMouseLockMode\(mode\)/);
  assert.match(main, /function formatMouseLockRequest\(hwndHex, rect, mode\)/);
  assert.match(main, /formatMouseLockRequest\(hwnd, normalizedRect, mouseLockMode\)/);
  assert.match(main, /function applyGameMouseLock\(locked, rect, mode\)/);
  assert.match(main, /ipcMain\.handle\("game:set-mouse-lock"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?applyGameMouseLock\(Boolean\(payload\?\.locked\), payload\?\.rect, payload\?\.mode\)/);
  assert.match(main, /ipcMain\.handle\("game:update-mouse-lock-rect"[\s\S]*?if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);[\s\S]*?formatMouseLockRequest\(mouseLockHwndHex, rect, mouseLockMode\)/);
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
  assert.match(helper, /static bool relativeMode = true;/);
  assert.match(helper, /if \(mode == "absolute"\) relative = false;/);
  assert.match(helper, /const int TICK_MS = 25;/);
  assert.match(helper, /const int FLUSH_MS = 4;/);
  assert.match(helper, /rawBuffer = Marshal\.AllocHGlobal\(\(int\)RAWINPUT_BUFFER_SIZE\);/);
  assert.match(helper, /GetRawInputData\(rawInput, RID_INPUT, rawBuffer, ref size, headerSize\)/);
  assert.doesNotMatch(helper, /RecenterIfNearEdge|EDGE_RECENTER_PX|GetCursorPos/);
  const tickBody = helper.slice(
    helper.indexOf("static void Tick()"),
    helper.indexOf("static bool applied = false;"),
  );
  assert.ok(tickBody.length > 0);
  assert.match(
    tickBody,
    /appliedRelative = relative;\s*if \(relative\)\s*\{\s*CenterCursor\(rect\);\s*\}/,
  );
  assert.match(tickBody, /if \(relative\)\s*\{\s*captureActive = true;/);
  assert.match(helper, /if \(!want && appliedRelative\) CenterCursor\(lastRect\);/);
  assert.match(helper, /static void PostTick\(\)[\s\S]*?PostMessage\(sinkWindow, WM_APP_TICK, IntPtr\.Zero, IntPtr\.Zero\);/);
  assert.match(helper, /if \(msg == WM_APP_TICK\)\s*\{\s*Tick\(\);\s*return IntPtr\.Zero;\s*\}/);
  const handleCommandBody = helper.slice(
    helper.indexOf("static void HandleCommand"),
    helper.indexOf("static bool TryParseRatio"),
  );
  assert.ok(handleCommandBody.length > 0);
  assert.ok((handleCommandBody.match(/PostTick\(\);/g) || []).length >= 3);
  assert.match(helper, /SetTimer\(sinkWindow, new IntPtr\(1\), \(uint\)TICK_MS, IntPtr\.Zero\)/);
  assert.match(helper, /SetTimer\(sinkWindow, new IntPtr\(2\), \(uint\)FLUSH_MS, IntPtr\.Zero\)/);
  const rawInputBody = helper.slice(helper.indexOf("static void HandleRawInput"), helper.indexOf("static void DisarmFlushTimer"));
  assert.ok(rawInputBody.length > 0);
  assert.doesNotMatch(rawInputBody, /AllocHGlobal|FreeHGlobal/);
  assert.match(helper, /"delta " \+ dx\.ToString\(CultureInfo\.InvariantCulture\)/);
  assert.match(helper, /TryComputeVideoRect/);
  assert.match(helper, /if \(args\[0\] == "--self-test"\) return 0;/);
  assert.doesNotMatch(helper, /mouse_event|SendInput/i);

  assert.match(renderer, /void setMouseLockState\(true, \{ reason: "启动游戏默认锁定" \}\);/);
  assert.match(renderer, /function setMouseLockState\(locked,/);
  assert.match(renderer, /api\.setMouseLock\(\{ locked: targetLocked, rect: lockRect, mode: lockMode \}\)/);
  assert.match(
    renderer,
    /if \(actual && lockMode === "absolute"\)\s*\{\s*logLine\("鼠标已限制在游戏画面内（云端光标显示中，按 Win\+Shift 可释放鼠标）"\);\s*\} else if \(actual\)\s*\{\s*logLine\("鼠标已居中锁定在游戏画面内（按 Win\+Shift 可释放鼠标，再按一次重新锁定）"\);/,
  );
  assert.match(renderer, /state\.mouseLocked = targetLocked;\s*if \(runtime\) applyGameCursorStyle\(runtime\);/);
  assert.match(renderer, /function currentMouseLockRectPayload\(\)/);
  assert.match(renderer, /function currentMouseLockMode\(rt = runtime\)/);
  assert.match(renderer, /function mouseLockRectKey\(rect, mode = "relative"\)/);
  assert.match(renderer, /function scheduleMouseLockRectSync\(\)/);
  assert.match(renderer, /api\.updateMouseLockRect\(\{ rect, mode \}\)/);
  assert.match(renderer, /window\.addEventListener\("resize", scheduleMouseLockRectSync\)/);
  assert.match(renderer, /scheduleMouseLockRectSync\(\);/);
  assert.match(renderer, /function isRelativeMouseMode\(rt\)[\s\S]*?state\.mouseLocked && rt && rt\.cursorStatus !== "show"/);
  assert.match(renderer, /if \(rt && state\.mouseLocked && rt\.cursorStatus === "hide"\) \{/);
  assert.match(renderer, /else if \(rt && \(rt\.cursorStatus === "show" \|\| !state\.mouseLocked\)\) \{/);
  assert.match(renderer, /el\.style\.cursor = "default";/);
  assert.match(renderer, /function isGameWindowFocused\(\)/);
  assert.match(renderer, /document\.hasFocus\(\)/);
  assert.match(renderer, /function clearPendingMouse\(rt\)/);
  assert.match(renderer, /if \(prev !== status\) \{\s*clearPendingMouse\(rt\);\s*if \(state\.mouseLocked\) void syncMouseLockRect\(\);/);
  assert.match(renderer, /function handleRawMouseDelta\(payload\)[\s\S]*?isGameWindowFocused\(\)/);
  assert.match(renderer, /handleRawMouseDelta\(payload\)/);
  assert.match(renderer, /updateLockedMouseState\(rt\.mouseState, \{/);
  assert.match(renderer, /function flushPendingMouseMove\(rt\)[\s\S]*?sendInputEntries\(/);
  assert.match(renderer, /function schedulePendingMouseMove\(rt\)[\s\S]*?return flushPendingMouseMove\(rt\);\s*\}/);
  const scheduleMouseMoveBody = renderer.slice(
    renderer.indexOf("function schedulePendingMouseMove"),
    renderer.indexOf("function handleRawMouseDelta"),
  );
  assert.ok(scheduleMouseMoveBody.length > 0);
  assert.doesNotMatch(scheduleMouseMoveBody, /requestAnimationFrame/);
  assert.match(renderer, /function onMouseMove\(event\)[\s\S]*?if \(!isGameWindowFocused\(\)\) return;[\s\S]*?if \(isRelativeMouseMode\(rt\)\) return;/);
  assert.match(renderer, /if \(!isRelativeMouseMode\(rt\)\) updateMouseFromEvent\(rt, event\);/);
  assert.match(renderer, /function isPointInGameVideoContent\(event\)/);
  assert.match(renderer, /const shouldAutoLock =[\s\S]*?event\.button === 0[\s\S]*?!state\.mouseLocked[\s\S]*?isPointInGameVideoContent\(event\);/);
  assert.match(renderer, /setMouseLockState\(true, \{ reason: "点击游戏画面自动锁定" \}\)/);
  assert.match(renderer, /function onMouseWheel\(event\)[\s\S]*?if \(!isGameWindowFocused\(\)\) return;/);
  assert.match(renderer, /window\.addEventListener\("wheel", onMouseWheel, \{ passive: false \}\)/);
  assert.ok(!renderer.includes('ui.gameVideo.addEventListener("wheel"'));
  assert.match(renderer, /clearPendingMouse\(runtime\);\s*releaseAllInputs\(runtime\);/);
  assert.match(renderer, /function toggleMouseLockFromChord\(\)/);
  assert.match(renderer, /const next = !state\.mouseLocked;/);
  assert.match(renderer, /if \(payload\.type === "mouse-lock" && payload\.locked === false\)/);
  assert.match(renderer, /Win\+Shift 可重新锁定在游戏画面内/);
  assert.ok(!/Ctrl\+Alt/.test(renderer));
  assert.ok(!/requestPointerLock|exitPointerLock|pointerLock/i.test(renderer));

  assert.match(workflow, /csc\.exe/);
  assert.match(workflow, /\/target:winexe \/out:build\\native\\CloudWutheringWavesMouseLock\.exe native\\MouseLock\.cs/);
  assert.match(workflow, /--self-test/);
  assert.ok((workflow.match(/'mouseLockHelper'/g) || []).length >= 2);
  assert.match(workflow, /resources\/native\/CloudWutheringWavesMouseLock\.exe/);
});

test("login view uses official CG backdrop, hero and refined local card", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");
  const main = read("gui/main.mjs");
  const logo = read("gui/assets/logo-pc.svg");
  const lightLogo = read("gui/assets/logo-pc-light.svg");
  const loginBg = fs.readFileSync(path.join(ROOT, "gui/assets/login-bg.webp"));
  const gameIcon = fs.readFileSync(path.join(ROOT, "gui/assets/game-icon.png"));

  // Official login CG (pv/cg/login.webp), the light logo variant and the game
  // icon are bundled locally; nothing is fetched from the network.
  assert.equal(loginBg.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(loginBg.subarray(8, 12).toString("ascii"), "WEBP");
  assert.ok(loginBg.length > 100000 && loginBg.length < 2500000);
  assert.equal(gameIcon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(gameIcon.readUInt32BE(16), 128);
  assert.equal(gameIcon.readUInt32BE(20), 128);
  assert.ok(gameIcon.length > 5000 && gameIcon.length < 200000);
  assert.match(lightLogo, /<svg\b/);
  assert.ok(lightLogo.length > 1000 && lightLogo.length < 20000);
  assert.match(lightLogo, /fill="#f5efe0"/);
  assert.doesNotMatch(lightLogo, /fill="black"/);
  assert.doesNotMatch(lightLogo, /<script|<foreignObject|\bon(?:load|error|click)=|\bhref=["']https?:/i);
  assert.match(main, /"\.webp":\s*"image\/webp"/);

  assert.match(html, /<section id="loginPanel" class="panel login-panel" hidden>/);
  assert.match(html, /<div class="login-hero">/);
  assert.match(html, /<img class="login-hero-logo" src="assets\/logo-pc-light\.svg"/);
  assert.match(html, /<h2 class="login-hero-title">云•鸣潮<\/h2>\s*<p class="login-hero-tagline">无需下载，一键启动<\/p>/);
  assert.match(
    html,
    /<p class="login-hero-tagline">无需下载，一键启动<\/p>\s*<p class="login-hero-disclaimer">登录信息只保存在本地，登录不会上传登录信息。本项目与库洛游戏、鸣潮无关。请只用自己的账号并遵守云·鸣潮用户协议；没有验证码绕过、外挂、注入或风控绕过逻辑。<\/p>/,
  );
  assert.doesNotMatch(html, /aria-hidden="true">\s*<img class="login-hero-logo"/);
  assert.doesNotMatch(html, /login-hero-chips|login-hero-sub|登录账号后即可在独立窗口中游玩云·鸣潮/);
  assert.match(html, /<div class="login-card-column">/);
  assert.match(html, /<svg class="official-field-icon"/);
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
  assert.doesNotMatch(html, /class="privacy-note"/);
  assert.doesNotMatch(html, /(?:src|href)=["']https?:\/\//i);
  assert.doesNotMatch(html, /<iframe|<object|<embed/i);

  assert.match(logo, /<svg\b/);
  assert.ok(logo.length > 1000 && logo.length < 20000);
  assert.doesNotMatch(logo, /<script|<foreignObject|\bon(?:load|error|click)=|\bhref=["']https?:/i);

  assert.match(css, /body\.login-view::before\s*\{[\s\S]*?url\("assets\/login-bg\.webp"\)/);
  assert.match(css, /body\.login-view \.topbar\s*\{/);
  assert.match(css, /body\.login-view #errorBanner\s*\{[\s\S]*?position:\s*fixed;/);
  assert.match(css, /\.login-panel\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(0,\s*376px\);/);
  assert.match(css, /@media \(max-width: 920px\)\s*\{[\s\S]*?\.login-hero\s*\{[\s\S]*?align-items:\s*center;[\s\S]*?\.login-hero-logo\s*\{\s*display:\s*none;[\s\S]*?\}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?body\.login-view::before/);
  assert.match(css, /\.official-login-card\s*\{[\s\S]*?width:\s*min\(376px,\s*100%\);[\s\S]*?background:\s*#fff;[\s\S]*?border-radius:\s*12px;/);
  assert.match(css, /\.official-logo\s*\{[\s\S]*?width:\s*170px;/);
  assert.match(css, /\.official-input-wrap\s*\{[\s\S]*?height:\s*48px;[\s\S]*?background:\s*#f7f7f7;[\s\S]*?border-radius:\s*8px;/);
  assert.match(css, /\.official-field-icon\s*\{[\s\S]*?width:\s*18px;[\s\S]*?height:\s*18px;/);
  assert.match(css, /\.official-prefix\s*\{[\s\S]*?color:\s*#7e7e7e;/);
  assert.match(css, /\.official-wall\s*\{[\s\S]*?width:\s*1px;[\s\S]*?height:\s*16px;[\s\S]*?background:\s*#b9b9b9;/);
  assert.match(css, /\.official-input-wrap input::placeholder\s*\{[\s\S]*?color:\s*#b9b9b9;/);
  assert.match(css, /\.official-code-btn\s*\{[\s\S]*?background:\s*linear-gradient\(180deg, #fffaf0, #f6ead1\);[\s\S]*?color:\s*#9a6f24;/);
  assert.match(css, /\.official-login-btn\s*\{[\s\S]*?height:\s*48px;[\s\S]*?background:\s*linear-gradient\(180deg, #2e2e2e, #1b1b1b\);[\s\S]*?color:\s*#faeed7;/);
  assert.match(css, /\.official-small-btn\s*\{[\s\S]*?border-radius:\s*999px;[\s\S]*?background:\s*#242424;[\s\S]*?color:\s*#f7e8c8;/);
  assert.match(css, /\.official-small-btn-ghost\s*\{[\s\S]*?background:\s*#f4f1ea;[\s\S]*?color:\s*#7e766a;/);
  assert.match(css, /\.brand-dot\s*\{[\s\S]*?object-fit:\s*cover;[\s\S]*?flex:\s*none;/);
  assert.match(
    css,
    /\.login-hero-title\s*\{[\s\S]*?font-size:\s*46px;[\s\S]*?background-clip:\s*text;[\s\S]*?filter:\s*drop-shadow/,
  );
  assert.match(css, /\.login-hero-disclaimer\s*\{[\s\S]*?border-left:\s*3px solid rgba\(216, 178, 106, 0\.8\);[\s\S]*?background:\s*rgba\(6, 10, 16, 0\.52\);/);
  assert.doesNotMatch(css, /\.login-hero-chips\b|\.login-hero-sub\b|\.privacy-note\b/);

  assert.match(renderer, /const showLogin = !isGameRole && idle && !loggedIn && !state\.gameRunning && !state\.gameStopping;/);
  assert.match(renderer, /if \(document\.body\) document\.body\.classList\.toggle\("login-view", showLogin\);/);
  assert.match(renderer, /if \(!ui\.agreeCheckbox\?\.checked\)\s*\{/);
  assert.match(renderer, /请先阅读并勾选同意《用户协议》与《隐私政策》/);
  assert.match(renderer, /ui\.sendCodeStatus\.hidden = !text/);
  assert.match(renderer, /ui\.btnSendCode\.textContent = "重新获取"/);
});

test("in-game toolbar quality controls use official protocol and sync launcher settings", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");
  const cli = read("cli.mjs");

  // Launcher exposes only resolution + quality on one row; FPS stays fixed at
  // 60 internally and is not displayed; pay / region policy follows official
  // automatic logic (no user selectors).
  assert.doesNotMatch(html, /fixed-setting|60 ?FPS|帧率/);
  assert.match(html, /扣费与区服策略按官方逻辑自动选择/);
  assert.match(html, /扣费方式与区服选择策略由官方账号逻辑自动处理，无需手动选择。/);
  assert.doesNotMatch(html, /id="optFps"|id="stageFps"|id="btnFpsToggle"|id="btnFps30"|id="btnFps60"/);
  assert.doesNotMatch(html, /id="optPayType"|id="optRegionModel"|id="optSyncRegionModel"/);
  assert.doesNotMatch(html, /30 ?帧|帧率选择/);
  assert.match(
    html,
    /<div class="settings-grid">\s*<label class="field">\s*<span>分辨率<\/span>\s*<select id="optResolution">[\s\S]*?<\/label>\s*<label class="field">\s*<span>画质<\/span>\s*<select id="optBitrateGear"[^>]*>\s*<option value="1" selected>超清（官方码率 · 约 40MB\/分钟）<\/option>\s*<option value="2">均衡（约 24MB\/分钟）<\/option>\s*<option value="1-dynamic">超清（动态码率）<\/option>\s*<\/select>\s*<\/label>\s*<\/div>/,
  );
  assert.doesNotMatch(html, /id="optBitrateRange"|超清动态码率（实验）|field-wide/);
  assert.match(
    css,
    /#launcherPanel \.settings-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[\s\S]*?gap:\s*0 12px;/,
  );
  assert.doesNotMatch(css, /\.field-wide|\.fixed-setting|#launcherPanel \.field-full/);
  assert.match(
    cli,
    /--bitrate-gear 1\|2[\s\S]*?画质档位（1=超清 10000\/5000，2=均衡 8000\/2000；默认 1）/,
  );
  assert.match(cli, /--region-model 0\|1\|2\s+区服选择策略（默认跟随账号，未设置时同步官方默认 1 低延迟）/);
  assert.match(cli, /--no-set-region-model\s+不自动同步区服选择策略到云端/);

  // Topbar status text sits on the right side, next to the account badge.
  assert.match(
    css,
    /\.top-status\s*\{[\s\S]*?justify-content:\s*flex-end;[\s\S]*?text-align:\s*right;/,
  );

  // Quality control now lives in the bottom 48px toolbar (not the upper-right
  // video overlay) and pops its panel upward; the FPS selector was removed.
  const stageStart = html.indexOf('<div id="videoStage"');
  const toolbarStart = html.indexOf('<div class="stage-toolbar">');
  const qualityStart = html.indexOf('<div id="stageQuality"');
  assert.ok(stageStart >= 0 && toolbarStart > stageStart);
  assert.ok(qualityStart > toolbarStart);
  const videoStageHtml = html.slice(stageStart, toolbarStart);
  assert.doesNotMatch(videoStageHtml, /id="stageQuality"|id="stageFps"/);
  const toolbarHtml = html.slice(toolbarStart);
  assert.match(toolbarHtml, /<div id="stageQuality" class="stage-quality" hidden>/);
  assert.match(toolbarHtml, /id="btnQualityToggle"[^>]*aria-expanded="false"/);
  assert.match(toolbarHtml, /id="stageQualityPanel"[^>]*hidden>/);
  assert.match(
    toolbarHtml,
    /id="btnQualityGear1"[^>]*data-quality-gear="1"[\s\S]*?超清[\s\S]*?官方 SD 档[\s\S]*?40MB\/分钟[\s\S]*?5000–10000/,
  );
  assert.match(toolbarHtml, /id="btnQualityGear2"[^>]*data-quality-gear="2"[\s\S]*?均衡[\s\S]*?24MB\/分钟/);
  assert.doesNotMatch(toolbarHtml, /id="stageFps"|id="btnFpsToggle"|id="stageFpsPanel"|id="btnFps30"|id="btnFps60"|帧率选择/);
  assert.match(toolbarHtml, /Win\+Shift/);
  assert.doesNotMatch(toolbarHtml, /Win\+Shift\+Alt/);

  assert.match(
    css,
    /\.stage-toolbar\s*\{[\s\S]*?position:\s*relative;[\s\S]*?z-index:\s*20;[\s\S]*?flex:\s*0 0 48px;[\s\S]*?height:\s*48px;[\s\S]*?overflow:\s*visible;/,
  );
  assert.match(
    css,
    /\.stage-quality\s*\{[\s\S]*?position:\s*relative;[\s\S]*?flex:\s*0 0 auto;[\s\S]*?display:\s*flex;[\s\S]*?pointer-events:\s*auto;/,
  );
  assert.match(
    css,
    /\.stage-quality\[hidden\],\s*\.stage-quality-panel\[hidden\]\s*\{[\s\S]*?display:\s*none\s*!important;/,
  );
  assert.match(
    css,
    /\.stage-quality\.mouse-locked \.stage-quality-toggle\s*\{[\s\S]*?opacity:/,
  );
  assert.match(
    css,
    /\.stage-quality-panel\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?left:\s*0;[\s\S]*?bottom:\s*calc\(100% \+ 8px\);[\s\S]*?z-index:\s*40;/,
  );
  assert.doesNotMatch(css, /stage-fps/);
  assert.match(css, /\.stage-quality-option\.active\s*\{[\s\S]*?border-color:\s*var\(--accent\);/);

  // Shared quality module (tiers + fixed 60 FPS normalization) is imported
  // where needed; the FPS selector helpers are gone.
  const rendererImports = renderer.slice(0, renderer.indexOf('from "../src/browser-protocol.mjs"'));
  for (const name of [
    "SETTINGS_SCHEMA_VERSION",
    "buildQualitySwitchPackets",
    "formatBitrateRange",
    "getBitrateGearInfo",
    "getBitrateGearRangeInfo",
    "getQualityOptionValue",
    "isKnownBitrateGear",
    "migrateLegacyQualityOption",
    "normalizeBitrateGear",
    "normalizeFps",
    "parseQualityOption",
  ]) {
    assert.match(rendererImports, new RegExp(`\\b${name}\\b`), `renderer missing ${name}`);
  }
  assert.doesNotMatch(rendererImports, /\bgetFpsInfo\b|\bisKnownFps\b/);
  assert.match(rendererImports, /from "\.\.\/src\/quality\.mjs"/);
  assert.match(
    main,
    /import\s*\{[\s\S]*?formatBitrateRange,[\s\S]*?getBitrateGearInfo,[\s\S]*?isKnownBitrateGear,[\s\S]*?normalizeBitrateGear,[\s\S]*?normalizeBitrateRange,[\s\S]*?normalizeFps,[\s\S]*?\} from "\.\.\/src\/quality\.mjs"/,
  );
  assert.doesNotMatch(main, /\bgetFpsInfo\b|\bisKnownFps\b|reportGameFps|game:report-fps/);
  assert.doesNotMatch(preload, /reportGameFps|game:report-fps/);
  assert.doesNotMatch(renderer, /optFps|optPayType|optRegionModel|optSyncRegionModel|stageFps|btnFps|reportGameFps|getFpsInfo|isKnownFps|applyLauncherGameFps|closeFpsPanel|updateFpsUi|applyFps\b|toggleFpsPanel|selectFps\b|game-fps/);

  // Settings: old default profiles (均衡 <=0.3.9, 超清（动态码率）0.3.10–0.3.36)
  // migrate once to the 超清（官方码率） default with schema v3.
  const loadSettings = renderer.slice(renderer.indexOf("function loadSettings"), renderer.indexOf("function saveSettings"));
  const saveSettings = renderer.slice(renderer.indexOf("function saveSettings"), renderer.indexOf("function readSettings"));
  const readSettings = renderer.slice(renderer.indexOf("function readSettings"), renderer.indexOf("// Login/import inputs"));
  assert.doesNotMatch(loadSettings, /optFps|optPayType|optRegionModel|optSyncRegionModel|raw\.fps|raw\.payType|raw\.regionModel|raw\.syncRegionModel/);
  assert.match(saveSettings, /settingsSchemaVersion: SETTINGS_SCHEMA_VERSION/);
  assert.match(saveSettings, /fps: WELINK\.launch\.fps/);
  assert.match(saveSettings, /const quality = parseQualityOption\(ui\.optBitrateGear\.value\);/);
  assert.match(saveSettings, /bitrateGear: quality\.bitrateGear,/);
  assert.match(saveSettings, /bitrateRange: formatBitrateRange\(quality\.bitrateRange\) \?\? "official"/);
  assert.doesNotMatch(saveSettings, /payType|regionModel|syncRegionModel/);
  assert.match(readSettings, /fps: WELINK\.launch\.fps/);
  assert.match(readSettings, /const quality = parseQualityOption\(ui\.optBitrateGear\.value\);/);
  assert.match(readSettings, /bitrateGear: quality\.bitrateGear,/);
  assert.match(readSettings, /\.\.\.\(quality\.bitrateRange \? \{ bitrateRange: quality\.bitrateRange \} : \{\}\)/);
  assert.match(loadSettings, /raw\.bitrateGear !== undefined \|\| raw\.bitrateRange !== undefined/);
  assert.match(
    loadSettings,
    /const range =\s*raw\.bitrateRange === undefined \|\| raw\.bitrateRange === null \? "official" : raw\.bitrateRange;/,
  );
  assert.match(loadSettings, /const value = getQualityOptionValue\(gear, range\);/);
  assert.doesNotMatch(loadSettings, /optBitrateRange/);
  assert.match(readSettings, /payType: "auto"/);
  assert.doesNotMatch(readSettings, /regionModel|syncRegionModel/);
  assert.match(renderer, /const migratedValue = migrateLegacyQualityOption\(raw\);/);
  assert.match(
    renderer,
    /if \(migratedValue !== null\)\s*\{\s*ui\.optBitrateGear\.value = migratedValue;\s*saveSettings\(\);/,
  );

  // First-frame setup waits for videoPlaying + LocalIm/ChannelType/PackedData
  // handshake (bounded fallback), starts official SDKHeartBeat every 1s, and
  // retries failed settings sends instead of marking them sent.
  const handshake = renderer.slice(
    renderer.indexOf("function hasFirstFrameHandshake"),
    renderer.indexOf("function maybeSendFirstFrameSetup"),
  );
  assert.match(
    handshake,
    /rt\.dcOpen &&[\s\S]*?rt\.dc\.readyState === "open" &&[\s\S]*?rt\.localImSent &&[\s\S]*?rt\.channelTypeSent &&[\s\S]*?rt\.packedDataSent/,
  );
  const firstSetup = renderer.slice(
    renderer.indexOf("function maybeSendFirstFrameSetup"),
    renderer.indexOf("function applyFirstFrameSettings"),
  );
  assert.match(firstSetup, /if \(!rt\.videoPlaying\) return false;/);
  assert.match(firstSetup, /if \(!hasFirstFrameHandshake\(rt\) && !allowIncomplete\)/);
  assert.match(firstSetup, /rt\.firstFrameFallbackTimer = setTimeout\([\s\S]*?2500\)/);
  assert.match(firstSetup, /hasFirstFrameHandshake\(rt\)[\s\S]*?"handshake-ready"/);
  assert.match(firstSetup, /"handshake-fallback", \{ allowIncomplete: true \}/);
  assert.match(firstSetup, /startSdkHeartbeatLoop\(rt\);/);
  assert.match(firstSetup, /maybeSendInterceptApp\(rt\);/);
  assert.match(firstSetup, /const ok = applyFirstFrameSettings\(rt\);/);
  assert.match(firstSetup, /rt\.firstFrameRetryTimer = setTimeout\([\s\S]*?1500\)/);

  const sdkHeartbeat = renderer.slice(
    renderer.indexOf("function startSdkHeartbeatLoop"),
    renderer.indexOf("function maybeStartReadyLoop"),
  );
  assert.match(sdkHeartbeat, /bytes = buildSdkHeartbeatCmdBytes\(\);/);
  assert.match(sdkHeartbeat, /WELINK\.sdkHeartbeatIntervalMs \|\| 1000/);
  assert.match(sdkHeartbeat, /rt\.dc\.send\(bytes\);/);
  assert.match(sdkHeartbeat, /官方首帧流程开始发送 SDKHeartBeat/);

  const closeRuntime = renderer.slice(
    renderer.indexOf("function closeRuntime"),
    renderer.indexOf("function reportGameStatus"),
  );
  assert.match(closeRuntime, /clearInterval\(rt\.sdkHeartbeatTimer\)/);
  assert.match(closeRuntime, /clearTimeout\(rt\.firstFrameFallbackTimer\)/);
  assert.match(closeRuntime, /clearTimeout\(rt\.firstFrameRetryTimer\)/);

  const packedData = renderer.slice(
    renderer.indexOf("function sendPackedDataResponse"),
    renderer.indexOf("function maybeSendInterceptApp"),
  );
  assert.match(packedData, /maybeSendFirstFrameSetup\(rt, "packed-data"\);/);
  const dataChannel = renderer.slice(
    renderer.indexOf("function setupDataChannel"),
    renderer.indexOf("function setupRemoteDataChannel"),
  );
  assert.match(dataChannel, /maybeSendFirstFrameSetup\(rt, "dc-open"\);/);
  assert.doesNotMatch(dataChannel, /applyFirstFrameSettings\(rt\)/);

  // First-frame settings use labelled tier ranges + FPS and update both menus.
  const firstFrame = renderer.slice(
    renderer.indexOf("function applyFirstFrameSettings"),
    renderer.indexOf("function applyQualityGear"),
  );
  assert.match(firstFrame, /const fps = normalizeFps\(rt\.options\?\.fps \?\? state\.currentOptions\?\.fps\);/);
  assert.match(firstFrame, /const gear = getBitrateGearRange\(rt\);/);
  assert.match(renderer, /function getBitrateRangeOption\(rt\)/);
  assert.match(renderer, /function getBitrateGearRange\(rt, gearValue\)/);
  assert.match(
    renderer,
    /getBitrateGearRangeInfo\([\s\S]*?\{ bitrateRange: getBitrateRangeOption\(rt\) \}/,
  );
  assert.match(firstFrame, /实验动态码率/);
  assert.match(firstFrame, /packets\.push\(\{ name: "ResetVideoBitrate", bytes: buildResetVideoBitrateCmdBytes\(gear\.upperLimit\) \}\);/);
  assert.match(firstFrame, /packets\.push\(\{ name: "autoBitrateAdjust", bytes: buildAutoBitrateAdjustCmdBytes\(gear\.lowerLimit\) \}\);/);
  assert.match(firstFrame, /packets\.push\(\{ name: "SetFps", bytes: buildSetFpsCmdBytes\(fps\) \}\);/);
  assert.match(firstFrame, /画质「\$\{gear\.label\}」/);
  assert.match(firstFrame, /FPS=\$\{fps\}/);
  assert.match(firstFrame, /updateQualityUi\(rt\);/);
  assert.doesNotMatch(firstFrame, /updateFpsUi|reportGameFps|applyFps/);

  const playing = renderer.slice(
    renderer.indexOf('ui.gameVideo.addEventListener("playing"'),
    renderer.indexOf('ui.gameVideo.addEventListener("loadedmetadata"'),
  );
  assert.match(playing, /maybeSendFirstFrameSetup\(rt, "playing"\);/);
  assert.doesNotMatch(playing, /applyFirstFrameSettings\(rt\)/);
  const loadeddata = renderer.slice(
    renderer.indexOf('ui.gameVideo.addEventListener("loadeddata"'),
    renderer.indexOf('ui.gameVideo.addEventListener("canplay"'),
  );
  assert.match(loadeddata, /srcObject\.active !== false/);
  assert.match(loadeddata, /maybeSendFirstFrameSetup\(rt, "loadeddata"\);/);
  const canplay = renderer.slice(
    renderer.indexOf('ui.gameVideo.addEventListener("canplay"'),
    renderer.indexOf('ui.gameVideo.addEventListener("waiting"'),
  );
  assert.match(canplay, /maybeSendFirstFrameSetup\(rt, "canplay"\);/);

  // Official BitrateChange feedback is parsed/logged, including codec mismatch.
  const bitrateChange = renderer.slice(
    renderer.indexOf('case "bitrate_change":'),
    renderer.indexOf('case "server_note":'),
  );
  assert.match(bitrateChange, /rt\.lastServerBitrate = bitrate;/);
  assert.match(bitrateChange, /云端码率反馈 BitrateChange/);
  assert.match(bitrateChange, /result\.codecType !== expectedCodec/);
  assert.match(bitrateChange, /不自动重连切换编码/);

  // Quality switch: same gear is still re-sent per official setBitrateRange.
  const applyQuality = renderer.slice(
    renderer.indexOf("function applyQualityGear"),
    renderer.indexOf("function toggleQualityPanel"),
  );
  assert.match(applyQuality, /if \(!isKnownBitrateGear\(gear\)\)/);
  assert.match(applyQuality, /if \(!rt\.dc \|\| rt\.dc\.readyState !== "open"\)/);
  assert.match(applyQuality, /if \(!rt\.videoPlaying \|\| !rt\.firstFrameSettingsSent\)/);
  assert.match(applyQuality, /const sameGear = next\.gear === previous\.gear;/);
  assert.match(applyQuality, /const bitrateRange = getBitrateRangeOption\(rt\);/);
  assert.match(applyQuality, /const next = getBitrateGearRangeInfo\(gear, \{ bitrateRange \}\);/);
  assert.match(applyQuality, /packets = buildQualitySwitchPackets\(next\.gear, \{ bitrateRange \}\);/);
  assert.match(applyQuality, /for \(const packet of packets\)\s*\{[\s\S]*?sendDcBytes\(rt, packet\.bytes\)/);
  assert.match(applyQuality, /已按官方流程重新下发当前画质/);
  assert.match(applyQuality, /rt\.options\.bitrateGear = next\.gear;/);
  assert.match(applyQuality, /state\.currentOptions\.bitrateGear = next\.gear;/);
  assert.match(applyQuality, /reportGameQuality\(next\.gear\);/);
  assert.match(applyQuality, /updateQualityUi\(rt, \{ closePanel: true \}\);/);
  assert.match(applyQuality, /refreshStageStatus\(rt\);/);
  assert.doesNotMatch(applyQuality, /applyFirstFrameSettings|new RTCPeerConnection|intercept_app/);

  const liveControl = renderer.slice(
    renderer.indexOf("function isLiveControlAvailable"),
    renderer.indexOf("function updateQualityUi"),
  );
  assert.match(
    liveControl,
    /rt &&[\s\S]*?!rt\.closed &&[\s\S]*?rt\.videoPlaying &&[\s\S]*?rt\.dc\.readyState === "open" &&[\s\S]*?rt\.dcOpen &&[\s\S]*?rt\.firstFrameSettingsSent/,
  );
  const updateQuality = renderer.slice(
    renderer.indexOf("function updateQualityUi"),
    renderer.indexOf("function cleanupStageUi"),
  );
  assert.match(updateQuality, /if \(!isLiveControlAvailable\(rt\)\)/);
  assert.match(updateQuality, /const bitrateRange = getBitrateRangeOption\(rt\);/);
  assert.match(updateQuality, /getBitrateGearRangeInfo\(/);
  assert.match(updateQuality, /superHdRange\.customRange/);
  assert.match(updateQuality, /ui\.qualityGear1Detail\.textContent/);
  assert.match(updateQuality, /const locked = isRelativeMouseMode\(rt\);/);
  assert.match(updateQuality, /ui\.stageQuality\.classList\.toggle\("mouse-locked", locked\);/);
  assert.match(updateQuality, /option\.disabled = locked;/);
  assert.match(updateQuality, /closeQualityPanel\(\);/);

  const togglePanel = renderer.slice(
    renderer.indexOf("function toggleQualityPanel"),
    renderer.indexOf("function selectQualityGear"),
  );
  assert.match(togglePanel, /if \(isRelativeMouseMode\(rt\) \|\| !ui\.btnQualityToggle \|\| !ui\.stageQualityPanel\) return;/);
  assert.doesNotMatch(togglePanel, /closeFpsPanel/);
  assert.match(togglePanel, /const open = ui\.stageQualityPanel\.hidden;/);
  assert.match(togglePanel, /ui\.stageQualityPanel\.hidden = !open;/);
  assert.match(togglePanel, /aria-expanded/);

  const selectQuality = renderer.slice(
    renderer.indexOf("function selectQualityGear"),
    renderer.indexOf("function nextGameDataIndex"),
  );
  assert.match(selectQuality, /if \(isRelativeMouseMode\(rt\)\) return;/);
  assert.match(selectQuality, /if \(!applyQualityGear\(rt, gear\)\) updateQualityUi\(rt\);/);

  // Game -> main -> launcher sync and log lines for quality.
  const report = renderer.slice(
    renderer.indexOf("function reportGameQuality"),
    renderer.indexOf("function exitGameWindow"),
  );
  assert.match(report, /api\.reportGameQuality\(\{ bitrateGear: normalizeBitrateGear\(gear\) \}\)/);
  assert.doesNotMatch(report, /reportGameFps|api\.reportGameFps/);
  const launcherQuality = renderer.slice(
    renderer.indexOf("function applyLauncherGameQuality"),
    renderer.indexOf("function applyLauncherGameSuperResolution"),
  );
  assert.match(launcherQuality, /if \(!isKnownBitrateGear\(gear\) \|\| !ui\.optBitrateGear\) return;/);
  assert.match(launcherQuality, /const value = getQualityOptionValue\(gear, bitrateRange\);/);
  assert.match(launcherQuality, /ui\.optBitrateGear\.value = value;/);
  assert.match(launcherQuality, /saveSettings\(\);/);
  assert.match(launcherQuality, /const label = info\.customRange \? `\$\{info\.label\}（动态码率）` : info\.label;/);
  assert.match(renderer, /if \(payload\.type === "game-quality"\)\s*\{\s*applyLauncherGameQuality\(payload\.bitrateGear, payload\.bitrateRange\);/);
  assert.match(renderer, /ui\.btnQualityToggle\.addEventListener\("click", toggleQualityPanel\);/);
  assert.match(renderer, /ui\.btnQualityGear1\.addEventListener\("click", \(\) => selectQualityGear\(1\)\);/);
  assert.match(renderer, /ui\.btnQualityGear2\.addEventListener\("click", \(\) => selectQualityGear\(2\)\);/);
  assert.match(
    renderer,
    /ui\.gameVideo\.addEventListener\("mousedown", \(\) => \{\s*closeQualityPanel\(\);\s*\}\);/,
  );
  assert.match(renderer, /\.stage-overlay, \.stage-toolbar, \.stage-quality"/);
  const refresh = renderer.slice(
    renderer.indexOf("function refreshStageStatus"),
    renderer.indexOf("function blurStageUiFocus"),
  );
  assert.match(refresh, /const parts = \[rt\.serverRegionLabel \|\| "云端游戏服务器"\];/);
  assert.doesNotMatch(refresh, /parts\.push\(`画质 \$\{quality\.label\}`\)/);
  assert.doesNotMatch(refresh, /parts\.push\(`帧率/);
  assert.doesNotMatch(refresh, /mouseLocked|mouseLockSupported|cursorStatus|superResolutionEnabled/);
  assert.match(refresh, /updateNetworkSpeedUi\(rt\);/);
  assert.match(refresh, /updateQualityUi\(rt\);/);
  assert.doesNotMatch(refresh, /updateFpsUi/);
  const cleanup = renderer.slice(
    renderer.indexOf("function cleanupStageUi"),
    renderer.indexOf("// Runtime lifecycle"),
  );
  assert.match(cleanup, /ui\.stageQuality\.hidden = true;[\s\S]*?ui\.stageQuality\.classList\.remove\("mouse-locked"\);/);
  assert.match(cleanup, /closeQualityPanel\(\);/);
  assert.doesNotMatch(cleanup, /stageFps|closeFpsPanel|updateFpsUi/);

  const uiReadyStart = renderer.indexOf("uiReady: Boolean(");
  const uiReady = renderer.slice(
    uiReadyStart,
    renderer.indexOf("window.__wuwaReady = true", uiReadyStart),
  );
  for (const id of [
    "stageQuality",
    "stageNetSpeed",
    "btnQualityToggle",
    "stageQualityPanel",
    "btnQualityGear1",
    "btnQualityGear2",
    "qualityGear1Detail",
    "optBitrateGear",
    "accountMenu",
    "accountBadge",
  ]) {
    assert.match(uiReady, new RegExp(`ui\\.${id}\\b`), `uiReady missing ${id}`);
  }
  assert.doesNotMatch(uiReady, /stageFps|btnFps|Fps\b/);

  const reportHandler = main.slice(
    main.indexOf('ipcMain.handle("game:report-quality"'),
    main.indexOf('ipcMain.handle("game:report-super-resolution"'),
  );
  assert.match(reportHandler, /if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(reportHandler, /if \(!isKnownBitrateGear\(payload\?\.bitrateGear\)\)/);
  assert.match(reportHandler, /activeGameSession\.options\.bitrateGear = gear;/);
  assert.match(reportHandler, /const bitrateRange = formatBitrateRange\(activeGameSession\?\.options\?\.bitrateRange\) \?\? "official";/);
  assert.match(
    reportHandler,
    /sendWindowEvent\(launcherWindow, "window:event", \{\s*type: "game-quality",\s*bitrateGear: gear,\s*bitrateRange,\s*\}\);/,
  );
  assert.match(reportHandler, /appendAppLog\("game",[\s\S]*?info\.label/);
  assert.match(main, /normalizeGameOptions[\s\S]*?const bitrateGear = normalizeBitrateGear\(source\.bitrateGear\);/);
  assert.match(main, /normalizeGameOptions[\s\S]*?const bitrateRange = normalizeBitrateRange\(source\.bitrateRange\);/);
  assert.match(main, /bitrateRange=\$\{formatBitrateRange\(options\.bitrateRange\) \?\? "official"\}/);
  assert.match(main, /normalizeGameOptions[\s\S]*?const fps = normalizeFps\(source\.fps\);/);
  assert.match(main, /normalizeGameOptions[\s\S]*?regionModel = parsedRegionModel;/);
  assert.match(main, /云端启动参数已生成：[\s\S]*?launchParams\.bitRate[\s\S]*?launchParams\.fps[\s\S]*?bitrateGear=\$\{options\.bitrateGear\}/);
  assert.match(main, /"reportGameQuality",/);
  assert.doesNotMatch(main, /"reportGameFps",/);
  assert.match(preload, /reportGameQuality: \(payload\) => invoke\("game:report-quality", payload\)/);
  assert.doesNotMatch(preload, /reportGameFps: \(payload\) => invoke\("game:report-fps", payload\)/);
});

test("official ExitGame, clipboard, and ServerMessage handling stays bounded and privacy-safe", () => {
  const renderer = read("gui/renderer.mjs");
  const proto = read("src/browser-protocol.mjs");
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");

  assert.match(proto, /export function parseGameMessageJson/);
  assert.match(proto, /case "ClipBoard":/);
  assert.match(proto, /action: "clipboard"/);
  assert.match(proto, /arg === "clipboard"/);
  assert.match(proto, /action: "server_message"/);

  assert.match(renderer, /parseGameMessageJson/);
  assert.match(renderer, /MAX_CLIPBOARD_TEXT_CHARS = 1024 \* 1024/);
  assert.match(renderer, /function writeGameClipboard/);
  assert.match(renderer, /case "ClipBoardCopy"/);
  assert.match(renderer, /payload\.CopyText/);
  assert.match(renderer, /writeGameClipboard\(rt, copyText, "ClipBoardCopy"\)/);
  assert.match(renderer, /case "ExitGame"/);
  assert.match(renderer, /payload\.Content/);
  assert.match(renderer, /function handleGameExitRequest/);
  assert.match(renderer, /case "server_message"/);
  assert.match(renderer, /云端消息 ServerMessage/);
  assert.match(renderer, /case "clipboard":/);
  assert.match(renderer, /result\.subtype === "clipboard"/);
  assert.match(renderer, /writeGameClipboard\(rt, result\.text, "ARM_CLIP_DATA0"\)/);
  assert.match(renderer, /writeGameClipboard\(rt, result\.text, "OnOthers"\)/);

  const clipboardFn = renderer.slice(
    renderer.indexOf("function cleanClipboardText"),
    renderer.indexOf("function sanitizeExitPromptContent"),
  );
  assert.match(clipboardFn, /replace\(\/\\0\/g, ""\)/);
  assert.match(clipboardFn, /text\.length > MAX_CLIPBOARD_TEXT_CHARS/);
  assert.match(clipboardFn, /api\.writeClipboardText\(text\)/);
  assert.match(clipboardFn, /已写入系统剪贴板（\$\{text\.length\} 字符，内容不记录）/);
  assert.doesNotMatch(clipboardFn, /\$\{text\}/);
  assert.doesNotMatch(clipboardFn, /\$\{rawText\}/);
  assert.doesNotMatch(clipboardFn, /error\?\.message/);

  const exitFn = renderer.slice(
    renderer.indexOf("function handleGameExitRequest"),
    renderer.indexOf("function handleKeyedGameData"),
  );
  assert.match(exitFn, /rt\.exitPromptActive = true/);
  assert.match(exitFn, /clearReconnectRuntimeTimers\(rt\)/);
  assert.match(exitFn, /clearRestartTimers\(rt\)/);
  assert.match(exitFn, /stopGamepadLoop\(rt\)/);
  assert.match(exitFn, /releaseAllInputs\(rt\)/);
  assert.match(exitFn, /setMouseLockState\(false\)/);
  assert.match(exitFn, /cancelLabel: "退出游戏"/);
  assert.match(exitFn, /exitPrompt: true/);

  const showOverlay = renderer.slice(
    renderer.indexOf("function showStageOverlay"),
    renderer.indexOf("function hideStageOverlay"),
  );
  assert.match(showOverlay, /runtime\?\.exitPromptActive && !gameExiting && !exitPrompt/);
  const hideOverlay = renderer.slice(
    renderer.indexOf("function hideStageOverlay"),
    renderer.indexOf("function updateStreamingWaitingOverlay"),
  );
  assert.match(hideOverlay, /runtime\?\.exitPromptActive && !gameExiting/);
  for (const name of ["canSendGameInput", "canSendGamepadInput", "isLiveControlAvailable"]) {
    const fn = renderer.slice(
      renderer.indexOf(`function ${name}`),
      renderer.indexOf(`function ${name}`) + 500,
    );
    assert.match(fn, /!rt\.exitPromptActive/, `${name} must block input while exit prompt is active`);
  }

  assert.match(main, /import \{[\s\S]*?clipboard,[\s\S]*?\} from "electron";/);
  assert.match(main, /const CLIPBOARD_TEXT_LIMIT = 1024 \* 1024;/);
  assert.match(main, /ipcMain\.handle\("game:write-clipboard"/);
  const clipHandler = main.slice(
    main.indexOf('ipcMain.handle("game:write-clipboard"'),
    main.indexOf('ipcMain.handle("game:focus-window"'),
  );
  assert.match(clipHandler, /if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(clipHandler, /text\.length > CLIPBOARD_TEXT_LIMIT/);
  assert.match(clipHandler, /clipboard\.writeText\(text\)/);
  assert.match(clipHandler, /return \{ ok: true \};/);
  assert.doesNotMatch(clipHandler, /appendAppLog|console\.log|payload\.text\s*[,)]/);
  assert.match(main, /"writeClipboardText",/);
  assert.match(preload, /writeClipboardText: \(text\) => invoke\("game:write-clipboard", \{ text \}\)/);
});

test("画质增强 Beta uses local WebGL2 gating, overlay and launcher sync", () => {
  const html = read("gui/index.html");
  const css = read("gui/style.css");
  const renderer = read("gui/renderer.mjs");
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");

  // Canvas overlay sits directly above the video; the raw video remains the
  // input/audio source and is restored immediately when enhancement stops or
  // fails.
  const stageVideo = html.slice(
    html.indexOf('<div id="videoStage"'),
    html.indexOf('<div class="stage-toolbar">'),
  );
  assert.match(stageVideo, /<video id="gameVideo"[^>]*><\/video>\s*<canvas id="gameCanvas" hidden aria-hidden="true"><\/canvas>/);
  // Canvas is an opaque overlay above the still-playing video; do not hide the
  // underlying video (keeps requestVideoFrameCallback frames flowing).
  assert.match(css, /#gameVideo\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?object-fit:\s*contain;/);
  assert.doesNotMatch(css, /#gameVideo\.super-resolution-active/);
  assert.match(css, /#gameCanvas\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?object-fit:\s*contain;[\s\S]*?pointer-events:\s*none;/);
  assert.match(css, /\.stage-super-res-section\s*\{/);
  assert.match(css, /\.stage-super-res-divider\s*\{/);

  // Launcher setting is saved with the existing video options and the
  // in-game toggle lives in the quality panel with a beta label/hint.
  assert.match(html, /<input id="optSuperResolution" type="checkbox">/);
  assert.match(html, /画质增强 Beta/);
  assert.match(html, /本地 WebGL2 实时锐化，增强游戏画面清晰度；需显卡硬件加速 WebGL2，性能不足或失败会自动回退原画。/);
  assert.doesNotMatch(html, /qualityEnhancement/);
  const qualityPanel = html.slice(
    html.indexOf('id="stageQualityPanel"'),
    html.indexOf('id="stageStatus"'),
  );
  assert.match(qualityPanel, /id="stageSuperResSection"[^>]*hidden>/);
  assert.match(qualityPanel, /id="btnSuperRes"[^>]*aria-pressed="false"[^>]*disabled>/);
  assert.match(qualityPanel, /id="superResLabel"/);
  assert.match(qualityPanel, /id="superResDetail"/);
  assert.match(qualityPanel, /本地 WebGL2 实时锐化，增强画面清晰度；需显卡硬件加速 WebGL2，性能不足或失败会自动回退原画。/);
  assert.doesNotMatch(qualityPanel, /qualityEnhancement/);
  assert.match(qualityPanel, /自动回退原画/);

  // Renderer imports and settings persistence.
  const rendererImports = renderer.slice(0, renderer.indexOf('from "../src/browser-protocol.mjs"'));
  for (const name of [
    "FrameEnhancer",
    "SUPER_RESOLUTION_LABEL",
    "getSuperResolutionSupport",
    "isSoftwareWebGlRenderer",
    "normalizeSuperResolutionEnabled",
    "readWebGlRenderer",
  ]) {
    assert.match(rendererImports, new RegExp(`\\b${name}\\b`), `renderer missing ${name}`);
  }
  assert.match(rendererImports, /from "\.\.\/src\/super-resolution\.mjs"/);
  const saveSettings = renderer.slice(renderer.indexOf("function saveSettings"), renderer.indexOf("function readSettings"));
  const readSettings = renderer.slice(renderer.indexOf("function readSettings"), renderer.indexOf("// Login/import inputs"));
  assert.match(saveSettings, /superResolution: normalizeSuperResolutionEnabled\(ui\.optSuperResolution\.checked\)/);
  assert.match(readSettings, /superResolution: normalizeSuperResolutionEnabled\(ui\.optSuperResolution\.checked\)/);
  assert.match(renderer, /if \(typeof raw\.superResolution === "boolean"\)\s*\{\s*ui\.optSuperResolution\.checked = normalizeSuperResolutionEnabled\(raw\.superResolution\);\s*\}/);
  assert.match(renderer, /ui\.optResolution,\s*ui\.optBitrateGear,\s*ui\.optSuperResolution\]\.filter\(Boolean\)/);

  // Support detection is local WebGL2 only and logs just booleans.
  assert.match(renderer, /function detectWebGl2Support\(\)/);
  assert.match(renderer, /getContext\("webgl2"\)/);
  assert.match(renderer, /gl instanceof WebGL2RenderingContext/);
  assert.match(renderer, /WEBGL_lose_context/);
  assert.match(renderer, /function getWebGl2SupportInfo\(\)/);
  assert.match(renderer, /softwareRenderer: webgl2 && isSoftwareWebGlRenderer\(renderer\)/);
  assert.match(
    renderer,
    /getSuperResolutionSupport\(\{\s*webgl2: detectWebGl2Support\(\),\s*softwareRenderer: webglInfo\.softwareRenderer,\s*\}\)/,
  );
  assert.match(renderer, /superResolutionEligible: superResolutionSupport\.eligible/);
  assert.match(renderer, /superResolutionWebgl2: superResolutionSupport\.webgl2/);
  assert.match(renderer, /superResolutionSupported: superResolutionSupport\.supported/);
  assert.match(renderer, /webglRenderer: webglInfo\.renderer/);
  assert.match(renderer, /webglSoftwareRenderer: webglInfo\.softwareRenderer/);
  assert.match(renderer, /画质增强 Beta 检测：WebGL2=/);
  assert.match(renderer, /软件渲染，已禁用/);
  assert.doesNotMatch(renderer, /qualityEnhancement/);
  assert.doesNotMatch(renderer, /画质增强 Beta 检测[\s\S]{0,200}(?:sdkData|token|cuid)/);

  // Runtime lifecycle: auto-enable saved preference on playing, disable on
  // teardown/cleanup/failure and fall back to raw video.
  const playing = renderer.slice(
    renderer.indexOf('ui.gameVideo.addEventListener("playing"'),
    renderer.indexOf('ui.gameVideo.addEventListener("loadedmetadata"'),
  );
  assert.match(playing, /applySuperResolutionOnPlaying\(rt\);/);
  assert.match(playing, /startVideoPacingMonitor\(rt\);/);
  const teardown = renderer.slice(
    renderer.indexOf("function teardownConnection"),
    renderer.indexOf("function closeRuntime"),
  );
  assert.match(teardown, /stopSuperResolutionRenderer\(\);/);
  assert.match(teardown, /stopVideoPacingMonitor\(rt\);/);
  assert.match(teardown, /rt\.superResolutionEnabled = false;/);
  assert.match(teardown, /rt\.superResolutionAutoTried = false;/);
  const cleanup = renderer.slice(
    renderer.indexOf("function cleanupStageUi"),
    renderer.indexOf("// Runtime lifecycle"),
  );
  assert.match(cleanup, /stopSuperResolutionRenderer\(\);/);
  assert.match(cleanup, /stopVideoPacingMonitor\(runtime\);/);
  assert.match(cleanup, /resetSuperResolutionUi\(\);/);
  const beforeUnload = renderer.slice(
    renderer.indexOf('window.addEventListener("beforeunload"'),
    renderer.indexOf("async function smokeWebrtcProbe"),
  );
  assert.match(beforeUnload, /stopSuperResolutionRenderer\(\);/);

  const enableFn = renderer.slice(
    renderer.indexOf("function enableSuperResolution"),
    renderer.indexOf("function disableSuperResolution"),
  );
  assert.match(enableFn, /if \(!rt\.superResolutionSupported\)/);
  assert.match(enableFn, /if \(!rt\.videoPlaying\)/);
  assert.match(enableFn, /const enhancer = getSuperResolutionEnhancer\(\);/);
  assert.match(enableFn, /if \(!enhancer\.start\(\)\)/);
  assert.match(enableFn, /handleSuperResolutionRuntimeFailure\(rt, enhancer\.lastError \|\| "WebGL2 初始化失败"\)/);
  assert.match(enableFn, /logLine\([\s\S]*?SuperResolutionLabel|logLine\([\s\S]*?SUPER_RESOLUTION_LABEL/);
  assert.match(enableFn, /reportGameSuperResolution\(true\);/);
  assert.match(enableFn, /startSuperResolutionPerfWatch\(rt\);/);
  assert.match(renderer, /function startSuperResolutionPerfWatch\(rt\)/);
  assert.match(renderer, /function stopSuperResolutionPerfWatch\(\)/);
  assert.match(renderer, /SUPER_RESOLUTION_PERF_SAMPLE_MS\s*=\s*2500/);
  assert.match(renderer, /SUPER_RESOLUTION_MIN_RENDER_RATIO\s*=\s*0\.85/);
  assert.match(renderer, /function startVideoPacingMonitor\(rt\)/);
  assert.match(renderer, /function stopVideoPacingMonitor\(rt\)/);
  assert.match(renderer, /requestVideoFrameCallback\(onFrame\)/);
  assert.match(renderer, /recordVideoPacingFrame\(tracker, nowPerformanceMs\(\)\)/);
  assert.match(renderer, /readVideoPacingState\(rt\)/);
  assert.match(renderer, /presentedFps < referenceFps \* SUPER_RESOLUTION_MIN_RENDER_RATIO/);
  assert.match(renderer, /性能不足/);
  assert.match(renderer, /handleSuperResolutionRuntimeFailure\(\s*rt,\s*`性能不足/);
  const disableFn = renderer.slice(
    renderer.indexOf("function disableSuperResolution"),
    renderer.indexOf("function applySuperResolutionOnPlaying"),
  );
  assert.match(disableFn, /stopSuperResolutionRenderer\(\);/);
  assert.match(disableFn, /rt\.superResolutionEnabled = false;/);
  assert.match(disableFn, /reportGameSuperResolution\(false\);/);
  const autoFn = renderer.slice(
    renderer.indexOf("function applySuperResolutionOnPlaying"),
    renderer.indexOf("function toggleSuperResolution"),
  );
  assert.match(autoFn, /if \(!state\.superResolutionPreference \|\| rt\.superResolutionAutoTried\)/);
  assert.match(autoFn, /rt\.superResolutionAutoTried = true;/);
  assert.match(autoFn, /enableSuperResolution\(rt, \{ persist: false \}\);/);
  const failureFn = renderer.slice(
    renderer.indexOf("function handleSuperResolutionRuntimeFailure"),
    renderer.indexOf("function updateQualityUi"),
  );
  assert.match(failureFn, /rt\.superResolutionSupported = false;/);
  assert.match(failureFn, /state\.superResolutionPreference = false;/);
  assert.match(failureFn, /saveSettings\(\);/);
  assert.match(failureFn, /回退原画/);
  assert.match(failureFn, /reportGameSuperResolution\(false\);/);
  assert.doesNotMatch(renderer, /if \(rt\.superResolutionEnabled\) parts\.push\("画质增强开启"\)/);
  assert.match(renderer, /updateSuperResolutionUi\(rt\);\s*\n\s*if \(!isGameRole \|\| !ui\.stageQuality\) return;/);
  assert.match(renderer, /if \(!isLiveControlAvailable\(rt\) \|\| !rt\.superResolutionSupported\)/);
  assert.match(renderer, /ui\.btnSuperRes\.disabled = locked;/);
  assert.match(renderer, /ui\.btnSuperRes\.classList\.toggle\("active", enabled\)/);
  assert.match(renderer, /ui\.btnSuperRes\.setAttribute\("aria-pressed", enabled \? "true" : "false"\)/);
  assert.match(renderer, /if \(ui\.btnSuperRes\) ui\.btnSuperRes\.addEventListener\("click", toggleSuperResolution\)/);
  assert.match(renderer, /if \(isRelativeMouseMode\(rt\)\) return;\s*blurStageUiFocus\(\);\s*if \(rt\.superResolutionEnabled\) disableSuperResolution\(rt\);\s*else enableSuperResolution\(rt\);\s*refreshStageStatus\(rt\);/);

  // Game -> main -> launcher sync and launch options.
  assert.match(renderer, /function reportGameSuperResolution\(enabled\)/);
  assert.match(renderer, /api\.reportGameSuperResolution\(\{\s*enabled: normalizeSuperResolutionEnabled\(enabled\),\s*\}\)/);
  assert.match(renderer, /if \(payload\.type === "game-super-resolution"\)\s*\{\s*applyLauncherGameSuperResolution\(payload\.enabled\);/);
  const launcherSuper = renderer.slice(
    renderer.indexOf("function applyLauncherGameSuperResolution"),
    renderer.indexOf("function applyLauncherGameStatus"),
  );
  assert.match(launcherSuper, /ui\.optSuperResolution\.checked = next;/);
  assert.match(launcherSuper, /state\.superResolutionPreference = next;/);
  assert.match(launcherSuper, /saveSettings\(\);/);
  assert.match(renderer, /state\.superResolutionPreference = normalizeSuperResolutionEnabled\(options\.superResolution\);/);
  assert.match(renderer, /ui\.optSuperResolution\.checked = state\.superResolutionPreference;/);
  assert.match(renderer, /state\.superResolutionPreference = normalizeSuperResolutionEnabled\(\s*ui\.optSuperResolution\?\.checked,\s*\);/);

  const uiReadyStart = renderer.indexOf("uiReady: Boolean(");
  const uiReady = renderer.slice(
    uiReadyStart,
    renderer.indexOf("window.__wuwaReady = true", uiReadyStart),
  );
  for (const id of [
    "gameCanvas",
    "optSuperResolution",
    "stageSuperResSection",
    "btnSuperRes",
    "superResLabel",
    "superResDetail",
  ]) {
    assert.match(uiReady, new RegExp(`ui\\.${id}\\b`), `uiReady missing ${id}`);
  }

  assert.match(main, /superResolution: source\.superResolution === true,/);
  assert.match(main, /superResolution=\$\{options\.superResolution \? 1 : 0\}/);
  const reportHandler = main.slice(
    main.indexOf('ipcMain.handle("game:report-super-resolution"'),
    main.indexOf('ipcMain.handle("game:write-clipboard"'),
  );
  assert.match(reportHandler, /if \(!isGameAppFrame\(event\)\) return forbiddenError\(\);/);
  assert.match(reportHandler, /typeof payload\?\.enabled !== "boolean"/);
  assert.match(reportHandler, /const enabled = payload\.enabled === true;/);
  assert.match(reportHandler, /activeGameSession\.options\.superResolution = enabled;/);
  assert.match(reportHandler, /sendWindowEvent\(launcherWindow, "window:event", \{ type: "game-super-resolution", enabled \}\);/);
  assert.match(reportHandler, /return \{ ok: true, enabled \};/);
  assert.match(main, /"reportGameSuperResolution",/);
  assert.match(preload, /reportGameSuperResolution: \(payload\) => invoke\("game:report-super-resolution", payload\)/);
});

test("bottom-right status is region-only and live bandwidth comes from WebRTC inbound video bytes", () => {
  const renderer = read("gui/renderer.mjs");
  const main = read("gui/main.mjs");
  const html = read("gui/index.html");
  const css = read("gui/style.css");

  assert.match(renderer, /from "\.\.\/src\/network-speed\.mjs";/);
  assert.match(
    renderer,
    /NETWORK_SPEED_POLL_INTERVAL_MS,\s*createNetworkSpeedMeter,\s*extractNetworkMeterBytes,\s*formatNetworkSpeed,\s*formatNetworkSpeedMbps,\s*sampleNetworkSpeed,/,
  );
  const refresh = renderer.slice(
    renderer.indexOf("function refreshStageStatus"),
    renderer.indexOf("function blurStageUiFocus"),
  );
  assert.match(refresh, /const parts = \[rt\.serverRegionLabel \|\| "云端游戏服务器"\];/);
  assert.match(refresh, /ui\.stageStatus\.textContent = parts\.join\(" · "\);/);
  assert.doesNotMatch(refresh, /直连线路|首选线路|运营商匹配线路/);
  assert.doesNotMatch(refresh, /画质增强开启|键鼠直通|游戏显示光标|系统光标已隐藏|系统光标已显示/);
  assert.doesNotMatch(refresh, /鼠标已居中锁定|鼠标已释放|鼠标锁定不可用|Win\+Shift|Esc\/Alt|F11/);
  assert.doesNotMatch(refresh, /firstFrameSettingsSent|getBitrateGearInfo|getFpsInfo/);

  const monitor = renderer.slice(
    renderer.indexOf("function startNetworkSpeedMonitor"),
    renderer.indexOf("function stopNetworkSpeedMonitor"),
  );
  assert.match(monitor, /request = pc\.getStats\(\);/);
  assert.match(monitor, /extractNetworkMeterBytes\(report\)/);
  assert.match(monitor, /const now = Date\.now\(\);/);
  assert.match(monitor, /sampleNetworkSpeed\(meter, totalBytes, now\)/);
  assert.match(monitor, /logNetworkHealthFromReport\(rt, report, now\)/);
  assert.match(monitor, /setInterval\(sample, NETWORK_SPEED_POLL_INTERVAL_MS\)/);
  assert.match(renderer, /function logNetworkHealthFromReport\(rt, report, at\)/);
  assert.match(renderer, /\[网络\] 接收/);
  assert.match(renderer, /from "\.\.\/src\/video-pacing\.mjs";/);
  assert.match(renderer, /rt\.videoDecodedState = \{ at, frames: framesDecoded \};/);
  assert.match(renderer, /takeVideoPacingWindow\(rt\.videoPacing\.tracker, nowPerformanceMs\(\)\)/);
  assert.match(renderer, /显示 \$\{/);
  assert.match(renderer, /播放丢帧 \$\{playbackDropped\}/);
  assert.match(renderer, /解码 \$\{decodeMsPerFrame\.toFixed\(1\)\} ms\/帧/);
  assert.match(renderer, /抖动 \$\{jitterMs\.toFixed\(1\)\}ms/);
  assert.match(renderer, /const SUPER_RESOLUTION_MIN_RENDER_RATIO = 0\.85;/);
  assert.match(monitor, /rt\.netSpeedMeter !== meter/);
  assert.match(monitor, /rt\.connId === connId && rt\.pc === pc/);

  const uiFn = renderer.slice(
    renderer.indexOf("function updateNetworkSpeedUi"),
    renderer.indexOf("function startNetworkSpeedMonitor"),
  );
  assert.match(uiFn, /带宽：\$\{formatNetworkSpeed\(rt\.netSpeedBytesPerSecond\)\}/);
  assert.doesNotMatch(uiFn, /formatNetworkSpeedMbps/);

  assert.match(renderer, /const serverRegion =\s*startResult\.serverRegion \|\| startResult\.primaryRegion \|\| "";/);
  assert.match(renderer, /const serverRegionLabel = formatServerRegion\(\{ region: serverRegion \}\);/);
  assert.match(renderer, /createRuntime\(options, sdkData, target, serverLabel, serverRegionLabel\)/);
  assert.match(renderer, /function createRuntime\(options, sdkData, target, serverLabel = "", serverRegionLabel = ""\)/);
  assert.match(renderer, /rt\.pc = pc;\s*startNetworkSpeedMonitor\(rt, pc\);/);
  assert.match(renderer, /function teardownConnection\(rt, \{ sendExit = false \} = \{\}\) \{\s*if \(!rt\) return;\s*stopNetworkSpeedMonitor\(rt\);/);
  const cleanup = renderer.slice(
    renderer.indexOf("function cleanupStageUi"),
    renderer.indexOf("// Runtime lifecycle"),
  );
  assert.match(cleanup, /ui\.stageNetSpeed\.hidden = true;[\s\S]*?ui\.stageNetSpeed\.textContent = "";/);

  assert.match(main, /const serverRegion = activeGameSession\.summary\?\.primaryRegion \|\| "";/);
  assert.match(main, /serverLabel,\s*serverRegion,/);
  assert.match(html, /id="stageNetSpeed"[^>]*>带宽：-- MB\/s</);
  assert.doesNotMatch(html, /id="stageNetSpeed"[^>]*>[^<]*Mbps/);
  assert.match(css, /\.stage-net-speed\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums;[\s\S]*?white-space:\s*nowrap;/);
});
