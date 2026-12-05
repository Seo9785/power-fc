@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 비교확인서 전송 연습: 에즈 전송 창을 열어 칸을 채우고 [확인서 전송] 직전에 멈춰요. 고객에게 보내지 않아요.
echo 연락처는 010-0000-0000 으로 채워요. 채운 화면을 out\cmp_practice.png 로 남겨요.
set NO=
set /p NO=증권번호 (모르면 그냥 Enter - 미작성 건에서 하나 골라요): 
python cmp_relay.py 연습 %NO%
pause
