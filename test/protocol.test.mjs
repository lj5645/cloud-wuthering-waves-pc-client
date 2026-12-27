import { test } from "node:test";
import assert from "node:assert/strict";
import { EXIT_BYTES, HEARTBEAT_BYTES, WELINK } from "../src/constants.mjs";
import {
  appendCandidatesToFirstMedia,
  buildAuthV2Cmd,
  buildBizData,
  buildBizDataObject,
  buildBusinessDataConfirmCmd,
  buildCmdLine,
  buildLaunchParams,
  buildPackedDataCmd,
  buildPlayerInfo,
  buildSDPInfo,
  decodeSimpleCmd,
  detectOs,
  encodeSimpleCmd,
  interpretServerCommand,
  mungeOfferForWerift,
  rewriteAnswerCandidates,
} from "../src/protocol.mjs";

test("SimpleCmd encode/decode roundtrip with all fields", () => {
  const encoded = encodeSimpleCmd({
    cmd: "PackedData",
    arg: "{\"a\":1}",
    data: Buffer.from("abc", "utf8"),
    arg1: "one",
    arg2: "two",
  });
  const decoded = decodeSimpleCmd(encoded);
  assert.equal(decoded.cmd, "PackedData");
  assert.equal(decoded.arg, "{\"a\":1}");
  assert.equal(decoded.data.toString("utf8"), "abc");
  assert.equal(decoded.arg1, "one");
  assert.equal(decoded.arg2, "two");
});

test("SimpleCmd encodes string data as utf8 bytes and omits unset fields", () => {
  const decoded = decodeSimpleCmd(encodeSimpleCmd({ cmd: "x", data: "hello" }));
  assert.equal(decoded.cmd, "x");
  assert.equal(decoded.arg, "");
  assert.equal(decoded.data.toString("utf8"), "hello");
  assert.equal(decoded.arg1, "");
  assert.equal(decoded.arg2, "");
  assert.equal(decodeSimpleCmd(Buffer.alloc(0)).cmd, "");
});

test("decodeSimpleCmd skips unknown protobuf fields of supported wire types", () => {
  const unknown = Buffer.concat([
    Buffer.from([0x32, 0x02, 0x68, 0x69]), // field 6, wire 2, "hi"
    Buffer.from([0x38, 0x96, 0x01]), // field 7, wire 0, varint 150
    Buffer.from([0x41, 1, 2, 3, 4, 5, 6, 7, 8]), // field 8, wire 1
    Buffer.from([0x4d, 1, 2, 3, 4]), // field 9, wire 5
    encodeSimpleCmd({ cmd: "x" }),
  ]);
  assert.equal(decodeSimpleCmd(unknown).cmd, "x");
});

test("decodeSimpleCmd rejects empty, truncated and unsupported input", () => {
  assert.throws(() => decodeSimpleCmd(null), /empty input/);
  assert.throws(() => decodeSimpleCmd(undefined), /empty input/);
  assert.throws(() => decodeSimpleCmd(Buffer.from([0x80])), /truncated varint|truncated/);
  assert.throws(() => decodeSimpleCmd(Buffer.from([0x0a, 0x05, 0x61])), /truncated length-delimited/);
  assert.throws(() => decodeSimpleCmd(Buffer.from([0x0b])), /unsupported protobuf wire type 3/);
  assert.throws(() => decodeSimpleCmd(Buffer.from([0x41, 1, 2])), /truncated fixed64/);
  assert.throws(() => decodeSimpleCmd(Buffer.from([0x4d, 1])), /truncated fixed32/);
});

test("HEARTBEAT_BYTES and EXIT_BYTES match the official payloads exactly", () => {
  const heartbeat = encodeSimpleCmd({ cmd: "测延时", arg: "1678084237667", arg1: "4" });
  assert.deepEqual(Buffer.from(HEARTBEAT_BYTES), heartbeat);
  const decodedHeartbeat = decodeSimpleCmd(HEARTBEAT_BYTES);
  assert.equal(decodedHeartbeat.cmd, "测延时");
  assert.equal(decodedHeartbeat.arg, "1678084237667");
  assert.equal(decodedHeartbeat.arg1, "4");

  const exit = encodeSimpleCmd({ cmd: "用户主动退出" });
  assert.deepEqual(Buffer.from(EXIT_BYTES), exit);
  assert.equal(decodeSimpleCmd(EXIT_BYTES).cmd, "用户主动退出");
});

test("buildPackedDataCmd encodes encodeURI(packedData) as raw utf8 data", () => {
  const packedData = "ab+/cd==?x=1&y=中文";
  const sdpInfo = { local: { v: "1" }, user: { u: "u" } };
  const decoded = decodeSimpleCmd(buildPackedDataCmd(packedData, sdpInfo));
  assert.equal(decoded.cmd, "PackedData");
  assert.equal(decoded.arg, JSON.stringify(sdpInfo));
  assert.deepEqual(decoded.data, Buffer.from(encodeURI(packedData), "utf8"));
  assert.notDeepEqual(decoded.data, Buffer.from(packedData, "utf8"));
});

test("buildPackedDataCmd accepts a pre-serialized sdpInfo string", () => {
  const decoded = decodeSimpleCmd(buildPackedDataCmd("xyz", "{\"k\":1}"));
  assert.equal(decoded.arg, "{\"k\":1}");
  assert.equal(decoded.data.toString("utf8"), "xyz");
});

test("buildAuthV2Cmd and buildBusinessDataConfirmCmd", () => {
  const auth = decodeSimpleCmd(buildAuthV2Cmd({ local: {} }));
  assert.equal(auth.cmd, "authV2");
  assert.equal(auth.arg, "{\"local\":{}}");

  const confirm = decodeSimpleCmd(buildBusinessDataConfirmCmd(42));
  assert.equal(confirm.cmd, "BusinessDataConfirm");
  assert.equal(confirm.arg, "42");
});

test("buildPlayerInfo requires playerRole and keeps string ids", () => {
  assert.equal(buildPlayerInfo(null), null);
  assert.equal(buildPlayerInfo({ playerId: "p" }), null);
  assert.equal(buildPlayerInfo({ playerId: "p", playerRole: "" }), null);
  assert.equal(buildPlayerInfo({ playerId: "p", playerRole: "0" }).playerRole, 0);
  assert.deepEqual(buildPlayerInfo({ userId: "u1", playerId: "p1", playerRole: "2" }), {
    accountId: "u1",
    playerId: "p1",
    playerRole: 2,
  });
});

test("detectOs mirrors the H5 SDK helper", () => {
  assert.equal(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131"), "WINDOWS");
  assert.equal(detectOs("Mozilla/5.0 (X11; Linux x86_64) Chrome/131"), "LINUX");
  assert.equal(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "MAC");
  assert.equal(detectOs("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"), "IOS");
  assert.equal(detectOs("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"), "IPAD");
  assert.equal(detectOs("Mozilla/5.0 (Linux; Android 14; Pixel 8)"), "ANDROID");
  assert.equal(detectOs("curl/8"), "");
});

test("buildSDPInfo matches getSDPInfo shape", () => {
  const sdkData = {
    auth: "a",
    packedData: "p",
    verify: "v",
    userId: "user-1",
    gsmToken: "gsm-token",
    playerId: "player-1",
    playerRole: "3",
  };
  const info = buildSDPInfo(sdkData, {
    width: 2560,
    height: 1440,
    codecType: 18,
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131",
    net: "wifi",
  });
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
      screen_width: 2560,
      screen_height: 1440,
    },
    user: { u: "user-1", t: "gsm-token", p: "player-1", r: 3 },
    function: { tr_file_pb: 0, tr_json_pb: 0, input_ver: [1, 2, 3], support_cmd_v2: true },
    net: { t: "wifi" },
  });
});

test("buildSDPInfo without player info uses empty p/r and defaults", () => {
  const info = buildSDPInfo({ userId: "u", gsmToken: "t", auth: "a", packedData: "p", verify: "v" }, {
    os: "Linux",
  });
  assert.equal(info.user.p, "");
  assert.equal(info.user.r, "");
  assert.equal(info.local.os, "Linux");
  assert.equal(info.local.screen_width, 1920);
  assert.equal(info.local.screen_height, 1080);
  assert.equal(info.local.decode, 18);
  assert.equal(info.net.t, "connected");
});

test("buildBizData returns the JSON string the official getBizData() sends", () => {
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const biz = buildBizData({
    ua,
    pingResults: [
      { nodeId: "n1", pingResult: "42.9s" },
      { nodeId: 2001010, pingResult: 15 },
    ],
  });
  assert.equal(typeof biz, "string");
  assert.equal(biz, JSON.stringify(JSON.parse(biz)));
  const parsed = JSON.parse(biz);
  assert.equal(parsed.btype, "");
  assert.equal(parsed.os, "WINDOWS");
  assert.equal(parsed.osVer, " Chrome/131.0.0.0 Safari/537.36");
  assert.equal(parsed.clientVer, WELINK.clientVer);
  assert.equal(parsed.osCategory, "H5");
  assert.equal(parsed.isOneLine, 1);
  assert.equal(parsed.extSDK, "{\"certHash\":true}");
  // Official code JSON.stringify()s the extSDK string too, so parsed.extSDK
  // stays a JSON string (not an object).
  assert.equal(typeof parsed.extSDK, "string");
  assert.deepEqual(parsed.ping, [
    { nodeId: "n1", result: 42 },
    { nodeId: 2001010, result: 15 },
  ]);

  const noPing = buildBizDataObject({ ua, os: "CUSTOM" });
  assert.equal(noPing.os, "CUSTOM");
  assert.equal("ping" in noPing, false);
});

test("buildBizData uses the Firefox split(\")\")[1] slice like the H5 SDK", () => {
  const ua = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";
  const parsed = JSON.parse(buildBizData({ ua }));
  assert.equal(parsed.osVer, " Gecko/20100101 Firefox/130.0");
});

test("buildCmdLine matches the official template", () => {
  assert.equal(
    buildCmdLine(),
    "-CloudGamePlatform=Windows -fps=60 -Dpi=96 -DeviceScreenResolution=1920x1080 -Device=Windows -SkipSplash -IsWeb=1",
  );
  assert.equal(
    buildCmdLine({ platform: "Linux", fps: 30, dpi: 120, width: 1280, height: 720 }),
    "-CloudGamePlatform=Linux -fps=30 -Dpi=120 -DeviceScreenResolution=1280x720 -Device=Linux -SkipSplash -IsWeb=1",
  );
});

test("buildLaunchParams applies gear defaults and validation", () => {
  const defaults = buildLaunchParams();
  assert.deepEqual(defaults, {
    tenantKey: WELINK.tenantKey,
    gameId: WELINK.gameId,
    resolution: "1920x1080",
    bitRate: 10000,
    fps: 60,
    codecType: 18,
    version: "v1.0",
    cmdLine:
      "-CloudGamePlatform=Windows -fps=60 -Dpi=96 -DeviceScreenResolution=1920x1080 -Device=Windows -SkipSplash -IsWeb=1",
  });
  assert.equal(buildLaunchParams({ bitRateGear: 1 }).bitRate, 10000);
  assert.equal(buildLaunchParams({ bitRateGear: 2 }).bitRate, 8000);
  assert.equal(buildLaunchParams({ bitRateGear: "2", bitRate: 4500 }).bitRate, 4500);
  assert.equal(buildLaunchParams({ width: 1600, height: 900 }).resolution, "1600x900");
  assert.throws(() => buildLaunchParams({ bitRateGear: 3 }), /unknown bitrate gear/);
  assert.throws(() => buildLaunchParams({ bitRate: 0 }), /invalid bitRate/);
  assert.throws(() => buildLaunchParams({ bitRate: "abc" }), /invalid bitRate/);
  assert.throws(() => buildLaunchParams({ width: 0 }), /invalid resolution/);
  assert.throws(() => buildLaunchParams({ height: 10.5 }), /invalid resolution/);
  assert.throws(() => buildLaunchParams({ fps: 0 }), /invalid fps/);
  assert.throws(() => buildLaunchParams({ dpi: -1 }), /invalid dpi/);
});

const OPUS_OFFER = [
  "v=0",
  "m=audio 9 RTP/AVP 111",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "",
].join("\r\n");

test("mungeOfferForWerift appends ;stereo=1 once and keeps CRLF", () => {
  const munged = mungeOfferForWerift(OPUS_OFFER);
  assert.ok(munged.includes("a=fmtp:111 minptime=10;useinbandfec=1;stereo=1\r\n"));
  assert.equal(mungeOfferForWerift(munged), munged);
  assert.ok(mungeOfferForWerift(OPUS_OFFER.replace(/\r\n/g, "\n")).includes(";stereo=1\n"));
});

test("mungeOfferForWerift leaves non-opus and fmpt-less SDP untouched", () => {
  const noOpus = "v=0\r\nm=video 9 RTP/AVP 102\r\na=rtpmap:102 H264/90000\r\n";
  assert.equal(mungeOfferForWerift(noOpus), noOpus);
  const noFmtp = "v=0\r\nm=audio 9 RTP/AVP 111\r\na=rtpmap:111 opus/48000/2\r\n";
  assert.equal(mungeOfferForWerift(noFmtp), noFmtp);
  const already = "v=0\r\nm=audio 9 RTP/AVP 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;stereo=1\r\n";
  assert.equal(mungeOfferForWerift(already), already);
});

test("rewriteAnswerCandidates rewrites every IPv4 and host port on candidate lines", () => {
  const answer = [
    "v=0",
    "c=IN IP4 10.0.0.1",
    "a=candidate:1 1 udp 2122260223 10.0.0.1 12345 typ host generation 0 ufrag abc",
    "a=candidate:2 1 udp 1686052607 192.168.1.5 54321 typ srflx raddr 10.0.0.1 rport 12345",
    "a=end-of-candidates",
    "",
  ].join("\r\n");
  const rewritten = rewriteAnswerCandidates(answer, "1.2.3.4", "7000");
  const lines = rewritten.split("\r\n");
  assert.equal(lines[1], "c=IN IP4 10.0.0.1");
  assert.equal(
    lines[2],
    "a=candidate:1 1 udp 2122260223 1.2.3.4 7000 typ host generation 0 ufrag abc",
  );
  assert.equal(
    lines[3],
    "a=candidate:2 1 udp 1686052607 1.2.3.4 7000 typ srflx raddr 1.2.3.4 rport 12345",
  );
  assert.equal(lines[4], "a=end-of-candidates");
  assert.ok(rewritten.endsWith("\r\n"));
});

test("rewriteAnswerCandidates supports a custom marker and LF endings", () => {
  const sdp = "v=0\nx=candidate:1 1 udp 1 10.1.2.3 5000 typ host\na=candidate:1 1 udp 1 10.1.2.3 5000 typ host\n";
  const out = rewriteAnswerCandidates(sdp, "9.9.9.9", "6000", "x=candidate");
  assert.ok(out.includes("x=candidate:1 1 udp 1 9.9.9.9 6000 typ host"));
  assert.ok(out.includes("\na=candidate:1 1 udp 1 10.1.2.3 5000 typ host"));
  assert.ok(!out.includes("\r"));
});

test("appendCandidatesToFirstMedia inserts into first m= section and strips candidate:", () => {
  const sdp = ["v=0", "m=video 9 RTP/AVP 102", "a=rtpmap:102 H264/90000", "m=audio 9 RTP/AVP 111", "a=rtpmap:111 opus/48000/2", ""].join(
    "\r\n",
  );
  const out = appendCandidatesToFirstMedia(sdp, [
    "candidate:1 1 udp 1 10.0.0.2 5000 typ host",
    "2 1 udp 2 10.0.0.2 5001 typ host",
  ]);
  const lines = out.split("\r\n");
  assert.deepEqual(lines.slice(0, 7), [
    "v=0",
    "m=video 9 RTP/AVP 102",
    "a=rtpmap:102 H264/90000",
    "a=candidate:1 1 udp 1 10.0.0.2 5000 typ host",
    "a=candidate:2 1 udp 2 10.0.0.2 5001 typ host",
    "m=audio 9 RTP/AVP 111",
    "a=rtpmap:111 opus/48000/2",
  ]);
  assert.equal(appendCandidatesToFirstMedia(sdp, []), sdp);
});

test("appendCandidatesToFirstMedia appends at end when there is no m= line", () => {
  const out = appendCandidatesToFirstMedia("v=0\r\n", ["candidate:1 1 udp 1 10.0.0.2 5000 typ host"]);
  assert.ok(out.includes("a=candidate:1 1 udp 1 10.0.0.2 5000 typ host"));
});

test("interpretServerCommand maps every server command", () => {
  assert.deepEqual(interpretServerCommand({ cmd: "protoVersion" }), { action: "packedData" });
  assert.deepEqual(interpretServerCommand({ cmd: "来自游戏的数据", arg: "abc" }), {
    action: "confirm",
    arg: "abc",
  });
  assert.deepEqual(interpretServerCommand({ cmd: "BusinessData", arg: "1" }), {
    action: "confirm",
    arg: "1",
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
  assert.equal(interpretServerCommand({ cmd: "启动进度", arg: "其他" }).stage, "unknown");

  assert.deepEqual(interpretServerCommand({ cmd: "回测延时", arg: "17" }), {
    action: "heartbeat_ack",
    arg: "17",
  });

  assert.equal(interpretServerCommand({ cmd: "GameRestartV2", arg: "1-msg", arg1: "hello" }).code, 1);
  assert.equal(interpretServerCommand({ cmd: "GameRestartV2", arg: "1", arg1: "hello" }).message, "hello");
  const restartV1 = interpretServerCommand({ cmd: "GameRestart", arg: "2-restarting" });
  assert.equal(restartV1.action, "restart");
  assert.equal(restartV1.code, 2);
  assert.equal(restartV1.message, "restarting");

  const exitV2 = interpretServerCommand({ cmd: "GameExitV2", arg: "3", arg1: "bye" });
  assert.equal(exitV2.action, "exit");
  assert.equal(exitV2.code, 3);
  assert.equal(exitV2.message, "bye");

  const exitV1 = interpretServerCommand({ cmd: "GameExit", arg: "4-ended" });
  assert.equal(exitV1.code, 4);
  assert.equal(exitV1.message, "ended");

  const offline = interpretServerCommand({ cmd: "Offline", arg: "5" });
  assert.equal(offline.action, "exit");
  assert.equal(offline.code, 5);
  assert.equal(offline.message, "5");

  assert.equal(interpretServerCommand({ cmd: "踢下线", arg: "6-kicked" }).action, "exit");
  assert.equal(interpretServerCommand({ cmd: "keepLive" }).action, "keepLive");
  assert.equal(interpretServerCommand({ cmd: "RestartGame" }).action, "restart_success");
  assert.equal(interpretServerCommand({ cmd: "GSProxyHeartbeat" }).action, "gs_proxy_heartbeat");
  assert.equal(interpretServerCommand({ cmd: "OpenAudio" }).action, "open_audio");
  assert.equal(interpretServerCommand({ cmd: "CloseAudio" }).action, "close_audio");
  const unknown = interpretServerCommand({ cmd: "WhatIsThis", arg: "1" });
  assert.equal(unknown.action, "ignore");
  assert.equal(unknown.cmd, "WhatIsThis");
  assert.equal(interpretServerCommand(null).action, "ignore");
});
