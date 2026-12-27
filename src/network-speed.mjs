// Live network bandwidth of the cloud game stream.
//
// Mirrors the official web SDK's WebrtcStat bandwidth sample: poll
// RTCPeerConnection.getStats() every second and diff the candidate-pair
// bytesReceived sum minus FEC overhead, falling back to inbound video RTP
// bytesReceived when candidate-pair counters are not available yet. No
// configured quality tier or estimated MB/min value is used; the displayed
// bandwidth comes from actual received bytes.

export const NETWORK_SPEED_POLL_INTERVAL_MS = 1000;
export const NETWORK_SPEED_UNAVAILABLE = "-- MB/s";
export const NETWORK_SPEED_UNAVAILABLE_MBPS = "-- Mbps";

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

// Sum bytesReceived across all candidate pairs with a positive counter, like
// the official SDK. Includes audio, retransmissions and protocol overhead.
export function extractCandidatePairBytes(stats) {
  let found = false;
  let total = 0;
  for (const stat of statEntries(stats)) {
    if (String(stat.type || "") !== "candidate-pair") continue;
    const bytes = stat.bytesReceived;
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) continue;
    found = true;
    total += bytes;
  }
  return found ? Math.round(total) : null;
}

// FEC bytes reported by inbound video streams, subtracted by the official
// SDK so the bandwidth meter reflects payload rather than repair overhead.
export function extractInboundFecBytes(stats) {
  let found = false;
  let total = 0;
  for (const stat of statEntries(stats)) {
    if (String(stat.type || "") !== "inbound-rtp") continue;
    const kind = String(stat.kind || stat.mediaType || "").toLowerCase();
    if (kind !== "video") continue;
    const fec = stat.fecBytesReceived;
    if (typeof fec !== "number" || !Number.isFinite(fec) || fec < 0) continue;
    found = true;
    total += fec;
  }
  return found ? Math.round(total) : null;
}

// Bytes counter used by the live meter: candidate-pair sum minus FEC when
// available, otherwise the inbound video RTP sum.
export function extractNetworkMeterBytes(stats) {
  const pairBytes = extractCandidatePairBytes(stats);
  if (pairBytes !== null) {
    const fecBytes = extractInboundFecBytes(stats);
    return fecBytes === null ? pairBytes : Math.max(0, pairBytes - fecBytes);
  }
  return extractInboundVideoBytes(stats);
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

export function formatNetworkSpeedMbps(bytesPerSecond) {
  if (
    typeof bytesPerSecond !== "number" ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond < 0
  ) {
    return NETWORK_SPEED_UNAVAILABLE_MBPS;
  }
  return `${((bytesPerSecond * 8) / 1_000_000).toFixed(1)} Mbps`;
}
