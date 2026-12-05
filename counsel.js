/* 공용 상담자료실 (db/057, 서정원 2026-12-05)
   지점원 의견: "상담자료를 각자 앨범에 정리할 필요 없이 공용으로. 좋은 자료 올리면 알아서 분류되고 누구든 공유"
   - 누구나 이미지·PDF를 올림 → 올리기 전에 AI(daily-notify counsel_read)가 주제·제목·요약·키워드를 붙이고,
     실제 고객 개인정보가 보이면 올리지 않음(파일을 저장하지 않고 돌려보냄)
   - 주제별로 찾아 보고, 카톡으로 바로 보내기(폰 공유하기). 보낸 횟수로 '많이 보낸 자료'
   - 지우기·주제 고치기: 올린 사람, 운영자·지점장·총무 */
const COUNSEL = (function () {
  const TOPICS = ['암', '뇌·심장', '실손·의료비', '간병·치매', '연금·노후', '종신·사망', '저축·목돈', '어린이·태아', '운전자·자동차', '상속·세금', '상담 화법', '보험 상식', '기타'];
  const BUCKET = 'counsel-docs', MAX = 10 * 1024 * 1024;
  const urls = {};   // 서명 URL (10분)
  const isAdmin = () => !!(S.me && (S.me.is_owner || ['BM', '스태프'].includes(S.me.grade)));
  const mine = (d) => d.uploaded_by === S.me.id;
  async function signed(list){
    const need = list.filter(d => !urls[d.id] || urls[d.id].at < Date.now() - 500000);
    if (window.PF_DEMO){ need.forEach(d => { urls[d.id] = { u: d._demo || '', at: Date.now() }; }); return; }
    if (!need.length) return;
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(need.map(d => d.storage_path), 600);
    (data || []).forEach((r, i) => { if (r.signedUrl) urls[need[i].id] = { u: r.signedUrl, at: Date.now() }; });
  }
  const isImg = (d) => /^image\//.test(d.mime || '');

  async function render(box){
    if (!box) return;
    S.cdT = S.cdT || ''; S.cdQ = S.cdQ || ''; S.cdSort = S.cdSort || 'new';
    box.innerHTML = '<div class="card"><div class="empty loading">불러오는 중…</div></div>';
    const { data, error } = await sb.from('counsel_docs').select('*').order('created_at', { ascending: false }).limit(500);
    if (!box.isConnected) return;
    if (error) return (box.innerHTML = `<div class="card"><div class="empty">${esc(error.message)}</div></div>`);
    const all = data || [];
    const cnt = {}; all.forEach(d => { cnt[d.topic] = (cnt[d.topic] || 0) + 1; });
    const q = S.cdQ.replace(/\s/g, '').toLowerCase();
    let rows = all.filter(d => (!S.cdT || d.topic === S.cdT) && (!q || `${d.title}${d.summary || ''}${(d.tags || []).join('')}${d.topic}`.replace(/\s/g, '').toLowerCase().includes(q)));
    if (S.cdSort === 'top') rows = rows.slice().sort((a, b) => (b.shares - a.shares) || (b.created_at > a.created_at ? 1 : -1));
    if (S.cdSort === 'mine') rows = rows.filter(mine);
    const shown = rows.slice(0, 60);
    await signed(shown.filter(isImg));
    const ids = [...new Set(all.map(d => d.uploaded_by))];
    const { data: ppl } = ids.length ? await sb.from('profiles').select('id,name').in('id', ids) : { data: [] };
    const nm = (id) => (ppl || []).find(p => p.id === id)?.name || '';
    box.innerHTML = `<div class="card"><div class="card-h"><h2>상담자료실</h2><button class="btn small" id="cdUp">자료 올리기</button></div>
        <div class="muted" style="font-size:13px">좋은 상담자료를 올리면 AI가 주제별로 정리해요. 누구나 찾아서 카톡으로 바로 보낼 수 있어요.</div>
        <input id="cdQ" placeholder="찾기 (예: 표적항암, 간병비, 5세대)" value="${esc(S.cdQ)}" style="margin-top:10px" />
        <div class="cd-topics">${[['', `전체 ${all.length}`], ...TOPICS.filter(t => cnt[t]).map(t => [t, `${t} ${cnt[t]}`])].map(([k, l]) => `<button data-cdt="${esc(k)}" class="${S.cdT === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
        <div class="seg seg-sm" style="margin-top:8px">${[['new', '최신'], ['top', '많이 보낸'], ['mine', '내가 올린']].map(([k, l]) => `<button data-cds="${k}" class="${S.cdSort === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div id="cdNew"></div>
      ${shown.length ? `<div class="cd-grid">${shown.map(d => `<button class="cd-item" data-cd="${d.id}">
          <span class="cd-th">${isImg(d) && urls[d.id]?.u ? `<img src="${esc(urls[d.id].u)}" alt="" loading="lazy" />` : `<span class="cd-pdf">PDF</span>`}</span>
          <b>${esc(d.title)}</b><span class="sub">${esc(d.topic)}${d.shares ? ` · ${d.shares}번 보냄` : ''}</span></button>`).join('')}</div>`
        : `<div class="card"><div class="empty">${all.length ? '찾는 자료가 없어요.' : '아직 올린 자료가 없어요.<br><span class="sub">위의 "자료 올리기"로 첫 자료를 올려 주세요.</span>'}</div></div>`}`;
    const re = () => render(box);
    let tq; $('cdQ').oninput = (e) => { clearTimeout(tq); tq = setTimeout(() => { S.cdQ = e.target.value; re().then(() => { const el = $('cdQ'); if (el){ el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 350); };
    box.querySelectorAll('[data-cdt]').forEach(b => b.onclick = () => { S.cdT = b.dataset.cdt; re(); });
    box.querySelectorAll('[data-cds]').forEach(b => b.onclick = () => { S.cdSort = b.dataset.cds; re(); });
    box.querySelectorAll('[data-cd]').forEach(b => b.onclick = () => viewer(all.find(d => d.id === b.dataset.cd), nm, re));
    $('cdUp').onclick = () => uploader($('cdNew'), re);
  }

  /* ---------- 크게 보기 · 카톡 보내기 ---------- */
  async function viewer(d, nm, after){
    document.getElementById('ldSheet')?.remove();
    await signed([d]); const u = urls[d.id]?.u || '';
    sb.rpc('counsel_count', { p_id: d.id, p_kind: 'view' }).then(() => {}, () => {});
    const can = mine(d) || isAdmin();
    const w = document.createElement('div'); w.id = 'ldSheet'; w.className = 'nt-wrap';
    w.innerHTML = `<div class="nt-card cd-view" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">${esc(d.title)}</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
      <div class="cd-big">${isImg(d) ? (u ? `<img src="${esc(u)}" alt="" />` : '<div class="empty">미리보기를 못 불러왔어요</div>') : `<div class="cd-pdf big">PDF</div><div class="sub" style="text-align:center">${esc(d.file_name || '')}</div>`}</div>
      <div class="sub" style="margin-top:8px"><span class="tag t-sub">${esc(d.topic)}</span> ${esc(nm(d.uploaded_by))} · ${String(d.created_at).slice(2, 10).replace(/-/g, '.')} 올림${d.shares ? ` · ${d.shares}번 보냄` : ''}</div>
      ${d.summary ? `<div style="margin-top:6px;font-size:14px;line-height:1.55">${esc(d.summary)}</div>` : ''}
      ${(d.tags || []).length ? `<div class="cd-tags">${d.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
      <button class="btn block" id="cdShare" style="margin-top:12px">카톡으로 보내기</button>
      <div class="row" style="gap:8px;margin-top:8px"><button class="btn ghost" style="flex:1" id="cdOpen">${isImg(d) ? '원본 크게 보기' : 'PDF 열기'}</button>${can ? '<button class="btn ghost" style="flex:1" id="cdEdit">고치기</button>' : ''}</div>
      <div class="sub" style="margin-top:8px">고객에게 보내기 전에 내용이 지금도 맞는지 한 번 확인해 주세요.</div></div>`;
    document.body.appendChild(w);
    const close = () => w.remove(); $('ldX').onclick = close; w.onclick = (e) => { if (e.target === w) close(); };
    $('cdOpen').onclick = () => { if (u) window.open(u, '_blank', 'noopener'); else toast('파일을 못 불러왔어요'); };
    $('cdShare').onclick = async () => {
      try {
        const blob = await (await fetch(u)).blob();
        const ext = isImg(d) ? (d.mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg') : 'pdf';
        const file = new File([blob], `${d.title.replace(/[\\/:*?"<>|]/g, '')}.${ext}`, { type: d.mime || blob.type });
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: d.title });
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); toast('저장했어요. 카톡에서 사진·파일로 보내 주세요'); }
        sb.rpc('counsel_count', { p_id: d.id, p_kind: 'share' }).then(() => {}, () => {});
      } catch (e) { if (e && e.name !== 'AbortError') toast('보내기 실패: ' + (e.message || e)); }
    };
    if ($('cdEdit')) $('cdEdit').onclick = () => editSheet(d, () => { close(); after(); });
  }
  function editSheet(d, after){
    document.getElementById('ldSheet')?.remove();
    const w = document.createElement('div'); w.id = 'ldSheet'; w.className = 'nt-wrap';
    w.innerHTML = `<div class="nt-card" role="dialog" aria-modal="true"><div class="row-b"><h2 style="margin:0">자료 고치기</h2><button class="icon-btn" id="ldX" aria-label="닫기">${ic('x')}</button></div>
      <label>제목</label><input id="ceT" maxlength="80" value="${esc(d.title)}" />
      <label>주제</label><select id="ceTp">${TOPICS.map(t => `<option ${t === d.topic ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label>설명</label><textarea id="ceS" rows="3" maxlength="400">${esc(d.summary || '')}</textarea>
      <button class="btn block" id="ceSave" style="margin-top:12px">저장</button><button class="btn ghost block" id="ceDel" style="margin-top:8px">자료 지우기</button></div>`;
    document.body.appendChild(w);
    const close = () => w.remove(); $('ldX').onclick = close; w.onclick = (e) => { if (e.target === w) close(); };
    $('ceSave').onclick = async () => {
      const row = { title: $('ceT').value.trim(), topic: $('ceTp').value, summary: $('ceS').value.trim() || null };
      if (!row.title) return toast('제목을 넣어 주세요'); if (typeof piiBlock === 'function' && piiBlock(row.title, row.summary || '')) return;
      const { error } = await sb.from('counsel_docs').update(row).eq('id', d.id); if (error) return toast(error.message); toast('고쳤어요'); close(); after();
    };
    $('ceDel').onclick = async () => { if (!confirm('이 자료를 지울까요? 모두의 자료실에서 사라져요.')) return;
      if (!window.PF_DEMO) await sb.storage.from(BUCKET).remove([d.storage_path]);
      const { error } = await sb.from('counsel_docs').delete().eq('id', d.id); if (error) return toast(error.message); toast('지웠어요'); close(); after(); };
  }

  /* ---------- 올리기: 고르기 → AI가 읽고 분류·개인정보 확인 → 확인 후 올리기 ---------- */
  const toB64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
  async function shrink(f){   // 사진은 긴 변 1800px JPEG로 (올리는 파일도 이걸로: 빠르고 가벼움)
    const bm = await createImageBitmap(f); const sc = Math.min(1, 1800 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas'); c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
    const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); cx.drawImage(bm, 0, 0, c.width, c.height);
    return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
  }
  async function aiRead(blob, mime){
    if (window.PF_DEMO){ await new Promise(r => setTimeout(r, 900)); return (window.COUNSEL_DEMO_READ || (() => ({ topic: '실손·의료비', title: '5세대 실손 바뀌는 점 한 장', summary: '5세대 실손에서 달라지는 자기부담과 비급여 보장을 한눈에 보여 줘요. 실손 전환을 고민하는 고객 상담에 좋아요.', tags: ['5세대 실손', '비급여', '자기부담'], pii: false, pii_note: '' })))(); }
    const { data: ss } = await sb.auth.getSession();
    return fetch(DAILY_FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + ss.session.access_token }, body: JSON.stringify({ action: 'counsel_read', file: { mime, data: await toB64(blob) } }) })
      .then(r => r.json()).catch(e => ({ error: e.message }));
  }
  function uploader(el, after){
    if (!el) return;
    el.innerHTML = `<div class="card" style="border-left:4px solid var(--accent)"><div class="card-h"><h2>자료 올리기</h2><button class="btn small ghost" id="cuX">닫기</button></div>
      <div class="muted" style="font-size:13px">사진(JPG·PNG)이나 PDF, 10MB까지. 한 번에 5개까지 고를 수 있어요.<br>올린 자료는 지점 모두가 봐요. <b>고객 이름·연락처·주민번호·증권번호가 보이는 자료는 올라가지 않아요.</b> 가리고 올려 주세요.</div>
      <input type="file" id="cuF" accept="image/jpeg,image/png,image/webp,application/pdf" multiple style="margin-top:10px" /><div id="cuL"></div></div>`;
    $('cuX').onclick = () => { el.innerHTML = ''; };
    $('cuF').onchange = async () => {
      const files = [...$('cuF').files].slice(0, 5); const L = $('cuL'); L.innerHTML = '';
      for (const f of files){
        const row = document.createElement('div'); row.className = 'cu-row'; row.innerHTML = `<div class="row-b"><b>${esc(f.name)}</b><span class="sub">AI가 읽는 중…</span></div>`; L.appendChild(row);
        try {
          const pdf = f.type === 'application/pdf';
          if (!pdf && !/^image\//.test(f.type)) throw new Error('사진이나 PDF만 올릴 수 있어요');
          if (f.size > MAX) throw new Error('10MB 넘는 파일은 올릴 수 없어요');
          const blob = pdf ? f : await shrink(f), mime = pdf ? 'application/pdf' : 'image/jpeg';
          const r = await aiRead(blob, mime);
          if (r.error) throw new Error(r.error);
          if (r.pii){ row.innerHTML = `<div class="row-b"><b>${esc(f.name)}</b><span class="tag t-bad">못 올려요</span></div><div class="cu-warn">고객 개인정보가 보여요${r.pii_note ? ` (${esc(r.pii_note)})` : ''}. 이름·연락처 같은 부분을 가리고 다시 올려 주세요. 이 파일은 저장하지 않았어요.</div>`; continue; }
          const th = pdf ? '<span class="cd-pdf">PDF</span>' : `<img src="${URL.createObjectURL(blob)}" alt="" />`;
          row.innerHTML = `<div class="cu-pre"><span class="cd-th">${th}</span><div style="flex:1;min-width:0">
              <label>제목</label><input data-cu="t" maxlength="80" value="${esc(r.title || f.name.replace(/\.\w+$/, ''))}" />
              <label>주제 <span class="sub">— AI가 고름</span></label><select data-cu="tp">${TOPICS.map(t => `<option ${t === r.topic ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
            <label>설명</label><textarea data-cu="s" rows="2" maxlength="400">${esc(r.summary || '')}</textarea>
            ${(r.tags || []).length ? `<div class="cd-tags">${r.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
            <button class="btn block" data-cu="go" style="margin-top:8px">올리기</button>`;
          row.querySelector('[data-cu="go"]').onclick = async (ev) => {
            const b = ev.currentTarget, title = row.querySelector('[data-cu="t"]').value.trim(), summary = row.querySelector('[data-cu="s"]').value.trim();
            if (!title) return toast('제목을 넣어 주세요'); if (typeof piiBlock === 'function' && piiBlock(title, summary)) return;
            b.disabled = true; b.textContent = '올리는 중…';
            const path = `${S.me.id}/${crypto.randomUUID()}.${pdf ? 'pdf' : 'jpg'}`;
            if (!window.PF_DEMO){ const { error: e1 } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: mime }); if (e1){ b.disabled = false; b.textContent = '올리기'; return toast('파일 올리기 실패: ' + e1.message); } }
            const ins = { title, summary: summary || null, topic: row.querySelector('[data-cu="tp"]').value, tags: r.tags || [], storage_path: path, mime, file_name: f.name.slice(0, 120), size: blob.size, uploaded_by: S.me.id };
            if (window.PF_DEMO) ins._demo = URL.createObjectURL(blob);
            const { error } = await sb.from('counsel_docs').insert(ins);
            if (error){ if (!window.PF_DEMO) await sb.storage.from(BUCKET).remove([path]); b.disabled = false; b.textContent = '올리기'; return toast('저장 실패: ' + error.message); }
            row.innerHTML = `<div class="row-b"><b>${esc(title)}</b><span class="tag t-ok">올렸어요</span></div>`;
            if (![...L.querySelectorAll('[data-cu="go"]')].length) setTimeout(after, 700);
          };
        } catch (e) { row.innerHTML = `<div class="row-b"><b>${esc(f.name)}</b><span class="tag t-bad">실패</span></div><div class="cu-warn">${esc(e.message || String(e))}</div>`; }
      }
    };
  }
  return { render, TOPICS };
})();
