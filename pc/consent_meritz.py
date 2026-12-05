# -*- coding: utf-8 -*-
"""메리츠 가입설계동의서 1건 만들기 (consent_relay.make_pdf 가 부름).

순서 (2026-12-03 서정원 PC 실측 그대로):
  MatrixBrowser(WebView2, CDP 9223) → 공지·이전 창 닫기 → 바로가기로 가입설계동의 창(FNGCMCC0900)
  → 취급자 코드(FC 메리츠 사번) 넣고 Tab → 이름이 요청 FC와 같은지 확인
  → 출력 탭 → 주민번호 빈 첫 줄에 주민번호·이름·모집경로 '소개' → [가입설계동의서 생성]
  → 미리보기(FNGCMSS0070) OZ 보기에서 PDF 를 Blob 으로 받기 → 창 닫기
  → pymupdf 로 '동의함' 10칸 체크 · 서명 · 동의일자 · 법정대리인 덮기 (QR·글자는 그대로, 그림으로 바꾸지 않음)
고객 이름·주민번호·서명·PDF 는 메모리에서만 쓰고 파일로 남기지 않는다. 실패 까닭에는 고객 정보를 넣지 않는다.
메리츠 자동화 스크립트(mz_consent.py 등)가 있는 폴더를 찾아 그 함수를 쓴다:
  환경변수 POWERFC_MZ_DIR → 이 폴더 → 이 폴더의 ezmeritz → 바탕화면\\에즈메리츠 → C:\\PowerFC\\ezmeritz

  python consent_meritz.py --selftest : 가짜 3쪽 PDF 에 덮기만 시험 (메리츠 접속 없음)
"""
import base64, datetime, os, re, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent

# ── PDF 칸 위치 (pt, 왼쪽 위 원점 · 실제 동의서 PDF 에서 뽑음, 2026-12-03) ──
AGREE_X = (530, 570)                       # '동의함' 상자 (동의하지않음은 480~520)
CHECK_ROWS = [(0, 310), (0, 369), (0, 482),             # 1쪽 수집·이용: 고유식별, 민감, 개인(신용)
              (1, 108), (1, 162), (1, 240), (1, 707),   # 2쪽 제공: 고유식별, 민감, 개인(신용), 국외
              (2, 287), (2, 339), (2, 440)]             # 3쪽 조회: 고유식별, 민감, 개인(신용)
BOX_H = 15
SIGN_RECT = (205, 480, 297, 500)           # 3쪽 동의자 서명날인
DATE_RECT = (113, 500, 297, 520)           # 3쪽 동의일자 '20 년 월 일'
GUARD = [  # 3쪽 법정대리인 1·2: 구분, 성명, 서명날인
    ((297, 480, 390, 500), (390, 480, 482, 500), (482, 480, 575, 500)),
    ((297, 500, 390, 520), (390, 500, 482, 520), (482, 500, 575, 520)),
]
QR_RECTS = [(496, 22, 540, 66), (28, 740, 73, 804)]   # 덮으면 안 되는 곳 (쪽마다 비슷한 자리)


def _mz_dir():
    cands = [os.environ.get("POWERFC_MZ_DIR", ""), HERE, HERE / "ezmeritz",
             Path.home() / "Desktop" / "에즈메리츠", Path.home() / "OneDrive" / "바탕 화면" / "에즈메리츠",
             Path(r"C:\PowerFC\ezmeritz")]
    for c in cands:
        if c and (Path(c) / "mz_consent.py").exists():
            return Path(c)
    raise RuntimeError("메리츠 자동화 폴더 없음")


# ── 1. 메리츠에서 만들기 ──
PDF_HOOK = """() => {
  if (window.__ozHooked) return 'already';
  window.__ozHooked = true; window.__ozPdf = null;
  try { window.showSaveFilePicker = undefined; } catch (e) {}
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => {
    if (b instanceof Blob && b.size > 1000) { const r = new FileReader(); r.onload = () => { window.__ozPdf = r.result; }; r.readAsDataURL(b); }
    return orig(b);
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) return; return click.call(this); };
  return 'hooked';
}"""


def _wait(fn, sec, step=0.5):
    t = time.time()
    while time.time() - t < sec:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


def _norm(s):
    return re.sub(r"\s", "", s or "")


def _visible_only(M):
    """동의 창 출력 탭 칸(…tabpage3_content_body_…)은 보이는 것만 찾게 한다.
    앞 건(두 장 만들 때 첫 장 포함)이 닫힌 뒤 숨은 칸이 DOM에 남아 .first 가 숨은 칸을 잡으면
    finish_row 클릭이 30초 시간초과가 난다 (2026-12-04 09:48 실측)."""
    if getattr(M.find, "_pf_visible", False):
        return
    orig = M.find

    def find(page, css):
        if "tabpage3_content_body_" in css and ":visible" not in css:
            css = ", ".join(c.strip() + ":visible" for c in css.split(","))
        return orig(page, css)
    find._pf_visible = True
    M.find = find


def meritz_pdf(name, rrn, fc_code, fc_name=""):
    """메리츠에서 동의서를 만들어 원본 PDF bytes 를 돌려준다 (덮기 전)."""
    d = _mz_dir()
    sys.path.insert(0, str(d))
    from playwright.sync_api import sync_playwright
    import mz_consent as M
    from mz_common import port_open, MATRIX_PORT
    _visible_only(M)
    if not port_open(MATRIX_PORT):
        raise RuntimeError("메리츠 로그인 끊김")
    msgs = []
    with sync_playwright() as pw:
        ctx = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{MATRIX_PORT}").contexts[0]

        def on_dialog(dg):
            msgs.append(dg.message[:80])
            dg.accept()
        for pg in ctx.pages:
            pg.on("dialog", on_dialog)
        try:
            page = M.matrix_page(ctx)
        except SystemExit:
            raise RuntimeError("메리츠 로그인 끊김")
        AG, PV = M.AGREE, M.PREVIEW
        try:
            # 창 정리 → 동의창 열기
            M.close_windows(page, lambda w: "_PU" in w and AG not in w and PV not in w, "공지창")
            for key in (PV, AG):
                # 앞 건이 실패하며 남긴 창이 있으면 몇 번 더 닫아 본다 (Esc로 떠 있는 목록·안내 먼저 닫기)
                for _ in range(3):
                    if M.close_windows(page, lambda w, k=key: k in w, key):
                        break
                    try:
                        page.keyboard.press("Escape")
                    except Exception:
                        pass
                    time.sleep(2)
                else:
                    raise RuntimeError("이전 동의 창을 못 닫음")
            M.find(page, "#mf_wfmQuickBar_icn01").first.click()
            # 취급자 줄 칸은 동의 창 안의 wq_uuid_NNNN_Edit00/01 (칸 id에는 FNGCMCC0900이 없음). 같은 창의 연락처 칸(…divContent_Edit00, 비활성)과
            # 고객명 칸(…Tab00_…_Edit01)도 _Edit00/_Edit01로 끝나므로 wq_uuid로 가려낸다.
            # 예전에 닫힌 동의 창 조각이 숨은 채 남아 있을 수 있어, id 조각이 아니라
            # 보이는 취급자 칸이 실제로 생겼는지로 창이 열렸는지 판단한다.
            code = _wait(lambda: M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible"), 30)
            if not code:
                raise RuntimeError("동의 창이 안 열림(취급자 칸 없음)")
            time.sleep(1.5)
            # 취급자 코드 → Tab → 이름 확인. 창이 그리는 중이거나 로딩 막이 덮으면
            # 클릭이 안 들어가므로 짧게 여러 번 시도하고, 끝내 안 되면 focus로 넣는다.
            for _ in range(6):
                try:
                    M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible").first.click(timeout=3000)
                    break
                except Exception:
                    time.sleep(1)
            else:
                try:
                    M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible").first.focus(timeout=3000)
                except Exception:
                    raise RuntimeError("취급자 칸을 누를 수 없음")
            if not str(fc_code or "").strip():
                raise RuntimeError("요청에 FC 메리츠 사번이 비어 있음")
            page.keyboard.press("Control+a")
            page.keyboard.type(str(fc_code), delay=30)
            ed0 = M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible")
            if ed0 and _norm(ed0.first.input_value()) != _norm(fc_code):
                # 키 입력이 다른 곳으로 갔으면 칸에 직접 넣는다.
                ed0.first.fill(str(fc_code), timeout=3000)
            page.keyboard.press("Tab")
            # 숨은 예전 창 조각의 빈 이름 칸을 읽지 않도록 보이는 칸만 본다.
            def fc_name_now():
                e = M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit01']:visible")
                return _norm(e.first.input_value()) if e else None
            got = _wait(fc_name_now, 6)
            if not got:
                # Tab으로 조회가 안 되는 창이면 코드 칸에서 Enter로 조회한다.
                ed0 = M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible")
                if ed0:
                    ed0.first.focus(); page.keyboard.press("Enter")
                got = _wait(fc_name_now, 10)
            if not got:
                try:  # 이 단계는 주민번호 입력 전이라 화면에 고객 정보가 없다.
                    page.screenshot(path=os.path.join(HERE, "out", "fail_chuigeupja.png"))
                except Exception:
                    pass
                e0 = M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible")
                e1 = M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit01']:visible")
                diag = "코드칸 %d개 값'%s' / 이름칸 %d개" % (
                    e0.count() if e0 else 0, e0.first.input_value() if e0 else "",
                    e1.count() if e1 else 0)
                if M.find(page, "[id*='FNGCMCC0002']:visible"):
                    raise RuntimeError("취급자 코드 확인 안 됨(직원조회 창이 뜸: 사번 확인 필요) " + diag)
                raise RuntimeError("취급자 코드 확인 안 됨(Tab·Enter 뒤에도 이름이 안 채워짐) " + diag)
            if fc_name and _norm(fc_name) != got:
                raise RuntimeError("취급자 이름이 요청 FC와 다름")
            # 출력 탭 → 빈 줄
            tab = M.find(page, f"[id*='{AG}'][id$='Tab00_tab_tabpage3_tabHTML']:visible, [id*='{AG}'][id$='Tab00_tab_tabpage3']:visible")
            if not tab:
                raise RuntimeError("출력 탭을 못 찾음")
            tab.first.click()
            add = _wait(lambda: M.find(page, f"[id*='{AG}'][id$='btnAdd']:visible"), 15)
            if not add:
                raise RuntimeError("추가 단추를 못 찾음")

            def empty_row():
                for f in M.frames(page):
                    r = M.ev(f, """() => { const c=[...document.querySelectorAll("[id*='tabpage3_content_body_Grid00_cell_'][id$='_1']")]
                        .filter(e=>e.offsetParent!==null && !e.innerText.trim()); return c.length? +c[0].id.match(/_cell_(\\d+)_1$/)[1] : -1 }""", default=-1)
                    if r >= 0:
                        return r
                return -1
            r = empty_row()
            if r < 0:
                add.first.click(); time.sleep(1); r = empty_row()
            if r < 0:
                raise RuntimeError("새 줄이 안 생김")
            # 주민번호 → Tab → (이름 비면 입력) → 모집경로·국적·체크
            M.cell(page, r, 1).first.click(); time.sleep(0.3)
            page.keyboard.type(rrn, delay=40); page.keyboard.press("Tab"); time.sleep(2)
            a = page.evaluate("() => { const a=document.activeElement; return {id:(a.id||'').split('Grid00__')[1]||'', n:(a.value||'').length} }")
            if a["id"] == "fnm" and a["n"] == 0:
                page.keyboard.type(name, delay=40)
            M.finish_row(page, r)
            txt = [M.cell(page, r, c).first.inner_text().strip() for c in range(5)]
            chk = M.cell(page, r, 0).first.locator("input[type=checkbox]")
            ok = {"주민": len(re.sub(r"[^0-9*]", "", txt[1])) == 13, "이름": bool(txt[2]),
                  "경로": "소개" in txt[3], "체크": (not chk.count() or chk.is_checked())}
            if not all(ok.values()):
                # 어느 칸이 안 됐는지만 남김 (고객 정보 없음)
                bad = ",".join(k for k, v in ok.items() if not v)
                raise RuntimeError(f"동의서 줄 채우기 실패({bad}, {r}번 줄)")
            if "한국" not in txt[4]:
                raise RuntimeError("국적이 한국이 아님")
            # 생성 → 미리보기 OZ
            btn = M.find(page, f"[id*='{AG}'][id$='tabpage3_content_body_btnCreateSbcDsgAgr']:visible")
            if not btn:
                raise RuntimeError("생성 단추를 못 찾음")
            btn.first.click(no_wait_after=True)

            def oz_frame():
                for f in page.frames:
                    try:
                        if "oz_viewer" in f.url and f.frame_element().evaluate("e => e.offsetWidth > 200 && /FNGCMSS0070/.test(e.id)"):
                            return f
                    except Exception:
                        pass
                return None
            oz = _wait(oz_frame, 60, 1)
            if not oz:
                raise RuntimeError("미리보기가 안 열림" + (" (" + msgs[-1][:40] + ")" if msgs and not re.search(r"\d{6}", msgs[-1]) else ""))
            if not _wait(lambda: oz.evaluate("() => { try { return +document.getElementById('OZViewer').GetInformation('TOTAL_PAGE') || 0 } catch(e) { return 0 } }"), 20, 1):
                raise RuntimeError("동의서 내용이 비어 있음")
            oz.evaluate(PDF_HOOK)
            oz.evaluate("""() => document.getElementById('OZViewer').ScriptEx('save',
                'export.mode=silent;export.confirmsave=false;export.format=pdf;export.filename=consent;pdf.fontembedding=true', ';')""")
            data = _wait(lambda: oz.evaluate("() => window.__ozPdf"), 90, 1)
            if not data:
                raise RuntimeError("PDF 받기 실패")
            raw = base64.b64decode(data.split(",", 1)[1])
            if raw[:5] != b"%PDF-":
                raise RuntimeError("PDF 받기 실패")
            return raw
        finally:
            for key in (PV, AG):   # 성공·실패 모두 창을 닫아 다음 건이 깨끗하게 시작
                try:
                    M.close_windows(page, lambda w, k=key: k in w, key)
                except Exception:
                    pass


# ── 2. 체크·서명·날짜 덮기 ──
def _png(b64):
    s = str(b64 or "")
    return base64.b64decode(s.split(",", 1)[1] if s.startswith("data:") else s)


def _fit(rect, img_bytes, pad=1.5):
    """서명 그림을 칸 안에 비율 유지로 가운데."""
    import fitz
    pm = fitz.Pixmap(img_bytes)
    x0, y0, x1, y1 = rect
    w, h = x1 - x0 - 2 * pad, y1 - y0 - 2 * pad
    s = min(w / pm.width, h / pm.height)
    iw, ih = pm.width * s, pm.height * s
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    return fitz.Rect(cx - iw / 2, cy - ih / 2, cx + iw / 2, cy + ih / 2)


def _check(pg, x0, y0):
    """'동의함' 상자 안에 V 표시 (선으로)."""
    import fitz
    cx, cy = (x0 + AGREE_X[1]) / 2, y0 + BOX_H / 2
    sh = pg.new_shape()
    sh.draw_polyline([fitz.Point(cx - 6, cy - 0.5), fitz.Point(cx - 2, cy + 4.5), fitz.Point(cx + 7, cy - 5)])
    sh.finish(color=(0, 0, 0), width=1.6, closePath=False)
    sh.commit()


def _put_date(pg, when):
    """'20 년 월 일' 의 년·월·일 글자 앞에 숫자를 넣는다. 글자를 못 찾으면 칸 가운데에 날짜 전체."""
    import fitz
    r = fitz.Rect(DATE_RECT)
    words = pg.get_text("words", clip=r)
    marks = {w[4]: w for w in words if w[4] in ("년", "월", "일")}
    size = 8
    if len(marks) == 3:
        for mk, val in (("년", f"{when:%y}"), ("월", f"{when.month:02d}"), ("일", f"{when.day:02d}")):
            w = marks[mk]
            tw = fitz.get_text_length(val, fontname="helv", fontsize=size)
            pg.insert_text(fitz.Point(w[0] - tw - 1.5, w[3] - 1.5), val, fontname="helv", fontsize=size)
    else:
        pg.insert_textbox(r, f"{when:%Y. %m. %d.}", fontname="helv", fontsize=size, align=1)


def _text_in(pg, rect, text, size=8):
    import fitz
    r = fitz.Rect(rect)
    pg.insert_textbox(fitz.Rect(r.x0 + 2, r.y0 + (r.height - size) / 2 - 1, r.x1 - 2, r.y1), text,
                      fontname="korea", fontsize=size, align=1)


def overlay(pdf, req, when=None):
    import fitz
    doc = fitz.open(stream=pdf, filetype="pdf")
    if doc.page_count != 3:
        raise RuntimeError(f"동의서 쪽 수가 다름({doc.page_count})")
    p3 = doc[2]
    # 양식이 바뀌었는지: 3쪽 서명 칸에 '(서명)' 글자가 있어야 함
    if "서명" not in p3.get_text("text", clip=fitz.Rect(SIGN_RECT)):
        raise RuntimeError("동의서 양식이 바뀜(서명 칸)")
    for (pi, y0), ok in zip(CHECK_ROWS, req["checks"]):
        if ok:
            _check(doc[pi], AGREE_X[0], y0)
    p3.insert_image(_fit(SIGN_RECT, _png(req["sign"])), stream=_png(req["sign"]), keep_proportion=True, overlay=True)
    when = when or datetime.datetime.fromisoformat(str(req.get("signedAt") or datetime.datetime.now().isoformat()).replace("Z", "+00:00")).astimezone()
    _put_date(p3, when)
    for g, (rk, rn, rs) in zip(req.get("guardians") or [], GUARD):
        _text_in(p3, rk, str(g["kind"])[:6])
        _text_in(p3, rn, str(g["name"])[:10])
        p3.insert_image(_fit(rs, _png(g["sign"])), stream=_png(g["sign"]), keep_proportion=True, overlay=True)
    out = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return out


def refresh_nav():
    """쉬는 동안 메리츠 세션 유지: 동의 창을 바로가기로 열었다가 바로 닫는다(요청 처리 때와 같은 동작, 입력 없음).
    '홈으로 가기'(goHome)는 바로가기 줄이 사라지고 화면이 멈춰서 쓰지 않음(2026-12-04 실측)."""
    d = _mz_dir()
    if str(d) not in sys.path:
        sys.path.insert(0, str(d))
    from playwright.sync_api import sync_playwright
    import mz_consent as M
    from mz_common import port_open, MATRIX_PORT
    if not port_open(MATRIX_PORT):
        return "closed"
    with sync_playwright() as pw:
        ctx = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{MATRIX_PORT}", timeout=20000).contexts[0]
        for pg in ctx.pages:
            pg.on("dialog", lambda dg: dg.accept())
        page = M.matrix_page(ctx)
        AG = M.AGREE
        try:
            q = M.find(page, "#mf_wfmQuickBar_icn01:visible")
            if not q:
                return "바로가기 없음"
            q.first.click(timeout=5000)
            ok = _wait(lambda: M.find(page, f"[id*='{AG}'] [id*='wq_uuid'][id$='_Edit00']:visible"), 30)
            try:
                mp = page.evaluate("() => sessionStorage.getItem('movePage') || ''")
            except Exception:
                mp = ""
            return ("ok" if ok else "창 안 열림") + (f" movePage {str(mp)[:20]}" if mp else "")
        finally:
            M.close_windows(page, lambda w: AG in w, AG)


def idle_popup():
    """메리츠 '자동로그아웃 안내'(EP-01-007, 60분 동안 PC 입력 없음 → 10분 뒤 포탈 닫힘) 창이 떠 있는지 보기만 한다.
    '연장'은 누르지 않는다: 메리츠 보안 장치라 사람이 PC 앞에서 직접 눌러야 함."""
    d = _mz_dir()
    if str(d) not in sys.path:
        sys.path.insert(0, str(d))
    from playwright.sync_api import sync_playwright
    import mz_consent as M
    from mz_common import port_open, MATRIX_PORT
    if not port_open(MATRIX_PORT):
        return False
    with sync_playwright() as pw:
        ctx = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{MATRIX_PORT}", timeout=20000).contexts[0]
        page = M.matrix_page(ctx)
        return bool(M.find(page, "[id*='EP01007']:visible"))


def shared_code():
    """공용 메리츠 코드(로그인 아이디 9자리). POWERFC_SHARED_CODE, 없으면 MZ_ID (사용자 환경변수)."""
    for k in ("POWERFC_SHARED_CODE", "MZ_ID"):
        v = os.environ.get(k, "")
        if not v and sys.platform == "win32":
            try:
                import winreg
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as h:
                    v = winreg.QueryValueEx(h, k)[0]
            except Exception:
                v = ""
        v = re.sub(r"\D", "", str(v or ""))
        if len(v) == 9:
            return v
    return ""


def make_pdf(req):
    """요청 한 건 → 동의서 두 장(취급자 FC, 취급자 공용 코드)을 고객 체크·서명으로 덮어 6쪽 PDF 하나로.
    공용 코드 쪽 동의가 있어야 공용 코드 보장분석에서 고객이 검색된다 (서정원 결정 2026-12-03)."""
    import fitz
    rrn = re.sub(r"\D", "", str(req["rrn"]))
    name = str(req["name"]).strip()
    shared = shared_code()
    if not shared:
        raise RuntimeError("공용 코드가 설정 안 됨(POWERFC_SHARED_CODE)")
    try:
        try:
            fc = overlay(meritz_pdf(name, rrn, str(req["fcCode"]), str(req.get("fcName") or "")), req)
        except RuntimeError as e:
            raise RuntimeError(f"FC용: {e}")
        if shared == str(req["fcCode"]):
            return fc
        try:
            sh = overlay(meritz_pdf(name, rrn, shared, ""), req)
        except RuntimeError as e:
            raise RuntimeError(f"공용용: {e}")
    finally:
        rrn = None
    out = fitz.open(stream=fc, filetype="pdf")
    out.insert_pdf(fitz.open(stream=sh, filetype="pdf"))
    return out.tobytes(garbage=3, deflate=True)


def selftest():
    """가짜 3쪽 동의서에 덮어 보고 out/consent_selftest.pdf 로 저장 (가상 인물)."""
    import fitz, io, struct, zlib
    doc = fitz.open()
    for i in range(3):
        pg = doc.new_page(width=595, height=842)
        for (pi, y0) in CHECK_ROWS:
            if pi == i:
                pg.draw_rect(fitz.Rect(480, y0, 520, y0 + BOX_H)); pg.draw_rect(fitz.Rect(530, y0, 570, y0 + BOX_H))
        for q in QR_RECTS:
            pg.draw_rect(fitz.Rect(q), fill=(0, 0, 0))
    p3 = doc[2]
    for rr in [SIGN_RECT, DATE_RECT] + [c for row in GUARD for c in row]:
        p3.draw_rect(fitz.Rect(rr))
    p3.insert_text((250, 494), "(서명)", fontname="korea", fontsize=7)
    for x, t in ((150, "20"), (175, "년"), (215, "월"), (255, "일")):
        p3.insert_text((x, 514), t, fontname="korea", fontsize=8)
    base = doc.tobytes()

    def png(w, h):  # 투명 바탕 검은 대각선
        rows = b"".join(b"\x00" + b"".join((b"\x00\x00\x00\xff" if abs(x * h - y * w) < w * 2 else b"\x00\x00\x00\x00") for x in range(w)) for y in range(h))
        ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
        return base64.b64encode(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(rows)) + ch(b"IEND", b"")).decode()
    req = {"name": "홍길동", "rrn": "0000000000000", "checks": [True] * 10, "sign": "data:image/png;base64," + png(300, 100),
           "signedAt": "2026-12-03T11:00:00Z", "guardians": [{"kind": "모", "name": "김영희", "sign": png(200, 80)}], "jointOk": True,
           "fcCode": "412345678"}
    out = overlay(base, req)
    d = fitz.open(stream=out, filetype="pdf")
    assert d.page_count == 3
    assert len(d[2].get_images()) == 2, "서명 그림 2개(고객·법정대리인)"
    t3 = d[2].get_text("text", clip=fitz.Rect(DATE_RECT))
    assert "26" in t3 and "12" in t3 and "03" in t3, t3
    assert "김영희" in d[2].get_text("text", clip=fitz.Rect(GUARD[0][1]))
    for i in range(3):   # QR 자리에 새로 그린 것이 없어야 함
        for dr in d[i].get_drawings():
            if dr.get("color") == (0, 0, 0) and dr.get("width") == 1.6:
                assert not any(fitz.Rect(q).intersects(dr["rect"]) for q in QR_RECTS)
    p = HERE / "out" / "consent_selftest.pdf"
    p.parent.mkdir(exist_ok=True); p.write_bytes(out)
    print(f"동의서 덮기 OK → {p}")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
