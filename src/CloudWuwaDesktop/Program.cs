using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace CloudWuwaDesktop
{
    internal static class Program
    {
        public const string DisplayName = "云·鸣潮桌面端";
        public const string StartUrl = "https://mc.kurogames.com/cloud/";

        private const string MutexName = @"Local\CloudWuwaDesktop.SingleInstance";

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string smokeTestFile = null;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--smoke-test", StringComparison.OrdinalIgnoreCase))
                {
                    smokeTestFile = (i + 1 < args.Length && !args[i + 1].StartsWith("--", StringComparison.Ordinal))
                        ? args[i + 1]
                        : Path.Combine(Path.GetTempPath(), "cloud-wuwa-smoke.txt");
                    break;
                }
            }

            if (smokeTestFile != null)
            {
                var form = new BrowserWindow(true, smokeTestFile);
                Application.Run(form);
                return Environment.ExitCode;
            }

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    NativeMethods.ActivateExistingInstance();
                    return 0;
                }

                try
                {
                    Application.Run(new BrowserWindow(true, null));
                }
                finally
                {
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }

            return 0;
        }
    }
}
