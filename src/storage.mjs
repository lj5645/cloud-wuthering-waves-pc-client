// Portable data directory helpers shared by the CLI and Electron main process.
// All persistent state lives beside the main program (<app dir>/data) instead
// of under %USERPROFILE% / %APPDATA%.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let configuredDataDir = null;

function cleanDir(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? path.resolve(text) : null;
}

// CLI portable builds run a bundled node.exe next to cli.mjs; in that case the
// program directory is that folder. From source, fall back to the package root.
export function resolveAppBaseDir({
  execPath = process.execPath,
  moduleRoot = MODULE_ROOT,
  exists = fs.existsSync,
} = {}) {
  const execDir = execPath ? path.dirname(path.resolve(String(execPath))) : "";
  if (execDir && exists(path.join(execDir, "cli.mjs"))) return execDir;
  return path.resolve(moduleRoot);
}

export function resolveDefaultDataDir({
  execPath = process.execPath,
  moduleRoot = MODULE_ROOT,
  envDir = process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR || process.env.CLOUD_WUWA_DIRECT_DATA_DIR,
  exists = fs.existsSync,
} = {}) {
  const env = cleanDir(envDir);
  if (env) return env;
  return path.join(resolveAppBaseDir({ execPath, moduleRoot, exists }), "data");
}

// Electron data directory: next to the executable (or AppImage) when packaged,
// package root in development. Matches the main-branch portable layout.
export function resolveElectronDataDir({
  envDir = process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR || process.env.CLOUD_WUWA_DIRECT_DATA_DIR,
  appImage = process.env.APPIMAGE,
  isPackaged = false,
  executableDir,
  appPath,
} = {}) {
  const env = cleanDir(envDir);
  if (env) return env;
  const image = typeof appImage === "string" ? appImage.trim() : "";
  if (image) return path.join(path.dirname(path.resolve(image)), "data");
  if (isPackaged) {
    if (!executableDir) throw new Error("resolveElectronDataDir: executableDir is required when packaged");
    return path.join(path.resolve(String(executableDir)), "data");
  }
  if (!appPath) throw new Error("resolveElectronDataDir: appPath is required in development");
  return path.join(path.resolve(String(appPath)), "data");
}

export function setDataDir(dir) {
  configuredDataDir = cleanDir(dir);
  return configuredDataDir;
}

export function getDataDir() {
  return configuredDataDir || resolveDefaultDataDir();
}
