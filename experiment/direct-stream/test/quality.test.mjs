import test from "node:test";
import assert from "node:assert/strict";

import { WELINK } from "../src/constants.mjs";
import { decodeSimpleCmdBytes } from "../src/browser-protocol.mjs";
import {
  FPS_OPTIONS,
  SETTINGS_SCHEMA_VERSION,
  buildQualitySwitchPackets,
  getBitrateGearInfo,
  getFpsInfo,
  isKnownBitrateGear,
  isKnownFps,
  migrateLegacyBitrateGear,
  normalizeBitrateGear,
  normalizeFps,
} from "../src/quality.mjs";

test("quality tiers match official 超清/均衡 ranges and default to 超清", () => {
  assert.equal(WELINK.launch.defaultBitRateGear, 1);
  assert.deepEqual(WELINK.launch.bitRateGears, {
    1: { label: "超清", upperLimit: 10000, lowerLimit: 5000, estimatedMBPerMinute: 40 },
    2: { label: "均衡", upperLimit: 8000, lowerLimit: 2000, estimatedMBPerMinute: 24 },
  });
  assert.deepEqual(getBitrateGearInfo(1), {
    gear: 1,
    label: "超清",
    upperLimit: 10000,
    lowerLimit: 5000,
    estimatedMBPerMinute: 40,
  });
  assert.deepEqual(getBitrateGearInfo("2"), {
    gear: 2,
    label: "均衡",
    upperLimit: 8000,
    lowerLimit: 2000,
    estimatedMBPerMinute: 24,
  });
  assert.equal(isKnownBitrateGear(1), true);
  assert.equal(isKnownBitrateGear("2"), true);
  assert.equal(isKnownBitrateGear(0), false);
  assert.equal(isKnownBitrateGear(3), false);
  assert.equal(isKnownBitrateGear(""), false);
  assert.equal(isKnownBitrateGear(null), false);
  assert.equal(normalizeBitrateGear("2"), 2);
  assert.equal(normalizeBitrateGear(1), 1);
  assert.equal(normalizeBitrateGear("bad"), 1);
  assert.equal(normalizeBitrateGear(undefined, 2), 2);
});

test("live quality switch sends ResetVideoBitrate(upper) then autoBitrateAdjust(lower)", () => {
  const superHd = buildQualitySwitchPackets(1);
  assert.deepEqual(
    superHd.map((packet) => [packet.name, packet.value]),
    [
      ["ResetVideoBitrate", 10000],
      ["autoBitrateAdjust", 5000],
    ],
  );
  const first = decodeSimpleCmdBytes(superHd[0].bytes);
  assert.equal(first.cmd, "ResetVideoBitrate");
  assert.equal(first.arg, "10000");
  const second = decodeSimpleCmdBytes(superHd[1].bytes);
  assert.equal(second.cmd, "autoBitrateAdjust");
  assert.equal(second.arg, "5000");

  const balanced = buildQualitySwitchPackets(2);
  assert.deepEqual(
    balanced.map((packet) => [packet.name, packet.value]),
    [
      ["ResetVideoBitrate", 8000],
      ["autoBitrateAdjust", 2000],
    ],
  );
  assert.equal(decodeSimpleCmdBytes(balanced[0].bytes).arg, "8000");
  assert.equal(decodeSimpleCmdBytes(balanced[1].bytes).arg, "2000");
});

test("legacy default gear-2 settings migrate to 超清 once with schema v2", () => {
  assert.equal(SETTINGS_SCHEMA_VERSION, 2);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: 2 }), 1);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: "2" }), 1);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: "2", settingsSchemaVersion: 1 }), 1);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: 1 }), null);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: 1, settingsSchemaVersion: 1 }), null);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: 2, settingsSchemaVersion: 2 }), null);
  assert.equal(migrateLegacyBitrateGear({ bitrateGear: 1, settingsSchemaVersion: 2 }), null);
  assert.equal(migrateLegacyBitrateGear({}), null);
  assert.equal(migrateLegacyBitrateGear(null), null);
});

test("official in-game FPS options are 30帧 and 60帧 only", () => {
  assert.deepEqual(FPS_OPTIONS, [30, 60]);
  assert.equal(WELINK.sdkHeartbeatIntervalMs, 1000);
  assert.equal(isKnownFps(30), true);
  assert.equal(isKnownFps("30"), true);
  assert.equal(isKnownFps(60), true);
  assert.equal(isKnownFps("60"), true);
  assert.equal(isKnownFps(45), false);
  assert.equal(isKnownFps(0), false);
  assert.equal(isKnownFps(""), false);
  assert.equal(isKnownFps(null), false);
  assert.equal(isKnownFps(undefined), false);
  assert.equal(normalizeFps("30"), 30);
  assert.equal(normalizeFps(60), 60);
  assert.equal(normalizeFps("bad"), 60);
  assert.equal(normalizeFps(45, 30), 30);
  assert.equal(normalizeFps(undefined, 60), 60);
  assert.deepEqual(getFpsInfo(30), { fps: 30, label: "30帧" });
  assert.deepEqual(getFpsInfo("60"), { fps: 60, label: "60帧" });
  assert.deepEqual(getFpsInfo("bad"), { fps: 60, label: "60帧" });
});
