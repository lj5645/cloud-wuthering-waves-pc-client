using System;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace CloudWuwaDesktop
{
    internal static class WebViewEnvironment
    {
        private static readonly object Gate = new object();
        private static Task<CoreWebView2Environment> _task;
        private static string _version = string.Empty;

        public static string UserDataFolder
        {
            get { return Path.Combine(AppSettings.DataDirectory, "WebView2"); }
        }

        public static string VersionString
        {
            get { return _version; }
        }

        public static Task<CoreWebView2Environment> GetAsync()
        {
            lock (Gate)
            {
                if (_task == null || _task.IsFaulted || _task.IsCanceled)
                {
                    _task = CreateAsync();
                }
                return _task;
            }
        }

        private static async Task<CoreWebView2Environment> CreateAsync()
        {
            string folder = UserDataFolder;
            Directory.CreateDirectory(folder);
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, folder, options);
            try
            {
                _version = env.BrowserVersionString ?? string.Empty;
            }
            catch
            {
            }
            return env;
        }
    }
}
