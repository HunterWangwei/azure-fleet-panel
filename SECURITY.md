# Security Policy

## Reporting

请不要在公开 Issue 或讨论区中披露真实 Azure 服务主体凭据、代理口令、Webhook 密钥或可被直接利用的安全漏洞细节。

发现安全问题时，请通过 GitHub Security Advisory 的私密报告功能联系维护者，并提供复现步骤、影响范围与修复建议。

## Credential & Session Handling

- 服务主体密钥、账号独立代理、全局代理、SSH 公钥簿与 Webhook 地址均使用 `AES-256-GCM` 加密保存在本机 `.data/` 目录。
- 面板访问密码使用随机盐值与 `scrypt` 派生哈希存储；会话 Cookie 采用 `HttpOnly; SameSite=Lax` 与 `HMAC-SHA256` 签名校验，修改或清除密码后历史会话立即失效。
- `.data/`、`.env` 与构建产物默认被 `.gitignore` 排除，前端接口全程脱敏，不会回传服务主体密钥或完整代理凭据。
- 创建实例及在线救砖时填写的 `root` / 管理员密码仅在单次请求内存中经由 HTTPS 发送至 Azure ARM API，不会持久化落盘。

## Deployment Warning

- 默认仅监听 `127.0.0.1` 并对所有写操作执行 `Origin` 来源主机校验，抵御跨站请求与本地 DNS Rebinding。
- 若在内网 NAS、Tailscale 或公网反向代理环境下部署，**必须**启用面板访问密码（`AZURE_PANEL_PASSWORD` 或设置页配置）并强制走 HTTPS 传输。
- 开启 `root` 密码登录或放行全部入站端口（`Any/Any/*`）会显著扩大云主机公网攻击面，请务必配合高强度随机密码并在非必要时收紧 NSG 来源 CIDR。
