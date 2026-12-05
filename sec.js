/* 비서 업무 화면 (비서 워크스테이션) — 업무 캘린더 · 위촉 · 시험·동의서 · 1등 사진판
   · 폰에서는 한 줄, PC(넓은 화면)에서는 달력과 할 일을 나란히
   · 위촉·시험 후보의 주민번호·주소·연락처·계좌는 서버에서 암호화(043). 비서·운영자·그 팀 SM만 열어 봄, 열 때마다 기록
   · 동의서 서명은 이 폰 메모리에만 있다가 PDF에 들어가면 바로 지움 (청구서 서명과 같은 방식)
   · 알림은 비서가 버튼을 눌러야만 나감 (앱이 혼자 보내지 않음), 보낸 기록은 sec_sends */
window.SEC = (function(){
  const DEMO = () => !!window.PF_DEMO || /[?&]demo=/.test(location.search);
  const today = () => iso(new Date());
  const md = (d) => d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '';
  const dowK = ['일', '월', '화', '수', '목', '금', '토'];
  const teamName = (id) => (S.teams || []).find(t => t.id === id)?.name || '';
  const spaced = (t) => String(t || '').replace(/^(\d+)\s*팀$/, '$1 팀');

  /* ---------------- 반복 일정 (매월·매주) ---------------- */
  // day: 매월 n일 (주말이면 앞 금요일로) · dow: 매주 요일(0 일 ~ 6 토)
  const RULES = [
    { k: 'monthly', day: 20, t: '먼슬리 재확인', s: '반송·철회 반영한 지난달 먼슬리 순위 확정 (15일 아님, 20일)', act: 'go:mvp' },
    { k: 'trophy', day: 20, t: '본사 트로피 주문', s: '확정된 지난달 먼슬리 수상자 트로피를 본사에 주문', act: 'go:mvp' },
    { k: 'envelope', dow: 2, t: '위클리 시상 봉투', s: '지난주(화~월) 위클리 수상자 봉투 만들기', act: 'go:mvp' },
    { k: 'w3', dow: 1, t: '3W 25·50·75·100주 달성자', s: '에즈 계약 기준 3W 연속 달성자에게 축하 알림', act: 'w3' },
  ];
  const MILES = [25, 50, 75, 100];
  // 3W 시상(서정원 2026-12-05): 끝난 주(월~일)만 센다. 25·50·75·100주에 닿은 주 = hit, 4주 안이면 이번 시상 대상
  const monOf = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
  function w3Award(r){
    const done = Math.max(0, (r.this_week || 0) >= 3 ? r.streak - 1 : r.streak);   // 이번 주는 아직 진행 중이라 빼고 셈
    const m = [...MILES].reverse().find(x => done >= x), next = MILES.find(x => x > done);
    if (!m) return { done, next };
    const hit = monOf(new Date()); hit.setDate(hit.getDate() - 7 * (1 + done - m));
    return { done, m, next, hit: iso(hit), fresh: done - m < 4 };
  }
  function ruleDay(y, m, n){   // 주말이면 앞 금요일
    const last = new Date(y, m + 1, 0).getDate(); const d = new Date(y, m, Math.min(n, last));
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
    return iso(d);
  }

  /* ---------------- 위촉 서류 · 양식 ---------------- */
  const DOCS = [
    ['pass', '시험합격증 (생명+제3보험)', '1년 안 합격증만'],
    ['edu', '보험연수원 수강 수료증', ''],
    ['id', '신분증 사본', '이름·주민번호 보이게'],
    ['reg', '주민등록 등본', '3개월 안 발급 · 제출용 (열람용 X)'],
    ['abs', '주민등록 초본', '3개월 안 발급 · 제출용 (열람용 X)'],
    ['grad', '졸업증명서', '고졸 이상 · 민원24 · 제출용 (열람용 X)'],
    ['book', '독후감', '세일즈 관련 서적'],
    ['bank', '통장사본', ''],
  ];
  const STAGES = [['exam', '시험 준비'], ['edu', '교육'], ['docs', '서류·위촉'], ['done', '위촉 완료'], ['dropped', '중단']];
  const PII_F = [['rrn', '주민번호', '000000-0000000'], ['address', '주소 (도로명, 등본과 같게)', ''], ['phone', '핸드폰번호', '010-0000-0000'], ['email', '이메일', ''], ['bank', '은행', ''], ['account', '계좌번호', '']];
  function apptForm(a, p){
    p = p || {}; a = a || {}; const v = (x) => x || '';
    return `◆위촉정보◆\n\n팀: ${v(spaced(teamName(a.team_id)))}\n이름: ${v(a.name)}\n주민번호: ${v(p.rrn)}\n주소 (도로명): ${v(p.address)}\n*등본상 주소랑 동일한 주소*\n핸드폰번호: ${v(p.phone)}\n\n이메일: ${v(p.email)}\n은행/계좌번호: ${[p.bank, p.account].filter(Boolean).join(' ')}\n생명시험합격일: ${v(a.exam_passed_at)}\n생명교육이수일 (교육이수 끝난 날짜): ${v(a.edu_done_at)}\n도입자성함: ${v(personName(a.introducer_id))}\n활동지역 예)경기 *한 곳만*: ${v(a.region)}`;
  }
  function examForm(a, p){
    p = p || {}; a = a || {}; const v = (x) => x || '';
    return `◆시험정보◆\n\n팀: ${v(spaced(teamName(a.team_id)))}\n이름: ${v(a.name)}\n주민번호: ${v(p.rrn)}\n주소 (도로명): ${v(p.address)}\n*등본상 주소랑 동일한 주소*\n핸드폰번호: ${v(p.phone)}`;
  }
  const DOCS_TXT = '◆모바일위촉필요서류◆\n\n[필수 구비서류]\n' + DOCS.map(([, t, s]) => `-${t}${s ? ` (${s})` : ''}`).join('\n') + '\n\n**모바일 작성 프로세스 출력 후 전달해 주기\nㄴ 등본, 초본, 졸업증명서는 열람용X, 제출용!!!';

  /* ---------------- 데이터 ---------------- */
  let P = [], STAFF = [];   // 활동 중인 사람 / 총무·비서
  const personName = (id) => (P.find(p => p.id === id) || STAFF.find(p => p.id === id))?.name || '';
  const smOf = (teamId) => P.find(p => p.grade === 'SM' && p.team_id === teamId);
  async function loadAll(){
    const y = S.secY, m = S.secM;
    const from = iso(new Date(y, m, 1)), to = iso(new Date(y, m + 1, 0));
    const [ppl, ev, dn, ap, sends, has, st] = await Promise.all([
      loadPeople(),
      sb.from('sec_events').select('*').gte('day', iso(new Date(y, m - 1, 1))).lte('day', iso(new Date(y, m + 2, 0))).order('day'),
      sb.from('sec_done').select('key'),
      sb.from('appointees').select('*').order('created_at', { ascending: false }),
      sb.from('sec_sends').select('key,kind,title,to_ids,ok,sent_at').order('sent_at', { ascending: false }).limit(300),
      DEMO() ? Promise.resolve({ data: (window.__DB?.appointee_pii || []).map(x => x.appointee_id) }) : sb.rpc('appointee_pii_has'),
      sb.from('profiles').select('id,name,grade,can_sync,is_secretary').eq('active', true).eq('grade', '스태프'),
    ]);
    P = ppl || []; STAFF = st.data || [];
    S.secD = { from, to, ev: ev.data || [], done: new Set((dn.data || []).map(x => x.key)), ap: ap.data || [], sends: sends.data || [], pii: new Set((has.data || []).map(x => typeof x === 'string' ? x : x.appointee_pii_has || x)),
      err: ev.error || ap.error };
  }
  const sentFor = (key) => (S.secD?.sends || []).find(x => x.key === key);

  /* 한 달 일정 만들기 */
  function monthItems(){
    const D = S.secD, y = S.secY, m = S.secM, out = [];
    const last = new Date(y, m + 1, 0).getDate();
    RULES.forEach(r => {
      if (r.day) out.push({ ...r, d: ruleDay(y, m, r.day), key: `${r.k}:${y}-${String(m + 1).padStart(2, '0')}` });
      else for (let i = 1; i <= last; i++){ const dd = new Date(y, m, i); if (dd.getDay() === r.dow) out.push({ ...r, d: iso(dd), key: `${r.k}:${iso(dd)}` }); }
    });
    D.ap.filter(a => !['done', 'dropped'].includes(a.stage)).forEach(a => {
      if (a.exam_date){
        out.push({ k: 'exam', d: a.exam_date, t: `시험 · ${a.name}`, s: `${spaced(teamName(a.team_id))} · 도입자 ${personName(a.introducer_id) || '-'}`, key: `examday:${a.id}`, ap: a, act: 'appt' });
        const pre = iso(addD(new Date(a.exam_date), -3));
        out.push({ k: 'examN', d: pre, t: `시험 알림 · ${a.name}`, s: `시험 ${md(a.exam_date)} — 도입자·SM에게 준비물 안내`, key: `exam:${a.id}`, ap: a, act: 'examN' });
        if (!a.exam_fee_paid) out.push({ k: 'fee', d: iso(addD(new Date(a.exam_date), -7)), t: `시험비 입금 · ${a.name}`, s: '도입자·SM에게 시험비 입금 알림', key: `fee:${a.id}`, ap: a, act: 'fee' });
      }
      if (a.exam_passed_at && !a.info_got_at) out.push({ k: 'apptReq', d: a.exam_passed_at, t: `위촉정보·서류 요청 · ${a.name}`, s: '합격 → 도입자·SM에게 위촉정보와 서류 요청', key: `req:${a.id}`, ap: a, act: 'req' });
    });
    const CR = cardGet();
    if (CR){ const days = [...new Set(CR.rows.map(r => r.day))];
      days.forEach(dd => { const L = CR.rows.filter(r => r.day === dd), d = cardDate(y, m, dd); if (!d) return;
        out.push({ k: 'card', d, t: `카드납 ${L.length}건`, s: `${dd === 'end' ? '말일' : dd + '일'} 이체 · ${L.slice(0, 8).map(r => `${r.cust}(${r.ins}·${r.fc})`).join(', ')}${L.length > 8 ? ` 외 ${L.length - 8}건` : ''}`, key: `card:${d}`, act: 'cardDay', day: dd }); });
      const soon = CR.rows.filter(r => cardSoon(r)).length;
      if (soon) out.push({ k: 'card', d: ruleDay(y, m, 1), t: `카드 만료 임박 ${soon}건`, s: '두 달 안에 유효기간이 끝나는 카드 — 담당 FC에게 새 카드 받기 알림', key: `cardexp:${y}-${m + 1}`, act: 'cardExp' }); }
    D.ev.forEach(e => out.push({ k: 'ev', d: e.day, t: (e.kind === 'ops' ? '총무 · ' : '') + e.title, s: e.memo || (e.kind === 'ops' ? '총무 일정' : '직접 넣은 일정'), key: `ev:${e.id}`, ev: e }));
    return out.filter(x => x.d >= iso(new Date(y, m, 1)) && x.d <= iso(new Date(y, m + 1, 0))).sort((a, b) => a.d.localeCompare(b.d));
  }
  const isDone = (it) => (it.act === 'cardDay' ? (cardGet()?.rows || []).filter(r => r.day === it.day).every(r => S.secD.done.has(`cardrow:${it.d.slice(0, 7)}:${cardKey(r)}`)) : false) || S.secD.done.has(it.key) || (it.ap && it.k === 'fee' && it.ap.exam_fee_paid) || (it.k === 'apptReq' && it.ap.info_got_at);

  /* ---------------- 화면 ---------------- */
  // 총무 화면에서 위촉 목록만 빌려 쓸 때(apView)는 그 칸만 다시 그림
  const refresh = () => S.secBox && document.body.contains(S.secBox) ? apView(S.secBox, S.secOpts) : view();
  async function apView(box, opts = {}){
    S.secBox = box; S.secOpts = opts;
    if (S.secY == null){ const n = new Date(); S.secY = n.getFullYear(); S.secM = n.getMonth(); S.secDay = today(); }
    if (!box.querySelector('.sec-grid')) box.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
    if (!S.teams?.length) await loadTeams();
    await loadAll();
    drawApList(opts.mode || 'appt');
  }
  async function view(){
    S.secBox = null; S.secOpts = null;
    S.secView = S.secView || 'cal';
    if (S.secY == null){ const n = new Date(); S.secY = n.getFullYear(); S.secM = n.getMonth(); S.secDay = today(); }
    const v = $('view');
    if (!$('secMain')) v.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
    if (!S.teams?.length) await loadTeams();
    await loadAll();
    if (S.tab !== 'sec') return;
    const segs = [['cal', '업무 캘린더'], ['req', '요청함'], ['card', '카드납'], ['appt', '위촉'], ['exam', '시험·동의서'], ['photo', '1등 사진판'], ['w3', '3W 시상'], ['sheet', '실적표 만들기'], ['notice', '공지'], ['collect', '취합'], ['check', '확인 요청'], ['ack', '확인 현황']];   // 공지~확인 현황: chongmu.js 화면 같이 씀 (db/048)
    const act = S.secD.ap.filter(a => !['done', 'dropped'].includes(a.stage));
    v.innerHTML = `<div class="sec-head"><div><div class="sec-ttl">비서 업무</div><div class="sub">${new Date().getMonth() + 1}월 ${new Date().getDate()}일 ${dowK[new Date().getDay()]}요일 · 진행 중인 위촉 후보 ${act.length}명</div></div>
      <div class="sec-acts"><div class="seg seg-pill" style="margin:0">${segs.map(([k, l]) => `<button data-sv="${k}" class="${S.secView === k ? 'on' : ''}">${l}</button>`).join('')}</div><button class="btn small ghost" id="secFb" type="button">오류·의견 보내기</button></div></div>
      ${S.secD.err ? `<div class="card warn">아직 서버에 비서 기능(DB 043)이 없어요. 적용 후 다시 열어 주세요. (${esc(S.secD.err.message)})</div>` : ''}
      <div id="secMain"></div>`;
    v.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => { S.secView = b.dataset.sv; view(); scrollTo(0, 0); });
    $('secFb').onclick = () => fbSheet(screenLabel());
    if (['notice', 'collect', 'check', 'ack'].includes(S.secView)){   // 비서도 공지·취합·확인 요청 (서정원 2026-12-04)
      $('secMain').innerHTML = '<div id="hub"></div>'; S.wsSec = S.secView;
      return S.secView === 'notice' ? wsNotice() : S.secView === 'ack' ? hubAck() : wsReqs(S.secView);
    }
    if (S.secView === 'sheet') return window.PSHEET ? PSHEET.view($('secMain')) : null;   // 실적표 6장 (perfsheet.js)
    ({ cal: drawCal, req: drawReq, card: drawCard, appt: drawAppt, exam: drawExam, photo: drawPhoto, w3: drawW3 }[S.secView] || drawCal)();
  }

  /* ---- 업무 캘린더 ---- */
  function itemHtml(it, opt = {}){
    const done = isDone(it), sent = sentFor(it.key);
    const btns = [];
    if (it.act === 'unpaid' || it.act === 'lapse' || it.act === 'w3' || it.act === 'free') btns.push(`<button class="btn small" data-ia="${it.act}" data-key="${esc(it.key)}">알림 보내기</button>`);
    if (it.act === 'examN' || it.act === 'fee' || it.act === 'req') btns.push(`<button class="btn small" data-ia="${it.act}" data-ap="${it.ap.id}" data-key="${esc(it.key)}">알림 보내기</button>`);
    if (it.act === 'cardDay') btns.push(`<button class="btn small ghost" data-ia="cardDay" data-day="${it.day}">카드납 목록</button>`);
    if (it.act === 'cardExp') btns.push(`<button class="btn small" data-ia="cardExp" data-key="${esc(it.key)}">알림 보내기</button>`);
    if (it.act === 'go:mvp') btns.push(`<button class="btn small ghost" data-ia="mvp">MVP 문구 보기</button>`);
    if (it.ap) btns.push(`<button class="btn small ghost" data-ia="open" data-ap="${it.ap.id}">후보 보기</button>`);
    if (it.k === 'ev') btns.push(`<button class="btn small ghost" data-ia="del" data-ev="${it.ev.id}">지우기</button>`);
    return `<div class="sec-item${done ? ' done' : ''}">
      <button class="sec-chk${done ? ' on' : ''}" data-done="${esc(it.key)}" aria-label="끝냄 표시">${done ? ic('check', 14) : ''}</button>
      <div style="flex:1;min-width:0"><div class="t1">${opt.date ? `<span class="sub">${md(it.d)} ${dowK[new Date(it.d + 'T00:00').getDay()]}</span> ` : ''}${esc(it.t)}${sent ? ` <span class="tag t-ok">보냄 ${md(sent.sent_at.slice(0, 10))} · ${sent.ok}명</span>` : ''}</div>
        <div class="t2">${esc(it.s || '')}</div>${btns.length ? `<div class="sec-btns">${btns.join('')}</div>` : ''}</div></div>`;
  }
  function drawCal(){
    const box = $('secMain'); if (!box) return;
    const y = S.secY, m = S.secM, items = monthItems(), t0 = today();
    const first = new Date(y, m, 1), last = new Date(y, m + 1, 0).getDate(), lead = first.getDay();
    const byDay = {}; items.forEach(it => (byDay[it.d] = byDay[it.d] || []).push(it));
    let cells = ''; for (let i = 0; i < lead; i++) cells += '<div class="cal-c empty"></div>';
    for (let d = 1; d <= last; d++){ const ds = iso(new Date(y, m, d)), L = byDay[ds] || [], open = L.filter(x => !isDone(x)).length;
      cells += `<button class="cal-c${ds === t0 ? ' today' : ''}${ds === S.secDay ? ' sel' : ''}${[0, 6].includes(new Date(y, m, d).getDay()) ? ' we' : ''}" data-day="${ds}"><span class="n">${d}</span>
        ${L.slice(0, 3).map(x => `<span class="cal-e${isDone(x) ? ' dn' : ''} k-${x.k}">${esc(x.t)}</span>`).join('')}${L.length > 3 ? `<span class="cal-more">+${L.length - 3}</span>` : ''}${open ? `<i class="cal-dot"></i>` : ''}</button>`; }
    const sel = S.secDay, selL = byDay[sel] || [];
    const wk0 = iso(addD(new Date(), -((new Date().getDay() + 6) % 7))), wk1 = iso(addD(new Date(wk0), 6));
    const late = items.filter(x => x.d < t0 && !isDone(x));
    const week = items.filter(x => x.d >= wk0 && x.d <= wk1);
    box.innerHTML = `<div class="sec-grid">
      <div class="card"><div class="cal-top"><button class="btn small ghost" data-mon="-1">이전 달</button><b>${y}년 ${m + 1}월</b><button class="btn small ghost" data-mon="1">다음 달</button></div>
        <div class="cal">${dowK.map((k, i) => `<div class="cal-h${i === 0 || i === 6 ? ' we' : ''}">${k}</div>`).join('')}${cells}</div>
        <div class="foot">매월 20일 먼슬리 재확인·트로피 주문 · 매주 월 3W · 화 위클리 봉투 (주말이면 앞 금요일) · 카드납은 올린 카드납 파일의 이체일대로</div></div>
      <div>
        <div class="card"><div class="card-h"><h2>${md(sel)} ${dowK[new Date(sel + 'T00:00').getDay()]}요일</h2><button class="btn small ghost" id="evAdd">일정 넣기</button></div>
          ${selL.map(x => itemHtml(x)).join('') || '<div class="empty">이날 일정이 없어요.</div>'}
          <div id="evForm"></div></div>
        ${late.length ? `<div class="card warn"><div class="card-h"><h2>지난 일정 중 안 끝낸 것</h2><span class="sub">${late.length}개</span></div>${late.map(x => itemHtml(x, { date: true })).join('')}</div>` : ''}
        <div class="card"><div class="card-h"><h2>이번 주</h2><span class="sub">${md(wk0)} ~ ${md(wk1)}</span></div>${week.map(x => itemHtml(x, { date: true })).join('') || '<div class="empty">이번 주 일정이 없어요.</div>'}</div>
      </div></div>`;
    box.querySelectorAll('[data-mon]').forEach(b => b.onclick = () => { const d = new Date(S.secY, S.secM + Number(b.dataset.mon), 1); S.secY = d.getFullYear(); S.secM = d.getMonth(); S.secDay = iso(d); view(); });
    box.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { S.secDay = b.dataset.day; drawCal(); if (innerWidth < 900) $('evAdd')?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    $('evAdd').onclick = () => { $('evForm').innerHTML = `<div style="margin-top:12px"><label>날짜</label><input type="date" id="evD" value="${sel}" /><label>할 일</label><input id="evT" maxlength="100" placeholder="예: 신입 위촉식 준비" /><label>메모</label><input id="evM" maxlength="500" />
      <button class="btn block" id="evSave">넣기</button></div>`; $('evT').focus();
      $('evSave').onclick = async () => { const t = $('evT').value.trim(); if (!t) return toast('할 일을 적어 주세요');
        const { error } = await sb.from('sec_events').insert({ day: $('evD').value || sel, title: t, memo: $('evM').value.trim() || null }); if (error) return toast(error.message); S.secDay = $('evD').value || sel; toast('넣었어요'); view(); }; };
    bindItems(box, items);
  }
  function bindItems(box, items){
    box.querySelectorAll('[data-done]').forEach(b => b.onclick = async () => {
      const key = b.dataset.done, on = S.secD.done.has(key);
      const it = items.find(x => x.key === key);
      if (it && it.k === 'fee' && !on){ await apUpdate(it.ap.id, { exam_fee_paid: today() }, '시험비 입금 확인으로 표시했어요'); return view(); }
      const { error } = on ? await sb.from('sec_done').delete().eq('key', key) : await sb.from('sec_done').insert({ key });
      if (error) return toast(error.message); on ? S.secD.done.delete(key) : S.secD.done.add(key); toast(on ? '다시 할 일로' : '끝냄'); ({ cal: drawCal, appt: drawAppt, exam: drawExam }[S.secView] || drawCal)();
    });
    box.querySelectorAll('[data-ia]').forEach(b => b.onclick = () => {
      const a = b.dataset.ia, key = b.dataset.key, ap = S.secD.ap.find(x => x.id === b.dataset.ap);
      if (a === 'mvp'){ S.tab = isSec() ? 'sperf' : 'rank'; S.rankView = 'mvp'; renderShell(); scrollTo(0, 0); return; }
      if (a === 'open'){ S.secView = ap.stage === 'exam' ? 'exam' : 'appt'; S.secOpen = ap.id; view(); return; }
      if (a === 'del'){ if (!confirm('이 일정을 지울까요?')) return; sb.from('sec_events').delete().eq('id', b.dataset.ev).then(({ error }) => { if (error) toast(error.message); else view(); }); return; }
      if (a === 'unpaid' || a === 'lapse') return polNotify(a, key);
      if (a === 'w3') return w3Notify(key);
      if (a === 'free') return freeNotify(key);
      if (a === 'cardDay'){ S.secView = 'card'; S.cardDay = b.dataset.day; view(); return; }
      if (a === 'cardExp') return cardExpNotify(key);
      if (a === 'examN' || a === 'fee' || a === 'req') return apNotify(a, ap, key);
    });
  }

  /* ---------------- 알림 보내기 ---------------- */
  // msgs: [{ ids:[], title, body, url }] — 보내기 전 확인 창에서 받는 사람·문구를 보여 줌
  function sendSheet({ title, intro, msgs, key, kind, edit }){
    document.getElementById('secSheet')?.remove();
    const d = document.createElement('div'); d.id = 'secSheet'; d.className = 'nt-wrap';
    const close = () => d.remove();
    const all = new Set(msgs.flatMap(x => x.ids));
    const sent = key && sentFor(key);
    d.innerHTML = `<div class="nt-card sec-card" role="dialog" aria-modal="true"><div class="nt-top"><b style="font-size:16px">${esc(title)}</b><button class="btn small ghost" id="ssX">닫기</button></div>
      ${intro ? `<div class="muted" style="margin:8px 0">${intro}</div>` : ''}
      ${sent ? `<div class="exp-note">이미 ${md(sent.sent_at.slice(0, 10))}에 ${sent.ok}명에게 보냈어요. 다시 보내면 한 번 더 가요.</div>` : ''}
      ${edit ? `<label>제목</label><input id="ssT" maxlength="60" value="${esc(msgs[0].title)}" /><label>내용</label><textarea id="ssB" rows="5" maxlength="400">${esc(msgs[0].body)}</textarea>` : ''}
      <div class="sec-msgs">${msgs.map((x, i) => `<label class="sec-msg"><input type="checkbox" data-mi="${i}" checked /><div><div class="t1">${esc(x.ids.map(personName).filter(Boolean).join(', ') || '받는 사람 없음')}</div>${edit ? '' : `<div class="t2"><b>${esc(x.title)}</b><br>${esc(x.body).replace(/\n/g, '<br>')}</div>`}</div></label>`).join('') || '<div class="empty">보낼 사람이 없어요.</div>'}</div>
      <div class="muted" style="font-size:12px;margin:8px 0">앱 폰 알림으로 가요. 알림을 안 켠 사람은 못 받으니, 급한 건은 카톡도 같이 보내 주세요.</div>
      <button class="btn block" id="ssGo" ${all.size ? '' : 'disabled'}>${all.size}명에게 보내기</button></div>`;
    document.body.appendChild(d);
    $('ssX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
    $('ssGo').onclick = async () => {
      const pick = msgs.filter((_, i) => d.querySelector(`[data-mi="${i}"]`).checked).map(x => edit ? { ...x, title: $('ssT').value.trim() || x.title, body: $('ssB').value.trim() } : x);
      if (!pick.length) return toast('받는 사람을 골라 주세요');
      $('ssGo').disabled = true; $('ssGo').textContent = '보내는 중…';
      const r = await push({ key, kind, msgs: pick });
      if (r.error){ $('ssGo').disabled = false; $('ssGo').textContent = '다시 보내기'; return toast('보내지 못했어요: ' + r.error); }
      close(); toast(`보냈어요 · ${r.people ?? ''}명에게 (폰 ${r.ok || 0}대 받음)`); refresh();
    };
  }
  async function push(payload){
    if (DEMO()){ await new Promise(r => setTimeout(r, 500)); const n = new Set(payload.msgs.flatMap(x => x.ids)).size;
      (window.__DB.sec_sends = window.__DB.sec_sends || []).unshift({ key: payload.key, kind: payload.kind, title: payload.msgs[0].title, to_ids: [], ok: n, sent_at: new Date().toISOString() }); return { people: n, ok: n, fail: 0 }; }
    const { data: ss } = await sb.auth.getSession(); if (!ss?.session) return { error: '다시 로그인해 주세요' };
    return fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'sec_push', ...payload }) })
      .then(r => r.json()).catch(e => ({ error: '연결 실패: ' + e.message }));
  }
  const withSm = (ids) => { const out = new Set(ids); ids.forEach(id => { const p = P.find(x => x.id === id); const sm = p && smOf(p.team_id); if (sm) out.add(sm.id); }); return [...out]; };

  async function polNotify(kind, key){
    const q = kind === 'unpaid' ? sb.from('policies').select('owner_id,recruiter_id,unpaid_count,contractor_name').eq('status', '정상').gte('unpaid_count', 1).limit(5000)
      : sb.from('policies').select('owner_id,recruiter_id,unpaid_count,contractor_name').eq('status', '실효').limit(5000);
    const { data, error } = await q; if (error) return toast(error.message);
    const by = {}; (data || []).forEach(x => { const id = x.owner_id || x.recruiter_id; if (!id || !P.some(p => p.id === id)) return; (by[id] = by[id] || []).push(x); });
    const msgs = Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([id, l]) => {
      const soon = l.filter(x => (x.unpaid_count || 0) >= 2).length;
      return kind === 'unpaid'
        ? { ids: [id], title: `미납 ${l.length}건${soon ? ` · 실효예정 ${soon}건` : ''}`, body: `${l.slice(0, 3).map(x => x.contractor_name).filter(Boolean).join(', ')}${l.length > 3 ? ' 외' : ''} 고객님 보험료가 빠지지 않았어요. 실효 전에 연락해 주세요.\n계약관리 › 미납·실효예정`, url: '?tab=work&wv=unpaid' }
        : { ids: [id], title: `실효 계약 ${l.length}건 — 부활 안내`, body: `${l.slice(0, 3).map(x => x.contractor_name).filter(Boolean).join(', ')}${l.length > 3 ? ' 외' : ''} 고객님 계약이 실효됐어요. 부활 가능 기간 안에 안내해 주세요.\n계약관리 › 실효`, url: '?tab=work&wv=lapsed' };
    });
    // SM에게는 팀 요약 한 통
    const team = {}; msgs.forEach(x => { const p = P.find(q => q.id === x.ids[0]); if (p?.team_id) team[p.team_id] = (team[p.team_id] || 0) + by[x.ids[0]].length; });
    Object.entries(team).forEach(([t, n]) => { const sm = smOf(t); if (sm) msgs.push({ ids: [sm.id], title: `우리 팀 ${kind === 'unpaid' ? '미납' : '실효'} ${n}건`, body: `${kind === 'unpaid' ? '미납' : '실효'} 계약이 있는 팀원에게 알림을 보냈어요. 우리 팀 › 실효·미납에서 팀원별로 볼 수 있어요.`, url: '?tab=team&f=lapse' }); });
    sendSheet({ title: kind === 'unpaid' ? '미납·실효예정 알림' : '실효 알림', intro: `${Object.keys(by).length}명 FC + 그 팀 SM`, msgs, key, kind });
  }
  async function w3Rows(){
    const { data, error } = await sb.rpc('three_w_board'); if (error){ toast(error.message); return null; }
    return (data || []).filter(r => r.grade !== 'BM').map(r => ({ ...r, a: w3Award(r) }));
  }
  // 달성한 주 이후에 그 사람에게 3W 축하 알림이 나갔으면 보낸 것으로 봄 (같은 달성에 두 번 안 가게)
  const w3Sent = (r) => (S.secD?.sends || []).some(s => s.kind === 'w3' && (s.to_ids || []).includes(r.member_id) && String(s.sent_at).slice(0, 10) >= r.a.hit);
  async function w3Notify(key){
    const L = await w3Rows(); if (!L) return;
    const msgs = L.filter(r => r.a.fresh && !w3Sent(r)).map(r => ({ ids: withSm([r.member_id]), title: `3W ${r.a.m}주 달성 축하해요!`, body: `${r.name} 님, 매주 3건을 ${r.a.m}주 연속 이어 오셨어요. 파워지점이 함께 축하드려요.`, url: '?tab=rank&rv=w3' }));
    sendSheet({ title: '3W 25·50·75·100주 달성자', intro: msgs.length ? '3W 연속 주수가 25·50·75·100주에 닿은 지 4주가 안 됐고, 아직 축하 알림을 안 받은 사람이에요. 본인과 그 팀 SM에게 가요.' : '이번에 새로 축하할 사람이 없어요.', msgs, key: key || `w3:${iso(monOf(new Date()))}`, kind: 'w3' });
  }
  async function drawW3(){
    const box = $('secMain'); if (!box) return;
    box.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
    const L = await w3Rows(); if (!$('secMain') || S.secView !== 'w3' || !L) return;
    const now = L.filter(r => r.a.fresh).sort((x, y) => y.a.m - x.a.m || y.a.done - x.a.done);
    const soon = L.filter(r => !r.a.fresh && r.a.next && r.a.done > 0 && r.a.next - r.a.done <= 4).sort((x, y) => (x.a.next - x.a.done) - (y.a.next - y.a.done));
    const past = L.filter(r => r.a.m && !r.a.fresh).sort((x, y) => y.a.done - x.a.done);
    const who = (r) => `${esc(spaced(r.team || ''))} ${esc(r.name)}`;
    const item = (t1, t2) => `<div class="sec-item"><div style="flex:1;min-width:0"><div class="t1">${t1}</div><div class="t2">${t2}</div></div></div>`;
    box.innerHTML = `<div class="card"><div class="card-h"><h2>3W 시상 대상</h2><span class="sub">${now.length}명</span></div>
      <div class="muted" style="margin-bottom:6px">월~일 한 주에 월납 1만원 이상 계약 3건(계약일 기준, 정상·미결)을 몇 주 연속 이어 갔는지예요. 앱 가입자만, 끝난 주까지만 세요. 25·50·75·100주에 닿고 4주가 안 지난 사람이 이번 시상 대상이에요.</div>
      ${now.map(r => item(`${who(r)} <span class="tag t-ok">${r.a.m}주 달성</span>`, `${md(r.a.hit)} 주에 달성 · 지금 ${r.a.done}주 연속 · ${w3Sent(r) ? '축하 알림 보냄' : '축하 알림 아직'}`)).join('') || '<div class="empty" style="padding:8px 0">이번에 시상할 사람이 없어요.</div>'}
      ${now.length ? `<div class="sec-btns"><button class="btn small" id="w3Go">축하 알림 보내기</button><button class="btn small ghost" id="w3Cp">명단 복사</button></div>` : ''}</div>
      <div class="card"><div class="card-h"><h2>곧 달성</h2><span class="sub">4주 안</span></div>
      ${soon.map(r => item(who(r), `지금 ${r.a.done}주 연속 · ${r.a.next}주까지 ${r.a.next - r.a.done}주 남음${r.this_week ? ` · 이번 주 ${Math.min(r.this_week, 3)}/3건` : ''}`)).join('') || '<div class="empty" style="padding:8px 0">4주 안에 닿을 사람이 없어요.</div>'}</div>
      ${past.length ? `<div class="card"><div class="card-h"><h2>지난 달성자</h2><span class="sub">지금도 이어 가는 중</span></div>${past.map(r => item(who(r), `${r.a.m}주 달성(${md(r.a.hit)} 주) · 지금 ${r.a.done}주 연속${r.a.next ? ` · ${r.a.next}주까지 ${r.a.next - r.a.done}주` : ''}`)).join('')}</div>` : ''}`;
    if ($('w3Go')) $('w3Go').onclick = () => w3Notify();
    if ($('w3Cp')) $('w3Cp').onclick = () => copyText(`3W 시상 대상 (${md(iso(new Date()))} 기준)\n` + now.map(r => `${spaced(r.team || '')} ${r.name} ${r.a.m}주 달성`).join('\n'), '명단을 복사했어요');
  }
  function freeNotify(key){
    const ids = P.filter(p => ['FC', 'ASM', 'SM'].includes(p.grade)).map(p => p.id);
    sendSheet({ title: '카드납 알림', intro: '받는 사람을 고르고 문구를 고쳐 보내세요. 기본은 지점 FC 전체예요.', edit: true, key, kind: 'card',
      msgs: [{ ids, title: '카드납 계약 확인', body: '카드 유효기간 만료·한도 초과로 이번 달 보험료가 빠지지 않을 수 있어요. 카드납 고객님께 카드 정보를 확인해 주세요.', url: '?tab=work&wv=unpaid' }] });
  }
  function apNotify(kind, a, key){
    if (!a) return;
    const ids = [a.introducer_id, smOf(a.team_id)?.id].filter(Boolean);
    const who = `${spaced(teamName(a.team_id))} ${a.name}`;
    const M = {
      examN: { title: `시험 안내 · ${a.name} 님 ${md(a.exam_date)}`, body: `${who} 님 생명보험 설계사 시험이 ${md(a.exam_date)}이에요. 신분증·수험표 챙기도록 한 번 더 안내해 주세요.` },
      fee: { title: `시험비 입금 · ${a.name} 님`, body: `${who} 님 시험비 입금을 확인해 주세요. 입금하면 비서에게 알려 주세요.` },
      req: { title: `위촉정보·서류 요청 · ${a.name} 님`, body: `${who} 님 위촉정보와 위촉서류를 비서에게 보내 주세요.\n${DOCS.map(x => x[1]).join(', ')}\n등본·초본·졸업증명서는 제출용(열람용 X)이에요.` },
    }[kind];
    if (kind === 'toOpsExam' || kind === 'toOpsAppt'){   // 비서 → 총무: 확인 끝난 시험·위촉 서류 넘기기
      const ops = STAFF.filter(p => p.can_sync && !p.is_secretary).map(p => p.id);
      const docs = a.docs || {}, miss = DOCS.filter(([k]) => !docs[k]).map(x => x[1]);
      const exam = kind === 'toOpsExam';
      return sendSheet({ title: exam ? '시험 서류 총무께 전달' : '위촉 서류 총무께 전달', intro: ops.length ? '총무님 폰으로 알림이 가요. 서류 원본·출력물은 따로 전달해 주세요.' : '앱에 총무 계정이 없어요. 총무님이 가입·승인된 뒤 보낼 수 있어요.', key: `${exam ? 'opsExam' : 'opsAppt'}:${a.id}`, kind: 'handoff',
        msgs: [{ ids: ops, title: `${exam ? '시험' : '위촉'} 서류 전달 · ${who} 님`, body: exam ? `${who} 님 시험정보·동의서${a.exam_fee_paid ? '·시험비 입금' : ''} 확인했어요. 시험 신청 부탁드려요.${a.exam_date ? `\n시험일 ${md(a.exam_date)}` : ''}`
          : `${who} 님 위촉정보·서류 확인했어요. 위촉 진행 부탁드려요.${miss.length ? `\n아직 안 받은 서류: ${miss.join(', ')}` : '\n필요서류 8개 모두 받음'}`, url: '?tab=home' }] });
    }
    sendSheet({ title: { examN: '시험 알림', fee: '시험비 입금 알림', req: '위촉정보·서류 요청' }[kind], intro: `받는 사람: 도입자 ${esc(personName(a.introducer_id) || '없음')} · ${esc(spaced(teamName(a.team_id)))} SM ${esc(smOf(a.team_id)?.name || '없음')}`,
      msgs: [{ ids, ...M, url: '?tab=home' }], key, kind });
  }

  /* ---------------- 위촉 ---------------- */
  async function apUpdate(id, patch, msg){
    const { error } = await sb.from('appointees').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
    if (error){ toast(error.message); return false; } if (msg) toast(msg); return true;
  }
  function apCard(a, mode){
    const open = S.secOpen === a.id, docs = a.docs || {}, nDocs = DOCS.filter(([k]) => docs[k]).length;
    const team = spaced(teamName(a.team_id)), intro = personName(a.introducer_id), sm = smOf(a.team_id)?.name;
    const stTag = { exam: 't-sub', edu: 't-warn', docs: 't-warn', done: 't-ok', dropped: 't-bad' }[a.stage];
    const dateIn = (k, l) => `<div><label>${l}</label><input type="date" data-af="${k}" value="${a[k] || ''}" /></div>`;
    const head = `<div class="row-b" data-aopen="${a.id}" style="cursor:pointer"><div><b>${esc(a.name)}</b> <span class="tag ${stTag}">${(STAGES.find(s => s[0] === a.stage) || [])[1]}</span>${S.secD.pii.has(a.id) ? ' <span class="tag t-sub">개인정보 있음</span>' : ''}${a.round_id ? ' <span class="tag t-sub">취합 연결</span>' : ''}${a.ops_checked_at ? ' <span class="tag t-ok">총무 검토</span>' : ''}${a.hq_sent_at ? ' <span class="tag t-ok">본사 제출</span>' : ''}
        <div class="t2">${esc(team || '팀 없음')} · 도입자 ${esc(intro || '-')}${a.region ? ' · ' + esc(a.region) : ''}</div></div>
      <div class="sub" style="text-align:right">${mode === 'exam' ? (a.exam_date ? `시험 ${md(a.exam_date)}` : '시험일 미정') : `서류 ${nDocs}/${DOCS.length}`}<br>${a.exam_fee_paid ? '시험비 입금' : mode === 'exam' ? '<span style="color:var(--bad)">시험비 미입금</span>' : ''}</div></div>`;
    if (!open) return `<div class="card sec-ap">${head}</div>`;
    return `<div class="card sec-ap open" data-aid="${a.id}">${head}
      <div class="grid2" style="margin-top:12px">
        <div><label>단계</label><select data-af="stage">${STAGES.map(([k, l]) => `<option value="${k}" ${a.stage === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label>팀</label><select data-af="team_id"><option value="">없음</option>${(S.teams || []).map(t => `<option value="${t.id}" ${t.id === a.team_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
        <div><label>도입자</label><select data-af="introducer_id"><option value="">없음</option>${P.filter(p => !a.team_id || p.team_id === a.team_id).map(p => `<option value="${p.id}" ${p.id === a.introducer_id ? 'selected' : ''}>${esc(p.name)} ${esc(p.grade)}</option>`).join('')}</select></div>
        <div><label>활동지역 (한 곳만)</label><input data-af="region" maxlength="20" value="${esc(a.region || '')}" placeholder="예: 경기" /></div>
        ${dateIn('exam_date', '시험일')}${dateIn('exam_fee_paid', '시험비 입금 확인일')}${dateIn('consent_at', '시험 동의서 서명일')}${dateIn('exam_passed_at', '생명시험 합격일')}
        ${dateIn('edu_done_at', '생명교육 이수일 (끝난 날)')}${dateIn('info_got_at', '위촉정보 받은 날')}${dateIn('printed_at', '모바일 작성 출력·전달')}${dateIn('appointed_at', '위촉일')}
      </div>
      <label>메모</label><input data-af="memo" maxlength="500" value="${esc(a.memo || '')}" />
      <div class="sec-sub">모바일 위촉 필요서류 <span class="sub">${nDocs}/${DOCS.length} · 누르면 받은 날로 체크</span></div>
      <div class="sec-docs">${DOCS.map(([k, t, s]) => `<button class="sec-doc${docs[k] ? ' on' : ''}" data-doc="${k}"><span class="sec-chk${docs[k] ? ' on' : ''}">${docs[k] ? ic('check', 13) : ''}</span><span><b>${t}</b>${s ? `<span class="sub"> · ${s}</span>` : ''}${docs[k] ? `<span class="sub"> · ${md(docs[k])}</span>` : ''}</span></button>`).join('')}</div>
      <div class="sec-sub">개인정보 <span class="sub">암호화 저장 · 비서·운영자·${esc(team || '그 팀')} SM만 · 열면 기록 남음 · 위촉 30일 뒤 자동 삭제</span></div>
      <div id="pii-${a.id}">${S.secPii?.id === a.id ? piiForm(a, S.secPii.v) : `<button class="btn small ghost" data-pii="open">${S.secD.pii.has(a.id) ? '개인정보 열기' : '개인정보 넣기'}</button>`}</div>
      <div class="sec-sub">알림·양식</div>
      <div class="sec-btns">
        <button class="btn small" data-an="req">위촉정보·서류 요청 알림</button>
        <button class="btn small" data-an="examN" ${a.exam_date ? '' : 'disabled'}>시험 알림</button>
        <button class="btn small" data-an="fee">시험비 입금 알림</button>
        <button class="btn small ghost" data-cp="appt">위촉정보 양식 복사</button>
        <button class="btn small ghost" data-cp="exam">시험정보 양식 복사</button>
        <button class="btn small ghost" data-cp="docs">필요서류 안내 복사</button>
        <button class="btn small ghost" data-sign="1">시험 동의서 서명 받기</button>
        ${S.secOpts?.ops ? `<button class="btn small${a.ops_checked_at ? ' ghost' : ''}" data-ops="ops_checked_at">${a.ops_checked_at ? `총무 검토 끝 ${md(a.ops_checked_at)} (취소)` : '총무 검토 끝'}</button>
          <button class="btn small${a.hq_sent_at ? ' ghost' : ''}" data-ops="hq_sent_at">${a.hq_sent_at ? `본사 제출 ${md(a.hq_sent_at)} (취소)` : '본사 제출'}</button>`
          : `<button class="btn small" data-an="${a.stage === 'exam' ? 'toOpsExam' : 'toOpsAppt'}">${a.stage === 'exam' ? '시험 서류 총무께 전달' : '위촉 서류 총무께 전달'}</button>`}
      </div>
      <div class="row-b" style="margin-top:12px"><span class="sub">도입자 ${esc(intro || '-')} · SM ${esc(sm || '-')}</span><button class="btn small danger" data-adel="1">후보 지우기</button></div>
    </div>`;
  }
  function piiForm(a, v){
    v = v || {};
    return `<div class="grid2">${PII_F.map(([k, l, ph]) => `<div${k === 'address' ? ' style="grid-column:1/-1"' : ''}><label>${l}</label><input data-pf="${k}" value="${esc(v[k] || '')}" placeholder="${ph}" autocomplete="off" /></div>`).join('')}</div>
      <div class="sec-btns"><button class="btn small" data-pii="save">암호화해서 저장</button><button class="btn small ghost" data-pii="close">닫기 (화면에서 지움)</button></div>`;
  }
  function apList(mode){
    const all = S.secD.ap, st = S.secApF || 'active';
    const L = mode === 'exam' ? all.filter(a => a.stage === 'exam') : all.filter(a => st === 'active' ? !['done', 'dropped'].includes(a.stage) : a.stage === st);
    return L;
  }
  function drawAppt(){ drawApList('appt'); }
  function drawExam(){ drawApList('exam'); }
  function drawApList(mode){
    const box = S.secBox || $('secMain'); if (!box) return;
    const OPS = !!S.secOpts?.ops;
    const L = apList(mode), all = S.secD.ap;
    const cnt = (f) => f === 'active' ? all.filter(a => !['done', 'dropped'].includes(a.stage)).length : all.filter(a => a.stage === f).length;
    const side = mode === 'exam'
      ? `<div class="card"><div class="card-h"><h2>시험 응시용 동의서</h2></div><div class="muted">「개인(신용)정보의 처리 동의서 (보험설계사 시험응시용)」를 이 폰에서 후보가 직접 서명하면 PDF로 바로 만들어져요. 출력하거나 저장하세요. 서명은 서버에 남지 않아요.</div>
          <button class="btn block" id="signFree" style="margin-top:10px">후보 고르지 않고 동의서 만들기</button></div>
        <div class="card"><div class="card-h"><h2>시험정보 양식</h2><button class="btn small ghost" id="cpExamBlank">빈 양식 복사</button></div><pre class="sec-pre">${esc(examForm())}</pre></div>`
      : `<div class="card"><div class="card-h"><h2>위촉정보 양식</h2><button class="btn small ghost" id="cpApptBlank">빈 양식 복사</button></div><pre class="sec-pre">${esc(apptForm())}</pre></div>
        <div class="card"><div class="card-h"><h2>모바일 위촉 필요서류</h2><button class="btn small ghost" id="cpDocsBlank">안내 복사</button></div><pre class="sec-pre">${esc(DOCS_TXT)}</pre></div>`;
    box.innerHTML = `<div class="sec-grid">
      <div>
        ${mode === 'appt' ? `<div class="seg seg-sm">${[['active', '진행 중'], ['done', '위촉 완료'], ['dropped', '중단']].map(([k, l]) => `<button data-af2="${k}" class="${(S.secApF || 'active') === k ? 'on' : ''}">${l} ${cnt(k)}</button>`).join('')}</div>` : ''}
        <div class="card"><div class="card-h"><h2>${mode === 'exam' ? '시험 준비 중인 후보' : '위촉 후보'}</h2><button class="btn small" id="apNew">새 후보</button></div><div id="apNewF"></div>
          ${L.length ? '' : `<div class="empty">${mode === 'exam' ? '시험 준비 중인 후보가 없어요. 새 후보를 넣어 주세요.' : '해당하는 후보가 없어요.'}</div>`}</div>
        ${L.map(a => apCard(a, mode)).join('')}
      </div>
      <div>${side}</div></div>`;
    box.querySelectorAll('[data-af2]').forEach(b => b.onclick = () => { S.secApF = b.dataset.af2; drawApList(mode); });
    $('cpExamBlank') && ($('cpExamBlank').onclick = () => copyText(examForm(), '시험정보 양식을 복사했어요'));
    $('cpApptBlank') && ($('cpApptBlank').onclick = () => copyText(apptForm(), '위촉정보 양식을 복사했어요'));
    $('cpDocsBlank') && ($('cpDocsBlank').onclick = () => copyText(DOCS_TXT, '필요서류 안내를 복사했어요'));
    $('signFree') && ($('signFree').onclick = () => consentOpen(null));
    $('apNew').onclick = () => { $('apNewF').innerHTML = `<div class="grid2"><div><label>이름</label><input id="anN" maxlength="40" /></div>
        <div><label>팀</label><select id="anT"><option value="">선택</option>${(S.teams || []).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
        <div><label>도입자</label><select id="anI"><option value="">팀을 먼저 고르세요</option></select></div><div><label>시험일</label><input type="date" id="anE" /></div></div>
        <button class="btn block" id="anSave">넣기</button>`;
      const fillI = () => { const t = $('anT').value; $('anI').innerHTML = `<option value="">없음</option>` + P.filter(p => !t || p.team_id === t).map(p => `<option value="${p.id}">${esc(p.name)} ${esc(p.grade)}</option>`).join(''); };
      $('anT').onchange = fillI; $('anN').focus();
      $('anSave').onclick = async () => { const n = $('anN').value.trim(); if (!n) return toast('이름을 넣어 주세요');
        const { data, error } = await sb.from('appointees').insert({ name: n, team_id: $('anT').value || null, introducer_id: $('anI').value || null, exam_date: $('anE').value || null, stage: 'exam' }).select().single();
        if (error) return toast(error.message); S.secOpen = data?.id; toast('넣었어요'); refresh(); }; };
    box.querySelectorAll('[data-aopen]').forEach(h => h.onclick = () => { S.secOpen = S.secOpen === h.dataset.aopen ? null : h.dataset.aopen; S.secPii = null; drawApList(mode); });
    const card = box.querySelector('.sec-ap.open'); if (!card) return;
    const a = S.secD.ap.find(x => x.id === card.dataset.aid);
    card.querySelectorAll('[data-af]').forEach(el => el.onchange = async () => { const k = el.dataset.af; const val = el.value.trim() || null;
      if (await apUpdate(a.id, { [k]: val })){ a[k] = val; if (['stage', 'team_id'].includes(k)) drawApList(mode); else toast('저장했어요'); } });
    card.querySelectorAll('[data-doc]').forEach(b => b.onclick = async () => { const docs = { ...(a.docs || {}) }; const k = b.dataset.doc; if (docs[k]) delete docs[k]; else docs[k] = today();
      if (await apUpdate(a.id, { docs })){ a.docs = docs; drawApList(mode); } });
    card.querySelectorAll('[data-an]').forEach(b => b.onclick = () => apNotify(b.dataset.an, a, `${b.dataset.an === 'examN' ? 'exam' : b.dataset.an}:${a.id}`));
    card.querySelectorAll('[data-cp]').forEach(b => b.onclick = async () => { const k = b.dataset.cp;
      if (k === 'docs') return copyText(DOCS_TXT, '필요서류 안내를 복사했어요');
      const v = S.secPii?.id === a.id ? S.secPii.v : (S.secD.pii.has(a.id) && confirm('저장된 개인정보까지 넣어 복사할까요? (열람 기록이 남아요)') ? await piiGet(a.id) : null);
      copyText(k === 'appt' ? apptForm(a, v) : examForm(a, v), k === 'appt' ? '위촉정보를 복사했어요' : '시험정보를 복사했어요'); });
    card.querySelector('[data-sign]').onclick = () => consentOpen(a);
    card.querySelectorAll('[data-ops]').forEach(b => b.onclick = async () => { const k = b.dataset.ops, val = a[k] ? null : today();
      if (await apUpdate(a.id, { [k]: val }, val ? '표시했어요' : '취소했어요')){ a[k] = val; drawApList(mode); } });
    card.querySelector('[data-adel]').onclick = async () => { if (!confirm(`${a.name} 후보를 지울까요? 저장된 개인정보도 같이 지워져요.`)) return;
      const { error } = await sb.from('appointees').delete().eq('id', a.id); if (error) return toast(error.message); S.secOpen = null; refresh(); };
    card.querySelectorAll('[data-pii]').forEach(b => b.onclick = async () => {
      const k = b.dataset.pii;
      if (k === 'open'){ const v = S.secD.pii.has(a.id) ? await piiGet(a.id) : {}; if (v == null) return; S.secPii = { id: a.id, v }; return drawApList(mode); }
      if (k === 'close'){ S.secPii = null; return drawApList(mode); }
      if (k === 'save'){ const v = {}; card.querySelectorAll('[data-pf]').forEach(el => { v[el.dataset.pf] = el.value.trim(); });
        if (v.rrn && !/^\d{6}-?\d{7}$/.test(v.rrn)) return toast('주민번호는 13자리 숫자로 넣어 주세요');
        if (v.rrn && v.rrn.length === 13) v.rrn = v.rrn.slice(0, 6) + '-' + v.rrn.slice(6);
        const r = DEMO() ? ((window.__DB.appointee_pii = (window.__DB.appointee_pii || []).filter(x => x.appointee_id !== a.id).concat([{ appointee_id: a.id, v }])), { error: null }) : await sb.rpc('appointee_pii_set', { p_id: a.id, p: v });
        if (r.error) return toast(r.error.message); S.secPii = null; toast('암호화해서 저장했어요'); refresh(); }
    });
  }
  async function piiGet(id){
    if (DEMO()) return (window.__DB.appointee_pii || []).find(x => x.appointee_id === id)?.v || {};
    const { data, error } = await sb.rpc('appointee_pii_get', { p_id: id }); if (error){ toast(error.message); return null; } return data || {};
  }

  /* ---------------- 시험 응시용 동의서 서명 → PDF ---------------- */
  const CONSENT = { file: 'forms/consent_exam_abl.pdf', checks: [[349.6, 249.6], [354.7, 384], [366.5, 594.4]], date: { y: [250, 664.5], m: [300, 664.5], d: [342, 664.5] }, name: [140, 697.5], sign: [228, 694], birth: [366, 697.5] };
  const CN_AGREE = [
    ['수집·이용', '개인(신용)정보 수집·이용', '위촉 후보자 관리(보험설계사 등록 자격 시험, 변액보험 판매 자격 시험)를 위해 성명·주민등록번호·주소·성별·학력·직업·전화번호·이메일·사진·대리점 소속을 수집·이용해요. 목적 달성 또는 동의 철회 때까지 보관해요.'],
    ['제공·위탁', '개인(신용)정보 제공 및 위탁', '생명보험협회(시험 응시 접수·유지관리)와 에이비엘생명보험(대리점 관리)에 개인식별정보를 제공·위탁해요.'],
    ['고유식별정보', '고유식별정보(주민등록번호) 처리', '위 목적으로 주민등록번호를 수집·이용·제공해요.'],
  ];
  function consentOpen(a){
    S.cns = { a, step: 'check', checks: CN_AGREE.map(() => false), open: -1, sign: null, name: a?.name || '', birth: '' };
    cnDraw();
  }
  function cnClose(force){
    const C = S.cns; if (!C) return;
    if (!force && C.step !== 'done' && (C.sign || C.checks.some(Boolean)) && !confirm('서명을 그만둘까요? 받은 서명은 지워져요.')) return;
    C.sign = null; S.cns = null; $('cnSheet')?.remove(); document.body.style.overflow = '';
  }
  function cnDraw(){
    const C = S.cns; if (!C) return;
    let d = $('cnSheet'); if (!d){ d = document.createElement('div'); d.id = 'cnSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
    const N = CN_AGREE.length, done = C.checks.filter(Boolean).length;
    const copy = `<div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
    const foot = (l, ok) => `<div class="mzc-foot"><button class="btn block" id="cnNext"${ok ? '' : ' disabled'}>${l}</button></div>`;
    const now = new Date(), ds = `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일`;
    let h = '';
    if (C.step === 'check'){
      h = `<div class="mzc-hero"><button class="mzc-back light" id="cnBack">이전</button><div class="mzc-brand">POWER BRANCH</div><div class="mzc-h1">${C.name ? esc(C.name) + ' 님, ' : ''}시험 응시 동의</div><div class="mzc-h2">(주)에즈금융서비스보험대리점 · 보험설계사 시험응시용</div><span class="mzc-pill light">후보 화면</span></div>
        <div class="mzc-body">
        <div class="muted" style="font-size:12.5px;margin:4px 2px 12px">보험설계사 시험 응시를 위해 꼭 필요한 동의예요. 거부하면 시험 접수를 할 수 없어요.</div>
        <div class="mzc-all${done === N ? ' on' : ''}" id="cnAll"><span class="mzc-box">${done === N ? ic('check', 16) : ''}</span><div><b>필수 동의 전체</b><div class="muted" style="font-size:12px">누르면 아래 ${N}개가 모두 '동의함'이 돼요</div></div></div>
        ${CN_AGREE.map(([g, t, s], i) => `<div class="mzc-item${C.open === i ? ' open' : ''}${C.checks[i] ? ' ok' : ''}"><div class="mzc-q"><div data-cq="${i}" style="flex:1;cursor:pointer"><span class="mzc-req">필수 · ${g}</span><div class="mzc-t">${t}</div></div>
          <div class="mzc-yn"><button data-cnn="${i}" class="${C.checks[i] ? '' : 'on-no'}">동의 안 함</button><button data-cny="${i}" class="${C.checks[i] ? 'on' : ''}">동의함</button></div></div>
          ${C.open === i ? `<div class="mzc-sum">${s}</div>` : ''}</div>`).join('')}${copy}</div>` + foot(done === N ? '다음: 이름·서명' : `${N}개 모두 동의해야 다음으로 가요`, done === N);
    } else if (C.step === 'sign'){
      const ok = C.name.trim() && /^\d{6}$/.test(C.birth) && C.sign;
      h = `<div class="mzc-top"><button class="mzc-back" id="cnBack">이전</button><b>이름·서명</b><span class="mzc-pill">후보 화면</span></div><div class="mzc-body">
        <div class="card"><label>성명</label><input id="cnName" value="${esc(C.name)}" maxlength="20" /><label>생년월일 (6자리)</label><input id="cnBirth" inputmode="numeric" maxlength="6" placeholder="예: 900101" value="${esc(C.birth)}" />
          <div class="row-b mzc-kv" style="margin-top:10px"><span>서명일</span><b>${ds}</b></div></div>
        <div class="muted" style="font-size:12px;margin:2px 2px 6px">본인 서명 (정자로 또박또박)</div>
        <div class="mzc-pad" data-pad="main"><canvas></canvas><button class="mzc-clear" data-padclr="main">다시 쓰기</button><span class="mzc-ph">서명 칸</span></div>
        <div class="muted" style="font-size:12px;margin:10px 2px;line-height:1.6">서명은 동의서 서명란에 그대로 들어가고, 서버에 저장되지 않아요.</div>${copy}</div>` + foot('서명 마치기', ok);
    } else {
      h = `<div class="mzc-body" style="padding-top:60px;text-align:center"><div class="mzc-okc">${ic('check', 30)}</div><div style="font-size:20px;font-weight:800;margin-top:14px">서명을 받았어요</div>
        <div class="muted" style="margin-top:8px;line-height:1.6">${esc(C.name)} 님, 감사합니다.<br>폰을 비서·담당자에게 돌려주세요.</div>
        <div class="card" style="text-align:left;margin-top:24px;font-size:13px">아래 버튼을 누르면 동의서 PDF가 서명까지 들어간 채로 만들어져요. PC에서는 바로 내려받고, 폰에서는 저장·공유 창이 떠요. 만들면 서명은 바로 지워져요.
          <button class="btn ghost block" id="cnRedo" style="margin-top:10px">서명 다시 받기</button>${copy}</div></div>` + foot('동의서 PDF 만들기', true);
    }
    d.innerHTML = h; d.scrollTop = C.keep || 0; C.keep = 0;
    const redraw = () => { C.keep = d.scrollTop; cnDraw(); };
    const back = $('cnBack'); if (back) back.onclick = () => { if (C.step === 'check') return cnClose(false); C.step = 'check'; cnDraw(); };
    const next = $('cnNext');
    if (C.step === 'check'){
      $('cnAll').onclick = () => { const all = C.checks.every(Boolean); C.checks = C.checks.map(() => !all); redraw(); };
      d.querySelectorAll('[data-cq]').forEach(b => b.onclick = () => { const i = +b.dataset.cq; C.open = C.open === i ? -1 : i; redraw(); });
      d.querySelectorAll('[data-cny]').forEach(b => b.onclick = () => { C.checks[+b.dataset.cny] = true; redraw(); });
      d.querySelectorAll('[data-cnn]').forEach(b => b.onclick = () => { C.checks[+b.dataset.cnn] = false; redraw(); });
      next.onclick = () => { if (C.checks.every(Boolean)){ C.step = 'sign'; cnDraw(); } };
    } else if (C.step === 'sign'){
      const refresh = () => { next.disabled = !(C.name.trim() && /^\d{6}$/.test(C.birth) && C.sign); };
      $('cnName').oninput = (e) => { C.name = e.target.value; refresh(); };
      $('cnBirth').oninput = (e) => { C.birth = e.target.value.replace(/\D/g, '').slice(0, 6); e.target.value = C.birth; refresh(); };
      d.querySelectorAll('[data-pad]').forEach(p => mzcPad(p, C.sign, (val) => { C.sign = val; refresh(); }));
      next.onclick = () => { if (!next.disabled){ C.step = 'done'; cnDraw(); } };
    } else {
      $('cnRedo').onclick = () => { C.sign = null; C.step = 'sign'; cnDraw(); };
      next.onclick = async () => {
        next.disabled = true; next.textContent = '만드는 중… (처음엔 글꼴 받느라 몇 초 걸려요)';
        try {
          const how = await buildConsent(C);
          if (C.a) await apUpdate(C.a.id, { consent_at: today() });
          cnClose(true);
          toast(how === 'button' ? 'PDF 준비 완료 — 아래 "저장·공유"를 눌러 주세요' : '서명 들어간 동의서를 만들었어요 — 서명은 지웠어요');
          if (S.tab === 'sec' || S.secBox) refresh();
        } catch (e) { next.disabled = false; next.textContent = '동의서 PDF 만들기'; toast('PDF 만들기 실패: ' + e.message); }
      };
    }
  }
  async function buildConsent(C){
    if (!window.PDFLib) await loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js');
    if (!window.fontkit) await loadScript('https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js');
    S.krFont = S.krFont || await (await fetch('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/nanumgothic/NanumGothic-Regular.ttf')).arrayBuffer();
    const doc = await PDFLib.PDFDocument.load(await (await fetch(CONSENT.file)).arrayBuffer()); doc.registerFontkit(fontkit);
    const font = await doc.embedFont(S.krFont, { subset: false });
    const pg = doc.getPage(0), H = pg.getHeight();
    const put = (txt, [x, y], size = 10) => pg.drawText(String(txt), { x, y: H - y, size, font });
    CONSENT.checks.forEach(p => put('V', p, 10));
    const n = new Date(); put(String(n.getFullYear()), CONSENT.date.y); put(String(n.getMonth() + 1), CONSENT.date.m); put(String(n.getDate()), CONSENT.date.d);
    put(C.name.trim(), CONSENT.name); put(C.birth, CONSENT.birth);
    if (C.sign){ const s = await clSignTrim(C.sign); if (s){ const png = await doc.embedPng(s.bytes); const h = 20, w = Math.min(h * s.w / s.h, 56), hh = w / (s.w / s.h);
      pg.drawImage(png, { x: CONSENT.sign[0] - w / 2, y: H - CONSENT.sign[1] - 5 + (h - hh) / 2, width: w, height: hh }); } }
    const bytes = await doc.save();
    return deliverPdf(bytes, `시험응시_신용정보조회동의서_${C.name.trim() || '후보'}_${today()}.pdf`);
  }

  /* ---------------- 카드납 (지점 전체) ----------------
     · 비서가 갖고 있는 카드납 엑셀(FC·이체일·보험사·성명·주민번호·카드번호·카드날짜·건수·비고·확인)을 이 기기에서만 읽음
     · 주민번호·카드번호는 읽자마자 버림. 서버에도, 이 기기 저장소에도 남기지 않음 (비고 속 긴 숫자도 가림)
     · 이 기기에는 FC·이체일·보험사·고객 이름·카드 만료월·건수·비고(가림)만 저장 → 캘린더 이체일 일정 */
  const CARD_KEY = 'pf_card_rows';
  const cardGet = () => { try { return JSON.parse(lsGet(CARD_KEY) || 'null'); } catch (_) { return null; } };
  const cardDate = (y, m, dd) => dd === 'end' ? ruleDay(y, m, 31) : /^\d+$/.test(dd) ? ruleDay(y, m, Number(dd)) : null;
  const mask = (t) => String(t || '').replace(/\d[\d\s-]{6,}\d/g, '(번호 가림)').replace(/\d{6}-?[1-4]\d{6}/g, '(번호 가림)').trim();
  const hash = (t) => { let h = 5381; for (const c of t) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
  const cardKey = (r) => hash([r.fc, r.ins, r.cust, r.day].join('|') + (r.n > 1 ? '#' + r.n : ''));
  function cardSoon(r){ if (!r.exp) return false; const [yy, mm] = r.exp.split('-').map(Number); const n = new Date(); const months = (yy - n.getFullYear()) * 12 + (mm - (n.getMonth() + 1)); return months <= 2; }
  // 지점 카드납 파일은 팀·FC마다 조금씩 달라서(머리줄 없음, '이름/고객명/유효기간/기타/완료', 진행상황·증권번호 칸 등) 칸 이름으로 찾고, 머리줄이 없으면 표준 순서로 읽음
  const STD = { fc: 0, day: 1, ins: 2, cust: 3, exp: 6, cnt: 7, note: 8, chk: 9, prog: -1 };
  const isDay = (c) => /^\s*(\d{1,2}\s*일|말일)\s*$/.test(String(c));
  async function cardParse(files){
    if (!window.XLSX) await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const rows = [], seen = new Set(), from = [];
    for (const file of files){
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' }); let n0 = rows.length; const nth = {};
      for (const name of wb.SheetNames){
        const A = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
        const hi = A.findIndex(r => r.some(c => /^\s*(FC|이름|담당)\s*$/i.test(c)) && r.some(c => /이체일/.test(c)));
        let C = STD, start = 0;
        if (hi >= 0){
          const H = A[hi].map(c => String(c).replace(/\s/g, '')); const col = (re) => H.findIndex(c => re.test(c));
          C = { fc: col(/^(FC|이름|담당)$/i), day: col(/이체일/), ins: col(/보험사/), cust: col(/^(성명|고객명|고객)$/), exp: col(/카드날짜|유효/), note: col(/비고|기타/), chk: col(/확인|완료/), prog: col(/진행/) };
          C.cnt = col(/^(건|건수)$/); if (C.cnt < 0){ const i = H.findIndex((c, i) => !c && i > C.exp && (C.note < 0 || i < C.note)); C.cnt = i; }
          start = hi + 1;
        } else if (!A.some(r => isDay(r[1]))) continue;   // 머리줄도 없고 이체일 모양도 없으면 다른 표
        let lastFc = '';
        for (const r of A.slice(start)){
          let fc = String(r[C.fc] ?? '').trim(); const cust = String(r[C.cust] ?? '').trim(); const dRaw = String(r[C.day] ?? '').trim();
          if (!cust || (!dRaw && !fc)) continue; if (!fc) fc = lastFc; lastFc = fc; if (!fc) continue;
          const day = /말/.test(dRaw) ? 'end' : (dRaw.match(/\d+/) || [''])[0]; if (!day) continue;
          const em = String(C.exp >= 0 ? r[C.exp] : '').match(/(20\d\d)\D+(\d{1,2})/) || String(C.exp >= 0 ? r[C.exp] : '').match(/^\s*(\d{1,2})\s*\/\s*(\d{2})\s*$/)?.slice(0, 0);
          const row = { fc, day, ins: String(r[C.ins] ?? '').trim().slice(0, 20), cust: cust.slice(0, 20), exp: em && em.length ? `${em[1]}-${String(em[2]).padStart(2, '0')}` : '',
            cnt: C.cnt >= 0 ? String(r[C.cnt] ?? '').trim().slice(0, 10) : '', note: [C.note, C.prog].filter(i => i >= 0).map(i => mask(r[i])).filter(Boolean).join(' / ').slice(0, 80),
            last: C.chk >= 0 ? mask(r[C.chk]).slice(0, 20) : '' };
          // 같은 계약이 팀 파일·FC 파일에 겹쳐 있으면 한 번만. 한 파일 안에서 같은 고객·보험사·날짜가 또 나오면 다른 계약(카드)이라 살림
          const k0 = [row.fc, row.day, row.ins, row.cust].join('|'); row.n = nth[k0] = (nth[k0] || 0) + 1; const k = k0 + '#' + row.n;
          if (seen.has(k)) continue; seen.add(k); rows.push(row);
        }
      }
      from.push(`${file.name} ${rows.length - n0}건${Object.values(nth).reduce((x, y) => x + y, 0) > rows.length - n0 ? ' (다른 파일과 겹친 건 뺌)' : ''}`);
    }
    return { rows, from };   // 주민번호·카드번호 칸은 아예 읽어 담지 않음
  }
  function drawCard(){
    const box = $('secMain'); if (!box) return;
    const CR = cardGet(), ym = `${S.secY}-${String(S.secM + 1).padStart(2, '0')}`;
    const fcId = (n) => P.find(p => p.name === n)?.id;
    const order = (d) => d === 'end' ? 99 : Number(d) || 98;
    const days = CR ? [...new Set(CR.rows.map(r => r.day))].sort((a, b) => order(a) - order(b)) : [];
    const doneK = (r) => `cardrow:${ym}:${cardKey(r)}`;
    const soon = CR ? CR.rows.filter(cardSoon) : [];
    const miss = CR ? [...new Set(CR.rows.map(r => r.fc).filter(n => !fcId(n)))] : [];
    box.innerHTML = `<div class="sec-grid"><div>
      <div class="card"><div class="card-h"><h2>카드납 파일</h2><label class="btn small">파일 올리기<input type="file" id="cardFile" accept=".xlsx,.xls" multiple hidden /></label></div>
        ${CR ? `<div class="muted">${esc(CR.file)} · ${CR.rows.length}건 · ${md(CR.at.slice(0, 10))} 올림</div>${(CR.from || []).length > 1 ? `<details style="margin-top:6px"><summary class="sub">파일별 건수</summary><div class="sub" style="line-height:1.7">${CR.from.map(esc).join('<br>')}</div></details>` : ''}` : '<div class="empty">지점 카드납 엑셀을 올려 주세요. 팀·FC별 파일 여러 개를 한 번에 골라도 돼요.</div>'}
        <div class="foot">파일은 이 기기 안에서만 읽어요. 주민번호·카드번호는 읽자마자 버리고 어디에도 저장하지 않아요. 카드번호가 필요하면 원본 파일을 보세요.</div>
        ${miss.length ? `<div class="exp-note" style="margin-top:8px">앱에 없는 FC 이름: ${esc(miss.join(', '))} — 이분들은 알림이 안 가요.</div>` : ''}</div>
      ${days.map(d => { const L = CR.rows.filter(r => r.day === d), dt = cardDate(S.secY, S.secM, d), nDone = L.filter(r => S.secD.done.has(doneK(r))).length;
        return `<div class="card${S.cardDay === d ? ' warn' : ''}" id="cd-${d}"><div class="card-h"><h2>${d === 'end' ? '말일' : d + '일'} 이체 <span class="sub">${dt ? md(dt) + ' ' + dowK[new Date(dt + 'T00:00').getDay()] : ''}</span></h2><span class="sub">${nDone}/${L.length} 처리</span></div>
          ${L.map(r => { const k = doneK(r), on = S.secD.done.has(k);
            return `<div class="sec-item${on ? ' done' : ''}"><button class="sec-chk${on ? ' on' : ''}" data-cdone="${k}" aria-label="처리 표시">${on ? ic('check', 14) : ''}</button><div style="flex:1;min-width:0">
              <div class="t1">${esc(r.cust)} <span class="sub">${esc(r.ins)}${r.cnt ? ' · ' + esc(r.cnt) : ''}</span>${cardSoon(r) ? ' <span class="tag t-bad">카드 만료 임박</span>' : ''}</div>
              <div class="t2">FC ${esc(r.fc)}${r.exp ? ` · 카드 ${esc(r.exp.replace('-', '.'))}` : ''}${r.note ? ' · ' + esc(r.note) : ''}${r.last ? ' · 지난 확인 ' + esc(r.last) : ''}</div>
              ${fcId(r.fc) ? `<div class="sec-btns"><button class="btn small ghost" data-cfc="${esc(cardKey(r))}">FC에게 알림</button></div>` : ''}</div></div>`; }).join('')}</div>`; }).join('')}
    </div><div>
      <div class="card"><div class="cal-top"><button class="btn small ghost" data-mon="-1">이전 달</button><b>${S.secY}년 ${S.secM + 1}월 처리</b><button class="btn small ghost" data-mon="1">다음 달</button></div>
        <div class="muted">체크는 달마다 따로 남아요. 이체일 일정은 업무 캘린더에도 떠요 (주말이면 앞 금요일).</div></div>
      <div class="card"><div class="card-h"><h2>카드 만료 임박</h2><span class="sub">두 달 안 · ${soon.length}건</span></div>
        ${soon.map(r => `<div class="exp-item"><div><div class="t1">${esc(r.cust)} <span class="sub">${esc(r.ins)}</span></div><div class="t2">FC ${esc(r.fc)} · 카드 ${esc(r.exp.replace('-', '.'))}</div></div></div>`).join('') || '<div class="empty">없어요.</div>'}
        ${soon.length ? `<button class="btn block" id="cardExpGo" style="margin-top:10px">담당 FC에게 새 카드 받기 알림</button>` : ''}</div>
    </div></div>`;
    $('cardFile').onchange = async (e) => { const fs = [...e.target.files]; if (!fs.length) return;
      try { const { rows, from } = await cardParse(fs); if (!rows.length) return toast('카드납 표(FC·이체일·보험사·성명)를 찾지 못했어요');
        lsSet(CARD_KEY, JSON.stringify({ file: fs.length > 1 ? `파일 ${fs.length}개` : fs[0].name, from, at: new Date().toISOString(), rows })); toast(`${rows.length}건 읽었어요 (주민번호·카드번호는 버림)`); drawCard(); }
      catch (err) { toast('읽기 실패: ' + err.message); } finally { e.target.value = ''; } };
    box.querySelectorAll('[data-mon]').forEach(b => b.onclick = () => { const d = new Date(S.secY, S.secM + Number(b.dataset.mon), 1); S.secY = d.getFullYear(); S.secM = d.getMonth(); view(); });
    box.querySelectorAll('[data-cdone]').forEach(b => b.onclick = async () => { const key = b.dataset.cdone, on = S.secD.done.has(key);
      const { error } = on ? await sb.from('sec_done').delete().eq('key', key) : await sb.from('sec_done').insert({ key });
      if (error) return toast(error.message); on ? S.secD.done.delete(key) : S.secD.done.add(key); drawCard(); });
    box.querySelectorAll('[data-cfc]').forEach(b => b.onclick = () => { const r = CR.rows.find(x => cardKey(x) === b.dataset.cfc); if (!r) return;
      sendSheet({ title: '카드납 알림', intro: '문구를 고쳐서 보내세요. 주민번호·카드번호는 넣지 마세요.', edit: true, key: `cardfc:${ym}:${cardKey(r)}`, kind: 'card',
        msgs: [{ ids: [fcId(r.fc)], title: `카드납 확인 · ${r.cust} 고객`, body: `${r.cust} 고객 ${r.ins} 카드납(${r.day === 'end' ? '말일' : r.day + '일'} 이체)이 ${r.note && /한도/.test(r.note) ? '한도초과로 ' : ''}승인되지 않았어요. 고객님께 확인 부탁드려요.`, url: '?tab=home' }] }); });
    if ($('cardExpGo')) $('cardExpGo').onclick = () => cardExpNotify(`cardexp:${S.secY}-${S.secM + 1}`);
    if (S.cardDay){ const el = $('cd-' + S.cardDay); S.cardDay = null; if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }
  }
  function cardExpNotify(key){
    const CR = cardGet(); if (!CR) return toast('카드납 파일을 먼저 올려 주세요');
    const by = {}; CR.rows.filter(cardSoon).forEach(r => { const id = P.find(p => p.name === r.fc)?.id; if (id) (by[id] = by[id] || []).push(r); });
    sendSheet({ title: '카드 만료 임박 알림', intro: '두 달 안에 카드 유효기간이 끝나는 고객이 있는 FC에게 가요.', key, kind: 'card',
      msgs: Object.entries(by).map(([id, L]) => ({ ids: [id], title: `카드 만료 임박 ${L.length}건`, body: `${L.map(r => `${r.cust}(${r.ins}, ${r.exp.replace('-', '.')})`).join(', ')}\n새 카드 정보를 받아 비서에게 전해 주세요.`, url: '?tab=home' })) });
  }

  /* ---------------- 1등 사진판 (먼슬리 FC·SM 건수·CANP 1등) ---------------- */
  async function drawPhoto(){
    const box = $('secMain'); if (!box) return;
    const n = new Date(); if (S.phM == null){ const p = new Date(n.getFullYear(), n.getMonth() - 1, 1); S.phY = p.getFullYear(); S.phM = p.getMonth(); }
    const from = iso(new Date(S.phY, S.phM, 1)), to = iso(new Date(S.phY, S.phM + 1, 0));
    box.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
    const [f, t] = await Promise.all([sb.rpc('perf', { p_from: from, p_to: to }), sb.rpc('perf_team', { p_from: from, p_to: to })]);
    if (!$('secMain') || S.secView !== 'photo') return;
    const fc = (f.data || []).filter(x => ['FC', 'ASM'].includes(x.grade)), tm = (t.data || []).filter(x => x.sm_name);
    const top = (L, k, o) => L.slice().sort((a, b) => Number(b[k]) - Number(a[k]) || Number(b[o]) - Number(a[o]))[0];
    const f1 = top(fc, 'cnt', 'canp'), f2 = top(fc, 'canp', 'cnt'), s1 = top(tm, 'cnt', 'canp'), s2 = top(tm, 'canp', 'cnt');
    const W = [
      f1 && { k: 'fc_cnt', id: f1.member_id, team: f1.team, name: f1.name, g: 'FC', label: 'FC 건수 1등', val: `${f1.cnt}건` },
      f2 && { k: 'fc_canp', id: f2.member_id, team: f2.team, name: f2.name, g: 'FC', label: 'FC CANP 1등', val: `${won(f2.canp)}` },
      s1 && { k: 'sm_cnt', id: P.find(p => p.grade === 'SM' && p.name === s1.sm_name)?.id, team: s1.team, name: s1.sm_name, g: 'SM', label: 'SM 건수 1등', val: `팀 ${s1.cnt}건` },
      s2 && { k: 'sm_canp', id: P.find(p => p.grade === 'SM' && p.name === s2.sm_name)?.id, team: s2.team, name: s2.sm_name, g: 'SM', label: 'SM CANP 1등', val: `팀 ${won(s2.canp)}` },
    ].filter(Boolean);
    S.phW = W; S.phImg = S.phImg || {};
    box.innerHTML = `<div class="card"><div class="cal-top"><button class="btn small ghost" data-pm="-1">이전 달</button><b>${S.phY}년 ${S.phM + 1}월 1등</b><button class="btn small ghost" data-pm="1">다음 달</button></div>
      <div class="muted">생보 · 접수일 기준 · 정상+미결 (랭킹과 같아요). 20일 먼슬리 재확인 뒤 출력하세요. 사진은 이 기기에서만 쓰고 서버에 올리지 않아요.</div></div>
      <div class="ph-grid">${W.map(w => `<div class="ph-card"><label class="ph-img" ${S.phImg[w.k] ? `style="background-image:url(${S.phImg[w.k]})"` : ''}>${S.phImg[w.k] ? '' : '<span>사진 넣기</span>'}<input type="file" accept="image/*" data-ph="${w.k}" hidden /></label>
        <div class="ph-cap"><b>${esc(spaced(w.team))} &nbsp;${esc(w.name)} &nbsp;${w.g}</b><span>${w.label}</span><em>${esc(w.val)}</em>${w.id ? `<button class="btn small ghost" data-phreq="${w.k}" style="margin-top:6px">사진 요청 알림</button>` : ''}</div></div>`).join('') || '<div class="card"><div class="empty">그달 실적이 없어요.</div></div>'}</div>
      ${W.length ? `<button class="btn block" id="phPdf">A4 출력용 PDF 만들기 (${W.length}장)</button>` : ''}`;
    box.querySelectorAll('[data-pm]').forEach(b => b.onclick = () => { const d = new Date(S.phY, S.phM + Number(b.dataset.pm), 1); S.phY = d.getFullYear(); S.phM = d.getMonth(); drawPhoto(); });
    box.querySelectorAll('[data-ph]').forEach(inp => inp.onchange = () => { const file = inp.files[0]; if (!file) return; const r = new FileReader(); r.onload = () => { S.phImg[inp.dataset.ph] = r.result; drawPhoto(); }; r.readAsDataURL(file); });
    if ($('phPdf')) $('phPdf').onclick = () => photoPdf(W);
    box.querySelectorAll('[data-phreq]').forEach(b => b.onclick = () => { const w = W.find(x => x.k === b.dataset.phreq);
      sendSheet({ title: '시상 사진 요청', intro: '수상자에게 시상판에 넣을 사진을 비서에게 보내 달라고 알려요.', key: `photo:${S.phY}-${S.phM + 1}:${w.k}`, kind: 'photo',
        msgs: [{ ids: [w.id], title: `${S.phM + 1}월 ${w.label} 축하해요!`, body: `${w.name} 님, 시상판에 넣을 사진 한 장을 비서에게 카톡으로 보내 주세요. 원하는 사진으로 만들어 드려요.`, url: '?tab=rank' }] }); });
  }
  async function photoPdf(W){
    const b = $('phPdf'); b.disabled = true; b.textContent = '만드는 중…';
    try {
      if (!window.PDFLib) await loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js');
      if (!window.fontkit) await loadScript('https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js');
      S.krBold = S.krBold || await (await fetch('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/nanumgothic/NanumGothic-ExtraBold.ttf')).arrayBuffer();
      const doc = await PDFLib.PDFDocument.create(); doc.registerFontkit(fontkit); const font = await doc.embedFont(S.krBold, { subset: false });
      const A4 = [595.28, 841.89], M = 28, capH = 150;
      for (const w of W){
        const pg = doc.addPage(A4), pw = A4[0] - M * 2, ph = A4[1] - M * 2 - capH;
        const img = S.phImg[w.k];
        if (img){ const c = await coverJpeg(img, pw / ph); const j = await doc.embedJpg(c); pg.drawImage(j, { x: M, y: M + capH, width: pw, height: ph }); }
        else pg.drawRectangle({ x: M, y: M + capH, width: pw, height: ph, color: PDFLib.rgb(0.93, 0.94, 0.96) });
        pg.drawRectangle({ x: M, y: M, width: pw, height: capH, borderColor: PDFLib.rgb(0, 0, 0), borderWidth: 2, color: PDFLib.rgb(1, 1, 1) });
        const l1 = `${spaced(w.team)}   ${w.name}   ${w.g}`, l2 = w.label;
        const s1 = 40, s2 = 36, x1 = (A4[0] - font.widthOfTextAtSize(l1, s1)) / 2, x2 = (A4[0] - font.widthOfTextAtSize(l2, s2)) / 2;
        pg.drawText(l1, { x: x1, y: M + capH - 62, size: s1, font, color: PDFLib.rgb(0, 0, 0) });
        pg.drawText(l2, { x: x2, y: M + 30, size: s2, font, color: PDFLib.rgb(0.9, 0, 0) });
      }
      await deliverPdf(await doc.save(), `${S.phY}년${S.phM + 1}월_1등사진판.pdf`);
    } catch (e) { toast('PDF 만들기 실패: ' + e.message); }
    b.disabled = false; b.textContent = `A4 출력용 PDF 만들기 (${W.length}장)`;
  }
  async function coverJpeg(src, ratio){   // 사진을 칸 비율에 맞게 가운데 잘라 JPEG로
    const im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = src; });
    let sw = im.width, sh = im.height; if (sw / sh > ratio) sw = sh * ratio; else sh = sw / ratio;
    const c = document.createElement('canvas'); c.width = Math.min(1600, sw); c.height = Math.round(c.width / ratio);
    c.getContext('2d').drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    return Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.88).split(',')[1]), ch => ch.charCodeAt(0));
  }

  /* ---------------- 비서에게 요청 · 보험사 전산 로그인 · 인증번호 (카톡 평문 대신 앱 안에서) ----------------
     · 요청 고객 정보, 보험사 아이디·비밀번호, 인증번호는 서버에서 암호화(043 5·6). 열람은 비서·운영자만, 열 때마다 기록
     · FC는 넣기만 하고 다시 보지 않음. 화면에는 기본으로 가리고 '보기'를 눌러야 잠깐 보임
     · 인증번호는 10분 지나면 안 보이고 서버에서 지움. 알림 문구에는 번호·고객 정보를 넣지 않음 */
  const RQ_KIND = [['custreg', '고객등록'], ['proposal', '가입제안서'], ['application', '청약서'], ['etc', '기타']];
  const RQ_ST = { new: ['접수', 't-warn'], doing: ['진행 중', 't-sub'], done: ['완료', 't-ok'], hold: ['보완', 't-bad'], cancel: ['취소', 't-sub'] };
  const RQ_TO = { doing: '진행 중으로', done: '완료로', hold: '보완으로' };
  const RQ_PII = [['rrn', '주민번호', '000000-0000000'], ['phone', '연락처', '010-0000-0000'], ['address', '주소', ''], ['company', '직장명', ''], ['job', '하는일', ''], ['drive', '운전여부', '예: 자가용 운전']];
  // 고객에게 받는 7줄 양식 (1. 성함 : … ~ 7. 운전여부 :) 을 붙여넣으면 칸별로 나눔. 번호·콜론·띄어쓰기가 달라도 됨
  const RQ_LBL = [['name', /^(성함|성명|이름|고객명)/], ['rrn', /^주민/], ['phone', /^(연락처|전화|휴대폰|핸드폰|폰)/], ['address', /^주소/], ['company', /^(직장|회사)/], ['job', /^(하는\s*일|직업|업무|직무)/], ['drive', /^운전/]];
  function rqParse(t){
    const out = {}; let last = null;
    String(t || '').split(/\r?\n/).forEach(line => {
      const m = line.replace(/^\s*\d+\s*[.)．]?\s*/, '').match(/^([^:：]{1,12})[:：]\s*(.*)$/);
      const hit = m && RQ_LBL.find(([, re]) => re.test(m[1].replace(/\s/g, '')));
      if (hit){ last = hit[0]; out[last] = m[2].trim(); }
      else if (last === 'address' && line.trim()) out.address = (out.address + ' ' + line.trim()).trim();   // 주소가 두 줄이면 이어 붙임
    });
    if (out.rrn){ const d = out.rrn.replace(/\D/g, ''); if (d.length === 13) out.rrn = d.slice(0, 6) + '-' + d.slice(6); }
    return out;
  }
  const rqForm = (v) => ['성함', ...RQ_PII.map(x => x[1])].map((l, i) => `${i + 1}. ${l} : ${(i ? v[RQ_PII[i - 1][0]] : v.name) || ''}`).join('\n');
  const kindL = (k) => (RQ_KIND.find(x => x[0] === k) || [, '요청'])[1];
  const insNames = () => [...new Set((window.INSURERS || []).map(x => x[1]))];
  const insOpts = (v) => `<option value="">보험사 선택</option>${insNames().map(n => `<option${n === v ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option${v === '기타' ? ' selected' : ''}>기타</option>`;
  const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : md(iso(new Date(t))); };
  const PW_DAYS = 80;
  // 요청 기록 (046): 누가·언제·무엇. 고객 정보·인증번호는 안 남음
  const LOG_L = { new: '요청', doing: '진행 중', hold: '보완 요청', done: '완료', cancel: '취소', reply: '비서 답', otp_ask: '인증번호 요청', otp_sent: '인증번호 보냄', file_add: '파일 첨부', file_view: '파일 봄', file_save: '파일 저장', file_print: '파일 출력', file_open: '파일 열기', file_del: '파일 뺌' };
  const hm = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  async function logToggle(el, id){
    if (el.innerHTML){ el.innerHTML = ''; return; }
    const { data, error } = await sb.from('sec_request_log').select('event,actor_name,note,at').eq('request_id', id).order('at');
    if (error) return toast('기록을 불러오지 못했어요: ' + error.message);
    el.innerHTML = `<div class="rq-log">${(data || []).map(x => `<div><span class="sub">${hm(x.at)}</span> ${esc(x.actor_name || '')} · <b>${esc(LOG_L[x.event] || x.event)}</b>${x.note ? ' · ' + esc(x.note) : ''}</div>`).join('') || '<div class="sub">기록이 없어요.</div>'}</div>`;
  }
  const insUrl = (n) => (window.INSURERS || []).find(x => x[1] === n)?.[2] || '';   // 보험사 비번 변경 주기 안내 (대부분 90일)
  async function notifySec(type, id){   // FC → 비서 폰 알림 (문구는 서버가 만듦)
    if (DEMO()) return;
    const { data: ss } = await sb.auth.getSession(); if (!ss?.session) return;
    fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'sec_notify', type, id }) }).catch(() => {});
  }
  // 잠깐 보여 주고 다시 가리기 (기본은 가림)
  function reveal(el, val, sec = 30){
    el.innerHTML = `<b class="mono">${esc(val)}</b> <button class="btn small ghost" data-cp>복사</button>`;
    el.querySelector('[data-cp]').onclick = () => copyText(val);
    clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = '••••••'; }, sec * 1000);
  }

  /* FC·SM 업무 탭: 비서에게 요청 */
  async function reqBox(box){
    if (!box || isSec()) return;
    const since = iso(addD(new Date(), S.rqAll ? -3650 : -30));
    const [{ data: L, error }, { data: O }] = await Promise.all([
      sb.from('sec_requests').select('*').eq('member_id', S.me.id).gte('created_at', since).order('created_at', { ascending: false }).limit(S.rqAll ? 300 : 30),
      sb.rpc('otp_list')]);
    if (error){ box.innerHTML = ''; return; }   // 서버에 아직 없음(043 적용 전)
    await SECF.demoSeed();
    const FM = await SECF.byRequest((L || []).map(r => r.id));   // 첨부 (054)
    const R = L || [], mine = (O || []).filter(o => o.member_id === S.me.id);
    const open = R.filter(r => ['new', 'doing', 'hold'].includes(r.status)).length;
    // 비서가 내 아이디로 로그인하며 인증번호를 보냈는데 아직 내가 안 보낸 것 (10분 안)
    const wait = R.filter(r => r.otp_asked_at && Date.now() - new Date(r.otp_asked_at) < 6e5 && ['new', 'doing'].includes(r.status) && !mine.some(o => o.request_id === r.id && o.created_at >= r.otp_asked_at));
    box.innerHTML = `${wait.map(r => `<div class="card warn"><div class="card-h"><h2>비서가 인증번호를 기다려요</h2><span class="sub">${ago(r.otp_asked_at)}</span></div>
        <div class="muted">${esc(r.insurer)} · ${esc(r.customer || '')} ${esc(kindL(r.kind))}. 방금 문자로 온 ${esc(r.insurer)} 인증번호를 보내 주세요.</div>
        <button class="btn block" data-otw="${r.id}" style="margin-top:10px">인증번호 보내기</button></div>`).join('')}<div class="card"><div class="card-h"><h2>비서에게 요청</h2><span class="sub">${open ? `진행 중 ${open}건` : '카톡 대신 앱으로'}</span></div>
      <div class="sec-btns" style="margin-top:0"><button class="btn small" data-rq="new">새 요청</button><button class="btn small ghost" data-rq="otp">인증번호 보내기</button><button class="btn small ghost" data-rq="cred">내 보험사 전산 로그인</button></div>
      <div id="rqForm"></div>
      ${R.map(r => { const [l, c] = RQ_ST[r.status] || ['', '']; return `<div class="sec-item"><div style="flex:1;min-width:0">
        <div class="t1">${esc(kindL(r.kind))} · ${esc(r.customer || '-')} <span class="sub">${esc(r.insurer || '')}</span> <span class="tag ${c}">${l}</span></div>
        <div class="t2">${ago(r.created_at)}${r.memo ? ' · ' + esc(r.memo) : ''}</div>${r.reply ? `<div class="t2" style="color:var(--ink)">비서: ${esc(r.reply)}</div>` : ''}
        <div data-rqf="${r.id}"></div><div data-rqfa="${r.id}"></div>
        <div class="sec-btns">${['new', 'doing', 'hold'].includes(r.status) && (FM[r.id] || []).length < 10 ? `<button class="btn small${r.status === 'hold' ? '' : ' ghost'}" data-rqadd="${r.id}">파일 추가</button>` : ''}<button class="btn small ghost" data-rql="${r.id}">기록</button>${r.status === 'new' ? `<button class="btn small ghost" data-rqc="${r.id}">요청 취소</button>` : ''}</div><div data-rqlog="${r.id}"></div></div></div>`; }).join('') || `<div class="empty" style="padding:10px 0">${S.rqAll ? '요청 기록이 없어요.' : '최근 30일 요청이 없어요.'}</div>`}
      ${S.rqAll ? '' : '<button class="btn small ghost" id="rqAll" style="margin-top:8px">지난 요청 모두 보기</button>'}
      ${mine.length ? `<div class="muted" style="margin-top:8px">보낸 인증번호: ${mine.map(o => `${esc(o.insurer)} ${ago(o.created_at)} ${o.read_at ? '(비서 확인함)' : '(확인 전)'}`).join(' · ')}</div>` : ''}
      <div class="foot">고객 주민번호·연락처, 보험사 비밀번호, 인증번호는 서버에 암호화돼 비서만 열어 볼 수 있어요(내 보험사 비번은 나도 볼 수 있어요). 열면 기록이 남고, 일이 끝나면 지워져요.</div></div>`;
    const F = $('rqForm');
    R.forEach(r => SECF.list(box.querySelector(`[data-rqf="${r.id}"]`), FM[r.id], { canDel: f => f.uploader_id === S.me.id && ['new', 'doing', 'hold'].includes(r.status), onChange: () => reqBox(box) }));
    box.querySelectorAll('[data-rqadd]').forEach(b => b.onclick = () => { const id = b.dataset.rqadd, el = box.querySelector(`[data-rqfa="${id}"]`);
      if (el.innerHTML){ el.innerHTML = ''; return; }
      el.innerHTML = '<div data-pk></div><button class="btn block" data-go style="margin-top:8px">비서에게 파일 보내기</button>';
      const pk = SECF.picker(el.querySelector('[data-pk]'), { title: '보완 서류 첨부', already: (FM[id] || []).length, note: false });
      el.querySelector('[data-go]').onclick = async (e) => { if (!pk.files.length) return toast('파일을 골라 주세요'); e.target.disabled = true;
        const x = await pk.upload(id); e.target.disabled = false;
        if (x.ok){ notifySec('file', id); toast(x.fail.length ? `${x.ok}개 보냄, ${x.fail.length}개 실패` : `파일 ${x.ok}개를 보냈어요`); }
        if (!x.fail.length) reqBox(box); }; });
    box.querySelectorAll('[data-rql]').forEach(b => b.onclick = () => logToggle(box.querySelector(`[data-rqlog="${b.dataset.rql}"]`), b.dataset.rql));
    if ($('rqAll')) $('rqAll').onclick = () => { S.rqAll = true; reqBox(box); };
    box.querySelectorAll('[data-rqc]').forEach(b => b.onclick = async () => { if (!confirm('이 요청을 취소할까요?')) return;
      const { error } = await sb.from('sec_requests').update({ status: 'cancel' }).eq('id', b.dataset.rqc); if (error) return toast(error.message); toast('취소했어요'); reqBox(box); });
    box.querySelector('[data-rq="cred"]').onclick = () => { F.innerHTML = '<div id="credIn" style="margin-top:10px"></div>'; credBox($('credIn'), { inline: true }); };
    const otpForm = (pre = {}) => {
      F.innerHTML = `<div style="margin-top:10px"><label>보험사</label><select id="otI">${insOpts(pre.ins || '')}</select><label>인증번호</label><input id="otC" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="문자로 받은 번호" />
        <button class="btn block" id="otGo">비서에게 보내기</button><div class="sub" style="margin-top:6px">10분 뒤 자동으로 지워져요.</div></div>`;
      $('otC').focus();
      F.scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('otGo').onclick = async () => { const ins = $('otI').value, c = $('otC').value.trim(); if (!ins) return toast('보험사를 골라 주세요'); if (!c) return toast('인증번호를 넣어 주세요');
        $('otGo').disabled = true; const { data: id, error } = await sb.rpc('otp_send', { p_insurer: ins, p_code: c, p_request: pre.rq || null });
        if (error){ $('otGo').disabled = false; return toast(error.message); } notifySec('otp', id); toast('비서에게 보냈어요'); reqBox(box); };
    };
    box.querySelector('[data-rq="otp"]').onclick = () => otpForm();
    box.querySelectorAll('[data-otw]').forEach(b => b.onclick = () => { const r = R.find(x => x.id === b.dataset.otw); otpForm({ ins: r.insurer, rq: r.id }); });
    if (S.otpAsk){ const a = S.otpAsk; S.otpAsk = null; otpForm({ ins: a.ins, rq: R.some(r => r.id === a.rq) ? a.rq : null }); }   // 알림을 눌러 들어온 경우
    box.querySelector('[data-rq="new"]').onclick = () => {
      F.innerHTML = `<div style="margin-top:10px"><label>무엇을</label><div class="seg" id="rqK">${RQ_KIND.map(([k, l], i) => `<button data-k="${k}" class="${i ? '' : 'on'}">${l}</button>`).join('')}</div>
        <label>보험사</label><select id="rqI">${insOpts('')}</select><label>고객 이름</label><input id="rqN" maxlength="40" />
        <label>내용</label><textarea id="rqM" rows="3" maxlength="1000" placeholder="예: 운전자보험 20년납, 자녀도 같이 등록"></textarea>
        <label>첨부파일 <span class="sub">(선택)</span></label><div id="rqFiles"></div>
        <details id="rqPd" style="margin-top:10px"><summary class="sub">고객 정보 붙이기 (고객등록 때) · 암호화</summary>
          <label>고객에게 받은 내용 그대로 붙여넣기</label><textarea id="rqPaste" rows="7" placeholder="1. 성함 : 
2. 주민번호 : 
3. 연락처 : 
4. 주소 : 
5. 직장명 : 
6. 하는일 : 
7. 운전여부 :" autocomplete="off"></textarea>
          <div class="sub" id="rqPasteMsg" style="margin-top:4px">붙여넣으면 아래 칸에 자동으로 나눠 들어가요. 틀린 곳만 고치세요.</div>${RQ_PII.map(([k, l, ph]) => `<label>${l}</label><input data-pi="${k}" placeholder="${ph}" autocomplete="off" />`).join('')}</details>
        <label class="sec-msg" style="margin-top:10px"><input type="checkbox" id="rqC" /><div class="t2">고객에게 개인정보 수집·이용 동의를 받았어요</div></label>
        <button class="btn block" id="rqGo">비서에게 보내기</button></div>`;
      let kind = 'custreg';
      const pick = SECF.picker($('rqFiles'), { hint: '동의서 사진 · 증권 · 설계 메모' });
      $('rqK').querySelectorAll('button').forEach(b => b.onclick = () => { kind = b.dataset.k; $('rqK').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); $('rqPd').open = kind === 'custreg'; });
      $('rqPd').open = true;
      $('rqPaste').oninput = () => { const v = rqParse($('rqPaste').value), n = Object.keys(v).length; if (!n) return;
        if (v.name && !$('rqN').value.trim()) $('rqN').value = v.name.slice(0, 40);
        F.querySelectorAll('[data-pi]').forEach(i => { if (v[i.dataset.pi] != null) i.value = v[i.dataset.pi]; });
        $('rqPasteMsg').textContent = `${n}칸 채웠어요. 틀린 곳만 고치세요.`; };
      $('rqGo').onclick = async () => {
        const pii = {}; F.querySelectorAll('[data-pi]').forEach(i => { if (i.value.trim()) pii[i.dataset.pi] = i.value.trim(); });
        const cust = $('rqN').value.trim(), consent = $('rqC').checked;
        if (!cust && kind !== 'etc') return toast('고객 이름을 넣어 주세요');
        if ((kind === 'custreg' || Object.keys(pii).length) && !consent) return toast('고객 동의를 받았는지 체크해 주세요');
        if (pii.rrn && !/^\d{6}-?\d{7}$/.test(pii.rrn)) return toast('주민번호는 13자리 숫자로 넣어 주세요');
        $('rqGo').disabled = true;
        const { data: r, error } = await sb.from('sec_requests').insert({ kind, status: 'new', insurer: $('rqI').value || null, customer: cust || null, consent, memo: $('rqM').value.trim() || null }).select('id').single();
        if (error){ $('rqGo').disabled = false; return toast(error.message); }
        if (Object.keys(pii).length){ const { error: e2 } = await sb.rpc('sec_request_pii_set', { p_id: r.id, p: pii }); if (e2) toast('고객 정보는 저장하지 못했어요: ' + e2.message); }
        if (pick.files.length){ const x = await pick.upload(r.id); if (x.fail.length){ notifySec('req', r.id); $('rqGo').disabled = false;
          return toast(`요청은 보냈는데 파일 ${x.fail.length}개를 못 보냈어요. 아래 요청에서 '파일 추가'로 다시 보내 주세요.`); } }
        F.querySelectorAll('[data-pi]').forEach(i => { i.value = ''; }); $('rqPaste').value = '';
        notifySec('req', r.id); toast('비서에게 보냈어요'); reqBox(box);
      };
    };
  }

  /* 보험사 전산 로그인 — FC 본인(넣기·고치기·지우기, 다시 보기 없음) / 비서·운영자(member 지정, 보기·비번 바꾸기) */
  /* FC 메모에 적어 둔 보험사 로그인 한꺼번에 읽기 (서정원 2026-12-04)
     <손해> / <생명> 구분, '보험사 아이디//비번', '보험사 아이디 / 비번 / 추가값', 공백 구분, 이름에 붙은 아이디(라이나 일반7000…),
     '//비번'으로 시작하는 줄은 바로 위 보험사의 두 번째 비번 → 추가값에 붙임. 못 읽은 줄은 따로 보여 줌 */
  const INS_STEM = (n) => n.replace(/\s/g, '').replace(/(생명보험|생명|라이프|손해보험|손보|화재|해상|보험|연금보험)$/, '');
  function credMatch(raw, kind){
    const n = raw.replace(/\s|\(.*?\)/g, '').toUpperCase(); if (!n) return null;
    const L = (window.INSURERS || []).filter(x => !kind || x[0] === kind);
    let best = null, bl = 0;
    L.forEach(x => { const full = x[1].replace(/\s/g, '').toUpperCase(), st = INS_STEM(x[1]).toUpperCase(), alt = st.replace(/^NH/, '');
      [full, st, alt].forEach(k => { if (k.length >= 2 && (n.startsWith(k) || k.startsWith(n)) && k.length > bl){ best = x[1]; bl = k.length; } }); });
    if (!best && kind === 'life' && /처브/.test(raw)) best = '처브라이프';
    if (!best) return null;
    const rest = raw.replace(/\s+/g, ' ').trim().replace(new RegExp('^' + INS_STEM(best).replace(/^NH/, '(NH)?') + '\\S*\\s*', 'i'), '').trim();   // '라이나 간편' → 라이나생명 간편
    return (best + (rest && !/^\(.*\)$/.test(rest) ? ' ' + rest : '')).slice(0, 30);
  }
  function credParse(text){
    const rows = [], bad = []; let kind = null;
    String(text || '').split(/\r?\n/).forEach(line0 => {
      const line = line0.replace(/[←<-]+\s*바로.*$/, '').trim(); if (!line) return;
      const h = line.match(/^[<\[(【]?\s*(손해|손보|생명|생보)\s*[>\])】]?\s*:?$/); if (h){ kind = /손/.test(h[1]) ? 'damage' : 'life'; return; }
      if (/^\/+/.test(line)){ const prev = rows[rows.length - 1]; const v = line.replace(/^\/+\s*/, '').trim();
        if (prev && v){ prev.extra = [prev.extra, '두 번째 비번 ' + v].filter(Boolean).join(' / '); } else bad.push(line0); return; }
      const tk = line.split(/\s+/); let i = tk.findIndex((t, j) => j > 0 && /[\d\/]/.test(t));
      let name, val;
      if (i < 0){ const m = line.match(/^([가-힣A-Za-z()\s]+?)\s*([A-Za-z]?\d[\S]*)$/); if (!m) return bad.push(line0); name = m[1]; val = m[2]; }
      else { name = tk.slice(0, i).join(' '); val = tk.slice(i).join(' ');
        const g = tk[i].match(/^([가-힣]+)(\S+)$/); if (g){ name += ' ' + g[1]; val = [g[2], ...tk.slice(i + 1)].join(' '); } }   // '일반7000000000'
      if (!i && !name){ return bad.push(line0); }
      let parts = val.split(/\s*\/+\s*/).filter(Boolean); if (parts.length === 1) parts = val.split(/\s+/).filter(Boolean);
      if (!name || !parts[0]) return bad.push(line0);
      const ins = credMatch(name, kind) || (name.trim() + (kind && !/손해|손보|화재|생명|라이프/.test(name) ? (kind === 'life' ? ' (생명)' : ' (손해)') : '')).slice(0, 30);
      rows.push({ raw: name.trim(), ins, kind, login: parts[0], pw: parts[1] || '', extra: parts.slice(2).join(' / '), known: !!credMatch(name, kind) });
    });
    return { rows, bad };
  }
  async function credBox(box, opts = {}){
    if (!box) return;
    const staff = isSec() || S.me?.is_owner, member = opts.member || S.me.id;
    const { data, error } = await sb.rpc('cred_list', { p_member: member });
    if (error){ box.innerHTML = opts.signup ? '' : `<div class="muted">${esc(error.message)}</div>`; return; }
    const L = data || [];
    const old = (x) => !x.pw_changed_at || (Date.now() - new Date(x.pw_changed_at)) / 864e5 > PW_DAYS;
    const body = `${L.map(x => `<div class="sec-item"><div style="flex:1;min-width:0"><div class="t1">${esc(x.insurer)}${staff && old(x) ? ' <span class="tag t-warn">비번 바꿀 때</span>' : ''}</div>
        <div class="t2">아이디·비번 <span data-cv="${x.id}">••••••</span> · 비번 바꾼 날 ${x.pw_changed_at ? md(x.pw_changed_at) : '-'}</div>
        <div class="sec-btns"><button class="btn small ghost" data-cg="${x.id}">보기</button>${staff ? `<button class="btn small" data-cpw="${x.id}">새 비번 저장</button>` : `<button class="btn small ghost" data-ce="${esc(x.insurer)}">고치기</button>`}<button class="btn small ghost" data-cd="${x.id}">지우기</button></div>
        <div data-cf="${x.id}"></div></div></div>`).join('') || '<div class="empty" style="padding:8px 0">아직 없어요.</div>'}
      ${staff && !opts.add && member !== S.me.id ? '' : `<div class="sec-btns"><button class="btn small ghost" id="crAdd">보험사 추가</button><button class="btn small" id="crBulk">메모에서 한꺼번에 붙여넣기</button></div>`}<div id="crForm"></div>`;
    box.innerHTML = opts.inline || opts.bare ? body : `<div class="card"><div class="card-h"><h2>보험사 전산 로그인</h2><span class="sub">본인·비서만 열람</span></div>
      ${opts.signup || opts.mine ? `<div class="muted" style="margin-bottom:6px">${opts.signup ? '승인 기다리는 동안 ' : ''}보험사별로 등록해 두면, 비서에게 고객등록·제안서를 요청할 때 비서 화면에 바로 떠서 비서가 내 아이디로 로그인해 처리해요.</div>` : ''}${body}
      <div class="foot">서버에 암호화돼 본인과 비서·운영자만 열어 볼 수 있고, '보기'를 누르면 10분 동안 보이고 기록이 남아요. 비서가 비번을 바꾸면 여기서 새 비번을 확인하세요. 퇴사하면 바로 지워져요.</div></div>`;
    const form = (ins) => { $('crForm').innerHTML = `<div style="margin-top:10px"><label>보험사</label><select id="crI">${insOpts(ins || '')}</select><label>아이디</label><input id="crL" autocomplete="off" maxlength="60" ${ins ? 'placeholder="바꿀 때만 넣기"' : ''} />
      <label>비밀번호</label><input id="crP" type="password" autocomplete="new-password" maxlength="60" ${ins ? 'placeholder="바꿀 때만 넣기"' : ''} /><button class="btn block" id="crGo">암호화해서 저장</button></div>`;
      $('crGo').onclick = async () => { const ins2 = $('crI').value; if (!ins2) return toast('보험사를 골라 주세요');
        const { error } = await sb.rpc('cred_set', { p_member: member, p_insurer: ins2, p_login: $('crL').value.trim(), p_pw: $('crP').value });
        $('crP').value = ''; if (error) return toast(error.message); toast('저장했어요'); credBox(box, opts); }; };
    if ($('crAdd')) $('crAdd').onclick = () => form('');
    if ($('crBulk')) $('crBulk').onclick = () => {
      $('crForm').innerHTML = `<div style="margin-top:10px"><label>메모에 적어 둔 보험사 아이디·비번을 그대로 붙여넣으세요</label>
        <textarea id="crT" rows="9" autocomplete="off" spellcheck="false" placeholder="<손해>\n한화 아이디//비번\n흥국화재 아이디 / 비번 / 2차인증\n<생명>\nABL 아이디/비번/추가번호"></textarea>
        <div class="sub" style="margin-top:4px">&lt;손해&gt; &lt;생명&gt; 구분, // · / · 띄어쓰기 모두 읽어요. 저장 전에 미리보기로 확인해요.</div>
        <button class="btn block" id="crTGo" style="margin-top:8px">미리보기</button><div id="crPrev"></div></div>`;
      $('crTGo').onclick = () => { const { rows, bad } = credParse($('crT').value); S.crRows = rows;
        if (!rows.length && !bad.length) return toast('붙여넣은 내용이 없어요');
        $('crPrev').innerHTML = `<div class="rq-log" style="margin-top:10px">${rows.map((r, i) => `<label class="sec-msg" style="padding:6px 0"><input type="checkbox" data-cri="${i}" checked /><div style="flex:1;min-width:0">
            <div class="t1">${esc(r.ins)}${r.known ? '' : ' <span class="tag t-warn">보험사 이름 확인</span>'} <span class="sub">${r.kind === 'life' ? '생명' : r.kind === 'damage' ? '손해' : ''}</span></div>
            <div class="t2">아이디 ${esc(r.login)} · 비번 ${r.pw ? '•'.repeat(Math.min(8, r.pw.length)) : '없음'}${r.extra ? ' · 추가값 있음' : ''}</div></div></label>`).join('')}
          ${bad.length ? `<div class="exp-note" style="margin-top:6px">못 읽은 줄 ${bad.length}개는 저장 안 해요. 직접 넣어 주세요.<br>${bad.map(b => esc(b.replace(/(\/\/|\/|\s)\S+/g, ' ···'))).join('<br>')}</div>` : ''}</div>
          ${rows.length ? `<button class="btn block" id="crSaveAll" style="margin-top:8px">고른 ${rows.length}개 암호화해서 저장</button>` : ''}`;
        if ($('crSaveAll')) $('crSaveAll').onclick = async () => { const pick = S.crRows.filter((_, i) => $('crPrev').querySelector(`[data-cri="${i}"]`).checked);
          $('crSaveAll').disabled = true; let ok = 0, fail = [];
          for (const r of pick){ const { error } = await sb.rpc('cred_set', { p_member: member, p_insurer: r.ins, p_login: r.login, p_pw: r.pw, p_extra: r.extra || null }); error ? fail.push(r.ins) : ok++; }
          S.crRows = null; $('crT').value = '';
          toast(fail.length ? `${ok}개 저장, ${fail.length}개 실패 (${fail.join(', ')})` : `${ok}개 저장했어요`); credBox(box, opts); };
      };
    };
    box.querySelectorAll('[data-ce]').forEach(b => b.onclick = () => form(b.dataset.ce));
    box.querySelectorAll('[data-cd]').forEach(b => b.onclick = async () => { if (!confirm('이 보험사 로그인 정보를 지울까요?')) return;
      const { error } = await sb.rpc('cred_del', { p_id: b.dataset.cd }); if (error) return toast(error.message); credBox(box, opts); });
    box.querySelectorAll('[data-cg]').forEach(b => b.onclick = async () => { const { data: v, error } = await sb.rpc('cred_get', { p_id: b.dataset.cg }); if (error) return toast(error.message);
      reveal(box.querySelector(`[data-cv="${b.dataset.cg}"]`), [v?.login, v?.pw, v?.extra].filter(Boolean).join(' / '), 600); });
    box.querySelectorAll('[data-cpw]').forEach(b => b.onclick = () => { const x = L.find(y => y.id === b.dataset.cpw), f = box.querySelector(`[data-cf="${x.id}"]`);
      f.innerHTML = `<label>새 비밀번호 (보험사 전산에서 바꾼 뒤)</label><input type="password" id="np-${x.id}" autocomplete="new-password" maxlength="60" /><label class="sec-msg"><input type="checkbox" id="nn-${x.id}" checked /><div class="t2">${esc(personName(member) || 'FC')}에게 '비번 바꿈' 알림 (비번은 알림에 안 들어가요)</div></label><button class="btn small" id="ns-${x.id}">저장</button>`;
      $('ns-' + x.id).onclick = async () => { const pw = $('np-' + x.id).value; if (!pw) return toast('새 비밀번호를 넣어 주세요');
        const { error } = await sb.rpc('cred_set', { p_member: member, p_insurer: x.insurer, p_login: null, p_pw: pw }); $('np-' + x.id).value = ''; if (error) return toast(error.message);
        if ($('nn-' + x.id).checked) await push({ key: `pw:${x.id}:${today()}`, kind: 'cred', msgs: [{ ids: [member], title: `${x.insurer} 전산 비번 바꿈`, body: `비서가 ${x.insurer} 전산 비밀번호를 바꿨어요. 내 정보 > 보험사 전산 로그인에서 '보기'로 확인하세요.`, url: '?tab=tools' }] });
        toast('새 비번을 저장했어요'); credBox(box, opts); }; });
  }

  /* 비서: 요청함 (인증번호 · 요청 · 보험사 로그인) */
  async function drawReq(){
    const box = $('secMain'); if (!box) return;
    const [{ data: R, error }, { data: O }, has, { data: CL }] = await Promise.all([
      sb.from('sec_requests').select('*').gte('created_at', iso(addD(new Date(), -(S.rqDays || 60)))).order('created_at', { ascending: false }).limit(1000),
      sb.rpc('otp_list'), sb.rpc('sec_request_pii_has'), sb.rpc('cred_list', { p_member: null })]);
    const credOf = (r) => (CL || []).find(x => x.member_id === r.member_id && x.insurer === r.insurer) || (CL || []).find(x => x.member_id === r.member_id && x.insurer.startsWith(r.insurer + ' ')), hasCred = (r) => !!credOf(r);
    const otpOf = (r) => (O || []).find(o => o.request_id === r.id || (r.otp_asked_at && o.member_id === r.member_id && o.insurer === r.insurer && o.created_at >= r.otp_asked_at));
    const asking = (r) => r.otp_asked_at && Date.now() - new Date(r.otp_asked_at) < 6e5 && !otpOf(r);
    if (S.secView !== 'req' || !$('secMain')) return;
    if (error){ box.innerHTML = `<div class="card warn">요청함(DB 043)이 아직 서버에 없어요. (${esc(error.message)})</div>`; return; }
    await SECF.demoSeed();
    const [FM, { data: PH }] = await Promise.all([SECF.byRequest((R || []).filter(r => r.status !== 'cancel').map(r => r.id).slice(0, 300)),   // 첨부 (054)
      sb.from('profiles').select('id,phone,asm_id').eq('active', true)]);   // 가입·내 정보의 휴대폰 번호 (급할 때 전화)
    const phoneOf = (id) => String((PH || []).find(x => x.id === id)?.phone || '').replace(/[^\d+]/g, '');
    // 요청한 FC의 영업조직: 본인 · 팀 SM · 담당 ASM (서정원 2026-12-05 "보완이면 해당 영업조직에 알림, 폰에선 전화")
    const orgOf = (r) => { const fc = P.find(p => p.id === r.member_id) || { id: r.member_id, name: personName(r.member_id), grade: 'FC' }, out = [{ id: fc.id, name: fc.name, role: fc.grade || 'FC', self: true }];
      const asmId = (PH || []).find(x => x.id === fc.id)?.asm_id; const asm = asmId && asmId !== fc.id ? P.find(p => p.id === asmId) : null; if (asm) out.push({ id: asm.id, name: asm.name, role: 'ASM' });
      const sm = fc.grade !== 'SM' && fc.team_id ? smOf(fc.team_id) : null; if (sm && sm.id !== fc.id) out.push({ id: sm.id, name: sm.name, role: 'SM' });
      return out; };
    const onPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const callRow = (r) => { const L2 = orgOf(r).map(o => ({ ...o, ph: phoneOf(o.id) }));
      return `<div class="rq-call"><span class="sub">급하면 전화</span>${L2.map(o => o.ph ? (onPhone ? `<a class="btn small ghost" href="tel:${esc(o.ph)}">${esc(o.name)} ${esc(o.role)} 전화</a>` : `<span class="rq-ph">${esc(o.name)} ${esc(o.role)} <b>${esc(fmtPhone(o.ph))}</b></span>`)
        : `<span class="rq-ph none">${esc(o.name)} ${esc(o.role)} 번호 없음</span>`).join('')}</div>`; };
    const hasP = new Set((has.data || []).map(x => typeof x === 'string' ? x : x.sec_request_pii_has || x)), hasPii = (r) => hasP.has(r.id);
    const f = S.rqF = S.rqF || 'open';
    const L = (R || []).filter(r => f === 'open' ? ['new', 'doing', 'hold'].includes(r.status) : r.status === f);
    const cnt = (st) => (R || []).filter(r => st.includes(r.status)).length;
    const otps = O || [];
    box.innerHTML = `<div class="sec-grid"><div>
      <div class="card${otps.some(o => !o.read_at) ? ' warn' : ''}"><div class="card-h"><h2>인증번호</h2><span class="sub">10분 안 · ${otps.length}건</span></div>
        ${otps.map(o => `<div class="sec-item"><div style="flex:1;min-width:0"><div class="t1">${esc(personName(o.member_id) || '-')} <span class="sub">${esc(o.insurer)} · ${ago(o.created_at)}</span>${o.read_at ? ' <span class="tag t-sub">확인함</span>' : ''}</div>
          <div class="t2"><span data-ov="${o.id}">••••••</span></div><div class="sec-btns"><button class="btn small" data-og="${o.id}">번호 보기</button></div></div></div>`).join('') || '<div class="empty">들어온 인증번호가 없어요.</div>'}
        <div class="foot">FC가 앱에서 보내면 폰 알림이 와요. 10분 지나면 자동으로 지워져요.</div></div>
      <div class="card"><div class="card-h"><h2>요청</h2><button class="btn small ghost" id="rqRe">새로고침</button></div>
        <div class="seg" style="margin-bottom:8px">${[['open', `처리할 것 ${cnt(['new', 'doing', 'hold'])}`], ['done', '완료'], ['cancel', '취소']].map(([k, l]) => `<button data-rf="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${L.map(r => { const [l, c] = RQ_ST[r.status] || ['', ''];
          return `<div class="sec-item"><div style="flex:1;min-width:0">
            <div class="t1">${esc(kindL(r.kind))} · ${esc(r.customer || '-')} <span class="sub">${esc(r.insurer || '')}</span> <span class="tag ${c}">${l}</span>${(FM[r.id] || []).length ? ` <span class="tag t-sub">첨부 ${FM[r.id].length}</span>` : ''}</div>
            <div class="t2">${esc(personName(r.member_id) || '-')} · ${ago(r.created_at)}${r.consent ? ' · 고객 동의 받음' : ''}</div>
            ${r.memo ? `<div class="t2" style="color:var(--ink)">${esc(r.memo)}</div>` : ''}${r.reply ? `<div class="t2">답: ${esc(r.reply)}</div>` : ''}
            ${r.insurer && ['new', 'doing', 'hold'].includes(r.status) ? (() => { const o = otpOf(r);
              return `<div class="rq-steps"><span class="${hasPii(r) ? 'ok' : ''}">1 고객 정보 ${hasPii(r) ? '받음' : '없음'}</span><span class="${hasCred(r) ? 'ok' : 'on'}">2 ${esc(r.insurer)} 로그인 ${hasCred(r) ? '등록됨' : 'FC가 아직 등록 안 함'}</span>
                <span class="${o ? 'ok' : asking(r) ? 'on' : ''}">3 인증번호 ${o ? '도착' : asking(r) ? '기다리는 중' : '요청 전'}</span></div>
                ${hasCred(r) ? `<div class="t2">아이디·비번 <span data-rcv="${r.id}">••••••</span> <button class="btn small ghost" data-rcg="${credOf(r).id}" data-rid="${r.id}">보기</button></div>`
                  : `<div class="t2">FC가 내 정보에 ${esc(r.insurer)} 로그인을 넣어야 여기에 떠요. <button class="btn small ghost" data-rcask="${r.id}">등록 요청 알림</button></div>`}
                ${o ? `<div class="t2">인증번호 <span data-ov="r-${o.id}">••••••</span> · ${ago(o.created_at)} <button class="btn small" data-og="${o.id}" data-ot="r-${o.id}">번호 보기</button></div>` : ''}`; })() : ''}
            <div data-rqf="${r.id}"></div>${['new', 'doing', 'hold'].includes(r.status) ? callRow(r) : ''}<div data-rp="${r.id}"></div>
            <div class="sec-btns">${['new', 'doing', 'hold'].includes(r.status) ? `<button class="btn small ghost" data-rsf="${r.id}">결과 파일 보내기</button>` : ''}${hasP.has(r.id) ? `<button class="btn small ghost" data-rpi="${r.id}">고객 정보 보기</button>` : ''}${r.insurer && insUrl(r.insurer) ? `<a class="btn small" href="${esc(insUrl(r.insurer))}" target="_blank" rel="noopener">${esc(r.insurer)} 전산 열기</a>` : ''}${r.insurer && hasCred(r) ? `<button class="btn small ghost" data-rcid="${credOf(r).id}">아이디 복사</button>` : ''}${r.insurer ? `<button class="btn small ghost" data-rcr="${r.id}">로그인 관리</button>` : ''}<button class="btn small ghost" data-rql="${r.id}">기록</button>${r.insurer && ['new', 'doing', 'hold'].includes(r.status) ? `<button class="btn small${asking(r) || otpOf(r) ? ' ghost' : ''}" data-rotp="${r.id}">${r.otp_asked_at ? '인증번호 다시 요청' : '인증번호 요청'}</button>` : ''}
              ${['new', 'hold'].includes(r.status) ? `<button class="btn small" data-rs="doing" data-id="${r.id}">진행 중으로</button>` : ''}${['new', 'doing', 'hold'].includes(r.status) ? `<button class="btn small" data-rs="done" data-id="${r.id}">완료</button><button class="btn small ghost" data-rs="hold" data-id="${r.id}">보완 요청</button>` : ''}</div><div data-rqlog="${r.id}"></div></div></div>`; }).join('') || '<div class="empty">없어요.</div>'}
        <button class="btn small ghost" id="rqMore" style="margin-top:8px">${S.rqDays > 60 ? `지금 ${S.rqDays}일치 · ` : ''}이전 기록 더 보기</button>
        <div class="foot">고객 정보는 완료·취소 7일 뒤 자동으로 지워져요. 열 때마다 기록이 남아요.</div></div>
    </div><div>
      <div class="card"><div class="card-h"><h2>보험사 전산 로그인</h2><span class="sub">FC별 · 암호화</span></div>
        <select id="crM"><option value="">FC 고르기</option>${P.filter(p => p.grade !== '스태프').sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${p.id}"${S.crM === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <div id="crBox" style="margin-top:8px"></div>
        <div class="foot">보기를 누르면 10분 동안 보이고, 열람 기록이 남아요. 비번을 바꾸면 FC에게 '바꿈' 알림만 가요. 퇴사 처리되면 바로 지워져요.</div></div>
      <div class="card"><div class="card-h"><h2>비번 바꿀 때 된 것</h2><span class="sub">${PW_DAYS}일 넘음</span></div><div id="crOld"><div class="empty loading">불러오는 중…</div></div></div>
    </div></div>`;
    box.querySelectorAll('[data-rf]').forEach(b => b.onclick = () => { S.rqF = b.dataset.rf; drawReq(); });
    L.forEach(r => SECF.list(box.querySelector(`[data-rqf="${r.id}"]`), FM[r.id], { staff: true, canDel: f => f.from_sec && ['new', 'doing', 'hold'].includes(r.status), onChange: drawReq }));
    // 비서 → FC: 만든 가입제안서·청약서 PDF 등을 요청에 붙여 돌려주기
    box.querySelectorAll('[data-rsf]').forEach(b => b.onclick = () => { const r = (R || []).find(x => x.id === b.dataset.rsf), el = box.querySelector(`[data-rp="${r.id}"]`);
      el.innerHTML = '<div data-pk></div><button class="btn small" data-go style="margin-top:8px">FC에게 보내고 알림</button>';
      const pk = SECF.picker(el.querySelector('[data-pk]'), { title: '결과 파일', hint: '가입제안서 · 청약서 PDF', already: (FM[r.id] || []).length, note: false });
      el.querySelector('[data-go]').onclick = async (e) => { if (!pk.files.length) return toast('파일을 골라 주세요'); e.target.disabled = true;
        const x = await pk.upload(r.id); e.target.disabled = false; if (!x.ok) return;
        await push({ key: `rqf:${r.id}:${Date.now()}`, kind: 'req', msgs: [{ ids: [r.member_id], title: `${kindL(r.kind)} 파일 도착 · ${r.customer || ''}`.trim(), body: `비서가 파일 ${x.ok}개를 보냈어요. 업무 > 비서에게 요청에서 저장하세요.`, url: '?tab=tools' }] });
        toast(x.fail.length ? `${x.ok}개 보냄, ${x.fail.length}개 실패` : `${personName(r.member_id)} 님께 보냈어요`); if (!x.fail.length) drawReq(); }; });
    $('rqRe').onclick = drawReq;
    box.querySelectorAll('[data-og]').forEach(b => b.onclick = async () => { const { data: c, error } = await sb.rpc('otp_get', { p_id: b.dataset.og }); if (error) return toast(error.message); reveal(box.querySelector(`[data-ov="${b.dataset.ot || b.dataset.og}"]`), c || '', 60); });
    box.querySelectorAll('[data-rql]').forEach(b => b.onclick = () => logToggle(box.querySelector(`[data-rqlog="${b.dataset.rql}"]`), b.dataset.rql));
    $('rqMore').onclick = () => { S.rqDays = (S.rqDays || 60) + 180; drawReq(); };
    box.querySelectorAll('[data-rcid]').forEach(b => b.onclick = async () => { const { data: v, error } = await sb.rpc('cred_get', { p_id: b.dataset.rcid }); if (error) return toast(error.message);
      copyText(v?.login || ''); });   // 아이디만 복사 (열람 기록 남음)
    box.querySelectorAll('[data-rcg]').forEach(b => b.onclick = async () => { const { data: v, error } = await sb.rpc('cred_get', { p_id: b.dataset.rcg }); if (error) return toast(error.message);
      reveal(box.querySelector(`[data-rcv="${b.dataset.rid}"]`), [v?.login, v?.pw, v?.extra].filter(Boolean).join(' / '), 600); });
    box.querySelectorAll('[data-rcask]').forEach(b => b.onclick = async () => { const r = (R || []).find(x => x.id === b.dataset.rcask);
      const x = await push({ key: `credask:${r.id}`, kind: 'cred', msgs: [{ ids: [r.member_id], title: `${r.insurer} 전산 로그인 등록 부탁드려요`, body: `${r.customer || ''} ${kindL(r.kind)} 처리하려면 ${r.insurer} 전산 아이디·비번이 필요해요. 내 정보 > 보험사 전산 로그인에서 등록해 주세요.`, url: '?tab=more' }] });
      toast(x.error ? '보내지 못했어요: ' + x.error : `${personName(r.member_id)} 님께 등록 요청을 보냈어요`); });
    // 고등: 비서가 FC 아이디로 로그인하며 인증번호를 보낸 뒤 → FC에게 '번호 보내 주세요' 알림
    box.querySelectorAll('[data-rotp]').forEach(b => b.onclick = async () => { const r = (R || []).find(x => x.id === b.dataset.rotp);
      b.disabled = true;
      const { error } = await sb.from('sec_requests').update({ otp_asked_at: new Date().toISOString(), status: r.status === 'new' ? 'doing' : r.status, handled_by: S.me.id }).eq('id', r.id);
      if (error){ b.disabled = false; return toast(error.message); }
      const x = await push({ key: `otpask:${r.id}:${Date.now()}`, kind: 'otp', msgs: [{ ids: [r.member_id], title: `인증번호 보내 주세요 · ${r.insurer}`, body: `비서가 ${r.insurer} 전산에 로그인하고 있어요. 방금 문자로 온 인증번호를 앱에서 보내 주세요.`, url: `?tab=tools&otp=${encodeURIComponent(r.insurer)}&rq=${r.id}` }] });
      toast(x.error ? '표시는 했는데 알림은 못 보냈어요: ' + x.error : `${personName(r.member_id)} 님 폰으로 알림 보냈어요`); drawReq(); });
    box.querySelectorAll('[data-rpi]').forEach(b => b.onclick = async () => { const { data: v, error } = await sb.rpc('sec_request_pii_get', { p_id: b.dataset.rpi }); if (error) return toast(error.message);
      const el = box.querySelector(`[data-rp="${b.dataset.rpi}"]`); const r0 = (R || []).find(x => x.id === b.dataset.rpi), txt = rqForm({ ...(v || {}), name: r0?.customer || '' });
      el.innerHTML = `<div class="exp-note" style="white-space:pre-wrap;margin-top:6px">${esc(txt || '없어요')}</div><div class="sec-btns"><button class="btn small ghost" data-cp>복사</button><button class="btn small ghost" data-hide>가리기</button></div>`;
      el.querySelector('[data-cp]').onclick = () => copyText(txt); el.querySelector('[data-hide]').onclick = () => { el.innerHTML = ''; }; setTimeout(() => { el.innerHTML = ''; }, 120000); });
    box.querySelectorAll('[data-rcr]').forEach(b => b.onclick = () => { const r = (R || []).find(x => x.id === b.dataset.rcr); S.crM = r.member_id; $('crM').value = r.member_id; credBox($('crBox'), { member: r.member_id, bare: true, add: true }); $('crBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    box.querySelectorAll('[data-rs]').forEach(b => b.onclick = () => { const r = (R || []).find(x => x.id === b.dataset.id), st = b.dataset.rs, el = box.querySelector(`[data-rp="${r.id}"]`);
      const org = st === 'hold' ? orgOf(r) : [];
      el.innerHTML = `<label>${st === 'hold' ? '무엇을 보완해야 하나요' : 'FC에게 한마디 (선택)'}</label><input id="rr-${r.id}" maxlength="500" value="${esc(st === 'hold' ? (r.status === 'hold' && r.reply ? r.reply : '보완해 주세요: ') : r.reply || (st === 'done' ? '처리했어요' : ''))}" />
        ${st === 'hold' ? `<div class="rq-to"><span class="sub">알림 받을 사람</span>${org.map(o => `<label class="rq-chk"><input type="checkbox" data-hto="${o.id}" checked /> ${esc(o.name)} <span class="sub">${esc(o.self ? '요청한 ' + o.role : o.role)}</span></label>`).join('')}</div>` : ''}
        <button class="btn small" id="rg-${r.id}">${RQ_TO[st]} 바꾸고 알림</button>`;
      $('rg-' + r.id).onclick = async () => { const reply = $('rr-' + r.id).value.trim() || null;
        const to = st === 'hold' ? [...el.querySelectorAll('[data-hto]')].filter(x => x.checked).map(x => x.dataset.hto) : [r.member_id];
        if (st === 'hold' && !to.length) return toast('알림 받을 사람을 골라 주세요');
        const { error } = await sb.from('sec_requests').update({ status: st, reply, handled_by: S.me.id }).eq('id', r.id); if (error) return toast(error.message);
        const fcName = personName(r.member_id) || 'FC', head = `${kindL(r.kind)} ${RQ_ST[st][0]} · ${r.customer || ''}`.trim();
        const msgs = [];
        if (to.includes(r.member_id)) msgs.push({ ids: [r.member_id], title: head, body: reply || `요청하신 ${kindL(r.kind)} 건이 ${RQ_ST[st][0]} 상태예요.`, url: '?tab=tools' });
        const lead = to.filter(id => id !== r.member_id);   // 팀 SM·ASM: 팀원 건이라고 따로
        if (lead.length) msgs.push({ ids: lead, title: `팀원 ${kindL(r.kind)} 보완 · ${fcName}`, body: `${fcName} 님 ${r.customer || ''} ${kindL(r.kind)} 건 보완이 필요해요.${reply ? '\n' + reply : ''}\n급하면 ${fcName} 님께 한 번 챙겨 주세요.`, url: '?tab=team' });
        const x = msgs.length ? await push({ key: `rq:${r.id}:${st}:${Date.now()}`, kind: 'req', msgs }) : {};
        toast(x.error ? `${RQ_TO[st]} 바꿨는데 알림은 못 보냈어요: ${x.error}` : st === 'hold' ? `보완 요청 · ${to.length}명에게 알림` : `${RQ_TO[st]} 바꿨어요`); drawReq(); }; });
    $('crM').onchange = () => { S.crM = $('crM').value; if (S.crM) credBox($('crBox'), { member: S.crM, bare: true, add: true }); else $('crBox').innerHTML = ''; };
    if (S.crM) credBox($('crBox'), { member: S.crM, bare: true, add: true });
    sb.rpc('cred_list', { p_member: null }).then(({ data }) => { const el = $('crOld'); if (!el) return;
      const old = (data || []).filter(x => !x.pw_changed_at || (Date.now() - new Date(x.pw_changed_at)) / 864e5 > PW_DAYS);
      el.innerHTML = old.map(x => `<div class="exp-item"><div><div class="t1">${esc(personName(x.member_id) || '-')} <span class="sub">${esc(x.insurer)}</span></div><div class="t2">바꾼 날 ${x.pw_changed_at ? md(x.pw_changed_at) : '모름'}</div></div><button class="btn small ghost" data-om="${x.member_id}">열기</button></div>`).join('') || '<div class="empty">없어요.</div>';
      el.querySelectorAll('[data-om]').forEach(b => b.onclick = () => { S.crM = b.dataset.om; $('crM').value = S.crM; credBox($('crBox'), { member: S.crM, bare: true, add: true }); }); });
    const waiting = (R || []).some(asking);   // 인증번호 기다리는 중이면 10초마다, 아니면 30초마다
    clearTimeout(S.rqT); S.rqT = setTimeout(() => { if (S.tab === 'sec' && S.secView === 'req' && !box.querySelector('input:focus,[data-cf] input,.sf-drop,[id^="rr-"]') && !document.querySelector('.sf-ov')) drawReq(); }, waiting ? 10000 : 30000);
  }

  return { view, apView, consentOpen, reqBox, credBox, w3Award };
})();
