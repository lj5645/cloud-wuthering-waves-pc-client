# Generates build\icon.ico (multi-size 32bpp DIB icon) and build\icon.png (512x512)
# from build\icon-source.png, which is converted from the official Cloud Wuthering
# Waves site logo: https://mc.kurogames.com/cloud/assets/logo-53be63c5.webp
# Run with Windows PowerShell 5.1+ on Windows. Electron-builder consumes these
# via package.json "build.win.icon" / "build.linux.icon".
param(
    [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "build"),
    [string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) "build\icon-source.png")
)

Add-Type -AssemblyName System.Drawing

if (-not (Test-Path -LiteralPath $Source)) {
    throw "Icon source image not found: $Source"
}
$sourceImage = [System.Drawing.Image]::FromFile($Source)

function New-IconBitmap([int]$S) {
    $bmp = New-Object System.Drawing.Bitmap -ArgumentList $S, $S, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($sourceImage, 0, 0, $S, $S)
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
$sourceImage.Dispose()

Write-Host ("Icon written: {0} ({1} bytes)" -f $OutFile, (Get-Item $OutFile).Length)
Write-Host ("PNG written: {0} ({1} bytes)" -f $pngFile, (Get-Item $pngFile).Length)
