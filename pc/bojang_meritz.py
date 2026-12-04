# -*- coding: utf-8 -*-
"""메리츠 보장분석 → 앱용 계약 요약 (읽기만, 2026-12-03 서정원 PC 실측 그대로).

read(q) 하나:  q = {"name": 고객 이름, "birth": "YYMMDD", "fcCode", "fcName"}
  → ("done", {"고객": {name, birth, gender}, "계약": [...], "동의만료": "YYYY-MM-DD"})
  → ("no_consent", "동의 없음")
  → ("fail", "짧은 까닭")   (까닭에 고객 정보 넣지 않음)
순서: MatrixBrowser(CDP 9223) → 열린 보장분석 창 닫기(이미 열려 있으면 진입이 403으로 막힘) → 영업지원 > 보장분석 새로 열기
  → 이름 검색 → 이름+생년월일로 한 줄 고르기 → '보장분석' 아이콘 → 가입현황 → $rootScope.global 담보 읽기 → 분류
  → 성공·실패 모두 보장분석 창 닫기. 고객 정보는 메모리에서만 (디스크에 안 씀). 저장·출력·문자 단추는 누르지 않음.
  python bojang_meritz.py --selftest : 분류 규칙만 가짜 데이터로 시험 (메리츠 접속 없음)
"""
import datetime, json, os, re, sys, time, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
SA = "FNGSASD0001"
MENU = "[id$='wfmLeft_strJobSupt15']"          # 왼쪽 메뉴 '보장분석'
GNB = "#mf_pfm_header_gen_gnb_6_anc_gnb"       # 상단 '영업지원'


def _mz_dir():
    for c in (os.environ.get("POWERFC_MZ_DIR", ""), HERE, HERE / "ezmeritz", Path.home() / "Desktop" / "에즈메리츠",
              Path(r"C:\PowerFC\ezmeritz")):
        if c and (Path(c) / "mz_common.py").exists():
            return Path(c)
    raise RuntimeError("메리츠 자동화 폴더 없음")


# ── 1. 메리츠에서 읽기 ──
def _targets(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as r:
        return [t for t in json.loads(r.read()) if t.get("type") == "page"]


def _close_sa(browser):
    for c in browser.contexts:
        for p in c.pages:
            if SA in p.url:
                try:
                    p.close()
                except Exception:
                    pass


def _wait(fn, sec, step=0.5):
    t = time.time()
    while time.time() - t < sec:
        try:
            v = fn()
        except Exception:
            v = None
        if v:
            return v
        time.sleep(step)
    return None


RAW_JS = """() => {
  const r = angular.element(document.body).injector().get('$rootScope');
  const s = [...document.querySelectorAll('.ng-scope')].map(e => angular.element(e).scope()).find(s => s && s.gurtAnlyCtrInfCoVoLstSort);
  if (!s || !r.global || !r.global.gurtAnlyFamtCovInfCoVoLst) return null;
  const clean = v => JSON.parse(JSON.stringify(v, (k, x) => k.startsWith('$$') ? undefined : x));
  return clean({ctr: s.gurtAnlyCtrInfCoVoLstSort, famt: r.global.gurtAnlyFamtCovInfCoVoLst, pmmi: r.global.gurtAnlyPmmiCovInfCoVoLst || []});
}"""


SRCH_JS = """() => { try {
  if (typeof angular === 'undefined') return 'angular 없음';
  const sc=[...document.querySelectorAll('.ng-scope')].map(e=>angular.element(e).scope());
  // 배열을 가진 스코프를 먼저 (상속된 다른 값 잡지 않게)
  const s=sc.find(s=>s&&Array.isArray(s.cusSrchRslInfCoVoLst)) || sc.find(s=>s&&s.cusSrchRslInfCoVoLst);
  if (!s) return [];
  // 검색 결과 모양이 경우마다 다름: 배열 / 객체 하나 / 배열을 품은 객체 / 번호 키 객체 / 빈 값
  let v = s.cusSrchRslInfCoVoLst, list = null;
  if (Array.isArray(v)) list = v;
  else if (v && typeof v === 'object') {
    if (!Object.keys(v).length) list = [];   // 빈 상자 = 검색 결과 0명 (공용코드 동의 없음)
    else if ('cusNm' in v) list = [v];
    else {
      const inner = Object.values(v).find(x => Array.isArray(x));
      if (inner) list = inner;
      else { const vals = Object.values(v).filter(x => x && typeof x === 'object' && 'cusNm' in x); if (vals.length) list = vals; }
    }
  } else if (!v) list = [];
  if (!list) return '모르는 형태: ' + (typeof v) + ' ' + (v && typeof v === 'object' ? Object.keys(v).slice(0, 8).join(',') : String(v).length);
  return JSON.parse(JSON.stringify(list.map(c => ({n:c.cusNm, b:c.bdt, g:c.gndrCd, e:c.agrEdDt}))));
} catch (e) { return String(e && e.name || 'err') + ': ' + String(e && e.message || '').slice(0, 60); } }"""

def fetch(name, birth):
    """보장분석에서 원본(고객 1명) 읽기 → ('done', raw) / ('no_consent', ..) / ('fail', ..)"""
    sys.path.insert(0, str(_mz_dir()))
    from playwright.sync_api import sync_playwright
    from mz_common import port_open, MATRIX_PORT
    if not port_open(MATRIX_PORT):
        return "fail", "메리츠 로그인 끊김"
    with sync_playwright() as pw:
        url = f"http://127.0.0.1:{MATRIX_PORT}"
        T = [("시작", time.time())]
        b = pw.chromium.connect_over_cdp(url)
        try:
            _close_sa(b)
            main = next((p for c in b.contexts for p in c.pages if "MefSales" in p.url), None)
            if not main:
                return "fail", "메리츠 영업포탈 화면 없음"
            menu = main.locator(MENU).first
            if not menu.is_visible():
                main.locator(GNB).click()
                time.sleep(2)
            menu.click()
            if not _wait(lambda: any(SA in t["url"] for t in _targets(MATRIX_PORT)), 60, 1):
                return "fail", "보장분석 창이 안 열림"
            b.close()
            b = pw.chromium.connect_over_cdp(url)   # 새 창은 다시 붙어야 보임
            p = next(p for c in b.contexts for p in c.pages if SA in p.url)
            box = p.locator("#searchCustomer:visible").first
            box.wait_for(timeout=30000)
            box.fill(name)
            alerts = []
            p.on("dialog", lambda d: (alerts.append(d.message[:60]), d.accept()))
            T.append(("창 열기", time.time()))
            p.locator("a[ng-click='srchSlzCusLstNm()']:visible").first.click()
            time.sleep(1)
            # 검색 결과에 그 이름이 보이면 바로 다음으로. 안 보이면 화면이 다시 그려지는 동안 최대 8초 더 본다
            # (검색 전 목록이 잠깐 남아 있을 수 있어 이름이 맞을 때만 일찍 끝냄).
            rows, err, last, t0 = None, "", None, time.time()
            key = re.sub(r"\s", "", name)
            while time.time() - t0 < 8:
                try:
                    v = p.evaluate(SRCH_JS)
                except Exception as e:
                    err, v = str(e).splitlines()[0][:80], None
                if isinstance(v, str):         # 화면 쪽 오류 문구 (고객 정보 없음)
                    err, v = v[:80], None
                if isinstance(v, list):
                    last = v
                    if any(re.sub(r"\s", "", r["n"] or "") == key for r in v):
                        break
                time.sleep(0.5)
            rows = last
            T.append(("고객 검색", time.time()))
            if rows is None:
                why = f"고객 목록 못 읽음({err or '?'})"
                if alerts:
                    why += " 알림: " + alerts[-1].replace(name, "○○")   # 고객 이름은 빼고
                return "fail", why[:150]
            want = re.sub(r"\D", "", birth)[-6:]
            hit = [i for i, r in enumerate(rows) if re.sub(r"\s", "", r["n"] or "") == re.sub(r"\s", "", name)]
            if not hit:
                return "no_consent", "동의 없음"
            hit = [i for i in hit if re.sub(r"\D", "", rows[i]["b"] or "")[-6:] == want]
            if len(hit) != 1:
                return ("no_consent", "동의 없음") if not hit else ("fail", "같은 고객 여러 명")
            i = hit[0]
            p.locator("div.tr a.btn_circle.analysis").nth(i).click()
            if not _wait(lambda: not p.locator("div.tr a.link:visible").count(), 30, 1):
                return "fail", "보장분석 진입 실패"
            sub = p.locator("a[ng-click=\"subPageMove('02')\"]:visible").first
            sub.wait_for(timeout=15000)
            time.sleep(0.5)
            sub.click()
            raw = _wait(lambda: p.evaluate(RAW_JS), 40, 0.5)
            if not raw:
                return "fail", "가입현황 읽기 실패"
            # 늦게 들어오는 담보까지: 담보 수가 1초 간격으로 두 번 같으면 끝 (최대 4초)
            size = lambda r: (len(r["ctr"]), len(r["famt"]), len(r["pmmi"]))
            for _ in range(4):
                time.sleep(1)
                nxt = p.evaluate(RAW_JS) or raw
                if size(nxt) == size(raw):
                    raw = nxt
                    break
                raw = nxt
            T.append(("가입현황 읽기", time.time()))
            print("보장분석 시간: " + ", ".join(f"{k} {b - a:.1f}초" for (_, a), (k, b) in zip(T, T[1:])), flush=True)
            raw["cus"] = rows[i]
            return "done", raw
        finally:
            try:
                _close_sa(b)
            except Exception:
                pass


# ── 2. 분류 (2026-12-03 서정원 확정 규칙) ──
man = lambda k: str(round(k / 10)) if k else ""          # sbcAmt 천원 → 만원 문자열
_dt = lambda s: (lambda n: f"{n[:4]}.{n[4:6]}.{n[6:8]}" if len(n) >= 8 else "")(re.sub(r"\D", "", s or ""))
PRODUCT = (("실손", "실손"), ("종신", "종신"), ("운전자", "운전자"), ("치아", "치아"), ("어린이", "어린이"), ("암", "암"), ("상해", "상해"),
           ("간병", "간병"), ("사망", "정기"), ("건강", "건강"), ("종합", "종합"), ("통합", "종합"), ("올인원", "종합"))


def silbi_gen(start):
    for lim, g in (("20091001", "1세대"), ("20170401", "2세대"), ("20210701", "3세대"), ("20260506", "4세대")):
        if start < lim:
            return g
    return "5세대"


def num(v):
    """메리츠 금액 칸 → 정수. '1,000' · '12.5' · None · '' 모두 받음 (2026-12-04: 모양이 다른 값 하나로 전체가 실패하던 것 막기)"""
    t = re.sub(r"[^\d.\-]", "", str(v if v is not None else ""))
    try:
        return int(float(t)) if t not in ("", ".", "-") else 0
    except ValueError:
        return 0


def _s(v):
    return "" if v is None else str(v)


def _paid_up(start, years, today):
    """납입 끝났는지. 2월 29일 가입 같은 날짜도 안전하게"""
    d = re.sub(r"\D", "", start or "")
    if not years or len(d) < 8:
        return False
    y, m, dd = int(d[:4]) + years, int(d[4:6]) or 1, int(d[6:8]) or 1
    for back in range(4):
        try:
            return today >= datetime.date(y, m, dd - back)
        except ValueError:
            continue
    return False


def _ok(x):
    return (x.get("kcisFamtCovStatNm") or x.get("covStatNm") or "").startswith("정상")


def classify(raw, today):
    covs = [dict(x, sbcAmt=num(x.get("sbcAmt")), covNm=_s(x.get("covNm")), gurtDivCd=_s(x.get("gurtDivCd")), polNo=_s(x.get("polNo")),
                 insBgnDt=_s(x.get("insBgnDt"))) for x in (raw.get("famt") or []) + (raw.get("pmmi") or []) if _ok(x)]
    out = []
    for c in raw.get("ctr") or []:
        if c.get("maCtrStatNm") != "정상":
            continue
        c = dict(c, otsdInscoCd=_s(c.get("otsdInscoCd")), polNo=_s(c.get("polNo")), insBgnDt=_s(c.get("insBgnDt")), pdNm=_s(c.get("pdNm")))
        life = c["otsdInscoCd"].startswith("L")
        mine = [x for x in covs if x["polNo"] == c["polNo"] and x["insBgnDt"] == c["insBgnDt"]]
        amt = lambda code: sum(x["sbcAmt"] for x in mine if x["gurtDivCd"] == code)
        note, cov = [], {}
        if life:   # 일반사망·수술·입원은 생보만, 질병/재해 중 작은 값
            dis, acc = amt("A09"), amt("A03")
            cov["death"] = man(min(dis, acc)) if dis and acc else ""
            if acc > dis:
                note.append(f"재해사망 {man(acc)}만" + (f"(질병사망 {man(dis)}만)" if dis else "(질병사망 없음)"))
            s1, s5 = amt("C07"), amt("C06")
            if s1 or s5:
                cov["surg"] = {"a": "", "b": man(max(s1, s5))}
                note.append(f"종수술 등록금액 질병 {man(s1)}만·재해 {man(s5)}만(1종/5종 구분 정보 없음 → b에 큰 값)")
            hd, ha = amt("D03"), amt("D01")
            cov["hosp"] = man(min(hd, ha)) if hd and ha else ""
            if ha > hd:
                note.append(f"재해입원 {man(ha)}만")
        cov["cancer"] = man(amt("B01"))   # 생활자금 담보(B01)도 포함
        if any(x["gurtDivCd"] == "B01" and ("생활자금" in x["covNm"] or "생활비" in x["covNm"]) for x in mine):
            note.append("생활자금 포함")
        cov["cancerSurg"] = {"a": man(amt("C01")), "b": man(sum(x["sbcAmt"] for x in mine if x["gurtDivCd"] == "B17" and "표적" in x["covNm"]))}
        pick = lambda w: max([x["sbcAmt"] for x in mine if not x["gurtDivCd"] and "암" in x["covNm"] and w in x["covNm"]
                              and "요양병원암" not in x["covNm"] and not any(k in x["covNm"] for k in ("상급종합", "대형병원"))] or [0])
        ch, co = pick("입원"), pick("통원")
        cov["cancerHosp"] = {"a": man(ch), "b": man(co)}
        if ch:
            note.append("암입원은 4일 이상 일당이 섞일 수 있음(메리츠 기준)")
        for x in mine:   # 미분류 진단 담보
            if x.get("nwFamtCovDivCd") == "A9999" and "진단" in x["covNm"]:
                note.append(f"{x['covNm']} {x['sbcAmt'] // 10:,}만 별도(지급 방식 확인 필요)")
        cov["brain"], cov["heart"] = man(amt("B07")), man(amt("B09"))
        if any(x["gurtDivCd"] in ("F01", "F02", "F03", "F04") for x in mine):
            cov["silbi"] = {"a": silbi_gen(c["insBgnDt"])}
        drv = [(k, n) for k, n in (("E05", "처리지원금"), ("E07", "변호사"), ("E06", "벌금")) if amt(k)]
        if drv:
            cov["driver"] = {"a": " · ".join(f"{n} {man(amt(k))}만" for k, n in drv)}
        cov = {k: v for k, v in cov.items() if v and v != {"a": "", "b": ""}}
        if not num(c.get("pyPrem")):
            note.append("보험료 0원으로 조회됨(다른 계약에 포함됐을 수 있음)")
        paid, start = num(c.get("pyPrd")), c["insBgnDt"]
        out.append({
            "ins": c.get("otsdInscoNm") or c["otsdInscoCd"], "kind": "life" if life else "damage",
            "product": next((v for k, v in PRODUCT if k in c["pdNm"]), "기타"), "full": c["pdNm"],
            "start": _dt(start), "end": "" if _s(c.get("insEdDt")).startswith("9999") else _dt(_s(c.get("insEdDt"))),
            "renew": "갱신" in c["pdNm"] or sum("갱신" in x["covNm"] for x in mine) > len(mine) / 2,
            "paidUp": _paid_up(start, paid, today),
            "premium": num(c.get("pyPrem")), "term": f"{paid}년납" if paid else "", "cov": cov, "note": " / ".join(note)})
    return out


def _where(e):
    """고객 정보 없이 오류 종류와 우리 코드 위치만"""
    import traceback
    here = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith(("bojang_meritz.py", "mz_common.py", "mz_consent.py"))]
    at = f"{os.path.basename(here[-1].filename)}:{here[-1].lineno}" if here else "?"
    return f"({type(e).__name__} @ {at})"


def read(q, today=None):
    today = today or datetime.date.today()
    try:
        st, raw = fetch(str(q["name"]).strip(), str(q.get("birth") or ""))
    except Exception as e:
        if isinstance(e, RuntimeError):
            return "fail", str(e)[:60]
        return "fail", "메리츠 화면 오류" + _where(e)
    if st != "done":
        return st, raw
    try:
        cus = raw["cus"]
        end = re.sub(r"\D", "", _s(cus.get("e")))
        return "done", {
            "고객": {"name": _s(cus.get("n")), "birth": _dt(_s(cus.get("b"))), "gender": {"1": "남", "2": "여"}.get(str(cus.get("g")), "")},
            "계약": classify(raw, today),
            "동의만료": f"{end[:4]}-{end[4:6]}-{end[6:8]}" if len(end) == 8 else ""}
    except Exception as e:   # 분류 중 오류도 고객 정보 없이 종류·위치만
        return "fail", "분류 오류" + _where(e)


def selftest():
    cov = lambda pol, code, amt, nm, **k: {"polNo": pol, "insBgnDt": "20200101", "gurtDivCd": code, "sbcAmt": str(amt), "covNm": nm, "kcisFamtCovStatNm": "정상", **k}
    raw = {"ctr": [{"polNo": "L1", "otsdInscoCd": "L02", "otsdInscoNm": "가생명", "pdNm": "가종신", "insBgnDt": "20200101", "insEdDt": "99991231", "maCtrStatNm": "정상", "pyPrem": "50000", "pyPrd": "20"},
                   {"polNo": "N1", "otsdInscoCd": "N09", "otsdInscoNm": "나화재", "pdNm": "나실손", "insBgnDt": "20200101", "insEdDt": "20300101", "maCtrStatNm": "정상", "pyPrem": "0", "pyPrd": "0"}],
           "famt": [cov("L1", "A09", 40000, "일반사망"), cov("L1", "A03", 50000, "재해사망"), cov("L1", "B01", 30000, "암진단"), cov("L1", "B01", 2880, "암진단생활자금"),
                    cov("L1", "", 100, "암입원급여금"), cov("L1", "", 30, "요양병원암입원일당"), cov("L1", "", 70, "상급종합병원암통원"), cov("L1", "", 20, "암통원"),
                    cov("L1", "", 6000, "암진단금2", nwFamtCovDivCd="A9999"), cov("L1", "B07", 1000, "뇌혈관"), cov("L1", "B05", 9000, "뇌졸중")],
           "pmmi": [cov("N1", "F03", 50000, "질병입원", covStatNm="정상")]}
    r = classify(raw, datetime.date(2026, 12, 3))
    a, b = r
    assert a["cov"]["death"] == "4000" and "재해사망 5000만" in a["note"]
    assert a["cov"]["cancer"] == "3288" and "생활자금 포함" in a["note"]
    assert a["cov"]["cancerHosp"] == {"a": "10", "b": "2"} and "4일 이상" in a["note"]
    assert "암진단금2 600만 별도" in a["note"] and a["cov"]["brain"] == "100"
    assert b["cov"]["silbi"]["a"] == "3세대" and "보험료 0원" in b["note"] and b["kind"] == "damage"
    assert silbi_gen("20260506") == "5세대" and silbi_gen("20260505") == "4세대"
    # 모양이 다른 값: 쉼표·소수 금액, 빈 상품명, 2월 29일 가입
    raw2 = {"ctr": [{"polNo": "X", "otsdInscoCd": None, "pdNm": None, "insBgnDt": "20200229", "insEdDt": None, "maCtrStatNm": "정상", "pyPrem": "50,000", "pyPrd": "5"}],
            "famt": [cov("X", "B01", "1,000", None, insBgnDt="20200229"), cov("X", "B07", "12.5", "뇌혈관", insBgnDt="20200229")], "pmmi": []}
    x = classify(raw2, datetime.date(2026, 12, 3))[0]
    assert x["cov"]["cancer"] == "100" and x["premium"] == 50000 and x["paidUp"] is True and x["product"] == "기타"
    print("보장분석 분류 OK")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
