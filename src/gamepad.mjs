// Browser-safe mirror of the official cloud SDK's gamepad handling:
//   - S(): gamepad normalization (standard vs legacy button/axis layouts)
//   - G()/L(): navigator.getGamepads collection with normalized indices
//   - u(): PS4/PS5 detection gated by gsInfo.ps4
//   - p(): axis mapping (Xbox vs PS4 center/negation/threshold)
//   - PS4/Xbox button state for CtrlMsgV2
//   - legacy CtrlMsg transition generation for Xbox and PS4 pads
//   - vibration effect payloads (OnOthers "手柄震动")
// Pure functions only: no DOM/Electron dependencies so node:test can cover them.

export const GAME_PAD_TYPE = Object.freeze({
  XBOX_DEVICE_ID: 11, // official Vq
  PS4_DEVICE_ID: 12, // official Ro
  PS5_DEVICE_ID: 13,
});

export const GAME_PAD_TYPE_VALUES = Object.freeze({
  XBOX: 0,
  PS4: 1,
  PS5: 2,
});

export const GAMEPAD_AXIS_ACTIONS = Object.freeze({
  LX: 1027,
  LY: 1028,
  RX: 1029,
  RY: 1030,
});

export const PS4_LEGACY_ACTIONS = Object.freeze({
  PAD_BUTTONS: 1031, // official pN
  CUS_BUTTONS: 1032, // official D8
  EXP_BUTTONS: 1033, // official Mp
  LEFT_TRIGGER: 1025,
  RIGHT_TRIGGER: 1026,
});

export const XINPUT_BUTTON_BITS = Object.freeze([
  4096, 8192, 16384, 32768, 256, 512, 255, 255, 32, 16, 64, 128, 1, 2, 4, 8, 0, 0,
]);

// Bits summed by the CtrlMsgV2 Xbox path. Official V2 uses 0 at trigger
// indices 6/7 (unlike the legacy table's 255 placeholders); trigger values are
// sent only in the separate analog leftTrigger/rightTrigger fields.
export const XINPUT_V2_BUTTON_BITS = Object.freeze([
  4096, 8192, 16384, 32768, 256, 512, 0, 0, 32, 16, 64, 128, 1, 2, 4, 8, 0, 0,
]);

// Official DS4 button table (type 0 = pad buttons, 1 = cus, 2 = exp;
// isCrossBtn entries OR into the dpad mask).
export const DS4_BUTTON_TABLE = Object.freeze([
  { value: 32, type: 0 }, // cross
  { value: 64, type: 0 }, // circle
  { value: 16, type: 0 }, // square
  { value: 128, type: 0 }, // triangle
  { value: 1, type: 1 }, // l1
  { value: 2, type: 1 }, // r1
  { value: 4, type: 1 }, // l2
  { value: 8, type: 1 }, // r2
  { value: 16, type: 1 }, // share
  { value: 32, type: 1 }, // option
  { value: 64, type: 1 }, // l3
  { value: 128, type: 1 }, // r3
  { value: 0, type: 0, isCrossBtn: true, mask: 1 }, // dpad up
  { value: 4, type: 0, isCrossBtn: true, mask: 2 }, // dpad down
  { value: 6, type: 0, isCrossBtn: true, mask: 4 }, // dpad left
  { value: 2, type: 0, isCrossBtn: true, mask: 8 }, // dpad right
  { value: 1, type: 2 }, // ps
  { value: 2, type: 2 }, // touchpad
  { value: 0, type: 2 },
]);

const PS4_ID_MARKERS = [
  "054c-",
  "vendor: 054c",
  "playstation",
  "dualsense",
  "dualshock",
  "ds4",
  "ds5",
  "ps3",
  "ps4",
  "ps5",
];
const XBOX_ID_MARKERS = ["xbox", "xinput"];
const PS5_PRODUCT_IDS = Object.freeze([0x0ce6, 0x0df2]);

function lowerId(id) {
  return String(id ?? "").toLocaleLowerCase();
}

function validUsbId(hex) {
  const value = Number.parseInt(hex, 16);
  return Number.isInteger(value) && value > 0 && value <= 0xffff ? value : null;
}

// Chromium exposes the OS controller identity in Gamepad.id. Depending on the
// platform it looks like "Vendor: 045e Product: 0b13", "054c-05c4-...", or
// "0x054c:0x05c4". Return the real USB IDs so they can be forwarded unchanged
// to the game instead of replacing them with a hardcoded family placeholder.
export function parseGamepadUsbIds(id) {
  const text = String(id ?? "");
  if (!text) return null;
  const named = text.match(
    /vendor:\s*(?:0x)?([0-9a-f]{1,4})\b[\s,;/|_-]{0,8}product:\s*(?:0x)?([0-9a-f]{1,4})\b/i,
  );
  if (named) {
    const vendorId = validUsbId(named[1]);
    const productId = validUsbId(named[2]);
    if (vendorId !== null && productId !== null) return { vendorId, productId };
  }
  const colon = text.match(/(?:^|[^0-9a-f])0x([0-9a-f]{4})\s*[:/]\s*0x([0-9a-f]{4})(?![0-9a-f])/i);
  if (colon) {
    const vendorId = validUsbId(colon[1]);
    const productId = validUsbId(colon[2]);
    if (vendorId !== null && productId !== null) return { vendorId, productId };
  }
  const leadingColon = text.match(/^\s*([0-9a-f]{4}):([0-9a-f]{4})(?:[-:\s]|$)/i);
  if (leadingColon) {
    const vendorId = validUsbId(leadingColon[1]);
    const productId = validUsbId(leadingColon[2]);
    if (vendorId !== null && productId !== null) return { vendorId, productId };
  }
  const leadingDash = text.match(/^\s*([0-9a-f]{4})-([0-9a-f]{4})(?:-|\b)/i);
  if (leadingDash) {
    const vendorId = validUsbId(leadingDash[1]);
    const productId = validUsbId(leadingDash[2]);
    if (vendorId !== null && productId !== null) return { vendorId, productId };
  }
  return null;
}

export function isPlayStationGamepadId(id) {
  const s = lowerId(id);
  if (s.includes("xbox") || s.includes("xinput")) return false;
  const parsed = parseGamepadUsbIds(id);
  if (parsed && parsed.vendorId === 0x054c) return true;
  return PS4_ID_MARKERS.some((marker) => s.includes(marker));
}

export function isXboxGamepadId(id) {
  const parsed = parseGamepadUsbIds(id);
  if (parsed) return parsed.vendorId === 0x045e;
  const s = lowerId(id);
  return XBOX_ID_MARKERS.some((marker) => s.includes(marker));
}

export function isPs5GamepadId(id) {
  if (!isPlayStationGamepadId(id)) return false;
  const parsed = parseGamepadUsbIds(id);
  if (parsed) return PS5_PRODUCT_IDS.includes(parsed.productId);
  const s = lowerId(id);
  return (
    s.includes("dualsense") ||
    s.includes("ds5") ||
    s.includes("ps5") ||
    s.includes("playstation 5")
  );
}

// Official u(id): PS4/PS5 protocol path only when gsInfo.ps4 is enabled AND
// the pad id is PlayStation-like (Xbox ids are still excluded).
export function isPs4GamepadId(id, gsInfo) {
  if (!gsInfo?.ps4) return false;
  return isPlayStationGamepadId(id);
}

// Choose the connect protocol type without altering the reported device
// identity. Official web SDK only switches between Xbox and PS4 input paths
// (gated by gsInfo.ps4) even for DualSense pads; keep that compatibility
// behavior while OnGamePadDeviceChange carries the real OS IDs.
export function resolveGamepadPadTypeId(id, gsInfo) {
  if (isPs4GamepadId(id, gsInfo)) return GAME_PAD_TYPE.PS4_DEVICE_ID;
  return GAME_PAD_TYPE.XBOX_DEVICE_ID;
}

// Snapshot of the OS-recognized controller: raw Gamepad.id plus parsed USB
// IDs. No vendor/product rewriting happens here; missing IDs stay null so the
// payload builder only falls back when the OS truly gave us nothing.
export function describeGamepadDevice(pad) {
  const rawId = String(pad?.id ?? "");
  const parsed = parseGamepadUsbIds(rawId);
  const ps = isPlayStationGamepadId(rawId);
  const xbox = !ps && isXboxGamepadId(rawId);
  const ps5 = ps && isPs5GamepadId(rawId);
  return {
    id: rawId,
    family: ps ? "ps" : xbox ? "xbox" : "generic",
    type: ps ? "ps" : "xbox",
    playStationModel: ps ? (ps5 ? "ps5" : "ps4") : null,
    vendorId: parsed ? parsed.vendorId : null,
    productId: parsed ? parsed.productId : null,
    fromOs: Boolean(parsed),
  };
}

export function findGamepadIdentity(pads) {
  const list = pads && typeof pads[Symbol.iterator] === "function" ? Array.from(pads) : [];
  for (const pad of list) {
    if (!pad || pad.connected === false) continue;
    return describeGamepadDevice(pad);
  }
  return null;
}

export function gamepadDeviceIdentityKey(identity) {
  if (!identity) return "";
  const vid = Number.isInteger(identity.vendorId) ? identity.vendorId.toString(16) : "-";
  const pid = Number.isInteger(identity.productId) ? identity.productId.toString(16) : "-";
  return [
    identity.family || "",
    identity.playStationModel || "",
    vid,
    pid,
    String(identity.id || ""),
  ].join("|");
}

export function formatGamepadIdForLog(id, maxLength = 120) {
  const s = String(id ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  if (s.length <= maxLength) return s;
  return `${s.slice(0, Math.max(0, maxLength - 1))}…`;
}

// Official page-level detectGamepadType(): first non-null pad decides the
// advertised device family (PlayStation-like id -> "ps", otherwise "xbox").
export function detectGamepadDeviceType(pads) {
  const list = pads && typeof pads[Symbol.iterator] === "function" ? Array.from(pads) : [];
  for (const pad of list) {
    if (!pad) continue;
    return isPlayStationGamepadId(pad.id) ? "ps" : "xbox";
  }
  return null;
}

// Official S(t): return standard mapping pads unchanged; otherwise remap
// legacy button/axis layouts into the 16-button/4-axis browser layout.
export function normalizeGamepad(pad) {
  if (!pad) return pad;
  const buttons = Array.isArray(pad.buttons) ? pad.buttons : [];
  const rawAxes = Array.isArray(pad.axes) ? pad.axes : [];
  if (pad.mapping === "standard" || (buttons.length === 17 && rawAxes.length === 4)) {
    return pad;
  }
  const axes = [...rawAxes];
  let s = axes[9];
  let a = axes[0];
  let r = axes[1];
  let o = axes[2];
  let i = axes[5];
  let l = { pressed: 0 < axes[3] ? 1 : 0, value: axes[3] };
  let p = { pressed: 0 < axes[4] ? 1 : 0, value: axes[4] };
  if (String(pad.id ?? "").includes("Unknow") && axes.length === 10) {
    l = { pressed: 0 < axes[4] ? 1 : 0, value: axes[4] };
    p = { pressed: 0 < axes[3] ? 1 : 0, value: axes[3] };
  }
  if (axes.length === 5 || axes.length === 7) {
    s = axes[0];
    a = axes[1];
    r = axes[2];
    o = axes[3];
    i = axes[4];
  } else if (axes.length === 9) {
    s = axes[6];
    a = axes[1];
    r = axes[2];
    o = axes[4];
    i = axes[5];
    l = { pressed: axes[7] < 0 ? 1 : 0, value: -axes[7] };
    p = { pressed: axes[8] < 0 ? 1 : 0, value: -axes[8] };
  }
  const up = { pressed: Math.abs(s + 1) < 0.01 ? 1 : 0 };
  const right = { pressed: Math.abs(s - 0.14286) < 0.01 ? 1 : 0 };
  const down = { pressed: Math.abs(s - 0.71429) < 0.01 ? 1 : 0 };
  const left = { pressed: Math.abs(s + 0.42857) < 0.01 ? 1 : 0 };
  const d = [];
  if (buttons.length === 12) {
    d[0] = buttons[2];
    d[1] = buttons[1];
    d[2] = buttons[3];
    d[3] = buttons[0];
    d[4] = buttons[4];
    d[5] = buttons[5];
    d[6] = buttons[6];
    d[7] = buttons[7];
    d[8] = buttons[8];
    d[9] = buttons[9];
    d[10] = buttons[10];
    d[11] = buttons[11];
    d[12] = up;
    d[13] = right;
    d[14] = down;
    d[15] = left;
  } else if (buttons.length === 15) {
    d[0] = buttons[0];
    d[1] = buttons[1];
    d[2] = buttons[3];
    d[3] = buttons[4];
    d[4] = buttons[6];
    d[5] = buttons[7];
    d[6] = l;
    d[7] = p;
    d[8] = buttons[10];
    d[9] = buttons[11];
    d[10] = buttons[13];
    d[11] = buttons[14];
    d[12] = up;
    d[13] = right;
    d[14] = down;
    d[15] = left;
  }
  if (Math.abs(o) <= 0.2) o = 0;
  const [ax0, ax1] = pairAxis(a, r);
  const [ax2, ax3] = pairAxis(o, i);
  return {
    id: pad.id,
    connected: pad.connected,
    index: pad.index,
    mapping: pad.mapping,
    buttons: d,
    axes: [ax0, ax1, ax2, ax3],
    vibrationActuator: pad.vibrationActuator,
  };
}

function pairAxis(x, y) {
  if (x === 0 && y === 0) return [0, 0];
  const mag = Math.sqrt(x * x + y * y);
  if (mag > 1) return [x / mag, y / mag];
  return [x, y];
}

// Official G(): collect raw pads into a list with filtered-out pads removing
// their slot (adjusted `index`). Keeps vibrationActuator for rumble.
export function collectGamepads(navigatorLike = globalThis.navigator, blacklist = []) {
  const nav = navigatorLike;
  let raw = [];
  if (nav) {
    if (typeof nav.getGamepads === "function") raw = nav.getGamepads();
    else if (typeof nav.webkitGetGamepads === "function") raw = nav.webkitGetGamepads();
  }
  if (!raw) raw = [];
  if (typeof raw.forEach !== "function" && typeof raw !== "string" && raw.length !== undefined) {
    raw = Object.values(raw);
  }
  const list = [];
  let excluded = 0;
  const blocked = Array.isArray(blacklist) ? blacklist.map((item) => lowerId(item)).filter(Boolean) : [];
  const iterable = Array.from(raw || []);
  for (let i = 0; i < iterable.length; i++) {
    const pad = iterable[i];
    if (!pad) {
      list.push(null);
      continue;
    }
    const idLower = lowerId(pad.id);
    if (blocked.some((entry) => idLower.includes(entry))) {
      excluded += 1;
      list.push(null);
      continue;
    }
    list.push({
      id: pad.id,
      mapping: pad.mapping,
      vibrationActuator: pad.vibrationActuator,
      axes: pad.axes,
      connected: pad.connected,
      buttons: pad.buttons,
      index: Number(pad.index) - excluded,
    });
  }
  return list;
}

// Official L(): sparse normalized pad array indexed by normalized index.
export function listNormalizedGamepads(navigatorLike = globalThis.navigator, blacklist = []) {
  const rawList = collectGamepads(navigatorLike, blacklist);
  const out = [];
  for (const pad of rawList) {
    if (!pad) continue;
    out[pad.index] = normalizeGamepad(pad);
  }
  return out;
}

// Official p(): axis center/threshold/negation mapping.
export function computeAxisValues(axes = [], isPs4 = false) {
  const threshold = parseInt(0.05 * 32767, 10);
  const list = axes || [];
  const read = (idx) => {
    const n = Number(list[idx]);
    return Number.isFinite(n) ? n : 0;
  };
  let lx;
  let ly;
  let rx;
  let ry;
  if (isPs4) {
    lx = Math.round(32767 * read(0));
    ly = Math.round(32767 * read(1));
    rx = Math.round(32767 * read(2));
    ry = Math.round(32767 * read(3));
  } else {
    lx = Math.round(32767 * read(0));
    ly = Math.round(-32767 * read(1));
    rx = Math.round(32767 * read(2));
    ry = Math.round(-32767 * read(3));
  }
  const center = isPs4 ? 128 : 0;
  if (Math.abs(lx) < threshold) lx = center;
  if (Math.abs(ly) < threshold) ly = center;
  if (Math.abs(rx) < threshold) rx = center;
  if (Math.abs(ry) < threshold) ry = center;
  return { LX: lx, LY: ly, RX: rx, RY: ry };
}

// Official f(): dpad mask -> DS4 pad buttons code (0..8).
export function mapDpadButtonsMask(mask) {
  switch (Number(mask)) {
    case 1:
      return 0; // UP
    case 2:
      return 4; // DOWN
    case 4:
      return 6; // LEFT
    case 8:
      return 2; // RIGHT
    case 5:
      return 7; // TOPLEFT
    case 9:
      return 1; // TOPRIGHT
    case 6:
      return 5; // LOWERLEFT
    case 10:
      return 3; // LOWERRIGHT
    default:
      return 8; // NOSIGNAL
  }
}

function triggerByte(button) {
  const value = Number(button?.value ?? 0);
  if (!Number.isFinite(value)) return 0;
  const parsed = parseInt(255 * value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function readPs4Buttons(pad) {
  const buttons = Array.isArray(pad?.buttons) ? pad.buttons : [];
  let padbuttons = 0;
  let cusbuttons = 0;
  let expbuttons = 0;
  let dpadMask = 0;
  let leftTrigger = 0;
  let rightTrigger = 0;
  for (let index = 0; index < buttons.length; index++) {
    const btn = buttons[index];
    const desc = DS4_BUTTON_TABLE[index];
    if (btn?.pressed && desc) {
      if (desc.type === 0) {
        if (desc.isCrossBtn) dpadMask |= desc.mask;
        else padbuttons += desc.value;
      } else if (desc.type === 1) {
        cusbuttons += desc.value;
      } else if (desc.type === 2) {
        expbuttons += desc.value;
      }
    }
    if (index === 6) leftTrigger = triggerByte(btn);
    else if (index === 7) rightTrigger = triggerByte(btn);
  }
  padbuttons |= mapDpadButtonsMask(dpadMask);
  return { padbuttons, cusbuttons, expbuttons, leftTrigger, rightTrigger };
}

export function readPs4NewState(pad) {
  const buttons = readPs4Buttons(pad);
  const axes = computeAxisValues(pad?.axes || [], true);
  return { ...buttons, ...axes };
}

export function readXboxNewState(pad) {
  const buttons = Array.isArray(pad?.buttons) ? pad.buttons : [];
  let wbuttons = 0;
  let leftTrigger = 0;
  let rightTrigger = 0;
  for (let index = 0; index < buttons.length; index++) {
    const btn = buttons[index];
    if (btn?.pressed) wbuttons += XINPUT_V2_BUTTON_BITS[index] || 0;
    if (index === 6) leftTrigger = triggerByte(btn);
    else if (index === 7) rightTrigger = triggerByte(btn);
  }
  const axes = computeAxisValues(pad?.axes || [], false);
  return { wbuttons, leftTrigger, rightTrigger, ...axes };
}

export function sameGamepadState(prev, next) {
  if (!prev || !next) return false;
  const keys = Object.keys(next);
  for (const key of keys) {
    if (prev[key] !== next[key]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Legacy CtrlMsg transition generation (official R()/NH() paths)
// ---------------------------------------------------------------------------

function emptyLegacyXboxState() {
  return {
    buttons: {},
    trigger: {},
    axes: [0, 0, 0, 0],
    buttonMask: 0,
  };
}

// Official legacy Xbox loop: button bits accumulate in a running mask,
// triggers send 0..255 as separate actions, axes send LX/LY/RX/RY.
export function computeLegacyXboxTransitions(prev, pad, index = 0) {
  const idx = Number(index) || 0;
  const buttons = Array.isArray(pad?.buttons) ? pad.buttons : [];
  const entries = [];
  const first = !prev;
  const next = prev
    ? {
        buttons: { ...(prev.buttons || {}) },
        trigger: { ...(prev.trigger || {}) },
        axes: Array.isArray(prev.axes) ? [...prev.axes] : [0, 0, 0, 0],
        buttonMask: Number(prev.buttonMask) || 0,
      }
    : emptyLegacyXboxState();
  for (let t = 0; t < buttons.length; t++) {
    const btn = buttons[t];
    const pressed = btn?.pressed ? 1 : 0;
    const isTrigger = t === 6 || t === 7;
    let action = 1024;
    let bit = XINPUT_BUTTON_BITS[t] || 0;
    if (t === 6) action = 1025;
    else if (t === 7) action = 1026;
    if (isTrigger) bit = triggerByte(btn);
    if (!first) {
      const changed = next.buttons[t] != pressed || (isTrigger && (next.trigger[t] !== bit || bit > 0));
      if (changed) {
        if (isTrigger) {
          entries.push({ index: idx, action, value: pressed ? bit : 0 });
        } else {
          if (pressed) next.buttonMask += bit;
          else next.buttonMask -= bit;
          entries.push({ index: idx, action: 1024, value: next.buttonMask });
        }
      }
    } else if (pressed) {
      if (isTrigger) {
        // Official first-seen branch sends R(r[t], ...) (255 placeholder);
        // the analog value is sent on the next change.
        entries.push({ index: idx, action, value: XINPUT_BUTTON_BITS[t] || 0 });
      } else {
        next.buttonMask += bit;
        entries.push({ index: idx, action: 1024, value: next.buttonMask });
      }
    }
    next.buttons[t] = pressed;
    if (isTrigger) next.trigger[t] = bit;
  }
  const axes = computeAxisValues(pad?.axes || [], false);
  const axisValues = [axes.LX, axes.LY, axes.RX, axes.RY];
  const axisActions = [
    GAMEPAD_AXIS_ACTIONS.LX,
    GAMEPAD_AXIS_ACTIONS.LY,
    GAMEPAD_AXIS_ACTIONS.RX,
    GAMEPAD_AXIS_ACTIONS.RY,
  ];
  for (let i = 0; i < 4; i++) {
    const value = axisValues[i];
    if (first) {
      if (value !== 0) entries.push({ index: idx, action: axisActions[i], value });
    } else if (next.axes[i] !== value) {
      entries.push({ index: idx, action: axisActions[i], value });
    }
    next.axes[i] = value;
  }
  return { entries, next };
}

function emptyLegacyPs4State() {
  // Official T[e] starts as {buttons:0,...} where button1/2/3 are undefined,
  // so the first legacy poll emits them once. Shared per-pad axes are cached
  // separately (official y[e]); on the first poll only nonzero axes send.
  return {
    button1: undefined,
    button2: undefined,
    button3: undefined,
    leftTrigger: 0,
    rightTrigger: 0,
    axes: undefined,
  };
}

// Official CtrlMsgV2 caches start as zeroed objects (C[e]/T[e]) and only send
// when the current state differs, so a resting Xbox pad sends no state frame.
export function createZeroXboxState() {
  return { wbuttons: 0, leftTrigger: 0, rightTrigger: 0, LX: 0, LY: 0, RX: 0, RY: 0 };
}

export function createZeroPs4State() {
  // Official V2 PS4 cache T[e] starts with button groups undefined while
  // triggers/axes default to 0, so the first poll always emits one state frame.
  return {
    padbuttons: undefined,
    cusbuttons: undefined,
    expbuttons: undefined,
    leftTrigger: 0,
    rightTrigger: 0,
    LX: 0,
    LY: 0,
    RX: 0,
    RY: 0,
  };
}

// Official legacy PS4 branch: compares the four DS4 button groups + triggers
// (legacy protocol carries PS4 input as XINPUT-indexed keyboard-style actions)
// and the shared axes (isPs4 = true, so center 128 is sent on first poll).
export function computeLegacyPs4Transitions(prev, pad, index = 0) {
  const idx = Number(index) || 0;
  const state = readPs4Buttons(pad);
  const axes = computeAxisValues(pad?.axes || [], true);
  const current = {
    button1: state.padbuttons,
    button2: state.cusbuttons,
    button3: state.expbuttons,
    leftTrigger: state.leftTrigger,
    rightTrigger: state.rightTrigger,
    axes: [axes.LX, axes.LY, axes.RX, axes.RY],
  };
  const previous = prev || emptyLegacyPs4State();
  const entries = [];
  const pushIfChanged = (key, action) => {
    if (previous[key] !== current[key]) {
      entries.push({ index: idx, action, value: current[key] });
    }
  };
  pushIfChanged("button1", PS4_LEGACY_ACTIONS.PAD_BUTTONS);
  pushIfChanged("button2", PS4_LEGACY_ACTIONS.CUS_BUTTONS);
  pushIfChanged("button3", PS4_LEGACY_ACTIONS.EXP_BUTTONS);
  pushIfChanged("leftTrigger", PS4_LEGACY_ACTIONS.LEFT_TRIGGER);
  pushIfChanged("rightTrigger", PS4_LEGACY_ACTIONS.RIGHT_TRIGGER);
  const previousAxes = Array.isArray(previous.axes) ? previous.axes : null;
  const axisActions = [
    GAMEPAD_AXIS_ACTIONS.LX,
    GAMEPAD_AXIS_ACTIONS.LY,
    GAMEPAD_AXIS_ACTIONS.RX,
    GAMEPAD_AXIS_ACTIONS.RY,
  ];
  for (let i = 0; i < 4; i++) {
    const value = current.axes[i];
    if (!previousAxes) {
      if (value !== 0) entries.push({ index: idx, action: axisActions[i], value });
    } else if (previousAxes[i] !== value) {
      entries.push({ index: idx, action: axisActions[i], value });
    }
  }
  return { entries, next: current };
}

// ---------------------------------------------------------------------------
// Vibration (OnOthers "手柄震动")
// ---------------------------------------------------------------------------

// Official V(t, value): arg2 is "weak|strong" in raw actuator units (0..65535).
// Vibration state belongs to the physical pad index, not a game button.
export function parseVibrationEffect(value) {
  const parts = String(value ?? "").split("|");
  const parsePart = (raw) => {
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(65535, n);
  };
  const weak = parsePart(parts[0]);
  const strong = parsePart(parts[1]);
  if (weak === 0 && strong === 0) {
    return { weak: 0, strong: 0, duration: 0, weakMagnitude: 0, strongMagnitude: 0 };
  }
  return {
    weak,
    strong,
    duration: 5000,
    weakMagnitude: weak / 65535,
    strongMagnitude: strong / 65535,
  };
}

export function buildVibrationPlayEffectOptions(weak, strong) {
  const w = Math.max(0, Math.min(65535, Number(weak) || 0));
  const s = Math.max(0, Math.min(65535, Number(strong) || 0));
  if (w === 0 && s === 0) {
    return { duration: 0, weakMagnitude: 0, strongMagnitude: 0 };
  }
  return { duration: 5000, weakMagnitude: w / 65535, strongMagnitude: s / 65535 };
}
