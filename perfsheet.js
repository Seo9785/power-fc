/* 실적표 만들기 (비서 업무 › 실적표 만들기) — 비서가 엑셀로 손으로 만들던 실적표 6장을 앱 실적으로 자동 생성
   1 SM 보험사별 표 · 2 FC 보험사별 표 · 3 SM 생명 실적 순위 · 4 FC 생명 실적 순위 · 5 컨벤션 남은필달 · 6 수당율 분기
   · 실적 기준은 랭킹과 같음: 생보 · 접수일 기준 · 정상+미결 (perf / perf_team / perf_by_insurer RPC)
   · 순위 이미지 배경(지점 단체 사진)은 이 기기에만 저장 (서버에 안 올림)
   · 결과는 PNG 이미지. 폰은 공유창(카톡), PC는 내려받기 */
window.PSHEET = (function(){
  const FONT = `'Malgun Gothic','맑은 고딕','Apple SD Gothic Neo','Noto Sans KR',sans-serif`;
  // 표 머리글 순서·색 (비서가 쓰던 엑셀과 같게). 키는 insurer_groups.group_name
  const INS = [
    ['ABL', 'ABL', '#f8cbad', '#fce4d6'], ['흥국', '흥국', '#f2a7ee', '#f9d3f6'], ['IM라이프', 'iM라이프', '#d8e4bc', '#ebf1de'],
    ['삼성', '삼성', '#538dd5', '#8db4e2'], ['라이나', '라이나', '#8db4e2', '#b8cce4'], ['KB', 'KB', '#ffe36e', '#fff2a8'],
    ['농협', '농협', '#da9694', '#e6b8b7'], ['신한라이프', '신한라이프', '#dce6f1', '#eaf0f8'], ['한화', '한화', '#ffd966', '#ffe699'],
    ['KDB', 'KDB', '#c4d79b', '#d8e4bc'], ['동양생명', '동양생명', '#76933c', '#9bbb59'], ['미래에셋', '미래에셋', '#ccc0da', '#e4dfec'],
    ['메트라이프', '메트라이프', '#31869b', '#4bacc6'], ['교보/하나', '교보/하나', '#0070c0', '#2e8ad8'],
  ];
  const DEF = { cmip: 3500000, canp: 15500000, r100: 20000000, r90: 15000000 };
  const CFG_KEY = 'pf_sheet_cfg', PHOTO_KEY = 'pf_sheet_photo';
  const cfg = () => { try { return Object.assign({}, DEF, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (_) { return { ...DEF }; } };
  const getPhoto = () => { try { return localStorage.getItem(PHOTO_KEY); } catch (_) { return null; } };
  const N = (v) => Number(v || 0);
  const z = (n) => won(n);                                 // 0도 0으로
  const dash = (n) => N(n) ? won(n) : '-';
  const wsign = (v) => (v < 0 ? '-₩' : '₩') + won(Math.abs(Math.round(v)));
  const man = (v) => won(Math.round(v / 10000));            // 350/1550 처럼 만원 단위
  const tnum = (t) => { const m = String(t || '').match(/\d+/); return m ? Number(m[0]) : 999; };
  const tsort = (a, b) => tnum(a) - tnum(b) || String(a).localeCompare(String(b), 'ko');
  const rankOf = (L, k) => L.map(r => 1 + L.filter(x => N(x[k]) > N(r[k])).length);   // 동점 같은 순위 (1,2,3,4,4,4)

  /* ---------------- 캔버스 표 그리기 ----------------
     cols: 칸 너비 배열 · rows: [{h, cells:[{t, cs, rs, bg, c, b, sz, al, bd}]}]  (t는 문자열 또는 [[글, 색, 크기배수], …] 여러 줄) */
  function grid({ cols, rows, bd = '#9a9a9a', sz = 13, bw = 1 }){
    const SC = 2, W = cols.reduce((a, b) => a + b, 0), H = rows.reduce((a, r) => a + r.h, 0);
    const cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC;
    const g = cv.getContext('2d'); g.scale(SC, SC); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const X = [0]; cols.forEach((w, i) => X.push(X[i] + w)); const Y = [0]; rows.forEach((r, i) => Y.push(Y[i] + r.h));
    const used = rows.map(() => cols.map(() => false)), placed = [];
    rows.forEach((r, ri) => { let ci = 0; r.cells.forEach(c => { while (ci < cols.length && used[ri][ci]) ci++; if (ci >= cols.length) return;
      const cs = c.cs || 1, rs = c.rs || 1; for (let a = 0; a < rs; a++) for (let b = 0; b < cs; b++) if (used[ri + a]) used[ri + a][ci + b] = true;
      placed.push({ c, x: X[ci], y: Y[ri], w: X[Math.min(cols.length, ci + cs)] - X[ci], h: Y[Math.min(rows.length, ri + rs)] - Y[ri] }); ci += cs; }); });
    placed.forEach(({ c, x, y, w, h }) => { if (c.bg){ g.fillStyle = c.bg; g.fillRect(x, y, w, h); } });
    placed.forEach(({ c, x, y, w, h }) => {
      const lines = Array.isArray(c.t) ? c.t : [[c.t == null ? '' : String(c.t), c.c, 1]];
      const lh = lines.map(l => (c.sz || sz) * (l[2] || 1) * 1.3), tot = lh.reduce((a, b) => a + b, 0);
      let yy = y + (h - tot) / 2;
      lines.forEach((l, i) => { let fs = (c.sz || sz) * (l[2] || 1); const wt = c.b === false ? 400 : c.b ? 800 : 500, s = String(l[0]);
        g.font = `${wt} ${fs}px ${FONT}`; while (fs > 7 && g.measureText(s).width > w - 8){ fs -= 0.5; g.font = `${wt} ${fs}px ${FONT}`; }   // 넘치면 글자를 줄임 (자르지 않음)
        g.fillStyle = l[1] || c.c || '#000'; g.textBaseline = 'middle';
        const al = c.al || 'center'; g.textAlign = al; const tx = al === 'right' ? x + w - 8 : al === 'left' ? x + 8 : x + w / 2;
        g.fillText(s, tx, yy + lh[i] / 2); yy += lh[i]; });
    });
    g.lineWidth = bw; placed.forEach(({ c, x, y, w, h }) => { g.strokeStyle = c.bd || bd; g.strokeRect(x + .5, y + .5, w - 1, h - 1); });
    return cv;
  }
  function stack(parts, bg = '#fff'){   // 캔버스 여러 개를 위아래로 이어 붙임 (너비는 가장 넓은 것)
    const W = Math.max(...parts.map(p => p.width)), H = parts.reduce((a, p) => a + p.height, 0);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    let y = 0; parts.forEach(p => { g.drawImage(p, 0, y); y += p.height; }); return cv;
  }

  /* ---------------- 데이터 ---------------- */
  async function load(ym, year, q){
    const [Y, M] = ym.split('-').map(Number);
    const mf = iso(new Date(Y, M - 1, 1)), mt = iso(new Date(Y, M, 0));
    const qs = iso(new Date(year, q * 3, 1)), qe = iso(new Date(year, q * 3 + 3, 0));
    const convP = [0, 2, 4, 6, 8, 10].map(m0 => ({ m0, from: iso(new Date(year, m0, 1)), to: iso(new Date(year, m0 + 2, 0)) }));
    const rp = (n, a, b) => sb.rpc(n, { p_from: a, p_to: b }).then(r => { if (r.error) throw r.error; return r.data || []; });
    const [mon, team, ins, qp, ls, ppl, ...conv] = await Promise.all([rp('perf', mf, mt), rp('perf_team', mf, mt), rp('perf_by_insurer', mf, mt), rp('perf', qs, qe),
      sb.rpc('last_sync').then(r => r.data).catch(() => null), loadPeople().catch(() => []), ...convP.map(p => rp('perf', p.from, p.to))]);
    const ord = {}; (ppl || []).forEach((p, i) => ord[p.id] = [p.created_at || '', i]);
    // 사람 목록: BM·스태프 빼고 팀 있는 사람, 팀 번호 → SM 먼저 → 들어온 순
    const people = mon.filter(r => r.team && !['BM', '스태프'].includes(r.grade))
      .sort((a, b) => tsort(a.team, b.team) || (b.grade === 'SM') - (a.grade === 'SM') || String((ord[a.member_id] || [''])[0]).localeCompare(String((ord[b.member_id] || [''])[0])) || String(a.name).localeCompare(String(b.name), 'ko'));
    const teams = team.filter(t => t.sm_name).sort((a, b) => tsort(a.team, b.team));
    const insBy = {}; ins.forEach(r => { const k = r.member_id; (insBy[k] = insBy[k] || {})[r.group_name] = r; });
    const extra = [...new Set(ins.map(r => r.group_name))].filter(g => !INS.some(x => x[0] === g)).map(g => [g, g, '#d9d9d9', '#ededed']);
    const qBy = {}; qp.forEach(r => qBy[r.member_id] = r);
    const convBy = conv.map(L => { const o = {}; L.forEach(r => o[r.member_id] = r); return o; });
    return { mon, people, teams, insBy, cols: INS.concat(extra), qBy, convP, convBy, asOf: ls ? String(ls).slice(0, 10) : iso(new Date()), Y, M, year, q };
  }

  /* ---------------- 1 · 2 보험사별 표 ---------------- */
  const sumIns = (ids, D, g) => ids.reduce((o, id) => { const r = (D.insBy[id] || {})[g]; if (r){ o.cnt += N(r.cnt); o.cmip += N(r.cmip); o.canp += N(r.canp); } return o; }, { cnt: 0, cmip: 0, canp: 0 });
  function insHead(D, lead, totalFirst){
    const h1 = [...lead.h1], h2 = [...lead.h2];
    const tot = [{ t: 'TOTAL', cs: 3, c: '#e00000', b: true }], tot2 = [{ t: totalFirst ? '건수' : 'TOTAL', c: '#e00000' }, { t: 'CMIP', c: '#e00000' }, { t: 'CANP', c: '#e00000' }];
    if (totalFirst){ h1.push(...tot); h2.push(...tot2); }
    D.cols.forEach(([, l, c1, c2]) => { const dk = ['#538dd5', '#76933c', '#31869b', '#0070c0'].includes(c1); h1.push({ t: l, cs: 3, bg: c1, b: true, c: dk ? '#fff' : '#000' }); ['건수', 'CMIP', 'CANP'].forEach(s => h2.push({ t: s, bg: c2, sz: 11, c: dk ? '#fff' : '#000' })); });
    if (!totalFirst){ h1.push(...tot); h2.push(...tot2); }
    return [{ h: 30, cells: h1 }, { h: 24, cells: h2 }];
  }
  function sheetSM(D){
    const rows = D.teams.map(t => { const ids = D.people.filter(p => p.team === t.team).map(p => p.member_id);
      return { name: `${t.team} ${t.sm_name}`, mem: N(t.members), ins: D.cols.map(([g]) => sumIns(ids, D, g)), tot: { cnt: N(t.cnt), cmip: N(t.cmip), canp: N(t.canp) } }; });
    const all = { name: '전체', mem: rows.reduce((a, r) => a + r.mem, 0), ins: D.cols.map((_, i) => ['cnt', 'cmip', 'canp'].reduce((o, k) => (o[k] = rows.reduce((a, r) => a + r.ins[i][k], 0), o), {})),
      tot: ['cnt', 'cmip', 'canp'].reduce((o, k) => (o[k] = rows.reduce((a, r) => a + r.tot[k], 0), o), {}) };
    const body = (r, last) => ({ h: last ? 40 : 34, cells: [{ t: r.name, bg: last ? '#fff' : '#d9d9d9', b: true }, { t: r.mem, bg: last ? '#fff' : '#d9d9d9', c: '#1f4e9a', b: true },
      ...r.ins.flatMap(v => [v.cnt, v.cmip, v.canp].map(x => ({ t: z(x), bg: last ? '#fff' : '#d9d9d9', sz: 12 }))),
      ...[r.tot.cnt, r.tot.cmip, r.tot.canp].map(x => ({ t: z(x), bg: last ? '#fff' : '#d9d9d9', sz: 12, b: true }))] });
    const head = insHead(D, { h1: [{ t: '이름', rs: 2, bg: '#bfbfbf', b: true }, { t: '팀원수', rs: 2, bg: '#bfbfbf', b: true }], h2: [] }, false);
    return grid({ cols: [120, 54, ...D.cols.flatMap(() => [44, 70, 82]), 52, 82, 96], rows: [...head, ...rows.map(r => body(r)), body(all, true)], bd: '#c00000' });
  }
  function sheetFC(D){
    const P = D.people, rk = rankOf(P, 'canp');
    const tlist = [...new Set(P.map(p => p.team))];
    const head = insHead(D, { h1: [{ t: `${Number(D.asOf.slice(5, 7))}/${D.asOf.slice(8, 10)}기준`, cs: 3, c: '#e00000', b: true, sz: 15 }], h2: [{ t: '순위', sz: 11 }, { t: '팀', sz: 11 }, { t: 'FC', sz: 11 }] }, true);
    const rows = P.map((p, i) => { const dark = tlist.indexOf(p.team) % 2 === 1, bg = dark ? '#a6a6a6' : '#d9d9d9', sm = p.grade === 'SM';
      return { h: 24, cells: [{ t: rk[i], bg: '#fff2cc', sz: 12 }, { t: tnum(p.team) === 999 ? p.team : tnum(p.team), bg: sm ? '#f4b183' : bg, sz: 12 }, { t: p.name, bg: sm ? '#f4b183' : bg, sz: 12, b: true },
        ...[p.cnt, p.cmip, p.canp].map(x => ({ t: z(x), bg: '#fff', sz: 12, b: true })),
        ...D.cols.flatMap(([g]) => { const v = sumIns([p.member_id], D, g); return [v.cnt, v.cmip, v.canp].map(x => ({ t: N(x) ? won(x) : '0', bg, sz: 11 })); })] }; });
    return grid({ cols: [40, 36, 64, 44, 76, 86, ...D.cols.flatMap(() => [40, 66, 74])], rows: [...head, ...rows], bd: '#7f7f7f' });
  }

  /* ---------------- 3 · 4 생명 실적 순위 (지점 사진 위에 제목) ---------------- */
  async function banner(title, W){
    const H = Math.round(W * 0.46), SC = 2, cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC;
    const g = cv.getContext('2d'); g.scale(SC, SC);
    const src = getPhoto();
    if (src){ const im = new Image(); await new Promise(ok => { im.onload = ok; im.onerror = ok; im.src = src; });
      if (im.width){ const r = W / H; let sw = im.width, sh = im.height; if (sw / sh > r) sw = sh * r; else sh = sw / r; g.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, 0, 0, W, H); } }
    else { const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#1b2a4a'); gr.addColorStop(1, '#0b1428'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.font = `700 ${W * 0.03}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,.35)'; g.textAlign = 'center'; g.fillText('지점 사진을 넣으면 여기에 나와요', W / 2, H * 0.22); }
    const [a, b] = title.split(' ', 2).length ? [title.split(' ')[0], title.slice(title.indexOf(' ') + 1)] : [title, ''];
    const fs = W * 0.085; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = `300 ${fs}px ${FONT}`; const wa = g.measureText(a + ' ').width; g.font = `800 ${fs}px ${FONT}`; const wb = g.measureText(b).width;
    let x = (W - wa - wb) / 2; const y = H * 0.70;
    g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = 14; g.fillStyle = '#fff';
    g.font = `300 ${fs}px ${FONT}`; g.fillText(a, x, y); x += wa; g.font = `800 ${fs}px ${FONT}`; g.fillText(b, x, y);
    return cv;
  }
  function watermark(cv){   // 표 가운데 흐린 지점 이름
    const g = cv.getContext('2d'); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); const W = cv.width, H = cv.height; g.globalAlpha = .09; g.fillStyle = '#1f3c88'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${W * 0.07}px ${FONT}`; g.fillText('POWER BRANCH', W / 2, H * 0.48); g.font = `600 ${W * 0.03}px ${FONT}`; g.fillText('AZ Financial Service', W / 2, H * 0.48 + W * 0.06); g.restore(); return cv;
  }
  async function rankImg(D, kind){
    const sm = kind === 'SM';
    const L = sm ? D.teams.map(t => ({ name: `${t.team} ${t.sm_name}`, mem: N(t.members), cnt: N(t.cnt), cmip: N(t.cmip), canp: N(t.canp) }))
      : D.people.filter(p => N(p.cnt) > 0).map(p => ({ team: tnum(p.team) === 999 ? p.team : tnum(p.team), name: p.name, cnt: N(p.cnt), cmip: N(p.cmip), canp: N(p.canp) }));
    L.sort((a, b) => b.canp - a.canp || b.cnt - a.cnt); const rk = rankOf(L, 'canp');
    const cols = sm ? [64, 144, 76, 64, 118, 140] : [64, 64, 100, 76, 130, 150];
    const W = cols.reduce((a, b) => a + b, 0);
    const hd = { h: 34, cells: (sm ? ['', '이름', '팀원수', '건수', 'CMIP', 'CANP'] : ['', '팀', 'FC', '건수', 'CMIP', 'CANP']).map((t, i) => ({ t, b: true, sz: 15, bg: i === 5 ? '#dce6f1' : '#fff' })) };
    const body = L.map((r, i) => ({ h: 30, cells: [{ t: rk[i], sz: 15 }, ...(sm ? [{ t: r.name, b: true, sz: 15 }, { t: r.mem, sz: 15 }] : [{ t: r.team, b: true, sz: 15 }, { t: r.name, b: true, sz: 15 }]),
      { t: dash(r.cnt), sz: 15, al: 'right' }, { t: dash(r.cmip), sz: 15, al: 'right', b: true }, { t: dash(r.canp), sz: 15, al: 'right', b: true, bg: '#dce6f1' }] }));
    if (!body.length) body.push({ h: 34, cells: [{ t: '그달 생보 실적이 아직 없어요', cs: 6, c: '#666' }] });
    const tot = sm ? [{ h: 32, cells: [{ t: 'TOTAL', cs: 2, b: true, sz: 16 }, { t: '' }, { t: z(L.reduce((a, r) => a + r.cnt, 0)), al: 'right', b: true, sz: 16 }, { t: z(L.reduce((a, r) => a + r.cmip, 0)), al: 'right', b: true, sz: 16 }, { t: z(L.reduce((a, r) => a + r.canp, 0)), al: 'right', b: true, sz: 16 }].map(c => ({ ...c, bg: '#0b2fa0', c: '#fff' })) }] : [];
    const tb = watermark(grid({ cols, rows: [hd, ...body, ...tot], bd: '#bfbfbf' }));
    return stack([await banner(`${kind} 생명 실적 순위`, W), tb]);
  }

  /* ---------------- 5 컨벤션 남은필달 ---------------- */
  function teamBlocks(D, rowFn, h){
    const out = []; const tl = [...new Set(D.people.map(p => p.team))];
    tl.forEach(t => { const L = D.people.filter(p => p.team === t);
      L.forEach((p, i) => { const cells = rowFn(p); if (i === 0) cells.unshift({ t: t, rs: L.length, b: true, sz: 26, bg: '#b8cce4', bd: '#7f7f7f' }); out.push({ h, cells }); }); });
    return out;
  }
  function sheetConv(D){
    const C = cfg(), lim = `${man(C.cmip)}/${man(C.canp)}`;
    const head = [
      { h: 84, cells: [{ t: `${D.year} 컨벤션`, cs: 2 + 12 + 3, b: true, sz: 46, bg: '#ccc0da' }] },
      { h: 76, cells: [{ t: '팀', rs: 2, b: true, sz: 28, bg: '#b1a0c7' }, { t: 'FC', rs: 2, b: true, sz: 26, bg: '#b1a0c7' },
        ...D.convP.map(p => ({ t: [[`${p.m0 + 1},${p.m0 + 2}`, '#000', 1.5], [lim, '#e00000', 1.5]], cs: 2, sz: 13 })), { t: '달성', cs: 3, sz: 22 }] },
      { h: 34, cells: [...D.convP.flatMap(() => [{ t: '남은필달 CMIP', sz: 12 }, { t: '남은필달 CANP', sz: 12 }]), { t: '달성횟수', sz: 14 }, { t: '구분', sz: 14 }, { t: '메달', sz: 14 }] },
    ];
    const TIER = [[6, 'GOLD'], [5, 'SILVER'], [4, 'BRONZE'], [3, 'CHALLENGE']];
    const body = teamBlocks(D, p => {
      let n = 0;
      const cells = D.convP.flatMap((_, i) => { const r = D.convBy[i][p.member_id] || {}; const a = N(r.cmip) - C.cmip, b = N(r.canp) - C.canp; if (b >= 0) n++;
        return [a, b].map(v => v >= 0 ? { t: wsign(v), bg: '#ffff00', c: '#e00000', b: true, sz: 14, al: 'right', bd: '#e00000' } : { t: wsign(v), sz: 14, al: 'right', bd: '#e00000', b: false }); });
      const tier = TIER.find(([k]) => n >= k);
      return [{ t: p.name, bg: p.grade === 'SM' ? '#b1a0c7' : '#e4dfec', sz: 17, b: true, bd: '#7f7f7f' }, ...cells, { t: n || '', sz: 15, b: false, bd: '#e00000' }, { t: tier ? tier[1] : '', sz: 12, bd: '#e00000' }, { t: '', bd: '#e00000' }];
    }, 25);
    return grid({ cols: [80, 94, ...D.convP.flatMap(() => [130, 130]), 76, 92, 60], rows: [...head, ...body], bd: '#000' });
  }

  /* ---------------- 6 수당율 (분기) + 이번 컨벤션 ---------------- */
  function sheetRate(D){
    const C = cfg(), qm = [1, 2, 3].map(i => D.q * 3 + i), now = new Date(), cm = Math.floor(now.getMonth() / 2) * 2, ci = cm / 2;
    const lim = `${man(C.cmip)}/${man(C.canp)}`;
    const head = [
      { h: 78, cells: [{ t: '팀', rs: 2, b: true, sz: 30, bg: '#1f3864', c: '#fff' }, { t: 'FC', rs: 2, b: true, sz: 28, bg: '#1f3864', c: '#fff' },
        { t: `수당율 ${qm.join(',')}`, cs: 2, b: true, sz: 20 }, { t: [[`${cm + 1}월 ${cm + 2}월`, '#000', 1.25], [lim, '#e00000', 1.25]], cs: 2, sz: 16, b: true }] },
      { h: 26, cells: [{ t: '100%', sz: 12 }, { t: '90%', sz: 12 }, { t: '남은필달 CMIP', sz: 12 }, { t: '남은필달 CANP', sz: 12 }] },
    ];
    const body = teamBlocks(D, p => {
      const q = N((D.qBy[p.member_id] || {}).canp), a = q - C.r100, b = q - C.r90;
      const cv = (D.year === now.getFullYear() ? D.convBy[ci] : {})[p.member_id] || {}, x = N(cv.cmip) - C.cmip, y = N(cv.canp) - C.canp;
      const rc = (v) => v >= 0 ? { t: won(Math.round(v)), bg: '#ffff00', b: true, sz: 14, bd: '#e00000' } : { t: '-' + won(Math.abs(Math.round(v))), c: '#e00000', b: false, sz: 14, bd: '#e00000' };
      const wc = (v) => v >= 0 ? { t: wsign(v), bg: '#ffff00', c: '#e00000', b: true, sz: 14, al: 'right', bd: '#e00000' } : { t: wsign(v), sz: 14, al: 'right', b: false, bd: '#e00000' };
      return [{ t: p.name, bg: '#b8cce4', sz: 16, b: true, bd: '#7f7f7f' }, rc(a), rc(b), wc(x), wc(y)];
    }, 29);
    body.forEach(r => { if (r.cells[0].rs) Object.assign(r.cells[0], { bg: '#b8cce4' }); });
    return grid({ cols: [84, 92, 124, 124, 116, 128], rows: [...head, ...body], bd: '#000' });
  }

  /* ---------------- 화면 ---------------- */
  const SHEETS = [
    ['sm', 'SM 보험사별 표', D => sheetSM(D)], ['fc', 'FC 보험사별 표', D => sheetFC(D)],
    ['smr', 'SM 생명 실적 순위', D => rankImg(D, 'SM')], ['fcr', 'FC 생명 실적 순위', D => rankImg(D, 'FC')],
    ['conv', '컨벤션 남은필달', D => sheetConv(D)], ['rate', '수당율 분기', D => sheetRate(D)],
  ];
  const St = {};
  async function view(box){
    const n = new Date(); St.ym = St.ym || iso(n).slice(0, 7);
    const Y = Number(St.ym.slice(0, 4)), q = Math.floor((Number(St.ym.slice(5, 7)) - 1) / 3), C = cfg();
    box.innerHTML = `<div class="card"><div class="card-h"><h2>실적표 만들기</h2><input type="month" id="psM" value="${St.ym}" style="width:auto;padding:4px 8px" /></div>
        <div class="muted">앱 실적(에즈 동기화)으로 비서가 엑셀로 만들던 실적표 6장을 자동으로 만들어요. 생보 · 접수일 기준 · 정상+미결 (랭킹과 같아요). 보험사별 표·순위는 고른 달, 컨벤션은 그해 1·2월~11·12월, 수당율은 고른 달이 든 분기예요.</div>
        <div class="sec-btns" style="margin-top:10px"><button class="btn" id="psAll" disabled>6장 모두 저장</button><label class="btn ghost" style="cursor:pointer">지점 사진 ${getPhoto() ? '바꾸기' : '넣기'}<input type="file" accept="image/*" id="psPh" hidden /></label>${getPhoto() ? '<button class="btn ghost" id="psPhX">사진 빼기</button>' : ''}<button class="btn ghost" id="psCfgB">기준 금액</button></div>
        <div id="psCfg" style="display:none;margin-top:10px"><div class="muted" style="margin-bottom:6px">이 기기에 저장돼요. 바뀌면 고쳐 주세요.</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">${[['cmip', '컨벤션 CMIP (두 달)'], ['canp', '컨벤션 CANP (두 달)'], ['r100', '수당율 100% 분기 CANP'], ['r90', '수당율 90% 분기 CANP']].map(([k, l]) => `<div><label>${l}</label><input type="number" data-cf="${k}" value="${C[k]}" step="10000" /></div>`).join('')}</div>
          <button class="btn small" id="psCfgS" style="margin-top:8px">기준 저장</button> <button class="btn small ghost" id="psCfgR" style="margin-top:8px">처음 값으로</button></div>
        <div class="muted" style="margin-top:8px;font-size:11.5px">지점 사진은 순위 이미지 배경으로만 쓰고 이 기기에만 저장해요 (서버에 안 올림).</div></div>
      <div id="psOut"><div class="card"><div class="empty loading">실적표 만드는 중…</div></div></div>`;
    $('psM').onchange = () => { if ($('psM').value){ St.ym = $('psM').value; view(box); } };
    $('psCfgB').onclick = () => { const e = $('psCfg'); e.style.display = e.style.display === 'none' ? '' : 'none'; };
    $('psCfgS').onclick = () => { const o = {}; box.querySelectorAll('[data-cf]').forEach(i => { const v = Number(i.value); if (v > 0) o[i.dataset.cf] = v; }); try { localStorage.setItem(CFG_KEY, JSON.stringify(o)); } catch (_) {} toast('기준을 저장했어요'); view(box); };
    $('psCfgR').onclick = () => { try { localStorage.removeItem(CFG_KEY); } catch (_) {} view(box); };
    $('psPh').onchange = () => { const f = $('psPh').files[0]; if (!f) return; const r = new FileReader(); r.onload = async () => {
      const im = new Image(); await new Promise(ok => { im.onload = ok; im.onerror = ok; im.src = r.result; }); if (!im.width) return toast('사진을 못 읽었어요');
      const s = Math.min(1, 1400 / im.width), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      try { localStorage.setItem(PHOTO_KEY, c.toDataURL('image/jpeg', 0.82)); toast('지점 사진을 넣었어요'); } catch (_) { toast('사진이 너무 커서 저장 못 했어요'); } view(box); }; r.readAsDataURL(f); };
    if ($('psPhX')) $('psPhX').onclick = () => { try { localStorage.removeItem(PHOTO_KEY); } catch (_) {} view(box); };
    let D; try { D = await load(St.ym, Y, q); } catch (e) { $('psOut').innerHTML = `<div class="card warn">실적을 못 불러왔어요: ${esc(e.message || String(e))}</div>`; return; }
    if (!document.body.contains(box)) return;
    const made = [];
    for (const [k, l, fn] of SHEETS){ try { made.push({ k, l, cv: await fn(D) }); } catch (e) { made.push({ k, l, err: e.message || String(e) }); } }
    const tag = `${D.Y}년${D.M}월`;
    const fname = (m) => `${m.k === 'conv' ? `${D.year}년` : m.k === 'rate' ? `${D.year}년${D.q + 1}분기` : tag}_${m.l.replace(/\s/g, '')}.png`;
    $('psOut').innerHTML = made.map((m, i) => `<div class="card"><div class="card-h"><h2>${i + 1}. ${esc(m.l)}</h2>${m.cv ? `<button class="btn small" data-psv="${i}">이미지 저장</button>` : ''}</div>
      ${m.cv ? `<div style="overflow:auto;border:1px solid var(--line2);border-radius:10px;max-height:70vh"><img src="${m.cv.toDataURL('image/png')}" alt="${esc(m.l)}" style="display:block;${m.cv.width > 2400 ? `width:${Math.round(m.cv.width / 2)}px;max-width:none` : 'width:100%'}" /></div>` : `<div class="card warn">${esc(m.err)}</div>`}</div>`).join('')
      + `<div class="muted" style="text-align:center;margin:4px 0 12px">기준일 ${esc(D.asOf)} (마지막 에즈 동기화)</div>`;
    const blobOf = (cv) => new Promise(ok => cv.toBlob(ok, 'image/png'));
    const save = async (list) => {
      const files = []; for (const m of list) files.push(new File([await blobOf(m.cv)], fname(m), { type: 'image/png' }));
      if (isMobile() && navigator.canShare && navigator.canShare({ files })){ try { await navigator.share({ files, title: '실적표' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      for (const f of files){ const u = URL.createObjectURL(f), a = document.createElement('a'); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); await new Promise(r => setTimeout(r, 350)); }
      toast(files.length > 1 ? `${files.length}장 저장했어요` : '저장했어요');
    };
    box.querySelectorAll('[data-psv]').forEach(b => b.onclick = () => save([made[Number(b.dataset.psv)]]));
    const ok = made.filter(m => m.cv); $('psAll').disabled = !ok.length; $('psAll').textContent = `${ok.length}장 모두 저장`; $('psAll').onclick = () => save(ok);
  }
  return { view };
})();
