import { WELINK, defaultUserAgent } from "./constants.mjs";

// ---------------------------------------------------------------------------
// SimpleCmd protobuf (proto.WLCGV2.SimpleCmd)
//   1: cmd   string
//   2: arg   string
//   3: data  bytes
//   4: arg1  string
//   5: arg2  string
// ---------------------------------------------------------------------------

function encodeVarint(value) {
  let n = BigInt(value);
  if (n < 0n) throw new RangeError("varint cannot encode negative value");
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function decodeVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  for (;;) {
    if (pos >= buf.length) throw new Error("truncated varint");
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 63n) throw new Error("varint too long");
  }
  return { value: Number(result), next: pos };
}

function encodeStringField(fieldNumber, value) {
  const bytes = Buffer.from(String(value), "utf8");
  return Buffer.concat([encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes]);
}

function encodeBytesField(fieldNumber, value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes]);
}

export function encodeSimpleCmd({ cmd, arg, data, arg1, arg2 } = {}) {
  const parts = [];
  if (cmd !== undefined && cmd !== null) parts.push(encodeStringField(1, cmd));
  if (arg !== undefined && arg !== null) parts.push(encodeStringField(2, arg));
  if (data !== undefined && data !== null) {
    const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    parts.push(encodeBytesField(3, bytes));
  }
  if (arg1 !== undefined && arg1 !== null) parts.push(encodeStringField(4, arg1));
  if (arg2 !== undefined && arg2 !== null) parts.push(encodeStringField(5, arg2));
  return Buffer.concat(parts);
}

export function decodeSimpleCmd(input) {
  if (input === undefined || input === null) throw new Error("decodeSimpleCmd: empty input");
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const out = { cmd: "", arg: "", data: Buffer.alloc(0), arg1: "", arg2: "" };
  let pos = 0;
  while (pos < buf.length) {
    const tag = decodeVarint(buf, pos);
    pos = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;
    if (wireType === 2) {
      const len = decodeVarint(buf, pos);
      pos = len.next;
      const end = pos + len.value;
      if (end > buf.length) throw new Error("truncated length-delimited field");
      const slice = buf.subarray(pos, end);
      pos = end;
      if (fieldNumber === 1) out.cmd = slice.toString("utf8");
      else if (fieldNumber === 2) out.arg = slice.toString("utf8");
      else if (fieldNumber === 3) out.data = Buffer.from(slice);
      else if (fieldNumber === 4) out.arg1 = slice.toString("utf8");
      else if (fieldNumber === 5) out.arg2 = slice.toString("utf8");
    } else if (wireType === 0) {
      const v = decodeVarint(buf, pos);
      pos = v.next;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) throw new Error("truncated fixed64 field");
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) throw new Error("truncated fixed32 field");
      pos += 4;
    } else {
      throw new Error(`unsupported protobuf wire type ${wireType}`);
    }
  }
  return out;
}

// Mu(t, e) from the official bundle:
//   t = btoa(encodeURI(packedData)); new SimpleCmd().setCmd("PackedData").setArg(e).setData(t)
// jspb's writeBytes decodes the base64 string back to bytes, so the wire field 3
// is the UTF-8 bytes of encodeURI(packedData).
export function buildPackedDataCmd(packedData, sdpInfo) {
  const arg = typeof sdpInfo === "string" ? sdpInfo : JSON.stringify(sdpInfo);
  const encoded = encodeURI(String(packedData));
  return encodeSimpleCmd({ cmd: "PackedData", arg, data: Buffer.from(encoded, "utf8") });
}

export function buildAuthV2Cmd(sdpInfo) {
  const arg = typeof sdpInfo === "string" ? sdpInfo : JSON.stringify(sdpInfo);
  return encodeSimpleCmd({ cmd: "authV2", arg });
}

export function buildBusinessDataConfirmCmd(arg) {
  return encodeSimpleCmd({ cmd: "BusinessDataConfirm", arg: String(arg ?? "") });
}

export function buildPlayerInfo(sdkData) {
  if (!sdkData || !sdkData.playerRole) return null;
  return {
    accountId: sdkData.userId,
    playerId: sdkData.playerId,
    playerRole: Number(sdkData.playerRole),
  };
}

// OS detection copied from the H5 SDK's ag() helper.
export function detectOs(ua = defaultUserAgent()) {
  const s = String(ua || "");
  if (/Android|Adr\s|Linux\sU|U\sLinux/i.test(s)) return "ANDROID";
  if (/iPad/i.test(s)) return "IPAD";
  if (/iPh(one)?\sOS|iOS/i.test(s)) return "IOS";
  if (/Macintosh|Mac\s?OS/i.test(s)) return "MAC";
  if (/Windows/i.test(s)) return "WINDOWS";
  if (/Linux/i.test(s)) return "LINUX";
  return "";
}

export function buildSDPInfo(sdkData, options = {}) {
  const {
    width = WELINK.launch.width,
    height = WELINK.launch.height,
    codecType,
    playerInfo,
    os,
    net = "connected",
    ua = defaultUserAgent(),
  } = options;
  const info = playerInfo === undefined ? buildPlayerInfo(sdkData) : playerInfo;
  const decode = Number(codecType ?? sdkData?.codecType ?? WELINK.launch.codecType);
  return {
    local: {
      v: WELINK.clientVer,
      os: os || detectOs(ua) || "h5",
      t: "h5",
      dpi: 0,
      decode,
      sample_rate: 48000,
      channel: 2,
      audio_format: "opus",
      screen_width: width || 1920,
      screen_height: height || 1080,
    },
    user: {
      u: sdkData?.userId,
      t: sdkData?.gsmToken,
      p: info?.playerId || "",
      r: info?.playerRole || "",
    },
    function: { tr_file_pb: 0, tr_json_pb: 0, input_ver: [1, 2, 3], support_cmd_v2: true },
    net: { t: net || "connected" },
  };
}

// getBizData() from the Welink web SDK (v() helper). The official SDK returns
// JSON.stringify(data) — a string, not an object — and stores that string in
// wlResourceData.bizData. Sending an object instead makes CommonStartGame 400.
export function buildBizDataObject(options = {}) {
  const {
    ua = defaultUserAgent(),
    os,
    pingResults = [],
    clientVer = WELINK.clientVer,
  } = options;
  const data = {
    btype: "",
    os: os || detectOs(ua),
    osVer: "",
    clientVer,
    osCategory: "H5",
    isOneLine: 1,
    extSDK: JSON.stringify({ certHash: true }),
  };
  if (Array.isArray(pingResults) && pingResults.length > 0) {
    data.ping = pingResults.map((entry) => ({
      nodeId: entry.nodeId,
      result: parseInt(entry.pingResult, 10),
    }));
  }
  if (ua.includes("Firefox")) data.osVer = ua.split(")")[1];
  else if (ua.includes("Chrome") || ua.includes("Safari") || ua.includes("Edge")) data.osVer = ua.split(")")[2];
  else data.osVer = ua;
  return data;
}

export function buildBizData(options = {}) {
  return JSON.stringify(buildBizDataObject(options));
}

const DEFAULT_CMD_LINE_TEMPLATE =
  "-CloudGamePlatform=%1$s -fps=%2$d -Dpi=%3$d -DeviceScreenResolution=%4$s -Device=%5$s -SkipSplash -IsWeb=%6$d";

export function buildCmdLine(options = {}) {
  const {
    platform = WELINK.launch.platform,
    fps = WELINK.launch.fps,
    dpi = WELINK.launch.dpi,
    width = WELINK.launch.width,
    height = WELINK.launch.height,
    template = DEFAULT_CMD_LINE_TEMPLATE,
  } = options;
  return String(template)
    .replace("%1$s", String(platform))
    .replace("%2$d", String(fps))
    .replace("%3$d", String(dpi))
    .replace("%4$s", `${width}x${height}`)
    .replace("%5$s", String(platform))
    .replace("%6$d", "1");
}

export function buildLaunchParams(options = {}) {
  const {
    width = WELINK.launch.width,
    height = WELINK.launch.height,
    fps = WELINK.launch.fps,
    dpi = WELINK.launch.dpi,
    bitRateGear = WELINK.launch.defaultBitRateGear,
    bitRate,
    codecType = WELINK.launch.codecType,
    platform = WELINK.launch.platform,
    tenantKey = WELINK.tenantKey,
    gameId = WELINK.gameId,
  } = options;
  const gear = WELINK.launch.bitRateGears[String(bitRateGear)];
  if (!gear) throw new Error(`unknown bitrate gear: ${bitRateGear} (expected 1 or 2)`);
  const resolvedBitRate = bitRate !== undefined && bitRate !== null ? Number(bitRate) : gear.upperLimit;
  if (!Number.isFinite(resolvedBitRate) || resolvedBitRate <= 0) throw new Error(`invalid bitRate: ${bitRate}`);
  const w = Number(width);
  const h = Number(height);
  const f = Number(fps);
  const d = Number(dpi);
  if (!Number.isInteger(w) || w <= 0 || !Number.isInteger(h) || h <= 0) throw new Error(`invalid resolution: ${width}x${height}`);
  if (!Number.isFinite(f) || f <= 0) throw new Error(`invalid fps: ${fps}`);
  if (!Number.isFinite(d) || d <= 0) throw new Error(`invalid dpi: ${dpi}`);
  return {
    tenantKey,
    gameId,
    resolution: `${w}x${h}`,
    bitRate: resolvedBitRate,
    fps: f,
    codecType: Number(codecType),
    version: WELINK.launch.version,
    cmdLine: buildCmdLine({ platform, fps: f, dpi: d, width: w, height: h }),
  };
}

// ---------------------------------------------------------------------------
// SDP helpers
// ---------------------------------------------------------------------------

// Official munging y(): append ";stereo=1" to the opus fmtp line.
export function mungeOfferForWerift(sdp) {
  const original = String(sdp ?? "");
  try {
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    const lines = original.split(/\r?\n/);
    const opusIdx = lines.findIndex((line) => /^a=rtpmap:(\d+)\s+opus\/\d+(\/\d+)?\s*$/i.test(line));
    if (opusIdx < 0) return original;
    const pt = /^a=rtpmap:(\d+)\s+/i.exec(lines[opusIdx])[1];
    const fmtpIdx = lines.findIndex(
      (line) => line === `a=fmtp:${pt}` || line.startsWith(`a=fmtp:${pt} `),
    );
    if (fmtpIdx < 0) return original;
    const current = lines[fmtpIdx].replace(/\r$/, "");
    if (/;\s*stereo=1(?:;|$)/i.test(current)) return original;
    lines[fmtpIdx] = `${current};stereo=1`;
    return lines.join(eol);
  } catch {
    return original;
  }
}

// Official BH(): every line containing "a=candidate" gets all IPv4 addresses
// replaced by the GS IP, then the port right after the GS IP is replaced by
// the GS port. (raddr IPv4 values are rewritten too; rport is untouched.)
export function rewriteAnswerCandidates(sdp, ip, port, marker = "a=candidate") {
  const original = String(sdp ?? "");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.split(/\r?\n/);
  const ipv4 = /(1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|[0-9])\.((1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|\d)\.){2}(1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|\d)/g;
  const targetIp = String(ip);
  const targetPort = String(port);
  const escapedIp = targetIp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const portRe = new RegExp(`(${escapedIp}) \\d+`);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes(marker)) continue;
    let modified = line.replace(ipv4, targetIp);
    if (modified.includes(`${targetIp} `)) {
      modified = modified.replace(portRe, `$1 ${targetPort}`);
    }
    lines[i] = modified;
  }
  return lines.join(eol);
}

// Fallback used only if pc.localDescription.sdp lacks candidate lines:
// insert local candidates into the first media section (BUNDLE).
export function appendCandidatesToFirstMedia(sdp, candidates) {
  const list = (candidates || [])
    .map((c) => String(c).replace(/^candidate:/, "").trim())
    .filter(Boolean);
  if (list.length === 0) return String(sdp ?? "");
  const original = String(sdp ?? "");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.split(/\r?\n/);
  const insert = list.map((c) => `a=candidate:${c}`);
  const mediaIdx = lines.findIndex((line) => line.startsWith("m="));
  if (mediaIdx < 0) {
    lines.push(...insert);
  } else {
    let end = lines.length;
    for (let i = mediaIdx + 1; i < lines.length; i++) {
      if (lines[i].startsWith("m=")) {
        end = i;
        break;
      }
    }
    while (end > mediaIdx + 1 && lines[end - 1] === "") end--;
    lines.splice(end, 0, ...insert);
  }
  return lines.join(eol);
}

// Interpret server -> client SimpleCmd the same way messageDetail() does,
// reduced to what a receive-only direct client needs.
export function interpretServerCommand(msg) {
  const m = msg || {};
  const cmd = typeof m.cmd === "string" ? m.cmd : "";
  const arg = m.arg === undefined || m.arg === null ? "" : String(m.arg);
  const arg1 = m.arg1 === undefined || m.arg1 === null ? "" : String(m.arg1);
  switch (cmd) {
    case "protoVersion":
      return { action: "packedData" };
    case "来自游戏的数据":
    case "BusinessData":
      return { action: "confirm", arg };
    case "BusinessDataConfirm":
      return { action: "confirm_ack", index: arg };
    case "启动进度": {
      const stageLabel = arg;
      const stage =
        stageLabel === "准备开始游戏"
          ? "ready"
          : stageLabel === "服务端正在处理存档"
            ? "archive"
            : stageLabel === "游戏开始"
              ? "started"
              : "unknown";
      return { action: "progress", stage, label: stageLabel };
    }
    case "回测延时":
      return { action: "heartbeat_ack", arg };
    case "GameRestart":
    case "GameRestartV2": {
      let code = NaN;
      let message = "";
      if (cmd === "GameRestartV2") {
        code = parseInt(arg, 10);
        message = arg1;
      } else if (arg.includes("-")) {
        const idx = arg.indexOf("-");
        code = parseFloat(arg.slice(0, idx));
        message = arg.slice(idx + 1);
      }
      return { action: "restart", code: Number.isFinite(code) ? code : 0, message, raw: m };
    }
    case "GameExit":
    case "GameExitV2":
    case "Offline":
    case "OfflineV2":
    case "踢下线": {
      let code = NaN;
      let message = "";
      if (cmd.endsWith("V2")) {
        code = parseInt(arg, 10);
        message = arg1;
      } else if (arg.includes("-")) {
        const idx = arg.indexOf("-");
        code = parseInt(arg.slice(0, idx), 10);
        message = arg.slice(idx + 1);
      } else {
        code = parseInt(arg, 10);
        message = arg1 || arg;
      }
      return { action: "exit", code: Number.isFinite(code) ? code : 0, message, raw: m };
    }
    case "keepLive":
      return { action: "keepLive" };
    case "RestartGame":
      return { action: "restart_success" };
    case "GSProxyHeartbeat":
      return { action: "gs_proxy_heartbeat" };
    case "OpenAudio":
      return { action: "open_audio" };
    case "CloseAudio":
      return { action: "close_audio" };
    default:
      return { action: "ignore", cmd, raw: m };
  }
}
