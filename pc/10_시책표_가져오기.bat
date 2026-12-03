@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 에즈 '제휴사시책공지'의 새 시책표(시상안)를 가져와 앱에 자동 등록 (에즈 로그인 상태여야 함)
python az.py 시책
pause
