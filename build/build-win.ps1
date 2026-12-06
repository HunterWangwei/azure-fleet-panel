# Azure Fleet - Windows 单文件打包脚本
#
# 产物：dist-win\AzureFleet.exe
#   内嵌 node.exe + server.cjs + dist 前端资源 + 图标，双击即用，无需安装 Node。
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File build\build-win.ps1
#   powershell ... -File build\build-win.ps1 -SkipFrontend
[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [string]$NodeExe = 'D:\Program Files\nodejs\node.exe',
    [switch]$SkipFrontend,
    [switch]$SkipServerBundle
)

$ErrorActionPreference = 'Stop'

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Definition }
if (-not $ProjectRoot) { $ProjectRoot = Split-Path -Parent $scriptDir }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path

$buildDir = Join-Path $ProjectRoot 'build'
$distDir = Join-Path $ProjectRoot 'dist'
$outDir = Join-Path $ProjectRoot 'dist-win'
$objDir = Join-Path $buildDir 'obj'

function Write-Step([string]$Text) {
    Write-Host ""
    Write-Host ("==> " + $Text) -ForegroundColor Cyan
}

# ---------------------------------------------------------------- 1. 前端产物
if (-not $SkipFrontend) {
    Write-Step "构建前端 (vite build)"
    Push-Location $ProjectRoot
    try {
        & node (Join-Path $ProjectRoot 'node_modules\vite\bin\vite.js') build
        if ($LASTEXITCODE -ne 0) { throw "vite build 失败 (exit $LASTEXITCODE)" }
    }
    finally { Pop-Location }
} else {
    Write-Step "跳过前端构建（-SkipFrontend）"
}

if (-not (Test-Path (Join-Path $distDir 'index.html'))) {
    throw "缺少 dist\index.html，请先执行 npm run build"
}

# ------------------------------------------------------------- 2. 服务端 bundle
$serverBundle = Join-Path $buildDir 'server.cjs'
if (-not $SkipServerBundle) {
    Write-Step "检查服务端 bundle (build\server.cjs)"
    if (Test-Path $serverBundle) {
        # 源码比 bundle 新时提示需要重建（重建依赖 esbuild，离线环境不自动执行）
        $newer = Get-ChildItem (Join-Path $ProjectRoot 'server') -Recurse -File |
            Where-Object { $_.LastWriteTime -gt (Get-Item $serverBundle).LastWriteTime }
        if ($newer) {
            Write-Warning ("以下服务端源码比 bundle 新，如需包含改动请重新执行 build:server：`n  " +
                (($newer | Select-Object -ExpandProperty Name) -join ', '))
        } else {
            Write-Host "  bundle 已是最新。"
        }
    } else {
        throw "缺少 build\server.cjs，请先执行 npm run build:server（需要 esbuild）"
    }
}

# ------------------------------------------------------------------- 3. 图标
Write-Step "准备应用图标"
$icoPath = Join-Path $buildDir 'icon.ico'
if (-not (Test-Path $icoPath)) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $buildDir 'make-icon.ps1')
    if ($LASTEXITCODE -ne 0) { throw "图标生成失败" }
} else {
    Write-Host ("  复用已有图标: {0:N0} 字节" -f (Get-Item $icoPath).Length)
}

# ----------------------------------------------------------------- 4. 负载打包
Write-Step "打包内嵌负载 (payload.bin)"
$payloadPath = Join-Path $buildDir 'payload.bin'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $buildDir 'pack-payload.ps1') `
    -ProjectRoot $ProjectRoot -NodeExe $NodeExe -OutFile $payloadPath
if ($LASTEXITCODE -ne 0) { throw "负载打包失败" }

# ----------------------------------------------------------------- 5. 编译 exe
Write-Step "编译启动器 (csc)"
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }
if (-not (Test-Path $objDir)) { New-Item -ItemType Directory -Path $objDir | Out-Null }

$exePath = Join-Path $outDir 'AzureFleet.exe'
$launcherCs = Join-Path $buildDir 'launcher.cs'
$winForms = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $winForms 'csc.exe'
if (-not (Test-Path $csc)) { $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw "找不到 csc.exe（需要 .NET Framework 4.x）" }

$assemblyInfoPath = Join-Path $objDir 'AssemblyInfo.cs'
$version = (Get-Content (Join-Path $ProjectRoot 'package.json') -Raw | ConvertFrom-Json).version
$assemblyInfo = @'
using System.Reflection;
using System.Runtime.InteropServices;

[assembly: AssemblyTitle("Azure Fleet")]
[assembly: AssemblyDescription("本地优先的 Azure 多账号与虚拟机管理控制台")]
[assembly: AssemblyProduct("Azure Fleet")]
[assembly: AssemblyCopyright("MIT License")]
[assembly: ComVisible(false)]
[assembly: AssemblyVersion("__VER__")]
[assembly: AssemblyFileVersion("__VER__")]
'@ -replace '__VER__', $version
Set-Content -Path $assemblyInfoPath -Value $assemblyInfo -Encoding UTF8

$cscArgs = @(
    '/nologo'
    '/target:winexe'
    '/platform:anycpu'
    '/optimize+'
    '/unsafe-'
    '/codepage:65001'
    ('/out:"' + $exePath + '"')
    ('/win32icon:"' + $icoPath + '"')
    ('/win32manifest:"' + (Join-Path $buildDir 'app.manifest') + '"')
    ('/resource:"' + $payloadPath + '",payload.bin')
    ('/resource:"' + $icoPath + '",icon.ico')
    ('/reference:"' + (Join-Path $winForms 'System.dll') + '"')
    '/reference:System.dll'
    '/reference:System.Core.dll'
    '/reference:System.Drawing.dll'
    '/reference:System.Windows.Forms.dll'
    '/reference:System.IO.Compression.dll'
    '/reference:System.IO.Compression.FileSystem.dll'
    ('"' + $launcherCs + '"')
    ('"' + $assemblyInfoPath + '"')
)

Write-Host ("  {0}" -f $csc)
& $csc $cscArgs
if ($LASTEXITCODE -ne 0) { throw "csc 编译失败 (exit $LASTEXITCODE)" }

# ----------------------------------------------------------------- 6. 结果汇总
Write-Step "打包完成"
$exe = Get-Item $exePath
Write-Host ("  产物: {0}" -f $exe.FullName)
Write-Host ("  大小: {0:N2} MB" -f ($exe.Length / 1MB))
Write-Host ("  版本: {0}" -f $version)
Write-Host ""
Write-Host "  使用方式：双击 AzureFleet.exe，浏览器自动打开 http://127.0.0.1:8787/"
Write-Host "  首次运行会将运行时解包到 %LOCALAPPDATA%\AzureFleet\app"
Write-Host "  加密凭据保存在 %LOCALAPPDATA%\AzureFleet\app\.data"
Write-Host ""
