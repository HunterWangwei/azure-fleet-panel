# Azure Fleet — Windows 单文件 exe 方案

> 目标产物：`AzureFleet.exe`（32.65 MB），双击即用，**不要求用户安装 Node.js**。

---

## 1. 方案选型的前提

这个方案是被当时的构建环境**逼出来的**，先说清楚约束，否则后面的取舍看不懂：

| 约束 | 当时实际情况 |
| --- | --- |
| npm registry | `registry.npmjs.org` / `registry.npmmirror.com` **全部不通**（TLS 握手失败） |
| 可用编译器 | 系统自带 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`（C# 5 语法上限） |
| 可用 node | `D:\Program Files\nodejs\node.exe`，v24.11.0 x64 |
| 已有产物 | 前端 `dist/`、后端 `build/server.cjs`（esbuild 打包的单文件，1.9 MB）都已就绪，可直接复用 |
| 禁止 | 不能装 esbuild / postject / electron-builder / pkg 等任何需要联网的打包工具 |

**结论**：既然装不了任何打包框架，那就不装——用系统自带的 C# 编译器写一个"壳"，把 `node.exe` + 后端 + 前端整个塞进这个壳里。最终产物是**一个原生 Windows 可执行文件**，不依赖 .NET SDK、不依赖 Node。

---

## 2. 整体架构

```
┌─────────────────────────────────────────────────────────────┐
│  AzureFleet.exe  (32.65 MB, PE32, WinExe, .NET Framework)   │
│                                                             │
│  ┌───────────────────────────────────────────────────────┐  │
│  │ 托管代码：launcher.cs (~990 行 C#)                     │  │
│  │  ├─ 单实例 Mutex 仲裁                                 │  │
│  │  ├─ 数据目录可写性探测 + 三级降级                      │  │
│  │  ├─ payload 解包 / SHA-256 缓存校验                    │  │
│  │  ├─ node 子进程拉起 + Job Object 托管                  │  │
│  │  ├─ /api/health 轮询（最多 90s）                      │  │
│  │  ├─ Splash 进度窗口（独立消息循环）                    │  │
│  │  └─ 托盘图标 + 右键菜单                                │  │
│  └───────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌───────────────────────────────────────────────────────┐  │
│  │ 内嵌资源（Managed Resource）                           │  │
│  │  ├─ payload.bin  34.1 MB  ← 下面四个东西压在一起       │  │
│  │  │   ├─ node.exe        89.9 MB → 33.6 MB             │  │
│  │  │   ├─ server.cjs       1.9 MB →  0.43 MB            │  │
│  │  │   └─ dist/            0.3 MB →  0.09 MB            │  │
│  │  └─ icon.ico      53 KB   ← 托盘/窗口图标               │  │
│  └───────────────────────────────────────────────────────┘  │
│                                                             │
│  Win32 资源：图标 + app.manifest（DPI 感知 / asInvoker）     │
└─────────────────────────────────────────────────────────────┘
                            │ 首次启动解包
                            ▼
        %LOCALAPPDATA%\AzureFleet\
        ├── app\                      ← 运行时（约 90 MB）
        │   ├── node.exe
        │   ├── server.cjs
        │   ├── dist\{index.html, assets\*}
        │   ├── .payload-hash         ← SHA-256 标记，决定是否重新解包
        │   └── .data\                ← ★ 用户数据，跨版本升级不丢
        │       ├── master.key
        │       ├── accounts.enc.json
        │       ├── settings.enc.json
        │       └── cache.json
        ├── logs\
        │   ├── launcher.log
        │   └── server-20261206.log
        └── port.txt                  ← 当前监听端口，供第二个实例定位
```

关键点：**exe 是壳，不是运行时**。真正的应用跑在解包出来的 `node.exe` 上，壳只负责生命周期管理。

---

## 3. 为什么这么设计（逐项取舍）

### 3.1 为什么不用现成的打包方案

| 方案 | 放弃原因 |
| --- | --- |
| **pkg** | 需要 npm 安装；已停止维护；对 Express 5 / node 24 兼容性差 |
| **nexe** | 需要下载对应版本 node 源码预编译，强依赖网络 |
| **Node.js SEA** | 官方方案需要 `postject` 把 blob 注入 node 二进制——postject 也得 npm 装。**架构上和我这个方案同源**（都是"node + 内嵌资源"），只是我用自写壳替代了 postject |
| **Electron / Tauri** | 体积 100–200 MB；Electron 要联网下预编译二进制；Tauri 要 Rust 工具链 |
| **7-Zip SFX** | 要求目标机器装了 7-Zip，或自己塞一个 SFX 模块 |
| **PyInstaller 之类** | 已有一个现成的 Express 应用，重写不划算 |

而 `csc.exe` **是 Windows 自带的**（.NET Framework 4.x 一直内置），所以 C# 壳是零成本、零依赖的唯一可行路径。

### 3.2 为什么解包到磁盘，而不是纯内存/临时文件

- `node.exe` 必须以**真实文件路径**存在才能被 `CreateProcess` 拉起；V8 也会 mmap 自身二进制。
- 每次启动都解压 90 MB 太浪费：用 `.payload-hash` 存 payload 的 SHA-256，**哈希一致就跳过解包**，二次启动基本是瞬时。
- 解包目标放在 `%LOCALAPPDATA%` 而不是 exe 同目录：exe 可能放在 `C:\Program Files`（只读），而 `LOCALAPPDATA` 天然可写、天然 per-user。

### 3.3 为什么用户数据放在 `app\.data` 而不是 exe 旁边

`.data` 里是 AES-256-GCM 加密的服务主体密钥和 `master.key`。它跟着**运行时目录**走，所以：

- 换新版 exe → 只要不动 `%LOCALAPPDATA%\AzureFleet\app\.data`，账号全在。
- 想彻底重置 → 删 `%LOCALAPPDATA%\AzureFleet` 即可。

### 3.4 为什么用 Job Object 管子进程

壳崩溃 / 被任务管理器强杀 / 蓝屏重启后，如果不做处理，`node.exe` 会变成孤儿进程继续占着 8787 端口，用户下次启动就报端口占用。

```csharp
JOBOBJECT_EXTENDED_LIMIT_INFORMATION info;
info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
```

把 node 放进 Job Object 后，**壳进程句柄一关（含异常终止），内核直接回收整棵子进程树**。这比在 `finally` 里 `Kill()` 可靠得多——`finally` 在强制杀进程时根本不会跑。

### 3.5 为什么端口要"自动向后找" + `port.txt`

- 8787 被别的程序占了就顺延找空闲端口（最多试 200 个），实在不行让系统分配。
- 找到端口后**立刻**写 `port.txt`。第二个实例启动时靠它 + 一次 `/api/health` 探测，就能判断"已有实例在跑"，于是**直接把浏览器打开到那个端口**然后退出——而不是弹个"已在运行"然后什么都不干。
- `port.txt` 可能因强杀而残留为脏数据，所以探测失败时会回退到默认端口再试一次。

### 3.6 为什么 Splash 要独立消息循环（踩过的坑）

第一版是这么写的，**结果小窗口永远关不掉**：

```csharp
// ❌ 错误
try   { return RunCore(); }        // RunCore 末尾阻塞在 Application.Run() 托盘循环
finally { splash.Close(); }        // 永远执行不到
```

服务其实早就起来了、Web 也能访问，但 splash 卡在那儿不动。

正确做法是**把启动流程和 UI 消息循环分开**：

```csharp
// ✅ 正确
_splash = new Splash();
_splash.Show();                    // 先建句柄，后台线程 BeginInvoke 才可靠

Thread worker = new Thread(delegate() {
    try   { startupExit = StartupPhase(); }      // 解包 + 拉进程 + 等健康检查
    catch (Exception ex) { startupError = ex; }
    finally { CloseSplashSafely(); }             // 就绪即关窗
});
worker.Start();

Application.Run();                 // splash 关闭 → OnFormClosed → ExitThread → 这里返回
worker.Join(30000);

return TrayPhase();                // 再进托盘循环
```

配套三点：

1. `Splash.OnFormClosed` 里调 `Application.ExitThread()`，关窗即结束消息循环；
2. `CloseSplashSafely()` 用 `BeginInvoke` 把 `Close()` 封送回 UI 线程（WinForms 单线程规则，跨线程碰控件会炸）；
3. `SetStatus()` 同步刷新 splash 文案，用户能看到「正在解包运行时…」→「正在启动服务…」→「等待服务就绪…」的进度，而不是一个假死窗口。

### 3.7 数据目录三级降级

`%LOCALAPPDATA%` 在部分企业策略 / 漫游配置 / 沙箱下不可写。所以启动时依次探测，第一个能写成功的就用：

```
%LOCALAPPDATA%\AzureFleet      ← 首选
        ↓ 不可写
<exe 同目录>\AzureFleetData     ← 便携模式也走这条
        ↓ 不可写
%TEMP%\AzureFleet              ← 兜底
```

探测方式是实际写一个 `.write-probe` 文件再删掉，比检查权限位可靠。

---

## 4. payload.bin 二进制格式

自定义容器，纯顺序读写，无索引表——因为条目数固定且少（5 个），顺序解包最快最简单。

```
┌────────────────────────────────────────────────────────┐
│ Header                                                 │
│   [6 bytes]  magic      = "AFPAY1"  (ASCII)            │
│   [UInt32]   version    = 1                            │
│   [UInt32]   entryCount = 5                            │
├────────────────────────────────────────────────────────┤
│ Entry × N（紧密排列，无对齐填充）                        │
│   [UInt16]   nameLen                                   │
│   [nameLen]  name       = UTF-8，路径用 '/' 分隔        │
│   [Int64]    rawLen     ← 解压后长度                    │
│   [Int64]    compLen    ← 压缩后长度                    │
│   [compLen]  data       ← raw Deflate 流（无 zlib 头）  │
└────────────────────────────────────────────────────────┘
```

设计细节：

- **用 raw Deflate 而非 gzip/zlib**：省掉 6–18 字节头和尾部的 CRC/长度字段，两端（PowerShell `DeflateStream` / C# `DeflateStream`）都是 BCL 自带，互操作零成本。
- **长度用 Int64**：node.exe 已接近 90 MB，虽然远不到 4 GB，但用 Int64 避免以后换更大运行时踩坑。
- **条目顺序固定**：`node.exe` 放第一个，解包完就能立刻需要它。

实际压缩结果（`pack-payload.ps1` 输出）：

```
  + node.exe                                       89,872,896 -> 33,579,573
  + server.cjs                                      1,891,322 ->    434,256
  + dist/assets/index-CLxYAHJJ.css                     13,472 ->      3,541
  + dist/assets/index-CUZnZcfn.js                     288,153 ->     82,903
  + dist/index.html                                       449 ->        270
---------------------------------------------------------------
条目数 5 | 原始 92,066,292 → 压缩 34,100,543 | 压缩率 37.0%
```

**体积瓶颈很明确：node.exe 占了 98%。** 压缩率 37% 已经接近 PE 文件 Deflate 的极限，想再小只能换精简版 node 或改用 SEA（把 node 二进制本身当宿主，省掉"壳+node"两份 PE 头，但也就省几百 KB）。

---

## 5. 启动时序

```
双击 exe
   │
   ├─ 解析参数：--port / --data-dir / --no-browser / --console
   ├─ 数据目录探测（三级降级）
   │
   ├─ Mutex("Global\AzureFleetPanelLauncher") 仲裁
   │   │
   │   ├─ 拿不到 → 已有实例：读 port.txt → 探活 → 开浏览器 → 退出 ✅
   │   └─ 拿到 → 继续
   │
   ├─ [GUI] Show Splash ────────────────────────────┐
   │                                                 │ 后台线程
   ├─ ExtractPayload()                               │
   │   └─ 算 payload 的 SHA-256                     │
   │       ├─ 与 .payload-hash 一致且文件齐 → 跳过    │
   │       └─ 否则 → 逐条解包到 app\ → 写新 hash     │
   │                                                 │
   ├─ JobObject.Create()                             │
   ├─ ResolvePort()  → 写 port.txt                   │
   ├─ StartServer(node.exe server.cjs)               │
   │   └─ env: PORT / HOST=127.0.0.1 / NODE_ENV=production
   │   └─ stdout+stderr 重定向 → logs\server-*.log   │
   │   └─ job.Assign(node)                           │
   │                                                 │
   ├─ 轮询 /api/health（250ms 间隔，最多 90s）        │
   │   ├─ 超时 → 弹窗 + 附日志尾部 → exit 1           │
   │   └─ 200  → 就绪 ───────────────────────────────┘
   │
   ├─ Splash.Close() → Application.Run() 返回
   ├─ 托盘图标就绪 + 气泡提示
   ├─ 打开浏览器 http://127.0.0.1:<port>/
   │
   └─ Application.Run()  ← 托盘消息循环（常驻）
        │
        ├─ 打开面板 / 复制地址 / 打开数据目录 / 打开日志 / 重启服务
        └─ 退出 → StopServer() + ClearStatePort()
```

`--console` 模式跳过所有 GUI 直接跑 `StartupPhase()` + 前台按键循环，日志实时打到控制台——这是排障入口。

---

## 6. 构建流水线

入口 `npm run build:win` → `build/build-win.ps1`，六个步骤：

| # | 步骤 | 输入 | 输出 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | 前端构建 | `src/` | `dist/` | `vite build`；`-SkipFrontend` 可跳过并复用现有产物 |
| 2 | 后端 bundle | `server/` | `build/server.cjs` | esbuild 单文件；脚本只做**新鲜度检查**，源码比 bundle 新会告警 |
| 3 | 图标 | — | `build/icon.ico` | `make-icon.ps1` 用 System.Drawing 画 7 帧（16/24/32/48/64/128/256），小尺寸存 DIB、大尺寸存 PNG |
| 4 | 负载打包 | node.exe + server.cjs + dist | `build/payload.bin` | `pack-payload.ps1` |
| 5 | 编译壳 | launcher.cs | `dist-win/AzureFleet.exe` | `csc.exe` + 内嵌两个资源 |
| 6 | 汇总 | — | — | 打印大小 / 版本 / 使用提示 |

第 5 步的 `csc` 关键参数：

```powershell
/target:winexe                  # GUI 子系统，双击不弹黑窗
/platform:anycpu                # 不锁位数（node.exe 自身决定 x64）
/win32icon:build/icon.ico       # 资源管理器里显示的图标
/win32manifest:app.manifest     # 高 DPI 感知 + asInvoker（不要求管理员）
/resource:build/payload.bin,payload.bin   # ← 真正的应用负载
/resource:build/icon.ico,icon.ico         # ← 托盘图标
```

**版本号从 `package.json` 读**并写入 `AssemblyInfo.cs`，避免两处不一致。

### 产物矩阵

```
dist-win/AzureFleet.exe   32.65 MB   ← 唯一交付物
build/payload.bin         32.52 MB   ← 中间产物（.gitignore 已排除）
build/server.cjs           1.80 MB
build/icon.ico              53 KB
```

exe 相对 payload 只多 **~130 KB**（.NET 壳自身的 IL + 元数据 + Win32 资源）。

---

## 7. 命令行参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--port <n>` | `8787` | 监听端口，被占用会自动顺延 |
| `--data-dir <path>` | `%LOCALAPPDATA%\AzureFleet` | 数据根目录，覆盖默认与所有降级 |
| `--no-browser` | 关 | 不自动开浏览器 |
| `--console` | 关 | 前台控制台模式，实时打印服务日志，`Q`/`Ctrl+C` 退出 |
| `portable.txt` | — | exe 同目录放个空文件即切到便携模式（数据存 `.\AzureFleetData`） |

底层环境变量照常生效（在系统环境变量里设，或改 `自定义配置启动.bat` 之类的包装脚本）：

```
AZURE_PANEL_MASTER_KEY   # 凭据加密主密钥
AZURE_PANEL_PASSWORD     # 面板访问密码
AZURE_PANEL_PROXY        # 全局 SOCKS5 代理
```

---

## 8. 已验证行为

打包完成后逐项实测过（不是"应该能跑"）：

| 项 | 结果 |
| --- | --- |
| 首次启动解包 | 5 个文件 → `app\`，写 `.payload-hash` |
| 二次启动 | 日志 `负载已是最新，跳过解包`，~0.5s 就绪 |
| `/api/health` | 200 `{"ok":true}` |
| `/` 静态页 | 200，含 `#root` |
| `/assets/*.js` `/assets/*.css` | 200，283 KB / 13 KB 完整下发 |
| `/api/auth/status` `/api/cache` | 200 |
| 加密落盘 | `.data/master.key`(32B) + `settings.enc.json`(AES-GCM) 生成 |
| 设密码 → 未登录访问 | 401 正确拒绝 |
| 登录 → 再写操作 | 200 / 201 成功 |
| 错误密码 | 401 拒绝 |
| Splash 生命周期 | 日志 `splash shown → close requested → loop exited`，窗口枚举确认消失 |
| 强杀壳进程 | node 子进程被 Job Object 回收，端口释放，无孤儿 |
| 端口占用 | 自动顺延并写 `port.txt` |
| 第二实例启动 | 探测到已有实例 → 开浏览器 → 立即退出（<15s） |
| 持续运行 15s+ | 健康检查持续 200 |

---

## 9. 已知限制（诚实清单）

| 限制 | 说明 / 缓解 |
| --- | --- |
| **未签名** | 首次运行大概率触发 SmartScreen「更多信息 → 仍要运行」；企业环境可能被 Defender 拦。**正式分发前应做代码签名（EV 证书可免 SmartScreen）** |
| **体积 32.65 MB** | 98% 是 node.exe，压缩率已近极限。想瘦身只能换更小的运行时 |
| **解包后占 90 MB** | 落在 `%LOCALAPPDATA%`，卸载 = 删该目录 |
| **首次启动 2–5s** | 解包 90 MB 的代价；二次启动无此开销 |
| **依赖 .NET Framework 4.x** | Win7 SP1+ / Win10 / Win11 全部内置；**Server Core 可能没有**，需单独装 |
| **x64 假设** | 内嵌的是 x64 `node.exe`；要支持 ARM64 需另出一份 |
| **node.exe 可被 AV 启发式误报** | 内嵌再释放 node 是恶意软件常见手法，个别 AV 会报。签名可大幅缓解 |
| **无自动更新** | 换版本 = 重新下发 exe（用户 `.data` 不受影响） |
| **`server.cjs` 重建需联网** | 依赖 esbuild。离线环境只能复用现有 bundle —— 改了 `server/` 源码就必须先在有网机器上 `npm run build:server` |
| **Windows only** | 壳是 WinForms，天然如此 |

---

## 10. 复现步骤

```powershell
cd <项目根目录>

# 一次性：装依赖（需要网络，用于 esbuild）
npm install

# 1) 前端产物
npm run build

# 2) 后端 bundle（需要 esbuild；离线环境跳过此步，复用已有 build/server.cjs）
npm run build:server

# 3) 一键打包
npm run build:win
#   等价的显式调用（可指定 node.exe 路径）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File build\build-win.ps1 `
#       -NodeExe "D:\Program Files\nodejs\node.exe"

# 产物：dist-win\AzureFleet.exe
```

`package.json` 里的脚本：

```json
"build:server": "esbuild server/index.js --bundle --platform=node --target=node20 --format=cjs --outfile=build/server.cjs",
"build:win":    "powershell -NoProfile -ExecutionPolicy Bypass -File build/build-win.ps1"
```

### 文件清单

| 文件 | 作用 |
| --- | --- |
| [build/launcher.cs](build/launcher.cs) | C# 壳主程序（~990 行） |
| [build/build-win.ps1](build/build-win.ps1) | 六步构建编排 |
| [build/pack-payload.ps1](build/pack-payload.ps1) | payload.bin 打包器 |
| [build/make-icon.ps1](build/make-icon.ps1) | 多尺寸 ICO 生成（System.Drawing 现画） |
| [build/app.manifest](build/app.manifest) | 高 DPI 感知 + asInvoker + 长路径支持 |
| `build/payload.bin` | 中间产物，不入版本库 |
| `dist-win/AzureFleet.exe` | 最终交付物 |

---

## 11. 一句话总结

> **用系统自带的 C# 编译器写一个托盘宿主，把 `node.exe` + Express 后端 + React 前端 Deflate 压进单个 `payload.bin` 作为内嵌资源；首次运行解包到 `%LOCALAPPDATA%`，之后靠 SHA-256 标记跳过解包；子进程交给 Job Object 兜底回收，用户数据留在 `.data` 里跨版本继承。**

代价是 32.65 MB 体积和一次 2–5s 的首次解包；换来的是**目标机器零依赖、双击即用、离线可分发的单文件**。
