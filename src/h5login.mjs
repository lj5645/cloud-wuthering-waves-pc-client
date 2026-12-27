import fs from "node:fs";
import path from "node:path";
import { H5 } from "./constants.mjs";
import { getDataDir } from "./storage.mjs";
import {
  deviceNumFromDeviceId,
  maskPhone,
  maskToken,
  randomHex,
  uuidV7,
} from "./util.mjs";

export { maskPhone, maskToken };

export class H5ApiError extends Error {
  constructor(code, msg, raw) {
    super(`H5 API error code=${code}${msg ? `: ${msg}` : ""}`);
    this.name = "H5ApiError";
    this.code = Number(code);
    this.msg = msg || "";
    this.raw = raw;
  }
}

export class H5CaptchaRequiredError extends H5ApiError {
  constructor(scene, raw) {
    super(
      H5.codes.needGeetest,
      `GeeTest v4 captcha required (scene=${scene})`,
      raw,
    );
    this.name = "H5CaptchaRequiredError";
    this.scene = String(scene);
  }
}

export class H5AntiAddictionError extends H5ApiError {
  constructor(raw) {
    super(H5.codes.needAntiAddiction, raw?.msg || "anti-addiction / real-name verification required", raw);
    this.name = "H5AntiAddictionError";
  }
}

export class H5JdVerifyError extends H5ApiError {
  constructor(raw) {
    super(H5.codes.needJdVerify, raw?.msg || "JD verification required", raw);
    this.name = "H5JdVerifyError";
  }
}

export function encodeForm(fields) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined || value === null) continue;
    params.append(key, String(value));
  }
  return params.toString();
}

// Base form fields injected by the H5 SDK request interceptor.
export function buildH5Form(overrides = {}) {
  const form = {
    pkg: H5.pkg,
    platform: H5.platform,
    channelId: H5.channelId,
    redirect_uri: "1",
    __e__: "1",
    pack_mark: "1",
    deviceNum: overrides.deviceNum || randomHex(16),
    version: H5.sdkVersion,
    sdkVersion: H5.sdkVersion,
    response_type: "code",
    projectId: H5.projectId,
    productId: H5.productId,
    client_id: H5.clientId,
    client_secret: H5.clientSecret,
    ...overrides,
  };
  return form;
}

export function resolveH5Url(pathname, baseUrl = H5.apiBase) {
  const clean = String(pathname || "").trim();
  if (!clean) throw new Error("H5 endpoint path is required");
  const withPrefix = clean.startsWith(`${H5.apiPrefix}/`) ? clean : `${H5.apiPrefix}${clean.startsWith("/") ? "" : "/"}${clean}`;
  return `${baseUrl.replace(/\/+$/, "")}${withPrefix}`;
}

export async function h5Post(pathname, data = {}, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    baseUrl = H5.apiBase,
    timeoutMs = H5.timeoutMs,
    headers: extraHeaders = {},
    deviceNum,
    acceptLanguage = H5.defaultAcceptLanguage,
  } = options;
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available");
  const url = resolveH5Url(pathname, baseUrl);
  const form = buildH5Form({ ...(deviceNum ? { deviceNum } : {}), ...data });
  const body = encodeForm(form);
  const headers = {
    "Content-Type": `application/x-www-form-urlencoded;charset=UTF-8`,
    "Kr-Ver": H5.krVer,
    "Accept-Language": acceptLanguage,
    ...extraHeaders,
  };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    if (!res || !res.ok) throw new Error(`H5 HTTP ${res ? res.status : "?"}: ${url}`);
    const json = await res.json();
    if (!json || typeof json !== "object") throw new Error(`H5 invalid JSON response: ${url}`);
    return json;
  } catch (err) {
    if (timedOut) throw new Error(`H5 request timeout after ${timeoutMs}ms: ${pathname}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export function geetestFields(input) {
  if (!input || typeof input !== "object") throw new Error("geetest object is required");
  const source = input.data && typeof input.data === "object" ? { ...input, ...input.data } : input;
  const lotNumber = firstDefined(
    source.geetestLotNumber,
    source.lot_number,
    source.lotNumber,
  );
  const captchaOutput = firstDefined(
    source.geetestCaptchaOutput,
    source.captcha_output,
    source.captchaOutput,
  );
  const passToken = firstDefined(
    source.geetestPassToken,
    source.pass_token,
    source.passToken,
  );
  const genTime = firstDefined(
    source.geetestGenTime,
    source.gen_time,
    source.genTime,
  );
  const missing = [];
  if (lotNumber === undefined) missing.push("lot_number");
  if (captchaOutput === undefined) missing.push("captcha_output");
  if (passToken === undefined) missing.push("pass_token");
  if (genTime === undefined) missing.push("gen_time");
  if (missing.length > 0) {
    throw new Error(`geetest object missing required fields: ${missing.join(", ")}`);
  }
  return {
    geetestLotNumber: String(lotNumber),
    geetestCaptchaOutput: String(captchaOutput),
    geetestPassToken: String(passToken),
    geetestGenTime: String(genTime),
  };
}

export function loadGeeTestJson(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return geetestFields(raw);
}

export function defaultClientOs(platform = process.platform) {
  if (platform === "win32") return "Windows";
  if (platform === "darwin") return "Mac";
  return "Linux";
}

export async function sendPhoneCode(phone, options = {}) {
  if (!phone) throw new Error("phone is required");
  const data = { phone: String(phone) };
  if (options.geetest) Object.assign(data, geetestFields(options.geetest));
  const resp = await h5Post(H5.endpoints.loginGetPhoneCode, data, options);
  const code = Number(resp?.code);
  if (code === H5.codes.needGeetest) throw new H5CaptchaRequiredError("1", resp);
  if (code !== H5.codes.success) throw new H5ApiError(code, resp?.msg, resp);
  return resp;
}

export async function verifyPhoneCode(phone, code, options = {}) {
  if (!phone) throw new Error("phone is required");
  if (code === undefined || code === null || code === "") throw new Error("sms code is required");
  const data = {
    phone: String(phone),
    code: String(code),
    response_type: "code",
    client_id: H5.clientId,
    deviceModel: options.deviceModel || "Chrome",
    os: options.os || defaultClientOs(),
  };
  if (options.geetest) Object.assign(data, geetestFields(options.geetest));
  const resp = await h5Post(H5.endpoints.loginPhoneCode, data, options);
  const rc = Number(resp?.code);
  if (rc === H5.codes.needGeetest) throw new H5CaptchaRequiredError("2", resp);
  if (rc === H5.codes.needAntiAddiction) throw new H5AntiAddictionError(resp);
  if (rc === H5.codes.needJdVerify) throw new H5JdVerifyError(resp);
  if (rc !== H5.codes.success) throw new H5ApiError(rc, resp?.msg, resp);
  return resp;
}

export async function requestToken(authCode, options = {}) {
  if (!authCode) throw new Error("auth code is required");
  const resp = await h5Post(
    H5.endpoints.authGetToken,
    {
      code: String(authCode),
      client_id: H5.clientId,
      client_secret: H5.clientSecret,
      grant_type: "authorization_code",
    },
    options,
  );
  const rc = Number(resp?.code);
  if (rc !== H5.codes.success) throw new H5ApiError(rc, resp?.msg, resp);
  if (!resp?.data?.access_token) {
    throw new H5ApiError(rc, "getToken response missing access_token", resp);
  }
  return resp;
}

export async function fullPhoneLogin({ phone, code, geetest, deviceModel, os: clientOs, ...requestOptions } = {}) {
  const verifyResp = await verifyPhoneCode(phone, code, {
    geetest,
    deviceModel,
    os: clientOs,
    ...requestOptions,
  });
  const phoneData = verifyResp.data || {};
  const authCode = phoneData.code;
  if (!authCode) throw new H5ApiError(H5.codes.success, "phoneCode response missing login code", verifyResp);
  const tokenResp = await requestToken(authCode, requestOptions);
  const tokenData = tokenResp.data || {};
  const warnings = [];
  if (phoneData.idStat !== undefined && Number(phoneData.idStat) !== 0) {
    warnings.push(
      `idStat=${phoneData.idStat}: 实名认证/防沉迷状态不是 0，H5 页面此时会进入实名流程，云端登录可能受限`,
    );
  }
  const sdkLogin = {
    token: String(tokenData.access_token),
    sdk_openid: String(phoneData.id ?? ""),
    username: String(phoneData.username ?? ""),
    phone: String(phoneData.phone ?? phone ?? ""),
    cuid: String(phoneData.cuid ?? ""),
  };
  if (!sdkLogin.cuid) {
    warnings.push("phoneCode 响应缺少 cuid，云端登录可能失败");
  }
  return { sdkLogin, phoneData, tokenData, warnings };
}

// ---------------------------------------------------------------------------
// Session storage
// ---------------------------------------------------------------------------

export function defaultSessionPath() {
  if (process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION) return process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
  // Deprecated pre-0.3.19 environment variable name, still accepted.
  if (process.env.CLOUD_WUWA_DIRECT_SESSION) return process.env.CLOUD_WUWA_DIRECT_SESSION;
  return path.join(getDataDir(), "session.json");
}

export function normalizeSdkLogin(input) {
  if (!input || typeof input !== "object") throw new Error("sdkLogin must be an object");
  const token = String(input.token ?? "").trim();
  const cuid = String(input.cuid ?? "").trim();
  if (!token) throw new Error("sdkLogin.token is required");
  if (!cuid) throw new Error("sdkLogin.cuid is required");
  return {
    token,
    sdk_openid: String(input.sdk_openid ?? ""),
    username: String(input.username ?? ""),
    phone: String(input.phone ?? ""),
    cuid,
  };
}

export function normalizeImportedLogin(input) {
  if (!input || typeof input !== "object") throw new Error("import JSON must be an object");
  let source = input;
  if (input.sdkLogin && typeof input.sdkLogin === "object") source = input.sdkLogin;
  else if (input.loginConfig && typeof input.loginConfig === "object") source = input.loginConfig;
  else if (input.data && typeof input.data === "object" && (input.data.token || input.data.access_token)) source = input.data;
  const token = firstDefined(
    source.token,
    source.access_token,
    source.accessToken,
  );
  const sdkOpenid = firstDefined(
    source.sdk_openid,
    source.sdkOpenid,
    source.openid,
    source.id,
  );
  const cuid = firstDefined(source.cuid, source.userId);
  if (!token) throw new Error("imported login is missing token/access_token");
  if (!cuid) throw new Error("imported login is missing cuid");
  return {
    sdkLogin: normalizeSdkLogin({
      token,
      sdk_openid: sdkOpenid ?? "",
      username: firstDefined(source.username, source.userName, source.name) ?? "",
      phone: firstDefined(source.phone, source.mobile, source.phoneNumber) ?? "",
      cuid,
    }),
  };
}

export function importSessionFile(file) {
  if (!file) throw new Error("import file is required");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return normalizeImportedLogin(raw);
}

export function loadSession(file = defaultSessionPath()) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`invalid session file ${file}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.sdkLogin) {
    throw new Error(`invalid session file ${file}: missing sdkLogin`);
  }
  return {
    version: parsed.version ?? 1,
    updatedAt: parsed.updatedAt ?? null,
    deviceId: parsed.deviceId || uuidV7(),
    sdkLogin: normalizeSdkLogin(parsed.sdkLogin),
  };
}

export function saveSession(session, file = defaultSessionPath()) {
  if (!session || !session.sdkLogin) throw new Error("session.sdkLogin is required");
  const dir = path.dirname(file);
  const data = {
    version: 1,
    updatedAt: new Date().toISOString(),
    deviceId: session.deviceId || uuidV7(),
    sdkLogin: normalizeSdkLogin(session.sdkLogin),
  };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // best effort (e.g. Windows)
  }
  const tmp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${randomHex(4)}`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // best effort
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
  return data;
}

export function clearSession(file = defaultSessionPath()) {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // ignore
  }
}

export function h5DeviceNumForDeviceId(deviceId) {
  return deviceNumFromDeviceId(deviceId);
}

export function sessionSummary(session, file = defaultSessionPath()) {
  if (!session) return null;
  return {
    file,
    version: session.version,
    updatedAt: session.updatedAt,
    deviceId: session.deviceId,
    deviceNum: h5DeviceNumForDeviceId(session.deviceId),
    cuid: session.sdkLogin.cuid,
    sdk_openid: session.sdkLogin.sdk_openid,
    username: session.sdkLogin.username,
    phone: maskPhone(session.sdkLogin.phone),
    token: maskToken(session.sdkLogin.token),
  };
}
