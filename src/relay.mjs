import dgram from "node:dgram";

function normalizePorts(ports) {
  const out = [];
  for (const port of ports || []) {
    const n = Number(port);
    if (!Number.isInteger(n) || n <= 0 || n > 65535) continue;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

// Forwards decrypted RTP packets (already serialized by werift) over plain
// UDP to local listeners that ffplay/ffmpeg opened according to the generated
// playback SDP.
export class RtpRelay {
  constructor(options = {}) {
    this.socketFactory = options.socketFactory || (() => dgram.createSocket("udp4"));
    this.host = options.host || "127.0.0.1";
    this.onError = options.onError || (() => {});
    this.socket = null;
    this.targets = { video: [], audio: [] };
    this.stats = {
      video: { packets: 0, bytes: 0, datagrams: 0 },
      audio: { packets: 0, bytes: 0, datagrams: 0 },
    };
  }

  setTargets(targets = {}) {
    this.targets = {
      video: normalizePorts(targets.video),
      audio: normalizePorts(targets.audio),
    };
    return this;
  }

  addTarget(kind, port) {
    if (kind !== "video" && kind !== "audio") throw new Error(`unknown media kind: ${kind}`);
    const n = Number(port);
    if (!Number.isInteger(n) || n <= 0 || n > 65535) throw new Error(`invalid ${kind} port: ${port}`);
    if (!this.targets[kind].includes(n)) this.targets[kind].push(n);
    return this;
  }

  start() {
    if (this.socket) return this;
    const socket = this.socketFactory();
    this.socket = socket;
    if (typeof socket.on === "function") {
      socket.on("error", (err) => this.onError(err));
    }
    return this;
  }

  send(kind, packet) {
    if (kind !== "video" && kind !== "audio") return 0;
    const buf = Buffer.isBuffer(packet) ? packet : Buffer.from(packet);
    const ports = this.targets[kind];
    if (!ports || ports.length === 0) return 0;
    this.start();
    const stats = this.stats[kind];
    stats.packets += 1;
    stats.bytes += buf.length;
    for (const port of ports) {
      stats.datagrams += 1;
      try {
        this.socket.send(buf, port, this.host, (err) => {
          if (err) this.onError(err);
        });
      } catch (err) {
        this.onError(err);
      }
    }
    return ports.length;
  }

  close() {
    return new Promise((resolve) => {
      const socket = this.socket;
      this.socket = null;
      if (!socket) {
        resolve();
        return;
      }
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
