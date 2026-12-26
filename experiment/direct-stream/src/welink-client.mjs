import { EventEmitter } from "node:events";
import { RTCPeerConnection, useH264, useOPUS } from "werift";
import { EXIT_BYTES, HEARTBEAT_BYTES, WELINK, defaultUserAgent } from "./constants.mjs";
import {
  appendCandidatesToFirstMedia,
  buildBusinessDataConfirmCmd,
  buildPackedDataCmd,
  buildSDPInfo,
  decodeSimpleCmd,
  interpretServerCommand,
  mungeOfferForWerift,
  rewriteAnswerCandidates,
} from "./protocol.mjs";
import { uuidV7 } from "./util.mjs";
import { formatServerLabel, sanitizeServerAddressText } from "./server-label.mjs";

const ARM_SCHEME_TYPE = "arm_ks";
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 30000;
const DEFAULT_CONNECT_TIMEOUT_MS = 45000;
const DEFAULT_CLOSE_GRACE_MS = 150;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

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

export function createWeriftPeerConfiguration() {
  return {
    codecs: {
      audio: [useOPUS({ payloadType: 111, parameters: "minptime=10;useinbandfec=1" })],
      video: [useH264({ payloadType: 102 })],
    },
    headerExtensions: { audio: [], video: [] },
    iceServers: [],
    iceUseDefaultStunServer: false,
    iceUseIpv4: true,
    iceUseIpv6: false,
    iceUseTcp: false,
    dataChannelBinaryType: "nodebuffer",
    iceGatheringCompletion: "blocking",
    bundlePolicy: "max-bundle",
  };
}

export function createWelinkPeer(PeerConnectionImpl = RTCPeerConnection) {
  return new PeerConnectionImpl(createWeriftPeerConfiguration());
}

// createOffer + y() opus stereo munge + setLocalDescription (gathers host
// candidates because iceGatheringCompletion is "blocking"). Falls back to the
// unmodified offer if werift rejects the modified description.
export async function createWelinkOffer(pc) {
  const candidates = [];
  if (pc.onIceCandidate?.subscribe) {
    pc.onIceCandidate.subscribe((candidate) => {
      const value = typeof candidate === "string" ? candidate : candidate?.candidate;
      if (value) candidates.push(String(value));
    });
  }
  const offer = await pc.createOffer({ iceRestart: true });
  const originalSdp = String(offer?.sdp ?? "");
  if (!originalSdp) throw new Error("werift createOffer returned an empty SDP");
  const mungedSdp = mungeOfferForWerift(originalSdp);
  let munged = false;
  let localSdp = "";
  if (mungedSdp !== originalSdp) {
    try {
      await pc.setLocalDescription({ type: offer.type || "offer", sdp: mungedSdp });
      munged = true;
    } catch (err) {
      const recoverable =
        err?.name === "InvalidModificationError" || /InvalidModification/i.test(String(err?.message || err));
      if (!recoverable) throw err;
    }
  }
  if (!munged) {
    await pc.setLocalDescription({ type: offer.type || "offer", sdp: originalSdp });
  }
  localSdp = String(pc.localDescription?.sdp ?? (munged ? mungedSdp : originalSdp));
  if (!/^a=candidate:/m.test(localSdp) && candidates.length > 0) {
    localSdp = appendCandidatesToFirstMedia(localSdp, candidates);
  }
  // Make sure the opus fmtp keeps stereo=1 even if werift re-rendered fmtp.
  localSdp = mungeOfferForWerift(localSdp);
  return {
    offer,
    originalSdp,
    mungedSdp,
    sdp: localSdp,
    candidates: candidates.slice(),
    munged,
  };
}

function wsMessageText(data) {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data)).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  if (typeof data === "object" && data && typeof data.text === "function") {
    return null; // Blob: not expected for text frames in Node; ignore safely
  }
  if (data === undefined || data === null) return "";
  return String(data);
}

function rawMessageToBuffer(raw) {
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (raw instanceof ArrayBuffer) return Buffer.from(new Uint8Array(raw));
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (typeof raw === "string") return Buffer.from(raw, "utf8");
  if (raw && typeof raw === "object" && raw.data !== undefined) return rawMessageToBuffer(raw.data);
  return null;
}

export class WelinkClient extends EventEmitter {
  constructor(options = {}) {
    super();
    const { sdkData } = options;
    if (!sdkData || typeof sdkData !== "object") throw new Error("WelinkClient requires sdkData");
    parseDispatchMsg(sdkData);
    this.sdkData = sdkData;
    const rawLog = typeof options.logger === "function" ? options.logger : () => {};
    this.log = (...args) =>
      rawLog(...args.map((arg) => (typeof arg === "string" ? sanitizeServerAddressText(arg) : arg)));
    this.width = options.width ?? WELINK.launch.width;
    this.height = options.height ?? WELINK.launch.height;
    this.codecType = Number(options.codecType ?? sdkData.codecType ?? WELINK.launch.codecType);
    this.userAgent = options.userAgent || defaultUserAgent();
    this.net = options.net || "connected";
    this.ispUrl = options.ispUrl ?? WELINK.ispUrl;
    this.ispTenantKey = options.ispTenantKey ?? WELINK.ispTenantKey;
    this.ispTimeoutMs = options.ispTimeoutMs ?? WELINK.ispTimeoutMs;
    this.isOverseas = Boolean(options.isOverseas);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.readyIntervalMs = options.readyIntervalMs ?? WELINK.readyIntervalMs;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? WELINK.heartbeatIntervalMs;
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
    this.createPeerImpl = options.createPeerImpl || (() => createWelinkPeer());

    this.state = "idle";
    this.closed = false;
    this.closing = null;
    this.teardownPromise = null;
    this.lastError = null;

    this.pc = null;
    this.ws = null;
    this.dc = null;
    this.dcOpened = false;
    this.dcClosed = false;
    this.answerApplied = false;
    this.iceConnected = false;
    this.currentIp = null;
    this.webRtcPort = null;
    this.gsAddressInfo = null;
    this.offerResult = null;
    this.offerSdp = null;
    this.answerSdp = null;
    this.rawAnswerSdp = null;
    this.sdpInfo = null;

    this.handshakeTimer = null;
    this.connectTimer = null;
    this.readyTimer = null;
    this.heartbeatTimer = null;
    this.pendingHandshakeReject = null;
    this.pendingCommands = [];
    this.protoVersionHandled = false;
    this.lastHeartbeatAck = null;
    this.progress = [];

    this.stats = {
      readySent: 0,
      heartbeatsSent: 0,
      packedDataSent: 0,
      businessConfirmSent: 0,
      serverCommands: 0,
      protoVersionCount: 0,
      confirmRequests: 0,
      heartbeatAcks: 0,
      signalMessages: 0,
      signalErrors: 0,
      answersReceived: 0,
      offerSent: 0,
      answerApplied: false,
      answerAppliedAt: null,
      answerBytes: 0,
      connectedAt: null,
      datachannelOpenedAt: null,
      timeouts: 0,
      errors: 0,
      decodeErrors: 0,
      exitSent: 0,
      exitSentAt: null,
      rtp: {
        video: { packets: 0, bytes: 0 },
        audio: { packets: 0, bytes: 0 },
      },
      dropped: { padding: 0, unknownPayload: 0 },
    };
  }

  getStats() {
    return JSON.parse(JSON.stringify(this.stats));
  }

  async connect() {
    if (this.state !== "idle") throw new Error(`WelinkClient.connect() called in state=${this.state}`);
    if (this.closed) throw new Error("WelinkClient is closed");
    this.state = "connecting";
    try {
      if (typeof this.fetchImpl !== "function") throw new Error("fetch is not available");
      if (typeof this.WebSocketImpl !== "function") {
        throw new Error("WebSocket is not available in this Node runtime");
      }

      this.log("[welink] resolving GS address...");
      const address = await resolveGsIp(this.sdkData, {
        fetchImpl: this.fetchImpl,
        ispUrl: this.ispUrl,
        ispTimeoutMs: this.ispTimeoutMs,
        tenantKey: this.ispTenantKey,
        isOverseas: this.isOverseas,
      });
      if (this.closed) throw new Error("WelinkClient closed during connect");
      this.gsAddressInfo = address;
      this.currentIp = address.ip;
      this.webRtcPort = resolveGsPort(this.sdkData);
      this.log(
        `[welink] GS ${formatServerLabel({ source: address.source })} (schemeType=${this.sdkData.schemeType ?? ""}, gsVer=${this.sdkData.gsVer ?? ""})`,
      );

      const pc = this.createPeerImpl();
      if (!pc) throw new Error("failed to create RTCPeerConnection");
      this.pc = pc;
      this.#setupPeer(pc);
      const dc = pc.createDataChannel("welink");
      this.dc = dc;
      this.#setupDataChannel(dc);
      pc.addTransceiver("video", { direction: "sendrecv" });
      pc.addTransceiver("audio", { direction: "sendrecv" });

      const offer = await createWelinkOffer(pc);
      if (this.closed) throw new Error("WelinkClient closed during connect");
      this.offerResult = offer;
      this.offerSdp = offer.sdp;
      this.log(
        `[welink] local offer ready (${offer.sdp.length} bytes, candidates=${offer.candidates.length}, opusStereoMunged=${offer.munged})`,
      );
      this.emit("offer_created", {
        bytes: offer.sdp.length,
        candidates: offer.candidates.length,
        munged: offer.munged,
      });

      this.state = "signaling";
      this.#startConnectTimer();
      const signaling = await this.#runProxySignaling(offer.sdp);
      if (this.closed) throw new Error("WelinkClient closed during connect");
      this.rawAnswerSdp = signaling.rawAnswerSdp;
      this.answerSdp = signaling.answerSdp;
      this.state = "negotiated";
      return {
        ip: this.currentIp,
        port: this.webRtcPort,
        offerSdp: offer.sdp,
        answerSdp: this.answerSdp,
        candidates: offer.candidates.length,
        munged: offer.munged,
        source: address.source,
      };
    } catch (err) {
      this.lastError = err;
      this.stats.errors += 1;
      if (!this.closed) {
        await this.close({ sendExit: false, graceMs: 0 }).catch(() => {});
      } else if (this.closing) {
        await this.closing.catch(() => {});
      }
      this.state = "failed";
      throw err;
    }
  }

  async close(options = {}) {
    if (this.closing) return this.closing;
    const sendExit = options.sendExit !== undefined ? Boolean(options.sendExit) : true;
    const graceMs = options.graceMs !== undefined ? Number(options.graceMs) : this.closeGraceMs;
    this.closed = true;
    this.state = "closing";
    this.emit("closing");
    this.closing = (async () => {
      try {
        await this.#teardown({ sendExit, graceMs });
      } finally {
        this.state = "closed";
        this.emit("closed");
      }
    })();
    return this.closing;
  }

  #setupPeer(pc) {
    if (pc.onTrack?.subscribe) {
      pc.onTrack.subscribe((track) => this.#handleTrack(track));
    }
    if (pc.connectionStateChange?.subscribe) {
      pc.connectionStateChange.subscribe((state) => this.#handleConnectionState("connection", state));
    }
    if (pc.iceConnectionStateChange?.subscribe) {
      pc.iceConnectionStateChange.subscribe((state) => this.#handleConnectionState("ice", state));
    }
    if (pc.onIceCandidateError?.subscribe) {
      pc.onIceCandidateError.subscribe((event) => {
        if (this.closed) return;
        this.log(`[welink] icecandidateerror: ${event?.errorText || event?.message || "unknown"}`);
      });
    }
  }

  #handleTrack(track) {
    const kind = String(track?.kind || "").toLowerCase() === "audio" ? "audio" : "video";
    if (this.closed) return;
    this.log(`[welink] remote ${kind} track received`);
    this.emit("track", { kind, track });
    if (!track?.onReceiveRtp?.subscribe) {
      this.log(`[welink] ${kind} track has no onReceiveRtp event`);
      return;
    }
    track.onReceiveRtp.subscribe((packet, extensions, info) => {
      if (this.closed) return;
      const type = info?.type;
      if (type === "padding") {
        this.stats.dropped.padding += 1;
        return;
      }
      if (type === "unknownPayload") {
        this.stats.dropped.unknownPayload += 1;
        return;
      }
      let raw;
      try {
        raw = typeof packet?.serialize === "function" ? packet.serialize() : Buffer.isBuffer(packet) ? packet : null;
      } catch (err) {
        this.log(`[welink] serialize ${kind} RTP failed: ${err?.message || err}`);
        return;
      }
      if (!raw) return;
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const bucket = this.stats.rtp[kind] || (this.stats.rtp[kind] = { packets: 0, bytes: 0 });
      bucket.packets += 1;
      bucket.bytes += buf.length;
      this.emit("rtp", {
        kind,
        packet: buf,
        payloadType: packet?.header?.payloadType,
        sequenceNumber: packet?.header?.sequenceNumber,
        timestamp: packet?.header?.timestamp,
        ssrc: packet?.header?.ssrc,
        info,
        extensions,
      });
    });
  }

  #handleConnectionState(origin, state) {
    if (this.closed) return;
    const text = String(state);
    this.log(`[welink] ${origin} state=${text}`);
    this.emit(origin === "connection" ? "connection_state" : "ice_state", text);
    if (text === "connected" || text === "completed") {
      if (!this.iceConnected) {
        this.iceConnected = true;
        this.stats.connectedAt = Date.now();
        this.#clearConnectTimer();
        this.emit("connected", { state: text, origin });
      }
    } else if (text === "disconnected") {
      this.emit("disconnected", { state: text, origin });
    } else if (text === "failed") {
      this.#clearConnectTimer();
      this.stats.errors += 1;
      this.emit("ice_failed", { state: text, origin });
    } else if (text === "closed") {
      this.#clearConnectTimer();
    }
  }

  #setupDataChannel(dc) {
    const onState = (state) => this.#handleDataChannelState(String(state));
    if (dc.stateChanged?.subscribe) {
      dc.stateChanged.subscribe(onState);
    } else if (dc.stateChange?.subscribe) {
      dc.stateChange.subscribe(onState);
    } else if (typeof dc.addEventListener === "function") {
      dc.addEventListener("open", () => onState("open"));
      dc.addEventListener("close", () => onState("closed"));
    }
    if (dc.onMessage?.subscribe) {
      dc.onMessage.subscribe((raw) => this.#handleDataChannelMessage(raw));
    }
  }

  #handleDataChannelState(state) {
    if (this.closed) return;
    if (state === "open") {
      if (this.dcOpened) return;
      this.dcOpened = true;
      this.stats.datachannelOpenedAt = Date.now();
      this.log("[welink] data channel open");
      this.#startHeartbeatLoop();
      this.#flushPendingCommands();
      this.emit("datachannel_open");
    } else if (state === "closed") {
      if (!this.dcOpened || this.dcClosed) return;
      this.dcClosed = true;
      this.log("[welink] data channel closed");
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.readyTimer) {
        clearInterval(this.readyTimer);
        this.readyTimer = null;
      }
      this.emit("datachannel_closed");
    }
  }

  #handleDataChannelMessage(raw) {
    if (this.closed) return;
    const buf = rawMessageToBuffer(raw);
    if (!buf || buf.length === 0) return;
    let decoded;
    try {
      decoded = decodeSimpleCmd(buf);
    } catch (err) {
      this.stats.decodeErrors += 1;
      this.log(`[welink] SimpleCmd decode failed (${buf.length} bytes): ${err?.message || err}`);
      this.emit("protocol_error", { message: err?.message || String(err), bytes: buf.length });
      return;
    }
    this.stats.serverCommands += 1;
    const action = interpretServerCommand(decoded);
    this.emit("command", {
      cmd: decoded.cmd,
      arg: decoded.arg,
      arg1: decoded.arg1,
      arg2: decoded.arg2,
      dataLength: decoded.data?.length ?? 0,
      action: action.action,
    });
    switch (action.action) {
      case "packedData": {
        this.stats.protoVersionCount += 1;
        if (this.protoVersionHandled) break;
        this.protoVersionHandled = true;
        this.sdpInfo = buildSDPInfo(this.sdkData, {
          width: this.width,
          height: this.height,
          codecType: this.codecType,
          ua: this.userAgent,
          net: this.net,
        });
        const cmd = buildPackedDataCmd(this.sdkData.packedData, this.sdpInfo);
        this.log(`[welink] protoVersion received; sending PackedData (${cmd.length} bytes)`);
        this.#sendQueued(cmd, "packedDataSent");
        this.emit("packed_data_sent", { bytes: cmd.length });
        break;
      }
      case "confirm": {
        this.stats.confirmRequests += 1;
        const cmd = buildBusinessDataConfirmCmd(action.arg);
        this.#sendQueued(cmd, "businessConfirmSent");
        this.emit("business_data", { arg: action.arg });
        break;
      }
      case "confirm_ack":
        this.emit("confirm_ack", { index: action.index });
        break;
      case "progress":
        this.progress.push({ stage: action.stage, label: action.label, at: Date.now() });
        if (this.progress.length > 50) this.progress.shift();
        this.emit("progress", action);
        break;
      case "heartbeat_ack":
        this.stats.heartbeatAcks += 1;
        this.lastHeartbeatAck = Date.now();
        this.emit("heartbeat_ack", { arg: action.arg });
        break;
      case "exit":
        this.emit("server_exit", {
          code: action.code,
          message: action.message,
          cmd: decoded.cmd,
          arg: decoded.arg,
          arg1: decoded.arg1,
        });
        break;
      case "restart":
        this.emit("restart", {
          code: action.code,
          message: action.message,
          cmd: decoded.cmd,
          arg: decoded.arg,
          arg1: decoded.arg1,
        });
        break;
      case "keepLive":
        this.emit("keep_live", {});
        break;
      case "restart_success":
        this.emit("restart_success", {});
        break;
      case "gs_proxy_heartbeat":
        this.emit("gs_proxy_heartbeat", {});
        break;
      case "open_audio":
        this.emit("open_audio", {});
        break;
      case "close_audio":
        this.emit("close_audio", {});
        break;
      default:
        this.emit("unhandled_command", { cmd: decoded.cmd, arg: decoded.arg });
        break;
    }
  }

  #sendDirect(payload, statKey) {
    if (this.closed || !this.dc || this.dc.readyState !== "open") return false;
    try {
      this.dc.send(payload);
      if (statKey && Object.hasOwn(this.stats, statKey)) this.stats[statKey] += 1;
      return true;
    } catch (err) {
      this.stats.errors += 1;
      this.log(`[welink] send ${statKey || "data"} failed: ${err?.message || err}`);
      this.emit("send_error", { label: statKey || "data", message: err?.message || String(err) });
      return false;
    }
  }

  #sendQueued(payload, statKey) {
    if (this.closed) return false;
    if (this.dc && this.dc.readyState === "open") {
      try {
        this.dc.send(payload);
        if (statKey && Object.hasOwn(this.stats, statKey)) this.stats[statKey] += 1;
        return true;
      } catch (err) {
        this.stats.errors += 1;
        this.log(`[welink] send ${statKey || "data"} failed: ${err?.message || err}`);
        this.emit("send_error", { label: statKey || "data", message: err?.message || String(err) });
      }
    }
    this.pendingCommands.push({ payload, statKey });
    if (this.pendingCommands.length > 16) this.pendingCommands.shift();
    return false;
  }

  #flushPendingCommands() {
    if (!this.dc || this.dc.readyState !== "open" || this.pendingCommands.length === 0) return;
    const queued = this.pendingCommands.splice(0);
    for (const item of queued) {
      try {
        this.dc.send(item.payload);
        if (item.statKey && Object.hasOwn(this.stats, item.statKey)) this.stats[item.statKey] += 1;
      } catch (err) {
        this.stats.errors += 1;
        this.pendingCommands.unshift(item);
        this.log(`[welink] flush queued ${item.statKey || "data"} failed: ${err?.message || err}`);
        this.emit("send_error", { label: item.statKey || "data", message: err?.message || String(err) });
        break;
      }
    }
  }

  #startHeartbeatLoop() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      if (this.closed) return;
      this.#sendDirect(Buffer.from(HEARTBEAT_BYTES), "heartbeatsSent");
    }, this.heartbeatIntervalMs);
  }

  #startReadyLoop() {
    if (this.readyTimer) clearInterval(this.readyTimer);
    this.readyTimer = setInterval(() => {
      if (this.closed) return;
      this.#sendDirect("READY", "readySent");
    }, this.readyIntervalMs);
  }

  #startConnectTimer() {
    this.#clearConnectTimer();
    if (!Number.isFinite(this.connectTimeoutMs) || this.connectTimeoutMs <= 0) return;
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.closed) return;
      this.stats.timeouts += 1;
      this.log(`[welink] connection timeout after ${this.connectTimeoutMs}ms`);
      this.emit("timeout", { stage: "connect" });
    }, this.connectTimeoutMs);
  }

  #clearConnectTimer() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  #runProxySignaling(offerSdp) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let offerSent = false;
      let answerStarted = false;
      let answerApplied = false;
      const signalUrl = `${WELINK.signalDomain}${WELINK.signalingPath}`;
      const gsUrl = `ws://${this.currentIp}:${this.webRtcPort}`;

      const clearHandshakeTimer = () => {
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
      };
      const resolveOnce = (value) => {
        if (settled) return;
        settled = true;
        clearHandshakeTimer();
        this.pendingHandshakeReject = null;
        resolve(value);
      };
      const rejectOnce = (err) => {
        if (settled) return;
        settled = true;
        clearHandshakeTimer();
        this.pendingHandshakeReject = null;
        if (!this.closed) {
          this.emit("server_error", {
            code: "SERVER_CONNECT_FAILED",
            message: err?.message || String(err),
          });
        }
        reject(err);
      };
      this.pendingHandshakeReject = (err) => {
        if (settled) return;
        settled = true;
        clearHandshakeTimer();
        reject(err);
      };

      if (Number.isFinite(this.handshakeTimeoutMs) && this.handshakeTimeoutMs > 0) {
        this.handshakeTimer = setTimeout(() => {
          this.handshakeTimer = null;
          if (settled) return;
          this.stats.timeouts += 1;
          this.log(`[welink] handshake timeout after ${this.handshakeTimeoutMs}ms`);
          this.emit("timeout", { stage: "handshake" });
          rejectOnce(new Error(`handshake timeout after ${this.handshakeTimeoutMs}ms`));
        }, this.handshakeTimeoutMs);
      }

      let ws;
      try {
        ws = new this.WebSocketImpl(signalUrl);
      } catch (err) {
        rejectOnce(new Error(`failed to open signaling websocket ${signalUrl}: ${err?.message || err}`));
        return;
      }
      this.ws = ws;

      ws.onopen = () => {
        if (this.closed || this.ws !== ws) return;
        this.log("[welink] signaling open, registering gsUrl");
        try {
          ws.send(JSON.stringify({ gsUrl }));
        } catch (err) {
          rejectOnce(new Error(`failed to send gsUrl: ${err?.message || err}`));
        }
      };

      ws.onmessage = (event) => {
        if (this.closed || this.ws !== ws) return;
        const text = wsMessageText(event?.data);
        if (text === null) return;
        if (!text) return;
        let message;
        try {
          message = JSON.parse(text);
        } catch (err) {
          this.stats.signalErrors += 1;
          this.log(`[welink] invalid signaling JSON: ${err?.message || err}`);
          return;
        }
        this.stats.signalMessages += 1;
        const summary = {
          code: message?.code ?? null,
          message: typeof message?.message === "string" ? message.message : undefined,
          hasAnswer: Boolean(message?.answer?.sdp),
        };
        this.emit("signal_message", summary);
        const code = Number(message?.code);
        if (
          code === 0 &&
          typeof message.message === "string" &&
          message.message.includes("connected to gs")
        ) {
          if (offerSent) return;
          offerSent = true;
          this.stats.offerSent += 1;
          this.log("[welink] signaling reports connected to GS; sending offer");
          try {
            ws.send(JSON.stringify({ type: "offer", sdp: offerSdp }));
          } catch (err) {
            rejectOnce(new Error(`failed to send offer: ${err?.message || err}`));
          }
          return;
        }
        if (code === 0 && message?.answer?.sdp) {
          if (answerStarted || answerApplied) return;
          answerStarted = true;
          this.stats.answersReceived += 1;
          const raw = String(message.answer.sdp);
          this.rawAnswerSdp = raw;
          const rewritten = rewriteAnswerCandidates(raw, this.currentIp, this.webRtcPort, "a=candidate");
          const answerType = typeof message.answer.type === "string" ? message.answer.type : "answer";
          this.log(`[welink] answer received (${raw.length} bytes); applying rewritten candidates`);
          (async () => {
            try {
              await this.pc.setRemoteDescription({ type: answerType, sdp: rewritten });
            } catch (err) {
              this.stats.errors += 1;
              this.log(`[welink] setRemoteDescription failed: ${err?.message || err}`);
              rejectOnce(new Error(`SERVER_CONNECT_FAILED: setRemoteDescription failed: ${err?.message || err}`));
              return;
            }
            if (this.closed || settled) return;
            answerApplied = true;
            this.answerApplied = true;
            this.answerSdp = rewritten;
            this.stats.answerApplied = true;
            this.stats.answerAppliedAt = Date.now();
            this.stats.answerBytes = rewritten.length;
            this.#startReadyLoop();
            this.emit("answer_applied", { answerBytes: rewritten.length });
            this.log("[welink] remote answer applied; READY loop started");
            resolveOnce({ answerSdp: rewritten, rawAnswerSdp: raw });
          })();
          return;
        }
        if (code !== 0) {
          this.stats.signalErrors += 1;
          this.log(`[welink] signaling error message: code=${message?.code} message=${message?.message || ""}`);
        } else {
          this.log(
            `[welink] signaling message ignored: code=0 message=${summary.message || ""} hasAnswer=${summary.hasAnswer}`,
          );
        }
      };

      ws.onerror = (event) => {
        if (this.closed || this.ws !== ws) return;
        const detail = event?.message || event?.error?.message || "websocket error";
        this.stats.signalErrors += 1;
        this.log(`[welink] signaling websocket error: ${detail}`);
        this.emit("signal_error", { message: detail });
        rejectOnce(new Error(`SERVER_CONNECT_FAILED: signaling websocket error: ${detail}`));
      };

      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        const info = {
          code: event?.code ?? null,
          reason: event?.reason ?? "",
          wasClean: Boolean(event?.wasClean),
        };
        if (!this.closed) {
          this.log(`[welink] signaling websocket closed code=${info.code} reason=${info.reason || ""}`);
          this.emit("signal_closed", info);
        }
        if (!settled) {
          rejectOnce(new Error("SERVER_CONNECT_FAILED: signaling websocket closed before answer"));
        }
      };
    });
  }

  async #teardown({ sendExit = false, graceMs = 0 } = {}) {
    if (this.teardownPromise) return this.teardownPromise;
    this.teardownPromise = (async () => {
      if (this.pendingHandshakeReject) {
        const rejectPending = this.pendingHandshakeReject;
        this.pendingHandshakeReject = null;
        rejectPending(new Error("WelinkClient closed during handshake"));
      }
      if (this.handshakeTimer) {
        clearTimeout(this.handshakeTimer);
        this.handshakeTimer = null;
      }
      this.#clearConnectTimer();
      if (this.readyTimer) {
        clearInterval(this.readyTimer);
        this.readyTimer = null;
      }
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.pendingCommands = [];

      if (sendExit && this.dc && this.dc.readyState === "open") {
        try {
          this.dc.send(Buffer.from(EXIT_BYTES));
          this.stats.exitSent += 1;
          this.stats.exitSentAt = Date.now();
          this.log("[welink] sent exit command (用户主动退出)");
        } catch (err) {
          this.log(`[welink] failed to send exit command: ${err?.message || err}`);
        }
        if (graceMs > 0) await delay(graceMs);
      }

      const dc = this.dc;
      this.dc = null;
      if (dc) {
        try {
          dc.close?.();
        } catch {
          // ignore
        }
      }

      const ws = this.ws;
      this.ws = null;
      if (ws) {
        try {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
        } catch {
          // ignore
        }
        try {
          ws.close();
        } catch {
          // ignore
        }
      }

      const pc = this.pc;
      this.pc = null;
      if (pc) {
        try {
          await pc.close?.();
        } catch (err) {
          this.log(`[welink] peer connection close failed: ${err?.message || err}`);
        }
      }
    })();
    return this.teardownPromise;
  }
}

export { DEFAULT_HANDSHAKE_TIMEOUT_MS, DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_CLOSE_GRACE_MS };
