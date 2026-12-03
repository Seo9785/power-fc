"""에즈금융 로그인 공용: 레지스트리 자격증명, 전용 Chrome(9224) 기동/접속, 대화상자 처리.
자격증명 값은 절대 출력/저장하지 않는다(길이만)."""
import socket, subprocess, time, winreg
from pathlib import Path

WORK = Path(__file__).resolve().parent
PORT = 9224
CDP = f"http://127.0.0.1:{PORT}"
import os
CHROME = next((c for c in (os.environ.get("AZ_CHROME", ""),
                           r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                           r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                           os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"))
               if c and os.path.exists(c)), r"C:\Program Files\Google\Chrome\Application\chrome.exe")
PROFILE = WORK / "chrome-profile"
PIDFILE = WORK / "chrome.pid"
LOGIN_URL = "https://az.azlife.kr/login"


def reg_env(name):
    """HKCU\\Environment 에서 직접 읽음 (현재 프로세스 env 는 갱신 안 돼 있을 수 있음)."""
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
        try:
            return winreg.QueryValueEx(k, name)[0]
        except FileNotFoundError:
            raise SystemExit(f"{name} 없음 (사용자 환경변수에 넣어 주세요)")


def port_open(port=PORT):
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) == 0


def ensure_chrome(retries=2, wait=180, port=PORT, profile=PROFILE, pidfile=PIDFILE, extra=()):
    if port_open(port):
        print(f"Chrome 이미 {port} 포트에서 실행 중 → 재사용")
        return
    for attempt in range(1, retries + 1):
        p = subprocess.Popen(
            [CHROME, f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
             "--no-first-run", "--no-default-browser-check", *extra, "about:blank"],
            creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
        )
        pidfile.write_text(str(p.pid))
        print(f"Chrome 기동 pid={p.pid} (시도 {attempt})")
        deadline = time.time() + wait
        while time.time() < deadline:
            if port_open(port):
                return
            time.sleep(1)
        print(f"{wait}s 내 포트 미개방 → pid {p.pid} 종료 후 재시도")
        subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True)
    raise SystemExit("Chrome 디버그 포트를 열지 못함")


DIALOGS = []  # 이번 실행에서 뜬 대화상자 문구


def _on_dialog(d):
    DIALOGS.append(d.message)
    print(f"[대화상자 {d.type}] {d.message[:200]}")
    d.dismiss()


def attach_dialogs(ctx):
    for pg in ctx.pages:
        pg.on("dialog", _on_dialog)
    ctx.on("page", lambda pg: pg.on("dialog", _on_dialog))


def connect(pw, port=PORT):
    browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
    ctx = browser.contexts[0]
    attach_dialogs(ctx)
    return ctx
