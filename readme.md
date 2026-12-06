# Azure Fleet

一个轻量、本地优先的 Azure 多账号与虚拟机现代管理控制台。通过 Azure 服务主体（Service Principal）统一托管多个订阅，集成了浅色/深色双主题界面、跨订阅秒级汇总实例、一键无损更换静态公网 IP、在线增删 NSG 防火墙规则、免 SSH 在线命令与密码救砖、SSH 公钥簿、Cloud-init 启动模板、ARM64 与 Spot 竞价实例、公网流量/CPU 监控、多渠道 Webhook 异常巡检告警以及全局/账号级 SOCKS5 代理分流。

> **安全提示**：本项目默认仅监听本机 `127.0.0.1` 并内置 `Origin` 跨站请求防护。面板管理的凭据通常具备订阅级 `Contributor` 权限；若需在内网 NAS、Tailscale 或公网反向代理环境下访问，请务必开启**面板访问密码保护**并启用 HTTPS。

## 功能特性

### 账号、订阅与网络分流

- **批量导入凭据**：支持直接粘贴或上传 `az ad sp create-for-rbac` 生成的单个 JSON 对象或数组，相同 `appId` + `tenant` 再次导入时自动更新密钥与配置。
- **本地强加密存储**：服务主体密钥、全局代理、SSH 公钥簿与面板密码哈希均采用 `AES-256-GCM` 加密保存于本机 `.data/` 目录，前端 API 全程脱敏。
- **双层 SOCKS5 代理**：支持配置全局默认代理与账号级独立代理（账号级优先级更高），内置 `SocksProxyAgent` 连接池复用，支持 `socks5://`（本地解析 DNS）与 `socks5h://`（远端代理解析 DNS）。
- **身份自动识别**：自动尝试通过 Microsoft Graph 读取关联邮箱与显示名称；无目录读取权限时支持在面板内手动绑定备注邮箱。
- **订阅全景视图**：展示订阅状态、额度类型（Quota ID）、消费限制、资源组数量及资源类型统计排行。

### 虚拟机全生命周期与救砖运维

- **跨订阅秒级汇总**：采用订阅级并行批量拉取与内存字典关联，消除传统逐台查询的 N+1 请求风暴，支持按状态、归属账号、区域及关键词实时筛选。
- **新建实例增强编排**：
  - 自动编排资源组、VNet（`10.0.0.0/16`）、子网、Standard 静态公网 IPv4、NSG 安全组、网卡与 Standard SSD 系统盘。
  - 支持 **Ubuntu 24.04 LTS**、**Debian 12**（自动适配 x64 与 ARM64 镜像）及 **Windows Server 2022**。
  - 支持高性价比 **ARM64 Ampere 架构规格**（如 `Standard_B2pts_v2`、`Standard_D2ps_v5`）与低至 1~2 折的 **Azure Spot 抢占式竞价实例**。
  - **Linux 默认开通 `root` 密码登录**：创建 Linux 实例时默认开启 `PermitRootLogin yes`，独立 `root` 密码留空时自动复用管理员密码，预配完成后通过 Azure Agent 自动配置生效。
  - **SSH 公钥簿与 Cloud-init 模板**：支持保存常用 SSH 公钥一键注入，内置开启 BBR 加速、安装 Docker、挂载 2GB Swap 等开机脚本预设。
- **防残留计费级联删除**：新建实例默认写入 `deleteOption: "Delete"`；删除存量实例时支持自动预扫描并按序销毁关联网卡（NIC）、静态公网 IP、托管磁盘及同名专属 NSG/VNet，杜绝孤儿资源继续扣费。
- **一键无损更换静态公网 IP**：无需重装或停机，自动申请新 Standard 静态公网 IP、热切换绑定至主网卡并自动销毁解绑后的旧公网 IP。
- **在线增删 NSG 防火墙规则**：在实例详情页直接添加或删除入站端口规则（内置 `22`、`80`、`443`、`3389`、`8080` 快捷预设；未绑定安全组时自动创建并挂载）。
- **免 SSH 在线命令与密码救砖**：基于 Azure `runCommand` 异步轮询机制，即使防火墙锁死或遗忘密码，也可直接在网页端下发 Shell / PowerShell 脚本查看实时 `stdout/stderr` 回显，或一键强制重置 `root` / `Administrator` 密码并修复 `sshd_config`。

### 流量监控、配额、账单与告警巡检

- **单机流量与 CPU 监控**：对接 `Microsoft.Insights/metrics`，在实例详情页展示**本月累计公网出站/入站流量（GB）**（附 100 GB 参考水位条）与**近 24 小时每小时平均 CPU 负载柱状图**。
- **区域配额查询器**：按 Azure 区域实时查询 `Microsoft.Compute` 与 `Microsoft.Network` 配额上限、已用额度与占用百分比，支持关键词筛选与“仅看已使用”过滤。
- **月度成本与月底预测**：查询当月截至今日的实际累计消费与按资源类型拆分明细，并基于当月日均消耗（Run-rate）估算月底账单。
- **定时巡检与多平台 Webhook 推送**：支持后台周期巡检与手动一键巡检，检测凭据失效、订阅异常状态（`Disabled` / `Warned` / `PastDue`）及单账号月账单超阈值风险，6 小时内相同告警自动去重，原生适配 **Telegram Bot、Bark、飞书、企业微信、Discord 与通用 JSON Webhook**。

### 高性能缓存与限流退避

| 缓存数据类型 | 键前缀 | 默认有效期 (TTL) | 说明 |
| --- | --- | --- | --- |
| OAuth2 访问令牌 | 内存 `tokenCache` | `expires_in - 120s` | 按账号、租户、Scope 与代理通道隔离，支持并发合并与 `401` 自动重签 |
| 账号身份信息 | `identity:` | `7 天` | 服务主体显示名称与邮箱解析结果 |
| 启用订阅列表 | `subscriptions:` | `24 小时` | 账号下辖的 `Enabled` 订阅清单 |
| 订阅资源概览 | `subscription-overview:` | `6 小时` | 资源组计数与资源类型分布统计 |
| 虚拟机详情 | `vm-detail:` | `30 分钟` | 计算配置、磁盘、网卡与 NSG 规则明细 |
| 区域配额与账单 | `quotas:` / `cost:` | `30 分钟` | 区域配额列表与 Cost Management 查询结果 |
| 虚拟机列表与监控 | `vms:` / `vm-metrics:` | `5 分钟` | 跨订阅聚合实例列表及流量/CPU 指标 |

本地资源缓存采用**内存 `Map` 零阻塞读取 + 并发请求合并（In-flight Coalescing）+ 800ms 防抖异步原子落盘**，并在进程收到 `SIGINT` / `SIGTERM` 或退出前自动同步刷盘；所有 Azure ARM 请求均内置 `429 Too Many Requests`（解析 `Retry-After` 响应头）指数退避重试。

## 环境要求

- **Node.js**：`20.0.0` 或更高版本
- **网络环境**：可直连或通过 `socks5://` / `socks5h://` 代理访问 `login.microsoftonline.com`、`management.azure.com` 与 `graph.microsoft.com`
- **Azure 凭据**：一个或多个具备订阅权限的 Azure 服务主体

## 准备 Azure 服务主体

使用 Azure CLI 创建具备订阅 `Contributor` 权限的服务主体：

```bash
az ad sp create-for-rbac \
  --name sp-azure-fleet \
  --role Contributor \
  --scopes /subscriptions/<subscription-id>
```

权限补充说明：
- **虚拟机、网络、配额与监控指标**：`Contributor` 角色已包含所需的全部读写与 `runCommand` 权限。
- **费用账单查询（可选）**：若部分订阅类型默认未包含账单读取权限，可在订阅访问控制（IAM）中额外为该服务主体授予 `Cost Management Reader` 角色。
- **邮箱自动识别（可选）**：Contributor 默认无 Microsoft Graph 目录读取权限，未自动识别时可直接在面板账号卡片点击「邮箱」手动设置备注名。

## 安装与运行

克隆或解压项目后安装依赖：

```bash
npm install
```

### 开发模式（前后端热重载）

```bash
npm run dev
```

- 前端开发地址：`http://127.0.0.1:5173`（Vite 自动将 `/api` 代理至 `127.0.0.1:8787`）
- 后端监听地址：`http://127.0.0.1:8787`

### 生产模式（单端口静态托管 + API）

```bash
npm run build
npm start
```

- 生产访问地址：`http://127.0.0.1:8787`

### 常用脚本命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 同时启动 Express 后端监听与 Vite 前端开发服务器 |
| `npm run dev:server` | 仅以 `--watch` 模式启动后端 API 服务 |
| `npm run dev:web` | 仅启动前端 Vite 开发服务 |
| `npm run build` | 构建前端静态产物至 `dist/` 目录 |
| `npm start` | 启动生产服务（同时托管 `/api` 与 `dist/` 前端静态资源） |
| `npm audit` | 检查依赖包安全漏洞 |

## 环境变量配置

项目默认不自动读取 `.env` 文件，可通过系统环境变量或启动脚本传入：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 后端 HTTP 监听地址（内网或容器反代时可设为 `0.0.0.0`） |
| `PORT` | `8787` | 生产环境及后端 API 端口 |
| `AZURE_PANEL_MASTER_KEY` | 自动生成 | 凭据加密主密钥；未设置时自动生成 32 字节随机密钥保存于 `.data/master.key` |
| `AZURE_PANEL_PASSWORD` | 空 | 面板登录保护密码；设置后所有操作需先登录（优先级高于界面保存的密码） |
| `AZURE_PANEL_PROXY` | 空 | 全局默认 `socks5://` 或 `socks5h://` 代理（界面保存全局代理后以界面配置为准） |

**Linux / macOS 启动示例：**

```bash
export AZURE_PANEL_MASTER_KEY="replace-with-a-long-random-secret"
export AZURE_PANEL_PASSWORD="your-strong-panel-password"
export AZURE_PANEL_PROXY="socks5h://127.0.0.1:1080"
npm run build && npm start
```

**Windows PowerShell 启动示例：**

```powershell
$env:AZURE_PANEL_MASTER_KEY = "replace-with-a-long-random-secret"
$env:AZURE_PANEL_PASSWORD = "your-strong-panel-password"
$env:AZURE_PANEL_PROXY = "socks5h://user:password@127.0.0.1:1080"
npm run build; npm start
```

## 导入账号格式与代理说明

在面板点击「导入凭据」，支持粘贴单个对象或对象数组：

```json
[
  {
    "email": "ops-prod@example.com",
    "displayName": "Production-Asia",
    "appId": "00000000-0000-0000-0000-000000000000",
    "password": "service-principal-client-secret",
    "tenant": "00000000-0000-0000-0000-000000000000",
    "proxy": "socks5h://user:password@127.0.0.1:1080"
  }
]
```

字段与规则说明：
- **必填字段**：`appId`、`password`、`tenant`（与 `az ad sp create-for-rbac` 默认输出字段名完全一致，可直接粘贴）。
- **可选字段**：`email`（面板显示备注邮箱）、`displayName`（备用名称）、`proxy`（该账号专属 SOCKS5 代理）。
- **代理协议差异**：
  - `socks5://host:port`：在本机解析目标域名 DNS，适合本机 DNS 正常但需固定出口 IP 的场景。
  - `socks5h://host:port`：由远端代理服务器解析域名 DNS，推荐在跨境或存在本地 DNS 污染的网络环境下使用。
- 导入时后端会立即校验 OAuth2 取令是否成功；重复导入相同 `appId` 与 `tenant` 时将自动覆盖更新密钥、邮箱与代理设置。

## Webhook 告警通道接入格式

在「设置 → 订阅异常巡检与账单超额 Webhook 通知」中填入对应 URL 即可自动识别协议结构（若配置了全局 SOCKS5 代理，Webhook 请求也会自动经由代理发出）：

| 推送平台 | Webhook URL 填写格式示例 |
| --- | --- |
| **Bark (iOS)** | `https://api.day.app/<你的DeviceKey>` |
| **Telegram Bot** | `https://api.telegram.org/bot<BOT_TOKEN>/sendMessage?chat_id=<CHAT_ID>` |
| **飞书 / Lark** | `https://open.feishu.cn/open-apis/bot/v2/hook/<HOOK_ID>` |
| **企业微信群机器人** | `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<KEY>` |
| **Discord** | `https://discord.com/api/webhooks/<WEBHOOK_ID>/<TOKEN>` |
| **Slack / 通用 JSON** | 任意 `https://` 地址，默认 POST `{ "text", "title", "messages", "timestamp" }` |

## 本地数据存储结构

首次运行后会在项目根目录自动创建 `.data/`（已被 `.gitignore` 忽略）：

| 文件路径 | 加密方式 | 存储内容说明 |
| --- | --- | --- |
| `.data/master.key` | 权限 `0600` 原生密钥 | 未设置环境变量 `AZURE_PANEL_MASTER_KEY` 时自动生成的 32 字节主密钥 |
| `.data/accounts.enc.json` | `AES-256-GCM` | 加密后的服务主体 `appId`、`password`、`tenant`、备注邮箱与账号级代理 |
| `.data/settings.enc.json` | `AES-256-GCM` | 加密后的全局代理、`scrypt` 面板密码盐值与哈希、SSH 公钥簿及告警巡检设置 |
| `.data/cache.json` | 明文 JSON 快照 | 可随时重建的 Azure 非敏感资源缓存，**不包含**任何服务主体密钥或代理密码 |

> **备份与升级提示**：升级项目版本时只需保留 `.data/` 目录（或显式保持相同的 `AZURE_PANEL_MASTER_KEY`），所有已导入账号、公钥簿与告警配置均可无缝继承。一旦丢失 `master.key` 且未备份主密钥，加密文件将无法解密。

## 项目目录结构

```text
azure-fleet-panel/
├── index.html          # 前端页面入口
├── package.json        # 依赖与脚本定义
├── vite.config.js      # Vite 开发服务器与 /api 代理配置
├── SECURITY.md         # 安全披露与凭据保护策略
├── src/
│   ├── main.jsx        # React 19 控制台前端核心视图与交互逻辑
│   └── styles.css      # 浅色/深色双主题设计变量与响应式布局样式
└── server/
    ├── index.js        # Express 5 API 路由、Origin 防护与静态资源托管
    ├── azure.js        # Azure ARM / Graph / Monitor / Cost 接口封装与生命周期编排
    ├── auth.js         # 可选面板访问密码校验与 HMAC 签名 HttpOnly Cookie 会话
    ├── monitor.js      # 订阅状态/账单定时巡检与多平台 Webhook 消息适配
    ├── cache.js        # 内存 Map 缓存、并发请求合并与防抖异步原子落盘
    └── store.js        # AES-256-GCM 凭据与系统配置加解密存储
```

## API 路由概览

| 方法与路径 | 功能说明 |
| --- | --- |
| `GET /api/health` | 服务健康探针 |
| `GET /api/auth/status` | 查询面板是否启用密码保护及当前会话登录态 |
| `POST /api/auth/login` / `POST /api/auth/logout` | 面板密码验证登录（签发 `HttpOnly` Cookie）与退出锁定 |
| `PATCH /api/settings/password` | 在线启用、修改或清除面板访问密码 |
| `GET /api/settings` / `PATCH /api/settings/proxy` | 读取全局配置摘要、测试并更新全局 SOCKS5 代理 |
| `PATCH /api/settings/alerts` | 更新后台巡检开关、Webhook URL、预算阈值与巡检间隔 |
| `POST /api/settings/alerts/test` / `.../check` | 发送测试 Webhook 通知 / 立即触发全量账号健康巡检 |
| `GET /api/ssh-keys` / `POST` / `DELETE /:id` | 查询、添加或移除常用 SSH 公钥簿条目 |
| `GET /api/cache` / `DELETE /api/cache` | 查询内存缓存命中统计 / 清空本地资源缓存 |
| `GET /api/accounts` / `POST /api/accounts` | 获取脱敏账号列表 / 验证并批量导入服务主体 |
| `GET /api/accounts/:id/overview` | 获取单个账号身份详情与关联订阅列表（支持 `?refresh=1`） |
| `GET /api/accounts/:id/cost` | 汇总单个账号下所有可用订阅的月度累计与预测账单 |
| `PATCH /api/accounts/:id/proxy` / `.../profile` | 更新账号级独立代理 / 手动设置账号邮箱备注 |
| `DELETE /api/accounts/:id` | 从本地加密存储移除指定账号并清理关联缓存 |
| `GET /api/accounts/:id/subscriptions/:sid` | 获取指定订阅资源总数、资源组数与资源类型统计 |
| `GET /api/accounts/:id/subscriptions/:sid/quotas` | 按 `?location=` 查询订阅在目标区域的 Compute 与 Network 配额 |
| `GET /api/accounts/:id/subscriptions/:sid/cost` | 查询指定订阅当月实际成本、资源构成与月底预测值 |
| `GET /api/vms` / `POST /api/vms` | 跨账号汇总全部虚拟机列表 / 编排网络并创建新虚拟机 |
| `POST /api/vms/details` / `POST /api/vms/metrics` | 获取实例完整配置详情 / 查询本月出站流量与 24h CPU 趋势 |
| `POST /api/vms/action` | 批量执行 `start`、`restart`、`deallocate`、`stop` 或级联 `delete` |
| `POST /api/vms/rotate-ip` | 为目标实例一键无损更换静态 Standard 公网 IPv4 并回收旧 IP |
| `POST /api/vms/nsg-rules` / `DELETE /api/vms/nsg-rules` | 在线新增/更新或删除实例主网卡 NSG 入站端口规则 |
| `POST /api/vms/run-command` / `POST /api/vms/reset-access` | 通过 Azure Agent 在线执行脚本并回显输出 / 强制重置密码与修复 SSH |

## 安全部署与常见问题

### 远程自托管安全建议

1. **启用登录锁与 HTTPS**：若通过 Nginx、Caddy、Cloudflare Tunnel 或 Tailscale 暴露面板，请务必设置 `AZURE_PANEL_PASSWORD`（或在设置页配置访问密码），并通过反向代理强制启用 HTTPS。
2. **最小权限与密钥轮换**：建议为不同业务环境拆分独立的服务主体并定期轮换 `password`，切勿将 `.data/` 目录或真实凭据提交到 Git 仓库。
3. **收敛主机入站暴露面**：创建 Linux 实例默认仅放行 `22` 与 `443` 端口（Windows 默认 `3389`）。除非处于临时测试环境，不建议开启“放行全部入站端口（Any/Any）”；使用默认开通的 `root` 密码登录时请务必设置 12 位以上高强度随机密码。

### 常见问题排查

- **账单显示“需要授予 Cost Management Reader 权限”**：部分企业协议（EA）或特定订阅下，`Contributor` 默认不含账单读取权，前往 Azure Portal → 订阅 → 访问控制 (IAM) 为该服务主体添加 `Cost Management Reader` 并在面板刷新即可。
- **在线执行命令（Run Command）长时间等待或报错**：`runCommand` 依赖虚拟机处于 **运行中（Running）** 状态且系统内预装的 Azure VM Agent 正常在线；刚开机或刚创建完成的实例请等待 30~60 秒 Agent 就绪后再下发命令。
- **创建 ARM64 实例时报错配额或 SKU 不可用**：部分免费试用或受限订阅在特定区域（如 `eastasia`）可能未开放 `Standard_B2pts_v2` / `Standard_D2ps_v5` 配额，可先在「订阅详情 → 区域配额查询」中核查对应 vCPU 系列上限是否为 `0`，或切换至 `japaneast`、`southeastasia`、`westus3` 等区域创建。

安全漏洞报告与凭据保护详情请参阅 `SECURITY.md`。

## License

MIT License
