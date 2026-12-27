#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CLOUD,
  CLOUD_CODE_NAMES,
  CODEC_TYPE,
  EXPERIMENT_VERSION,
  H5,
  PAY_TYPE,
  PAY_TYPE_LABELS,
  PROVIDER_TYPE,
  WELINK,
  defaultUserAgent,
} from "./src/constants.mjs";
import {
  CloudApiError,
  CloudClient,
  CloudSelectionError,
  formatWaitSeconds,
  getCardDescribe,
  normalizeRegions,
  selectPayType,
} from "./src/cloud.mjs";
import {
  H5ApiError,
  H5CaptchaRequiredError,
  clearSession,
  defaultSessionPath,
  fullPhoneLogin,
  h5Post,
  importSessionFile,
  loadGeeTestJson,
  loadSession,
  maskPhone,
  normalizeImportedLogin,
  saveSession,
  sendPhoneCode,
  sessionSummary,
} from "./src/h5login.mjs";
import {
  fetchSpeedConfig,
  measureSpeed,
  parseSpeedConfig,
  toNodeResult,
  toRegionDelayBody,
} from "./src/speed.mjs";
import { buildBizData, buildLaunchParams } from "./src/protocol.mjs";
import {
  buildPlaybackSdp,
  parseAnswerMedia,
  resolveMediaCommand,
  spawnPlayer,
  spawnRecorder,
  stopMediaProcess,
  writeSdpFile,
} from "./src/playback.mjs";
import { RtpRelay } from "./src/relay.mjs";
import { formatServerLabel, sanitizeServerAddressText } from "./src/server-label.mjs";
import { WelinkClient, parseDispatchMsg } from "./src/welink-client.mjs";
import { isAbortError, maskSecret, uuidV7 } from "./src/util.mjs";
import { getDataDir } from "./src/storage.mjs";
import { regionSelectModelLabel, resolveRegionSelectModel } from "./src/game-flow.mjs";

const HELP_TEXT = `cloud-wuthering-waves-pc-client ${EXPERIMENT_VERSION} — 无浏览器直连云·鸣潮游戏流实验原型

用法:
  node cli.mjs <command> [options]

命令:
  conf [--live] [--json]                     显示公开配置（--live 探测 H5 配置与 Welink 测速配置）
  ping [--count N] [--timeout MS] [--json]   测速 Welink 节点（WebSocket ping）
  login send-code <phone> [--geetest-json FILE | --lot-number ... --captcha-output ... --pass-token ... --gen-time ...]
  login verify <phone> <code> [geetest flags] [--device-model Chrome] [--os Windows] [--no-save]
  login import --json <file> | --token <t> --id <id> --cuid <cuid> [--username U] [--phone P]
  login show [--json]
  login logout
  wallet [--json]                            查看免费/付费时长与卡状态
  nodes [--ping-results FILE] [--json]       测速并获取区服节点列表
  start [options]                            登录云游戏 -> 选服 -> 下发 -> WebRTC 直连 -> ffplay/ffmpeg
  cancel                                     取消当前排队
  help

start 选项:
  --width N --height N --fps N --dpi N       画面参数（默认 1920x1080 / 60 / 96）
  --bitrate-gear 1|2 --bitrate N             画质档位（1=超清 10000/5000，2=均衡 8000/2000；默认 1）
  --codec 18                                 仅支持 H264 (18)
  --pay-type auto|free|pay|card|experience   时长类型（默认 auto）
  --region-model 0|1|2                       区服选择策略（默认跟随账号，未设置时同步官方默认 1 低延迟）
  --no-set-region-model                      不自动同步区服选择策略到云端
  --ping-results FILE                        使用已有节点测速结果，跳过在线测速
  --dry-run                                  只打印将要提交的参数，不真正开始
  --duration SEC                             连接后运行多少秒自动结束
  --no-player | --player CMD                 不启动/自定义播放器（默认 ffplay）
  --record FILE [--ffmpeg CMD]               ffmpeg 录制到文件（默认 ffmpeg）
  --port-video N --port-audio N              播放器本地 RTP 端口（默认 5004 / 5006）
  --record-port-video N --record-port-audio N 录制器本地 RTP 端口（默认 5014 / 5016）
  --sdp-dir DIR --keep-sdp                   自定义/保留生成的 SDP 文件
  --queue-poll MS                            排队轮询间隔（默认 10000）
  --handshake-timeout MS --connect-timeout MS
  --json                                     结果以 JSON 输出
  --session FILE                             会话文件（默认 <主程序目录>/data/session.json）
  --verbose                                  详细日志
`;

function toCamel(text) {
  return String(text).replace(/-([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
}

const BOOLEAN_KEYS = new Set(["help", "live", "verbose", "dryRun", "keepSdp", "save", "setRegionModel"]);
const OPTIONAL_VALUE_KEYS = new Set(["json", "player"]);

function parseEqValue(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

export function parseArgv(argv = []) {
  const positionals = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const token = String(argv[i]);
    if (token === "--") {
      positionals.push(...argv.slice(i + 1).map(String));
      break;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }
    let body = token.startsWith("--") ? token.slice(2) : token.slice(1);
    if (!body) continue;
    let inlineValue;
    const eq = body.indexOf("=");
    if (eq >= 0) {
      inlineValue = body.slice(eq + 1);
      body = body.slice(0, eq);
    }
    if (body.startsWith("no-")) {
      const key = toCamel(body.slice(3));
      options[key] = inlineValue !== undefined ? !parseEqValue(inlineValue) : false;
      continue;
    }
    const key = toCamel(body);
    if (inlineValue !== undefined) {
      options[key] = parseEqValue(inlineValue);
      continue;
    }
    if (BOOLEAN_KEYS.has(key)) {
      options[key] = true;
      continue;
    }
    if (OPTIONAL_VALUE_KEYS.has(key)) {
      const next = argv[i + 1];
      if (next !== undefined && !String(next).startsWith("-")) {
        options[key] = String(next);
        i += 1;
      } else {
        options[key] = true;
      }
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || String(next).startsWith("--")) {
      throw new Error(`选项 --${body} 缺少参数值`);
    }
    options[key] = String(next);
    i += 1;
  }
  return { positionals, options };
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function logLine(...args) {
  console.error(...args.map((arg) => (typeof arg === "string" ? sanitizeServerAddressText(arg) : arg)));
}

function jsonMode(options) {
  return Boolean(options.json);
}

function numberOption(value, name) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`参数 ${name} 不是有效数字: ${value}`);
  return n;
}

function intOption(value, name, defaultValue, { min = -Infinity, max = Infinity } = {}) {
  const n = value === undefined ? defaultValue : numberOption(value, name);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`参数 ${name} 必须是 ${min}..${max} 的整数: ${value}`);
  }
  return n;
}

function portOption(value, name, defaultValue) {
  return intOption(value, name, defaultValue, { min: 1, max: 65535 });
}

function sessionPathFrom(options) {
  return options.session ? String(options.session) : defaultSessionPath();
}

function requireSession(file) {
  const session = loadSession(file);
  if (!session) {
    throw new Error(
      `未找到会话文件 ${file}；请先运行 "login verify <phone> <code>" 或 "login import --json <file>"`,
    );
  }
  return session;
}

async function createCloudClient(session) {
  const client = new CloudClient({ deviceId: session.deviceId || uuidV7() });
  await client.login(session.sdkLogin);
  return client;
}

function buildGeetestOptions(options) {
  if (options.geetestJson) return loadGeeTestJson(String(options.geetestJson));
  const keys = ["lotNumber", "captchaOutput", "passToken", "genTime"];
  if (!keys.some((key) => options[key] !== undefined)) return undefined;
  const out = {};
  for (const key of keys) {
    if (options[key] !== undefined) out[key] = String(options[key]);
  }
  return out;
}

function explainLoginError(err) {
  if (err instanceof H5CaptchaRequiredError) {
    logLine(`需要 GeeTest v4 验证码 (scene=${err.scene})`);
    logLine(
      "  请先在浏览器完成官方 H5 登录/验证码，或通过抓包/官方页面拿到 geetest 结果后传入:",
    );
    logLine(
      "  --lot-number <lot_number> --captcha-output <captcha_output> --pass-token <pass_token> --gen-time <gen_time>",
    );
    logLine("  或 --geetest-json <file>（包含 lot_number/captcha_output/pass_token/gen_time）");
  }
}

function cardText(card) {
  if (!card) return "无";
  return `${card.name} day=${card.day} hour=${card.hour} (payType=${card.payType})`;
}

async function handleConf(options) {
  const conf = {
    experimentVersion: EXPERIMENT_VERSION,
    h5: {
      apiBase: H5.apiBase,
      apiPrefix: H5.apiPrefix,
      krVer: H5.krVer,
      sdkVersion: H5.sdkVersion,
      pkg: H5.pkg,
      platform: H5.platform,
      channelId: H5.channelId,
      projectId: H5.projectId,
      productId: H5.productId,
      clientId: H5.clientId,
      clientSecret: maskSecret(H5.clientSecret),
      geetestCaptchaId: H5.geetest.mainlandCaptchaId,
      endpoints: H5.endpoints,
    },
    cloud: {
      baseUrl: CLOUD.baseUrl,
      appVersion: CLOUD.appVersion,
      platform: CLOUD.platform,
      timeoutMs: CLOUD.timeoutMs,
      queuePollMs: CLOUD.queuePollMs,
      endpoints: CLOUD.endpoints,
    },
    welink: {
      tenantKey: WELINK.tenantKey,
      ispTenantKey: WELINK.ispTenantKey,
      gameId: WELINK.gameId,
      clientVer: WELINK.clientVer,
      signalDomain: WELINK.signalDomain,
      signalPath: WELINK.signalingPath,
      ispUrl: WELINK.ispUrl,
      speedConfigHosts: WELINK.speedConfigHosts,
      launch: WELINK.launch,
    },
    media: {
      player: resolveMediaCommand("ffplay"),
      recorder: resolveMediaCommand("ffmpeg"),
    },
    userAgent: defaultUserAgent(),
  };
  if (options.live) {
    const live = {};
    try {
      const resp = await h5Post(H5.endpoints.sysConf, {});
      const data = resp?.data;
      live.h5SysConf = {
        ok: Number(resp?.code) === H5.codes.success,
        code: resp?.code ?? null,
        msg: resp?.msg || "",
        dataKeys: data && typeof data === "object" ? Object.keys(data).slice(0, 50) : [],
      };
    } catch (err) {
      live.h5SysConf = { ok: false, error: err?.message || String(err) };
    }
    try {
      const fetched = await fetchSpeedConfig();
      const parsed = parseSpeedConfig(fetched.config);
      live.speedConfig = {
        ok: true,
        host: fetched.host,
        lineCount: parsed.lines.length,
        constants: parsed.constants,
      };
    } catch (err) {
      live.speedConfig = { ok: false, error: err?.message || String(err) };
    }
    conf.live = live;
  }
  if (jsonMode(options)) {
    printJson(conf);
    return 0;
  }
  console.log(`cloud-wuthering-waves-pc-client ${conf.experimentVersion}`);
  console.log(`H5: ${conf.h5.apiBase}${conf.h5.apiPrefix}  pkg=${conf.h5.pkg} project=${conf.h5.projectId} product=${conf.h5.productId}`);
  console.log(`     clientId=${conf.h5.clientId} clientSecret=${conf.h5.clientSecret} captchaId=${conf.h5.geetestCaptchaId}`);
  console.log(`CLOUD: ${conf.cloud.baseUrl} appVersion=${conf.cloud.appVersion} platform=${conf.cloud.platform}`);
  console.log(`WELINK: signal=${conf.welink.signalDomain}${conf.welink.signalPath} tenant=${conf.welink.tenantKey}`);
  console.log(`        game=${conf.welink.gameId} clientVer=${conf.welink.clientVer}`);
  console.log(`        launch default=${conf.welink.launch.width}x${conf.welink.launch.height}@${conf.welink.launch.fps} gear=${conf.welink.launch.defaultBitRateGear}`);
  console.log(`MEDIA: player=${conf.media.player} recorder=${conf.media.recorder}`);
  if (conf.live) {
    console.log(`LIVE h5SysConf: ${JSON.stringify(conf.live.h5SysConf)}`);
    console.log(`LIVE speedConfig: ${JSON.stringify(conf.live.speedConfig)}`);
  }
  return 0;
}

async function handlePing(options) {
  const count = numberOption(options.count, "--count");
  if (count !== undefined && (!Number.isInteger(count) || count <= 0)) {
    throw new Error(`参数 --count 必须是正整数: ${options.count}`);
  }
  const timeout = numberOption(options.timeout, "--timeout");
  if (timeout !== undefined && timeout <= 0) throw new Error(`参数 --timeout 必须大于 0: ${options.timeout}`);
  const result = await measureSpeed({
    ...(count !== undefined ? { pingCount: count } : {}),
    ...(timeout !== undefined ? { timeoutMs: timeout } : {}),
  });
  const payload = {
    configHost: result.configHost,
    constants: result.constants,
    lineCount: result.lines.length,
    failedCount: result.failedCount,
    nodeResult: result.nodeResult,
  };
  if (jsonMode(options)) {
    printJson(payload);
    return 0;
  }
  logLine(
    `[ping] 配置来源 ${result.configHost}，可用节点 ${result.nodeResult.length}，失败线路 ${result.failedCount}/${result.lines.length}`,
  );
  for (const node of result.nodeResult) {
    console.log(`${node.nodeId}\t${node.nodeName || node.lineId || ""}\t${node.pingResult}ms`);
  }
  return 0;
}

async function handleLogin(args, options) {
  const sub = args[0] || "show";
  const sessionFile = sessionPathFrom(options);
  if (sub === "send-code") {
    const phone = args[1];
    if (!phone) throw new Error("用法: login send-code <phone>");
    const geetest = buildGeetestOptions(options);
    const resp = await sendPhoneCode(phone, geetest ? { geetest } : {});
    logLine(`[login] 验证码请求已发送: ${maskPhone(phone)} (code=${resp?.code ?? "?"})`);
    if (jsonMode(options)) printJson({ ok: true, code: resp?.code ?? null, msg: resp?.msg || "", phone: maskPhone(phone) });
    else console.log(`验证码已发送到 ${maskPhone(phone)}（如收到，请运行 login verify <phone> <code>）`);
    return 0;
  }
  if (sub === "verify") {
    const phone = args[1];
    const code = args[2];
    if (!phone || !code) throw new Error("用法: login verify <phone> <code> [geetest flags]");
    const geetest = buildGeetestOptions(options);
    const { sdkLogin, warnings } = await fullPhoneLogin({
      phone,
      code,
      ...(geetest ? { geetest } : {}),
      deviceModel: options.deviceModel ? String(options.deviceModel) : undefined,
      os: options.os ? String(options.os) : undefined,
    });
    for (const warning of warnings) logLine(`[警告] ${warning}`);
    let deviceId = uuidV7();
    try {
      const existing = loadSession(sessionFile);
      if (existing?.deviceId) deviceId = existing.deviceId;
    } catch {
      // ignore corrupt old session; overwrite below
    }
    const shouldSave = options.save !== false;
    let saved = null;
    if (shouldSave) saved = saveSession({ deviceId, sdkLogin }, sessionFile);
    const session = saved || { deviceId, sdkLogin };
    const summary = sessionSummary(session, sessionFile);
    if (jsonMode(options)) {
      printJson({ ok: true, saved: shouldSave, session: summary, warnings });
    } else {
      console.log(`登录成功: cuid=${summary.cuid} user=${summary.username || "(空)"} phone=${summary.phone || "(空)"}`);
      console.log(`会话文件: ${shouldSave ? summary.file : "(未保存，--no-save)"}`);
      console.log(`token: ${summary.token}`);
    }
    return 0;
  }
  if (sub === "import") {
    let imported;
    const jsonArg = options.json;
    const fileArg =
      options.file || options.importFile || (typeof jsonArg === "string" ? jsonArg : null) || args[1] || null;
    if (fileArg && (typeof jsonArg === "string" || options.file || options.importFile || !options.token)) {
      imported = importSessionFile(String(fileArg));
    } else if (options.token) {
      imported = normalizeImportedLogin({
        token: options.token,
        id: options.id ?? options.sdkOpenid ?? options.openid ?? "",
        cuid: options.cuid ?? options.userId,
        username: options.username ?? "",
        phone: options.phone ?? "",
      });
    } else {
      throw new Error("用法: login import --json <file> 或 --token <t> --id <id> --cuid <cuid>");
    }
    let deviceId = uuidV7();
    try {
      const existing = loadSession(sessionFile);
      if (existing?.deviceId) deviceId = existing.deviceId;
    } catch {
      // ignore
    }
    const saved = saveSession({ deviceId, sdkLogin: imported.sdkLogin }, sessionFile);
    const summary = sessionSummary(saved, sessionFile);
    if (jsonMode(options) && jsonArg === true) printJson({ ok: true, session: summary });
    else if (jsonMode(options) && typeof jsonArg !== "string") printJson({ ok: true, session: summary });
    else console.log(`已导入并保存会话: ${summary.file} cuid=${summary.cuid} user=${summary.username || "(空)"}`);
    return 0;
  }
  if (sub === "show") {
    const session = loadSession(sessionFile);
    if (!session) {
      logLine(`未找到会话: ${sessionFile}`);
      if (jsonMode(options)) printJson({ found: false, file: sessionFile });
      return 1;
    }
    const summary = sessionSummary(session, sessionFile);
    if (jsonMode(options)) {
      printJson({ found: true, session: summary });
    } else {
      console.log(`会话文件: ${summary.file}`);
      console.log(`更新时间: ${summary.updatedAt || "(未知)"}`);
      console.log(`deviceId: ${summary.deviceId} deviceNum=${summary.deviceNum}`);
      console.log(`cuid: ${summary.cuid} sdk_openid=${summary.sdk_openid || "(空)"}`);
      console.log(`username: ${summary.username || "(空)"} phone=${summary.phone || "(空)"}`);
      console.log(`token: ${summary.token}`);
    }
    return 0;
  }
  if (sub === "logout") {
    clearSession(sessionFile);
    if (jsonMode(options)) printJson({ ok: true, cleared: sessionFile });
    else console.log(`已清除会话: ${sessionFile}`);
    return 0;
  }
  throw new Error(`未知 login 子命令: ${sub}`);
}

async function handleWallet(options) {
  const session = requireSession(sessionPathFrom(options));
  const cloud = await createCloudClient(session);
  const wallet = await cloud.walletInfo();
  const card = getCardDescribe(wallet);
  let autoPayType = null;
  let selectionError = null;
  try {
    autoPayType = selectPayType(wallet, { override: "auto" });
  } catch (err) {
    selectionError = err?.message || String(err);
  }
  const summary = {
    freeSeconds: Number(wallet?.freeTimeInfo?.leftSeconds ?? 0),
    paySeconds: Number(wallet?.payTimeInfo?.leftSeconds ?? 0),
    card,
    autoPayType,
    autoPayTypeLabel: autoPayType !== null ? PAY_TYPE_LABELS[autoPayType] || String(autoPayType) : null,
    selectionError,
    wallet,
  };
  if (jsonMode(options)) {
    printJson(summary);
    return 0;
  }
  console.log(`免费时长: ${summary.freeSeconds} 秒`);
  console.log(`付费时长: ${summary.paySeconds} 秒`);
  console.log(`卡状态: ${cardText(card)}`);
  console.log(`自动选择 payType: ${summary.autoPayType ?? "无"} ${summary.autoPayTypeLabel || ""}${selectionError ? ` (${selectionError})` : ""}`);
  return 0;
}

export function loadPingResults(file) {
  if (!file) throw new Error("ping results file is required");
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(String(file), "utf8"));
  } catch (err) {
    throw new Error(`读取测速结果文件 ${file} 失败: ${err.message}`);
  }
  let list = null;
  if (Array.isArray(raw)) list = raw;
  else if (Array.isArray(raw?.nodeResult)) list = raw.nodeResult;
  else if (Array.isArray(raw?.results)) list = raw.results;
  else if (Array.isArray(raw?.data?.nodeResult)) list = raw.data.nodeResult;
  else if (Array.isArray(raw?.data)) list = raw.data;
  if (!list) {
    throw new Error(`无法从 ${file} 解析节点测速结果（期望数组或含 nodeResult/results 的对象）`);
  }
  const normalized = list.filter(
    (entry) =>
      entry &&
      entry.nodeId !== undefined &&
      entry.nodeId !== null &&
      Number.isFinite(Number(entry.pingResult)),
  );
  if (normalized.length === 0) throw new Error(`测速结果文件 ${file} 中没有有效 nodeId/pingResult`);
  return toNodeResult(normalized);
}

async function collectPing(options, log) {
  if (options.pingResults) {
    const nodeResult = loadPingResults(String(options.pingResults));
    log(`[ping] 从文件加载节点结果: ${nodeResult.length} 个 (${options.pingResults})`);
    return { nodeResult, configHost: null, failedCount: 0, lineCount: nodeResult.length };
  }
  const count = numberOption(options.count, "--count");
  if (count !== undefined && (!Number.isInteger(count) || count <= 0)) {
    throw new Error(`参数 --count 必须是正整数: ${options.count}`);
  }
  const timeout = numberOption(options.timeout, "--timeout");
  if (timeout !== undefined && timeout <= 0) throw new Error(`参数 --timeout 必须大于 0: ${options.timeout}`);
  log("[ping] 开始 Welink 节点测速（WebSocket ping）...");
  const speed = await measureSpeed({
    ...(count !== undefined ? { pingCount: count } : {}),
    ...(timeout !== undefined ? { timeoutMs: timeout } : {}),
  });
  log(
    `[ping] 测速完成: ${speed.nodeResult.length} 个节点可用，${speed.failedCount}/${speed.lines.length} 条线路失败，配置源=${speed.configHost}`,
  );
  return {
    nodeResult: speed.nodeResult,
    configHost: speed.configHost,
    failedCount: speed.failedCount,
    lineCount: speed.lines.length,
    constants: speed.constants,
  };
}

function regionScoreList(resp) {
  if (Array.isArray(resp)) return resp;
  for (const key of ["multiVendorNodeList", "list", "regionList", "data"]) {
    if (Array.isArray(resp?.[key])) return resp[key];
  }
  return [];
}

async function handleNodes(options) {
  const session = requireSession(sessionPathFrom(options));
  const cloud = await createCloudClient(session);
  const ping = await collectPing(options, logLine);
  const resp = await cloud.getRegionToScore(toRegionDelayBody(ping.nodeResult));
  const regions = normalizeRegions(regionScoreList(resp));
  const payload = {
    configHost: ping.configHost,
    failedCount: ping.failedCount,
    lineCount: ping.lineCount,
    nodeResult: ping.nodeResult,
    regions,
  };
  if (jsonMode(options)) {
    printJson(payload);
    return 0;
  }
  console.log(`区服节点 (${regions.length}):`);
  for (const region of regions) {
    const count = Array.isArray(region.nodeList) ? region.nodeList.length : 0;
    console.log(
      `${region.name}\tstate=${region.state}\tping=${region.ping}ms\trecommend=${region.recommend ? 1 : 0}\tnodes=${count}`,
    );
  }
  return 0;
}

// dispatchResult from CommonStartGame / CommonQueueInfo looks like
// { dispatchMsg: "<json string or object>" } and startGame(t) passes
// t.dispatchMsg into the vendor adapter (WelinkCloudGame.startGame).
export function extractDispatchInfo(dispatchInfo) {
  const info = dispatchInfo || {};
  const providerType = info.providerType ?? info.raw?.providerType ?? null;
  if (
    providerType !== null &&
    providerType !== undefined &&
    Number(providerType) !== PROVIDER_TYPE.WELINK
  ) {
    throw new Error(
      `下发通道 providerType=${providerType} 不是 Welink (${PROVIDER_TYPE.WELINK})，本实验只支持 Welink 直连`,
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

async function waitForDispatchInteractive(cloud, options, log) {
  const pollMs = intOption(options.queuePollMs, "--queue-poll", CLOUD.queuePollMs, {
    min: 100,
    max: 600000,
  });
  const controller = new AbortController();
  let receivedSignal = null;
  const onSignal = (signal) => {
    if (!receivedSignal) {
      receivedSignal = signal;
      log(`[queue] 收到 ${signal}，取消排队...`);
      controller.abort();
    }
  };
  const onSigint = () => onSignal("SIGINT");
  const onSigterm = () => onSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  try {
    const dispatch = await cloud.waitForDispatch({
      pollMs,
      signal: controller.signal,
      onQueue: ({ waitingTime }) => {
        log(`[queue] 排队中，预计等待 ${formatWaitSeconds(waitingTime)}`);
      },
    });
    return { aborted: false, dispatch };
  } catch (err) {
    if (isAbortError(err) || controller.signal.aborted) {
      try {
        await cloud.cancelQueue();
        log("[queue] 已取消排队");
      } catch (cancelErr) {
        log(`[queue] 取消排队失败: ${cancelErr?.message || cancelErr}`);
      }
      return { aborted: true, signal: receivedSignal };
    }
    throw err;
  } finally {
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);
  }
}

async function handleCancel(options) {
  const session = requireSession(sessionPathFrom(options));
  const cloud = await createCloudClient(session);
  const resp = await cloud.cancelQueue();
  if (jsonMode(options)) printJson({ ok: true, code: resp?.code ?? null, msg: resp?.msg || "" });
  else console.log(`已取消当前排队 (code=${resp?.code ?? "?"})`);
  return 0;
}

function waitChildExit(proc, timeoutMs = 1500) {
  if (!proc || !proc.exit) return Promise.resolve(null);
  return Promise.race([
    proc.exit,
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    }),
  ]);
}

function mediaCodecSummary(media) {
  const fmt = (codecs) =>
    (codecs || [])
      .map((codec) => {
        const m = /^a=rtpmap:\d+\s+(\S+)/.exec(codec.rtpmapLine || "");
        return m ? `${codec.pt}:${m[1]}` : String(codec.pt);
      })
      .join(", ");
  return `video=[${fmt(media?.video?.codecs)}] audio=[${fmt(media?.audio?.codecs)}]`;
}

async function handleStart(args, options) {
  const log = (line) => logLine(line);
  const verbose = Boolean(options.verbose);

  const width = intOption(options.width, "--width", WELINK.launch.width, { min: 160, max: 7680 });
  const height = intOption(options.height, "--height", WELINK.launch.height, { min: 120, max: 4320 });
  const fps = intOption(options.fps, "--fps", WELINK.launch.fps, { min: 1, max: 240 });
  const dpi = intOption(options.dpi, "--dpi", WELINK.launch.dpi, { min: 1, max: 1000 });
  const codecType = intOption(options.codec, "--codec", WELINK.launch.codecType, { min: 1, max: 1000 });
  if (codecType !== CODEC_TYPE.H264) {
    throw new Error(`本实验只支持 H264 (--codec ${CODEC_TYPE.H264})，收到 --codec ${codecType}`);
  }
  const bitrateGear = intOption(
    options.bitrateGear,
    "--bitrate-gear",
    WELINK.launch.defaultBitRateGear,
    { min: 1, max: 2 },
  );
  const bitrate = numberOption(options.bitrate, "--bitrate");
  if (bitrate !== undefined && (!Number.isFinite(bitrate) || bitrate <= 0)) {
    throw new Error(`参数 --bitrate 必须大于 0: ${options.bitrate}`);
  }
  const payTypeOverride = options.payType === undefined ? "auto" : String(options.payType);
  const regionModel =
    options.regionModel === undefined || String(options.regionModel).toLowerCase() === "auto"
      ? null
      : intOption(options.regionModel, "--region-model", 0, { min: 0, max: 2 });
  const syncRegionModel = options.setRegionModel !== false;
  const duration = numberOption(options.duration, "--duration");
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) {
    throw new Error(`参数 --duration 必须大于 0: ${options.duration}`);
  }
  const handshakeTimeoutMs = numberOption(options.handshakeTimeout, "--handshake-timeout");
  if (handshakeTimeoutMs !== undefined && handshakeTimeoutMs <= 0) {
    throw new Error(`参数 --handshake-timeout 必须大于 0: ${options.handshakeTimeout}`);
  }
  const connectTimeoutMs = numberOption(options.connectTimeout, "--connect-timeout");
  if (connectTimeoutMs !== undefined && connectTimeoutMs <= 0) {
    throw new Error(`参数 --connect-timeout 必须大于 0: ${options.connectTimeout}`);
  }
  // Validate --queue-poll early even when no queue is expected.
  intOption(options.queuePollMs, "--queue-poll", CLOUD.queuePollMs, { min: 100, max: 600000 });

  const playerEnabled = options.player !== false;
  const playerCmd = typeof options.player === "string" && options.player ? options.player : "ffplay";
  const recordPath = options.record ? path.resolve(String(options.record)) : null;
  const ffmpegCmd = options.ffmpeg ? String(options.ffmpeg) : "ffmpeg";
  const videoPort = portOption(options.portVideo, "--port-video", 5004);
  const audioPort = portOption(options.portAudio, "--port-audio", 5006);
  const recordVideoPort = portOption(options.recordPortVideo, "--record-port-video", 5014);
  const recordAudioPort = portOption(options.recordPortAudio, "--record-port-audio", 5016);
  if (playerEnabled && recordPath) {
    if (videoPort === recordVideoPort) {
      throw new Error("播放器与录制器的视频端口不能相同 (--port-video / --record-port-video)");
    }
    if (audioPort === recordAudioPort) {
      throw new Error("播放器与录制器的音频端口不能相同 (--port-audio / --record-port-audio)");
    }
  }
  const keepSdp = Boolean(options.keepSdp);
  const sdpDirOption = options.sdpDir ? path.resolve(String(options.sdpDir)) : null;

  // --- cloud: login, wallet, pay type, regions -----------------------------
  const session = requireSession(sessionPathFrom(options));
  const cloud = await createCloudClient(session);
  const wallet = await cloud.walletInfo();
  const card = getCardDescribe(wallet);
  const chosenPayType = selectPayType(wallet, { override: payTypeOverride });
  log(
    `[cloud] 免费=${Number(wallet?.freeTimeInfo?.leftSeconds ?? 0)}s 付费=${Number(wallet?.payTimeInfo?.leftSeconds ?? 0)}s 卡=${card ? `${card.name} day=${card.day} hour=${card.hour}` : "无"} payType=${chosenPayType}(${PAY_TYPE_LABELS[chosenPayType] || chosenPayType})`,
  );
  const regionSelection = await resolveRegionSelectModel(cloud, {
    regionModel,
    syncRegionModel,
  });
  log(
    `[cloud] ${regionSelection.synced ? "已同步区服选择策略" : "区服选择策略"}: ${regionSelection.regionModel} (${regionSelectModelLabel(regionSelection.regionModel)})`,
  );
  const ping = await collectPing(options, log);
  const scoreResp = await cloud.getRegionToScore(toRegionDelayBody(ping.nodeResult));
  const regions = normalizeRegions(regionScoreList(scoreResp));
  if (regions.length === 0) throw new Error("GetRegionToScore 未返回任何可用区服");
  const nodeList = regions.flatMap((region) => (Array.isArray(region.nodeList) ? region.nodeList : []));
  if (nodeList.length === 0) throw new Error("可用区服均没有节点 (nodeList 为空)");
  log(
    `[cloud] 区服 ${regions.length} 个，节点 ${nodeList.length} 个，首选区服=${regions[0].name} (state=${regions[0].state} ping=${regions[0].ping}ms)`,
  );

  const ua = defaultUserAgent();
  const launchParams = buildLaunchParams({
    width,
    height,
    fps,
    dpi,
    bitRateGear: bitrateGear,
    ...(bitrate !== undefined ? { bitRate: bitrate } : {}),
    codecType,
  });
  const bizData = buildBizData({ ua, pingResults: ping.nodeResult });
  const wlResourceData = { ...launchParams, bizData };
  const resourceData = { wlResourceData };

  if (options.dryRun) {
    const summary = {
      dryRun: true,
      payType: chosenPayType,
      payTypeLabel: PAY_TYPE_LABELS[chosenPayType] || String(chosenPayType),
      regions: regions.map((region) => ({
        name: region.name,
        state: region.state,
        ping: region.ping,
        recommend: region.recommend,
        nodes: Array.isArray(region.nodeList) ? region.nodeList.length : 0,
      })),
      nodeListCount: nodeList.length,
      primaryRegion: regions[0].name,
      nodeResult: ping.nodeResult,
      resourceData,
      player: playerEnabled ? { command: playerCmd, videoPort, audioPort } : null,
      recorder: recordPath
        ? { command: ffmpegCmd, output: recordPath, videoPort: recordVideoPort, audioPort: recordAudioPort }
        : null,
    };
    if (jsonMode(options)) printJson(summary);
    else {
      console.log(`[dry-run] payType=${summary.payType} 区服=${summary.regions.map((r) => r.name).join(",")} 节点=${nodeList.length}`);
      console.log(JSON.stringify(resourceData, null, 2));
    }
    return 0;
  }

  // --- cloud: CommonStartGame + optional queue wait -------------------------
  log("[cloud] 提交 CommonStartGame...");
  const startResp = await cloud.startGame({ nodeList, resourceData, payType: chosenPayType });
  let dispatchInfo;
  if (Number(startResp.code) === CLOUD.codes.queuing) {
    log(`[queue] 进入排队 (waitingTime=${startResp.data?.waitingTime ?? "?"})`);
    const waited = await waitForDispatchInteractive(cloud, options, log);
    if (waited.aborted) return waited.signal === "SIGTERM" ? 143 : 130;
    dispatchInfo = waited.dispatch;
  } else {
    dispatchInfo = {
      dispatchResult: startResp.data?.dispatchResult,
      providerType: startResp.data?.providerType,
      waitingTime: startResp.data?.waitingTime,
      raw: startResp.data,
    };
  }
  log(`[cloud] 下发完成 providerType=${dispatchInfo.providerType ?? "?"}`);
  const { sdkData } = extractDispatchInfo(dispatchInfo);
  log(
    `[cloud] dispatchMsg 已解析 (gsIp=${Array.isArray(sdkData.gsIp) || String(sdkData.gsIp || "").includes("type") ? "list" : sdkData.gsIp ? "string" : "missing"}, gsVer=${sdkData.gsVer ?? "?"}, schemeType=${sdkData.schemeType ?? "?"})`,
  );

  // --- Welink direct stream ------------------------------------------------
  let relay = null;
  let welinkClient = null;
  let playerProc = null;
  let recorderProc = null;
  let sdpDir = null;
  const sdpFiles = [];
  let durationTimer = null;
  let statsTimer = null;
  let stopping = false;
  let finishReason = null;
  let finishResolve = null;
  const finished = new Promise((resolve) => {
    finishResolve = resolve;
  });
  const requestFinish = (reason) => {
    if (finishReason) return;
    finishReason = String(reason);
    if (!stopping) log(`[end] 结束原因: ${finishReason}`);
    if (finishResolve) {
      const resolve = finishResolve;
      finishResolve = null;
      resolve(finishReason);
    }
  };
  let serverExitInfo = null;
  let streamStartedAt = null;
  let connectPending = true;
  const firstRtpSeen = { video: false, audio: false };
  let reason = null;
  let resultCode = 0;

  const onSignal = (signal) => {
    if (finishReason) {
      log(`[signal] 再次收到 ${signal}，强制退出`);
      process.exit(signal === "SIGINT" ? 130 : 143);
    }
    log(`[signal] 收到 ${signal}，正在退出...`);
    requestFinish(`signal:${signal}`);
    if (connectPending && welinkClient && !welinkClient.closed) {
      welinkClient.close({ sendExit: false, graceMs: 0 }).catch(() => {});
    }
  };
  const onSigint = () => onSignal("SIGINT");
  const onSigterm = () => onSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  relay = new RtpRelay({
    onError: (err) => log(`[relay] UDP 错误: ${err?.message || err}`),
  });
  const videoTargets = [];
  const audioTargets = [];
  if (playerEnabled) {
    videoTargets.push(videoPort);
    audioTargets.push(audioPort);
  }
  if (recordPath) {
    videoTargets.push(recordVideoPort);
    audioTargets.push(recordAudioPort);
  }
  relay.setTargets({ video: videoTargets, audio: audioTargets });

  const welinkOptions = {
    sdkData,
    width,
    height,
    codecType,
    logger: (line) => log(line),
  };
  if (handshakeTimeoutMs !== undefined) welinkOptions.handshakeTimeoutMs = handshakeTimeoutMs;
  if (connectTimeoutMs !== undefined) welinkOptions.connectTimeoutMs = connectTimeoutMs;
  welinkClient = new WelinkClient(welinkOptions);

  welinkClient.on("track", ({ kind }) => log(`[welink] 远端 ${kind} 轨道已接收`));
  welinkClient.on("rtp", (evt) => {
    if (!stopping && relay) relay.send(evt.kind, evt.packet);
    if (!firstRtpSeen[evt.kind]) {
      firstRtpSeen[evt.kind] = true;
      const label = evt.kind === "video" ? "视频" : "音频";
      const elapsed = streamStartedAt ? ` +${Date.now() - streamStartedAt}ms` : "";
      log(
        `[rtp] 首个${label}包 ${evt.packet.length} bytes pt=${evt.payloadType} seq=${evt.sequenceNumber} ssrc=${evt.ssrc}${evt.info?.type ? ` type=${evt.info.type}` : ""}${elapsed}`,
      );
    }
  });
  welinkClient.on("progress", (action) => {
    log(`[game] 启动进度: ${action.label || action.stage} (stage=${action.stage})`);
  });
  welinkClient.on("business_data", () => log("[game] 收到业务数据请求，已回执 BusinessDataConfirm"));
  welinkClient.on("packed_data_sent", ({ bytes }) => log(`[game] 已发送 PackedData (${bytes} bytes)`));
  welinkClient.on("server_exit", (info) => {
    serverExitInfo = { code: info.code, message: info.message, cmd: info.cmd };
    log(`[game] 服务端结束会话: cmd=${info.cmd} code=${info.code}${info.message ? ` message=${info.message}` : ""}`);
    requestFinish("server_exit");
  });
  welinkClient.on("restart", (info) => {
    log(`[game] 服务端请求重启 (cmd=${info.cmd} code=${info.code} ${info.message || ""})；实验原型不自动重连`);
  });
  welinkClient.on("timeout", ({ stage }) => {
    log(`[welink] 超时: ${stage}`);
    if (stage === "connect") requestFinish("connect_timeout");
  });
  welinkClient.on("ice_failed", ({ state, origin }) => {
    log(`[welink] ICE 失败 (${origin}=${state})`);
    requestFinish("ice_failed");
  });
  welinkClient.on("datachannel_closed", () => {
    log("[welink] DataChannel 已关闭");
    requestFinish("datachannel_closed");
  });
  welinkClient.on("disconnected", () => log("[welink] ICE 中断，等待自动恢复..."));
  welinkClient.on("signal_error", ({ message }) => log(`[welink] 信令 WebSocket 错误: ${message}`));
  welinkClient.on("server_error", ({ code, message }) => log(`[welink] 信令代理错误: ${code} ${message}`));
  welinkClient.on("send_error", ({ label, message }) => log(`[welink] 发送 ${label} 失败: ${message}`));
  welinkClient.on("protocol_error", ({ message, bytes }) => log(`[welink] 协议解析错误 (${bytes} bytes): ${message}`));
  welinkClient.on("connected", ({ state, origin }) => log(`[welink] 已连接 (${origin}=${state})`));
  welinkClient.on("datachannel_open", () => log("[welink] DataChannel 已打开"));
  welinkClient.on("signal_closed", ({ code, reason: closeReason }) => {
    if (!finishReason || verbose) {
      log(`[welink] 信令 WebSocket 已关闭 code=${code ?? ""} reason=${closeReason || ""}`);
    }
  });
  welinkClient.on("heartbeat_ack", ({ arg }) => {
    if (verbose) log(`[welink] 心跳回包 arg=${arg}`);
  });
  welinkClient.on("command", (info) => {
    if (verbose) {
      log(`[welink] 收到命令 "${info.cmd}" arg="${String(info.arg ?? "").slice(0, 120)}"`);
    }
  });
  welinkClient.on("unhandled_command", ({ cmd }) => {
    if (verbose) log(`[welink] 未处理命令 "${cmd}"`);
  });

  try {
    let conn;
    try {
      conn = await welinkClient.connect();
    } finally {
      connectPending = false;
    }
    streamStartedAt = Date.now();
    log(
      `[welink] 握手完成: GS ${formatServerLabel({ source: conn.source })} candidates=${conn.candidates}${conn.munged ? " stereo=1 已注入" : ""}`,
    );

    if (!finishReason) {
      const answerSdp = welinkClient.answerSdp;
      const media = parseAnswerMedia(answerSdp);
      log(`[playback] 远端媒体: ${mediaCodecSummary(media)}`);
      if (sdpDirOption) {
        fs.mkdirSync(sdpDirOption, { recursive: true });
        sdpDir = sdpDirOption;
      } else {
        const tmpRoot = path.join(getDataDir(), "tmp");
        fs.mkdirSync(tmpRoot, { recursive: true });
        sdpDir = fs.mkdtempSync(path.join(tmpRoot, "sdp-"));
      }
      if (playerEnabled) {
        const playerSdpPath = path.join(sdpDir, "player.sdp");
        const playerSdp = buildPlaybackSdp({ answerSdp, videoPort, audioPort });
        writeSdpFile(playerSdpPath, playerSdp);
        sdpFiles.push(playerSdpPath);
        log(
          `[player] 启动 ${playerCmd}，视频 UDP ${videoPort} / 音频 UDP ${audioPort}，SDP ${playerSdpPath}`,
        );
        playerProc = spawnPlayer({
          command: playerCmd,
          sdpPath: playerSdpPath,
          log: (line) => log(line),
        });
        playerProc.exit.then((info) => {
          if (stopping || finishReason) return;
          if (info?.error) log(`[player] 启动失败: ${info.error?.message || info.error}`);
          else log(`[player] 播放器退出 code=${info?.code} signal=${info?.signal ?? ""}`);
          requestFinish("player_exit");
        });
      }
      if (recordPath) {
        const recorderSdpPath = path.join(sdpDir, "recorder.sdp");
        const recorderSdp = buildPlaybackSdp({
          answerSdp,
          videoPort: recordVideoPort,
          audioPort: recordAudioPort,
        });
        writeSdpFile(recorderSdpPath, recorderSdp);
        sdpFiles.push(recorderSdpPath);
        log(
          `[recorder] 启动 ${ffmpegCmd} 录制到 ${recordPath}，视频 UDP ${recordVideoPort} / 音频 UDP ${recordAudioPort}，SDP ${recorderSdpPath}`,
        );
        recorderProc = spawnRecorder({
          command: ffmpegCmd,
          sdpPath: recorderSdpPath,
          outputPath: recordPath,
          log: (line) => log(line),
        });
        recorderProc.exit.then((info) => {
          if (stopping || finishReason) return;
          if (info?.error) log(`[recorder] 启动失败: ${info.error?.message || info.error}`);
          else log(`[recorder] 录制器退出 code=${info?.code} signal=${info?.signal ?? ""}`);
          requestFinish("recorder_exit");
        });
      }
      if (!playerEnabled && !recordPath) {
        log("[playback] 未启用播放器/录制器（--no-player 且未传 --record），仅接收 RTP");
      }
      if (duration !== undefined) {
        durationTimer = setTimeout(() => {
          log(`[end] 已达到 --duration ${duration}s，准备结束`);
          requestFinish("duration");
        }, duration * 1000);
      }
      statsTimer = setInterval(() => {
        const stats = welinkClient.getStats();
        log(
          `[stats] RTP video=${stats.rtp.video.packets}包/${stats.rtp.video.bytes}B audio=${stats.rtp.audio.packets}包/${stats.rtp.audio.bytes}B | relay video=${relay.stats.video.datagrams} audio=${relay.stats.audio.datagrams} | READY=${stats.readySent} 心跳=${stats.heartbeatsSent}/${stats.heartbeatAcks} dataCh=${welinkClient.dcOpened ? "open" : welinkClient.dcClosed ? "closed" : "connecting"}`,
        );
      }, 5000);
      if (typeof statsTimer.unref === "function") statsTimer.unref();
    }

    reason = await finished;
    if (reason === "signal:SIGINT") resultCode = 130;
    else if (reason === "signal:SIGTERM") resultCode = 143;
    else if (reason === "connect_timeout" || reason === "ice_failed") resultCode = 1;
    else resultCode = 0;
  } catch (err) {
    connectPending = false;
    if (finishReason && finishReason.startsWith("signal:")) {
      resultCode = finishReason === "signal:SIGTERM" ? 143 : 130;
      log(`[signal] 握手被 ${finishReason.slice("signal:".length)} 中断`);
    } else if (isAbortError(err)) {
      resultCode = 130;
      log("[已取消]");
    } else {
      log(`[错误] ${err?.message || err}`);
      if (verbose && err?.stack) log(err.stack);
      resultCode = 1;
    }
  } finally {
    stopping = true;
    connectPending = false;
    if (durationTimer) {
      clearTimeout(durationTimer);
      durationTimer = null;
    }
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);

    if (playerProc) stopMediaProcess(playerProc.child);
    if (recorderProc) stopMediaProcess(recorderProc.child);
    const sendExit = finishReason !== "server_exit" && finishReason !== "datachannel_closed";
    if (welinkClient && !welinkClient.closed) {
      try {
        await welinkClient.close({ sendExit });
      } catch (err) {
        log(`[welink] 关闭出错: ${err?.message || err}`);
      }
    } else if (welinkClient?.closing) {
      try {
        await welinkClient.closing;
      } catch {
        // ignore
      }
    }
    await Promise.all([waitChildExit(playerProc), waitChildExit(recorderProc)]);
    if (relay) {
      try {
        await relay.close();
      } catch {
        // ignore
      }
    }
    if (sdpDir) {
      if (keepSdp) {
        log(`[sdp] 已保留 SDP 文件: ${sdpFiles.join(", ") || sdpDir}`);
      } else {
        for (const file of sdpFiles) {
          try {
            fs.rmSync(file, { force: true });
          } catch {
            // ignore
          }
        }
        if (!sdpDirOption) {
          try {
            fs.rmSync(sdpDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
        }
      }
    }
  }

  if (welinkClient && (streamStartedAt !== null || finishReason)) {
    const stats = welinkClient.getStats();
    const relayStats = relay ? JSON.parse(JSON.stringify(relay.stats)) : null;
    const summary = {
      reason: reason ?? finishReason,
      durationMs: streamStartedAt ? Date.now() - streamStartedAt : 0,
      streamStartedAt,
      serverExit: serverExitInfo,
      welink: stats,
      relay: relayStats,
    };
    if (jsonMode(options)) {
      printJson(summary);
    } else if (reason !== null || finishReason) {
      console.log("---- 直连会话摘要 ----");
      console.log(
        `结束原因: ${summary.reason || "(未知)"}，时长: ${(summary.durationMs / 1000).toFixed(1)}s`,
      );
      console.log(
        `GS 握手: ${stats.answerApplied ? "answer 已应用" : "未完成"}，DataChannel: ${welinkClient.dcOpened ? "已打开" : "未打开"}${welinkClient.dcClosed ? "（已关闭）" : ""}`,
      );
      console.log(
        `心跳发送=${stats.heartbeatsSent} 回包=${stats.heartbeatAcks} READY=${stats.readySent} PackedData=${stats.packedDataSent} 确认=${stats.businessConfirmSent} 服务端命令=${stats.serverCommands}`,
      );
      console.log(
        `RTP 接收: video=${stats.rtp.video.packets} 包 / ${stats.rtp.video.bytes} 字节，audio=${stats.rtp.audio.packets} 包 / ${stats.rtp.audio.bytes} 字节`,
      );
      console.log(
        `UDP 转发: video=${relayStats?.video?.datagrams ?? 0} audio=${relayStats?.audio?.datagrams ?? 0}（播放器/录制器目标）`,
      );
      if (serverExitInfo) {
        console.log(
          `服务端退出: cmd=${serverExitInfo.cmd} code=${serverExitInfo.code}${serverExitInfo.message ? ` ${serverExitInfo.message}` : ""}`,
        );
      }
    }
  }
  return resultCode;
}

export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgv(argv);
  } catch (err) {
    logLine(`参数错误: ${err?.message || err}`);
    return 2;
  }
  const { positionals, options } = parsed;
  const command = positionals[0] || "";
  if (options.help || command === "help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (!command) {
    process.stderr.write(HELP_TEXT);
    return 2;
  }
  try {
    switch (command) {
      case "conf":
        return await handleConf(options);
      case "ping":
        return await handlePing(options);
      case "login":
        return await handleLogin(positionals.slice(1), options);
      case "wallet":
        return await handleWallet(options);
      case "nodes":
        return await handleNodes(options);
      case "start":
        return await handleStart(positionals.slice(1), options);
      case "cancel":
        return await handleCancel(options);
      default:
        logLine(`未知命令: ${command}`);
        process.stderr.write(HELP_TEXT);
        return 2;
    }
  } catch (err) {
    if (err instanceof H5CaptchaRequiredError) {
      explainLoginError(err);
      return 2;
    }
    if (err instanceof CloudSelectionError) {
      logLine(`[错误] ${err.message}`);
      return 1;
    }
    if (err instanceof H5ApiError) {
      logLine(`[H5 错误] code=${err.code}${err.msg ? ` ${err.msg}` : ""}`);
      return 1;
    }
    if (err instanceof CloudApiError) {
      logLine(`[云游戏错误] ${err.message}`);
      return 1;
    }
    if (isAbortError(err)) {
      logLine("[已取消]");
      return 130;
    }
    logLine(`[错误] ${err?.message || err}`);
    if (options.verbose && err?.stack) logLine(err.stack);
    return 1;
  }
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      logLine(`[致命错误] ${err?.message || err}`);
      process.exitCode = 1;
    });
}