# -*- coding: utf-8 -*-
"""메리츠 가입설계동의서 요청 처리 (메리츠 전산이 켜진 PC, db/040).

앱에서 FC가 요청하고 고객이 FC 폰에서 체크·서명하면 요청 줄이 생기고, 이 프로그램이 한 건씩
  ① 가져오기(consent_next) → ② 풀기(이 PC 개인키) → ③ 메리츠에서 동의서 만들고 서명 넣기(make_pdf)
  → ④ 그 FC 폰만 열 수 있게 PDF 잠가 올리기(consent_set) 를 한다. FC 폰은 받아서 모바일 팩스로 보냄.
- 고객 이름·주민번호·서명은 메모리에서만 쓰고 파일로 남기지 않는다. 끝나면(성공·실패) 서버의 잠긴 원본도 지워진다.
- 이 PC의 개인키: out/pc_key.pem (깃허브에 안 올라감). 처음 실행 때 만들고 공개키를 앱 서버(pc_keys 'meritz')에 올린다.

풀린 내용(요청 하나):
  {"name": 고객 이름, "rrn": 주민번호 13자리, "checks": [10개 true], "agreeAll": true,
   "sign": 서명 PNG base64(투명 바탕 검은 선), "signedAt": ISO,
   "guardians": [{"kind": "부|모|후견인", "name": 이름, "sign": PNG base64}] (0~2명), "jointOk": 1명 서명일 때 공동친권 문구 동의,
   "fcCode": FC 메리츠 사번 9자리, "fcName": FC 이름}
  checks 순서: 1쪽 고유식별 수집·이용, 민감 수집·이용, 개인(신용) 수집·이용 / 2쪽 고유식별 제공, 민감 제공, 개인(신용) 제공, 국외 제공 / 3쪽 고유식별 조회, 민감 조회, 개인(신용) 조회

  python consent_relay.py --selftest : 잠그기/풀기와 요청 검사만 (서버·메리츠 접속 없음)
  python consent_relay.py            : 요청을 기다리며 계속 처리
"""
import base64, json, os, sys, time, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import seal_box as SB

INFO_IN, INFO_OUT = "powerfc-consent-v1", "powerfc-consent-pdf-v1"
KEY = HERE / "out" / "pc_key.pem"


def say(m):
    print(f"{datetime.datetime.now():%H:%M:%S} {m}", flush=True)


def check(req):
    """PC가 만들기 전에 다시 확인 (앱에서도 막지만 한 번 더)"""
    if len(req.get("checks") or []) != 10 or not all(req["checks"]):
        return "필수 동의 누락"
    if not req.get("sign"):
        return "고객 서명 없음"
    g = req.get("guardians") or []
    if len(g) > 2 or any(not (x.get("kind") and x.get("name") and x.get("sign")) for x in g):
        return "법정대리인 정보 누락"
    if len(g) == 1 and not req.get("jointOk"):
        return "필수 동의 누락"
    if len("".join(ch for ch in str(req.get("rrn") or "") if ch.isdigit())) != 13:
        return "주민번호 자리 수 오류"
    if not str(req.get("fcCode") or "").isdigit():
        return "취급자 코드 없음"
    return None


def make_pdf(req):
    """메리츠 가입설계동의서 만들기 + 체크·서명·날짜 덮기 → PDF bytes (consent_meritz.py).
    실패하면 RuntimeError('메리츠 로그인 끊김' 같은 짧은 까닭, 고객 정보 넣지 않기)."""
    import consent_meritz
    return consent_meritz.make_pdf(req)


BJ_IN, BJ_OUT = "powerfc-bojang-q-v1", "powerfc-bojang-v1"


def read_meritz(q):
    """메리츠 보장분석 읽기 (bojang_meritz.py, 메리츠 자동화 쪽에서 채움).
    q: {"name": 고객 이름, "birth": "YYMMDD", "fcCode", "fcName"}
    돌려줌: ("done", {"고객": {name, birth, gender}, "계약": [...], "동의만료": "YYYY-MM-DD"})
          | ("no_consent", "동의 없음") | ("fail", "짧은 까닭")  — 까닭에 고객 정보 넣지 않기"""
    try:
        import bojang_meritz
    except ImportError:
        return "fail", "메리츠 보장분석 읽기가 아직 연결 안 됐어요"
    return bojang_meritz.read(q)


def _where(e):
    """고객 정보 없이 오류 종류와 위치(파일:줄)만 — 앱 화면과 PC 창에 같이 보임"""
    import traceback
    tb = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith(".py")]
    at = f"{os.path.basename(tb[-1].filename)}:{tb[-1].lineno}" if tb else "?"
    return f"({type(e).__name__} @ {at})"


def one_bojang(P, key, tok):
    """보장분석 불러오기 요청 1건 처리. 처리했으면 True"""
    rows = P.http("POST", "/rest/v1/rpc/bojang_next", {}, tok) or []
    if not rows:
        return False
    r = rows[0]
    q = res = None
    try:
        q = json.loads(SB.open_(key, r["id"], r["sealed"], BJ_IN))
        if not q.get("name") or len("".join(c for c in str(q.get("birth") or "") if c.isdigit())) != 6:
            raise RuntimeError("이름·생년월일 누락")
        st, res = read_meritz(q)
        if st == "done":
            res.setdefault("읽은시각", datetime.datetime.now().isoformat(timespec="seconds"))
            P.http("POST", "/rest/v1/rpc/bojang_set", {"p_id": r["id"], "p_status": "done", "p_payload": SB.seal(r["pubkey"], r["id"], res, BJ_OUT)}, tok)
            say(f"보장분석 1건 보냄 ({r.get('requester_name') or ''} FC)")
        else:
            P.http("POST", "/rest/v1/rpc/bojang_set", {"p_id": r["id"], "p_status": st, "p_msg": str(res)[:120]}, tok)
            say(f"보장분석 {st}: {res}")
    except Exception as e:
        why = str(e)[:120] if isinstance(e, RuntimeError) else "읽기 실패 " + _where(e)
        if "InvalidTag" in type(e).__name__:
            why = "PC 키가 바뀌었어요. 다시 눌러 주세요"
        P.http("POST", "/rest/v1/rpc/bojang_set", {"p_id": r["id"], "p_status": "fail", "p_msg": why}, tok)
        say(f"보장분석 못 읽음: {why}")
    finally:
        q = res = None   # 고객 정보는 바로 버림
    return True



KEEP_EVERY = int(os.environ.get("MZ_KEEP_EVERY", "8")) * 60   # 메리츠 sessionCheck 11분보다 짧게


MZ_MSG = {
    "mz_login": "메리츠 로그인이 풀렸어요. 공용 PC에서 영업포탈 다시 로그인 (동의서·보장분석 대기 중)",
    "mz_idle": "메리츠 자동로그아웃 10분 전이에요. 공용 PC 화면의 '연장'을 눌러 주세요",
}


def mz_alert(kind="mz_login", gap=3600):
    """메리츠 로그인 풀림·자동로그아웃 안내 → 운영자·동기화 권한자 폰 알림 (az.py 없이 직접, 같은 알림은 gap초에 한 번)."""
    import urllib.request
    now = time.time()
    if now - _last_alert.get(kind, 0.0) < gap:
        return
    try:
        import powerfc_sync as P
        token = P.quiet_token()
        if not token:
            say("알림 못 보냄: 앱 로그인 필요"); return
        c = P.cfg()
        body = json.dumps({"action": "sync_alert", "kind": kind, "detail": MZ_MSG[kind]}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(c["url"].rstrip("/") + "/functions/v1/daily-notify", data=body, method="POST",
                                     headers={"apikey": c["key"], "Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            r.read()
        _last_alert[kind] = now
        say(f"메리츠 알림 보냄 ({kind})")
    except Exception as e:
        say(f"알림 못 보냄: {type(e).__name__}")


_last_alert = {}

# 메리츠 쪽 사정(로그인 풀림·안내 창·화면 느림)으로 실패한 요청은 실패로 끝내지 않고 서버에 그대로 둔다.
# 서버(consent_next)가 10분 뒤 다시 줄 세우므로 고객이 다시 서명하지 않아도 된다. 같은 요청은 3번까지.
RETRY_MAX = 3
_tries = {}


def mz_ready():
    """요청을 가져가기 직전 확인: 메리츠 창이 켜져 있고 자동로그아웃 안내가 없을 때만 True."""
    try:
        import consent_meritz
        d = str(consent_meritz._mz_dir())
        if d not in sys.path:
            sys.path.insert(0, d)
        from mz_common import port_open, MATRIX_PORT
        if not port_open(MATRIX_PORT):
            return False
        return not consent_meritz.idle_popup()
    except Exception:
        return False


def keep_meritz(state):
    """쉬는 동안 10분마다 메리츠 로그인 유지 (ezmeritz\\mz_keepalive.py 의 check 재사용).
    보이는 '연장' 단추만 누르고 가벼운 요청을 보낸다. 끊겼으면 한 번만 알린다."""
    try:
        import consent_meritz
        d = consent_meritz._mz_dir()
        if str(d) not in sys.path:
            sys.path.insert(0, str(d))
        import mz_keepalive as K
        st = K.check(K.MATRIX_PORT, "메리츠 화면(9223)", False)
    except Exception as e:
        say(f"메리츠 로그인 유지 확인 실패: {type(e).__name__}")
        return state
    if st == "ok":
        try:
            say("메리츠 세션 유지: " + consent_meritz.refresh_nav())
        except Exception as e:
            say(f"메리츠 세션 유지 이동 실패: {type(e).__name__}")
        if state != "ok":
            say("메리츠 로그인 정상")
        return "ok"
    if state in ("ok", "unknown"):   # 켤 때 로그아웃 상태여도 알림
        say("메리츠 로그인이 풀렸어요. 메리츠에 다시 로그인해 주세요.")
        mz_alert()
    return st


IDLE_EVERY = 60   # 자동로그아웃 안내 창은 10분 뒤 포탈을 닫으므로 1분마다 본다


def check_idle_popup():
    try:
        import consent_meritz
        if consent_meritz.idle_popup():
            say("메리츠 자동로그아웃 안내가 떠 있어요. 공용 PC에서 '연장'을 눌러 주세요 (그동안 요청은 대기)")
            mz_alert("mz_idle", gap=300)   # 10분 안에 두 번 알림
            return True
    except Exception as e:
        say(f"자동로그아웃 안내 확인 실패: {type(e).__name__}")
    return False


# 감시: 메리츠 창이나 인터넷이 멈춰 한 작업이 너무 오래 서 있으면 프로그램을 끝내고
# 켜기 파일(11_…bat)이 다시 켠다. 처리 중이던 요청은 서버가 10분 뒤 다시 줄 세운다.
STUCK_SEC = int(os.environ.get("RELAY_STUCK_SEC", "300"))
_beat = [time.time()]


def _watchdog():
    import threading

    def loop():
        while True:
            time.sleep(15)
            if time.time() - _beat[0] > STUCK_SEC:
                say(f"한 작업이 {STUCK_SEC // 60}분 넘게 멈춰 있어 처리 프로그램을 다시 켭니다")
                os._exit(75)
    threading.Thread(target=loop, daemon=True).start()


def run():
    import powerfc_sync as P
    key = SB.load_or_make_key(KEY)
    tok = P.login()
    P.http("POST", "/rest/v1/rpc/pc_key_set", {"p_name": "meritz", "p_pubkey": SB.pub_jwk(key)}, tok)
    say("동의서 · 보장분석 요청 처리 시작 (Ctrl+C 로 끝) — 메리츠 창은 이 프로그램 하나만 한 건씩 씀")
    idle, last_tok = 0, time.time()
    last_keep, mz_state = 0.0, "unknown"   # 켜자마자 메리츠 로그인부터 확인 (풀려 있으면 요청을 가져가지 않음)
    last_idle, idle_up = time.time(), False
    last_ready = 0.0
    _watchdog()
    while True:
        _beat[0] = time.time()
        try:
            if time.time() - last_keep > KEEP_EVERY:
                mz_state, last_keep = keep_meritz(mz_state), time.time()
            if mz_state == "ok" and time.time() - last_idle > (20 if idle_up else IDLE_EVERY):
                idle_up = check_idle_popup()
                last_idle = time.time()
            if idle_up:
                # 자동로그아웃 안내 창이 떠 있으면 동의서가 가려 실패하므로 요청을 가져가지 않는다 ('연장' 누르면 이어서 처리)
                time.sleep(5)
                continue
            if time.time() - last_tok > 1800:
                tok, last_tok = P.login(), time.time()
            if mz_state != "ok":
                # 메리츠 로그인이 풀려 있으면 요청을 가져가지 않는다 (서버에 대기로 남아 로그인 뒤 처리됨)
                time.sleep(20)
                mz_state, last_keep = keep_meritz(mz_state), time.time()
                continue
            if time.time() - last_ready > 15:
                ready, last_ready = mz_ready(), time.time()
                if not ready:
                    # 창이 꺼졌거나 안내 창이 떠 있으면 요청을 가져가지 않고 로그인 상태부터 다시 본다
                    mz_state, last_keep = keep_meritz(mz_state), time.time()
                    idle_up, last_idle = mz_state == "ok", 0.0   # 안내 창이면 위에서 대기
                    continue
            rows = P.http("POST", "/rest/v1/rpc/consent_next", {}, tok) or []
            if not rows:
                try:
                    if one_bojang(P, key, tok):   # 동의서가 없을 때 보장분석 불러오기 (같은 메리츠 창을 차례로)
                        idle = 0
                        continue
                except Exception as e:
                    if "bojang_next" in str(e) or "404" in str(e)[:4]:
                        pass   # 서버에 041 이 아직 없으면 조용히 넘김
                    else:
                        raise
                idle += 1
                time.sleep(1.5 if idle < 40 else 3)
                continue
            idle = 0
            r = rows[0]
            req = None
            mz_side = False
            try:
                req = json.loads(SB.open_(key, r["id"], r["sealed"], INFO_IN))
                why = check(req)
                if why:
                    raise RuntimeError(why)
                if r.get("requester_meritz_no") and str(req.get("fcCode")) != str(r["requester_meritz_no"]):
                    raise RuntimeError("취급자 코드 불일치")
                mz_side = True   # 여기부터의 실패는 메리츠 쪽 사정
                # 메리츠 화면이 잠깐 느려 시간초과가 나면 고객이 다시 서명하지 않도록 한 번 더 해 본다
                for attempt in (1, 2):
                    try:
                        pdf = make_pdf(req)
                        break
                    except Exception as e1:
                        if attempt == 2 or not ("Timeout" in type(e1).__name__ or "못 닫음" in str(e1) or "안 열림" in str(e1)):
                            raise
                        say(f"동의서 만들기 다시 시도 ({type(e1).__name__})")
                        time.sleep(10)
                mz_side = False
                P.http("POST", "/rest/v1/rpc/consent_set", {"p_id": r["id"], "p_status": "done", "p_payload": SB.seal(r["pubkey"], r["id"], pdf, INFO_OUT)}, tok)
                _tries.pop(r["id"], None)
                say(f"동의서 1건 보냄 ({r.get('requester_name') or ''} FC, 남은 대기 {max(0, (r.get('waiting') or 1) - 1)}건)")
            except Exception as e:
                why = str(e)[:120] if isinstance(e, RuntimeError) else "생성 실패"
                if "InvalidTag" in type(e).__name__:
                    why = "PC 키가 바뀌었어요. 다시 요청해 주세요"
                if mz_side:
                    n = _tries[r["id"]] = _tries.get(r["id"], 0) + 1
                    if n < RETRY_MAX:
                        # 실패로 끝내지 않음: 서버가 10분 뒤 다시 줄 세움 (잠긴 고객 정보는 서버에 그대로, 이 PC엔 안 남김)
                        say(f"동의서 못 만듦({why}) → 10분 뒤 자동 재시도 ({n}/{RETRY_MAX - 1})")
                        last_keep, last_ready = 0.0, 0.0   # 바로 메리츠 상태부터 다시 확인
                        continue
                    _tries.pop(r["id"], None)
                P.http("POST", "/rest/v1/rpc/consent_set", {"p_id": r["id"], "p_status": "fail", "p_msg": why}, tok)
                say(f"동의서 못 만듦: {why}")
            finally:
                req = None   # 고객 정보는 바로 버림
        except KeyboardInterrupt:
            return
        except Exception as e:
            say(f"오류: {str(e)[:200]} (30초 뒤 다시)")
            time.sleep(30)


def selftest():
    from cryptography.hazmat.primitives.asymmetric import ec
    pc, phone = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
    req = {"name": "테스트", "rrn": "0000000000000", "checks": [True] * 10, "sign": "x", "guardians": [], "fcCode": "412345678"}
    s = SB.seal(SB.pub_jwk(pc), "id-9", req, INFO_IN)
    got = json.loads(SB.open_(pc, "id-9", s, INFO_IN))
    assert check(got) is None
    assert check({**got, "checks": [True] * 9 + [False]}) == "필수 동의 누락"
    assert check({**got, "guardians": [{"kind": "부", "name": "가", "sign": "x"}]}) == "필수 동의 누락"
    out = SB.seal(SB.pub_jwk(phone), "id-9", b"%PDF-1.7 test", INFO_OUT)
    assert SB.open_(phone, "id-9", out, INFO_OUT) == b"%PDF-1.7 test"
    print("동의서 중계 OK")


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else run()
