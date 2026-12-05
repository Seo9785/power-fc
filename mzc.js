/* 메리츠 가입설계동의서 — FC가 요청 → 고객이 FC 폰에서 직접 체크·서명 → 메리츠 전산이 켜진 PC가 동의서를 만들어 서명을 넣음
   → FC 폰에 PDF가 떠서 모바일 팩스로 보냄 (새 PC 오기 전까지. 이후엔 PC가 팩스까지)
   · 이름·주민번호·서명은 PC 공개키로 잠가서만 보내고, PC가 끝내면 서버의 잠긴 원본도 지움 (db/040)
   · 받은 PDF는 이 폰에만 3일 두고 자동 삭제. 고객이 대신 서명하는 일 없게 서명은 고객 화면에서만 받음 */
const MZC_FAX = '0505-048-1000';
const MZC_LIST = 'pf_mzc_list', MZC_DAYS = 3;
const MZC_INFO_IN = 'powerfc-consent-v1', MZC_INFO_OUT = 'powerfc-consent-pdf-v1';
const MZC_ITEMS = [
  ['수집·이용', '고유식별정보 수집·이용', 0], ['수집·이용', '민감정보 수집·이용', 0], ['수집·이용', '개인(신용)정보 수집·이용', 0],
  ['제공', '고유식별정보 제공', 1], ['제공', '민감정보 제공', 1], ['제공', '개인(신용)정보 제공', 1], ['국외 제공', '개인(신용)정보 국외 제공', 2],
  ['조회', '고유식별정보 조회', 3], ['조회', '민감정보 조회', 3], ['조회', '개인(신용)정보 조회', 3],
];
const MZC_SUM = [
  { t: '수집·이용', rows: [['목적', '보험 상담, 재무설계, 인수 판단, 실손 중복 확인, 다른 보험사 가입 조회, 민원 대응, 보험료 수납'], ['항목', '고유식별(주민·외국인·여권·면허번호) / 민감(질병·상해, 교통법규 위반) / 개인(신용)(성명·연락처·주소·직업·계좌·보험계약·보험금 정보 등)'], ['보유', '동의한 날부터 1년']] },
  { t: '국내 제공', rows: [['받는 곳', '위탁 대리점·설계사, 국내 재보험사, 신용정보집중기관, 생·손보협회, 요율산출기관, 금융기관, 본인인증기관, 관련 정부기관'], ['목적', '보험 상담(보장분석 포함), 가입설계, 인수 판단, 신용정보 조회'], ['보유', '목적을 이룰 때까지']] },
  { t: '국외 제공', rows: [['받는 곳', '국외 재보험사 (메리츠화재 홈페이지에 명시)'], ['목적', '재보험 인수 판단'], ['항목', '성명, 성별, 생년월일, 보험계약정보(상품 종류, 기간)'], ['방법', '재보험 계약 때 온라인 전송']] },
  { t: '조회', rows: [['조회 기관', '신용정보집중기관, 생·손보협회, 요율산출기관, 금융기관, 본인인증기관, 정부기관, 자동차 제조사'], ['항목', '고유식별 / 민감 / 개인(신용)(군 운전경력, 자동차 등록 정보 포함)'], ['효력', '동의한 날부터 청약 때까지, 최대 3개월']] },
];

function mzcLocal(){ let a = []; try { a = JSON.parse(lsGet(MZC_LIST) || '[]'); } catch (_) {} const cut = Date.now() - MZC_DAYS * 864e5; return (Array.isArray(a) ? a : []).filter(x => new Date(x.at).getTime() > cut); }
function mzcSaveLocal(a){ try { localStorage.setItem(MZC_LIST, JSON.stringify(a)); } catch (_) {} }
const mzcKeys = () => SEAL.idb('keys'), mzcFiles = () => SEAL.idb('files');
async function mzcSweep(){   // 3일 지난 PDF·키 지우기
  const live = new Set(mzcLocal().map(x => x.id));
  try { for (const k of await mzcFiles().keys()) if (!live.has(k)) await mzcFiles().del(k); for (const k of await mzcKeys().keys()) if (!live.has(k) && !String(k).startsWith('cmp:')) await mzcKeys().del(k); } catch (_) {}
}
const mzcMask = (n) => { n = String(n || ''); return n.length <= 1 ? n : n[0] + '○'.repeat(n.length - 2) + n.slice(-1); };
const mzcTime = (t) => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/* 업무 탭 카드 */
async function renderMzc(){
  const box = $('mzcBox'); if (!box) return;
  const list = mzcLocal(); mzcSaveLocal(list);
  const st = S.mzcSt || (S.mzcSt = {});
  const tag = (x) => {
    const s = st[x.id] || {};
    if (x.got) return '<span class="tag t-ok">PDF 받음</span>';
    if (s.status === 'fail') return '<span class="tag red">못 만듦</span>';
    if (s.status === 'working') return '<span class="tag t-warn">동의서 만드는 중</span>';
    if (s.status === 'gone') return '<span class="tag t-sub">시간이 지나 사라짐</span>';
    return `<span class="tag t-sub">대기${s.ahead ? ' · 앞에 ' + s.ahead + '건' : ''}</span>`;
  };
  box.innerHTML = `<div class="card"><div class="row-b"><h2 style="margin:0">메리츠 동의서</h2><button class="btn small" id="mzcNew">동의 요청 만들기</button></div>
    <div class="muted" style="font-size:12px;margin-top:6px">고객이 이 폰에서 직접 체크하고 서명하면, 메리츠 전산이 켜진 PC가 가입설계동의서를 만들어 서명을 넣어 보내요. PDF(FC용·공용 코드용 2장, 6쪽)가 오면 모바일 팩스로 <b>${MZC_FAX}</b>에 한 번에 보내 주세요. 동의가 들어가면 보장분석을 메리츠에서 읽을 수 있어요(90일).</div>
    ${list.length ? `<div style="margin-top:10px">${list.slice().reverse().map(x => {
      const s = st[x.id] || {};
      return `<div style="padding:11px 0;border-top:1px solid var(--line2)"><div class="row-b"><b>${esc(x.name)} <span class="muted" style="font-size:12px;font-weight:500">${mzcTime(x.at)}</span></b>${tag(x)}</div>
        ${s.status === 'fail' ? `<div class="muted" style="font-size:12px;margin-top:4px">까닭: ${esc(s.msg || '알 수 없음')}. 다시 요청해 주세요.</div>` : ''}
        ${x.got ? `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn small" data-mzcfax="${x.id}">모바일 팩스로 보내기</button><button class="btn small ghost" data-mzcview="${x.id}">PDF 보기</button><button class="btn small ghost" data-mzcdone="${x.id}">보냈어요</button></div>` : ''}
        ${!x.got && ['fail', 'gone'].includes(s.status) ? `<div style="margin-top:6px"><button class="btn small ghost" data-mzcdone="${x.id}">목록에서 지우기</button></div>` : ''}</div>`;
    }).join('')}</div>
    <div class="row-b" style="margin-top:6px;padding-top:10px;border-top:1px solid var(--line2)"><span class="muted" style="font-size:12px">메리츠 자동 팩스 <b style="color:var(--text)">${MZC_FAX}</b></span><button class="btn small ghost" id="mzcFaxNo">번호 복사</button></div>
    <div class="muted" style="font-size:11.5px;margin-top:6px">받은 PDF는 이 폰에만 ${MZC_DAYS}일 두고 자동으로 지워요. 서버에는 남지 않아요.</div>` : ''}</div>`;
  $('mzcNew').onclick = () => mzcOpen();
  const fx = $('mzcFaxNo'); if (fx) fx.onclick = () => copyText(MZC_FAX.replace(/-/g, ''), '팩스 번호를 복사했어요');
  box.querySelectorAll('[data-mzcfax]').forEach(b => b.onclick = () => mzcShare(b.dataset.mzcfax));
  box.querySelectorAll('[data-mzcview]').forEach(b => b.onclick = () => mzcView(b.dataset.mzcview));
  box.querySelectorAll('[data-mzcdone]').forEach(b => b.onclick = async () => {
    const id = b.dataset.mzcdone; const x = mzcLocal().find(y => y.id === id);
    if (x && x.got && !confirm(`${x.name} 님 동의서를 팩스로 보냈나요? 이 폰에서 PDF를 지울게요.`)) return;
    mzcSaveLocal(mzcLocal().filter(y => y.id !== id)); try { await mzcFiles().del(id); await mzcKeys().del(id); } catch (_) {}
    if (!window.PF_DEMO) sb.from('consent_requests').delete().eq('id', id).then(() => {});
    renderMzc();
  });
  mzcPoll();
}

/* 기다리는 요청 상태 보기 · 다 된 PDF 받아서 풀기 (카드가 화면에 있는 동안만 5초마다) */
async function mzcPoll(){
  clearTimeout(S.mzcT);
  const box = $('mzcBox') || $('qkWatch'); if (!box) return;   // qkWatch: 상담하기 기다리는 화면
  const wait = mzcLocal().filter(x => !x.got && !['fail', 'gone'].includes((S.mzcSt || {})[x.id]?.status));
  if (!wait.length) return;
  let changed = false;
  try {
    if (window.PF_DEMO) { for (const x of wait) changed = (await mzcDemoTick(x)) || changed; }
    else {
      const { data, error } = await sb.from('consent_requests').select('id,status,msg').in('id', wait.map(x => x.id));
      if (!error){
        const got = Object.fromEntries((data || []).map(r => [r.id, r]));
        for (const x of wait){
          const r = got[x.id], prev = S.mzcSt[x.id] || {};
          if (!r){ S.mzcSt[x.id] = { status: 'gone' }; changed = true; continue; }
          if (r.status === 'done'){ changed = (await mzcFetch(x)) || changed; continue; }
          let ahead = prev.ahead;
          if (r.status === 'wait'){ const a = await sb.rpc('consent_ahead', { p_id: x.id }); ahead = a.data || 0; }
          if (prev.status !== r.status || prev.ahead !== ahead || prev.msg !== r.msg){ S.mzcSt[x.id] = { status: r.status, msg: r.msg, ahead }; changed = true; }
        }
      }
    }
  } catch (_) {}
  if (changed && $('qkWatch') && typeof MEET !== 'undefined') MEET.quickTick();
  if (changed && $('mzcBox') && !$('mzcSheet')) return renderMzc();
  S.mzcT = setTimeout(mzcPoll, 5000);
}
async function mzcFetch(x){
  const { data, error } = await sb.from('consent_requests').select('payload').eq('id', x.id).single();
  if (error || !data?.payload) return false;
  const priv = await mzcKeys().get(x.id);
  if (!priv){ S.mzcSt[x.id] = { status: 'fail', msg: '이 폰의 열쇠가 없어요(앱 데이터가 지워졌어요)' }; return true; }
  try {
    const pdf = await SEAL.open(priv, x.id, data.payload, MZC_INFO_OUT);
    await mzcFiles().set(x.id, pdf);
    await sb.from('consent_requests').delete().eq('id', x.id);   // 받았으면 서버에서 바로 지움
    mzcSaveLocal(mzcLocal().map(y => y.id === x.id ? { ...y, got: true } : y));
    toast(`${x.name} 님 동의서가 왔어요. 모바일 팩스로 보내 주세요`);
    return true;
  } catch (_) { S.mzcSt[x.id] = { status: 'fail', msg: 'PDF를 열지 못했어요' }; return true; }
}
async function mzcPdfFile(id){
  const x = mzcLocal().find(y => y.id === id); const b = await mzcFiles().get(id);
  if (!x || !b){ toast('PDF가 없어요. 다시 요청해 주세요'); return null; }
  return new File([b], `메리츠동의서_${x.name}_${x.at.slice(0, 10)}.pdf`, { type: 'application/pdf' });
}
async function mzcShare(id){
  const f = await mzcPdfFile(id); if (!f) return;
  if (navigator.canShare && navigator.canShare({ files: [f] })){
    try { await navigator.share({ files: [f], title: f.name, text: `메리츠 자동 팩스 ${MZC_FAX}` }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`PDF를 저장했어요. 모바일 팩스 앱에서 ${MZC_FAX}로 보내 주세요`);
}
async function mzcView(id){
  const f = await mzcPdfFile(id); if (!f) return;
  const u = URL.createObjectURL(f); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 120000);
}

/* 요청 만들기 → 고객 체크 → 고객 서명 (한 화면 전체를 덮는 창) */
function mzcOpen(opt){   // opt: { name, after(info) } — 상담하기(meet.js)에서 열 때 이름을 채우고, 제출 뒤 이어서 보장 불러오기
  opt = opt || {};
  S.mzc = { after: opt.after || null, step: 'fc', name: opt.name || '', rrn1: '', rrn2: '', checks: Array(10).fill(false), open: -1, sign: null, guard: false, guardians: [{ kind: '부', name: '', sign: null }], jointOk: false };
  mzcDraw();
}
function mzcClose(force){
  const M = S.mzc; if (!force && M && M.step !== 'fc' && !confirm('고객 체크·서명을 그만둘까요? 적은 내용은 지워져요.')) return;
  S.mzc = null; $('mzcSheet')?.remove(); document.body.style.overflow = ''; renderMzc();
}
async function mzcPcKey(){
  if (window.PF_DEMO) return '{"demo":1}';
  const { data, error } = await sb.from('pc_keys').select('pubkey,updated_at').eq('name', 'meritz').maybeSingle();
  if (error) throw new Error(error.message);
  return data?.pubkey || null;
}
function mzcDraw(){
  const M = S.mzc; if (!M) return;
  let d = $('mzcSheet'); if (!d){ d = document.createElement('div'); d.id = 'mzcSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
  const done = M.checks.filter(Boolean).length;
  const head = (t, cust) => `<div class="mzc-top"><button class="mzc-back" id="mzcBack">이전</button><b>${t}</b>${cust ? '<span class="mzc-pill">고객 화면</span>' : ''}</div>`;
  const foot = (label, ok) => `<div class="mzc-foot"><button class="btn block" id="mzcNext"${ok ? '' : ' disabled'}>${label}</button></div>`;
  const copy = `<div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
  let h = '';
  if (M.step === 'fc'){
    const code = S.me?.meritz_no;
    h = head('메리츠 동의 요청') + `<div class="mzc-body">
      <div class="card"><label style="margin-top:0">고객 이름</label><input id="mzcName" value="${esc(M.name)}" autocomplete="off" placeholder="예: 홍길동" />
        <label>주민등록번호</label><div style="display:flex;gap:8px;align-items:center"><input id="mzcR1" value="${esc(M.rrn1)}" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="앞 6자리" style="flex:1" /><span class="muted">-</span><input id="mzcR2" value="${esc(M.rrn2)}" type="password" inputmode="numeric" maxlength="7" autocomplete="off" placeholder="뒤 7자리" style="flex:1" /></div>
        <div class="muted" style="font-size:12px;margin-top:6px">암호화해서 동의서를 만드는 PC로만 보내고, 동의서를 만들면 바로 지워요. 이 폰에도 남기지 않아요.</div></div>
      <div class="card"><div class="muted" style="font-size:12px;font-weight:700;margin-bottom:6px">동의 받을 코드</div>
        <div class="row-b" style="padding:8px 0;border-bottom:1px solid var(--line2)"><b>공용 코드</b><span class="tag t-sub">보장분석 읽기용</span></div>
        <div class="row-b" style="padding:8px 0"><b>내 사번 ${code ? esc(code) : ''}</b>${code ? '<span class="tag t-sub">내 영업지원용</span>' : '<span class="tag red">사번 없음</span>'}</div>
        ${code ? '' : '<div class="muted" style="font-size:12px;color:var(--bad)">내 정보에서 메리츠 사번(9자리)을 먼저 넣어 주세요. 동의서 취급자 코드로 들어가요.</div>'}</div>
      <div class="card muted" style="font-size:13px">다음 화면부터는 고객 화면이에요. 폰을 고객에게 건네면 고객이 동의 항목 10개를 직접 체크하고 서명해요. 끝나면 PC가 동의서를 만들어 이 폰으로 보내요.</div>${copy}</div>`
      + foot('고객에게 체크·서명 받기', true);
  } else if (M.step === 'check'){
    h = `<div class="mzc-hero"><button class="mzc-back light" id="mzcBack">이전</button><div class="mzc-brand">POWER BRANCH</div><div class="mzc-h1">${esc(M.name)} 님, 보험 설계 동의</div><div class="mzc-h2">메리츠화재 · 담당 ${esc(S.me?.name || '')} FC</div><span class="mzc-pill light">고객님이 직접 체크하고 서명해 주세요</span></div>
      <div class="mzc-body">
      <div class="muted" style="font-size:12.5px;margin:0 2px 12px">이 동의는 담당 FC 코드와 지점 공용 코드(보장분석용) 두 곳으로 접수돼요. 동의서 두 장에 같은 체크와 서명이 들어가요.</div>
      <div class="mzc-all${done === 10 ? ' on' : ''}" id="mzcAll"><span class="mzc-box">${done === 10 ? ic('check', 16) : ''}</span><div><b>전체 동의</b><div class="muted" style="font-size:12px">누르면 아래 10개가 모두 '동의함'이 돼요</div></div></div>
      <div class="row-b" style="font-size:12px;color:var(--sub);margin:12px 2px 4px"><span>10개 중 <b style="color:var(--navy)">${done}개</b> 동의 · 모두 필수</span><span>문항을 누르면 내용이 펼쳐져요</span></div>
      <div class="bar" style="margin:0 2px 12px"><i style="width:${done * 10}%"></i></div>
      ${MZC_ITEMS.map(([g, t, si], i) => `<div class="mzc-item${M.open === i ? ' open' : ''}${M.checks[i] ? ' ok' : ''}"><div class="mzc-q"><div data-mzcq="${i}" style="flex:1;cursor:pointer"><span class="mzc-req">필수 · ${g}</span><div class="mzc-t">${t}</div></div>
        <div class="mzc-yn"><button data-mzcn="${i}" class="${M.checks[i] ? '' : 'on-no'}">동의 안 함</button><button data-mzcy="${i}" class="${M.checks[i] ? 'on' : ''}">동의함</button></div></div>
        ${M.open === i ? `<div class="mzc-sum">${MZC_SUM[si].rows.map(([k, v]) => `<div><b>${k}</b> ${v}</div>`).join('')}<div class="muted" style="margin-top:6px">필수 동의라 거부하면 보험 상담·가입설계를 할 수 없어요. 조회해도 신용등급에는 영향이 없어요.</div></div>` : ''}</div>`).join('')}
      <div class="muted" style="font-size:12px;margin:8px 2px">메리츠화재 「고객정보관리 및 가입설계를 위한 개인(신용)정보 처리 상세 동의서」의 문항이에요. 만들어진 동의서 원문은 담당 FC에게 보여 달라고 하시면 돼요.</div>${copy}</div>`
      + foot(done === 10 ? '다음: 서명하기' : '10개 모두 동의해야 다음으로 가요', done === 10);
  } else if (M.step === 'sign'){
    const today = new Date(); const ds = `${today.getFullYear()}년 ${today.getMonth() + 1}월 ${today.getDate()}일`;
    const gs = M.guardians;
    const okGuard = !M.guard || (gs.every(g => g.name.trim() && g.sign) && (gs.length === 2 || M.jointOk));
    h = head('서명', true) + `<div class="mzc-body">
      <div class="card"><div class="row-b mzc-kv"><span>동의자</span><b>${esc(M.name)}</b></div><div class="row-b mzc-kv"><span>동의 항목</span><b style="color:var(--ok)">10개 모두 동의함</b></div><div class="row-b mzc-kv"><span>동의일자</span><b>${ds}</b></div></div>
      <div class="muted" style="font-size:12px;margin:2px 2px 6px">아래 칸에 손가락으로 서명해 주세요</div>
      <div class="mzc-pad" data-pad="main"><canvas></canvas><button class="mzc-clear" data-padclr="main">다시 쓰기</button><span class="mzc-ph">서명 칸</span></div>
      <div class="card" style="margin-top:12px"><label class="row-b" style="margin:0;cursor:pointer"><div><b>법정대리인 서명 추가</b><div class="muted" style="font-size:12px">만 14세 미만 등 필요할 때만 · 최대 2명</div></div><span class="switch-row"><input type="checkbox" id="mzcGuard"${M.guard ? ' checked' : ''}><i></i></span></label></div>
      ${M.guard ? gs.map((g, i) => `<div class="card"><b>법정대리인 ${i + 1}</b>${i ? `<button class="btn small ghost" data-mzcgdel="${i}" style="float:right">빼기</button>` : ''}
        <div style="display:flex;gap:8px;margin-top:8px"><div style="width:34%"><label style="margin-top:0">구분</label><select data-mzcgk="${i}">${['부', '모', '후견인'].map(k => `<option${g.kind === k ? ' selected' : ''}>${k}</option>`).join('')}</select></div><div style="flex:1"><label style="margin-top:0">성명</label><input data-mzcgn="${i}" value="${esc(g.name)}" autocomplete="off" /></div></div>
        <label>서명</label><div class="mzc-pad small" data-pad="g${i}"><canvas></canvas><button class="mzc-clear" data-padclr="g${i}">다시 쓰기</button></div></div>`).join('')
        + (gs.length === 1 ? `<label class="mzc-joint"><input type="checkbox" id="mzcJoint"${M.jointOk ? ' checked' : ''}><span>1명만 서명해요. 다른 법정대리인(친권자)과 합의해 공동으로 친권을 행사합니다.</span></label><button class="btn ghost block" id="mzcG2">법정대리인 2 추가</button>` : '') : ''}
      <div class="muted" style="font-size:12px;margin:10px 2px">제출하면 FC 화면으로 돌아가요. 서명은 동의서 서명 칸에 그대로 들어가요.</div>${copy}</div>`
      + foot('동의하고 제출하기', !!M.sign && okGuard);
  } else if (M.step === 'sent'){
    h = `<div class="mzc-body" style="padding-top:60px;text-align:center"><div class="mzc-okc">${ic('check', 30)}</div><div style="font-size:20px;font-weight:800;margin-top:14px">제출했어요</div>
      <div class="muted" style="margin-top:8px;line-height:1.6">${esc(M.name)} 님, 감사합니다.<br>${M.after ? '이제 내 보장을 확인해 볼게요.' : '폰을 담당 FC에게 돌려주세요.'}</div>
      ${M.after ? `<div class="card" style="text-align:left;margin-top:24px;font-size:13px">이제 메리츠에서 보장을 불러와요. 1~2분 걸리는 동안 <b>보장분석이 어떻게 나오는지</b>와 <b>다른 분들이 어떻게 바뀌었는지</b> 보여 드릴게요.</div>` : `<div class="card" style="text-align:left;margin-top:24px;font-size:13px">PC가 동의서를 만들어 이 폰으로 보내요. 업무 탭 '메리츠 동의서'에 PDF가 뜨면 <b>모바일 팩스로 ${MZC_FAX}</b>에 보내 주세요.</div>`}${copy}</div>`
      + foot(M.after ? '보장 불러오기 시작' : '확인', true);
  }
  d.innerHTML = h; d.scrollTop = M.keepScroll || 0; M.keepScroll = 0;
  mzcBind(d);
}
function mzcBind(d){
  const M = S.mzc; const redraw = () => { M.keepScroll = d.scrollTop; mzcDraw(); };
  const back = $('mzcBack'); if (back) back.onclick = () => { if (M.step === 'fc') return mzcClose(true); if (M.step === 'check') { M.step = 'fc'; M.checks = Array(10).fill(false); return mzcDraw(); } if (M.step === 'sign') { M.step = 'check'; return mzcDraw(); } };
  const next = $('mzcNext');
  if (M.step === 'fc'){
    ['mzcName', 'mzcR1', 'mzcR2'].forEach(id => $(id).oninput = (e) => { const k = { mzcName: 'name', mzcR1: 'rrn1', mzcR2: 'rrn2' }[id]; M[k] = id === 'mzcName' ? e.target.value : e.target.value.replace(/\D/g, ''); if (id !== 'mzcName') e.target.value = M[k]; if (id === 'mzcR1' && M.rrn1.length === 6) $('mzcR2').focus(); });
    next.onclick = async () => {
      M.name = M.name.trim();
      if (!M.name) return toast('고객 이름을 넣어 주세요');
      if (M.rrn1.length !== 6 || M.rrn2.length !== 7) return toast('주민등록번호 13자리를 넣어 주세요');
      if (!S.me?.meritz_no) return toast('내 정보에서 메리츠 사번(9자리)을 먼저 넣어 주세요');
      next.disabled = true; next.textContent = '확인 중…';
      let key = null;
      try { key = await mzcPcKey(); } catch (e) { toast('확인하지 못했어요: ' + (e.message || e)); }
      next.disabled = false; next.textContent = '고객에게 체크·서명 받기';
      if (!key) return toast('동의서를 만들 PC가 아직 연결 안 됐어요. PC에서 요청 처리 프로그램을 켜 주세요');
      M.pcKey = key; M.step = 'check'; mzcDraw();
    };
  } else if (M.step === 'check'){
    $('mzcAll').onclick = () => { const all = M.checks.every(Boolean); M.checks = Array(10).fill(!all); redraw(); };
    d.querySelectorAll('[data-mzcq]').forEach(b => b.onclick = () => { const i = +b.dataset.mzcq; M.open = M.open === i ? -1 : i; redraw(); });
    d.querySelectorAll('[data-mzcy]').forEach(b => b.onclick = () => { M.checks[+b.dataset.mzcy] = true; redraw(); });
    d.querySelectorAll('[data-mzcn]').forEach(b => b.onclick = () => { M.checks[+b.dataset.mzcn] = false; redraw(); });
    next.onclick = () => { if (M.checks.every(Boolean)){ M.step = 'sign'; mzcDraw(); } };
  } else if (M.step === 'sign'){
    const setSign = (k, v) => { if (k === 'main') M.sign = v; else M.guardians[+k.slice(1)].sign = v; refresh(); };
    const refresh = () => { const gs = M.guardians; const ok = !!M.sign && (!M.guard || (gs.every(g => g.name.trim() && g.sign) && (gs.length === 2 || M.jointOk))); next.disabled = !ok; };
    d.querySelectorAll('[data-pad]').forEach(p => mzcPad(p, p.dataset.pad === 'main' ? M.sign : M.guardians[+p.dataset.pad.slice(1)]?.sign, (v) => setSign(p.dataset.pad, v)));
    $('mzcGuard').onchange = (e) => { M.guard = e.target.checked; redraw(); };
    d.querySelectorAll('[data-mzcgk]').forEach(s => s.onchange = () => { M.guardians[+s.dataset.mzcgk].kind = s.value; });
    d.querySelectorAll('[data-mzcgn]').forEach(s => s.oninput = () => { M.guardians[+s.dataset.mzcgn].name = s.value; refresh(); });
    d.querySelectorAll('[data-mzcgdel]').forEach(b => b.onclick = () => { M.guardians.splice(+b.dataset.mzcgdel, 1); M.jointOk = false; redraw(); });
    const j = $('mzcJoint'); if (j) j.onchange = () => { M.jointOk = j.checked; refresh(); };
    const g2 = $('mzcG2'); if (g2) g2.onclick = () => { M.guardians.push({ kind: '모', name: '', sign: null }); redraw(); };
    next.onclick = () => mzcSubmit(next);
  } else if (M.step === 'sent'){
    next.onclick = () => { const a = M.after, info = M.afterInfo; mzcClose(true); if (a && info) a(info); };
  }
}
/* 손가락 서명 칸 — 투명 바탕 검은 선 PNG(base64)로 */
function mzcPad(wrap, prev, onDone){
  const cv = wrap.querySelector('canvas'), r = wrap.getBoundingClientRect(), dpr = Math.max(2, window.devicePixelRatio || 1);
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111';
  let drew = !!prev, last = null;
  if (prev){ const im = new Image(); im.onload = () => g.drawImage(im, 0, 0, r.width, r.height); im.src = 'data:image/png;base64,' + prev; wrap.classList.add('has'); }
  const pt = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.onpointerdown = (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); last = pt(e); g.beginPath(); g.moveTo(...last); g.lineTo(last[0] + .1, last[1] + .1); g.stroke(); drew = true; wrap.classList.add('has'); };
  cv.onpointermove = (e) => { if (!last) return; const p = pt(e); g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; };
  const end = () => { if (!last) return; last = null; onDone(cv.toDataURL('image/png').split(',')[1]); };
  cv.onpointerup = end; cv.onpointercancel = end;
  cv.style.touchAction = 'none';
  wrap.querySelector('[data-padclr]').onclick = () => { g.clearRect(0, 0, cv.width, cv.height); drew = false; wrap.classList.remove('has'); onDone(null); };
}
async function mzcSubmit(btn){
  const M = S.mzc; btn.disabled = true; btn.textContent = '보내는 중…';
  try {
    if (!SEAL.ok()) throw new Error('이 브라우저는 암호화를 지원하지 않아요. 크롬·사파리 최신 버전으로 열어 주세요');
    const id = crypto.randomUUID();
    const body = { name: M.name, rrn: M.rrn1 + M.rrn2, checks: M.checks.slice(), agreeAll: M.checks.every(Boolean), sign: M.sign, signedAt: new Date().toISOString(),
      guardians: M.guard ? M.guardians.map(g => ({ kind: g.kind, name: g.name.trim(), sign: g.sign })) : [], jointOk: M.guard && M.guardians.length === 1 ? !!M.jointOk : false,
      fcCode: S.me?.meritz_no || '', fcName: S.me?.name || '', device: navigator.userAgent.slice(0, 120) };
    const mine = await SEAL.newKey();
    if (!window.PF_DEMO){
      const sealed = await SEAL.seal(M.pcKey, id, body, MZC_INFO_IN);
      const { error } = await sb.from('consent_requests').insert({ id, sealed, pubkey: mine.pub });
      if (error) throw new Error(error.message);
    }
    await mzcKeys().set(id, mine.priv);
    mzcSaveLocal(mzcLocal().concat([{ id, name: M.name, at: new Date().toISOString() }]));
    (S.mzcSt || (S.mzcSt = {}))[id] = { status: 'wait' };
    M.afterInfo = { id, name: M.name, birth6: M.rrn1 };   // 상담하기: 생년월일 6자리만 (보장 불러오기에 씀, 폰 메모리에만)
    M.rrn1 = M.rrn2 = ''; M.sign = null; M.guardians = []; M.pcKey = null;   // 주민번호·서명은 메모리에서도 바로 비움
    M.step = 'sent'; mzcDraw(); mzcSweep();
  } catch (e) { btn.disabled = false; btn.textContent = '동의하고 제출하기'; toast('보내지 못했어요: ' + (e.message || e)); }
}
/* 체험 모드: PC 대신 몇 초 뒤 견본 PDF를 만들어 줌 */
async function mzcDemoTick(x){
  const age = Date.now() - new Date(x.at).getTime(), st = S.mzcSt[x.id] || {};
  if (age < 3000){ if (st.status !== 'wait'){ S.mzcSt[x.id] = { status: 'wait', ahead: 1 }; return true; } return false; }
  if (age < 7000){ if (st.status !== 'working'){ S.mzcSt[x.id] = { status: 'working' }; return true; } return false; }
  const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 60>>stream\nBT /F1 20 Tf 60 760 Td (DEMO consent form - not real) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
  await mzcFiles().set(x.id, pdf); mzcSaveLocal(mzcLocal().map(y => y.id === x.id ? { ...y, got: true } : y)); toast(`${x.name} 님 동의서가 왔어요 (체험 모드 견본)`); return true;
}
