# Azure Fleet

**Azure 与 DigitalOcean 双云多账号开机面板。** 在一个本地面板里管理多个 Azure 服务主体和 DigitalOcean API Token：开机、换 IP、配防火墙、看流量账单、收封号告警。

[![Build & Release](https://github.com/HunterWangwei/azure-fleet-panel/actions/workflows/release.yml/badge.svg)](https://github.com/HunterWangwei/azure-fleet-panel/actions/workflows/release.yml)
[![Release](https://img.shields.io/github/v/release/HunterWangwei/azure-fleet-panel)](https://github.com/HunterWangwei/azure-fleet-panel/releases/latest)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-339933)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

- **本地运行**：凭据用 `AES-256-GCM` 加密存在本机 SQLite（`.data/azure-fleet.db`），不经过任何第三方服务器。
- **开箱即用**：由 GitHub Actions 自动编译发布 Windows 免安装单文件托盘版 `AzureFleet.exe`，也可用 Node.js 源码部署到 Linux / macOS。

> [!WARNING]
> 面板托管的凭据可以创建和删除云服务器。默认只监听 `127.0.0.1`；如需通过内网、Tailscale 或反向代理远程访问，请务必设置面板密码并启用 HTTPS。

## 目录

- [功能](#功能)
- [快速开始](#快速开始)
- [获取云平台凭据](#获取云平台凭据)
- [配置](#配置)
- [数据与升级](#数据与升级)
- [项目结构](#项目结构)

## 功能

### 双云能力一览

| 功能 | Azure | DigitalOcean |
| --- | --- | --- |
| 多账号导入 | 粘贴 `az ad sp create-for-rbac` 输出的 JSON（单个或数组），同 `appId` + `tenant` 自动覆盖 | 每行一个 Token 或 `备注名,Token` 批量粘贴，自动识别邮箱、账户状态、Droplet 限额与余额 |
| 开机预检 | 核查开放区域、订阅限制、可用区与剩余 vCPU | 实时拉取机房库存与剩余可开台数，展示各档规格配置与月含流量 |
| 机型 | x64、ARM64 Ampere、Spot 竞价实例 | `$4/月` 起各档 Droplet |
| root 密码登录 | 预配后自动开启 `PermitRootLogin yes` | 通过 Cloud-init 写入指定 root 密码 |
| 换公网 IP | 热切换新 Standard 静态 IP，自动删除旧 IP | 绑定新 Reserved IP，自动解绑并删除旧 IP |
| 防火墙 | 在线增删 NSG 入站规则 | 在线增删 Cloud Firewall 入站规则 |
| 救砖 | `runCommand` 网页执行脚本、强制改密 | 调用官方 `password_reset` |
| 删机清理 | 级联删除 NIC、公网 IP、磁盘、专属 NSG/VNet | 清理 Reserved IP 与专属防火墙，避免闲置 IP 每月 `$5` 扣费 |
| 监控 | Azure Monitor 出站流量与 24h CPU | Monitoring API 出入站流量与 24h CPU |
| 配额与账单 | 区域配额查询（自动注册资源提供程序）、Cost Management 月底预测 | Droplet 配额水位、本月消费、账户余额 |
| 巡检告警 | 订阅 `Disabled` / `Warned` / `PastDue` | 账户 `warning` / `locked` |

### 通用功能

- **统一实例列表**：按云平台、状态、账号、区域和关键词筛选，批量开机、重启、关机和删除。
- **只显示能开的区域**：可开规格数为 0 的区域自动归入「不可用 / 受限区域」并标明原因。
- **SSH 密钥簿**：面板内生成 Ed25519 或 RSA 4096 密钥，可导出 `.pub`、`.pem` 和 `authorized_keys`；创建 Droplet 时自动上传到对应 DO 账户。导出的密钥适用于任意 Linux 主机。
- **Cloud-init 模板**：一键填入开启 BBR、安装 Docker、挂载 2GB Swap 等脚本。
- **Webhook 告警**：账号异常或月账单超阈值时推送到 Telegram、Bark、飞书、企业微信、Discord 或通用 JSON Webhook。
- **SOCKS5 代理**：支持全局代理和账号级代理（账号级优先），支持 `socks5://` 与 `socks5h://`（远端解析 DNS，推荐）。
- **面板密码**：可选的登录保护，使用 HMAC 签名的 HttpOnly Cookie。
- **浅色 / 深色主题**。

## 快速开始

### Windows 免安装版

1. 从 [Releases](https://github.com/HunterWangwei/azure-fleet-panel/releases/latest) 下载最新版 `AzureFleet-v*-win-x64.zip` 解压（或直接下载单文件 `AzureFleet.exe`）。
2. 双击 `AzureFleet.exe`，程序将在系统托盘常驻并自动打开 `http://127.0.0.1:8787`。
   如出现 SmartScreen 提示，点击「更多信息 → 仍要运行」。
3. 如需修改端口、面板密码或代理，编辑同目录下的 `自定义配置启动.bat` 后双击运行。

### 源码部署

需要 **Node.js 22.5.0 或更高版本**（推荐 22 LTS，使用内置 `node:sqlite`，无需编译原生依赖）。

```bash
git clone https://github.com/HunterWangwei/azure-fleet-panel.git
cd azure-fleet-panel
npm install
npm run build
npm start
```

访问 `http://127.0.0.1:8787`。开发模式运行 `npm run dev`，访问 `http://127.0.0.1:5173`。

## 获取云平台凭据

### Azure 服务主体

在 [Azure Portal](https://portal.azure.com) 打开 **Cloud Shell**（`>_`，选择 Bash），执行：

```bash
SUB_ID=$(az account show --query id -o tsv)
az ad sp create-for-rbac --name "azure-fleet-$(date +%s)" --role Contributor --scopes "/subscriptions/$SUB_ID"
```

把输出的 JSON（含 `appId`、`password`、`tenant`）粘贴到面板「导入凭据 → Azure 服务主体」。

### DigitalOcean API Token

1. 打开 [API → Tokens](https://cloud.digitalocean.com/account/api/tokens)，点击 **Generate New Token**。
2. 勾选 **Full Access**，或至少授予 `droplet`、`image`、`region`、`size`、`ssh_key`、`reserved_ip`、`firewall`、`account`、`billing` 的读写权限。
3. 在面板「导入凭据 → DigitalOcean API Token」粘贴，每行一个（或 `备注名,Token`）。

## 配置

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，容器或反代部署时可设为 `0.0.0.0` |
| `PORT` | `8787` | 服务端口 |
| `AZURE_FLEET_HOME` | 运行目录 | `.data/` 所在目录（Windows 托盘版默认存于 `%LOCALAPPDATA%\AzureFleet\app`，若 exe 同目录已有 `.data/` 则优先沿用） |
| `AZURE_PANEL_MASTER_KEY` | 自动生成 | 凭据加密主密钥，未设置时生成并保存到 `.data/master.key` |
| `AZURE_PANEL_PASSWORD` | 空 | 面板登录密码，优先于界面中设置的密码 |
| `AZURE_PANEL_PROXY` | 空 | 全局默认代理；界面中保存全局代理后以界面为准 |

### Webhook 地址格式

| 平台 | URL 示例 |
| --- | --- |
| Bark | `https://api.day.app/<DeviceKey>` |
| Telegram | `https://api.telegram.org/bot<BOT_TOKEN>/sendMessage?chat_id=<CHAT_ID>` |
| 飞书 / Lark | `https://open.feishu.cn/open-apis/bot/v2/hook/<HOOK_ID>` |
| 企业微信 | `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<KEY>` |
| Discord | `https://discord.com/api/webhooks/<WEBHOOK_ID>/<TOKEN>` |
| 通用 JSON / Slack | 任意 `https://` 地址，POST `{ "text", "title", "messages", "timestamp" }` |

## 数据与升级

首次运行会自动创建 `.data/`（已加入 `.gitignore`）：

| 文件 | 内容 |
| --- | --- |
| `.data/master.key` | 自动生成的 32 字节主密钥（权限 `0600`），未设置 `AZURE_PANEL_MASTER_KEY` 时使用 |
| `.data/azure-fleet.db` | SQLite（WAL）数据库：账号凭据与代理、全局设置与密码哈希、SSH 密钥、资源缓存。敏感字段均加密存储 |

**升级**：Windows 托盘版直接替换新版 `AzureFleet.exe` 即可自动继承 `%LOCALAPPDATA%\AzureFleet\app\.data` 中的数据（若将旧版 `.data/` 放在 `AzureFleet.exe` 同级目录也会自动识别沿用）。启动时自动升级表结构，旧版 `.enc.json` 数据也会自动迁移。

> [!IMPORTANT]
> 请妥善备份 `.data/master.key`。丢失或更换主密钥后，已保存的凭据将无法解密。

## 项目结构

<details>
<summary>展开查看</summary>

```text
azure-fleet-panel/
├── .github/workflows/
│   └── release.yml        # GitHub Actions 自动编译 Windows 单文件版并发布 Releases
├── index.html             # 前端入口
├── vite.config.js         # Vite 配置与 /api 代理
├── src/
│   ├── main.jsx           # React 19 前端
│   └── styles.css         # 浅色 / 深色主题样式
├── server/
│   ├── index.js           # Express 5 API 路由、Origin 防护、静态资源
│   ├── azure.js           # Azure ARM / Graph / Monitor / Cost 接口
│   ├── digitalocean.js    # DigitalOcean API v2 接口
│   ├── sku-evaluator.js   # Azure 区域与规格可用性评估
│   ├── db.js              # SQLite 数据库与表结构升级
│   ├── store.js           # AES-256-GCM 加解密与数据读写
│   ├── ssh-keygen.js      # OpenSSH 密钥生成与指纹
│   ├── auth.js            # 面板密码与 Cookie 会话
│   ├── monitor.js         # 定时巡检与 Webhook 推送
│   ├── cache.js           # 内存 + SQLite 缓存
│   └── runtime-paths.js   # 源码模式与单文件 exe 路径解析
└── build/                 # Windows C# 托盘启动器与单文件打包脚本
```

</details>

## 安全

漏洞报告与凭据保护说明见 [SECURITY.md](SECURITY.md)。

## License

[MIT](LICENSE)

---

<sub>关键词：Azure 开机面板 · AZ 开机面板 · DigitalOcean 开机面板 · DO 开机面板 · Azure 多账号管理 · 云服务器换 IP 面板</sub>
