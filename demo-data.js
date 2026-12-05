// 체험 모드 (?demo=1 · ?demo=sm) — 실제 서버에 접속하지 않고, 가짜 데이터로 앱 전체를 써 볼 수 있게 하는 가짜 Supabase
// 여기 있는 이름·전화·계약은 모두 지어낸 것. 고친 내용은 이 화면에서만 바뀌고 새로고침하면 처음으로 돌아가요.
(function () {
  const MODE_SM = /[?&]demo=sm/.test(location.search), MODE_SEC = /[?&]demo=sec/.test(location.search), MODE_OPS = /[?&]demo=ops/.test(location.search), MODE_TR = /[?&]demo=tr/.test(location.search);
  const ME = 'demo-me', T1 = 'demo-t1', T2 = 'demo-t2';
  const pad = (n) => String(n).padStart(2, '0');
  const ds = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ds(d); };
  const yearsAgo = (y, plusDays) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); d.setDate(d.getDate() + (plusDays || 0)); return ds(d); };
  const nowIso = () => new Date().toISOString();
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let idn = 0; const nid = (p) => `${p}-${++idn}`;

  const SUR = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
  const GIV = ['민준', '서연', '도윤', '지우', '하준', '서윤', '은우', '하윤', '지호', '수아', '예준', '지민', '현우', '채원', '준서', '다은', '건우', '소율', '우진', '예린', '영숙', '정희', '상철', '미경', '종훈', '은정', '태호', '순자', '경호', '혜진'];
  const names = []; while (names.length < 48){ const n = pick(SUR) + pick(GIV); if (!names.includes(n)) names.push(n); }

  const me = { id: ME, name: MODE_SM ? '김체험' : '이체험', grade: MODE_SM ? 'SM' : 'FC', team_id: T1, active: true, is_owner: false, can_sync: false,
    emp_no: '00000000', can_edu: MODE_SM, meritz_no: '412345678', phone: '01000000000', car_link: 'https://azm.kr/DEMO', appointed_at: day(-40), rookie: !MODE_SM, approved_at: day(-40), created_at: day(-40) };
  const mates = [['김하늘', 'FC'], ['이바다', 'FC'], ['박구름', 'FC'], ['최별', 'ASM'], ['정나무', 'FC']].map(([n, g], i) => ({ id: 'demo-m' + i, name: n, grade: g, team_id: i < 3 ? T1 : T2, active: true, appointed_at: day(-400 - i * 90), created_at: day(-400) }));
  mates[0].appointed_at = day(-25); mates[0].rookie = true;   // SM 화면에서 신입 트랙 보이게
  if (MODE_SEC) mates.push({ id: 'demo-ops', name: '이총무', grade: '스태프', can_sync: true, team_id: null, active: true, created_at: day(-900) });
  if (MODE_SEC){ Object.assign(me, { name: '권비서', grade: '스태프', is_secretary: true, team_id: null, rookie: false }); mates.unshift({ id: 'demo-sm', name: '김체험', grade: 'SM', team_id: T1, active: true, created_at: day(-900) }, { id: 'demo-sm2', name: '조성재', grade: 'SM', team_id: T2, active: true, created_at: day(-900) }); }
  else if (MODE_OPS){ Object.assign(me, { name: '이총무', grade: '스태프', can_sync: true, staff_line: '생명', team_id: null, rookie: false }); mates.unshift({ id: 'demo-sm', name: '김체험', grade: 'SM', team_id: T1, active: true, created_at: day(-900) }, { id: 'demo-sm2', name: '조성재', grade: 'SM', team_id: T2, active: true, created_at: day(-900) }); }
  else if (!MODE_SM) mates.unshift({ id: 'demo-sm', name: '김체험', grade: 'SM', team_id: T1, active: true, created_at: day(-900) });
  const wkAgo = (n) => { const d = new Date(); let k = 0; while (k < n){ d.setDate(d.getDate() - 1); if (d.getDay() && d.getDay() !== 6) k++; } return ds(d); };
  if (MODE_TR) Object.assign(me, { name: '정교육', grade: '교육생', requested_grade: '교육생', emp_no: '01000000000', meritz_no: null, car_link: null, appointed_at: null, rookie: false, approved_at: wkAgo(7), created_at: wkAgo(8) });
  if (MODE_SM){   // SM 화면: 우리 팀 교육생 2명 (한 명은 FC 전환 신청)
    mates.push({ id: 'demo-tr1', name: '한교육', grade: '교육생', requested_grade: '교육생', team_id: T1, active: true, emp_no: '01000001111', approved_at: wkAgo(11), created_at: wkAgo(12) });
    mates.push({ id: 'demo-tr2', name: '오교육', grade: '교육생', requested_grade: '교육생', team_id: T1, active: true, emp_no: '01000002222', approved_at: wkAgo(19), created_at: wkAgo(20), convert_emp_no: '26120001', convert_meritz_no: '412300001', convert_at: nowIso() });
  }

  mates.forEach((m, i) => { if (m.name !== '이바다') m.phone = '0100000' + String(1000 + i * 111).slice(-4); });   // 가짜 번호 (전화 버튼 체험용)
  // ---- 계약 만들기
  const LIFE = [['라이나생명', '(무)라이나 치아보험', 300], ['동양생명', '(무)수호천사 간병인보험', 900], ['한화생명', '(무)한화 시그니처 종신보험', 1200], ['삼성생명', '(무)삼성 치매간병보험', 800], ['ABL생명', '(무)ABL 건강보험', 700]];
  const DMG = [['메리츠화재', '(무) 메리츠 실손의료비보험2107'], ['현대해상', '무배당 굿앤굿 어린이보험'], ['DB손해보험', '무배당 참좋은 운전자보험'], ['KB손해보험', 'KB 5.10.10 건강보험'], ['삼성화재', '무배당 삼성화재 가정종합보험']];
  const policies = [];
  const addPol = (o) => policies.push(Object.assign({ id: nid('p'), owner_id: ME, recruiter_id: ME, policy_no: String(1000000000 + Math.floor(rnd() * 8999999999)), status: '정상', unpaid_count: 0, paid_count: 6, insured_name: null, canp_source: 'az' }, o));
  for (let m = 13; m >= 0; m--){
    const cnt = m === 0 ? 3 : 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < cnt; i++){
      const d = new Date(); d.setMonth(d.getMonth() - m); d.setDate(1 + Math.floor(rnd() * (m === 0 ? Math.max(1, new Date().getDate() - 1) : 27)));
      const cd = ds(d), cust = pick(names);
      if (rnd() < 0.45){ const [ins, prod, rate] = pick(LIFE); const prem = pick([30000, 50000, 70000, 100000, 150000]);
        addPol({ insurer: ins, product: prod, kind: 'life', premium: prem, canp: prem * rate / 100, contract_date: cd, receipt_date: cd, contractor_name: cust, paid_count: Math.max(1, m) });
      } else { const [ins, prod] = pick(DMG); const prem = pick([20000, 35000, 50000, 80000, 120000]);
        addPol({ insurer: ins, product: prod, kind: 'damage', premium: prem, canp: prem, contract_date: cd, receipt_date: cd, contractor_name: cust, paid_count: Math.max(1, m) }); }
    }
  }
  // 미납·실효
  policies.slice(5, 7).forEach(p => { p.unpaid_count = 1; });
  policies[8].unpaid_count = 2; policies[10].status = '실효';
  // 오래된 계약 · 실손 4세대(이번 달 재가입) · 자동차 갱신
  ['홍길순', '유재석', '나영희'].forEach((c, i) => addPol({ insurer: '현대해상', product: '무배당 하이라이프 종합보험', kind: 'damage', premium: 60000, canp: 60000, contract_date: yearsAgo(6 + i, -30), receipt_date: yearsAgo(6 + i, -30), contractor_name: c, paid_count: 80 }));
  [[5, 5], [5, 12], [5, -40], [5, 60]].forEach(([y, dd], i) => addPol({ insurer: pick(['메리츠화재', 'DB손해보험', '현대해상']), product: '무배당 실손의료비보장보험(갱신형)', kind: 'damage', premium: 25000, canp: 25000,
    contract_date: yearsAgo(y, dd), receipt_date: yearsAgo(y, dd), contractor_name: names[30 + i], insured_name: names[30 + i], paid_count: 58 }));
  [[1, 9], [1, 25], [2, 40]].forEach(([y, dd], i) => addPol({ insurer: 'DB손해보험', product: '프로미카 개인용 자동차보험', kind: 'auto', premium: 750000, canp: 0, contract_date: yearsAgo(y, dd), receipt_date: yearsAgo(y, dd), contractor_name: names[36 + i], paid_count: 1 }));

  const leads = [
    ['한지민', '소개', 'appt', -1, 2, '자녀 보험 + 실손 점검 원함'], ['오세훈', '지인', 'talked', 0, null, '퇴근 후 통화 선호'], ['배수지', '실손', 'new', 0, null, '4세대 실손 재가입 → 5세대'],
    ['남궁민', '개척', 'called', 0, null, '부재 2회'], ['송중기', '기존고객', 'consult', 3, null, '간병인보험 비교 설계 전달함'], ['전도연', '소개', 'won', null, null, '종신보험 체결'],
    ['조인성', '정보전달', 'talked', 1, null, '치매·재가 안내 문자에 답장'], ['김태리', '자동차', 'new', 0, null, '자동차보험 갱신 D-9'], ['이정재', 'DB', 'lost', null, null, '당분간 여유 없음'],
    ['신민아', '지인', 'appt', 2, 2, '카페 미팅 · 부모님 간병보험'],
  ].map(([n, src, st, nx, ap, memo], i) => ({ id: 'demo-l' + i, member_id: ME, name: n, phone: '0100000' + pad(10 + i) + '00', source: src, stage: st, grade: pick(['A', 'B', 'C']),
    next_at: nx === null ? null : day(nx), appt_at: ap ? new Date(Date.now() + ap * 864e5 + 3 * 36e5).toISOString() : null, memo, ref: null, calls: st === 'new' ? 0 : 1 + (i % 3),
    last_at: st === 'new' ? null : new Date(Date.now() - (i + 1) * 864e5).toISOString(), created_at: day(-20 + i), updated_at: day(-i) }));
  (function () {   // 보험나이·생일 알림 · 오래 연락 안 한 가망고객 체험용 (2026-12-05)
    const t = new Date(); leads[0].birthday = ds(new Date(t.getFullYear() - 41, t.getMonth() - 6, t.getDate() + 12)); leads[1].birthday = ds(new Date(t.getFullYear() - 35, t.getMonth(), t.getDate() + 3));
    leads.push({ id: 'demo-l90', member_id: ME, name: '윤가람', phone: '01000009900', source: '지인', stage: 'talked', grade: 'C', next_at: null, appt_at: null, memo: '연말에 다시 연락 달라고 함', ref: null, calls: 2, last_at: new Date(Date.now() - 38 * 864e5).toISOString(), created_at: day(-60), updated_at: day(-38) });
  })();
  const lead_logs = []; leads.forEach(l => { if (l.stage === 'new') return; const ks = ['call', 'talk', 'appt', 'consult', 'won'].slice(0, { called: 1, talked: 2, appt: 3, consult: 4, won: 5, lost: 2 }[l.stage]);
    ks.forEach((k, j) => lead_logs.push({ id: nid('ll'), lead_id: l.id, member_id: ME, kind: k, note: null, at: new Date(Date.now() - (5 - j) * 864e5).toISOString() })); });

  if (MODE_SEC || MODE_OPS){ const fcs = mates.filter(x => !['SM', '스태프'].includes(x.grade)); policies.forEach((p, i) => { p.owner_id = p.recruiter_id = fcs[i % fcs.length].id; }); }
  const today = day(0);
  const at = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const OPS = (MODE_SM || MODE_SEC) ? {} : (() => { const fc = mates.filter(x => x.grade !== 'SM');
    return {
      staff_requests: [
        { id: 'demo-r1', kind: 'collect', category: '생명시험', line: '생명', title: '12월 생명시험 취합 (5~6차)', body: '응시비 입금과 개인정보·동의서는 마감 시간 안에 지점비서에게 제출해 주세요.\n명단이 확정되면 취소·환불이 어렵습니다.', choices: ['5차 12/11(금)', '6차 12/14(월)'], deadline: at(4, 10), audience: 'all', closed_at: null, created_at: at(-1, 10) },
        { id: 'demo-r2', kind: 'collect', category: '생명위촉', line: '생명', title: '12월 3차 생명위촉 취합', body: '구비서류 제출 마감: 12/4(금) 오후3시\n모바일위촉 작성 + 위촉서류 제출 마감: 12/7(월) 오후3시', choices: [], deadline: at(3, 15), audience: 'all', closed_at: null, created_at: at(-9, 15) },
        { id: 'demo-r3', kind: 'check', category: '이행보증 전자동의', line: '손해', title: '12월 이행보증보험 전자동의', body: '오늘 오후 5시까지 동의 완료 바랍니다.', choices: [], deadline: at(0, 17), audience: 'all', closed_at: null, created_at: at(-3, 11) },
        { id: 'demo-r4', kind: 'check', category: '비교설명확인서', line: '생명', title: '11월 모집계약 비교설명확인서 미등록', body: '12/11(금)까지 등록 완료 바랍니다.', choices: [], deadline: at(7, 18), audience: 'all', closed_at: null, created_at: at(-3, 10) },
      ],
      staff_request_items: [
        { request_id: 'demo-r1', member_id: fc[0].id, status: 'applied', choice: '5차 12/11(금)' }, { request_id: 'demo-r1', member_id: fc[2].id, status: 'applied', choice: '6차 12/14(월)' }, { request_id: 'demo-r1', member_id: fc[3].id, status: 'applied', choice: '5차 12/11(금)' },
        { request_id: 'demo-r2', member_id: fc[1].id, status: 'applied', choice: null },
        { request_id: 'demo-r3', member_id: fc[0].id, status: 'done', note: null }, { request_id: 'demo-r3', member_id: fc[1].id, status: 'todo', note: null }, { request_id: 'demo-r3', member_id: fc[4] ? fc[4].id : fc[2].id, status: 'todo', note: null },
        { request_id: 'demo-r4', member_id: fc[0].id, status: 'todo', note: '3건' }, { request_id: 'demo-r4', member_id: fc[2].id, status: 'todo', note: '1건' }, { request_id: 'demo-r4', member_id: fc[3].id, status: 'done', note: '2건' },
        ...(MODE_OPS ? [] : [{ request_id: 'demo-r4', member_id: ME, status: 'todo', note: '2건' }]),
      ],
      insurer_docs: [
        { id: 'demo-d1', insurer: '흥국생명', kind: '인수기준', title: '26년 1월 1차 인수기준', body: '치매보험 가입 한도 축소, 60세 이상 심사 강화', valid_from: day(5), created_at: at(-1, 9) },
        { id: 'demo-d2', insurer: 'ABL생명', kind: '청약서', title: '청약서 개정에 따른 청약 제한 안내', body: '구 청약서는 12/15까지만 접수', valid_from: day(11), created_at: at(-2, 9) },
        { id: 'demo-d3', insurer: '미래에셋생명', kind: '공지', title: '해피콜·심사 마감 일정', body: '12월 청약 해피콜 마감 12/27 18시', valid_from: null, created_at: at(-4, 9) },
        { id: 'demo-d4', insurer: '삼성생명', kind: '금리표', title: '12월 공시이율·금리표', body: '', valid_from: day(-3), created_at: at(-5, 9) },
      ],
      notices: [{ id: 'demo-n1', kind: 'notice', title: '총무 연차 공지', body: '이총무 총무 12/8(월) 연차입니다.', audience: 'all', author_id: ME, pushed_at: at(-2, 9), created_at: at(-2, 9), need_ack: true }],
      notice_acks: fc.slice(0, 2).map((p, i) => ({ notice_id: 'demo-n1', member_id: p.id, acked_at: at(-2, 10 + i) })),
      happycalls: [0, 1, 2].map(i => ({ id: 'demo-h' + i, insurer: '미래에셋생명', policy_no: '20261100' + i, member_id: fc[i].id, contractor: ['홍길동', '김영희', '박철수'][i], c_result: i ? '모니터링미시도' : '보완요청', i_result: '정상', product: '(무)변액종신', deadline: at(2, 18), status: 'open', contract_date: day(-12) })),
    }; })();
  const DB = {
    teams: [{ id: T1, name: '체험1팀' }, { id: T2, name: '체험2팀' }],
    profiles: [me, ...mates, ...(MODE_SM ? [{ id: 'demo-pend', name: '정신입', grade: 'FC', requested_grade: 'FC', team_id: T1, active: false, left_at: null, phone: '01000000000', created_at: day(0) }, { id: 'demo-pend2', name: '윤교육', grade: 'FC', requested_grade: '교육생', team_id: T1, active: false, left_at: null, approved_at: null, emp_no: '01000003333', phone: '010-0000-3333', created_at: day(0) }] : [])],
    feedback: [],
    policies, leads, lead_logs,
    daily_plans: [{ member_id: ME, day: today, ta_goal: 20, ta_done: 7, tasks: [{ t: '한지민님 상담 자료 준비', d: true }, { t: '미납 고객 2명 연락', d: false }, { t: '토요일 청구 안내 보내기', d: false }], closed_at: null }],
    daily_notes: [{ member_id: ME, day: today, kind: 'fc_morning', title: '오늘의 영업방향', body: '', sent_at: nowIso(),
      data: { directions: [{ k: 'leads', text: '오늘 연락할 가망고객 4명 · 오늘 약속 0건' }, { k: 'silson', text: '이번 달 실손 5세대 전환 고객 2명 — 보장 점검 안내' }, { k: 'unpaid', text: '미납 3건 — 실효 전에 연락' }, { k: 'w3', text: '이번 주 2건 더 하면 3W 시작' }] } }],
    daily_briefs: [0, 1, 2, 3].map(i => ({ day: day(-i), items: [
      { topic: '실손', title: '[예시] 4세대 실손 재가입 고객, 5세대 전환 안내 늘어', link: 'https://www.fsc.go.kr', source: '체험용 예시' },
      { topic: '금리', title: '[예시] 기준금리 동결… 저축성보험 금리 흐름은', link: 'https://www.bok.or.kr', source: '체험용 예시' },
      { topic: '간병', title: '[예시] 간병비 부담 커지며 간병인보험 관심 증가', link: 'https://www.fss.or.kr', source: '체험용 예시' }].slice(0, 3 - (i % 2)), summary: null })),
    happycalls: [{ id: 'demo-h1', member_id: ME, insurer: '미래에셋생명', policy_no: policies[policies.length - 12].policy_no, contractor: policies[policies.length - 12].contractor_name, status: 'open', deadline: new Date(Date.now() + 5 * 864e5).toISOString(), c_result: '모니터링미시도', i_result: '모니터링미시도', memo: null }],
    cmp_todo: (() => { const yr = String(new Date().getFullYear()); const recent = policies.filter(p => (p.contract_date || '').startsWith(yr) && p.status === '정상').slice(-4);
      const mk = (p, i, o) => Object.assign({ id: 'demo-c' + i, policy_no: p.policy_no, insurer: p.insurer, product: p.product, contract_date: p.contract_date, contractor: p.contractor_name, insured: p.insured_name || p.contractor_name,
        ez_status: '정상', docs: '비교설명', fc_name: me.name, member_id: ME, state: 'open', first_seen: nowIso(), last_seen: nowIso() }, o);
      const out = recent.map((p, i) => mk(p, i, i === 0 ? { state: 'sent', sent_at: new Date(Date.now() - 3 * 36e5).toISOString() } : {}));
      if (MODE_SM && recent[0]){ out.push(mk(recent[0], 8, { policy_no: '9' + recent[0].policy_no.slice(1), contractor: '윤가람', insured: '윤가람', product: '무배당 참좋은 운전자보험', fc_name: '김하늘', member_id: 'demo-m0' }));
        out.push(mk(recent[0], 9, { policy_no: '8' + recent[0].policy_no.slice(1), contractor: '서다온', insured: '서다온', product: 'KB 5.10.10 건강보험', fc_name: '홍길순', member_id: null })); }
      return out; })(),
    edu_events: (() => {   // 교육 일정 (가짜) — 이번 달 첫 월요일부터
      const d0 = new Date(); d0.setDate(1); while (d0.getDay() !== 1) d0.setDate(d0.getDate() + 1);
      const at = (o) => { const d = new Date(d0); d.setDate(d.getDate() + o); return ds(d); };
      const P = { '본부': '타임스퀘어 오피스A동 13층 신의지점', '지점': '세미콜론 N타워 13층 파워지점', '연수원': 'ABL연수원 · 경기 용인시 처인구', '실습': null };
      const L = [[0, '10시', '지점OT', '지점'], [0, '13시', '본부OT', '본부'], [0, '15시', '3대자산', '본부'], [1, '8시', '생손차이', '지점'], [1, '13시', '생손', '본부'], [1, '15시', '전산', '본부'],
        [2, '8시', '전산/갱비', '지점'], [2, '13시', '콜센터', '본부'], [2, '15시', '바인더', '본부'], [3, '13시', '의료수가', '본부'], [3, '15시', '프로세스', '본부'], [4, '8시', '저축&소알', '지점'], [4, '13시', '디비교육', '본부'], [4, '15시', '복지몰', '본부'],
        [5, '10시', '알릴의무', '지점'], [7, '9시', '저축5가지', '지점'], [7, '13시', '탭교육', '본부'], [7, '15시', '저축총정리', '본부'], [8, '15시', '영업총정리', '본부'], [10, '8시', '바인더', '지점'], [11, '8시', '증권분석', '지점'], [15, '8시', '영업기초', '지점'], [22, '8시', '콜센터', '지점']];
      return L.map(([o, t, n, k], i) => ({ id: 'demo-ev' + i, day_from: at(o), day_to: at(o), at_time: t, title: n, kind: k, place: P[k] }))
        .concat([{ id: 'demo-evA', day_from: at(16), day_to: at(18), at_time: null, title: '신입연수원', kind: '연수원', place: P['연수원'], memo: '2박 3일 · 세면도구 챙기기' }, { id: 'demo-evB', day_from: at(23), day_to: at(25), at_time: null, title: '현장실습', kind: '실습', place: null }]); })(),
    trainee_msgs: MODE_TR ? [{ id: 'demo-tm1', member_id: ME, from_id: 'demo-sm', body: '오늘 교육 끝나고 3시에 롤플레이 해요. 첫 만남 화법 3번 읽어 오세요', created_at: nowIso(), read_at: null }] : [],
    trainee_plan_days: [],
    counsel_docs: (() => {   // 공용 상담자료실 (가짜) — 썸네일은 그린 그림
      const svg = (c, h, lines) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/><rect width="600" height="210" fill="${c}"/><text x="40" y="95" font-size="30" fill="#fff" opacity=".85" font-family="sans-serif">파워지점 상담자료</text><text x="40" y="160" font-size="50" font-weight="700" fill="#fff" font-family="sans-serif">${h}</text>${lines.map((l, i) => `<rect x="40" y="${270 + i * 110}" width="520" height="84" rx="14" fill="#f3f5fa"/><text x="66" y="${322 + i * 110}" font-size="30" fill="#222" font-family="sans-serif">${l}</text>`).join('')}</svg>`);
      const L = [['암', '표적항암 치료비 한눈에', '#c0392b', ['표적항암 1년 평균 비용', '비급여 약제 예시', '암주요치료비 담보 비교', '상담 포인트 3가지'], '표적항암 치료비가 얼마나 드는지 보여 주는 한 장. 암주요치료비 담보 설명할 때 좋아요.', ['표적항암', '암주요치료비', '비급여'], 23, 'demo-m0'],
        ['실손·의료비', '5세대 실손 바뀌는 점', '#2f6bdb', ['자기부담 비율 변화', '비급여 보장 범위', '전환하면 좋은 고객', '전환 안 해도 되는 고객'], '5세대 실손에서 달라지는 자기부담과 비급여 보장을 표로 정리. 전환 고민하는 고객에게.', ['5세대 실손', '비급여', '전환'], 17, ME],
        ['간병·치매', '간병비 하루 15만원 시대', '#7c4dbd', ['간병인 하루 평균 비용', '요양병원 vs 간병인', '간병인 지원 담보', '가족 부담 사례'], '간병비가 얼마나 드는지와 간병인 지원 담보를 비교. 50~60대 부모님 상담에.', ['간병인', '간병비', '치매'], 12, 'demo-m1'],
        ['뇌·심장', '뇌혈관 vs 뇌졸중 보장 차이', '#0f8a6a', ['진단 범위 그림', '뇌출혈·뇌경색 비율', '예전 보험 점검 포인트'], '뇌출혈만 되는 예전 보험과 뇌혈관 전체 보장의 차이를 그림으로.', ['뇌혈관', '뇌졸중', '보장 점검'], 9, 'demo-sm'],
        ['연금·노후', '은퇴 후 의료비 그래프', '#b7791f', ['나이별 의료비', '65세 이후 의료비 비중', '노후 준비 순서'], '65세 이후에 평생 의료비 절반 가까이 쓴다는 그래프. 연금·건강보험 상담 시작용.', ['노후', '의료비', '연금'], 6, 'demo-m2'],
        ['어린이·태아', '태아보험 꼭 넣을 담보', '#d6457a', ['선천이상', '저체중·인큐베이터', '어린이 실손', '가입 시기'], '태아보험 상담할 때 꼭 확인할 담보 4가지 정리.', ['태아보험', '선천이상'], 4, 'demo-m3'],
        ['상담 화법', '첫 만남 거절 처리 5가지', '#334155', ['보험 많아요', '생각해 볼게요', '비싸요', '나중에요', '가족이 반대해요'], '자주 듣는 거절 5가지와 받아치는 한 줄 화법.', ['거절처리', '화법', '신입'], 15, 'demo-sm']];
      return L.map(([tp, t, c, lines, sm, tags, sh, by], i) => ({ id: 'demo-cd' + i, title: t, summary: sm, topic: tp, tags, storage_path: 'demo/' + i + '.jpg', mime: 'image/jpeg', file_name: t + '.jpg', size: 200000, uploaded_by: by, created_at: day(-i * 2), shares: sh, views: sh * 3, _demo: svg(c, t, lines) }))
        .concat([{ id: 'demo-cdp', title: '종신보험 상속 활용 안내', summary: '상속세 재원 마련에 종신보험을 쓰는 방법을 정리한 PDF. 자산가 고객 상담에.', topic: '상속·세금', tags: ['상속세', '종신'], storage_path: 'demo/p.pdf', mime: 'application/pdf', file_name: '종신보험_상속.pdf', size: 900000, uploaded_by: 'demo-m4', created_at: day(-15), shares: 3, views: 8 }]); })(),
    member_settings: [{ member_id: ME, key: 'daily_goal', value: { ta: 20 } }, ...(() => {   // 교육생 진행 (가짜)
      const done = (n, skip) => { const o = {}; for (let d = 1; d <= n; d++) for (let i = 0; i < 3; i++) if (!(skip || []).includes(`${d}:${i}`)) o[`${d}:${i}`] = ds(new Date()); return o; };
      if (MODE_TR) return [{ member_id: ME, key: 'trainee_done', value: Object.assign(done(7, ['5:2', '7:1']), { '8:0': ds(new Date()) }) },
        { member_id: ME, key: 'trainee_extra', value: { items: [{ id: 'x1', day: 8, t: '암보험 약관 3장 읽고 질문 2개 적어 오기', min: 30, by_name: '김체험' }] } }];
      if (MODE_SM) return [{ member_id: 'demo-tr1', key: 'trainee_done', value: Object.assign(done(11, ['9:1', '10:2', '11:0']), { '12:0': ds(new Date()) }) },
        { member_id: 'demo-tr2', key: 'trainee_done', value: done(19) }];
      return []; })()],
    branch_settings: [{ key: 'last_sync', value: nowIso() }],
    notices: [], incentives: [], ez_incentive_docs: [], award_events: [], rank_snapshots: [], week_calendar: [], canp_rates: [], insurer_claim_info: [], deliveries: [], car_sends: [], push_subs: [], recruits: [['최지원', '소개', 'meet', '학원 강사 · 30대', 3], ['문서진', '지인', 'seminar', '전직 은행원', 1], ['강하린', '채용공고', 'lead', '20대 · 영업 경험 없음', 0], ['임도현', 'SNS', 'offer', '자영업 정리 중', 2], ['백승우', '소개', 'appointed', '12월 위촉', null]]
      .filter((_, i) => MODE_SM || i < 2).map(([n, src, st, job, nx], i) => ({ id: 'demo-r' + i, owner_id: i === 0 && MODE_SM ? 'demo-m0' : ME, name: n, phone: null, source: src, stage: st, job, memo: null, next_at: nx === null ? null : day(nx),
        meet_at: st === 'meet' || st === 'seminar' ? new Date(Date.now() + (i + 2) * 864e5).toISOString() : null, last_at: new Date(Date.now() - i * 864e5).toISOString(), created_at: day(-10 - i), updated_at: day(-i) })),
    recruit_logs: [],
    sec_events: MODE_SEC ? [{ id: 'demo-se1', day: day(2), title: '신입 위촉식 준비', memo: '꽃다발·명함 주문', created_at: nowIso() }] : [],
    sec_done: [], sec_sends: [],
    // 비서에게 요청 · 보험사 로그인 보관 · 인증번호 (전부 가짜 값)
    sec_requests: [
      { id: 'demo-q1', member_id: 'demo-m0', kind: 'custreg', insurer: 'DB손해보험', customer: '김고객', consent: true, memo: '자녀 2명도 같이 등록 부탁드려요', status: MODE_SEC ? 'doing' : 'new', otp_asked_at: MODE_SEC ? new Date(Date.now() - 3 * 6e4).toISOString() : null, reply: null, handled_by: null, done_at: null, created_at: new Date(Date.now() - 25 * 6e4).toISOString(), updated_at: nowIso() },
      { id: 'demo-q2', member_id: MODE_SEC ? 'demo-m1' : ME, kind: 'proposal', insurer: '현대해상', customer: '이고객', consent: true, memo: '운전자보험 20년납, 벌금 2천', status: 'doing', otp_asked_at: MODE_SEC ? null : new Date(Date.now() - 6e4).toISOString(), reply: '오늘 오후에 보내드릴게요', handled_by: null, done_at: null, created_at: new Date(Date.now() - 3 * 36e5).toISOString(), updated_at: nowIso() },
      { id: 'demo-q3', member_id: 'demo-m3', kind: 'application', insurer: '메리츠화재', customer: '박고객', consent: true, memo: '태아보험 청약서 부탁해요', status: 'done', reply: '청약서 보냈어요', handled_by: null, done_at: nowIso(), created_at: day(-1), updated_at: nowIso() },
    ],
    sec_request_log: [
      { request_id: 'demo-q1', event: 'new', actor_name: '김하늘', at: new Date(Date.now() - 25 * 6e4).toISOString() },
      { request_id: 'demo-q1', event: 'doing', actor_name: '권비서', at: new Date(Date.now() - 4 * 6e4).toISOString() },
      { request_id: 'demo-q1', event: 'otp_ask', actor_name: '권비서', at: new Date(Date.now() - 3 * 6e4).toISOString() },
      { request_id: 'demo-q1', event: 'otp_sent', actor_name: '김하늘', at: new Date(Date.now() - 2 * 6e4).toISOString() },
      { request_id: 'demo-q2', event: 'new', actor_name: MODE_SEC ? '이바다' : '나', at: new Date(Date.now() - 3 * 36e5).toISOString() },
      { request_id: 'demo-q2', event: 'doing', actor_name: '권비서', note: '오늘 오후에 보내드릴게요', at: new Date(Date.now() - 2 * 36e5).toISOString() },
    ],
    sec_request_files: [   // 첨부 (054, 가짜 원본은 SECF.demoSeed가 만듦)
      { id: 'demo-f1', request_id: 'demo-q1', member_id: 'demo-m0', uploader_id: 'demo-m0', name: '고객등록_동의서_사진.jpg', mime: 'image/jpeg', size: 1843200, from_sec: false, path: 'demo-q1/f1', created_at: new Date(Date.now() - 25 * 6e4).toISOString() },
      { id: 'demo-f2', request_id: 'demo-q1', member_id: 'demo-m0', uploader_id: 'demo-m0', name: '기존_보험증권.pdf', mime: 'application/pdf', size: 412000, from_sec: false, path: 'demo-q1/f2', created_at: new Date(Date.now() - 25 * 6e4).toISOString() },
      { id: 'demo-f3', request_id: 'demo-q2', member_id: MODE_SEC ? 'demo-m1' : ME, uploader_id: MODE_SEC ? 'demo-m1' : ME, name: '설계조건_메모.hwp', mime: '', size: 52000, from_sec: false, path: 'demo-q2/f3', created_at: new Date(Date.now() - 3 * 36e5).toISOString() },
    ],
    sec_request_pii: [{ request_id: 'demo-q1', v: { rrn: '800101-1000000', phone: '010-0000-0000', address: '서울시 중구 세종대로 110', company: '가짜상사', job: '사무직', drive: '자가용' } }],
    insurer_logins: MODE_SEC ? [
      { id: 'demo-c1', member_id: 'demo-m0', insurer: 'DB손해보험', v: { login: 'demo_fc01', pw: 'Demo-pass-01' }, pw_changed_at: day(-95), updated_at: day(-95), updated_by: null },
      { id: 'demo-c2', member_id: 'demo-m0', insurer: '현대해상', v: { login: 'demo_fc01h', pw: 'Demo-pass-02' }, pw_changed_at: day(-20), updated_at: day(-20), updated_by: null },
      { id: 'demo-c3', member_id: 'demo-m1', insurer: '현대해상', v: { login: 'demo_fc02', pw: 'Demo-pass-03' }, pw_changed_at: day(-40), updated_at: day(-40), updated_by: null },
    ] : [{ id: 'demo-c9', member_id: ME, insurer: 'DB손해보험', v: { login: 'demo_me', pw: 'Demo-pass-09' }, pw_changed_at: day(-30), updated_at: day(-30), updated_by: null }],
    cred_otps: MODE_SEC ? [{ id: 'demo-o1', member_id: 'demo-m0', insurer: 'DB손해보험', request_id: 'demo-q1', code: '000000', created_at: new Date(Date.now() - 2 * 6e4).toISOString(), read_at: null }] : [],
    appointees: (MODE_SEC || MODE_OPS) ? [
      { id: 'demo-a1', name: '박지원', team_id: T1, introducer_id: 'demo-m0', region: '경기', stage: 'exam', exam_date: day(3), exam_fee_paid: null, consent_at: null, exam_passed_at: null, edu_done_at: null, info_got_at: null, docs: {}, printed_at: null, appointed_at: null, memo: null, created_at: nowIso() },
      { id: 'demo-a2', name: '이서준', team_id: T2, introducer_id: 'demo-m3', region: '서울', stage: 'exam', exam_date: day(9), exam_fee_paid: day(-1), consent_at: day(-2), exam_passed_at: null, edu_done_at: null, info_got_at: null, docs: {}, printed_at: null, appointed_at: null, memo: null, created_at: nowIso() },
      { id: 'demo-a3', name: '최하은', team_id: T1, introducer_id: 'demo-m1', region: '서울', stage: 'docs', exam_date: day(-20), exam_fee_paid: day(-27), consent_at: day(-28), exam_passed_at: day(-12), edu_done_at: day(-3), info_got_at: day(-2), docs: { pass: day(-2), edu: day(-2), id: day(-2), reg: day(-1), bank: day(-1) }, printed_at: null, appointed_at: null, memo: '졸업증명서 제출용으로 다시 받기', created_at: nowIso() },
    ] : [],
    appointee_pii: MODE_SEC ? [{ appointee_id: 'demo-a3', v: { rrn: '990101-2000000', address: '서울시 중구 세종대로 110', phone: '010-0000-0000', email: 'demo@example.com', bank: '국민', account: '000-00-0000' } }] : [],
  };
  if (!MODE_OPS){ delete OPS.happycalls; }   // 공지(확인 받기)는 FC·SM 체험에도
  Object.assign(DB, OPS);
  if (MODE_SM || MODE_SEC){   // 확인 받기 체험 (db/048): 공지 하나, 팀원 일부만 확인
    DB.notices.push({ id: 'demo-n2', kind: 'notice', title: '12월 수수료 오픈 공지', body: 'AZ Portal 명세서 수수료상세내역을 꼭 확인해 주세요.', audience: 'all', need_ack: true, created_at: new Date(Date.now() - 864e5).toISOString(), pushed_at: nowIso() });
    DB.notice_acks = mates.filter(x => x.grade !== '스태프').slice(0, 2).map((p, i) => ({ notice_id: 'demo-n2', member_id: p.id, acked_at: new Date(Date.now() - (20 - i) * 36e5).toISOString() })); }
  if (!MODE_SM && !MODE_SEC){ const fc = mates.filter(x => !['SM', '스태프'].includes(x.grade));
    DB.appointees = DB.appointees || [];
    DB.appointees.push({ id: 'demo-c1', name: '한예린', team_id: fc[0].team_id, introducer_id: fc[0].id, round_id: 'demo-r1', round_choice: '5차 12/11(금)', stage: 'exam', docs: {}, created_at: nowIso() },
      { id: 'demo-c2', name: '오준혁', team_id: fc[3].team_id, introducer_id: fc[3].id, round_id: 'demo-r1', round_choice: '6차 12/14(월)', stage: 'exam', docs: {}, created_at: nowIso() },
      { id: 'demo-c3', name: '문서진', team_id: fc[1].team_id, introducer_id: fc[1].id, round_id: 'demo-r2', round_choice: null, stage: 'docs', docs: {}, created_at: nowIso() }); }
  window.__DB = DB;

  // ---- 가짜 쿼리 (select·필터·정렬·쓰기)
  function q(table){
    let filters = [], single = false, op = 'select', payload = null, order = null, lim = null, range = null, head = false, count = false, ret = false;
    const api = {
      select(_, o){ if (o && o.count) count = true; if (o && o.head) head = true; if (op !== 'select') ret = true; return api; },
      eq(k, v){ filters.push(r => r[k] == v); return api; }, neq(k, v){ filters.push(r => r[k] != v); return api; },
      in(k, v){ filters.push(r => v.includes(r[k])); return api; }, is(k, v){ filters.push(r => v === null ? r[k] == null : r[k] === v); return api; },
      gte(k, v){ filters.push(r => r[k] != null && r[k] >= v); return api; }, lte(k, v){ filters.push(r => r[k] != null && r[k] <= v); return api; },
      gt(k, v){ filters.push(r => r[k] != null && r[k] > v); return api; }, lt(k, v){ filters.push(r => r[k] != null && r[k] < v); return api; },
      like(k, v){ const re = new RegExp('^' + String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$'); filters.push(r => re.test(r[k] || '')); return api; },
      ilike(k, v){ return api.like(k, v); },
      not(k, o, v){ if (o === 'is') filters.push(r => r[k] != null); else if (o === 'in'){ const a = String(v).replace(/[()]/g, '').split(','); filters.push(r => !a.includes(r[k])); } return api; },
      or(){ return api; }, contains(){ return api; },
      order(k, o){ if (!order) order = [k, o && o.ascending === false]; return api; }, limit(n){ lim = n; return api; }, range(a, b){ range = [a, b]; return api; },
      maybeSingle(){ single = true; return api; }, single(){ single = true; return api; },
      insert(p){ op = 'insert'; payload = p; return api; }, upsert(p){ op = 'upsert'; payload = p; return api; },
      update(p){ op = 'update'; payload = p; return api; }, delete(){ op = 'delete'; return api; },
      then(res, rej){ return Promise.resolve(run()).then(res, rej); },
    };
    function run(){
      const t = DB[table] || (DB[table] = []);
      if (op === 'insert' || op === 'upsert'){
        const out = [];
        for (const p of [].concat(payload)){
          let i = -1;
          if (op === 'upsert') i = t.findIndex(r => (p.id && r.id === p.id) || (p.member_id && r.member_id === p.member_id && ((p.day && r.day === p.day) || (p.key && r.key === p.key && !p.day))) || (!p.member_id && p.key && r.key === p.key) || (p.endpoint && r.endpoint === p.endpoint));
          if (i >= 0){ Object.assign(t[i], p); out.push(t[i]); continue; }
          if (op === 'insert' && table === 'leads' && p.ref && t.some(r => r.member_id === (p.member_id || ME) && r.ref === p.ref)) return { data: null, error: { message: '이미 담긴 고객이에요' } };
          const row = Object.assign({ id: nid(table), member_id: ME, created_at: nowIso(), updated_at: nowIso(), at: nowIso(), sent_at: nowIso() },
            table === 'leads' ? { stage: 'new', calls: 0, source: '직접' } : {}, table === 'recruits' ? { stage: 'lead', owner_id: ME } : {}, table === 'feedback' ? { status: 'new' } : {}, p);
          t.push(row); out.push(row);
          if (table === 'lead_logs'){ const L = DB.leads.find(x => x.id === p.lead_id); if (L){ const ord = ['new', 'called', 'talked', 'appt', 'consult', 'won'];
            const nx = { call: 'called', noanswer: 'called', talk: 'talked', appt: 'appt', consult: 'consult', won: 'won', lost: 'lost' }[p.kind];
            if (p.kind === 'call') L.calls++; if (p.kind !== 'memo') L.last_at = row.at;
            if (nx && (nx === 'won' || nx === 'lost' || (!['won', 'lost'].includes(L.stage) && ord.indexOf(nx) > ord.indexOf(L.stage)))) L.stage = nx; L.updated_at = nowIso(); } }
          if (table === 'recruit_logs'){ const R = DB.recruits.find(x => x.id === p.recruit_id); if (R){ R.last_at = row.at; if (p.stage) R.stage = p.stage; R.updated_at = nowIso(); } }
        }
        return { data: single ? out[0] : out, error: null };
      }
      let r = t.filter(x => filters.every(f => f(x)));
      if (op === 'update'){ r.forEach(x => Object.assign(x, payload)); return { data: single ? r[0] || null : r, error: null }; }
      if (op === 'delete'){ const keep = t.filter(x => !r.includes(x)); t.length = 0; t.push(...keep);
        if (table === 'leads') DB.lead_logs = DB.lead_logs.filter(l => DB.leads.some(x => x.id === l.lead_id)); return { data: null, error: null }; }
      if (order) r = r.slice().sort((a, b) => ((a[order[0]] ?? '') > (b[order[0]] ?? '') ? 1 : (a[order[0]] ?? '') < (b[order[0]] ?? '') ? -1 : 0) * (order[1] ? -1 : 1));
      const n = r.length;
      if (range) r = r.slice(range[0], range[1] + 1); if (lim != null) r = r.slice(0, lim);
      if (head) return { data: null, count: n, error: null };
      return { data: single ? (r[0] || null) : r, count: count ? n : null, error: null };
    }
    return api;
  }

  // ---- 가짜 RPC
  const inRange = (p, a, b) => { const d = p.contract_date || p.receipt_date; return d >= a && d <= b; };
  const sumOf = (list) => ({ cnt: list.length, cmip: list.reduce((s, x) => s + x.premium, 0), canp: list.reduce((s, x) => s + (x.kind === 'life' ? x.canp : 0), 0) });
  function perfRows(a, b){
    const mineP = policies.filter(p => ['정상', '미결'].includes(p.status) && ['life', 'damage'].includes(p.kind) && inRange(p, a, b));
    const days = Math.max(1, (new Date(b) - new Date(a)) / 864e5 + 1);
    const people = [me, ...mates.filter(x => x.grade !== 'SM' || MODE_SM)].filter(x => x.grade !== '스태프');
    return people.map((p, i) => { const s = p.id === ME ? sumOf(mineP) : { cnt: Math.round(days / 9 * (1 + i * 0.3)), cmip: Math.round(days * 9000 * (1.4 - i * 0.15)), canp: Math.round(days * 42000 * (1.3 - i * 0.12)) };
      return Object.assign({ member_id: p.id, name: p.name, grade: p.grade, team_id: p.team_id, team: p.team_id === T1 ? '체험1팀' : '체험2팀', sm_name: p.team_id === T2 && MODE_SEC ? '조성재' : '김체험', asm_name: null }, s); })
      .sort((x, y) => y.canp - x.canp);
  }
  const facts = (p) => ({ id: p.id, name: p.name, grade: p.grade, team_id: p.team_id, team: '체험1팀', day: today, ta_goal: 20, ta_done: p.id === ME ? 7 : 3 + (p.name.length % 9), tasks: [{ t: '고객 연락', d: true }], closed: false,
    y_ta_goal: 20, y_ta_done: 12 + (p.name.length % 7), y_closed: true, y_logged: true, y_tasks_total: 3, y_tasks_done: 2, month_target: 5000000, month_canp: 1800000, month_cnt: 3, month_days_left: 20, month_days: 31,
    conv_canp: 6000000, conv_to: day(60), conv_days_left: 60, w3_this: 1, w3_streak: 2, w3_days_left: 4, unpaid: 2, lapse_soon: p.id === ME ? 1 : 0, hc_open: 1, hc_fix: 0, silson_left: 2, lead_due: 4, appt_today: 0, dow: new Date().getDay() || 7 });
  function ackItems(){   // db/048 app.ack_items 흉내
    const ppl = [me, ...mates].filter(p => ['FC', 'ASM', 'SM'].includes(p.grade));
    const fit = (aud, p) => aud === 'all' || (aud === 'managers' && p.grade === 'SM') || (String(aud).startsWith('team:') && p.team_id === String(aud).slice(5));
    const I = DB.staff_request_items || [], out = [];
    (DB.notices || []).filter(n => n.kind === 'notice' && n.need_ack).forEach(n => ppl.filter(p => fit(n.audience || 'all', p)).forEach(p => { const k = (DB.notice_acks || []).find(x => x.notice_id === n.id && x.member_id === p.id);
      out.push({ type: 'notice', id: n.id, title: n.title, created_at: n.created_at, deadline: null, member_id: p.id, at: k ? k.acked_at : null }); }));
    (DB.staff_requests || []).filter(q => !q.closed_at).forEach(q => {
      if (q.kind === 'collect') ppl.filter(p => fit(q.audience || 'all', p)).forEach(p => { const it = I.find(x => x.request_id === q.id && x.member_id === p.id);
        const c = (DB.appointees || []).find(x => x.round_id === q.id && x.introducer_id === p.id);
        out.push({ type: 'collect', id: q.id, title: q.title, created_at: q.created_at, deadline: q.deadline, member_id: p.id, at: it && ['applied', 'seen'].includes(it.status) ? (it.seen_at || q.created_at) : c ? c.created_at : null }); });
      else I.filter(x => x.request_id === q.id && ['todo', 'done'].includes(x.status) && ppl.some(p => p.id === x.member_id)).forEach(it => out.push({ type: 'check', id: q.id, title: q.title, created_at: q.created_at, deadline: q.deadline, member_id: it.member_id, at: it.status === 'done' ? (it.done_at || nowIso()) : null }));
    });
    const H = {}; (DB.happycalls || []).filter(h => h.status === 'open' && h.member_id).forEach(h => { const k = h.insurer + '|' + h.member_id; (H[k] = H[k] || []).push(h); });
    Object.values(H).forEach(l => out.push({ type: 'hc', id: 'hc:' + l[0].insurer, title: l[0].insurer + ' 해피콜 미완료', created_at: nowIso(), deadline: l[0].deadline, member_id: l[0].member_id, at: l.every(h => h.seen_at) ? l[0].seen_at : null }));
    return out;
  }
  function rpc(name, a){
    a = a || {};
    const R = (data) => Promise.resolve({ data, error: null });
    switch (name){
      case 'perf': case 'perf_asm': return R(perfRows(a.p_from, a.p_to));
      case 'perf_team': { const rows = perfRows(a.p_from, a.p_to); return R(['체험1팀', '체험2팀'].map((t, i) => { const l = rows.filter(x => x.team === t); return { team_id: i ? T2 : T1, team: t, sm_name: i && MODE_SEC ? '조성재' : '김체험', members: l.length, ...['cnt', 'cmip', 'canp'].reduce((o, k) => (o[k] = l.reduce((s, x) => s + x[k], 0), o), {}) }; })); }
      case 'perf_by_insurer': { const G = ['라이나', '동양생명', '한화', '삼성', 'ABL', '미래에셋', 'KB', '흥국']; const out = [];   // 체험: 사람마다 보험사 1~2곳에 나눔
        perfRows(a.p_from, a.p_to).forEach((r, i) => { const n = 1 + (i % 2), gs = [G[i % G.length], G[(i + 3) % G.length]].slice(0, n);
          gs.forEach((g, j) => { const f = n === 1 ? 1 : j ? 0.4 : 0.6; out.push({ member_id: r.member_id, name: r.name, team: r.team, group_name: g, cnt: Math.max(j ? 0 : 1, Math.round(r.cnt * f)), cmip: Math.round(r.cmip * f), canp: Math.round(r.canp * f) }); }); });
        return R(out.filter(x => x.cnt > 0)); }
      case 'three_w': return R([{ streak: 2, best: 4, this_week: 1 }]);
      case 'three_w_board': return R([me, ...mates].filter(p => p.grade !== '스태프').map((p, i) => ({ member_id: p.id, name: p.name, team: '체험1팀', streak: (MODE_SEC ? [27, 53, 22, 1, 0, 2, 80] : [26, 5, 23, 1, 0, 2])[i] || 0, best: 5, this_week: i % 3 })).map(r => ({ ...r, best: Math.max(r.best, r.streak) })).sort((x, y) => y.streak - x.streak));
      case 'retention': return R([{ policies: 24, raised: 18000000, kept: 16740000, rate: 93 }]);
      case 'retention_board': return R([me, ...mates].map((p, i) => ({ member_id: p.id, name: p.name, grade: p.grade, team_id: p.team_id, team: p.team_id === T1 ? '체험1팀' : '체험2팀', policies: 10 + i * 3, raised: 10000000 + i * 2e6, kept: 9000000 + i * 1.6e6, rate: 90 - i * 2 })));
      case 'last_sync': return R(nowIso());
      case 'team_coach': return R([me, ...mates.filter(x => x.team_id === T1)].map(facts));
      case 'lead_funnel': return R([me, ...mates.filter(x => x.team_id === T1 && x.grade !== 'SM')].map((p, i) => ({ member_id: p.id, name: p.name, team_id: p.team_id, calls: p.id === ME ? DB.lead_logs.filter(l => l.kind === 'call').length : [14, 9, 0, 6][i % 4], talks: p.id === ME ? DB.lead_logs.filter(l => l.kind === 'talk').length : [6, 4, 0, 2][i % 4], appts: [2, 1, 0, 1][i % 4], consults: [1, 1, 0, 0][i % 4], wons: [1, 0, 0, 0][i % 4], prospects: DB.leads.length })));
      case 'car_due': { const out = []; policies.filter(p => p.kind === 'auto').forEach(p => { const d = new Date(p.contract_date); const n = new Date(); d.setFullYear(n.getFullYear()); if (d < new Date(ds(n))) d.setFullYear(n.getFullYear() + 1);
          const dl = Math.round((d - new Date(ds(n))) / 864e5); if (dl <= (a.p_days || 35)) out.push({ policy_id: p.id, customer: p.contractor_name, insurer: p.insurer, product: p.product, last_contract: p.contract_date, renew_on: ds(d), days_left: dl, last_sent: null }); });
        return R(out.sort((x, y) => x.days_left - y.days_left)); }
      case 'recruit_board': return R([me, ...mates.filter(x => x.grade !== 'FC' || x.team_id === T1)].slice(0, 4).map((p, i) => ({ owner_id: p.id, name: p.name, team_id: p.team_id, total: [3, 5, 1, 0][i], meet: [1, 2, 0, 0][i], seminar: [1, 1, 0, 0][i], offer: [0, 1, 0, 0][i], appointed: [0, 1, 0, 0][i], this_month: [2, 3, 1, 0][i] })));
      case 'staff_people': return R(mates.filter(x => x.grade !== '스태프').map(p => ({ id: p.id, name: p.name, grade: p.grade, team_id: p.team_id, emp_no: '2611' + p.id.slice(-4) })));
      case 'staff_req_create': { const id = nid('r'); DB.staff_requests = DB.staff_requests || []; DB.staff_requests.unshift(Object.assign({ id, closed_at: null, created_at: nowIso() }, a.p)); return R({ id, matched: 0, unmatched: [] }); }
      case 'staff_req_apply': { const T = DB.staff_request_items = DB.staff_request_items || []; const m = a.p_member || ME; let it = T.find(x => x.request_id === a.p_req && x.member_id === m); if (!it) T.push(it = { request_id: a.p_req, member_id: m }); it.status = a.p_on ? 'applied' : 'cancelled'; if (a.p_choice) it.choice = a.p_choice; return R(null); }
      case 'staff_req_done': { const it = (DB.staff_request_items || []).find(x => x.request_id === a.p_req && x.member_id === a.p_member); if (it) it.status = a.p_done ? 'done' : 'todo'; return R(null); }
      case 'staff_req_add': (DB.staff_request_items = DB.staff_request_items || []).push({ request_id: a.p_req, member_id: a.p_member, status: 'todo' }); return R(null);
      case 'staff_req_close': { const q = (DB.staff_requests || []).find(x => x.id === a.p_req); if (q) q.closed_at = a.p_close ? nowIso() : null; return R(null); }
      case 'staff_req_candidate': { const id = nid('a'); (DB.appointees = DB.appointees || []).push({ id, name: a.p_name, team_id: me.team_id, introducer_id: ME, round_id: a.p_req, round_choice: a.p_choice, stage: 'exam', docs: {}, created_at: nowIso() }); return R(id); }
      case 'staff_req_candidate_cancel': DB.appointees = (DB.appointees || []).filter(x => x.id !== a.p_id); return R(null);
      case 'appointee_pii_has': return R(['demo-c1', 'demo-c3']);
      // 확인 받기 (db/048, 가짜)
      case 'my_acks': return R(ackItems().filter(x => x.member_id === ME));
      case 'ack_board': { const L = ackItems(); return R(MODE_OPS || MODE_SEC ? L.filter(x => !a.p_team || (mates.concat(me).find(p => p.id === x.member_id) || {}).team_id === a.p_team) : L.filter(x => (mates.concat(me).find(p => p.id === x.member_id) || {}).team_id === me.team_id)); }
      case 'notice_ack': (DB.notice_acks = DB.notice_acks || []).push({ notice_id: a.p_id, member_id: ME, acked_at: nowIso() }); return R(nowIso());
      case 'staff_req_seen': { const T = DB.staff_request_items = DB.staff_request_items || []; const q = (DB.staff_requests || []).find(x => x.id === a.p_req); let it = T.find(x => x.request_id === a.p_req && x.member_id === ME);
        if (!it && q && q.kind === 'collect') T.push(it = { request_id: a.p_req, member_id: ME, status: 'seen' }); if (it) it.seen_at = it.seen_at || nowIso(); return R(null); }
      case 'happycall_seen': (DB.happycalls || []).forEach(h => { if (h.member_id === ME && h.status === 'open' && (!a.p_insurer || h.insurer === a.p_insurer)) h.seen_at = nowIso(); }); return R(1);
      case 'staff_req_delete': DB.staff_requests = (DB.staff_requests || []).filter(x => x.id !== a.p_req); return R(null);
      // 보험사 로그인 보관·인증번호·요청 고객 정보 (가짜)
      case 'cred_list': return R(DB.insurer_logins.filter(x => !a.p_member || x.member_id === a.p_member).map(({ v, ...x }) => x));
      case 'cred_get': return R(DB.insurer_logins.find(x => x.id === a.p_id)?.v || null);
      case 'cred_set': { const m = a.p_member || ME; let x = DB.insurer_logins.find(y => y.member_id === m && y.insurer === a.p_insurer);
        if (!x){ x = { id: 'demo-c' + Date.now(), member_id: m, insurer: a.p_insurer, v: { login: '', pw: '' }, pw_changed_at: null }; DB.insurer_logins.push(x); }
        if (a.p_login) x.v.login = a.p_login; if (a.p_extra) x.v.extra = a.p_extra; if (a.p_pw){ x.v.pw = a.p_pw; x.pw_changed_at = ds(new Date()); } x.updated_at = nowIso(); x.updated_by = ME; return R(x.id); }
      case 'cred_del': DB.insurer_logins = DB.insurer_logins.filter(x => x.id !== a.p_id); return R(null);
      case 'otp_send': { const id = 'demo-o' + Date.now(); DB.cred_otps.unshift({ id, member_id: ME, insurer: a.p_insurer, request_id: a.p_request || null, code: a.p_code, created_at: nowIso(), read_at: null }); return R(id); }
      case 'otp_list': return R(DB.cred_otps.filter(x => Date.now() - new Date(x.created_at) < 6e5).map(({ code, ...x }) => x));
      case 'otp_get': { const o = DB.cred_otps.find(x => x.id === a.p_id); if (o) o.read_at = o.read_at || nowIso(); return R(o ? o.code : null); }
      case 'sec_request_pii_set': DB.sec_request_pii.push({ request_id: a.p_id, v: a.p }); return R(null);
      case 'sec_request_pii_get': return R(DB.sec_request_pii.find(x => x.request_id === a.p_id)?.v || {});
      case 'sec_request_pii_has': return R(DB.sec_request_pii.map(x => x.request_id));
      case 'sec_file_add': { const id = 'demo-f' + Date.now() + Math.random().toString(36).slice(2, 5), rq = DB.sec_requests.find(x => x.id === a.p_request);
        DB.sec_request_files.push({ id, request_id: a.p_request, member_id: rq ? rq.member_id : ME, uploader_id: ME, name: a.p_name, mime: a.p_mime, size: a.p_size, from_sec: MODE_SEC, path: a.p_path, created_at: nowIso() });
        (DB.sec_file_keys = DB.sec_file_keys || {})[id] = a.p_key; DB.sec_request_log.push({ request_id: a.p_request, event: 'file_add', actor_name: me.name, note: a.p_name, at: nowIso() }); return R(id); }
      case 'sec_file_open': { const f = DB.sec_request_files.find(x => x.id === a.p_id); if (!f) return Promise.resolve({ data: null, error: { message: '파일이 없어요' } });
        DB.sec_request_log.push({ request_id: f.request_id, event: 'file_' + (a.p_why || 'open'), actor_name: me.name, note: f.name, at: nowIso() });
        return R({ path: f.path, key: (DB.sec_file_keys || {})[f.id], name: f.name, mime: f.mime }); }
      case 'sec_file_del': { const f = DB.sec_request_files.find(x => x.id === a.p_id); DB.sec_request_files = DB.sec_request_files.filter(x => x.id !== a.p_id); return R(f ? f.path : null); }
      case 'usage_board': return R([['app', 41, 380], ['tab:home', 41, 352], ['tab:work', 33, 160], ['tab:rank', 38, 210], ['tab:tools', 29, 120], ['meet:open', 18, 64], ['tool:meet', 15, 40], ['tool:bojang', 14, 51], ['tool:mzc', 12, 22], ['tool:claim', 11, 19], ['meet:end:consult', 9, 17], ['tool:counsel', 8, 15], ['tool:health', 6, 9], ['tool:info', 5, 7], ['tool:secreq', 4, 6], ['tool:ins', 3, 4]].map(([f, u, h], i) => ({ feature: f, users: u, hits: h, last_day: day(-(i % 3)) })));
      default: return R(null);
    }
  }

  window.supabase = { createClient(){ return {
    from: q, rpc,
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: ME, email: '00000000@powerfc.app' }, access_token: 'demo' } } }),
      onAuthStateChange(){ return { data: { subscription: { unsubscribe(){} } } }; },
      signInWithPassword: () => Promise.resolve({ data: {}, error: null }), signUp: () => Promise.resolve({ data: {}, error: { message: '체험 모드에서는 가입할 수 없어요' } }),
      signOut: () => { location.href = 'intro.html'; return Promise.resolve({}); }, updateUser: () => Promise.resolve({ error: { message: '체험 모드에서는 바꿀 수 없어요' } }),
    },
    functions: { invoke: () => Promise.resolve({ data: null }) },
    storage: { from: () => ({ createSignedUrl: () => Promise.resolve({ data: null, error: { message: '체험 모드에서는 원본을 볼 수 없어요' } }) }) },
  }; } };

  // ---- 체험 모드 띠
  window.addEventListener('DOMContentLoaded', () => {
    const b = document.createElement('div');
    b.style.cssText = 'position:sticky;top:0;z-index:50;background:#F2C14E;color:#0E1730;font-weight:700;font-size:13px;padding:8px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px';
    b.innerHTML = `<span>체험 모드 · 가짜 데이터예요 (새로고침하면 처음으로)</span><span style="display:flex;gap:6px"><a href="?demo=${MODE_SM ? '1' : 'sm'}" style="color:#0E1730">${MODE_SM ? 'FC 화면' : 'SM 화면'}</a><a href="?demo=sec" style="color:#0E1730">비서 화면</a><a href="?demo=ops" style="color:#0E1730">총무 화면</a><a href="intro.html" style="color:#0E1730">소개</a></span>`;
    document.body.prepend(b);
  });
  // 예상 보험금: 체험 모드에선 서류를 AI로 보내지 않고 이 가짜 읽기 결과를 씀 (지어낸 병원·금액)
  window.EST_DEMO = { docs: [
    { type: 'bill', hospital: '체험정형외과의원', place: 'clinic', kind: 'out', date: '2026-11-24', in_days: 0, cov: 18400, non: 120000, special: 100000, codes: [], surgery: false, surgery_names: [], targeted: false, severe: false, note: '' },
    { type: 'rx', hospital: '체험약국', place: 'pharmacy', kind: 'rx', date: '2026-11-24', in_days: 0, cov: 6200, non: 0, special: 0, codes: [], surgery: false, surgery_names: [], targeted: false, severe: false, note: '' },
    { type: 'script', hospital: '체험정형외과의원', place: 'clinic', kind: '', date: '2026-11-24', in_days: 0, cov: 0, non: 0, special: 0, codes: ['M54.5'], surgery: false, surgery_names: [], targeted: false, severe: false, note: '' }] };
  // 체험 모드: 데이터가 실제 서버로 가는 일이 없도록 알림·공유 등 바깥 호출 차단
  window.PF_DEMO = true;
  const _fetch = window.fetch.bind(window);
  window.fetch = (u, o) => /supabase\.co/.test(String(u && u.url || u)) ? Promise.resolve(new Response(JSON.stringify({ error: '체험 모드' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : _fetch(u, o);
})();
