// Official cloud-page quality tiers and live switch packet plan.
// Source: official modal-0a071ac8.js / WelinkCloudGame.min.js (5.15.2):
//   超清 = gear 1 (bitRateGear "1"), UI key SD, 10000/5000 kbps, ~40MB/min
//   均衡 = gear 2 (bitRateGear "2"), UI key HD, 8000/2000 kbps, ~24MB/min
// The official in-game quality panel calls setBitrateRange(lower, upper),
// which sends SimpleCmd ResetVideoBitrate(upper) then autoBitrateAdjust(lower)
// on the active DataChannel without reconnecting the stream.

import { WELINK } from "./constants.mjs";
import {
  buildAutoBitrateAdjustCmdBytes,
  buildResetVideoBitrateCmdBytes,
} from "./browser-protocol.mjs";

// Stored GUI settings (localStorage) schema. v1 (<=0.3.9) defaulted to gear 2;
// v2 (0.3.10–0.3.36) defaulted to 超清（动态码率）; v3 (0.3.37+) defaults to
// 超清（官方码率）.
export const SETTINGS_SCHEMA_VERSION = 3;

const DEFAULT_BITRATE_GEAR = Number(WELINK.launch.defaultBitRateGear);

// Official in-game 帧率选择 offers only 30帧 and 60帧 (mount-cb985748.js).
export const FPS_OPTIONS = [30, 60];

export function isKnownFps(value) {
  if (value === null || value === undefined || value === "") return false;
  const n = Number(value);
  return FPS_OPTIONS.includes(n);
}

export function normalizeFps(value, fallback = WELINK.launch.fps) {
  if (isKnownFps(value)) return Number(value);
  if (isKnownFps(fallback)) return Number(fallback);
  return Number(WELINK.launch.fps) || 60;
}

export function getFpsInfo(value) {
  const fps = normalizeFps(value);
  return { fps, label: `${fps}帧` };
}

export function isKnownBitrateGear(value) {
  if (value === null || value === undefined || value === "") return false;
  return Object.prototype.hasOwnProperty.call(WELINK.launch.bitRateGears, String(value));
}

export function normalizeBitrateGear(value, fallback = DEFAULT_BITRATE_GEAR) {
  if (isKnownBitrateGear(value)) return Number(value);
  if (isKnownBitrateGear(fallback)) return Number(fallback);
  return DEFAULT_BITRATE_GEAR;
}

export function getBitrateGearInfo(value) {
  const gear = normalizeBitrateGear(value);
  const info = WELINK.launch.bitRateGears[String(gear)] || {};
  return {
    gear,
    label: String(info.label || `档位 ${gear}`),
    upperLimit: Number(info.upperLimit) || 0,
    lowerLimit: Number(info.lowerLimit) || 0,
    estimatedMBPerMinute: Number(info.estimatedMBPerMinute) || 0,
  };
}

// Optional experimental dynamic bitrate range for the 超清 (gear 1) tier.
// The official page hardcodes 5000-10000, but the cloud SDK's
// setBitrateRange(lower, upper) accepts a custom range. We request a high
// upper bound (100000) with a 10000 floor so the cloud can raise bitrate
// during gameplay and lower it in static scenes. Whether the cloud honors
// values above 10000 is unverified, so the official range stays selectable.
export const BITRATE_RANGE_MIN = 1000;
export const BITRATE_RANGE_MAX = 100000;
export const DYNAMIC_BITRATE_RANGE = Object.freeze({ min: 10000, max: 100000 });

function toRangeNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value) : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export function normalizeBitrateRange(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (!text || text === "official" || text === "auto" || text === "default") return null;
    if (text === "dynamic") return { ...DYNAMIC_BITRATE_RANGE };
    const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*[-–~]\s*([+-]?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const min = toRangeNumber(match[1]);
    const max = toRangeNumber(match[2]);
    if (min === null || max === null) return null;
    if (min < BITRATE_RANGE_MIN || max > BITRATE_RANGE_MAX || max <= min) return null;
    return { min, max };
  }
  if (typeof value === "object") {
    const min = toRangeNumber(value.min);
    const max = toRangeNumber(value.max);
    if (min === null || max === null) return null;
    if (min < BITRATE_RANGE_MIN || max > BITRATE_RANGE_MAX || max <= min) return null;
    return { min, max };
  }
  return null;
}

export function formatBitrateRange(value) {
  const range = normalizeBitrateRange(value);
  return range ? `${range.min}-${range.max}` : null;
}

// Combined launcher quality selector values: 超清（动态码率）binds gear 1 with
// the experimental dynamic range, while 超清 uses the official 5000-10000
// range (the default) and 均衡 stays gear 2. Persisted settings keep the
// separate bitrateGear/bitrateRange fields so older versions and the CLI
// still work.
export const QUALITY_OPTION_SUPER_DYNAMIC = "1-dynamic";

export function getQualityOptionValue(bitrateGear, bitrateRange) {
  const gear = normalizeBitrateGear(bitrateGear);
  if (gear !== 1) return "2";
  return normalizeBitrateRange(bitrateRange) ? QUALITY_OPTION_SUPER_DYNAMIC : "1";
}

export function parseQualityOption(value) {
  if (String(value) === QUALITY_OPTION_SUPER_DYNAMIC) {
    return { bitrateGear: 1, bitrateRange: { ...DYNAMIC_BITRATE_RANGE } };
  }
  if (String(value) === "2") return { bitrateGear: 2 };
  return { bitrateGear: 1 };
}

export function getBitrateGearRangeInfo(value, { bitrateRange } = {}) {
  const info = getBitrateGearInfo(value);
  const range = info.gear === 1 ? normalizeBitrateRange(bitrateRange) : null;
  if (!range || (range.min === info.lowerLimit && range.max === info.upperLimit)) {
    return { ...info, customRange: null };
  }
  const scaledMBPerMinute = Math.round(
    (info.estimatedMBPerMinute * range.max) / info.upperLimit,
  );
  return {
    ...info,
    lowerLimit: range.min,
    upperLimit: range.max,
    estimatedMBPerMinute: Math.max(info.estimatedMBPerMinute, scaledMBPerMinute),
    customRange: range,
  };
}

// Official setBitrateRange order for both 1<->2 switches:
// ResetVideoBitrate(new upper), then autoBitrateAdjust(new lower).
export function buildQualitySwitchPackets(value, options = {}) {
  const info = getBitrateGearRangeInfo(value, options);
  return [
    {
      name: "ResetVideoBitrate",
      value: info.upperLimit,
      bytes: buildResetVideoBitrateCmdBytes(info.upperLimit),
    },
    {
      name: "autoBitrateAdjust",
      value: info.lowerLimit,
      bytes: buildAutoBitrateAdjustCmdBytes(info.lowerLimit),
    },
  ];
}

// Legacy default profiles migrate once (until the current schema marker is
// saved) to the v3 default 超清（官方码率）selector value "1":
// - <=0.3.9 stored gear 2 (均衡) by default;
// - 0.3.10–0.3.36 stored 超清（动态码率） (gear 1 + custom range) by default.
// Explicit choices saved with the current schema (e.g. 均衡 or 动态码率) are
// preserved.
export function migrateLegacyQualityOption(raw) {
  if (!raw || typeof raw !== "object") return null;
  const version = Number(raw.settingsSchemaVersion) || 0;
  if (version >= SETTINGS_SCHEMA_VERSION) return null;
  if (version < 2 && String(raw.bitrateGear ?? "") === "2") return "1";
  if (
    normalizeBitrateGear(raw.bitrateGear) === 1 &&
    normalizeBitrateRange(raw.bitrateRange) !== null
  ) {
    return "1";
  }
  return null;
}
