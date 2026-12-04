/* 비교확인서(비교설명 확인서) — 에즈라이프에서 아직 안 쓴 계약을 담당 FC에게 보여 주고, FC가 고객 휴대폰번호만 넣으면
   전용 PC가 에즈에서 확인서를 보냄 (고객은 에즈 알림톡 하나만 받음)
   · 목록은 전용 PC가 총무 아이디로 에즈 계약목록을 읽어 올림 (pc/cmp_relay.py · db/042)
   · 고객 번호는 PC 공개키(pc_keys 'ez')로 잠가서만 보내고, PC가 끝내면 서버에서 지움
   · 결과로 오는 고객용 주소(azm.kr)는 이 폰에만 3일 두고 지움. 고객이 알림을 못 찾을 때만 FC가 복사해서 전달 */
const CMP_INFO_IN = 'powerfc-cmp-v1', CMP_INFO_OUT = 'powerfc-cmp-url-v1';
const CMP_LIST = 'pf_cmp_list', CMP_DAYS = 3;
const CMP_REASONS = [
  { group: '가입목적', key: '질병보장', t: '가입 목적', d: '질병 보장이 필요해서 (건강·암·간편·실손 등)' },
  { group: '보장수준', key: '보장금액', t: '보장 수준', d: '주요 담보 보장금액이 높아서 (운전자·화재·배상 등)' },
];
const CMP_ST = { open: ['미작성', 'red'], requested: ['보내는 중', 't-warn'], sent: ['에즈에서 보냄', 't-ok'], cleared: ['작성 끝', 't-sub'] };

function cmpReason(product){   // pc/cmp_ez.py reason_for 와 같은 규칙. 못 정하면 null → FC가 고름
  const p = product || '';
  if (/운전자|화재|배상|자동차|주택|가정|재물/.test(p)) return CMP_REASONS[1];
  if (/건강|암|간편|실손|의료비|질병|치아|간병|치매|어린이|자녀|태아|종합|통합/.test(p)) return CMP_REASONS[0];
  return null;
}
function cmpLocal(){ let a = []; try { a = JSON.parse(lsGet(CMP_LIST) || '[]'); } catch (_) {} const cut = Date.now() - CMP_DAYS * 864e5; return (Array.isArray(a) ? a : []).filter(x => new Date(x.at).getTime() > cut); }
function cmpSaveLocal(a){ try { localStorage.setItem(CMP_LIST, JSON.stringify(a)); } catch (_) {} }
const cmpKeys = () => SEAL.idb('keys');
async function cmpSweep(){   // 3일 지난 요청 열쇠 지우기 (메리츠 동의서 열쇠와 같은 곳에 'cmp:' 를 붙여 둠)
  const live = new Set(cmpLocal().map(x => 'cmp:' + x.id));
  try { for (const k of await cmpKeys().keys()) if (String(k).startsWith('cmp:') && !live.has(k)) await cmpKeys().del(k); } catch (_) {}
}
const cmpDate = (d) => d ? String(d).slice(2).replace(/-/g, '.') : '';

async function cmpLoadMine(){
  const r = await sb.from('cmp_todo').select('*').eq('member_id', who().id).neq('state', 'cleared').order('contract_date');
  return r.error ? [] : (r.data || []);
}

/* 계약관리 '비교확인서' 칸 */
function cmpCard(t, opts = {}){
  const loc = cmpLocal().find(x => x.todo_id === t.id) || null;
  const st = (S.cmpSt || {})[loc?.id] || {};
  let tag = CMP_ST[t.state] || ['', 't-sub'];
  if (t.state === 'requested' && st.status === 'working') tag = ['에즈에서 보내는 중', 't-warn'];
  if (t.state === 'requested' && st.status === 'wait') tag = [`대기${st.ahead ? ' · 앞에 ' + st.ahead + '건' : ''}`, 't-sub'];
  return `<div class="card"${t.state === 'open' ? ' style="border-left:4px solid var(--bad)"' : ''}>
    <div class="row-b"><b>${esc(t.contractor || '-')}${t.insured && t.insured !== t.contractor ? ` <span class="sub">피 ${esc(t.insured)}</span>` : ''}</b><span class="tag ${tag[1]}">${tag[0]}</span></div>
    <div class="muted" style="font-size:12px">${esc(t.insurer || '')} · ${esc(t.product || '')}${t.contract_date ? ' · 계약 ' + cmpDate(t.contract_date) : ''}</div>
    <div class="muted" style="font-size:12px">증권 <span style="user-select:all">${esc(t.policy_no)}</span>${opts.who ? ` · ${esc(opts.who)}` : ''}${t.state === 'sent' && t.sent_at ? ` · ${mzcTime(t.sent_at)} 보냄` : ''}</div>
    ${st.status === 'fail' ? `<div class="foot" style="color:var(--bad)">못 보냈어요: ${esc(st.msg || '알 수 없음')}. 번호를 확인하고 다시 보내 주세요.</div>` : ''}
    ${opts.send && t.state === 'open' ? `<button class="btn small" data-cmpsend="${t.id}" style="margin-top:10px">비교확인서 보내기</button>` : ''}
    ${opts.send && t.state === 'sent' && loc?.url ? `<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><button class="btn small ghost" data-cmpurl="${loc.id}">고객용 주소 복사</button></div>
      <div class="foot">고객이 에즈 알림을 못 찾을 때만 이 주소를 보내 주세요. 같은 내용을 두 번 받지 않게요.</div>` : ''}
    ${opts.assign && !t.member_id ? `<div style="display:flex;gap:6px;margin-top:8px"><select data-cmpfor="${t.id}" style="flex:1"><option value="">FC 고르기 (에즈: ${esc(t.fc_name || '-')})</option>${(opts.people || []).map(p => `<option value="${p.id}">${esc(p.name)} ${esc(p.grade)}</option>`).join('')}</select><button class="btn small" data-cmpassign="${t.id}">배정</button></div>` : ''}
  </div>`;
}
const CMP_ORD = { open: 0, requested: 1, sent: 2 };
function cmpWorkHtml(L){
  const open = L.filter(t => t.state === 'open').length;
  return `<div class="card warn"><b>비교확인서 미작성 ${open}건</b><div class="foot">에즈라이프에서 비교설명 확인서를 아직 안 쓴 내 계약이에요. '보내기'를 누르고 계약자 휴대폰번호를 넣으면 PC가 에즈에서 고객에게 확인서를 보내요. 고객이 작성하면 다음 목록에서 빠져요.</div></div>
    ${L.slice().sort((a, b) => (CMP_ORD[a.state] ?? 9) - (CMP_ORD[b.state] ?? 9)).map(t => cmpCard(t, { send: mine() })).join('') || '<div class="card"><div class="empty">미작성 건이 없어요</div></div>'}
    <div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
}
function cmpBind(root, reload){
  root.querySelectorAll('[data-cmpsend]').forEach(b => b.onclick = () => { const t = (S.work?.CMP || []).find(x => x.id === b.dataset.cmpsend); if (t) cmpOpen(t, reload); });
  root.querySelectorAll('[data-cmpurl]').forEach(b => b.onclick = () => { const x = cmpLocal().find(y => y.id === b.dataset.cmpurl); if (x?.url) copyText(x.url, '고객용 주소를 복사했어요'); });
  root.querySelectorAll('[data-cmpassign]').forEach(b => b.onclick = async () => {
    const sel = root.querySelector(`[data-cmpfor="${b.dataset.cmpassign}"]`); if (!sel.value) return toast('FC를 골라 주세요');
    const { error } = await sb.rpc('cmp_todo_assign', { p_id: b.dataset.cmpassign, p_member: sel.value }); if (error) return toast(error.message); toast('배정했어요'); reload();
  });
  cmpPoll(reload);
}

/* 보내기 창: 계약자 휴대폰번호 + 추천 사유 */
function cmpOpen(t, reload){
  const auto = cmpReason(t.product);
  S.cmp = { t, phone: '', reason: auto, auto: !!auto, reload };
  cmpDraw();
}
function cmpClose(){ S.cmp = null; $('cmpSheet')?.remove(); document.body.style.overflow = ''; }
function cmpPhoneOk(v){ return /^01[016789]\d{7,8}$/.test(String(v || '').replace(/\D/g, '')); }
function cmpDraw(){
  const M = S.cmp; if (!M) return; const t = M.t;
  let d = $('cmpSheet'); if (!d){ d = document.createElement('div'); d.id = 'cmpSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
  const ok = cmpPhoneOk(M.phone) && M.reason;
  d.innerHTML = `<div class="mzc-top"><button class="mzc-back" id="cmpBack">닫기</button><b>비교확인서 보내기</b></div>
    <div class="mzc-body">
      <div class="card"><div class="row-b mzc-kv"><span>계약자</span><b>${esc(t.contractor || '-')}</b></div>${t.insured && t.insured !== t.contractor ? `<div class="row-b mzc-kv"><span>피보험자</span><b>${esc(t.insured)}</b></div>` : ''}
        <div class="row-b mzc-kv"><span>상품</span><b style="text-align:right">${esc(t.insurer || '')} ${esc(t.product || '')}</b></div><div class="row-b mzc-kv"><span>계약일 · 증권</span><b>${cmpDate(t.contract_date)} · ${esc(t.policy_no)}</b></div></div>
      <div class="card"><label style="margin-top:0">계약자 휴대폰번호</label><input id="cmpPhone" type="tel" inputmode="numeric" autocomplete="off" maxlength="13" placeholder="010-0000-0000" value="${esc(M.phone)}" />
        <div class="muted" style="font-size:12px;margin-top:6px">에즈라이프가 이 번호로 확인서 알림톡을 보내요. 번호는 잠가서 전송하는 PC로만 보내고, 보내고 나면 바로 지워요.</div></div>
      <div class="card"><div class="muted" style="font-size:12px;font-weight:700;margin-bottom:4px">추천 사유${M.auto ? ' · 상품 이름을 보고 골라 두었어요' : ' · 하나 골라 주세요'}</div>
        ${CMP_REASONS.map((r, i) => `<label class="exp-item" style="justify-content:flex-start;gap:10px;cursor:pointer"><input type="radio" name="cmpR" value="${i}"${M.reason === r ? ' checked' : ''} style="width:18px;height:18px;flex:none" /><div><div class="t1">${r.t}</div><div class="t2">${r.d}</div></div></label>`).join('')}</div>
      <div class="card muted" style="font-size:12.5px;line-height:1.6">비교설명·개인정보·중요사항 확인서가 함께 가요(에즈에 종신 안내 칸이 있으면 그것도). 보낸 뒤 고객이 작성하면 다음 목록에서 자동으로 빠져요. 고객에게 따로 카톡을 보내지 않아도 돼요.</div>
      <div class="mzc-copy">© 2026 서정원. All rights reserved.</div></div>
    <div class="mzc-foot"><button class="btn block" id="cmpGo"${ok ? '' : ' disabled'}>${!M.reason ? '추천 사유를 골라 주세요' : cmpPhoneOk(M.phone) ? '에즈에서 보내기' : '휴대폰번호를 넣어 주세요'}</button></div>`;
  $('cmpBack').onclick = cmpClose;
  const ph = $('cmpPhone');
  ph.oninput = () => {
    const n = ph.value.replace(/\D/g, '').slice(0, 11);
    M.phone = n.length > 7 ? `${n.slice(0, 3)}-${n.slice(3, n.length - 4)}-${n.slice(-4)}` : n.length > 3 ? `${n.slice(0, 3)}-${n.slice(3)}` : n;
    ph.value = M.phone; const g = $('cmpGo'); const good = cmpPhoneOk(M.phone) && M.reason;
    g.disabled = !good; g.textContent = !M.reason ? '추천 사유를 골라 주세요' : cmpPhoneOk(M.phone) ? '에즈에서 보내기' : '휴대폰번호를 넣어 주세요';
  };
  d.querySelectorAll('input[name=cmpR]').forEach(r => r.onchange = () => { M.reason = CMP_REASONS[+r.value]; M.phone = ph.value; cmpDraw(); });
  $('cmpGo').onclick = () => cmpSubmit($('cmpGo'));
}
async function cmpPcKey(){
  if (window.PF_DEMO) return '{"demo":1}';
  const { data, error } = await sb.from('pc_keys').select('pubkey').eq('name', 'ez').maybeSingle();
  if (error) throw new Error(error.message);
  return data?.pubkey || null;
}
async function cmpSubmit(btn){
  const M = S.cmp; if (!M) return; btn.disabled = true; btn.textContent = '보내는 중…';
  try {
    if (!SEAL.ok()) throw new Error('이 브라우저는 암호화를 지원하지 않아요. 크롬·사파리 최신 버전으로 열어 주세요');
    const pc = await cmpPcKey(); if (!pc) throw new Error('전송 PC가 아직 켜지지 않았어요. 총무님께 알려 주세요');
    const id = crypto.randomUUID(), mineKey = await SEAL.newKey();
    const body = { phone: M.phone.replace(/\D/g, ''), reason: { group: M.reason.group, key: M.reason.key } };
    if (!window.PF_DEMO){
      const sealed = await SEAL.seal(pc, id, body, CMP_INFO_IN);
      const { error } = await sb.from('cmp_requests').insert({ id, todo_id: M.t.id, sealed, pubkey: mineKey.pub });
      if (error) throw new Error(error.message);
    } else { const t = (window.__DB.cmp_todo || []).find(x => x.id === M.t.id); if (t) t.state = 'requested'; }
    await cmpKeys().set('cmp:' + id, mineKey.priv);
    cmpSaveLocal(cmpLocal().filter(x => x.todo_id !== M.t.id).concat([{ id, todo_id: M.t.id, name: M.t.contractor || '', at: new Date().toISOString() }]));
    (S.cmpSt || (S.cmpSt = {}))[id] = { status: 'wait' };
    const reload = M.reload; M.phone = ''; cmpClose(); cmpSweep();
    toast(`${M.t.contractor || '고객'} 님 비교확인서를 보내는 중이에요. 보통 몇 분 걸려요`);
    reload && reload();
  } catch (e) { btn.disabled = false; btn.textContent = '에즈에서 보내기'; toast('보내지 못했어요: ' + (e.message || e)); }
}

/* 보내는 중인 요청 상태 보기 (화면에 있는 동안 5초마다) · 끝나면 고객용 주소 받아서 풀기 */
async function cmpPoll(reload){
  clearTimeout(S.cmpT);
  if (S.tab !== 'work' || S.workView !== 'cmp') return;
  const W = (S.work?.CMP || []).filter(t => t.state === 'requested').map(t => t.id);
  const wait = cmpLocal().filter(x => W.includes(x.todo_id));
  if (!wait.length) return;
  S.cmpSt = S.cmpSt || {};
  let changed = false;
  try {
    for (const x of wait){
      const r = window.PF_DEMO ? cmpDemoTick(x) : (await sb.from('cmp_requests').select('id,status,msg').eq('id', x.id).maybeSingle()).data;
      const prev = S.cmpSt[x.id] || {};
      if (!r){ continue; }
      if (r.status === 'done'){ await cmpFetch(x); changed = true; continue; }
      if (r.status === 'fail'){ S.cmpSt[x.id] = { status: 'fail', msg: r.msg }; if (!window.PF_DEMO) sb.from('cmp_requests').delete().eq('id', x.id).then(() => {}); changed = true; continue; }
      let ahead = prev.ahead;
      if (r.status === 'wait' && !window.PF_DEMO){ const a = await sb.rpc('cmp_ahead', { p_id: x.id }); ahead = a.data || 0; }
      if (prev.status !== r.status || prev.ahead !== ahead){ S.cmpSt[x.id] = { status: r.status, ahead }; changed = true; }
    }
  } catch (_) {}
  if (changed && !$('cmpSheet')) return reload();
  S.cmpT = setTimeout(() => cmpPoll(reload), 5000);
}
async function cmpFetch(x){
  let url = null;
  try {
    if (window.PF_DEMO) url = 'https://azm.kr/DEMO';
    else {
      const { data } = await sb.from('cmp_requests').select('payload').eq('id', x.id).single();
      const priv = await cmpKeys().get('cmp:' + x.id);
      if (data?.payload && priv) url = JSON.parse(new TextDecoder().decode(await SEAL.open(priv, x.id, data.payload, CMP_INFO_OUT))).url || null;
      await sb.from('cmp_requests').delete().eq('id', x.id);   // 받았으면 서버에서 바로 지움
    }
  } catch (_) {}
  cmpSaveLocal(cmpLocal().map(y => y.id === x.id ? { ...y, url, done: true } : y));
  try { await cmpKeys().del('cmp:' + x.id); } catch (_) {}
  S.cmpSt[x.id] = { status: 'done' };
  toast(`${x.name} 님께 에즈에서 비교확인서를 보냈어요`);
}
function cmpDemoTick(x){   // 체험 모드: PC 대신 몇 초 뒤 보낸 것으로
  const age = Date.now() - new Date(x.at).getTime();
  if (age < 3000) return { status: 'wait' };
  if (age < 7000) return { status: 'working' };
  const t = (window.__DB.cmp_todo || []).find(y => y.id === x.todo_id); if (t){ t.state = 'sent'; t.sent_at = new Date().toISOString(); }
  return { status: 'done' };
}

/* 홈 카드 */
async function renderCmpToday(box){
  if (!box) return;
  const L = (await cmpLoadMine()).filter(t => t.state === 'open');
  if (!L.length || !$('todayView')) return (box.innerHTML = '');
  box.innerHTML = `<div class="card" style="border-left:4px solid var(--bad)"><div class="row-b"><b style="color:var(--bad)">비교확인서 미작성 ${L.length}건</b><span class="sub">에즈라이프</span></div>
    <div class="foot">${esc(L.slice(0, 3).map(t => t.contractor).filter(Boolean).join(', '))}${L.length > 3 ? ` 외 ${L.length - 3}명` : ''} · 고객 휴대폰번호만 넣으면 PC가 보내요</div><button class="btn small" id="goCmp" style="margin-top:8px">비교확인서 보내기</button></div>`;
  $('goCmp').onclick = () => { S.tab = 'work'; S.workView = 'cmp'; renderShell(); };
}

/* 우리 팀(SM) · 지점 관리 · 총무: 비교확인서 현황 */
async function hubCmp(){
  const h = $('hub'); if (!h) return;
  h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const canAssign = isBranch() || S.me.can_sync;
  const reload = async () => {
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const [{ data, error }, people] = await Promise.all([
      sb.from('cmp_todo').select('*').or(`state.neq.cleared,cleared_at.gte.${since}`).order('contract_date').limit(2000),
      loadPeople().catch(() => []),
    ]);
    if (!$('hub')) return;
    if (error) return (h.innerHTML = `<div class="card err">${esc(/cmp_todo/.test(error.message) ? '비교확인서 표가 아직 없어요 (db/042 적용 전)' : error.message)}</div>`);
    const P = Object.fromEntries([...people, S.me].map(p => [p.id, p]));
    const rows = data || []; const sync = rows.map(x => x.last_seen || '').sort().pop(); S.cmpFilter = S.cmpFilter || 'open';
    const by = (s) => rows.filter(x => x.state === s);
    const open = by('open'), req = by('requested'), sent = by('sent'), clr = by('cleared'), un = rows.filter(x => !x.member_id && x.state !== 'cleared');
    const show = { open, req, sent, done: clr, un }[S.cmpFilter] || open;
    const groups = {}; show.forEach(x => { const k = x.member_id ? (P[x.member_id]?.name || x.fc_name || '?') : '배정 안 됨'; (groups[k] = groups[k] || []).push(x); });
    const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
    const asg = canAssign ? people.filter(p => p.active !== false) : [];
    h.innerHTML = `<div class="card"><div class="card-h"><h2>비교확인서</h2><span class="sub">에즈 계약목록 · 지난달·이번달 계약${sync ? ' · ' + mzcTime(sync) + ' 읽음' : ''}</span></div>
        <div class="kpi"><div><b style="color:${open.length ? 'var(--bad)' : 'inherit'}">${open.length}</b><span>미작성</span></div><div><b>${req.length + sent.length}</b><span>보냄·보내는 중</span></div><div><b>${clr.length}</b><span>작성 끝 (2주)</span></div></div>
        <div class="seg" style="margin-top:10px">${[['open', `미작성 ${open.length}`], ['req', `보내는 중 ${req.length}`], ['sent', `보냄 ${sent.length}`], ['done', `작성 끝 ${clr.length}`], ...(un.length && canAssign ? [['un', `배정 안 됨 ${un.length}`]] : [])].map(([k, l]) => `<button data-cf="${k}" class="${S.cmpFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="foot">전용 PC가 평일 2시간마다 에즈 계약목록에서 비교설명이 'N'인 계약을 읽어 담당 FC에게 보여 줘요. FC가 고객 번호를 넣으면 PC가 에즈에서 보내요. 고객이 작성하면 다음 목록에서 빠져요.</div></div>
      ${keys.map(k => `<div class="card" style="padding-bottom:6px"><div class="card-h"><h2>${esc(k)}</h2><span class="sub">${groups[k].length}건${P[groups[k][0].member_id] ? ' · ' + esc((S.teams.find(t => t.id === P[groups[k][0].member_id].team_id) || {}).name || '') : ''}</span></div></div>
        ${groups[k].map(x => cmpCard(x, { assign: canAssign, people: asg })).join('')}`).join('') || '<div class="card"><div class="empty">해당하는 건이 없어요.</div></div>'}
      <div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
    h.querySelectorAll('[data-cf]').forEach(b => b.onclick = () => { S.cmpFilter = b.dataset.cf; reload(); });
    cmpBind(h, reload);
  };
  return reload();
}
