"""메리츠 1단계: 전용 크롬(9225) → sales.meritzfire.com → SSO 에 ID/PW/생년월일 → [로그인] → 인증번호 발송 확인 후 종료."""
import time
from playwright.sync_api import sync_playwright
from mz_common import (start_mz_chrome, connect, reg_env, click_label, dialog_has,
                       DIALOGS, MZ_PORT, SALES_URL)


def put(page, sel, value, label):
    loc = page.locator(sel)
    try:
        loc.fill(value)
    except Exception:
        pass
    if len(loc.input_value()) != len(value):
        loc.click(); loc.press("Control+a"); loc.press("Delete")
        page.keyboard.type(value, delay=60)
    n = len(loc.input_value())
    print(f"{label} 입력 길이 {n}/{len(value)} {'OK' if n == len(value) else '불일치'}")
    return n == len(value)


def main():
    uid, upw = reg_env("MZ_ID"), reg_env("MZ_PW")
    # 사용자코드가 4로 시작(지사사업단 코드)이면 핀코드 6자리, 아니면 생년월일 8자리 (SSO 화면 스크립트 규칙)
    key, need = ("MZ_PIN", 6) if uid.startswith("4") else ("MZ_BIRTH", 8)
    birth = reg_env(key)
    print(f"MZ_ID {len(uid)}자, MZ_PW {len(upw)}자, {key} {len(birth)}자")
    if len(birth) != need or not birth.isdigit():
        raise SystemExit(f"{key} 는 {need}자리 숫자여야 함")
    start_mz_chrome()
    with sync_playwright() as pw:
        ctx = connect(pw, MZ_PORT)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        t = time.time(); page.goto(SALES_URL, wait_until="domcontentloaded")
        page.locator("#userid").wait_for(timeout=30000)
        print(f"SSO 화면 {time.time()-t:.1f}s: {page.url.split('?')[0]}")
        ok = put(page, "#userid", uid, "ID") & put(page, "#password", upw, "PW")
        ph = page.locator("#AuthNum").get_attribute("placeholder") or ""
        want = "핀코드" if key == "MZ_PIN" else "생년월일"
        print(f"#AuthNum 안내문구: {ph}")
        if want not in ph:
            raise SystemExit(f"#AuthNum 이 '{want}' 모드가 아님 → 중단 (로그인 안 누름)")
        ok &= put(page, "#AuthNum", birth, key)
        if not ok:
            raise SystemExit("입력 길이 불일치 → 중단 (로그인 안 누름)")
        if not click_label(page, "로그인", no_wait_after=True):
            raise SystemExit("[로그인] 버튼 못 찾음")
        t = time.time(); phone_done = False
        while time.time() - t < 30:
            if dialog_has("비밀번호") or dialog_has("일치하지"):
                raise SystemExit(f"로그인 거절 알림 → 잠김 방지로 즉시 중단: {DIALOGS[-1][:60]}")
            # 휴대폰번호 선택 창: 첫 번째 번호 선택 후 요청 버튼
            radio = page.locator("input[name=raAgc]:visible, input[name=raBrof]:visible").first
            if not phone_done and radio.count():
                radio.check(); phone_done = True
                btns = page.locator("button:visible, input[type=button]:visible, a:visible")
                labels = [b.inner_text().strip() or (b.get_attribute("value") or "") for b in btns.all()]
                print("휴대폰 첫 번째 선택. 보이는 버튼:", [x for x in labels if x][:12])
                for word in ("인증번호", "전송", "요청", "확인"):
                    b = page.locator(f"button:visible:has-text('{word}'), input[type=button][value*='{word}']:visible, a:visible:has-text('{word}')").first
                    if b.count():
                        b.click(no_wait_after=True); print(f"[{word}] 버튼 클릭"); break
            if dialog_has("인증번호", "전송") or page.locator("#AuthNoReg").is_visible():
                print(f"인증번호 발송 확인 ({time.time()-t:.1f}s). 받은 6자리로: python mz_login_code.py 123456")
                return
            time.sleep(0.5)
        raise SystemExit(f"30초 내 발송 확인 못 함. 알림: {DIALOGS[-3:]}")


if __name__ == "__main__":
    main()
