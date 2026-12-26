import test from "node:test";
import assert from "node:assert/strict";

import {
  describeServerSource,
  formatServerLabel,
  formatServerRegion,
  sanitizeServerAddressText,
} from "../src/server-label.mjs";
import { sanitizeLogText } from "../src/log-sanitize.mjs";

test("server labels describe only the region and allocated line type", () => {
  assert.equal(describeServerSource("direct"), "直连线路");
  assert.equal(describeServerSource("first-line"), "首选线路");
  assert.equal(describeServerSource("isp-match"), "运营商匹配线路");
  assert.equal(describeServerSource("isp-no-match-first-line"), "首选线路");
  assert.equal(describeServerSource("isp-bad-code-first-line"), "首选线路");
  assert.equal(describeServerSource("isp-error-first-line"), "首选线路");
  assert.equal(describeServerSource("something-else"), "已分配线路");
  assert.equal(describeServerSource(null), "已分配线路");

  assert.equal(
    formatServerLabel({ region: "B", source: "direct" }),
    "区服 B · 直连线路",
  );
  assert.equal(formatServerLabel({ source: "isp-match" }), "云端游戏服务器 · 运营商匹配线路");
  const sanitized = formatServerLabel({ region: "A\n\t" + "x".repeat(80), source: "first-line" });
  assert.ok(!/[\r\n\t]/.test(sanitized));
  assert.ok(sanitized.startsWith("区服 A "));
  assert.ok(sanitized.length <= 48 + "区服  · ".length + 10);

  assert.equal(formatServerRegion({ region: "B" }), "区服 B");
  assert.equal(formatServerRegion({ region: "  A  " }), "区服 A");
  assert.equal(formatServerRegion({ region: "" }), "云端游戏服务器");
  assert.equal(formatServerRegion({}), "云端游戏服务器");
  assert.equal(formatServerRegion(null), "云端游戏服务器");
  const regionOnly = formatServerRegion({ region: "A\n\t" + "x".repeat(80) });
  assert.equal(regionOnly, `区服 A ${"x".repeat(46)}`);
  assert.ok(!/[\r\n\t]/.test(regionOnly));
});

test("address sanitizer hides IPv4, host:port and bracketed IPv6 while keeping normal text", () => {
  assert.equal(sanitizeServerAddressText("GS 10.1.2.3:14441 source=direct"), "GS [地址已隐藏] source=direct");
  assert.equal(sanitizeServerAddressText("ws://203.0.113.9:9000/path"), "ws://[地址已隐藏]/path");
  assert.equal(sanitizeServerAddressText("candidate [2001:db8::1]:443 ok"), "candidate [地址已隐藏] ok");
  assert.equal(sanitizeServerAddressText("version 0.3.7 and 10.1.2.3.4"), "version 0.3.7 and 10.1.2.3.4");
  assert.equal(sanitizeServerAddressText("区服 B · 直连线路"), "区服 B · 直连线路");
});

test("persistent log sanitizer also hides server addresses defense-in-depth", () => {
  const out = sanitizeLogText("connect gs 10.9.8.7:14441 token=abc123");
  assert.ok(!out.includes("10.9.8.7"));
  assert.ok(!out.includes("14441"));
  assert.ok(!out.includes("abc123"));
  assert.match(out, /\[地址已隐藏\]/);
});
