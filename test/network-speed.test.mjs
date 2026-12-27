import test from "node:test";
import assert from "node:assert/strict";

import {
  NETWORK_SPEED_POLL_INTERVAL_MS,
  NETWORK_SPEED_UNAVAILABLE,
  NETWORK_SPEED_UNAVAILABLE_MBPS,
  createNetworkSpeedMeter,
  extractCandidatePairBytes,
  extractInboundFecBytes,
  extractInboundVideoBytes,
  extractNetworkMeterBytes,
  formatNetworkSpeed,
  formatNetworkSpeedMbps,
  sampleNetworkSpeed,
} from "../src/network-speed.mjs";

function report(entries) {
  return new Map(entries.map((entry, index) => [entry.id || `s${index}`, entry]));
}

test("extractInboundVideoBytes sums inbound video RTP streams and ignores audio/other stats", () => {
  const stats = report([
    { id: "v1", type: "inbound-rtp", kind: "video", bytesReceived: 1000 },
    { id: "v2", type: "inbound-rtp", mediaType: "video", bytesReceived: 500 },
    { id: "a1", type: "inbound-rtp", kind: "audio", bytesReceived: 9999 },
    { id: "o1", type: "outbound-rtp", kind: "video", bytesReceived: 7777 },
    { id: "t1", type: "transport", bytesReceived: 8888 },
  ]);
  assert.equal(extractInboundVideoBytes(stats), 1500);
  assert.equal(extractInboundVideoBytes([{ type: "inbound-rtp", kind: "video", bytesReceived: 42 }]), 42);
});

test("extractInboundVideoBytes returns null until a usable video counter exists", () => {
  assert.equal(extractInboundVideoBytes(null), null);
  assert.equal(extractInboundVideoBytes([]), null);
  assert.equal(extractInboundVideoBytes(report([{ type: "inbound-rtp", kind: "audio", bytesReceived: 3 }])), null);
  assert.equal(
    extractInboundVideoBytes(report([{ type: "inbound-rtp", kind: "video", bytesReceived: null }])),
    null,
  );
  assert.equal(NETWORK_SPEED_POLL_INTERVAL_MS, 1000);
});

test("extractNetworkMeterBytes uses candidate-pair bytes minus FEC like the official SDK", () => {
  const stats = report([
    { id: "cp1", type: "candidate-pair", bytesReceived: 10000 },
    { id: "cp2", type: "candidate-pair", bytesReceived: 5000 },
    { id: "cp0", type: "candidate-pair", bytesReceived: 0 },
    { id: "v1", type: "inbound-rtp", kind: "video", bytesReceived: 14000, fecBytesReceived: 1200 },
    { id: "a1", type: "inbound-rtp", kind: "audio", bytesReceived: 2000, fecBytesReceived: 9999 },
  ]);
  assert.equal(extractCandidatePairBytes(stats), 15000);
  assert.equal(extractInboundFecBytes(stats), 1200);
  assert.equal(extractNetworkMeterBytes(stats), 13800);
  assert.equal(
    extractNetworkMeterBytes(
      report([
        { type: "candidate-pair", bytesReceived: 500 },
        { type: "inbound-rtp", kind: "video", bytesReceived: 1200, fecBytesReceived: 900 },
      ]),
    ),
    0,
  );
});

test("extractNetworkMeterBytes falls back to inbound video when candidate pairs lack bytes", () => {
  const stats = report([
    { type: "candidate-pair", bytesReceived: 0 },
    { type: "inbound-rtp", kind: "video", bytesReceived: 2048 },
  ]);
  assert.equal(extractCandidatePairBytes(stats), null);
  assert.equal(extractInboundFecBytes(stats), null);
  assert.equal(extractNetworkMeterBytes(stats), 2048);
  assert.equal(extractNetworkMeterBytes(null), null);
  assert.equal(extractNetworkMeterBytes([]), null);
});

test("formatNetworkSpeedMbps converts bytes per second to decimal Mbps", () => {
  assert.equal(NETWORK_SPEED_UNAVAILABLE_MBPS, "-- Mbps");
  assert.equal(formatNetworkSpeedMbps(null), "-- Mbps");
  assert.equal(formatNetworkSpeedMbps(Number.NaN), "-- Mbps");
  assert.equal(formatNetworkSpeedMbps(-1), "-- Mbps");
  assert.equal(formatNetworkSpeedMbps(0), "0.0 Mbps");
  assert.equal(formatNetworkSpeedMbps(500_000), "4.0 Mbps");
  assert.equal(formatNetworkSpeedMbps(1_000_000), "8.0 Mbps");
  assert.equal(formatNetworkSpeedMbps(1024 * 1024), "8.4 Mbps");
});

test("sampleNetworkSpeed reports actual bytes per second from counter deltas", () => {
  const meter = createNetworkSpeedMeter();
  assert.equal(sampleNetworkSpeed(meter, 1_000_000, 0), null);
  const speed = sampleNetworkSpeed(meter, 1_500_000, 1000);
  assert.equal(speed, 500_000);
  assert.equal(formatNetworkSpeed(speed), "0.48 MB/s");
  assert.equal(sampleNetworkSpeed(meter, 2_048_000, 2000), 548_000);
  assert.equal(formatNetworkSpeed(meter.bytesPerSecond), "0.52 MB/s");
});

test("sampleNetworkSpeed resets on counter/clock discontinuities and formats placeholders safely", () => {
  const meter = createNetworkSpeedMeter();
  assert.equal(formatNetworkSpeed(null), NETWORK_SPEED_UNAVAILABLE);
  assert.equal(formatNetworkSpeed(Number.NaN), NETWORK_SPEED_UNAVAILABLE);
  assert.equal(formatNetworkSpeed(-1), NETWORK_SPEED_UNAVAILABLE);
  assert.equal(formatNetworkSpeed(0), "0.00 MB/s");
  assert.equal(formatNetworkSpeed(1024 * 1024), "1.00 MB/s");

  sampleNetworkSpeed(meter, 10_000, 1000);
  assert.equal(sampleNetworkSpeed(meter, 9_000, 2000), null);
  assert.equal(meter.bytesPerSecond, null);
  assert.equal(sampleNetworkSpeed(meter, 12_000, 3000), 3000);
  assert.equal(sampleNetworkSpeed(meter, 14_000, 3000), null);
  assert.equal(sampleNetworkSpeed(meter, 15_000, 4000), 1000);
});
