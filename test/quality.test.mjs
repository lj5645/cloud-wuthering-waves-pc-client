import test from "node:test";
import assert from "node:assert/strict";

import { WELINK } from "../src/constants.mjs";
import { decodeSimpleCmdBytes } from "../src/browser-protocol.mjs";
import {
  BITRATE_RANGE_MAX,
  BITRATE_RANGE_MIN,
  DYNAMIC_BITRATE_RANGE,
  FPS_OPTIONS,
  QUALITY_OPTION_SUPER_DYNAMIC,
  SETTINGS_SCHEMA_VERSION,
  buildQualitySwitchPackets,
  formatBitrateRange,
  getBitrateGearInfo,
  getBitrateGearRangeInfo,
  getFpsInfo,
  getQualityOptionValue,
  isKnownBitrateGear,
  isKnownFps,
  migrateLegacyQualityOption,
  normalizeBitrateGear,
  normalizeBitrateRange,
  normalizeFps,
  parseQualityOption,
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

test("experimental dynamic bitrate range applies only to 超清", () => {
  assert.equal(BITRATE_RANGE_MIN, 1000);
  assert.equal(BITRATE_RANGE_MAX, 100000);
  assert.deepEqual(DYNAMIC_BITRATE_RANGE, { min: 10000, max: 100000 });
  assert.equal(normalizeBitrateRange("official"), null);
  assert.equal(normalizeBitrateRange("auto"), null);
  assert.equal(normalizeBitrateRange(""), null);
  assert.equal(normalizeBitrateRange(null), null);
  assert.equal(normalizeBitrateRange(undefined), null);
  assert.equal(normalizeBitrateRange("abc"), null);
  assert.equal(normalizeBitrateRange(0), null);
  assert.equal(normalizeBitrateRange(true), null);
  assert.equal(normalizeBitrateRange({}), null);
  assert.equal(normalizeBitrateRange("500-100000"), null);
  assert.equal(normalizeBitrateRange("10000-100001"), null);
  assert.equal(normalizeBitrateRange("100000-10000"), null);
  assert.equal(normalizeBitrateRange("10000-10000"), null);
  assert.equal(normalizeBitrateRange("10000-abc"), null);
  assert.deepEqual(normalizeBitrateRange("dynamic"), { min: 10000, max: 100000 });
  assert.deepEqual(normalizeBitrateRange("10000-100000"), { min: 10000, max: 100000 });
  assert.deepEqual(normalizeBitrateRange("10000 – 100000"), { min: 10000, max: 100000 });
  assert.deepEqual(normalizeBitrateRange({ min: "10000", max: "100000" }), {
    min: 10000,
    max: 100000,
  });
  assert.deepEqual(normalizeBitrateRange("15000.4-99999.6"), { min: 15000, max: 100000 });
  assert.equal(formatBitrateRange("10000-100000"), "10000-100000");
  assert.equal(formatBitrateRange({ min: 10000, max: 100000 }), "10000-100000");
  assert.equal(formatBitrateRange("official"), null);
  assert.deepEqual(getBitrateGearRangeInfo(1, { bitrateRange: { min: 10000, max: 100000 } }), {
    gear: 1,
    label: "超清",
    upperLimit: 100000,
    lowerLimit: 10000,
    estimatedMBPerMinute: 400,
    customRange: { min: 10000, max: 100000 },
  });
  assert.deepEqual(getBitrateGearRangeInfo(1, { bitrateRange: "official" }), {
    gear: 1,
    label: "超清",
    upperLimit: 10000,
    lowerLimit: 5000,
    estimatedMBPerMinute: 40,
    customRange: null,
  });
  assert.deepEqual(getBitrateGearRangeInfo(1, { bitrateRange: { min: 5000, max: 10000 } }), {
    gear: 1,
    label: "超清",
    upperLimit: 10000,
    lowerLimit: 5000,
    estimatedMBPerMinute: 40,
    customRange: null,
  });
  assert.deepEqual(getBitrateGearRangeInfo(2, { bitrateRange: { min: 10000, max: 100000 } }), {
    gear: 2,
    label: "均衡",
    upperLimit: 8000,
    lowerLimit: 2000,
    estimatedMBPerMinute: 24,
    customRange: null,
  });
  const custom = buildQualitySwitchPackets(1, { bitrateRange: { min: 10000, max: 100000 } });
  assert.deepEqual(
    custom.map((packet) => [packet.name, packet.value]),
    [
      ["ResetVideoBitrate", 100000],
      ["autoBitrateAdjust", 10000],
    ],
  );
  assert.equal(decodeSimpleCmdBytes(custom[0].bytes).arg, "100000");
  assert.equal(decodeSimpleCmdBytes(custom[1].bytes).arg, "10000");
  assert.deepEqual(
    buildQualitySwitchPackets(1, { bitrateRange: "10000-100000" }).map((packet) => [
      packet.name,
      packet.value,
    ]),
    [
      ["ResetVideoBitrate", 100000],
      ["autoBitrateAdjust", 10000],
    ],
  );
  assert.deepEqual(
    buildQualitySwitchPackets(2, { bitrateRange: "10000-100000" }).map((packet) => [
      packet.name,
      packet.value,
    ]),
    [
      ["ResetVideoBitrate", 8000],
      ["autoBitrateAdjust", 2000],
    ],
  );
});

test("combined quality selector binds 超清 dynamic range to the quality tier", () => {
  assert.equal(QUALITY_OPTION_SUPER_DYNAMIC, "1-dynamic");
  assert.deepEqual(parseQualityOption("1-dynamic"), {
    bitrateGear: 1,
    bitrateRange: { min: 10000, max: 100000 },
  });
  assert.deepEqual(parseQualityOption("1"), { bitrateGear: 1 });
  assert.deepEqual(parseQualityOption("2"), { bitrateGear: 2 });
  assert.deepEqual(parseQualityOption("bad"), { bitrateGear: 1 });
  assert.deepEqual(parseQualityOption(undefined), { bitrateGear: 1 });
  assert.equal(getQualityOptionValue(1, "10000-100000"), "1-dynamic");
  assert.equal(getQualityOptionValue(1, { min: 10000, max: 100000 }), "1-dynamic");
  assert.equal(getQualityOptionValue(1, "dynamic"), "1-dynamic");
  assert.equal(getQualityOptionValue(1, "official"), "1");
  assert.equal(getQualityOptionValue(1, undefined), "1");
  assert.equal(getQualityOptionValue("2", "10000-100000"), "2");
  assert.equal(getQualityOptionValue(2, undefined), "2");
  assert.equal(getQualityOptionValue("bad", "10000-100000"), "1-dynamic");
});

test("legacy default quality profiles migrate to 超清（官方码率） once with schema v3", () => {
  assert.equal(SETTINGS_SCHEMA_VERSION, 3);
  // <=0.3.9 defaulted to gear 2 (均衡).
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 2 }), "1");
  assert.equal(migrateLegacyQualityOption({ bitrateGear: "2" }), "1");
  assert.equal(migrateLegacyQualityOption({ bitrateGear: "2", settingsSchemaVersion: 1 }), "1");
  // Gear 1 without a saved range already loads as the official profile.
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 1 }), null);
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 1, settingsSchemaVersion: 1 }), null);
  // 0.3.10–0.3.36 defaulted to 超清（动态码率） (gear 1 + custom range).
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 1, bitrateRange: "10000-100000" }), "1");
  assert.equal(
    migrateLegacyQualityOption({
      bitrateGear: 1,
      bitrateRange: "10000-100000",
      settingsSchemaVersion: 2,
    }),
    "1",
  );
  assert.equal(
    migrateLegacyQualityOption({
      bitrateGear: "1",
      bitrateRange: { min: 10000, max: 100000 },
      settingsSchemaVersion: 2,
    }),
    "1",
  );
  // Explicit official / 均衡 choices from the old schema are preserved.
  assert.equal(
    migrateLegacyQualityOption({ bitrateGear: 1, bitrateRange: "official", settingsSchemaVersion: 2 }),
    null,
  );
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 2, settingsSchemaVersion: 2 }), null);
  assert.equal(
    migrateLegacyQualityOption({ bitrateGear: 2, bitrateRange: "official", settingsSchemaVersion: 2 }),
    null,
  );
  // Schema v3 keeps explicit 超清（动态码率） and 均衡 choices.
  assert.equal(
    migrateLegacyQualityOption({
      bitrateGear: 1,
      bitrateRange: "10000-100000",
      settingsSchemaVersion: 3,
    }),
    null,
  );
  assert.equal(migrateLegacyQualityOption({ bitrateGear: 2, settingsSchemaVersion: 3 }), null);
  assert.equal(migrateLegacyQualityOption({}), null);
  assert.equal(migrateLegacyQualityOption(null), null);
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
