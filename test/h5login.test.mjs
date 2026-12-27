import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { H5 } from "../src/constants.mjs";
import {
  H5AntiAddictionError,
  H5ApiError,
  H5CaptchaRequiredError,
  H5JdVerifyError,
  buildH5Form,
  clearSession,
  defaultClientOs,
  defaultSessionPath,
  encodeForm,
  fullPhoneLogin,
  geetestFields,
  h5DeviceNumForDeviceId,
  h5Post,
  importSessionFile,
  loadGeeTestJson,
  loadSession,
  normalizeImportedLogin,
  normalizeSdkLogin,
  requestToken,
  resolveH5Url,
  saveSession,
  sendPhoneCode,
  sessionSummary,
  verifyPhoneCode,
} from "../src/h5login.mjs";
import { maskPhone, maskSecret, maskToken } from "../src/util.mjs";

function jsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
  };
}

function tempDir(prefix = "h5login-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("encodeForm serializes fields and skips empty values", () => {
  assert.equal(
    encodeForm({ a: 1, b: "hello world", c: undefined, d: null, e: "中" }),
    "a=1&b=hello+world&e=%E4%B8%AD",
  );
  assert.equal(encodeForm({}), "");
});

test("buildH5Form contains the SDK base fields and honors overrides", () => {
  const form = buildH5Form();
  assert.equal(form.pkg, H5.pkg);
  assert.equal(form.platform, "h5");
  assert.equal(form.channelId, H5.channelId);
  assert.equal(form.redirect_uri, "1");
  assert.equal(form.__e__, "1");
  assert.equal(form.pack_mark, "1");
  assert.match(form.deviceNum, /^[0-9a-f]{32}$/);
  assert.equal(form.version, H5.sdkVersion);
  assert.equal(form.sdkVersion, H5.sdkVersion);
  assert.equal(form.response_type, "code");
  assert.equal(form.projectId, H5.projectId);
  assert.equal(form.productId, H5.productId);
  assert.equal(form.client_id, H5.clientId);
  assert.equal(form.client_secret, H5.clientSecret);

  const overridden = buildH5Form({ deviceNum: "dev-1", projectId: "X" });
  assert.equal(overridden.deviceNum, "dev-1");
  assert.equal(overridden.projectId, "X");
});

test("resolveH5Url adds the /v2 prefix exactly once", () => {
  assert.equal(
    resolveH5Url("/login/phoneCode.lg"),
    "https://sdkapi.kurogame.com/sdkcom/v2/login/phoneCode.lg",
  );
  assert.equal(
    resolveH5Url("/v2/login/phoneCode.lg"),
    "https://sdkapi.kurogame.com/sdkcom/v2/login/phoneCode.lg",
  );
  assert.equal(resolveH5Url("login/phoneCode.lg", "https://x.test/"), "https://x.test/v2/login/phoneCode.lg");
  assert.throws(() => resolveH5Url(""), /endpoint path is required/);
});

test("h5Post sends form body and headers and returns JSON", async () => {
  let captured;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return jsonResponse({ code: 0, data: { ok: true } });
  };
  const resp = await h5Post(
    H5.endpoints.loginGetPhoneCode,
    { phone: "13800138000", extra: "值" },
    { fetchImpl, deviceNum: "deadbeef" },
  );
  assert.deepEqual(resp, { code: 0, data: { ok: true } });
  assert.equal(captured.url, "https://sdkapi.kurogame.com/sdkcom/v2/login/getPhoneCode.lg");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.headers["Content-Type"], "application/x-www-form-urlencoded;charset=UTF-8");
  assert.equal(captured.init.headers["Kr-Ver"], H5.krVer);
  assert.equal(captured.init.headers["Accept-Language"], H5.defaultAcceptLanguage);
  const body = new URLSearchParams(captured.init.body);
  assert.equal(body.get("phone"), "13800138000");
  assert.equal(body.get("extra"), "值");
  assert.equal(body.get("deviceNum"), "deadbeef");
  assert.equal(body.get("pkg"), H5.pkg);
  assert.equal(body.get("client_secret"), H5.clientSecret);
});

test("h5Post merges extra headers and rejects HTTP errors", async () => {
  let captured;
  await assert.rejects(
    h5Post(
      "/x.lg",
      {},
      {
        fetchImpl: async (url, init) => {
          captured = init;
          return jsonResponse({ code: 0 }, 500);
        },
        headers: { "X-Test": "1" },
      },
    ),
    /H5 HTTP 500/,
  );
  assert.equal(captured.headers["X-Test"], "1");
  await assert.rejects(h5Post("/x.lg", {}, { fetchImpl: async () => jsonResponse({}, 404) }), /H5 HTTP 404/);
  await assert.rejects(h5Post("/x.lg", {}, { fetchImpl: async () => jsonResponse(null) }), /invalid JSON response/);
});

test("h5Post aborts after the configured timeout", async () => {
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  await assert.rejects(
    h5Post("/slow.lg", {}, { fetchImpl, timeoutMs: 15 }),
    /H5 request timeout after 15ms: \/slow\.lg/,
  );
});

test("geetestFields accepts snake_case, camelCase and nested data", () => {
  assert.deepEqual(
    geetestFields({
      lot_number: "lot",
      captcha_output: "out",
      pass_token: "pass",
      gen_time: "123",
    }),
    {
      geetestLotNumber: "lot",
      geetestCaptchaOutput: "out",
      geetestPassToken: "pass",
      geetestGenTime: "123",
    },
  );
  assert.deepEqual(
    geetestFields({
      data: {
        lotNumber: "l2",
        captchaOutput: "o2",
        passToken: "p2",
        genTime: 456,
      },
    }),
    {
      geetestLotNumber: "l2",
      geetestCaptchaOutput: "o2",
      geetestPassToken: "p2",
      geetestGenTime: "456",
    },
  );
  assert.deepEqual(
    geetestFields({ geetestLotNumber: "a", geetestCaptchaOutput: "b", geetestPassToken: "c", geetestGenTime: "d" }),
    { geetestLotNumber: "a", geetestCaptchaOutput: "b", geetestPassToken: "c", geetestGenTime: "d" },
  );
  assert.throws(() => geetestFields({ lot_number: "x" }), /missing required fields: captcha_output, pass_token, gen_time/);
  assert.throws(() => geetestFields(null), /geetest object is required/);
});

test("loadGeeTestJson reads a JSON file", () => {
  const dir = tempDir();
  const file = path.join(dir, "geetest.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ lot_number: "l", captcha_output: "o", pass_token: "p", gen_time: "1" }),
  );
  try {
    assert.equal(loadGeeTestJson(file).geetestLotNumber, "l");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("defaultClientOs maps Node platforms", () => {
  assert.equal(defaultClientOs("win32"), "Windows");
  assert.equal(defaultClientOs("darwin"), "Mac");
  assert.equal(defaultClientOs("linux"), "Linux");
});

test("sendPhoneCode requests scene 1 and surfaces GeeTest requirement", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    return jsonResponse({ code: 41000, msg: "captcha" });
  };
  await assert.rejects(sendPhoneCode("13800138000", { fetchImpl }), (err) => {
    assert.ok(err instanceof H5CaptchaRequiredError);
    assert.ok(err instanceof H5ApiError);
    assert.equal(err.code, 41000);
    assert.equal(err.scene, "1");
    return true;
  });
  assert.equal(calls[0].url, "https://sdkapi.kurogame.com/sdkcom/v2/login/getPhoneCode.lg");
  assert.equal(calls[0].body.get("phone"), "13800138000");
  await assert.rejects(sendPhoneCode("", { fetchImpl }), /phone is required/);

  const okFetch = async (url, init) => {
    const body = new URLSearchParams(init.body);
    assert.equal(body.get("geetestLotNumber"), "lot");
    return jsonResponse({ code: 0, data: {} });
  };
  const resp = await sendPhoneCode("13800138000", {
    fetchImpl: okFetch,
    geetest: { lot_number: "lot", captcha_output: "out", pass_token: "pass", gen_time: "1" },
  });
  assert.equal(resp.code, 0);

  await assert.rejects(
    sendPhoneCode("13800138000", { fetchImpl: async () => jsonResponse({ code: 7, msg: "bad phone" }) }),
    (err) => err instanceof H5ApiError && err.code === 7 && /bad phone/.test(err.message),
  );
});

test("verifyPhoneCode requests scene 2 and maps anti-addiction / JD errors", async () => {
  const make = (payload) => async (url, init) => {
    const body = new URLSearchParams(init.body);
    return jsonResponse(typeof payload === "function" ? payload(url, body) : payload);
  };

  let captchaBody;
  await assert.rejects(
    verifyPhoneCode("13800138000", "123456", {
      fetchImpl: async (url, init) => {
        captchaBody = new URLSearchParams(init.body);
        return jsonResponse({ code: 41000 });
      },
    }),
    (err) => err instanceof H5CaptchaRequiredError && err.scene === "2",
  );
  assert.equal(captchaBody.get("phone"), "13800138000");
  assert.equal(captchaBody.get("code"), "123456");
  assert.equal(captchaBody.get("response_type"), "code");
  assert.equal(captchaBody.get("client_id"), H5.clientId);
  assert.equal(captchaBody.get("deviceModel"), "Chrome");
  assert.equal(captchaBody.get("os"), defaultClientOs());

  await assert.rejects(
    verifyPhoneCode("13800138000", "123456", { fetchImpl: make({ code: 13001 }) }),
    (err) => err instanceof H5AntiAddictionError && err.code === 13001,
  );
  await assert.rejects(
    verifyPhoneCode("13800138000", "123456", { fetchImpl: make({ code: 20009 }) }),
    (err) => err instanceof H5JdVerifyError && err.code === 20009,
  );
  await assert.rejects(
    verifyPhoneCode("13800138000", "123456", { fetchImpl: make({ code: 42, msg: "nope" }) }),
    (err) => err instanceof H5ApiError && err.code === 42,
  );
  await assert.rejects(verifyPhoneCode("13800138000", "", { fetchImpl: make({ code: 0 }) }), /sms code is required/);
  await assert.rejects(verifyPhoneCode("", "1", { fetchImpl: make({ code: 0 }) }), /phone is required/);

  let geetestBody;
  const resp = await verifyPhoneCode("13800138000", "123456", {
    fetchImpl: async (url, init) => {
      geetestBody = new URLSearchParams(init.body);
      assert.equal(url, "https://sdkapi.kurogame.com/sdkcom/v2/login/phoneCode.lg");
      return jsonResponse({ code: 0, data: { code: "auth-code" } });
    },
    deviceModel: "Safari",
    os: "Mac",
    geetest: { lot_number: "l", captcha_output: "o", pass_token: "p", gen_time: "9" },
  });
  assert.equal(resp.data.code, "auth-code");
  assert.equal(geetestBody.get("deviceModel"), "Safari");
  assert.equal(geetestBody.get("os"), "Mac");
  assert.equal(geetestBody.get("geetestPassToken"), "p");
});

test("requestToken validates errors and missing access_token", async () => {
  let body;
  const ok = await requestToken("auth-code", {
    fetchImpl: async (url, init) => {
      body = new URLSearchParams(init.body);
      assert.equal(url, "https://sdkapi.kurogame.com/sdkcom/v2/auth/getToken.lg");
      return jsonResponse({ code: 0, data: { access_token: "token-1" } });
    },
  });
  assert.equal(ok.data.access_token, "token-1");
  assert.equal(body.get("code"), "auth-code");
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("client_id"), H5.clientId);
  assert.equal(body.get("client_secret"), H5.clientSecret);

  await assert.rejects(requestToken("", { fetchImpl: async () => jsonResponse({}) }), /auth code is required/);
  await assert.rejects(
    requestToken("x", { fetchImpl: async () => jsonResponse({ code: 0, data: {} }) }),
    /missing access_token/,
  );
  await assert.rejects(
    requestToken("x", { fetchImpl: async () => jsonResponse({ code: 9, msg: "denied" }) }),
    (err) => err instanceof H5ApiError && err.code === 9,
  );
});

test("fullPhoneLogin chains phoneCode and getToken and builds sdkLogin", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/login/phoneCode.lg")) {
      return jsonResponse({
        code: 0,
        data: {
          code: "auth-1",
          id: "openid-1",
          username: "player",
          phone: "13800138000",
          cuid: "cuid-1",
          idStat: 0,
        },
      });
    }
    if (url.endsWith("/auth/getToken.lg")) {
      return jsonResponse({ code: 0, data: { access_token: "token-1", refresh_token: "r" } });
    }
    throw new Error(`unexpected url ${url}`);
  };
  const result = await fullPhoneLogin({ phone: "13800138000", code: "123456", fetchImpl });
  assert.deepEqual(result.sdkLogin, {
    token: "token-1",
    sdk_openid: "openid-1",
    username: "player",
    phone: "13800138000",
    cuid: "cuid-1",
  });
  assert.equal(result.phoneData.cuid, "cuid-1");
  assert.equal(result.tokenData.access_token, "token-1");
  assert.deepEqual(result.warnings, []);
});

test("fullPhoneLogin warns on idStat and missing cuid", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/login/phoneCode.lg")) {
      return jsonResponse({
        code: 0,
        data: { code: "auth-2", id: "oid", username: "u", phone: "13800138000", idStat: 1 },
      });
    }
    return jsonResponse({ code: 0, data: { access_token: "t" } });
  };
  const result = await fullPhoneLogin({ phone: "13800138000", code: "123456", fetchImpl });
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0], /idStat=1/);
  assert.match(result.warnings[1], /cuid/);
  assert.equal(result.sdkLogin.cuid, "");
});

test("fullPhoneLogin throws when phoneCode response has no code", async () => {
  const fetchImpl = async () => jsonResponse({ code: 0, data: { id: "x" } });
  await assert.rejects(
    fullPhoneLogin({ phone: "13800138000", code: "1", fetchImpl }),
    /phoneCode response missing login code/,
  );
});

test("normalizeSdkLogin trims and validates", () => {
  assert.deepEqual(normalizeSdkLogin({ token: " t ", cuid: " c " }), {
    token: "t",
    sdk_openid: "",
    username: "",
    phone: "",
    cuid: "c",
  });
  assert.throws(() => normalizeSdkLogin({ cuid: "c" }), /token is required/);
  assert.throws(() => normalizeSdkLogin({ token: "t" }), /cuid is required/);
  assert.throws(() => normalizeSdkLogin(null), /sdkLogin must be an object/);
});

test("normalizeImportedLogin accepts common shapes", () => {
  assert.deepEqual(
    normalizeImportedLogin({
      access_token: "tok",
      openid: "oid",
      userName: "name",
      mobile: "13800138000",
      userId: "cuid-9",
    }).sdkLogin,
    { token: "tok", sdk_openid: "oid", username: "name", phone: "13800138000", cuid: "cuid-9" },
  );
  assert.equal(
    normalizeImportedLogin({ sdkLogin: { token: "t", cuid: "c" } }).sdkLogin.token,
    "t",
  );
  assert.equal(
    normalizeImportedLogin({ loginConfig: { accessToken: "t2", id: "i2", cuid: "c2" } }).sdkLogin.sdk_openid,
    "i2",
  );
  assert.equal(
    normalizeImportedLogin({ data: { token: "t3", cuid: "c3" } }).sdkLogin.cuid,
    "c3",
  );
  assert.throws(() => normalizeImportedLogin({ data: { cuid: "c" } }), /missing token/);
  assert.throws(() => normalizeImportedLogin({ token: "t" }), /missing cuid/);
  assert.throws(() => normalizeImportedLogin(null), /import JSON must be an object/);
});

test("session save/load/import/clear roundtrip in a temp directory", () => {
  const dir = tempDir();
  const file = path.join(dir, "nested", "session.json");
  try {
    assert.equal(loadSession(file), null);

    const saved = saveSession(
      {
        deviceId: "0190f0f0-0000-7000-8000-000000000001",
        sdkLogin: {
          token: "secret-token-value",
          sdk_openid: "oid",
          username: "player",
          phone: "13800138000",
          cuid: "cuid-1",
        },
      },
      file,
    );
    assert.equal(saved.version, 1);
    assert.ok(saved.updatedAt);
    assert.equal(saved.deviceId, "0190f0f0-0000-7000-8000-000000000001");

    const loaded = loadSession(file);
    assert.equal(loaded.sdkLogin.token, "secret-token-value");
    assert.equal(loaded.deviceId, "0190f0f0-0000-7000-8000-000000000001");
    assert.equal(loaded.version, 1);

    const summary = sessionSummary(loaded, file);
    assert.equal(summary.token, "[hidden len=18]");
    assert.equal(summary.phone, "138****8000");
    assert.equal(summary.cuid, "cuid-1");
    assert.match(summary.deviceNum, /^[0-9a-f]{32}$/);
    assert.equal(h5DeviceNumForDeviceId(loaded.deviceId), "0190f0f0000070008000000000000001");

    const importFile = path.join(dir, "login.json");
    fs.writeFileSync(
      importFile,
      JSON.stringify({ token: "t-import", cuid: "c-import", id: "oid", username: "u", phone: "13900139000" }),
    );
    const imported = importSessionFile(importFile);
    assert.equal(imported.sdkLogin.token, "t-import");
    assert.equal(imported.sdkLogin.sdk_openid, "oid");

    clearSession(file);
    assert.equal(loadSession(file), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("loadSession rejects malformed files and saveSession requires sdkLogin", () => {
  const dir = tempDir();
  try {
    const badJson = path.join(dir, "bad.json");
    fs.writeFileSync(badJson, "{not json");
    assert.throws(() => loadSession(badJson), /invalid session file/);
    const noLogin = path.join(dir, "nologin.json");
    fs.writeFileSync(noLogin, JSON.stringify({ version: 1 }));
    assert.throws(() => loadSession(noLogin), /missing sdkLogin/);
    assert.throws(() => saveSession({}, path.join(dir, "x.json")), /session\.sdkLogin is required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("defaultSessionPath honors CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION", () => {
  const prev = process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
  process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION = path.join(os.tmpdir(), "override-session.json");
  try {
    assert.equal(defaultSessionPath(), path.join(os.tmpdir(), "override-session.json"));
  } finally {
    if (prev === undefined) delete process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
    else process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION = prev;
  }
});

test("masking helpers hide sensitive values", () => {
  assert.equal(maskPhone("13800138000"), "138****8000");
  assert.equal(maskPhone("12345"), "1*2345");
  assert.equal(maskPhone("1234"), "****");
  assert.equal(maskPhone(""), "");
  assert.equal(maskPhone(null), "");
  assert.equal(maskToken("abcdef"), "[hidden len=6]");
  assert.equal(maskToken(""), "");
  assert.equal(maskSecret("g9ej0i1jf3y68wchb0ncm266"), "g9e***266");
  assert.equal(maskSecret("short"), "*****");
  assert.equal(maskSecret(""), "");
  assert.match(h5DeviceNumForDeviceId("not-a-uuid"), /^[0-9a-f]{32}$/);
});
