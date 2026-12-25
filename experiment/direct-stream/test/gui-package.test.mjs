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
    "build/icon.ico",
    "build/icon.png",
    "src/browser-protocol.mjs",
    "src/browser-input.mjs",
    "src/game-flow.mjs",
    "src/storage.mjs",
    "src/diagnostics.mjs",
    "src/log-sanitize.mjs",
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
  const sent = new Set(matchAll(main, /sendEvent\("([^"]+)"/g));
  assert.ok(invoked.length >= 10);
  assert.deepEqual(invoked.filter((channel) => !handled.has(channel)), []);
  assert.ok(listened.includes("game:event"));
  assert.ok(listened.includes("window:event"));
  assert.deepEqual(listened.filter((channel) => !sent.has(channel)), []);
  assert.ok(sentFromPreload.includes("app:log"));
  assert.deepEqual(sentFromPreload.filter((channel) => !handledOn.has(channel)), []);
});

test("runtime logs persist under data/logs/app.log and are visible in the stage overlay", () => {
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
  assert.match(main, /frameUrl\.startsWith\("wuwa:\/\/app\/"\)/);
  assert.match(main, /logFileOk:/);
  assert.match(main, /webrtcProbe:/);
  assert.match(preload, /log:\s*\(line\)\s*=>\s*ipcRenderer\.send\("app:log"/);
  assert.match(renderer, /api\.log\(line\)/);
  assert.match(renderer, /formatSdpSummary/);
  assert.match(renderer, /formatStatsSummary/);
  assert.match(renderer, /setStageLogOpen/);
  assert.match(renderer, /btnOverlayLog/);
  assert.match(renderer, /btnStageLog/);
  assert.match(html, /id="stageLogPanel"/);
  assert.match(html, /id="stageLogOutput"/);
  assert.match(html, /id="btnOverlayLog"/);
  assert.match(html, /id="btnStageLog"/);
  assert.match(html, /<video id="gameVideo"[^>]*autoplay muted playsinline/);
  assert.match(css, /\.stage-log-panel\s*\{/);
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
  assert.match(renderer, /requestPointerLock/);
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
  assert.match(renderer, /requestGamePointerLock\(\{\s*force:\s*true\s*\}\)/);
  assert.match(renderer, /case "no_input_notify"/);
  assert.match(renderer, /case "cursor"/);
  assert.match(renderer, /case "server_note"/);
  assert.match(renderer, /已开始向云端发送键鼠输入（CtrlMsg）/);
  assert.match(renderer, /键鼠输入已发送（最近 5 秒）/);
  assert.match(renderer, /pointerLock|cursorStatus/);
  assert.match(proto, /export function parseCursorIcon/);
  assert.match(proto, /export function buildLocalImCmdBytes/);
  assert.match(proto, /export function buildChannelTypeCmdBytes/);
  assert.match(proto, /export function buildInterceptAppCmdBytes/);
  assert.match(input, /export function computeVideoContentRect/);
  assert.match(html, /id="gameVideo"/);
  // Input handlers must be gated on playing/DataChannel/log drawer, not on
  // document.pointerLockElement being present.
  const inputSection = renderer.slice(
    renderer.indexOf("function onKeyDown(event)"),
    renderer.indexOf("function onPointerLockChange()"),
  );
  assert.ok(inputSection.length > 1000);
  assert.ok(!/pointerLockElement\s*!==\s*ui\.gameVideo\)\s*return/.test(inputSection));
  assert.match(inputSection, /canSendGameInput\(rt\)/);
  assert.match(inputSection, /sendInputEntries\(/);
  assert.match(inputSection, /requestGamePointerLock\(\{\s*auto:\s*true\s*\}\)/);
});

test("host game login bridge is gated by main, persistent, and never logs credentials", () => {
  const main = read("gui/main.mjs");
  const preload = read("gui/preload.cjs");
  assert.match(main, /GAME_BRIDGE_FILE = path\.join\(DATA_DIR, "game_bridge\.json"\)/);
  assert.match(main, /function getOrCreateGameTraceId\(\)/);
  assert.match(main, /ipcMain\.handle\("game:get-login-bridge"/);
  assert.match(main, /if \(!isMainAppFrame\(event\)\)/);
  assert.match(main, /if \(!gameLaunchGranted\)/);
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
  assert.match(renderer, /queueLoginBridgeReply\(rt, "prelaunch", \{ screenResolution \}\)/);
  assert.match(renderer, /case "game_state"/);
  assert.match(renderer, /function applyFirstFrameSettings/);
  assert.match(renderer, /buildResetVideoBitrateCmdBytes\(gear\.upperLimit\)/);
  assert.match(renderer, /buildAutoBitrateAdjustCmdBytes\(gear\.lowerLimit\)/);
  assert.match(renderer, /buildSetFpsCmdBytes\(fps\)/);
  assert.match(renderer, /buildSetGameResolutionCmdBytes\(physical\.width, physical\.height\)/);
  assert.match(renderer, /sendGameResolutionSetting\(rt, "repeat"\)/);
  assert.match(renderer, /}, 3000\);/);
  assert.match(renderer, /function getGameVideoResolution/);
  assert.match(renderer, /Number\(ui\.gameVideo\?\.videoWidth\)/);
  assert.match(renderer, /Number\(ui\.gameVideo\?\.clientWidth\)/);
  assert.match(renderer, /登录内容不记录/);
  assert.ok(!/logLine\([^)]*(?:loginInfo|\.Token|\.token|\.Uid|\.cuid)/.test(renderer));
});
