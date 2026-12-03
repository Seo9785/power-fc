@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 에즈 계약목록에서 비교설명 미작성(N) 계약을 읽어 앱에 올려요 (에즈 로그인 상태여야 함, 몇 분 걸림)
python cmp_relay.py 목록
pause
