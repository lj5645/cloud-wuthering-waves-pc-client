using System;
using System.Runtime.InteropServices;

namespace CloudWuwaDesktop
{
    internal static class NativeMethods
    {
        public const uint ES_CONTINUOUS = 0x80000000;
        public const uint ES_SYSTEM_REQUIRED = 0x00000001;
        public const uint ES_DISPLAY_REQUIRED = 0x00000002;

        private const uint HWND_BROADCAST = 0xFFFF;
        private static readonly uint ActivateInstanceMessage = RegisterWindowMessage("CloudWuwaDesktop.ActivateInstance");

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern uint SetThreadExecutionState(uint esFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint RegisterWindowMessage(string lpString);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        public static uint ActivateMessage
        {
            get { return ActivateInstanceMessage; }
        }

        public static void ActivateExistingInstance()
        {
            if (ActivateInstanceMessage != 0)
            {
                PostMessage(new IntPtr(HWND_BROADCAST), ActivateInstanceMessage, IntPtr.Zero, IntPtr.Zero);
            }
        }
    }
}
