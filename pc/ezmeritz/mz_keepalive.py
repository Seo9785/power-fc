# -*- coding: utf-8 -*-
"""메리츠 로그인 유지 (전용 PC, 월~금 켜 둠).

  python mz_keepalive.py 확인   : 지금 화면 상태만 보기 (아무것도 안 누름) — 처음 한 번, 세션 타이머·연장 단추 찾기
  python mz_keepalive.py        : (작업 스케줄러가 10분마다) 로그인 유지 한 번
  python mz_keepalive.py 켜기   : 작업 스케줄러에 '파워지점_메리츠세션유지' 10분마다 등록
  python mz_keepalive.py 끄기   : 등록 해제

하는 일 (읽기만, 저장·전송·삭제 단추는 절대 안 누름):
  1) MatrixBrowser(9223)·영업포탈 크롬(9225)이 살아 있는지
  2) 화면에 '로그인 연장/시간 연장' 단추가 보이면 그것만 누름
  3) 같은 주소로 가벼운 요청(HEAD)을 보내 서버 세션 시간을 갱신
  4) 로그인이 풀렸으면 운영자·총무 폰으로 알림 (에즈 동기화 알림과 같은 길, 밤엔 보류)
기록: out\\mz_keepalive_log.txt
"""
import datetime, json, os, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
from mz_common import port_open, MATRIX_PORT, MZ_PORT, BRIDGE_PORT

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
TASK = "파워지점_메리츠세션유지"
EVERY_MIN = int(os.environ.get("MZ_KEEP_EVERY", "10"))

EXTEND_WORDS = ("로그인 연장", "로그인연장", "시간 연장", "시간연장", "세션 연장", "세션연장", "연장하기")
LOGOUT_WORDS = ("세션이 만료", "세션 만료", "로그아웃 되었", "로그아웃되었", "다시 로그인", "재로그인",
                "접속이 종료", "연결이 종료", "장시간 사용하지")
LOGIN_URL_HINTS = ("nsso.meritzfire.com", "/login")


def log(msg):
    line = f"{datetime.datetime.now():%m-%d %H:%M} {msg}"
    try:
        print(line, flush=True)
    except Exception:
        pass
    try:
        OUT.mkdir(exist_ok=True)
        f = OUT / "mz_keepalive_log.txt"
        lines = f.read_text(encoding="utf-8").splitlines()[-799:] if f.exists() else []
        f.write_text("\n".join(lines + [line]) + "\n", encoding="utf-8")
    except Exception:
        pass


def notify(detail):
    """az.py 의 알림(운영자·총무 폰)을 그대로 씀. 설치 위치: C:\\PowerFC\\sync, 저장소: pc\\"""
    for d in (HERE.parent / "sync", HERE.parent):
        if (d / "az.py").exists():
            sys.path.insert(0, str(d))
            try:
                import az
                az.notify("mz_login", detail)
            except Exception as e:
                log(f"알림 실패: {str(e)[:120]}")
            return
    log("알림 못 보냄: 동기화 폴더(az.py)를 못 찾음")


def page_text(p, limit=4000):
    try:
        return p.evaluate("() => (document.body && document.body.innerText || '').slice(0, 20000)")[:limit]
    except Exception:
        return ""


def all_frames_text(p):
    out = []
    for f in p.frames:
        try:
            out.append(f.evaluate("() => (document.body && document.body.innerText || '')"))
        except Exception:
            pass
    return "\n".join(out)


def find_extend_button(p):
    """보이는 단추 중 글자가 '연장'인 것만 (다른 단추는 절대 안 누름)."""
    for f in p.frames:
        for w in EXTEND_WORDS:
            try:
                loc = f.locator(f"button:has-text('{w}'), a:has-text('{w}'), input[type=button][value*='{w}'], [role=button]:has-text('{w}')")
                for i in range(loc.count()):
                    el = loc.nth(i)
                    if el.is_visible():
                        return el, w
            except Exception:
                pass
    return None, None


def timer_hint(p):
    """'남은 시간 29:59' 같은 세션 타이머 글자 찾기 (확인용)."""
    import re
    m = re.findall(r"[^\n]{0,15}\b\d{1,2}:\d{2}\b[^\n]{0,15}", all_frames_text(p))
    return [x.strip() for x in m if any(k in x for k in ("남은", "자동", "로그아웃", "세션", "시간")) and "마감" not in x][:3]


def ping(p):
    """같은 주소로 HEAD 요청 → 서버 세션 갱신 (화면은 그대로)."""
    try:
        return p.evaluate("""async () => { try { const r = await fetch(location.href, {method: 'HEAD', credentials: 'include', cache: 'no-store'});
                              return r.status } catch (e) { return 'err ' + e } }""")
    except Exception as e:
        return f"err {str(e)[:60]}"


def check(port, label, probe):
    """반환: 'ok' | 'logout' | 'closed' | 'none'"""
    if not port_open(port):
        return "closed"
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}", timeout=20000)
        except Exception as e:
            log(f"{label}: 연결 실패 {str(e)[:80]}"); return "closed"
        pages = [p for c in browser.contexts for p in c.pages if p.url.startswith("http")]
        if not pages:
            return "none"
        state = "ok"
        for p in pages:
            text = all_frames_text(p)
            url = p.url
            if any(h in url for h in LOGIN_URL_HINTS) and p.locator("input[type=password]").count():
                state = "logout"
            if any(w in text for w in LOGOUT_WORDS):
                state = "logout"
            btn, word = find_extend_button(p)
            if probe:
                log(f"{label}: {url[:90]} | 연장단추={word or '없음'} | 타이머={timer_hint(p) or '못 찾음'} | 상태={state}")
                continue
            if btn is not None:
                try:
                    btn.click(timeout=5000); log(f"{label}: '{word}' 단추 누름")
                except Exception as e:
                    log(f"{label}: 연장 단추 못 누름 {str(e)[:80]}")
            if state == "ok":
                ping(p)
        # connect_over_cdp 를 닫아도 브라우저는 그대로 (close 는 연결만 끊음)
        return state


def run(probe=False):
    if not (port_open(BRIDGE_PORT)):
        log("MatrixGear 다리(21801) 꺼짐")
    a = check(MATRIX_PORT, "메리츠 화면(9223)", probe)
    b = check(MZ_PORT, "영업포탈 크롬(9225)", probe)
    if probe:
        log(f"요약: 메리츠 화면={a}, 영업포탈={b}")
        return
    if a == "ok" or b == "ok":
        log(f"유지 OK (메리츠 화면={a}, 영업포탈={b})")
        if a == "closed" and b == "ok":
            notify("메리츠 화면 통로(9223)가 닫혔어요. MatrixGear 재시작 후 영업포탈 새로고침 (문자 인증 없이 복구)")
        return
    log(f"로그인 풀림/꺼짐 (메리츠 화면={a}, 영업포탈={b}) → 알림")
    notify("메리츠 공용 로그인이 풀렸어요. 전용 PC에서 메리츠 다시 로그인 (공용 번호 인증문자)")


def schedule(on):
    if not on:
        r = subprocess.run(["schtasks", "/Delete", "/TN", TASK, "/F"], capture_output=True)
        print("해제" if r.returncode == 0 else "등록 안 돼 있음"); return
    pyw = Path(sys.executable).with_name("pythonw.exe")
    py = str(pyw if pyw.exists() else Path(sys.executable))
    r = subprocess.run(["schtasks", "/Create", "/TN", TASK, "/TR", f'"{py}" "{Path(__file__).resolve()}"',
                        "/SC", "MINUTE", "/MO", str(EVERY_MIN), "/F"], capture_output=True)
    if r.returncode == 0:
        print(f"등록: {EVERY_MIN}분마다 메리츠 로그인 유지. 메리츠 프로그램·영업포탈 창은 닫지 마세요(최소화는 괜찮아요).")
    else:
        print("등록 실패: " + (r.stderr or r.stdout).decode("cp949", "replace")[:200])


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "켜기":
        schedule(True)
    elif cmd == "끄기":
        schedule(False)
    else:
        try:
            run(probe=(cmd in ("확인", "--probe")))
        except Exception as e:
            log(f"오류 {str(e)[:150]}")
