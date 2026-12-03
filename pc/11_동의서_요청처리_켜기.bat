@echo off
chcp 949 >nul
cd /d "%~dp0"
echo ============================================
echo  메리츠 동의서 요청 처리 (앱에서 온 요청을 한 건씩)
echo  - 메리츠 영업지원(MatrixGear)에 공용 코드로 로그인된 상태여야 해요
echo  - 이 창을 닫으면 처리가 멈춰요
echo ============================================
python -m pip install -q pymupdf cryptography >/dev/null 2>nul
python consent_relay.py
pause
