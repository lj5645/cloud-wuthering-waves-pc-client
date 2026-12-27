import { test } from "node:test";
import assert from "node:assert/strict";
import { EXIT_BYTES, HEARTBEAT_BYTES, WELINK } from "../src/constants.mjs";
import { decodeSimpleCmd, encodeSimpleCmd } from "../src/protocol.mjs";
import {
  WelinkClient,
  parseDispatchMsg,
  parseGsAddress,
  resolveGsIp,
  resolveGsPort,
} from "../src/welink-client.mjs";

class FakeEvent {
  constructor() {
    this.subscribers = [];
  }
  subscribe(fn) {
    this.subscribers.push(fn);
    return () => {
      const index = this.subscribers.indexOf(fn);
      if (index >= 0) this.subscribers.splice(index, 1);
    };
  }
  execute(...args) {
    for (const fn of [...this.subscribers]) fn(...args);
  }
}

class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.readyState = "connecting";
    this.sent = [];
    this.closed = false;
    this.stateChange = new FakeEvent();
    this.stateChanged = new FakeEvent();
    this.onMessage = new FakeEvent();
  }
  send(data) {
    if (this.readyState !== "open") throw new Error("DataChannel is not open");
    if (typeof data === "string") this.sent.push(Buffer.from(data, "utf8"));
    else this.sent.push(Buffer.from(data));
  }
  close() {
    this.closed = true;
    this.readyState = "closed";
  }
  open() {
    this.readyState = "open";
    this.stateChanged.execute("open");
  }
}

const FAKE_OFFER_SDP = [
  "v=0",
  "o=- 1 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0 1 2",
  "m=video 9 UDP/TLS/RTP/SAVPF 102",
  "a=mid:0",
  "a=rtpmap:102 H264/90000",
  "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111",
  "a=mid:1",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "a=mid:2",
  "",
].join("\r\n");

const FAKE_ANSWER_SDP = [
  "v=0",
  "o=- 3 4 IN IP4 10.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0 1 2",
  "m=video 9 UDP/TLS/RTP/SAVPF 102",
  "c=IN IP4 10.0.0.1",
  "a=mid:0",
  "a=candidate:1 1 udp 2122260223 10.0.0.1 5000 typ host generation 0 ufrag abc",
  "a=rtpmap:102 H264/90000",
  "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111",
  "c=IN IP4 10.0.0.1",
  "a=mid:1",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "a=mid:2",
  "",
].join("\r\n");

function makeFakePc({ remoteError = null } = {}) {
  const dc = new FakeDataChannel("welink");
  return {
    dc,
    onTrack: new FakeEvent(),
    onIceCandidate: new FakeEvent(),
    onIceCandidateError: new FakeEvent(),
    connectionStateChange: new FakeEvent(),
    iceConnectionStateChange: new FakeEvent(),
    localDescription: null,
    appliedLocal: null,
    remoteDescription: null,
    transceivers: [],
    dcLabel: null,
    closed: false,
    async createOffer() {
      return { type: "offer", sdp: FAKE_OFFER_SDP };
    },
    async setLocalDescription(desc) {
      this.appliedLocal = { type: desc.type, sdp: desc.sdp };
      this.localDescription = { type: desc.type, sdp: desc.sdp };
    },
    async setRemoteDescription(desc) {
      if (remoteError) throw new Error(remoteError);
      this.remoteDescription = { type: desc.type, sdp: desc.sdp };
    },
    createDataChannel(label) {
      this.dcLabel = label;
      return dc;
    },
    addTransceiver(kind, options) {
      this.transceivers.push({ kind, options });
    },
    async close() {
      this.closed = true;
    },
  };
}

class FakeWebSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    FakeWebSocket.instances.push(this);
  }
  send(data) {
    this.sent.push(String(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  message(payload) {
    this.onmessage?.({ data: typeof payload === "string" ? payload : JSON.stringify(payload) });
  }
  error(message) {
    this.onerror?.({ message });
  }
  serverClose(code, reason) {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: false });
  }
}
FakeWebSocket.instances = [];

async function waitFor(condition, timeoutMs = 3000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const SDK_DATA = {
  auth: "auth-opaque",
  packedData: "packed/data+value==",
  verify: "verify-opaque",
  userId: "user-1",
  gsmToken: "gsm-token-1",
  playerId: "player-1",
  playerRole: "2",
  gsIp: "10.1.1.1",
  webRtcPort: "9000",
  gsVer: "4.2.0",
  schemeType: "x86",
};

function noFetch() {
  return async () => {
    throw new Error("fetch should not be called for a direct gsIp");
  };
}

function decodedFrames(dc) {
  const frames = [];
  for (const buf of dc.sent) {
    if (buf.toString("utf8") === "READY") {
      frames.push({ cmd: "READY" });
      continue;
    }
    if (buf.equals(Buffer.from(HEARTBEAT_BYTES))) {
      frames.push({ cmd: "HEARTBEAT" });
      continue;
    }
    if (buf.equals(Buffer.from(EXIT_BYTES))) {
      frames.push({ cmd: "EXIT" });
      continue;
    }
    frames.push(decodeSimpleCmd(buf));
  }
  return frames;
}

test("parseDispatchMsg accepts objects and JSON strings and requires auth/packedData/verify", () => {
  const obj = { auth: "a", packedData: "p", verify: "v", extra: 1 };
  assert.equal(parseDispatchMsg(obj), obj);
  assert.deepEqual(parseDispatchMsg(JSON.stringify(obj)), obj);
  assert.deepEqual(parseDispatchMsg(JSON.stringify(JSON.stringify(obj))), obj);
  assert.throws(() => parseDispatchMsg(""), /dispatchMsg is empty/);
  assert.throws(() => parseDispatchMsg("{bad"), /invalid dispatchMsg JSON/);
  assert.throws(() => parseDispatchMsg("[]"), /must be an object/);
  assert.throws(() => parseDispatchMsg(null), /must be an object/);
  assert.throws(
    () => parseDispatchMsg({ auth: "a" }),
    /INIT_PARAM_NOT_EXIST: dispatchMsg missing packedData, verify/,
  );
  assert.throws(() => parseDispatchMsg({ auth: "a", packedData: "p", verify: "" }), /missing verify/);
});

test("resolveGsPort mirrors schemeType/gsVer rules", () => {
  assert.equal(resolveGsPort({ webRtcPort: 8000 }), "8000");
  assert.equal(resolveGsPort({ webRtcPort: "8000", gsVer: "4.2", schemeType: "x86" }), "8000");
  assert.equal(resolveGsPort({ webRtcPort: "8000", gsVer: "5.0.1", gsPort: "9000" }), "9000");
  assert.equal(resolveGsPort({ gsVer: "5", gsPort: 9000 }), "9000");
  assert.equal(resolveGsPort({ gsVer: "4.9", schemeType: "arm_ks", webRtcPort: "80" }), "80");
  assert.throws(
    () => resolveGsPort({ gsVer: "4.9", schemeType: "x86" }),
    /missing webRtcPort\/gsPort/,
  );
  assert.throws(() => resolveGsPort({ gsVer: "5.0", webRtcPort: "8000" }), /missing gsPort/);
  assert.throws(() => resolveGsPort({ gsVer: "4.2", schemeType: "arm_ks" }), /invalid GS port/);
  assert.throws(() => resolveGsPort({ webRtcPort: "abc" }), /invalid GS port/);
  assert.throws(() => resolveGsPort({ webRtcPort: 70000 }), /invalid GS port/);
});

test("parseGsAddress distinguishes direct IPs from single-line JSON lists", () => {
  assert.deepEqual(parseGsAddress({ gsIp: " 1.2.3.4 " }), {
    isSingleLineModel: false,
    gsIpList: [],
    directIp: "1.2.3.4",
  });
  const listJson = JSON.stringify([
    { type: 1, lineIp: "5.6.7.8" },
    { type: 2, lineIp: "9.9.9.9" },
    { type: 3 },
  ]);
  const parsed = parseGsAddress({ gsIp: listJson });
  assert.equal(parsed.isSingleLineModel, true);
  assert.equal(parsed.directIp, null);
  assert.deepEqual(parsed.gsIpList, [
    { type: 1, lineIp: "5.6.7.8" },
    { type: 2, lineIp: "9.9.9.9" },
  ]);
  assert.throws(() => parseGsAddress({}), /missing gsIp/);
  assert.throws(() => parseGsAddress({ gsIp: "has type but not json" }), /invalid gsIp list JSON/);
  assert.throws(
    () => parseGsAddress({ gsIp: JSON.stringify([{ type: 1 }]) }),
    /no lineIp entries/,
  );
});

test("resolveGsIp uses direct IP, overseas first line, ISP match and fallbacks", async () => {
  const direct = await resolveGsIp({ gsIp: "1.2.3.4" });
  assert.equal(direct.ip, "1.2.3.4");
  assert.equal(direct.source, "direct");

  const list = JSON.stringify([
    { type: 1, lineIp: "5.6.7.8" },
    { type: 2, lineIp: "9.9.9.9" },
  ]);
  const sdkData = { gsIp: list };

  const overseas = await resolveGsIp(sdkData, { isOverseas: true, fetchImpl: noFetch() });
  assert.equal(overseas.ip, "5.6.7.8");
  assert.equal(overseas.source, "first-line");
  assert.equal(overseas.isp, null);

  const calls = [];
  const matchFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ code: 200, data: { type: 2 } }) };
  };
  const matched = await resolveGsIp(sdkData, {
    fetchImpl: matchFetch,
    ispUrl: "https://isp.example/",
    tenantKey: "tenant-1",
  });
  assert.equal(matched.ip, "9.9.9.9");
  assert.equal(matched.source, "isp-match");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://isp.example/sdk_api/web/getIsp");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers, undefined);
  assert.ok(calls[0].init.body instanceof FormData);
  assert.equal(calls[0].init.body.get("tenantKey"), "tenant-1");
  assert.match(calls[0].init.body.get("requestId"), /^[0-9a-f-]{36}$/);

  const noMatch = await resolveGsIp(sdkData, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ code: 200, data: { type: 99 } }) }),
  });
  assert.equal(noMatch.ip, "5.6.7.8");
  assert.equal(noMatch.source, "isp-no-match-first-line");

  const badCode = await resolveGsIp(sdkData, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ code: 500, data: null }) }),
  });
  assert.equal(badCode.ip, "5.6.7.8");
  assert.equal(badCode.source, "isp-bad-code-first-line");

  const badHttp = await resolveGsIp(sdkData, {
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}) }),
  });
  assert.equal(badHttp.source, "isp-error-first-line");
  assert.match(badHttp.error, /ISP HTTP 502/);

  const thrown = await resolveGsIp(sdkData, {
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(thrown.ip, "5.6.7.8");
  assert.equal(thrown.source, "isp-error-first-line");
  assert.equal(thrown.error, "network down");
});

test("WelinkClient runs the full proxy signaling and data channel command flow", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const clientLogs = [];
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    width: 1600,
    height: 900,
    codecType: 18,
    logger: (line) => clientLogs.push(String(line)),
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    readyIntervalMs: 15,
    heartbeatIntervalMs: 15,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
    closeGraceMs: 0,
  });
  const events = [];
  for (const name of [
    "offer_created",
    "answer_applied",
    "packed_data_sent",
    "business_data",
    "progress",
    "heartbeat_ack",
    "server_exit",
    "restart",
    "datachannel_open",
    "datachannel_closed",
    "closing",
    "closed",
    "connected",
    "protocol_error",
    "signal_closed",
    "signal_message",
  ]) {
    client.on(name, (payload) => events.push({ name, payload }));
  }

  const connectPromise = client.connect();
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  assert.equal(ws.url, `${WELINK.signalDomain}${WELINK.signalingPath}`);
  assert.equal(pc.dcLabel, "welink");
  assert.deepEqual(pc.transceivers, [
    { kind: "video", options: { direction: "sendrecv" } },
    { kind: "audio", options: { direction: "sendrecv" } },
  ]);

  ws.open();
  assert.deepEqual(JSON.parse(ws.sent[0]), { gsUrl: "ws://10.1.1.1:9000" });

  ws.message({ code: 0, message: "connected to gs 10.1.1.1:9000" });
  const offerMsg = JSON.parse(ws.sent[1]);
  assert.equal(offerMsg.type, "offer");
  assert.ok(offerMsg.sdp.includes("a=fmtp:111 minptime=10;useinbandfec=1;stereo=1"));
  assert.equal(
    JSON.parse(ws.sent[1]).sdp.length,
    offerMsg.sdp.length,
  );

  // Duplicate "connected to gs" must not resend the offer.
  ws.message({ code: 0, message: "connected to gs again" });
  assert.equal(ws.sent.length, 2);

  ws.message({ code: 0, answer: { type: "answer", sdp: FAKE_ANSWER_SDP } });
  const conn = await connectPromise;
  assert.equal(conn.ip, "10.1.1.1");
  assert.equal(conn.port, "9000");
  assert.equal(conn.source, "direct");
  assert.equal(conn.munged, true);
  assert.equal(client.state, "negotiated");
  assert.equal(client.answerApplied, true);
  assert.ok(pc.remoteDescription.sdp.includes("a=candidate:1 1 udp 2122260223 10.1.1.1 9000 typ host"));
  assert.ok(!pc.remoteDescription.sdp.includes("a=candidate:1 1 udp 2122260223 10.0.0.1 5000"));
  assert.ok(pc.remoteDescription.sdp.includes("c=IN IP4 10.0.0.1"));
  assert.ok(pc.remoteDescription.sdp.includes("a=rtpmap:111 opus/48000/2"));
  assert.equal(pc.remoteDescription.type, "answer");
  assert.ok(events.some((e) => e.name === "offer_created"));
  assert.ok(events.some((e) => e.name === "answer_applied"));
  assert.equal(client.stats.offerSent, 1);
  assert.equal(client.stats.answersReceived, 1);
  assert.equal(client.stats.answerApplied, true);
  assert.equal(client.stats.answerBytes, client.answerSdp.length);
  assert.ok(client.stats.signalMessages >= 3);
  assert.ok(clientLogs.some((line) => line.includes("GS 云端游戏服务器 · 直连线路")));
  assert.ok(clientLogs.some((line) => line.includes("registering gsUrl")));
  for (const line of clientLogs) {
    assert.ok(!/10\.1\.1\.1|\b9000\b/.test(line), "welink logs must hide the internal server address");
  }
  assert.equal(events.filter((e) => e.name === "signal_message").length, 3);

  // READY is skipped until the data channel opens.
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(pc.dc.sent.length, 0);
  assert.equal(client.stats.readySent, 0);

  pc.dc.open();
  assert.equal(client.dcOpened, true);
  assert.ok(events.some((e) => e.name === "datachannel_open"));
  await waitFor(() => client.stats.heartbeatsSent >= 1 && client.stats.readySent >= 1, 2000);
  const openFrames = decodedFrames(pc.dc);
  assert.ok(openFrames.some((f) => f.cmd === "READY"));
  assert.ok(openFrames.some((f) => f.cmd === "HEARTBEAT"));

  // protoVersion -> PackedData (once)
  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "protoVersion" }));
  assert.equal(client.stats.packedDataSent, 1);
  assert.equal(client.stats.protoVersionCount, 1);
  const packed = decodedFrames(pc.dc).find((f) => f.cmd === "PackedData");
  assert.ok(packed);
  const sdpInfo = JSON.parse(packed.arg);
  assert.equal(sdpInfo.local.screen_width, 1600);
  assert.equal(sdpInfo.local.screen_height, 900);
  assert.equal(sdpInfo.local.decode, 18);
  assert.equal(sdpInfo.user.u, "user-1");
  assert.equal(sdpInfo.user.t, "gsm-token-1");
  assert.equal(sdpInfo.user.p, "player-1");
  assert.equal(sdpInfo.user.r, 2);
  assert.deepEqual(packed.data, Buffer.from(encodeURI(SDK_DATA.packedData), "utf8"));
  assert.ok(events.some((e) => e.name === "packed_data_sent"));

  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "protoVersion" }));
  assert.equal(client.stats.protoVersionCount, 2);
  assert.equal(client.stats.packedDataSent, 1);

  // Business data -> BusinessDataConfirm
  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "来自游戏的数据", arg: "biz-9" }));
  assert.equal(client.stats.confirmRequests, 1);
  assert.equal(client.stats.businessConfirmSent, 1);
  const confirm = decodedFrames(pc.dc).find((f) => f.cmd === "BusinessDataConfirm");
  assert.equal(confirm.arg, "biz-9");
  const businessEvent = events.find((e) => e.name === "business_data");
  assert.deepEqual(businessEvent.payload, { arg: "biz-9" });

  // Progress / heartbeat ack / restart / server exit
  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "启动进度", arg: "游戏开始" }));
  const progressEvent = events.find((e) => e.name === "progress");
  assert.equal(progressEvent.payload.stage, "started");
  assert.equal(client.progress.length, 1);

  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "回测延时", arg: "88" }));
  assert.equal(client.stats.heartbeatAcks, 1);
  assert.equal(typeof client.lastHeartbeatAck, "number");

  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "GameRestartV2", arg: "1", arg1: "kick" }));
  const restartEvent = events.find((e) => e.name === "restart");
  assert.equal(restartEvent.payload.code, 1);
  assert.equal(restartEvent.payload.message, "kick");
  assert.equal(restartEvent.payload.cmd, "GameRestartV2");

  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "GameExitV2", arg: "3", arg1: "bye" }));
  const exitEvent = events.find((e) => e.name === "server_exit");
  assert.equal(exitEvent.payload.code, 3);
  assert.equal(exitEvent.payload.message, "bye");
  assert.equal(exitEvent.payload.cmd, "GameExitV2");
  assert.equal(client.stats.serverCommands, 7);

  // Undecodable frame increments decodeErrors
  pc.dc.onMessage.execute(Buffer.from([0x0b]));
  assert.equal(client.stats.decodeErrors, 1);
  assert.ok(events.some((e) => e.name === "protocol_error"));

  // RTP receive: media + retransmission forwarded; padding/unknown dropped
  const rtpEvents = [];
  client.on("rtp", (evt) => rtpEvents.push(evt));
  const track = { kind: "video", onReceiveRtp: new FakeEvent() };
  pc.onTrack.execute(track);
  const fakePacket = (buf, header) => ({
    header,
    serialize: () => buf,
  });
  const header = { payloadType: 102, sequenceNumber: 7, timestamp: 1234, ssrc: 99 };
  const rtpBuf = Buffer.from([0x80, 0x60, 0x00, 0x01, 0x02, 0x03]);
  track.onReceiveRtp.execute(fakePacket(rtpBuf, header), null, { type: "media" });
  track.onReceiveRtp.execute(fakePacket(Buffer.from([0]), header), null, { type: "padding" });
  track.onReceiveRtp.execute(fakePacket(Buffer.from([0]), header), null, { type: "unknownPayload" });
  track.onReceiveRtp.execute(fakePacket(rtpBuf, header), null, { type: "retransmission" });
  assert.equal(rtpEvents.length, 2);
  assert.equal(rtpEvents[0].kind, "video");
  assert.equal(rtpEvents[0].payloadType, 102);
  assert.equal(rtpEvents[0].sequenceNumber, 7);
  assert.equal(rtpEvents[0].ssrc, 99);
  assert.deepEqual(rtpEvents[0].packet, rtpBuf);
  assert.equal(client.stats.rtp.video.packets, 2);
  assert.equal(client.stats.rtp.video.bytes, rtpBuf.length * 2);
  assert.equal(client.stats.dropped.padding, 1);
  assert.equal(client.stats.dropped.unknownPayload, 1);

  // close sends EXIT_BYTES and tears everything down
  await client.close({ sendExit: true, graceMs: 0 });
  assert.equal(client.state, "closed");
  assert.equal(client.stats.exitSent, 1);
  assert.ok(decodedFrames(pc.dc).some((f) => f.cmd === "EXIT"));
  assert.equal(pc.dc.closed, true);
  assert.equal(ws.closed, true);
  assert.equal(pc.closed, true);
  assert.ok(events.some((e) => e.name === "closed"));

  const snapshot = { ready: client.stats.readySent, heartbeat: client.stats.heartbeatsSent };
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(client.stats.readySent, snapshot.ready);
  assert.equal(client.stats.heartbeatsSent, snapshot.heartbeat);
  const again = await client.close();
  assert.equal(client.stats.exitSent, 1);
  assert.equal(again, undefined);
});

test("WelinkClient connect fails when signaling closes before the answer", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
  });
  const events = [];
  client.on("signal_closed", (info) => events.push(info));
  client.on("server_error", (info) => events.push(info));

  const pending = client.connect().catch((err) => err);
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  ws.message({ code: 0, message: "connected to gs" });
  ws.serverClose(1006, "gone");

  const err = await pending;
  assert.ok(err instanceof Error);
  assert.match(err.message, /SERVER_CONNECT_FAILED: signaling websocket closed before answer/);
  assert.equal(client.state, "failed");
  assert.equal(client.lastError, err);
  assert.equal(ws.closed, true);
  assert.equal(pc.closed, true);
  assert.ok(events.some((e) => e.code === 1006 && e.reason === "gone"));
  assert.ok(events.some((e) => e.code === "SERVER_CONNECT_FAILED"));
});

test("WelinkClient connect fails on signaling websocket error and SRD failure", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
  });
  const signalErrors = [];
  client.on("signal_error", (info) => signalErrors.push(info));
  const pending = client.connect().catch((err) => err);
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  ws.error("boom");
  const err = await pending;
  assert.match(err.message, /SERVER_CONNECT_FAILED: signaling websocket error: boom/);
  assert.deepEqual(signalErrors, [{ message: "boom" }]);
  assert.equal(client.state, "failed");

  FakeWebSocket.instances = [];
  const badPc = makeFakePc({ remoteError: "bad sdp" });
  const srdClient = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => badPc,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
  });
  const srdPending = srdClient.connect().catch((e) => e);
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const srdWs = FakeWebSocket.instances[0];
  srdWs.open();
  srdWs.message({ code: 0, message: "connected to gs" });
  srdWs.message({ code: 0, answer: { type: "answer", sdp: FAKE_ANSWER_SDP } });
  const srdErr = await srdPending;
  assert.match(srdErr.message, /SERVER_CONNECT_FAILED: setRemoteDescription failed: bad sdp/);
  assert.equal(srdClient.answerApplied, false);
  assert.equal(srdClient.stats.answerApplied, false);
  assert.equal(srdClient.state, "failed");
  assert.equal(badPc.closed, true);
  assert.equal(badPc.remoteDescription, null);
});

test("WelinkClient handshake timeout rejects and cleans up", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 25,
    connectTimeoutMs: 5000,
  });
  const timeouts = [];
  client.on("timeout", (info) => timeouts.push(info));
  const err = await client.connect().catch((e) => e);
  assert.match(err.message, /handshake timeout after 25ms/);
  assert.deepEqual(timeouts, [{ stage: "handshake" }]);
  assert.equal(client.stats.timeouts, 1);
  assert.equal(client.state, "failed");
  assert.equal(FakeWebSocket.instances[0].closed, true);
  assert.equal(pc.closed, true);
});

test("WelinkClient resolves the single-line ISP address before signaling", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const list = JSON.stringify([
    { type: 1, lineIp: "5.6.7.8" },
    { type: 2, lineIp: "9.9.9.9" },
  ]);
  const fetchImpl = async (url, init) => {
    assert.equal(url, `${WELINK.ispUrl}/sdk_api/web/getIsp`);
    assert.equal(init.body.get("tenantKey"), WELINK.ispTenantKey);
    return { ok: true, json: async () => ({ code: 200, data: { type: 2 } }) };
  };
  const client = new WelinkClient({
    sdkData: { ...SDK_DATA, gsIp: list, webRtcPort: "7001" },
    logger: () => {},
    fetchImpl,
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
  });
  const pending = client.connect();
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  assert.deepEqual(JSON.parse(ws.sent[0]), { gsUrl: "ws://9.9.9.9:7001" });
  ws.message({ code: 0, message: "connected to gs" });
  ws.message({ code: 0, answer: { type: "answer", sdp: FAKE_ANSWER_SDP } });
  const conn = await pending;
  assert.equal(conn.ip, "9.9.9.9");
  assert.equal(conn.port, "7001");
  assert.equal(conn.source, "isp-match");
  assert.ok(pc.remoteDescription.sdp.includes("9.9.9.9 7001 typ host"));
  await client.close({ sendExit: false, graceMs: 0 });
});

test("WelinkClient connect rejects when closed during the handshake", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 5000,
    connectTimeoutMs: 5000,
  });
  const pending = client.connect().catch((e) => e);
  await waitFor(() => FakeWebSocket.instances.length === 1);
  await client.close({ sendExit: false, graceMs: 0 });
  const err = await pending;
  assert.match(err.message, /WelinkClient closed during handshake/);
  assert.equal(client.closed, true);
  assert.equal(client.state, "closed");
  assert.equal(pc.closed, true);
});

test("WelinkClient connect timeout rejects a pending handshake and cleans up", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    handshakeTimeoutMs: 5000,
    connectTimeoutMs: 25,
  });
  const timeouts = [];
  client.on("timeout", (info) => timeouts.push(info));
  const pending = client.connect().catch((e) => e);
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  const err = await pending;
  assert.ok(err instanceof Error);
  assert.match(err.message, /connection timeout after 25ms/);
  assert.deepEqual(timeouts, [{ stage: "connect" }]);
  assert.equal(client.stats.timeouts, 1);
  assert.equal(client.state, "failed");
  assert.equal(ws.closed, true);
  assert.equal(pc.closed, true);
});

test("WelinkClient keeps unsent queued commands in order when a flush send fails", async () => {
  FakeWebSocket.instances = [];
  const pc = makeFakePc();
  const client = new WelinkClient({
    sdkData: SDK_DATA,
    logger: () => {},
    fetchImpl: noFetch(),
    WebSocketImpl: FakeWebSocket,
    createPeerImpl: () => pc,
    readyIntervalMs: 60000,
    heartbeatIntervalMs: 60000,
    handshakeTimeoutMs: 2000,
    connectTimeoutMs: 2000,
  });
  const sendErrors = [];
  client.on("send_error", (info) => sendErrors.push(info));
  const connectPromise = client.connect();
  await waitFor(() => FakeWebSocket.instances.length === 1);
  const ws = FakeWebSocket.instances[0];
  ws.open();
  ws.message({ code: 0, message: "connected to gs" });
  ws.message({ code: 0, answer: { type: "answer", sdp: FAKE_ANSWER_SDP } });
  await connectPromise;

  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "来自游戏的数据", arg: "biz-a" }));
  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "来自游戏的数据", arg: "biz-b" }));
  pc.dc.onMessage.execute(encodeSimpleCmd({ cmd: "来自游戏的数据", arg: "biz-c" }));
  assert.equal(client.pendingCommands.length, 3);

  let sendCalls = 0;
  pc.dc.send = function send(data) {
    if (this.readyState !== "open") throw new Error("DataChannel is not open");
    sendCalls += 1;
    if (sendCalls === 2) throw new Error("simulated send failure");
    this.sent.push(Buffer.from(data));
  };
  pc.dc.open();

  assert.equal(sendCalls, 2);
  assert.equal(client.stats.businessConfirmSent, 1);
  assert.equal(client.stats.errors, 1);
  assert.deepEqual(sendErrors.map((e) => e.message), ["simulated send failure"]);
  assert.deepEqual(
    client.pendingCommands.map((item) => decodeSimpleCmd(Buffer.from(item.payload)).arg),
    ["biz-b", "biz-c"],
  );
  await client.close({ sendExit: false, graceMs: 0 });
});
