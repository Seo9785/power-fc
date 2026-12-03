# -*- coding: utf-8 -*-
"""에즈 계약 목록 → 파워지점 FC 앱 (총무 PC 전용).

az.py 가 에즈에서 읽은 표를 받아서 앱 데이터베이스에 넣는다.
- 동기화 권한이 있는 계정(총무·운영자)으로 로그인해야 한다. 처음 한 번만 사번·비밀번호를 묻고,
  비밀번호는 저장하지 않는다(로그인 유지 토큰만 out/pf_session.json 에 저장, 깃허브에 안 올라감).
- 넣는 것: 보험사·증권번호·종류·상품·보험료·CANP·계약일·접수일·상태·납입회차·최종납입월·계약자 이름·모집인·담당FC
- 넣지 않는 것: 연락처, 주민번호, 계좌, 병력
"""
import os, json, re, getpass, datetime, urllib.request, urllib.error
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
CFG = HERE / "pf_config.json"
SESSION = OUT / "pf_session.json"
DEFAULT = {"url": "https://kiyirpyqcophryhzdsfy.supabase.co", "key": "sb_publishable_mUZoWEQwlUGdMKGoOdV7Cw_Clzlg6iQ"}
ID_DOMAIN = "powerfc.app"


def say(m):
    print(m, flush=True)


def cfg():
    d = dict(DEFAULT)
    if CFG.exists():
        d.update(json.loads(CFG.read_text(encoding="utf-8")))
    return d


def http(method, path, body=None, token=None, extra=None):
    c = cfg()
    hdr = {"apikey": c["key"], "Content-Type": "application/json", "Authorization": "Bearer " + (token or c["key"])}
    hdr.update(extra or {})
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(c["url"].rstrip("/") + path, data=data, method=method, headers=hdr)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            t = r.read().decode("utf-8")
            return json.loads(t) if t.strip() else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{e.code} {e.read().decode('utf-8', 'replace')[:300]}")


def save_session(s):
    OUT.mkdir(exist_ok=True)
    SESSION.write_text(json.dumps({"refresh_token": s["refresh_token"]}), encoding="utf-8")


def login():
    """저장된 로그인 유지 토큰 → 없거나 만료면 사번·비밀번호 입력"""
    if SESSION.exists():
        try:
            rt = json.loads(SESSION.read_text(encoding="utf-8"))["refresh_token"]
            s = http("POST", "/auth/v1/token?grant_type=refresh_token", {"refresh_token": rt})
            save_session(s)
            return s["access_token"]
        except Exception:
            say("앱 로그인이 만료됐어요. 다시 로그인할게요.")
    if os.environ.get("AZ_AUTO") == "1":   # 자동 실행(스케줄러): 사람이 없으니 묻지 않음
        raise RuntimeError("파워지점 앱 로그인이 필요해요 — '3_앱로그인_다시하기.bat' 를 실행해 주세요")
    say("[파워지점 앱] 동기화 권한이 있는 계정으로 로그인 (처음 한 번만)")
    emp = input("  사원번호: ").strip()
    pw = getpass.getpass("  비밀번호(화면에 안 보여요): ")
    email = re.sub(r"[^0-9a-z]", "", emp.lower()) + "@" + ID_DOMAIN
    s = http("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": pw})
    save_session(s)
    return s["access_token"]


def quiet_token():
    """묻지 않고 토큰만 (없거나 만료면 None) — 알림 보낼 때"""
    try:
        rt = json.loads(SESSION.read_text(encoding="utf-8"))["refresh_token"]
        s = http("POST", "/auth/v1/token?grant_type=refresh_token", {"refresh_token": rt})
        save_session(s)
        return s["access_token"]
    except Exception:
        return None


def _n(s):
    return re.sub(r"\s+", "", str(s or ""))


def col(headers, *names):
    hs = [_n(h) for h in headers]
    for nm in names:
        if _n(nm) in hs:
            return hs.index(_n(nm))
    for nm in names:
        for i, h in enumerate(hs):
            if _n(nm) in h:
                return i
    return None


def to_int(s):
    v = re.sub(r"[^\d]", "", str(s or ""))
    return int(v) if v else None


KIND = {"생보": "life", "장기": "damage", "자동차": "auto", "일반": "general"}
STATUS = {"해약": "해지"}


# 보험사 이름 표기 통일 (총무 계정 표 기준) — 같은 계약이 두 번 들어가지 않게
INS_ALIAS = {"KB생명": "KB라이프", "교보생명": "교보라이프", "NH농협생명": "농협생명"}


def guess_kind(ins, prod):
    """계약종류 칸이 없을 때(총무 계정 표): 보험사 이름·상품명으로 추정"""
    if re.search(r"생명|라이프|카디프|연금보험|AIA|메트", ins or ""):
        return "life"
    if re.search(r"자동차|오토|이륜", prod or ""):
        return "auto"
    return "damage"


def months_diff(a, b):  # 'YYYY-MM' → 개월 차이
    ya, ma = int(a[:4]), int(a[5:7]); yb, mb = int(b[:4]), int(b[5:7])
    return (yb - ya) * 12 + (mb - ma)


def build_rows(headers, rows, matcher=None, today=None):
    today = today or datetime.date.today()
    cur = today.strftime("%Y-%m")
    c = {k: col(headers, *v) for k, v in dict(
        rec=("모집인", "사원명"), emp=("사원번호",), own=("담당 FC", "담당FC"), ins=("보험사", "제휴사"), no=("증권번호",), kind=("계약종류",),
        prod=("보험상품", "상품명"), prem=("보험료",), canp=("CANP",), date=("계약일자", "계약일"), who=("계약자",),
        paid=("납입회차", "종납횟수"), last=("최종납일월", "최종납입월", "종납년월"), stat=("계약상태",), recv=("접수일",)).items()}
    # 총무 계정 표에는 계약종류·CANP·담당FC·접수일이 없음 → 종류는 보험사 이름으로 추정, 나머지는 서버에 있는 값 유지
    need = [k for k in ("rec", "ins", "no", "prem", "date", "stat") if c[k] is None]
    if need:
        raise ValueError(f"앱 동기화: 필요한 칸을 못 찾았어요 {need} — 찾은 머리글: {' | '.join(headers)}")
    get = lambda r, k: (r[c[k]].strip() if c[k] is not None and c[k] < len(r) else "")
    out, seen, rate_used = [], set(), 0
    for r in rows:
        d = re.match(r"\d{4}-\d{2}-\d{2}", get(r, "date"))
        no, ins = get(r, "no"), INS_ALIAS.get(get(r, "ins"), get(r, "ins"))
        if not d or not no or not ins or (ins, no) in seen:
            continue
        seen.add((ins, no))
        guess = c["kind"] is None
        kind = guess_kind(ins, get(r, "prod")) if guess else KIND.get(get(r, "kind"), "general")
        prem = to_int(get(r, "prem")) or 0
        canp = to_int(get(r, "canp")) or 0
        src = "az" if canp > 0 else ("keep" if c["canp"] is None else "none"); note = None
        if kind == "life" and canp == 0 and prem > 0 and matcher is not None:   # 에즈 CANP 없음 → 앱에 올린 환산율표로 계산
            m = matcher.match(ins, get(r, "prod"), d.group(0)[:7])
            if m:
                canp = round(prem * m[0] / 100); src = "rate"; note = m[1]; rate_used += 1
        recv = re.match(r"\d{4}-\d{2}-\d{2}", get(r, "recv"))
        status = STATUS.get(get(r, "stat"), get(r, "stat"))
        lm = re.match(r"(\d{4})[-./년 ]*(\d{1,2})", get(r, "last"))   # 2026-11 · 202611 · 2026.11 · 2026년 11월
        last = f"{lm.group(1)}-{int(lm.group(2)):02d}" if lm and 1 <= int(lm.group(2)) <= 12 else None
        unpaid = 0
        if status == "정상" and last and kind in ("life", "damage"):
            unpaid = max(0, months_diff(last, cur) - 1)   # 지난달까지 못 낸 달 수 (이번 달은 이체일 전일 수 있어 제외)
            if unpaid > 2:   # 3달 넘게 안 냈는데 '정상'이면 납입완료·일시납·납입면제로 보고 미납에서 뺀다 (진짜 미납이면 실효가 됨)
                unpaid = 0
            if unpaid == 1 and today.day < 10:   # 1~9일은 보험사 납입 반영 전이라 지난달 1회는 아직 세지 않음 (서버 트리거와 같은 규칙)
                unpaid = 0
        out.append(dict(insurer=ins, policy_no=no, kind=kind, kind_guess=guess, product=get(r, "prod")[:120], premium=prem, canp=canp,
                        canp_source=src, canp_note=note, contract_date=d.group(0),
                        receipt_date=(recv.group(0) if recv else (None if c["recv"] is None else d.group(0))),
                        status=status, paid_count=to_int(get(r, "paid")), last_paid_month=last, unpaid_count=unpaid,
                        recruiter=get(r, "rec"), recruiter_emp=(get(r, "emp") or None), owner=(get(r, "own") if c["own"] is not None else None), contractor=get(r, "who")))
    return out, rate_used


def push(headers, rows, products=None, match_product=None):
    # products/match_product 는 예전(급여계산기 환산율) 방식 — 이제 앱에 올린 환산율표를 씀
    token = login()
    matcher = None
    try:
        import canp_rates
        rates = canp_rates.load_rates(http, token)
        if rates:
            matcher = canp_rates.Matcher(rates)
    except Exception as e:
        say(f"   (환산율표를 못 불러와서 CANP 계산은 건너뛰어요: {e})")
    # 파워지점 소속 계약만 앱에 올림 (총무 계정은 사업단 전체가 보일 수 있음)
    si = col(headers, "소속")
    branch = os.environ.get("AZ_BRANCH", "파워지점")
    if si is not None and branch:
        before = len(rows)
        rows = [r for r in rows if si < len(r) and branch in r[si]]
        if before != len(rows):
            say(f"   소속 '{branch}' 계약만 올려요: {len(rows)}건 (다른 지점 {before - len(rows)}건 제외)")
    data, rate_used = build_rows(headers, rows, matcher)
    if not data:
        say("[파워지점 앱] 넣을 계약이 없어요."); return
    ins = upd = 0; unknown = {}
    for i in range(0, len(data), 300):  # 300건씩 나눠서
        res = http("POST", "/rest/v1/rpc/sync_policies", {"p_rows": data[i:i + 300]}, token)
        ins += res.get("inserted", 0); upd += res.get("updated", 0)
        for k, v in (res.get("unknown_names") or {}).items():
            unknown[k] = unknown.get(k, 0) + v
    say(f"✅ [파워지점 앱] 계약 {len(data)}건 반영 (새로 {ins} · 갱신 {upd}{f' · CANP 환산율표 계산 {rate_used}' if rate_used else ''})")
    if unknown:
        top = sorted(unknown.items(), key=lambda x: -x[1])[:15]
        say("   앱에 가입 안 했거나 이름이 달라 연결 못 한 모집인: " + ", ".join(f"{k}({v})" for k, v in top))
        say("   → 그 FC가 가입하면 다음 동기화 때 자동으로 연결돼요. 이름이 다르면 팀원 관리에서 '에즈 이름'을 맞춰 주세요.")


# ---------------------------------------------------------------- 해피콜·모니터링 미완료 리스트 (폴더에 넣으면 동기화 때 같이 올림)
HC_DIR = HERE / "해피콜"
INSURER_NAMES = ["미래에셋생명", "신한라이프", "흥국생명", "삼성생명", "한화생명", "교보생명", "KB라이프", "iM라이프", "메트라이프", "DB생명",
                 "ABL생명", "동양생명", "라이나생명", "NH농협생명", "처브라이프", "BNP파리바카디프", "푸본현대생명", "하나생명", "KDB생명", "AIA생명",
                 "IBK연금보험", "메리츠화재", "KB손해보험", "한화손해보험", "DB손해보험", "현대해상", "흥국화재", "삼성화재", "라이나손보", "NH농협손보",
                 "하나손해보험", "롯데손해보험", "MG손해보험", "AIG손해보험"]
INSURER_ALIAS = {"미래에셋": "미래에셋생명", "메리츠": "메리츠화재", "KB손보": "KB손해보험", "한화손보": "한화손해보험", "DB손보": "DB손해보험",
                 "푸본현대": "푸본현대생명", "현대해상": "현대해상", "흥국화재": "흥국화재", "삼성화재": "삼성화재", "라이나": "라이나생명", "농협생명": "NH농협생명", "신한": "신한라이프"}
HC_DEADLINE_DAYS = int(os.environ.get("AZ_HC_DAYS", "7"))      # 마감 기본값: 올린 날 + 7일 18시 (파일에 보완기한이 있으면 그 날 18시)


def insurer_from_name(fname):
    n = re.sub(r"\s", "", fname)
    for name in sorted(INSURER_NAMES, key=len, reverse=True):
        if name in n:
            return name
    for k, v in INSURER_ALIAS.items():
        if k in n:
            return v
    return None


def read_grid(path):
    """엑셀(xlsx)·CSV → 칸 목록. xls(옛 형식)는 엑셀에서 xlsx 로 다시 저장해야 읽힘"""
    suf = path.suffix.lower()
    if suf in (".csv", ".txt", ".tsv"):
        raw = path.read_bytes()
        for enc in ("utf-8-sig", "cp949"):
            try:
                t = raw.decode(enc); break
            except UnicodeDecodeError:
                continue
        return [l.split("\t" if "\t" in l else ",") for l in t.splitlines()]
    if suf == ".xlsx":
        import warnings
        from openpyxl import load_workbook
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            wb = load_workbook(path, data_only=True)   # read_only 는 크기 정보 없는 파일(보험사 전산 다운로드)을 빈 표로 읽음
        ws = wb.worksheets[0]
        out = []
        for r in ws.iter_rows(values_only=True):
            out.append(["" if c is None else (c.strftime("%Y-%m-%d") if hasattr(c, "strftime") else str(c)) for c in r])
        return out
    raise RuntimeError(f"{suf} 파일은 못 읽어요 — 엑셀에서 '다른 이름으로 저장 → Excel 통합 문서(.xlsx)'로 저장해 주세요")


def parse_hc(grid):
    """앱(parseHcRows)과 같은 규칙 + 'FC코드' 칸은 이름 칸으로 안 봄 + 보완기한"""
    norm = lambda v: re.sub(r"\s", "", "" if v is None else str(v))
    hi = next((i for i, r in enumerate(grid) if any("증권번호" in norm(c) for c in r)), -1)
    if hi < 0:
        raise RuntimeError("'증권번호' 머리글 줄을 못 찾았어요")
    H = [norm(h) for h in grid[hi]]
    def col(f):
        return next((i for i, h in enumerate(H) if f(h)), -1)
    fc = col(lambda h: h in ("모집FC", "모집인", "FC명", "모집FC명", "설계사명", "모집자"))
    if fc < 0:
        fc = col(lambda h: re.search(r"FC|모집|설계사", h) and not re.search(r"코드|번호|사번", h))
    C = {"fc_name": fc, "app_no": col(lambda h: "청약서" in h), "policy_no": col(lambda h: "증권번호" in h),
         "contract_date": col(lambda h: "계약일" in h), "contractor": col(lambda h: h in ("계약자", "계약자명")),
         "insured": col(lambda h: h in ("피보험자", "피보험자명")),
         "c_result": col(lambda h: h.startswith("계약자") and re.search(r"모니터링|결과", h)),
         "i_result": col(lambda h: h.startswith("피보험자") and re.search(r"모니터링|결과", h)),
         "product": col(lambda h: "상품명" in h) if col(lambda h: "상품명" in h) >= 0 else col(lambda h: "상품" in h and "코드" not in h),
         "due": col(lambda h: "보완기한" in h or "마감" in h)}
    def g(r, k):
        i = C[k]
        return str(r[i]).strip() if 0 <= i < len(r) and r[i] is not None else ""
    def d(v):
        m = re.search(r"(\d{4})[-./](\d{1,2})[-./](\d{1,2})", v)
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}" if m else ""
    rows, dues = [], []
    for r in grid[hi + 1:]:
        pno = re.sub(r"\s", "", g(r, "policy_no"))
        if not pno:
            continue
        rows.append({"fc_name": g(r, "fc_name"), "app_no": g(r, "app_no"), "policy_no": pno, "contract_date": d(g(r, "contract_date")),
                     "contractor": g(r, "contractor"), "insured": g(r, "insured"), "c_result": g(r, "c_result"),
                     "i_result": g(r, "i_result"), "product": g(r, "product")})
        if d(g(r, "due")):
            dues.append(d(g(r, "due")))
    return rows, (min(dues) if dues else None)


def happycall_folder(out_dir=OUT, log=say, push=True):
    """'해피콜' 폴더의 새 파일 → 앱에 올리고(지난 리스트에서 빠진 건 '확인 끝') FC·SM 폰 알림 → '올림\\날짜' 로 옮김"""
    HC_DIR.mkdir(exist_ok=True)
    files = sorted([f for f in HC_DIR.iterdir() if f.is_file() and f.suffix.lower() in (".xlsx", ".xls", ".csv", ".txt", ".tsv")
                    and not f.name.startswith("~$")])
    if not files:
        return 0
    token = login()
    done_dir = HC_DIR / "올림" / datetime.date.today().isoformat()
    n_ok = 0
    for f in files:
        try:
            ins = insurer_from_name(f.stem)
            if not ins:
                log(f"✋ [해피콜] {f.name}: 파일 이름에 보험사 이름을 넣어 주세요 (예: 미래에셋생명_1203.xlsx) — 건너뜀"); continue
            rows, due = parse_hc(read_grid(f))
            if not rows:
                log(f"✋ [해피콜] {f.name}: 증권번호가 있는 줄이 없어요 — 건너뜀"); continue
            day = datetime.date.fromisoformat(due) if due else datetime.date.today() + datetime.timedelta(days=HC_DEADLINE_DAYS)
            deadline = f"{day.isoformat()}T18:00:00+09:00"
            r = http("POST", "/rest/v1/rpc/happycall_upload", {"p_insurer": ins, "p_deadline": deadline, "p_memo": None, "p_rows": rows}, token=token)
            msg = f"✅ [해피콜] {ins} {r['rows']}건 올림 · 새로 {r['new']} · 계속 {r['kept']} · 확인 끝 {r['cleared']} · 마감 {day:%m/%d} 18시"
            if r.get("unmatched"):
                msg += f" · FC 못 찾음 {len(r['unmatched'])}건"
            if push:
                try:
                    p = http("POST", "/functions/v1/daily-notify", {"action": "push_happycall", "insurer": ins}, token=token)
                    msg += f" · 알림 FC {p.get('fc', 0)}명·SM {p.get('sm', 0)}명"
                except Exception as e:
                    msg += f" · 알림 실패 {str(e)[:80]}"
            log(msg)
            done_dir.mkdir(parents=True, exist_ok=True)
            target = done_dir / f.name
            if target.exists():
                target = done_dir / f"{f.stem}_{datetime.datetime.now():%H%M%S}{f.suffix}"
            f.replace(target)
            n_ok += 1
        except Exception as e:
            log(f"❌ [해피콜] {f.name}: {str(e)[:200]}")
    return n_ok
