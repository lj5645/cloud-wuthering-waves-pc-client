// Renderer: local UI + browser-native WebRTC/Welink handshake and input.
// Only the main process owns the account session/token; this file receives
// the started dispatch sdkData needed for the official web handshake.

import { WELINK, HEARTBEAT_BYTES, EXIT_BYTES } from "../src/constants.mjs";
import {
  SETTINGS_SCHEMA_VERSION,
  buildQualitySwitchPackets,
  formatBitrateRange,
  getBitrateGearInfo,
  getBitrateGearRangeInfo,
  getQualityOptionValue,
  isKnownBitrateGear,
  migrateLegacyBitrateGear,
  normalizeBitrateGear,
  normalizeFps,
  parseQualityOption,
} from "../src/quality.mjs";
import {
  SUPER_RESOLUTION_LABEL,
  FrameEnhancer,
  getSuperResolutionSupport,
  isSoftwareWebGlRenderer,
  normalizeSuperResolutionEnabled,
  readWebGlRenderer,
} from "../src/super-resolution.mjs";
import {
  buildAuthCmdBytes,
  buildAuthV2CmdBytes,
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
  buildRestartGameCmdBytes,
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
  isInternalRawGameDataKind,
  parseBusinessDataPayload,
  parseGameMessageJson,
  prepareOfferSdps,
  rewriteAnswerCandidatesBrowser,
  safeGameMessageName,
} from "../src/browser-protocol.mjs";
import {
  INPUT_STATE,
  computeVideoContentRect,
  createMouseState,
  encodeCtrlMsg,
  encodeCtrlMsgV2,
  gamepadConnectV2Entry,
  isMouseLockChordHeld,
  keepAliveEntry,
  keyboardEntry,
  mouseButtonEntry,
  mouseMoveEntry,
  mouseWheelEntry,
  normalizeChordModifierKey,
  normalizeModifierKeyCode,
  normalizeWheelValue,
  ps4CtrlMsgV2Entry,
  resolveKeyCode,
  updateLockedMouseState,
  updateMouseState,
  xinputEntry,
  xboxCtrlMsgV2Entry,
} from "../src/browser-input.mjs";
import {
  GAME_PAD_TYPE,
  buildVibrationPlayEffectOptions,
  collectGamepads,
  computeLegacyPs4Transitions,
  computeLegacyXboxTransitions,
  createZeroPs4State,
  createZeroXboxState,
  findGamepadIdentity,
  formatGamepadIdForLog,
  gamepadDeviceIdentityKey,
  normalizeGamepad,
  parseVibrationEffect,
  readPs4NewState,
  readXboxNewState,
  resolveGamepadPadTypeId,
  sameGamepadState,
} from "../src/gamepad.mjs";
import {
  addFeGameData,
  buildFeReport,
  createFeStats,
  formatFeReportLog,
  recordFeIncomingData,
  recordFeInternalData,
  removeFeGameData,
} from "../src/fe-stats.mjs";
import {
  RECONNECT_POLICY,
  beginReconnectTracker,
  createReconnectTracker,
  markReconnectAttemptStarted,
  pickNextLine,
  planNextReconnectAttempt,
  resetReconnectTracker,
  sanitizeGsIpList,
} from "../src/reconnect-policy.mjs";
import {
  formatSdpSummary,
  formatStatsSummary,
  summarizeStats,
} from "../src/diagnostics.mjs";
import {
  NETWORK_SPEED_POLL_INTERVAL_MS,
  createNetworkSpeedMeter,
  extractNetworkMeterBytes,
  formatNetworkSpeed,
  formatNetworkSpeedMbps,
  sampleNetworkSpeed,
} from "../src/network-speed.mjs";
import {
  VIDEO_FRAME_LONG_GAP_MS,
  createVideoPacingTracker,
  recordVideoPacingFrame,
  takeVideoPacingWindow,
} from "../src/video-pacing.mjs";
import {
  formatServerLabel,
  formatServerRegion,
  sanitizeServerAddressText,
} from "../src/server-label.mjs";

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
  accountMenu: $("accountMenu"),
  accountBadge: $("accountBadge"),
  accountBadgeText: $("accountBadgeText"),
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
  walletCardLine: $("walletCardLine"),
  walletCard: $("walletCard"),
  walletAutoPay: $("walletAutoPay"),
  walletAutoError: $("walletAutoError"),
  walletError: $("walletError"),
  accountDetail: $("accountDetail"),
  btnLogout: $("btnLogout"),
  optResolution: $("optResolution"),
  optBitrateGear: $("optBitrateGear"),
  optSuperResolution: $("optSuperResolution"),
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
  gameCanvas: $("gameCanvas"),
  gameAudio: $("gameAudio"),
  stageOverlay: $("stageOverlay"),
  stageSpinner: $("stageSpinner"),
  stageTitle: $("stageTitle"),
  stageMessage: $("stageMessage"),
  btnCancelConnect: $("btnCancelConnect"),
  btnRetryConnect: $("btnRetryConnect"),
  btnStopGame: $("btnStopGame"),
  btnStageFullscreen: $("btnStageFullscreen"),
  stageStatus: $("stageStatus"),
  stageNetSpeed: $("stageNetSpeed"),
  stageQuality: $("stageQuality"),
  btnQualityToggle: $("btnQualityToggle"),
  stageQualityPanel: $("stageQualityPanel"),
  btnQualityGear1: $("btnQualityGear1"),
  btnQualityGear2: $("btnQualityGear2"),
  qualityGear1Detail: $("qualityGear1Detail"),
  stageSuperResSection: $("stageSuperResSection"),
  btnSuperRes: $("btnSuperRes"),
  superResLabel: $("superResLabel"),
  superResDetail: $("superResDetail"),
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
  superResolutionPreference: false,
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
const MAX_CLIPBOARD_TEXT_CHARS = 1024 * 1024;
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
  if (!card) return "";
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

const SETTINGS_KEY = "cloudWutheringWavesPCClient.gui.settings.v1";
const LEGACY_SETTINGS_KEY = "cloudWuwaDirect.gui.settings.v1";

function loadSettings() {
  try {
    const raw = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) || localStorage.getItem(LEGACY_SETTINGS_KEY) || "null",
    );
    if (!raw || typeof raw !== "object") return;
    if (typeof raw.resolution === "string") {
      const exists = Array.from(ui.optResolution.options).some((o) => o.value === raw.resolution);
      if (exists) ui.optResolution.value = raw.resolution;
    }
    if (raw.bitrateGear !== undefined || raw.bitrateRange !== undefined) {
      const gear = normalizeBitrateGear(raw.bitrateGear);
      // Settings saved before the combined selector may omit bitrateRange;
      // keep the previous default of 超清（动态码率）for that case.
      const range =
        raw.bitrateRange === undefined || raw.bitrateRange === null ? "dynamic" : raw.bitrateRange;
      const value = getQualityOptionValue(gear, range);
      if (Array.from(ui.optBitrateGear.options).some((o) => o.value === value)) {
        ui.optBitrateGear.value = value;
      }
    }
    if (typeof raw.superResolution === "boolean") {
      ui.optSuperResolution.checked = normalizeSuperResolutionEnabled(raw.superResolution);
    }
    // <=0.3.9 saved gear 2 (均衡) by default; migrate that old default to
    // the default 超清（动态码率）profile once, then mark settings as schema v2.
    const migratedGear = migrateLegacyBitrateGear(raw);
    if (migratedGear !== null) {
      ui.optBitrateGear.value = getQualityOptionValue(migratedGear, "dynamic");
      saveSettings();
    }
  } catch {
    // ignore bad local settings
  }
}

function saveSettings() {
  try {
    const quality = parseQualityOption(ui.optBitrateGear.value);
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        settingsSchemaVersion: SETTINGS_SCHEMA_VERSION,
        resolution: ui.optResolution.value,
        fps: WELINK.launch.fps,
        bitrateGear: quality.bitrateGear,
        bitrateRange: formatBitrateRange(quality.bitrateRange) ?? "official",
        superResolution: normalizeSuperResolutionEnabled(ui.optSuperResolution.checked),
      }),
    );
    state.superResolutionPreference = normalizeSuperResolutionEnabled(
      ui.optSuperResolution.checked,
    );
  } catch {
    // ignore storage errors
  }
}

function readSettings() {
  const [width, height] = ui.optResolution.value.split("x").map((n) => Number(n));
  const quality = parseQualityOption(ui.optBitrateGear.value);
  return {
    width,
    height,
    fps: WELINK.launch.fps,
    bitrateGear: quality.bitrateGear,
    ...(quality.bitrateRange ? { bitrateRange: quality.bitrateRange } : {}),
    payType: "auto",
    superResolution: normalizeSuperResolutionEnabled(ui.optSuperResolution.checked),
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
    if (ui.accountBadgeText) ui.accountBadgeText.textContent = label;
    ui.accountBadge.hidden = false;
    if (ui.accountMenu) ui.accountMenu.hidden = false;
    const savedAt = summary.updatedAt ? `（保存于 ${formatLocalDateTime(summary.updatedAt)}）` : "";
    ui.accountDetail.textContent = `${label}${savedAt}`;
  } else {
    if (ui.accountBadgeText) ui.accountBadgeText.textContent = "";
    ui.accountBadge.hidden = true;
    if (ui.accountMenu) ui.accountMenu.hidden = true;
    ui.accountDetail.textContent = "-";
  }
}

function updateFullscreenUi() {
  if (!isGameRole || !ui.btnStageFullscreen) return;
  ui.btnStageFullscreen.textContent = state.fullscreen ? "退出全屏 (F11)" : "全屏 (F11)";
}

function settingsControls() {
  return [ui.optResolution, ui.optBitrateGear, ui.optSuperResolution].filter(Boolean);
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
  const showLogin = !isGameRole && idle && !loggedIn && !state.gameRunning && !state.gameStopping;
  if (ui.booting) ui.booting.hidden = true;
  if (isGameRole) {
    if (ui.loginPanel) ui.loginPanel.hidden = true;
    if (ui.launcherPanel) ui.launcherPanel.hidden = true;
    if (ui.stagePanel) ui.stagePanel.hidden = false;
  } else {
    if (ui.stagePanel) ui.stagePanel.hidden = true;
    if (ui.loginPanel) ui.loginPanel.hidden = !showLogin;
    if (ui.launcherPanel) ui.launcherPanel.hidden = !loggedIn;
  }
  // The login view swaps the launcher shell for the full-window official CG
  // backdrop and two-column card layout; all other views keep the dark shell.
  if (document.body) document.body.classList.toggle("login-view", showLogin);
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
  const cardText = describeCard(wallet.card);
  if (ui.walletCardLine) ui.walletCardLine.hidden = !cardText;
  if (ui.walletCard) ui.walletCard.textContent = cardText;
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
      `[时长] 免费 ${formatDuration(res.wallet.freeSeconds)}，付费 ${formatDuration(res.wallet.paySeconds)}，卡片：${describeCard(res.wallet.card) || "无"}`,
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
  const previous = Boolean(state.fullscreen);
  const target = !previous;
  state.fullscreen = target;
  updateFullscreenUi();
  try {
    const res = await api.setFullscreen(target);
    if (res?.ok) {
      state.fullscreen = Boolean(res.fullscreen);
    } else {
      state.fullscreen = previous;
      logLine(`切换全屏失败：${errorText(res?.error)}`);
    }
    updateFullscreenUi();
  } catch (err) {
    state.fullscreen = previous;
    updateFullscreenUi();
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
    applyLauncherGameQuality(payload.bitrateGear, payload.bitrateRange);
    return;
  }
  if (payload.type === "game-super-resolution") {
    applyLauncherGameSuperResolution(payload.enabled);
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

function applyLauncherGameQuality(gear, bitrateRange) {
  if (!isKnownBitrateGear(gear) || !ui.optBitrateGear) return;
  const value = getQualityOptionValue(gear, bitrateRange);
  if (!Array.from(ui.optBitrateGear.options).some((option) => option.value === value)) return;
  ui.optBitrateGear.value = value;
  saveSettings();
  const info = getBitrateGearRangeInfo(gear, { bitrateRange });
  const label = info.customRange ? `${info.label}（动态码率）` : info.label;
  logLine(`[游戏窗口] 画质已同步为「${label}」（已保存到启动器设置）`);
}

function applyLauncherGameSuperResolution(enabled) {
  const next = normalizeSuperResolutionEnabled(enabled);
  if (ui.optSuperResolution) ui.optSuperResolution.checked = next;
  state.superResolutionPreference = next;
  saveSettings();
  logLine(`[游戏窗口] ${SUPER_RESOLUTION_LABEL}已同步为${next ? "开启" : "关闭"}（已保存到启动器设置）`);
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

function showStageOverlay(
  title,
  message,
  { spinner = true, cancelLabel = null, retryLabel = null, exitPrompt = false } = {},
) {
  // The official ExitGame modal is non-closable: no other status/overlay may
  // replace it until the user confirms exit (or the cloud ends the game).
  if (runtime?.exitPromptActive && !gameExiting && !exitPrompt) return;
  ui.stageTitle.textContent = sanitizeServerAddressText(String(title || ""));
  ui.stageMessage.textContent = sanitizeServerAddressText(String(message || ""));
  ui.stageSpinner.hidden = !spinner;
  ui.stageSpinner.classList.toggle("static", !spinner);
  ui.btnCancelConnect.hidden = !cancelLabel;
  if (cancelLabel) ui.btnCancelConnect.textContent = cancelLabel;
  if (ui.btnRetryConnect) {
    ui.btnRetryConnect.hidden = !retryLabel;
    if (retryLabel) ui.btnRetryConnect.textContent = retryLabel;
  }
  ui.stageOverlay.classList.remove("hidden-for-stream");
}

function hideStageOverlay() {
  // ExitGame prompt is a terminal, non-closable modal; block other states
  // from hiding it until the user clicks "退出游戏" or the window closes.
  if (runtime?.exitPromptActive && !gameExiting) return;
  ui.stageOverlay.classList.add("hidden-for-stream");
}

function updateStreamingWaitingOverlay(title, message) {
  if (
    !runtime ||
    state.gamePhase !== "streaming" ||
    runtime.videoPlaying ||
    runtime.reconnectActive ||
    runtime.restartActive ||
    runtime.reconnectFailed ||
    runtime.exitPromptActive
  ) {
    return;
  }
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
  const lockMode = targetLocked ? currentMouseLockMode(runtime) : "relative";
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
    res = await api.setMouseLock({ locked: targetLocked, rect: lockRect, mode: lockMode });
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
      lastMouseLockRectSent = lockRect ? mouseLockRectKey(lockRect, lockMode) : "";
      scheduleMouseLockRectSync();
    } else {
      lastMouseLockRectSent = "";
      clearMouseLockRectSync();
    }
    if (!state.mouseLockAnnounced || actual !== previous) {
      state.mouseLockAnnounced = true;
      if (actual && lockMode === "absolute") {
        logLine("鼠标已限制在游戏画面内（云端光标显示中，按 Win+Shift 可释放鼠标）");
      } else if (actual) {
        logLine("鼠标已居中锁定在游戏画面内（按 Win+Shift 可释放鼠标，再按一次重新锁定）");
      } else {
        logLine("鼠标锁定已释放（按 Win+Shift 可重新锁定在游戏画面内，或直接点击游戏画面自动锁定）");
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
  if (rt?.exitPromptActive) return;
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
  const parts = [rt.serverRegionLabel || "云端游戏服务器"];
  if (rt.videoPlaying) parts.push("画面已连接");
  else if (rt.videoTrack) parts.push("已收到视频轨道，等待画面");
  else parts.push("等待画面");
  if (!rt.dcOpen) parts.push("等待数据通道");
  if (rt.exitPromptActive) parts.push("等待确认退出");
  ui.stageStatus.textContent = parts.join(" · ");
  updateNetworkSpeedUi(rt);
  updateQualityUi(rt);
}

const NETWORK_HEALTH_LOG_INTERVAL_MS = 15000;

function nowPerformanceMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function readVideoPlaybackQuality() {
  const video = ui.gameVideo;
  if (!video || typeof video.getVideoPlaybackQuality !== "function") return null;
  try {
    const quality = video.getVideoPlaybackQuality();
    if (!quality) return null;
    const total = Number(quality.totalVideoFrames);
    const dropped = Number(quality.droppedVideoFrames);
    if (!Number.isFinite(total) || !Number.isFinite(dropped)) return null;
    return { total, dropped };
  } catch {
    return null;
  }
}

function logNetworkHealthFromReport(rt, report, at) {
  let summary;
  try {
    summary = summarizeStats(report);
  } catch {
    return;
  }
  rt.lastStats = summary;
  rt.lastStatsAt = at;
  const video = summary.inbound?.video;
  if (!video) return;
  const framesDecoded = Number(video.framesDecoded) || 0;
  rt.videoDecodedState = { at, frames: framesDecoded };
  const playbackQuality = readVideoPlaybackQuality();
  const current = {
    at,
    packetsReceived: Number(video.packetsReceived) || 0,
    packetsLost: Number(video.packetsLost) || 0,
    framesReceived: Number(video.framesReceived) || 0,
    framesDecoded,
    framesDropped: Number(video.framesDropped) || 0,
    totalDecodeTime: Number(video.totalDecodeTime) || 0,
    totalProcessingDelay: Number(video.totalProcessingDelay) || 0,
    jitter: Number(video.jitter) || 0,
    playbackTotal: playbackQuality ? playbackQuality.total : null,
    playbackDropped: playbackQuality ? playbackQuality.dropped : null,
  };
  const previous = rt.netHealthPrev;
  if (!previous) {
    rt.netHealthPrev = current;
    return;
  }
  const elapsedMs = at - previous.at;
  if (elapsedMs < NETWORK_HEALTH_LOG_INTERVAL_MS) return;
  rt.netHealthPrev = current;
  const elapsedSec = elapsedMs / 1000;
  const received = Math.max(0, current.packetsReceived - previous.packetsReceived);
  const lost = Math.max(0, current.packetsLost - previous.packetsLost);
  const totalPackets = received + lost;
  const lossPercent = totalPackets > 0 ? (lost / totalPackets) * 100 : 0;
  const decoded = Math.max(0, current.framesDecoded - previous.framesDecoded);
  const dropped = Math.max(0, current.framesDropped - previous.framesDropped);
  const fps = elapsedSec > 0 ? decoded / elapsedSec : 0;
  const decodeTimeDelta = Math.max(0, current.totalDecodeTime - previous.totalDecodeTime);
  const decodeMsPerFrame = decoded > 0 ? (decodeTimeDelta * 1000) / decoded : 0;
  const playbackDropped =
    current.playbackDropped !== null && previous.playbackDropped !== null
      ? Math.max(0, current.playbackDropped - previous.playbackDropped)
      : null;
  const pacingWindow = rt.videoPacing
    ? takeVideoPacingWindow(rt.videoPacing.tracker, nowPerformanceMs())
    : null;
  const displayText = pacingWindow
    ? `，显示 ${
        pacingWindow.elapsedMs > 0 && pacingWindow.frames > 0
          ? `${pacingWindow.fps.toFixed(0)} fps`
          : "--"
      }（>${VIDEO_FRAME_LONG_GAP_MS}ms 卡顿 ${pacingWindow.longGaps} 次/最大间隔 ${
        pacingWindow.maxGapMs > 0 ? `${Math.round(pacingWindow.maxGapMs)}ms` : "--"
      }）`
    : "";
  const playbackDropText =
    playbackDropped !== null ? `，播放丢帧 ${playbackDropped}` : "";
  const decodeText = decoded > 0 ? `，解码 ${decodeMsPerFrame.toFixed(1)} ms/帧` : "";
  const jitterMs = Math.max(0, current.jitter) * 1000;
  const rttSeconds = summary.candidatePairs?.selected?.currentRoundTripTime;
  const rttText =
    typeof rttSeconds === "number" && Number.isFinite(rttSeconds) && rttSeconds > 0
      ? `${Math.round(rttSeconds * 1000)}ms`
      : "--";
  const serverBitrate = Number.isFinite(rt.lastServerBitrate)
    ? `${rt.lastServerBitrate} kbps`
    : "--";
  logLine(
    `[网络] 接收 ${formatNetworkSpeedMbps(rt.netSpeedBytesPerSecond)}（${formatNetworkSpeed(rt.netSpeedBytesPerSecond)}），` +
      `云端码率 ${serverBitrate}，画面 ${fps.toFixed(0)} fps${displayText}，视频丢包 ${lossPercent.toFixed(1)}%（${lost}/${totalPackets}），` +
      `丢帧 ${dropped}${playbackDropText}，抖动 ${jitterMs.toFixed(1)}ms${decodeText}，RTT ${rttText}`,
  );
}

function updateNetworkSpeedUi(rt) {
  if (!ui.stageNetSpeed) return;
  if (!rt || rt.closed) {
    ui.stageNetSpeed.hidden = true;
    ui.stageNetSpeed.textContent = "";
    return;
  }
  ui.stageNetSpeed.hidden = false;
  ui.stageNetSpeed.title = "实际接收带宽（含音频与协议开销，扣除 FEC 冗余）";
  ui.stageNetSpeed.textContent = `带宽：${formatNetworkSpeed(rt.netSpeedBytesPerSecond)}`;
}

// Poll live received bytes once per second, matching the official SDK's
// WebrtcStat sampling. Values come from received bytes only, never from
// configured quality tiers or server bitrate targets.
function startNetworkSpeedMonitor(rt, pc) {
  if (!rt || !pc) return;
  stopNetworkSpeedMonitor(rt);
  const connId = rt.connId;
  const meter = createNetworkSpeedMeter();
  rt.netSpeedMeter = meter;
  rt.netHealthPrev = null;
  let inFlight = false;
  const isCurrent = () =>
    isRuntimeActive(rt) && !rt.closed && rt.connId === connId && rt.pc === pc;
  const sample = () => {
    if (!isCurrent() || inFlight) return;
    let request;
    try {
      request = pc.getStats();
    } catch {
      return;
    }
    inFlight = true;
    Promise.resolve(request)
      .then((report) => {
        if (!isCurrent() || rt.netSpeedMeter !== meter) return;
        const totalBytes = extractNetworkMeterBytes(report);
        if (totalBytes === null) return;
        const now = Date.now();
        const bytesPerSecond = sampleNetworkSpeed(meter, totalBytes, now);
        if (bytesPerSecond === null || !isCurrent() || rt.netSpeedMeter !== meter) return;
        rt.netSpeedBytesPerSecond = bytesPerSecond;
        updateNetworkSpeedUi(rt);
        logNetworkHealthFromReport(rt, report, now);
      })
      .catch(() => {
        // Live bandwidth display is best-effort; diagnostics logging handles errors.
      })
      .finally(() => {
        inFlight = false;
      });
  };
  rt.netSpeedTimer = setInterval(sample, NETWORK_SPEED_POLL_INTERVAL_MS);
  sample();
}

function stopNetworkSpeedMonitor(rt) {
  if (!rt) return;
  if (rt.netSpeedTimer) {
    clearInterval(rt.netSpeedTimer);
    rt.netSpeedTimer = null;
  }
  rt.netSpeedMeter = null;
  rt.netSpeedBytesPerSecond = null;
  rt.netHealthPrev = null;
  rt.videoDecodedState = null;
}

// Track how many decoded video frames actually reach the page compositor via
// requestVideoFrameCallback. WebRTC counters cannot show presentation judder
// caused by local rendering/overlay load.
function startVideoPacingMonitor(rt) {
  if (!rt || rt.closed || !ui.gameVideo) return;
  stopVideoPacingMonitor(rt);
  const video = ui.gameVideo;
  if (typeof video.requestVideoFrameCallback !== "function") return;
  const connId = rt.connId;
  const tracker = createVideoPacingTracker(Date.now());
  const pacing = { tracker, callbackId: 0, active: true };
  rt.videoPacing = pacing;
  const isCurrent = () =>
    pacing.active &&
    rt.videoPacing === pacing &&
    isRuntimeActive(rt) &&
    !rt.closed &&
    rt.connId === connId;
  const onFrame = () => {
    pacing.callbackId = 0;
    if (!isCurrent()) return;
    recordVideoPacingFrame(tracker, nowPerformanceMs());
    try {
      pacing.callbackId = video.requestVideoFrameCallback(onFrame);
    } catch {
      pacing.active = false;
    }
  };
  try {
    pacing.callbackId = video.requestVideoFrameCallback(onFrame);
  } catch {
    pacing.active = false;
  }
}

function stopVideoPacingMonitor(rt) {
  if (!rt || !rt.videoPacing) return;
  const pacing = rt.videoPacing;
  rt.videoPacing = null;
  pacing.active = false;
  if (
    pacing.callbackId &&
    ui.gameVideo &&
    typeof ui.gameVideo.cancelVideoFrameCallback === "function"
  ) {
    try {
      ui.gameVideo.cancelVideoFrameCallback(pacing.callbackId);
    } catch {
      // ignore cancel errors
    }
  }
  pacing.callbackId = 0;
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

// ---------------------------------------------------------------------------
// 画质增强 Beta (local WebGL2 super-resolution)
// ---------------------------------------------------------------------------

let superResolutionEnhancer = null;
let webgl2SupportCache = null;
let superResolutionPerfTimer = null;
let superResolutionPerfBaseline = null;

const SUPER_RESOLUTION_PERF_SAMPLE_MS = 2500;
const SUPER_RESOLUTION_MIN_SOURCE_FPS = 40;
const SUPER_RESOLUTION_MAX_SOURCE_FPS = 120;
const SUPER_RESOLUTION_MIN_RENDER_RATIO = 0.85;
const SUPER_RESOLUTION_SLOW_SAMPLE_LIMIT = 2;

function detectWebGl2Support() {
  if (webgl2SupportCache !== null) return webgl2SupportCache.webgl2;
  let info = { webgl2: false, renderer: "", softwareRenderer: false };
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    const webgl2 =
      Boolean(gl) &&
      typeof WebGL2RenderingContext !== "undefined" &&
      gl instanceof WebGL2RenderingContext;
    let renderer = "";
    if (webgl2) renderer = readWebGlRenderer(gl);
    info = {
      webgl2,
      renderer,
      softwareRenderer: webgl2 && isSoftwareWebGlRenderer(renderer),
    };
    if (gl && typeof gl.getExtension === "function") {
      const loseContext = gl.getExtension("WEBGL_lose_context");
      if (loseContext && typeof loseContext.loseContext === "function") {
        loseContext.loseContext();
      }
    }
  } catch {
    info = { webgl2: false, renderer: "", softwareRenderer: false };
  }
  webgl2SupportCache = info;
  return info.webgl2;
}

function getWebGl2SupportInfo() {
  detectWebGl2Support();
  return webgl2SupportCache || { webgl2: false, renderer: "", softwareRenderer: false };
}

function getSuperResolutionEnhancer() {
  if (superResolutionEnhancer) return superResolutionEnhancer;
  superResolutionEnhancer = new FrameEnhancer({
    video: ui.gameVideo,
    canvas: ui.gameCanvas,
    onError: (reason) => {
      const rt = runtime;
      if (rt && !rt.closed) {
        handleSuperResolutionRuntimeFailure(rt, reason);
      } else {
        stopSuperResolutionRenderer();
        resetSuperResolutionUi();
      }
    },
  });
  return superResolutionEnhancer;
}

function stopSuperResolutionPerfWatch() {
  if (superResolutionPerfTimer) {
    clearInterval(superResolutionPerfTimer);
    superResolutionPerfTimer = null;
  }
  superResolutionPerfBaseline = null;
}

function readVideoPacingState(rt) {
  const tracker = rt?.videoPacing?.tracker;
  if (!tracker) return null;
  return {
    startedAt: tracker.startedAt,
    frames: tracker.frames,
    at: nowPerformanceMs(),
  };
}

function captureSuperResolutionPerfBaseline(rt, enhancer, at) {
  const decodedState = rt?.videoDecodedState;
  return {
    at,
    drawn: Number(enhancer.frameCount) || 0,
    decoded: getVideoDecodedFrames(),
    decodedRtc:
      decodedState && Number.isFinite(decodedState.at)
        ? { at: decodedState.at, frames: Number(decodedState.frames) || 0 }
        : null,
    pacing: readVideoPacingState(rt),
    slowSamples: 0,
  };
}

// Auto-disable the local enhancement if it cannot keep up with a high-frame
// stream for two consecutive samples (~5s), so the raw video stays smooth.
// Checks both the overlay draw rate and the video element's presented frame
// cadence (rVFC), never just the RTC decoded frame rate.
function startSuperResolutionPerfWatch(rt) {
  if (!isGameRole || !rt || rt.closed || !rt.superResolutionEnabled) return;
  if (superResolutionPerfTimer) return;
  const enhancer = superResolutionEnhancer;
  if (!enhancer) return;
  superResolutionPerfBaseline = captureSuperResolutionPerfBaseline(rt, enhancer, Date.now());
  superResolutionPerfTimer = setInterval(() => {
    const current = runtime;
    if (!current || current !== rt || current.closed || !isRuntimeActive(rt)) {
      stopSuperResolutionPerfWatch();
      return;
    }
    if (!rt.superResolutionEnabled) return;
    const activeEnhancer = superResolutionEnhancer;
    if (!activeEnhancer) return;
    const now = Date.now();
    if (!rt.videoPlaying) {
      superResolutionPerfBaseline = captureSuperResolutionPerfBaseline(rt, activeEnhancer, now);
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      superResolutionPerfBaseline = captureSuperResolutionPerfBaseline(rt, activeEnhancer, now);
      return;
    }
    const baseline = superResolutionPerfBaseline;
    if (!baseline) {
      superResolutionPerfBaseline = captureSuperResolutionPerfBaseline(rt, activeEnhancer, now);
      return;
    }
    const elapsedMs = now - baseline.at;
    if (elapsedMs < SUPER_RESOLUTION_PERF_SAMPLE_MS) return;
    const drawn = Number(activeEnhancer.frameCount) || 0;
    const decoded = getVideoDecodedFrames();
    const renderFps = (Math.max(0, drawn - baseline.drawn) * 1000) / elapsedMs;
    const sourceFps = (Math.max(0, decoded - baseline.decoded) * 1000) / elapsedMs;
    const decodedNow = rt.videoDecodedState;
    let decodedRtcFps = null;
    if (decodedNow && baseline.decodedRtc) {
      const rtcElapsedMs = decodedNow.at - baseline.decodedRtc.at;
      if (rtcElapsedMs > 0) {
        decodedRtcFps =
          (Math.max(0, (Number(decodedNow.frames) || 0) - baseline.decodedRtc.frames) * 1000) /
          rtcElapsedMs;
      }
    }
    const referenceFps =
      decodedRtcFps !== null && Number.isFinite(decodedRtcFps) ? decodedRtcFps : sourceFps;
    const currentPacing = readVideoPacingState(rt);
    let presentedFps = null;
    if (
      baseline.pacing &&
      currentPacing &&
      baseline.pacing.startedAt === currentPacing.startedAt
    ) {
      const pacingElapsedMs = currentPacing.at - baseline.pacing.at;
      if (pacingElapsedMs > 0) {
        presentedFps =
          (Math.max(0, currentPacing.frames - baseline.pacing.frames) * 1000) /
          pacingElapsedMs;
      }
    }
    const inRange =
      referenceFps >= SUPER_RESOLUTION_MIN_SOURCE_FPS &&
      referenceFps <= SUPER_RESOLUTION_MAX_SOURCE_FPS;
    const renderSlow = renderFps < referenceFps * SUPER_RESOLUTION_MIN_RENDER_RATIO;
    const presentSlow =
      presentedFps !== null &&
      presentedFps < referenceFps * SUPER_RESOLUTION_MIN_RENDER_RATIO;
    let slowSamples = baseline.slowSamples;
    if (inRange && (renderSlow || presentSlow)) {
      slowSamples += 1;
      if (slowSamples >= SUPER_RESOLUTION_SLOW_SAMPLE_LIMIT) {
        handleSuperResolutionRuntimeFailure(
          rt,
          `性能不足（增强 ${renderFps.toFixed(0)}fps / 显示 ${
            presentedFps === null ? "--" : presentedFps.toFixed(0)
          }fps / 解码 ${referenceFps.toFixed(0)}fps）`,
        );
        return;
      }
    } else {
      slowSamples = 0;
    }
    superResolutionPerfBaseline = {
      at: now,
      drawn,
      decoded,
      decodedRtc:
        decodedNow && Number.isFinite(decodedNow.at)
          ? { at: decodedNow.at, frames: Number(decodedNow.frames) || 0 }
          : null,
      pacing: currentPacing,
      slowSamples,
    };
  }, 1000);
}

function stopSuperResolutionRenderer() {
  stopSuperResolutionPerfWatch();
  try {
    if (superResolutionEnhancer) superResolutionEnhancer.stop();
  } catch {
    // ignore cleanup errors
  }
  if (ui.gameCanvas) ui.gameCanvas.hidden = true;
}

function resetSuperResolutionUi() {
  if (ui.stageSuperResSection) {
    ui.stageSuperResSection.hidden = true;
    ui.stageSuperResSection.classList.remove("mouse-locked");
  }
  if (ui.btnSuperRes) {
    ui.btnSuperRes.disabled = true;
    ui.btnSuperRes.classList.remove("active");
    ui.btnSuperRes.setAttribute("aria-pressed", "false");
  }
  if (ui.superResLabel) ui.superResLabel.textContent = `${SUPER_RESOLUTION_LABEL}：关闭`;
  if (ui.superResDetail) ui.superResDetail.textContent = "本地 WebGL2 锐化 · 不改变云端码率";
}

function updateSuperResolutionUi(rt) {
  if (!isGameRole || !ui.stageSuperResSection) return;
  if (!isLiveControlAvailable(rt) || !rt.superResolutionSupported) {
    ui.stageSuperResSection.hidden = true;
    ui.stageSuperResSection.classList.remove("mouse-locked");
    return;
  }
  const locked = isRelativeMouseMode(rt);
  const enabled = Boolean(rt.superResolutionEnabled);
  ui.stageSuperResSection.hidden = false;
  ui.stageSuperResSection.classList.toggle("mouse-locked", locked);
  if (ui.btnSuperRes) {
    ui.btnSuperRes.disabled = locked;
    ui.btnSuperRes.classList.toggle("active", enabled);
    ui.btnSuperRes.setAttribute("aria-pressed", enabled ? "true" : "false");
    ui.btnSuperRes.title =
      `${enabled ? "关闭" : "开启"}${SUPER_RESOLUTION_LABEL}（本地 WebGL2 超分，不改云端码率/帧率）。` +
      "按 Win+Shift 释放鼠标后可切换";
  }
  if (ui.superResLabel) {
    ui.superResLabel.textContent = `${SUPER_RESOLUTION_LABEL}：${enabled ? "开启" : "关闭"}`;
  }
  if (ui.superResDetail) {
    ui.superResDetail.textContent = enabled
      ? "已开启 · 本地 WebGL2 锐化（不改云端码率）"
      : "本地 WebGL2 锐化 · 不改变云端码率";
  }
}

function enableSuperResolution(rt, { persist = true } = {}) {
  if (!isGameRole || !rt || rt.closed) return false;
  if (!rt.superResolutionSupported) {
    logLine(`${SUPER_RESOLUTION_LABEL}不可用：当前环境不支持 WebGL2`);
    updateSuperResolutionUi(rt);
    return false;
  }
  if (!rt.videoPlaying) {
    updateSuperResolutionUi(rt);
    return false;
  }
  const enhancer = getSuperResolutionEnhancer();
  if (!enhancer.start()) {
    if (rt.superResolutionSupported) {
      handleSuperResolutionRuntimeFailure(rt, enhancer.lastError || "WebGL2 初始化失败");
    }
    updateSuperResolutionUi(rt);
    return false;
  }
  const wasEnabled = Boolean(rt.superResolutionEnabled);
  rt.superResolutionEnabled = true;
  rt.superResolutionAutoTried = true;
  if (persist) {
    state.superResolutionPreference = true;
    if (ui.optSuperResolution) ui.optSuperResolution.checked = true;
    saveSettings();
  }
  if (!wasEnabled) {
    logLine(
      `已开启${SUPER_RESOLUTION_LABEL}：本地 WebGL2 锐化（不改变码率/帧率）`,
    );
    reportGameSuperResolution(true);
  }
  updateSuperResolutionUi(rt);
  startSuperResolutionPerfWatch(rt);
  return true;
}

function disableSuperResolution(rt, { persist = true } = {}) {
  const wasEnabled = Boolean(rt?.superResolutionEnabled);
  stopSuperResolutionRenderer();
  if (rt) {
    rt.superResolutionEnabled = false;
    rt.superResolutionAutoTried = true;
  }
  if (persist) {
    state.superResolutionPreference = false;
    if (ui.optSuperResolution) ui.optSuperResolution.checked = false;
    saveSettings();
  }
  if (wasEnabled) {
    logLine(`已关闭${SUPER_RESOLUTION_LABEL}：回退原画`);
    reportGameSuperResolution(false);
  }
  if (rt) updateSuperResolutionUi(rt);
  return true;
}

function applySuperResolutionOnPlaying(rt) {
  if (!isGameRole || !rt || rt.closed) return;
  if (!rt.superResolutionSupported) {
    updateSuperResolutionUi(rt);
    return;
  }
  if (rt.superResolutionEnabled) {
    const enhancer = superResolutionEnhancer;
    if (!enhancer || !enhancer.resume()) {
      if (rt.superResolutionSupported) {
        handleSuperResolutionRuntimeFailure(
          rt,
          enhancer?.lastError || "WebGL2 恢复失败",
        );
      }
    }
    if (rt.superResolutionSupported && rt.superResolutionEnabled) {
      startSuperResolutionPerfWatch(rt);
    }
    updateSuperResolutionUi(rt);
    return;
  }
  if (!state.superResolutionPreference || rt.superResolutionAutoTried) {
    updateSuperResolutionUi(rt);
    return;
  }
  rt.superResolutionAutoTried = true;
  enableSuperResolution(rt, { persist: false });
}

function toggleSuperResolution() {
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (!isLiveControlAvailable(rt)) return;
  if (isRelativeMouseMode(rt)) return;
  blurStageUiFocus();
  if (rt.superResolutionEnabled) disableSuperResolution(rt);
  else enableSuperResolution(rt);
  refreshStageStatus(rt);
}

function handleSuperResolutionRuntimeFailure(rt, reason) {
  const safeReason = String(reason || "WebGL2 异常").slice(0, 160);
  const wasEnabled = Boolean(rt?.superResolutionEnabled);
  const hadSupport = Boolean(rt?.superResolutionSupported || wasEnabled);
  stopSuperResolutionRenderer();
  if (rt) {
    rt.superResolutionEnabled = false;
    rt.superResolutionSupported = false;
    rt.superResolutionAutoTried = true;
  }
  state.superResolutionPreference = false;
  if (ui.optSuperResolution) ui.optSuperResolution.checked = false;
  saveSettings();
  if (!hadSupport && !wasEnabled) return;
  logLine(`${SUPER_RESOLUTION_LABEL}已自动关闭并回退原画：${safeReason}`);
  reportGameSuperResolution(false);
  if (rt && !rt.closed) refreshStageStatus(rt);
  else resetSuperResolutionUi();
}

function isLiveControlAvailable(rt) {
  return Boolean(
    rt &&
      !rt.closed &&
      rt.videoPlaying &&
      rt.dc &&
      rt.dc.readyState === "open" &&
      rt.dcOpen &&
      rt.firstFrameSettingsSent &&
      !rt.reconnectActive &&
      !rt.restartActive &&
      !rt.exitPromptActive,
  );
}

function updateQualityUi(rt, { closePanel = false } = {}) {
  updateSuperResolutionUi(rt);
  if (!isGameRole || !ui.stageQuality) return;
  if (!isLiveControlAvailable(rt)) {
    ui.stageQuality.hidden = true;
    closeQualityPanel();
    return;
  }
  const bitrateRange = getBitrateRangeOption(rt);
  const info = getBitrateGearRangeInfo(
    rt.options?.bitrateGear ?? state.currentOptions?.bitrateGear,
    { bitrateRange },
  );
  const locked = isRelativeMouseMode(rt);
  ui.stageQuality.hidden = false;
  ui.stageQuality.classList.toggle("mouse-locked", locked);
  if (ui.btnQualityToggle) {
    const experimental = info.customRange ? "（实验）" : "";
    const rateText = info.customRange
      ? `上限约 ${info.estimatedMBPerMinute}MB/分钟`
      : `约 ${info.estimatedMBPerMinute}MB/分钟`;
    ui.btnQualityToggle.textContent = `画质：${info.label}${experimental} ▾`;
    ui.btnQualityToggle.title =
      `当前画质：${info.label}${experimental}（${rateText}）。` +
      "按 Win+Shift 释放鼠标后可切换";
  }
  if (ui.qualityGear1Detail) {
    const superHdRange = getBitrateGearRangeInfo(1, { bitrateRange });
    ui.qualityGear1Detail.textContent = superHdRange.customRange
      ? `实验动态码率 ${superHdRange.lowerLimit}–${superHdRange.upperLimit} kbps · 上限约 ${superHdRange.estimatedMBPerMinute}MB/分钟`
      : `官方 SD 档 · 约 ${superHdRange.estimatedMBPerMinute}MB/分钟 · 码率 ${superHdRange.lowerLimit}–${superHdRange.upperLimit}`;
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

function cleanupStageUi() {
  resetMouseLockChord();
  if (runtime) stopVideoPacingMonitor(runtime);
  stopSuperResolutionRenderer();
  resetSuperResolutionUi();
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
  ui.stageStatus.textContent = "";
  if (ui.stageNetSpeed) {
    ui.stageNetSpeed.hidden = true;
    ui.stageNetSpeed.textContent = "";
  }
  if (ui.stageQuality) {
    ui.stageQuality.hidden = true;
    ui.stageQuality.classList.remove("mouse-locked");
  }
  closeQualityPanel();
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

const FE_REPORT_INTERVAL_MS = 20000;

function createGamepadRuntimeState() {
  return {
    loopRunning: false,
    rafId: 0,
    rawByIndex: new Map(),
    normalizedByIndex: new Map(),
    connectedSeen: new Set(),
    connectedInfo: new Map(),
    newPs4Cache: {},
    newXboxCache: {},
    legacyPs4Cache: {},
    legacyXboxCache: {},
    deviceType: null,
    deviceIdentity: null,
    deviceIdentityKey: "",
    deviceTypeLogged: "",
    deviceTypeSent: "",
    pollErrorLogged: false,
    vibrationLoggedSeen: new Set(),
    vibrationIgnoredSeen: new Set(),
    vibrationErrorLogged: false,
  };
}

function normalizeGsInfo(source) {
  const raw = source && typeof source === "object" ? source : {};
  const flag = (value) =>
    value === true ||
    value === 1 ||
    value === "1" ||
    value === "true" ||
    (typeof value === "number" && value > 0);
  const rawVer = raw.input_ver ?? raw.inputVer;
  const parsedVer =
    rawVer === undefined || rawVer === null || rawVer === "" ? NaN : Number(rawVer);
  return {
    ps4: flag(raw.ps4),
    ps5: flag(raw.ps5),
    input_ver: Number.isFinite(parsedVer) ? parsedVer : null,
    camera: flag(raw.camera),
  };
}

function initGsInfo(sdkData) {
  if (!sdkData || typeof sdkData !== "object") return normalizeGsInfo(null);
  if (sdkData.gsInfo && typeof sdkData.gsInfo === "object") return normalizeGsInfo(sdkData.gsInfo);
  if ("ps4" in sdkData || "ps5" in sdkData || "input_ver" in sdkData || "camera" in sdkData) {
    return normalizeGsInfo(sdkData);
  }
  return normalizeGsInfo(null);
}

function formatGsInfo(info) {
  const ver = info?.input_ver === null || info?.input_ver === undefined ? "?" : info.input_ver;
  return `ps4=${info?.ps4 ? 1 : 0} ps5=${info?.ps5 ? 1 : 0} input_ver=${ver} camera=${info?.camera ? 1 : 0}`;
}

function createRuntime(options, sdkData, target, serverLabel = "", serverRegionLabel = "") {
  const webglInfo = getWebGl2SupportInfo();
  const superResolutionSupport = getSuperResolutionSupport({
    webgl2: detectWebGl2Support(),
    softwareRenderer: webglInfo.softwareRenderer,
  });
  return {
    options,
    sdkData,
    target,
    serverLabel: String(serverLabel || "云端游戏服务器").slice(0, 80),
    serverRegionLabel: String(serverRegionLabel || "云端游戏服务器").slice(0, 60),
    closed: false,
    superResolutionEligible: superResolutionSupport.eligible,
    superResolutionWebgl2: superResolutionSupport.webgl2,
    superResolutionSupported: superResolutionSupport.supported,
    webglRenderer: webglInfo.renderer,
    webglSoftwareRenderer: webglInfo.softwareRenderer,
    superResolutionEnabled: false,
    superResolutionAutoTried: false,
    connId: 0,
    pc: null,
    dc: null,
    remoteDc: null,
    ws: null,
    dcOpen: false,
    remoteSet: false,
    packedDataSent: false,
    protoVersionPending: false,
    repeatedProtoVersionLogged: false,
    localImSent: false,
    channelTypeSent: false,
    interceptAppSent: false,
    authHandshakeSent: false,
    gameStarted: false,
    gsInfo: initGsInfo(sdkData),
    gsInfoLoggedKey: "",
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
    gamepadReplyLoggedType: "",
    reconnectActive: false,
    reconnectFailed: false,
    reconnectInFlight: false,
    reconnectTracker: createReconnectTracker(),
    reconnectTimer: null,
    reconnectAttemptTimeout: null,
    reconnectWindowTimer: null,
    reconnectAttemptSeq: 0,
    restartActive: false,
    exitPromptActive: false,
    exitPromptMessage: "",
    restartRequestedAt: 0,
    restartStartedAt: 0,
    restartCode: null,
    restartMessage: "",
    restartTimer: null,
    restartPollTimer: null,
    restartBaselineFrames: -1,
    restartLastFrames: -1,
    restartLastAdvanceAt: 0,
    restartNeedsBaseline: false,
    restartSuccessLogged: false,
    restartRequestTimer: null,
    gamepad: createGamepadRuntimeState(),
    feStats: createFeStats(),
    feStatsTimer: null,
    noInputKeepAliveSent: new Set(),
    keepAliveFirstLogged: false,
    keepLiveStartedLogged: false,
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
    netSpeedMeter: null,
    netSpeedTimer: null,
    netSpeedBytesPerSecond: null,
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
  return Boolean(
    rt &&
      !rt.closed &&
      rt.videoPlaying &&
      !rt.reconnectActive &&
      !rt.restartActive &&
      !rt.exitPromptActive &&
      canCaptureInput(rt),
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
    ["gamepad", "手柄"],
    ["keepAlive", "保活"],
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
  if (kind !== "keepAlive" && rt.noInputNotifyRet) {
    rt.noInputNotifyRet = false;
    logLine("已重新发送用户输入（此前云端提示 NoInputNotify）");
  }
  if (kind === "keepAlive") {
    if (!rt.keepAliveFirstLogged) {
      rt.keepAliveFirstLogged = true;
      logLine("已开始向云端发送保活输入（CtrlMsg）");
    }
  } else if (kind === "gamepad") {
    if (!rt.gamepadInputFirstLogged) {
      rt.gamepadInputFirstLogged = true;
      logLine("已开始向云端发送手柄输入（CtrlMsg/CtrlMsgV2）");
    }
  } else if (!stats.firstLogged) {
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

function isPointInGameVideoContent(event) {
  const content = getGameVideoContentRect();
  if (!(content.width > 1 && content.height > 1)) return false;
  const x = Number(event?.clientX);
  const y = Number(event?.clientY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return (
    x >= content.left &&
    x <= content.left + content.width &&
    y >= content.top &&
    y <= content.top + content.height
  );
}

function isGameWindowFocused() {
  try {
    if (typeof document === "undefined") return false;
    if (document.hidden) return false;
    if (typeof document.hasFocus === "function") return document.hasFocus();
    return true;
  } catch {
    return false;
  }
}

function clearPendingMouse(rt) {
  if (!rt) return;
  rt.pendingMouse = null;
  if (rt.mouseRaf) {
    try {
      cancelAnimationFrame(rt.mouseRaf);
    } catch {
      // ignore cancel errors
    }
    rt.mouseRaf = 0;
  }
}

function currentMouseLockMode(rt = runtime) {
  return rt && rt.cursorStatus === "show" ? "absolute" : "relative";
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

function mouseLockRectKey(rect, mode = "relative") {
  if (!rect) return "";
  const rectKey = [rect.left, rect.top, rect.right, rect.bottom]
    .map((value) => Number(value).toFixed(6))
    .join(",");
  return `${rectKey}|${mode === "absolute" ? "absolute" : "relative"}`;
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
  const mode = currentMouseLockMode(runtime);
  const key = mouseLockRectKey(rect, mode);
  if (key === lastMouseLockRectSent) return;
  lastMouseLockRectSent = key;
  try {
    const res = await api.updateMouseLockRect({ rect, mode });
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

function reportFeStatsNow(rt, force = false) {
  if (!rt?.feStats) return null;
  let text = null;
  try {
    text = buildFeReport(rt.feStats, { force: Boolean(force) });
  } catch (err) {
    logLine(`Fe 统计上报生成失败：${String(err?.message || err).slice(0, 120)}`);
    return null;
  }
  if (text) logLine(formatFeReportLog(text));
  return text;
}

function flushFeStatsForClose(rt) {
  if (!rt?.feStats) return;
  try {
    reportFeStatsNow(rt, true);
  } catch {
    // Fe reporting must never break window close
  }
}

// Official SDK reportStatisticsData(force=false) runs every 20 s and logs
// "6125 - sdtg:...,sdtgkey:...,..." locally; it does not send this over the
// DataChannel and no analytics upload is performed here.
function startFeStatsReport(rt) {
  if (!rt || rt.closed || rt.feStatsTimer) return;
  if (!rt.feStats) rt.feStats = createFeStats();
  rt.feStatsTimer = setInterval(() => {
    if (!rt || rt.closed) {
      if (rt?.feStatsTimer) clearInterval(rt.feStatsTimer);
      if (rt) rt.feStatsTimer = null;
      return;
    }
    reportFeStatsNow(rt, false);
  }, FE_REPORT_INTERVAL_MS);
}

function releaseAllInputs(rt) {
  if (!rt) return;
  clearPendingMouse(rt);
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

function clearReconnectRuntimeTimers(rt) {
  if (!rt) return;
  if (rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
  if (rt.reconnectAttemptTimeout) {
    clearTimeout(rt.reconnectAttemptTimeout);
    rt.reconnectAttemptTimeout = null;
  }
  if (rt.reconnectWindowTimer) {
    clearTimeout(rt.reconnectWindowTimer);
    rt.reconnectWindowTimer = null;
  }
}

function clearRestartPollTimer(rt) {
  if (!rt) return;
  if (rt.restartPollTimer) {
    clearInterval(rt.restartPollTimer);
    rt.restartPollTimer = null;
  }
}

function clearRestartTimeoutTimer(rt) {
  if (!rt) return;
  if (rt.restartTimer) {
    clearTimeout(rt.restartTimer);
    rt.restartTimer = null;
  }
}

function clearRestartTimers(rt) {
  clearRestartPollTimer(rt);
  clearRestartTimeoutTimer(rt);
  if (rt?.restartRequestTimer) {
    clearTimeout(rt.restartRequestTimer);
    rt.restartRequestTimer = null;
  }
}

// Tear down only the current WebRTC/WebSocket/DataChannel transport while
// keeping runtime identity, pending app data, Fe counters and reconnect /
// restart state for a follow-up connection attempt.
function teardownConnection(rt, { sendExit = false } = {}) {
  if (!rt) return;
  stopNetworkSpeedMonitor(rt);
  stopVideoPacingMonitor(rt);
  const dc = rt.dc;
  const remoteDc = rt.remoteDc;
  const ws = rt.ws;
  const pc = rt.pc;
  rt.connId = (Number(rt.connId) || 0) + 1;
  if (rt.mouseRaf) {
    cancelAnimationFrame(rt.mouseRaf);
    rt.mouseRaf = 0;
  }
  rt.pendingMouse = null;
  releaseAllInputs(rt);

  let sentExit = false;
  try {
    if (sendExit && dc && dc.readyState === "open") {
      dc.send(EXIT_BYTES);
      sentExit = true;
    }
  } catch {
    // ignore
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
  if (rt.restartRequestTimer) {
    clearTimeout(rt.restartRequestTimer);
    rt.restartRequestTimer = null;
  }
  clearRestartPollTimer(rt);
  if (rt.restartActive) {
    rt.restartNeedsBaseline = true;
    rt.restartBaselineFrames = -1;
    rt.restartLastFrames = -1;
    rt.restartLastAdvanceAt = 0;
  }
  stopGamepadLoop(rt);
  resetGamepadConnectionState(rt);

  if (rt.rejectSignal) {
    const reject = rt.rejectSignal;
    rt.rejectSignal = null;
    try {
      reject(cancelledError());
    } catch {
      // ignore
    }
  }

  rt.dc = null;
  rt.remoteDc = null;
  rt.ws = null;
  rt.pc = null;
  rt.dcOpen = false;
  rt.remoteSet = false;
  rt.packedDataSent = false;
  rt.protoVersionPending = false;
  rt.localImSent = false;
  rt.channelTypeSent = false;
  rt.interceptAppSent = false;
  rt.authHandshakeSent = false;
  rt.firstFrameSettingsSent = false;
  rt.firstFrameSettingsLogged = false;
  rt.firstFrameSetupAttempts = 0;
  rt.firstFramePendingLogged = false;
  rt.repeatedProtoVersionLogged = false;
  rt.readyLogged = false;
  rt.resolutionRepeatSent = false;
  rt.playingStatsLogged = false;
  rt.videoPlaying = false;
  stopSuperResolutionRenderer();
  rt.superResolutionEnabled = false;
  rt.superResolutionAutoTried = false;
  rt.videoTrack = null;
  rt.audioTrack = null;
  rt.lastStats = null;
  rt.lastStatsAt = 0;
  rt.localCandidateCount = 0;
  rt.cursorStatus = "";
  rt.cursorIconUrl = "";
  rt.cursorXHotspot = 0;
  rt.cursorYHotspot = 0;
  rt.cursorUnknownLogged = false;
  rt.mediaNotes = new Set();

  try {
    applyGameCursorStyle(rt);
  } catch {
    // ignore cursor reset failures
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
      ui.gameVideo.pause();
      ui.gameVideo.srcObject = null;
    } catch {
      // ignore
    }
    try {
      ui.gameAudio.pause();
      ui.gameAudio.srcObject = null;
    } catch {
      // ignore
    }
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
}

function closeRuntime(rt, { sendExit = true } = {}) {
  if (!rt || rt.closed) return;
  flushFeStatsForClose(rt);
  rt.closed = true;
  if (rt.feStatsTimer) {
    clearInterval(rt.feStatsTimer);
    rt.feStatsTimer = null;
  }
  clearReconnectRuntimeTimers(rt);
  clearRestartTimers(rt);
  rt.reconnectActive = false;
  rt.reconnectFailed = false;
  rt.reconnectInFlight = false;
  rt.restartActive = false;
  teardownConnection(rt, { sendExit });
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
  if (rt.pendingGameData instanceof Map) rt.pendingGameData.clear();
  if (rt.appDataSentSeen instanceof Set) rt.appDataSentSeen.clear();
  if (rt.hostMessageSeen instanceof Set) rt.hostMessageSeen.clear();
  if (rt.hostMessageIgnoredSeen instanceof Set) rt.hostMessageIgnoredSeen.clear();
  if (rt.gameDataSpecialSeen instanceof Set) rt.gameDataSpecialSeen.clear();
  if (rt.noInputKeepAliveSent instanceof Set) rt.noInputKeepAliveSent.clear();
  rt.loginBridgeChain = null;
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

function reportGameSuperResolution(enabled) {
  if (!isGameRole || !api || typeof api.reportGameSuperResolution !== "function") return;
  try {
    const pending = api.reportGameSuperResolution({
      enabled: normalizeSuperResolutionEnabled(enabled),
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // super-resolution reporting must never break gameplay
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
  if (!isRuntimeActive(rt) || rt.closed || gameExiting) return;
  if (rt.exitPromptActive) return;
  const safeReason = sanitizeServerAddressText(String(reason || "游戏连接中断")).slice(0, 200);
  if (rt.reconnectActive) {
    if (rt.reconnectInFlight) handleReconnectAttemptFailure(rt, safeReason);
    return;
  }
  if (rt.reconnectFailed) return;
  const initial = !rt.gameStarted && !rt.videoPlaying;
  if (initial) {
    exitGameWindow(safeReason, { isError: true });
    return;
  }
  startReconnect(rt, safeReason);
}

function handleServerExit(rt, result) {
  if (!isRuntimeActive(rt)) return;
  const parts = [`云端结束游戏 (code=${result.code})`];
  if (result.message) parts.push(String(result.message).slice(0, 160));
  exitGameWindow(parts.join("："), { isError: false });
}

function rotateReconnectLine(rt) {
  const list = sanitizeGsIpList(rt?.target?.gsIpList);
  if (list.length === 0) return "";
  const currentIp = String(rt.target?.ip || "");
  let picked = null;
  try {
    picked = pickNextLine(list, currentIp);
  } catch {
    picked = null;
  }
  if (!picked?.line?.lineIp) return "";
  rt.target.ip = picked.line.lineIp;
  const typeText = picked.line.type
    ? `，${sanitizeServerAddressText(picked.line.type).slice(0, 24)}`
    : "";
  return `线路 ${picked.index + 1}/${picked.total}${typeText}`;
}

function reconnectExhaustedText(reason) {
  if (reason === "window-expired") {
    return `重连超过 ${Math.round(RECONNECT_POLICY.windowMs / 1000)} 秒窗口`;
  }
  if (reason === "max-attempts") {
    return `已达到最大重连次数（${RECONNECT_POLICY.maxAttempts} 次）`;
  }
  return "无法继续重连";
}

function scheduleNextReconnectAttempt(rt, safeReason = "") {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting || rt.exitPromptActive || !rt.reconnectActive) return;
  if (rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
  const plan = planNextReconnectAttempt(rt.reconnectTracker, Date.now());
  if (!plan.allowed) {
    failReconnect(rt, reconnectExhaustedText(plan.reason));
    return;
  }
  const reasonLine = safeReason ? `${safeReason}\n` : "";
  const seconds = Math.max(1, Math.round(plan.delayMs / 1000));
  const message =
    `${reasonLine}第 ${plan.attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连将在 ${seconds} 秒后开始；` +
    `每次连接限时 ${Math.round(RECONNECT_POLICY.attemptTimeoutMs / 1000)} 秒，` +
    `${Math.round(RECONNECT_POLICY.windowMs / 1000)} 秒内未恢复将停止自动重连。`;
  showStageOverlay("连接已断开，正在自动重连", message, {
    spinner: true,
    cancelLabel: "停止并关闭",
    retryLabel: null,
  });
  setStatus(`第 ${plan.attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连准备中...`, "busy");
  refreshStageStatus(rt);
  rt.reconnectTimer = setTimeout(() => {
    rt.reconnectTimer = null;
    if (!isRuntimeActive(rt) || rt.closed || gameExiting || !rt.reconnectActive) return;
    runReconnectAttempt(rt);
  }, plan.delayMs);
}

function runReconnectAttempt(rt) {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting || !rt.reconnectActive) return;
  const plan = planNextReconnectAttempt(rt.reconnectTracker, Date.now());
  if (!plan.allowed) {
    failReconnect(rt, reconnectExhaustedText(plan.reason));
    return;
  }
  const lineText = rotateReconnectLine(rt);
  const attemptNumber = markReconnectAttemptStarted(rt.reconnectTracker);
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  const seq = rt.reconnectAttemptSeq;
  rt.reconnectInFlight = true;
  const trackCurrent = () =>
    isRuntimeActive(rt) &&
    !rt.closed &&
    !gameExiting &&
    rt.reconnectActive &&
    rt.reconnectAttemptSeq === seq;
  logLine(
    `开始第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次自动重连` +
      `${lineText ? `（${lineText}）` : ""}`,
  );
  showStageOverlay(
    "正在重连游戏服务器",
    `${rt.serverLabel || "云端游戏服务器"}，第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连：` +
      `正在建立 WebRTC 连接...${lineText ? `\n${lineText}` : ""}`,
    { spinner: true, cancelLabel: "停止并关闭", retryLabel: null },
  );
  setStatus(`正在第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连...`, "busy");
  reportGameStatus(
    "reconnecting",
    `第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次自动重连：正在建立连接...`,
  );
  refreshStageStatus(rt);

  rt.reconnectAttemptTimeout = setTimeout(() => {
    rt.reconnectAttemptTimeout = null;
    if (!trackCurrent()) return;
    const timeoutSeconds = Math.round(RECONNECT_POLICY.attemptTimeoutMs / 1000);
    logLine(`第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连超时（${timeoutSeconds} 秒）`);
    handleReconnectAttemptFailure(rt, `连接超时（${timeoutSeconds} 秒）`, seq);
  }, RECONNECT_POLICY.attemptTimeoutMs);

  establishConnection(rt, { isReconnect: true, attemptNumber })
    .then(() => {
      if (!trackCurrent()) return;
      // The official SDK clears its per-attempt connect timeout on
      // SERVER_CONNECT_SUCCESS; once the answer is applied the remaining wait
      // is for video, bounded by the 60s reconnect window.
      if (rt.reconnectAttemptTimeout) {
        clearTimeout(rt.reconnectAttemptTimeout);
        rt.reconnectAttemptTimeout = null;
      }
      logLine(`第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连握手已完成，等待画面恢复`);
    })
    .catch((err) => {
      if (!trackCurrent()) return;
      if (err?.cancelled) return;
      const reason = sanitizeServerAddressText(String(err?.message || err)).slice(0, 160);
      handleReconnectAttemptFailure(rt, reason, seq);
    });
}

function handleReconnectAttemptFailure(rt, reason, seq) {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting || !rt.reconnectActive) return;
  if (seq !== undefined && seq !== rt.reconnectAttemptSeq) return;
  if (rt.reconnectInFlight !== true) return;
  const attemptNo = Number(rt.reconnectTracker?.times) || 0;
  if (rt.reconnectAttemptTimeout) {
    clearTimeout(rt.reconnectAttemptTimeout);
    rt.reconnectAttemptTimeout = null;
  }
  rt.reconnectInFlight = false;
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  teardownConnection(rt, { sendExit: false });
  const safeReason = sanitizeServerAddressText(String(reason || "连接失败")).slice(0, 160);
  logLine(`第 ${attemptNo}/${RECONNECT_POLICY.maxAttempts} 次重连失败：${safeReason}`);
  refreshStageStatus(rt);
  scheduleNextReconnectAttempt(rt, safeReason);
}

function startReconnect(rt, reason) {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting) return;
  if (rt.reconnectActive || rt.reconnectFailed) return;
  const safeReason = sanitizeServerAddressText(String(reason || "游戏连接中断")).slice(0, 200);
  logLine(`游戏连接中断：${safeReason}；将按官方策略自动重连`);
  teardownConnection(rt, { sendExit: false });
  beginReconnectCycle(rt, safeReason, { fromUser: false });
}

function beginReconnectCycle(rt, reason, { fromUser = false } = {}) {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting) return;
  if (rt.exitPromptActive) return;
  clearReconnectRuntimeTimers(rt);
  rt.reconnectActive = true;
  rt.reconnectFailed = false;
  rt.reconnectInFlight = false;
  rt.reconnectTracker = createReconnectTracker();
  beginReconnectTracker(rt.reconnectTracker, Date.now());
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  const safeReason = sanitizeServerAddressText(String(reason || "")).slice(0, 160);
  if (fromUser) {
    logLine("用户请求重新连接游戏服务器，开始新的自动重连流程");
  }
  showStageOverlay(
    fromUser ? "正在重新连接游戏服务器" : "连接已断开，正在自动重连",
    `${safeReason ? `${safeReason}\n` : ""}将按官方策略最多尝试 ${RECONNECT_POLICY.maxAttempts} 次，` +
      `每次连接限时 ${Math.round(RECONNECT_POLICY.attemptTimeoutMs / 1000)} 秒；` +
      `${Math.round(RECONNECT_POLICY.windowMs / 1000)} 秒内未恢复将停止自动重连。`,
    { spinner: true, cancelLabel: "停止并关闭", retryLabel: null },
  );
  setStatus("游戏连接中断，正在自动重连...", "busy");
  reportGameStatus("reconnecting", "游戏连接中断，正在自动重连...");
  refreshStageStatus(rt);
  rt.reconnectWindowTimer = setTimeout(() => {
    rt.reconnectWindowTimer = null;
    if (!isRuntimeActive(rt) || rt.closed || !rt.reconnectActive) return;
    failReconnect(rt, `重连超过 ${Math.round(RECONNECT_POLICY.windowMs / 1000)} 秒窗口`);
  }, RECONNECT_POLICY.windowMs);
  scheduleNextReconnectAttempt(rt, safeReason && !fromUser ? safeReason : "");
}

function finishReconnectSuccess(rt) {
  if (!isRuntimeActive(rt) || rt.closed || rt.exitPromptActive || !rt.reconnectActive) return false;
  const attempts = Number(rt.reconnectTracker?.times) || 0;
  clearReconnectRuntimeTimers(rt);
  rt.reconnectActive = false;
  rt.reconnectFailed = false;
  rt.reconnectInFlight = false;
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  resetReconnectTracker(rt.reconnectTracker);
  logLine(`自动重连成功（共尝试 ${attempts} 次）`);
  startGamepadLoop(rt);
  refreshStageStatus(rt);
  return true;
}

function failReconnect(rt, reason) {
  if (!isRuntimeActive(rt) || rt.closed || gameExiting || rt.exitPromptActive) return;
  const safeReason = sanitizeServerAddressText(String(reason || "自动重连失败")).slice(0, 180);
  clearReconnectRuntimeTimers(rt);
  rt.reconnectActive = false;
  rt.reconnectInFlight = false;
  rt.reconnectFailed = true;
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  resetReconnectTracker(rt.reconnectTracker);
  teardownConnection(rt, { sendExit: false });
  logLine(`自动重连失败：${safeReason}`);
  setStatus("重连失败", "error");
  reportGameStatus("error", `自动重连失败：${safeReason}`);
  showStageOverlay(
    "重连失败",
    `已停止自动重连：${safeReason}\n可以点击「重试连接」重新开始连接，或点击「退出游戏」关闭窗口。`,
    { spinner: false, cancelLabel: "退出游戏", retryLabel: "重试连接" },
  );
  refreshStageStatus(rt);
}

function retryReconnectFromOverlay() {
  if (!isGameRole || gameExiting) return;
  const rt = runtime;
  if (!rt || rt.closed || !isRuntimeActive(rt) || !rt.reconnectFailed) return;
  clearReconnectRuntimeTimers(rt);
  rt.reconnectFailed = false;
  teardownConnection(rt, { sendExit: false });
  logLine("用户点击「重试连接」，重新开始自动重连流程");
  beginReconnectCycle(rt, "用户请求重新连接", { fromUser: true });
}

// ---------------------------------------------------------------------------
// GameRestart (cloud-initiated game restart) + RestartGame helper
// ---------------------------------------------------------------------------

function getVideoDecodedFrames() {
  const video = ui.gameVideo;
  if (!video) return 0;
  try {
    const quality =
      typeof video.getVideoPlaybackQuality === "function" ? video.getVideoPlaybackQuality() : null;
    const total = Number(quality?.totalVideoFrames);
    if (Number.isFinite(total)) return total;
  } catch {
    // fall through to legacy counters
  }
  const legacy = Number(video.webkitDecodedFrameCount);
  if (Number.isFinite(legacy)) return legacy;
  const current = Number(video.currentTime);
  return Number.isFinite(current) ? Math.floor(current * 1000) : 0;
}

function showRestartOverlay(rt) {
  const code = rt.restartCode === null || rt.restartCode === undefined ? "?" : rt.restartCode;
  const messageText = rt.restartMessage ? `，${rt.restartMessage}` : "";
  const detail = rt.reconnectActive
    ? "自动重连进行中，连接恢复后将继续等待游戏画面..."
    : "正在等待游戏画面恢复，请稍候...";
  showStageOverlay(
    "云端正在重新启动游戏",
    `云端通知重启游戏（code=${code}${messageText}）\n${detail}`,
    { spinner: true, cancelLabel: "退出游戏", retryLabel: null },
  );
}

function startRestartPoll(rt) {
  if (!rt || rt.closed || rt.restartPollTimer) return;
  rt.restartPollTimer = setInterval(() => pollRestartProgress(rt), 250);
}

function finishRestartSuccess(rt, elapsed = 0, frames = 0) {
  if (!rt || rt.closed || rt.exitPromptActive || !rt.restartActive) return;
  rt.restartActive = false;
  clearRestartTimers(rt);
  rt.restartNeedsBaseline = false;
  rt.restartBaselineFrames = -1;
  rt.restartLastFrames = -1;
  rt.restartLastAdvanceAt = 0;
  if (!rt.restartSuccessLogged) {
    rt.restartSuccessLogged = true;
    logLine(
      `云端重启成功（重启后超过 2 秒且视频帧仍在推进，code=${rt.restartCode ?? "?"}，` +
        `等待 ${Math.round(elapsed)}ms，frames=${frames}）`,
    );
  }
  if (!rt.reconnectActive && !rt.reconnectFailed) {
    hideStageOverlay();
    setStatus("游戏画面已恢复", "ok");
    reportGameStatus("streaming", "云端重启成功，游戏画面已恢复");
  }
  startGamepadLoop(rt);
  refreshStageStatus(rt);
}

function pollRestartProgress(rt) {
  if (!rt || rt.closed || !isRuntimeActive(rt) || !rt.restartActive) {
    clearRestartPollTimer(rt);
    return;
  }
  if (rt.reconnectActive || !rt.videoPlaying) return;
  const frames = getVideoDecodedFrames();
  if (rt.restartNeedsBaseline || rt.restartBaselineFrames < 0) {
    rt.restartNeedsBaseline = false;
    rt.restartBaselineFrames = frames;
    rt.restartLastFrames = frames;
    rt.restartLastAdvanceAt = 0;
    return;
  }
  const now = Date.now();
  if (frames > rt.restartLastFrames) {
    rt.restartLastFrames = frames;
    rt.restartLastAdvanceAt = now;
  }
  const elapsed = now - rt.restartStartedAt;
  const recentlyAdvancing = rt.restartLastAdvanceAt > 0 && now - rt.restartLastAdvanceAt <= 1000;
  if (elapsed > 2000 && frames > rt.restartBaselineFrames && recentlyAdvancing) {
    finishRestartSuccess(rt, elapsed, frames);
  }
}

function handleRestartTimeout(rt) {
  if (!rt || rt.closed || rt.exitPromptActive || !rt.restartActive) return;
  rt.restartActive = false;
  clearRestartTimers(rt);
  rt.restartNeedsBaseline = false;
  rt.restartBaselineFrames = -1;
  rt.restartLastFrames = -1;
  rt.restartLastAdvanceAt = 0;
  logLine("云端重启等待超时（超过 5 分钟未恢复画面）");
  if (!rt.reconnectActive && !rt.reconnectFailed) {
    setStatus("云游戏启动超时", "error");
    reportGameStatus("error", "云游戏启动超时，请稍后重试或联系客服支持。");
    showStageOverlay(
      "云游戏启动超时",
      "云游戏启动超时，请稍后重试或联系客服支持。",
      { spinner: false, cancelLabel: "退出游戏", retryLabel: null },
    );
  }
  refreshStageStatus(rt);
}

function handleGameRestart(rt, result) {
  if (!isRuntimeActive(rt) || rt.closed || rt.exitPromptActive) return;
  const now = Date.now();
  rt.restartActive = true;
  rt.restartRequestedAt = now;
  rt.restartStartedAt = now;
  rt.restartCode = result?.code ?? null;
  rt.restartMessage = String(result?.message ?? "").slice(0, 160);
  rt.restartSuccessLogged = false;
  rt.restartBaselineFrames = -1;
  rt.restartLastFrames = -1;
  rt.restartLastAdvanceAt = 0;
  rt.restartNeedsBaseline = true;
  if (rt.restartRequestTimer) {
    clearTimeout(rt.restartRequestTimer);
    rt.restartRequestTimer = null;
  }
  clearRestartTimers(rt);
  releaseAllInputs(rt);
  logLine(
    `云端通知重启游戏 (code=${rt.restartCode ?? "?"}` +
      `${rt.restartMessage ? `，${rt.restartMessage}` : ""})；已暂停输入并等待画面恢复`,
  );
  showRestartOverlay(rt);
  setStatus("云端游戏正在重启...", "busy");
  reportGameStatus(
    "restarting",
    `云端通知重启游戏（code=${rt.restartCode ?? "?"}），正在等待画面恢复...`,
  );
  if (!rt.reconnectActive && rt.videoPlaying) {
    const baseline = getVideoDecodedFrames();
    rt.restartNeedsBaseline = false;
    rt.restartBaselineFrames = baseline;
    rt.restartLastFrames = baseline;
    rt.restartLastAdvanceAt = 0;
  }
  startRestartPoll(rt);
  rt.restartTimer = setTimeout(() => {
    rt.restartTimer = null;
    handleRestartTimeout(rt);
  }, 300000);
  refreshStageStatus(rt);
}

function requestRestartGame(rt) {
  if (!isRuntimeActive(rt) || rt.closed || rt.restartActive) return false;
  if (!canSendGameInput(rt)) return false;
  let bytes;
  try {
    bytes = buildRestartGameCmdBytes();
  } catch (err) {
    logLine(`构造 RestartGame 失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!sendDcBytes(rt, bytes)) {
    logLine("发送 RestartGame 失败：数据通道不可用");
    return false;
  }
  rt.restartRequestedAt = Date.now();
  logLine("已向云端发送重启游戏请求（RestartGame）");
  if (rt.restartRequestTimer) clearTimeout(rt.restartRequestTimer);
  rt.restartRequestTimer = setTimeout(() => {
    rt.restartRequestTimer = null;
    if (!isRuntimeActive(rt) || rt.closed) return;
    logLine("重启消息接收超时（RestartGame 3 秒内未收到云端回复）");
    reportGameStatus("error", "重启消息接收超时（RestartGame 3 秒内未收到云端回复）");
  }, 3000);
  return true;
}

// ---------------------------------------------------------------------------
// Gamepad runtime (CtrlMsgV2 / legacy CtrlMsg, connect/disconnect, vibration)
// ---------------------------------------------------------------------------

function isGamepadLoopAllowed(rt) {
  return Boolean(
    rt && isRuntimeActive(rt) && !rt.closed && !gameExiting && !rt.exitPromptActive && rt.pc,
  );
}

function stopGamepadLoop(rt) {
  const gp = rt?.gamepad;
  if (!gp) return;
  if (gp.rafId) {
    try {
      cancelAnimationFrame(gp.rafId);
    } catch {
      // ignore
    }
    gp.rafId = 0;
  }
  gp.loopRunning = false;
}

function scheduleGamepadFrame(rt) {
  const gp = rt?.gamepad;
  if (!gp || !gp.loopRunning) return;
  if (typeof requestAnimationFrame !== "function") {
    gp.loopRunning = false;
    return;
  }
  gp.rafId = requestAnimationFrame(() => {
    gp.rafId = 0;
    if (!gp.loopRunning || !isGamepadLoopAllowed(rt)) {
      gp.loopRunning = false;
      return;
    }
    try {
      pollGamepads(rt);
    } catch (err) {
      if (!gp.pollErrorLogged) {
        gp.pollErrorLogged = true;
        logLine(`手柄轮询失败：${String(err?.message || err).slice(0, 120)}`);
      }
    }
    scheduleGamepadFrame(rt);
  });
}

function startGamepadLoop(rt) {
  const gp = rt?.gamepad;
  if (!gp || gp.loopRunning || !isGamepadLoopAllowed(rt)) return;
  gp.loopRunning = true;
  scheduleGamepadFrame(rt);
}

function resetGamepadConnectionState(rt, { keepLoop = false } = {}) {
  if (!rt) return;
  if (!keepLoop) stopGamepadLoop(rt);
  if (!rt.gamepad) {
    rt.gamepad = createGamepadRuntimeState();
    return;
  }
  const gp = rt.gamepad;
  gp.rawByIndex = new Map();
  gp.normalizedByIndex = new Map();
  gp.connectedSeen = new Set();
  gp.connectedInfo = new Map();
  gp.newPs4Cache = {};
  gp.newXboxCache = {};
  gp.legacyPs4Cache = {};
  gp.legacyXboxCache = {};
  gp.deviceType = null;
  gp.deviceIdentity = null;
  gp.deviceIdentityKey = "";
  gp.deviceTypeLogged = "";
  gp.deviceTypeSent = "";
}

function canSendGamepadInput(rt) {
  return Boolean(
    rt &&
      !rt.closed &&
      rt.videoPlaying &&
      !rt.reconnectActive &&
      !rt.restartActive &&
      !rt.exitPromptActive &&
      canCaptureInput(rt),
  );
}

function formatUsbId(id) {
  return Number.isInteger(id) ? `0x${id.toString(16).padStart(4, "0")}` : "未知";
}

function describeGamepadIdentityLabel(identity) {
  if (!identity) return "未连接手柄";
  const rawId = formatGamepadIdForLog(identity.id) || "无系统标识";
  const family =
    identity.playStationModel === "ps5"
      ? "PlayStation 5"
      : identity.family === "ps"
        ? "PlayStation"
        : identity.family === "xbox"
          ? "Xbox"
          : "通用控制器";
  const ids =
    Number.isInteger(identity.vendorId) && Number.isInteger(identity.productId)
      ? `VID=${formatUsbId(identity.vendorId)} PID=${formatUsbId(identity.productId)}`
      : "系统未提供 VID/PID";
  return `${family}（系统识别=${rawId}，${ids}）`;
}

function sendGamepadDeviceChange(rt, identity, { reason = "" } = {}) {
  if (!rt || rt.closed) return false;
  const info = identity && typeof identity === "object" ? identity : null;
  const key = gamepadDeviceIdentityKey(info);
  let payload;
  try {
    payload = JSON.stringify(buildGamepadDeviceChangePayload(info));
  } catch {
    return false;
  }
  const label = describeGamepadIdentityLabel(info);
  const sent = sendAppDataWithKey(rt, "OnGamePadDeviceChange", payload, {
    label: "OnGamePadDeviceChange",
  });
  if (!sent) return false;
  if (rt.gamepad) rt.gamepad.deviceTypeSent = key;
  if (!rt.gamepadReplyLogged || rt.gamepadReplyLoggedType !== key) {
    rt.gamepadReplyLogged = true;
    rt.gamepadReplyLoggedType = key;
    logLine(`已回复手柄设备状态（OnGamePadDeviceChange：${label}）`);
  }
  return true;
}

function applyGamepadDetectedType(rt, identity, sendAllowed) {
  const gp = rt?.gamepad;
  if (!gp) return;
  const info = identity && typeof identity === "object" ? identity : null;
  const key = gamepadDeviceIdentityKey(info);
  const label = describeGamepadIdentityLabel(info);
  if (key !== gp.deviceIdentityKey) {
    gp.deviceType = info?.type ?? null;
    gp.deviceIdentity = info;
    gp.deviceIdentityKey = key;
    gp.deviceTypeLogged = key;
    logLine(`检测到手柄：${label}`);
    if (sendAllowed) sendGamepadDeviceChange(rt, info, { reason: "detect" });
    return;
  }
  if (sendAllowed && gp.deviceTypeSent !== key) {
    sendGamepadDeviceChange(rt, info, { reason: "sync" });
  }
}

function sendGamepadConnect(rt, idx, rawPad) {
  const gp = rt?.gamepad;
  if (!gp) return false;
  const padTypeId = resolveGamepadPadTypeId(rawPad?.id, rt.gsInfo);
  const isPs =
    padTypeId === GAME_PAD_TYPE.PS4_DEVICE_ID || padTypeId === GAME_PAD_TYPE.PS5_DEVICE_ID;
  const padTypeLabel = isPs ? "PlayStation" : "Xbox";
  let bytes;
  try {
    bytes = encodeCtrlMsgV2([gamepadConnectV2Entry(true, idx, padTypeId)]);
  } catch (err) {
    logLine(`编码手柄连接失败：${String(err?.message || err).slice(0, 120)}`);
    return false;
  }
  if (!sendDcBytes(rt, bytes)) return false;
  noteInputSent(rt, "gamepad", bytes.length);
  gp.connectedSeen.add(idx);
  gp.connectedInfo.set(idx, { padTypeId, ps4: isPs });
  const useV2 = Number(rt.gsInfo?.input_ver) >= 2;
  if (useV2) {
    if (isPs) gp.newPs4Cache[idx] = createZeroPs4State();
    else gp.newXboxCache[idx] = createZeroXboxState();
  } else {
    delete gp.legacyPs4Cache[idx];
    delete gp.legacyXboxCache[idx];
  }
  logLine(
    `手柄已连接（index=${idx}，系统识别=${formatGamepadIdForLog(rawPad?.id) || "未知"}，协议类型=${padTypeLabel}，协议=${
      useV2 ? "CtrlMsgV2" : "CtrlMsg"
    }）`,
  );
  return true;
}

function disconnectGamepadIndex(rt, idx) {
  const gp = rt?.gamepad;
  if (!gp) return;
  const info = gp.connectedInfo.get(idx);
  const padTypeId = info?.padTypeId || GAME_PAD_TYPE.XBOX_DEVICE_ID;
  let sent = false;
  try {
    const bytes = encodeCtrlMsgV2([gamepadConnectV2Entry(false, idx, padTypeId)]);
    sent = sendDcBytes(rt, bytes);
    if (sent) noteInputSent(rt, "gamepad", bytes.length);
  } catch {
    sent = false;
  }
  gp.connectedSeen.delete(idx);
  gp.connectedInfo.delete(idx);
  delete gp.newPs4Cache[idx];
  delete gp.newXboxCache[idx];
  delete gp.legacyPs4Cache[idx];
  delete gp.legacyXboxCache[idx];
  logLine(`手柄已断开（index=${idx}，disconnect=${sent ? "已发送" : "未发送"}）`);
}

function pollGamepads(rt) {
  const gp = rt?.gamepad;
  if (!gp || rt.closed || !isRuntimeActive(rt)) return;
  let collected;
  try {
    collected = collectGamepads(navigator, []);
  } catch (err) {
    if (!gp.pollErrorLogged) {
      gp.pollErrorLogged = true;
      logLine(`读取浏览器手柄失败：${String(err?.message || err).slice(0, 120)}`);
    }
    return;
  }
  const rawByIndex = new Map();
  const normalizedByIndex = new Map();
  for (const pad of collected) {
    if (!pad || pad.connected === false) continue;
    const idx = Number(pad.index);
    if (!Number.isInteger(idx) || idx < 0) continue;
    rawByIndex.set(idx, pad);
    try {
      const normalized = normalizeGamepad(pad);
      if (normalized) normalizedByIndex.set(idx, normalized);
    } catch {
      // ignore malformed pad snapshots
    }
  }
  gp.rawByIndex = rawByIndex;
  gp.normalizedByIndex = normalizedByIndex;
  const identity = findGamepadIdentity(Array.from(rawByIndex.values()));
  const canSend = canSendGamepadInput(rt);
  applyGamepadDetectedType(rt, identity, canSend);
  if (!canSend) return;

  for (const idx of Array.from(gp.connectedSeen)) {
    if (!rawByIndex.has(idx)) disconnectGamepadIndex(rt, idx);
  }
  const useV2 = Number(rt.gsInfo?.input_ver) >= 2;
  for (const [idx, rawPad] of rawByIndex.entries()) {
    const pad = normalizedByIndex.get(idx);
    if (!pad) continue;
    if (!gp.connectedSeen.has(idx)) {
      if (!sendGamepadConnect(rt, idx, rawPad)) continue;
    }
    const info = gp.connectedInfo.get(idx);
    const isPs = Boolean(info?.ps4);

    if (useV2) {
      if (isPs) {
        let state;
        try {
          state = readPs4NewState(pad);
        } catch {
          continue;
        }
        const prev = gp.newPs4Cache[idx] || createZeroPs4State();
        if (sameGamepadState(prev, state)) continue;
        let bytes;
        try {
          bytes = encodeCtrlMsgV2([ps4CtrlMsgV2Entry(state, idx)]);
        } catch {
          continue;
        }
        if (!sendDcBytes(rt, bytes)) continue;
        noteInputSent(rt, "gamepad", bytes.length);
        gp.newPs4Cache[idx] = { ...state };
      } else {
        let state;
        try {
          state = readXboxNewState(pad);
        } catch {
          continue;
        }
        const prev = gp.newXboxCache[idx] || createZeroXboxState();
        if (sameGamepadState(prev, state)) continue;
        let bytes;
        try {
          bytes = encodeCtrlMsgV2([xboxCtrlMsgV2Entry(state, idx)]);
        } catch {
          continue;
        }
        if (!sendDcBytes(rt, bytes)) continue;
        noteInputSent(rt, "gamepad", bytes.length);
        gp.newXboxCache[idx] = { ...state };
      }
    } else {
      let result;
      try {
        result = isPs
          ? computeLegacyPs4Transitions(gp.legacyPs4Cache[idx], pad, idx)
          : computeLegacyXboxTransitions(gp.legacyXboxCache[idx], pad, idx);
      } catch {
        continue;
      }
      const entries = Array.isArray(result?.entries) ? result.entries : [];
      if (isPs) gp.legacyPs4Cache[idx] = result.next;
      else gp.legacyXboxCache[idx] = result.next;
      for (const entry of entries) {
        let bytes;
        try {
          bytes = encodeCtrlMsg([xinputEntry(entry)]);
        } catch {
          break;
        }
        if (!sendDcBytes(rt, bytes)) break;
        noteInputSent(rt, "gamepad", bytes.length);
      }
    }
  }
}

function handleGamepadDisconnected(rt, gamepad) {
  const gp = rt?.gamepad;
  if (!gp || !gamepad) return false;
  const idx = Number(gamepad.index);
  if (!Number.isInteger(idx) || idx < 0) return false;
  gp.rawByIndex.delete(idx);
  gp.normalizedByIndex.delete(idx);
  if (!gp.connectedSeen.has(idx)) return false;
  disconnectGamepadIndex(rt, idx);
  const identity = findGamepadIdentity(Array.from(gp.rawByIndex.values()));
  applyGamepadDetectedType(rt, identity, canSendGamepadInput(rt));
  return true;
}

function sendGamepadReply(rt) {
  if (!rt || rt.closed) return false;
  let identity = null;
  let rawPads = [];
  try {
    const collected = collectGamepads(navigator, []);
    rawPads = collected.filter((pad) => pad && pad.connected !== false);
    identity = findGamepadIdentity(rawPads);
  } catch {
    identity = rt.gamepad?.deviceIdentity ?? null;
  }
  if (rt.gamepad) {
    rt.gamepad.deviceType = identity?.type ?? null;
    rt.gamepad.deviceIdentity = identity;
    rt.gamepad.deviceIdentityKey = gamepadDeviceIdentityKey(identity);
  }
  const ok = sendGamepadDeviceChange(rt, identity, { reason: "reply" });
  if (!ok) return false;
  if (rt.gamepad && rawPads.length > 0) {
    // Keep cached pad maps aligned with this immediate reply.
    const rawByIndex = new Map();
    const normalizedByIndex = new Map();
    for (const rawPad of rawPads) {
      const idx = Number(rawPad.index);
      if (!Number.isInteger(idx) || idx < 0) continue;
      rawByIndex.set(idx, rawPad);
      try {
        const normalized = normalizeGamepad(rawPad);
        if (normalized) normalizedByIndex.set(idx, normalized);
      } catch {
        // ignore malformed pad snapshot
      }
    }
    rt.gamepad.rawByIndex = rawByIndex;
    rt.gamepad.normalizedByIndex = normalizedByIndex;
  }
  return true;
}

function handleGamepadVibration(rt, index, weakRaw, strongRaw) {
  const gp = rt?.gamepad;
  if (!gp) return;
  const parsedIndex = Number(index);
  const idx = Number.isInteger(parsedIndex) && parsedIndex >= 0 ? parsedIndex : 0;
  const effect = parseVibrationEffect(`${weakRaw ?? ""}|${strongRaw ?? ""}`);
  const key = `${idx}:${effect.weak}:${effect.strong}`;
  const pad = gp.rawByIndex.get(idx);
  const actuator = pad?.vibrationActuator;
  if (!actuator || typeof actuator.playEffect !== "function") {
    if (!gp.vibrationIgnoredSeen.has(key)) {
      if (gp.vibrationIgnoredSeen.size >= 40) gp.vibrationIgnoredSeen.clear();
      gp.vibrationIgnoredSeen.add(key);
      logLine(
        `收到云端手柄震动（index=${idx}，weak=${effect.weak}，strong=${effect.strong}），` +
          "当前手柄不支持震动或未连接",
      );
    }
    return;
  }
  const options = buildVibrationPlayEffectOptions(effect.weak, effect.strong);
  if (!gp.vibrationLoggedSeen.has(key)) {
    if (gp.vibrationLoggedSeen.size >= 40) gp.vibrationLoggedSeen.clear();
    gp.vibrationLoggedSeen.add(key);
    logLine(
      `收到云端手柄震动（index=${idx}，weak=${effect.weak}，strong=${effect.strong}），已转发到震动执行器`,
    );
  }
  try {
    const pending = actuator.playEffect("dual-rumble", options);
    if (pending && typeof pending.catch === "function") {
      pending.catch((err) => {
        if (!gp.vibrationErrorLogged) {
          gp.vibrationErrorLogged = true;
          logLine(`手柄震动播放失败：${String(err?.message || err).slice(0, 120)}`);
        }
      });
    }
  } catch (err) {
    if (!gp.vibrationErrorLogged) {
      gp.vibrationErrorLogged = true;
      logLine(`手柄震动播放失败：${String(err?.message || err).slice(0, 120)}`);
    }
  }
}

function applySwapGsInfo(rt, result) {
  if (!rt || rt.closed) return;
  if (!result?.valid || !result.info) {
    if (markHostMessageOnce(rt, "gs_info:invalid")) {
      logLine("云端 swap_gs_info 缺少 function 字段或格式无效，保持当前手柄协议配置");
    }
    return;
  }
  const prev = normalizeGsInfo(rt.gsInfo);
  const next = normalizeGsInfo(result.info);
  const prevText = formatGsInfo(prev);
  const nextText = formatGsInfo(next);
  const protocolChanged =
    prev.ps4 !== next.ps4 ||
    prev.ps5 !== next.ps5 ||
    prev.input_ver !== next.input_ver;
  rt.gsInfo = next;
  if (rt.gsInfoLoggedKey !== nextText) {
    rt.gsInfoLoggedKey = nextText;
    logLine(`云端下发 swap_gs_info：${nextText}`);
  }
  if (protocolChanged) {
    resetGamepadConnectionState(rt, { keepLoop: true });
    startGamepadLoop(rt);
    refreshStageStatus(rt);
  }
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
  if (!rt || !rt.sdkData) return;
  const useAuth = Boolean(rt.gameStarted && rt.sdkData.gsmToken);
  if (!useAuth && !rt.sdkData.packedData) {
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
  if (useAuth) {
    let authV2;
    let auth;
    try {
      authV2 = buildAuthV2CmdBytes(sdpInfo);
      auth = buildAuthCmdBytes(
        rt.sdkData.gsmToken,
        rt.options?.codecType,
        rt.sdkData.userId,
      );
    } catch (err) {
      logLine(`构造 authV2/auth 失败：${String(err?.message || err).slice(0, 140)}`);
      return;
    }
    if (!sendDcBytes(rt, authV2)) {
      logLine("发送 authV2 失败，等待下次 protoVersion 重试");
      return;
    }
    if (!sendDcBytes(rt, auth)) {
      logLine("发送 auth 失败，等待下次 protoVersion 重试");
      return;
    }
    rt.authHandshakeSent = true;
    rt.packedDataSent = true;
    rt.protoVersionPending = false;
    if (rt.readyTimer) {
      clearInterval(rt.readyTimer);
      rt.readyTimer = null;
    }
    logLine(
      `已按官方重连流程发送 authV2 / auth（SDPInfo，按启动器分辨率 ${sdpVideoWidth}×${sdpVideoHeight}；登录令牌不记录）`,
    );
    showStageOverlay(
      rt.reconnectActive ? "正在重连游戏服务器" : "已进入游戏会话",
      rt.reconnectActive
        ? "重连握手数据（authV2 / auth）已发送，等待游戏画面恢复..."
        : "握手数据已确认，正在等待视频流...",
      { spinner: true, cancelLabel: rt.reconnectActive ? "停止并关闭" : null },
    );
    startFeStatsReport(rt);
    refreshStageStatus(rt);
    maybeSendFirstFrameSetup(rt, "packed-data");
    return;
  }
  let cmd;
  try {
    cmd = buildPackedDataCmdBytes(rt.sdkData.packedData, sdpInfo);
  } catch (err) {
    logLine(`构造 PackedData 失败：${err?.message || err}`);
    return;
  }
  if (sendDcBytes(rt, cmd)) {
    rt.packedDataSent = true;
    rt.protoVersionPending = false;
    if (rt.readyTimer) {
      clearInterval(rt.readyTimer);
      rt.readyTimer = null;
    }
    logLine(`已发送 PackedData（SDPInfo 握手，按启动器分辨率 ${sdpVideoWidth}×${sdpVideoHeight}）`);
    showStageOverlay(
      rt.reconnectActive ? "正在重连游戏服务器" : "已进入游戏会话",
      rt.reconnectActive
        ? "重连握手数据已发送，等待游戏画面恢复..."
        : "握手数据已确认，正在等待视频流...",
      { spinner: true, cancelLabel: rt.reconnectActive ? "停止并关闭" : null },
    );
    startFeStatsReport(rt);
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

function getBitrateRangeOption(rt) {
  return rt?.options?.bitrateRange ?? state.currentOptions?.bitrateRange;
}

function getBitrateGearRange(rt, gearValue) {
  const info = getBitrateGearRangeInfo(
    gearValue ??
      rt?.options?.bitrateGear ??
      state.currentOptions?.bitrateGear ??
      WELINK.launch.defaultBitRateGear,
    { bitrateRange: getBitrateRangeOption(rt) },
  );
  return {
    gear: info.gear,
    label: info.label,
    estimatedMBPerMinute: info.estimatedMBPerMinute,
    upperLimit: info.upperLimit,
    lowerLimit: info.lowerLimit,
    customRange: info.customRange,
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
    const officialRange = getBitrateGearInfo(gear.gear);
    const customNote = gear.customRange
      ? `（实验动态码率 ${gear.customRange.min}–${gear.customRange.max} kbps，官方 ${officialRange.lowerLimit}–${officialRange.upperLimit} kbps）`
      : "";
    logLine(
      `已按官方首帧流程发送设置：画质「${gear.label}」${customNote}，码率上限/下限 ${gear.upperLimit}/${gear.lowerLimit} kbps，` +
        `FPS=${fps}，启动器分辨率 ${physical.width}×${physical.height}`,
    );
  }
  updateQualityUi(rt);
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
  const bitrateRange = getBitrateRangeOption(rt);
  const next = getBitrateGearRangeInfo(gear, { bitrateRange });
  const previous = getBitrateGearRangeInfo(
    rt.options?.bitrateGear ?? state.currentOptions?.bitrateGear,
    { bitrateRange },
  );
  const sameGear = next.gear === previous.gear;
  let packets;
  try {
    packets = buildQualitySwitchPackets(next.gear, { bitrateRange });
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

function toggleQualityPanel() {
  const rt = runtime;
  if (!rt || rt.closed || !ui.stageQuality || ui.stageQuality.hidden) return;
  if (isRelativeMouseMode(rt) || !ui.btnQualityToggle || !ui.stageQualityPanel) return;
  blurStageUiFocus();
  const open = ui.stageQualityPanel.hidden;
  ui.stageQualityPanel.hidden = !open;
  ui.btnQualityToggle.setAttribute("aria-expanded", String(open));
}

function selectQualityGear(gear) {
  const rt = runtime;
  if (!rt || rt.closed) return;
  if (isRelativeMouseMode(rt)) return;
  blurStageUiFocus();
  if (!applyQualityGear(rt, gear)) updateQualityUi(rt);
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
  addFeGameData(rt.feStats, { keyed: Boolean(keyText), index, now: Date.now() });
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

function cleanClipboardText(value) {
  return String(value ?? "").replace(/\0/g, "");
}

// Game/server -> OS clipboard requests (official ClipBoardCopy, ClipBoard,
// OnOthers clipboard, ARM_CLIP_DATA0). Only sanitized outcome metadata is ever
// logged; never the copied text.
async function writeGameClipboard(rt, rawText, label) {
  if (!rt || rt.closed || !isRuntimeActive(rt)) return false;
  const source = String(label || "未知来源").slice(0, 32);
  const text = cleanClipboardText(rawText);
  if (!text) {
    if (markHostMessageOnce(rt, `clipboard-empty:${source}`)) {
      logLine(`收到剪贴板写入请求（${source}），内容为空，已忽略（内容不记录）`);
    }
    return false;
  }
  if (text.length > MAX_CLIPBOARD_TEXT_CHARS) {
    if (markHostMessageOnce(rt, `clipboard-long:${source}`)) {
      logLine(
        `收到剪贴板写入请求（${source}），内容过长（${text.length} 字符），已忽略（内容不记录）`,
      );
    }
    return false;
  }
  if (!api || typeof api.writeClipboardText !== "function") {
    if (markHostMessageOnce(rt, `clipboard-napi:${source}`)) {
      logLine(`写入系统剪贴板失败（${source}：预加载接口缺少 writeClipboardText；内容不记录）`);
    }
    return false;
  }
  let res;
  try {
    res = await api.writeClipboardText(text);
  } catch {
    res = { ok: false, error: { kind: "invoke_failed" } };
  }
  if (!rt || rt.closed || !isRuntimeActive(rt)) return false;
  if (res?.ok) {
    if (markHostMessageOnce(rt, `clipboard-ok:${source}`)) {
      logLine(`游戏请求复制文本（${source}），已写入系统剪贴板（${text.length} 字符，内容不记录）`);
    }
    return true;
  }
  const kind =
    String(res?.error?.kind || "write_failed")
      .replace(/[^A-Za-z0-9_.:-]/g, "")
      .slice(0, 40) || "write_failed";
  if (markHostMessageOnce(rt, `clipboard-fail:${source}:${kind}`)) {
    logLine(`写入系统剪贴板失败（${source}，错误类型 ${kind}；内容不记录）`);
  }
  return false;
}

function sanitizeExitPromptContent(value) {
  const s = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "退出游戏";
  return s.length > 500 ? `${s.slice(0, 499)}…` : s;
}

// Official ExitGame modal: parse JSON Content (fallback "退出游戏"), show a
// non-closable prompt, release input/mouse lock, and on confirm reuse the
// existing stop flow (closeRuntime sendExit -> exitGameWindow -> launcher).
function handleGameExitRequest(rt, content) {
  if (!rt || !isRuntimeActive(rt) || rt.closed || gameExiting || rt.exitPromptActive) return;
  const message = sanitizeExitPromptContent(content);
  rt.exitPromptActive = true;
  rt.exitPromptMessage = message;
  clearReconnectRuntimeTimers(rt);
  rt.reconnectActive = false;
  rt.reconnectInFlight = false;
  rt.reconnectAttemptSeq = (Number(rt.reconnectAttemptSeq) || 0) + 1;
  clearRestartTimers(rt);
  rt.restartActive = false;
  stopGamepadLoop(rt);
  releaseAllInputs(rt);
  if (state.mouseLocked) void setMouseLockState(false);
  else applyGameCursorStyle(rt);
  logLine(`游戏请求退出（ExitGame）：${message}`);
  setStatus("游戏请求退出", "busy");
  reportGameStatus("info", "游戏请求退出");
  showStageOverlay("游戏请求退出", message, {
    spinner: false,
    cancelLabel: "退出游戏",
    retryLabel: null,
    exitPrompt: true,
  });
  refreshStageStatus(rt);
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
    case "ClipBoardCopy": {
      const payload = parseGameMessageJson(bytes);
      const copyText = payload && typeof payload.CopyText === "string" ? payload.CopyText : "";
      if (!copyText) {
        if (markHostMessageOnce(rt, "clipboard-invalid:ClipBoardCopy")) {
          logLine("收到剪贴板写入请求（ClipBoardCopy），消息格式无效或内容为空，已忽略（内容不记录）");
        }
        return;
      }
      void writeGameClipboard(rt, copyText, "ClipBoardCopy");
      return;
    }
    case "ExitGame": {
      const payload = parseGameMessageJson(bytes);
      const rawContent = payload && typeof payload.Content === "string" ? payload.Content : "";
      handleGameExitRequest(rt, rawContent.trim() ? rawContent : "退出游戏");
      return;
    }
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

function handleRawGameDataBytes(rt, bytes, { countInternal = false } = {}) {
  const result = classifyRawGameData(bytes);
  if (!result || result.kind === "empty" || result.kind === "ignore") return;
  if (countInternal && isInternalRawGameDataKind(result.kind)) {
    recordFeInternalData(rt.feStats);
  }
  if (result.kind === "message") {
    handleGameMessageText(rt, result.text);
    return;
  }
  if (result.kind === "clipboard") {
    void writeGameClipboard(rt, result.text, "ARM_CLIP_DATA0");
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
    recordFeIncomingData(rt.feStats, { keyed: false, internal: false });
    if (markHostMessageOnce(rt, "business:parse-error")) logLine("解析游戏业务数据失败，内容已忽略");
    return;
  }
  if (part.kind === "keyed") {
    recordFeIncomingData(rt.feStats, { keyed: true, internal: false });
    handleKeyedGameData(rt, part.key, part.data);
  } else if (part.kind === "unkeyed") {
    const classified = classifyRawGameData(part.data);
    recordFeIncomingData(rt.feStats, {
      keyed: false,
      internal: isInternalRawGameDataKind(classified?.kind),
    });
    handleRawGameDataBytes(rt, part.data);
  } else if (part.kind === "trans") {
    recordFeIncomingData(rt.feStats, { keyed: false, internal: true });
    if (markHostMessageOnce(rt, "business:trans")) {
      logLine("收到 TRANS_PROTOBUF 游戏业务数据（本实验版忽略）");
    }
  } else {
    recordFeIncomingData(rt.feStats, { keyed: false, internal: false });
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
        logLine("游戏请求手柄设备状态（RequestGamePadDevice），回复当前检测到的手柄并同步分辨率");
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
  if (prev !== status) {
    clearPendingMouse(rt);
    if (state.mouseLocked) void syncMouseLockRect();
  }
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

function handleServerData(rt, data, connId = rt?.connId) {
  const isStillCurrent = () => isRuntimeActive(rt) && !rt.closed && rt.connId === connId;
  if (!isStillCurrent()) return;
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    data.arrayBuffer()
      .then((buffer) => {
        if (isStillCurrent()) handleServerData(rt, buffer, connId);
      })
      .catch((err) => {
        if (isStillCurrent()) logLine(`读取服务器消息失败：${err?.message || err}`);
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
    handleRawGameDataBytes(rt, bytes, { countInternal: true });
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
      rt.protoVersionPending = true;
      logLine("收到云端 protoVersion，正在按官方流程发送 LocalIm / ChannelType / PackedData（SDPInfo）");
      sendPackedDataResponse(rt);
      break;
    case "cursor":
      handleCursorCommand(rt, result);
      break;
    case "no_input_notify": {
      rt.noInputNotifyCount = (Number(rt.noInputNotifyCount) || 0) + 1;
      rt.noInputNotifyRet = true;
      if (!rt.noInputNotifyLogged) {
        rt.noInputNotifyLogged = true;
        logLine(
          `云端提示长时间无输入（NoInputNotify time=${result.noInputTime || "?"} total=${result.noInputTotal || "?"}）；下次输入将自动恢复`,
        );
      }
      const timeText = String(result.noInputTime ?? "").trim();
      const totalText = String(result.noInputTotal ?? "").trim();
      const timeNum = timeText !== "" ? Number(timeText) : NaN;
      const totalNum = totalText !== "" ? Number(totalText) : NaN;
      if (Number.isFinite(timeNum) && Number.isFinite(totalNum)) {
        const remaining = totalNum - timeNum;
        if (remaining <= 30 && canSendGameInput(rt)) {
          const notifyKey = `${timeText}:${totalText}`;
          if (rt.noInputKeepAliveSent.has(notifyKey)) break;
          if (rt.noInputKeepAliveSent.size >= 50) rt.noInputKeepAliveSent.clear();
          const sent = sendInputEntries(rt, [keepAliveEntry()], "keepAlive");
          if (sent) {
            rt.noInputKeepAliveSent.add(notifyKey);
            logLine(
              `云端提示剩余无输入时间 ${remaining} 秒（<=30），已自动发送保活按键 (CtrlMsg device=999)`,
            );
          }
        }
      }
      break;
    }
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
      if (rt.serverNoteSeen.has(key)) break;
      if (rt.serverNoteSeen.size >= 100) rt.serverNoteSeen.clear();
      rt.serverNoteSeen.add(key);
      logLine(`云端通知 ${result.cmd}${result.detail ? `：${result.detail}` : ""}`);
      break;
    }
    case "server_message": {
      // Official ServerMessage only maps [arg, arg1, arg2] to reporting
      // (code 6113) and renders no UI; log sanitized fields once per value.
      const fields = Array.isArray(result.fields) ? result.fields : [];
      const detail =
        fields
          .map((value, index) => (value ? `f${index + 1}=${value}` : ""))
          .filter(Boolean)
          .join("，") || "（无内容）";
      const key = `server_message:${detail}`;
      if (rt.serverNoteSeen.has(key)) break;
      if (rt.serverNoteSeen.size >= 100) rt.serverNoteSeen.clear();
      rt.serverNoteSeen.add(key);
      logLine(`云端消息 ServerMessage：${detail}`);
      break;
    }
    case "clipboard":
      void writeGameClipboard(rt, result.text, result.source || "ClipBoard");
      break;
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
      removeFeGameData(rt.feStats, result.index);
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
      if (rt.gameStarted || rt.videoPlaying) {
        if (!rt.keepLiveStartedLogged) {
          rt.keepLiveStartedLogged = true;
          logLine("云端 keepLive：游戏已开始，无需回复（已忽略）");
        }
      } else if (!rt.keepLiveLogged) {
        rt.keepLiveLogged = true;
        logLine("云端 keepLive：游戏正在加载中，不回复（已忽略）");
      }
      break;
    case "restart":
      handleGameRestart(rt, result);
      break;
    case "restart_success": {
      if (rt.restartRequestTimer) {
        clearTimeout(rt.restartRequestTimer);
        rt.restartRequestTimer = null;
      }
      if (!rt.restartSuccessLogged) {
        rt.restartSuccessLogged = true;
        logLine("云端重启成功 (RestartGame)");
      }
      break;
    }
    case "gs_info":
      applySwapGsInfo(rt, result);
      break;
    case "on_others":
      if (result.subtype === "vibration") {
        handleGamepadVibration(rt, result.index, result.weak, result.strong);
      } else if (result.subtype === "clipboard") {
        void writeGameClipboard(rt, result.text, "OnOthers");
      } else if (markHostMessageOnce(rt, `on_others:${result.name || "unknown"}`)) {
        logLine(`收到云端 OnOthers（${result.name || "未命名"}，本实验版不处理）`);
      }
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

function flushPendingGameData(rt, source = "dc-open") {
  if (!rt || rt.closed) return 0;
  if (!rt.dc || rt.dc.readyState !== "open") return 0;
  if (!(rt.pendingGameData instanceof Map) || rt.pendingGameData.size === 0) return 0;
  let resent = 0;
  for (const entry of rt.pendingGameData.values()) {
    if (!entry?.bytes) continue;
    if (sendDcBytes(rt, entry.bytes)) {
      entry.attempts = (Number(entry.attempts) || 0) + 1;
      resent += 1;
    }
  }
  if (resent > 0) {
    logLine(`数据通道已就绪（${source}），已重发待确认游戏应用数据 ${resent} 条`);
  }
  startGameDataRetry(rt);
  return resent;
}

function setupDataChannel(rt, dc) {
  const connId = rt.connId;
  const isCurrent = () =>
    isRuntimeActive(rt) && !rt.closed && rt.connId === connId && rt.dc === dc;
  dc.onopen = () => {
    if (!isCurrent()) return;
    rt.dcOpen = true;
    logLine("本机数据通道 welink 已打开");
    startHeartbeatLoop(rt);
    maybeStartReadyLoop(rt);
    flushPendingGameData(rt, "dc-open");
    if (rt.protoVersionPending && !rt.packedDataSent) {
      sendPackedDataResponse(rt);
    }
    if (rt.videoPlaying) {
      maybeSendFirstFrameSetup(rt, "dc-open");
    }
    startGamepadLoop(rt);
    refreshStageStatus(rt);
  };
  dc.onclose = () => {
    if (!isCurrent()) return;
    rt.dcOpen = false;
    logLine("数据通道已关闭");
    handleRuntimeLost(rt, "数据通道已关闭，游戏连接中断");
  };
  dc.onerror = (event) => {
    if (!isCurrent()) return;
    logLine(`数据通道错误：${String(event?.error?.message || event?.message || "未知错误").slice(0, 180)}`);
  };
  dc.onmessage = (event) => {
    if (!isCurrent()) return;
    handleServerData(rt, event.data, connId);
  };
}

// Official browser flow (a.$T === false) sends READY/heartbeats/inputs on its
// own "welink" DataChannel, but receives cloud commands (protoVersion, progress,
// game data) on the DataChannel created by the GS via pc.ondatachannel.
// Missing this remote channel meant protoVersion/PackedData never ran and the
// cloud never started sending media. Bind and decode it here.
function setupRemoteDataChannel(rt, channel) {
  if (!channel) return;
  const connId = rt.connId;
  const isCurrent = () =>
    isRuntimeActive(rt) && !rt.closed && rt.connId === connId && rt.remoteDc === channel;
  rt.remoteDc = channel;
  try {
    channel.binaryType = "arraybuffer";
  } catch {
    // Blob fallback is handled in handleServerData
  }
  const label = String(channel.label || "welink").slice(0, 40);
  channel.onopen = () => {
    if (!isCurrent()) return;
    logLine(`云端数据通道 ${label} 已打开（接收云端指令）`);
    refreshStageStatus(rt);
  };
  channel.onclose = () => {
    if (!isCurrent()) return;
    logLine(`云端数据通道 ${label} 已关闭`);
  };
  channel.onerror = (event) => {
    if (!isCurrent()) return;
    logLine(
      `云端数据通道错误：${String(event?.error?.message || event?.message || "未知错误").slice(0, 180)}`,
    );
  };
  channel.onmessage = (event) => {
    if (!isCurrent()) return;
    handleServerData(rt, event.data, connId);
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

function exchangeSignaling(rt, sendSdp, target, options = {}) {
  const isReconnect = Boolean(options.isReconnect);
  const attemptNumber = Number(options.attemptNumber) || 0;
  const connId = options.connId ?? rt?.connId;
  return new Promise((resolve, reject) => {
    let settled = false;
    let wsRef = null;
    const isCurrent = () =>
      isRuntimeActive(rt) && !rt.closed && rt.connId === connId && rt.ws === wsRef;
    const rejectSignal = (err) => finish(reject, err);
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (rt.rejectSignal === rejectSignal) rt.rejectSignal = null;
      fn(value);
    };
    rt.rejectSignal = rejectSignal;

    let ws;
    try {
      ws = new WebSocket(WELINK.signalDomain + WELINK.signalingPath);
    } catch (err) {
      finish(reject, new Error(`无法连接信令服务器：${err?.message || err}`));
      return;
    }
    wsRef = ws;
    rt.ws = ws;
    let sentOffer = false;

    ws.onopen = () => {
      if (!isCurrent() || settled) return;
      logLine("信令 WebSocket 已连接，正在发送 gsUrl");
      try {
        ws.send(JSON.stringify({ gsUrl: `ws://${target.ip}:${target.port}` }));
      } catch (err) {
        finish(reject, new Error(`发送信令握手失败：${err?.message || err}`));
      }
    };

    ws.onerror = () => {
      if (!isCurrent() || settled) return;
      logLine("信令 WebSocket 发生错误");
    };

    ws.onclose = (event) => {
      if (!isCurrent() || settled) return;
      finish(reject, new Error(`信令连接已关闭 (code=${event?.code ?? "?"})`));
    };

    ws.onmessage = (event) => {
      if (!isCurrent() || settled) return;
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
        const attemptText =
          isReconnect && attemptNumber > 0
            ? `第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连：`
            : "";
        showStageOverlay(
          isReconnect ? "正在重连游戏服务器" : "正在等待服务器应答",
          `${attemptText}已发送 WebRTC offer，等待服务器返回 answer...`,
          {
            spinner: true,
            cancelLabel: isReconnect ? "停止并关闭" : "取消连接",
          },
        );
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
  const serverRegion =
    startResult.serverRegion || startResult.primaryRegion || "";
  const serverLabel =
    startResult.serverLabel ||
    formatServerLabel({ region: startResult.primaryRegion, source: target.source });
  const serverRegionLabel = formatServerRegion({ region: serverRegion });

  const rt = createRuntime(options, sdkData, target, serverLabel, serverRegionLabel);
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
  const webglRendererText = rt.webglSoftwareRenderer
    ? "（软件渲染，已禁用）"
    : rt.webglRenderer
      ? `（渲染器：${rt.webglRenderer}）`
      : "";
  logLine(
    `画质增强 Beta 检测：WebGL2=${rt.superResolutionWebgl2 ? "可用" : "不可用"}${webglRendererText}，` +
      `本地超分=${rt.superResolutionSupported ? "可用" : "不可用"}`,
  );
  logLine(
    `云端已下发，目标服务器：${serverLabel}；` +
      `接收能力 video=${describeReceiverCodecs("video")} audio=${describeReceiverCodecs("audio")}`,
  );
  setStatus("正在连接游戏服务器...", "busy");

  await establishConnection(rt, { isReconnect: false });
}

async function establishConnection(rt, { isReconnect = false, attemptNumber = 0 } = {}) {
  const connId = rt.connId;
  const target = rt.target;
  const options = rt.options;
  const pc = new RTCPeerConnection();
  if (!isRuntimeActive(rt) || rt.closed || rt.connId !== connId) {
    try {
      pc.close();
    } catch {
      // ignore
    }
    throw cancelledError();
  }
  rt.pc = pc;
  startNetworkSpeedMonitor(rt, pc);
  const isCurrent = () =>
    isRuntimeActive(rt) && !rt.closed && rt.connId === connId && rt.pc === pc;
  const attemptText =
    isReconnect && attemptNumber > 0
      ? `第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连：`
      : "";

  pc.ontrack = (event) => {
    if (!isCurrent()) return;
    const track = event.track;
    const name =
      track.kind === "video" ? "视频" : track.kind === "audio" ? "音频" : String(track.kind || "未知");
    logLine(`收到远端${name}轨道（muted=${Boolean(track.muted)}，readyState=${track.readyState || "?"}）`);
    try {
      track.addEventListener("mute", () => {
        if (isCurrent()) {
          mediaNote(rt, `track-mute-${track.kind}`, `远端${name}轨道暂无数据/静音 (mute)`);
        }
      });
      track.addEventListener("unmute", () => {
        if (isCurrent()) {
          mediaNote(rt, `track-unmute-${track.kind}`, `远端${name}轨道恢复 (unmute)`);
        }
      });
      track.addEventListener("ended", () => {
        if (isCurrent()) {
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
    if (!isCurrent()) return;
    const value = pc.connectionState;
    logLine(`WebRTC 连接状态：${value}（${rtcStatusPlain(rt)}）`);
    if (value === "failed") {
      logRtcStats(rt, "连接失败前统计").finally(() => {
        if (isCurrent()) handleRuntimeLost(rt, "WebRTC 连接失败，游戏连接中断");
      });
    } else if (value === "disconnected" && !rt.reconnectActive && !rt.restartActive) {
      updateStreamingWaitingOverlay("连接暂时中断", "WebRTC 连接暂时中断，正在等待恢复...");
    }
    refreshStageStatus(rt);
  };

  pc.oniceconnectionstatechange = () => {
    if (!isCurrent()) return;
    const value = pc.iceConnectionState;
    logLine(`ICE 连接状态：${value}（${rtcStatusPlain(rt)}）`);
    if (value === "failed") {
      logRtcStats(rt, "ICE 失败前统计").finally(() => {
        if (isCurrent()) handleRuntimeLost(rt, "ICE 连接失败，游戏连接中断");
      });
    }
    refreshStageStatus(rt);
  };

  pc.onicecandidate = (event) => {
    if (!isCurrent()) return;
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
    if (!isCurrent()) return;
    mediaNote(
      rt,
      `ice-cand-error-${event?.errorCode ?? "?"}`,
      `ICE 候选收集错误 code=${event?.errorCode ?? "?"}（地址信息已省略）`,
    );
  };

  pc.onicegatheringstatechange = () => {
    if (!isCurrent()) return;
    logLine(`ICE 收集状态：${pc.iceGatheringState || "?"}`);
  };

  pc.onsignalingstatechange = () => {
    if (!isCurrent()) return;
    logLine(`信令状态：${pc.signalingState || "?"}`);
  };

  const dc = pc.createDataChannel("welink");
  rt.dc = dc;
  dc.binaryType = "arraybuffer";
  setupDataChannel(rt, dc);
  // GS creates its own "welink" DataChannel for cloud -> client commands.
  pc.ondatachannel = (event) => {
    if (!isCurrent()) return;
    setupRemoteDataChannel(rt, event.channel);
  };

  pc.addTransceiver("video", { direction: "sendrecv" });
  pc.addTransceiver("audio", { direction: "sendrecv" });

  let offer;
  try {
    offer = await pc.createOffer({ iceRestart: true });
  } catch (err) {
    if (!isCurrent()) throw cancelledError();
    throw new Error(`创建 WebRTC offer 失败：${err?.message || err}`);
  }
  if (!isCurrent()) throw cancelledError();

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
    if (!isCurrent()) throw cancelledError();
    logLine(`改写后的 offer 被浏览器拒绝，回退原始 SDP：${String(err?.message || err).slice(0, 180)}`);
    try {
      await pc.setLocalDescription(offer);
    } catch (retryErr) {
      if (!isCurrent()) throw cancelledError();
      throw new Error(`设置本地 SDP 失败：${retryErr?.message || retryErr}`);
    }
  }
  if (!isCurrent()) throw cancelledError();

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

  const answerDesc = await exchangeSignaling(rt, sendSdp, target, {
    isReconnect,
    attemptNumber,
    connId,
  });
  if (!isCurrent()) throw cancelledError();

  logLine("收到服务器 answer，正在应用远端描述");
  showStageOverlay(
    isReconnect ? "正在重连游戏服务器" : "正在建立媒体连接",
    `${attemptText}已收到服务器应答，正在完成 WebRTC 握手...`,
    {
      spinner: true,
      cancelLabel: isReconnect ? "停止并关闭" : null,
    },
  );
  try {
    await pc.setRemoteDescription(answerDesc);
  } catch (err) {
    if (!isCurrent()) throw cancelledError();
    logLine(`setRemoteDescription 失败：${String(err?.message || err).slice(0, 240)}`);
    throw new Error(`设置远端 SDP 失败：${err?.message || err}`);
  }
  if (!isCurrent()) throw cancelledError();

  rt.remoteSet = true;
  state.gamePhase = "streaming";
  logLine(`WebRTC 远端描述已应用：${rtcStatusPlain(rt)}`);
  if (isReconnect) {
    if (rt.reconnectActive) {
      if (!rt.videoPlaying) {
        showStageOverlay(
          "正在重连游戏服务器",
          `${attemptText}握手已完成，正在等待游戏画面恢复...`,
          { spinner: true, cancelLabel: "停止并关闭", retryLabel: null },
        );
        setStatus(`正在第 ${attemptNumber}/${RECONNECT_POLICY.maxAttempts} 次重连，等待画面...`, "busy");
      }
      reportGameStatus(
        "reconnecting",
        `${attemptText}握手已完成，正在等待游戏画面恢复...`,
      );
    }
    logRtcStats(rt, attemptText ? `${attemptText}远端描述应用后统计` : "重连远端描述应用后统计");
    scheduleStreamDiagnostics(rt);
    maybeStartReadyLoop(rt);
    refreshStageStatus(rt);
    return;
  }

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
    `[启动] 开始启动：${options.width}×${options.height} @${options.fps}FPS，码率档位 ${options.bitrateGear}` +
      `${options.bitrateRange ? `（实验动态码率 ${options.bitrateRange.min}–${options.bitrateRange.max} kbps）` : ""}，扣费方式自动（官方逻辑），区服策略自动（跟随账号）`,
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
  const attempt = startAttempt;
  if (ui.btnCancelStart) ui.btnCancelStart.disabled = true;
  logLine("[启动] 正在取消启动...");
  updateLauncherProgress("正在取消启动", "正在通知云端取消排队/启动...");
  try {
    await api.cancelStart();
  } catch {
    // main promise will also resolve; ignore invoke error
  }
  setTimeout(() => {
    // Only fall back for the same start attempt; never abort a newer start
    // that began after the cancelled one already returned to idle.
    if (attempt === startAttempt && state.gamePhase === "starting") {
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
      "button, a, input, textarea, select, [contenteditable='true'], .stage-overlay, .stage-toolbar, .stage-quality",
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

function flushPendingMouseMove(rt) {
  if (!rt || rt.closed) return false;
  if (rt.mouseRaf) {
    try {
      cancelAnimationFrame(rt.mouseRaf);
    } catch {
      // ignore cancel errors
    }
    rt.mouseRaf = 0;
  }
  const pending = rt.pendingMouse;
  rt.pendingMouse = null;
  if (!pending || !isGameWindowFocused() || !isRuntimeActive(rt) || !canSendGameInput(rt)) return false;
  return Boolean(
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
    ),
  );
}

function schedulePendingMouseMove(rt) {
  // Send raw mouse deltas immediately instead of waiting for the next
  // animation frame. Under video decode/render load a frame callback can be
  // delayed by a frame or more, which makes the camera feel like CPU lag.
  return flushPendingMouseMove(rt);
}

function handleRawMouseDelta(payload) {
  const rt = runtime;
  if (
    !rt ||
    rt.closed ||
    !isGameWindowFocused() ||
    !isRelativeMouseMode(rt) ||
    !canSendGameInput(rt)
  ) {
    return;
  }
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
  if (!isGameWindowFocused()) return;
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
  const shouldAutoLock =
    event.button === 0 &&
    !state.mouseLocked &&
    state.mouseLockSupported &&
    event.target === ui.gameVideo &&
    isPointInGameVideoContent(event);
  if (sendInputEntries(rt, [entry], "mouseDown")) rt.pressedButtons.add(event.button);
  if (shouldAutoLock) {
    void setMouseLockState(true, { reason: "点击游戏画面自动锁定" });
  }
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
  if (!isGameWindowFocused()) return;
  if (!isRelativeMouseMode(rt)) {
    if (event.target !== ui.gameVideo) return;
    updateMouseFromEvent(rt, event);
  }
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
  if (ui.btnRetryConnect) {
    ui.btnRetryConnect.addEventListener("click", () => retryReconnectFromOverlay());
  }
  ui.btnQualityToggle.addEventListener("click", toggleQualityPanel);
  ui.btnQualityGear1.addEventListener("click", () => selectQualityGear(1));
  ui.btnQualityGear2.addEventListener("click", () => selectQualityGear(2));
  if (ui.btnSuperRes) ui.btnSuperRes.addEventListener("click", toggleSuperResolution);
  for (const el of settingsControls()) el.addEventListener("change", saveSettings);

  if (isGameRole) {
    window.addEventListener("resize", scheduleMouseLockRectSync);
    document.addEventListener("fullscreenchange", scheduleMouseLockRectSync);
    window.addEventListener("gamepadconnected", (event) => {
      const rt = runtime;
      if (!rt || rt.closed || !isRuntimeActive(rt)) return;
      startGamepadLoop(rt);
      if (canSendGamepadInput(rt)) {
        try {
          pollGamepads(rt);
        } catch {
          // loop reports poll errors once
        }
      }
      if (event?.gamepad) {
        logLine(`浏览器报告手柄已连接（index=${Number(event.gamepad.index) || 0}）`);
      }
    });
    window.addEventListener("gamepaddisconnected", (event) => {
      const rt = runtime;
      if (!rt || rt.closed || !isRuntimeActive(rt)) return;
      handleGamepadDisconnected(rt, event?.gamepad);
      if (canSendGamepadInput(rt)) {
        try {
          pollGamepads(rt);
        } catch {
          // loop reports poll errors once
        }
      }
    });
  }

  ui.gameVideo.muted = true;
  // Mouse confinement is native (main-process helper), not browser Pointer
  // Lock: locked by default, Win+Shift releases/re-locks; Esc/Alt remain normal
  // game keys and F11 is the only local host shortcut.
  ui.gameVideo.addEventListener("playing", () => {
    const rt = runtime;
    if (!rt || rt.closed) return;
    rt.videoPlaying = true;
    rt.gameStarted = true;
    startVideoPacingMonitor(rt);
    syncMouseStateGameSize(rt);
    const wasReconnect = rt.reconnectActive;
    clearError();
    logLine(
      `游戏画面已开始播放（${ui.gameVideo.videoWidth || "?"}×${ui.gameVideo.videoHeight || "?"}，readyState=${ui.gameVideo.readyState}）`,
    );
    if (rt.exitPromptActive) {
      // Exit prompt stays on top; do not restore gameplay status/hints.
      refreshStageStatus(rt);
      return;
    }
    if (wasReconnect) finishReconnectSuccess(rt);
    if (rt.restartActive) {
      rt.restartNeedsBaseline = true;
      rt.restartBaselineFrames = -1;
      rt.restartLastFrames = -1;
      rt.restartLastAdvanceAt = 0;
      showRestartOverlay(rt);
      setStatus("云端游戏正在重启，等待画面恢复...", "busy");
      reportGameStatus("restarting", "云端游戏正在重启，等待画面恢复");
      startRestartPoll(rt);
    } else {
      hideStageOverlay();
      setStatus(wasReconnect ? "游戏画面已恢复" : "游戏画面已到达", "ok");
      reportGameStatus(
        "streaming",
        wasReconnect ? "自动重连成功，游戏画面已恢复" : "游戏画面已到达",
      );
    }
    maybeSendFirstFrameSetup(rt, "playing");
    applySuperResolutionOnPlaying(rt);
    startGamepadLoop(rt);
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
  });
  ui.gameVideo.addEventListener("contextmenu", (event) => event.preventDefault());
  ui.gameVideo.addEventListener("dragstart", (event) => event.preventDefault());
  window.addEventListener("wheel", onMouseWheel, { passive: false });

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
      if (runtime) {
        clearPendingMouse(runtime);
        releaseAllInputs(runtime);
      }
    }
  });
  window.addEventListener("blur", () => {
    resetMouseLockChord();
    if (runtime) {
      clearPendingMouse(runtime);
      releaseAllInputs(runtime);
    }
  });
  window.addEventListener("beforeunload", () => {
    if (!isGameRole || gameExiting) return;
    gameExiting = true;
    stopSuperResolutionRenderer();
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
        ui.stageStatus &&
        ui.stageNetSpeed &&
        ui.stageQuality &&
        ui.btnQualityToggle &&
        ui.stageQualityPanel &&
        ui.btnQualityGear1 &&
        ui.btnQualityGear2 &&
        ui.qualityGear1Detail &&
        ui.optBitrateGear &&
        ui.accountMenu &&
        ui.accountBadge &&
        ui.stageSuperResSection &&
        ui.btnSuperRes &&
        ui.superResLabel &&
        ui.superResDetail &&
        ui.gameCanvas &&
        ui.optSuperResolution,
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
  state.superResolutionPreference = normalizeSuperResolutionEnabled(options.superResolution);
  if (ui.optSuperResolution) ui.optSuperResolution.checked = state.superResolutionPreference;
  const bootServerLabel =
    bootInfo.serverLabel ||
    formatServerLabel({
      region: bootInfo.primaryRegion,
      source: bootInfo.target?.source,
    });
  logLine(
    `[游戏窗口] 本次启动目标：${options.width}×${options.height} @${options.fps || "?"}FPS` +
      `${options.bitrateRange ? `，实验动态码率 ${options.bitrateRange.min}–${options.bitrateRange.max} kbps` : ""}；` +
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
  state.superResolutionPreference = normalizeSuperResolutionEnabled(
    ui.optSuperResolution?.checked,
  );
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
