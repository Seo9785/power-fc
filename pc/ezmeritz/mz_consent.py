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


def ev(f, js, arg=None, default=None):
    """프레임이 닫히며 detached 될 수 있어 실패는 빈 값으로."""
    try:
        return f.evaluate(js, arg) if arg is not None else f.evaluate(js)
    except Exception:
        return default if default is not None else []


def find(page, css):
    for f in frames(page):
        try:
            loc = f.locator(css)
            if loc.count():
                return loc
        except Exception:
            pass
    return None


def ids(page, pattern):
    out = []
    for f in frames(page):
        out += ev(f, "(p) => [...document.querySelectorAll('[id]')].map(e=>e.id).filter(i=>new RegExp(p).test(i))", pattern)
    return out


def close_windows(page, pred, label):
    """id 가 pred 를 만족하는 최상위 창들 닫기. 못 닫으면 False."""
    for f in list(frames(page)):
        wins = ev(f, """() => [...document.querySelectorAll('[id]')].map(e=>e.id)
            .filter(i => /_PU[0-9]+_$|_FNGCM[A-Z]{2}[0-9]{4}$/.test(i))""")
        for wid in [w for w in wins if pred(w)]:
            try:
                btn = f.locator(f"[id='{wid}'] >> {CLOSE_BTN}").first
                if btn.count():
                    btn.click(); time.sleep(0.8); print(f"{label} 닫음: {wid}")
            except Exception:
                pass
    time.sleep(0.5)
    return not any(pred(w) for f in frames(page) for w in ev(f, "() => [...document.querySelectorAll('[id]')].filter(e=>e.offsetParent!==null).map(e=>e.id).filter(i=>/_PU[0-9]+_$|_FNGCM[A-Z]{2}[0-9]{4}$/.test(i))"))


def matrix_page(ctx):
    for p in ctx.pages:
        if find(p, "#mf_wfmQuickBar_icn01"):
            return p
    raise SystemExit("영업포탈 화면(mf_wfmQuickBar_icn01) 못 찾음 — MatrixBrowser 로그인 상태 확인")


def cell(page, r, c):
    return find(page, f"[id*='tabpage3_content_body_Grid00_cell_{r}_{c}']")


def finish_row(page, r):
    """모집경로 autoComplete 에서 '소개' 항목 클릭, 국적 '한국' 확인, 줄 체크(이미 체크면 그대로)."""
    blur = find(page, "[id$='tabpage3_content_body_Static00']")
    if blur:
        blur.first.click(); time.sleep(0.4)
    if "소개" not in cell(page, r, 3).first.inner_text():
        cell(page, r, 3).first.click(); time.sleep(0.8)
        item = find(page, "[id*='autoComplete_0_rcrtPthCd_rcrtPthCd_itemTable_']:visible >> text='소개'")
        if item:
            item.first.click()
        else:
            page.keyboard.press("Control+a"); page.keyboard.type("소개"); time.sleep(0.8); page.keyboard.press("Enter")
        time.sleep(0.5)
        if blur:
            blur.first.click(); time.sleep(0.4)
    if "한국" not in cell(page, r, 4).first.inner_text():
        print("국적이 한국 아님 → 확인 필요(자동 변경 안 함)")
    chk = cell(page, r, 0).first.locator("input[type=checkbox]")
    if chk.count() and not chk.is_checked():
        cell(page, r, 0).first.click(); time.sleep(0.3)
    return chk.is_checked() if chk.count() else "?"


def main():
    probe = "--probe" in sys.argv
    if not port_open(MATRIX_PORT):
        raise SystemExit("MatrixBrowser CDP(9223) 안 열림 → WEBVIEW2 환경변수 넣고 메리츠 프로그램 완전히 재시작 필요")
    with sync_playwright() as pw:
        ctx = connect(pw, MATRIX_PORT)
        page = matrix_page(ctx)
        if "--finish" in sys.argv:  # 이미 채운 0번 줄의 모집경로·체크만 마무리 (주민번호 재입력 없음)
            checked = finish_row(page, 0)
            txt = [cell(page, 0, c).first.inner_text().strip() for c in range(5)]
            print(f"줄 0 | 동의자 {mask(txt[2])} | 주민번호 칸 {len(re.sub(r'[^0-9*]', '', txt[1]))}자리 | 모집경로 {txt[3]} | 국적 {txt[4]} | 체크 {checked}")
            return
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
        # 실측: 탭 = …FNGCMCC0900_wframe_divContent_Tab00_tab_tabpage3 (출력). 1=모바일(고객입력) 2=모바일 4=녹취 5=팩스 6=고객직접
        tab = find(page, f"[id*='{AGREE}'][id$='Tab00_tab_tabpage3_tabHTML'], [id*='{AGREE}'][id$='Tab00_tab_tabpage3']")
        if not tab:
            raise SystemExit("출력 탭(Tab00_tab_tabpage3) 못 찾음")
        tab.first.click()
        t = time.time(); add = None
        while time.time() - t < 15:  # 탭 내용은 클릭 후 그려짐
            add = find(page, f"[id*='{AGREE}'][id$='btnAdd']:visible")
            if add:
                break
            time.sleep(0.5)
        if not add:
            print("btnAdd 후보:", [i for i in ids(page, "tabpage3") if "btn" in i.lower()][:20])
            raise SystemExit("[추가](btnAdd) 못 찾음")
        print(f"출력 탭 → btnAdd 보임 {time.time()-t:.1f}s: {add.first.get_attribute('id')[-50:]}")
        def empty_row():  # 보이는 줄 중 주민번호(1번 칸) 빈 첫 줄
            for f in frames(page):
                r = ev(f, """() => { const c=[...document.querySelectorAll("[id*='tabpage3_content_body_Grid00_cell_'][id$='_1']")]
                    .filter(e=>e.offsetParent!==null && !e.innerText.trim()); return c.length? +c[0].id.match(/_cell_(\\d+)_1$/)[1] : -1 }""", default=-1)
                if r >= 0:
                    return r
            return -1
        r = empty_row()
        if r < 0:
            add.first.click(); time.sleep(1); r = empty_row()
            if r < 0:
                raise SystemExit("새 줄이 안 생김")
        print(f"채울 줄: {r}")
        name, rrn = ask_secret()
        try:
            # 5. 주민번호 → Tab → 자동채움 확인 (WebSquare: 칸 클릭 시 G_…Grid00__{col} 편집 input 이 위에 뜸)
            def active():
                return page.evaluate("""() => { const a=document.activeElement; return {id:(a.id||'').split('Grid00__')[1]||a.id.slice(-30),
                    tag:a.tagName, n:(a.value||'').length, opts: a.tagName=='SELECT'? [...a.options].map(o=>o.text) : null} }""")
            t0 = time.time()
            cell(page, r, 1).first.click(); time.sleep(0.3)
            page.keyboard.type(rrn, delay=40); page.keyboard.press("Tab"); time.sleep(2)
            a = active(); print(f"주민번호 입력 후 포커스: {a['id']} {a['tag']} 값길이 {a['n']}")
            src = "자동"
            if a["id"] == "fnm" and a["n"] == 0:
                page.keyboard.type(name, delay=40); src = "입력창 이름"
            # 6. 모집경로(소개)·국적(한국)·체크
            finish_row(page, r)
            txt = [cell(page, r, c).first.inner_text().strip() for c in range(5)]
            checked = cell(page, r, 0).first.locator("input[type=checkbox]").is_checked()
            print(f"=== 생성 전 요약 (생성 버튼은 누르지 않음, {time.time()-t0:.0f}s) ===")
            print(f"줄 {r} | 동의자 {mask(txt[2])} ({src}) | 주민번호 칸 {len(re.sub(r'[^0-9*]', '', txt[1]))}자리"
                  f" | 모집경로 {txt[3]} | 국적 {txt[4]} | 체크 {checked}")
            if DIALOGS:
                print("알림:", [m[:60] for m in DIALOGS[-3:]])
        finally:
            del rrn, name


if __name__ == "__main__":
    main()
