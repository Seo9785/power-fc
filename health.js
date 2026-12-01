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
      pages.push(tc.items.filter(it => it.str !== undefined).map(it => ({ str: fix(it.str), x: it.transform[4], y: vp.height - it.transform[5] })).filter(it => it.str.trim()));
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
  root.HEALTH = { parse, analyze, readPdf, kcd, readScanned, gridOf, scanPage, rowsFromScan };
})(typeof window !== 'undefined' ? window : globalThis);
