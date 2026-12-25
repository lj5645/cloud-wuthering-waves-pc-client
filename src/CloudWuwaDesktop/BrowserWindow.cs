using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CloudWuwaDesktop
{
    internal sealed class BrowserWindow : Form
    {
        private const string DefaultTitle = Program.DisplayName;
        private const string RuntimeDownloadUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
        private const int SmokeTimeoutMs = 60000;

        // Injected before any page script runs; forwards wrapper hotkeys to the host.
        private const string HotkeysScript = @"(function () {
  if (window.__cloudWuwaDesktopHotkeys) { return; }
  window.__cloudWuwaDesktopHotkeys = true;
  try {
    var bridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
    if (!bridge) { return; }
    window.addEventListener('keydown', function (e) {
      var key = e.key;
      if (key === 'F11' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault(); e.stopPropagation();
        bridge.postMessage('toggle-fullscreen');
      } else if (key === 'F5' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault(); e.stopPropagation();
        bridge.postMessage('reload');
      } else if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && key === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation();
        bridge.postMessage('back');
      } else if (key === 'F12' || (e.ctrlKey && e.shiftKey && (key === 'I' || key === 'i'))) {
        e.preventDefault(); e.stopPropagation();
        bridge.postMessage('devtools');
      }
    }, true);
  } catch (err) {}
})();";

        // Popup targets on these hosts open in the system browser instead of an in-app window.
        private static readonly string[] ExternalHosts =
        {
            "apps.apple.com",
            "itunes.apple.com",
            "download.kurogames.com",
            "beian.miit.gov.cn",
            "beian.mps.gov.cn",
            "www.beian.gov.cn",
            "kurogame.jobs.feishu.cn",
            "www.kurogames.com",
            "kurogames.com"
        };

        private readonly WebView2 _web;
        private readonly bool _isMain;
        private readonly string _smokeFile;
        private readonly AppSettings _settings;

        private CoreWebView2 _core;
        private Task _initTask;

        private bool _fullScreen;
        private bool _htmlFullScreen;
        private FormBorderStyle _savedBorderStyle = FormBorderStyle.Sizable;
        private FormWindowState _savedWindowState = FormWindowState.Normal;
        private Rectangle _savedBounds;

        private bool _loadedOnce;
        private bool _smokePending;
        private bool _smokeDone;
        private System.Windows.Forms.Timer _smokeTimer;

        public BrowserWindow(bool isMain, string smokeTestFile)
        {
            _isMain = isMain;
            _smokeFile = smokeTestFile;
            _settings = isMain ? AppSettings.Load() : new AppSettings();

            Text = DefaultTitle;
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(960, 600);
            Size = new Size(1280, 800);
            BackColor = Color.FromArgb(255, 8, 10, 14);
            Icon appIcon = LoadAppIcon();
            if (appIcon != null)
            {
                Icon = appIcon;
            }

            if (_settings.HasWindowBounds && IsUsableBounds(_settings.WindowBounds))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = _settings.WindowBounds;
                if (_settings.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                }
            }

            _web = new WebView2();
            _web.Dock = DockStyle.Fill;
            _web.DefaultBackgroundColor = Color.FromArgb(255, 8, 10, 14);
            _web.AllowExternalDrop = false;
            Controls.Add(_web);

            Shown += OnShown;
            FormClosing += OnFormClosing;
            FormClosed += OnFormClosed;
        }

        internal CoreWebView2 Core
        {
            get { return _core; }
        }

        private async void OnShown(object sender, EventArgs e)
        {
            if (_isMain)
            {
                NativeMethods.SetThreadExecutionState(
                    NativeMethods.ES_CONTINUOUS | NativeMethods.ES_SYSTEM_REQUIRED | NativeMethods.ES_DISPLAY_REQUIRED);
            }

            if (_smokeFile != null)
            {
                _smokeTimer = new System.Windows.Forms.Timer();
                _smokeTimer.Interval = SmokeTimeoutMs;
                _smokeTimer.Tick += delegate
                {
                    if (_smokeDone) return;
                    FinishSmoke("timeout=1\nexit_code=1\n", 1);
                };
                _smokeTimer.Start();
            }

            try
            {
                await EnsureCoreAsync();
                if (_isMain)
                {
                    NavigateToStart();
                }
            }
            catch (Exception ex)
            {
                if (_smokeFile != null)
                {
                    FinishSmoke("init_ok=0\nerror=" + OneLine(ex.Message) + "\nexit_code=1\n", 1);
                    return;
                }
                ShowInitError(ex);
            }
        }

        private Task EnsureCoreAsync()
        {
            if (_initTask == null)
            {
                _initTask = InitCoreAsync();
            }
            return _initTask;
        }

        private async Task InitCoreAsync()
        {
            CoreWebView2Environment env = await WebViewEnvironment.GetAsync();
            await _web.EnsureCoreWebView2Async(env);

            CoreWebView2 core = _web.CoreWebView2;
            if (core == null)
            {
                throw new InvalidOperationException("WebView2 控件未能创建浏览器实例。");
            }
            _core = core;

            CoreWebView2Settings s = core.Settings;
            s.AreDefaultContextMenusEnabled = false;
            s.AreDefaultScriptDialogsEnabled = true;
            s.AreDevToolsEnabled = true;
            s.AreBrowserAcceleratorKeysEnabled = false;
            s.IsStatusBarEnabled = false;
            s.IsZoomControlEnabled = false;
            s.IsPinchZoomEnabled = false;
            s.IsSwipeNavigationEnabled = false;
            s.IsPasswordAutosaveEnabled = false;
            s.IsGeneralAutofillEnabled = false;
            s.IsScriptEnabled = true;
            s.IsWebMessageEnabled = true;
            s.IsBuiltInErrorPageEnabled = true;

            core.NewWindowRequested += OnNewWindowRequested;
            core.WebMessageReceived += OnWebMessageReceived;
            core.WindowCloseRequested += OnWindowCloseRequested;
            core.DocumentTitleChanged += OnDocumentTitleChanged;
            core.ContainsFullScreenElementChanged += OnContainsFullScreenElementChanged;
            core.NavigationCompleted += OnNavigationCompleted;

            try
            {
                await core.AddScriptToExecuteOnDocumentCreatedAsync(HotkeysScript);
            }
            catch
            {
                // Hotkeys are optional; never block startup on script injection failure.
            }

            if (!string.IsNullOrWhiteSpace(core.DocumentTitle))
            {
                Text = core.DocumentTitle;
            }
        }

        private void NavigateToStart()
        {
            if (_core == null) return;
            if (_smokeFile != null)
            {
                _smokePending = true;
            }
            _core.Navigate(Program.StartUrl);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            HandleNewWindowRequested(e);
        }

        private async void HandleNewWindowRequested(CoreWebView2NewWindowRequestedEventArgs e)
        {
            try
            {
                e.Handled = true;
            }
            catch
            {
                return;
            }

            string uri = e.Uri ?? string.Empty;
            if (IsExternalUri(uri))
            {
                OpenInSystemBrowser(uri);
                return;
            }

            CoreWebView2Deferral deferral = null;
            BrowserWindow popup = null;
            try
            {
                deferral = e.GetDeferral();
                popup = new BrowserWindow(false, null);
                popup.Show();
                await popup.EnsureCoreAsync();

                CoreWebView2 popupCore = popup.Core;
                if (popupCore == null)
                {
                    throw new InvalidOperationException("弹出窗口的 WebView2 初始化失败。");
                }
                e.NewWindow = popupCore;
            }
            catch
            {
                if (popup != null)
                {
                    try
                    {
                        if (!popup.IsDisposed) popup.Close();
                    }
                    catch
                    {
                    }
                }
            }
            finally
            {
                if (deferral != null)
                {
                    try { deferral.Complete(); } catch { }
                }
            }
        }

        private static bool IsExternalUri(string uriString)
        {
            Uri uri;
            if (!Uri.TryCreate(uriString, UriKind.Absolute, out uri))
            {
                return false;
            }
            if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
            {
                return false;
            }
            string host = uri.Host.ToLowerInvariant();
            for (int i = 0; i < ExternalHosts.Length; i++)
            {
                if (string.Equals(host, ExternalHosts[i], StringComparison.Ordinal))
                {
                    return true;
                }
            }
            return false;
        }

        private static void OpenInSystemBrowser(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
                // Ignore: the system may have no default browser configured.
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message;
            try
            {
                message = e.TryGetWebMessageAsString();
            }
            catch
            {
                return;
            }
            if (string.IsNullOrEmpty(message) || _core == null)
            {
                return;
            }

            switch (message)
            {
                case "toggle-fullscreen":
                    ToggleFullScreen();
                    break;
                case "reload":
                    try { _core.Reload(); } catch { }
                    break;
                case "back":
                    try { if (_core.CanGoBack) _core.GoBack(); } catch { }
                    break;
                case "devtools":
                    try { _core.OpenDevToolsWindow(); } catch { }
                    break;
            }
        }

        private void ToggleFullScreen()
        {
            if (_fullScreen)
            {
                if (_core != null && _core.ContainsFullScreenElement)
                {
                    try
                    {
                        _ = _core.ExecuteScriptAsync(
                            "document.exitFullscreen && document.exitFullscreen().catch(function () {});");
                    }
                    catch
                    {
                    }
                }
                ExitFullScreen();
            }
            else
            {
                EnterFullScreen();
            }
        }

        private void EnterFullScreen()
        {
            if (_fullScreen)
            {
                return;
            }
            _fullScreen = true;
            _savedBorderStyle = FormBorderStyle;
            _savedWindowState = WindowState;
            _savedBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            if (_savedBounds.Width <= 0 || _savedBounds.Height <= 0)
            {
                _savedBounds = new Rectangle(0, 0, 1280, 800);
            }

            Screen screen = Screen.FromHandle(Handle);
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = screen.Bounds;
            if (_web != null)
            {
                _web.Focus();
            }
        }

        private void ExitFullScreen()
        {
            if (!_fullScreen)
            {
                return;
            }
            _fullScreen = false;
            FormBorderStyle = _savedBorderStyle;
            WindowState = FormWindowState.Normal;
            Bounds = _savedBounds;
            if (_savedWindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Maximized;
            }
            if (_web != null)
            {
                _web.Focus();
            }
        }

        private void OnContainsFullScreenElementChanged(object sender, object e)
        {
            bool htmlFullScreen = _core != null && _core.ContainsFullScreenElement;
            if (htmlFullScreen)
            {
                EnterFullScreen();
            }
            else if (_htmlFullScreen && _fullScreen)
            {
                ExitFullScreen();
            }
            _htmlFullScreen = htmlFullScreen;
        }

        private void OnDocumentTitleChanged(object sender, object e)
        {
            if (_core == null) return;
            string title = _core.DocumentTitle;
            if (!string.IsNullOrWhiteSpace(title))
            {
                Text = title;
            }
        }

        private void OnWindowCloseRequested(object sender, object e)
        {
            Close();
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (_smokeFile != null)
            {
                if (!_smokePending || _smokeDone)
                {
                    return;
                }
                _smokePending = false;

                if (e.IsSuccess)
                {
                    _ = RunSmokeDomCheckAsync();
                    return;
                }

                string url = _core != null ? _core.Source : string.Empty;
                string version = WebViewEnvironment.VersionString;
                FinishSmoke(
                    "init_ok=1\nnavigation_ok=0\nerror=" + OneLine(e.WebErrorStatus.ToString()) +
                    "\nurl=" + OneLine(url) + "\nwebview2=" + OneLine(version) + "\nexit_code=2\n",
                    2);
                return;
            }

            if (!_isMain || _core == null)
            {
                return;
            }
            if (e.IsSuccess)
            {
                string src = _core.Source ?? string.Empty;
                if (!string.Equals(src, "about:blank", StringComparison.OrdinalIgnoreCase) && src.Length > 0)
                {
                    _loadedOnce = true;
                }
                return;
            }
            if (_loadedOnce)
            {
                return;
            }

            CoreWebView2WebErrorStatus status = e.WebErrorStatus;
            if (!IsHandleCreated)
            {
                return;
            }
            try
            {
                BeginInvoke(new Action(delegate
                {
                    if (IsDisposed || _core == null) return;
                    string message = "页面加载失败（" + status + "）。\n\n请检查网络连接后重试。是否重新加载？";
                    DialogResult result = MessageBox.Show(
                        this, message, DefaultTitle, MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning);
                    if (result == DialogResult.Retry)
                    {
                        try { NavigateToStart(); } catch { }
                    }
                }));
            }
            catch
            {
            }
        }

        private async Task RunSmokeDomCheckAsync()
        {
            string mounted = "false";
            string hotkeys = "false";
            try
            {
                // Wait for the Vite SPA to render anything into #app.
                for (int i = 0; i < 30 && !_smokeDone && _core != null; i++)
                {
                    string result = await _core.ExecuteScriptAsync(
                        "(function(){var e=document.querySelector('#app');return !!(e && e.children.length>0);})()");
                    if (string.Equals(result, "true", StringComparison.OrdinalIgnoreCase))
                    {
                        mounted = "true";
                        break;
                    }
                    await Task.Delay(500);
                }

                if (!_smokeDone && _core != null)
                {
                    string result = await _core.ExecuteScriptAsync("window.__cloudWuwaDesktopHotkeys === true");
                    if (string.Equals(result, "true", StringComparison.OrdinalIgnoreCase))
                    {
                        hotkeys = "true";
                    }
                }
            }
            catch
            {
                // Leave the flags as false; the smoke result records what was confirmed.
            }

            if (_smokeDone)
            {
                return;
            }

            string url = _core != null ? _core.Source : string.Empty;
            string version = WebViewEnvironment.VersionString;
            FinishSmoke(
                "init_ok=1\nnavigation_ok=1\napp_mounted=" + mounted + "\nhotkeys=" + hotkeys +
                "\nurl=" + OneLine(url) + "\ntitle=" + OneLine(Text) +
                "\nwebview2=" + OneLine(version) + "\nexit_code=0\n",
                0);
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!_isMain || _smokeFile != null)
            {
                return;
            }
            try
            {
                Rectangle bounds;
                bool maximized;
                if (_fullScreen)
                {
                    bounds = _savedBounds;
                    maximized = _savedWindowState == FormWindowState.Maximized;
                }
                else
                {
                    bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                    maximized = WindowState == FormWindowState.Maximized;
                }
                if (bounds.Width > 0 && bounds.Height > 0)
                {
                    _settings.WindowBounds = bounds;
                    _settings.HasWindowBounds = true;
                    _settings.Maximized = maximized;
                    _settings.Save();
                }
            }
            catch
            {
                // Saving window state is best-effort.
            }
        }

        private void OnFormClosed(object sender, FormClosedEventArgs e)
        {
            if (_smokeTimer != null)
            {
                _smokeTimer.Stop();
                _smokeTimer.Dispose();
                _smokeTimer = null;
            }
            if (_isMain && _smokeFile == null)
            {
                NativeMethods.SetThreadExecutionState(NativeMethods.ES_CONTINUOUS);
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (_isMain && NativeMethods.ActivateMessage != 0 && (uint)m.Msg == NativeMethods.ActivateMessage)
            {
                RestoreAndActivate();
                return;
            }
            base.WndProc(ref m);
        }

        private void RestoreAndActivate()
        {
            try
            {
                if (WindowState == FormWindowState.Minimized)
                {
                    WindowState = FormWindowState.Normal;
                }
                Show();
                Activate();
                NativeMethods.SetForegroundWindow(Handle);
                if (_web != null)
                {
                    _web.Focus();
                }
            }
            catch
            {
            }
        }

        private void ShowInitError(Exception ex)
        {
            if (IsDisposed)
            {
                return;
            }
            string message =
                "无法初始化网页组件（Microsoft Edge WebView2）。\n\n" +
                "请确认系统已安装 WebView2 Runtime，然后重新启动本程序。\n" +
                "下载地址：" + RuntimeDownloadUrl + "\n\n" +
                "错误信息：" + ex.Message + "\n\n" +
                "是否现在打开下载页面？";
            DialogResult result = MessageBox.Show(
                this, message, DefaultTitle, MessageBoxButtons.YesNo, MessageBoxIcon.Error);
            if (result == DialogResult.Yes)
            {
                OpenInSystemBrowser(RuntimeDownloadUrl);
            }
        }

        private void FinishSmoke(string content, int exitCode)
        {
            if (_smokeDone)
            {
                return;
            }
            _smokeDone = true;
            if (_smokeTimer != null)
            {
                _smokeTimer.Stop();
            }
            try
            {
                WriteSmokeFile(content);
            }
            catch
            {
            }
            Environment.ExitCode = exitCode;
            if (IsHandleCreated)
            {
                try
                {
                    BeginInvoke(new Action(Close));
                    return;
                }
                catch
                {
                }
            }
            Close();
        }

        private void WriteSmokeFile(string content)
        {
            string dir = Path.GetDirectoryName(_smokeFile);
            if (!string.IsNullOrEmpty(dir))
            {
                Directory.CreateDirectory(dir);
            }
            File.WriteAllText(_smokeFile, content, new UTF8Encoding(false));
        }

        private static string OneLine(string value)
        {
            if (value == null) return string.Empty;
            return value.Replace("\r", " ").Replace("\n", " ").Trim();
        }

        private static bool IsUsableBounds(Rectangle bounds)
        {
            if (bounds.Width < 960 || bounds.Height < 600)
            {
                return false;
            }
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle overlap = Rectangle.Intersect(screen.WorkingArea, bounds);
                if (overlap.Width >= 120 && overlap.Height >= 120)
                {
                    return true;
                }
            }
            return false;
        }

        private static Icon LoadAppIcon()
        {
            try
            {
                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("CloudWuwaDesktop.app.ico"))
                {
                    if (stream != null)
                    {
                        return new Icon(stream);
                    }
                }
            }
            catch
            {
            }
            try
            {
                return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                return null;
            }
        }
    }
}
