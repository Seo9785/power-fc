// 보장분석 (기존 · 신규 · 전후 비교) — 계약별로 한 번만 입력하면 표 3개와 합계·차액을 자동으로 만듦
// 고객 보장 내용은 이 폰(브라우저) 안에만 두고 서버로 보내지 않음
(function (root) {
  // 9가지 주요보장 (엑셀 '보장분석표9가지'와 같은 순서)
  // kind: amt = 금액(만원), pair = 두 칸(a/b), range = 1종~5종, gen = 실비 세대, text = 자유 입력
  const ITEMS = [
    { k: 'death', label: '일반사망', kind: 'amt', life: true },
    { k: 'surg', label: '일반수술', kind: 'range', life: true, sub: ['1종', '5종'], hint: '1종~5종' },
    { k: 'hosp', label: '일반입원', kind: 'amt', life: true, hint: '일당' },
    { k: 'cancer', label: '암진단비', kind: 'amt' },
    { k: 'cancerSurg', label: '암수술비/표적항암치료비', short: '암수술/표적항암', kind: 'pair', sub: ['수술비', '표적항암'] },
    { k: 'cancerHosp', label: '암입원비', kind: 'pair', sub: ['일당', '추가'], hint: '일당' },
    { k: 'brain', label: '뇌혈관', kind: 'amt' },
    { k: 'heart', label: '허혈성', kind: 'amt' },
    { k: 'silbi', label: '실비', kind: 'gen' },
    { k: 'driver', label: '운전자', kind: 'text' },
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
  const premOf = (c) => Number(String(c.premium || '').replace(/[^\d]/g, '')) || 0;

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
      const nums = vals.map(v => man(v.a)).filter(x => x != null), txt = vals.map(v => String(v.a || '').trim()).filter(t => t && man(t) == null);
      const n = nums.length ? fmt(nums.reduce((s, x) => s + x, 0)) : '';
      return { text: [n, ...new Set(txt)].filter(Boolean).join(', '), score: nums.reduce((s, x) => s + x, 0) + txt.length };
    }
    const add = (key) => { const xs = vals.map(v => man(v[key])).filter(x => x != null); return xs.length ? xs.reduce((s, x) => s + x, 0) : null; };
    const a = add('a'), b = item.kind === 'amt' ? null : add('b');
    const score = (a || 0) + (b || 0);
    return { text: cellText(item, { a: a == null ? '' : String(a), b: b == null ? '' : String(b) }), a, b, score };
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
      return { item: it, before: b.text, after: a.text, diff, dir, gap: !a.text, dup: !!a.dup };
    });
    const dropped = before.filter(c => c.keep === false), added = cs.filter(c => c.side === 'new');
    return { before: B, after: A, cmp, premDiff: A.premTotal - B.premTotal, kept: before.filter(c => c.keep !== false), dropped, added };
  }

  // "안성호" → "안 성 호"
  const spaced = (n) => String(n || '').trim().split('').join(' ');
  const colTitle = (c) => [c.ins || '', c.product || ''].filter(Boolean).join('\n');
  const signed = (n) => (n > 0 ? '+ ' : n < 0 ? '- ' : '') + won(Math.abs(n));

  root.BOJANG = { ITEMS, GENS, man, fmt, cellText, sumItem, build, spaced, colTitle, premOf, signed };
})(typeof window !== 'undefined' ? window : globalThis);
