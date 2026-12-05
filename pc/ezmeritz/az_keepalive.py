"""에즈 세션 유지: 20분마다 메인 화면을 다시 엽니다(읽기만). 기본 6회 = 약 2시간 후 종료."""
import sys, time
from playwright.sync_api import sync_playwright
from az_common import connect

n = int(sys.argv[1]) if len(sys.argv) > 1 else 6
for i in range(n):
    time.sleep(20 * 60)
    with sync_playwright() as pw:
        p = [x for x in connect(pw).pages if "azlife" in x.url][-1]
        p.goto("https://az.azlife.kr/", wait_until="domcontentloaded")
        ok = "/login" not in p.url and p.locator("input[type=password]").count() == 0
        print(time.strftime("%H:%M"), f"{i+1}/{n}", "로그인 유지" if ok else "세션 끊김", flush=True)
        if not ok:
            break
