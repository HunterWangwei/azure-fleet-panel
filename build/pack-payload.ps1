# Azure Fleet - 运行时负载打包器
# 将 node.exe + 服务端 bundle + 前端静态资源压入单个 payload.bin，
# 由 launcher 在首次启动时解包到 %LOCALAPPDATA%\AzureFleet\app
[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [string]$NodeExe,
    [string]$OutFile
)

$ErrorActionPreference = 'Stop'

if (-not $ProjectRoot) {
    $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Definition }
    $ProjectRoot = Split-Path -Parent $scriptDir
}
if (-not $OutFile) { $OutFile = Join-Path $ProjectRoot 'build\payload.bin' }

if (-not $NodeExe) {
    $defaultNode = 'D:\Program Files\nodejs\node.exe'
    if (Test-Path $defaultNode) {
        $NodeExe = $defaultNode
    } else {
        $cmdNode = Get-Command node -ErrorAction SilentlyContinue
        if ($cmdNode) { $NodeExe = $cmdNode.Source }
    }
}

function Add-PayloadEntry {
    param(
        [System.IO.BinaryWriter]$Writer,
        [string]$EntryName,
        [string]$SourcePath
    )

    $raw = [System.IO.File]::ReadAllBytes($SourcePath)
    $compressedStream = New-Object System.IO.MemoryStream
    $deflate = New-Object System.IO.Compression.DeflateStream(
        $compressedStream,
        [System.IO.Compression.CompressionMode]::Compress,
        $true)
    $deflate.Write($raw, 0, $raw.Length)
    $deflate.Dispose()
    $compressed = [byte[]]$compressedStream.ToArray()
    $compressedStream.Dispose()

    $nameBytes = [System.Text.Encoding]::UTF8.GetBytes($EntryName)
    # 单条目上限 4GB，使用 Int64 保证跨平台一致
    $Writer.Write([UInt16]$nameBytes.Length)
    $Writer.Write($nameBytes)
    $Writer.Write([Int64]$raw.Length)
    $Writer.Write([Int64]$compressed.Length)
    $Writer.Write($compressed)

    Write-Host ("  + {0,-46} {1,10:N0} -> {2,10:N0}" -f $EntryName, $raw.Length, $compressed.Length)
    return [PSCustomObject]@{ Raw = $raw.Length; Compressed = $compressed.Length }
}

$serverBundle = Join-Path $ProjectRoot 'build\server.cjs'
$distDir = Join-Path $ProjectRoot 'dist'

if (-not (Test-Path $serverBundle)) { throw "缺少服务端 bundle: $serverBundle（先运行 npm run build:server）" }
if (-not (Test-Path $distDir)) { throw "缺少前端产物目录: $distDir（先运行 npm run build）" }
if (-not $NodeExe -or -not (Test-Path $NodeExe)) { throw "找不到 node.exe: $NodeExe（请安装 Node.js >= 22.5 或用 -NodeExe 指定路径）" }

$entries = New-Object System.Collections.ArrayList

$fs = [System.IO.File]::Create($OutFile)
$bw = New-Object System.IO.BinaryWriter($fs)

# 头部：magic + 格式版本 + 条目数
$bw.Write([System.Text.Encoding]::ASCII.GetBytes('AFPAY1'))
$bw.Write([UInt32]1)
$entryCountOffset = $fs.Position
$bw.Write([UInt32]0)   # 占位，稍后回填

$count = 0
[void]$entries.Add((Add-PayloadEntry -Writer $bw -EntryName 'node.exe' -SourcePath $NodeExe)); $count++
[void]$entries.Add((Add-PayloadEntry -Writer $bw -EntryName 'server.cjs' -SourcePath $serverBundle)); $count++

$distFiles = Get-ChildItem -Path $distDir -Recurse -File | Sort-Object FullName
foreach ($file in $distFiles) {
    $rel = $file.FullName.Substring($distDir.Length).TrimStart('\', '/') -replace '\\', '/'
    [void]$entries.Add((Add-PayloadEntry -Writer $bw -EntryName ("dist/" + $rel) -SourcePath $file.FullName))
    $count++
}

$bw.Flush()
$fs.Position = $entryCountOffset
$bw.Write([UInt32]$count)
$bw.Flush()
$fs.Close()
$bw.Dispose()

$total = (Get-Item $OutFile).Length
$rawTotal = ($entries | Measure-Object -Property Raw -Sum).Sum
$compTotal = ($entries | Measure-Object -Property Compressed -Sum).Sum
Write-Host ""
Write-Host ("payload.bin 已生成: {0}" -f $OutFile)
Write-Host ("条目数 {0} | 原始 {1:N0} 字节 | 压缩后 {2:N0} 字节 | 压缩率 {3:P1}" -f `
    $count, $rawTotal, $compTotal, ($compTotal / [double]$rawTotal))
Write-Host ("文件大小 {0:N2} MB" -f ($total / 1MB))
