import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { defaultSessionPath, loadSession, saveSession } from "../src/h5login.mjs";
import {
  getDataDir,
  resolveAppBaseDir,
  resolveDefaultDataDir,
  resolveElectronDataDir,
  setDataDir,
} from "../src/storage.mjs";

function tempDir(prefix = "storage-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withEnv(name, value, fn) {
  const prev = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[name];
    else process.env[name] = prev;
  }
}

test("resolveAppBaseDir uses the bundled CLI dir when cli.mjs sits beside node.exe", () => {
  const portableDir = path.resolve("/opt/portable");
  const cliMarker = path.join(portableDir, "cli.mjs");
  assert.equal(
    resolveAppBaseDir({
      execPath: path.join(portableDir, "node.exe"),
      moduleRoot: path.resolve("/src/pkg"),
      exists: (candidate) => candidate === cliMarker,
    }),
    portableDir,
  );
  assert.equal(
    resolveAppBaseDir({
      execPath: path.join(path.resolve("/opt/nodejs"), "node.exe"),
      moduleRoot: path.resolve("/src/pkg"),
      exists: () => false,
    }),
    path.resolve("/src/pkg"),
  );
});

test("resolveDefaultDataDir prefers env, then portable CLI dir, then package root", () => {
  const portableDir = path.resolve("/opt/portable");
  assert.equal(
    resolveDefaultDataDir({ envDir: "/custom/data", execPath: "/opt/portable/node.exe" }),
    path.resolve("/custom/data"),
  );
  assert.equal(
    resolveDefaultDataDir({
      envDir: "",
      execPath: path.join(portableDir, "node.exe"),
      moduleRoot: path.resolve("/src/pkg"),
      exists: (candidate) => candidate === path.join(portableDir, "cli.mjs"),
    }),
    path.join(portableDir, "data"),
  );
  assert.equal(
    resolveDefaultDataDir({
      envDir: "   ",
      execPath: "/opt/nodejs/node.exe",
      moduleRoot: "/src/pkg",
      exists: () => false,
    }),
    path.join(path.resolve("/src/pkg"), "data"),
  );
});

test("resolveElectronDataDir matches the portable beside-exe data layout", () => {
  const packagedDir = path.resolve("/Games/cloud-wuthering-waves-pc-client-win-x64");
  const appImage = path.resolve("/opt/cloud-wuthering-waves-pc-client.AppImage");
  const devRoot = path.resolve("/repo/cloud-wuthering-waves-pc-client");
  assert.equal(
    resolveElectronDataDir({
      envDir: "",
      appImage: "",
      isPackaged: true,
      executableDir: packagedDir,
      appPath: path.join(packagedDir, "resources", "app.asar"),
    }),
    path.join(packagedDir, "data"),
  );
  assert.equal(
    resolveElectronDataDir({
      envDir: "",
      appImage,
      isPackaged: true,
      executableDir: path.resolve("/tmp/.mount_x"),
      appPath: path.resolve("/tmp/.mount_x/resources/app.asar"),
    }),
    path.join(path.dirname(appImage), "data"),
  );
  assert.equal(
    resolveElectronDataDir({
      envDir: "",
      appImage: "",
      isPackaged: false,
      executableDir: path.resolve("/repo/node_modules/electron/dist"),
      appPath: devRoot,
    }),
    path.join(devRoot, "data"),
  );
  assert.equal(
    resolveElectronDataDir({
      envDir: "/custom-electron-data",
      appImage: "",
      isPackaged: true,
      executableDir: packagedDir,
      appPath: path.join(packagedDir, "resources", "app.asar"),
    }),
    path.resolve("/custom-electron-data"),
  );
  assert.throws(() => resolveElectronDataDir({ envDir: "", appImage: "", isPackaged: true }), /executableDir/);
  assert.throws(() => resolveElectronDataDir({ envDir: "", appImage: "", isPackaged: false }), /appPath/);
});

test("defaultSessionPath lives in <data dir>/session.json, not the user profile", () => {
  const dir = tempDir();
  const prevSession = process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
  delete process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
  try {
    setDataDir(dir);
    assert.equal(getDataDir(), path.resolve(dir));
    assert.equal(defaultSessionPath(), path.join(path.resolve(dir), "session.json"));
    assert.doesNotMatch(defaultSessionPath(), /\.cloud-wuwa-direct/);

    saveSession({
      sdkLogin: {
        token: "test-token",
        cuid: "test-cuid",
        sdk_openid: "test-openid",
        username: "tester",
        phone: "13800138000",
      },
    });
    assert.ok(fs.existsSync(path.join(path.resolve(dir), "session.json")));
    assert.equal(loadSession().sdkLogin.cuid, "test-cuid");

    process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION = path.join(dir, "override.json");
    assert.equal(defaultSessionPath(), path.join(dir, "override.json"));
  } finally {
    setDataDir(null);
    if (prevSession === undefined) delete process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION;
    else process.env.CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION = prevSession;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("getDataDir honors CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR when no configured dir is set", () => {
  const dir = tempDir();
  const custom = path.join(dir, "custom");
  try {
    setDataDir(null);
    withEnv("CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR", custom, () => {
      assert.equal(getDataDir(), custom);
      withEnv("CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION", undefined, () => {
        assert.equal(defaultSessionPath(), path.join(custom, "session.json"));
      });
    });
    withEnv("CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR", undefined, () => {
      assert.equal(getDataDir(), resolveDefaultDataDir());
      assert.equal(defaultSessionPath(), path.join(resolveDefaultDataDir(), "session.json"));
    });
  } finally {
    setDataDir(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
