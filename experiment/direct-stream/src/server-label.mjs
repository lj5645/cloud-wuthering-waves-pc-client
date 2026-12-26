// Public-facing server descriptions. Server IP / port stay internal for
// signaling and ICE candidate rewriting, but UI, progress messages and logs
// only show the region and which line type was allocated.

const SOURCE_LABELS = {
  direct: "直连线路",
  "first-line": "首选线路",
  "isp-match": "运营商匹配线路",
  "isp-no-match-first-line": "首选线路",
  "isp-bad-code-first-line": "首选线路",
  "isp-error-first-line": "首选线路",
};

const ADDRESS_HIDDEN = "[地址已隐藏]";

function sanitizeServerRegion(region) {
  return String(region ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
}

export function describeServerSource(source) {
  const key = String(source ?? "").trim().toLowerCase();
  return SOURCE_LABELS[key] || "已分配线路";
}

export function formatServerRegion(options) {
  const safeRegion = sanitizeServerRegion(options?.region);
  return safeRegion ? `区服 ${safeRegion}` : "云端游戏服务器";
}

export function formatServerLabel({ region, source } = {}) {
  const sourceLabel = describeServerSource(source);
  return `${formatServerRegion({ region })} · ${sourceLabel}`;
}

// Defense in depth for logs/UI strings: hide any IPv4 address (with optional
// :port) or bracketed IPv6 address that slips through a diagnostic message.
export function sanitizeServerAddressText(text) {
  return String(text ?? "")
    .replace(
      /(^|[^\d.])((?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?(?![\d.])/g,
      `$1${ADDRESS_HIDDEN}`,
    )
    .replace(/\[[0-9a-fA-F:]{2,}\](?::\d{1,5})?/g, ADDRESS_HIDDEN);
}
