// Local mirror of the official cloud SDK Fe statistics class:
// counters for keyed/unkeyed data sent to the game, confirmations, incoming
// business data and internal transfers. The official SDK logs
//   "6125 - sdtg:...,sdtgkey:...,sdtgs:...,ogd:...,ogdkey:...,sdtgbig:0,sdtgbigs:0"
// every 20s and on forced flush; it does not put this string on the wire.
// Pure state helpers only so node:test can cover the exact formulas.

export const FE_REPORT_LOG_PREFIX = "6125 - ";

function defaultLastDataCount() {
  return {
    sendDataToGameCount: 0,
    sendDataToGameWithKeyCount: 0,
    sendDataToGameSuccessCount: 0,
    onGameDataCount: 0,
    onGameDataWithKeyCount: 0,
    bigDataToGameCount: 0,
    bigDataToGameSuccessCount: 0,
  };
}

export function createFeStats() {
  return {
    gameDataList: [],
    internalSendSuccessCount: 0,
    internalSendIndexList: [],
    internalFromDataCount: 0,
    gameDataIndex: 0,
    onGameDataCount: 0,
    onGameDataWithKeyCount: 0,
    sendDataToGameWithKeyCount: 0,
    bigDataToGameCount: 0,
    bigDataToGameSuccessCount: 0,
    lastDataCount: defaultLastDataCount(),
  };
}

export function resetFeStats(stats) {
  const target = stats && typeof stats === "object" ? stats : createFeStats();
  Object.assign(target, createFeStats());
  return target;
}

// Official addGameData(t, key, internal): every outgoing app data entry gets
// a sequential index; keyed sends increment sendDataToGameWithKeyCount, and
// internal entries are tracked in internalSendIndexList. An explicit `index`
// lets the renderer keep Fe indices aligned with its pending game-data map
// (which survives reconnect).
export function addFeGameData(stats, { keyed = false, internal = false, index, now } = {}) {
  if (!stats || typeof stats !== "object") throw new TypeError("addFeGameData requires stats");
  if (!Array.isArray(stats.gameDataList)) stats.gameDataList = [];
  if (!Array.isArray(stats.internalSendIndexList)) stats.internalSendIndexList = [];
  if (!stats.lastDataCount) stats.lastDataCount = defaultLastDataCount();
  if (!Number.isFinite(Number(stats.gameDataIndex))) stats.gameDataIndex = 0;
  if (stats.gameDataIndex >= Infinity) stats.gameDataIndex = 0;
  let entryIndex;
  if (index !== undefined && index !== null && Number.isFinite(Number(index))) {
    entryIndex = Math.max(0, Math.trunc(Number(index)));
    // The renderer's nextGameDataIndex() is authoritative (including its
    // MAX_SAFE_INTEGER reset), so mirror it exactly.
    stats.gameDataIndex = entryIndex + 1;
  } else {
    entryIndex = Number(stats.gameDataIndex) || 0;
    stats.gameDataIndex = entryIndex + 1;
  }
  const entry = {
    index: entryIndex,
    time: Number.isFinite(Number(now)) ? Number(now) : Date.now(),
    keyed: Boolean(keyed),
  };
  if (keyed) stats.sendDataToGameWithKeyCount += 1;
  if (internal) stats.internalSendIndexList.push(entryIndex);
  stats.gameDataList.push(entry);
  return entryIndex;
}

// Official removeGameData(index): remove the matching pending entry and, when
// it was internal, increment internalSendSuccessCount (the index list itself
// is intentionally not pruned, matching the official SDK).
export function removeFeGameData(stats, index) {
  if (!stats || !Array.isArray(stats.gameDataList) || stats.gameDataList.length === 0) return false;
  const want = String(index ?? "");
  let removed = false;
  for (let i = stats.gameDataList.length - 1; i >= 0; i--) {
    const entry = stats.gameDataList[i];
    if (entry && String(entry.index) === want) {
      stats.gameDataList.splice(i, 1);
      removed = true;
      if (Array.isArray(stats.internalSendIndexList) && stats.internalSendIndexList.includes(entry.index)) {
        stats.internalSendSuccessCount = (Number(stats.internalSendSuccessCount) || 0) + 1;
      }
    }
  }
  return removed;
}

// Raw internal transfer markers (OPEN_AUDIO/ARM_*/TRANS_PROTOBUF/...) count
// in internalFromDataCount, mirroring official encodeGameData.
export function recordFeInternalData(stats) {
  if (!stats || typeof stats !== "object") return;
  stats.internalFromDataCount = (Number(stats.internalFromDataCount) || 0) + 1;
}

// Incoming BusinessData totals: keyed ("wl..." remote channel) data goes to
// onGameDataWithKeyCount, everything else to onGameDataCount. Internal special
// payloads additionally bump internalFromDataCount.
export function recordFeIncomingData(stats, { keyed = false, internal = false } = {}) {
  if (!stats || typeof stats !== "object") return;
  if (keyed) stats.onGameDataWithKeyCount = (Number(stats.onGameDataWithKeyCount) || 0) + 1;
  else stats.onGameDataCount = (Number(stats.onGameDataCount) || 0) + 1;
  if (internal) recordFeInternalData(stats);
}

// Official reportStatisticsData(force): compute the seven counters, skip when
// unchanged unless forced, otherwise remember them and return the exact
// "sdtg:..." payload text (or null when skipped).
export function buildFeReport(stats, { force = false } = {}) {
  const s = stats && typeof stats === "object" ? stats : createFeStats();
  const gameDataIndex = Number(s.gameDataIndex) || 0;
  const internalSendCount = Array.isArray(s.internalSendIndexList) ? s.internalSendIndexList.length : 0;
  const internalSuccess = Number(s.internalSendSuccessCount) || 0;
  const internalFrom = Number(s.internalFromDataCount) || 0;
  const listLength = Array.isArray(s.gameDataList) ? s.gameDataList.length : 0;
  const sendKeyCount = Number(s.sendDataToGameWithKeyCount) || 0;
  const onKeyCount = Number(s.onGameDataWithKeyCount) || 0;
  const bigCount = Number(s.bigDataToGameCount) || 0;
  const bigSuccess = Number(s.bigDataToGameSuccessCount) || 0;
  const sendDataToGameCount = gameDataIndex - sendKeyCount - internalSendCount;
  const sendDataToGameSuccessCount = gameDataIndex - listLength - internalSuccess;
  const onGameDataCount = (Number(s.onGameDataCount) || 0) - internalFrom;
  const sendDataToGameWithKeyCount = sendKeyCount;
  const onGameDataWithKeyCount = onKeyCount;
  const last = s.lastDataCount || {};
  const unchanged =
    sendDataToGameCount === last.sendDataToGameCount &&
    sendDataToGameSuccessCount === last.sendDataToGameSuccessCount &&
    onGameDataCount === last.onGameDataCount &&
    sendDataToGameWithKeyCount === last.sendDataToGameWithKeyCount &&
    onGameDataWithKeyCount === last.onGameDataWithKeyCount &&
    bigCount === last.bigDataToGameCount &&
    bigSuccess === last.bigDataToGameSuccessCount;
  if (unchanged && !force) return null;
  s.lastDataCount = {
    sendDataToGameCount,
    sendDataToGameWithKeyCount,
    sendDataToGameSuccessCount,
    onGameDataCount,
    onGameDataWithKeyCount,
    bigDataToGameCount: bigCount,
    bigDataToGameSuccessCount: bigSuccess,
  };
  return (
    `sdtg:${sendDataToGameCount},` +
    `sdtgkey:${sendDataToGameWithKeyCount},` +
    `sdtgs:${sendDataToGameSuccessCount},` +
    `ogd:${onGameDataCount},` +
    `ogdkey:${onGameDataWithKeyCount},` +
    `sdtgbig:${bigCount},` +
    `sdtgbigs:${bigSuccess}`
  );
}

export function formatFeReportLog(reportText) {
  return `${FE_REPORT_LOG_PREFIX}${reportText}`;
}
