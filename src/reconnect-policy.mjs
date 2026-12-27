// Reconnect rules mirrored from the official cloud web SDK
// (reconnectServer()/handleReconnectServer()):
//   - at most 10 reconnect attempts
//   - each attempt waits 1s * min(attemptNumber, 5) before starting
//     (1s, 2s, 3s, 4s, 5s, 5s, ...)
//   - each connection attempt has a 5s timeout
//   - the whole reconnect window is capped at 60s
//   - single-line rooms rotate to the next gsIpList entry on every attempt
// Pure state helpers only; timers and sockets stay in the renderer.

export const RECONNECT_POLICY = Object.freeze({
  maxAttempts: 10,
  attemptTimeoutMs: 5000,
  windowMs: 60000,
  baseBackoffMs: 1000,
  maxBackoffSeconds: 5,
});

export function reconnectBackoffMs(attemptsStarted = 0) {
  const started = Math.max(0, Math.trunc(Number(attemptsStarted) || 0));
  return RECONNECT_POLICY.baseBackoffMs * Math.min(started + 1, RECONNECT_POLICY.maxBackoffSeconds);
}

// Keep only plain {type, lineIp} entries; the list is passed to the renderer
// via bootstrap and must never carry extra fields/objects or unbounded length.
export function sanitizeGsIpList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    if (typeof entry.lineIp !== "string") continue;
    if (/[\u0000-\u001f\u007f]/.test(entry.lineIp)) continue;
    const lineIp = entry.lineIp.trim();
    if (!lineIp || lineIp.length > 255 || /\s/.test(lineIp)) continue;
    const type = typeof entry.type === "string" ? entry.type.trim().slice(0, 40) : "";
    out.push({ type, lineIp });
    if (out.length >= 32) break;
  }
  return out;
}

// Official handleSwitchIsp(): rotate to the next line after the current IP;
// when the current IP is not found, fall back to the first line.
export function pickNextLine(lines, currentIp) {
  const list = Array.isArray(lines) ? lines.filter((entry) => entry && typeof entry.lineIp === "string") : [];
  if (list.length === 0) return null;
  const current = String(currentIp ?? "");
  const idx = list.findIndex((entry) => entry.lineIp === current);
  const nextIndex = idx === -1 ? 0 : (idx + 1) % list.length;
  return { index: nextIndex, line: list[nextIndex], total: list.length };
}

export function createReconnectTracker() {
  return {
    active: false,
    startedAt: 0,
    times: 0,
    lastDelayMs: 0,
    lastPlanReason: "",
  };
}

export function beginReconnectTracker(tracker, now = Date.now()) {
  if (!tracker.active) {
    tracker.active = true;
    tracker.startedAt = Number(now) || Date.now();
  }
  return tracker;
}

export function resetReconnectTracker(tracker) {
  tracker.active = false;
  tracker.startedAt = 0;
  tracker.times = 0;
  tracker.lastDelayMs = 0;
  tracker.lastPlanReason = "";
  return tracker;
}

export function reconnectWindowExpired(tracker, now = Date.now()) {
  return Boolean(tracker?.active) && Number(now) - tracker.startedAt >= RECONNECT_POLICY.windowMs;
}

// Plan the next attempt without starting it yet. Returns
// { allowed, attemptNumber, delayMs, reason }.
export function planNextReconnectAttempt(tracker, now = Date.now()) {
  if (!tracker || !tracker.active) {
    return { allowed: false, attemptNumber: 0, delayMs: 0, reason: "inactive" };
  }
  if (tracker.times >= RECONNECT_POLICY.maxAttempts) {
    tracker.lastPlanReason = "max-attempts";
    return { allowed: false, attemptNumber: 0, delayMs: 0, reason: "max-attempts" };
  }
  if (reconnectWindowExpired(tracker, now)) {
    tracker.lastPlanReason = "window-expired";
    return { allowed: false, attemptNumber: 0, delayMs: 0, reason: "window-expired" };
  }
  const delayMs = reconnectBackoffMs(tracker.times);
  const attemptNumber = tracker.times + 1;
  tracker.lastDelayMs = delayMs;
  tracker.lastPlanReason = "";
  return { allowed: true, attemptNumber, delayMs, reason: "" };
}

// Called when the planned attempt actually starts connecting.
export function markReconnectAttemptStarted(tracker) {
  tracker.times += 1;
  return tracker.times;
}
