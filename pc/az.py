# -*- coding: utf-8 -*-
"""에즈금융 전산(az.azlife.kr) 읽기 전용 연결 도구.

사용법 (한 줄씩):
  python az.py 로그인      # 크롬을 띄우고 로그인 (인증번호는 터미널에 직접 입력)
  python az.py 연결확인    # 계약목록 전체를 읽고 '모집인 = 내 이름' 줄 수를 보여줌
  python az.py 동기화      # 에즈 계약과 급여계산기 계약을 맞춰 본 '미리보기'(저장 안 함)
  python az.py 동기화 저장 # 에즈 대조 데이터 올리기 + FC가 입력한 계약에 에즈 계약일자·상태 연결
  python az.py 동기화 저장 추가 # 위 + FC가 입력 안 한 에즈 계약을 사이트에 새로 추가(예전 방식)
  python az.py 설정        # 아이디·이름 저장(한 번만)
  python az.py 시작        # 로그인 → 동기화 미리보기 → 저장 여부 확인 (하루 한 번)
  python az.py 자동시작    # 컴퓨터를 켤 때 위 '시작'이 자동으로 열리게 등록 (해제: 자동시작해제)
  python az.py 끄기        # 띄워 둔 크롬 종료
  (동기화할 때마다 파워지점 FC 앱에도 계약을 보냄 — 끄려면 환경변수 AZ_POWERFC=off)
  python az.py 앱로그인    # 파워지점 앱 계정 연결(처음 한 번)
  python az.py 앱보내기    # 마지막에 읽은 에즈 계약을 앱으로 다시 보내기
  python az.py 진단        # 로그인 화면에 보이는 단추·칸 목록 출력(막혔을 때)

  [동기화 전용 PC — 24시간 켜 두고 자동으로]
  python az.py 자동설정    # 윈도우 작업 스케줄러 등록: 20분마다 에즈 세션 유지 + 평일 2시간마다 자동 동기화
  python az.py 자동해제    # 위 등록 해제
  python az.py 유지        # (스케줄러가 실행) 에즈 화면을 한 번 열어 30분 자동 로그아웃을 막음
  python az.py 자동        # (스케줄러가 실행) 묻지 않고 동기화. 로그인이 풀렸으면 운영자·총무 폰으로 알림만 보내고 끝
  python az.py 상태        # 로그인 상태와 최근 자동 실행 기록 보기
  python az.py 해피콜      # '해피콜' 폴더에 넣은 미완료 리스트만 지금 올리기 (동기화 때도 자동으로 올라감)
  python az.py 시책        # 에즈 '제휴사시책공지'의 새 시책표(시상안)만 지금 가져와 앱에 자동 등록 (동기화 때도 2시간마다 자동)

지키는 것: 읽기만 한다(저장·전송·삭제 단추는 누르지 않음) / 아이디·비밀번호는 환경변수에서만 읽고
어디에도 출력하지 않음(길이만 확인) / 결과는 out/ 폴더에만 저장(.gitignore) / 화면 출력은 가린 이름만.
"""
import os, sys, re, time, json, shutil, signal, subprocess, urllib.request, csv, datetime
from pathlib import Path

BASE = "https://az.azlife.kr"
PORT = int(os.environ.get("AZ_PORT", "9224"))
HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
PROFILE = OUT / "chrome_profile"
PIDFILE = OUT / "chrome.pid"
DEBUG = OUT / "debug"
AUTO_ON = OUT / "auto_on.txt"     # 자동설정을 켜 두면 생김 → 수동 동기화 끝나도 크롬을 끄지 않음(세션 유지)


def say(msg):
    try:
        print(msg, flush=True)
    except Exception:      # pythonw(창 없음)로 돌 때는 출력할 곳이 없음
        pass


# ---------------------------------------------------------------- 자동 모드 (동기화 전용 PC)
AUTO = [False]                       # True 면 절대 묻지 않음(input/getpass 금지)


def log(msg):
    """자동 실행 기록 — out/auto_log.txt (최근 800줄만)"""
    try:
        OUT.mkdir(exist_ok=True)
        f = OUT / "auto_log.txt"
        lines = f.read_text(encoding="utf-8").splitlines()[-799:] if f.exists() else []
        lines.append(f"{datetime.datetime.now():%m-%d %H:%M} " + " ".join(str(msg).split())[:300])
        f.write_text("\n".join(lines) + "\n", encoding="utf-8")
    except Exception:
        pass


def lock(max_age_min=40):
    """동시에 두 개가 크롬을 만지지 않게. 이미 돌고 있으면 False"""
    OUT.mkdir(exist_ok=True)
    f = OUT / "az.lock"
    if f.exists() and (time.time() - f.stat().st_mtime) < max_age_min * 60:
        return False
    f.write_text(f"{os.getpid()} {datetime.datetime.now():%H:%M}")
    return True


def unlock():
    try:
        (OUT / "az.lock").unlink()
    except Exception:
        pass


def notify(kind, detail=""):
    """에즈 로그인 풀림 등 → 파워지점 앱으로 운영자·총무 폰 알림 (같은 알림은 3시간에 한 번, 밤에는 안 보냄)"""
    now = datetime.datetime.now()
    state_f = OUT / "alert_sent.json"
    try:
        state = json.loads(state_f.read_text(encoding="utf-8")) if state_f.exists() else {}
    except Exception:
        state = {}
    if not (7 <= now.hour < 21):
        log(f"알림 보류(밤): {kind}"); return
    last = state.get(kind, 0)
    if time.time() - last < 3 * 3600:
        return
    try:
        import powerfc_sync
        token = powerfc_sync.quiet_token()
        if not token:
            log("알림 못 보냄: 앱 로그인 필요(3_앱로그인_다시하기)"); return
        c = powerfc_sync.cfg()
        body = json.dumps({"action": "sync_alert", "kind": kind, "detail": detail[:200]}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(c["url"].rstrip("/") + "/functions/v1/daily-notify", data=body, method="POST",
                                     headers={"apikey": c["key"], "Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            res = r.read().decode("utf-8")[:200]
        state[kind] = time.time()
        OUT.mkdir(exist_ok=True); state_f.write_text(json.dumps(state), encoding="utf-8")
        log(f"알림 보냄: {kind} {res}")
    except Exception as e:
        log(f"알림 실패: {kind} {str(e)[:150]}")


def mask_name(n):
    n = (n or "").strip()
    if len(n) <= 1:
        return n
    return n[0] + "○" * (len(n) - 2) + n[-1] if len(n) > 2 else n[0] + "○"


# ---------------------------------------------------------------- 환경 확인
AZ_CFG = HERE / "az_config.json"   # 아이디·이름만 저장(비밀번호는 저장하지 않음). 깃허브에 올라가지 않음


def load_cfg():
    try:
        return json.loads(AZ_CFG.read_text(encoding="utf-8"))
    except Exception:
        return {}


def need_env():
    cfg = load_cfg()
    ident = os.environ.get("AZ_ID", "") or cfg.get("id", "")
    pw = os.environ.get("AZ_PW", "")
    if not ident:
        say("✋ 아이디가 없어요. 먼저 `python az.py 설정` 을 한 번 실행해 주세요.")
        sys.exit(1)
    if not pw:   # 환경변수에 없으면 매번 숨김 입력(화면에 안 보이고 어디에도 저장 안 됨)
        import getpass
        pw = getpass.getpass("에즈 비밀번호(입력해도 화면에 안 보여요): ")
    if not pw:
        say("✋ 비밀번호가 비어 있어요."); sys.exit(1)
    return ident, pw


def get_my_name():
    name = os.environ.get("AZ_NAME", "").strip() or load_cfg().get("name", "").strip()
    if not name:
        name = input("에즈 표의 '모집인' 칸에 찍히는 내 이름(예: 홍길동): ").strip()
    if not name:
        say("이름이 필요해요."); sys.exit(1)
    return name


# ---------------------------------------------------------------- 크롬 띄우기
def find_chrome():
    cands = [
        os.environ.get("AZ_CHROME", ""),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        shutil.which("google-chrome") or "", shutil.which("chromium") or "", shutil.which("chromium-browser") or "",
    ]
    for c in cands:
        if c and os.path.exists(c):
            return c
    return None


def port_open():
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/version", timeout=1.5)
        return True
    except Exception:
        return False


def ensure_chrome():
    OUT.mkdir(exist_ok=True); PROFILE.mkdir(parents=True, exist_ok=True)
    if port_open():
        return
    exe = find_chrome()
    if not exe:
        say("✋ 크롬을 못 찾았어요. 크롬을 설치하거나, 환경변수 AZ_CHROME 에 chrome 실행 파일 경로를 넣어 주세요.")
        sys.exit(1)
    proc = subprocess.Popen([exe, f"--remote-debugging-port={PORT}", f"--user-data-dir={PROFILE}",
                             "--no-first-run", "--no-default-browser-check", "about:blank"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    PIDFILE.write_text(str(proc.pid))  # 띄우자마자 pid 기록
    t0 = time.time()
    while time.time() - t0 < 180:      # 3분 안에 포트가 안 열리면 끄고 안내
        if port_open():
            return
        time.sleep(1)
    kill_chrome()
    say("✋ 크롬이 3분 안에 준비되지 않아 껐어요. 열려 있는 크롬을 모두 닫고 다시 해 주세요.")
    sys.exit(1)


def kill_chrome():
    if PIDFILE.exists():
        try:
            pid = int(PIDFILE.read_text())
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
            else:
                os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
        PIDFILE.unlink(missing_ok=True)


# ---------------------------------------------------------------- 페이지 도우미
DIALOGS = []          # 에즈가 띄운 알림창 글자(진단용)
LOGIN_MODE = [False]  # 로그인 단계에서만 '중복 접속' 확인창을 수락


def attach(pw):
    browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{PORT}")
    ctx = browser.contexts[0] if browser.contexts else browser.new_context()

    def on_dialog(d):               # 읽기만일 땐 확인창을 닫는다(취소). 로그인 중 '중복 접속' 확인창만 수락
        msg = (getattr(d, "message", "") or "").strip()
        DIALOGS.append(msg)
        try:
            if (re.search(r"연장", msg) and d.type == "confirm") or (LOGIN_MODE[0] and d.type in ("confirm", "alert") and re.search(r"로그인|접속|세션|중복|사용\s*중", msg) \
                    and not re.search(r"비밀번호|틀|오류|잠김|실패", msg)):
                say(f"   [에즈 알림] {msg[:120]} → '확인' 눌렀어요")
                d.accept()
            else:
                if msg:
                    say(f"   [에즈 알림] {msg[:120]}")
                d.dismiss()
        except Exception:
            pass

    for p in ctx.pages:
        p.on("dialog", on_dialog)
    ctx.on("page", lambda p: p.on("dialog", on_dialog))
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    return browser, ctx, page


def snap(page, tag):
    try:
        DEBUG.mkdir(parents=True, exist_ok=True)
        f = DEBUG / f"{tag}_{datetime.datetime.now():%H%M%S}.png"
        page.screenshot(path=str(f))
        say(f"   (화면 캡처 저장: {f} — 고객 정보가 보일 수 있으니 이 파일은 남에게 보내지 마세요)")
    except Exception:
        pass


def is_login_page(page):
    try:
        return "/login" in page.url or page.locator("input[type=password]").first.is_visible(timeout=800)
    except Exception:
        return "/login" in page.url


def type_into(loc, text):
    loc.click()
    try:
        loc.fill(text)
    except Exception:
        pass
    if (loc.input_value() or "") != text:       # fill 이 안 먹으면 클릭 뒤 type
        loc.fill("")
        loc.type(text, delay=30)
    return len(loc.input_value() or "")


# ---------------------------------------------------------------- 로그인
def find_cert_button(page):
    """인증번호 요청 단추 찾기 — 글자가 조금 달라도(받기/요청/발송/전송) 찾는다."""
    tries = [
        page.get_by_text(re.compile(r"인증\s*번호\s*(받기|요청|발송|전송)")),
        page.get_by_text(re.compile(r"인증.*(받기|요청|발송|전송)")),
        page.locator("button:visible:has-text('인증'), a:visible:has-text('인증'), input[type=button][value*='인증'], input[type=submit][value*='인증'], [role=button]:has-text('인증')"),
    ]
    for loc in tries:
        for i in range(min(loc.count(), 5)):
            el = loc.nth(i)
            try:
                if el.is_visible():
                    return el
            except Exception:
                pass
    return None


def dump_page_controls(page):
    """화면의 단추·링크·입력 칸을 글자/속성만 출력(입력한 값은 출력하지 않음)."""
    try:
        info = page.evaluate("""() => {
          const vis = e => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width>0 && r.height>0 && st.visibility!=='hidden' && st.display!=='none'; };
          const out = [];
          document.querySelectorAll('button, a, input, select, [role=button], [onclick]').forEach(e => {
            if (!vis(e)) return;
            const t = (e.tagName||'').toLowerCase();
            const label = (e.innerText || e.getAttribute('value') || '').trim().replace(/\\s+/g,' ').slice(0,40);
            if (t === 'input' && !['button','submit'].includes((e.type||'').toLowerCase()))
              out.push(`입력칸 type=${e.type||'text'} name=${e.name||''} id=${e.id||''} placeholder=${e.placeholder||''}`);
            else out.push(`${t} "${label}" id=${e.id||''} class=${(e.className||'').toString().slice(0,30)}`);
          });
          return out.slice(0, 40);
        }""")
        for line in info:
            say("   · " + line)
    except Exception as ex:
        say(f"   (목록을 읽지 못함: {ex})")

def code_box(page, ident):
    """인증번호 입력 칸(아이디 칸이 아닌 보이는 글자 칸)."""
    for sel in ["input[placeholder*='인증']", "input[name*='auth' i]", "input[name*='cert' i]", "input[name*='otp' i]", "input[name*='sms' i]", "input[maxlength='6']:visible"]:
        loc = page.locator(sel).first
        try:
            if loc.count() and loc.is_visible():
                return loc
        except Exception:
            pass
    cands = page.locator("input[type=text]:visible, input[type=tel]:visible, input[type=number]:visible, input:not([type]):visible")
    for i in range(cands.count()):
        try:
            if cands.nth(i).input_value() != ident:
                return cands.nth(i)
        except Exception:
            pass
    return None


def login(page, ident, pw_):
    LOGIN_MODE[0] = True
    try:
        return _login(page, ident, pw_)
    finally:
        LOGIN_MODE[0] = False


def _login(page, ident, pw_):
    page.goto(f"{BASE}/login", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(1500)
    if not is_login_page(page):
        say("✅ 이미 로그인돼 있어요.")
        return True
    pwbox = page.locator("input[type=password]").first
    if not pwbox.is_visible():
        say("✋ 비밀번호 칸이 안 보여요. 로그인 화면이 열리지 않은 것 같아요.")
        snap(page, "login_nopw"); return False
    idbox = page.locator("input[type=text]:visible, input[type=tel]:visible, input[type=email]:visible, input:not([type]):visible").first
    n1 = type_into(idbox, ident)
    n2 = type_into(pwbox, pw_)
    say(f"   입력 확인(길이만): 아이디 {n1}자 · 비밀번호 {n2}자")
    if n1 != len(ident) or n2 != len(pw_):
        say("✋ 입력한 길이가 환경변수와 달라요. 다시 시도하거나 알려 주세요."); snap(page, "login_len"); return False
    btn = find_cert_button(page)
    if btn is None:
        # 새 화면: [로그인]을 먼저 누르면 인증번호 단계가 나온다
        lb = page.get_by_role("button", name=re.compile(r"로그인")).first
        if not lb.count():
            lb = page.locator("button:visible:has-text('로그인'), input[type=submit]:visible, a:visible:has-text('로그인')").first
        if not lb.count():
            say("✋ [로그인] 단추를 못 찾았어요. 지금 화면에 보이는 단추/칸 목록(글자만, 입력값 제외):")
            dump_page_controls(page); snap(page, "login_nobtn"); return False
        lb.click(no_wait_after=True)
        say("   [로그인]을 눌렀어요. 인증번호 단계를 기다려요…")
        t0 = time.time()
        while time.time() - t0 < 20:
            page.wait_for_timeout(1000)
            if "/login" not in page.url and not page.locator("input[type=password]:visible").count():
                say("✅ 로그인됐어요(인증번호 없이)."); return True
            btn = find_cert_button(page)
            if btn is not None or code_box(page, ident) is not None:
                break
        if code_box(page, ident) is None and btn is not None:   # 번호가 자동으로 안 가는 화면이면 '받기'를 누른다
            try:
                btn.click(); page.wait_for_timeout(1500)
            except Exception:
                pass
        if code_box(page, ident) is None:
            if DIALOGS:
                say("✋ 에즈가 띄운 알림: " + " / ".join(m[:100] for m in DIALOGS[-3:]))
            say("✋ [로그인]을 눌렀는데 인증번호 칸이 안 나왔어요. 아이디·비밀번호가 틀렸거나 화면이 또 바뀐 것 같아요. 보이는 단추/칸 목록:")
            dump_page_controls(page); snap(page, "login_nocert"); return False
    else:
        btn.click()
    say("📱 폰으로 인증번호(6자리)가 가는 중이에요.")
    for attempt in range(3):
        code = input("폰으로 온 6자리 인증번호를 입력하세요 (두 통이 왔다면 나중에 온 번호): ").strip()
        if not re.fullmatch(r"\d{4,8}", code):
            say("숫자만 입력해 주세요."); continue
        codebox = code_box(page, ident)
        if codebox is None:
            say("✋ 인증번호 입력 칸을 못 찾았어요."); snap(page, "login_nocode"); return False
        type_into(codebox, code)
        sub = None
        for pat in (r"^\s*(확인|인증\s*확인|인증하기)\s*$", r"로그인", r"확인"):   # '재전송'·'받기' 단추는 누르지 않음
            loc = page.get_by_role("button", name=re.compile(pat))
            for i in range(loc.count()):
                t = (loc.nth(i).inner_text() or "")
                if loc.nth(i).is_visible() and not re.search(r"재|받기|요청|발송|전송|취소", t):
                    sub = loc.nth(i); break
            if sub is not None:
                break
        if sub is not None:
            sub.click(no_wait_after=True)  # 다음 화면을 기다리지 않음
        else:
            codebox.press("Enter")
        t0 = time.time()
        while time.time() - t0 < 60:  # 60초 동안 번호를 또 묻지 않음
            page.wait_for_timeout(1000)
            if not is_login_page(page):
                say("✅ 로그인됐어요."); return True
        say("⚠️ 60초 안에 로그인 화면을 벗어나지 못했어요. 번호가 틀렸을 수 있어요(두 통이 왔다면 다른 번호를 시도).")
    snap(page, "login_fail")
    return False


def ensure_login(page):
    page.goto(f"{BASE}/contract/contractlist", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(1500)
    if is_login_page(page):
        if AUTO[0]:                      # 자동 실행: 사람이 없으니 묻지 않고 알림만
            say("✋ 에즈 로그인이 풀려 있어요 → 알림 보내고 끝"); log("로그인 풀림 → 알림")
            notify("login")
            return False
        ident, pw_ = need_env()          # 로그인이 필요할 때만 비밀번호를 묻는다
        return login(page, ident, pw_)
    return True


# ---------------------------------------------------------------- 표 읽기
HINT = "모집인"   # 이 글자가 머리글에 있는 표를 계약목록으로 본다


def table_summary(page):
    """보이는 표들의 머리글(앞 8칸)과 줄 수 — 막혔을 때 보여 주기용(내용 아님)."""
    out = []
    tables = page.locator("table")
    for i in range(tables.count()):
        t = tables.nth(i)
        try:
            if not t.is_visible():
                continue
            hs = [h.replace(" ", "") for h in read_headers(t)][:8]
            out.append(f"표{i + 1}: 줄 {t.locator('tbody tr').count()}개 · 머리글 {hs}")
        except Exception:
            pass
    return out


def best_table(page, wait_s=0):
    """보이는 표 중 줄이 가장 많은 것. wait_s 초까지 기다려 본다(화면이 다시 그려지는 중일 수 있음)."""
    t0 = time.time()
    while True:
        t = _best_table_now(page)
        if t is not None or time.time() - t0 >= wait_s:
            return t
        page.wait_for_timeout(500)


def _best_table_now(page):
    """머리글에 '모집인'이 있는 표를 우선, 없으면 줄이 가장 많은 표."""
    tables0 = page.locator("table")
    for i in range(tables0.count()):
        t = tables0.nth(i)
        try:
            if t.is_visible() and HINT in "".join(read_headers(t)) and t.locator("tbody tr").count() > 0:
                return t
        except Exception:
            pass
    best, cnt = None, -1
    tables = page.locator("table")
    for i in range(tables.count()):
        t = tables.nth(i)
        try:
            if not t.is_visible():
                continue
            c = t.locator("tbody tr").count()
            if c > cnt:
                best, cnt = t, c
        except Exception:
            pass
    return best


def read_headers(t):
    # 한 번에 읽기(칸마다 따로 읽으면 매우 느림)
    hs = t.evaluate("""t => { let c = t.querySelectorAll('thead th'); if (!c.length) { const r = t.querySelector('tr'); c = r ? r.querySelectorAll('th,td') : []; }
                          return Array.from(c).map(e => e.innerText) }""")
    return [re.sub(r"\s+", " ", h).strip() for h in hs]


def read_rows(t):
    # 표 전체를 브라우저 안에서 한 번에 꺼낸다 (100줄 × 24칸을 2,400번 따로 읽던 것을 1번으로)
    data = t.evaluate("""t => Array.from(t.querySelectorAll('tbody tr')).map(tr => Array.from(tr.querySelectorAll('td')).map(td => td.innerText))""")
    rows = []
    for cells in data:
        cells = [re.sub(r"\s+", " ", c).strip() for c in cells]
        if cells and any(cells):
            rows.append(cells)
    return rows


def first_row(t):
    return t.evaluate("""t => { const tr = t.querySelector('tbody tr'); return tr ? Array.from(tr.querySelectorAll('td')).map(td => td.innerText.replace(/\\s+/g, ' ').trim()) : null }""")


def set_page_size_max(page):
    """쪽 크기를 가장 큰 값으로. 검색 뒤 30으로 돌아가는 일이 있어 여러 번 호출한다."""
    sels = page.locator("select:visible")
    for i in range(sels.count()):
        s = sels.nth(i)
        vals = s.locator("option").evaluate_all("els => els.map(e => e.value)")
        nums = [(int(re.sub(r'\D', '', v)), v) for v in vals if re.sub(r'\D', '', v)]
        if nums and {10, 30} & {n for n, _ in nums} and max(n for n, _ in nums) > 30:
            s.select_option(max(nums)[1])
            page.wait_for_timeout(1200)
            return True
    return False


def next_button(page):
    """다음 쪽 단추. 표보다 늦게 그려지는 날이 있어 1.5초씩 3번 더 찾고 나서 '끝'."""
    cands = ["li.next:not(.disabled) a", ".paginate_button.next:not(.disabled)", "a[aria-label='Next']:not(.disabled)",
             "a:has-text('»'):visible", "a:has-text('다음'):visible", "button:has-text('다음'):visible"]
    for tries in range(4):
        for sel in cands:
            loc = page.locator(sel).first
            try:
                if loc.count() and loc.is_visible():
                    cls = (loc.get_attribute("class") or "") + (loc.evaluate("e => e.parentElement && e.parentElement.className") or "")
                    if "disabled" not in cls:
                        return loc
            except Exception:
                pass
        if tries < 3:
            page.wait_for_timeout(1500)
    return None


def page_info(page):
    """화면 아래의 '전체 N건' 같은 글귀와 쪽 이동 단추(글자만)를 모아 보여 준다."""
    out = []
    try:
        body = page.inner_text("body")
        for m in re.finditer(r"(전체|총)\s*[\d,]+\s*(건|개|줄)|[\d,]+\s*건\s*중|Showing[^\n]{0,60}|[\d,]+\s*/\s*[\d,]+\s*(쪽|페이지)?", body):
            out.append(m.group(0).strip())
    except Exception:
        pass
    ctrls = []
    try:
        els = page.locator("a:visible, button:visible, li:visible")
        for i in range(min(els.count(), 400)):
            t = re.sub(r"\s+", "", els.nth(i).inner_text() or "")
            if t and (t.isdigit() or t in ("«", "»", "‹", "›", "<", ">", "다음", "이전", "처음", "마지막", "Next", "Prev", "Previous", "First", "Last", "...", "…")):
                cls = (els.nth(i).get_attribute("class") or "")[:20]
                ctrls.append(f"{t}({cls})" if cls else t)
    except Exception:
        pass
    return out[:6], ctrls[:25]


def go_next_page(page, n):
    """n 쪽(현재 쪽 + 1)으로 이동. 같은 묶음 안에 n 번 단추가 있으면 그것을, 없으면 » (다음 묶음)을 누른다.
    표보다 늦게 그려지는 날이 있어 1.5초씩 3번 더 찾고 나서 '끝'으로 본다."""
    for tries in range(4):
        arrow = None
        for sel in ("a:visible:has-text('»')", "button:visible:has-text('»')", "span:visible:has-text('»')", "li:visible:has-text('»')"):
            loc = page.locator(sel).first
            if loc.count():
                arrow = loc; break
        if arrow is None:
            arrow = page.locator("a:visible:has-text('»')").first   # 없는 경우(count 0) 그대로 아래에서 처리
        container = None
        try:
            if arrow.count():
                for xp in ("xpath=ancestor::ul[1]", "xpath=ancestor::nav[1]", "xpath=ancestor::*[2]"):
                    c = arrow.locator(xp)
                    if c.count():
                        container = c.first; break
        except Exception:
            container = None
        if container is not None:
            num = container.locator("a, button").filter(has_text=re.compile(rf"^\s*{n}\s*$"))
            try:
                if num.count():
                    num.first.click(no_wait_after=True); return "번호"
            except Exception:
                pass
            try:
                cls = (arrow.get_attribute("class") or "") + (arrow.evaluate("e => e.parentElement ? e.parentElement.className : ''") or "")
                if "disabled" not in cls:
                    arrow.click(no_wait_after=True); return "묶음"
            except Exception:
                pass
        else:  # » 가 없는 경우(마지막 묶음): 쪽 번호 목록에서 n 번을 찾고, 없으면 예전 방식(다음/Next 단추)
            conts = page.locator("ul:visible, nav:visible")
            for ci in range(min(conts.count(), 12)):
                try:
                    num = conts.nth(ci).locator("a, button").filter(has_text=re.compile(rf"^\s*{n}\s*$"))
                    if num.count():
                        num.first.click(no_wait_after=True); return "번호"
                except Exception:
                    pass
            for sel in ["li.next:not(.disabled) a", ".paginate_button.next:not(.disabled)", "a[aria-label='Next']:not(.disabled)", "a:visible:has-text('다음')", "button:visible:has-text('다음')"]:
                loc = page.locator(sel).first
                try:
                    if loc.count() and loc.is_visible():
                        loc.click(no_wait_after=True); return "다음"
                except Exception:
                    pass
        if tries < 3:
            page.wait_for_timeout(1500)
    return None


def row_date(headers, r):
    dcol = next((i for i, h in enumerate(headers) if "계약일" in h), None)
    if dcol is None or dcol >= len(r):
        return None
    m = re.match(r"\d{4}-\d{2}-\d{2}", r[dcol])
    return m.group(0) if m else None


def cutoff_date(months):
    today = datetime.date.today()
    y, m = today.year, today.month - (months - 1)
    while m <= 0:
        m += 12; y -= 1
    return datetime.date(y, m, 1).isoformat()


def read_all_pages(page, max_pages=500, months=None):
    """현재 표를 쪽 넘기며 읽는다. months 가 있으면 그 개월 수보다 오래된 쪽이 2번 연속 나오면 멈춘다."""
    headers, rows, seen = None, [], set()
    prev_last, reason, old_streak = None, "마지막 쪽까지 읽음", 0
    cutoff = cutoff_date(months) if months else None
    for pg in range(1, max_pages + 1):
        t = best_table(page, wait_s=(0 if pg == 1 else 10))
        if t is None:
            reason = f"{pg}쪽에서 표를 찾지 못함(10초 기다림)"; break
        if headers is None:
            headers = read_headers(t)
        cur = read_rows(t)
        if not cur:
            reason = "빈 쪽에서 멈춤"; break
        if prev_last is not None and cur[-1] == prev_last:
            reason = "다음 쪽으로 넘겼는데 마지막 줄이 그대로여서 멈춤"; break
        for r in cur:
            k = tuple(r)
            if k not in seen:
                seen.add(k); rows.append(r)
        prev_last = cur[-1]
        if cutoff:
            ds = [d for d in (row_date(headers, r) for r in cur) if d]
            old_streak = old_streak + 1 if ds and max(ds) < cutoff else 0
            if old_streak >= 2:
                reason = f"최근 {months}개월({cutoff}~)을 넘어서 멈춤"; break
        if pg % 5 == 0:
            say(f"   … {pg}쪽까지 읽음 ({len(rows)}줄)")
        first_before = cur[0]
        how = go_next_page(page, pg + 1)
        if how is None:
            break
        t0 = time.time(); changed = False
        while time.time() - t0 < 10:   # 표 첫 줄이 바뀔 때까지(최대 10초)
            page.wait_for_timeout(400)
            tt = _best_table_now(page)
            try:
                if tt is not None:
                    fr = first_row(tt)
                    if fr and fr != first_before:
                        changed = True; break
            except Exception:
                pass
        if not changed:
            reason = f"{pg + 1}쪽으로 넘겼는데 표가 바뀌지 않아 멈춤"; break
    else:
        reason = f"{max_pages}쪽에서 멈춤(상한)"
    return headers or [], rows, reason


def fix_row_len(headers, rows):
    """줄이 머리글보다 짧으면(예: 신계약표 No 칸 없음) 앞에 빈 칸을 넣어 맞춘다."""
    out = []
    for r in rows:
        if len(r) < len(headers):
            r = [""] * (len(headers) - len(r)) + r
        out.append(r)
    return out


def set_date_range(page, start="2000-01-01"):
    today = datetime.date.today().isoformat()
    dates = page.locator("input[type=date]:visible")
    if dates.count() >= 2:
        dates.nth(0).fill(start); dates.nth(1).fill(today); return True
    txt = page.locator("input[placeholder*='YYYY' i]:visible, input.datepicker:visible, input[name*='date' i]:visible")
    if txt.count() >= 2:
        for i, v in ((0, start), (1, today)):
            txt.nth(i).click(); txt.nth(i).fill(v)
        return True
    return False


def run_search(page):
    sels = ["button:visible:has-text('검색')", "a:visible:has-text('검색')", "input[type=button][value*='검색']", "input[type=submit][value*='검색']",
            "[role=button]:visible:has-text('검색')", "button:visible:has-text('조회')", "a:visible:has-text('조회')", "input[type=submit][value*='조회']"]
    for sel in sels:
        b = page.locator(sel).first
        try:
            if b.count() and b.is_visible():
                b.click(no_wait_after=True); page.wait_for_timeout(2000); return True
        except Exception:
            pass
    return False


def collect_contracts(page, months=None):
    page.goto(f"{BASE}/contract/contractlist", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(2000)
    if is_login_page(page):
        say("✋ 세션이 풀렸어요(30분). `python az.py 로그인` 을 다시 해 주세요."); return None
    ok_date = set_date_range(page)
    if not ok_date:
        say("⚠️ 계약일 입력 칸을 못 찾아 기본 기간(최근 1년)으로 읽어요.")
    searched = run_search(page) if ok_date else False
    if ok_date and not searched:
        say("⚠️ [검색] 단추를 못 찾았어요.")
    big = set_page_size_max(page)
    if big:  # 검색 뒤 30으로 되돌아갈 수 있어 한 번 더 확인
        set_page_size_max(page)
    t = best_table(page, wait_s=10)
    if t is None or not HINT in "".join(read_headers(t)) or t.locator("tbody tr").count() == 0:
        say("⚠️ 전체기간 검색 결과가 비어 있어요. 화면에 보이는 표:")
        for line in table_summary(page):
            say("   · " + line)
        say("   → 기본 기간(최근 1년)으로 다시 읽어 볼게요.")
        page.goto(f"{BASE}/contract/contractlist", wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(2500)
        ok_date = False
        big = set_page_size_max(page)
    headers, rows, reason = read_all_pages(page, months=months)
    say(f"   읽는 중 완료: {len(rows)}줄 ({reason})")
    return headers, fix_row_len(headers, rows), reason, ok_date, big


# ---------------------------------------------------------------- 명령
def cmd_login():
    ensure_chrome()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, ctx, page = attach(pw)
        ok = ensure_login(page)
        say("연결 끝." if ok else "로그인에 실패했어요. 위 안내를 보시고 다시 `python az.py 로그인` 해 주세요.")


def cmd_check():
    name = get_my_name()
    ensure_chrome()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, ctx, page = attach(pw)
        if not ensure_login(page):
            return
        months = int(os.environ.get('AZ_MONTHS', '6'))
        say(f"최근 {months}개월 계약만 읽어요 (바꾸려면 set AZ_MONTHS=12 처럼 입력)")
        res = collect_contracts(page, months=months)
        if res is None:
            return
        headers, rows, reason, ok_date, big = res
        if "모집인" not in headers:
            say(f"✋ 표 머리글에서 '모집인' 칸을 못 찾았어요. 찾은 머리글: {headers}")
            for line in table_summary(page):
                say("   · " + line)
            snap(page, "no_recruiter"); return
        ri = headers.index("모집인")
        mine = [r for r in rows if r[ri].strip() == name]
        OUT.mkdir(exist_ok=True)
        for fname, data in (("계약목록_전체.csv", rows), ("계약목록_내것.csv", mine)):
            with open(OUT / fname, "w", newline="", encoding="utf-8-sig") as f:
                w = csv.writer(f); w.writerow(headers); w.writerows(data)
        say("")
        say("───── 연결 확인 결과 ─────")
        say(f"읽은 줄: {len(rows)}줄 · 모집인='{mask_name(name)}' 인 줄: {len(mine)}줄")
        dcol = next((h for h in headers if "계약일" in h), None)
        if dcol:
            di = headers.index(dcol)
            ds = sorted(r[di] for r in rows if re.match(r"\d{4}-\d{2}-\d{2}", r[di]))
            if ds:
                say(f"계약일 범위: {ds[0]} ~ {ds[-1]}")
        dcol2 = next((h for h in headers if "계약일" in h), None)
        if dcol2:
            from collections import Counter
            di2 = headers.index(dcol2)
            cnt = Counter(r[di2][:7] for r in mine if re.match(r"\d{4}-\d{2}", r[di2]))
            say("내 계약 월별 건수: " + " · ".join(f"{k} {v}건" for k, v in sorted(cnt.items(), reverse=True)))
        if "수금인" in headers:
            si = headers.index("수금인")
            other = [r for r in mine if r[si].strip() and r[si].strip() != name]
            say(f"수금인 칸이 있어요 — 내가 모집만 하고 수금은 다른 사람인 계약: {len(other)}줄 (이것도 내 것으로 칠지 알려 주세요)")
        if "담당 FC" in headers:
            say("※ '담당 FC' 칸은 쓰지 않고 '모집인' 칸으로만 걸렀어요.")
        say(f"쪽 크기 최대로 바꿈: {'예' if big else '못 찾음(30줄씩 읽음)'} · 계약일 전체기간 입력: {'예' if ok_date else '못 함(최근 1년)'}")
        say(f"멈춘 이유: {reason}")
        info, ctrls = page_info(page)
        say(f"화면의 건수 글귀: {info if info else '못 찾음'}")
        say(f"쪽 이동 단추: {ctrls if ctrls else '못 찾음'}")
        say(f"저장 위치: {OUT / '계약목록_전체.csv'} (고객 정보 포함 — 깃허브·채팅에 올리지 마세요)")
        if len(rows) == 0 or len(mine) == 0:
            snap(page, "empty_result")


def cmd_diag():
    """로그인 화면에 무엇이 보이는지 글자만 출력(아이디/비밀번호는 넣지 않음)."""
    ensure_chrome()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, ctx, page = attach(pw)
        target = sys.argv[2] if len(sys.argv) > 2 else "로그인"
        url = {"로그인": "/login", "계약목록": "/contract/contractlist"}.get(target, "/login")
        page.goto(f"{BASE}{url}", wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(2500)
        say(f"주소: {page.url}")
        dump_page_controls(page)
        for line in table_summary(page):
            say("   · " + line)



# ---------------------------------------------------------------- 급여계산기(Supabase) 동기화
SB_CFG = HERE / "sb_config.json"


def sb_cfg():
    if SB_CFG.exists():
        d = json.loads(SB_CFG.read_text(encoding="utf-8"))
        return d["url"].rstrip("/"), d["key"]
    url, key = os.environ.get("AZ_SB_URL", ""), os.environ.get("AZ_SB_KEY", "")
    if not url or not key:
        say("✋ 급여계산기 연결 값(sb_config.json)이 없어요. az 폴더에 sb_config.json 을 넣어 주세요."); sys.exit(1)
    return url.rstrip("/"), key


def sb_req(method, path, body=None, extra=None):
    url, key = sb_cfg()
    hdr = {"apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json"}
    hdr.update(extra or {})
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url + path, data=data, method=method, headers=hdr)
    with urllib.request.urlopen(req, timeout=40) as r:
        txt = r.read().decode("utf-8")
    return json.loads(txt) if txt.strip() else None


def kv_get(key, default):
    from urllib.parse import quote
    rows = sb_req("GET", f"/rest/v1/kv_store?key=eq.{quote('salary:' + key, safe=':')}&select=value")
    return rows[0]["value"] if rows else default


def kv_put(key, value):
    sb_req("POST", "/rest/v1/kv_store?on_conflict=key", {"key": "salary:" + key, "value": value},
           {"Prefer": "resolution=merge-duplicates,return=minimal"})


def _n(s):
    return re.sub(r"\s+", "", str(s or ""))


def find_col(headers, *names):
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
    return int(re.sub(r"[^\d]", "", str(s or "")) or 0)


def mask_insured(n):
    n = (n or "").strip()
    return n if len(n) <= 1 else (n[0] + "○" + n[-1] if len(n) > 2 else n[0] + "○")


def new_id():
    import random, string
    b36 = ""
    x = int(time.time() * 1000)
    while x:
        b36 = "0123456789abcdefghijklmnopqrstuvwxyz"[x % 36] + b36; x //= 36
    return b36 + "".join(random.choice("0123456789abcdefghijklmnopqrstuvwxyz") for _ in range(5))


def match_product(name, month, products):
    """사이트와 같은 규칙: 공백 제거 후 같거나 서로 포함. 적용월이 계약월 이하인 것 중 가장 최근 버전."""
    k = _n(name)
    cands = [p for p in products if _n(p.get("name")) == k] + \
            [p for p in products if k and _n(p.get("name")) and (k in _n(p["name"]) or _n(p["name"]) in k)]
    if not cands:
        return None, False
    withem = [(p.get("effectiveMonth") or "0000-00", p) for p in cands]
    elig = sorted([x for x in withem if x[0] <= month], key=lambda x: x[0], reverse=True)
    pool = elig if elig else sorted(withem, key=lambda x: x[0])
    top_em = pool[0][0]
    group = [p for em, p in pool if em == top_em]
    distinct = {(p.get("period") or "", float(p.get("rate") or 100)) for p in group}
    return group[0], len(distinct) > 1


def build_plan(headers, rows, members, products, contracts, months, today=None, include_pending=True):
    today = today or datetime.date.today()
    c = {k: find_col(headers, *v) for k, v in dict(
        rec=("모집인",), kind=("계약종류",), prod=("보험상품", "상품명"), prem=("보험료",), date=("계약일자", "계약일"),
        ins=("보험사", "제휴사"), no=("증권번호",), who=("계약자",), stat=("계약상태",), canp=("CANP",)).items()}
    need = [k for k in ("rec", "kind", "prem", "date", "no") if c[k] is None] + ([] if (c["prod"] is not None) else ["prod"])
    if need:
        raise ValueError(f"필요한 칸을 못 찾았어요: {need} / 찾은 머리글: {headers}")
    cutoff = cutoff_date(months)
    by_name = {m["name"]: m for m in members}
    existing = {x["azKey"]: x for x in contracts if x.get("azKey")}
    manual = [x for x in contracts if not x.get("azKey")]
    used_manual = set()
    plan = dict(new=[], adopt=[], same=0, link_updates=[], cancelled_now=[], skipped=dict(철회=0, 기간밖=0, 본인계약=0, 팀원아님=0), 팀원아님_이름={}, 미결=0,
                needs_rate=[], cutoff=cutoff)
    get = lambda r, k: (r[c[k]].strip() if c[k] is not None and c[k] < len(r) else "")
    for r in rows:
        name, status = get(r, "rec"), get(r, "stat")
        dt = re.match(r"\d{4}-\d{2}-\d{2}", get(r, "date"))
        if not dt:
            continue
        date = dt.group(0); month = date[:7]
        key = get(r, "no")
        if key in existing:   # 이미 연결된 계약: 계약일자·상태만 최신으로
            ex = existing[key]
            if ex.get("contractDate") != date or ex.get("azStatus") != status:
                plan["link_updates"].append((ex["id"], date, status))
        if status == "철회":
            if key in existing:
                plan["cancelled_now"].append(existing[key])
            plan["skipped"]["철회"] += 1; continue
        if date < cutoff:
            plan["skipped"]["기간밖"] += 1; continue
        if name not in by_name:
            plan["skipped"]["팀원아님"] += 1; plan["팀원아님_이름"][name] = plan["팀원아님_이름"].get(name, 0) + 1; continue
        if get(r, "who") and get(r, "who") == name:
            plan["skipped"]["본인계약"] += 1; continue
        if status == "미결":
            plan["미결"] += 1
            if not include_pending:
                continue
        if key in existing:
            plan["same"] += 1; continue
        m = by_name[name]
        life = get(r, "kind") == "생보"
        prem = to_int(get(r, "prem"))
        day = int(date[8:10])
        entry = dict(id=new_id(), memberId=m["id"], month=month, week=min(-(-day // 7), 5), type="life" if life else "damage",
                     productName=None, rate=100, period=None, insurer=None, insured=mask_insured(get(r, "who")), premium=prem,
                     createdAt=int(time.time() * 1000), azKey=key, azStatus=status, contractDate=date)
        # 수기로 이미 입력해 둔 같은 계약이 있으면 새로 넣지 않고 증권번호만 연결(이중 입력 방지)
        hit = next((x for x in manual if x["id"] not in used_manual and x.get("memberId") == m["id"] and x.get("month") == month
                    and x.get("type") == entry["type"] and int(float(x.get("premium") or 0)) == prem), None)
        if hit:
            used_manual.add(hit["id"]); plan["adopt"].append((hit, key, date, status)); continue
        if life:
            canp = to_int(get(r, "canp")) if c["canp"] is not None else 0
            pname = get(r, "prod")
            p, ambiguous = match_product(pname, month, products)
            if canp > 0 and prem > 0:
                entry["rate"] = round(canp / prem * 100, 2)
                entry["productName"] = (p["name"] if p else pname); entry["period"] = (p.get("period") or None) if p else None
                entry["rateSource"] = "에즈CANP"
            elif p:
                entry.update(productName=p["name"], rate=float(p.get("rate") or 100), period=p.get("period") or None)
                if ambiguous:
                    entry["needsRate"] = True; plan["needs_rate"].append((entry, pname, "납입기간별 환산율이 여러 개"))
            else:
                entry.update(productName=pname, rate=100); entry["needsRate"] = True
                plan["needs_rate"].append((entry, pname, "환산율표에 없음(100% 임시)"))
        else:
            entry["insurer"] = get(r, "ins") or "(미입력)"
        plan["new"].append(entry)
    return plan


def print_plan(plan, members):
    nm = {m["id"]: m["name"] for m in members}
    say("")
    say("───── 동기화 미리보기 ─────")
    say(f"읽은 범위: {plan['cutoff']} 이후 계약")
    say(f"FC가 입력한 계약과 연결: {len(plan['adopt'])}건 · 이미 연결됨: {plan['same']}건 (계약일자·상태 갱신 {len(plan['link_updates'])}건)")
    say(f"에즈에는 있는데 사이트에 입력 안 된 계약: {len(plan['new'])}건 (추가하려면 '동기화 저장 추가')")
    from collections import Counter
    cnt = Counter((nm[e['memberId']], e['month']) for e in plan['new'])
    for (n, mo), v in sorted(cnt.items(), key=lambda t: (t[0][1], t[0][0]), reverse=True):
        say(f"   · {mask_name(n)} {mo}: {v}건")
    sk = {k: v for k, v in plan["skipped"].items() if v}
    if sk:
        say(f"제외: {sk}")
    if plan["팀원아님_이름"]:
        say("팀원 목록에 없어 제외한 모집인: " + ", ".join(f"{mask_name(k)}({v}건)" for k, v in plan["팀원아님_이름"].items()))
    if plan["미결"]:
        say(f"미결 {plan['미결']}건 포함(접수만 된 상태). 빼려면: set AZ_PENDING=skip")
    if plan["cancelled_now"]:
        say(f"⚠️ 사이트에는 있는데 에즈에서 철회로 바뀐 계약 {len(plan['cancelled_now'])}건 — 사이트에서 직접 삭제해 주세요(자동 삭제 안 함).")
    if plan["needs_rate"]:
        say(f"⚠️ 환산율 확인이 필요한 생보 {len(plan['needs_rate'])}건 (사이트 '상품 관리'에서 고쳐 주세요):")
        for e, pname, why in plan["needs_rate"][:12]:
            say(f"   · {pname[:34]} → {why}")


def fnv36(s):
    """사이트(delivery.js)와 같은 해시 — 증권번호를 그대로 올리지 않고 대조용 키로만 쓴다."""
    h = 2166136261
    for ch in s:
        h ^= ord(ch); h = (h * 16777619) & 0xFFFFFFFF
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"; out = ""
    while True:
        out = digits[h % 36] + out; h //= 36
        if h == 0:
            return out


def build_snapshot(headers, rows, members, months):
    """급여계산기 '에즈 전산 대조'용 데이터. 고객 이름·연락처는 넣지 않는다."""
    c = {k: find_col(headers, *v) for k, v in dict(
        rec=("모집인",), own=("담당 FC", "담당FC"), kind=("계약종류",), prod=("보험상품", "상품명"), prem=("보험료",),
        date=("계약일자", "계약일"), ins=("보험사", "제휴사"), no=("증권번호",), stat=("계약상태",)).items()}
    get = lambda r, k: (r[c[k]].strip() if c[k] is not None and c[k] < len(r) else "")
    names = {_n(m["name"]) for m in members}
    cutoff = cutoff_date(months)
    out, seen = [], set()
    for r in rows:
        rec, own = _n(get(r, "rec")), _n(get(r, "own"))
        if rec not in names and own not in names:
            continue
        dt = re.match(r"\d{4}-\d{2}-\d{2}", get(r, "date"))
        pol = get(r, "no")
        if not dt or not pol or dt.group(0) < cutoff:
            continue
        ins = get(r, "ins"); pid = fnv36(ins + "|" + pol)
        if pid in seen:
            continue
        seen.add(pid)
        digits = re.sub(r"0{4,}$", "", re.sub(r"\D", "", pol))
        kind = get(r, "kind")
        out.append(dict(id=pid, kh=fnv36(pol), p4=digits[-4:], rec=rec, own=own, ins=ins,
                        kind="life" if "생보" in kind else ("damage" if kind else ""), prod=get(r, "prod")[:80],
                        prem=to_int(get(r, "prem")), date=dt.group(0), st=get(r, "stat")))
    return out, cutoff


def save_snapshot(snap_rows, cutoff):
    old = kv_get("azSnapshot", None)
    keep = [r for r in (old or {}).get("rows", []) if r.get("date", "") < cutoff] if isinstance(old, dict) else []
    rows = keep + snap_rows
    dates = sorted(r["date"] for r in rows)
    snap = dict(importedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(), by="az.py",
                **{"from": dates[0] if dates else cutoff, "to": dates[-1] if dates else cutoff}, rows=rows)
    kv_put("azSnapshot", snap)
    back = kv_get("azSnapshot", {})
    return len(back.get("rows", [])) if isinstance(back, dict) else 0


def run_sync_core(headers, rows, months, save, today=None, add_new=False):
    members = kv_get("members", [])
    products = kv_get("products", [])
    contracts = kv_get("contracts", [])
    include_pending = os.environ.get("AZ_PENDING", "").lower() != "skip"
    plan = build_plan(headers, rows, members, products, contracts, months, today, include_pending)
    snap_rows, snap_cut = build_snapshot(headers, rows, members, months)
    print_plan(plan, members)
    say(f"에즈 전산 대조 데이터: {len(snap_rows)}건 ({snap_cut} 이후, 팀원 계약만 · 고객 이름·연락처 제외)")
    OUT.mkdir(exist_ok=True)
    with open(OUT / "동기화_미리보기.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f); w.writerow(["팀원", "월", "주차", "종류", "상품/보험사", "보험료", "환산율", "환산율근거", "확인필요"])
        nm = {m["id"]: m["name"] for m in members}
        for e in plan["new"]:
            w.writerow([nm[e["memberId"]], e["month"], e["week"], e["type"], e["productName"] or e["insurer"], e["premium"], e["rate"],
                        e.get("rateSource", ""), "Y" if e.get("needsRate") else ""])
    if not save:
        say("")
        say("지금은 미리보기만 했어요(사이트에는 아무것도 안 넣었어요). 넣으려면: python az.py 동기화 저장")
        return plan
    n = save_snapshot(snap_rows, snap_cut)
    say(f"✅ 에즈 전산 대조 데이터를 올렸어요 (사이트에 저장된 대조 데이터 {n}건). 급여계산기 '증권·모니터링' 탭에서 전산 확인 여부가 보여요.")
    if not add_new:
        plan = dict(plan, new=[])
    if not plan["new"] and not plan["adopt"] and not plan["link_updates"]:
        say("계약 목록에는 바꿀 것이 없어요."); return plan
    # 저장 직전에 최신 데이터를 다시 받아 합친다(그 사이 사이트에 입력된 것을 덮어쓰지 않도록)
    fresh = kv_get("contracts", [])
    (OUT / f"백업_계약_{datetime.datetime.now():%Y%m%d_%H%M%S}.json").write_text(json.dumps(fresh, ensure_ascii=False), encoding="utf-8")
    keys = {x.get("azKey") for x in fresh if x.get("azKey")}
    ids = {x["id"]: x for x in fresh}
    for hit, key, date, status in plan["adopt"]:
        if hit["id"] in ids and not ids[hit["id"]].get("azKey"):
            ids[hit["id"]].update(azKey=key, contractDate=date, azStatus=status)
    for cid, date, status in plan["link_updates"]:
        if cid in ids:
            ids[cid].update(contractDate=date, azStatus=status)
    added = 0
    for e in plan["new"]:
        if e["azKey"] in keys:
            continue
        fresh.append(e); keys.add(e["azKey"]); added += 1
    kv_put("contracts", fresh)
    check = kv_get("contracts", [])
    ok = sum(1 for e in plan["new"] if any(x.get("azKey") == e["azKey"] for x in check))
    say(f"✅ 저장했어요: FC 입력 계약 {len(plan['adopt'])}건에 에즈 연결 · 계약일자·상태 갱신 {len(plan['link_updates'])}건 · 새 계약 {added}건 추가"
        f" (다시 읽어 확인: 새 계약 {ok}/{len(plan['new'])}건, 사이트 전체 계약 {len(check)}건)")
    say(f"   이전 상태는 {OUT}\\백업_계약_*.json 에 백업했어요.")
    return plan


def cmd_sync(save, ask=False, add_new=False):
    months = int(os.environ.get("AZ_SYNC_MONTHS", "2"))
    # 파워지점 앱의 실효·미납·유지율은 옛 계약 상태도 필요 → 7일에 한 번은 전체 기간을 읽는다
    full_mark = OUT / "pf_full.txt"
    full_due = not full_mark.exists() or (time.time() - full_mark.stat().st_mtime) > 7 * 86400
    if full_due and os.environ.get("AZ_POWERFC", "").lower() != "off":
        say("이번엔 전체 기간 계약을 읽어요 (일주일에 한 번, 실효·미납·유지율 갱신용 — 몇 분 걸릴 수 있어요)")
        months_read = None
    else:
        months_read = months
    if AUTO[0] and not port_open():
        say("✋ 에즈용 크롬이 꺼져 있어요(로그인 필요) → 알림 보내고 끝"); log("크롬 꺼짐 → 로그인 필요 알림")
        notify("login"); return
    ensure_chrome()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, ctx, page = attach(pw)
        if not ensure_login(page):
            return
        res = collect_contracts(page, months=months_read)
        if res is None:
            return
        headers, rows, reason, ok_date, big = res
        try:   # 에즈 '제휴사시책공지'의 새 시책표(시상안) → 앱 (2시간에 한 번, 실패해도 동기화는 계속)
            import ez_sichaek
            ez_sichaek.collect(ctx, say, log)
        except Exception as e:
            say(f"⚠️ 시책표 가져오기 실패: {str(e)[:150]}"); log(f"시책표 실패: {str(e)[:200]}")
    say(f"에즈에서 {len(rows)}줄 읽음 ({reason})")
    ok_push = push_powerfc(headers, rows)
    if ok_push and months_read is None:
        OUT.mkdir(exist_ok=True); full_mark.write_text(datetime.date.today().isoformat())
    log(f"동기화 {'완료' if ok_push else '실패'}: 에즈 {len(rows)}줄")
    if ok_push is False:
        notify("error", "앱으로 보내기 실패 — out\\pf_error.txt 확인")
    run_happycall()
    try:   # '환산율표' 폴더에 새 PDF 가 있으면 같이 올림
        import canp_rates
        if hasattr(canp_rates, "auto_upload"):
            canp_rates.auto_upload(OUT, say)
    except Exception as e:
        say(f"⚠️ 환산율표 자동 올리기 실패: {str(e)[:150]}")
    if not (SB_CFG.exists() or os.environ.get("AZ_SB_URL")):   # 급여계산기 연결이 없는 PC(총무 PC 등)는 앱 동기화만
        say("(급여계산기 연결 없음 — 파워지점 앱 동기화만 했어요)")
        return
    try:
        plan = run_sync_core(headers, rows, months, save, add_new=add_new)
        if ask and not save:
            if input("\n에즈 대조 데이터와 계약일자 연결을 급여계산기에 저장할까요? (y/N): ").strip().lower() == "y":
                add = False
                if plan["new"]:
                    add = input(f"사이트에 입력 안 된 에즈 계약 {len(plan['new'])}건도 새로 추가할까요? 보통은 N — FC가 직접 입력하게 두세요 (y/N): ").strip().lower() == "y"
                run_sync_core(headers, rows, months, True, add_new=add)
            else:
                say("저장하지 않았어요.")
    except ValueError as e:
        say("✋ " + str(e))




def run_happycall():
    """'해피콜' 폴더에 넣은 미완료 리스트 → 앱 (동기화 때 같이)"""
    def both(m):
        say(m); log(m)
    try:
        try:
            import openpyxl  # noqa
        except ImportError:
            subprocess.run([sys.executable, "-m", "pip", "install", "-q", "openpyxl"], capture_output=True)
        import powerfc_sync
        if hasattr(powerfc_sync, "happycall_folder"):
            powerfc_sync.happycall_folder(OUT, both)
    except Exception as e:
        both(f"⚠️ 해피콜 파일 올리기 실패: {str(e)[:200]}")


def push_powerfc(headers, rows):
    """파워지점 FC 앱으로 계약 보내기 (실패해도 급여계산기 동기화는 계속)"""
    if os.environ.get("AZ_POWERFC", "").lower() == "off":
        return
    try:   # 읽은 표를 저장해 두면 에즈 다시 안 읽고 `python az.py 앱보내기` 로 재전송 가능
        OUT.mkdir(exist_ok=True)
        (OUT / "last_rows.json").write_text(json.dumps({"headers": headers, "rows": rows}, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    try:
        import powerfc_sync
        products = []
        try:
            products = kv_get("products", [])
        except Exception:
            pass
        powerfc_sync.push(headers, rows, products, match_product)
        return True
    except BaseException as e:
        import traceback
        OUT.mkdir(exist_ok=True)
        (OUT / "pf_error.txt").write_text(f"{datetime.datetime.now()}\n{traceback.format_exc()}", encoding="utf-8")
        say(f"⚠️ 파워지점 앱 동기화 실패: {str(e)[:200]} (급여계산기 동기화는 계속해요 · 자세한 내용 out\\pf_error.txt)")
        if isinstance(e, KeyboardInterrupt):
            raise
        return False


def cmd_setup():
    say("한 번만 입력하면 az_config.json 에 저장돼요 (비밀번호는 저장하지 않아요).")
    ident = input("에즈 아이디: ").strip()
    name = input("에즈 '모집인' 칸에 찍히는 내 이름: ").strip()
    if not ident or not name:
        say("둘 다 입력해야 해요."); return
    AZ_CFG.write_text(json.dumps({"id": ident, "name": name}, ensure_ascii=False), encoding="utf-8")
    say("저장했어요. 이제 `python az.py 시작` 으로 로그인 + 동기화를 한 번에 할 수 있어요.")


def startup_dir():
    ap = os.environ.get("APPDATA", "")
    return Path(ap) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" if ap else None


STARTUP_NAME = "az_자동시작.bat"


def cmd_autostart(on=True):
    d = startup_dir()
    if d is None:
        say("✋ 윈도우에서만 쓸 수 있어요(시작프로그램 폴더를 찾지 못함)."); return
    f = d / STARTUP_NAME
    if not on:
        if f.exists():
            f.unlink(); say("자동 시작을 해제했어요.")
        else:
            say("등록돼 있지 않아요.")
        return
    d.mkdir(parents=True, exist_ok=True)
    py = sys.executable
    # 한글 경로가 깨지지 않게 윈도우 한글 기본 인코딩(cp949)으로 저장. 20초 기다린 뒤(인터넷 연결 대기) 새 창에서 실행.
    body = (f'@echo off\r\ncd /d "{HERE}"\r\ntimeout /t 20 /nobreak >nul\r\n'
            f'start "에즈 연결" cmd /k ""{py}" "{Path(__file__).resolve()}" 시작"\r\n')
    f.write_bytes(body.encode("cp949", errors="replace"))
    say(f"✅ 컴퓨터를 켤 때마다 에즈 연결 창이 자동으로 열려요.\n   (등록 위치: {f})")
    say("   창이 열리면 비밀번호와 폰으로 온 인증번호만 입력하면 돼요. 하루에 한 번만 묻고, 해제: python az.py 자동시작해제")


LAST = OUT / "last_start.txt"


def cmd_start():
    today = datetime.date.today().isoformat()
    if LAST.exists() and LAST.read_text().strip() == today:
        if input("오늘은 이미 동기화했어요. 또 할까요? (y/N): ").strip().lower() != "y":
            say("종료합니다."); return
    cmd_sync(False, ask=True)
    OUT.mkdir(exist_ok=True)
    LAST.write_text(today)
    if AUTO_ON.exists():
        say("끝났어요. (자동 동기화가 켜져 있어서 에즈 크롬은 켜 둬요 — 닫지 마세요)")
    else:
        kill_chrome()
        say("끝났어요. 이 창은 닫으셔도 돼요.")


# ---------------------------------------------------------------- 동기화 전용 PC: 세션 유지 · 자동 동기화 · 스케줄러
def cmd_keepalive():
    """20분마다: 에즈 화면을 한 번 열어서 30분 자동 로그아웃을 막는다. 로그인이 풀렸으면 알림."""
    AUTO[0] = True
    if not lock(max_age_min=40):
        return                                  # 동기화가 도는 중 = 그 자체로 활동
    try:
        if not port_open():
            log("유지: 에즈 크롬 꺼짐 → 로그인 필요"); notify("login"); return
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser, ctx, _ = attach(pw)
            page = ctx.new_page()
            try:
                page.goto(f"{BASE}/contract/contractlist", wait_until="domcontentloaded", timeout=60000)
                page.wait_for_timeout(2500)
                ss = OUT / "session_start.txt"     # 로그인이 실제로 얼마나 버티는지 기록(에즈 절대 세션 제한 확인용)
                if is_login_page(page):
                    held = ""
                    if ss.exists():
                        try:
                            held = f" (로그인 유지 {int((time.time() - float(ss.read_text())) // 60)}분)"
                        except Exception:
                            pass
                        ss.unlink(missing_ok=True)
                    log(f"유지: 로그인 풀림{held} → 알림"); notify("login")
                else:
                    if not ss.exists():
                        ss.write_text(str(time.time()))
                    log("유지: OK")
                    st = OUT / "alert_sent.json"           # 다시 로그인됐으면 다음 풀림 때 바로 알릴 수 있게
                    if st.exists():
                        try:
                            d = json.loads(st.read_text(encoding="utf-8")); d.pop("login", None); st.write_text(json.dumps(d), encoding="utf-8")
                        except Exception:
                            pass
            finally:
                try:
                    page.close()
                except Exception:
                    pass
    except Exception as e:
        log(f"유지: 오류 {str(e)[:150]}")
    finally:
        unlock()


def cmd_auto():
    """스케줄러용 동기화: 아무것도 묻지 않음. 크롬은 끄지 않음(세션 유지)."""
    AUTO[0] = True
    os.environ["AZ_AUTO"] = "1"                 # powerfc_sync 도 묻지 않게
    if not lock(max_age_min=40):
        log("자동: 이미 도는 중이라 건너뜀"); return
    try:
        cmd_sync(False)
    except Exception as e:
        log(f"자동: 오류 {str(e)[:200]}"); notify("error", str(e)[:150])
    finally:
        unlock()


TASK_KEEP = "파워지점_에즈세션유지"
TASK_SYNC = "파워지점_자동동기화"


def cmd_schedule(on=True):
    if os.name != "nt":
        say("✋ 윈도우에서만 쓸 수 있어요."); return
    if not on:
        for t in (TASK_KEEP, TASK_SYNC):
            r = subprocess.run(["schtasks", "/Delete", "/TN", t, "/F"], capture_output=True)
            say(f"{t}: {'해제' if r.returncode == 0 else '등록 안 돼 있음'}")
        AUTO_ON.unlink(missing_ok=True)
        return
    pyw = Path(sys.executable).with_name("pythonw.exe")
    py = str(pyw if pyw.exists() else Path(sys.executable))
    me = str(Path(__file__).resolve())
    every = os.environ.get("AZ_SYNC_EVERY", "120")          # 분 (기본 2시간)
    start = os.environ.get("AZ_SYNC_START", "08:30")
    jobs = [
        (TASK_KEEP, ["/SC", "MINUTE", "/MO", "20"], "유지"),
        (TASK_SYNC, ["/SC", "WEEKLY", "/D", "MON,TUE,WED,THU,FRI", "/ST", start, "/RI", every, "/DU", "12:00"], "자동"),
    ]
    okall = True
    for name, sched, arg in jobs:
        r = subprocess.run(["schtasks", "/Create", "/TN", name, "/TR", f'"{py}" "{me}" {arg}', *sched, "/F"], capture_output=True)
        ok = r.returncode == 0; okall &= ok
        say(f"{'✅' if ok else '❌'} {name} {'등록' if ok else '등록 실패: ' + (r.stderr or r.stdout).decode('cp949', 'replace')[:200]}")
    if okall:
        OUT.mkdir(exist_ok=True); AUTO_ON.write_text(datetime.datetime.now().isoformat())
        say(f"\n- 20분마다 에즈 화면을 열어 자동 로그아웃(30분)을 막아요.\n- 평일 {start}부터 {int(every)//60}시간마다(12시간 동안) 자동으로 동기화해요.")
        say("- 로그인이 풀리면 운영자·총무 폰으로 '에즈 로그인 필요' 알림이 가요 → '5_에즈로그인.bat' 실행 후 인증번호 입력.")
        say("- 에즈 크롬 창은 닫지 마세요(닫으면 로그인이 풀려요). 최소화는 괜찮아요.")
        say("- 이 PC는 절전 모드를 꺼 두세요(설정 → 시스템 → 전원 → 화면/절전 '안 함').")


def cmd_status():
    say(f"에즈 크롬: {'켜져 있음' if port_open() else '꺼져 있음 (로그인 필요)'}")
    if port_open():
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser, ctx, _ = attach(pw)
            page = ctx.new_page()
            try:
                page.goto(f"{BASE}/contract/contractlist", wait_until="domcontentloaded", timeout=60000)
                page.wait_for_timeout(2000)
                say(f"에즈 로그인: {'풀려 있음 → 5_에즈로그인.bat' if is_login_page(page) else '되어 있음'}")
            finally:
                page.close()
    say(f"자동 동기화: {'켜짐' if AUTO_ON.exists() else '꺼짐'}")
    f = OUT / "auto_log.txt"
    if f.exists():
        say("\n최근 기록:")
        for line in f.read_text(encoding="utf-8").splitlines()[-15:]:
            say("  " + line)


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "로그인":
        cmd_login()
    elif cmd == "연결확인":
        cmd_check()
    elif cmd == "설정":
        cmd_setup()
    elif cmd == "시작":
        cmd_start()
    elif cmd == "자동시작":
        cmd_autostart(True)
    elif cmd == "자동시작해제":
        cmd_autostart(False)
    elif cmd == "동기화":
        cmd_sync(len(sys.argv) > 2 and sys.argv[2] == "저장", add_new=len(sys.argv) > 3 and sys.argv[3] == "추가")
    elif cmd == "앱로그인":   # 파워지점 앱 계정 연결(처음 한 번)
        import powerfc_sync
        powerfc_sync.login(); say("✅ 파워지점 앱 로그인 저장 완료. 이제 동기화 때 자동으로 보내져요.")
    elif cmd == "앱보내기":   # 마지막으로 읽은 에즈 표를 앱으로 다시 보내기 (에즈 로그인 불필요)
        d = json.loads((OUT / "last_rows.json").read_text(encoding="utf-8"))
        if push_powerfc(d["headers"], d["rows"]):
            (OUT / "pf_full.txt").write_text(datetime.date.today().isoformat())
    elif cmd == "진단":
        cmd_diag()
    elif cmd == "유지":
        cmd_keepalive()
    elif cmd == "자동":
        cmd_auto()
    elif cmd == "자동설정":
        cmd_schedule(True)
    elif cmd == "자동해제":
        cmd_schedule(False)
    elif cmd == "상태":
        cmd_status()
    elif cmd == "시책":     # 에즈 '제휴사시책공지'의 새 시책표만 지금 가져오기 (동기화 때도 자동)
        import ez_sichaek
        ez_sichaek.cmd_run()
    elif cmd == "해피콜":   # '해피콜' 폴더 파일만 지금 올리기 (에즈 로그인 불필요)
        run_happycall()
    elif cmd == "끄기":
        kill_chrome(); say("크롬을 껐어요.")
    else:
        say(__doc__)


if __name__ == "__main__":
    main()
