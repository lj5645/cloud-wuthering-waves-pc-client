# Generates build\icon.ico (multi-size 32bpp DIB icon) and build\icon.png (512x512).
# Run with Windows PowerShell 5.1+ on Windows. Electron-builder consumes these
# via package.json "build.win.icon" / "build.linux.icon".
param(
    [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "build")
)

Add-Type -AssemblyName System.Drawing

function New-IconBitmap([int]$S) {
    $bmp = New-Object System.Drawing.Bitmap -ArgumentList $S, $S, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [Math]::Max(0.5, $S * 0.045)
    $w = $S - 2 * $pad
    $r = $w * 0.24
    $d = $r * 2

    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc([single]$pad, [single]$pad, [single]$d, [single]$d, 180, 90)
    $path.AddArc([single]($pad + $w - $d), [single]$pad, [single]$d, [single]$d, 270, 90)
    $path.AddArc([single]($pad + $w - $d), [single]($pad + $w - $d), [single]$d, [single]$d, 0, 90)
    $path.AddArc([single]$pad, [single]($pad + $w - $d), [single]$d, [single]$d, 90, 90)
    $path.CloseFigure()

    $rect = New-Object System.Drawing.RectangleF -ArgumentList ([single]$pad), ([single]$pad), ([single]$w), ([single]$w)
    $c1 = [System.Drawing.Color]::FromArgb(255, 10, 30, 54)
    $c2 = [System.Drawing.Color]::FromArgb(255, 24, 118, 185)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList $rect, $c1, $c2, ([single]55)
    $g.FillPath($brush, $path)

    $n = 40
    $penW = [Math]::Max(1.5, $S * 0.085)
    $pen1 = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::FromArgb(255, 255, 255, 255)), ([single]$penW)
    $pen1.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen1.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen1.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $pts1 = New-Object 'System.Collections.Generic.List[System.Drawing.PointF]'
    for ($i = 0; $i -le $n; $i++) {
        $t = $i / $n
        $x = $S * (0.17 + 0.66 * $t)
        $y = $S * (0.49 + 0.085 * [Math]::Sin($t * 2 * [Math]::PI * 1.15 + 0.35))
        $pts1.Add([System.Drawing.PointF]::new([single]$x, [single]$y))
    }
    $g.DrawLines($pen1, $pts1.ToArray())

    $pen2W = [Math]::Max(1.0, $S * 0.05)
    $pen2 = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::FromArgb(205, 126, 226, 255)), ([single]$pen2W)
    $pen2.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen2.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen2.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $pts2 = New-Object 'System.Collections.Generic.List[System.Drawing.PointF]'
    for ($i = 0; $i -le $n; $i++) {
        $t = $i / $n
        $x = $S * (0.27 + 0.46 * $t)
        $y = $S * (0.68 + 0.052 * [Math]::Sin($t * 2 * [Math]::PI * 1.15 + 0.35 + 3.14159265))
        $pts2.Add([System.Drawing.PointF]::new([single]$x, [single]$y))
    }
    $g.DrawLines($pen2, $pts2.ToArray())

    $pen1.Dispose()
    $pen2.Dispose()
    $brush.Dispose()
    $path.Dispose()
    $g.Dispose()
    return $bmp
}

function Get-IconDib([System.Drawing.Bitmap]$bmp) {
    $s = $bmp.Width
    $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $s, $s
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $stride = $data.Stride
    $raw = New-Object byte[] ($stride * $s)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $raw, 0, $raw.Length)
    $bmp.UnlockBits($data)

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    # BITMAPINFOHEADER (height doubled: XOR + AND masks)
    $bw.Write([uint32]40)
    $bw.Write([int32]$s)
    $bw.Write([int32]($s * 2))
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]0)
    $bw.Write([uint32]($s * $s * 4))
    $bw.Write([int32]0)
    $bw.Write([int32]0)
    $bw.Write([uint32]0)
    $bw.Write([uint32]0)

    # XOR pixels, bottom-up rows
    for ($y = $s - 1; $y -ge 0; $y--) {
        $bw.Write($raw, $y * $stride, $s * 4)
    }

    # AND mask, bottom-up rows, 1 bpp padded to 4 bytes
    $maskStride = [int]([Math]::Floor(($s + 31) / 32) * 4)
    $mask = New-Object byte[] ($maskStride * $s)
    for ($y = 0; $y -lt $s; $y++) {
        $srcY = $s - 1 - $y
        for ($x = 0; $x -lt $s; $x++) {
            $alpha = $raw[$srcY * $stride + $x * 4 + 3]
            if ($alpha -lt 128) {
                $idx = $y * $maskStride + [int][Math]::Floor($x / 8)
                $mask[$idx] = [byte]($mask[$idx] -bor (1 -shl (7 - ($x % 8))))
            }
        }
    }
    $bw.Write($mask)
    $bw.Flush()
    $bytes = $ms.ToArray()
    $bw.Dispose()
    $ms.Dispose()
    return $bytes
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = New-Object 'System.Collections.Generic.List[object]'
foreach ($s in $sizes) {
    $bmp = New-IconBitmap $s
    $dib = Get-IconDib $bmp
    $bmp.Dispose()
    $images.Add(@($s, $dib))
}

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
}
$OutFile = Join-Path $OutDir "icon.ico"

$fs = [System.IO.File]::Create($OutFile)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([uint16]0)             # reserved
$bw.Write([uint16]1)             # type: icon
$bw.Write([uint16]$images.Count) # image count

$offset = 6 + 16 * $images.Count
foreach ($img in $images) {
    $s = [int]$img[0]
    $bytes = [byte[]]$img[1]
    $dim = [byte]0
    if ($s -lt 256) { $dim = [byte]$s }
    $bw.Write($dim)            # width
    $bw.Write($dim)            # height
    $bw.Write([byte]0)         # color count
    $bw.Write([byte]0)         # reserved
    $bw.Write([uint16]1)       # planes
    $bw.Write([uint16]32)      # bit count
    $bw.Write([uint32]$bytes.Length)
    $bw.Write([uint32]$offset)
    $offset += $bytes.Length
}
foreach ($img in $images) {
    $bytes = [byte[]]$img[1]
    $bw.Write($bytes)
}
$bw.Flush()
$bw.Dispose()
$fs.Dispose()

$pngBmp = New-IconBitmap 512
$pngFile = Join-Path $OutDir "icon.png"
$pngBmp.Save($pngFile, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBmp.Dispose()

Write-Host ("Icon written: {0} ({1} bytes)" -f $OutFile, (Get-Item $OutFile).Length)
Write-Host ("PNG written: {0} ({1} bytes)" -f $pngFile, (Get-Item $pngFile).Length)
