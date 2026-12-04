// 보장분석 (기존 · 신규 · 전후 비교) — 계약별로 한 번만 입력하면 표 3개와 합계·차액을 자동으로 만듦
// 고객 보장 내용은 이 폰(브라우저) 안에만 두고 서버로 보내지 않음
(function (root) {
  // 9가지 주요보장 (엑셀 '보장분석표9가지'와 같은 순서)
  // kind: amt = 금액(만원), pair = 두 칸(a/b), range = 1종~5종, gen = 실비 세대, text = 자유 입력
  const ITEMS = [
    { k: 'death', grp: 'life', label: '일반사망', kind: 'amt', life: true },
    { k: 'surg', grp: 'life', label: '일반수술', kind: 'range', life: true, sub: ['1종', '5종'], hint: '1종~5종' },
    { k: 'hosp', grp: 'life', label: '일반입원', kind: 'amt', life: true, hint: '일당' },
    { k: 'cancer', grp: 'cancer', label: '암진단비', kind: 'amt' },
    { k: 'cancerSurg', grp: 'cancer', label: '암수술비/표적항암치료비', short: '암수술/표적항암', kind: 'pair', sub: ['수술비', '표적항암'] },
    { k: 'cancerHosp', grp: 'cancer', label: '암입원비', short: '암입원/통원', kind: 'pair', sub: ['입원', '통원'], hint: '입원' },
    { k: 'brain', grp: 'cv', label: '뇌혈관', kind: 'amt' },
    { k: 'heart', grp: 'cv', label: '허혈성', kind: 'amt' },
    { k: 'silbi', grp: 'etc', label: '실비', kind: 'gen' },
    { k: 'driver', grp: 'etc', label: '운전자', kind: 'text' },
  ];
  const GENS = ['', '1세대', '2세대', '3세대', '4세대', '5세대'];

  // "1억5000만" "5000" "3천" "1.5억" → 만원 단위 숫자. 숫자가 없으면 null
  function man(s) {
    s = String(s == null ? '' : s).replace(/[,\s원]/g, '');
    if (!s || !/\d/.test(s)) return null;
    let total = 0, rest = s, hit = false;
    const take = (re, mul) => { const m = rest.match(re); if (m) { total += parseFloat(m[1]) * mul; rest = rest.replace(m[0], ''); hit = true; } };
    take(/([\d.]+)억/, 10000);
    take(/([\d.]+)천만?/, 1000);
    take(/([\d.]+)백만?/, 100);
    take(/([\d.]+)만/, 1);
    const left = rest.match(/^([\d.]+)$/);
    if (left) { total += parseFloat(left[1]); hit = true; }   // 단위 없으면 만원
    return hit && isFinite(total) ? Math.round(total * 100) / 100 : null;
  }
  // 만원 → "1억5000만" "3만" "0.5만"
  function fmt(v) {
    if (v == null) return '';
    if (v === 0) return '0';
    const neg = v < 0; v = Math.abs(v);
    const eok = Math.floor(v / 10000), r = Math.round((v - eok * 10000) * 100) / 100;
    return (neg ? '-' : '') + (eok ? eok + '억' : '') + (r ? r + '만' : (eok ? '' : '0만'));
  }
  const won = (n) => Number(n || 0).toLocaleString('ko-KR');
  const premOf = (c) => c.paidUp ? 0 : (Number(String(c.premium || '').replace(/[^\d]/g, '')) || 0);   // 납입 끝난 계약은 월 보험료 합계에서 뺌

  // 계약 하나의 칸 값 → 표에 쓰는 글자
  function cellText(item, v) {
    v = v || {};
    if (item.kind === 'amt') return fmt(man(v.a));
    if (item.kind === 'range') { const a = man(v.a), b = man(v.b); if (a == null && b == null) return ''; if (a != null && b != null && a !== b) return `${String(fmt(a)).replace(/만$/, '')}-${fmt(b)}`; return fmt(a != null ? a : b); }
    if (item.kind === 'pair') { const a = fmt(man(v.a)), b = fmt(man(v.b)); return a || b ? (b ? `${a}/${b}` : a) : ''; }
    return String(v.a || '').trim();
  }
  // 여러 계약의 같은 칸 합계 (생보 전용 칸은 생보 계약만)
  function sumItem(item, list) {
    const vals = list.filter(c => !item.life || c.kind === 'life').map(c => (c.cov || {})[item.k] || {});
    if (item.kind === 'gen') { const g = [...new Set(vals.map(v => v.a).filter(Boolean))]; return { text: g.join(', '), score: g.length ? 1 : 0, dup: g.length > 1 }; }
    if (item.kind === 'text') {
      const pure = (t) => /^[\d.,\s]+(억[\d.,\s]*)?(천|백)?만?원?$/.test(t);   // '2000만' 같은 금액만 더함, '벌금 2000만'은 글자 그대로
      // '벌금 2000만, 처리지원금 1억'처럼 이름+금액이면 같은 이름끼리 더함 (계약 여러 개의 운전자 보장 합계)
      const by = new Map(), txt = [];
      vals.map(v => String(v.a || '').trim()).filter(Boolean).forEach(str => str.split(/\s*[,·]\s*/).filter(Boolean).forEach(tok => {
        const mm = tok.match(/^(.*?)\s*([\d.,]+\s*(?:억[\d.,\s]*)?(?:천|백)?만?원?)$/);
        const amt = mm && pure(mm[2]) ? man(mm[2]) : null;
        if (amt == null) { txt.push(tok); return; }
        const k = mm[1].trim(); by.set(k, (by.get(k) || 0) + amt);
      }));
      const parts = [...by].map(([k, x]) => (k ? k + ' ' : '') + fmt(x));
      const total = [...by.values()].reduce((s, x) => s + x, 0);
      return { text: [...parts, ...new Set(txt)].join(', '), score: total + txt.length };
    }
    const add = (key) => { const xs = vals.map(v => man(v[key])).filter(x => x != null); return xs.length ? xs.reduce((s, x) => s + x, 0) : null; };
    const a = add('a'), b = item.kind === 'amt' ? null : add('b');
    const score = (a || 0) + (b || 0), live = vals.some(v => v.live);
    const tx = cellText(item, { a: a == null ? '' : String(a), b: b == null ? '' : String(b) });
    return { text: tx && live ? tx + ' (생활자금 포함)' : tx, a, b, score, live };
  }

  // 고객 한 명 → 기존 · 신규 · 비교
  function build(cu) {
    const cs = (cu.contracts || []);
    const before = cs.filter(c => c.side === 'old');
    const after = cs.filter(c => (c.side === 'old' && c.keep !== false) || c.side === 'new');
    const table = (list) => ({
      cols: list,
      rows: ITEMS.map(it => ({ item: it, cells: list.map(c => (it.life && c.kind !== 'life') ? null : cellText(it, (c.cov || {})[it.k])), total: sumItem(it, list) })),
      premium: list.map(premOf), premTotal: list.reduce((s, c) => s + premOf(c), 0),
    });
    const B = table(before), A = table(after);
    const cmp = ITEMS.map((it, i) => {
      const b = B.rows[i].total, a = A.rows[i].total;
      let diff = '', dir = 0;
      if (it.kind === 'amt' && (a.a != null || b.a != null)) { const d = (a.a || 0) - (b.a || 0); dir = Math.sign(d); diff = d ? (d > 0 ? '+' : '') + fmt(d) : ''; }
      else if (it.kind === 'gen') dir = a.text === b.text ? 0 : (!b.text ? 1 : !a.text ? -1 : 0);
      else dir = Math.sign(a.score - b.score);
      return { item: it, before: b.text, after: a.text, diff, dir, gap: !a.text, dup: !!a.dup, bScore: it.kind === 'gen' || it.kind === 'text' ? null : (b.score || 0), aScore: it.kind === 'gen' || it.kind === 'text' ? null : (a.score || 0) };
    });
    const dropped = before.filter(c => c.keep === false), added = cs.filter(c => c.side === 'new');
    return { before: B, after: A, cmp, premDiff: A.premTotal - B.premTotal, kept: before.filter(c => c.keep !== false), dropped, added };
  }


  // ── 보험사 이름 정리 (메리츠 보장분석 · 가입제안서 공통) ──
  const INS_MAP = [['흥국생명', '흥국생명'], ['흥국화재', '흥국화재'], ['라이나생명', '라이나생명'], ['라이나손해', '라이나손보'], ['에이비엘', 'ABL생명'], ['ABL', 'ABL생명'],
    ['KB생명', 'KB라이프'], ['KB라이프', 'KB라이프'], ['KB손해', 'KB손해보험'], ['메리츠', '메리츠화재'], ['삼성화재', '삼성화재'], ['삼성생명', '삼성생명'], ['현대해상', '현대해상'],
    ['DB손해', 'DB손해보험'], ['DB생명', 'DB생명'], ['한화생명', '한화생명'], ['한화손해', '한화손해보험'], ['롯데손해', '롯데손해보험'], ['하나생명', '하나생명'], ['하나손해', '하나손해보험'],
    ['미래에셋', '미래에셋생명'], ['신한', '신한라이프'], ['교보', '교보생명'], ['동양생명', '동양생명'], ['농협생명', 'NH농협생명'], ['농협손해', 'NH농협손보'], ['메트라이프', '메트라이프'],
    ['AIA', 'AIA생명'], ['처브라이프', '처브라이프'], ['푸본현대', '푸본현대생명'], ['MG손해', 'MG손해보험'], ['AIG', 'AIG손해보험'], ['AXA', 'AXA손해보험'], ['캐롯', '캐롯손해보험'],
    ['iM라이프', 'iM라이프'], ['KDB', 'KDB생명'], ['IBK', 'IBK연금보험'], ['BNP', 'BNP파리바카디프'], ['카디프', 'BNP파리바카디프'], ['비엔피', 'BNP파리바카디프']];
  function insName(raw) {
    const r = String(raw || '').replace(/\s/g, '');
    const hit = INS_MAP.find(([k]) => r.toUpperCase().includes(k.toUpperCase()));
    return hit ? hit[1] : r.replace(/\(주\)|주식회사|보험주식회사/g, '').replace(/해상보험$|보험$/, '');
  }
  const kindOfIns = (n) => /생명|라이프|ABL|AIA|카디프|IBK/.test(n) ? 'life' : 'damage';
  const norm = (s) => String(s || '').replace(/[^0-9A-Za-z가-힣]/g, '');
  const wonOf = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
  const lines = (items) => {   // 같은 줄(y±2) 끼리
    const out = [];
    for (const t of items.slice().sort((a, b) => a.y - b.y || a.x - b.x)) { const L = out.find(l => Math.abs(l.y - t.y) <= 2); if (L) L.items.push(t); else out.push({ y: t.y, items: [t] }); }
    out.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.text = l.items.map(t => t.str).join(' ').replace(/\s+/g, ' ').trim(); });
    return out;
  };
  function productType(name) {
    const n = String(name || '');
    const T = [[/치아/, '치아보험'], [/운전자/, '운전자보험'], [/어린이|자녀|내Mom/i, '어린이보험'], [/실손|실비/, '실손보험'], [/종신/, '종신보험'], [/통합/, '통합보험'],
      [/암/, '암보험'], [/상해/, '상해보험'], [/종합|올인원/, '종합보험'], [/건강/, '건강보험'], [/보장/, '보장보험'], [/연금/, '연금보험'], [/저축/, '저축보험']];
    const t = (T.find(([re]) => re.test(n)) || [null, '보험'])[1];
    return t + (/갱신/.test(n) ? '(갱신)' : '');
  }
  // 실손 세대: 가입일 기준 (2009.10 / 2017.04 / 2021.07 개편). 5세대 등은 FC가 고쳐 주세요
  function silbiGen(date) { const d = String(date || '').replace(/\./g, '-'); if (!d) return ''; if (d < '2009-10') return '1세대'; if (d < '2017-04') return '2세대'; if (d < '2021-07') return '3세대'; if (d < '2026-05-06') return '4세대'; return '5세대'; }



  // ── 보장 진단 (상담 화면용) — 권장 기준: 지점 기본값(BENCH). FC마다 내 정보에서 바꿀 수 있음(benchFrom으로 정리해서 diagnose에 넘김) (만원) ──
  const BENCH = { surg: { b: 1000 }, hosp: { a: 3 }, cancer: { a: 10000 }, cancerSurg: { a: 1000, b: 5000 }, cancerHosp: { a: 10 }, brain: { a: 3000 }, heart: { a: 3000 }, silbi: 'have', driver: 'have' };
  // 칸마다 고칠 수 있는 기준 (사용자 화면 순서). s = 칸 안의 a/b
  const BENCH_FIELDS = [
    { k: 'death', s: 'a', label: '일반사망' }, { k: 'surg', s: 'b', label: '일반수술 (5종)' }, { k: 'hosp', s: 'a', label: '일반입원 (일당)' },
    { k: 'cancer', s: 'a', label: '암진단비' }, { k: 'cancerSurg', s: 'a', label: '암수술비' }, { k: 'cancerSurg', s: 'b', label: '표적항암치료비' },
    { k: 'cancerHosp', s: 'a', label: '암입원 (일당)' }, { k: 'brain', s: 'a', label: '뇌혈관' }, { k: 'heart', s: 'a', label: '허혈성' },
  ];
  const BENCH_HAVE = [{ k: 'silbi', label: '실비 가입' }, { k: 'driver', label: '운전자 가입' }];
  // 저장된 값(사용자 설정) → diagnose가 쓰는 모양. 이상한 값은 버리고 지점 기본값으로. 0 또는 빈칸 = 그 칸은 '참고'(기준 없음)
  function benchFrom(saved) {
    if (!saved || typeof saved !== 'object') return BENCH;
    const out = {};
    BENCH_FIELDS.forEach(({ k, s }) => {
      const has = saved[k] && typeof saved[k] === 'object' && s in saved[k];
      const v = has ? Number(saved[k][s]) : (BENCH[k] && BENCH[k] !== 'have' ? BENCH[k][s] : undefined);
      if (v != null && isFinite(v) && v > 0 && v < 1e7) (out[k] = out[k] || {})[s] = Math.round(v * 100) / 100;
    });
    BENCH_HAVE.forEach(({ k }) => { const v = k in saved ? saved[k] : BENCH[k]; if (v === 'have' || v === true) out[k] = 'have'; });
    return out;
  }
  const benchSame = (b) => JSON.stringify(benchFrom(b)) === JSON.stringify(benchFrom(BENCH));
  const benchText = (k, B) => { const b = (B || BENCH)[k]; if (!b) return ''; if (b === 'have') return '가입'; if (k === 'surg') return b.b != null ? `5종 ${fmt(b.b)}` : `1종 ${fmt(b.a)}`; if (b.a != null && b.b != null) return `${fmt(b.a)}/${fmt(b.b)}`; return b.a != null ? fmt(b.a) : `표적 ${fmt(b.b)}`; };
  function diagnose(cu, today, bench) {
    today = today || new Date().toISOString().slice(0, 10);
    const BN = bench ? benchFrom(bench) : BENCH;
    const list = (cu.contracts || []).filter(c => c.side === 'old');
    const items = ITEMS.map(it => {
      const t = sumItem(it, list), b = BN[it.k];
      let status = 'info';
      if (b === 'have') status = t.text ? 'ok' : 'none';
      else if (b) {
        const pairs = Object.entries(b);   // 모든 기준을 넘어야 충분
        const vals = pairs.map(([s, v]) => [(t[s] || 0), v]);
        status = vals.every(([x]) => !x) ? 'none' : vals.every(([x, v]) => x >= v) ? 'ok' : 'low';
      }
      let ratio = null;
      if (b && b !== 'have') { const rs = Object.entries(b).map(([s2, v]) => Math.min(1, (t[s2] || 0) / v)); ratio = Math.min(...rs); }
      else if (b === 'have') ratio = t.text ? 1 : 0;
      return { item: it, now: t.text, rec: benchText(it.k, BN), status, dup: !!t.dup, ratio };
    });
    const prem = list.reduce((s, c) => s + premOf(c), 0);
    const renew = list.filter(c => c.renew || /갱신/.test(c.product || '')), renewSum = renew.reduce((s, c) => s + premOf(c), 0);
    const noMain = list.filter(c => !ITEMS.some(it => cellText(it, (c.cov || {})[it.k]) && !(it.life && c.kind !== 'life'))), noMainSum = noMain.reduce((s, c) => s + premOf(c), 0);
    const by = String(cu.birth || '').slice(0, 4) | 0;
    const ended = list.filter(c => c.end && c.end.replace(/\./g, '-') < today);
    const short = list.filter(c => c.end && !c.renew && !/갱신/.test(c.product || '') && !ended.includes(c) && by && (Number(c.end.slice(0, 4)) - by) < 80 && !/^9999/.test(c.end));
    const types = {}; list.forEach(c => { const t = String(c.product || '').replace(/\(갱신\)/, ''); if (t) (types[t] = types[t] || []).push(c); });
    const dups = Object.entries(types).filter(([t, cs]) => cs.length >= 2 && !/종합|건강|보장/.test(t)).map(([t, cs]) => ({ type: t, count: cs.length, sum: cs.reduce((s, c) => s + premOf(c), 0) }));
    const tips = [];
    const none = items.filter(x => x.status === 'none' && x.rec), low = items.filter(x => x.status === 'low');
    if (none.length) tips.push(`비어 있는 보장: ${none.map(x => x.item.label).join(', ')}`);
    if (low.length) tips.push(`권장보다 적은 보장: ${low.map(x => x.item.label).join(', ')}`);
    // 갱신형 비중은 문제로 보지 않음: 필요한 보장을 낼 수 있는 보험료 안에서 고르는 게 기준 (서정원). 보험료 살펴보기에만 표시
    if (short.length) tips.push(`80세 전에 보장이 끝나는 계약 ${short.length}건: ${short.map(c => `${c.ins} ${c.product}(${c.end.slice(0, 4)}년)`).join(', ')}`);
    if (ended.length) tips.push(`보험기간이 이미 지난 계약 ${ended.length}건: ${ended.map(c => `${c.ins} ${c.product}`).join(', ')}. 유지 중인지 확인해 주세요`);
    if (dups.length) tips.push(`비슷한 보험이 여러 개: ${dups.map(d => `${d.type} ${d.count}건(월 ${won(d.sum)}원)`).join(', ')}`);
    if (noMain.length) tips.push(`9가지 주요보장이 없는 계약 ${noMain.length}건에 월 ${won(noMainSum)}원 (전체의 ${prem ? Math.round(noMainSum / prem * 100) : 0}%)`);
    const silbi = items.find(x => x.item.k === 'silbi'); if (silbi && silbi.dup) tips.push(`실비가 여러 개예요 (${silbi.now}). 실비는 중복 보상이 안 돼요`);
    return { items, prem, count: list.length, renew: renew.length, renewSum, noMain: noMain.length, noMainSum, short, ended, dups, tips, age: by ? Number(today.slice(0, 4)) - by : null };
  }


  // ── 가입제안서 PDF → 신규 계약 1건 (보험사마다 양식이 달라서, 줄마다 '담보 이름 + 가입금액'을 찾아 9가지 칸에 맞춤) ──
  function proposalLines(pages) {
    const out = [];
    pages.forEach((items, pi) => {
      const rows = {};
      items.forEach(t => { const k = Math.round(t.y / 3); (rows[k] = rows[k] || []).push(t); });
      Object.keys(rows).map(Number).sort((a, b) => a - b).forEach(k => {
        const segs = []; let cur = null;
        rows[k].sort((a, b) => a.x - b.x).forEach(t => {
          const w = t.w || String(t.str).length * 7;
          if (cur && t.x - cur.end < 6) { cur.s += t.str; cur.end = t.x + w; } else { cur = { x: t.x, s: String(t.str), end: t.x + w }; segs.push(cur); }
        });
        segs.forEach(sg => { sg.s = sg.s.replace(/\s+/g, ' ').trim(); });
        out.push({ page: pi, segs: segs.filter(sg => sg.s) });
      });
    });
    return out;
  }
  const AMT_RE = /^[\d,.]+[억천만원\d,.\s]*$/;
  function amtMan(t, unitMan) {   // '1,000만원' '1억원' '1만2천원' '2,000'(만원 표) → 만원
    const s = String(t).replace(/\s/g, ''); if (!/\d/.test(s) || !AMT_RE.test(s) || /^\d{8}$/.test(s)) return null;
    if (/억|만|천/.test(s)) {
      let v = 0; const e = s.match(/([\d,.]+)억/), c = s.match(/([\d,.]+)천(?!원)/), m = s.match(/([\d,.]+)만/), ch = s.match(/만([\d,.]+)천원/);
      const n = (x) => Number(String(x).replace(/,/g, ''));
      if (e) v += n(e[1]) * 10000; if (m) v += n(m[1]); if (c && !m && /천만/.test(s)) v += n(c[1]) * 1000; if (ch) v += n(ch[1]) / 10;
      if (!v && /^[\d,]+천원$/.test(s)) v = n(s.replace(/천원/, '')) / 10;
      return v || null;
    }
    const v = Number(s.replace(/[,원]/g, '')); if (!isFinite(v)) return null;
    return unitMan ? v : v / 10000;
  }
  function covOfProposal(name) {   // 담보 이름 → [칸, 'a'|'b'] (없으면 null)
    const n = String(name).replace(/\s/g, '').replace(/\[[^\]]*\]/g, '').replace(/\(유사암제외\)|\(소액암제외\)/g, '');
    if (/납입면제|납입지원|보험료|배상책임|대물|대인/.test(n)) return null;
    if (/유사암|소액암|기타피부|갑상선암진단|제자리암/.test(n) && /진단/.test(n)) return ['note', '유사암'];
    if (/표적항암/.test(n)) return ['cancerSurg', 'b'];
    if (/암/.test(n) && /수술/.test(n) && !/유사암/.test(n)) return ['cancerSurg', 'a'];
    if (/암/.test(n) && /입원/.test(n) && !/요양병원암|4일|특정유사암|유사암\)|중환자|상급|종합병원/.test(n)) return ['cancerHosp', 'a'];
    if (/암/.test(n) && /통원/.test(n) && !/상급|대형|종합병원/.test(n)) return ['cancerHosp', 'b'];
    if (/암/.test(n) && /진단/.test(n) && !/재진단|고액|특정암|생활|중증|주요/.test(n)) return ['cancer', 'a'];
    if (/뇌혈관질환/.test(n) && /진단/.test(n)) return ['brain', 'a'];
    if (/허혈성심장질환/.test(n) && /진단/.test(n)) return ['heart', 'a'];
    if (/실손|의료비/.test(n)) return ['silbi', 'a'];
    if (/1-5종수술|1~5종수술|종수술/.test(n)) { const k = (n.match(/\((\d)종\)/) || [])[1]; return k === '1' ? ['surg', 'a'] : k === '5' ? ['surg', 'b'] : null; }
    if (/^(질병)?입원(특약|일당)|질병입원일당|입원특약\(1일이상/.test(n) && !/상해|재해|중환자|상급|종합병원|4일|간병/.test(n)) return ['hosp', 'a'];
    if (/교통사고처리|벌금|변호사/.test(n)) return ['driver', /벌금/.test(n) ? '벌금' : /변호사/.test(n) ? '변호사' : '처리지원금'];
    if (/(일반|질병)사망/.test(n) && !/상해|재해/.test(n)) return ['death', 'a'];
    return null;
  }
  function parseProposal(pages, today) {
    const L = proposalLines(pages), all = L.map(l => l.segs.map(s => s.s).join(' ')).join('\n');
    const insM = all.match(/([가-힣A-Za-z]+(?:생명|화재해상|화재|손해)보험)\s*\(주\)|([가-힣A-Za-z]+(?:생명|화재해상|화재|손해)보험)주식회사/) || all.match(/([가-힣A-Za-z]+(?:생명|화재|손해))/);
    const insRaw = insM ? (insM[1] || insM[2] || insM[0]) : '';
    const ins = insName(insRaw), kind = /생명|라이프/.test(insRaw) ? 'life' : 'damage';
    const prodLine = all.split('\n').find(t => /보험/.test(t) && /무배당|\(무\)|무\)/.test(t) && t.length < 90 && !/특약|담보|납입면제/.test(t));
    const prodM = all.match(/보험상품명\s+(.+)/);
    const full = (prodLine || (prodM ? prodM[1] : '')).replace(/^.*?와함께하는/, '').replace(/\s+/g, ' ').trim();
    const nameM = all.match(/(?:주피보험자|피보험자|계약자)\s*:?\s*([가-힣]{2,4})\s*[(（]/) || all.match(/([가-힣]{2,4})\s*님을\s*위한/);
    const unitMan = /\(만원\)/.test(all);
    const premM = all.match(/(?:보장보험료\s*합계|합계)\s*([\d,]+)\s*원?/) || all.match(/1회\s*보험료\s*([\d,]+)원/) || all.match(/보험료\s*([\d,]+)원\s*\(매월\)/);
    const termM = all.match(/(\d+)년납/) || all.match(/최초계약\s*(\d+)년/) || all.match(/납입기간\s*(\d+)년/);
    const cov = {}, notes = [], seen = new Set(), rows = [];
    let pending = null, done = false;
    L.forEach(l => {   // 첫 번째 담보 표만 (합계 줄에서 끝. 뒤쪽 보장 설명·환급금 표는 안 읽음)
      if (done) return;
      if (rows.length && l.segs.some(sg => /^(보장)?보험료\s*합계$|^합계$/.test(sg.s))) { done = true; return; }
      const segs = l.segs.filter(s => !(s.x < 46 && /^\d+$/.test(s.s)));   // 맨 앞 순번 빼기
      const nameSeg = segs.find(s => s.x < 300 && /[가-힣]/.test(s.s));
      const nums = segs.filter(s => s.x >= 300 && amtMan(s.s, unitMan) != null);
      if (nameSeg && !nums.length) { pending = /특약|담보|진단|수술|입원|통원|사망|치료|\]/.test(nameSeg.s) ? nameSeg.s : null; return; }
      const nm = nameSeg ? nameSeg.s : pending; pending = null;
      if (!nm || !nums.length) return;
      if (/합계|보험료|가입금액|보험가입금액/.test(nm) && !/특약|담보|\]/.test(nm)) return;
      const key = nm.replace(/\s/g, '');
      if (seen.has(key)) return; seen.add(key);
      rows.push({ name: nm, amt: amtMan(nums[0].s, unitMan), premium: nums[1] ? Number(String(nums[1].s).replace(/[^\d]/g, '')) : null });
    });
    const add = (k, s, v) => { cov[k] = cov[k] || {}; cov[k][s] = String((Number(cov[k][s]) || 0) + v); };
    const drv = {};
    rows.forEach(r => {
      const m = covOfProposal(r.name); if (!m || !r.amt) return;
      const [k, s] = m;
      if (k === 'note') { notes.push(`유사암 ${fmt(r.amt)}`); return; }
      if (['death', 'surg', 'hosp'].includes(k) && kind !== 'life') return;   // 일반사망·수술·입원은 생보만
      if (k === 'silbi') { cov.silbi = { a: silbiGen(today) }; return; }
      if (k === 'driver') { drv[s] = (drv[s] || 0) + r.amt; return; }
      add(k, s, r.amt);
    });
    if (Object.keys(drv).length) cov.driver = { a: Object.entries(drv).map(([k, v]) => `${k} ${fmt(v)}`).join(', ') };
    const used = rows.filter(r => covOfProposal(r.name));
    const extra = rows.filter(r => !covOfProposal(r.name) && r.amt && !/납입면제|납입지원/.test(r.name)).sort((a, b) => b.amt - a.amt).slice(0, 2)
      .map(r => `${r.name.replace(/\[[^\]]*\]|\(갱신형\)|무배당|최초계약|특약/g, '').trim()} ${fmt(r.amt)}`);
    if (!Object.keys(cov).length && extra.length) notes.push(...extra);
    const renew = /갱신형/.test(full), partRenew = !renew && rows.some(r => /갱신/.test(r.name));
    return { name: nameM ? nameM[1] : '', rows, used: used.length,
      contract: { side: 'new', keep: true, ins, kind, product: productType(full) , full, start: today || '', renew, paidUp: false, cov,
        premium: premM ? premM[1].replace(/,/g, '') : '', term: termM ? termM[1] + '년납' : '', note: [...notes, renew ? '갱신형' : partRenew ? '일부 특약 갱신형' : ''].filter(Boolean).join(', ') } };
  }

  // 메리츠 보장분석(공용 PC가 읽은 결과)을 앱 계약 형식으로. cov 값이 '3000'처럼 문자열이면 {a}로, 운전자 '10000만'은 '1억'으로
  function fromMeritz(j) {
    const cu = j['고객'] || j.customer || {}, list = j['계약'] || j.contracts || [];
    const wonText = (t) => String(t || '').replace(/(\d+(?:\.\d+)?)만/g, (_, n) => fmt(Number(n))).replace(/\s*·\s*/g, ', ');
    const tidy = (n) => String(n || '').replace(/^\s*\/\s*/, '').split(/\s+\/\s+/).map(x => x.trim()
      .replace(/종수술 등록금액 질병 (\S+)·재해 \S+\(1종\/5종 구분 정보 없음[^)]*\)/, '종수술 $1(1종/5종 구분 없음)')
      .replace(/암입원은 4일 이상 일당이 섞일 수 있음\(메리츠 기준\)/, '암입원 4일 이상 일당 포함될 수 있음')
      .replace(/\(질병사망 없음\)/, '')).filter(Boolean).join(', ');
    const contracts = list.map(c => {
      const cov = {};
      Object.entries(c.cov || {}).forEach(([k, v]) => { const o = (v && typeof v === 'object') ? { ...v } : { a: String(v) }; if (k === 'driver') o.a = wonText(o.a); cov[k] = o; });
      if (cov.cancer && /생활자금|생활비/.test((c.note || '') + (c.full || ''))) cov.cancer.live = true;
      const renew = !!c.renew || /갱신/.test(c.full || '');
      const base = productType(c.full || c.product) !== '보험' ? productType(c.full || c.product) : (c.product ? c.product + '보험' : '보험');
      return { side: 'old', keep: true, ins: insName(c.ins), kind: c.kind, product: base.replace(/\(갱신\)$/, '') + (renew ? '(갱신)' : ''), full: c.full || '', start: c.start || '', end: c.end || '', renew, paidUp: !!c.paidUp, cov,
        premium: String(c.premium == null ? '' : c.premium), term: c.term || '', note: [tidy(c.note), renew ? '갱신형' : ''].filter(Boolean).join(', ') };
    });
    return { name: cu.name || '', birth: cu.birth || '', gender: cu.gender || '', contracts, source: 'meritz' };
  }

  // 계약관리 '보장 보기': 에즈 계약 한 건(policies 줄)과 메리츠 보장분석 계약 짝짓기
  //  보험사 + 계약일이 같으면 짝(보험료까지 같으면 먼저), 우리 쪽 계약일이 없을 때만 보험료로. 못 찾으면 -1
  function matchPolicy(row, contracts) {
    const d8 = (s) => String(s || '').replace(/[^\d]/g, '').slice(0, 8);
    const rd = d8(row.contract_date || row.receipt_date), rp = Number(row.premium || 0), ri = insName(row.insurer);
    const same = (c) => insName(c.ins) === ri;
    const tests = [(c) => rd && d8(c.start) === rd && wonOf(c.premium) === rp, (c) => rd && d8(c.start) === rd, (c) => !rd && rp && wonOf(c.premium) === rp];
    for (const t of tests) { const i = contracts.findIndex(c => same(c) && t(c)); if (i >= 0) return i; }
    return -1;
  }

  // "안성호" → "안 성 호"
  const spaced = (n) => String(n || '').trim().split('').join(' ');
  const colTitle = (c) => [c.ins || '', c.product || ''].filter(Boolean).join('\n');
  const signed = (n) => (n > 0 ? '+ ' : n < 0 ? '- ' : '') + won(Math.abs(n));

  root.BOJANG = { ITEMS, GENS, man, fmt, cellText, sumItem, build, spaced, colTitle, premOf, signed, insName, silbiGen, diagnose, BENCH, BENCH_FIELDS, BENCH_HAVE, benchFrom, benchSame, benchText, matchPolicy, fromMeritz, parseProposal, amtMan };
})(typeof window !== 'undefined' ? window : globalThis);
