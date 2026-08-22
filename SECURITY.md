# Security Policy

## Reporting

请不要在公开 Issue 中披露 Azure 凭据、可利用的安全漏洞或真实资源信息。

发现安全问题时，请通过 GitHub Security Advisory 的私密报告功能联系维护者，并提供复现步骤、影响范围和建议修复方式。

## Credential Handling

- 服务主体密码使用 AES-256-GCM 加密保存在本机 `.data/` 目录。
- `.data/`、`.env` 和构建产物默认不会提交到 Git。
- 前端 API 不会返回服务主体密码或完整代理凭据。
- root 密码仅用于创建后的 Azure Run Command，不持久化保存。

## Deployment Warning

当前版本面向本机使用，不包含面板用户认证。不要直接监听公网地址。远程部署至少需要 HTTPS、身份认证、IP 白名单、速率限制和安全审计。

启用 root 密码登录或 Any/Any NSG 入站规则会显著扩大攻击面，仅应在明确理解风险时使用。
