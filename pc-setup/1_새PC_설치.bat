@echo off
chcp 949 >nul
cd /d "%~dp0"
net session >nul 2>&1
if not errorlevel 1 goto :elevated
echo ============================================
echo  파워지점 전용 PC 설치
echo ============================================
echo 크롬, 파이썬, Playwright, 엑셀/PDF 부품, ffmpeg, 글꼴, 파워지점 스크립트를 설치해요.
echo 아이디/비밀번호는 여기서 묻지 않아요. 다음 단계 2번에서 넣어요.
echo.
set W=n
set /p W=상담 영상 전사 도구(faster-whisper)도 설치할까요? [y/N]: 
echo.
echo 관리자 권한 확인 창이 뜨면 [예]를 눌러 주세요. 새 창에서 설치가 진행돼요 (10~20분).
if /i "%W%"=="y" goto :askwhisper
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
:askwhisper
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'whisper' -Verb RunAs"
exit /b

:elevated
set EXTRA=
if /i "%~1"=="whisper" set EXTRA=-Whisper
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %EXTRA%
echo.
pause
