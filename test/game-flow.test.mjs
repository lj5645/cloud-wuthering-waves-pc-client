import test from "node:test";
import assert from "node:assert/strict";

import {
  CLOUD,
  CODEC_TYPE,
  PAY_TYPE,
  PAY_TYPE_LABELS,
  WELINK,
} from "../src/constants.mjs";
import {
  PAY_TYPE_OVERRIDES,
  createCloudClient,
  extractDispatchInfo,
  normalizeGameOptions,
  prepareGame,
  publicStartSummary,
  regionScoreList,
  regionSelectModelLabel,
  resolveRegionSelectModel,
  startAndWait,
  summarizeWallet,
} from "../src/game-flow.mjs";

const SDK_DATA = {
  auth: "auth-secret",
  packedData: "packed-secret",
  verify: "verify-secret",
  gsVer: "5.1.0",
  gsPort: "14441",
  gsIp: "203.0.113.9",
  userId: "u-1",
  gsmToken: "t-1",
  playerId: "p-1",
  playerRole: "r-1",
  codecType: 18,
};

const WALLET_FREE = {
  freeTimeInfo: { leftSeconds: 3600 },
  payTimeInfo: { leftSeconds: 0 },
};

const REGION_RESPONSE = {
  multiVendorNodeList: [
    {
      regionName: "A",
      regionState: 1,
      recommend: 1,
      regionDelay: 50,
      nodeList: [{ nodeId: "n1" }],
      slowWaiting: 0,
      fastWaiting: 0,
    },
    {
      regionName: "B",
      regionState: 0,
      recommend: 0,
      regionDelay: 30,
      nodeList: [{ nodeId: "n2" }],
      slowWaiting: 0,
      fastWaiting: 0,
    },
  ],
};

function makeSpeedResult() {
  return {
    nodeResult: [{ nodeId: "n1", pingResult: "20" }],
    failedCount: 0,
    lines: [{}],
    configHost: "cfg.example",
  };
}

function makeFakeCloud({ wallet = WALLET_FREE, startImpl, waitImpl, appLoginInfo } = {}) {
  const calls = {
    login: [],
    walletInfo: 0,
    setRegionSelectModel: [],
    getRegionToScore: [],
    startGame: [],
    waitForDispatch: [],
    cancelQueue: 0,
  };
  const cloud = {
    ...(appLoginInfo !== undefined ? { appLoginInfo: { ...appLoginInfo } } : {}),
    async login(sdkLogin) {
      calls.login.push(sdkLogin);
    },
    async walletInfo() {
      calls.walletInfo += 1;
      return wallet;
    },
    async setRegionSelectModel(model) {
      calls.setRegionSelectModel.push(model);
    },
    async getRegionToScore(body) {
      calls.getRegionToScore.push(body);
      return REGION_RESPONSE;
    },
    async startGame(payload) {
      calls.startGame.push(payload);
      if (startImpl) return startImpl(payload);
      return {
        code: 0,
        data: {
          providerType: 1,
          dispatchResult: { dispatchMsg: JSON.stringify(SDK_DATA) },
        },
      };
    },
    async waitForDispatch(options) {
      calls.waitForDispatch.push(options);
      if (waitImpl) return waitImpl(options);
      return { providerType: 1, dispatchResult: { dispatchMsg: SDK_DATA } };
    },
    async cancelQueue() {
      calls.cancelQueue += 1;
    },
  };
  return { cloud, calls };
}

async function prepareForStart(overrides = {}) {
  const fake = makeFakeCloud(overrides);
  const prepared = await prepareGame({
    session: { deviceId: "d1", sdkLogin: { token: "tok", cuid: "cuid" } },
    options: {
      width: 1280,
      height: 720,
      fps: 30,
      bitrateGear: 1,
      payType: "auto",
      regionModel: 2,
      queuePollMs: 500,
      ...(overrides.options || {}),
    },
    log: () => {},
    onProgress: () => {},
    createCloudClientImpl: async () => fake.cloud,
    measureSpeedImpl: async () => makeSpeedResult(),
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
  });
  return { prepared, ...fake };
}

test("normalizeGameOptions applies defaults and validates ranges", () => {
  assert.deepEqual(normalizeGameOptions(), {
    width: WELINK.launch.width,
    height: WELINK.launch.height,
    fps: WELINK.launch.fps,
    dpi: WELINK.launch.dpi,
    codecType: CODEC_TYPE.H264,
    bitrateGear: WELINK.launch.defaultBitRateGear,
    payType: "auto",
    regionModel: null,
    syncRegionModel: true,
    queuePollMs: CLOUD.queuePollMs,
  });

  const parsed = normalizeGameOptions({
    width: "1280",
    height: "720",
    fps: "30",
    dpi: "120",
    codecType: "18",
    bitrateGear: "1",
    bitrate: "8000.4",
    payType: "FREE",
    regionModel: "0",
    syncRegionModel: false,
    queuePollMs: "500",
  });
  assert.equal(parsed.width, 1280);
  assert.equal(parsed.height, 720);
  assert.equal(parsed.fps, 30);
  assert.equal(parsed.dpi, 120);
  assert.equal(parsed.codecType, 18);
  assert.equal(parsed.bitrateGear, 1);
  assert.equal(parsed.bitrate, 8000);
  assert.equal(parsed.payType, "free");
  assert.equal(parsed.regionModel, 0);
  assert.equal(parsed.syncRegionModel, false);
  assert.equal(parsed.queuePollMs, 500);
  assert.equal(normalizeGameOptions({ setRegionModel: false }).syncRegionModel, false);
  assert.equal(normalizeGameOptions({ regionModel: "auto" }).regionModel, null);
  assert.equal(normalizeGameOptions({ regionModel: "" }).regionModel, null);
  assert.equal(normalizeGameOptions({ regionModel: null }).regionModel, null);
  assert.equal(normalizeGameOptions({ bitrate: "" }).bitrate, undefined);
  assert.deepEqual(normalizeGameOptions({ bitrateRange: "10000-100000" }).bitrateRange, {
    min: 10000,
    max: 100000,
  });
  assert.deepEqual(
    normalizeGameOptions({ bitrateRange: { min: "10000", max: "100000" } }).bitrateRange,
    { min: 10000, max: 100000 },
  );
  assert.deepEqual(normalizeGameOptions({ bitrateRange: "dynamic" }).bitrateRange, {
    min: 10000,
    max: 100000,
  });
  assert.equal(normalizeGameOptions({ bitrateRange: "official" }).bitrateRange, undefined);
  assert.equal(normalizeGameOptions({ bitrateRange: "auto" }).bitrateRange, undefined);
  assert.equal(normalizeGameOptions({ bitrateRange: "" }).bitrateRange, undefined);

  const invalid = [
    [{ width: 100 }, /invalid width/],
    [{ width: 7681 }, /invalid width/],
    [{ width: 1920.5 }, /invalid width/],
    [{ height: 100 }, /invalid height/],
    [{ height: 5000 }, /invalid height/],
    [{ fps: 0 }, /invalid fps/],
    [{ fps: 300 }, /invalid fps/],
    [{ dpi: 0 }, /invalid dpi/],
    [{ dpi: 1001 }, /invalid dpi/],
    [{ codecType: CODEC_TYPE.H265 }, /only H264/],
    [{ codecType: "abc" }, /invalid codecType/],
    [{ bitrateGear: 3 }, /invalid bitrateGear/],
    [{ bitrate: -1 }, /invalid bitrate/],
    [{ bitrate: "abc" }, /invalid bitrate/],
    [{ bitrateRange: { min: 500, max: 100000 } }, /invalid bitrateRange/],
    [{ bitrateRange: { min: 10000, max: 100001 } }, /invalid bitrateRange/],
    [{ bitrateRange: { min: 100000, max: 10000 } }, /invalid bitrateRange/],
    [{ bitrateRange: "10000-10000" }, /invalid bitrateRange/],
    [{ bitrateRange: "abc" }, /invalid bitrateRange/],
    [{ payType: "gold" }, /unknown payType/],
    [{ regionModel: 3 }, /invalid regionModel/],
    [{ queuePollMs: 50 }, /invalid queuePollMs/],
  ];
  for (const [input, pattern] of invalid) {
    assert.throws(() => normalizeGameOptions(input), pattern, JSON.stringify(input));
  }
  assert.deepEqual(PAY_TYPE_OVERRIDES, ["auto", "free", "pay", "card", "experience"]);
  assert.equal(regionSelectModelLabel(0), "默认");
  assert.equal(regionSelectModelLabel(1), "游戏体验优先（低延迟）");
  assert.equal(regionSelectModelLabel(2), "排队速度优先（快速进入）");
  assert.deepEqual(normalizeGameOptions(null), normalizeGameOptions());
});

test("resolveRegionSelectModel follows the official account preference", async () => {
  const posts = [];
  const cloud = {
    appLoginInfo: { regionSelectModel: 2 },
    async setRegionSelectModel(model) {
      posts.push(model);
    },
  };

  assert.deepEqual(await resolveRegionSelectModel(cloud), {
    regionModel: 2,
    source: "account",
    stored: 2,
    synced: false,
  });
  assert.deepEqual(posts, []);

  assert.deepEqual(await resolveRegionSelectModel(cloud, { regionModel: 1 }), {
    regionModel: 1,
    source: "override",
    stored: 2,
    synced: true,
  });
  assert.deepEqual(posts, [1]);
  assert.equal(cloud.appLoginInfo.regionSelectModel, 1);
  assert.deepEqual(await resolveRegionSelectModel(cloud, { regionModel: 1 }), {
    regionModel: 1,
    source: "override",
    stored: 1,
    synced: false,
  });
  assert.deepEqual(posts, [1]);

  const freshPosts = [];
  const fresh = {
    appLoginInfo: {},
    async setRegionSelectModel(model) {
      freshPosts.push(model);
    },
  };
  assert.deepEqual(await resolveRegionSelectModel(fresh), {
    regionModel: 1,
    source: "default",
    stored: null,
    synced: true,
  });
  assert.deepEqual(freshPosts, [1]);
  assert.equal(fresh.appLoginInfo.regionSelectModel, 1);
  assert.deepEqual(await resolveRegionSelectModel(fresh), {
    regionModel: 1,
    source: "account",
    stored: 1,
    synced: false,
  });
  assert.deepEqual(freshPosts, [1]);

  const invalidStored = { appLoginInfo: { regionSelectModel: 0 }, async setRegionSelectModel() {} };
  assert.deepEqual(await resolveRegionSelectModel(invalidStored), {
    regionModel: 1,
    source: "default",
    stored: null,
    synced: true,
  });

  let offlinePosts = 0;
  const offline = {
    appLoginInfo: {},
    async setRegionSelectModel() {
      offlinePosts += 1;
    },
  };
  assert.deepEqual(await resolveRegionSelectModel(offline, { syncRegionModel: false }), {
    regionModel: 1,
    source: "default",
    stored: null,
    synced: false,
  });
  assert.equal(offlinePosts, 0);
  await assert.rejects(() => resolveRegionSelectModel(offline, { regionModel: 3 }), /invalid regionModel/);
});

test("prepareGame reuses the account's stored region preference without posting", async () => {
  const fake = makeFakeCloud({ appLoginInfo: { regionSelectModel: 2 } });
  const prepared = await prepareGame({
    session: { deviceId: "d1", sdkLogin: { token: "tok", cuid: "cuid" } },
    options: {},
    log: () => {},
    createCloudClientImpl: async () => fake.cloud,
    measureSpeedImpl: async () => makeSpeedResult(),
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
  });
  assert.deepEqual(fake.calls.setRegionSelectModel, []);
  assert.equal(prepared.regionModel, 2);
  assert.equal(prepared.regionSource, "account");
  assert.equal(prepared.options.regionModel, null);
  assert.equal(publicStartSummary(prepared, { queued: false, startCode: 0, sdkData: SDK_DATA, gs: {} }).settings.regionModel, 2);
});

test("summarizeWallet reports time, cards, auto pay type and auto errors", () => {
  const free = summarizeWallet(WALLET_FREE);
  assert.equal(free.freeSeconds, 3600);
  assert.equal(free.paySeconds, 0);
  assert.equal(free.card, null);
  assert.equal(free.timeCard, false);
  assert.equal(free.experienceCard, false);
  assert.equal(free.autoPayType, PAY_TYPE.Free);
  assert.equal(free.autoPayTypeLabel, PAY_TYPE_LABELS[PAY_TYPE.Free]);
  assert.equal(free.autoError, null);

  const payOnly = summarizeWallet({
    freeTimeInfo: { leftSeconds: 0 },
    payTimeInfo: { leftSeconds: 600 },
  });
  assert.equal(payOnly.autoPayType, PAY_TYPE.Pay);
  assert.equal(payOnly.autoPayTypeLabel, PAY_TYPE_LABELS[PAY_TYPE.Pay]);
  assert.equal(payOnly.autoError, null);

  const card = summarizeWallet({
    timeCardInfo: { day: 0, hour: 5, minute: 0, second: 0 },
  });
  assert.equal(card.timeCard, true);
  assert.equal(card.card.name, "畅玩卡");
  assert.equal(card.card.day, "< 1");
  assert.equal(card.autoPayType, PAY_TYPE.Card);
  assert.equal(card.autoError, null);

  const exp = summarizeWallet({
    experienceCardInfo: { day: 0, hour: 2, minute: 0, second: 0 },
  });
  assert.equal(exp.experienceCard, true);
  assert.equal(exp.card.name, "体验卡");
  assert.equal(exp.card.hour, 2);
  assert.equal(exp.autoPayType, PAY_TYPE.Experience);

  const empty = summarizeWallet({});
  assert.equal(empty.card, null);
  assert.equal(empty.autoPayType, null);
  assert.equal(empty.autoPayTypeLabel, null);
  assert.match(empty.autoError, /没有可用/);
});

test("regionScoreList accepts arrays and common wrapper keys", () => {
  assert.deepEqual(regionScoreList([{ a: 1 }]), [{ a: 1 }]);
  assert.deepEqual(regionScoreList({ multiVendorNodeList: ["m"] }), ["m"]);
  assert.deepEqual(regionScoreList({ list: ["l"] }), ["l"]);
  assert.deepEqual(regionScoreList({ regionList: ["r"] }), ["r"]);
  assert.deepEqual(regionScoreList({ data: ["d"] }), ["d"]);
  assert.deepEqual(regionScoreList({}), []);
  assert.deepEqual(regionScoreList(null), []);
});

test("extractDispatchInfo handles dispatchResult shapes and provider checks", () => {
  const direct = extractDispatchInfo({
    providerType: 1,
    dispatchResult: { dispatchMsg: JSON.stringify(SDK_DATA) },
  });
  assert.equal(direct.providerType, 1);
  assert.deepEqual(direct.sdkData, SDK_DATA);

  const stringResult = extractDispatchInfo({
    providerType: "1",
    dispatchResult: JSON.stringify({ dispatchMsg: SDK_DATA }),
  });
  assert.equal(stringResult.providerType, 1);
  assert.deepEqual(stringResult.sdkData, SDK_DATA);

  const rawData = extractDispatchInfo({
    raw: {
      providerType: 1,
      data: { dispatchResult: JSON.stringify({ sdkData: SDK_DATA }) },
    },
  });
  assert.equal(rawData.providerType, 1);
  assert.deepEqual(rawData.sdkData, SDK_DATA);

  const noProvider = extractDispatchInfo({ dispatchResult: { dispatchMsg: SDK_DATA } });
  assert.equal(noProvider.providerType, null);

  const doubleEncoded = extractDispatchInfo({
    dispatchResult: { dispatchMsg: JSON.stringify(JSON.stringify(SDK_DATA)) },
  });
  assert.deepEqual(doubleEncoded.sdkData, SDK_DATA);

  assert.throws(
    () =>
      extractDispatchInfo({
        providerType: 2,
        dispatchResult: { dispatchMsg: SDK_DATA },
      }),
    /providerType=2/,
  );
  const anyProvider = extractDispatchInfo(
    { providerType: 2, dispatchResult: { dispatchMsg: SDK_DATA } },
    { allowAnyProvider: true },
  );
  assert.equal(anyProvider.providerType, 2);
  assert.deepEqual(anyProvider.sdkData, SDK_DATA);

  assert.throws(() => extractDispatchInfo({}), /dispatchResult 缺失/);
  assert.throws(
    () => extractDispatchInfo({ dispatchResult: "not-json" }),
    /不是有效 JSON/,
  );
  assert.throws(
    () => extractDispatchInfo({ dispatchResult: { dispatchMsg: { auth: "a" } } }),
    /INIT_PARAM_NOT_EXIST: dispatchMsg missing packedData, verify/,
  );
});

test("createCloudClient logs in and requires sdkLogin", async () => {
  let receivedSession = null;
  let loginArg = null;
  const cloud = {
    async login(arg) {
      loginArg = arg;
    },
  };
  const session = { deviceId: "d1", sdkLogin: { token: "t", cuid: "c" } };
  const client = await createCloudClient(session, {
    createCloudClientImpl: async (arg) => {
      receivedSession = arg;
      return cloud;
    },
  });
  assert.equal(client, cloud);
  assert.equal(receivedSession, session);
  assert.deepEqual(loginArg, session.sdkLogin);
  await assert.rejects(
    createCloudClient({}, { createCloudClientImpl: async () => cloud }),
    /未登录/,
  );
});

test("prepareGame runs wallet, region sync, speed and score steps", async () => {
  const fake = makeFakeCloud();
  const progress = [];
  const logs = [];
  let receivedSession = null;
  const session = { deviceId: "d1", sdkLogin: { token: "tok", cuid: "cuid" } };
  const prepared = await prepareGame({
    session,
    options: {
      width: 1280,
      height: 720,
      fps: 30,
      bitrateGear: 1,
      payType: "auto",
      regionModel: 2,
      queuePollMs: 500,
    },
    log: (line) => logs.push(line),
    onProgress: (event) => progress.push(event),
    createCloudClientImpl: async (arg) => {
      receivedSession = arg;
      return fake.cloud;
    },
    measureSpeedImpl: async (opts) => {
      assert.equal(opts.fetchImpl, undefined);
      return makeSpeedResult();
    },
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
  });

  assert.equal(receivedSession, session);
  assert.deepEqual(fake.calls.login, [session.sdkLogin]);
  assert.equal(fake.calls.walletInfo, 1);
  assert.deepEqual(fake.calls.setRegionSelectModel, [2]);
  assert.deepEqual(fake.calls.getRegionToScore, [[{ nodeId: "n1", delay: 20 }]]);
  assert.equal(fake.calls.startGame.length, 0);

  const phases = progress.map((event) => event.phase);
  assert.ok(phases.includes("login"));
  assert.ok(phases.includes("wallet"));
  assert.ok(phases.includes("region"));
  assert.ok(phases.includes("ping"));
  assert.ok(phases.includes("score"));
  const walletDone = progress.find((event) => event.phase === "wallet" && event.wallet);
  assert.equal(walletDone.payType, PAY_TYPE.Free);
  assert.equal(walletDone.payTypeLabel, PAY_TYPE_LABELS[PAY_TYPE.Free]);
  assert.equal(walletDone.wallet.freeSeconds, 3600);
  const scoreDone = progress.find((event) => event.phase === "score" && event.regions);
  assert.equal(scoreDone.regions.length, 2);
  assert.equal(scoreDone.regions[0].name, "B");
  assert.ok(logs.length > 0);
  assert.ok(logs.includes("[ping] 测速节点延迟：n1=20ms"));
  assert.ok(logs.includes("[score] 区服延迟排序：1.B 30ms 状态=0；2.A 50ms 状态=1 推荐"));

  assert.equal(prepared.options.width, 1280);
  assert.equal(prepared.options.height, 720);
  assert.equal(prepared.options.fps, 30);
  assert.equal(prepared.options.bitrateGear, 1);
  assert.equal(prepared.options.regionModel, 2);
  assert.equal(prepared.regionModel, 2);
  assert.equal(prepared.regionSource, "override");
  assert.equal(prepared.options.queuePollMs, 500);
  assert.equal(prepared.payType, PAY_TYPE.Free);
  assert.equal(prepared.payTypeLabel, PAY_TYPE_LABELS[PAY_TYPE.Free]);
  assert.equal(prepared.primaryRegion, "B");
  assert.equal(prepared.nodeCount, 2);
  assert.deepEqual(prepared.nodeList, [{ nodeId: "n2" }, { nodeId: "n1" }]);
  assert.deepEqual(
    prepared.regionSummary.map((region) => [region.name, region.nodeCount, region.ping]),
    [
      ["B", 1, 30],
      ["A", 1, 50],
    ],
  );
  assert.equal(prepared.launchParams.resolution, "1280x720");
  assert.equal(prepared.launchParams.fps, 30);
  assert.equal(prepared.launchParams.codecType, 18);
  assert.equal(typeof prepared.bizData, "string");
  assert.equal(typeof JSON.parse(prepared.bizData).clientVer, "string");
  assert.equal(prepared.resourceData.wlResourceData.resolution, prepared.launchParams.resolution);
  assert.equal(prepared.resourceData.wlResourceData.tenantKey, prepared.launchParams.tenantKey);
  assert.equal(prepared.resourceData.wlResourceData.bizData, prepared.bizData);
  assert.deepEqual(prepared.ping, {
    configHost: "cfg.example",
    failedCount: 0,
    lineCount: 1,
    nodeResult: [{ nodeId: "n1", pingResult: "20" }],
  });
});

test("prepareGame respects syncRegionModel=false and explicit payType", async () => {
  const fake = makeFakeCloud({
    wallet: { freeTimeInfo: { leftSeconds: 0 }, payTimeInfo: { leftSeconds: 900 } },
  });
  const prepared = await prepareGame({
    session: { deviceId: "d1", sdkLogin: { token: "t", cuid: "c" } },
    options: { syncRegionModel: false, payType: "pay" },
    createCloudClientImpl: async () => fake.cloud,
    measureSpeedImpl: async () => makeSpeedResult(),
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
  });
  assert.equal(fake.calls.setRegionSelectModel.length, 0);
  assert.equal(prepared.payType, PAY_TYPE.Pay);
  assert.equal(prepared.options.syncRegionModel, false);
  assert.equal(prepared.regionModel, 1);
  assert.equal(prepared.regionSource, "default");
});

test("prepareGame rejects empty wallet and pre-aborted signals before network", async () => {
  const empty = makeFakeCloud({ wallet: {} });
  await assert.rejects(
    prepareGame({
      session: { deviceId: "d1", sdkLogin: { token: "t", cuid: "c" } },
      options: {},
      createCloudClientImpl: async () => empty.cloud,
      measureSpeedImpl: async () => makeSpeedResult(),
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
    }),
    /没有可用/,
  );

  const controller = new AbortController();
  controller.abort();
  let cloudCreated = false;
  await assert.rejects(
    prepareGame({
      session: { deviceId: "d1", sdkLogin: { token: "t", cuid: "c" } },
      options: {},
      signal: controller.signal,
      createCloudClientImpl: async () => {
        cloudCreated = true;
        return empty.cloud;
      },
    }),
    (err) => err.name === "AbortError",
  );
  assert.equal(cloudCreated, false);
  await assert.rejects(
    prepareGame({ options: {} }),
    /未登录/,
  );
});

test("startAndWait submits CommonStartGame and returns GS details", async () => {
  const { prepared, calls } = await prepareForStart();
  const progress = [];
  const logs = [];
  let resolvedIpCall = null;
  const started = await startAndWait({
    prepared,
    log: (line) => logs.push(line),
    onProgress: (event) => progress.push(event),
    resolveGsIpImpl: async (sdkData, opts) => {
      resolvedIpCall = { sdkData, opts };
      return { ip: "10.1.2.3", source: "direct", isSingleLineModel: false };
    },
  });

  assert.equal(calls.startGame.length, 1);
  assert.equal(calls.startGame[0].nodeList, prepared.nodeList);
  assert.equal(calls.startGame[0].resourceData, prepared.resourceData);
  assert.equal(calls.startGame[0].payType, prepared.payType);
  assert.deepEqual(resolvedIpCall, { sdkData: SDK_DATA, opts: {} });
  assert.equal(started.queued, false);
  assert.equal(started.startCode, 0);
  assert.deepEqual(started.sdkData, SDK_DATA);
  assert.deepEqual(started.gs, {
    ip: "10.1.2.3",
    port: "14441",
    source: "direct",
    isSingleLineModel: false,
    gsIpList: [],
  });
  const dispatchProgress = progress.filter((event) => event.phase === "dispatch");
  assert.ok(
    dispatchProgress.some(
      (event) => /区服 B · 直连线路/.test(event.message) && !/10\.1\.2\.3|14441/.test(event.message),
    ),
  );
  assert.ok(logs.some((line) => line.includes("dispatchMsg 已解析") && line.includes("gsIp=string")));
  for (const line of logs) {
    assert.ok(!/10\.1\.2\.3|14441/.test(line), "dispatch logs must hide the server address and port");
  }
  for (const event of progress) {
    assert.ok(!/10\.1\.2\.3|14441/.test(event.message), "progress must hide the server address and port");
  }
});

test("startAndWait polls through a queue and reports waiting time", async () => {
  const { prepared, calls } = await prepareForStart({
    startImpl: async () => ({ code: CLOUD.codes.queuing, data: { waitingTime: 20 } }),
    waitImpl: async (opts) => {
      assert.equal(opts.pollMs, 500);
      assert.equal(typeof opts.onQueue, "function");
      opts.onQueue({ waitingTime: 12 });
      return { providerType: 1, dispatchResult: { dispatchMsg: JSON.stringify(SDK_DATA) } };
    },
  });
  const progress = [];
  const started = await startAndWait({
    prepared,
    onProgress: (event) => progress.push(event),
    resolveGsIpImpl: async () => ({
      ip: "10.9.8.7",
      source: "isp-match",
      isSingleLineModel: true,
      gsIpList: [
        { type: " line1 ", lineIp: " 203.0.113.10 " },
        { type: "bad", lineIp: "has space" },
        "junk",
      ],
    }),
  });
  assert.equal(started.queued, true);
  assert.equal(started.startCode, CLOUD.codes.queuing);
  assert.equal(started.gs.port, "14441");
  assert.equal(started.gs.source, "isp-match");
  assert.equal(started.gs.isSingleLineModel, true);
  assert.deepEqual(started.gs.gsIpList, [{ type: "line1", lineIp: "203.0.113.10" }]);
  const queueMessages = progress.filter((event) => event.phase === "queue").map((event) => event.message);
  assert.ok(queueMessages.some((m) => /预计等待/.test(m) && /20/.test(m)));
  assert.ok(queueMessages.some((m) => /仍在排队/.test(m) && /12/.test(m)));
  assert.equal(calls.waitForDispatch.length, 1);
});

test("startAndWait cancels the queue when aborted while waiting", async () => {
  const controller = new AbortController();
  const { prepared, calls } = await prepareForStart({
    startImpl: async () => ({ code: CLOUD.codes.queuing, data: { waitingTime: 20 } }),
    waitImpl: ({ signal }) =>
      new Promise((resolve, reject) => {
        const onAbort = () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      }),
  });
  const progress = [];
  const promise = startAndWait({
    prepared,
    signal: controller.signal,
    onProgress: (event) => progress.push(event),
    resolveGsIpImpl: async () => ({ ip: "10.0.0.1", source: "direct" }),
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(promise, (err) => err.name === "AbortError" && /queue cancelled/.test(err.message));
  assert.equal(calls.cancelQueue, 1);
  assert.ok(progress.some((event) => /已取消排队/.test(event.message)));
});

test("startAndWait aborts after CommonStartGame resolves when the signal fired", async () => {
  const controller = new AbortController();
  const { prepared, calls } = await prepareForStart({
    startImpl: () =>
      new Promise((resolve) => {
        setTimeout(() => {
          controller.abort();
          resolve({ code: 0, data: { providerType: 1, dispatchResult: { dispatchMsg: JSON.stringify(SDK_DATA) } } });
        }, 5);
      }),
  });
  await assert.rejects(
    startAndWait({
      prepared,
      signal: controller.signal,
      resolveGsIpImpl: async () => ({ ip: "10.0.0.1", source: "direct" }),
    }),
    (err) => err.name === "AbortError",
  );
  assert.equal(calls.cancelQueue, 0);
});

test("startAndWait surfaces missing GS port and missing resolved IP", async () => {
  const noPortSdk = { auth: "a", packedData: "p", verify: "v", gsVer: "5.0.0", gsIp: "10.0.0.1" };
  const first = await prepareForStart({
    startImpl: async () => ({
      code: 0,
      data: { providerType: 1, dispatchResult: { dispatchMsg: JSON.stringify(noPortSdk) } },
    }),
  });
  await assert.rejects(
    startAndWait({
      prepared: first.prepared,
      resolveGsIpImpl: async () => ({ ip: "10.0.0.1", source: "direct" }),
    }),
    /missing gsPort/,
  );

  const second = await prepareForStart();
  await assert.rejects(
    startAndWait({
      prepared: second.prepared,
      resolveGsIpImpl: async () => ({ ip: "", source: "direct" }),
    }),
    /无法解析游戏服务器地址/,
  );
});

test("experimental bitrateRange sets launch bitRate to max only for 超清", async () => {
  const bitrateRange = { min: 10000, max: 100000 };
  const superHd = await prepareForStart({
    options: { bitrateGear: 1, bitrateRange },
  });
  assert.deepEqual(superHd.prepared.options.bitrateRange, bitrateRange);
  assert.equal(superHd.prepared.launchParams.bitRate, 100000);
  assert.equal(superHd.prepared.resourceData.wlResourceData.bitRate, 100000);
  assert.equal(superHd.calls.startGame.length, 0);

  const balanced = await prepareForStart({
    options: { bitrateGear: 2, bitrateRange },
  });
  assert.equal(balanced.prepared.launchParams.bitRate, 8000);

  const explicit = await prepareForStart({
    options: { bitrateGear: 1, bitrate: 25000, bitrateRange },
  });
  assert.equal(explicit.prepared.launchParams.bitRate, 25000);
});

test("publicStartSummary exposes only settings, wallet, regions and a server label", async () => {
  const { prepared } = await prepareForStart();
  const started = {
    queued: false,
    startCode: 0,
    sdkData: SDK_DATA,
    gs: { ip: "10.1.2.3", port: "14441", source: "direct", isSingleLineModel: false },
  };
  const summary = publicStartSummary(prepared, started);
  assert.deepEqual(Object.keys(summary).sort(), [
    "nodeCount",
    "primaryRegion",
    "queued",
    "regions",
    "serverLabel",
    "settings",
    "wallet",
  ]);
  assert.deepEqual(summary.settings, {
    width: 1280,
    height: 720,
    fps: 30,
    dpi: 96,
    codecType: 18,
    bitrateGear: 1,
    bitrate: prepared.launchParams.bitRate,
    resolution: "1280x720",
    payType: PAY_TYPE.Free,
    payTypeLabel: PAY_TYPE_LABELS[PAY_TYPE.Free],
    regionModel: 2,
  });
  assert.deepEqual(summary.wallet, prepared.walletSummary);
  assert.deepEqual(summary.regions, prepared.regionSummary);
  assert.equal(summary.primaryRegion, "B");
  assert.equal(summary.nodeCount, 2);
  assert.equal(summary.serverLabel, "区服 B · 直连线路");
  assert.equal(summary.queued, false);
  const text = JSON.stringify(summary);
  for (const secret of ["auth-secret", "packed-secret", "verify-secret", "tok", "cuid", "10.1.2.3", "14441"]) {
    assert.ok(!text.includes(secret), `summary must not contain ${secret}`);
  }
});
