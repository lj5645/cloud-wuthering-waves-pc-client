// Node-side cloud start flow shared by the Electron GUI main process.
// Login/session tokens stay in the main process; the renderer only receives
// the sanitized start result (sdkData for the browser WebRTC handshake).

import {
  CLOUD,
  CODEC_TYPE,
  PAY_TYPE_LABELS,
  REGION_SELECT_MODEL,
  PROVIDER_TYPE,
  WELINK,
  defaultUserAgent,
} from "./constants.mjs";
import {
  CloudClient,
  formatWaitSeconds,
  getCardDescribe,
  hasExperienceCard,
  hasTimeCard,
  normalizeRegions,
  selectPayType,
} from "./cloud.mjs";
import { buildBizData, buildLaunchParams } from "./protocol.mjs";
import { measureSpeed, toRegionDelayBody } from "./speed.mjs";
import { parseDispatchMsg, resolveGsIp, resolveGsPort } from "./welink-dispatch.mjs";
import { sanitizeGsIpList } from "./reconnect-policy.mjs";
import { normalizeBitrateRange } from "./quality.mjs";
import { formatServerLabel } from "./server-label.mjs";
import { createAbortError, isAbortError, uuidV7 } from "./util.mjs";

function toIntOption(value, name, fallback, { min, max }) {
  const raw = value === undefined || value === null || value === "" ? fallback : value;
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^-?\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : NaN;
  if (!Number.isInteger(num)) throw new Error(`invalid ${name}: ${value}`);
  if (num < min || num > max) throw new Error(`invalid ${name}: ${value} (expected ${min}..${max})`);
  return num;
}

export const PAY_TYPE_OVERRIDES = ["auto", "free", "pay", "card", "experience"];

export function normalizeGameOptions(input = {}) {
  const raw = input && typeof input === "object" ? input : {};
  const width = toIntOption(raw.width, "width", WELINK.launch.width, { min: 160, max: 7680 });
  const height = toIntOption(raw.height, "height", WELINK.launch.height, { min: 120, max: 4320 });
  const fps = toIntOption(raw.fps, "fps", WELINK.launch.fps, { min: 1, max: 240 });
  const dpi = toIntOption(raw.dpi, "dpi", WELINK.launch.dpi, { min: 1, max: 1000 });
  const codecType = toIntOption(raw.codecType, "codecType", WELINK.launch.codecType, { min: 1, max: 1000 });
  if (codecType !== CODEC_TYPE.H264) {
    throw new Error(`only H264 (codecType=${CODEC_TYPE.H264}) is supported, got ${codecType}`);
  }
  const bitrateGear = toIntOption(
    raw.bitrateGear,
    "bitrateGear",
    WELINK.launch.defaultBitRateGear,
    { min: 1, max: 2 },
  );
  let bitrate;
  if (raw.bitrate !== undefined && raw.bitrate !== null && raw.bitrate !== "") {
    const n = Number(raw.bitrate);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid bitrate: ${raw.bitrate}`);
    bitrate = Math.round(n);
  }
  let bitrateRange;
  if (
    raw.bitrateRange !== undefined &&
    raw.bitrateRange !== null &&
    raw.bitrateRange !== ""
  ) {
    const text =
      typeof raw.bitrateRange === "string" ? raw.bitrateRange.trim().toLowerCase() : "";
    const official = text === "official" || text === "auto" || text === "default";
    if (!official) {
      bitrateRange = normalizeBitrateRange(raw.bitrateRange);
      if (bitrateRange === null) {
        throw new Error(`invalid bitrateRange: ${JSON.stringify(raw.bitrateRange)}`);
      }
    }
  }
  const payType = String(raw.payType ?? "auto").toLowerCase() || "auto";
  if (!PAY_TYPE_OVERRIDES.includes(payType)) {
    throw new Error(`unknown payType: ${raw.payType} (expected ${PAY_TYPE_OVERRIDES.join("|")})`);
  }
  // Official behavior follows the account's stored regionSelectModel from
  // login; only explicit CLI/diagnostic callers override it.
  let regionModel = null;
  if (
    raw.regionModel !== undefined &&
    raw.regionModel !== null &&
    raw.regionModel !== "" &&
    String(raw.regionModel).toLowerCase() !== "auto"
  ) {
    regionModel = toIntOption(raw.regionModel, "regionModel", REGION_SELECT_MODEL.LowDelay, {
      min: 0,
      max: 2,
    });
  }
  const syncRegionModel = raw.setRegionModel !== false && raw.syncRegionModel !== false;
  const queuePollMs = toIntOption(raw.queuePollMs, "queuePollMs", CLOUD.queuePollMs, {
    min: 100,
    max: 600000,
  });
  return {
    width,
    height,
    fps,
    dpi,
    codecType,
    bitrateGear,
    ...(bitrate !== undefined ? { bitrate } : {}),
    ...(bitrateRange !== undefined ? { bitrateRange } : {}),
    payType,
    regionModel,
    syncRegionModel,
    queuePollMs,
  };
}

const REGION_MODEL_LABELS = {
  [REGION_SELECT_MODEL.Default]: "默认",
  [REGION_SELECT_MODEL.LowDelay]: "游戏体验优先（低延迟）",
  [REGION_SELECT_MODEL.FastEnter]: "排队速度优先（快速进入）",
};

export function regionSelectModelLabel(model) {
  return REGION_MODEL_LABELS[model] || String(model);
}

// Official region logic: reuse the account's stored regionSelectModel from
// the login response when it is a valid preference (LowDelay/FastEnter) and
// only call CommonQueueSetRegionSelectModel when the account has no valid
// preference yet or an explicit override differs. Without a stored value the
// official UI prompts the user; this client applies the default LowDelay and
// stores it once so later starts match the account preference.
export async function resolveRegionSelectModel(
  cloud,
  { regionModel = null, syncRegionModel = true } = {},
) {
  const storedRaw = cloud?.appLoginInfo?.regionSelectModel;
  const stored =
    storedRaw === REGION_SELECT_MODEL.LowDelay || storedRaw === REGION_SELECT_MODEL.FastEnter
      ? storedRaw
      : null;
  let override = null;
  if (regionModel !== null && regionModel !== undefined && regionModel !== "") {
    override = Number(regionModel);
    if (!Number.isInteger(override) || override < 0 || override > 2) {
      throw new Error(`invalid regionModel: ${regionModel}`);
    }
  }
  let desired;
  let source;
  if (override !== null) {
    desired = override;
    source = "override";
  } else if (stored !== null) {
    desired = stored;
    source = "account";
  } else {
    desired = REGION_SELECT_MODEL.LowDelay;
    source = "default";
  }
  let synced = false;
  if (syncRegionModel && !(stored !== null && stored === desired)) {
    await cloud.setRegionSelectModel(desired);
    synced = true;
    if (cloud && cloud.appLoginInfo && typeof cloud.appLoginInfo === "object") {
      cloud.appLoginInfo.regionSelectModel = desired;
    }
  }
  return {
    regionModel: desired,
    source,
    stored,
    synced,
  };
}

export function summarizeWallet(wallet) {
  const freeSeconds = Number(wallet?.freeTimeInfo?.leftSeconds ?? 0);
  const paySeconds = Number(wallet?.payTimeInfo?.leftSeconds ?? 0);
  const timeCard = hasTimeCard(wallet);
  const experienceCard = hasExperienceCard(wallet);
  const card = getCardDescribe(wallet);
  let autoPayType = null;
  let autoPayTypeLabel = null;
  let autoError = null;
  try {
    autoPayType = selectPayType(wallet, { override: "auto" });
    autoPayTypeLabel = PAY_TYPE_LABELS[autoPayType] || String(autoPayType);
  } catch (err) {
    autoError = err?.message || String(err);
  }
  return {
    freeSeconds,
    paySeconds,
    timeCard,
    experienceCard,
    card,
    autoPayType,
    autoPayTypeLabel,
    autoError,
  };
}

export function regionScoreList(resp) {
  if (Array.isArray(resp)) return resp;
  for (const key of ["multiVendorNodeList", "list", "regionList", "data"]) {
    if (Array.isArray(resp?.[key])) return resp[key];
  }
  return [];
}

// dispatchResult from CommonStartGame / CommonQueueInfo:
// { dispatchMsg: "<json string or object>" }.
export function extractDispatchInfo(dispatchInfo, options = {}) {
  const info = dispatchInfo || {};
  const providerType = info.providerType ?? info.raw?.providerType ?? null;
  if (
    providerType !== null &&
    providerType !== undefined &&
    Number(providerType) !== PROVIDER_TYPE.WELINK &&
    options.allowAnyProvider !== true
  ) {
    throw new Error(
      `下发通道 providerType=${providerType} 不是 Welink (1)，本实验只支持 Welink 直连`,
    );
  }
  let result = info.dispatchResult ?? info.raw?.dispatchResult ?? info.raw?.data?.dispatchResult;
  if (typeof result === "string") {
    try {
      result = JSON.parse(result);
    } catch (err) {
      throw new Error(`dispatchResult 不是有效 JSON: ${err.message}`);
    }
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("dispatchResult 缺失或格式不正确");
  }
  let candidate = result.dispatchMsg ?? result.dispatch_msg ?? result.sdkData ?? result;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      // parseDispatchMsg reports the shape problem
    }
  }
  const sdkData = parseDispatchMsg(candidate);
  return {
    providerType: providerType === null || providerType === undefined ? null : Number(providerType),
    sdkData,
    raw: result,
  };
}

export async function createCloudClient(session, options = {}) {
  if (!session?.sdkLogin) throw new Error("未登录：缺少会话信息");
  const cloud =
    typeof options.createCloudClientImpl === "function"
      ? await options.createCloudClientImpl(session)
      : new CloudClient({ deviceId: session.deviceId || uuidV7() });
  await cloud.login(session.sdkLogin);
  return cloud;
}

function throwIfAborted(signal, stage) {
  if (signal?.aborted) throw createAbortError(`${stage} aborted`);
}

// Login, read wallet, choose pay type automatically, resolve the account's
// official region selection preference, measure speed and fetch region scores.
// Returns a prepared object consumed by startAndWait().
export async function prepareGame(options = {}) {
  const {
    session,
    options: rawOptions,
    signal,
    log = () => {},
    onProgress = () => {},
    fetchImpl,
    measureSpeedImpl = measureSpeed,
    createCloudClientImpl,
    ua = defaultUserAgent(),
  } = options;
  if (!session?.sdkLogin) throw new Error("未登录：缺少会话信息");
  const gameOptions = normalizeGameOptions(rawOptions);
  const emit = (phase, message, extra = {}) => {
    log(`[${phase}] ${message}`);
    try {
      onProgress({ phase, message, ...extra });
    } catch {
      // progress listeners must not break the start flow
    }
  };

  throwIfAborted(signal, "prepare");
  emit("login", "正在登录云游戏账号...");
  const cloud = await createCloudClient(session, { createCloudClientImpl });
  throwIfAborted(signal, "prepare");

  emit("wallet", "正在查询可用游戏时长...");
  const wallet = await cloud.walletInfo();
  const walletSummary = summarizeWallet(wallet);
  const chosenPayType = selectPayType(wallet, { override: gameOptions.payType });
  emit("wallet", "时长与扣费方式已确认", {
    payType: chosenPayType,
    payTypeLabel: PAY_TYPE_LABELS[chosenPayType] || String(chosenPayType),
    wallet: walletSummary,
  });
  throwIfAborted(signal, "prepare");

  const regionSelection = await resolveRegionSelectModel(cloud, {
    regionModel: gameOptions.regionModel,
    syncRegionModel: gameOptions.syncRegionModel,
  });
  emit(
    "region",
    `${regionSelection.synced ? "已同步区服选择策略" : "区服选择策略"}：${regionSelectModelLabel(regionSelection.regionModel)}（${regionSelection.regionModel}）`,
    {
      regionModel: regionSelection.regionModel,
      regionSource: regionSelection.source,
      regionSynced: regionSelection.synced,
    },
  );
  throwIfAborted(signal, "prepare");

  emit("ping", "正在测试 Welink 节点延迟...");
  const speed = await measureSpeedImpl({
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  throwIfAborted(signal, "prepare");
  emit(
    "ping",
    `测速完成: ${speed.nodeResult.length} 个节点可用，${speed.failedCount}/${speed.lines.length} 条线路失败`,
    { nodeCount: speed.nodeResult.length, failedCount: speed.failedCount, lineCount: speed.lines.length },
  );
  const pingDetail = [...speed.nodeResult]
    .sort((a, b) => Number(a.pingResult) - Number(b.pingResult))
    .map((entry) => {
      const delay = Number(entry.pingResult);
      const name = entry.nodeName || entry.nodeId || "节点";
      return `${name}=${Number.isFinite(delay) ? delay : "?"}ms`;
    })
    .join("，");
  if (pingDetail) log(`[ping] 测速节点延迟：${pingDetail}`);

  emit("score", "正在获取区服节点列表...");
  const scoreResp = await cloud.getRegionToScore(toRegionDelayBody(speed.nodeResult));
  const regions = normalizeRegions(regionScoreList(scoreResp));
  if (regions.length === 0) throw new Error("GetRegionToScore 未返回任何可用区服");
  const nodeList = regions.flatMap((region) => (Array.isArray(region.nodeList) ? region.nodeList : []));
  if (nodeList.length === 0) throw new Error("可用区服均没有节点 (nodeList 为空)");
  const regionSummary = regions.map((region) => ({
    name: region.name,
    state: region.state,
    ping: region.ping,
    recommend: region.recommend,
    nodeCount: Array.isArray(region.nodeList) ? region.nodeList.length : 0,
  }));
  emit("score", `区服 ${regions.length} 个，节点 ${nodeList.length} 个，首选 ${regions[0].name}`, {
    regions: regionSummary,
  });
  const regionDetail = regions
    .map((region, index) => {
      const delay = Number(region.ping);
      const parts = [`${index + 1}.${region.name} ${Number.isFinite(delay) ? `${delay}ms` : "延迟未知"}`];
      if (Number.isFinite(Number(region.state))) parts.push(`状态=${Number(region.state)}`);
      if (region.recommend) parts.push("推荐");
      return parts.join(" ");
    })
    .join("；");
  if (regionDetail) log(`[score] 区服延迟排序：${regionDetail}`);

  const launchBitRate =
    gameOptions.bitrate !== undefined
      ? gameOptions.bitrate
      : gameOptions.bitrateGear === 1 && gameOptions.bitrateRange !== undefined
        ? gameOptions.bitrateRange.max
        : undefined;
  const launchParams = buildLaunchParams({
    width: gameOptions.width,
    height: gameOptions.height,
    fps: gameOptions.fps,
    dpi: gameOptions.dpi,
    bitRateGear: gameOptions.bitrateGear,
    ...(launchBitRate !== undefined ? { bitRate: launchBitRate } : {}),
    codecType: gameOptions.codecType,
  });
  const bizData = buildBizData({ ua, pingResults: speed.nodeResult });
  const wlResourceData = { ...launchParams, bizData };
  const resourceData = { wlResourceData };

  return {
    cloud,
    options: gameOptions,
    ua,
    wallet,
    walletSummary,
    payType: chosenPayType,
    payTypeLabel: PAY_TYPE_LABELS[chosenPayType] || String(chosenPayType),
    regionModel: regionSelection.regionModel,
    regionSource: regionSelection.source,
    regions,
    regionSummary,
    nodeList,
    nodeCount: nodeList.length,
    primaryRegion: regions[0].name,
    launchParams,
    bizData,
    resourceData,
    ping: {
      configHost: speed.configHost ?? null,
      failedCount: speed.failedCount,
      lineCount: speed.lines.length,
      nodeResult: speed.nodeResult,
    },
  };
}

function describeDispatchShape(sdkData) {
  const gsIp = sdkData?.gsIp;
  const gsIpKind = Array.isArray(gsIp) || String(gsIp || "").includes("type") ? "list" : gsIp ? "string" : "missing";
  return `gsIp=${gsIpKind} gsVer=${sdkData?.gsVer ?? "?"} schemeType=${sdkData?.schemeType ?? "?"}`;
}

// Submit CommonStartGame, wait through the queue if required (abort cancels
// the queue with CancelQueue), resolve the GS address and return sdkData.
export async function startAndWait(options = {}) {
  const {
    prepared,
    signal,
    log = () => {},
    onProgress = () => {},
    fetchImpl,
    resolveGsIpImpl = resolveGsIp,
    sleepImpl,
  } = options;
  if (!prepared?.cloud) throw new Error("startAndWait requires a prepared game");
  const { cloud, options: gameOptions, nodeList, resourceData, payType } = prepared;
  const emit = (phase, message, extra = {}) => {
    log(`[${phase}] ${message}`);
    try {
      onProgress({ phase, message, ...extra });
    } catch {
      // ignore listener errors
    }
  };
  throwIfAborted(signal, "start");
  emit("dispatch", "正在向云端申请启动游戏 (CommonStartGame)...");
  const startResp = await cloud.startGame({ nodeList, resourceData, payType });
  throwIfAborted(signal, "start");
  let dispatchInfo;
  let queued = false;
  if (Number(startResp?.code) === CLOUD.codes.queuing) {
    queued = true;
    const waitingTime = startResp.data?.waitingTime ?? null;
    emit("queue", `排队中，预计等待 ${formatWaitSeconds(waitingTime)}`, {
      waitingTime,
      code: CLOUD.codes.queuing,
    });
    try {
      dispatchInfo = await cloud.waitForDispatch({
        pollMs: gameOptions.queuePollMs,
        signal,
        ...(sleepImpl ? { sleepImpl } : {}),
        onQueue: ({ waitingTime: wait }) => {
          emit("queue", `仍在排队中，预计等待 ${formatWaitSeconds(wait)}`, {
            waitingTime: wait ?? null,
          });
        },
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        try {
          await cloud.cancelQueue();
          emit("queue", "已取消排队");
        } catch (cancelErr) {
          log(`[queue] 取消排队失败: ${cancelErr?.message || cancelErr}`);
        }
        throw createAbortError("queue cancelled");
      }
      throw err;
    }
  } else {
    dispatchInfo = {
      dispatchResult: startResp?.data?.dispatchResult,
      providerType: startResp?.data?.providerType,
      waitingTime: startResp?.data?.waitingTime,
      raw: startResp?.data,
    };
  }
  emit("dispatch", "云端下发成功", {
    providerType: dispatchInfo?.providerType ?? null,
    queued,
  });
  const { sdkData } = extractDispatchInfo(dispatchInfo);
  log(`[cloud] dispatchMsg 已解析 (${describeDispatchShape(sdkData)})`);
  const port = resolveGsPort(sdkData);
  const ipInfo = await resolveGsIpImpl(sdkData, {
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  if (!ipInfo?.ip) throw new Error("无法解析游戏服务器地址 (gsIp)");
  throwIfAborted(signal, "start");
  emit("dispatch", `游戏服务器 ${formatServerLabel({ region: prepared.primaryRegion, source: ipInfo.source })}`, {});
  return {
    queued,
    startCode: Number(startResp?.code),
    sdkData,
    gs: {
      ip: String(ipInfo.ip),
      port: String(port),
      source: ipInfo.source || "unknown",
      isSingleLineModel: Boolean(ipInfo.isSingleLineModel),
      gsIpList: sanitizeGsIpList(ipInfo.isSingleLineModel ? ipInfo.gsIpList : []),
    },
  };
}

// Human-safe subset of prepared + started metadata for the renderer.
export function publicStartSummary(prepared, started) {
  return {
    settings: {
      width: prepared.options.width,
      height: prepared.options.height,
      fps: prepared.options.fps,
      dpi: prepared.options.dpi,
      codecType: prepared.options.codecType,
      bitrateGear: prepared.options.bitrateGear,
      bitrate: prepared.launchParams.bitRate,
      resolution: prepared.launchParams.resolution,
      payType: prepared.payType,
      payTypeLabel: prepared.payTypeLabel,
      regionModel: prepared.regionModel ?? prepared.options.regionModel,
    },
    wallet: prepared.walletSummary,
    regions: prepared.regionSummary,
    primaryRegion: prepared.primaryRegion,
    nodeCount: prepared.nodeCount,
    serverLabel: formatServerLabel({ region: prepared.primaryRegion, source: started.gs?.source }),
    queued: started.queued,
  };
}
