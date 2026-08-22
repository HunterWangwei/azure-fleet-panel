# Azure Fleet

一个轻量、本地优先的 Azure 多账号与虚拟机管理面板。使用 Azure 服务主体凭据统一管理多个订阅，支持虚拟机批量操作、创建、资源详情、区域配额、费用预估和 SOCKS5 代理。

> 本项目默认仅监听 `127.0.0.1`。它会接触拥有 Azure Contributor 权限的敏感凭据，请勿未经身份认证和 HTTPS 保护直接暴露到公网。

## 功能

### 账号与订阅

- 批量导入 `az ad sp create-for-rbac` 生成的 JSON
- AES-256-GCM 加密保存服务主体凭据
- 账号级与全局 SOCKS5/SOCKS5H 代理
- 账号连接状态、服务主体、订阅数和虚拟机数
- 自动尝试读取账号邮箱，权限不足时支持手动设置
- 订阅状态、额度类型、消费限制、资源组和资源类型统计

### 虚拟机

- 跨账号、跨订阅汇总虚拟机
- 展示运行状态、公网/私网 IP、系统版本、规格和磁盘容量
- 批量启动、停止释放、重启和删除
- 独立详情页展示计算、镜像、安全、磁盘、网卡、NSG、标签和资源 ID
- 创建资源组、VNet、子网、公网 IP、网卡、NSG 和虚拟机
- Ubuntu 24.04、Debian 12、Windows Server 2022 镜像
- Linux 创建后可选开启 root 密码登录
- 可选创建允许 Any 来源、Any 协议、全部入站端口的 NSG 规则

### 配额与费用

- 按 Azure 区域查询 Compute 与 Network 配额
- 配额名称搜索、仅显示已使用项、使用率进度
- 当前月累计成本与资源类型费用分布
- 根据当前月日均费用估算月底费用
- Azure API 限流自动退避，权限不足时显示真实错误

### 性能

- 账号身份缓存 7 天
- 订阅列表缓存 24 小时
- 订阅资源统计缓存 6 小时
- 虚拟机列表缓存 5 分钟
- 虚拟机详情、区域配额和费用缓存 30 分钟
- 支持手动强制刷新和清除缓存

## 环境要求

- Node.js 20 或更高版本
- 可访问 Azure 登录、管理和 Microsoft Graph API
- 一个或多个 Azure 服务主体

## 创建服务主体

```bash
az ad sp create-for-rbac \
  --role Contributor \
  --scopes /subscriptions/<subscription-id>
```

不要把真实输出提交到 Git、Issue 或聊天记录。凭据泄露后应立即在 Azure 中撤销并重新创建。

费用查询通常还需要在订阅范围授予 `Cost Management Reader`。Microsoft Graph 邮箱自动识别可能需要额外目录读取权限；没有权限时可在账号页面手动填写邮箱。

## 安装与运行

```powershell
git clone https://github.com/HunterWangwei/azure-fleet-panel.git
cd azure-fleet-panel
npm install
npm run dev
```

开发页面：`http://127.0.0.1:5173`

生产模式：

```powershell
npm run build
npm start
```

生产页面：`http://127.0.0.1:8787`

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 服务监听地址 |
| `PORT` | `8787` | 生产服务端口 |
| `AZURE_PANEL_MASTER_KEY` | 自动生成 | 凭据加密主密钥，生产环境应显式设置 |
| `AZURE_PANEL_PROXY` | 空 | 全局 `socks5://` 或 `socks5h://` 代理 |

当前项目不会自动加载 `.env` 文件。PowerShell 示例：

```powershell
$env:AZURE_PANEL_MASTER_KEY = "使用密码管理器生成的长随机字符串"
$env:AZURE_PANEL_PROXY = "socks5h://user:password@127.0.0.1:1080"
npm start
```

## 导入账号

支持单个对象或对象数组：

```json
[
  {
    "email": "name@example.com",
    "displayName": "Production",
    "appId": "00000000-0000-0000-0000-000000000000",
    "password": "service-principal-secret",
    "tenant": "00000000-0000-0000-0000-000000000000",
    "proxy": "socks5h://user:password@127.0.0.1:1080"
  }
]
```

`email` 和 `proxy` 可省略。账号级代理优先于全局代理：

- `socks5://`：由运行面板的机器解析 DNS。
- `socks5h://`：由代理服务器解析 DNS。

导入时会先验证凭据。相同 `appId` 和 `tenant` 再次导入时会更新现有账号。

## 数据存储

运行后会生成 `.data/`：

| 文件 | 内容 |
| --- | --- |
| `master.key` | 自动生成的本地加密密钥 |
| `accounts.enc.json` | 加密后的账号凭据 |
| `settings.enc.json` | 加密后的全局代理设置 |
| `cache.json` | 可重新获取的 Azure 资源缓存，不含服务主体密码 |

`.data/` 已被 `.gitignore` 排除。丢失 `master.key` 后无法解密已有账号数据。

## 创建虚拟机

创建流程会依次准备资源组、虚拟网络、子网、公网 IP、网络安全组、网卡和虚拟机。

“放行全部入站端口”会建立 Source `Any`、Protocol `Any`、Destination port `Any` 的入站允许规则。该规则风险极高，只适合临时或隔离环境，生产环境应改为仅允许可信来源 IP 和必要端口。

启用 root 登录时，面板会等待 Linux VM 预配完成，再通过 Azure Run Command 修改 SSH 配置、设置 root 密码并重启 SSH。root 密码只存在于本次请求内存中，不会写入本地账号配置。

## 常用命令

```powershell
npm run dev          # 前后端开发模式
npm run build        # 构建前端
npm start            # 启动生产服务
npm audit            # 依赖安全检查
```

## API 概览

| 路径 | 用途 |
| --- | --- |
| `GET /api/accounts` | 账号列表 |
| `POST /api/accounts` | 导入账号 |
| `GET /api/vms` | 聚合虚拟机列表 |
| `POST /api/vms` | 创建虚拟机 |
| `POST /api/vms/action` | 批量电源或删除操作 |
| `POST /api/vms/details` | 虚拟机详情 |
| `GET /api/accounts/:id/subscriptions/:sid/quotas` | 区域配额 |
| `GET /api/accounts/:id/subscriptions/:sid/cost` | 订阅费用 |
| `GET /api/accounts/:id/cost` | 账号费用汇总 |
| `GET /api/cache` | 缓存状态 |

## 安全

- 默认只在本机监听，不提供面板登录系统。
- 不要把 `.data/`、`.env` 或任何服务主体密码提交到仓库。
- 推荐使用独立、最小权限的服务主体并定期轮换密钥。
- 公网部署前必须增加 HTTPS、身份认证、访问控制和审计。
- 不建议长期启用 root 密码登录或 Any/Any 入站规则。

安全问题请参阅 [SECURITY.md](SECURITY.md)。

## 技术栈

- React 19 + Vite
- Express 5
- Axios + socks-proxy-agent
- Azure REST API

## License

[MIT](LICENSE)
