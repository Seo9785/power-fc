# -*- coding: utf-8 -*-
"""에즈 '제휴사시책공지' 시책표(시상안) → 파워지점 앱 (동기화 PC 전용).

동기화 때 az.py 가 이미 로그인된 에즈 크롬으로 불러서 쓴다 (따로 로그인하지 않음).
1) 게시판 첫 페이지에서 지난달·이번 달(·다음 달) 시상안 글을 고른다.
2) 글마다 첨부(PDF·그림·엑셀)를 보고, 아직 안 올린 첨부만 받는다 — 같은 글에 첨부가 계속 추가되므로 '첨부 단위'로 기억.
3) 앱 저장소(ez-docs)에 원본을 올리고 ez_incentive_docs 에 한 줄 남긴다.
4) 서버 함수(daily-notify, incentive_parse)가 Claude로 표를 읽어 앱 시책에 '자동 등록'한다.
5) 새 파일이 있었으면 운영자·총무 폰으로 알림 한 번.

지키는 것: 읽기만(글쓰기·삭제 단추 안 누름) / 받은 파일은 out/sichaek/ 에만 / 고객 정보 없음(보험사 시책 공지).
"""
import os, re, json, time, hashlib, datetime, urllib.request, urllib.error
from pathlib import Path
from urllib.parse import urlparse, parse_qs, quote

BASE = "https://az.azlife.kr"
BOARD = BASE + "/support/partner_benefit"
HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
DONE = OUT / "sichaek_done.json"
LAST = OUT / "sichaek_last.txt"
FILES = OUT / "sichaek"
EVERY_MIN = int(os.environ.get("AZ_SICHAEK_EVERY_MIN", "110"))   # 자동 동기화(2시간마다)마다 한 번
KEYWORDS = re.compile(r"시상|시책")
MAX_FILE = 30 * 1024 * 1024
CHUNK = 3            # PDF 를 3쪽씩 나눠 읽음 (한 번에 너무 길면 서버 시간 초과)
MIME = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
        ".webp": "image/webp", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".xls": "application/vnd.ms-excel", ".hwp": "application/x-hwp", ".zip": "application/zip"}

# 게시판 목록 (첫 페이지) — 같은 글 링크가 PC·모바일용으로 두 번 있어서 주소로 중복 제거
JS_LIST = r"""() => {
  const seen = new Set(), out = [];
  for (const tr of document.querySelectorAll('tbody tr')) {
    const a = tr.querySelector('a.az_popup, a[href*="view_board"]'); if (!a) continue;
    const href = a.getAttribute('href') || ''; if (!href || seen.has(href)) continue; seen.add(href);
    const tds = [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim());
    const date = (tr.textContent.match(/\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?/) || [''])[0];
    out.push({ href, title: a.textContent.replace(/\s+/g, ' ').trim(), cat: tds[1] || '', date });
  }
  return out;
}"""

# 글 보기 (모달 HTML) — 제목·본문·첨부 목록
JS_VIEW = r"""async (href) => {
  const r = await fetch(href, { credentials: 'include' });
  const d = new DOMParser().parseFromString(await r.text(), 'text/html');
  const th = (k) => { const h = [...d.querySelectorAll('th')].find(x => x.textContent.trim() === k); return h && h.nextElementSibling ? h.nextElementSibling.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const files = [...d.querySelectorAll('a[href*="attachDownload"]')].map(a => {
    const box = a.closest('p, li, div') || a.parentElement;
    const at = ((box ? box.textContent : '').match(/\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)\]/) || [, ''])[1];
    return { href: a.getAttribute('href'), name: a.textContent.replace(/\s+/g, ' ').trim(), at };
  });
  const body = d.querySelector('td.contents-area, .contents-area');
  return { ok: r.ok, title: th('제목'), cat: th('분류'), files, body: body ? body.innerText || body.textContent : '' };
}"""


def _load_done():
    try:
        return set(json.loads(DONE.read_text(encoding="utf-8")))
    except Exception:
        return set()


def _save_done(done):
    OUT.mkdir(exist_ok=True)
    DONE.write_text(json.dumps(sorted(done), ensure_ascii=False), encoding="utf-8")


def month_of(title, posted):
    """제목의 '2026. 12월' / '2026년 11월' / '12월' → 'YYYY-MM' (없으면 작성월)"""
    t = title or ""
    m = re.search(r"(20\d{2})\s*[.년\-/]\s*(\d{1,2})\s*월", t)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}"
    y = int((posted or "")[:4] or datetime.date.today().year)
    m = re.search(r"(\d{1,2})\s*월", t)
    if m and 1 <= int(m.group(1)) <= 12:
        mon = int(m.group(1))
        pm = int((posted or "0000-00")[5:7] or 0)
        if pm == 12 and mon == 1:
            y += 1                      # 12월에 올린 '1월 시상안'
        return f"{y}-{mon:02d}"
    return (posted or "")[:7]


def wanted_months(today=None):
    """지난달·이번 달·다음 달 시상안만 (처음 돌릴 때 옛 글 수백 개를 받지 않게)"""
    d = today or datetime.date.today()
    ym = lambda y, m: f"{y + (m - 1) // 12}-{(m - 1) % 12 + 1:02d}"
    return {ym(d.year, d.month - 1), ym(d.year, d.month), ym(d.year, d.month + 1)}


def _qs(href, k):
    try:
        return (parse_qs(urlparse(href).query).get(k) or [""])[0]
    except Exception:
        return ""


def _kst_iso(s):
    """에즈 시각(한국) 'YYYY-MM-DD HH:MM[:SS]' → ISO(+09:00)"""
    if not s:
        return None
    s = s.strip()
    if len(s) == 10:
        s += " 00:00:00"
    elif len(s) == 16:
        s += ":00"
    return s.replace(" ", "T") + "+09:00"


def pdf_pages(path):
    try:
        import pdfplumber
        with pdfplumber.open(str(path)) as pdf:
            return max(1, len(pdf.pages))
    except Exception:
        try:
            return max(1, len(re.findall(rb"/Type\s*/Page[^s]", Path(path).read_bytes())))
        except Exception:
            return 1


def xlsx_text(path, limit=60000):
    """엑셀 시책표 → 글자 (Claude 는 엑셀을 직접 못 읽어서 표를 글자로 같이 보냄)"""
    try:
        import openpyxl
        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        out = []
        for ws in wb.worksheets:
            out.append(f"[시트: {ws.title}]")
            for row in ws.iter_rows(values_only=True):
                cells = ["" if v is None else str(v).strip() for v in row]
                if any(cells):
                    out.append("\t".join(cells).rstrip())
                if sum(len(x) for x in out) > limit:
                    break
        return "\n".join(out)[:limit]
    except Exception as e:
        return f"(엑셀을 글자로 바꾸지 못함: {str(e)[:80]})"


# ---------------------------------------------------------------- 앱 쪽 (powerfc_sync 의 로그인 토큰 사용)
def _upload_obj(P, token, path, data, mime):
    c = P.cfg()
    url = c["url"].rstrip("/") + "/storage/v1/object/ez-docs/" + quote(path)
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "apikey": c["key"], "Authorization": "Bearer " + token, "Content-Type": mime or "application/octet-stream",
        "x-upsert": "true", "cache-control": "3600"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            r.read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"원본 올리기 실패 {e.code} {e.read().decode('utf-8', 'replace')[:200]}")


def _fn(P, token, body, timeout=420):
    c = P.cfg()
    req = urllib.request.Request(c["url"].rstrip("/") + "/functions/v1/daily-notify",
                                 data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
                                 headers={"apikey": c["key"], "Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            t = r.read().decode("utf-8")
            return json.loads(t) if t.strip() else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"서버 함수 {e.code} {e.read().decode('utf-8', 'replace')[:200]}")


def parse_doc(P, token, doc_id, pages, say):
    """문서 하나를 CHUNK 쪽씩 서버 함수로 읽기. 마지막 조각에서 상태가 '자동 등록'으로 바뀜."""
    pages = max(1, int(pages or 1))
    r = {}
    for start in range(1, pages + 1, CHUNK):
        end = min(pages, start + CHUNK - 1)
        r = _fn(P, token, {"action": "incentive_parse", "doc_id": doc_id, "from_page": start, "to_page": end, "pages": pages})
        if pages > CHUNK:
            say(f"      {start}~{end}/{pages}쪽 → {r.get('chunk_items', 0)}개")
    return r


def parse_pending(P, token, say, ids=None, limit=8):
    """아직 안 읽은 시책표를 서버 함수로 읽기 (실패한 건 다음 동기화 때 처음부터 다시)"""
    if ids is None:
        rows = P.http("GET", "/rest/v1/ez_incentive_docs?status=eq.new&select=id,pages&order=file_at.asc&limit=" + str(limit), None, token) or []
    else:
        rows = ids
    got = 0
    for d in rows[:limit]:
        try:
            r = parse_doc(P, token, d["id"], d.get("pages"), say)
            got += int(r.get("items") or 0)
            say(f"   읽음: {r.get('file', '')[:40]} → 시책 {r.get('items', 0)}개{' · ' + r['note'][:80] if r.get('note') else ''}")
        except Exception as e:
            say(f"   ⚠️ 시책표 읽기 실패(다음 동기화 때 다시): {str(e)[:150]}")
    return got


# ---------------------------------------------------------------- 에즈 쪽
def collect(ctx, say=print, log=None, force=False):
    """az.py 동기화 중에 호출. ctx = 로그인된 에즈 크롬 컨텍스트. 실패해도 동기화는 계속."""
    log = log or (lambda m: None)
    if os.environ.get("AZ_SICHAEK", "").lower() == "off":
        return 0
    if not force and LAST.exists() and time.time() - LAST.stat().st_mtime < EVERY_MIN * 60:
        return 0
    import powerfc_sync as P
    done = _load_done()
    months = wanted_months()
    page = ctx.new_page()
    new_rows, posts_seen = [], 0
    try:
        page.goto(BOARD, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(1500)
        if "/login" in page.url:
            say("   (시책표: 에즈 로그인이 필요해서 건너뜀)"); return 0
        posts = page.evaluate(JS_LIST)
        posts = [p for p in posts if KEYWORDS.search(p["title"]) and month_of(p["title"], p["date"]) in months]
        FILES.mkdir(parents=True, exist_ok=True)
        for p in posts:
            href = p["href"]
            v = page.evaluate(JS_VIEW, href)
            posts_seen += 1
            if not v.get("ok"):
                continue
            buid = _qs(href, "buid") or hashlib.md5(href.encode()).hexdigest()[:10]
            title = v.get("title") or p["title"]
            mon = month_of(title, p["date"])
            for f in v.get("files") or []:
                fuid = _qs(f["href"], "fuid") or hashlib.md5((f["name"] + f["at"]).encode()).hexdigest()[:10]
                key = f"{buid}:{fuid}"
                if key in done:
                    continue
                url = f["href"] if f["href"].startswith("http") else BASE + f["href"]
                resp = ctx.request.get(url, timeout=120000)
                if not resp.ok:
                    say(f"   ⚠️ 첨부 받기 실패 {resp.status}: {f['name'][:40]}"); continue
                data = resp.body()
                ext = Path(f["name"]).suffix.lower()
                if data[:4] == b"%PDF":
                    ext = ".pdf"
                local = FILES / f"{buid}_{fuid}{ext}"
                local.write_bytes(data)
                new_rows.append({"key": key, "cat": v.get("cat") or p["cat"], "title": title, "posted": p["date"],
                                 "name": f["name"], "at": f["at"], "month": mon, "ext": ext, "local": local,
                                 "body": (v.get("body") or "").strip()[:6000]})
        LAST.parent.mkdir(exist_ok=True); LAST.write_text(datetime.datetime.now().isoformat())
    finally:
        try:
            page.close()
        except Exception:
            pass

    if not new_rows:
        log(f"시책표: 새 첨부 없음 (글 {posts_seen}개 확인)")
        try:   # 지난번에 읽기 실패한 것이 있으면 다시
            token = P.quiet_token()
            if token:
                parse_pending(P, token, say, limit=4)
        except Exception:
            pass
        return 0

    say(f"📑 에즈 시책표 새 첨부 {len(new_rows)}개 → 앱에 올려요")
    token = P.login()
    ids, up = [], 0
    for r in new_rows:
        data = r["local"].read_bytes()
        mime = MIME.get(r["ext"], "application/octet-stream")
        body = r["body"]
        if r["ext"] in (".xlsx", ".xlsm"):
            body = (body + "\n\n[엑셀 내용]\n" + xlsx_text(r["local"])).strip()
        pages = pdf_pages(r["local"]) if r["ext"] == ".pdf" else 1
        status = "new" if (r["ext"] in (".pdf", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".xlsx", ".xlsm") and len(data) <= MAX_FILE) else "manual"
        path = f"{r['month'] or 'etc'}/{r['key'].replace(':', '_')}{r['ext']}"
        try:
            if len(data) <= MAX_FILE:
                _upload_obj(P, token, path, data, mime)
            row = {"ez_key": r["key"], "category": r["cat"][:20], "post_title": r["title"][:200], "posted_at": _kst_iso(r["posted"]),
                   "file_name": r["name"][:200], "file_at": _kst_iso(r["at"]) or _kst_iso(r["posted"]), "month": r["month"],
                   "storage_path": path if len(data) <= MAX_FILE else None, "mime": mime, "size": len(data), "pages": pages, "body": body[:60000],
                   "status": status, "note": "" if status == "new" else "자동으로 못 읽는 형식 — 원본 보고 직접 등록"}
            res = P.http("POST", "/rest/v1/ez_incentive_docs?on_conflict=ez_key", row, token,
                         extra={"Prefer": "resolution=merge-duplicates,return=representation"}) or []
            if res and status == "new":
                ids.append({"id": res[0]["id"], "pages": pages})
            done.add(r["key"]); up += 1
            say(f"   올림: [{r['cat']}] {r['name'][:50]}")
        except Exception as e:
            say(f"   ⚠️ 올리기 실패(다음 동기화 때 다시): {r['name'][:40]} — {str(e)[:120]}")
    _save_done(done)
    items = parse_pending(P, token, say, ids=ids, limit=len(ids)) if ids else 0
    try:
        _fn(P, token, {"action": "incentive_notify", "files": up, "items": items,
                       "titles": sorted({r["title"] for r in new_rows})[:5]}, timeout=60)
    except Exception as e:
        log(f"시책표 알림 실패: {str(e)[:120]}")
    log(f"시책표: 새 첨부 {up}개 올림 · 자동 등록 {items}개")
    return up


def cmd_run(force=True):
    """python az.py 시책 — 지금 바로 시책표만 확인 (에즈 크롬이 로그인돼 있어야 함)"""
    import az
    if not az.port_open():
        print("에즈 크롬이 꺼져 있어요. '5_에즈로그인' 먼저 실행해 주세요."); return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, ctx, page = az.attach(pw)
        if not az.ensure_login(page):
            return
        n = collect(ctx, az.say, az.log, force=force)
        print("✅ 끝났어요." if n else "새 시책표가 없어요.")
