@echo off
chcp 65001 >nul
REM Azure Fleet — 自定义配置启动脚本
REM 如需自定义端口、监听地址、面板登录密码或全局代理，删掉对应行开头的 REM 即可：

REM set PORT=8787
REM set HOST=127.0.0.1
REM set AZURE_PANEL_PASSWORD=设置你的面板访问密码
REM set AZURE_PANEL_PROXY=socks5h://127.0.0.1:1080

start "" "%~dp0AzureFleet.exe"
