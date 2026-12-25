// Renderer: local UI + browser-native WebRTC/Welink handshake and input.
// Only the main process owns the account session/token; this file receives
// the started dispatch sdkData needed for the official web handshake.

import { WELINK, HEARTBEAT_BYTES, EXIT_BYTES } from "../src/constants.mjs";
import {
  appendCandidatesToFirstMediaBrowser,
  buildBusinessDataConfirmCmdBytes,
  buildPackedDataCmdBytes,
  buildSdpInfoBrowser,
  decodeSimpleCmdBytes,
  detectOsFromUserAgent,
  interpretServerCommand,
  prepareOfferSdps,
  rewriteAnswerCandidatesBrowser,
} from "../src/browser-protocol.mjs";
import {
  INPUT_STATE,
  createMouseState,
  encodeCtrlMsg,
  keyboardEntry,
  mouseButtonEntry,
  mouseMoveEntry,
  mouseWheelEntry,
  normalizeModifierKeyCode,
  normalizeWheelValue,
  resolveKeyCode,
  updateMouseState,
} from "../src/browser-input.mjs";

const $ = (id) => document.getElementById(id);
const api = window.wuwaDirect;
const isSmoke = new URLSearchParams(location.search).has("smoke");

const ui = {
  appVersion: $("appVersion"),
  statusDot: $("statusDot"),
  statusText: $("statusText"),
  accountBadge: $("accountBadge"),
  btnFullscreen: $("btnFullscreen"),
  errorBanner: $("errorBanner"),
  booting: $("booting"),
  loginPanel: $("loginPanel"),
  phoneLoginForm: $("phoneLoginForm"),
  phoneInput: $("phoneInput"),
  btnSendCode: $("btnSendCode"),
  sendCodeStatus: $("sendCodeStatus"),
  codeInput: $("codeInput"),
  btnVerify: $("btnVerify"),
  geetestDetails: $("geetestDetails"),
  gtLot: $("gtLot"),
  gtCaptchaOutput: $("gtCaptchaOutput"),
  gtPassToken: $("gtPassToken"),
  gtGenTime: $("gtGenTime"),
  importText: $("importText"),
  btnImportJson: $("btnImportJson"),
  btnImportFile: $("btnImportFile"),
  launcherPanel: $("launcherPanel"),
  btnRefreshWallet: $("btnRefreshWallet"),
  walletLoading: $("walletLoading"),
  walletContent: $("walletContent"),
  walletFree: $("walletFree"),
  walletFreeDetail: $("walletFreeDetail"),
  walletPay: $("walletPay"),
  walletPayDetail: $("walletPayDetail"),
  walletCard: $("walletCard"),
  walletAutoPay: $("walletAutoPay"),
  walletAutoError: $("walletAutoError"),
  walletError: $("walletError"),
  accountDetail: $("accountDetail"),
  btnLogout: $("btnLogout"),
  optResolution: $("optResolution"),
  optFps: $("optFps"),
  optBitrateGear: $("optBitrateGear"),
  optPayType: $("optPayType"),
  optRegionModel: $("optRegionModel"),
  optSyncRegionModel: $("optSyncRegionModel"),
  btnStart: $("btnStart"),
  btnClearLog: $("btnClearLog"),
  logOutput: $("logOutput"),
  stagePanel: $("stagePanel"),
  videoStage: $("videoStage"),
  gameVideo: $("gameVideo"),
  gameAudio: $("gameAudio"),
  stageOverlay: $("stageOverlay"),
  stageSpinner: $("stageSpinner"),
  stageTitle: $("stageTitle"),
  stageMessage: $("stageMessage"),
  btnCancelConnect: $("btnCancelConnect"),
  inputHint: $("inputHint"),
  btnStopGame: $("btnStopGame"),
  btnStageLock: $("btnStageLock"),
  btnStageFullscreen: $("btnStageFullscreen"),
  stageStatus: $("stageStatus"),
};

const state = {
  session: { found: false },
  fullscreen: false,
  wallet: null,
  walletErrorText: "",
  walletBusy: false,
  gamePhase: "idle",
  currentOptions: null,
};

let runtime = null;
let startAttempt = 0;
let walletRequestId = 0;
const logLines = [];
const MAX_LOG_LINES = 240;

const WALLET_PAY_LABELS = {
  auto: "自动选择",
  free: "免费时长",
  pay: "付费时长",
  card: "畅玩卡",
  experience: "体验卡",
  1: "免费时长",
  2: "付费时长",
  3: "畅玩卡",
  4: "体验卡",
};

// ---------------------------------------------------------------------------
// Small UI helpers
// ---------------------------------------------------------------------------

function setStatus(text, kind = "") {
  if (!ui.statusText) return;
  ui.statusText.textContent = String(text || "");
  ui.statusDot.className = `status-dot${kind ? ` ${kind}` : ""}`;
}

function showError(message) {
  if (!ui.errorBanner) return;
  ui.errorBanner.textContent = String(message || "未知错误");
  ui.errorBanner.hidden = false;
}

function clearError() {
  if (!ui.errorBanner) return;
  ui.errorBanner.textContent = "";
  ui.errorBanner.hidden = true;
}

function errorText(err) {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err.kind === "aborted") return "已取消";
  if (err.kind === "busy") return err.message || "已有启动流程正在进行";
  if (err.kind === "geetest") {
    return err.message || "需要 GeeTest v4 验证码 (code=41000)，请先在官方页面完成验证并填写参数";
  }
  return err.message || String(err);
}

function logLine(text) {
  const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  const line = `[${stamp}] ${String(text ?? "").slice(0, 600)}`;
  logLines.push(line);
  if (logLines.length > MAX_LOG_LINES) logLines.splice(0, logLines.length - MAX_LOG_LINES);
  if (ui.logOutput) {
    ui.logOutput.textContent = logLines.join("\n");
    ui.logOutput.scrollTop = ui.logOutput.scrollHeight;
  }
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatDuration(totalSeconds) {
  const total = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

function formatDurationDetail(totalSeconds) {
  const total = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分 ${s} 秒`;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

function payLabel(value) {
  if (value === null || value === undefined) return "-";
  return WALLET_PAY_LABELS[String(value).toLowerCase()] || String(value);
}

function describeCard(card) {
  if (!card) return "无可用卡片";
  if (card.name === "体验卡") {
    return `体验卡（剩余 ${card.day} 天 ${card.hour} 小时）`;
  }
  return `${card.name || "畅玩卡"}（剩余 ${card.day} 天）`;
}

function formatLocalDateTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("zh-CN", { hour12: false });
}

// ---------------------------------------------------------------------------
// Settings persistence (only video options; never credentials)
// ---------------------------------------------------------------------------

const SETTINGS_KEY = "cloudWuwaDirect.gui.settings.v1";

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (!raw || typeof raw !== "object") return;
    if (typeof raw.resolution === "string") {
      const exists = Array.from(ui.optResolution.options).some((o) => o.value === raw.resolution);
      if (exists) ui.optResolution.value = raw.resolution;
    }
    if (raw.fps !== undefined) {
      const value = String(raw.fps);
      if (Array.from(ui.optFps.options).some((o) => o.value === value)) ui.optFps.value = value;
    }
    if (raw.bitrateGear !== undefined) {
      const value = String(raw.bitrateGear);
      if (Array.from(ui.optBitrateGear.options).some((o) => o.value === value)) {
        ui.optBitrateGear.value = value;
      }
    }
    if (typeof raw.payType === "string") {
      if (Array.from(ui.optPayType.options).some((o) => o.value === raw.payType)) {
        ui.optPayType.value = raw.payType;
      }
    }
    if (raw.regionModel !== undefined) {
      const value = String(raw.regionModel);
      if (Array.from(ui.optRegionModel.options).some((o) => o.value === value)) {
        ui.optRegionModel.value = value;
      }
    }
    if (typeof raw.syncRegionModel === "boolean") {
      ui.optSyncRegionModel.checked = raw.syncRegionModel;
    }
  } catch {
    // ignore bad local settings
  }
}

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        resolution: ui.optResolution.value,
        fps: Number(ui.optFps.value),
        bitrateGear: Number(ui.optBitrateGear.value),
        payType: ui.optPayType.value,
        regionModel: Number(ui.optRegionModel.value),
        syncRegionModel: ui.optSyncRegionModel.checked,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

function readSettings() {
  const [width, height] = ui.optResolution.value.split("x").map((n) => Number(n));
  return {
    width,
    height,
    fps: Number(ui.optFps.value),
    bitrateGear: Number(ui.optBitrateGear.value),
    payType: ui.optPayType.value,
    regionModel: Number(ui.optRegionModel.value),
    syncRegionModel: Boolean(ui.optSyncRegionModel.checked),
  };
}

// ---------------------------------------------------------------------------
// Login/import inputs
// ---------------------------------------------------------------------------

function collectGeetest() {
  const raw = {
    lot_number: ui.gtLot.value.trim(),
    captcha_output: ui.gtCaptchaOutput.value.trim(),
    pass_token: ui.gtPassToken.value.trim(),
    gen_time: ui.gtGenTime.value.trim(),
  };
  if (Object.values(raw).every((v) => !v)) return undefined;
  return raw;
}

function clearGeetest() {
  ui.gtLot.value = "";
  ui.gtCaptchaOutput.value = "";
  ui.gtPassToken.value = "";
  ui.gtGenTime.value = "";
  ui.geetestDetails.open = false;
}

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

// ---------------------------------------------------------------------------
// Session / wallet / panels
// ---------------------------------------------------------------------------

function updateAccountUi() {
  const found = Boolean(state.session?.found);
  const summary = state.session?.summary || {};
  if (found) {
    const parts = [];
    if (summary.username) parts.push(summary.username);
    if (summary.phoneMasked) parts.push(summary.phoneMasked);
    const label = parts.join(" · ") || "已登录";
    ui.accountBadge.textContent = label;
    ui.accountBadge.hidden = false;
    const savedAt = summary.updatedAt ? `（保存于 ${formatLocalDateTime(summary.updatedAt)}）` : "";
    ui.accountDetail.textContent = `${label}${savedAt}`;
  } else {
    ui.accountBadge.textContent = "";
    ui.accountBadge.hidden = true;
    ui.accountDetail.textContent = "-";
  }
}

function updateFullscreenUi() {
  const label = state.fullscreen ? "退出全屏 (F11)" : "全屏 (F11)";
  ui.btnFullscreen.textContent = label;
  ui.btnStageFullscreen.textContent = label;
  ui.btnFullscreen.hidden = !(state.gamePhase === "idle" && state.session?.found);
}

function updateStartButton() {
  ui.btnStart.disabled = state.gamePhase !== "idle" || !state.session?.found;
}

function renderPanels() {
  const loggedIn = Boolean(state.session?.found);
  const idle = state.gamePhase === "idle";
  ui.booting.hidden = true;
  ui.loginPanel.hidden = !(idle && !loggedIn);
  ui.launcherPanel.hidden = !(idle && loggedIn);
  ui.stagePanel.hidden = idle;
  updateFullscreenUi();
  updateStartButton();
}

function renderWallet() {
  const wallet = state.wallet;
  ui.btnRefreshWallet.disabled = state.walletBusy;
  ui.walletError.hidden = !state.walletErrorText;
  ui.walletError.textContent = state.walletErrorText || "";
  if (!wallet) {
    ui.walletContent.hidden = true;
    ui.walletLoading.hidden = false;
    ui.walletLoading.textContent = state.walletBusy ? "正在查询时长..." : "点击「刷新」查询可用时长";
    return;
  }
  ui.walletLoading.hidden = true;
  ui.walletContent.hidden = false;
  const free = Number(wallet.freeSeconds) || 0;
  const pay = Number(wallet.paySeconds) || 0;
  ui.walletFree.textContent = formatDuration(free);
  ui.walletFreeDetail.textContent = formatDurationDetail(free);
  ui.walletPay.textContent = formatDuration(pay);
  ui.walletPayDetail.textContent = formatDurationDetail(pay);
  ui.walletCard.textContent = describeCard(wallet.card);
  if (wallet.autoError) {
    ui.walletAutoPay.textContent = "自动选择不可用";
    ui.walletAutoError.textContent = `自动扣费选择失败：${wallet.autoError}`;
    ui.walletAutoError.hidden = false;
  } else {
    ui.walletAutoPay.textContent = payLabel(wallet.autoPayTypeLabel ?? wallet.autoPayType);
    ui.walletAutoError.hidden = true;
    ui.walletAutoError.textContent = "";
  }
}

function applySession(session, { resetWallet = true } = {}) {
  state.session = session && typeof session === "object" ? session : { found: false };
  if (resetWallet) {
    state.wallet = null;
    state.walletErrorText = "";
  }
  updateAccountUi();
  renderPanels();
  renderWallet();
}

async function refreshWallet() {
  if (!state.session?.found || isSmoke || state.walletBusy) return;
  const requestId = ++walletRequestId;
  clearError();
  state.walletBusy = true;
  state.walletErrorText = "";
  renderWallet();
  try {
    const res = await api.getWallet();
    if (requestId !== walletRequestId) return;
    if (!res?.ok) {
      const message = errorText(res?.error);
      state.walletErrorText = message;
      showError(`查询时长失败：${message}`);
      logLine(`[时长] 查询失败：${message}`);
      setStatus("查询时长失败", "error");
      return;
    }
    state.wallet = res.wallet;
    state.walletErrorText = "";
    if (res.session) {
      state.session = res.session;
      updateAccountUi();
    }
    logLine(
      `[时长] 免费 ${formatDuration(res.wallet.freeSeconds)}，付费 ${formatDuration(res.wallet.paySeconds)}，卡片：${describeCard(res.wallet.card)}`,
    );
    setStatus("就绪", "ok");
  } catch (err) {
    if (requestId === walletRequestId) {
      state.walletErrorText = err?.message || String(err);
      showError(`查询时长失败：${state.walletErrorText}`);
    }
  } finally {
    if (requestId === walletRequestId) {
      state.walletBusy = false;
      renderWallet();
    }
  }
}

// ---------------------------------------------------------------------------
// Login actions
// ---------------------------------------------------------------------------

async function handleSendCode() {
  if (!api) return;
  clearError();
  const phone = ui.phoneInput.value.trim();
  if (!phone) {
    showError("请输入手机号");
    return;
  }
  const geetest = collectGeetest();
  ui.btnSendCode.disabled = true;
  ui.sendCodeStatus.textContent = "正在发送...";
  try {
    const res = await api.loginSendCode({ phone, ...(geetest ? { geetest } : {}) });
    if (res?.ok) {
      ui.sendCodeStatus.textContent = "验证码已发送，请查看短信";
      logLine("[登录] 短信验证码已发送");
    } else {
      ui.sendCodeStatus.textContent = "";
      const message = errorText(res?.error);
      showError(`发送验证码失败：${message}`);
      logLine(`[登录] 发送验证码失败：${message}`);
      if (res?.error?.kind === "geetest") ui.geetestDetails.open = true;
    }
  } catch (err) {
    ui.sendCodeStatus.textContent = "";
    showError(`发送验证码失败：${err?.message || err}`);
  } finally {
    ui.btnSendCode.disabled = false;
  }
}

async function handleVerify() {
  if (!api) return;
  clearError();
  const phone = ui.phoneInput.value.trim();
  const code = ui.codeInput.value.trim();
  if (!phone) {
    showError("请输入手机号");
    return;
  }
  if (!code) {
    showError("请输入短信验证码");
    return;
  }
  const geetest = collectGeetest();
  ui.btnVerify.disabled = true;
  ui.sendCodeStatus.textContent = "正在登录...";
  try {
    const res = await api.loginVerify({ phone, code, ...(geetest ? { geetest } : {}) });
    if (res?.ok) {
      ui.sendCodeStatus.textContent = "";
      ui.codeInput.value = "";
      clearGeetest();
      if (Array.isArray(res.warnings)) {
        for (const warning of res.warnings) logLine(`[登录] 提示：${warning}`);
      }
      logLine("[登录] 登录成功，已保存本机会话");
      applySession(res.session, { resetWallet: true });
      setStatus("登录成功，正在查询时长...", "ok");
      await refreshWallet();
    } else {
      ui.sendCodeStatus.textContent = "";
      const message = errorText(res?.error);
      showError(`登录失败：${message}`);
      logLine(`[登录] 登录失败：${message}`);
      if (res?.error?.kind === "geetest") ui.geetestDetails.open = true;
    }
  } catch (err) {
    ui.sendCodeStatus.textContent = "";
    showError(`登录失败：${err?.message || err}`);
  } finally {
    ui.btnVerify.disabled = false;
  }
}

async function handleImportJson() {
  if (!api) return;
  clearError();
  const text = ui.importText.value.trim();
  if (!text) {
    showError("请先粘贴登录信息 JSON");
    return;
  }
  ui.btnImportJson.disabled = true;
  try {
    const res = await api.importLoginJson({ text });
    if (res?.ok) {
      ui.importText.value = "";
      logLine("[登录] 已导入粘贴的登录信息");
      applySession(res.session, { resetWallet: true });
      setStatus("导入成功，正在查询时长...", "ok");
      await refreshWallet();
    } else {
      showError(`导入登录信息失败：${errorText(res?.error)}`);
    }
  } catch (err) {
    showError(`导入登录信息失败：${err?.message || err}`);
  } finally {
    ui.btnImportJson.disabled = false;
  }
}

async function handleImportFile() {
  if (!api) return;
  clearError();
  ui.btnImportFile.disabled = true;
  try {
    const res = await api.importLoginFile();
    if (res?.canceled) return;
    if (res?.ok) {
      logLine("[登录] 已从文件导入登录信息");
      applySession(res.session, { resetWallet: true });
      setStatus("导入成功，正在查询时长...", "ok");
      await refreshWallet();
    } else {
      showError(`从文件导入失败：${errorText(res?.error)}`);
    }
  } catch (err) {
    showError(`从文件导入失败：${err?.message || err}`);
  } finally {
    ui.btnImportFile.disabled = false;
  }
}

async function handleLogout() {
  if (!api) return;
  if (!window.confirm("确定退出当前登录并删除本机保存的会话文件？")) return;
  clearError();
  ui.btnLogout.disabled = true;
  try {
    const res = await api.logout();
    if (res?.ok) {
      walletRequestId += 1;
      state.walletBusy = false;
      applySession(res.session, { resetWallet: true });
      setStatus("已退出登录", "");
      logLine("[登录] 已退出登录并删除本机会话");
    } else {
      showError(`退出登录失败：${errorText(res?.error)}`);
    }
  } catch (err) {
    showError(`退出登录失败：${err?.message || err}`);
  } finally {
    ui.btnLogout.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Fullscreen
// ---------------------------------------------------------------------------

async function toggleFullscreen() {
  if (!api) return;
  const target = !state.fullscreen;
  state.fullscreen = target;
  updateFullscreenUi();
  try {
    const res = await api.setFullscreen(target);
    if (res?.ok) {
      state.fullscreen = Boolean(res.fullscreen);
      updateFullscreenUi();
    }
  } catch (err) {
    logLine(`切换全屏失败：${err?.message || err}`);
  }
}

function handleWindowEvent(payload) {
  if (payload?.type === "fullscreen") {
    state.fullscreen = Boolean(payload.fullscreen);
    updateFullscreenUi();
  }
}

// ---------------------------------------------------------------------------
// Stage overlay helpers
// ---------------------------------------------------------------------------

function showStageOverlay(title, message, { spinner = true, cancelLabel = null } = {}) {
  ui.stageTitle.textContent = title || "";
  ui.stageMessage.textContent = message || "";
  ui.stageSpinner.hidden = !spinner;
  ui.stageSpinner.classList.toggle("static", !spinner);
  ui.btnCancelConnect.hidden = !cancelLabel;
  if (cancelLabel) ui.btnCancelConnect.textContent = cancelLabel;
  ui.stageOverlay.classList.remove("hidden-for-stream");
}

function hideStageOverlay() {
  ui.stageOverlay.classList.add("hidden-for-stream");
}

function updateStreamingWaitingOverlay(title, message) {
  if (!runtime || state.gamePhase !== "streaming" || runtime.videoPlaying) return;
  showStageOverlay(title, message, { spinner: true, cancelLabel: null });
}

function refreshStageStatus(rt) {
  if (!rt || rt.closed) return;
  const locked = document.pointerLockElement === ui.gameVideo;
  const parts = [`${rt.target.ip}:${rt.target.port}`];
  parts.push(rt.videoPlaying ? "画面已连接" : "等待画面");
  if (!rt.dcOpen) parts.push("等待数据通道");
  else if (locked) parts.push("键鼠已锁定");
  else parts.push("点击画面启用键鼠");
  ui.stageStatus.textContent = parts.join(" · ");
  const showHint = Boolean(rt.videoPlaying && rt.dcOpen);
  ui.inputHint.hidden = !showHint;
  if (showHint) {
    ui.inputHint.textContent = locked
      ? "键鼠已锁定 · 按 Esc 释放鼠标 · F11 全屏"
      : "点击画面锁定鼠标和键盘 · Esc 释放鼠标 · F11 全屏";
  }
}

function cleanupStageUi() {
  try {
    if (document.pointerLockElement) document.exitPointerLock();
  } catch {
    // ignore
  }
  try {
    ui.gameVideo.pause();
    ui.gameVideo.srcObject = null;
  } catch {
    // ignore
  }
  try {
    ui.gameAudio.pause();
    ui.gameAudio.srcObject = null;
    ui.gameAudio.muted = false;
  } catch {
    // ignore
  }
  ui.inputHint.hidden = true;
  ui.stageStatus.textContent = "";
  hideStageOverlay();
}

// ---------------------------------------------------------------------------
// Runtime lifecycle
// ---------------------------------------------------------------------------

function cancelledError() {
  const err = new Error("已取消");
  err.cancelled = true;
  return err;
}

function createRuntime(options, sdkData, target) {
  return {
    options,
    sdkData,
    target,
    closed: false,
    pc: null,
    dc: null,
    ws: null,
    dcOpen: false,
    remoteSet: false,
    packedDataSent: false,
    readyTimer: null,
    heartbeatTimer: null,
    readyLogged: false,
    keepLiveLogged: false,
    rejectSignal: null,
    finishIceWait: null,
    mouseState: createMouseState(options.width, options.height),
    pressedKeys: new Map(),
    pressedButtons: new Set(),
    mouseRaf: 0,
    pendingMouse: null,
    videoStream: new MediaStream(),
    audioStream: new MediaStream(),
    videoPlaying: false,
    lastHeartbeatAckAt: 0,
    progressLabel: "",
  };
}

function isRuntimeActive(rt) {
  return Boolean(rt && !rt.closed && runtime === rt);
}

function canCaptureInput(rt) {
  return Boolean(
    rt &&
      !rt.closed &&
      rt.dcOpen &&
      rt.dc &&
      rt.dc.readyState === "open",
  );
}

function sendDcBytes(rt, bytes) {
  if (!rt || rt.closed || !rt.dc || rt.dc.readyState !== "open") return false;
  try {
    rt.dc.send(bytes);
    return true;
  } catch (err) {
    logLine(`数据通道发送失败：${err?.message || err}`);
    return false;
  }
}

function makeMouseButtonEntry(rt, button, inputState) {
  const ms = rt.mouseState;
  try {
    return mouseButtonEntry({
      cursorX: ms.cursorX,
      cursorY: ms.cursorY,
      mouseX: ms.mouseX,
      mouseY: ms.mouseY,
      button,
      state: inputState,
    });
  } catch {
    return null;
  }
}

function releaseAllInputs(rt) {
  if (!rt) return;
  const entries = [];
  for (const action of rt.pressedKeys.values()) {
    entries.push(keyboardEntry(action, INPUT_STATE.UP));
  }
  for (const button of rt.pressedButtons) {
    const entry = makeMouseButtonEntry(rt, button, INPUT_STATE.UP);
    if (entry) entries.push(entry);
  }
  rt.pressedKeys.clear();
  rt.pressedButtons.clear();
  if (entries.length > 0 && rt.dc && rt.dc.readyState === "open") {
    try {
      rt.dc.send(encodeCtrlMsg(entries));
    } catch {
      // ignore release send failures while tearing down
    }
  }
}

function closeRuntime(rt, { sendExit = true } = {}) {
  if (!rt || rt.closed) return;
  releaseAllInputs(rt);
  try {
    if (document.pointerLockElement === ui.gameVideo) document.exitPointerLock();
  } catch {
    // ignore
  }
  rt.closed = true;
  if (rt.rejectSignal) {
    const reject = rt.rejectSignal;
    rt.rejectSignal = null;
    try {
      reject(cancelledError());
    } catch {
      // ignore
    }
  }
  if (rt.finishIceWait) {
    const finish = rt.finishIceWait;
    rt.finishIceWait = null;
    try {
      finish();
    } catch {
      // ignore
    }
  }
  if (rt.readyTimer) {
    clearInterval(rt.readyTimer);
    rt.readyTimer = null;
  }
  if (rt.heartbeatTimer) {
    clearInterval(rt.heartbeatTimer);
    rt.heartbeatTimer = null;
  }
  if (rt.mouseRaf) {
    cancelAnimationFrame(rt.mouseRaf);
    rt.mouseRaf = 0;
  }
  rt.pendingMouse = null;

  const dc = rt.dc;
  const ws = rt.ws;
  const pc = rt.pc;
  rt.dc = null;
  rt.ws = null;
  rt.pc = null;
  rt.dcOpen = false;
  let sentExit = false;
  try {
    if (sendExit && dc && dc.readyState === "open") {
      dc.send(EXIT_BYTES);
      sentExit = true;
    }
  } catch {
    // ignore
  }
  try {
    if (dc) {
      dc.onopen = null;
      dc.onclose = null;
      dc.onerror = null;
      dc.onmessage = null;
    }
  } catch {
    // ignore
  }
  try {
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
    }
  } catch {
    // ignore
  }
  try {
    if (pc) {
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
    }
  } catch {
    // ignore
  }
  const cleanup = () => {
    try {
      if (dc) dc.close();
    } catch {
      // ignore
    }
    try {
      if (ws) ws.close();
    } catch {
      // ignore
    }
    try {
      if (pc) pc.close();
    } catch {
      // ignore
    }
  };
  if (sentExit) setTimeout(cleanup, 120);
  else cleanup();
  if (runtime === rt) runtime = null;
}

function finishToLauncher(reason, { isError = true } = {}) {
  if (runtime) {
    const rt = runtime;
    closeRuntime(rt, { sendExit: false });
  }
  state.gamePhase = "idle";
  state.currentOptions = null;
  cleanupStageUi();
  renderPanels();
  updateStartButton();
  renderWallet();
  if (reason) logLine(reason);
  if (isError) {
    setStatus("连接已断开", "error");
    if (reason) showError(reason);
  } else {
    setStatus("就绪", "ok");
  }
}

function handleRuntimeLost(rt, reason) {
  if (!isRuntimeActive(rt)) return;
  finishToLauncher(reason, { isError: true });
}

function handleServerExit(rt, result) {
  if (!isRuntimeActive(rt)) return;
  const parts = [`云端结束游戏 (code=${result.code})`];
  if (result.message) parts.push(String(result.message).slice(0, 160));
  finishToLauncher(parts.join("："), { isError: false });
}

// ---------------------------------------------------------------------------
// DataChannel protocol
// ---------------------------------------------------------------------------

function startHeartbeatLoop(rt) {
  if (!isRuntimeActive(rt) || rt.heartbeatTimer) return;
  rt.heartbeatTimer = setInterval(() => {
    if (!isRuntimeActive(rt)) {
      clearInterval(rt.heartbeatTimer);
      rt.heartbeatTimer = null;
      return;
    }
    if (rt.dc && rt.dc.readyState === "open") {
      try {
        rt.dc.send(HEARTBEAT_BYTES);
      } catch {
        // next tick or close handler will surface problems
      }
    }
  }, WELINK.heartbeatIntervalMs || 2000);
}

function maybeStartReadyLoop(rt) {
  if (!isRuntimeActive(rt) || !rt.remoteSet || rt.packedDataSent || rt.readyTimer) return;
  rt.readyTimer = setInterval(() => {
    if (!isRuntimeActive(rt) || rt.packedDataSent) {
      clearInterval(rt.readyTimer);
      rt.readyTimer = null;
      return;
    }
    if (rt.dc && rt.dc.readyState === "open") {
      try {
        rt.dc.send("READY");
        if (!rt.readyLogged) {
          rt.readyLogged = true;
          logLine("已开始向云端发送 READY");
        }
      } catch {
        // keep waiting for dc close/error
      }
    }
  }, WELINK.readyIntervalMs || 1000);
}

function sendPackedDataResponse(rt) {
  if (!rt.sdkData || !rt.sdkData.packedData) {
    logLine("云端请求 PackedData，但下发的 sdkData 缺少 packedData 字段");
    return;
  }
  const sdpInfo = buildSdpInfoBrowser(rt.sdkData, {
    width: rt.options.width,
    height: rt.options.height,
    codecType: rt.options.codecType,
    os: detectOsFromUserAgent(navigator.userAgent) || "WINDOWS",
  });
  let cmd;
  try {
    cmd = buildPackedDataCmdBytes(rt.sdkData.packedData, sdpInfo);
  } catch (err) {
    logLine(`构造 PackedData 失败：${err?.message || err}`);
    return;
  }
  if (sendDcBytes(rt, cmd)) {
    rt.packedDataSent = true;
    if (rt.readyTimer) {
      clearInterval(rt.readyTimer);
      rt.readyTimer = null;
    }
    logLine("已发送 PackedData（SDPInfo 握手）");
    showStageOverlay("已进入游戏会话", "握手数据已确认，正在等待视频流...", {
      spinner: true,
      cancelLabel: null,
    });
    refreshStageStatus(rt);
  }
}

function handleServerData(rt, data) {
  if (typeof data === "string") {
    const text = data.slice(0, 200);
    if (text) logLine(`[服务器文本] ${text}`);
    return;
  }
  let bytes;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else return;
  if (bytes.length === 0) return;
  let msg;
  try {
    msg = decodeSimpleCmdBytes(bytes);
  } catch (err) {
    logLine(`无法解析服务器消息 (${bytes.length} bytes)：${err?.message || err}`);
    return;
  }
  const result = interpretServerCommand(msg);
  switch (result.action) {
    case "packedData":
      sendPackedDataResponse(rt);
      break;
    case "confirm": {
      if (sendDcBytes(rt, buildBusinessDataConfirmCmdBytes(result.arg))) {
        logLine("已回复业务数据确认 (BusinessDataConfirm)");
      }
      break;
    }
    case "confirm_ack":
      logLine("云端已确认业务数据 (BusinessDataConfirm ack)");
      break;
    case "progress": {
      rt.progressLabel = result.label || result.stage || "";
      logLine(`云端进度：${rt.progressLabel || "未知"}`);
      if (!rt.videoPlaying) {
        const title =
          result.stage === "ready"
            ? "云端准备开始游戏"
            : result.stage === "archive"
              ? "云端正在处理存档"
              : result.stage === "started"
                ? "游戏已开始"
                : "云端正在启动游戏";
        updateStreamingWaitingOverlay(title, rt.progressLabel || "等待游戏画面...");
      }
      refreshStageStatus(rt);
      break;
    }
    case "heartbeat_ack":
      rt.lastHeartbeatAckAt = Date.now();
      break;
    case "keepLive":
      if (!rt.keepLiveLogged) {
        rt.keepLiveLogged = true;
        logLine("云端 keepLive：游戏正在加载中");
      }
      break;
    case "restart":
      logLine(
        `云端通知重启游戏 (code=${result.code}${result.message ? `，${String(result.message).slice(0, 120)}` : ""})；本实验版不会自动重连`,
      );
      break;
    case "restart_success":
      logLine("云端重启成功 (RestartGame)");
      break;
    case "open_audio":
      ui.gameAudio.muted = false;
      logLine("云端指令：OpenAudio");
      break;
    case "close_audio":
      ui.gameAudio.muted = true;
      logLine("云端指令：CloseAudio");
      break;
    case "gs_proxy_heartbeat":
      break;
    case "exit":
      logLine(
        `云端结束游戏 (code=${result.code}${result.message ? `：${String(result.message).slice(0, 160)}` : ""})`,
      );
      handleServerExit(rt, result);
      break;
    default:
      if (msg.cmd) logLine(`未处理的云端命令：${String(msg.cmd).slice(0, 100)}`);
      break;
  }
}

function setupDataChannel(rt, dc) {
  dc.onopen = () => {
    if (!isRuntimeActive(rt)) return;
    rt.dcOpen = true;
    logLine("数据通道 welink 已打开");
    startHeartbeatLoop(rt);
    maybeStartReadyLoop(rt);
    refreshStageStatus(rt);
  };
  dc.onclose = () => {
    if (!isRuntimeActive(rt)) return;
    logLine("数据通道已关闭");
    handleRuntimeLost(rt, "数据通道已关闭，游戏连接中断");
  };
  dc.onerror = (event) => {
    if (!isRuntimeActive(rt)) return;
    logLine(`数据通道错误：${String(event?.error?.message || event?.message || "未知错误").slice(0, 180)}`);
  };
  dc.onmessage = (event) => {
    if (!isRuntimeActive(rt)) return;
    handleServerData(rt, event.data);
  };
}

// ---------------------------------------------------------------------------
// Browser WebRTC / signaling
// ---------------------------------------------------------------------------

function detectFecSupport() {
  try {
    const caps = window.RTCRtpReceiver?.getCapabilities?.("video");
    const codecs = Array.isArray(caps?.codecs) ? caps.codecs : [];
    const hasUlp = codecs.some((c) => /ulpfec/i.test(String(c.mimeType || "")));
    const hasFlex = codecs.some((c) => /flexfec/i.test(String(c.mimeType || "")));
    return hasUlp && hasFlex;
  } catch {
    return false;
  }
}

function extractCandidateLines(sdp) {
  return String(sdp || "")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("a=candidate:"))
    .map((line) => line.slice(2));
}

function waitForIceGathering(rt, pc, timeoutMs) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        pc.removeEventListener("icegatheringstatechange", onChange);
      } catch {
        // ignore
      }
      if (rt.finishIceWait === finish) rt.finishIceWait = null;
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    rt.finishIceWait = finish;
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}

function exchangeSignaling(rt, sendSdp, target) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      rt.rejectSignal = null;
      fn(value);
    };
    rt.rejectSignal = (err) => finish(reject, err);

    let ws;
    try {
      ws = new WebSocket(WELINK.signalDomain + WELINK.signalingPath);
    } catch (err) {
      finish(reject, new Error(`无法连接信令服务器：${err?.message || err}`));
      return;
    }
    rt.ws = ws;
    let sentOffer = false;

    ws.onopen = () => {
      if (!isRuntimeActive(rt) || settled) return;
      logLine("信令 WebSocket 已连接，正在发送 gsUrl");
      try {
        ws.send(JSON.stringify({ gsUrl: `ws://${target.ip}:${target.port}` }));
      } catch (err) {
        finish(reject, new Error(`发送信令握手失败：${err?.message || err}`));
      }
    };

    ws.onerror = () => {
      if (!isRuntimeActive(rt) || settled) return;
      logLine("信令 WebSocket 发生错误");
    };

    ws.onclose = (event) => {
      if (!isRuntimeActive(rt) || settled) return;
      finish(reject, new Error(`信令连接已关闭 (code=${event?.code ?? "?"})`));
    };

    ws.onmessage = (event) => {
      if (!isRuntimeActive(rt) || settled) return;
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        logLine("信令返回了无法解析的数据");
        return;
      }
      if (!msg || Number(msg.code) !== 0) {
        const message = `信令服务返回错误：code=${msg?.code ?? "?"} ${String(msg?.message ?? msg?.msg ?? "").slice(0, 200)}`.trim();
        logLine(message);
        finish(reject, new Error(message));
        return;
      }
      const messageText = typeof msg.message === "string" ? msg.message : "";
      if (!sentOffer && messageText.includes("connected to gs")) {
        sentOffer = true;
        try {
          ws.send(JSON.stringify({ type: "offer", sdp: sendSdp }));
        } catch (err) {
          finish(reject, new Error(`发送 offer 失败：${err?.message || err}`));
          return;
        }
        logLine("信令已连接 GS，已发送 offer");
        showStageOverlay("正在等待服务器应答", "已发送 WebRTC offer，等待服务器返回 answer...", {
          spinner: true,
          cancelLabel: "取消连接",
        });
        return;
      }
      if (msg.answer && msg.answer.sdp) {
        let answerSdp;
        try {
          answerSdp = rewriteAnswerCandidatesBrowser(String(msg.answer.sdp), target.ip, target.port);
        } catch (err) {
          finish(reject, new Error(`处理服务器 answer 失败：${err?.message || err}`));
          return;
        }
        finish(resolve, { type: msg.answer.type || "answer", sdp: answerSdp });
        return;
      }
      logLine(`收到信令消息：${JSON.stringify(msg).slice(0, 160)}`);
    };
  });
}

function playMediaElement(el, kind) {
  try {
    const promise = el.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch((err) => {
        if (runtime) logLine(`${kind}自动播放失败：${err?.message || err}`);
      });
    }
  } catch (err) {
    if (runtime) logLine(`${kind}播放异常：${err?.message || err}`);
  }
}

async function connectBrowserStream(startResult, options) {
  const sdkData = startResult.sdkData;
  const target = startResult.target;
  if (!sdkData || typeof sdkData !== "object") throw new Error("启动结果缺少 sdkData");
  if (!target?.ip || !target?.port) throw new Error("启动结果缺少游戏服务器地址");

  const rt = createRuntime(options, sdkData, target);
  runtime = rt;
  state.gamePhase = "connecting";
  renderPanels();
  showStageOverlay(
    "正在连接游戏服务器",
    `目标 ${target.ip}:${target.port}，正在建立 WebRTC 连接...`,
    { spinner: true, cancelLabel: "取消连接" },
  );
  refreshStageStatus(rt);
  logLine(`云端已下发，目标服务器 ${target.ip}:${target.port} (${target.source || "unknown"})`);
  setStatus("正在连接游戏服务器...", "busy");

  const pc = new RTCPeerConnection();
  rt.pc = pc;

  pc.ontrack = (event) => {
    if (!isRuntimeActive(rt)) return;
    const track = event.track;
    logLine(`收到远端${track.kind === "video" ? "视频" : "音频"}轨道`);
    if (track.kind === "video") {
      rt.videoStream.addTrack(track);
      ui.gameVideo.srcObject = rt.videoStream;
      playMediaElement(ui.gameVideo, "视频");
    } else if (track.kind === "audio") {
      rt.audioStream.addTrack(track);
      ui.gameAudio.srcObject = rt.audioStream;
      playMediaElement(ui.gameAudio, "音频");
    }
  };

  pc.onconnectionstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    const value = pc.connectionState;
    logLine(`WebRTC 连接状态：${value}`);
    if (value === "failed") {
      handleRuntimeLost(rt, "WebRTC 连接失败，游戏连接中断");
    } else if (value === "disconnected") {
      updateStreamingWaitingOverlay("连接暂时中断", "WebRTC 连接暂时中断，正在等待恢复...");
    }
    refreshStageStatus(rt);
  };

  pc.oniceconnectionstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    if (pc.iceConnectionState === "failed") {
      handleRuntimeLost(rt, "ICE 连接失败，游戏连接中断");
    }
  };

  const dc = pc.createDataChannel("welink");
  rt.dc = dc;
  dc.binaryType = "arraybuffer";
  setupDataChannel(rt, dc);

  pc.addTransceiver("video", { direction: "sendrecv" });
  pc.addTransceiver("audio", { direction: "sendrecv" });

  let offer;
  try {
    offer = await pc.createOffer({ iceRestart: true });
  } catch (err) {
    throw new Error(`创建 WebRTC offer 失败：${err?.message || err}`);
  }
  if (!isRuntimeActive(rt)) throw cancelledError();

  const arm = /arm|aarch64/i.test(String(navigator.userAgent || ""));
  const supportsFec = detectFecSupport();
  const prepared = prepareOfferSdps(offer.sdp, {
    arm,
    supportsFec,
    codecType: options.codecType,
  });

  let localPrepared = false;
  try {
    await pc.setLocalDescription({ type: offer.type || "offer", sdp: prepared.localSdp });
    localPrepared = true;
  } catch (err) {
    if (!isRuntimeActive(rt)) throw cancelledError();
    logLine(`改写后的 offer 被浏览器拒绝，回退原始 SDP：${String(err?.message || err).slice(0, 180)}`);
    await pc.setLocalDescription(offer);
  }
  if (!isRuntimeActive(rt)) throw cancelledError();

  let sendSdp = localPrepared ? prepared.sendSdp : String(offer.sdp || "");
  if (localPrepared && prepared.stripped) {
    logLine("已从发往信令的 offer 中移除 H265 描述");
  }

  await waitForIceGathering(rt, pc, 1500);
  if (!isRuntimeActive(rt)) throw cancelledError();

  const localNowSdp = pc.localDescription?.sdp || "";
  if (!/^a=candidate:/m.test(sendSdp)) {
    const candidates = extractCandidateLines(localNowSdp || prepared.localSdp);
    if (candidates.length > 0) {
      sendSdp = appendCandidatesToFirstMediaBrowser(sendSdp, candidates);
    }
  }
  logLine(`offer 已准备（${sendSdp.length} bytes）`);

  const answerDesc = await exchangeSignaling(rt, sendSdp, target);
  if (!isRuntimeActive(rt)) throw cancelledError();

  logLine("收到服务器 answer，正在应用远端描述");
  showStageOverlay("正在建立媒体连接", "已收到服务器应答，正在完成 WebRTC 握手...", {
    spinner: true,
    cancelLabel: null,
  });
  try {
    await pc.setRemoteDescription(answerDesc);
  } catch (err) {
    throw new Error(`设置远端 SDP 失败：${err?.message || err}`);
  }
  if (!isRuntimeActive(rt)) throw cancelledError();

  rt.remoteSet = true;
  state.gamePhase = "streaming";
  setStatus("已进入游戏会话，等待画面...", "busy");
  renderPanels();
  showStageOverlay("等待游戏画面", "WebRTC 握手已完成，正在等待视频流到达...", {
    spinner: true,
    cancelLabel: null,
  });
  maybeStartReadyLoop(rt);
  refreshStageStatus(rt);
  logLine("WebRTC 远端描述已应用");
}

// ---------------------------------------------------------------------------
// Start / stop actions
// ---------------------------------------------------------------------------

function returnToIdleFromStart(message) {
  if (runtime) closeRuntime(runtime, { sendExit: false });
  state.gamePhase = "idle";
  state.currentOptions = null;
  cleanupStageUi();
  renderPanels();
  updateStartButton();
  renderWallet();
  setStatus("就绪", "ok");
  if (message) logLine(message);
}

function failStart(message) {
  if (runtime) {
    const rt = runtime;
    closeRuntime(rt, { sendExit: false });
  }
  state.gamePhase = "idle";
  state.currentOptions = null;
  cleanupStageUi();
  renderPanels();
  updateStartButton();
  renderWallet();
  setStatus("启动失败", "error");
  showError(message);
  logLine(`[错误] ${message}`);
}

async function handleStartGame() {
  if (!api || state.gamePhase !== "idle" || !state.session?.found) return;
  clearError();
  const options = readSettings();
  saveSettings();
  const attempt = ++startAttempt;
  state.currentOptions = options;
  state.gamePhase = "starting";
  cleanupStageUi();
  renderPanels();
  updateStartButton();
  setStatus("正在启动云游戏...", "busy");
  showStageOverlay("正在启动云游戏", "正在登录云端并申请启动...", {
    spinner: true,
    cancelLabel: "取消启动",
  });
  ui.stageStatus.textContent = `${options.width}×${options.height} · ${options.fps} FPS`;
  logLine(
    `开始启动：${options.width}×${options.height} @${options.fps}FPS，码率档位 ${options.bitrateGear}，扣费方式 ${options.payType}，区服策略 ${options.regionModel}`,
  );

  let res;
  try {
    res = await api.startGame({ options });
  } catch (err) {
    if (attempt === startAttempt && state.gamePhase === "starting") {
      failStart(`启动请求失败：${err?.message || err}`);
    }
    return;
  }
  if (attempt !== startAttempt || state.gamePhase !== "starting") return;
  if (!res?.ok) {
    const err = res?.error;
    if (err?.kind === "aborted") {
      returnToIdleFromStart("启动已取消");
    } else {
      failStart(`启动失败：${errorText(err)}`);
    }
    return;
  }
  try {
    await connectBrowserStream(res, options);
  } catch (err) {
    if (attempt !== startAttempt) return;
    if (err?.cancelled || state.gamePhase === "idle") return;
    failStart(`连接游戏服务器失败：${err?.message || err}`);
  }
}

async function stopGame(reason = "已停止游戏") {
  if (state.gamePhase === "starting") {
    logLine("正在取消启动...");
    showStageOverlay("正在取消启动", "正在通知云端取消排队/启动...", {
      spinner: true,
      cancelLabel: null,
    });
    try {
      await api.cancelStart();
    } catch {
      // main promise will also resolve; ignore invoke error
    }
    setTimeout(() => {
      if (state.gamePhase === "starting") {
        startAttempt += 1;
        returnToIdleFromStart("已取消启动");
      }
    }, 5000);
    return;
  }
  if (state.gamePhase === "idle") return;
  if (runtime) {
    const rt = runtime;
    closeRuntime(rt, { sendExit: true });
  }
  state.gamePhase = "idle";
  state.currentOptions = null;
  cleanupStageUi();
  clearError();
  renderPanels();
  updateStartButton();
  renderWallet();
  setStatus("就绪", "ok");
  logLine(reason);
}

// ---------------------------------------------------------------------------
// Game input (legacy Welink CtrlMsg protocol)
// ---------------------------------------------------------------------------

function requestGamePointerLock() {
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (document.pointerLockElement === ui.gameVideo) return;
  if (!rt.videoPlaying) return;
  try {
    const result = ui.gameVideo.requestPointerLock();
    if (result && typeof result.catch === "function") {
      result.catch((err) => logLine(`请求锁定鼠标失败：${err?.message || err}`));
    }
  } catch (err) {
    logLine(`请求锁定鼠标失败：${err?.message || err}`);
  }
}

function keyIdForEvent(event, rawKeyCode) {
  return event.code || (rawKeyCode ? `key:${rawKeyCode}` : "");
}

function onKeyDown(event) {
  if (event.key === "F11") {
    event.preventDefault();
    toggleFullscreen();
    return;
  }
  const rt = runtime;
  if (!rt || rt.closed || !canCaptureInput(rt)) return;
  if (isEditableTarget(event.target)) return;
  if (document.pointerLockElement !== ui.gameVideo) return;
  const rawKeyCode = resolveKeyCode(event);
  const action = normalizeModifierKeyCode(rawKeyCode, event.code);
  if (!action) return;
  event.preventDefault();
  if (event.repeat) return;
  const id = keyIdForEvent(event, rawKeyCode);
  if (!id || rt.pressedKeys.has(id)) return;
  rt.pressedKeys.set(id, action);
  sendDcBytes(rt, encodeCtrlMsg([keyboardEntry(action, INPUT_STATE.DOWN)]));
}

function onKeyUp(event) {
  if (event.key === "F11") return;
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (isEditableTarget(event.target)) return;
  const rawKeyCode = resolveKeyCode(event);
  const action = normalizeModifierKeyCode(rawKeyCode, event.code);
  const id = keyIdForEvent(event, rawKeyCode);
  let stored = rt.pressedKeys.get(id);
  if (stored === undefined) {
    for (const [key, value] of rt.pressedKeys) {
      if (value === action) {
        stored = value;
        rt.pressedKeys.delete(key);
        break;
      }
    }
  } else {
    rt.pressedKeys.delete(id);
  }
  if (stored === undefined) return;
  if (canCaptureInput(rt) || (rt.dc && rt.dc.readyState === "open")) {
    sendDcBytes(rt, encodeCtrlMsg([keyboardEntry(stored, INPUT_STATE.UP)]));
    event.preventDefault();
  }
}

function onMouseMove(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canCaptureInput(rt)) return;
  if (document.pointerLockElement !== ui.gameVideo) return;
  const rect = ui.gameVideo.getBoundingClientRect();
  const next = updateMouseState(rt.mouseState, {
    gameWidth: rt.options.width,
    gameHeight: rt.options.height,
    rectWidth: rect.width,
    rectHeight: rect.height,
    rectLeft: rect.left,
    rectTop: rect.top,
    clientX: event.clientX,
    clientY: event.clientY,
    movementX: event.movementX,
    movementY: event.movementY,
    pointerLocked: true,
  });
  rt.mouseState = next;
  rt.pendingMouse = next;
  if (rt.mouseRaf) return;
  rt.mouseRaf = requestAnimationFrame(() => {
    rt.mouseRaf = 0;
    const pending = rt.pendingMouse;
    rt.pendingMouse = null;
    if (!pending || !isRuntimeActive(rt) || !canCaptureInput(rt)) return;
    sendDcBytes(
      rt,
      encodeCtrlMsg([
        mouseMoveEntry({
          cursorX: pending.cursorX,
          cursorY: pending.cursorY,
          mouseX: pending.mouseX,
          mouseY: pending.mouseY,
        }),
      ]),
    );
  });
}

function onMouseDown(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canCaptureInput(rt)) return;
  if (document.pointerLockElement !== ui.gameVideo) return;
  const entry = makeMouseButtonEntry(rt, event.button, INPUT_STATE.DOWN);
  if (!entry) return;
  event.preventDefault();
  rt.pressedButtons.add(event.button);
  sendDcBytes(rt, encodeCtrlMsg([entry]));
}

function onMouseUp(event) {
  const rt = runtime;
  if (!rt || rt.closed) return;
  const button = event.button;
  if (!rt.pressedButtons.has(button)) return;
  rt.pressedButtons.delete(button);
  const entry = makeMouseButtonEntry(rt, button, INPUT_STATE.UP);
  if (entry) sendDcBytes(rt, encodeCtrlMsg([entry]));
  event.preventDefault();
}

function onMouseWheel(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canCaptureInput(rt)) return;
  if (document.pointerLockElement !== ui.gameVideo) return;
  event.preventDefault();
  const value = normalizeWheelValue(event);
  if (!value) return;
  const ms = rt.mouseState;
  sendDcBytes(
    rt,
    encodeCtrlMsg([
      mouseWheelEntry({
        cursorX: ms.cursorX,
        cursorY: ms.cursorY,
        mouseX: ms.mouseX,
        mouseY: ms.mouseY,
        value,
      }),
    ]),
  );
}

function onPointerLockChange() {
  const rt = runtime;
  if (!rt) return;
  if (document.pointerLockElement !== ui.gameVideo) releaseAllInputs(rt);
  refreshStageStatus(rt);
}

// ---------------------------------------------------------------------------
// Main-process events
// ---------------------------------------------------------------------------

function handleGameEvent(event) {
  if (!event || typeof event !== "object") return;
  if (event.type === "log") {
    logLine(event.line);
    return;
  }
  if (event.type === "progress") {
    if (state.gamePhase !== "starting") return;
    if (event.phase === "wallet" && event.wallet) {
      state.wallet = event.wallet;
      state.walletErrorText = "";
      renderWallet();
    }
    if (event.phase === "cancelled") {
      returnToIdleFromStart("启动已取消");
      return;
    }
    showStageOverlay("正在启动云游戏", event.message || "", {
      spinner: true,
      cancelLabel: "取消启动",
    });
    if (event.phase === "dispatch" && event.providerType !== undefined && event.providerType !== null) {
      logLine(`云端下发通道 providerType=${event.providerType}`);
    }
  }
}

// ---------------------------------------------------------------------------
// DOM events / boot
// ---------------------------------------------------------------------------

function bindUiEvents() {
  ui.phoneLoginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    handleVerify();
  });
  ui.btnSendCode.addEventListener("click", handleSendCode);
  ui.btnVerify.addEventListener("click", handleVerify);
  ui.btnImportJson.addEventListener("click", handleImportJson);
  ui.btnImportFile.addEventListener("click", handleImportFile);
  ui.btnRefreshWallet.addEventListener("click", () => refreshWallet());
  ui.btnLogout.addEventListener("click", handleLogout);
  ui.btnStart.addEventListener("click", handleStartGame);
  ui.btnClearLog.addEventListener("click", () => {
    logLines.length = 0;
    ui.logOutput.textContent = "";
  });
  ui.btnFullscreen.addEventListener("click", toggleFullscreen);
  ui.btnStageFullscreen.addEventListener("click", toggleFullscreen);
  ui.btnStageLock.addEventListener("click", requestGamePointerLock);
  ui.btnStopGame.addEventListener("click", () => stopGame("已停止游戏"));
  ui.btnCancelConnect.addEventListener("click", () => {
    if (state.gamePhase === "starting") stopGame("已取消启动");
    else stopGame("已取消连接");
  });
  for (const el of [
    ui.optResolution,
    ui.optFps,
    ui.optBitrateGear,
    ui.optPayType,
    ui.optRegionModel,
    ui.optSyncRegionModel,
  ]) {
    el.addEventListener("change", saveSettings);
  }

  ui.gameVideo.addEventListener("click", requestGamePointerLock);
  ui.gameVideo.addEventListener("playing", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    rt.videoPlaying = true;
    hideStageOverlay();
    clearError();
    setStatus("游戏画面已到达", "ok");
    logLine("游戏画面已开始播放");
    refreshStageStatus(rt);
  });
  ui.gameVideo.addEventListener("loadedmetadata", () => {
    if (runtime) logLine(`视频尺寸：${ui.gameVideo.videoWidth}×${ui.gameVideo.videoHeight}`);
  });
  ui.gameVideo.addEventListener("error", () => {
    if (!runtime) return;
    const err = ui.gameVideo.error;
    logLine(`视频元素错误：${err?.message || `code=${err?.code ?? "?"}`}`);
  });
  ui.gameVideo.addEventListener("mousedown", onMouseDown);
  ui.gameVideo.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.gameVideo.addEventListener("dragstart", (event) => event.preventDefault());
  ui.gameVideo.addEventListener("wheel", onMouseWheel, { passive: false });

  ui.videoStage.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.videoStage.addEventListener("auxclick", (event) => event.preventDefault());

  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("pointerlockchange", onPointerLockChange);
  document.addEventListener("pointerlockerror", () => logLine("浏览器拒绝了鼠标锁定请求"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && runtime) releaseAllInputs(runtime);
  });
  window.addEventListener("blur", () => {
    if (runtime) releaseAllInputs(runtime);
  });
}

function finishBoot() {
  window.__wuwaSmokeState = {
    uiReady: Boolean(
      ui.loginPanel &&
        ui.launcherPanel &&
        ui.stagePanel &&
        ui.phoneInput &&
        ui.btnStart &&
        ui.gameVideo,
    ),
    smoke: isSmoke,
    sessionFound: Boolean(state.session?.found),
    apiAvailable: Boolean(api),
  };
  window.__wuwaReady = true;
}

async function boot() {
  bindUiEvents();
  loadSettings();
  renderPanels();
  renderWallet();

  if (!api || typeof api.getState !== "function") {
    showError("预加载接口不可用：window.wuwaDirect 未注入");
    setStatus("初始化失败", "error");
    finishBoot();
    return;
  }

  api.onGameEvent(handleGameEvent);
  api.onWindowEvent(handleWindowEvent);

  try {
    const res = await api.getState();
    if (res?.ok) {
      state.session = res.session || { found: false };
      state.fullscreen = Boolean(res.fullscreen);
      ui.appVersion.textContent = res.appVersion || "-";
    } else {
      showError(`初始化失败：${errorText(res?.error)}`);
    }
  } catch (err) {
    showError(`初始化失败：${err?.message || err}`);
  }

  updateAccountUi();
  renderPanels();
  renderWallet();
  if (state.session?.found) {
    setStatus("已找到本机登录会话", "ok");
    if (!isSmoke) {
      logLine("已加载本机登录会话，正在查询可用时长...");
      refreshWallet();
    }
  } else {
    setStatus("等待登录", "");
  }
  finishBoot();
}

boot().catch((err) => {
  showError(`界面初始化失败：${err?.message || err}`);
  setStatus("初始化失败", "error");
  finishBoot();
});
