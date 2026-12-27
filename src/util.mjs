import crypto from "node:crypto";

export function uuidV7(now = Date.now()) {
  const bytes = crypto.randomBytes(16);
  let ts = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function randomHex(byteLength = 16) {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function deviceNumFromDeviceId(deviceId) {
  const compact = String(deviceId || "").replace(/-/g, "").toLowerCase();
  if (/^[0-9a-f]{32}$/.test(compact)) return compact;
  return randomHex(16);
}

export function maskPhone(phone) {
  if (phone === undefined || phone === null || phone === "") return "";
  const s = String(phone);
  if (s.length <= 4) return "*".repeat(s.length);
  const keepStart = s.length >= 8 ? 3 : 1;
  const keepEnd = 4;
  const middle = Math.max(1, s.length - keepStart - keepEnd);
  return `${s.slice(0, keepStart)}${"*".repeat(middle)}${s.slice(-keepEnd)}`;
}

export function maskToken(token) {
  if (token === undefined || token === null || token === "") return "";
  return `[hidden len=${String(token).length}]`;
}

export function maskSecret(value) {
  if (value === undefined || value === null || value === "") return "";
  const s = String(value);
  if (s.length <= 8) return "*".repeat(s.length);
  return `${s.slice(0, 3)}***${s.slice(-3)}`;
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
    };
    const cleanup = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function isAbortError(err) {
  return Boolean(err) && (err.name === "AbortError" || /aborted/i.test(String(err.message || "")));
}

export function createAbortError(message = "aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}
