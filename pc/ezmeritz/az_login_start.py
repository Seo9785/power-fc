"""1단계: 전용 Chrome 띄우고 로그인 화면에 ID/PW 입력 → [인증번호 받기] 클릭 → Chrome 열어둔 채 종료."""
from playwright.sync_api import sync_playwright
from az_common import reg_env, ensure_chrome, connect, LOGIN_URL


def put(page, loc, value, label):
    """fill 후 길이 검증, 실패 시 click+type. 값은 출력하지 않음."""
    try:
        loc.fill(value)
    except Exception:
        pass
    if len(loc.input_value()) != len(value):
        loc.click()
        loc.press("Control+a")
        loc.press("Delete")
        page.keyboard.type(value, delay=50)
    n = len(loc.input_value())
    print(f"{label} 입력 길이 {n}/{len(value)} {'OK' if n == len(value) else '불일치'}")
    return n == len(value)


def main():
    uid, upw = reg_env("AZ_ID"), reg_env("AZ_PW")
    print(f"AZ_ID 길이 {len(uid)}, AZ_PW 길이 {len(upw)}")
    ensure_chrome()
    with sync_playwright() as pw:
        ctx = connect(pw)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.goto(LOGIN_URL, wait_until="domcontentloaded")
        page.bring_to_front()
        pw_box = page.locator("input[name=userpw]")
        pw_box.wait_for(timeout=30000)
        id_box = page.locator("input[name=userid]")
        ok = put(page, id_box, uid, "ID") & put(page, pw_box, upw, "PW")
        if not ok:
            raise SystemExit("입력 길이 불일치 → 중단 (인증번호 요청 안 함)")
        # 에즈: 별도 [인증번호 받기] 없음. 첫 [로그인] 클릭 = 문자 발송(alert), auth_no 칸 등장
        page.locator("button.btn-login").click(no_wait_after=True)
        page.locator("input[name=auth_no]").wait_for(state="visible", timeout=20000)
        print("[로그인] 클릭 → 인증문자 발송. Chrome 은 열어둔 채 종료. 받은 번호로 az_login_code.py 실행")
    # with 블록 종료 = CDP 연결만 끊김, Chrome 은 별도 프로세스라 유지


if __name__ == "__main__":
    main()
