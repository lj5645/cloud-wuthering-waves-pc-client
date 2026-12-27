import test from "node:test";
import assert from "node:assert/strict";

import {
  FE_REPORT_LOG_PREFIX,
  addFeGameData,
  buildFeReport,
  createFeStats,
  formatFeReportLog,
  recordFeIncomingData,
  recordFeInternalData,
  removeFeGameData,
  resetFeStats,
} from "../src/fe-stats.mjs";

const ZERO_REPORT = "sdtg:0,sdtgkey:0,sdtgs:0,ogd:0,ogdkey:0,sdtgbig:0,sdtgbigs:0";

test("official 6125 report string matches counters and dedup/force behavior", () => {
  assert.equal(FE_REPORT_LOG_PREFIX, "6125 - ");
  const stats = createFeStats();
  assert.equal(buildFeReport(stats), null, "all-zero report is unchanged from initial lastDataCount");
  assert.equal(buildFeReport(stats, { force: true }), ZERO_REPORT);
  assert.equal(formatFeReportLog(buildFeReport(stats, { force: true })), `6125 - ${ZERO_REPORT}`);

  Object.assign(stats, {
    gameDataIndex: 10,
    sendDataToGameWithKeyCount: 3,
    internalSendIndexList: [1, 2],
    internalSendSuccessCount: 1,
    gameDataList: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
    onGameDataCount: 7,
    internalFromDataCount: 2,
    onGameDataWithKeyCount: 4,
    bigDataToGameCount: 5,
    bigDataToGameSuccessCount: 2,
  });
  const expected = "sdtg:5,sdtgkey:3,sdtgs:5,ogd:5,ogdkey:4,sdtgbig:5,sdtgbigs:2";
  assert.equal(buildFeReport(stats), expected);
  assert.equal(buildFeReport(stats), null, "unchanged counters are not logged twice");
  assert.equal(buildFeReport(stats, { force: true }), expected);
  assert.deepEqual(stats.lastDataCount, {
    sendDataToGameCount: 5,
    sendDataToGameWithKeyCount: 3,
    sendDataToGameSuccessCount: 5,
    onGameDataCount: 5,
    onGameDataWithKeyCount: 4,
    bigDataToGameCount: 5,
    bigDataToGameSuccessCount: 2,
  });
});

test("addFeGameData/removeFeGameData mirror keyed and internal counters", () => {
  const stats = createFeStats();
  assert.equal(addFeGameData(stats, { keyed: false, internal: false, index: 0, now: 111 }), 0);
  assert.equal(addFeGameData(stats, { keyed: true, internal: false, index: 1, now: 222 }), 1);
  assert.equal(addFeGameData(stats, { keyed: false, internal: true, index: 2, now: 333 }), 2);
  assert.equal(addFeGameData(stats, { keyed: true }), 3);
  assert.equal(stats.gameDataIndex, 4);
  assert.equal(stats.sendDataToGameWithKeyCount, 2);
  assert.deepEqual(stats.internalSendIndexList, [2]);
  assert.deepEqual(stats.gameDataList, [
    { index: 0, time: 111, keyed: false },
    { index: 1, time: 222, keyed: true },
    { index: 2, time: 333, keyed: false },
    { index: 3, time: stats.gameDataList[3].time, keyed: true },
  ]);

  // Removing the internal entry increments internalSendSuccessCount once.
  assert.equal(removeFeGameData(stats, 2), true);
  assert.equal(stats.internalSendSuccessCount, 1);
  assert.equal(removeFeGameData(stats, "1"), true);
  assert.equal(stats.internalSendSuccessCount, 1);
  assert.equal(removeFeGameData(stats, 99), false);
  assert.equal(removeFeGameData(stats, 2), false);
  assert.deepEqual(
    stats.gameDataList.map((entry) => entry.index),
    [0, 3],
  );
  // Official keeps internalSendIndexList even after removal.
  assert.deepEqual(stats.internalSendIndexList, [2]);

  // gameDataIndex 4, keyed 2, internal list length 1 => sdtg=1;
  // list length 2, internal success 1 => sdtgs=1.
  assert.equal(buildFeReport(stats), "sdtg:1,sdtgkey:2,sdtgs:1,ogd:0,ogdkey:0,sdtgbig:0,sdtgbigs:0");
});

test("incoming business data counters and internal raw data markers", () => {
  const stats = createFeStats();
  recordFeIncomingData(stats, { keyed: true });
  recordFeIncomingData(stats, { keyed: true, internal: true });
  recordFeIncomingData(stats, { keyed: false });
  recordFeIncomingData(stats, { keyed: false, internal: true });
  assert.equal(stats.onGameDataWithKeyCount, 2);
  assert.equal(stats.onGameDataCount, 2);
  assert.equal(stats.internalFromDataCount, 2);
  // ogd = onGameDataCount - internalFromDataCount = 2 - 2 = 0.
  assert.equal(buildFeReport(stats), "sdtg:0,sdtgkey:0,sdtgs:0,ogd:0,ogdkey:2,sdtgbig:0,sdtgbigs:0");

  recordFeInternalData(stats);
  recordFeInternalData(null);
  assert.equal(stats.internalFromDataCount, 3);

  resetFeStats(stats);
  assert.deepEqual(stats, createFeStats());
  const target = createFeStats();
  resetFeStats(target);
  assert.deepEqual(target, createFeStats());
});
