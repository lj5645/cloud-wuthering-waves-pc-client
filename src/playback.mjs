import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXCLUDED_ENCODINGS = /^(rtx|flexfec|flexfec-03|ulpfec|red|cn)$/i;
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The Windows portable zip bundles FFmpeg under ffmpeg/bin. Prefer that copy
// for the default ffplay/ffmpeg names so playback does not depend on PATH.
export function findBundledMediaTool(tool, options = {}) {
  const name = String(tool ?? "").toLowerCase();
  if (name !== "ffplay" && name !== "ffmpeg") return null;
  const platform = options.platform ?? process.platform;
  const packageRoot = options.packageRoot ?? PACKAGE_ROOT;
  const existsSync = options.existsSync ?? fs.existsSync;
  const fileName = platform === "win32" ? `${name}.exe` : name;
  const candidates = [
    path.join(packageRoot, "ffmpeg", "bin", fileName),
    path.join(packageRoot, "ffmpeg", fileName),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveMediaCommand(command, options = {}) {
  if (typeof command !== "string") return command;
  const trimmed = command.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) return command;
  const lower = trimmed.toLowerCase();
  const tool =
    lower === "ffplay" || lower === "ffplay.exe"
      ? "ffplay"
      : lower === "ffmpeg" || lower === "ffmpeg.exe"
        ? "ffmpeg"
        : null;
  if (!tool) return command;
  return findBundledMediaTool(tool, options) ?? command;
}

// Parse the remote answer and keep only media sections/codecs that we relay
// as decrypted plain RTP (H264 / Opus).
export function parseAnswerMedia(sdp) {
  const lines = String(sdp ?? "").split(/\r?\n/);
  const sections = [];
  let current = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (line.startsWith("m=")) {
      const parts = line.slice(2).trim().split(/\s+/);
      current = {
        kind: parts[0] || "",
        port: parts[1] || "",
        proto: parts[2] || "",
        fmts: parts.slice(3),
        rtpmap: new Map(),
        fmtp: new Map(),
      };
      sections.push(current);
    } else if (current && line.startsWith("a=rtpmap:")) {
      const m = /^a=rtpmap:(\d+)\s+(\S+)/.exec(line);
      if (m) current.rtpmap.set(m[1], { line, encoding: m[2].split("/")[0] });
    } else if (current && line.startsWith("a=fmtp:")) {
      const m = /^a=fmtp:(\d+)\s*(.*)$/.exec(line);
      if (m) current.fmtp.set(m[1], line);
    }
  }
  const out = {};
  for (const kind of ["video", "audio"]) {
    const sec = sections.find((s) => s.kind === kind);
    if (!sec) continue;
    const codecs = [];
    for (const pt of sec.fmts) {
      const rtpmap = sec.rtpmap.get(pt);
      if (!rtpmap) continue;
      if (EXCLUDED_ENCODINGS.test(rtpmap.encoding)) continue;
      codecs.push({ pt, rtpmapLine: rtpmap.line, fmtpLine: sec.fmtp.get(pt) || null });
    }
    if (codecs.length === 0) {
      for (const pt of sec.fmts) {
        const rtpmap = sec.rtpmap.get(pt);
        codecs.push({
          pt,
          rtpmapLine: rtpmap ? rtpmap.line : null,
          fmtpLine: sec.fmtp.get(pt) || null,
        });
      }
    }
    out[kind] = {
      proto: sec.proto,
      fmts: sec.fmts,
      codecs,
    };
  }
  return out;
}

function normalizePort(port, kind) {
  const n = Number(port);
  if (!Number.isInteger(n) || n <= 0 || n > 65535) {
    throw new Error(`invalid ${kind} RTP port: ${port}`);
  }
  return n;
}

export function buildPlaybackSdp({ answerSdp, videoPort, audioPort, host = "127.0.0.1" }) {
  const media = parseAnswerMedia(answerSdp);
  const entries = [
    ["video", videoPort],
    ["audio", audioPort],
  ];
  const lines = [
    "v=0",
    `o=- 0 0 IN IP4 ${host}`,
    "s=cloud-wuthering-waves-pc-client",
    `c=IN IP4 ${host}`,
    "t=0 0",
  ];
  let mediaCount = 0;
  for (const [kind, port] of entries) {
    const m = media[kind];
    if (!m) continue;
    const validPort = normalizePort(port, kind);
    const pts = m.codecs.map((c) => c.pt).join(" ");
    if (!pts) continue;
    lines.push(`m=${kind} ${validPort} RTP/AVP ${pts}`);
    lines.push("a=recvonly");
    for (const codec of m.codecs) {
      if (codec.rtpmapLine) lines.push(codec.rtpmapLine);
      if (codec.fmtpLine) lines.push(codec.fmtpLine);
    }
    mediaCount += 1;
  }
  if (mediaCount === 0) {
    throw new Error("answer SDP has no usable video/audio media");
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function writeSdpFile(file, sdp) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, sdp, "utf8");
}

export function buildPlayerArgs(sdpPath) {
  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-protocol_whitelist",
    "file,udp,rtp",
    "-fflags",
    "nobuffer",
    "-flags",
    "low_delay",
    sdpPath,
  ];
}

export function buildRecorderArgs(sdpPath, outputPath, options = {}) {
  const extraArgs = Array.isArray(options.extraArgs) ? options.extraArgs : [];
  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-y",
    "-protocol_whitelist",
    "file,udp,rtp",
    "-fflags",
    "nobuffer",
    "-analyzeduration",
    "1000000",
    "-probesize",
    "1000000",
    ...extraArgs,
    "-i",
    sdpPath,
    "-c",
    "copy",
    outputPath,
  ];
}

export function spawnMediaProcess({ command, args, label, log = () => {}, spawnImpl = spawn }) {
  let child;
  try {
    child = spawnImpl(command, args, { stdio: ["ignore", "inherit", "inherit"] });
  } catch (err) {
    log(`[${label}] 启动失败: ${err?.message || err}`);
    return { child: null, exit: Promise.resolve({ error: err, code: null, signal: null }) };
  }
  const exit = new Promise((resolve) => {
    let settled = false;
    const finish = (info) => {
      if (settled) return;
      settled = true;
      resolve(info);
    };
    child.on("error", (err) => {
      if (err && err.code === "ENOENT") {
        log(
          `[${label}] 找不到命令 "${command}"；Windows 免安装包应自带 ffmpeg/ffplay，源码运行请安装 ffmpeg，或使用 --no-player / 不传 --record`,
        );
      } else {
        log(`[${label}] 进程错误: ${err?.message || err}`);
      }
      finish({ error: err, code: null, signal: null });
    });
    child.on("exit", (code, signal) => {
      log(`[${label}] 进程退出 code=${code} signal=${signal ?? ""}`);
      finish({ code, signal });
    });
  });
  return { child, exit };
}

export function spawnPlayer({
  command = "ffplay",
  sdpPath,
  log = () => {},
  spawnImpl = spawn,
  resolveCommand = resolveMediaCommand,
} = {}) {
  return spawnMediaProcess({
    command: resolveCommand(command),
    args: buildPlayerArgs(sdpPath),
    label: "player",
    log,
    spawnImpl,
  });
}

export function spawnRecorder({
  command = "ffmpeg",
  sdpPath,
  outputPath,
  extraArgs = [],
  log = () => {},
  spawnImpl = spawn,
  resolveCommand = resolveMediaCommand,
} = {}) {
  const resolved = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  return spawnMediaProcess({
    command: resolveCommand(command),
    args: buildRecorderArgs(sdpPath, resolved, { extraArgs }),
    label: "recorder",
    log,
    spawnImpl,
  });
}

export function stopMediaProcess(child) {
  if (!child) return;
  try {
    if (child.exitCode === null && child.signalCode === null && !child.killed) {
      child.kill("SIGTERM");
    }
  } catch {
    // ignore
  }
}
