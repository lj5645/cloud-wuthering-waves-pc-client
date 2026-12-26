// Native mouse confinement helper for the dedicated game window.
// The renderer cannot use browser Pointer Lock for this prototype (it would
// consume key/mouse behavior and capture the system cursor), so the Electron
// main process spawns this tiny helper and feeds it line commands on stdin:
//   lock <hwnd-hex>   confine the cursor to the game window client area
//   release           release the confinement (Ctrl+Alt toggle / window close)
//   quit              release and exit
// The helper also releases automatically when the window is hidden,
// minimized, not foreground, closed, or stdin reaches EOF.
// Built by CI with csc.exe /target:winexe (Windows 10+, .NET Framework 4.x).

using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

static class MouseLock
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT
    {
        public int X;
        public int Y;
    }

    const uint GA_ROOT = 2;
    const int POLL_MS = 25;

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool ClipCursor(IntPtr rect);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool ClipCursor(ref RECT rect);

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

    [DllImport("user32.dll")]
    static extern bool IsWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr hwnd);

    [DllImport("user32.dll")]
    static extern bool GetClientRect(IntPtr hwnd, out RECT rect);

    [DllImport("user32.dll")]
    static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);

    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    static readonly object Gate = new object();
    static IntPtr targetHwnd = IntPtr.Zero;
    static bool lockWanted = false;
    static bool quitRequested = false;

    static void EnableDpiAwareness()
    {
        try
        {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        }
        catch
        {
        }
        try
        {
            SetProcessDPIAware();
        }
        catch
        {
        }
    }

    static int Main(string[] args)
    {
        if (args != null && args.Length > 0)
        {
            if (args[0] == "--self-test") return 0;
            if (args[0] == "--help" || args[0] == "-h")
            {
                Console.WriteLine("CloudWuwaMouseLock: stdin commands lock <hwnd-hex> | release | quit");
                return 0;
            }
        }

        EnableDpiAwareness();

        Thread reader = new Thread(ReadCommands);
        reader.IsBackground = true;
        reader.Start();

        bool applied = false;
        RECT lastRect = new RECT();
        bool hadRect = false;

        try
        {
            while (true)
            {
                IntPtr hwnd;
                bool want;
                bool quit;
                lock (Gate)
                {
                    hwnd = targetHwnd;
                    want = lockWanted;
                    quit = quitRequested;
                }
                if (quit) break;

                RECT rect = new RECT();
                if (want && hwnd != IntPtr.Zero && TryComputeClientRect(hwnd, out rect))
                {
                    if (!applied || !hadRect || !SameRect(rect, lastRect))
                    {
                        ClipCursor(ref rect);
                        applied = true;
                        lastRect = rect;
                        hadRect = true;
                    }
                }
                else if (applied)
                {
                    ClipCursor(IntPtr.Zero);
                    applied = false;
                    hadRect = false;
                }
                Thread.Sleep(POLL_MS);
            }
        }
        finally
        {
            ClipCursor(IntPtr.Zero);
        }
        return 0;
    }

    static void ReadCommands()
    {
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                HandleCommand(line);
            }
        }
        catch
        {
            // stdin pipe closed / broken; treat as quit.
        }
        lock (Gate)
        {
            lockWanted = false;
            targetHwnd = IntPtr.Zero;
            quitRequested = true;
        }
    }

    static void HandleCommand(string raw)
    {
        string line = (raw ?? "").Trim();
        if (line.Length == 0) return;
        string[] parts = line.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        string command = parts[0].ToLowerInvariant();
        if (command == "quit")
        {
            lock (Gate)
            {
                lockWanted = false;
                targetHwnd = IntPtr.Zero;
                quitRequested = true;
            }
            return;
        }
        if (command == "release")
        {
            lock (Gate)
            {
                lockWanted = false;
                targetHwnd = IntPtr.Zero;
            }
            return;
        }
        if (command == "lock" && parts.Length >= 2)
        {
            ulong value;
            if (!ulong.TryParse(parts[1], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value)) return;
            IntPtr hwnd = new IntPtr(unchecked((long)value));
            if (hwnd == IntPtr.Zero) return;
            lock (Gate)
            {
                targetHwnd = hwnd;
                lockWanted = true;
            }
        }
    }

    static bool SameRect(RECT a, RECT b)
    {
        return a.Left == b.Left && a.Top == b.Top && a.Right == b.Right && a.Bottom == b.Bottom;
    }

    static bool TryComputeClientRect(IntPtr hwnd, out RECT clip)
    {
        clip = new RECT();
        try
        {
            if (!IsWindow(hwnd)) return false;
            if (!IsWindowVisible(hwnd)) return false;
            if (IsIconic(hwnd)) return false;
            IntPtr foreground = GetForegroundWindow();
            if (foreground == IntPtr.Zero) return false;
            if (foreground != hwnd && GetAncestor(foreground, GA_ROOT) != hwnd) return false;

            RECT client;
            if (!GetClientRect(hwnd, out client)) return false;
            int width = client.Right - client.Left;
            int height = client.Bottom - client.Top;
            if (width <= 0 || height <= 0) return false;

            POINT origin = new POINT();
            origin.X = 0;
            origin.Y = 0;
            if (!ClientToScreen(hwnd, ref origin)) return false;

            clip.Left = origin.X;
            clip.Top = origin.Y;
            clip.Right = origin.X + width;
            clip.Bottom = origin.Y + height;
            return clip.Right > clip.Left && clip.Bottom > clip.Top;
        }
        catch
        {
            return false;
        }
    }
}
