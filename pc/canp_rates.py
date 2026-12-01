# -*- coding: utf-8 -*-
"""AZ 상품환산율표(PDF) → 파워지점 앱, 그리고 CANP 자동계산 (총무 PC 전용).

사용: 환산율올리기.bat 에 환산율표 PDF 를 끌어다 놓기 (여러 개 한 번에 가능)
  - 적용월은 파일 이름의 날짜(예: ..._20261124_...) 에서 읽음. 없으면 물어봄.
  - 표를 올린 뒤, 에즈 CANP 가 없는 생보 계약(환산율표 계산분 포함)을 전부 다시 계산.
  - 에즈 CANP 가 있는 계약, 총무가 앱에서 직접 고친 계약은 건드리지 않음.

매칭 규칙 (에즈 상품명 ↔ 표 상품명)
  - 같은 보험사 안에서, 앞뒤 (무)·무배당·버전코드(2501)·'최초' 등을 빼고 비교. 서로 포함되면 강하게, 아니면 글자 유사도.
  - 이름에 나온 갱신/간편/일반/체증/평준/미지급 같은 말이 종형·구분과 겹치는 줄을 우선.
  - 에즈 데이터에는 납입기간이 없음 → 이름에 '_20년_' 같은 게 있으면 그 납기, 없으면 종신 10년납 · 그 외 20년납 기준.
    (2026년 에즈 CANP 있는 계약으로 맞춰 보니 약 73% 일치 → 나머지는 앱 'CANP' 탭에서 납기를 골라 주세요)
  - 계약월 이하 가장 최근 표 (계약월보다 이른 표가 없으면 가장 이른 표)
"""
import datetime, re, sys, json, difflib, collections
from pathlib import Path

# ---------------------------------------------------------------- PDF 읽기
def _clean(s):
    return re.sub(r"\s*\n\s*", " ", (s or "")).strip()


def parse_pdf(path, month):
    import pdfplumber
    out = []
    with pdfplumber.open(str(path)) as pdf:
        for p in pdf.pages:
            txt = p.extract_text() or ""
            m = re.search(r"\[\s*([^\]]+?)\s*\]", txt)
            ins = m.group(1).strip() if m and "자료제공" not in m.group(1) else ""
            for t in p.extract_tables():
                if not t:
                    continue
                H = [_clean(h).replace(" ", "") for h in t[0]]
                ci = lambda n: next((i for i, h in enumerate(H) if h == n), None)
                cN, cR = ci("상품명"), ci("환산율")
                cP = next((i for i, h in enumerate(H) if h.startswith("납입기간") or h == "납기"), None)
                if cN is None or cR is None or "특약명" in H:
                    continue
                # 상품명·납입기간·환산율·비고·상품군 말고 나머지 칸(종형·구분·가입금액·세부구분 등)은 '종형/구분'으로 묶음
                cV = [i for i, h in enumerate(H) if i not in (cN, cR, cP) and h and h not in ("상품군", "보종", "비고", "상품코드")]
                last = [None] * len(H)
                for r in t[1:]:
                    r = list(r) + [None] * (len(H) - len(r))
                    r = [r[i] if r[i] is not None else last[i] for i in range(len(H))]   # 합쳐진 칸은 위 값
                    last = r
                    name = _clean(r[cN]); raw = _clean(r[cR]).replace(",", "")
                    mm = re.match(r"^([\d.]+)\s*%?$", raw)
                    if not name or not mm:
                        continue
                    out.append(dict(insurer=ins, name=name, variant=" ".join(_clean(r[i]) for i in cV if _clean(r[i])),
                                    period=_clean(r[cP]) if cP is not None else "", rate=float(mm.group(1)), effective_month=month))
    uniq = {}
    for r in out:   # 같은 줄이 두 번 나오면 마지막 값
        uniq[(r["insurer"], r["name"], r["variant"], r["period"], r["effective_month"])] = r
    return list(uniq.values())


def month_of(path):
    m = re.search(r"(20\d\d)[.\-_]?(\d\d)[.\-_]?\d\d", Path(path).name)
    return f"{m.group(1)}-{m.group(2)}" if m else None


# ---------------------------------------------------------------- 매칭
def _nins(s):
    return re.sub(r"\s|생명|라이프|보험|주식회사|\(주\)", "", s or "").lower()


def _core(s):
    s = re.sub(r"\s", "", (s or "").lower())
    for t in ["atoz", "(az금융ga전용)", "az금융ga전용", "(무배당)", "무배당", "(무)", "무)", "(무", "최초계약", "최초", "_w", "_s"]:
        s = s.replace(t, "")
    return s


def _base(s):   # 괄호 안·버전코드·밑줄 뒤 빼고 상품 이름 줄기만
    s = _core(s)
    while re.search(r"\([^()]*\)", s):
        s = re.sub(r"\([^()]*\)", "", s)   # 괄호 안 (겹괄호 포함) 빼기
    s = re.sub(r"_.*$", "", s); s = re.sub(r"\d{4}$", "", s)
    return re.sub(r"[^\w가-힣]", "", s)


TOK = ["갱신", "비갱신", "간편", "일반", "체증", "평준", "미지급", "일부지급", "표준", "기본", "저해지", "종신", "보증", "미보증",
       "3.10.5", "355", "335", "325", "고당", "납입면제", "유니버셜"]


def _toks(s):
    s = re.sub(r"\s", "", (s or "").lower())
    return {t for t in TOK if t in s}


def _years(p):
    m = re.search(r"(\d+)\s*년", p or "")
    return int(m.group(1)) if m else None


def _hint_years(name):
    m = re.search(r"[_\s](\d{1,2})년(납)?(?:[_\s]|$)", name or "")
    return int(m.group(1)) if m else None


class Matcher:
    def __init__(self, rates):
        self.by = collections.defaultdict(list)
        for r in rates:
            self.by[r["effective_month"]].append(r)
        self.months = sorted(self.by)

    def pick_month(self, m):
        el = [x for x in self.months if x <= m]
        return el[-1] if el else self.months[0]

    def match(self, insurer, product, month):
        """→ (환산율, 메모) 또는 None"""
        if not self.months or not product:
            return None
        em = self.pick_month(month or self.months[-1])
        ni = _nins(insurer)
        rows = [r for r in self.by[em] if _nins(r["insurer"]) and ni and (_nins(r["insurer"]) in ni or ni in _nins(r["insurer"]))]
        if not rows:
            return None
        b = _base(product); nt = _toks(product)
        scored = []
        for r in rows:
            rb = _base(r["name"])
            if not rb or not b:
                continue
            if rb == b:
                sc = 1.0
            elif rb in b or b in rb:
                sc = 0.9 * min(len(rb), len(b)) / max(len(rb), len(b)) + 0.05
            else:
                sc = difflib.SequenceMatcher(None, rb, b).ratio() * 0.85
            sc += 0.04 * len(_toks(r["name"]) & nt) - 0.04 * len(_toks(r["name"]) - nt)
            scored.append((sc, r))
        if not scored:
            return None
        scored.sort(key=lambda x: -x[0])
        top = scored[0][0]
        if top < 0.7:
            return None
        cand = [r for s, r in scored if s >= top - 1e-9]
        vs = lambda r: len(_toks(r["variant"]) & nt) * 2 - len(_toks(r["variant"]) - nt) * 0.5
        mv = max(vs(r) for r in cand); cand = [r for r in cand if vs(r) == mv]
        hy = _hint_years(product); dy = 10 if "종신" in product else 20
        def py(r):
            y = _years(r["period"])
            if y is None:
                return -50
            if hy is not None:
                return -abs(y - hy) - (0.5 if y > hy else 0)
            return -abs(y - dy)
        cand.sort(key=lambda r: -py(r))
        c = cand[0]
        guess = "" if hy is not None else " (납기 추정)"
        note = f"{c['name']} · {c['variant'] or '-'} · {c['period'] or '-'} · {c['rate']:g}% · {em}표{guess}"
        return float(c["rate"]), note


# ---------------------------------------------------------------- 앱 서버
def load_rates(http, token):
    out, off = [], 0
    while True:
        part = http("GET", f"/rest/v1/canp_rates?select=insurer,name,variant,period,rate,effective_month&order=id&offset={off}&limit=1000", None, token) or []
        out += part
        if len(part) < 1000:
            return out
        off += 1000


def recompute(http, token, matcher, say=print):
    """에즈 CANP 없는 생보 계약(none·rate)을 전부 다시 계산해서 반영"""
    pol, off = [], 0
    while True:
        part = http("GET", "/rest/v1/policies?select=id,insurer,product,premium,contract_date,canp_source&kind=eq.life&premium=gt.0"
                           f"&or=(canp_source.is.null,canp_source.in.(none,rate))&order=id&offset={off}&limit=1000", None, token) or []
        pol += part
        if len(part) < 1000:
            break
        off += 1000
    rows, miss = [], 0
    for p in pol:
        m = matcher.match(p["insurer"], p["product"], (p["contract_date"] or "")[:7])
        if not m:
            miss += 1; continue
        rows.append({"id": p["id"], "canp": round(p["premium"] * m[0] / 100), "note": m[1]})
    n = 0
    for i in range(0, len(rows), 500):
        n += http("POST", "/rest/v1/rpc/apply_canp_batch", {"p_rows": rows[i:i + 500]}, token) or 0
    say(f"✅ CANP 다시 계산: {n}건 반영 · 표에서 상품을 못 찾은 계약 {miss}건 (앱 'CANP' 탭 → '표에 없음'에서 직접 넣을 수 있어요)")
    return n, miss


def upload(paths, ask=True):
    """ask=False: 파일 이름에 날짜가 없으면 이번 달 표로 봄 (환산율표는 보통 그달 5~10일에 나옴)"""
    import powerfc_sync as P
    token = P.login()
    total = 0
    for f in paths:
        mon = month_of(f)
        if not mon:
            mon = input(f"  {Path(f).name} 의 적용월 (예: 2026-11): ").strip() if ask else datetime.date.today().strftime("%Y-%m")
        P.say(f"📄 {Path(f).name} → {mon} 표 읽는 중…")
        rows = parse_pdf(f, mon)
        if not rows:
            P.say("   ⚠️ 표를 못 읽었어요 (AZ 상품환산율표 PDF 가 맞는지 확인)"); continue
        for i in range(0, len(rows), 500):
            P.http("POST", "/rest/v1/canp_rates?on_conflict=insurer,name,variant,period,effective_month", rows[i:i + 500], token,
                   extra={"Prefer": "resolution=merge-duplicates,return=minimal"})
        P.say(f"   {len(rows)}줄 · 보험사 {len({r['insurer'] for r in rows})}곳 저장")
        total += len(rows)
    if total:
        recompute(P.http, token, Matcher(load_rates(P.http, token)), P.say)
    return total


RATES_DIR = Path(__file__).resolve().parent / "환산율표"


def pending_pdfs(done):
    """'환산율표' 폴더에 새로 넣은 PDF (이미 올린 건 이름·크기로 건너뜀)"""
    if not RATES_DIR.exists():
        RATES_DIR.mkdir(exist_ok=True)
        return []
    out = []
    for f in sorted(RATES_DIR.glob("*.pdf")) + sorted(RATES_DIR.glob("*.PDF")):
        key = f"{f.name}|{f.stat().st_size}"
        if key not in done:
            out.append((f, key))
    return out


def auto_upload(out_dir, say=print):
    """동기화 때 자동으로: '환산율표' 폴더의 새 PDF 를 올리고 CANP 다시 계산"""
    import json
    mark = Path(out_dir) / "rates_done.json"
    done = set(json.loads(mark.read_text(encoding="utf-8"))) if mark.exists() else set()
    new = pending_pdfs(done)
    if not new:
        return 0
    say(f"📄 '환산율표' 폴더에 새 PDF {len(new)}개 → 앱에 올려요")
    n = upload([str(f) for f, _ in new], ask=False)
    if n:
        done |= {k for _, k in new}
        Path(out_dir).mkdir(exist_ok=True)
        mark.write_text(json.dumps(sorted(done), ensure_ascii=False), encoding="utf-8")
    return n


if __name__ == "__main__":
    files = [a for a in sys.argv[1:] if a.lower().endswith(".pdf")]
    if not files:   # 끌어다 놓지 않고 그냥 실행 → '환산율표' 폴더의 새 PDF
        try:
            n = auto_upload(Path(__file__).resolve().parent / "out")
            print("✅ 끝났어요." if n else "'환산율표' 폴더에 새 PDF 가 없어요. PDF 를 그 폴더에 넣거나 이 아이콘 위로 끌어다 놓으세요.")
        except Exception as e:
            print("❌ 실패:", e)
        input("\n엔터를 누르면 닫혀요.")
        sys.exit(0)
    try:
        upload(files)
    except Exception as e:
        print("❌ 실패:", e)
    input("\n엔터를 누르면 닫혀요.")
