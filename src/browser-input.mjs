// Browser-safe encoder for the official web SDK's legacy input protocol:
//   SimpleCmd { cmd: "CtrlMsg", data: InputOPData.serializeBinary() }
//   InputOPData   { repeated opList field 1: OneInputOPData }
//   OneInputOPData { inputOp=1, inputState=2, value=3, cursorPos=4,
//                     mousePos=5, opDevice=6, xinputUserIndex=7 }
//   CoordinatePos { x=1, y=2 }
// All integer fields are protobuf int32 varints (negative values use the
// 64-bit two's-complement 10-byte encoding, same as jspb's BinaryWriter).

import { concatBytes, encodeSimpleCmdBytes } from "./browser-protocol.mjs";
import { GAME_PAD_TYPE, GAME_PAD_TYPE_VALUES } from "./gamepad.mjs";

export const INPUT_OP = Object.freeze({
  KEY_BEGIN: 0,
  KEY_VK_SPACE: 32,
  KEY_VK_CAPITAL: 20,
  KEY_VK_NUMLOCK: 144,
  KEY_VK_SCROLL: 145,
  KEY_END: 510,
  MOUSE_BEGIN: 511,
  MOUSE_LEFT: 512,
  MOUSE_MIDDLE: 513,
  MOUSE_RIGHT: 514,
  MOUSE_WHEEL: 515,
  MOUSE_MOV: 516,
  MOUSE_XBUTTON1_BACK: 518,
  MOUSE_XBUTTON2_FORWARD: 519,
  MOUSE_END: 766,
  XINPUT_BEGIN: 1023,
  XINPUT_BUTTONS: 1024,
  XINPUT_LEFT_TRIGGER: 1025,
  XINPUT_RIGHT_TRIGGER: 1026,
  XINPUT_THUMB_LX: 1027,
  XINPUT_THUMB_LY: 1028,
  XINPUT_THUMB_RX: 1029,
  XINPUT_THUMB_RY: 1030,
  XINPUT_BUTTON_A: 1031,
  INPUT_OP_DEFAULT: 0,
});

export const INPUT_STATE = Object.freeze({
  DEFAULT: 1,
  DOWN: 2,
  UP: 3,
  VK_UNTOGGLED: 4,
  VK_TOGGLED: 5,
});

export const INPUT_DEVICE = Object.freeze({
  KEYBOARD: 1,
  MOUSE: 2,
  XINPUT: 3,
  GAMEPAD: 4,
  TOUCH: 16,
  KEEPALIVE: 999,
});

// Official proto.WLCGV2.OpMappingDevice values used by CtrlMsgV2 entries.
export const OP_MAPPING_DEVICE = Object.freeze({
  KEYBOARD: 1,
  MOUSE: 2,
  XINPUT: 3,
  GAMEPAD: 4,
  PS4: 5,
  PS5: 6,
  SENSOR: 7,
  TOUCH: 16,
});

export const MOUSE_BUTTON_ACTIONS = Object.freeze({
  0: INPUT_OP.MOUSE_LEFT,
  1: INPUT_OP.MOUSE_MIDDLE,
  2: INPUT_OP.MOUSE_RIGHT,
  3: INPUT_OP.MOUSE_XBUTTON1_BACK,
  4: INPUT_OP.MOUSE_XBUTTON2_FORWARD,
});

// Browser `event.code` -> keyCode fallback table from the official H5 SDK.
export const KEYCODE_BY_CODE = Object.freeze({
  Backquote: 192,
  Backslash: 220,
  Backspace: 8,
  BracketLeft: 219,
  BracketRight: 221,
  Comma: 188,
  Digit0: 48,
  Digit1: 49,
  Digit2: 50,
  Digit3: 51,
  Digit4: 52,
  Digit5: 53,
  Digit6: 54,
  Digit7: 55,
  Digit8: 56,
  Digit9: 57,
  Enter: 13,
  Equal: 187,
  F1: 112,
  F2: 113,
  F3: 114,
  F4: 115,
  F5: 116,
  F6: 117,
  F7: 118,
  F8: 119,
  F9: 120,
  F10: 121,
  F11: 122,
  F12: 123,
  Tab: 9,
  KeyA: 65,
  KeyB: 66,
  KeyC: 67,
  KeyD: 68,
  KeyE: 69,
  KeyF: 70,
  KeyG: 71,
  KeyH: 72,
  KeyI: 73,
  KeyJ: 74,
  KeyK: 75,
  KeyL: 76,
  KeyM: 77,
  KeyN: 78,
  KeyO: 79,
  KeyP: 80,
  KeyQ: 81,
  KeyR: 82,
  KeyS: 83,
  KeyT: 84,
  KeyU: 85,
  KeyV: 86,
  KeyW: 87,
  KeyX: 88,
  KeyY: 89,
  KeyZ: 90,
  Minus: 189,
  Period: 190,
  Quote: 222,
  Semicolon: 186,
  Slash: 191,
  Space: 32,
  AltLeft: 18,
  AltRight: 18,
  AudioVolumeDown: 174,
  AudioVolumeMute: 173,
  AudioVolumeUp: 175,
  CapsLock: 20,
  ControlLeft: 17,
  ControlRight: 17,
  ContextMenu: 93,
  Delete: 46,
  End: 35,
  Help: 47,
  Home: 36,
  Insert: 45,
  MetaLeft: 91,
  MetaRight: 92,
  NumLock: 136,
  PageDown: 34,
  PageUp: 33,
  Pause: 19,
  ScrollLock: 137,
  ShiftLeft: 16,
  ShiftRight: 16,
  ArrowDown: 40,
  ArrowLeft: 37,
  ArrowRight: 39,
  ArrowUp: 38,
  Escape: 27,
  PrintScreen: 44,
  IntlBackslash: 220,
  IntlRo: 193,
  IntlYen: 165,
  Numpad0: 96,
  Numpad1: 97,
  Numpad2: 98,
  Numpad3: 99,
  Numpad4: 100,
  Numpad5: 101,
  Numpad6: 102,
  Numpad7: 103,
  Numpad8: 104,
  Numpad9: 105,
  NumpadAdd: 107,
  NumpadBackspace: 8,
  NumpadClear: 12,
  NumpadClearEntry: 12,
  NumpadComma: 188,
  NumpadDecimal: 110,
  NumpadDivide: 111,
  NumpadEnter: 13,
  NumpadEqual: 187,
  NumpadMultiply: 106,
  NumpadParenLeft: 57,
  NumpadParenRight: 48,
  NumpadSubtract: 109,
});

function encodeVarintBig(value) {
  let n = BigInt(value);
  if (n < 0n) throw new RangeError("varint cannot encode negative value");
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Uint8Array.from(out);
}

function encodeInt32(value) {
  const n = BigInt(Math.trunc(Number(value) || 0));
  return encodeVarintBig(BigInt.asUintN(64, n));
}

function tagField(fieldNumber, wireType) {
  return encodeVarintBig(BigInt((fieldNumber << 3) | wireType));
}

function int32Field(fieldNumber, value) {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return null;
  return concatBytes(tagField(fieldNumber, 0), encodeInt32(value));
}

function messageField(fieldNumber, bytes) {
  return concatBytes(tagField(fieldNumber, 2), encodeVarintBig(BigInt(bytes.length)), bytes);
}

export function encodeCoordinatePos(pos) {
  if (pos === undefined || pos === null) return new Uint8Array(0);
  const x = pos.x ?? 0;
  const y = pos.y ?? 0;
  return concatBytes(int32Field(1, x), int32Field(2, y));
}

export function encodeOneInputOpData(entry = {}) {
  const parts = [];
  const push = (bytes) => {
    if (bytes) parts.push(bytes);
  };
  push(int32Field(1, entry.action));
  push(int32Field(2, entry.state));
  push(int32Field(3, entry.value));
  if (entry.cursorPos !== undefined && entry.cursorPos !== null) {
    push(messageField(4, encodeCoordinatePos(entry.cursorPos)));
  }
  if (entry.mousePos !== undefined && entry.mousePos !== null) {
    push(messageField(5, encodeCoordinatePos(entry.mousePos)));
  }
  push(int32Field(6, entry.device));
  push(int32Field(7, entry.index));
  return concatBytes(...parts);
}

export function encodeInputOPData(entries) {
  const list = Array.isArray(entries) ? entries : [entries];
  const parts = list.map((entry) => messageField(1, encodeOneInputOpData(entry)));
  return concatBytes(...parts);
}

export function encodeCtrlMsg(entries) {
  return encodeSimpleCmdBytes({ cmd: "CtrlMsg", data: encodeInputOPData(entries) });
}

// ---------------------------------------------------------------------------
// CtrlMsgV2 gamepad protocol (proto.WLCGV2.InputOPData / OneInputOPData)
//   OneInputOPData: 1 opDevice enum, 5 GamePad, 9 DualShock4, 11 Connect
//   GamePad:     1 wbuttons, 2 blefttrigger, 3 brighttrigger, 4 sthumblx,
//                5 sthumbly, 6 sthumbrx, 7 sthumbry, 8 userindex
//   DualShock4:  1 padbuttons, 2 cusbuttons, 3 expbuttons, 4 sthumblx,
//                5 sthumbly, 6 sthumbrx, 7 sthumbry, 8 blefttrigger,
//                9 brighttrigger, 10 userindex, 11 serialindex
//   Connect:     1 connectstate bool, 2 userindex, 3 padtype enum
// ---------------------------------------------------------------------------

export function encodeGamePadMessage(data = {}) {
  const parts = [
    int32Field(1, data.wbuttons),
    int32Field(2, data.blefttrigger ?? data.leftTrigger),
    int32Field(3, data.brighttrigger ?? data.rightTrigger),
    int32Field(4, data.sthumblx ?? data.LX),
    int32Field(5, data.sthumbly ?? data.LY),
    int32Field(6, data.sthumbrx ?? data.RX),
    int32Field(7, data.sthumbry ?? data.RY),
    int32Field(8, data.userindex ?? data.userIndex),
  ].filter(Boolean);
  return concatBytes(...parts);
}

export function encodeDualShock4Message(data = {}) {
  const parts = [
    int32Field(1, data.padbuttons),
    int32Field(2, data.cusbuttons),
    int32Field(3, data.expbuttons),
    int32Field(4, data.sthumblx ?? data.LX),
    int32Field(5, data.sthumbly ?? data.LY),
    int32Field(6, data.sthumbrx ?? data.RX),
    int32Field(7, data.sthumbry ?? data.RY),
    int32Field(8, data.blefttrigger ?? data.leftTrigger),
    int32Field(9, data.brighttrigger ?? data.rightTrigger),
    int32Field(10, data.userindex ?? data.userIndex),
    int32Field(11, data.serialindex ?? data.serialIndex),
  ].filter(Boolean);
  return concatBytes(...parts);
}

export function encodeConnectMessage(data = {}) {
  const parts = [
    int32Field(1, data.connected || data.connectstate ? 1 : 0),
    int32Field(2, data.userindex ?? data.userIndex),
    int32Field(3, data.padtype),
  ].filter(Boolean);
  return concatBytes(...parts);
}

export function encodeOneInputOpDataV2(entry = {}) {
  const parts = [];
  const push = (bytes) => {
    if (bytes) parts.push(bytes);
  };
  push(int32Field(1, entry.opDevice));
  if (entry.gamePad) push(messageField(5, encodeGamePadMessage(entry.gamePad)));
  if (entry.ds4data) push(messageField(9, encodeDualShock4Message(entry.ds4data)));
  if (entry.connect) push(messageField(11, encodeConnectMessage(entry.connect)));
  return concatBytes(...parts);
}

export function encodeInputOPDataV2(entries) {
  const list = Array.isArray(entries) ? entries : [entries];
  const parts = list.map((entry) => messageField(1, encodeOneInputOpDataV2(entry)));
  return concatBytes(...parts);
}

export function encodeCtrlMsgV2(entries) {
  return encodeSimpleCmdBytes({ cmd: "CtrlMsgV2", data: encodeInputOPDataV2(entries) });
}

// Official F(connected, index, padTypeId, pad): gamepad connect/disconnect is
// always sent over CtrlMsgV2; opDevice is XINPUT for Xbox and PS4 for PS pads.
export function gamepadConnectV2Entry(connected, index = 0, padTypeId = GAME_PAD_TYPE.XBOX_DEVICE_ID) {
  const id = Number(padTypeId);
  const padtype =
    id === GAME_PAD_TYPE.PS5_DEVICE_ID
      ? GAME_PAD_TYPE_VALUES.PS5
      : id === GAME_PAD_TYPE.PS4_DEVICE_ID
        ? GAME_PAD_TYPE_VALUES.PS4
        : GAME_PAD_TYPE_VALUES.XBOX;
  const opDevice = padtype === GAME_PAD_TYPE_VALUES.XBOX ? OP_MAPPING_DEVICE.XINPUT : OP_MAPPING_DEVICE.PS4;
  return {
    opDevice,
    connect: {
      connected: Boolean(connected),
      userindex: Number(index) || 0,
      padtype,
    },
  };
}

export function xboxCtrlMsgV2Entry(data = {}, index = 0) {
  const idx = Number(index) || 0;
  return {
    opDevice: OP_MAPPING_DEVICE.XINPUT,
    gamePad: {
      wbuttons: Number(data.wbuttons) || 0,
      blefttrigger: Number(data.blefttrigger ?? data.leftTrigger) || 0,
      brighttrigger: Number(data.brighttrigger ?? data.rightTrigger) || 0,
      sthumblx: Number(data.sthumblx ?? data.LX) || 0,
      sthumbly: Number(data.sthumbly ?? data.LY) || 0,
      sthumbrx: Number(data.sthumbrx ?? data.RX) || 0,
      sthumbry: Number(data.sthumbry ?? data.RY) || 0,
      userindex: idx,
    },
  };
}

export function ps4CtrlMsgV2Entry(data = {}, index = 0) {
  const idx = Number(index) || 0;
  return {
    opDevice: OP_MAPPING_DEVICE.PS4,
    ds4data: {
      padbuttons: Number(data.padbuttons) || 0,
      cusbuttons: Number(data.cusbuttons) || 0,
      expbuttons: Number(data.expbuttons) || 0,
      sthumblx: Number(data.sthumblx ?? data.LX) || 0,
      sthumbly: Number(data.sthumbly ?? data.LY) || 0,
      sthumbrx: Number(data.sthumbrx ?? data.RX) || 0,
      sthumbry: Number(data.sthumbry ?? data.RY) || 0,
      blefttrigger: Number(data.blefttrigger ?? data.leftTrigger) || 0,
      brighttrigger: Number(data.brighttrigger ?? data.rightTrigger) || 0,
      userindex: idx,
      serialindex: idx,
    },
  };
}

// ---------------------------------------------------------------------------
// Entry builders mirroring the official h(), R(), L(), G(), S(), k()
// ---------------------------------------------------------------------------

export function keyboardEntry(action, state) {
  return {
    device: INPUT_DEVICE.KEYBOARD,
    index: 0,
    action: Number(action),
    state: Number(state),
  };
}

export function mouseMoveEntry({ cursorX, cursorY, mouseX, mouseY }) {
  return {
    cursorPos: { x: cursorX, y: cursorY },
    mousePos: { x: mouseX, y: mouseY },
    device: INPUT_DEVICE.MOUSE,
    index: 0,
    action: INPUT_OP.MOUSE_MOV,
    state: INPUT_STATE.DEFAULT,
  };
}

export function mouseButtonAction(button) {
  return MOUSE_BUTTON_ACTIONS[Number(button)] ?? null;
}

export function mouseButtonEntry({ cursorX, cursorY, mouseX, mouseY, button, state }) {
  const action = mouseButtonAction(button);
  if (action === null) throw new Error(`unsupported mouse button: ${button}`);
  return {
    cursorPos: { x: cursorX, y: cursorY },
    mousePos: { x: mouseX, y: mouseY },
    device: INPUT_DEVICE.MOUSE,
    index: 0,
    action,
    state: Number(state),
  };
}

export function mouseWheelEntry({ cursorX, cursorY, mouseX, mouseY, value }) {
  return {
    cursorPos: { x: cursorX, y: cursorY },
    mousePos: { x: mouseX, y: mouseY },
    device: INPUT_DEVICE.MOUSE,
    index: 0,
    action: INPUT_OP.MOUSE_WHEEL,
    state: INPUT_STATE.DEFAULT,
    value: Math.trunc(Number(value) || 0),
  };
}

export function keepAliveEntry() {
  return {
    cursorPos: { x: 1, y: 1 },
    device: INPUT_DEVICE.KEEPALIVE,
    index: 0,
    action: INPUT_OP.INPUT_OP_DEFAULT,
    value: 1,
  };
}

export function xinputEntry({ index = 0, action, value }) {
  return {
    device: INPUT_DEVICE.XINPUT,
    index,
    action: Number(action),
    value: Math.trunc(Number(value) || 0),
  };
}

// ---------------------------------------------------------------------------
// Browser event normalization helpers
// ---------------------------------------------------------------------------

export function resolveKeyCode(event) {
  if (!event) return 0;
  const keyCode = Number(event.keyCode);
  if (Number.isFinite(keyCode) && keyCode !== 0) return keyCode;
  const byCode =
    typeof event.code === "string" && Object.hasOwn(KEYCODE_BY_CODE, event.code)
      ? KEYCODE_BY_CODE[event.code]
      : 0;
  const newKeyCode = Number(event.newKeyCode);
  return byCode || (Number.isFinite(newKeyCode) ? newKeyCode : 0) || 0;
}

// Official V(): split generic Ctrl/Shift/Alt into left/right key codes.
export function normalizeModifierKeyCode(keyCode, code) {
  const n = Number(keyCode) || 0;
  if (n === 17) {
    if (code === "ControlLeft") return 162;
    if (code === "ControlRight") return 163;
    return 17;
  }
  if (n === 16) {
    if (code === "ShiftLeft") return 160;
    if (code === "ShiftRight") return 161;
    return 16;
  }
  if (n === 18) {
    if (code === "AltLeft") return 164;
    if (code === "AltRight") return 165;
    return 18;
  }
  return n;
}

// Official wheel handler normalizes every vertical wheel gesture to +/-120.
// Prefer the standard WheelEvent deltaY (negative = wheel up = +120), then
// fall back to legacy wheelDelta/detail for older or synthetic events.
export function normalizeWheelValue(event) {
  if (!event) return 0;
  let raw = 0;
  if (Number.isFinite(event.deltaY) && event.deltaY !== 0) {
    raw = -event.deltaY;
  } else if (Number.isFinite(event.wheelDelta) && event.wheelDelta !== 0) {
    raw = event.wheelDelta / 120;
  } else if (Number.isFinite(event.detail) && event.detail !== 0) {
    raw = -event.detail / 3;
  }
  if (raw === 0) return 0;
  return raw > 0 ? 120 : -120;
}

export const normalizeWheelDelta = normalizeWheelValue;

export function clampNumber(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clampMovementDelta(dx, dy) {
  return {
    dx: clampNumber(finiteNumber(dx, 0), -127, 127),
    dy: clampNumber(finiteNumber(dy, 0), -127, 127),
  };
}

export function createMouseState(gameWidth = 1920, gameHeight = 1080) {
  return {
    gameWidth,
    gameHeight,
    mouseX: 0,
    mouseY: 0,
    cursorX: Math.trunc(gameWidth / 2),
    cursorY: Math.trunc(gameHeight / 2),
  };
}

// The <video> uses object-fit: contain, so the visible frame is letterboxed
// inside the element box. Derive the actual rendered video content rectangle
// (centered, matching CSS object-position: 50% 50%) for accurate mouse mapping.
export function computeVideoContentRect(input = {}) {
  const rectLeft = Number(input.rectLeft) || 0;
  const rectTop = Number(input.rectTop) || 0;
  const rectWidth = Math.max(0, Number(input.rectWidth) || 0);
  const rectHeight = Math.max(0, Number(input.rectHeight) || 0);
  const videoWidth = Number(input.videoWidth) || 0;
  const videoHeight = Number(input.videoHeight) || 0;
  if (!(rectWidth > 0 && rectHeight > 0) || !(videoWidth > 0 && videoHeight > 0)) {
    return { left: rectLeft, top: rectTop, width: rectWidth, height: rectHeight };
  }
  const scale = Math.min(rectWidth / videoWidth, rectHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return {
    left: rectLeft + (rectWidth - width) / 2,
    top: rectTop + (rectHeight - height) / 2,
    width,
    height,
  };
}

// Pure mouse tracker for the video stage. When not pointer-locked the cursor
// follows the mouse position inside the rendered video content rect; when
// locked, relative movementX/Y moves the virtual cursor from its last
// unlocked/click position (official pointer-lock branch).
export function updateMouseState(state, input = {}) {
  const gameWidth = Math.max(1, finiteNumber(input.gameWidth ?? state?.gameWidth, 1920));
  const gameHeight = Math.max(1, finiteNumber(input.gameHeight ?? state?.gameHeight, 1080));
  const prev = state || createMouseState(gameWidth, gameHeight);
  const { dx, dy } = clampMovementDelta(input.movementX ?? 0, input.movementY ?? 0);
  const mouseX = finiteNumber(prev.mouseX, 0) + dx;
  const mouseY = finiteNumber(prev.mouseY, 0) + dy;
  let cursorX = Number.isFinite(Number(prev.cursorX)) ? Number(prev.cursorX) : Math.trunc(gameWidth / 2);
  let cursorY = Number.isFinite(Number(prev.cursorY)) ? Number(prev.cursorY) : Math.trunc(gameHeight / 2);

  if (input.pointerLocked) {
    const rectWidth = Number(input.rectWidth) > 0 ? Number(input.rectWidth) : gameWidth;
    const rectHeight = Number(input.rectHeight) > 0 ? Number(input.rectHeight) : gameHeight;
    cursorX += Math.trunc((dx * gameWidth) / rectWidth);
    cursorY += Math.trunc((dy * gameHeight) / rectHeight);
  } else {
    const rectWidth = Number(input.rectWidth);
    const rectHeight = Number(input.rectHeight);
    if (
      Number.isFinite(Number(input.clientX)) &&
      Number.isFinite(Number(input.clientY)) &&
      rectWidth > 0 &&
      rectHeight > 0
    ) {
      const rectLeft = Number(input.rectLeft) || 0;
      const rectTop = Number(input.rectTop) || 0;
      cursorX = Math.trunc(((Number(input.clientX) - rectLeft) / rectWidth) * gameWidth);
      cursorY = Math.trunc(((Number(input.clientY) - rectTop) / rectHeight) * gameHeight);
    }
  }
  cursorX = Math.trunc(clampNumber(cursorX, 0, gameWidth - 1));
  cursorY = Math.trunc(clampNumber(cursorY, 0, gameHeight - 1));
  return {
    gameWidth,
    gameHeight,
    mouseX,
    mouseY,
    cursorX,
    cursorY,
    dx,
    dy,
  };
}

// The official web SDK binds both `pointerrawupdate` and `mousemove` on the
// locked video element and feeds each event into the same handler with no
// guard against double handling, so every physical movement reaches the cloud
// twice. Our native helper already reports raw device deltas exactly once, so
// scale by the same factor to match the official page's camera look and
// virtual-cursor speed.
export const LOCKED_MOUSE_OFFICIAL_SCALE = 2;

// Native raw-input deltas are batched by the helper over a short timer tick.
// Preserve the official SDK's per-event +/-127 clamp semantics by splitting a
// batched delta into clamped steps instead of truncating the total, so
// unbounded mouseX/mouseY accumulation (used for camera look) never loses fast
// movement while the clamped virtual cursor still mirrors official behavior.
export function updateLockedMouseState(state, input = {}) {
  const gameWidth = Math.max(1, finiteNumber(input.gameWidth ?? state?.gameWidth, 1920));
  const gameHeight = Math.max(1, finiteNumber(input.gameHeight ?? state?.gameHeight, 1080));
  const rectWidth = Number(input.rectWidth) > 0 ? Number(input.rectWidth) : gameWidth;
  const rectHeight = Number(input.rectHeight) > 0 ? Number(input.rectHeight) : gameHeight;
  const maxBatchDelta = 1000000;
  const batchDelta = (value) =>
    Math.trunc(clampNumber(finiteNumber(value, 0), -maxBatchDelta, maxBatchDelta));
  let remainingX = batchDelta(input.dx ?? 0) * LOCKED_MOUSE_OFFICIAL_SCALE;
  let remainingY = batchDelta(input.dy ?? 0) * LOCKED_MOUSE_OFFICIAL_SCALE;
  let current = state || createMouseState(gameWidth, gameHeight);
  if (remainingX === 0 && remainingY === 0) return current;
  let guard = 0;
  while ((remainingX !== 0 || remainingY !== 0) && guard < 20000) {
    const stepX = Math.max(-127, Math.min(127, remainingX));
    const stepY = Math.max(-127, Math.min(127, remainingY));
    current = updateMouseState(current, {
      gameWidth,
      gameHeight,
      rectWidth,
      rectHeight,
      movementX: stepX,
      movementY: stepY,
      pointerLocked: true,
    });
    remainingX -= stepX;
    remainingY -= stepY;
    guard += 1;
  }
  return current;
}

// Native mouse-lock unlock/relock chord is Win+Shift. Ctrl and Alt are
// deliberately not tracked so in-game Ctrl shortcuts and Alt cursor toggle
// pass through unchanged.
export function normalizeChordModifierKey(event) {
  const code = String(event?.code || "");
  if (
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "MetaLeft" ||
    code === "MetaRight"
  ) {
    return code;
  }
  if (code === "OSLeft") return "MetaLeft";
  if (code === "OSRight") return "MetaRight";
  const key = String(event?.key || "");
  if (key === "Shift") return "ShiftLeft";
  if (key === "Meta" || key === "OS" || key === "Win") return "MetaLeft";
  return "";
}

export function isMouseLockChordHeld(heldKeys) {
  const held = heldKeys && typeof heldKeys[Symbol.iterator] === "function" ? heldKeys : [];
  let shift = false;
  let meta = false;
  for (const id of held) {
    if (id === "ShiftLeft" || id === "ShiftRight") shift = true;
    else if (id === "MetaLeft" || id === "MetaRight") meta = true;
  }
  return meta && shift;
}
