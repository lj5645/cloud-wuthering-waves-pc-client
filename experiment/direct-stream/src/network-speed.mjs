// Live network bandwidth of the cloud game video stream.
//
// Mirrors the official web SDK's WebrtcStat bitRate sample: poll
// RTCPeerConnection.getStats() every second and diff the inbound video RTP
// bytesReceived counter. No configured quality tier or estimated MB/min value
// is used; the displayed MB/s comes from actual received bytes.

export const NETWORK_SPEED_POLL_INTERVAL_MS = 1000;
export const NETWORK_SPEED_UNAVAILABLE = "-- MB/s";

function statEntries(stats) {
  const entries = [];
  if (!stats || typeof stats !== "object") return entries;
  const push = (value) => {
    if (value && typeof value === "object") entries.push(value);
  };
  try {
    if (typeof stats.forEach === "function") {
      stats.forEach((value) => push(value));
    } else if (typeof stats.values === "function") {
      for (const value of stats.values()) push(value);
    } else if (Array.isArray(stats)) {
      for (const value of stats) push(value);
    } else {
      for (const value of Object.values(stats)) push(value);
    }
  } catch {
    // ignore malformed reports
  }
  return entries;
}

// Sum bytesReceived for every inbound-rtp video stream (primary/RTX/simulcast).
// Returns null when the report has no usable video counter yet so callers can
// keep waiting instead of treating "no video" as zero speed.
export function extractInboundVideoBytes(stats) {
  let found = false;
  let total = 0;
  for (const stat of statEntries(stats)) {
    if (String(stat.type || "") !== "inbound-rtp") continue;
    const kind = String(stat.kind || stat.mediaType || "").toLowerCase();
    if (kind !== "video") continue;
    const bytes = stat.bytesReceived;
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) continue;
    found = true;
    total += bytes;
  }
  return found ? Math.round(total) : null;
}

export function createNetworkSpeedMeter() {
  return { lastBytes: null, lastAt: null, bytesPerSecond: null };
}

export function sampleNetworkSpeed(meter, totalBytes, atMs) {
  if (!meter || typeof meter !== "object") return null;
  if (typeof totalBytes !== "number" || !Number.isFinite(totalBytes) || totalBytes < 0) {
    return meter.bytesPerSecond ?? null;
  }
  if (typeof atMs !== "number" || !Number.isFinite(atMs)) {
    return meter.bytesPerSecond ?? null;
  }
  if (meter.lastBytes === null || meter.lastAt === null) {
    meter.lastBytes = totalBytes;
    meter.lastAt = atMs;
    return null;
  }
  const deltaMs = atMs - meter.lastAt;
  if (deltaMs <= 0 || totalBytes < meter.lastBytes) {
    // Clock went backwards or the stats counter reset (new stream/reconnect):
    // establish a fresh baseline instead of emitting a bogus value.
    meter.lastBytes = totalBytes;
    meter.lastAt = atMs;
    meter.bytesPerSecond = null;
    return null;
  }
  const deltaBytes = totalBytes - meter.lastBytes;
  meter.lastBytes = totalBytes;
  meter.lastAt = atMs;
  meter.bytesPerSecond = (deltaBytes * 1000) / deltaMs;
  return meter.bytesPerSecond;
}

export function formatNetworkSpeed(bytesPerSecond) {
  if (
    typeof bytesPerSecond !== "number" ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond < 0
  ) {
    return NETWORK_SPEED_UNAVAILABLE;
  }
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
}
