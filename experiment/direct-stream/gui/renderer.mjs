// Renderer: local UI + browser-native WebRTC/Welink handshake and input.
// Only the main process owns the account session/token; this file receives
// the started dispatch sdkData needed for the official web handshake.

import { WELINK, HEARTBEAT_BYTES, EXIT_BYTES } from "../src/constants.mjs";
import {
  SETTINGS_SCHEMA_VERSION,
  buildQualitySwitchPackets,
  getBitrateGearInfo,
  getFpsInfo,
  isKnownBitrateGear,
  isKnownFps,
  migrateLegacyBitrateGear,
  normalizeBitrateGear,
  normalizeFps,
} from "../src/quality.mjs";
import {
  buildAutoBitrateAdjustCmdBytes,
  buildBusinessDataConfirmCmdBytes,
  buildChannelTypeCmdBytes,
  buildDataToGameWithKeyCmdBytes,
  buildGamepadDeviceChangePayload,
  buildInterceptAppCmdBytes,
  buildLocalImCmdBytes,
  buildPackedDataCmdBytes,
  buildPreLaunchLoginPayload,
  buildResetVideoBitrateCmdBytes,
  buildSdkHeartbeatCmdBytes,
  buildSetFpsCmdBytes,
  buildSetGameResolutionCmdBytes,
  buildSdpInfoBrowser,
  classifyRawGameData,
  computeGameDpi,
  decodeSimpleCmdBytes,
  detectGamePlatformFormat,
  detectOsFromUserAgent,
  interpretServerCommand,
  parseBusinessDataPayload,
  prepareOfferSdps,
  rewriteAnswerCandidatesBrowser,
  safeGameMessageName,
} from "../src/browser-protocol.mjs";
import {
  INPUT_STATE,
  computeVideoContentRect,
  createMouseState,
  encodeCtrlMsg,
  isMouseLockChordHeld,
  keyboardEntry,
  mouseButtonEntry,
  mouseMoveEntry,
  mouseWheelEntry,
  normalizeChordModifierKey,
  normalizeModifierKeyCode,
  normalizeWheelValue,
  resolveKeyCode,
  updateLockedMouseState,
  updateMouseState,
} from "../src/browser-input.mjs";
import {
  formatSdpSummary,
  formatStatsSummary,
  summarizeStats,
} from "../src/diagnostics.mjs";
import { formatServerLabel, sanitizeServerAddressText } from "../src/server-label.mjs";

const $ = (id) => document.getElementById(id);
const api = window.wuwaDirect;
const queryParams = new URLSearchParams(location.search);
const isSmoke = queryParams.has("smoke");
// The app runs in two windows sharing one URL: the compact launcher
// (login/wallet/start settings) and the dedicated game window (video/input).
const windowRole = queryParams.get("role") === "game" ? "game" : "launcher";
const isGameRole = windowRole === "game";
if (document.body) document.body.dataset.role = windowRole;

const ui = {
  appVersion: $("appVersion"),
  statusDot: $("statusDot"),
  statusText: $("statusText"),
  accountBadge: $("accountBadge"),
  errorBanner: $("errorBanner"),
  booting: $("booting"),
  loginPanel: $("loginPanel"),
  phoneLoginForm: $("phoneLoginForm"),
  phoneInput: $("phoneInput"),
  btnSendCode: $("btnSendCode"),
  sendCodeStatus: $("sendCodeStatus"),
  codeInput: $("codeInput"),
  agreeCheckbox: $("agreeCheckbox"),
  btnVerify: $("btnVerify"),
  geetestDetails: $("geetestDetails"),
  gtLot: $("gtLot"),
  gtCaptchaOutput: $("gtCaptchaOutput"),
  gtPassToken: $("gtPassToken"),
  gtGenTime: $("gtGenTime"),
  importDetails: $("importDetails"),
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
  launcherStartProgress: $("launcherStartProgress"),
  launcherProgressTitle: $("launcherProgressTitle"),
  launcherProgressMessage: $("launcherProgressMessage"),
  btnCancelStart: $("btnCancelStart"),
  launcherRunning: $("launcherRunning"),
  launcherGameStatus: $("launcherGameStatus"),
  btnFocusGame: $("btnFocusGame"),
  btnStopLauncherGame: $("btnStopLauncherGame"),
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
  btnStageFullscreen: $("btnStageFullscreen"),
  stageStatus: $("stageStatus"),
  stageQuality: $("stageQuality"),
  btnQualityToggle: $("btnQualityToggle"),
  stageQualityPanel: $("stageQualityPanel"),
  btnQualityGear1: $("btnQualityGear1"),
  btnQualityGear2: $("btnQualityGear2"),
  stageFps: $("stageFps"),
  btnFpsToggle: $("btnFpsToggle"),
  stageFpsPanel: $("stageFpsPanel"),
  btnFps30: $("btnFps30"),
  btnFps60: $("btnFps60"),
};

const state = {
  role: windowRole,
  appVersion: "",
  session: { found: false },
  fullscreen: false,
  wallet: null,
  walletErrorText: "",
  walletBusy: false,
  gamePhase: "idle",
  gameRunning: false,
  gameStopping: false,
  gameStatusText: "",
  gameWindow: null,
  currentOptions: null,
  mouseLocked: false,
  mouseLockSupported: true,
  mouseLockAnnounced: false,
  mouseLockErrorLogged: false,
};

let runtime = null;
let startAttempt = 0;
let walletRequestId = 0;
let gameExiting = false;
let mouseLockRequestSeq = 0;
let mouseLockChordActive = false;
let lastMouseLockRectSent = "";
let mouseLockRectTimer = 0;
const heldModifierKeys = new Set();
const MAX_LOG_LINE_CHARS = 1000;
const STREAM_DIAG_DELAYS_MS = [1500, 5000, 12000, 25000];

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
  ui.statusText.textContent = sanitizeServerAddressText(String(text || ""));
  ui.statusDot.className = `status-dot${kind ? ` ${kind}` : ""}`;
}

function showError(message) {
  if (!ui.errorBanner) return;
  ui.errorBanner.textContent = sanitizeServerAddressText(String(message || "未知错误"));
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
  // Logs are persisted to <data>/logs/app.log by main only; no on-screen log.
  const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  const safeText = sanitizeServerAddressText(String(text ?? "")).slice(0, MAX_LOG_LINE_CHARS);
  const line = `[${stamp}] ${safeText}`;
  if (api && typeof api.log === "function") {
    try {
      api.log(line);
    } catch {
      // log persistence must never break gameplay
    }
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
    // <=0.3.9 saved gear 2 (均衡) by default; migrate that old default to
    // gear 1 (超清) once, then mark the stored settings as schema v2.
    const migratedGear = migrateLegacyBitrateGear(raw);
    if (migratedGear !== null) {
      ui.optBitrateGear.value = String(migratedGear);
      saveSettings();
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
        settingsSchemaVersion: SETTINGS_SCHEMA_VERSION,
        resolution: ui.optResolution.value,
        fps: normalizeFps(ui.optFps.value),
        bitrateGear: normalizeBitrateGear(ui.optBitrateGear.value),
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
    fps: normalizeFps(ui.optFps.value),
    bitrateGear: normalizeBitrateGear(ui.optBitrateGear.value),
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
  if (!isGameRole || !ui.btnStageFullscreen) return;
  ui.btnStageFullscreen.textContent = state.fullscreen ? "退出全屏 (F11)" : "全屏 (F11)";
}

function settingsControls() {
  return [
    ui.optResolution,
    ui.optFps,
    ui.optBitrateGear,
    ui.optPayType,
    ui.optRegionModel,
    ui.optSyncRegionModel,
  ].filter(Boolean);
}

function updateStartButton() {
  if (!ui.btnStart) return;
  const starting = state.gamePhase === "starting";
  const busy = starting || state.gameRunning || state.gameStopping;
  ui.btnStart.disabled = busy || !state.session?.found;
  ui.btnStart.textContent = starting
    ? "正在启动..."
    : state.gameRunning
      ? "游戏运行中（独立窗口）"
      : "开始游戏";

  if (ui.launcherStartProgress) {
    const showProgress = !isGameRole && starting;
    ui.launcherStartProgress.hidden = !showProgress;
  }
  if (ui.btnCancelStart) ui.btnCancelStart.disabled = !starting;
  if (ui.launcherRunning) {
    ui.launcherRunning.hidden = isGameRole || !state.gameRunning;
  }
  if (ui.launcherGameStatus) {
    ui.launcherGameStatus.textContent =
      state.gameStatusText ||
      (state.gameStopping ? "正在通知游戏窗口停止..." : "独立游戏窗口已打开");
  }
  if (ui.btnFocusGame) ui.btnFocusGame.disabled = !state.gameRunning;
  if (ui.btnStopLauncherGame) {
    ui.btnStopLauncherGame.disabled = state.gameStopping;
    ui.btnStopLauncherGame.textContent = state.gameStopping ? "正在停止..." : "停止游戏";
  }
  for (const el of settingsControls()) el.disabled = busy;
  if (ui.btnLogout) ui.btnLogout.disabled = busy;
}

function renderPanels() {
  const loggedIn = Boolean(state.session?.found);
  const idle = state.gamePhase === "idle";
  if (ui.booting) ui.booting.hidden = true;
  if (isGameRole) {
    if (ui.loginPanel) ui.loginPanel.hidden = true;
    if (ui.launcherPanel) ui.launcherPanel.hidden = true;
    if (ui.stagePanel) ui.stagePanel.hidden = false;
  } else {
    if (ui.stagePanel) ui.stagePanel.hidden = true;
    if (ui.loginPanel) {
      ui.loginPanel.hidden = !(idle && !loggedIn && !state.gameRunning && !state.gameStopping);
    }
    if (ui.launcherPanel) ui.launcherPanel.hidden = !loggedIn;
  }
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

function setSendCodeStatus(text) {
  if (!ui.sendCodeStatus) return;
  ui.sendCodeStatus.textContent = text || "";
  ui.sendCodeStatus.hidden = !text;
}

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
  setSendCodeStatus("正在发送...");
  try {
    const res = await api.loginSendCode({ phone, ...(geetest ? { geetest } : {}) });
    if (res?.ok) {
      setSendCodeStatus("验证码已发送，请查看短信");
      ui.btnSendCode.textContent = "重新获取";
      logLine("[登录] 短信验证码已发送");
    } else {
      setSendCodeStatus("");
      const message = errorText(res?.error);
      showError(`发送验证码失败：${message}`);
      logLine(`[登录] 发送验证码失败：${message}`);
      if (res?.error?.kind === "geetest") ui.geetestDetails.open = true;
    }
  } catch (err) {
    setSendCodeStatus("");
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
  if (!ui.agreeCheckbox?.checked) {
    showError("请先阅读并勾选同意《用户协议》与《隐私政策》");
    return;
  }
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
  setSendCodeStatus("正在登录...");
  try {
    const res = await api.loginVerify({ phone, code, ...(geetest ? { geetest } : {}) });
    if (res?.ok) {
      setSendCodeStatus("");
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
      setSendCodeStatus("");
      const message = errorText(res?.error);
      showError(`登录失败：${message}`);
      logLine(`[登录] 登录失败：${message}`);
      if (res?.error?.kind === "geetest") ui.geetestDetails.open = true;
    }
  } catch (err) {
    setSendCodeStatus("");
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
  if (!isGameRole || !api) return;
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
  if (!payload || typeof payload !== "object") return;
  if (payload.type === "fullscreen") {
    if (!isGameRole) return;
    state.fullscreen = Boolean(payload.fullscreen);
    updateFullscreenUi();
    scheduleMouseLockRectSync();
    return;
  }
  if (isGameRole) {
    if (payload.type === "stop-request") {
      logLine(`[游戏窗口] 收到启动器停止请求：${payload.reason || "停止游戏"}`);
      stopGame(payload.reason || "已从启动器停止游戏");
    } else if (payload.type === "mouse-lock" && payload.locked === false) {
      if (runtime) releaseAllInputs(runtime);
      setMouseLockState(false, { fromMain: true, reason: payload.reason || "helper-exit" });
    } else if (payload.type === "mouse-delta") {
      handleRawMouseDelta(payload);
    }
    return;
  }
  if (payload.type === "game-quality") {
    applyLauncherGameQuality(payload.bitrateGear);
    return;
  }
  if (payload.type === "game-fps") {
    applyLauncherGameFps(payload.fps);
    return;
  }
  if (payload.type === "game-status") {
    applyLauncherGameStatus(payload.phase, payload.message);
    return;
  }
  if (payload.type === "game-closed") {
    handleLauncherGameClosed(payload);
  }
}

function applyLauncherGameQuality(gear) {
  if (!isKnownBitrateGear(gear) || !ui.optBitrateGear) return;
  const info = getBitrateGearInfo(gear);
  ui.optBitrateGear.value = String(info.gear);
  saveSettings();
  logLine(`[游戏窗口] 画质已同步为「${info.label}」（已保存到启动器设置）`);
}

function applyLauncherGameFps(fps) {
  if (!isKnownFps(fps) || !ui.optFps) return;
  const info = getFpsInfo(fps);
  ui.optFps.value = String(info.fps);
  saveSettings();
  logLine(`[游戏窗口] 帧率已同步为 ${info.label}（已保存到启动器设置）`);
}

function applyLauncherGameStatus(phase, message) {
  const text = sanitizeServerAddressText(String(message ?? "")).slice(0, 300);
  if (text) state.gameStatusText = text;
  updateStartButton();
  if (phase === "error") {
    setStatus(text ? `游戏窗口异常：${text}` : "游戏窗口异常", "error");
  } else if (phase === "stopped") {
    setStatus("游戏已结束", "ok");
  } else if (phase === "streaming") {
    setStatus("游戏画面运行中（独立窗口）", "ok");
  } else if (phase === "connecting") {
    setStatus("游戏窗口正在连接...", "busy");
  } else if (text) {
    setStatus(text, "");
  }
}

function handleLauncherGameClosed(payload) {
  const reason = sanitizeServerAddressText(String(payload?.reason || "游戏窗口已关闭"));
  const isError = Boolean(payload?.isError);
  const wasStarting = state.gamePhase === "starting";
  if (wasStarting) startAttempt += 1;
  state.gamePhase = "idle";
  state.currentOptions = null;
  state.gameRunning = false;
  state.gameStopping = false;
  state.gameWindow = null;
  state.gameStatusText = "";
  renderPanels();
  updateStartButton();
  renderWallet();
  logLine(`[游戏窗口] 已关闭：${reason}`);
  if (isError) {
    setStatus("游戏窗口异常结束", "error");
    showError(`游戏窗口已关闭：${reason}`);
  } else {
    setStatus("游戏已结束", "ok");
  }
}

// ---------------------------------------------------------------------------
// Stage overlay helpers
// ---------------------------------------------------------------------------

function showStageOverlay(title, message, { spinner = true, cancelLabel = null } = {}) {
  ui.stageTitle.textContent = sanitizeServerAddressText(String(title || ""));
  ui.stageMessage.textContent = sanitizeServerAddressText(String(message || ""));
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

function resetMouseLockChord() {
  heldModifierKeys.clear();
  mouseLockChordActive = false;
}

function markMouseLockUnsupported(message) {
  state.mouseLockSupported = false;
  state.mouseLocked = false;
  lastMouseLockRectSent = "";
  if (!state.mouseLockErrorLogged) {
    state.mouseLockErrorLogged = true;
    logLine(`鼠标锁定不可用：${message || "当前环境不支持原生鼠标锁定"}（窗口内鼠标不受限制）`);
  }
}

async function setMouseLockState(locked, { fromMain = false, reason = "" } = {}) {
  if (!isGameRole) return false;
  const targetLocked = Boolean(locked);
  if (fromMain) {
    mouseLockRequestSeq += 1;
    state.mouseLocked = false;
    state.mouseLockAnnounced = false;
    lastMouseLockRectSent = "";
    clearMouseLockRectSync();
    if (runtime) applyGameCursorStyle(runtime);
    logLine("鼠标锁定已释放（原生鼠标锁定辅助程序已退出）");
    if (runtime) refreshStageStatus(runtime);
    return false;
  }
  if (!api || typeof api.setMouseLock !== "function") {
    markMouseLockUnsupported("预加载接口缺少 setMouseLock");
    if (runtime) refreshStageStatus(runtime);
    return false;
  }
  const seq = ++mouseLockRequestSeq;
  const previous = state.mouseLocked;
  state.mouseLocked = targetLocked;
  if (runtime) applyGameCursorStyle(runtime);
  const lockRect = targetLocked ? currentMouseLockRectPayload() : null;
  if (!targetLocked) {
    clearMouseLockRectSync();
    lastMouseLockRectSent = "";
  }
  if (runtime) refreshStageStatus(runtime);
  let res;
  try {
    res = await api.setMouseLock({ locked: targetLocked, rect: lockRect });
  } catch (err) {
    res = {
      ok: false,
      supported: false,
      locked: false,
      error: { message: err?.message || String(err) },
    };
  }
  if (seq !== mouseLockRequestSeq) return state.mouseLocked;
  if (res?.ok) {
    const actual = Boolean(res.locked);
    state.mouseLocked = actual;
    if (runtime) applyGameCursorStyle(runtime);
    state.mouseLockSupported = res.supported !== false;
    state.mouseLockErrorLogged = false;
    if (actual) {
      lastMouseLockRectSent = lockRect ? mouseLockRectKey(lockRect) : "";
      scheduleMouseLockRectSync();
    } else {
      lastMouseLockRectSent = "";
      clearMouseLockRectSync();
    }
    if (!state.mouseLockAnnounced || actual !== previous) {
      state.mouseLockAnnounced = true;
      if (actual) {
        logLine("鼠标已居中锁定在游戏画面内（按 Win+Shift 可释放鼠标，再按一次重新锁定）");
      } else {
        logLine("鼠标锁定已释放（按 Win+Shift 可重新锁定在游戏画面内）");
      }
    }
  } else {
    state.mouseLocked = false;
    if (runtime) applyGameCursorStyle(runtime);
    lastMouseLockRectSent = "";
    clearMouseLockRectSync();
    if (res?.supported === false) state.mouseLockSupported = false;
    if (!state.mouseLockErrorLogged) {
      state.mouseLockErrorLogged = true;
      const message = res?.error?.message || reason || "未知错误";
      logLine(`鼠标锁定不可用：${message}（窗口内鼠标不受限制）`);
    }
  }
  if (runtime) refreshStageStatus(runtime);
  return state.mouseLocked;
}

function toggleMouseLockFromChord() {
  if (!isGameRole) return;
  const rt = runtime;
  if (rt) releaseAllInputs(rt);
  if (!state.mouseLockSupported) {
    if (!state.mouseLockErrorLogged) {
      logLine("鼠标锁定不可用（窗口内鼠标不受限制）");
      state.mouseLockErrorLogged = true;
    }
    if (rt) refreshStageStatus(rt);
    return;
  }
  const next = !state.mouseLocked;
  void setMouseLockState(next);
}

function refreshStageStatus(rt) {
  if (!rt || rt.closed) return;
  const parts = [rt.serverLabel || "云端游戏服务器"];
  if (rt.videoPlaying) parts.push("画面已连接");
  else if (rt.videoTrack) parts.push("已收到视频轨道，等待画面");
  else parts.push("等待画面");
  if (rt.firstFrameSettingsSent) {
    const quality = getBitrateGearInfo(
      rt.options?.bitrateGear ?? state.currentOptions?.bitrateGear,
    );
    parts.push(`画质 ${quality.label}`);
    parts.push(`帧率 ${getFpsInfo(rt.options?.fps ?? state.currentOptions?.fps).label}`);
  }
  if (!rt.dcOpen) parts.push("等待数据通道");
  else if (rt.cursorStatus === "show") parts.push("游戏显示光标");
  else if (rt.cursorStatus === "hide") {
    parts.push(state.mouseLocked ? "系统光标已隐藏" : "系统光标已显示");
  } else parts.push("键鼠直通");
  if (!state.mouseLockSupported) parts.push("鼠标锁定不可用");
  else parts.push(state.mouseLocked ? "鼠标已居中锁定在画面内" : "鼠标已释放");
  ui.stageStatus.textContent = parts.join(" · ");
  const showHint = Boolean(rt.videoPlaying && rt.dcOpen);
  ui.inputHint.hidden = !showHint;
  if (showHint) {
    const lockText = !state.mouseLockSupported
      ? "鼠标锁定不可用"
      : state.mouseLocked
        ? "鼠标已居中锁定在画面内（Win+Shift 释放）"
        : "鼠标已释放（Win+Shift 重新锁定）";
    ui.inputHint.textContent = `${lockText} · Esc/Alt 原样发送给游戏 · F11 全屏`;
  }
  updateQualityUi(rt);
  updateFpsUi(rt);
}

function blurStageUiFocus() {
  if (document.activeElement instanceof HTMLElement) {
    try {
      document.activeElement.blur();
    } catch {
      // ignore focus errors
    }
  }
}

function closeQualityPanel() {
  if (ui.stageQualityPanel) ui.stageQualityPanel.hidden = true;
  if (ui.btnQualityToggle) ui.btnQualityToggle.setAttribute("aria-expanded", "false");
}

function closeFpsPanel() {
  if (ui.stageFpsPanel) ui.stageFpsPanel.hidden = true;
  if (ui.btnFpsToggle) ui.btnFpsToggle.setAttribute("aria-expanded", "false");
}

function isLiveControlAvailable(rt) {
  return Boolean(
    rt &&
      !rt.closed &&
      rt.videoPlaying &&
      rt.dc &&
      rt.dc.readyState === "open" &&
      rt.dcOpen &&
      rt.firstFrameSettingsSent,
  );
}

function updateQualityUi(rt, { closePanel = false } = {}) {
  if (!isGameRole || !ui.stageQuality) return;
  if (!isLiveControlAvailable(rt)) {
    ui.stageQuality.hidden = true;
    closeQualityPanel();
    return;
  }
  const info = getBitrateGearInfo(
    rt.options?.bitrateGear ?? state.currentOptions?.bitrateGear,
  );
  const locked = isRelativeMouseMode(rt);
  ui.stageQuality.hidden = false;
  ui.stageQuality.classList.toggle("mouse-locked", locked);
  if (ui.btnQualityToggle) {
    ui.btnQualityToggle.textContent = `画质：${info.label} ▾`;
    ui.btnQualityToggle.title =
      `当前画质：${info.label}（约 ${info.estimatedMBPerMinute}MB/分钟）。` +
      "按 Win+Shift 释放鼠标后可切换";
  }
  for (const option of ui.stageQuality.querySelectorAll("[data-quality-gear]")) {
    const active = Number(option.dataset.qualityGear) === info.gear;
    option.classList.toggle("active", active);
    option.setAttribute("aria-pressed", active ? "true" : "false");
    option.disabled = locked;
  }
  if (locked || closePanel) {
    closeQualityPanel();
  } else if (ui.btnQualityToggle && ui.stageQualityPanel) {
    ui.btnQualityToggle.setAttribute("aria-expanded", String(!ui.stageQualityPanel.hidden));
  }
}

function updateFpsUi(rt, { closePanel = false } = {}) {
  if (!isGameRole || !ui.stageFps) return;
  if (!isLiveControlAvailable(rt)) {
    ui.stageFps.hidden = true;
    closeFpsPanel();
    return;
  }
  const info = getFpsInfo(rt.options?.fps ?? state.currentOptions?.fps);
  const locked = isRelativeMouseMode(rt);
  ui.stageFps.hidden = false;
  ui.stageFps.classList.toggle("mouse-locked", locked);
  if (ui.btnFpsToggle) {
    ui.btnFpsToggle.textContent = `帧率：${info.label} ▾`;
    ui.btnFpsToggle.title = `当前帧率：${info.label}。按 Win+Shift 释放鼠标后可切换`;
  }
  for (const option of ui.stageFps.querySelectorAll("[data-fps]")) {
    const active = Number(option.dataset.fps) === info.fps;
    option.classList.toggle("active", active);
    option.setAttribute("aria-pressed", active ? "true" : "false");
    option.disabled = locked;
  }
  if (locked || closePanel) {
    closeFpsPanel();
  } else if (ui.btnFpsToggle && ui.stageFpsPanel) {
    ui.btnFpsToggle.setAttribute("aria-expanded", String(!ui.stageFpsPanel.hidden));
  }
}

function cleanupStageUi() {
  resetMouseLockChord();
  try {
    ui.gameVideo.style.cursor = "";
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
  if (ui.stageQuality) {
    ui.stageQuality.hidden = true;
    ui.stageQuality.classList.remove("mouse-locked");
  }
  if (ui.stageFps) {
    ui.stageFps.hidden = true;
    ui.stageFps.classList.remove("mouse-locked");
  }
  closeQualityPanel();
  closeFpsPanel();
  clearMouseLockRectSync();
  lastMouseLockRectSent = "";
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

function createInputStats() {
  return { counts: {}, total: 0, bytes: 0, pending: false, firstLogged: false };
}

function createRuntime(options, sdkData, target, serverLabel = "") {
  return {
    options,
    sdkData,
    target,
    serverLabel: String(serverLabel || "云端游戏服务器").slice(0, 80),
    closed: false,
    pc: null,
    dc: null,
    remoteDc: null,
    ws: null,
    dcOpen: false,
    remoteSet: false,
    packedDataSent: false,
    localImSent: false,
    channelTypeSent: false,
    interceptAppSent: false,
    isPreopen: Number.isFinite(Number(sdkData?.isPreopen)) ? Number(sdkData.isPreopen) : 0,
    gameDataIndex: 0,
    pendingGameData: new Map(),
    gameDataTimer: null,
    appDataSentSeen: new Set(),
    hostMessageSeen: new Set(),
    hostMessageIgnoredSeen: new Set(),
    gameDataSpecialSeen: new Set(),
    loginBridgeChain: null,
    cloudLoginReplyLogged: false,
    prelaunchReplyLogged: false,
    gamepadReplyLogged: false,
    firstFrameSettingsSent: false,
    firstFrameSettingsLogged: false,
    firstFramePendingLogged: false,
    firstFrameFallbackTimer: null,
    firstFrameRetryTimer: null,
    firstFrameSetupAttempts: 0,
    sdkHeartbeatLogged: false,
    lastServerBitrate: null,
    lastServerCodecType: "",
    lastServerResolution: "",
    lastBitrateChangeKey: "",
    codecMismatchLogged: false,
    resolutionRepeatSent: false,
    rawFallbackCount: 0,
    rawFallbackLogged: false,
    confirmAckLogCount: 0,
    confirmAckUnmatchedLogged: false,
    readyTimer: null,
    heartbeatTimer: null,
    sdkHeartbeatTimer: null,
    inputStatsTimer: null,
    readyLogged: false,
    keepLiveLogged: false,
    heartbeatAckLogged: false,
    noInputNotifyLogged: false,
    noInputNotifyCount: 0,
    noInputNotifyRet: false,
    rejectSignal: null,
    mouseState: createMouseState(options.width, options.height),
    pressedKeys: new Map(),
    pressedButtons: new Set(),
    mouseRaf: 0,
    pendingMouse: null,
    cursorStatus: "",
    cursorIconUrl: "",
    cursorXHotspot: 0,
    cursorYHotspot: 0,
    cursorUnknownLogged: false,
    serverNoteSeen: new Set(),
    unknownCmdSeen: new Set(),
    videoTrack: null,
    audioTrack: null,
    videoPlaying: false,
    lastHeartbeatAckAt: 0,
    progressLabel: "",
    localCandidateCount: 0,
    diagTimers: [],
    mediaNotes: new Set(),
    lastStats: null,
    lastStatsAt: 0,
    playingStatsLogged: false,
    inputStats: createInputStats(),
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

function canSendGameInput(rt) {
  return Boolean(rt && !rt.closed && rt.videoPlaying && canCaptureInput(rt));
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

function flushInputStats(rt) {
  if (!rt || rt.closed || !isRuntimeActive(rt)) return;
  const stats = rt.inputStats;
  if (!stats || !stats.pending) return;
  const c = stats.counts || {};
  const labels = [
    ["keyDown", "按键↓"],
    ["keyUp", "按键↑"],
    ["mouseDown", "鼠标↓"],
    ["mouseUp", "鼠标↑"],
    ["mouseMove", "移动"],
    ["mouseWheel", "滚轮"],
    ["release", "释放"],
  ];
  const parts = [];
  for (const [key, label] of labels) {
    const count = Number(c[key]) || 0;
    if (count > 0) parts.push(`${label}${count}`);
    if (key in c) c[key] = 0;
  }
  stats.pending = false;
  if (parts.length === 0) return;
  logLine(
    `键鼠输入已发送（最近 5 秒）：${parts.join(" ")}；累计 ${stats.total} 包/${stats.bytes}B；` +
      `云端光标=${rt.cursorStatus || "未知"}，Esc/Alt 透传`,
  );
}

function noteInputSent(rt, kind, byteLength = 0) {
  if (!rt || rt.closed) return;
  const stats = (rt.inputStats ||= createInputStats());
  stats.counts[kind] = (Number(stats.counts[kind]) || 0) + 1;
  stats.total += 1;
  stats.bytes += Number(byteLength) || 0;
  stats.pending = true;
  if (rt.noInputNotifyRet) {
    rt.noInputNotifyRet = false;
    logLine("已重新发送用户输入（此前云端提示 NoInputNotify）");
  }
  if (!stats.firstLogged) {
    stats.firstLogged = true;
    logLine("已开始向云端发送键鼠输入（CtrlMsg）");
  }
  if (!rt.inputStatsTimer) {
    rt.inputStatsTimer = setInterval(() => flushInputStats(rt), 5000);
  }
}

function sendInputEntries(rt, entries, kind) {
  let bytes;
  try {
    bytes = encodeCtrlMsg(entries);
  } catch (err) {
    logLine(`编码键鼠输入失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!sendDcBytes(rt, bytes)) return false;
  noteInputSent(rt, kind, bytes.length);
  return true;
}

function getGameVideoContentRect() {
  const el = ui.gameVideo;
  if (!el) return { left: 0, top: 0, width: 0, height: 0 };
  const rect = el.getBoundingClientRect();
  return computeVideoContentRect({
    rectLeft: rect.left,
    rectTop: rect.top,
    rectWidth: rect.width,
    rectHeight: rect.height,
    videoWidth: el.videoWidth,
    videoHeight: el.videoHeight,
  });
}

function clampFraction(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function currentMouseLockRectPayload() {
  const content = getGameVideoContentRect();
  const windowWidth = Number(window.innerWidth) || 0;
  const windowHeight = Number(window.innerHeight) || 0;
  if (
    !(windowWidth > 1 && windowHeight > 1) ||
    !(content.width >= 2 && content.height >= 2) ||
    !Number.isFinite(content.left) ||
    !Number.isFinite(content.top)
  ) {
    return null;
  }
  const left = clampFraction(content.left / windowWidth);
  const top = clampFraction(content.top / windowHeight);
  const right = clampFraction((content.left + content.width) / windowWidth);
  const bottom = clampFraction((content.top + content.height) / windowHeight);
  if (right - left < 0.02 || bottom - top < 0.02) return null;
  return { left, top, right, bottom };
}

function mouseLockRectKey(rect) {
  if (!rect) return "";
  return [rect.left, rect.top, rect.right, rect.bottom]
    .map((value) => Number(value).toFixed(6))
    .join(",");
}

function clearMouseLockRectSync() {
  if (mouseLockRectTimer) {
    clearTimeout(mouseLockRectTimer);
    mouseLockRectTimer = 0;
  }
}

function scheduleMouseLockRectSync() {
  if (!isGameRole || !state.mouseLocked || mouseLockRectTimer) return;
  mouseLockRectTimer = setTimeout(() => {
    mouseLockRectTimer = 0;
    void syncMouseLockRect();
  }, 100);
}

async function syncMouseLockRect() {
  if (
    !isGameRole ||
    !state.mouseLocked ||
    !api ||
    typeof api.updateMouseLockRect !== "function"
  ) {
    return;
  }
  const rect = currentMouseLockRectPayload();
  if (!rect) return;
  const key = mouseLockRectKey(rect);
  if (key === lastMouseLockRectSent) return;
  lastMouseLockRectSent = key;
  try {
    const res = await api.updateMouseLockRect({ rect });
    if (!res?.ok || res.active === false) lastMouseLockRectSent = "";
  } catch {
    lastMouseLockRectSent = "";
  }
}

function isRelativeMouseMode(rt) {
  return Boolean(state.mouseLocked && rt && rt.cursorStatus !== "show");
}

function getGameVideoResolution(rt) {
  // Everything sent to the game (SDPInfo, prelaunch, SetGameResolution and
  // input cursor mapping) follows the resolution chosen in the launcher.
  const options = rt?.options || state.currentOptions || {};
  const width = Number(options.width) || WELINK.launch.width;
  const height = Number(options.height) || WELINK.launch.height;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

function syncMouseStateGameSize(rt) {
  if (!rt?.mouseState) return;
  const { width, height } = getGameVideoResolution(rt);
  rt.mouseState.gameWidth = width;
  rt.mouseState.gameHeight = height;
  rt.mouseState.cursorX = Math.min(
    Math.max(0, Math.trunc(Number(rt.mouseState.cursorX) || 0)),
    width - 1,
  );
  rt.mouseState.cursorY = Math.min(
    Math.max(0, Math.trunc(Number(rt.mouseState.cursorY) || 0)),
    height - 1,
  );
}

function updateMouseFromEvent(rt, event) {
  const rect = getGameVideoContentRect();
  const size = getGameVideoResolution(rt);
  const next = updateMouseState(rt.mouseState, {
    gameWidth: size.width,
    gameHeight: size.height,
    rectWidth: rect.width,
    rectHeight: rect.height,
    rectLeft: rect.left,
    rectTop: rect.top,
    clientX: event.clientX,
    clientY: event.clientY,
    movementX: event.movementX,
    movementY: event.movementY,
  });
  rt.mouseState = next;
  return next;
}

function applyGameCursorStyle(rt) {
  const el = ui.gameVideo;
  if (!el) return;
  try {
    if (rt && state.mouseLocked && rt.cursorStatus === "hide") {
      // Locked with the game asking to hide the cursor: hide the OS cursor.
      el.style.cursor = "none";
    } else if (
      rt &&
      rt.cursorStatus === "show" &&
      rt.cursorIconUrl &&
      /^data:image\/x-icon;base64,[A-Za-z0-9+/=]+$/.test(rt.cursorIconUrl)
    ) {
      el.style.cursor =
        `url("${rt.cursorIconUrl}") ${Number(rt.cursorXHotspot) || 0} ${Number(rt.cursorYHotspot) || 0}, auto`;
    } else if (rt && (rt.cursorStatus === "show" || !state.mouseLocked)) {
      // Released by the Win+Shift chord: show the cursor inside the video
      // picture immediately even while OnCursorData still reports hide.
      el.style.cursor = "default";
    } else {
      el.style.cursor = "";
    }
  } catch {
    // ignore cursor style failures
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
      const bytes = encodeCtrlMsg(entries);
      rt.dc.send(bytes);
      noteInputSent(rt, "release", bytes.length);
    } catch {
      // ignore release send failures while tearing down
    }
  }
}

function closeRuntime(rt, { sendExit = true } = {}) {
  if (!rt || rt.closed) return;
  releaseAllInputs(rt);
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
  if (Array.isArray(rt.diagTimers)) {
    for (const timer of rt.diagTimers) clearTimeout(timer);
    rt.diagTimers = [];
  }
  if (rt.readyTimer) {
    clearInterval(rt.readyTimer);
    rt.readyTimer = null;
  }
  if (rt.heartbeatTimer) {
    clearInterval(rt.heartbeatTimer);
    rt.heartbeatTimer = null;
  }
  if (rt.sdkHeartbeatTimer) {
    clearInterval(rt.sdkHeartbeatTimer);
    rt.sdkHeartbeatTimer = null;
  }
  if (rt.firstFrameFallbackTimer) {
    clearTimeout(rt.firstFrameFallbackTimer);
    rt.firstFrameFallbackTimer = null;
  }
  if (rt.firstFrameRetryTimer) {
    clearTimeout(rt.firstFrameRetryTimer);
    rt.firstFrameRetryTimer = null;
  }
  if (rt.inputStatsTimer) {
    clearInterval(rt.inputStatsTimer);
    rt.inputStatsTimer = null;
  }
  if (rt.gameDataTimer) {
    clearInterval(rt.gameDataTimer);
    rt.gameDataTimer = null;
  }
  if (rt.pendingGameData instanceof Map) rt.pendingGameData.clear();
  if (rt.appDataSentSeen instanceof Set) rt.appDataSentSeen.clear();
  if (rt.hostMessageSeen instanceof Set) rt.hostMessageSeen.clear();
  if (rt.hostMessageIgnoredSeen instanceof Set) rt.hostMessageIgnoredSeen.clear();
  if (rt.gameDataSpecialSeen instanceof Set) rt.gameDataSpecialSeen.clear();
  rt.loginBridgeChain = null;
  if (rt.mouseRaf) {
    cancelAnimationFrame(rt.mouseRaf);
    rt.mouseRaf = 0;
  }
  rt.pendingMouse = null;

  const dc = rt.dc;
  const remoteDc = rt.remoteDc;
  const ws = rt.ws;
  const pc = rt.pc;
  rt.dc = null;
  rt.remoteDc = null;
  rt.ws = null;
  rt.pc = null;
  rt.dcOpen = false;
  rt.videoTrack = null;
  rt.audioTrack = null;
  rt.lastStats = null;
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
    if (remoteDc) {
      remoteDc.onopen = null;
      remoteDc.onclose = null;
      remoteDc.onerror = null;
      remoteDc.onmessage = null;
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
      pc.ondatachannel = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.onicecandidateerror = null;
      pc.onicegatheringstatechange = null;
      pc.onsignalingstatechange = null;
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

function reportGameStatus(phase, message) {
  if (!isGameRole || !api || typeof api.reportGameStatus !== "function") return;
  try {
    const pending = api.reportGameStatus({
      phase: String(phase || "info"),
      message: String(message ?? "").slice(0, 300),
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // status reporting must never break gameplay
  }
}

function reportGameQuality(gear) {
  if (!isGameRole || !api || typeof api.reportGameQuality !== "function") return;
  try {
    const pending = api.reportGameQuality({ bitrateGear: normalizeBitrateGear(gear) });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // quality reporting must never break gameplay
  }
}

function reportGameFps(fps) {
  if (!isGameRole || !api || typeof api.reportGameFps !== "function") return;
  try {
    const pending = api.reportGameFps({ fps: normalizeFps(fps) });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // fps reporting must never break gameplay
  }
}

// Close the dedicated game window: clean up WebRTC/CtrlMsg state, tell the
// launcher why (error or normal stop), then let main close this window.
function exitGameWindow(reason, { isError = false } = {}) {
  if (!isGameRole || gameExiting) return;
  gameExiting = true;
  void setMouseLockState(false);
  if (runtime) closeRuntime(runtime, { sendExit: false });
  state.gamePhase = "idle";
  state.currentOptions = null;
  cleanupStageUi();
  const finalReason = String(reason || (isError ? "游戏异常结束" : "游戏已结束")).slice(0, 300);
  reportGameStatus(isError ? "error" : "stopped", finalReason);
  logLine(`[游戏窗口] 即将关闭：${finalReason}`);
  try {
    if (api && typeof api.notifyGameClosed === "function") {
      api.notifyGameClosed({ reason: finalReason, isError });
    }
  } catch {
    // main also closes the window if the renderer disappears
  }
}

function handleRuntimeLost(rt, reason) {
  if (!isRuntimeActive(rt)) return;
  exitGameWindow(reason, { isError: true });
}

function handleServerExit(rt, result) {
  if (!isRuntimeActive(rt)) return;
  const parts = [`云端结束游戏 (code=${result.code})`];
  if (result.message) parts.push(String(result.message).slice(0, 160));
  exitGameWindow(parts.join("："), { isError: false });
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

// Official handleStartGameInfo(6038) / first frame: start gsProxyHeartBeat(),
// which sends SimpleCmd { cmd: "SDKHeartBeat" } every 1s on the local channel.
function startSdkHeartbeatLoop(rt) {
  if (!isRuntimeActive(rt) || rt.closed || rt.sdkHeartbeatTimer) return;
  let bytes;
  try {
    bytes = buildSdkHeartbeatCmdBytes();
  } catch (err) {
    logLine(`构造 SDKHeartBeat 失败：${String(err?.message || err).slice(0, 120)}`);
    return;
  }
  if (!rt.sdkHeartbeatLogged) {
    rt.sdkHeartbeatLogged = true;
    logLine("已按官方首帧流程开始发送 SDKHeartBeat（每 1 秒）");
  }
  rt.sdkHeartbeatTimer = setInterval(() => {
    if (!isRuntimeActive(rt) || rt.closed) {
      clearInterval(rt.sdkHeartbeatTimer);
      rt.sdkHeartbeatTimer = null;
      return;
    }
    if (rt.dc && rt.dc.readyState === "open") {
      try {
        rt.dc.send(bytes);
      } catch {
        // close/error handlers surface channel failures
      }
    }
  }, WELINK.sdkHeartbeatIntervalMs || 1000);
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
  // Official protoVersion handler order: LocalIm -> ChannelType -> PackedData.
  // LocalIm/ChannelType register this DataChannel as the active main channel
  // with the GS; sending only PackedData left input/game routing uninitialized.
  if (!rt.localImSent) {
    let localIm;
    try {
      localIm = buildLocalImCmdBytes();
    } catch (err) {
      logLine(`构造 LocalIm 失败：${err?.message || err}`);
      return;
    }
    if (!sendDcBytes(rt, localIm)) {
      logLine("发送 LocalIm 失败，暂不发送 PackedData");
      return;
    }
    rt.localImSent = true;
    logLine("已发送 LocalIm（本地数据通道握手）");
  }
  if (!rt.channelTypeSent) {
    let channelType;
    try {
      channelType = buildChannelTypeCmdBytes();
    } catch (err) {
      logLine(`构造 ChannelType 失败：${err?.message || err}`);
      return;
    }
    if (!sendDcBytes(rt, channelType)) {
      logLine("发送 ChannelType 失败，暂不发送 PackedData");
      return;
    }
    rt.channelTypeSent = true;
    logLine("已发送 ChannelType（注册主通道 501500001）");
  }
  const sdpResolution = getGameVideoResolution(rt);
  const sdpVideoWidth = sdpResolution.width;
  const sdpVideoHeight = sdpResolution.height;
  const sdpInfo = buildSdpInfoBrowser(rt.sdkData, {
    width: sdpVideoWidth,
    height: sdpVideoHeight,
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
    logLine(`已发送 PackedData（SDPInfo 握手，按启动器分辨率 ${sdpVideoWidth}×${sdpVideoHeight}）`);
    showStageOverlay("已进入游戏会话", "握手数据已确认，正在等待视频流...", {
      spinner: true,
      cancelLabel: null,
    });
    refreshStageStatus(rt);
    maybeSendFirstFrameSetup(rt, "packed-data");
  }
}

function maybeSendInterceptApp(rt) {
  if (!rt || rt.closed || rt.interceptAppSent) return false;
  if (!rt.dc || rt.dc.readyState !== "open") return false;
  let cmd;
  try {
    cmd = buildInterceptAppCmdBytes();
  } catch (err) {
    logLine(`构造 intercept_app 失败：${err?.message || err}`);
    return false;
  }
  if (!sendDcBytes(rt, cmd)) return false;
  rt.interceptAppSent = true;
  logLine("已发送 intercept_app（首帧通知云端）");
  return true;
}

function getPhysicalResolutionForGame(rt) {
  // Use the launcher-selected resolution directly; never derive game-facing
  // resolution from the video element, body size or display DPR.
  return getGameVideoResolution(rt);
}

function getBitrateGearRange(rt) {
  const info = getBitrateGearInfo(
    rt?.options?.bitrateGear ?? state.currentOptions?.bitrateGear ?? WELINK.launch.defaultBitRateGear,
  );
  return {
    gear: info.gear,
    label: info.label,
    estimatedMBPerMinute: info.estimatedMBPerMinute,
    upperLimit: info.upperLimit,
    lowerLimit: info.lowerLimit,
  };
}

function sendGameResolutionSetting(rt, reason = "") {
  if (!rt || rt.closed) return false;
  const physical = getPhysicalResolutionForGame(rt);
  let bytes;
  try {
    bytes = buildSetGameResolutionCmdBytes(physical.width, physical.height);
  } catch (err) {
    logLine(`构造 SetGameResolution 失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!sendDcBytes(rt, bytes)) return false;
  if (reason === "repeat" && !rt.resolutionRepeatSent) {
    rt.resolutionRepeatSent = true;
    logLine(`已按官方流程在首帧 3 秒后再次发送游戏分辨率（SetGameResolution ${physical.width}×${physical.height}）`);
  }
  return true;
}

// Official first-frame send happens only after LocalIm -> ChannelType ->
// PackedData handshake completed on the open local DataChannel. Waiting for
// this (with a bounded fallback) avoids marking firstFrameSettingsSent before
// the cloud channel is registered.
function hasFirstFrameHandshake(rt) {
  return Boolean(
    rt &&
      !rt.closed &&
      rt.dcOpen &&
      rt.dc &&
      rt.dc.readyState === "open" &&
      rt.localImSent &&
      rt.channelTypeSent &&
      rt.packedDataSent,
  );
}

function maybeSendFirstFrameSetup(rt, source = "unknown", { allowIncomplete = false } = {}) {
  if (!rt || rt.closed || rt.firstFrameSettingsSent) return false;
  if (!rt.videoPlaying) return false;
  if (!rt.dc || rt.dc.readyState !== "open") return false;
  if (!hasFirstFrameHandshake(rt) && !allowIncomplete) {
    if (!rt.firstFramePendingLogged) {
      rt.firstFramePendingLogged = true;
      logLine(
        `首帧设置等待握手就绪（来源=${source}，localIm=${rt.localImSent ? "yes" : "no"}，` +
          `channelType=${rt.channelTypeSent ? "yes" : "no"}，packedData=${rt.packedDataSent ? "yes" : "no"}）`,
      );
    }
    if (!rt.firstFrameFallbackTimer) {
      rt.firstFrameFallbackTimer = setTimeout(() => {
        rt.firstFrameFallbackTimer = null;
        if (!isRuntimeActive(rt) || rt.closed || rt.firstFrameSettingsSent || !rt.videoPlaying) return;
        if (!rt.dc || rt.dc.readyState !== "open") return;
        if (hasFirstFrameHandshake(rt)) {
          maybeSendFirstFrameSetup(rt, "handshake-ready");
          return;
        }
        logLine("首帧设置等待握手超时，数据通道已打开，按官方顺序继续下发");
        maybeSendFirstFrameSetup(rt, "handshake-fallback", { allowIncomplete: true });
      }, 2500);
    }
    return false;
  }
  if (rt.firstFrameFallbackTimer) {
    clearTimeout(rt.firstFrameFallbackTimer);
    rt.firstFrameFallbackTimer = null;
  }
  startSdkHeartbeatLoop(rt);
  maybeSendInterceptApp(rt);
  const ok = applyFirstFrameSettings(rt);
  if (!ok) {
    if (rt.firstFrameSetupAttempts < 3 && !rt.firstFrameRetryTimer) {
      rt.firstFrameSetupAttempts = (Number(rt.firstFrameSetupAttempts) || 0) + 1;
      const attempt = rt.firstFrameSetupAttempts;
      rt.firstFrameRetryTimer = setTimeout(() => {
        rt.firstFrameRetryTimer = null;
        if (!isRuntimeActive(rt) || rt.closed) return;
        maybeSendFirstFrameSetup(rt, `retry-${attempt}`);
      }, 1500);
    }
  }
  return ok;
}

// Official first-frame host settings: bitrate range (upper via
// ResetVideoBitrate, lower via autoBitrateAdjust), SetFps, SetGameResolution,
// then the same resolution again 3 seconds later.
function applyFirstFrameSettings(rt) {
  if (!rt || rt.closed || rt.firstFrameSettingsSent) return false;
  if (!rt.dc || rt.dc.readyState !== "open") return false;
  const fps = normalizeFps(rt.options?.fps ?? state.currentOptions?.fps);
  const gear = getBitrateGearRange(rt);
  const physical = getPhysicalResolutionForGame(rt);
  const packets = [];
  try {
    packets.push({ name: "ResetVideoBitrate", bytes: buildResetVideoBitrateCmdBytes(gear.upperLimit) });
    packets.push({ name: "autoBitrateAdjust", bytes: buildAutoBitrateAdjustCmdBytes(gear.lowerLimit) });
    packets.push({ name: "SetFps", bytes: buildSetFpsCmdBytes(fps) });
    packets.push({
      name: "SetGameResolution",
      bytes: buildSetGameResolutionCmdBytes(physical.width, physical.height),
    });
  } catch (err) {
    logLine(`构造首帧画面设置失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  for (const packet of packets) {
    if (!sendDcBytes(rt, packet.bytes)) {
      logLine(`首帧画面设置 ${packet.name} 发送失败，稍后重试`);
      return false;
    }
  }
  rt.firstFrameSettingsSent = true;
  if (!rt.firstFrameSettingsLogged) {
    rt.firstFrameSettingsLogged = true;
    logLine(
      `已按官方首帧流程发送设置：画质「${gear.label}」，码率上限/下限 ${gear.upperLimit}/${gear.lowerLimit} kbps，` +
        `FPS=${fps}，启动器分辨率 ${physical.width}×${physical.height}`,
    );
  }
  updateQualityUi(rt);
  updateFpsUi(rt);
  const timer = setTimeout(() => {
    rt.diagTimers = (rt.diagTimers || []).filter((t) => t !== timer);
    if (!isRuntimeActive(rt) || rt.closed) return;
    if (!rt.dc || rt.dc.readyState !== "open") return;
    sendGameResolutionSetting(rt, "repeat");
  }, 3000);
  rt.diagTimers = rt.diagTimers || [];
  rt.diagTimers.push(timer);
  return true;
}

// Match the official in-game quality panel: after the first-frame settings,
// selecting 超清/均衡 calls setBitrateRange(lower, upper), which sends
// ResetVideoBitrate(upper) then autoBitrateAdjust(lower) on the open
// DataChannel. No reconnect, intercept_app or FPS/resolution resend is needed.
// Official code also re-sends when the selected gear equals the stored one.
function applyQualityGear(rt, gear) {
  if (!rt || rt.closed) return false;
  if (!isKnownBitrateGear(gear)) {
    logLine(`切换画质失败：未知画质档位 ${String(gear ?? "").slice(0, 16)}`);
    return false;
  }
  if (!rt.dc || rt.dc.readyState !== "open") {
    logLine("切换画质失败：数据通道尚未就绪");
    return false;
  }
  if (!rt.videoPlaying || !rt.firstFrameSettingsSent) {
    logLine("切换画质失败：游戏画面或首帧设置尚未就绪");
    return false;
  }
  const next = getBitrateGearInfo(gear);
  const previous = getBitrateGearInfo(
    rt.options?.bitrateGear ?? state.currentOptions?.bitrateGear,
  );
  const sameGear = next.gear === previous.gear;
  let packets;
  try {
    packets = buildQualitySwitchPackets(next.gear);
  } catch (err) {
    logLine(`切换画质失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  for (const packet of packets) {
    if (!sendDcBytes(rt, packet.bytes)) {
      logLine(`切换画质为「${next.label}」失败：${packet.name} 发送失败`);
      return false;
    }
  }
  if (rt.options) rt.options.bitrateGear = next.gear;
  if (state.currentOptions) state.currentOptions.bitrateGear = next.gear;
  if (sameGear) {
    logLine(
      `已按官方流程重新下发当前画质「${next.label}」` +
        `（码率上限/下限 ${next.upperLimit}/${next.lowerLimit} kbps，约 ${next.estimatedMBPerMinute}MB/分钟；` +
        "ResetVideoBitrate → autoBitrateAdjust）",
    );
  } else {
    logLine(
      `已实时切换画质：「${previous.label}」→「${next.label}」` +
        `（码率上限/下限 ${next.upperLimit}/${next.lowerLimit} kbps，约 ${next.estimatedMBPerMinute}MB/分钟；` +
        "按官方流程发送 ResetVideoBitrate → autoBitrateAdjust，无需重连）",
    );
  }
  reportGameQuality(next.gear);
  updateQualityUi(rt, { closePanel: true });
  refreshStageStatus(rt);
  return true;
}

// Official in-game FPS selector calls helper.setFps(d) -> sdk.setFps(d) ->
// SimpleCmd SetFps with String arg on the open local DataChannel.
function applyFps(rt, fps) {
  if (!rt || rt.closed) return false;
  if (!isKnownFps(fps)) {
    logLine(`切换帧率失败：未知帧率 ${String(fps ?? "").slice(0, 16)}`);
    return false;
  }
  if (!rt.dc || rt.dc.readyState !== "open") {
    logLine("切换帧率失败：数据通道尚未就绪");
    return false;
  }
  if (!rt.videoPlaying || !rt.firstFrameSettingsSent) {
    logLine("切换帧率失败：游戏画面或首帧设置尚未就绪");
    return false;
  }
  const next = getFpsInfo(fps);
  const previous = getFpsInfo(rt.options?.fps ?? state.currentOptions?.fps);
  let bytes;
  try {
    bytes = buildSetFpsCmdBytes(next.fps);
  } catch (err) {
    logLine(`切换帧率失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!sendDcBytes(rt, bytes)) {
    logLine(`切换帧率为「${next.label}」失败：SetFps 发送失败`);
    return false;
  }
  if (rt.options) rt.options.fps = next.fps;
  if (state.currentOptions) state.currentOptions.fps = next.fps;
  if (next.fps === previous.fps) {
    logLine(`已按官方流程重新下发当前帧率「${next.label}」（SetFps ${next.fps}）`);
  } else {
    logLine(`已实时切换帧率：「${previous.label}」→「${next.label}」（SetFps ${next.fps}，无需重连）`);
  }
  reportGameFps(next.fps);
  updateFpsUi(rt, { closePanel: true });
  refreshStageStatus(rt);
  return true;
}

function toggleQualityPanel() {
  const rt = runtime;
  if (!rt || rt.closed || !ui.stageQuality || ui.stageQuality.hidden) return;
  if (isRelativeMouseMode(rt) || !ui.btnQualityToggle || !ui.stageQualityPanel) return;
  blurStageUiFocus();
  closeFpsPanel();
  const open = ui.stageQualityPanel.hidden;
  ui.stageQualityPanel.hidden = !open;
  ui.btnQualityToggle.setAttribute("aria-expanded", String(open));
}

function toggleFpsPanel() {
  const rt = runtime;
  if (!rt || rt.closed || !ui.stageFps || ui.stageFps.hidden) return;
  if (isRelativeMouseMode(rt) || !ui.btnFpsToggle || !ui.stageFpsPanel) return;
  blurStageUiFocus();
  closeQualityPanel();
  const open = ui.stageFpsPanel.hidden;
  ui.stageFpsPanel.hidden = !open;
  ui.btnFpsToggle.setAttribute("aria-expanded", String(open));
}

function selectQualityGear(gear) {
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (isRelativeMouseMode(rt)) return;
  blurStageUiFocus();
  if (!applyQualityGear(rt, gear)) updateQualityUi(rt);
}

function selectFps(fps) {
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (isRelativeMouseMode(rt)) return;
  blurStageUiFocus();
  if (!applyFps(rt, fps)) updateFpsUi(rt);
}

function nextGameDataIndex(rt) {
  const max = Number.MAX_SAFE_INTEGER;
  if (
    !Number.isSafeInteger(rt.gameDataIndex) ||
    rt.gameDataIndex < 0 ||
    rt.gameDataIndex >= max
  ) {
    rt.gameDataIndex = 0;
  }
  return rt.gameDataIndex++;
}

function startGameDataRetry(rt) {
  if (!rt || rt.closed || rt.gameDataTimer) return;
  if (!(rt.pendingGameData instanceof Map) || rt.pendingGameData.size === 0) return;
  rt.gameDataTimer = setInterval(() => {
    if (!isRuntimeActive(rt) || rt.closed) {
      if (rt.gameDataTimer) clearInterval(rt.gameDataTimer);
      rt.gameDataTimer = null;
      return;
    }
    if (!(rt.pendingGameData instanceof Map) || rt.pendingGameData.size === 0) {
      clearInterval(rt.gameDataTimer);
      rt.gameDataTimer = null;
      return;
    }
    const now = Date.now();
    for (const entry of Array.from(rt.pendingGameData.values())) {
      if (!entry || now - Number(entry.time || 0) <= 800) continue;
      entry.attempts = (Number(entry.attempts) || 0) + 1;
      sendDcBytes(rt, entry.bytes);
      if (!entry.retryLogged) {
        entry.retryLogged = true;
        logLine(
          `云端尚未确认游戏应用数据，正在按官方流程重发（key=${entry.label}，index=${entry.index}）`,
        );
      }
    }
  }, 1000);
}

function removePendingGameData(rt, index) {
  if (!rt || !(rt.pendingGameData instanceof Map)) return null;
  const key = String(index ?? "");
  let removed = null;
  if (rt.pendingGameData.has(key)) {
    removed = rt.pendingGameData.get(key);
    rt.pendingGameData.delete(key);
  } else {
    for (const [entryKey, entry] of rt.pendingGameData) {
      if (entry && String(entry.index) === key) {
        removed = entry;
        rt.pendingGameData.delete(entryKey);
        break;
      }
    }
  }
  if (rt.pendingGameData.size === 0 && rt.gameDataTimer) {
    clearInterval(rt.gameDataTimer);
    rt.gameDataTimer = null;
  }
  return removed;
}

function sendAppDataWithKey(rt, key, data, options = {}) {
  if (!rt || rt.closed) return false;
  const keyText = String(key ?? "");
  const label = safeGameMessageName(keyText) || options.label || "keyed";
  const index = nextGameDataIndex(rt);
  let bytes;
  try {
    bytes = buildDataToGameWithKeyCmdBytes({ data, index, key: keyText });
  } catch (err) {
    logLine(`构造游戏应用数据失败（key=${label}）：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!(rt.pendingGameData instanceof Map)) rt.pendingGameData = new Map();
  rt.pendingGameData.set(String(index), {
    index,
    key: keyText,
    bytes,
    time: Date.now(),
    attempts: 0,
    label,
    retryLogged: false,
  });
  const sent = sendDcBytes(rt, bytes);
  if (!(rt.appDataSentSeen instanceof Set)) rt.appDataSentSeen = new Set();
  if (!rt.appDataSentSeen.has(label)) {
    rt.appDataSentSeen.add(label);
    logLine(
      sent
        ? `已向游戏发送应用数据（key=${label}，index=${index}，${bytes.length}B）`
        : `本机数据通道尚未就绪，游戏应用数据已排队（key=${label}，index=${index}）`,
    );
  }
  startGameDataRetry(rt);
  return true;
}

function markHostMessageOnce(rt, key) {
  if (!(rt.hostMessageSeen instanceof Set)) rt.hostMessageSeen = new Set();
  if (rt.hostMessageSeen.has(key)) return false;
  if (rt.hostMessageSeen.size >= 100) rt.hostMessageSeen.clear();
  rt.hostMessageSeen.add(key);
  return true;
}

function handleUnknownGameMessage(rt, name) {
  const safe = safeGameMessageName(name);
  if (!(rt.hostMessageIgnoredSeen instanceof Set)) rt.hostMessageIgnoredSeen = new Set();
  if (safe) {
    const key = `name:${safe}`;
    if (rt.hostMessageIgnoredSeen.has(key)) return;
    if (rt.hostMessageIgnoredSeen.size >= 60) rt.hostMessageIgnoredSeen.clear();
    rt.hostMessageIgnoredSeen.add(key);
    logLine(`收到未处理的游戏消息：${safe}`);
  } else {
    const key = "opaque";
    if (rt.hostMessageIgnoredSeen.has(key)) return;
    if (rt.hostMessageIgnoredSeen.size >= 60) rt.hostMessageIgnoredSeen.clear();
    rt.hostMessageIgnoredSeen.add(key);
    logLine(`收到未处理的游戏消息（非协议名称，${String(name).length} 字符，内容省略）`);
  }
}

async function sendCloudGameLoginReply(rt) {
  if (!isRuntimeActive(rt) || rt.closed) return;
  if (rt.isPreopen === 1) return;
  if (!api || typeof api.getGameLoginBridge !== "function") {
    logLine("预加载接口缺少游戏登录桥接方法，无法回复 OnCloudGameLogin");
    return;
  }
  let res;
  try {
    res = await api.getGameLoginBridge();
  } catch (err) {
    if (isRuntimeActive(rt)) {
      logLine(`获取游戏登录桥接信息失败：${String(err?.message || err).slice(0, 120)}`);
    }
    return;
  }
  if (!isRuntimeActive(rt)) return;
  const info = res?.loginInfo;
  if (
    !res?.ok ||
    !info ||
    typeof info !== "object" ||
    typeof info.Uid !== "string" ||
    typeof info.Token !== "string" ||
    !info.Uid ||
    !info.Token
  ) {
    logLine(`获取游戏登录桥接信息失败：${String(res?.error?.message || "返回字段不完整").slice(0, 120)}`);
    return;
  }
  let json;
  try {
    json = JSON.stringify(info);
  } catch {
    logLine("序列化游戏登录信息失败，未回复 OnCloudGameLogin");
    return;
  }
  sendAppDataWithKey(rt, "OnCloudGameLogin", json, { label: "OnCloudGameLogin" });
  if (!rt.cloudLoginReplyLogged) {
    rt.cloudLoginReplyLogged = true;
    logLine("已回复游戏登录请求（OnCloudGameLogin；登录内容不记录）");
  }
}

async function sendPreLaunchLoginReply(rt) {
  if (!isRuntimeActive(rt) || rt.closed) return;
  if (!rt.isPreopen) return;
  if (!api || typeof api.getGameLoginBridge !== "function") {
    logLine("预加载接口缺少游戏登录桥接方法，无法回复 OnCloudGameLoginPreLaunch");
    return;
  }
  let res;
  try {
    res = await api.getGameLoginBridge();
  } catch (err) {
    if (isRuntimeActive(rt)) {
      logLine(`获取预登录桥接信息失败：${String(err?.message || err).slice(0, 120)}`);
    }
    return;
  }
  if (!isRuntimeActive(rt)) return;
  const info = res?.loginInfo;
  if (
    !res?.ok ||
    !info ||
    typeof info !== "object" ||
    typeof info.Uid !== "string" ||
    typeof info.Token !== "string" ||
    !info.Uid ||
    !info.Token
  ) {
    logLine(`获取预登录桥接信息失败：${String(res?.error?.message || "返回字段不完整").slice(0, 120)}`);
    return;
  }
  const physical = getPhysicalResolutionForGame(rt);
  const fps = Number(rt.options?.fps) || WELINK.launch.fps;
  const optionDpi = Number(rt.options?.dpi);
  const payload = buildPreLaunchLoginPayload({
    loginInfo: info,
    fps,
    dpi: Number.isFinite(optionDpi) && optionDpi > 0 ? Math.round(optionDpi) : computeGameDpi(window.devicePixelRatio),
    physicalResolution: physical,
    screenResolution: physical,
    device: navigator.userAgent,
    platform: detectGamePlatformFormat(navigator.userAgent) || WELINK.launch.platform,
  });
  let json;
  try {
    json = JSON.stringify(payload);
  } catch {
    logLine("序列化预登录信息失败，未回复 OnCloudGameLoginPreLaunch");
    return;
  }
  sendAppDataWithKey(rt, "SetIsWebPlatform", "1", { label: "SetIsWebPlatform" });
  sendAppDataWithKey(rt, "OnCloudGameLoginPreLaunch", json, {
    label: "OnCloudGameLoginPreLaunch",
  });
  if (!rt.prelaunchReplyLogged) {
    rt.prelaunchReplyLogged = true;
    logLine(
      `已按官方预开流程回复预登录设置（SetIsWebPlatform → OnCloudGameLoginPreLaunch；` +
        `分辨率=${physical.width}×${physical.height}（启动器设置），` +
        `FPS=${payload.Fps}；登录内容不记录）`,
    );
  }
}

function queueLoginBridgeReply(rt, kind) {
  if (!rt || rt.closed) return;
  const run = () =>
    kind === "prelaunch"
      ? sendPreLaunchLoginReply(rt)
      : sendCloudGameLoginReply(rt);
  if (!rt.loginBridgeChain) rt.loginBridgeChain = Promise.resolve();
  rt.loginBridgeChain = rt.loginBridgeChain.then(run).catch((err) => {
    if (isRuntimeActive(rt)) {
      logLine(`游戏登录桥接回复失败：${String(err?.message || err).slice(0, 120)}`);
    }
  });
}

function sendGamepadReply(rt) {
  let payload;
  try {
    payload = JSON.stringify(buildGamepadDeviceChangePayload(null));
  } catch {
    return false;
  }
  sendAppDataWithKey(rt, "OnGamePadDeviceChange", payload, { label: "OnGamePadDeviceChange" });
  if (!rt.gamepadReplyLogged) {
    rt.gamepadReplyLogged = true;
    logLine("已回复手柄设备状态（OnGamePadDeviceChange：未连接手柄）");
  }
  return true;
}

function handleKeyedGameData(rt, key, bytes) {
  const name = safeGameMessageName(key);
  if (!name) {
    handleUnknownGameMessage(rt, String(key ?? ""));
    return;
  }
  let text = "";
  switch (name) {
    case "InitPostWebView":
      text = "收到游戏公告面板通知（InitPostWebView），已同步画面分辨率";
      if (markHostMessageOnce(rt, `keyed:${name}`)) logLine(text);
      sendGameResolutionSetting(rt, "initpost");
      return;
    case "SDKPay":
      text = "游戏请求支付（SDKPay，本实验版不支持支付）";
      break;
    case "ClipBoardCopy":
      text = "游戏请求复制文本（ClipBoardCopy，本实验版不处理，内容不记录）";
      break;
    case "ExitGame":
      text = "游戏请求退出（ExitGame），请点击“停止游戏”退出本实验版";
      break;
    case "SDKCreateRole":
    case "SDKSelectRole":
    case "SDKLevelUpRole":
      text = `收到角色事件（${name}，本实验版仅记录）`;
      break;
    case "OpenCustomerService":
    case "OpenWebView":
    case "OpenPostWebView":
      text = `游戏请求打开网页/客服（${name}，本实验版不打开）`;
      break;
    case "ActiveVirtualKeyBoard":
      text = "游戏请求打开虚拟键盘（ActiveVirtualKeyBoard，本实验版不处理）";
      break;
    default:
      break;
  }
  if (text) {
    if (markHostMessageOnce(rt, `keyed:${name}`)) logLine(text);
  } else {
    handleUnknownGameMessage(rt, name);
  }
}

function handleRawGameDataBytes(rt, bytes) {
  const result = classifyRawGameData(bytes);
  if (!result || result.kind === "empty" || result.kind === "ignore") return;
  if (result.kind === "message") {
    handleGameMessageText(rt, result.text);
    return;
  }
  if (!(rt.gameDataSpecialSeen instanceof Set)) rt.gameDataSpecialSeen = new Set();
  if (!rt.gameDataSpecialSeen.has(result.kind)) {
    if (rt.gameDataSpecialSeen.size >= 40) rt.gameDataSpecialSeen.clear();
    rt.gameDataSpecialSeen.add(result.kind);
    logLine(`收到游戏数据（${result.kind}，本实验版不自动处理）`);
  }
}

function handleBusinessData(rt, msg) {
  let part;
  try {
    part = parseBusinessDataPayload(msg?.data);
  } catch {
    if (markHostMessageOnce(rt, "business:parse-error")) logLine("解析游戏业务数据失败，内容已忽略");
    return;
  }
  if (part.kind === "keyed") {
    handleKeyedGameData(rt, part.key, part.data);
  } else if (part.kind === "unkeyed") {
    handleRawGameDataBytes(rt, part.data);
  } else if (part.kind === "trans") {
    if (markHostMessageOnce(rt, "business:trans")) {
      logLine("收到 TRANS_PROTOBUF 游戏业务数据（本实验版忽略）");
    }
  }
}

function handleGameMessageText(rt, text) {
  if (!rt || rt.closed) return;
  const name = String(text ?? "").trim();
  if (!name) return;
  switch (name) {
    case "RequestLogin":
      if (markHostMessageOnce(rt, "host:RequestLogin")) {
        logLine("游戏请求登录（RequestLogin），正在按官方流程回复 OnCloudGameLogin");
      }
      if (rt.isPreopen === 1) {
        if (markHostMessageOnce(rt, "host:RequestLogin:preopen-skip")) {
          logLine("当前处于预开模式，按官方流程跳过 OnCloudGameLogin");
        }
      } else {
        queueLoginBridgeReply(rt, "login");
      }
      return;
    case "RequestLoginPreLaunch":
      if (markHostMessageOnce(rt, "host:RequestLoginPreLaunch")) {
        logLine("游戏请求预登录信息（RequestLoginPreLaunch）");
      }
      if (rt.isPreopen) {
        queueLoginBridgeReply(rt, "prelaunch");
      } else if (markHostMessageOnce(rt, "host:RequestLoginPreLaunch:skip")) {
        logLine("当前非预开模式，按官方流程跳过 OnCloudGameLoginPreLaunch");
      }
      return;
    case "RequestGamePadDevice":
      if (markHostMessageOnce(rt, "host:RequestGamePadDevice")) {
        logLine("游戏请求手柄设备状态（RequestGamePadDevice），回复未连接手柄并同步分辨率");
      }
      sendGamepadReply(rt);
      sendGameResolutionSetting(rt, "gamepad");
      return;
    case "OpenPrivacyClause":
    case "OpenAgreement":
    case "OpenUserCenter":
      if (markHostMessageOnce(rt, `host:${name}`)) {
        logLine(`游戏请求打开 ${name}（本实验版不打开外链或用户中心）`);
      }
      return;
    case "DeactiveVirtualKeyBoard":
      if (markHostMessageOnce(rt, `host:${name}`)) {
        logLine("游戏请求关闭虚拟键盘（DeactiveVirtualKeyBoard，已忽略）");
      }
      return;
    case "HotPatchEnterGame":
      if (markHostMessageOnce(rt, `host:${name}`)) {
        logLine("游戏通知热更新后进入（HotPatchEnterGame，已忽略，保持当前视频流）");
      }
      return;
    case "HotPatchExitGame":
      if (markHostMessageOnce(rt, `host:${name}`)) {
        logLine("游戏通知热更新退出（HotPatchExitGame，已忽略）");
      }
      return;
    default:
      handleUnknownGameMessage(rt, name);
  }
}

function handleCursorCommand(rt, result) {
  if (!rt || rt.closed) return;
  const status = result?.status === "show" || result?.status === "hide" ? result.status : "";
  if (!status) {
    if (!rt.cursorUnknownLogged) {
      rt.cursorUnknownLogged = true;
      logLine("收到未知状态的 OnCursorData（既非 show 也非 hide），已忽略");
    }
    return;
  }
  const prev = rt.cursorStatus;
  const iconChanged =
    status === "show" && String(result.icon || "") !== String(rt.cursorIconUrl || "");
  rt.cursorStatus = status;
  if (status === "show") {
    rt.cursorIconUrl = String(result.icon || "");
    rt.cursorXHotspot = Number(result.xHotspot) || 0;
    rt.cursorYHotspot = Number(result.yHotspot) || 0;
  }
  applyGameCursorStyle(rt);
  if (prev !== status) rt.pendingMouse = null;
  if (prev !== status || iconChanged) {
    if (status === "show") {
      logLine(
        rt.cursorIconUrl
          ? `云端光标模式：显示（自定义光标 hotspot=${rt.cursorXHotspot},${rt.cursorYHotspot}）`
          : "云端光标模式：显示（系统光标）",
      );
    } else {
      logLine("云端光标模式：隐藏（键鼠操作游戏画面）");
    }
  }
  refreshStageStatus(rt);
}

function handleServerData(rt, data) {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    data.arrayBuffer()
      .then((buffer) => {
        if (isRuntimeActive(rt)) handleServerData(rt, buffer);
      })
      .catch((err) => {
        if (isRuntimeActive(rt)) logLine(`读取服务器消息失败：${err?.message || err}`);
      });
    return;
  }
  if (typeof data === "string") {
    if (data.length <= 4096) handleGameMessageText(rt, data);
    else if (!rt.rawFallbackLogged) {
      rt.rawFallbackLogged = true;
      logLine(`收到较长的服务器文本消息（${data.length} 字符，内容省略）`);
    }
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
    rt.rawFallbackCount = (Number(rt.rawFallbackCount) || 0) + 1;
    if (!rt.rawFallbackLogged) {
      rt.rawFallbackLogged = true;
      logLine(
        `收到非 SimpleCmd 格式的游戏数据（${bytes.length} bytes），按官方流程作为未封装游戏消息处理（解析信息：${String(err?.message || err).slice(0, 80)}）`,
      );
    }
    handleRawGameDataBytes(rt, bytes);
    return;
  }
  const result = interpretServerCommand(msg);
  switch (result.action) {
    case "packedData":
      rt.protoVersionCount = (Number(rt.protoVersionCount) || 0) + 1;
      if (rt.packedDataSent) {
        if (!rt.repeatedProtoVersionLogged) {
          rt.repeatedProtoVersionLogged = true;
          logLine(
            `云端再次下发 protoVersion（第 ${rt.protoVersionCount} 次），PackedData 已发送，本版暂不重复发送`,
          );
        }
        break;
      }
      logLine("收到云端 protoVersion，正在按官方流程发送 LocalIm / ChannelType / PackedData（SDPInfo）");
      sendPackedDataResponse(rt);
      break;
    case "cursor":
      handleCursorCommand(rt, result);
      break;
    case "no_input_notify":
      rt.noInputNotifyCount = (Number(rt.noInputNotifyCount) || 0) + 1;
      rt.noInputNotifyRet = true;
      if (!rt.noInputNotifyLogged) {
        rt.noInputNotifyLogged = true;
        logLine(
          `云端提示长时间无输入（NoInputNotify time=${result.noInputTime || "?"} total=${result.noInputTotal || "?"}）；下次输入将自动恢复`,
        );
      }
      break;
    case "bitrate_change": {
      // Official messageDetail BitrateChange: e[1]=bitrate, e[3]=codecType,
      // e[4]=resolution "WxH". Track and log it so a live quality switch is
      // observable end-to-end (no automatic codec reconnect in this build).
      const bitrate = Number.isFinite(result.bitrate) ? result.bitrate : null;
      rt.lastServerBitrate = bitrate;
      rt.lastServerCodecType = result.codecType || "";
      rt.lastServerResolution = result.resolution || "";
      const codecText = result.codecType || "未给出";
      const resolutionText = result.resolution || "未给出";
      const key = `${bitrate ?? ""}:${codecText}:${resolutionText}`;
      if (rt.lastBitrateChangeKey !== key) {
        rt.lastBitrateChangeKey = key;
        logLine(
          `云端码率反馈 BitrateChange：bitrate=${bitrate === null ? "未给出" : `${bitrate} kbps`}，` +
            `codecType=${codecText}，分辨率=${resolutionText}`,
        );
      }
      const expectedCodec = String(rt.options?.codecType ?? "");
      if (
        result.codecType &&
        expectedCodec &&
        result.codecType !== expectedCodec &&
        !rt.codecMismatchLogged
      ) {
        rt.codecMismatchLogged = true;
        logLine(
          `云端 BitrateChange codecType=${result.codecType} 与请求的 ${expectedCodec} 不一致` +
            "（本版仅记录，不自动重连切换编码）",
        );
      }
      break;
    }
    case "server_note": {
      const key = `${result.cmd}:${result.detail || ""}`;
      if (!rt.serverNoteSeen.has(key)) {
        rt.serverNoteSeen.add(key);
        logLine(`云端通知 ${result.cmd}${result.detail ? `：${result.detail}` : ""}`);
      }
      break;
    }
    case "pipe_state": {
      if (result.pipeState === 1) {
        if (markHostMessageOnce(rt, "pipe:1")) {
          logLine("云端通道就绪（PipeState=1），正在按官方流程发送预登录与分辨率");
        }
        queueLoginBridgeReply(rt, "prelaunch");
        sendGameResolutionSetting(rt, "pipe");
      } else {
        const shown = Number.isFinite(result.pipeState) ? result.pipeState : "非数字";
        if (markHostMessageOnce(rt, `pipe:${shown}`)) {
          logLine(`云端通道状态 PipeState=${shown}（本实验版不处理）`);
        }
      }
      break;
    }
    case "client_resolution": {
      const [wText = "", hText = ""] = String(result.value || "").split("x");
      const width = Number(wText);
      const height = Number(hText);
      const screenResolution =
        Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
          ? { width, height }
          : null;
      if (markHostMessageOnce(rt, "client_resolution")) {
        logLine(
          `云端请求客户端分辨率（SendResolutionByClient=${
            screenResolution ? `${screenResolution.width}×${screenResolution.height}` : "未给出"
          }），按启动器设置的分辨率回复预登录`,
        );
      }
      queueLoginBridgeReply(rt, "prelaunch");
      break;
    }
    case "game_state":
      if (markHostMessageOnce(rt, "game_state")) {
        logLine("云端下发 GameState（预开信息，按官方页面逻辑仅忽略）");
      }
      break;
    case "ignore":
      break;
    case "confirm": {
      handleBusinessData(rt, msg);
      let confirmBytes;
      try {
        confirmBytes = buildBusinessDataConfirmCmdBytes(result.arg);
      } catch {
        break;
      }
      if (sendDcBytes(rt, confirmBytes)) {
        const count = (Number(rt.confirmAckLogCount) || 0) + 1;
        rt.confirmAckLogCount = count;
        if (count <= 5) logLine("已回复业务数据确认 (BusinessDataConfirm)");
      }
      break;
    }
    case "confirm_ack": {
      const removed = removePendingGameData(rt, result.index);
      if (removed) {
        logLine(
          `云端已确认游戏应用数据（key=${removed.label}，index=${removed.index}；待确认剩余 ${rt.pendingGameData.size}）`,
        );
      } else if (!rt.confirmAckUnmatchedLogged) {
        rt.confirmAckUnmatchedLogged = true;
        logLine("收到云端业务数据确认 (BusinessDataConfirm ack)，但未找到待确认应用数据");
      }
      break;
    }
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
      if (!rt.heartbeatAckLogged) {
        rt.heartbeatAckLogged = true;
        logLine("已收到云端心跳响应（回测延时）");
      }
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
      if (msg.cmd) {
        const key = String(msg.cmd).slice(0, 100);
        if (!rt.unknownCmdSeen.has(key)) {
          rt.unknownCmdSeen.add(key);
          logLine(`未处理的云端命令：${key}`);
        }
      }
      break;
  }
}

function setupDataChannel(rt, dc) {
  dc.onopen = () => {
    if (!isRuntimeActive(rt)) return;
    rt.dcOpen = true;
    logLine("本机数据通道 welink 已打开");
    startHeartbeatLoop(rt);
    maybeStartReadyLoop(rt);
    if (rt.videoPlaying) {
      maybeSendFirstFrameSetup(rt, "dc-open");
    }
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

// Official browser flow (a.$T === false) sends READY/heartbeats/inputs on its
// own "welink" DataChannel, but receives cloud commands (protoVersion, progress,
// game data) on the DataChannel created by the GS via pc.ondatachannel.
// Missing this remote channel meant protoVersion/PackedData never ran and the
// cloud never started sending media. Bind and decode it here.
function setupRemoteDataChannel(rt, channel) {
  if (!channel) return;
  rt.remoteDc = channel;
  try {
    channel.binaryType = "arraybuffer";
  } catch {
    // Blob fallback is handled in handleServerData
  }
  const label = String(channel.label || "welink").slice(0, 40);
  channel.onopen = () => {
    if (!isRuntimeActive(rt)) return;
    logLine(`云端数据通道 ${label} 已打开（接收云端指令）`);
    refreshStageStatus(rt);
  };
  channel.onclose = () => {
    if (!isRuntimeActive(rt) || rt.remoteDc !== channel) return;
    logLine(`云端数据通道 ${label} 已关闭`);
  };
  channel.onerror = (event) => {
    if (!isRuntimeActive(rt)) return;
    logLine(
      `云端数据通道错误：${String(event?.error?.message || event?.message || "未知错误").slice(0, 180)}`,
    );
  };
  channel.onmessage = (event) => {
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

function mediaNote(rt, key, text) {
  if (!rt) return;
  if (!(rt.mediaNotes instanceof Set)) rt.mediaNotes = new Set();
  if (rt.mediaNotes.has(key)) return;
  rt.mediaNotes.add(key);
  logLine(text);
}

function rtcStatusPlain(rt) {
  if (!rt || !rt.pc) return "pc=unavailable";
  const pc = rt.pc;
  return (
    `conn=${pc.connectionState || "?"} ice=${pc.iceConnectionState || "?"} ` +
    `gather=${pc.iceGatheringState || "?"} sig=${pc.signalingState || "?"} ` +
    `dc=${rt.dc?.readyState || "none"} remoteDc=${rt.remoteDc?.readyState || "none"} localCand=${rt.localCandidateCount || 0} ` +
    `input=direct cursor=${rt.cursorStatus || "unknown"} localIm=${rt.localImSent ? "yes" : "no"} ` +
    `channelType=${rt.channelTypeSent ? "yes" : "no"} intercept=${rt.interceptAppSent ? "yes" : "no"} ` +
    `preopen=${rt.isPreopen || 0} loginReply=${rt.cloudLoginReplyLogged || rt.prelaunchReplyLogged ? "yes" : "no"} ` +
    `firstFrame=${rt.firstFrameSettingsSent ? "yes" : "no"} pendingGameData=${rt.pendingGameData?.size || 0}`
  );
}

function describeReceiverCodecs(kind) {
  try {
    const caps = window.RTCRtpReceiver?.getCapabilities?.(kind);
    const codecs = Array.isArray(caps?.codecs) ? caps.codecs : [];
    const names = [];
    for (const codec of codecs) {
      const mime = String(codec.mimeType || "")
        .replace(/^(video|audio)\//i, "")
        .toLowerCase();
      if (!mime) continue;
      let label = mime;
      if (mime === "h264") label = "H264";
      else if (mime === "h265" || mime === "hevc") label = "H265";
      else if (mime === "opus") label = "opus";
      else if (mime === "vp8") label = "VP8";
      else if (mime === "vp9") label = "VP9";
      else if (mime === "av1") label = "AV1";
      if (!names.includes(label)) names.push(label);
    }
    return names.slice(0, 12).join("/") || "none";
  } catch {
    return "unknown";
  }
}

function logRtcSnapshot(rt, label) {
  if (!isRuntimeActive(rt)) return;
  const trackText =
    `videoTrack=${rt.videoTrack ? `${rt.videoTrack.readyState || "?"}/${rt.videoTrack.muted ? "muted" : "unmuted"}` : "none"} ` +
    `audioTrack=${rt.audioTrack ? `${rt.audioTrack.readyState || "?"}/${rt.audioTrack.muted ? "muted" : "unmuted"}` : "none"}`;
  logLine(`${label}：${rtcStatusPlain(rt)} ${trackText}`);
}

function logRtcStats(rt, label) {
  if (!isRuntimeActive(rt) || !rt.pc) return Promise.resolve(null);
  let request;
  try {
    request = rt.pc.getStats();
  } catch (err) {
    logLine(`${label} 获取失败：${err?.message || err}`);
    return Promise.resolve(null);
  }
  return Promise.resolve(request)
    .then((report) => {
      if (!isRuntimeActive(rt)) return null;
      let summary;
      try {
        summary = summarizeStats(report);
        rt.lastStats = summary;
        rt.lastStatsAt = Date.now();
        logLine(`${label}：${formatStatsSummary(summary)}`);
      } catch (err) {
        logLine(`${label} 解析失败：${err?.message || err}`);
        return null;
      }
      return summary;
    })
    .catch((err) => {
      if (isRuntimeActive(rt)) logLine(`${label} 获取失败：${err?.message || err}`);
      return null;
    });
}

function transportConnectedFromStats(stats) {
  const transports = Array.isArray(stats?.transports) ? stats.transports : [];
  return transports.some((t) => t.iceState === "connected" && t.dtlsState === "connected");
}

function streamStallHint(rt) {
  if (!rt) return "连接状态未知";
  if (!rt.videoTrack) {
    return "尚未收到远端视频轨道（answer 可能未接受 video m-line、编码不兼容，或远端协商未完成）";
  }
  const stats = rt.lastStats;
  const video = stats?.inbound?.video;
  const pairs = stats?.candidatePairs;
  if (pairs && pairs.total > 0 && pairs.succeeded === 0) {
    return "ICE 尚无成功的候选对（本机到 GS 的 UDP 可能被网络/防火墙阻断，或 GS 未返回可用候选）";
  }
  if (!video) {
    if (transportConnectedFromStats(stats)) {
      if (!rt.packedDataSent) {
        return "ICE/DTLS/数据通道已连接，但尚未完成 protoVersion → PackedData 握手（云端可能未下发 protoVersion 或未在云端数据通道收到）";
      }
      return "ICE/DTLS/数据通道已连接且已发送 PackedData，但云端尚未下发视频/音频 RTP（云端可能仍在准备游戏或未接受 SDPInfo）";
    }
    return "已收到视频轨道，但尚未读到视频 RTP 统计（ICE/DTLS 可能未完成或统计尚未生成）";
  }
  if (video.packetsReceived === 0) {
    return "视频轨道已建立但尚未收到 RTP 包（DTLS/SRTP 未完成或云端未下发视频）";
  }
  if (video.framesDecoded === 0) {
    return "已收到视频 RTP 包但没有解码出帧（H264 profile/解码器或 SRTP 密钥可能不匹配）";
  }
  if (!rt.videoPlaying) {
    return "已解码出视频帧但 <video> 元素未进入播放状态（可能自动播放被拦截或媒体元素错误）";
  }
  return `当前视频尚未显示（${rtcStatusPlain(rt)}）`;
}

function scheduleStreamDiagnostics(rt) {
  if (!rt || (Array.isArray(rt.diagTimers) && rt.diagTimers.length > 0)) return;
  rt.diagTimers = [];
  for (const delay of STREAM_DIAG_DELAYS_MS) {
    const seconds = Math.round(delay / 1000);
    const timer = setTimeout(() => {
      if (!isRuntimeActive(rt)) return;
      rt.diagTimers = rt.diagTimers.filter((t) => t !== timer);
      logRtcStats(rt, `等待统计 +${seconds}s`).then(() => {
        if (!isRuntimeActive(rt) || rt.videoPlaying || state.gamePhase !== "streaming") return;
        logRtcSnapshot(rt, `等待状态 +${seconds}s`);
        const hint = streamStallHint(rt);
        if (delay >= 12000) {
          logLine(`等待游戏画面超过 ${seconds} 秒：${hint}`);
          updateStreamingWaitingOverlay(
            "仍在等待游戏画面",
            `${hint}\n已等待 ${seconds} 秒；可点「查看运行日志」，日志同时保存在 data\\logs\\app.log`,
          );
        }
      });
    }, delay);
    rt.diagTimers.push(timer);
  }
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
        logLine(`信令已连接 GS，已发送 offer（${rtcStatusPlain(rt)}）`);
        showStageOverlay("正在等待服务器应答", "已发送 WebRTC offer，等待服务器返回 answer...", {
          spinner: true,
          cancelLabel: "取消连接",
        });
        return;
      }
      if (msg.answer && msg.answer.sdp) {
        const rawAnswer = String(msg.answer.sdp);
        logLine(`收到服务器 answer（${rawAnswer.length} bytes）`);
        let answerSdp;
        try {
          logLine(`answer(原始)：${formatSdpSummary(rawAnswer, { role: "answer(raw)" })}`);
          answerSdp = rewriteAnswerCandidatesBrowser(rawAnswer, target.ip, target.port);
          logLine(`answer(改写后)：${formatSdpSummary(answerSdp, { role: "answer" })}`);
        } catch (err) {
          logLine(`处理服务器 answer 失败：${String(err?.message || err).slice(0, 200)}`);
          finish(reject, new Error(`处理服务器 answer 失败：${err?.message || err}`));
          return;
        }
        finish(resolve, { type: msg.answer.type || "answer", sdp: answerSdp });
        return;
      }
      logLine(
        `收到信令消息：code=${String(msg.code ?? "?")} type=${String(msg.type || "").slice(0, 32)} keys=${Object.keys(msg).slice(0, 8).join(",")}`,
      );
    };
  });
}

function playMediaElement(el, kind, rt) {
  const active = rt || runtime;
  try {
    const promise = el.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch((err) => {
        if (!active || active.closed) return;
        const reason = String(err?.name || err?.message || err).slice(0, 80);
        mediaNote(
          active,
          `play-error:${kind}:${reason}`,
          `${kind}自动播放失败（${reason}）：${String(err?.message || err).slice(0, 180)}`,
        );
        if (kind === "视频" && !el.muted) {
          el.muted = true;
          try {
            const retry = el.play();
            if (retry && typeof retry.catch === "function") retry.catch(() => {});
          } catch {
            // ignore retry failure; error already logged
          }
        }
      });
    }
  } catch (err) {
    if (active && !active.closed) {
      mediaNote(active, `play-throw:${kind}`, `${kind}播放异常：${err?.message || err}`);
    }
  }
}

async function connectBrowserStream(startResult, options) {
  const sdkData = startResult.sdkData;
  const target = startResult.target;
  if (!sdkData || typeof sdkData !== "object") throw new Error("启动结果缺少 sdkData");
  if (!target?.ip || !target?.port) throw new Error("启动结果缺少游戏服务器地址");
  const serverLabel =
    startResult.serverLabel ||
    formatServerLabel({ region: startResult.primaryRegion, source: target.source });

  const rt = createRuntime(options, sdkData, target, serverLabel);
  runtime = rt;
  state.gamePhase = "connecting";
  renderPanels();
  showStageOverlay(
    "正在连接游戏服务器",
    `${serverLabel}，正在建立 WebRTC 连接...`,
    { spinner: true, cancelLabel: "停止并关闭" },
  );
  reportGameStatus("connecting", `正在连接游戏服务器（${serverLabel}）`);
  refreshStageStatus(rt);
  logLine(
    `云端已下发，目标服务器：${serverLabel}；` +
      `接收能力 video=${describeReceiverCodecs("video")} audio=${describeReceiverCodecs("audio")}`,
  );
  setStatus("正在连接游戏服务器...", "busy");

  const pc = new RTCPeerConnection();
  rt.pc = pc;

  pc.ontrack = (event) => {
    if (!isRuntimeActive(rt)) return;
    const track = event.track;
    const name =
      track.kind === "video" ? "视频" : track.kind === "audio" ? "音频" : String(track.kind || "未知");
    logLine(`收到远端${name}轨道（muted=${Boolean(track.muted)}，readyState=${track.readyState || "?"}）`);
    try {
      track.addEventListener("mute", () => {
        if (isRuntimeActive(rt)) {
          mediaNote(rt, `track-mute-${track.kind}`, `远端${name}轨道暂无数据/静音 (mute)`);
        }
      });
      track.addEventListener("unmute", () => {
        if (isRuntimeActive(rt)) {
          mediaNote(rt, `track-unmute-${track.kind}`, `远端${name}轨道恢复 (unmute)`);
        }
      });
      track.addEventListener("ended", () => {
        if (isRuntimeActive(rt)) {
          mediaNote(rt, `track-ended-${track.kind}`, `远端${name}轨道已结束 (ended)`);
          refreshStageStatus(rt);
        }
      });
    } catch {
      // ignore track event listener errors
    }
    if (track.kind === "video") {
      rt.videoTrack = track;
      // Fresh stream per track and muted video so autoplay is not blocked;
      // game sound comes from the separate <audio> element.
      const stream = new MediaStream([track]);
      ui.gameVideo.muted = true;
      ui.gameVideo.srcObject = stream;
      playMediaElement(ui.gameVideo, "视频", rt);
    } else if (track.kind === "audio") {
      rt.audioTrack = track;
      const stream = new MediaStream([track]);
      ui.gameAudio.srcObject = stream;
      playMediaElement(ui.gameAudio, "音频", rt);
    }
    logRtcSnapshot(rt, `收到${name}轨道后状态`);
    refreshStageStatus(rt);
  };

  pc.onconnectionstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    const value = pc.connectionState;
    logLine(`WebRTC 连接状态：${value}（${rtcStatusPlain(rt)}）`);
    if (value === "failed") {
      logRtcStats(rt, "连接失败前统计").finally(() => {
        if (isRuntimeActive(rt)) handleRuntimeLost(rt, "WebRTC 连接失败，游戏连接中断");
      });
    } else if (value === "disconnected") {
      updateStreamingWaitingOverlay("连接暂时中断", "WebRTC 连接暂时中断，正在等待恢复...");
    }
    refreshStageStatus(rt);
  };

  pc.oniceconnectionstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    const value = pc.iceConnectionState;
    logLine(`ICE 连接状态：${value}（${rtcStatusPlain(rt)}）`);
    if (value === "failed") {
      logRtcStats(rt, "ICE 失败前统计").finally(() => {
        if (isRuntimeActive(rt)) handleRuntimeLost(rt, "ICE 连接失败，游戏连接中断");
      });
    }
    refreshStageStatus(rt);
  };

  pc.onicecandidate = (event) => {
    if (!isRuntimeActive(rt)) return;
    if (event.candidate) {
      rt.localCandidateCount += 1;
      if (rt.localCandidateCount <= 6) {
        logLine(
          `本机 ICE 候选 #${rt.localCandidateCount}：${event.candidate.type || "?"}/${event.candidate.protocol || "?"}（按官方流程不写入 offer）`,
        );
      }
      return;
    }
    logLine(`本机 ICE 候选收集完成（共 ${rt.localCandidateCount} 个，按官方流程不追加到 offer）`);
  };

  pc.onicecandidateerror = (event) => {
    if (!isRuntimeActive(rt)) return;
    mediaNote(
      rt,
      `ice-cand-error-${event?.errorCode ?? "?"}`,
      `ICE 候选收集错误 code=${event?.errorCode ?? "?"}（地址信息已省略）`,
    );
  };

  pc.onicegatheringstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    logLine(`ICE 收集状态：${pc.iceGatheringState || "?"}`);
  };

  pc.onsignalingstatechange = () => {
    if (!isRuntimeActive(rt)) return;
    logLine(`信令状态：${pc.signalingState || "?"}`);
  };

  const dc = pc.createDataChannel("welink");
  rt.dc = dc;
  dc.binaryType = "arraybuffer";
  setupDataChannel(rt, dc);
  // GS creates its own "welink" DataChannel for cloud -> client commands.
  pc.ondatachannel = (event) => {
    if (!isRuntimeActive(rt)) return;
    setupRemoteDataChannel(rt, event.channel);
  };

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
  let prepared;
  try {
    prepared = prepareOfferSdps(offer.sdp, {
      arm,
      supportsFec,
      codecType: options.codecType,
    });
  } catch (err) {
    throw new Error(`改写 WebRTC offer 失败：${err?.message || err}`);
  }
  logLine(`本机原始 offer：${formatSdpSummary(offer.sdp, { role: "offer(raw)" })}`);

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

  const sendSdp = localPrepared ? prepared.sendSdp : String(offer.sdp || "");
  if (localPrepared && prepared.stripped) {
    logLine("已从发往信令的 offer 中移除 H265 描述");
  }
  // Align with the official DISPATCH signaling flow: send the offer right
  // after setLocalDescription, without waiting for ICE gathering and without
  // appending local candidates to the SDP.
  logLine(
    `offer 已准备（${sendSdp.length} bytes，localApplied=${localPrepared}）：${formatSdpSummary(sendSdp, { role: "offer" })}`,
  );
  logRtcSnapshot(rt, "发送 offer 前状态");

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
    logLine(`setRemoteDescription 失败：${String(err?.message || err).slice(0, 240)}`);
    throw new Error(`设置远端 SDP 失败：${err?.message || err}`);
  }
  if (!isRuntimeActive(rt)) throw cancelledError();

  rt.remoteSet = true;
  state.gamePhase = "streaming";
  setStatus("已进入游戏会话，等待画面...", "busy");
  reportGameStatus("streaming", "已进入游戏会话，正在等待画面...");
  renderPanels();
  if (!rt.videoPlaying) {
    showStageOverlay("等待游戏画面", "WebRTC 握手已完成，正在等待视频流到达...", {
      spinner: true,
      cancelLabel: null,
    });
  } else {
    hideStageOverlay();
  }
  logLine(`WebRTC 远端描述已应用：${rtcStatusPlain(rt)}`);
  logRtcStats(rt, "远端描述应用后统计");
  scheduleStreamDiagnostics(rt);
  maybeStartReadyLoop(rt);
  refreshStageStatus(rt);
}

// ---------------------------------------------------------------------------
// Start / stop actions
// ---------------------------------------------------------------------------

const LAUNCH_PROGRESS_TITLES = {
  wallet: "正在查询可用时长",
  speed: "正在测速并选择区服",
  dispatch: "正在申请云端启动",
  queue: "正在排队等待",
  waiting: "正在等待云端就绪",
  ready: "正在打开独立游戏窗口",
  cancelled: "正在取消启动",
};

function updateLauncherProgress(title, message) {
  if (isGameRole) return;
  if (ui.launcherProgressTitle && title) {
    ui.launcherProgressTitle.textContent = sanitizeServerAddressText(String(title).slice(0, 120));
  }
  if (ui.launcherProgressMessage) {
    ui.launcherProgressMessage.textContent = sanitizeServerAddressText(
      String(message ?? "").slice(0, 300),
    );
  }
}

function returnToLauncherIdle(message) {
  state.gamePhase = "idle";
  state.currentOptions = null;
  state.gameRunning = false;
  state.gameStopping = false;
  state.gameStatusText = "";
  renderPanels();
  updateStartButton();
  renderWallet();
  setStatus("就绪", "ok");
  if (message) logLine(message);
}

function failLauncherStart(message) {
  state.gamePhase = "idle";
  state.currentOptions = null;
  state.gameRunning = false;
  state.gameStopping = false;
  state.gameStatusText = "";
  renderPanels();
  updateStartButton();
  renderWallet();
  setStatus("启动失败", "error");
  showError(message);
  logLine(`[错误] ${message}`);
}

async function handleStartGame() {
  if (!api || isGameRole) return;
  if (state.gamePhase !== "idle" || state.gameRunning || state.gameStopping || !state.session?.found) return;
  clearError();
  const options = readSettings();
  saveSettings();
  const attempt = ++startAttempt;
  state.currentOptions = options;
  state.gamePhase = "starting";
  state.gameRunning = false;
  state.gameStopping = false;
  state.gameStatusText = "正在启动云游戏...";
  renderPanels();
  updateStartButton();
  updateLauncherProgress("正在启动云游戏", "正在登录云端并申请启动...");
  setStatus("正在启动云游戏...", "busy");
  logLine(
    `[启动] 开始启动：${options.width}×${options.height} @${options.fps}FPS，码率档位 ${options.bitrateGear}，扣费方式 ${options.payType}，区服策略 ${options.regionModel}`,
  );

  let res;
  try {
    res = await api.startGame({ options });
  } catch (err) {
    if (attempt === startAttempt && state.gamePhase === "starting") {
      failLauncherStart(`启动请求失败：${err?.message || err}`);
    }
    return;
  }
  if (attempt !== startAttempt || state.gamePhase !== "starting") return;
  if (!res?.ok) {
    const err = res?.error;
    if (err?.kind === "aborted") {
      returnToLauncherIdle("启动已取消");
    } else {
      failLauncherStart(`启动失败：${errorText(err)}`);
    }
    return;
  }

  // Main opened the dedicated game window; the launcher does not own the
  // WebRTC stream anymore. It only tracks the window and receives status.
  const winInfo = res.gameWindow || {};
  const videoWidth = winInfo.videoWidth || winInfo.contentWidth;
  const videoHeight = winInfo.videoHeight;
  const toolbarHeight = winInfo.toolbarHeight ?? 48;
  const layoutText =
    winInfo.contentWidth && videoHeight
      ? `画面 ${videoWidth}×${videoHeight} DIP（启动器分辨率 ${winInfo.targetWidth}×${winInfo.targetHeight}${
          winInfo.clamped ? "，受屏幕可用区域限制已等比缩小" : ""
        }）+ 底栏 ${toolbarHeight}px（不计入分辨率）`
      : "独立窗口";
  state.gamePhase = "idle";
  state.currentOptions = null;
  state.gameRunning = true;
  state.gameStopping = false;
  state.gameWindow = winInfo;
  state.gameStatusText = `游戏窗口已打开：${layoutText}`;
  updateLauncherProgress("游戏窗口已打开", state.gameStatusText);
  renderPanels();
  updateStartButton();
  setStatus("游戏运行中（独立窗口）", "ok");
  logLine(
    `[启动] 已打开独立游戏窗口：${layoutText}；默认将鼠标居中锁定在游戏画面内（Win+Shift 释放/重新锁定），Esc/Alt 将原样发送给游戏`,
  );
}

async function handleCancelStart() {
  if (!api || isGameRole || state.gamePhase !== "starting") return;
  if (ui.btnCancelStart) ui.btnCancelStart.disabled = true;
  logLine("[启动] 正在取消启动...");
  updateLauncherProgress("正在取消启动", "正在通知云端取消排队/启动...");
  try {
    await api.cancelStart();
  } catch {
    // main promise will also resolve; ignore invoke error
  }
  setTimeout(() => {
    if (state.gamePhase === "starting") {
      startAttempt += 1;
      returnToLauncherIdle("启动已取消");
    }
  }, 5000);
}

async function requestStopFromLauncher() {
  if (!api || isGameRole || !state.gameRunning || state.gameStopping) return;
  state.gameStopping = true;
  state.gameStatusText = "正在通知游戏窗口停止...";
  updateStartButton();
  setStatus("正在停止游戏...", "busy");
  logLine("[启动] 正在请求独立游戏窗口停止游戏...");
  let res;
  try {
    res = await api.requestStopGame({ reason: "已从启动器停止游戏" });
  } catch (err) {
    state.gameStopping = false;
    state.gameStatusText = "停止请求发送失败";
    updateStartButton();
    setStatus("停止失败", "error");
    showError(`请求停止游戏失败：${err?.message || err}`);
    return;
  }
  if (res && res.ok === false) {
    state.gameStopping = false;
    state.gameStatusText = "停止请求失败";
    updateStartButton();
    setStatus("停止失败", "error");
    showError(`请求停止游戏失败：${errorText(res.error)}`);
    return;
  }
  setTimeout(() => {
    if (state.gameRunning && state.gameStopping) {
      state.gameStopping = false;
      state.gameStatusText = "尚未收到游戏窗口关闭，可点击「切换到游戏窗口」手动关闭";
      updateStartButton();
      setStatus("游戏仍在运行", "");
    }
  }, 4000);
}

async function handleFocusGame() {
  if (!api || isGameRole || !state.gameRunning) return;
  try {
    const res = await api.focusGameWindow();
    if (res && res.ok === false) {
      showError(`切换到游戏窗口失败：${errorText(res.error)}`);
    }
  } catch (err) {
    showError(`切换到游戏窗口失败：${err?.message || err}`);
  }
}

function failStart(message) {
  if (!isGameRole) {
    failLauncherStart(message);
    return;
  }
  if (runtime) {
    const rt = runtime;
    closeRuntime(rt, { sendExit: false });
  }
  state.gamePhase = "idle";
  state.currentOptions = null;
  logLine(`[错误] ${message}`);
  exitGameWindow(message, { isError: true });
}

async function stopGame(reason = "已停止游戏") {
  if (!isGameRole) {
    if (state.gamePhase === "starting") await handleCancelStart();
    return;
  }
  if (gameExiting) return;
  if (runtime) {
    const rt = runtime;
    closeRuntime(rt, { sendExit: true });
  }
  exitGameWindow(reason, { isError: false });
}

// ---------------------------------------------------------------------------
// Game input (Welink CtrlMsg protocol; native Win+Shift mouse lock, no Pointer Lock)
// ---------------------------------------------------------------------------

function isStageUiEventTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target === ui.gameVideo) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, [contenteditable='true'], .stage-overlay, .stage-toolbar, .stage-quality, .stage-fps",
    ),
  );
}

function keyIdForEvent(event, rawKeyCode) {
  return event.code || (rawKeyCode ? `key:${rawKeyCode}` : "");
}

function modifierKeyId(event) {
  return normalizeChordModifierKey(event);
}

function chordModifiersHeld() {
  return isMouseLockChordHeld(heldModifierKeys);
}

function onKeyDown(event) {
  if (isGameRole) {
    const modId = modifierKeyId(event);
    if (modId) {
      heldModifierKeys.add(modId);
      if (chordModifiersHeld()) {
        event.preventDefault();
        event.stopPropagation();
        if (!mouseLockChordActive) {
          mouseLockChordActive = true;
          toggleMouseLockFromChord();
        }
        return;
      }
    }
    if (mouseLockChordActive) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  // F11 is the only host shortcut, and only in the game window. Esc (in-game
  // menu) and Alt (in-game show-cursor) are never intercepted; they fall
  // through to the normal CtrlMsg key path below and are sent to the game.
  // Win+Shift is the mouse-lock toggle handled above on keydown; Ctrl and
  // single Alt pass through normally so in-game shortcuts do not conflict.
  if (isGameRole && event.key === "F11") {
    event.preventDefault();
    toggleFullscreen();
    return;
  }
  const rt = runtime;
  if (!rt || rt.closed || !canSendGameInput(rt)) return;
  if (isEditableTarget(event.target) || isStageUiEventTarget(event.target)) return;
  const rawKeyCode = resolveKeyCode(event);
  const action = normalizeModifierKeyCode(rawKeyCode, event.code);
  if (!action) return;
  event.preventDefault();
  if (event.repeat) return;
  const id = keyIdForEvent(event, rawKeyCode);
  if (!id || rt.pressedKeys.has(id)) return;
  if (sendInputEntries(rt, [keyboardEntry(action, INPUT_STATE.DOWN)], "keyDown")) {
    rt.pressedKeys.set(id, action);
  }
}

function onKeyUp(event) {
  if (isGameRole) {
    const modId = modifierKeyId(event);
    if (modId) {
      heldModifierKeys.delete(modId);
      if (mouseLockChordActive) {
        event.preventDefault();
        event.stopPropagation();
        if (!chordModifiersHeld()) mouseLockChordActive = false;
        return;
      }
    }
    if (mouseLockChordActive) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  if (isGameRole && event.key === "F11") return;
  const rt = runtime;
  if (!rt || rt.closed) return;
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
  if (rt.dc && rt.dc.readyState === "open") {
    if (sendInputEntries(rt, [keyboardEntry(stored, INPUT_STATE.UP)], "keyUp")) {
      event.preventDefault();
    }
  }
}

function schedulePendingMouseMove(rt) {
  if (!rt || rt.closed || rt.mouseRaf) return;
  rt.mouseRaf = requestAnimationFrame(() => {
    rt.mouseRaf = 0;
    const pending = rt.pendingMouse;
    rt.pendingMouse = null;
    if (!pending || !isRuntimeActive(rt) || !canSendGameInput(rt)) return;
    sendInputEntries(
      rt,
      [
        mouseMoveEntry({
          cursorX: pending.cursorX,
          cursorY: pending.cursorY,
          mouseX: pending.mouseX,
          mouseY: pending.mouseY,
        }),
      ],
      "mouseMove",
    );
  });
}

function handleRawMouseDelta(payload) {
  const rt = runtime;
  if (!rt || rt.closed || !isRelativeMouseMode(rt) || !canSendGameInput(rt)) return;
  const dx = Math.trunc(Number(payload?.dx) || 0);
  const dy = Math.trunc(Number(payload?.dy) || 0);
  if (dx === 0 && dy === 0) return;
  const rect = getGameVideoContentRect();
  const size = getGameVideoResolution(rt);
  const next = updateLockedMouseState(rt.mouseState, {
    gameWidth: size.width,
    gameHeight: size.height,
    rectWidth: rect.width,
    rectHeight: rect.height,
    dx,
    dy,
  });
  rt.mouseState = next;
  rt.pendingMouse = next;
  schedulePendingMouseMove(rt);
}

function onMouseMove(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canSendGameInput(rt)) return;
  if (event.target !== ui.gameVideo) return;
  if (isRelativeMouseMode(rt)) return;
  const next = updateMouseFromEvent(rt, event);
  rt.pendingMouse = next;
  schedulePendingMouseMove(rt);
}

function onMouseDown(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canSendGameInput(rt)) return;
  if (!isRelativeMouseMode(rt)) updateMouseFromEvent(rt, event);
  const entry = makeMouseButtonEntry(rt, event.button, INPUT_STATE.DOWN);
  if (!entry) return;
  event.preventDefault();
  if (document.activeElement instanceof HTMLElement) {
    try {
      document.activeElement.blur();
    } catch {
      // ignore
    }
  }
  if (sendInputEntries(rt, [entry], "mouseDown")) rt.pressedButtons.add(event.button);
}

function onMouseUp(event) {
  const rt = runtime;
  if (!rt || rt.closed) return;
  const button = event.button;
  if (!rt.pressedButtons.has(button)) return;
  rt.pressedButtons.delete(button);
  if (!isRelativeMouseMode(rt) && event.target === ui.gameVideo) {
    updateMouseFromEvent(rt, event);
  }
  const entry = makeMouseButtonEntry(rt, button, INPUT_STATE.UP);
  if (entry && rt.dc && rt.dc.readyState === "open") {
    if (sendInputEntries(rt, [entry], "mouseUp")) event.preventDefault();
  }
}

function onMouseWheel(event) {
  const rt = runtime;
  if (!rt || rt.closed || !canSendGameInput(rt)) return;
  if (!isRelativeMouseMode(rt)) updateMouseFromEvent(rt, event);
  event.preventDefault();
  const value = normalizeWheelValue(event);
  if (!value) return;
  const ms = rt.mouseState;
  sendInputEntries(
    rt,
    [
      mouseWheelEntry({
        cursorX: ms.cursorX,
        cursorY: ms.cursorY,
        mouseX: ms.mouseX,
        mouseY: ms.mouseY,
        value,
      }),
    ],
    "mouseWheel",
  );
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
  if (event.type !== "progress") return;
  if (isGameRole) return;
  if (event.phase === "wallet" && event.wallet) {
    state.wallet = event.wallet;
    state.walletErrorText = "";
    renderWallet();
  }
  if (event.phase === "cancelled") {
    if (state.gamePhase === "starting") {
      startAttempt += 1;
      returnToLauncherIdle("启动已取消");
    }
    return;
  }
  if (state.gamePhase !== "starting") return;
  if (event.phase === "dispatch" && event.providerType !== undefined && event.providerType !== null) {
    logLine(`云端下发通道 providerType=${event.providerType}`);
  }
  const title = LAUNCH_PROGRESS_TITLES[event.phase] || "正在启动云游戏";
  updateLauncherProgress(title, event.message || "正在启动...");
  if (event.message) {
    state.gameStatusText = String(event.message);
    setStatus(String(event.message), "busy");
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
  ui.btnCancelStart.addEventListener("click", handleCancelStart);
  ui.btnFocusGame.addEventListener("click", handleFocusGame);
  ui.btnStopLauncherGame.addEventListener("click", requestStopFromLauncher);
  if (ui.btnStageFullscreen) ui.btnStageFullscreen.addEventListener("click", toggleFullscreen);
  ui.btnStopGame.addEventListener("click", () => stopGame("已停止游戏"));
  ui.btnCancelConnect.addEventListener("click", () => {
    if (state.gamePhase === "starting") stopGame("已取消启动");
    else stopGame("已停止并关闭");
  });
  ui.btnQualityToggle.addEventListener("click", toggleQualityPanel);
  ui.btnQualityGear1.addEventListener("click", () => selectQualityGear(1));
  ui.btnQualityGear2.addEventListener("click", () => selectQualityGear(2));
  if (ui.btnFpsToggle) ui.btnFpsToggle.addEventListener("click", toggleFpsPanel);
  if (ui.btnFps30) ui.btnFps30.addEventListener("click", () => selectFps(30));
  if (ui.btnFps60) ui.btnFps60.addEventListener("click", () => selectFps(60));
  for (const el of settingsControls()) el.addEventListener("change", saveSettings);

  if (isGameRole) {
    window.addEventListener("resize", scheduleMouseLockRectSync);
    document.addEventListener("fullscreenchange", scheduleMouseLockRectSync);
  }

  ui.gameVideo.muted = true;
  // Mouse confinement is native (main-process helper), not browser Pointer
  // Lock: locked by default, Win+Shift releases/re-locks; Esc/Alt remain normal
  // game keys and F11 is the only local host shortcut.
  ui.gameVideo.addEventListener("playing", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    rt.videoPlaying = true;
    syncMouseStateGameSize(rt);
    hideStageOverlay();
    clearError();
    setStatus("游戏画面已到达", "ok");
    logLine(
      `游戏画面已开始播放（${ui.gameVideo.videoWidth || "?"}×${ui.gameVideo.videoHeight || "?"}，readyState=${ui.gameVideo.readyState}）`,
    );
    reportGameStatus("streaming", "游戏画面已到达");
    maybeSendFirstFrameSetup(rt, "playing");
    scheduleMouseLockRectSync();
    if (!rt.playingStatsLogged) {
      rt.playingStatsLogged = true;
      const timer = setTimeout(() => {
        rt.diagTimers = rt.diagTimers.filter((t) => t !== timer);
        if (isRuntimeActive(rt) && rt.videoPlaying) logRtcStats(rt, "画面播放后统计");
      }, 1500);
      rt.diagTimers.push(timer);
    }
    refreshStageStatus(rt);
  });
  ui.gameVideo.addEventListener("loadedmetadata", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    const w = ui.gameVideo.videoWidth;
    const h = ui.gameVideo.videoHeight;
    const duration = Number.isFinite(ui.gameVideo.duration)
      ? `${ui.gameVideo.duration.toFixed(2)}s`
      : "?";
    syncMouseStateGameSize(rt);
    scheduleMouseLockRectSync();
    mediaNote(rt, `video-meta:${w}x${h}`, `视频元数据：${w}×${h}，时长=${duration}`);
  });
  ui.gameVideo.addEventListener("loadeddata", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    const hasSource = Boolean(
      ui.gameVideo.srcObject && ui.gameVideo.srcObject.active !== false,
    );
    mediaNote(
      rt,
      "video-loadeddata",
      `视频首帧数据已加载（readyState=${ui.gameVideo.readyState}，srcObjectActive=${hasSource}）`,
    );
    if (hasSource) maybeSendFirstFrameSetup(rt, "loadeddata");
  });
  ui.gameVideo.addEventListener("canplay", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(
      rt,
      "video-canplay",
      `视频可播放（readyState=${ui.gameVideo.readyState}，paused=${ui.gameVideo.paused}，muted=${ui.gameVideo.muted}）`,
    );
    if (rt.remoteSet && ui.gameVideo.paused) playMediaElement(ui.gameVideo, "视频", rt);
    maybeSendFirstFrameSetup(rt, "canplay");
  });
  ui.gameVideo.addEventListener("waiting", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(
      rt,
      `video-waiting-${ui.gameVideo.readyState}`,
      `视频缓冲等待（readyState=${ui.gameVideo.readyState}，paused=${ui.gameVideo.paused}）`,
    );
  });
  ui.gameVideo.addEventListener("stalled", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(rt, "video-stalled", "视频读取停滞 (stalled)");
  });
  ui.gameVideo.addEventListener("ended", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(rt, "video-ended", "视频播放已结束 (ended)");
  });
  ui.gameVideo.addEventListener("error", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    const err = ui.gameVideo.error;
    const code = err?.code ?? "?";
    mediaNote(
      rt,
      `video-error-${code}`,
      `视频元素错误：code=${code}${err?.message ? `，${String(err.message).slice(0, 160)}` : ""}`,
    );
  });
  ui.gameVideo.addEventListener("mousedown", onMouseDown);
  ui.gameVideo.addEventListener("mousedown", () => {
    closeQualityPanel();
    closeFpsPanel();
  });
  ui.gameVideo.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.gameVideo.addEventListener("dragstart", (event) => event.preventDefault());
  ui.gameVideo.addEventListener("wheel", onMouseWheel, { passive: false });

  ui.gameAudio.addEventListener("playing", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(rt, "audio-playing", `游戏音频已开始播放（muted=${ui.gameAudio.muted}）`);
  });
  ui.gameAudio.addEventListener("canplay", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(rt, "audio-canplay", `音频可播放（readyState=${ui.gameAudio.readyState}）`);
    if (rt.remoteSet && ui.gameAudio.paused) playMediaElement(ui.gameAudio, "音频", rt);
  });
  ui.gameAudio.addEventListener("waiting", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    mediaNote(rt, `audio-waiting-${ui.gameAudio.readyState}`, "音频缓冲等待");
  });
  ui.gameAudio.addEventListener("error", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    const err = ui.gameAudio.error;
    const code = err?.code ?? "?";
    mediaNote(
      rt,
      `audio-error-${code}`,
      `音频元素错误：code=${code}${err?.message ? `，${String(err.message).slice(0, 160)}` : ""}`,
    );
  });

  ui.videoStage.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.videoStage.addEventListener("auxclick", (event) => event.preventDefault());

  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      resetMouseLockChord();
      if (runtime) releaseAllInputs(runtime);
    }
  });
  window.addEventListener("blur", () => {
    resetMouseLockChord();
    if (runtime) releaseAllInputs(runtime);
  });
  window.addEventListener("beforeunload", () => {
    if (!isGameRole || gameExiting) return;
    gameExiting = true;
    if (runtime) {
      try {
        closeRuntime(runtime, { sendExit: true });
      } catch {
        // ignore teardown errors during unload
      }
    }
    try {
      if (api && typeof api.notifyGameClosed === "function") {
        api.notifyGameClosed({ reason: "游戏窗口已由用户关闭", isError: false });
      }
    } catch {
      // ignore
    }
  });
}

async function smokeWebrtcProbe() {
  const result = {
    hasPc: false,
    dcInitialState: "",
    dcState: "",
    offerH264: false,
    offerOpus: false,
    sendH264: false,
    sendOpus: false,
    sendH265: false,
    stereo: false,
    munged: false,
    stripped: false,
    fecSupported: false,
    receiverVideoHasH264: false,
    receiverAudioHasOpus: false,
    localApplied: false,
    localType: "",
    mungeRejected: false,
    fallbackApplied: false,
    signalingState: "",
    error: null,
  };
  if (typeof RTCPeerConnection !== "function") {
    result.error = "RTCPeerConnection unavailable";
    return result;
  }
  const withTimeout = (promise, ms, label) =>
    Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`${label} timeout`)), ms);
      }),
    ]);
  const receiverHasMime = (kind, pattern) => {
    try {
      const codecs = window.RTCRtpReceiver?.getCapabilities?.(kind)?.codecs;
      return Array.isArray(codecs) && codecs.some((c) => pattern.test(String(c.mimeType || "")));
    } catch {
      return false;
    }
  };
  let pc = null;
  let dc = null;
  try {
    result.hasPc = true;
    result.receiverVideoHasH264 = receiverHasMime("video", /^video\/h264$/i);
    result.receiverAudioHasOpus = receiverHasMime("audio", /^audio\/opus$/i);
    pc = new RTCPeerConnection();
    dc = pc.createDataChannel("welink");
    result.dcInitialState = String(dc.readyState || "");
    pc.addTransceiver("video", { direction: "sendrecv" });
    pc.addTransceiver("audio", { direction: "sendrecv" });
    const offer = await withTimeout(pc.createOffer({ iceRestart: true }), 6000, "createOffer");
    const raw = String(offer?.sdp || "");
    result.offerH264 = /a=rtpmap:\d+\s+H264\//i.test(raw);
    result.offerOpus = /a=rtpmap:\d+\s+opus\//i.test(raw);
    const arm = /arm|aarch64/i.test(String(navigator.userAgent || ""));
    result.fecSupported = detectFecSupport();
    const prepared = prepareOfferSdps(raw, {
      arm,
      supportsFec: result.fecSupported,
      codecType: WELINK.launch.codecType,
    });
    result.munged = Boolean(prepared.munged);
    result.stripped = Boolean(prepared.stripped);
    const local = String(prepared.localSdp || "");
    const send = String(prepared.sendSdp || "");
    result.sendH264 = /a=rtpmap:\d+\s+H264\//i.test(send);
    result.sendOpus = /a=rtpmap:\d+\s+opus\//i.test(send);
    result.sendH265 = /a=rtpmap:\d+\s+H265\//i.test(send);
    result.stereo = /a=fmtp:\d+[^\r\n]*stereo=1/i.test(local);
    try {
      await withTimeout(
        pc.setLocalDescription({ type: offer?.type || "offer", sdp: local }),
        6000,
        "setLocalDescription",
      );
      result.localApplied = true;
    } catch {
      result.mungeRejected = true;
      await withTimeout(pc.setLocalDescription(offer), 6000, "setLocalDescription fallback");
      result.fallbackApplied = true;
    }
    result.localType = String(pc.localDescription?.type || "");
    result.signalingState = String(pc.signalingState || "");
  } catch (err) {
    result.error = String(err?.message || err);
  } finally {
    result.dcState = String(dc?.readyState || "");
    try {
      if (dc) dc.close();
    } catch {
      // ignore probe cleanup
    }
    try {
      if (pc) pc.close();
    } catch {
      // ignore probe cleanup
    }
  }
  return result;
}

function finishBoot(webrtcProbe = null) {
  window.__wuwaSmokeState = {
    uiReady: Boolean(
      ui.loginPanel &&
        ui.launcherPanel &&
        ui.stagePanel &&
        ui.phoneInput &&
        ui.agreeCheckbox &&
        ui.btnStart &&
        ui.btnCancelStart &&
        ui.btnFocusGame &&
        ui.gameVideo &&
        ui.btnStageFullscreen &&
        ui.inputHint &&
        ui.stageStatus &&
        ui.stageQuality &&
        ui.btnQualityToggle &&
        ui.stageQualityPanel &&
        ui.btnQualityGear1 &&
        ui.btnQualityGear2 &&
        ui.stageFps &&
        ui.btnFpsToggle &&
        ui.stageFpsPanel &&
        ui.btnFps30 &&
        ui.btnFps60,
    ),
    role: windowRole,
    smoke: isSmoke,
    sessionFound: Boolean(state.session?.found),
    apiAvailable: Boolean(api),
    webrtc: webrtcProbe || null,
  };
  window.__wuwaReady = true;
}

async function completeBoot() {
  let webrtcProbe = null;
  if (isSmoke) {
    try {
      webrtcProbe = await smokeWebrtcProbe();
    } catch (err) {
      webrtcProbe = { hasPc: false, error: String(err?.message || err) };
    }
  }
  finishBoot(webrtcProbe);
}

async function bootGameWindow() {
  if (!api || typeof api.getGameBootstrap !== "function") {
    setStatus("初始化失败", "error");
    if (api) exitGameWindow("预加载接口不可用：getGameBootstrap 缺失", { isError: true });
    await completeBoot();
    return;
  }
  api.onGameEvent(handleGameEvent);
  api.onWindowEvent(handleWindowEvent);

  try {
    const st = await api.getState();
    if (st?.ok) {
      state.fullscreen = Boolean(st.fullscreen);
      state.appVersion = st.appVersion || "";
      if (ui.appVersion) ui.appVersion.textContent = state.appVersion || "-";
    }
  } catch {
    // version/fullscreen info is optional for the game window
  }
  renderPanels();
  setStatus("正在读取启动信息...", "busy");
  showStageOverlay(
    "正在读取启动信息",
    "正在从启动器获取本次云端会话...",
    { spinner: true, cancelLabel: "停止并关闭" },
  );
  logLine(`[游戏窗口] 已打开${state.appVersion ? ` v${state.appVersion}` : ""}`);

  let bootInfo;
  try {
    bootInfo = await api.getGameBootstrap();
  } catch (err) {
    failStart(`获取启动信息失败：${err?.message || err}`);
    await completeBoot();
    return;
  }
  if (!bootInfo?.ok) {
    failStart(`获取启动信息失败：${errorText(bootInfo?.error)}`);
    await completeBoot();
    return;
  }
  const options =
    bootInfo.options && typeof bootInfo.options === "object" ? bootInfo.options : readSettings();
  state.currentOptions = options;
  const bootServerLabel =
    bootInfo.serverLabel ||
    formatServerLabel({
      region: bootInfo.primaryRegion,
      source: bootInfo.target?.source,
    });
  logLine(
    `[游戏窗口] 本次启动目标：${options.width}×${options.height} @${options.fps || "?"}FPS；` +
      `服务器：${bootServerLabel}（sdkData 内容不记录）`,
  );
  // Confine the OS cursor to the game window by default; Win+Shift releases
  // and re-locks it. The native helper is driven by main over IPC.
  void setMouseLockState(true, { reason: "启动游戏默认锁定" });
  try {
    await connectBrowserStream(bootInfo, options);
  } catch (err) {
    if (err?.cancelled || gameExiting || state.gamePhase === "idle") {
      await completeBoot();
      return;
    }
    failStart(`连接游戏服务器失败：${err?.message || err}`);
  }
  await completeBoot();
}

async function boot() {
  if (document.body) document.body.dataset.role = windowRole;
  bindUiEvents();
  loadSettings();
  renderPanels();
  renderWallet();

  if (isGameRole) {
    await bootGameWindow();
    return;
  }

  if (!api || typeof api.getState !== "function") {
    showError("预加载接口不可用：window.wuwaDirect 未注入");
    setStatus("初始化失败", "error");
    await completeBoot();
    return;
  }

  api.onGameEvent(handleGameEvent);
  api.onWindowEvent(handleWindowEvent);

  try {
    const res = await api.getState();
    if (res?.ok) {
      state.appVersion = res.appVersion || "";
      state.session = res.session || { found: false };
      ui.appVersion.textContent = state.appVersion || "-";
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
  await completeBoot();
}

boot().catch(async (err) => {
  if (isGameRole && !gameExiting) {
    failStart(`游戏窗口初始化失败：${err?.message || err}`);
  } else {
    showError(`界面初始化失败：${err?.message || err}`);
    setStatus("初始化失败", "error");
  }
  await completeBoot();
});
