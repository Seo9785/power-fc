/* 교육생 트랙 (db/055, 서정원 결정 2026-12-05)
   - 위촉 전 교육생: 휴대폰 번호로 가입 → 그 팀 SM 승인 → 앱에서는 이 화면(오늘 할 일 · 4주 일정)만 봄
   - 교육 기간 중 혼자 사무실에 남는 시간에 "지금 뭘 하지?"에 답하는 하루 할 일 3~4개 (평일 기준 4주 = 20일)
   - 기본 일정은 지점 공통(TR_PLAN), SM이 팀원에게 할 일을 따로 얹을 수 있음(member_settings 'trainee_extra')
   - 위촉돼서 사번이 나오면 'FC 전환 신청'(사번·메리츠 사번) → 그 팀 SM이 전환 승인(rpc trainee_convert) → 로그인 아이디가 사번으로
   진행 기록: member_settings 'trainee_done' { "날짜순번:할일키": 끝낸 날 } — 본인·SM만 봄(기존 규칙) */
const TR = (function () {
  const DONE = 'trainee_done', EXTRA = 'trainee_extra';
  /* 4주 기본 일정 초안 — [할 일, 분, 어떻게] (서정원이 고칠 것)
     1주: 자격시험 준비와 보험 기초 / 2주: 상품 이해 / 3주: 상담 흐름·화법 / 4주: 위촉 준비·실전 연습 */
  const W = ['자격시험 준비 · 보험 기초', '상품 이해', '상담 흐름 · 화법', '위촉 준비 · 실전 연습'];
  const PLAN = [
    [['앱 알림 켜고 내 정보 확인', 5, '내 정보에서 알림 켜기를 누르세요. SM이 할 일을 얹으면 알림이 와요.'],
     ['생명보험 시험 교재 1장 읽고 핵심 5줄 적기', 40, '노트 한 장에 이 장에서 시험에 나올 것 같은 문장 5개를 적어요.'],
     ['기출 20문제 풀고 틀린 것 표시', 30, '시간을 재고 풀어요. 틀린 문제 번호만 적어 두면 내일 다시 봐요.'],
     ['오늘 배운 용어 5개를 SM에게 설명해 보기', 10, '피보험자, 보험수익자, 고지의무처럼 헷갈린 말부터 골라요.']],
    [['기출 30문제', 40, '어제 틀린 부분이 나오는 장부터 풀어요.'],
     ['오답노트 만들기', 20, '문제, 내가 고른 답, 맞는 답, 왜 그런지 한 줄. 이 노트가 시험 전날 공부 자료예요.'],
     ['생명·손해·제3보험 구분 한 장 정리', 20, '각각 무엇을 보장하는지, 대표 상품 2개씩 적어요.']],
    [['손해보험 교재 1장 + 기출 20문제', 50, '모르는 용어는 동그라미 쳐 두고 다음 할 일에서 찾아봐요.'],
     ['오답노트 이어 쓰기', 20, '어제 노트에 오늘 틀린 문제를 더해요.'],
     ['선배 상담 1건 옆에서 듣기(또는 녹음 듣기)', 30, '선배가 처음 5분에 무슨 말을 하는지만 받아 적어요.']],
    [['제3보험(실손·암·질병) 기출 30문제', 40, '시험에서 점수 차이가 많이 나는 부분이에요.'],
     ['실손보험 세대별 차이 한 장 정리', 20, '1~5세대마다 자기부담금과 비급여가 어떻게 다른지 표로 그려요.'],
     ['오답노트 다시 보기', 20, '이번 주에 두 번 틀린 문제에 별표를 쳐요.']],
    [['모의고사 1회 (시간 재고)', 60, '실제 시험처럼 휴대폰을 두고 풀어요.'],
     ['틀린 문제 다시 보기', 30, '별표 문제부터 봐요.'],
     ['이번 주 돌아보기: 어려웠던 것 3가지를 SM에게 보내기', 10, '카톡 한 줄도 좋아요. 다음 주 교육 때 SM이 짚어 줘요.']],
    // 2주차: 상품 이해
    [['시험 마지막 점검 모의고사', 60, '시험 날짜가 지났으면 대신 오답노트 별표 문제를 다시 풀어요.'],
     ['우리 지점 주력 상품 목록 받아 보기', 20, 'SM이나 총무에게 주력 상품 안내 자료를 달라고 하세요.'],
     ['암보험 핵심 담보 정리', 20, '진단비, 수술비, 입원비, 항암치료비가 각각 언제 나오는지 적어요.']],
    [['뇌·심장 담보 정리', 30, '뇌혈관질환, 뇌졸중, 뇌출혈이 보장 범위가 어떻게 다른지 그림으로 그려요.'],
     ['기출 20문제', 30, '시험 전이면 계속, 끝났으면 상품 문제로 바꿔요.'],
     ['상품 하나 골라 1분 설명 녹음', 15, '휴대폰으로 녹음하고 들어 봐요. 어려운 말을 쉬운 말로 바꿨는지 봐요.']],
    [['실손보험 청구 흐름 공부', 20, '병원 영수증, 세부내역서, 처방전이 언제 필요한지 적어요.'],
     ['종신·정기보험 차이 정리', 20, '보험료, 보장 기간, 해지환급금 세 줄로요.'],
     ['1분 설명 녹음 두 번째', 15, '어제 녹음과 비교해서 나아진 점 하나를 적어요.'],
     ['오답노트 정리', 20, '시험이 끝났으면 상품 공부 노트로 바꿔 써요.']],
    [['간병·치매 보험 정리', 20, '간병인 지원과 간병비 지급이 어떻게 다른지 적어요.'],
     ['연금·저축 상품 기본', 20, '고객이 "노후 준비"라고 할 때 떠올릴 상품 2개를 적어요.'],
     ['보장분석표 예시 1장 읽고 부족한 담보 3개 찾기', 30, 'SM에게 예시 보장분석표를 받아서 빨간 펜으로 표시해요.']],
    [['상품 퀴즈: 동기·선배와 질문 5개 주고받기', 20, '"암 진단비는 언제 나와요?"처럼 고객이 할 질문으로요.'],
     ['주력 상품 3개 장단점 한 장', 30, '이 상품이 맞는 고객과 안 맞는 고객을 한 줄씩 적어요.'],
     ['이번 주 돌아보기를 SM에게 보내기', 10, '가장 설명하기 어려운 상품 하나를 적어 보내요.']],
    // 3주차: 상담 흐름·화법
    [['첫 만남 화법 읽고 소리 내 3번 연습', 20, 'SM에게 받은 화법을 거울 보면서 읽어요.'],
     ['지인 명단 30명 적기 (A·B·C 나누기)', 30, 'A: 바로 연락할 수 있는 사람, B: 안부부터, C: 오래 연락 안 한 사람. 종이나 메모장에요.'],
     ['선배 TA(전화) 30분 옆에서 듣기', 30, '선배가 전화를 끊기 전에 꼭 하는 말을 받아 적어요.']],
    [['보장분석 상담 흐름 5단계 외우기', 20, '인사, 상황 묻기, 보장 확인, 부족한 점 보여 주기, 다음 약속.'],
     ['동기와 롤플레이 1회', 30, '한 명은 고객, 한 명은 설계사. 끝나고 역할을 바꿔요.'],
     ['거절 대처 화법 3개 적기', 20, '"보험 많아요", "생각해 볼게요", "돈이 없어요"에 내가 할 말을요.']],
    [['정보전달 문자 예시 3개를 내 말투로 바꿔 쓰기', 30, 'SM에게 지점 정보전달 예시를 받아요. 위촉 후 고객에게 보낼 연습이에요.'],
     ['롤플레이 녹음 듣고 고칠 점 3개', 30, '말이 빠른 곳, 전문용어 쓴 곳, 질문 없이 설명만 한 곳을 찾아요.'],
     ['명단 30명에 연락할 이유 한 줄씩', 30, '"생일", "이사", "아이 입학"처럼 자연스러운 이유를 붙여요.']],
    [['청구 도와주기 흐름 연습', 20, '고객이 병원 다녀왔다고 할 때 무슨 서류를 달라고 할지 말로 해 봐요.'],
     ['SM 앞에서 롤플레이 1회', 30, '끝나고 SM에게 잘한 점 하나, 고칠 점 하나를 들어요.'],
     ['소개 요청 화법 연습', 15, '상담 끝에 "주변에 이런 분 계세요?"를 어색하지 않게 말해 봐요.']],
    [['1~3주 복습: 스스로 20문제 만들어 풀기', 30, '오답노트와 상품 정리에서 문제를 뽑아요.'],
     ['C그룹 이어가기: 안부 문자 초안 3개', 20, '보험 얘기 없이 안부만. 답이 오면 그다음에 만날 이유를 만들어요.'],
     ['이번 주 돌아보기를 SM에게 보내기', 10, '롤플레이에서 가장 막힌 순간을 적어 보내요.']],
    // 4주차: 위촉 준비·실전 연습
    [['위촉 서류 준비물 확인', 15, '총무·비서에게 위촉 서류 목록을 받아서 빠진 게 없는지 봐요.'],
     ['TA 스크립트 소리 내서 10번 연습', 30, '전화는 첫 10초가 전부예요. 인사와 용건을 한 숨에 말해요.'],
     ['선배 상담 동행 또는 녹음 듣기', 30, '상담 끝에 선배가 다음 약속을 어떻게 잡는지 봐요.']],
    [['지인 5명에게 안부 연락 (실제)', 30, '보험 얘기는 하지 않아요. 근황만 묻고 들어요.'],
     ['연락 결과 메모', 15, '누가 답했는지, 다음에 언제 연락할지 적어요.'],
     ['롤플레이: 보장분석 설명', 30, '보장분석표 예시를 고객에게 설명하듯 동기에게 해 봐요.']],
    [['보장분석표 설명 녹음', 20, '3분 안에 끝내요. 부족한 담보 하나만 강조해요.'],
     ['첫 달 목표 적기', 15, '가망고객 몇 명, 하루 전화 몇 통, 계약 몇 건. SM과 맞춰 봐요.'],
     ['지인 5명 더 연락', 30, '어제 답이 온 사람에게는 고맙다는 답장도요.']],
    [['위촉 후 첫 주 계획표 만들기', 20, '요일별로 전화, 만남, 공부 시간을 나눠요.'],
     ['SM 1:1 면담 준비: 질문 3개', 10, '궁금한 것, 걱정되는 것, 도와줬으면 하는 것.'],
     ['롤플레이 최종 점검', 30, '첫 만남부터 다음 약속까지 처음부터 끝까지 한 번에.']],
    [['4주 돌아보기: 잘한 것 3개, 부족한 것 3개', 15, 'SM에게 보내고 위촉 후 첫 달에 같이 봐요.'],
     ['위촉 서류 최종 확인', 10, '빠진 서류가 있으면 오늘 총무에게 말해요.'],
     ['사번이 나오면 앱에서 FC 전환 신청', 5, '이 화면 맨 아래 "FC 전환 신청"에 사번을 넣으면 SM이 승인해요.']],
  ];
  const DAYS = PLAN.length;
  const KIND = { '본부': ['본부교육', '#1f4e9c', '#e4ebf7'], '지점': ['지점교육', '#b25d0e', '#fbe8d7'], '연수원': ['신입연수원', '#b3364f', '#f7dde2'], '실습': ['현장실습', '#1e7b62', '#d9efe7'], '기타': ['기타', '#4b5563', '#eceef2'] };
  const isWk = (d) => d.getDay() !== 0 && d.getDay() !== 6;
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const startOf = (p) => String(p.approved_at || p.created_at || '').slice(0, 10);
  const canEdu = () => !!(S.me && (S.me.is_owner || S.me.can_edu));
  /* 오늘이 몇 번째 교육일인지 (평일만 셈, 승인한 날이 1일째) */
  function dayNo(p, at){
    const s = startOf(p); if (!s) return 1;
    const d = new Date(s + 'T00:00:00'), end = at ? new Date(at + 'T00:00:00') : new Date(ymd(new Date()) + 'T00:00:00'); let n = 0;
    for (; d <= end; d.setDate(d.getDate() + 1)) if (isWk(d)) n++;
    return Math.max(1, n);
  }
  /* n번째 교육일의 날짜 */
  function dateOf(p, n){ const d = new Date((startOf(p) || ymd(new Date())) + 'T00:00:00'); while (!isWk(d)) d.setDate(d.getDate() + 1); let k = 1; while (k < n){ d.setDate(d.getDate() + 1); if (isWk(d)) k++; } return ymd(d); }
  const mdw = (s) => { const d = new Date(s + 'T00:00:00'); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`; };
  const weekOf = (n) => Math.min(4, Math.ceil(n / 5));
  /* 팀 일정(SM이 고친 날) — 없으면 지점 기본 */
  async function teamPlan(teamId){
    S.trTP = S.trTP || {}; const c = S.trTP[teamId]; if (c && c.at > Date.now() - 30000) return c.v;
    const { data } = teamId ? await sb.from('trainee_plan_days').select('day,items').eq('team_id', teamId) : { data: [] };
    const v = {}; (data || []).forEach(r => { v[r.day] = r.items || []; }); S.trTP[teamId] = { at: Date.now(), v }; return v;
  }
  const dayItems = (n, plan) => plan && plan[n] ? plan[n].map(x => [x.t, x.min || null, x.how || '']) : (PLAN[n - 1] || []);
  async function load(p){
    const [ms, plan] = await Promise.all([sb.from('member_settings').select('key,value').eq('member_id', p.id).in('key', [DONE, EXTRA]), teamPlan(p.team_id)]);
    const g = (k) => (ms.data || []).find(x => x.key === k)?.value;
    return { done: g(DONE) || {}, extra: (g(EXTRA) || {}).items || [], plan };
  }
  /* n일째 할 일 = 팀 일정(없으면 기본) + SM이 그 사람에게 얹은 것 */
  function tasksOf(n, st){
    const base = dayItems(n, st.plan).map(([t, min, how], i) => ({ k: `${n}:${i}`, t, min, how }));
    const ex = st.extra.filter(x => Number(x.day) === n).map(x => ({ k: `${n}:x${x.id}`, xid: x.id, t: x.t, min: x.min || null, how: x.how || '', by: x.by_name || 'SM' }));
    return base.concat(ex).map(x => ({ ...x, done: !!st.done[x.k] }));
  }
  function stats(p, st){
    const N = dayNo(p), n = Math.min(N, DAYS); let due = 0, done = 0;
    for (let i = 1; i <= n; i++) tasksOf(i, st).forEach(x => { due++; if (x.done) done++; });
    const missed = []; for (let i = 1; i < Math.min(N, DAYS + 1); i++) tasksOf(i, st).filter(x => !x.done).forEach(x => missed.push({ ...x, day: i }));
    return { n: N, due, done, today: tasksOf(N, st), missed };
  }
  const taskRow = (x, opt = {}) => `<div class="tr-task${x.done ? ' done' : ''}">
      <button class="tr-chk" data-trk="${esc(x.k)}" aria-pressed="${x.done}" aria-label="완료" ${opt.ro ? 'disabled' : ''}>${x.done ? ic('check', 16) : ''}</button>
      <div class="tr-body"><div class="tr-t">${opt.day ? `<span class="sub">${opt.day}일째 · </span>` : ''}${esc(x.t)}${x.by ? ` <span class="tag t-warn">${esc(x.by)} SM</span>` : ''}</div>
        <div class="tr-m">${x.min ? `${x.min}분` : ''}${x.min && x.how ? ' · ' : ''}${esc(x.how || '')}</div></div>
      ${opt.del && x.xid ? `<button class="btn small ghost" data-trdel="${esc(x.xid)}">빼기</button>` : ''}</div>`;
  async function eventsIn(from, to){
    const { data } = await sb.from('edu_events').select('*').lte('day_from', to).gte('day_to', from).order('day_from');
    return (data || []).sort((a, b) => (a.day_from + (a.at_time || '')).localeCompare(b.day_from + (b.at_time || ''), 'ko', { numeric: true }));
  }
  const evChip = (e, long) => { const k = KIND[e.kind] || KIND['기타']; return `<div class="tr-ev" style="--c:${k[1]};--b:${k[2]}"><b>${esc(e.at_time || '')}</b> ${esc(e.title)}${long ? `<span class="tr-evk">${k[0]}${e.place ? ' · ' + esc(e.place) : ''}${e.day_to !== e.day_from ? ` · ${mdw(e.day_from)}~${mdw(e.day_to)}` : ''}</span>${e.memo ? `<span class="tr-evk">${esc(e.memo)}</span>` : ''}` : ''}</div>`; };

  /* ---------- 교육생 본인: 오늘 할 일 ---------- */
  async function view(){
    const v = $('view'); v.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
    const td = ymd(new Date());
    const [st, evs, msgs] = await Promise.all([load(S.me), eventsIn(td, td), sb.from('trainee_msgs').select('*').eq('member_id', S.me.id).order('created_at', { ascending: false }).limit(5).then(r => r.data || [])]);
    const s = stats(S.me, st), over = s.n > DAYS;
    const pct = Math.round(s.done / Math.max(1, s.due) * 100);
    const left = s.today.filter(x => !x.done).length, nextN = s.n + 1;
    const wkend = !isWk(new Date()), unread = msgs.filter(m => !m.read_at);
    v.innerHTML = `
      ${unread.length ? `<div class="card" style="border-left:4px solid var(--accent)"><div class="card-h"><h2>SM 알림</h2><span class="sub">${unread.length}개</span></div>
        ${unread.map(m => `<div class="tr-msg"><div>${esc(m.body)}</div><div class="sub">${new Date(m.created_at).getMonth() + 1}/${new Date(m.created_at).getDate()} ${String(new Date(m.created_at).getHours()).padStart(2, '0')}:${String(new Date(m.created_at).getMinutes()).padStart(2, '0')}</div></div>`).join('')}
        <button class="btn small ghost" id="trRead" style="margin-top:8px">확인했어요</button></div>` : ''}
      <div class="card tr-head"><div class="row-b"><div><div class="sub">교육생 트랙</div><h2 style="margin:2px 0 0">${over ? '4주 일정을 다 마쳤어요' : `${weekOf(s.n)}주차 · ${s.n}일째`}</h2></div>
        <div style="text-align:right"><b style="font-size:20px">${pct}%</b><div class="sub">${s.done}/${s.due} 완료</div></div></div>
        <div class="bar" style="margin-top:10px"><i style="width:${pct}%"></i></div>
        <div class="sub" style="margin-top:8px">${over ? '위촉되어 사번이 나오면 아래에서 FC 전환을 신청하세요.' : `이번 주: ${W[weekOf(s.n) - 1]}`}</div></div>
      ${evs.length ? `<div class="card"><div class="card-h"><h2>오늘 교육</h2><button class="btn small ghost" id="trToCal">교육 일정 보기</button></div>${evs.map(e => evChip(e, true)).join('')}
        <div class="sub" style="margin-top:6px">교육이 끝나고 혼자 남는 시간에 아래 할 일을 하세요.</div></div>` : ''}
      ${over ? '' : `<div class="card"><div class="card-h"><h2>${wkend ? '이번 주 마지막 할 일' : '오늘 할 일'}</h2><span class="sub">${left ? `${left}개 남음` : '모두 끝!'}</span></div>
        ${wkend ? '<div class="sub" style="margin-bottom:6px">주말이에요. 못 한 게 있으면 마저 해도 좋아요.</div>' : ''}
        <div id="trToday">${s.today.map(x => taskRow(x)).join('')}</div>
        ${!left && nextN <= DAYS ? `<div class="tr-next"><div class="sub" style="margin-bottom:4px">다음 할 일 미리 보기 (${nextN}일째 · ${mdw(dateOf(S.me, nextN))})</div>${tasksOf(nextN, st).map(x => `<div class="tr-m">· ${esc(x.t)}${x.min ? ` (${x.min}분)` : ''}</div>`).join('')}</div>` : ''}</div>`}
      ${s.missed.length ? `<details class="card fold"><summary class="card-h"><h2>지난 할 일 중 못 한 것</h2><span class="sub">${s.missed.length}개</span></summary>
        <div id="trMissed">${s.missed.map(x => taskRow(x, { day: x.day })).join('')}</div></details>` : ''}
      <details class="card fold"><summary class="card-h"><h2>4주 일정 전체</h2><span class="sub">평일 ${DAYS}일</span></summary>${planList(S.me, st, s.n)}</details>
      <div id="trConv"></div>`;
    if ($('trRead')) $('trRead').onclick = async () => { await sb.from('trainee_msgs').update({ read_at: new Date().toISOString() }).eq('member_id', S.me.id).is('read_at', null); view(); };
    if ($('trToCal')) $('trToCal').onclick = () => { S.tab = 'trcal'; renderShell(); scrollTo(0, 0); };
    v.querySelectorAll('[data-trk]').forEach(b => b.onclick = async () => {
      const k = b.dataset.trk, d = Object.assign({}, st.done); if (d[k]) delete d[k]; else d[k] = iso(new Date());
      b.disabled = true; const { error } = await sb.from('member_settings').upsert({ member_id: S.me.id, key: DONE, value: d });
      if (error) { b.disabled = false; return toast('저장 실패: ' + error.message); }
      if (!st.done[k]) toast('잘했어요'); view();
    });
    convCard($('trConv'));
  }
  const planList = (p, st, cur) => W.map((w, wi) => `<div class="tr-wk"><b>${wi + 1}주차 · ${w}</b>${Array.from({ length: 5 }, (_, di) => { const n = wi * 5 + di + 1, L = tasksOf(n, st), dn = L.filter(x => x.done).length;
      return L.length ? `<div class="row-b tr-plan${n === cur ? ' now' : ''}"><span>${n}일째 <span class="sub">${mdw(dateOf(p, n))}</span> · ${esc(L[0].t)}${L.length > 1 ? ` 외 ${L.length - 1}개` : ''}</span><span class="sub">${n > cur ? '' : `${dn}/${L.length}`}</span></div>` : ''; }).join('')}</div>`).join('');

  /* ---------- 교육 일정 달력 (모두 봄, 서정원·지정된 사람만 고침) ---------- */
  async function cal(el){
    el = el || $('view'); if (!el) return;
    const now = new Date(); S.trCalM = S.trCalM || ymd(now).slice(0, 7); S.trCalSel = S.trCalSel || ymd(now);
    const [y, m] = S.trCalM.split('-').map(Number), first = new Date(y, m - 1, 1), last = new Date(y, m, 0);
    const gs = new Date(first); gs.setDate(1 - first.getDay()); const ge = new Date(last); ge.setDate(last.getDate() + (6 - last.getDay()));
    el.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
    const evs = await eventsIn(ymd(gs), ymd(ge)), edit = canEdu(), td = ymd(now);
    const on = (d) => evs.filter(e => e.day_from <= d && e.day_to >= d);
    const cells = []; for (const d = new Date(gs); d <= ge; d.setDate(d.getDate() + 1)) cells.push(ymd(d));
    const places = []; evs.forEach(e => { if (e.place && !places.some(x => x[0] === e.kind && x[1] === e.place)) places.push([e.kind, e.place]); });
    const sel = on(S.trCalSel);
    el.innerHTML = `<div class="card tr-cal"><div class="row-b"><button class="btn small ghost" data-cm="-1" aria-label="지난달">이전</button><h2 style="margin:0">${y}년 ${m}월 교육 일정</h2><button class="btn small ghost" data-cm="1" aria-label="다음달">다음</button></div>
        <div class="tr-leg">${Object.entries(KIND).filter(([k]) => k !== '기타').map(([, v]) => `<span><i style="background:${v[1]}"></i>${v[0]}</span>`).join('')}</div>
        <div class="tr-grid">${'일월화수목금토'.split('').map((w, i) => `<div class="tr-dow${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${w}</div>`).join('')}
          ${cells.map(d => { const L = on(d), dt = new Date(d + 'T00:00:00'), out = dt.getMonth() !== m - 1, wd = dt.getDay();
            return `<button class="tr-day${out ? ' out' : ''}${d === td ? ' today' : ''}${d === S.trCalSel ? ' sel' : ''}" data-cd="${d}"><span class="tr-dn${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}">${dt.getDate()}</span>
              ${L.slice(0, 3).map(e => { const k = KIND[e.kind] || KIND['기타']; return `<span class="tr-bar" style="--c:${k[1]};--b:${k[2]}">${e.day_to !== e.day_from || !e.at_time ? '' : `<em>${esc(e.at_time)} </em>`}${esc(e.title)}</span>`; }).join('')}${L.length > 3 ? `<span class="tr-plus">+${L.length - 3}</span>` : ''}</button>`; }).join('')}</div>
        ${places.length ? `<div class="tr-places"><b>장소 안내</b>${places.map(([k, pl]) => `<div><span class="tag" style="background:${(KIND[k] || KIND['기타'])[1]};color:#fff">${(KIND[k] || KIND['기타'])[0]}</span> ${esc(pl)}</div>`).join('')}</div>` : ''}</div>
      <div class="card"><div class="card-h"><h2>${mdw(S.trCalSel)}</h2>${edit ? '<button class="btn small" id="evAdd">일정 넣기</button>' : ''}</div>
        ${sel.length ? sel.map(e => `<div class="row-b" style="gap:8px;align-items:flex-start">${evChip(e, true)}${edit ? `<button class="btn small ghost" data-ev="${e.id}">고치기</button>` : ''}</div>`).join('') : '<div class="empty">이날은 교육이 없어요.</div>'}
        ${edit ? '' : '<div class="sub" style="margin-top:8px">교육 일정은 서정원 부지점장과 담당 SM이 관리해요.</div>'}</div>`;
    el.querySelectorAll('[data-cm]').forEach(b => b.onclick = () => { const d = new Date(y, m - 1 + Number(b.dataset.cm), 1); S.trCalM = ymd(d).slice(0, 7); S.trCalSel = ymd(d); cal(el); });
    el.querySelectorAll('[data-cd]').forEach(b => b.onclick = () => { S.trCalSel = b.dataset.cd; cal(el); });
    if ($('evAdd')) $('evAdd').onclick = () => evSheet(null, evs, () => cal(el));
    el.querySelectorAll('[data-ev]').forEach(b => b.onclick = () => evSheet(evs.find(e => e.id === b.dataset.ev), evs, () => cal(el)));
  }
  function evSheet(e, evs, after){
    document.getElementById('ldSheet')?.remove();
    const d0 = e ? e.day_from : S.trCalSel, lastPlace = (k) => (evs.find(x => x.kind === k && x.place) || {}).place || '';
    const d = document.createElement('div'); d.id = 'ldSheet'; d.className = 'nt-wrap';
    d.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">${e ? '교육 일정 고치기' : '교육 일정 넣기'}</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
      <div class="grid2"><div><label>시작일</label><input type="date" id="evF" value="${d0}" /></div><div><label>끝나는 날</label><input type="date" id="evT" value="${e ? e.day_to : d0}" /></div></div>
      <div class="grid2"><div><label>시간</label><input id="evH" value="${esc(e?.at_time || '')}" placeholder="예: 8시, 13:30" /></div>
        <div><label>종류</label><select id="evK">${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${(e?.kind || '지점') === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div></div>
      <label>교육 이름 *</label><input id="evN" maxlength="60" value="${esc(e?.title || '')}" placeholder="예: 생손차이, 신입연수원" />
      <label>장소</label><input id="evP" maxlength="100" value="${esc(e ? e.place || '' : lastPlace('지점'))}" placeholder="예: 세미콜론 N타워 13층 파워지점" />
      <label>메모 <span class="sub">— 준비물 등</span></label><input id="evM" maxlength="300" value="${esc(e?.memo || '')}" />
      <button class="btn block" id="evSave" style="margin-top:12px">저장</button>${e ? '<button class="btn ghost block" id="evDel" style="margin-top:8px">지우기</button>' : ''}</div>`;
    document.body.appendChild(d);
    const close = () => d.remove(); $('ldX').onclick = close; d.onclick = (x) => { if (x.target === d) close(); };
    $('evK').onchange = () => { if (!e && !$('evP').dataset.touched) $('evP').value = lastPlace($('evK').value); };
    $('evP').oninput = () => { $('evP').dataset.touched = '1'; };
    $('evSave').onclick = async () => {
      const row = { day_from: $('evF').value, day_to: $('evT').value || $('evF').value, at_time: $('evH').value.trim() || null, kind: $('evK').value, title: $('evN').value.trim(), place: $('evP').value.trim() || null, memo: $('evM').value.trim() || null };
      if (!row.title || !row.day_from) return toast('날짜와 교육 이름을 넣어 주세요');
      if (row.day_to < row.day_from) return toast('끝나는 날이 시작일보다 빨라요');
      const { error } = e ? await sb.from('edu_events').update(row).eq('id', e.id) : await sb.from('edu_events').insert(row);
      if (error) return toast('저장 실패: ' + error.message); toast('저장했어요'); close(); after();
    };
    if ($('evDel')) $('evDel').onclick = async () => { if (!confirm('이 일정을 지울까요?')) return; const { error } = await sb.from('edu_events').delete().eq('id', e.id); if (error) return toast(error.message); toast('지웠어요'); close(); after(); };
  }
  /* ---------- FC 전환 신청 (본인) ---------- */
  function convCard(el){
    if (!el) return; const me = S.me, team = S.teams.find(t => t.id === me.team_id)?.name || '';
    if (me.convert_emp_no){
      el.innerHTML = `<div class="card" style="border-left:4px solid var(--warn)"><h2>FC 전환 신청 중</h2>
        <div class="muted">사번 <b>${esc(me.convert_emp_no)}</b>${me.convert_meritz_no ? ` · 메리츠 ${esc(me.convert_meritz_no)}` : ''}로 신청했어요. ${esc(team)} SM이 승인하면 다음부터 <b>사번</b>으로 로그인해요. 비밀번호는 그대로예요.</div>
        <button class="btn ghost block" id="trConvX" style="margin-top:10px">신청 취소</button></div>`;
      $('trConvX').onclick = async () => { if (!confirm('FC 전환 신청을 취소할까요?')) return;
        const { error } = await sb.from('profiles').update({ convert_emp_no: null, convert_meritz_no: null }).eq('id', me.id);
        if (error) return toast(error.message); Object.assign(S.me, { convert_emp_no: null, convert_meritz_no: null }); convCard(el); };
      return;
    }
    el.innerHTML = `<div class="card"><h2>위촉되어 사번이 나왔나요?</h2>
      <div class="muted">사번을 넣고 신청하면 ${esc(team)} SM이 확인하고 FC로 바꿔 줘요. 그때부터 FC 화면(오늘·고객·업무·실적)이 열리고, 로그인 아이디가 휴대폰 번호에서 사번으로 바뀌어요.</div>
      <label>사번 *</label><input id="trEmp" inputmode="numeric" autocomplete="off" placeholder="예: 26120001" />
      <label>메리츠 사번 <span class="sub">— 있으면</span></label><input id="trMz" inputmode="numeric" autocomplete="off" placeholder="숫자 9자리" /><div class="sub" id="trMzHint" style="margin-top:4px"></div>
      <button class="btn block" id="trConvGo" style="margin-top:10px">FC 전환 신청</button></div>`;
    mzHint($('trMz'), $('trMzHint'));
    $('trConvGo').onclick = async () => {
      const e = $('trEmp').value.trim(), mz = $('trMz').value.replace(/\s/g, '');
      if (!/^[0-9A-Za-z-]{4,20}$/.test(e)) return toast('사번은 숫자·영문 4~20자로 넣어 주세요');
      if (mz && !/^[0-9A-Za-z-]{4,20}$/.test(mz)) return toast('메리츠 사번은 숫자·영문 4~20자로 넣어 주세요');
      if (!confirm(`사번 ${e}(으)로 FC 전환을 신청할까요?\n승인되면 다음부터 이 사번으로 로그인해요.`)) return;
      $('trConvGo').disabled = true;
      const { data, error } = await sb.from('profiles').update({ convert_emp_no: e, convert_meritz_no: mz || null }).eq('id', S.me.id).select().single();
      $('trConvGo').disabled = false;
      if (error) return toast(error.message);
      Object.assign(S.me, data || { convert_emp_no: e, convert_meritz_no: mz || null });
      if (window.PF_DEMO) S.me.convert_emp_no = e.replace(/[^0-9A-Za-z]/g, '').toLowerCase();
      toast('신청했어요. SM이 승인하면 알려 드려요'); convCard(el);
    };
  }


  /* ---------- SM: 우리 팀 교육생 (현황 · 교육 일정 · 4주 일정 고치기) ---------- */
  async function hub(){
    const h = $('hub'); if (!h) return;
    const views = [['list', '현황'], ['cal', '교육 일정'], ['plan', '4주 일정']];
    S.trHub = S.trHub || 'list';
    h.innerHTML = `<div class="card" style="padding:10px 12px"><div class="seg seg-pill" style="margin:0">${views.map(([k, l]) => `<button data-th="${k}" class="${S.trHub === k ? 'on' : ''}">${l}</button>`).join('')}</div></div><div id="trHubIn"></div>`;
    h.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { S.trHub = b.dataset.th; hub(); });
    const box = $('trHubIn');
    if (S.trHub === 'cal') return cal(box);
    if (S.trHub === 'plan') return planEdit(box);
    return hubList(box);
  }
  async function hubList(box){
    box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
    const all = S.me.is_owner || S.me.grade === 'BM';
    let q = sb.from('profiles').select('*').eq('active', true).eq('grade', '교육생').order('name'); if (!all) q = q.eq('team_id', S.me.team_id);
    const { data: ppl, error } = await q; if (error) return (box.innerHTML = `<div class="card err">${esc(error.message)}</div>`);
    let pq = sb.from('profiles').select('id').eq('active', false).is('left_at', null).is('approved_at', null).eq('requested_grade', '교육생'); if (!all) pq = pq.eq('team_id', S.me.team_id);
    const { data: pend } = await pq;
    const L = await Promise.all((ppl || []).map(async p => { const st = await load(p); return { p, st, s: stats(p, st) }; }));
    const teamName = (id) => S.teams.find(t => t.id === id)?.name || '-';
    box.innerHTML = `<div class="card"><div class="card-h"><h2>교육생</h2><span class="sub">${L.length}명</span></div>
        <div class="muted" style="font-size:13px">교육생은 앱에서 '오늘 할 일'과 '교육 일정'만 봐요. 사람마다 할 일을 더하거나, 폰으로 알림을 보낼 수 있어요. 팀 전체 일정은 '4주 일정 고치기'에서 바꿔요.</div>
        ${(pend || []).length ? `<button class="btn small" id="trPend" style="margin-top:10px">교육생 가입 승인 대기 ${pend.length}명 보기</button>` : ''}</div>
      ${L.length ? L.map(({ p, st, s }) => { const tdn = s.today.filter(x => x.done).length, pct = Math.round(s.done / Math.max(1, s.due) * 100), over = s.n > DAYS;
        const dayOpts = Array.from({ length: Math.max(0, DAYS - Math.min(s.n, DAYS) + 1) }, (_, i) => Math.min(s.n, DAYS) + i).map((n, i) => `<option value="${n}">${i === 0 ? '오늘' : i === 1 ? '다음 교육일' : n + '일째'} · ${mdw(dateOf(p, n))}</option>`).join('');
        return `<div class="card" data-trp="${p.id}"><div class="row-b"><div><b>${esc(p.name)}</b> <span class="tag t-sub">교육생</span>${all ? ` <span class="sub">${esc(teamName(p.team_id))}</span>` : ''}</div>
            <span class="sub">${over ? '4주 끝' : `${weekOf(s.n)}주차 ${s.n}일째`}</span></div>
          <div class="kpi" style="margin-top:8px"><div><b>${over ? '-' : `${tdn}/${s.today.length}`}</b><span>오늘</span></div><div><b>${pct}%</b><span>지금까지</span></div><div><b>${s.missed.length}</b><span>밀린 할 일</span></div></div>
          ${p.convert_emp_no ? `<div class="tr-conv"><div><b>FC 전환 신청</b> · 사번 ${esc(p.convert_emp_no)}${p.convert_meritz_no ? ` · 메리츠 ${esc(p.convert_meritz_no)}` : ''}</div>
            <div class="sub">승인하면 직급 FC, 위촉일 오늘, 신입 트랙 시작. 로그인 아이디가 사번으로 바뀌어요(비밀번호 그대로).</div>
            <div class="row" style="margin-top:8px"><button class="btn small" data-trc="ok">전환 승인</button><button class="btn small ghost" data-trc="no">반려</button></div></div>` : ''}
          <div class="row" style="margin-top:10px;gap:8px"><button class="btn small" data-trmsg="1">알림 보내기</button><button class="btn small ghost" data-tropen="1">할 일 보기 · 정하기</button></div>
          <div class="tr-msgbox" hidden><label>교육생 폰으로 보낼 말</label><textarea data-trm="body" rows="2" maxlength="300" placeholder="예: 오늘 3시에 롤플레이 해요. 화법 3번 읽어 오세요"></textarea>
            <button class="btn small" data-trm="go" style="margin-top:6px">보내기</button></div>
          <div class="tr-more" hidden>
            ${over ? '' : `<div class="sub" style="margin-top:10px">오늘 (${mdw(dateOf(p, s.n))})</div>${s.today.map(x => taskRow(x, { ro: true, del: true })).join('')}`}
            ${st.extra.filter(x => Number(x.day) > s.n).length ? `<div class="sub" style="margin-top:10px">앞으로 얹어 둔 할 일</div>${st.extra.filter(x => Number(x.day) > s.n).map(x => taskRow({ k: '', xid: x.id, t: x.t, min: x.min, how: x.how, by: x.by_name }, { ro: true, del: true, day: x.day })).join('')}` : ''}
            ${dayOpts ? `<div class="grid2" style="margin-top:10px"><div><label>할 일</label><input data-tra="t" maxlength="80" placeholder="예: 암보험 약관 3장 읽기" /></div>
              <div><label>언제</label><select data-tra="day">${dayOpts}</select></div></div>
              <div class="grid2"><div><label>몇 분</label><input data-tra="min" inputmode="numeric" placeholder="30" /></div><div><label>어떻게 <span class="sub">— 선택</span></label><input data-tra="how" maxlength="120" /></div></div>
              <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" data-tra="push" checked style="width:auto" /> 교육생 폰으로 알림도 보내기</label>
              <button class="btn small" data-tra="go" style="margin-top:8px">할 일 더하기</button>` : ''}</div></div>`; }).join('')
        : '<div class="card"><div class="empty">지금 교육 중인 교육생이 없어요.<br><span class="sub">교육생이 휴대폰 번호로 가입하면 팀원 › 승인 대기에 떠요.</span></div></div>'}`;
    const card = (b) => b.closest('[data-trp]'), rec = (b) => L.find(x => x.p.id === card(b).dataset.trp);
    if ($('trPend')) $('trPend').onclick = () => { S.hubSec = 'people'; S.manageFilter = 'pending'; viewHub(); };
    const sendMsg = async (id, body) => { const { error } = await sb.from('trainee_msgs').insert({ member_id: id, from_id: S.me.id, body }); return error; };
    box.querySelectorAll('[data-trmsg]').forEach(b => b.onclick = () => { const x = card(b).querySelector('.tr-msgbox'); x.hidden = !x.hidden; if (!x.hidden) x.querySelector('textarea').focus(); });
    box.querySelectorAll('[data-tropen]').forEach(b => b.onclick = () => { const x = card(b).querySelector('.tr-more'); x.hidden = !x.hidden; });
    box.querySelectorAll('[data-trm="go"]').forEach(b => b.onclick = async () => {
      const t = card(b).querySelector('[data-trm="body"]').value.trim(); if (!t) return toast('보낼 말을 적어 주세요');
      b.disabled = true; const err = await sendMsg(rec(b).p.id, t); b.disabled = false;
      if (err) return toast('보내기 실패: ' + err.message); toast(`${rec(b).p.name}님 폰으로 보냈어요`); card(b).querySelector('.tr-msgbox').hidden = true; card(b).querySelector('textarea').value = '';
    });
    box.querySelectorAll('[data-trc]').forEach(b => b.onclick = async () => {
      const p = rec(b).p, ok = b.dataset.trc === 'ok';
      if (!confirm(ok ? `${p.name}님을 사번 ${p.convert_emp_no}(으)로 FC 전환할까요?` : `${p.name}님 FC 전환 신청을 반려할까요? 본인이 사번을 다시 넣을 수 있어요.`)) return;
      const { error } = await sb.rpc('trainee_convert', { p_member: p.id, p_ok: ok });
      if (error) return toast('실패: ' + error.message);
      if (window.PF_DEMO){ const x = (await sb.from('profiles').select('*').eq('id', p.id).maybeSingle()).data; if (x) Object.assign(x, ok ? { grade: 'FC', emp_no: x.convert_emp_no, appointed_at: iso(new Date()), rookie: true } : {}, { convert_emp_no: null, convert_meritz_no: null }); }
      toast(ok ? `${p.name}님을 FC로 바꿨어요. 신입 트랙이 시작돼요` : '반려했어요'); S.people = null; hubList(box);
    });
    const saveExtra = async (r, items) => sb.from('member_settings').upsert({ member_id: r.p.id, key: EXTRA, value: { items } });
    box.querySelectorAll('[data-trdel]').forEach(b => b.onclick = async () => {
      const r = rec(b); if (!confirm('이 할 일을 뺄까요?')) return;
      const { error } = await saveExtra(r, r.st.extra.filter(x => x.id !== b.dataset.trdel)); if (error) return toast(error.message); toast('뺐어요'); hubList(box);
    });
    box.querySelectorAll('[data-tra="go"]').forEach(b => b.onclick = async () => {
      const c = card(b), r = rec(b), g = (k) => c.querySelector(`[data-tra="${k}"]`);
      const t = g('t').value.trim(), day = Number(g('day').value), min = Number(g('min').value) || null, how = g('how').value.trim();
      if (!t) return toast('할 일을 적어 주세요');
      const { error } = await saveExtra(r, r.st.extra.concat([{ id: Date.now().toString(36), day, t, min, how, by_name: S.me.name, at: iso(new Date()) }]));
      if (error) return toast('저장 실패: ' + error.message);
      if (g('push').checked){ const when = day === r.s.n ? '오늘' : mdw(dateOf(r.p, day)); const e2 = await sendMsg(r.p.id, `${when} 할 일이 추가됐어요: ${t}`); if (e2) toast('알림 실패: ' + e2.message); }
      toast('더했어요'); hubList(box);
    });
  }

  /* ---------- SM: 팀 4주 일정 고치기 (지점 기본 일정에서 날짜별로) ---------- */
  async function planEdit(box){
    const all = S.me.is_owner || S.me.grade === 'BM';
    S.trPlanTeam = S.trPlanTeam || S.me.team_id || S.teams[0]?.id; if (!all) S.trPlanTeam = S.me.team_id;
    S.trTP = {}; const plan = await teamPlan(S.trPlanTeam);
    S.trPlanDay = S.trPlanDay || 1; const n = S.trPlanDay;
    const items = dayItems(n, plan).map(([t, min, how]) => ({ t, min, how }));
    box.innerHTML = `<div class="card"><div class="card-h"><h2>4주 일정 고치기</h2>${all ? `<select id="tpTeam" style="max-width:140px">${S.teams.map(t => `<option value="${t.id}" ${t.id === S.trPlanTeam ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>` : ''}</div>
        <div class="muted" style="font-size:13px">여기서 바꾼 날은 ${all ? '이 팀' : '우리 팀'} 교육생 모두에게 적용돼요. 바꾸지 않은 날은 지점 기본 일정이 나가요.</div>
        <div class="tr-days">${Array.from({ length: DAYS }, (_, i) => i + 1).map(d => `<button data-tpd="${d}" class="${d === n ? 'on' : ''}${plan[d] ? ' mod' : ''}">${d}</button>`).join('')}</div>
        <div class="sub">${weekOf(n)}주차 · ${W[weekOf(n) - 1]} · ${plan[n] ? '<b style="color:var(--warn)">팀에서 고친 날</b>' : '지점 기본'}</div></div>
      <div class="card"><div class="card-h"><h2>${n}일째 할 일</h2><span class="sub">${items.length}개</span></div>
        <div id="tpRows">${items.map((x, i) => tpRow(x, i)).join('')}</div>
        <button class="btn small ghost" id="tpAdd" style="margin-top:8px">할 일 추가</button>
        <button class="btn block" id="tpSave" style="margin-top:12px">${n}일째 저장</button>
        ${plan[n] ? '<button class="btn ghost block" id="tpReset" style="margin-top:8px">지점 기본으로 되돌리기</button>' : ''}</div>`;
    if ($('tpTeam')) $('tpTeam').onchange = (e) => { S.trPlanTeam = e.target.value; planEdit(box); };
    box.querySelectorAll('[data-tpd]').forEach(b => b.onclick = () => { S.trPlanDay = Number(b.dataset.tpd); planEdit(box); });
    const bindDel = () => box.querySelectorAll('[data-tpx]').forEach(b => b.onclick = () => b.closest('.tp-row').remove());
    bindDel();
    $('tpAdd').onclick = () => { $('tpRows').insertAdjacentHTML('beforeend', tpRow({ t: '', min: '', how: '' }, $('tpRows').children.length)); bindDel(); };
    $('tpSave').onclick = async () => {
      const rows = [...box.querySelectorAll('.tp-row')].map(r => ({ t: r.querySelector('[data-tp="t"]').value.trim(), min: Number(r.querySelector('[data-tp="min"]').value) || null, how: r.querySelector('[data-tp="how"]').value.trim() })).filter(x => x.t);
      if (!rows.length) return toast('할 일을 하나 이상 넣어 주세요');
      const { error } = await sb.from('trainee_plan_days').upsert({ team_id: S.trPlanTeam, day: n, items: rows, updated_by: S.me.id, updated_at: new Date().toISOString() });
      if (error) return toast('저장 실패: ' + error.message); toast(`${n}일째 일정을 저장했어요`); planEdit(box);
    };
    if ($('tpReset')) $('tpReset').onclick = async () => { if (!confirm(`${n}일째를 지점 기본 일정으로 되돌릴까요?`)) return;
      const { error } = await sb.from('trainee_plan_days').delete().eq('team_id', S.trPlanTeam).eq('day', n); if (error) return toast(error.message); toast('되돌렸어요'); planEdit(box); };
  }
  const tpRow = (x, i) => `<div class="tp-row"><div class="row-b"><b class="sub">${i + 1}</b><button class="btn small ghost" data-tpx="1">빼기</button></div>
    <input data-tp="t" maxlength="80" value="${esc(x.t || '')}" placeholder="할 일" />
    <div class="grid2" style="margin-top:6px"><input data-tp="min" inputmode="numeric" value="${x.min || ''}" placeholder="몇 분" /><input data-tp="how" maxlength="120" value="${esc(x.how || '')}" placeholder="어떻게 (선택)" /></div></div>`;

  /* 교육생 탭: 오늘 할 일 · 교육 일정 (내 정보는 위쪽 버튼) */
  const tabs = () => [['tr', ic('check', 22), '오늘 할 일'], ['trcal', ic('cal', 22), '교육 일정']];
  return { view, cal, hub, tabs, convCard, PLAN, DAYS, dayNo, canEdu };
})();
const isTrainee = () => !!(S.me && S.me.active && S.me.grade === '교육생');
