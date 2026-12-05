# -*- coding: utf-8 -*-
"""비교확인서(비확서) 미완료 목록 올리기 + 앱 전송 요청 처리 (에즈 총무 아이디가 로그인된 전용 PC, db/042).

  python cmp_relay.py            : 계속 돌기 — 평일 낮엔 2시간마다 미완료 목록을 앱에 올리고, 앱에서 FC가 누른 전송 요청을 한 건씩 처리
  python cmp_relay.py 목록        : 미완료 목록만 지금 한 번 올리기
  python cmp_relay.py 읽기만      : 에즈 계약목록만 읽고 숫자만 보여 줌 (앱에 안 올림, 보내지 않음 — db/042 적용 전 시험용)
  python cmp_relay.py 살펴보기    : 에즈 확인서 전송 창의 칸 이름만 out/cmp_probe.json 에 적기 (고객 정보 없음, 아무것도 안 누름)
  python cmp_relay.py 연습 <증권번호> : 그 계약으로 전송 창을 채우기까지만 (연락처는 010-0000-0000, [확인서 전송] 안 누름)
  python cmp_relay.py --selftest : 잠그기/풀기·요청 검사만 (서버·에즈 접속 없음)

실제 전송은 out/cmp_send_on.txt 가 있을 때만 한다. 처음엔 '연습' 으로 채워지는 모습을 눈으로 확인한 뒤
'13_비확서_실제전송_켜기.bat' 로 켠다. 켜기 전 요청은 '아직 시험 중이라 보내지 않았어요' 로 돌려준다.

흐름 (요청 하나):
  ① cmp_next 로 가져오기 → ② 이 PC 개인키로 풀기 {phone, reason?} → ③ 에즈 전송 창 채우고 [확인서 전송]
  → ④ 간편확인서 주소(azm.kr) 읽어 그 FC 폰만 열 수 있게 잠가 돌려주기(cmp_set). 고객 번호는 메모리에서만.
- 에즈 크롬(9224)은 az.py(동기화·세션 유지)와 같이 쓰므로 az.lock 으로 한 번에 하나만 만짐.
- 같은 아이디로 다른 곳에서 에즈에 로그인하면 이 PC가 끊김(12-03 확인). 끊기면 운영자·총무 폰으로 알림.
"""
import json, os, sys, time, datetime, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import cmp_ez as E


class _LazySB:   # 잠금 도우미는 전송 요청 처리 때만 필요 (읽기만 시험은 cryptography 없이도 돌게)
    def __getattr__(self, k):
        import seal_box
        return getattr(seal_box, k)


SB = _LazySB()

INFO_IN, INFO_OUT = "powerfc-cmp-v1", "powerfc-cmp-url-v1"
KEY = HERE / "out" / "pc_key.pem"          # 동의서 처리(consent_relay)와 같은 키 파일. 서버엔 이름 'ez' 로 올림
SEND_ON = HERE / "out" / "cmp_send_on.txt"
LIST_EVERY = int(os.environ.get("CMP_LIST_EVERY", "120")) * 60
def _two_months():   # 서정원 결정(2026-12-04): 지난달 1일부터 오늘까지 (12월이면 11·12월)
    t = datetime.date.today().replace(day=1)
    return (t - datetime.timedelta(days=1)).replace(day=1).isoformat()


START = os.environ.get("CMP_FROM") or _two_months()
say = E.say


def check(req):
    ph = re.sub(r"\D", "", str(req.get("phone") or ""))
    if not re.fullmatch(r"01[016789]\d{7,8}", ph):
        return "고객 휴대폰번호 형식 오류"
    r = req.get("reason")
    if r is not None and not (isinstance(r, dict) and r.get("group") and r.get("key")):
        return "추천 사유 형식 오류"
    return None


def fmt_phone(ph):
    ph = re.sub(r"\D", "", ph)
    return f"{ph[:3]}-{ph[3:-4]}-{ph[-4:]}"


INTERACTIVE = [False]   # 사람이 bat 으로 직접 돌릴 때(읽기만·목록·살펴보기·연습): 크롬이 꺼져 있으면 동기화처럼 켜고 로그인


def with_ez(fn, wait_s=600):
    """az.lock 을 잡고 에즈 크롬에 붙어서 fn(ctx). 동기화가 도는 중이면 기다림"""
    try:
        import az   # 예전 az.py 에는 lock·port_open 이 없을 수 있어 없으면 건너뜀
    except ImportError:
        az = None
    port = getattr(az, "PORT", int(os.environ.get("AZ_PORT", "9224")))
    lock, unlock = getattr(az, "lock", None), getattr(az, "unlock", None)
    t0 = time.time()
    while lock and not lock(max_age_min=40):
        if time.time() - t0 > wait_s:
            raise RuntimeError("에즈 동기화가 오래 돌고 있어요")
        time.sleep(5)
    started = False
    try:
        po = getattr(az, "port_open", None)
        if po and not po():
            if INTERACTIVE[0] and hasattr(az, "ensure_chrome"):
                say("에즈용 크롬을 켜요 (동기화할 때와 같은 창)")
                az.ensure_chrome(); started = True
            else:
                raise RuntimeError("에즈 로그인 끊김 (에즈 크롬이 꺼져 있어요)")
        from playwright.sync_api import sync_playwright
        if INTERACTIVE[0] and hasattr(az, "attach") and hasattr(az, "ensure_login"):
            with sync_playwright() as pw:   # 로그인 확인만 따로 (동기화 프로그램 방식). 끝나면 연결을 끊어 그쪽 알림창 처리기가 남지 않게
                _, _, page = az.attach(pw)
                ok = az.ensure_login(page)
            if not ok:
                raise RuntimeError("에즈 로그인을 못 했어요")
            say("   에즈 크롬에 다시 붙는 중")
        with sync_playwright() as pw:
            browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
            ctx = browser.contexts[0] if browser.contexts else browser.new_context()
            return fn(ctx)
    finally:
        if started and hasattr(az, "kill_chrome") and not (getattr(az, "AUTO_ON", None) and az.AUTO_ON.exists()):
            az.kill_chrome()   # 직접 켠 크롬은 동기화처럼 끝나면 닫음 (자동 동기화가 켜져 있으면 둠)
        if unlock:
            unlock()


def read_raw():
    def work(ctx):
        p = ctx.new_page()
        try:
            head, rows = E.read_contracts(p, START)
            say(f"   계약목록 {len(rows)}줄 읽음 · 간편확인서 관리 읽는 중")
            smart = E.read_smart(p, START)
            return head, rows, smart
        finally:
            p.close()
    return with_ez(work)


def build(head, rows, smart):
    """에즈 검색 기간이 안 먹었을 때를 대비해 계약일로 한 번 더 거름 (START 이전 계약은 빼고, 몇 건 뺐는지 통계에 적음)"""
    todo, st = E.build_todo(head, rows, smart, os.environ.get("AZ_BRANCH", "파워지점"))
    keep = [t for t in todo if not t.get("contract_date") or t["contract_date"] >= START]
    st["기간 밖"] = len(todo) - len(keep)
    st["미완료"] = len(keep)
    return keep, st


def cmd_read_only():
    """앱에 아무것도 안 올리고, 에즈에서 읽히는지만 확인. 고객 이름·번호는 화면에 안 띄움"""
    head, rows, smart = read_raw()
    say(f"읽는 기간: {START} ~ 오늘")
    say(f"계약목록 {len(rows)}줄 읽음. 머리글: {' | '.join(map(str, head))[:300]}")
    try:
        todo, st = build(head, rows, smart)
    except Exception as e:
        say(f"※ 목록을 정리하지 못했어요: {e} — 총무 아이디 화면에 '비교설명' 열이 없을 수 있어요. 이 결과를 알려 주세요.")
        return
    say("통계: " + ", ".join(f"{k} {v}" for k, v in st.items()))
    say(f"미작성(앱에 뜰 건) {len(todo)}건 · 간편확인서 관리에서 이미 보낸 증권 {len(smart)}개")
    by = {}
    for t in todo:
        by[t.get("fc_name") or "?"] = by.get(t.get("fc_name") or "?", 0) + 1
    for k, v in sorted(by.items(), key=lambda x: -x[1]):
        say(f"   {k}: {v}건")


def push_list(P, tok):
    """에즈 미완료 목록 → 앱(cmp_todo_upload). 계약목록을 다 못 읽었으면 '확인 끝' 처리는 하지 않음"""
    head, rows, smart = read_raw()
    todo, st = build(head, rows, smart)
    full = st["모름"] == 0 and len(rows) > 0
    res = P.http("POST", "/rest/v1/rpc/cmp_todo_upload", {"p_rows": todo, "p_full": full}, tok) or {}
    say(f"비교확인서 미완료 {len(todo)}건 올림 (새로 {res.get('new', 0)} · 계속 {res.get('kept', 0)} · 확인 끝 {res.get('cleared', 0)}) "
        f"— 계약 {st['읽음']}줄 중 작성됨 {st['작성됨']} · 미해당 {st['미해당']} · 유지 아님/미결 {st['유지아님']} · 이미 보냄 {st['이미보냄(고객 미완료)']}"
        + (f" · 비교설명 칸을 못 읽은 줄 {st['모름']}(확인 끝 처리 안 함)" if st["모름"] else ""))
    un = res.get("unmatched") or []
    if un:
        say(f"   담당 FC를 못 찾은 {len(un)}건: " + ", ".join(sorted({u.get('fc_name') or '?' for u in un}))[:200] + " → 앱 지점 관리에서 배정")
    return len(todo)


def one(P, key, tok):
    """전송 요청 1건. 처리했으면 True"""
    rows = P.http("POST", "/rest/v1/rpc/cmp_next", {}, tok) or []
    if not rows:
        return False
    r = rows[0]
    job = r.get("todo") or {}
    job["fc_name"] = r.get("requester_name") or job.get("fc_name")
    req = None
    tail = job.get("policy_no", "")[-4:]
    try:
        req = json.loads(SB.open_(key, r["id"], r["sealed"], INFO_IN))
        why = check(req)
        if why:
            raise RuntimeError(why)
        if not SEND_ON.exists():
            raise RuntimeError("아직 시험 중이라 보내지 않았어요")
        reason = req.get("reason") or E.reason_for(job.get("product"))
        if not reason:
            raise RuntimeError("추천 사유를 골라 주세요")

        def work(ctx):
            if r.get("retry") and E.sent_today(ctx, job["policy_no"]):   # 지난번에 보내고 멈췄을 수 있음 → 다시 보내지 않음
                return {"ok": True, "msg": "이미 전송됨", "notes": ["다시 잡은 요청: 오늘 이미 등록돼 있어 다시 안 보냄"]}
            res = E.send(ctx, job, fmt_phone(req["phone"]), reason, practice=False)
            if res.get("unknown") and E.sent_today(ctx, job["policy_no"]):
                res = {**res, "ok": True, "msg": "전송"}
            if res["ok"]:
                try:
                    res["url"] = E.short_url(ctx, job["policy_no"])
                except Exception:
                    res["url"] = None
            return res
        res = with_ez(work)
        if not res["ok"]:
            raise RuntimeError(res["msg"])
        payload = SB.seal(r["pubkey"], r["id"], {"url": res.get("url"), "at": datetime.datetime.now().isoformat(timespec="seconds")}, INFO_OUT)
        P.http("POST", "/rest/v1/rpc/cmp_set", {"p_id": r["id"], "p_status": "done", "p_payload": payload}, tok)
        say(f"비교확인서 보냄 (증권 …{tail}, {r.get('requester_name') or ''} FC{', 주소 ' + ('있음' if res.get('url') else '못 읽음')}) · " + " / ".join(res.get("notes", []))[:200])
    except Exception as e:
        why = str(e)[:120] if isinstance(e, RuntimeError) else f"전송 실패({type(e).__name__})"
        if "InvalidTag" in type(e).__name__:
            why = "PC 키가 바뀌었어요. 다시 요청해 주세요"
        if "로그인" in why:
            try:
                import az
                az.notify("login")
            except Exception:
                pass
        P.http("POST", "/rest/v1/rpc/cmp_set", {"p_id": r["id"], "p_status": "fail", "p_msg": why}, tok)
        say(f"비교확인서 못 보냄 (증권 …{tail}): {why}")
    finally:
        req = None   # 고객 번호는 바로 버림
    return True


def list_due(last):
    now = datetime.datetime.now()
    return now.weekday() < 5 and 8 <= now.hour < 20 and time.time() - last > LIST_EVERY


def run():
    import powerfc_sync as P
    key = SB.load_or_make_key(KEY)
    tok = P.login()
    P.http("POST", "/rest/v1/rpc/pc_key_set", {"p_name": "ez", "p_pubkey": SB.pub_jwk(key)}, tok)
    say("비교확인서 처리 시작 (Ctrl+C 로 끝) — " + ("실제 전송 켜짐" if SEND_ON.exists() else "실제 전송 꺼짐(시험 중): 요청은 '아직 시험 중'으로 돌려줌"))
    last_list, last_tok, idle = 0, time.time(), 0
    while True:
        try:
            if time.time() - last_tok > 1800:
                tok, last_tok = P.login(), time.time()
            if list_due(last_list):
                last_list = time.time()
                try:
                    push_list(P, tok)
                except Exception as e:
                    say(f"미완료 목록 못 올림: {str(e)[:150]}")
            if one(P, key, tok):
                idle = 0
                continue
            idle += 1
            time.sleep(4 if idle < 20 else 8)
        except KeyboardInterrupt:
            return
        except Exception as e:
            say(f"오류: {str(e)[:200]} (30초 뒤 다시)")
            time.sleep(30)


def cmd_list():
    import powerfc_sync as P
    push_list(P, P.login())


def cmd_probe():
    f, n = with_ez(lambda ctx: E.probe(ctx))
    say(f"전송 창 칸 {n}개를 적었어요: {f} (고객 정보 없음)")


def cmd_practice(policy_no):
    """앱 목록에 있는 계약 하나로 채우기 연습. 계약 정보는 앱 서버(cmp_todo)에서 가져옴"""
    want = re.sub(r"\D", "", policy_no or "")
    rows = []
    try:   # 앱 서버에 목록이 있으면 거기서 (db/042 적용 뒤)
        import powerfc_sync as P
        tok = P.login()
        rows = P.http("GET", f"/rest/v1/cmp_todo?select=policy_no,insurer,product,contract_date,contractor,insured,fc_name&policy_no=eq.{re.sub(r'[^0-9A-Za-z-]', '', policy_no or '')}", None, tok) or []
    except Exception:
        rows = []
    if not rows:   # 없으면 에즈 계약목록에서 바로 (몇 분)
        say("에즈 계약목록에서 그 계약을 찾아요 (몇 분 걸려요)")
        head, raw, smart = read_raw()
        todo, _ = build(head, raw, smart)
        rows = [t for t in todo if want and re.sub(r"\D", "", t["policy_no"]) == want]
        if not want and todo:   # 증권번호를 안 넣으면: 서정원 계약 중 하나, 없으면 첫 건
            me = os.environ.get("CMP_PRACTICE_FC", "서정원")
            rows = [t for t in todo if t.get("fc_name") == me and not t.get("sent")][:1] or [t for t in todo if not t.get("sent")][:1] or todo[:1]
            say(f"증권번호를 안 넣어서 미작성 건 하나를 골랐어요: {rows[0]['policy_no']}")
        if not rows:
            say(f"미작성 목록({len(todo)}건)에 그 증권번호가 없어요. 증권번호를 다시 확인해 주세요."); return
    job = rows[0]
    say(f"연습할 계약: {job.get('insurer')} {job.get('product')} · 계약일 {job.get('contract_date')} · 담당 {job.get('fc_name')}")
    reason = E.reason_for(job["product"]) or {"group": "가입목적", "key": "질병보장"}
    res = with_ez(lambda ctx: E.send(ctx, job, "010-0000-0000", reason, practice=True))
    say(("연습 끝: " if res["ok"] else "연습 실패: ") + res["msg"])
    for n in res.get("notes", []):
        say("   · " + n)
    if res.get("blanks"):
        say("   비어 있는 칸: " + ", ".join(res["blanks"]))
    if res.get("dialogs"):
        say("   에즈 알림: " + " / ".join(res["dialogs"])[:300])


def selftest():
    from cryptography.hazmat.primitives.asymmetric import ec
    pc, phone = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
    req = {"phone": "010-1234-5678", "reason": {"group": "보장수준", "key": "보장금액"}}
    s = SB.seal(SB.pub_jwk(pc), "id-7", req, INFO_IN)
    got = json.loads(SB.open_(pc, "id-7", s, INFO_IN))
    assert check(got) is None and fmt_phone(got["phone"]) == "010-1234-5678"
    assert check({"phone": "02-123-4567"}) == "고객 휴대폰번호 형식 오류"
    assert check({"phone": "01012345678", "reason": "x"}) == "추천 사유 형식 오류"
    assert check({"phone": "01012345678"}) is None
    out = SB.seal(SB.pub_jwk(phone), "id-7", {"url": "https://azm.kr/AbCd"}, INFO_OUT)
    assert json.loads(SB.open_(phone, "id-7", out, INFO_OUT))["url"] == "https://azm.kr/AbCd"
    E.selftest()
    print("비교확인서 중계 OK")


if __name__ == "__main__":
    a = sys.argv[1:]
    INTERACTIVE[0] = bool(a[:1]) and a[0] in ("읽기만", "목록", "살펴보기", "연습")
    if "--selftest" in a:
        selftest()
    elif a[:1] == ["읽기만"]:
        cmd_read_only()
    elif a[:1] == ["목록"]:
        cmd_list()
    elif a[:1] == ["살펴보기"]:
        cmd_probe()
    elif a[:1] == ["연습"]:
        cmd_practice(a[1] if len(a) > 1 else "")
    else:
        run()
