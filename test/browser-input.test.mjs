import test from "node:test";
import assert from "node:assert/strict";

import {
  INPUT_DEVICE,
  INPUT_OP,
  INPUT_STATE,
  LOCKED_MOUSE_OFFICIAL_SCALE,
  MOUSE_BUTTON_ACTIONS,
  OP_MAPPING_DEVICE,
  clampMovementDelta,
  clampNumber,
  computeVideoContentRect,
  createMouseState,
  encodeConnectMessage,
  encodeCoordinatePos,
  encodeCtrlMsg,
  encodeCtrlMsgV2,
  encodeDualShock4Message,
  encodeGamePadMessage,
  encodeInputOPData,
  encodeInputOPDataV2,
  encodeOneInputOpData,
  encodeOneInputOpDataV2,
  gamepadConnectV2Entry,
  isMouseLockChordHeld,
  keepAliveEntry,
  keyboardEntry,
  mouseButtonAction,
  mouseButtonEntry,
  mouseMoveEntry,
  mouseWheelEntry,
  normalizeChordModifierKey,
  ps4CtrlMsgV2Entry,
  normalizeModifierKeyCode,
  normalizeWheelDelta,
  normalizeWheelValue,
  resolveKeyCode,
  updateLockedMouseState,
  updateMouseState,
  xboxCtrlMsgV2Entry,
  xinputEntry,
} from "../src/browser-input.mjs";
import { decodeSimpleCmdBytes } from "../src/browser-protocol.mjs";

function readVarint(bytes, start) {
  let value = 0n;
  let shift = 0n;
  let pos = start;
  for (;;) {
    if (pos >= bytes.length) throw new Error("truncated varint");
    const byte = bytes[pos++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
  }
  return { value, next: pos, length: pos - start };
}

function parseFields(bytes) {
  const out = [];
  let pos = 0;
  while (pos < bytes.length) {
    const tag = readVarint(bytes, pos);
    pos = tag.next;
    const field = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (wire === 0) {
      const v = readVarint(bytes, pos);
      out.push({
        field,
        wire,
        raw: v.value,
        value: Number(BigInt.asIntN(32, v.value)),
        length: v.length,
      });
      pos = v.next;
    } else if (wire === 2) {
      const len = readVarint(bytes, pos);
      pos = len.next;
      const end = pos + Number(len.value);
      if (end > bytes.length) throw new Error("truncated bytes field");
      out.push({ field, wire, data: bytes.subarray(pos, end) });
      pos = end;
    } else {
      throw new Error(`unexpected wire type ${wire}`);
    }
  }
  return out;
}

function fieldValues(fields) {
  return Object.fromEntries(fields.map((f) => [f.field, f.value]));
}

test("encodeCoordinatePos encodes x/y including negative int32", () => {
  const fields = parseFields(encodeCoordinatePos({ x: -2, y: 300 }));
  assert.deepEqual(
    fields.map((f) => [f.field, f.value, f.length]),
    [
      [1, -2, 10],
      [2, 300, 2],
    ],
  );
  assert.equal(parseFields(encodeCoordinatePos()).length, 0);
});

test("encodeOneInputOpData emits ascending fields and two's-complement negative values", () => {
  const bytes = encodeOneInputOpData({
    action: 0,
    state: 2,
    value: -1,
    cursorPos: { x: -2, y: 3 },
    mousePos: { x: 4, y: -5 },
    device: 2,
    index: 0,
  });
  const fields = parseFields(bytes);
  assert.deepEqual(
    fields.map((f) => f.field),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(
    fields.map((f) => f.value),
    [0, 2, -1, undefined, undefined, 2, 0],
  );
  assert.equal(fields[2].length, 10);
  assert.deepEqual(
    parseFields(fields[3].data).map((f) => [f.field, f.value]),
    [
      [1, -2],
      [2, 3],
    ],
  );
  assert.deepEqual(
    parseFields(fields[4].data).map((f) => [f.field, f.value]),
    [
      [1, 4],
      [2, -5],
    ],
  );
});

test("encodeOneInputOpData omits undefined fields and keeps explicit zeros", () => {
  assert.deepEqual(
    parseFields(encodeOneInputOpData({ action: 87, state: 2, device: 1 })).map((f) => f.field),
    [1, 2, 6],
  );
  const kb = keyboardEntry(87, INPUT_STATE.DOWN);
  assert.deepEqual(
    parseFields(encodeOneInputOpData(kb)).map((f) => [f.field, f.value]),
    [
      [1, 87],
      [2, 2],
      [6, 1],
      [7, 0],
    ],
  );
});

test("entry builders mirror the legacy input structures", () => {
  assert.deepEqual(keyboardEntry("65", "3"), { device: 1, index: 0, action: 65, state: 3 });

  const move = mouseMoveEntry({ cursorX: 10, cursorY: 20, mouseX: -30, mouseY: 40 });
  assert.deepEqual(move, {
    cursorPos: { x: 10, y: 20 },
    mousePos: { x: -30, y: 40 },
    device: 2,
    index: 0,
    action: 516,
    state: 1,
  });
  const moveFields = parseFields(encodeOneInputOpData(move));
  assert.deepEqual(moveFields.map((f) => f.field), [1, 2, 4, 5, 6, 7]);
  assert.deepEqual(
    Object.fromEntries(moveFields.filter((f) => f.wire === 0).map((f) => [f.field, f.value])),
    { 1: 516, 2: 1, 6: 2, 7: 0 },
  );
  assert.deepEqual(
    parseFields(moveFields.find((f) => f.field === 4).data).map((f) => [f.field, f.value]),
    [
      [1, 10],
      [2, 20],
    ],
  );
  assert.deepEqual(
    parseFields(moveFields.find((f) => f.field === 5).data).map((f) => [f.field, f.value]),
    [
      [1, -30],
      [2, 40],
    ],
  );

  assert.deepEqual(MOUSE_BUTTON_ACTIONS, { 0: 512, 1: 513, 2: 514, 3: 518, 4: 519 });
  for (const [button, action] of Object.entries(MOUSE_BUTTON_ACTIONS)) {
    assert.equal(mouseButtonAction(button), action);
    const entry = mouseButtonEntry({
      cursorX: 1,
      cursorY: 2,
      mouseX: 3,
      mouseY: 4,
      button: Number(button),
      state: INPUT_STATE.DOWN,
    });
    assert.equal(entry.action, action);
    assert.equal(entry.state, 2);
    assert.equal(entry.device, INPUT_DEVICE.MOUSE);
  }
  assert.equal(mouseButtonAction(9), null);
  assert.throws(
    () => mouseButtonEntry({ cursorX: 0, cursorY: 0, mouseX: 0, mouseY: 0, button: 9, state: 2 }),
    /unsupported mouse button/,
  );

  const wheel = mouseWheelEntry({ cursorX: 5, cursorY: 6, mouseX: 7, mouseY: 8, value: -120.9 });
  assert.deepEqual(wheel, {
    cursorPos: { x: 5, y: 6 },
    mousePos: { x: 7, y: 8 },
    device: 2,
    index: 0,
    action: INPUT_OP.MOUSE_WHEEL,
    state: INPUT_STATE.DEFAULT,
    value: -120,
  });
  const wheelFields = parseFields(encodeOneInputOpData(wheel));
  assert.equal(wheelFields.find((f) => f.field === 3).value, -120);

  const keepAlive = keepAliveEntry();
  assert.deepEqual(keepAlive, {
    cursorPos: { x: 1, y: 1 },
    device: 999,
    index: 0,
    action: 0,
    value: 1,
  });
  const keepFields = parseFields(encodeOneInputOpData(keepAlive));
  assert.deepEqual(keepFields.map((f) => f.field), [1, 3, 4, 6, 7]);
  assert.equal(fieldValues(keepFields)[6], 999);

  const xinput = xinputEntry({ index: 1, action: INPUT_OP.XINPUT_BUTTON_A, value: -255 });
  assert.deepEqual(xinput, { device: 3, index: 1, action: 1031, value: -255 });
  const xFields = fieldValues(parseFields(encodeOneInputOpData(xinput)));
  assert.equal(xFields[1], 1031);
  assert.equal(xFields[3], -255);
  assert.equal(xFields[6], 3);
  assert.equal(xFields[7], 1);
});

test("encodeInputOPData repeats nested field 1 for each entry", () => {
  const entries = [keyboardEntry(87, 2), keyboardEntry(87, 3)];
  const data = encodeInputOPData(entries);
  assert.deepEqual(Array.from(data), Array.from(encodeInputOPData(entries)));
  const outer = parseFields(data);
  assert.equal(outer.length, 2);
  assert.ok(outer.every((f) => f.field === 1 && f.wire === 2));
  assert.deepEqual(Array.from(outer[0].data), Array.from(encodeOneInputOpData(entries[0])));
  assert.deepEqual(Array.from(outer[1].data), Array.from(encodeOneInputOpData(entries[1])));
  const single = parseFields(encodeInputOPData(entries[0]));
  assert.equal(single.length, 1);
  assert.deepEqual(Array.from(single[0].data), Array.from(encodeOneInputOpData(entries[0])));
});

test("encodeCtrlMsg wraps InputOPData in a CtrlMsg SimpleCmd", () => {
  const entries = [
    keyboardEntry(160, INPUT_STATE.DOWN),
    mouseMoveEntry({ cursorX: 960, cursorY: 540, mouseX: 5, mouseY: -5 }),
  ];
  const decoded = decodeSimpleCmdBytes(encodeCtrlMsg(entries));
  assert.equal(decoded.cmd, "CtrlMsg");
  assert.equal(decoded.arg, "");
  assert.deepEqual(Array.from(decoded.data), Array.from(encodeInputOPData(entries)));
  const nested = parseFields(decoded.data);
  assert.equal(nested.length, 2);
  assert.deepEqual(
    parseFields(nested[0].data).map((f) => [f.field, f.value]),
    [
      [1, 160],
      [2, 2],
      [6, 1],
      [7, 0],
    ],
  );
});

test("resolveKeyCode prefers keyCode and falls back to event.code", () => {
  assert.equal(resolveKeyCode({ keyCode: 87, code: "KeyA" }), 87);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "KeyW" }), 87);
  assert.equal(resolveKeyCode({ code: "KeyA" }), 65);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "Unknown", newKeyCode: 65 }), 65);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "Unknown" }), 0);
  assert.equal(resolveKeyCode(null), 0);
  assert.equal(resolveKeyCode({ key: "Escape", code: "Escape", keyCode: 27 }), 27);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "Escape" }), 27);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "Semicolon" }), 186);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "Comma" }), 188);
  assert.equal(resolveKeyCode({ keyCode: 0, code: "toString" }), 0);
  assert.equal(normalizeModifierKeyCode(resolveKeyCode({ key: "Alt", code: "AltLeft", keyCode: 18 }), "AltLeft"), 164);
  assert.equal(normalizeModifierKeyCode(resolveKeyCode({ key: "Alt", code: "AltRight", keyCode: 18 }), "AltRight"), 165);
});

test("normalizeModifierKeyCode splits left/right modifiers", () => {
  assert.equal(normalizeModifierKeyCode(17, "ControlLeft"), 162);
  assert.equal(normalizeModifierKeyCode(17, "ControlRight"), 163);
  assert.equal(normalizeModifierKeyCode(17, "Other"), 17);
  assert.equal(normalizeModifierKeyCode(16, "ShiftLeft"), 160);
  assert.equal(normalizeModifierKeyCode(16, "ShiftRight"), 161);
  assert.equal(normalizeModifierKeyCode(16, "Other"), 16);
  assert.equal(normalizeModifierKeyCode(18, "AltLeft"), 164);
  assert.equal(normalizeModifierKeyCode(18, "AltRight"), 165);
  assert.equal(normalizeModifierKeyCode(18, "Other"), 18);
  assert.equal(normalizeModifierKeyCode(87, "KeyW"), 87);
  assert.equal(normalizeModifierKeyCode(0, "KeyW"), 0);
});

test("mouse-lock chord is Win+Shift and leaves Ctrl and Alt to the game", () => {
  assert.equal(normalizeChordModifierKey({ code: "MetaLeft", key: "Meta" }), "MetaLeft");
  assert.equal(normalizeChordModifierKey({ code: "MetaRight", key: "Meta" }), "MetaRight");
  assert.equal(normalizeChordModifierKey({ code: "OSLeft", key: "OS" }), "MetaLeft");
  assert.equal(normalizeChordModifierKey({ key: "Win" }), "MetaLeft");
  assert.equal(normalizeChordModifierKey({ code: "ShiftLeft", key: "Shift" }), "ShiftLeft");
  assert.equal(normalizeChordModifierKey({ code: "ShiftRight", key: "Shift" }), "ShiftRight");
  assert.equal(normalizeChordModifierKey({ code: "AltLeft", key: "Alt" }), "");
  assert.equal(normalizeChordModifierKey({ code: "AltRight", key: "Alt" }), "");
  assert.equal(normalizeChordModifierKey({ key: "Alt" }), "");
  assert.equal(normalizeChordModifierKey({ code: "ControlLeft", key: "Control" }), "");
  assert.equal(normalizeChordModifierKey({ code: "ControlRight", key: "Control" }), "");
  assert.equal(normalizeChordModifierKey({ key: "Control" }), "");
  assert.equal(normalizeChordModifierKey({ code: "KeyW", key: "w" }), "");
  assert.equal(normalizeChordModifierKey(null), "");

  assert.equal(isMouseLockChordHeld(["MetaLeft", "ShiftLeft"]), true);
  assert.equal(isMouseLockChordHeld(new Set(["MetaRight", "ShiftRight"])), true);
  assert.equal(isMouseLockChordHeld(["MetaLeft"]), false);
  assert.equal(isMouseLockChordHeld(["ShiftLeft"]), false);
  assert.equal(isMouseLockChordHeld(["ShiftLeft", "AltLeft"]), false);
  assert.equal(isMouseLockChordHeld(["MetaLeft", "AltLeft"]), false);
  assert.equal(isMouseLockChordHeld(["ControlLeft", "ShiftLeft"]), false);
  assert.equal(isMouseLockChordHeld(["ControlLeft", "MetaLeft", "ShiftLeft"]), true);
  assert.equal(isMouseLockChordHeld(["MetaLeft", "ShiftLeft", "AltLeft"]), true);
  assert.equal(isMouseLockChordHeld([]), false);
  assert.equal(isMouseLockChordHeld(null), false);
});

test("normalizeWheelValue collapses every gesture to +/-120", () => {
  assert.equal(normalizeWheelValue({ deltaY: -100 }), 120);
  assert.equal(normalizeWheelValue({ deltaY: 50 }), -120);
  // Standard deltaY wins when legacy wheelDelta/detail disagree.
  assert.equal(normalizeWheelValue({ deltaY: 100, wheelDelta: 120 }), -120);
  assert.equal(normalizeWheelValue({ deltaY: -100, detail: 3 }), 120);
  assert.equal(normalizeWheelValue({ wheelDelta: 120 }), 120);
  assert.equal(normalizeWheelValue({ wheelDelta: -360 }), -120);
  assert.equal(normalizeWheelValue({ detail: 3 }), -120);
  assert.equal(normalizeWheelValue({ detail: -3 }), 120);
  assert.equal(normalizeWheelValue({ deltaY: 0, wheelDelta: 0, detail: 0 }), 0);
  assert.equal(normalizeWheelValue({ deltaY: Number.NaN, wheelDelta: 120 }), 120);
  assert.equal(normalizeWheelValue({ deltaY: Number.POSITIVE_INFINITY, detail: -3 }), 120);
  assert.equal(normalizeWheelValue({ deltaY: Number.NaN }), 0);
  assert.equal(normalizeWheelValue(null), 0);
  assert.equal(normalizeWheelDelta, normalizeWheelValue);
});

test("clamp helpers bound movement and cursor values", () => {
  assert.deepEqual(clampMovementDelta(500, -500), { dx: 127, dy: -127 });
  assert.deepEqual(clampMovementDelta(-0.9, 0.9), { dx: -0.9, dy: 0.9 });
  assert.deepEqual(clampMovementDelta(Number.NaN, Number.POSITIVE_INFINITY), { dx: 0, dy: 0 });
  assert.deepEqual(clampMovementDelta("abc", undefined), { dx: 0, dy: 0 });
  assert.equal(clampNumber(200, 0, 127), 127);
  assert.equal(clampNumber(-5, 0, 127), 0);
  assert.equal(clampNumber("abc", 10, 20), 10);
});

test("createMouseState starts centered with a zero delta", () => {
  assert.deepEqual(createMouseState(), {
    gameWidth: 1920,
    gameHeight: 1080,
    mouseX: 0,
    mouseY: 0,
    cursorX: 960,
    cursorY: 540,
  });
  assert.deepEqual(createMouseState(1280, 720), {
    gameWidth: 1280,
    gameHeight: 720,
    mouseX: 0,
    mouseY: 0,
    cursorX: 640,
    cursorY: 360,
  });
});

test("updateMouseState follows the pointer in non-locked mode", () => {
  const initial = createMouseState(1000, 500);
  let state = updateMouseState(initial, {
    gameWidth: 1000,
    gameHeight: 500,
    pointerLocked: false,
    rectWidth: 800,
    rectHeight: 450,
    rectLeft: 100,
    rectTop: 50,
    clientX: 500,
    clientY: 275,
    movementX: 40,
    movementY: -30,
  });
  assert.equal(state.cursorX, 500);
  assert.equal(state.cursorY, 250);
  // Non-locked movement still accumulates the raw mouse delta.
  assert.equal(state.mouseX, 40);
  assert.equal(state.mouseY, -30);
  assert.equal(state.dx, 40);
  assert.equal(state.dy, -30);

  state = updateMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    pointerLocked: false,
    rectWidth: 800,
    rectHeight: 450,
    rectLeft: 100,
    rectTop: 50,
    clientX: 3000,
    clientY: -200,
  });
  assert.equal(state.cursorX, 999);
  assert.equal(state.cursorY, 0);
});

test("updateMouseState integrates relative movement while pointer-locked", () => {
  const initial = createMouseState(1000, 500);
  let state = updateMouseState(initial, {
    gameWidth: 1000,
    gameHeight: 500,
    pointerLocked: true,
    rectWidth: 1000,
    rectHeight: 500,
    movementX: 10,
    movementY: -5,
  });
  assert.equal(state.cursorX, 510);
  assert.equal(state.cursorY, 245);
  assert.equal(state.mouseX, 10);
  assert.equal(state.mouseY, -5);

  // Deltas clamp to +/-127, then scale by game/rect size (500 -> 2x).
  state = updateMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    pointerLocked: true,
    rectWidth: 500,
    rectHeight: 250,
    movementX: 200,
    movementY: -300,
  });
  assert.equal(state.dx, 127);
  assert.equal(state.dy, -127);
  assert.equal(state.cursorX, 764);
  assert.equal(state.cursorY, 0);
  assert.equal(state.mouseX, 137);
  assert.equal(state.mouseY, -132);

  // Tiny rect scaling must still clamp the cursor to [0, gameSize-1].
  state = updateMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    pointerLocked: true,
    rectWidth: 1,
    rectHeight: 1,
    movementX: 127,
    movementY: 127,
  });
  assert.equal(state.cursorX, 999);
  assert.equal(state.cursorY, 499);
  assert.equal(state.mouseX, 264);
  assert.equal(state.mouseY, -5);
});

test("updateMouseState falls back to state dimensions when input omits them", () => {
  const initial = createMouseState(640, 360);
  const state = updateMouseState(initial, {
    pointerLocked: true,
    movementX: 5,
    movementY: 5,
  });
  assert.equal(state.gameWidth, 640);
  assert.equal(state.gameHeight, 360);
  assert.equal(state.cursorX, 325);
  assert.equal(state.cursorY, 185);
});

test("computeVideoContentRect keeps a matching rect unchanged", () => {
  assert.deepEqual(
    computeVideoContentRect({
      rectLeft: 20,
      rectTop: 30,
      rectWidth: 1920,
      rectHeight: 1080,
      videoWidth: 1920,
      videoHeight: 1080,
    }),
    { left: 20, top: 30, width: 1920, height: 1080 },
  );
});

test("computeVideoContentRect removes object-fit contain letterbox bars", () => {
  // 16:9 video inside a 16:10 box: 50px bars top and bottom.
  assert.deepEqual(
    computeVideoContentRect({
      rectLeft: 100,
      rectTop: 50,
      rectWidth: 1600,
      rectHeight: 1000,
      videoWidth: 1280,
      videoHeight: 720,
    }),
    { left: 100, top: 100, width: 1600, height: 900 },
  );
  // Square box: pillarbox-equivalent top/bottom letterbox bars.
  assert.deepEqual(
    computeVideoContentRect({
      rectLeft: 0,
      rectTop: 0,
      rectWidth: 1000,
      rectHeight: 1000,
      videoWidth: 1600,
      videoHeight: 900,
    }),
    { left: 0, top: 218.75, width: 1000, height: 562.5 },
  );
  // Missing video dimensions falls back to the element rect.
  assert.deepEqual(
    computeVideoContentRect({ rectLeft: 5, rectTop: 6, rectWidth: 800, rectHeight: 600 }),
    { left: 5, top: 6, width: 800, height: 600 },
  );
  assert.deepEqual(computeVideoContentRect(), { left: 0, top: 0, width: 0, height: 0 });
});

test("updateLockedMouseState splits batched raw deltas into clamped steps without losing camera movement", () => {
  const initial = createMouseState(1920, 1080);
  const state = updateLockedMouseState(initial, {
    gameWidth: 1920,
    gameHeight: 1080,
    rectWidth: 1920,
    rectHeight: 1080,
    dx: 300,
    dy: -200,
  });
  // 300/-200 raw counts become 600/-400 after the official double handling.
  assert.equal(state.mouseX, 600);
  assert.equal(state.mouseY, -400);
  assert.equal(state.cursorX, 1560);
  assert.equal(state.cursorY, 140);
  assert.equal(initial.mouseX, 0);
  assert.equal(initial.cursorX, 960);
});

test("updateLockedMouseState keeps accumulating relative camera deltas at the cursor edge", () => {
  let state = createMouseState(1000, 500);
  state = updateLockedMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    rectWidth: 1000,
    rectHeight: 500,
    dx: 500,
    dy: -500,
  });
  assert.equal(state.cursorX, 999);
  assert.equal(state.cursorY, 0);
  assert.equal(state.mouseX, 1000);
  assert.equal(state.mouseY, -1000);

  // Repeated raw batches while the clipped cursor stays at the edge must
  // continue producing unbounded mouseX/mouseY for camera look.
  state = updateLockedMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    rectWidth: 1000,
    rectHeight: 500,
    dx: 500,
    dy: -500,
  });
  assert.equal(state.cursorX, 999);
  assert.equal(state.cursorY, 0);
  assert.equal(state.mouseX, 2000);
  assert.equal(state.mouseY, -2000);
});

test("updateLockedMouseState scales clamped steps by the rendered video rect", () => {
  let state = updateLockedMouseState(createMouseState(1000, 500), {
    gameWidth: 1000,
    gameHeight: 500,
    rectWidth: 500,
    rectHeight: 250,
    dx: 100,
    dy: -50,
  });
  // Raw 100/-50 becomes 200/-100; steps 127 + 73 scale by 2x to 254 + 146 =
  // 400 virtual cursor pixels, and -100 scales to -200: X moves from 500 to
  // 900, Y from 250 to 50.
  assert.equal(state.cursorX, 900);
  assert.equal(state.cursorY, 50);
  assert.equal(state.mouseX, 200);
  assert.equal(state.mouseY, -100);

  const unchanged = updateLockedMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    rectWidth: 500,
    rectHeight: 250,
    dx: 0,
    dy: 0,
  });
  assert.equal(unchanged, state);

  const fresh = updateLockedMouseState(null, {
    gameWidth: 640,
    gameHeight: 360,
    dx: 10,
    dy: 20,
  });
  assert.equal(fresh.gameWidth, 640);
  assert.equal(fresh.gameHeight, 360);
  assert.equal(fresh.cursorX, 340);
  assert.equal(fresh.cursorY, 220);
  assert.equal(fresh.mouseX, 20);
  assert.equal(fresh.mouseY, 40);

  const nonFinite = updateLockedMouseState(state, {
    gameWidth: 1000,
    gameHeight: 500,
    dx: Number.NaN,
    dy: Number.POSITIVE_INFINITY,
  });
  assert.equal(nonFinite, state);
});

test("updateLockedMouseState matches the official double-handled mouse stream", () => {
  // The official SDK runs both pointerrawupdate and mousemove on the locked
  // video element, so one raw count is sent twice; keep camera speed equal to
  // the official web page.
  assert.equal(LOCKED_MOUSE_OFFICIAL_SCALE, 2);
  const state = updateLockedMouseState(createMouseState(1920, 1080), {
    gameWidth: 1920,
    gameHeight: 1080,
    rectWidth: 1920,
    rectHeight: 1080,
    dx: 10,
    dy: -5,
  });
  assert.equal(state.mouseX, 20);
  assert.equal(state.mouseY, -10);
  assert.equal(state.cursorX, 980);
  assert.equal(state.cursorY, 530);
});

test("updateMouseState ignores non-finite movement and repairs non-finite accumulators", () => {
  const normal = updateMouseState(createMouseState(1000, 500), {
    movementX: Number.NaN,
    movementY: Number.POSITIVE_INFINITY,
  });
  assert.equal(normal.dx, 0);
  assert.equal(normal.dy, 0);
  assert.equal(normal.mouseX, 0);
  assert.equal(normal.mouseY, 0);
  assert.equal(normal.cursorX, 500);
  assert.equal(normal.cursorY, 250);

  const corrupted = {
    ...createMouseState(1000, 500),
    mouseX: Number.POSITIVE_INFINITY,
    mouseY: Number.NaN,
  };
  const repaired = updateMouseState(corrupted, { movementX: 5, movementY: -7 });
  assert.equal(repaired.mouseX, 5);
  assert.equal(repaired.mouseY, -7);
});

test("click-seeded unlocked mapping carries into pointer-locked movement", () => {
  const content = computeVideoContentRect({
    rectLeft: 0,
    rectTop: 0,
    rectWidth: 1000,
    rectHeight: 1000,
    videoWidth: 1600,
    videoHeight: 900,
  });
  let state = updateMouseState(createMouseState(1920, 1080), {
    gameWidth: 1920,
    gameHeight: 1080,
    rectWidth: content.width,
    rectHeight: content.height,
    rectLeft: content.left,
    rectTop: content.top,
    clientX: 500,
    clientY: 500,
    pointerLocked: false,
  });
  assert.equal(state.cursorX, 960);
  assert.equal(state.cursorY, 540);

  state = updateMouseState(state, {
    gameWidth: 1920,
    gameHeight: 1080,
    rectWidth: content.width,
    rectHeight: content.height,
    movementX: 10,
    movementY: -5,
    pointerLocked: true,
  });
  assert.equal(state.cursorX, 979);
  assert.equal(state.cursorY, 531);
});


test("CtrlMsgV2 message encoders use official field numbers", () => {
  assert.deepEqual(
    parseFields(
      encodeGamePadMessage({
        wbuttons: 4096,
        blefttrigger: 10,
        brighttrigger: 20,
        sthumblx: 100,
        sthumbly: -200,
        sthumbrx: 300,
        sthumbry: -400,
        userindex: 1,
      }),
    ).map((f) => [f.field, f.value]),
    [
      [1, 4096],
      [2, 10],
      [3, 20],
      [4, 100],
      [5, -200],
      [6, 300],
      [7, -400],
      [8, 1],
    ],
  );
  assert.deepEqual(
    parseFields(
      encodeDualShock4Message({
        padbuttons: 32,
        cusbuttons: 1,
        expbuttons: 2,
        LX: 11,
        LY: -12,
        RX: 13,
        RY: -14,
        leftTrigger: 15,
        rightTrigger: 16,
        userindex: 1,
        serialindex: 1,
      }),
    ).map((f) => [f.field, f.value]),
    [
      [1, 32],
      [2, 1],
      [3, 2],
      [4, 11],
      [5, -12],
      [6, 13],
      [7, -14],
      [8, 15],
      [9, 16],
      [10, 1],
      [11, 1],
    ],
  );
  assert.deepEqual(
    parseFields(encodeConnectMessage({ connected: true, userindex: 2, padtype: 1 })).map(
      (f) => [f.field, f.value],
    ),
    [
      [1, 1],
      [2, 2],
      [3, 1],
    ],
  );
  assert.deepEqual(
    parseFields(encodeConnectMessage({ connected: false, userindex: 0, padtype: 0 })).map(
      (f) => [f.field, f.value],
    ),
    [
      [1, 0],
      [2, 0],
      [3, 0],
    ],
  );
});

test("gamepad connect entries map Xbox/PS4/PS5 device ids to CtrlMsgV2", () => {
  assert.deepEqual(gamepadConnectV2Entry(true, 2, 11), {
    opDevice: OP_MAPPING_DEVICE.XINPUT,
    connect: { connected: true, userindex: 2, padtype: 0 },
  });
  assert.deepEqual(gamepadConnectV2Entry(true, 1, 12), {
    opDevice: OP_MAPPING_DEVICE.PS4,
    connect: { connected: true, userindex: 1, padtype: 1 },
  });
  assert.deepEqual(gamepadConnectV2Entry(false, 0, 13), {
    opDevice: OP_MAPPING_DEVICE.PS4,
    connect: { connected: false, userindex: 0, padtype: 2 },
  });
  assert.deepEqual(gamepadConnectV2Entry(true, 0, 99), {
    opDevice: OP_MAPPING_DEVICE.XINPUT,
    connect: { connected: true, userindex: 0, padtype: 0 },
  });

  const connectFields = parseFields(
    encodeOneInputOpDataV2(gamepadConnectV2Entry(false, 3, 12)),
  );
  assert.deepEqual(connectFields.map((f) => f.field), [1, 11]);
  assert.equal(connectFields[0].value, OP_MAPPING_DEVICE.PS4);
  assert.deepEqual(
    parseFields(connectFields[1].data).map((f) => [f.field, f.value]),
    [
      [1, 0],
      [2, 3],
      [3, 1],
    ],
  );
});

test("CtrlMsgV2 state entries carry gamePad/ds4data nested messages", () => {
  const xbox = xboxCtrlMsgV2Entry(
    { wbuttons: 4096, leftTrigger: 25, rightTrigger: 50, LX: 1, LY: -2, RX: 3, RY: -4 },
    1,
  );
  assert.equal(xbox.opDevice, OP_MAPPING_DEVICE.XINPUT);
  assert.deepEqual(xbox.gamePad, {
    wbuttons: 4096,
    blefttrigger: 25,
    brighttrigger: 50,
    sthumblx: 1,
    sthumbly: -2,
    sthumbrx: 3,
    sthumbry: -4,
    userindex: 1,
  });
  const xboxFields = parseFields(encodeOneInputOpDataV2(xbox));
  assert.deepEqual(xboxFields.map((f) => f.field), [1, 5]);
  assert.equal(xboxFields[0].value, OP_MAPPING_DEVICE.XINPUT);
  assert.deepEqual(
    parseFields(xboxFields[1].data).map((f) => [f.field, f.value]),
    [
      [1, 4096],
      [2, 25],
      [3, 50],
      [4, 1],
      [5, -2],
      [6, 3],
      [7, -4],
      [8, 1],
    ],
  );

  const ps4 = ps4CtrlMsgV2Entry(
    { padbuttons: 8, cusbuttons: 4, expbuttons: 2, leftTrigger: 7, rightTrigger: 9, LX: 5, LY: 6, RX: 7, RY: 8 },
    2,
  );
  assert.equal(ps4.opDevice, OP_MAPPING_DEVICE.PS4);
  assert.deepEqual(ps4.ds4data, {
    padbuttons: 8,
    cusbuttons: 4,
    expbuttons: 2,
    sthumblx: 5,
    sthumbly: 6,
    sthumbrx: 7,
    sthumbry: 8,
    blefttrigger: 7,
    brighttrigger: 9,
    userindex: 2,
    serialindex: 2,
  });
  const ps4Fields = parseFields(encodeOneInputOpDataV2(ps4));
  assert.deepEqual(ps4Fields.map((f) => f.field), [1, 9]);
  assert.equal(ps4Fields[0].value, OP_MAPPING_DEVICE.PS4);
  assert.equal(parseFields(ps4Fields[1].data).length, 11);
});

test("encodeCtrlMsgV2 wraps InputOPDataV2 entries in a CtrlMsgV2 SimpleCmd", () => {
  const entries = [
    gamepadConnectV2Entry(true, 0, 11),
    xboxCtrlMsgV2Entry({ wbuttons: 4096 }, 0),
  ];
  const decoded = decodeSimpleCmdBytes(encodeCtrlMsgV2(entries));
  assert.equal(decoded.cmd, "CtrlMsgV2");
  assert.equal(decoded.arg, "");
  assert.deepEqual(Array.from(decoded.data), Array.from(encodeInputOPDataV2(entries)));
  const outer = parseFields(decoded.data);
  assert.equal(outer.length, 2);
  assert.ok(outer.every((f) => f.field === 1 && f.wire === 2));
  assert.deepEqual(
    parseFields(outer[0].data).map((f) => f.field),
    [1, 11],
  );
  assert.deepEqual(
    parseFields(outer[1].data).map((f) => f.field),
    [1, 5],
  );
});
