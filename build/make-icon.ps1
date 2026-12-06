# Azure Fleet - ICO 图标生成器
# 小尺寸使用 DIB 帧（兼容 .NET / 老式 Shell），大尺寸使用 PNG 帧（体积小）
[CmdletBinding()]
param(
    [string]$OutFile
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not $OutFile) {
    $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Definition }
    $OutFile = Join-Path $scriptDir 'icon.ico'
}

function New-RoundedPath {
    param([single]$X, [single]$Y, [single]$W, [single]$H, [single]$R)
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $R * 2
    $p.AddArc($X, $Y, $d, $d, 180, 90)
    $p.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $p.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $p.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-IconBitmap {
    param([int]$Size)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = [single]$Size

    # 背板：深色圆角方块 + 对角渐变
    $pad = $s * 0.03
    $bgPath = New-RoundedPath -X $pad -Y $pad -W ($s - 2 * $pad) -H ($s - 2 * $pad) -R ($s * 0.225)
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF($s, $s)),
        [System.Drawing.Color]::FromArgb(255, 17, 24, 39),
        [System.Drawing.Color]::FromArgb(255, 8, 11, 18))
    $g.FillPath($bgBrush, $bgPath)
    $bgBrush.Dispose()

    $penEdge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(90, 34, 211, 238), [single]([Math]::Max(1.0, $s * 0.018)))
    $g.DrawPath($penEdge, $bgPath)
    $penEdge.Dispose()
    $bgPath.Dispose()

    # 三条堆叠条：代表多账号 / 多实例
    $gradColors = @(
        @(34, 211, 238),
        @(59, 130, 246),
        @(129, 140, 248)
    )
    $barH = $s * 0.115
    $barGap = $s * 0.085
    $barX = $s * 0.205
    $widths = @(($s * 0.59), ($s * 0.455), ($s * 0.32))
    $topY = ($s - (3 * $barH + 2 * $barGap)) / 2.0

    for ($i = 0; $i -lt 3; $i++) {
        $y = $topY + $i * ($barH + $barGap)
        $c = $gradColors[$i]
        $barPath = New-RoundedPath -X $barX -Y $y -W $widths[$i] -H $barH -R ($barH / 2.0)
        $barBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            (New-Object System.Drawing.PointF($barX, $y)),
            (New-Object System.Drawing.PointF(($barX + $widths[$i]), $y)),
            [System.Drawing.Color]::FromArgb(255, $c[0], $c[1], $c[2]),
            [System.Drawing.Color]::FromArgb(235, $c[0], $c[1], 255))
        $g.FillPath($barBrush, $barPath)
        $barBrush.Dispose()
        $barPath.Dispose()
    }

    # 右下角状态圆点
    $dotR = $s * 0.115
    $dotX = $s * 0.705
    $dotY = $s * 0.705
    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 16, 185, 129))
    $g.FillEllipse($dotBrush, $dotX, $dotY, $dotR, $dotR)
    $dotBrush.Dispose()

    $g.Dispose()
    return $bmp
}

# 32bpp BGRA 位图 -> 带 AND 掩码的 DIB 图标帧
function ConvertTo-DibFrame {
    param([System.Drawing.Bitmap]$Bitmap)

    $size = $Bitmap.Width
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    $data = $Bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $stride = $data.Stride
    $buffer = New-Object byte[] ($stride * $size)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buffer, 0, $buffer.Length)
    $Bitmap.UnlockBits($data)

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)

    # BITMAPINFOHEADER
    $bw.Write([UInt32]40)
    $bw.Write([Int32]$size)
    $bw.Write([Int32]($size * 2))   # 高度含 AND 掩码
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]0)            # BI_RGB
    $bw.Write([UInt32]($size * $size * 4))
    $bw.Write([Int32]0)
    $bw.Write([Int32]0)
    $bw.Write([UInt32]0)
    $bw.Write([UInt32]0)

    # 像素数据：自下而上
    for ($y = $size - 1; $y -ge 0; $y--) {
        $bw.Write($buffer, $y * $stride, $size * 4)
    }

    # AND 掩码：全 0（完全由 alpha 决定），每行按 4 字节对齐
    $maskStride = [int]([Math]::Ceiling($size / 32.0) * 4)
    $maskRow = New-Object byte[] $maskStride
    for ($y = 0; $y -lt $size; $y++) { $bw.Write($maskRow, 0, $maskStride) }

    $bw.Flush()
    $bytes = $ms.ToArray()
    $bw.Dispose()
    $ms.Dispose()
    return $bytes
}

function ConvertTo-PngFrame {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return $bytes
}

$specs = @(
    @{ Size = 16;  Format = 'dib' },
    @{ Size = 24;  Format = 'dib' },
    @{ Size = 32;  Format = 'dib' },
    @{ Size = 48;  Format = 'dib' },
    @{ Size = 64;  Format = 'dib' },
    @{ Size = 128; Format = 'png' },
    @{ Size = 256; Format = 'png' }
)

$frames = New-Object System.Collections.ArrayList
$preview = $null

foreach ($spec in $specs) {
    $bmp = New-IconBitmap -Size $spec.Size
    if ($spec.Size -eq 256) { $preview = New-Object System.Drawing.Bitmap($bmp) }
    # 注意：PowerShell 函数返回数组时会被展开为 Object[]，必须强转回 byte[]，
    # 否则 BinaryWriter.Write 的重载解析会逐字节写入。
    $bytes = [byte[]]$(if ($spec.Format -eq 'png') { ConvertTo-PngFrame -Bitmap $bmp } else { ConvertTo-DibFrame -Bitmap $bmp })
    $bmp.Dispose()
    [void]$frames.Add([PSCustomObject]@{ Size = $spec.Size; Bytes = $bytes })
}

# 组装 ICO
$out = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($out)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($frame in $frames) {
    $dim = if ($frame.Size -ge 256) { 0 } else { $frame.Size }
    $bw.Write([byte]$dim)
    $bw.Write([byte]$dim)
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$frame.Bytes.Length)
    $bw.Write([UInt32]$offset)
    $offset += $frame.Bytes.Length
}
foreach ($frame in $frames) { $bw.Write($frame.Bytes) }
$bw.Flush()
[System.IO.File]::WriteAllBytes($OutFile, $out.ToArray())
$bw.Dispose()
$out.Dispose()

if ($preview) {
    $previewPath = [System.IO.Path]::ChangeExtension($OutFile, '.preview.png')
    $preview.Save($previewPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $preview.Dispose()
}

Write-Host ("图标已生成: {0} ({1} 字节, {2} 帧)" -f $OutFile, (Get-Item $OutFile).Length, $frames.Count)
