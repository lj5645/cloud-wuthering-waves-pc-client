import test from "node:test";
import assert from "node:assert/strict";

import { computeGameWindowLayout } from "../src/window-layout.mjs";

test("selected game resolution becomes the exact content size when the display has room", () => {
  const layout = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 1,
    workArea: { x: 0, y: 0, width: 2560, height: 1440 },
    frameWidth: 8,
    frameHeight: 31,
  });
  assert.equal(layout.targetWidth, 1920);
  assert.equal(layout.targetHeight, 1080);
  assert.equal(layout.contentWidth, 1920);
  assert.equal(layout.contentHeight, 1080);
  assert.equal(layout.width, 1928);
  assert.equal(layout.height, 1111);
  assert.equal(layout.x, 316);
  assert.equal(layout.y, 165);
  assert.equal(layout.clamped, false);
  assert.equal(layout.fitScale, 1);
});

test("high-DPI displays convert physical target pixels to Electron DIP content size", () => {
  const layout = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 2,
    workArea: { x: 0, y: 0, width: 1280, height: 680 },
    frameWidth: 8,
    frameHeight: 31,
  });
  assert.equal(layout.desiredContentWidth, 960);
  assert.equal(layout.desiredContentHeight, 540);
  assert.equal(layout.contentWidth, 960);
  assert.equal(layout.contentHeight, 540);
  assert.equal(layout.width, 968);
  assert.equal(layout.height, 571);
  assert.equal(layout.x, 156);
  assert.equal(layout.y, 55);
  assert.equal(layout.clamped, false);
});

test("oversized game resolution is scaled down inside the work area preserving aspect ratio", () => {
  const layout = computeGameWindowLayout({
    width: 3840,
    height: 2160,
    scaleFactor: 1,
    workArea: { x: 0, y: 40, width: 1920, height: 1040 },
    frameWidth: 8,
    frameHeight: 31,
  });
  assert.equal(layout.clamped, true);
  assert.ok(layout.fitScale < 1);
  assert.ok(layout.contentWidth <= 1912);
  assert.ok(layout.contentHeight <= 1009);
  assert.ok(layout.width <= 1920);
  assert.ok(layout.height <= 1040);
  assert.ok(layout.width >= 1700);
  assert.ok(Math.abs(layout.contentWidth / layout.contentHeight - 16 / 9) < 0.01);
  assert.ok(layout.x >= 0 && layout.y >= 40);
});

test("window frame dimensions are subtracted from the available content area", () => {
  const noFrame = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    frameWidth: 0,
    frameHeight: 0,
  });
  assert.equal(noFrame.clamped, false);
  assert.equal(noFrame.contentWidth, 1920);
  assert.equal(noFrame.contentHeight, 1080);
  assert.equal(noFrame.width, 1920);
  assert.equal(noFrame.height, 1080);

  const withFrame = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    frameWidth: 16,
    frameHeight: 40,
  });
  assert.equal(withFrame.clamped, true);
  assert.ok(withFrame.contentWidth <= 1904);
  assert.ok(withFrame.contentHeight <= 1040);
  assert.equal(withFrame.width, withFrame.contentWidth + 16);
  assert.equal(withFrame.height, withFrame.contentHeight + 40);
});

test("fixed bottom toolbar adds outside the selected resolution video area", () => {
  const layout = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 1,
    workArea: { x: 0, y: 0, width: 2560, height: 1440 },
    frameWidth: 8,
    frameHeight: 31,
    toolbarHeight: 48,
  });
  assert.equal(layout.toolbarHeight, 48);
  assert.equal(layout.videoWidth, 1920);
  assert.equal(layout.videoHeight, 1080);
  assert.equal(layout.contentWidth, 1920);
  assert.equal(layout.contentHeight, 1128);
  assert.equal(layout.width, 1928);
  assert.equal(layout.height, 1159);
  assert.equal(layout.x, 316);
  assert.equal(layout.y, 141);
  assert.equal(layout.clamped, false);
  assert.equal(layout.fitScale, 1);
});

test("high-DPI conversion applies only to the video area while the toolbar stays fixed", () => {
  const layout = computeGameWindowLayout({
    width: 1920,
    height: 1080,
    scaleFactor: 2,
    workArea: { x: 0, y: 0, width: 1280, height: 680 },
    frameWidth: 8,
    frameHeight: 31,
    toolbarHeight: 48,
  });
  assert.equal(layout.videoWidth, 960);
  assert.equal(layout.videoHeight, 540);
  assert.equal(layout.toolbarHeight, 48);
  assert.equal(layout.contentWidth, 960);
  assert.equal(layout.contentHeight, 588);
  assert.equal(layout.width, 968);
  assert.equal(layout.height, 619);
  assert.equal(layout.x, 156);
  assert.equal(layout.y, 31);
  assert.equal(layout.clamped, false);
});

test("oversized targets scale inside the work area with the toolbar excluded from scaling", () => {
  const layout = computeGameWindowLayout({
    width: 3840,
    height: 2160,
    scaleFactor: 1,
    workArea: { x: 0, y: 40, width: 1920, height: 1040 },
    frameWidth: 8,
    frameHeight: 31,
    toolbarHeight: 48,
  });
  assert.equal(layout.clamped, true);
  assert.equal(layout.toolbarHeight, 48);
  assert.ok(layout.videoHeight <= 961);
  assert.ok(layout.videoWidth <= 1912);
  assert.equal(layout.contentWidth, layout.videoWidth);
  assert.equal(layout.contentHeight, layout.videoHeight + 48);
  assert.ok(layout.contentHeight <= 1009);
  assert.ok(layout.width <= 1920);
  assert.ok(layout.height <= 1040);
  assert.ok(Math.abs(layout.videoWidth / layout.videoHeight - 16 / 9) < 0.01);
  assert.ok(layout.x >= 0 && layout.y >= 40);
});

test("toolbar height is clamped on tiny work areas instead of hiding the video area", () => {
  const layout = computeGameWindowLayout({
    width: 1280,
    height: 720,
    scaleFactor: 1,
    workArea: { x: 0, y: 0, width: 400, height: 30 },
    frameWidth: 0,
    frameHeight: 0,
    toolbarHeight: 48,
  });
  assert.equal(layout.toolbarHeight, 29);
  assert.equal(layout.videoHeight, 1);
  assert.equal(layout.contentHeight, 30);
  assert.ok(layout.height <= 30);
});

test("missing or malformed input falls back to a 1080p layout", () => {
  const layout = computeGameWindowLayout();
  assert.equal(layout.targetWidth, 1920);
  assert.equal(layout.targetHeight, 1080);
  assert.equal(layout.scaleFactor, 1);
  assert.equal(layout.toolbarHeight, 0);
  assert.equal(layout.videoWidth, 1920);
  assert.equal(layout.videoHeight, 1080);
  assert.equal(layout.contentWidth, 1920);
  assert.equal(layout.contentHeight, 1080);
  assert.equal(layout.clamped, false);
});
