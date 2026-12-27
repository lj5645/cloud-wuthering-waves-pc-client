// Pure dispatch/GS address helpers shared by the GUI main process and the
// werift-based WelinkClient. Kept free of werift imports so the GUI package
// does not need the CLI-only WebRTC implementation.

import { WELINK } from "./constants.mjs";
import { uuidV7 } from "./util.mjs";

const ARM_SCHEME_TYPE = "arm_ks";

// startGame(dispatchMsg): the web SDK requires auth / packedData / verify.
export function parseDispatchMsg(input) {
  let obj = input;
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) throw new Error("dispatchMsg is empty");
    try {
      obj = JSON.parse(text);
    } catch (err) {
      throw new Error(`invalid dispatchMsg JSON: ${err.message}`);
    }
    if (typeof obj === "string") {
      try {
        obj = JSON.parse(obj);
      } catch {
        // leave as-is; the shape check below reports it
      }
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("dispatchMsg must be an object or JSON string");
  }
  const missing = [];
  if (!obj.auth) missing.push("auth");
  if (!obj.packedData) missing.push("packedData");
  if (!obj.verify) missing.push("verify");
  if (missing.length > 0) {
    throw new Error(`INIT_PARAM_NOT_EXIST: dispatchMsg missing ${missing.join(", ")}`);
  }
  return obj;
}

// Port selection copied from the web SDK's DISPATCH branch:
//   if (sdkData.webRtcPort) webRtcPort = sdkData.webRtcPort
//   else if (!isArm && !gsVer>=5) error
//   if (gsVer>=5) webRtcPort = sdkData.gsPort (or error when missing)
export function resolveGsPort(sdkData) {
  const gsVerText = String(sdkData?.gsVer ?? "");
  const major = parseInt(gsVerText.split(".")[0], 10) || 0;
  const isArm = sdkData?.schemeType === ARM_SCHEME_TYPE;
  const modernGs = major >= 5;
  let port = "";
  if (sdkData?.webRtcPort) {
    port = sdkData.webRtcPort;
  } else if (!isArm && !modernGs) {
    throw new Error(
      `INIT_PARAM_PARSE_FAILED: missing webRtcPort/gsPort for gsVer=${gsVerText || "unknown"}`,
    );
  }
  if (modernGs) {
    if (sdkData.gsPort) port = sdkData.gsPort;
    else {
      throw new Error(`INIT_PARAM_PARSE_FAILED: missing gsPort for gsVer=${gsVerText}`);
    }
  }
  const n = Number(port);
  if (!Number.isInteger(n) || n <= 0 || n > 65535) {
    throw new Error(`INIT_PARAM_PARSE_FAILED: invalid GS port "${port}" (gsVer=${gsVerText || "unknown"})`);
  }
  return String(n);
}

// sdkData.gsIp is either a single IP/host or a JSON array of single-line entries
// (each {type, lineIp, ...}) used with the ISP lookup endpoint.
export function parseGsAddress(sdkData) {
  const raw = sdkData?.gsIp;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("INIT_PARAM_PARSE_FAILED: missing gsIp");
  }
  if (raw.includes("type")) {
    let list;
    try {
      list = JSON.parse(raw);
    } catch (err) {
      throw new Error(`INIT_PARAM_PARSE_FAILED: invalid gsIp list JSON: ${err.message}`);
    }
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error("INIT_PARAM_PARSE_FAILED: gsIp list is empty");
    }
    const usable = list.filter((entry) => entry && typeof entry.lineIp === "string" && entry.lineIp);
    if (usable.length === 0) {
      throw new Error("INIT_PARAM_PARSE_FAILED: gsIp list has no lineIp entries");
    }
    return { isSingleLineModel: true, gsIpList: usable, directIp: null };
  }
  return { isSingleLineModel: false, gsIpList: [], directIp: raw.trim() };
}

async function lookupIsp(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    ispUrl = WELINK.ispUrl,
    ispTimeoutMs = WELINK.ispTimeoutMs,
    tenantKey = WELINK.ispTenantKey,
  } = options;
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available for ISP lookup");
  if (typeof FormData !== "function") throw new Error("FormData is not available for ISP lookup");
  const url = `${String(ispUrl).replace(/\/+$/, "")}/sdk_api/web/getIsp`;
  const form = new FormData();
  form.append("requestId", uuidV7());
  form.append("tenantKey", String(tenantKey));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, Number(ispTimeoutMs) || 1));
  try {
    const res = await fetchImpl(url, { method: "POST", body: form, signal: controller.signal });
    if (!res || res.ok === false) throw new Error(`ISP HTTP ${res ? res.status : "?"}`);
    const json = await res.json();
    return json;
  } finally {
    clearTimeout(timer);
  }
}

// Mirrors getCurrentIp(): single-line mode + domestic does an ISP lookup and
// picks the matching lineIp; any failure falls back to gsIpList[0].
export async function resolveGsIp(sdkData, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    ispUrl = WELINK.ispUrl,
    ispTimeoutMs = WELINK.ispTimeoutMs,
    tenantKey = WELINK.ispTenantKey,
    isOverseas = false,
  } = options;
  const parsed = parseGsAddress(sdkData);
  if (!parsed.isSingleLineModel) {
    return {
      ip: parsed.directIp,
      source: "direct",
      isSingleLineModel: false,
      gsIpList: [],
      isp: null,
    };
  }
  const first = parsed.gsIpList[0].lineIp;
  if (isOverseas) {
    return { ip: first, source: "first-line", isSingleLineModel: true, gsIpList: parsed.gsIpList, isp: null };
  }
  try {
    const resp = await lookupIsp({ fetchImpl, ispUrl, ispTimeoutMs, tenantKey });
    if (Number(resp?.code) === 200) {
      const isp = resp.data || {};
      const match = parsed.gsIpList.find((entry) => entry.type === isp.type);
      if (match) {
        return {
          ip: String(match.lineIp),
          source: "isp-match",
          isSingleLineModel: true,
          gsIpList: parsed.gsIpList,
          isp,
        };
      }
      return {
        ip: String(first),
        source: "isp-no-match-first-line",
        isSingleLineModel: true,
        gsIpList: parsed.gsIpList,
        isp,
      };
    }
    return {
      ip: String(first),
      source: "isp-bad-code-first-line",
      isSingleLineModel: true,
      gsIpList: parsed.gsIpList,
      isp: resp?.data ?? null,
    };
  } catch (err) {
    return {
      ip: String(first),
      source: "isp-error-first-line",
      isSingleLineModel: true,
      gsIpList: parsed.gsIpList,
      isp: null,
      error: err?.message || String(err),
    };
  }
}
