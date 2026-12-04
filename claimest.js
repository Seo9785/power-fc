// 병원서류로 예상 보험금 — 서류에서 읽은 진료비·질병코드로 실손(세대별)과 보장분석 정액 담보의 예상액을 계산
// 계산은 폰 안에서만. 서류 글자 읽기만 AI(daily-notify claim_read)로 한 번 보내고, 서류·결과는 어디에도 저장하지 않음 (화면을 닫으면 지워짐)
// 계산은 '예상'일 뿐: 실제 지급액은 보험사 심사·약관·가입금액으로 정해짐
(function (root) {
  const PLACES = [['clinic', '의원'], ['hospital', '병원'], ['general', '종합병원'], ['tertiary', '상급종합병원'], ['pharmacy', '약국']];
  const PLACE_L = Object.fromEntries(PLACES);
  const KINDS = [['out', '외래(통원)'], ['in', '입원'], ['rx', '약국(처방조제)']];
  const KIND_L = Object.fromEntries(KINDS);
  const GENS = ['1세대', '2세대', '3세대', '4세대', '5세대'];
  const n0 = (v) => Math.max(0, Math.round(Number(v) || 0));
  const won = (v) => n0(v).toLocaleString('ko-KR');

  // 실손 세대 + 2세대 앞뒤(2015.9 표준형 바뀜). 가입일 'YYYY.MM.DD' 또는 'YYYY-MM-DD'
  function genOf(date) {
    const d = String(date || '').replace(/\./g, '-');
    if (!d) return '';
    if (d < '2009-10') return '1세대'; if (d < '2017-04') return '2세대'; if (d < '2021-07') return '3세대'; if (d < '2026-05-06') return '4세대'; return '5세대';
  }

  // ── 세대별 규칙 (돈은 원) ──
  //  inRate: 입원 자기부담률 [급여, 비급여], outFix: 통원 최소공제(병원 종류별), rxFix: 처방조제 최소공제,
  //  outRate: 통원 자기부담률 [급여, 비급여], outCap: 통원 1회 한도(가입금액 따라 다름 → 흔한 값), inSelfCap: 입원 자기부담 연간 상한
  //  확인: 서정원·보험사 약관으로 한 번 더 확인할 값
  const RULES = {
    '1세대': { label: '1세대 (~2009.9)', inRate: [0, 0], outFix: { clinic: 5000, hospital: 5000, general: 5000, tertiary: 5000 }, rxFix: 0, rxMerge: true, outRate: [0, 0], outCap: 100000,
      note: '1세대는 보험사·상품마다 달라요. 손보 기준(입원 전액, 통원 5천원 공제)으로 계산했어요. 생보 1세대는 보통 80%만 나와요.' },
    '2세대': { label: '2세대 (2009.10~2017.3)', inRate: [0.1, 0.1], outFix: { clinic: 10000, hospital: 15000, general: 20000, tertiary: 20000 }, rxFix: 8000, outRate: [0, 0], outCap: 250000, rxCap: 50000, inSelfCap: 2000000,
      note: '2015.9 이후 가입은 표준형(20%)·선택형(급여 10%·비급여 20%)으로 나뉘어 더 적게 나올 수 있어요.' },
    '2세대B': { label: '2세대 (2015.9~2017.3, 선택형)', inRate: [0.1, 0.2], outFix: { clinic: 10000, hospital: 15000, general: 20000, tertiary: 20000 }, rxFix: 8000, outRate: [0.1, 0.2], outCap: 250000, rxCap: 50000, inSelfCap: 2000000,
      note: '선택형(급여 10%·비급여 20%)으로 계산했어요. 표준형이면 20%라 조금 더 적어요.' },
    '3세대': { label: '3세대 (2017.4~2021.6)', inRate: [0.1, 0.2], outFix: { clinic: 10000, hospital: 15000, general: 20000, tertiary: 20000 }, rxFix: 8000, outRate: [0.1, 0.2], outCap: 250000, rxCap: 50000, inSelfCap: 2000000,
      special: { rate: 0.3, fix: 20000 },
      note: '도수·체외충격파·증식치료, 비급여 주사, MRI는 특약이라 30% 빼고 1회 2만원 이상 공제해요. 특약이 없으면 안 나와요.' },
    '4세대': { label: '4세대 (2021.7~2026.5)', inRate: [0.2, 0.3], outFix: { clinic: 10000, hospital: 10000, general: 20000, tertiary: 20000 }, rxMerge: true, outRate: [0.2, 0.3], outNonFix: 30000, outNonCap: 200000, inSelfCap: 2000000,
      note: '통원은 같은 날 외래와 약값을 합쳐 한 번만 공제해요. 비급여는 특약이 있어야 나와요. 직전 해 비급여 청구액에 따라 다음 해 보험료가 오를 수 있어요.' },
    '5세대': { label: '5세대 (2026.5.6~)', inRate: [0.2, null], outFix: { clinic: 10000, hospital: 10000, general: 20000, tertiary: 20000 },
      outGrRate: { clinic: 0.3, hospital: 0.4, general: 0.5, tertiary: 0.6 }, rxMerge: true, severe: { rate: 0.3, fix: 30000 }, mild: { rate: 0.5, fix: 50000 }, outNonCap: 200000, inSelfCapBig: 5000000,
      check: true,
      note: '5세대는 통원 급여 자기부담이 건강보험 본인부담률을 따라가고, 비급여는 중증(암·뇌·심장 산정특례 등) 30%, 비중증 50%예요. 공제금액·1회 한도는 상품 약관으로 한 번 더 확인해 주세요.' },
  };
  function ruleFor(gen, start) {
    if (gen === '2세대') { const d = String(start || '').replace(/\./g, '-'); if (d && d >= '2015-09') return { key: '2세대B', ...RULES['2세대B'] }; }
    return RULES[gen] ? { key: gen, ...RULES[gen] } : null;
  }

  // bills: [{ kind:'out'|'in'|'rx', place, date, cov(급여 본인부담 = 일부본인부담 본인부담금 + 전액본인부담), non(비급여), special(그중 도수·주사·MRI), severe(중증) }]
  // → { pay, lines:[{label, base, deduct, pay, why}], rule }
  function silson(gen, bills, start) {
    const R = ruleFor(gen, start); if (!R) return null;
    const list = (bills || []).map(b => ({ ...b, cov: n0(b.cov), non: n0(b.non), special: Math.min(n0(b.special), n0(b.non)) }));
    // 같은 날 외래 + 약국 합치기(4·5세대, 1세대)
    let visits = [];
    if (R.rxMerge) {
      const out = list.filter(b => b.kind === 'out');
      list.forEach(b => {
        if (b.kind !== 'rx') return visits.push({ ...b });
        const host = visits.find(v => v.kind === 'out' && v.date === b.date) || out.find(v => v.date === b.date);
        if (host && visits.includes(host)) { host.cov += b.cov; host.non += b.non; host.special += b.special; host.withRx = true; }
        else visits.push({ ...b, kind: 'out', place: 'clinic', rxOnly: true });
      });
      // 약국이 먼저 나온 경우 외래로 다시 합치기
      const merged = [];
      visits.forEach(v => { const h = merged.find(m => m.kind === 'out' && v.kind === 'out' && m.date && m.date === v.date && (m.rxOnly || v.rxOnly)); if (h) { h.cov += v.cov; h.non += v.non; h.special += v.special; h.withRx = true; if (!v.rxOnly) h.place = v.place; h.rxOnly = h.rxOnly && v.rxOnly; } else merged.push(v); });
      visits = merged;
    } else visits = list.map(b => ({ ...b }));

    const lines = []; let inSelf = 0;
    for (const v of visits) {
      const place = v.place && v.place !== 'pharmacy' ? v.place : 'clinic';
      const when = v.date ? v.date.slice(5).replace('-', '.') + ' ' : '';
      if (v.kind === 'in') {
        let gr = v.cov, nn = v.non, sp = 0, why = [];
        if (R.special && v.special) { sp = v.special; nn -= sp; }
        const nrate = R.key === '5세대' ? (v.severe ? R.severe.rate : R.mild.rate) : R.inRate[1];
        const self = gr * R.inRate[0] + nn * nrate;
        const spSelf = sp * (R.special ? R.special.rate : 0);
        let selfCapped = self;
        const cap = R.key === '5세대' ? (['general', 'tertiary'].includes(place) ? R.inSelfCapBig : null) : R.inSelfCap;
        if (cap && inSelf + self > cap) { selfCapped = Math.max(0, cap - inSelf); why.push(`자기부담 연 ${won(cap)}원 넘는 부분은 보험사가 내요`); }
        inSelf += selfCapped;
        const pay = gr + nn - selfCapped + (sp - spSelf);
        why.unshift(`급여 ${pct(R.inRate[0])}${nn || sp ? ` · 비급여 ${pct(nrate)}` : ''}${sp ? ` · 도수·주사·MRI ${pct(R.special.rate)}` : ''} 본인 부담`);
        lines.push({ label: `${when}입원 (${PLACE_L[place]})`, base: v.cov + v.non, deduct: Math.round(v.cov + v.non - pay), pay: Math.round(pay), why: why.join(' · ') });
        continue;
      }
      if (v.kind === 'rx' && !R.rxMerge) {
        const base = v.cov + v.non;
        const ded = Math.max(R.rxFix, Math.round(v.cov * R.outRate[0] + v.non * R.outRate[1]));
        const pay = Math.min(Math.max(0, base - ded), R.rxCap || Infinity);
        lines.push({ label: `${when}약국 (처방조제)`, base, deduct: base - pay, pay, why: `${won(R.rxFix)}원${R.outRate[0] ? ` 또는 ${pct(R.outRate[0])}·${pct(R.outRate[1])} 중 큰 금액` : ''} 공제${R.rxCap && base - ded > R.rxCap ? ` · 1회 한도 ${won(R.rxCap)}원` : ''}` });
        continue;
      }
      // 통원(외래)
      const fix = R.outFix[place] || 10000;
      const label = `${when}${v.rxOnly ? '약국 (처방조제)' : '통원'} (${v.rxOnly ? '처방' : PLACE_L[place]})${v.withRx ? ' + 약국' : ''}`;
      if (R.key === '4세대' || R.key === '5세대') {
        const grRate = R.key === '5세대' ? Math.max(0.2, R.outGrRate[place] || 0.3) : R.outRate[0];
        const grDed = v.cov ? Math.max(fix, Math.round(v.cov * grRate)) : 0;
        const grPay = Math.max(0, v.cov - grDed);
        let nnPay = 0, nnDed = 0, nnWhy = '';
        if (v.non) {
          const r = R.key === '5세대' ? (v.severe ? R.severe : R.mild) : { rate: R.outRate[1], fix: R.outNonFix };
          nnDed = Math.max(r.fix, Math.round(v.non * r.rate)); nnPay = Math.min(Math.max(0, v.non - nnDed), R.outNonCap);
          nnWhy = ` · 비급여 ${won(r.fix)}원 또는 ${pct(r.rate)} 중 큰 금액${R.key === '5세대' ? (v.severe ? '(중증)' : '(비중증)') : ''}${v.non - nnDed > R.outNonCap ? ` · 1회 한도 ${won(R.outNonCap)}원` : ''}`;
        }
        const pay = grPay + nnPay;
        lines.push({ label, base: v.cov + v.non, deduct: v.cov + v.non - pay, pay, why: `${v.cov ? `급여 ${won(fix)}원 또는 ${pct(grRate)} 중 큰 금액` : ''}${nnWhy}`.replace(/^ · /, '') + ' 공제' });
        continue;
      }
      let base = v.cov + v.non, sp = 0, spPay = 0, spWhy = '';
      if (R.special && v.special) { sp = v.special; base -= sp; const d = Math.max(R.special.fix, Math.round(sp * R.special.rate)); spPay = Math.max(0, sp - d); spWhy = ` · 도수·주사·MRI ${won(R.special.fix)}원 또는 30% 중 큰 금액 공제`; }
      const rateDed = Math.round(v.cov * R.outRate[0] + Math.max(0, v.non - sp) * R.outRate[1]);
      const ded = base ? Math.max(fix, rateDed) : 0;
      const pay0 = Math.max(0, base - ded);
      const pay = Math.min(pay0, R.outCap || Infinity) + spPay;
      lines.push({ label, base: v.cov + v.non, deduct: v.cov + v.non - pay, pay, why: `${won(fix)}원${R.outRate[0] ? ` 또는 급여 ${pct(R.outRate[0])}·비급여 ${pct(R.outRate[1])} 중 큰 금액` : ''} 공제${pay0 > (R.outCap || Infinity) ? ` · 1회 한도 ${won(R.outCap)}원` : ''}${spWhy}` });
    }
    return { pay: lines.reduce((t, l) => t + l.pay, 0), lines, rule: R };
  }
  const pct = (r) => Math.round(r * 100) + '%';

  // ── 질병코드로 정액 담보 고르기 ──
  const isCancer = (c) => /^C(?:[0-6]\d|7[0-24-9]|8\d|9[0-7])/.test(c) && !/^C44/.test(c);   // C73 갑상선·C44 피부는 유사암
  const isSmallCancer = (c) => /^C73|^C44|^D0\d|^D3[7-9]|^D4[0-8]/.test(c);
  const isBrain = (c) => /^I6\d/.test(c);
  const isHeart = (c) => /^I2[0-5]/.test(c);

  // ctx: { codes:[], surgery:bool, surgeryName, inDays, firstDx:bool, targeted:bool }
  // contracts: 보장분석 계약 [{ins, kind, product, cov, start, ...}]  (cov 값 = 만원)
  //  → { items:[{ins, product, label, min, max, why, check}], silbi:[{ins, product, gen, start}] }
  function fixedPays(ctx, contracts, BOJANG) {
    const codes = (ctx.codes || []).map(c => String(c).toUpperCase());
    const has = (f) => codes.some(f);
    const amt = (v, s) => { if (v == null) return null; const o = typeof v === 'object' ? v : { a: v }; const m = BOJANG ? BOJANG.man(o[s || 'a']) : Number(o[s || 'a']); return m && m > 0 ? m : null; };
    const items = [], silbi = [], more = [];
    for (const c of contracts || []) {
      const cov = c.cov || {}, life = c.kind === 'life';
      const push = (label, min, max, why, check) => items.push({ ins: c.ins || '', product: c.product || '', label, min: Math.round(min * 10000), max: Math.round((max == null ? min : max) * 10000), why, check: !!check });
      if (cov.silbi) silbi.push({ ins: c.ins || '', product: c.product || '', gen: (cov.silbi.a || cov.silbi || '').toString().match(/[1-5]세대/)?.[0] || genOf(c.start), start: c.start || '' });
      const cancer = has(isCancer), small = has(isSmallCancer);
      if ((cancer || small) && amt(cov.cancer)) {
        if (cancer && ctx.firstDx !== false) push('암진단비', amt(cov.cancer), null, '처음 암으로 진단받았을 때 한 번 (가입 후 90일 안·1~2년 안 50% 감액 계약이 많아요)', true);
        else if (small) push('유사암 진단비', 0, amt(cov.cancer) * 0.2, '갑상선·제자리·경계성 종양·기타피부암은 보통 가입금액의 10~20%예요', true);
      }
      if ((cancer || small) && ctx.surgery && amt(cov.cancerSurg, 'a')) push('암수술비', amt(cov.cancerSurg, 'a'), null, '암 치료 목적 수술' + (small ? ' · 유사암은 줄어들 수 있어요' : ''), small);
      if ((cancer || small) && ctx.targeted && amt(cov.cancerSurg, 'b')) push('표적항암치료비', amt(cov.cancerSurg, 'b'), null, '표적항암약물 치료를 받았을 때', true);
      if ((cancer || small) && ctx.inDays && amt(cov.cancerHosp, 'a')) push(`암입원 일당 ${ctx.inDays}일`, amt(cov.cancerHosp, 'a') * ctx.inDays, null, `일당 ${BOJANG ? BOJANG.fmt(amt(cov.cancerHosp, 'a')) : amt(cov.cancerHosp, 'a') + '만'}원 × ${ctx.inDays}일`, false);
      if (has(isBrain) && amt(cov.brain)) push('뇌혈관 진단비', amt(cov.brain), null, '뇌혈관질환(I60~I69) 진단 · 처음 진단 때 한 번', true);
      if (has(isHeart) && amt(cov.heart)) push('허혈성 심장질환 진단비', amt(cov.heart), null, '허혈성 심장질환(I20~I25) 진단 · 처음 진단 때 한 번', true);
      if (life && ctx.surgery && cov.surg) {
        const o = typeof cov.surg === 'object' ? cov.surg : { b: cov.surg }; const lo = amt(o, 'a'), hi = amt(o, 'b');
        if (lo || hi) push('일반 수술비 (1~5종)', lo || 0, hi || lo, `수술 종류(1~5종)에 따라 달라요${ctx.surgeryName ? ' · ' + ctx.surgeryName : ''} — 보험사 수술 분류표 확인`, true);
      }
      if (life && ctx.inDays && amt(cov.hosp)) {
        const d = amt(cov.hosp); const pay = Math.max(0, ctx.inDays - 3);
        push(`일반 입원 일당`, d * pay, d * ctx.inDays, `일당 ${BOJANG ? BOJANG.fmt(d) : d + '만'}원 · 4일째부터 주는 계약이면 ${pay}일, 1일째부터면 ${ctx.inDays}일`, true);
      }
    }
    if (ctx.surgery) more.push('질병·상해 수술비, 종수술비(손보)는 보장분석표 9가지에 없어서 계산하지 않았어요. 해당 계약이 있으면 보험사에 확인해 주세요.');
    if (codes.some(c => /^S\d|^T\d/.test(c))) more.push('상해(S·T 코드)는 골절진단비·상해수술비·상해입원일당 담보가 있는지 확인해 주세요.');
    return { items, silbi, more };
  }

  // AI가 읽은 서류 종류 이름
  const DOC_L = { bill: '진료비 영수증', rx: '약제비 영수증', detail: '진료비 세부내역서', dx: '진단서·소견서', surg: '수술확인서', stay: '입퇴원확인서', script: '처방전', visit: '진료(통원)확인서', etc: '기타 서류' };

  // 고객에게 보낼 안내 (병명·코드·이름 없이 금액만)
  function shareText(r) {
    const L = ['[보험금 예상 안내]', ''];
    if (r.silson) L.push(`실손: 약 ${won(r.silson)}원`);
    r.fixed.forEach(i => L.push(`${i.label}: ${i.min === i.max ? '약 ' + won(i.min) : won(i.min) + '~' + won(i.max)}원`));
    L.push('', `합계: ${r.min === r.max ? '약 ' + won(r.min) : '약 ' + won(r.min) + '~' + won(r.max)}원`, '', '서류 기준으로 계산한 예상 금액이에요. 실제 지급액은 보험사 심사 후 정해져요.');
    return L.join('\n');
  }

  root.CLAIMEST = { PLACES, PLACE_L, KINDS, KIND_L, GENS, RULES, genOf, ruleFor, silson, fixedPays, DOC_L, shareText, isCancer, isSmallCancer, isBrain, isHeart };
})(typeof window !== 'undefined' ? window : globalThis);
