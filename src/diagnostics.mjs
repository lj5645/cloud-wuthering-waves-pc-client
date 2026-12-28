// Sanitized SDP / WebRTC stats summaries used by runtime diagnostics.
// Never include ICE credentials, fingerprints, candidate addresses or other
// network identifiers: only structure, codec names, states and counts.

function emptyCandidateBucket() {
  return { total: 0, byProtocol: {}, byType: {}, byKey: {}, endOfCandidates: 0 };
}

function bumpCandidate(bucket, protocol, type) {
  const proto = String(protocol || "unknown").toLowerCase().slice(0, 10) || "unknown";
  const kind = String(type || "unknown").toLowerCase().slice(0, 16) || "unknown";
  bucket.total += 1;
  bucket.byProtocol[proto] = (bucket.byProtocol[proto] || 0) + 1;
  bucket.byType[kind] = (bucket.byType[kind] || 0) + 1;
  const key = `${kind}/${proto}`;
  bucket.byKey[key] = (bucket.byKey[key] || 0) + 1;
}

function candidateText(bucket) {
  const b = bucket || emptyCandidateBucket();
  const entries = Object.entries(b.byKey || {});
  if (entries.length === 0) return String(b.total || 0);
  return entries
    .sort(([a], [bName]) => a.localeCompare(bName))
    .map(([key, count]) => `${key}x${count}`)
    .join(",");
}

function codecLabel(name, pt) {
  const clean = String(name || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 24);
  const low = clean.toLowerCase();
  let label = clean || "?";
  if (low === "opus") label = "opus";
  else if (low === "h264") label = "H264";
  else if (low === "h265" || low === "hevc") label = "H265";
  else if (low === "flexfec-03" || low.startsWith("flexfec")) label = "flexfec";
  else if (low === "ulpfec") label = "ulpfec";
  else if (low === "rtx") label = "rtx";
  else if (low === "vp8") label = "VP8";
  else if (low === "vp9") label = "VP9";
  else if (low === "av1") label = "AV1";
  else if (low === "red") label = "red";
  const id = String(pt ?? "").replace(/\D/g, "").slice(0, 3);
  return id ? `${label}:${id}` : label;
}

// Extract a compact, non-sensitive view of an SDP offer/answer.
export function summarizeSdp(sdp, { role = "offer" } = {}) {
  const text = String(sdp ?? "");
  const lines = text.split(/\r?\n/);
  const summary = {
    role: String(role || "sdp").slice(0, 12),
    bytes: text.length,
    bundle: false,
    iceLite: false,
    setup: "",
    candidates: emptyCandidateBucket(),
    media: [],
  };
  let current = null;
  const pushCurrent = () => {
    if (current) {
      summary.media.push(current);
      current = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("m=")) {
      pushCurrent();
      const match = line.match(/^m=([A-Za-z0-9]+)\s+(\S+)(?:\s+(\S+))?(?:\s+(.*))?$/);
      if (!match) continue;
      const formats = (match[4] || "").trim().split(/\s+/).filter(Boolean).slice(0, 12);
      current = {
        kind: match[1].toLowerCase().slice(0, 16),
        port: String(match[2]).slice(0, 12),
        protocol: String(match[3] || "").toUpperCase().slice(0, 32),
        formats,
        mid: "",
        direction: "",
        rtcpMux: false,
        bundleOnly: false,
        setup: "",
        codecs: [],
        stereoOpus: false,
        candidates: emptyCandidateBucket(),
      };
      continue;
    }
    if (line.startsWith("a=group:BUNDLE")) {
      summary.bundle = true;
      continue;
    }
    if (line === "a=ice-lite") {
      summary.iceLite = true;
      continue;
    }
    if (line.startsWith("a=setup:")) {
      const value = line.slice("a=setup:".length).trim().toLowerCase().slice(0, 12);
      if (value) {
        if (!summary.setup) summary.setup = value;
        if (current) current.setup = value;
      }
      continue;
    }
    if (line.startsWith("a=candidate:")) {
      const match = line.match(
        /^a=candidate:\S+\s+\d+\s+(\S+)\s+\d+\s+\S+\s+\d+\s+typ\s+(\S+)/i,
      );
      const protocol = match ? match[1].toLowerCase() : "unknown";
      const type = match ? match[2].toLowerCase() : "unknown";
      bumpCandidate(summary.candidates, protocol, type);
      if (current) bumpCandidate(current.candidates, protocol, type);
      continue;
    }
    if (line === "a=end-of-candidates") {
      summary.candidates.endOfCandidates += 1;
      if (current) current.candidates.endOfCandidates += 1;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("a=mid:")) {
      current.mid = line.slice("a=mid:".length).trim().slice(0, 16);
    } else if (/^a=(sendrecv|sendonly|recvonly|inactive)$/.test(line)) {
      current.direction = line.slice(2);
    } else if (line === "a=rtcp-mux") {
      current.rtcpMux = true;
    } else if (line === "a=bundle-only") {
      current.bundleOnly = true;
    } else if (line.startsWith("a=rtpmap:")) {
      const match = line.match(/^a=rtpmap:(\d+)\s+([^/\s]+)(?:\/(\d+))?(?:\/(\d+))?/i);
      if (match && current.codecs.length < 16) {
        current.codecs.push(codecLabel(match[2], match[1]));
      }
    } else if (line.startsWith("a=fmtp:")) {
      if (/(?:^|;)\s*stereo=1(?:;|$)/i.test(line)) current.stereoOpus = true;
    }
  }
  pushCurrent();
  return summary;
}

function formatSdpSummaryFromSummary(summary) {
  const mediaText = summary.media.map((m) => {
    const bits = [
      `${m.kind}:${m.port}`,
      m.mid ? `mid=${m.mid}` : "",
      m.direction || "dir?",
      m.rtcpMux ? "mux" : "",
      m.bundleOnly ? "bundle-only" : "",
      m.setup ? `setup=${m.setup}` : "",
      m.codecs.length ? m.codecs.join(",") : "no-codec",
      m.stereoOpus ? "stereo=1" : "",
      m.candidates.total ? `cand=${candidateText(m.candidates)}` : "",
    ].filter(Boolean);
    return bits.join(" ");
  });
  const parts = [
    summary.role,
    `${summary.bytes}B`,
    `bundle=${summary.bundle ? "yes" : "no"}`,
    `iceLite=${summary.iceLite ? "yes" : "no"}`,
    `setup=${summary.setup || "-"}`,
    `cand=${candidateText(summary.candidates)}`,
    `media=${mediaText.length ? mediaText.join("; ") : "none"}`,
  ];
  return parts.join(" ");
}

export function formatSdpSummary(input, options = {}) {
  const summary =
    input && typeof input === "object" && Array.isArray(input.media) && input.candidates
      ? input
      : summarizeSdp(input, options);
  return formatSdpSummaryFromSummary(summary);
}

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

function toCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function toDecimal(value, digits = 3) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const scale = 10 ** digits;
  return Math.round(n * scale) / scale;
}

function safeToken(value, fallback = "?") {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9_.-]{1,32}$/.test(text) ? text : fallback;
}

function safeState(value, fallback = "?") {
  const text = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9_-]{1,24}$/.test(text) ? text : fallback;
}

function pairScore(pair) {
  return (
    (pair.selected ? 16 : 0) +
    (pair.state === "succeeded" ? 8 : 0) +
    (pair.nominated ? 4 : 0) +
    (pair.bytesReceived ? 2 : 0) +
    (pair.bytesSent ? 1 : 0)
  );
}

// Reduce an RTCStatsReport (or plain test fixture) to the fields needed to
// tell "no ICE", "DTLS not up", "connected but no RTP" and "RTP but no frames"
// apart. Addresses, ufrag, certificate/fingerprint fields are never copied.
export function summarizeStats(stats) {
  const summary = {
    total: 0,
    candidatePairs: {
      total: 0,
      nominated: 0,
      succeeded: 0,
      inProgress: 0,
      waiting: 0,
      failed: 0,
      byState: {},
      selected: null,
    },
    transports: [],
    inbound: { video: null, audio: null },
    dataChannels: [],
    candidates: { local: emptyCandidateBucket(), remote: emptyCandidateBucket() },
  };
  const entries = statEntries(stats);
  summary.total = entries.length;

  for (const stat of entries) {
    const type = String(stat.type || "");
    if (type === "candidate-pair") {
      const state = safeState(stat.state, "unknown");
      const pair = {
        state,
        nominated: Boolean(stat.nominated),
        selected: Boolean(stat.selected),
        bytesSent: toCount(stat.bytesSent),
        bytesReceived: toCount(stat.bytesReceived),
        requestsSent: toCount(stat.requestsSent),
        responsesReceived: toCount(stat.responsesReceived),
        totalRoundTripTime: toDecimal(stat.totalRoundTripTime),
        currentRoundTripTime: toDecimal(stat.currentRoundTripTime),
      };
      const pairs = summary.candidatePairs;
      pairs.total += 1;
      pairs.byState[state] = (pairs.byState[state] || 0) + 1;
      if (pair.nominated) pairs.nominated += 1;
      if (state === "succeeded") pairs.succeeded += 1;
      if (state === "in-progress" || state === "inprogress") pairs.inProgress += 1;
      if (state === "waiting") pairs.waiting += 1;
      if (state === "failed") pairs.failed += 1;
      if (!pairs.selected || pairScore(pair) > pairScore(pairs.selected)) {
        pairs.selected = pair;
      }
    } else if (type === "transport") {
      summary.transports.push({
        dtlsState: safeState(stat.dtlsState),
        iceState: safeState(stat.iceState),
        iceRole: safeState(stat.iceRole),
        selectedCandidatePairId: Boolean(stat.selectedCandidatePairId),
        bytesSent: toCount(stat.bytesSent),
        bytesReceived: toCount(stat.bytesReceived),
      });
    } else if (type === "inbound-rtp") {
      const kind = String(stat.kind || stat.mediaType || "").toLowerCase();
      if (kind !== "video" && kind !== "audio") continue;
      const item = {
        kind,
        packetsReceived: toCount(stat.packetsReceived),
        bytesReceived: toCount(stat.bytesReceived),
        packetsLost: Number.isFinite(Number(stat.packetsLost)) ? Math.round(Number(stat.packetsLost)) : 0,
        framesReceived: toCount(stat.framesReceived),
        framesDecoded: toCount(stat.framesDecoded),
        framesDropped: toCount(stat.framesDropped),
        keyFramesDecoded: toCount(stat.keyFramesDecoded),
        totalDecodeTime: toDecimal(stat.totalDecodeTime),
        totalProcessingDelay: toDecimal(stat.totalProcessingDelay),
        frameWidth: toCount(stat.frameWidth),
        frameHeight: toCount(stat.frameHeight),
        framesPerSecond: toDecimal(stat.framesPerSecond, 2),
        jitter: toDecimal(stat.jitter),
        decoderImplementation: safeToken(stat.decoderImplementation),
      };
      const score = (x) => x.packetsReceived + x.framesDecoded * 10 + (x.bytesReceived > 0 ? 1 : 0);
      const current = summary.inbound[kind];
      if (!current || score(item) > score(current)) summary.inbound[kind] = item;
    } else if (type === "data-channel") {
      summary.dataChannels.push({
        label: safeToken(stat.label),
        state: safeState(stat.state || stat.dataChannelState),
        messagesSent: toCount(stat.messagesSent),
        messagesReceived: toCount(stat.messagesReceived),
        bytesSent: toCount(stat.bytesSent),
        bytesReceived: toCount(stat.bytesReceived),
      });
    } else if (type === "local-candidate" || type === "remote-candidate") {
      const bucket = type === "local-candidate" ? summary.candidates.local : summary.candidates.remote;
      bumpCandidate(bucket, stat.protocol || "unknown", stat.candidateType || "unknown");
    }
  }
  return summary;
}

function formatInbound(item) {
  if (!item) return "none";
  return (
    `{pkts=${item.packetsReceived},bytes=${item.bytesReceived},lost=${item.packetsLost},` +
    `frames=${item.framesDecoded},dropped=${item.framesDropped},key=${item.keyFramesDecoded},` +
    `size=${item.frameWidth}x${item.frameHeight},fps=${item.framesPerSecond},` +
    `decoder=${item.decoderImplementation}}`
  );
}

export function formatStatsSummary(input) {
  const summary =
    input && typeof input === "object" && input.candidatePairs && input.inbound && input.candidates
      ? input
      : summarizeStats(input);
  const pairs = summary.candidatePairs;
  const pairStates = Object.entries(pairs.byState || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([state, count]) => `${state}:${count}`)
    .join(",");
  const parts = [
    `stats=${summary.total}`,
    `pairs=${pairs.total}[${pairStates || "none"}${pairs.nominated ? `,nominated=${pairs.nominated}` : ""}]`,
  ];
  if (pairs.selected) {
    const p = pairs.selected;
    parts.push(
      `selected=${p.state}${p.nominated ? ",nominated" : ""}${
        p.selected ? ",selected" : ""
      } tx=${p.bytesSent}B rx=${p.bytesReceived}B req=${p.requestsSent}/${p.responsesReceived}`,
    );
  }
  for (const t of summary.transports) {
    parts.push(
      `transport{ice=${t.iceState},dtls=${t.dtlsState},role=${t.iceRole}${
        t.selectedCandidatePairId ? ",pair" : ""
      }${t.bytesSent || t.bytesReceived ? `,tx=${t.bytesSent}B,rx=${t.bytesReceived}B` : ""}}`,
    );
  }
  parts.push(`inbound.video=${formatInbound(summary.inbound.video)}`);
  parts.push(`inbound.audio=${formatInbound(summary.inbound.audio)}`);
  for (const dc of summary.dataChannels) {
    parts.push(
      `dc{${dc.label}:${dc.state},in=${dc.messagesReceived}/${dc.bytesReceived}B,out=${dc.messagesSent}/${dc.bytesSent}B}`,
    );
  }
  parts.push(
    `candidates{local=${candidateText(summary.candidates.local)},remote=${candidateText(summary.candidates.remote)}}`,
  );
  return parts.join(" ");
}
