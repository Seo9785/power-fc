@echo off
chcp 949 >nul
cd /d "%~dp0"
echo 비교확인서를 '실제로' 고객에게 보내도록 켭니다.
echo 먼저 'python cmp_relay.py 연습 증권번호' 로 채워지는 모습을 확인한 뒤에 켜 주세요.
echo (끄려면 out 폴더의 cmp_send_on.txt 를 지우면 돼요)
set /p OK=켤까요? (y 입력 후 Enter): 
if /i not "%OK%"=="y" goto :eof
if not exist out mkdir out
>out\cmp_send_on.txt echo send
echo 켰어요. 처리 창(12번)은 그대로 두면 다음 요청부터 실제로 보내요.
pause
