import { test } from "node:test";
import assert from "node:assert/strict";
import { RtpRelay } from "../src/relay.mjs";

function fakeSocketFactory({ sendError = null, failOnClose = false } = {}) {
  const sockets = [];
  const factory = () => {
    const socket = {
      sent: [],
      closed: false,
      handlers: {},
      on(event, handler) {
        this.handlers[event] = handler;
        return this;
      },
      send(buf, port, host, cb) {
        this.sent.push({ buf: Buffer.from(buf), port, host });
        if (cb) cb(sendError);
      },
      close(cb) {
        this.closed = true;
        if (failOnClose) throw new Error("close failed");
        if (cb) cb();
      },
    };
    sockets.push(socket);
    return socket;
  };
  factory.sockets = sockets;
  return factory;
}

test("RtpRelay.setTargets normalizes ports and dedupes", () => {
  const relay = new RtpRelay();
  relay.setTargets({ video: [5004, "5004", 0, -1, "bad", 70000, 5014], audio: ["5006", 5006] });
  assert.deepEqual(relay.targets.video, [5004, 5014]);
  assert.deepEqual(relay.targets.audio, [5006]);
  relay.setTargets();
  assert.deepEqual(relay.targets, { video: [], audio: [] });
});

test("RtpRelay.addTarget validates kind and port and dedupes", () => {
  const relay = new RtpRelay();
  relay.addTarget("video", 5004);
  relay.addTarget("video", "5004");
  relay.addTarget("video", 5014);
  relay.addTarget("audio", 5006);
  assert.deepEqual(relay.targets.video, [5004, 5014]);
  assert.deepEqual(relay.targets.audio, [5006]);
  assert.throws(() => relay.addTarget("data", 1), /unknown media kind: data/);
  assert.throws(() => relay.addTarget("video", 0), /invalid video port: 0/);
  assert.throws(() => relay.addTarget("audio", 70000), /invalid audio port: 70000/);
});

test("RtpRelay.send drops packets when no targets are configured", () => {
  const factory = fakeSocketFactory();
  const relay = new RtpRelay({ socketFactory: factory });
  assert.equal(relay.send("video", Buffer.from([1, 2, 3])), 0);
  assert.equal(relay.send("audio", Buffer.from([1, 2, 3])), 0);
  assert.equal(relay.send("other", Buffer.from([1, 2, 3])), 0);
  assert.equal(factory.sockets.length, 0);
  assert.equal(relay.stats.video.packets, 0);
});

test("RtpRelay.send forwards to every target and tracks stats", () => {
  const factory = fakeSocketFactory();
  const relay = new RtpRelay({ socketFactory: factory, host: "127.0.0.9" });
  relay.setTargets({ video: [5004, 5014], audio: [5006] });
  const packet = Buffer.from([0x80, 0x60, 0x00, 0x01, 0x02]);

  assert.equal(relay.send("video", packet), 2);
  assert.equal(relay.send("video", new Uint8Array([9, 8, 7])), 2);
  assert.equal(relay.send("audio", packet), 1);

  const socket = factory.sockets[0];
  assert.equal(factory.sockets.length, 1);
  assert.equal(socket.sent.length, 5);
  assert.deepEqual(
    socket.sent.map((s) => s.port),
    [5004, 5014, 5004, 5014, 5006],
  );
  assert.ok(socket.sent.every((s) => s.host === "127.0.0.9"));
  assert.deepEqual(socket.sent[0].buf, packet);
  assert.deepEqual(socket.sent[1].buf, packet);
  assert.deepEqual(socket.sent[2].buf, Buffer.from([9, 8, 7]));
  assert.deepEqual(relay.stats, {
    video: { packets: 2, bytes: 8, datagrams: 4 },
    audio: { packets: 1, bytes: 5, datagrams: 1 },
  });
});

test("RtpRelay reports socket and send errors via onError", async () => {
  const sendError = new Error("send failed");
  const factory = fakeSocketFactory({ sendError });
  const errors = [];
  const relay = new RtpRelay({
    socketFactory: factory,
    onError: (err) => errors.push(err),
  });
  relay.addTarget("video", 5004);
  relay.send("video", Buffer.from([1]));
  assert.deepEqual(errors, [sendError]);

  const socketError = new Error("udp error");
  factory.sockets[0].handlers.error(socketError);
  assert.deepEqual(errors, [sendError, socketError]);
});

test("RtpRelay.close is safe before start and closes the socket once", async () => {
  const factory = fakeSocketFactory();
  const relay = new RtpRelay({ socketFactory: factory });
  await relay.close();
  await relay.close();
  assert.equal(factory.sockets.length, 0);

  relay.addTarget("audio", 5006);
  relay.send("audio", Buffer.from([1]));
  assert.equal(factory.sockets.length, 1);
  await relay.close();
  assert.equal(factory.sockets[0].closed, true);
  assert.equal(relay.socket, null);
  await relay.close();
  assert.equal(factory.sockets.length, 1);
});

test("RtpRelay.close resolves even if the socket close throws", async () => {
  const factory = fakeSocketFactory({ failOnClose: true });
  const relay = new RtpRelay({ socketFactory: factory });
  relay.addTarget("video", 5004);
  relay.send("video", Buffer.from([1]));
  await relay.close();
  assert.equal(factory.sockets[0].closed, true);
});
