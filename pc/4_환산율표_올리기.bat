@echo off
chcp 949 >nul
cd /d "%~dp0"
echo ============================================
echo  AZ 상품환산율표 PDF 올리기
echo  (PDF 파일을 이 아이콘 위에 끌어다 놓으세요. 여러 개 한 번에 가능)
echo ============================================
python -c "import pdfplumber" 2>nul || python -m pip install pdfplumber
python canp_rates.py %*
