"""C-3 6~7단계: 채워진 0번 줄 확인 → [가입설계동의서 생성] 1회 → 미리보기(FNGCMSS0070)/OZ 보기 대기 → OZ 구조만 출력.
사용자가 "생성해 봐"라고 했을 때만 실행. 서명·전송 없음."""
import re, time
from playwright.sync_api import sync_playwright
from mz_consent import find, cell, mask, matrix_page, ids, AGREE, PREVIEW
from mz_common import MATRIX_PORT

MSGS = []


def on_dialog(d):
    MSGS.append(f"{d.type}:{d.message[:80]}")
    print(f"[대화상자 {d.type}] {d.message[:80]} → 확인")
    d.accept()  # 생성 확인창은 '확인'이어야 진행


with sync_playwright() as pw:
    ctx = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{MATRIX_PORT}").contexts[0]
    for pg in ctx.pages:
        pg.on("dialog", on_dialog)
    page = matrix_page(ctx)
    txt = [cell(page, 0, c).first.inner_text().strip() for c in range(5)]
    chk = cell(page, 0, 0).first.locator("input[type=checkbox]").is_checked()
    digits = len(re.sub(r"[^0-9*]", "", txt[1]))
    print(f"생성 전: 동의자 {mask(txt[2])} | 주민번호 {digits}자리 | 모집경로 {txt[3]} | 국적 {txt[4]} | 체크 {chk}")
    if not (chk and digits == 13 and "소개" in txt[3] and "한국" in txt[4] and txt[2]):
        raise SystemExit("0번 줄이 준비 안 됨 → 생성 안 함")
    btn = find(page, f"[id*='{AGREE}'][id$='tabpage3_content_body_btnCreateSbcDsgAgr']:visible")
    if not btn:
        raise SystemExit("생성 버튼(btnCreateSbcDsgAgr) 못 찾음")
    t = time.time(); btn.first.click(no_wait_after=True)
    print("[가입설계동의서 생성] 클릭")
    oz = None
    while time.time() - t < 60:
        oz = next((f for f in page.frames if "oz_viewer" in f.url), None)
        if oz and ids(page, PREVIEW):
            break
        time.sleep(1)
    print(f"미리보기 {'열림' if ids(page, PREVIEW) else '없음'}, OZ 프레임 {'있음' if oz else '없음'} ({time.time()-t:.0f}s)")
    print("프레임:", [f.url.split('?')[0][-50:] for f in page.frames])
    if oz:
        time.sleep(3)
        print("OZ 전역:", oz.evaluate("() => Object.keys(window).filter(k=>/oz|export|save|report|viewer/i.test(k)).slice(0,40)"))
        print("OZ 버튼:", oz.evaluate("() => [...document.querySelectorAll('[id]')].map(e=>e.id).filter(i=>/save|export|print|btn/i.test(i)).slice(0,30)"))
    print("알림:", MSGS)
