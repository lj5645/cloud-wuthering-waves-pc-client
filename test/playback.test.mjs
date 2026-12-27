import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildPlaybackSdp,
  buildPlayerArgs,
  buildRecorderArgs,
  findBundledMediaTool,
  parseAnswerMedia,
  resolveMediaCommand,
  spawnMediaProcess,
  spawnPlayer,
  spawnRecorder,
  stopMediaProcess,
  writeSdpFile,
} from "../src/playback.mjs";

const ANSWER_SDP = [
  "v=0",
  "o=- 1 1 IN IP4 1.2.3.4",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0 1 2",
  "m=video 9 UDP/TLS/RTP/SAVPF 102 103",
  "c=IN IP4 1.2.3.4",
  "a=mid:0",
  "a=rtpmap:102 H264/90000",
  "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
  "a=rtpmap:103 rtx/90000",
  "a=fmtp:103 apt=102",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111 8",
  "c=IN IP4 1.2.3.4",
  "a=mid:1",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "a=rtpmap:8 PCMA/8000",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "a=mid:2",
  "",
].join("\r\n");

test("parseAnswerMedia extracts video/audio codecs and excludes rtx/red/fec/cn", () => {
  const media = parseAnswerMedia(ANSWER_SDP);
  assert.equal(media.video.proto, "UDP/TLS/RTP/SAVPF");
  assert.deepEqual(media.video.fmts, ["102", "103"]);
  assert.deepEqual(
    media.video.codecs.map((c) => c.pt),
    ["102"],
  );
  assert.equal(media.video.codecs[0].rtpmapLine, "a=rtpmap:102 H264/90000");
  assert.match(media.video.codecs[0].fmtpLine, /^a=fmtp:102 /);

  assert.deepEqual(
    media.audio.codecs.map((c) => c.pt),
    ["111", "8"],
  );
  assert.equal(media.audio.codecs[0].rtpmapLine, "a=rtpmap:111 opus/48000/2");
  assert.equal(media.audio.codecs[1].fmtpLine, null);
  assert.equal("application" in media, false);
});

test("parseAnswerMedia keeps all fmts when every rtpmap is excluded", () => {
  const sdp = [
    "v=0",
    "m=video 9 UDP/TLS/RTP/SAVPF 103",
    "a=rtpmap:103 rtx/90000",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10",
    "",
  ].join("\r\n");
  const media = parseAnswerMedia(sdp);
  assert.equal(media.video.codecs.length, 1);
  assert.equal(media.video.codecs[0].pt, "103");
  assert.equal(media.video.codecs[0].rtpmapLine, "a=rtpmap:103 rtx/90000");
  assert.deepEqual(media.audio.codecs.map((c) => c.pt), ["111"]);
});

test("parseAnswerMedia tolerates empty input", () => {
  assert.deepEqual(parseAnswerMedia(""), {});
  assert.deepEqual(parseAnswerMedia(null), {});
});

test("buildPlaybackSdp produces a recvonly local SDP with the chosen ports", () => {
  const sdp = buildPlaybackSdp({ answerSdp: ANSWER_SDP, videoPort: 5004, audioPort: 5006 });
  const lines = sdp.split("\r\n");
  assert.equal(lines[0], "v=0");
  assert.equal(lines[1], "o=- 0 0 IN IP4 127.0.0.1");
  assert.equal(lines[2], "s=cloud-wuthering-waves-pc-client");
  assert.equal(lines[3], "c=IN IP4 127.0.0.1");
  assert.equal(lines[4], "t=0 0");
  assert.ok(lines.includes("m=video 5004 RTP/AVP 102"));
  assert.ok(lines.includes("m=audio 5006 RTP/AVP 111 8"));
  assert.ok(lines.includes("a=recvonly"));
  assert.ok(lines.includes("a=rtpmap:102 H264/90000"));
  assert.ok(lines.includes("a=rtpmap:111 opus/48000/2"));
  assert.ok(lines.includes("a=rtpmap:8 PCMA/8000"));
  assert.ok(!sdp.includes("rtx"));
  assert.ok(!sdp.includes("m=application"));
  const firstVideo = sdp.indexOf("m=video");
  const firstAudio = sdp.indexOf("m=audio");
  assert.ok(firstVideo >= 0 && firstAudio > firstVideo);
  assert.ok(sdp.endsWith("\r\n"));
});

test("buildPlaybackSdp honors host/ports and validates input", () => {
  const custom = buildPlaybackSdp({
    answerSdp: ANSWER_SDP,
    videoPort: 6000,
    audioPort: 6002,
    host: "0.0.0.0",
  });
  assert.ok(custom.includes("o=- 0 0 IN IP4 0.0.0.0"));
  assert.ok(custom.includes("c=IN IP4 0.0.0.0"));
  assert.ok(custom.includes("m=video 6000 RTP/AVP 102"));
  assert.ok(custom.includes("m=audio 6002 RTP/AVP 111 8"));

  assert.throws(
    () => buildPlaybackSdp({ answerSdp: ANSWER_SDP, videoPort: 0, audioPort: 5006 }),
    /invalid video RTP port/,
  );
  assert.throws(
    () => buildPlaybackSdp({ answerSdp: ANSWER_SDP, videoPort: 5004, audioPort: 70000 }),
    /invalid audio RTP port/,
  );
  assert.throws(
    () => buildPlaybackSdp({ answerSdp: "v=0\r\n", videoPort: 5004, audioPort: 5006 }),
    /no usable video\/audio media/,
  );
});

test("buildPlaybackSdp skips a media kind missing from the answer", () => {
  const audioOnly = ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=rtpmap:111 opus/48000/2", ""].join("\r\n");
  const sdp = buildPlaybackSdp({ answerSdp: audioOnly, videoPort: 5004, audioPort: 5006 });
  assert.ok(!sdp.includes("m=video"));
  assert.ok(sdp.includes("m=audio 5006 RTP/AVP 111"));
});

test("writeSdpFile creates parent directories", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playback-test-"));
  try {
    const file = path.join(dir, "nested", "player.sdp");
    writeSdpFile(file, "v=0\r\n");
    assert.equal(fs.readFileSync(file, "utf8"), "v=0\r\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildPlayerArgs uses low-delay flags and the sdp path", () => {
  const args = buildPlayerArgs("/tmp/player.sdp");
  assert.ok(args.includes("-hide_banner"));
  assert.ok(args.includes("-protocol_whitelist"));
  assert.ok(args.includes("file,udp,rtp"));
  assert.ok(args.includes("-fflags"));
  assert.ok(args.includes("nobuffer"));
  assert.ok(args.includes("-flags"));
  assert.ok(args.includes("low_delay"));
  assert.equal(args[args.length - 1], "/tmp/player.sdp");
});

test("buildRecorderArgs inserts extra args before -i and copies to output", () => {
  const args = buildRecorderArgs("/tmp/rec.sdp", "/tmp/out.mkv", { extraArgs: ["-t", "5"] });
  const inputIdx = args.indexOf("-i");
  assert.ok(inputIdx > 0);
  assert.equal(args[inputIdx + 1], "/tmp/rec.sdp");
  assert.equal(args[args.indexOf("-t") + 1], "5");
  assert.ok(args.indexOf("-t") < inputIdx);
  assert.equal(args[args.indexOf("-c") + 1], "copy");
  assert.equal(args[args.length - 1], "/tmp/out.mkv");
  assert.ok(args.includes("-y"));
});

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.killed = false;
    this.killSignals = [];
  }
  kill(signal) {
    this.killed = true;
    this.killSignals.push(signal);
    if (this.exitCode === null && this.signalCode === null) {
      this.signalCode = signal;
      this.emit("exit", null, signal);
    }
    return true;
  }
}

test("spawnMediaProcess resolves exit info and logs ENOENT errors", async () => {
  const child = new FakeChild();
  let spawnArgs;
  const proc = spawnMediaProcess({
    command: "ffplay",
    args: ["a", "b"],
    label: "player",
    spawnImpl: (command, args, options) => {
      spawnArgs = { command, args, options };
      return child;
    },
  });
  assert.equal(proc.child, child);
  assert.equal(spawnArgs.command, "ffplay");
  assert.deepEqual(spawnArgs.args, ["a", "b"]);
  assert.deepEqual(spawnArgs.options, { stdio: ["ignore", "inherit", "inherit"] });
  child.emit("exit", 0, null);
  assert.deepEqual(await proc.exit, { code: 0, signal: null });

  const missing = new FakeChild();
  const logs = [];
  const failed = spawnMediaProcess({
    command: "ffplay",
    args: [],
    label: "player",
    log: (line) => logs.push(line),
    spawnImpl: () => missing,
  });
  const err = Object.assign(new Error("spawn ffplay ENOENT"), { code: "ENOENT" });
  missing.emit("error", err);
  const info = await failed.exit;
  assert.equal(info.error, err);
  assert.equal(info.code, null);
  assert.equal(info.signal, null);
  assert.ok(logs.some((line) => line.includes("找不到命令")));

  const otherLogs = [];
  const other = new FakeChild();
  const otherProc = spawnMediaProcess({
    command: "ffmpeg",
    args: [],
    label: "recorder",
    log: (line) => otherLogs.push(line),
    spawnImpl: () => other,
  });
  const otherErr = new Error("boom");
  other.emit("error", otherErr);
  assert.equal((await otherProc.exit).error, otherErr);
  assert.ok(otherLogs.some((line) => line.includes("进程错误: boom")));
});

test("spawnMediaProcess handles synchronous spawn failures", async () => {
  const logs = [];
  const err = new Error("sync fail");
  const proc = spawnMediaProcess({
    command: "nope",
    args: [],
    label: "player",
    log: (line) => logs.push(line),
    spawnImpl: () => {
      throw err;
    },
  });
  assert.equal(proc.child, null);
  const info = await proc.exit;
  assert.equal(info.error, err);
  assert.equal(info.code, null);
  assert.equal(info.signal, null);
  assert.ok(logs.some((line) => line.includes("启动失败: sync fail")));
});

test("spawnPlayer and spawnRecorder build commands and arguments", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playback-test-"));
  try {
    let captured;
    const playerChild = new FakeChild();
    const player = spawnPlayer({
      command: "mpv",
      sdpPath: path.join(dir, "player.sdp"),
      spawnImpl: (command, args) => {
        captured = { command, args };
        return playerChild;
      },
    });
    assert.equal(captured.command, "mpv");
    assert.equal(captured.args[captured.args.length - 1], path.join(dir, "player.sdp"));
    playerChild.emit("exit", 3, null);
    assert.deepEqual(await player.exit, { code: 3, signal: null });

    const recorderChild = new FakeChild();
    const out = path.join(dir, "sub", "rec.mkv");
    const recorder = spawnRecorder({
      command: "ffmpeg",
      sdpPath: path.join(dir, "rec.sdp"),
      outputPath: out,
      extraArgs: ["-t", "2"],
      spawnImpl: (command, args) => {
        captured = { command, args };
        return recorderChild;
      },
    });
    assert.equal(captured.command, "ffmpeg");
    assert.ok(captured.args.includes("-t"));
    assert.equal(captured.args[captured.args.length - 1], path.resolve(out));
    assert.equal(fs.existsSync(path.dirname(path.resolve(out))), true);
    recorderChild.emit("exit", 0, null);
    assert.deepEqual(await recorder.exit, { code: 0, signal: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveMediaCommand prefers bundled ffplay/ffmpeg on Windows", () => {
  const root = path.join("/", "bundle");
  const bin = path.join(root, "ffmpeg", "bin");
  const existing = new Set([
    path.join(bin, "ffplay.exe"),
    path.join(bin, "ffmpeg.exe"),
  ]);
  const options = {
    platform: "win32",
    packageRoot: root,
    existsSync: (candidate) => existing.has(candidate),
  };
  assert.equal(findBundledMediaTool("ffplay", options), path.join(bin, "ffplay.exe"));
  assert.equal(findBundledMediaTool("ffmpeg", options), path.join(bin, "ffmpeg.exe"));
  assert.equal(findBundledMediaTool("ffprobe", options), null);
  assert.equal(resolveMediaCommand("ffplay", options), path.join(bin, "ffplay.exe"));
  assert.equal(resolveMediaCommand("ffmpeg", options), path.join(bin, "ffmpeg.exe"));
  assert.equal(resolveMediaCommand("FFPLAY.EXE", options), path.join(bin, "ffplay.exe"));
  assert.equal(resolveMediaCommand("mpv", options), "mpv");
  assert.equal(resolveMediaCommand("C:\\tools\\ffplay.exe", options), "C:\\tools\\ffplay.exe");
  assert.equal(resolveMediaCommand("/usr/bin/ffplay", options), "/usr/bin/ffplay");
});

test("resolveMediaCommand falls back to PATH names when no bundled copy exists", () => {
  const options = { platform: "win32", packageRoot: path.join("/", "empty"), existsSync: () => false };
  assert.equal(findBundledMediaTool("ffplay", options), null);
  assert.equal(resolveMediaCommand("ffplay", options), "ffplay");
  assert.equal(resolveMediaCommand("ffmpeg", options), "ffmpeg");
  assert.equal(resolveMediaCommand("", options), "");
  assert.equal(resolveMediaCommand(null, options), null);

  const root = path.join("/", "flat");
  const flatTool = path.join(root, "ffmpeg", "ffplay.exe");
  const flatOptions = {
    platform: "win32",
    packageRoot: root,
    existsSync: (candidate) => candidate === flatTool,
  };
  assert.equal(findBundledMediaTool("ffplay", flatOptions), flatTool);

  const linuxTool = path.join(root, "ffmpeg", "bin", "ffplay");
  assert.equal(
    findBundledMediaTool("ffplay", {
      platform: "linux",
      packageRoot: root,
      existsSync: (candidate) => candidate === linuxTool,
    }),
    linuxTool,
  );
});

test("spawnPlayer and spawnRecorder use the resolved command", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playback-test-"));
  try {
    let playerCommand;
    const playerChild = new FakeChild();
    const player = spawnPlayer({
      sdpPath: path.join(dir, "player.sdp"),
      resolveCommand: (command) => path.join(dir, "ffmpeg", "bin", `${command}.exe`),
      spawnImpl: (command) => {
        playerCommand = command;
        return playerChild;
      },
    });
    assert.equal(playerCommand, path.join(dir, "ffmpeg", "bin", "ffplay.exe"));
    playerChild.emit("exit", 0, null);
    assert.deepEqual(await player.exit, { code: 0, signal: null });

    let recorderInput;
    let recorderCommand;
    const recorderChild = new FakeChild();
    const recorder = spawnRecorder({
      sdpPath: path.join(dir, "rec.sdp"),
      outputPath: path.join(dir, "out.mkv"),
      resolveCommand: (command) => {
        recorderInput = command;
        return path.join(dir, "ffmpeg", "bin", `${command}.exe`);
      },
      spawnImpl: (command) => {
        recorderCommand = command;
        return recorderChild;
      },
    });
    assert.equal(recorderInput, "ffmpeg");
    assert.equal(recorderCommand, path.join(dir, "ffmpeg", "bin", "ffmpeg.exe"));
    recorderChild.emit("exit", 0, null);
    assert.deepEqual(await recorder.exit, { code: 0, signal: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stopMediaProcess kills running children once and tolerates null", () => {
  stopMediaProcess(null);
  const child = new FakeChild();
  stopMediaProcess(child);
  assert.deepEqual(child.killSignals, ["SIGTERM"]);
  stopMediaProcess(child);
  assert.deepEqual(child.killSignals, ["SIGTERM"]);

  const exited = new FakeChild();
  exited.exitCode = 0;
  stopMediaProcess(exited);
  assert.equal(exited.killed, false);

  const throwing = {
    exitCode: null,
    signalCode: null,
    killed: false,
    kill() {
      throw new Error("kill failed");
    },
  };
  assert.doesNotThrow(() => stopMediaProcess(throwing));
});
