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
// v2 (0.3.10+) defaults to gear 1 (超清).
export const SETTINGS_SCHEMA_VERSION = 2;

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

// Optional experimental upper-limit override for the 超清 (gear 1) tier. The
// official page hardcodes 10000/5000, but the launch parameter and
// ResetVideoBitrate command accept a positive integer; whether the cloud
// honors values above 10000 is unverified, so this is opt-in only.
export const BITRATE_LIMIT_MIN = 1000;
export const BITRATE_LIMIT_MAX = 50000;
export const BITRATE_LIMIT_OPTIONS = [15000, 20000, 30000];

export function normalizeBitrateLimit(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim().toLowerCase();
  if (!text || text === "official" || text === "auto" || text === "default") return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < BITRATE_LIMIT_MIN || rounded > BITRATE_LIMIT_MAX) return null;
  return rounded;
}

export function getBitrateGearRangeInfo(value, { bitrateLimit } = {}) {
  const info = getBitrateGearInfo(value);
  const override = info.gear === 1 ? normalizeBitrateLimit(bitrateLimit) : null;
  if (override === null || override <= info.upperLimit) {
    return { ...info, customUpperLimit: null };
  }
  const scaledMBPerMinute = Math.round(
    (info.estimatedMBPerMinute * override) / info.upperLimit,
  );
  return {
    ...info,
    upperLimit: override,
    estimatedMBPerMinute: Math.max(info.estimatedMBPerMinute, scaledMBPerMinute),
    customUpperLimit: override,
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

// <=0.3.9 stored gear 2 (均衡) by default. Migrate that old value to gear 1
// (超清) once (until the settings schema marker is saved), while later
// explicit 均衡 choices (schema v2) are preserved.
export function migrateLegacyBitrateGear(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Number(raw.settingsSchemaVersion) >= SETTINGS_SCHEMA_VERSION) return null;
  if (String(raw.bitrateGear ?? "") !== "2") return null;
  return 1;
}
