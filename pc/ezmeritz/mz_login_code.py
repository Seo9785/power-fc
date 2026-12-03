"""메리츠 2단계: python mz_login_code.py 123456 → #AuthNoReg 한 글자씩(6/6 확인) → [확인] → 영업포탈 이동·다리 확인."""
import re, sys, time
from playwright.sync_api import sync_playwright
from mz_common import (connect, click_label, dialog_has, wait_bridge, port_open,
                       DIALOGS, MZ_PORT, SALES_URL)


def in_portal(page):
    return "nsso." not in page.url and "meritzfire.com" in page.url


def main():
    code = sys.argv[1] if len(sys.argv) > 1 else ""
    if not re.fullmatch(r"\d{6}", code):
        raise SystemExit("사용법: python mz_login_code.py 123456 (6자리)")
    if not port_open(MZ_PORT):
        raise SystemExit("메리츠 크롬(9225) 없음 → mz_login_start.py 먼저")
    with sync_playwright() as pw:
        ctx = connect(pw, MZ_PORT)
        page = next((p for p in ctx.pages if "nsso." in p.url), None)
        if not page:
            raise SystemExit("SSO 탭 없음")
        box = page.locator("#AuthNoReg")
        for attempt in (1, 2):  # fill 금지: 키보드로 한 글자씩
            box.click(); box.press("Control+a"); box.press("Delete")
            for ch in code:
                page.keyboard.type(ch); time.sleep(0.15)
            n = len(box.input_value())
            print(f"인증번호 {n}/6 (시도 {attempt})")
            if n == 6:
                break
        else:
            raise SystemExit("6/6 입력 실패 → 중단")
        DIALOGS.clear()
        if not click_label(page, "확인", no_wait_after=True):
            raise SystemExit("[확인] 버튼 못 찾음")
        time.sleep(8)  # '인증되었습니다' 알림은 핸들러가 닫음, 이동은 기다리지 않음
        if dialog_has("일치"):
            raise SystemExit("인증번호 불일치 → [재발송] 말고 로그인부터 다시 (mz_login_start.py)")
        for retry in (0, 1):
            t = time.time()
            while time.time() - t < 60:
                pg = next((p for p in ctx.pages if in_portal(p)), None)
                if pg:
                    print(f"영업포탈 진입: {pg.url.split('?')[0]}")
                    wait_bridge()
                    return
                if dialog_has("5410"):
                    break
                time.sleep(1)
            if retry == 0:
                print("5410 또는 영업포탈 미진입 → 60초 뒤 한 번만 더")
                time.sleep(60); DIALOGS.clear()
                page.goto(SALES_URL, wait_until="domcontentloaded")
        raise SystemExit(f"영업포탈 진입 실패. 마지막 알림: {DIALOGS[-3:]}")


if __name__ == "__main__":
    main()
