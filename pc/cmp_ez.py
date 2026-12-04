# -*- coding: utf-8 -*-
"""에즈 비교확인서(비확서) — 전용 PC의 에즈 크롬(9224, 총무 아이디 로그인)에서
  ① 미완료 목록 읽기: 계약목록에서 '비교설명 = N'(미작성)인 살아 있는 계약 + 간편확인서 관리에 이미 있는지
  ② 한 건 전송: 확인서 전송 창(addDocLink)을 채우고 [확인서 전송] → 간편확인서 주소(azm.kr) 읽기
  ③ 살펴보기(--probe): 전송 창의 칸 이름·라벨만 out/cmp_probe.json 에 적음 (고객 정보 없음)

어제(12-03) 서정원 PC 실측(prompt-test/비교확인서_문제점.md)을 따름:
- 계약목록 비교설명 칸: 작성됨 = 아이콘(i.fa-camera-retro / i.lnr-earth), 미작성 = 'N', 미해당 = '미해당'
- 종신안내 'N' 은 실손·운전자에도 나와서 목록 단계에선 세지 않음. 전송 창에 칸이 뜰 때만 체크
- 전송 창은 연락처를 스스로 채우지 않음 → 앱 요청에서 받은 고객 휴대폰번호를 넣음. 연락처(010)·피보험자명·추천사유 1개 이상 필수
- 비교 상품은 에즈가 열 때마다 무작위로 채움 → 건드리지 않음('=선택=' 으로 비어도 그대로 보냄, 서정원 결정)
- 상품 이름이 끝의 날짜 숫자만 다르면 계약일 이전(같은 날 포함) 가장 최근 것
- 미결 계약은 빼고, 정상이 되면 그때 (서정원 결정)
- 추천 사유: 건강·암·간편·실손 → 가입목적(질병보장) / 운전자·화재·배상·자동차 → 보장수준(보장금액) / 그 외는 FC가 앱에서 고름

지키는 것: 고객 휴대폰번호는 메모리에서만 쓰고 화면 출력·파일·로그에 남기지 않음(끝 4자리도 안 찍음).
[확인서 전송]은 send(..., practice=False) 일 때만 누름. 연습은 채우기까지만 하고 창을 닫음.
"""
import json, re, time, datetime
from pathlib import Path

BASE = "https://az.azlife.kr"
HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
DEAD = ("해지", "해약", "철회", "반송", "취소", "소멸", "실효", "만기", "미결")   # 미결: 성립 뒤에 (서정원 결정)

# 셀 → 글자. 글자가 없으면 아이콘 표시 (예: "i:fa-camera-retro")  — 어제 실측 스크립트(az_cmp_survey.py)와 같은 방식
CELLS = r"""() => { const t = [...document.querySelectorAll('table')].find(x => x.offsetParent !== null && x.querySelector('tbody tr')); if (!t) return null;
  const head = [...(t.querySelector('thead tr') || t.rows[0]).cells].map(c => c.innerText.replace(/\s+/g, ' ').trim());
  const rows = [...t.querySelectorAll('tbody tr')].map(r => [...r.cells].map(c => { const s = c.innerText.replace(/\s+/g, ' ').trim(); if (s) return s;
    const p = []; c.querySelectorAll('i').forEach(i => p.push('i:' + [...i.classList].filter(k => k.startsWith('fa-') || k.startsWith('lnr-')).join('.')));
    c.querySelectorAll('a[href*=DATA_TYPE]').forEach(a => p.push('a:' + new URL(a.href, location).searchParams.get('DATA_TYPE'))); return p.join(' '); }));
  return { head, rows }; }"""


def say(m):
    print(f"{datetime.datetime.now():%H:%M:%S} {m}", flush=True)


def _n(s):
    return re.sub(r"\s+", "", str(s or ""))


def col(head, *names):
    hs = [_n(h) for h in head]
    for nm in names:
        if _n(nm) in hs:
            return hs.index(_n(nm))
    for nm in names:
        for i, h in enumerate(hs):
            if _n(nm) in h:
                return i
    return None


def settle(p, extra=800):
    try:
        p.wait_for_load_state("networkidle", timeout=60000)
    except Exception:
        pass
    p.wait_for_timeout(extra)


def is_login(p):
    try:
        return "/login" in p.url or p.locator("input[type=password]").first.is_visible(timeout=800)
    except Exception:
        return False


def read_pages(p, max_pages=300):
    """지금 표를 쪽 넘기며 읽음. 마지막 줄이 같으면(넘어가지 않음) 멈춤"""
    head, rows, last = None, [], None
    for n in range(max_pages):
        if n and n % 3 == 0:
            say(f"   계약목록 {n}쪽째 읽는 중 ({len(rows)}줄)")
        d = p.evaluate(CELLS)
        if not d or not d["rows"]:
            break
        cur = [r for r in d["rows"] if len(r) > 1]
        if not cur or cur[-1] == last:
            break
        head = head or d["head"]
        rows += cur
        last = cur[-1]
        nxt = None
        for _ in range(3):
            loc = p.locator(".pagination li.active + li a").first
            if loc.count() and loc.inner_text().strip() not in ("", "»"):
                nxt = loc; break
            loc = p.locator(".pagination li:not(.disabled) a:has-text('»')").first
            if loc.count():
                nxt = loc; break
            p.wait_for_timeout(1500)
        if nxt is None:
            break
        nxt.click(); settle(p, 500)
    return head or [], rows


def doc_state(cell):
    """계약목록 비교설명 칸 → 'done' | 'todo' | 'na' | '?'"""
    c = (cell or "").strip()
    if c.startswith("i:") or "camera" in c or "earth" in c:
        return "done"
    if c == "N":
        return "todo"
    if "미해당" in c:
        return "na"
    return "?"


# ---------------------------------------------------------------- ① 미완료 목록
def read_contracts(p, start):
    """계약목록(계약일 start~오늘, 모집인 전체) — 어제 실측한 칸 id 를 먼저 쓰고, 없으면 az.py 방식으로"""
    say("   에즈 계약목록 여는 중")
    p.goto(f"{BASE}/contract/contractlist", wait_until="load", timeout=60000); settle(p)
    if is_login(p):
        raise RuntimeError("에즈 로그인 끊김")
    say(f"   검색 조건 넣는 중 (계약일 {start} ~ 오늘)")
    try:
        if p.locator("#date_type").count():
            p.select_option("#date_type", "ctrtDate")
        if p.locator("#all_date").count() and p.is_checked("#all_date"):
            p.uncheck("#all_date")
        for sel, v in (("#start_date", start), ("#end_date", datetime.date.today().isoformat())):
            p.evaluate("([s,v]) => {const e=document.querySelector(s); if (e) { e.value=v; e.dispatchEvent(new Event('change',{bubbles:true})) }}", [sel, v])
        if p.locator("#pgSize").count():
            p.select_option("#pgSize", "100")
        p.locator("button[type=submit]:visible").first.click(); settle(p)
        if p.locator("#pgSize").count() and p.input_value("#pgSize") != "100":
            p.select_option("#pgSize", "100"); settle(p)
    except Exception as e:
        say(f"   (검색 조건 넣기 일부 실패: {type(e).__name__} — 화면 기본 조건으로 읽어요)")
    say("   검색 결과 읽는 중")
    return read_pages(p)


def read_smart(p, start):
    """간편확인서 관리 — 이미 확인서를 만든(보낸) 증권번호들. 30줄 고정이라 기간을 좁혀 읽음"""
    p.goto(f"{BASE}/contract/confirmation/smart_cmp_list", wait_until="load", timeout=60000); settle(p)
    if is_login(p):
        raise RuntimeError("에즈 로그인 끊김")
    try:
        ids = p.evaluate("() => [...document.querySelectorAll('input')].filter(e => /start_date|end_date/.test(e.id + e.name)).map(e => e.id || e.name)")
        if len(ids) >= 2:
            for k, v in ((ids[0], start), (ids[1], datetime.date.today().isoformat())):
                p.evaluate("([s,v]) => {const e=document.getElementById(s)||document.getElementsByName(s)[0]; e.value=v; e.dispatchEvent(new Event('change',{bubbles:true}))}", [k, v])
            if p.locator("#pgSize").count():
                p.select_option("#pgSize", "100")
            b = p.locator("button[type=submit]:visible, button:visible:has-text('검색')").first
            if b.count():
                b.click(); settle(p)
    except Exception:
        pass
    head, rows = read_pages(p)
    i = col(head, "증권번호")
    if i is None:
        return set()
    return {re.sub(r"\D", "", r[i]) for r in rows if i < len(r) and re.sub(r"\D", "", r[i])}


def build_todo(head, rows, smart_nos, branch="파워지점"):
    """계약목록 → 올릴 줄. 살아 있고(미결 제외) 비교설명 'N' 인 것만"""
    c = {k: col(head, *v) for k, v in dict(
        no=("증권번호",), ins=("보험사", "제휴사"), prod=("보험상품", "상품명"), date=("계약일자", "계약일"), who=("계약자",),
        ins_p=("피보험자",), stat=("계약상태",), rec=("모집인", "사원명"), cmp=("비교설명",), si=("소속",)).items()}
    if c["cmp"] is None:
        raise RuntimeError("계약목록에 '비교설명' 칸이 없어요 — 이 아이디의 계약목록 화면을 확인해 주세요")
    if c["no"] is None:
        raise RuntimeError("계약목록에 '증권번호' 칸이 없어요")
    g = lambda r, k: (r[c[k]].strip() if c[k] is not None and c[k] < len(r) else "")
    out, stat = [], {"읽음": len(rows), "다른지점": 0, "작성됨": 0, "미해당": 0, "유지아님": 0, "모름": 0}
    seen = set()
    for r in rows:
        if c["si"] is not None and branch and branch not in g(r, "si"):
            stat["다른지점"] += 1; continue
        st = doc_state(g(r, "cmp"))
        if st == "done":
            stat["작성됨"] += 1; continue
        if st == "na":
            stat["미해당"] += 1; continue
        if st != "todo":
            stat["모름"] += 1; continue
        if any(k in g(r, "stat") for k in DEAD):
            stat["유지아님"] += 1; continue
        no = re.sub(r"\s", "", g(r, "no"))
        if not no or no in seen:
            continue
        seen.add(no)
        d = re.search(r"(\d{4})[-./](\d{1,2})[-./](\d{1,2})", g(r, "date"))
        out.append(dict(policy_no=no, insurer=g(r, "ins"), product=g(r, "prod")[:160], contract_date=f"{d[1]}-{int(d[2]):02d}-{int(d[3]):02d}" if d else "",
                        contractor=g(r, "who"), insured=g(r, "ins_p") or g(r, "who"), ez_status=g(r, "stat"), docs="비교설명",
                        fc_name=g(r, "rec"), sent=re.sub(r"\D", "", no) in smart_nos))
    stat["미완료"] = len(out)
    stat["이미보냄(고객 미완료)"] = sum(1 for x in out if x["sent"])
    return out, stat


# ---------------------------------------------------------------- 추천 사유
def reason_for(product):
    """상품 이름 → (묶음, 문장 고르는 낱말). 못 정하면 None → 앱에서 FC가 고름"""
    p = product or ""
    if re.search(r"운전자|화재|배상|자동차|주택|가정|재물", p):
        return {"group": "보장수준", "key": "보장금액"}
    if re.search(r"건강|암|간편|실손|의료비|질병|치아|간병|치매|어린이|자녀|태아|종합|통합", p):
        return {"group": "가입목적", "key": "질병보장"}
    return None


# ---------------------------------------------------------------- ② 전송 창
# 칸마다 사람이 읽는 라벨을 찾아 붙임 (th · label · 앞 글자 · placeholder). 칸 이름이 바뀌어도 라벨로 찾게
CONTROLS = r"""() => { const vis = e => !!(e.offsetParent || e.getClientRects().length);
  const lab = e => { let t = '';
    if (e.id) { const l = document.querySelector(`label[for="${CSS.escape(e.id)}"]`); if (l) t = l.innerText; }
    if (!t && e.closest('label')) t = e.closest('label').innerText;
    if (!t) { const td = e.closest('td'); if (td) { let s = td.previousElementSibling; while (s && !t) { if (/^(TH|TD)$/.test(s.tagName)) t = s.innerText; s = s.previousElementSibling; } } }
    if (!t) { const tr = e.closest('tr'); const th = tr && tr.querySelector('th'); if (th) t = th.innerText; }
    if (!t) { const g = e.closest('.form-group, .row, dl, li'); const h = g && g.querySelector('label, dt, .control-label, strong, b'); if (h) t = h.innerText; }
    return (t || e.placeholder || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 60); };
  const sec = e => { const b = e.closest('fieldset, .panel, .card, .box, table'); const h = b && b.querySelector('legend, .panel-heading, .card-header, caption, h3, h4, h5'); return h ? h.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) : ''; };
  return [...document.querySelectorAll('input, select, textarea, button, a.btn')].map((e, i) => {
    if (!e.dataset.pfk) e.dataset.pfk = 'k' + i;
    return { k: e.dataset.pfk, tag: e.tagName.toLowerCase(), type: (e.type || '').toLowerCase(), name: e.name || '', id: e.id || '', label: lab(e), sec: sec(e),
      text: (e.tagName === 'BUTTON' || e.tagName === 'A') ? e.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) : (e.type === 'checkbox' || e.type === 'radio' ? ((e.closest('label') || {}).innerText || e.value || '').replace(/\s+/g, ' ').trim().slice(0, 80) : ''),
      vis: vis(e), dis: !!e.disabled, ro: !!e.readOnly, req: !!e.required, checked: !!e.checked, empty: (e.type === 'checkbox' || e.type === 'radio') ? null : !String(e.value || '').trim() || /선택/.test(e.tagName === 'SELECT' ? (e.options[e.selectedIndex] || {}).text || '' : ''),
      opts: e.tagName === 'SELECT' ? [...e.options].slice(0, 60).map(o => [o.value, o.text.trim()]) : null };
  }); }"""


def controls(p):
    return p.evaluate(CONTROLS)


def pick(cs, *, label=None, name=None, tag=None, typ=None, visible=True, avoid=r"비교"):
    """보이는 칸 중 이름(name·id) 또는 라벨이 맞는 첫 칸. '비교상품' 같은 칸은 기본으로 피함"""
    for c in cs:
        if visible and not c["vis"]:
            continue
        if avoid and re.search(avoid, c["label"] + " " + c["name"]):
            continue
        if tag and c["tag"] != tag:
            continue
        if typ and c["type"] not in typ:
            continue
        if name and re.search(name, c["name"] + " " + c["id"], re.I):
            return c
        if label and re.search(label, c["label"]):
            return c
    return None


def loc(p, c):
    return p.locator(f"[data-pfk='{c['k']}']")


INS_ALIAS = [("손해보험", "손해"), ("손해보험", "손보"), ("화재", "화재해상"), ("라이프", "생명"), ("생명", "라이프")]


def ins_score(want, text):
    a, b = _n(want), _n(text)
    if not a or not b:
        return 0
    if a == b:
        return 100
    if a in b or b in a:
        return 80
    for x, y in INS_ALIAS:
        if a.replace(x, y) in b or b.replace(x, y) in a:
            return 70
    return 60 if a[:2] == b[:2] else 0


def tokens(s):
    s = re.sub(r"\(.*?\)|무배당|\[.*?\]|_?\d{6,8}$", " ", s or "")
    return [t for t in re.split(r"[\s_\-·,/]+", s) if len(t) >= 2]


def prod_score(want, text):
    a, b = _n(want), _n(text)
    if not b:
        return 0
    if a == b:
        return 1000
    base = re.sub(r"_?\d{6,8}$", "", b)
    if _n(re.sub(r"_?\d{6,8}$", "", a)) == base:
        return 900
    tw = tokens(want)
    hit = sum(len(t) for t in tw if t in b)
    return int(100 * hit / max(1, sum(len(t) for t in tw)))


def date_suffix(text):
    m = re.search(r"(\d{6,8})\s*$", text or "")
    if not m:
        return None
    s = m.group(1)
    try:
        return datetime.date(2000 + int(s[:2]), int(s[2:4]), int(s[4:6])) if len(s) == 6 else datetime.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
    except ValueError:
        return None


def best_product(want, cands, contract_date):
    """후보 글자 목록 → 가장 맞는 것. 끝 날짜만 다른 여럿이면 계약일 이전(같은 날 포함) 가장 최근"""
    scored = sorted(((prod_score(want, t), t) for t in cands if t and not re.search(r"선택", t)), reverse=True)
    if not scored or scored[0][0] < 60:
        return None
    top = scored[0][0]
    same = [t for s, t in scored if s >= top - 5 and re.sub(r"_?\d{6,8}$", "", _n(t)) == re.sub(r"_?\d{6,8}$", "", _n(scored[0][1]))]
    if len(same) > 1 and contract_date:
        cd = datetime.date.fromisoformat(contract_date)
        dated = sorted(((date_suffix(t), t) for t in same if date_suffix(t)), reverse=True)
        before = [t for d, t in dated if d <= cd]
        if before:
            return before[0]
        if dated:
            return dated[-1][1]
    return scored[0][1]


def select_by(p, c, chooser):
    """select 칸: chooser(옵션 글자들) → 고를 글자"""
    texts = [t for _, t in (c["opts"] or [])]
    want = chooser(texts)
    if not want:
        return None
    loc(p, c).select_option(label=want)
    p.wait_for_timeout(900)
    return want


def fill_text(p, c, v):
    l = loc(p, c)
    try:
        l.fill(v)
    except Exception:
        l.click(); l.press("Control+A"); l.type(v, delay=30)
    l.dispatch_event("change")


def choose_product(p, job, notes):
    """보험사 → 옵션1 → 옵션2 → 상품. 상품이 select 면 고르고, 검색 칸이면 이름을 넣고 뜬 목록에서 고름"""
    cs = controls(p)
    ins = pick(cs, label=r"보험사|제휴사|원수사", tag="select") or pick(cs, name=r"INS|COMP|CMPY", tag="select")
    if ins:
        got = select_by(p, ins, lambda ts: max(ts, key=lambda t: ins_score(job["insurer"], t)) if ts and max(ins_score(job["insurer"], t) for t in ts) >= 60 else None)
        if not got:
            raise RuntimeError("전송 창에서 보험사를 못 찾음")
        notes.append(f"보험사 {got}")
    for nm in ("OPTION1", "OPTION2"):   # 대분류·중분류: 상품 이름에 맞는 보기가 있으면 고르고, 없으면 그대로 (상품 검색으로 바로 고를 수 있음, 실측)
        cs = controls(p)
        o = pick(cs, name=nm, tag="select")
        if o and o["opts"] and len(o["opts"]) > 1:
            got = select_by(p, o, lambda ts: max(ts, key=lambda t: prod_score(job["product"], t)) if max(prod_score(job["product"], t) for t in ts) >= 30 else None)
            notes.append(f"{nm} {got or '그대로'}")
    cs = controls(p)
    ps = pick(cs, label=r"상품", tag="select") or pick(cs, name=r"PROD|GOODS|PRDT", tag="select")
    if ps and ps["opts"] and len(ps["opts"]) > 1:
        got = select_by(p, ps, lambda ts: best_product(job["product"], ts, job.get("contract_date")))
        if not got:
            raise RuntimeError("전송 창에서 상품을 못 찾음")
        notes.append(f"상품 {got}")
        return
    pi = pick(cs, label=r"상품", tag="input", typ=("text", "search", "")) or pick(cs, name=r"PROD|GOODS|PRDT", tag="input")
    if not pi:
        raise RuntimeError("전송 창에 상품 칸이 없음")
    for q in [job["product"]] + sorted(tokens(job["product"]), key=len, reverse=True)[:3]:   # 전체 이름 → 긴 낱말 순
        fill_text(p, pi, q)
        try:
            loc(p, pi).press("Enter")
        except Exception:
            pass
        p.wait_for_timeout(1500)
        items = p.evaluate("""() => [...document.querySelectorAll('.ui-menu-item, .dropdown-menu li, .autocomplete-suggestion, .select2-results__option, ul.list-group li, table tbody tr')]
                              .filter(e => e.offsetParent !== null).slice(0, 80).map((e, i) => { e.dataset.pfi = 'i' + i; return e.innerText.replace(/\\s+/g, ' ').trim(); })""")
        got = best_product(job["product"], items, job.get("contract_date"))
        if got:
            p.locator(f"[data-pfi='i{items.index(got)}']").first.click()
            p.wait_for_timeout(1200)
            notes.append(f"상품 {got} (검색 '{q[:20]}')")
            return
    raise RuntimeError("전송 창에서 상품을 못 찾음")


def check_box(p, c):
    if c and c["vis"] and not c["dis"] and not c["checked"]:
        try:
            loc(p, c).check(timeout=3000)
        except Exception:
            loc(p, c).click(timeout=3000)
        return True
    return False


def fill_form(p, job, phone, reason, notes):
    choose_product(p, job, notes)
    cs = controls(p)
    # 확인서 종류: 비교설명·개인정보·중요사항은 늘, 종신안내는 칸이 뜰 때만 (서정원 결정)
    checked = []
    for nm in ("비교설명", "개인정보", "중요사항", "종신안내"):
        c = next((x for x in cs if x["type"] == "checkbox" and x["vis"] and nm in (x["text"] + x["label"])), None)
        if c and (check_box(p, c) or c["checked"]):
            checked.append(nm)
    if "비교설명" not in checked:
        raise RuntimeError("전송 창에 비교설명 체크가 없음")
    notes.append("확인서 " + "·".join(checked))
    cs = controls(p)
    # 증권번호 · 계약자 · 피보험자 · 담당 FC — 칸이 있을 때만 (실측 때 필수는 연락처·피보험자명)
    for rx, val in ((r"증권", job["policy_no"]), (r"피보험자", job.get("insured") or job.get("contractor")), (r"^계약자", job.get("contractor"))):
        c = pick(cs, label=rx, tag="input", typ=("text", ""))
        if c and val and not c["ro"] and not c["dis"] and c["empty"]:
            fill_text(p, c, val)
    fc = pick(cs, label=r"담당|설계사|모집", tag="select")
    if fc and job.get("fc_name"):
        got = select_by(p, fc, lambda ts: next((t for t in ts if job["fc_name"] in t), None))
        notes.append(f"담당FC {'맞춤' if got else '못 찾음(기본값 그대로)'}")
    # 연락처: 실측 칸 이름 CUST_CTT_INFO, 없으면 라벨
    cs = controls(p)
    tel = pick(cs, name=r"CUST_CTT_INFO", tag="input") or pick(cs, label=r"연락처|휴대폰|핸드폰|전화", tag="input")
    if not tel:
        raise RuntimeError("전송 창에 고객 연락처 칸이 없음")
    fill_text(p, tel, phone)
    # 추천 사유: 묶음(보장수준·보험료·가입목적·기타) 안에서 낱말이 든 문장 하나
    cs = controls(p)
    rs = [x for x in cs if x["type"] in ("checkbox", "radio") and x["vis"] and not re.search(r"비교설명|개인정보|중요사항|종신안내", x["text"] + x["label"])]
    hit = next((x for x in rs if reason["key"] in x["text"] and reason["group"] in (x["label"] + x["sec"])), None) \
        or next((x for x in rs if reason["key"] in x["text"]), None)   # 묶음 이름을 못 읽은 화면이면 낱말만으로
    if not hit:
        raise RuntimeError(f"추천 사유 '{reason['key']}' 문장을 못 찾음")
    check_box(p, hit)
    notes.append(f"추천사유 {hit['text'][:30]}")
    # 보내기 전 빈 칸 (이름만)
    cs = controls(p)
    blanks = [x["label"] or x["name"] for x in cs if x["vis"] and x["tag"] in ("input", "select", "textarea") and x["type"] not in ("checkbox", "radio", "hidden", "button", "submit")
              and x["empty"] and not x["ro"] and not x["dis"]]
    return blanks


SEND_OK = re.compile(r"전송\s*(되|완료|하였)|발송\s*(되|완료)|등록\s*(되|완료)")
SEND_ASK = re.compile(r"전송\s*하시겠|발송\s*하시겠|보내시겠|진행\s*하시겠")


def send(ctx, job, phone, reason, practice=True):
    """한 건. 돌려줌: {"ok": bool, "msg": 짧은 까닭, "notes": [...], "blanks": [...]} — 고객 번호는 어디에도 남기지 않음"""
    notes, dialogs = [], []
    state = {"sending": False}
    p = ctx.new_page()

    def on_dialog(d):
        m = (d.message or "").strip()
        dialogs.append(m[:120])
        try:
            if state["sending"] and d.type == "confirm" and SEND_ASK.search(m):
                d.accept()
            elif d.type == "alert":
                d.accept()   # 알림은 '확인' 하나뿐
            else:
                d.dismiss()
        except Exception:
            pass
    p.on("dialog", on_dialog)
    try:
        p.goto(f"{BASE}/contract/confirmation/popup/addDocLink", wait_until="load", timeout=60000); settle(p)
        if is_login(p):
            return {"ok": False, "msg": "에즈 로그인 끊김", "notes": notes}
        blanks = fill_form(p, job, phone, reason, notes)
        if practice:   # 사람이 볼 수 있게 창은 열어 두고, 칸 목록(값 없이)과 화면을 out 에 남김
            state["keep"] = True
            try:
                OUT.mkdir(exist_ok=True)
                cs = controls(p)
                for c in cs:
                    c.pop("empty", None)
                (OUT / "cmp_probe.json").write_text(json.dumps({"url": p.url, "controls": cs}, ensure_ascii=False, indent=1), encoding="utf-8")
                p.screenshot(path=str(OUT / "cmp_practice.png"), full_page=True)
                notes.append("채운 화면: out\\cmp_practice.png · 칸 목록: out\\cmp_probe.json · 에즈 크롬에 창이 열려 있어요 (전송은 누르지 마세요)")
            except Exception as e:
                notes.append(f"화면 저장 실패: {type(e).__name__}")
            return {"ok": True, "msg": "연습: 채우기까지만 (전송 안 누름)", "notes": notes, "blanks": blanks, "dialogs": dialogs}
        cs = controls(p)
        btn = next((c for c in cs if c["vis"] and (c["id"] == "btnAddDoc" or re.search(r"확인서\s*전송", c["text"]))), None)
        if not btn:
            return {"ok": False, "msg": "전송 단추를 못 찾음", "notes": notes, "blanks": blanks}
        state["sending"] = True
        n0 = len(dialogs)
        loc(p, btn).click(no_wait_after=True)
        t0 = time.time()
        while time.time() - t0 < 30:
            p.wait_for_timeout(500)
            new = dialogs[n0:]
            if any(SEND_OK.search(m) for m in new) or p.is_closed():
                return {"ok": True, "msg": "전송", "notes": notes, "dialogs": new}
            bad = [m for m in new if not SEND_ASK.search(m)]
            if bad:
                return {"ok": False, "msg": "에즈: " + re.sub(r"\d{3}-?\d{3,4}-?\d{4}", "***", bad[-1])[:100], "notes": notes, "dialogs": new}
        return {"ok": False, "msg": "전송 결과를 못 봄(30초) — 간편확인서 관리에서 확인 필요", "notes": notes, "unknown": True}
    finally:
        phone = None
        try:
            if not p.is_closed() and not state.get("keep"):
                p.close()
        except Exception:
            pass


def sent_today(ctx, policy_no):
    """간편확인서 관리에서 이 증권번호가 오늘 등록됐는지 (다시 잡은 요청에서 두 번 보내지 않으려고)"""
    p = ctx.new_page()
    try:
        p.goto(f"{BASE}/contract/confirmation/smart_cmp_list", wait_until="load", timeout=60000); settle(p)
        d = p.evaluate(CELLS) or {"head": [], "rows": []}
        i, j = col(d["head"], "증권번호"), col(d["head"], "등록일")
        today = datetime.date.today().isoformat()
        return any(i is not None and re.sub(r"\D", "", r[i]) == re.sub(r"\D", "", policy_no) and (j is None or today in r[j]) for r in d["rows"])
    finally:
        p.close()


def short_url(ctx, policy_no):
    """간편확인서 관리 맨 위 쪽에서 그 증권번호 줄의 '간편확인서 주소' 단추 → azm.kr 짧은 주소. 못 찾으면 None"""
    p = ctx.new_page()
    seen = []
    p.on("dialog", lambda d: (seen.append(d.message or ""), d.accept()))
    try:
        p.goto(f"{BASE}/contract/confirmation/smart_cmp_list", wait_until="load", timeout=60000); settle(p)
        rows = p.locator("table tbody tr")
        for i in range(min(rows.count(), 60)):
            r = rows.nth(i)
            if re.sub(r"\D", "", policy_no) not in re.sub(r"\D", "", r.inner_text()):
                continue
            b = r.locator("button:has-text('주소'), a:has-text('주소')").first
            if not b.count():
                return None
            pages_before = len(ctx.pages)
            b.click(); p.wait_for_timeout(2000)
            texts = seen + [p.inner_text("body")]
            if len(ctx.pages) > pages_before:
                texts.append(ctx.pages[-1].url)
            try:
                texts += p.evaluate("() => [...document.querySelectorAll('input')].map(e => e.value)")
            except Exception:
                pass
            for t in texts:
                m = re.search(r"https?://azm\.kr/\w+|azm\.kr/\w+", t or "")
                if m:
                    u = m.group(0)
                    return u if u.startswith("http") else "https://" + u
            return None
        return None
    finally:
        p.close()


def probe(ctx, out=None):
    """전송 창 칸 목록 (라벨·이름·보기 글자만, 값 없음) → out/cmp_probe.json"""
    p = ctx.new_page()
    p.on("dialog", lambda d: d.dismiss())
    try:
        p.goto(f"{BASE}/contract/confirmation/popup/addDocLink", wait_until="load", timeout=60000); settle(p)
        if is_login(p):
            raise RuntimeError("에즈 로그인 끊김")
        cs = controls(p)
        for c in cs:
            c.pop("empty", None)
        f = Path(out or OUT / "cmp_probe.json")
        f.parent.mkdir(exist_ok=True)
        f.write_text(json.dumps({"url": p.url, "at": datetime.datetime.now().isoformat(timespec="seconds"), "controls": cs}, ensure_ascii=False, indent=1), encoding="utf-8")
        return f, len(cs)
    finally:
        p.close()


def selftest():
    assert doc_state("N") == "todo" and doc_state("i:fa-camera-retro") == "done" and doc_state("미해당") == "na"
    head = ["No", "소속", "보험사", "증권번호", "보험상품", "계약일자", "계약자", "계약상태", "모집인", "비교설명"]
    rows = [["1", "파워지점", "메리츠화재", "A-1", "통합간편", "2026-11-21", "손가나", "정상", "김FC", "N"],
            ["2", "파워지점", "삼성화재", "B-2", "운전자", "2026-11-10", "박다라", "정상", "남FC", "i:fa-camera-retro"],
            ["3", "파워지점", "미래에셋생명", "C-3", "M-케어", "2026-11-28", "최마바", "미결", "김FC", "N"],
            ["4", "다른지점", "KB손해보험", "D-4", "실손", "2026-11-02", "오사아", "정상", "이FC", "N"],
            ["5", "파워지점", "KB손해보험", "E-5", "실손", "2026-11-02", "정자차", "정상", "김FC", "N"]]
    out, st = build_todo(head, rows, {"5"})
    assert [x["policy_no"] for x in out] == ["A-1", "E-5"], out
    assert out[1]["sent"] and not out[0]["sent"] and st["유지아님"] == 1 and st["다른지점"] == 1 and st["작성됨"] == 1
    assert best_product("무배당 메리츠 운전자보험2511", ["=선택=", "무배당 메리츠 운전자보험2511_251001", "무배당 메리츠 운전자보험2511_251201", "메리츠 실손"], "2025-11-21") == "무배당 메리츠 운전자보험2511_251001"
    assert best_product("KB 5.10.10 건강보험", ["KB 5.10.10 건강보험(갱신형)", "KB 다이렉트 자동차"], "2026-11-02").startswith("KB 5.10.10")
    assert best_product("없는상품", ["KB 다이렉트 자동차"], "2026-11-02") is None
    assert ins_score("KB손해보험", "KB손보") >= 60 and ins_score("메리츠화재", "메리츠화재") == 100 and ins_score("메리츠화재", "삼성화재") == 0
    assert reason_for("무배당 참좋은 운전자보험")["group"] == "보장수준" and reason_for("(무)메리츠 실손의료비")["key"] == "질병보장" and reason_for("(무)변액연금") is None
    print("비교확인서 에즈 모듈 OK")


if __name__ == "__main__":
    selftest()
