@echo off
chcp 949 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-credentials.ps1"
echo.
pause
