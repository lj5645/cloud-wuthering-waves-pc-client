// Minimal contextBridge API. The renderer never gets ipcRenderer, Node, or
// credentials; only the main-process safe state and started sdkData.
const { contextBridge, ipcRenderer } = require("electron");

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld("wuwaDirect", {
  getState: () => invoke("app:get-state"),
  loginSendCode: (payload) => invoke("login:send-code", payload),
  loginVerify: (payload) => invoke("login:verify", payload),
  importLoginJson: (payload) => invoke("session:import-json", payload),
  importLoginFile: () => invoke("session:import-file"),
  logout: () => invoke("session:logout"),
  getWallet: () => invoke("wallet:get"),
  getGameLoginBridge: () => invoke("game:get-login-bridge"),
  getGameBootstrap: () => invoke("game:get-bootstrap"),
  reportGameStatus: (payload) => invoke("game:report-status", payload),
  reportGameQuality: (payload) => invoke("game:report-quality", payload),
  reportGameFps: (payload) => invoke("game:report-fps", payload),
  reportGameSuperResolution: (payload) => invoke("game:report-super-resolution", payload),
  writeClipboardText: (text) => invoke("game:write-clipboard", { text }),
  notifyGameClosed: (payload) => ipcRenderer.send("game:notify-closed", payload),
  focusGameWindow: () => invoke("game:focus-window"),
  setMouseLock: (payload) => invoke("game:set-mouse-lock", payload),
  updateMouseLockRect: (payload) => invoke("game:update-mouse-lock-rect", payload),
  requestStopGame: (payload) => invoke("game:request-stop", payload),
  startGame: (payload) => invoke("game:start", payload),
  cancelStart: () => invoke("game:cancel-start"),
  setFullscreen: (flag) => invoke("window:set-fullscreen", { flag: Boolean(flag) }),
  log: (line) => ipcRenderer.send("app:log", String(line ?? "")),
  onGameEvent: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("game:event", (_event, payload) => {
      try {
        callback(payload);
      } catch {
        // listener errors must not break the bridge
      }
    });
  },
  onWindowEvent: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("window:event", (_event, payload) => {
      try {
        callback(payload);
      } catch {
        // ignore
      }
    });
  },
});
