@echo off
chcp 65001 >nul
title 登录 CodeBuddy / Sign in to CodeBuddy
cd /d "%~dp0"
set "PATH=%APPDATA%\npm;%LOCALAPPDATA%\codebuddy\bin;%PATH%"
echo.
where codebuddy >nul 2>nul
if errorlevel 1 (
  echo ===== 正在安装 CodeBuddy 命令行 / Installing the CodeBuddy CLI =====
  call npm install -g @tencent-ai/codebuddy-code
)
echo.
echo  1. 先问是否信任这个文件夹：直接回车。
echo     It first asks whether to trust this folder: press Enter.
echo  2. 选 Log in via Chinese Site（国内站），浏览器会打开腾讯的登录页，用你登录 WorkBuddy / CodeBuddy 的账号登录。
echo     Choose "Log in via Chinese Site" (or International Site outside China) and sign in in the browser.
echo  3. 回到这个窗口，看到输入框后输入 /exit 回车。
echo     Back here, when you see the input box, type /exit and press Enter.
echo.
pause
call codebuddy
echo.
echo 好了，可以关掉这个窗口。 Done, you can close this window.
pause
