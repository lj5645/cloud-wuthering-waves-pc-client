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

// Keep user data in a stable directory independent of productName casing.
app.setPath('userData', path.join(app.getPath('appData'), 'CloudWuwaDesktop'));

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
let savedMaximized = false;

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

function isUsableBounds(bounds) {
  if (!bounds) return false;
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  if (width < 960 || height < 600) return false;
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    const ix = Math.min(area.x + area.width, x + width) - Math.max(area.x, x);
    const iy = Math.min(area.y + area.height, y + height) - Math.max(area.y, y);
    return ix >= 120 && iy >= 120;
  });
}

function windowIcon() {
  const iconPath = path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(iconPath) ? iconPath : undefined;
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
        autoHideMenuBar: true,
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
      autoHideMenuBar: true,
      backgroundColor: '#080a0e',
      icon: windowIcon(),
      webPreferences: { ...COMMON_WEB_PREFERENCES },
    },
  };
}

function wireContents(contents) {
  contents.setWindowOpenHandler(handleWindowOpen);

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

  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const win = BrowserWindow.fromWebContents(contents);
    if (!win) return; // DevTools webContents
    const ctrl = !!input.control;
    const alt = !!input.alt;
    const shift = !!input.shift;
    const meta = !!input.meta;

    if (input.key === 'F11' && !ctrl && !alt && !shift && !meta) {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (input.key === 'F5' && !ctrl && !alt && !shift && !meta) {
      event.preventDefault();
      contents.reload();
      return;
    }
    if (input.key === 'ArrowLeft' && alt && !ctrl && !shift && !meta) {
      event.preventDefault();
      if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
      return;
    }
    if (input.key === 'F12' || (ctrl && shift && (input.key === 'I' || input.key === 'i'))) {
      event.preventDefault();
      try { contents.toggleDevTools(); } catch { /* ignore */ }
    }
  });

  contents.on('context-menu', (event, params) => {
    const win = BrowserWindow.fromWebContents(contents);
    if (!win) return;
    const flags = params.editFlags || {};
    const template = [];
    if (params.isEditable) {
      template.push({ label: '撤销', role: 'undo', enabled: !!flags.canUndo });
      template.push({ type: 'separator' });
      template.push({ label: '剪切', role: 'cut', enabled: !!flags.canCut });
      template.push({ label: '复制', role: 'copy', enabled: !!flags.canCopy });
      template.push({ label: '粘贴', role: 'paste', enabled: !!flags.canPaste });
      template.push({ label: '全选', role: 'selectAll', enabled: !!flags.canSelectAll });
    } else if (params.selectionText && params.selectionText.length > 0) {
      template.push({ label: '复制', role: 'copy', enabled: !!flags.canCopy });
    }
    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: win });
    }
  });
}

function createMainWindow() {
  const saved = loadSettings();
  const options = {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#080a0e',
    title: APP_TITLE,
    autoHideMenuBar: true,
    icon: windowIcon(),
    webPreferences: { ...COMMON_WEB_PREFERENCES },
  };
  if (isUsableBounds(saved.bounds)) {
    options.x = saved.bounds.x;
    options.y = saved.bounds.y;
    options.width = saved.bounds.width;
    options.height = saved.bounds.height;
  }

  const win = new BrowserWindow(options);
  win.setMenuBarVisibility(false);

  savedMaximized = !!saved.maximized;
  if (isUsableBounds(saved.bounds) && savedMaximized) win.maximize();

  win.on('maximize', () => { if (!win.isFullScreen()) savedMaximized = true; });
  win.on('unmaximize', () => { if (!win.isFullScreen()) savedMaximized = false; });
  win.on('close', () => {
    if (win.isFullScreen()) return;
    savedMaximized = win.isMaximized();
    try {
      const b = win.getNormalBounds();
      saveSettings({
        bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
        maximized: savedMaximized,
      });
    } catch {
      // ignore
    }
  });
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
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: '#080a0e',
    title: APP_TITLE,
    autoHideMenuBar: true,
    webPreferences: { ...COMMON_WEB_PREFERENCES },
  });
  win.setMenuBarVisibility(false);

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
    finish(
      'init_ok=1\n' +
      'navigation_ok=1\n' +
      'app_mounted=' + (mounted ? 'true' : 'false') + '\n' +
      'url=' + oneLine(wc.getURL()) + '\n' +
      'title=' + oneLine(wc.getTitle()) + '\n' +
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
