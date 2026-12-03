"""C-3 8~9단계: 미리보기 OZ 보기에서 PDF 받기 (윈도우 저장창 안 씀) → out\\동의서\\YYYYMMDD_이름_메리츠동의서.pdf
→ 미리보기 → 동의창 닫기. 서명·전송 없음."""
import base64, datetime, re, sys, time
from playwright.sync_api import sync_playwright
from mz_consent import cell, close_windows, AGREE, PREVIEW
from mz_common import MATRIX_PORT, WORK

HOOK = """() => {
  if (window.__ozHooked) return 'already';
  window.__ozHooked = true; window.__ozPdf = null; window.__ozCb = null;
  try { window.showSaveFilePicker = undefined; } catch (e) {}            // 저장창 경로 차단 → Blob 경로로
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => {
    if (b instanceof Blob && b.size > 1000) {
      const r = new FileReader(); r.onload = () => { window.__ozPdf = r.result; }; r.readAsDataURL(b);
    }
    return orig(b);
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__ozBlocked = (window.__ozBlocked||0)+1; return; } return click.call(this); };
  const cb = window.OZExportCommand_OZViewer;
  window.OZExportCommand_OZViewer = function () { window.__ozCb = [...arguments].map(String); if (cb) try { return cb.apply(this, arguments) } catch (e) {} };
  return 'hooked';
}"""

with sync_playwright() as pw:
    ctx = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{MATRIX_PORT}").contexts[0]
    page = next(p for p in ctx.pages if "MefSales" in p.url)
    page.on("dialog", lambda d: (print(f"[대화상자] {d.message[:60]} → 닫음"), d.dismiss()))
    oz = None
    for f in page.frames:
        if "oz_viewer" in f.url and f.frame_element().evaluate("e => e.offsetWidth > 200 && /FNGCMSS0070/.test(e.id)"):
            oz = f
    if not oz:
        raise SystemExit("미리보기 OZ 보기 없음 (ifOzVIewer 작은 틀은 미리보기 아님)")
    name = cell(page, 0, 2).first.inner_text().strip() or "고객"
    # ① 자료 실렸는지 (20초)
    t = time.time(); pages = 0
    while time.time() - t < 20:
        pages = oz.evaluate("() => { const v=document.getElementById('OZViewer'); try { return +v.GetInformation('TOTAL_PAGE') || 0 } catch(e) { return 0 } }")
        if pages:
            break
        time.sleep(1)
    print(f"OZ 자료 {pages}쪽 ({time.time()-t:.0f}s)")
    if not pages:
        raise SystemExit("20초 동안 OZ 자료 비어 있음 → 멈춤")
    # ② runExport (ScriptEx save, silent) + ③ Blob 가로채기
    print("hook:", oz.evaluate(HOOK))
    t = time.time()
    oz.evaluate("""() => document.getElementById('OZViewer').ScriptEx('save',
        'export.mode=silent;export.confirmsave=false;export.format=pdf;export.filename=consent;pdf.fontembedding=true', ';')""")
    data = None
    while time.time() - t < 90:
        data = oz.evaluate("() => window.__ozPdf")
        if data:
            break
        time.sleep(1)
    cb = oz.evaluate("() => window.__ozCb"); blocked = oz.evaluate("() => window.__ozBlocked || 0")
    print(f"내보내기 {time.time()-t:.0f}s | 콜백 {bool(cb)} | 막은 다운로드 클릭 {blocked}")
    if not data:
        shot = WORK / "out" / "실패화면" / f"{datetime.date.today():%Y%m%d}_{datetime.datetime.now():%H%M%S}.png"
        shot.parent.mkdir(parents=True, exist_ok=True); page.screenshot(path=str(shot))
        raise SystemExit(f"PDF 못 받음 → 화면 저장 {shot.name}. [Save](btnSAVEAS) 는 사용자 확인 후")
    raw = base64.b64decode(data.split(",", 1)[1])
    out = WORK / "out" / "동의서" / f"{datetime.date.today():%Y%m%d}_{re.sub(r'[^가-힣A-Za-z0-9]', '', name)}_메리츠동의서.pdf"
    out.parent.mkdir(parents=True, exist_ok=True); out.write_bytes(raw)
    print(f"저장: out\\동의서\\{out.name.replace(name, name[0] + '○' * (len(name) - 1))} | {len(raw)//1024}KB | PDF헤더 {raw[:5] == b'%PDF-'}")
    # 주민번호 포함 여부 (값은 출력 안 함)
    try:
        from pypdf import PdfReader
        rd = PdfReader(str(out)); text = "".join(p.extract_text() or "" for p in rd.pages)
        has_rrn = bool(re.search(r"\d{6}\s*-?\s*[\d*]{7}", text))
        print(f"PDF 쪽수 {len(rd.pages)} | 주민번호 형태 포함: {has_rrn}")
    except ImportError:
        print(f"PDF 쪽수(OZ) {pages} | 주민번호 포함 여부: pypdf 없음 → 미확인")
    # 9. 미리보기 → 동의창 닫기
    for key, label in ((PREVIEW, "미리보기"), (AGREE, "동의창")):
        print(label, "닫힘" if close_windows(page, lambda w, k=key: k in w, label) else "못 닫음")
