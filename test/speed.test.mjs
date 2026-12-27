import { test } from "node:test";
import assert from "node:assert/strict";
import { WELINK } from "../src/constants.mjs";
import {
  dedupeLines,
  fetchSpeedConfig,
  md5Hex,
  measureSpeed,
  parseSpeedConfig,
  pingLine,
  speedConfigUrl,
  toNodeResult,
  toRegionDelayBody,
} from "../src/speed.mjs";

function jsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
  };
}

test("md5Hex matches known vectors and the hardcoded config path hash", () => {
  assert.equal(md5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(md5Hex(`${WELINK.speed.tenantKey}H5`), WELINK.speed.configPathHash);
});

test("speedConfigUrl computes md5(tenantKey + H5)", () => {
  const url = speedConfigUrl("https://cfg.example", "tenant-x", 1234);
  assert.equal(url, `https://cfg.example/ping/${md5Hex("tenant-xH5")}.html?t=1234`);
});

test("fetchSpeedConfig falls back to the backup host", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith("https://primary")) return jsonResponse({}, 503);
    return jsonResponse({ lines: [{ lineH5Addr: "a.example" }], pingNum: 3 });
  };
  const result = await fetchSpeedConfig({
    fetchImpl,
    hosts: ["https://primary", "https://backup"],
    tenantKey: "tk",
    now: 99,
  });
  assert.equal(calls.length, 2);
  assert.equal(result.host, "https://backup");
  assert.equal(result.config.lines.length, 1);
  assert.ok(calls[0].startsWith("https://primary/ping/"));
  assert.ok(calls[0].endsWith(".html?t=99"));
});

test("fetchSpeedConfig retries on thrown errors and rejects invalid configs", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith("https://one")) throw new Error("dns");
    if (url.startsWith("https://two")) return jsonResponse({ nope: true });
    return jsonResponse({ lines: [] });
  };
  const result = await fetchSpeedConfig({ fetchImpl, hosts: ["https://one", "https://two", "https://three"] });
  assert.equal(result.host, "https://three");
  assert.equal(calls.length, 3);
});

test("fetchSpeedConfig throws when every host fails", async () => {
  const fetchImpl = async () => {
    throw new Error("offline");
  };
  await assert.rejects(
    fetchSpeedConfig({ fetchImpl, hosts: ["https://a", "https://b"] }),
    /failed to fetch speed config from https:\/\/a, https:\/\/b: offline/,
  );
});

test("parseSpeedConfig applies official defaults and conversions", () => {
  const defaults = parseSpeedConfig(null);
  assert.deepEqual(defaults, {
    constants: {
      nodeRefreshMs: WELINK.speed.defaultNodeRefreshMs,
      pingTimeoutMs: WELINK.speed.defaultPingTimeoutMs,
      pingCount: WELINK.speed.defaultPingCount,
      pingMaxDownloadData: WELINK.speed.defaultPingMaxDownloadData,
    },
    lines: [],
  });

  const parsed = parseSpeedConfig({
    nodeRefreshTime: "2",
    pingNum: "3",
    pingMaxDownloadData: 2048,
    timeOut: 750,
    lines: [{ lineH5Addr: "x" }],
  });
  assert.equal(parsed.constants.nodeRefreshMs, 2 * 60 * 1000);
  assert.equal(parsed.constants.pingCount, 3);
  assert.equal(parsed.constants.pingMaxDownloadData, 2048);
  assert.equal(parsed.constants.pingTimeoutMs, 750);
  assert.equal(parsed.lines.length, 1);

  const invalid = parseSpeedConfig({
    nodeRefreshTime: 0,
    pingNum: -1,
    pingMaxDownloadData: "abc",
    timeOut: 0,
  });
  assert.deepEqual(invalid.constants, defaults.constants);
});

test("dedupeLines drops lines without lineH5Addr and dedupes by addr+nodeId", () => {
  const lines = dedupeLines([
    { lineH5Addr: "a", nodeId: "1" },
    { lineH5Addr: "a", nodeId: "1", extra: true },
    { lineH5Addr: "a", nodeId: "2" },
    { lineH5Addr: "b", nodeId: "1" },
    { nodeId: "3" },
    null,
    { lineH5Addr: "", nodeId: "4" },
  ]);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].extra, undefined);
  assert.deepEqual(
    lines.map((l) => `${l.lineH5Addr}:${l.nodeId}`),
    ["a:1", "a:2", "b:1"],
  );
});

test("toNodeResult keeps the lower ping per nodeId and strips address fields", () => {
  const out = toNodeResult([
    { nodeId: "n1", pingResult: 50, lineH5Addr: "a", lineH5Port: 1, nodeName: "first" },
    { nodeId: "n2", pingResult: 80, lineH5Addr: "b", nodeName: "two" },
    { nodeId: "n1", pingResult: 30, lineH5Addr: "c", nodeName: "lower" },
    { nodeId: 77, pingResult: 10, lineH5Addr: "d" },
    { nodeId: "77", pingResult: 10, lineH5Addr: "e", nodeName: "equal" },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].nodeName, "lower");
  assert.equal(out[0].pingResult, 30);
  assert.equal("lineH5Addr" in out[0], false);
  assert.equal("lineH5Port" in out[0], false);
  assert.equal(out[2].nodeName, "equal");
});

test("toRegionDelayBody maps pingResult to integer delay", () => {
  assert.deepEqual(toRegionDelayBody([{ nodeId: "a", pingResult: "42" }, { nodeId: 7, pingResult: 12.8 }]), [
    { nodeId: "a", delay: 42 },
    { nodeId: 7, delay: 12 },
  ]);
  assert.deepEqual(toRegionDelayBody(null), []);
});

test("pingLine averages pong RTTs and uses the official url/messages", async () => {
  let clock = 1000;
  let socket;
  const p = pingLine(
    (url) => {
      socket = {
        url,
        sent: [],
        closed: false,
        send(data) {
          this.sent.push(JSON.parse(data));
        },
        close() {
          this.closed = true;
        },
      };
      return socket;
    },
    { lineH5Addr: "node.example:8443", nodeId: "n1", lineId: "l1" },
    { pingCount: 2, timeoutMs: 5000, now: () => clock },
  );
  assert.equal(socket.url, "wss://node.example:8443/ws");
  socket.onopen();
  assert.deepEqual(socket.sent[0], { type: "ping", index: 0, ws_index: 0 });
  clock += 20;
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 0 }) });
  assert.deepEqual(socket.sent[1], { type: "ping", index: 1, ws_index: 0 });
  clock += 40;
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 1 }) });
  const result = await p;
  assert.equal(result.pingResult, 30);
  assert.equal(result.nodeId, "n1");
  assert.equal(result.lineH5Addr, "node.example:8443");
  assert.equal(socket.closed, true);
});

test("pingLine ignores malformed messages and unrelated types", async () => {
  let socket;
  let clock = 0;
  const p = pingLine(
    () => {
      socket = {
        sent: [],
        send(data) {
          this.sent.push(JSON.parse(data));
        },
        close() {},
      };
      return socket;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 1, timeoutMs: 5000, now: () => clock },
  );
  socket.onopen();
  socket.onmessage({ data: "not json" });
  socket.onmessage({ data: JSON.stringify({ type: "hello", index: 0 }) });
  clock += 7;
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 0 }) });
  const result = await p;
  assert.equal(result.pingResult, 7);
});

test("pingLine times out and resolves null when no pong arrives", async () => {
  let socket;
  const p = pingLine(
    () => {
      socket = {
        sent: [],
        send(data) {
          this.sent.push(JSON.parse(data));
        },
        close() {},
      };
      return socket;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 2, timeoutMs: 5 },
  );
  socket.onopen();
  const result = await p;
  assert.equal(result, null);
  assert.equal(socket.sent.length, 2);
  assert.equal(socket.sent[1].index, 1);
});

test("pingLine ignores duplicate and malformed pong indexes without advancing the ping sequence", async () => {
  let socket;
  let clock = 0;
  const p = pingLine(
    () => {
      socket = {
        sent: [],
        send(data) {
          this.sent.push(JSON.parse(data));
        },
        close() {},
      };
      return socket;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 2, timeoutMs: 5000, now: () => clock },
  );
  socket.onopen();
  assert.equal(socket.sent.length, 1);
  clock = 10;
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 0 }) });
  assert.equal(socket.sent.length, 2);
  assert.equal(socket.sent[1].index, 1);
  clock = 20;
  // Duplicate pong for an already-consumed index and null/out-of-range
  // indexes must not finish early, add RTT or send an extra ping.
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 0 }) });
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: null }) });
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 99 }) });
  assert.equal(socket.sent.length, 2);
  clock = 30;
  socket.onmessage({ data: JSON.stringify({ type: "pong", index: 1 }) });
  const result = await p;
  assert.equal(result.pingResult, 15);
});

test("pingLine resolves null when the socket never opens or closes before opening", async () => {
  let neverOpened;
  const timedOut = await pingLine(
    () => {
      neverOpened = {
        sent: [],
        closed: false,
        send(data) {
          this.sent.push(data);
        },
        close() {
          this.closed = true;
        },
      };
      return neverOpened;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 2, timeoutMs: 20 },
  );
  assert.equal(timedOut, null);
  assert.equal(neverOpened.closed, true);
  assert.equal(neverOpened.sent.length, 0);

  let socket;
  const p = pingLine(
    () => {
      socket = {
        sent: [],
        send(data) {
          this.sent.push(JSON.parse(data));
        },
        close() {},
      };
      return socket;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 2, timeoutMs: 5000 },
  );
  socket.onopen();
  assert.equal(socket.sent.length, 1);
  socket.onclose();
  assert.equal(await p, null);
});

test("pingLine resolves null on socket error and factory failures", async () => {
  let socket;
  const errored = pingLine(
    () => {
      socket = {
        send() {},
        close() {},
      };
      return socket;
    },
    { lineH5Addr: "a", nodeId: "n" },
    { pingCount: 3, timeoutMs: 5000 },
  );
  socket.onopen();
  socket.onerror();
  assert.equal(await errored, null);

  assert.equal(
    await pingLine(
      () => {
        throw new Error("bad url");
      },
      { lineH5Addr: "a", nodeId: "n" },
    ),
    null,
  );
  assert.equal(
    await pingLine(
      () => ({}),
      { lineH5Addr: "a", nodeId: "n" },
    ),
    null,
  );
});

function autoPongWsFactory() {
  return (url) => {
    const socket = {
      url,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(data) {
        const msg = JSON.parse(data);
        setTimeout(() => {
          socket.onmessage?.({ data: JSON.stringify({ type: "pong", index: msg.index }) });
        }, 0);
      },
      close() {},
    };
    setTimeout(() => socket.onopen?.(), 0);
    return socket;
  };
}

test("measureSpeed fetches config, pings deduped lines and returns nodeResult", async () => {
  const config = {
    pingNum: 1,
    timeOut: 1000,
    lines: [
      { lineH5Addr: "a.example", nodeId: "n1", nodeName: "A", lineId: "l1" },
      { lineH5Addr: "a.example", nodeId: "n2", nodeName: "B", lineId: "l2" },
      { lineH5Addr: "a.example", nodeId: "n1", nodeName: "dup", lineId: "l1" },
      { lineId: "broken" },
    ],
  };
  const fetchImpl = async (url) => {
    assert.ok(url.startsWith("https://cfg.example/ping/"));
    return jsonResponse(config);
  };
  const speed = await measureSpeed({
    fetchImpl,
    wsFactory: autoPongWsFactory(),
    hosts: ["https://cfg.example"],
    timeoutMs: 1000,
  });
  assert.equal(speed.configHost, "https://cfg.example");
  assert.equal(speed.lines.length, 2);
  assert.equal(speed.results.length, 2);
  assert.equal(speed.failedCount, 0);
  assert.equal(speed.nodeResult.length, 2);
  assert.equal(speed.constants.pingCount, 1);
  assert.equal(speed.nodeResult[0].nodeName, "A");
  assert.equal(speed.nodeResult[0].lineH5Addr, undefined);
  assert.equal(typeof speed.nodeResult[0].pingResult, "number");
});

test("measureSpeed honors provided config and overrides", async () => {
  const speed = await measureSpeed({
    config: { lines: [{ lineH5Addr: "x.example", nodeId: "only" }], pingNum: 9 },
    configHost: "provided",
    wsFactory: autoPongWsFactory(),
    pingCount: 1,
    timeoutMs: 1000,
  });
  assert.equal(speed.configHost, "provided");
  assert.equal(speed.constants.pingCount, 1);
  assert.equal(speed.nodeResult.length, 1);
});

test("measureSpeed reports failedCount and throws when nothing is usable", async () => {
  const failingWs = () => {
    const socket = {
      send() {},
      close() {},
    };
    setTimeout(() => socket.onerror?.(), 0);
    return socket;
  };
  await assert.rejects(
    measureSpeed({
      config: { lines: [{ lineH5Addr: "a.example", nodeId: "n1" }] },
      wsFactory: failingWs,
      pingCount: 1,
      timeoutMs: 50,
    }),
    /SPEED_TIMEOUT: all speed test nodes failed/,
  );

  await assert.rejects(
    measureSpeed({ config: { lines: [{}] }, wsFactory: autoPongWsFactory() }),
    /speed config has no usable lines/,
  );

  const partial = await measureSpeed({
    config: {
      lines: [
        { lineH5Addr: "good.example", nodeId: "good" },
        { lineH5Addr: "bad.example", nodeId: "bad" },
      ],
    },
    wsFactory: (url) => {
      if (url.includes("good.example")) return autoPongWsFactory()(url);
      const socket = {
        send() {},
        close() {},
      };
      setTimeout(() => socket.onerror?.(), 0);
      return socket;
    },
    pingCount: 1,
    timeoutMs: 1000,
  });
  assert.equal(partial.failedCount, 1);
  assert.equal(partial.results.length, 1);
  assert.equal(partial.nodeResult[0].nodeId, "good");
});
