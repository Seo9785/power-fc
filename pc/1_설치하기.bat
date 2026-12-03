@echo off
chcp 949 >nul
cd /d "%~dp0"
echo ============================================
echo  파워지점 FC 앱 - 에즈 동기화 설치
echo ============================================
where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] 파이썬이 없어요. https://www.python.org/downloads/ 에서 설치하고
  echo     설치 첫 화면에서 "Add python.exe to PATH" 를 꼭 체크한 뒤 다시 실행해 주세요.
  pause
  exit /b
)
echo.
echo [1/4] 필요한 프로그램 설치 중... (1~2분)
python -m pip install --upgrade pip >nul 2>nul
python -m pip install playwright pdfplumber openpyxl
echo.
echo [2/4] 에즈 아이디와 '모집인' 칸 이름 입력 (한 번만)
python az.py 설정
echo.
echo [3/4] 파워지점 앱 로그인 (사원번호, 앱 비밀번호 - 한 번만)
python az.py 앱로그인
echo.
echo [4/4] 컴퓨터 켤 때 자동으로 동기화 창이 뜨게 등록
python az.py 자동시작
echo.
echo 설치 끝! 지금 바로 동기화하려면 "2_동기화하기.bat" 를 실행하세요.
pause
