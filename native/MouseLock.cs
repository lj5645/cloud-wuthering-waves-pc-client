// Native mouse-capture helper for the dedicated game window.
// The renderer cannot use browser Pointer Lock for this prototype (Esc is the
// in-game menu key and Alt is the in-game show-cursor key), so the Electron
// main process spawns this tiny helper and feeds it line commands on stdin:
//   lock <hwnd-hex> [left top right bottom [relative|absolute]]
//       confine the cursor to the game video content rect (normalized client
//       fractions, excluding the 48px toolbar and any letterbox)
//       relative (default): pin the cursor to the rect center on every tick and
//         stream raw relative mouse deltas on stdout for camera look
//       absolute: confine the cursor without recentering or raw capture so the
//         cloud-rendered cursor (OnCursorData show) can move normally
//   release           release clip/capture (Win+Shift toggle / window close)
//   quit              release and exit
// Raw Input (WM_INPUT) keeps reporting relative lLastX/lLastY in relative mode
// while the cursor is pinned to the picture center, so camera movement never
// stops at the window/screen border, the hidden cursor never drifts toward an
// edge, and releasing the lock leaves the cursor at the center of the picture.
// stdout lines are: delta <dx> <dy>
// Pending deltas are flushed on a short one-shot 4ms timer armed by WM_INPUT
// (immediate when a single input arrives), while a slower 25ms timer verifies
// focus/clip state and recenters the hidden cursor. lock/release commands post
// an immediate tick so mode switches (OnCursorData show/hide) take effect at
// once instead of waiting for the next timer tick. The raw input buffer is
// allocated once to avoid per-event heap allocations under load.
// The helper also releases automatically when the window is hidden,
// minimized, not foreground, closed, or stdin reaches EOF.
// Built by CI with csc.exe /target:winexe (Windows 10+, .NET Framework 4.x).

using System;
using System.Diagnostics;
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

    [StructLayout(LayoutKind.Sequential)]
    struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
        public uint lPrivate;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WNDCLASSEX
    {
        public uint cbSize;
        public uint style;
        public IntPtr lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public IntPtr lpszMenuName;
        public IntPtr lpszClassName;
        public IntPtr hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RAWINPUTDEVICE
    {
        public ushort usUsagePage;
        public ushort usUsage;
        public uint dwFlags;
        public IntPtr hwndTarget;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RAWINPUTHEADER
    {
        public uint dwType;
        public uint dwSize;
        public IntPtr hDevice;
        public IntPtr wParam;
    }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate IntPtr WndProcDelegate(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    const uint GA_ROOT = 2;
    const int TICK_MS = 25;
    const int FLUSH_MS = 4;
    const uint RAWINPUT_BUFFER_SIZE = 512;
    const uint WM_INPUT = 0x00FF;
    const uint WM_TIMER = 0x0113;
    const uint WM_APP_TICK = 0x8001;
    const uint RID_INPUT = 0x10000003;
    const uint RIDEV_INPUTSINK = 0x00000100;
    const int MOUSE_MOVE_ABSOLUTE = 0x0001;
    const long MAX_DELTA = 1000000;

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

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr GetModuleHandle(string moduleName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern ushort RegisterClassEx(ref WNDCLASSEX windowClass);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowEx(
        uint exStyle,
        string className,
        string windowName,
        uint style,
        int x,
        int y,
        int width,
        int height,
        IntPtr parent,
        IntPtr menu,
        IntPtr instance,
        IntPtr param);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr DefWindowProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetTimer(IntPtr hwnd, IntPtr id, uint elapse, IntPtr timerFunc);

    [DllImport("user32.dll")]
    static extern bool KillTimer(IntPtr hwnd, IntPtr id);

    [DllImport("user32.dll", SetLastError = true)]
    static extern int GetMessage(out MSG msg, IntPtr hwnd, uint filterMin, uint filterMax);

    [DllImport("user32.dll")]
    static extern bool TranslateMessage(ref MSG msg);

    [DllImport("user32.dll")]
    static extern IntPtr DispatchMessage(ref MSG msg);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern void PostQuitMessage(int exitCode);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices, uint count, uint size);

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetRawInputData(
        IntPtr rawInput,
        uint command,
        IntPtr data,
        ref uint size,
        uint headerSize);

    [DllImport("winmm.dll")]
    static extern uint timeBeginPeriod(uint milliseconds);

    [DllImport("winmm.dll")]
    static extern uint timeEndPeriod(uint milliseconds);

    static readonly object Gate = new object();
    static IntPtr targetHwnd = IntPtr.Zero;
    static bool lockWanted = false;
    static bool quitRequested = false;
    static bool captureActive = false;
    static bool relativeMode = true;
    static double rectLeft = 0.0;
    static double rectTop = 0.0;
    static double rectRight = 1.0;
    static double rectBottom = 1.0;
    static long pendingDx = 0;
    static long pendingDy = 0;
    static WndProcDelegate wndProcDelegate = null;
    static IntPtr classNamePtr = IntPtr.Zero;
    static IntPtr sinkWindow = IntPtr.Zero;
    static IntPtr rawBuffer = IntPtr.Zero;
    static bool flushTimerArmed = false;
    static readonly Stopwatch FlushClock = Stopwatch.StartNew();
    static long lastFlushMs = 0;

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
                Console.WriteLine("CloudWutheringWavesMouseLock: stdin commands lock <hwnd-hex> [left top right bottom [relative|absolute]] | release | quit; stdout delta <dx> <dy>");
                return 0;
            }
        }

        EnableDpiAwareness();
        timeBeginPeriod(1);
        try
        {
            rawBuffer = Marshal.AllocHGlobal((int)RAWINPUT_BUFFER_SIZE);
            if (rawBuffer == IntPtr.Zero)
            {
                Console.Error.WriteLine("CloudWutheringWavesMouseLock: failed to allocate raw input buffer");
                return 2;
            }
            if (!CreateSinkWindow())
            {
                Console.Error.WriteLine("CloudWutheringWavesMouseLock: failed to create raw input sink");
                return 2;
            }

            Thread reader = new Thread(ReadCommands);
            reader.IsBackground = true;
            reader.Start();

            MSG msg;
            int result;
            while ((result = GetMessage(out msg, IntPtr.Zero, 0, 0)) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
        }
        finally
        {
            ClipCursor(IntPtr.Zero);
            if (sinkWindow != IntPtr.Zero)
            {
                KillTimer(sinkWindow, new IntPtr(1));
                KillTimer(sinkWindow, new IntPtr(2));
            }
            if (rawBuffer != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(rawBuffer);
                rawBuffer = IntPtr.Zero;
            }
            if (classNamePtr != IntPtr.Zero) Marshal.FreeHGlobal(classNamePtr);
            timeEndPeriod(1);
        }
        return 0;
    }

    static bool CreateSinkWindow()
    {
        IntPtr instance = GetModuleHandle(null);
        if (instance == IntPtr.Zero) return false;
        classNamePtr = Marshal.StringToHGlobalUni("CloudWutheringWavesMouseLockRawSink");
        if (classNamePtr == IntPtr.Zero) return false;
        wndProcDelegate = new WndProcDelegate(WndProc);

        WNDCLASSEX windowClass = new WNDCLASSEX();
        windowClass.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEX));
        windowClass.style = 0;
        windowClass.lpfnWndProc = Marshal.GetFunctionPointerForDelegate(wndProcDelegate);
        windowClass.cbClsExtra = 0;
        windowClass.cbWndExtra = 0;
        windowClass.hInstance = instance;
        windowClass.hIcon = IntPtr.Zero;
        windowClass.hCursor = IntPtr.Zero;
        windowClass.hbrBackground = IntPtr.Zero;
        windowClass.lpszMenuName = IntPtr.Zero;
        windowClass.lpszClassName = classNamePtr;
        windowClass.hIconSm = IntPtr.Zero;

        ushort atom = RegisterClassEx(ref windowClass);
        if (atom == 0) return false;

        sinkWindow = CreateWindowEx(
            0,
            "CloudWutheringWavesMouseLockRawSink",
            "CloudWutheringWavesMouseLockRawSink",
            0,
            0,
            0,
            0,
            0,
            IntPtr.Zero,
            IntPtr.Zero,
            instance,
            IntPtr.Zero);
        if (sinkWindow == IntPtr.Zero) return false;

        RAWINPUTDEVICE[] devices = new RAWINPUTDEVICE[1];
        devices[0].usUsagePage = 0x01;
        devices[0].usUsage = 0x02;
        devices[0].dwFlags = RIDEV_INPUTSINK;
        devices[0].hwndTarget = sinkWindow;
        if (!RegisterRawInputDevices(devices, 1, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE)))) return false;
        if (SetTimer(sinkWindow, new IntPtr(1), (uint)TICK_MS, IntPtr.Zero) == IntPtr.Zero) return false;
        return true;
    }

    static IntPtr WndProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        if (msg == WM_INPUT)
        {
            HandleRawInput(lParam);
            return IntPtr.Zero;
        }
        if (msg == WM_APP_TICK)
        {
            Tick();
            return IntPtr.Zero;
        }
        if (msg == WM_TIMER)
        {
            if (wParam.ToInt64() == 2) FlushPendingDeltas();
            else Tick();
            return IntPtr.Zero;
        }
        return DefWindowProc(hwnd, msg, wParam, lParam);
    }

    static void HandleRawInput(IntPtr rawInput)
    {
        lock (Gate)
        {
            if (!captureActive) return;
        }
        uint headerSize = (uint)Marshal.SizeOf(typeof(RAWINPUTHEADER));
        uint size = RAWINPUT_BUFFER_SIZE;
        uint copied = GetRawInputData(rawInput, RID_INPUT, rawBuffer, ref size, headerSize);
        if (copied == uint.MaxValue || copied == 0 || size < headerSize + 20) return;
        if (Marshal.ReadInt32(rawBuffer, 0) != 0) return; // RIM_TYPEMOUSE

        int mouseOffset = (int)headerSize;
        int flags = Marshal.ReadInt16(rawBuffer, mouseOffset);
        if ((flags & MOUSE_MOVE_ABSOLUTE) != 0) return;
        int dx = Marshal.ReadInt32(rawBuffer, mouseOffset + 12);
        int dy = Marshal.ReadInt32(rawBuffer, mouseOffset + 16);
        if (dx == 0 && dy == 0) return;

        lock (Gate)
        {
            if (!captureActive) return;
            pendingDx += dx;
            pendingDy += dy;
        }
        if (FlushClock.ElapsedMilliseconds - lastFlushMs >= FLUSH_MS)
        {
            // Flush from WM_INPUT itself so a steady stream of high-rate
            // raw input can never starve the low-priority WM_TIMER message.
            FlushPendingDeltas();
        }
        else if (!flushTimerArmed)
        {
            if (SetTimer(sinkWindow, new IntPtr(2), (uint)FLUSH_MS, IntPtr.Zero) != IntPtr.Zero)
            {
                flushTimerArmed = true;
            }
            else
            {
                FlushPendingDeltas();
            }
        }
    }

    static void DisarmFlushTimer()
    {
        if (!flushTimerArmed) return;
        if (sinkWindow != IntPtr.Zero) KillTimer(sinkWindow, new IntPtr(2));
        flushTimerArmed = false;
    }

    static void FlushPendingDeltas()
    {
        DisarmFlushTimer();
        lastFlushMs = FlushClock.ElapsedMilliseconds;
        long dx = 0;
        long dy = 0;
        lock (Gate)
        {
            if (!captureActive || !lockWanted || !relativeMode || targetHwnd == IntPtr.Zero)
            {
                pendingDx = 0;
                pendingDy = 0;
                return;
            }
            dx = pendingDx;
            dy = pendingDy;
            pendingDx = 0;
            pendingDy = 0;
        }
        if (dx == 0 && dy == 0) return;
        if (dx > MAX_DELTA) dx = MAX_DELTA;
        else if (dx < -MAX_DELTA) dx = -MAX_DELTA;
        if (dy > MAX_DELTA) dy = MAX_DELTA;
        else if (dy < -MAX_DELTA) dy = -MAX_DELTA;
        Console.Out.WriteLine(
            "delta " + dx.ToString(CultureInfo.InvariantCulture) + " " + dy.ToString(CultureInfo.InvariantCulture));
        Console.Out.Flush();
    }

    static void Tick()
    {
        IntPtr hwnd;
        bool want;
        bool quit;
        bool relative;
        double left;
        double top;
        double right;
        double bottom;
        lock (Gate)
        {
            hwnd = targetHwnd;
            want = lockWanted;
            quit = quitRequested;
            relative = relativeMode;
            left = rectLeft;
            top = rectTop;
            right = rectRight;
            bottom = rectBottom;
        }
        if (quit)
        {
            lock (Gate)
            {
                captureActive = false;
                pendingDx = 0;
                pendingDy = 0;
            }
            ClipCursor(IntPtr.Zero);
            PostQuitMessage(0);
            return;
        }

        RECT rect = new RECT();
        if (want && hwnd != IntPtr.Zero && TryComputeVideoRect(hwnd, left, top, right, bottom, out rect))
        {
            if (!applied || !hadRect || !SameRect(rect, lastRect))
            {
                ClipCursor(ref rect);
                applied = true;
                lastRect = rect;
                hadRect = true;
            }
            // Relative camera mode (OnCursorData hide): Raw Input carries the
            // movement, so pin the hidden OS cursor to the center of the
            // picture every tick; it then never drifts toward an edge, and
            // Win+Shift always reveals it at the center. Absolute cloud-cursor
            // mode (OnCursorData show) only confines the cursor: never
            // recenter and never capture raw deltas.
            appliedRelative = relative;
            if (relative)
            {
                CenterCursor(rect);
            }

            lock (Gate)
            {
                if (relative)
                {
                    captureActive = true;
                }
                else
                {
                    captureActive = false;
                    pendingDx = 0;
                    pendingDy = 0;
                }
            }
            if (!relative)
            {
                DisarmFlushTimer();
            }
        }
        else
        {
            lock (Gate)
            {
                captureActive = false;
                pendingDx = 0;
                pendingDy = 0;
            }
            DisarmFlushTimer();
            if (applied)
            {
                // Explicit release after relative capture: put the cursor back
                // at the center before unclipping so Win+Shift does not reveal
                // it at the picture/screen edge. Auto-release on focus loss
                // (want still true) leaves the cursor untouched for the other app.
                if (!want && appliedRelative) CenterCursor(lastRect);
                ClipCursor(IntPtr.Zero);
                applied = false;
                hadRect = false;
                appliedRelative = false;
            }
        }
    }

    static bool applied = false;
    static bool appliedRelative = false;
    static bool hadRect = false;
    static RECT lastRect = new RECT();

    static void CenterCursor(RECT rect)
    {
        int centerX = rect.Left + (rect.Right - rect.Left) / 2;
        int centerY = rect.Top + (rect.Bottom - rect.Top) / 2;
        SetCursorPos(centerX, centerY);
    }

    static void PostTick()
    {
        // Run Tick on the UI thread right away instead of waiting up to
        // TICK_MS: a mode switch or release must recenter/capture immediately.
        if (sinkWindow != IntPtr.Zero) PostMessage(sinkWindow, WM_APP_TICK, IntPtr.Zero, IntPtr.Zero);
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
            captureActive = false;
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
                captureActive = false;
                quitRequested = true;
            }
            PostTick();
            return;
        }
        if (command == "release")
        {
            lock (Gate)
            {
                lockWanted = false;
                targetHwnd = IntPtr.Zero;
                captureActive = false;
                pendingDx = 0;
                pendingDy = 0;
            }
            PostTick();
            return;
        }
        if (command == "lock" && parts.Length >= 2)
        {
            ulong value;
            if (!ulong.TryParse(parts[1], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value)) return;
            IntPtr hwnd = new IntPtr(unchecked((long)value));
            if (hwnd == IntPtr.Zero) return;

            double left = 0.0;
            double top = 0.0;
            double right = 1.0;
            double bottom = 1.0;
            if (parts.Length >= 6)
            {
                double parsedLeft;
                double parsedTop;
                double parsedRight;
                double parsedBottom;
                if (TryParseRatio(parts[2], out parsedLeft) &&
                    TryParseRatio(parts[3], out parsedTop) &&
                    TryParseRatio(parts[4], out parsedRight) &&
                    TryParseRatio(parts[5], out parsedBottom))
                {
                    parsedLeft = Clamp01(parsedLeft);
                    parsedTop = Clamp01(parsedTop);
                    parsedRight = Clamp01(parsedRight);
                    parsedBottom = Clamp01(parsedBottom);
                    if (parsedRight - parsedLeft >= 0.01 && parsedBottom - parsedTop >= 0.01)
                    {
                        left = parsedLeft;
                        top = parsedTop;
                        right = parsedRight;
                        bottom = parsedBottom;
                    }
                }
            }

            bool relative = true;
            if (parts.Length >= 7)
            {
                string mode = parts[6].ToLowerInvariant();
                if (mode == "absolute") relative = false;
            }

            lock (Gate)
            {
                if (targetHwnd != hwnd || !relative) captureActive = false;
                targetHwnd = hwnd;
                lockWanted = true;
                rectLeft = left;
                rectTop = top;
                rectRight = right;
                rectBottom = bottom;
                relativeMode = relative;
                pendingDx = 0;
                pendingDy = 0;
            }
            PostTick();
        }
    }

    static bool TryParseRatio(string text, out double value)
    {
        if (!double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value)) return false;
        return !double.IsNaN(value) && !double.IsInfinity(value);
    }

    static double Clamp01(double value)
    {
        if (value < 0.0) return 0.0;
        if (value > 1.0) return 1.0;
        return value;
    }

    static bool SameRect(RECT a, RECT b)
    {
        return a.Left == b.Left && a.Top == b.Top && a.Right == b.Right && a.Bottom == b.Bottom;
    }

    static bool TryComputeVideoRect(
        IntPtr hwnd,
        double leftRatio,
        double topRatio,
        double rightRatio,
        double bottomRatio,
        out RECT clip)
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

            double left = Clamp01(leftRatio);
            double top = Clamp01(topRatio);
            double right = Clamp01(rightRatio);
            double bottom = Clamp01(bottomRatio);
            if (right - left < 0.01 || bottom - top < 0.01) return false;

            int clientLeft = origin.X;
            int clientTop = origin.Y;
            int clientRight = origin.X + width;
            int clientBottom = origin.Y + height;

            int clipLeft = origin.X + (int)Math.Round(width * left);
            int clipTop = origin.Y + (int)Math.Round(height * top);
            int clipRight = origin.X + (int)Math.Round(width * right);
            int clipBottom = origin.Y + (int)Math.Round(height * bottom);

            if (clipLeft < clientLeft) clipLeft = clientLeft;
            if (clipTop < clientTop) clipTop = clientTop;
            if (clipRight > clientRight) clipRight = clientRight;
            if (clipBottom > clientBottom) clipBottom = clientBottom;
            if (clipRight - clipLeft < 2 || clipBottom - clipTop < 2) return false;

            clip.Left = clipLeft;
            clip.Top = clipTop;
            clip.Right = clipRight;
            clip.Bottom = clipBottom;
            return true;
        }
        catch
        {
            return false;
        }
    }
}
