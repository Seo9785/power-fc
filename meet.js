// 고객 한 명 화면 + 만나서 상담하기 (서정원 2026-12-05: "지인·가망고객을 만날 때 앱 하나로 상담까지 아주 쉽게")
//  · 고객 이름을 누르면 그 고객의 계약·보장분석·연락 기록·메모가 한 장에 모이고, 상담 순서(근황 → 보장 → 진단 → 예상 보험금 → 자료 → 마무리)를 따라감
//  · 저장하는 것은 지금 앱과 같음: 연락 기록·메모·생일은 가망고객(leads)에, 보장 내용은 이 폰 안(보장분석)에만
//  · 보험나이·상령일(보험나이 바뀌는 날 = 생일 + 6개월) 계산, 오늘 탭 '보험나이 바뀌는 고객' 알림
const MEET = (() => {
  const key = (s) => String(s || '').replace(/\s/g, '');
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /* 생일: 'YYYY-MM-DD' · 'YYYY.MM.DD' · 'YYMMDD' · 'YYYYMMDD' → Date (모르면 null) */
  function birthOf(s){
    const t = String(s || '').replace(/\D/g, '');
    let y, m, d;
    if (t.length === 8){ y = +t.slice(0, 4); m = +t.slice(4, 6); d = +t.slice(6, 8); }
    else if (t.length === 6){ const yy = +t.slice(0, 2); y = yy + (yy > (new Date().getFullYear() % 100) ? 1900 : 2000); m = +t.slice(2, 4); d = +t.slice(4, 6); }
    else return null;
    if (!m || m > 12 || !d || d > 31) return null;
    return new Date(y, m - 1, d);
  }
  const addMonths = (dt, n) => { const x = new Date(dt); const day = x.getDate(); x.setDate(1); x.setMonth(x.getMonth() + n); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x; };
  /* 보험나이 = 만나이, 마지막 생일에서 6개월이 지났으면 +1 */
  function insAge(b, at){
    at = at || new Date(); if (!b) return null;
    let age = at.getFullYear() - b.getFullYear(); const bd = new Date(at.getFullYear(), b.getMonth(), b.getDate());
    let last = bd; if (bd > at){ age--; last = new Date(at.getFullYear() - 1, b.getMonth(), b.getDate()); }
    return addMonths(last, 6) <= at ? age + 1 : age;
  }
  /* 다음 상령일(보험나이가 1살 오르는 날) */
  function nextSang(b, from){
    from = from || new Date(); if (!b) return null;
    const t0 = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    for (let y = t0.getFullYear() - 1; y <= t0.getFullYear() + 1; y++){ const s = addMonths(new Date(y, b.getMonth(), b.getDate()), 6); if (s >= t0) return s; }
    return null;
  }
  function nextBday(b, from){
    from = from || new Date(); if (!b) return null; const t0 = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const x = new Date(t0.getFullYear(), b.getMonth(), b.getDate()); return x >= t0 ? x : new Date(t0.getFullYear() + 1, b.getMonth(), b.getDate());
  }
  const dday = (d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(new Date().toDateString())) / 864e5);

  /* 사용 현황 (기능별 횟수만, 같은 기능은 한 번 열 때 1회) */
  const hitSeen = {};
  function hit(f){ if (!window.sb || !f) return; const k = f + '|' + new Date().getHours(); if (hitSeen[k]) return; hitSeen[k] = 1; try { sb.rpc('usage_hit', { p_feature: f }).then(() => {}, () => {}); } catch (_) {} }

  /* ---------- 데이터 모으기 ---------- */
  async function gather(o){
    const P = await loadMyPols().catch(() => []);
    let lead = null;
    if (o.leadId){ const { data } = await sb.from('leads').select('*').eq('id', o.leadId).maybeSingle(); lead = data || null; }
    const name = (lead && lead.name) || o.name || '';
    const k = key(name);
    if (!lead && k){
      const { data } = await sb.from('leads').select('*').eq('member_id', S.me.id).eq('ref', 'cust:' + k).maybeSingle(); lead = data || null;
      if (!lead){ const r = await sb.from('leads').select('*').eq('member_id', S.me.id).eq('name', name).limit(1); lead = (r.data || [])[0] || null; }
    }
    const pols = P.filter(x => key(x.contractor_name) === k || key(x.insured_name) === k)
      .sort((a, b) => String(b.contract_date || '').localeCompare(String(a.contract_date || '')));
    const logs = lead ? ((await sb.from('lead_logs').select('*').eq('lead_id', lead.id).order('at', { ascending: false }).limit(20)).data || []) : [];
    const bj = (typeof bjLoad === 'function' ? bjLoad().list : []).find(c => key(c.name) === k) || null;
    const brief = (await sb.from('daily_briefs').select('summary').eq('day', iso(new Date())).maybeSingle().then(r => r.data, () => null)) || null;
    const birth = birthOf(lead && lead.birthday) || birthOf(bj && (bj.birth || bj.birth6));
    return { name, k, lead, pols, logs, bj, birth, talks: ((brief && brief.summary && brief.summary.issues) || []).filter(x => x.talk).slice(0, 2) };
  }
  /* 고객 기록 칸(leads) — 없으면 만듦. 계약 고객은 ref 'cust:이름'으로 하나만 */
  async function ensureLead(C, extra){
    if (C.lead) return C.lead;
    const row = Object.assign({ name: C.name, source: C.pols.length ? '기존고객' : (C.src || '지인'), stage: 'new' }, extra || {});
    const ld = C.pols.length ? await leadUpsertRef('cust:' + C.k, row)
      : await sb.from('leads').insert(row).select().single().then(r => { if (r.error){ toast('저장 실패: ' + r.error.message); return null; } return r.data; });
    C.lead = ld; return ld;
  }

  /* ---------- 화면 ---------- */
  let last = null;   // 다른 도구로 갔다가 '상담으로 돌아가기'
  function backPill(show){
    let b = document.getElementById('meetBack');
    if (!show){ if (b) b.remove(); return; }
    if (!b){ b = document.createElement('button'); b.id = 'meetBack'; b.className = 'meet-back'; b.type = 'button'; document.body.appendChild(b); }
    b.textContent = `${last.name}님 상담으로 돌아가기`; b.onclick = () => open(last.o);
  }
  function go(fn){ close(true); backPill(true); fn(); }
  function toTool(sel, setup){ go(() => { if (setup) setup(); S.tab = 'tools'; S.toolSel = sel; renderShell(); scrollTo(0, 0); }); }
  function openBojang(C, tab){
    toTool('bojang', () => { const B = bjLoad(); let cu = B.list.find(c => key(c.name) === C.k);
      if (!cu){ cu = { id: bjId(), name: C.name, contracts: [], updatedAt: new Date().toISOString() }; B.list.push(cu); }
      B.cur = cu.id; B.tab = tab || 'old'; B.open = null; bjSave(); });
  }
  function close(keepPill){ const d = document.getElementById('meetSheet'); if (d) d.remove(); document.body.style.overflow = ''; if (!keepPill) backPill(false); }

  async function open(o){
    o = o || {}; backPill(false);
    let d = document.getElementById('meetSheet');
    if (!d){ d = document.createElement('div'); d.id = 'meetSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
    d.innerHTML = `<div class="mzc-top"><button class="mzc-back" id="mtX">이전</button><b>${esc(o.name || '고객')}</b></div><div class="mzc-body"><div class="empty loading">불러오는 중…</div></div>`;
    $('mtX').onclick = () => close();
    hit('meet:open');
    const C = await gather(o); C.src = o.src;
    if (!document.getElementById('meetSheet')) return;
    last = { name: C.name, o: C.lead ? { leadId: C.lead.id } : { name: C.name } };
    draw(d, C);
  }

  function stepsHtml(C){
    const st = (S.meetDone = S.meetDone || {})[C.k] || {};
    const olds = C.bj ? (C.bj.contracts || []).filter(x => x.side === 'old').length : 0;
    const lastLog = C.logs.find(l => l.note) || C.logs[0];
    const row = (n, id, t, sub, btns) => `<div class="mt-step ${st[id] ? 'done' : ''}"><button class="mt-num" data-mtok="${id}" aria-label="${n}번 ${st[id] ? '다시 하기' : '했어요'}">${st[id] ? '✓' : n}</button>
      <div class="mt-c"><b>${t}</b><div class="sub">${sub}</div>${btns ? `<div class="mt-b">${btns}</div>` : ''}</div></div>`;
    return `<div class="card mt-steps"><div class="card-h"><h2>만나서 상담하기</h2><span class="sub">순서대로 · 번호를 누르면 완료</span></div>
      ${row(1, 'talk', '근황·관심사 묻기', [lastLog ? `지난 기록: ${esc((LOG_LABEL[lastLog.kind] || '') + (lastLog.note ? ' · ' + lastLog.note : ''))}` : '처음 만나는 분이면 가족·일·건강 걱정부터 편하게 물어봐요.',
        ...C.talks.map(x => `대화 소재: ${esc(x.talk)}`)].join('<br>'), '')}
      ${row(2, 'load', '지금 가진 보험 불러오기', olds ? `이 폰에 보장분석 저장됨 · 기존 계약 ${olds}건` : '고객 폰에 동의만 받으면 메리츠에서 보장을 불러와요. 직접 적어도 돼요.',
        `${olds ? '<button class="btn small" data-mt="bj">보장분석 열기</button>' : '<button class="btn small" data-mt="mzc">메리츠 동의 받기</button><button class="btn small ghost" data-mt="bj">직접 적기</button>'}`)}
      ${row(3, 'diag', '보장 진단 보여 주기', olds ? '부족한 보장이 빨간색으로 보여요. 고객 폰으로 이미지를 보내 드려도 돼요.' : '2번에서 보장을 불러오면 열려요.', olds ? '<button class="btn small" data-mt="diag">진단 화면</button>' : '')}
      ${row(4, 'est', '"이런 일 생기면 얼마?"', '병원 서류를 찍으면 지금 보장으로 받을 금액을 계산해요. 병력이 있으면 고지사항도 같이 봐요.',
        '<button class="btn small" data-mt="est">예상 보험금</button><button class="btn small ghost" data-mt="health">고지사항 분석</button>')}
      ${row(5, 'docs', '자료 보내기', '설명에 쓴 자료를 그 자리에서 카톡으로 보내요.', '<button class="btn small" data-mt="counsel">상담자료실</button>')}
      ${row(6, 'end', '마무리 기록', '결과와 다음 연락일을 남기면 오늘 탭 연락 목록에 자동으로 떠요.', '<button class="btn small" data-mt="end">기록하기</button>')}
    </div>`;
  }

  function draw(d, C){
    const L = C.lead, age = insAge(C.birth), sang = nextSang(C.birth), sd = sang ? dday(sang) : null;
    const tot = C.pols.filter(x => ['정상', '미결', '부활'].includes(x.status)).reduce((a, x) => a + Number(x.premium || 0), 0);
    const unpaid = C.pols.filter(x => x.status === '정상' && (x.unpaid_count || 0) >= 1).length;
    const phone = L && L.phone;
    d.querySelector('.mzc-top b').textContent = C.name;
    d.querySelector('.mzc-body').innerHTML = `
      <div class="card mt-hero"><div class="row-b" style="align-items:flex-start"><div style="min-width:0">
          <div class="mt-name">${esc(C.name)} <span class="muted" style="font-size:14px;font-weight:600">고객님</span></div>
          <div class="mt-tags">${C.pols.length ? `<span class="tag t-ok">계약 ${C.pols.length}건 · 월 ${won(tot)}원</span>` : '<span class="tag t-sub">아직 계약 없음</span>'}${L ? ` <span class="tag ${stageOf(L.stage)[2]}">${stageOf(L.stage)[1]}</span>` : ''}${unpaid ? ` <span class="tag t-bad">미납 ${unpaid}</span>` : ''}</div>
          <div class="sub" style="margin-top:6px">${age != null ? `보험나이 ${age}세 · 상령일 ${sang.getMonth() + 1}월 ${sang.getDate()}일${sd <= 30 ? ` <b style="color:var(--bad)">D-${sd}</b> · 보험료 오르기 전 점검 시기` : ` (D-${sd})`}` : '생년월일을 넣으면 보험나이와 상령일을 알려 드려요.'}</div></div>
        ${phone ? `<div style="display:flex;gap:6px;flex-shrink:0"><a class="btn small" href="tel:${telNo(phone)}" data-mtcall="1">전화</a><a class="btn small ghost" href="sms:${telNo(phone)}">문자</a></div>` : ''}</div></div>
      ${stepsHtml(C)}
      <div id="mtEnd"></div>
      ${C.pols.length ? `<div class="card"><div class="card-h"><h2>계약 ${C.pols.length}건</h2></div>${C.pols.map(x => `<div class="mt-pol"><div class="row-b"><b>${esc(x.product || '-')}</b><span class="muted" style="white-space:nowrap">${won(x.premium)}원</span></div>
          <div class="sub">${esc(x.insurer)} · 계약 ${esc(String(x.contract_date || '').slice(2))}${x.insured_name && key(x.insured_name) !== C.k ? ' · 피 ' + esc(x.insured_name) : key(x.contractor_name) !== C.k ? ' · 계약자 ' + esc(x.contractor_name) : ''}${x.status && x.status !== '정상' ? ` · <b style="color:var(--bad)">${esc(x.status)}</b>` : ''}${(x.unpaid_count || 0) >= 1 && x.status === '정상' ? ` · <b style="color:var(--bad)">미납 ${x.unpaid_count}회</b>` : ''}</div></div>`).join('')}</div>` : ''}
      <div class="card"><div class="card-h"><h2>고객 정보</h2><span class="sub">나만 봐요</span></div>
        <label style="margin-top:0">생년월일</label><input type="date" id="mtBday" value="${esc((L && L.birthday) || (C.birth ? ymd(C.birth) : ''))}" />
        <label>휴대폰</label><input id="mtPhone" inputmode="tel" value="${esc((L && L.phone) || '')}" placeholder="010-0000-0000" />
        <label>메모</label><textarea id="mtMemo" rows="3" placeholder="예: 자녀 둘, 허리 디스크 치료 중, 평일 저녁 통화">${esc((L && L.memo) || '')}</textarea>
        <div class="foot">상담에 꼭 필요한 것만 적어 주세요. 주민번호·계좌번호는 적지 않아요.</div>
        <button class="btn block ghost" id="mtInfo" style="margin-top:8px">고객 정보 저장</button></div>
      ${C.logs.length ? `<div class="card"><div class="card-h"><h2>연락 기록</h2><span class="sub">${C.logs.length}건</span></div>${C.logs.map(l => `<div class="row-b" style="padding:6px 0;border-bottom:1px solid var(--line);font-size:13px"><span>${esc(LOG_LABEL[l.kind] || l.kind)}${l.note ? ` <span class="muted">${esc(l.note)}</span>` : ''}</span><span class="muted" style="white-space:nowrap">${esc(String(l.at || '').slice(5, 10).replace('-', '.'))}</span></div>`).join('')}</div>` : ''}
      <div class="mzc-copy">© 2026 서정원. All rights reserved.</div>`;
    const re = () => draw(d, C);
    d.querySelectorAll('[data-mtok]').forEach(b => b.onclick = () => { const st = (S.meetDone = S.meetDone || {})[C.k] = (S.meetDone[C.k] || {}); st[b.dataset.mtok] = !st[b.dataset.mtok]; re(); });
    const act = {
      bj: () => { hit('meet:bojang'); openBojang(C, 'old'); },
      diag: () => { hit('meet:diag'); openBojang(C, 'diag'); },
      mzc: () => { hit('meet:mzc'); close(); quick({ name: C.name }); },
      est: () => { hit('meet:est'); go(() => { S.tab = 'tools'; S.toolSel = 'claim'; S.claimSub = 'est'; renderShell(); const cu = (bjLoad().list.find(c => key(c.name) === C.k) || {}).id; if (typeof estOpen === 'function') estOpen(cu || null); }); },
      health: () => { hit('meet:health'); toTool('health'); },
      counsel: () => { hit('meet:counsel'); toTool('counsel'); },
      end: () => { endForm(d, C); },
    };
    d.querySelectorAll('[data-mt]').forEach(b => b.onclick = () => act[b.dataset.mt]());
    const call = d.querySelector('[data-mtcall]'); if (call && L) call.onclick = () => { addTA(1).catch(() => {}); leadLog(L.id, 'call'); };
    $('mtInfo').onclick = async () => {
      const ld = await ensureLead(C); if (!ld) return;
      const upd = { birthday: $('mtBday').value || null, phone: telNo($('mtPhone').value) || null, memo: $('mtMemo').value.trim() || null, updated_at: new Date().toISOString() };
      const { error } = await sb.from('leads').update(upd).eq('id', ld.id); if (error) return toast('저장 실패: ' + error.message);
      Object.assign(ld, upd); C.birth = birthOf(upd.birthday) || C.birth; toast('저장했어요'); re();
    };
  }

  /* 마무리 기록 — 결과 · 다음 연락일 · 메모 (+ 내일 할 일에 넣기) */
  function endForm(d, C){
    const box = d.querySelector('#mtEnd'); if (!box) return;
    const kinds = [['consult', '상담함'], ['appt', '약속 잡음'], ['won', '계약!'], ['talk', '다음에 다시'], ['lost', '안 함']];
    const plus = (n) => iso(addD(new Date(), n));
    box.innerHTML = `<div class="card mt-endc"><div class="card-h"><h2>마무리 기록</h2></div>
      <div class="seg" id="mtKinds">${kinds.map(([k, l]) => `<button data-k="${k}">${l}</button>`).join('')}</div>
      <div id="mtApptW" class="hidden"><label>약속 일시</label><input type="datetime-local" id="mtAppt" value="${localDT(addD(new Date(), 3))}" /></div>
      <label>다음 연락일</label><input type="date" id="mtNext" value="${plus(7)}" />
      <div class="seg" style="margin-top:6px">${[['내일', 1], ['3일 뒤', 3], ['1주 뒤', 7], ['한 달 뒤', 30], ['없음', 0]].map(([l, n]) => `<button data-nx="${n}">${l}</button>`).join('')}</div>
      <label>메모</label><textarea id="mtNote" rows="2" placeholder="예: 실손 4세대, 암 진단비 부족 → 다음 주 설계안 보여 드리기"></textarea>
      <label class="switch-row" style="margin-top:10px"><span>내일 할 일에 넣기</span><input type="checkbox" id="mtTmr" checked /><i></i></label>
      <button class="btn block" id="mtSave" style="margin-top:10px">저장</button></div>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    let kind = null;
    box.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { kind = b.dataset.k; box.querySelectorAll('[data-k]').forEach(y => y.classList.toggle('on', y === b));
      $('mtApptW').classList.toggle('hidden', kind !== 'appt'); if (['won', 'lost'].includes(kind)) $('mtNext').value = ''; if (kind === 'appt') $('mtNext').value = $('mtAppt').value.slice(0, 10); });
    box.querySelectorAll('[data-nx]').forEach(b => b.onclick = () => { const n = +b.dataset.nx; $('mtNext').value = n ? plus(n) : ''; });
    $('mtSave').onclick = async () => {
      const note = $('mtNote').value.trim(); if (!kind && !note) return toast('결과를 고르거나 메모를 적어 주세요');
      const ld = await ensureLead(C); if (!ld) return;
      const upd = { next_at: $('mtNext').value || null, updated_at: new Date().toISOString() };
      if (kind === 'appt' && $('mtAppt').value) upd.appt_at = new Date($('mtAppt').value).toISOString();
      const { error } = await sb.from('leads').update(upd).eq('id', ld.id); if (error) return toast('저장 실패: ' + error.message);
      if (!(await leadLog(ld.id, kind || 'memo', note))) return;
      if ($('mtTmr').checked && upd.next_at && kind !== 'lost'){
        const t = await loadDay(S.me.id, plus(1)); const txt = `${C.name}님 ${kind === 'appt' ? '약속 준비' : '후속 연락'}${note ? ' · ' + note.slice(0, 30) : ''}`;
        if (!(t.tasks || []).some(x => x.t === txt)){ t.tasks = [...(t.tasks || []), { t: txt, d: false }]; await saveDay(t); }
      }
      hit('meet:end:' + (kind || 'memo'));
      S.meetDone = S.meetDone || {}; (S.meetDone[C.k] = S.meetDone[C.k] || {}).end = true; S.leadCache = null;
      toast(kind === 'won' ? '축하해요! 기록했어요' : '기록했어요'); open(last.o);
    };
  }

  /* ---------- 업무 › 만나서 상담: 고객 고르기 ---------- */
  async function renderTool(box){
    if (!box) return; hit('tool:meet');
    box.innerHTML = quickBtn() + `<div class="card"><h2>이미 아는 고객이면</h2><div class="muted" style="font-size:12.5px;line-height:1.6">지인·가망고객을 만났을 때 이름만 고르면 근황 → 보장 불러오기 → 진단 → 예상 보험금 → 자료 → 마무리 순서로 안내해요.</div>
      <div style="display:flex;gap:8px;margin-top:10px"><input id="mtQ" placeholder="고객 이름 찾기 또는 새로 만난 분 이름" autocomplete="off" style="flex:1;margin:0" /><button class="btn" id="mtGo">시작</button></div>
      <div id="mtList" style="margin-top:8px"><div class="empty loading">불러오는 중…</div></div></div><div id="mtCases"></div>`;
    casesEditor($('mtCases')).catch(() => {});
    const today = iso(new Date());
    const [P, Ls] = await Promise.all([loadMyPols().catch(() => []), loadLeads(S.me.id).catch(() => [])]);
    const people = new Map();
    Ls.filter(x => !['lost'].includes(x.stage)).forEach(x => people.set(key(x.name), { name: x.name, leadId: x.id, sub: `${stageOf(x.stage)[1]}${x.appt_at && iso(new Date(x.appt_at)) === today ? ' · 오늘 약속' : ''}`, appt: x.appt_at && iso(new Date(x.appt_at)) === today, at: x.updated_at || '' }));
    P.forEach(x => { const k = key(x.contractor_name); if (!k) return; const e = people.get(k) || { name: x.contractor_name, sub: '', at: '' }; e.n = (e.n || 0) + 1; e.sub = `계약 ${e.n}건${e.leadId ? ' · 기록 있음' : ''}`; if (!e.at || String(x.contract_date) > e.at) e.at = String(x.contract_date || ''); people.set(k, e); });
    const all = [...people.values()];
    const draw = () => {
      const q = key($('mtQ').value); const L = (q ? all.filter(x => key(x.name).includes(q)) : all.filter(x => x.appt).concat(all.filter(x => !x.appt).sort((a, b) => String(b.at).localeCompare(String(a.at))))).slice(0, 12);
      $('mtList').innerHTML = (L.length ? L.map((x, i) => `<button class="mt-pick" data-mi="${i}"><b>${esc(x.name)}</b><span class="sub">${esc(x.sub || '')}</span></button>`).join('') : `<div class="empty" style="padding:8px">${q ? `'${esc($('mtQ').value.trim())}' 님은 아직 없어요. 시작을 누르면 새로 상담해요.` : '고객이 아직 없어요.'}</div>`)
        + (q ? '' : '<div class="foot">오늘 약속 → 최근 순으로 12명까지 보여요. 이름으로 찾아도 돼요.</div>');
      $('mtList').querySelectorAll('[data-mi]').forEach(b => b.onclick = () => { const x = L[+b.dataset.mi]; open(x.leadId ? { leadId: x.leadId } : { name: x.name }); });
    };
    $('mtQ').oninput = draw; draw();
    const start = () => { const n = $('mtQ').value.trim(); if (!n) return toast('이름을 적어 주세요'); const hitP = all.find(x => key(x.name) === key(n)); open(hitP ? (hitP.leadId ? { leadId: hitP.leadId } : { name: hitP.name }) : { name: n, src: '지인' }); };
    $('mtGo').onclick = start; $('mtQ').onkeydown = (e) => { if (e.key === 'Enter') start(); };
  }

  /* ---------- 오늘 탭: 보험나이 바뀌는 고객 · 생일 ---------- */
  async function renderAgeToday(el){
    if (!el) return;
    const Ls = await loadLeads(S.me.id).catch(() => []);
    const seen = new Set(), rows = [];
    const add = (name, b, o) => { const k = key(name); if (!b || seen.has(k)) return; seen.add(k); const s = nextSang(b), bd = nextBday(b); rows.push({ name, o, sd: dday(s), s, bdd: dday(bd), age: insAge(b) }); };
    Ls.filter(x => x.stage !== 'lost').forEach(x => add(x.name, birthOf(x.birthday), { leadId: x.id }));
    (typeof bjLoad === 'function' ? bjLoad().list : []).forEach(c => add(c.name, birthOf(c.birth || c.birth6), { name: c.name }));
    const sang = rows.filter(r => r.sd >= 0 && r.sd <= 30).sort((a, b) => a.sd - b.sd);
    const bday = rows.filter(r => r.bdd >= 0 && r.bdd <= 7).sort((a, b) => a.bdd - b.bdd);
    if (!sang.length && !bday.length){ el.innerHTML = ''; return; }
    const line = (r, t, btn) => `<div class="row-b" style="padding:8px 0;border-bottom:1px solid var(--line)"><div style="min-width:0;flex:1" data-ago="${rows.indexOf(r)}"><b>${esc(r.name)}</b> <span class="sub">${t}</span></div>${btn}</div>`;
    el.innerHTML = `<div class="card" style="border-left:4px solid var(--warn)"><div class="card-h"><h2>보험나이 · 생일</h2><span class="sub">${sang.length + bday.length}명</span></div>
      ${sang.slice(0, 5).map(r => line(r, `상령일 ${r.s.getMonth() + 1}/${r.s.getDate()} (D-${r.sd}) · ${r.age}세→${r.age + 1}세`, `<button class="btn small" data-ago="${rows.indexOf(r)}">상담</button>`)).join('')}
      ${bday.slice(0, 5).map(r => line(r, r.bdd ? `생일 D-${r.bdd}` : '오늘 생일', `<button class="btn small ghost" data-abd="${rows.indexOf(r)}">축하 문자</button>`)).join('')}
      <div class="foot">상령일이 지나면 보험나이가 1살 올라 보험료가 올라요. 그 전에 보장 점검을 권해 보세요. 생일은 고객 정보에 넣은 분만 보여요.</div></div>`;
    el.querySelectorAll('[data-ago]').forEach(b => b.onclick = () => open(rows[+b.dataset.ago].o));
    el.querySelectorAll('[data-abd]').forEach(b => b.onclick = () => { const r = rows[+b.dataset.abd]; hit('today:bday');
      shareText(`${r.name} 고객님, ${r.bdd ? '곧 다가오는 ' : ''}생일 진심으로 축하드려요!\n건강하고 행복한 한 해 되시길 바랄게요.\n\n${S.me.name} 드림`); });
  }

  /* ---------- 지점 › 사용 현황 (운영자·지점장) ---------- */
  const FEAT_LABEL = { app: '앱 열기', 'tab:home': '오늘 탭', 'tab:work': '고객 탭', 'tab:tools': '업무 탭', 'tab:rank': '실적 탭', 'tab:team': '우리 팀 탭', 'tab:branch': '지점 탭', 'tab:more': '내 정보',
    'meet:open': '고객 한 명 화면', 'meet:bojang': '상담 › 보장분석', 'meet:diag': '상담 › 진단', 'meet:mzc': '상담 › 메리츠 동의', 'meet:est': '상담 › 예상 보험금', 'meet:health': '상담 › 고지사항', 'meet:counsel': '상담 › 자료실', 'today:bday': '생일 축하 문자' };
  const featLabel = (f) => FEAT_LABEL[f] || (f.startsWith('tool:') ? '업무 › ' + ((toolList().find(t => t[0] === f.slice(5)) || [])[1] || f.slice(5)) : f.startsWith('meet:end:') ? '상담 마무리 · ' + (LOG_LABEL[f.slice(9)] || f.slice(9)) : f);
  async function renderUsage(box){
    if (!box) return;
    S.useDays = S.useDays || 7;
    const to = iso(new Date()), from = iso(addD(new Date(), -(S.useDays - 1)));
    box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
    const { data, error } = await sb.rpc('usage_board', { p_from: from, p_to: to });
    if (error){ box.innerHTML = `<div class="card"><div class="empty">불러오기 실패: ${esc(error.message)}</div></div>`; return; }
    const R = data || [], appU = (R.find(x => x.feature === 'app') || {}).users || 0;
    const L = R.filter(x => x.feature !== 'app');
    const allTools = toolList().map(t => 'tool:' + t[0]).filter(f => !L.some(x => x.feature === f));
    box.innerHTML = `<div class="card"><div class="card-h"><h2>기능별 사용 현황</h2><span class="sub">앱 연 사람 ${appU}명</span></div>
      <div class="seg">${[[7, '최근 7일'], [14, '14일'], [30, '30일']].map(([n, l]) => `<button data-ud="${n}" class="${S.useDays === n ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${L.length ? `<div class="scroll"><table><thead><tr><th>기능</th><th class="num">쓴 사람</th><th class="num">횟수</th><th class="num">마지막</th></tr></thead><tbody>${L.map(x => `<tr><td>${esc(featLabel(x.feature))}</td><td class="num">${x.users}${appU ? ` <span class="muted">(${Math.round(x.users / appU * 100)}%)</span>` : ''}</td><td class="num">${x.hits}</td><td class="num">${esc(String(x.last_day).slice(5).replace('-', '.'))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">아직 기록이 없어요.</div>'}
      ${allTools.length ? `<div class="exp-note" style="margin-top:10px">이 기간에 아무도 안 연 업무 도구: <b>${allTools.map(f => esc(featLabel(f))).join(', ')}</b></div>` : ''}
      <div class="foot">화면·도구를 연 횟수만 세요(한 사람이 같은 기능을 한 시간에 여러 번 열면 1번). 누가 어떤 고객을 봤는지는 남기지 않아요. 180일 지나면 지워져요.</div></div>`;
    box.querySelectorAll('[data-ud]').forEach(b => b.onclick = () => { S.useDays = +b.dataset.ud; renderUsage(box); });
  }

  /* ================= 상담하기 한 번에 (서정원 2026-12-05 12:48) =================
     큰 '상담하기' → 메리츠 동의(고객 체크·서명) → 바로 보장 불러오기 요청(메리츠 등록될 때까지 1분마다 다시)
     → 기다리는 동안 보장분석 예시 · 바뀐 사례 → 결과 오면 내 보장 진단 · 아쉬운 부분 → 설계 요청 받기 */
  const QK_CASES_KEY = 'meet_cases';
  const QK_CASES_DEF = [
    { t: '40대 직장인 · 보험 5건 정리', b: 212000, a: 158000, up: ['암 진단비 2천만 → 5천만', '뇌혈관 없음 → 2천만'], n: '겹치던 실손·운전자 정리' },
    { t: '30대 부부 · 실손 3세대', b: 145000, a: 121000, up: ['간병인 일당 새로', '허혈성 1천만 → 3천만'], n: '갱신형 특약 줄임' },
    { t: '50대 자영업 · 갱신 보험료 부담', b: 286000, a: 231000, up: ['암·뇌·심장 비갱신으로', '수술비 1종~5종 보강'], n: '오르던 갱신형을 고정 보험료로' },
  ];
  const QK_EX = { '고객': { name: '예시 고객', birth: '1983.04.12', gender: '여' }, '동의만료': '2099-01-01', '계약': [
    { ins: '한화생명', kind: 'life', product: '종신', full: '(무)예시 종신보험', start: '2012.05.10', end: '2090.05.10', renew: false, paidUp: false, premium: 87000, term: '20년납', cov: { death: '5000', surg: { a: '10', b: '50' }, hosp: '2' }, note: '' },
    { ins: '현대해상', kind: 'damage', product: '실비', full: '무배당 예시 실손의료비보험', start: '2014.03.02', end: '2029.03.02', renew: true, paidUp: false, premium: 38000, term: '15년납', cov: { silbi: { a: '2세대' } }, note: '' },
    { ins: 'DB손해보험', kind: 'damage', product: '건강', full: '무배당 예시 건강보험(갱신형)', start: '2017.11.20', end: '2037.11.20', renew: true, paidUp: false, premium: 64000, term: '20년납', cov: { cancer: '2000', brain: '500' }, note: '' }] };
  let qkCases = null;
  async function loadCases(){ if (qkCases) return qkCases; const { data } = await sb.from('branch_settings').select('value').eq('key', QK_CASES_KEY).maybeSingle().then(r => r, () => ({ data: null }));
    const v = data && Array.isArray(data.value) && data.value.length ? data.value : null; qkCases = { list: v || QK_CASES_DEF, real: !!v }; return qkCases; }
  const exCu = () => { const m = BOJANG.fromMeritz(QK_EX); return { id: 'qk-ex', name: '예시 고객', contracts: m.contracts.map((c, i) => ({ id: 'ex' + i, ...c })), birth: m.birth, gender: m.gender }; };

  function quick(pre){
    pre = pre || {}; hit('quick:start'); close(true); backPill(false);
    if (typeof mzcOpen !== 'function') return toast('메리츠 동의 화면을 열 수 없어요');
    mzcOpen({ name: pre.name || '', after: (info) => qkStart(info) });
  }
  async function qkStart(info){
    S.qk = { name: info.name, k: key(info.name), birth6: info.birth6, cid: info.id, at: Date.now(), tries: 0, phase: 'wait', req: null, err: '', faxed: false };
    qkDraw(); qkSend(); if (typeof mzcPoll === 'function') mzcPoll();
  }
  async function qkSend(){
    const Q = S.qk; if (!Q || Q.phase !== 'wait') return;
    Q.tries++; Q.err = '';
    try { Q.req = await bjMzSend(Q.name, Q.birth6); } catch (e) { Q.err = e.message || String(e); Q.req = null; }
    qkDraw(); qkLoop();
  }
  async function qkLoop(){
    clearTimeout(S.qkT); const Q = S.qk; if (!Q || Q.phase !== 'wait' || !Q.req) return;
    const { changed, result, st } = await bjMzTick(Q.req, () => QK_EX_DEMO(Q));
    if (S.qk !== Q) return;
    if (result) return qkResult(result);
    if (st.status === 'no_consent' || st.status === 'gone'){   // 메리츠에 동의가 아직 안 들어감 → 1분 뒤 다시 (30번까지)
      Q.req = null; if (Q.tries >= 30){ Q.err = '메리츠에 동의가 30분 넘게 안 들어갔어요. 동의서 팩스를 보냈는지 확인해 주세요.'; qkDraw(); return; }
      Q.waitConsent = true; qkDraw(); S.qkT = setTimeout(qkSend, 60000); return;
    }
    if (st.status === 'fail'){ Q.err = '보장을 못 읽었어요: ' + (st.msg || '알 수 없음'); Q.req = null; qkDraw(); return; }
    if (changed) qkDraw();
    S.qkT = setTimeout(qkLoop, 2500);
  }
  const QK_EX_DEMO = (Q) => { const j = JSON.parse(JSON.stringify(QK_EX)); j['고객'] = { name: Q.name, birth: '19' + (Q.birth6 || '850101').slice(0, 2) + '.' + (Q.birth6 || '850101').slice(2, 4) + '.' + (Q.birth6 || '850101').slice(4, 6), gender: '남' };
    j['계약'][2].cov = { cancer: '1000' }; j['계약'][2].full = '무배당 체험 건강보험(갱신형)'; j['계약'][0].full = '(무)체험 종신보험'; j['계약'][1].full = '무배당 체험 실손의료비보험'; const d = new Date(); d.setDate(d.getDate() + 89); j['동의만료'] = iso(d); return j; };
  function qkResult(result){
    const Q = S.qk; const m = BOJANG.fromMeritz(result);
    const B = bjLoad(); let cu = B.list.find(c => key(c.name) === Q.k);
    if (!cu){ cu = { id: bjId(), name: Q.name, contracts: [], updatedAt: new Date().toISOString() }; B.list.push(cu); }
    cu.contracts = cu.contracts.filter(c => c.side !== 'old'); m.contracts.forEach(c => cu.contracts.push({ id: bjId(), ...c }));
    if (m.birth) cu.birth = m.birth; if (m.gender) cu.gender = m.gender; cu.birth6 = Q.birth6;
    cu.mzUntil = String(result['동의만료'] || '').slice(0, 10); cu.mzAt = new Date().toISOString();
    const keep = B.cur; B.cur = cu.id; bjSave(); B.cur = keep;
    Q.cuId = cu.id; Q.phase = 'result'; hit('quick:result'); qkDraw();
  }
  /* mzc.js가 동의서 상태가 바뀌면 부름 */
  function quickTick(){ if (S.qk && S.qk.phase === 'wait') qkDraw(); }

  function qkSteps(Q){
    const ms = (S.mzcSt || {})[Q.cid] || {}, lx = (typeof mzcLocal === 'function' ? mzcLocal() : []).find(x => x.id === Q.cid) || {};
    const bs = Q.req ? ((S.bjMzSt || {})[Q.req.id] || {}) : {};
    const done = Q.phase !== 'wait';
    const st = [
      ['동의 완료', 'ok', '고객님이 직접 체크·서명했어요'],
      ['동의서 메리츠로 보내기', lx.got ? (Q.faxed || done ? 'ok' : 'act') : ms.status === 'fail' ? 'bad' : 'run', lx.got ? (Q.faxed || done ? '보냈어요' : 'PDF가 왔어요. 팩스로 보내 주세요') : ms.status === 'fail' ? '동의서를 못 만들었어요: ' + (ms.msg || '') : ms.status === 'working' ? 'PC가 동의서를 만드는 중' : `PC에 요청했어요${ms.ahead ? ' · 앞에 ' + ms.ahead + '건' : ''}`],
      ['메리츠에서 보장 읽기', done ? 'ok' : Q.err ? 'bad' : 'run', done ? '다 읽었어요' : Q.err ? Q.err : Q.waitConsent ? '메리츠에 동의가 등록되길 기다리는 중 · 1분마다 다시 확인해요' : bs.status === 'working' ? '보장을 읽는 중 (보통 1~2분)' : `요청했어요${bs.ahead ? ' · 앞에 ' + bs.ahead + '건' : ''}`],
      ['보장 진단', done ? 'ok' : 'wait', done ? '아래에서 확인하세요' : '곧 보여 드려요'],
    ];
    const icn = { ok: '✓', run: '', act: '!', bad: '!', wait: '' };
    return `<div class="qk-steps">${st.map(([t, s, sub], i) => `<div class="qk-st ${s}"><span class="qk-dot">${icn[s] || i + 1}</span><div><b>${t}</b><div class="sub">${esc(sub)}</div>
      ${i === 1 && s === 'act' ? `<div class="mt-b"><button class="btn small" id="qkFax">동의서 팩스 보내기</button><button class="btn small ghost" id="qkFaxed">보냈어요</button></div>` : ''}
      ${i === 2 && Q.err ? '<div class="mt-b"><button class="btn small" id="qkRetry">다시 시도</button></div>' : ''}</div></div>`).join('')}</div>`;
  }
  async function qkDraw(){
    const Q = S.qk; if (!Q) return;
    let d = document.getElementById('qkSheet');
    if (!d){ d = document.createElement('div'); d.id = 'qkSheet'; d.className = 'mzc-sheet qk-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
    document.getElementById('qkBack')?.remove();
    const C = await loadCases();
    if (!document.getElementById('qkSheet') || S.qk !== Q) return;
    const keep = d.scrollTop;
    const cases = `<div class="qk-h">이렇게 바뀐 분들이 있어요${C.real ? '' : ' <span class="tag t-warn">예시</span>'}</div>
      ${C.list.map(x => { const cut = Number(x.b || 0) - Number(x.a || 0); return `<div class="qk-case"><div class="row-b"><b>${esc(x.t)}</b>${cut > 0 ? `<span class="qk-save">월 ${won(cut)}원 ↓</span>` : ''}</div>
        <div class="qk-prem"><span>${won(x.b)}원</span><i>→</i><b>${won(x.a)}원</b></div>
        <div class="qk-ups">${(x.up || []).map(u => `<span>${esc(u)}</span>`).join('')}</div>${x.n ? `<div class="sub" style="margin-top:6px">${esc(x.n)}</div>` : ''}</div>`; }).join('')}
      ${C.real ? '' : '<div class="foot">예시예요. 실제 고객 사례(이름 없이)는 운영자가 업무 › 만나서 상담에서 바꿀 수 있어요.</div>'}`;
    let body = '';
    if (Q.phase === 'wait'){
      body = `<div class="qk-hero"><div class="qk-brand">POWER BRANCH</div><div class="qk-t">${esc(Q.name)} 님 보장을<br>불러오고 있어요</div><div class="qk-bar"><i></i></div></div>
        ${qkSteps(Q)}<div id="qkWatch" hidden></div>
        <div class="qk-h">보장분석은 이렇게 나와요 <span class="tag t-warn">예시</span></div>
        <div class="qk-ex">${bjDiagHtml(exCu())}</div>
        ${cases}`;
    } else if (Q.phase === 'result'){
      const cu = bjLoad().list.find(c => c.id === Q.cuId); const dg = BOJANG.diagnose(cu, null, bjBench());
      const gaps = dg.items.filter(x => ['low', 'none'].includes(x.status));
      Q.gaps = gaps.map(x => x.item.label);
      body = `<div class="qk-hero done"><div class="qk-brand">POWER BRANCH</div><div class="qk-t">${esc(Q.name)} 님 보장 진단이<br>나왔어요</div></div>
        ${gaps.length ? `<div class="card qk-gap"><div class="qk-h" style="margin:0 0 8px">아쉬운 부분 ${gaps.length}가지</div>${gaps.map(x => `<div class="row-b" style="padding:7px 0;border-bottom:1px solid var(--line)"><b>${esc(x.item.label)}</b><span class="sub">지금 ${esc(x.now || '없음')} · 권장 ${esc(x.rec || '-')}</span></div>`).join('')}</div>`
          : '<div class="card"><b>주요 보장은 잘 준비돼 있어요.</b><div class="sub" style="margin-top:4px">보험료를 더 아낄 수 있는지 같이 볼까요?</div></div>'}
        <button class="qk-cta" id="qkAsk">설계 요청하기<span>${gaps.length ? '아쉬운 부분을 채운 설계안을 받아 보세요' : '보험료 줄이는 설계안을 받아 보세요'}</span></button>
        <div class="qk-ex" style="margin-top:14px">${bjDiagHtml(cu)}</div>
        ${cases}`;
    } else if (Q.phase === 'ask'){
      const want = Q.want || (Q.want = { items: Q.gaps && Q.gaps.length ? Q.gaps.slice() : [], prem: 'same', when: '평일 저녁' });
      const opts = [...new Set([...(Q.gaps || []), '암진단비', '뇌혈관', '허혈성', '실비', '간병인', '수술비', '운전자', '치아'])];
      body = `<div class="qk-hero done"><div class="qk-brand">POWER BRANCH</div><div class="qk-t">설계 요청</div><div class="qk-s">${esc(Q.name)} 님께 맞는 설계안을 준비해 드릴게요</div></div>
        <div class="card"><div class="qk-h" style="margin-top:0">채우고 싶은 보장</div><div class="qk-chips">${opts.map(o => `<button data-qw="${esc(o)}" class="${want.items.includes(o) ? 'on' : ''}">${esc(o)}</button>`).join('')}</div>
          <div class="qk-h">보험료는</div><div class="seg">${[['less', '지금보다 줄이고 싶어요'], ['same', '지금과 비슷하게'], ['more', '조금 늘어도 괜찮아요']].map(([k, l]) => `<button data-qp="${k}" class="${want.prem === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="qk-h">연락받기 좋은 때</div><div class="seg">${['평일 낮', '평일 저녁', '주말'].map(l => `<button data-qt="${l}" class="${want.when === l ? 'on' : ''}">${l}</button>`).join('')}</div>
          <label>휴대폰 (설계안 받으실 번호)</label><input id="qkPhone" inputmode="tel" placeholder="010-0000-0000" value="${esc(want.phone || '')}" />
          <label class="switch-row" style="margin-top:12px"><span>담당 ${esc(S.me.name)} 설계사에게 설계안을 요청합니다</span><input type="checkbox" id="qkOk" ${want.ok ? 'checked' : ''} /><i></i></label>
          <button class="qk-cta" id="qkSend" style="margin-top:14px">요청하기</button></div>`;
    } else {
      body = `<div class="qk-hero done"><div class="qk-brand">POWER BRANCH</div><div class="qk-t">요청 받았어요</div><div class="qk-s">${esc(Q.name)} 님, 설계안을 준비해서 ${esc((Q.want || {}).when || '')}에 연락드릴게요.</div></div>
        <div class="card"><div class="qk-h" style="margin-top:0">담당 설계사 화면</div><div class="sub">내일 할 일에 '${esc(Q.name)}님 설계안 만들기'를 넣었어요. 가망고객에 '상담' 단계로 기록했어요.</div>
          <div class="mt-b"><button class="btn" id="qkPlan">설계안 만들기 (전후 비교)</button><button class="btn ghost" id="qkCust">고객 한 명 화면</button></div></div>`;
    }
    d.innerHTML = `<div class="mzc-top"><button class="mzc-back" id="qkX">${Q.phase === 'done' ? '닫기' : '이전'}</button><b>상담하기 · ${esc(Q.name)}</b>${Q.phase === 'ask' ? '<span class="mzc-pill">고객 화면</span>' : ''}</div><div class="mzc-body">${body}<div class="mzc-copy">© 2026 서정원. All rights reserved.</div></div>`;
    d.scrollTop = Q.phase === Q._lastPhase ? keep : 0; Q._lastPhase = Q.phase;
    $('qkX').onclick = () => { if (Q.phase === 'ask'){ Q.phase = 'result'; return qkDraw(); } qkHide(); };
    const fx = $('qkFax'); if (fx) fx.onclick = () => { if (typeof mzcShare === 'function') mzcShare(Q.cid); };
    const fd = $('qkFaxed'); if (fd) fd.onclick = () => { Q.faxed = true; qkDraw(); };
    const rt = $('qkRetry'); if (rt) rt.onclick = () => { Q.tries = 0; Q.waitConsent = false; qkSend(); };
    const ask = $('qkAsk'); if (ask) ask.onclick = () => { Q.phase = 'ask'; hit('quick:ask'); qkDraw(); };
    d.querySelectorAll('[data-qw]').forEach(b => b.onclick = () => { const w = Q.want, v = b.dataset.qw; w.phone = $('qkPhone').value; w.ok = $('qkOk').checked; w.items = w.items.includes(v) ? w.items.filter(x => x !== v) : [...w.items, v]; qkDraw(); });
    d.querySelectorAll('[data-qp]').forEach(b => b.onclick = () => { Q.want.phone = $('qkPhone').value; Q.want.ok = $('qkOk').checked; Q.want.prem = b.dataset.qp; qkDraw(); });
    d.querySelectorAll('[data-qt]').forEach(b => b.onclick = () => { Q.want.phone = $('qkPhone').value; Q.want.ok = $('qkOk').checked; Q.want.when = b.dataset.qt; qkDraw(); });
    const sd = $('qkSend'); if (sd) sd.onclick = () => qkSave(sd);
    const pl = $('qkPlan'); if (pl) pl.onclick = () => { const C = { k: Q.k, name: Q.name }; qkHide(true); openBojang(C, 'new'); };
    const cs = $('qkCust'); if (cs) cs.onclick = () => { const o = Q.leadId ? { leadId: Q.leadId } : { name: Q.name }; qkHide(true); open(o); };
  }
  async function qkSave(btn){
    const Q = S.qk, w = Q.want; w.phone = $('qkPhone').value; w.ok = $('qkOk').checked;
    if (!w.ok) return toast('요청한다는 확인을 눌러 주세요');
    btn.disabled = true;
    const C = { name: Q.name, k: Q.k, pols: [], lead: null, src: '상담' };
    const r = await sb.from('leads').select('*').eq('member_id', S.me.id).eq('name', Q.name).limit(1); C.lead = (r.data || [])[0] || null;
    const P = await loadMyPols().catch(() => []); C.pols = P.filter(x => key(x.contractor_name) === Q.k);
    const ld = await ensureLead(C); if (!ld){ btn.disabled = false; return; }
    const b = birthOf(Q.birth6), premL = { less: '보험료 줄이기', same: '보험료 비슷하게', more: '보험료 조금 늘어도 됨' }[w.prem];
    const note = `설계 요청 · ${w.items.join('·') || '전체 점검'} · ${premL} · ${w.when} 연락`;
    const upd = { next_at: iso(addD(new Date(), 2)), updated_at: new Date().toISOString(), memo: [ld.memo, note].filter(Boolean).join('\n').slice(-800) };
    if (b && !ld.birthday) upd.birthday = ymd(b);
    if (telNo(w.phone) && !ld.phone) upd.phone = telNo(w.phone);
    const { error } = await sb.from('leads').update(upd).eq('id', ld.id); if (error){ btn.disabled = false; return toast('저장 실패: ' + error.message); }
    await leadLog(ld.id, 'consult', note);
    const t = await loadDay(S.me.id, iso(addD(new Date(), 1))); const txt = `${Q.name}님 설계안 만들기 (${w.items.slice(0, 3).join('·') || '전체 점검'})`;
    if (!(t.tasks || []).some(x => x.t === txt)){ t.tasks = [...(t.tasks || []), { t: txt, d: false }]; await saveDay(t); }
    Q.leadId = ld.id; Q.phase = 'done'; S.leadCache = null; hit('quick:request'); qkDraw();
  }
  function qkHide(silent){
    const Q = S.qk; document.getElementById('qkSheet')?.remove(); document.body.style.overflow = '';
    if (!Q || Q.phase === 'done' || silent){ if (Q && Q.phase === 'done') { clearTimeout(S.qkT); S.qk = null; } return; }
    let b = document.getElementById('qkBack');   // 기다리는 중이면 아래에 다시 열기 버튼 (불러오기는 계속)
    if (!b){ b = document.createElement('button'); b.id = 'qkBack'; b.className = 'meet-back'; b.type = 'button'; document.body.appendChild(b); }
    b.textContent = Q.phase === 'wait' ? `${Q.name}님 보장 불러오는 중 · 다시 보기` : `${Q.name}님 보장 진단 다시 보기`;
    b.onclick = () => qkDraw();
  }
  const quickBtn = (sub) => `<button class="qk-big" type="button" data-qkgo="1"><b>상담하기</b><span>${sub || '만난 자리에서 동의 → 보장 진단 → 설계 요청까지'}</span></button>`;
  document.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-qkgo]'); if (!t || !S.me) return; e.preventDefault(); quick({ name: t.dataset.qkname || '' }); });

  /* 운영자: 바뀐 사례 고치기 (이름 없이) */
  async function casesEditor(box){
    if (!box || !S.me?.is_owner) return; const C = await loadCases(); const L = C.list.map(x => ({ ...x }));
    const draw = () => { box.innerHTML = `<div class="card"><div class="card-h"><h2>바뀐 사례 (상담 화면)</h2><span class="sub">운영자</span></div>
      <div class="muted" style="font-size:12px">고객 이름 없이 '40대 직장인'처럼 적어 주세요. 비워 두면 예시가 나가요.</div>
      ${L.map((x, i) => `<div style="border-top:1px solid var(--line);padding-top:8px;margin-top:8px"><input data-cf="${i}|t" value="${esc(x.t || '')}" placeholder="예: 40대 직장인 · 보험 5건 정리" />
        <div style="display:flex;gap:6px;margin-top:6px"><input data-cf="${i}|b" inputmode="numeric" value="${x.b || ''}" placeholder="전 보험료(원)" /><input data-cf="${i}|a" inputmode="numeric" value="${x.a || ''}" placeholder="후 보험료(원)" /></div>
        <input data-cf="${i}|up" style="margin-top:6px" value="${esc((x.up || []).join(', '))}" placeholder="늘어난 보장 (쉼표로)" /><input data-cf="${i}|n" style="margin-top:6px" value="${esc(x.n || '')}" placeholder="한 줄 설명" />
        <button class="btn small ghost" data-cdel="${i}" style="margin-top:6px">빼기</button></div>`).join('')}
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost" id="cAdd" style="flex:1">사례 추가</button><button class="btn" id="cSave" style="flex:2">저장</button></div></div>`;
      const read = () => box.querySelectorAll('[data-cf]').forEach(inp => { const [i, f] = inp.dataset.cf.split('|'); const v = inp.value.trim(); L[i][f] = f === 'up' ? v.split(',').map(y => y.trim()).filter(Boolean) : ['a', 'b'].includes(f) ? Number(v.replace(/\D/g, '')) || 0 : v; });
      box.querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => { read(); L.splice(+b.dataset.cdel, 1); draw(); });
      $('cAdd').onclick = () => { read(); L.push({ t: '', b: 0, a: 0, up: [], n: '' }); draw(); };
      $('cSave').onclick = async () => { read(); const v = L.filter(x => x.t); const { error } = await sb.from('branch_settings').upsert({ key: QK_CASES_KEY, value: v });
        if (error) return toast('저장 실패: ' + error.message); qkCases = null; toast(v.length ? '사례를 저장했어요' : '비워서 예시가 나가요'); };
    }; draw();
  }

  /* 고객 이름 누르면 이 화면 (계약 카드의 data-cust) */
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-cust]'); if (!t || !S.me || isSec() || !mine()) return;
    e.preventDefault(); e.stopPropagation(); open({ name: t.dataset.cust });
  }, true);

  return { open, close, renderTool, renderAgeToday, renderUsage, hit, insAge, nextSang, birthOf, quick, quickTick, quickBtn, casesEditor };
})();
