import test from "node:test";
import assert from "node:assert/strict";

import {
  VIDEO_FRAME_LONG_GAP_MS,
  createVideoPacingTracker,
  recordVideoPacingFrame,
  takeVideoPacingWindow,
} from "../src/video-pacing.mjs";

test("pacing tracker counts steady 60 fps frames without long gaps", () => {
  assert.equal(VIDEO_FRAME_LONG_GAP_MS, 25);
  const tracker = createVideoPacingTracker(1000);
  assert.equal(tracker.startedAt, 1000);
  recordVideoPacingFrame(tracker, 100);
  recordVideoPacingFrame(tracker, 116.7);
  recordVideoPacingFrame(tracker, 133.4);
  recordVideoPacingFrame(tracker, 150.1);
  assert.equal(tracker.frames, 4);
  assert.equal(tracker.longGaps, 0);
  assert.ok(Math.abs(tracker.maxGapMs - 16.7) < 1e-6);

  const window = takeVideoPacingWindow(tracker, 166.8);
  assert.equal(window.frames, 4);
  assert.equal(window.longGaps, 0);
  assert.ok(Math.abs(window.elapsedMs - 66.8) < 1e-6);
  assert.ok(Math.abs(window.fps - (4 * 1000) / 66.8) < 1e-6);

  // Taking the window resets only window counters, not lifetime totals.
  assert.equal(tracker.frames, 4);
  const next = takeVideoPacingWindow(tracker, 300);
  assert.equal(next.frames, 0);
  assert.equal(next.fps, 0);
});

test("pacing tracker flags skipped frames and ignores invalid samples", () => {
  const tracker = createVideoPacingTracker();
  recordVideoPacingFrame(tracker, 10);
  recordVideoPacingFrame(tracker, "bad");
  recordVideoPacingFrame(tracker, -1);
  recordVideoPacingFrame(tracker, 26);
  recordVideoPacingFrame(tracker, 76);
  recordVideoPacingFrame(tracker, 92.7);
  assert.equal(tracker.frames, 4);
  assert.equal(tracker.longGaps, 1);
  assert.equal(tracker.maxGapMs, 50);
  assert.equal(tracker.windowLongGaps, 1);
  assert.equal(tracker.windowMaxGapMs, 50);
  assert.equal(recordVideoPacingFrame(null, 10), undefined);
  assert.equal(takeVideoPacingWindow(null, 10), null);
});
