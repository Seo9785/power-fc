@echo off
chcp 949 >nul
cd /d "%~dp0"
echo ============================================
echo  비교확인서(비확서) 처리 - 앱에서 FC가 누른 전송 요청을 한 건씩 에즈로 보냄
echo  - 평일 낮엔 2시간마다 에즈 미완료 목록을 앱에 올림
echo  - 에즈(총무 아이디)가 로그인된 상태여야 해요. 이 창을 닫으면 처리가 멈춰요
echo ============================================
python -m pip install -q cryptography playwright >nul 2>nul
python cmp_relay.py
pause
