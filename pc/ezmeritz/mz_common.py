"""메리츠 공용: SSO 로그인용 전용 Chrome(9225), MatrixBrowser(WebView2, 9223) 접속.
자격증명·주민번호는 출력/저장 금지(길이만)."""
import time
from az_common import WORK, ensure_chrome, port_open, connect, reg_env, DIALOGS

MZ_PORT = 9225                     # SSO 로그인 크롬 (에즈 9224 와 분리)
MZ_PROFILE = WORK / "chrome-profile-mz"
MZ_PIDFILE = WORK / "chrome-mz.pid"
MZ_EXTRA = ("--disable-features=LocalNetworkAccessChecks",)  # 127.0.0.1:21801 다리 허용
MATRIX_PORT = 9223                 # WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 로 연 MatrixBrowser
BRIDGE_PORT = 21801                # MatrixGear wss 다리
SALES_URL = "http://sales.meritzfire.com"


def start_mz_chrome():
    ensure_chrome(port=MZ_PORT, profile=MZ_PROFILE, pidfile=MZ_PIDFILE, extra=MZ_EXTRA)


def click_label(scope, text, **kw):
    """버튼 문구로 클릭: role=button → input[value] → 텍스트 순."""
    for loc in (scope.get_by_role("button", name=text, exact=True),
                scope.locator(f"input[type=button][value='{text}'], input[type=submit][value='{text}']"),
                scope.get_by_text(text, exact=True)):
        if loc.count():
            loc.first.click(**kw)
            return True
    return False


def wait_bridge():
    """MatrixGear 다리: 20초 → 60초까지. 안 열리면 사용자에게 재시작 요청."""
    t = time.time()
    while time.time() - t < 60:
        if port_open(BRIDGE_PORT):
            print(f"MatrixGear 다리(21801) 열림 ({time.time()-t:.0f}s)")
            return True
        if time.time() - t > 20 and int(time.time() - t) % 10 == 0:
            print("다리 대기 중… (20초 경과)")
        time.sleep(1)
    print("MatrixGear 다리 60초 내 안 열림 → MatrixGear 재시작 필요(사용자)")
    return False


def dialog_has(*words):
    return any(all(w in m for w in words) for m in DIALOGS)
