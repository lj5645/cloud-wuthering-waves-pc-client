import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXPERIMENT_VERSION, H5 } from "../src/constants.mjs";
import { maskSecret } from "../src/util.mjs";
import { extractDispatchInfo, loadPingResults, main, parseArgv } from "../cli.mjs";

function tempDir(prefix = "direct-cli-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function captureConsole(fn) {
  const out = [];
  const err = [];
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  process.stdout.write = (chunk, ...rest) => {
    out.push(String(chunk));
    const cb = rest[rest.length - 1];
    if (typeof cb === "function") cb();
    return true;
  };
  process.stderr.write = (chunk, ...rest) => {
    err.push(String(chunk));
    const cb = rest[rest.length - 1];
    if (typeof cb === "function") cb();
    return true;
  };
  return Promise.resolve()
    .then(fn)
    .then(
      (result) => ({ result, stdout: out.join(""), stderr: err.join("") }),
      (error) => {
        throw error;
      },
    )
    .finally(() => {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
    });
}

test("parseArgv handles flags, values, optional values and --", () => {
  assert.deepEqual(parseArgv([]), { positionals: [], options: {} });
  assert.deepEqual(
    parseArgv(["start", "--width", "1280", "--height=720", "--no-player", "--json", "--verbose", "--", "--raw", "x"]),
    {
      positionals: ["start", "--raw", "x"],
      options: { width: "1280", height: "720", player: false, json: true, verbose: true },
    },
  );
  assert.deepEqual(
    parseArgv(["login", "verify", "13800138000", "123456", "--geetest-json", "g.json", "--device-model", "Chrome"]),
    {
      positionals: ["login", "verify", "13800138000", "123456"],
      options: { geetestJson: "g.json", deviceModel: "Chrome" },
    },
  );
  assert.deepEqual(parseArgv(["--player", "mpv", "start"]), {
    positionals: ["start"],
    options: { player: "mpv" },
  });
  assert.deepEqual(parseArgv(["--player"]).options, { player: true });
  assert.deepEqual(parseArgv(["--json"]).options, { json: true });
  assert.deepEqual(parseArgv(["--json=false"]).options, { json: false });
  assert.deepEqual(parseArgv(["--no-save"]).options, { save: false });
  assert.deepEqual(parseArgv(["--no-set-region-model"]).options, { setRegionModel: false });
  assert.deepEqual(parseArgv(["--no-player=false"]).options, { player: true });
  assert.deepEqual(parseArgv(["--bitrate=10000"]).options, { bitrate: "10000" });
  assert.deepEqual(parseArgv(["conf", "--dry-run", "--keep-sdp", "--live"]).options, {
    dryRun: true,
    keepSdp: true,
    live: true,
  });
});

test("parseArgv rejects missing option values", () => {
  assert.throws(() => parseArgv(["start", "--width"]), /选项 --width 缺少参数值/);
  assert.throws(() => parseArgv(["start", "--width", "--height", "720"]), /选项 --width 缺少参数值/);
  assert.throws(() => parseArgv(["--session"]), /选项 --session 缺少参数值/);
});

test("loadPingResults accepts array and object shapes and normalizes nodeResult", () => {
  const dir = tempDir();
  try {
    const arrayFile = path.join(dir, "array.json");
    fs.writeFileSync(
      arrayFile,
      JSON.stringify([
        { nodeId: "n1", pingResult: "12", lineH5Addr: "x.test", lineH5Port: 1 },
        { nodeId: "n2", pingResult: 30 },
        { nodeId: "n1", pingResult: 8 },
        { nodeId: null, pingResult: 5 },
        { nodeId: "bad", pingResult: "x" },
      ]),
    );
    assert.deepEqual(loadPingResults(arrayFile), [
      { nodeId: "n1", pingResult: 8 },
      { nodeId: "n2", pingResult: 30 },
    ]);

    const wrapped = path.join(dir, "wrapped.json");
    fs.writeFileSync(wrapped, JSON.stringify({ nodeResult: [{ nodeId: "a", pingResult: "20" }] }));
    assert.deepEqual(loadPingResults(wrapped), [{ nodeId: "a", pingResult: "20" }]);

    const resultsFile = path.join(dir, "results.json");
    fs.writeFileSync(resultsFile, JSON.stringify({ results: [{ nodeId: 7, pingResult: 44 }] }));
    assert.deepEqual(loadPingResults(resultsFile), [{ nodeId: 7, pingResult: 44 }]);

    const dataFile = path.join(dir, "data.json");
    fs.writeFileSync(dataFile, JSON.stringify({ data: { nodeResult: [{ nodeId: "d", pingResult: 11 }] } }));
    assert.deepEqual(loadPingResults(dataFile), [{ nodeId: "d", pingResult: 11 }]);

    const badShape = path.join(dir, "bad-shape.json");
    fs.writeFileSync(badShape, JSON.stringify({ foo: 1 }));
    assert.throws(() => loadPingResults(badShape), /无法从 .* 解析节点测速结果/);

    const noEntries = path.join(dir, "no-entries.json");
    fs.writeFileSync(noEntries, JSON.stringify([{ nodeId: "x", pingResult: "nope" }]));
    assert.throws(() => loadPingResults(noEntries), /没有有效 nodeId\/pingResult/);

    const broken = path.join(dir, "broken.json");
    fs.writeFileSync(broken, "{not json");
    assert.throws(() => loadPingResults(broken), /读取测速结果文件 .* 失败/);

    assert.throws(() => loadPingResults(""), /ping results file is required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("extractDispatchInfo unwraps dispatchResult / dispatchMsg / sdkData", () => {
  const msg = { auth: "a", packedData: "p", verify: "v" };

  const direct = extractDispatchInfo({
    providerType: 1,
    dispatchResult: { dispatchMsg: JSON.stringify(msg) },
  });
  assert.equal(direct.providerType, 1);
  assert.deepEqual(direct.sdkData, msg);
  assert.deepEqual(direct.raw, { dispatchMsg: JSON.stringify(msg) });

  const noProvider = extractDispatchInfo({ dispatchResult: { dispatchMsg: msg } });
  assert.equal(noProvider.providerType, null);
  assert.deepEqual(noProvider.sdkData, msg);

  const nestedRaw = extractDispatchInfo({
    providerType: 1,
    raw: { dispatchResult: JSON.stringify({ dispatch_msg: JSON.stringify(msg) }) },
  });
  assert.equal(nestedRaw.providerType, 1);
  assert.deepEqual(nestedRaw.sdkData, msg);

  const sdkDataKey = extractDispatchInfo({
    dispatchResult: { sdkData: msg },
  });
  assert.deepEqual(sdkDataKey.sdkData, msg);

  const flat = extractDispatchInfo({
    providerType: "1",
    dispatchResult: msg,
  });
  assert.equal(flat.providerType, 1);
  assert.deepEqual(flat.sdkData, msg);

  const dataNested = extractDispatchInfo({
    raw: { providerType: 1, data: { dispatchResult: { dispatchMsg: msg } } },
  });
  assert.equal(dataNested.providerType, 1);
  assert.deepEqual(dataNested.sdkData, msg);

  const doubleStringified = extractDispatchInfo({
    dispatchResult: { dispatchMsg: JSON.stringify(JSON.stringify(msg)) },
  });
  assert.deepEqual(doubleStringified.sdkData, msg);

  assert.throws(
    () => extractDispatchInfo({ providerType: 2, dispatchResult: { dispatchMsg: msg } }),
    /providerType=2 不是 Welink \(1\)/,
  );
  assert.throws(() => extractDispatchInfo({}), /dispatchResult 缺失或格式不正确/);
  assert.throws(() => extractDispatchInfo({ dispatchResult: [] }), /dispatchResult 缺失或格式不正确/);
  assert.throws(() => extractDispatchInfo({ dispatchResult: "{bad" }), /dispatchResult 不是有效 JSON/);
  assert.throws(
    () => extractDispatchInfo({ dispatchResult: { dispatchMsg: { auth: "a" } } }),
    /INIT_PARAM_NOT_EXIST: dispatchMsg missing packedData, verify/,
  );
});

test("main handles help, unknown commands, bad args and conf --json", async () => {
  const empty = await captureConsole(() => main([]));
  assert.equal(empty.result, 2);
  assert.match(empty.stderr, /无浏览器直连云·鸣潮游戏流实验原型/);

  const help = await captureConsole(() => main(["help"]));
  assert.equal(help.result, 0);
  assert.match(help.stdout, /用法:/);
  assert.match(help.stdout, /start \[options\]/);

  const unknown = await captureConsole(() => main(["nope"]));
  assert.equal(unknown.result, 2);
  assert.match(unknown.stderr, /未知命令: nope/);

  const badArg = await captureConsole(() => main(["start", "--width"]));
  assert.equal(badArg.result, 2);
  assert.match(badArg.stderr, /参数错误: 选项 --width 缺少参数值/);

  const badNumber = await captureConsole(() => main(["start", "--width", "abc"]));
  assert.equal(badNumber.result, 1);
  assert.match(badNumber.stderr, /\[错误\] 参数 --width 不是有效数字: abc/);

  const outOfRange = await captureConsole(() => main(["start", "--width", "100"]));
  assert.equal(outOfRange.result, 1);
  assert.match(outOfRange.stderr, /\[错误\] 参数 --width 必须是 160\.\.7680 的整数: 100/);

  const badCodec = await captureConsole(() => main(["start", "--codec", "21"]));
  assert.equal(badCodec.result, 1);
  assert.match(badCodec.stderr, /只支持 H264/);

  const conf = await captureConsole(() => main(["conf", "--json"]));
  assert.equal(conf.result, 0);
  const payload = JSON.parse(conf.stdout);
  assert.equal(payload.experimentVersion, EXPERIMENT_VERSION);
  assert.equal(payload.h5.clientSecret, maskSecret(H5.clientSecret));
  assert.notEqual(payload.h5.clientSecret, H5.clientSecret);
  assert.equal(payload.cloud.baseUrl, "https://cloud-game-sh.aki-game.com");
  assert.ok(Array.isArray(payload.welink.speedConfigHosts));
  assert.match(payload.media.player, /ffplay/);
  assert.match(payload.media.recorder, /ffmpeg/);
  assert.equal(payload.live, undefined);
});
