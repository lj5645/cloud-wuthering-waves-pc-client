import test from "node:test";
import assert from "node:assert/strict";

import {
  appendCandidatesToFirstMediaBrowser,
  buildAuthCmdBytes,
  buildAuthV2CmdBytes,
  buildAutoBitrateAdjustCmdBytes,
  buildBusinessDataConfirmCmdBytes,
  buildChannelTypeCmdBytes,
  buildDataToGameWithKeyCmdBytes,
  buildGamepadDeviceChangePayload,
  buildGameLoginInfo,
  buildInterceptAppCmdBytes,
  buildLocalImCmdBytes,
  buildPackedDataCmdBytes,
  buildPreLaunchLoginPayload,
  buildResetVideoBitrateCmdBytes,
  buildRestartGameCmdBytes,
  buildSdpInfoBrowser,
  buildSetCursorModeCmdBytes,
  buildSetFpsCmdBytes,
  buildSdkHeartbeatCmdBytes,
  buildSetGameResolutionCmdBytes,
  classifyRawGameData,
  computeGameDpi,
  computePhysicalResolution,
  decodeSimpleCmdBytes,
  detectGamePlatformFormat,
  detectOsFromUserAgent,
  encodeSimpleCmdBytes,
  interpretServerCommand,
  isInternalRawGameDataKind,
  isTransProtoBuffer,
  mungeOfferForBrowser,
  parseBusinessDataPayload,
  parseCursorIcon,
  parseGameMessageJson,
  prepareOfferSdps,
  rewriteAnswerCandidatesBrowser,
  safeGameMessageName,
  stripH265FromOffer,
  utf8Decode,
  utf8Encode,
} from "../src/browser-protocol.mjs";
import { WELINK } from "../src/constants.mjs";

const CRLF = "\r\n";

function sdp(lines) {
  return lines.join(CRLF) + CRLF;
}

const BASE_OFFER = sdp([
  "v=0",
  "o=- 1 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "m=video 9 UDP/TLS/RTP/SAVPF 96 102",
  "c=IN IP4 0.0.0.0",
  "a=mid:0",
  "a=extmap:1 urn:ietf:params:rtp-hdrext:sdes:mid",
  "a=rtpmap:96 VP8/90000",
  "a=rtpmap:102 H264/90000",
  "a=ssrc-group:FID 111 222",
  "a=msid:- stream1",
  "a=ssrc:111 cname:abc",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111 47",
  "c=IN IP4 0.0.0.0",
  "a=mid:1",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "a=rtpmap:47 ulpfec/90000",
]);

test("SimpleCmd round-trips string and binary fields", () => {
  const data = Uint8Array.from([0, 1, 2, 255, 128]);
  const bytes = encodeSimpleCmdBytes({
    cmd: "业务命令",
    arg: "arg-1",
    data,
    arg1: "a1",
    arg2: "a2",
  });
  const decoded = decodeSimpleCmdBytes(bytes);
  assert.equal(decoded.cmd, "业务命令");
  assert.equal(decoded.arg, "arg-1");
  assert.deepEqual(Array.from(decoded.data), Array.from(data));
  assert.equal(decoded.arg1, "a1");
  assert.equal(decoded.arg2, "a2");
});

test("decodeSimpleCmdBytes rejects malformed input", () => {
  assert.throws(() => decodeSimpleCmdBytes(null), /empty input/);
  assert.throws(() => decodeSimpleCmdBytes(Uint8Array.from([0x0a, 0x05, 0x41])), /truncated/);
  assert.throws(() => decodeSimpleCmdBytes(Uint8Array.from([0x1f])), /wire type/);
});

test("buildPackedDataCmdBytes uses encodeURI(packedData) as field data", () => {
  const packedData = '{"token":"a b+中/="}';
  const sdpInfo = { local: { screen_width: 1920 }, user: { u: "u1" } };
  const decoded = decodeSimpleCmdBytes(buildPackedDataCmdBytes(packedData, sdpInfo));
  assert.equal(decoded.cmd, "PackedData");
  assert.deepEqual(JSON.parse(decoded.arg), sdpInfo);
  assert.equal(utf8Decode(decoded.data), encodeURI(packedData));
  assert.notEqual(utf8Decode(decoded.data), packedData);
  assert.ok(utf8Decode(decoded.data).includes("%E4%B8%AD"));
});

test("buildPackedDataCmdBytes accepts a pre-serialized sdpInfo string", () => {
  const decoded = decodeSimpleCmdBytes(buildPackedDataCmdBytes("abc", '{"x":1}'));
  assert.equal(decoded.arg, '{"x":1}');
  assert.equal(utf8Decode(decoded.data), "abc");
});

test("buildBusinessDataConfirmCmdBytes encodes BusinessDataConfirm", () => {
  const decoded = decodeSimpleCmdBytes(buildBusinessDataConfirmCmdBytes("req-9"));
  assert.equal(decoded.cmd, "BusinessDataConfirm");
  assert.equal(decoded.arg, "req-9");
  assert.equal(decoded.data.length, 0);
});

test("official handshake helper commands match the web SDK wire shape", () => {
  const localIm = decodeSimpleCmdBytes(buildLocalImCmdBytes());
  assert.equal(localIm.cmd, "LocalIm");
  assert.equal(localIm.arg, "1");
  assert.equal(localIm.data.length, 0);

  const channelType = decodeSimpleCmdBytes(buildChannelTypeCmdBytes());
  assert.equal(channelType.cmd, "ChannelType");
  assert.equal(channelType.arg, "主通道");
  assert.equal(utf8Decode(channelType.data), "501500001");
  assert.equal(channelType.arg1, "0");
  assert.equal(channelType.arg2, "23");
  assert.equal(buildChannelTypeCmdBytes().length, 42);
  assert.deepEqual(Array.from(buildChannelTypeCmdBytes()), [
    10, 11, 67, 104, 97, 110, 110, 101, 108, 84, 121, 112, 101,
    18, 9, 228, 184, 187, 233, 128, 154, 233, 129, 147,
    26, 9, 53, 48, 49, 53, 48, 48, 48, 48, 49,
    34, 1, 48,
    42, 2, 50, 51,
  ]);
  const first = buildChannelTypeCmdBytes();
  first[0] = 0;
  assert.equal(buildChannelTypeCmdBytes()[0], 10);

  const intercept = decodeSimpleCmdBytes(buildInterceptAppCmdBytes());
  assert.equal(intercept.cmd, "intercept_app");
  assert.deepEqual(JSON.parse(intercept.arg), {
    transFile: true,
    transJson: true,
    transTxt: false,
  });
  assert.equal(intercept.data.length, 0);
});

test("mungeOfferForBrowser adds opus stereo and full FEC/extmap/rrtr/FEC-FR when supported", () => {
  const randomValues = [111, 555];
  const randomInt = () => randomValues.shift();
  const out = mungeOfferForBrowser(BASE_OFFER, { arm: false, supportsFec: true, randomInt });
  assert.ok(out.includes("a=fmtp:111 minptime=10;useinbandfec=1;stereo=1"));
  assert.ok(out.includes("a=extmap:133 http://www.webrtc.org/experiments/rtp-hdrext/generic-frame-descriptor-00"));
  assert.ok(out.indexOf("a=extmap:133") < out.indexOf("a=extmap:1 "));
  assert.ok(out.includes("a=rtcp-fb:102 rrtr"));
  assert.ok(out.includes("a=rtpmap:47 flexfec-03/90000"));
  assert.ok(out.includes("a=rtcp-fb:47 goog-remb"));
  assert.ok(out.includes("a=rtcp-fb:47 transport-cc"));
  assert.ok(out.includes("a=fmtp:47 repair-window=10000000"));
  // The first random value collided with an existing FID ssrc and was retried.
  assert.ok(out.includes("a=ssrc-group:FEC-FR 111 555"));
  assert.ok(out.includes("a=ssrc:555 cname:abc"));
  assert.ok(out.includes("a=ssrc:555 msid:- stream1"));
  assert.ok(out.indexOf("a=ssrc:555 msid:- stream1") < out.indexOf("m=audio"));
});

test("mungeOfferForBrowser skips FEC munging for ARM or without FEC support", () => {
  for (const options of [
    { arm: true, supportsFec: true },
    { arm: false, supportsFec: false },
  ]) {
    const out = mungeOfferForBrowser(BASE_OFFER, { ...options, randomInt: () => 555 });
    assert.ok(out.includes(";stereo=1"));
    assert.ok(!out.includes("extmap:133"));
    assert.ok(!out.includes("flexfec"));
    assert.ok(!out.includes("FEC-FR"));
    assert.ok(!out.includes("rrtr"));
    assert.ok(!out.includes("a=ssrc:555"));
  }
});

test("mungeOfferForBrowser returns original SDP when required lines are missing", () => {
  const noOpus = sdp(["v=0", "m=video 9 UDP/TLS/RTP/SAVPF 102", "a=rtpmap:102 H264/90000"]);
  assert.equal(mungeOfferForBrowser(noOpus, { randomInt: () => 1 }), noOpus);
  const noUlpfec = sdp([
    "m=video 9 UDP/TLS/RTP/SAVPF 96",
    "a=extmap:1 urn:x",
    "a=rtpmap:96 VP8/90000",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10",
  ]);
  const out = mungeOfferForBrowser(noUlpfec, { randomInt: () => 1 });
  assert.ok(out.includes(";stereo=1"));
  assert.ok(!out.includes("flexfec"));
});

test("stripH265FromOffer removes H265 and associated payload lines", () => {
  const offer = sdp([
    "v=0",
    "m=video 9 UDP/TLS/RTP/SAVPF 96 102 103 104",
    "a=rtpmap:96 VP8/90000",
    "a=rtpmap:102 H264/90000",
    "a=rtcp-fb:102 nack",
    "a=rtpmap:103 H265/90000",
    "a=rtcp-fb:103 nack",
    "a=fmtp:103 profile-id=1",
    "a=rtpmap:104 rtx/90000",
    "a=fmtp:104 apt=103",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=rtpmap:111 opus/48000/2",
  ]);
  const out = stripH265FromOffer(offer);
  assert.ok(!out.includes("H265"));
  assert.ok(!out.includes("a=rtpmap:103"));
  assert.ok(!out.includes("a=rtpmap:104"));
  assert.ok(!out.includes("a=fmtp:103"));
  assert.ok(!out.includes("a=rtcp-fb:103"));
  assert.ok(!out.includes("a=fmtp:104"));
  assert.ok(out.includes("a=rtpmap:102 H264/90000"));
  assert.ok(out.includes("a=rtcp-fb:102 nack"));
  assert.ok(out.includes("a=rtpmap:111 opus/48000/2"));
});

test("stripH265FromOffer returns SDP unchanged when there is no H265", () => {
  const noH265 = sdp(["m=video 9 UDP/TLS/RTP/SAVPF 102", "a=rtpmap:102 H264/90000"]);
  assert.equal(stripH265FromOffer(noH265), noH265);
});

test("prepareOfferSdps strips H265 only from sendSdp for codecType 18", () => {
  const offer = sdp([
    "m=video 9 UDP/TLS/RTP/SAVPF 96 102 103",
    "a=extmap:1 urn:x",
    "a=rtpmap:96 VP8/90000",
    "a=rtpmap:102 H264/90000",
    "a=rtpmap:103 H265/90000",
    "a=ssrc-group:FID 111 222",
    "a=msid:- stream1",
    "a=ssrc:111 cname:abc",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10",
  ]);
  const prepared = prepareOfferSdps(offer, {
    arm: true,
    supportsFec: false,
    codecType: 18,
    randomInt: () => 999,
  });
  assert.equal(prepared.stripped, true);
  assert.equal(prepared.munged, true);
  assert.ok(prepared.localSdp.includes("H265/90000"));
  assert.ok(prepared.localSdp.includes(";stereo=1"));
  assert.ok(!prepared.sendSdp.includes("H265"));
  assert.ok(prepared.sendSdp.includes("H264/90000"));

  const noStrip = prepareOfferSdps(offer, {
    arm: true,
    supportsFec: false,
    codecType: 21,
    randomInt: () => 999,
  });
  assert.equal(noStrip.stripped, false);
  assert.equal(noStrip.sendSdp, noStrip.localSdp);
  assert.ok(noStrip.sendSdp.includes("H265/90000"));
});

test("rewriteAnswerCandidatesBrowser rewrites candidate IPs and ports only", () => {
  const answer = sdp([
    "v=0",
    "o=- 1 2 IN IP4 10.0.0.5",
    "m=video 9 UDP/TLS/RTP/SAVPF 102",
    "c=IN IP4 10.0.0.5",
    "a=candidate:1 1 udp 2122260223 192.168.1.10 55555 typ host generation 0",
    "a=candidate:2 1 udp 1686052607 10.0.0.5 60000 typ srflx raddr 10.0.0.5 rport 60000",
    "a=rtpmap:102 H264/90000",
  ]);
  const out = rewriteAnswerCandidatesBrowser(answer, "1.2.3.4", "443");
  assert.ok(out.includes("a=candidate:1 1 udp 2122260223 1.2.3.4 443 typ host generation 0"));
  assert.ok(out.includes("a=candidate:2 1 udp 1686052607 1.2.3.4 443 typ srflx raddr 1.2.3.4 rport 60000"));
  assert.ok(out.includes("o=- 1 2 IN IP4 10.0.0.5"));
  assert.ok(out.includes("c=IN IP4 10.0.0.5"));
  assert.ok(out.includes("\r\n"));
});

test("rewriteAnswerCandidatesBrowser respects a custom marker", () => {
  const answer = "a=candidate:1 1 udp 1 10.0.0.1 1000 typ host\nx-candidate 10.0.0.1 1000";
  const out = rewriteAnswerCandidatesBrowser(answer, "5.6.7.8", "9999", "x-candidate");
  assert.ok(out.includes("a=candidate:1 1 udp 1 10.0.0.1 1000"));
  assert.ok(out.includes("x-candidate 5.6.7.8 9999"));
});

test("appendCandidatesToFirstMediaBrowser inserts candidates into the first m= section", () => {
  const offer = sdp([
    "v=0",
    "m=video 9 UDP/TLS/RTP/SAVPF 102",
    "c=IN IP4 0.0.0.0",
    "a=mid:0",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "c=IN IP4 0.0.0.0",
    "a=mid:1",
  ]);
  const out = appendCandidatesToFirstMediaBrowser(offer, [
    "candidate:1 1 udp 2122260223 192.168.1.10 55555 typ host",
    "a=candidate:2 1 udp 1 10.0.0.2 55556 typ host",
  ]);
  const lines = out.split(CRLF);
  const dueIdx = lines.indexOf("m=audio 9 UDP/TLS/RTP/SAVPF 111");
  const c1 = lines.indexOf("a=candidate:1 1 udp 2122260223 192.168.1.10 55555 typ host");
  const c2 = lines.indexOf("a=candidate:2 1 udp 1 10.0.0.2 55556 typ host");
  assert.ok(c1 > lines.indexOf("a=mid:0"));
  assert.equal(c2, c1 + 1);
  assert.ok(c2 < dueIdx);
  assert.equal(lines.filter((line) => line.startsWith("a=candidate:")).length, 2);
});

test("appendCandidatesToFirstMediaBrowser handles empty candidate list and no media section", () => {
  assert.equal(appendCandidatesToFirstMediaBrowser("v=0", []), "v=0");
  assert.equal(appendCandidatesToFirstMediaBrowser("v=0", ["", "  "]), "v=0");
  const out = appendCandidatesToFirstMediaBrowser("v=0", ["candidate:1 1 udp 1 1.2.3.4 5 typ host"]);
  assert.equal(out, "v=0\na=candidate:1 1 udp 1 1.2.3.4 5 typ host");
});

test("detectOsFromUserAgent maps common platforms", () => {
  assert.equal(
    detectOsFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"),
    "WINDOWS",
  );
  assert.equal(detectOsFromUserAgent("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile"), "ANDROID");
  assert.equal(detectOsFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"), "IOS");
  assert.equal(detectOsFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 13_0)"), "MAC");
  assert.equal(detectOsFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)"), "LINUX");
  assert.equal(detectOsFromUserAgent(""), "");
});

test("buildSdpInfoBrowser mirrors the web SDK handshake fields", () => {
  const info = buildSdpInfoBrowser(
    { userId: "u-1", gsmToken: "t-1", playerId: "p-1", playerRole: "r-1", codecType: 18 },
    { width: 1280, height: 720, codecType: 18, os: "WINDOWS" },
  );
  assert.deepEqual(info, {
    local: {
      v: WELINK.clientVer,
      os: "WINDOWS",
      t: "h5",
      dpi: 0,
      decode: 18,
      sample_rate: 48000,
      channel: 2,
      audio_format: "opus",
      screen_width: 1280,
      screen_height: 720,
    },
    user: { u: "u-1", t: "t-1", p: "p-1", r: "r-1" },
    function: { tr_file_pb: 0, tr_json_pb: 0, input_ver: [1, 2, 3], support_cmd_v2: true },
    net: { t: "connected" },
  });

  const fallback = buildSdpInfoBrowser({ userId: "u", gsmToken: "t" }, { net: "reconnecting" });
  assert.equal(fallback.local.screen_width, WELINK.launch.width);
  assert.equal(fallback.local.screen_height, WELINK.launch.height);
  assert.equal(fallback.local.decode, WELINK.launch.codecType);
  assert.equal(fallback.user.p, "");
  assert.equal(fallback.user.r, "");
  assert.equal(fallback.net.t, "reconnecting");
});

test("interpretServerCommand decodes control messages", () => {
  assert.deepEqual(interpretServerCommand({ cmd: "protoVersion" }), { action: "packedData" });
  assert.deepEqual(interpretServerCommand({ cmd: "OnCursorData", arg: "show", arg1: "AAECAw==" }), {
    action: "cursor",
    status: "show",
    icon: "data:image/x-icon;base64,AAECAw==",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(
    interpretServerCommand({
      cmd: "OnCursorData",
      arg: "show",
      arg1: '{"data":"AAECAw==","xHotspot":5,"yHotspot":-7}',
    }),
    {
      action: "cursor",
      status: "show",
      icon: "data:image/x-icon;base64,AAECAw==",
      xHotspot: 5,
      yHotspot: -7,
    },
  );
  assert.deepEqual(interpretServerCommand({ cmd: "OnCursorData", arg: "hide", arg1: "AAEC" }), {
    action: "cursor",
    status: "hide",
    icon: "",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(interpretServerCommand({ cmd: "OnCursorData", arg: "other" }), {
    action: "cursor",
    status: "",
    icon: "",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(interpretServerCommand({ cmd: "OnCursorPos", arg: "10,20" }), {
    action: "ignore",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "NoInputNotify", arg: "120", arg1: "300" }), {
    action: "no_input_notify",
    noInputTime: "120",
    noInputTotal: "300",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "NoInputNotify", arg: "a b", arg1: "" }), {
    action: "no_input_notify",
    noInputTime: "",
    noInputTotal: "",
  });
  for (const cmd of ["OnAuthResult", "ginput_level"]) {
    assert.deepEqual(interpretServerCommand({ cmd, arg: "ok-1" }), {
      action: "server_note",
      cmd,
      detail: "ok-1",
    });
    assert.equal(interpretServerCommand({ cmd, arg: "has space" }).detail, "");
  }
  assert.deepEqual(interpretServerCommand({ cmd: "ServerMessage", arg: "ok-1" }), {
    action: "server_message",
    fields: ["ok-1", "", ""],
  });
  assert.deepEqual(
    interpretServerCommand({
      cmd: "ServerMessage",
      arg: "line1\nline2",
      arg1: "  spaced  ",
      arg2: "x".repeat(200),
    }),
    {
      action: "server_message",
      fields: ["line1 line2", "spaced", `${"x".repeat(159)}…`],
    },
  );
  assert.deepEqual(interpretServerCommand({ cmd: "ServerMessage", arg: " \u0000 ", arg1: "" }), {
    action: "server_message",
    fields: ["", "", ""],
  });
  assert.deepEqual(interpretServerCommand({ cmd: "ClipBoard", arg: "hello world" }), {
    action: "clipboard",
    source: "ClipBoard",
    text: "hello world",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "ClipBoard" }), {
    action: "clipboard",
    source: "ClipBoard",
    text: "",
  });
  assert.deepEqual(
    interpretServerCommand({ cmd: "BitrateChange", arg: "8000", arg1: "18", arg2: "1920x1080" }),
    {
      action: "bitrate_change",
      bitrate: 8000,
      codecType: "18",
      resolution: "1920x1080",
    },
  );
  const emptyBitrate = interpretServerCommand({
    cmd: "BitrateChange",
    arg: "bad",
    arg1: "",
    arg2: "",
  });
  assert.equal(emptyBitrate.action, "bitrate_change");
  assert.equal(Number.isNaN(emptyBitrate.bitrate), true);
  assert.equal(emptyBitrate.codecType, "");
  assert.equal(emptyBitrate.resolution, "");
  assert.deepEqual(interpretServerCommand({ cmd: "PipeState", arg: "1" }), {
    action: "pipe_state",
    pipeState: 1,
  });
  assert.equal(Number.isNaN(interpretServerCommand({ cmd: "PipeState", arg: "x" }).pipeState), true);
  assert.deepEqual(interpretServerCommand({ cmd: "SendResolutionByClient", arg: "1280x720" }), {
    action: "client_resolution",
    value: "1280x720",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "GameState", arg: '{"x":1}' }), {
    action: "game_state",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "来自游戏的数据", arg: "d1" }), {
    action: "confirm",
    arg: "d1",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "BusinessData", arg: "d2" }), {
    action: "confirm",
    arg: "d2",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "BusinessDataConfirm", arg: "3" }), {
    action: "confirm_ack",
    index: "3",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "启动进度", arg: "准备开始游戏" }), {
    action: "progress",
    stage: "ready",
    label: "准备开始游戏",
  });
  assert.equal(interpretServerCommand({ cmd: "启动进度", arg: "服务端正在处理存档" }).stage, "archive");
  assert.equal(interpretServerCommand({ cmd: "启动进度", arg: "游戏开始" }).stage, "started");
  assert.equal(interpretServerCommand({ cmd: "启动进度", arg: "其它" }).stage, "unknown");
  assert.deepEqual(interpretServerCommand({ cmd: "回测延时", arg: "12" }), {
    action: "heartbeat_ack",
    arg: "12",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "keepLive" }), { action: "keepLive" });
  assert.deepEqual(interpretServerCommand({ cmd: "RestartGame" }), { action: "restart_success" });
  assert.deepEqual(interpretServerCommand({ cmd: "GSProxyHeartbeat" }), {
    action: "gs_proxy_heartbeat",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "OpenAudio" }), { action: "open_audio" });
  assert.deepEqual(interpretServerCommand({ cmd: "CloseAudio" }), { action: "close_audio" });
  assert.deepEqual(interpretServerCommand({ cmd: "SomethingElse", arg: "x" }), {
    action: "ignore",
    cmd: "SomethingElse",
    raw: { cmd: "SomethingElse", arg: "x" },
  });
});

test("interpretServerCommand parses restart and exit variants", () => {
  const restart = interpretServerCommand({ cmd: "GameRestart", arg: "12-升级维护" });
  assert.equal(restart.action, "restart");
  assert.equal(restart.code, 12);
  assert.equal(restart.message, "升级维护");

  const restartV2 = interpretServerCommand({
    cmd: "GameRestartV2",
    arg: "34",
    arg1: "重启中",
  });
  assert.equal(restartV2.action, "restart");
  assert.equal(restartV2.code, 34);
  assert.equal(restartV2.message, "重启中");

  const plainRestart = interpretServerCommand({ cmd: "GameRestart", arg: "noseparator" });
  assert.deepEqual(plainRestart, {
    action: "ignore",
    cmd: "GameRestart",
    raw: { cmd: "GameRestart", arg: "noseparator" },
  });

  const exit = interpretServerCommand({ cmd: "GameExit", arg: "3-时长用尽" });
  assert.equal(exit.action, "exit");
  assert.equal(exit.code, 3);
  assert.equal(exit.message, "时长用尽");

  const exitV2 = interpretServerCommand({ cmd: "GameExitV2", arg: "7", arg1: "被挤下线" });
  assert.equal(exitV2.action, "exit");
  assert.equal(exitV2.code, 7);
  assert.equal(exitV2.message, "被挤下线");

  for (const cmd of ["Offline", "OfflineV2", "踢下线"]) {
    const result = interpretServerCommand({ cmd, arg: "5-下线", arg1: "下线" });
    assert.equal(result.action, "exit", cmd);
    assert.ok(Number.isFinite(result.code), cmd);
  }

  const simpleExit = interpretServerCommand({ cmd: "GameExit", arg: "9" });
  assert.equal(simpleExit.code, 9);
  assert.equal(simpleExit.message, "9");
});

test("parseCursorIcon accepts raw or JSON-wrapped base64 icons safely", () => {
  assert.deepEqual(parseCursorIcon(""), { icon: "", xHotspot: 0, yHotspot: 0 });
  assert.deepEqual(parseCursorIcon(null), { icon: "", xHotspot: 0, yHotspot: 0 });
  assert.deepEqual(parseCursorIcon("AAEC"), {
    icon: "data:image/x-icon;base64,AAEC",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(parseCursorIcon("AAEC Aw=="), {
    icon: "data:image/x-icon;base64,AAECAw==",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(parseCursorIcon('{"data":"AAECAw==","xHotspot":5,"yHotspot":-7}'), {
    icon: "data:image/x-icon;base64,AAECAw==",
    xHotspot: 5,
    yHotspot: -7,
  });
  assert.deepEqual(parseCursorIcon('{"data":"AAECAw==","xHotspot":250,"yHotspot":-201}'), {
    icon: "data:image/x-icon;base64,AAECAw==",
    xHotspot: 0,
    yHotspot: 0,
  });
  assert.deepEqual(parseCursorIcon('{"data":"AAECAw==","xHotspot":"abc","yHotspot":null}'), {
    icon: "data:image/x-icon;base64,AAECAw==",
    xHotspot: 0,
    yHotspot: 0,
  });
  for (const bad of [
    "{bad json",
    '{"data":123}',
    '{"data":"AA!"}',
    "data:image/png;base64,AAAA",
    "A".repeat(262145),
  ]) {
    assert.deepEqual(parseCursorIcon(bad), { icon: "", xHotspot: 0, yHotspot: 0 }, bad.slice(0, 24));
  }
});

test("utf8 helpers round-trip", () => {
  assert.equal(utf8Decode(utf8Encode("云·鸣潮 abc")), "云·鸣潮 abc");
});

test("official DataToGameWithKey and host setting commands encode expected SimpleCmd fields", () => {
  const keyed = decodeSimpleCmdBytes(
    buildDataToGameWithKeyCmdBytes({ data: "hello", index: 7, key: "OnCloudGameLogin" }),
  );
  assert.equal(keyed.cmd, "DataToGameWithKey");
  assert.equal(keyed.arg, "7");
  assert.equal(keyed.arg1, "OnCloudGameLogin");
  assert.equal(utf8Decode(keyed.data), "hello");
  assert.equal(keyed.arg2, "");

  const binary = decodeSimpleCmdBytes(
    buildDataToGameWithKeyCmdBytes({
      data: Uint8Array.from([0, 255, 7]),
      index: 0,
      key: "SDKPay",
    }),
  );
  assert.deepEqual(Array.from(binary.data), [0, 255, 7]);
  assert.equal(binary.arg, "0");
  assert.equal(binary.arg1, "SDKPay");

  const empty = decodeSimpleCmdBytes(buildDataToGameWithKeyCmdBytes());
  assert.equal(empty.cmd, "DataToGameWithKey");
  assert.equal(empty.arg, "");
  assert.equal(empty.arg1, "");
  assert.equal(empty.data.length, 0);

  const fps = decodeSimpleCmdBytes(buildSetFpsCmdBytes(60));
  assert.equal(fps.cmd, "SetFps");
  assert.equal(fps.arg, "60");

  const resolution = decodeSimpleCmdBytes(buildSetGameResolutionCmdBytes(1920, 1080));
  assert.equal(resolution.cmd, "SetGameResolution");
  assert.equal(resolution.arg, "1920");
  assert.equal(resolution.arg1, "1080");

  const reset = decodeSimpleCmdBytes(buildResetVideoBitrateCmdBytes(10000));
  assert.equal(reset.cmd, "ResetVideoBitrate");
  assert.equal(reset.arg, "10000");

  const auto = decodeSimpleCmdBytes(buildAutoBitrateAdjustCmdBytes(5000));
  assert.equal(auto.cmd, "autoBitrateAdjust");
  assert.equal(auto.arg, "5000");

  const cursor = decodeSimpleCmdBytes(buildSetCursorModeCmdBytes(1));
  assert.equal(cursor.cmd, "SetCursorMode");
  assert.equal(cursor.arg, "1");

  const sdkHeartbeat = decodeSimpleCmdBytes(buildSdkHeartbeatCmdBytes());
  assert.equal(sdkHeartbeat.cmd, "SDKHeartBeat");
  assert.equal(sdkHeartbeat.arg, "");
  assert.equal(sdkHeartbeat.arg1, "");

  assert.throws(() => buildSetFpsCmdBytes(0), RangeError);
  assert.throws(() => buildSetFpsCmdBytes("abc"), RangeError);
  assert.throws(() => buildSetGameResolutionCmdBytes(1920, 0), RangeError);
  assert.throws(() => buildSetGameResolutionCmdBytes(-1, 1080), RangeError);
  assert.throws(() => buildResetVideoBitrateCmdBytes(-1), RangeError);
  assert.throws(() => buildAutoBitrateAdjustCmdBytes(Infinity), RangeError);
});

test("parseBusinessDataPayload matches official keyed, TRANS_PROTOBUF and unkeyed branches", () => {
  const keyedInner = encodeSimpleCmdBytes({
    cmd: "SDKPay",
    arg: "",
    data: utf8Encode('{"id":1}'),
    arg1: "",
    arg2: "wl_v1",
  });
  const keyed = parseBusinessDataPayload(keyedInner);
  assert.equal(keyed.kind, "keyed");
  assert.equal(keyed.key, "SDKPay");
  assert.equal(utf8Decode(keyed.data), '{"id":1}');

  const raw = parseBusinessDataPayload(utf8Encode("RequestLogin"));
  assert.equal(raw.kind, "unkeyed");
  assert.equal(utf8Decode(raw.data), "RequestLogin");

  const plainInner = encodeSimpleCmdBytes({
    cmd: "RequestLogin",
    arg: "",
    data: new Uint8Array(0),
    arg1: "",
    arg2: "",
  });
  const plain = parseBusinessDataPayload(plainInner);
  assert.equal(plain.kind, "unkeyed");
  assert.deepEqual(Array.from(plain.data), Array.from(plainInner));

  const transBytes = utf8Encode('TRANS_PROTOBUF{"a":1}');
  assert.equal(isTransProtoBuffer(transBytes), true);
  assert.equal(isTransProtoBuffer(utf8Encode("TRANS_PROTOBU")), false);
  assert.equal(isTransProtoBuffer(null), false);
  const trans = parseBusinessDataPayload(transBytes);
  assert.equal(trans.kind, "trans");
  assert.equal(utf8Decode(trans.data), 'TRANS_PROTOBUF{"a":1}');

  const empty = parseBusinessDataPayload(null);
  assert.equal(empty.kind, "unkeyed");
  assert.equal(empty.data.length, 0);
});

test("classifyRawGameData mirrors official encodeGameData prefixes and fallback", () => {
  assert.deepEqual(classifyRawGameData(new Uint8Array(0)), { kind: "empty", bytes: 0 });
  assert.deepEqual(classifyRawGameData(null), { kind: "empty", bytes: 0 });

  for (const [prefix, kind] of [
    ["OPEN_AUDIO0000", "open_audio"],
    ["WL_ARM_Url0000", "open_url"],
    ["ARM_CLIP_DATA0", "clipboard"],
    ["OPEN_VIBRATE00", "vibrate"],
    ["TRANS_IMAGE000", "trans_image"],
    ["ARM_Sendsms000", "send_sms"],
    ["ARM_SendEmail0", "send_email"],
    ["ARM_Dial000000", "dial"],
  ]) {
    if (kind === "clipboard") {
      assert.deepEqual(classifyRawGameData(utf8Encode(`${prefix}{"k":1}`)), {
        kind,
        data: null,
        text: '{"k":1}',
      });
      assert.deepEqual(classifyRawGameData(utf8Encode(`x${prefix}bad-json`)), {
        kind,
        data: null,
        text: "bad-json",
      });
      continue;
    }
    assert.deepEqual(classifyRawGameData(utf8Encode(`${prefix}{"k":1}`)), {
      kind,
      data: { k: 1 },
    });
    assert.deepEqual(classifyRawGameData(utf8Encode(`x${prefix}bad-json`)), {
      kind,
      data: null,
    });
  }

  const ignored = utf8Encode("xxwudpopenyy");
  assert.deepEqual(classifyRawGameData(ignored), { kind: "ignore", bytes: ignored.length });
  assert.deepEqual(classifyRawGameData(utf8Encode("RequestLogin")), {
    kind: "message",
    text: "RequestLogin",
  });
});

test("official resolution, DPI, platform, login, prelaunch and gamepad payload helpers", () => {
  assert.deepEqual(
    computePhysicalResolution({ clientWidth: 960, clientHeight: 540, devicePixelRatio: 2 }),
    { width: 1920, height: 1080 },
  );
  assert.deepEqual(
    computePhysicalResolution({
      clientWidth: 360,
      clientHeight: 720,
      devicePixelRatio: 3,
      isMobile: true,
    }),
    { width: 2160, height: 1080 },
  );
  assert.deepEqual(
    computePhysicalResolution({
      clientWidth: 400,
      clientHeight: 800,
      devicePixelRatio: 1,
      isMobile: true,
      isLandscape: true,
      safeAreaLeft: 10,
    }),
    { width: 350, height: 800 },
  );

  assert.equal(computeGameDpi(1.5), 144);
  assert.equal(computeGameDpi(2), 192);
  assert.equal(computeGameDpi(0), 96);
  assert.equal(computeGameDpi(undefined), 96);

  assert.equal(
    detectGamePlatformFormat(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
    ),
    "Windows",
  );
  assert.equal(
    detectGamePlatformFormat(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36",
    ),
    "Mac",
  );
  assert.equal(
    detectGamePlatformFormat(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    ),
    "IOS",
  );
  assert.equal(
    detectGamePlatformFormat(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36",
    ),
    "Android",
  );
  assert.equal(detectGamePlatformFormat(""), "Windows");

  const login = buildGameLoginInfo({
    cuid: "u1",
    token: "t1",
    username: "name",
    traceId: "trace-1",
  });
  assert.deepEqual(login, {
    LoginCode: 1,
    Uid: "u1",
    Token: "t1",
    UserName: "name",
    TraceId: "trace-1",
  });
  assert.deepEqual(buildGameLoginInfo(), {
    LoginCode: 1,
    Uid: "",
    Token: "",
    UserName: "",
    TraceId: "",
  });

  const physical = { width: 1920, height: 1080 };
  const prelaunch = buildPreLaunchLoginPayload({
    loginInfo: login,
    fps: 90,
    dpi: 144,
    physicalResolution: physical,
    screenResolution: { width: 1280, height: 720 },
    device: "UA",
    platform: "Windows",
  });
  assert.deepEqual(prelaunch, {
    TraceId: "trace-1",
    Platform: "Windows",
    Fps: 90,
    Dpi: 144,
    DeviceResolution: { Width: 1920, Height: 1080 },
    ScreenResolution: { Width: 1280, Height: 720 },
    Device: "UA",
    LoginInfo: login,
  });

  const fallback = buildPreLaunchLoginPayload({ loginInfo: login, physicalResolution: physical });
  assert.equal(fallback.Fps, 60);
  assert.equal(fallback.Dpi, 96);
  assert.equal(fallback.Platform, "Windows");
  assert.equal(fallback.Device, "");
  assert.deepEqual(fallback.DeviceResolution, { Width: 1920, Height: 1080 });
  assert.deepEqual(fallback.ScreenResolution, { Width: 1920, Height: 1080 });
  assert.equal(fallback.LoginInfo, login);

  const partial = buildPreLaunchLoginPayload({
    loginInfo: login,
    physicalResolution: { width: 1600, height: 900 },
    screenResolution: { width: 800 },
  });
  assert.deepEqual(partial.ScreenResolution, { Width: 800, Height: 900 });

  const invalid = buildPreLaunchLoginPayload({
    loginInfo: login,
    physicalResolution: physical,
    screenResolution: { width: 0, height: NaN },
  });
  assert.deepEqual(invalid.ScreenResolution, { Width: 1920, Height: 1080 });

  assert.deepEqual(buildGamepadDeviceChangePayload(null), {
    IsConnectPad: 0,
    VendorId: 0,
    ProductId: 0,
  });
  assert.deepEqual(buildGamepadDeviceChangePayload(), {
    IsConnectPad: 0,
    VendorId: 0,
    ProductId: 0,
  });
  assert.deepEqual(buildGamepadDeviceChangePayload("xbox"), {
    IsConnectPad: 1,
    VendorId: 1118,
    ProductId: 2834,
  });
  assert.deepEqual(buildGamepadDeviceChangePayload("PS"), {
    IsConnectPad: 1,
    VendorId: 1356,
    ProductId: 3302,
  });
  assert.deepEqual(buildGamepadDeviceChangePayload("other"), {
    IsConnectPad: 0,
    VendorId: 0,
    ProductId: 0,
  });
  // Actual OS-reported USB IDs are forwarded verbatim; family placeholders
  // are only used when the system gave no parsable identity.
  assert.deepEqual(
    buildGamepadDeviceChangePayload({
      family: "xbox",
      type: "xbox",
      vendorId: 0x045e,
      productId: 0x0b13,
    }),
    { IsConnectPad: 1, VendorId: 1118, ProductId: 2835 },
  );
  assert.deepEqual(
    buildGamepadDeviceChangePayload("ps", {
      vendorId: 0x054c,
      productId: 0x05c4,
    }),
    { IsConnectPad: 1, VendorId: 1356, ProductId: 1476 },
  );
  assert.deepEqual(
    buildGamepadDeviceChangePayload({
      family: "generic",
      type: "xbox",
      vendorId: 0x2dc8,
      productId: 0x3106,
    }),
    { IsConnectPad: 1, VendorId: 11720, ProductId: 12550 },
  );
  assert.deepEqual(
    buildGamepadDeviceChangePayload({
      family: "ps",
      type: "ps",
      playStationModel: "ps4",
      vendorId: null,
      productId: null,
    }),
    { IsConnectPad: 1, VendorId: 1356, ProductId: 3302 },
  );
  assert.deepEqual(
    buildGamepadDeviceChangePayload({ family: "generic", type: "xbox", vendorId: 0, productId: 0 }),
    { IsConnectPad: 1, VendorId: 1118, ProductId: 2834 },
  );
});

test("safeGameMessageName only allows plain alphanumeric protocol identifiers", () => {
  for (const name of ["RequestLogin", "OnCloudGameLogin", "SDKPay", "A1"]) {
    assert.equal(safeGameMessageName(name), name);
  }
  for (const bad of [
    "",
    "1abc",
    "a_b",
    "a-b",
    "a.b",
    "Request Login",
    "https://example.com",
    "中文消息",
    "a".repeat(41),
    '{"a":1}',
    "eyJhbGciOiJIUzI1NiJ9.e30.sig",
  ]) {
    assert.equal(safeGameMessageName(bad), "", bad);
  }
});


test("swap_gs_info parses official gsInfo fields without truthy string pitfalls", () => {
  assert.deepEqual(
    interpretServerCommand({
      cmd: "swap_gs_info",
      arg: JSON.stringify({ function: { ps4: 1, ps5: "true", input_ver: "2", camera: false } }),
    }),
    {
      action: "gs_info",
      valid: true,
      info: { ps4: true, ps5: true, input_ver: 2, camera: false },
    },
  );
  assert.deepEqual(
    interpretServerCommand({
      cmd: "swap_gs_info",
      arg: JSON.stringify({ function: { ps4: "0", input_ver: "", camera: 1 } }),
    }),
    {
      action: "gs_info",
      valid: true,
      info: { ps4: false, ps5: false, input_ver: null, camera: true },
    },
  );
  assert.deepEqual(
    interpretServerCommand({
      cmd: "swap_gs_info",
      arg: JSON.stringify({ function: { input_ver: 3 } }),
    }),
    {
      action: "gs_info",
      valid: true,
      info: { ps4: false, ps5: false, input_ver: 3, camera: false },
    },
  );
  for (const arg of ["", "{bad", JSON.stringify({ function: [] }), JSON.stringify({ function: null }), "null"]) {
    assert.deepEqual(interpretServerCommand({ cmd: "swap_gs_info", arg }), {
      action: "gs_info",
      valid: false,
    });
  }
});

test("OnOthers parses gamepad vibration subtype and falls back for other subtypes", () => {
  assert.deepEqual(
    interpretServerCommand({ cmd: "OnOthers", arg: "手柄震动", arg1: "1", arg2: "120|300" }),
    { action: "on_others", subtype: "vibration", index: 1, weak: 120, strong: 300 },
  );
  assert.deepEqual(
    interpretServerCommand({ cmd: "OnOthers", arg: "手柄震动", arg1: "bad", arg2: "x" }),
    { action: "on_others", subtype: "vibration", index: null, weak: 0, strong: 0 },
  );
  assert.deepEqual(
    interpretServerCommand({ cmd: "OnOthers", arg: "clipboard", arg1: "复制内容" }),
    { action: "on_others", subtype: "clipboard", text: "复制内容" },
  );
  assert.deepEqual(
    interpretServerCommand({ cmd: "OnOthers", arg: "clipboard" }),
    { action: "on_others", subtype: "clipboard", text: "" },
  );
  assert.deepEqual(interpretServerCommand({ cmd: "OnOthers", arg: "abc" }), {
    action: "on_others",
    subtype: "other",
    name: "abc",
  });
});

test("authV2/auth/restart builders encode official SimpleCmd fields", () => {
  const sdpInfo = { type: "offer", sdp: "v=0" };
  const authV2 = decodeSimpleCmdBytes(buildAuthV2CmdBytes(sdpInfo));
  assert.equal(authV2.cmd, "authV2");
  assert.deepEqual(JSON.parse(authV2.arg), sdpInfo);
  assert.equal(authV2.arg1, "");
  assert.equal(authV2.data.length, 0);

  const auth = decodeSimpleCmdBytes(buildAuthCmdBytes("token-1", 18, "user-42"));
  assert.equal(auth.cmd, "auth");
  assert.equal(auth.arg, "token-1");
  assert.equal(auth.arg1, "18");
  assert.equal(utf8Decode(auth.data), "user-42");

  const restart = decodeSimpleCmdBytes(buildRestartGameCmdBytes());
  assert.equal(restart.cmd, "RestartGame");
  assert.equal(restart.arg, "");
  assert.equal(restart.arg1, "");
  assert.equal(restart.arg2, "");
  assert.equal(restart.data.length, 0);
});

test("parseBusinessDataPayload distinguishes keyed, unkeyed and TRANS_PROTOBUF data", () => {
  const keyedBytes = encodeSimpleCmdBytes({
    cmd: "OnCloudGameLogin",
    arg: "7",
    arg2: "wl_room",
    data: utf8Encode("payload"),
  });
  const keyed = parseBusinessDataPayload(keyedBytes);
  assert.equal(keyed.kind, "keyed");
  assert.equal(keyed.key, "OnCloudGameLogin");
  assert.equal(utf8Decode(keyed.data), "payload");

  const unkeyed = parseBusinessDataPayload(utf8Encode("hello"));
  assert.equal(unkeyed.kind, "unkeyed");
  assert.equal(utf8Decode(unkeyed.data), "hello");

  const trans = parseBusinessDataPayload(utf8Encode("TRANS_PROTOBUFxyz"));
  assert.equal(trans.kind, "trans");
  assert.equal(utf8Decode(trans.data), "TRANS_PROTOBUFxyz");

  // Valid inner SimpleCmd without the "wl" arg2 prefix is unkeyed raw data.
  const plainInner = encodeSimpleCmdBytes({ cmd: "Other", arg: "1", data: utf8Encode("x") });
  assert.equal(parseBusinessDataPayload(plainInner).kind, "unkeyed");
});

test("classifyRawGameData mirrors official prefix/internal rules", () => {
  const audio = classifyRawGameData(utf8Encode('OPEN_AUDIO0000{"enable":true}'));
  assert.equal(audio.kind, "open_audio");
  assert.deepEqual(audio.data, { enable: true });
  const clip = classifyRawGameData(utf8Encode("ARM_CLIP_DATA0hello"));
  assert.equal(clip.kind, "clipboard");
  assert.equal(clip.data, null);
  assert.equal(clip.text, "hello");
  assert.deepEqual(classifyRawGameData(utf8Encode("wudpopen")), { kind: "ignore", bytes: 8 });
  assert.deepEqual(classifyRawGameData(utf8Encode("RequestLogin")), {
    kind: "message",
    text: "RequestLogin",
  });
  assert.deepEqual(classifyRawGameData(new Uint8Array(0)), { kind: "empty", bytes: 0 });
  for (const kind of ["open_audio", "open_url", "clipboard", "vibrate", "trans_image"]) {
    assert.equal(isInternalRawGameDataKind(kind), true, kind);
  }
  for (const kind of ["message", "ignore", "empty", ""]) {
    assert.equal(isInternalRawGameDataKind(kind), false, kind);
  }
  for (const prefix of [
    "WL_ARM_Url0000https://example.test",
    "OPEN_VIBRATE00{}",
    "TRANS_IMAGE000[]",
    "ARM_Sendsms000{}",
    "ARM_SendEmail0{}",
    "ARM_Dial000000{}",
  ]) {
    assert.notEqual(classifyRawGameData(utf8Encode(prefix)).kind, "message", prefix);
  }
});

test("parseGameMessageJson parses UTF-8 keyed game payloads safely", () => {
  assert.deepEqual(parseGameMessageJson(utf8Encode('{"CopyText":"你好"}')), {
    CopyText: "你好",
  });
  assert.deepEqual(parseGameMessageJson('{"Content":"退出游戏"}'), { Content: "退出游戏" });
  assert.equal(parseGameMessageJson(""), null);
  assert.equal(parseGameMessageJson("not json"), null);
  assert.equal(parseGameMessageJson("[1,2]"), null);
  assert.equal(parseGameMessageJson("null"), null);
  assert.equal(parseGameMessageJson(123), null);
  assert.equal(parseGameMessageJson(null), null);
  assert.equal(parseGameMessageJson(`{"x":"${"a".repeat(1048576)}"}`), null);
});
