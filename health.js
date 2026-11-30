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
      const treatDays5y = visits5y.reduce((a, x) => a + (x.days || 1), 0);
      const nm = Object.entries(g.names || {}).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0];
      return {
        key: g.key, name: nm ? nm[0] : '', codes: [...g.codes], first, last, places: [...g.places],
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
  async function actualTexts(buf, PDFLib) {
    const doc = await PDFLib.PDFDocument.load(buf, { ignoreEncryption: true });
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
  async function readPdf(buf, pdfjsLib, cMapUrl, PDFLib) {
    const acts = PDFLib ? await actualTexts(buf.slice ? buf.slice(0) : buf, PDFLib) : null;
    const doc = await pdfjsLib.getDocument({ data: buf, cMapUrl: cMapUrl || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/', cMapPacked: true }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i); const vp = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const q = acts ? acts[i - 1].slice() : [];
      const fix = (str) => q.length ? str.replace(/[\uffff\u0000]/g, () => q.length ? q.shift() : '') : str;
      pages.push(tc.items.filter(it => it.str !== undefined).map(it => ({ str: fix(it.str), x: it.transform[4], y: vp.height - it.transform[5] })).filter(it => it.str.trim()));
    }
    return pages;
  }
  root.HEALTH = { parse, analyze, readPdf, kcd };
})(typeof window !== 'undefined' ? window : globalThis);
