'use strict';

const {
  app, BrowserWindow, Menu, dialog, shell, screen, powerSaveBlocker,
} = require('electron');
const fs = require('fs');
const path = require('path');

const APP_TITLE = '云·鸣潮桌面端';
const START_URL = 'https://mc.kurogames.com/cloud/';

// Links to these hosts open in the system browser instead of an in-app popup.
const EXTERNAL_HOSTS = new Set([
  'apps.apple.com',
  'itunes.apple.com',
  'download.kurogames.com',
  'beian.miit.gov.cn',
  'beian.mps.gov.cn',
  'www.beian.gov.cn',
  'kurogame.jobs.feishu.cn',
  'www.kurogames.com',
  'kurogames.com',
]);

const SMOKE_TIMEOUT_MS = 60000;
const SMOKE_MOUNT_WAIT_MS = 15000;

const COMMON_WEB_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: false,
  backgroundThrottling: false,
};

// Fixed resolution tiers only (720P minimum, 4K maximum). No custom sizes:
// the window is not user-resizable and maximize/fullscreen are blocked.
const RESOLUTIONS = [
  { key: '720p', label: '720P', width: 1280, height: 720 },
  { key: '900p', label: '900P', width: 1600, height: 900 },
  { key: '1080p', label: '1080P', width: 1920, height: 1080 },
  { key: '1200p', label: '1200P', width: 1920, height: 1200 },
  { key: '2160x1440', label: '2K 3:2', width: 2160, height: 1440 },
  { key: '1440p', label: '2K', width: 2560, height: 1440 },
  { key: '3440x1440', label: '2K 带鱼屏', width: 3440, height: 1440 },
  { key: '2160p', label: '4K', width: 3840, height: 2160 },
];
const DEFAULT_RESOLUTION_KEY = '1080p';
// Explicit max content size (covering the 4K tier) lifts Chromium's default
// screen-sized window limit, so higher tiers can exceed a smaller display.
const MAX_WIDTH = Math.max(...RESOLUTIONS.map((p) => p.width));
const MAX_HEIGHT = Math.max(...RESOLUTIONS.map((p) => p.height));

// Keep user data beside the main executable (portable layout) instead of on
// the system drive. Linux AppImage mounts the executable in a temporary
// read-only directory, so place the folder next to the .AppImage file instead.
function resolveDataDir() {
  const appImagePath = process.env.APPIMAGE;
  if (appImagePath) return path.join(path.dirname(appImagePath), 'data');
  if (app.isPackaged) return path.join(path.dirname(app.getPath('exe')), 'data');
  // Local `electron .` runs: keep data in the project root, not node_modules.
  return path.join(app.getAppPath(), 'data');
}

const DATA_DIR = resolveDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
app.setPath('userData', DATA_DIR);

// Parse `--smoke-test <file>`; used by CI to boot, load the site and exit.
let smokeFile = null;
for (let i = 0; i < process.argv.length; i++) {
  if (String(process.argv[i]).toLowerCase() === '--smoke-test') {
    const next = process.argv[i + 1];
    smokeFile = (next && !next.startsWith('--'))
      ? next
      : path.join(app.getPath('temp'), 'cloud-wuwa-smoke.txt');
    break;
  }
}

let mainWindow = null;
let powerBlockerId = null;
let loadedOnce = false;
let currentResolutionKey = DEFAULT_RESOLUTION_KEY;
let allowFullscreen = false;
let pendingResolution = null;

function oneLine(value) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim();
}

function buildUserAgent() {
  const chrome = process.versions.chrome || '120.0.0.0';
  let platformToken = 'X11; Linux x86_64';
  if (process.platform === 'win32') platformToken = 'Windows NT 10.0; Win64; x64';
  else if (process.platform === 'darwin') platformToken = 'Macintosh; Intel Mac OS X 10_15_7';
  return 'Mozilla/5.0 (' + platformToken + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + chrome + ' Safari/537.36';
}

// Present as plain Chrome instead of revealing the Electron token.
app.userAgentFallback = buildUserAgent();

// Keep Chromium autoplay policy permissive for the cloud streaming page.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch {
    return {};
  }
}

function saveSettings(settings) {
  if (smokeFile) return;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // Saving window state is best-effort.
  }
}

function getPreset(key) {
  const found = RESOLUTIONS.find((p) => p.key === key);
  return found || RESOLUTIONS.find((p) => p.key === DEFAULT_RESOLUTION_KEY);
}

function loadSavedResolutionKey() {
  const saved = loadSettings();
  return RESOLUTIONS.some((p) => p.key === saved.resolution) ? saved.resolution : DEFAULT_RESOLUTION_KEY;
}

function loadSavedFullscreen() {
  return loadSettings().fullscreen === true;
}

function centerWindowOnDisplay(win, display) {
  const area = display.workArea;
  const bounds = win.getBounds();
  const x = bounds.width >= area.width ? area.x : Math.round(area.x + (area.width - bounds.width) / 2);
  const y = bounds.height >= area.height ? area.y : Math.round(area.y + (area.height - bounds.height) / 2);
  win.setPosition(x, y);
}

function resizeToPreset(win, preset) {
  // Programmatic size change; the window remains non-user-resizable afterward.
  // Toggling resizable restores the 4K max-size constraints saved at creation.
  win.setResizable(true);
  win.setContentSize(preset.width, preset.height);
  win.setResizable(false);
}

function rebuildMenuSoon(win) {
  // Rebuild after the menu click handler returns so the checked item stays in sync.
  setImmediate(() => {
    if (win && !win.isDestroyed()) win.setMenu(buildWindowMenu(win));
  });
}

function applyPresetToWindow(win, preset, persist) {
  const display = screen.getDisplayMatching(win.getBounds());
  resizeToPreset(win, preset);
  currentResolutionKey = preset.key;
  centerWindowOnDisplay(win, display);
  if (persist) saveSettings({ resolution: preset.key });
  rebuildMenuSoon(win);
}

function leaveFullScreen(win) {
  if (!win || win.isDestroyed() || !win.isFullScreen()) return;
  // fullscreenable:false makes setFullScreen(false) a no-op; allow leaving
  // fullscreen temporarily so OS/WM-forced fullscreen cannot stick.
  win.setFullScreenable(true);
  win.setFullScreen(false);
  win.setFullScreenable(false);
}

function enterFullscreen(win, persist) {
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
  allowFullscreen = true;
  // Electron hides the menu bar in fullscreen; allow Alt to reveal it so the
  // user can pick another resolution to leave fullscreen.
  win.setAutoHideMenuBar(true);
  win.setFullScreenable(true);
  win.setFullScreen(true);
  if (persist) saveSettings({ resolution: currentResolutionKey, fullscreen: true });
  rebuildMenuSoon(win);
}

function applyResolution(win, key, persist) {
  if (!win || win.isDestroyed()) return;
  const preset = getPreset(key);
  if (win.isFullScreen()) {
    pendingResolution = { key: preset.key, persist };
    allowFullscreen = false;
    win.setAutoHideMenuBar(false);
    win.setFullScreen(false);
    return;
  }
  applyPresetToWindow(win, preset, persist);
}

function finishLeavingFullscreen(win) {
  allowFullscreen = false;
  win.setAutoHideMenuBar(false);
  win.setFullScreenable(false);
  if (win.isDestroyed()) return;
  win.setMenuBarVisibility(true);
  const pending = pendingResolution;
  pendingResolution = null;
  const preset = getPreset(pending ? pending.key : currentResolutionKey);
  const display = screen.getDisplayMatching(win.getBounds());
  resizeToPreset(win, preset);
  currentResolutionKey = preset.key;
  centerWindowOnDisplay(win, display);
  saveSettings({ resolution: preset.key });
  rebuildMenuSoon(win);
}

function buildWindowMenu(win) {
  const fullscreen = win.isFullScreen();
  const submenu = RESOLUTIONS.map((p) => ({
    label: p.label + ' (' + p.width + '×' + p.height + ')',
    type: 'radio',
    checked: !fullscreen && p.key === currentResolutionKey,
    click: () => applyResolution(win, p.key, true),
  }));
  submenu.push({ type: 'separator' });
  submenu.push({
    label: '全屏',
    type: 'checkbox',
    checked: fullscreen,
    click: () => {
      if (win.isDestroyed()) return;
      if (win.isFullScreen()) {
        applyResolution(win, currentResolutionKey, true);
      } else {
        enterFullscreen(win, true);
      }
    },
  });
  return Menu.buildFromTemplate([
    { label: '分辨率', submenu },
    {
      label: '刷新页面',
      click: () => {
        if (!win.isDestroyed()) win.webContents.reload();
      },
    },
  ]);
}

function windowIcon() {
  const iconPath = path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(iconPath) ? iconPath : undefined;
}

function baseWindowOptions(preset) {
  return {
    width: preset.width,
    height: preset.height,
    useContentSize: true,
    maxWidth: MAX_WIDTH,
    maxHeight: MAX_HEIGHT,
    // Start resizable so Electron's saved Linux size constraints are updated
    // when the menu bar is attached; resizeToPreset locks the window before show.
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#080a0e',
    title: APP_TITLE,
    icon: windowIcon(),
    webPreferences: { ...COMMON_WEB_PREFERENCES },
  };
}

function openExternal(url) {
  shell.openExternal(url).catch(() => {});
}

function isExternalHost(hostname) {
  return EXTERNAL_HOSTS.has(String(hostname || '').toLowerCase());
}

// Popup window.open handling: external hosts go to the system browser,
// in-app http(s) popups (login, top-up) get a normal child window sharing this app.
function handleWindowOpen(details) {
  const rawUrl = details && details.url ? details.url : '';
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { action: 'deny' };
  }

  if (parsed.protocol === 'about:') {
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        backgroundColor: '#080a0e',
        icon: windowIcon(),
        webPreferences: { ...COMMON_WEB_PREFERENCES },
      },
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { action: 'deny' };
  }

  if (isExternalHost(parsed.hostname)) {
    openExternal(rawUrl);
    return { action: 'deny' };
  }

  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      backgroundColor: '#080a0e',
      icon: windowIcon(),
      webPreferences: { ...COMMON_WEB_PREFERENCES },
    },
  };
}

function wireContents(contents) {
  contents.setWindowOpenHandler(handleWindowOpen);

  // The official page registers a beforeunload guard while a cloud game is
  // running. Allow reload/close to proceed instead of silently cancelling it.
  contents.on('will-prevent-unload', (event) => {
    event.preventDefault();
  });

  contents.on('will-navigate', (event, url) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol === 'devtools:' || parsed.protocol === 'about:') return;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      event.preventDefault();
      return;
    }
    if (isExternalHost(parsed.hostname)) {
      event.preventDefault();
      openExternal(url);
    }
  });
}

function wireWindowSizeHandlers(win) {
  // Keep the fixed preset size: undo any maximize/fullscreen attempt (HTML5 included).
  win.on('maximize', () => { if (!win.isDestroyed()) win.unmaximize(); });
  win.on('enter-full-screen', () => {
    if (win.isDestroyed()) return;
    if (!allowFullscreen) leaveFullScreen(win);
    else rebuildMenuSoon(win);
  });
  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) finishLeavingFullscreen(win);
  });
  win.on('enter-html-full-screen', () => {
    if (!allowFullscreen) leaveFullScreen(win);
    // The fixed window never enters native fullscreen for an HTML5 request, so
    // explicitly leave the page's HTML fullscreen state to keep the fixed layout.
    if (win.isDestroyed()) return;
    const wc = win.webContents;
    if (wc.isDestroyed()) return;
    const exitHtmlFullscreen = () => {
      if (win.isDestroyed() || wc.isDestroyed()) return;
      wc.executeJavaScript(
        '(() => { if (document.fullscreenElement && typeof document.exitFullscreen === "function") { return document.exitFullscreen().catch(() => {}); } })()'
      ).catch(() => {});
    };
    setImmediate(exitHtmlFullscreen);
    setTimeout(exitHtmlFullscreen, 250);
  });
}

function createMainWindow() {
  currentResolutionKey = loadSavedResolutionKey();
  const preset = getPreset(currentResolutionKey);
  const win = new BrowserWindow({
    ...baseWindowOptions(preset),
    show: false,
  });

  win.setMenu(buildWindowMenu(win));
  resizeToPreset(win, preset);
  centerWindowOnDisplay(win, screen.getPrimaryDisplay());
  wireWindowSizeHandlers(win);

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    // Closing the main window exits the app, including any login/top-up popups.
    for (const other of BrowserWindow.getAllWindows()) {
      try { other.close(); } catch { /* ignore */ }
    }
  });

  return win;
}

function startNormal() {
  const win = createMainWindow();
  mainWindow = win;
  win.show();
  if (loadSavedFullscreen()) enterFullscreen(win, false);

  try {
    powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  } catch {
    powerBlockerId = null;
  }

  const wc = win.webContents;

  wc.on('did-finish-load', () => {
    const current = wc.getURL();
    if (current && current !== 'about:blank') loadedOnce = true;
  });

  wc.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || loadedOnce) return;
    if (win.isDestroyed()) return;
    dialog.showMessageBox(win, {
      type: 'warning',
      title: APP_TITLE,
      message: '页面加载失败（' + (errorDescription || errorCode) + '）',
      detail: '请检查网络连接后重试。是否重新加载？',
      buttons: ['重试', '取消'],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0 && !win.isDestroyed()) {
        win.loadURL(START_URL).catch(() => {});
      }
    }).catch(() => {});
  });

  win.loadURL(START_URL).catch(() => {});
}

function startSmoke() {
  currentResolutionKey = DEFAULT_RESOLUTION_KEY;
  const preset = getPreset(currentResolutionKey);
  const win = new BrowserWindow({
    ...baseWindowOptions(preset),
    show: false,
  });
  wireWindowSizeHandlers(win);
  const menu = buildWindowMenu(win);
  win.setMenu(menu);
  resizeToPreset(win, preset);
  centerWindowOnDisplay(win, screen.getPrimaryDisplay());
  win.show();

  let done = false;
  let navPending = true;
  const timer = setTimeout(() => {
    finish('timeout=1\nexit_code=1\n', 1);
  }, SMOKE_TIMEOUT_MS);

  function finish(content, code) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try {
      fs.mkdirSync(path.dirname(smokeFile), { recursive: true });
      fs.writeFileSync(smokeFile, content, 'utf8');
    } catch (err) {
      console.error('[smoke] failed to write result:', err);
    }
    console.log('[smoke]\n' + content);
    app.exit(code);
  }

  function envLines() {
    return 'electron=' + process.versions.electron +
      '\nchrome=' + process.versions.chrome +
      '\nplatform=' + process.platform +
      '\narch=' + process.arch + '\n';
  }

  async function waitFor(predicate, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (done) return false;
      try {
        if (predicate()) return true;
      } catch {
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      return !!predicate();
    } catch {
      return false;
    }
  }

  async function pollAppMounted(wc) {
    const deadline = Date.now() + SMOKE_MOUNT_WAIT_MS;
    let mounted = false;
    while (Date.now() < deadline) {
      if (done) return;
      try {
        mounted = await wc.executeJavaScript(
          "(() => { const el = document.querySelector('#app'); return !!(el && el.children.length > 0); })()",
          true
        );
      } catch {
        mounted = false;
      }
      if (mounted) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (done) return;
    let gamepadApi = false;
    try {
      gamepadApi = await wc.executeJavaScript(
        "(() => { if (typeof navigator.getGamepads !== 'function') return false; const pads = navigator.getGamepads(); return !!pads && typeof pads.length === 'number'; })()",
        true
      );
    } catch {
      gamepadApi = false;
    }
    const resolutionIndex = menu.items.findIndex((item) => item.label === '分辨率');
    const refreshIndex = menu.items.findIndex((item) => item.label === '刷新页面');
    const resolutionMenu = resolutionIndex >= 0 ? menu.items[resolutionIndex] : null;
    const refreshItem = refreshIndex >= 0 ? menu.items[refreshIndex] : null;
    const submenuItems = resolutionMenu && resolutionMenu.submenu ? resolutionMenu.submenu.items : [];
    const radioItems = submenuItems.filter((item) => item.type === 'radio');
    const separatorItem = submenuItems[RESOLUTIONS.length];
    const fullscreenItem = submenuItems[RESOLUTIONS.length + 1];
    const expectedLabels = RESOLUTIONS.map((p) => p.label + ' (' + p.width + '×' + p.height + ')');
    const checkedPreset = getPreset(currentResolutionKey);
    const checkedLabel = checkedPreset.label + ' (' + checkedPreset.width + '×' + checkedPreset.height + ')';
    const menuOk = menu.items.length === 2 &&
      !!resolutionMenu &&
      !!resolutionMenu.submenu &&
      submenuItems.length === RESOLUTIONS.length + 2 &&
      radioItems.length === RESOLUTIONS.length &&
      radioItems.every((item, i) => item.type === 'radio' && item.label === expectedLabels[i]) &&
      radioItems.filter((item) => item.checked).length === 1 &&
      radioItems.some((item) => item.checked && item.label === checkedLabel) &&
      !!separatorItem && separatorItem.type === 'separator' &&
      !!fullscreenItem &&
      fullscreenItem.type === 'checkbox' &&
      fullscreenItem.label === '全屏' &&
      fullscreenItem.checked === false &&
      refreshIndex === resolutionIndex + 1 &&
      !!refreshItem &&
      refreshItem.type === 'normal' &&
      !refreshItem.submenu;
    const expectedDataDir = process.env.APPIMAGE
      ? path.join(path.dirname(process.env.APPIMAGE), 'data')
      : app.isPackaged
        ? path.join(path.dirname(app.getPath('exe')), 'data')
        : path.join(app.getAppPath(), 'data');
    const dataDirOk = path.resolve(app.getPath('userData')) === path.resolve(expectedDataDir);
    // Verify every fixed tier produces the exact requested content size on this platform.
    const tierParts = [];
    let tiersOk = true;
    for (const tier of RESOLUTIONS) {
      resizeToPreset(win, tier);
      const size = win.getContentSize();
      const got = size[0] + 'x' + size[1];
      tierParts.push(tier.key + ':' + got);
      if (size[0] !== tier.width || size[1] !== tier.height) tiersOk = false;
    }
    resizeToPreset(win, preset);
    let contentSize = '';
    try { contentSize = win.getContentSize().join('x'); } catch { /* ignore */ }
    // Exercise real fullscreen enter/exit via the shared window handlers.
    let fullscreenOk = false;
    try {
      enterFullscreen(win, false);
      const entered = await waitFor(() => !win.isDestroyed() && win.isFullScreen(), 2000);
      if (entered) {
        applyResolution(win, preset.key, false);
        fullscreenOk = await waitFor(() => !win.isDestroyed() && !win.isFullScreen() &&
          win.getContentSize()[0] === preset.width &&
          win.getContentSize()[1] === preset.height, 3000);
      } else if (!win.isDestroyed()) {
        allowFullscreen = false;
        win.setAutoHideMenuBar(false);
        win.setFullScreenable(false);
        win.setMenuBarVisibility(true);
      }
    } catch {
      fullscreenOk = false;
    }
    if (done) return;
    finish(
      'init_ok=1\n' +
      'navigation_ok=1\n' +
      'app_mounted=' + (mounted ? 'true' : 'false') + '\n' +
      'gamepad_api=' + (gamepadApi ? 'true' : 'false') + '\n' +
      'menu_ok=' + (menuOk ? 'true' : 'false') + '\n' +
      'data_dir_ok=' + (dataDirOk ? 'true' : 'false') + '\n' +
      'fullscreen_ok=' + (fullscreenOk ? 'true' : 'false') + '\n' +
      'user_data=' + oneLine(app.getPath('userData')) + '\n' +
      'url=' + oneLine(wc.getURL()) + '\n' +
      'title=' + oneLine(wc.getTitle()) + '\n' +
      'resolution=' + currentResolutionKey + '\n' +
      'content_size=' + contentSize + '\n' +
      'resolution_tiers=' + tierParts.join(',') + '\n' +
      'resolution_tiers_ok=' + (tiersOk ? 'true' : 'false') + '\n' +
      envLines() +
      'exit_code=0\n',
      0
    );
  }

  const wc = win.webContents;

  wc.once('did-finish-load', () => {
    if (!navPending || done) return;
    navPending = false;
    pollAppMounted(wc).catch((err) => {
      finish('init_ok=1\nnavigation_ok=1\nerror=' + oneLine(err && err.message) + '\n' + envLines() + 'exit_code=3\n', 3);
    });
  });

  wc.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || !navPending || done) return;
    navPending = false;
    finish(
      'init_ok=1\n' +
      'navigation_ok=0\n' +
      'error=' + oneLine(errorDescription || String(errorCode)) + '\n' +
      'url=' + oneLine(validatedURL || '') + '\n' +
      envLines() +
      'exit_code=2\n',
      2
    );
  });

  win.loadURL(START_URL).catch((err) => {
    if (!done) {
      navPending = false;
      finish(
        'init_ok=1\n' +
        'navigation_ok=0\n' +
        'error=' + oneLine(err && err.message ? err.message : String(err)) + '\n' +
        envLines() +
        'exit_code=2\n',
        2
      );
    }
  });
}

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
});

app.on('web-contents-created', (event, contents) => {
  wireContents(contents);
});

app.on('window-all-closed', () => {
  if (smokeFile) return;
  app.quit();
});

app.on('will-quit', () => {
  if (powerBlockerId !== null) {
    try { powerSaveBlocker.stop(powerBlockerId); } catch { /* ignore */ }
    powerBlockerId = null;
  }
});

const gotLock = smokeFile ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    if (smokeFile) startSmoke();
    else startNormal();
  }).catch((err) => {
    if (smokeFile) {
      try {
        fs.writeFileSync(
          smokeFile,
          'init_ok=0\nerror=' + oneLine(err && err.message ? err.message : String(err)) + '\nexit_code=1\n',
          'utf8'
        );
      } catch { /* ignore */ }
      app.exit(1);
    } else {
      dialog.showErrorBox(APP_TITLE, '启动失败：' + (err && err.message ? err.message : String(err)));
      app.quit();
    }
  });
}
