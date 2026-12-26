// One-line, redacted log text for the persistent app log file.
// Runtime logs must never contain account tokens, CU IDs, phone numbers or
// session JSON contents; filters below are a last line of defence.

import { sanitizeServerAddressText } from "./server-label.mjs";

const REDACTED = "[已脱敏]";

export function sanitizeLogText(text, maxLength = 2000) {
  let out = String(text ?? "");
  out = out.replace(/\r\n|\r|\n|\t/g, " ").replace(/[\u0000-\u001f\u007f]/g, " ");
  // JWTs
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[JWT已脱敏]");
  // Authorization headers, including "Bearer xxx"; drop the scheme and token.
  out = out.replace(
    /\b(authorization)\b(\s*[:=]\s*)(?:bearer\s+)?([^\s",;&}]+)/gi,
    (_match, key, sep) => `${key}${sep}${REDACTED}`,
  );
  // JSON "key":"value" pairs
  out = out.replace(
    /("(?:token|access_token|refresh_token|sdk_openid|cuid|phone|mobile|password|passwd|secret|authorization|cookie|session)"\s*:\s*")[^"]*(")/gi,
    `$1${REDACTED}$2`,
  );
  // key=value / key: value pairs in plain text; skip already-redacted values
  out = out.replace(
    /\b(token|access_token|refresh_token|sdk_openid|cuid|phone|mobile|password|passwd|secret|authorization|cookie|session)\b(\s*[:=]\s*)("?)(?!\[已脱敏\])([^\s",;&}\]]+)\3/gi,
    (_match, key, sep, quote) => `${key}${sep}${quote}${REDACTED}${quote}`,
  );
  // Mainland China mobile numbers
  out = out.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[手机号已脱敏]");
  // Server IP addresses are never shown to the user (only a server label).
  out = sanitizeServerAddressText(out);
  out = out.replace(/[ 　]+/g, " ").trim();
  const limit = Math.max(40, Math.floor(Number(maxLength) || 2000));
  if (out.length > limit) out = `${out.slice(0, limit - 1)}…`;
  return out;
}
