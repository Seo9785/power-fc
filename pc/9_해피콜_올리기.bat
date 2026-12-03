@echo off
chcp 949 >nul
cd /d "%~dp0"
echo '해피콜' 폴더에 넣은 미완료 엑셀을 지금 앱에 올려요 (파일 이름에 보험사 이름 넣기)
python az.py 해피콜
pause
