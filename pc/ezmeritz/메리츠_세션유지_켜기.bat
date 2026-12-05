@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 메리츠 공용 로그인을 10분마다 유지하도록 작업 스케줄러에 등록해요.
echo 먼저 지금 화면 상태를 확인합니다 (아무것도 누르지 않음).
python mz_keepalive.py 확인
python mz_keepalive.py 켜기
pause
