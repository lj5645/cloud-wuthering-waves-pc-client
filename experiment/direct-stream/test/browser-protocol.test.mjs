import test from "node:test";
import assert from "node:assert/strict";

import {
  appendCandidatesToFirstMediaBrowser,
  buildBusinessDataConfirmCmdBytes,
  buildChannelTypeCmdBytes,
  buildInterceptAppCmdBytes,
  buildLocalImCmdBytes,
  buildPackedDataCmdBytes,
  buildSdpInfoBrowser,
  decodeSimpleCmdBytes,
  detectOsFromUserAgent,
  encodeSimpleCmdBytes,
  interpretServerCommand,
  mungeOfferForBrowser,
  parseCursorIcon,
  prepareOfferSdps,
  rewriteAnswerCandidatesBrowser,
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
  for (const cmd of [
    "OnAuthResult",
    "ginput_level",
    "PipeState",
    "BitrateChange",
    "swap_gs_info",
    "ServerMessage",
  ]) {
    assert.deepEqual(interpretServerCommand({ cmd, arg: "ok-1" }), {
      action: "server_note",
      cmd,
      detail: "ok-1",
    });
    assert.equal(interpretServerCommand({ cmd, arg: "has space" }).detail, "");
  }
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

  const plainRestart = interpretServerCommand({ cmd: "GameRestart", arg: "no-separator" });
  assert.equal(plainRestart.action, "restart");
  assert.equal(plainRestart.code, 0);
  assert.equal(plainRestart.message, "");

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
