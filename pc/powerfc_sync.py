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
