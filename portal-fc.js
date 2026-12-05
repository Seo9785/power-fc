// 고객용 '내 보험' 페이지 — FC 쪽 (초안 2026-12-05)
//  · '보장 보기'에서 '고객 페이지 보내기' → 이 폰에 있는 보장분석으로 요약(9가지 합계 + 이럴 때 얼마)을 만들어 암호화 저장(db/058 portal_publish)
//  · 계약 상세·병력·주민번호는 안 보냄. 고객 이름(표시용)과 합계만
//  · 고객은 자기 폰에서 링크 + 생년월일 6자리로 열고, 처음 열 때 동의해야 보장이 보임 (동의 없이 7일 지나면 자동 삭제)
(function (root) {
  const B = () => root.BOJANG;
  const mOf = (r) => (r && r.a != null ? r.a : 0);

  // 보장분석 고객(cu) → 고객 페이지 요약
  function summaryOf(cu, fcName, today) {
    const bj = B(), T = bj.build(cu).before, row = (k) => T.rows.find(x => x.item.k === k)?.total || {};
    const txt = (k) => row(k).text || '없음';
    const tiles = [
      { k: 'cancer', label: '암 진단', value: txt('cancer') },
      { k: 'brain', label: '뇌혈관 진단', value: txt('brain') },
      { k: 'heart', label: '심장(허혈성) 진단', value: txt('heart') },
      { k: 'surg', label: '수술(1~5종)', value: txt('surg') },
      { k: 'hosp', label: '입원 하루', value: txt('hosp') },
      { k: 'silbi', label: '실손 의료비', value: row('silbi').text || '없음' },
    ];
    const surg1 = mOf(row('surg')), cancer = mOf(row('cancer')), cSurg = mOf(row('cancerSurg')), brain = mOf(row('brain')), heart = mOf(row('heart')), hosp = mOf(row('hosp'));
    const silbi = row('silbi').text || '';
    const sil = silbi ? `실손(${silbi})으로 실제 낸 진료비의 일부를 따로 돌려받아요.` : '실손 의료비가 없어서 진료비는 따로 나오지 않아요.';
    const est = [
      { k: 'polyp', chip: '용종', label: '대장 용종 떼면', parts: [['수술비 (보통 1종)', surg1]], note: sil },
      { k: 'cancer', chip: '암', label: '암 진단 받으면', parts: [['암 진단비', cancer], ['암 수술비', cSurg]], note: '입원·통원 일당과 실손은 따로예요. 갑상선암 등 소액암은 적게 나올 수 있어요.' },
      { k: 'brain', chip: '뇌졸중', label: '뇌졸중 진단 받으면', parts: [['뇌혈관 진단비', brain]], note: '뇌출혈·뇌경색 등 진단명에 따라 달라요. 수술·입원은 따로예요.' },
      { k: 'heart', chip: '심근경색', label: '심근경색 진단 받으면', parts: [['허혈성 심장 진단비', heart]], note: '협심증·급성심근경색 등 진단명에 따라 달라요.' },
      { k: 'hosp5', chip: '입원 5일', label: '5일 입원하면', parts: [['입원 일당 × 5일', hosp * 5]], note: sil },
    ].map(e => ({ ...e, total: e.parts.reduce((s, p) => s + (p[1] || 0), 0) }));
    return {
      name: cu.name || '', fc: fcName || '', checked: today,
      count: T.cols.length, prem: T.premTotal,
      tiles, est: est.map(e => ({ ...e, parts: e.parts.filter(p => p[1] > 0) })),
    };
  }

  const LINK = (code) => location.origin + location.pathname.replace(/[^/]*$/, '') + 'my.html?c=' + code;
  const REF = (code) => location.origin + location.pathname.replace(/[^/]*$/, '') + 'my.html?r=' + code;

  root.PORTAL_FC = { summaryOf, LINK, REF };
})(typeof window !== 'undefined' ? window : globalThis);

// ── FC 화면: '보장 보기' → 고객 페이지 보내기 시트 (app.js 전역 sb·$·esc·toast·bjLoad·bjSave 사용) ──
(function (root) {
  const P = root.PORTAL_FC;
  const phoneFmt = (p) => String(p || '').replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  const ST = { new: '새 신청', contacted: '연락함', consulted: '상담함', closed: '끝' };
  let cur = null;

  async function open(cu) {
    cur = { cu, res: null, list: null, busy: false };
    let d = $('portalSheet'); if (!d) { d = document.createElement('div'); d.id = 'portalSheet'; d.className = 'mzc-sheet'; document.body.appendChild(d); document.body.style.overflow = 'hidden'; }
    draw(); load();
  }
  function close() { cur = null; $('portalSheet')?.remove(); document.body.style.overflow = ''; }
  async function load() {
    const { data, error } = await sb.rpc('portal_fc_list');
    if (!cur) return; cur.list = error ? { error: error.message } : data; draw();
  }
  async function publish() {
    const cu = cur.cu, birth = String(cu.birth6 || cu.birth || '').replace(/\D/g, '').slice(-6);
    if (birth.length !== 6) return toast('이 고객의 생년월일 6자리가 없어요. 보장분석에서 넣어 주세요');
    cur.busy = true; draw();
    const sum = P.summaryOf(cu, S.me?.name || '', new Date().toISOString().slice(0, 10));
    const { data, error } = await sb.rpc('portal_publish', { p_summary: sum, p_birth6: birth, p_id: cu.portalId || null });
    cur.busy = false;
    if (error) { toast(error.message); return draw(); }
    cu.portalId = data.id; cu.portalCode = data.code; bjSave();
    cur.res = data; draw(); load();
  }
  async function send() {
    const code = cur.res?.code || cur.cu.portalCode; if (!code) return;
    const url = P.LINK(code), nm = cur.cu.name || '';
    const text = `${nm}님, 담당 ${S.me?.name || ''} FC예요. 지금 가진 보험을 한눈에 볼 수 있게 정리해 두었어요. 생년월일 6자리로 열 수 있어요.`;
    try { if (navigator.share) { await navigator.share({ title: '내 보험', text, url }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('링크를 복사했어요. 고객 카톡에 붙여 넣어 주세요'); } catch { prompt('이 링크를 고객에게 보내 주세요', url); }
  }
  async function setStatus(id, st) {
    const { error } = await sb.rpc('portal_fc_referral_status', { p_id: id, p_status: st });
    if (error) return toast(error.message);
    const r = (cur.list?.referrals || []).find(x => x.id === id); if (r) r.status = st; draw();
  }
  function draw() {
    const d = $('portalSheet'); if (!d || !cur) return;
    const cu = cur.cu, has = !!(cur.res || cu.portalCode);
    const mine = (cur.list?.portals || []).find(x => x.id === cu.portalId);
    const refs = cur.list?.referrals || [];
    d.innerHTML = `<div class="mzc-top"><button class="mzc-back" id="ptX">이전</button><b>고객 페이지</b></div><div class="mzc-body">
      <div class="card"><b style="font-size:15px">${esc(cu.name)} 님 '내 보험' 페이지</b>
        <div class="muted" style="font-size:12.5px;margin-top:6px;line-height:1.6">고객이 자기 폰에서 링크를 열고 생년월일 6자리를 넣으면, 보장 9가지 합계와 '이럴 때 얼마'가 한 화면에 보여요. 계약 상세·병력은 안 보내요. 고객이 처음 열 때 동의해야 보이고, 7일 안에 동의하지 않으면 자동으로 지워져요.</div>
        ${has ? `<div style="font-size:13px;margin-top:10px">${mine ? (mine.consented ? '<b style="color:var(--ok)">고객 동의함</b>' + (mine.opened_at ? ' · 마지막으로 열어 봄 ' + esc(String(mine.opened_at).slice(5, 16).replace('T', ' ')) : '') : '<b>고객 동의 기다리는 중</b>') : ''}</div>` : ''}
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn${has ? ' ghost' : ''}" id="ptPub" style="flex:1"${cur.busy ? ' disabled' : ''}>${cur.busy ? '만드는 중' : has ? '지금 보장으로 고치기' : '고객 페이지 만들기'}</button>
          ${has ? '<button class="btn" id="ptSend" style="flex:1">카톡으로 보내기</button>' : ''}
        </div>
        <a class="btn ghost block" style="margin-top:8px;text-align:center;text-decoration:none" href="my.html?demo=1" target="_blank">고객 화면 예시 보기</a>
      </div>
      <div class="card"><b style="font-size:15px">소개로 들어온 신청 ${refs.length}건</b>
        <div class="muted" style="font-size:12px;margin-top:4px">지인이 직접 이름·번호를 넣고 동의한 신청이에요. 90일 뒤 자동으로 지워져요. 상담까지 하면 '상담함'을 눌러 주세요 (소개한 고객 랭킹 점수 +10).</div>
        ${cur.list?.error ? `<div class="muted" style="margin-top:8px">불러오지 못했어요: ${esc(cur.list.error)}</div>` : ''}
        ${refs.map(r => `<div style="border-top:1px solid var(--line);margin-top:10px;padding-top:10px">
          <div class="row-b"><b>${esc(r.name)} <span class="muted" style="font-weight:500">${esc(phoneFmt(r.phone))}</span></b><span class="tag">${ST[r.status] || ''}</span></div>
          <div class="muted" style="font-size:12px;margin-top:2px">${esc(r.from_name || '')} 님 소개 · ${esc(String(r.created_at).slice(5, 10).replace('-', '.'))}${r.memo ? ' · ' + esc(r.memo) : ''}</div>
          <div style="display:flex;gap:6px;margin-top:8px"><a class="btn small ghost" href="tel:${esc(r.phone)}">전화</a>${['contacted', 'consulted'].map(s => `<button class="btn small ${r.status === s ? '' : 'ghost'}" data-ptst="${s}" data-id="${esc(r.id)}">${ST[s]}</button>`).join('')}</div></div>`).join('')}
      </div>
      <div class="mzc-copy">© 2026 서정원. All rights reserved.</div></div>`;
    $('ptX').onclick = close; $('ptPub').onclick = publish;
    const s = $('ptSend'); if (s) s.onclick = send;
    d.querySelectorAll('[data-ptst]').forEach(b => b.onclick = () => setStatus(b.dataset.id, b.dataset.ptst));
  }
  P.open = open;
})(typeof window !== 'undefined' ? window : globalThis);
