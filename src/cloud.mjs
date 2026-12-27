import { CLOUD, CLOUD_CODE_NAMES, PAY_TYPE } from "./constants.mjs";
import { createAbortError, randomHex, sleep, uuidV7 } from "./util.mjs";

export class CloudApiError extends Error {
  constructor(code, msg, raw) {
    const numeric = Number(code);
    const name = CLOUD_CODE_NAMES[numeric] ? ` (${CLOUD_CODE_NAMES[numeric]})` : "";
    super(`Cloud API error code=${code}${name}${msg ? `: ${msg}` : ""}`);
    this.name = "CloudApiError";
    this.code = numeric;
    this.msg = msg || "";
    this.raw = raw;
  }
}

export class CloudSelectionError extends Error {
  constructor(message) {
    super(message);
    this.name = "CloudSelectionError";
  }
}

export function describeCloudCode(code) {
  const numeric = Number(code);
  return CLOUD_CODE_NAMES[numeric] || `unknown(${code})`;
}

// ---------------------------------------------------------------------------
// Pure helpers mirroring the official store combo logic
// ---------------------------------------------------------------------------

export function hasTimeCard(wallet) {
  const info = wallet?.timeCardInfo;
  if (!info) return false;
  return (
    Number(info.day) > 0 ||
    Number(info.hour) > 0 ||
    Number(info.minute) > 0 ||
    Number(info.second) > 0
  );
}

export function hasExperienceCard(wallet) {
  const info = wallet?.experienceCardInfo;
  if (!info) return false;
  return (
    Number(info.day) > 0 ||
    Number(info.hour) > 0 ||
    Number(info.minute) > 0 ||
    Number(info.second) > 0
  );
}

export function getCardDescribe(wallet) {
  if (hasExperienceCard(wallet)) {
    const { day, hour } = wallet.experienceCardInfo;
    let displayHour = hour;
    if (Number(day) === 0 && Number(hour) === 0) displayHour = "<1";
    return { name: "体验卡", day, hour: displayHour, payType: PAY_TYPE.Experience };
  }
  if (hasTimeCard(wallet)) {
    const { day, hour, minute, second } = wallet.timeCardInfo;
    let displayDay = day;
    if (Number(day) === 0 && (Number(hour) > 0 || Number(minute) > 0 || Number(second) > 0)) {
      displayDay = "< 1";
    }
    return { name: "畅玩卡", day: displayDay, hour: 0, payType: PAY_TYPE.Card };
  }
  return null;
}

export function checkQueueType(wallet, payType) {
  const pay = wallet?.payTimeInfo ?? { leftSeconds: 0 };
  const free = wallet?.freeTimeInfo ?? { leftSeconds: 0 };
  const payLeft = Number(pay.leftSeconds ?? 0);
  const freeLeft = Number(free.leftSeconds ?? 0);
  const hasCard = getCardDescribe(wallet) !== null;
  if (!hasCard && payLeft <= 0 && freeLeft <= 0) {
    throw new CloudSelectionError("没有可用的免费/付费时长，也没有有效的畅玩卡或体验卡");
  }
  if (payLeft < 0) {
    throw new CloudSelectionError("付费时长数据异常 (payTimeInfo.leftSeconds < 0)");
  }
  let desired = Number(payType);
  if (freeLeft <= 0 && desired === PAY_TYPE.Free) {
    if (payLeft > 0) desired = PAY_TYPE.Pay;
    else throw new CloudSelectionError("免费时长已用尽，且没有可用的付费时长");
  }
  return desired;
}

export function selectPayType(wallet, options = {}) {
  const override = String(options.override ?? "auto").toLowerCase();
  if (override === "auto") {
    const card = getCardDescribe(wallet);
    if (card) return checkQueueType(wallet, card.payType);
    // Official startSelectQueue with fastQueue disabled always calls checkQueueType(Free);
    // that resolves to Free when free time remains, otherwise converts to Pay.
    return checkQueueType(wallet, PAY_TYPE.Free);
  }
  const mapping = {
    free: PAY_TYPE.Free,
    pay: PAY_TYPE.Pay,
    card: PAY_TYPE.Card,
    experience: PAY_TYPE.Experience,
  };
  if (!(override in mapping)) {
    throw new CloudSelectionError(`unknown pay-type: ${override} (expected auto|free|pay|card|experience)`);
  }
  const desired = mapping[override];
  if (desired === PAY_TYPE.Card && !hasTimeCard(wallet)) {
    throw new CloudSelectionError("未检测到有效的畅玩卡 (timeCardInfo)");
  }
  if (desired === PAY_TYPE.Experience && !hasExperienceCard(wallet)) {
    throw new CloudSelectionError("未检测到有效的体验卡 (experienceCardInfo)");
  }
  if (desired === PAY_TYPE.Pay) {
    const payLeft = Number(wallet?.payTimeInfo?.leftSeconds ?? 0);
    if (payLeft < 0) throw new CloudSelectionError("付费时长数据异常 (payTimeInfo.leftSeconds < 0)");
  }
  return desired;
}

// ka(): CommonStartGame / ChangeQueue only ever send payType 1 (Free) or 2 (Pay).
export function mapPayTypeForStart(payType) {
  return Number(payType) === PAY_TYPE.Free ? PAY_TYPE.Free : PAY_TYPE.Pay;
}

export function buildStartGameBody({ nodeList, resourceData, payType }) {
  return {
    nodeList: Array.isArray(nodeList) ? nodeList : [],
    resourceData: resourceData || {},
    payType: mapPayTypeForStart(payType),
  };
}

// fh() + ph(): three stable sorts equivalent to "ping asc, then state asc".
export function normalizeRegions(multiVendorNodeList) {
  const list = (Array.isArray(multiVendorNodeList) ? multiVendorNodeList : []).map((region) => ({
    nodeId: region.regionName,
    name: region.regionName,
    state: region.regionState,
    recommend: region.recommend,
    ping: region.regionDelay,
    nodeList: region.nodeList,
    slowWaiting: region.slowWaiting,
    fastWaiting: region.fastWaiting,
  }));
  list.sort((a, b) => a.ping - b.ping);
  list.sort((a, b) => a.state - b.state);
  list.sort((a, b) => a.ping - b.ping);
  return list;
}

export function formatWaitSeconds(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "约 1 分钟";
  if (value >= 60) return `约 ${value / 60} 分钟`;
  if (value >= 30) return "约 1 分钟";
  return `约 ${value} 秒`;
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

export class CloudClient {  constructor(options = {}) {
    this.baseUrl = options.baseUrl ?? CLOUD.baseUrl;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? CLOUD.timeoutMs;
    this.token = options.token ?? null;
    this.appLoginInfo = options.appLoginInfo ?? null;
    this.deviceId = options.deviceId || uuidV7();
  }

  buildHeaders(hasBody) {
    const headers = {
      "x-b3-traceid": optionsTraceId(),
      "x-os": CLOUD.osForHeader,
    };
    if (this.token) headers["x-token"] = this.token;
    if (hasBody) headers["Content-Type"] = "application/json";
    return headers;
  }

  buildUrl(pathname, params) {
    const base = `${this.baseUrl.replace(/\/+$/, "")}${pathname}`;
    if (!params) return base;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      search.append(key, String(value));
    }
    const qs = search.toString();
    return qs ? `${base}?${qs}` : base;
  }

  async request(method, pathname, options = {}) {
    if (typeof this.fetchImpl !== "function") throw new Error("fetch is not available");
    const { params, body, allowCodes = [], signal } = options;
    const url = this.buildUrl(pathname, params);
    const hasBody = body !== undefined;
    const headers = this.buildHeaders(hasBody);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const res = await this.fetchImpl(url, {
        method: String(method).toUpperCase(),
        headers,
        body: hasBody ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const { data, snippet } = await readResponseBody(res);
      if (!data || typeof data !== "object" || data.code === undefined) {
        const detail = snippet ? ` body: ${snippet}` : "";
        throw new Error(`Cloud HTTP ${res?.status ?? "?"}: ${pathname}${detail}`);
      }
      const code = Number(data.code);
      const ok = res?.ok !== false;
      if (code === CLOUD.codes.success || allowCodes.map(Number).includes(code)) {
        if (!ok) {
          const detail = snippet ? ` body: ${snippet}` : "";
          throw new Error(`Cloud HTTP ${res.status}: ${pathname}${detail}`);
        }
        return data;
      }
      const apiError = new CloudApiError(code, data.msg || data.message || "", data);
      if (!ok) {
        apiError.httpStatus = res.status;
        apiError.message += ` (HTTP ${res.status})`;
      }
      throw apiError;
    } catch (err) {
      if (timedOut) throw new Error(`Cloud request timeout after ${this.timeoutMs}ms: ${pathname}`);
      if (signal?.aborted) throw createAbortError("request aborted");
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  async login(sdkLogin) {
    if (!sdkLogin || !sdkLogin.token || !sdkLogin.cuid) {
      throw new Error("cloud login requires sdkLogin.token and sdkLogin.cuid");
    }
    const resp = await this.request("POST", CLOUD.endpoints.login, {
      body: {
        loginType: 1,
        userId: sdkLogin.cuid,
        userName: sdkLogin.username ?? "",
        token: sdkLogin.token,
        deviceId: this.deviceId,
        platform: CLOUD.platform,
        appVersion: CLOUD.appVersion,
      },
    });
    this.appLoginInfo = resp.data || {};
    if (this.appLoginInfo.token) this.token = this.appLoginInfo.token;
    return this.appLoginInfo;
  }

  async setRegionSelectModel(model) {
    const value = Number(model);
    const resp = await this.request("POST", CLOUD.endpoints.setRegionSelectModel, {
      params: { selectModel: value },
    });
    if (this.appLoginInfo) this.appLoginInfo.regionSelectModel = value;
    return resp;
  }

  async walletInfo() {
    const resp = await this.request("GET", CLOUD.endpoints.walletInfo, {});
    return resp.data;
  }

  async getRegionToScore(scores) {
    const resp = await this.request("POST", CLOUD.endpoints.regionToScore, {
      body: scores || [],
    });
    return resp.data;
  }

  async startGame({ nodeList, resourceData, payType }) {
    const body = buildStartGameBody({ nodeList, resourceData, payType });
    return this.request("POST", CLOUD.endpoints.commonStartGame, {
      body,
      allowCodes: [CLOUD.codes.queuing],
    });
  }

  async queueInfo() {
    return this.request("GET", CLOUD.endpoints.commonQueueInfo, {
      allowCodes: [CLOUD.codes.queuing],
    });
  }

  async cancelQueue() {
    return this.request("GET", CLOUD.endpoints.cancelQueue, {});
  }

  async waitForDispatch(options = {}) {
    const {
      pollMs = CLOUD.queuePollMs,
      onQueue = null,
      signal = null,
      sleepImpl = sleep,
    } = options;
    for (;;) {
      if (signal?.aborted) throw createAbortError("queue wait aborted");
      const resp = await this.queueInfo();
      const code = Number(resp.code);
      if (code === CLOUD.codes.success) {
        const data = resp.data || {};
        return {
          dispatchResult: data.dispatchResult,
          providerType: data.providerType,
          waitingTime: data.waitingTime,
          raw: data,
        };
      }
      if (code === CLOUD.codes.queuing) {
        if (onQueue) {
          onQueue({
            waitingTime: resp.data?.waitingTime ?? null,
            data: resp.data || {},
          });
        }
        await sleepImpl(pollMs, signal);
        continue;
      }
      throw new CloudApiError(code, resp.msg || "", resp);
    }
  }
}

function optionsTraceId() {
  return randomHex(16);
}

function responseSnippet(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
}

// Read the body once so non-JSON HTTP errors (e.g. CommonStartGame 400) keep a
// short, sanitized body snippet in the error message. Fake responses that only
// implement json() still work.
async function readResponseBody(res) {
  if (typeof res?.text === "function") {
    let text = "";
    try {
      text = await res.text();
    } catch {
      text = "";
    }
    if (!text) return { data: null, snippet: "" };
    try {
      return { data: JSON.parse(text), snippet: responseSnippet(text) };
    } catch {
      return { data: null, snippet: responseSnippet(text) };
    }
  }
  try {
    return { data: await res.json(), snippet: "" };
  } catch {
    return { data: null, snippet: "" };
  }
}
