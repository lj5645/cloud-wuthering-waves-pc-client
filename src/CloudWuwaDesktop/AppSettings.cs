using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;

namespace CloudWuwaDesktop
{
    internal sealed class AppSettings
    {
        private static readonly string DataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CloudWuwaDesktop");

        private static readonly string FilePath = Path.Combine(DataDir, "settings.ini");

        public Rectangle WindowBounds { get; set; }
        public bool HasWindowBounds { get; set; }
        public bool Maximized { get; set; }

        public static string DataDirectory
        {
            get { return DataDir; }
        }

        public static AppSettings Load()
        {
            var settings = new AppSettings();
            try
            {
                if (!File.Exists(FilePath))
                {
                    return settings;
                }

                int left = 0, top = 0, width = 0, height = 0;
                bool hasLeft = false, hasTop = false, hasWidth = false, hasHeight = false;
                bool maximized = false;

                foreach (string raw in File.ReadAllLines(FilePath, Encoding.UTF8))
                {
                    string line = raw.Trim();
                    int eq = line.IndexOf('=');
                    if (eq <= 0)
                    {
                        continue;
                    }

                    string key = line.Substring(0, eq).Trim();
                    string value = line.Substring(eq + 1).Trim();
                    switch (key)
                    {
                        case "left":
                            hasLeft = int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out left);
                            break;
                        case "top":
                            hasTop = int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out top);
                            break;
                        case "width":
                            hasWidth = int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out width);
                            break;
                        case "height":
                            hasHeight = int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out height);
                            break;
                        case "maximized":
                            maximized = value == "1" || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase);
                            break;
                    }
                }

                if (hasLeft && hasTop && hasWidth && hasHeight && width > 0 && height > 0)
                {
                    settings.WindowBounds = new Rectangle(left, top, width, height);
                    settings.HasWindowBounds = true;
                }
                settings.Maximized = maximized;
            }
            catch
            {
                // Corrupt or unreadable settings fall back to defaults.
            }
            return settings;
        }

        public void Save()
        {
            try
            {
                Directory.CreateDirectory(DataDir);
                var sb = new StringBuilder();
                sb.Append("left=").Append(WindowBounds.Left.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("top=").Append(WindowBounds.Top.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("width=").Append(WindowBounds.Width.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("height=").Append(WindowBounds.Height.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("maximized=").Append(Maximized ? "1" : "0").Append('\n');
                File.WriteAllText(FilePath, sb.ToString(), new UTF8Encoding(false));
            }
            catch
            {
                // Persisting window position is best-effort.
            }
        }
    }
}
