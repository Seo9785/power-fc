@echo off
chcp 949 >nul
cd /d "%~dp0"
python az.py 자동설정
pause
