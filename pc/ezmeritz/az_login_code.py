"""2단계: python az_login_code.py 123456 → 인증번호 입력 후 [로그인], 60초 내 성공 판정."""
import re, sys, time
from playwright.sync_api import sync_playwright
from az_common import connect, port_open


def main():
    code = sys.argv[1] if len(sys.argv) > 1 else ""
    if not re.fullmatch(r"\d{4,6}", code):
        raise SystemExit("사용법: python az_login_code.py 1234 (4~6자리 숫자)")
    if not port_open():
        raise SystemExit("전용 Chrome(9224)이 없음 → az_login_start.py 먼저")
    with sync_playwright() as pw:
        ctx = connect(pw)
        pages = [p for p in ctx.pages if "azlife.kr" in p.url]
        if not pages:
            raise SystemExit("에즈금융 탭을 찾지 못함")
        page = pages[-1]
        page.bring_to_front()
        box = page.locator("input[name=auth_no]")
        print(f"auth_no maxlength={box.get_attribute('maxlength')}")
        box.fill(code)
        if box.input_value() != code:
            box.click(); box.press("Control+a"); box.press("Delete")
            page.keyboard.type(code, delay=80)
        print(f"인증번호 입력 길이 {len(box.input_value())}/{len(code)}")
        page.locator("button.btn-login").click(no_wait_after=True)
        deadline = time.time() + 120  # 실측: 60초 넘겨서 / 로 전환됨
        while time.time() < deadline:
            try:
                if "/login" not in page.url and page.locator("input[type=password]").count() == 0:
                    print(f"로그인 성공: {page.url}")
                    return
            except Exception:
                pass  # 페이지 전환 중
            time.sleep(1)
        raise SystemExit(f"로그인 실패/미확인 (120초): {page.url}")


if __name__ == "__main__":
    main()
