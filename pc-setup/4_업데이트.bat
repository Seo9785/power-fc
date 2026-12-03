@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 깃허브에서 최신 파워지점 스크립트만 다시 받아요 (out 폴더, 로그인 정보, 설정.json 은 그대로).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -UpdateOnly %*
echo.
pause
