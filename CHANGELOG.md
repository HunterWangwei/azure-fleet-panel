# Changelog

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
