import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOUD, PAY_TYPE } from "../src/constants.mjs";
import {
  CloudApiError,
  CloudClient,
  CloudSelectionError,
  buildStartGameBody,
  checkQueueType,
  describeCloudCode,
  formatWaitSeconds,
  getCardDescribe,
  hasExperienceCard,
  hasTimeCard,
  mapPayTypeForStart,
  normalizeRegions,
  selectPayType,
} from "../src/cloud.mjs";
import {
  createAbortError,
  deviceNumFromDeviceId,
  isAbortError,
  maskSecret,
  randomHex,
  sleep,
  uuidV7,
} from "../src/util.mjs";

function jsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
  };
}

test("uuidV7 encodes the timestamp and version/variant bits", () => {
  const now = 1700000000000;
  const id = uuidV7(now);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const hex = id.replace(/-/g, "");
  assert.equal(hex.slice(0, 12), now.toString(16).padStart(12, "0"));
  const set = new Set();
  for (let i = 0; i < 200; i++) set.add(uuidV7());
  assert.equal(set.size, 200);
});

test("randomHex, deviceNumFromDeviceId, maskSecret and abort helpers", () => {
  assert.match(randomHex(8), /^[0-9a-f]{16}$/);
  assert.equal(deviceNumFromDeviceId("ABCDEF01-2345-6789-ABCD-EF0123456789"), "abcdef0123456789abcdef0123456789");
  assert.match(deviceNumFromDeviceId("nope"), /^[0-9a-f]{32}$/);
  assert.equal(maskSecret("abcdefghij"), "abc***hij");
  assert.equal(maskSecret("12345678"), "********");
  assert.equal(maskSecret(""), "");
  const abort = createAbortError();
  assert.equal(abort.name, "AbortError");
  assert.equal(isAbortError(abort), true);
  assert.equal(isAbortError(new Error("x aborted y")), true);
  assert.equal(isAbortError(new Error("other")), false);
  assert.equal(isAbortError(null), false);
});

test("sleep resolves after delay and rejects on abort", async () => {
  await sleep(5);
  const controller = new AbortController();
  const pending = sleep(5000, controller.signal);
  controller.abort();
  await assert.rejects(pending, (err) => isAbortError(err));
  await assert.rejects(sleep(5000, controller.signal), (err) => isAbortError(err));
});

test("wallet card helpers and getCardDescribe", () => {
  assert.equal(hasTimeCard(null), false);
  assert.equal(hasTimeCard({ timeCardInfo: { day: 0, hour: 0, minute: 0, second: 0 } }), false);
  assert.equal(hasTimeCard({ timeCardInfo: { day: 0, hour: 0, minute: 0, second: 1 } }), true);
  assert.equal(hasExperienceCard({ experienceCardInfo: { day: 1, hour: 0, minute: 0, second: 0 } }), true);

  assert.equal(getCardDescribe({}), null);
  assert.deepEqual(
    getCardDescribe({ timeCardInfo: { day: 0, hour: 0, minute: 5, second: 0 } }),
    { name: "畅玩卡", day: "< 1", hour: 0, payType: PAY_TYPE.Card },
  );
  assert.deepEqual(
    getCardDescribe({ timeCardInfo: { day: 2, hour: 3, minute: 0, second: 0 } }),
    { name: "畅玩卡", day: 2, hour: 0, payType: PAY_TYPE.Card },
  );
  assert.deepEqual(
    getCardDescribe({ experienceCardInfo: { day: 0, hour: 0, minute: 10, second: 0 } }),
    { name: "体验卡", day: 0, hour: "<1", payType: PAY_TYPE.Experience },
  );
  assert.deepEqual(
    getCardDescribe({
      experienceCardInfo: { day: 1, hour: 2, minute: 0, second: 0 },
      timeCardInfo: { day: 5, hour: 0, minute: 0, second: 0 },
    }),
    { name: "体验卡", day: 1, hour: 2, payType: PAY_TYPE.Experience },
  );
});

test("checkQueueType validates wallet state and converts free to pay", () => {
  assert.throws(
    () => checkQueueType({}, PAY_TYPE.Free),
    (err) => err instanceof CloudSelectionError && /没有可用的免费\/付费时长/.test(err.message),
  );
  assert.throws(
    () => checkQueueType({ freeTimeInfo: { leftSeconds: 10 }, payTimeInfo: { leftSeconds: -1 } }, PAY_TYPE.Pay),
    (err) => err instanceof CloudSelectionError && /payTimeInfo\.leftSeconds < 0/.test(err.message),
  );
  assert.equal(checkQueueType({ freeTimeInfo: { leftSeconds: 10 } }, PAY_TYPE.Free), PAY_TYPE.Free);
  assert.equal(
    checkQueueType({ freeTimeInfo: { leftSeconds: 0 }, payTimeInfo: { leftSeconds: 10 } }, PAY_TYPE.Free),
    PAY_TYPE.Pay,
  );
  assert.throws(
    () =>
      checkQueueType(
        { timeCardInfo: { day: 1 }, freeTimeInfo: { leftSeconds: 0 }, payTimeInfo: { leftSeconds: 0 } },
        PAY_TYPE.Free,
      ),
    /免费时长已用尽/,
  );
  assert.equal(
    checkQueueType({ timeCardInfo: { day: 1 }, freeTimeInfo: { leftSeconds: 0 } }, PAY_TYPE.Card),
    PAY_TYPE.Card,
  );
  assert.equal(checkQueueType({ payTimeInfo: { leftSeconds: 20 } }, PAY_TYPE.Pay), PAY_TYPE.Pay);
});

test("selectPayType auto prefers cards, then free, then pay", () => {
  const empty = {};
  assert.throws(() => selectPayType(empty), CloudSelectionError);

  assert.equal(selectPayType({ freeTimeInfo: { leftSeconds: 100 } }), PAY_TYPE.Free);
  assert.equal(
    selectPayType({ freeTimeInfo: { leftSeconds: 0 }, payTimeInfo: { leftSeconds: 100 } }),
    PAY_TYPE.Pay,
  );
  assert.equal(selectPayType({ timeCardInfo: { day: 1 } }), PAY_TYPE.Card);
  assert.equal(selectPayType({ experienceCardInfo: { hour: 2 } }), PAY_TYPE.Experience);
  assert.equal(selectPayType({ freeTimeInfo: { leftSeconds: 100 } }, { override: "PAY" }), PAY_TYPE.Pay);
  assert.equal(selectPayType({}, { override: "pay" }), PAY_TYPE.Pay);
  assert.equal(selectPayType({ timeCardInfo: { day: 1 } }, { override: "card" }), PAY_TYPE.Card);
  assert.equal(selectPayType({ experienceCardInfo: { hour: 1 } }, { override: "experience" }), PAY_TYPE.Experience);
  assert.throws(() => selectPayType({}, { override: "card" }), /未检测到有效的畅玩卡/);
  assert.throws(() => selectPayType({}, { override: "experience" }), /未检测到有效的体验卡/);
  assert.throws(
    () => selectPayType({ payTimeInfo: { leftSeconds: -5 } }, { override: "pay" }),
    /付费时长数据异常/,
  );
  assert.throws(() => selectPayType({}, { override: "bogus" }), /unknown pay-type: bogus/);
});

test("mapPayTypeForStart only sends 1 or 2", () => {
  assert.equal(mapPayTypeForStart(PAY_TYPE.Free), PAY_TYPE.Free);
  assert.equal(mapPayTypeForStart(PAY_TYPE.Pay), PAY_TYPE.Pay);
  assert.equal(mapPayTypeForStart(PAY_TYPE.Card), PAY_TYPE.Pay);
  assert.equal(mapPayTypeForStart(PAY_TYPE.Experience), PAY_TYPE.Pay);
  assert.equal(mapPayTypeForStart(0), PAY_TYPE.Pay);
});

test("buildStartGameBody maps payType and defaults containers", () => {
  assert.deepEqual(
    buildStartGameBody({ nodeList: [{ nodeId: 1 }], resourceData: { wlResourceData: {} }, payType: 3 }),
    { nodeList: [{ nodeId: 1 }], resourceData: { wlResourceData: {} }, payType: 2 },
  );
  assert.deepEqual(buildStartGameBody({ payType: 1 }), { nodeList: [], resourceData: {}, payType: 1 });
});

test("normalizeRegions maps fields and sorts by ping then state", () => {
  const regions = normalizeRegions([
    { regionName: "A", regionState: 1, regionDelay: 50, recommend: true, nodeList: [{ nodeId: "a" }], slowWaiting: 1, fastWaiting: 2 },
    { regionName: "B", regionState: 0, regionDelay: 80, recommend: false, nodeList: [{ nodeId: "b" }] },
    { regionName: "C", regionState: 1, regionDelay: 30, recommend: false, nodeList: [{ nodeId: "c" }] },
    { regionName: "D", regionState: 0, regionDelay: 30, recommend: false, nodeList: [{ nodeId: "d" }] },
  ]);
  assert.deepEqual(
    regions.map((r) => r.name),
    ["D", "C", "A", "B"],
  );
  assert.deepEqual(regions.find((r) => r.name === "A"), {
    nodeId: "A",
    name: "A",
    state: 1,
    recommend: true,
    ping: 50,
    nodeList: [{ nodeId: "a" }],
    slowWaiting: 1,
    fastWaiting: 2,
  });
  assert.deepEqual(normalizeRegions(null), []);
});

test("formatWaitSeconds and describeCloudCode", () => {
  assert.equal(formatWaitSeconds(20), "约 20 秒");
  assert.equal(formatWaitSeconds(30), "约 1 分钟");
  assert.equal(formatWaitSeconds(60), "约 1 分钟");
  assert.equal(formatWaitSeconds(90), "约 1.5 分钟");
  assert.equal(formatWaitSeconds(0), "约 1 分钟");
  assert.equal(formatWaitSeconds("abc"), "约 1 分钟");
  assert.equal(describeCloudCode(1712), "Queuing");
  assert.equal(describeCloudCode(317), "tokenExpired");
  assert.equal(describeCloudCode(999), "unknown(999)");
});

test("CloudClient.login sends the expected payload and stores the app token", async () => {
  const calls = [];
  const client = new CloudClient({
    deviceId: "device-1",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith(CLOUD.endpoints.login)) {
        return jsonResponse({ code: 0, data: { token: "app-token", userId: "u1" } });
      }
      return jsonResponse({ code: 0, data: { freeTimeInfo: { leftSeconds: 5 } } });
    },
  });
  await assert.rejects(client.login({}), /requires sdkLogin\.token and sdkLogin\.cuid/);
  await assert.rejects(client.login({ token: "t" }), /requires sdkLogin\.token and sdkLogin\.cuid/);

  const loginInfo = await client.login({ token: "sdk-token", cuid: "cuid-1", username: "name" });
  assert.equal(loginInfo.token, "app-token");
  assert.equal(client.token, "app-token");
  assert.equal(calls[0].url, `${CLOUD.baseUrl}${CLOUD.endpoints.login}`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-os"], "web");
  assert.match(calls[0].init.headers["x-b3-traceid"], /^[0-9a-f]{32}$/);
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(calls[0].init.headers["x-token"], undefined);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    loginType: 1,
    userId: "cuid-1",
    userName: "name",
    token: "sdk-token",
    deviceId: "device-1",
    platform: CLOUD.platform,
    appVersion: CLOUD.appVersion,
  });

  const wallet = await client.walletInfo();
  assert.equal(wallet.freeTimeInfo.leftSeconds, 5);
  assert.equal(calls[1].init.method, "GET");
  assert.equal(calls[1].init.headers["x-token"], "app-token");
  assert.equal(calls[1].init.headers["Content-Type"], undefined);
  assert.equal(calls[1].init.body, undefined);
  assert.equal(calls[1].url, `${CLOUD.baseUrl}${CLOUD.endpoints.walletInfo}`);
});

test("CloudClient.setRegionSelectModel, getRegionToScore and cancelQueue", async () => {
  const calls = [];
  const client = new CloudClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith(CLOUD.endpoints.regionToScore) && init.body === "[]") {
        return jsonResponse({ code: 0, data: [] });
      }
      return jsonResponse({ code: 0, data: [{ regionName: "R" }] });
    },
  });
  client.token = "tok";

  await client.setRegionSelectModel(1);
  assert.equal(
    calls[0].url,
    `${CLOUD.baseUrl}${CLOUD.endpoints.setRegionSelectModel}?selectModel=1`,
  );
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[0].init.headers["x-token"], "tok");

  const scores = await client.getRegionToScore([{ nodeId: "n1", delay: 33 }]);
  assert.deepEqual(scores, [{ regionName: "R" }]);
  assert.equal(calls[1].url, `${CLOUD.baseUrl}${CLOUD.endpoints.regionToScore}`);
  assert.deepEqual(JSON.parse(calls[1].init.body), [{ nodeId: "n1", delay: 33 }]);
  assert.deepEqual(await client.getRegionToScore(), []);
  assert.deepEqual(JSON.parse(calls[2].init.body), []);

  const cancelled = await client.cancelQueue();
  assert.equal(cancelled.code, 0);
  assert.equal(calls[3].url, `${CLOUD.baseUrl}${CLOUD.endpoints.cancelQueue}`);
  assert.equal(calls[3].init.method, "GET");
});

test("CloudClient.startGame and queueInfo accept the queuing code", async () => {
  const calls = [];
  const client = new CloudClient({
    token: "tok",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith(CLOUD.endpoints.commonStartGame)) {
        return jsonResponse({ code: CLOUD.codes.queuing, data: { waitingTime: 42 } });
      }
      return jsonResponse({ code: CLOUD.codes.queuing, data: { waitingTime: 10 } });
    },
  });
  const start = await client.startGame({
    nodeList: [{ nodeId: 1 }],
    resourceData: { wlResourceData: { bitRate: 8000 } },
    payType: PAY_TYPE.Card,
  });
  assert.equal(start.code, 1712);
  assert.equal(start.data.waitingTime, 42);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    nodeList: [{ nodeId: 1 }],
    resourceData: { wlResourceData: { bitRate: 8000 } },
    payType: 2,
  });
  const queue = await client.queueInfo();
  assert.equal(queue.code, 1712);
  assert.equal(calls[1].url, `${CLOUD.baseUrl}${CLOUD.endpoints.commonQueueInfo}`);
});

test("CloudClient.request surfaces API and HTTP errors", async () => {
  const expired = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 317, msg: "token expired" }),
  });
  await assert.rejects(expired.walletInfo(), (err) => {
    assert.ok(err instanceof CloudApiError);
    assert.equal(err.code, 317);
    assert.match(err.message, /tokenExpired/);
    assert.match(err.message, /token expired/);
    return true;
  });

  const html = new CloudClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("not json");
      },
    }),
  });
  await assert.rejects(html.walletInfo(), /Cloud HTTP 200/);

  const http500 = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 0, data: {} }, 500),
  });
  await assert.rejects(http500.walletInfo(), /Cloud HTTP 500/);

  const malformed = new CloudClient({
    fetchImpl: async () => jsonResponse({ nope: true }),
  });
  await assert.rejects(malformed.walletInfo(), /Cloud HTTP 200/);
});

test("CloudClient.request keeps a bounded response snippet on HTTP errors", async () => {
  const plain = new CloudClient({
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      text: async () => `  {"msg":"bad bizData"}\n ${"x".repeat(600)}`,
    }),
  });
  await assert.rejects(plain.walletInfo(), (err) => {
    assert.match(err.message, /Cloud HTTP 400: \/Message\/WalletInfo body: /);
    assert.match(err.message, /bad bizData/);
    assert.ok(err.message.length < 420);
    return true;
  });

  const api = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 400, msg: "invalid param" }, 400),
  });
  await assert.rejects(api.walletInfo(), (err) => {
    assert.ok(err instanceof CloudApiError);
    assert.equal(err.httpStatus, 400);
    assert.match(err.message, /invalid param/);
    assert.match(err.message, /\(HTTP 400\)/);
    return true;
  });
});

test("CloudClient.request enforces its timeout and external abort signal", async () => {
  const slowFetch = (url, init) =>
    new Promise((resolve, reject) => {
      const fail = () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      };
      if (init.signal.aborted) {
        fail();
        return;
      }
      init.signal.addEventListener("abort", fail);
    });
  const client = new CloudClient({ fetchImpl: slowFetch, timeoutMs: 15 });
  await assert.rejects(client.walletInfo(), /Cloud request timeout after 15ms/);

  const controller = new AbortController();
  const aborting = new CloudClient({ fetchImpl: slowFetch, timeoutMs: 5000 });
  const pending = aborting.request("GET", "/x", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (err) => isAbortError(err) && err.name === "AbortError");

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    aborting.request("GET", "/x", { signal: preAborted.signal }),
    (err) => err.name === "AbortError",
  );
});

test("CloudClient.waitForDispatch polls queuing responses then returns dispatch", async () => {
  let poll = 0;
  const sleeps = [];
  const queueSeen = [];
  const client = new CloudClient({
    fetchImpl: async () => {
      poll += 1;
      if (poll === 1) return jsonResponse({ code: 1712, data: { waitingTime: 120 } });
      if (poll === 2) return jsonResponse({ code: 1712, data: {} });
      return jsonResponse({
        code: 0,
        data: {
          dispatchResult: { dispatchMsg: "{}" },
          providerType: 1,
          waitingTime: 0,
          extra: true,
        },
      });
    },
  });
  const result = await client.waitForDispatch({
    pollMs: 1234,
    onQueue: (info) => queueSeen.push(info.waitingTime),
    sleepImpl: async (ms, signal) => {
      assert.equal(signal, null);
      sleeps.push(ms);
    },
  });
  assert.equal(poll, 3);
  assert.deepEqual(sleeps, [1234, 1234]);
  assert.deepEqual(queueSeen, [120, null]);
  assert.deepEqual(result.dispatchResult, { dispatchMsg: "{}" });
  assert.equal(result.providerType, 1);
  assert.equal(result.waitingTime, 0);
  assert.equal(result.raw.extra, true);
});

test("CloudClient.waitForDispatch uses the default poll interval and maps errors", async () => {
  const sleeps = [];
  const client = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 1712, data: { waitingTime: 5 } }),
  });
  const controller = new AbortController();
  const pending = client.waitForDispatch({
    signal: controller.signal,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
      controller.abort();
    },
  });
  await assert.rejects(pending, (err) => err.name === "AbortError");
  assert.deepEqual(sleeps, [CLOUD.queuePollMs]);

  const failing = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 304, msg: "not open" }),
  });
  await assert.rejects(
    failing.waitForDispatch({ sleepImpl: async () => {} }),
    (err) => err instanceof CloudApiError && err.code === 304 && /serverNotOpen/.test(err.message),
  );

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    client.waitForDispatch({ signal: preAborted.signal, sleepImpl: async () => {} }),
    (err) => err.name === "AbortError",
  );
});

test("CloudClient.waitForDispatch aborts a real sleep promptly", async () => {
  const client = new CloudClient({
    fetchImpl: async () => jsonResponse({ code: 1712, data: { waitingTime: 5 } }),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10);
  try {
    await assert.rejects(
      client.waitForDispatch({ pollMs: 10000, signal: controller.signal }),
      (err) => err.name === "AbortError",
    );
  } finally {
    clearTimeout(timer);
  }
});
