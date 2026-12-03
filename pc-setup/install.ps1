# 파워지점 전용 PC 설치 스크립트 (관리자 권한으로 실행: 1_새PC_설치.bat 가 알아서 올려 줌)
# 아이디·비밀번호는 이 파일에 없습니다. 2_아이디비번_넣기.bat 에서 PC에 직접 넣어요.
param(
    [string]$Branch = "main",          # 아직 '적용' 전이면 작업 브랜치 이름을 넣어 받을 수 있음
    [string]$Root = "C:\PowerFC",      # 설치 위치 (원드라이브·구글드라이브 밖)
    [switch]$UpdateOnly,               # 프로그램 설치는 건너뛰고 스크립트만 새로 받기
    [switch]$Whisper,                  # 상담 영상 전사(faster-whisper)까지 설치
    [switch]$NoFonts
)
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = "seo9785/power-fc"
New-Item -ItemType Directory -Force -Path $Root | Out-Null
try { Start-Transcript -Path (Join-Path $Root "setup_log.txt") -Append | Out-Null } catch {}

$Report = New-Object System.Collections.ArrayList
function Ok($m)   { Write-Host "  [완료] $m" -ForegroundColor Green;  [void]$Report.Add("완료  $m") }
function Warn($m) { Write-Host "  [확인] $m" -ForegroundColor Yellow; [void]$Report.Add("확인  $m") }
function Bad($m)  { Write-Host "  [실패] $m" -ForegroundColor Red;    [void]$Report.Add("실패  $m") }
function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }

function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}
function Have-Winget { [bool](Get-Command winget -ErrorAction SilentlyContinue) }
function Winget-Install($id, $label) {
    if (-not (Have-Winget)) { return $false }
    Write-Host "  $label 설치 중 (winget $id)..."
    & winget install --id $id -e --scope machine --silent --accept-package-agreements --accept-source-agreements 2>&1 | Out-Host
    if ($LASTEXITCODE -ne 0) {
        # 이미 설치됨(-1978335189) 등은 성공으로 봄. machine 범위가 안 되는 패키지는 범위 없이 한 번 더.
        & winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements 2>&1 | Out-Host
    }
    Refresh-Path
    return $true
}
function Download($url, $dest) {
    try { Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing; return $true } catch { return $false }
}

function Find-Python {
    Refresh-Path
    foreach ($c in @("py -3.12", "python")) {
        $parts = $c.Split(" ")
        $exe = Get-Command $parts[0] -ErrorAction SilentlyContinue
        if (-not $exe) { continue }
        if ($exe.Source -like "*WindowsApps*") { continue }   # 마이크로소프트 스토어 가짜 python 제외
        $args2 = @(); if ($parts.Count -gt 1) { $args2 = $parts[1..($parts.Count-1)] }
        $v = & $exe.Source @args2 -c "import sys;print(sys.executable)" 2>$null
        if ($LASTEXITCODE -eq 0 -and $v) { return $v.Trim() }
    }
    foreach ($p in @("C:\Program Files\Python312\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe")) {
        if (Test-Path $p) { return $p }
    }
    return $null
}
function Find-Chrome {
    foreach ($p in @("C:\Program Files\Google\Chrome\Application\chrome.exe",
                     "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                     "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")) {
        if (Test-Path $p) { return $p }
    }
    return $null
}

Write-Host "============================================" -ForegroundColor Cyan
Write-Host " 파워지점 전용 PC 설치  (위치: $Root)"       -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

# ---------------------------------------------------------------- 1. 프로그램
if (-not $UpdateOnly) {
    Step "1/7 크롬"
    if (Find-Chrome) { Ok "크롬 이미 있음" } else {
        Winget-Install "Google.Chrome" "크롬" | Out-Null
        if (-not (Find-Chrome)) {
            $msi = Join-Path $env:TEMP "chrome.msi"
            if (Download "https://dl.google.com/dl/chrome/install/googlechromestandaloneenterprise64.msi" $msi) {
                Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait
            }
        }
        if (Find-Chrome) { Ok "크롬 설치" } else { Bad "크롬 설치 못 함 → https://www.google.com/chrome 에서 직접 설치" }
    }

    Step "2/7 파이썬 3.12"
    $py = Find-Python
    if ($py) { Ok "파이썬 이미 있음 ($py)" } else {
        Winget-Install "Python.Python.3.12" "파이썬 3.12" | Out-Null
        $py = Find-Python
        if (-not $py) {
            $exe = Join-Path $env:TEMP "python-3.12.10-amd64.exe"
            if (Download "https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe" $exe) {
                Start-Process $exe -ArgumentList "/quiet InstallAllUsers=1 PrependPath=1 Include_launcher=1 Include_test=0" -Wait
            }
            $py = Find-Python
        }
        if ($py) { Ok "파이썬 설치 ($py)" } else { Bad "파이썬 설치 못 함 → python.org 에서 3.12 설치('Add python.exe to PATH' 체크) 후 다시 실행" }
    }

    Step "3/7 파이썬 부품 (Playwright, 엑셀, PDF$(if ($Whisper) {', 영상 전사'}))"
    if ($py) {
        & $py -m pip install --upgrade pip 2>&1 | Out-Null
        $pkgs = @("playwright", "openpyxl", "pdfplumber", "pymupdf", "cryptography")
        if ($Whisper) { $pkgs += "faster-whisper" }
        & $py -m pip install --upgrade @pkgs 2>&1 | Out-Host
        if ($LASTEXITCODE -eq 0) { Ok ("부품 설치: " + ($pkgs -join ", ")) } else { Bad "pip 설치 중 오류 (위 기록 확인)" }
        Write-Host "  Playwright 전용 크로뮴 받는 중 (1~3분)..."
        & $py -m playwright install chromium 2>&1 | Out-Host
        if ($LASTEXITCODE -eq 0) { Ok "Playwright 크로뮴" } else { Warn "Playwright 크로뮴 실패 (에즈·메리츠는 설치된 크롬을 쓰므로 당장은 괜찮음)" }
    }

    Step "4/7 ffmpeg (영상·음성 변환)"
    if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Ok "ffmpeg 이미 있음" } else {
        Winget-Install "Gyan.FFmpeg" "ffmpeg" | Out-Null
        if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Ok "ffmpeg 설치" } else { Warn "ffmpeg 없음 (영상 전사에만 필요, 나중에 winget install Gyan.FFmpeg)" }
    }

    Step "5/7 글꼴 (Pretendard)"
    if ($NoFonts) { Warn "글꼴 건너뜀" }
    elseif (Test-Path "C:\Windows\Fonts\Pretendard-Regular.otf") { Ok "Pretendard 이미 있음" }
    else {
        $zip = Join-Path $env:TEMP "pretendard.zip"; $dir = Join-Path $env:TEMP "pretendard"
        if (Download "https://github.com/orioncactus/pretendard/releases/download/v1.3.9/Pretendard-1.3.9.zip" $zip) {
            Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
            Expand-Archive $zip -DestinationPath $dir -Force
            $n = 0
            Get-ChildItem $dir -Recurse -Filter "Pretendard-*.otf" | Where-Object { $_.DirectoryName -like "*static*" } | ForEach-Object {
                Copy-Item $_.FullName "C:\Windows\Fonts\$($_.Name)" -Force
                $face = "Pretendard " + ($_.BaseName -replace "^Pretendard-", "") + " (OpenType)"
                New-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts" -Name $face -Value $_.Name -PropertyType String -Force | Out-Null
                $n++
            }
            if ($n -gt 0) { Ok "Pretendard 글꼴 $n 개" } else { Warn "글꼴 파일을 못 찾음" }
        } else { Warn "글꼴 다운로드 실패 (앱 화면엔 영향 없음)" }
    }
}

# ---------------------------------------------------------------- 2. 파워지점 스크립트
Step "6/7 파워지점 스크립트 ($Root)"
$src = $null
$local = Split-Path -Parent $Here
if (-not $UpdateOnly -and (Test-Path (Join-Path $local "pc\az.py"))) {
    $src = $local; Write-Host "  설치 묶음 안의 스크립트를 씀: $src"
} else {
    $zip = Join-Path $env:TEMP "power-fc.zip"; $dir = Join-Path $env:TEMP "power-fc-src"
    $url = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"
    Write-Host "  내려받는 중: $url"
    if (Download $url $zip) {
        Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
        Expand-Archive $zip -DestinationPath $dir -Force
        $src = (Get-ChildItem $dir -Directory | Select-Object -First 1).FullName
    } else { Bad "스크립트 다운로드 실패 (브랜치 이름 '$Branch' 확인)" }
}
if ($src) {
    # 개인 자료(out\), 로그인 정보 파일(az_config.json, pf_config.json), 설정.json 은 덮어쓰지 않음
    $keep = @("out", "chrome-profile", "chrome-profile-mz", "__pycache__", "az_config.json", "pf_config.json", "설정.json", "해피콜", "환산율표")
    function Copy-Tree($from, $to, $skipDirs) {
        New-Item -ItemType Directory -Force -Path $to | Out-Null
        Get-ChildItem $from -Force | Where-Object { $skipDirs -notcontains $_.Name } | ForEach-Object {
            if ($_.PSIsContainer) {
                if ($keep -notcontains $_.Name) { Copy-Tree $_.FullName (Join-Path $to $_.Name) @() }
            } else {
                $dest = Join-Path $to $_.Name
                if ($keep -contains $_.Name -and (Test-Path $dest)) { return }
                Copy-Item $_.FullName $dest -Force
            }
        }
    }
    Copy-Tree (Join-Path $src "pc") (Join-Path $Root "sync") @("ezmeritz")
    if (Test-Path (Join-Path $src "pc\ezmeritz")) { Copy-Tree (Join-Path $src "pc\ezmeritz") (Join-Path $Root "ezmeritz") @() }
    Copy-Tree (Join-Path $src "pc-setup") (Join-Path $Root "setup") @()
    foreach ($d in @("sync\out", "sync\해피콜", "sync\환산율표", "ezmeritz\out")) { New-Item -ItemType Directory -Force -Path (Join-Path $Root $d) | Out-Null }
    Get-ChildItem $Root -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
    Ok "스크립트 복사: $Root\sync (에즈 동기화·해피콜), $Root\ezmeritz (메리츠 동의서·시책·비교확인서)"
}

if ($UpdateOnly) {
    Write-Host ""; Write-Host "업데이트 끝." -ForegroundColor Green
    try { Stop-Transcript | Out-Null } catch {}
    return
}

# ---------------------------------------------------------------- 3. PC 설정
Step "7/7 PC 설정"
# 메리츠 MatrixBrowser(WebView2)를 코드로 읽는 통로. 비밀번호 아님.
$wv = "--remote-debugging-port=9223 --remote-allow-origins=*"
[Environment]::SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", $wv, "User")
Ok "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 설정 (메리츠 프로그램은 이 뒤에 켜야 적용)"
$logged = (Get-CimInstance Win32_ComputerSystem).UserName
if ($logged -and ($logged.Split("\")[-1] -ne $env:USERNAME)) {
    Warn "지금 로그인한 계정($logged)과 설치 계정($env:USERNAME)이 다름 → 2_아이디비번_넣기.bat 를 평소 계정에서 꼭 실행"
}
# 24시간 켜 두는 PC: 절전·최대 절전 끔 (화면 꺼짐은 그대로 둠)
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
Ok "절전 모드 끔 (전원 연결 시)"
# 월~금 내내 로그인을 유지해야 하므로 윈도우 업데이트가 멋대로 재부팅하지 않게
try {
    $au = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU"
    New-Item -Path $au -Force | Out-Null
    New-ItemProperty -Path $au -Name NoAutoRebootWithLoggedOnUsers -Value 1 -PropertyType DWord -Force | Out-Null
    $ux = "HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings"
    New-Item -Path $ux -Force | Out-Null
    New-ItemProperty -Path $ux -Name ActiveHoursStart -Value 6 -PropertyType DWord -Force | Out-Null
    New-ItemProperty -Path $ux -Name ActiveHoursEnd -Value 23 -PropertyType DWord -Force | Out-Null
    Ok "윈도우 업데이트 자동 재부팅 끔 (로그인 중일 때), 사용 시간 06~23시"
} catch { Warn "업데이트 재부팅 설정 못 함 (설정 → Windows 업데이트에서 직접)" }
# 바탕화면 바로가기
try {
    $desk = [Environment]::GetFolderPath("Desktop")
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut((Join-Path $desk "파워지점 도구.lnk")); $lnk.TargetPath = $Root; $lnk.Save()
    Ok "바탕화면에 '파워지점 도구' 바로가기"
    if ($desk -like "*OneDrive*") { Warn "바탕화면이 원드라이브와 동기화됨. 고객 자료는 $Root 안에만 두세요" }
} catch { Warn "바로가기 못 만듦" }
# 메리츠 동의서 요청 처리: 윈도우 로그인하면 자동으로 켜지게 (창은 최소화)
try {
    $startup = [Environment]::GetFolderPath("Startup")
    $relay = Join-Path $Root "sync\11_동의서_요청처리_켜기.bat"
    if (Test-Path $relay) {
        $l2 = $ws.CreateShortcut((Join-Path $startup "파워지점 동의서 요청처리.lnk"))
        $l2.TargetPath = $relay; $l2.WorkingDirectory = (Join-Path $Root "sync"); $l2.WindowStyle = 7; $l2.Save()
        Ok "동의서 요청 처리: 윈도우 로그인 때 자동 시작 (sync\11_동의서_요청처리_켜기.bat)"
    }
} catch { Warn "동의서 요청 처리 자동 시작 등록 못 함" }
# 메리츠 프로그램
if (Test-Path "C:\NEXT_UI\MatrixGear") { Ok "메리츠 MatrixGear 있음" } else { Warn "메리츠 MatrixGear 없음 → 메리츠 영업지원 프로그램을 직접 설치해 주세요" }

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host " 결과" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
$Report | ForEach-Object { Write-Host "  $_" }
Write-Host ""
Write-Host "다음 할 일:" -ForegroundColor Cyan
Write-Host "  1) 이 창을 닫고 '2_아이디비번_넣기.bat' 실행 (관리자 아님, 평소 계정)"
Write-Host "  2) 메리츠 프로그램(MatrixGear)을 껐다 켜기"
Write-Host "  3) '3_점검.bat' 으로 전부 초록색인지 확인"
Write-Host "  기록: $Root\setup_log.txt"
try { Stop-Transcript | Out-Null } catch {}
