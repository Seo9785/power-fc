# 아이디·비밀번호를 이 PC의 '사용자 환경 변수'에만 넣습니다. 화면에 안 보이고, 파일·채팅 어디에도 남지 않아요.
# 이미 넣은 값은 그냥 Enter 를 누르면 그대로 둡니다.
[Console]::OutputEncoding = [Text.Encoding]::UTF8

function Read-Secret($prompt) {
    $s = Read-Host -Prompt $prompt -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function Ask($name, $label, $hint, [switch]$Secret, [int[]]$Lengths) {
    $cur = [Environment]::GetEnvironmentVariable($name, "User")
    $state = if ($cur) { "지금 $($cur.Length)자리 들어 있음" } else { "비어 있음" }
    Write-Host ""
    Write-Host "[$name] $label  ($state)" -ForegroundColor Cyan
    if ($hint) { Write-Host "  $hint" }
    $v = if ($Secret) { Read-Secret "  입력 (Enter = 그대로)" } else { Read-Host "  입력 (Enter = 그대로)" }
    if (-not $v) { Write-Host "  그대로 둠"; return }
    $v = $v.Trim()
    if ($Lengths -and ($Lengths -notcontains $v.Length)) {
        Write-Host "  [확인] $($v.Length)자리예요. 보통 $($Lengths -join '/')자리입니다." -ForegroundColor Yellow
        $yn = Read-Host "  그래도 저장할까요? (y/n)"
        if ($yn -ne "y") { Write-Host "  저장 안 함"; return }
    }
    [Environment]::SetEnvironmentVariable($name, $v, "User")
    Write-Host "  저장함 ($($v.Length)자리)" -ForegroundColor Green
}

Write-Host "============================================" -ForegroundColor Cyan
Write-Host " 아이디·비밀번호 넣기 (이 PC에만 저장)"     -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "비밀번호·핀코드는 채팅이나 메모에 적지 마세요. 여기서만 입력합니다."

Ask "AZ_ID"    "에즈 아이디"                      "이 PC에서 쓸 에즈 계정 (같은 아이디로 다른 PC에서 로그인하면 이 PC 로그인이 끊겨요)"
Ask "AZ_PW"    "에즈 비밀번호"                    "" -Secret
Ask "AZ_NAME"  "에즈 '모집인' 칸 이름"             "비워 두면 설정 파일 값을 씀"
Ask "MZ_ID"    "메리츠 공용 사용자코드"            "지사사업단 공용 코드는 9자리(4로 시작), 개인 코드는 휴대폰번호 11자리" -Lengths 9,11
Ask "MZ_PW"    "메리츠 비밀번호"                  "" -Secret
Ask "MZ_PIN"   "메리츠 핀코드 (공용 코드일 때)"    "4로 시작하는 코드는 로그인 셋째 칸이 핀코드 6자리" -Secret -Lengths 6
Ask "MZ_BIRTH" "메리츠 생년월일 (휴대폰번호 코드일 때만)" "8자리 예: 19800101. 공용 코드면 Enter" -Lengths 8

# 비밀번호가 아닌 설정은 자동으로
$wv = "--remote-debugging-port=9223 --remote-allow-origins=*"
[Environment]::SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", $wv, "User")
Write-Host ""
Write-Host "[WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS] 메리츠 화면 연결 설정 자동 저장" -ForegroundColor Green
Write-Host ""
Write-Host "끝. 메리츠 프로그램(MatrixGear)이 켜져 있으면 한 번 껐다 켜야 새 설정이 적용돼요." -ForegroundColor Cyan
