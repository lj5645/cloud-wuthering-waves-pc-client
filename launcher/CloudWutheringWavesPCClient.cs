using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class Program
{
    [DllImport("shell32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern IntPtr CommandLineToArgvW(
        [MarshalAs(UnmanagedType.LPWStr)] string lpCmdLine,
        out int pNumArgs);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr hMem);

    private static string Quote(string arg)
    {
        if (arg.Length == 0) return "\"\"";
        bool needsQuotes = false;
        for (int i = 0; i < arg.Length; i++)
        {
            char c = arg[i];
            if (c == ' ' || c == '\t' || c == '\n' || c == '\v' || c == '"')
            {
                needsQuotes = true;
                break;
            }
        }
        if (!needsQuotes) return arg;

        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        int backslashes = 0;
        for (int i = 0; i < arg.Length; i++)
        {
            char c = arg[i];
            if (c == '\\')
            {
                backslashes++;
            }
            else if (c == '"')
            {
                sb.Append('\\', backslashes * 2 + 1);
                sb.Append('"');
                backslashes = 0;
            }
            else
            {
                if (backslashes > 0)
                {
                    sb.Append('\\', backslashes);
                    backslashes = 0;
                }
                sb.Append(c);
            }
        }
        if (backslashes > 0) sb.Append('\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }

    private static string[] SplitCommandLine(string line)
    {
        try
        {
            int argc;
            IntPtr ptr = CommandLineToArgvW("CloudWutheringWavesPCClient " + line, out argc);
            if (ptr == IntPtr.Zero)
            {
                return line.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            }
            try
            {
                string[] result = new string[Math.Max(0, argc - 1)];
                for (int i = 1; i < argc; i++)
                {
                    IntPtr item = Marshal.ReadIntPtr(ptr, i * IntPtr.Size);
                    result[i - 1] = Marshal.PtrToStringUni(item) ?? "";
                }
                return result;
            }
            finally
            {
                LocalFree(ptr);
            }
        }
        catch
        {
            return line.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        }
    }

    private static int RunCli(string dir, string[] args)
    {
        string nodePath = Path.Combine(dir, "node.exe");
        string cliPath = Path.Combine(dir, "cli.mjs");
        if (!File.Exists(nodePath) || !File.Exists(cliPath))
        {
            Console.Error.WriteLine("node.exe or cli.mjs is missing next to CloudWutheringWavesPCClient.exe");
            return 1;
        }

        StringBuilder commandLine = new StringBuilder();
        commandLine.Append(Quote(cliPath));
        for (int i = 0; i < args.Length; i++)
        {
            commandLine.Append(' ');
            commandLine.Append(Quote(args[i]));
        }

        try
        {
            ProcessStartInfo startInfo = new ProcessStartInfo(nodePath, commandLine.ToString());
            startInfo.UseShellExecute = false;
            using (Process child = Process.Start(startInfo))
            {
                if (child == null)
                {
                    Console.Error.WriteLine("failed to start node.exe");
                    return 1;
                }
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception err)
        {
            Console.Error.WriteLine("failed to start node.exe: " + err.Message);
            return 1;
        }
    }

    private static int RunInteractive(string dir)
    {
        Console.WriteLine("CloudWutheringWavesPCClient - 无浏览器直连实验原型（命令行工具，不是桌面窗口程序）");
        Console.WriteLine("直接输入命令按回车执行；输入 help 查看用法，输入 exit 关闭窗口。");
        Console.WriteLine("示例: conf    wallet    login show    start --dry-run");
        Console.WriteLine();
        RunCli(dir, new string[] { "help" });
        while (true)
        {
            Console.WriteLine();
            Console.Write("CloudWutheringWavesPCClient> ");
            string line = Console.ReadLine();
            if (line == null) break;
            line = line.Trim();
            if (line.Length == 0) continue;
            if (string.Equals(line, "exit", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(line, "quit", StringComparison.OrdinalIgnoreCase))
            {
                break;
            }
            string[] parts = SplitCommandLine(line);
            if (parts.Length == 0) continue;
            int code = RunCli(dir, parts);
            if (code != 0) Console.WriteLine("[退出码 " + code + "]");
        }
        return 0;
    }

    private static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        if (args.Length == 0) return RunInteractive(dir);
        return RunCli(dir, args);
    }
}
