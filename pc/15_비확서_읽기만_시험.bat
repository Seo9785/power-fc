@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 에즈 계약목록에서 비교설명 미작성 계약이 읽히는지만 확인해요. 앱에 올리지 않고, 고객에게 아무것도 보내지 않아요.
echo 에즈(총무 아이디)가 로그인된 상태여야 해요. 몇 분 걸려요.
python cmp_relay.py 읽기만
pause
