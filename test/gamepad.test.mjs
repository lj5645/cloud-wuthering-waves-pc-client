import test from "node:test";
import assert from "node:assert/strict";

import {
  GAME_PAD_TYPE,
  GAME_PAD_TYPE_VALUES,
  GAMEPAD_AXIS_ACTIONS,
  PS4_LEGACY_ACTIONS,
  buildVibrationPlayEffectOptions,
  collectGamepads,
  computeAxisValues,
  computeLegacyPs4Transitions,
  computeLegacyXboxTransitions,
  createZeroPs4State,
  createZeroXboxState,
  detectGamepadDeviceType,
  describeGamepadDevice,
  findGamepadIdentity,
  formatGamepadIdForLog,
  gamepadDeviceIdentityKey,
  isPlayStationGamepadId,
  isPs4GamepadId,
  isPs5GamepadId,
  isXboxGamepadId,
  listNormalizedGamepads,
  mapDpadButtonsMask,
  normalizeGamepad,
  parseGamepadUsbIds,
  parseVibrationEffect,
  readPs4Buttons,
  readPs4NewState,
  readXboxNewState,
  resolveGamepadPadTypeId,
  sameGamepadState,
} from "../src/gamepad.mjs";

function makeButtons(pressed = {}) {
  return Array.from({ length: 17 }, (_, index) => {
    const entry = pressed[index];
    if (entry === undefined || entry === null) return { pressed: false, value: 0 };
    if (typeof entry === "boolean") return { pressed: entry, value: entry ? 1 : 0 };
    if (typeof entry === "number") return { pressed: true, value: entry };
    return { pressed: Boolean(entry.pressed), value: Number(entry.value) || 0 };
  });
}

function makePad(overrides = {}) {
  return {
    id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
    index: 0,
    connected: true,
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons: makeButtons(),
    vibrationActuator: { playEffect: () => {} },
    ...overrides,
  };
}

test("device-family detection and PS4 protocol gating follow official rules", () => {
  assert.deepEqual(GAME_PAD_TYPE, { XBOX_DEVICE_ID: 11, PS4_DEVICE_ID: 12, PS5_DEVICE_ID: 13 });
  assert.deepEqual(GAME_PAD_TYPE_VALUES, { XBOX: 0, PS4: 1, PS5: 2 });

  const ps4Id = "054c-05c4-Wireless Controller";
  const ps5Id = "054c-0ce6-DualSense Wireless Controller";
  const xboxId = makePad().id;
  assert.equal(isPlayStationGamepadId(ps4Id), true);
  assert.equal(isPlayStationGamepadId(ps5Id), true);
  assert.equal(isPlayStationGamepadId("PlayStation Controller"), true);
  assert.equal(isPlayStationGamepadId(xboxId), false);
  assert.equal(isPlayStationGamepadId("xinput gamepad 054c"), false);
  assert.equal(isPlayStationGamepadId(""), false);

  assert.equal(isPs4GamepadId(ps4Id, { ps4: true }), true);
  assert.equal(isPs4GamepadId(ps5Id, { ps4: 1 }), true);
  assert.equal(isPs4GamepadId(ps4Id, { ps4: false }), false);
  assert.equal(isPs4GamepadId(ps4Id, {}), false);
  assert.equal(isPs4GamepadId(xboxId, { ps4: true }), false);

  assert.equal(detectGamepadDeviceType([makePad({ id: ps4Id })]), "ps");
  assert.equal(detectGamepadDeviceType([makePad({ id: ps5Id })]), "ps");
  assert.equal(detectGamepadDeviceType([makePad({ id: xboxId })]), "xbox");
  assert.equal(detectGamepadDeviceType([null, makePad({ id: ps4Id })]), "ps");
  assert.equal(detectGamepadDeviceType([makePad(), makePad({ id: ps4Id })]), "xbox");
  assert.equal(detectGamepadDeviceType([null, undefined]), null);
  assert.equal(detectGamepadDeviceType(null), null);
});

test("OS gamepad VID/PID identity is parsed and forwarded without family conversion", () => {
  assert.deepEqual(
    parseGamepadUsbIds("Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)"),
    { vendorId: 0x045e, productId: 0x0b13 },
  );
  assert.deepEqual(
    parseGamepadUsbIds("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)"),
    { vendorId: 0x054c, productId: 0x05c4 },
  );
  assert.deepEqual(parseGamepadUsbIds("054c-0ce6-DualSense Wireless Controller"), {
    vendorId: 0x054c,
    productId: 0x0ce6,
  });
  assert.deepEqual(parseGamepadUsbIds("0x054c:0x0ce6 DualSense"), {
    vendorId: 0x054c,
    productId: 0x0ce6,
  });
  assert.deepEqual(parseGamepadUsbIds("054c:05c4 Wireless Controller"), {
    vendorId: 0x054c,
    productId: 0x05c4,
  });
  assert.equal(parseGamepadUsbIds("Xbox Wireless Controller"), null);
  assert.equal(parseGamepadUsbIds("Vendor: 0000 Product: 0000"), null);
  assert.equal(parseGamepadUsbIds(""), null);
  assert.equal(parseGamepadUsbIds(null), null);

  const ps5Id = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)";
  const ps5Identity = findGamepadIdentity([null, makePad({ id: ps5Id }), makePad()]);
  assert.equal(ps5Identity.id, ps5Id);
  assert.equal(ps5Identity.family, "ps");
  assert.equal(ps5Identity.type, "ps");
  assert.equal(ps5Identity.playStationModel, "ps5");
  assert.equal(ps5Identity.vendorId, 1356);
  assert.equal(ps5Identity.productId, 3302);
  assert.equal(ps5Identity.fromOs, true);
  assert.equal(isPs5GamepadId(ps5Id), true);
  assert.equal(isPs5GamepadId("054c-05c4-Wireless Controller"), false);
  assert.equal(isPs5GamepadId("054c-0df2-DualSense Edge Wireless Controller"), true);
  assert.equal(isXboxGamepadId(makePad().id), true);
  assert.equal(isXboxGamepadId(ps5Id), false);

  // Real third-party OS IDs may not match Xbox/PS families; keep them intact
  // while using the Xbox input fallback for protocol compatibility.
  const thirdPartyId = "8BitDo Ultimate (STANDARD GAMEPAD Vendor: 2dc8 Product: 3106)";
  const thirdParty = describeGamepadDevice(makePad({ id: thirdPartyId }));
  assert.equal(thirdParty.family, "generic");
  assert.equal(thirdParty.type, "xbox");
  assert.equal(thirdParty.vendorId, 0x2dc8);
  assert.equal(thirdParty.productId, 0x3106);
  assert.equal(gamepadDeviceIdentityKey(findGamepadIdentity([makePad()])), gamepadDeviceIdentityKey(describeGamepadDevice(makePad())));
  assert.notEqual(gamepadDeviceIdentityKey(ps5Identity), gamepadDeviceIdentityKey(describeGamepadDevice(makePad())));
  assert.equal(gamepadDeviceIdentityKey(null), "");
  assert.equal(findGamepadIdentity([null, undefined]), null);
  assert.equal(findGamepadIdentity([{ ...makePad(), connected: false }]), null);

  assert.equal(resolveGamepadPadTypeId(ps5Id, { ps4: true, ps5: true }), GAME_PAD_TYPE.PS4_DEVICE_ID);
  assert.equal(resolveGamepadPadTypeId(ps5Id, { ps4: true, ps5: false }), GAME_PAD_TYPE.PS4_DEVICE_ID);
  assert.equal(resolveGamepadPadTypeId(ps5Id, { ps4: false, ps5: true }), GAME_PAD_TYPE.XBOX_DEVICE_ID);
  assert.equal(resolveGamepadPadTypeId(ps5Id, {}), GAME_PAD_TYPE.XBOX_DEVICE_ID);
  assert.equal(
    resolveGamepadPadTypeId("054c-05c4-Wireless Controller", { ps4: true, ps5: true }),
    GAME_PAD_TYPE.PS4_DEVICE_ID,
  );
  assert.equal(formatGamepadIdForLog("  A\nB  "), "A B");
  assert.equal(formatGamepadIdForLog("x".repeat(20), 10), "xxxxxxxxx…");
});

test("normalizeGamepad passes standard pads through and remaps legacy 15-button pads", () => {
  const standard = makePad();
  assert.equal(normalizeGamepad(standard), standard);
  assert.equal(normalizeGamepad(null), null);
  // 17 buttons + 4 axes counts as normalized even with a legacy mapping label.
  assert.equal(normalizeGamepad(makePad({ mapping: "legacy" })).mapping, "legacy");

  const buttons = Array.from({ length: 15 }, (_, index) => ({
    pressed: index === 0,
    value: index === 0 ? 1 : 0,
  }));
  const legacy = makePad({
    id: "legacy-pad",
    mapping: "legacy",
    axes: [0.14286, 0, 0, 0, 0],
    buttons,
  });
  const normalized = normalizeGamepad(legacy);
  assert.notEqual(normalized, legacy);
  assert.equal(normalized.id, "legacy-pad");
  assert.equal(normalized.buttons.length, 16);
  assert.equal(normalized.buttons[0], buttons[0]);
  assert.equal(normalized.buttons[13].pressed, 1, "axis 0.14286 maps to d-pad right");
  assert.equal(normalized.buttons[12].pressed, 0);
  assert.deepEqual(normalized.axes, [0, 0, 0, 0]);
  assert.equal(normalized.vibrationActuator, legacy.vibrationActuator);
});

test("collectGamepads/listNormalizedGamepads preserve normalized indices and vibration", () => {
  const xbox = makePad({ index: 0 });
  const ps4 = makePad({ id: "054c-05c4-Wireless Controller", index: 1 });
  const navigatorLike = {
    getGamepads: () => [xbox, ps4],
  };
  const collected = collectGamepads(navigatorLike, []);
  assert.equal(collected.length, 2);
  assert.equal(collected[0].index, 0);
  assert.equal(collected[1].index, 1);
  assert.equal(collected[0].vibrationActuator, xbox.vibrationActuator);
  assert.equal(collected[1].id, ps4.id);

  const blacklisted = collectGamepads(navigatorLike, ["xbox"]);
  assert.equal(blacklisted[0], null);
  assert.equal(blacklisted[1].index, 0, "filtered pad shifts later indices down");

  const normalized = listNormalizedGamepads(navigatorLike, []);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].index, 0);
  assert.equal(normalized[1].id, ps4.id);
});

test("computeAxisValues centers rest values and applies Xbox Y inversion", () => {
  assert.deepEqual(computeAxisValues([0, 0, 0, 0], false), { LX: 0, LY: 0, RX: 0, RY: 0 });
  assert.deepEqual(computeAxisValues([0, 0, 0, 0], true), { LX: 128, LY: 128, RX: 128, RY: 128 });
  assert.deepEqual(computeAxisValues([0.001, -0.001, 0.01, -0.01], false), {
    LX: 0,
    LY: 0,
    RX: 0,
    RY: 0,
  });
  assert.deepEqual(computeAxisValues([0.5, 0.5, -0.5, -0.5], false), {
    LX: 16384,
    LY: -16383,
    RX: -16383,
    RY: 16384,
  });
  assert.deepEqual(computeAxisValues([0.5, 0.5, -0.5, -0.5], true), {
    LX: 16384,
    LY: 16384,
    RX: -16383,
    RY: -16383,
  });
});

test("mapDpadButtonsMask and readPs4Buttons match the DS4 button table", () => {
  assert.equal(mapDpadButtonsMask(0), 8);
  assert.equal(mapDpadButtonsMask(1), 0);
  assert.equal(mapDpadButtonsMask(2), 4);
  assert.equal(mapDpadButtonsMask(4), 6);
  assert.equal(mapDpadButtonsMask(8), 2);
  assert.equal(mapDpadButtonsMask(5), 7);
  assert.equal(mapDpadButtonsMask(9), 1);
  assert.equal(mapDpadButtonsMask(6), 5);
  assert.equal(mapDpadButtonsMask(10), 3);

  // Official resting DS4 state carries the "no dpad signal" code 8.
  assert.deepEqual(readPs4Buttons(makePad({ buttons: makeButtons() })), {
    padbuttons: 8,
    cusbuttons: 0,
    expbuttons: 0,
    leftTrigger: 0,
    rightTrigger: 0,
  });

  const buttons = Array.from({ length: 19 }, () => ({ pressed: false, value: 0 }));
  buttons[0] = { pressed: true, value: 1 }; // cross -> padbutton 32
  buttons[5] = { pressed: true, value: 1 }; // R1 -> cus 2
  buttons[6] = { pressed: true, value: 0.5 }; // L2 -> cus 4, trigger 127
  buttons[7] = { pressed: true, value: 1 }; // R2 -> cus 8, trigger 255
  buttons[13] = { pressed: true, value: 1 }; // dpad down mask 2 -> button code 4
  buttons[16] = { pressed: true, value: 1 }; // PS -> exp 1
  buttons[17] = { pressed: true, value: 1 }; // touchpad -> exp 2
  assert.deepEqual(readPs4Buttons(makePad({ buttons })), {
    padbuttons: 36,
    cusbuttons: 14,
    expbuttons: 3,
    leftTrigger: 127,
    rightTrigger: 255,
  });
});

test("readXboxNewState and readPs4NewState build V2 state objects", () => {
  const xbox = readXboxNewState(
    makePad({
      buttons: makeButtons({ 0: true, 6: 0.5, 7: 1 }),
      axes: [0, 0, 0, 0],
    }),
  );
  assert.deepEqual(xbox, {
    wbuttons: 4096,
    leftTrigger: 127,
    rightTrigger: 255,
    LX: 0,
    LY: 0,
    RX: 0,
    RY: 0,
  });

  const triggersOnly = readXboxNewState(
    makePad({
      buttons: makeButtons({ 6: 0.5, 7: 1 }),
      axes: [0, 0, 0, 0],
    }),
  );
  assert.deepEqual(triggersOnly, {
    wbuttons: 0,
    leftTrigger: 127,
    rightTrigger: 255,
    LX: 0,
    LY: 0,
    RX: 0,
    RY: 0,
  });

  const ps4 = readPs4NewState(makePad({ buttons: makeButtons() }));
  assert.deepEqual(ps4, {
    padbuttons: 8,
    cusbuttons: 0,
    expbuttons: 0,
    leftTrigger: 0,
    rightTrigger: 0,
    LX: 128,
    LY: 128,
    RX: 128,
    RY: 128,
  });
});

test("V2 caches: Xbox zero state suppresses rest frame, PS4 undefined buttons send once", () => {
  const zeroXbox = createZeroXboxState();
  assert.deepEqual(zeroXbox, { wbuttons: 0, leftTrigger: 0, rightTrigger: 0, LX: 0, LY: 0, RX: 0, RY: 0 });
  const restingXbox = readXboxNewState(makePad());
  assert.equal(sameGamepadState(zeroXbox, restingXbox), true);

  const zeroPs4 = createZeroPs4State();
  assert.equal(zeroPs4.padbuttons, undefined);
  assert.equal(zeroPs4.cusbuttons, undefined);
  assert.equal(zeroPs4.expbuttons, undefined);
  assert.equal(zeroPs4.leftTrigger, 0);
  assert.equal(zeroPs4.LX, 0);
  const restingPs4 = readPs4NewState(makePad({ id: "054c-05c4-Wireless Controller" }));
  assert.equal(sameGamepadState(zeroPs4, restingPs4), false, "first PS4 poll must emit a state frame");
  assert.equal(sameGamepadState(restingPs4, readPs4NewState(makePad())), true);
});

test("legacy Xbox CtrlMsg transitions track running button mask and triggers", () => {
  const rest = makePad();
  const firstRest = computeLegacyXboxTransitions(null, rest, 0);
  assert.deepEqual(firstRest.entries, []);

  const pressA = makePad({ buttons: makeButtons({ 0: true }) });
  const down = computeLegacyXboxTransitions(firstRest.next, pressA, 0);
  assert.deepEqual(down.entries, [{ index: 0, action: 1024, value: 4096 }]);
  assert.equal(down.next.buttonMask, 4096);

  const held = computeLegacyXboxTransitions(down.next, pressA, 0);
  assert.deepEqual(held.entries, []);

  const released = computeLegacyXboxTransitions(held.next, rest, 0);
  assert.deepEqual(released.entries, [{ index: 0, action: 1024, value: 0 }]);
  assert.equal(released.next.buttonMask, 0);

  const triggerDown = computeLegacyXboxTransitions(
    computeLegacyXboxTransitions(null, rest, 0).next,
    makePad({ buttons: makeButtons({ 6: 0.5 }) }),
    1,
  );
  assert.deepEqual(triggerDown.entries, [{ index: 1, action: 1025, value: 127 }]);

  const triggerUp = computeLegacyXboxTransitions(triggerDown.next, rest, 1);
  assert.deepEqual(triggerUp.entries, [{ index: 1, action: 1025, value: 0 }]);

  const stick = computeLegacyXboxTransitions(triggerUp.next, makePad({ axes: [0.5, 0, 0, 0] }), 0);
  assert.deepEqual(stick.entries, [
    { index: 0, action: GAMEPAD_AXIS_ACTIONS.LX, value: 16384 },
  ]);
});

test("legacy PS4 CtrlMsg transitions emit initial groups and center axes once", () => {
  const rest = makePad({ id: "054c-05c4-Wireless Controller" });
  const first = computeLegacyPs4Transitions(null, rest, 0);
  assert.deepEqual(first.entries, [
    { index: 0, action: PS4_LEGACY_ACTIONS.PAD_BUTTONS, value: 8 },
    { index: 0, action: PS4_LEGACY_ACTIONS.CUS_BUTTONS, value: 0 },
    { index: 0, action: PS4_LEGACY_ACTIONS.EXP_BUTTONS, value: 0 },
    { index: 0, action: GAMEPAD_AXIS_ACTIONS.LX, value: 128 },
    { index: 0, action: GAMEPAD_AXIS_ACTIONS.LY, value: 128 },
    { index: 0, action: GAMEPAD_AXIS_ACTIONS.RX, value: 128 },
    { index: 0, action: GAMEPAD_AXIS_ACTIONS.RY, value: 128 },
  ]);

  const unchanged = computeLegacyPs4Transitions(first.next, rest, 0);
  assert.deepEqual(unchanged.entries, []);

  const cross = makePad({
    id: "054c-05c4-Wireless Controller",
    buttons: makeButtons({ 0: true }),
  });
  const pressed = computeLegacyPs4Transitions(unchanged.next, cross, 0);
  assert.deepEqual(pressed.entries, [
    { index: 0, action: PS4_LEGACY_ACTIONS.PAD_BUTTONS, value: 40 },
  ]);
});

test("vibration payload parsing and effect options clamp to actuator range", () => {
  assert.deepEqual(parseVibrationEffect("100|65535"), {
    weak: 100,
    strong: 65535,
    duration: 5000,
    weakMagnitude: 100 / 65535,
    strongMagnitude: 1,
  });
  assert.deepEqual(parseVibrationEffect("0|0"), {
    weak: 0,
    strong: 0,
    duration: 0,
    weakMagnitude: 0,
    strongMagnitude: 0,
  });
  assert.deepEqual(parseVibrationEffect("bad|-5"), {
    weak: 0,
    strong: 0,
    duration: 0,
    weakMagnitude: 0,
    strongMagnitude: 0,
  });
  assert.equal(parseVibrationEffect("99999|2").weak, 65535);
  assert.deepEqual(buildVibrationPlayEffectOptions(0, 0), {
    duration: 0,
    weakMagnitude: 0,
    strongMagnitude: 0,
  });
  assert.deepEqual(buildVibrationPlayEffectOptions(32767.5, 0), {
    duration: 5000,
    weakMagnitude: 0.5,
    strongMagnitude: 0,
  });
});
