"""비교확인서 준비(읽기 전용): 간편확인서 관리 전체 → out\\smart_cmp_list.csv,
내 2026 계약(모집인 검색) 아이콘 포함 → out\\my2026_contracts.csv, 대상 건수 집계. 이름/번호 출력 안 함."""
import collections, csv, datetime, re, time
from playwright.sync_api import sync_playwright
from az_common import connect, WORK

ME = "서정원"
DEAD = ("해지", "철회", "반송", "취소", "소멸", "실효", "만기")
# 셀 → 텍스트, 텍스트 없으면 아이콘/링크 표시 (예: "i:fa-camera-retro", "a:DOC4")
CELLS = r"""() => [...document.querySelectorAll('table tbody tr')].map(r => [...r.cells].map(c => {
  const t = c.innerText.trim(); if (t) return t;
  const parts = [];
  c.querySelectorAll('i').forEach(i => parts.push('i:' + [...i.classList].filter(k => k.startsWith('fa-') || k.startsWith('lnr-')).join('.')));
  c.querySelectorAll('a[href*=DATA_TYPE]').forEach(a => parts.push('a:' + new URL(a.href, location).searchParams.get('DATA_TYPE')));
  return parts.join(' ');
}))"""
HEAD = "() => [...document.querySelector('table').rows[0].cells].map(c=>c.innerText.trim())"


def settle(p):
    p.wait_for_load_state("networkidle", timeout=60000); p.wait_for_timeout(800)


def read_all(p):
    rows, pg, moves = [], 1, []
    while True:
        cur = [r for r in p.evaluate(CELLS) if len(r) > 1]
        if not cur or (rows and cur[-1] == rows[-1]):
            break
        rows += cur
        nxt = None
        for _ in range(3):
            nxt = p.locator(".pagination li.active + li a").first
            if nxt.count() and nxt.inner_text().strip() not in ("", "»"):
                break
            nxt = p.locator(".pagination li:not(.disabled) a:has-text('»')").first
            if nxt.count():
                break
            nxt = None; time.sleep(1.5)
        if not nxt:
            break
        t = time.time(); nxt.click(); settle(p); pg += 1; moves.append(time.time() - t)
    return rows, pg, moves


def save(name, head, rows):
    with open(WORK / "out" / name, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f); w.writerow(head); w.writerows(rows)


def set_page100(p):
    if p.locator("#pgSize").count():
        p.select_option("#pgSize", "100"); settle(p)


with sync_playwright() as pw:
    ctx = connect(pw); p = ctx.new_page()
    try:
        # (1) 간편확인서 관리
        t = time.time(); p.goto("https://az.azlife.kr/contract/confirmation/smart_cmp_list", wait_until="load"); settle(p)
        print("smart_cmp 기본기간", p.evaluate("() => [...document.querySelectorAll('input')].filter(e=>/start_date|end_date/.test(e.id+e.name)).map(e=>e.value)"),
              "|", p.evaluate("() => (document.body.innerText.match(/Total[^\\n]{0,15}/)||[''])[0]"))
        set_page100(p)
        sh = p.evaluate(HEAD); srows, spg, smv = read_all(p)
        save("smart_cmp_list.csv", sh, srows)
        print(f"smart_cmp 읽은 행 {len(srows)} ({spg}쪽, {time.time()-t:.0f}s, 쪽이동 평균 {sum(smv)/max(len(smv),1):.1f}s)")
        print("smart_cmp 열", "/".join(sh))
        for col in ("비교설명", "종신안내", "개인정보", "중요사항", "구분"):
            i = sh.index(col); print(f"  {col} 값 분포", collections.Counter(r[i] for r in srows).most_common(6))
        i = sh.index("등록일"); d = sorted(r[i] for r in srows if r[i]); print("  등록일 범위", d[0], "~", d[-1])
        i_s = sh.index("증권번호"); i_fc = sh.index("담당FC")
        s_nums = {re.sub(r"\D", "", r[i_s]) for r in srows if re.sub(r"\D", "", r[i_s])}
        print("  담당FC=서정원 행", sum(1 for r in srows if r[i_fc] == ME))

        # (2) 내 2026 계약 (모집인 검색칸)
        t = time.time(); p.goto("https://az.azlife.kr/contract/contractlist", wait_until="load"); settle(p)
        p.select_option("#date_type", "ctrtDate")
        if p.is_checked("#all_date"):
            p.uncheck("#all_date")
        for sel, v in (("#start_date", "2026-01-01"), ("#end_date", datetime.date.today().isoformat())):
            p.evaluate("([s,v]) => {const e=document.querySelector(s); e.value=v; e.dispatchEvent(new Event('change',{bubbles:true}))}", [sel, v])
        p.fill("input[name=INPS_FC_ID_NM]", ME)
        p.select_option("#pgSize", "100")
        p.locator("button[type=submit]:visible").first.click(); settle(p)
        if p.input_value("#pgSize") != "100":
            p.select_option("#pgSize", "100"); settle(p)
        ch = p.evaluate(HEAD); crows, cpg, _ = read_all(p)
        save("my2026_contracts.csv", ch, crows)
        i_m, i_c, i_st, i_no = ch.index("모집인"), ch.index("비교설명"), ch.index("계약상태"), ch.index("증권번호")
        print(f"내 2026 계약(모집인 검색) {len(crows)}행 ({cpg}쪽, {time.time()-t:.0f}s), 그중 모집인 열=서정원 {sum(1 for r in crows if r[i_m]==ME)}")
        mine = [r for r in crows if r[i_m] == ME]
        print("  비교설명 분포", collections.Counter(r[i_c] for r in mine).most_common())
        print("  계약상태 분포", collections.Counter(r[i_st] for r in mine).most_common())

        # (3) 대상 건수
        alive = [r for r in mine if not any(k in r[i_st] for k in DEAD)]
        todo = [r for r in alive if r[i_c] not in ("미해당",) and not r[i_c].startswith("i:")]
        notin = [r for r in todo if re.sub(r"\D", "", r[i_no]) not in s_nums]
        print(f"(3) 유지 {len(alive)} → 비교설명 미완료·미해당 아님 {len(todo)} → smart_cmp 에 없음 {len(notin)}")
    finally:
        p.close()
