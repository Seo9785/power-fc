/* ---------------- 총무 워크스테이션 (db/044) ----------------
   지점 공지방 카톡을 바탕으로 총무가 하는 일만 모은 화면. PC는 왼쪽 메뉴 + 넓은 본문, 폰은 위쪽 버튼.
   - 오늘: 진행 중인 취합·확인 요청, 해피콜 미완료, 이번 달 반복 업무
   - 공지 쓰기: 자주 쓰는 틀 · 앱 공지 + 폰 알림 · 카톡 문구 복사
   - 취합(신청 받기): FC가 앱에서 신청 → 마감 뒤 명단 복사. 시험·위촉·연수원은 도입자가 후보를 신청하고
     후보 개인정보는 카톡 대신 앱의 암호화 칸에만 (서정원 개인정보 원칙 2026-12-04: 암호화·열람자 제한·열람 기록·화면 가리기·자동 삭제)
   - 확인 요청: 사번·이름 명단 붙여넣기 → 그 사람에게만 뜨고 '완료했어요'
   - 해피콜 · 보험사 자료실 · 시책·CANP
   FC 쪽: 홈 › 오늘의 '총무 요청' 카드 (renderReqToday) · 도구의 '보험사 자료실' (renderInsDocs) */

const isChongmu = () => !!(S.me && S.me.grade === '스태프' && S.me.can_sync && !S.me.is_secretary);
const canStaff = () => !!(S.me && (S.me.is_owner || S.me.grade === 'BM' || S.me.can_sync || S.me.is_secretary));

const WS_SECS = [['today', '오늘'], ['notice', '공지 쓰기'], ['collect', '취합 (신청 받기)'], ['appt', '위촉·시험'], ['check', '확인 요청'], ['ack', '확인 현황'], ['hc', '해피콜 미완료'], ['docs', '보험사 자료실'], ['canp', '시책·CANP']];
const REQ_CATS = {
  collect: ['생명시험', '생명위촉', '손보위촉', '연수원', 'W스킵', '서류 제출', '행사 참석', '기타'],
  check: ['이행보증 전자동의', '모바일위촉 인증', '비교설명확인서', '서류 미제출', '기타'],
};
const CAND_CATS = ['생명시험', '생명위촉', '손보위촉', '연수원'];   // 도입자가 '후보'를 신청하는 취합
const isCand = (q) => q && q.kind === 'collect' && CAND_CATS.includes(q.category);
const PII_RE = /\d{6}\s*-\s*[1-8]\d{6}|01[016789]\s*-?\s*\d{3,4}\s*-?\s*\d{4}/;
const piiBlock = (...t) => { if (!PII_RE.test(t.join(' '))) return false; toast('주민번호·휴대폰 번호는 공지·카톡 글에 쓰지 말아 주세요. 후보 정보는 앱의 암호화 칸에만 넣어요'); return true; };
const PII_NOTE = '개인정보는 암호화해서 저장하고, 총무·비서·운영자·우리 팀 SM만 볼 수 있어요. 볼 때마다 기록이 남고, 위촉이 끝나거나 중단되면 자동으로 지워져요. 넣은 뒤에는 도입자도 다시 볼 수 없어요.';
const DOC_KINDS = ['상품개정', '인수기준', '청약서', '금리표', '직업등급', '공지', '기타'];

// 공지방에서 매번 거의 같게 쓰던 글 (개인정보 없이 틀만)
const NOTICE_TPL = [
  { k: '부재', title: '총무 부재 공지', body: (n) => `${n} 총무 ○/○(○) 오전10시 출근입니다.\n업무에 참고하시기 바랍니다.` },
  { k: '연차', title: '총무 연차 공지', body: (n) => `${n} 총무 ○/○(○) 연차입니다.\n\n대직: ○○ 총무님\n※ 접수 외 다른 업무 불가 ※` },
  { k: '수수료', title: '수수료 오픈 공지', body: () => { const d = new Date(); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 지급수수료가 오픈되었습니다.\n\nAZ Portal 명세서 "수수료상세내역"을 꼭 확인한 뒤, 문의할 증권번호나 내용을 정리해서 항목별 담당자에게 문의해 주세요. 명세 확인 없이 하는 문의는 응대가 어렵습니다.\n\n명세서 확인 경로\n1. AZ Portal → 수수료관리 → 수수료지급내역조회 → "FP수수료명세서조회" → 조회 → 오른쪽 위 "수수료상세내역" (엑셀 전환 가능)\n2. 엑셀을 받아 탭별 상세내역 확인\n3. 문의할 증권번호·내용 확인 후 담당자에게 전화\n\n수수료 송금일: ○/○(○)`; } },
  { k: '정착지원비', title: '정착지원비 일정 안내', body: () => `${new Date().getMonth() + 1}월 정착지원비 일정 안내\n\n실적 기준: 생명보험(보장성·종신) 2건 이상 + 20만원 이상 (저축·실손·연금 제외)\n\n○차 위촉자 업적 마감: ○/○\n○차 위촉자 업적 마감: ○/○` },
  { k: '보험사', title: '[보험사] 공지', body: () => `[○○생명] \n\n변경 내용: \n적용일: ○/○\n\n자세한 자료는 앱 업무 › 보험사 자료실에서 볼 수 있어요.` },
  { k: '마감', title: 'SM 위임서류·소속변경·계좌변경 마감', body: () => `SM 위임서류 / 소속변경 / 수수료계좌변경 신청서\n서류 접수 마감: ○/○(○) 오전 중\n\n기한이 지나면 다음 달로 넘어갑니다.` },
  { k: '사무실', title: '사무실 공지', body: () => '' },
];
// 취합 글 틀 (카톡 #생명시험 · #생명위촉 · #연수원취합 등)
const REQ_TPL = {
  생명시험: { title: (m) => `${m}월 생명시험 취합`, body: '후보 신청과 개인정보는 카톡에 쓰지 말고 앱 홈 › 오늘 › 총무 요청에서 넣어 주세요. 응시비 입금과 동의서는 마감 시간 안에 지점비서에게 제출해 주세요. 정보를 안 주시면 명단에서 빠집니다.\n명단이 확정되면 취소·환불이 어렵습니다.\n시험 일정이 연수원 교육과 겹치면 미수료로 위촉이 안 되니 차수를 꼭 확인해 주세요.', choices: '○차 ○/○(○)\n○차 ○/○(○)' },
  생명위촉: { title: (m) => `${m}월 ○차 생명위촉 취합`, body: '구비서류 제출 마감: ○/○(○) 오후3시\n모바일위촉 작성 + 위촉서류 제출 마감: ○/○(○) 오후3시 (연장 불가)\n위촉일: ○/○ (예정)\n\n[필수 구비서류]\n- 시험합격증 (1년 이내)\n- 보험연수원 수료증 (생+손+3보 40시간, 1년 이내)\n- 신분증 사본\n- 주민등록 등본·초본 (제출용, 3개월 이내)\n- 졸업증명서 (고졸 이상)\n- 독후감\n- 통장사본\n\n[모바일위촉 순서]\n1. 구비서류를 지점비서에게 제출 → 모바일위촉 문자 발송\n2. 후보자 모바일 서류 작성 (끝나면 지점비서에게 꼭 말하기, 원수사 위촉서류 추가 작성)\n3. SM TS면담서 작성·서명\n4. BM TS면담서 작성·서명\n5. 총무 검토\n6. 본사 승인', choices: '' },
  손보위촉: { title: (m) => `${m}월 ○차 손보코드 위촉 취합`, body: '손해코드 위촉서류 마감: ○/○(○) 오후2시\n합격증 + 교육수료증 + 위촉서류 제출 (위촉서류는 지점비서에게 요청)\n생명 미위촉 시 보류될 수 있습니다.', choices: '' },
  연수원: { title: (m) => `${m}월 신입연수원 교육 신청`, body: '일시: ○/○(○) ~ ○/○(○)\n장소: \n시간: 09:00 ~ 22:00 (야간교육 포함)\n\n신청 마감 시간을 꼭 지켜 주세요.', choices: '' },
  W스킵: { title: () => 'W 스킵 신청', body: '스킵 기간: ○/○ ~ ○/○\n앱에서 신청하면 명단으로 모아 본사에 제출합니다.', choices: '' },
  '서류 제출': { title: () => '서류 제출 취합', body: '제출할 서류: \n제출처: 총무\n기한이 지나면 다음 달로 넘어갑니다.', choices: '' },
  '행사 참석': { title: () => '행사 참석 취합', body: '일정: \n장소: \n시간: ', choices: '참석\n불참' },
};
const CHECK_TPL = {
  '이행보증 전자동의': { title: () => `${new Date().getMonth() + 1}월 이행보증보험 전자동의`, body: '오늘 오후 5시까지 동의 완료 바랍니다. 미완료 시 수수료 분급·지급 보류입니다.\n\n전자동의: 서울보증(www.sgic.co.kr) → 가입 → 개인정보동의 → 가입관련동의 → 3번 보험수당 동의\n전자서명: 서울보증 → 로그인(공동인증서) → 전자서명 → 보험증권 → 조회 → 증권번호 더블클릭 → 모두 동의 후 전자서명' },
  '모바일위촉 인증': { title: () => '보험사 모바일위촉 미인증', body: '아래 링크로 직접 접속해서 모바일위촉을 끝내 주세요. 기한 안에 안 하면 이번 차수 위촉이 안 됩니다.\n\n링크: ' },
  '비교설명확인서': { title: () => `${new Date().getMonth()}월 모집계약 비교설명확인서 미등록`, body: '해지·철회·일반·자동차 계약도 비교설명확인서를 하셔야 합니다.\n○/○(○)까지 등록 완료 바랍니다.' },
  '서류 미제출': { title: () => '서류 미제출 안내', body: '' },
};
// 매달 반복 업무 (카톡 공지방에서 실제로 올라온 날짜 기준)
const MONTHLY = [
  { d: '1~2일', t: '비교설명확인서 미등록 리스트', line: '생명', go: 'check' },
  { d: '1~2일', t: '정착지원비 일정 안내', line: '손해', go: 'notice' },
  { d: '1~6일', t: '이행보증보험 전자동의 대상자', line: '손해', go: 'check' },
  { d: '2~4일', t: '연수원 교육 신청 취합', line: '생명', go: 'collect' },
  { d: '5~6일', t: '생명위촉 1차 취합', line: '생명', go: 'collect' },
  { d: '5~10일', t: '시책표·환산율표 등록', line: '', go: 'canp' },
  { d: '10일 전후', t: '해피콜 미완료 리스트', line: '생명', go: 'hc' },
  { d: '2·12일 전후', t: '생명시험 취합', line: '생명', go: 'collect' },
  { d: '18~19일', t: '생명위촉 2차 취합', line: '생명', go: 'collect' },
  { d: '24~26일', t: '수수료 오픈 공지', line: '손해', go: 'notice' },
  { d: '25일 전후', t: '해피콜 미완료 리스트', line: '생명', go: 'hc' },
  { d: '26~27일', t: '생명위촉 3차 취합', line: '생명', go: 'collect' },
  { d: '말일 전', t: 'SM 위임서류·소속변경·계좌변경 마감', line: '생명', go: 'notice' },
];

const wsLine = () => (S.me && S.me.staff_line) || '';
const wsSign = () => isSec() ? `지점비서 ${S.me.name}` : `${wsLine() ? wsLine() + '총무' : '총무'} ${S.me.name}`;
const audLabel = (a) => a === 'all' ? '전원' : a === 'managers' ? 'SM·관리자' : ((S.teams.find(t => 'team:' + t.id === a) || {}).name || '팀');
const teamOf = (id) => (S.teams.find(t => t.id === id) || {}).name || '';
const teamNo = (name) => { const m = String(name || '').match(/(\d+)/); return m ? +m[1] : 99; };
const toLocalInput = (t) => { if (!t) return ''; const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const lsJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const lsS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

async function wsPeople(){
  if (S.wsPpl && Date.now() - (S.wsPplAt || 0) < 60000) return S.wsPpl;
  const { data, error } = await sb.rpc('staff_people');
  if (error) throw error;
  S.wsPplAt = Date.now(); S.wsPpl = data || []; return S.wsPpl;
}
async function wsCall(action, extra){
  const { data: ss } = await sb.auth.getSession();
  return fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action, ...extra }) })
    .then(r => r.json()).catch(e => ({ error: e.message }));
}

/* ---------- 뼈대: 왼쪽(폰은 위쪽) 메뉴 + 본문 ---------- */
function viewWs(){
  S.wsSec = S.wsSec || 'today';
  document.body.classList.add('ws-on');
  $('view').innerHTML = `<div class="ws">
    <aside class="ws-nav" aria-label="총무 메뉴">
      <div class="ws-who"><b>${esc(wsSign())}</b><span>총무 업무</span></div>
      ${WS_SECS.map(([k, l]) => `<button data-ws="${k}" class="${S.wsSec === k ? 'on' : ''}">${l}</button>`).join('')}
      <button class="ws-fb" id="wsFb" type="button">오류·의견 보내기</button>
    </aside>
    <main class="ws-main" id="hub"></main></div>`;
  $('view').querySelectorAll('[data-ws]').forEach(b => b.onclick = () => { S.wsSec = b.dataset.ws; viewWs(); scrollTo(0, 0); });
  $('wsFb').onclick = () => fbSheet(screenLabel());
  const sec = S.wsSec;
  if (sec === 'today') return wsToday();
  if (sec === 'notice') return wsNotice();
  if (sec === 'collect' || sec === 'check') return wsReqs(sec);
  if (sec === 'hc') return hubHC();
  if (sec === 'ack') return hubAck();
  if (sec === 'appt' && window.SEC && SEC.apView){
    S.wsAp = S.wsAp || 'appt';
    $('hub').innerHTML = `<div class="card" style="padding:10px 12px"><div class="seg seg-pill" style="display:inline-flex;margin:0">${[['appt', '위촉'], ['exam', '시험']].map(([k, l]) => `<button data-wap="${k}" class="${S.wsAp === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="sub" style="margin-left:8px">지점비서가 서류를 확인해 넘긴 건을 검토하고 본사에 제출해요</span></div><div id="wsAp"></div>`;
    $('hub').querySelectorAll('[data-wap]').forEach(b => b.onclick = () => { S.wsAp = b.dataset.wap; viewWs(); });
    return SEC.apView($('wsAp'), { ops: true, mode: S.wsAp });
  }
  if (sec === 'appt') return ($('hub').innerHTML = '<div class="card"><div class="card-h"><h2>위촉·시험</h2></div><div class="empty">지점비서가 받은 위촉·시험 서류를 여기서 검토하고 본사에 넘겨요. 비서 화면과 연결 중이에요.</div></div>');
  if (sec === 'docs') return renderInsDocs($('hub'), true);
  if (sec === 'canp') return viewCanp();
}
const wsGo = (sec) => { S.wsSec = sec; viewWs(); scrollTo(0, 0); };

/* ---------- 오늘 ---------- */
async function wsToday(){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const [rq, its, hc] = await Promise.all([
    sb.from('staff_requests').select('*').is('closed_at', null).order('deadline', { ascending: true, nullsFirst: false }).limit(50).then(r => r.data || []),
    sb.from('staff_request_items').select('request_id,status').then(r => r.data || []),
    sb.from('happycalls').select('id,status,deadline,insurer').neq('status', 'cleared').then(r => r.data || []),
  ]);
  if (!$('hub') || S.wsSec !== 'today') return;
  const cnt = (id, st) => its.filter(i => i.request_id === id && (!st || i.status === st)).length;
  const now = Date.now();
  const col = rq.filter(q => q.kind === 'collect'), chk = rq.filter(q => q.kind === 'check');
  const hcOpen = hc.filter(x => x.status === 'open').length;
  const ym = iso(new Date()).slice(0, 7), done = lsJ('pf_ws_month_' + ym, {});
  const line = S.wsLineF ?? wsLine();
  const mon = MONTHLY.filter(m => !line || !m.line || m.line === line);
  const left = (t) => { if (!t) return '마감 없음'; const ms = new Date(t) - now; if (ms < 0) return '마감 지남'; const hh = Math.floor(ms / 36e5); return hh < 24 ? `${hh}시간 남음` : `${Math.floor(hh / 24)}일 남음`; };
  h.innerHTML = `<div class="ws-kpis">
      <button class="ws-kpi" data-go="collect"><span>신청 받는 중</span><b>${col.length}</b><em>${col[0] ? esc(left(col[0].deadline)) + ' · ' + esc(col[0].title) : '진행 중인 취합 없음'}</em></button>
      <button class="ws-kpi ${chk.some(q => cnt(q.id, 'todo')) ? 'warn' : ''}" data-go="check"><span>확인 요청 남은 사람</span><b>${chk.reduce((s, q) => s + cnt(q.id, 'todo'), 0)}</b><em>${chk.length}개 요청 진행 중</em></button>
      <button class="ws-kpi ${hcOpen ? 'warn' : ''}" data-go="hc"><span>해피콜 미완료</span><b>${hcOpen}</b><em>${hcOpen ? esc([...new Set(hc.filter(x => x.status === 'open').map(x => x.insurer))].join(', ')) : '모두 처리됨'}</em></button>
    </div>
    <div class="ws-cols">
      <div class="card"><div class="card-h"><h2>진행 중</h2><span class="sub">마감 순</span></div>
        ${rq.length ? rq.map(q => `<div class="exp-item" data-open="${q.id}" data-k="${q.kind}" style="cursor:pointer"><div><div class="t1">${esc(q.title)}</div>
          <div class="t2">${q.kind === 'collect' ? '신청 받기' : '확인 요청'} · ${esc(q.category)} · ${q.deadline ? '마감 ' + esc(kDeadline(q.deadline)) : '마감 없음'}</div></div>
          <span class="tag ${q.deadline && new Date(q.deadline) < now ? 't-bad' : 't-sub'}">${q.kind === 'collect' ? `신청 ${cnt(q.id, 'applied')}명` : `${cnt(q.id, 'done')}/${cnt(q.id) - cnt(q.id, 'cancelled')} 완료`}</span></div>`).join('') : '<div class="empty">진행 중인 취합·확인 요청이 없어요.</div>'}
        <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap"><button class="btn small" data-go="collect">신청 받기 만들기</button><button class="btn small ghost" data-go="check">확인 요청 만들기</button><button class="btn small ghost" data-go="notice">공지 쓰기</button></div></div>
      <div class="card"><div class="card-h"><h2>이번 달 반복 업무</h2><span class="sub">${mon.filter((m, i) => done[m.t + m.d]).length}/${mon.length}</span></div>
        <div class="seg seg-pill" style="display:inline-flex;margin-bottom:8px">${[['', '전체'], ['생명', '생명'], ['손해', '손해']].map(([k, l]) => `<button data-lf="${k}" class="${line === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${mon.map(m => `<div class="ws-chk ${done[m.t + m.d] ? 'done' : ''}"><label><input type="checkbox" data-mk="${esc(m.t + m.d)}" ${done[m.t + m.d] ? 'checked' : ''} /><span class="d">${esc(m.d)}</span><span class="t">${esc(m.t)}</span>${m.line ? `<span class="tag t-sub">${m.line}</span>` : ''}</label><button class="btn small ghost" data-go="${m.go}">하기</button></div>`).join('')}
        <div class="foot">지난 1년 공지방에 실제로 올라온 날짜예요. 체크는 이 기기에만 저장돼요.</div></div>
    </div>`;
  h.querySelectorAll('[data-go]').forEach(b => b.onclick = () => wsGo(b.dataset.go));
  h.querySelectorAll('[data-open]').forEach(el => el.onclick = () => { S.wsOpen = el.dataset.open; wsGo(el.dataset.k); });
  h.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => { S.wsLineF = b.dataset.lf; wsToday(); });
  h.querySelectorAll('[data-mk]').forEach(c => c.onchange = () => { const d = lsJ('pf_ws_month_' + ym, {}); if (c.checked) d[c.dataset.mk] = 1; else delete d[c.dataset.mk]; lsS('pf_ws_month_' + ym, d); c.closest('.ws-chk').classList.toggle('done', c.checked); });
}

/* ---------- 공지 쓰기 ---------- */
const kakaoText = (title, body) => `**${title}**\n\n${body}\n\n- ${wsSign()}`;
async function wsNotice(){
  const h = $('hub');
  const [{ data }, board] = await Promise.all([sb.from('notices').select('*').eq('kind', 'notice').order('created_at', { ascending: false }).limit(20), sb.rpc('ack_board').then(r => r.data || [])]);
  if (!$('hub') || S.wsSec !== 'notice') return;
  const list = data || [];
  const ackOf = (id) => { const r = board.filter(x => x.type === 'notice' && x.id === id); return r.length ? `확인 ${r.filter(x => x.at).length}/${r.length}` : ''; };
  h.innerHTML = `<div class="ws-cols">
    <div class="card"><div class="card-h"><h2>공지 쓰기</h2><span class="sub">앱 공지 · 폰 알림 · 카톡 복사</span></div>
      <label>자주 쓰는 틀</label><div class="ws-tpl">${NOTICE_TPL.map((t, i) => `<button class="btn small ghost" data-tpl="${i}">${esc(t.k)}</button>`).join('')}</div>
      <label>제목</label><input id="wnTitle" placeholder="예: 총무 연차 공지" />
      <label>내용</label><textarea id="wnBody" rows="10" placeholder="카톡에 쓰던 그대로 적으면 돼요"></textarea>
      <label>보여 줄 사람</label><select id="wnAud"><option value="all">전원</option><option value="managers">SM·관리자만</option>${S.teams.map(t => `<option value="team:${t.id}">${esc(t.name)}만</option>`).join('')}</select>
      <label class="switch-row" style="margin-top:10px"><span>폰 알림도 보내기 <span class="sub">— 영업조직 전체, 팀 공지면 그 팀</span></span><input type="checkbox" id="wnPush" checked /><i></i></label>
      <label class="switch-row"><span>확인 받기 <span class="sub">— '확인함'을 눌러야 해요. 안 누른 사람은 그 팀 SM에게 보여요</span></span><input type="checkbox" id="wnAck" checked /><i></i></label>
      <div class="row" style="gap:6px;margin-top:10px"><button class="btn" id="wnSave" style="flex:1">앱에 올리기</button><button class="btn ghost" id="wnKakao" style="flex:1">카톡 문구 복사</button></div>
      <div class="foot">앱에 올리면 지점원 폰에 알림이 가고 내 정보 › 공지·업데이트에 남아요. 카톡방에도 올릴 때는 '카톡 문구 복사'를 눌러 붙여넣으세요.</div></div>
    <div class="card"><div class="card-h"><h2>올린 공지</h2><span class="sub">최근 ${list.length}개</span></div>
      ${list.map(n => `<div class="exp-item"><div><div class="t1">${esc(n.title)}</div><div class="t2">${esc(String(n.created_at).slice(5, 10).replace('-', '.'))} · ${esc(audLabel(n.audience))}${n.pushed_at ? ' · 알림 보냄' : ''}${n.need_ack && ackOf(n.id) ? ` · <b>${ackOf(n.id)}</b>` : ''}</div></div>
        <div class="row" style="gap:4px">${n.need_ack && ackOf(n.id) ? `<button class="btn small ghost" data-ackgo="1">확인 현황</button>` : ''}<button class="btn small ghost" data-cp="${n.id}">복사</button>${n.author_id === S.me.id || isBranch() ? `<button class="btn small ghost" data-del="${n.id}">지우기</button>` : ''}</div></div>`).join('') || '<div class="empty">아직 공지가 없어요.</div>'}</div></div>`;
  h.querySelectorAll('[data-ackgo]').forEach(b => b.onclick = () => { S.ackF = 'all'; if (isSec()) { S.secView = 'ack'; return SEC.view(); } wsGo('ack'); });
  h.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => { const t = NOTICE_TPL[+b.dataset.tpl]; $('wnTitle').value = t.title; $('wnBody').value = t.body(S.me.name); $('wnBody').focus(); });
  h.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => { const n = list.find(x => x.id === b.dataset.cp); copyText(kakaoText(n.title, n.body), '카톡 문구를 복사했어요'); });
  h.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (!confirm('이 공지를 지울까요?')) return; const { error } = await sb.from('notices').delete().eq('id', b.dataset.del); if (error) return toast('삭제 실패: ' + error.message); toast('지웠어요'); wsNotice(); });
  $('wnKakao').onclick = () => { const t = $('wnTitle').value.trim(), b = $('wnBody').value.trim(); if (!t && !b) return toast('내용을 적어 주세요'); if (piiBlock(t, b)) return; copyText(kakaoText(t, b), '카톡 문구를 복사했어요'); };
  $('wnSave').onclick = async () => {
    const title = $('wnTitle').value.trim(), body = $('wnBody').value.trim();
    if (!title) return toast('제목을 적어 주세요'); if (piiBlock(title, body)) return; if (/○/.test(title + body) && !confirm('아직 ○ 표시(채울 칸)가 남아 있어요. 그대로 올릴까요?')) return;
    $('wnSave').disabled = true;
    const { data: n, error } = await sb.from('notices').insert({ kind: 'notice', title, body, audience: $('wnAud').value, author_id: S.me.id, need_ack: $('wnAck').checked }).select().single();
    if (error){ $('wnSave').disabled = false; return toast('저장 실패: ' + error.message); }
    if ($('wnPush').checked){ const r = await wsCall('push_notice', { notice_id: n.id }); toast(r.error ? '올렸어요 (알림 실패: ' + r.error + ')' : `올리고 ${r.ok || 0}개 폰에 알림을 보냈어요`); }
    else toast('올렸어요');
    wsNotice();
  };
}

/* ---------- 취합(신청 받기) · 확인 요청 ---------- */
function parseLines(txt){   // "26110107 정우진 파워지점" · "4팀/한은비" · "김건일" → [{emp_no,name,note}]
  return String(txt || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
    const emp = (l.match(/\b(\d{8})\b/) || [])[1] || '';
    const rest = l.replace(emp, ' ').split(/[\t/,]| {2,}|\s+/).map(s => s.trim()).filter(Boolean).filter(s => !/^\d+팀$/.test(s) && s !== '파워지점');
    const name = rest.find(s => /^[가-힣]{2,4}$/.test(s)) || '';
    const note = rest.filter(s => s !== name).join(' ').slice(0, 60);
    return { emp_no: emp, name, note };
  }).filter(r => r.emp_no || r.name);
}
async function wsReqs(kind){
  const h = $('hub'); h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const [rq, ppl] = await Promise.all([
    sb.from('staff_requests').select('*').eq('kind', kind).order('created_at', { ascending: false }).limit(40).then(r => r.data || []),
    wsPeople().catch(() => []),
  ]);
  if (!$('hub') || S.wsSec !== kind) return;
  const isC = kind === 'collect', m = new Date().getMonth() + 1;
  const open = S.wsOpen && rq.find(q => q.id === S.wsOpen);
  h.innerHTML = `<div class="ws-cols">
    <div class="card"><div class="card-h"><h2>${isC ? '신청 받기 만들기' : '확인 요청 만들기'}</h2><span class="sub">${isC ? 'FC가 앱에서 신청' : '명단에 있는 사람에게만'}</span></div>
      <label>종류</label><div class="ws-tpl">${REQ_CATS[kind].map(c => `<button class="btn small ${c === (S.wsCat || REQ_CATS[kind][0]) ? '' : 'ghost'}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <label>제목</label><input id="wrTitle" />
      <label>안내문 <span class="sub">— FC 화면과 카톡 문구에 같이 들어가요</span></label><textarea id="wrBody" rows="8"></textarea>
      ${isC ? `<label>고를 항목 <span class="sub">— 한 줄에 하나 (시험 차수 등). 비우면 신청만</span></label><textarea id="wrChoices" rows="3"></textarea>`
        : `<label>명단 <span class="sub">— 사번이나 이름을 한 줄에 한 명. 카톡 명단을 그대로 붙여넣어도 돼요</span></label><textarea id="wrLines" rows="6" placeholder="26110107   홍길동   파워지점&#10;4팀/김철수&#10;이영희"></textarea>`}
      <div class="row" style="gap:8px"><div style="flex:1"><label>마감</label><input id="wrDl" type="datetime-local" /></div>
        <div style="flex:1"><label>대상</label><select id="wrAud"><option value="all">전원</option>${S.teams.map(t => `<option value="team:${t.id}">${esc(t.name)}</option>`).join('')}</select></div></div>
      <label class="switch-row" style="margin-top:10px"><span>${isC ? '대상자 폰에 알림' : '명단에 있는 사람과 그 팀 SM에게 알림'}</span><input type="checkbox" id="wrPush" checked /><i></i></label>
      <button class="btn block" id="wrSave" style="margin-top:10px">만들기</button>
      <div class="foot">${isC ? (CAND_CATS.includes(S.wsCat) ? '시험·위촉·연수원은 도입자가 앱에서 후보를 신청하고, 후보 개인정보는 암호화 칸에 넣어요. 카톡에 주민번호·전화번호를 받지 마세요. 서류 원본은 지점비서가 확인해요.' : '명단은 이름·팀만 모여요. 개인정보는 받지 않아요.') : '못 찾은 이름은 만든 뒤 목록에서 직접 골라 넣을 수 있어요.'}</div></div>
    <div id="wrList">${rq.length ? '' : `<div class="card"><div class="empty">아직 ${isC ? '취합' : '확인 요청'}이 없어요.</div></div>`}</div></div>`;
  const setCat = (c) => {
    S.wsCat = c; h.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('ghost', b.dataset.cat !== c));
    const T = (isC ? REQ_TPL : CHECK_TPL)[c];
    $('wrTitle').value = T ? T.title(m) : ''; $('wrBody').value = T ? T.body : '';
    if (isC) $('wrChoices').value = T ? T.choices : '';
  };
  if (!REQ_CATS[kind].includes(S.wsCat)) S.wsCat = REQ_CATS[kind][0];
  setCat(S.wsCat);
  h.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => setCat(b.dataset.cat));
  $('wrSave').onclick = async () => {
    const p = { kind, category: S.wsCat, line: wsLine() || null, title: $('wrTitle').value.trim(), body: $('wrBody').value.trim(), audience: $('wrAud').value,
      deadline: $('wrDl').value ? new Date($('wrDl').value).toISOString() : null, choices: isC ? $('wrChoices').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [] };
    if (!p.title) return toast('제목을 적어 주세요');
    if (piiBlock(p.title, p.body, p.choices.join(' '), isC ? '' : $('wrLines').value.replace(/\b\d{8}\b/g, ''))) return;
    const lines = isC ? [] : parseLines($('wrLines').value);
    if (!isC && !lines.length) return toast('명단을 붙여넣어 주세요');
    if (/○/.test(p.title + p.body + p.choices.join('')) && !confirm('아직 ○ 표시(채울 칸)가 남아 있어요. 그대로 만들까요?')) return;
    $('wrSave').disabled = true;
    const { data: r, error } = await sb.rpc('staff_req_create', { p, p_lines: lines });
    $('wrSave').disabled = false;
    if (error) return toast('만들기 실패: ' + error.message);
    let msg = isC ? '만들었어요' : `${r.matched}명에게 요청했어요`;
    if ($('wrPush').checked){ const a = await wsCall('push_staff_req', { request_id: r.id }); msg += a.error ? ` (알림 실패: ${a.error})` : ` · 폰 ${a.ok || 0}개에 알림`; }
    toast(msg); if (r.unmatched && r.unmatched.length) setTimeout(() => toast(`못 찾은 ${r.unmatched.length}명: ${r.unmatched.map(u => u.name || u.emp_no).join(', ')} — 목록에서 직접 넣어 주세요`), 2600);
    S.wsOpen = r.id; wsReqs(kind);
  };
  if (rq.length) renderReqList($('wrList'), rq, ppl, kind);
}
async function renderReqList(box, rq, ppl, kind){
  const cr = rq.filter(isCand).map(q => q.id);
  const [{ data: its }, cands, hasP] = await Promise.all([
    sb.from('staff_request_items').select('*').in('request_id', rq.map(q => q.id)),
    cr.length ? sb.from('appointees').select('id,name,team_id,introducer_id,round_id,round_choice,stage,ops_checked_at').in('round_id', cr).then(r => r.data || []) : [],
    cr.length ? sb.rpc('appointee_pii_has').then(r => new Set((r.data || []).map(x => typeof x === 'string' ? x : Object.values(x)[0]))) : new Set(),
  ]);
  const P = Object.fromEntries(ppl.map(p => [p.id, p]));
  const isC = kind === 'collect';
  // 후보 취합은 appointees를 같은 모양으로 (p = 후보, intro = 도입자)
  const I = (its || []).concat(cands.map(a => ({ request_id: a.round_id, member_id: a.introducer_id, cand: a, status: 'applied', choice: a.round_choice, p: { name: a.name, team_id: a.team_id }, intro: (P[a.introducer_id] || {}).name || '' })));
  const listFor = (q) => I.filter(i => i.request_id === q.id && i.status !== 'cancelled' && (!isCand(q) || i.cand)).map(i => ({ ...i, p: i.p || P[i.member_id] || { name: '?' } }))
    .sort((a, b) => teamNo(teamOf(a.p.team_id)) - teamNo(teamOf(b.p.team_id)) || String(a.p.name).localeCompare(b.p.name));
  const finalText = (q) => { const L = listFor(q).filter(i => isC ? i.status === 'applied' : i.status === 'todo');
    return `**${q.title} ${isC ? '최종 명단' : '미완료'}**\n\n${L.map(i => `${teamOf(i.p.team_id) || '-'}/${i.p.name}${i.intro ? '/도입 ' + i.intro : ''}${i.choice ? '/' + i.choice : ''}`).join('\n')}\n\nㄴ총 ${L.length}명${isC && q.closed_at ? ' 마감합니다.' : ''}\n- ${wsSign()}`; };
  box.innerHTML = rq.map(q => {
    const L = listFor(q), on = S.wsOpen === q.id;
    const n = isC ? L.filter(i => i.status === 'applied').length : L.filter(i => i.status === 'done').length;
    const late = q.deadline && new Date(q.deadline) < new Date();
    const byTeam = {}; L.filter(i => isC ? i.status === 'applied' : i.status === 'todo').forEach(i => { const t = teamOf(i.p.team_id) || '팀 없음'; byTeam[t] = (byTeam[t] || 0) + 1; });
    return `<div class="card ws-req ${on ? 'on' : ''}"><div class="row-b" data-tg="${q.id}" style="cursor:pointer"><div><b>${esc(q.title)}</b>
        <div class="muted" style="font-size:12px">${esc(q.category)} · ${esc(audLabel(q.audience))} · ${q.deadline ? '마감 ' + esc(kDeadline(q.deadline)) : '마감 없음'}${q.closed_at ? ' · 마감 처리됨' : ''}</div></div>
        <span class="tag ${q.closed_at ? 't-ok' : late ? 't-bad' : 't-sub'}">${isC ? `${isCand(q) ? '후보' : '신청'} ${n}명` : `${n}/${L.length} 완료`}</span></div>
      ${on ? `<div style="margin-top:10px">
        ${Object.keys(byTeam).length ? `<div class="ws-teams">${Object.keys(byTeam).sort((a, b) => teamNo(a) - teamNo(b)).map(t => `<span>${esc(t)} <b>${byTeam[t]}</b></span>`).join('')}</div>` : ''}
        <table class="ws-tbl"><thead><tr><th>팀</th><th>${isCand(q) ? '후보 · 도입자' : '이름'}</th><th>${isC ? '고른 항목' : '메모'}</th><th>${isCand(q) ? '개인정보' : '상태'}</th><th></th></tr></thead><tbody>
          ${L.map(i => `<tr><td>${esc(teamOf(i.p.team_id) || '-')}</td><td>${esc(i.p.name)}${i.intro ? ` <span class="sub">${esc(i.intro)}</span>` : ''}</td><td>${esc((isC ? i.choice : i.note) || '')}</td>
            <td>${i.cand ? (hasP.has(i.cand.id) ? '<span class="tag t-ok">암호화 저장됨</span>' : '<span class="tag t-warn">아직 없음</span>') : isC ? '<span class="tag t-ok">신청</span>' : i.status === 'done' ? '<span class="tag t-ok">완료</span>' : '<span class="tag t-warn">미완료</span>'}</td>
            <td style="text-align:right">${i.cand ? `<button class="btn small ghost" data-cx="${i.cand.id}">빼기</button>` : isC ? `<button class="btn small ghost" data-un="${q.id}|${i.member_id}">빼기</button>` : `<button class="btn small ghost" data-dn="${q.id}|${i.member_id}|${i.status === 'done' ? 0 : 1}">${i.status === 'done' ? '되돌리기' : '완료 처리'}</button>`}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">아직 ${isC ? '신청한 사람이' : '명단이'} 없어요.</td></tr>`}
        </tbody></table>
        ${isCand(q) ? `<div class="foot">후보 개인정보는 여기서 보이지 않아요. 위촉·시험 메뉴에서 '개인정보 보기'를 누르면 열람 기록이 남고 보여요. <button class="btn small ghost" data-goap="1">위촉·시험 열기</button></div>` : `<div class="row" style="gap:6px;margin-top:8px"><select data-addp="${q.id}" style="flex:1"><option value="">${isC ? '대신 신청 넣기' : '사람 추가'}</option>${ppl.map(p => `<option value="${p.id}">${esc(teamOf(p.team_id) || '-')} ${esc(p.name)}</option>`).join('')}</select><button class="btn small ghost" data-add="${q.id}">넣기</button></div>`}
        <div class="foot" style="white-space:pre-wrap">${esc(q.body)}</div>
        <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">
          <button class="btn small" data-fin="${q.id}">${isC ? '명단 카톡 복사' : '미완료 명단 카톡 복사'}</button>
          <button class="btn small ghost" data-rem="${q.id}">${isC ? '아직 신청 안 한 사람에게 알림' : '미완료자에게 다시 알림'}</button>
          <button class="btn small ghost" data-ann="${q.id}">안내 카톡 복사</button>
          <button class="btn small ghost" data-cl="${q.id}|${q.closed_at ? 0 : 1}">${q.closed_at ? '다시 열기' : '마감 처리'}</button>
          <button class="btn small ghost" data-rm="${q.id}">지우기</button></div></div>` : ''}</div>`;
  }).join('');
  const re = () => wsReqs(kind);
  box.querySelectorAll('[data-tg]').forEach(el => el.onclick = () => { S.wsOpen = S.wsOpen === el.dataset.tg ? null : el.dataset.tg; renderReqList(box, rq, ppl, kind); });
  box.querySelectorAll('[data-fin]').forEach(b => b.onclick = () => copyText(finalText(rq.find(q => q.id === b.dataset.fin)), '명단을 복사했어요. 카톡방에 붙여넣으세요'));
  box.querySelectorAll('[data-ann]').forEach(b => b.onclick = () => { const q = rq.find(x => x.id === b.dataset.ann);
    copyText(kakaoText(q.title, `${q.body}${q.choices.length ? '\n\n' + q.choices.join('\n') : ''}${q.deadline ? `\n\n마감: ${kDeadline(q.deadline)}` : ''}\n\n${isC ? '신청은 파워지점 앱 홈 › 오늘 › 총무 요청에서 해 주세요.' : '끝나면 파워지점 앱 홈 › 오늘에서 완료했어요를 눌러 주세요.'}`), '안내 문구를 복사했어요'); });
  box.querySelectorAll('[data-rem]').forEach(b => b.onclick = async () => { if (!confirm(isC ? '아직 신청하지 않은 대상자 전원에게 알림을 보낼까요?' : '아직 완료하지 않은 사람에게 다시 알림을 보낼까요?')) return; const a = await wsCall('push_staff_req', { request_id: b.dataset.rem, remind: true }); toast(a.error ? '알림 실패: ' + a.error : `${a.people || 0}명 · 폰 ${a.ok || 0}개에 보냈어요`); });
  box.querySelectorAll('[data-cl]').forEach(b => b.onclick = async () => { const [id, c] = b.dataset.cl.split('|'); const { error } = await sb.rpc('staff_req_close', { p_req: id, p_close: c === '1' }); if (error) return toast(error.message); toast(c === '1' ? '마감 처리했어요. FC는 더 신청할 수 없어요' : '다시 열었어요'); re(); });
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { if (!confirm('이 요청과 명단을 모두 지울까요?')) return; const { error } = await sb.rpc('staff_req_delete', { p_req: b.dataset.rm }); if (error) return toast(error.message); toast('지웠어요'); S.wsOpen = null; re(); });
  box.querySelectorAll('[data-un]').forEach(b => b.onclick = async () => { const [id, mid] = b.dataset.un.split('|'); const { error } = await sb.rpc('staff_req_apply', { p_req: id, p_on: false, p_choice: null, p_member: mid }); if (error) return toast(error.message); re(); });
  box.querySelectorAll('[data-goap]').forEach(b => b.onclick = () => wsGo('appt'));
  box.querySelectorAll('[data-cx]').forEach(b => b.onclick = async () => { if (!confirm('이 후보를 명단에서 뺄까요? 넣어 둔 개인정보도 같이 지워져요')) return; const { error } = await sb.rpc('staff_req_candidate_cancel', { p_id: b.dataset.cx }); if (error) return toast(error.message); toast('뺐어요'); re(); });
  box.querySelectorAll('[data-dn]').forEach(b => b.onclick = async () => { const [id, mid, d] = b.dataset.dn.split('|'); const { error } = await sb.rpc('staff_req_done', { p_req: id, p_member: mid, p_done: d === '1' }); if (error) return toast(error.message); re(); });
  box.querySelectorAll('[data-add]').forEach(b => b.onclick = async () => {
    const sel = box.querySelector(`[data-addp="${b.dataset.add}"]`); if (!sel.value) return toast('사람을 골라 주세요');
    const q = rq.find(x => x.id === b.dataset.add);
    const { error } = q.kind === 'collect' ? await sb.rpc('staff_req_apply', { p_req: q.id, p_on: true, p_choice: q.choices[0] || null, p_member: sel.value }) : await sb.rpc('staff_req_add', { p_req: q.id, p_member: sel.value, p_note: null });
    if (error) return toast(error.message); toast('넣었어요'); re();
  });
}

/* ---------- FC: 홈 › 오늘 '총무 요청' ---------- */
async function renderReqToday(){
  const box = $('reqToday'); if (!box || !S.me) return;
  const since = new Date(Date.now() - 864e5).toISOString();
  const [{ data: rq }, { data: mine }, { data: myC }] = await Promise.all([
    sb.from('staff_requests').select('*').is('closed_at', null).or(`deadline.is.null,deadline.gte.${since}`).order('deadline', { ascending: true, nullsFirst: false }).limit(20),
    sb.from('staff_request_items').select('*').eq('member_id', S.me.id),
    sb.from('appointees').select('id,name,round_id,round_choice,stage').eq('introducer_id', S.me.id).not('round_id', 'is', null),
  ]);
  const MC = {}; (myC || []).forEach(a => (MC[a.round_id] = MC[a.round_id] || []).push(a));
  if (!$('reqToday')) return;
  const M = Object.fromEntries((mine || []).map(i => [i.request_id, i]));
  const list = (rq || []).filter(q => q.kind === 'collect' || (M[q.id] && M[q.id].status === 'todo'));
  if (!list.length) return (box.innerHTML = '');
  const now = Date.now();
  const inAck = box.classList.contains('req-in');   // 꼭 확인 카드 안: 접힌 칸으로 (신청·완료는 펼쳐서)
  box.innerHTML = (inAck ? `<details class="req-det" id="reqDet"><summary>총무·비서 요청 ${list.length}개 · 신청·완료는 여기서</summary>` : `<div class="card"><div class="card-h"><h2>총무·비서 요청</h2><span class="sub">${list.length}개</span></div>`) + `
    ${list.map(q => { const it = M[q.id], late = q.deadline && new Date(q.deadline) < now, applied = it && it.status === 'applied';
      return `<div class="ws-fc ${q.kind === 'check' ? 'chk' : ''}"><div class="row-b"><b>${esc(q.title)}</b><span class="tag ${q.kind === 'check' ? 't-warn' : (applied || (MC[q.id] || []).length) ? 't-ok' : 't-sub'}">${q.kind === 'check' ? '내가 할 일' : isCand(q) ? ((MC[q.id] || []).length ? `후보 ${(MC[q.id] || []).length}명 신청` : '후보 받는 중') : applied ? '신청함' : '신청 받는 중'}</span></div>
        <div class="muted" style="font-size:12px">${esc(q.category)}${q.deadline ? ` · <span style="${late ? 'color:var(--bad);font-weight:700' : ''}">마감 ${esc(kDeadline(q.deadline))}</span>` : ''}${it && it.note ? ' · ' + esc(it.note) : ''}</div>
        <details style="margin-top:6px"><summary class="sub">안내 보기</summary><div class="foot" style="white-space:pre-wrap;margin-top:6px">${esc(q.body)}</div></details>
        ${isCand(q) ? candForm(q, MC[q.id] || [], late) : q.kind === 'check' ? `<button class="btn small" data-rdone="${q.id}" style="margin-top:8px">완료했어요</button>`
          : applied ? `<div class="row" style="gap:6px;margin-top:8px;align-items:center"><span class="sub" style="flex:1">${it.choice ? esc(it.choice) + ' 신청' : '신청했어요'}</span>${late ? '' : `<button class="btn small ghost" data-rapp="${q.id}|0">신청 취소</button>`}</div>`
          : late ? '<div class="foot">마감됐어요. 총무님께 말씀해 주세요.</div>'
          : `<div class="row" style="gap:6px;margin-top:8px">${q.choices.length ? `<select data-rch="${q.id}" style="flex:1">${q.choices.map(c => `<option>${esc(c)}</option>`).join('')}</select>` : ''}<button class="btn small" data-rapp="${q.id}|1">신청하기</button></div>`}
      </div>`; }).join('')}${inAck ? '</details>' : '</div>'}`;
  box.querySelectorAll('[data-rdone]').forEach(b => b.onclick = async () => { const { error } = await sb.rpc('staff_req_done', { p_req: b.dataset.rdone, p_member: S.me.id, p_done: true }); if (error) return toast(error.message); toast('완료로 표시했어요'); renderReqToday(); });
  box.querySelectorAll('[data-cnx]').forEach(b => b.onclick = async () => { if (!confirm('이 후보 신청을 취소할까요? 넣은 개인정보도 같이 지워져요')) return; const { error } = await sb.rpc('staff_req_candidate_cancel', { p_id: b.dataset.cnx }); if (error) return toast(error.message); toast('취소했어요'); renderReqToday(); });
  box.querySelectorAll('[data-cnd]').forEach(b => b.onclick = async () => {
    const id = b.dataset.cnd, f = (k) => box.querySelector(`[data-cf="${id}|${k}"]`);
    const name = f('name').value.trim(); if (!name) return toast('후보 이름을 적어 주세요');
    const pii = Object.fromEntries(['rrn', 'phone', 'address', 'email', 'bank', 'account'].map(k => [k, f(k).value.trim()]).filter(([, v]) => v));
    if (pii.rrn && !/^\d{6}-?[1-8]\d{6}$/.test(pii.rrn)) return toast('주민번호 13자리를 확인해 주세요');
    b.disabled = true;
    const { data: aid, error } = await sb.rpc('staff_req_candidate', { p_req: id, p_name: name, p_choice: f('choice') ? f('choice').value : null });
    if (error){ b.disabled = false; return toast(error.message); }
    if (Object.keys(pii).length){ const { error: e2 } = await sb.rpc('appointee_pii_set', { p_id: aid, p: pii }); if (e2){ b.disabled = false; return toast('후보는 신청됐는데 개인정보 저장에 실패했어요: ' + e2.message); } }
    box.querySelectorAll(`[data-cf^="${id}|"]`).forEach(el => { if (el.tagName === 'INPUT') el.value = ''; });
    toast(Object.keys(pii).length ? '후보를 신청하고 개인정보를 암호화해 저장했어요' : '후보를 신청했어요. 개인정보는 나중에 지점비서·총무가 넣을 수도 있어요'); renderReqToday();
  });
  box.querySelectorAll('[data-rapp]').forEach(b => b.onclick = async () => {
    const [id, on] = b.dataset.rapp.split('|'); const sel = box.querySelector(`[data-rch="${id}"]`);
    const { error } = await sb.rpc('staff_req_apply', { p_req: id, p_on: on === '1', p_choice: sel ? sel.value : null, p_member: null });
    if (error) return toast(error.message); toast(on === '1' ? '신청했어요. 서류·응시비는 안내대로 지점비서에게 제출해 주세요' : '신청을 취소했어요'); renderReqToday();
  });
}

// FC: 후보 신청 칸. 주민번호는 가려서 입력(type=password), 넣은 뒤엔 다시 안 보임
function candForm(q, mine, late){
  const k = (n) => `data-cf="${q.id}|${n}"`;
  return `${mine.length ? `<div style="margin-top:8px">${mine.map(a => `<div class="row-b" style="padding:6px 0;border-bottom:1px solid var(--line)"><span>${esc(a.name)}${a.round_choice ? ` <span class="sub">${esc(a.round_choice)}</span>` : ''}</span>${late ? '<span class="sub">신청됨</span>' : `<button class="btn small ghost" data-cnx="${a.id}">취소</button>`}</div>`).join('')}</div>` : ''}
    ${late ? '<div class="foot">마감됐어요. 총무님께 말씀해 주세요.</div>' : `<details style="margin-top:8px"><summary class="sub">${mine.length ? '후보 더 신청하기' : '후보 신청하기'}</summary>
      <div class="row" style="gap:6px"><div style="flex:1"><label>후보 이름</label><input ${k('name')} autocomplete="off" /></div>${q.choices.length ? `<div style="flex:1"><label>차수</label><select ${k('choice')}>${q.choices.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>` : ''}</div>
      <label>주민번호 <span class="sub">— 화면에 가려져요</span></label><input ${k('rrn')} type="password" inputmode="numeric" autocomplete="off" placeholder="000000-0000000" />
      <div class="row" style="gap:6px"><div style="flex:1"><label>휴대폰</label><input ${k('phone')} type="tel" autocomplete="off" /></div><div style="flex:1"><label>이메일</label><input ${k('email')} type="email" autocomplete="off" /></div></div>
      <label>주소 (등본과 같게)</label><input ${k('address')} autocomplete="off" />
      <div class="row" style="gap:6px"><div style="flex:1"><label>은행</label><input ${k('bank')} autocomplete="off" /></div><div style="flex:1.4"><label>계좌번호</label><input ${k('account')} type="password" inputmode="numeric" autocomplete="off" /></div></div>
      <div class="foot">${esc(PII_NOTE)}</div>
      <button class="btn small block" data-cnd="${q.id}" style="margin-top:8px">후보 신청</button></details>`}`;
}

/* ---------- 보험사 자료실 (총무: 올리기 / 모두: 보기) ---------- */
async function renderInsDocs(box, admin){
  if (!box) return;
  S.idQ = S.idQ || ''; S.idK = S.idK || '';
  box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const { data, error } = await sb.from('insurer_docs').select('*').order('created_at', { ascending: false }).limit(300);
  if (!box.isConnected) return;
  if (error) return (box.innerHTML = `<div class="card"><div class="card-h"><h2>보험사 자료실</h2></div><div class="empty">${esc(error.message)}</div></div>`);
  const all = data || [];
  const q = S.idQ.replace(/\s/g, '').toLowerCase();
  const rows = all.filter(d => (!S.idK || d.kind === S.idK) && (!q || `${d.insurer}${d.title}${d.body}`.replace(/\s/g, '').toLowerCase().includes(q)));
  const ins = (window.INSURERS || []).map(x => x[1]);
  box.innerHTML = `${admin ? `<div class="card"><div class="card-h"><h2>자료 올리기</h2><span class="sub">상품개정·인수기준·청약서·금리표</span></div>
      <div class="row" style="gap:8px"><div style="flex:1"><label>보험사</label><input id="idIns" list="idInsL" /><datalist id="idInsL">${ins.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div style="flex:1"><label>종류</label><select id="idKind">${DOC_KINDS.map(k => `<option>${k}</option>`).join('')}</select></div></div>
      <label>제목</label><input id="idTitle" placeholder="예: 26년 1월 1차 인수기준" />
      <label>요점 <span class="sub">— FC가 파일을 안 열어도 알 수 있게 한두 줄</span></label><textarea id="idBody" rows="3"></textarea>
      <div class="row" style="gap:8px"><div style="flex:1"><label>적용일</label><input id="idFrom" type="date" /></div><div style="flex:1"><label>파일 (PDF·이미지·엑셀)</label><input id="idFile" type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls" /></div></div>
      <label class="switch-row" style="margin-top:10px"><span>공지로도 올리고 폰 알림 보내기</span><input type="checkbox" id="idPush" /><i></i></label>
      <button class="btn block" id="idSave" style="margin-top:10px">올리기</button></div>` : ''}
    <div class="card"><div class="card-h"><h2>보험사 자료실</h2><span class="sub">${all.length}개</span></div>
      <input id="idQ" placeholder="보험사·제목 검색 (예: 흥국 인수)" value="${esc(S.idQ)}" />
      <div class="seg" style="margin-top:8px">${[['', '전체'], ...DOC_KINDS.map(k => [k, k])].map(([k, l]) => `<button data-idk="${k}" class="${S.idK === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${rows.slice(0, admin || q || S.idK ? 80 : 6).map(d => `<div class="exp-item"><div style="min-width:0"><div class="t1">${esc(d.insurer)} · ${esc(d.title)}</div>
          <div class="t2">${esc(d.kind)}${d.valid_from ? ' · ' + esc(d.valid_from.slice(2).replace(/-/g, '.')) + ' 적용' : ''} · ${esc(String(d.created_at).slice(2, 10).replace(/-/g, '.'))} 올림</div>
          ${d.body ? `<div class="foot" style="white-space:pre-wrap;margin-top:2px">${esc(d.body)}</div>` : ''}</div>
        <div class="row" style="gap:4px;flex-shrink:0">${d.storage_path ? `<button class="btn small ghost" data-idv="${d.id}">파일 보기</button>` : ''}${admin ? `<button class="btn small ghost" data-idd="${d.id}">지우기</button>` : ''}</div></div>`).join('') || '<div class="empty">찾는 자료가 없어요.</div>'}</div>`;
  const re = () => renderInsDocs(box, admin);
  let tq; $('idQ').oninput = (e) => { clearTimeout(tq); tq = setTimeout(() => { S.idQ = e.target.value; re().then(() => { const el = $('idQ'); if (el){ el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 350); };
  box.querySelectorAll('[data-idk]').forEach(b => b.onclick = () => { S.idK = b.dataset.idk; re(); });
  box.querySelectorAll('[data-idv]').forEach(b => b.onclick = async () => { const d = all.find(x => x.id === b.dataset.idv); const { data: u, error: e } = await sb.storage.from('staff-docs').createSignedUrl(d.storage_path, 600); if (e) return toast(e.message); window.open(u.signedUrl, '_blank', 'noopener'); });
  if (!admin) return;
  box.querySelectorAll('[data-idd]').forEach(b => b.onclick = async () => { if (!confirm('이 자료를 지울까요?')) return; const d = all.find(x => x.id === b.dataset.idd); if (d.storage_path) await sb.storage.from('staff-docs').remove([d.storage_path]); const { error: e } = await sb.from('insurer_docs').delete().eq('id', d.id); if (e) return toast(e.message); toast('지웠어요'); re(); });
  $('idSave').onclick = async () => {
    const insurer = $('idIns').value.trim(), title = $('idTitle').value.trim(), f = $('idFile').files[0];
    if (!insurer || !title) return toast('보험사와 제목을 적어 주세요'); if (piiBlock(title, $('idBody').value)) return;
    if (f && f.size > 20 * 1024 * 1024) return toast('20MB 넘는 파일은 올릴 수 없어요');
    $('idSave').disabled = true;
    let path = null;
    if (f){ const ext = (f.name.match(/\.(\w+)$/) || [, 'bin'])[1].toLowerCase(); path = `${iso(new Date()).slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
      const { error: e } = await sb.storage.from('staff-docs').upload(path, f, { contentType: f.type || undefined }); if (e){ $('idSave').disabled = false; return toast('파일 올리기 실패: ' + e.message); } }
    const row = { insurer, kind: $('idKind').value, title, body: $('idBody').value.trim(), storage_path: path, file_name: f ? f.name : null, mime: f ? f.type : null, valid_from: $('idFrom').value || null, created_by: S.me.id };
    const { error } = await sb.from('insurer_docs').insert(row);
    if (error){ $('idSave').disabled = false; return toast('저장 실패: ' + error.message); }
    if ($('idPush').checked){
      const { data: n } = await sb.from('notices').insert({ kind: 'notice', title: `[${insurer}] ${title}`, body: `${row.body}\n\n자료는 업무 › 보험사 자료실에 있어요.`, audience: 'all', author_id: S.me.id }).select().single();
      if (n){ const r = await wsCall('push_notice', { notice_id: n.id }); toast(r.error ? '올렸어요 (알림 실패)' : `올리고 폰 ${r.ok || 0}개에 알렸어요`); }
    } else toast('올렸어요');
    re();
  };
}

/* ---------- 확인 받기 (db/048, 서정원 2026-12-04) ----------
   공지(확인 받기)·취합·확인 요청·해피콜을 영업조직이 확인했는지. 누가 언제 확인했는지 남음
   - FC·SM 홈 맨 위 '꼭 확인해 주세요' (접을 수 없음, 다 하면 사라짐)
   - SM: 우리 팀 › 확인 현황 (자기 팀만) / 총무·비서·지점장: 전체, 다시 알림 */
const ACK_LAB = { notice: '공지', collect: '취합', check: '확인 요청', hc: '해피콜' };
const ACK_ORD = { check: 0, hc: 1, collect: 2, notice: 3 };
const isSales = () => !!(S.me && ['FC', 'ASM', 'SM'].includes(S.me.grade) && !S.me.is_secretary);
async function renderAckTop(){
  const box = $('ackTop'); if (!box || !isSales()) return;
  const [{ data, error }, board] = await Promise.all([
    sb.rpc('my_acks'),
    S.me.grade === 'SM' ? sb.rpc('ack_board').then(r => r.data || []) : [],
  ]);
  if (error || !$('ackTop')) return;
  const L = (data || []).filter(x => !x.at).sort((a, b) => ACK_ORD[a.type] - ACK_ORD[b.type] || String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
  const teamLeft = [...new Set(board.filter(x => !x.at && x.member_id !== S.me.id).map(x => x.member_id))].length;
  // 총무·비서 요청(신청·완료)은 이 카드 안에 같이 (2026-12-05: 예전엔 오늘 탭에 같은 일이 두 번 나왔음)
  if (!L.length && !teamLeft){ box.innerHTML = '<div id="reqToday"></div>'; return renderReqToday().catch(() => {}); }
  // 확인 요청은 화면에 뜬 순간을 '봤어요'로 기록 (완료와는 따로)
  L.filter(x => x.type === 'check').forEach(x => { if (!S.ackSeen?.[x.id]) { (S.ackSeen = S.ackSeen || {})[x.id] = 1; sb.rpc('staff_req_seen', { p_req: x.id }).then(() => {}); } });
  const now = Date.now();
  const row = (x) => { const late = x.deadline && new Date(x.deadline) < now;
    const btns = x.type === 'notice' ? `<button class="btn small ghost" data-akv="${x.id}">내용 보기</button><button class="btn small" data-akn="${x.id}">확인함</button>`
      : x.type === 'collect' ? `<button class="btn small ghost" data-akc="${x.id}">신청하러 가기</button><button class="btn small" data-aks="${x.id}">확인함 (신청 안 함)</button>`
      : x.type === 'check' ? `<button class="btn small ghost" data-akc="${x.id}">안내 보기</button><button class="btn small" data-akd="${x.id}">완료했어요</button>`
      : `<button class="btn small ghost" data-akh="1">해피콜 보기</button><button class="btn small" data-akhs="${esc(x.id.slice(3))}">확인함</button>`;
    return `<div class="ack-row ${x.type === 'check' ? 'must' : ''}"><div class="ack-t"><span class="tag ${x.type === 'check' ? 't-bad' : x.type === 'hc' ? 't-warn' : 't-sub'}">${ACK_LAB[x.type]}</span> <b>${esc(x.title)}</b>
      <div class="sub">${x.deadline ? `<span style="${late ? 'color:var(--bad);font-weight:700' : ''}">마감 ${esc(kDeadline(x.deadline))}${late ? ' · 지남' : ''}</span>` : esc(String(x.created_at || '').slice(5, 10).replace('-', '.') + ' 올림')}${x.type === 'check' ? ' · 끝낼 때까지 여기 남아요' : ''} · 확인 전까지 10분마다 알림</div></div>
      <div class="ack-b">${btns}</div></div>`; };
  box.innerHTML = `<div class="card ack-top" data-nofold><div class="card-h"><h2>꼭 확인해 주세요</h2><span class="sub">${L.length ? L.length + '건' : '내 것은 다 했어요'}</span></div>
    ${L.slice(0, S.ackAll ? 99 : 3).map(row).join('')}
    ${L.length > 3 ? `<button class="btn small ghost block" id="ackMore" style="margin-top:8px">${S.ackAll ? '접기' : `${L.length - 3}건 더 보기`}</button>` : ''}
    ${teamLeft ? `<div class="ack-row"><div class="ack-t"><span class="tag t-warn">우리 팀</span> <b>아직 확인 안 한 팀원 ${teamLeft}명</b><div class="sub">누가 무엇을 안 했는지 볼 수 있어요</div></div><div class="ack-b"><button class="btn small ghost" data-akteam="1">확인 현황</button></div></div>` : ''}<div id="reqToday" class="req-in"></div></div>`;
  const re = () => renderAckTop();
  renderReqToday().catch(() => {});
  if ($('ackMore')) $('ackMore').onclick = () => { S.ackAll = !S.ackAll; re(); };   // 처음엔 3건만 (오늘 화면이 길어지지 않게)
  box.querySelectorAll('[data-akn]').forEach(b => b.onclick = async () => { b.disabled = true; const { error } = await sb.rpc('notice_ack', { p_id: b.dataset.akn }); if (error) { b.disabled = false; return toast(error.message); } toast('확인했어요'); re(); });
  box.querySelectorAll('[data-akv]').forEach(b => b.onclick = async () => { const { data: n } = await sb.from('notices').select('*').eq('id', b.dataset.akv).maybeSingle(); if (n) showNotice(n); });
  box.querySelectorAll('[data-aks]').forEach(b => b.onclick = async () => { b.disabled = true; const { error } = await sb.rpc('staff_req_seen', { p_req: b.dataset.aks }); if (error) { b.disabled = false; return toast(error.message); } toast('확인했어요'); re(); renderReqToday(); });
  box.querySelectorAll('[data-akd]').forEach(b => b.onclick = async () => { if (!confirm('정말 끝냈나요? 총무·비서님께 완료로 보여요')) return; const { error } = await sb.rpc('staff_req_done', { p_req: b.dataset.akd, p_member: S.me.id, p_done: true }); if (error) return toast(error.message); toast('완료로 표시했어요'); re(); renderReqToday(); });
  box.querySelectorAll('[data-akc]').forEach(b => b.onclick = () => { const go = () => { const el = $('reqToday'); if (!el) return; const d = el.querySelector('details'); if (d) d.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    if ($('reqToday')) return go(); S.tab = 'home'; S.homeView = 'today'; renderShell(); setTimeout(go, 900); });
  box.querySelectorAll('[data-akh]').forEach(b => b.onclick = () => { S.tab = 'work'; S.workView = 'hc'; renderShell(); });
  box.querySelectorAll('[data-akhs]').forEach(b => b.onclick = async () => { b.disabled = true; const { error } = await sb.rpc('happycall_seen', { p_insurer: b.dataset.akhs }); if (error) { b.disabled = false; return toast(error.message); } toast('확인했어요. 고객 안내가 끝나면 완료했어요를 눌러 주세요'); re(); });
  box.querySelectorAll('[data-akteam]').forEach(b => b.onclick = () => { S.tab = 'team'; S.hubSec = 'ack'; renderShell(); scrollTo(0, 0); });
}
// 공지 팝업의 '확인함' (확인 받는 공지, 영업조직만)
async function noticeAckBtn(n){
  const b = $('ntOk'); if (!b || !n.need_ack || n.kind !== 'notice' || !isSales()) return;
  const { data } = await sb.from('notice_acks').select('acked_at').eq('notice_id', n.id).eq('member_id', S.me.id).maybeSingle();
  if (!$('ntOk')) return;
  if (data) { b.insertAdjacentHTML('beforebegin', `<div class="sub" style="text-align:center;margin-top:10px">${esc(fbTime(data.acked_at))}에 확인했어요</div>`); return; }
  b.textContent = '확인함';
  b.onclick = async () => { b.disabled = true; const { error } = await sb.rpc('notice_ack', { p_id: n.id }); if (error) { b.disabled = false; return toast(error.message); } $('ntModal')?.remove(); toast('확인했어요'); renderAckTop(); };
}

// 확인 현황판: 우리 팀(SM) · 총무·비서·지점장(전체)
async function hubAck(){
  const h = $('hub'); if (!h) return;
  h.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
  const staff = canStaff() || isSec();
  const [{ data, error }, ppl] = await Promise.all([
    sb.rpc('ack_board', { p_team: staff && S.ackTeam ? S.ackTeam : null }),
    (staff ? wsPeople() : loadPeople()).catch(() => []),
  ]);
  if (!$('hub')) return;
  if (error) return (h.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
  const P = Object.fromEntries((ppl || []).map(p => [p.id, p])); P[S.me.id] = P[S.me.id] || S.me;
  const G = {}; (data || []).forEach(x => { const k = x.type + '|' + x.id; (G[k] = G[k] || { ...x, rows: [] }).rows.push(x); });
  const items = Object.values(G).sort((a, b) => ACK_ORD[a.type] - ACK_ORD[b.type] || String(b.created_at).localeCompare(String(a.created_at)));
  S.ackF = S.ackF || 'left';
  const leftItems = items.filter(g => g.rows.some(r => !r.at));
  const show = S.ackF === 'left' ? leftItems : items;
  const nm = (id) => (P[id] || {}).name || '?';
  const tm = (id) => teamOf((P[id] || {}).team_id) || '팀 없음';
  h.innerHTML = `<div class="card"><div class="card-h"><h2>확인 현황</h2><span class="sub">${staff ? '영업조직 전체' : '우리 팀'}</span></div>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><div class="seg seg-pill" style="margin:0">${[['left', `안 한 사람 있는 것 ${leftItems.length}`], ['all', `전체 ${items.length}`]].map(([k, l]) => `<button data-af="${k}" class="${S.ackF === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${staff ? `<select id="ackTeam" style="max-width:160px"><option value="">전체 팀</option>${S.teams.map(t => `<option value="${t.id}" ${S.ackTeam === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>` : ''}</div>
      <div class="foot">공지(확인 받기) 2주 · 마감 전 취합 · 미완료 확인 요청 · 미완료 해피콜이에요. 확인 안 한 사람은 10분마다 폰이 다시 울리고, 확인하면 멈춰요. ${staff ? "그 팀 SM에게는 아침 9시 10분에 팀 요약이 가요." : "SM님께는 아침 9시 10분에 팀 요약이 가요."}</div></div>
    ${show.map(g => { const left = g.rows.filter(r => !r.at), done = g.rows.filter(r => r.at);
      const byT = {}; left.forEach(r => (byT[tm(r.member_id)] = byT[tm(r.member_id)] || []).push(nm(r.member_id)));
      return `<div class="card ack-g"><div class="row-b"><div><span class="tag ${g.type === 'check' ? 't-bad' : g.type === 'hc' ? 't-warn' : 't-sub'}">${ACK_LAB[g.type]}</span> <b>${esc(g.title)}</b>
          <div class="sub">${g.deadline ? '마감 ' + esc(kDeadline(g.deadline)) : esc(String(g.created_at || '').slice(5, 10).replace('-', '.') + ' 올림')}</div></div>
          <span class="tag ${left.length ? 't-warn' : 't-ok'}">${g.type === 'check' ? '완료' : '확인'} ${done.length}/${g.rows.length}</span></div>
        <div class="ack-bar"><i style="width:${Math.round(done.length / Math.max(1, g.rows.length) * 100)}%"></i></div>
        ${left.length ? `<div class="ack-left">${Object.keys(byT).sort((a, b) => teamNo(a) - teamNo(b)).map(t => `<div><span class="sub">${esc(t)}</span> ${byT[t].map(n => `<span class="ack-nm">${esc(n)}</span>`).join('')}</div>`).join('')}</div>` : '<div class="sub" style="margin-top:6px">모두 확인했어요</div>'}
        ${done.length ? `<details style="margin-top:6px"><summary class="sub">${g.type === 'check' ? '완료한' : '확인한'} 사람 ${done.length}명 · 언제</summary><div class="ack-done">${done.sort((a, b) => String(a.at).localeCompare(String(b.at))).map(r => `<span>${esc(nm(r.member_id))} <em>${esc(fbTime(r.at))}</em></span>`).join('')}</div></details>` : ''}
        ${left.length ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn small ghost" data-acp="${esc(g.type + '|' + g.id)}">안 한 사람 카톡 복사</button>${staff ? `<button class="btn small" data-acr="${esc(g.type + '|' + g.id)}">안 한 사람에게 다시 알림</button>` : ''}</div>` : ''}</div>`; }).join('') || '<div class="card"><div class="empty">확인할 것이 없어요.</div></div>'}`;
  h.querySelectorAll('[data-af]').forEach(b => b.onclick = () => { S.ackF = b.dataset.af; hubAck(); });
  if ($('ackTeam')) $('ackTeam').onchange = () => { S.ackTeam = $('ackTeam').value || null; hubAck(); };
  h.querySelectorAll('[data-acp]').forEach(b => b.onclick = () => { const g = G[b.dataset.acp]; const left = g.rows.filter(r => !r.at);
    copyText(`**${g.title}**\n아직 ${g.type === 'check' ? '완료' : '확인'} 안 한 분\n\n${left.map(r => `${tm(r.member_id)}/${nm(r.member_id)}`).sort().join('\n')}\n\n파워지점 앱 홈 맨 위 '꼭 확인해 주세요'에서 눌러 주세요.`, '명단을 복사했어요'); });
  h.querySelectorAll('[data-acr]').forEach(b => b.onclick = async () => { const g = G[b.dataset.acr]; if (!confirm(`'${g.title}' 아직 안 한 사람에게 다시 알림을 보낼까요?`)) return;
    const a = g.type === 'notice' ? await wsCall('push_notice', { notice_id: g.id, remind: true }) : g.type === 'hc' ? await wsCall('push_happycall', { insurer: g.id.slice(3) }) : await wsCall('push_staff_req', { request_id: g.id, remind: true });
    toast(a.error ? '알림 실패: ' + a.error : `폰 ${a.ok || 0}개에 보냈어요`); });
}
