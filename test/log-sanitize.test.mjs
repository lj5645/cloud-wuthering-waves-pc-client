import test from "node:test";
import assert from "node:assert/strict";

import { sanitizeLogText } from "../src/log-sanitize.mjs";

test("sanitizeLogText flattens newlines, tabs and control characters", () => {
  assert.equal(sanitizeLogText("  a\r\nb\tc\u0007d  "), "a b c d");
  assert.equal(sanitizeLogText(null), "");
  assert.equal(sanitizeLogText(undefined), "");
  assert.equal(sanitizeLogText(12345), "12345");
});

test("sanitizeLogText redacts JWTs, Authorization headers and token JSON fields", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop";
  const input = [
    `raw ${jwt} tail`,
    "Authorization: Bearer abc.def.ghi",
    '{"token":"tok123","access_token":"acc456","refresh_token":"ref789","sdk_openid":"oid","cuid":"cuid1","phone":"13800138000","password":"pw","session":"sess"}',
  ].join("\n");
  const out = sanitizeLogText(input);
  assert.match(out, /raw \[JWT已脱敏\] tail/);
  assert.ok(!out.includes(jwt));
  assert.match(out, /Authorization: \[已脱敏\]/);
  assert.ok(!out.includes("Bearer abc"));
  for (const secret of ["tok123", "acc456", "ref789", "oid", "cuid1", "13800138000", "pw", "sess"]) {
    assert.ok(!out.includes(`"${secret}"`), `leaked ${secret}`);
  }
  assert.ok(!out.includes("eyJzdWIi"));
  assert.ok(out.includes('"token":"[已脱敏]"'));
  assert.ok(out.includes('"phone":"[已脱敏]"'));
});

test("sanitizeLogText redacts key=value pairs and standalone mainland phone numbers", () => {
  const input =
    "token=abc123 access_token: def456 cuid=u_9 phone=13800138000 session=s1 " +
    "mobile: 13912345678 secret=shh BearerAuthorization=ignored normal=keep 13800138000";
  const out = sanitizeLogText(input);
  for (const secret of ["abc123", "def456", "u_9", "s1", "shh"]) {
    assert.ok(!out.includes(secret), `leaked ${secret}`);
  }
  for (const phone of ["13800138000", "13912345678"]) {
    assert.ok(!out.includes(phone), `leaked ${phone}`);
  }
  assert.match(out, /token=\[已脱敏\]/);
  assert.match(out, /normal=keep/);
  assert.match(out, /\[手机号已脱敏\]/);
  assert.match(out, /BearerAuthorization=ignored/);
});

test("sanitizeLogText keeps ordinary diagnostics intact and enforces max length", () => {
  const ordinary =
    "offer 1042B bundle=yes iceLite=no setup=actpass cand=host/udpx2 media=video:9 mid=0 sendrecv mux setup=actpass H264:102,rtx:103";
  assert.equal(sanitizeLogText(ordinary), ordinary);
  assert.equal(sanitizeLogText("   spaced   out  "), "spaced out");

  const long = sanitizeLogText("x".repeat(500), 60);
  assert.equal(long.length, 60);
  assert.ok(long.endsWith("…"));
  assert.equal(sanitizeLogText("y".repeat(80), 1).length, 40);
  assert.ok(sanitizeLogText("token=" + "z".repeat(2000), 2000).length <= 2000);
  assert.ok(!sanitizeLogText("token=" + "z".repeat(2000), 2000).includes("zzzz"));
});
