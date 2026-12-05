# 파워지점 전용 PC 점검 (읽기만 합니다. 비밀번호는 글자 수만 보여요)
param([string]$Root = "C:\PowerFC")
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Line($ok, $label, $detail) {
    $tag = if ($ok -eq $true) { "[OK]  " } elseif ($ok -eq $false) { "[없음]" } else { "[확인]" }
    $col = if ($ok -eq $true) { "Green" } elseif ($ok -eq $false) { "Red" } else { "Yellow" }
    Write-Host ("  {0} {1,-28} {2}" -f $tag, $label, $detail) -ForegroundColor $col
}
function Port($p) {
    try { $c = New-Object Net.Sockets.TcpClient; $r = $c.BeginConnect("127.0.0.1", $p, $null, $null); $ok = $r.AsyncWaitHandle.WaitOne(800) -and $c.Connected; $c.Close(); return $ok } catch { return $false }
}
$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")

Write-Host "== 프로그램" -ForegroundColor Cyan
$py = $null
foreach ($c in @("C:\Program Files\Python312\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe")) { if (Test-Path $c) { $py = $c; break } }
if (-not $py) { $g = Get-Command python -ErrorAction SilentlyContinue; if ($g -and $g.Source -notlike "*WindowsApps*") { $py = $g.Source } }
if ($py) {
    Line $true "파이썬" (& $py --version 2>&1)
    foreach ($m in @("playwright", "openpyxl", "pdfplumber", "pymupdf", "cryptography", "faster_whisper")) {
        $v = & $py -c "import importlib.metadata as m;print(m.version('$($m.Replace('_','-'))'))" 2>$null
        if ($LASTEXITCODE -eq 0) { Line $true $m $v } elseif ($m -eq "faster_whisper") { Line $null $m "선택 (영상 전사할 때만)" } else { Line $false $m "1_새PC_설치.bat 다시 실행" }
    }
} else { Line $false "파이썬" "1_새PC_설치.bat 실행" }
$chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
Line ([bool]$chrome) "크롬" $chrome
$ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($ff) { Line $true "ffmpeg" "" } else { Line $null "ffmpeg" "선택 (영상 전사할 때만)" }
Line (Test-Path "C:\Windows\Fonts\Pretendard-Regular.otf") "Pretendard 글꼴" ""
Line (Test-Path "C:\NEXT_UI\MatrixGear") "메리츠 MatrixGear" "C:\NEXT_UI\MatrixGear"

Write-Host "== 스크립트" -ForegroundColor Cyan
Line (Test-Path "$Root\sync\az.py") "에즈 동기화 (sync)" "$Root\sync"
Line (Test-Path "$Root\ezmeritz\mz_consent.py") "메리츠 동의서 (ezmeritz)" "$Root\ezmeritz"
Line (Test-Path "$Root\sync\consent_relay.py") "동의서 요청 처리" "$Root\sync\consent_relay.py"
Line (Test-Path (Join-Path ([Environment]::GetFolderPath("Startup")) "파워지점 동의서 요청처리.lnk")) "요청 처리 자동 시작" "윈도우 로그인 때"
if (Test-Path "$Root\sync\out\pc_key.pem") { Line $true "이 PC 열쇠 (pc_key.pem)" "앱에 등록됨" } else { Line $null "이 PC 열쇠 (pc_key.pem)" "요청 처리를 처음 켜면 만들어짐" }
$rp = Get-CimInstance Win32_Process -Filter "Name like 'python%'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*consent_relay*" }
if ($rp) { Line $true "요청 처리 실행 중" "" } else { Line $null "요청 처리 실행 중" "꺼짐 → sync\11_동의서_요청처리_켜기.bat" }

Write-Host "== 환경 변수 (글자 수만)" -ForegroundColor Cyan
$want = @{ "AZ_ID" = $true; "AZ_PW" = $null; "MZ_ID" = $true; "MZ_PW" = $true; "AZ_NAME" = $null; "MZ_PIN" = $null; "MZ_BIRTH" = $null }
foreach ($n in @("AZ_ID", "AZ_PW", "AZ_NAME", "MZ_ID", "MZ_PW", "MZ_PIN", "MZ_BIRTH")) {
    $v = [Environment]::GetEnvironmentVariable($n, "User")
    if ($v) { Line $true $n "$($v.Length)자리" } elseif ($want[$n]) { Line $false $n "2_아이디비번_넣기.bat" } else { Line $null $n "비어 있음 (필요할 때만)" }
}
$mzid = [Environment]::GetEnvironmentVariable("MZ_ID", "User")
if ($mzid -and $mzid.StartsWith("4") -and -not [Environment]::GetEnvironmentVariable("MZ_PIN", "User")) { Line $false "MZ_PIN" "공용 코드(4로 시작)는 핀코드가 필요해요" }
$wv = [Environment]::GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "User")
Line ($wv -eq "--remote-debugging-port=9223 --remote-allow-origins=*") "WEBVIEW2_ADDITIONAL_..." $wv

Write-Host "== 지금 켜져 있는 연결" -ForegroundColor Cyan
if (Port 9224) { Line $true "에즈 크롬 (9224)" "" } else { Line $null "에즈 크롬 (9224)" "꺼짐 → sync\5_에즈로그인.bat" }
if (Port 21801) { Line $true "MatrixGear 다리 (21801)" "" } else { Line $null "MatrixGear 다리 (21801)" "메리츠 프로그램 꺼짐" }
if (Port 9223) { Line $true "메리츠 화면 통로 (9223)" "" } else { Line $null "메리츠 화면 통로 (9223)" "메리츠 로그인 후 열림. 로그인했는데 없으면 MatrixGear 재시작" }

Write-Host "== 자동 실행" -ForegroundColor Cyan
$t = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -match "파워지점|PowerFC" }
if ($t) { $t | ForEach-Object { $i = $_ | Get-ScheduledTaskInfo; Line $true $_.TaskName "다음 실행 $($i.NextRunTime)" } } else { Line $null "작업 스케줄러" "아직 없음 → sync\6_자동동기화_켜기.bat (에즈 로그인 뒤)" }
Write-Host ""
Write-Host "  절전 설정: 설치 때 '안 함'으로 바꿨어요. 윈도우 업데이트 자동 재시작은 설정 → Windows 업데이트 → 사용 시간에서 조정하세요."
