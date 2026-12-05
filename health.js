// 건강e음 '기본진료정보' PDF → 진료 목록 → 고지사항 정리
// 모든 처리는 폰(브라우저) 안에서만. 서버로 보내거나 저장하지 않음.
(function (root) {
  const COLS = [ // 표 칸의 가로 위치(pt) — 건강e음 PDF 기준
    ['no', 0, 55], ['date', 55, 120], ['place', 120, 180], ['dept', 180, 220], ['type', 220, 245],
    ['code', 245, 288], ['name', 288, 335], ['days', 335, 356], ['total', 356, 430], ['covered', 430, 505], ['paid', 505, 600],
  ];
  const colOf = (x) => (COLS.find(([, a, b]) => x >= a && x < b) || [null])[0];
  const num = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;

  // pages: [[{str, x, y}]] (y는 위에서부터)
  function parse(pages) {
    const rows = [];
    for (const items of pages) {
      const anchors = items.filter(t => colOf(t.x) === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(t.str.trim())).sort((a, b) => a.y - b.y);
      if (!anchors.length) continue;
      const headerY = Math.min(...anchors.map(a => a.y)) - 32;
      const recs = anchors.map(a => ({ y: a.y, date: a.str.trim(), parts: {} }));
      const footY = Math.max(...anchors.map(a => a.y)) + 45;
      for (const t of items) {
        const c = colOf(t.x); const s = t.str.trim();
        if (!c || c === 'date' || !s || t.y < headerY || t.y > footY) continue;
        let best = null, bd = 1e9;
        for (const r of recs) { const dd = Math.abs(r.y - t.y); if (dd < bd) { bd = dd; best = r; } }
        if (!best || bd > 45) continue;
        (best.parts[c] = best.parts[c] || []).push({ s, x: t.x, y: t.y });
      }
      for (const r of recs) {
        const join = (c, sep) => (r.parts[c] || []).sort((a, b) => a.y - b.y || a.x - b.x).map(p => p.s).join(sep);
        const codeRaw = join('code', '').replace(/\s/g, '');
        const rawName = join('name', '').replace(/\s+/g, '');
        const segs = rawName.split(/(?=\((?:양방|한방)\))/).filter(x => /^\((양방|한방)\)/.test(x));
        const name = (segs.sort((a, b) => b.length - a.length)[0] || rawName).replace(/^\((양방|한방)\)/, '');
        rows.push({
          date: r.date, place: join('place', ''), dept: join('dept', ''), type: join('type', '') || '외래',
          codeRaw, code: kcd(codeRaw), name, days: num(join('days', '')) || 1,
          total: num(join('total', '')), paid: num(join('paid', '')),
          pharmacy: /약국/.test(join('place', '')), oriental: /^B/.test(codeRaw) || /한의원|한방/.test(join('place', '')),
        });
      }
    }
    // 같은 날 같은 곳 중복 제거
    const seen = new Set();
    return rows.filter(r => { const k = r.date + r.place + r.codeRaw + r.total; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  // 'AK0401' → 'K04.01', 'AS3350' → 'S33.50'
  function kcd(raw) {
    const m = String(raw || '').toUpperCase().match(/^[AB]?([A-Z]\d{2})(\d*)/);
    if (!m) return '';
    return m[1] + (m[2] ? '.' + m[2] : '');
  }

  // 고지에서 자주 묻는 중대 질병 (질병코드 앞자리 기준)
  const MAJOR = [
    ['암', c => /^C\d/.test(c) || /^D0[0-9]/.test(c)],
    ['뇌졸중(뇌출혈·뇌경색)', c => /^I6[0-4]/.test(c)],
    ['심근경색', c => /^I2[12]/.test(c)],
    ['협심증', c => /^I20/.test(c)],
    ['심장판막증', c => /^I0[5-8]/.test(c) || /^I3[4-9]/.test(c)],
    ['간경화', c => /^K74/.test(c) || /^K70\.3/.test(c)],
    ['고혈압', c => /^I1[0-5]/.test(c)],
    ['당뇨병', c => /^E1[0-4]/.test(c)],
    ['에이즈(HIV)', c => /^B2[0-4]/.test(c)],
  ];
  const daysAgo = (base, d) => Math.round((new Date(base) - new Date(d)) / 864e5);

  function analyze(rows, base) {
    base = base || new Date().toISOString().slice(0, 10);
    const within = (d, n) => { const a = daysAgo(base, d); return a >= 0 && a <= n; };
    const med = rows.filter(r => r.code); // 상병코드 없는 줄('$')은 제외
    // 질병(코드 앞 3자리)별 묶음
    const groups = {};
    for (const r of med) {
      const k = r.code.slice(0, 3);
      const g = groups[k] = groups[k] || { key: k, name: r.name, codes: new Set(), visits: [], places: new Set() };
      g.codes.add(r.code); g.visits.push(r); g.places.add(r.place);
      g.names = g.names || {}; if (r.name) g.names[r.name] = (g.names[r.name] || 0) + 1;
    }
    const list = Object.values(groups).map(g => {
      const v = g.visits.sort((a, b) => a.date.localeCompare(b.date));
      const visitDays = [...new Set(v.filter(x => !x.pharmacy).map(x => x.date))];
      const pharmDays = [...new Set(v.filter(x => x.pharmacy).map(x => x.date))];
      const inpatient = v.filter(x => /입원/.test(x.type));
      const last = v[v.length - 1].date, first = v[0].date;
      const major = (MAJOR.find(([, f]) => f(g.key + (g.codes.values().next().value || '').slice(3))) || [null])[0];
      // 같은 질병으로 5년 안에 '7일 이상 치료(통원 7회 이상)' 여부 (대략: 병·의원 내원일수 합계)
      const visits5y = v.filter(x => !x.pharmacy && within(x.date, 365 * 5));
      // '계속하여 7일 이상 치료' — 30일 넘게 끊기면 새 치료로 보고, 한 번의 치료 기간 중 내원일수 합계의 최댓값
      let treatDays5y = 0, run = 0, prev = null;
      for (const x of visits5y) { if (prev && daysAgo(x.date, prev) > 30) run = 0; run += (x.days || 1); prev = x.date; treatDays5y = Math.max(treatDays5y, run); }
      const nm = Object.entries(g.names || {}).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0];
      return {
        key: g.key, name: nm ? nm[0] : '', codes: [...g.codes], first, last, places: [...g.places], visits: v,
        visitCount: visitDays.length, pharmCount: pharmDays.length, inpatient: inpatient.length,
        paid: v.reduce((a, x) => a + x.paid, 0), total: v.reduce((a, x) => a + x.total, 0), maxTotal: Math.max(...v.map(x => x.total)),
        major, oriental: v.every(x => x.oriental),
        in3m: v.some(x => within(x.date, 90)), in1y: v.some(x => within(x.date, 365)), in5y: v.some(x => within(x.date, 365 * 5)),
        inpatient5y: inpatient.some(x => within(x.date, 365 * 5)),
        treat7: treatDays5y >= 7, treatDays5y,
        repeat1y: v.filter(x => !x.pharmacy && within(x.date, 365)).length >= 2,
        bigCost5y: v.some(x => within(x.date, 365 * 5) && !x.pharmacy && x.total >= 300000),
      };
    }).sort((a, b) => b.last.localeCompare(a.last));
    return {
      base, rows, list,
      q3m: list.filter(g => g.in3m),
      q1y: list.filter(g => g.repeat1y),
      q5y: list.filter(g => g.inpatient5y || g.treat7 || g.bigCost5y),
      major: list.filter(g => g.major && g.in5y),
      simple: { // 간편고지 3·N·5 참고
        inpatient3m: list.filter(g => g.in3m && g.inpatient > 0),
        inpatientN: list.filter(g => g.inpatient5y),
        major5y: list.filter(g => g.major && /암|뇌졸중|심근경색|협심증|심장판막증|간경화/.test(g.major) && g.in5y),
      },
    };
  }
  // ── 질병 분류 → 담보별 영향 (플랜 조언용, 참고) ──
  // cov: cancer 암 / brain 뇌 / heart 심장 / silson 실손 / surg 질병수술·입원 / injury 상해·골절 / dental 치아
  // 값: 0 무관, 1 부위 부담보·할증 가능, 2 거절·간편심사 필요 수준
  const CATS = [
    { id: 'cancer', label: '암·악성종양', test: c => /^C/.test(c) || /^D0[0-9]/.test(c) || /^D3[7-9]|^D4[0-8]/.test(c), part: '해당 암', cov: { cancer: 2, brain: 1, heart: 1, silson: 2, surg: 2, injury: 0, dental: 0 } },
    { id: 'thyroid', label: '갑상선 결절·질환', test: c => /^E0[0-7]/.test(c) || /^D34/.test(c), part: '갑상선', cov: { cancer: 1, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'benign', label: '양성종양·물혹', test: c => /^D1[0-9]|^D2[0-9]|^D3[0-6]/.test(c) || /^N6[0-4]/.test(c) || /^N83/.test(c), part: '해당 부위', cov: { cancer: 1, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'stroke', label: '뇌혈관질환', test: c => /^I6[0-9]/.test(c) || /^G4[56]/.test(c), part: '뇌혈관', cov: { cancer: 0, brain: 2, heart: 1, silson: 2, surg: 2, injury: 0, dental: 0 } },
    { id: 'ihd', label: '허혈성 심장질환(협심증·심근경색)', test: c => /^I2[0-5]/.test(c), part: '심장', cov: { cancer: 0, brain: 1, heart: 2, silson: 2, surg: 2, injury: 0, dental: 0 } },
    { id: 'heart', label: '기타 심장질환(부정맥·판막 등)', test: c => /^I0[5-9]|^I[3-5][0-9]/.test(c), part: '심장', cov: { cancer: 0, brain: 1, heart: 2, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'htn', label: '고혈압', test: c => /^I1[0-5]/.test(c), part: '', cov: { cancer: 0, brain: 1, heart: 1, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'dm', label: '당뇨병', test: c => /^E1[0-4]/.test(c), part: '', cov: { cancer: 0, brain: 1, heart: 1, silson: 2, surg: 1, injury: 0, dental: 0 } },
    { id: 'lipid', label: '고지혈증', test: c => /^E78/.test(c), part: '', cov: { cancer: 0, brain: 1, heart: 1, silson: 0, surg: 0, injury: 0, dental: 0 } },
    { id: 'liver', label: '간질환(간염·간경화)', test: c => /^K7[0-7]/.test(c) || /^B1[5-9]/.test(c), part: '간', cov: { cancer: 1, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'kidney', label: '신장질환', test: c => /^N0[0-9]|^N1[0-9]/.test(c), part: '신장', cov: { cancer: 0, brain: 1, heart: 1, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'mental', label: '정신건강(우울·불안 등)', test: c => /^F/.test(c), part: '', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'neuro', label: '신경계(간질·파킨슨 등)', test: c => /^G(?!4[3-4])/.test(c), part: '', cov: { cancer: 0, brain: 1, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'dental', label: '치아·잇몸', test: c => /^K0[0-9]|^K1[0-4]/.test(c) || /^S02\.5/.test(c), part: '치아', cov: { cancer: 0, brain: 0, heart: 0, silson: 0, surg: 0, injury: 0, dental: 1 } },
    { id: 'spine', label: '척추(허리·목 디스크·염좌)', test: c => /^M4[0-9]|^M5[0-4]/.test(c) || /^S(13|23|33)/.test(c) || /^S(12|22|32)/.test(c), part: '척추(목·허리)', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 1, dental: 0 } },
    { id: 'joint', label: '관절·근육(무릎·어깨 등)', test: c => /^M/.test(c), part: '해당 관절', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 1, dental: 0 } },
    { id: 'injury', label: '외상(골절·타박·염좌)', test: c => /^[ST]/.test(c), part: '다친 부위', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 0, injury: 1, dental: 0 } },
    { id: 'asthma', label: '천식·만성 호흡기', test: c => /^J4[0-7]/.test(c), part: '호흡기', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'gi', label: '위·장 질환(궤양·용종 등)', test: c => /^K2[0-8]|^K5[0-1]|^K6[2-3]|^K8[0-7]/.test(c), part: '해당 장기', cov: { cancer: 1, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'women', label: '자궁·유방·비뇨생식', test: c => /^N[2-9]/.test(c) || /^O/.test(c), part: '해당 부위', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } },
    { id: 'mild', label: '가벼운 급성 질환(감기·비염·장염·결막염 등)', test: c => /^J0[0-6]|^J2[0-2]|^J3[0-1]|^J3[2-9]|^H[0-5]|^H6[0-9]|^K29|^K30|^K52|^A0|^L|^R|^Z|^B0|^K21|^G4[34]|^J1/.test(c), part: '', cov: { cancer: 0, brain: 0, heart: 0, silson: 0, surg: 0, injury: 0, dental: 0 } },
  ];
  const COVS = [['cancer', '암 진단비'], ['brain', '뇌혈관·뇌졸중 진단비'], ['heart', '허혈성 심장·심근경색 진단비'], ['silson', '실손의료비'], ['surg', '질병 수술비·입원일당'], ['injury', '상해·골절'], ['dental', '치아보험']];
  function catOf(code) { return CATS.find(c => c.test(code)) || { id: 'etc', label: '기타 질환', part: '해당 부위', cov: { cancer: 0, brain: 0, heart: 0, silson: 1, surg: 1, injury: 0, dental: 0 } }; }

  // 일반심사에서 고지하게 되는 질병 (표준 계약 전 알릴 의무 질문 기준)
  function generalList(a) {
    const set = new Map();
    const add = (g, why) => { const e = set.get(g.key) || { g, why: [] }; if (!e.why.includes(why)) e.why.push(why); set.set(g.key, e); };
    a.q3m.forEach(g => add(g, '3개월 내 진료'));
    a.q1y.forEach(g => add(g, '1년 내 재검사 여부 확인'));
    a.list.filter(g => g.inpatient5y).forEach(g => add(g, '5년 내 입원'));
    a.list.filter(g => g.treat7 && g.in5y).forEach(g => add(g, '5년 내 7일↑ 치료'));
    a.list.filter(g => g.bigCost5y).forEach(g => add(g, '수술 여부 확인'));
    a.major.forEach(g => add(g, '10대 질병'));
    return [...set.values()];
  }
  // 간편심사 3·N·5 — N(년)별 통과 여부
  function simpleCheck(a) {
    const base = a.base; const inN = (d, y) => { const x = daysAgo(base, d); return x >= 0 && x <= 365 * y; };
    const q1 = a.list.filter(g => g.in3m && g.inpatient > 0);
    const q1check = a.list.filter(g => g.in3m && !g.inpatient);
    const q3 = a.list.filter(g => g.major && /암|뇌졸중|심근경색|협심증|심장판막증|간경화/.test(g.major) && g.in5y);
    const types = [10, 5, 3, 2, 1, 0].map(n => {
      const inp = n ? a.list.filter(g => g.visits.some(v => /입원/.test(v.type) && inN(v.date, n))) : [];
      const surg = n ? a.list.filter(g => g.visits.some(v => !v.pharmacy && v.total >= 300000 && inN(v.date, n)) && !inp.includes(g)) : [];
      const fail = q1.length || q3.length || inp.length;
      return { n, label: `3.${n}.5`, inp, surg, status: fail ? 'no' : (surg.length || q1check.length) ? 'check' : 'ok' };
    });
    return { q1, q1check, q3, types };
  }
  // 담보별 영향 + 조언
  function planAdvice(a) {
    const rel = a.list.filter(g => g.in5y);
    const items = rel.map(g => ({ g, cat: catOf(g.key + (g.codes[0] || '').slice(3)) }));
    const covs = COVS.map(([k, label]) => {
      const hit = items.filter(x => x.cat.cov[k] > 0);
      const lvl = Math.max(0, ...hit.map(x => x.cat.cov[k]));
      return { k, label, lvl, hit };
    });
    const cats = {}; for (const x of items) { (cats[x.cat.id] = cats[x.cat.id] || { cat: x.cat, gs: [] }).gs.push(x.g); }
    const sc = simpleCheck(a); const gl = generalList(a);
    const hard = covs.filter(c => c.lvl === 2);
    const tips = [];
    const ccc = covs.filter(c => ['cancer', 'brain', 'heart'].includes(c.k));
    const free = ccc.filter(c => c.lvl === 0).map(c => c.label.replace(' 진단비', ''));
    if (!gl.length) tips.push('알릴 병력이 없어요 → <b>일반심사(표준체)</b>로 가입하면 보험료가 가장 저렴해요.');
    else if (!hard.length) {
      tips.push(`고지할 병력은 있지만 <b>무거운 병력은 없어요</b> → 간편심사(유병자)보다 <b>일반심사로 고지하고 받는 쪽</b>이 보험료가 저렴해요.`);
      if (free.length === 3) tips.push('<b>암·뇌·심 진단비는 이 병력들과 무관</b>해요 → 핵심 진단비는 그대로 표준체로 설계하면 돼요.');
      else if (free.length) tips.push(`<b>${free.join('·')}</b> 진단비는 이 병력과 무관해요.`);
    } else {
      tips.push(`<b>${hard.map(c => c.label).join(', ')}</b>은(는) 일반심사에서 거절·제한될 수 있어요 → 해당 담보는 <b>간편심사 상품</b>으로 설계하는 걸 검토해 주세요.`);
    }
    for (const { cat, gs } of Object.values(cats)) {
      if (cat.id === 'mild') { tips.push(`<b>${gs.map(g => g.name || g.key).slice(0, 3).join(', ')}</b> 같은 가벼운 급성 질환은 고지는 하되 완치됐으면 대부분 <b>조건 없이 승낙</b>돼요.`); continue; }
      const aff = COVS.filter(([k]) => cat.cov[k] === 1).map(([, l]) => l);
      const none = COVS.filter(([k]) => ['cancer', 'brain', 'heart'].includes(k) && cat.cov[k] === 0).map(([, l]) => l.replace(' 진단비', '').replace('허혈성 심장·', ''));
      if (cat.id === 'spine') tips.push(`<b>허리·목(척추) 병력</b> → 암·뇌·심 진단비와는 상관없어요. 실손·수술·입원·상해 담보에서 <b>척추 부위 부담보</b>(보통 1~5년, 기간 지나면 보장)가 붙을 수 있어요. 최근 치료가 끝났으면 완치 확인서로 부담보 없이 받는 경우도 있어요.`);
      else if (cat.id === 'dental') tips.push('<b>치아 치료 이력</b> → 치아보험만 영향(해당 치아 감액·부담보)이고 암·뇌·심·실손과는 상관없어요.');
      else if (aff.length) tips.push(`<b>${cat.label}</b> → ${aff.join(', ')}에서 ${cat.part ? `<b>${cat.part} 부담보</b>나 ` : ''}할증이 붙을 수 있어요${none.length ? ` (${none.join('·')} 진단비와는 무관)` : ''}.`);
    }
    const best = sc.types.find(t => t.status === 'ok') || sc.types.find(t => t.status === 'check');
    if (gl.length && hard.length && best) tips.push(`간편심사로 간다면 <b>${best.label}</b> 유형부터 들어갈 수 있어요 (N이 클수록 보험료가 저렴).`);
    if (a.q3m.length) tips.push(`<b>최근 3개월 안 진료</b>(${a.q3m.map(g => g.name || g.key).slice(0, 3).join(', ')})가 있어요. 치료가 끝났으면 <b>완치 후 가입</b>하거나, 3개월이 지난 뒤 가입하면 고지 항목이 줄어요.`);
    return { covs, tips, cats: Object.values(cats) };
  }

  // 건강e음 PDF는 한글을 '실제 글자(ActualText)'로만 담고 있어서, 본문 스트림에서 순서대로 꺼낸다
  function pdfLiteral(src, i) { // src[i] === '(' 부터 문자열을 읽어 바이트 배열로
    const out = []; let depth = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '\\') { const n = src[++i];
        const map = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
        if (n in map) out.push(map[n]);
        else if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(src[i + 1])) o += src[++i]; out.push(parseInt(o, 8) & 255); }
        continue; }
      if (c === '(') { if (depth++ > 0) out.push(40); continue; }
      if (c === ')') { if (--depth === 0) return [out, i]; out.push(41); continue; }
      out.push(src.charCodeAt(i) & 255);
    }
    return [out, i];
  }
  function utf16(bytes) { let s = ''; let k = (bytes[0] === 0xfe && bytes[1] === 0xff) ? 2 : 0; for (; k + 1 < bytes.length; k += 2) s += String.fromCharCode((bytes[k] << 8) | bytes[k + 1]); return s; }
  async function inflate(u8) {
    if (typeof DecompressionStream !== 'undefined') { const ds = new DecompressionStream('deflate'); const r = new Response(new Blob([u8]).stream().pipeThrough(ds)); return new Uint8Array(await r.arrayBuffer()); }
    return new Uint8Array(require('zlib').inflateSync(Buffer.from(u8)));
  }
  async function actualTexts(buf, PDFLib, password) {
    const doc = await PDFLib.PDFDocument.load(buf, password ? { password } : { ignoreEncryption: true });
    const res = [];
    for (const page of doc.getPages()) {
      const c = page.node.Contents(); const arr = c ? (c.asArray ? c.asArray() : [c]) : [];
      let text = '';
      for (const ref of arr) {
        const st = doc.context.lookup(ref);
        let bytes = st.contents; const filt = st.dict.get(PDFLib.PDFName.of('Filter'));
        if (filt && String(filt).includes('FlateDecode')) bytes = await inflate(bytes);
        for (let k = 0; k < bytes.length; k += 65536) text += String.fromCharCode.apply(null, bytes.subarray(k, k + 65536));
      }
      const list = []; const re = /ActualText\s*\(/g; let m;
      while ((m = re.exec(text))) { const [b, end] = pdfLiteral(text, m.index + m[0].length - 1); list.push(utf16(b)); re.lastIndex = end; }
      res.push(list);
    }
    return res;
  }
  // password: 건강e음 원본 암호(생년월일 8자리). 틀리거나 없으면 err.code = 'NEED_PW' | 'BAD_PW'
  async function readPdf(buf, pdfjsLib, cMapUrl, PDFLib, password) {
    const copy = buf.slice ? buf.slice(0) : buf;
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: buf, password: password || undefined, cMapUrl: cMapUrl || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/', cMapPacked: true }).promise; }
    catch (e) {
      if (e && e.name === 'PasswordException') { const err = new Error(e.code === 2 ? '암호가 맞지 않아요' : '암호가 걸린 PDF예요'); err.code = e.code === 2 ? 'BAD_PW' : 'NEED_PW'; throw err; }
      throw e;
    }
    let acts = null;
    if (PDFLib) { try { acts = await actualTexts(copy, PDFLib, password); } catch (_) { acts = null; } }
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i); const vp = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const q = acts ? acts[i - 1].slice() : [];
      const fix = (str) => q.length ? str.replace(/[\uffff\u0000]/g, () => q.length ? q.shift() : '') : str;
      pages.push(tc.items.filter(it => it.str !== undefined).map(it => ({ str: fix(it.str), x: it.transform[4], y: vp.height - it.transform[5], w: it.width || 0 })).filter(it => it.str.trim()));
    }
    return pages;
  }

  // ── 스캔본(캠스캐너·사진 PDF) — 표 격자를 찾아 칸마다 글자 인식(OCR). 전부 폰 안에서만 ──
  const SCOLS = ['no', 'date', 'place', 'dept', 'type', 'code', 'name', 'days', 'total', 'covered', 'paid'];
  function groupLines(flags, gap) {
    const out = []; let s = -1;
    for (let i = 0; i <= flags.length; i++) { if (i < flags.length && flags[i]) { if (s < 0) s = i; } else if (s >= 0) { out.push([s, i - 1]); s = -1; } }
    const m = []; for (const g of out) { const l = m[m.length - 1]; if (l && g[0] - l[1] <= gap) l[1] = g[1]; else m.push(g.slice()); }
    return m;
  }
  function gridOf(gray, W, H) {
    const dark = (v) => v < 140;
    const rf = new Array(H);
    for (let y = 0; y < H; y++) { let c = 0; for (let x = 0; x < W; x++) if (dark(gray[y * W + x])) c++; rf[y] = c > W * 0.55; }
    const ys = groupLines(rf, 2); if (ys.length < 3) return null;
    const y0 = ys[0][0], y1 = ys[ys.length - 1][1];
    const cf = new Array(W);
    for (let x = 0; x < W; x++) { let c = 0; for (let y = y0; y <= y1; y++) if (dark(gray[y * W + x])) c++; cf[x] = c > (y1 - y0) * 0.8; }
    return { ys, xs: groupLines(cf, 2) };
  }
  async function scanPage(cv, makeCanvas, ocr) {
    const W = cv.width, H = cv.height, sx = cv.getContext('2d');
    const d = sx.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) g[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0;
    const grid = gridOf(g, W, H);
    if (!grid || grid.xs.length !== 12) return null;          // 건강e음 표(11칸)가 아님
    const recs = [];
    for (let r = 1; r < grid.ys.length - 1; r++) {             // 0번 줄은 머리글
      const top = grid.ys[r][1] + 3, bot = grid.ys[r + 1][0] - 3; if (bot - top < 10) continue;
      const rec = {};
      for (let c = 0; c < 11; c++) {
        const L = grid.xs[c][1] + 3, R = grid.xs[c + 1][0] - 3, w = R - L, h = bot - top; if (w < 4) continue;
        const im = sx.getImageData(L, top, w, h), tmp = makeCanvas(w, h), tx = tmp.getContext('2d'), o = tx.createImageData(w, h);
        let ink = 0;
        for (let i = 0; i < w * h; i++) { const v = (im.data[i * 4] * 0.3 + im.data[i * 4 + 1] * 0.59 + im.data[i * 4 + 2] * 0.11) < 150 ? 0 : 255; if (!v) ink++; o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = v; o.data[i * 4 + 3] = 255; }
        if (ink < 8) { rec[SCOLS[c]] = ''; continue; }           // 빈칸
        tx.putImageData(o, 0, 0);
        const k = 2, big = makeCanvas(w * k + 20, h * k + 20), bx = big.getContext('2d');
        bx.fillStyle = '#fff'; bx.fillRect(0, 0, big.width, big.height); bx.drawImage(tmp, 10, 10, w * k, h * k);
        rec[SCOLS[c]] = String(await ocr(big, SCOLS[c]) || '').trim();
      }
      recs.push(rec);
    }
    return recs;
  }
  function fixCode(s) {   // OCR이 숫자를 글자로 읽는 것 바로잡기 (자리: [A|B][영문][숫자…])
    let t = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (t.length < 4) return '';
    const D = { O: '0', C: '0', D: '0', Q: '0', U: '0', I: '1', L: '1', T: '7', Z: '2', S: '5', B: '8', G: '6' };
    const a = ({ '3': 'B', '8': 'B', '4': 'A' })[t[0]] || t[0];
    const b = ({ '0': 'O', '1': 'I', '5': 'S', '2': 'Z', '8': 'B' })[t[1]] || t[1];
    return a + b + t.slice(2).replace(/[A-Z]/g, (ch) => D[ch] || ch);
  }
  // 같은 코드 줄들 중 가장 깨끗하게 읽힌 병명으로 통일
  const junk = (n) => (n.match(/[ㄱ-ㅎㅏ-ㅣ|\[\]<>_=]/g) || []).length * 3 + (n.match(/[^가-힣0-9,.() ]/g) || []).length;
  function cleanNames(rows) {
    const by = {};
    for (const r of rows) if (r.codeRaw && r.name) (by[r.codeRaw] = by[r.codeRaw] || []).push(r.name);
    for (const r of rows) {
      const c = by[r.codeRaw]; if (!c) continue;
      r.name = c.slice().sort((x, y) => junk(x) - junk(y) || c.filter(v => v === y).length - c.filter(v => v === x).length || y.length - x.length)[0];
    }
    return rows;
  }
  function rowsFromScan(recs) {
    const rows = [];
    for (const r of recs) {
      const dm = String(r.date || '').replace(/[^\d]/g, ''); if (dm.length !== 8) continue;
      const date = `${dm.slice(0, 4)}-${dm.slice(4, 6)}-${dm.slice(6, 8)}`;
      const codeRaw = fixCode(r.code), place = (r.place || '').replace(/\s+/g, '');
      const name = String(r.name || '').replace(/\s+/g, '').replace(/^\([^)]{0,4}\)|^\(?(양방|한방)\)?/, '');
      rows.push({
        date, place, dept: (r.dept || '').replace(/\s+/g, ''), type: /입원/.test(r.type || '') ? '입원' : '외래',
        codeRaw, code: kcd(codeRaw), name, days: num(r.days) || 1, total: num(r.total), paid: num(r.paid),
        pharmacy: /약국/.test(place), oriental: /^B/.test(codeRaw) || /한의원|한방/.test(place), ocr: true,
      });
    }
    const seen = new Set();
    return cleanNames(rows.filter(r => { const k = r.date + r.place + r.codeRaw + r.total; if (seen.has(k)) return false; seen.add(k); return true; }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  const NUMSET = { no: '0123456789', date: '0123456789-', code: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', days: '0123456789', total: '0123456789,', covered: '0123456789,', paid: '0123456789,' };
  // canvases: [캔버스…] (PDF 페이지를 그린 것 또는 사진), Tesseract: tesseract.js
  async function readScanned(canvases, Tesseract, makeCanvas, onProgress) {
    const base = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/';
    const kor = await Tesseract.createWorker('kor', 1, { langPath: base + 'kor/4.0.0_best_int' });
    const eng = await Tesseract.createWorker('eng', 1, { langPath: base + 'eng/4.0.0_best_int' });
    try {
      await kor.setParameters({ tessedit_pageseg_mode: '6' });
      let lastSet = '';
      const ocr = async (cv, kind) => {
        if (kind === 'covered') return '';                      // 분석에 안 씀
        if (NUMSET[kind]) {
          if (lastSet !== kind) { await eng.setParameters({ tessedit_char_whitelist: NUMSET[kind], tessedit_pageseg_mode: '7' }); lastSet = kind; }
          return (await eng.recognize(cv)).data.text;
        }
        return (await kor.recognize(cv)).data.text.replace(/\s+/g, '');
      };
      const all = []; let found = 0;
      for (let i = 0; i < canvases.length; i++) {
        if (onProgress) onProgress(i + 1, canvases.length);
        const recs = await scanPage(canvases[i], makeCanvas, ocr);
        if (recs) { found++; all.push(...recs); }
      }
      return { rows: rowsFromScan(all), pagesFound: found };
    } finally { await kor.terminate(); await eng.terminate(); }
  }
  // ── 설계 매니저에게 보낼 병력고지 문구 ──
  const ym = (d) => d ? String(d).slice(0, 7).replace('-', '.') : '';
  const ymd = (d) => d ? String(d).slice(0, 10).replace(/-/g, '.') : '';
  // 분석 결과(일반심사 고지 질병) → 편집할 병력 칸
  function senderItems(a) {
    return generalList(a).map(({ g, why }) => {
      const inp = g.visits.filter(v => /입원/.test(v.type));
      const inpDays = inp.reduce((s, v) => s + (v.days || 1), 0);
      const outDays = new Set(g.visits.filter(v => !v.pharmacy && !/입원/.test(v.type)).map(v => v.date)).size;
      return {
        name: g.name || '', code: g.codes.join(', '), first: ymd(g.first), last: ymd(g.last),
        treat: [outDays ? `통원 ${outDays}회` : '', inp.length ? `입원 ${inpDays}일` : '', g.pharmCount ? `약국 ${g.pharmCount}회` : ''].filter(Boolean).join(', '),
        surgery: g.bigCost5y ? '확인 필요' : '', surgeryName: '', status: '', memo: '', why: why.join(', '),
      };
    });
  }
  // f: { cust, age, sex, want, base, product, items:[...], simple, extra, sender }
  function managerText(f) {
    const L = ['[병력고지 설계 요청]'];
    const who = [f.cust, f.age, f.sex].map(x => String(x || '').trim()).filter(Boolean).join(' / ');
    if (who) L.push(`고객: ${who}`);
    if (f.want) L.push(`가입 희망: ${f.want}`);
    if (f.product) L.push(`심사 방식: ${f.product}`);
    if (f.base) L.push(`청약 예정일: ${ymd(f.base)}`);
    const items = (f.items || []).filter(i => String(i.name || i.code || '').trim());
    L.push('');
    if (!items.length) L.push('고지할 병력: 없음');
    items.forEach((i, n) => {
      if (n) L.push('');
      L.push(`${n + 1}. ${String(i.name || '').trim() || '병명 미상'}${i.code ? ` (${i.code})` : ''}`);
      const when = [i.first ? `최초 ${i.first}` : '', i.last ? `마지막 진료 ${i.last}` : ''].filter(Boolean).join(' / ');
      if (when) L.push(`- 진료: ${when}`);
      if (i.treat) L.push(`- 치료: ${i.treat}`);
      if (i.surgery) L.push(`- 수술: ${i.surgery}${i.surgery === '있음' && i.surgeryName ? ` (${i.surgeryName})` : ''}`);
      if (i.status) L.push(`- 현재: ${i.status}`);
      if (i.why) L.push(`- 고지 사유: ${i.why}`);
      if (i.memo) L.push(`- 메모: ${i.memo}`);
    });
    if (f.simple) { L.push(''); L.push(`간편심사 참고: ${f.simple}`); }
    if (f.extra) { L.push(''); L.push(`문의: ${f.extra}`); }
    if (f.sender) { L.push(''); L.push(`보낸 사람: ${f.sender}`); }
    return L.join('\n');
  }
  // 질병별 해설 (2026-12-05 지점원 의견 '병력 분석 해설') — 쉬운 말 분류 · 언제부터 안 알려도 되는지 · 고객에게 물어볼 것
  const CHAPTER = [[/^[AB]/, '감염성 질환'], [/^C|^D[0-4]/, '종양(혹·암 관련)'], [/^D[5-8]/, '혈액·면역 질환'], [/^E/, '내분비·대사 질환(갑상선·당뇨·고지혈 등)'], [/^F/, '정신·행동(우울·불면 등)'],
    [/^G/, '신경계 질환(두통·신경통 등)'], [/^H[0-5]/, '눈 질환'], [/^H[6-9]/, '귀 질환'], [/^I/, '순환기 질환(혈압·심장·혈관)'], [/^J/, '호흡기 질환(감기·비염·폐)'], [/^K/, '소화기 질환(위·장·간·치아)'],
    [/^L/, '피부 질환'], [/^M/, '근골격 질환(디스크·관절·근육)'], [/^N/, '비뇨·생식기 질환'], [/^O/, '임신·출산'], [/^Q/, '선천성 질환'], [/^R/, '증상(검사로 원인 확인 전)'], [/^[ST]/, '다침·사고'], [/^Z/, '검진·예방'], [/^U/, '한방 진단']];
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  function explain(a) {
    const why = new Map(generalList(a).map(e => [e.g.key, e.why]));
    const pick = a.list.filter(g => g.in5y && (why.has(g.key) || g.major || g.inpatient5y || g.bigCost5y));
    return pick.map(g => {
      const visits = g.visits.filter(v => !v.pharmacy).map(v => v.date).sort();
      const ends = [];
      if (g.in3m) ends.push(['3개월 내 진료', addDays(g.last, 91)]);
      if (g.repeat1y && visits.length >= 2) ends.push(['1년 내 2번 이상', addDays(visits[visits.length - 2], 366)]);
      const inp = g.visits.filter(v => /입원/.test(v.type)).map(v => v.date).sort().pop();
      if (g.inpatient5y && inp) ends.push(['5년 내 입원', addDays(inp, 365 * 5 + 1)]);
      if ((g.treat7 || g.bigCost5y || g.major) && g.in5y) ends.push([g.major ? '5년 내 10대 질병' : g.bigCost5y ? '5년 내 수술 가능성' : '5년 내 7일↑ 치료', addDays(g.last, 365 * 5 + 1)]);
      const end = ends.map(x => x[1]).sort().pop() || null;
      const ask = [];
      if (g.in3m) ask.push('의사가 추가검사(재검사)나 수술이 필요하다고 했나요?');
      if (g.bigCost5y) ask.push('수술을 받으셨나요? 받았다면 수술 이름과 날짜를 알려 주세요.');
      if (g.inpatient5y) ask.push('입원은 며칠 하셨고, 수술도 같이 하셨나요?');
      if (g.repeat1y) ask.push('같은 병으로 다시 검사받으라는 말을 들었나요?');
      if (g.pharmCount) ask.push('약을 30일 넘게 계속 드셨나요? 지금도 드시나요?');
      if (g.major) ask.push('지금도 치료나 약 복용 중인가요? 최근 수치(혈압·혈당 등)는 어떤가요?');
      const code = (g.codes[0] || g.key).toUpperCase();
      return { g, kind: (CHAPTER.find(([re]) => re.test(code)) || [null, '기타'])[1], why: why.get(g.key) || [], end, ends, ask: ask.length ? ask : ['지금은 다 나았나요? 다시 병원에 가라는 말은 없었나요?'] };
    }).sort((x, y) => String(x.end || '').localeCompare(String(y.end || '')));
  }
  root.HEALTH = { explain, parse, analyze, readPdf, kcd, readScanned, gridOf, scanPage, rowsFromScan, generalList, simpleCheck, planAdvice, catOf, COVS, senderItems, managerText };
})(typeof window !== 'undefined' ? window : globalThis);
