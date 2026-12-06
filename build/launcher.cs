// Azure Fleet - 单文件 Windows 启动器
//
// 设计目标：
//   1. 内嵌 node.exe + server.cjs + dist 静态资源，最终打包成单个 exe；
//   2. 首次运行解包到 %LOCALAPPDATA%\AzureFleet\app，后续启动直接复用；
//   3. .data 加密凭据目录位于 app\.data，跨版本升级不丢数据；
//   4. 托盘常驻，可打开面板 / 重启服务 / 查看日志 / 退出；
//   5. 通过 Job Object 保证启动器退出时 node 子进程一并回收，不留僵尸进程。
//
// 编译要求：.NET Framework 4.x 自带的 csc.exe，语法保持在 C# 5 水平。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace AzureFleet
{
    internal static class Program
    {
        private const string ProductName = "Azure Fleet";
        private const string PayloadResource = "payload.bin";
        private const string IconResource = "icon.ico";
        private const string PayloadMagic = "AFPAY1";
        private const string MutexName = "Global\\AzureFleetPanelLauncher";
        private const int DefaultPort = 8787;
        private const int HealthTimeoutSeconds = 90;

        internal static string ExeDir;
        internal static string RootDir;
        internal static string AppDir;
        internal static string DataHomeDir;
        internal static string LogDir;
        internal static int Port = DefaultPort;
        internal static bool ConsoleMode;
        internal static bool NoBrowser;

        [STAThread]
        private static int Main(string[] args)
        {
            ConsoleMode = HasFlag(args, "--console");
            NoBrowser = HasFlag(args, "--no-browser");

            int explicitPort = ReadIntArg(args, "--port");
            string explicitDataDir = ReadStringArg(args, "--data-dir");

            RootDir = string.IsNullOrEmpty(explicitDataDir)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AzureFleet")
                : Path.GetFullPath(explicitDataDir);

            // 便携模式：exe 同目录放置 portable.txt 时，数据随 exe 走
            string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            ExeDir = exeDir;
            if (string.IsNullOrEmpty(explicitDataDir) && exeDir != null && File.Exists(Path.Combine(exeDir, "portable.txt")))
            {
                RootDir = Path.Combine(exeDir, "AzureFleetData");
            }

            // 目录可写性探测：%LOCALAPPDATA% 被策略限制时依次降级到 exe 同目录、临时目录，
            // 保证在受限环境（漫游配置、只读 AppData、沙箱）下仍能启动。
            if (string.IsNullOrEmpty(explicitDataDir))
            {
                string[] candidates = new string[]
                {
                    RootDir,
                    (exeDir != null ? Path.Combine(exeDir, "AzureFleetData") : null),
                    Path.Combine(Path.GetTempPath(), "AzureFleet")
                };
                foreach (string candidate in candidates)
                {
                    if (string.IsNullOrEmpty(candidate)) continue;
                    if (TryPrepareRoot(candidate, out RootDir)) break;
                }
            }
            else
            {
                RootDir = Path.GetFullPath(explicitDataDir);
                if (!TryPrepareRoot(RootDir, out RootDir))
                {
                    Fail("指定的数据目录不可写：" + RootDir);
                    return 1;
                }
            }

            AppDir = Path.Combine(RootDir, "app");
            LogDir = Path.Combine(RootDir, "logs");
            string envHome = Environment.GetEnvironmentVariable("AZURE_FLEET_HOME");
            if (!string.IsNullOrEmpty(envHome))
            {
                DataHomeDir = Path.GetFullPath(envHome);
            }
            else if (string.IsNullOrEmpty(explicitDataDir) && !string.IsNullOrEmpty(exeDir) && Directory.Exists(Path.Combine(exeDir, ".data")))
            {
                // 兼容将旧版同级 .data 目录直接放在 AzureFleet.exe 旁边平滑升级的场景
                DataHomeDir = exeDir;
            }
            else
            {
                DataHomeDir = AppDir;
            }

            // ---- 单实例控制 ----
            bool ownedMutex = false;
            Mutex mutex = null;
            try
            {
                mutex = new Mutex(true, MutexName, out ownedMutex);
            }
            catch (UnauthorizedAccessException)
            {
                // 另一个用户会话持有，忽略
                ownedMutex = true;
            }

            if (!ownedMutex)
            {
                // 已有实例在跑：定位它并唤起浏览器后退出
                int runningPort = ReadStatePort();
                if (runningPort <= 0 || !ProbeHealth(runningPort, 1500))
                {
                    // 状态文件缺失或已过期，回退探测默认端口
                    runningPort = ProbeHealth(DefaultPort, 1200) ? DefaultPort : 0;
                }

                if (runningPort > 0)
                {
                    if (!ConsoleMode) WriteStatePort(runningPort);
                    if (!NoBrowser) OpenBrowser("http://127.0.0.1:" + runningPort + "/");
                    return 0;
                }

                if (!ConsoleMode)
                {
                    MessageBox.Show("Azure Fleet 已在运行中。\r\n若托盘图标被隐藏，请重新双击本程序打开面板。",
                        ProductName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                return 0;
            }

            int exitCode = 0;
            try
            {
                if (!ConsoleMode)
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                }

                int envPort = 0;
                int.TryParse(Environment.GetEnvironmentVariable("PORT"), out envPort);
                int startPort = explicitPort > 0 ? explicitPort : (envPort > 0 ? envPort : DefaultPort);
                using (Runtime runtime = new Runtime(startPort))
                {
                    exitCode = runtime.Run();
                }
            }
            catch (Exception ex)
            {
                Log("FATAL: " + ex);
                Fail("启动失败：\r\n" + ex.Message);
                exitCode = 1;
            }
            finally
            {
                try { if (mutex != null) mutex.ReleaseMutex(); }
                catch { }
                if (mutex != null) mutex.Dispose();
            }

            return exitCode;
        }

        // ------------------------------------------------------------------
        // 运行时主体
        // ------------------------------------------------------------------
        private sealed class Runtime : IDisposable
        {
            private readonly NotifyIcon _tray;
            private Process _server;
            private JobObject _job;
            private string _localAppData;
            private bool _disposed;

            public Runtime(int preferredPort)
            {
                Port = preferredPort;
                _tray = new NotifyIcon();
                _tray.Text = ProductName + " 正在启动…";
                _tray.Icon = LoadAppIcon();
                _tray.Visible = !ConsoleMode;

                ContextMenuStrip menu = new ContextMenuStrip();
                menu.Items.Add("打开面板", null, delegate { OpenBrowser("http://127.0.0.1:" + Port + "/"); });
                menu.Items.Add("复制访问地址", null, delegate
                {
                    try { Clipboard.SetText("http://127.0.0.1:" + Port + "/"); } catch { }
                });
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("打开数据目录", null, delegate
                {
                    try
                    {
                        string dataPath = Path.Combine(DataHomeDir ?? AppDir, ".data");
                        Directory.CreateDirectory(dataPath);
                        Process.Start("explorer.exe", dataPath);
                    }
                    catch { }
                });
                menu.Items.Add("打开日志目录", null, delegate
                {
                    try { Process.Start("explorer.exe", LogDir); } catch { }
                });
                menu.Items.Add("重启服务", null, delegate { RestartServer(); });
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("退出", null, delegate { _requestExit = true; Application.Exit(); });
                _tray.ContextMenuStrip = menu;
                _tray.DoubleClick += delegate { OpenBrowser("http://127.0.0.1:" + Port + "/"); };
            }

            private bool _requestExit;
            private Splash _splash;

            public int Run()
            {
                if (ConsoleMode)
                {
                    StartupPhase();
                    ConsolePhase();
                    StopServer();
                    ClearStatePort();
                    return 0;
                }

                // GUI 模式：启动流程放到后台线程，splash 用自己的消息循环保持重绘与响应，
                // 服务就绪后立刻关闭 splash，再进入托盘消息循环。
                // （旧实现把 splash.Close() 放在 RunCore 返回之后，而 RunCore 末尾会阻塞在
                //   Application.Run()，导致 splash 永远不会关闭。）
                _splash = new Splash();
                _splash.Show();          // 先创建窗口句柄，后台线程的 BeginInvoke 才可靠
                _splash.Refresh();
                Log("splash shown");

                int startupExit = 0;
                Exception startupError = null;

                Thread worker = new Thread(delegate()
                {
                    try
                    {
                        startupExit = StartupPhase();
                    }
                    catch (Exception ex)
                    {
                        startupError = ex;
                        Log("startup failed: " + ex);
                    }
                    finally
                    {
                        CloseSplashSafely();
                    }
                });
                worker.IsBackground = true;
                worker.Name = "azure-fleet-startup";
                worker.Start();

                // 启动阶段的帧绘制由这条消息循环驱动；splash 关闭（OnFormClosed -> ExitThread）后
                // Application.Run() 立即返回，转入托盘阶段。
                try { Application.Run(); }
                catch (Exception ex) { Log("splash message loop error: " + ex.Message); }

                // 消息循环可能因异常提前退出，等启动线程收尾后再判断结果
                try { worker.Join(30000); } catch { }

                if (startupError != null)
                {
                    Fail("启动失败：\r\n" + startupError.Message);
                    return 1;
                }
                if (startupExit != 0) return startupExit;

                Log("splash loop exited, entering tray phase");
                return TrayPhase();
            }

            // 启动阶段：解包负载 + 拉起服务 + 等待健康检查（可在后台线程执行）
            private int StartupPhase()
            {
                SetStatus("正在解包运行时…");
                ExtractPayload();

                string nodeExe = Path.Combine(AppDir, "node.exe");
                string serverJs = Path.Combine(AppDir, "server.cjs");
                if (!File.Exists(nodeExe)) throw new FileNotFoundException("缺少 node.exe", nodeExe);
                if (!File.Exists(serverJs)) throw new FileNotFoundException("缺少 server.cjs", serverJs);

                _job = JobObject.Create();

                SetStatus("正在启动服务…");
                Port = ResolvePort(Port);
                WriteStatePort(Port);   // 端口一确定就登记，便于第二个实例直接唤起
                StartServer(nodeExe, serverJs);

                SetStatus("等待服务就绪…");
                if (!WaitForHealth(Port, HealthTimeoutSeconds))
                {
                    throw new TimeoutException(
                        "服务启动超时，未能通过健康检查。\r\n\r\n最近日志：\r\n" + TailLog(40));
                }

                SetStatus("已就绪，正在打开面板…");
                return 0;
            }

            // 控制台模式的前台循环
            private void ConsolePhase()
            {
                Console.WriteLine();
                Console.WriteLine("  " + ProductName + " 已启动: http://127.0.0.1:" + Port + "/");
                Console.WriteLine("  按 Ctrl+C 退出。");
                Console.WriteLine();

                // stdin 被重定向时 Console.KeyAvailable 会抛异常，先探测一次可用性
                bool interactive = true;
                try { bool probe = Console.KeyAvailable; }
                catch { interactive = false; }

                while (_server != null && !_server.HasExited)
                {
                    Thread.Sleep(400);
                    if (!interactive) continue;
                    try
                    {
                        if (!Console.KeyAvailable) continue;
                        ConsoleKeyInfo key = Console.ReadKey(true);
                        if (key.Key == ConsoleKey.Q
                            || (key.Modifiers == ConsoleModifiers.Control && key.Key == ConsoleKey.C))
                        {
                            break;
                        }
                    }
                    catch
                    {
                        interactive = false;
                    }
                }
            }

            // 托盘阶段：设置托盘文案、提示气泡与浏览器，然后进入托盘消息循环
            private int TrayPhase()
            {
                _tray.Text = ProductName + " (127.0.0.1:" + Port + ")";
                ShowBalloon(ProductName, "面板已就绪：http://127.0.0.1:" + Port + "/");
                if (!NoBrowser) OpenBrowser("http://127.0.0.1:" + Port + "/");

                Application.Run();

                StopServer();
                ClearStatePort();
                return 0;
            }

            // 从后台线程安全关闭 splash：关闭动作必须回到 UI 线程执行
            private void CloseSplashSafely()
            {
                Splash splash = _splash;
                if (splash == null) return;
                try
                {
                    if (splash.IsHandleCreated && !splash.IsDisposed)
                        splash.BeginInvoke(new MethodInvoker(delegate { splash.Close(); }));
                    else
                        splash.Close();
                    Log("splash close requested");
                }
                catch (Exception ex)
                {
                    Log("close splash failed: " + ex.Message);
                }
            }

            // -- 服务进程管理 ------------------------------------------------
            private void StartServer(string nodeExe, string serverJs)
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = nodeExe;
                psi.Arguments = "\"" + serverJs + "\"";
                psi.WorkingDirectory = AppDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                string envHost = Environment.GetEnvironmentVariable("HOST");
                psi.EnvironmentVariables["PORT"] = Port.ToString();
                psi.EnvironmentVariables["HOST"] = string.IsNullOrEmpty(envHost) ? "127.0.0.1" : envHost;
                psi.EnvironmentVariables["NODE_ENV"] = "production";
                if (!string.IsNullOrEmpty(DataHomeDir))
                {
                    psi.EnvironmentVariables["AZURE_FLEET_HOME"] = DataHomeDir;
                }

                _localAppData = Path.Combine(LogDir, "server-" + DateTime.Now.ToString("yyyyMMdd") + ".log");

                _server = new Process();
                _server.StartInfo = psi;
                _server.EnableRaisingEvents = true;
                _server.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog(e.Data);
                };
                _server.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog("[stderr] " + e.Data);
                };
                _server.Exited += delegate
                {
                    if (_requestExit) return;
                    try
                    {
                        ShowBalloon(ProductName, "服务进程已退出，可在托盘菜单选择「重启服务」。");
                        if (!ConsoleMode) _tray.Text = ProductName + " (已停止)";
                    }
                    catch { }
                };

                _server.Start();
                _server.BeginOutputReadLine();
                _server.BeginErrorReadLine();

                if (_job != null) _job.Assign(_server);
                AppendLog("=== " + ProductName + " 启动 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
                AppendLog("工作目录: " + AppDir);
                AppendLog("监听端口: " + Port);
            }

            private void StopServer()
            {
                Process proc = _server;
                if (proc == null) return;
                try
                {
                    if (!proc.HasExited)
                    {
                        proc.Kill();
                        proc.WaitForExit(5000);
                    }
                }
                catch { }
                try { proc.Dispose(); } catch { }
                _server = null;
                if (_job != null) { _job.Dispose(); _job = null; }
            }

            private void RestartServer()
            {
                try
                {
                    SetStatus("正在重启服务…");
                    StopServer();
                    string nodeExe = Path.Combine(AppDir, "node.exe");
                    string serverJs = Path.Combine(AppDir, "server.cjs");
                    _job = JobObject.Create();
                    Port = ResolvePort(Port);
                    StartServer(nodeExe, serverJs);
                    if (WaitForHealth(Port, HealthTimeoutSeconds))
                    {
                        SetStatus(ProductName + " - 已就绪", "http://127.0.0.1:" + Port + "/");
                        _tray.Text = ProductName + " (127.0.0.1:" + Port + ")";
                        ShowBalloon(ProductName, "服务已重启：http://127.0.0.1:" + Port + "/");
                    }
                    else
                    {
                        ShowBalloon(ProductName, "重启后健康检查未通过，请查看日志。");
                    }
                }
                catch (Exception ex)
                {
                    Log("RestartServer failed: " + ex);
                    ShowBalloon(ProductName, "重启失败：" + ex.Message);
                }
            }

            // -- payload 解包 -------------------------------------------------
            private void ExtractPayload()
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream res = asm.GetManifestResourceStream(PayloadResource))
                {
                    if (res == null) throw new InvalidOperationException("exe 内缺少内嵌负载 (payload.bin)");

                    byte[] payload;
                    using (MemoryStream ms = new MemoryStream())
                    {
                        res.CopyTo(ms);
                        payload = ms.ToArray();
                    }

                    string expectedHash = Sha256(payload);
                    string markerPath = Path.Combine(AppDir, ".payload-hash");
                    string nodeExe = Path.Combine(AppDir, "node.exe");
                    string serverJs = Path.Combine(AppDir, "server.cjs");

                    bool upToDate = File.Exists(markerPath)
                        && File.ReadAllText(markerPath).Trim() == expectedHash
                        && File.Exists(nodeExe)
                        && File.Exists(serverJs)
                        && Directory.Exists(Path.Combine(AppDir, "dist"));

                    if (upToDate)
                    {
                        AppendLog("负载已是最新，跳过解包。");
                        return;
                    }

                    Directory.CreateDirectory(AppDir);
                    string oldDist = Path.Combine(AppDir, "dist");
                    try { if (Directory.Exists(oldDist)) Directory.Delete(oldDist, true); } catch { }
                    ExtractEntries(payload);

                    try { File.WriteAllText(markerPath, expectedHash); }
                    catch (Exception ex) { Log("写标记文件失败: " + ex.Message); }
                }
            }

            private void ExtractEntries(byte[] payload)
            {
                int total = 0;
                using (MemoryStream ms = new MemoryStream(payload))
                using (BinaryReader reader = new BinaryReader(ms, Encoding.UTF8))
                {
                    byte[] magic = reader.ReadBytes(PayloadMagic.Length);
                    if (Encoding.ASCII.GetString(magic) != PayloadMagic)
                        throw new InvalidDataException("负载头部校验失败");

                    uint version = reader.ReadUInt32();
                    if (version != 1) throw new InvalidDataException("不支持的负载版本: " + version);

                    uint count = reader.ReadUInt32();
                    for (uint i = 0; i < count; i++)
                    {
                        int nameLen = reader.ReadUInt16();
                        string name = Encoding.UTF8.GetString(reader.ReadBytes(nameLen));
                        long rawLen = reader.ReadInt64();
                        long compLen = reader.ReadInt64();
                        byte[] compressed = reader.ReadBytes((int)compLen);

                        string target = Path.Combine(AppDir, name.Replace('/', Path.DirectorySeparatorChar));
                        string targetDir = Path.GetDirectoryName(target);
                        if (!string.IsNullOrEmpty(targetDir)) Directory.CreateDirectory(targetDir);

                        using (MemoryStream input = new MemoryStream(compressed))
                        using (DeflateStream inflate = new DeflateStream(input, CompressionMode.Decompress))
                        using (FileStream output = File.Create(target))
                        {
                            inflate.CopyTo(output);
                        }

                        total++;
                    }
                }
                AppendLog("负载解包完成，共 " + total + " 个文件 -> " + AppDir);
            }

            // -- 端口与健康检查 ------------------------------------------------
            private static int ResolvePort(int preferred)
            {
                // 首选端口若已被别的程序占用，则在其后寻找空闲端口
                for (int p = preferred; p < preferred + 200; p++)
                {
                    if (p > 65535) break;
                    if (IsPortFree(p)) return p;
                }
                // 兜底：让系统分配
                TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
                listener.Start();
                int port = ((IPEndPoint)listener.LocalEndpoint).Port;
                listener.Stop();
                return port;
            }

            private static bool IsPortFree(int port)
            {
                TcpListener listener = null;
                try
                {
                    listener = new TcpListener(IPAddress.Loopback, port);
                    listener.Start();
                    return true;
                }
                catch (SocketException)
                {
                    return false;
                }
                finally
                {
                    if (listener != null) { try { listener.Stop(); } catch { } }
                }
            }

            private static bool WaitForHealth(int port, int timeoutSeconds)
            {
                DateTime deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
                while (DateTime.UtcNow < deadline)
                {
                    if (ProbeHealth(port, 1200)) return true;
                    Thread.Sleep(250);
                }
                return false;
            }

            // -- 状态与日志 ----------------------------------------------------
            private void SetStatus(string text)
            {
                if (ConsoleMode) { Console.WriteLine(text); return; }

                // splash 文案更新必须回到 UI 线程，否则跨线程访问控件会抛异常
                Splash splash = _splash;
                if (splash != null)
                {
                    try
                    {
                        if (splash.IsHandleCreated && !splash.IsDisposed)
                        {
                            splash.BeginInvoke(new MethodInvoker(delegate { splash.SetMessage(text); }));
                        }
                        else
                        {
                            splash.SetMessage(text);
                        }
                    }
                    catch { }
                }

                if (_tray != null)
                {
                    try { _tray.Text = text.Length > 63 ? text.Substring(0, 63) : text; }
                    catch { }
                }
            }

            private void SetStatus(string text, string ignore)
            {
                SetStatus(text);
            }

            private void ShowBalloon(string title, string body)
            {
                if (ConsoleMode || _tray == null) return;
                try
                {
                    _tray.BalloonTipTitle = title;
                    _tray.BalloonTipText = body;
                    _tray.ShowBalloonTip(4000);
                }
                catch { }
            }

            private void AppendLog(string line)
            {
                try
                {
                    string stamped = DateTime.Now.ToString("HH:mm:ss") + "  " + line;
                    File.AppendAllText(_localAppData ?? Path.Combine(LogDir, "launcher.log"), stamped + Environment.NewLine, Encoding.UTF8);
                }
                catch { }

                if (ConsoleMode) Console.WriteLine(line);
            }

            private string TailLog(int maxLines)
            {
                try
                {
                    string path = _localAppData ?? Path.Combine(LogDir, "launcher.log");
                    if (!File.Exists(path)) return "（无日志）";
                    string[] lines = File.ReadAllLines(path);
                    int start = Math.Max(0, lines.Length - maxLines);
                    StringBuilder sb = new StringBuilder();
                    for (int i = start; i < lines.Length; i++) sb.AppendLine(lines[i]);
                    return sb.ToString();
                }
                catch (Exception ex)
                {
                    return "（读取日志失败: " + ex.Message + "）";
                }
            }

            public void Dispose()
            {
                if (_disposed) return;
                _disposed = true;
                StopServer();
                if (_splash != null)
                {
                    try { _splash.Dispose(); } catch { }
                    _splash = null;
                }
                if (_tray != null)
                {
                    _tray.Visible = false;
                    _tray.Dispose();
                }
            }
        }

        // ------------------------------------------------------------------
        // 工具方法
        // ------------------------------------------------------------------
        // 探测数据根目录是否可创建且可写：写一个探针文件，成功即采用
        internal static bool TryPrepareRoot(string candidate, out string resolved)
        {
            resolved = candidate;
            try
            {
                string root = Path.GetFullPath(candidate);
                Directory.CreateDirectory(root);
                Directory.CreateDirectory(Path.Combine(root, "logs"));

                string probe = Path.Combine(root, ".write-probe");
                File.WriteAllText(probe, DateTime.UtcNow.Ticks.ToString());
                File.Delete(probe);

                resolved = root;
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal static bool ProbeHealth(int port, int timeoutMs)        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                request.Method = "GET";
                request.Timeout = timeoutMs;
                request.Proxy = null;
                request.ReadWriteTimeout = timeoutMs;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    string body = reader.ReadToEnd();
                    return response.StatusCode == HttpStatusCode.OK && body.IndexOf("ok", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        internal static void OpenBrowser(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
                try { Process.Start("explorer.exe", url); } catch { }
            }
        }

        internal static void Log(string message)
        {
            try
            {
                if (string.IsNullOrEmpty(LogDir)) Directory.CreateDirectory(LogDir);
                File.AppendAllText(Path.Combine(LogDir, "launcher.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        internal static void Fail(string message)
        {
            Log("FAIL: " + message);
            if (ConsoleMode)
            {
                Console.Error.WriteLine(message);
                return;
            }
            try
            {
                MessageBox.Show(message, ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch { }
        }

        internal static Icon LoadAppIcon()
        {
            try
            {
                using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream(IconResource))
                {
                    if (res != null) return new Icon(res);
                }
            }
            catch { }
            return SystemIcons.Application;
        }

        internal static string Sha256(byte[] data)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(data);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        // -- 状态文件 --------------------------------------------------------
        internal static void WriteStatePort(int port)
        {
            try { File.WriteAllText(Path.Combine(RootDir, "port.txt"), port.ToString()); } catch { }
        }

        internal static void ClearStatePort()
        {
            try
            {
                string path = Path.Combine(RootDir, "port.txt");
                if (File.Exists(path)) File.Delete(path);
            }
            catch { }
        }

        internal static int ReadStatePort()
        {
            try
            {
                string path = Path.Combine(RootDir, "port.txt");
                if (!File.Exists(path)) return 0;
                int port;
                if (int.TryParse(File.ReadAllText(path).Trim(), out port)) return port;
            }
            catch { }
            return 0;
        }

        // -- 参数解析 --------------------------------------------------------
        private static bool HasFlag(string[] args, string flag)
        {
            foreach (string a in args)
            {
                if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static int ReadIntArg(string[] args, string name)
        {
            string value = ReadStringArg(args, name);
            int parsed;
            if (!string.IsNullOrEmpty(value) && int.TryParse(value, out parsed)) return parsed;
            return 0;
        }

        private static string ReadStringArg(string[] args, string name)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase))
                {
                    if (i + 1 < args.Length) return args[i + 1];
                    return null;
                }
                if (args[i].StartsWith(name + "=", StringComparison.OrdinalIgnoreCase))
                {
                    return args[i].Substring(name.Length + 1);
                }
            }
            return null;
        }
    }

    // ----------------------------------------------------------------------
    // 启动时的小型进度窗口
    // ----------------------------------------------------------------------
    internal sealed class Splash : Form
    {
        private readonly Label _label;
        private string _message = "Azure Fleet 正在启动…";

        public Splash()
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(360, 96);
            BackColor = Color.FromArgb(17, 24, 39);
            ShowInTaskbar = false;
            TopMost = true;

            _label = new Label();
            _label.Text = _message;
            _label.ForeColor = Color.FromArgb(229, 231, 235);
            _label.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Regular, GraphicsUnit.Point);
            _label.AutoSize = false;
            _label.TextAlign = ContentAlignment.MiddleCenter;
            _label.Dock = DockStyle.Fill;
            Controls.Add(_label);

            try { Icon = Program.LoadAppIcon(); } catch { }
        }

        // 外部（后台启动线程）更新提示文案，调用方负责封送到 UI 线程
        public void SetMessage(string text)
        {
            _message = text ?? string.Empty;
            if (_label != null && !_label.IsDisposed) _label.Text = _message;
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try
            {
                // 圆角 + 阴影边缘
                Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width, Height, 12, 12));
            }
            catch { }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            // 关闭 splash 即结束 Application.Run(splash) 的消息循环
            try { Application.ExitThread(); }
            catch { }
        }

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateRoundRectRgn(int x1, int y1, int x2, int y2, int cx, int cy);
    }

    // ----------------------------------------------------------------------
    // Job Object：保证启动器退出时 node 子进程被系统回收
    // ----------------------------------------------------------------------
    internal sealed class JobObject : IDisposable
    {
        private IntPtr _handle;
        private bool _disposed;

        private JobObject(IntPtr handle) { _handle = handle; }

        public static JobObject Create()
        {
            IntPtr handle = CreateJobObject(IntPtr.Zero, null);
            if (handle == IntPtr.Zero) return null;

            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr buffer = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, buffer, false);
                SetInformationJobObject(handle, JobObjectExtendedLimitInformation, buffer, (uint)length);
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
            return new JobObject(handle);
        }

        public void Assign(Process process)
        {
            if (_handle == IntPtr.Zero || process == null) return;
            try { AssignProcessToJobObject(_handle, process.Handle); }
            catch (Exception ex) { Program.Log("AssignProcessToJobObject failed: " + ex.Message); }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            if (_handle != IntPtr.Zero)
            {
                CloseHandle(_handle);
                _handle = IntPtr.Zero;
            }
        }

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr info, uint length);

        [DllImport("kernel32.dll")]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);
    }
}
