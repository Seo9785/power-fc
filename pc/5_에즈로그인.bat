@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 에즈 로그인 (총무님 아이디 · 비밀번호 · 폰 인증번호)
echo 로그인되면 이 창은 닫아도 되지만, 뜬 크롬 창은 닫지 마세요.
python az.py 로그인
pause
