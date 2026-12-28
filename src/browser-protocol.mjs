// Browser-safe mirrors of the official web SDK protocol helpers.
// No Node Buffer / process access here: this module runs inside the Electron
// renderer (Chromium) as well as in offline node:test unit tests.

import { WELINK } from "./constants.mjs";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function utf8Encode(text) {
  return textEncoder.encode(String(text ?? ""));
}

export function utf8Decode(bytes) {
  return textDecoder.decode(bytes);
}

export function concatBytes(...chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk?.length || 0;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    if (!chunk || chunk.length === 0) continue;
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (Array.isArray(input)) return Uint8Array.from(input);
  throw new TypeError(`unsupported binary input: ${Object.prototype.toString.call(input)}`);
}

function encodeVarint(value) {
  let n = BigInt(value);
  if (n < 0n) throw new RangeError("varint cannot encode negative value");
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Uint8Array.from(out);
}

function decodeVarint(bytes, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  for (;;) {
    if (pos >= bytes.length) throw new Error("truncated varint");
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 63n) throw new Error("varint too long");
  }
  return { value: Number(result), next: pos };
}

function encodeStringField(fieldNumber, value) {
  const bytes = utf8Encode(value);
  return concatBytes(encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes);
}

function encodeBytesField(fieldNumber, value) {
  const bytes = typeof value === "string" ? utf8Encode(value) : toUint8Array(value);
  return concatBytes(encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes);
}

// ---------------------------------------------------------------------------
// SimpleCmd protobuf (proto.WLCGV2.SimpleCmd)
//   1: cmd string, 2: arg string, 3: data bytes, 4: arg1 string, 5: arg2 string
// ---------------------------------------------------------------------------

export function encodeSimpleCmdBytes({ cmd, arg, data, arg1, arg2 } = {}) {
  const parts = [];
  if (cmd !== undefined && cmd !== null) parts.push(encodeStringField(1, cmd));
  if (arg !== undefined && arg !== null) parts.push(encodeStringField(2, arg));
  if (data !== undefined && data !== null) parts.push(encodeBytesField(3, data));
  if (arg1 !== undefined && arg1 !== null) parts.push(encodeStringField(4, arg1));
  if (arg2 !== undefined && arg2 !== null) parts.push(encodeStringField(5, arg2));
  return concatBytes(...parts);
}

export function decodeSimpleCmdBytes(input) {
  if (input === undefined || input === null) throw new Error("decodeSimpleCmdBytes: empty input");
  const bytes = toUint8Array(input);
  const out = { cmd: "", arg: "", data: new Uint8Array(0), arg1: "", arg2: "" };
  let pos = 0;
  while (pos < bytes.length) {
    const tag = decodeVarint(bytes, pos);
    pos = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;
    if (wireType === 2) {
      const len = decodeVarint(bytes, pos);
      pos = len.next;
      const end = pos + len.value;
      if (end > bytes.length) throw new Error("truncated length-delimited field");
      const slice = bytes.subarray(pos, end);
      pos = end;
      if (fieldNumber === 1) out.cmd = utf8Decode(slice);
      else if (fieldNumber === 2) out.arg = utf8Decode(slice);
      else if (fieldNumber === 3) out.data = slice.slice();
      else if (fieldNumber === 4) out.arg1 = utf8Decode(slice);
      else if (fieldNumber === 5) out.arg2 = utf8Decode(slice);
    } else if (wireType === 0) {
      pos = decodeVarint(bytes, pos).next;
    } else if (wireType === 1) {
      if (pos + 8 > bytes.length) throw new Error("truncated fixed64 field");
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > bytes.length) throw new Error("truncated fixed32 field");
      pos += 4;
    } else {
      throw new Error(`unsupported protobuf wire type ${wireType}`);
    }
  }
  return out;
}

// Official Mu(t, e): t = btoa(encodeURI(packedData)); jspb's bytes setter
// base64-decodes that string, so wire field 3 is the UTF-8 bytes of
// encodeURI(packedData).
export function buildPackedDataCmdBytes(packedData, sdpInfo) {
  const arg = typeof sdpInfo === "string" ? sdpInfo : JSON.stringify(sdpInfo);
  const encoded = encodeURI(String(packedData));
  return encodeSimpleCmdBytes({ cmd: "PackedData", arg, data: utf8Encode(encoded) });
}

// Official sendSDPInfo(): SimpleCmd { cmd: "authV2", arg: JSON.stringify(sdp) }.
export function buildAuthV2CmdBytes(sdpInfo) {
  const arg = typeof sdpInfo === "string" ? sdpInfo : JSON.stringify(sdpInfo);
  return encodeSimpleCmdBytes({ cmd: "authV2", arg });
}

// Official mm(gsmToken, codecType, userId): SimpleCmd { cmd: "auth",
// arg: gsmToken, arg1: codecType, data: utf8(userId) }.
export function buildAuthCmdBytes(gsmToken, codecType, userId) {
  return encodeSimpleCmdBytes({
    cmd: "auth",
    arg: String(gsmToken ?? ""),
    arg1: String(codecType ?? ""),
    data: utf8Encode(String(userId ?? "")),
  });
}

// Official reStartGame(): C("", "RestartGame") emits only cmd "RestartGame"
// (no arg/data). Server replies with SimpleCmd "RestartGame" on success.
export function buildRestartGameCmdBytes() {
  return encodeSimpleCmdBytes({ cmd: "RestartGame" });
}

export function buildBusinessDataConfirmCmdBytes(arg) {
  return encodeSimpleCmdBytes({ cmd: "BusinessDataConfirm", arg: String(arg ?? "") });
}

// Official P(): SimpleCmd { cmd: "LocalIm", arg: "1" }, sent on the local
// DataChannel at the start of the protoVersion handler.
export function buildLocalImCmdBytes() {
  return encodeSimpleCmdBytes({ cmd: "LocalIm", arg: "1" });
}

// Official B()/R1(): fixed ChannelType bytes registering the local DataChannel
// as the main channel (cmd "ChannelType", arg "主通道", data "501500001",
// arg1 "0", arg2 "23"). The literal bytes are kept to guarantee wire parity.
const CHANNEL_TYPE_BYTES = Uint8Array.from([
  10, 11, 67, 104, 97, 110, 110, 101, 108, 84, 121, 112, 101,
  18, 9, 228, 184, 187, 233, 128, 154, 233, 129, 147,
  26, 9, 53, 48, 49, 53, 48, 48, 48, 48, 49,
  34, 1, 48,
  42, 2, 50, 51,
]);

export function buildChannelTypeCmdBytes() {
  return CHANNEL_TYPE_BYTES.slice();
}

// Official R4()/w(): first-frame notification to the cloud.
export function buildInterceptAppCmdBytes() {
  return encodeSimpleCmdBytes({
    cmd: "intercept_app",
    arg: '{"transFile":true,"transJson":true,"transTxt":false}',
  });
}

// ---------------------------------------------------------------------------
// SDP helpers copied from the official web bundle (y(), D(), BH())
// ---------------------------------------------------------------------------

function defaultRandomInt() {
  return Math.floor(9e7 * Math.random() + 1e7);
}

// Official offer munge: append ";stereo=1" to the opus fmtp line, then when
// the browser supports both ulpfec and flexfec add extmap 133, H264/H265
// rrtr feedback, a flexfec-03 payload type and an FEC-FR ssrc-group.
export function mungeOfferForBrowser(sdp, options = {}) {
  const original = String(sdp ?? "");
  const {
    arm = false,
    supportsFec = true,
    randomInt = defaultRandomInt,
  } = options;
  try {
    const lines = original.split("\n");
    const opusIdx = lines.findIndex((line) => /a=rtpmap:\d+ opus\/\d+\/\d+/.test(line));
    if (opusIdx < 0) return original;
    const ptMatch = lines[opusIdx].match(/rtpmap:(\d+)/);
    if (!ptMatch) return original;
    const pt = ptMatch[1];
    const fmtpIdx = lines.findIndex((line) => line.includes("a=fmtp:" + pt));
    if (fmtpIdx < 0) return original;
    lines[fmtpIdx] = lines[fmtpIdx].replace("\r", "") + ";stereo=1\r";

    if (arm || !supportsFec) return lines.join("\n");

    const extmapIdx = lines.findIndex((line) => line.includes("a=extmap:"));
    if (extmapIdx >= 0) {
      lines.splice(
        extmapIdx,
        0,
        "a=extmap:133 http://www.webrtc.org/experiments/rtp-hdrext/generic-frame-descriptor-00\r",
      );
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/a=rtpmap:\d+ H264\/\d+/.test(line) || /a=rtpmap:\d+ H265\/\d+/.test(line)) {
        const codecPt = line.match(/\d+/)[0];
        lines.splice(i + 1, 0, `a=rtcp-fb:${codecPt} rrtr\r`);
        i += 1;
      }
    }

    if (!original.includes("flexfec")) {
      const videoIdx = lines.findIndex((line) => line.includes("m=video"));
      const ulpfecIdx = lines.findIndex((line) => line.includes("ulpfec/90000"));
      if (videoIdx >= 0 && ulpfecIdx >= 0) {
        let fecPt = 47;
        const used = lines[videoIdx].split(" ").map((part) => Number(part));
        while (used.includes(fecPt)) fecPt += 1;
        lines[videoIdx] = lines[videoIdx].replace("\r", ` ${fecPt}\r`);
        lines.splice(
          ulpfecIdx + 1,
          0,
          `a=rtpmap:${fecPt} flexfec-03/90000\r\na=rtcp-fb:${fecPt} goog-remb\r\na=rtcp-fb:${fecPt} transport-cc\r\na=fmtp:${fecPt} repair-window=10000000`,
        );
      }
    }

    if (!original.includes("a=ssrc-group:FEC-FR")) {
      const fidIdx = lines.findIndex((line) => line.includes("a=ssrc-group:FID"));
      const msidIdx = lines.findIndex((line) => line.includes("msid:-"));
      const cnameIdx = lines.findIndex((line) => line.includes("cname:"));
      const audioIdx = lines.findIndex((line) => line.includes("m=audio"));
      if (fidIdx >= 0 && msidIdx >= 0 && cnameIdx >= 0 && audioIdx >= 0) {
        const fid = lines[fidIdx];
        const firstSsrc = fid.split(" ")[1];
        const fidSsrcs = fid.split(" ").slice(1);
        let newSsrc = String(randomInt());
        let guard = 0;
        while (fidSsrcs.includes(newSsrc) && guard < 8) {
          newSsrc = String(randomInt());
          guard += 1;
        }
        const msidId = lines[msidIdx].split(" ")[1].replace(/\r$/, "");
        const cname = lines[cnameIdx].split(" ")[1].replace(/\r$/, "");
        lines.splice(fidIdx + 1, 0, `a=ssrc-group:FEC-FR ${firstSsrc} ${newSsrc}\r`);
        const audioIdxNow = lines.findIndex((line) => line.includes("m=audio"));
        lines.splice(
          audioIdxNow,
          0,
          `a=ssrc:${newSsrc} ${cname}\r\na=ssrc:${newSsrc} msid:- ${msidId}\r`,
        );
      }
    }

    return lines.join("\n");
  } catch {
    return original;
  }
}

// Official H265 stripping applied only to the SDP that is sent over signaling
// when sdkData.codecType is 18 (H264).
export function stripH265FromOffer(sdp) {
  let e = String(sdp ?? "").split("\n");
  const h265Indices = [];
  for (let i = 0; i < e.length; i++) {
    if (e[i].includes("H265/")) h265Indices.push(i);
  }
  if (h265Indices.length === 0) return e.join("\n");
  for (let i = h265Indices.length - 1; i >= 0; i--) {
    const match = e[h265Indices[i]].match(/a=rtpmap:(\d+)/);
    if (!match) continue;
    const pt = Number(match[1]);
    e = e.filter(
      (line) =>
        !(
          line.includes("a=rtpmap:" + pt) ||
          line.includes("a=rtcp-fb:" + pt) ||
          line.includes("a=fmtp:" + pt) ||
          line.includes("a=rtpmap:" + (pt + 1)) ||
          line.includes("a=rtcp-fb:" + (pt + 1)) ||
          line.includes("a=fmtp:" + (pt + 1))
        ),
    );
  }
  return e.join("\n");
}

// Returns both the SDP to hand to setLocalDescription (full munge) and the
// SDP to send to the signaling proxy (H265 stripped when codecType is 18).
export function prepareOfferSdps(sdp, options = {}) {
  const original = String(sdp ?? "");
  const localSdp = mungeOfferForBrowser(original, options);
  let sendSdp = localSdp;
  let stripped = false;
  if (Number(options.codecType ?? WELINK.launch.codecType) === 18) {
    const withoutH265 = stripH265FromOffer(localSdp);
    if (withoutH265 !== localSdp) {
      sendSdp = withoutH265;
      stripped = true;
    }
  }
  return { localSdp, sendSdp, stripped, munged: localSdp !== original };
}

// Official BH(): on every candidate line rewrite all IPv4 addresses to the GS
// IP and the port right after that IP to the GS port.
export function rewriteAnswerCandidatesBrowser(sdp, ip, port, marker = "a=candidate") {
  const original = String(sdp ?? "");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.split(/\r?\n/);
  const ipv4 =
    /(1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|[0-9])\.((1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|\d)\.){2}(1\d{2}|2[0-4]\d|25[0-5]|[1-9]\d|\d)/g;
  const targetIp = String(ip);
  const targetPort = String(port);
  const escapedIp = targetIp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const portRe = new RegExp(`(${escapedIp}) \\d+`);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes(marker)) continue;
    let modified = line.replace(ipv4, targetIp);
    if (modified.includes(`${targetIp} `)) modified = modified.replace(portRe, `$1 ${targetPort}`);
    lines[i] = modified;
  }
  return lines.join(eol);
}

// Insert gathered local ICE candidates into the first (BUNDLE) media section.
export function appendCandidatesToFirstMediaBrowser(sdp, candidates) {
  const list = (candidates || [])
    .map((c) =>
      String(c)
        .trim()
        .replace(/^a=candidate:/i, "")
        .replace(/^candidate:/i, "")
        .trim(),
    )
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
    while (end > mediaIdx + 1 && lines[end - 1] === "") end -= 1;
    lines.splice(end, 0, ...insert);
  }
  return lines.join(eol);
}

// ---------------------------------------------------------------------------
// SDK info / server command interpretation
// ---------------------------------------------------------------------------

export function detectOsFromUserAgent(ua) {
  const s = String(ua || "");
  if (/Android|Adr\s|Linux\sU|U\sLinux/i.test(s)) return "ANDROID";
  if (/iPad/i.test(s)) return "IPAD";
  if (/iPh(one)?\sOS|iOS/i.test(s)) return "IOS";
  if (/Macintosh|Mac\s?OS/i.test(s)) return "MAC";
  if (/Windows/i.test(s)) return "WINDOWS";
  if (/Linux/i.test(s)) return "LINUX";
  return "";
}

export function buildSdpInfoBrowser(sdkData, options = {}) {
  const width = options.width || WELINK.launch.width;
  const height = options.height || WELINK.launch.height;
  const codecType = options.codecType ?? sdkData?.codecType ?? WELINK.launch.codecType;
  const playerRole = sdkData?.playerRole ? String(sdkData.playerRole) : "";
  return {
    local: {
      v: WELINK.clientVer,
      os: options.os || "WINDOWS",
      t: "h5",
      dpi: 0,
      decode: Number(codecType),
      sample_rate: 48000,
      channel: 2,
      audio_format: "opus",
      screen_width: width,
      screen_height: height,
    },
    user: {
      u: sdkData?.userId,
      t: sdkData?.gsmToken,
      p: sdkData?.playerId || "",
      r: playerRole,
    },
    function: { tr_file_pb: 0, tr_json_pb: 0, input_ver: [1, 2, 3], support_cmd_v2: true },
    net: { t: options.net || "connected" },
  };
}

// Official sendDataToGameWithKey maps to SimpleCmd:
//   cmd "DataToGameWithKey", arg = String(index), data = payload, arg1 = key.
export function buildDataToGameWithKeyCmdBytes({ data, index, key } = {}) {
  const payload =
    typeof data === "string"
      ? utf8Encode(data)
      : data === undefined || data === null
        ? new Uint8Array(0)
        : toUint8Array(data);
  return encodeSimpleCmdBytes({
    cmd: "DataToGameWithKey",
    arg: String(index ?? ""),
    data: payload,
    arg1: String(key ?? ""),
  });
}

function positiveNumber(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new RangeError(`${name} must be a positive number`);
  return n;
}

export function buildSetFpsCmdBytes(fps) {
  return encodeSimpleCmdBytes({ cmd: "SetFps", arg: String(positiveNumber(fps, "fps")) });
}

export function buildSetGameResolutionCmdBytes(width, height) {
  return encodeSimpleCmdBytes({
    cmd: "SetGameResolution",
    arg: String(positiveNumber(width, "width")),
    arg1: String(positiveNumber(height, "height")),
  });
}

export function buildResetVideoBitrateCmdBytes(bitrate) {
  return encodeSimpleCmdBytes({
    cmd: "ResetVideoBitrate",
    arg: String(positiveNumber(bitrate, "bitrate")),
  });
}

export function buildAutoBitrateAdjustCmdBytes(bitrate) {
  return encodeSimpleCmdBytes({
    cmd: "autoBitrateAdjust",
    arg: String(positiveNumber(bitrate, "bitrate")),
  });
}

export function buildSetCursorModeCmdBytes(mode) {
  return encodeSimpleCmdBytes({ cmd: "SetCursorMode", arg: String(mode) });
}

// Official gsProxyHeartBeat(): SimpleCmd { cmd: "SDKHeartBeat" } sent every
// second on the local "welink" DataChannel after the first video frame
// (handleStartGameInfo 6038).
export function buildSdkHeartbeatCmdBytes() {
  return encodeSimpleCmdBytes({ cmd: "SDKHeartBeat" });
}

// Official messageDetail() BusinessData branch decodes the outer field 3 as an
// inner SimpleCmd. It is keyed app data only when inner arg2 starts with "wl"
// (key = inner.cmd, payload = inner.data). Raw TRANS_PROTOBUF frames are
// ignored by this prototype; everything else is forwarded as unkeyed bytes.
const TRANS_PROTOBUF_PREFIX = "TRANS_PROTOBUF";

export function isTransProtoBuffer(input) {
  try {
    const bytes = toUint8Array(input);
    if (bytes.length < TRANS_PROTOBUF_PREFIX.length) return false;
    return utf8Decode(bytes.subarray(0, TRANS_PROTOBUF_PREFIX.length)) === TRANS_PROTOBUF_PREFIX;
  } catch {
    return false;
  }
}

export function parseBusinessDataPayload(input) {
  const bytes =
    input === undefined || input === null ? new Uint8Array(0) : toUint8Array(input);
  try {
    const inner = decodeSimpleCmdBytes(bytes);
    if (inner.arg2.length >= 2 && inner.arg2.slice(0, 2) === "wl") {
      return { kind: "keyed", key: inner.cmd, data: inner.data.slice() };
    }
  } catch {
    // fall through to the unkeyed / TRANS_PROTOBUF checks
  }
  if (isTransProtoBuffer(bytes)) return { kind: "trans", data: bytes.slice() };
  return { kind: "unkeyed", data: bytes.slice() };
}

const RAW_GAME_DATA_PREFIXES = [
  ["OPEN_AUDIO0000", "open_audio"],
  ["WL_ARM_Url0000", "open_url"],
  ["ARM_CLIP_DATA0", "clipboard"],
  ["OPEN_VIBRATE00", "vibrate"],
  ["TRANS_IMAGE000", "trans_image"],
  ["ARM_Sendsms000", "send_sms"],
  ["ARM_SendEmail0", "send_email"],
  ["ARM_Dial000000", "dial"],
];

const RAW_GAME_DATA_INTERNAL_KINDS = new Set(RAW_GAME_DATA_PREFIXES.map(([, kind]) => kind));

// Official encodeGameData increments internalFromDataCount only for these
// recognized prefixes (wudpopen is ignored without counting).
export function isInternalRawGameDataKind(kind) {
  return RAW_GAME_DATA_INTERNAL_KINDS.has(String(kind ?? ""));
}

// Official encodeGameData(t): classify raw game bytes by the fixed 14-char
// prefixes, drop wudpopen, otherwise treat the bytes as a host text message.
export function classifyRawGameData(input) {
  const bytes = input === undefined || input === null ? new Uint8Array(0) : toUint8Array(input);
  if (bytes.length === 0) return { kind: "empty", bytes: 0 };
  const text = utf8Decode(bytes);
  for (const [prefix, kind] of RAW_GAME_DATA_PREFIXES) {
    if (!text.includes(prefix)) continue;
    const rest = text.slice(text.indexOf(prefix) + prefix.length);
    // Official encodeGameData passes the raw remainder to setClipBoard for
    // ARM_CLIP_DATA0; the other prefixes carry JSON payloads.
    if (kind === "clipboard") return { kind, data: null, text: rest };
    let data;
    try {
      data = JSON.parse(rest);
    } catch {
      data = null;
    }
    return { kind, data };
  }
  if (text.includes("wudpopen")) return { kind: "ignore", bytes: bytes.length };
  return { kind: "message", text };
}

// Official getPhysicalResolution(): body client size × devicePixelRatio,
// adjusted by the mobile safe-area inset and landscape swap.
export function computePhysicalResolution(options = {}) {
  const dpr = Number(options.devicePixelRatio) || 1;
  const clientWidth = Number(options.clientWidth) || 0;
  const clientHeight = Number(options.clientHeight) || 0;
  const safeAreaLeft = Number(options.safeAreaLeft) || 0;
  const physicalWidth = Math.round(clientWidth * dpr);
  const physicalHeight = Math.round(clientHeight * dpr);
  let width = physicalWidth - safeAreaLeft * 5;
  let height = physicalHeight;
  const isLandscape =
    options.isLandscape !== undefined ? Boolean(options.isLandscape) : physicalWidth >= physicalHeight;
  if (options.isMobile && !isLandscape) {
    [width, height] = [height, width];
  }
  return { width, height };
}

// Official getDeviceDPI(): 96 * devicePixelRatio (96 when unavailable).
export function computeGameDpi(devicePixelRatio) {
  return devicePixelRatio ? 96 * Number(devicePixelRatio) : 96;
}

// Official platform() + gamePlatformFormat() for the desktop/browser path.
export function detectGamePlatformFormat(userAgent) {
  const raw = String(userAgent ?? "");
  const lower = raw.toLowerCase();
  const platform = /iphone|ipad|ipod/.test(lower)
    ? "iOS"
    : /android/.test(lower)
      ? "Android"
      : /mac/.test(lower)
        ? "Mac"
        : "PC";
  const mobile = /iphone|ipad|ipod|android|webos|blackberry|iemobile|opera mini/i.test(raw);
  if (mobile) return platform === "Mac" || platform === "iOS" ? "IOS" : "Android";
  if (platform === "PC") return "Windows";
  if (platform === "iOS") return "IOS";
  return platform;
}

// Host getUserLoginInfo() (first message key "OnCloudGameLogin").
export function buildGameLoginInfo({ cuid, token, username, traceId } = {}) {
  return {
    LoginCode: 1,
    Uid: String(cuid ?? ""),
    Token: String(token ?? ""),
    UserName: String(username ?? ""),
    TraceId: String(traceId ?? ""),
  };
}

// Host sendPreLaunchUserData() payload (message key "OnCloudGameLoginPreLaunch").
export function buildPreLaunchLoginPayload({
  loginInfo,
  fps,
  dpi,
  physicalResolution,
  screenResolution,
  device,
  platform,
} = {}) {
  const physWidth = Math.round(Number(physicalResolution?.width)) || 0;
  const physHeight = Math.round(Number(physicalResolution?.height)) || 0;
  const screenWidth = Number(screenResolution?.width) || physWidth;
  const screenHeight = Number(screenResolution?.height) || physHeight;
  return {
    TraceId: loginInfo?.TraceId || "",
    Platform: platform || "Windows",
    Fps: Number(fps) || 60,
    Dpi: Number.isFinite(Number(dpi)) ? Number(dpi) : 96,
    DeviceResolution: { Width: physWidth, Height: physHeight },
    ScreenResolution: { Width: screenWidth, Height: screenHeight },
    Device: String(device ?? ""),
    LoginInfo: loginInfo || null,
  };
}

// Host sendGamePadDeviceChangeData(). Accepts either a legacy family string
// ("xbox"/"ps") or an OS controller identity object ({ vendorId, productId,
// ... }); real OS USB IDs are forwarded verbatim and only fall back to the
// official placeholder IDs when the browser/OS gave no parsable IDs.
export function buildGamepadDeviceChangePayload(type, identity = null) {
  let kind = "";
  let info = null;
  if (type && typeof type === "object") {
    info = type;
    kind = String(type.type ?? type.family ?? "").toLowerCase();
  } else {
    kind = String(type ?? "").toLowerCase();
    if (identity && typeof identity === "object") info = identity;
  }
  const vendorId = Number(info?.vendorId ?? info?.VendorId);
  const productId = Number(info?.productId ?? info?.ProductId);
  if (
    Number.isInteger(vendorId) &&
    vendorId > 0 &&
    vendorId <= 0xffff &&
    Number.isInteger(productId) &&
    productId > 0 &&
    productId <= 0xffff
  ) {
    return { IsConnectPad: 1, VendorId: vendorId, ProductId: productId };
  }
  if (kind === "xbox") return { IsConnectPad: 1, VendorId: 1118, ProductId: 2834 };
  if (kind === "ps" || kind === "playstation") return { IsConnectPad: 1, VendorId: 1356, ProductId: 3302 };
  return { IsConnectPad: 0, VendorId: 0, ProductId: 0 };
}

// Only plain alphanumeric ASCII protocol identifiers are safe to put into
// app.log verbatim (rejects URLs, JWTs/base64 tokens, JSON, paths, CJK text).
export function safeGameMessageName(value) {
  const s = String(value ?? "").trim();
  return /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(s) ? s : "";
}

function safeShortCode(value) {
  const s = String(value ?? "").trim();
  return /^[0-9A-Za-z_.:+-]{1,40}$/.test(s) ? s : "";
}

// Bounded one-line text for server notices (ServerMessage fields). Secrets
// are still redacted by the persistent log sanitizer; this only prevents
// control characters or unbounded payloads from reaching logs/UI.
function safeNoteField(value, maxLength = 160) {
  const s = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  return s.length > maxLength ? `${s.slice(0, maxLength - 1)}…` : s;
}

// Official game -> host keyed messages carry a UTF-8 JSON object in field 3
// (ExitGame {"Content":"..."}, ClipBoardCopy {"CopyText":"..."}).
export function parseGameMessageJson(input) {
  let text = "";
  if (typeof input === "string") text = input;
  else {
    try {
      text = utf8Decode(toUint8Array(input));
    } catch {
      return null;
    }
  }
  if (!text || text.length > 1048576) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Official OnCursorData puts status ("show"/"hide") in arg and the cursor
// source in arg1 (either JSON {data,xHotspot,yHotspot} or raw base64).
export function parseCursorIcon(raw) {
  const empty = { icon: "", xHotspot: 0, yHotspot: 0 };
  const text = String(raw ?? "").trim();
  if (!text) return empty;
  let data = "";
  let xHotspot = 0;
  let yHotspot = 0;
  if (text.includes("xHotspot") || text.includes("yHotspot") || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed.data !== "string") return empty;
      data = parsed.data;
      xHotspot = Number(parsed.xHotspot);
      yHotspot = Number(parsed.yHotspot);
      if (!Number.isFinite(xHotspot) || Math.abs(xHotspot) > 200) xHotspot = 0;
      if (!Number.isFinite(yHotspot) || Math.abs(yHotspot) > 200) yHotspot = 0;
    } catch {
      return empty;
    }
  } else {
    data = text;
  }
  data = data.replace(/\s+/g, "");
  if (!data || data.length > 262144 || !/^[A-Za-z0-9+/]+=*$/.test(data)) return empty;
  return {
    icon: `data:image/x-icon;base64,${data}`,
    xHotspot: Math.trunc(xHotspot),
    yHotspot: Math.trunc(yHotspot),
  };
}

export function interpretServerCommand(msg) {
  const m = msg || {};
  const cmd = typeof m.cmd === "string" ? m.cmd : "";
  const arg = m.arg === undefined || m.arg === null ? "" : String(m.arg);
  const arg1 = m.arg1 === undefined || m.arg1 === null ? "" : String(m.arg1);
  const arg2 = m.arg2 === undefined || m.arg2 === null ? "" : String(m.arg2);
  switch (cmd) {
    case "protoVersion":
      return { action: "packedData" };
    case "OnCursorData": {
      const status = arg === "show" || arg === "hide" ? arg : "";
      const parsed =
        status === "show" ? parseCursorIcon(arg1) : { icon: "", xHotspot: 0, yHotspot: 0 };
      return {
        action: "cursor",
        status,
        icon: parsed.icon,
        xHotspot: parsed.xHotspot,
        yHotspot: parsed.yHotspot,
      };
    }
    case "OnCursorPos":
      return { action: "ignore" };
    case "NoInputNotify":
      return {
        action: "no_input_notify",
        noInputTime: safeShortCode(arg),
        noInputTotal: safeShortCode(arg1),
      };
    // Official messageDetail() BitrateChange: e[1]=bitrate, e[3]=codecType,
    // e[4]=resolution "WxH". Used for stats/resolution updates there; here it
    // is surfaced as structured feedback so quality switches are observable.
    case "BitrateChange": {
      const bitrate = Number(arg);
      return {
        action: "bitrate_change",
        bitrate: arg.trim() !== "" && Number.isFinite(bitrate) ? bitrate : NaN,
        codecType: safeShortCode(arg1),
        resolution: safeShortCode(arg2),
      };
    }
    case "OnAuthResult":
    case "ginput_level":
      // Not defined by the current official SDK (5.15.2); the low-level
      // WGC_AUTH_RESULT enum is a no-op in the SDK's on_message switch. Keep
      // safe deduplicated notes instead of inventing auth semantics.
      return { action: "server_note", cmd, detail: safeShortCode(arg) };
    case "ServerMessage":
      // Official messageDetail: [e[1], e[3], e[4]] = [arg, arg1, arg2], only
      // reported as SERVER_MESSAGE (6113); the official page renders no UI.
      return {
        action: "server_message",
        fields: [safeNoteField(arg), safeNoteField(arg1), safeNoteField(arg2)],
      };
    // Official messageDetail "ClipBoard": setClipBoard(e[1], false).
    case "ClipBoard":
      return { action: "clipboard", source: "ClipBoard", text: arg };
    // Official swap_gs_info: JSON arg with a `function` object; updates
    // gsInfo.ps4/ps5/input_ver/camera for gamepad protocol selection.
    case "swap_gs_info": {
      let parsed = null;
      try {
        parsed = JSON.parse(arg);
      } catch {
        parsed = null;
      }
      const fn = parsed && typeof parsed === "object" && parsed.function;
      if (!fn || typeof fn !== "object" || Array.isArray(fn)) return { action: "gs_info", valid: false };
      const parseFlag = (value) =>
        value === true ||
        value === 1 ||
        value === "1" ||
        (typeof value === "string" && value.trim().toLowerCase() === "true");
      const parseInputVer = (value) => {
        if (typeof value === "number") return Number.isFinite(value) ? value : null;
        if (typeof value === "string" && value.trim() !== "") {
          const n = Number(value.trim());
          return Number.isFinite(n) ? n : null;
        }
        return null;
      };
      return {
        action: "gs_info",
        valid: true,
        info: {
          ps4: parseFlag(fn.ps4),
          ps5: parseFlag(fn.ps5),
          input_ver: parseInputVer(fn.input_ver),
          camera: parseFlag(fn.camera),
        },
      };
    }
    // Official OnOthers: arg is the subtype; "手柄震动" carries
    // arg1=pad index and arg2="weak|strong" actuator values.
    case "OnOthers": {
      if (arg === "手柄震动") {
        const parts = arg2.split("|");
        const parsePart = (raw) => {
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : 0;
        };
        const idx = parseInt(arg1, 10);
        return {
          action: "on_others",
          subtype: "vibration",
          index: Number.isFinite(idx) ? idx : null,
          weak: parsePart(parts[0]),
          strong: parsePart(parts[1]),
        };
      }
      // Official OnOthers(subtype=clipboard) uses arg1 (e[3]) as clipboard text.
      if (arg === "clipboard") {
        return { action: "on_others", subtype: "clipboard", text: arg1 };
      }
      return { action: "on_others", subtype: "other", name: safeShortCode(arg) };
    }
    // Official SDK maps these three to page sdkMessage codes 6252/6253/6254.
    // PipeState(1) / SendResolutionByClient are handled by official page
    // handlers (prelaunch reply + SetGameResolution); GameState carries
    // {type:"gameState"} and the official preopen handler ignores it.
    case "PipeState": {
      const pipeState = Number(arg);
      return {
        action: "pipe_state",
        pipeState: Number.isFinite(pipeState) ? pipeState : NaN,
      };
    }
    case "SendResolutionByClient":
      return { action: "client_resolution", value: String(arg ?? "") };
    case "GameState":
      return { action: "game_state" };
    case "来自游戏的数据":
    case "BusinessData":
      return { action: "confirm", arg };
    case "BusinessDataConfirm":
      return { action: "confirm_ack", index: arg };
    case "启动进度": {
      const stage =
        arg === "准备开始游戏"
          ? "ready"
          : arg === "服务端正在处理存档"
            ? "archive"
            : arg === "游戏开始"
              ? "started"
              : "unknown";
      return { action: "progress", stage, label: arg };
    }
    case "回测延时":
      return { action: "heartbeat_ack", arg };
    case "GameRestart":
    case "GameRestartV2": {
      // Official SDK ignores v1 GameRestart args without a "-" separator.
      if (cmd === "GameRestart" && !arg.includes("-")) return { action: "ignore", cmd, raw: m };
      let code = NaN;
      let message = "";
      if (cmd === "GameRestartV2") {
        code = parseInt(arg, 10);
        message = arg1;
      } else if (arg.includes("-")) {
        const idx = arg.indexOf("-");
        const prefix = arg.slice(0, idx).trim();
        if (/^-?\d+(\.\d+)?$/.test(prefix)) {
          code = parseFloat(prefix);
          message = arg.slice(idx + 1);
        }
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
        const prefix = arg.slice(0, idx).trim();
        if (/^-?\d+$/.test(prefix)) {
          code = parseInt(prefix, 10);
          message = arg.slice(idx + 1);
        }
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
