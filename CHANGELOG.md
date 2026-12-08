# Changelog

## v4.2.3

- **修复 DigitalOcean 创建 Droplet 实例时「开始创建」按钮无法点击及区域列表串台的问题**：
  - 修复创建实例弹窗拉取账号订阅/配额列表时仅按 Azure 状态（`Enabled` / `Warned`）过滤，导致 DigitalOcean 正常账号返回的 `active`（及 `warning`）状态被误判为空并将 `subscriptionId` 清空，进而导致「开始创建」按钮一直处于禁用状态的问题。
  - 为创建弹窗的订阅、部署区域能力预检、区域规格查询增加异步请求序号与切号竞态丢弃保护，并补充 DigitalOcean 机房兜底列表（`doRegions`），解决从 Azure 账号切换到 DigitalOcean 账号时区域下拉框被后返回的旧请求覆盖为 `East Asia · 香港` 等 Azure 区域的问题。
  - 转义主机名输入框 `pattern` 属性中的连字符（`\-`），消除现代 Chromium 浏览器在 HTML5 正则 `/v` 模式下的控制台报错并恢复原生主机名格式校验。
  - 修复 Windows 打包脚本 `build/build-win.ps1` 在中文 Windows PowerShell 5.1 下读取 `package.json` 缺少 `-Encoding UTF8` 导致 `ConvertFrom-Json` 编码报错的问题。

## v4.2.2

- **新增 Azure AI 配额等级（`Tier 0` / `Tier 1`+）自动识别与标签展示**：
  - 对接微软官方 `Microsoft.CognitiveServices/quotaTiers` 接口读取订阅 `currentTierName`（对于尚未激活认知服务的新订阅，支持自动注册资源提供程序并结合 OpenAI TPM 配额与订阅类型双重回退判定）。
  - 在「账号与订阅」的列表视图与卡片视图中，于 Azure 账号邮箱/名称右侧直观显示 `Tier 0` 或 `Tier 1` 等级小标签（悬停可查看原始层级、判定来源与升级策略），并支持按 `Tier 1 及以上` / `Tier 0` 直接筛选过滤。

## v4.2.1

- **修复 `v4.2.0` 启动后打开网页白屏的问题**：
  - 修复 `App` 组件内新增的账号聚合 `useMemo` Hooks 放在了登录态检查 `if (authState.checking) return` 之后，导致首次鉴权完成后触发 React Hooks 数量不一致报错并卸载根节点白屏的问题。
  - 新增全局 `RootErrorBoundary` 前端异常兜底卡片（支持一键清理本地前端快照重载），并在 Windows 启动器升级解包前自动清理旧版残留 `dist` 静态文件。

## v4.2.0

- **重构「账号与订阅」为高密度多账号管理台（支持列表 / 卡片双视图切换）**：
  - 默认采用紧凑表格视图，一屏可浏览与管理数十个 Azure / DigitalOcean 账号，同时保留紧凑三列卡片视图一键切换。
  - 新增多维快速检索与筛选栏：支持按云厂商（`全部云 / Azure / DO`）、健康状态（`正常 / 已禁用·异常 / 告警·无订阅`）、订阅额度类型（`Students` / `FreeTrial` / `PayAsYouGo` / `DO`）、代理模式（`独立代理 / 全局默认`）实时过滤，并支持按异常状态、实例数、消费额或名称排序。
  - 新增账号批量运维能力：支持多选账号**批量查账单**、**批量配置/清除独立 SOCKS5 代理**、**批量移除账号**，并提供「**一键选异常号**」快速清理死号/禁用号。
  - 优化交互细节与大账号加载性能：支持自定义账号备注名、点击账号实例数一键跳转「虚拟机实例」筛选对应机器、点击订阅胶囊直达配额详情；账号概览新增本地快照秒开与 5 并发渐进式刷新，避免多账号并发阻塞代理。

## v4.1.3

- **修复已禁用 / 异常 Azure 订阅被隐藏并误报「状态正常」的问题**：
  - 解决服务主体（Service Principal）凭据本身有效但名下订阅处于 `Disabled`（已禁用 / 免费试用额度到期）、`PastDue`（欠费）或 `Warned`（告警）时，旧版静默过滤非 `Enabled` 订阅导致显示「订阅数 0 + 绿色状态正常」的问题。
  - 「账号与订阅」卡片现完整展示所有状态订阅并标注状态徽章（`已禁用 Disabled` / `欠费 PastDue` / `告警 Warned` / `正常`），当名下无可用订阅时账号右上角直接红字告警「订阅已禁用」或黄字提示「无订阅权限」。
  - 「创建虚拟机」弹窗在选择仅含已禁用订阅的账号时，明确提示订阅不可用原因，不再显示空白下拉框；订阅详情页支持安全查看已禁用订阅的基础信息。
- **精简并完善 GitHub Releases 自动发版说明**：
  - 移除固定的「Windows 64 位免安装版下载」与「平滑升级说明」模板文案。
  - 新增 `CHANGELOG.md` 自动提取与 Git 提交记录回退机制，每次发版自动写入当前版本的具体更新内容与 SHA-256 校验值。

## v4.1.2

- **全站换装纯本地高清 `.ico` 云厂商图标（零外链）**：内置多尺寸 `azure.ico`、`digitalocean.ico` 与浏览器标签栏 `favicon.ico`，统一替换账号卡片、全局概览、实例列表、筛选栏、导入/创建弹窗及详情页的云平台标识，并移除外部字体链接。

## v4.1.1

- **接入 GitHub Actions 云端自动编译与发版流水线**：在 `windows-latest` 环境使用 Node.js 22 LTS 与 C# WinForms 托盘启动器自动编译单文件 `AzureFleet.exe`，通过端到端健康自检后自动发布至 Releases。

## v4.1

- **新增 DigitalOcean 双云管理与 SQLite 本地加密数据库**：支持批量导入 DO API Token、机房库存与价格预检、换 Reserved IP、Cloud Firewall 管理，以及内置 `node:sqlite` + `AES-256-GCM` 持久化存储。
