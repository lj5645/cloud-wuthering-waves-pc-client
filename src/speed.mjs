import crypto from "node:crypto";
import { WELINK } from "./constants.mjs";

export function md5Hex(value) {
  return crypto.createHash("md5").update(String(value)).digest("hex");
}

export function speedConfigUrl(host, tenantKey = WELINK.speed.tenantKey, now = Date.now()) {
  const hash = md5Hex(`${tenantKey}H5`);
  return `${host}/ping/${hash}.html?t=${now}`;
}

export async function fetchSpeedConfig(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    hosts = WELINK.speedConfigHosts,
    timeoutMs = WELINK.speedConfigTimeoutMs,
    tenantKey = WELINK.speed.tenantKey,
    now = Date.now(),
  } = options;
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available");
  let lastError = null;
  for (const host of hosts) {
    const url = speedConfigUrl(host, tenantKey, now);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { method: "GET", signal: controller.signal });
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : "?"}`);
      const config = await res.json();
      if (!config || typeof config !== "object" || !Array.isArray(config.lines)) {
        throw new Error("speed config missing lines");
      }
      return { config, host, url };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(
    `failed to fetch speed config from ${hosts.join(", ")}: ${lastError?.message || lastError}`,
  );
}

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Mirrors the official config module defaults + setConstantsBySpeedConf().
export function parseSpeedConfig(config) {
  const defaults = {
    nodeRefreshMs: WELINK.speed.defaultNodeRefreshMs,
    pingTimeoutMs: WELINK.speed.defaultPingTimeoutMs,
    pingCount: WELINK.speed.defaultPingCount,
    pingMaxDownloadData: WELINK.speed.defaultPingMaxDownloadData,
  };
  if (!config || typeof config !== "object") {
    return { constants: defaults, lines: [] };
  }
  const constants = { ...defaults };
  if (config.nodeRefreshTime !== undefined) {
    constants.nodeRefreshMs = positiveNumber(Number(config.nodeRefreshTime) * 1000 * 60, defaults.nodeRefreshMs);
  }
  if (config.pingNum !== undefined) {
    constants.pingCount = positiveNumber(config.pingNum, defaults.pingCount);
  }
  if (config.pingMaxDownloadData !== undefined) {
    constants.pingMaxDownloadData = positiveNumber(config.pingMaxDownloadData, defaults.pingMaxDownloadData);
  }
  if (config.timeOut !== undefined) {
    constants.pingTimeoutMs = positiveNumber(config.timeOut, defaults.pingTimeoutMs);
  }
  return {
    constants,
    lines: Array.isArray(config.lines) ? config.lines : [],
  };
}

// wb(): drop lines without lineH5Addr and dedupe by (lineH5Addr, nodeId).
export function dedupeLines(lines) {
  const out = [];
  for (const line of lines || []) {
    if (!line || !line.lineH5Addr) continue;
    if (out.some((existing) => existing.lineH5Addr === line.lineH5Addr && existing.nodeId === line.nodeId)) {
      continue;
    }
    out.push(line);
  }
  return out;
}

export function defaultWsFactory(url) {
  if (typeof WebSocket !== "function") throw new Error("WebSocket is not available in this Node runtime");
  return new WebSocket(url);
}

// One line ping using the official algorithm (module 3785):
//   wss://<lineH5Addr>/ws, send {type:"ping", index, ws_index}
//   collect pongs and average the RTT; give up after pingCount timeouts.
export function pingLine(wsFactory, line, options = {}) {
  const pingCount = Math.max(1, Number(options.pingCount ?? WELINK.speed.defaultPingCount) || 1);
  const timeoutMs = Math.max(1, Number(options.timeoutMs ?? WELINK.speed.defaultPingTimeoutMs) || 1);
  const url = `wss://${line.lineH5Addr}/ws`;
  const now = options.now || (() => performance.now());

  return new Promise((resolve) => {
    let socket = null;
    let timer = null;
    let pingIndex = 0;
    let pongCount = 0;
    let totalPongCostMs = 0;
    let done = false;
    let opened = false;
    const times = [];

    const finish = () => {
      if (done) return;
      done = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        socket?.close?.();
      } catch {
        // ignore close failures
      }
      if (pongCount > 0) {
        resolve({ ...line, pingResult: Math.trunc(totalPongCostMs / pongCount) });
      } else {
        resolve(null);
      }
    };

    const sendNext = () => {
      if (done) return;
      if (pingIndex >= pingCount) {
        finish();
        return;
      }
      const index = pingIndex;
      times[index] = now();
      pingIndex += 1;
      try {
        socket.send(JSON.stringify({ type: "ping", index, ws_index: 0 }));
      } catch {
        finish();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (pingIndex >= pingCount) finish();
        else sendNext();
      }, timeoutMs);
    };

    const handlePong = (index) => {
      if (done) return;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= pingCount ||
        times[index] === undefined
      ) {
        return;
      }
      const sentAt = times[index];
      times[index] = undefined;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      totalPongCostMs += now() - sentAt;
      pongCount += 1;
      if (pongCount >= pingCount) finish();
      else sendNext();
    };

    try {
      socket = wsFactory(url);
    } catch {
      resolve(null);
      return;
    }
    if (!socket || typeof socket.send !== "function") {
      resolve(null);
      return;
    }
    // Bound the WebSocket opening/handshake phase too: a socket that never
    // opens or closes must not leave the whole speed test pending forever.
    timer = setTimeout(() => finish(), timeoutMs);
    socket.onopen = () => {
      if (done || opened) return;
      opened = true;
      pingIndex = 0;
      pongCount = 0;
      totalPongCostMs = 0;
      times.length = 0;
      sendNext();
    };
    socket.onmessage = (event) => {
      if (done) return;
      let data;
      try {
        data = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
      } catch {
        return;
      }
      if (!data || data.type !== "pong") return;
      const rawIndex = data.index;
      if (
        rawIndex === null ||
        rawIndex === undefined ||
        rawIndex === "" ||
        (typeof rawIndex !== "number" && typeof rawIndex !== "string")
      ) {
        return;
      }
      const index = Number(rawIndex);
      if (Number.isInteger(index)) handlePong(index);
    };
    socket.onerror = () => finish();
    socket.onclose = () => finish();
  });
}

// wh(): dedupe ping results by nodeId, keeping the lower pingResult; strips
// lineH5Addr / lineH5Port from each entry.
export function toNodeResult(results) {
  const out = [];
  for (const result of results || []) {
    if (!result) continue;
    const item = { ...result };
    delete item.lineH5Addr;
    delete item.lineH5Port;
    const idx = out.findIndex((existing) => String(existing.nodeId) === String(item.nodeId));
    if (idx >= 0) {
      if (Number(item.pingResult) <= Number(out[idx].pingResult)) out[idx] = item;
    } else {
      out.push(item);
    }
  }
  return out;
}

export function toRegionDelayBody(nodeResult) {
  return (nodeResult || []).map((entry) => ({
    nodeId: entry.nodeId,
    delay: parseInt(entry.pingResult, 10),
  }));
}

export async function measureSpeed(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    wsFactory = defaultWsFactory,
    config: providedConfig,
    configHost: providedHost,
    hosts = WELINK.speedConfigHosts,
    tenantKey = WELINK.speed.tenantKey,
    configTimeoutMs = WELINK.speedConfigTimeoutMs,
    pingCount,
    timeoutMs,
  } = options;

  let config = providedConfig;
  let configHost = providedHost ?? null;
  if (!config) {
    const fetched = await fetchSpeedConfig({ fetchImpl, hosts, timeoutMs: configTimeoutMs, tenantKey });
    config = fetched.config;
    configHost = fetched.host;
  }
  const parsed = parseSpeedConfig(config);
  const effectiveCount = pingCount !== undefined && pingCount !== null
    ? Math.max(1, Number(pingCount) || 1)
    : parsed.constants.pingCount;
  const effectiveTimeout = timeoutMs !== undefined && timeoutMs !== null
    ? Math.max(1, Number(timeoutMs) || 1)
    : parsed.constants.pingTimeoutMs;
  const lines = dedupeLines(parsed.lines);
  if (lines.length === 0) throw new Error("speed config has no usable lines");

  const settled = await Promise.all(
    lines.map((line) => pingLine(wsFactory, line, { pingCount: effectiveCount, timeoutMs: effectiveTimeout })),
  );
  const results = settled.filter(Boolean);
  if (results.length === 0) {
    throw new Error("SPEED_TIMEOUT: all speed test nodes failed");
  }
  const nodeResult = toNodeResult(results);
  return {
    configHost,
    constants: {
      ...parsed.constants,
      pingCount: effectiveCount,
      pingTimeoutMs: effectiveTimeout,
    },
    lines,
    results,
    failedCount: lines.length - results.length,
    nodeResult,
  };
}
