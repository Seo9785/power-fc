"""A-4: 계약관리 목록 전체(2000-01-01~오늘, 100건/쪽) 읽어 out\\contractlist.csv 저장. 읽기 전용."""
import csv, datetime, time
from playwright.sync_api import sync_playwright
from az_common import connect, WORK

URL = "https://az.azlife.kr/contract/contractlist"
TABLE = "table.table-hover"
waits = {}


def rows(p):
    return p.evaluate(f"""() => [...document.querySelectorAll('{TABLE} tbody tr')]
        .map(r => [...r.cells].map(c => c.innerText.trim()))""")


def wait_table(p):
    t = time.time()
    p.wait_for_load_state("networkidle", timeout=60000)
    return round(time.time() - t, 1)


def main():
    today = datetime.date.today().isoformat()
    with sync_playwright() as pw:
        p = [x for x in connect(pw).pages if "azlife" in x.url][-1]
        t = time.time(); p.goto(URL, wait_until="domcontentloaded"); wait_table(p)
        waits["목록 열기"] = round(time.time() - t, 1)
        p.select_option("#date_type", "ctrtDate")
        if p.is_checked("#all_date"):
            p.uncheck("#all_date")
        for sel, v in (("#start_date", "2000-01-01"), ("#end_date", today)):
            p.evaluate("([s,v]) => {const e=document.querySelector(s); e.value=v; e.dispatchEvent(new Event('change',{bubbles:true}))}", [sel, v])
        p.select_option("#pgSize", "100")
        t = time.time(); p.locator("button[type=submit]:visible").first.click(); waits["검색"] = wait_table(p) or round(time.time() - t, 1)
        if p.input_value("#pgSize") != "100":  # 검색 후 30 으로 되돌아갔으면 다시
            p.select_option("#pgSize", "100"); wait_table(p)
        print("검색 후 기간", p.input_value("#start_date"), "~", p.input_value("#end_date"), "| pgSize", p.input_value("#pgSize"))
        head = p.evaluate(f"() => [...document.querySelector('{TABLE}').tHead.rows[0].cells].map(c=>c.innerText.trim())")
        data, page_no, stop = [], 1, None
        while True:
            cur = rows(p)
            if cur and len(cur[0]) == 1:  # '데이터 없음' 류 한 칸짜리 행
                cur = []
            if data and cur and cur[-1] == data[-1]:
                stop = f"{page_no}쪽 마지막 행이 이전 쪽과 동일"; break
            if data and cur and cur[0][0].isdigit() and data[-1][0].isdigit() and abs(int(cur[0][0]) - int(data[-1][0])) != 1:  # No 는 내림차순
                print(f"경고: {page_no}쪽 No 불연속 ({data[-1][0]}→{cur[0][0]})")
                stop = f"{page_no}쪽 No 불연속"; data += cur; break
            data += cur
            print(f"{page_no}쪽 {len(cur)}행 (누적 {len(data)})")
            nxt = None
            for _ in range(3):  # 페이지 버튼 늦게 그려짐 대비
                nxt = p.locator(".pagination li.active + li a").first
                if nxt.count() and nxt.inner_text().strip() not in ("", "»"):
                    break
                nxt = p.locator(".pagination li:not(.disabled) a:has-text('»')").first
                if nxt.count():
                    break
                nxt = None; time.sleep(1.5)
            if not nxt:
                stop = f"{page_no}쪽 이후 다음 쪽 버튼 없음(3×1.5초 재시도)"; break
            t = time.time(); nxt.click(); wait_table(p); page_no += 1
            waits.setdefault("쪽 이동", []).append(round(time.time() - t, 1))
        out = WORK / "out" / "contractlist.csv"
        with open(out, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f); w.writerow(head); w.writerows(data)
        i_m, i_d = head.index("모집인"), head.index("계약일자")
        mine = [r for r in data if len(r) > i_m and r[i_m].strip() == "서정원"]
        dates = sorted(r[i_d] for r in mine if r[i_d])
        mv = waits.pop("쪽 이동", [])
        print("=== 요약 ===")
        print("읽은 행", len(data), "| 쪽수", page_no, "| 모집인=서정원", len(mine))
        print("내 계약일 범위", (dates[0], dates[-1]) if dates else "-")
        print("종료 사유", stop)
        print("수금인 열", "있음" if any("수금" in h for h in head) else "없음")
        print("대기(초)", waits, "| 쪽 이동 평균", round(sum(mv) / len(mv), 1) if mv else "-", "최대", max(mv) if mv else "-")


if __name__ == "__main__":
    main()
