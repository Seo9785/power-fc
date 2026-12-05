/* 설정 안내 (2026-12-04 서정원 요청)
   처음 가입했을 때, 업데이트로 새 설정이 생겼을 때, 그리고 하루 한 번(그날 처음 앱을 열 때) 아직 안 한 설정이 남아 있으면
   화면을 강조하면서 하나씩 안내한다. 끝낸 것은 실제 상태(사번 입력 여부, 알림 등록 여부 등)로 판단해서 다시 묻지 않는다.
   평일 아침에는 서버(daily-notify setup_remind)가 남은 설정이 있는 사람에게 폰 알림을 보내고, 누르면 ?setup=1 로 여기로 들어온다.

   새 설정 항목을 추가하는 법: 아래 ITEMS 에 한 줄(객체) 추가.
     id      영문 소문자 (서버 db/051 setup_items 의 이름과 같게. 폰에서만 알 수 있는 건 scope:'device')
     since   이 항목을 추가한 앱 버전 (기록용)
     who()   이 항목이 필요한 계정이면 true
     done()  끝났으면 true (async 가능). server:true 면 서버 조회라 1.5초마다 자동 확인하지 않고 화면이 바뀔 때만 확인
     tab / sel  안내할 때 찾아갈 탭과 강조할 칸(CSS 선택자 또는 함수). open() 이 있으면 그걸로 화면을 연다
     na      '해당 없음'을 누를 수 있는지 (true 또는 함수)
   서버도 아침 알림을 보내려면 db/051 의 app.setup_items 에 같은 판단을 넣는다(폰에서만 알 수 있는 건 앱이 보고). */
const SETUP = (function () {
  const sales = () => !!S.me && !isSec() && !isChongmu() && !['스태프', '교육생'].includes(S.me.grade);
  const lsJ = (k, d) => { try { return JSON.parse(lsGet(k) || '') ?? d; } catch (_) { return d; } };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const K = (s) => `pf_su_${s}_${S.me?.id || ''}`;
  const waitReq = () => lsJ(K('req'), {});   // 운영자에게 요청해 둔 것 (총무 담당 등): 기다리는 중이라 다시 재촉하지 않음

  const ITEMS = [
    { id: 'install', since: 'v6.0p', scope: 'device', title: '홈 화면에 앱 추가',
      why: '홈 화면에 파워지점 아이콘이 생겨서 한 번에 열리고, 알림도 안정적으로 와요.',
      how: () => isIOS() ? '사파리 아래 공유 버튼을 누르고 "홈 화면에 추가"를 고르세요.' : '아래 "앱으로 설치"를 누르거나, 크롬 오른쪽 위 메뉴에서 "앱 설치"를 고르세요.',
      who: () => true, done: () => isStandalone() || lsGet('pf_su_installed') === '1',
      tab: 'more', sel: '.card.install', na: true, naLabel: '이 기기는 안 함',
      act: () => ({ label: '앱으로 설치', run: () => { const b = document.getElementById('installBtn'); if (b) b.click(); } }) },
    { id: 'push', since: 'v6.0p', scope: 'device', title: '알림 허용',
      why: '랭킹, 공지, 비서·총무 요청, 해피콜처럼 놓치면 안 되는 것을 폰 알림으로 받아요.',
      how: () => isIOS() && !isStandalone() ? '아이폰은 홈 화면에 추가한 앱에서만 알림을 켤 수 있어요. 앞 단계를 먼저 해 주세요.' : '"알림 켜기"를 누르고, 뜨는 창에서 "허용"을 눌러 주세요.',
      who: () => true, done: async () => { try { const s = await pushState(); return !!(s.can && s.perm === 'granted' && s.sub); } catch (_) { return false; } },
      tab: 'more', sel: '#pushCard', act: () => (isIOS() && !isStandalone()) ? null : ({ label: '알림 켜기', run: () => pushOn() }) },
    { id: 'meritz', since: 'v6.0p', title: '메리츠 사번',
      why: '메리츠 동의서·보장분석을 요청할 때 내 취급자 코드로 쓰여요.',
      how: () => '메리츠 사번(보통 숫자 9자리)을 넣고 "저장"을 눌러 주세요.',
      who: sales, done: () => !!S.me.meritz_no, tab: 'more', sel: () => $('mMz')?.closest('.card'), na: () => S.me.grade === 'BM' },
    { id: 'phone', since: 'v6.0w', title: '휴대폰 번호',
      why: '비서가 서류 보완이 급할 때 바로 전화할 수 있어요. 지점 사람(비서·SM)만 봐요.',
      how: () => '휴대폰 번호를 넣고 "저장"을 눌러 주세요.',
      who: sales, done: () => !!S.me.phone, tab: 'more', sel: () => $('mPhone')?.closest('.card') },
    { id: 'cred', since: 'v6.0p', server: true, title: '보험사 전산 로그인 등록',
      why: '비서에게 고객등록·제안서를 부탁할 때 비서 화면에 바로 떠서 일일이 알려 줄 필요가 없어요. 서버에 암호화돼 본인과 비서만 열어 봐요.',
      how: () => '"보험사 추가"로 하나씩 넣거나, 메모에 적어 둔 걸 "한꺼번에 붙여넣기" 하세요.',
      who: sales, done: async () => { const { data } = await sb.rpc('cred_list', { p_member: S.me.id }); return !!(data && data.length); },
      tab: 'more', sel: '#credBox', na: true },
    { id: 'car', since: 'v6.0p', title: '다이렉트 자동차보험 내 주소',
      why: '고객이 이 주소로 가입해야 수수료가 나에게 잡혀요. 업무 > 자동차보험 안내에서 바로 보낼 수 있어요.',
      how: () => '에즈라이프 전산의 내 고유 주소(azm.kr/...)를 붙여넣고 "저장"을 눌러 주세요.',
      who: sales, done: () => !!S.me.car_link, tab: 'more', sel: () => $('carLink')?.closest('.card'), na: true },
    { id: 'line', since: 'v6.0p', title: '총무 담당(생명·손해)',
      why: '생명·손해 중 어느 쪽 총무인지에 따라 공지·취합·요청이 맞게 나뉘어요.',
      how: () => '담당은 운영자가 정해요. 아래 버튼을 누르면 서정원 부지점장에게 요청이 가요.',
      who: () => isChongmu(), done: () => !!S.me.staff_line, waiting: () => !!waitReq().line,
      tab: 'more', sel: null,
      act: () => waitReq().line ? null : ({ label: '운영자에게 요청', run: async () => {
        const { error } = await sb.from('feedback').insert({ body: '설정 안내: 제 총무 담당(생명·손해)을 정해 주세요', screen: '설정 안내', app_ver: APP_VER, ua: navigator.userAgent.slice(0, 200) });
        if (error) return toast('요청 실패: ' + error.message);
        const w = waitReq(); w.line = today(); lsSet(K('req'), JSON.stringify(w)); toast('요청했어요. 정해지면 자동으로 끝나요'); step(cur, true); } }) },
    { id: 'lines', since: 'v6.0p', server: true, title: '총무 담당 지정',
      why: '총무 계정마다 생명·손해 담당을 정해야 공지·취합·요청이 맞게 나뉘어요.',
      how: () => '지점 관리 > 사람 > 재직에서 총무 카드의 "총무 담당"을 골라 주세요.',
      who: () => !!S.me.is_owner,
      done: async () => { const { data } = await sb.from('profiles').select('id').eq('active', true).eq('grade', '스태프').eq('can_sync', true).not('is_secretary', 'is', true).is('staff_line', null); return !(data && data.length); },
      tab: 'branch', state: { hubSec: 'people', manageFilter: 'active' },
      sel: () => [...document.querySelectorAll('select[data-k="staff_line"]')].find(s => !s.value)?.closest('.card') },
    { id: 'fav', since: 'v6.0p', scope: 'device', title: '즐겨찾기 메뉴 고르기', manual: true,
      why: '자주 쓰는 메뉴를 골라 두면 전체 메뉴 맨 위에 떠서 바로 들어갈 수 있어요.',
      how: () => '메뉴 옆 "담기"를 눌러 자주 쓰는 것을 2~3개 골라 보세요. 다 고르면 "다음"을 누르세요.',
      who: () => true, done: () => favGet(menuItems()).length > 0,
      open: () => { if (!$('menuWrap')) openMenu({ edit: true }); }, sel: () => document.querySelector('#menuWrap .menu-fav'), close: () => $('menuWrap') && document.querySelector('#menuWrap #menuX')?.click() },
  ];

  /* ---------- 상태 ---------- */
  let NA = new Set(lsJ(K('na'), []));   // 해당 없음 (서버 setup_status.na 와 맞춤)
  const devNA = () => new Set(lsJ('pf_su_devna', []));
  const isNA = (it) => (it.scope === 'device' ? devNA() : NA).has(it.id);
  const mine = () => S.me ? ITEMS.filter(it => { try { return it.who(); } catch (_) { return false; } }) : [];
  async function isDone(it){ try { return !!(await withTimeout(Promise.resolve(it.done()), 6000, 'slow')); } catch (_) { return false; } }   // 서비스워커 준비가 늦어도 멈추지 않게
  async function status(){   // [{it, done, na, wait}]
    const L = mine();
    const d = await Promise.all(L.map(isDone));
    return L.map((it, i) => ({ it, done: d[i], na: isNA(it), wait: !d[i] && !!(it.waiting && it.waiting()) }));
  }
  const left = (st) => st.filter(x => !x.done && !x.na && !x.wait);

  async function syncServer(st, force){   // 서버 '해당 없음' 받아오기 + 폰에서만 알 수 있는 남은 것 보고 (아침 알림용)
    if (window.PF_DEMO) return;
    try {
      if (!force && lsGet(K('pull')) === today()){ /* 하루 한 번만 받아옴 */ }
      else { const { data } = await sb.rpc('setup_get'); if (data && Array.isArray(data.na)){ NA = new Set(data.na); lsSet(K('na'), JSON.stringify([...NA])); } lsSet(K('pull'), today()); }
      const dev = left(st || await status()).filter(x => x.it.scope === 'device' && x.it.id !== 'push').map(x => x.it.id).sort();
      const sig = today() + '|' + dev.join(',') + '|' + [...NA].sort().join(',');
      if (!force && lsGet(K('rep')) === sig) return;
      const { error } = await sb.rpc('setup_report', { p_device: dev, p_na: [...NA] });
      if (!error) lsSet(K('rep'), sig);
    } catch (_) { /* 서버에 051이 아직 없으면 조용히 넘어감 */ }
  }

  /* ---------- 화면 ---------- */
  const css = `
  .su-ring{position:fixed;z-index:125;border-radius:16px;box-shadow:0 0 0 3px #2563eb,0 0 0 9999px rgba(10,18,40,.42);pointer-events:none;transition:all .25s ease;display:none}
  .su-coach{position:fixed;left:12px;right:12px;bottom:calc(74px + env(safe-area-inset-bottom));z-index:130;max-width:480px;margin:0 auto;background:#fff;border-radius:18px;padding:16px 16px 14px;box-shadow:0 14px 40px rgba(10,18,40,.32);font-size:14px;line-height:1.55;color:var(--text)}
  .su-coach.top{bottom:auto;top:calc(12px + env(safe-area-inset-top))}
  .su-prog{display:flex;gap:4px;margin-bottom:10px}.su-prog i{flex:1;height:4px;border-radius:4px;background:var(--line)}.su-prog i.on{background:var(--navy)}.su-prog i.ok{background:var(--ok)}
  .su-step{font-size:12px;color:var(--sub);font-weight:600}
  .su-t{font-size:17px;font-weight:700;margin:2px 0 4px}
  .su-why{color:var(--sub);font-size:13px}
  .su-how{margin-top:8px;font-size:13.5px;background:var(--bg);border-radius:10px;padding:8px 10px}
  .su-okline{margin-top:8px;font-weight:700;color:var(--ok)}
  .su-btns{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}.su-btns .btn{flex:1;min-width:30%}
  .su-links{display:flex;justify-content:space-between;margin-top:10px}
  .su-links button{background:none;border:0;color:var(--sub);font-size:12.5px;font-family:inherit;padding:4px 2px;cursor:pointer;text-decoration:underline}
  .su-list{margin:12px 0 4px;display:flex;flex-direction:column;gap:6px}
  .su-li{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:14px}
  .su-li .tag{flex:none}
  .su-copy{margin-top:14px;text-align:center;color:var(--faint);font-size:11px}`;
  function ensureCss(){ if ($('suCss')) return; const s = document.createElement('style'); s.id = 'suCss'; s.textContent = css; document.head.appendChild(s); }
  const tagOf = (x) => x.done ? '<span class="tag t-ok">완료</span>' : x.na ? '<span class="tag t-sub">해당 없음</span>' : x.wait ? '<span class="tag t-sub">요청함</span>' : '<span class="tag t-warn">남음</span>';

  /* 처음 화면: 무엇이 남았는지 한눈에 */
  async function intro(st){
    ensureCss(); stop(true);
    st = st || await status();
    const L = left(st);
    const d = document.createElement('div'); d.id = 'suIntro'; d.className = 'nt-wrap'; d.style.zIndex = 120;
    d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true">
      <h2 style="margin:0">설정 안내</h2>
      <div class="muted" style="margin-top:6px">${L.length ? `${esc(S.me.name)}님 계정에 아직 안 한 설정이 <b>${L.length}개</b> 있어요. 화면을 짚어 가며 하나씩 안내할게요. 1~2분이면 끝나요.` : '필요한 설정을 모두 끝냈어요.'}</div>
      <div class="su-list">${st.map(x => `<div class="su-li"><span>${esc(x.it.title)}</span>${tagOf(x)}</div>`).join('')}</div>
      ${L.length ? `<button class="btn block" id="suGo" style="margin-top:10px">하나씩 시작</button><button class="btn ghost block" id="suLater" style="margin-top:8px">오늘은 나중에</button>`
        : `<button class="btn block" id="suLater" style="margin-top:10px">닫기</button>`}
      <div class="su-copy">© 2026 서정원. All rights reserved.</div></div>`;
    document.body.appendChild(d);
    const close = () => d.remove();
    $('suLater').onclick = () => { close(); if (L.length) toast('내 정보 > 설정 안내에서 언제든 이어서 할 수 있어요'); };
    if ($('suGo')) $('suGo').onclick = () => { close(); run(); };
    markSeen(st);
  }

  /* 단계별 안내 */
  let Q = [], cur = 0, ring = null, coach = null, timer = null, mo = null, busy = false, okShown = false;
  async function run(onlyId){
    ensureCss();
    const st = await status();
    Q = (onlyId ? st.filter(x => x.it.id === onlyId) : left(st)).map(x => x.it);
    if (!Q.length) return toast('남은 설정이 없어요');
    cur = 0; step(0);
  }
  function stop(silent){
    clearInterval(timer); timer = null; if (mo){ mo.disconnect(); mo = null; }
    ring?.remove(); coach?.remove(); ring = coach = null; removeEventListener('scroll', place); removeEventListener('resize', place);
    const it = Q[cur]; if (it && it.close) try { it.close(); } catch (_) {}
    if (!silent){ Q = []; status().then(st => { syncServer(st, true); if ($('setupCard')) card($('setupCard')); }); }
  }
  const target = (it) => { if (!it.sel) return null; try { return typeof it.sel === 'function' ? it.sel() : document.querySelector(it.sel); } catch (_) { return null; } };
  function place(){
    const it = Q[cur]; if (!it || !ring) return;
    const el = target(it);
    const f = $('suFind'); if (f) f.style.display = (!el || !el.offsetHeight) && (it.tab || it.open) ? '' : 'none';
    if (!el || !el.offsetHeight){ ring.style.display = 'none'; return; }
    const r = el.getBoundingClientRect(), p = 6;
    Object.assign(ring.style, { display: 'block', left: r.left - p + 'px', top: r.top - p + 'px', width: r.width + p * 2 + 'px', height: Math.min(r.height + p * 2, innerHeight) + 'px' });
    const cr = coach?.getBoundingClientRect();   // 강조한 칸이 안내 카드에 가리면 카드를 위로
    if (coach && cr) coach.classList.toggle('top', r.top + Math.min(r.height, 160) > innerHeight - cr.height - 90 && r.top > cr.height + 30);
  }
  async function goTo(it){
    if (it.open) it.open();
    else if (it.tab){
      if (it.state) Object.assign(S, it.state);
      if (S.tab !== it.tab){ if (it.tab === 'more') S.prevScreen = screenLabel(); S.tab = it.tab; renderShell(); }
      else if (it.state) renderShell();
    }
    const t0 = Date.now();
    await new Promise(ok => { const seek = () => { const el = target(it); if ((el && el.offsetHeight) || !it.sel || Date.now() - t0 > 5000) return ok(el); setTimeout(seek, 120); }; seek(); });
    const el = target(it);
    if (el && !it.open){ const top = el.getBoundingClientRect().top + scrollY - 80; scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); }
    setTimeout(place, 350); setTimeout(place, 800);
  }
  async function check(){
    const it = Q[cur]; if (!it || busy) return;
    busy = true; const ok = await isDone(it); busy = false;
    if (it !== Q[cur]) return;
    if (ok && !okShown){ okShown = true; drawCoach(true); if (!it.manual) setTimeout(() => { if (Q[cur] === it) next(); }, 1100); }
    else if (!ok && okShown){ okShown = false; drawCoach(false); }
    place();
  }
  function drawCoach(ok){
    const it = Q[cur]; if (!it || !coach) return;
    const a = !ok && it.act ? it.act() : null;
    const na = !ok && (typeof it.na === 'function' ? it.na() : it.na);
    const last = cur === Q.length - 1;
    coach.innerHTML = `<div class="su-prog">${Q.map((_, i) => `<i class="${i < cur ? 'ok' : i === cur ? 'on' : ''}"></i>`).join('')}</div>
      <div class="su-step">설정 안내 ${cur + 1} / ${Q.length}</div>
      <div class="su-t">${esc(it.title)}</div>
      <div class="su-why">${esc(it.why)}</div>
      ${ok ? `<div class="su-okline">완료했어요</div>` : `<div class="su-how">${esc(it.how())}</div>`}
      <div class="su-btns">${a ? `<button class="btn" id="suAct">${esc(a.label)}</button>` : ''}
        <button class="btn ${ok || !a ? '' : 'ghost'}" id="suNext">${ok ? (last ? '끝내기' : '다음') : '건너뛰기'}</button></div>
      <div class="su-links"><button id="suStop">안내 그만하기</button><button id="suFind" style="display:none">그 화면으로 가기</button>${na ? `<button id="suNA">${esc(it.naLabel || '해당 없음')}</button>` : '<span></span>'}</div>`;
    if ($('suAct')) $('suAct').onclick = async () => { try { await a.run(); } catch (e) { toast(String(e.message || e)); } setTimeout(check, 400); };
    $('suNext').onclick = () => next();
    $('suFind').onclick = () => goTo(it);
    $('suStop').onclick = () => { stop(); toast('내 정보 > 설정 안내에서 이어서 할 수 있어요'); };
    if ($('suNA')) $('suNA').onclick = () => {
      if (it.scope === 'device'){ const s = devNA(); s.add(it.id); lsSet('pf_su_devna', JSON.stringify([...s])); }
      else { NA.add(it.id); lsSet(K('na'), JSON.stringify([...NA])); }
      toast('이 설정은 다시 묻지 않아요. 내 정보 > 설정 안내에서 되돌릴 수 있어요'); next();
    };
    requestAnimationFrame(place);
  }
  async function step(i, redraw){
    cur = i; okShown = false;
    const it = Q[cur]; if (!it) return finish();
    if (!coach){
      ring = document.createElement('div'); ring.className = 'su-ring'; document.body.appendChild(ring);
      coach = document.createElement('div'); coach.className = 'su-coach'; coach.setAttribute('role', 'dialog'); coach.setAttribute('aria-label', '설정 안내'); document.body.appendChild(coach);
      addEventListener('scroll', place, { passive: true }); addEventListener('resize', place);
    }
    drawCoach(false);
    if (!redraw) await goTo(it);
    clearInterval(timer); if (mo){ mo.disconnect(); mo = null; }
    if (it.server){   // 서버 조회는 화면이 바뀔 때만 (1.5초마다 조회하면 앱 전체 캐시가 비워져 느려짐)
      let tm = null; mo = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(check, 900); });
      const box = $('view'); if (box) mo.observe(box, { childList: true, subtree: true });
      timer = setInterval(place, 700);
    } else timer = setInterval(check, 1500);
    check();
  }
  function next(){
    const it = Q[cur]; if (it && it.close) try { it.close(); } catch (_) {}
    if (cur + 1 >= Q.length) return finish();
    step(cur + 1);
  }
  async function finish(){
    stop(true); removeEventListener('scroll', place); removeEventListener('resize', place);
    const st = await status(); syncServer(st, true); Q = [];
    const L = left(st);
    toast(L.length ? `설정 ${L.length}개가 남았어요. 내일 아침에 다시 알려 드릴게요` : '필요한 설정을 모두 끝냈어요');
    if ($('setupCard')) card($('setupCard'));
  }

  /* 내 정보 맨 위 카드 */
  async function card(box){
    if (!box) return; ensureCss();
    const st = await status(); const L = left(st);
    if (!L.length && !st.some(x => x.na)){ box.innerHTML = `<div class="card" data-nofold><div class="row-b"><b>설정 안내</b><span class="tag t-ok">모두 끝남</span></div><div class="sub" style="margin-top:4px">새 설정이 생기면 앱이 알려 드려요.</div></div>`; return; }
    const naL = st.filter(x => x.na);
    box.innerHTML = `<div class="card" data-nofold><div class="card-h"><h2>설정 안내</h2><span class="tag ${L.length ? 't-warn' : 't-ok'}">${L.length ? `${L.length}개 남음` : '모두 끝남'}</span></div>
      <div class="su-list" style="margin-top:4px">${st.map(x => `<div class="su-li"><span>${esc(x.it.title)}</span><span style="display:flex;gap:6px;align-items:center">${!x.done ? `<button class="btn small ghost" data-su1="${x.it.id}">${x.na ? '다시 묻기' : '안내'}</button>` : ''}${tagOf(x)}</span></div>`).join('')}</div>
      ${L.length ? '<button class="btn block" id="suCardGo" style="margin-top:10px">남은 설정 하나씩 하기</button>' : ''}
      ${naL.length ? '<div class="sub" style="margin-top:6px">"해당 없음"으로 고른 것은 아침 알림과 안내에서 빠져요.</div>' : ''}</div>`;
    if ($('suCardGo')) $('suCardGo').onclick = () => run();
    box.querySelectorAll('[data-su1]').forEach(b => b.onclick = () => {
      const it = ITEMS.find(x => x.id === b.dataset.su1); if (!it) return;
      if (isNA(it)){ if (it.scope === 'device'){ const s = devNA(); s.delete(it.id); lsSet('pf_su_devna', JSON.stringify([...s])); } else { NA.delete(it.id); lsSet(K('na'), JSON.stringify([...NA])); } syncServer(null, true); }
      run(it.id);
    });
  }

  /* 자동으로 띄울지: 새 계정·업데이트로 처음 보는 항목이 있거나, 오늘 아직 안 띄웠으면 */
  function markSeen(st){
    const seen = new Set(lsJ(K('seen'), [])); st.forEach(x => seen.add(x.it.id));
    lsSet(K('seen'), JSON.stringify([...seen])); lsSet(K('day'), today());
  }
  async function boot(opt = {}){
    if (!S.me || !S.me.active || window.PF_DEMO) return;
    const st = await status();
    syncServer(st);
    const L = left(st);
    if (!L.length){ if (opt.force) toast('설정이 모두 끝나 있어요'); return; }
    if (!opt.force){
      if (opt.deep) return;   // 알림·링크로 다른 화면을 열러 온 거면 방해하지 않음(다음에 열 때 안내)
      const seen = new Set(lsJ(K('seen'), []));
      const fresh = L.some(x => !seen.has(x.it.id));
      if (!fresh && lsGet(K('day')) === today()) return;
    }
    const t0 = Date.now();   // 공지 팝업 등이 떠 있으면 닫힐 때까지 기다림
    const wait = () => { if (Q.length || $('suIntro')) return; if (document.querySelector('.nt-wrap,#menuWrap,.mzc-sheet') && Date.now() - t0 < 120000) return setTimeout(wait, 1500); intro(st); };
    setTimeout(wait, 900);
  }

  window.addEventListener('appinstalled', () => lsSet('pf_su_installed', '1'));
  return { boot, intro, run, card, status, ITEMS, pendingHas: async (id) => left(await status()).some(x => x.it.id === id) };
})();
