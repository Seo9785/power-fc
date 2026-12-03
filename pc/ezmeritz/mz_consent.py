"""메리츠 동의서 C-3 1~6단계(생성 버튼은 누르지 않음). MatrixBrowser(WebView2, CDP 9223) DOM 조작, 좌표 클릭 없음.
  python mz_consent.py --probe   : 화면 구조(id)만 출력, 아무것도 안 누름
  python mz_consent.py           : 공지창 닫기 → 동의창 열기 → 출력 탭 → 추가 → 새 줄 채우기 → 가림 요약
주민번호·이름은 PC 입력창(가림)으로 받아 메모리에만 둠. 출력은 자리 수/가림 이름만."""
import re, sys, time
from playwright.sync_api import sync_playwright
from mz_common import connect, port_open, DIALOGS, MATRIX_PORT

AGREE, PREVIEW = "FNGCMCC0900", "FNGCMSS0070"
CLOSE_BTN = "[id$='_close'], .w2window_close, [class*='btn_close'], [title='닫기']"


def ask_secret():
    import tkinter as tk
    from tkinter import simpledialog
    root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
    name = simpledialog.askstring("메리츠 동의서", "고객 이름", parent=root) or ""
    rrn = simpledialog.askstring("메리츠 동의서", "주민번호 13자리 (- 없이)", show="*", parent=root) or ""
    root.destroy()
    rrn = re.sub(r"\D", "", rrn)
    if not name or len(rrn) != 13:
        raise SystemExit(f"입력 취소 또는 주민번호 자리 수 {len(rrn)}/13")
    return name, rrn


def mask(name):
    return name[0] + "○" * (len(name) - 1) if name else ""


def frames(page):
    return page.frames  # WebSquare 창이 iframe 일 수 있어 전 프레임 검색


def find(page, css):
    for f in frames(page):
        loc = f.locator(css)
        if loc.count():
            return loc
    return None


def ids(page, pattern):
    out = []
    for f in frames(page):
        out += f.evaluate("(p) => [...document.querySelectorAll('[id]')].map(e=>e.id).filter(i=>new RegExp(p).test(i))", pattern)
    return out


def close_windows(page, pred, label):
    """id 가 pred 를 만족하는 최상위 창들 닫기. 못 닫으면 False."""
    for f in frames(page):
        wins = f.evaluate("""() => [...document.querySelectorAll('[id]')].map(e=>e.id)
            .filter(i => /_PU|FNGCM/.test(i) && !/_PU.*_PU|_(close|header|body|title)$/.test(i))""")
        for wid in [w for w in wins if pred(w)]:
            btn = f.locator(f"[id='{wid}'] >> {CLOSE_BTN}").first
            if btn.count():
                btn.click(); time.sleep(0.8); print(f"{label} 닫음: {wid}")
    return not any(pred(w) for f in frames(page) for w in f.evaluate("() => [...document.querySelectorAll('[id]')].filter(e=>e.offsetParent!==null).map(e=>e.id)"))


def matrix_page(ctx):
    for p in ctx.pages:
        if find(p, "#mf_wfmQuickBar_icn01"):
            return p
    raise SystemExit("영업포탈 화면(mf_wfmQuickBar_icn01) 못 찾음 — MatrixBrowser 로그인 상태 확인")


def cell(page, r, c):
    return find(page, f"[id*='Grid00_cell_{r}_{c}']")


def main():
    probe = "--probe" in sys.argv
    if not port_open(MATRIX_PORT):
        raise SystemExit("MatrixBrowser CDP(9223) 안 열림 → WEBVIEW2 환경변수 넣고 메리츠 프로그램 완전히 재시작 필요")
    with sync_playwright() as pw:
        ctx = connect(pw, MATRIX_PORT)
        page = matrix_page(ctx)
        if probe:
            for pat in ("_PU", AGREE, PREVIEW, "btnAdd$", "Grid00_cell_\\d+_[0-4]$", "btnCreateSbcDsgAgr", "QuickBar_icn01", "tab"):
                found = ids(page, pat)
                print(f"[{pat}] {len(found)}개: {found[:12]}")
            return
        # 1. 공지(_PU) 창 닫기 — 동의창/미리보기 계열 제외
        close_windows(page, lambda w: "_PU" in w and AGREE not in w and PREVIEW not in w, "공지창")
        # 2. 남은 미리보기 → 동의창 순으로 닫기
        for key, label in ((PREVIEW, "미리보기"), (AGREE, "이전 동의창")):
            if not close_windows(page, lambda w, k=key: k in w, label):
                raise SystemExit(f"{label} 못 닫음 → 중단")
        # 3. 바로가기로 동의창 열기 (최대 30초)
        find(page, "#mf_wfmQuickBar_icn01").first.click()
        t = time.time()
        while not find(page, f"[id*='{AGREE}']"):
            if time.time() - t > 30:
                raise SystemExit("동의창 30초 내 안 열림")
            time.sleep(0.5)
        print(f"동의창 열림 {time.time()-t:.1f}s")
        time.sleep(1.5)
        # 4. 출력 탭 → [추가] → 새 줄
        tab = find(page, f"[id*='{AGREE}'] [class*='tab']:has-text('출력')") or find(page, "[class*='tab']:has-text('출력')")
        if not tab:
            raise SystemExit("출력 탭 못 찾음 (--probe 로 구조 확인)")
        tab.first.click(); time.sleep(1)
        before = len(ids(page, r"Grid00_cell_\d+_1$"))
        add = find(page, f"[id*='{AGREE}'][id$='btnAdd'], [id$='btnAdd']")
        if not add:
            raise SystemExit("[추가](btnAdd) 못 찾음")
        add.first.click(); time.sleep(1)
        r = len(ids(page, r"Grid00_cell_\d+_1$")) - 1
        if r < before:
            raise SystemExit("새 줄이 안 생김")
        name, rrn = ask_secret()
        try:
            # 5. 주민번호 → Tab → 자동채움 확인
            cell(page, r, 1).first.click(); time.sleep(0.3)
            page.keyboard.type(rrn, delay=40); page.keyboard.press("Tab"); time.sleep(2)
            got = cell(page, r, 1).first.inner_text().strip()
            fnm = cell(page, r, 2).first.inner_text().strip()
            if not fnm:
                cell(page, r, 2).first.click(); page.keyboard.type(name, delay=40); page.keyboard.press("Tab"); time.sleep(0.5)
                fnm = cell(page, r, 2).first.inner_text().strip(); src = "입력창 이름"
            else:
                src = "자동"
            # 6. 모집경로(소개)·국적(한국)·체크
            for c, want in ((3, "소개"), (4, "한국")):
                if want not in cell(page, r, c).first.inner_text():
                    cell(page, r, c).first.click(); time.sleep(0.5)
                    sel = find(page, "select:visible")
                    if sel:
                        sel.first.select_option(label=want)
                    else:
                        page.keyboard.type(want); page.keyboard.press("Enter")
                    time.sleep(0.5)
            chk = cell(page, r, 0).first.locator("input[type=checkbox]")
            (chk if chk.count() else cell(page, r, 0).first).click(); time.sleep(0.3)
            checked = chk.is_checked() if chk.count() else "?"
            print("=== 생성 전 요약 (생성 버튼은 누르지 않음) ===")
            print(f"줄 {r} | 동의자 {mask(fnm)} ({src}) | 주민번호 칸 숫자 {len(re.sub(r'[^0-9*]', '', got))}자리"
                  f" | 모집경로 {cell(page, r, 3).first.inner_text().strip()} | 국적 {cell(page, r, 4).first.inner_text().strip()} | 체크 {checked}")
            if DIALOGS:
                print("알림:", [m[:60] for m in DIALOGS[-3:]])
        finally:
            del rrn, name


if __name__ == "__main__":
    main()
