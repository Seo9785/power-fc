"""시책 1-1 둘러보기(읽기 전용, 값 미출력): 제휴사 시책 공지 목록 전체 + 최근 N건 첨부 확장자 집계."""
import collections, re, sys, time
from playwright.sync_api import sync_playwright
from az_common import connect

LIST = "https://az.azlife.kr/support/partner_benefit"
SAMPLE = int(sys.argv[1]) if len(sys.argv) > 1 else 100
KIND = {"jpg": "이미지", "jpeg": "이미지", "png": "이미지", "gif": "이미지", "pdf": "PDF",
        "xls": "엑셀", "xlsx": "엑셀"}

with sync_playwright() as pw:
    ctx = connect(pw); p = ctx.new_page()
    try:
        t = time.time(); p.goto(LIST, wait_until="load")
        p.select_option("#pgSize", "100"); p.wait_for_load_state("networkidle"); p.wait_for_timeout(1000)
        head = p.evaluate("() => [...document.querySelector('table').rows[0].cells].map(c=>c.innerText.trim())")
        rows, page = [], 1
        while True:
            cur = p.evaluate("""() => [...document.querySelectorAll('table tbody tr')].map(r => {
                const a = r.querySelector('a[href*=view_board]');
                return {c: [...r.cells].map(c=>c.innerText.trim()), buid: a ? new URL(a.href).searchParams.get('buid') : null}})""")
            if not cur or (rows and cur[-1] == rows[-1]):
                break
            rows += cur
            nxt = p.locator(".pagination li.active + li a").first
            if not nxt.count() or nxt.inner_text().strip() in ("", "»"):
                nxt = p.locator(".pagination li:not(.disabled) a:has-text('»')").first
            if not nxt.count():
                break
            nxt.click(); p.wait_for_load_state("networkidle"); p.wait_for_timeout(800); page += 1
        list_sec = round(time.time() - t, 1)
        i_cat, i_date = head.index("분류"), head.index("작성일")
        cats = collections.Counter(r["c"][i_cat] for r in rows)
        dates = sorted(r["c"][i_date] for r in rows)
        title_tags = collections.Counter(m.group(1) for r in rows
                                         for m in [re.match(r"\s*\[([^\]]{1,12})\]", r["c"][head.index("제목")])] if m)
        # 첨부: 최근 SAMPLE 건 상세 팝업 HTML 만 GET
        t = time.time(); exts, posts_with, nfiles = collections.Counter(), 0, 0
        for r in rows[:SAMPLE]:
            if not r["buid"]:
                continue
            html = p.request.get(f"https://az.azlife.kr/common/popup/view_board?bbs_sid=partner_benefit&buid={r['buid']}").text()
            names = re.findall(r"attachDownload[^>]*>([^<]+)<", html)
            if names:
                posts_with += 1
            for n in names:
                e = n.strip().rsplit(".", 1)[-1].lower() if "." in n else "?"
                exts[KIND.get(e, e)] += 1; nfiles += 1
        att_sec = round(time.time() - t, 1)
        print("열:", "/".join(head))
        print(f"게시글 {len(rows)}건 ({page}쪽, {list_sec}s) | 작성일 {dates[0]} ~ {dates[-1]}")
        print("분류별:", dict(cats))
        print("제목 [태그] 상위:", title_tags.most_common(8))
        print(f"첨부(최근 {SAMPLE}건, {att_sec}s): 첨부 있는 글 {posts_with}, 파일 {nfiles}, 종류 {dict(exts)}")
    finally:
        p.close()
