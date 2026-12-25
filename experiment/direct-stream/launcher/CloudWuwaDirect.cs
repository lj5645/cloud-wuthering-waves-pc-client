using System;
using System.Diagnostics;
using System.IO;
using System.Text;

internal static class Program
{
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

    private static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string nodePath = Path.Combine(dir, "node.exe");
        string cliPath = Path.Combine(dir, "cli.mjs");
        if (!File.Exists(nodePath) || !File.Exists(cliPath))
        {
            Console.Error.WriteLine("node.exe or cli.mjs is missing next to CloudWuwaDirect.exe");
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
}
