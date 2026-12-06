# Azure Fleet v3

一个轻量、本地优先的 Azure 多账号与虚拟机全功能现代管理控制台。使用 Azure 服务主体凭据统一管理多个订阅，支持浅色/深色双主题、跨订阅秒级汇总虚拟机、一键无损换公网 IP、在线增删 NSG 防火墙规则、免 SSH 在线命令与密码救砖、SSH 公钥簿、Cloud-init 模板、Spot 竞价与 ARM64 机型、出站流量/CPU 监控、Webhook 异常巡检告警、可选面板登录锁以及 SOCKS5/SOCKS5H 分流代理。

> 本项目默认监听 `127.0.0.1` 并内置 `Origin` 跨站保护。若需部署在内网 NAS、Tailscale 或通过 HTTPS 反向代理远程访问，请务必启用**面板访问密码**（环境变量 `AZURE_PANEL_PASSWORD` 或在设置页启用）。

## 核心功能

### 1. 网络与防火墙动态操作
- **一键无损更换静态公网 IP**：自动分配新 Standard 静态公网 IP、热切换绑定至主网卡并自动销毁旧 IP（避免闲置 IP 扣费），无需重装系统。
- **在线增删 NSG 安全组端口规则**：在实例详情页直接添加或删除入站规则（内置 `22`、`80`、`443`、`3389`、`8080` 快捷预设，支持自定义端口段与源 CIDR；若网卡尚未绑定安全组则自动创建并挂载）。

### 2. 自动化交付与免 SSH 救砖运维
- **Linux 新建实例默认开通 Root 密码登录**：创建 Ubuntu / Debian 实例时**默认开启 `PermitRootLogin yes`**，留空独立 root 密码时自动复用管理员密码，预配完成后通过 Azure Agent 自动配置生效。
- **SSH 公钥簿 + Cloud-init 启动脚本模板**：本地加密保存常用 SSH 公钥，内置一键开启 BBR 网络加速、自动安装 Docker、挂载 2GB Swap 等 Cloud-init 预设脚本。
- **ARM64 高性价比机型与 Spot 竞价实例**：支持 `Standard_B2pts_v2`、`Standard_D2ps_v5` 等 ARM64 规格（自动匹配 Canonical/Debian ARM64 镜像）及低至 1~2 折的 Spot 实例开关。
- **在线命令终端与一键密码/SSH 救砖**：基于 Azure `runCommand` LRO 异步轮询，即使防火墙锁死或忘记密码，也可在网页端直接执行 Shell / PowerShell 脚本并查看实时输出，或一键强制重置 `root` / `Administrator` 密码并修复 `sshd_config`。

### 3. 流量监控、健康巡检与安全自托管
- **单机公网出站流量与 24h CPU 趋势**：对接 `Microsoft.Insights/metrics`，在详情页直观展示本月累计公网出站 GB（对照 100GB 免费参考线）与近 24 小时每小时平均 CPU 负载柱状图。
- **订阅封禁 / 密钥失效 / 账单超额 Webhook 告警**：支持后台定时巡检与手动一键巡检，自动适配 **Telegram Bot、Bark、飞书、企业微信、Discord 及通用 JSON Webhook**（支持走全局 SOCKS5 代理发送）。
- **可选面板访问密码锁**：支持 `AZURE_PANEL_PASSWORD` 环境变量或在设置页配置 `scrypt` 加密密码，基于 HMAC-SHA256 签名的 `HttpOnly` Cookie 保护所有 API。
- **高性能缓存底座**：OAuth2 令牌内存缓存与并发合并、订阅级批量并行查询（消除 `listVms` N+1 请求风暴）、内存读取 + 800ms 防抖异步落盘缓存及删机级联清理关联公网 IP / 网卡 / 磁盘。

## 安装与运行

```powershell
npm install
npm run dev
```

开发地址：`http://127.0.0.1:5173`

生产构建与启动：

```powershell
npm run build
npm start
```

生产地址：`http://127.0.0.1:8787`

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 服务监听地址 |
| `PORT` | `8787` | 生产服务端口 |
| `AZURE_PANEL_MASTER_KEY` | 自动生成 | 凭据与配置 AES-256-GCM 加密主密钥 |
| `AZURE_PANEL_PASSWORD` | 空 | 可选的面板登录保护密码（也可在界面设置页配置） |
| `AZURE_PANEL_PROXY` | 空 | 全局默认 `socks5://` 或 `socks5h://` 代理 |

## License

[MIT](LICENSE)
