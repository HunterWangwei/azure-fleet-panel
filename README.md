# Azure Fleet — Azure & DigitalOcean 双云开机面板

**Azure Fleet** 是一款轻量、本地优先的 **Azure 开机面板与 DigitalOcean 开机面板（AZ / DO 多账号云服务器统一管理控制台）**。支持在一个面板内同时托管多个 **Azure 服务主体（Service Principal）** 与 **DigitalOcean API Token**，实现跨平台跨账号秒级查看与批量开关机、智能库存与配额预检创建实例（Linux 默认开通 `root` 密码登录、SSH 密钥簿一键自动同步注入）、一键更换静态公网 IP（Azure Standard IP / DO Reserved IP）、在线配置防火墙规则（Azure NSG / DO Cloud Firewall）、通用 OpenSSH 密钥对生成与导出、区域配额与月度账单监控、多渠道 Webhook 异常封号告警以及全局/账号级 SOCKS5 代理分流。

同时提供 **Windows 64 位免安装单文件版（`AzureFleet.exe`）** 与 **跨平台 Node.js 源码版**，所有敏感凭据均通过 `AES-256-GCM` 加密存储于本机 **SQLite 数据库（`.data/azure-fleet.db`）**，不经过任何第三方中转服务器。

> **检索关键词**：`Azure 开机面板` · `AZ 开机面板` · `DigitalOcean 开机面板` · `DO 开机面板` · `Azure 多账号管理面板` · `DigitalOcean 多账号面板` · `云服务器换 IP 面板`

> **安全提示**：本项目默认仅监听本机 `127.0.0.1` 并内置 `Origin` 跨站请求防护。面板托管的云凭据具备实例创建与销毁权限；若需在内网 NAS、Tailscale 或公网反向代理环境下访问，请务必开启**面板访问密码保护**并启用 HTTPS。

## 功能特性

### 双云多账号托管与网络分流

* **Azure + DigitalOcean 统一接入**：

  * **Azure 服务主体**：支持粘贴 `az ad sp create-for-rbac` 生成的单个 JSON 对象或数组，相同 `appId` + `tenant` 自动覆盖更新。

  * **DigitalOcean Personal Access Token**：支持**按行批量粘贴多个 Token**（每行一个 Token 或 `备注名,Token` 格式）或 JSON 数组，导入时自动调用 `/v2/account` 与 `/v2/customers/my/balance` 识别注册邮箱、账户状态（`active` / `warning` / `locked`）、Droplet 限额上限与账户账单/赠金余额。

* **SQLite 本地强加密存储**：采用内置 **SQLite（WAL 高并发模式）+ `AES-256-GCM`** 存储架构（`.data/azure-fleet.db`），服务主体密码、DigitalOcean Token、代理认证信息、托管私钥与面板密码哈希全程加密落盘，前端 API 自动脱敏；旧版 `.enc.json` 或旧版 SQLite 表结构在启动时会自动无损升级。

* **双层 SOCKS5 代理**：支持配置全局默认代理与账号级独立代理（账号级优先级更高），Azure 与 DigitalOcean 请求均走连接池复用，支持 `socks5://`（本机解析 DNS）与 `socks5h://`（远端代理解析 DNS，防污染推荐）。

### 虚拟机 / Droplet 智能开机编排与全生命周期运维

* **跨云跨账号秒级汇总**：支持按云平台（`全部云 / Azure / DigitalOcean`）、运行状态、归属账号、区域/机房及关键词实时筛选，一键批量开机、重启、关机/释放与级联删除。

* **智能开机预检（杜绝 0 款可开盲试）**：

  * **Azure 区域与规格实时预检**：自动核查订阅开放区域、订阅限制、可用区约束与剩余 vCPU 水位，支持 `x64`、高性价比 `ARM64 Ampere` 与低至 1\~2 折的 `Azure Spot` 竞价实例。

  * **DigitalOcean 机房库存与限额实时预检**：实时拉取 `/v2/regions` 与 `/v2/sizes` 库存及账号剩余可开台数（`droplet_limit - 已开数`），直观展示 `$4/月`、`$6/月` 等各档规格的 vCPU、内存、SSD 容量、月含流量（TB）及库存状态。

  * **严格可用分组**：凡是当前模式下实际可开规格数为 `0` 的区域或机房，一律自动归入 `✕ 不可用 / 受限区域` 并明确标注受限原因。

* **Linux 默认开通 `root` 密码登录与 Cloud-init 预设**：

  * **Azure Linux** 预配完成后自动配置 `PermitRootLogin yes`；**DigitalOcean Droplet** 通过开机 Cloud-init 自动写入你指定的 `root` 密码并开启密码 SSH 登录（无需再去邮箱翻找随机初始密码）。

  * 内置一键填入开启 BBR 加速、自动安装 Docker、挂载 2GB Swap 等开机脚本模板。

* **SSH 密钥簿 · 生成、跨云导出与 DO 自动同步**：

  * 支持在面板内直接生成标准 **OpenSSH `Ed25519`（推荐）** 或 **`RSA 4096`** 密钥对，支持单键复制、导出 `.pub` 公钥、导出 `.pem` 私钥及批量导出 `authorized_keys` 合集。

  * 创建 DigitalOcean Droplet 时选填密钥簿中的公钥，面板会自动计算 MD5 指纹并同步上传至目标 DO 账户，无需手动前往 DO 后台添加公钥。

  * **全云厂商通用**：导出的标准公私钥同样可直接用于阿里云、腾讯云、华为云、AWS、GCP、Oracle Cloud（甲骨文云）、Vultr、搬瓦工及任意 Linux 主机。

* **一键更换静态公网 IP 与防残留计费级联删除**：

  * **Azure**：无损热切换新 Standard 静态公网 IPv4 并自动销毁旧 IP；删机自动清理关联 NIC、静态公网 IP、托管磁盘与专属 NSG/VNet。

  * **DigitalOcean**：一键分配并绑定新 Reserved IP（保留静态 IP）同时自动解绑销毁旧 Reserved IP；删除 Droplet 时自动解绑清理关联的保留静态 IP 与专属 Cloud Firewall，防止未挂载的 Reserved IP 按月产生闲置扣费（`$5/月`）。

* **在线防火墙与免 SSH 救砖**：支持在详情页直接增删 **Azure NSG** 或 **DigitalOcean Cloud Firewall** 入站端口规则；Azure 支持网页端免 SSH `runCommand` 脚本回显与强制改密，DigitalOcean 支持触发官方 `password_reset` 重置密码。

### 流量监控、配额自动激活、账单与告警巡检

* **单机流量与 CPU 监控**：对接 **Azure Monitor** 与 **DigitalOcean Monitoring API**，在详情页展示公网出站/入站流量（GB）与近 24 小时平均 CPU 负载柱状图。

* **配额与月度成本追踪**：Azure 支持区域 Compute/Network 配额查询（新号自动注册激活资源提供程序）与 Cost Management 月底预测；DigitalOcean 直观展示全局 Droplet 配额水位、本月已用消费（`month_to_date_usage`）与账户余额（`account_balance`）。

* **双云定时巡检与多平台 Webhook 推送**：后台自动巡检 Azure 订阅异常（`Disabled` / `Warned` / `PastDue`）、DigitalOcean 账户风控状态（`warning` / `locked`）及单账号月账单超阈值风险，原生适配 **Telegram Bot、Bark、飞书、企业微信、Discord 与通用 JSON Webhook**。

## 环境要求与运行方式

### 方式一：Windows 免安装独立运行版（推荐本地桌面用户）

无需安装 Node.js 或外部数据库：

1. 解压 `AzureFleet-v4.1-win-x64.zip` 到任意目录。

2. 双击运行 `AzureFleet.exe`，程序默认监听 `http://127.0.0.1:8787` 并自动打开浏览器进入控制台（若首次启动出现 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」）。

3. 如需修改监听端口、预设面板密码或全局代理，可右键编辑同目录下的 `自定义配置启动.bat` 后双击运行。

### 方式二：Node.js 源码部署（Linux / macOS / Windows / Docker）

* **Node.js**：`22.5.0` 或更高版本（推荐 Node.js 22 LTS，内置原生 `node:sqlite` 引擎，无需编译任何 C++ 原生依赖）

* **网络环境**：可直连或通过 `socks5://` / `socks5h://` 代理访问 Azure 与 `api.digitalocean.com`

安装依赖并运行：

```bash
npm install
npm run build
npm start
```

* 生产访问地址：`http://127.0.0.1:8787`（开发模式可执行 `npm run dev` 访问 `http://127.0.0.1:5173`）

## 获取云平台 API 开机凭据

### 1. 获取 Azure 服务主体凭据

登录 [Azure Portal](https://portal.azure.com)，点击顶部栏右侧的 **Cloud Shell** 图标（`>_`）选择 **Bash**，执行以下命令一键生成具备当前订阅 `Contributor` 权限的 JSON 凭据：

```bash
SUB_ID=$(az account show --query id -o tsv)
az ad sp create-for-rbac --name "azure-fleet-$(date +%s)" --role Contributor --scopes "/subscriptions/$SUB_ID"
```

将输出的完整 JSON（含 `appId`、`password`、`tenant`）粘贴到面板「导入凭据 → Azure 服务主体」即可。

### 2. 获取 DigitalOcean API Token

1. 登录 [DigitalOcean Control Panel](https://cloud.digitalocean.com/account/api/tokens)，进入左侧菜单 **API → Tokens**。

2. 点击 **Generate New Token**，勾选 **Full Access**（或至少勾选 `droplet`、`image`、`region`、`size`、`ssh_key`、`reserved_ip`、`firewall`、`account`、`billing` 的读写权限）。

3. 复制生成的 Token，在面板点击「导入凭据 → DigitalOcean API Token」，支持每行粘贴一个 Token（或 `备注名,Token`）一键批量导入。

## 环境变量配置

| 变量名 | 默认值 | 说明 | 
| ----- | ----- | ----- | 
| `HOST` | `127.0.0.1` | 后端 HTTP 监听地址（内网或容器反代时可设为 `0.0.0.0`） | 
| `PORT` | `8787` | 生产环境及后端 API 端口 | 
| `AZURE_FLEET_HOME` | 当前运行目录 | 自定义 `.data/` 数据目录所在的根路径（Windows 独立版默认为 `.exe` 所在目录） | 
| `AZURE_PANEL_MASTER_KEY` | 自动生成 | 凭据加密主密钥；未设置时自动生成 32 字节随机密钥保存于 `.data/master.key` | 
| `AZURE_PANEL_PASSWORD` | 空 | 面板登录保护密码；设置后所有操作需先登录（优先级高于界面保存的密码） | 
| `AZURE_PANEL_PROXY` | 空 | 全局默认 `socks5://` 或 `socks5h://` 代理（界面保存全局代理后以界面配置为准） | 

## Webhook 告警通道接入格式

| 推送平台 | Webhook URL 填写格式示例 | 
| ----- | ----- | 
| **Bark (iOS)** | `https://api.day.app/<你的DeviceKey>` | 
| **Telegram Bot** | `https://api.telegram.org/bot<BOT_TOKEN>/sendMessage?chat_id=<CHAT_ID>` | 
| **飞书 / Lark** | `https://open.feishu.cn/open-apis/bot/v2/hook/<HOOK_ID>` | 
| **企业微信群机器人** | `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<KEY>` | 
| **Discord** | `https://discord.com/api/webhooks/<WEBHOOK_ID>/<TOKEN>` | 
| **Slack / 通用 JSON** | 任意 `https://` 地址，默认 POST `{ "text", "title", "messages", "timestamp" }` | 

## SQLite 本地数据存储结构

首次运行后会在程序同级目录自动创建 `.data/`（已被 `.gitignore` 忽略）：

| 文件路径 | 存储/加密方式 | 存储内容说明 | 
| ----- | ----- | ----- | 
| `.data/master.key` | 权限 `0600` 原生密钥 | 未设置环境变量 `AZURE_PANEL_MASTER_KEY` 时自动生成的 32 字节主密钥 | 
| `.data/azure-fleet.db` | **SQLite (WAL) + `AES-256-GCM`** | 核心持久化数据库，包含 `accounts`（支持 `azure` / `digitalocean` 双云加密凭据与代理）、`settings`（全局配置与密码哈希）、`ssh_keys`（OpenSSH 公钥与可选加密托管私钥）及 `resource_cache` | 

> **平滑升级说明**：直接用新版覆盖旧版程序并保留原 `.data/` 文件夹即可，启动时会自动无损升级 SQLite 表结构并保留所有已有账号与密钥。

## 项目目录结构

```text
azure-fleet-panel/
├── index.html             # 前端页面入口
├── package.json           # 依赖、关键词与脚本定义
├── vite.config.js         # Vite 开发服务器与 /api 代理配置
├── SECURITY.md            # 安全披露与凭据保护策略
├── src/
│   ├── main.jsx           # React 19 双云控制台前端核心视图与交互逻辑
│   └── styles.css         # 浅色/深色双主题设计变量与响应式布局样式
└── server/
    ├── index.js           # Express 5 双云统一 API 路由、Origin 防护与静态资源托管
    ├── azure.js           # Azure ARM / Graph / Monitor / Cost 接口封装与生命周期编排
    ├── digitalocean.js    # DigitalOcean API v2 开机、库存预检、换 IP、防火墙与监控封装
    ├── sku-evaluator.js   # Azure 部署区域与 x64/ARM64 实例规格实时可用性评估
    ├── db.js              # Node 内置 SQLite (WAL) 数据库引擎与无损 Schema 升级
    ├── store.js           # AES-256-GCM 字段级加解密、双云凭据与密钥簿 CRUD
    ├── ssh-keygen.js      # 标准 OpenSSH Ed25519 / RSA 4096 密钥生成与指纹校验
    ├── auth.js            # 可选面板访问密码校验与 HMAC 签名 HttpOnly Cookie 会话
    ├── monitor.js         # Azure + DigitalOcean 状态/账单定时巡检与多平台 Webhook 推送
    ├── cache.js           # L1 内存 Map + SQLite 持久化缓存与并发请求合并
    └── runtime-paths.js   # 源码模式与单文件可执行程序 (SEA) 路径解析
```

安全漏洞报告与凭据保护详情请参阅 `SECURITY.md`。

## License

MIT License