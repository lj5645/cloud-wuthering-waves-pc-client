// Lightweight requestVideoFrameCallback pacing tracker. It measures the
// cadence at which decoded video frames actually reach the page compositor,
// which WebRTC's framesDecoded/framesDropped counters cannot show. Used by
// the 15s [网络] diagnostics line and by the enhancement performance guard.

// A 60 fps stream presents a frame every ~16.7 ms; a gap above 25 ms means at
// least one display refresh was missed.
export const VIDEO_FRAME_LONG_GAP_MS = 25;

export function createVideoPacingTracker(startedAt = 0) {
  return {
    startedAt: Number.isFinite(Number(startedAt)) ? Number(startedAt) : 0,
    frames: 0,
    lastFrameAt: null,
    longGaps: 0,
    maxGapMs: 0,
    windowStartedAt: null,
    windowFrames: 0,
    windowLongGaps: 0,
    windowMaxGapMs: 0,
  };
}

export function recordVideoPacingFrame(tracker, now) {
  if (!tracker) return;
  const at = Number(now);
  if (!Number.isFinite(at) || at < 0) return;
  if (tracker.lastFrameAt !== null) {
    const gap = at - tracker.lastFrameAt;
    if (gap > 0) {
      if (gap > VIDEO_FRAME_LONG_GAP_MS) {
        tracker.longGaps += 1;
        tracker.windowLongGaps += 1;
      }
      if (gap > tracker.maxGapMs) tracker.maxGapMs = gap;
      if (gap > tracker.windowMaxGapMs) tracker.windowMaxGapMs = gap;
    }
  }
  tracker.lastFrameAt = at;
  tracker.frames += 1;
  if (tracker.windowStartedAt === null) tracker.windowStartedAt = at;
  tracker.windowFrames += 1;
}

// Return and reset the current reporting window. `now` must be on the same
// clock as the values passed to recordVideoPacingFrame (performance.now()).
export function takeVideoPacingWindow(tracker, now) {
  if (!tracker) return null;
  const at = Number(now);
  const start = tracker.windowStartedAt;
  const elapsedMs =
    start !== null && Number.isFinite(at) && at > start ? at - start : 0;
  const snapshot = {
    frames: tracker.windowFrames,
    longGaps: tracker.windowLongGaps,
    maxGapMs: tracker.windowMaxGapMs,
    elapsedMs,
    fps: elapsedMs > 0 ? (tracker.windowFrames * 1000) / elapsedMs : 0,
  };
  tracker.windowFrames = 0;
  tracker.windowLongGaps = 0;
  tracker.windowMaxGapMs = 0;
  tracker.windowStartedAt = Number.isFinite(at) && at >= 0 ? at : null;
  return snapshot;
}
