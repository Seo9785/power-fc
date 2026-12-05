/* 파워지점 FC 통합 앱 — v0.1 (로그인·가입·승인, 내 업적, 지점 랭킹·MVP, 팀원 관리, 폰 설치) */
'use strict';
const SUPABASE_URL = 'https://kiyirpyqcophryhzdsfy.supabase.co';
const SUPABASE_KEY = 'sb_publishable_mUZoWEQwlUGdMKGoOdV7Cw_Clzlg6iQ';   // 공개용 키 (보안은 데이터베이스 규칙이 담당)
const ID_DOMAIN = 'powerfc.app';                                         // 사원번호 → 로그인용 이메일 (실제 메일은 안 보냄)
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/* 읽기 캐시 — 같은 조회를 짧은 시간 안에 다시 하면 서버에 안 가고 바로 보여 줌(탭·버튼 전환이 즉시).
   저장·수정·삭제를 한 번이라도 하면 캐시를 통째로 비워서 바뀐 내용이 바로 보이게 함. 앱으로 돌아오거나 로그인이 바뀌어도 비움. */
const QC = { ttl: 60000, map: new Map() };
const READ_RPC = new Set(['perf', 'perf_team', 'perf_asm', 'last_sync', 'car_due', 'lead_funnel', 'recruit_board', 'retention', 'retention_board', 'team_coach', 'three_w', 'three_w_board', 'push_public_key']);
const cacheClear = () => QC.map.clear();
(function(){
  const WRITE = new Set(['insert', 'update', 'upsert', 'delete']);
  const clone = (r) => { try { return structuredClone(r); } catch (_) { return r; } };
  const run = (target, chain, read) => {
    if (!read){ cacheClear(); return new Promise((ok, no) => target.then(ok, no)).finally(cacheClear); }
    let key; try { key = JSON.stringify(chain); } catch (_) { return new Promise((ok, no) => target.then(ok, no)); }
    const hit = QC.map.get(key);
    if (hit && Date.now() - hit.at < QC.ttl) return hit.p.then(clone);
    const p = new Promise((ok, no) => target.then(ok, no));
    const ent = { at: Date.now(), p }; QC.map.set(key, ent);
    p.then(r => { if (!r || r.error) QC.map.get(key) === ent && QC.map.delete(key); }, () => QC.map.get(key) === ent && QC.map.delete(key));
    return p.then(clone);
  };
  const track = (target, chain, read) => new Proxy(target, { get(t, prop){
    if (prop === 'then') return typeof t.then === 'function' ? (res, rej) => run(t, chain, read).then(res, rej) : undefined;
    const v = t[prop]; if (typeof v !== 'function') return v;
    return (...a) => { const out = v.apply(t, a); return out && typeof out.then === 'function' ? track(out, chain.concat([[prop, a]]), read && !WRITE.has(prop)) : out; };
  } });
  const from = sb.from.bind(sb), rpc = sb.rpc.bind(sb);
  sb.from = (table) => track(from(table), [['from', table]], true);
  sb.rpc = (name, args, opt) => track(rpc(name, args, opt), [['rpc', name, args || null]], READ_RPC.has(name));
  let hiddenAt = 0;   // 30초 넘게 다른 앱에 있다 오면 새로 불러옴(동기화·다른 사람이 바꾼 내용)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 30000) cacheClear(); });
})();

const S = { user: null, me: null, teams: [], tab: 'home', period: 'week0', rankView: 'fc', _rvSeen: 'fc', members: [], manageFilter: 'pending' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (n) => Number(n || 0).toLocaleString('ko-KR');
function toast(msg){ const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), Math.max(2200, String(msg).length * 90)); }
const empToEmail = (emp) => `${String(emp).trim().toLowerCase().replace(/[^0-9a-z]/g, '')}@${ID_DOMAIN}`;

/* ---------------- 날짜 · 기간 (랭킹 한 주 = 화~월, 3W 한 주 = 월~일) ---------------- */
const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function weekStart3w(d){ const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addD(x, -((x.getDay() + 6) % 7)); }   // 3W용 월요일 시작
function weekStart(d){ const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const dow = x.getDay(); /* 일0 월1 화2 */ return addD(x, -((dow - 2 + 7) % 7)); }
// 주차는 달과 상관없이 화~월로 쭉 이어짐: DB 주차 캘린더(week_calendar, 2026~2027) 기준. 없으면 같은 규칙으로 계산
function weekLabel(start){
  const k = iso(start); if (S.weeks && S.weeks[k]) return S.weeks[k];
  const y = start.getFullYear(), j1 = new Date(y, 0, 1), t1 = addD(j1, (9 - (j1.getDay() || 7)) % 7);   // 그 해 첫 화요일
  if (start < t1){ const p = new Date(y - 1, 0, 1), pt = addD(p, (9 - (p.getDay() || 7)) % 7); return `${y - 1}년 ${Math.round((start - pt) / 6048e5) + 1}주차`; }
  return `${y}년 ${Math.round((start - t1) / 6048e5) + 1}주차`;
}
async function loadWeeks(){ if (S.weeks) return; const { data } = await sb.from('week_calendar').select('start_date,label'); if (data && data.length) S.weeks = Object.fromEntries(data.map(r => [r.start_date, r.label])); }
function periodRange(key){
  const now = new Date();
  if (key === 'week0' || key === 'week1'){
    const s = addD(weekStart(now), key === 'week1' ? -7 : 0);
    return { from: iso(s), to: iso(addD(s, 6)), label: weekLabel(s), kind: 'week' };
  }
  if (key === 'month0' || key === 'month1'){
    const m = new Date(now.getFullYear(), now.getMonth() - (key === 'month1' ? 1 : 0), 1);
    const e = new Date(m.getFullYear(), m.getMonth() + 1, 0);
    return { from: iso(m), to: iso(e), label: `${m.getMonth() + 1}월`, kind: 'month' };
  }
  if (key === 'q0' || key === 'q1'){ // 분기: 1~3 / 4~6 / 7~9 / 10~12월
    const q0 = Math.floor(now.getMonth() / 3) * 3 - (key === 'q1' ? 3 : 0);
    const s = new Date(now.getFullYear(), q0, 1), e = new Date(now.getFullYear(), q0 + 3, 0);
    return { from: iso(s), to: iso(e), label: `${s.getFullYear()}년 ${s.getMonth() + 1}~${s.getMonth() + 3}월`, kind: 'quarter' };
  }
  if (key === 'pick'){ // 랭킹: 날짜로 그 주·월·분기 또는 직접 기간
    const pk = S.pick || (S.pick = { unit: 'week', date: iso(now), from: iso(now), to: iso(now) });
    const d = new Date(pk.date + 'T00:00:00');
    if (pk.unit === 'week'){ const s = weekStart(d); return { from: iso(s), to: iso(addD(s, 6)), label: weekLabel(s), kind: 'week' }; }
    if (pk.unit === 'month'){ const m = new Date(d.getFullYear(), d.getMonth(), 1), e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return { from: iso(m), to: iso(e), label: `${m.getFullYear()}년 ${m.getMonth() + 1}월`, kind: 'month' }; }
    if (pk.unit === 'quarter'){ const q = Math.floor(d.getMonth() / 3) * 3; const s = new Date(d.getFullYear(), q, 1), e = new Date(d.getFullYear(), q + 3, 0); return { from: iso(s), to: iso(e), label: `${s.getFullYear()}년 ${q + 1}~${q + 3}월`, kind: 'quarter' }; }
    const f = pk.from <= pk.to ? pk.from : pk.to, t = pk.from <= pk.to ? pk.to : pk.from;
    return { from: f, to: t, label: `${f.slice(2).replace(/-/g, '.')} ~ ${t.slice(2).replace(/-/g, '.')}`, kind: 'range' };
  }
  if (key === 'year0'){ return { from: `${now.getFullYear()}-01-01`, to: `${now.getFullYear()}-12-31`, label: `${now.getFullYear()}년`, kind: 'year' }; }
  if (key === 'conv'){ // 컨벤션: 1·2 / 3·4 / … / 11·12월
    const m0 = Math.floor(now.getMonth() / 2) * 2;
    const s = new Date(now.getFullYear(), m0, 1), e = new Date(now.getFullYear(), m0 + 2, 0);
    return { from: iso(s), to: iso(e), label: `${m0 + 1}·${m0 + 2}월 컨벤션`, kind: 'conv' };
  }
}

/* ---------------- 시작 ---------------- */
async function boot(){
  registerSW();
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => { const was = S.user?.id; S.user = session?.user || null; if (was !== S.user?.id){ cacheClear(); route(); } });
  route();
}
async function loadTeams(){ const { data } = await sb.from('teams').select('id,name').order('name'); S.teams = data || []; }
async function loadMe(){
  if (!S.user){ S.me = null; return; }
  const { data } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
  S.me = data || null;
}
async function route(){
  // 팀·내 정보·주간 기준을 한꺼번에 불러옴(예전엔 하나씩 차례로 → 첫 화면이 늦게 뜸)
  const wk = S.user ? loadWeeks().catch(() => {}) : null;
  await Promise.all([loadTeams(), loadMe()]);
  if (!S.user) return renderLogin();
  if (!S.me) return renderSignupProfile();
  if (!S.me.active) return renderPending();
  await wk;
  const qs = new URLSearchParams(location.search);
  if (qs.get('tab')){ S.tab = qs.get('tab');
    if (qs.get('week')){ S.period = 'pick'; S.pick = { unit: 'week', date: qs.get('week'), from: qs.get('week'), to: qs.get('week') }; S.rankView = 'fc'; }
    if (qs.get('hv')) S.homeView = qs.get('hv');
    if (qs.get('sv')) S.secView = qs.get('sv');
    if (qs.get('otp')){ S.otpAsk = { ins: qs.get('otp'), rq: qs.get('rq') }; S.toolSel = 'secreq'; }   // 비서가 '인증번호 보내 주세요' 알림
    if (qs.get('wv')) S.workView = qs.get('wv');
    if (qs.get('f')){ const f = qs.get('f'); S.hubSec = ['pending', 'active', 'left'].includes(f) ? 'people' : f; if (S.hubSec === 'people') S.manageFilter = f; }
    if (qs.get('month')){ S.period = 'pick'; S.pick = { unit: 'month', date: qs.get('month') + '-01', from: qs.get('month') + '-01', to: qs.get('month') + '-01' }; S.rankView = 'fc'; }
    tabFix(); history.replaceState(null, '', location.pathname); }
  const nid = qs.get('notice'); if (nid && !qs.get('tab')) history.replaceState(null, '', location.pathname);
  const su = qs.get('setup'); if (su && !qs.get('tab')) history.replaceState(null, '', location.pathname);   // 아침 '설정이 남았어요' 알림
  renderShell();
  noticeBoot(nid).catch(() => {});
  if (typeof SETUP !== 'undefined') SETUP.boot({ force: !!su, deep: !!(qs.get('tab') || nid) }).catch(() => {});   // 설정 안내 (setup.js)
}

/* ---------------- 로그인 · 가입 ---------------- */
function renderLogin(mode = 'login'){
  $('tabbar').classList.add('hidden');
  if (S.leftMsg){ const m = S.leftMsg; S.leftMsg = null; setTimeout(() => { if ($('err')) $('err').textContent = m; }, 0); }
  const teamOpts = S.teams.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  $('app').innerHTML = `
    <header class="top"><div class="brand">POWER BRANCH</div><h1>파워지점</h1><div class="who">에즈금융서비스 파워지점 전용</div></header>
    <div class="card">
      <div class="seg"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">로그인</button><button data-m="signup" class="${mode === 'signup' ? 'on' : ''}">가입 신청</button></div>
      ${mode === 'login' ? `
        <label>사원번호 <span class="sub">— 교육생은 휴대폰 번호</span></label><input id="emp" inputmode="numeric" autocomplete="username" />
        <label>비밀번호</label><input id="pw" type="password" autocomplete="current-password" />
        <button class="btn block" id="go">로그인</button>
        <div class="err" id="err"></div>
        <div class="muted">FC·SM·지점장·총무·비서 모두 사원번호로 로그인해요. 위촉 전 교육생은 가입할 때 넣은 휴대폰 번호로 로그인해요. 비밀번호를 잊었으면 소속 팀 SM(지점장·총무는 운영자)에게 말씀하세요.</div>`
      : `
        <label>이름</label><input id="nm" autocomplete="name" />
        <div id="empWrap"><label>사원번호 (로그인 아이디)</label><input id="emp" inputmode="numeric" autocomplete="username" />
        <label>메리츠 사번 <span class="sub">— 메리츠화재 코드가 있으면</span></label><input id="mz" inputmode="numeric" autocomplete="off" placeholder="숫자 9자리" /><div class="sub" id="mzHint" style="margin-top:4px"></div></div>
        <label>직급</label><select id="rg"><option value="FC">FC · ASM (설계사)</option><option value="SM">SM (팀장)</option><option value="BM">지점장 (BM)</option><option value="스태프">총무</option><option value="비서">비서</option><option value="교육생">교육생 (위촉 전)</option></select>
        <div id="teamWrap"><label>소속 팀</label><select id="team"><option value="">선택</option>${teamOpts}</select></div>
        <label id="phL">휴대폰 번호</label><input id="ph" inputmode="tel" placeholder="010-0000-0000" />
        <label>비밀번호 (8자 이상)</label><input id="pw" type="password" autocomplete="new-password" />
        <label>비밀번호 확인</label><input id="pw2" type="password" autocomplete="new-password" />
        <button class="btn block" id="go">가입 신청</button>
        <div class="err" id="err"></div>
        <div class="muted" id="rgHint">가입 신청 후 소속 팀 SM이 승인하면 사용할 수 있어요.</div>`}
    </div>
    ${installHint()}`;
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => renderLogin(b.dataset.m));
  if ($('rg')) $('rg').onchange = () => { const g = $('rg').value; $('teamWrap').style.display = (g === 'BM' || g === '스태프' || g === '비서') ? 'none' : '';
    const tr = g === '교육생'; $('empWrap').style.display = tr ? 'none' : ''; $('phL').textContent = tr ? '휴대폰 번호 (로그인 아이디)' : '휴대폰 번호';
    $('rgHint').textContent = g === 'FC' || tr ? `가입 신청 후 소속 팀 SM이 승인하면 사용할 수 있어요.${tr ? ' 사번이 아직 없으니 휴대폰 번호로 로그인해요. 위촉되면 앱에서 FC로 바꿔요.' : ''}` : '가입 신청 후 운영자(서정원)가 승인하면 사용할 수 있어요.'; };
  $('go').onclick = mode === 'login' ? doLogin : doSignup;
  mzHint($('mz'), $('mzHint'));
  ['pw', 'pw2'].forEach(id => { const el = $(id); if (el) el.onkeydown = (e) => { if (e.key === 'Enter') $('go').click(); }; });
}
async function doLogin(){
  const emp = $('emp').value.trim(), pw = $('pw').value;
  if (!emp || !pw) return ($('err').textContent = '사원번호와 비밀번호를 넣어 주세요.');
  $('go').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: empToEmail(emp), password: pw });
  $('go').disabled = false;
  if (error) $('err').textContent = /banned/i.test(error.message) ? '퇴사 처리된 계정이라 앱을 쓸 수 없어요. 지점에 문의해 주세요.' : '사원번호 또는 비밀번호가 맞지 않아요.';
}
async function doSignup(){
  const rg = $('rg').value, tr = rg === '교육생', nm = $('nm').value.trim(), emp = tr ? $('ph').value.replace(/[^0-9]/g, '') : $('emp').value.trim(), mz = tr ? '' : ($('mz')?.value || '').replace(/\s/g, ''), noTeam = rg === 'BM' || rg === '스태프' || rg === '비서', team = noTeam ? null : $('team').value, ph = $('ph').value.trim(), pw = $('pw').value, pw2 = $('pw2').value;
  const err = (m) => ($('err').textContent = m);
  if (tr && !/^01\d{8,9}$/.test(emp)) return err('휴대폰 번호를 넣어 주세요. 교육생은 휴대폰 번호가 로그인 아이디예요.');
  if (!nm || !emp || (!noTeam && !team)) return err(noTeam ? '이름, 사원번호를 넣어 주세요.' : '이름, 사원번호, 소속 팀을 넣어 주세요.');
  if (!/^[0-9A-Za-z]{4,20}$/.test(emp)) return err('사원번호는 숫자·영문 4~20자로 넣어 주세요.');
  if (!/^01\d[- ]?\d{3,4}[- ]?\d{4}$/.test(ph)) return err('휴대폰 번호를 넣어 주세요. 비서·SM이 급할 때 연락해요.');
  if (mz && !/^[0-9A-Za-z-]{4,20}$/.test(mz)) return err('메리츠 사번은 숫자·영문 4~20자로 넣어 주세요.');
  if (pw.length < 8) return err('비밀번호는 8자 이상이어야 해요.');
  if (pw !== pw2) return err('비밀번호 확인이 달라요.');
  $('go').disabled = true;
  const { data, error } = await sb.auth.signUp({ email: empToEmail(emp), password: pw, options: { data: { name: nm } } });
  if (error){ $('go').disabled = false; return err(/registered|exists/i.test(error.message) ? (tr ? '이 휴대폰 번호로 이미 가입돼 있어요. 로그인해 주세요.' : '이미 가입된 사원번호예요. 로그인해 주세요.') : '가입 실패: ' + error.message); }
  S.user = data.user;
  const { error: e2 } = await profileInsert({ id: data.user.id, name: nm, emp_no: emp, meritz_no: mz || null, team_id: team, phone: ph || null, requested_grade: rg });
  $('go').disabled = false;
  if (e2) return err(/duplicate|unique/i.test(e2.message) ? '이미 등록된 사원번호예요. 소속 SM에게 문의하세요.' : '저장 실패: ' + e2.message);
  route();
}
/* 메리츠 사번은 보통 숫자 9자리 — 다르면 안내만 하고 막지는 않음 */
function mzHint(inp, out){ if (!inp || !out) return; const f = () => { const v = inp.value.replace(/\s/g, ''); out.textContent = v && !/^\d{9}$/.test(v) ? '메리츠 사번은 보통 숫자 9자리예요. 한 번 더 확인해 주세요.' : ''; out.style.color = 'var(--warn)'; }; inp.addEventListener('input', f); f(); }
/* 가입 저장 — DB에 메리츠 사번 칸(038)이 아직 없으면 그 칸만 빼고 다시 저장(가입이 막히지 않게) */
async function profileInsert(row){
  const r = await sb.from('profiles').insert(row);
  if (r.error && /meritz_no/.test(r.error.message)){ const { meritz_no, ...rest } = row; return sb.from('profiles').insert(rest); }
  return r;
}
function renderSignupProfile(){ // 계정은 있는데 프로필이 없는 경우(가입 도중 끊김)
  const teamOpts = S.teams.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  $('app').innerHTML = `<header class="top"><div class="brand">POWER BRANCH</div><h1>가입 마무리</h1></header>
    <div class="card"><label>이름</label><input id="nm" /><label>사원번호</label><input id="emp" value="${esc((S.user.email || '').split('@')[0])}" />
    <label>메리츠 사번 <span class="sub">— 있으면</span></label><input id="mz" inputmode="numeric" placeholder="숫자 9자리" /><div class="sub" id="mzHint" style="margin-top:4px"></div>
    <label>소속 팀</label><select id="team"><option value="">선택</option>${teamOpts}</select><label>휴대폰 번호</label><input id="ph" />
    <button class="btn block" id="go">가입 신청</button><div class="err" id="err"></div><button class="btn ghost block" id="out">로그아웃</button></div>`;
  $('out').onclick = () => sb.auth.signOut(); mzHint($('mz'), $('mzHint'));
  $('go').onclick = async () => {
    const { error } = await profileInsert({ id: S.user.id, name: $('nm').value.trim(), emp_no: $('emp').value.trim(), meritz_no: $('mz').value.replace(/\s/g, '') || null, team_id: $('team').value || null, phone: $('ph').value.trim() || null });
    if (error) $('err').textContent = error.message; else route();
  };
}
function renderPending(){
  $('tabbar').classList.add('hidden');
  const team = S.teams.find(t => t.id === S.me.team_id)?.name || '';
  const rejected = !!S.me.left_at;
  if (rejected){ S.leftMsg = '퇴사 또는 반려된 계정이라 앱을 쓸 수 없어요. 소속 SM이나 지점에 문의해 주세요.'; return sb.auth.signOut({ scope: 'local' }).catch(() => renderLogin()); }   // 퇴사·반려: 안내만 보여 주고 이 폰에서 로그아웃 (db/049, 서버는 로그인 자체를 막음)
  $('app').innerHTML = `<header class="top"><div class="brand">POWER BRANCH</div><h1>${rejected ? '사용할 수 없는 계정' : '승인 대기 중'}</h1><div class="who">${esc(S.me.name)}${team ? ' · ' + esc(team) : ''}</div></header>
    <div class="card">${rejected ? '<div class="muted">퇴사 또는 반려된 계정이에요. 소속 SM이나 지점에 문의하세요.</div>'
      : `<div>가입 신청이 접수됐어요. <b>${['FC', '교육생'].includes(S.me.requested_grade || 'FC') ? esc(team) + ' SM' : '운영자(서정원)'}</b>이 승인하면 바로 쓸 수 있어요.${S.me.requested_grade === '교육생' ? ` 다음부터 휴대폰 번호(${esc(S.me.emp_no || '')})로 로그인해요.` : ''}</div><div class="muted" style="margin-top:8px">승인되면 이 화면을 새로고침하세요.</div>
         <button class="btn block" id="re">새로고침</button>`}
      <button class="btn ghost block" id="out">로그아웃</button></div>${rejected ? '' : '<div id="credBox"></div>'}${installHint()}`;
  $('out').onclick = () => sb.auth.signOut();
  if ($('re')) $('re').onclick = route;
  if ($('credBox')) SEC.credBox($('credBox'), { signup: true }).catch(() => {});   // 가입하면서 보험사 전산 로그인 넣기 (승인 전에도)
}

/* 선 아이콘 (이모지 대신) */
const ICONS = {
  home: '<path d="M3 3v18h18"/><path d="M8 17v-4"/><path d="M13 17V8"/><path d="M18 17v-7"/>',
  work: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  tools: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/>',
  rank: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3"/><path d="M7 5H4v2a3 3 0 0 0 3 3"/>',
  manage: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  more: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01"/><path d="M12 12h.01"/><path d="M15.5 12h.01"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  ext: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h4"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  /* 카드 표시 아이콘 (2026-12-05) — 한 가지 색 선 그림. 이모지는 폰마다 모양이 달라서 안 씀 */
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  clip: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M9 12h6"/><path d="M9 16h4"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  car: '<path d="M5 17H3v-5l2.2-5.2A2 2 0 0 1 7 5.6h10a2 2 0 0 1 1.8 1.2L21 12v5h-2"/><path d="M3 12h18"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/><path d="M9.5 17h5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  mega: '<path d="m3 11 18-5v12L3 14z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  todo: '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  swap: '<path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  compass: '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  pct: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  wallet: '<rect x="2" y="5" width="20" height="15" rx="2"/><path d="M2 10h20"/><path d="M16 15h2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-4"/><path d="M13 17V8"/><path d="M18 17v-7"/>',
};
const ic = (n, sz = 18) => `<svg class="ic" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
/* 카드·타일 제목 글자로 아이콘 고르기 — 위에서부터 처음 맞는 것. 제목이 바뀌어도 낱말만 맞으면 그대로 붙음 */
const CARD_IC = [
  [/메리츠/, 'meritz'],   // 메리츠 일은 메리츠 로고 (서정원 2026-12-05)
  [/만나서|상담하기/, 'meet'], [/보험나이|생일/, 'cake'],
  [/꼭 확인|알림|공지/, 'bell'], [/보장/, 'shield'], [/동의서/, 'pen'], [/고지|병력|설계 조언/, 'pulse'], [/청구/, 'clip'], [/예상 보험금|병원서류/, 'coins'],
  [/자동차|다이렉트/, 'car'], [/비서|요청/, 'send'], [/정보전달|문구/, 'mega'], [/리쿠르팅|함께할|위촉/, 'userplus'], [/시뮬|소득/, 'trend'],
  [/전산|콜센터/, 'monitor'], [/자료실|서류/, 'folder'], [/내일/, 'cal'], [/할 일|프로세스/, 'todo'], [/통화|TA|해피콜/, 'phone'],
  [/미납|실효/, 'alert'], [/실손/, 'swap'], [/목표/, 'target'], [/시책|시상|3W/, 'gift'], [/영업방향/, 'compass'], [/이슈/, 'zap'],
  [/수당율|환산율|유지율/, 'pct'], [/급여/, 'wallet'], [/조회|어드바이스/, 'sun'], [/예상 계약|MVP/, 'star'], [/올리기/, 'upload'], [/검색/, 'search'],
  [/랭킹|순위|컨벤션/, 'rank'], [/실적|계약 현황|CANP|이번 달|이번달/, 'chart'], [/팀|사람별|팀원/, 'manage'], [/가망|고객/, 'userplus'],
  [/비밀번호/, 'lock'], [/내 정보/, 'more'], [/의견/, 'chat'], [/계약/, 'doc'],
];
const icFor = (t) => (CARD_IC.find(([r]) => r.test(String(t || ''))) || [])[1] || null;
/* 카드 표시는 이모지로 (서정원 2026-12-05 선택, 선 아이콘 대신). 메리츠 일은 메리츠 로고 */
const CARD_EMOJI = { meet: '☕', cake: '🎂', bell: '🔔', shield: '🛡️', pen: '✍️', pulse: '🩺', clip: '📋', coins: '💰', car: '🚗', send: '📨', mega: '📣', userplus: '🤝', trend: '📈', monitor: '💻', folder: '📁', cal: '📅', todo: '✅', phone: '📞', alert: '⚠️', swap: '🔄', target: '🎯', gift: '🎁', compass: '🧭', zap: '⚡', pct: '💯', wallet: '👛', sun: '☀️', star: '⭐', upload: '📤', search: '🔍', rank: '🏆', chart: '📊', manage: '👥', lock: '🔒', more: '👤', chat: '💬', doc: '📄' };
const icBadge = (n, cls = '') => n === 'meritz' ? `<span class="cic logo${cls ? ' ' + cls : ''}" aria-hidden="true"><img src="logo-meritz.png" alt=""></span>`
  : n && CARD_EMOJI[n] ? `<span class="cic emo${cls ? ' ' + cls : ''}" aria-hidden="true">${CARD_EMOJI[n]}</span>` : '';

/* ---------------- 본 화면 ---------------- */
const isManager = () => S.me && (S.me.is_owner || S.me.grade === 'BM' || S.me.grade === 'SM');
const isBranch = () => S.me && (S.me.is_owner || S.me.grade === 'BM');   // 지점 관리 탭 (운영자·지점장)
const isSec = () => !!(S.me && S.me.is_secretary && S.me.active);   // 비서: 영업 화면 대신 비서 업무 화면
const wide = () => isBranch() || isSec() || isChongmu();   // 지점 전체를 보는 사람 (운영자·지점장·비서)
const canMvp = () => isBranch() || (S.me && S.me.grade === '스태프');   // 랭킹 'MVP 문구' (카톡 공지용)
function tabs(){
  if (isTrainee()) return TR.tabs();   // 교육생(위촉 전): 오늘 할 일만 (trainee.js)
  if (isChongmu()) return [['ws', ic('work', 22), '총무 업무'], ['sperf', ic('rank', 22), '실적'], ['work', ic('doc', 22), '계약관리'], ['office', ic('manage', 22), '지점 현황']];   // 영업조직 실적·현황도 봄   // 총무 워크스테이션 (chongmu.js)
  if (isSec()) return [['sec', ic('work', 22), '비서 업무'], ['sperf', ic('rank', 22), '실적'], ['work', ic('doc', 22), '계약관리'], ['office', ic('manage', 22), '지점 현황']];
  /* 영업 사원 공통 탭 4개 (2026-12-05 서정원 선택): 오늘 · 고객 · 업무 · 실적. 내 정보는 위쪽 버튼으로 */
  const t = [['home', ic('home', 22), '오늘'], ['work', ic('manage', 22), '고객'], ['tools', ic('tools', 22), '업무'], ['rank', ic('rank', 22), '실적']];
  if (isBranch()) t.push(['branch', ic('manage', 22), '지점']);
  else if (S.me && S.me.grade === 'SM') t.push(['team', ic('manage', 22), '우리 팀']);
  if (S.me && S.me.can_sync && !isBranch()) t.push(['canp', ic('calc', 22), '총무']);   // 총무: 해피콜 · 시책·CANP
  return t;
}
const salesUI = () => !isSec() && !isChongmu() && !isTrainee();   // 영업 화면(오늘·고객·업무·실적)을 쓰는 사람 — 비서·총무 빼고 전부
/* 탭 안의 작은 구분 (고객: 계약 고객·가망고객 / 실적: 내 실적·급여·랭킹) */
function tabSeg(){
  if (!salesUI()) return '';
  const L = S.tab === 'work' ? [['custView', 'pol', '계약 고객'], ['custView', 'lead', '가망고객']]
    : S.tab === 'rank' ? [['perfView', 'perf', '내 실적'], ['perfView', 'pay', '급여'], ['perfView', 'rank', '랭킹']] : null;
  if (!L) return '';
  const cur = (k, v) => (S[k] || L.find(x => x[0] === k)[1]) === v;
  return `<div class="home-top tab-seg"><div class="seg seg-pill">${L.map(([k, v, l]) => `<button data-ts="${k}:${v}" class="${cur(k, v) ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-ts]'); if (!b) return;
  const [k, v] = b.dataset.ts.split(':'); S[k] = v; S._wvSeen = S.workView; S._rvSeen = S.rankView; renderShell(); scrollTo(0, 0); });
/* 예전 상태(홈 안의 고객·실적·급여)를 새 탭 자리로 옮김 — 알림 링크(?tab=home&hv=pay)·예전 버튼도 그대로 동작 */
function tabFix(){
  if (!S.me || !salesUI()) return;
  if (S.tab === 'rank' && !S.perfView) S.perfView = 'rank';   // 예전 '랭킹' 탭 링크·주간 발표 알림은 랭킹으로
  if (S.tab === 'home' && ['cust', 'perf', 'pay'].includes(S.homeView)){
    if (S.homeView === 'cust'){ S.tab = 'work'; S.custView = 'lead'; } else { S.tab = 'rank'; S.perfView = S.homeView; }
  }
}
function renderShell(){
  if (isSec() && !['sec', 'sperf', 'work', 'office', 'more'].includes(S.tab)) S.tab = 'sec';
  if (isTrainee() && !['tr', 'trcal', 'more'].includes(S.tab)) S.tab = 'tr';
  const tb = $('tabbar'); tb.classList.remove('hidden'); document.body.classList.remove('ui-w');
  $('tabbarIn').innerHTML = tabs().map(([k, i, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><span class="i">${i}</span>${l}</button>`).join('');
  $('tabbarIn').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { if (b.dataset.tab === 'more' && S.tab !== 'more') S.prevScreen = screenLabel(); const same = S.tab === b.dataset.tab; S.tab = b.dataset.tab; renderShell(); if (!same) scrollTo(0, 0); });
  const team = S.teams.find(t => t.id === S.me.team_id)?.name || '';
  if (typeof MEET !== 'undefined'){ MEET.hit('app'); MEET.hit('tab:' + S.tab); }   // 기능별 사용 현황 (db/058, 횟수만)
  $('app').innerHTML = `<header class="top"><div class="brand">POWER BRANCH</div><h1>${esc(S.me.name)} ${esc(isSec() ? '비서' : isChongmu() ? (S.me.staff_line ? S.me.staff_line + '총무' : '총무') : S.me.grade)}</h1><div class="who">${esc(team)}${S.me.is_owner ? ' · 운영자' : ''}</div><div class="top-acts"><button class="ta-btn ta-fb" id="fbTop" type="button" aria-label="의견 보내기"><span class="ta-ic">${ic('chat', 19)}</span><span class="ta-l">의견</span></button><button class="ta-btn ta-me${S.tab === 'more' ? ' on' : ''}" id="meTop" type="button" aria-label="내 정보"><span class="ta-ic">${ic('more', 19)}</span><span class="ta-l">내 정보</span></button><button class="ta-btn ta-menu" id="menuTop" type="button" aria-label="전체 메뉴 열기"><span class="ta-ic">${ic('menu', 20)}</span><span class="ta-l">메뉴</span></button></div></header><div id="view"></div>`;
  $('fbTop').onclick = () => fbSheet(screenLabel());
  $('menuTop').onclick = openMenu;
  $('meTop').onclick = () => { if (S.tab !== 'more'){ S.prevScreen = screenLabel(); S.tab = 'more'; } renderShell(); scrollTo(0, 0); };
  if (S.me.is_owner || S.me.can_sync || S.me.grade === 'BM') syncWarn();
  document.body.classList.toggle('sec-wide', isSec() || isChongmu() || S.tab === 'sec' || S.tab === 'ws');
  if (isTrainee()) return S.tab === 'more' ? viewMore() : S.tab === 'trcal' ? TR.cal($('view')) : TR.view();   // 교육생: 오늘 할 일 · 내 정보만
  if (isSec()){   // 비서: 영업 탭(홈·업무·랭킹·우리 팀) 대신 비서 탭만
    if (S.tab === 'sec') return SEC.view();
    if (S.tab === 'sperf') return viewRank();   // 실적: 지점 랭킹(개인·팀·신입·3W·MVP 문구)
    if (S.tab === 'office') return viewHub();
  } else if (S.tab === 'sec' && S.me.is_owner) return SEC.view();   // 운영자: 메뉴에서 비서 화면 미리보기
  if (isChongmu() && S.tab === 'sperf') return viewRank();   // 총무: 영업조직 실적(랭킹)
  if (isChongmu() && S.tab === 'office') return viewHub();    // 총무: 지점 현황
  if (isChongmu() && !['more', 'work'].includes(S.tab)){   // 총무: 예전 주소(?tab=canp · ?tab=manage&f=hc)와 뒤로가기(홈)도 워크스테이션으로
    if (S.tab === 'canp') S.wsSec = 'canp'; else if (S.hubSec === 'hc' || S.workView === 'hc') S.wsSec = 'hc';
    S.hubSec = null; S.tab = 'ws'; $('tabbarIn').querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === 'ws'));
  }
  document.body.classList.toggle('ws-on', S.tab === 'ws');
  if (S.tab === 'ws') return canStaff() ? viewWs() : (S.tab = 'home', renderShell());
  if (S.tab === 'canp' && !isBranch() && S.me.can_sync && S.me.grade !== 'SM') return viewHub();   // 총무
  if (['manage', 'canp', 'team', 'branch'].includes(S.tab) && !(S.tab === 'canp' && !isBranch())){   // 예전 주소(?tab=manage)·알림 링크도 새 탭으로
    if (S.tab === 'manage' && !S.hubSec) S.hubSec = 'people';
    if (S.tab === 'canp') S.hubSec = 'canp';
    S.tab = isBranch() ? 'branch' : S.me.grade === 'SM' ? 'team' : 'home';
    if (S.tab !== 'home'){ $('tabbarIn').querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab)); return viewHub(); }
  }
  if (salesUI()){
    // 다른 화면의 버튼이 계약 목록(workView)·랭킹(rankView)을 골라 보내면 그 구분으로
    if (S.workView !== S._wvSeen){ S._wvSeen = S.workView; if (S.tab === 'work') S.custView = 'pol'; }
    if (S.rankView !== S._rvSeen){ S._rvSeen = S.rankView; if (S.tab === 'rank') S.perfView = 'rank'; }
    if (S.tab === 'home') S.homeView = 'today';
    if (S.tab === 'work' && S.custView === 'lead'){ S.homeView = 'cust'; return viewHome(); }
    if (S.tab === 'rank' && S.perfView !== 'rank'){ S.homeView = S.perfView === 'pay' ? 'pay' : 'perf'; return viewHome(); }
  }
  ({ home: viewHome, work: viewWork, tools: viewTools, rank: viewRank, canp: viewCanp, more: viewMore }[S.tab] || viewHome)();
}

/* 화면 안에서 버튼을 눌러 같은 화면을 다시 그릴 때, 잠깐 '불러오는 중'으로 짧아지면서 맨 위로 튀지 않게 높이를 붙잡아 둠 */
(function(){
  let mo = null, tm = null;
  const release = (v) => { if (mo){ mo.disconnect(); mo = null; } clearTimeout(tm); if (v) v.style.minHeight = ''; };
  document.addEventListener('click', (e) => {
    const v = $('view'); if (!v || !e.target.closest || !v.contains(e.target) || !e.target.closest('button,[data-wv],[data-hv],[data-p],[data-v]')) return;
    release(v); v.style.minHeight = v.offsetHeight + 'px';
    let quiet; const done = () => { clearTimeout(quiet); quiet = setTimeout(() => { if (!v.querySelector('.empty.loading')) release(v); else done(); }, 150); };
    mo = new MutationObserver(done); mo.observe(v, { childList: true, subtree: true }); done();
    tm = setTimeout(() => release(v), 4000);
  }, true);
})();

/* 상단 '메뉴' — 탭별 목차를 한눈에 보고 바로 들어가기. 항목: [이름, 바꿀 화면 상태, 값, 찾아갈 곳] */
function menuItems(){
  const T = (tab, label, items) => ({ tab, label, items });
  const hv = (l, v, a) => [l, 'homeView', v, a], wv = (l, v, a) => [l, 'workView', v, a], rv = (l, v) => [l, 'rankView', v];
  const secT = T('sec', '비서 업무', [['업무 캘린더', 'secView', 'cal'], ['요청함', 'secView', 'req'], ['카드납', 'secView', 'card'], ['위촉', 'secView', 'appt'], ['시험·동의서', 'secView', 'exam'], ['1등 사진판', 'secView', 'photo']]);
  const workT = T('work', '계약관리', [wv('할 일 (프로세스)', 'todo'), wv('해피콜', 'hc'), wv('최근 계약', 'all'), wv('미납·실효예정', 'unpaid'), wv('실효', 'lapsed'), wv('실손 5세대', 'silson'), wv('전체 계약', 'every'), ['계약 검색', null, null, '#wkQ']]);
  if (isTrainee()) return [T('tr', '오늘 할 일', [['오늘 할 일', null, null], ['FC 전환 신청', null, null, '#trConv']]), T('trcal', '교육 일정', [['교육 일정 달력', null, null]]), T('more', '내 정보', [['내 정보', null, null]])];
  if (isSec()) return [secT, T('sperf', '실적', [rv('개인 랭킹', 'fc'), rv('SM(팀)', 'sm'), rv('신입', 'rookie'), rv('3W', 'w3'), rv('MVP 문구', 'mvp')]), workT,
    T('office', '지점 현황', hubSecs().map(([k, l]) => [l, 'hubSec', k])), T('more', '내 정보', [['내 정보', null, null], ['설정 안내', null, null, '#setupCard']])];
  const cv = (l, v, a) => [l, { custView: 'pol', workView: v }, null, a], pv = (l, v, a) => [l, { perfView: v }, null, a], rk = (l, v) => [l, { perfView: 'rank', rankView: v }];
  const out = [
    T('home', '오늘', [['오늘 할 일', null, null, '#todayTasks'], ['내일 할 일 · 마무리', null, null, '#tmrTasks'], ['영업방향 · 보험 이슈', null, null, '#todayMore']]),
    T('work', '고객', [['가망고객', { custView: 'lead' }], cv('할 일 (프로세스)', 'todo'), cv('해피콜', 'hc'), cv('최근 계약', 'all'), cv('미납·실효예정', 'unpaid'), cv('실효', 'lapsed'), cv('실손 5세대', 'silson'), cv('전체 계약', 'every'), cv('계약 검색', S.workView || 'todo', '#wkQ')]),
    T('tools', '업무', toolList().map(t => [t[1], null, null, '#' + t[3]])),
    T('rank', '실적', [pv('내 실적', 'perf'), pv('그달 계약 현황', 'perf', '#monthPols'), pv('급여', 'pay'), rk('개인 랭킹', 'fc'), rk('SM(팀)', 'sm'), rk('신입', 'rookie'), rk('3W', 'w3'), ...(canMvp() ? [rk('MVP 문구', 'mvp')] : [])]),
  ];
  if (isChongmu()) return [T('ws', '총무 업무', WS_SECS.map(([k, l]) => [l, 'wsSec', k])), T('sperf', '실적', [rv('개인 랭킹', 'fc'), rv('SM(팀)', 'sm'), rv('신입', 'rookie'), rv('3W', 'w3')]), workT, T('office', '지점 현황', hubSecs().map(([k, l]) => [l, 'hubSec', k])), T('more', '내 정보', [['내 정보', null, null], ['설정 안내', null, null, '#setupCard']])];
  const hubTab = isBranch() ? 'branch' : S.me.grade === 'SM' ? 'team' : (S.me.can_sync ? 'canp' : null);
  if (hubTab) out.push(T(hubTab, { branch: '지점', team: '우리 팀', canp: '총무' }[hubTab], hubSecs().map(([k, l]) => [l, 'hubSec', k])));
  if (S.me.is_owner) out.push(secT);   // 운영자: 비서 화면 미리보기
  out.push(T('more', '내 정보', [['내 정보', null, null], ['설정 안내', null, null, '#setupCard']]));
  return out;
}
/* 즐겨찾기 — 각자 고른 메뉴가 전체 메뉴 맨 위에. 이 폰에 사람별로 기억 (키: 탭|이름) */
const favKey = () => 'pf_favs_' + (S.me?.id || '');
function favGet(G){
  const ok = new Set(G.flatMap(g => g.items.map(it => g.tab + '|' + it[0])));
  let a; try { a = JSON.parse(lsGet(favKey()) || '[]'); } catch (_) { a = []; }
  const old = { 'tools|예상 보험금': 'tools|보험금 청구서', 'tools|보험사 자료실': 'tools|보험사 전산' };   // 합친 도구는 새 이름으로
  return [...new Set((Array.isArray(a) ? a : []).map(k => old[k] || k))].filter(k => ok.has(k));
}
const favSet = (a) => lsSet(favKey(), JSON.stringify(a));
function favFind(G, k){ const i = k.indexOf('|'), g = G.find(x => x.tab === k.slice(0, i)); const it = g && g.items.find(x => x[0] === k.slice(i + 1)); return it ? { g, it } : null; }
const swipeOn = () => lsGet('pf_swipe_menu') !== '0';
/* 위젯형 숫자 카드는 2026-12-05부터 '오늘' 탭 기본 화면 (예전 켜고 끄기 버튼 없앰) */
const uiW = () => true;
function menuGo(g, it){
  if (it[1] && typeof it[1] === 'object') Object.assign(S, it[1]); else if (it[1]) S[it[1]] = it[2];
  if (g.tab === 'work') S._wvSeen = S.workView;
  if (g.tab === 'rank') S._rvSeen = S.rankView;
  if (g.tab === 'tools') S.toolSel = toolBySel(it[3]);
  if (g.tab === 'more' && S.tab !== 'more') S.prevScreen = screenLabel();
  S.tab = g.tab; renderShell(); scrollTo(0, 0);
  if (it[3]){ const t0 = Date.now(); const seek = () => { const el = document.querySelector(it[3]);
    if (el && (el.offsetHeight || el.tagName === 'INPUT')){ const c = el.closest('.card') || el; scrollTo({ top: c.getBoundingClientRect().top + scrollY - 10, behavior: 'smooth' }); if (el.tagName === 'INPUT') setTimeout(() => el.focus({ preventScroll: true }), 300); }
    else if (Date.now() - t0 < 5000) setTimeout(seek, 120); }; setTimeout(seek, 60); }
}
/* 전체 메뉴 묶음 머리표 아이콘 (아래 탭과 같은 그림) */
const MENU_IC = { home: 'home', work: 'work', tools: 'tools', rank: 'rank', branch: 'manage', team: 'manage', canp: 'calc', sec: 'work', ws: 'work', sperf: 'rank', office: 'manage', more: 'more' };
/* opt.drag: 손가락으로 밀어서 여는 중 — 패널 위치를 손가락이 정함 */
function openMenu(opt = {}){
  if ($('menuWrap')) return null;
  const G = menuItems();
  let edit = !!opt.edit;
  const isOn = (g, it) => g.tab === S.tab && it[1] && !it[3] && (typeof it[1] === 'object' ? Object.entries(it[1]).every(([k, v]) => (S[k] || { custView: 'pol', perfView: 'perf' }[k]) === v) : S[it[1]] === it[2]);
  const d = document.createElement('div'); d.id = 'menuWrap'; d.className = 'menu-wrap';
  d.innerHTML = '<nav class="menu-panel" role="dialog" aria-label="전체 메뉴"></nav>';
  const P = d.firstChild;
  const q = (id) => P.querySelector('#' + id);
  const draw = () => {
    const F = favGet(G), fs = new Set(F);
    const favRows = F.map((k, n) => { const f = favFind(G, k); return edit
      ? `<div class="menu-it fav-ed"><span>${esc(f.it[0])}<small>${esc(f.g.label)}</small></span><span class="fav-acts">${n ? `<button class="fav-b" data-up="${n}">위로</button>` : ''}<button class="fav-b out" data-rm="${esc(k)}">빼기</button></span></div>`
      : `<button class="menu-it" data-fk="${esc(k)}">${esc(f.it[0])}<small>${esc(f.g.label)}</small></button>`; }).join('');
    P.innerHTML = `<div class="menu-top"><b>전체 메뉴</b><button class="btn small ghost" id="menuX">닫기</button></div>
      <div class="menu-sec menu-fav"><div class="menu-h row-b"><span>즐겨찾기</span><button class="fav-edit" id="favEd">${edit ? '완료' : '편집'}</button></div>
        ${favRows || `<div class="fav-empty">${edit ? '아래 메뉴 옆 <b>담기</b>를 누르면 여기에 모여요.' : '자주 쓰는 메뉴를 골라 두면 여기 맨 위에 떠요.'}${edit ? '' : '<button class="btn small" id="favStart">즐겨찾기 고르기</button>'}</div>`}</div>
      ${edit ? '<div class="fav-guide">담을 메뉴를 고르세요. 고른 순서대로 위에 쌓이고, 위로 버튼으로 순서를 바꿀 수 있어요.</div>' : ''}
      ${G.map(g => `<div class="menu-sec"><div class="menu-h grp${g.tab === S.tab ? ' cur' : ''}"><span class="mh-ic">${ic(MENU_IC[g.tab] || 'doc', 15)}</span>${esc(g.label)}${g.tab === S.tab ? '<small>지금 보는 탭</small>' : ''}</div><div class="${edit ? '' : 'menu-grid'}">${g.items.map((it, i) => { const k = g.tab + '|' + it[0];
        return edit ? `<div class="menu-it fav-ed${fs.has(k) ? ' in' : ''}"><span>${esc(it[0])}</span><button class="fav-b${fs.has(k) ? ' done' : ''}" data-tg="${esc(k)}">${fs.has(k) ? '담김' : '담기'}</button></div>`
          : `<button class="menu-it${isOn(g, it) ? ' on' : ''}" data-mt="${g.tab}" data-mi="${i}">${esc(it[0])}</button>`; }).join('')}</div></div>`).join('')}
      <div class="menu-sw"><span>화면을 오른쪽으로 밀어서 메뉴 열기</span><button class="fav-b${swipeOn() ? ' done' : ''}" id="swTg">${swipeOn() ? '켜짐' : '꺼짐'}</button></div>
      <div class="menu-copy">© 2026 서정원. All rights reserved.</div>`;
    q('menuX').onclick = () => close();
    q('favEd').onclick = () => { edit = !edit; draw(); };
    if (q('favStart')) q('favStart').onclick = () => { edit = true; draw(); };
    q('swTg').onclick = () => { lsSet('pf_swipe_menu', swipeOn() ? '0' : '1'); draw(); };
    P.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { const F = favGet(G), k = b.dataset.tg; favSet(F.includes(k) ? F.filter(x => x !== k) : [...F, k]); draw(); });
    P.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { favSet(favGet(G).filter(x => x !== b.dataset.rm)); draw(); });
    P.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const F = favGet(G), n = +b.dataset.up; [F[n - 1], F[n]] = [F[n], F[n - 1]]; favSet(F); draw(); });
    P.querySelectorAll('[data-fk]').forEach(b => b.onclick = () => { const f = favFind(G, b.dataset.fk); close(); if (f) menuGo(f.g, f.it); });
    P.querySelectorAll('[data-mt]').forEach(b => b.onclick = () => { const g = G.find(x => x.tab === b.dataset.mt); close(); menuGo(g, g.items[+b.dataset.mi]); });
  };
  draw();
  document.body.appendChild(d); document.documentElement.style.overflow = 'hidden';
  const W = () => P.offsetWidth || 300;
  const set = (x) => { const p = Math.max(0, Math.min(1, x / W())); P.style.transform = `translateX(${(p - 1) * 100}%)`; d.style.background = `rgba(10,18,40,${(.45 * p).toFixed(3)})`; };
  const settle = (open) => { d.classList.remove('drag'); P.style.transform = ''; d.style.background = ''; d.classList.toggle('open', open); if (!open){ document.documentElement.style.overflow = ''; setTimeout(() => d.remove(), 200); } };
  const close = () => settle(false);
  if (opt.drag){ d.classList.add('drag'); set(0); } else requestAnimationFrame(() => d.classList.add('open'));
  d.onclick = (e) => { if (e.target === d) close(); };
  // 열린 메뉴를 왼쪽으로 밀어서 닫기
  let cs = null;
  d.addEventListener('touchstart', (e) => { const t = e.touches[0]; cs = e.touches.length === 1 && d.classList.contains('open') ? { x: t.clientX, y: t.clientY, t: Date.now(), go: false } : null; }, { passive: true });
  d.addEventListener('touchmove', (e) => { if (!cs) return; const t = e.touches[0], dx = t.clientX - cs.x, dy = t.clientY - cs.y;
    if (!cs.go){ if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)){ cs = null; return; } if (dx < -12 && -dx > Math.abs(dy) * 1.4){ cs.go = true; d.classList.add('drag'); } else return; }
    e.preventDefault(); set(W() + dx + 12); }, { passive: false });
  d.addEventListener('touchend', (e) => { if (!cs || !cs.go){ cs = null; return; } const dx = e.changedTouches[0].clientX - cs.x, v = dx / Math.max(1, Date.now() - cs.t); cs = null;
    settle(!(dx < -W() * .3 || v < -.5)); });
  return { set, end: (dx, v) => settle(dx > W() * .3 || v > .5), close };
}
/* 갤럭시 사이드바처럼 화면을 오른쪽으로 밀면 메뉴가 손을 따라 열림.
   맨 왼쪽 끝에서 밀어도 열림 (2026-12-04 서정원 요청). 갤럭시 제스처 내비게이션이면 맨 끝 몇 mm는 폰이 '뒤로가기'로 먼저 가져가니, 살짝 안쪽부터 밀면 확실함.
   본문은 touch-action:pan-y라 옆으로 미는 동작을 브라우저가 가로채지 않음(가로 스크롤 표는 그대로 넘어감).
   서명 칸·입력칸·옆으로 넘기는 표·열린 창 위에서는 안 열림 */
(function(){
  const EDGE = 0, SLOP = 12;
  let st = null, ctl = null;
  const blocked = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement){
    if (n.matches && n.matches('input,textarea,select,canvas,[contenteditable="true"],.no-swipe')) return true;
    if (n.scrollWidth > n.clientWidth + 2){ const ox = getComputedStyle(n).overflowX; if (ox === 'auto' || ox === 'scroll') return true; } } return false; };
  const overlay = () => document.querySelector('#menuWrap,.mzc-sheet,.nt-wrap,.pdf-ready,[role="dialog"]');
  document.addEventListener('touchstart', (e) => { st = null; ctl = null;
    const tb = $('tabbar'); if (e.touches.length !== 1 || !S.me || !swipeOn() || !tb || tb.classList.contains('hidden') || overlay()) return;
    const t = e.touches[0]; if (t.clientX < EDGE || t.clientX > innerWidth * .7 || blocked(e.target)) return;
    if ((getSelection()?.toString() || '').length) return;
    st = { x: t.clientX, y: t.clientY, t: Date.now() }; }, { passive: true });
  document.addEventListener('touchmove', (e) => { if (!st) return; const t = e.touches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (!ctl){ if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)){ st = null; return; } if (dx < -10){ st = null; return; }
      if (dx > SLOP && dx > Math.abs(dy) * 1.6){ ctl = openMenu({ drag: true }); if (!ctl){ st = null; return; } } else return; }
    e.preventDefault(); ctl.set(dx - SLOP); }, { passive: false });
  const end = (e) => { if (!st) return; const c = ctl; st && c && c.end(e.changedTouches[0].clientX - st.x - SLOP, (e.changedTouches[0].clientX - st.x) / Math.max(1, Date.now() - st.t)); st = null; ctl = null; };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', () => { if (ctl) ctl.close(); st = null; ctl = null; }, { passive: true });
})();

/* 긴 카드 접기·펼치기 — 제목이 있는 카드에 '접기' 버튼. 접은 상태는 이 폰에 기억 */
const FOLD_KEY = 'pf_folds';
const foldGet = () => { try { return JSON.parse(lsGet(FOLD_KEY) || '{}'); } catch (_) { return {}; } };
function foldKeyOf(card){ const h = card.querySelector(':scope > .card-h h2, :scope > h2'); if (!h) return null; const n0 = [...h.childNodes].find(x => !(x.classList && x.classList.contains('cic'))); const t = (n0?.textContent || h.textContent).replace(/[\d,.%·()/\-–:]+/g, '').replace(/\s+/g, ' ').trim(); return t ? S.tab + '|' + t : null; }
/* 카드 제목 앞에 작은 아이콘 — 제목 글자로 골라 자동으로 붙임 (맞는 낱말이 없으면 안 붙임) */
function enhanceIcons(root){
  root.querySelectorAll('.card > .card-h > h2:not([data-ic]), .card > h2:not([data-ic])').forEach(h => {
    h.dataset.ic = '1'; if (h.querySelector('.cic')) return;
    const n0 = [...h.childNodes].find(x => x.nodeType === 3 && x.textContent.trim()) || h;
    const n = icFor(n0.textContent); if (!n) return;
    h.insertAdjacentHTML('afterbegin', icBadge(n)); h.classList.add('has-ic');
  });
}
function enhanceFolds(root){
  const F = foldGet();
  root.querySelectorAll('.card').forEach(card => {
    if (card.dataset.fold || card.dataset.nofold != null) return;
    const head = card.querySelector(':scope > .card-h') || card.querySelector(':scope > h2'); if (!head) return;
    const key = foldKeyOf(card); if (!key) return;
    const folded = !!F[key];
    if (!folded && card.offsetHeight < 280) return;   // 짧은 카드는 그대로
    card.dataset.fold = '1';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'fold-btn'; foldBtnSet(b, !folded);
    if (head.classList.contains('card-h')) head.appendChild(b); else { card.classList.add('fold-abs'); card.appendChild(b); }
    if (folded) card.classList.add('folded');
    b.onclick = (e) => { e.stopPropagation(); const on = !card.classList.contains('folded'); card.classList.toggle('folded', on); foldBtnSet(b, !on);
      const f = foldGet(); if (on) f[key] = 1; else delete f[key]; lsSet(FOLD_KEY, JSON.stringify(f)); };
  });
  // 접었다 펼 수 있는 칸(details)도 마지막에 둔 대로 (다른 메뉴 다녀오거나 새로고침해도 그대로)
  root.querySelectorAll('details:not(.add):not(.exp-item):not([data-fk])').forEach(d => {
    const key = detKeyOf(d); if (!key) return; d.dataset.fk = key;
    if (key in F && !!F[key] !== d.open) d.open = !!F[key];
  });
}
/* 접기·펼치기 버튼 모양 한 가지: 글자 + 화살표 (open = 지금 펼쳐져 있음) */
const foldBtnHtml = (open) => `${open ? '접기' : '펼치기'}<i class="chev"></i>`;
function foldBtnSet(b, open){ b.innerHTML = foldBtnHtml(open); b.classList.toggle('open', open); b.setAttribute('aria-expanded', open ? 'true' : 'false'); }
/* details 기억 키: 화면(탭)|d|id·data-bjfold·제목 글자(숫자 뺌). 값 1 = 펼침, 0 = 접음 */
function detKeyOf(d){
  if (d.dataset.fk) return d.dataset.fk;
  const sm = d.querySelector(':scope > summary'); if (!sm) return null;
  const id = d.dataset.bjfold ? 'bj:' + d.dataset.bjfold : d.id ? '#' + d.id : (sm.childNodes[0]?.textContent || sm.textContent).replace(/[\d,.%·()/\-–:]+/g, '').replace(/\s+/g, ' ').trim();
  return id ? S.tab + '|d|' + id : null;
}
document.addEventListener('click', (e) => {   // 사람이 직접 누른 것만 기억 (앱이 스스로 여닫는 건 기억 안 함)
  const sm = e.target.closest && e.target.closest('summary'); if (!sm) return;
  const d = sm.parentElement; if (!d || d.tagName !== 'DETAILS' || d.matches('.add,.exp-item')) return;
  setTimeout(() => { const key = detKeyOf(d); if (!key) return; const f = foldGet(); f[key] = d.open ? 1 : 0; lsSet(FOLD_KEY, JSON.stringify(f)); }, 0);
});
(function(){
  let pend = false;
  new MutationObserver(() => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; const v = $('view'); if (v){ enhanceIcons(v); enhanceFolds(v); } }); })
    .observe(document.getElementById('app'), { childList: true, subtree: true });
})();

/* 동기화가 멈추면 총무·지점장·운영자에게 경고 (에즈는 매일 인증번호가 필요해서 완전 자동이 안 됨) */
async function syncWarn(){
  const { data } = await sb.rpc('last_sync'); const now = new Date();
  const t = data ? new Date(data) : null; const h = t ? (now - t) / 36e5 : 1e9;
  const dow = now.getDay(); const lim = dow === 1 ? 72 : dow === 0 ? 48 : 30;   // 주말은 봐 줌
  if (h < lim) return;
  const box = document.createElement('div'); box.className = 'card warn';
  box.innerHTML = `<div class="row-b"><b style="color:var(--bad)">에즈 동기화가 ${t ? Math.floor(h / 24) + '일' : '한 번도'} 안 됐어요</b><span class="sub">${t ? '마지막 ' + t.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</span></div>
    <div class="foot" style="margin-top:6px">총무 PC를 켜면 뜨는 '에즈 연결' 창에 인증번호를 넣어 주세요. 창이 안 뜨면 바탕화면 파워지점동기화 폴더의 <b>2_동기화하기</b>를 실행하면 돼요. 실적·급여·미납 목록이 이 시점에 멈춰 있어요.</div>`;
  const app = $('app'); const hdr = app.querySelector('header.top'); if (hdr) hdr.after(box);
}

async function perf(range){
  const { data, error } = await sb.rpc('perf', { p_from: range.from, p_to: range.to });
  if (error){ toast('불러오기 실패: ' + error.message); return []; }
  return (data || []).filter(x => x.grade !== '교육생');   // 위촉 전 교육생은 실적·랭킹에서 뺌
}

/* 내 업적 */
/* 다른 사람 화면 보기 (SM: 우리 팀 / 지점장·운영자: 전체) — 보기만, 저장 안 됨 */
const who = () => S.subj || S.me;
const mine = () => !S.subj || S.subj.id === S.me.id;
const canPeek = () => S.me && (S.me.is_owner || S.me.grade === 'BM' || S.me.grade === 'SM' || isSec());
async function loadPeople(){
  if (S.people && Date.now() - (S.peopleAt || 0) < 60000) return S.people;   // 새로 가입·승인된 사람도 1분 안에 목록에 뜨게
  S.peopleAt = Date.now();
  const { data } = await sb.from('profiles').select('id,name,grade,team_id,active,asm_id').eq('active', true).order('name');
  const all = (data || []).filter(x => !['스태프'].includes(x.grade));
  S.people = wide() ? all : all.filter(x => x.team_id && x.team_id === S.me.team_id);
  return S.people;
}
async function subjBar(rerender){
  if (!canPeek()) return '';
  const people = await loadPeople(); if (!S.teams?.length) await loadTeams();
  const tn = (id) => S.teams.find(t => t.id === id)?.name || '팀 없음';
  const groups = {}; people.filter(x => x.id !== S.me.id).forEach(x => (groups[tn(x.team_id)] = groups[tn(x.team_id)] || []).push(x));
  const opts = `<option value="">${isSec() ? '지점 전체' : `나 (${esc(S.me.name)})`}</option>` + Object.keys(groups).sort().map(g => `<optgroup label="${esc(g)}">${groups[g].map(x => `<option value="${x.id}" ${S.subj?.id === x.id ? 'selected' : ''}>${esc(x.name)} ${esc(x.grade)}</option>`).join('')}</optgroup>`).join('');
  // 화면이 두 번 그려지면서 선택칸이 새로 만들어져도 동작하게 — 문서 전체에서 한 번만 받음
  S.subjPeople = people; S.subjRerender = rerender;
  if (!S.subjBound){ S.subjBound = true;
    document.addEventListener('change', (e) => { if (e.target && e.target.id === 'subjSel'){ S.subj = (S.subjPeople || []).find(x => x.id === e.target.value) || null; S.salLoaded = false; S.subjRerender && S.subjRerender(); } });
    document.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('#subjBack')){ S.subj = null; S.salLoaded = false; S.subjRerender && S.subjRerender(); } }); }
  return `<div class="subj-bar${mine() ? '' : ' on'}"><span>${mine() ? '누구 화면' : ''}</span><select id="subjSel">${opts}</select>${mine() ? '' : `<button class="btn small ghost" id="subjBack">내 화면</button>`}</div>
    ${mine() ? '' : `<div class="exp-note" style="margin:-4px 0 12px">${esc(S.subj.name)} ${esc(S.subj.grade)}님 화면을 보고 있어요 · 보기만 돼요</div>`}`;
}

/* 내 업적 카드마다 ◀ ▶ 로 기간 이동 (off = 0 이번, -1 지난…) */
function periodAt(kind, off){
  const now = new Date(), Y = now.getFullYear();
  if (kind === 'week'){ const s = addD(weekStart(now), 7 * off); return { from: iso(s), to: iso(addD(s, 6)), label: weekLabel(s), kind }; }
  if (kind === 'month'){ const m = new Date(Y, now.getMonth() + off, 1), e = new Date(m.getFullYear(), m.getMonth() + 1, 0);
    return { from: iso(m), to: iso(e), label: `${m.getFullYear() !== Y ? m.getFullYear() + '년 ' : ''}${m.getMonth() + 1}월`, kind }; }
  if (kind === 'conv'){ const s = new Date(Y, Math.floor(now.getMonth() / 2) * 2 + 2 * off, 1), e = new Date(s.getFullYear(), s.getMonth() + 2, 0);
    return { from: iso(s), to: iso(e), label: `${s.getFullYear() !== Y ? s.getFullYear() + '년 ' : ''}${s.getMonth() + 1}·${s.getMonth() + 2}월 컨벤션`, kind }; }
  if (kind === 'year'){ return { from: `${Y + off}-01-01`, to: `${Y + off}-12-31`, label: `${Y + off}년`, kind }; }
  return periodRange(kind);
}
function pnav(kind, extra = ''){
  const o = (S.off || {})[kind] || 0;
  return `<span style="display:flex;gap:4px;align-items:center"><button class="icon-btn" data-pn="${kind}" data-d="-1" aria-label="이전">◀</button>${extra}<button class="icon-btn" data-pn="${kind}" data-d="1" aria-label="다음" ${o >= 0 ? 'disabled style="opacity:.3"' : ''}>▶</button>${o ? `<button class="btn small ghost" data-pr="${kind}" style="padding:2px 8px">지금</button>` : ''}</span>`;
}
/* 컨벤션 연간 달성 횟수 (1·2 / 3·4 / … / 11·12월, 최대 6회) — 3회 Challenge · 4회 Bronze · 5회 Silver · 6회 Gold */
const CONV_TIERS = [[6, 'GOLD', '#c9a227'], [5, 'SILVER', '#8a94a6'], [4, 'BRONZE', '#b0703c'], [3, 'CHALLENGE', '#2f6fde']];
async function renderConvYear(year){
  const box = $('convYear'); if (!box) return;
  const CONV_CANP = 15500000, CONV_CMIP = 3500000, today = iso(new Date());
  const ps = [0, 2, 4, 6, 8, 10].map(m0 => ({ from: iso(new Date(year, m0, 1)), to: iso(new Date(year, m0 + 2, 0)), label: `${m0 + 1}·${m0 + 2}` }));
  const res = await Promise.all(ps.map(async p => {
    if (p.from > today) return { ...p, st: 'future' };
    const rows = await perf(p); const r = rows.find(x => x.member_id === who().id) || { cmip: 0, canp: 0 };
    const ex = S.withExp ? expSum(p.from, p.to) : { cmip: 0, canp: 0 };
    const cmip = Number(r.cmip) + ex.cmip, canp = Number(r.canp) + ex.canp;
    const ok = canp >= CONV_CANP;   // 컨벤션은 CANP만 달성하면 인정
    return { ...p, cmip, canp, st: ok ? 'ok' : p.to < today ? 'miss' : 'now' };
  }));
  if (!$('convYear')) return;
  const n = res.filter(r => r.st === 'ok').length, left = res.filter(r => r.st === 'now' || r.st === 'future').length;
  const tier = CONV_TIERS.find(([k]) => n >= k);
  const next = CONV_TIERS.slice().reverse().find(([k]) => n < k);
  const reach = next && n + left >= next[0];
  const dot = (r) => { const c = r.st === 'ok' ? 'background:var(--ok,#1a9e5c);color:#fff' : r.st === 'miss' ? 'background:#eef0f4;color:#9aa3b2' : r.st === 'now' ? 'border:2px solid var(--brand,#1f3a8a);color:var(--brand,#1f3a8a)' : 'border:1px dashed #c7ccd6;color:#9aa3b2';
    return `<div title="${r.label}월 ${r.st === 'ok' ? '달성' : r.st === 'miss' ? '미달성' : r.st === 'now' ? '진행 중' : '예정'}" style="flex:1;text-align:center;padding:6px 0;border-radius:8px;font-size:11px;font-weight:700;${c}">${r.label}월<div style="font-size:10px;font-weight:500">${r.st === 'ok' ? '달성' : r.st === 'miss' ? '미달' : r.st === 'now' ? '진행 중' : '-'}</div></div>`; };
  box.innerHTML = `<div class="row-b"><span><b>${year}년 컨벤션 ${n}/6회 달성</b></span>${tier ? `<span class="tag" style="background:${tier[2]};color:#fff;border:none">${tier[1]}</span>` : '<span class="tag t-sub">등급 없음</span>'}</div>
    <div style="display:flex;gap:4px;margin-top:8px">${res.map(dot).join('')}</div>
    <div class="foot">${next ? (reach ? `${next[0]}회 달성하면 <b>${next[1]}</b> — ${next[0] - n}회 더 남았어요 (남은 기회 ${left}회)` : `올해 남은 기회로는 ${next[1]}(${next[0]}회)까지 어려워요`) : '최고 등급 GOLD 달성!'} · 3회 CHALLENGE · 4회 BRONZE · 5회 SILVER · 6회 GOLD</div>`;
}
async function viewHome(){
  S.homeView = S.homeView || 'today';
  if (salesUI()){   // 홈 안의 구분은 탭으로 나뉨: 오늘(오늘) · 고객(가망고객) · 실적(내 실적·급여)
    const want = S.homeView === 'cust' ? 'work' : ['perf', 'pay'].includes(S.homeView) ? 'rank' : 'home';
    if (want !== S.tab){ S.tab = want; if (want === 'work') S.custView = 'lead'; if (want === 'rank') S.perfView = S.homeView; renderShell(); scrollTo(0, 0); return; }
  }
  const top = () => `${tabSeg()}${['perf', 'pay'].includes(S.homeView) ? `<div class="home-top"><label class="switch-row"><span>예상 계약 포함</span><input type="checkbox" id="expSw" ${S.withExp ? 'checked' : ''} /><i></i></label></div>` : ''}`;
  const bindTop = () => {
    document.querySelectorAll('[data-hv]').forEach(b => b.onclick = () => { S.homeView = b.dataset.hv; viewHome(); });
    const sw = $('expSw'); if (sw) sw.onchange = () => { S.withExp = sw.checked; SAL.useExpected(S.withExp); viewHome(); };
  };
  const sbar = await subjBar(viewHome);
  const own = !S.subj || S.subj.id === S.me.id;
  const top0 = top; const ackOn = own && S.homeView === 'today';   // 꼭 확인은 오늘 탭에만
  const topF = () => sbar + (ackOn ? '<div id="ackTop"></div>' : '') + top0();
  if (ackOn) setTimeout(() => renderAckTop().catch(() => {}), 0);   // 꼭 확인해 주세요 (db/048)
  if (S.homeView === 'pay'){ $('view').innerHTML = topF() + '<div id="payView"></div>'; bindTop(); return viewSalary(); }
  if (S.homeView === 'cust'){ $('view').innerHTML = topF() + '<div id="leadView"><div class="card"><div class="empty loading">불러오는 중…</div></div></div>'; bindTop(); return viewLeads(); }
  if (S.homeView === 'today'){ $('view').innerHTML = topF() + '<div id="todayView"><div class="card"><div class="empty loading">불러오는 중…</div></div></div>'; bindTop(); return viewToday(); }
  const v = $('view');
  v.innerHTML = topF() + `<div class="card"><div class="empty loading">불러오는 중…</div></div>`; bindTop();
  const O = S.off = S.off || { week: 0, month: 0, conv: 0, year: 0, q: 0 };
  const ranges = [periodAt('week', O.week), periodAt('month', O.month), periodAt('conv', O.conv), periodAt('year', O.year)];
  const selYM = ranges[1].from.slice(0, 7);
  const seasonP = seasonHtml().catch(() => '');   // 시즌 시상도 같이 불러옴(예전엔 다 받은 뒤 따로)
  const [rows, w3, ret, ls] = await Promise.all([
    Promise.all(ranges.map(perf)),
    sb.rpc('three_w', { p_member: who().id }).then(r => (r.data || [])[0] || { streak: 0, best: 0, this_week: 0 }),
    sb.rpc('retention', { p_member: who().id }).then(r => (r.data || [])[0] || { policies: 0, raised: 0, kept: 0, rate: null }),
    sb.rpc('last_sync').then(r => r.data),
    loadSalary(),
  ]);
  const real = rows.map(r => r.find(x => x.member_id === who().id) || { cnt: 0, cmip: 0, canp: 0 });
  const ex = ranges.map(rg => S.withExp ? expSum(rg.from, rg.to) : { cnt: 0, cmip: 0, canp: 0 });
  const mine = real.map((r, i) => ({ cnt: Number(r.cnt) + ex[i].cnt, cmip: Number(r.cmip) + ex[i].cmip, canp: Number(r.canp) + ex[i].canp }));
  const exNote = (i) => S.withExp && ex[i].cnt ? `<div class="exp-note">예상 ${ex[i].cnt}건 · CANP ${won(ex[i].canp)} 포함</div>` : '';
  const rankOf = (r) => { const sorted = [...r].filter(x => x.grade !== 'BM').sort((a, b) => b.canp - a.canp); const i = sorted.findIndex(x => x.member_id === who().id); return i < 0 ? '-' : `${i + 1}위 / ${sorted.length}명`; };
  const conv = mine[2];
  const seasonCards = await seasonP;
  const CONV_CANP = 15500000, CONV_CMIP = 3500000;
  const pc = (a, b) => Math.min(100, Math.round(a / b * 100));
  const tgt = SAL.getParams(SAL.ME, selYM);
  const tgtLine = tgt.targetCanp > 0 ? `<div class="goal"><div class="row-b"><span>${O.month ? '그달' : '이번 달'} 목표 CANP ${won(tgt.targetCanp)}${S.smTargets?.[`me_${selYM}`] ? ' <span class="tag t-sub">SM 설정</span>' : ''}</span><b>${pc(mine[1].canp, tgt.targetCanp)}%</b></div><div class="bar"><i style="width:${pc(mine[1].canp, tgt.targetCanp)}%"></i></div></div>` : '';
  const w3now = w3.this_week + (S.withExp ? exp3w() : 0);
  const kpi = (items) => `<div class="kpi">${items.map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('')}</div>`;
  v.innerHTML = topF() + '<div id="expCard"></div>' + ranges.slice(0, 2).map((rg, i) => `
    <div class="card"><div class="card-h"><h2>${rg.label}</h2>${i === 0 ? pnav('week') : pnav('month', `<input type="month" id="pnMonth" value="${selYM}" max="${thisYM()}" style="width:auto;padding:4px 6px;font-size:13px" />`)}</div>
      <div class="sub" style="margin:-6px 0 6px">${rg.from.slice(2).replace(/-/g, '.')} – ${rg.to.slice(5).replace('-', '.')} · 접수일 기준${i === 0 ? ' · 화~월' : ''}</div>
      ${kpi([[mine[i].cnt, '건수'], [won(mine[i].cmip), 'CMIP'], [won(mine[i].canp), 'CANP']])}${exNote(i)}
      ${i === 1 ? tgtLine : ''}
      <div class="foot">지점 CANP 순위 <b>${rankOf(rows[i])}</b>${S.withExp ? ' <span class="sub">(실제 계약 기준)</span>' : ''}</div></div>`).join('') + `
    <div id="monthPols"></div>

    <div class="card"><div class="card-h"><h2>${ranges[2].label}</h2>${pnav('conv')}</div><div class="sub" style="margin:-6px 0 6px">두 달 CANP 1,550만 달성</div>
      ${kpi([[pc(conv.canp, CONV_CANP) + '%', 'CANP ' + won(conv.canp)], [won(conv.cmip), 'CMIP (참고)'],
        [conv.canp >= CONV_CANP ? '달성' : won(Math.max(0, CONV_CANP - conv.canp)), conv.canp >= CONV_CANP ? '축하해요' : '남은 CANP']])}
      <div class="bar" style="margin-top:8px"><i style="width:${pc(conv.canp, CONV_CANP)}%"></i></div>${exNote(2)}
      <div id="convYear" style="margin-top:10px"></div></div>
    ${seasonCards}
    ${(() => { const st = SAL.rateStatus(SAL.shiftMonth(thisYM(), 3 * O.q)); const pc = Math.min(100, Math.round(st.canp / 20000000 * 100)); return `<div class="card"><div class="card-h"><h2>수당율</h2>${pnav('q')}</div><div class="sub" style="margin:-6px 0 6px">${qLabel(st.quarter)} 생보 CANP → 다음 분기</div>
      ${kpi([[st.applied ? st.applied.rate + '%' : '-', O.q ? '그때 적용' : '지금 적용'], [won(Math.round(st.canp)), qLabel(st.quarter) + ' CANP'], [st.nextRate + '%', '다음 분기 예상']])}
      <div class="goal"><div class="row-b"><span>${st.canp >= 20000000 ? '100% 확보' : st.canp >= 15000000 ? `100%까지 ${won(Math.round(20000000 - st.canp))}` : `90%까지 ${won(Math.round(15000000 - st.canp))} · 100%까지 ${won(Math.round(20000000 - st.canp))}`}</span><b>${pc}%</b></div><div class="bar"><i style="width:${pc}%"></i></div></div></div>`; })()}
    <div class="card"><div class="card-h"><h2>3W</h2><span class="sub">계약일 기준 · 월~일 · 1만원 이상 주 3건 연속</span></div>
      ${kpi([[w3.streak + '주', '현재 연속'], [`${w3now}/3`, '이번 주'], [w3.best + '주', '최고 기록']])}
      ${S.withExp && w3now !== w3.this_week ? `<div class="exp-note">이번 주 예상 ${w3now - w3.this_week}건 포함</div>` : ''}
      <div class="foot">${w3now >= 3 ? `이번 주 달성${S.withExp && w3.this_week < 3 ? '(예상)' : ''} — 다음 주도 이어가요.` : `이번 주 ${3 - w3now}건 더 하면 ${w3.streak + 1}주 연속이에요.`} 실효·해지되면 그 주는 빠지고 다음 주부터 다시 세요.</div>
      <details class="today-more" id="wkDet" style="margin-top:10px"><summary>주차별 실적 · 급여 주차(계약일 1~7일=1주)</summary><div id="weeklyCard"></div></details></div>
    <div id="incCard"></div>
    <div class="card"><div class="card-h"><h2>유지율</h2><span class="sub">생보 · 유지분 ÷ 모집분</span></div>
      ${kpi([[ret.rate == null ? '-' : ret.rate + '%', '유지율'], [won(ret.kept), '유지분'], [won(ret.raised), '모집분']])}
      <div class="foot">1~18회차 생보 ${ret.policies}건 · 모집분 = 보험료×20 · 유지분 = 유지 중인 계약 보험료×20</div></div>
    <div class="card"><div class="card-h"><h2>${ranges[3].label} 누적</h2>${pnav('year')}</div>
      ${kpi([[mine[3].cnt, '건수'], [won(mine[3].cmip), 'CMIP'], [won(mine[3].canp), 'CANP']])}${exNote(3)}</div>
    <div class="note">실적은 에즈 전산 동기화 기준이에요 (생보 · 정상+미결 · 접수일). 예상 계약은 나만 보이고 랭킹·시상 집계에는 들어가지 않아요.<br>마지막 동기화 <b>${ls ? new Date(ls).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '아직 없음'}</b></div>`;
  bindTop(); renderIncentives(); renderExpected(); S.weekMonth = selYM; renderWeekly(); pushPrompt(); renderConvYear(+ranges[2].from.slice(0, 4)); renderMonthPols(ranges[1]);
  v.querySelectorAll('[data-pn]').forEach(b => b.onclick = () => { const k = b.dataset.pn; O[k] = Math.min(0, (O[k] || 0) + Number(b.dataset.d)); viewHome(); });
  v.querySelectorAll('[data-pr]').forEach(b => b.onclick = () => { O[b.dataset.pr] = 0; viewHome(); });
  const pm = $('pnMonth'); if (pm) pm.onchange = () => { if (!pm.value) return; const [y, m] = pm.value.split('-').map(Number), n = new Date(); O.month = Math.min(0, (y - n.getFullYear()) * 12 + (m - 1 - n.getMonth())); viewHome(); };
}

/* 실적 › 그달 계약 현황 (접수일 기준, 내가 모집한 계약) — 계약일 · 계약자/피보험자 · 상품명 · 납기 · 보험료 · CANP(생보) */
function payTerm(x){
  const pick = (t) => { const m = String(t || '').match(/(\d+\s*년\s*납(?:이상|이하|미만)?|\d+\s*세\s*납|전기납|일시납|종신납)/); return m ? m[1].replace(/\s/g, '') : ''; };
  const fromNote = (x.canp_note || '').split(' · ').map(pick).find(Boolean);
  return fromNote || pick(x.product) || '';
}
async function renderMonthPols(rg){
  const box = $('monthPols'); if (!box) return;
  const { data, error } = await sb.from('policies').select('id,kind,insurer,product,premium,canp,canp_note,contract_date,receipt_date,status,contractor_name,insured_name')
    .eq('recruiter_id', who().id).gte('receipt_date', rg.from).lte('receipt_date', rg.to).order('receipt_date').order('id').limit(500);
  if (!$('monthPols')) return;
  if (error){ box.innerHTML = `<div class="card"><div class="empty">계약 현황을 불러오지 못했어요: ${esc(error.message)}</div></div>`; return; }
  const ALL = data || [];
  const kindL = { life: '생보', damage: '손보', auto: '자동차', general: '일반' };
  const ok = (x) => ['정상', '미결'].includes(x.status);
  const kinds = [['all', '전체'], ['life', '생보'], ['damage', '손보'], ...(ALL.some(x => !['life', 'damage'].includes(x.kind)) ? [['etc', '기타']] : [])];
  S.mpKind = kinds.some(([k]) => k === S.mpKind) ? S.mpKind : 'all';
  S.mpBy = S.mpBy || 'week';
  const L = ALL.filter(x => S.mpKind === 'all' || (S.mpKind === 'etc' ? !['life', 'damage'].includes(x.kind) : x.kind === S.mpKind));
  const sum = (list) => ({ n: list.filter(ok).length, prem: list.filter(ok).reduce((a, x) => a + Number(x.premium || 0), 0), canp: list.filter(x => ok(x) && x.kind === 'life').reduce((a, x) => a + Number(x.canp || 0), 0) });
  const T = sum(L); const showCanp = S.mpKind !== 'damage' && S.mpKind !== 'etc';
  const open = S.monthPolsOpen ?? (lsGet('pf_mp_open') !== '0');
  const row = (x) => { const term = payTerm(x);
    return `<div class="mp-item${ok(x) ? '' : ' off'}"><div class="row-b"><b>${esc(x.contractor_name || '-')}${x.insured_name && x.insured_name !== x.contractor_name ? ` <span class="muted" style="font-weight:500">/ ${esc(x.insured_name)}</span>` : ''}</b><b style="white-space:nowrap;font-variant-numeric:tabular-nums">${won(x.premium)}원</b></div>
      <div class="mp-prod">${esc(x.product || '-')}</div>
      <div class="muted" style="font-size:12px">계약 ${esc((x.contract_date || x.receipt_date || '').slice(2).replace(/-/g, '.'))} · ${esc(kindL[x.kind] || '')} ${esc(x.insurer || '')}${term ? ' · ' + esc(term) : ''}${x.kind === 'life' ? ` · CANP <b style="color:var(--ink)">${won(x.canp)}</b>` : ''}${ok(x) ? '' : ` · <b style="color:var(--bad)">${esc(x.status)}</b>`}</div></div>`; };
  let list;
  if (S.mpBy === 'week'){   // 주차(화~월) 단위로 묶음 — 접수일 기준
    const W = new Map(); L.forEach(x => { const ws = iso(weekStart(new Date((x.receipt_date || x.contract_date) + 'T00:00:00'))); if (!W.has(ws)) W.set(ws, []); W.get(ws).push(x); });
    list = [...W.entries()].map(([ws, xs]) => { const st = new Date(ws + 'T00:00:00'), en = addD(st, 6), t = sum(xs);
      return `<div class="mp-week"><div class="row-b"><b>${esc(weekLabel(st))} <span class="sub">${iso(st).slice(5).replace('-', '.')}–${iso(en).slice(5).replace('-', '.')}</span></b><span class="muted" style="white-space:nowrap">${t.n}건 · ${won(t.prem)}원${showCanp && t.canp ? ' · CANP ' + won(t.canp) : ''}</span></div></div>${xs.map(row).join('')}`; }).join('');
  } else list = L.map(row).join('');
  box.innerHTML = `<div class="card" data-nofold><div class="card-h"><h2>${rg.label} 계약 현황 <span class="sub">${L.length}건</span></h2>${ALL.length ? `<button class="fold-btn${open ? ' open' : ''}" id="mpToggle" type="button">${foldBtnHtml(open)}</button>` : ''}</div>
    ${ALL.length ? `<div class="seg" style="margin-bottom:8px">${kinds.map(([k, l]) => `<button data-mpk="${k}" class="${S.mpKind === k ? 'on' : ''}">${l} ${ALL.filter(x => k === 'all' || (k === 'etc' ? !['life', 'damage'].includes(x.kind) : x.kind === k)).length}</button>`).join('')}</div>
    <div class="kpi"><div><b>${T.n}</b><span>정상·미결</span></div><div><b>${won(T.prem)}</b><span>보험료 합계</span></div><div><b>${showCanp ? won(T.canp) : '-'}</b><span>CANP (생보)</span></div></div>
    <div class="${open ? '' : 'hidden'}"><div class="row" style="justify-content:flex-end;margin-top:10px"><div class="seg seg-pill">${[['week', '주차별'], ['day', '날짜순']].map(([k, l]) => `<button data-mpb="${k}" class="${S.mpBy === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="mp-list">${list || '<div class="empty">해당 계약이 없어요.</div>'}</div></div>
    <div class="foot">접수일 기준 · 내가 모집한 계약이에요. 주차는 화~월이에요. 합계는 정상·미결만 셌어요. 납기는 에즈에 없어서 CANP 계산에 쓴 납기(또는 상품명)로 보여 줘요.</div>`
    : '<div class="empty">이 달 접수된 계약이 없어요.</div>'}</div>`;
  const t = $('mpToggle'); if (t) t.onclick = () => { S.monthPolsOpen = !open; lsSet('pf_mp_open', open ? '0' : '1'); renderMonthPols(rg); };
  box.querySelectorAll('[data-mpk]').forEach(b => b.onclick = () => { S.mpKind = b.dataset.mpk; renderMonthPols(rg); });
  box.querySelectorAll('[data-mpb]').forEach(b => b.onclick = () => { S.mpBy = b.dataset.mpb; renderMonthPols(rg); });
}

/* 급여 · 주차별 실적 — 급여계산기 '내 급여' / '계약 입력' 화면을 그대로 옮김 (계산은 salary.js) */
const SAL_KEY = 'salary', EXP_KEY = 'expected', TGT_KEY = 'salary_targets';
async function loadSalary(force){
  if (S.salLoaded && S.salFor === who().id && !force) return;
  S.salFor = who().id;
  const [pol, st] = await Promise.all([
    (async () => { const all = []; for (let i = 0; i < 20; i++){ const r = await sb.from('policies').select('kind,insurer,product,premium,canp,contract_date,receipt_date,status,contractor_name').eq('recruiter_id', who().id).order('id').range(i * 1000, i * 1000 + 999); if (r.error) throw r.error; all.push(...r.data); if (r.data.length < 1000) break; } return { data: all }; })(),
    sb.from('member_settings').select('key,value').eq('member_id', who().id).in('key', [SAL_KEY, 'pay', EXP_KEY, TGT_KEY]),
    sb.from('incentives').select('*').eq('active', true).gte('period_to', iso(addD(new Date(), -800))),
  ]).then(([a, b, c]) => { SAL.setIncentives(carryIncentives((c && c.data) || [], iso(new Date())), who().name); return [a, b]; });
  const map = Object.fromEntries((st.data || []).map(r => [r.key, r.value]));
  const saved = map[SAL_KEY] || { memberParams: {}, monthlyParams: {}, weeklyTargets: {} };
  if (!map[SAL_KEY] && map.pay){ // 예전(v0.7) 입력값 옮기기
    for (const [m, v] of Object.entries(map.pay)) saved.memberParams[`me_${m}`] = { commissionRate: v.commissionRate, retentionRate: v.retentionRate, maintenanceCanp: v.maintenanceCanp, currentBP: v.currentBP };
  }
  S.myPol = pol.data || []; S.exp = (map[EXP_KEY] && map[EXP_KEY].items) || []; S.smTargets = map[TGT_KEY] || {};
  S.ownMonthly = saved.monthlyParams || {};
  expMatch(); SAL.useExpected(S.withExp);
  SAL.load(S.myPol, saved, expActive()); mergeTargets(); S.salLoaded = true;
}
function mergeTargets(){ // SM이 정한 목표가 있으면 그 달은 SM 목표가 우선
  const out = JSON.parse(JSON.stringify(S.ownMonthly || {}));
  for (const [k, v] of Object.entries(S.smTargets || {})) out[k] = Object.assign({}, out[k] || {}, v);
  SAL.ST.monthlyParams = out;
}
function reloadSal(){ SAL.load(S.myPol, { memberParams: SAL.ST.memberParams, monthlyParams: {}, weeklyTargets: SAL.ST.weeklyTargets }, expActive()); mergeTargets(); }
async function saveSalary(){
  if (!mine()){ toast('다른 사람 화면은 보기만 할 수 있어요'); return false; }
  const value = { memberParams: SAL.ST.memberParams, monthlyParams: S.ownMonthly || {}, weeklyTargets: SAL.ST.weeklyTargets };
  const { error } = await sb.from('member_settings').upsert({ member_id: who().id, key: SAL_KEY, value });
  if (error) toast('저장 실패: ' + error.message);
  return !error;
}

/* 예상 계약 — 본인이 들어갈 것 같은 계약을 적어 두고 예상 급여·3W·컨벤션·시즌을 미리 보는 용도.
   내 설정(member_settings)에만 저장돼서 랭킹·시상·지점 집계에는 절대 들어가지 않음. 실제 계약이 동기화되면 자동으로 '반영됨' 처리 */
function expMatch(){
  const pol = (S.myPol || []).filter(p => ['정상', '미결'].includes(p.status));
  for (const x of S.exp || []){
    x._matched = pol.some(p => p.kind === x.kind && (p.insurer || '').replace(/\s/g, '') === (x.insurer || '').replace(/\s/g, '') && Number(p.premium) === Number(x.premium)
      && Math.abs(daysBetween(x.date, p.contract_date || p.receipt_date)) <= 30);
  }
}
const expActive = () => (S.exp || []).filter(x => !x._matched);
function expSum(from, to){
  const l = expActive().filter(x => x.kind === 'life' && x.date >= from && x.date <= to);
  return { cnt: l.length, cmip: l.reduce((s, x) => s + Number(x.premium || 0), 0), canp: l.reduce((s, x) => s + Number(x.canp || 0), 0) };
}
function exp3w(){ const s = iso(weekStart3w(new Date())), e = iso(addD(weekStart3w(new Date()), 6)); /* 3W 주 = 월~일 */ return expActive().filter(x => x.date >= s && x.date <= e && Number(x.premium) >= 10000).length; }
async function saveExpected(){
  if (!mine()){ toast('다른 사람 화면은 보기만 할 수 있어요'); return false; }
  const items = (S.exp || []).map(({ _matched, ...x }) => x);
  const { error } = await sb.from('member_settings').upsert({ member_id: who().id, key: EXP_KEY, value: { items } });
  if (error) toast('저장 실패: ' + error.message);
  return !error;
}
function renderExpected(){
  const box = $('expCard'); if (!box) return;
  const list = (S.exp || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const insOpts = [...new Set((window.INSURERS || []).map(x => x[1]))].map(n => `<option value="${esc(n)}">`).join('');
  box.innerHTML = `<div class="card"><div class="card-h"><h2>예상 계약</h2><span class="sub">${mine() ? '나와 SM만 보여요' : '보기만'} · 랭킹 제외</span></div>
    ${list.length ? `<div class="exp-list">${list.map(x => `<div class="exp-item${x._matched ? ' done' : ''}" data-id="${x.id}">
      <div><div class="t1">${esc(x.insurer)} <span class="tag ${x.kind === 'life' ? 't-sub' : 't-warn'}">${x.kind === 'life' ? '생보' : '손보'}</span>${x._matched ? ' <span class="tag t-ok">실제 계약 반영됨</span>' : ''}</div>
        <div class="t2">${x.date.slice(5).replace('-', '.')}${x.product ? ' · ' + esc(x.product) : ''}${x.rate ? ` · ${esc([x.variant, x.period].filter(Boolean).join(' '))} ${x.rate}%` : ''} · 월납 ${won(x.premium)}${x.kind === 'life' ? ' · CANP ' + won(x.canp) : ''}${x.rate_check ? ' <span class="tag t-warn">환산율 확인 필요</span>' : ''}</div></div>
      <button class="icon-btn" data-del="${x.id}" aria-label="삭제">${ic('x')}</button></div>`).join('')}</div>` : '<div class="empty" style="padding:10px">아직 없어요. 들어갈 것 같은 계약을 적어 두면 예상 급여에 반영돼요.</div>'}
    <details class="add${mine() ? '' : ' hidden'}"><summary>${ic('plus')} 예상 계약 추가</summary>
      <div class="grid2"><div><label>계약 예정일</label><input type="date" id="exDate" value="${iso(new Date())}" /></div>
        <div><label>구분</label><select id="exKind"><option value="life">생보</option><option value="damage">손보</option></select></div>
        <div><label>보험사</label><input id="exIns" list="exInsList" placeholder="예: 한화생명" /><datalist id="exInsList">${insOpts}</datalist></div>
        <div class="ac-wrap" style="grid-column:1/-1"><label>상품명 <span class="sub">— 몇 글자나 초성(ㅅㅈㅎ)만 쳐도 환산율표에서 찾아요</span></label><input id="exProd" autocomplete="off" placeholder="예: 소중한종신, ㄷㅅㄹ" /><div class="ac-list hidden" id="exAc"></div></div>
        <div id="exOptBox" class="hidden" style="grid-column:1/-1"><label>종형 · 납입기간 · 환산율</label><select id="exOpt"></select></div>
        <div><label>월납 보험료 (원)</label><input id="exPrem" inputmode="numeric" /></div>
        <div id="exCanpBox"><label>CANP (원)</label><input id="exCanp" inputmode="numeric" placeholder="상품·납기 고르면 자동" /></div></div>
      <div class="foot" id="exRateNote" style="margin-top:-4px"></div>
      <button class="btn block" id="exAdd">추가</button></details>
    <div class="foot">실제 계약이 동기화되면 (같은 보험사·같은 보험료, 30일 이내) 자동으로 '반영됨'으로 바뀌고 예상에서 빠져요.</div></div>`;
  if (!mine()) box.querySelectorAll('[data-del]').forEach(b => b.remove());
  $('exKind').onchange = () => { $('exCanpBox').classList.toggle('hidden', $('exKind').value !== 'life'); expRecalc(); };
  bindExpAc();
  $('exAdd').onclick = async () => {
    const prem = Number(String($('exPrem').value).replace(/[^\d]/g, '')) || 0, ins = $('exIns').value.trim(), kind = $('exKind').value;
    if (!ins || !prem) return toast('보험사와 월납 보험료를 적어 주세요');
    const pick = kind === 'life' ? expPicked() : null, prod = $('exProd').value.trim();
    const typed = Number(String($('exCanp').value).replace(/[^\d]/g, ''));
    const canp = kind === 'life' ? (typed || (pick ? Math.round(prem * pick.rate / 100) : prem)) : 0;
    const extra = pick ? { rate: pick.rate, variant: pick.variant, period: pick.period, rate_month: pick.effective_month } : {};
    if (kind === 'life' && !pick) extra.rate_check = true;   // 환산율표에서 못 고름 → 총무·본인 확인
    S.exp = S.exp || []; S.exp.push({ id: Math.random().toString(36).slice(2, 10), date: $('exDate').value || iso(new Date()), kind, insurer: ins, product: prod, premium: prem, canp, ...extra });
    expMatch(); if (await saveExpected()) { reloadSal(); toast('예상 계약을 추가했어요'); viewHome(); }
  };
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    S.exp = S.exp.filter(x => x.id !== b.dataset.del);
    if (await saveExpected()) { reloadSal(); toast('삭제했어요'); viewHome(); }
  });
}

/* 예상 계약 상품명 자동완성 — 환산율표(canp_rates)에서 계약 예정월에 맞는 표(없으면 가장 가까운 지난 표)로 찾기.
   공백·한자 표기·(무배당) 차이 무시, 초성 검색(ㅅㅈㅎ) 가능. 상품 → 종형·납입기간 고르면 CANP = 월납 × 환산율 ÷ 100 */
const rateMonthCache = {};
async function ratesFor(ym){
  if (rateMonthCache[ym]) return rateMonthCache[ym];
  let { data: m } = await sb.from('canp_rates').select('effective_month').lte('effective_month', ym).order('effective_month', { ascending: false }).limit(1);
  if (!m || !m.length) ({ data: m } = await sb.from('canp_rates').select('effective_month').order('effective_month').limit(1));
  const month = m && m[0] ? m[0].effective_month : null; if (!month) return (rateMonthCache[ym] = { month: null, rows: [] });
  const rows = []; for (let i = 0; i < 20; i++){ const r = await sb.from('canp_rates').select('insurer,name,variant,period,rate,effective_month').eq('effective_month', month).order('id').range(i * 1000, i * 1000 + 999); if (r.error) break; rows.push(...r.data); if (r.data.length < 1000) break; }
  rows.forEach(r => { r._k = normProd(r.name); r._c = choseong(r._k); r._i = normIns(r.insurer); });
  return (rateMonthCache[ym] = { month, rows });
}
const normProd = (s) => String(s || '').toLowerCase().replace(/\([^)]*[一-鿿][^)]*\)/g, '').replace(/\(?무배당\)?|\(무\)|무\)|\s|[·・\-_\[\]()]/g, '');
const normIns = (s) => String(s || '').replace(/\s|\(주\)|주식회사|보험$|생명보험|손해보험/g, (m) => m === '생명보험' ? '생명' : m === '손해보험' ? '손해' : '');
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const choseong = (s) => Array.from(s).map(ch => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch; }).join('');
const insMatch = (a, b) => !a || !b || a.includes(b) || b.includes(a);
function expSearch(rows, q, ins){
  const k = normProd(q); if (!k) return [];
  const onlyCho = /^[ㄱ-ㅎ]+$/.test(k); const I = normIns(ins);
  const best = {};
  for (const r of rows){
    if (!insMatch(r._i, I)) continue;
    const hay = onlyCho ? r._c : r._k; const pos = hay.indexOf(k);
    let sc = pos === 0 ? 3 : pos > 0 ? 2 : 0;
    if (!sc && !onlyCho){ let j = 0; for (const ch of r._k){ if (ch === k[j]) j++; if (j === k.length) break; } if (j === k.length) sc = 1; }   // 글자 순서만 맞아도
    if (!sc) continue;
    const key = r.insurer + '|' + r.name; const cur = best[key];
    if (!cur || sc > cur.sc) best[key] = { sc, insurer: r.insurer, name: r.name, len: r.name.length };
  }
  return Object.values(best).sort((a, b) => b.sc - a.sc || a.len - b.len).slice(0, 8);
}
let expRates = null, expSel = null;   // expSel = {insurer, name} 고른 상품
function expPicked(){ const o = $('exOpt'); if (!expSel || !o || o.value === '') return null; return expSel.opts[Number(o.value)] || null; }
function expRecalc(){
  const note = $('exRateNote'); if (!note) return;
  const life = $('exKind').value === 'life', p = life ? expPicked() : null;
  const prem = Number(String($('exPrem').value).replace(/[^\d]/g, '')) || 0;
  if (p && prem){ $('exCanp').value = Math.round(prem * p.rate / 100); }
  note.innerHTML = !life ? '' : p ? `CANP = 월납 × ${p.rate}% · ${esc(p.effective_month)} 환산율표${prem ? ` → <b>${won(Math.round(prem * p.rate / 100))}</b>` : ''}`
    : expSel ? '종형·납입기간을 골라 주세요' : ($('exProd').value.trim() ? '환산율표에서 고르지 않으면 CANP를 직접 적어 주세요 (나중에 \'환산율 확인 필요\'로 표시돼요)' : '');
}
function bindExpAc(){
  const inp = $('exProd'), list = $('exAc'); if (!inp) return;
  expSel = null;
  const ym = () => ($('exDate').value || iso(new Date())).slice(0, 7);
  const show = async () => {
    const q = inp.value.trim(); if (!q){ list.classList.add('hidden'); return; }
    expRates = await ratesFor(ym());
    const hits = expSearch(expRates.rows, q, $('exIns').value.trim());
    if (inp.value.trim() !== q) return;
    list.innerHTML = hits.length ? hits.map((h, i) => `<button type="button" data-ac="${i}"><b>${esc(h.name)}</b><span>${esc(h.insurer)}</span></button>`).join('')
      : `<div class="ac-empty">${expRates.month ? `${esc(expRates.month)} 환산율표에 없어요${$('exIns').value.trim() ? ' (보험사를 비우고 찾아보세요)' : ''}` : '올라간 환산율표가 없어요'}</div>`;
    list.classList.remove('hidden');
    list.querySelectorAll('[data-ac]').forEach(b => b.onmousedown = (e) => { e.preventDefault(); pick(hits[Number(b.dataset.ac)]); });
  };
  const pick = (h) => {
    inp.value = h.name; list.classList.add('hidden');
    if (!$('exIns').value.trim()) $('exIns').value = h.insurer;
    const opts = expRates.rows.filter(r => r.insurer === h.insurer && r.name === h.name).sort((a, b) => (a.variant || '').localeCompare(b.variant || '') || (a.period || '').localeCompare(b.period || ''));
    expSel = { ...h, opts };
    $('exOpt').innerHTML = (opts.length > 1 ? '<option value="">골라 주세요</option>' : '') + opts.map((o, i) => `<option value="${i}">${esc([o.variant, o.period].filter(Boolean).join(' · ') || '기본')} · ${o.rate}%</option>`).join('');
    $('exOptBox').classList.toggle('hidden', $('exKind').value !== 'life');
    if (opts.length === 1) $('exOpt').value = '0';   // 납기가 하나뿐이면 자동 선택
    expRecalc();
  };
  let t; inp.oninput = () => { expSel = null; $('exOptBox').classList.add('hidden'); $('exOpt').innerHTML = ''; expRecalc(); clearTimeout(t); t = setTimeout(show, 180); };
  inp.onfocus = () => { if (inp.value.trim() && !expSel) show(); };
  inp.onblur = () => setTimeout(() => list.classList.add('hidden'), 150);
  $('exOpt').onchange = expRecalc; $('exPrem').oninput = expRecalc;
  $('exDate').onchange = () => { if (expSel){ const h = expSel; ratesFor(ym()).then(r => { expRates = r; const again = r.rows.find(x => x.insurer === h.insurer && x.name === h.name); if (again) pick(h); else { expSel = null; $('exOptBox').classList.add('hidden'); expRecalc(); } }); } };
}

/* ---------------- 오늘 (하루 루틴) ----------------
   TA 하루 목표(daily_goal) · 오늘 할 일 체크 · 내일 할 일 · 하루 마무리 / 아침 영업방향(daily_notes) · 보험 이슈 브리핑(daily_briefs)
   알림: FC 07:00 · 13:00 · 18:00 · (마무리 안 하면) 20:00, SM 전날 22:00 — 주말 포함 */
const DAILY_FN = SUPABASE_URL + '/functions/v1/daily-notify';
const GOAL_KEY = 'daily_goal', TA_DEFAULT = 20;
async function loadDay(mid, day){
  const { data } = await sb.from('daily_plans').select('*').eq('member_id', mid).eq('day', day).maybeSingle();
  return data || { member_id: mid, day, ta_goal: null, ta_done: 0, tasks: [], closed_at: null, _new: true };
}
async function saveDay(row){
  const { _new, ...r } = row; r.updated_at = new Date().toISOString();
  const { error } = await sb.from('daily_plans').upsert(r);
  if (error){ toast('저장 실패: ' + error.message); return false; }
  row._new = false; return true;
}
async function loadGoal(mid){
  const { data } = await sb.from('member_settings').select('value').eq('member_id', mid).eq('key', GOAL_KEY).maybeSingle();
  return Object.assign({ ta: TA_DEFAULT, by: null }, data?.value || {});
}
async function saveGoal(mid, ta){
  const { error } = await sb.from('member_settings').upsert({ member_id: mid, key: GOAL_KEY, value: { ta, by: S.me.id, at: new Date().toISOString() } });
  if (error) toast('저장 실패: ' + error.message); return !error;
}
const lines = (t) => esc(t).replace(/\n/g, '<br>');
async function viewToday(){
  const box = $('todayView'); if (!box) return;
  const me = who(), edit = mine();
  if (['BM', '스태프'].includes(me.grade)) return (box.innerHTML = `<div class="card"><div class="empty">하루 루틴은 FC·ASM·SM용이에요.<br>팀원 관리 → 리딩에서 팀별로 볼 수 있어요.</div></div>`);
  const today = iso(new Date()), tmr = iso(addD(new Date(), 1));
  const [d, t, goal, note, brief, hcs] = await Promise.all([
    loadDay(me.id, today), loadDay(me.id, tmr), loadGoal(me.id),
    sb.from('daily_notes').select('title,body,data,sent_at').eq('member_id', me.id).eq('day', today).eq('kind', 'fc_morning').maybeSingle().then(r => r.data),
    sb.from('daily_briefs').select('*').eq('day', today).maybeSingle().then(r => r.data),
    sb.from('happycalls').select('id,insurer,deadline,c_result,i_result').eq('member_id', me.id).eq('status', 'open').order('deadline').then(r => r.data || []),
  ]);
  if (!$('todayView')) return;
  const G = d.ta_goal || goal.ta || TA_DEFAULT;
  const pct = Math.min(100, Math.round((d.ta_done || 0) / G * 100));
  const tasks = d.tasks || [], tTasks = t.tasks || [];
  const doneN = tasks.filter(x => x.d).length;
  const dir = note?.data?.directions || [];
  const issues = brief?.summary?.issues || [];
  const hcFix = hcs.filter(x => /보완/.test(`${x.c_result}${x.i_result}`)).length;
  const W = uiW();
  const taGoalBox = `<details style="margin-top:10px"><summary class="sub">하루 목표 바꾸기</summary><div style="display:flex;gap:6px;margin-top:8px"><input id="taGoal" inputmode="numeric" value="${goal.ta}" style="flex:1" /><button class="btn small" id="taGoalSave">저장</button></div>
        <div class="foot">매일 기본 목표예요. SM도 리딩 화면에서 고칠 수 있어요.</div></details>`;
  const wgFavs = () => { const G = menuItems(); let ks = favGet(G); if (!ks.length) ks = ['tools|만나서 상담', 'tools|보험금 청구서', 'tools|메리츠 동의서', 'tools|보장분석'];
    return ks.map(k => favFind(G, k)).filter(Boolean).slice(0, 6); };
  const wgBox = (key, k, val, sub, cls = '') => `<button class="wg ${cls}" data-wg="${key}"><span class="k">${icBadge(icFor(k), 'sm')}${k}</span><b>${val}</b><span class="wg-f"><span class="s">${sub}</span><span class="wg-go">보기</span></span></button>`;
  const widgets = !W ? '' : `<div class="wgs">
      <div class="wg wide"><span class="k">${icBadge('phone', 'sm')}오늘 통화 · ${today.slice(5).replace('-', '.')} · 목표 ${G}통${goal.by && goal.by !== me.id ? ' (SM 설정)' : ''}</span>
        <div class="wg-ta"><b>${d.ta_done || 0}<small> / ${G}</small></b><div class="wg-mid"><span>${(d.ta_done || 0) >= G ? '오늘 목표 달성' : `목표까지 ${G - (d.ta_done || 0)}통`}</span><div class="bar"><i style="width:${pct}%"></i></div></div>${edit ? '<button class="btn" data-ta="1">+1 통화</button>' : ''}</div>
        ${edit ? `<div class="wg-ta2"><button class="btn small ghost" data-ta="5">+5</button><button class="btn small ghost" data-ta="-1">-1</button></div>${taGoalBox}` : ''}</div>
      ${wgBox('month', '이번 달 실적', '<span id="wgMon">-</span>', '생보 CANP · 접수일 기준')}
      ${wgBox('hc', '해피콜 미완료', `${hcs.length}<small>건</small>`, hcs.length ? `마감 ${kDeadline(hcs[0].deadline)}` : '모두 완료', hcs.length ? 'alert' : '')}
      ${wgBox('sil', '실손 5세대', '<span id="wgSil">-</span>', '이번 달 전환 대상')}
      ${wgBox('unpaid', '미납·실효예정', '<span id="wgUnp">-</span>', '실효 전에 안내')}
    </div>
    <div class="wg-h"><b>바로 가기</b><button class="btn small ghost" id="wgFavEd">바꾸기</button></div>
    <div class="wg-tiles">${wgFavs().map(({ g, it }, i) => `<button class="wg-tile" data-wf="${i}"><span class="wg-tt">${icBadge(icFor(it[0]))}<b>${esc(it[0])}</b></span><span class="wg-f"><span class="s">${esc(g.label)}</span><span class="wg-go">열기</span></span></button>`).join('')}</div>`;
  box.innerHTML = (edit && typeof MEET !== 'undefined' ? MEET.quickBtn() : '') + widgets + `
    <div class="card" id="todayTasks"><div class="card-h"><h2>오늘 할 일</h2><span class="sub">${doneN}/${tasks.length} 완료${d.closed_at ? ' · 마무리함' : ''}</span></div>
      ${tasks.length ? tasks.map((x, i) => `<label class="exp-item" style="justify-content:flex-start;cursor:pointer"><input type="checkbox" data-tk="${i}" ${x.d ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:20px;height:20px;flex:none" />
        <span class="t1" style="flex:1;${x.d ? 'text-decoration:line-through;color:var(--sub)' : ''}">${esc(x.t)}</span>${edit ? `<button class="icon-btn" data-tdel="${i}" aria-label="삭제">${ic('x')}</button>` : ''}</label>`).join('')
        : '<div class="empty" style="padding:8px">어제 적어 둔 할 일이 없어요. 오늘 할 일을 적어 보세요.</div>'}
      ${edit ? `<div style="display:flex;gap:6px;margin-top:10px"><input id="tkNew" placeholder="예: 홍길동님 상담 전화" style="flex:1" /><button class="btn small" id="tkAdd">추가</button></div>` : ''}</div>
    <div id="pendToday"></div><div id="cmpToday"></div><div id="leadToday"></div><div id="ageToday"></div><div id="carToday"></div><div id="infoToday"></div><div id="rcToday"></div><div id="rookieToday"></div>${W ? '' : '<div id="silToday"></div>'}${hcs.length && !W ? `<div class="card" style="border-left:4px solid var(--bad)"><div class="row-b"><b style="color:var(--bad)">해피콜 미완료 ${hcs.length}건${hcFix ? ` · 보완요청 ${hcFix}` : ''}</b><span class="sub">마감 ${kDeadline(hcs[0].deadline)}</span></div>
      <div class="foot">${esc([...new Set(hcs.map(x => x.insurer))].join(', '))} · 고객 안내 후 '완료했어요'를 눌러 주세요</div><button class="btn small" id="goHc" style="margin-top:8px">해피콜 보기</button></div>` : ''}
    ${W ? '' : `<div class="card"><div class="card-h"><h2>오늘 TA</h2><span class="sub">${today.slice(5).replace('-', '.')} · 목표 ${G}통${goal.by && goal.by !== me.id ? ' <span class="tag t-sub">SM 설정</span>' : ''}</span></div>
      <div class="kpi"><div><b style="font-size:30px">${d.ta_done || 0}</b><span>한 통수</span></div><div><b>${Math.max(0, G - (d.ta_done || 0))}</b><span>남은 통수</span></div><div><b>${pct}%</b><span>달성</span></div></div>
      <div class="bar" style="margin-top:8px"><i style="width:${pct}%"></i></div>
      ${edit ? `<div style="display:flex;gap:6px;margin-top:12px"><button class="btn" style="flex:2" data-ta="1">+1 통화</button><button class="btn ghost" style="flex:1" data-ta="5">+5</button><button class="btn ghost" style="flex:1" data-ta="-1">-1</button></div>
      ${taGoalBox}` : ''}</div>`}

    <div class="card" id="tmrTasks"><div class="card-h"><h2>내일 할 일</h2><span class="sub">${tmr.slice(5).replace('-', '.')} 아침 알림에 같이 와요</span></div>
      ${tTasks.length ? tTasks.map((x, i) => `<div class="exp-item"><span class="t1">${esc(x.t)}</span>${edit ? `<button class="icon-btn" data-ndel="${i}" aria-label="삭제">${ic('x')}</button>` : ''}</div>`).join('') : '<div class="empty" style="padding:8px">아직 없어요.</div>'}
      ${edit ? `<div style="display:flex;gap:6px;margin-top:10px"><input id="nkNew" placeholder="내일 할 일" style="flex:1" /><button class="btn small" id="nkAdd">추가</button></div>
      <label class="switch-row" style="margin-top:12px"><span>못 한 일 내일로 넘기기</span><input type="checkbox" id="carry" checked /><i></i></label>
      <button class="btn block" id="closeDay" style="margin-top:10px">${d.closed_at ? '마무리 다시 저장' : '오늘 하루 마무리'}</button>` : ''}
      <div class="foot">저녁 6시에 마무리 알림이 와요. 안 하면 8시에 한 번 더 와요. SM은 밤 10시에 팀 기록을 보고 내일 리딩을 준비해요.</div></div>

    <details class="today-more" id="todayMore"><summary>영업방향 · 보험 이슈</summary>
    <div class="card"><div class="card-h"><h2>오늘의 영업방향</h2><span class="sub">${note?.sent_at ? '아침 7시 알림' : '매일 아침 7시'}</span></div>
      ${dir.length ? `<div>${dir.map(x => `<div class="exp-item" style="display:block"><div class="t1">${esc(x.text)}</div></div>`).join('')}</div>`
        : `<div class="empty" style="padding:8px">${note ? lines(note.body) : '전날 밤에 실적·3W·미납·목표를 보고 만들어져요. 내일 아침 7시부터 알림으로 와요.'}</div>`}</div>

    <div class="card"><div class="card-h"><h2>오늘의 보험 이슈</h2><span class="sub">${brief ? '아침 자동 수집' : '매일 아침 6시 40분'}</span></div>
      ${issues.length ? issues.map(x => `<div class="exp-item" style="display:block"><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.point || '')}</div>${x.talk ? `<div class="t2" style="color:var(--accent)">대화 소재: ${esc(x.talk)}</div>` : ''}</div>`).join('') : ''}
      ${(brief?.items || []).length ? `<div class="${issues.length ? 'foot' : ''}">${(brief.items || []).map(x => `<div class="exp-item" style="display:block"><div class="t2"><span class="tag t-sub">${esc(x.topic)}</span> <a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.title)}</a></div><div class="t2">${esc(x.source || '')}</div></div>`).join('')}</div>`
        : (issues.length ? '' : '<div class="empty" style="padding:8px">아직 오늘 브리핑이 없어요.</div>')}
      <div class="foot">기사 제목·링크만 모아요. 고객에게 보낼 때는 내 말로 바꾸고, 상품 권유 문구는 회사 심의 기준을 따라 주세요.</div></div></details>`;
  if (edit){ renderPendToday($('pendToday')); renderRcToday($('rcToday')); renderRookieToday($('rookieToday')); renderLeadToday($('leadToday')); if (typeof MEET !== 'undefined') MEET.renderAgeToday($('ageToday')).catch(() => {}); renderInfoToday($('infoToday')); if (typeof renderCmpToday === 'function') renderCmpToday($('cmpToday')); renderSilToday($('silToday')); renderCarDue($('carToday'), true); }
  if ($('goHc')) $('goHc').onclick = () => { S.tab = 'work'; S.workView = 'hc'; renderShell(); };
  if (W){
    const goWork = (wv, extra) => { S.tab = 'work'; S.workView = wv; Object.assign(S, extra || {}); renderShell(); scrollTo(0, 0); };
    const toCard = (id) => { const el = $(id); if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY - 10, behavior: 'smooth' }); };
    const act = { tasks: () => toCard('todayTasks'), tmr: () => toCard('tmrTasks'), month: () => { S.homeView = 'perf'; viewHome(); scrollTo(0, 0); },
      hc: () => goWork('hc'), sil: () => goWork('silson', { silSub: 'soon' }), unpaid: () => goWork('unpaid') };
    box.querySelectorAll('[data-wg]').forEach(b => b.onclick = () => act[b.dataset.wg]());
    const fv = wgFavs(); box.querySelectorAll('[data-wf]').forEach(b => b.onclick = () => { const f = fv[Number(b.dataset.wf)]; if (f) menuGo(f.g, f.it); });
    $('wgFavEd').onclick = () => openMenu();
    const ym0 = today.slice(0, 7);
    perf(periodAt('month', 0)).then(r => { const x = r.find(y => y.member_id === me.id); const el = $('wgMon'); if (el) el.innerHTML = x ? `${Math.round(Number(x.canp) / 10000).toLocaleString()}<small>만</small>` : '0<small>만</small>'; }).catch(() => {});
    Promise.all([loadMyPols(me.id), silDoneGet(me.id).catch(() => ({}))]).then(([P, SD]) => {
      const sil = silsonRows(P).filter(r => !r.old && r.rejoin.slice(0, 7) === ym0 && !SD[r.x.id]).length;
      const unp = P.filter(x => x.status === '정상' && (x.unpaid_count || 0) >= 1).length;
      if ($('wgSil')){ $('wgSil').innerHTML = `${sil}<small>명</small>`; $('wgSil').closest('.wg').classList.toggle('alert', sil > 0); }
      if ($('wgUnp')){ $('wgUnp').innerHTML = `${unp}<small>명</small>`; $('wgUnp').closest('.wg').classList.toggle('alert', unp > 0); }
    }).catch(() => {});
  }
  if (!edit) return;
  const save = async () => { d.ta_goal = d.ta_goal || G; return saveDay(d); };
  box.querySelectorAll('[data-ta]').forEach(b => b.onclick = async () => { d.ta_done = Math.max(0, (d.ta_done || 0) + Number(b.dataset.ta)); if (await save()) viewToday(); });
  $('taGoalSave').onclick = async () => { const n = Number(String($('taGoal').value).replace(/[^\d]/g, '')); if (!n) return toast('숫자로 적어 주세요');
    if (await saveGoal(me.id, n)){ d.ta_goal = n; await saveDay(d); toast('하루 목표를 바꿨어요'); viewToday(); } };
  box.querySelectorAll('[data-tk]').forEach(c => c.onchange = async () => { tasks[c.dataset.tk].d = c.checked; d.tasks = tasks; if (await save()) viewToday(); });
  box.querySelectorAll('[data-tdel]').forEach(b => b.onclick = async (e) => { e.preventDefault(); tasks.splice(Number(b.dataset.tdel), 1); d.tasks = tasks; if (await save()) viewToday(); });
  const addT = async () => { const v = $('tkNew').value.trim(); if (!v) return; tasks.push({ t: v, d: false }); d.tasks = tasks; if (await save()) viewToday(); };
  $('tkAdd').onclick = addT; $('tkNew').onkeydown = (e) => { if (e.key === 'Enter') addT(); };
  const addN = async () => { const v = $('nkNew').value.trim(); if (!v) return; t.tasks = [...tTasks, { t: v, d: false }]; if (await saveDay(t)) viewToday(); };
  $('nkAdd').onclick = addN; $('nkNew').onkeydown = (e) => { if (e.key === 'Enter') addN(); };
  box.querySelectorAll('[data-ndel]').forEach(b => b.onclick = async () => { tTasks.splice(Number(b.dataset.ndel), 1); t.tasks = tTasks; if (await saveDay(t)) viewToday(); });
  $('closeDay').onclick = async () => {
    if ($('carry').checked){ const have = new Set(tTasks.map(x => x.t)); const left = tasks.filter(x => !x.d && !have.has(x.t)).map(x => ({ t: x.t, d: false })); t.tasks = [...tTasks, ...left]; }
    d.closed_at = new Date().toISOString();
    if (await save() && await saveDay(t)){ toast(`마무리했어요 — TA ${d.ta_done || 0}/${G} · 할 일 ${doneN}/${tasks.length}`); viewToday(); }
  };
}

/* 리딩 (팀원 관리 탭) — SM: 우리 팀 / 지점장·운영자: 팀 골라 보기
   밤 10시에 만든 '내일 리딩 요약'(오전 조회 어드바이스 + 팀원별 리딩 포인트)과 팀원이 받은(받을) 아침 알림 내용 */
async function renderLead(){
  const box = $('mlist'); const isBM = S.me.is_owner || S.me.grade === 'BM';
  const today = iso(new Date()), tmr = iso(addD(new Date(), 1));
  S.leadDay = S.leadDay || (new Date().getHours() >= 22 ? tmr : today);
  if (isBM) S.leadTeam = S.leadTeam || S.me.team_id || S.teams[0]?.id; else S.leadTeam = S.me.team_id;
  const day = S.leadDay;
  box.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
  const { data: team0, error } = await sb.rpc('team_coach', { p_day: day, p_team: S.leadTeam || null }); const team = (team0 || []).filter(x => x && x.grade !== '교육생');
  if (error) return (box.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  const ppl = (team || []).filter(Boolean);
  const sm = ppl.find(x => x.grade === 'SM');
  const ids = ppl.map(x => x.id);
  const [{ data: notes }, { data: goals }] = await Promise.all([
    ids.length ? sb.from('daily_notes').select('member_id,kind,title,body,data,sent_at').eq('day', day).in('member_id', ids) : { data: [] },
    ids.length ? sb.from('member_settings').select('member_id,value').eq('key', GOAL_KEY).in('member_id', ids) : { data: [] },
  ]);
  const N = {}; (notes || []).forEach(n => (N[n.member_id] = N[n.member_id] || {})[n.kind] = n);
  const GL = Object.fromEntries((goals || []).map(g => [g.member_id, g.value]));
  let lead = sm && N[sm.id]?.sm_lead?.data;
  if (!lead && sm){   // 아직 밤 10시 요약 전 → 지금 숫자로 미리 계산
    const { data: ss } = await sb.auth.getSession();
    const r = await fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'preview', member_id: sm.id, day }) }).then(r => r.json()).catch(() => null);
    if (r && r.sm) lead = Object.assign({ preview: true }, r.sm.data);
  }
  if (!$('mlist')) return;
  const R = Object.fromEntries((lead?.rows || []).map(r => [r.id, r]));
  const dayLbl = (s) => `${s.slice(5).replace('-', '.')} (${'일월화수목금토'[new Date(s + 'T00:00:00').getDay()]})`;
  box.innerHTML = `
    <div class="card"><div class="seg" style="margin:0">${[[today, '오늘 ' + dayLbl(today)], [tmr, '내일 ' + dayLbl(tmr)]].map(([k, l]) => `<button data-ld="${k}" class="${day === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${isBM ? `<div class="seg" style="margin:8px 0 0">${S.teams.map(t => `<button data-lt="${t.id}" class="${S.leadTeam === t.id ? 'on' : ''}">${esc(t.name)}</button>`).join('')}</div>` : ''}</div>
    <div class="card"><div class="card-h"><h2>오전 조회 어드바이스</h2><span class="sub">${lead ? (lead.preview ? '지금 숫자로 미리 계산' : '밤 10시 요약') : ''}</span></div>
      ${lead?.tips?.length ? lead.tips.map(t => `<div class="exp-item" style="display:block"><div class="t1">${esc(t)}</div></div>`).join('') : `<div class="empty" style="padding:8px">${sm ? '아직 요약이 없어요.' : '이 팀에 SM이 없어요.'}</div>`}
      <div class="foot">SM은 전날 밤 10시에 알림으로 받아요. 팀원은 아침 7시에 각자 영업방향을 받아요.</div></div>
    ${ppl.filter(f => f.grade !== 'SM' || ppl.length === 1).map(f => { const r = R[f.id]; const fm = N[f.id]?.fc_morning; const tasks = f.tasks || []; const g = GL[f.id];
      return `<div class="card" data-mid="${f.id}"><div class="card-h"><h2>${esc(f.name)} <span class="sub">${esc(f.grade)}</span></h2><span class="sub">${f.y_logged ? (f.y_closed ? '어제 마무리함' : '어제 마무리 안 함') : '어제 기록 없음'}</span></div>
        <div class="kpi"><div><b>${f.y_ta_done}/${f.y_ta_goal}</b><span>어제 TA</span></div><div><b>${f.ta_done}/${f.ta_goal}</b><span>${day === today ? '오늘' : '그날'} TA</span></div><div><b>${f.w3_this}/3</b><span>3W ${f.w3_streak}주</span></div></div>
        ${r ? `<div style="margin-top:8px">${r.points.map(p => `<div class="t1" style="padding:3px 0">· ${esc(p)}</div>`).join('')}</div>` : ''}
        ${tasks.length ? `<div class="foot">할 일: ${tasks.map(x => `${x.d ? '✓ ' : ''}${esc(x.t)}`).join(' / ')}</div>` : ''}
        <details style="margin-top:8px"><summary class="sub">${fm?.sent_at ? '아침에 받은 알림' : '아침 7시에 받을 알림'}</summary><div class="t2" style="margin-top:6px;line-height:1.6">${fm ? lines(fm.body) : (r?.dir || []).map(esc).join('<br>') || '아직 없어요'}</div></details>
        <div style="display:flex;gap:6px;align-items:center;margin-top:10px"><span class="sub" style="flex:1">하루 TA 목표${g?.by && g.by !== f.id ? ' (SM 설정)' : ''}</span><input class="lg" inputmode="numeric" value="${g?.ta || TA_DEFAULT}" style="width:80px;padding:8px;text-align:right" /><button class="btn small" data-lg="1">저장</button></div></div>`; }).join('') || '<div class="card"><div class="empty">팀원이 없어요.</div></div>'}`;
  box.querySelectorAll('[data-ld]').forEach(b => b.onclick = () => { S.leadDay = b.dataset.ld; renderLead(); });
  box.querySelectorAll('[data-lt]').forEach(b => b.onclick = () => { S.leadTeam = b.dataset.lt; renderLead(); });
  box.querySelectorAll('[data-lg]').forEach(b => b.onclick = async () => { const c = b.closest('[data-mid]'); const n = Number(String(c.querySelector('.lg').value).replace(/[^\d]/g, ''));
    if (!n) return toast('숫자로 적어 주세요'); if (await saveGoal(c.dataset.mid, n)) toast('하루 TA 목표를 바꿨어요'); });
}

async function ensureChart(){ if (!window.Chart) await loadScript('https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js'); }
const thisYM = () => iso(new Date()).slice(0, 7);
const qLabel = (q) => `${Number(q.slice(5, 7))}~${Number(q.slice(5, 7)) + 2}월`;
const brow = (l, v, total) => `<div class="breakdown-row${total ? ' total' : ''}"><span>${l}</span><span class="amt">${v}</span></div>`;

/* 주차별 실적 (실적 화면) */
async function renderWeekly(){
  const box = $('weeklyCard'); if (!box) return;
  await loadSalary();
  const m = S.weekMonth || thisYM();
  const weeks = SAL.computeWeeklyStats(SAL.ME, m);
  const s = SAL.statsForMonth(SAL.ME, m);
  const tg = (w) => Object.assign({ targetLifeCount: 0, targetCanp: 0, targetDamagePremium: 0 }, SAL.ST.weeklyTargets[`me_${m}_w${w}`] || {});
  box.innerHTML = `<div><div class="row-b"><span class="sub">급여계산기와 같은 주차</span><input type="month" id="wkMonth" value="${m}" style="max-width:150px" /></div>
    <div class="kpi" style="margin-top:10px"><div><b>${won(s.premium)}</b><span>생보 월납</span></div><div><b>${won(Math.round(s.canp))}</b><span>CANP</span></div><div><b>${won(s.damage)}</b><span>손보 월납</span></div></div>
    <div style="margin-top:10px">${weeks.map(w => { const t = tg(w.week); const pct = t.targetCanp > 0 ? Math.min(Math.round(w.lifeCanp / t.targetCanp * 100), 999) : null; return `
      <div class="stat-box"><div class="row-b"><b>${w.week}주</b><span>${w.is3W ? '<span class="tag t-ok">3W 인정</span>' : ''} ${w.bonus13 > 0 && !SAL.incCovered('w13', w.bonus13Insurer, m, w.week) ? `<span class="tag t-warn">13회차 800% (${esc(w.bonus13Insurer)}, 기본 가정)</span>` : ''}</span></div>
        <div style="font-size:12px;margin-top:6px">생보 ${w.lifeCount}건 · 생보 월납 ${won(w.lifePremium)} · CANP ${won(Math.round(w.lifeCanp))}${pct != null ? ` <span class="tag t-sub">목표대비 ${pct}%</span>` : ''}</div>
        <div style="font-size:12px;margin-top:2px">손보 ${w.damageCount}건 · 손보 월납 ${won(w.damagePremium)}</div>
        ${w.bonus13 > 0 && !SAL.incCovered('w13', w.bonus13Insurer, m, w.week) ? `<div style="font-size:12px;color:var(--warn);margin-top:2px">13회차 시책 보너스 ${won(w.bonus13)} (기본 가정)</div>` : ''}
        ${(t.targetCanp || t.targetDamagePremium || t.targetLifeCount) ? `<div class="muted" style="font-size:11px;margin-top:2px">주목표 — ${t.targetLifeCount}건 · CANP ${won(t.targetCanp)} · 손보월납 ${won(t.targetDamagePremium)}</div>` : ''}</div>`; }).join('')}</div>
    <details style="margin-top:8px"><summary class="muted">주간 목표 설정</summary>
      ${weeks.map(w => { const t = tg(w.week); return `<div style="display:flex;gap:6px;align-items:center;margin-top:6px"><span style="width:34px;font-size:12px;font-weight:700">${w.week}주</span>
        <input class="wt" data-w="${w.week}" data-f="targetLifeCount" inputmode="numeric" placeholder="건수" value="${t.targetLifeCount || ''}" />
        <input class="wt" data-w="${w.week}" data-f="targetCanp" inputmode="numeric" placeholder="CANP(만원)" value="${t.targetCanp ? t.targetCanp / 10000 : ''}" />
        <input class="wt" data-w="${w.week}" data-f="targetDamagePremium" inputmode="numeric" placeholder="손보(만원)" value="${t.targetDamagePremium ? t.targetDamagePremium / 10000 : ''}" /></div>`; }).join('')}
      <button class="btn block" id="wtSave" style="margin-top:8px">주간 목표 저장</button></details>
    <div class="muted" style="font-size:11px;margin-top:6px">주차는 계약일 기준 1~7일=1주, 8~14일=2주… (급여계산기와 같아요). 3W 인정 = 그 주 1만원 이상 3건, 13회차 = 그 주 같은 보험사 손보월납 10만원↑</div></div>`;
  $('wkMonth').onchange = (e) => { S.weekMonth = e.target.value; renderWeekly(); };
  $('wtSave').onclick = async () => {
    box.querySelectorAll('.wt').forEach(i => { const key = `me_${m}_w${i.dataset.w}`; const o = SAL.ST.weeklyTargets[key] || {}; const n = Number(i.value) || 0; o[i.dataset.f] = i.dataset.f === 'targetLifeCount' ? n : n * 10000; SAL.ST.weeklyTargets[key] = o; });
    if (await saveSalary()) { toast('주간 목표를 저장했어요'); renderWeekly(); }
  };
}

/* 급여 화면 (급여계산기 '내 급여' 탭과 같은 구성) */
const TARGET_FIELDS = [['targetLifeCount', '생보 건수 목표 (건)', 1], ['targetCanp', 'CANP 목표 (만원)', 10000], ['targetDamagePremium', '손보 월납 목표 (만원)', 10000]];
const MEMBER_INPUT_FIELDS = [
  ['premium', '생보 월납 (원)', true], ['canp', 'CANP (원)', true], ['commissionRate', '수당율 (%, 예: 100=100%)', false], ['retentionRate', '유지수당율 (%, 예: 100=100%)', false],
  ['damagePremium', '손보 월납 (원)', true], ['maintenanceCanp', '유지CANP (20회차부터 1% 적용, 원)', false], ['currentBP', '현재 BP (원)', false],
];
async function viewSalary(){
  const box = $('payView'); box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  await Promise.all([loadSalary(), ensureChart()]);
  const m = S.payMonth || thisYM();
  const years = [...new Set([new Date().getFullYear(), ...SAL.monthsWithData().map(x => Number(x.slice(0, 4)))])].sort((a, b) => b - a);
  const y = S.payYear || String(new Date().getFullYear());
  box.innerHTML = `
    <div class="card"><label style="margin-top:0">조회할 월</label><input type="month" id="payMonth" value="${m}" /></div>
    <div class="card"><div class="row-b"><h2 style="margin:0">연간 급여 현황</h2><select id="payYear" style="max-width:110px">${years.map(v => `<option value="${v}" ${String(v) === y ? 'selected' : ''}>${v}년</option>`).join('')}</select></div>
      <div class="result-hero" style="margin-top:12px"><div class="label" id="yrLabel"></div><div class="value" id="yrValue"></div></div>
      <canvas id="yrChart" height="180"></canvas><div id="yrTable" style="margin-top:12px"></div></div>
    <div id="salResult"></div>`;
  $('payMonth').onchange = (e) => { S.payMonth = e.target.value; viewSalary(); };
  $('payYear').onchange = (e) => { S.payYear = e.target.value; viewSalary(); };
  // 연간
  const monthly = []; let yn = 0, yg = 0;
  for (let i = 1; i <= 12; i++){ const r = SAL.computeSalary(SAL.ME, `${y}-${String(i).padStart(2, '0')}`); monthly.push({ month: i, gross: r.grossSalary, net: r.netSalary }); yn += r.netSalary; yg += r.grossSalary; }
  $('yrLabel').textContent = `${y}년 세후 합계 (세전 ${won(Math.round(yg))})`; $('yrValue').textContent = won(Math.round(yn));
  $('yrTable').innerHTML = `<div class="scroll"><table><thead><tr><th>월</th><th class="num">세전</th><th class="num">세후</th></tr></thead><tbody>${monthly.map(x => `<tr><td>${x.month}월</td><td class="num">${won(Math.round(x.gross))}</td><td class="num">${won(Math.round(x.net))}</td></tr>`).join('')}</tbody></table></div>`;
  if (S.yrChart) S.yrChart.destroy();
  S.yrChart = new Chart($('yrChart'), { type: 'bar', data: { labels: monthly.map(x => x.month + '월'), datasets: [{ label: '세후 급여', data: monthly.map(x => Math.round(x.net)), backgroundColor: '#1e3f86', borderRadius: 4 }] },
    options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: v => (v / 10000) + '만' } } } } });
  renderSalaryResult(m);
}
function renderSalaryResult(m){
  const r = SAL.computeSalary(SAL.ME, m), mi = SAL.getMemberInputs(SAL.ME, m), p = r.params, smT = !!(S.smTargets || {})[`me_${m}`];
  const W = (n) => won(Math.round(n));
  $('salResult').innerHTML = `
    <div class="result-hero"><div class="label">${m} 실지급 예상액 (세후, 3.3% 원천징수 반영)${S.withExp ? ' · 예상 계약 포함' : ''}</div><div class="value">${W(r.netSalary)}</div></div>
    <div class="result-hero" style="background:linear-gradient(135deg,#1e3f86,#132651)"><div class="label">${m} 실적${S.withExp ? '(예상 포함)' : ''} 그대로면 ${SAL.shiftMonth(m, 1)} 받을 급여 (세후)</div><div class="value">${W(r.nextActual.net)}</div><div class="label" style="margin-top:4px">세전 ${W(r.nextActual.gross)}</div></div>
    ${(() => { const st = SAL.rateStatus(m); const pc = (v) => Math.min(100, Math.round(st.canp / v * 100)); return `<div class="card"><div class="card-h"><h2>수당율 (분기)</h2><span class="sub">${qLabel(st.quarter)} 실적 → 다음 분기 적용</span></div>
      <div class="kpi"><div><b>${st.applied ? st.applied.rate + '%' : '-'}</b><span>지금 적용</span></div><div><b>${W(st.canp)}</b><span>${qLabel(st.quarter)} CANP</span></div><div><b>${st.nextRate}%</b><span>다음 분기 예상</span></div></div>
      <div class="goal"><div class="row-b"><span>90% 기준 1,500만</span><b>${pc(15000000)}%</b></div><div class="bar"><i style="width:${pc(15000000)}%"></i></div></div>
      <div class="goal"><div class="row-b"><span>100% 기준 2,000만</span><b>${pc(20000000)}%</b></div><div class="bar"><i style="width:${pc(20000000)}%"></i></div></div>
      <div class="foot">${st.canp >= 20000000 ? '다음 분기 100% 확보!' : st.canp >= 15000000 ? `100%까지 CANP <b>${W(20000000 - st.canp)}</b> 남았어요.` : `90%까지 <b>${W(15000000 - st.canp)}</b>, 100%까지 <b>${W(20000000 - st.canp)}</b> 남았어요.`} 분기 CANP 2,000만↑ 100% · 1,500만↑ 90% · 미만 80% (계약일 기준${S.withExp ? ', 예상 계약 포함' : ''})</div></div>`; })()}
    <div class="card"><h2>내 실적 직접 입력</h2>
      <div class="muted" style="font-size:12px">에즈 동기화 실적으로 기본값이 채워져 있어요. 실제 수당율·유지수당율·유지CANP·BP는 직접 확인해서 입력해 주세요.</div>
      ${MEMBER_INPUT_FIELDS.map(([key, label, ov]) => `<label>${label}</label><input class="mi" data-k="${key}" data-ov="${ov}" inputmode="decimal" value="${Math.round(mi[key] * 100) / 100}" />
        <div class="muted" style="font-size:11px">${ov ? `에즈 자동값: ${W(mi[key + 'Auto'])}${mi['has' + key[0].toUpperCase() + key.slice(1) + 'Override'] ? ' · <span style="color:var(--warn)">직접 수정됨</span>' : ' (자동 반영 중)'}`
          : key === 'commissionRate' && mi.commissionAuto ? `분기 자동: ${qLabel(mi.commissionAuto.quarter)} 생보 CANP ${W(mi.commissionAuto.canp)} → <b>${mi.commissionAuto.rate}%</b>${mi.commissionManual ? ' · <span style="color:var(--warn)">직접 입력한 값 사용 중</span> <a href="#" id="crAuto">자동으로</a>' : ''}`
          : '직전에 저장한 값을 이어서 사용 (매달 안 바꾸면 그대로 유지)'}</div>`).join('')}
      <button class="btn block" id="miSave" style="margin-top:12px">저장하고 다시 계산</button>
      <button class="btn ghost block" id="miReset" style="margin-top:8px">월납·CANP·손보월납 자동값으로 되돌리기</button></div>
    <div class="card"><div class="card-h"><h2>이번달 실적 목표</h2>${smT ? '<span class="tag t-sub">SM 설정</span>' : ''}</div>
      ${smT ? '<div class="foot" style="margin-top:0">팀장(SM)이 정한 목표예요. 바꾸려면 SM에게 말씀하세요.</div>' : ''}
      ${TARGET_FIELDS.map(([key, label, unit]) => `<label>${label}</label><input class="tg" data-k="${key}" data-u="${unit}" inputmode="numeric" value="${p[key] / unit || ''}" ${smT ? 'disabled' : ''} />`).join('')}
      <label>기타 조정 (원, 관리자 지급·공제)</label><input class="tg" data-k="extraAdd" data-u="1" inputmode="numeric" value="${p.extraAdd || ''}" ${smT ? 'disabled' : ''} />
      ${smT ? '' : '<button class="btn block" id="tgSave" style="margin-top:12px">목표 저장</button>'}
      <div style="margin-top:16px;padding-top:14px;border-top:1px dashed var(--line)"><h3 style="margin:0 0 6px">지금까지 실적 (목표 대비 잔여)</h3>
        <canvas id="tgChart" height="150"></canvas>
        ${brow('생보 건수', `${r.totalLifeCount}건 (잔여 ${r.remainLifeCount}건)`)}${brow('CANP', `${W(r.totalCanp)} (잔여 ${W(r.remainCanp)})`)}${brow('손보 월납', `${W(r.totalDamage)} (잔여 ${W(r.remainDamagePremium)})`)}</div>
      <div class="result-hero" style="margin-top:16px"><div class="label">이번달 실적 목표 달성 시 익월 예상 급여 (세후)</div><div class="value">${W(r.projNetSalary)}</div></div>
      ${brow('생명사 수당 (목표CANP 기준)', W(r.projBaseCommission))}${brow('손보 수당 (목표 손보월납 기준)', W(r.projDamageCommission))}
      ${brow('익월 지급 시책 (13회차+익월시책, 지급시점 기준)', W(r.projPayable13 + r.projPayableDamageCampaign))}${brow('BP + 유지수수료 + 기타조정', W(mi.currentBP + r.projMaintenanceFee + p.extraAdd))}
      ${brow('세전 합계', W(r.projGrossSalary), 1)}${brow('원천징수 3.3%', '-' + W(r.projTaxAmount))}${brow('세후 예상액', W(r.projNetSalary), 1)}</div>
    <div class="card"><h2>급여 상세 내역 <span class="muted">(${r.productionMonth} 실적 기준)</span></h2>
      ${brow(`생명사 수당 (${r.productionMonth} CANP×수당율 ${r.payCommissionRate}%×유지수당율 ${r.payRetentionRate}%×0.7)`, W(r.baseCommission))}
      ${brow(`손보 수당 (${r.productionMonth} 손보월납×6.9)`, W(r.damageCommission))}${brow(`13회차 시책 지급 (${r.earnMonthFor13} 적립분)`, W(r.payable13))}
      ${brow(`익월 시책 지급 (${r.earnMonthForDamageCampaign} 적립분)`, W(r.payableDamageCampaign))}${brow(`현재 BP (${r.productionMonth} 입력분)`, W(r.paidBP))}
      ${brow(`유지수수료 (${r.productionMonth} 유지CANP×1%)`, W(r.maintenanceFee))}${r.payableStreak ? brow('연속가동 등 시상 (이번 달 지급분)', W(r.payableStreak)) : ''}${brow('기타 조정', W(p.extraAdd))}
      ${brow('세전 합계', W(r.grossSalary), 1)}${brow('원천징수 3.3%', '-' + W(r.taxAmount))}${brow('세후 실지급액', W(r.netSalary), 1)}
      <div class="muted" style="font-size:11px;margin-top:8px">※ 생명사수당·손보수당·BP·유지수수료는 전월(${r.productionMonth}) 값이 이번 달에 지급돼요. 이번 달 급여가 이상하면 전월로 바꿔서 수당율·BP를 확인해 보세요.</div></div>
    <div class="card"><h2>이번 달 새로 적립된 시책</h2>
      <div class="muted" style="font-size:12px">자동계산이 기본이고, 실제와 다르면 직접 고쳐서 저장할 수 있어요. 아래 지급 시점에 지급돼요.</div>
      <label>13회차 적립 (${m} → ${SAL.shiftMonth(m, SAL.WEEK13_PAY_DELAY)} 지급 예정)</label><input id="ov13" inputmode="numeric" value="${r.earned13ThisMonth}" />
      <div class="muted" style="font-size:11px">자동계산값: ${W(r.earned13Auto)}${r.has13Override ? ' · <span style="color:var(--warn)">직접 수정됨</span>' : ''}</div>
      <label>익월 시책 적립 (${m} → ${SAL.shiftMonth(m, SAL.DAMAGE_CAMPAIGN_PAY_DELAY)} 지급 예정)</label><input id="ovDmg" inputmode="numeric" value="${r.earnedDamageCampaignThisMonth}" />
      <div class="muted" style="font-size:11px">자동계산값: ${W(r.earnedDamageCampaignAuto)}${r.hasDmgOverride ? ' · <span style="color:var(--warn)">직접 수정됨</span>' : ''}</div>
      <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" id="ovSave" style="flex:1">이 값으로 저장</button><button class="btn ghost" id="ovReset" style="flex:1">자동계산으로</button></div></div>
    <div class="card"><h2>시책 적립·지급 누적 현황</h2><div id="campHist"></div></div>`;
  // 누적 현황
  const hist = SAL.campaignHistory(m);
  $('campHist').innerHTML = hist.length ? `<div class="muted" style="font-size:11px;margin-bottom:6px">누적 칸은 적립됐지만 아직 지급되지 않은 잔액이에요. 지급되면 자동으로 빠져요.</div><div class="scroll"><table><thead><tr><th>적립월</th><th class="num">13회차</th><th>지급월</th><th class="num">익월시책</th><th>지급월</th><th class="num">13회차 잔액</th><th class="num">익월 잔액</th></tr></thead><tbody>${hist.map(h => `<tr><td>${h.month}</td><td class="num">${W(h.e13)}</td><td>${h.pay13Month}${h.paid13 ? ' <span class="tag t-sub">지급됨</span>' : ''}</td><td class="num">${W(h.eDmg)}</td><td>${h.payDmgMonth}${h.paidDmg ? ' <span class="tag t-sub">지급됨</span>' : ''}</td><td class="num">${W(h.bal13)}</td><td class="num">${W(h.balDmg)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">시책 적립 내역이 없어요.</div>';
  // 목표 달성 차트
  const pct = (a, t) => t > 0 ? Math.round(a / t * 100) : 0;
  const ach = [pct(r.totalLifeCount, p.targetLifeCount), pct(r.totalCanp, p.targetCanp), pct(r.totalDamage, p.targetDamagePremium)];
  if (S.tgChart) S.tgChart.destroy();
  S.tgChart = new Chart($('tgChart'), { type: 'bar', data: { labels: ['생보건수', 'CANP', '손보월납'], datasets: [{ data: ach.map(v => Math.min(v, 100)), raw: ach, backgroundColor: ach.map((v, i) => v >= 100 ? '#149a63' : ['#0d1220', '#1e3f86', '#e0982d'][i]), borderRadius: 4 }] },
    options: { indexAxis: 'y', responsive: true, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => c.dataset.raw[c.dataIndex] + '% 달성' } } }, scales: { x: { min: 0, max: 100, ticks: { stepSize: 25, callback: v => v + '%' } } } } });
  // 저장들
  const key = `me_${m}`;
  $('miSave').onclick = async () => {
    const o = Object.assign({}, SAL.ST.memberParams[key] || {});
    document.querySelectorAll('.mi').forEach(i => { const v = Number(String(i.value).replace(/[^\d.-]/g, '')) || 0;
      if (i.dataset.k === 'commissionRate' && mi.commissionAuto && !mi.commissionManual && v === mi.commissionAuto.rate) { delete o.commissionRate; return; }  // 자동값 그대로면 고정하지 않음
      if (i.dataset.ov === 'true') o[i.dataset.k + 'Override'] = v; else o[i.dataset.k] = v; });
    SAL.ST.memberParams[key] = o; if (await saveSalary()) { toast('저장했어요'); viewSalary(); }
  };
  if ($('crAuto')) $('crAuto').onclick = async (e) => { e.preventDefault(); const o = Object.assign({}, SAL.ST.memberParams[key] || {}); delete o.commissionRate; SAL.ST.memberParams[key] = o; if (await saveSalary()) { toast('수당율을 분기 자동으로 돌렸어요'); viewSalary(); } };
  $('miReset').onclick = async () => { const o = Object.assign({}, SAL.ST.memberParams[key] || {}); delete o.premiumOverride; delete o.canpOverride; delete o.damagePremiumOverride; SAL.ST.memberParams[key] = o; if (await saveSalary()) { toast('자동값으로 되돌렸어요'); viewSalary(); } };
  if ($('tgSave')) $('tgSave').onclick = async () => {
    const o = Object.assign({}, (S.ownMonthly || {})[key] || {});
    document.querySelectorAll('.tg').forEach(i => { o[i.dataset.k] = (Number(String(i.value).replace(/[^\d.-]/g, '')) || 0) * (Number(i.dataset.u) || 1); });
    S.ownMonthly = S.ownMonthly || {}; S.ownMonthly[key] = o; mergeTargets(); if (await saveSalary()) { toast('목표를 저장했어요'); viewSalary(); }
  };
  $('ovSave').onclick = async () => { const o = Object.assign({}, SAL.ST.memberParams[key] || {}); o.earned13Override = Number($('ov13').value) || 0; o.earnedDamageCampaignOverride = Number($('ovDmg').value) || 0; SAL.ST.memberParams[key] = o; if (await saveSalary()) { toast('시책 적립액을 저장했어요'); viewSalary(); } };
  $('ovReset').onclick = async () => { const o = Object.assign({}, SAL.ST.memberParams[key] || {}); delete o.earned13Override; delete o.earnedDamageCampaignOverride; SAL.ST.memberParams[key] = o; if (await saveSalary()) { toast('자동계산으로 되돌렸어요'); viewSalary(); } };
}

/* 썸머·윈터 등 시즌 트래커 (관리자가 기준안 입력) */
async function seasonHtml(){
  const today = iso(new Date());
  const { data } = await sb.from('award_events').select('*').eq('kind', 'season').eq('active', true).order('period_from');
  const ev = (data || []).filter(e => e.period_to >= today && iso(addD(new Date(e.period_from), -45)) <= today);
  if (!ev.length) return '';
  const out = [];
  for (const e of ev){
    const rows = await perf({ from: e.period_from, to: e.period_to });
    const m0 = rows.find(x => x.member_id === who().id) || { cnt: 0, cmip: 0, canp: 0 };
    const ex = S.withExp ? expSum(e.period_from, e.period_to) : { cnt: 0, cmip: 0, canp: 0 };
    const m = { cnt: Number(m0.cnt) + ex.cnt, cmip: Number(m0.cmip) + ex.cmip, canp: Number(m0.canp) + ex.canp };
    const tiers = (e.config?.tiers || []).slice().sort((a, b) => (a.canp || 0) - (b.canp || 0));
    const ok = (t) => (!t.canp || m.canp >= t.canp) && (!t.cmip || m.cmip >= t.cmip) && (!t.cnt || m.cnt >= t.cnt);
    const got = tiers.filter(ok).pop(); const next = tiers.find(t => !ok(t));
    const started = e.period_from <= today;
    const daysLeft = Math.max(0, daysBetween(today, e.period_to) + 1);
    out.push(`<div class="card"><h2>${esc(e.name)} <span class="muted">${e.period_from.slice(5)} ~ ${e.period_to.slice(5)}${started ? ` · ${daysLeft}일 남음` : ' · 시작 전'}</span></h2>
      <div class="kpi"><div><b>${won(m.canp)}</b><span>CANP</span></div><div><b>${won(m.cmip)}</b><span>CMIP</span></div><div><b>${m.cnt}</b><span>건수</span></div></div>${ex.cnt ? `<div class="exp-note">예상 ${ex.cnt}건 · CANP ${won(ex.canp)} 포함</div>` : ''}
      <div style="margin-top:10px">${tiers.map(t => { const pct = t.canp ? Math.min(100, Math.round(m.canp / t.canp * 100)) : (ok(t) ? 100 : 0); return `
        <div style="margin:6px 0"><div class="row-b"><b>${ok(t) ? '<span class="ok-dot"></span>' : ''}${esc(t.name)}</b><span class="muted" style="font-size:12px">${[t.canp ? 'CANP ' + won(t.canp) : '', t.cmip ? 'CMIP ' + won(t.cmip) : '', t.cnt ? t.cnt + '건' : ''].filter(Boolean).join(' · ')}${t.prize ? ' → ' + esc(t.prize) : ''}</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div></div>`; }).join('')}</div>
      <div class="muted" style="margin-top:6px">${got ? `<b>${esc(got.name)}</b> 달성! ` : ''}${next ? `${esc(next.name)}까지 ${[next.canp && m.canp < next.canp ? 'CANP ' + won(next.canp - m.canp) : '', next.cmip && m.cmip < next.cmip ? 'CMIP ' + won(next.cmip - m.cmip) : '', next.cnt && m.cnt < next.cnt ? (next.cnt - m.cnt) + '건' : ''].filter(Boolean).join(' · ')} 남았어요.` : (tiers.length ? '최고 단계 달성' : '기준안이 아직 없어요.')}</div></div>`);
  }
  return out.join('');
}
function seasonAdminHtml(){
  if (!(S.me.is_owner || S.me.grade === 'BM')) return '';
  const y = new Date().getFullYear(), mo = new Date().getMonth() + 1;
  const sug = mo >= 11 || mo <= 2 ? { n: `${mo >= 11 ? y + 1 : y} 윈터`, f: `${mo >= 11 ? y + 1 : y}-01-01`, t: `${mo >= 11 ? y + 1 : y}-02-28` } : { n: `${y} 썸머`, f: `${y}-07-01`, t: `${y}-08-31` };
  return `<div class="card"><h2>시즌 기준안 (썸머·윈터)</h2>
    <div id="seasonList" class="muted">불러오는 중…</div>
    <label>이름</label><input id="seName" value="${sug.n}" />
    <div style="display:flex;gap:8px"><div style="flex:1"><label>시작</label><input id="seFrom" type="date" value="${sug.f}" /></div><div style="flex:1"><label>끝</label><input id="seTo" type="date" value="${sug.t}" /></div></div>
    <label>단계 (한 줄에 하나: 이름, CANP, CMIP, 건수, 시상)</label>
    <textarea id="seTiers" rows="5" placeholder="예)\n1단계, 6000000, 1500000, , 상금 50만\n2단계, 10000000, 2500000, , 해외연수\n금액은 숫자만, 없는 칸은 비워 두세요"></textarea>
    <button class="btn block" id="seSave">기준안 저장</button>
    <div class="muted" style="margin-top:6px">저장하면 기간 시작 45일 전부터 모든 FC의 '홈' 화면에 목표와 남은 금액이 떠요.</div></div>`;
}
function parseTiers(txt){
  return txt.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const p = l.split(/[,\t]/).map(x => x.trim()); const num = (x) => Number(String(x || '').replace(/[^\d]/g, '')) || null;
    return { name: p[0], canp: num(p[1]), cmip: num(p[2]), cnt: num(p[3]), prize: p.slice(4).join(', ') || null };
  }).filter(t => t.name && (t.canp || t.cmip || t.cnt));
}
async function bindSeasonAdmin(){
  if (!$('seasonList')) return;
  const { data } = await sb.from('award_events').select('*').eq('kind', 'season').order('period_from', { ascending: false });
  $('seasonList').innerHTML = (data || []).length ? data.map(e => `<div class="row-b" style="margin:4px 0"><span><b>${esc(e.name)}</b> ${e.period_from.slice(5)}~${e.period_to.slice(5)} · ${(e.config?.tiers || []).length}단계${e.active ? '' : ' (꺼짐)'}</span><span><button class="chip" data-se-edit="${e.id}">수정</button> <button class="chip" data-se-off="${e.id}" data-on="${e.active ? 1 : 0}">${e.active ? '끄기' : '켜기'}</button></span></div>`).join('') : '아직 없어요';
  const byId = Object.fromEntries((data || []).map(e => [e.id, e]));
  let editing = null;
  document.querySelectorAll('[data-se-edit]').forEach(b => b.onclick = () => { const e = byId[b.dataset.seEdit]; editing = e.id; $('seName').value = e.name; $('seFrom').value = e.period_from; $('seTo').value = e.period_to; $('seTiers').value = (e.config?.tiers || []).map(t => [t.name, t.canp || '', t.cmip || '', t.cnt || '', t.prize || ''].join(', ')).join('\n'); $('seSave').textContent = '수정 저장'; });
  document.querySelectorAll('[data-se-off]').forEach(b => b.onclick = async () => { await sb.from('award_events').update({ active: b.dataset.on !== '1' }).eq('id', b.dataset.seOff); bindSeasonAdmin(); });
  $('seSave').onclick = async () => {
    const tiers = parseTiers($('seTiers').value);
    if (!tiers.length) return toast('단계를 한 줄 이상 넣어 주세요');
    const row = { kind: 'season', name: $('seName').value.trim() || '시즌', period_from: $('seFrom').value, period_to: $('seTo').value, config: { tiers }, active: true };
    const { error } = editing ? await sb.from('award_events').update(row).eq('id', editing) : await sb.from('award_events').insert(row);
    if (error) return toast('저장 실패: ' + error.message);
    toast('기준안을 저장했어요'); $('seTiers').value = ''; $('seSave').textContent = '기준안 저장'; editing = null; bindSeasonAdmin();
  };
}

/* 도구: 보험사 전산 · (청구서·동의서는 다음 버전) */
async function loadInsOverrides(){ if (S.insOv) return; const { data } = await sb.from('branch_settings').select('value').eq('key', 'insurer_links').maybeSingle(); S.insOv = (data && data.value) || {}; }
/* ---------------- 공유 (카톡·문자) ---------------- */
async function shareText(text){   // true = 보냈거나 복사함, false = 사용자가 취소
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast('안내 문구를 복사했어요. 카톡이나 문자에 붙여넣어 보내 주세요'); } catch (_) { prompt('아래 문구를 복사해서 보내 주세요', text); } };
  try { if (navigator.share) await navigator.share({ text }); else await copy(); }
  catch (e){ if (e && e.name === 'AbortError') return false; await copy(); }
  return true;
}

/* ---------------- 가망고객 (leads) ----------------
   등록 → 📞 전화(TA +1 · 기록) → 앱으로 돌아오면 결과(부재·통화·약속·상담·계약·종료) → 다음 연락일 */
const LEAD_STAGES = [['new', '새 고객', 't-sub'], ['called', '연락 시도', 't-sub'], ['talked', '통화함', 't-warn'], ['appt', '약속', 't-ok'], ['consult', '상담', 't-ok'], ['won', '계약', 't-ok'], ['lost', '종료', 't-sub']];
const stageOf = (k) => LEAD_STAGES.find(s => s[0] === k) || LEAD_STAGES[0];
const LEAD_SRC = ['직접', '소개', '지인', '기존고객', '실손', '자동차', '정보전달', '누수담보', '개척', 'DB'];
const LOG_KINDS = [['noanswer', '부재'], ['talk', '통화함'], ['appt', '약속 잡음'], ['consult', '상담함'], ['won', '계약!'], ['lost', '안 함'], ['msg', '문자·카톡'], ['memo', '메모만']];
const LOG_LABEL = Object.fromEntries([['call', '전화'], ...LOG_KINDS]);
const telNo = (p) => String(p || '').replace(/[^0-9+]/g, '');
const fmtAppt = (t) => { const x = new Date(t); return `${x.getMonth() + 1}/${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
const localDT = (t) => { const x = t ? new Date(t) : new Date(); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
async function addTA(n){ const d = await loadDay(S.me.id, iso(new Date())); d.ta_done = Math.max(0, (d.ta_done || 0) + n); return saveDay(d); }
async function leadLog(id, kind, note){ const { error } = await sb.from('lead_logs').insert({ lead_id: id, kind, note: note || null }); if (error) toast('기록 실패: ' + error.message); return !error; }
async function loadLeads(mid){
  const all = []; for (let i = 0; i < 5; i++){ const r = await sb.from('leads').select('*').eq('member_id', mid).order('updated_at', { ascending: false }).range(i * 1000, i * 1000 + 999);
    if (r.error){ toast('불러오기 실패: ' + r.error.message); break; } all.push(...r.data); if (r.data.length < 1000) break; }
  return all;
}
async function leadUpsertRef(ref, row){   // 실손·자동차 등에서 담기 (같은 ref 는 하나만)
  const { data: ex } = await sb.from('leads').select('*').eq('member_id', S.me.id).eq('ref', ref).maybeSingle();
  if (ex) return ex;
  const { data, error } = await sb.from('leads').insert(Object.assign({ ref }, row)).select().single();
  if (error){ toast('담기 실패: ' + error.message); return null; } return data;
}
/* 오래 연락 안 한 가망고객도 오늘 연락 목록에 (2026-12-05 지점원 의견 'C그룹 후속'): 다음 연락일이 없고 마지막 연락이 A 7일·B 14일·C 30일·등급 없음 21일 넘음 */
const LEAD_STALE = { A: 7, B: 14, C: 30 };
const leadStale = (x, today) => !['won', 'lost'].includes(x.stage) && !x.next_at && x.last_at && daysBetween(String(x.last_at).slice(0, 10), today) >= (LEAD_STALE[x.grade] || 21);
const leadDue = (x, today) => !['won', 'lost'].includes(x.stage) && ((x.next_at && x.next_at <= today) || (!x.next_at && !x.last_at) || (x.appt_at && iso(new Date(x.appt_at)) === today) || leadStale(x, today));
function leadCard(x){
  const st = stageOf(x.stage), today = iso(new Date());
  const late = x.next_at && x.next_at < today && !['won', 'lost'].includes(x.stage);
  return `<div class="card" style="padding:12px 14px"><div class="row-b" style="align-items:flex-start">
    <div style="min-width:0;flex:1" data-lopen="${x.id}"><b>${esc(x.name)}</b> <span class="tag ${st[2]}">${st[1]}</span>${x.grade ? ` <span class="tag t-sub">${x.grade}</span>` : ''}
      <div class="muted" style="font-size:12px;margin-top:2px">${esc(x.source)}${x.phone ? ' · ' + esc(fmtPhone(x.phone)) : ''}${x.calls ? ` · 전화 ${x.calls}회` : ''}${x.appt_at && ['appt', 'consult'].includes(x.stage) ? ` · <b style="color:var(--ok)">약속 ${fmtAppt(x.appt_at)}</b>` : ''}</div>
      ${x.next_at && !['won', 'lost'].includes(x.stage) ? `<div style="font-size:12px;margin-top:2px;color:${late ? 'var(--bad)' : 'var(--sub)'}">다음 연락 ${kDate(x.next_at)}${late ? ' (지남)' : x.next_at === today ? ' (오늘)' : ''}</div>` : ''}
      ${x.memo ? `<div class="muted" style="font-size:12px;margin-top:4px;white-space:pre-line;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${esc(x.memo)}</div>` : ''}</div>
    ${mine() ? `<div style="display:flex;gap:6px;flex-shrink:0;margin-left:8px">${x.phone ? `<a class="btn small" href="tel:${telNo(x.phone)}" data-call="${x.id}" aria-label="전화 걸기">${ic('phone', 16)}</a>` : ''}<button class="btn small ghost" data-lopen="${x.id}">기록</button></div>` : ''}</div></div>`;
}
function bindLeadCalls(root, after){
  root.querySelectorAll('[data-call]').forEach(a => a.onclick = () => {   // 기본 동작(전화 앱 열기)은 그대로
    const id = a.dataset.call; S.callPending = { id, at: Date.now(), after };
    addTA(1).catch(() => {}); leadLog(id, 'call');
    setTimeout(() => { if (S.callPending && S.callPending.id === id && document.visibilityState === 'visible' && Date.now() - S.callPending.at > 3500) leadSheet(id, after, true); }, 4000);
  });
  root.querySelectorAll('[data-lopen]').forEach(b => b.onclick = () => (typeof MEET !== 'undefined' && mine()) ? MEET.open({ leadId: b.dataset.lopen }) : leadSheet(b.dataset.lopen, after, false));   // 2026-12-05: 고객 한 명 화면으로
}
document.addEventListener('visibilitychange', () => {   // 통화 끝나고 앱으로 돌아오면 결과 묻기
  const p = S && S.callPending; if (!p || document.visibilityState !== 'visible') return;
  if (Date.now() - p.at > 2500 && !document.getElementById('ldSheet')) leadSheet(p.id, p.after, true);
});
async function leadSheet(id, after, fromCall){
  if (fromCall) S.callPending = null;
  const [{ data: x }, { data: logs }] = await Promise.all([
    sb.from('leads').select('*').eq('id', id).maybeSingle(),
    sb.from('lead_logs').select('*').eq('lead_id', id).order('at', { ascending: false }).limit(30)]);
  if (!x) return toast('고객을 찾을 수 없어요');
  const edit = x.member_id === S.me.id;
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  const plus = (n) => iso(addD(new Date(), n));
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true">
    <div class="row-b"><h2 style="margin:0">${esc(x.name)} <span class="tag ${stageOf(x.stage)[2]}">${stageOf(x.stage)[1]}</span></h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
    <div class="muted" style="font-size:12px;margin-top:2px">${esc(x.source)}${x.phone ? ' · ' + esc(fmtPhone(x.phone)) : ''} · 전화 ${x.calls}회</div>
    ${edit ? `<div style="margin-top:14px"><b>${fromCall ? '통화 어떠셨어요?' : '기록 남기기'}</b>
      <div class="seg" style="margin-top:8px" id="ldKinds">${LOG_KINDS.map(([k, l]) => `<button data-k="${k}">${l}</button>`).join('')}</div>
      <div id="ldApptW" class="hidden"><label>약속 일시</label><input type="datetime-local" id="ldAppt" value="${localDT(x.appt_at || addD(new Date(), 2))}" /></div>
      <label>다음 연락일</label><input type="date" id="ldNext" value="${x.next_at || ''}" />
      <div class="seg" style="margin-top:6px">${[['내일', 1], ['3일 뒤', 3], ['1주 뒤', 7], ['한 달 뒤', 30], ['없음', 0]].map(([l, n]) => `<button data-nx="${n}">${l}</button>`).join('')}</div>
      <label>메모 (이번 연락)</label><textarea id="ldNote" rows="2" placeholder="예: 다음 주 화요일 퇴근 후 통화 원함"></textarea>
      <button class="btn block" id="ldSave" style="margin-top:10px">저장</button></div>` : ''}
    <details style="margin-top:14px" ${edit && !fromCall ? '' : ''}><summary class="sub">고객 정보${edit ? ' 고치기' : ''}</summary>
      <label>이름</label><input id="ldName" value="${esc(x.name)}" ${edit ? '' : 'disabled'} />
      <label>휴대폰</label><input id="ldPhone" inputmode="tel" value="${esc(x.phone || '')}" ${edit ? '' : 'disabled'} />
      <div style="display:flex;gap:8px"><div style="flex:1"><label>경로</label><select id="ldSrc" ${edit ? '' : 'disabled'}>${[...new Set([x.source, ...LEAD_SRC])].map(s => `<option ${s === x.source ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
        <div style="flex:1"><label>등급</label><select id="ldGrade" ${edit ? '' : 'disabled'}>${['', 'A', 'B', 'C'].map(g => `<option value="${g}" ${g === (x.grade || '') ? 'selected' : ''}>${g || '-'}</option>`).join('')}</select></div></div>
      <label>생일</label><input type="date" id="ldBday" value="${x.birthday || ''}" ${edit ? '' : 'disabled'} />
      <label>고객 메모</label><textarea id="ldMemo" rows="3" ${edit ? '' : 'disabled'}>${esc(x.memo || '')}</textarea>
      ${edit ? `<div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost" style="flex:2" id="ldInfo">정보 저장</button><button class="btn ghost" style="flex:1;color:var(--bad)" id="ldDel">삭제</button></div>` : ''}</details>
    <div style="margin-top:14px"><b>연락 기록</b>${(logs || []).length ? (logs || []).map(l => `<div class="row-b" style="padding:6px 0;border-bottom:1px solid var(--line);font-size:13px"><span>${LOG_LABEL[l.kind] || l.kind}${l.note ? ` <span class="muted">· ${esc(l.note)}</span>` : ''}</span><span class="muted" style="flex-shrink:0;margin-left:8px">${fmtAppt(l.at)}</span></div>`).join('') : '<div class="muted" style="font-size:13px;margin-top:6px">아직 기록이 없어요</div>'}</div></div>`;
  document.body.appendChild(d);
  const close = () => { d.remove(); };
  $('ldX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  const done = () => { close(); S.leadCache = null; if (typeof after === 'function') after(); };
  if (!edit) return;
  let kind = null;
  const defNext = { noanswer: 1, talk: 7, appt: 0, consult: 7, won: 0, lost: 0, msg: 3, memo: null };
  d.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
    kind = kind === b.dataset.k ? null : b.dataset.k;
    d.querySelectorAll('[data-k]').forEach(y => y.classList.toggle('on', y.dataset.k === kind));
    $('ldApptW').classList.toggle('hidden', kind !== 'appt');
    if (kind && defNext[kind] !== null) $('ldNext').value = defNext[kind] ? plus(defNext[kind]) : (kind === 'appt' ? $('ldAppt').value.slice(0, 10) : '');
  });
  d.querySelectorAll('[data-nx]').forEach(b => b.onclick = () => { const n = Number(b.dataset.nx); $('ldNext').value = n ? plus(n) : ''; });
  $('ldSave').onclick = async () => {
    const note = $('ldNote').value.trim();
    if (!kind && !note) return toast('결과를 고르거나 메모를 적어 주세요');
    const upd = { next_at: $('ldNext').value || null, updated_at: new Date().toISOString() };
    if (kind === 'appt' && $('ldAppt').value) upd.appt_at = new Date($('ldAppt').value).toISOString();
    const { error } = await sb.from('leads').update(upd).eq('id', x.id); if (error) return toast('저장 실패: ' + error.message);
    if (!(await leadLog(x.id, kind || 'memo', note))) return;
    toast(kind === 'won' ? '축하해요! 계약으로 옮겼어요' : '기록했어요'); done();
  };
  $('ldInfo').onclick = async () => {
    const nm = $('ldName').value.trim(); if (!nm) return toast('이름을 넣어 주세요');
    const { error } = await sb.from('leads').update({ name: nm, phone: telNo($('ldPhone').value) || null, source: $('ldSrc').value, grade: $('ldGrade').value || null,
      birthday: $('ldBday').value || null, memo: $('ldMemo').value.trim() || null, updated_at: new Date().toISOString() }).eq('id', x.id);
    if (error) return toast('저장 실패: ' + error.message); toast('저장했어요'); done();
  };
  $('ldDel').onclick = async () => { if (!confirm(`'${x.name}' 고객을 지울까요? 연락 기록도 함께 지워져요.`)) return;
    const { error } = await sb.from('leads').delete().eq('id', x.id); if (error) return toast('삭제 실패: ' + error.message); toast('지웠어요'); done(); };
}
function leadAddSheet(after, pre){
  pre = pre || {};
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">가망고객 추가</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
    <label>이름 *</label><input id="laName" autocomplete="off" value="${esc(pre.name || '')}" />
    <label>휴대폰</label><input id="laPhone" inputmode="tel" autocomplete="off" placeholder="010-0000-0000" />
    <div style="display:flex;gap:8px"><div style="flex:1"><label>경로</label><select id="laSrc">${LEAD_SRC.map(s => `<option ${s === (pre.source || '직접') ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div style="flex:1"><label>등급</label><select id="laGrade"><option value="">-</option><option>A</option><option>B</option><option>C</option></select></div></div>
    <label>처음 연락일</label><input type="date" id="laNext" value="${iso(new Date())}" />
    <label>메모</label><textarea id="laMemo" rows="2" placeholder="예: 김OO님 소개, 자녀 보험 관심">${esc(pre.memo || '')}</textarea>
    <button class="btn block" id="laSave" style="margin-top:12px">추가</button></div>`;
  document.body.appendChild(d);
  const close = () => d.remove(); $('ldX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  $('laName').focus();
  $('laSave').onclick = async () => {
    const nm = $('laName').value.trim(); if (!nm) return toast('이름을 넣어 주세요');
    const { error } = await sb.from('leads').insert({ name: nm, phone: telNo($('laPhone').value) || null, source: $('laSrc').value, grade: $('laGrade').value || null,
      next_at: $('laNext').value || null, memo: $('laMemo').value.trim() || null });
    if (error) return toast('추가 실패: ' + error.message);
    toast('추가했어요'); close(); if (typeof after === 'function') after();
  };
}
async function viewLeads(){
  const box = $('leadView'); if (!box) return; const edit = mine(), me = who();
  const today = iso(new Date()), now = new Date(), m0 = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const [L, lg] = await Promise.all([loadLeads(me.id), sb.from('lead_logs').select('kind').eq('member_id', me.id).gte('at', m0).then(r => r.data || [])]);
  if (!$('leadView')) return;
  const cnt = (k) => lg.filter(x => x.kind === k).length;
  const open = L.filter(x => !['won', 'lost'].includes(x.stage));
  const due = open.filter(x => leadDue(x, today)).sort((a, b) => (a.next_at || '0').localeCompare(b.next_at || '0'));
  const F = { due: ['오늘 연락', due], open: ['진행 중', open], appt: ['약속·상담', open.filter(x => ['appt', 'consult'].includes(x.stage)).sort((a, b) => (a.appt_at || '').localeCompare(b.appt_at || ''))],
    won: ['계약', L.filter(x => x.stage === 'won')], lost: ['종료', L.filter(x => x.stage === 'lost')], all: ['전체', L] };
  S.leadF = S.leadF || 'due'; if (!F[S.leadF]) S.leadF = 'due';
  const q = (S.leadQ || '').trim().replace(/\s/g, '');
  const list = q ? L.filter(x => `${x.name}${x.phone || ''}${x.memo || ''}${x.source}`.replace(/\s/g, '').includes(q)) : F[S.leadF][1];
  const rate = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';
  box.innerHTML = `<div class="card"><div class="card-h"><h2>${now.getMonth() + 1}월 가망고객 흐름</h2><span class="sub">진행 중 ${open.length}명</span></div>
      <div class="funnel">${[['call', '전화'], ['talk', '통화'], ['appt', '약속'], ['consult', '상담'], ['won', '계약']].map(([k, l]) => `<div><b>${cnt(k)}</b><span>${l}</span></div>`).join('<i>›</i>')}</div>
      <div class="foot">${cnt('call') ? `통화 연결 ${rate(cnt('talk'), cnt('call'))} · 약속 전환 ${rate(cnt('appt'), cnt('talk'))} · 계약 전환 ${rate(cnt('won'), cnt('consult') || cnt('appt'))}` : '고객 옆 전화 버튼을 누르면 전화가 걸리면서 오늘 TA도 +1 돼요'}</div></div>
    <div class="card" style="padding:10px 12px"><input id="ldQ" type="search" placeholder="이름·번호·메모로 찾기" value="${esc(S.leadQ || '')}" autocomplete="off" />${edit ? `<div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost" id="ldImp" style="flex:1">주소록에서 가져오기</button><button class="btn" id="ldAdd" style="flex:1">고객 직접 추가</button></div>` : ''}</div>
    ${q ? `<div class="muted" style="margin:0 4px 8px">'${esc(S.leadQ)}' 찾은 결과 ${list.length}명</div>` : `<div class="seg">${Object.entries(F).map(([k, [l, a]]) => `<button data-lf="${k}" class="${S.leadF === k ? 'on' : ''}">${l} ${a.length}</button>`).join('')}</div>`}
    ${list.length ? list.slice(0, 300).map(leadCard).join('') + (list.length > 300 ? `<div class="muted" style="text-align:center">300명까지만 보여요. 검색해 주세요</div>` : '')
      : `<div class="card"><div class="empty">${S.leadF === 'due' && !q ? '오늘 연락할 고객이 없어요' : '해당 고객이 없어요'}${edit && !L.length ? '<br><span class="sub">+ 고객으로 추가하거나, 계약관리 › 실손 5세대에서 담아 보세요</span>' : ''}</div></div>`}`;
  box.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => { S.leadF = b.dataset.lf; viewLeads(); });
  const qi = $('ldQ'); qi.oninput = () => { S.leadQ = qi.value; clearTimeout(viewLeads._t); viewLeads._t = setTimeout(() => { viewLeads().then(() => { const n = $('ldQ'); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 250); };
  if ($('ldAdd')) $('ldAdd').onclick = () => leadAddSheet(viewLeads);
  if ($('ldImp')) $('ldImp').onclick = () => importContacts(viewLeads);
  bindLeadCalls(box, viewLeads);
}
async function renderLeadToday(el){
  if (!el) return; const today = iso(new Date());
  const { data } = await sb.from('leads').select('*').eq('member_id', S.me.id).not('stage', 'in', '(won,lost)').or(`next_at.lte.${today},next_at.is.null,appt_at.gte.${today}`).limit(500);
  const rows = (data || []).filter(x => leadDue(x, today));
  const appts = rows.filter(x => x.appt_at && iso(new Date(x.appt_at)) === today);
  if (!rows.length){ el.innerHTML = ''; return; }
  const top = rows.sort((a, b) => (b.appt_at ? 1 : 0) - (a.appt_at ? 1 : 0) || (a.next_at || '0').localeCompare(b.next_at || '0')).slice(0, 3);
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--navy)"><div class="row-b"><b>오늘 연락할 가망고객 ${rows.length}명</b>${appts.length ? `<span class="tag t-ok">오늘 약속 ${appts.length}</span>` : ''}</div>
    ${top.map(x => `<div class="row-b" style="padding:8px 0;border-bottom:1px solid var(--line)"><div data-lopen="${x.id}" style="flex:1;min-width:0"><b>${esc(x.name)}</b> <span class="tag ${stageOf(x.stage)[2]}">${stageOf(x.stage)[1]}</span><div class="muted" style="font-size:12px">${esc(x.source)}${leadStale(x, today) ? ` · <b style="color:var(--bad)">${daysBetween(String(x.last_at).slice(0, 10), today)}일 연락 없음</b>` : ''}${x.appt_at && iso(new Date(x.appt_at)) === today ? ` · 약속 ${fmtAppt(x.appt_at)}` : ''}</div></div>
      ${x.phone ? `<a class="btn small" href="tel:${telNo(x.phone)}" data-call="${x.id}" aria-label="전화 걸기">${ic('phone', 16)}</a>` : `<button class="btn small ghost" data-lopen="${x.id}">기록</button>`}</div>`).join('')}
    <button class="btn ghost block" id="goLeads" style="margin-top:10px">가망고객 모두 보기</button></div>`;
  $('goLeads').onclick = () => { S.homeView = 'cust'; S.leadF = 'due'; viewHome(); };
  bindLeadCalls(el, () => viewToday());
}

/* ---------------- 실손 5세대 전환 대상 ----------------
   4세대(2021.7~2026.5.5 가입): 5년마다 재가입 → 재가입 시 5세대(2026.5.6 출시)로 바뀜
   1·2세대 중 2013.3 이전 가입(재가입 조건 없음): 2026.11부터 5세대 계약전환 할인 */
const SIL_RE = /실손|실비/;
const silGen = (d) => !d ? 0 : d >= '2026-05-06' ? 5 : d >= '2021-07-01' ? 4 : d >= '2017-04-01' ? 3 : d >= '2009-10-01' ? 2 : 1;
const addY = (d, n) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
function silsonRows(P){
  const today = iso(new Date()), out = [];
  for (const x of P){
    if (!SIL_RE.test(x.product || '') || !['정상', '부활'].includes(x.status) || !x.contract_date) continue;
    const g = silGen(x.contract_date);
    if (g === 4){ const r = addY(x.contract_date, 5); out.push({ x, g, rejoin: r, dl: daysBetween(today, r) }); }
    else if (g <= 2 && x.contract_date < '2013-04-01') out.push({ x, g, rejoin: null, dl: null, old: true });
  }
  return out;
}
/* 완료 표시: member_settings 'silson_done' = { 계약 id: 'YYYY-MM-DD' } (본인만 누르고, 다시 누르면 취소) */
const SIL_DONE = 'silson_done';
async function silDoneGet(mid){ const { data } = await sb.from('member_settings').select('value').eq('member_id', mid || S.me.id).eq('key', SIL_DONE).maybeSingle(); return data?.value || {}; }
async function silDoneToggle(id){
  const v = await silDoneGet(S.me.id); const undo = !!v[id];
  if (undo) delete v[id]; else v[id] = iso(new Date());
  const { error } = await sb.from('member_settings').upsert({ member_id: S.me.id, key: SIL_DONE, value: v });
  if (error){ toast('저장 실패: ' + error.message); return null; }
  toast(undo ? '완료를 취소했어요' : '완료로 옮겼어요 · 완료 탭에서 취소할 수 있어요'); return v;
}
const silName = (x) => x.insured_name || x.contractor_name || '고객';
const ym = (d) => `${d.slice(0, 4)}년 ${Number(d.slice(5, 7))}월`;
function silMsg(r){
  const me = S.me, nm = silName(r.x);
  const body = r.old ? `초기 실손에 가입하신 고객님께는 지난 11월부터 5세대 실손으로 계약을 바꾸시면 일정 기간 보험료를 할인해 드리는 제도가 시행되고 있어요.
지금 실손을 그대로 두시는 게 나은지, 바꾸시는 게 나은지 고객님 병원 이용에 맞춰 비교해 드릴게요.`
    : r.dl >= 0 ? `고객님의 실손보험이 ${ym(r.rejoin)}에 5년 재가입 시기를 맞아, 이후에는 5세대 실손 기준으로 바뀌게 돼요.
5세대는 보험료가 낮아지는 대신 비중증 비급여(도수치료 등) 보장 기준이 달라져서, 지금 보장과 한번 비교해 보시면 좋겠습니다.`
    : `고객님의 실손보험이 ${ym(r.rejoin)} 재가입으로 5세대 실손으로 바뀌었어요.
보험료는 낮아졌지만 비중증 비급여(도수치료 등) 보장 기준이 달라져서, 달라진 부분을 한번 점검해 드리면 좋겠습니다.`;
  return `안녕하세요, ${nm} 고객님. ${me.name} 설계사입니다.\n${body}\n편하실 때 5분만 시간 내주시면 정리해 드릴게요.${me.phone ? ` (${fmtPhone(me.phone)})` : ''}`;
}
async function silToLead(r){
  const x = r.x;
  return leadUpsertRef('silson:' + x.id, { name: silName(x), source: '실손', next_at: iso(new Date()),
    memo: r.old ? `초기 실손(${x.contract_date.slice(0, 7)} 가입) · 5세대 계약전환 할인 안내 · ${x.insurer}` : `4세대 실손 재가입 ${r.rejoin} → 5세대 · ${x.insurer} ${x.product || ''}`.trim() });
}
function silCard(r, SD = {}){
  const x = r.x, nm = silName(x), dn = SD[x.id];
  const tag = dn ? `<span class="tag t-ok">완료 ${dn.slice(5).replace('-', '/')}</span>` : r.old ? '<span class="tag t-warn">전환 할인 대상</span>' : r.dl >= 0 ? `<span class="tag ${r.dl <= 60 ? 't-bad' : 't-warn'}">재가입 D-${r.dl}</span>` : `<span class="tag t-sub">5세대로 바뀜 · ${-r.dl}일 전</span>`;
  return `<div class="card" style="padding:12px 14px"><div class="row-b" style="align-items:flex-start"><div style="min-width:0;flex:1"><b>${esc(nm)}</b> ${tag}
      <div class="muted" style="font-size:12px;margin-top:2px">${x.contractor_name && x.contractor_name !== nm ? `계약자 ${esc(x.contractor_name)} · ` : ''}${esc(x.insurer)} · ${x.contract_date.replace(/-/g, '.')} 가입${r.rejoin ? ` · 재가입 ${r.rejoin.replace(/-/g, '.')}` : ''}</div>
      <div class="muted" style="font-size:12px">${esc(x.product || '')}${x.policy_no ? ` · ${esc(x.policy_no)}` : ''}</div></div>
    ${mine() ? `<div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;margin-left:8px"><button class="btn small" data-silsend="${x.id}">안내 보내기</button><button class="btn small ghost" data-sillead="${x.id}">가망고객에 담기</button><button class="btn small ${dn ? 'ghost' : 'ok'}" data-sildone="${x.id}">${dn ? '완료 취소' : '완료'}</button></div>` : ''}</div></div>`;
}
function silsonHtml(all, SD = {}){
  S.silSub = S.silSub || 'soon';
  const rows = all.filter(r => !SD[r.x.id]);
  const doneR = all.filter(r => SD[r.x.id]).sort((a, b) => SD[b.x.id].localeCompare(SD[a.x.id]));
  const soon = rows.filter(r => !r.old && r.dl >= 0 && r.dl <= 180).sort((a, b) => a.dl - b.dl);
  const passed = rows.filter(r => !r.old && r.dl < 0 && r.dl >= -365).sort((a, b) => b.dl - a.dl);
  const later = rows.filter(r => !r.old && r.dl > 180);
  const old = rows.filter(r => r.old);
  const byYear = {}; later.forEach(r => { const y = r.rejoin.slice(0, 4); byYear[y] = (byYear[y] || 0) + 1; });
  const subs = { soon: ['6개월 안 재가입', soon], passed: ['5세대로 바뀐 고객', passed], old: ['초기 실손 전환 할인', old], done: ['완료', doneR] };
  const cur = subs[S.silSub] ? S.silSub : 'soon';
  return `<div class="card"><h2>실손 5세대 전환 안내</h2>
      <div class="muted" style="font-size:12px;line-height:1.6">4세대 실손(2021.7~2026.5 가입)은 <b>5년마다 재가입</b>하고, 재가입하면 <b>5세대 실손</b>(2026.5.6 출시)으로 바뀌어요. 보험료는 낮아지지만 비중증 비급여 보장 기준이 달라져서 <b>보장 점검·보완 상담의 좋은 계기</b>예요.</div>
      <div class="kpi" style="margin-top:10px"><div><b style="color:var(--bad)">${soon.length}</b><span>6개월 안</span></div><div><b>${passed.length}</b><span>최근 1년 바뀜</span></div><div><b>${later.length}</b><span>그 뒤</span></div></div>
      ${Object.keys(byYear).length ? `<div class="foot">앞으로: ${Object.entries(byYear).sort().map(([y, n]) => `${y}년 ${n}건`).join(' · ')}</div>` : ''}
      <div class="foot">계약 상품명에 '실손'이 들어간 단독 실손만 찾아요. 종합보험 안의 실손 특약은 빠질 수 있어요.</div>
      <div class="foot">상담·전환을 마친 고객은 '완료'를 누르면 목록에서 빠지고 '완료' 탭으로 옮겨져요. 잘못 눌렀으면 거기서 '완료 취소'를 누르세요.</div></div>
    <div class="seg">${Object.entries(subs).map(([k, [l, a]]) => `<button data-ss="${k}" class="${cur === k ? 'on' : ''}">${l} ${a.length}</button>`).join('')}</div>
    ${subs[cur][1].length ? subs[cur][1].slice(0, 300).map(r => silCard(r, SD)).join('') : `<div class="card"><div class="empty">해당 고객이 없어요</div></div>`}`;
}
function bindSilson(root, rows, rerender, onSent, onDone){
  root.querySelectorAll('[data-ss]').forEach(b => b.onclick = () => { S.silSub = b.dataset.ss; rerender(); });
  const find = (id) => rows.find(r => r.x.id === id);
  root.querySelectorAll('[data-silsend]').forEach(b => b.onclick = async () => {
    const r = find(b.dataset.silsend); if (!(await shareText(silMsg(r)))) return;
    const ld = await silToLead(r); if (ld) await leadLog(ld.id, 'msg', '실손 5세대 안내');
    toast('보냈어요 · 가망고객에도 기록했어요'); if (onSent) onSent();
  });
  root.querySelectorAll('[data-sillead]').forEach(b => b.onclick = async () => {
    const ld = await silToLead(find(b.dataset.sillead)); if (ld){ toast(`${ld.name} 고객을 가망고객에 담았어요`); b.textContent = '담았어요 ✓'; b.disabled = true; }
  });
  root.querySelectorAll('[data-sildone]').forEach(b => b.onclick = async () => {
    b.disabled = true; const v = await silDoneToggle(b.dataset.sildone); b.disabled = false;
    if (v){ if (S.work) S.work.SD = v; (onDone || rerender)(v); }
  });
}

/* ---------------- 내 계약 (공용 캐시) ---------------- */
async function loadMyPols(mid){
  mid = mid || S.me.id;
  if (S.polCache && S.polCache.mid === mid && S.polCache.at > Date.now() - 300000) return S.polCache.rows;
  const all = []; for (let i = 0; i < 20; i++){
    const r = await sb.from('policies').select('id,insurer,policy_no,kind,product,premium,contract_date,status,contractor_name,insured_name,unpaid_count')
      .or(`owner_id.eq.${mid},recruiter_id.eq.${mid}`).order('id').range(i * 1000, i * 1000 + 999);
    if (r.error) break; all.push(...r.data); if (r.data.length < 1000) break; }
  S.polCache = { mid, at: Date.now(), rows: all }; return all;
}

/* 이번 달 실손 5세대 전환 → 오늘 할 일 */
async function renderSilToday(el){
  if (!el) return; const P = await loadMyPols().catch(() => []); const m = iso(new Date()).slice(0, 7);
  const SD = await silDoneGet().catch(() => ({}));
  const due = silsonRows(P).filter(r => !r.old && r.rejoin.slice(0, 7) === m && !SD[r.x.id]).sort((a, b) => a.dl - b.dl);
  if (!due.length){ el.innerHTML = ''; return; }
  const { data: ls } = await sb.from('leads').select('ref,last_at').eq('member_id', S.me.id).like('ref', 'silson:%');
  const done = new Set((ls || []).filter(l => l.last_at).map(l => l.ref.slice(7)));
  const left = due.filter(r => !done.has(r.x.id));
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--warn)"><div class="row-b"><b>이번 달 실손 5세대 전환 ${due.length}명</b><span class="sub">${left.length ? `안내 남은 ${left.length}명` : '모두 안내 ✓'}</span></div>
    ${due.slice(0, 5).map(r => `<div class="row-b" style="padding:8px 0;border-bottom:1px solid var(--line)"><div style="min-width:0;flex:1"><b>${esc(silName(r.x))}</b> <span class="tag ${r.dl < 0 ? 't-sub' : 't-bad'}">${r.dl < 0 ? `${-r.dl}일 지남` : `D-${r.dl}`}</span>${done.has(r.x.id) ? ' <span class="tag t-ok">연락함</span>' : ''}
      <div class="muted" style="font-size:12px">${esc(r.x.insurer)} · 재가입 ${r.rejoin.slice(5).replace('-', '/')}</div></div>
      <div style="display:flex;gap:6px;flex-shrink:0"><button class="btn small ${done.has(r.x.id) ? 'ghost' : ''}" data-silsend="${r.x.id}">${done.has(r.x.id) ? '다시 보내기' : '안내 보내기'}</button><button class="btn small ok" data-sildone="${r.x.id}">완료</button></div></div>`).join('')}
    <button class="btn ghost block" id="goSil" style="margin-top:10px">실손 5세대 전체 보기</button></div>`;
  $('goSil').onclick = () => { S.tab = 'work'; S.workView = 'silson'; S.silSub = 'soon'; renderShell(); };
  bindSilson(el, due, () => {}, () => renderSilToday(el), () => renderSilToday(el));
}

/* ---------------- 주간 정보전달 (토 청구 · 월 이슈/보장 빈틈) ---------------- */
const INFO_KEY = 'info_tpl', INFO_DONE = 'info_done', INFO_BRANCH = 'info_templates';
const seasonLine = () => { const m = new Date().getMonth() + 1;
  return m === 12 || m <= 2 ? '날씨가 많이 추워졌네요. 항상 건강 유의하세요!' : m <= 5 ? '일교차가 큰 봄이에요. 환절기 건강 유의하세요!' : m <= 8 ? '날씨가 많이 덥네요. 더위 조심하시고 건강 유의하세요!' : '아침저녁으로 쌀쌀해졌어요. 감기 조심하세요!'; };
const INFO_DEF = {
  sat: `안녕하세요 {서명}입니다!
주말 잘 보내세요~

매주 토요일, 월요일마다 관리 및 정보전달 차 연락드리고 있습니다.

{계절인사}

병원 가셨으면 영수증 쌓아두지 마시고 저한테 바로바로 말씀해 주시면 바로 청구 도와드리겠습니다!

'병원비가 크지 않아서 모았다가 한 번에 청구해야지' 하시다가 잊어버리고 결국 청구를 못 하시는 분들이 많습니다!

청구 가능한 기간은 병원 가신 날로부터 3년입니다! 놓치지 않으시게끔 매주 잊지 않고 연락드리겠습니다~!`,
  issue: `안녕하세요 {서명}입니다.
이번 주 알아 두시면 좋은 보험·금융 소식 전해 드려요.

{이슈}

궁금하신 점은 언제든 편하게 연락 주세요!`,
  care: `※간병인 일당+페이백 보험 출시!

안녕하세요 {서명}입니다.

#고령화시대 및 #간병인 수요가 많이 늘어남에 따라서
요즘 #간병인보험 많이 문의 주시는데요

#기존가입자 분들도!
#하루일당이 #15만원 이셨던 분들도
#20만원 으로 증액 + #페이백특약 가능!

※일당 20만원
#페이백특약
※일당과 별개로 사용금액에 따라 페이백
300만원 이상 사용 시(약 20일 사용) → 150만원 별도 지급
500만원 이상 사용 시 → 250만원 별도 지급
700만원 이상 사용 시 → 350만원 별도 지급

가격도 괜찮고 부모님 해 드리기에도 좋아서 안내드립니다!
문의 바랍니다!`,
  dementia: `안녕하세요 {서명}입니다.

요즘 #치매 #재가(방문요양·주야간보호) 보장 문의가 많아요.
부모님 준비용으로도 많이 찾으시는데, 지금 가지고 계신 보험에는 치매·재가 보장이 빠져 있는 경우가 많습니다.

지금 보장에 치매·재가가 있는지 무료로 확인해 드릴게요.
편하실 때 연락 주세요!`,
  whole: `안녕하세요 {서명}입니다.

가족을 위한 #사망보장 준비되어 있으신가요?
지금 가지고 계신 보험을 보니 종신(사망)보장이 따로 없으셔서 안내드려요.

보험료 부담을 줄여서 준비하는 방법도 있으니,
가족 상황에 맞게 필요한 만큼만 한번 설계해 드릴게요.
편하실 때 연락 주세요!`,
  old: `안녕하세요 {서명}입니다.

가입하신 지 3년이 넘으셨는데, 그사이 보험 상품과 의료 환경(실손 5세대, 간병·치매 보장, 통원 수술 등)이 많이 바뀌었어요.

지금 보장에서 빠진 부분은 없는지, 보험료는 적정한지 한번 점검해 드릴게요.
5분이면 충분합니다. 편하실 때 연락 주세요!`,
};
const INFO_TOPICS = [['issue', '이번 주 이슈'], ['care', '간병인'], ['dementia', '치매·재가'], ['whole', '종신'], ['old', '3년+ 계약']];
const GAP_RE = { care: /간병|간호/, dementia: /치매|재가|요양|LTC/i, whole: /종신/ };
const nmKey = (s) => String(s || '').replace(/\s/g, '');
function customerGaps(P){
  const alive = P.filter(x => ['정상', '부활'].includes(x.status) && nmKey(x.contractor_name));
  const by = {}; alive.forEach(x => { const k = nmKey(x.contractor_name); (by[k] = by[k] || { name: x.contractor_name, pols: [] }).pols.push(x); });
  const oldCut = iso(addD(new Date(), -1096));   // 가입 3년 넘은 계약
  const custs = Object.values(by);
  const lack = (re) => custs.filter(c => !c.pols.some(x => re.test(x.product || '')));
  return {
    all: custs,
    care: lack(GAP_RE.care), dementia: lack(GAP_RE.dementia), whole: lack(GAP_RE.whole),
    old: custs.filter(c => c.pols.some(x => x.contract_date && x.contract_date <= oldCut)),
  };
}
/* 이번 주 이슈·AI 키워드에 맞는 고객 자동 추천 (2026-12-05 지점원 의견 '정보전달 대상 자동 추천') — 계약 상품명으로 판단 */
function infoPick(G, text){
  const t = String(text || ''), has = (re) => G.all.filter(c => c.pols.some(x => re.test(x.product || '') || (re.test('자동차') && x.kind === 'auto')));
  const lack = (re) => G.all.filter(c => !c.pols.some(x => re.test(x.product || '')));
  const R = [
    [/실손|실비|의료비|5세대/, () => has(/실손|실비|의료비/), '실손 가입 고객 (세대 전환·청구 안내)'],
    [/간병|간호/, () => G.care, '간병인 보장이 없는 고객'], [/치매|요양|재가(?!입)|LTC/i, () => G.dementia, '치매·재가 보장이 없는 고객'],
    [/종신|사망|상속|유족/, () => G.whole, '종신보험이 없는 고객'],
    [/어린이|자녀|아이|태아|학생/, () => has(/어린이|자녀|태아|주니어/), '자녀·어린이보험 고객'], [/자동차|운전|교통/, () => has(/자동차|운전자/), '자동차·운전자보험 고객'],
    [/암|항암|표적/, () => lack(/암/), '암 전용 보험이 없는 고객'], [/치아|임플란트/, () => lack(/치아/), '치아보험이 없는 고객'],
    [/뇌|심장|심근|혈관/, () => lack(/뇌|심장|2대|3대/), '뇌·심장 전용 보험이 없는 고객'],
  ];
  const hit = R.find(([re]) => re.test(t));
  return hit ? { why: hit[2], list: hit[1](), kw: t } : { why: '가입 3년 넘은 고객 (보장 점검 안내)', list: G.old, kw: t };
}
async function infoTpl(){
  const [{ data: mine }, { data: br }] = await Promise.all([
    sb.from('member_settings').select('value').eq('member_id', S.me.id).eq('key', INFO_KEY).maybeSingle(),
    sb.from('branch_settings').select('value').eq('key', INFO_BRANCH).maybeSingle()]);
  return { mine: mine?.value || {}, branch: br?.value || {} };
}
const infoSign = (T) => T.mine.sign || `${S.me.name} ${S.me.grade === 'FC' || S.me.grade === 'ASM' ? '설계사' : S.me.grade}`;
const infoText = (T, k) => (T.mine[k] || T.branch[k] || INFO_DEF[k]);
const fillInfo = (txt, T, extra) => txt.replace(/\{서명\}/g, infoSign(T)).replace(/\{계절인사\}/g, seasonLine()).replace(/\{이슈\}/g, (extra && extra.issue) || '');
const weekKey = (dow) => { const d = new Date(); const diff = (d.getDay() - dow + 7) % 7; return iso(addD(d, -diff)); };   // 이번 주 그 요일 날짜
async function infoDone(){ const { data } = await sb.from('member_settings').select('value').eq('member_id', S.me.id).eq('key', INFO_DONE).maybeSingle(); return data?.value || {}; }
async function saveInfoDone(v){   // 최근 8주만 남김
  const keys = Object.keys(v).sort().slice(-40); const o = {}; keys.forEach(k => o[k] = v[k]);
  await sb.from('member_settings').upsert({ member_id: S.me.id, key: INFO_DONE, value: o });
}
async function weekIssues(){
  const { data } = await sb.from('daily_briefs').select('day,items').gte('day', iso(addD(new Date(), -7))).order('day', { ascending: false });
  const seen = new Set(), out = [];
  (data || []).forEach(b => (b.items || []).forEach(it => { const t = String(it.title || '').trim(); if (t && !seen.has(t)){ seen.add(t); out.push(it); } }));
  return out.slice(0, 12);
}
async function renderInfoToday(el){
  if (!el) return; const dow = new Date().getDay();
  if (![6, 0, 1].includes(dow)){ el.innerHTML = ''; return; }
  const done = await infoDone().catch(() => ({}));
  if (dow === 6){
    const k = weekKey(6) + ':sat';
    el.innerHTML = `<div class="card" style="border-left:4px solid var(--ok)"><div class="row-b"><b>토요일 청구 정보전달</b>${done[k] ? '<span class="tag t-ok">보냄</span>' : '<span class="tag t-warn">오늘 할 일</span>'}</div>
      <div class="foot" style="margin-top:4px">"영수증 모으지 말고 바로 청구" 안내예요. 내 서명·계절 인사가 들어간 문구로 고객들께 보내세요.</div>
      <button class="btn block" id="infoOpen" style="margin-top:8px">문구 열기</button></div>`;
    $('infoOpen').onclick = () => infoSheet('sat', () => renderInfoToday(el));
    return;
  }
  const P = await loadMyPols().catch(() => []); const G = customerGaps(P);
  const mk = weekKey(1); const sent = INFO_TOPICS.filter(([t]) => done[`${mk}:${t}`]).length;
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--ok)"><div class="row-b"><b>${dow === 0 ? '내일(월) 정보전달 준비됐어요' : '월요일 정보전달'}</b>${dow === 1 ? `<span class="tag ${sent ? 't-ok' : 't-warn'}">${sent}/${INFO_TOPICS.length} 보냄</span>` : ''}</div>
    <div class="foot" style="margin-top:4px">간병인 없는 고객 <b>${G.care.length}</b> · 치매·재가 없는 <b>${G.dementia.length}</b> · 종신 없는 <b>${G.whole.length}</b> · 3년+ 계약 <b>${G.old.length}</b> · 이번 주 이슈</div>
    <button class="btn block" id="infoOpen" style="margin-top:8px">대상·문구 보기</button></div>`;
  $('infoOpen').onclick = () => infoSheet('mon', () => renderInfoToday(el));
}
const INFO_AI_KW = ['실손 5세대', '간병인 증액', '연말 보험 점검', '어린이보험', '자동차보험 갱신', '독감·호흡기'];
async function infoSuggest(payload){   // 서버(daily-notify)에서 Claude로 헤드라인·멘트·문구 3안
  if (/[?&]demo=/.test(location.search)){ await new Promise(r => setTimeout(r, 700)); const k = payload.keyword || payload.issue?.title || '';
    return { ideas: [
      { headline: `※${k.slice(0, 14)}, 지금 확인하세요!`, hook: `요즘 ${k} 관련 문의가 정말 많아요. 지금 가입하신 보험으로 충분한지 5분이면 확인해 드릴 수 있어요.`, message: `※${k.slice(0, 14)}, 지금 확인하세요!\n\n안녕하세요 {서명}입니다.\n\n요즘 ${k} 관련해서 문의가 많이 들어오고 있어요.\n\n막상 일이 생기고 나서 보험을 열어 보면\n생각했던 것과 다른 경우가 많더라고요.\n\n지금 가지고 계신 보장으로 충분한지\n무료로 한번 점검해 드릴게요.\n\n편하실 때 부담 없이 연락 주세요!` },
      { headline: `#${k.replace(/\s/g, '').slice(0, 10)} 나도 해당될까?`, hook: '주변에서 다들 챙긴다는데, 나는 괜찮은지 궁금하지 않으세요?', message: `#${k.replace(/\s/g, '').slice(0, 10)} 나도 해당될까?\n\n안녕하세요 {서명}입니다.\n\n이번 주 많이 들으신 소식 하나 전해 드려요.\n\n(체험 모드 예시 문구예요. 실제 앱에서는 AI가 이슈 내용에 맞춰 써 줘요.)\n\n궁금하신 점은 언제든 편하게 연락 주세요!` },
      { headline: `${k.slice(0, 12)} 놓치면 손해!`, hook: '알고 있으면 도움 되는 정보라 고객님께 먼저 알려 드려요.', message: `${k.slice(0, 12)} 놓치면 손해!\n\n안녕하세요 {서명}입니다.\n\n(체험 모드 예시 문구예요.)\n\n편하실 때 연락 주세요!` }] }; }
  const { data: ss } = await sb.auth.getSession(); if (!ss?.session) return { error: '다시 로그인해 주세요' };
  return fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'info_suggest', ...payload }) })
    .then(r => r.json()).catch(e => ({ error: '연결 실패: ' + e.message }));
}
async function infoSheet(which, after){
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="empty loading">불러오는 중…</div></div>`; document.body.appendChild(d);
  const [T, done, P, issues] = await Promise.all([infoTpl(), infoDone(), which === 'mon' ? loadMyPols() : Promise.resolve([]), which === 'mon' ? weekIssues() : Promise.resolve([])]);
  const G = which === 'mon' ? customerGaps(P) : null;
  S.infoTopic = S.infoTopic || 'issue';
  const close = () => { d.remove(); if (typeof after === 'function') after(); };
  const render = () => {
    const isSat = which === 'sat', topic = isSat ? 'sat' : S.infoTopic, dk = `${weekKey(isSat ? 6 : 1)}:${topic}`;
    const issueTxt = issues.slice(0, 3).map(it => `· ${it.title}`).join('\n');
    const baseMsg = fillInfo(infoText(T, topic), T, { issue: issueTxt || '· (이번 주 모인 소식이 없어요. 직접 적어 주세요)' });
    S.infoOverride = S.infoOverride || {}; const msg = S.infoOverride[topic] || baseMsg;
    const pick = !isSat && topic === 'issue' ? infoPick(G, (S.infoAi && (S.infoAi.kw || S.infoAi.label)) || (issues[0] && issues[0].title) || '') : null;
    const targets = isSat ? null : pick ? pick.list : G[topic];
    const sentNames = new Set((done[dk + ':names'] || []));
    const listHtml = (pick ? `<div class="exp-note" style="margin-top:10px">추천 대상: <b>${esc(pick.why)}</b>${pick.kw ? ` · '${esc(pick.kw.slice(0, 30))}' 기준` : ''}<br><span class="sub">이슈나 AI 키워드를 바꾸면 대상도 바뀌어요. 계약 상품명으로 골랐어요.</span></div>` : '') + (targets ? `<div style="margin-top:12px"><div class="row-b"><b>${pick ? '추천 대상' : '대상 고객'} ${targets.length}명</b><span class="sub">보냄 ${targets.filter(c => sentNames.has(c.name)).length}</span></div>
        ${targets.sort((a, b) => b.pols.length - a.pols.length).slice(0, 150).map(c => `<div class="row-b" style="padding:7px 0;border-bottom:1px solid var(--line)"><div style="min-width:0;flex:1"><b>${esc(c.name)}</b>${sentNames.has(c.name) ? ' <span class="tag t-ok">보냄</span>' : ''}<div class="muted" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">계약 ${c.pols.length}건 · ${esc(c.pols.map(x => x.insurer).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).join(', '))}${topic === 'old' ? ` · 가장 오래된 ${c.pols.map(x => x.contract_date).filter(Boolean).sort()[0]?.slice(0, 4)}년` : ''}</div></div>
          <div style="display:flex;gap:6px;flex-shrink:0;margin-left:6px"><button class="btn small" data-ifone="${esc(c.name)}">보내기</button><button class="btn small ghost" data-iflead="${esc(c.name)}">담기</button></div></div>`).join('')}
        ${targets.length > 150 ? `<div class="muted" style="text-align:center;font-size:12px;margin-top:6px">계약이 많은 고객부터 150명까지 보여요</div>` : ''}</div>` : '');
    const firstLine = msg.split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
    const editHtml = `<label style="margin-top:10px">서명</label><input id="ifSign" value="${esc(infoSign(T))}" placeholder="예: 서정원 부지점장" />
      <label>보낼 문구</label><textarea id="ifMsg" rows="${targets ? 9 : 12}" style="font-size:13px;line-height:1.55">${esc(msg)}</textarea>
      ${topic === 'issue' && issues.length > 3 ? `<details style="margin-top:6px"><summary class="sub">다른 소식 ${issues.length - 3}개 더 보기</summary>${issues.slice(3).map(it => `<div style="font-size:12px;padding:4px 0">· ${esc(it.title)}</div>`).join('')}</details>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost small" style="flex:1" id="ifSaveMine">내 문구로 저장</button>${S.me.is_owner ? '<button class="btn ghost small" style="flex:1" id="ifSaveBr">지점 기본 문구로 저장</button>' : ''}<button class="btn ghost small" style="flex:1" id="ifReset">기본 문구로</button></div>`;
    const sendHtml = `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn" style="flex:2" id="ifSend">${targets ? '여러 명에게 한 번에 보내기' : '카톡·문자로 보내기'}</button><button class="btn ghost" style="flex:1" id="ifDone">${done[dk] ? '보냄 완료' : '보냄 표시'}</button></div>`;
    const A = S.infoAi || {}; const kwSeed = topic !== 'issue' ? INFO_TOPICS.find(t => t[0] === topic)[1] : '';
    const aiOpen = topic === 'issue' || A.loading || (A.ideas || []).length || A.err;
    const aiHtml = isSat ? '' : `<details id="aiBox" style="margin-top:10px;border:1px solid var(--line);border-radius:12px;padding:10px 12px"${aiOpen ? ' open' : ''}>
      <summary style="cursor:pointer"><b>AI 문구 추천</b> <span class="sub">헤드라인 · 관심 멘트 · 보낼 문구</span></summary>
      <div class="muted" style="font-size:12px;margin-top:2px">이번 주 이슈를 누르거나 키워드를 적으면 3가지 안을 만들어 줘요. 심의 여부는 보내는 분이 판단해 주세요.</div>
      ${issues.length ? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">${issues.slice(0, 4).map((it, i) => `<button class="btn ghost small" style="text-align:left;justify-content:flex-start;white-space:normal;line-height:1.4" data-aiiss="${i}">이슈 · ${esc(it.title)}</button>`).join('')}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${[...new Set([kwSeed, ...INFO_AI_KW].filter(Boolean))].map(k => `<button class="btn ghost small" data-aikw="${esc(k)}">${esc(k)}</button>`).join('')}</div>
      <div style="display:flex;gap:6px;margin-top:8px"><input id="aiKw" placeholder="키워드 직접 적기 (예: 독감 유행, 연말 보험 점검)" value="${esc(A.kw || '')}" style="flex:1;margin:0" /><button class="btn small" id="aiGo" style="flex-shrink:0">추천 받기</button></div>
      ${A.loading ? `<div class="empty loading" style="margin-top:8px">${esc(A.label || '')} 문구 만드는 중… (10초쯤 걸려요)</div>` : ''}
      ${A.err ? `<div style="color:var(--bad);font-size:12px;margin-top:8px">${esc(A.err)}</div>` : ''}
      ${(A.ideas || []).map((x, i) => `<div style="margin-top:10px;padding:10px;border-radius:10px;background:var(--bg2, rgba(0,0,0,.03))">
        <div class="sub">${i + 1}안 · ${esc(A.label || '')}</div><b style="display:block;margin-top:2px;line-height:1.4">${esc(x.headline)}</b>
        <div style="font-size:13px;line-height:1.5;margin-top:4px">${esc(x.hook)}</div>
        <div style="display:flex;gap:6px;margin-top:8px"><button class="btn small" style="flex:1" data-aiuse="${i}">이 문구로 쓰기</button><button class="btn small ghost" style="flex:1" data-aicopy="${i}">헤드라인·멘트 복사</button></div></div>`).join('')}
    </details>`;
    d.querySelector('.nt-card').innerHTML = `<div class="row-b"><h2 style="margin:0">${isSat ? '토요일 청구 정보전달' : '월요일 정보전달'}</h2><button class="icon-btn" id="ifX" aria-label="닫기">${ic('x')}</button></div>
      ${isSat ? '' : `<div class="seg" style="margin-top:10px">${INFO_TOPICS.map(([k, l]) => `<button data-it="${k}" class="${topic === k ? 'on' : ''}">${l}${k !== 'issue' ? ` ${G[k].length}` : ''}${done[`${weekKey(1)}:${k}`] ? ' · 보냄' : ''}</button>`).join('')}</div>`}
      <div class="muted" style="font-size:12px;margin-top:6px">${isSat ? '카톡에서 고객 여러 명을 골라 한 번에 보내도 돼요. 서명과 계절 인사는 자동으로 들어가요.' : topic === 'issue' ? '지난 7일 아침 브리핑에서 모은 소식이에요. 고를 소식만 남기고 다듬어 보내세요.' : `내 계약 고객 중 ${topic === 'old' ? '가입 3년 넘은 계약이 있는' : `${INFO_TOPICS.find(t => t[0] === topic)[1]} 상품명이 없는`} 분들이에요. 종합보험 안 특약은 상품명에 안 보여서 빠졌을 수 있으니 보내기 전 한 번 확인해 주세요.`}</div>
      ${aiHtml}
      ${targets ? `<details id="ifEdit" style="margin-top:10px;border:1px solid var(--line);border-radius:12px;padding:8px 12px"${S.infoEditOpen ? ' open' : ''}><summary style="cursor:pointer"><b>보낼 문구</b> <span class="sub">눌러서 보기·고치기</span><div class="muted" style="font-size:12px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(firstLine)}</div></summary>${editHtml}</details>${sendHtml}${listHtml}` : `${editHtml}${sendHtml}`}`;
    if ($('ifEdit')) $('ifEdit').ontoggle = () => { S.infoEditOpen = $('ifEdit').open; };
    const keepEdit = () => { const v = $('ifMsg')?.value; if (v != null && v !== msg) S.infoOverride[topic] = v; };
    const ask = async (label, payload) => {
      keepEdit(); S.infoAi = { ...S.infoAi, loading: true, err: '', ideas: [], label }; render();
      const r = await infoSuggest(payload);
      S.infoAi = { ...S.infoAi, loading: false, err: r.error || '', ideas: r.ideas || [], label }; if (d.isConnected) render();
    };
    d.querySelectorAll('[data-aiiss]').forEach(b => b.onclick = () => { const it = issues[+b.dataset.aiiss]; ask(it.title, { issue: { title: it.title, source: it.source || '' }, topic }); });
    d.querySelectorAll('[data-aikw]').forEach(b => b.onclick = () => { S.infoAi = { ...S.infoAi, kw: b.dataset.aikw }; ask(b.dataset.aikw, { keyword: b.dataset.aikw, topic }); });
    if ($('aiGo')) $('aiGo').onclick = () => { const k = $('aiKw').value.trim(); if (!k) return toast('키워드를 적어 주세요'); S.infoAi = { ...S.infoAi, kw: k }; ask(k, { keyword: k, topic }); };
    if ($('aiKw')) $('aiKw').onkeydown = (e) => { if (e.key === 'Enter') $('aiGo').click(); };
    d.querySelectorAll('[data-aiuse]').forEach(b => b.onclick = () => {
      const x = S.infoAi.ideas[+b.dataset.aiuse]; S.infoOverride[topic] = fillInfo(x.message, T); S.infoEditOpen = true; render();
      $('ifMsg')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); toast('보낼 문구에 넣었어요. 읽어 보고 고쳐서 보내세요');
    });
    d.querySelectorAll('[data-aicopy]').forEach(b => b.onclick = () => { const x = S.infoAi.ideas[+b.dataset.aicopy]; copyText(`${x.headline}\n\n${x.hook}`, '헤드라인과 멘트를 복사했어요'); });
    $('ifX').onclick = close;
    d.querySelectorAll('[data-it]').forEach(b => b.onclick = () => { S.infoTopic = b.dataset.it; S.infoEditOpen = false; render(); });
    const curMsg = () => $('ifMsg').value;
    const markDone = async (name) => {
      done[dk] = true; if (name){ const a = new Set(done[dk + ':names'] || []); a.add(name); done[dk + ':names'] = [...a]; }
      await saveInfoDone(done);
    };
    $('ifSign').onchange = async () => { T.mine.sign = $('ifSign').value.trim(); await sb.from('member_settings').upsert({ member_id: S.me.id, key: INFO_KEY, value: T.mine }); render(); };
    $('ifSend').onclick = async () => { if (await shareText(curMsg())){ await markDone(); toast('보냈어요'); render(); } };
    $('ifDone').onclick = async () => { await markDone(); toast('보냄으로 표시했어요'); render(); };
    const tplOf = () => curMsg().split(infoSign(T)).join('{서명}');
    $('ifSaveMine').onclick = async () => { T.mine[topic] = tplOf(); const { error } = await sb.from('member_settings').upsert({ member_id: S.me.id, key: INFO_KEY, value: T.mine }); toast(error ? '저장 실패: ' + error.message : '내 문구로 저장했어요'); };
    if ($('ifSaveBr')) $('ifSaveBr').onclick = async () => { T.branch[topic] = tplOf(); const { error } = await sb.from('branch_settings').upsert({ key: INFO_BRANCH, value: T.branch }); toast(error ? '저장 실패: ' + error.message : '지점 기본 문구로 저장했어요 (모든 FC에게 적용)'); };
    $('ifReset').onclick = async () => { delete S.infoOverride[topic]; delete T.mine[topic]; await sb.from('member_settings').upsert({ member_id: S.me.id, key: INFO_KEY, value: T.mine }); render(); };
    d.querySelectorAll('[data-ifone]').forEach(b => b.onclick = async () => {
      const name = b.dataset.ifone; const txt = curMsg().replace(/^안녕하세요/m, `안녕하세요, ${name} 고객님!`);
      if (await shareText(txt)){ await markDone(name); render(); }
    });
    d.querySelectorAll('[data-iflead]').forEach(b => b.onclick = async () => {
      const name = b.dataset.iflead; const c = targets.find(x => x.name === name);
      const ld = await leadUpsertRef(`info:${topic}:${nmKey(name)}`, { name, source: '정보전달', next_at: iso(new Date()), memo: `${INFO_TOPICS.find(t => t[0] === topic)[1]} 안내 대상 · 계약 ${c.pols.length}건` });
      if (ld){ b.textContent = '담음'; b.disabled = true; toast(`${name} 고객을 가망고객에 담았어요`); }
    });
  };
  render();
  d.onclick = (e) => { if (e.target === d) close(); };
}
function renderInfoTool(){
  const box = $('infoBox'); if (!box) return;
  box.innerHTML = `<div class="card"><h2>주간 정보전달</h2><div class="muted" style="font-size:12px">토요일은 청구 안내, 월요일은 이번 주 이슈와 보장이 빈 고객 안내. 요일과 상관없이 미리 볼 수 있어요.</div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost" style="flex:1" id="infoSat">토요일 청구 안내</button><button class="btn ghost" style="flex:1" id="infoMon">월요일 정보전달</button></div></div>`;
  $('infoSat').onclick = () => infoSheet('sat'); $('infoMon').onclick = () => infoSheet('mon');
}

/* ---------------- 주소록에서 가망고객 가져오기 ----------------
   ① 크롬 주소록 고르기 (폰에 따라 한 명씩만 될 수 있음) ② 연락처 파일(.vcf) 올리기 = 여러 명 한 번에 (갤럭시·아이폰 모두)
   어느 쪽이든 먼저 목록을 보여 주고, 체크한 사람만 · 이미 있는 번호는 빼고 가져와요 */
const canPickContacts = () => !!(navigator.contacts && navigator.contacts.select && window.isSecureContext);
function qpDecode(s){ // quoted-printable (삼성 연락처 내보내기의 한글 이름)
  const bytes = []; s = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < s.length; i++){ if (s[i] === '=' && /^[0-9A-F]{2}$/i.test(s.substr(i + 1, 2))){ bytes.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; } else bytes.push(s.charCodeAt(i) & 255); }
  try { return new TextDecoder('utf-8').decode(new Uint8Array(bytes)); } catch (_) { return s; }
}
function parseVcf(text){
  const out = []; const cards = text.replace(/\r\n/g, '\n').replace(/=\n/g, '=\r\n').split(/BEGIN:VCARD/i).slice(1);
  for (const c of cards){
    const lines = c.replace(/=\r\n/g, '').replace(/\n[ \t]/g, '').split('\n');
    let name = '', n = '', tel = '';
    for (const ln of lines){
      const i = ln.indexOf(':'); if (i < 0) continue;
      const key = ln.slice(0, i).toUpperCase(), val0 = ln.slice(i + 1).trim();
      const val = /QUOTED-PRINTABLE/.test(key) ? qpDecode(val0) : val0;
      if (key.startsWith('FN')) name = val;
      else if (key.startsWith('N') && !key.startsWith('NOTE') && !key.startsWith('NICK')) n = val.split(';').filter(Boolean).join('');
      else if (key.startsWith('TEL') && (!tel || /CELL/.test(key))) tel = telNo(val);
    }
    name = (name || n).replace(/\\,/g, ',').trim();
    if (name || tel) out.push({ name: name || tel, tel });
  }
  return out;
}
async function importContacts(after){ contactSheet(after); }
async function contactSheet(after){
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap'; document.body.appendChild(d);
  const { data: ex } = await sb.from('leads').select('phone').eq('member_id', S.me.id);
  const have = new Set((ex || []).map(x => telNo(x.phone)).filter(Boolean));
  let list = [];   // {name, tel, dup, on}
  const close = () => d.remove();
  let q = '';
  const add = (arr) => { const seen = new Set(list.map(x => x.tel || 'n:' + x.name)); const big = list.length + arr.length > 200;
    for (const c of arr){ const k = c.tel || 'n:' + c.name; if (seen.has(k)) continue; seen.add(k); const dup = !!(c.tel && have.has(c.tel)); list.push({ ...c, dup, on: !dup && !big }); }
    if (big) toast('연락처가 많아서 처음엔 아무도 선택하지 않았어요. 검색해서 가져올 사람만 체크하세요'); render(); };
  const render = () => {
    const sel = list.filter(x => x.on).length;
    d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">주소록에서 가져오기</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
        ${canPickContacts() ? `<button class="btn ghost" id="cpPick">${list.length ? '주소록에서 더 고르기' : '주소록에서 고르기'}</button>` : ''}
        <label class="btn ghost" style="text-align:center;cursor:pointer">연락처 파일로 여러 명 한 번에 (.vcf, 파일 여러 개 가능)<input type="file" id="cpFile" accept=".vcf,text/vcard,text/x-vcard" multiple style="display:none" /></label></div>
      <details style="margin-top:8px"><summary class="sub">연락처 파일은 어떻게 만들어요?</summary><div class="muted" style="font-size:12px;line-height:1.7;margin-top:6px">
        <b>갤럭시 (추천)</b>: 연락처 앱 ≡ 또는 ⋮ → <b>연락처 관리</b> → <b>연락처 가져오기/내보내기</b> → <b>내보내기</b> → 내장 저장공간. 개수 제한 없이 전체가 파일 하나로 저장돼요. 그다음 위 버튼에서 그 파일을 고르고, 가져올 사람만 체크하세요.<br>
        <b>갤럭시 (골라서)</b>: 연락처 앱에서 길게 눌러 여러 명 선택 → 공유 → VCF 파일. 한 번에 1,000명까지라 그 이상이면 나눠서 저장하고, 위 버튼에서 <b>파일 여러 개를 한꺼번에</b> 고르면 돼요.<br>
        <b>아이폰</b>: 연락처 앱에서 목록 길게 눌러 내보내기 → 파일에 저장 → '연락처 파일로 여러 명 한 번에'에서 고르기</div></details>
      ${list.length ? `<div class="row-b" style="margin-top:12px"><b id="cpCnt">${list.length}명 중 ${sel}명 선택</b><span style="display:flex;gap:6px"><button class="btn small ghost" id="cpAll">새 번호 모두</button><button class="btn small ghost" id="cpNone">해제</button></span></div>
        ${list.length > 30 ? `<input id="cpQ" type="search" placeholder="이름·번호로 찾기" value="${esc(q)}" style="margin-top:8px" />` : ''}
        <div style="max-height:42vh;overflow:auto;margin-top:6px">${list.map((x, i) => [x, i]).filter(([x]) => !q || (x.name + x.tel).replace(/\s/g, '').includes(q.replace(/[\s-]/g, ''))).slice(0, 300).map(([x, i]) => `<label class="row-b" style="padding:7px 0;border-bottom:1px solid var(--line);font-size:14px"><span>${esc(x.name)} <span class="muted" style="font-size:12px">${esc(fmtPhone(x.tel) || '번호 없음')}</span>${x.dup ? ' <span class="tag t-sub">이미 있음</span>' : ''}</span><input type="checkbox" data-ci="${i}" ${x.on ? 'checked' : ''} /></label>`).join('')}${list.length > 300 && !q ? '<div class="muted" style="font-size:12px;text-align:center;padding:8px">300명까지만 보여요. 위에서 검색해 주세요</div>' : ''}</div>
        <label style="margin-top:10px">경로</label><select id="cpSrc">${LEAD_SRC.map(s => `<option ${s === '지인' ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <button class="btn block" id="cpGo" style="margin-top:10px" ${sel ? '' : 'disabled'}>${sel}명 가망고객으로 가져오기</button>` : '<div class="muted" style="font-size:13px;margin-top:12px">가져올 사람을 고르면 여기서 확인하고 가져와요. 이미 등록된 번호는 자동으로 빠져요.</div>'}</div>`;
    $('ldX').onclick = close;
    if ($('cpPick')) $('cpPick').onclick = async () => {
      try { const picked = await navigator.contacts.select(['name', 'tel'], { multiple: true });
        add((picked || []).map(c => ({ name: String((c.name || [])[0] || '').trim(), tel: telNo((c.tel || [])[0] || '') })).filter(c => c.name || c.tel));
        if (picked && picked.length === 1) toast('한 명씩만 골라지면 \'더 고르기\'를 이어서 누르거나, 연락처 파일로 한 번에 가져오세요');
      } catch (e){ toast('주소록을 열 수 없어요: ' + (e.message || e)); } };
    $('cpFile').onchange = async (e) => { const fs = [...e.target.files]; if (!fs.length) return; let got = [];
      for (const f of fs) got = got.concat(parseVcf(await f.text()));
      if (!got.length) return toast('파일에서 연락처를 못 찾았어요 (.vcf 파일인지 확인해 주세요)'); const before = list.length; add(got); toast(`${fs.length}개 파일에서 ${got.length}명을 읽었어요 (새로 ${list.length - before}명)`); };
    d.querySelectorAll('[data-ci]').forEach(c => c.onchange = () => { list[Number(c.dataset.ci)].on = c.checked; const n = list.filter(x => x.on).length; const b = $('cpGo'); if (b){ b.disabled = !n; b.textContent = `${n}명 가망고객으로 가져오기`; } const h = d.querySelector('#cpCnt'); if (h) h.textContent = `${list.length}명 중 ${n}명 선택`; });
    if ($('cpQ')) $('cpQ').oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; render(); const n = $('cpQ'); n.focus(); n.setSelectionRange(pos, pos); };
    if ($('cpAll')) $('cpAll').onclick = () => { list.forEach(x => x.on = !x.dup); render(); };
    if ($('cpNone')) $('cpNone').onclick = () => { list.forEach(x => x.on = false); render(); };
    if ($('cpGo')) $('cpGo').onclick = async () => {
      const src = $('cpSrc').value, rows = list.filter(x => x.on).map(x => ({ name: x.name, phone: x.tel || null, source: src, next_at: iso(new Date()) }));
      $('cpGo').disabled = true;
      for (let i = 0; i < rows.length; i += 200){ const { error } = await sb.from('leads').insert(rows.slice(i, i + 200)); if (error){ $('cpGo').disabled = false; return toast('가져오기 실패: ' + error.message); } }
      toast(`${rows.length}명을 가져왔어요`); close(); if (typeof after === 'function') after();
    };
  };
  render(); d.onclick = (e) => { if (e.target === d) close(); };
}

/* ---------------- 리쿠르팅 후보 관리 ---------------- */
const RC_STAGES = [['lead', '후보', 't-sub'], ['meet', '면담', 't-warn'], ['seminar', '설명회', 't-warn'], ['offer', '위촉 제안', 't-ok'], ['appointed', '위촉', 't-ok'], ['dropped', '중단', 't-sub']];
const rcStage = (k) => RC_STAGES.find(s => s[0] === k) || RC_STAGES[0];
const RC_KINDS = [['call', '연락함'], ['meet', '면담함'], ['seminar', '설명회 참석'], ['offer', '위촉 제안'], ['appointed', '위촉!'], ['dropped', '중단'], ['memo', '메모만']];
const RC_SRC = ['소개', '지인', '개척', '채용공고', 'SNS', '기타'];
function rcAddSheet(after, intro){
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">${intro ? '함께할 사람 등록' : '리쿠르팅 후보 추가'}</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
    ${intro ? '<div class="muted" style="font-size:13px;margin-top:4px">함께하면 좋을 분을 알려 주세요. <b>SM과 함께 리쿠르팅해요!</b> 진행 상황은 여기서 볼 수 있어요.</div>' : ''}
    <label>이름 *</label><input id="rcName" autocomplete="off" />
    <div style="display:flex;gap:8px"><div style="flex:1"><label>경로</label><select id="rcSrc">${RC_SRC.map(s => `<option>${s}</option>`).join('')}</select></div><div style="flex:1"><label>지금 하는 일</label><input id="rcJob" placeholder="예: 학원 강사" /></div></div>
    <label>메모</label><textarea id="rcMemo" rows="2" placeholder="예: 30대 · 영업 경험 있음 · 평일 저녁 통화 가능"></textarea>
    <button class="btn block" id="rcSave" style="margin-top:12px">${intro ? '등록하기' : '추가'}</button></div>`;
  document.body.appendChild(d);
  const close = () => d.remove(); $('ldX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  $('rcSave').onclick = async () => {
    const nm = $('rcName').value.trim(); if (!nm) return toast('이름을 넣어 주세요');
    const { error } = await sb.from('recruits').insert({ name: nm, source: $('rcSrc').value, job: $('rcJob').value.trim() || null,
      memo: $('rcMemo').value.trim() || null, next_at: iso(new Date()) });
    if (error) return toast('저장 실패: ' + error.message);
    toast(intro ? '등록했어요! SM과 함께 리쿠르팅해요' : '추가했어요'); close(); if (typeof after === 'function') after();
  };
}
async function rcSheet(id, after){
  const [{ data: x }, { data: logs }] = await Promise.all([sb.from('recruits').select('*').eq('id', id).maybeSingle(),
    sb.from('recruit_logs').select('*').eq('recruit_id', id).order('at', { ascending: false }).limit(30)]);
  if (!x) return toast('후보를 찾을 수 없어요');
  const canEdit = x.owner_id === S.me.id || isManager();
  const owner = (S.people || []).find(p => p.id === x.owner_id);
  document.getElementById('ldSheet')?.remove();
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true">
    <div class="row-b"><h2 style="margin:0">${esc(x.name)} <span class="tag ${rcStage(x.stage)[2]}">${rcStage(x.stage)[1]}</span></h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
    <div class="muted" style="font-size:12px;margin-top:2px">${esc(x.source)}${owner && owner.id !== S.me.id ? ` · ${esc(owner.name)} 소개` : ''}${x.job ? ' · ' + esc(x.job) : ''}</div>
    ${x.memo ? `<div class="muted" style="font-size:13px;margin-top:8px;white-space:pre-line">${esc(x.memo)}</div>` : ''}
    ${canEdit ? `<div style="margin-top:14px"><b>기록 남기기</b>
      <div class="seg" style="margin-top:8px">${RC_KINDS.map(([k, l]) => `<button data-rk="${k}">${l}</button>`).join('')}</div>
      <div id="rcMeetW" class="hidden"><label>면담·설명회 일시</label><input type="datetime-local" id="rcMeet" value="${localDT(x.meet_at || addD(new Date(), 3))}" /></div>
      <label>다음 연락일</label><input type="date" id="rcNext" value="${x.next_at || ''}" />
      <label>메모</label><textarea id="rcNote" rows="2"></textarea>
      <button class="btn block" id="rcLog" style="margin-top:10px">저장</button>
      <button class="btn ghost block" id="rcDel" style="margin-top:6px;color:var(--bad)">후보 삭제</button></div>` : ''}
    <div style="margin-top:14px"><b>진행 기록</b>${(logs || []).length ? logs.map(l => `<div class="row-b" style="padding:6px 0;border-bottom:1px solid var(--line);font-size:13px"><span>${(RC_KINDS.find(k => k[0] === l.kind) || [0, l.kind])[1]}${l.note ? ` <span class="muted">· ${esc(l.note)}</span>` : ''}</span><span class="muted">${fmtAppt(l.at)}</span></div>`).join('') : '<div class="muted" style="font-size:13px;margin-top:6px">아직 기록이 없어요</div>'}</div></div>`;
  document.body.appendChild(d);
  const close = () => d.remove(); $('ldX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  if (!canEdit) return;
  let kind = null;
  d.querySelectorAll('[data-rk]').forEach(b => b.onclick = () => { kind = kind === b.dataset.rk ? null : b.dataset.rk;
    d.querySelectorAll('[data-rk]').forEach(y => y.classList.toggle('on', y.dataset.rk === kind)); $('rcMeetW').classList.toggle('hidden', !['meet', 'seminar'].includes(kind)); });
  $('rcLog').onclick = async () => {
    const note = $('rcNote').value.trim(); if (!kind && !note) return toast('결과를 고르거나 메모를 적어 주세요');
    const upd = { next_at: $('rcNext').value || null, updated_at: new Date().toISOString() };
    if (['meet', 'seminar'].includes(kind) && $('rcMeet').value) upd.meet_at = new Date($('rcMeet').value).toISOString();
    const { error } = await sb.from('recruits').update(upd).eq('id', x.id); if (error) return toast('저장 실패: ' + error.message);
    const r2 = await sb.from('recruit_logs').insert({ recruit_id: x.id, kind: kind || 'memo', note: note || null }); if (r2.error) return toast('기록 실패: ' + r2.error.message);
    toast(kind === 'appointed' ? '위촉 축하해요!' : '기록했어요'); close(); if (typeof after === 'function') after();
  };
  $('rcDel').onclick = async () => { if (!confirm(`'${x.name}' 후보를 지울까요?`)) return; const { error } = await sb.from('recruits').delete().eq('id', x.id); if (error) return toast(error.message); close(); if (typeof after === 'function') after(); };
}
const rcCard = (x) => { const st = rcStage(x.stage), owner = (S.people || []).find(p => p.id === x.owner_id); const late = x.next_at && x.next_at < iso(new Date()) && !['appointed', 'dropped'].includes(x.stage);
  return `<div class="card" style="padding:12px 14px" data-rc="${x.id}"><div class="row-b"><div style="min-width:0"><b>${esc(x.name)}</b> <span class="tag ${st[2]}">${st[1]}</span>
    <div class="muted" style="font-size:12px;margin-top:2px">${esc(x.source)}${owner && owner.id !== S.me.id ? ` · ${esc(owner.name)} 소개` : ''}${x.job ? ' · ' + esc(x.job) : ''}${x.meet_at && ['meet', 'seminar'].includes(x.stage) ? ` · <b style="color:var(--ok)">${fmtAppt(x.meet_at)}</b>` : ''}</div>
    ${x.next_at && !['appointed', 'dropped'].includes(x.stage) ? `<div style="font-size:12px;color:${late ? 'var(--bad)' : 'var(--sub)'}">다음 연락 ${kDate(x.next_at)}${late ? ' (지남)' : ''}</div>` : ''}</div><span class="muted">›</span></div></div>`; };
const RC_SEEN = 'pf_rc_seen';
const rcSeenAt = () => { try { return localStorage.getItem(RC_SEEN) || '2000-01-01'; } catch (_) { return '2000-01-01'; } };
async function rcNewCount(){   // 다른 사람이 새로 등록한, 아직 안 본 리쿠르팅 후보
  if (!isManager()) return 0;
  const { count } = await sb.from('recruits').select('id', { count: 'exact', head: true }).neq('owner_id', S.me.id).gt('created_at', rcSeenAt());
  return count || 0;
}
async function renderRcToday(el){
  if (!el) return; const n = await rcNewCount().catch(() => 0); if (!n){ el.innerHTML = ''; return; }
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--gold,#F2C14E)"><div class="row-b"><b>새 리쿠르팅 후보 ${n}명</b><span class="tag t-warn">NEW</span></div>
    <div class="foot" style="margin-top:4px">팀원이 '함께할 사람'에 등록했어요. SM과 함께 리쿠르팅해요!</div>
    <button class="btn block" id="goRc" style="margin-top:8px">후보 보기</button></div>`;
  $('goRc').onclick = () => { S.tab = isBranch() ? 'branch' : 'team'; S.hubSec = 'recruit'; renderShell(); };
}
async function hubRecruit(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  await loadPeople().catch(() => {});
  const [{ data: list }, { data: board }] = await Promise.all([sb.from('recruits').select('*').order('updated_at', { ascending: false }).limit(500), sb.rpc('recruit_board')]);
  if (!$('hub')) return;
  const L = list || []; S.rcF = S.rcF || 'open';
  const seen = rcSeenAt(); const fresh = L.filter(x => x.owner_id !== S.me.id && x.created_at > seen);
  try { localStorage.setItem(RC_SEEN, new Date().toISOString()); } catch (_) {}
  const open = L.filter(x => !['appointed', 'dropped'].includes(x.stage));
  const F = { open: ['진행 중', open], due: ['오늘 연락', open.filter(x => !x.next_at || x.next_at <= iso(new Date()))], appointed: ['위촉', L.filter(x => x.stage === 'appointed')], dropped: ['중단', L.filter(x => x.stage === 'dropped')] };
  const c = (st) => L.filter(x => RC_STAGES.findIndex(s => s[0] === x.stage) >= RC_STAGES.findIndex(s => s[0] === st) && x.stage !== 'dropped').length;
  h.innerHTML = `<div class="card"><div class="card-h"><h2>리쿠르팅 흐름</h2><span class="sub">진행 중 ${open.length}명</span></div>
      <div class="funnel">${[['lead', '후보'], ['meet', '면담'], ['seminar', '설명회'], ['offer', '제안'], ['appointed', '위촉']].map(([k, l]) => `<div><b>${c(k)}</b><span>${l}</span></div>`).join('<i>›</i>')}</div>
      <div class="foot">FC들이 '내 정보 › 함께할 사람'에 등록한 후보도 여기 모여요. 체험 모드·소개 페이지·소득 시뮬레이터는 업무 › 리쿠르팅 도구에 있어요.</div>
      <button class="btn block" id="rcAdd" style="margin-top:10px">+ 후보 추가</button></div>
    ${fresh.length ? `<div class="card" style="border-left:4px solid var(--gold,#F2C14E)"><div class="row-b"><b>새로 등록된 후보 ${fresh.length}명</b><span class="tag t-warn">NEW</span></div>${fresh.map(x => { const o = (S.people || []).find(p => p.id === x.owner_id); return `<div class="row-b" style="padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer" data-rc="${x.id}"><span><b>${esc(x.name)}</b> <span class="muted" style="font-size:12px">${o ? esc(o.name) + ' 등록' : ''}${x.job ? ' · ' + esc(x.job) : ''}</span></span><span class="muted">›</span></div>`; }).join('')}</div>` : ''}
    ${(board || []).length > 1 ? `<div class="card"><div class="card-h"><h2>사람별</h2><span class="sub">이번 달 새 후보</span></div><div class="scroll"><table><thead><tr><th>이름</th><th class="num">후보</th><th class="num">면담</th><th class="num">설명회</th><th class="num">위촉</th><th class="num">이번 달</th></tr></thead><tbody>
      ${board.map(b => `<tr><td><b>${esc(b.name)}</b></td><td class="num">${b.total}</td><td class="num">${b.meet}</td><td class="num">${b.seminar}</td><td class="num"><b>${b.appointed}</b></td><td class="num">${b.this_month}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="seg">${Object.entries(F).map(([k, [l, a]]) => `<button data-rf="${k}" class="${S.rcF === k ? 'on' : ''}">${l} ${a.length}</button>`).join('')}</div>
    ${F[S.rcF][1].length ? F[S.rcF][1].map(rcCard).join('') : '<div class="card"><div class="empty">후보가 없어요</div></div>'}`;
  $('rcAdd').onclick = () => rcAddSheet(hubRecruit);
  h.querySelectorAll('[data-rf]').forEach(b => b.onclick = () => { S.rcF = b.dataset.rf; hubRecruit(); });
  h.querySelectorAll('[data-rc]').forEach(b => b.onclick = () => rcSheet(b.dataset.rc, hubRecruit));
}
async function renderMyRefs(){
  const box = $('refBox'); if (!box) return;
  const { data } = await sb.from('recruits').select('*').eq('owner_id', S.me.id).order('created_at', { ascending: false }).limit(20);
  box.innerHTML = `<div class="card"><div class="card-h"><h2>함께할 사람</h2>${(data || []).length ? `<span class="sub">내가 등록한 ${data.length}명</span>` : ''}</div>
    <div class="muted" style="font-size:13px">함께하면 좋을 분이 있으면 적어 두세요. <b>SM과 함께 리쿠르팅해요!</b></div>
    ${(data || []).map(x => `<div class="row-b" style="padding:7px 0;border-bottom:1px solid var(--line)"><span><b>${esc(x.name)}</b> <span class="tag ${rcStage(x.stage)[2]}">${rcStage(x.stage)[1]}</span></span><span class="muted" style="font-size:12px">${x.created_at.slice(5, 10).replace('-', '/')}</span></div>`).join('')}
    <button class="btn ghost block" id="refAdd" style="margin-top:10px">함께할 사람 등록</button></div>`;
  $('refAdd').onclick = () => (isManager() ? rcAddSheet(renderMyRefs) : rcAddSheet(renderMyRefs, true));
}

/* ---------------- 리쿠르팅 도구 (소개 페이지 · 체험 모드 · 소득 시뮬레이터 · QR) ---------------- */
const APP_BASE = 'https://seo9785.github.io/power-fc/';
function renderRecruitTool(){
  const box = $('rcToolBox'); if (!box) return;
  const items = [['intro.html', '앱 소개 페이지', '지원자에게 먼저 보내는 한 장 소개', 'qr-intro.png'], ['?demo=1', '체험 모드 (FC 화면)', '가짜 데이터로 앱을 직접 써 보기', 'qr-demo.png'], ['sim.html', '예상 소득 시뮬레이터', '월 계약으로 1년 소득 미리 보기', 'qr-sim.png']];
  box.innerHTML = `<div class="card"><h2>리쿠르팅 도구</h2><div class="muted" style="font-size:12px">면담 자리에서 QR을 보여 주거나 링크를 보내세요. 실제 고객 정보는 어디에도 나오지 않아요.</div>
    ${items.map(([u, t, s, q]) => `<div class="row-b" style="padding:10px 0;border-bottom:1px solid var(--line)"><div style="min-width:0;flex:1"><b>${t}</b><div class="muted" style="font-size:12px">${s}</div>
      <div style="display:flex;gap:6px;margin-top:6px"><a class="btn small ghost" href="${APP_BASE}${u}" target="_blank" rel="noopener">열기</a><button class="btn small ghost" data-rcshare="${u}" data-t="${t}">보내기</button></div></div>
      <img src="${q}" alt="${t} QR" width="76" height="76" style="flex-shrink:0;margin-left:8px;border-radius:6px;background:#fff" data-qr="${q}" /></div>`).join('')}
    <div class="foot">QR을 누르면 크게 보여요. 체험 모드는 화면 위 노란 띠에서 SM 화면으로도 바꿔 볼 수 있어요.</div></div>`;
  box.querySelectorAll('[data-rcshare]').forEach(b => b.onclick = () => shareText(`${b.dataset.t}\n${APP_BASE}${b.dataset.rcshare}`));
  box.querySelectorAll('[data-qr]').forEach(im => im.onclick = () => {
    const d = document.createElement('div'); d.className = 'nt-wrap'; d.innerHTML = `<div class="nt-card" style="text-align:center"><img src="${im.dataset.qr}" style="width:100%;max-width:320px" alt="QR" /><div class="muted" style="margin-top:8px">${esc(im.alt)}</div></div>`;
    d.onclick = () => d.remove(); document.body.appendChild(d); });
}

/* ---------------- 신입 트랙 (팀별로 SM이 기간·항목을 정함) ---------------- */
const ROOKIE_KEY = 'rookie_track', ROOKIE_CFG = 'rookie_track';
const ROOKIE_METRICS = { push: ['폰 알림 켜기', 0, ''], lead: ['가망고객 등록', 10, '명'], ta: ['누적 TA', 100, '통'], pol: ['계약', 1, '건'], w3: ['3W 달성', 1, '회'], info: ['정보전달 보내기', 1, '회'] };
const ROOKIE_DEF = { days: 90, items: [
  { k: 'push', t: '폰 알림 켜기', m: 'push' }, { k: 'edu', t: '위촉 교육 수료' }, { k: 'lead10', t: '가망고객 10명 등록', m: 'lead', n: 10 }, { k: 'ta100', t: '누적 TA 100통', m: 'ta', n: 100 },
  { k: 'ride3', t: 'SM 동행 상담 3회' }, { k: 'first', t: '첫 계약', m: 'pol', n: 1 }, { k: 'info', t: '첫 정보전달 보내기', m: 'info', n: 1 }, { k: 'prod', t: '주력 상품 3개 설명 연습' },
  { k: 'claim', t: '고객 청구 1건 도와보기' }, { k: 'three', t: '계약 3건', m: 'pol', n: 3 }, { k: 'w3', t: '3W 한 번 달성', m: 'w3', n: 1 } ] };
async function rookieCfg(teamId){
  S.rkCfg = S.rkCfg || {};
  if (S.rkCfg[teamId] && S.rkCfg[teamId].at > Date.now() - 60000) return S.rkCfg[teamId].v;
  const { data } = teamId ? await sb.from('team_settings').select('value').eq('team_id', teamId).eq('key', ROOKIE_CFG).maybeSingle() : { data: null };
  const v = Object.assign({}, ROOKIE_DEF, data?.value || {}); S.rkCfg[teamId] = { at: Date.now(), v }; return v;
}
const rookieStart = (p) => (p.appointed_at || (p.rookie ? p.approved_at || p.created_at : '') || '').slice(0, 10);   // 위촉일이 있거나 '신입'으로 지정된 사람만
const rookieDay = (p) => { const s = rookieStart(p); return s ? Math.floor((Date.now() - new Date(s)) / 864e5) + 1 : null; };
async function inRookie(p){   // 개인 종료일(SM이 늘리거나 줄임)이 있으면 그걸, 없으면 팀 기간
  if (!p || !['FC', 'ASM'].includes(p.grade)) return false;
  const cfg = await rookieCfg(p.team_id); const man = await rookieMan(p.id);
  if (man._until) return iso(new Date()) <= man._until;
  const d = rookieDay(p); return d !== null && d >= 1 && d <= cfg.days;
}
async function rookieMan(mid){ const { data } = await sb.from('member_settings').select('value').eq('member_id', mid).eq('key', ROOKIE_KEY).maybeSingle(); return data?.value || {}; }
async function rookieStatus(p){
  const since = rookieStart(p) || '2000-01-01';
  const [cfg, leads, ta, pols, w3, info, man, push] = await Promise.all([rookieCfg(p.team_id),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('member_id', p.id).then(r => r.count || 0),
    sb.from('daily_plans').select('ta_done').eq('member_id', p.id).gte('day', since).then(r => (r.data || []).reduce((s, x) => s + (x.ta_done || 0), 0)),
    sb.from('policies').select('id', { count: 'exact', head: true }).eq('recruiter_id', p.id).in('status', ['정상', '미결']).then(r => r.count || 0),
    sb.rpc('three_w', { p_member: p.id }).then(r => ((r.data || [])[0] || {}).best || 0),
    sb.from('member_settings').select('value').eq('member_id', p.id).eq('key', INFO_DONE).maybeSingle().then(r => Object.keys(r.data?.value || {}).filter(k => !k.endsWith(':names')).length),
    rookieMan(p.id),
    p.id === S.me.id ? pushState().then(s => !!(s.can && s.sub)).catch(() => false) : Promise.resolve(null)]);
  const have = { lead: leads, ta, pol: pols, w3, info };
  const items = cfg.items.map(it => {
    if (!it.m) return { ...it, ty: 'manual', done: !!man[it.k], val: '' };
    if (it.m === 'push') return { ...it, ty: push === null ? 'manual' : 'auto', done: push === null ? !!man[it.k] : push, val: '' };
    const n = it.n || ROOKIE_METRICS[it.m][1], v = have[it.m] || 0;
    return { ...it, ty: 'auto', done: v >= n, val: `${v}/${n}${ROOKIE_METRICS[it.m][2]}` };
  });
  const day = rookieDay(p), until = man._until || (rookieStart(p) ? iso(addD(new Date(rookieStart(p)), cfg.days - 1)) : null);
  return { items, man, cfg, done: items.filter(x => x.done).length, day, until };
}
const rkItemRow = (x, attrs) => `<label class="row-b" style="padding:7px 0;border-bottom:1px solid var(--line);font-size:14px"><span>${x.done ? '[완료]' : '[ ]'} ${esc(x.t)}${x.val && !x.done ? ` <span class="muted" style="font-size:12px">${x.val}</span>` : ''}</span>
  ${x.ty === 'manual' ? `<input type="checkbox" ${attrs} data-rk="${esc(x.k)}" ${x.done ? 'checked' : ''} />` : '<span class="muted" style="font-size:11px">자동</span>'}</label>`;
async function renderRookieToday(el){
  if (!el) return; if (!(await inRookie(S.me))){ el.innerHTML = ''; return; }
  const st = await rookieStatus(S.me); const pct = Math.round(st.done / Math.max(1, st.items.length) * 100);
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--ok)"><div class="row-b"><b>신입 트랙 · D+${st.day}</b><span class="sub">${st.done}/${st.items.length} 완료${st.until ? ` · ${kDate(st.until)}까지` : ''}</span></div>
    <div class="bar" style="margin-top:8px"><i style="width:${pct}%"></i></div>
    <details style="margin-top:8px" ${st.done < 4 ? 'open' : ''}><summary class="sub">할 일 보기</summary>${st.items.map(x => rkItemRow(x, '')).join('')}</details></div>`;
  el.querySelectorAll('[data-rk]').forEach(c => c.onchange = async () => {
    const man = Object.assign({}, st.man); if (c.checked) man[c.dataset.rk] = iso(new Date()); else delete man[c.dataset.rk];
    await sb.from('member_settings').upsert({ member_id: S.me.id, key: ROOKIE_KEY, value: man }); renderRookieToday(el); });
}
function rookieCfgSheet(teamId, teamName, after){
  rookieCfg(teamId).then(cfg0 => {
    const cfg = JSON.parse(JSON.stringify(cfg0));
    document.getElementById('ldSheet')?.remove();
    const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap'; document.body.appendChild(d);
    const close = () => d.remove();
    const render = () => {
      d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">${esc(teamName)} 신입 트랙 설정</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
        <div class="muted" style="font-size:12px;margin-top:4px">이 팀 신입 모두에게 적용돼요. 사람마다 기간을 따로 늘리거나 줄이려면 신입 카드에서 '종료일'을 바꾸세요.</div>
        <label>기간 (위촉일부터)</label><div style="display:flex;gap:8px;align-items:center"><input id="rcDays" type="number" min="7" max="365" value="${cfg.days}" style="width:110px" /><span>일</span>
          <div class="seg" style="margin:0">${[30, 60, 90, 120, 180].map(n => `<button data-dd="${n}" class="${cfg.days === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>
        <label style="margin-top:14px">항목 (위에서부터 순서대로)</label>
        ${cfg.items.map((it, i) => `<div style="display:flex;gap:6px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line)">
          <input data-it="${i}" value="${esc(it.t)}" style="flex:1" />
          ${it.m && it.m !== 'push' ? `<input data-in="${i}" type="number" min="1" value="${it.n || ROOKIE_METRICS[it.m][1]}" style="width:64px" title="목표" /><span class="muted" style="font-size:12px">${ROOKIE_METRICS[it.m][2]}</span>` : `<span class="tag ${it.m ? 't-ok' : 't-sub'}" style="flex-shrink:0">${it.m ? '자동' : '체크'}</span>`}
          <button class="icon-btn" data-up="${i}" title="위로" ${i ? '' : 'disabled'}>↑</button><button class="icon-btn" data-del="${i}" title="지우기" style="color:var(--bad)">✕</button></div>`).join('')}
        <div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost small" style="flex:1" id="rcAddMan">+ 체크 항목</button>
          <select id="rcAddAuto" style="flex:1"><option value="">+ 자동 항목</option>${Object.entries(ROOKIE_METRICS).map(([k, [t]]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
        <div style="display:flex;gap:8px;margin-top:14px"><button class="btn" style="flex:2" id="rcCfgSave">저장</button><button class="btn ghost" style="flex:1" id="rcCfgReset">기본값</button></div></div>`;
      $('ldX').onclick = close;
      const sync = () => { cfg.days = Math.max(7, Math.min(365, Number($('rcDays').value) || 90));
        d.querySelectorAll('[data-it]').forEach(x => { cfg.items[x.dataset.it].t = x.value.trim() || cfg.items[x.dataset.it].t; });
        d.querySelectorAll('[data-in]').forEach(x => { cfg.items[x.dataset.in].n = Math.max(1, Number(x.value) || 1); }); };
      d.querySelectorAll('[data-dd]').forEach(b => b.onclick = () => { sync(); cfg.days = Number(b.dataset.dd); render(); });
      d.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { sync(); cfg.items.splice(Number(b.dataset.del), 1); render(); });
      d.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { sync(); const i = Number(b.dataset.up); [cfg.items[i - 1], cfg.items[i]] = [cfg.items[i], cfg.items[i - 1]]; render(); });
      $('rcAddMan').onclick = () => { sync(); cfg.items.push({ k: 'c' + Date.now().toString(36), t: '새 항목' }); render(); };
      $('rcAddAuto').onchange = (e) => { const m = e.target.value; if (!m) return; sync(); const [t, n, u] = ROOKIE_METRICS[m]; cfg.items.push({ k: 'a' + Date.now().toString(36), t: n ? `${t} ${n}${u}` : t, m, n: n || undefined }); render(); };
      $('rcCfgSave').onclick = async () => { sync(); if (!cfg.items.length) return toast('항목을 하나 이상 넣어 주세요');
        const { error } = await sb.from('team_settings').upsert({ team_id: teamId, key: ROOKIE_CFG, value: { days: cfg.days, items: cfg.items }, updated_at: new Date().toISOString() });
        if (error) return toast('저장 실패: ' + error.message); S.rkCfg = {}; toast('저장했어요'); close(); if (after) after(); };
      $('rcCfgReset').onclick = () => { const r = JSON.parse(JSON.stringify(ROOKIE_DEF)); cfg.days = r.days; cfg.items = r.items; render(); };
    };
    render(); d.onclick = (e) => { if (e.target === d) close(); };
  });
}
async function hubRookie(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const { data } = await sb.from('profiles').select('*').eq('active', true).in('grade', ['FC', 'ASM']).order('name');
  const teamId = isBranch() ? (S.leadTeam || S.me.team_id || S.teams[0]?.id) : S.me.team_id;
  const teamName = (S.teams.find(t => t.id === teamId) || {}).name || '우리 팀';
  const all = (data || []).filter(p => p.team_id === teamId);
  const flags = await Promise.all(all.map(inRookie)); const ppl = all.filter((_, i) => flags[i]);
  const cfg = await rookieCfg(teamId);
  if (!$('hub')) return;
  const sts = await Promise.all(ppl.map(rookieStatus));
  h.innerHTML = `${isBranch() ? `<div class="card" style="padding:10px 12px"><select id="rkTeam">${S.teams.map(t => `<option value="${t.id}" ${t.id === teamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
    <div class="card"><div class="card-h"><h2>${esc(teamName)} 신입 트랙</h2><span class="sub">위촉 후 ${cfg.days}일 · ${cfg.items.length}개 항목</span></div>
      <div class="foot" style="margin-top:0">자동 항목은 앱 기록으로 체크되고, 체크 항목은 SM이나 본인이 체크해요.</div>
      <button class="btn ghost block" id="rkCfg" style="margin-top:10px">기간·항목 설정</button></div>
    ${ppl.length ? ppl.map((p, i) => { const s = sts[i], pct = Math.round(s.done / Math.max(1, s.items.length) * 100); return `<div class="card"><div class="row-b"><b>${esc(p.name)}</b><span class="sub">D+${s.day ?? '-'} · ${s.done}/${s.items.length}</span></div>
      <div class="bar" style="margin-top:6px"><i style="width:${pct}%"></i></div>
      <div class="row-b" style="margin-top:8px;font-size:13px"><span class="muted">종료일${s.man._until ? ' (개인 지정)' : ''}</span><span style="display:flex;gap:6px;align-items:center"><input type="date" data-until="${p.id}" value="${s.until || ''}" style="width:150px;padding:6px" />${s.man._until ? `<button class="btn small ghost" data-unreset="${p.id}">팀 기간</button>` : ''}</span></div>
      <details style="margin-top:6px"><summary class="sub">항목 보기</summary>${s.items.map(x => rkItemRow(x, `data-rm="${p.id}"`)).join('')}</details></div>`; }).join('')
      : `<div class="card"><div class="empty">지금 트랙 중인 신입이 없어요.<br><span class="sub">팀원 관리에서 위촉일을 넣으면 위촉일부터 ${cfg.days}일 동안 여기 떠요.</span></div></div>`}`;
  $('rkCfg').onclick = () => rookieCfgSheet(teamId, teamName, hubRookie);
  if ($('rkTeam')) $('rkTeam').onchange = (e) => { S.leadTeam = e.target.value; hubRookie(); };
  const saveMan = async (mid, man) => { const { error } = await sb.from('member_settings').upsert({ member_id: mid, key: ROOKIE_KEY, value: man }); if (error) toast(error.message); return !error; };
  h.querySelectorAll('[data-rm]').forEach(c => c.onchange = async () => {
    const i = ppl.findIndex(p => p.id === c.dataset.rm); const man = Object.assign({}, sts[i].man);
    if (c.checked) man[c.dataset.rk] = iso(new Date()); else delete man[c.dataset.rk];
    if (await saveMan(c.dataset.rm, man)){ sts[i].man = man; toast('저장했어요'); } });
  h.querySelectorAll('[data-until]').forEach(inp => inp.onchange = async () => {
    const i = ppl.findIndex(p => p.id === inp.dataset.until); const man = Object.assign({}, sts[i].man);
    if (inp.value) man._until = inp.value; else delete man._until;
    if (await saveMan(inp.dataset.until, man)){ toast(inp.value ? `${kDate(inp.value)}까지로 바꿨어요` : '팀 기간으로 돌렸어요'); hubRookie(); } });
  h.querySelectorAll('[data-unreset]').forEach(b => b.onclick = async () => {
    const i = ppl.findIndex(p => p.id === b.dataset.unreset); const man = Object.assign({}, sts[i].man); delete man._until;
    if (await saveMan(b.dataset.unreset, man)) hubRookie(); });
}

/* ---------------- 다이렉트 자동차보험 ---------------- */
const CAR_RE = /^https:\/\/azm\.kr\/[A-Za-z0-9_-]{2,40}$/;
const normCar = (u) => { u = String(u || '').trim(); if (!u) return ''; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; return u.replace(/^http:\/\//i, 'https://').replace(/\/+$/, ''); };
const fmtPhone = (p) => String(p || '').replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
const kDate = (d) => { const x = new Date(d + 'T00:00:00'); return `${x.getMonth() + 1}월 ${x.getDate()}일`; };
function carMsg(customer, renew){
  const me = S.me;
  return `안녕하세요${customer ? `, ${customer} 고객님` : ''}. ${me.name} 설계사입니다.
${renew ? `자동차보험 갱신일(${kDate(renew)})이 다가와 안내드려요.` : '자동차보험 가입이나 갱신 준비하실 때 참고하시라고 안내드려요.'}
아래 링크에서 여러 보험사의 다이렉트 자동차보험료를 비교해 보시고 바로 가입하실 수 있어요.
👉 ${me.car_link}
궁금하신 점은 언제든 편하게 연락 주세요.${me.phone ? ` (${fmtPhone(me.phone)})` : ''}`;
}
async function carSend(customer, policyId, renew){
  if (!S.me.car_link){ toast('먼저 내 정보에서 다이렉트 자동차보험 내 주소를 등록해 주세요'); S.tab = 'more'; renderShell(); return false; }
  const text = carMsg(customer, renew);
  if (!(await shareText(text))) return false;
  await sb.from('car_sends').insert({ customer: customer || null, policy_id: policyId || null });
  S.carDue = null; S.carHist = null;
  return true;
}
async function loadCarDue(){
  if (S.carDue && S.carDue.at > Date.now() - 60000) return S.carDue.rows;
  const { data } = await sb.rpc('car_due', { p_member: S.me.id, p_days: 35 });
  S.carDue = { at: Date.now(), rows: data || [] }; return S.carDue.rows;
}
async function renderCarDue(el, compact){
  if (!el) return; const rows = await loadCarDue().catch(() => []);
  if (!rows.length){ el.innerHTML = compact ? '' : '<div class="muted" style="margin-top:12px;font-size:12px">35일 안에 자동차보험 갱신이 다가오는 내 고객이 없어요.</div>'; return; }
  const recent = (t) => t && (Date.now() - new Date(t)) < 60 * 864e5;
  const left = rows.filter(r => !recent(r.last_sent)).length;
  const list = rows.map(r => `<div class="row-b" style="padding:9px 0;border-bottom:1px solid var(--line)"><div><b>${esc(r.customer)}</b> <span class="tag ${r.days_left <= 7 ? 't-bad' : 't-warn'}">D-${r.days_left}</span>${recent(r.last_sent) ? ' <span class="tag t-ok">보냄</span>' : ''}
      <div class="muted" style="font-size:12px">갱신 ${kDate(r.renew_on)} · ${esc(r.insurer || '')}</div></div>
      <button class="btn small ${recent(r.last_sent) ? 'ghost' : ''}" data-car="${esc(r.policy_id)}">${recent(r.last_sent) ? '다시 보내기' : '안내 보내기'}</button></div>`).join('');
  el.innerHTML = compact
    ? `<div class="card" style="border-left:4px solid var(--warn)"><div class="row-b"><b>자동차보험 갱신 다가오는 고객 ${rows.length}명</b>${left ? `<span class="sub">안 보낸 ${left}명</span>` : ''}</div>${list}<div class="foot">버튼을 누르면 내 다이렉트 주소가 담긴 안내가 카톡·문자로 가요</div></div>`
    : `<div style="margin-top:14px"><b>갱신 다가오는 고객</b> <span class="muted" style="font-size:12px">(35일 안 · ${rows.length}명)</span>${list}</div>`;
  el.querySelectorAll('[data-car]').forEach(b => b.onclick = async () => {
    const r = rows.find(x => x.policy_id === b.dataset.car);
    if (await carSend(r.customer, r.policy_id, r.renew_on)) renderCarDue(el, compact);
  });
}
async function renderCarTool(){
  const box = $('carBox'); if (!box) return; const link = S.me.car_link;
  box.innerHTML = `<div class="card"><h2>다이렉트 자동차보험 안내</h2>
    ${!link ? `<div class="exp-note">에즈라이프 전산의 <b>내 고유 다이렉트 주소</b>를 내 정보에 한 번만 등록하면, 여기서 고객에게 바로 안내를 보낼 수 있어요.</div><button class="btn block" id="carGoMe" style="margin-top:10px">내 주소 등록하러 가기</button>`
    : `<div class="muted" style="font-size:12px">내 주소 <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link.replace('https://', ''))}</a> · 고객이 이 주소로 가입하면 내 실적으로 잡혀요</div>
      <label>고객 이름 (선택)</label><input id="carCust" autocomplete="off" placeholder="예: 홍길동" />
      <button class="btn block" id="carGo" style="margin-top:8px">카톡·문자로 안내 보내기</button>
      <details style="margin-top:8px"><summary class="sub">보낼 문구 미리 보기</summary><div id="carPrev" style="white-space:pre-wrap;font-size:13px;margin-top:6px;background:var(--bg);padding:10px;border-radius:10px"></div></details>
      <div id="carDueT"></div><div id="carHist"></div>`}</div>`;
  if ($('carGoMe')) $('carGoMe').onclick = () => { S.tab = 'more'; renderShell(); };
  if (!link) return;
  const prev = () => { $('carPrev').textContent = carMsg($('carCust').value.trim()); };
  prev(); $('carCust').oninput = prev;
  $('carGo').onclick = async () => { const c = $('carCust').value.trim(); if (await carSend(c)){ $('carCust').value = ''; prev(); toast('보냈어요'); renderCarHist(); renderCarDue($('carDueT')); } };
  renderCarDue($('carDueT')); renderCarHist();
}
async function renderCarHist(){
  const el = $('carHist'); if (!el) return;
  const { data } = await sb.from('car_sends').select('customer,sent_at').eq('member_id', S.me.id).order('sent_at', { ascending: false }).limit(5);
  if (!data || !data.length) return (el.innerHTML = '');
  const mon = new Date(); mon.setDate(1); mon.setHours(0, 0, 0, 0);
  const { count } = await sb.from('car_sends').select('id', { count: 'exact', head: true }).eq('member_id', S.me.id).gte('sent_at', mon.toISOString());
  el.innerHTML = `<div style="margin-top:14px"><b>최근 보낸 안내</b> <span class="muted" style="font-size:12px">이번 달 ${count || 0}건</span>
    ${data.map(x => `<div class="row-b" style="padding:6px 0;font-size:13px"><span>${esc(x.customer || '(이름 없이 보냄)')}</span><span class="muted">${new Date(x.sent_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}</span></div>`).join('')}</div>`;
}

/* 보험사 로고 — 홈페이지 아이콘을 받아 쓰고, 못 받거나 너무 작으면 회사 색 글자 배지 */
function insLogo(name){
  const L = (window.INS_LOGO || {})[name]; if (!L) return '<span class="ins-logo"></span>';
  const [dom, txt, col] = L, badge = `<span class="ins-badge" style="background:${col}">${esc(txt)}</span>`;
  if (!dom) return `<span class="ins-logo">${badge}</span>`;
  return `<span class="ins-logo">${badge}<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&amp;sz=64" alt="" loading="lazy" referrerpolicy="no-referrer" onload="if(this.naturalWidth<32)this.remove();else this.parentNode.classList.add('img')" onerror="this.remove()"></span>`;
}
const TOOL_GROUPS = ['고객 상담', '요청 · 안내', '전산 · 서류'];
function toolList(){
  return [
    ['meet', '만나서 상담', '고객 고르면 근황부터 마무리까지 순서대로', 'meetBox', '고객 상담'],
    ['bojang', '보장분석', '기존·신규 보장 정리와 전후 비교표', 'bojangBox', '고객 상담'],
    ['mzc', '메리츠 동의서', '고객 동의 받고 보장 불러오기', 'mzcBox', '고객 상담'],
    ['health', '고지사항 분석', '건강e음 PDF로 병력 정리', 'healthBox', '고객 상담'],
    ['claim', '보험금 청구서', '예상 보험금 보고 청구서 · 고객 서명까지', 'claimBox', '고객 상담'],
    ['car', '자동차 다이렉트', '내 주소로 안내 보내기', 'carBox', '고객 상담'],
    ['counsel', '상담자료실', '좋은 자료 같이 쓰고 카톡으로 보내기', 'counselBox', '고객 상담'],
    ['secreq', '비서에게 요청', '고객등록·가입제안서·청구 맡기기', 'secReqBox', '요청 · 안내'],
    ['info', '주간 정보전달', '토요일 청구 · 월요일 정보 문구', 'infoBox', '요청 · 안내'],
    ...(isManager() ? [['rc', '리쿠르팅 도구', '소개 페이지 · 체험 모드 · 소득 시뮬레이터', 'rcToolBox', '요청 · 안내']] : []),
    ['ins', '보험사 전산', '전산 주소 · 콜센터 · 상품개정·인수기준 자료', 'insBox', '전산 · 서류'],
  ];
}
/* 예전 위치(#bojangBox 등)로 찾아가던 버튼·메뉴도 그 도구를 열게 */
/* 2026-12-05 합침: 예상 보험금 → 보험금 청구서 안, 보험사 자료실 → 보험사 전산 안, 소득 시뮬레이터 → 리쿠르팅 도구(관리자) */
const TOOL_SUB = { estBox: ['claim', 'claimSub', 'est'], claimBox: ['claim', 'claimSub', 'form'], insDocBox: ['ins', 'insSub', 'doc'], insBox: ['ins', 'insSub', 'link'], insQ: ['ins', 'insSub', 'link'] };
function toolBySel(sel){ const id = String(sel || '').replace(/^#/, ''); if (TOOL_SUB[id]){ const [t, k, v] = TOOL_SUB[id]; S[k] = v; return t; } const t = toolList().find(x => x[3] === id || (id === 'insQ' && x[0] === 'ins') || (id === 'hbSend' && x[0] === 'health')); return t ? t[0] : null; }
/* 업무 목록 위 알림: 비서가 인증번호를 기다림 */
async function toolAlerts(el){
  if (!el || isSec() || S.otpAsk) return;
  const tmp = document.createElement('div');
  try { await SEC.reqBox(tmp); } catch (_) {}   // 화면에 안 붙인 칸이라 버튼 연결은 실패해도 됨 — 개수만 셈
  const n = tmp.querySelectorAll('[data-otw]').length;
  if (!n || !$('tlAlert')) return;
  el.innerHTML = `<div class="card warn"><div class="row-b"><b style="color:var(--bad)">비서가 인증번호를 기다려요 ${n}건</b><button class="btn small" id="tlOtp">보내기</button></div></div>`;
  $('tlOtp').onclick = () => { S.toolSel = 'secreq'; viewTools(); scrollTo(0, 0); };
}
function viewTools(){
  if (!S.insOv){ loadInsOverrides().then(viewTools).catch(() => { S.insOv = {}; viewTools(); }); return; }
  const v = $('view'); S.insKind = S.insKind || 'all'; S.insQ = S.insQ || '';
  const list = (window.INSURERS || []).map(x => S.insOv[x[1]] ? [x[0], x[1], S.insOv[x[1]], x[3], 'fixed'] : x)
    .filter(x => (S.insKind === 'all' || x[0] === S.insKind) && (!S.insQ || x[1].toLowerCase().includes(S.insQ.toLowerCase())));
  /* 업무 도구 — 목록에서 하나를 고르면 그 도구만 열림 (2026-12-05 정리: 예전엔 10개가 한 화면에 다 펼쳐져 7,000px 넘게 길었음)
     [키, 이름, 한 줄 설명, 담을 자리(id), 묶음] — 이름은 전체 메뉴·즐겨찾기(tools|이름)와 같아야 함 */
  const TL = toolList();
  const cur = TL.find(t => t[0] === S.toolSel);
  if (!cur){ S.toolSel = null;
    v.innerHTML = `<div id="tlAlert"></div>${TOOL_GROUPS.map(g => { const L = TL.filter(t => t[4] === g); return L.length ? `<div class="tl-sec"><div class="tl-sh">${g}</div><div class="tl-grid">${L.map(t => `<button class="tl-card" type="button" data-tool="${t[0]}">${icBadge(icFor(t[1]), 'lg')}<b>${t[1]}</b><span>${t[2]}</span></button>`).join('')}</div></div>` : ''; }).join('')}`;
    v.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { S.toolSel = b.dataset.tool; viewTools(); scrollTo(0, 0); });
    toolAlerts($('tlAlert'));
    return;
  }
  const sub = cur[0] === 'claim' ? [S.claimSub = S.claimSub || 'form', 'claimSub', [['form', '청구서 · 고객 서명'], ['est', '예상 보험금']]]
    : cur[0] === 'ins' ? [S.insSub = S.insSub || 'link', 'insSub', [['link', '전산 주소 · 콜센터'], ['doc', '상품 자료실']]] : null;
  if (typeof MEET !== 'undefined') MEET.hit('tool:' + cur[0]);
  const box0 = (id) => cur[3] === id;
  const box = (id) => !sub ? box0(id) : ({ claimBox: S.claimSub === 'form', estBox: S.claimSub === 'est', insBox: S.insSub === 'link', insDocBox: S.insSub === 'doc' })[id] && box0(cur[0] === 'claim' ? 'claimBox' : 'insBox');
  v.innerHTML = `<div class="tl-back"><button class="btn small ghost" id="tlBack" type="button">업무 목록</button>${icBadge(icFor(cur[1]))}<b>${cur[1]}</b></div>
    ${sub ? `<div class="seg">${sub[2].map(([k, l]) => `<button data-tsub="${k}" class="${sub[0] === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    ${box('meetBox') ? '<div id="meetBox"></div>' : ''}${box('secReqBox') ? '<div id="secReqBox"></div>' : ''}${box('infoBox') ? '<div id="infoBox"></div>' : ''}${box('rcToolBox') ? '<div id="rcToolBox"></div>' : ''}
    ${box('simBox') ? `<div class="card" id="simBox"><div class="row-b"><div><b>예상 소득 시뮬레이터</b><div class="muted" style="font-size:12px">월 계약 건수·보험료로 1년 소득 미리 보기</div></div><a class="btn small ghost" href="sim.html" target="_blank" rel="noopener">열기</a></div></div>` : ''}${box('carBox') ? '<div id="carBox"></div>' : ''}
    ${box('insBox') ? `<div class="card"><h2>보험사 전산 · 콜센터</h2>
      <input id="insQ" placeholder="보험사 검색 (예: 메리츠)" value="${esc(S.insQ)}" />
      <div class="seg" style="margin-top:8px">${[['all', '전체'], ['life', '생보'], ['damage', '손보']].map(([k, l]) => `<button data-ik="${k}" class="${S.insKind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${list.map(x => `<div class="row-b" style="padding:9px 0;border-bottom:1px solid var(--line);align-items:center;gap:8px"><a href="${esc(x[2])}" target="_blank" rel="noopener" class="ins-name" style="font-weight:700;color:var(--text);text-decoration:none">${insLogo(x[1])}<span>${esc(x[1])} <span class="muted" style="font-size:12px">${x[0] === 'life' ? '생보' : '손보'} ${ic('ext',12)}</span>${x[4] === 'down' ? ' <span class="tag t-bad">접속 안 됨 · 새 주소 확인 필요</span>' : String(x[4] || '').startsWith('hours:') ? ` <span class="tag t-sub">접속 ${esc(x[4].slice(6))}</span>` : ''}</span></a><span style="display:flex;gap:8px;align-items:center">${S.me.is_owner ? `<button class="icon-btn" data-insedit="${esc(x[1])}" title="주소 고치기" style="font-size:12px;color:var(--sub)">수정</button>` : ''}<a href="tel:${esc(x[3])}" class="muted" style="text-decoration:none;white-space:nowrap">${ic('phone',13)} ${esc(x[3])}</a></span></div>`).join('') || '<div class="empty">없어요</div>'}
      <div class="muted" style="margin-top:8px">GA 영업 전산 주소예요 (출처: 인슈포탈). 보험사 사정으로 주소가 바뀔 수 있어요.</div></div>` : ''}
    ${box('mzcBox') ? '<div id="mzcBox"></div>' : ''}${box('bojangBox') ? '<div id="bojangBox"></div>' : ''}${box('insDocBox') ? '<div id="insDocBox"></div>' : ''}${box('healthBox') ? '<div id="healthBox"></div>' : ''}${box('estBox') ? '<div id="estBox"></div>' : ''}${box('counselBox') ? '<div id="counselBox"></div>' : ''}
    ${box('claimBox') ? '<div id="claimBox"></div><div class="card muted">보험사 공식 청구서는 양식이 모이는 대로 추가돼요.</div>' : ''}`;
  $('tlBack').onclick = () => { S.toolSel = null; viewTools(); scrollTo(0, 0); };
  if (sub) v.querySelectorAll('[data-tsub]').forEach(b => b.onclick = () => { S[sub[1]] = b.dataset.tsub; viewTools(); });
  if (box('meetBox')) MEET.renderTool($('meetBox')).catch(e => toast(e.message));
  if (box('secReqBox')) SEC.reqBox($('secReqBox')).catch(() => {});
  if (box('infoBox')) renderInfoTool(); if (box('rcToolBox')) renderRecruitTool(); if (box('carBox')) renderCarTool(); if (box('claimBox')) renderClaims();
  if (box('mzcBox')) window.renderMzc?.(); if (box('bojangBox')) renderBojang(); if (box('insDocBox')) renderInsDocs($('insDocBox'), false).catch(() => {}); if (box('healthBox')) renderHealth(); if (box('estBox')) renderEstBox(); if (box('counselBox') && typeof COUNSEL !== 'undefined') COUNSEL.render($('counselBox')).catch(e => toast(e.message));
  if ($('insQ')){
  $('insQ').oninput = (e) => { S.insQ = e.target.value; const pos = e.target.selectionStart; viewTools(); const n = $('insQ'); n.focus(); n.setSelectionRange(pos, pos); };
  v.querySelectorAll('[data-ik]').forEach(b => b.onclick = () => { S.insKind = b.dataset.ik; viewTools(); });
  }
  v.querySelectorAll('[data-insedit]').forEach(b => b.onclick = async () => {   // 운영자: 전산 주소 고치기 (지점 전체에 적용)
    const name = b.dataset.insedit; const cur = (S.insOv[name]) || ((window.INSURERS || []).find(x => x[1] === name) || [])[2] || '';
    const url = prompt(`${name} 전산 주소 (비우면 기본 주소로)`, cur); if (url === null) return;
    const ov = Object.assign({}, S.insOv); const u = url.trim();
    if (u && !/^https?:\/\//.test(u)) return toast('http:// 또는 https:// 로 시작하는 주소를 넣어 주세요');
    if (u) ov[name] = u; else delete ov[name];
    const { error } = await sb.from('branch_settings').upsert({ key: 'insurer_links', value: ov });
    if (error) return toast('저장 실패: ' + error.message);
    S.insOv = ov; toast(u ? `${name} 주소를 바꿨어요` : `${name} 기본 주소로 돌렸어요`); viewTools();
  });
}

/* 고객등록 동의서 FAX */
function renderConsent(){
  const box = $('consentBox'); if (!box) return; const F = window.CONSENT_FORMS || {};
  box.innerHTML = `<div class="card"><h2>고객등록 동의서</h2>
    <div class="muted" style="font-size:12px">보험사 양식에 고객 이름·날짜·담당자를 채워 PDF로 만들어요. <b>'동의함' 체크와 서명은 고객이 직접</b> 해야 해요.</div>
    <label>보험사</label><select id="csIns">${Object.keys(F).map(k => `<option>${esc(k)}</option>`).join('')}</select>
    <label>고객 이름</label><input id="csName" autocomplete="off" />
    <label>동의일</label><input id="csDate" type="date" value="${iso(new Date())}" />
    <div id="csInfo" class="muted" style="font-size:12px;margin-top:6px"></div>
    <button class="btn block" id="csGo" style="margin-top:8px">동의서 PDF 만들기</button>
    <div class="muted" style="font-size:12px;margin-top:6px">지금 있는 양식: ${esc(Object.keys(F).join(', '))} · 다른 보험사는 양식이 들어오는 대로 추가돼요</div></div>`;
  const info = () => { const t = F[$('csIns').value] || {}; const fx = t.fax || faxOf($('csIns').value); $('csInfo').innerHTML = (fx ? `보낼 FAX <b>${esc(fx)}</b>` : 'FAX 번호는 보험사 GA 전산에서 확인해 주세요') + (t.note ? ' · ' + esc(t.note) : ''); };
  $('csIns').onchange = info; info();
  $('csGo').onclick = async () => {
    const ins = $('csIns').value, t = F[ins], d = $('csDate').value || iso(new Date()), name = $('csName').value.trim();
    if (!name) return toast('고객 이름을 넣어 주세요');
    const team = S.teams.find(x => x.id === S.me.team_id)?.name || '';
    const v = { name, name2: name, relation: '본인', yyyy: d.slice(0, 4), yy: d.slice(2, 4), mm: String(Number(d.slice(5, 7))), dd: String(Number(d.slice(8, 10))), fcOrg: `에즈 파워지점 ${team}`, fcName: S.me.name };
    v.yy2 = v.yy; v.mm2 = v.mm; v.dd2 = v.dd;
    $('csGo').disabled = true; $('csGo').textContent = '만드는 중…';
    try { await buildFormPdf(t, v, `동의서_${ins}_${name}_${d}.pdf`); toast('PDF를 만들었어요'); } catch (e) { toast('실패: ' + e.message); }
    $('csGo').disabled = false; $('csGo').textContent = '동의서 PDF 만들기';
  };
}
async function buildFormPdf(t, v, filename){
  if (!window.PDFLib) await loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js');
  if (!window.fontkit) await loadScript('https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js');
  S.krFont = S.krFont || await (await fetch('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/nanumgothic/NanumGothic-Regular.ttf')).arrayBuffer();
  const doc = await PDFLib.PDFDocument.load(await (await fetch(t.file)).arrayBuffer()); doc.registerFontkit(fontkit);
  const font = await doc.embedFont(S.krFont, { subset: false });   // subset:true 는 NanumGothic 글자가 빠지는 버그
  for (const [k, pos] of Object.entries(t.fields)) { if (!v[k]) continue; const P = doc.getPage(pos[2] || 0); P.drawText(String(v[k]), { x: pos[0], y: P.getHeight() - pos[1], size: t.size || 10, font }); }
  return deliverPdf(await doc.save(), filename);
}

/* 병력·고지사항 분석 (건강e음 PDF) — 폰 안에서만 처리, 저장 안 함 */
function renderHealth(res){
  const box = $('healthBox'); if (!box) return;
  S.healthRes = res || null;
  const base = S.healthBase || iso(new Date());
  box.innerHTML = `<div class="card"><h2>병력·고지사항 분석</h2>
    <div class="muted" style="font-size:12px">고객이 <b>건강e음 → 진료정보 → 기본진료정보</b>를 PDF로 저장해 보내 주면 여기서 읽어요. 파일과 결과는 이 폰 화면에서만 쓰고 <b>서버에 저장하지 않아요</b>.</div>
    <div style="display:flex;gap:8px;align-items:end;margin-top:8px"><div style="flex:1"><label>기준일 (청약 예정일)</label><input id="hbBase" type="date" value="${base}" /></div></div>
    <label>건강e음 PDF (캠스캐너 스캔본·캡처 사진도 돼요)</label><input id="hbFile" type="file" accept="application/pdf,image/*" />
    <div style="display:flex;gap:8px;align-items:end"><div style="flex:1"><label>PDF 암호 — 고객 생년월일 8자리 (예: 19850421)</label><input id="hbPw" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="원본 PDF면 입력" /></div><button class="btn" id="hbGo" style="margin-bottom:2px">읽기</button></div>
    <div id="hbOut">${res ? healthHtml(res) : ''}</div></div>
    <div class="card" id="hbSend"></div>`;
  $('hbBase').onchange = (e) => { S.healthBase = e.target.value; if (S.healthRows) renderHealth(HEALTH.analyze(S.healthRows, S.healthBase)); };
  const go = async () => {
    const f = $('hbFile').files[0]; if (!f) return toast('PDF 파일을 먼저 골라 주세요');
    const pw = ($('hbPw').value || '').replace(/\D/g, '');
    $('hbOut').innerHTML = '<div class="empty">읽는 중… (처음엔 몇 초 걸려요)</div>';
    try {
      if (!window.pdfjsLib){ await loadScript('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'); pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'; }
      if (!window.PDFLibDec) {   // 암호 풀 수 있는 pdf-lib(포크) — 청구서용 PDFLib과 섞이지 않게 따로 보관
        const prev = window.PDFLib; try { delete window.PDFLib; } catch (_) { window.PDFLib = undefined; }
        await loadScript('https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.1/dist/pdf-lib.min.js');
        window.PDFLibDec = window.PDFLib; if (prev) window.PDFLib = prev; else { try { delete window.PDFLib; } catch (_) { window.PDFLib = undefined; } }
      }
      const buf = new Uint8Array(await f.arrayBuffer());
      const isImg = /^image\//.test(f.type);
      let rows = [], scanned = false;
      if (!isImg) {
        try { const pages = await HEALTH.readPdf(buf.slice(0), pdfjsLib, null, window.PDFLibDec, pw); rows = HEALTH.parse(pages); }
        catch (err) {
          if (err.code === 'NEED_PW' || err.code === 'BAD_PW') {
            $('hbOut').innerHTML = `<div class="exp-note">${err.code === 'NEED_PW' ? '암호가 걸린 원본이에요. 위에 <b>고객 생년월일 8자리</b>를 넣고 <b>읽기</b>를 눌러 주세요.' : '<b>암호가 맞지 않아요.</b> 생년월일 8자리(예: 19850421)를 다시 확인해 주세요.'}</div>`;
            $('hbPw').focus(); return;
          }
          throw err;
        }
      }
      if (!rows.length) {   // 캠스캐너·사진 같은 스캔본 → 글자 인식
        scanned = true;
        const prog = (t) => { const o = $('hbOut'); if (o) o.innerHTML = `<div class="empty">${t}</div>`; };
        prog('스캔본이라 글자를 인식하는 중이에요… (처음엔 인식 데이터 받느라 조금 걸려요)');
        if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js');
        const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
        const canvases = [];
        if (isImg) {
          let bm; try { bm = await createImageBitmap(f); } catch (_) { throw new Error('사진을 열지 못했어요 (' + (f.name || '파일') + ')'); }
  const sc = Math.min(1, 1600 / bm.width); const c = mk(Math.round(bm.width * sc), Math.round(bm.height * sc));
          c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height); canvases.push(c);
        } else {
          const doc = await pdfjsLib.getDocument({ data: buf.slice(0), password: pw || undefined }).promise;
          for (let i = 1; i <= doc.numPages; i++) {
            const p = await doc.getPage(i); const vp0 = p.getViewport({ scale: 1 }); const vp = p.getViewport({ scale: 1400 / vp0.width });
            const c = mk(Math.round(vp.width), Math.round(vp.height)); const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
            await p.render({ canvasContext: cx, viewport: vp }).promise; canvases.push(c);
          }
        }
        const res = await HEALTH.readScanned(canvases, Tesseract, mk, (i, n) => prog(`글자 인식 중… ${i}/${n}쪽`));
        rows = res.rows;
        if (!res.pagesFound) throw new Error('표를 찾지 못했어요. 비뚤게 찍힌 사진은 못 읽어요 — 건강e음에서 받은 PDF 원본이나 반듯하게 스캔한 파일로 올려 주세요');
      }
      if (!rows.length) throw new Error('진료 내역을 찾지 못했어요. 건강e음 기본진료정보 PDF가 맞는지 확인해 주세요');
      S.healthRows = rows; S.healthScanned = scanned; renderHealth(HEALTH.analyze(rows, $('hbBase').value));
    } catch (err) { $('hbOut').innerHTML = `<div class="empty">읽기 실패: ${esc(err.message)}</div>`; }
  };
  $('hbFile').onchange = go;
  $('hbGo').onclick = go;
  $('hbPw').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  const pb = $('hbPrint'); if (pb) pb.onclick = () => { const w = window.open('', '_blank'); if (!w) return toast('팝업을 허용해 주세요'); w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>고지사항 정리</title><style>body{font-family:-apple-system,'Malgun Gothic',sans-serif;padding:24px;font-size:13px} table{border-collapse:collapse;width:100%;margin:6px 0 14px} td,th{border:1px solid #bbb;padding:5px;text-align:left} th{background:#f1f3f6} .noprint{margin-bottom:12px} @media print{.noprint{display:none}}</style></head><body><button class="noprint" onclick="print()">PDF로 저장 / 인쇄</button>${S.healthRes ? healthHtml(S.healthRes, true) : ''}</body></html>`); w.document.close(); };
  document.querySelectorAll('[data-hbtab]').forEach(b => b.onclick = () => { S.hbTab = b.dataset.hbtab; renderHealth(S.healthRes); });
  renderHbSend();
}
/* 설계 매니저에게 병력고지 보내기 — 입력은 이 화면에서만 쓰고 저장하지 않음 (새로고침하면 사라짐) */
const HB_STATUS = ['', '완치', '치료 중', '투약 중', '경과 관찰'];
const HB_SURG = ['', '없음', '있음', '확인 필요'];
const HB_PRODUCT = ['', '일반심사', '간편심사', '일반·간편 둘 다 비교'];
function hbSendState(){
  if (!S.hbSend) S.hbSend = { cust: '', age: '', sex: '', want: '', product: '', items: [], simple: '', extra: '', withSimple: true, fromRes: null };
  return S.hbSend;
}
function hbSenderName(){ if (!S.me) return ''; const team = (S.teams || []).find(t => t.id === S.me.team_id)?.name || ''; return `${S.me.name} ${S.me.grade || ''}${team ? ' (' + team + ')' : ''}`.trim(); }
function hbSendForm(){
  const F = hbSendState(), a = S.healthRes;
  let simple = '';
  if (a && F.withSimple) {
    const sc = HEALTH.simpleCheck(a), ok = sc.types.find(t => t.status === 'ok'), ck = sc.types.find(t => t.status === 'check');
    simple = ok ? `${ok.label} 가입 가능 (건강e음 기준)` : ck ? `${ck.label} 확인 필요 (수술·추가검사 소견 확인)` : '3·N·5 모두 어려움 (건강e음 기준)';
  }
  return { ...F, base: (a && a.base) || S.healthBase || '', simple, sender: hbSenderName() };
}
function hbItemHtml(i, n){
  const opt = (list, v) => list.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${x || '선택'}</option>`).join('');
  return `<div class="hb-item" style="border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-top:10px">
    <div class="row-b"><b>병력 ${n + 1}</b><button class="btn small ghost" data-hbdel="${n}" type="button">삭제</button></div>
    ${i.why ? `<div class="muted" style="font-size:12px;margin-top:2px">고지 사유: ${esc(i.why)}</div>` : ''}
    <div style="display:flex;gap:8px"><div style="flex:2"><label>병명</label><input data-hbf="name" data-n="${n}" value="${esc(i.name)}" placeholder="예: 고혈압" /></div><div style="flex:1"><label>질병코드</label><input data-hbf="code" data-n="${n}" value="${esc(i.code)}" placeholder="예: I10" /></div></div>
    <div style="display:flex;gap:8px"><div style="flex:1"><label>최초 진료</label><input data-hbf="first" data-n="${n}" value="${esc(i.first)}" placeholder="예: 2021.03" /></div><div style="flex:1"><label>마지막 진료</label><input data-hbf="last" data-n="${n}" value="${esc(i.last)}" placeholder="예: 2026.11" /></div></div>
    <label>치료 내용</label><input data-hbf="treat" data-n="${n}" value="${esc(i.treat)}" placeholder="예: 통원 5회, 입원 3일, 약 30일 처방" />
    <div style="display:flex;gap:8px"><div style="flex:1"><label>수술</label><select data-hbf="surgery" data-n="${n}">${opt(HB_SURG, i.surgery)}</select></div><div style="flex:1"><label>현재 상태</label><select data-hbf="status" data-n="${n}">${opt(HB_STATUS, i.status)}</select></div></div>
    <div data-hbsn="${n}" style="${i.surgery === '있음' ? '' : 'display:none'}"><label>수술명</label><input data-hbf="surgeryName" data-n="${n}" value="${esc(i.surgeryName)}" placeholder="예: 갑상선 절제술" /></div>
    <label>메모</label><input data-hbf="memo" data-n="${n}" value="${esc(i.memo)}" placeholder="예: 혈압약 복용 중, 수치 정상" />
  </div>`;
}
function renderHbSend(){
  const box = $('hbSend'); if (!box) return;
  const F = hbSendState(), a = S.healthRes;
  if (a && F.fromRes !== a && !F.items.length) { F.items = HEALTH.senderItems(a); F.fromRes = a; }   // 분석 결과가 새로 나오면 처음 한 번 자동으로 채움
  const opt = (list, v) => list.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${x || '선택'}</option>`).join('');
  box.innerHTML = `<h2>설계 매니저에게 보내기 <span class="muted">병력고지 문구 복사</span></h2>
    <div class="muted" style="font-size:12px">병력을 정리하면 설계 매니저에게 바로 붙여넣을 수 있는 문구로 만들어 드려요. 위에서 건강e음 PDF를 읽었으면 고지할 병력이 자동으로 채워지고, PDF 없이 직접 넣어도 돼요. 입력한 내용은 <b>저장하지 않아요</b>.</div>
    <div style="display:flex;gap:8px"><div style="flex:2"><label>고객 (성함은 줄여도 돼요)</label><input id="hbsCust" value="${esc(F.cust)}" placeholder="예: 홍OO" autocomplete="off" /></div><div style="flex:1"><label>나이</label><input id="hbsAge" value="${esc(F.age)}" placeholder="예: 85년생" autocomplete="off" /></div><div style="flex:1"><label>성별</label><select id="hbsSex">${opt(['', '남', '여'], F.sex)}</select></div></div>
    <div style="display:flex;gap:8px"><div style="flex:2"><label>가입 희망 담보·상품</label><input id="hbsWant" value="${esc(F.want)}" placeholder="예: 암·뇌·심 진단비, 실손" /></div><div style="flex:1"><label>심사 방식</label><select id="hbsProduct">${opt(HB_PRODUCT, F.product)}</select></div></div>
    <div id="hbsItems">${F.items.map(hbItemHtml).join('') || '<div class="muted" style="margin-top:10px">아직 넣은 병력이 없어요. 고지할 병력이 없으면 그대로 보내도 돼요.</div>'}</div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost" id="hbsAdd" type="button" style="flex:1">병력 추가</button>${a ? '<button class="btn ghost" id="hbsFill" type="button" style="flex:1">분석 결과로 다시 채우기</button>' : ''}</div>
    ${a ? `<label style="display:flex;gap:6px;align-items:center;font-size:13px;color:var(--text)"><input type="checkbox" id="hbsSimple" style="width:auto" ${F.withSimple ? 'checked' : ''} /> 간편심사(3·N·5) 결과도 같이 보내기</label>` : ''}
    <label>매니저에게 물어볼 것</label><textarea id="hbsExtra" rows="2" placeholder="예: 부담보 없이 가능한지, 간편과 일반 보험료 비교 부탁드려요">${esc(F.extra)}</textarea>
    <label>보낼 문구 미리보기</label><pre id="hbsPreview" style="white-space:pre-wrap;background:var(--bg, #f6f7f9);border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.55;margin:0;font-family:inherit"></pre>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn" id="hbsCopy" type="button" style="flex:1">문구 복사</button><button class="btn ghost" id="hbsShare" type="button" style="flex:1">카톡·문자로 보내기</button></div>
    <button class="btn ghost block" id="hbsClear" type="button" style="margin-top:8px">입력 모두 지우기</button>`;
  const upd = () => { $('hbsPreview').textContent = HEALTH.managerText(hbSendForm()); };
  [['hbsCust', 'cust'], ['hbsAge', 'age'], ['hbsWant', 'want'], ['hbsExtra', 'extra']].forEach(([id, k]) => { $(id).oninput = (e) => { F[k] = e.target.value; upd(); }; });
  [['hbsSex', 'sex'], ['hbsProduct', 'product']].forEach(([id, k]) => { $(id).onchange = (e) => { F[k] = e.target.value; upd(); }; });
  if ($('hbsSimple')) $('hbsSimple').onchange = (e) => { F.withSimple = e.target.checked; upd(); };
  box.querySelectorAll('[data-hbf]').forEach(el => {
    const h = () => { const i = F.items[+el.dataset.n]; if (!i) return; i[el.dataset.hbf] = el.value; if (el.dataset.hbf === 'surgery') { const sn = box.querySelector(`[data-hbsn="${el.dataset.n}"]`); if (sn) sn.style.display = el.value === '있음' ? '' : 'none'; } upd(); };
    el.oninput = h; el.onchange = h;
  });
  box.querySelectorAll('[data-hbdel]').forEach(b => b.onclick = () => { F.items.splice(+b.dataset.hbdel, 1); renderHbSend(); });
  $('hbsAdd').onclick = () => { F.items.push({ name: '', code: '', first: '', last: '', treat: '', surgery: '', surgeryName: '', status: '', memo: '', why: '' }); renderHbSend(); const last = box.querySelectorAll('[data-hbf="name"]'); if (last.length) last[last.length - 1].focus(); };
  if ($('hbsFill')) $('hbsFill').onclick = () => { if (F.items.length && !confirm('지금 넣은 병력 대신 분석 결과로 다시 채울까요?')) return; F.items = HEALTH.senderItems(a); F.fromRes = a; renderHbSend(); };
  $('hbsClear').onclick = () => { if (!confirm('입력한 내용을 모두 지울까요?')) return; S.hbSend = null; renderHbSend(); };
  $('hbsCopy').onclick = () => copyText(HEALTH.managerText(hbSendForm()), '복사했어요. 설계 매니저 카톡방에 붙여넣어 주세요');
  $('hbsShare').onclick = async () => {
    const text = HEALTH.managerText(hbSendForm());
    if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    copyText(text, '이 폰은 바로 보내기가 안 돼서 복사했어요. 카톡에 붙여넣어 주세요');
  };
  upd();
}
function healthHtml(a, all){
  const tag = (g) => [g.major ? `<span class="tag t-bad">${esc(g.major)}</span>` : '', g.inpatient5y ? '<span class="tag t-bad">입원</span>' : '', g.bigCost5y ? '<span class="tag t-warn">고액(수술 확인)</span>' : '', g.treat7 ? '<span class="tag t-warn">7일↑ 치료</span>' : '', g.oriental ? '<span class="tag t-sub">한방</span>' : ''].join(' ');
  const tbl = (list, empty) => list.length ? `<div class="scroll"><table><thead><tr><th>질병(코드)</th><th>기간</th><th class="num">내원</th><th class="num">본인부담</th></tr></thead><tbody>${list.map(g => `<tr><td><b>${esc(g.name || '-')}</b> <span class="muted">${esc(g.codes.join(', '))}</span><div>${tag(g)}</div><div class="muted" style="font-size:11px">${esc(g.places.slice(0, 3).join(', '))}</div></td><td style="font-size:12px">${esc(g.first.slice(2))}<br>~${esc(g.last.slice(2))}</td><td class="num">${g.visitCount}회${g.pharmCount ? `<div class="muted" style="font-size:11px">약국 ${g.pharmCount}</div>` : ''}</td><td class="num">${won(g.paid)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="muted" style="margin:4px 0 12px">${empty}</div>`;
  const gl = HEALTH.generalList(a), sc = HEALTH.simpleCheck(a), pa = HEALTH.planAdvice(a);
  const tab = all ? 'all' : (S.hbTab || 'gen');
  const sec = (id, html) => (tab === 'all' || tab === id) ? `<div class="hb-sec">${all ? `<h2 style="margin-top:18px;border-bottom:2px solid #333">${{ gen: '일반심사(표준체) 고지', simple: '간편심사(유병자) 3·N·5', plan: '플랜 조언', exp: '질병별 해설' }[id]}</h2>` : ''}${html}</div>` : '';
  const nm = (g) => esc(g.name || g.key);
  const lv = ['<span class="tag t-ok">영향 없음</span>', '<span class="tag t-warn">부담보·할증 가능</span>', '<span class="tag t-bad">거절·간편 검토</span>'];
  const st = { ok: '<span class="tag t-ok">가입 가능</span>', check: '<span class="tag t-warn">확인 필요</span>', no: '<span class="tag t-bad">어려움</span>' };
  const genHtml = `
    <div class="exp-note" style="margin:6px 0 10px">${gl.length ? `일반심사로 가면 <b>${gl.length}개 질병</b>을 고지해요.` : '<b>일반심사로 고지할 병력이 없어요.</b>'}</div>
    ${gl.length ? `<div class="scroll"><table><thead><tr><th>질병</th><th>고지 이유</th><th>마지막 진료</th></tr></thead><tbody>${gl.map(e => `<tr><td><b>${nm(e.g)}</b> <span class="muted">${esc(e.g.codes.join(', '))}</span><div>${tag(e.g)}</div></td><td style="font-size:12px">${e.why.map(esc).join('<br>')}</td><td style="font-size:12px">${esc(e.g.last)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2 style="margin-top:12px">① 최근 3개월 진료 <span class="muted">질병 확정·치료·투약 여부</span></h2>${tbl(a.q3m, '없어요')}
    <h2>② 1년 안에 같은 질병으로 2번 이상 <span class="muted">추가검사(재검사) 여부 확인</span></h2>${tbl(a.q1y, '없어요')}
    <h2>③ 5년 안 입원·7일 이상 치료·고액 진료 <span class="muted">입원·수술·계속치료</span></h2>${tbl(a.q5y, '없어요')}
    <h2>④ 5년 안 10대 질병 <span class="muted">암·뇌졸중·심장·간경화·고혈압·당뇨 등</span></h2>${tbl(a.major, '없어요')}
    <details><summary class="muted">전체 질병 목록 (${a.list.length}개)</summary>${tbl(a.list, '')}</details>`;
  const simHtml = `
    <div class="muted" style="font-size:12px;margin:6px 0">3·N·5 = ① 3개월 내 입원·수술·추가검사 필요 소견 ② <b>N년</b> 내 입원·수술 ③ 5년 내 6대 질병(암·뇌졸중·심근경색·협심증·심장판막증·간경화) 진단·입원·수술</div>
    <div class="scroll"><table><thead><tr><th>유형</th><th>결과</th><th>걸리는 것</th></tr></thead><tbody>${sc.types.map(t => `<tr><td><b>${t.label}</b></td><td>${st[t.status]}</td><td style="font-size:12px">${[
      sc.q1.length ? `① 3개월 내 입원: ${sc.q1.map(nm).join(', ')}` : '',
      sc.q3.length ? `③ 6대 질병: ${sc.q3.map(nm).join(', ')}` : '',
      t.inp.length ? `② ${t.n}년 내 입원: ${t.inp.map(nm).join(', ')}` : '',
      t.surg.length ? `② ${t.n}년 내 수술 여부 확인(고액 진료): ${t.surg.map(nm).join(', ')}` : '',
      sc.q1check.length ? `① 3개월 내 진료 — 추가검사·수술 소견 들었는지 확인: ${sc.q1check.map(nm).join(', ')}` : '',
    ].filter(Boolean).join('<br>') || '-'}</td></tr>`).join('')}</tbody></table></div>
    <div class="muted" style="font-size:12px;margin-top:6px">N이 클수록(3.10.5) 보험료가 저렴해요. '확인 필요'는 고객에게 수술·추가검사 소견을 물어보고 판단해 주세요. 상품마다 질문이 조금씩 달라요(3.5.5, 3.2.5 등) — 질문표를 꼭 같이 확인해 주세요.</div>`;
  const EX = HEALTH.explain ? HEALTH.explain(a) : [], today0 = iso(new Date());
  const expHtml = `<div class="muted" style="font-size:12px;margin:6px 0 10px">고객에게 설명할 때 쓰는 해설이에요. <b>언제부터 안 알려도 되는지</b>는 마지막 진료일 기준 계산이라, 그 뒤에 또 진료받으면 다시 늘어나요.</div>
    ${EX.length ? EX.map(e => `<div class="hb-ex"><div class="row-b"><b>${nm(e.g)} <span class="muted" style="font-weight:500">${esc(e.g.codes.join(', '))}</span></b>${e.end ? `<span class="tag ${e.end <= today0 ? 't-ok' : 't-warn'}">${e.end <= today0 ? '이제 안 알려도 됨' : e.end.replace(/-/g, '.') + '부터 안 알려도 됨'}</span>` : ''}</div>
      <div class="sub" style="margin-top:2px">${esc(e.kind)} · 마지막 진료 ${esc(e.g.last)} · 내원 ${e.g.visitCount}회${e.g.inpatient ? ` · 입원 ${e.g.inpatient}회` : ''}</div>
      ${e.ends.length ? `<div style="font-size:13px;margin-top:6px">알려야 하는 이유: ${e.ends.map(([w, d]) => `${esc(w)} <span class="muted">(${d.replace(/-/g, '.')}까지)</span>`).join(' · ')}</div>` : ''}
      <div style="font-size:13px;margin-top:6px"><b>고객에게 물어볼 것</b><ul style="margin:4px 0 0 18px;padding:0;line-height:1.55">${e.ask.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>
      ${e.end && e.end > today0 ? `<div class="foot" style="margin-top:6px">설명 예: "고객님, ${nm(e.g)}은(는) ${esc(e.kind.replace(/\(.*\)/, ''))}이라서 지금 가입하면 알려야 해요. ${e.end.replace(/-/g, '.')} 이후에 가입하시면 알리지 않아도 돼요."</div>` : ''}</div>`).join('') : '<div class="empty">최근 5년 안에 따로 설명할 병력이 없어요.</div>'}`;
  const planHtml = `
    <h2 style="margin-top:8px">담보별 영향 <span class="muted">최근 5년 병력 기준</span></h2>
    <div class="scroll"><table><thead><tr><th>담보</th><th>영향</th><th>관련 병력</th></tr></thead><tbody>${pa.covs.map(c => `<tr><td><b>${esc(c.label)}</b></td><td>${lv[c.lvl]}</td><td style="font-size:12px">${c.hit.length ? c.hit.map(x => `${esc(x.cat.label)}`).filter((v, i, arr) => arr.indexOf(v) === i).join(', ') : '-'}</td></tr>`).join('')}</tbody></table></div>
    <h2>설계 조언</h2>
    <ul style="margin:6px 0 0 18px;padding:0;line-height:1.6;font-size:14px">${pa.tips.map(t => `<li style="margin-bottom:6px">${t}</li>`).join('')}</ul>
    <div class="muted" style="font-size:12px;margin-top:8px">질병 코드로 분류한 <b>참고용 조언</b>이에요. 부담보 기간·할증·승낙 여부는 보험사·상품 심사 기준에 따라 달라요. 애매하면 청약 전에 <b>사전심사(언더라이팅 문의)</b>를 받아 보세요.</div>`;
  return `<div style="margin-top:10px">${S.healthScanned ? '<div class="exp-note" style="margin-bottom:8px">스캔본이라 <b>글자 인식</b>으로 읽었어요. 날짜·질병코드·금액은 대부분 정확하지만 <b>병명·병원 이름은 오탈자가 있을 수 있으니</b> 원본과 한 번 대조해 주세요.</div>' : ''}<div class="kpi"><div><b>${gl.length}</b><span>일반 고지 질병</span></div><div><b style="color:${a.q3m.length ? '#d33' : 'inherit'}">${a.q3m.length}</b><span>3개월 내 진료</span></div><div><b style="color:${a.major.length ? '#d33' : 'inherit'}">${a.major.length}</b><span>10대 질병</span></div></div>
    <div class="muted" style="font-size:12px;margin:8px 0">기준일 ${esc(a.base)} · 기간 ${esc(a.rows[a.rows.length - 1].date)} ~ ${esc(a.rows[0].date)} · 진료 ${a.rows.length}건</div>
    ${all ? '' : `<div class="seg" id="hbTabs" style="margin:6px 0 4px">${[['gen', '일반심사'], ['simple', '간편심사'], ['plan', '플랜 조언'], ['exp', '질병별 해설']].map(([k, l]) => `<button data-hbtab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`}
    ${sec('gen', genHtml)}${sec('simple', simHtml)}${sec('plan', planHtml)}${sec('exp', expHtml)}
    <div class="muted" style="font-size:12px;margin-top:10px">건강e음 '기본진료정보'에는 <b>투약 일수</b>와 <b>수술명</b>이 없어요. 30일 이상 투약은 '투약정보'로 따로 확인하고, '고액(수술 확인)'은 진료비 30만원 이상 건이에요. 최종 고지는 상품별 질문표 기준으로 해 주세요.</div>
    ${all ? '' : '<button class="btn ghost block" id="hbPrint" style="margin-top:10px">결과 PDF로 저장 (세 탭 모두)</button>'}</div>`;
}

/* 보장분석 (기존 · 신규 · 전후 비교) — 고객 보장 내용은 이 폰에만 저장, 서버로 안 보냄 */
const BJ_KEY = 'pf_bojang_v1', BJ_KEEP_DAYS = 90;
const BJ_PRODUCTS = ['종합보험', '통합보험', '건강보험', '암보험', '실비', '전환실손', '종신보험', '어린이보험', '운전자보험', '치아보험'];
function bjLoad(){
  if (S.bj) return S.bj;
  try { localStorage.removeItem('pf_bomap_card'); } catch (_) {}   // 예전 보맵 카드 링크 정리
  let list = []; try { list = JSON.parse(localStorage.getItem(BJ_KEY) || '[]'); } catch (_) {}
  const cut = Date.now() - BJ_KEEP_DAYS * 864e5;
  list = (Array.isArray(list) ? list : []).filter(c => new Date(c.updatedAt || 0).getTime() > cut);   // 90일 지난 고객은 자동 삭제
  S.bj = { list, cur: null, tab: 'old', open: null };
  return S.bj;
}
function bjSave(){ const B = bjLoad(); const cu = bjCur(); if (cu) cu.updatedAt = new Date().toISOString(); try { localStorage.setItem(BJ_KEY, JSON.stringify(B.list)); } catch (_) { toast('폰 저장 공간이 부족해서 저장하지 못했어요'); } }
function bjCur(){ const B = bjLoad(); return B.list.find(c => c.id === B.cur) || null; }
const bjId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function bjKindOf(ins){ if (/생보|생명|라이프/.test(ins)) return 'life'; const x = (window.INSURERS || []).find(r => r[1] === ins); return x ? x[0] : 'damage'; }
function bjInsOptions(sel){
  const L = (window.INSURERS || []); const g = (k, t) => `<optgroup label="${t}">${L.filter(x => x[0] === k).map(x => `<option${x[1] === sel ? ' selected' : ''}>${esc(x[1])}</option>`).join('')}<option${sel === (k === 'life' ? '기타 생보사' : '기타 손보사') ? ' selected' : ''}>${k === 'life' ? '기타 생보사' : '기타 손보사'}</option></optgroup>`;
  const known = !sel || L.some(x => x[1] === sel) || /^기타 (생|손)보사$/.test(sel);
  return `<option value=""${sel ? '' : ' selected'}>보험사 선택</option>${known ? '' : `<option selected>${esc(sel)}</option>`}${g('life', '생명보험')}${g('damage', '손해보험')}`;
}
function renderBojang(){
  const box = $('bojangBox'); if (!box) return; bjFont();
  const B = bjLoad(), cu = bjCur();
  if (!cu){
    box.innerHTML = `<div class="card"><h2>보장분석 <span class="muted">기존 · 신규 · 전후 비교</span></h2>
      <div class="muted" style="font-size:12px">계약별로 주요보장을 <b>한 번만</b> 넣고 유지할지 바꿀지 고르면, 기존 보장분석표 · 신규 보장분석표 · 전후 비교표와 합계 · 보험료 차액이 자동으로 만들어져요. 입력한 내용은 <b>이 폰에만</b> 저장되고 서버로 보내지 않아요 (${BJ_KEEP_DAYS}일 지나면 자동 삭제).</div>
      <div style="display:flex;gap:8px;align-items:end;margin-top:6px"><div style="flex:1"><label>고객 이름</label><input id="bjNew" autocomplete="off" placeholder="예: 홍길동" /></div><button class="btn" id="bjNewGo" style="margin-bottom:2px">새로 시작</button></div>
      ${B.list.length ? `<label>이 폰에 저장된 고객</label>${B.list.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(c => `<div class="row-b" style="padding:9px 0;border-bottom:1px solid var(--line2)"><a href="#" data-bjopen="${c.id}" style="font-weight:700;color:var(--text);text-decoration:none">${esc(c.name)} <span class="muted" style="font-size:12px">계약 ${(c.contracts || []).length}건 · ${esc(String(c.updatedAt || '').slice(5, 10).replace('-', '.'))}</span></a><button class="icon-btn" data-bjdel="${c.id}" title="삭제">${ic('x', 16)}</button></div>`).join('')}` : ''}</div>`;
    const go = () => { const n = $('bjNew').value.trim(); if (!n) return toast('고객 이름을 넣어 주세요'); const c = { id: bjId(), name: n, contracts: [], updatedAt: new Date().toISOString() }; B.list.push(c); B.cur = c.id; B.tab = 'old'; B.open = null; bjSave(); renderBojang(); };
    $('bjNewGo').onclick = go; $('bjNew').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    box.querySelectorAll('[data-bjopen]').forEach(a => a.onclick = (e) => { e.preventDefault(); B.cur = a.dataset.bjopen; B.tab = 'old'; B.open = null; renderBojang(); });
    box.querySelectorAll('[data-bjdel]').forEach(b => b.onclick = () => { const c = B.list.find(x => x.id === b.dataset.bjdel); if (!c || !confirm(`${c.name} 고객의 보장분석을 이 폰에서 지울까요?`)) return; B.list = B.list.filter(x => x !== c); bjSave(); renderBojang(); });
    return;
  }
  const olds = cu.contracts.filter(c => c.side === 'old'), news = cu.contracts.filter(c => c.side === 'new');
  const tabs = [['old', `기존 계약 ${olds.length}`], ['diag', '보장 진단'], ['new', `신규 설계 ${news.length}`], ['res', '전후 비교']];
  let body = '';
  if (B.tab === 'res') body = bjResultHtml(cu);
  else if (B.tab === 'diag') body = olds.length ? `<div style="display:flex;gap:8px;margin-bottom:12px"><button class="btn" id="bjDiagImg" style="flex:1">이미지로 저장·공유</button><button class="btn ghost" id="bjBenchGo">권장 기준 바꾸기</button></div>${B.bench ? bjBenchHtml() : ''}<div id="bjDiag">${bjDiagHtml(cu)}</div>` : '<div class="empty">기존 계약을 먼저 넣어 주세요</div>';
  else {
    const list = B.tab === 'old' ? olds : news;
    body = (B.tab === 'old' ? bjMzHtml(cu) : '') + (B.tab === 'new' ? bjKeepHtml(olds) + bjPropHtml() + (news.length ? `<div style="font-weight:700;font-size:14px;margin:14px 0 8px">새로 제안하는 계약 ${news.length}건</div>` : '') : '')
      + (list.map((c, i) => bjContractHtml(c, i)).join('') || `<div class="empty">${B.tab === 'old' ? '고객이 지금 가진 계약을 추가해 주세요' : '제안할 계약을 추가해 주세요'}</div>`)
      + `<button class="btn ghost block" id="bjAdd">${B.tab === 'old' ? '기존 계약 추가' : '신규 계약 추가'}</button>`;
  }
  box.innerHTML = `<div class="card"><div class="row-b" style="margin-bottom:10px"><h2 style="margin:0">보장분석 · ${esc(cu.name)} 님</h2><div style="display:flex;gap:6px">${cu.contracts.length ? '<button class="btn small ghost" id="bjXlsTop">엑셀로 받기</button>' : ''}<button class="btn small ghost" id="bjBack">목록</button></div></div>
    <div class="seg" style="margin-bottom:12px">${tabs.map(([k, l]) => `<button data-bjtab="${k}" class="${B.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="bjBody">${body}</div></div>`;
  $('bjBack').onclick = () => { B.cur = null; renderBojang(); };
  box.querySelectorAll('[data-bjtab]').forEach(b => b.onclick = () => { B.tab = b.dataset.bjtab; B.open = null; renderBojang(); });
  const add = $('bjAdd'); if (add) add.onclick = () => { const c = { id: bjId(), side: B.tab, keep: true, ins: '', kind: 'damage', product: '', cov: {}, premium: '', term: '', note: '' }; cu.contracts.push(c); B.open = c.id; bjSave(); renderBojang(); };
  bjBind(box, cu);
}
function bjContractHtml(c, i){
  const B = bjLoad(), open = B.open === c.id, life = c.kind === 'life';
  const it = BOJANG.ITEMS, v = (k, s) => esc(((c.cov || {})[k] || {})[s] || '');
  const summary = it.map(x => { const t = (x.life && !life) ? '' : BOJANG.cellText(x, (c.cov || {})[x.k]); return t ? `${x.short || x.label} ${t}` : ''; }).filter(Boolean).join(' · ');
  const head = `<div class="row-b" data-bjtoggle="${c.id}" style="cursor:pointer"><div><b>${i + 1}. ${esc(c.ins || '보험사 미선택')}</b> <span class="muted">${esc(c.product || '')}</span>
      ${c.side === 'old' ? (c.keep === false ? ' <span class="tag t-bad">해지·대체</span>' : ' <span class="tag t-ok">유지</span>') : ' <span class="tag t-sub">신규</span>'}
      ${c.full ? `<div class="muted" style="font-size:11.5px;margin-top:2px">${esc(c.full)}${c.start ? ' · ' + esc(c.start) + ' 가입' : ''}</div>` : ''}
      <div class="muted" style="font-size:12px;margin-top:2px">${c.paidUp ? `납입 끝남 (월 ${esc(c.premium)}원 냈음)` : c.premium ? '월 ' + esc(won(BOJANG.premOf(c))) + '원' : '보험료 미입력'}${summary && !open ? ' · ' + esc(summary) : ''}</div></div>
      <span class="muted" style="font-size:12px;white-space:nowrap">${open ? '접기' : '수정'}</span></div>`;
  if (!open) return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:8px">${head}</div>`;
  const field = (x) => {
    const off = x.life && !life;
    const inp = (s, ph) => `<input data-bjc="${c.id}" data-bjf="cov.${x.k}.${s}" value="${v(x.k, s)}" placeholder="${esc(ph)}" ${off ? 'disabled' : ''} autocomplete="off" style="padding:9px 10px;font-size:14px;min-width:0" />`;
    let ctl;
    if (x.kind === 'gen') ctl = `<select data-bjc="${c.id}" data-bjf="cov.${x.k}.a" style="padding:9px 10px;font-size:14px">${BOJANG.GENS.map(g => `<option value="${g}"${v(x.k, 'a') === g ? ' selected' : ''}>${g || '없음'}</option>`).join('')}</select>`;
    else if (x.sub) ctl = `<div style="display:flex;gap:6px">${inp('a', x.sub[0])}${inp('b', x.sub[1])}</div>`;
    else ctl = inp('a', x.kind === 'text' ? '예: 가입, 벌금 2000만' : (x.hint || '금액'));
    return `<div><label style="margin:8px 0 4px">${esc(x.label)}${off ? ' <span class="muted" style="font-size:11px">생보만</span>' : ''}</label>${ctl}</div>`;
  };
  return `<div style="border:1px solid var(--accent);border-radius:12px;padding:12px;margin-bottom:8px">${head}
    <div class="grid2" style="margin-top:4px">
      <div><label style="margin:8px 0 4px">보험사</label><select data-bjc="${c.id}" data-bjf="ins" style="padding:9px 10px;font-size:14px">${bjInsOptions(c.ins)}</select></div>
      <div><label style="margin:8px 0 4px">상품 종류</label><input data-bjc="${c.id}" data-bjf="product" value="${esc(c.product || '')}" list="bjProd" placeholder="예: 종합보험" autocomplete="off" style="padding:9px 10px;font-size:14px" /></div>
    </div>
    ${c.side === 'old' ? `<div class="seg" style="margin:10px 0 0"><button data-bjkeep="${c.id}" data-v="1" class="${c.keep !== false ? 'on' : ''}">유지</button><button data-bjkeep="${c.id}" data-v="0" class="${c.keep === false ? 'on' : ''}">해지·대체</button></div>` : ''}
    <div class="muted" style="font-size:11.5px;margin-top:8px">금액은 만원 단위로 넣어요 (5000 = 5000만, 1억도 돼요). 일반사망·일반수술·일반입원은 생보 계약에만 넣을 수 있어요.</div>
    <div class="grid2">${BOJANG.ITEMS.map(field).join('')}</div>
    <div class="grid2">
      <div><label style="margin:8px 0 4px">월 보험료 (원)</label><input data-bjc="${c.id}" data-bjf="premium" value="${esc(c.premium || '')}" inputmode="numeric" placeholder="예: 47426" autocomplete="off" style="padding:9px 10px;font-size:14px" /></div>
      <div><label style="margin:8px 0 4px">납입기간</label><input data-bjc="${c.id}" data-bjf="term" value="${esc(c.term || '')}" placeholder="예: 30년납" autocomplete="off" style="padding:9px 10px;font-size:14px" /></div>
    </div>
    <label style="margin:8px 0 4px">비고</label><input data-bjc="${c.id}" data-bjf="note" value="${esc(c.note || '')}" placeholder="예: 유방 5년 부담보, 특약 삭제 예정" autocomplete="off" style="padding:9px 10px;font-size:14px" />
    <div class="row-b" style="margin-top:10px"><button class="btn small ghost" data-bjdelc="${c.id}" style="color:var(--bad)">이 계약 삭제</button><button class="btn small" data-bjtoggle="${c.id}">완료</button></div>
    <datalist id="bjProd">${BJ_PRODUCTS.map(p => `<option value="${p}">`).join('')}</datalist></div>`;
}
function bjBind(box, cu){
  bjMzBind(box, cu);
  const B = bjLoad(); const find = (id) => cu.contracts.find(c => c.id === id);
  const set = (el) => {
    const c = find(el.dataset.bjc); if (!c) return; const path = el.dataset.bjf.split('.');
    if (path[0] === 'cov'){ c.cov = c.cov || {}; const o = c.cov[path[1]] = c.cov[path[1]] || {}; o[path[2]] = el.value; }
    else c[path[0]] = el.value;
    if (path[0] === 'ins'){ c.kind = bjKindOf(el.value); bjSave(); renderBojang(); return; }
    bjSave();
  };
  box.querySelectorAll('[data-bjf]').forEach(el => { el.oninput = () => set(el); if (el.tagName === 'SELECT') el.onchange = () => set(el); });
  box.querySelectorAll('[data-bjtoggle]').forEach(el => el.onclick = () => { B.open = B.open === el.dataset.bjtoggle ? null : el.dataset.bjtoggle; renderBojang(); });
  box.querySelectorAll('[data-bjkeep]').forEach(el => el.onclick = () => { const c = find(el.dataset.bjkeep); c.keep = el.dataset.v === '1'; bjSave(); renderBojang(); });
  box.querySelectorAll('[data-bjdelc]').forEach(el => el.onclick = () => { if (!confirm('이 계약을 지울까요?')) return; cu.contracts = cu.contracts.filter(c => c.id !== el.dataset.bjdelc); bjSave(); renderBojang(); });
  const img = $('bjImg'); if (img) img.onclick = () => bjExportImage(cu);
  const bg = $('bjBenchGo'); if (bg) bg.onclick = () => { B.bench = !B.bench; renderBojang(); };
  if (B.bench) bjBenchBind();
  const dimg = $('bjDiagImg'); if (dimg) dimg.onclick = () => bjSnap(bjDiagHtml(cu, true), `보장진단_${cu.name}_${iso(new Date())}.png`, dimg, 720);
  const xl = $('bjXls'); if (xl) xl.onclick = () => bjExportExcel(cu, xl);
  box.querySelectorAll('[data-bjfold]').forEach(el => el.ontoggle = () => { B.fold = B.fold || {}; B.fold[el.dataset.bjfold] = el.open; });
  const xt = $('bjXlsTop'); if (xt) xt.onclick = () => bjExportExcel(cu, xt);
  box.querySelectorAll('[data-bjkeepall]').forEach(el => el.onclick = () => { cu.contracts.forEach(c => { if (c.side === 'old') c.keep = el.dataset.bjkeepall === '1'; }); bjSave(); renderBojang(); });
  const pg = $('bjPropGo'); if (pg) { pg.onclick = () => bjImportProposal(cu); $('bjPropFile').onchange = () => bjImportProposal(cu); }
  box.querySelectorAll('[data-bjtab2]').forEach(b => b.onclick = () => { B.tab = b.dataset.bjtab2; renderBojang(); });
}
function bjKeepHtml(olds){   // 신규 설계: 기존 계약 중 유지/해지 고르기
  if (!olds.length) return '<div class="exp-note" style="margin:0 0 10px">기존 계약이 없어요. 기존 계약 탭에서 먼저 넣으면 여기서 유지·해지를 고를 수 있어요.</div>';
  const keep = olds.filter(c => c.keep !== false);
  return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px">
    <div class="row-b" style="margin-bottom:6px"><b style="font-size:14px;white-space:nowrap;flex:none">기존 계약 정리</b><span class="muted" style="font-size:12px">유지 ${keep.length} · 해지 ${olds.length - keep.length} · 유지 보험료 월 ${won(keep.reduce((s, c) => s + BOJANG.premOf(c), 0))}원</span></div>
    <div style="display:flex;gap:6px;margin-bottom:6px"><button class="btn small ghost" data-bjkeepall="1">모두 유지</button><button class="btn small ghost" data-bjkeepall="0">모두 해지</button></div>
    <details class="bj-fold bj-keep"${(bjLoad().fold || {}).keep || olds.length <= 5 ? ' open' : ''} data-bjfold="keep"><summary>계약 ${olds.length}건 하나씩 고르기${olds.length - keep.length ? ` <span class="muted">해지: ${esc(olds.filter(c => c.keep === false).map(c => c.ins + ' ' + c.product).join(', '))}</span>` : ''}</summary>
    ${olds.map(c => { const sum = BOJANG.ITEMS.map(x => { const t = (x.life && c.kind !== 'life') ? '' : BOJANG.cellText(x, (c.cov || {})[x.k]); return t ? `${x.short || x.label} ${t}` : ''; }).filter(Boolean).slice(0, 3).join(' · ');
      return `<div class="row-b" style="padding:8px 0;border-top:1px solid var(--line2);gap:8px;${c.keep === false ? 'opacity:.55' : ''}"><div style="min-width:0"><b style="font-size:13.5px">${esc(c.ins || '')}</b> <span class="muted" style="font-size:12.5px">${esc(c.product || '')}</span>
        <div class="muted" style="font-size:11.5px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${c.paidUp ? '납입 끝남' : '월 ' + won(BOJANG.premOf(c)) + '원'}${sum ? ' · ' + esc(sum) : ''}</div></div>
        <div class="seg" style="flex:none;margin:0"><button data-bjkeep="${c.id}" data-v="1" class="${c.keep !== false ? 'on' : ''}">유지</button><button data-bjkeep="${c.id}" data-v="0" class="${c.keep === false ? 'on' : ''}">해지</button></div></div>`; }).join('')}
    </details></div>`;
}
function bjPropHtml(){
  return `<div style="background:var(--soft);border-radius:12px;padding:12px;margin-bottom:12px">
    <b style="font-size:14px">가입제안서 PDF로 신규 계약 넣기</b>
    <div class="muted" style="font-size:12px;margin-top:4px">새로 설계한 <b>가입제안서</b> PDF를 올리면 보험사 · 보험료 · 담보가 보장분석표 칸에 맞춰 들어가고, 전후 비교에 바로 반영돼요. 여러 개를 한 번에 골라도 돼요. 파일은 이 기기 안에서만 읽어요.</div>
    <label style="margin:8px 0 4px">가입제안서 PDF</label><input id="bjPropFile" type="file" accept="application/pdf" multiple />
    <div style="display:flex;gap:8px;align-items:end"><div style="flex:1"><label style="margin:8px 0 4px">PDF 암호 (걸려 있으면)</label><input id="bjPropPw" type="password" autocomplete="off" /></div><button class="btn" id="bjPropGo" style="margin-bottom:2px">읽기</button></div>
    <div id="bjPropOut" class="muted" style="font-size:12px;margin-top:6px"></div></div>`;
}
async function bjImportProposal(cu){
  const files = [...($('bjPropFile').files || [])], out = $('bjPropOut'); if (!files.length) return toast('가입제안서 PDF를 골라 주세요');
  out.textContent = '읽는 중… (처음엔 몇 초 걸려요)';
  const msgs = [], today = iso(new Date());
  for (const f of files) {
    try {
      const pages = await bjReadPdf(f, $('bjPropPw').value);
      const r = BOJANG.parseProposal(pages, today), c = r.contract;
      if (!r.rows.length) { msgs.push(`${esc(f.name)}: 담보 표를 찾지 못했어요. 신규 계약 추가로 직접 넣어 주세요.`); continue; }
      const same = cu.contracts.find(x => x.side === 'new' && x.full && x.full === c.full && x.premium === c.premium);
      if (same) { msgs.push(`${esc(c.ins)} ${esc(c.product)}: 이미 넣은 제안서예요`); continue; }
      cu.contracts.push({ id: bjId(), ...c });
      const filled = BOJANG.ITEMS.filter(x => BOJANG.cellText(x, (c.cov || {})[x.k]) && !(x.life && c.kind !== 'life')).map(x => x.short || x.label);
      msgs.push(`<b>${esc(c.ins)} ${esc(c.product)}</b> 월 ${won(c.premium)}원 · 담보 ${r.rows.length}개 중 주요보장 ${filled.length ? esc(filled.join(', ')) : '없음'}`
        + (r.name && r.name !== cu.name ? ` <span style="color:var(--warn)">(제안서 피보험자: ${esc(r.name)})</span>` : ''));
    } catch (e) { msgs.push(`${esc(f.name)}: ${e.code === 'NEED_PW' ? '암호가 걸려 있어요. 암호를 넣고 다시 읽어 주세요.' : e.code === 'BAD_PW' ? '암호가 맞지 않아요.' : '읽기 실패 ' + esc(e.message)}`); }
  }
  bjSave(); renderBojang();
  const o = $('bjPropOut'); if (o) o.innerHTML = msgs.join('<br>') + '<br>금액이 다르면 아래 계약을 눌러 고쳐 주세요. <b>전후 비교</b> 탭에서 바로 확인할 수 있어요.';
}
async function bjReadPdf(f, pw){   // PDF 글자 읽기 — 폰(브라우저) 안에서만
  if (!window.pdfjsLib){ await loadScript('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'); pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'; }
  if (!window.PDFLibDec) {   // 암호 풀 수 있는 pdf-lib(포크) — 글자 깨짐 보정용
    const prev = window.PDFLib; try { delete window.PDFLib; } catch (_) { window.PDFLib = undefined; }
    try { await loadScript('https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.1/dist/pdf-lib.min.js'); window.PDFLibDec = window.PDFLib; } catch (_) {}
    if (prev) window.PDFLib = prev; else { try { delete window.PDFLib; } catch (_) { window.PDFLib = undefined; } }
  }
  const buf = new Uint8Array(await f.arrayBuffer());
  return HEALTH.readPdf(buf, pdfjsLib, null, window.PDFLibDec, pw || '');
}
/* 메리츠 보장분석으로 기존 계약 채우기 — 메리츠 공용 코드로 로그인된 PC가 읽어 이 폰으로만 열리게 잠가 보냄 (db/041)
   이름·생년월일은 PC 공개키로 잠가 보내고, 결과는 이 폰에서 풀어 바로 넣음. 서버에는 남지 않음 */
const BJMZ_IN = 'powerfc-bojang-q-v1', BJMZ_OUT = 'powerfc-bojang-v1';
function bjMzHtml(cu){
  const p = cu.mz, st = (S.bjMzSt || {})[p?.id] || {};
  const busy = p && !['fail', 'no_consent', 'gone'].includes(st.status);
  const until = cu.mzUntil ? `<div class="muted" style="font-size:12px;margin-top:6px">메리츠 동의 <b style="color:var(--text)">${esc(cu.mzUntil.replace(/-/g, '.'))}</b>까지 · ${esc(String(cu.mzAt || '').slice(5, 16).replace('T', ' ').replace('-', '.'))} 읽음</div>` : '';
  const msg = !p ? '' : st.status === 'no_consent' ? '메리츠 동의가 없거나 끝났어요. 업무 탭 \'메리츠 동의서\'로 먼저 동의를 받아 주세요.'
    : st.status === 'fail' ? '못 읽었어요: ' + esc(st.msg || '알 수 없음') : st.status === 'gone' ? '시간이 지나 요청이 사라졌어요. 다시 눌러 주세요.'
    : st.status === 'working' ? '메리츠 보장분석을 읽는 중이에요 (보통 1~2분)' : `PC에 요청했어요${st.ahead ? ' · 앞에 ' + st.ahead + '건' : ''}. 이 화면을 열어 두면 자동으로 채워져요.`;
  return `<div style="background:var(--soft);border-radius:12px;padding:12px;margin-bottom:12px">
    <b style="font-size:14px">메리츠 보장분석으로 채우기</b>
    <div class="muted" style="font-size:12px;margin-top:4px">메리츠 동의가 들어간 고객이면, 지점 PC가 메리츠 보장분석을 읽어 계약별 보장을 자동으로 넣어요. 고객 정보는 암호화해서 PC로만 가고 서버에는 남지 않아요.</div>
    <div style="display:flex;gap:8px;align-items:end"><div style="flex:1"><label style="margin:8px 0 4px">생년월일 6자리</label><input id="bjMzBirth" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="예: 900101" value="${esc(cu.birth6 || '')}"${busy ? ' disabled' : ''} /></div><button class="btn" id="bjMzGo" style="margin-bottom:2px"${busy ? ' disabled' : ''}>${busy ? '읽는 중' : cu.mzUntil ? '다시 불러오기' : '불러오기'}</button></div>
    ${msg ? `<div id="bjMzSt" style="font-size:12.5px;margin-top:8px;color:${['fail', 'no_consent'].includes(st.status) ? 'var(--bad)' : 'var(--accent)'};font-weight:600">${msg}</div>` : ''}${until}</div>`;
}
function bjMzBind(box, cu){
  const go = $('bjMzGo'); if (go) go.onclick = () => bjMzRequest(cu, go);
  if (cu.mz) bjMzPoll(cu);
}
async function bjMzRequest(cu, btn){
  const birth = ($('bjMzBirth').value || '').replace(/\D/g, '');
  if (birth.length !== 6) return toast('생년월일 6자리를 넣어 주세요 (예: 900101)');
  if (!SEAL.ok()) return toast('이 브라우저는 암호화를 지원하지 않아요. 크롬·사파리 최신 버전으로 열어 주세요');
  btn.disabled = true;
  try {
    cu.birth6 = birth; cu.mz = await bjMzSend(cu.name, birth);
    bjSave(); renderBojang();
  } catch (e) { btn.disabled = false; toast(e.message || String(e)); }
}
/* 메리츠 보장분석 요청 하나 보내기 (보장분석 도구 · 계약관리 '보장 보기' 같이 씀). 이름·생년월일은 PC 공개키로 잠가서만 */
async function bjMzSend(name, birth){
  const pc = await mzcPcKey();
  if (!pc) throw new Error('메리츠 PC가 아직 연결 안 됐어요. 총무님께 알려 주세요');
  const id = crypto.randomUUID(), mine = await SEAL.newKey();
  if (!window.PF_DEMO){
    const sealed = await SEAL.seal(pc, id, { name, birth, fcCode: S.me?.meritz_no || '', fcName: S.me?.name || '' }, BJMZ_IN);
    const { error } = await sb.from('bojang_requests').insert({ id, sealed, pubkey: mine.pub });
    if (error) throw new Error(error.message);
  }
  await SEAL.idb('keys').set(id, mine.priv);
  (S.bjMzSt = S.bjMzSt || {})[id] = { status: 'wait' };
  return { id, at: new Date().toISOString() };
}
/* 요청 상태 한 번 보기. 다 됐으면 폰에서 풀어 result로 돌려주고 서버 줄은 지움 */
async function bjMzTick(p, demo){
  const st = (S.bjMzSt = S.bjMzSt || {})[p.id] || {};
  let changed = false, result = null;
  try {
    if (window.PF_DEMO){
      const age = Date.now() - new Date(p.at).getTime();
      if (age > 6000) result = demo(); else if (age > 2500 && st.status !== 'working'){ S.bjMzSt[p.id] = { status: 'working' }; changed = true; }
    } else {
      const { data, error } = await sb.from('bojang_requests').select('status,msg').eq('id', p.id).maybeSingle();
      if (!error){
        if (!data){ S.bjMzSt[p.id] = { status: 'gone' }; changed = true; }
        else if (data.status === 'done'){
          const r = await sb.from('bojang_requests').select('payload').eq('id', p.id).single();
          const priv = await SEAL.idb('keys').get(p.id);
          if (!priv) { S.bjMzSt[p.id] = { status: 'fail', msg: '이 폰의 열쇠가 없어요. 다시 눌러 주세요' }; changed = true; }
          else { result = JSON.parse(new TextDecoder().decode(await SEAL.open(priv, p.id, r.data.payload, BJMZ_OUT))); await sb.from('bojang_requests').delete().eq('id', p.id); }
        } else {
          let ahead = st.ahead; if (data.status === 'wait'){ const a = await sb.rpc('bojang_ahead', { p_id: p.id }); ahead = a.data || 0; }
          if (st.status !== data.status || st.ahead !== ahead){ S.bjMzSt[p.id] = { status: data.status, msg: data.msg, ahead }; changed = true; }
          if (['fail', 'no_consent'].includes(data.status)) sb.from('bojang_requests').delete().eq('id', p.id).then(() => {});
        }
      }
    }
  } catch (e) { S.bjMzSt[p.id] = { status: 'fail', msg: '결과를 열지 못했어요' }; changed = true; }
  if (result) try { await SEAL.idb('keys').del(p.id); } catch (_) {}
  return { changed, result, st: S.bjMzSt[p.id] || {} };
}
async function bjMzPoll(cu){
  clearTimeout(S.bjMzT);
  const p = cu.mz; if (!p) return;
  const st = (S.bjMzSt = S.bjMzSt || {})[p.id] || {};
  if (['fail', 'no_consent', 'gone'].includes(st.status)) return;
  const still = () => bjCur() === cu && bjLoad().tab === 'old' && $('bjMzGo');
  const { changed, result } = await bjMzTick(p, () => bjMzDemo(cu));
  if (result){
    const m = BOJANG.fromMeritz(result);
    const olds = cu.contracts.filter(c => c.side === 'old');
    if (olds.length && !confirm(`${cu.name} 님 기존 계약 ${olds.length}건을 메리츠 보장분석 ${m.contracts.length}건으로 바꿀까요?\n취소를 누르면 지금 계약 뒤에 추가해요.`)) {}
    else cu.contracts = cu.contracts.filter(c => c.side !== 'old');
    m.contracts.forEach(c => cu.contracts.push({ id: bjId(), ...c }));
    if (m.birth) cu.birth = m.birth; if (m.gender) cu.gender = m.gender;
    cu.mzUntil = String(result['동의만료'] || '').slice(0, 10); cu.mzAt = new Date().toISOString();
    cu.mz = null; bjSave(); toast(`메리츠 보장분석에서 계약 ${m.contracts.length}건을 넣었어요`);
    if (bjCur() === cu) renderBojang(); return;
  }
  if (changed && still()) return renderBojang();
  if (still()) S.bjMzT = setTimeout(() => bjMzPoll(cu), 2000);
}
/* 체험 모드: 지어낸 계약 3건 */
function bjMzDemo(cu){
  const d = new Date(); d.setDate(d.getDate() + 80);
  return { '고객': { name: cu.name, birth: '1990.01.01', gender: '남' }, '동의만료': iso(d), '계약': [
    { ins: '삼성생명', kind: 'life', product: '종신', full: '(무)체험 종신보험', start: '2016.05.10', end: '2090.05.10', renew: false, paidUp: false, premium: 98000, term: '20년납', cov: { death: '10000', surg: { b: '20' }, hosp: '2' }, note: '' },
    { ins: '현대해상', kind: 'damage', product: '실비', full: '무배당 체험 실손의료비보험', start: '2018.03.02', end: '2033.03.02', renew: true, paidUp: false, premium: 21000, term: '15년납', cov: { silbi: { a: '3세대' } }, note: '' },
    { ins: '메리츠화재', kind: 'damage', product: '건강', full: '(무) 체험 건강보험', start: '2021.11.20', end: '2101.11.20', renew: false, paidUp: false, premium: 53000, term: '20년납', cov: { cancer: '3000', cancerSurg: { a: '500', b: '2000' }, brain: '1000', heart: '1000' }, note: '' }] };
}
/* 홈 '보장분석' 카드 — 이 폰에 저장된 최근 고객 2명 + 바로 시작. 고객 보장 내용은 이 폰 것만 읽음(서버 안 감) */
function renderBjToday(box){
  if (!box) return;
  const B = bjLoad(), today = iso(new Date());
  const recent = B.list.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 2);
  const line = (c) => { const olds = c.contracts.filter(k => k.side === 'old'), prem = olds.reduce((t, k) => t + BOJANG.premOf(k), 0);
    const live = c.mzUntil && c.mzUntil >= today;
    return `<a href="#" class="row-b" data-bjhome="${c.id}" style="padding:10px 0;border-top:1px solid var(--line2);color:inherit;text-decoration:none"><div><b>${esc(c.name)}</b><div class="muted" style="font-size:12px">${olds.length}건 · 월 ${won(prem)}원${live ? ' · 메리츠 동의 ' + esc(c.mzUntil.slice(5).replace('-', '.')) + '까지' : ''}</div></div><span class="muted" style="font-size:12px;white-space:nowrap">${esc(String(c.updatedAt || '').slice(5, 10).replace('-', '.'))}</span></a>`; };
  box.innerHTML = `<div class="card"><div class="card-h"><h2>보장분석</h2><span class="sub">메리츠 동의 후 90일 동안 자동으로 불러와요</span></div>
    ${recent.length ? recent.map(line).join('') : '<div class="muted" style="font-size:12.5px">상담 전에 고객 보장을 정리해 기존 · 바꾼 뒤 · 전후 비교표와 고객용 진단을 만들어요.</div>'}
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn" id="bjHomeNew" style="flex:1">새 고객 분석</button><button class="btn ghost" id="bjHomeMzc" style="flex:1">동의 요청</button></div></div>`;
  const go = () => menuGo({ tab: 'tools' }, ['보장분석', null, null, '#bojangBox']);
  box.querySelectorAll('[data-bjhome]').forEach(a => a.onclick = (e) => { e.preventDefault(); B.cur = a.dataset.bjhome; B.tab = 'old'; B.open = null; go(); });
  $('bjHomeNew').onclick = () => { B.cur = null; go(); setTimeout(() => $('bjNew')?.focus(), 600); };
  $('bjHomeMzc').onclick = () => { menuGo({ tab: 'tools' }, ['메리츠 동의서', null, null, '#mzcBox']); setTimeout(() => window.mzcOpen?.(), 400); };
}
/* 보장 진단 권장 기준 — FC마다 따로 (내 계정에 저장해서 폰을 바꿔도 그대로. 서버 칸이 아직 없으면 이 폰에만)
   고객 정보가 아니라 FC의 상담 기준이라 서버에 둬도 됨 (db/052) */
const BJ_BENCH_LS = () => 'pf_bj_bench_' + (S.me?.id || '');
function bjBench(){
  if (S.me && S.me.bojang_bench && typeof S.me.bojang_bench === 'object') return S.me.bojang_bench;
  try { const v = JSON.parse(localStorage.getItem(BJ_BENCH_LS()) || 'null'); if (v && typeof v === 'object') return v; } catch (_) {}
  return null;
}
const bjBenchMine = () => { const b = bjBench(); return !!b && !BOJANG.benchSame(b); };
async function bjBenchSave(v){
  try { if (v) localStorage.setItem(BJ_BENCH_LS(), JSON.stringify(v)); else localStorage.removeItem(BJ_BENCH_LS()); } catch (_) {}
  if (S.me) S.me.bojang_bench = v;
  if (window.PF_DEMO || !S.me || !('bojang_bench' in S.me)) return true;
  const { error } = await sb.from('profiles').update({ bojang_bench: v }).eq('id', S.me.id);
  if (error){ toast('이 폰에만 저장했어요 (' + error.message + ')'); return false; }
  return true;
}
function bjBenchHtml(){
  const cur = BOJANG.benchFrom(bjBench()), dflt = BOJANG.BENCH;
  const val = (k, s) => cur[k] && cur[k] !== 'have' && cur[k][s] != null ? cur[k][s] : '';
  const dv = (k, s) => dflt[k] && dflt[k] !== 'have' && dflt[k][s] != null ? BOJANG.fmt(dflt[k][s]) : '없음';
  return `<div style="border:1px solid var(--accent);border-radius:12px;padding:12px;margin-bottom:12px">
    <div class="row-b"><b style="font-size:14px">내 권장 기준</b><span class="tag ${bjBenchMine() ? 't-ok' : 't-sub'}">${bjBenchMine() ? '내 기준 사용 중' : '지점 기본값'}</span></div>
    <div class="muted" style="font-size:12px;margin-top:4px">만원 단위로 넣어요 (1억 = 10000). 비워 두면 그 보장은 '참고'로만 보여요. 내 계정에 저장돼서 모든 고객 진단에 똑같이 쓰여요. 다른 FC 기준은 안 바뀌어요.</div>
    <div class="grid2">${BOJANG.BENCH_FIELDS.map(f => `<div><label style="margin:8px 0 4px">${esc(f.label)} <span class="muted" style="font-size:11px;font-weight:500">기본 ${dv(f.k, f.s)}</span></label><input data-bjbn="${f.k}.${f.s}" value="${esc(val(f.k, f.s))}" inputmode="decimal" placeholder="없음" autocomplete="off" style="padding:9px 10px;font-size:14px" /></div>`).join('')}</div>
    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:10px">${BOJANG.BENCH_HAVE.map(f => `<label style="display:flex;gap:6px;align-items:center;margin:0;font-size:13px;cursor:pointer"><input type="checkbox" data-bjbh="${f.k}"${cur[f.k] === 'have' ? ' checked' : ''} style="width:18px;height:18px" />${esc(f.label)} 필요</label>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn ghost" id="bjBenchReset" style="flex:1">지점 기본값으로</button><button class="btn" id="bjBenchSave" style="flex:2">저장</button></div></div>`;
}
function bjBenchBind(){
  const B = bjLoad();
  const sv = $('bjBenchSave'); if (!sv) return;
  sv.onclick = async () => {
    const v = {}; let bad = '';
    document.querySelectorAll('[data-bjbn]').forEach(el => { const [k, sub] = el.dataset.bjbn.split('.'); const t = el.value.trim(); (v[k] = v[k] || {});
      if (!t){ v[k][sub] = 0; return; } const n = BOJANG.man(t); if (n == null || n < 0) bad = bad || el.closest('div').querySelector('label').firstChild.textContent.trim(); else v[k][sub] = n; });
    if (bad) return toast(`${bad} 금액을 다시 확인해 주세요 (예: 3000, 1억)`);
    document.querySelectorAll('[data-bjbh]').forEach(el => { v[el.dataset.bjbh] = el.checked ? 'have' : false; });
    sv.disabled = true; const ok = await bjBenchSave(BOJANG.benchSame(v) ? null : v);
    if (ok) toast('내 권장 기준을 저장했어요'); B.bench = false; renderBojang();
  };
  $('bjBenchReset').onclick = async () => { if (!confirm('지점 기본 권장 기준으로 되돌릴까요?')) return; await bjBenchSave(null); toast('지점 기본값으로 되돌렸어요'); B.bench = false; renderBojang(); };
}
/* 보장 진단 — 상담 자리에서 고객에게 보여 주는 화면 */
function bjDiagHtml(cu, forImage){
  const U = BJ_UI, d = BOJANG.diagnose(cu, null, bjBench()), pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const st = { ok: ['충분', U.up, U.upbg], low: ['부족', U.warn, U.warnbg], none: ['없음', U.dn, U.dnbg], info: ['참고', U.sub, '#eef1f6'] };
  const cnt = (k) => d.items.filter(x => x.status === k).length;
  const mainSum = d.prem - d.noMainSum;
  const row = (x) => { const t = st[x.status]; const w = x.ratio == null ? 0 : Math.round(x.ratio * 100);
    return `<div style="display:grid;grid-template-columns:120px 1fr auto;gap:12px;align-items:center;padding:11px 0;border-bottom:1px solid ${U.line}">
      <div style="font-weight:700;font-size:13px;white-space:nowrap">${bjLabel(x.item)}</div>
      <div><div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px"><b style="color:${U.ink};font-variant-numeric:tabular-nums">${esc(x.now || '없음')}</b><span style="color:${U.sub};white-space:nowrap">권장 ${esc(x.rec || '-')}</span></div>
        ${x.ratio == null ? '' : `<div style="height:7px;border-radius:4px;background:${U.soft};margin-top:6px"><div style="width:${Math.max(w, x.ratio > 0 ? 4 : 0)}%;height:7px;border-radius:4px;background:${t[1]}"></div></div>`}</div>
      <span style="font-size:11.5px;font-weight:800;border-radius:999px;padding:4px 10px;color:${t[1]};background:${t[2]};white-space:nowrap">${t[0]}</span></div>`; };
  const stack = (parts) => `<div style="display:flex;height:14px;border-radius:7px;overflow:hidden;background:${U.soft};margin:8px 0 6px">${parts.map(([w, c]) => `<div style="width:${w}%;background:${c}"></div>`).join('')}</div>`;
  const legend = (items) => `<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:${U.sub}">${items.map(([c, l, v]) => `<span style="display:inline-flex;align-items:center;gap:6px"><span style="width:9px;height:9px;border-radius:3px;background:${c}"></span>${l} <b style="color:${U.ink}">${v}</b></span>`).join('')}</div>`;
  const card = (inner) => `<div style="background:#fff;border-radius:16px;box-shadow:0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.06);padding:16px 18px;margin-top:12px">${inner}</div>`;
  const h = (t, sub) => `<div style="display:flex;justify-content:space-between;align-items:baseline"><div style="font-size:15px;font-weight:800;color:${U.navy}">${t}</div>${sub ? `<div style="font-size:11.5px;color:${U.sub}">${sub}</div>` : ''}</div>`;
  return `<div style="font-family:${U.font};color:${U.ink}">
    <div style="background:linear-gradient(120deg,${U.navy} 0%,${U.navy2} 100%);border-radius:16px;padding:18px 18px 16px;color:#fff">
      <div style="display:flex;align-items:center;gap:14px"><img src="logo-white.png" alt="" style="height:56px;width:auto" /><div style="width:1px;align-self:stretch;background:rgba(255,255,255,.18)"></div>
        <div style="flex:1"><div style="font-size:11px;letter-spacing:.12em;opacity:.65;font-weight:600">INSURANCE CHECK-UP</div><div style="font-size:20px;font-weight:800;margin-top:2px">${esc(cu.name)} 님 보장 진단</div>${d.age ? `<div style="font-size:12px;opacity:.75;margin-top:2px">${d.age}세${cu.gender ? ' · ' + esc(cu.gender) : ''}</div>` : ''}</div></div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:16px">${[['보유 계약', d.count + '건'], ['월 보험료', won(d.prem) + '원'], ['충분한 보장', cnt('ok') + '개'], ['보완 필요', (cnt('low') + cnt('none')) + '개']].map(([l, v], i) => `<div style="background:rgba(255,255,255,${i === 3 ? '.16' : '.08'});border-radius:12px;padding:10px 12px"><div style="font-size:11px;opacity:.7">${l}</div><div style="font-size:${i === 1 ? 16 : 18}px;font-weight:800;margin-top:3px;white-space:nowrap">${v}</div></div>`).join('')}</div>
    </div>
    ${card(h('주요보장 점검', bjBenchMine() ? '담당 FC 권장 기준' : '파워지점 권장 기준') + d.items.map(row).join(''))}
    ${card(h('보험료 살펴보기', `월 ${won(d.prem)}원`) + `
      <div style="font-size:12.5px;font-weight:700;margin-top:12px">주요보장이 있는 계약 vs 없는 계약</div>${stack([[pct(mainSum, d.prem), U.blue], [pct(d.noMainSum, d.prem), '#c3cad6']])}${legend([[U.blue, '주요보장 있음', won(mainSum) + '원'], ['#c3cad6', '없음', won(d.noMainSum) + `원 (${pct(d.noMainSum, d.prem)}%)`]])}
      <div style="font-size:12.5px;font-weight:700;margin-top:14px">갱신형 vs 비갱신형</div>${stack([[pct(d.renewSum, d.prem), '#7aa2f0'], [100 - pct(d.renewSum, d.prem), U.navy]])}${legend([['#7aa2f0', '갱신형', won(d.renewSum) + `원 (${pct(d.renewSum, d.prem)}%)`], [U.navy, '비갱신형', won(d.prem - d.renewSum) + '원']])}
      <div style="font-size:12px;color:${U.sub};line-height:1.55;margin-top:8px;background:${U.soft};border-radius:10px;padding:9px 11px">갱신형이냐 비갱신형이냐보다 <b style="color:${U.ink}">필요한 보장을 낼 수 있는 보험료 안에서</b> 받는 게 기준이에요. 진단비처럼 비갱신형이 너무 비싼 보장은 갱신형으로 크게 받는 게 나을 수 있고, 비갱신형으로도 원하는 보장이 부담 없는 보험료면 비갱신형이 좋아요.</div>`)}
    ${card(h('보완하면 좋은 점', d.tips.length ? `${d.tips.length}가지` : '') + (d.tips.length ? d.tips.map((t, i) => `<div style="display:flex;gap:12px;align-items:flex-start;padding:11px 0;border-bottom:${i === d.tips.length - 1 ? 0 : 1}px solid ${U.line};font-size:13px;line-height:1.55"><span style="flex:none;width:22px;height:22px;border-radius:50%;background:${U.navy};color:#fff;font-size:11.5px;font-weight:800;display:flex;align-items:center;justify-content:center">${i + 1}</span><span>${esc(t)}</span></div>`).join('') : `<div style="color:${U.sub};margin-top:8px">크게 비어 있는 곳은 없어요</div>`))}
    <div style="font-size:11px;color:${U.faint};margin-top:12px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>권장 기준은 ${bjBenchMine() ? '담당 FC가 정한' : '파워지점'} 상담 기준이에요. 실제 보상은 약관과 가입 조건에 따라 달라요.</span>${forImage ? `<span>${esc(iso(new Date()))} · 담당 ${esc(S.me?.name || '')} · 에즈 파워지점</span>` : ''}</div>
  </div>`;
}
async function bjSnap(html, filename, btn, width){
  const label = btn.textContent; btn.disabled = true; btn.textContent = '만드는 중…';
  try {
    if (!window.html2canvas) await loadScript('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
    await bjFont();
    const node = document.createElement('div');
    node.style.cssText = `position:fixed;left:-10000px;top:0;width:${width || 760}px;padding:24px;background:#f2f4f8;font-family:${BJ_UI.font};color:#111`;
    node.innerHTML = html; document.body.appendChild(node);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await Promise.all([...node.querySelectorAll('img')].map(im => im.complete ? 0 : new Promise(ok => { im.onload = im.onerror = ok; })));
    try { const cv = await html2canvas(node, { scale: 2, backgroundColor: '#fff', logging: false }); const blob = await new Promise(ok => cv.toBlob(ok, 'image/png')); await bjDeliver(blob, filename); }
    finally { node.remove(); }
  } catch (e) { toast('이미지 만들기 실패: ' + e.message); }
  btn.disabled = false; btn.textContent = label;
}
/* 결과: 표 3개 (앱 화면 · 이미지 저장에 같이 씀) */
const BJ_UI = { navy: '#132650', navy2: '#0b1a3a', blue: '#2f6bdb', ink: '#0f172a', sub: '#64748b', faint: '#b6bdc9', line: '#e8ecf2', tint: '#eef3fc', soft: '#f6f8fb',
  up: '#0f9d63', upbg: '#e3f6ed', dn: '#e0503d', dnbg: '#fdebe8', warn: '#d98a0b', warnbg: '#fff3dc',
  font: "'Pretendard','Apple SD Gothic Neo','Malgun Gothic',-apple-system,sans-serif",
  grp: { life: '#7c8db5', cancer: '#e0503d', cv: '#7a5af8', etc: '#0ea5a4' } };
function bjFont(){   // 표·이미지용 글꼴 (Pretendard) — 한 번만 불러옴
  if (bjFont.p) return bjFont.p;
  bjFont.p = new Promise((ok) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/static/pretendard-dynamic-subset.css';
    l.onload = () => ok(); l.onerror = () => ok(); document.head.appendChild(l); setTimeout(ok, 4000);
  });
  return bjFont.p;
}
function bjSheetHead(title, name, sub){
  const U = BJ_UI;
  return `<div style="display:flex;align-items:center;gap:14px;background:linear-gradient(120deg,${U.navy} 0%,${U.navy2} 100%);border-radius:16px 16px 0 0;padding:16px 18px;color:#fff">
    <img src="logo-white.png" alt="" style="height:50px;width:auto;flex:none;opacity:.95" />
    <div style="width:1px;align-self:stretch;background:rgba(255,255,255,.18)"></div>
    <div style="flex:1;min-width:0"><div style="font-size:11px;letter-spacing:.12em;opacity:.65;font-weight:600">INSURANCE REVIEW</div><div style="font-size:19px;font-weight:800;letter-spacing:-.02em;margin-top:2px;white-space:nowrap">${esc(title)}</div></div>
    <div style="text-align:right;white-space:nowrap"><div style="font-size:17px;font-weight:800">${esc(name)}<span style="font-size:12px;font-weight:500;opacity:.75"> 님</span></div>${sub ? `<div style="font-size:11.5px;opacity:.7;margin-top:3px">${esc(sub)}</div>` : ''}</div></div>`;
}
const bjLabel = (it) => `<span style="display:inline-flex;align-items:center;gap:8px"><span style="width:4px;height:16px;border-radius:2px;background:${BJ_UI.grp[it.grp] || BJ_UI.faint}"></span>${esc(it.short || it.label)}</span>`;
function bjTableHtml(title, name, t, mark){
  const U = BJ_UI, cols = t.cols;
  const cell = `padding:10px 12px;border-bottom:1px solid ${U.line};white-space:nowrap;font-variant-numeric:tabular-nums;`;
  const tot = `${cell}text-align:right;font-weight:800;color:${U.navy};background:${U.tint};`;
  const val = (x) => x === null ? `<td style="${cell}text-align:center;color:${U.faint};background:${U.soft};font-size:11px">해당없음</td>` : `<td style="${cell}text-align:right;color:${x ? U.ink : U.faint};font-weight:${x ? 600 : 400}">${x ? esc(x) : '–'}</td>`;
  const head = (c) => { const [ins, prod] = BOJANG.colTitle(c).split('\n'); return `<th style="padding:12px 12px 10px;text-align:right;vertical-align:bottom;min-width:92px;white-space:nowrap;background:${U.soft};border-bottom:1px solid ${U.line}"><div style="font-size:12.5px;font-weight:700;color:${U.ink}">${esc(ins || '-')}</div><div style="font-size:11px;font-weight:500;color:${U.sub};margin-top:2px">${esc(prod || '')}</div>${mark ? `<div style="display:inline-block;margin-top:5px;font-size:10.5px;font-weight:700;border-radius:999px;padding:2px 8px;${c.side === 'new' ? `color:#fff;background:${U.blue}` : `color:${U.sub};background:#e6ebf2`}">${c.side === 'new' ? '신규' : '유지'}</div>` : ''}</th>`; };
  return `<div class="bj-sheet" style="font-family:${U.font};background:#fff;border-radius:16px;box-shadow:0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.06);margin-bottom:18px;overflow:hidden">
    ${bjSheetHead(title, name, `계약 ${cols.length}건 · 월 ${won(t.premTotal)}원`)}
    <div class="scroll" style="padding:4px 6px 10px"><table style="border-collapse:collapse;width:100%;font-size:13px;color:${U.ink}">
    <thead><tr><th style="padding:12px;text-align:left;font-size:11.5px;color:${U.sub};font-weight:600;vertical-align:bottom;background:${U.soft};border-bottom:1px solid ${U.line}">주요보장</th>${cols.map(head).join('')}<th style="padding:12px 12px 10px;text-align:right;vertical-align:bottom;background:${U.navy};color:#fff;font-size:13px;font-weight:800;min-width:104px">합계</th></tr></thead>
    <tbody>${t.rows.map(r => `<tr><td style="${cell}text-align:left;font-weight:700">${bjLabel(r.item)}</td>${r.cells.map(val).join('')}<td style="${tot}">${esc(r.total.text) || `<span style="color:${U.faint}">–</span>`}</td></tr>`).join('')}
    <tr><td style="${cell}border-top:2px solid ${U.navy};font-weight:800;color:${U.navy}">월 보험료</td>${cols.map((c, i) => c.paidUp ? `<td style="${cell}border-top:2px solid ${U.navy};text-align:right;font-size:11.5px;color:${U.sub}">납입 끝남</td>` : t.premium[i]).map((p, i) => cols[i].paidUp ? p : `<td style="${cell}border-top:2px solid ${U.navy};text-align:right;font-weight:700">${p ? won(p) : '–'}</td>`).join('')}<td style="${tot}border-top:2px solid ${U.navy};font-size:15px">${won(t.premTotal)}</td></tr>
    <tr><td style="${cell}color:${U.sub};font-weight:600">납입기간</td>${cols.map(c => `<td style="${cell}text-align:right;color:${U.sub}">${esc(c.term || '')}</td>`).join('')}<td style="${tot}"></td></tr>
    <tr><td style="${cell}border-bottom:0;color:${U.sub};font-weight:600;vertical-align:top">비고</td>${cols.map(c => `<td style="${cell}border-bottom:0;text-align:left;vertical-align:top;white-space:normal;min-width:120px;font-size:11.5px;line-height:1.5;color:${U.sub}">${esc(c.note || '')}</td>`).join('')}<td style="${tot}border-bottom:0"></td></tr>
    </tbody></table></div>
    <div style="display:flex;gap:14px;flex-wrap:wrap;padding:0 18px 14px;font-size:11px;color:${U.sub}">${[['life', '생보 전용'], ['cancer', '암'], ['cv', '뇌·심장'], ['etc', '실비·운전자']].map(([k, l]) => `<span style="display:inline-flex;align-items:center;gap:5px"><span style="width:8px;height:8px;border-radius:2px;background:${U.grp[k]}"></span>${l}</span>`).join('')}<span>해당없음 = 손보 계약에는 생보 전용 보장을 넣지 않아요</span></div></div>`;
}
function bjCompareHtml(name, r){
  const U = BJ_UI, pd = r.premDiff;
  const cell = `padding:12px 12px;border-bottom:1px solid ${U.line};font-variant-numeric:tabular-nums;`;
  const pill = (x) => { const t = x.diff || (x.dir > 0 ? '보강' : x.dir < 0 ? '줄어듦' : x.dup ? '중복 확인' : ''); if (!t) return `<span style="color:${U.faint}">–</span>`; const up = x.dir > 0, dn = x.dir < 0; return `<span style="display:inline-block;font-size:12px;font-weight:800;border-radius:999px;padding:4px 10px;white-space:nowrap;color:${up ? U.up : dn ? U.dn : U.warn};background:${up ? U.upbg : dn ? U.dnbg : U.warnbg}">${esc(t)}</span>`; };
  const bars = (x) => {
    if (x.bScore == null) return '';
    const mx = Math.max(x.bScore, x.aScore) || 1, w = (v) => Math.max(v ? 3 : 0, Math.round(v / mx * 100));
    return `<div style="margin-top:7px;display:grid;gap:3px"><div style="height:6px;border-radius:3px;background:${U.soft}"><div style="width:${w(x.bScore)}%;height:6px;border-radius:3px;background:#c3cad6"></div></div><div style="height:6px;border-radius:3px;background:${U.soft}"><div style="width:${w(x.aScore)}%;height:6px;border-radius:3px;background:${U.blue}"></div></div></div>`;
  };
  const v = (t, strong) => t ? `<span style="${strong ? `font-weight:800;color:${U.navy};font-size:14px` : `color:${U.sub};font-weight:600`}">${esc(t)}</span>` : `<span style="color:${U.faint}">–</span>`;
  const ups = r.cmp.filter(x => x.dir > 0).length;
  return `<div class="bj-sheet" style="font-family:${U.font};background:#fff;border-radius:16px;box-shadow:0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.06);margin-bottom:18px;overflow:hidden;max-width:780px">
    ${bjSheetHead('주요보장 전후 비교', name, '')}
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;padding:16px 16px 4px">
      <div style="background:${U.soft};border-radius:12px;padding:12px 14px"><div style="font-size:11.5px;color:${U.sub};font-weight:600">지금 월 보험료</div><div style="font-size:20px;font-weight:800;margin-top:4px;color:${U.ink}">${won(r.before.premTotal)}<span style="font-size:12px;font-weight:600;color:${U.sub}">원</span></div></div>
      <div style="background:${U.tint};border-radius:12px;padding:12px 14px"><div style="font-size:11.5px;color:${U.blue};font-weight:700">바꾼 뒤 월 보험료</div><div style="font-size:20px;font-weight:800;margin-top:4px;color:${U.navy}">${won(r.after.premTotal)}<span style="font-size:12px;font-weight:600;color:${U.sub}">원</span></div></div>
      <div style="background:${pd > 0 ? U.dnbg : pd < 0 ? U.upbg : U.soft};border-radius:12px;padding:12px 14px"><div style="font-size:11.5px;color:${pd > 0 ? U.dn : pd < 0 ? U.up : U.sub};font-weight:700">차액 · 보강 ${ups}개</div><div style="font-size:20px;font-weight:800;margin-top:4px;color:${pd > 0 ? U.dn : pd < 0 ? U.up : U.ink}">${pd ? esc(BOJANG.signed(pd)) : '0'}<span style="font-size:12px;font-weight:600">원</span></div></div>
    </div>
    <div class="scroll" style="padding:4px 6px 6px"><table style="border-collapse:collapse;width:100%;font-size:13px">
    <thead><tr><th style="padding:12px;text-align:left;font-size:11.5px;color:${U.sub};font-weight:600">주요보장</th><th style="padding:12px;text-align:left;font-size:11.5px;color:${U.sub};font-weight:600"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#c3cad6;margin-right:5px"></span>지금</th><th style="padding:12px;text-align:left;font-size:11.5px;color:${U.blue};font-weight:700"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${U.blue};margin-right:5px"></span>바꾼 뒤</th><th style="padding:12px;text-align:right;font-size:11.5px;color:${U.sub};font-weight:600">변화</th></tr></thead>
    <tbody>${r.cmp.map(x => `<tr><td style="${cell}font-weight:700;white-space:nowrap;vertical-align:top">${bjLabel(x.item)}</td><td style="${cell}vertical-align:top;min-width:120px" colspan="1">${v(x.before)}</td><td style="${cell}vertical-align:top;min-width:150px">${v(x.after, true)}${bars(x)}</td><td style="${cell}text-align:right;vertical-align:top">${pill(x)}</td></tr>`).join('')}</tbody></table></div>
    <div style="padding:0 18px 14px;font-size:11px;color:${U.sub}">막대는 같은 보장끼리 지금과 바꾼 뒤의 크기를 비교한 거예요.</div></div>`;
}
function bjCompareList(r){   // 폰 화면용 전후 비교 (이미지·엑셀은 넓은 표 그대로)
  const U = BJ_UI;
  const pill = (x) => { const t = x.diff || (x.dir > 0 ? '보강' : x.dir < 0 ? '줄어듦' : x.dup ? '중복 확인' : ''); if (!t) return ''; const up = x.dir > 0, dn = x.dir < 0; return `<span style="flex:none;font-size:11.5px;font-weight:800;border-radius:999px;padding:3px 9px;white-space:nowrap;color:${up ? U.up : dn ? U.dn : U.warn};background:${up ? U.upbg : dn ? U.dnbg : U.warnbg}">${esc(t)}</span>`; };
  return `<div style="border:1px solid var(--line);border-radius:12px;padding:2px 12px;margin-bottom:12px">${r.cmp.map(x => `<div style="padding:10px 0;border-bottom:1px solid var(--line2)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><b style="font-size:13.5px">${bjLabel(x.item)}</b>${pill(x)}</div>
      <div style="display:flex;align-items:baseline;gap:6px;margin-top:4px;font-size:13px;flex-wrap:wrap"><span class="muted">${esc(x.before || '없음')}</span><span class="muted">→</span><b style="color:${x.before !== x.after ? U.blue : U.navy}">${esc(x.after || '없음')}</b></div></div>`).join('')}</div>`;
}
function bjResultHtml(cu){
  const r = BOJANG.build(cu), B = bjLoad();
  if (!cu.contracts.length) return '<div class="empty">기존 계약이나 신규 설계를 먼저 넣어 주세요</div>';
  const warn = [];
  const bad = cu.contracts.filter(c => !c.ins); if (bad.length) warn.push(`보험사를 고르지 않은 계약이 ${bad.length}건 있어요`);
  const noPrem = cu.contracts.filter(c => !BOJANG.premOf(c)); if (noPrem.length) warn.push(`보험료가 빈 계약이 ${noPrem.length}건 있어요 (합계·차액에서 빠져요)`);
  const dup = r.cmp.find(x => x.item.k === 'silbi' && x.dup); if (dup) warn.push(`바꾼 뒤에도 실비가 여러 개예요 (${dup.after}). 실비는 중복 보상이 안 돼요`);
  const gaps = r.cmp.filter(x => x.gap && !x.item.life).map(x => x.item.label); if (gaps.length) warn.push(`바꾼 뒤에도 비어 있는 보장: ${gaps.join(', ')}`);
  return `<div class="kpi" style="margin-bottom:8px"><div><b>${r.kept.length}</b><span>유지</span></div><div><b>${r.dropped.length}</b><span>해지·대체</span></div><div><b>${r.added.length}</b><span>신규</span></div></div>
    <div class="row-b" style="background:var(--soft);border-radius:12px;padding:10px 12px;margin-bottom:10px;align-items:center"><span class="muted">월 보험료 ${won(r.before.premTotal)} → <b style="color:var(--ink)">${won(r.after.premTotal)}</b></span><b style="font-size:16px;color:${r.premDiff > 0 ? 'var(--bad)' : r.premDiff < 0 ? 'var(--ok)' : 'inherit'}">${r.premDiff ? esc(BOJANG.signed(r.premDiff)) + '원' : '같음'}</b></div>
    ${warn.length ? `<div class="exp-note" style="margin-bottom:10px;color:var(--warn);background:var(--warnbg)">${warn.map(esc).join('<br>')}</div>` : ''}
    <div style="display:flex;gap:8px;margin-bottom:12px"><button class="btn" id="bjImg" style="flex:1">이미지로 저장·공유</button><button class="btn ghost" id="bjXls" style="flex:1">엑셀로 받기</button></div>
    ${bjCompareList(r)}
    <details class="bj-fold"${B.fold && B.fold.before ? ' open' : ''} data-bjfold="before"><summary>보장분석표 · 지금 <span class="muted">${r.before.cols.length}건 · 옆으로 밀어서 보기</span></summary><div class="scroll" style="margin-top:8px">${bjTableHtml('보장분석 · 지금', cu.name, r.before)}</div></details>
    <details class="bj-fold"${B.fold && B.fold.after ? ' open' : ''} data-bjfold="after"><summary>보장분석표 · 바꾼 뒤 <span class="muted">${r.after.cols.length}건 · 옆으로 밀어서 보기</span></summary><div class="scroll" style="margin-top:8px">${bjTableHtml('보장분석 · 바꾼 뒤', cu.name, r.after, true)}</div></details>
    <div class="muted" style="font-size:12px;margin-top:8px">고객에게 보낼 땐 <b>이미지로 저장·공유</b>나 <b>엑셀로 받기</b>를 쓰세요. 숫자가 이상하면 '기존 계약'이나 '신규 설계'에서 고쳐 주세요.</div>`;
}
async function bjDeliver(blob, filename){
  const file = (() => { try { return new File([blob], filename, { type: blob.type }); } catch (_) { return null; } })();
  if (file && isMobile() && navigator.canShare && navigator.canShare({ files: [file] })){
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000);
}
/* 카톡으로 보내는 이미지: 폰 화면 폭(540)으로 세로 장을 나눠 만듦 → 2배로 찍어 1080px. 넓은 표 한 장은 카톡이 줄여서 글자가 깨짐 */
function bjKakaoHead(cu, title, page, pages){
  const U = BJ_UI;
  return `<div style="background:linear-gradient(120deg,${U.navy} 0%,${U.navy2} 100%);padding:22px 24px 20px;color:#fff">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><img src="logo-white.png" alt="" style="height:38px;width:auto;opacity:.95" /><span style="font-size:13px;opacity:.7;font-weight:600">${page} / ${pages}</span></div>
    <div style="font-size:13px;letter-spacing:.12em;opacity:.6;font-weight:700;margin-top:16px">INSURANCE REVIEW</div>
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:4px"><div style="font-size:27px;font-weight:800;letter-spacing:-.02em">${esc(title)}</div><div style="font-size:22px;font-weight:800;white-space:nowrap">${esc(cu.name)}<span style="font-size:15px;font-weight:500;opacity:.75"> 님</span></div></div></div>`;
}
function bjKakaoFoot(){
  return `<div style="padding:14px 24px 18px;font-size:13px;color:${BJ_UI.sub};display:flex;justify-content:space-between;gap:10px;border-top:1px solid ${BJ_UI.line}"><span>${esc(iso(new Date()))} · 담당 ${esc(S.me?.name || '')}</span><span>에즈 파워지점</span></div>`;
}
function bjKakaoPill(x){
  const U = BJ_UI, t = x.diff || (x.dir > 0 ? '보강' : x.dir < 0 ? '줄어듦' : x.dup ? '중복 확인' : '');
  if (!t) return '';
  const up = x.dir > 0, dn = x.dir < 0;
  return `<span style="flex:none;font-size:15px;font-weight:800;border-radius:999px;padding:5px 12px;white-space:nowrap;color:${up ? U.up : dn ? U.dn : U.warn};background:${up ? U.upbg : dn ? U.dnbg : U.warnbg}">${esc(t)}</span>`;
}
function bjKakaoSummary(cu, r){   // 1장: 보험료 + 9가지 보장 (바꾸는 게 있으면 지금 → 바꾼 뒤)
  const U = BJ_UI, change = r.added.length || r.dropped.length, pd = r.premDiff;
  const lab = (it) => `<span style="display:inline-flex;align-items:center;gap:9px;font-size:18px;font-weight:700;color:${U.ink}"><span style="width:5px;height:19px;border-radius:3px;background:${U.grp[it.grp] || U.faint}"></span>${esc(it.short || it.label)}</span>`;
  const prem = change ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div style="background:${U.soft};border-radius:14px;padding:14px 16px"><div style="font-size:14px;color:${U.sub};font-weight:600">지금 월 보험료</div><div style="font-size:24px;font-weight:800;margin-top:4px">${won(r.before.premTotal)}<span style="font-size:15px;color:${U.sub}">원</span></div></div>
      <div style="background:${U.tint};border-radius:14px;padding:14px 16px"><div style="font-size:14px;color:${U.blue};font-weight:700">바꾼 뒤 월 보험료</div><div style="font-size:24px;font-weight:800;margin-top:4px;color:${U.navy}">${won(r.after.premTotal)}<span style="font-size:15px;color:${U.sub}">원</span></div></div></div>
      <div style="margin-top:10px;border-radius:14px;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;font-size:16px;font-weight:700;background:${pd > 0 ? U.dnbg : pd < 0 ? U.upbg : U.soft};color:${pd > 0 ? U.dn : pd < 0 ? U.up : U.ink}"><span>월 보험료 차이</span><span style="font-size:20px;font-weight:800">${pd ? esc(BOJANG.signed(pd)) + '원' : '같아요'}</span></div>`
    : `<div style="background:${U.soft};border-radius:14px;padding:14px 18px;display:flex;justify-content:space-between;align-items:center"><span style="font-size:16px;color:${U.sub};font-weight:600">계약 ${r.before.cols.length}건 · 월 보험료</span><span style="font-size:24px;font-weight:800">${won(r.before.premTotal)}<span style="font-size:15px;color:${U.sub}">원</span></span></div>`;
  const row = (x, last) => change
    ? `<div style="padding:10px 0;border-bottom:${last ? 0 : 1}px solid ${U.line}"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px">${lab(x.item)}${bjKakaoPill(x)}</div>
        <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-top:3px;padding-left:14px;font-size:17px"><span style="color:${U.sub}">${esc(x.before || '없음')}</span><span style="color:${U.faint}">→</span><b style="color:${x.before !== x.after ? U.blue : U.navy};font-size:19px">${esc(x.after || '없음')}</b></div></div>`
    : `<div style="padding:14px 0;border-bottom:${last ? 0 : 1}px solid ${U.line};display:flex;align-items:center;justify-content:space-between;gap:12px">${lab(x.item)}<b style="font-size:19px;color:${x.before ? U.navy : U.faint};text-align:right">${esc(x.before || '없음')}</b></div>`;
  return `<div style="padding:20px 24px 6px">${prem}
    <div style="font-size:14px;color:${U.sub};font-weight:700;margin:20px 0 2px">${change ? '주요보장 · 지금 → 바꾼 뒤' : '주요보장 · 계약 합계'}</div>
    ${r.cmp.map((x, i) => row(x, i === r.cmp.length - 1)).join('')}</div>`;
}
function bjKakaoCard(c, tag){   // 계약 1건
  const U = BJ_UI, p = BOJANG.premOf(c);
  const tags = { keep: [U.sub, '#e6ebf2', '유지'], drop: [U.dn, U.dnbg, '해지 예정'], add: ['#fff', U.blue, '신규'], now: null };
  const tg = tags[tag];
  const chips = BOJANG.ITEMS.map(it => (it.life && c.kind !== 'life') ? '' : [it, BOJANG.cellText(it, (c.cov || {})[it.k])]).filter(x => x && x[1])
    .map(([it, v]) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;font-size:16px;border-top:1px solid ${U.line}"><span style="display:inline-flex;align-items:center;gap:8px;color:${U.sub};font-weight:600"><span style="width:4px;height:15px;border-radius:2px;background:${U.grp[it.grp] || U.faint}"></span>${esc(it.short || it.label)}</span><b style="color:${U.ink};text-align:right">${esc(v)}</b></div>`).join('');
  return `<div class="bjk-card" style="border:1px solid ${U.line};border-radius:16px;padding:14px 16px 8px;margin-bottom:12px;background:#fff${tag === 'drop' ? ';opacity:.8' : ''}">
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div style="min-width:0"><div style="font-size:18px;font-weight:800;color:${U.ink}">${esc(c.ins || '보험사 없음')}</div>${c.product ? `<div style="font-size:14px;color:${U.sub};margin-top:2px;line-height:1.4">${esc(c.product)}</div>` : ''}</div>
      ${tg ? `<span style="flex:none;font-size:14px;font-weight:800;border-radius:999px;padding:4px 11px;color:${tg[0]};background:${tg[1]}">${tg[2]}</span>` : ''}</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin:10px 0 6px;font-size:15px;color:${U.sub}"><span>${esc(c.term || '')}</span><span>${c.paidUp ? '<b style="color:' + U.sub + '">납입 끝남</b>' : `월 <b style="font-size:19px;color:${U.navy}">${p ? won(p) : '–'}</b>원`}</span></div>
    ${chips || `<div style="font-size:15px;color:${U.faint};padding:7px 0;border-top:1px solid ${U.line}">9가지 주요보장에 해당하는 보장 없음</div>`}</div>`;
}
async function bjExportImage(cu){
  const b = $('bjImg'); b.disabled = true; b.textContent = '만드는 중…';
  const nodes = [];
  try {
    if (!window.html2canvas) await loadScript('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
    await bjFont();
    const r = BOJANG.build(cu), change = r.added.length || r.dropped.length, W = 540, MAXH = 1000;
    const shell = (inner) => { const n = document.createElement('div'); n.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;background:#fff;font-family:${BJ_UI.font};color:${BJ_UI.ink};font-variant-numeric:tabular-nums;line-height:1.35`; n.innerHTML = inner; document.body.appendChild(n); nodes.push(n); return n; };
    // 계약 카드: 지금 계약(유지·해지) → 신규
    const cards = [];
    const sec = (t) => `<div style="font-size:15px;font-weight:800;color:${BJ_UI.navy};margin:4px 2px 10px">${esc(t)}</div>`;
    const olds = cu.contracts.filter(c => c.side === 'old');
    if (olds.length) { cards.push({ sec: sec(change ? `지금 가입한 계약 ${olds.length}건` : `가입한 계약 ${olds.length}건`) }); olds.forEach(c => cards.push({ html: bjKakaoCard(c, !change ? 'now' : c.keep === false ? 'drop' : 'keep') })); }
    if (r.added.length) { cards.push({ sec: sec(`새로 드리는 설계 ${r.added.length}건`) }); r.added.forEach(c => cards.push({ html: bjKakaoCard(c, 'add') })); }
    // 카드 높이를 재서 장마다 MAXH 안으로 묶음 (머리·바닥 빼고)
    const probe = shell(`<div style="padding:18px 24px">${cards.map(x => `<div>${x.sec || x.html}</div>`).join('')}</div>`);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const hs = [...probe.firstChild.children].map(e => e.offsetHeight + 12);
    probe.remove(); nodes.pop();
    const groups = []; let cur = [], h = 0;
    cards.forEach((x, i) => {
      const need = hs[i] + (x.sec ? (hs[i + 1] || 0) : 0);   // 제목만 장 끝에 남지 않게
      if (cur.length && h + need > MAXH - 230) { groups.push(cur); cur = []; h = 0; }
      cur.push(x); h += hs[i];
    });
    if (cur.length) groups.push(cur);
    const pages = 1 + groups.length;
    const htmls = [bjKakaoHead(cu, change ? '보장 전후 비교' : '보장 한눈에 보기', 1, pages) + bjKakaoSummary(cu, r) + bjKakaoFoot()]
      .concat(groups.map((g, i) => bjKakaoHead(cu, '계약별 보장', i + 2, pages) + `<div style="padding:18px 24px 6px">${g.map(x => x.sec || x.html).join('')}</div>` + bjKakaoFoot()));
    const files = [], day = iso(new Date());
    for (let i = 0; i < htmls.length; i++){
      const n = shell(htmls[i]);
      await Promise.all([...n.querySelectorAll('img')].map(im => im.complete ? 0 : new Promise(ok => { im.onload = im.onerror = ok; })));
      const cv = await html2canvas(n, { scale: 2, backgroundColor: '#fff', logging: false });
      const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));
      files.push({ blob, name: `보장분석_${cu.name}_${day}_${i + 1}.png` });
      n.remove();
    }
    await bjDeliverMany(files);
  } catch (e) { toast('이미지 만들기 실패: ' + e.message); }
  finally { nodes.forEach(n => n.remove()); }
  b.disabled = false; b.textContent = '이미지로 저장·공유';
}
async function bjDeliverMany(list){   // 여러 장을 한 번에 공유(카톡 등), 안 되면 한 장씩 저장
  const fs = (() => { try { return list.map(x => new File([x.blob], x.name, { type: x.blob.type })); } catch (_) { return null; } })();
  if (fs && isMobile() && navigator.canShare && navigator.canShare({ files: fs })){
    try { await navigator.share({ files: fs }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  for (const x of list){ await bjDeliver(x.blob, x.name); await new Promise(ok => setTimeout(ok, 350)); }
}
async function bjExportExcel(cu, b){   // 고객에게 바로 보낼 수 있는 엑셀 (전후 비교 · 지금 · 바꾼 뒤)
  b = b || $('bjXls'); const label = b.textContent; b.disabled = true; b.textContent = '만드는 중…';
  try {
    if (!window.ExcelJS) await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    const r = BOJANG.build(cu), wb = new ExcelJS.Workbook(); wb.creator = '에즈 파워지점';
    const U = BJ_UI, X = (h) => 'FF' + h.replace('#', '').toUpperCase(), F = 'Malgun Gothic';
    const fill = (h) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: X(h) } });
    const font = (o) => ({ name: F, size: 10, color: { argb: X(U.ink) }, ...o });
    const hair = { style: 'thin', color: { argb: X('#dfe4ec') } };
    const gcol = (it) => U.grp[it.grp === 'life' ? 'life' : it.grp === 'cancer' ? 'cancer' : it.grp === 'cv' ? 'cv' : 'etc'];
    const today = iso(new Date()), fc = S.me?.name || '';
    let logo = null;
    try { const bl = await (await fetch('logo-white.png')).blob(); const b64 = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(bl); }); logo = wb.addImage({ base64: b64, extension: 'png' }); } catch (_) {}
    const setup = (ws, lastCol, widths) => {
      ws.properties.defaultRowHeight = 20; ws.views = [{ showGridLines: false }];
      ws.columns = widths.map(w => ({ width: w }));
      ws.pageSetup = { paperSize: 9, orientation: lastCol > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: .3, right: .3, top: .4, bottom: .4, header: .2, footer: .2 } };
    };
    const banner = (ws, title, sub, lastCol) => {   // 1~4행: 남색 머리띠 + 로고 + 제목
      for (let i = 1; i <= 4; i++) { ws.getRow(i).height = i === 1 || i === 4 ? 8 : 26; for (let j = 1; j <= lastCol; j++) ws.getCell(i, j).fill = fill(U.navy); }
      if (logo != null) ws.addImage(logo, { tl: { col: 1.1, row: 1.05 }, ext: { width: 64, height: 46 } });
      ws.mergeCells(2, 3, 2, lastCol - 1); ws.getCell(2, 3).value = 'INSURANCE REVIEW'; ws.getCell(2, 3).font = font({ size: 9, bold: true, color: { argb: 'FF9FB3D9' } }); ws.getCell(2, 3).alignment = { vertical: 'bottom' };
      ws.mergeCells(3, 3, 3, lastCol - 1); ws.getCell(3, 3).value = title; ws.getCell(3, 3).font = font({ size: 17, bold: true, color: { argb: 'FFFFFFFF' } }); ws.getCell(3, 3).alignment = { vertical: 'middle' };
      ws.getCell(3, lastCol).value = `${cu.name} 님`; ws.getCell(3, lastCol).font = font({ size: 13, bold: true, color: { argb: 'FFFFFFFF' } }); ws.getCell(3, lastCol).alignment = { horizontal: 'right', vertical: 'middle' };
      ws.getCell(2, lastCol).value = sub; ws.getCell(2, lastCol).font = font({ size: 9, color: { argb: 'FFC9D4EA' } }); ws.getCell(2, lastCol).alignment = { horizontal: 'right', vertical: 'bottom' };
    };
    const foot = (ws, row, lastCol, text) => {
      ws.mergeCells(row, 2, row, lastCol); const c = ws.getCell(row, 2); c.value = text; c.font = font({ size: 8.5, color: { argb: X(U.sub) } }); c.alignment = { wrapText: true, vertical: 'top' }; ws.getRow(row).height = 30;
      ws.mergeCells(row + 1, 2, row + 1, lastCol); const d = ws.getCell(row + 1, 2); d.value = `${today} · 담당 ${fc} · 에즈 파워지점`; d.font = font({ size: 8.5, color: { argb: X(U.faint) } }); d.alignment = { horizontal: 'right' };
    };
    // ── 1. 전후 비교 ──
    {
      const ws = wb.addWorksheet('전후 비교'), L = 6; setup(ws, L, [2, 20, 26, 26, 14, 2]);
      banner(ws, '주요보장 전후 비교', `유지 ${r.kept.length} · 해지 ${r.dropped.length} · 신규 ${r.added.length}`, 5);
      ws.getRow(5).height = 10;
      const pd = r.premDiff, kp = [['지금 월 보험료', r.before.premTotal, U.soft, U.sub, U.ink, 2, 2], ['바꾼 뒤 월 보험료', r.after.premTotal, U.tint, U.blue, U.navy, 3, 3], ['차액', pd, pd > 0 ? U.dnbg : pd < 0 ? U.upbg : U.soft, pd > 0 ? U.dn : pd < 0 ? U.up : U.sub, pd > 0 ? U.dn : pd < 0 ? U.up : U.ink, 4, 5]];
      ws.getRow(6).height = 18; ws.getRow(7).height = 30;
      kp.forEach(([t, v, bg, tc, vc, c0, c1]) => {
        if (c1 > c0) { ws.mergeCells(6, c0, 6, c1); ws.mergeCells(7, c0, 7, c1); }
        const h = ws.getCell(6, c0), n = ws.getCell(7, c0);
        h.value = t; h.font = font({ size: 9, bold: true, color: { argb: X(tc) } }); h.alignment = { indent: 1, vertical: 'bottom' };
        n.value = v; n.numFmt = t === '차액' ? '+#,##0"원";-#,##0"원";0"원"' : '#,##0"원"'; n.font = font({ size: 16, bold: true, color: { argb: X(vc) } }); n.alignment = { indent: 1, vertical: 'middle' };
        for (let j = c0; j <= c1; j++) { ws.getCell(6, j).fill = fill(bg); ws.getCell(7, j).fill = fill(bg); }
      });
      ws.getRow(8).height = 12;
      const hr = 9; ['주요보장', '지금', '바꾼 뒤', '변화'].forEach((t, i) => { const c = ws.getCell(hr, 2 + i); c.value = t; c.font = font({ size: 9.5, bold: true, color: { argb: i === 2 ? 'FFFFFFFF' : X(U.sub) } }); c.fill = fill(i === 2 ? U.navy : '#eef1f6'); c.alignment = { horizontal: i ? 'center' : 'left', vertical: 'middle', indent: i ? 0 : 1 }; });
      ws.getRow(hr).height = 24;
      r.cmp.forEach((x, i) => {
        const row = hr + 1 + i, ch = x.before !== x.after; ws.getRow(row).height = Math.max(24, 15 * Math.ceil(Math.max(String(x.before).length, String(x.after).length) / 16));
        const lab = ws.getCell(row, 2); lab.value = x.item.label.length > 9 ? (x.item.short || x.item.label) : x.item.label; lab.font = font({ bold: true }); lab.border = { left: { style: 'thick', color: { argb: X(gcol(x.item)) } }, bottom: hair }; lab.alignment = { indent: 1, vertical: 'middle' };
        const bc = ws.getCell(row, 3); bc.value = x.before || '-'; bc.font = font({ color: { argb: X(U.sub) } });
        const ac = ws.getCell(row, 4); ac.value = x.after || '-'; ac.font = font({ bold: true, color: { argb: X(ch ? U.blue : U.navy) } }); ac.fill = fill(U.tint);
        const t = x.diff || (x.dir > 0 ? '보강' : x.dir < 0 ? '줄어듦' : x.dup ? '중복 확인' : '');
        const dc = ws.getCell(row, 5); dc.value = t || '-'; dc.font = font({ bold: !!t, color: { argb: X(x.dir > 0 ? U.up : x.dir < 0 ? U.dn : t ? U.warn : U.faint) } });
        [bc, ac, dc].forEach(c => { c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = { bottom: hair }; });
      });
      const pr = hr + 1 + r.cmp.length; ws.getRow(pr).height = 26;
      [['월 보험료'], [r.before.premTotal], [r.after.premTotal], [pd]].forEach(([v], i) => { const c = ws.getCell(pr, 2 + i); c.value = v; c.font = font({ bold: true, size: 11, color: { argb: X(i === 3 ? (pd > 0 ? U.dn : pd < 0 ? U.up : U.ink) : U.ink) } }); c.border = { top: { style: 'medium', color: { argb: X(U.navy) } } }; c.alignment = { horizontal: i ? 'center' : 'left', vertical: 'middle', indent: i ? 0 : 1 }; if (i) c.numFmt = i === 3 ? '+#,##0"원";-#,##0"원";0"원"' : '#,##0"원"'; if (i === 2) c.fill = fill(U.tint); });
      foot(ws, pr + 2, 5, '금액은 만원 단위예요. 일반사망·일반수술·일반입원은 생명보험 계약만 넣었어요. 실제 보상은 약관과 가입 조건에 따라 달라요.');
    }
    // ── 2·3. 보장분석표 (지금 / 바꾼 뒤) ──
    for (const [nm, title, t, mark] of [['지금', '보장분석 · 지금', r.before, false], ['바꾼 뒤', '보장분석 · 바꾼 뒤', r.after, true]]) {
      const n = t.cols.length, last = 3 + n, ws = wb.addWorksheet(nm);
      setup(ws, last + 1, [2, 20, ...t.cols.map(() => 15), 22, 2]);
      banner(ws, title, `계약 ${n}건 · 월 ${won(t.premTotal)}원`, last);
      ws.getRow(5).height = 10;
      const hr = 6; ws.getRow(hr).height = 42;
      const h0 = ws.getCell(hr, 2); h0.value = '주요보장'; h0.font = font({ size: 9.5, bold: true, color: { argb: X(U.sub) } }); h0.fill = fill('#eef1f6'); h0.alignment = { indent: 1, vertical: 'middle' };
      t.cols.forEach((c, j) => { const cell = ws.getCell(hr, 3 + j), isNew = c.side === 'new';
        cell.value = { richText: [{ text: (c.ins || '') + '\n', font: font({ size: 9.5, bold: true, color: { argb: isNew ? 'FFFFFFFF' : X(U.ink) } }) }, { text: (c.product || '') + (mark ? (isNew ? ' · 신규' : ' · 유지') : ''), font: font({ size: 8.5, color: { argb: isNew ? 'FFDCE6F8' : X(U.sub) } }) }] };
        cell.fill = fill(isNew ? U.blue : '#eef1f6'); cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
      const ht = ws.getCell(hr, last); ht.value = '합계'; ht.font = font({ bold: true, size: 10.5, color: { argb: 'FFFFFFFF' } }); ht.fill = fill(U.navy); ht.alignment = { horizontal: 'center', vertical: 'middle' };
      t.rows.forEach((x, i) => {
        const row = hr + 1 + i, zebra = i % 2 ? '#fafbfd' : '#ffffff'; ws.getRow(row).height = 24;
        const lab = ws.getCell(row, 2); lab.value = x.item.label.length > 9 ? (x.item.short || x.item.label) : x.item.label; lab.font = font({ bold: true }); lab.border = { left: { style: 'thick', color: { argb: X(gcol(x.item)) } }, bottom: hair }; lab.alignment = { indent: 1, vertical: 'middle' }; lab.fill = fill(zebra);
        ws.getRow(row).height = Math.max(24, 14 * Math.max(...x.cells.map(v => Math.ceil(String(v || '').length / 9)), Math.ceil(String(x.total.text || '').length / 12)) + 8);
        x.cells.forEach((v, j) => { const c = ws.getCell(row, 3 + j); c.value = v === null ? '해당없음' : (v || '-');
          c.font = v === null ? font({ size: 8, color: { argb: X(U.faint) } }) : font({ bold: !!v, color: { argb: X(v ? U.ink : U.faint) } });
          c.fill = fill(v === null ? '#f1f3f7' : zebra); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = { bottom: hair }; });
        const tc = ws.getCell(row, last); tc.value = x.total.text || '-'; tc.font = font({ bold: true, color: { argb: X(U.navy) } }); tc.fill = fill(U.tint); tc.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; tc.border = { bottom: hair };
      });
      const p = hr + 1 + t.rows.length;
      ws.getRow(p).height = 26;
      const pl = ws.getCell(p, 2); pl.value = '월 보험료'; pl.font = font({ bold: true, size: 10.5 }); pl.alignment = { indent: 1, vertical: 'middle' };
      t.cols.forEach((c, j) => { const cell = ws.getCell(p, 3 + j); cell.value = c.paidUp ? '납입 끝남' : (BOJANG.premOf(c) || '-'); cell.numFmt = '#,##0'; cell.font = font({ bold: true }); cell.alignment = { horizontal: 'center', vertical: 'middle' }; });
      const pt = ws.getCell(p, last); pt.value = t.premTotal; pt.numFmt = '#,##0"원"'; pt.font = font({ bold: true, size: 12, color: { argb: 'FFFFFFFF' } }); pt.fill = fill(U.navy); pt.alignment = { horizontal: 'center', vertical: 'middle' };
      for (let j = 2; j <= last; j++) ws.getCell(p, j).border = { top: { style: 'medium', color: { argb: X(U.navy) } } };
      const tl = ws.getCell(p + 1, 2); tl.value = '납입기간'; tl.font = font({ color: { argb: X(U.sub) } }); tl.alignment = { indent: 1 };
      t.cols.forEach((c, j) => { const cell = ws.getCell(p + 1, 3 + j); cell.value = c.term || ''; cell.font = font({ size: 9, color: { argb: X(U.sub) } }); cell.alignment = { horizontal: 'center' }; });
      const nl = ws.getCell(p + 2, 2); nl.value = '비고'; nl.font = font({ color: { argb: X(U.sub) } }); nl.alignment = { indent: 1, vertical: 'top' };
      let mx = 1; t.cols.forEach((c, j) => { const cell = ws.getCell(p + 2, 3 + j); cell.value = c.note || ''; cell.font = font({ size: 8.5, color: { argb: X(U.sub) } }); cell.alignment = { horizontal: 'center', vertical: 'top', wrapText: true }; mx = Math.max(mx, Math.ceil(String(c.note || '').length / 9)); });
      ws.getRow(p + 2).height = Math.min(150, 13 * mx + 10); ws.getRow(p + 1).height = 20;
      ws.views = [{ showGridLines: false, state: 'frozen', xSplit: 2, ySplit: hr }];
      foot(ws, p + 4, last, '해당없음 = 손해보험 계약에는 생보 전용 보장(일반사망·일반수술·일반입원)을 넣지 않아요. 금액은 만원 단위, 보험료는 원이에요.');
    }
    const buf = await wb.xlsx.writeBuffer();
    await bjDeliver(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `보장분석_${cu.name}_${iso(new Date())}.xlsx`);
  } catch (e) { toast('엑셀 만들기 실패: ' + e.message); }
  b.disabled = false; b.textContent = label;
}

/* 보험금 청구 접수 관리 */
function faxOf(ins){ const m = S.claimFax || {}; if (!ins) return ''; if (m[ins]) return m[ins].fax; const k = Object.keys(m).find(n => n.replace(/\s/g, '').includes(ins.replace(/\s/g, '')) || ins.replace(/\s/g, '').includes(n.replace(/\s/g, ''))); return k ? m[k].fax : ''; }
function claimInfoOf(ins){ const m = S.claimFax || {}; if (!ins) return null; if (m[ins]) return m[ins]; const n0 = ins.replace(/\s/g, ''); const k = Object.keys(m).find(n => n.replace(/\s/g, '').includes(n0) || n0.includes(n.replace(/\s/g, ''))); return k ? m[k] : null; }
/* 생보사 가상팩스: ARS 자동 걸기 — 메뉴 번호까지 자동으로 누르고, 주민번호는 FC가 직접 누름(앱에 안 남음) */
function arsTel(phone, menu){ const d = String(phone || '').replace(/[^\d]/g, ''); const m = String(menu || '').replace(/[^0-9*#,]/g, '').replace(/^,+|,+$/g, ''); return 'tel:' + d + (m ? ',' + m.replace(/#/g, '%23') : ''); }
function vfaxHtml(name){
  const info = (window.INSURERS || []).find(x => x[1] === name) || null; const row = claimInfoOf(name) || {};
  const phone = row.call_center || (info && info[3]) || '';
  const canEdit = S.me.is_owner || S.me.grade === 'BM' || S.me.can_sync;
  const menu = row.ars_menu || '';
  return `<div class="exp-note" style="margin-top:8px">
    <b>생보사는 청구할 때마다 고객 전용 가상팩스번호</b>를 받아서 보내요.
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0">
      ${phone ? `<a class="btn small" href="${arsTel(phone, menu)}">${ic('phone', 14)} ARS 걸기 ${esc(phone)}${menu ? ` → ${esc(menu.replace(/,/g, ' '))}` : ''}</a>` : '<span class="muted">ARS 번호가 없어요</span>'}
      ${canEdit ? '<button class="btn small ghost" id="arsEdit">메뉴 순서 고치기</button>' : ''}
    </div>
    <div style="font-size:12px;line-height:1.55">${menu ? '메뉴 번호는 자동으로 눌러져요. ' : '아직 메뉴 순서가 등록 안 됐어요 — 안내를 들으며 직접 눌러 주세요. '}<b>주민번호 같은 본인확인은 직접</b> 눌러 주세요.${row.ars_note ? `<br>메모: ${esc(row.ars_note)}` : ''}${row.ars_by ? `<br><span class="muted">${esc(row.ars_by)} · ${esc(String(row.ars_at || '').slice(0, 10))} 수정</span>` : ''}</div>
    <div id="arsForm"></div>
    <div style="margin-top:8px"><label>발급받은 팩스번호 (이번 청구에만 써요)</label><input id="pf_vfax" inputmode="tel" placeholder="예: 0505-123-4567" autocomplete="off" /></div>
    <div class="muted" style="font-size:12px;margin-top:4px">청구서 PDF를 만들면 나오는 공유 창에서 <b>모바일팩스 앱</b>을 골라 이 번호로 보내면 돼요. FAX 표지에도 이 번호가 들어가요.</div>
  </div>`;
}
function bindVfax(name, redraw){
  const b = $('arsEdit'); if (!b) return;
  b.onclick = () => {
    const row = claimInfoOf(name) || {};
    $('arsForm').innerHTML = `<div class="grid2" style="margin-top:6px">
      <div><label>메뉴 순서 (쉼표 = 2초 쉬기)</label><input id="arsMenu" value="${esc(row.ars_menu || '')}" placeholder="예: 2,3,1" inputmode="tel" /></div>
      <div><label>ARS 번호</label><input id="arsPhone" value="${esc(row.call_center || ((window.INSURERS || []).find(x => x[1] === name) || [])[3] || '')}" inputmode="tel" /></div></div>
      <label>메모 (예: 주민번호 앞6자리+# 입력 → 2번 → 문자로 번호 옴)</label><input id="arsNote" value="${esc(row.ars_note || '')}" />
      <div class="muted" style="font-size:12px;margin-top:4px">주민번호·비밀번호는 적지 마세요. 메뉴 번호만 적어요.</div>
      <button class="btn small" id="arsSave" style="margin-top:6px">지점 전체에 저장</button>`;
    $('arsSave').onclick = async () => {
      const menu = $('arsMenu').value.replace(/[^0-9*#,]/g, ''), note = $('arsNote').value.trim(), phone = $('arsPhone').value.trim();
      if (/\d{6}\s*-?\s*\d{7}/.test(note)) return toast('주민번호처럼 보이는 숫자는 저장할 수 없어요');
      const rec = { insurer: (claimInfoOf(name) || {}).insurer || name, needs_personal_fax: true, call_center: phone || null, ars_menu: menu || null, ars_note: note || null, ars_by: S.me.name, ars_at: new Date().toISOString() };
      const { error } = await sb.from('insurer_claim_info').upsert(rec, { onConflict: 'insurer' });
      if (error) return toast('저장 실패: ' + error.message);
      S.claimFax = S.claimFax || {}; S.claimFax[rec.insurer] = { ...(S.claimFax[rec.insurer] || {}), ...rec };
      toast('저장했어요 — 지점 모두에게 적용돼요'); redraw();
    };
  };
}
const CLAIM_TYPES = ['실손(통원)', '실손(입원)', '실손(약제)', '진단', '수술', '입원일당', '골절·상해', '기타'];
const CLAIM_ROUTES = [['mobile_fax', '모바일팩스'], ['fax', '팩스'], ['app', '보험사 앱·웹'], ['silson24', '실손24'], ['mail', '우편·등기'], ['visit', '방문']];
const CLAIM_STATUS = ['작성', '발송', '접수', '보완요청', '지급', '부지급', '취소'];
function claimDocs(types){
  const d = ['보험금 청구서(보험사 양식)', '개인(신용)정보 동의서', '신분증 사본', '수익자 통장 사본'];
  const t = types || [];
  if (t.some(x => x.startsWith('실손'))) d.push('진료비 계산서·영수증', '진료비 세부내역서(비급여 있을 때)');
  if (t.includes('실손(통원)')) d.push('처방전 또는 진료확인서(질병코드 포함)');
  if (t.includes('실손(약제)')) d.push('약제비 영수증');
  if (t.includes('실손(입원)') || t.includes('입원일당')) d.push('입퇴원확인서');
  if (t.includes('진단')) d.push('진단서(질병코드 포함)', '조직검사결과지(암 등)');
  if (t.includes('수술')) d.push('수술확인서(수술명·코드)');
  if (t.includes('골절·상해')) d.push('진단서', '사고경위서', '영상판독지(골절)');
  return [...new Set(d)];
}
async function renderClaims(){
  const box = $('claimBox'); if (!box) return;
  if (!S.claimFax){ const fx = await sb.from('insurer_claim_info').select('insurer,fax,notes,needs_personal_fax,call_center,ars_menu,ars_note,ars_by,ars_at'); S.claimFax = Object.fromEntries((fx.data || []).map(x => [x.insurer, x])); }
  claimForm();
}
/* 보험금 청구서 만들기 — 입력값은 이 화면에서만 쓰고 어디에도 저장하지 않음 (PDF로 내려받기만) */
function claimForm(pre){
  const box = $('claimBox');
  const ins = [...new Set([...Object.keys(window.CLAIM_FORMS || {}), ...(window.INSURERS || []).map(x => x[1]), ...Object.keys(S.claimFax || {})])];
  const f = (k, l, ph = '', extra = '') => `<div><label>${l}</label><input id="pf_${k}" placeholder="${ph}" autocomplete="off" ${extra} /></div>`;
  const num = 'inputmode="numeric"';
  box.innerHTML = `<div class="card"><div class="card-h"><h2>보험금 청구서 만들기</h2><span class="sub">저장 안 함 · PDF로만</span></div>
    <div class="foot" style="margin-top:0">입력한 이름·주민번호·계좌는 <b>서버에 저장되지 않고</b>, PDF를 만들고 나면 화면에서도 지워져요.</div>
    <div class="grid2">
      <div><label>보험사</label><input id="clIns" list="insList" placeholder="예: 메리츠화재" autocomplete="off" /><datalist id="insList">${ins.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
      <div><label>진료·사고일</label><input id="clDate" type="date" /></div>
    </div>
    <div id="clFaxInfo" class="sub" style="margin-top:6px"></div>
    <label>청구 유형 (여러 개 선택)</label><div class="chips" style="margin-top:0">${CLAIM_TYPES.map(t => `<button class="chip" data-ct="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    <h3>계약자</h3>
    <div class="grid2">${f('contractor', '계약자 성함')}${f('phone', '휴대폰', '010-', 'inputmode="tel"')}${f('crrn1', '주민번호 앞 6자리', '', num + ' maxlength="6"')}${f('crrn2', '주민번호 뒤 7자리', '', num + ' maxlength="7"')}</div>
    <h3 style="display:flex;justify-content:space-between;align-items:center">피보험자 <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="clSame" style="width:auto" checked /> 계약자와 같음</label></h3>
    <div class="grid2" id="clInsured">${f('insured', '피보험자 성함')}${f('job', '하시는 일(직업)')}${f('rrn1', '주민번호 앞 6자리', '', num + ' maxlength="6"')}${f('rrn2', '주민번호 뒤 7자리', '', num + ' maxlength="7"')}</div>
    <div id="clJobOnly" class="grid2">${f('job2', '피보험자 직업')}</div>
    <h3>수익자 (보험금 받을 분) 계좌</h3>
    <div class="grid2">${f('payee', '받을 분 성함', '비우면 피보험자')}${f('relation', '피보험자와의 관계', '본인')}</div>
    <label style="display:flex;gap:8px;align-items:center;font-weight:600;margin-top:10px"><input type="checkbox" id="clAuto" style="width:auto" /> 보험료 자동이체 계좌로 받기 <span class="sub" style="font-weight:400">(계좌 안 적어도 돼요)</span></label>
    <div id="clAutoNote" class="sub" style="margin-top:2px"></div>
    <div class="grid2" id="clAcct">${f('bank', '은행')}${f('account', '계좌번호', '', num)}${f('holder', '예금주', '비우면 받을 분')}</div>
    <div class="sub" style="margin-top:8px">✓ 청구서 뒤 <b>[필수] 개인정보 동의서</b>는 '동의함'에 체크되고, 서명란에 성함과 날짜가 들어가요. [선택] 동의는 비워 둬요.</div>
    <h3>사고·진료 내용 (선택)</h3>
    <div class="grid2">${f('hospital', '병원명(진료과)')}${f('diagnosis', '진단명')}${f('place', '사고장소')}${f('story', '사고(내원) 경위')}</div>
    <div id="clForm"></div>
    <details style="margin-top:12px"><summary class="muted">구비서류 체크 · FAX 표지</summary><div id="clDocs" style="margin-top:6px"></div>
      <button class="btn ghost block" id="clFax">FAX 표지 만들기 (PDF로 저장)</button></details>
    <button class="btn ghost block" id="clClear">전부 지우기</button></div>`;
  let types = []; const docs = {};
  const drawDocs = () => { $('clDocs').innerHTML = claimDocs(types).map(d => `<label style="display:flex;gap:8px;align-items:center;font-weight:500;margin:4px 0"><input type="checkbox" style="width:auto" data-doc="${esc(d)}" ${docs[d] ? 'checked' : ''}/> ${esc(d)}</label>`).join('') || '<div class="sub">청구 유형을 고르면 필요한 서류가 나와요.</div>';
    $('clDocs').querySelectorAll('[data-doc]').forEach(i => i.onchange = () => { docs[i.dataset.doc] = i.checked; }); };
  const same = () => $('clSame').checked;
  const drawSame = () => { $('clInsured').classList.toggle('hidden', same()); $('clJobOnly').classList.toggle('hidden', !same()); };
  const drawIns = () => { const name = $('clIns').value.trim(); const fx = faxOf(name); const t = formFor(name);
    const life = ((window.INSURERS || []).find(x => x[1] === name) || [])[0] === 'life' || (claimInfoOf(name) || {}).needs_personal_fax;
    const keep = ($('pf_vfax') || {}).value || '';
    $('clFaxInfo').innerHTML = name ? (fx ? `청구 FAX <b>${esc(fx)}</b>` : life ? vfaxHtml(name) : '등록된 청구 FAX가 없어요 — 보험사 앱·웹 접수를 이용하세요') : '';
    if (name && !fx && life){ if ($('pf_vfax')) $('pf_vfax').value = keep; bindVfax(name, drawIns); }
    $('clForm').innerHTML = t ? `<button class="btn block" id="pfSign">고객 서명 받고 청구서 만들기</button>
      <div class="muted" style="font-size:12px;margin:6px 2px 0">폰을 고객에게 건네면 고객이 내용을 확인하고 필수 동의에 체크한 뒤 손가락으로 서명해요. 서명은 ${esc(t.name)} 청구서와 동의서 서명란에 바로 들어가요.</div>
      <button class="btn ghost block" id="pfGo" style="margin-top:8px">서명 없이 PDF 만들기 (종이에 서명)</button>`
      : name ? '<div class="foot">이 보험사는 아직 공식 청구서 양식이 없어요. 양식 PDF를 받으면 추가할게요. (FAX 표지는 만들 수 있어요)</div>' : '';
    if (t){ $('pfGo').onclick = () => go(t); $('pfSign').onclick = () => { const v = collect(); if (!v.insured) return toast('피보험자(또는 계약자) 성함을 넣어 주세요'); if (!types.length) return toast('청구 유형을 골라 주세요');
      clSignOpen({ t, v, r: rOf(v), d: $('clDate').value || '', onEnd: (made) => { if (made) wipe(); } }); }; }
    drawAuto(); };
  const autoOk = () => { const t = formFor($('clIns').value.trim()); return !!(t && (window.CLAIM_AUTO || {})[t.name]); };
  const drawAuto = () => { const on = $('clAuto').checked, name = $('clIns').value.trim(), ok = autoOk();
    $('clAcct').classList.toggle('hidden', on && ok);
    $('clAutoNote').innerHTML = !on ? '' : !name ? '보험사를 고르면 가능한지 알려 드려요'
      : ok ? '청구서의 <b>자동이체 계좌 요청</b> 칸에 체크돼요. 받을 분(수익자) 본인 명의 자동이체 계좌일 때만 돼요.'
      : '<b style="color:var(--bad)">이 보험사 청구서엔 자동이체 계좌 칸이 없어요</b> — 아래에 계좌를 적어 주세요'; };
  const val = (k) => ($('pf_' + k) || {}).value?.trim() || '';
  const collect = () => {
    const v = { contractor: val('contractor'), phone: val('phone'), crrn1: val('crrn1'), crrn2: val('crrn2'), bank: val('bank'), account: val('account'),
      hospital: val('hospital'), diagnosis: val('diagnosis'), place: val('place'), story: val('story') };
    if (same()){ v.insured = v.contractor; v.rrn1 = v.crrn1; v.rrn2 = v.crrn2; v.job = val('job2'); }
    else { v.insured = val('insured'); v.rrn1 = val('rrn1'); v.rrn2 = val('rrn2'); v.job = val('job'); }
    v.payee = val('payee') || v.insured; v.relation = val('relation') || (v.payee === v.insured ? '본인' : ''); v.holder = val('holder') || v.payee;
    v.auto = $('clAuto').checked && autoOk(); if (v.auto){ v.bank = ''; v.account = ''; v.holder = ''; }
    return v; };
  const rOf = (v) => ({ insurer: $('clIns').value.trim(), claimant_name: v.insured, claim_types: types, treat_date: $('clDate').value || null, docs, vfax: val('vfax') });
  const wipe = () => box.querySelectorAll('#pf_crrn1,#pf_crrn2,#pf_rrn1,#pf_rrn2,#pf_account').forEach(i => i.value = '');
  const go = async (t) => {
    const v = collect(); if (!v.insured) return toast('피보험자(또는 계약자) 성함을 넣어 주세요');
    const b = $('pfGo'); b.disabled = true; b.textContent = '만드는 중… (처음엔 글꼴 받느라 몇 초 걸려요)';
    try { const how = await buildClaimPdf(t, rOf(v), v, $('clDate').value || '');
      toast(how === 'button' ? 'PDF 준비 완료 — 아래 "저장·공유"를 눌러 주세요' : how === 'cancel' ? '공유를 취소했어요 — 다시 누르면 새로 만들어요' : 'PDF를 만들었어요 — 주민번호·계좌는 화면에서 지웠어요'); }
    catch (e) { toast('PDF 만들기 실패: ' + e.message); }
    b.disabled = false; b.textContent = `${t.name} 공식 청구서 PDF 만들기`; wipe();
  };
  $('clIns').oninput = drawIns; $('clSame').onchange = drawSame; $('clAuto').onchange = drawAuto; drawSame(); drawIns(); drawDocs();
  box.querySelectorAll('[data-ct]').forEach(b => b.onclick = () => { const t = b.dataset.ct; types = types.includes(t) ? types.filter(x => x !== t) : [...types, t]; b.classList.toggle('done'); drawDocs(); });
  if (pre){   // 예상 보험금에서 넘어옴: 보험사·진료일·청구 유형·병원만 채움 (고객 신원 정보는 넘기지 않음)
    if (pre.insurer) $('clIns').value = pre.insurer; if (pre.date) $('clDate').value = pre.date; if (pre.hospital && $('pf_hospital')) $('pf_hospital').value = pre.hospital;
    box.querySelectorAll('[data-ct]').forEach(b => { if ((pre.types || []).includes(b.dataset.ct)) b.click(); }); drawIns();
    const c = box.querySelector('.card'); if (c) scrollTo({ top: c.getBoundingClientRect().top + scrollY - 10, behavior: 'smooth' }); toast('예상 보험금 내용으로 보험사·진료일·청구 유형을 채웠어요');
  }
  $('clFax').onclick = () => faxCover(rOf(collect()));
  $('clClear').onclick = () => claimForm();
}
/* ---------------- 병원서류로 예상 보험금 ----------------
   · 고객이 보낸 병원서류(영수증·세부내역서·진단서 등)를 올리면 AI가 진료비·질병코드만 읽고(daily-notify claim_read), 계산은 이 폰에서
   · 이 폰에 보장분석이 있는 고객이면 실손 + 정액 담보(암·뇌·심·수술·입원)까지, 없으면 실손 세대만 골라 실손 계산기로
   · 서류·읽은 값·결과는 어디에도 저장하지 않음 (화면을 닫으면 지워짐). 예상일 뿐, 실제 지급은 보험사 심사 */
function renderEstBox(){
  const box = $('estBox'); if (!box) return;
  box.innerHTML = `<div class="card"><div class="card-h"><h2>병원서류로 예상 보험금</h2><span class="sub">저장 안 함</span></div>
    <div class="muted" style="font-size:12.5px;line-height:1.6">고객이 보낸 영수증·진단서 사진을 올리면 진료비와 질병코드를 읽어서, 실손과 보장분석에 있는 담보로 받을 수 있는 금액을 미리 계산해요. 보장분석이 없으면 실손 세대만 골라 계산해요.</div>
    <button class="btn block" id="estOpen" style="margin-top:10px">병원서류 올리기</button></div>`;
  $('estOpen').onclick = () => estOpen();
}
function estOpen(cuId){
  S.est = { cu: cuId || null, gen: '4세대', start: '', bills: [], ctx: { codes: [], surgery: false, surgeryName: '', inDays: 0, targeted: false, firstDx: true }, docs: [], busy: '', err: '' };
  let d = $('estSheet'); if (!d){ d = document.createElement('div'); d.id = 'estSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
  estDraw();
}
function estClose(){ S.est = null; $('estSheet')?.remove(); document.body.style.overflow = ''; }
const estCus = () => { const today = iso(new Date()); return bjLoad().list.filter(c => (c.contracts || []).some(k => k.side === 'old')).map(c => ({ ...c, live: !!(c.mzUntil && c.mzUntil >= today) })); };
const estCu = () => S.est && S.est.cu ? estCus().find(c => c.id === S.est.cu) || null : null;
function estDraw(){
  const d = $('estSheet'), E = S.est; if (!d || !E) return;
  const CE = window.CLAIMEST, cus = estCus(), cu = estCu();
  const olds = cu ? cu.contracts.filter(k => k.side === 'old') : [];
  const sil = cu ? CE.fixedPays({}, olds, BOJANG).silbi : [];
  const gens = cu ? sil.map(s => s.gen) : [E.gen];
  const g3 = gens.some(g => g === '3세대'), g5 = gens.some(g => g === '5세대');
  const opt = (L, v) => L.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
  const bill = (b, i) => `<div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px">
      <div class="grid2" style="gap:6px"><div><label style="margin-top:0">구분</label><select data-eb="${i}" data-k="kind">${opt(CE.KINDS, b.kind)}</select></div>
        <div><label style="margin-top:0">병원 종류</label><select data-eb="${i}" data-k="place">${opt(CE.PLACES, b.place || 'clinic')}</select></div>
        <div><label>진료일</label><input type="date" data-eb="${i}" data-k="date" value="${esc(b.date || '')}" /></div>
        <div><label>급여 본인부담 (원)</label><input inputmode="numeric" data-eb="${i}" data-k="cov" value="${b.cov ? won(b.cov) : ''}" placeholder="0" /></div>
        <div><label>비급여 (원)</label><input inputmode="numeric" data-eb="${i}" data-k="non" value="${b.non ? won(b.non) : ''}" placeholder="0" /></div>
        ${g3 ? `<div><label>그중 도수·주사·MRI</label><input inputmode="numeric" data-eb="${i}" data-k="special" value="${b.special ? won(b.special) : ''}" placeholder="0" /></div>` : ''}</div>
      <div class="row-b" style="margin-top:8px"><span class="muted" style="font-size:12px">${esc(b.from || '직접 입력')}</span>
        <span style="display:flex;gap:10px;align-items:center">${g5 ? `<label style="margin:0;display:flex;gap:5px;align-items:center;font-weight:500;font-size:12.5px"><input type="checkbox" style="width:auto" data-eb="${i}" data-k="severe" ${b.severe ? 'checked' : ''}/> 중증(산정특례)</label>` : ''}<button class="btn small ghost" data-ebx="${i}">빼기</button></span></div></div>`;
  const C = E.ctx;
  d.innerHTML = `<div class="mzc-top"><button class="mzc-back" id="estX" data-close>이전</button><b>예상 보험금</b></div>
    <div class="mzc-body">
      <div class="muted" style="font-size:12px;margin:0 2px 10px;line-height:1.6">서류 사진은 글자 읽기에만 한 번 쓰고 <b style="color:var(--text)">어디에도 저장하지 않아요</b>. 이 화면을 닫으면 읽은 내용과 계산 결과도 지워져요.</div>
      <div class="card"><b style="font-size:14px">1. 누구 서류인가요</b>
        <select id="estCu" style="margin-top:8px"><option value="">보장분석 없이 실손만 계산</option>${cus.map(c => `<option value="${esc(c.id)}" ${c.id === E.cu ? 'selected' : ''}>${esc(c.name)} · 보장분석 ${c.contracts.filter(k => k.side === 'old').length}건${c.live ? '' : ' (동의 끝남)'}</option>`).join('')}</select>
        ${cu ? `<div class="muted" style="font-size:12px;margin-top:6px">${sil.length ? '실손: ' + sil.map(s => `${esc(s.ins)} ${esc(s.gen || '세대 모름')}`).join(', ') : '<b style="color:var(--bad)">보장분석에 실손이 없어요</b>'} · 이 폰에 저장된 보장분석으로 계산해요</div>`
          : `<label>실손 세대</label><div class="seg" style="margin-top:0">${CE.GENS.map(g => `<button data-egen="${g}" class="${E.gen === g ? 'on' : ''}">${g.replace('세대', '')}세대</button>`).join('')}</div>
            <div style="display:flex;gap:8px;align-items:end"><div style="flex:1"><label>실손 가입일 (모르면 비워 두세요)</label><input type="date" id="estStart" value="${esc(E.start)}" /></div></div>
            <div class="muted" style="font-size:11.5px;margin-top:4px">가입일을 넣으면 세대를 자동으로 골라요. ${esc((CE.ruleFor(E.gen, E.start) || {}).label || '')}</div>`}
      </div>
      <div class="card"><b style="font-size:14px">2. 병원서류 올리기</b>
        <div class="muted" style="font-size:12px;margin-top:4px">진료비 영수증, 세부내역서, 약제비 영수증, 진단서·수술확인서를 같이 올리면 더 정확해요. 사진·PDF 여러 장 돼요.</div>
        <input type="file" id="estFile" accept="image/*,application/pdf" multiple style="display:none" />
        <button class="btn block" id="estPick" style="margin-top:10px"${E.busy ? ' disabled' : ''}>${E.busy ? esc(E.busy) : '사진 찍기 · 파일 고르기'}</button>
        ${E.err ? `<div style="color:var(--bad);font-size:12.5px;font-weight:600;margin-top:8px">${esc(E.err)}</div>` : ''}
        ${E.docs.length ? `<div style="margin-top:10px">${E.docs.map(x => `<div class="row-b" style="padding:7px 0;border-top:1px solid var(--line2);font-size:13px"><span><b>${esc(CE.DOC_L[x.type] || '서류')}</b> <span class="muted">${esc(x.hospital || '')}</span></span><span class="muted" style="font-size:12px">${esc((x.date || '').slice(5).replace('-', '.'))}</span></div>${x.note ? `<div class="muted" style="font-size:11.5px;margin:-2px 0 4px">확인: ${esc(x.note)}</div>` : ''}`).join('')}</div>` : ''}
      </div>
      <div class="card"><div class="row-b"><b style="font-size:14px">3. 진료비 확인</b><button class="btn small ghost" id="estAdd">직접 추가</button></div>
        <div class="muted" style="font-size:12px;margin:4px 0 8px">읽은 숫자가 영수증과 맞는지 한 번 봐 주세요. 급여 본인부담 = 본인부담금 + 전액본인부담 (공단부담금은 빼요).</div>
        ${E.bills.map(bill).join('') || '<div class="muted" style="font-size:12.5px">서류를 올리거나 직접 추가해 주세요.</div>'}</div>
      <div class="card"><b style="font-size:14px">4. 진단 · 수술</b>
        <div class="grid2" style="gap:6px"><div><label>질병코드 (쉼표로)</label><input id="estCodes" value="${esc(C.codes.join(', '))}" placeholder="예: C50.9, K35.8" autocomplete="off" /></div>
          <div><label>입원 일수</label><input id="estDays" inputmode="numeric" value="${C.inDays || ''}" placeholder="0" /></div></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:13px">
          <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="estSurg" style="width:auto" ${C.surgery ? 'checked' : ''}/> 수술 받음</label>
          <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="estFirst" style="width:auto" ${C.firstDx ? 'checked' : ''}/> 처음 진단</label>
          <label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="estTgt" style="width:auto" ${C.targeted ? 'checked' : ''}/> 표적항암</label></div>
        <div id="estSurgN" class="${C.surgery ? '' : 'hidden'}"><label>수술명</label><input id="estSurgName" value="${esc(C.surgeryName)}" autocomplete="off" /></div></div>
      <div id="estOut"></div>
      <div class="mzc-copy">© 2026 서정원. All rights reserved.</div></div>`;
  $('estX').onclick = estClose;
  $('estCu').onchange = (e) => { E.cu = e.target.value || null; estDraw(); };
  d.querySelectorAll('[data-egen]').forEach(b => b.onclick = () => { E.gen = b.dataset.egen; E.start = ''; estDraw(); });
  const st = $('estStart'); if (st) st.onchange = () => { E.start = st.value; const g = CE.genOf(st.value); if (g) E.gen = g; estDraw(); };
  $('estPick').onclick = () => $('estFile').click();
  $('estFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) estRead(fs); };
  $('estAdd').onclick = () => { E.bills.push({ kind: 'out', place: 'clinic', date: '', cov: 0, non: 0, special: 0, severe: false, from: '직접 입력' }); estDraw(); };
  d.querySelectorAll('[data-ebx]').forEach(b => b.onclick = () => { E.bills.splice(+b.dataset.ebx, 1); estDraw(); });
  d.querySelectorAll('[data-eb]').forEach(el => { const i = +el.dataset.eb, k = el.dataset.k;
    const set = () => { const b = E.bills[i]; if (!b) return;
      if (el.type === 'checkbox') b[k] = el.checked; else if (['cov', 'non', 'special'].includes(k)) b[k] = Number(el.value.replace(/[^\d]/g, '')) || 0; else b[k] = el.value;
      if (k === 'kind' && el.value === 'rx'){ b.place = 'pharmacy'; return estDraw(); } estCalc(); };
    el.oninput = set; el.onchange = set;
    if (['cov', 'non', 'special'].includes(k)) el.onblur = () => { const v = E.bills[i]?.[k]; el.value = v ? won(v) : ''; }; });
  $('estCodes').oninput = (e) => { C.codes = e.target.value.split(/[,\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean); estCalc(); };
  $('estDays').oninput = (e) => { C.inDays = Number(e.target.value.replace(/[^\d]/g, '')) || 0; estCalc(); };
  $('estSurg').onchange = (e) => { C.surgery = e.target.checked; $('estSurgN').classList.toggle('hidden', !C.surgery); estCalc(); };
  $('estFirst').onchange = (e) => { C.firstDx = e.target.checked; estCalc(); };
  $('estTgt').onchange = (e) => { C.targeted = e.target.checked; estCalc(); };
  $('estSurgName').oninput = (e) => { C.surgeryName = e.target.value; };
  estCalc();
}
function estResult(){
  const E = S.est, CE = window.CLAIMEST, cu = estCu();
  const olds = cu ? cu.contracts.filter(k => k.side === 'old') : [];
  const f = cu ? CE.fixedPays(E.ctx, olds, BOJANG) : { items: [], silbi: [], more: [] };
  const sils = cu ? f.silbi.map(s => ({ ...s, r: s.gen ? CE.silson(s.gen, E.bills, s.start) : null })) : [{ ins: '', product: '실손', gen: E.gen, start: E.start, r: CE.silson(E.gen, E.bills, E.start) }];
  const silPay = E.bills.length ? Math.max(0, ...sils.map(s => s.r ? s.r.pay : 0)) : 0;
  const min = silPay + f.items.reduce((t, i) => t + i.min, 0), max = silPay + f.items.reduce((t, i) => t + i.max, 0);
  const claimIns = [...new Set([...sils.filter(s => s.ins && s.r && s.r.pay).map(s => s.ins), ...f.items.map(i => i.ins)].filter(Boolean))];
  return { cu, f, sils, silson: silPay, fixed: f.items, min, max, claimIns };
}
function estCalc(){
  const o = $('estOut'), E = S.est; if (!o || !E) return;
  const R = estResult(), CE = window.CLAIMEST;
  if (!R.claimIns.includes(E.claimIns)) E.claimIns = R.claimIns[0] || '';
  if (!E.bills.length && !R.fixed.length){ o.innerHTML = ''; return; }
  const amt = (a, b) => a === b ? won(a) + '원' : `${won(a)} ~ ${won(b)}원`;
  const silHtml = (s) => !s.r ? `<div class="muted" style="font-size:12.5px">${esc(s.ins)} 실손: 세대를 몰라서 계산하지 못했어요</div>` : `
    <div style="margin-bottom:10px"><div class="row-b"><b style="font-size:13.5px">${esc(s.ins ? s.ins + ' ' : '')}실손 ${esc(s.r.rule.label)}</b><b style="font-variant-numeric:tabular-nums;white-space:nowrap">${won(s.r.pay)}원</b></div>
      ${s.r.lines.map(l => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:5px 0;border-top:1px solid var(--line2)"><div><div>${esc(l.label)}</div><div class="muted" style="font-size:11.5px">낸 돈 ${won(l.base)}원 · ${esc(l.why)}</div></div><span style="white-space:nowrap;font-variant-numeric:tabular-nums">${won(l.pay)}원</span></div>`).join('')}
      <div class="muted" style="font-size:11.5px;margin-top:4px">${esc(s.r.rule.note)}</div></div>`;
  const checks = [...R.f.more];
  if (R.sils.length > 1) checks.unshift('실손이 여러 개면 보험사끼리 나눠서 주고, 합계는 가장 많이 나오는 실손 한 개 금액과 같아요 (중복 보상 안 됨).');
  if (R.cu && !R.f.silbi.length) checks.unshift('보장분석에 실손 계약이 없어서 실손은 계산하지 않았어요.');
  o.innerHTML = `<div class="card" style="border:2px solid var(--accent)">
      <div class="muted" style="font-size:12px">예상 보험금 (예상일 뿐, 실제 지급액은 보험사 심사로 정해져요)</div>
      <div style="font-size:26px;font-weight:800;margin:4px 0 10px;font-variant-numeric:tabular-nums">약 ${amt(R.min, R.max)}</div>
      ${E.bills.length ? `<div style="font-weight:700;font-size:14px;margin:6px 0 8px">실손</div>${R.sils.map(silHtml).join('')}` : ''}
      ${R.fixed.length ? `<div style="font-weight:700;font-size:14px;margin:10px 0 6px">보장분석 정액 담보</div>${R.fixed.map(i => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:6px 0;border-top:1px solid var(--line2)"><div><div><b>${esc(i.label)}</b> <span class="muted">${esc(i.ins)} ${esc(i.product)}</span>${i.check ? ' <span class="tag t-sub">확인 필요</span>' : ''}</div><div class="muted" style="font-size:11.5px">${esc(i.why)}</div></div><span style="white-space:nowrap;font-variant-numeric:tabular-nums">${amt(i.min, i.max)}</span></div>`).join('')}` : ''}
      ${checks.length ? `<div style="background:var(--soft);border-radius:10px;padding:10px 12px;margin-top:10px;font-size:12px;line-height:1.6">${checks.map(c => '· ' + esc(c)).join('<br>')}</div>` : ''}
      <div class="muted" style="font-size:11.5px;margin-top:12px">청구서는 보험사마다 한 장씩이에요. ${R.claimIns.length > 1 ? esc(R.claimIns.join(', ')) + ' 중 청구할 곳을 고르세요. ' : ''}청구서 화면에서 고객 서명까지 바로 받을 수 있어요.</div>
      ${R.claimIns.length > 1 ? `<div class="seg" style="margin-top:8px">${R.claimIns.map(n => `<button data-eins="${esc(n)}" class="${n === E.claimIns ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost" id="estShare" style="flex:1">안내 문구 복사</button><button class="btn" id="estClaim" style="flex:1">청구서 만들기</button></div>
</div>`;
  o.querySelectorAll('[data-eins]').forEach(b => b.onclick = () => { E.claimIns = b.dataset.eins; estCalc(); });
  $('estShare').onclick = () => copyText(CE.shareText(R), '안내 문구를 복사했어요 (병명·이름은 넣지 않았어요)');
  $('estClaim').onclick = () => {
    const types = []; const B = E.bills; const ins = E.claimIns || R.claimIns[0] || '';
    const silHere = !R.cu || R.sils.some(s => s.ins === ins && s.r && s.r.pay), fx = R.fixed.filter(i => !ins || i.ins === ins);
    if (silHere){ if (B.some(b => b.kind === 'in')) types.push('실손(입원)'); if (B.some(b => b.kind === 'out')) types.push('실손(통원)'); if (B.some(b => b.kind === 'rx')) types.push('실손(약제)'); }
    if (fx.some(i => /진단비/.test(i.label))) types.push('진단'); if (fx.some(i => /수술/.test(i.label))) types.push('수술'); if (fx.some(i => /일당/.test(i.label))) types.push('입원일당');
    if (E.ctx.codes.some(c => /^[ST]\d/.test(c))) types.push('골절·상해');
    const pre = { insurer: ins, date: (B.map(b => b.date).filter(Boolean).sort()[0]) || '', types, hospital: (E.docs.find(x => x.hospital) || {}).hospital || '' };
    estClose(); menuGo({ tab: 'tools' }, ['보험금 청구서', null, null, '#claimBox']);
    const t0 = Date.now(); const fill = () => { if ($('clIns')) claimForm(pre); else if (Date.now() - t0 < 4000) setTimeout(fill, 150); }; setTimeout(fill, 200);
  };
}
/* 서류 → AI 읽기. 사진은 폰에서 줄여서(긴 쪽 1800px, 사진 정보 지움) 보냄 */
async function estPrep(f){
  if (f.type === 'application/pdf'){ if (f.size > 8e6) throw new Error('PDF가 너무 커요 (8MB까지)'); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return { mime: f.type, data: btoa(s) }; }
  if (!/^image\//.test(f.type)) throw new Error('사진이나 PDF만 올릴 수 있어요');
  const bm = await createImageBitmap(f); const sc = Math.min(1, 1800 / Math.max(bm.width, bm.height));
  const c = document.createElement('canvas'); c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bm, 0, 0, c.width, c.height); bm.close?.();
  return { mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] };
}
async function estRead(files){
  const E = S.est; if (!E || E.busy) return;
  E.err = ''; E.busy = `서류 ${files.length}장 읽는 중… (10~30초)`; estDraw();
  let res;
  try {
    const payload = []; for (const f of files.slice(0, 8)) payload.push(await estPrep(f));
    res = await estAi(payload);
  } catch (e) { res = { error: e.message || String(e) }; }
  if (S.est !== E) return;
  E.busy = '';
  if (res.error){ E.err = res.error + ' — 아래 3번에서 직접 넣어도 계산돼요'; return estDraw(); }
  const CE = window.CLAIMEST, C = E.ctx;
  for (const x of res.docs || []){
    E.docs.push({ type: x.type, hospital: x.hospital, date: x.date, note: x.note });
    if (['bill', 'rx'].includes(x.type) && (x.cov || x.non)){
      const kind = x.type === 'rx' ? 'rx' : (x.kind === 'in' ? 'in' : 'out');
      E.bills.push({ kind, place: kind === 'rx' ? 'pharmacy' : (x.place && x.place !== 'pharmacy' ? x.place : 'clinic'), date: x.date || '', cov: x.cov || 0, non: x.non || 0, special: 0, severe: !!x.severe, from: `${CE.DOC_L[x.type]} · ${x.hospital || ''}` });
    }
    if (x.special){ const b = E.bills.filter(b => b.kind !== 'rx' && (!x.date || b.date === x.date)).pop(); if (b) b.special = Math.min(x.special, b.non); }
    (x.codes || []).forEach(c => { c = String(c).toUpperCase().trim(); if (/^[A-Z]\d{2}/.test(c) && !C.codes.includes(c)) C.codes.push(c); });
    if (x.surgery){ C.surgery = true; if ((x.surgery_names || []).length && !C.surgeryName) C.surgeryName = x.surgery_names.join(', '); }
    if (x.in_days > C.inDays) C.inDays = x.in_days;
    if (x.targeted) C.targeted = true;
    if (x.severe) E.bills.forEach(b => { b.severe = true; });
  }
  if (!(res.docs || []).length) E.err = '서류에서 읽을 내용을 찾지 못했어요. 반듯하게 다시 찍거나 직접 넣어 주세요';
  estDraw();
}
async function estAi(files){
  if (window.PF_DEMO){ await new Promise(r => setTimeout(r, 900)); return window.EST_DEMO || { docs: [] }; }
  const { data: ss } = await sb.auth.getSession(); if (!ss?.session) return { error: '다시 로그인해 주세요' };
  return fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'claim_read', files }) })
    .then(r => r.json()).catch(e => ({ error: '연결 실패: ' + e.message }));
}
function faxCover(r){
  const info = (window.INSURERS || []).find(x => x[1] === r.insurer);
  const docs = claimDocs(r.claim_types).map(d => `<tr><td style="width:28px">${r.docs[d] ? '☑' : '☐'}</td><td>${esc(d)}</td></tr>`).join('');
  const w = window.open('', '_blank');
  if (!w) return toast('팝업이 막혔어요. 팝업을 허용해 주세요');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>FAX 표지 ${esc(r.claimant_name)}</title><style>
    body{font-family:-apple-system,'Malgun Gothic','Apple SD Gothic Neo',sans-serif;padding:32px;color:#111} h1{font-size:28px;border-bottom:3px solid #111;padding-bottom:8px}
    table{width:100%;border-collapse:collapse;margin:12px 0} td,th{border:1px solid #999;padding:8px;font-size:14px;text-align:left} th{background:#f1f3f6;width:30%}
    .muted{color:#666;font-size:12px} @media print{.noprint{display:none}}</style></head><body>
    <button class="noprint" onclick="print()" style="padding:10px 16px;font-size:15px;margin-bottom:16px">PDF로 저장 / 인쇄</button>
    <h1>FAX · 보험금 청구서류</h1>
    <table><tr><th>받는 곳</th><td>${esc(r.insurer)} 보험금 접수 담당${info ? ' (콜센터 ' + esc(info[3]) + ')' : ''}</td></tr>
    <tr><th>수신 FAX</th><td style="font-size:18px;font-weight:700">${esc(r.vfax || faxOf(r.insurer) || '                    ')}</td></tr>
    <tr><th>보내는 사람</th><td>에즈금융서비스 파워지점 ${esc(S.me.name)} ${esc(S.me.grade)}${S.me.phone ? ' · ' + esc(S.me.phone) : ''}</td></tr>
    <tr><th>피보험자</th><td>${esc(r.claimant_name)}</td></tr>
    <tr><th>청구 내용</th><td>${esc((r.claim_types || []).join(', '))}${r.treat_date ? ' / 진료·사고일 ' + esc(r.treat_date) : ''}</td></tr>
    <tr><th>보낸 날짜</th><td>${iso(new Date())}</td></tr>
    <tr><th>총 매수</th><td>표지 포함 ______ 장</td></tr></table>
    <h3>첨부 서류</h3><table>${docs}</table>
    <p class="muted">본 팩스에는 개인정보가 포함되어 있습니다. 수신처가 다른 경우 즉시 폐기하고 발신자에게 알려 주시기 바랍니다.</p>
    </body></html>`);
  w.document.close();
}

/* 공식 청구서 자동작성: 입력값은 이 화면에서만 쓰고 저장하지 않음 */
function formFor(ins){ const F = window.CLAIM_FORMS || {}; if (!ins) return null; const k = Object.keys(F).find(n => ins.replace(/\s/g, '').includes(n) || n.includes(ins.replace(/\s/g, ''))); return k ? { name: k, ...F[k] } : null; }
async function loadScript(src){ return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('불러오기 실패')); document.head.appendChild(s); }); }
async function buildClaimPdf(t, r, v, d){
  if (!window.PDFLib) await loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js');
  if (!window.fontkit) await loadScript('https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js');
  S.krFont = S.krFont || await (await fetch('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/nanumgothic/NanumGothic-Regular.ttf')).arrayBuffer();
  const src = await (await fetch(t.file)).arrayBuffer();
  const doc = await PDFLib.PDFDocument.load(src); doc.registerFontkit(fontkit);
  const font = await doc.embedFont(S.krFont, { subset: false });   // subset:true 는 NanumGothic 글자가 빠지는 버그
  const pg = doc.getPage(0); const H = pg.getHeight(); const sz = t.size || 9;
  const pgOf = (i) => doc.getPage(i || 0);
  const put = (k, text, size) => { const pos = t.fields[k]; if (!pos || !text) return;
    if (pos.xs){ const P = pgOf(pos.p); const ch = String(text).replace(/[^0-9A-Za-z]/g, '').split(''); ch.slice(0, pos.xs.length).forEach((c, i) => P.drawText(c, { x: pos.xs[i] - 2.7, y: P.getHeight() - pos.y, size: 10, font })); return; }
    const P = pgOf(pos[2]); P.drawText(String(text), { x: pos[0], y: P.getHeight() - pos[1], size: size || sz, font }); };
  const vAt = (pos) => { const P = pgOf(pos[2]); P.drawText('V', { x: pos[0], y: P.getHeight() - pos[1], size: pos[3] || 9, font }); };
  const tick = (k) => { const pos = t.checks[k]; if (pos) vAt(pos); };
  const today = new Date(); const ty = String(today.getFullYear()), tm = String(today.getMonth() + 1), td = String(today.getDate());
  const types = r.claim_types || []; const injury = types.includes('골절·상해');
  const rrn = v.rrn1 ? v.rrn1 + (v.rrn2 ? '-' + v.rrn2 : '') : '';
  const sameC = v.contractor && v.contractor === v.insured;
  const c1 = v.crrn1 || (sameC ? v.rrn1 : ''), c2 = v.crrn2 || (sameC ? v.rrn2 : ''); const crrn = c1 ? c1 + (c2 ? '-' + c2 : '') : '';
  const pr = v.payee === v.insured ? [v.rrn1, v.rrn2] : v.payee === v.contractor ? [c1, c2] : ['', '']; const prrn = pr[0] ? pr[0] + (pr[1] ? '-' + pr[1] : '') : '';
  const hr = v.holder === v.insured ? [v.rrn1, v.rrn2] : v.holder === v.contractor ? [c1, c2] : ['', ''];
  // 공통
  put('insured', v.insured); put('job', v.job); put('bank', v.bank); put('account', v.account); put('holder', v.holder);
  put('place', v.place); put('story', v.story); put('hospital', v.hospital); put('diagnosis', v.diagnosis);
  if (t.name === '삼성화재'){
    put('insuredRrnFront', v.rrn1); put('insuredRrnBack', v.rrn2);
    put('contractor', v.contractor); put('contractorRrnFront', c1); put('contractorRrnBack', c2);
    put('payee', v.payee); put('payeePhone', v.phone);
    if (d){ put('yy', d.slice(2, 4)); put('mm', String(Number(d.slice(5, 7)))); put('dd', String(Number(d.slice(8, 10)))); }
    put('signY', ty); put('signM', tm); put('signD', td); put('signInsured', v.insured); put('signPayee', v.payee);
    tick('sms'); tick('firstClaim'); tick(injury ? 'injury' : 'disease');
    if (types.some(x => x.startsWith('실손'))) tick('실손'); if (types.includes('입원일당')) tick('입원일당'); if (types.includes('진단')) tick('진단'); if (types.includes('수술')) tick('수술');
  } else if (t.name === 'KB손해보험'){
    put('insuredRrn1', v.rrn1); put('insuredRrn2', v.rrn2); put('phone', v.phone);
    put('contractor', v.contractor); put('contractorRrn1', c1); put('contractorRrn2', c2);
    if (!v.payee || v.payee === v.insured){ tick('toInsured'); put('payeePhone', v.phone); }
    if (d){ put('dateY', d.slice(0, 4)); put('dateM', d.slice(5, 7)); put('dateD', d.slice(8, 10)); }
    put('signY', ty); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick(injury ? 'injury' : 'disease');
  } else if (t.name === '메리츠화재'){
    put('contractor', v.contractor); put('contractorRrn1', c1); put('contractorRrn2', c2);
    put('insuredRrn1', v.rrn1); put('insuredRrn2', v.rrn2); put('payee', v.payee); put('payeePhone', v.phone);
    if (d){ put('dateY', d.slice(0, 4)); put('dateM', d.slice(5, 7)); put('dateD', d.slice(8, 10)); }
    put('accountDigits', v.account); put('signY', ty); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick(injury ? 'injury' : 'disease');
    if (types.includes('실손(입원)') || types.includes('입원일당')) tick('입원'); if (types.includes('실손(통원)') || types.includes('실손(약제)')) tick('통원');
    if (types.includes('수술')) tick('수술'); if (types.includes('진단')) tick('진단');
  } else if (t.name === '현대해상'){
    put('insuredRrn', rrn); put('contractor', v.contractor); put('contractorRrn', crrn);
    put('payee', v.payee); put('payeePhone', v.phone); if (!v.payee || v.payee === v.insured) tick('toInsured');
    if (d){ put('yy', d.slice(2, 4)); put('mm', String(Number(d.slice(5, 7)))); put('dd', String(Number(d.slice(8, 10)))); }
    put('signYY', ty.slice(2)); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick('firstClaim'); tick(injury ? 'injury' : 'disease');
    if (types.includes('실손(입원)') || types.includes('입원일당')) tick('입원'); if (types.includes('실손(통원)') || types.includes('실손(약제)')) tick('통원');
    if (types.some(x => x.startsWith('실손'))) tick('실손'); if (types.includes('입원일당')) tick('입원일당'); if (types.includes('진단')) tick('진단'); if (types.includes('수술')) tick('수술');
  } else if (t.name === '한화손해보험'){
    put('insuredRrn1', v.rrn1); put('insuredRrn2', v.rrn2); put('phone', v.phone);
    if (d){ put('dateY', d.slice(0, 4)); put('dateM', d.slice(5, 7)); put('dateD', d.slice(8, 10)); }
    put('accountDigits', v.account); put('holderRrn1', hr[0]); put('holderRrn2', hr[1]);
    put('signY', ty); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick(injury ? 'injury' : 'disease');
    if (types.some(x => x.startsWith('실손'))) tick('실손'); if (types.includes('입원일당')) tick('일당'); if (types.includes('수술')) tick('수술'); if (types.includes('진단')) tick('진단');
  } else if (t.name === '흥국화재'){
    put('insuredRrn', rrn); put('phone', v.phone); put('payee', v.payee); put('relation', v.relation); put('payeePhone', v.phone);
    if (d) put('when', d.replace(/-/g, '.'));
    put('signY', ty); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick('firstClaim'); tick(injury ? 'injury' : 'disease');
    if (types.some(x => x.startsWith('실손'))) tick('실손'); if (types.includes('입원일당')) tick('일당'); if (types.includes('수술')) tick('수술'); if (types.includes('진단')) tick('진단');
  } else if (t.name === 'ABL생명'){
    put('insuredRrn', rrn); put('insuredPhone', v.phone); put('payee', v.payee); put('relation', v.relation);
    put('payeeRrn', prrn); put('payeePhone', v.phone);
    if (d){ put('yy', d.slice(0, 4)); put('mm', String(Number(d.slice(5, 7)))); put('dd', String(Number(d.slice(8, 10)))); }
    put('signYY', ty.slice(2)); put('signM', tm); put('signD', td); put('signName', v.payee || v.insured);
    tick(injury ? 'injury' : 'disease');
    if (types.includes('실손(입원)') || types.includes('입원일당')) tick('입원'); if (types.includes('실손(통원)') || types.includes('실손(약제)')) tick('통원');
    if (types.includes('수술')) tick('수술'); if (types.includes('진단')) tick('진단');
  } else if (t.name === '라이나생명'){
    put('insuredRrn', rrn); put('phone', v.phone);
    put('contractor', v.contractor); put('contractorRrn', crrn); put('contractorPhone', v.phone);
    if (d){ put('dateY', d.slice(0, 4)); put('dateM', String(Number(d.slice(5, 7)))); put('dateD', String(Number(d.slice(8, 10)))); }
    put('signY', ty); put('signM', tm); put('signD', td); put('signInsured', v.insured); put('signPayee', v.payee);
    if (!v.payee || v.payee === v.insured) tick('relSelf'); if (!v.holder || v.holder === v.insured) tick('ownerSelf');
    tick(injury ? 'injury' : 'disease');
    if (types.includes('진단')) tick('진단'); if (types.includes('수술')) tick('수술'); if (types.includes('입원일당') || types.includes('실손(입원)')) tick('입원');
    if (types.includes('실손(통원)')) tick('통원'); if (types.some(x => x.startsWith('실손'))) tick('실손');
  } else if (t.name === 'DB손해보험'){
    put('insuredRrn', rrn); if (!v.payee || v.payee === v.insured){ tick('toInsured'); put('payeePhone', v.phone); }
    if (d){ put('yy', d.slice(0, 4)); put('mm', String(Number(d.slice(5, 7)))); put('dd', String(Number(d.slice(8, 10)))); }
    put('signY', ty); put('signM', tm); put('signD', td); put('signInsured', v.insured); put('signPayee', v.payee);
    tick('firstClaim'); tick(injury ? 'injury' : 'disease');
    if (types.includes('실손(입원)') || types.includes('입원일당')) tick('입원'); if (types.includes('실손(통원)') || types.includes('실손(약제)')) tick('통원');
    if (types.includes('수술')) tick('수술'); if (types.includes('진단')) tick('진단');
  } else if (t.name === '한화생명'){
    put('insuredRrn', rrn); put('insuredPhone', v.phone);
    put('payee', v.payee); put('payeeRrn', prrn); put('payeePhone', v.phone); put('relation', v.relation);
    if (d) put('when', d.replace(/-/g, '.'));
    put('signY', ty); put('signM', tm); put('signD', td); put('signPayee', v.payee);
    tick('transfer'); tick(injury ? 'injury' : 'disease');
    if (types.includes('진단')) tick('진단'); if (types.includes('수술')) tick('수술'); if (types.includes('입원일당')) tick('입원');
    if (types.includes('실손(입원)')) tick('실손입원'); if (types.includes('실손(통원)') || types.includes('실손(약제)')) tick('실손통원');
  }
  // 보험료 자동이체 계좌로 받기
  const auto = (window.CLAIM_AUTO || {})[t.name]; if (v.auto && auto) vAt(auto);
  // [필수] 동의서: 동의함 체크 · 서명란 성함(피보험자·수익자 모두) · 동의일
  const cs = (window.CLAIM_CONSENT || {})[t.name];
  if (cs){
    cs.checks.forEach(vAt);
    const who = { insured: v.insured, payee: v.payee || v.insured, contractor: v.contractor || v.insured };   // 1쪽 청구서처럼 수익자 칸도 항상 채움
    const txt = (pos, text) => { if (!text) return; const P = pgOf(pos[2]); P.drawText(String(text), { x: pos[0], y: P.getHeight() - pos[1], size: 9, font }); };
    (cs.names || []).forEach(n => txt(n, who[n[3]]));
    const dv = { yyyy: ty, yy: ty.slice(2), m: tm, d: td };
    (cs.dates || []).forEach(dd => txt(dd, dv[dd[3]]));
    if (cs.dateBoxes){ const b = cs.dateBoxes, P = pgOf(b.p), y = P.getHeight() - b.y;
      [['yyyy', ty], ['mm', tm.padStart(2, '0')], ['dd', td.padStart(2, '0')]].forEach(([k, val]) => (b[k] || []).forEach((x, i) => val[i] && P.drawText(val[i], { x: x - 2.7, y, size: 10, font }))); }
  }
  // 고객 손서명 (고객 화면에서 받은 것만. 없으면 비워 둠 → 종이에 직접 서명)
  if (v.signs){
    const imgs = {};
    for (const who of ['insured', 'payee']){ const b = v.signs[who] || (who === 'payee' ? v.signs.insured : null); if (b) imgs[who] = await clSignTrim(b).then(s => s && doc.embedPng(s.bytes).then(png => ({ png, ar: s.w / s.h }))); }
    ((window.CLAIM_SIGN || {})[t.name] || []).forEach(([cx, y, p, who, h0]) => { const s = imgs[who]; if (!s) return;
      const P = pgOf(p), h = h0 || 22, w = Math.min(h * s.ar, h * 3.6), hh = w / s.ar;
      P.drawImage(s.png, { x: cx - w / 2, y: P.getHeight() - y - 6 + (h - hh) / 2, width: w, height: hh }); });
  }
  const bytes = await doc.save();
  return deliverPdf(bytes, `청구서_${t.name}_${v.insured || '고객'}_${iso(today)}${v.signs ? '_서명' : ''}.pdf`);
}
/* 청구서 고객 확인·동의·서명 (한 화면 전체를 덮는 창, 메리츠 동의서와 같은 모양)
   · 서명은 이 폰 메모리에만 있다가 PDF에 들어가면 바로 지움. 서버로 아무것도 안 보냄
   · 서명은 반드시 고객 화면에서 고객이 직접 (FC가 대신 서명하는 일 없게) */
const CL_AGREE = [
  ['수집·이용', '보험금 심사·지급을 위한 개인(신용)정보 수집·이용', '청구 내용 확인, 보험금 심사·지급, 손해사정, 분쟁 처리에 이름·연락처·계좌와 진료 기록 같은 건강정보(민감정보), 주민등록번호(고유식별정보)를 써요. 보험금 지급 후 법에서 정한 기간 동안 보관돼요.'],
  ['조회', '개인(신용)정보 조회', '보험금 심사를 위해 보험사가 신용정보집중기관·보험협회와 다른 보험사의 가입·청구 정보를 조회해요. 조회해도 신용등급에는 영향이 없어요.'],
  ['제공', '개인(신용)정보 제공', '심사·지급에 필요한 범위에서 손해사정회사, 재보험사, 의료기관(진료 확인), 보험협회 등에 제공돼요.'],
];
function clSignOpen(o){
  S.cls = { ...o, step: 'check', checks: CL_AGREE.map(() => false), open: -1, signs: { insured: null, payee: null } };
  clSignDraw();
}
function clSignClose(force, made){
  const C = S.cls; if (!C) return;
  if (!force && C.step !== 'done' && (C.checks.some(Boolean) || C.signs.insured) && !confirm('고객 확인·서명을 그만둘까요? 받은 서명은 지워져요.')) return;
  C.signs = { insured: null, payee: null }; C.v = null;   // 서명·주민번호는 메모리에서도 비움
  S.cls = null; $('clSheet')?.remove(); document.body.style.overflow = '';
  if (C.onEnd) C.onEnd(made);
}
function clSignDraw(){
  const C = S.cls; if (!C) return;
  let d = $('clSheet'); if (!d){ d = document.createElement('div'); d.id = 'clSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
  const v = C.v, r = C.r, two = !!v.payee && v.payee !== v.insured;
  const done = C.checks.filter(Boolean).length, N = CL_AGREE.length;
  const head = (t, cust) => `<div class="mzc-top"><button class="mzc-back" id="clBack">이전</button><b>${t}</b>${cust ? '<span class="mzc-pill">고객 화면</span>' : ''}</div>`;
  const foot = (label, ok) => `<div class="mzc-foot"><button class="btn block" id="clNext"${ok ? '' : ' disabled'}>${label}</button></div>`;
  const copy = `<div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
  const kv = (k, val) => val ? `<div class="row-b mzc-kv"><span>${k}</span><b style="text-align:right">${val}</b></div>` : '';
  const acct = v.auto ? '보험료 자동이체 계좌' : v.account ? `${esc(v.bank)} ****${esc(v.account.replace(/\D/g, '').slice(-4))}${v.holder ? ' · ' + esc(v.holder) : ''}` : '';
  const today = new Date(), ds = `${today.getFullYear()}년 ${today.getMonth() + 1}월 ${today.getDate()}일`;
  let h = '';
  if (C.step === 'check'){
    h = `<div class="mzc-hero"><button class="mzc-back light" id="clBack">이전</button><div class="mzc-brand">POWER BRANCH</div><div class="mzc-h1">${esc(v.insured)} 님, 보험금 청구</div><div class="mzc-h2">${esc(C.t.name)} · 담당 ${esc(S.me?.name || '')} FC</div><span class="mzc-pill light">내용을 확인하고 직접 동의·서명해 주세요</span></div>
      <div class="mzc-body">
      <div class="card"><div class="muted" style="font-size:12px;font-weight:700;margin-bottom:4px">청구 내용</div>
        ${kv('보험사', esc(C.t.name))}${kv('청구 유형', esc((r.claim_types || []).join(', ')))}${kv('진료·사고일', esc(C.d))}${kv('피보험자', esc(v.insured))}${v.contractor && v.contractor !== v.insured ? kv('계약자', esc(v.contractor)) : ''}
        ${kv('받을 분', esc(v.payee) + (v.relation && v.relation !== '본인' ? ` (${esc(v.relation)})` : ''))}${kv('받을 계좌', acct)}${kv('병원·진단', esc([v.hospital, v.diagnosis].filter(Boolean).join(' · ')))}</div>
      <div class="muted" style="font-size:12.5px;margin:0 2px 12px">내용이 다르면 담당 FC에게 말씀해 주세요. 아래는 보험금 청구에 꼭 필요한 동의예요.</div>
      <div class="mzc-all${done === N ? ' on' : ''}" id="clAll"><span class="mzc-box">${done === N ? ic('check', 16) : ''}</span><div><b>필수 동의 전체</b><div class="muted" style="font-size:12px">누르면 아래 ${N}개가 모두 '동의함'이 돼요</div></div></div>
      <div class="row-b" style="font-size:12px;color:var(--sub);margin:12px 2px 4px"><span>${N}개 중 <b style="color:var(--navy)">${done}개</b> 동의 · 모두 필수</span><span>문항을 누르면 내용이 펼쳐져요</span></div>
      ${CL_AGREE.map(([g, t, s], i) => `<div class="mzc-item${C.open === i ? ' open' : ''}${C.checks[i] ? ' ok' : ''}"><div class="mzc-q"><div data-clq="${i}" style="flex:1;cursor:pointer"><span class="mzc-req">필수 · ${g}</span><div class="mzc-t">${t}</div></div>
        <div class="mzc-yn"><button data-cln="${i}" class="${C.checks[i] ? '' : 'on-no'}">동의 안 함</button><button data-cly="${i}" class="${C.checks[i] ? 'on' : ''}">동의함</button></div></div>
        ${C.open === i ? `<div class="mzc-sum">${s}<div class="muted" style="margin-top:6px">필수 동의라 거부하면 보험금 청구를 진행할 수 없어요.</div></div>` : ''}</div>`).join('')}
      <div class="muted" style="font-size:12px;margin:8px 2px">${esc(C.t.name)} 보험금 청구서에 붙은 「개인(신용)정보 처리 동의서」의 필수 문항이에요. [선택] 동의(상품 안내 등)는 체크하지 않아요.</div>${copy}</div>`
      + foot(done === N ? '다음: 서명하기' : `${N}개 모두 동의해야 다음으로 가요`, done === N);
  } else if (C.step === 'sign'){
    const ok = !!C.signs.insured && (!two || !!C.signs.payee);
    h = head('서명', true) + `<div class="mzc-body">
      <div class="card">${kv('청구', esc(C.t.name) + ' 보험금')}${kv('필수 동의', '<span style="color:var(--ok)">모두 동의함</span>')}${kv('서명일', ds)}</div>
      <div class="muted" style="font-size:12px;margin:2px 2px 6px">피보험자 <b>${esc(v.insured)}</b> 님 서명${two ? '' : ' (보험금 받을 분 서명란에도 같이 들어가요)'}</div>
      <div class="mzc-pad" data-pad="insured"><canvas></canvas><button class="mzc-clear" data-padclr="insured">다시 쓰기</button><span class="mzc-ph">서명 칸</span></div>
      ${two ? `<div class="muted" style="font-size:12px;margin:14px 2px 6px">보험금 받을 분 <b>${esc(v.payee)}</b> 님 서명</div>
      <div class="mzc-pad" data-pad="payee"><canvas></canvas><button class="mzc-clear" data-padclr="payee">다시 쓰기</button><span class="mzc-ph">서명 칸</span></div>` : ''}
      <div class="muted" style="font-size:12px;margin:10px 2px;line-height:1.6">미성년자는 친권자(법정대리인)가 서명해 주세요. 서명은 청구서와 동의서 서명란에 그대로 들어가고, 서버에 저장되지 않아요.</div>${copy}</div>`
      + foot('서명 마치기', ok);
  } else if (C.step === 'done'){
    h = `<div class="mzc-body" style="padding-top:60px;text-align:center"><div class="mzc-okc">${ic('check', 30)}</div><div style="font-size:20px;font-weight:800;margin-top:14px">서명을 받았어요</div>
      <div class="muted" style="margin-top:8px;line-height:1.6">${esc(v.insured)} 님, 감사합니다.<br>폰을 담당 FC에게 돌려주세요.</div>
      <div class="card" style="text-align:left;margin-top:24px;font-size:13px">FC 확인: 아래 버튼을 누르면 ${esc(C.t.name)} 청구서 PDF가 서명까지 들어간 채로 만들어져요. 공유 창에서 모바일 팩스 앱을 골라 보내세요. PDF를 만들면 서명과 주민번호는 이 폰에서도 지워져요.</div>
      <button class="btn ghost block" id="clRedo" style="margin-top:10px">서명 다시 받기</button>${copy}</div>`
      + foot('청구서 PDF 만들기', true);
  }
  d.innerHTML = h; d.scrollTop = C.keepScroll || 0; C.keepScroll = 0;
  clSignBind(d);
}
function clSignBind(d){
  const C = S.cls; const redraw = () => { C.keepScroll = d.scrollTop; clSignDraw(); };
  const back = $('clBack'); if (back) back.onclick = () => { if (C.step === 'check') return clSignClose(false); if (C.step === 'sign'){ C.step = 'check'; return clSignDraw(); } };
  const next = $('clNext'), two = !!C.v.payee && C.v.payee !== C.v.insured;
  if (C.step === 'check'){
    $('clAll').onclick = () => { const all = C.checks.every(Boolean); C.checks = C.checks.map(() => !all); redraw(); };
    d.querySelectorAll('[data-clq]').forEach(b => b.onclick = () => { const i = +b.dataset.clq; C.open = C.open === i ? -1 : i; redraw(); });
    d.querySelectorAll('[data-cly]').forEach(b => b.onclick = () => { C.checks[+b.dataset.cly] = true; redraw(); });
    d.querySelectorAll('[data-cln]').forEach(b => b.onclick = () => { C.checks[+b.dataset.cln] = false; redraw(); });
    next.onclick = () => { if (C.checks.every(Boolean)){ C.step = 'sign'; clSignDraw(); } };
  } else if (C.step === 'sign'){
    const refresh = () => { next.disabled = !(C.signs.insured && (!two || C.signs.payee)); };
    d.querySelectorAll('[data-pad]').forEach(p => mzcPad(p, C.signs[p.dataset.pad], (val) => { C.signs[p.dataset.pad] = val; refresh(); }));
    next.onclick = () => { if (!next.disabled){ C.step = 'done'; clSignDraw(); } };
  } else if (C.step === 'done'){
    $('clRedo').onclick = () => { C.signs = { insured: null, payee: null }; C.step = 'sign'; clSignDraw(); };
    next.onclick = async () => {
      next.disabled = true; next.textContent = '만드는 중… (처음엔 글꼴 받느라 몇 초 걸려요)';
      try {
        const how = await buildClaimPdf(C.t, C.r, { ...C.v, signs: { insured: C.signs.insured, payee: two ? C.signs.payee : C.signs.insured } }, C.d);
        clSignClose(true, true);
        toast(how === 'button' ? 'PDF 준비 완료 — 아래 "저장·공유"를 눌러 주세요' : how === 'cancel' ? '공유를 취소했어요 — 서명은 지웠어요. 다시 받으려면 처음부터 해 주세요' : '서명 들어간 청구서를 만들었어요 — 서명·주민번호는 지웠어요');
      } catch (e) { next.disabled = false; next.textContent = '청구서 PDF 만들기'; toast('PDF 만들기 실패: ' + e.message); }
    };
  }
}
/* 서명 PNG(base64)의 빈 테두리를 잘라냄 → { bytes, w, h } */
async function clSignTrim(b64){
  const im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = 'data:image/png;base64,' + b64; });
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (px[(y * c.width + x) * 4 + 3] > 20){ if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  const bytes = Uint8Array.from(atob(o.toDataURL('image/png').split(',')[1]), ch => ch.charCodeAt(0));
  return { bytes, w: o.width, h: o.height };
}
/* PDF 넘기기 — PC: 바로 다운로드 / 폰: 공유 창(파일 저장·카톡·팩스 앱). 폰은 만드는 사이 '누름'이 만료되면 버튼을 한 번 더 누르게 함 */
const isMobile = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /macintosh/i.test(navigator.userAgent));
async function deliverPdf(bytes, filename){
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const file = (() => { try { return new File([blob], filename, { type: 'application/pdf' }); } catch (_) { return null; } })();
  const download = () => { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000); };
  const open = () => { const url = URL.createObjectURL(blob); const w = window.open(url, '_blank'); if (!w) location.href = url; setTimeout(() => URL.revokeObjectURL(url), 300000); };
  const canShare = file && navigator.canShare && navigator.canShare({ files: [file] });
  if (!isMobile() || !canShare){ download(); return 'download'; }
  try { await navigator.share({ files: [file], title: filename }); return 'shared'; }
  catch (e) {
    if (e && e.name === 'AbortError') return 'cancel';   // 사용자가 공유 창을 닫음
    // 누름 시간이 지나서 막힘 → 바로 누를 수 있는 버튼으로 다시
    const bar = document.createElement('div'); bar.className = 'pdf-ready';
    bar.innerHTML = `<div><b>PDF가 준비됐어요</b><div class="sub">${esc(filename)}</div></div><button class="btn small" id="pdfShare">저장·공유</button><button class="btn small ghost" id="pdfOpen">열기</button><button class="icon-btn" id="pdfX" aria-label="닫기">${ic('x')}</button>`;
    document.body.appendChild(bar);
    const close = () => bar.remove();
    $('pdfShare').onclick = async () => { try { await navigator.share({ files: [file], title: filename }); close(); } catch (e2) { if (e2.name !== 'AbortError'){ download(); close(); } } };
    $('pdfOpen').onclick = () => { open(); close(); };
    $('pdfX').onclick = close;
    return 'button';
  }
}

/* 계약 관리: 프로세스 6단계 · 실효/미납 */
const STEPS = [
  { k: 'deliver', label: '증권전달', due: 7 },
  { k: 'monitor', label: '모니터링', due: 7, damageOnly: true },
  { k: 'frame', label: '액자', due: 7 },
  { k: 'gift', label: '기프트' },
  { k: 'kit', label: '용종키트·혈압혈당' },
  { k: 'checkup', label: '건강검진' },
];
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
function stepDate(d, k){ if (!d) return null; if (k === 'deliver') return d.delivered_at; if (k === 'monitor') return d.monitored_at; return (d.checks || {})[k] || null; }
async function viewWork(){
  const v = $('view');
  // 같은 화면을 다시 그릴 때는 지금 화면을 그대로 두고 바꿈(깜빡임·맨 위로 튀는 것 방지)
  if (!$('wkMain')) v.innerHTML = `<div class="card"><div class="empty loading">불러오는 중…</div></div>`;
  S.workView = S.workView || 'todo';
  const sbar = await subjBar(viewWork);
  const secAll = isSec() && mine();
  const byMember = (q) => secAll ? q : q.eq('member_id', who().id);
  const [pol, del, hcq, silD, cmpq] = await Promise.all([
    (async () => { const all = []; for (let i = 0; i < 20; i++){   // 계약이 1,000건 넘어도 전부 (1,000건씩)
      let rq = sb.from('policies').select('id,insurer,policy_no,kind,product,premium,contract_date,receipt_date,status,unpaid_count,paid_count,last_paid_month,contractor_name,insured_name,owner_id,recruiter_id');
      if (!secAll) rq = rq.or(`owner_id.eq.${who().id},recruiter_id.eq.${who().id}`);   // 비서(내 화면): 지점 전체 계약
      const r = await rq.order('receipt_date', { ascending: false }).order('id').range(i * 1000, i * 1000 + 999);
      if (r.error) return r; all.push(...r.data); if (r.data.length < 1000) break; } return { data: all, error: null }; })(),
    byMember(sb.from('deliveries').select('*')).not('policy_id', 'is', null),
    byMember(sb.from('happycalls').select('*')).neq('status', 'cleared').order('deadline'),
    secAll ? Promise.resolve({}) : silDoneGet(who().id).catch(() => ({})),
    typeof cmpLoadMine === 'function' ? cmpLoadMine() : [],
  ]);
  if (pol.error){ v.innerHTML = `<div class="card"><div class="empty">불러오기 실패: ${esc(pol.error.message)}</div></div>`; return; }
  if (secAll){ const nm = Object.fromEntries((S.subjPeople || []).map(p => [p.id, p.name])); (pol.data || []).forEach(x => { x._who = nm[x.owner_id] || nm[x.recruiter_id] || ''; }); }
  S.work = { secAll, sbar, P: pol.data || [], D: Object.fromEntries((del.data || []).map(d => [d.policy_id, d])), HC: hcq?.data || [], SD: silD || {}, CMP: cmpq || [] };
  drawWork();
}
/* 프로세스 6단계는 계약자 한 분당 한 번만 — 같은 계약자의 계약이 여러 건이면 한 카드로 묶고, 누르면 그 계약들에 한꺼번에 완료 표시 */
const ckey = (x) => (x.contractor_name || '').replace(/\s/g, '') || '#' + x.id;
function groupPols(list){ const m = new Map(); list.forEach(x => { const k = ckey(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m.values()]; }
function gStep(g, s, D, today){
  const ps = g.filter(x => !(s.damageOnly && x.kind !== 'damage') && !D[x.id]?.excluded); if (!ps.length) return null;
  const left = ps.filter(x => !stepDate(D[x.id], s.k));
  const done = left.length ? null : ps.map(x => stepDate(D[x.id], s.k)).sort().pop();
  const base = left.map(x => x.contract_date || x.receipt_date || today).sort()[0];
  const dl = s.due && !done ? s.due - daysBetween(base, today) : null;
  return { s, ps, left, done, dl, late: dl != null && dl < 0 };
}
const gSteps = (g, D, today) => STEPS.map(s => gStep(g, s, D, today)).filter(Boolean);
function drawWork(){
  const v = $('view'); const W = S.work; if (!v || !W || S.tab !== 'work') return;
  S._wvSeen = S.workView;
  const { sbar, P, D, HC, CMP = [] } = W;
  const today = iso(new Date()), since = iso(addD(new Date(), -120));
  const fresh = P.filter(x => ['정상', '미결'].includes(x.status) && (x.contract_date || x.receipt_date || '') >= since);
  const unpaid = P.filter(x => x.status === '정상' && (x.unpaid_count || 0) >= 1).sort(lapseOrder);
  const lapsed = P.filter(x => x.status === '실효');
  const freshG = groupPols(fresh).map(g => ({ g, st: gSteps(g, D, today) }));
  const todoAll = freshG.filter(x => x.st.some(s => !s.done));
  /* 계약한 지 60일 넘은 계약자의 남은 사후관리는 '지난 일'로 접어 둠 (2026-12-05: 오래된 '84일 지남'이 할 일 숫자를 부풀렸음) */
  const oldCut = iso(addD(new Date(), -60)), gDate = (g) => g.map(x => x.contract_date || x.receipt_date || '').sort().pop() || '';
  const todoG = todoAll.filter(x => gDate(x.g) >= oldCut), oldG = todoAll.filter(x => gDate(x.g) < oldCut);
  const lateCnt = todoG.filter(x => x.st.some(s => s.late)).length;
  const every = P.slice().sort((a, b) => (b.contract_date || b.receipt_date || '').localeCompare(a.contract_date || a.receipt_date || ''));
  const hcOpen = HC.filter(x => x.status === 'open').length;
  if (S.workView === 'hc' && !HC.length) S.workView = 'todo';
  if (S.workView === 'cmp' && !CMP.length) S.workView = 'todo';
  const SIL = silsonRows(P), SD = W.SD || {}; const silN = SIL.filter(r => !SD[r.x.id] && (r.old || (r.dl >= -365 && r.dl <= 180))).length;
  if (S.workView === 'silson' && !SIL.length) S.workView = 'todo';
  const seg = [...(HC.length ? [['hc', `해피콜 ${hcOpen}`]] : []), ...(CMP.length ? [['cmp', `비교확인서 ${CMP.filter(t => t.state === 'open').length}`]] : []), ['todo', `할 일 ${todoG.length}${lateCnt ? ` · 지남 ${lateCnt}` : ''}`], ['all', `최근 계약 ${fresh.length}`], ['unpaid', `미납·실효예정 ${unpaid.length}`], ['lapsed', `실효 ${lapsed.length}`], ...(SIL.length ? [['silson', `실손 5세대 ${silN}`]] : []), ['every', `전체 ${P.length}`]];
  const wv = S.workView; const more = S.workMore || 100;
  let body;
  if (wv === 'hc') body = `${HC[0]?.memo ? `<div class="card warn"><b>${esc(HC[0].insurer)} 안내</b><div class="foot" style="white-space:pre-line">${esc(HC[0].memo)}</div></div>` : ''}${HC.map(x => hcCard(x, { mark: mine() })).join('')}`;
  else if (wv === 'silson') body = silsonHtml(SIL, SD);
  else if (wv === 'cmp') body = cmpWorkHtml(CMP);
  else if (wv === 'todo' || wv === 'all'){ const L = wv === 'todo' ? todoG : freshG;
    body = L.length ? L.map(x => procCard(x.g, x.st)).join('') : `<div class="card"><div class="empty">${wv === 'todo' ? '모두 끝났어요' : '해당 계약이 없어요'}</div></div>`;
    if (wv === 'todo' && oldG.length) body += `<details class="today-more" id="wkOld"><summary>계약 60일 지난 계약자 ${oldG.length}명 · 남은 사후관리</summary>${oldG.map(x => procCard(x.g, x.st)).join('')}</details>`; }
  else { const L = wv === 'unpaid' ? unpaid : wv === 'lapsed' ? lapsed : every;
    body = L.length ? L.slice(0, wv === 'every' ? more : 1000).map(x => wv === 'every' ? `<div class="card">${polHead(x)}</div>` : lapseCard(x)).join('') : `<div class="card"><div class="empty">해당 계약이 없어요</div></div>`;
    if (wv === 'every' && L.length > more) body += `<button class="btn ghost block" id="wkMore">더 보기 (${L.length - more}건)</button>`; }
  const hadMain = !!$('wkMain'); const q = $('wkQ'); const focused = q && document.activeElement === q;
  const main = `<div class="seg seg-row">${seg.map(([k, l]) => `<button data-wv="${k}" class="${wv === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${body}
    <div class="card muted">증권전달·모니터링·액자는 계약일로부터 1주 안에 해 주세요. 기프트·용종키트·혈압혈당·건강검진은 기한 없이 계약자분께 챙겨 드리면 돼요. 한 계약자에게 계약이 여러 건이면 한 번만 나오고, 누르면 그 계약들이 함께 완료돼요(다시 누르면 취소).</div>`;
  if (hadMain && $('wkSbar')){   // 검색창은 그대로 두고 아래만 바꿈 → 입력 중이던 글자·키보드 유지
    $('wkMain').innerHTML = main;
  } else {
    v.innerHTML = `<div id="wkSbar">${sbar}${tabSeg()}</div>
      <div class="card" style="padding:10px 12px"><input id="wkQ" type="search" placeholder="계약자 · 피보험자 · 증권번호로 찾기" value="${esc(S.workQ || '')}" autocomplete="off" /></div>
      <div id="wkRes"></div><div id="wkMain">${main}</div>`;
    let t; const qi = $('wkQ'); qi.oninput = () => { S.workQ = qi.value; clearTimeout(t); t = setTimeout(() => workSearch(qi.value), 300); };
    if (focused) qi.focus();
    if (S.workQ) workSearch(S.workQ);
  }
  $('wkSbar').innerHTML = sbar + tabSeg();
  if (S.workQ) $('wkMain').classList.add('hidden');
  const mb = $('wkMore'); if (mb) mb.onclick = () => { S.workMore = more + 200; drawWork(); };
  const m = $('wkMain');
  m.querySelectorAll('[data-wv]').forEach(b => b.onclick = () => { S.workView = b.dataset.wv; drawWork(); });
  if (wv === 'silson') bindSilson(m, SIL, viewWork, null, () => drawWork());
  bindHc(m, viewWork);
  if (wv === 'cmp') cmpBind(m, viewWork);
  m.querySelectorAll('[data-step]').forEach(b => b.onclick = () => toggleStep(b.dataset.pids.split(','), b.dataset.step));
}
/* 실효·미납 모아보기 — SM: 우리 팀 / 지점장·운영자: 지점 전체 + 팀별 탭 */
async function viewTeamLapse(v, modeSeg, bindMode){
  const people = await loadPeople(); if (!S.teams?.length) await loadTeams();
  const all = wide();
  const teams = all ? S.teams.filter(t => people.some(p => p.team_id === t.id)) : S.teams.filter(t => t.id === S.me.team_id);
  S.lapseTeam = all ? (S.lapseTeam || 'all') : S.me.team_id;
  S.lapseKind = S.lapseKind || 'unpaid';
  const ids = S.lapseTeam === 'all' ? null : people.filter(p => p.team_id === S.lapseTeam).map(p => p.id).concat(S.lapseTeam === S.me.team_id ? [S.me.id] : []);
  let q = sb.from('policies').select('id,insurer,policy_no,kind,product,premium,contract_date,receipt_date,status,unpaid_count,paid_count,last_paid_month,contractor_name,insured_name,owner_id,recruiter_id')
    .or('status.eq.실효,and(status.eq.정상,unpaid_count.gte.1)').order('unpaid_count', { ascending: false }).limit(3000);
  if (ids) q = q.or(`owner_id.in.(${ids.join(',')}),recruiter_id.in.(${ids.join(',')})`);
  const { data, error } = await q;
  if (error){ v.innerHTML = modeSeg + `<div class="card"><div class="empty">불러오기 실패: ${esc(error.message)}</div></div>`; bindMode(); return; }
  const nameOf = Object.fromEntries([...people, S.me].map(p => [p.id, p]));
  const fcOf = (x) => nameOf[x.owner_id] || nameOf[x.recruiter_id];
  const rows = (data || []).filter(x => !ids || ids.includes(x.owner_id) || ids.includes(x.recruiter_id));
  const unpaid = rows.filter(x => x.status === '정상' && (x.unpaid_count || 0) >= 1), lapsed = rows.filter(x => x.status === '실효');
  const list = S.lapseKind === 'unpaid' ? unpaid : lapsed;
  const by = {}; list.forEach(x => { const f = fcOf(x); const k = f ? f.id : '_'; (by[k] = by[k] || { f, items: [] }).items.push(x); });
  const groups = Object.values(by).sort((a, b) => b.items.length - a.items.length);
  const tn = (id) => S.teams.find(t => t.id === id)?.name || '';
  v.innerHTML = modeSeg + `
    ${all ? `<div class="seg">${[['all', '지점 전체'], ...teams.map(t => [t.id, t.name])].map(([k, l]) => `<button data-lt="${k}" class="${S.lapseTeam === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>` : ''}
    <div class="card"><div class="kpi"><div><b>${unpaid.filter(x => (x.unpaid_count || 0) >= 2).length}</b><span>실효 예정 (2회↑)</span></div><div><b>${unpaid.length}</b><span>미납</span></div><div><b>${lapsed.length}</b><span>실효</span></div></div>
      <div class="seg" style="margin:12px 0 0">${[['unpaid', `미납·실효예정 ${unpaid.length}`], ['lapsed', `실효 ${lapsed.length}`]].map(([k, l]) => `<button data-lk="${k}" class="${S.lapseKind === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${groups.length ? groups.map(g => `<div class="card"><div class="card-h"><h2>${g.f ? esc(g.f.name) + ' <span class="sub">' + esc(g.f.grade) + (all && S.lapseTeam === 'all' ? ' · ' + esc(tn(g.f.team_id)) : '') + '</span>' : '(앱 미가입 FC)'}</h2><span class="tag ${S.lapseKind === 'unpaid' ? 't-warn' : 't-bad'}">${g.items.length}건</span></div>
      ${g.items.slice().sort(lapseOrder).map(x => `<div class="exp-item" style="display:block;${u18Style(x)}${under18(x) ? 'padding-left:10px;' : ''}">${polHead(x)}<div style="margin-top:4px">${x.status === '실효' ? '<span class="tag red">실효 · 부활 안내</span>' : (x.unpaid_count || 0) >= 2 ? '<span class="tag red">실효 예정</span>' : `<span class="tag t-warn">미납 ${x.unpaid_count}회</span>`} ${paidTxt(x)}</div></div>`).join('')}</div>`).join('')
      : `<div class="card"><div class="empty">${S.lapseKind === 'unpaid' ? '미납 계약이 없어요.' : '실효 계약이 없어요.'}</div></div>`}
    <div class="note">에즈 동기화 기준이에요. 계약자 이름은 SM·지점장만 볼 수 있어요.</div>`;
  bindMode();
  v.querySelectorAll('[data-lt]').forEach(b => b.onclick = () => { S.lapseTeam = b.dataset.lt; (v.id === 'hub' ? hubLapse : viewWork)(); });
  v.querySelectorAll('[data-lk]').forEach(b => b.onclick = () => { S.lapseKind = b.dataset.lk; (v.id === 'hub' ? hubLapse : viewWork)(); });
}

function polHead(x){
  const kind = { life: '생보', damage: '손보', auto: '자동차', general: '일반' }[x.kind] || '';
  return `<div class="row-b"><b class="cust-link" data-cust="${esc(x.contractor_name || '')}">${esc(x.contractor_name || '-')}</b><span class="muted">${esc(kind)} · ${esc(x.insurer)} · ${won(x.premium)}원</span></div>
    <div class="muted" style="font-size:12px">${esc(x.product || '')} · 계약 ${esc((x.contract_date || x.receipt_date || '').slice(2))}${x.insured_name && x.insured_name !== x.contractor_name ? ' · 피 ' + esc(x.insured_name) : ''}</div>
    <div class="muted" style="font-size:12px">증권 <span style="font-variant-numeric:tabular-nums;user-select:all">${esc(x.policy_no || '-')}</span>${x.status && !['정상'].includes(x.status) ? ` · <b style="color:${['실효', '해지', '해약', '철회', '청약철회'].includes(x.status) ? 'var(--bad)' : 'var(--sub)'}">${esc(x.status)}</b>` : ''}${x._who ? ` · ${esc(x._who)}` : ''}</div>`;
}
/* 계약관리 검색 — 계약자·피보험자·증권번호. 서버에서 찾음 → FC는 내 계약, SM은 우리 팀, 지점장·운영자는 지점 전체(보기 권한대로) */
async function workSearch(q){
  const box = $('wkRes'), main = $('wkMain'); if (!box) return;
  const k = q.replace(/[,()%*\\"']/g, '').trim();
  if (!k){ box.innerHTML = ''; main.classList.remove('hidden'); return; }
  main.classList.add('hidden'); if (!box.innerHTML) box.innerHTML = '<div class="card"><div class="empty loading">찾는 중…</div></div>';
  const kn = k.replace(/[\s-]/g, '');
  const cols = 'id,insurer,policy_no,kind,product,premium,contract_date,receipt_date,status,unpaid_count,paid_count,last_paid_month,contractor_name,insured_name,owner_id,recruiter_id';
  const ors = [`contractor_name.ilike.*${k}*`, `insured_name.ilike.*${k}*`, `policy_no.ilike.*${k}*`]; if (kn !== k) ors.push(`policy_no.ilike.*${kn}*`);
  const { data, error } = await sb.from('policies').select(cols).or(ors.join(',')).order('contract_date', { ascending: false, nullsFirst: false }).limit(100);
  if ($('wkQ')?.value.trim() !== q.trim()) return;   // 그사이 검색어가 바뀜
  if (error) return (box.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  const people = canPeek() ? await loadPeople() : []; const nm = Object.fromEntries(people.map(p => [p.id, p.name]));
  const rows = (data || []).map(x => ({ ...x, _who: x.recruiter_id && x.recruiter_id !== S.me.id && nm[x.recruiter_id] ? '모집 ' + nm[x.recruiter_id] : '' }));
  box.innerHTML = `<div class="row-b" style="margin:0 0 8px;align-items:center"><div class="foot" style="margin:0">'${esc(k)}' ${rows.length >= 100 ? '100건 넘게 나와요. 더 자세히 적어 보세요' : rows.length + '건'}${canPeek() ? ` · ${S.me.is_owner || S.me.grade === 'BM' ? '지점 전체' : '우리 팀'}에서 찾았어요` : ''}</div>${rows.length > 1 ? '<button class="btn small ghost" data-cpall>모두 복사</button>' : ''}</div>`
    + (rows.length ? rows.map((x, i) => `<div class="card">${polHead(x)}<div class="row" style="justify-content:flex-end;gap:6px;margin-top:8px"><button class="btn small ghost" data-pcov="${i}">보장 보기${pcovCached(x) ? ' <span class="tag t-ok" style="margin-left:2px">동의 중</span>' : ''}</button><button class="btn small ghost" data-cp="${i}">계약 내용 복사</button></div></div>`).join('') : '<div class="card"><div class="empty">찾는 계약이 없어요.</div></div>');
  box.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => copyText(polText(rows[+b.dataset.cp]), '계약 내용을 복사했어요'));
  box.querySelectorAll('[data-pcov]').forEach(b => b.onclick = () => pcovOpen(rows[+b.dataset.pcov]));
  const all = box.querySelector('[data-cpall]'); if (all) all.onclick = () => copyText(rows.map(polText).join('\n\n'), `${rows.length}건을 복사했어요`);
}
/* 계약관리 '보장 보기' — 메리츠 동의(90일) 동안 계약 한 건의 보장을 바로 봄
   · 메리츠 보장분석은 지점 PC가 읽어 이 폰으로만 열리게 잠가 보냄 (보장분석 도구와 같은 요청 db/041, 서버에 보장 내용 안 남음)
   · 받은 보장은 보장분석 도구의 '이 폰에 저장된 고객'에 들어가 동의 끝날 때까지 이 폰에만 둠 → 다음엔 PC 안 거치고 바로 보임
   · 동의가 끝난 날이 지나면 보여 주지 않고 다시 불러오게 함 */
const pcovName = (x) => String(x.insured_name || x.contractor_name || '').trim();
function pcovFind(name){
  const today = iso(new Date());
  return bjLoad().list.filter(c => c.name === name && c.mzUntil && c.mzUntil >= today && c.contracts.some(k => k.side === 'old'))
    .sort((a, b) => String(b.mzAt || '').localeCompare(String(a.mzAt || '')))[0] || null;
}
const pcovCached = (x) => !!pcovFind(pcovName(x));
function pcovOpen(row){
  S.pcov = { row, name: pcovName(row), birth: '', req: null, all: false };
  let d = $('pcovSheet'); if (!d){ d = document.createElement('div'); d.id = 'pcovSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
  pcovDraw();
}
function pcovClose(){ clearTimeout(S.pcovT); S.pcov = null; $('pcovSheet')?.remove(); document.body.style.overflow = ''; }
function pcovCovHtml(c, hi){
  const life = c.kind === 'life';
  const cells = BOJANG.ITEMS.map(it => { const t = it.life && !life ? '' : BOJANG.cellText(it, (c.cov || {})[it.k]); return t ? [it.short || it.label, t] : null; }).filter(Boolean);
  return `<div style="border:1px solid ${hi ? 'var(--accent)' : 'var(--line)'};border-radius:12px;padding:12px;margin-bottom:8px">
    <div class="row-b"><b>${esc(c.ins || '')} <span class="muted" style="font-weight:500">${esc(c.product || '')}</span></b><span class="muted" style="white-space:nowrap;font-size:12.5px">${c.paidUp ? '납입 끝남' : '월 ' + won(BOJANG.premOf(c)) + '원'}</span></div>
    <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(c.full || '')}${c.start ? ' · ' + esc(c.start) + ' 가입' : ''}${c.end ? ' · ~' + esc(c.end) : ''}${c.term ? ' · ' + esc(c.term) : ''}</div>
    ${cells.length ? `<div class="grid2" style="margin-top:8px;gap:6px">${cells.map(([k, v]) => `<div style="background:var(--soft);border-radius:10px;padding:8px 10px"><div class="muted" style="font-size:11.5px">${esc(k)}</div><b style="font-size:14px;font-variant-numeric:tabular-nums">${esc(v)}</b></div>`).join('')}</div>`
      : '<div class="muted" style="font-size:12.5px;margin-top:8px">9가지 주요보장에 들어가는 담보가 없는 계약이에요.</div>'}
    ${c.note ? `<div class="muted" style="font-size:12px;margin-top:8px">비고: ${esc(c.note)}</div>` : ''}</div>`;
}
function pcovDraw(){
  const d = $('pcovSheet'), P = S.pcov; if (!d || !P) return;
  const r = P.row, cu = pcovFind(P.name), copy = `<div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
  const head = `<div class="mzc-top"><button class="mzc-back" id="pcovX" data-close>이전</button><b>보장 보기</b></div>`;
  const pol = `<div class="card" style="margin-bottom:12px">${polHead(r)}</div>`;
  let h;
  if (cu){
    const olds = cu.contracts.filter(c => c.side === 'old'), i = BOJANG.matchPolicy(r, olds), me = i >= 0 ? olds[i] : null;
    const rest = olds.filter((_, j) => j !== i);
    h = head + `<div class="mzc-body">${pol}
      <div class="muted" style="font-size:12px;margin:0 2px 8px">${esc(cu.name)} 님 메리츠 동의 <b style="color:var(--text)">${esc(cu.mzUntil.replace(/-/g, '.'))}</b>까지 · ${esc(String(cu.mzAt || '').slice(5, 16).replace('T', ' ').replace('-', '.'))} 읽음 · 이 폰에만 저장</div>
      ${me ? `<div style="font-weight:700;font-size:14px;margin:4px 2px 8px">이 계약의 보장</div>${pcovCovHtml(me, true)}`
        : `<div class="card" style="font-size:13px">메리츠 보장분석에서 이 계약을 찾지 못했어요 (보험사·계약일이 다르게 나와요). 아래 전체 계약에서 확인해 주세요.</div>`}
      <details${me && !P.all ? '' : ' open'} id="pcovAll" style="margin-top:12px"><summary style="font-weight:700;font-size:14px;cursor:pointer">${me ? '이 고객의 다른 계약' : '이 고객의 전체 계약'} ${rest.length}건</summary><div style="margin-top:8px">${rest.map(c => pcovCovHtml(c)).join('') || '<div class="muted">없어요</div>'}</div></details>
      <div style="display:flex;gap:8px;margin-top:12px"><button class="btn ghost" id="pcovAgain" style="flex:1">다시 불러오기</button><button class="btn" id="pcovBj" style="flex:1">보장분석에서 열기</button></div>
      <button class="btn ghost block" id="pcovEst" style="margin-top:8px">병원서류로 예상 보험금 계산</button>
      ${copy}</div>`;
  } else {
    const st = P.req ? ((S.bjMzSt || {})[P.req.id] || {}) : {};
    const busy = P.req && !['fail', 'no_consent', 'gone'].includes(st.status);
    const msg = !P.req ? '' : st.status === 'no_consent' ? '메리츠 동의가 없거나 끝났어요. 업무 탭 \'메리츠 동의서\'로 먼저 동의를 받아 주세요.'
      : st.status === 'fail' ? '못 읽었어요: ' + esc(st.msg || '알 수 없음') : st.status === 'gone' ? '시간이 지나 요청이 사라졌어요. 다시 눌러 주세요.'
      : st.status === 'working' ? '메리츠 보장분석을 읽는 중이에요 (보통 1~2분)' : `PC에 요청했어요${st.ahead ? ' · 앞에 ' + st.ahead + '건' : ''}. 이 화면을 열어 두면 바로 보여요.`;
    const who = r.insured_name && r.contractor_name && r.insured_name !== r.contractor_name;
    h = head + `<div class="mzc-body">${pol}
      <div class="card"><b style="font-size:14px">메리츠 보장분석에서 불러오기</b>
        <div class="muted" style="font-size:12px;margin-top:4px">메리츠 동의가 들어간 고객이면(동의 후 90일), 지점 PC가 메리츠 보장분석을 읽어 이 계약의 보장을 보여 줘요. 이름·생년월일은 암호화해서 PC로만 가고, 받은 보장은 이 폰에만 동의 기간 동안 둬요.</div>
        ${who ? `<div class="seg" style="margin:10px 0 0"><button data-pcovw="i" class="${P.name === r.insured_name ? 'on' : ''}">피보험자 ${esc(r.insured_name)}</button><button data-pcovw="c" class="${P.name === r.contractor_name ? 'on' : ''}">계약자 ${esc(r.contractor_name)}</button></div>` : ''}
        <div style="display:flex;gap:8px;align-items:end"><div style="flex:1"><label style="margin:8px 0 4px">${esc(P.name)} 님 생년월일 6자리</label><input id="pcovBirth" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="예: 900101" value="${esc(P.birth)}"${busy ? ' disabled' : ''} /></div><button class="btn" id="pcovGo" style="margin-bottom:2px"${busy ? ' disabled' : ''}>${busy ? '읽는 중' : '불러오기'}</button></div>
        ${msg ? `<div style="font-size:12.5px;margin-top:8px;color:${['fail', 'no_consent'].includes(st.status) ? 'var(--bad)' : 'var(--accent)'};font-weight:600">${msg}</div>` : ''}
        ${st.status === 'no_consent' ? '<button class="btn ghost block" id="pcovMzc" style="margin-top:10px">메리츠 동의 요청 만들기</button>' : ''}</div>
      ${copy}</div>`;
  }
  d.innerHTML = h;
  $('pcovX').onclick = pcovClose;
  d.querySelectorAll('[data-pcovw]').forEach(b => b.onclick = () => { P.name = b.dataset.pcovw === 'i' ? r.insured_name : r.contractor_name; P.req = null; pcovDraw(); });
  const all = $('pcovAll'); if (all) all.ontoggle = () => { P.all = all.open; };
  const again = $('pcovAgain'); if (again) again.onclick = () => { const c = pcovFind(P.name); if (c){ c.mzUntil = ''; bjSave(); } P.birth = c?.birth6 || ''; P.req = null; pcovDraw(); };
  const pe = $('pcovEst'); if (pe) pe.onclick = () => { const id = cu.id; pcovClose(); estOpen(id); };
  const bj = $('pcovBj'); if (bj) bj.onclick = () => { const B = bjLoad(); B.cur = cu.id; B.tab = 'diag'; B.open = null; pcovClose(); menuGo({ tab: 'tools' }, ['보장분석', null, null, '#bojangBox']); };
  const mz = $('pcovMzc'); if (mz) mz.onclick = () => { pcovClose(); menuGo({ tab: 'tools' }, ['메리츠 동의서', null, null, '#mzcBox']); setTimeout(() => window.mzcOpen?.(), 400); };
  const bi = $('pcovBirth'); if (bi) bi.oninput = () => { P.birth = bi.value.replace(/\D/g, ''); };
  const go = $('pcovGo'); if (go) go.onclick = async () => {
    const birth = (P.birth || '').replace(/\D/g, '');
    if (birth.length !== 6) return toast('생년월일 6자리를 넣어 주세요 (예: 900101)');
    if (!SEAL.ok()) return toast('이 브라우저는 암호화를 지원하지 않아요. 크롬·사파리 최신 버전으로 열어 주세요');
    go.disabled = true;
    try { P.req = await bjMzSend(P.name, birth); pcovDraw(); } catch (e) { go.disabled = false; toast(e.message || String(e)); }
  };
  clearTimeout(S.pcovT);
  if (!cu && P.req) S.pcovT = setTimeout(pcovPoll, 2000);
}
async function pcovPoll(){
  const P = S.pcov; if (!P || !P.req || !$('pcovSheet')) return;
  const req = P.req;
  const st = (S.bjMzSt || {})[req.id] || {};
  if (['fail', 'no_consent', 'gone'].includes(st.status)) return;
  const demo = () => { const x = bjMzDemo({ name: P.name }); x['계약'][2] = { ...x['계약'][2], ins: P.row.insurer, start: String(P.row.contract_date || '').replace(/-/g, '.'), premium: P.row.premium }; return x; };
  const { changed, result } = await bjMzTick(req, demo);
  if (S.pcov !== P || P.req !== req) return;
  if (result){
    const m = BOJANG.fromMeritz(result), B = bjLoad();
    let cu = B.list.find(c => c.name === P.name && c.birth6 === P.birth);
    if (!cu){ cu = { id: bjId(), name: P.name, contracts: [] }; B.list.push(cu); }
    cu.contracts = cu.contracts.filter(c => c.side !== 'old');
    m.contracts.forEach(c => cu.contracts.push({ id: bjId(), ...c }));
    if (m.birth) cu.birth = m.birth; if (m.gender) cu.gender = m.gender;
    cu.birth6 = P.birth; cu.mzUntil = String(result['동의만료'] || '').slice(0, 10); cu.mzAt = new Date().toISOString(); cu.mz = null;
    const keep = B.cur; B.cur = cu.id; bjSave(); B.cur = keep;
    if (!cu.mzUntil) toast('동의 기간을 못 받아서 이번만 보여 줘요');
    P.req = null; if (!cu.mzUntil){ cu.mzUntil = iso(new Date()); bjSave(); }
    return pcovDraw();
  }
  if (changed) return pcovDraw();
  S.pcovT = setTimeout(pcovPoll, 2000);
}
/* 계약 한 건을 카톡·문자·메모에 붙여넣기 좋은 글로 */
function polText(x){
  const kind = { life: '생보', damage: '손보', auto: '자동차', general: '일반' }[x.kind] || '';
  return [
    `계약자: ${x.contractor_name || '-'}`,
    `피보험자: ${x.insured_name || x.contractor_name || '-'}`,
    `보험사: ${x.insurer || '-'}${kind ? ' (' + kind + ')' : ''}`,
    `상품명: ${x.product || '-'}`,
    `보험료: ${won(x.premium)}원`,
    `계약일: ${x.contract_date || x.receipt_date || '-'}`,
    `증권번호: ${x.policy_no || '-'}`,
    `상태: ${x.status || '-'}${x.paid_count != null ? ' · 납입 ' + x.paid_count + '회' : ''}${x.unpaid_count ? ' · 미납 ' + x.unpaid_count + '회' : ''}`,
  ].join('\n');
}
async function copyText(text, msg){
  try { await navigator.clipboard.writeText(text); return toast(msg || '복사했어요'); } catch (_) {}
  const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} ta.remove();
  toast(ok ? (msg || '복사했어요') : '복사가 안 됐어요. 길게 눌러 직접 복사해 주세요');
}
function procCard(g, st){
  const chips = st.map(({ s, ps, left, done, dl }) => {
    const part = left.length && left.length < ps.length ? ` <small>${ps.length - left.length}/${ps.length}</small>` : '';
    return `<button class="chip ${done ? 'done' : dl != null && dl < 0 ? 'late' : ''}" data-step="${s.k}" data-pids="${ps.map(x => x.id).join(',')}">${done ? ic('check', 13) + ' ' : ''}${s.label}${done ? ` <small>${done.slice(5)}</small>` : dl != null ? ` <small>${dl >= 0 ? 'D-' + dl : (-dl) + '일 지남'}</small>` : part}</button>`;
  }).join('');
  const late = st.some(x => x.late);
  if (g.length === 1) return `<div class="card ${late ? 'warn' : ''}">${polHead(g[0])}<div class="chips steps">${chips}</div></div>`;
  const tot = g.reduce((a, x) => a + Number(x.premium || 0), 0);
  return `<div class="card ${late ? 'warn' : ''}"><div class="row-b"><b class="cust-link" data-cust="${esc(g[0].contractor_name || '')}">${esc(g[0].contractor_name || '-')}</b><span class="muted">계약 ${g.length}건 · ${won(tot)}원</span></div>
    <div class="pg-list">${g.map(x => `<div class="pg-item"><div class="row-b"><span class="pg-prod">${esc(x.product || '-')}</span><span class="muted" style="white-space:nowrap">${won(x.premium)}원</span></div>
      <div class="muted" style="font-size:12px">${esc(x.insurer)} · 계약 ${esc((x.contract_date || x.receipt_date || '').slice(2))}${x.insured_name && x.insured_name !== x.contractor_name ? ' · 피 ' + esc(x.insured_name) : ''} · 증권 <span style="font-variant-numeric:tabular-nums">${esc(x.policy_no || '-')}</span>${x.status && x.status !== '정상' ? ' · ' + esc(x.status) : ''}</div></div>`).join('')}</div>
    <div class="chips steps">${chips}</div></div>`;
}
/* 18회차 미만 = 유지율·환수에 바로 걸리는 계약 → 빨간 글씨 + 왼쪽 빨간 줄로 눈에 띄게 */
const under18 = (x) => x.paid_count != null && Number(x.paid_count) < 18;
const paidTxt = (x) => under18(x)
  ? `<b style="color:var(--bad);font-size:13px">납입 ${x.paid_count}회 · 18회 미만</b><span class="muted" style="font-size:12px">${x.last_paid_month ? ' · 최종 ' + esc(x.last_paid_month) : ''}</span>`
  : `<span class="muted" style="font-size:12px">납입 ${x.paid_count ?? '-'}회${x.last_paid_month ? ' · 최종 ' + esc(x.last_paid_month) : ''}</span>`;
const u18Style = (x) => under18(x) ? 'border-left:4px solid var(--bad);' : '';
const lapseOrder = (a, b) => under18(b) - under18(a) || (b.unpaid_count || 0) - (a.unpaid_count || 0);   // 18회 미만 먼저
function lapseCard(x){
  const n = x.unpaid_count || 0;
  const tag = x.status === '실효' ? '<span class="tag red">실효 · 부활 안내</span>' : n >= 2 ? '<span class="tag red">실효 예정</span>' : '<span class="tag t-warn">미납 ' + n + '회</span>';
  return `<div class="card" style="${u18Style(x)}">${polHead(x)}<div style="margin-top:6px">${tag} ${paidTxt(x)}</div></div>`;
}
async function toggleStep(pids, k){
  if (!mine()) return toast('다른 사람 화면은 보기만 할 수 있어요');
  const W = S.work; if (!W) return;
  const today = iso(new Date());
  const undo = pids.every(id => stepDate(W.D[id], k));   // 모두 완료 → 다시 누르면 모두 취소
  const ids = undo ? pids : pids.filter(id => !stepDate(W.D[id], k));
  const prev = Object.fromEntries(ids.map(id => [id, W.D[id]]));
  const rows = ids.map(id => { const d = W.D[id];
    const row = { member_id: W.secAll ? (W.P.find(p => p.id === id)?.owner_id || S.me.id) : S.me.id, policy_id: id, checks: { ...(d?.checks || {}) }, delivered_at: d?.delivered_at || null, monitored_at: d?.monitored_at || null };
    if (k === 'deliver') row.delivered_at = undo ? null : today;
    else if (k === 'monitor') row.monitored_at = undo ? null : today;
    else if (undo) delete row.checks[k]; else row.checks[k] = today;
    return row; });
  rows.forEach(r => { W.D[r.policy_id] = { ...(W.D[r.policy_id] || {}), ...r }; });
  drawWork();   // 서버 응답을 기다리지 않고 바로 표시
  const { error } = await sb.from('deliveries').upsert(rows, { onConflict: 'policy_id' });
  if (error){ Object.assign(W.D, prev); ids.forEach(id => { if (!prev[id]) delete W.D[id]; }); drawWork(); return toast('저장 실패: ' + error.message); }
  toast(undo ? '취소했어요' : ids.length > 1 ? `${ids.length}건 함께 완료!` : '완료!');
}

/* 지점 랭킹 · MVP */
async function viewRank(){
  const v = $('view');
  const pkeys = [['week0', '이번 주'], ['week1', '지난 주'], ['month0', '이번 달'], ['month1', '지난 달'], ['q0', '이번 분기'], ['year0', '올해'], ['pick', '날짜 지정']];
  /* ASM·진급경쟁전은 2026-12-04 서정원 요청으로 뺌. MVP 문구는 지점 관리(운영자·지점장)·총무만 */
  const views = [['fc', '개인(FC·SM)'], ['sm', 'SM(팀)'], ['rookie', '신입'], ['w3', '3W'], ...(canMvp() ? [['mvp', 'MVP 문구']] : [])];
  if (!views.some(([k]) => k === S.rankView)) S.rankView = 'fc';
  S._rvSeen = S.rankView;
  const rg = periodRange(S.period);
  v.innerHTML = `${tabSeg()}<div class="card">
      <div class="seg">${views.map(([k, l]) => `<button data-v="${k}" class="${S.rankView === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="rk-period"><div class="rk-plabel">기간</div><div class="seg seg-sm">${pkeys.map(([k, l]) => `<button data-p="${k}" class="${S.period === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${S.period === 'pick' ? pickHtml() : ''}
      <div class="muted">${rg.label} · ${rg.from} ~ ${rg.to} · 생보 정상+미결 · 접수일 기준 <span id="snapTag"></span></div></div>
    <div class="card" id="rankBody"><div class="empty loading">불러오는 중…</div></div>`;
  v.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { S.period = b.dataset.p; viewRank(); });
  v.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { S.rankView = b.dataset.v; viewRank(); });
  if (S.period === 'pick') bindPick(viewRank);
  const body = $('rankBody');
  if (rg.kind === 'month' || rg.kind === 'week') sb.from('rank_snapshots').select('kind,created_at').eq('period_from', rg.from).then(({ data }) => {
    const f = (data || []).find(x => x.kind === 'monthly_final'), m = (data || []).find(x => x.kind === (rg.kind === 'week' ? 'weekly' : 'monthly'));
    const el = $('snapTag'); if (!el) return;
    el.innerHTML = f ? `<span class="tag t-ok">확정 ${new Date(f.created_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}</span>` : m ? `<span class="tag t-sub">발표 ${new Date(m.created_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}</span>` : '';
  });
  if (S.rankView === 'sm'){
    const { data } = await sb.rpc('perf_team', { p_from: rg.from, p_to: rg.to });
    const rows = (data || []).sort((a, b) => b.canp - a.canp || b.cnt - a.cnt);
    body.innerHTML = rankTable(rows.map(r => ({ name: `${r.team} ${r.sm_name || ''}`, sub: `팀원 ${r.members}명`, ...r })), false, rows.reduce((a, r) => ({ cnt: a.cnt + r.cnt, cmip: a.cmip + Number(r.cmip), canp: a.canp + Number(r.canp) }), { cnt: 0, cmip: 0, canp: 0 }));
    return;
  }
  if (S.rankView === 'asm'){
    const { data } = await sb.rpc('perf_asm', { p_from: rg.from, p_to: rg.to });
    const rows = (data || []).sort((a, b) => b.canp - a.canp || b.cnt - a.cnt);
    body.innerHTML = rows.length ? rankTable(rows.map(r => ({ name: r.asm_name, sub: `${r.team || ''} · 팀원 ${r.members}명`, ...r }))) : '<div class="empty">ASM으로 지정된 사람이 없어요. 팀원 관리에서 지정하세요.</div>';
    return;
  }
  if (S.rankView === 'w3'){
    const { data: d3 } = await sb.rpc('three_w_board'); const data = (d3 || []).filter(x => x.grade !== '교육생');
    const rows = (data || []).filter(r => r.grade !== 'BM').map(r => ({ ...r, a: window.SEC?.w3Award ? SEC.w3Award(r) : {} })).sort((a, b) => b.streak - a.streak || b.this_week - a.this_week || b.best - a.best);
    const fresh = rows.filter(r => r.a.fresh), me3 = rows.find(r => r.member_id === S.me.id);
    body.innerHTML = `<div class="muted" style="margin-bottom:8px">1만원 이상 계약 주(월~일, 계약일 기준) 3건 연속 · 기간 선택과 상관없이 오늘 기준 · 25·50·75·100주에 시상</div>`
      + (fresh.length ? `<div class="exp-note" style="margin:0 0 10px">이번 3W 시상 <b>${fresh.map(r => `${esc(r.name)} ${r.a.m}주`).join(', ')}</b></div>` : '')
      + (me3?.a.next && me3.a.done > 0 ? `<div class="muted" style="margin:0 0 8px">나는 ${me3.a.done}주 연속 · ${me3.a.next}주 시상까지 ${me3.a.next - me3.a.done}주</div>` : '') + (rows.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>이름</th><th class="num">연속</th><th class="num">이번 주</th><th class="num">최고</th></tr></thead><tbody>${rows.map((r, i) => `<tr class="${r.member_id === S.me.id ? 'me' : ''}"><td><span class="rank r${i + 1}">${i + 1}</span></td><td><b>${esc(r.name)}</b><div class="muted" style="font-size:11px">${esc(r.team || '')}</div></td><td class="num"><b>${r.streak}주</b>${r.a.m ? `<div><span class="tag ${r.a.fresh ? 't-ok' : 't-sub'}">${r.a.m}주 달성</span></div>` : ''}</td><td class="num">${r.this_week}/3</td><td class="num">${r.best}주</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">아직 데이터가 없어요.</div>');
    return;
  }
  const all = await perf(rg);
  if (S.rankView === 'mvp'){ body.innerHTML = mvpHtml(rg, all); bindCopy(); return; }
  if (S.rankView === 'promo'){ body.innerHTML = promoHtml(all); body.querySelectorAll('[data-ps]').forEach(b => b.onclick = () => { S.promoSort = b.dataset.ps; body.innerHTML = promoHtml(all); viewRankRebind(body, all); }); return; }
  let rows = all.filter(r => r.grade !== 'BM');
  if (S.rankView === 'rookie') rows = rows.filter(r => r.rookie);
  rows.sort((a, b) => b.canp - a.canp || b.cnt - a.cnt);
  const myI = rows.findIndex(r => r.member_id === S.me.id);
  const myLine = myI >= 0 ? `<div class="exp-note" style="margin:0 0 10px">${rg.label} 내 순위 <b>${myI + 1}위</b> / ${rows.length}명 · ${rows[myI].cnt}건 · CANP ${won(rows[myI].canp)}${myI > 0 ? ` · 한 등 위까지 CANP ${won(Math.max(0, rows[myI - 1].canp - rows[myI].canp))}` : ''}</div>` : '';
  body.innerHTML = rows.length ? myLine + rankTable(rows.map(r => ({ ...r, sub: [r.team, r.grade !== 'FC' ? r.grade : '', S.rankView === 'rookie' && r.introducer ? `도입 ${r.introducer}` : ''].filter(Boolean).join(' · ') })), true)
    : `<div class="empty">${S.rankView === 'rookie' ? '신입으로 지정된 사람이 없어요.' : '아직 데이터가 없어요.'}</div>`;
}
/* 진급경쟁전: ASM 한 명 + 그 산하 FC들끼리 생보 건수·생보 CANP 순위 */
function promoHtml(all){
  S.promoSort = S.promoSort || 'canp';
  const asms = all.filter(r => r.grade === 'ASM');
  if (!asms.length) return '<div class="empty">ASM으로 지정된 사람이 없어요. 팀원 관리에서 직급을 ASM으로 바꾸고, FC의 "소속 ASM"을 지정해 주세요.</div>';
  const key = S.promoSort, other = key === 'canp' ? 'cnt' : 'canp';
  const rankBy = (rows, k) => { const sorted = [...rows].sort((a, b) => Number(b[k]) - Number(a[k])); const m = {}; sorted.forEach((r, i) => { m[r.member_id] = i + 1; }); return m; };
  return `<div class="seg" style="margin-bottom:6px">${[['canp', '생보 CANP 순'], ['cnt', '생보 건수 순']].map(([k, l]) => `<button data-ps="${k}" class="${key === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="muted" style="margin-bottom:10px">ASM과 산하 FC들끼리 순위예요. 위에서 기간을 고를 수 있어요 (이번 분기 추천).</div>` +
    asms.sort((a, b) => a.name.localeCompare(b.name)).map(a => {
      const group = [a, ...all.filter(r => r.asm_id === a.member_id && r.member_id !== a.member_id)];
      const rc = rankBy(group, 'canp'), rn = rankBy(group, 'cnt');
      const rows = [...group].sort((x, y) => Number(y[key]) - Number(x[key]) || Number(y[other]) - Number(x[other]));
      const top = rows[0];
      return `<div class="stat-box" style="background:#fff;margin-bottom:12px"><div class="row-b"><b>${esc(a.name)} ASM 그룹</b><span class="sub">${esc(a.team || '')} · ${group.length}명</span></div>
        <div class="scroll" style="margin-top:6px"><table><thead><tr><th>#</th><th>이름</th><th class="num">생보 건수</th><th class="num">생보 CANP</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="${r.member_id === S.me.id ? 'me' : ''}"><td><span class="rank r${i + 1}">${i + 1}</span></td><td>${esc(r.name)}${r.grade === 'ASM' ? ' <span class="tag t-warn">ASM</span>' : ''}</td>
          <td class="num">${r.cnt}건 <span class="sub">(${rn[r.member_id]}위)</span></td><td class="num">${won(r.canp)} <span class="sub">(${rc[r.member_id]}위)</span></td></tr>`).join('')}
        </tbody></table></div>
        ${group.length < 2 ? '<div class="foot">산하 FC가 아직 없어요. 팀원 관리에서 FC의 "소속 ASM"을 지정해 주세요.</div>'
          : top.grade === 'ASM' ? `<div class="foot">ASM <b>${esc(a.name)}</b>이 1위예요.</div>` : `<div class="foot"><b>${esc(top.name)}</b>님이 ASM보다 앞서고 있어요.</div>`}</div>`;
    }).join('');
}
function viewRankRebind(body, all){ body.querySelectorAll('[data-ps]').forEach(b => b.onclick = () => { S.promoSort = b.dataset.ps; body.innerHTML = promoHtml(all); viewRankRebind(body, all); }); }
/* 랭킹 '날짜 지정': 단위(주·월·분기·기간) + 날짜, ◀ ▶ 로 이전·다음 */
function pickHtml(){
  if (!S.pick) periodRange('pick'); const pk = S.pick;
  const units = [['week', '주'], ['month', '월'], ['quarter', '분기'], ['range', '기간']];
  return `<div class="pick">
    <div class="seg seg-pill" style="display:inline-flex;margin:0 0 8px">${units.map(([k, l]) => `<button data-pu="${k}" class="${pk.unit === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${pk.unit === 'range'
      ? `<div class="grid2"><div><label style="margin-top:0">시작</label><input type="date" id="pkFrom" value="${pk.from}" /></div><div><label style="margin-top:0">끝</label><input type="date" id="pkTo" value="${pk.to}" /></div></div>`
      : `<div style="display:flex;gap:6px;align-items:center"><button class="btn small ghost" id="pkPrev" aria-label="이전">◀</button>
          <input type="${pk.unit === 'month' ? 'month' : 'date'}" id="pkDate" value="${pk.unit === 'month' ? pk.date.slice(0, 7) : pk.date}" style="flex:1" />
          <button class="btn small ghost" id="pkNext" aria-label="다음">▶</button></div>
         <div class="sub" style="margin-top:4px">${pk.unit === 'week' ? '고른 날짜가 들어 있는 주(화~월)' : pk.unit === 'quarter' ? '고른 날짜가 들어 있는 분기' : ''}</div>`}
  </div>`;
}
function bindPick(redraw){
  const pk = S.pick;
  document.querySelectorAll('[data-pu]').forEach(b => b.onclick = () => { pk.unit = b.dataset.pu; if (pk.unit === 'range' && pk.from === pk.to){ const d = new Date(pk.date + 'T00:00:00'); const end = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); pk.from = pk.date.slice(0, 8) + '01'; pk.to = end < iso(new Date()) ? end : iso(new Date()); } redraw(); });
  const step = (n) => { const d = new Date(pk.date + 'T00:00:00');
    if (pk.unit === 'week') d.setDate(d.getDate() + 7 * n); else if (pk.unit === 'month') d.setMonth(d.getMonth() + n, 1); else d.setMonth(d.getMonth() + 3 * n, 1);
    pk.date = iso(d); redraw(); };
  if ($('pkPrev')) $('pkPrev').onclick = () => step(-1);
  if ($('pkNext')) $('pkNext').onclick = () => step(1);
  if ($('pkDate')) $('pkDate').onchange = (e) => { const v = e.target.value; if (!v) return; pk.date = v.length === 7 ? v + '-01' : v; redraw(); };
  if ($('pkFrom')) $('pkFrom').onchange = (e) => { if (e.target.value){ pk.from = e.target.value; redraw(); } };
  if ($('pkTo')) $('pkTo').onchange = (e) => { if (e.target.value){ pk.to = e.target.value; redraw(); } };
}
function rankTable(rows, markMe = true, total){
  const medal = (i) => `<span class="rank r${i + 1}">${i + 1}</span>`;
  return `<div class="scroll"><table><thead><tr><th>#</th><th>이름</th><th class="num">건수</th><th class="num">CMIP</th><th class="num">CANP</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="${markMe && r.member_id === S.me.id ? 'me' : ''}"><td>${medal(i)}</td><td><b>${esc(r.name)}</b><div class="muted" style="font-size:11px">${esc(r.sub || '')}</div></td>
      <td class="num">${r.cnt}</td><td class="num">${won(r.cmip)}</td><td class="num"><b>${won(r.canp)}</b></td></tr>`).join('')}
    ${total ? `<tr><td></td><td><b>합계</b></td><td class="num"><b>${total.cnt}</b></td><td class="num"><b>${won(total.cmip)}</b></td><td class="num"><b>${won(total.canp)}</b></td></tr>` : ''}
    </tbody></table></div>`;
}
function topBy(rows, key){ const mx = Math.max(0, ...rows.map(r => Number(r[key]))); return mx > 0 ? rows.filter(r => Number(r[key]) === mx) : []; }
function mvpHtml(rg, all){
  const fcs = all.filter(r => r.grade !== 'BM' && r.grade !== 'SM');
  const teams = {}; all.forEach(r => { if (!r.team) return; const t = teams[r.team] ||= { team: r.team, sm: '', cnt: 0, canp: 0 }; t.cnt += r.cnt; t.canp += Number(r.canp); if (r.grade === 'SM') t.sm = r.name; });
  const sms = Object.values(teams).filter(t => t.sm);
  const fcCnt = topBy(fcs, 'cnt'), fcCanp = topBy(fcs, 'canp'), smCnt = topBy(sms, 'cnt'), smCanp = topBy(sms, 'canp');
  const nameFC = (r) => `${r.team} ${r.name}FC`, nameSM = (t) => `${t.team} ${t.sm}SM`;
  const list = (arr, f) => arr.length ? arr.map(f).join(', ') : '해당 없음';
  let txt;
  if (rg.kind === 'week'){
    txt = `${rg.label} MVP 입니다.\n\n` +
      `FC 건수   1등 ${list(fcCnt, r => `${nameFC(r)} (${r.cnt}건)`)}\n` +
      `FC CANP 1등 ${list(fcCanp, r => `${nameFC(r)} (${won(r.canp)})`)}\n\n` +
      `SM 건수   1등 ${list(smCnt, t => `${nameSM(t)} (${t.cnt}건)`)}\n` +
      `SM CANP 1등 ${list(smCanp, t => `${nameSM(t)} (${won(t.canp)})`)}`;
  } else {
    txt = `${rg.label} MONTHLY\n\n` +
      `FC 건수 MONTHLY -  ${list(fcCnt, r => `${r.team} ${r.name} FC`)}\n` +
      `FC CANP MONTHLY - ${list(fcCanp, r => `${r.team} ${r.name} FC`)}\n\n` +
      `SM 건수 MONTHLY -  ${list(smCnt, t => `${t.team} ${t.sm} SM`)}\n` +
      `SM CANP MONTHLY - ${list(smCanp, t => `${t.team} ${t.sm} SM`)}`;
  }
  return `<h2>${rg.kind === 'week' ? '위클리' : '먼슬리'} MVP</h2><div class="mvp" id="mvpText">${esc(txt)}</div>
    <button class="btn block" id="copyMvp">문구 복사 (카톡에 붙여넣기)</button>
    <div class="muted" style="margin-top:8px">동점이면 모두 표시해요. FC 순위에는 SM·BM이 빠지고, SM 실적은 팀 전원 합계예요.</div>`;
}
function bindCopy(){ const b = $('copyMvp'); if (b) b.onclick = async () => { try { await navigator.clipboard.writeText($('mvpText').textContent); toast('복사했어요'); } catch { toast('길게 눌러 직접 복사해 주세요'); } }; }

/* ---------------- 공지·업데이트 ----------------
   패치노트(kind patch)는 새 버전을 처음 열 때 한 번 팝업 · 내 정보 › 공지·업데이트에 모두 모임
   운영자·지점장: 공지 쓰기 (대상: 전원 / SM·관리자 / 팀) + 폰 알림 */
function appVerShow(){   // 폰이 실제로 받은 화면 버전(서비스워커 캐시 이름) 보여 주기
  try { caches.keys().then(ks => { const k = ks.filter(x => /^powerfc-v/.test(x)).sort().pop(); const el = $('appVer'); if (k && el) el.textContent = '파워지점 ' + k.replace('powerfc-', ''); }).catch(() => {}); } catch (_) {}
}
const SEEN_KEY = 'pf_seen_patch', APP_VER = 'v5.9';   // 패치노트·의견에 붙는 큰 버전. 화면 아래 표시는 실제 받은 화면 파일 버전(sw.js VERSION)으로
const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
function noticeBody(n){
  return String(n.body || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^(NEW|UP|FIX)\s+(.*)$/);
    return m ? `<div class="nt-line"><span class="nt-b nt-${m[1].toLowerCase()}">${m[1]}</span><span>${esc(m[2])}</span></div>` : `<div class="nt-line"><span>${esc(l)}</span></div>`; }).join('');
}
function showNotice(n){
  document.getElementById('ntModal')?.remove();
  const d = document.createElement('div'); d.id = 'ntModal'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="nt-top">${n.kind === 'patch' ? `<span class="nt-tag">UPDATE ${esc(n.version || '')}</span>` : '<span class="nt-tag nt-tag2">공지</span>'}<span class="sub">${esc(String(n.created_at || '').slice(0, 10).replace(/-/g, '.'))}</span></div>
    <h2 style="margin:6px 0 14px">${esc(n.title)}</h2><div>${noticeBody(n)}</div>
    ${n.link ? `<a class="btn ghost block" style="margin-top:14px;text-align:center" href="${esc(n.link)}" target="_blank" rel="noopener">자세히 보기</a>` : ''}
    <button class="btn block" id="ntOk" style="margin-top:10px">확인</button></div>`;
  document.body.appendChild(d);
  const close = () => { if (n.kind === 'patch') lsSet(SEEN_KEY, n.id); d.remove(); };
  $('ntOk').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  noticeAckBtn(n).catch(() => {});
}
async function noticeBoot(openId){
  if (openId){ const { data } = await sb.from('notices').select('*').eq('id', openId).maybeSingle(); if (data) return showNotice(data); }
  const { data } = await sb.from('notices').select('*').eq('kind', 'patch').order('created_at', { ascending: false }).limit(1);
  const n = data && data[0]; if (n && lsGet(SEEN_KEY) !== n.id) showNotice(n);
}
async function renderNoticeCard(){
  const box = $('noticeCard'); if (!box) return;
  const { data } = await sb.from('notices').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(15);
  if (!$('noticeCard')) return;
  const list = data || []; const bm = isBranch();
  box.innerHTML = `<div class="card"><div class="card-h"><h2>공지·업데이트</h2><span class="sub">${list.length}개</span></div>
    ${list.map(n => `<div class="exp-item" data-nt="${n.id}" style="cursor:pointer"><div><div class="t1">${n.pinned ? '[고정] ' : ''}${esc(n.title)}</div><div class="t2">${n.kind === 'patch' ? `업데이트 ${esc(n.version || '')}` : '공지'} · ${esc(String(n.created_at).slice(5, 10).replace('-', '.'))}${bm ? ` · ${n.audience === 'all' ? '전원' : n.audience === 'managers' ? 'SM·관리자' : esc((S.teams.find(t => 'team:' + t.id === n.audience) || {}).name || '팀')}${n.pushed_at ? ' · 알림 보냄' : ''}` : ''}</div></div>
      ${bm ? `<button class="icon-btn" data-ntdel="${n.id}" aria-label="삭제">${ic('x')}</button>` : ''}</div>`).join('') || '<div class="empty">아직 공지가 없어요.</div>'}
    ${bm ? `<details style="margin-top:12px"><summary class="sub">새 공지 쓰기</summary>
      <label>종류</label><select id="ntKind"><option value="notice">공지</option><option value="patch">업데이트(패치노트)</option></select>
      <label>제목</label><input id="ntTitle" placeholder="예: 12월 위클리 시상 안내" />
      <label>내용 <span class="sub">— 한 줄에 하나. NEW·UP·FIX 로 시작하면 배지가 붙어요</span></label><textarea id="ntBody" rows="5"></textarea>
      <label>보여 줄 사람</label><select id="ntAud"><option value="all">전원</option><option value="managers">SM·관리자만</option>${S.teams.map(t => `<option value="team:${t.id}">${esc(t.name)}만</option>`).join('')}</select>
      <label>링크 (선택)</label><input id="ntLink" placeholder="https://" />
      <label class="switch-row" style="margin-top:10px"><span>폰 알림도 보내기</span><input type="checkbox" id="ntPush" checked /><i></i></label>
      <label class="switch-row"><span>확인 받기 <span class="sub">— 공지만. 안 누른 사람은 그 팀 SM에게 보여요</span></span><input type="checkbox" id="ntAck" checked /><i></i></label>
      <button class="btn block" id="ntSave" style="margin-top:10px">올리기</button></details>` : ''}</div>`;
  box.querySelectorAll('[data-nt]').forEach(el => el.onclick = (e) => { if (e.target.closest('[data-ntdel]')) return; const n = list.find(x => x.id === el.dataset.nt); if (n) showNotice(n); });
  if (!bm) return;
  box.querySelectorAll('[data-ntdel]').forEach(b => b.onclick = async () => { if (!confirm('이 공지를 지울까요?')) return; const { error } = await sb.from('notices').delete().eq('id', b.dataset.ntdel); if (error) return toast('삭제 실패: ' + error.message); toast('지웠어요'); renderNoticeCard(); });
  $('ntSave').onclick = async () => {
    const title = $('ntTitle').value.trim(), body = $('ntBody').value.trim(), link = $('ntLink').value.trim();
    if (!title) return toast('제목을 적어 주세요'); if (link && !/^https?:\/\//.test(link)) return toast('링크는 https:// 로 시작해야 해요');
    const kind = $('ntKind').value;
    const { data: n, error } = await sb.from('notices').insert({ kind, version: kind === 'patch' ? APP_VER : null, title, body, link: link || null, audience: $('ntAud').value, author_id: S.me.id, need_ack: kind === 'notice' && $('ntAck').checked }).select().single();
    if (error) return toast('저장 실패: ' + error.message);
    if ($('ntPush').checked){
      const { data: ss } = await sb.auth.getSession();
      const r = await fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'push_notice', notice_id: n.id }) }).then(r => r.json()).catch(e => ({ error: e.message }));
      toast(r.error ? '올렸어요 (알림 실패: ' + r.error + ')' : `올리고 ${r.ok || 0}개 폰에 알림을 보냈어요`);
    } else toast('올렸어요');
    renderNoticeCard();
  };
}

/* ---------------- 해피콜(모니터링) 미완료 ----------------
   총무: 보험사 리스트(엑셀 표)를 붙여넣거나 파일로 올림 → 증권번호로 FC 자동 배정 · 폰 알림
   FC: 계약관리 › 해피콜에서 확인 → '완료했어요' / 다음 리스트에서 빠지면 '확인 끝'
   SM: 우리 팀 › 해피콜에서 팀원별 진행 */
const HC_ST = { open: ['미완료', 't-warn'], self_done: ['완료했어요 (확인 대기)', 't-sub'], cleared: ['확인 끝', 't-ok'] };
const hcRes = (v) => { const s = String(v || '').trim(); if (!s) return ''; const c = /보완/.test(s) ? 'var(--bad)' : /미시도/.test(s) ? '#B7791F' : 'var(--sub)'; return `<b style="color:${c}">${esc(s)}</b>`; };
const kDeadline = (t) => { if (!t) return ''; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]}) ${d.getHours()}시${d.getMinutes() ? d.getMinutes() + '분' : ''}`; };
function hcCard(h, opts = {}){
  const fix = /보완/.test(`${h.c_result}${h.i_result}`);
  const late = h.status === 'open' && h.deadline && new Date(h.deadline) < new Date();
  return `<div class="card" style="${fix && h.status === 'open' ? 'border-left:4px solid var(--bad);' : ''}">
    <div class="row-b"><b>${esc(h.contractor || '-')}${h.insured && h.insured !== h.contractor ? ` <span class="sub">피 ${esc(h.insured)}</span>` : ''}</b><span class="tag ${HC_ST[h.status][1]}">${HC_ST[h.status][0]}</span></div>
    <div class="muted" style="font-size:12px">${esc(h.insurer)} · ${esc(h.product || '')}${h.contract_date ? ' · 계약 ' + esc(h.contract_date.slice(2)) : ''}</div>
    <div class="muted" style="font-size:12px">증권 <span style="user-select:all">${esc(h.policy_no)}</span>${h.app_no ? ` · 청약 ${esc(h.app_no)}` : ''}${opts.who ? ` · ${esc(opts.who)}` : ''}</div>
    <div style="margin-top:6px;font-size:13px">계약자 ${hcRes(h.c_result) || '-'} · 피보험자 ${hcRes(h.i_result) || '-'}</div>
    ${h.deadline && h.status !== 'cleared' ? `<div style="margin-top:4px;font-size:13px;${late ? 'color:var(--bad);font-weight:700' : ''}">마감 ${kDeadline(h.deadline)}${late ? ' · 지남' : ''}</div>` : ''}
    ${fix && h.status === 'open' ? `<div class="foot">보완요청은 인콜·모바일·예약콜로만 가능해요. 보완 내용은 총무님께 확인해 주세요.</div>` : ''}
    ${opts.mark && h.status !== 'cleared' ? `<button class="btn ${h.status === 'open' ? '' : 'ghost'} small" data-hcmark="${h.id}" data-done="${h.status === 'open' ? 1 : 0}" style="margin-top:10px">${h.status === 'open' ? '고객 안내 완료했어요' : '완료 취소'}</button>` : ''}
    ${opts.assign && !h.member_id ? `<div style="display:flex;gap:6px;margin-top:8px"><select data-hcfor="${h.id}" style="flex:1"><option value="">FC 고르기 (리스트: ${esc(h.fc_name || '-')})</option>${(opts.people || []).map(p => `<option value="${p.id}">${esc(p.name)} ${esc(p.grade)}</option>`).join('')}</select><button class="btn small" data-hcassign="${h.id}">배정</button></div>` : ''}
  </div>`;
}
function bindHc(root, reload){
  root.querySelectorAll('[data-hcmark]').forEach(b => b.onclick = async () => {
    const { error } = await sb.rpc('happycall_mark', { p_id: b.dataset.hcmark, p_done: b.dataset.done === '1' });
    if (error) return toast(error.message); toast(b.dataset.done === '1' ? '완료로 표시했어요. 다음 리스트에서 빠지면 확인 끝이에요' : '미완료로 돌렸어요'); reload();
  });
  root.querySelectorAll('[data-hcassign]').forEach(b => b.onclick = async () => {
    const sel = root.querySelector(`[data-hcfor="${b.dataset.hcassign}"]`); if (!sel.value) return toast('FC를 골라 주세요');
    const { error } = await sb.rpc('happycall_assign', { p_id: b.dataset.hcassign, p_member: sel.value }); if (error) return toast(error.message); toast('배정했어요'); reload();
  });
}
// 엑셀 표 → 행. 머리글 줄('증권번호'가 있는 줄)을 찾아 열 이름으로 맞춤
function parseHcRows(grid){
  const norm = (v) => String(v == null ? '' : v).replace(/\s/g, '');
  const hi = grid.findIndex(r => r.some(c => norm(c).includes('증권번호'))); if (hi < 0) return { rows: [], error: "'증권번호' 머리글 줄을 못 찾았어요. 머리글까지 같이 복사해 주세요" };
  const H = grid[hi].map(norm); const col = (f) => H.findIndex(f);
  const fcExact = col(h => ['모집FC', '모집인', 'FC명', '모집FC명', '설계사명', '모집자'].includes(h));
  const C = { fc: fcExact >= 0 ? fcExact : col(h => /FC|모집|설계사/.test(h) && !/코드|번호|사번/.test(h)), app_no: col(h => h.includes('청약서')), policy_no: col(h => h.includes('증권번호')), contract_date: col(h => h.includes('계약일')),
    contractor: col(h => h === '계약자' || h === '계약자명'), insured: col(h => h === '피보험자' || h === '피보험자명'),
    c_result: col(h => h.startsWith('계약자') && /모니터링|결과/.test(h)), i_result: col(h => h.startsWith('피보험자') && /모니터링|결과/.test(h)), product: col(h => h.includes('상품')) };
  const g = (r, k) => C[k] >= 0 ? String(r[C[k]] == null ? '' : r[C[k]]).trim() : '';
  const toDate = (s) => { const m = String(s).match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''; };
  const rows = grid.slice(hi + 1).map(r => ({ fc_name: g(r, 'fc'), app_no: g(r, 'app_no'), policy_no: g(r, 'policy_no').replace(/\s/g, ''), contract_date: toDate(g(r, 'contract_date')),
    contractor: g(r, 'contractor'), insured: g(r, 'insured'), c_result: g(r, 'c_result'), i_result: g(r, 'i_result'), product: g(r, 'product') })).filter(r => r.policy_no);
  return { rows };
}
async function readHcFile(file){
  if (/\.(csv|txt|tsv)$/i.test(file.name)){ const t = await file.text(); return t.split(/\r?\n/).map(l => l.split(l.includes('\t') ? '\t' : ',')); }
  if (!window.XLSX) await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' });
}
function hcUploadHtml(){
  const ins = (window.INSURERS || []).map(x => x[1]);
  const dl = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return iso(d) + 'T18:00'; })();
  return `<div class="card"><div class="card-h"><h2>해피콜 미완료 리스트 올리기</h2><span class="sub">총무·운영자·지점장</span></div>
    <label>보험사</label><input id="hcIns" list="hcInsList" value="${esc(S.hcIns || '미래에셋생명')}" /><datalist id="hcInsList">${ins.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <label>마감</label><input id="hcDl" type="datetime-local" value="${esc(S.hcDl || dl)}" />
    <label>안내문 <span class="sub">— FC 화면에 같이 보여요</span></label><textarea id="hcMemo" rows="3" placeholder="예: 인콜(1588-0220) 17시까지 가능 / 보완요청 건은 인콜·모바일·예약콜만 가능">${esc(S.hcMemo || '')}</textarea>
    <label>표 붙여넣기 <span class="sub">— 엑셀에서 머리글(모집FC·증권번호…)부터 끝까지 복사해서 붙여넣기</span></label><textarea id="hcPaste" rows="5" placeholder="모집FC	청약서번호	증권번호	계약일자	계약자	피보험자	계약자모니터링결과	피보험자모니터링결과	상품명"></textarea>
    <div style="display:flex;gap:6px;align-items:center;margin-top:8px"><span class="sub" style="flex:1">또는 엑셀·CSV 파일</span><input type="file" id="hcFile" accept=".xlsx,.xls,.csv,.txt" style="max-width:60%" /></div>
    <label class="switch-row" style="margin-top:10px"><span>해당 FC와 SM에게 폰 알림 보내기</span><input type="checkbox" id="hcPush" checked /><i></i></label>
    <button class="btn block" id="hcUp" style="margin-top:10px">올리기</button>
    <div class="foot">같은 보험사 리스트를 다시 올리면, 이번 리스트에서 빠진 계약은 '확인 끝'으로 바뀌어요. 사진(캡처)은 읽을 수 없어서 엑셀 표나 파일로 올려 주세요.</div>
    <div id="hcResult"></div></div>`;
}
function bindHcUpload(reload){
  $('hcUp').onclick = async () => {
    const insurer = $('hcIns').value.trim(), dlv = $('hcDl').value, memo = $('hcMemo').value.trim();
    if (!insurer) return toast('보험사를 적어 주세요');
    S.hcIns = insurer; S.hcDl = dlv; S.hcMemo = memo;
    let grid = null;
    try {
      if ($('hcFile').files[0]) grid = await readHcFile($('hcFile').files[0]);
      else if ($('hcPaste').value.trim()) grid = $('hcPaste').value.split(/\r?\n/).map(l => l.split('\t'));
    } catch (e) { return toast('파일을 못 읽었어요: ' + e.message); }
    if (!grid) return toast('표를 붙여넣거나 파일을 골라 주세요');
    const { rows, error: pe } = parseHcRows(grid); if (pe) return toast(pe); if (!rows.length) return toast('증권번호가 있는 줄이 없어요');
    if (!confirm(`${insurer} 해피콜 미완료 ${rows.length}건을 올릴까요?\n(지난 ${insurer} 리스트에서 빠진 건은 확인 끝으로 바뀌어요)`)) return;
    $('hcUp').disabled = true;
    const { data: r, error } = await sb.rpc('happycall_upload', { p_insurer: insurer, p_deadline: dlv ? new Date(dlv).toISOString() : null, p_memo: memo || null, p_rows: rows });
    $('hcUp').disabled = false;
    if (error) return toast('올리기 실패: ' + error.message);
    let pushTxt = '';
    if ($('hcPush').checked){
      const { data: ss } = await sb.auth.getSession();
      const p = await fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'push_happycall', insurer }) }).then(x => x.json()).catch(e => ({ error: e.message }));
      pushTxt = p.error ? ` · 알림 실패: ${esc(p.error)}` : ` · FC ${p.fc}명·SM ${p.sm}명에게 알림`;
    }
    $('hcPaste').value = ''; $('hcFile').value = '';
    toast(`올렸어요 — 새로 ${r.new} · 계속 ${r.kept} · 확인 끝 ${r.cleared}`);
    await reload();
    const box = $('hcResult'); if (box) box.innerHTML = `<div class="note" style="margin-top:10px">${r.rows}건 올림 · 새로 ${r.new} · 계속 미완료 ${r.kept} · 확인 끝 ${r.cleared}${pushTxt}${r.unmatched.length ? `<br><b style="color:var(--bad)">FC를 못 찾은 ${r.unmatched.length}건</b>은 아래 목록에서 직접 배정해 주세요 (${r.unmatched.map(u => esc(u.fc_name || u.policy_no)).join(', ')})` : ''}</div>`;
  };
}
// 우리 팀(SM) · 지점 관리 · 총무: 해피콜 목록
async function hubHC(){
  const h = $('hub'); if (!h) return;
  const canUp = isBranch() || S.me.can_sync;
  h.innerHTML = (canUp ? hcUploadHtml() : '') + '<div id="hcList"><div class="card"><div class="empty loading">불러오는 중…</div></div></div>';
  const reload = async () => {
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const [{ data, error }, people] = await Promise.all([
      sb.from('happycalls').select('*').or(`status.neq.cleared,cleared_at.gte.${since}`).order('deadline').order('contract_date', { ascending: false }).limit(1000),
      (isChongmu() ? wsPeople() : loadPeople()).catch(() => []),
    ]);
    const L = $('hcList'); if (!L) return;
    if (error) return (L.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
    const P = Object.fromEntries(people.map(p => [p.id, p]));
    const rows = data || []; S.hcFilter = S.hcFilter || 'open';
    const open = rows.filter(x => x.status === 'open'), selfd = rows.filter(x => x.status === 'self_done'), clr = rows.filter(x => x.status === 'cleared'), un = rows.filter(x => !x.member_id && x.status !== 'cleared');
    const show = S.hcFilter === 'open' ? open : S.hcFilter === 'self' ? selfd : S.hcFilter === 'un' ? un : clr;
    const groups = {}; show.forEach(x => { const p = P[x.member_id]; const k = x.member_id ? (p?.name || x.fc_name || '?') : '배정 안 됨'; (groups[k] = groups[k] || []).push(x); });
    const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
    L.innerHTML = `<div class="card"><div class="kpi"><div><b style="color:${open.length ? 'var(--bad)' : 'inherit'}">${open.length}</b><span>미완료</span></div><div><b>${selfd.length}</b><span>완료(확인 대기)</span></div><div><b>${clr.length}</b><span>확인 끝 (2주)</span></div></div>
        <div class="seg" style="margin-top:10px">${[['open', `미완료 ${open.length}`], ['self', `완료했어요 ${selfd.length}`], ['done', `확인 끝 ${clr.length}`], ...(un.length && canUp ? [['un', `배정 안 됨 ${un.length}`]] : [])].map(([k, l]) => `<button data-hf="${k}" class="${S.hcFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${keys.map(k => `<div class="card" style="padding-bottom:6px"><div class="card-h"><h2>${esc(k)}</h2><span class="sub">${groups[k].length}건${P[groups[k][0].member_id] ? ' · ' + esc((S.teams.find(t => t.id === P[groups[k][0].member_id].team_id) || {}).name || '') : ''}</span></div></div>
        ${groups[k].map(x => hcCard(x, { mark: true, assign: canUp, people: people.filter(p => p.active !== false) })).join('')}`).join('') || '<div class="card"><div class="empty">해당하는 건이 없어요.</div></div>'}`;
    L.querySelectorAll('[data-hf]').forEach(b => b.onclick = () => { S.hcFilter = b.dataset.hf; reload(); });
    bindHc(L, reload);
  };
  if (canUp) bindHcUpload(reload);
  return reload();
}

/* ---------------- 우리 팀 (SM) · 지점 관리 (지점장·운영자) ----------------
   SM: 리딩 · 팀 현황 · 실효·미납 · 유지율 · 팀원 목표 · 팀원(승인)
   지점장: 지점 현황 · 팀별 리딩 · 실효·미납 · 유지율 · 시책·CANP (인사는 운영자만)
   운영자(서정원): 지점 관리 + 팀원 목표 · 인사, 팀 고르는 칸 기본값은 본인 팀(3팀) */
function hubSecs(){
  if (isSec()) return [['status', '지점 현황'], ['ack', '확인 현황'], ['lapse', '실효·미납'], ['hc', '해피콜'], ['ret', '유지율']];
  if (isChongmu()) return [['status', '지점 현황'], ['cmp', '비교확인서'], ['lapse', '실효·미납'], ['ret', '유지율']];   // 총무: 영업조직 현황 보기
  if (!isBranch() && S.me.can_sync && S.me.grade !== 'SM') return [['hc', '해피콜'], ['cmp', '비교확인서'], ['canp', '시책·CANP']];   // 총무
  if (isBranch()) return [['status', '지점 현황'], ['ack', '확인 현황'], ['lead', '팀별 리딩'], ['funnel', '가망고객'], ['recruit', '리쿠르팅'], ['trainee', '교육생'], ['rookie', '신입 트랙'], ['hc', '해피콜'], ['cmp', '비교확인서'], ['lapse', '실효·미납'], ['ret', '유지율'], ['canp', '시책·CANP'], ['usage', '사용 현황'],
    ...(S.me.is_owner ? [['targets', '팀원 목표'], ['people', '인사'], ['feedback', '의견'], ['ws', '총무 화면']] : [])];
  return [['lead', '리딩'], ['ack', '확인 현황'], ['recruit', '리쿠르팅'], ['status', '팀 현황'], ['funnel', '가망고객'], ['trainee', '교육생'], ['rookie', '신입 트랙'], ['hc', '해피콜'], ['cmp', '비교확인서'], ['lapse', '실효·미납'], ['ret', '유지율'], ['targets', '팀원 목표'], ['people', '팀원']];
}
async function viewHub(){
  const secs = hubSecs();
  if (!secs.some(([k]) => k === S.hubSec)) S.hubSec = secs[0][0];
  if (isBranch() && !S.leadTeam) S.leadTeam = S.me.team_id || S.teams[0]?.id;
  const rcNew = S.hubSec === 'recruit' ? 0 : await rcNewCount().catch(() => 0);
  const fbNew = S.me.is_owner && S.hubSec !== 'feedback' ? await fbNewCount().catch(() => 0) : 0;
  /* 영업 관리 화면은 비슷한 칸끼리 묶어서 위 칸을 줄임 (2026-12-05: SM 칸 12개 → 7개). 묶음 안은 아래 작은 칸으로 */
  const badge = (k) => `${k === 'recruit' && rcNew ? ` <b style="color:var(--bad)">${rcNew}</b>` : ''}${k === 'feedback' && fbNew ? ` <b style="color:var(--bad)">${fbNew}</b>` : ''}`;
  const sales = !isSec() && !isChongmu();
  const GRP = sales ? { funnel: 'status', trainee: 'rookie', lapse: 'hc', ret: 'hc', targets: 'people' } : {};
  const GLAB = { status: isBranch() ? '지점 현황' : '팀 현황', rookie: '신입·교육생', hc: '계약 관리', people: isBranch() ? '팀원·인사' : '팀원' };
  const SUBLAB = { status: isBranch() ? '지점 실적' : '팀 실적', funnel: '가망고객', rookie: '신입 트랙', trainee: '교육생', hc: '해피콜', lapse: '실효·미납', ret: '유지율', people: isBranch() ? '인사' : '팀원', targets: '팀원 목표' };
  const groups = []; secs.forEach(([k, l]) => { const g = GRP[k] || k; let x = groups.find(y => y.g === g); if (!x){ x = { g, l: GLAB[g] && sales ? GLAB[g] : l, keys: [] }; groups.push(x); } x.keys.push([k, l]); });
  const curG = groups.find(x => x.keys.some(([k]) => k === S.hubSec));
  $('view').innerHTML = `<div class="card" style="padding:10px 12px"><div class="seg" style="margin:0">${groups.map(x => `<button data-hs="${x.keys[0][0]}" class="${x === curG ? 'on' : ''}">${x.l}${x.keys.map(([k]) => badge(k)).join('')}</button>`).join('')}</div>
    ${curG && curG.keys.length > 1 ? `<div class="seg hub-sub" style="margin:8px 0 0">${curG.keys.map(([k, l]) => `<button data-hs="${k}" class="${S.hubSec === k ? 'on' : ''}">${SUBLAB[k] || l}${badge(k)}</button>`).join('')}</div>` : ''}</div><div id="hub"></div>`;
  $('view').querySelectorAll('[data-hs]').forEach(b => b.onclick = () => { if (b.dataset.hs === 'ws'){ S.tab = 'ws'; return renderShell(); } S.hubSec = b.dataset.hs; viewHub(); });
  const hub = $('hub'), sec = S.hubSec;
  if (sec === 'lead' || sec === 'targets'){ hub.innerHTML = '<div id="mlist"><div class="card"><div class="empty loading">불러오는 중…</div></div></div>'; return sec === 'lead' ? renderLead() : renderTargets(); }
  if (sec === 'people'){ if (!['pending', 'active', 'left'].includes(S.manageFilter)) S.manageFilter = 'pending'; return viewManage(); }
  if (sec === 'canp') return viewCanp();
  if (sec === 'lapse') return hubLapse();
  if (sec === 'hc') return hubHC();
  if (sec === 'ack') return hubAck();
  if (sec === 'cmp') return hubCmp();
  if (sec === 'ret') return hubRet();
  if (sec === 'funnel') return hubFunnel();
  if (sec === 'recruit') return hubRecruit();
  if (sec === 'rookie') return hubRookie();
  if (sec === 'trainee') return TR.hub();
  if (sec === 'feedback') return hubFeedback();
  if (sec === 'usage'){ hub.innerHTML = '<div id="useBox"></div>'; return MEET.renderUsage($('useBox')); }
  return hubStatus();
}
function hubLapse(){ const h = $('hub'); if (!h) return; h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>'; return viewTeamLapse(h, '', () => {}); }
const pctOf = (a, b) => b > 0 ? Math.round(a / b * 100) : null;
const rateTxt = (kept, raised) => raised > 0 ? (Math.round(kept / raised * 1000) / 10) + '%' : '-';
function teamTabs(cur, all = true){
  return `<div class="seg" style="margin:0 0 10px">${all ? `<button data-tt="all" class="${cur === 'all' ? 'on' : ''}">지점 전체</button>` : ''}${S.teams.map(t => `<button data-tt="${t.id}" class="${cur === t.id ? 'on' : ''}">${esc(t.name)}</button>`).join('')}</div>`;
}
function memberLine(f){
  const p = pctOf(Number(f.month_canp), Number(f.month_target));
  return `<div class="exp-item" style="display:block"><div class="row-b"><span class="t1">${esc(f.name)} <span class="sub">${esc(f.grade)}</span></span><b>${won(f.month_canp)}${p != null ? ` <span class="sub">${p}%</span>` : ''}</b></div>
    <div class="t2">이달 ${f.month_cnt}건${f.month_target ? ` · 목표 ${won(f.month_target)}` : ''} · 3W ${f.w3_this}/3 (${f.w3_streak}주) · 어제 TA ${f.y_ta_done}/${f.y_ta_goal}${f.y_closed ? ' · 마무리함' : f.y_logged ? '' : ' · 기록 없음'}${f.lapse_soon ? ` · <span style="color:var(--bad)">실효예정 ${f.lapse_soon}</span>` : ''}</div></div>`;
}
function teamSum(list){
  const n = list.length, s = (k) => list.reduce((a, f) => a + Number(f[k] || 0), 0);
  return { n, canp: s('month_canp'), cnt: s('month_cnt'), tgt: s('month_target'), logged: list.filter(f => f.y_logged).length, closed: list.filter(f => f.y_closed).length,
    w3: list.filter(f => f.w3_streak > 0).length, lapse: s('lapse_soon'), unpaid: s('unpaid') };
}
async function hubStatus(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const today = iso(new Date());
  const { data: d0, error } = await sb.rpc('team_coach', { p_day: today, p_team: null }); const data = (d0 || []).filter(x => x && x.grade !== '교육생');
  if (error) return (h.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  if (!$('hub')) return;
  const ppl = (data || []).filter(Boolean);
  const kpi = (t) => `<div class="kpi"><div><b>${won(t.canp)}</b><span>이달 CANP${t.tgt ? ` (${pctOf(t.canp, t.tgt)}%)` : ''}</span></div><div><b>${t.logged}/${t.n}</b><span>어제 기록</span></div><div><b>${t.w3}명</b><span>3W 유지</span></div></div>`;
  if (!wide()){   // SM: 우리 팀
    const t = teamSum(ppl);
    h.innerHTML = `<div class="card"><div class="card-h"><h2>우리 팀 이번 달</h2><span class="sub">${t.n}명 · ${t.cnt}건</span></div>${kpi(t)}
        ${t.tgt ? `<div class="bar" style="margin-top:8px"><i style="width:${Math.min(100, pctOf(t.canp, t.tgt))}%"></i></div><div class="foot">팀 목표 ${won(t.tgt)} — ${t.canp >= t.tgt ? '달성!' : won(t.tgt - t.canp) + ' 남음'}</div>` : '<div class="foot">팀원 목표를 넣으면 달성률이 보여요.</div>'}
        <div class="foot">어제 마무리 ${t.closed}/${t.n}명 · 실효예정 ${t.lapse}건 · 미납 ${t.unpaid}건</div></div>
      <div class="card"><div class="card-h"><h2>팀원별</h2><span class="sub">이달 CANP 순</span></div>${ppl.slice().sort((a, b) => b.month_canp - a.month_canp).map(memberLine).join('') || '<div class="empty">팀원이 없어요.</div>'}</div>
      <div class="note">생보 · 정상+미결 · 접수일 기준 (홈 화면과 같아요). 3W는 계약일 월~일 기준.</div>`;
    return;
  }
  // 지점장·운영자: 지점 현황
  const by = {}; ppl.forEach(f => (by[f.team_id || 'none'] = by[f.team_id || 'none'] || []).push(f));
  const all = teamSum(ppl);
  const rows = S.teams.filter(t => by[t.id]).map(t => ({ t, s: teamSum(by[t.id]), sm: by[t.id].find(f => f.grade === 'SM') })).sort((a, b) => b.s.canp - a.s.canp);
  h.innerHTML = `<div class="card"><div class="card-h"><h2>지점 전체 이번 달</h2><span class="sub">${all.n}명 · ${all.cnt}건</span></div>${kpi(all)}
      <div class="foot">${all.tgt ? `목표 합 ${won(all.tgt)} (${pctOf(all.canp, all.tgt)}%) · ` : ''}어제 마무리 ${all.closed}/${all.n}명 · 실효예정 ${all.lapse}건</div></div>
    <div class="card"><div class="card-h"><h2>팀별</h2><span class="sub">이달 CANP 순 · 눌러서 팀원 보기</span></div>
      ${rows.map(({ t, s, sm }, i) => `<details class="exp-item" style="display:block"><summary style="cursor:pointer;list-style:none">
        <div class="row-b"><span class="t1">${i + 1}. ${esc(t.name)} <span class="sub">${sm ? esc(sm.name) + ' SM · ' : ''}${s.n}명</span></span><b>${won(s.canp)}${s.tgt ? ` <span class="sub">${pctOf(s.canp, s.tgt)}%</span>` : ''}</b></div>
        <div class="t2">${s.cnt}건 · 어제 기록 ${s.logged}/${s.n} · 마무리 ${s.closed}/${s.n} · 3W ${s.w3}명${s.lapse ? ` · <span style="color:var(--bad)">실효예정 ${s.lapse}</span>` : ''}</div></summary>
        <div style="margin-top:6px;padding-left:8px;border-left:3px solid var(--line2)">${by[t.id].slice().sort((a, b) => b.month_canp - a.month_canp).map(memberLine).join('')}</div></details>`).join('') || '<div class="empty">팀이 없어요.</div>'}</div>
    <div class="note">생보 · 정상+미결 · 접수일 기준. 기록·마무리는 '오늘' 화면의 하루 루틴이에요.</div>`;
}
async function hubFunnel(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  S.fnPer = S.fnPer || 'month';
  const now = new Date(), from = S.fnPer === 'week' ? iso(addD(now, -6)) : S.fnPer === 'today' ? iso(now) : iso(new Date(now.getFullYear(), now.getMonth(), 1));
  const { data, error } = await sb.rpc('lead_funnel', { p_from: from });
  if (error) return (h.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  if (!$('hub')) return;
  let ppl = (data || []).filter(x => x.member_id !== S.me.id || !isBranch());
  if (isBranch() && S.leadTeam) ppl = ppl.filter(x => x.team_id === S.leadTeam);
  const T = ppl.reduce((a, x) => { ['calls', 'talks', 'appts', 'consults', 'wons', 'prospects'].forEach(k => a[k] += x[k] || 0); return a; }, { calls: 0, talks: 0, appts: 0, consults: 0, wons: 0, prospects: 0 });
  const r = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';
  h.innerHTML = `<div class="seg">${[['today', '오늘'], ['week', '최근 7일'], ['month', '이번 달']].map(([k, l]) => `<button data-fp="${k}" class="${S.fnPer === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${isBranch() ? `<div class="card" style="padding:10px 12px"><select id="fnTeam">${S.teams.map(t => `<option value="${t.id}" ${t.id === S.leadTeam ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
    <div class="card"><div class="card-h"><h2>${isBranch() ? '팀' : '우리 팀'} 가망고객 흐름</h2><span class="sub">진행 중 ${T.prospects}명</span></div>
      <div class="funnel">${[['calls', '전화'], ['talks', '통화'], ['appts', '약속'], ['consults', '상담'], ['wons', '계약']].map(([k, l]) => `<div><b>${T[k]}</b><span>${l}</span></div>`).join('<i>›</i>')}</div>
      <div class="foot">통화 연결 ${r(T.talks, T.calls)} · 약속 전환 ${r(T.appts, T.talks)} · FC가 앱에서 전화 버튼을 누르거나 결과를 남기면 집계돼요</div></div>
    <div class="card"><div class="card-h"><h2>팀원별</h2><span class="sub">전화 많은 순</span></div>
      ${ppl.length ? `<div class="scroll"><table><thead><tr><th>이름</th><th class="num">전화</th><th class="num">통화</th><th class="num">약속</th><th class="num">상담</th><th class="num">계약</th><th class="num">진행</th></tr></thead><tbody>
        ${ppl.map(x => `<tr><td><b>${esc(x.name)}</b>${!x.calls && !x.talks ? ' <span class="tag t-bad">활동 없음</span>' : ''}</td><td class="num">${x.calls}</td><td class="num">${x.talks}</td><td class="num">${x.appts}</td><td class="num">${x.consults}</td><td class="num"><b>${x.wons}</b></td><td class="num">${x.prospects}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">팀원이 없어요</div>'}
      <div class="foot">팀원 이름 옆 '누구 화면'에서 그 팀원의 홈 › 고객을 열면 고객별 기록을 볼 수 있어요</div></div>`;
  h.querySelectorAll('[data-fp]').forEach(b => b.onclick = () => { S.fnPer = b.dataset.fp; hubFunnel(); });
  if ($('fnTeam')) $('fnTeam').onchange = (e) => { S.leadTeam = e.target.value; hubFunnel(); };
}
async function hubRet(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const { data, error } = await sb.rpc('retention_board');
  if (error) return (h.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  if (!$('hub')) return;
  const ppl = data || [];
  const sum = (l) => ({ raised: l.reduce((a, x) => a + Number(x.raised || 0), 0), kept: l.reduce((a, x) => a + Number(x.kept || 0), 0), pol: l.reduce((a, x) => a + Number(x.policies || 0), 0), n: l.length });
  const kpi = (s) => `<div class="kpi"><div><b>${rateTxt(s.kept, s.raised)}</b><span>유지율</span></div><div><b>${won(s.kept)}</b><span>유지분</span></div><div><b>${won(s.raised)}</b><span>모집분</span></div></div>`;
  const mLine = (x) => `<div class="exp-item"><div><div class="t1">${esc(x.name)} <span class="sub">${esc(x.grade)}</span></div><div class="t2">${x.policies}건 · 유지분 ${won(x.kept)} / 모집분 ${won(x.raised)}</div></div><b style="${x.rate != null && x.rate < 80 ? 'color:var(--bad)' : ''}">${x.rate == null ? '-' : x.rate + '%'}</b></div>`;
  const byRate = (a, b) => (a.rate == null) - (b.rate == null) || Number(a.rate) - Number(b.rate);
  const note = '<div class="note">생보 · 기준회차 1~18회차 · 모집분 = 보험료×20 · 유지분 = 지금 정상인 계약 보험료×20 · 팀 유지율 = 유지분 합 ÷ 모집분 합 · 80% 미만은 빨간색</div>';
  if (!wide()){
    const s = sum(ppl);
    h.innerHTML = `<div class="card"><div class="card-h"><h2>우리 팀 유지율</h2><span class="sub">${s.n}명 · ${s.pol}건</span></div>${kpi(s)}</div>
      <div class="card"><div class="card-h"><h2>팀원별</h2><span class="sub">낮은 순</span></div>${ppl.slice().sort(byRate).map(mLine).join('') || '<div class="empty">팀원이 없어요.</div>'}</div>${note}`;
    return;
  }
  const by = {}; ppl.forEach(x => (by[x.team_id || 'none'] = by[x.team_id || 'none'] || []).push(x));
  const all = sum(ppl);
  const rows = S.teams.filter(t => by[t.id]).map(t => ({ t, s: sum(by[t.id]) })).sort((a, b) => (b.s.raised ? b.s.kept / b.s.raised : -1) - (a.s.raised ? a.s.kept / a.s.raised : -1));
  h.innerHTML = `<div class="card"><div class="card-h"><h2>지점 전체 유지율</h2><span class="sub">${all.n}명 · ${all.pol}건</span></div>${kpi(all)}</div>
    <div class="card"><div class="card-h"><h2>팀별 유지율</h2><span class="sub">높은 순 · 눌러서 팀원 보기</span></div>
      ${rows.map(({ t, s }, i) => { const r = s.raised ? s.kept / s.raised * 100 : null; return `<details class="exp-item" style="display:block"><summary style="cursor:pointer;list-style:none"><div class="row-b"><span class="t1">${i + 1}. ${esc(t.name)} <span class="sub">${s.n}명 · ${s.pol}건</span></span><b style="${r != null && r < 80 ? 'color:var(--bad)' : ''}">${rateTxt(s.kept, s.raised)}</b></div>
        ${r != null ? `<div class="bar"><i style="width:${Math.min(100, r)}%"></i></div>` : ''}</summary>
        <div style="margin-top:6px;padding-left:8px;border-left:3px solid var(--line2)">${by[t.id].slice().sort(byRate).map(mLine).join('')}</div></details>`; }).join('') || '<div class="empty">팀이 없어요.</div>'}</div>${note}`;
}

/* 팀원 관리 (SM: 자기 팀 / BM·운영자: 전체) */
const hostEl = () => (['team', 'branch', 'ws'].includes(S.tab) && $('hub')) || $('view');
async function viewManage(){
  const v = hostEl(); const inHub = v.id === 'hub';
  v.innerHTML = `<div class="card"><div class="seg">
      <button data-f="pending" class="${S.manageFilter === 'pending' ? 'on' : ''}">승인 대기</button>
      <button data-f="active" class="${S.manageFilter === 'active' ? 'on' : ''}">재직</button>
      <button data-f="left" class="${S.manageFilter === 'left' ? 'on' : ''}">퇴사·반려</button>
      ${inHub ? '' : `<button data-f="targets" class="${S.manageFilter === 'targets' ? 'on' : ''}">팀원 목표</button>
      <button data-f="lead" class="${S.manageFilter === 'lead' ? 'on' : ''}">리딩</button>`}</div>
      <div class="muted">${S.me.is_owner || S.me.grade === 'BM' ? '지점 전체' : '우리 팀'}만 보여요.</div></div><div id="mlist"><div class="card"><div class="empty loading">불러오는 중…</div></div></div>`;
  v.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { S.manageFilter = b.dataset.f; viewManage(); });
  const { data, error } = await sb.from('profiles').select('*').order('name');
  if (error) return ($('mlist').innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  S.members = data || [];
  const f = S.manageFilter;
  if (f === 'targets') return renderTargets();
  if (f === 'lead') return renderLead();
  const list = S.members.filter(m => m.id !== S.me.id || f === 'active').filter(m =>
    f === 'pending' ? (!m.active && !m.approved_at && !m.left_at) : f === 'active' ? m.active : (!m.active && (m.left_at || m.approved_at)));
  const isBM = S.me.is_owner || S.me.grade === 'BM';
  const teamName = (id) => S.teams.find(t => t.id === id)?.name || '-';
  const asms = S.members.filter(m => m.active && m.grade === 'ASM');
  const gradeOpts = (cur) => (isBM ? ['FC', 'ASM', 'SM', 'BM', '스태프'] : ['FC', 'ASM']).map(g => `<option value="${g}" ${g === cur ? 'selected' : ''}>${{ BM: '지점장(BM)', '스태프': '총무' }[g] || g}</option>`).join('');
  $('mlist').innerHTML = list.length ? list.map(m => `
    <div class="member card" data-id="${m.id}">
      <div class="row" style="justify-content:space-between"><div><span class="nm">${esc(m.name)}</span> <span class="tag t-sub">${esc(f === 'pending' ? ({ FC: 'FC', SM: 'SM', BM: '지점장', '스태프': '총무', '비서': '비서', '교육생': '교육생' }[m.requested_grade || 'FC']) + ' 신청' : (m.is_secretary ? '비서' : m.grade === '스태프' ? '총무' : m.grade === 'BM' ? '지점장' : m.grade))}</span> ${m.is_owner ? '<span class="tag t-ok">운영자</span>' : ''}${m.can_sync ? ' <span class="tag t-warn">동기화</span>' : ''}${m.rookie ? ' <span class="tag t-warn">신입</span>' : ''}</div>
        <div class="muted">${['BM', '스태프'].includes(m.grade) || (f === 'pending' && ['BM', '스태프', '비서'].includes(m.requested_grade)) ? '팀 소속 없음' : esc(teamName(m.team_id))} · 사번 ${esc(m.emp_no || '-')}${m.meritz_no ? ' · 메리츠 ' + esc(m.meritz_no) : ''}</div></div>
      <div class="muted">${esc(m.phone || '')} · 가입 ${String(m.created_at).slice(0, 10)}${m.approved_at ? ` · 승인 ${String(m.approved_at).slice(0, 10)}` : ''}${m.left_at ? ` · 퇴사 ${m.left_at}` : ''}</div>
      ${f === 'pending' ? `<div class="row" style="margin-top:10px"><button class="btn small" data-act="approve">승인</button><button class="btn small ghost" data-act="reject">반려</button></div>` : ''}
      ${f === 'active' && m.id !== S.me.id ? `
        <div class="grid2">
          ${m.grade === '교육생' ? `<div><label>직급</label><div class="muted" style="padding:8px 0">교육생 · FC 전환은 본인 신청 후 '교육생'에서 승인</div></div>` : `<div><label>직급</label><select data-k="grade">${gradeOpts(m.grade)}</select></div>`}
          ${['BM', '스태프'].includes(m.grade) ? '' : `<div><label>소속 ASM</label><select data-k="asm_id"><option value="">없음</option>${asms.filter(a => a.id !== m.id && a.team_id === m.team_id).map(a => `<option value="${a.id}" ${a.id === m.asm_id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`}
          <div><label>에즈 모집인 이름</label><input data-k="az_name" value="${esc(m.az_name || '')}" placeholder="${esc(m.name)}" /></div>
          <div><label>위촉일</label><input type="date" data-k="appointed_at" value="${m.appointed_at || ''}" /></div>
          ${isBM && !['BM', '스태프'].includes(m.grade) ? `<div><label>팀</label><select data-k="team_id">${S.teams.map(t => `<option value="${t.id}" ${t.id === m.team_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
          <div><label>신입 순위 대상</label><select data-k="rookie"><option value="false">아니오</option><option value="true" ${m.rookie ? 'selected' : ''}>예</option></select></div>
          ${S.me.is_owner && m.grade === '스태프' && !m.is_secretary ? `<div><label>총무 담당</label><select data-k="staff_line"><option value="">-</option>${['생명', '손해'].map(x => `<option ${m.staff_line === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>` : ''}
          ${S.me.is_owner && ['SM', 'BM', '스태프'].includes(m.grade) ? `<div><label>교육 일정 관리</label><select data-k="can_edu"><option value="false">없음</option><option value="true" ${m.can_edu ? 'selected' : ''}>있음</option></select></div>` : ''}
          ${S.me.is_owner ? `<div><label>동기화 권한 (총무)</label><select data-k="can_sync"><option value="false">없음</option><option value="true" ${m.can_sync ? 'selected' : ''}>있음</option></select></div>` : ''}
        </div>
        <div class="row" style="margin-top:10px"><button class="btn small danger" data-act="leave">퇴사 처리</button></div>` : ''}
      ${f === 'left' && !m.active ? `<div class="row" style="margin-top:10px"><button class="btn small ghost" data-act="restore">다시 승인</button></div>` : ''}
    </div>`).join('') : `<div class="card"><div class="empty">${f === 'pending' ? '승인 대기 중인 사람이 없어요.' : '해당하는 사람이 없어요.'}</div></div>`;
  const upd = async (id, patch, msg) => {
    const { error } = await sb.from('profiles').update(patch).eq('id', id);
    if (error) toast('실패: ' + error.message); else { toast(msg || '저장했어요'); }
    return !error;
  };
  $('mlist').querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
    const id = b.closest('[data-id]').dataset.id, m = S.members.find(x => x.id === id), act = b.dataset.act;
    if (act === 'approve'){
      const rg = m.requested_grade || 'FC';
      if (!['FC', '교육생'].includes(rg) && !S.me.is_owner) return toast('SM·지점장·총무·비서 가입은 운영자(서정원)만 승인할 수 있어요');
      const patch = { active: true }; if (!['FC', '교육생'].includes(rg)) patch.grade = rg === '비서' ? '스태프' : rg; if (rg === '스태프') patch.can_sync = true; if (rg === '비서') patch.is_secretary = true;
      const label = { FC: 'FC', '교육생': '교육생(오늘 할 일 화면)', SM: 'SM', BM: '지점장', '스태프': '총무(동기화 권한 포함)', '비서': '비서(비서 업무 화면)' }[rg];
      if (!['FC', '교육생'].includes(rg) && !confirm(`${m.name}님을 ${label}(으)로 승인할까요?`)) return;
      patch.approved_at = new Date().toISOString(); patch.approved_by = S.me.id;
      if (await upd(id, patch, `${m.name} ${label} 승인했어요`)){ S.people = null; viewManage(); }
    }
    if (act === 'reject' && confirm(`${m.name} 가입을 반려할까요?`) && await upd(id, { left_at: iso(new Date()) }, '반려했어요')) viewManage();
    if (act === 'leave' && confirm(`${m.name} 퇴사 처리할까요? 더 이상 로그인해도 쓸 수 없어요.`) && await upd(id, { active: false, left_at: iso(new Date()) }, '퇴사 처리했어요')) viewManage();
    if (act === 'restore' && await upd(id, { active: true, left_at: null }, '다시 승인했어요')) viewManage();
  });
  $('mlist').querySelectorAll('[data-k]').forEach(el => el.onchange = async () => {
    const id = el.closest('[data-id]').dataset.id, k = el.dataset.k;
    let val = el.value; if (val === '') val = null; if (k === 'rookie' || k === 'can_sync' || k === 'can_edu') val = val === 'true';
    if (await upd(id, { [k]: val })) { const m = S.members.find(x => x.id === id); if (m) m[k] = val; if (k === 'grade' || k === 'team_id') viewManage(); }
  });
}

/* 팀원 목표 (급여계산기 관리자 '팀원별 목표' 와 같음) — SM은 우리 팀, 지점장·운영자는 전체.
   각 팀원의 내 설정(salary_targets)에 저장 → 그 달은 팀원 화면에서 SM 목표가 우선 적용 */
async function renderTargets(){
  const box = $('mlist'); const m = S.tgMonth || thisYM();
  const all = S.me.is_owner || S.me.grade === 'BM';
  const list = S.members.filter(x => x.active && !['스태프', 'BM'].includes(x.grade) && (all || x.team_id === S.me.team_id))
    .sort((a, b) => (a.team_id || '').localeCompare(b.team_id || '') || a.name.localeCompare(b.name));
  box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const ids = list.map(x => x.id);
  const from = m + '-01', to = iso(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
  const [st, rows] = await Promise.all([
    ids.length ? sb.from('member_settings').select('member_id,value').eq('key', TGT_KEY).in('member_id', ids) : { data: [] },
    perf({ from, to }),
  ]);
  const T = Object.fromEntries((st.data || []).map(r => [r.member_id, r.value || {}]));
  const P = Object.fromEntries(rows.map(r => [r.member_id, r]));
  const teamName = (id) => S.teams.find(t => t.id === id)?.name || '-';
  const k = `me_${m}`;
  box.innerHTML = `<div class="card"><div class="card-h"><h2>팀원 목표</h2><input type="month" id="tgM" value="${m}" style="max-width:160px" /></div>
    <div class="foot" style="margin-top:0">여기서 정한 목표는 팀원 급여 화면에 'SM 설정'으로 나오고, 그 달은 팀원이 바꿀 수 없어요. 칸을 모두 비우고 저장하면 목표가 지워져요.</div></div>
    ${list.length ? list.map(x => { const t = (T[x.id] || {})[k] || {}; const p = P[x.id] || { cnt: 0, canp: 0 }; const pct = t.targetCanp ? Math.min(100, Math.round(p.canp / t.targetCanp * 100)) : null; return `
    <div class="card tg-row" data-id="${x.id}"><div class="card-h"><h2>${esc(x.name)} <span class="sub">${esc(x.grade)}${all ? ' · ' + esc(teamName(x.team_id)) : ''}</span></h2><span class="sub">현재 ${p.cnt}건 · CANP ${won(p.canp)}${pct != null ? ` · <b>${pct}%</b>` : ''}</span></div>
      ${pct != null ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
      <div class="grid4"><div><label>생보 건수</label><input data-f="targetLifeCount" data-u="1" inputmode="numeric" value="${t.targetLifeCount || ''}" /></div>
        <div><label>CANP (만원)</label><input data-f="targetCanp" data-u="10000" inputmode="numeric" value="${t.targetCanp ? t.targetCanp / 10000 : ''}" /></div>
        <div><label>손보 월납 (만원)</label><input data-f="targetDamagePremium" data-u="10000" inputmode="numeric" value="${t.targetDamagePremium ? t.targetDamagePremium / 10000 : ''}" /></div>
        <div><label>기타 조정 (원)</label><input data-f="extraAdd" data-u="1" inputmode="numeric" value="${t.extraAdd || ''}" /></div></div></div>`; }).join('')
    + '<button class="btn block" id="tgSaveAll">목표 저장</button>' : '<div class="card"><div class="empty">팀원이 없어요.</div></div>'}`;
  $('tgM').onchange = (e) => { S.tgMonth = e.target.value; renderTargets(); };
  if (!$('tgSaveAll')) return;
  $('tgSaveAll').onclick = async () => {
    let n = 0, fail = 0;
    for (const card of box.querySelectorAll('.tg-row')){
      const id = card.dataset.id; const o = {}; let any = false;
      card.querySelectorAll('[data-f]').forEach(i => { const raw = String(i.value).replace(/[^\d.-]/g, ''); if (raw !== ''){ any = true; o[i.dataset.f] = Number(raw) * Number(i.dataset.u); } });
      const cur = Object.assign({}, T[id] || {}); const before = JSON.stringify(cur[k] || null);
      if (any) cur[k] = Object.assign({ targetLifeCount: 0, targetCanp: 0, targetDamagePremium: 0, extraAdd: 0 }, o); else delete cur[k];
      if (JSON.stringify(cur[k] || null) === before) continue;
      const { error } = await sb.from('member_settings').upsert({ member_id: id, key: TGT_KEY, value: cur });
      if (error) fail++; else { n++; T[id] = cur; }
    }
    toast(fail ? `${fail}명 저장 실패` : n ? `${n}명 목표를 저장했어요` : '바뀐 게 없어요');
    if (S.me.id && ids.includes(S.me.id)) S.salLoaded = false;
  };
}

/* CANP 관리 (총무·운영자) — 환산율표 업로드 + 계약별 CANP 확인·수정
   에즈 CANP가 0인 생보 계약은 서버가 환산율표로 계산(월납×환산율÷100). 직접 고친 값은 동기화가 덮어쓰지 않음 */
const canSync = () => !!(S.me && (S.me.is_owner || S.me.can_sync));
const SRC_TAG = { az: ['에즈', 't-sub'], rate: ['환산율표', 't-ok'], manual: ['직접 수정', 't-warn'], none: ['환산율표에 없음', 't-bad'] };
async function viewCanp(){
  S.admView = S.admView || 'inc';
  const canCanp = S.me.is_owner || S.me.can_sync;
  if (!canCanp) S.admView = 'inc';
  const seg = `<div class="seg seg-pill" style="margin-bottom:12px;display:inline-flex">${[['inc', '시책'], ...(canCanp ? [['canp', 'CANP']] : [])].map(([k, l]) => `<button data-av="${k}" class="${S.admView === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const bindSeg = () => document.querySelectorAll('[data-av]').forEach(b => b.onclick = () => { S.admView = b.dataset.av; viewCanp(); });
  if (S.admView === 'inc'){ hostEl().innerHTML = seg + '<div id="incAdm"></div>'; bindSeg(); return viewIncAdmin($('incAdm')); }
  const v = hostEl(); S.canpF = S.canpF || 'check'; S.canpQ = S.canpQ || '';
  v.innerHTML = seg + `
    <div class="card"><div class="card-h"><h2>환산율표</h2><span class="sub">AZ 상품환산율표 PDF</span></div>
      <div id="rtList"><div class="empty loading">불러오는 중…</div></div>
      <div class="foot">매달 새 표가 나오면 총무 PC의 <b>환산율올리기.bat</b>에 PDF를 끌어다 놓으세요. 표를 저장하고, 에즈 CANP가 없는 생보 계약을 자동으로 다시 계산해요 (에즈 CANP·직접 고친 값은 그대로).
        에즈에는 납입기간이 없어서 <b>납기는 추정</b>이에요 (상품명에 납기가 있으면 그대로, 없으면 종신 10년납·그 외 20년납). 다르면 아래에서 골라 주세요.</div></div>
    <div class="card"><div class="card-h"><h2>계약 CANP 확인·수정</h2><span class="sub">생보</span></div>
      <div class="seg">${[['check', '확인 필요'], ['none', '표에 없음'], ['manual', '직접 수정'], ['all', '전체']].map(([k, l]) => `<button data-cf="${k}" class="${S.canpF === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <input id="canpQ" placeholder="증권번호 · 상품명 · 계약자 · 모집인 검색" value="${esc(S.canpQ)}" />
      <div id="canpList" style="margin-top:10px"><div class="empty loading">불러오는 중…</div></div></div>`;
  v.querySelectorAll('[data-cf]').forEach(b => b.onclick = () => { S.canpF = b.dataset.cf; viewCanp(); });
  let t; $('canpQ').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { S.canpQ = e.target.value.trim(); renderCanpList(); }, 350); };
  bindSeg(); renderRateList(); renderCanpList();
}
async function renderRateList(){
  const box = $('rtList'); if (!box) return;
  const all = []; for (let i = 0; i < 40; i++){ const r = await sb.from('canp_rates').select('effective_month,insurer').order('id').range(i * 1000, i * 1000 + 999); if (r.error) return (box.innerHTML = `<div class="err">${esc(r.error.message)}</div>`); all.push(...r.data); if (r.data.length < 1000) break; }
  const by = {}; all.forEach(r => { const o = by[r.effective_month] = by[r.effective_month] || { n: 0, ins: new Set() }; o.n++; o.ins.add(r.insurer); });
  const ms = Object.keys(by).sort().reverse();
  box.innerHTML = ms.length ? `<div class="chips" style="margin-top:0">${ms.map(m => `<span class="chip" title="보험사 ${by[m].ins.size}곳">${m} <small>${by[m].n.toLocaleString()}줄</small></span>`).join('')}</div>`
    : '<div class="empty">아직 올라간 표가 없어요.</div>';
}
// 계산 메모 "상품명 · 종형 · 납기 · 환산율% · YYYY-MM표" → 같은 상품의 다른 종형·납기 고르기
const rateOptCache = {};
async function rateOptions(note){
  const m = (note || '').match(/^(.*?) · .* · (\d{4}-\d{2})표/); if (!m) return [];
  const key = m[1] + '|' + m[2]; if (rateOptCache[key]) return rateOptCache[key];
  const { data } = await sb.from('canp_rates').select('variant,period,rate').eq('name', m[1]).eq('effective_month', m[2]).order('variant').order('rate');
  return (rateOptCache[key] = (data || []).map(r => ({ ...r, name: m[1], month: m[2] })));
}
async function renderCanpList(){
  const box = $('canpList'); if (!box) return;
  const { data, error } = await sb.rpc('canp_review', { p_filter: S.canpF, p_q: S.canpQ || null, p_limit: 200 });
  if (error) return (box.innerHTML = `<div class="err">${esc(error.message)}</div>`);
  if (!data.length) return (box.innerHTML = `<div class="empty">${S.canpF === 'none' ? '환산율표에 없는 계약이 없어요.' : '해당하는 계약이 없어요.'}</div>`);
  box.innerHTML = `<div class="foot" style="margin:0 0 6px">${data.length >= 200 ? '최근 200건까지 보여요. 검색으로 좁혀 보세요.' : data.length + '건'}</div>` + data.map(x => { const [lb, cl] = SRC_TAG[x.canp_source] || SRC_TAG.none; return `
    <div class="exp-item" data-id="${x.id}" data-prem="${x.premium}" style="display:block">
      <div class="t1">${esc(x.recruiter || '(미연결)')} · ${esc(x.insurer)} <span class="tag ${cl}">${lb}</span>${['실효', '해지', '해약', '철회', '청약철회'].includes(x.status) ? ` <span class="tag t-sub">${esc(x.status)}</span>` : ''}</div>
      <div class="t2">${esc(x.product || '')}</div>
      <div class="t2">${x.contract_date} · ${esc(x.policy_no)} · 월납 ${won(x.premium)}${x.premium && x.canp ? ` · CANP ${won(x.canp)} (${Math.round(x.canp / x.premium * 100)}%)` : ''}</div>
      ${x.canp_note ? `<div class="t2" style="color:var(--accent)">${esc(x.canp_note)}</div>` : ''}
      <div style="display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap">
        ${x.canp_note ? `<select class="opt" style="flex:1;min-width:180px;padding:8px;font-size:13px"><option value="">다른 종형·납기 고르기…</option></select>` : ''}
        <input class="cv" inputmode="numeric" value="${x.canp || ''}" placeholder="CANP 직접" style="width:120px;padding:8px;font-size:14px;text-align:right" />
        <button class="btn small" data-cs="1">저장</button>${x.canp_source === 'manual' ? '<button class="btn small ghost" data-cr="1" title="다음 계산 때 환산율표로 다시 채움">자동으로</button>' : ''}</div></div>`; }).join('');
  // 고르기 목록은 눌렀을 때 채움
  box.querySelectorAll('.opt').forEach(sel => sel.onfocus = async () => {
    if (sel.dataset.ok) return; sel.dataset.ok = 1;
    const row = sel.closest('[data-id]'); const x = data.find(d => d.id === row.dataset.id);
    const opts = await rateOptions(x.canp_note);
    sel.innerHTML = '<option value="">다른 종형·납기 고르기…</option>' + opts.map((o, i) => `<option value="${i}">${esc(o.variant || '-')} · ${esc(o.period || '-')} · ${o.rate}%</option>`).join('');
    sel.onchange = () => { const o = opts[sel.value]; if (!o) return; row.querySelector('.cv').value = Math.round(x.premium * o.rate / 100); row.dataset.note = `${o.name} · ${o.variant || '-'} · ${o.period || '-'} · ${o.rate}% · ${o.month}표 (직접 선택)`; };
  });
  box.querySelectorAll('[data-cs]').forEach(b => b.onclick = async () => {
    const row = b.closest('[data-id]'); const val = Number(String(row.querySelector('.cv').value).replace(/[^\d]/g, ''));
    if (!val && !confirm('CANP를 0으로 저장할까요?')) return;
    const { error } = await sb.rpc('set_policy_canp', { p_id: row.dataset.id, p_canp: val || 0, p_note: row.dataset.note || null });
    if (error) toast('실패: ' + error.message); else { toast('CANP를 고쳤어요 (동기화해도 유지돼요)'); S.salLoaded = false; renderCanpList(); }
  });
  box.querySelectorAll('[data-cr]').forEach(b => b.onclick = async () => {
    const row = b.closest('[data-id]');
    const { error } = await sb.rpc('set_policy_canp', { p_id: row.dataset.id, p_canp: null });
    if (error) toast('실패: ' + error.message); else { toast('자동으로 돌렸어요 — 다음 동기화·표 올리기 때 다시 계산돼요'); S.salLoaded = false; renderCanpList(); }
  });
}

/* 보험사 시책 — 진행 현황 카드 (내 업적) */
const INC_KIND = { next: '익월', w13: '13회차', streak: '연속가동' };
const man = (n) => { const v = Math.round(n / 10000 * 10) / 10; return (v % 1 ? v.toFixed(1) : v.toLocaleString()) + '만'; };
/* 이번 달 시책표가 아직 안 나왔으면(보통 5~10일) 지난달 시책을 이번 달로 옮겨 '예상'으로 계산.
   같은 보험사·같은 종류의 이번 달 시책이 등록되는 순간 예상분은 자동으로 빠짐 */
function carryIncentives(list, today){
  const cur = today.slice(0, 7), prev = SAL.shiftMonth(cur, -1);
  const lastDay = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate();
  const curEnd = `${cur}-${String(lastDay(cur)).padStart(2, '0')}`;
  const real = list.filter(x => x.active !== false);
  const covers = (x) => x.period_from <= curEnd && x.period_to >= cur + '-01';
  const key = (x) => `${x.insurer || ''}|${x.kind}|${((x.config || {}).kinds || ['damage']).join(',')}`;
  const have = new Set(real.filter(covers).map(key));
  const moveDay = (d) => { const day = Math.min(+d.slice(8, 10), lastDay(cur)); return `${cur}-${String(day).padStart(2, '0')}`; };
  const est = [];
  for (const x of real) {
    if (x.kind === 'streak' || x.period_from.slice(0, 7) !== prev || x.period_to.slice(0, 7) !== prev || have.has(key(x))) continue;
    const whole = x.period_from === prev + '-01' && +x.period_to.slice(8, 10) === lastDay(prev);
    const cfg = { ...(x.config || {}) };
    if (cfg.pay_month) cfg.pay_month = SAL.shiftMonth(cfg.pay_month, 1);
    cfg.note = '이번 달 시책표 나오기 전 — 지난달 조건으로 예상' + (cfg.note ? ' · ' + cfg.note : '');
    est.push({ ...x, id: 'est-' + x.id, est: true, name: x.name.replace(/\d{1,2}월/, `${+cur.slice(5)}월`) + ' (예상)',
      period_from: whole ? cur + '-01' : moveDay(x.period_from), period_to: whole ? curEnd : moveDay(x.period_to), config: cfg });
  }
  return real.concat(est);
}
function renderIncentives(){
  const box = $('incCard'); if (!box) return;
  const list = SAL.incentiveStatus(iso(new Date()));
  if (!list.length){ box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card"><div class="card-h"><h2>진행 중인 시책</h2><span class="sub">${S.withExp ? '예상 계약 포함' : '내 계약 기준'}</span></div>
    ${list.map(r => { const x = r.inc, cfg = x.config || {}; const ended = x.period_to < iso(new Date());
      let body;
      if (x.kind === 'streak'){
        const st = (cfg.stiers || []).slice().sort((a, b) => a.pay - b.pay);
        body = `<div class="t2">${(cfg.parts || []).map((p, i) => `${p.from.slice(5).replace('-', '.')}~${p.to.slice(5).replace('-', '.')} <b>${man(r.parts[i] || 0)}</b>`).join(' · ')}</div>
          ${r.next ? `<div class="t2">다음 단계 (${man(r.next.pay)}): ${r.next.req.map((q, i) => (r.parts[i] || 0) >= q ? `<span style="color:var(--ok)">${man(q)} 달성</span>` : `${man(q)}까지 <b>${man(q - (r.parts[i] || 0))}</b>`).join(' · ')}</div>` : ''}`;
      } else {
        const pct = r.next ? Math.min(100, Math.round(r.amt / r.next.min * 100)) : 100;
        body = `<div class="t2">내 실적 <b>${man(r.amt)}</b>${(cfg.tiers || []).length ? '' : ` × ${cfg.rate}%`}${r.next ? ` · ${man(r.next.min)} 구간까지 <b>${man(r.next.min - r.amt)}</b> 남음 → ${man(r.next.pay)}` : (cfg.tiers || []).length ? ' · 최고 구간' : ''}</div>
          ${(cfg.tiers || []).length ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}`;
      }
      return `<div class="exp-item" style="display:block"><div class="row-b"><div class="t1">${esc(x.name)} <span class="tag ${x.kind === 'w13' ? 't-warn' : x.kind === 'streak' ? 't-ok' : 't-sub'}">${INC_KIND[x.kind]}</span>${x.est ? ' <span class="tag t-warn">지난달 기준 예상</span>' : ''}${ended ? ' <span class="tag t-sub">마감</span>' : ''}</div><b style="white-space:nowrap">${won(r.pay)}</b></div>
        <div class="t2">${x.period_from.slice(5).replace('-', '.')} ~ ${x.period_to.slice(5).replace('-', '.')} · ${r.payMonth} 지급${cfg.note ? ' · ' + esc(cfg.note) : ''}</div>${body}</div>`; }).join('')}
    <div class="foot">에즈 동기화 계약으로 계산한 예상이에요. 실제 인정 실적·한도·환수는 보험사 기준을 따라요.</div></div>`;
}

/* 시책 등록 (총무·운영자·지점장) */
const parseTiers2 = (txt) => String(txt || '').split(/[\n,]+/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^([\d.]+)\s*(?:만)?\s*[=:→>\s]\s*([\d.,]+)\s*(?:만)?$/); return m ? { min: Number(m[1]) * 10000, pay: Number(m[2].replace(/,/g, '')) * 10000 } : null; }).filter(Boolean);
const tiersText = (t) => (t || []).map(x => `${x.min / 10000}=${x.pay / 10000}`).join(', ');
const capsText = (c) => (c || []).map(x => `${x.kw || '기본'}=${x.cap / 10000}`).join(', ');
const parseCaps = (txt) => String(txt || '').split(/[\n,]+/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^(.+?)\s*=\s*([\d.]+)$/); return m ? { kw: m[1] === '기본' ? '' : m[1], cap: Number(m[2]) * 10000 } : null; }).filter(Boolean);
/* 에즈 '제휴사시책공지' 시책표 — 동기화 PC가 새 첨부를 올리면 서버가 읽어 자동 등록 (db/039) */
const EZD_TAG = { parsed: ['자동 등록', 't-ok'], new: ['읽는 중', 't-warn'], manual: ['직접 등록 필요', 't-bad'], error: ['읽기 실패', 't-bad'], skip: ['건너뜀', 't-sub'] };
function ezDocsCard(docs){
  if (!docs) return '';
  const groups = []; const by = {};
  docs.forEach(d => { const k = d.post_title || d.file_name; if (!by[k]) { by[k] = { title: k, cat: d.category, posted: d.posted_at, files: [] }; groups.push(by[k]); } by[k].files.push(d); });
  return `<div class="card"><div class="card-h"><h2>에즈 시책표</h2><span class="sub">제휴사시책공지 · 최근 ${docs.length}개 파일</span></div>
    ${groups.length ? groups.map(g => `<div style="margin-bottom:10px"><div class="t1" style="font-weight:700;font-size:13px">${esc(g.title.replace(/^\[시상안\]\s*/, ''))} <span class="tag t-sub">${esc(g.cat || '')}</span></div>
      ${g.files.map(d => { const [tl, tc] = d.status === 'new' && /읽기 실패/.test(d.note || '') ? EZD_TAG.error : (EZD_TAG[d.status] || EZD_TAG.new);
        return `<div class="exp-item" data-ezd="${d.id}"><div style="min-width:0"><div class="t1">${esc(d.file_name)} <span class="tag ${tc}">${tl}${d.status === 'parsed' ? ' ' + d.n_items + '개' : ''}</span></div>
          <div class="t2">${d.file_at ? esc(d.file_at.slice(0, 16).replace('T', ' ')) + ' 올라옴' : ''}${d.note ? ' · ' + esc(d.note.slice(0, 160)) : ''}</div></div>
          <div style="display:flex;gap:4px;flex-shrink:0">${d.storage_path ? '<button class="btn small ghost" data-ezv="1">원본 보기</button>' : ''}${d.storage_path && /pdf|image/.test(d.mime || '') ? '<button class="btn small ghost" data-ezr="1">다시 읽기</button>' : ''}</div></div>`; }).join('')}</div>`).join('')
      : '<div class="empty">아직 가져온 시책표가 없어요. 동기화 PC가 2시간마다 에즈 게시판을 확인해요.</div>'}
    <div class="foot">에즈에 새 시상안이 올라오면 동기화 때 원본을 가져와 표를 읽고 아래 '등록된 시책'에 <b>자동</b>으로 넣어요. 직접 등록한 시책과 겹치면 직접 등록한 것을 써요. 자동 등록은 원본과 한 번 맞춰 보고, 틀리면 수정하거나 끄세요.</div></div>`;
}
function bindEzDocs(box, docs, reload){
  box.querySelectorAll('[data-ezv]').forEach(b => b.onclick = async () => {
    const d = docs.find(x => x.id === b.closest('[data-ezd]').dataset.ezd);
    const w = window.open('', '_blank');
    const { data, error } = await sb.storage.from('ez-docs').createSignedUrl(d.storage_path, 600);
    if (error || !data) { if (w) w.close(); return toast('원본을 열지 못했어요' + (error ? ': ' + error.message : '')); }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  });
  box.querySelectorAll('[data-ezr]').forEach(b => b.onclick = async () => {
    const d = docs.find(x => x.id === b.closest('[data-ezd]').dataset.ezd);
    if (!confirm(`'${d.file_name}'을 다시 읽을까요? 이 파일로 자동 등록한 시책은 새로 읽은 내용으로 바뀌어요. 쪽수가 많으면 몇 분 걸려요.`)) return;
    b.disabled = true;
    const { data: ss } = await sb.auth.getSession();
    const pages = Math.max(1, d.pages || 1), step = 3; let r = {};
    for (let from = 1; from <= pages && !r.error; from += step) {   // 서버 시간 제한 때문에 3쪽씩
      const to = Math.min(pages, from + step - 1); b.textContent = pages > step ? `읽는 중 ${to}/${pages}쪽` : '읽는 중…';
      r = await fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'incentive_parse', doc_id: d.id, from_page: from, to_page: to, pages }) }).then(x => x.json()).catch(e => ({ error: e.message }));
    }
    toast(r.error ? '읽기 실패: ' + r.error : `시책 ${r.items || 0}개 등록했어요`); S.salLoaded = false; reload();
  });
}
async function viewIncAdmin(box){
  box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const [{ data, error }, ezq] = await Promise.all([
    sb.from('incentives').select('*').order('period_to', { ascending: false }).limit(200),
    Promise.resolve(sb.from('ez_incentive_docs').select('id,category,post_title,posted_at,file_name,file_at,month,storage_path,mime,pages,status,n_items,note').order('file_at', { ascending: false }).limit(60)).catch(() => ({ data: null })),
  ]);
  if (error) return (box.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  const ezDocs = ezq && !ezq.error ? (ezq.data || []) : null;   // 039 적용 전이면 카드 안 보임
  const ed = S.incEdit || null;
  const c = (ed && ed.config) || {};
  const std = [10, 20, 30, 50, 70, 100];
  box.innerHTML = (ed ? '' : ezDocsCard(ezDocs)) + `
    <div class="card"><div class="card-h"><h2>${ed && ed.id ? '시책 수정' : '시책 등록'}</h2>${ed ? '<button class="btn small ghost" id="incCancel">취소</button>' : ''}</div>
      <div class="grid2">
        <div><label>보험사 (비우면 전 보험사)</label><input id="iIns" list="iInsList" value="${esc(ed?.insurer || '')}" placeholder="예: 삼성화재" /><datalist id="iInsList">${[...new Set((window.INSURERS || []).map(x => x[1]))].map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div><label>종류</label><select id="iKind">${Object.entries(INC_KIND).map(([k, l]) => `<option value="${k}" ${ed?.kind === k ? 'selected' : ''}>${l}${k === 'next' ? ' (다음 달 지급)' : k === 'w13' ? ' (13개월 뒤 지급)' : ' (여러 달 연속)'}</option>`).join('')}</select></div>
        <div style="grid-column:1/-1"><label>이름</label><input id="iName" value="${esc(ed?.name || '')}" placeholder="예: 삼성 11월 4주차 추가시상 750%" /></div>
        <div><label>시작일</label><input type="date" id="iFrom" value="${ed?.period_from || ''}" /></div>
        <div><label>종료일</label><input type="date" id="iTo" value="${ed?.period_to || ''}" /></div>
      </div>
      <div id="iTierBox">
        <div class="grid2"><div><label>시상률 (%)</label><input id="iRate" inputmode="decimal" value="${c.rate ?? ''}" placeholder="예: 380" /></div>
          <div><label>구간 방식</label><select id="iMode"><option value="std" ${(c.tiers || []).length && tiersText(c.tiers) === tiersText(std.map(m => ({ min: m * 10000, pay: Math.round(m * 10000 * (c.rate || 0) / 100) }))) ? 'selected' : ''}>10·20·30·50·70·100만 구간</option><option value="custom" ${(c.tiers || []).length && !(tiersText(c.tiers) === tiersText(std.map(m => ({ min: m * 10000, pay: Math.round(m * 10000 * (c.rate || 0) / 100) })))) ? 'selected' : ''}>구간 직접 입력</option><option value="flat" ${ed && !(c.tiers || []).length ? 'selected' : ''}>구간 없이 실적 × 시상률 (월누계)</option></select></div></div>
        <div id="iCustom"><label>구간 (만원, 실적=시상금)</label><input id="iTiers" value="${esc(tiersText(c.tiers))}" placeholder="10=38, 20=76, 30=114, 50=190, 70=266, 100=380" /></div>
      </div>
      <div id="iStreakBox">
        <label>기간 나누기 (한 줄에 하나: 시작~끝)</label><textarea id="iParts" rows="3" placeholder="2026-10-19~2026-10-31&#10;2026-11-01~2026-11-30&#10;2026-12-01~2026-12-31">${esc((c.parts || []).map(p => p.from + '~' + p.to).join('\n'))}</textarea>
        <label>단계 (만원, 각 기간 실적…=시상금)</label><textarea id="iSt" rows="5" placeholder="10,20,20=100&#10;20,30,30=160">${esc((c.stiers || []).map(t => t.req.map(r => r / 10000).join(',') + '=' + t.pay / 10000).join('\n'))}</textarea>
      </div>
      <div class="grid2">
        <div><label>포함 상품 (상품명에 이 말이 있는 것만, 쉼표)</label><input id="iIncl" value="${esc((c.incl || []).join(', '))}" placeholder="예: 펫, 캣" /></div>
        <div><label>제외 상품 (쉼표)</label><input id="iExcl" value="${esc((c.excl || []).join(', '))}" placeholder="예: 실손, 펫, 라이프업, 단체" /></div>
        <div><label>건당 한도 (만원, 0=한도없음)</label><input id="iCaps" value="${esc(capsText(c.caps))}" placeholder="기본=30, 덴탈=10, 무해지=0" /></div>
        <div><label>대상</label><select id="iKinds"><option value="damage">장기(인보험)만</option><option value="damage,general" ${(c.kinds || []).includes('general') ? 'selected' : ''}>장기 + 일반(재물)</option><option value="life" ${(c.kinds || []).includes('life') ? 'selected' : ''}>생보</option></select></div>
        <div><label>지급월 (비우면 자동)</label><input type="month" id="iPay" value="${c.pay_month || ''}" /></div>
        <div><label>본인 계약</label><select id="iSelf"><option value="1">제외</option><option value="0" ${c.excl_self === false || (ed && !c.excl_self) ? 'selected' : ''}>포함</option></select></div>
        <div style="grid-column:1/-1"><label>메모 (FC 화면에 보여요)</label><input id="iNote" value="${esc(c.note || '')}" placeholder="예: 본인계약/단체/실손/펫 제외" /></div>
      </div>
      <button class="btn block" id="iSave">${ed && ed.id ? '수정 저장' : '등록'}</button>
      <div class="foot">에즈 시책표는 위 '에즈 시책표'에서 자동으로 등록돼요. 에즈에 없는 시책만 여기서 직접 넣으세요. 등록된 보험사·기간은 급여 계산의 기본 가정(익월 400%·주간 13회차 800%) 대신 이 시책으로 계산해요.</div></div>
    <div class="card"><div class="card-h"><h2>등록된 시책</h2><span class="sub">${data.length}개</span></div>
      ${data.length ? data.map(x => `<div class="exp-item${x.active ? '' : ' done'}" data-id="${x.id}"><div><div class="t1">${esc(x.name)} <span class="tag t-sub">${INC_KIND[x.kind]}</span>${x.config?.auto ? ' <span class="tag t-warn">자동</span>' : ''}${x.active ? '' : ' <span class="tag t-sub">꺼짐</span>'}</div>
        <div class="t2">${esc(x.insurer || '전 보험사')} · ${x.period_from} ~ ${x.period_to}${x.config?.rate ? ' · ' + x.config.rate + '%' : ''}${(x.config?.tiers || []).length ? ' · 구간 ' + x.config.tiers.length + '개' : ''}${x.config?.auto && x.config?.src ? ' · 원본 ' + esc(x.config.src) : ''}</div></div>
        <div style="display:flex;gap:4px"><button class="btn small ghost" data-ie="1">수정</button><button class="btn small ghost" data-it="1">${x.active ? '끄기' : '켜기'}</button><button class="icon-btn" data-id2="1" aria-label="삭제">${ic('x')}</button></div></div>`).join('') : '<div class="empty">아직 없어요.</div>'}</div>`;
  if (ezDocs) bindEzDocs(box, ezDocs, () => viewIncAdmin(box));
  const sync = () => { const k = $('iKind').value, mode = $('iMode').value; $('iStreakBox').classList.toggle('hidden', k !== 'streak'); $('iTierBox').classList.toggle('hidden', k === 'streak'); $('iCustom').classList.toggle('hidden', mode !== 'custom'); };
  $('iKind').onchange = sync; $('iMode').onchange = sync; sync();
  if ($('incCancel')) $('incCancel').onclick = () => { S.incEdit = null; viewIncAdmin(box); };
  $('iSave').onclick = async () => {
    const kind = $('iKind').value, rate = Number($('iRate').value) || 0, mode = $('iMode').value;
    const row = { insurer: $('iIns').value.trim(), kind, name: $('iName').value.trim(), period_from: $('iFrom').value, period_to: $('iTo').value };
    if (!row.name || !row.period_from || !row.period_to) return toast('이름과 기간을 넣어 주세요');
    const list = (id) => $(id).value.split(',').map(s => s.trim()).filter(Boolean);
    const cfg = { kinds: $('iKinds').value.split(','), incl: list('iIncl'), excl: list('iExcl'), caps: parseCaps($('iCaps').value), excl_self: $('iSelf').value === '1', note: $('iNote').value.trim() };
    if ($('iPay').value) cfg.pay_month = $('iPay').value;
    if (kind === 'streak'){
      cfg.parts = $('iParts').value.split('\n').map(l => l.trim().match(/^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})$/)).filter(Boolean).map(m => ({ from: m[1], to: m[2] }));
      cfg.stiers = $('iSt').value.split('\n').map(l => l.trim().match(/^([\d.,\s]+)=\s*([\d.]+)$/)).filter(Boolean).map(m => ({ req: m[1].split(',').map(v => Number(v) * 10000), pay: Number(m[2]) * 10000 }));
      if (!cfg.parts.length || !cfg.stiers.length) return toast('기간과 단계를 확인해 주세요');
      if (cfg.stiers.some(t => t.req.length !== cfg.parts.length)) return toast('단계마다 기간 수만큼 실적을 적어 주세요');
    } else {
      if (!rate && mode !== 'custom') return toast('시상률을 넣어 주세요');
      cfg.rate = rate;
      cfg.tiers = mode === 'std' ? std.map(m => ({ min: m * 10000, pay: Math.round(m * 10000 * rate / 100) })) : mode === 'custom' ? parseTiers2($('iTiers').value) : [];
      if (mode === 'custom' && !cfg.tiers.length) return toast('구간을 "10=38, 20=76" 처럼 적어 주세요');
    }
    row.config = cfg;
    const q = ed && ed.id ? sb.from('incentives').update(row).eq('id', ed.id) : sb.from('incentives').insert(row);
    const { error } = await q;
    if (error) return toast('실패: ' + error.message);
    toast(ed && ed.id ? '수정했어요' : '등록했어요'); S.incEdit = null; S.salLoaded = false; viewIncAdmin(box);
  };
  box.querySelectorAll('[data-ie]').forEach(b => b.onclick = () => { S.incEdit = data.find(x => x.id === b.closest('[data-id]').dataset.id); viewIncAdmin(box); window.scrollTo(0, 0); });
  box.querySelectorAll('[data-it]').forEach(b => b.onclick = async () => { const x = data.find(y => y.id === b.closest('[data-id]').dataset.id); const { error } = await sb.from('incentives').update({ active: !x.active }).eq('id', x.id); if (error) toast('실패: ' + error.message); else { S.salLoaded = false; viewIncAdmin(box); } });
  box.querySelectorAll('[data-id2]').forEach(b => b.onclick = async () => { const x = data.find(y => y.id === b.closest('[data-id]').dataset.id); if (!confirm(`'${x.name}' 시책을 지울까요?`)) return; const { error } = await sb.from('incentives').delete().eq('id', x.id); if (error) toast('실패: ' + error.message); else { S.salLoaded = false; viewIncAdmin(box); } });
}

/* 내 정보 */
/* 폰 알림 (웹 푸시) — 매주 화 12시 위클리 · 매월 1일 12시 먼슬리 · 20일 확정 */
const PUSH_FN = SUPABASE_URL + '/functions/v1/rank-notify';
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const b64u = (s) => { const p = '='.repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
async function pushState(){
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { can: false, why: isIOS() && !isStandalone() ? 'ios-home' : 'unsupported' };
  const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
  return { can: true, perm: Notification.permission, sub };
}
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
const isAndroid = () => /android/i.test(navigator.userAgent);
const CHROME_URL = 'intent://seo9785.github.io/power-fc/?tab=more#Intent;scheme=https;package=com.android.chrome;end';
const isInApp = () => /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
async function pushOn(){
  if (window.PF_DEMO) return toast('체험 모드에서는 알림을 켤 수 없어요');
  const btn = $('pOn'); if (btn){ btn.disabled = true; btn.textContent = '알림 켜는 중…'; }
  const done = (m) => { if (btn){ btn.disabled = false; btn.textContent = '이 폰에서 알림 받기'; } if (m) toast(m); };
  let step = '준비'; const at = (x) => { step = x; if (btn) btn.textContent = `알림 켜는 중… (${x})`; };
  try {
    if (isInApp()) return done('카톡·네이버 안의 브라우저에서는 알림을 켤 수 없어요. 크롬이나 홈 화면 앱으로 열어 주세요');
    const st = await withTimeout(pushState(), 8000, '앱 준비가 늦어요');
    if (!st.can) return done(st.why === 'ios-home' ? '아이폰은 먼저 홈 화면에 추가한 앱에서 켜 주세요' : '이 브라우저는 알림을 지원하지 않아요');
    at('권한');
    const perm = Notification.permission === 'granted' ? 'granted' : await withTimeout(Notification.requestPermission(), 10000, '허용 창이 안 떠요');
    if (perm !== 'granted') return done('알림이 꺼져 있어요. 폰 설정 → 애플리케이션 → 크롬(또는 파워지점) → 알림을 허용해 주세요');
    at('키');
    let key = (await withTimeout(sb.rpc('push_public_key'), 10000, '서버 응답이 늦어요')).data;
    if (!key){ const r = await fetch(PUSH_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY }, body: JSON.stringify({ action: 'init' }) }).then(r => r.json()).catch(() => ({})); key = r.publicKey; }
    if (!key) return done('알림 서버 준비가 아직 안 됐어요');
    at('등록');
    const reg = await withTimeout(navigator.serviceWorker.ready, 8000, '앱 준비가 늦어요');
    let sub = await reg.pushManager.getSubscription();
    if (!sub){
      try { sub = await withTimeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }), 12000, '구글 알림 서버 연결이 안 돼요'); }
      catch (e1){ // 예전 키로 남은 등록 정리 후 한 번 더
        const old = await reg.pushManager.getSubscription(); if (old) await old.unsubscribe().catch(() => {});
        sub = await withTimeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }), 12000, '구글 알림 서버 연결이 안 돼요');
      }
    }
    at('저장');
    const j = sub.toJSON();
    const { error } = await sb.from('push_subs').upsert({ member_id: S.me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: navigator.userAgent.slice(0, 200) }, { onConflict: 'endpoint' });
    if (error) return done('등록 실패: ' + error.message);
    done('이 폰에서 알림을 받아요'); renderPushCard();
  } catch (e){
    const m = String(e && (e.message || e.name) || e);
    const hint = /permission|denied|NotAllowed/i.test(m) ? ' — 폰 설정 → 애플리케이션 → 크롬 → 알림 허용 후 다시 눌러 주세요'
      : step === '권한' && isAndroid() ? ' — 아래 [크롬에서 열어 켜기]를 눌러 주세요'
      : /push service|AbortError|not available/i.test(m) ? ' — 크롬을 최신으로 업데이트하고, 절전(배터리 최적화)에서 크롬을 빼 주세요' : '';
    done(`알림 켜기 실패(${step}): ${m}${hint}`); if (step === '권한') renderPushCard(true);
  }
}
async function pushOff(){
  const st = await pushState(); if (st.sub){ await sb.from('push_subs').delete().eq('endpoint', st.sub.endpoint); await st.sub.unsubscribe().catch(() => {}); }
  toast('이 폰 알림을 껐어요'); renderPushCard();
}
async function pushTest(){
  const { data } = await sb.auth.getSession();
  const r = await fetch(PUSH_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + data.session.access_token }, body: JSON.stringify({ action: 'test' }) }).then(r => r.json()).catch(e => ({ error: e.message }));
  toast(r.error ? '실패: ' + r.error : r.ok ? '테스트 알림을 보냈어요' : '보낼 폰이 없어요 — 알림을 먼저 켜 주세요');
}
async function renderPushCard(stuck){
  const box = $('pushCard'); if (!box) return;
  const st = await pushState(); const on = st.can && st.perm === 'granted' && st.sub;
  box.innerHTML = `<div class="card"><div class="card-h"><h2>폰 알림</h2><span class="tag ${on ? 't-ok' : 't-sub'}">${on ? '켜짐' : '꺼짐'}</span></div>
    <div class="foot" style="margin-top:0">매주 화 12시 위클리 랭킹 · 매월 1일 12시 지난달 먼슬리 · 20일 12시 먼슬리 확정(반송·철회 반영)</div>
    ${!st.can ? `<div class="exp-note" style="margin-top:10px">${st.why === 'ios-home' ? '아이폰은 Safari 공유 버튼 → <b>홈 화면에 추가</b>한 뒤, 홈 화면의 파워지점 앱에서 켤 수 있어요 (iOS 16.4 이상).' : '이 브라우저는 알림을 지원하지 않아요. 크롬이나 홈 화면 앱에서 열어 주세요.'}</div>`
      : on ? `<div style="display:flex;gap:8px;margin-top:12px"><button class="btn ghost" id="pTest" style="flex:1">테스트 알림</button><button class="btn ghost" id="pOff" style="flex:1">이 폰 알림 끄기</button></div>`
      : `<button class="btn block" id="pOn">이 폰에서 알림 받기</button>${st.perm === 'denied' ? '<div class="err">알림이 차단돼 있어요. 폰 설정 → 앱/사이트 알림에서 허용해 주세요.</div>' : ''}${isAndroid() && (isStandalone() || stuck) ? `<div class="exp-note" style="margin-top:10px">${stuck ? '<b>허용 창이 안 떴어요.</b> ' : ''}홈 화면 앱에서는 허용 창이 안 뜨는 폰이 있어요. 그럴 땐 <b>크롬에서 한 번만</b> 켜면 이 앱에도 알림이 와요.</div><div style="display:flex;gap:8px;margin-top:8px"><a class="btn ghost" style="flex:1;text-align:center" href="${CHROME_URL}">크롬에서 열어 켜기</a><button class="btn ghost" id="pCopy" style="flex:1">주소 복사</button></div>` : ''}`}</div>`;
  if ($('pOn')) $('pOn').onclick = pushOn;
  if ($('pOff')) $('pOff').onclick = pushOff;
  if ($('pTest')) $('pTest').onclick = pushTest;
  if ($('pCopy')) $('pCopy').onclick = () => navigator.clipboard.writeText('https://seo9785.github.io/power-fc/?tab=more').then(() => toast('주소를 복사했어요. 크롬 주소창에 붙여넣어 주세요'), () => toast('seo9785.github.io/power-fc 를 크롬에 입력해 주세요'));
}

async function pushPrompt(){ // 알림 안 켠 사람에게 한 번 안내 (닫으면 다시 안 뜸)
  try { if (!mine() || localStorage.getItem('pf_push_nag')) return; } catch (_) { return; }
  if (typeof SETUP !== 'undefined') return;   // 알림 켜기는 설정 안내(setup.js)가 매일 챙김
  const st = await pushState(); if (!st.can || st.sub || st.perm === 'denied') return;
  const v = $('view'); if (!v || $('pushNag')) return;
  const el = document.createElement('div'); el.className = 'card'; el.id = 'pushNag';
  el.innerHTML = `<div class="row-b"><b>랭킹 알림 받기</b><button class="icon-btn" id="pnX" aria-label="닫기">${ic('x')}</button></div>
    <div class="foot" style="margin-top:4px">매주 화 12시 위클리 · 매월 1일 먼슬리 · 20일 확정 순위를 폰 알림으로 받아요.</div><button class="btn block" id="pnOn" style="margin-top:10px">알림 켜기</button>`;
  const top = v.querySelector('.home-top'); (top ? top.nextSibling : v.firstChild) ? v.insertBefore(el, top ? top.nextSibling : v.firstChild) : v.appendChild(el);
  $('pnX').onclick = () => { try { localStorage.setItem('pf_push_nag', '1'); } catch (_) {} el.remove(); };
  $('pnOn').onclick = async () => { await pushOn(); const s2 = await pushState(); if (s2.sub) el.remove(); };
}

function viewMore(){
  const v = $('view');
  v.innerHTML = `<div id="setupCard"></div><div id="noticeCard"></div><div id="fbCard"></div><div class="card"><h2>내 정보</h2>
      <label>이름</label><input id="mName" value="${esc(S.me.name)}" />
      <label>휴대폰</label><input id="mPhone" value="${esc(S.me.phone || '')}" />
      ${isTrainee() ? '' : `<label>메리츠 사번</label><input id="mMz" inputmode="numeric" value="${esc(S.me.meritz_no || '')}" placeholder="숫자 9자리" /><div class="sub" id="mMzHint" style="margin-top:4px"></div>`}
      <button class="btn block" id="saveMe">저장</button></div>
    ${isSec() || isTrainee() ? '' : '<div id="credBox"></div>'}
    <div class="card" ${isTrainee() ? 'hidden' : ''}><h2>다이렉트 자동차보험 내 주소</h2>
      <div class="muted" style="font-size:12px">에즈라이프 전산에 있는 <b>내 고유 주소</b>(azm.kr/…)를 붙여넣어 주세요. 고객이 이 주소로 가입해야 수수료가 나에게 잡혀요.</div>
      <input id="carLink" inputmode="url" placeholder="https://azm.kr/xxxx" value="${esc(S.me.car_link || '')}" style="margin-top:8px" />
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" style="flex:2" id="carSave">저장</button>${S.me.car_link ? `<a class="btn ghost" style="flex:1;text-align:center" href="${esc(S.me.car_link)}" target="_blank" rel="noopener">열어 보기</a>` : ''}</div></div>
    <div class="card"><h2>비밀번호 바꾸기</h2><label>새 비밀번호 (8자 이상)</label><input id="np" type="password" autocomplete="new-password" />
      <button class="btn block" id="chgPw">바꾸기</button></div>
    ${isTrainee() ? '' : '<div id="refBox"></div>'}
    <div id="pushCard"></div>
    ${seasonAdminHtml()}
    ${installHint()}
    <div class="card"><button class="btn ghost block" id="out">로그아웃</button><div class="muted" id="appVer" style="margin-top:8px;text-align:center">파워지점 ${APP_VER}</div></div>`;
  appVerShow();
  bindSeasonAdmin(); renderPushCard(); renderNoticeCard(); renderMyRefs(); renderFbCard();
  if (typeof SETUP !== 'undefined') SETUP.card($('setupCard')).catch(() => {});
  if ($('credBox')) SEC.credBox($('credBox'), { mine: true }).catch(() => {});   // 보험사 전산 아이디·비번 (암호화, 비서가 고등 요청 처리할 때 씀)
  mzHint($('mMz'), $('mMzHint'));
  $('saveMe').onclick = async () => { const mz = ($('mMz')?.value || S.me.meritz_no || '').replace(/\s/g, ''); if (mz && !/^[0-9A-Za-z-]{4,20}$/.test(mz)) return toast('메리츠 사번은 숫자·영문 4~20자로 넣어 주세요');
    const { error } = await sb.from('profiles').update({ name: $('mName').value.trim(), phone: $('mPhone').value.trim() || null, ...('meritz_no' in S.me || mz ? { meritz_no: mz || null } : {}) }).eq('id', S.me.id); if (error) toast(error.message); else { toast('저장했어요'); await loadMe(); renderShell(); } };
  $('carSave').onclick = async () => {
    const u = normCar($('carLink').value);
    if (u && !CAR_RE.test(u)) return toast('에즈 다이렉트 주소(https://azm.kr/…)를 그대로 붙여넣어 주세요');
    const { error } = await sb.from('profiles').update({ car_link: u || null }).eq('id', S.me.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast(u ? '저장했어요. 업무 › 자동차보험 안내에서 보낼 수 있어요' : '주소를 지웠어요'); S.me.car_link = u || null; S.carDue = null; viewMore();
  };
  $('chgPw').onclick = async () => { const p = $('np').value; if (p.length < 8) return toast('8자 이상 넣어 주세요'); const { error } = await sb.auth.updateUser({ password: p }); toast(error ? error.message : '비밀번호를 바꿨어요'); $('np').value = ''; };
  $('out').onclick = async () => { await sb.auth.signOut(); S.tab = 'home'; };
}

/* ---------------- 의견 보내기 (베타) ----------------
   어느 화면에서든 머리글 '의견' 버튼 → 지금 화면 이름이 같이 저장됨. 운영자는 지점 관리 › 의견에서 보고 '반영함' 처리 */
const HV_L = { today: '오늘', cust: '고객', perf: '실적', pay: '급여' };
const WV_L = { hc: '해피콜', cmp: '비교확인서', todo: '할 일', all: '최근 계약', unpaid: '미납·실효예정', lapsed: '실효', silson: '실손 5세대', every: '전체' };
function screenLabel(){
  const t = S.tab;
  if (t === 'home') return '홈 › ' + (HV_L[S.homeView || 'today'] || '오늘');
  if (t === 'work') return '계약관리 › ' + (WV_L[S.workView || 'todo'] || '');
  if (t === 'team' || t === 'branch'){ const sec = (hubSecs().find(([k]) => k === S.hubSec) || [])[1]; return (t === 'team' ? '우리 팀' : '지점 관리') + (sec ? ' › ' + sec : ''); }
  if (t === 'sec') return '비서 업무 › ' + ({ cal: '업무 캘린더', req: '요청함', card: '카드납', appt: '위촉', exam: '시험·동의서', photo: '1등 사진판', notice: '공지', collect: '취합', check: '확인 요청', ack: '확인 현황' }[S.secView || 'cal'] || '');
  if (t === 'ws') return '총무 업무 › ' + ((WS_SECS.find(([k]) => k === S.wsSec) || [])[1] || '오늘');
  if (t === 'office'){ const sec = (hubSecs().find(([k]) => k === S.hubSec) || [])[1]; return '지점 현황' + (sec ? ' › ' + sec : ''); }
  return ({ tools: '업무', rank: '랭킹', more: '내 정보', canp: '총무', sperf: '실적' })[t] || t;
}
const fbTime = (d) => { const x = new Date(d); return `${x.getMonth() + 1}.${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
const FB_SCREENS = ['홈 › 오늘', '홈 › 고객', '홈 › 실적', '홈 › 급여', '계약관리', '업무', '랭킹', '우리 팀', '총무 업무', '비서 업무', '내 정보', '알림', '설치·로그인', '기타'];
function fbSheet(screen){
  document.getElementById('ldSheet')?.remove();
  const opts = [...new Set([screen, ...FB_SCREENS].filter(Boolean))];
  const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
  d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">의견 보내기</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
    <div class="muted" style="font-size:13px;margin-top:4px">안 되는 것, 헷갈리는 것, 있었으면 하는 기능 — 한 줄도 좋아요. 서정원 부지점장에게 바로 가요.</div>
    <label>어느 화면이에요?</label><select id="fbScr">${opts.map(o => `<option>${esc(o)}</option>`).join('')}</select>
    <label>내용 *</label><textarea id="fbBody" rows="5" maxlength="2000" placeholder="예: 고객 탭에서 주소록 가져오기를 누르면 아무것도 안 떠요"></textarea>
    <button class="btn block" id="fbSend" style="margin-top:12px">보내기</button></div>`;
  document.body.appendChild(d);
  const close = () => d.remove(); $('ldX').onclick = close; d.onclick = (e) => { if (e.target === d) close(); };
  setTimeout(() => $('fbBody')?.focus(), 50);
  $('fbSend').onclick = async () => {
    const body = $('fbBody').value.trim(); if (!body) return toast('내용을 적어 주세요');
    $('fbSend').disabled = true;
    const { error } = await sb.from('feedback').insert({ body, screen: $('fbScr').value, app_ver: APP_VER, ua: navigator.userAgent.slice(0, 200) });
    $('fbSend').disabled = false;
    if (error) return toast('보내기 실패: ' + error.message);
    toast('보냈어요! 확인하고 고칠게요'); close(); if (S.tab === 'more') renderFbCard();
  };
}
async function renderFbCard(){
  const el = $('fbCard'); if (!el) return;
  const { data } = await sb.from('feedback').select('id,body,screen,status,reply,created_at').eq('member_id', S.me.id).order('created_at', { ascending: false }).limit(3);
  const mine = data || [];
  el.innerHTML = `<div class="card"><h2>의견 보내기</h2>
    <div class="muted" style="font-size:13px">베타 기간이에요. 불편한 점은 어느 화면에서든 위쪽 <b>'의견'</b> 버튼이나 여기서 보내 주세요.</div>
    <button class="btn block" id="fbGo" style="margin-top:10px">의견 보내기</button>
    ${mine.map(x => `<div class="exp-item" style="display:block;margin-top:8px"><div class="row-b"><span class="sub">${esc(x.screen || '')} · ${fbTime(x.created_at).split(' ')[0]}</span><span class="tag ${x.status === 'done' ? 't-ok' : 't-sub'}">${x.status === 'done' ? '반영됨' : '확인 중'}</span></div>
      <div style="font-size:13px;margin-top:2px;white-space:pre-line">${esc(x.body.slice(0, 120))}</div>${x.reply ? `<div class="muted" style="font-size:12.5px;margin-top:4px">↳ ${esc(x.reply)}</div>` : ''}</div>`).join('')}</div>`;
  $('fbGo').onclick = () => fbSheet(S.prevScreen || '');
}
async function fbNewCount(){ const { count } = await sb.from('feedback').select('id', { count: 'exact', head: true }).eq('status', 'new'); return count || 0; }
async function hubFeedback(){
  const h = $('hub'); if (!h) return;
  S.fbF = S.fbF || 'new';
  h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const [{ data, error }, { data: ppl }] = await Promise.all([
    sb.from('feedback').select('*').order('created_at', { ascending: false }).limit(300),
    sb.from('profiles').select('id,name,grade,team_id')]);
  if (error) return (h.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  const P = Object.fromEntries((ppl || []).map(p => [p.id, p]));
  const all = data || [], rows = all.filter(x => S.fbF === 'all' || x.status === S.fbF);
  const tn = (id) => S.teams.find(t => t.id === id)?.name || '';
  h.innerHTML = `<div class="card"><div class="seg">${[['new', `새 의견 ${all.filter(x => x.status === 'new').length}`], ['done', '반영함'], ['all', '전체']].map(([k, l]) => `<button data-fbf="${k}" class="${S.fbF === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="muted">앱 머리글 '의견' 버튼과 내 정보 › 의견 보내기로 들어온 것들이에요. 새 의견이 오면 폰 알림도 가요.</div></div>
    ${rows.length ? rows.map(x => { const p = P[x.member_id] || {}; return `<div class="card" data-fb="${x.id}"><div class="row-b"><b>${esc(p.name || '?')} <span class="sub">${esc(p.grade || '')} · ${esc(tn(p.team_id))}</span></b><span class="sub">${fbTime(x.created_at)}</span></div>
      <div class="sub" style="margin-top:2px">${esc(x.screen || '')}${x.app_ver ? ' · ' + esc(x.app_ver) : ''}</div>
      <div style="margin-top:6px;white-space:pre-line">${esc(x.body)}</div>
      ${x.status === 'done' ? `<div class="muted" style="margin-top:6px">✓ 반영함${x.reply ? ' — ' + esc(x.reply) : ''}</div>` : `<div style="display:flex;gap:6px;margin-top:8px"><input class="fbr" placeholder="답 (선택) — 보낸 사람 내 정보에 보여요" style="flex:1" /><button class="btn small" data-fbdone="1">반영함</button></div>`}</div>`; }).join('') : '<div class="card"><div class="empty">아직 없어요</div></div>'}`;
  h.querySelectorAll('[data-fbf]').forEach(b => b.onclick = () => { S.fbF = b.dataset.fbf; hubFeedback(); });
  h.querySelectorAll('[data-fbdone]').forEach(b => b.onclick = async () => {
    const c = b.closest('[data-fb]'); const reply = c.querySelector('.fbr').value.trim() || null;
    const { error } = await sb.from('feedback').update({ status: 'done', reply, done_at: new Date().toISOString() }).eq('id', c.dataset.fb);
    if (error) return toast(error.message); toast('반영함으로 바꿨어요'); hubFeedback();
  });
}
/* 오늘 화면: 가입 승인 대기 (SM은 우리 팀 FC, 지점장·운영자는 전체) */
async function renderPendToday(el){
  if (!el || !isManager()) return;
  let q = sb.from('profiles').select('id,name,requested_grade,team_id').eq('active', false).is('left_at', null);
  if (!isBranch()) q = q.eq('team_id', S.me.team_id);
  const { data } = await q; const rows = (data || []).filter(x => isBranch() || (x.requested_grade || 'FC') === 'FC');
  if (!rows.length) return (el.innerHTML = '');
  el.innerHTML = `<div class="card" style="border-left:4px solid var(--bad)"><div class="row-b"><b>가입 승인 대기 ${rows.length}명</b><span class="tag t-sub">NEW</span></div>
    <div class="foot">${esc(rows.slice(0, 4).map(x => x.name).join(', '))}${rows.length > 4 ? ` 외 ${rows.length - 4}명` : ''} — 승인해야 앱을 쓸 수 있어요</div>
    <button class="btn block" id="goPend" style="margin-top:8px">승인하러 가기</button></div>`;
  $('goPend').onclick = () => { S.tab = isBranch() ? 'branch' : 'team'; S.hubSec = 'people'; S.manageFilter = 'pending'; renderShell(); };
}

/* ---------------- 폰 설치 ---------------- */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; const b = document.getElementById('installBtn'); if (b) b.classList.remove('hidden'); });
function installHint(){
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  setTimeout(() => { const b = document.getElementById('installBtn'); if (b) b.onclick = async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); deferredPrompt = null; b.classList.add('hidden'); }; }, 0);
  return `<div class="card install"><b>폰 홈 화면에 설치하기</b><br>${ios ? '아이폰: 사파리 아래 <b>공유(□↑) → 홈 화면에 추가</b>를 누르세요.'
    : '안드로이드: 아래 버튼을 누르거나, 크롬 메뉴(⋮) → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요.'}
    <button class="btn block ${deferredPrompt ? '' : 'hidden'}" id="installBtn">앱으로 설치</button></div>`;
}
function registerSW(){
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  // 새 버전 서비스워커가 자리 잡으면 한 번만 새로고침 → 항상 최신 화면
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded){ reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });   // 앱으로 돌아올 때마다 새 버전 확인
  }).catch(() => {});
}

/* 안드로이드 뒤로가기: 바로 꺼지지 않게 — 열린 창 닫기 → 홈으로 → '한 번 더 누르면 종료' 안내 → 2초 안에 또 누르면 종료 */
(function(){
  if (!window.history || !history.pushState) return;
  let armed = false, warned = 0, reTimer = null;
  const arm = () => { if (armed) return; try { history.pushState({ pfBack: 1 }, ''); armed = true; } catch (_) {} };
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, arm, { capture: true, passive: true }));   // 사용자가 화면을 만진 뒤에 걸어야 브라우저가 인정함
  window.addEventListener('popstate', () => {
    armed = false; clearTimeout(reTimer);
    const ov = [...document.querySelectorAll('#menuWrap, .nt-wrap')].pop();
    if (ov){ const x = ov.querySelector('[data-close], button[id$="X"]'); if (x) x.click(); else ov.remove(); document.documentElement.style.overflow = ''; arm(); return; }
    if (S.me && S.me.active && S.tab !== 'home'){ S.tab = 'home'; renderShell(); scrollTo(0, 0); arm(); return; }
    if (Date.now() - warned < 2000) return;   // 2초 안에 한 번 더 → 그대로 종료
    warned = Date.now(); toast('뒤로가기를 한 번 더 누르면 앱이 종료돼요');
    reTimer = setTimeout(arm, 2000);
  });
})();

boot();
