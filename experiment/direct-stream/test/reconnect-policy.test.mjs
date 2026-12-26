import test from "node:test";
import assert from "node:assert/strict";

import {
  RECONNECT_POLICY,
  beginReconnectTracker,
  createReconnectTracker,
  markReconnectAttemptStarted,
  pickNextLine,
  planNextReconnectAttempt,
  reconnectBackoffMs,
  reconnectWindowExpired,
  resetReconnectTracker,
  sanitizeGsIpList,
} from "../src/reconnect-policy.mjs";

test("official reconnect policy constants and backoff schedule", () => {
  assert.deepEqual(RECONNECT_POLICY, {
    maxAttempts: 10,
    attemptTimeoutMs: 5000,
    windowMs: 60000,
    baseBackoffMs: 1000,
    maxBackoffSeconds: 5,
  });
  assert.deepEqual(
    Array.from({ length: 8 }, (_, i) => reconnectBackoffMs(i)),
    [1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000],
  );
  assert.equal(reconnectBackoffMs(-3), 1000);
  assert.equal(reconnectBackoffMs("bad"), 1000);
});

test("sanitizeGsIpList keeps only bounded plain {type, lineIp} entries", () => {
  assert.deepEqual(sanitizeGsIpList(null), []);
  assert.deepEqual(sanitizeGsIpList("not-array"), []);
  const list = [
    { type: " line1 ", lineIp: " 203.0.113.10 ", extra: "drop" },
    { type: "bad", lineIp: "has space" },
    { type: "ctl", lineIp: "1.2.3.4\n" },
    { type: "empty", lineIp: "" },
    { type: "num", lineIp: 123 },
    null,
    "junk",
    { lineIp: "198.51.100.7" },
    { type: "x".repeat(80), lineIp: "203.0.113.11" },
  ];
  assert.deepEqual(sanitizeGsIpList(list), [
    { type: "line1", lineIp: "203.0.113.10" },
    { type: "", lineIp: "198.51.100.7" },
    { type: "x".repeat(40), lineIp: "203.0.113.11" },
  ]);
  const many = Array.from({ length: 40 }, (_, i) => ({ type: `t${i}`, lineIp: `203.0.113.${i}` }));
  assert.equal(sanitizeGsIpList(many).length, 32);
});

test("pickNextLine rotates after the current single line and falls back to first", () => {
  const lines = [
    { type: "a", lineIp: "203.0.113.1" },
    { type: "b", lineIp: "203.0.113.2" },
    { type: "c", lineIp: "203.0.113.3" },
  ];
  assert.deepEqual(pickNextLine(lines, "203.0.113.1"), { index: 1, line: lines[1], total: 3 });
  assert.deepEqual(pickNextLine(lines, "203.0.113.3"), { index: 0, line: lines[0], total: 3 });
  assert.deepEqual(pickNextLine(lines, "198.51.100.9"), { index: 0, line: lines[0], total: 3 });
  assert.deepEqual(pickNextLine(lines, ""), { index: 0, line: lines[0], total: 3 });
  assert.equal(pickNextLine([], "203.0.113.1"), null);
  assert.equal(pickNextLine(null, "203.0.113.1"), null);
});

test("reconnect tracker plans 10 attempts with increasing delays", () => {
  const tracker = createReconnectTracker();
  assert.equal(planNextReconnectAttempt(tracker, 1000).reason, "inactive");
  assert.equal(planNextReconnectAttempt(tracker, 1000).allowed, false);

  beginReconnectTracker(tracker, 1000);
  assert.equal(tracker.active, true);
  assert.equal(tracker.startedAt, 1000);
  const delays = [];
  for (let i = 1; i <= 10; i++) {
    const plan = planNextReconnectAttempt(tracker, 1000 + i * 100);
    assert.equal(plan.allowed, true, `attempt ${i}`);
    assert.equal(plan.attemptNumber, i);
    delays.push(plan.delayMs);
    assert.equal(markReconnectAttemptStarted(tracker), i);
  }
  assert.deepEqual(delays, [1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000, 5000, 5000]);
  const exhausted = planNextReconnectAttempt(tracker, 2000);
  assert.equal(exhausted.allowed, false);
  assert.equal(exhausted.reason, "max-attempts");
  assert.equal(tracker.lastPlanReason, "max-attempts");

  resetReconnectTracker(tracker);
  assert.deepEqual(tracker, {
    active: false,
    startedAt: 0,
    times: 0,
    lastDelayMs: 0,
    lastPlanReason: "",
  });
});

test("reconnect window expires after 60 seconds from cycle start", () => {
  const tracker = createReconnectTracker();
  beginReconnectTracker(tracker, 5000);
  assert.equal(reconnectWindowExpired(tracker, 64999), false);
  assert.equal(reconnectWindowExpired(tracker, 65000), true);
  const plan = planNextReconnectAttempt(tracker, 65000);
  assert.equal(plan.allowed, false);
  assert.equal(plan.reason, "window-expired");
  assert.equal(tracker.lastPlanReason, "window-expired");
  beginReconnectTracker(tracker, 99999);
  assert.equal(tracker.startedAt, 5000, "begin keeps the original cycle start time");
});
