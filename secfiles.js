/* 비서에게 요청 · 첨부파일 (db/054, 서정원 2026-12-04)
   · FC: 요청할 때(또는 보완할 때) 파일 선택 → 이 폰에서 파일마다 새 키로 잠근 뒤(AES-256-GCM) 비공개 저장소에 올림
   · 비서: 요청함에서 미리보기 · 저장 · 출력. 열 때마다 서버가 키를 내주며 기록을 남김(FC도 요청 기록에서 봄)
   · 완료·취소 7일 뒤 키와 파일이 지워짐. 저장소에는 잠긴 덩어리만 있어 주소가 새도 못 읽음
   · 화면 규칙: 이모지 없음, 글자 버튼, 파일 종류는 확장자 글자 배지 */
window.SECF = (function(){
  const DEMO = () => !!window.PF_DEMO || /[?&]demo=/.test(location.search);   // 앱이 주소의 ?demo= 를 지울 수 있어서 PF_DEMO도 봄
  const MAX = 20 * 1024 * 1024, MAX_N = 10;
  const BLOCK = /\.(exe|msi|bat|cmd|com|scr|js|vbs|ps1|jar|apk|sh|dll)$/i;
  const MEM = {};   // 체험 모드: 잠긴 파일을 메모리에만
  const ext = (n) => (String(n || '').match(/\.([a-z0-9]{1,5})$/i) || [, ''])[1].toLowerCase();
  const kindOf = (name, mime) => { const e = ext(name), m = mime || '';
    if (/^image\//.test(m) || /^(jpe?g|png|gif|webp|heic|heif|bmp)$/.test(e)) return 'img';
    if (m === 'application/pdf' || e === 'pdf') return 'pdf';
    if (/^(xlsx?|csv)$/.test(e)) return 'xls'; if (/^(hwpx?)$/.test(e)) return 'hwp'; if (/^(docx?|txt|rtf)$/.test(e)) return 'doc'; if (/^(pptx?)$/.test(e)) return 'ppt';
    return 'etc'; };
  const badge = (name, mime) => { const k = kindOf(name, mime); return { k, t: k === 'img' ? (ext(name) || 'IMG').toUpperCase().replace('JPEG', 'JPG') : k === 'etc' ? (ext(name) || 'FILE').toUpperCase().slice(0, 4) : k.toUpperCase() }; };
  const printable = (f) => ['img', 'pdf'].includes(kindOf(f.name, f.mime || f.type)) && !/heic|heif/i.test(ext(f.name));
  const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB';
  const mobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function lock(file){
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await file.arrayBuffer());
    const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12);
    return { blob: new Blob([out], { type: 'application/octet-stream' }), key: b64(await crypto.subtle.exportKey('raw', key)) };
  }
  async function unlock(buf, keyB64, mime){
    const key = await crypto.subtle.importKey('raw', unb64(keyB64), 'AES-GCM', false, ['decrypt']);
    const u = new Uint8Array(buf);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12));
    return new Blob([pt], { type: mime || 'application/octet-stream' });
  }

  /* ---------------- 파일 선택 (FC 요청 폼 · 보완 · 비서 결과 파일) ---------------- */
  function picker(el, opts = {}){
    const st = { files: [] }, id = 'sfp' + Math.random().toString(36).slice(2, 7), left = () => MAX_N - (opts.already || 0) - st.files.length;
    el.innerHTML = `<div class="sf-drop" id="${id}">
        <div class="sf-drop-t"><b>${esc(opts.title || '파일 첨부')}</b><span>${esc(opts.hint || '사진 · PDF · 엑셀 · 한글 문서')} · 한 파일 20MB, ${MAX_N}개까지</span></div>
        <div class="sf-drop-b"><label class="btn small">파일 선택<input type="file" multiple hidden data-sfin /></label>${mobile() ? '<label class="btn small ghost">사진 찍기<input type="file" accept="image/*" capture="environment" hidden data-sfin /></label>' : ''}</div>
      </div><div class="sf-list" data-sfl></div>${opts.note === false ? '' : '<div class="sf-lock">파일은 이 기기에서 잠가서 보내요. 요청한 나와 비서만 열 수 있고, 열면 기록이 남아요. 완료 7일 뒤 지워져요.</div>'}`;
    const zone = el.querySelector('#' + id), list = el.querySelector('[data-sfl]');
    const draw = () => {
      list.innerHTML = st.files.map((f, i) => { const b = badge(f.name, f.type);
        return `<div class="sf-file"><span class="sf-type t-${b.k}">${f._thumb ? `<img src="${f._thumb}" alt="" />` : esc(b.t)}</span>
          <div class="sf-meta"><div class="sf-name">${esc(f.name)}</div><div class="sf-sub">${kb(f.size)}${f._err ? ` · <span class="sf-err">${esc(f._err)}</span>` : ''}</div><div class="sf-bar" data-sfb="${i}" hidden><i></i></div></div>
          <button type="button" class="btn small ghost" data-sfx="${i}">빼기</button></div>`; }).join('');
      list.querySelectorAll('[data-sfx]').forEach(b => b.onclick = () => { const f = st.files[+b.dataset.sfx]; if (f._thumb) URL.revokeObjectURL(f._thumb); st.files.splice(+b.dataset.sfx, 1); draw(); opts.onChange && opts.onChange(st.files); });
    };
    const add = (fl) => { const skip = [];
      [...fl].forEach(f => {
        if (BLOCK.test(f.name)) return skip.push(`${f.name}: 실행 파일은 못 보내요`);
        if (f.size > MAX) return skip.push(`${f.name}: 20MB 넘음`);
        if (!f.size) return skip.push(`${f.name}: 빈 파일`);
        if (left() <= 0) return skip.push(`${f.name}: ${MAX_N}개까지`);
        if (st.files.some(x => x.name === f.name && x.size === f.size)) return;
        if (kindOf(f.name, f.type) === 'img' && !/heic|heif/i.test(ext(f.name))) f._thumb = URL.createObjectURL(f);
        st.files.push(f); });
      if (skip.length) toast(skip.join(' / '));
      draw(); opts.onChange && opts.onChange(st.files); };
    el.querySelectorAll('[data-sfin]').forEach(inp => inp.onchange = () => { add(inp.files); inp.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('over'); }));
    zone.addEventListener('drop', e => add(e.dataTransfer.files));
    return {
      get files(){ return st.files; },
      clear(){ st.files.forEach(f => f._thumb && URL.revokeObjectURL(f._thumb)); st.files = []; draw(); },
      // 잠가서 올리고 요청에 붙임. 실패한 것만 남겨 다시 보낼 수 있게
      async upload(reqId){
        let ok = 0; const fail = [];
        for (let i = 0; i < st.files.length; i++){
          const f = st.files[i], bar = list.querySelector(`[data-sfb="${i}"]`); if (bar){ bar.hidden = false; bar.firstChild.style.width = '15%'; }
          try {
            const { blob, key } = await lock(f); if (bar) bar.firstChild.style.width = '55%';
            const path = `${reqId}/${crypto.randomUUID()}`;
            if (DEMO()) MEM[path] = blob;
            else { const { error } = await sb.storage.from('sec-files').upload(path, blob, { contentType: 'application/octet-stream', upsert: false }); if (error) throw error; }
            if (bar) bar.firstChild.style.width = '85%';
            const { error: e2 } = await sb.rpc('sec_file_add', { p_request: reqId, p_path: path, p_name: f.name.slice(0, 120), p_mime: (f.type || '').slice(0, 100) || null, p_size: f.size, p_key: key });
            if (e2){ if (!DEMO()) sb.storage.from('sec-files').remove([path]); throw e2; }
            if (bar) bar.firstChild.style.width = '100%'; f._done = true; ok++;
          } catch (e){ f._err = '못 보냄: ' + (e.message || e); fail.push(f.name); }
        }
        st.files = st.files.filter(f => !f._done); draw();
        return { ok, fail };
      },
    };
  }

  /* ---------------- 받은 파일 보기 · 저장 · 출력 ---------------- */
  async function fetchBlob(f, why){
    const { data: v, error } = await sb.rpc('sec_file_open', { p_id: f.id, p_why: why });
    if (error) throw error;
    let buf;
    if (DEMO()) buf = MEM[v.path] ? await MEM[v.path].arrayBuffer() : null;
    else { const { data: b, error: e2 } = await sb.storage.from('sec-files').download(v.path); if (e2) throw e2; buf = await b.arrayBuffer(); }
    if (!buf) throw new Error('파일을 찾지 못했어요');
    return unlock(buf, v.key, f.mime || v.mime);
  }
  async function save(f){
    const blob = await fetchBlob(f, 'save');
    const file = new File([blob], f.name, { type: blob.type });
    if (mobile() && navigator.canShare && navigator.canShare({ files: [file] })){ try { await navigator.share({ files: [file] }); return; } catch (e){ if (e.name === 'AbortError') return; } }
    const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  function printBlob(blob, f){
    const u = URL.createObjectURL(blob), img = kindOf(f.name, f.mime) === 'img';
    if (mobile()){   // 폰: 새 창으로 열고 거기서 공유 > 프린트
      window.open(u, '_blank', 'noopener'); toast('열린 화면에서 공유 > 프린트를 눌러 주세요'); setTimeout(() => URL.revokeObjectURL(u), 120000); return; }
    const fr = document.createElement('iframe'); fr.className = 'sf-print';
    const done = () => setTimeout(() => { fr.remove(); URL.revokeObjectURL(u); }, 60000);
    if (img) fr.srcdoc = `<!doctype html><html><head><title>${esc(f.name)}</title><style>@page{margin:10mm}html,body{margin:0}img{display:block;max-width:100%;max-height:100vh;margin:0 auto;object-fit:contain}</style></head><body><img src="${u}" onload="setTimeout(()=>{focus();print()},50)"></body></html>`;
    else { fr.src = u; fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e){ window.open(u, '_blank', 'noopener'); } }; }
    document.body.appendChild(fr); done();
  }
  async function print(f){ printBlob(await fetchBlob(f, 'print'), f); }
  async function preview(f, can){
    const blob = await fetchBlob(f, 'view'), u = URL.createObjectURL(blob), k = kindOf(f.name, f.mime);
    const ov = document.createElement('div'); ov.className = 'sf-ov sf-keep';
    ov.innerHTML = `<div class="sf-ov-box"><div class="sf-ov-h"><div class="sf-name">${esc(f.name)}</div><span class="sf-sub">${kb(f.size)}</span></div>
      <div class="sf-ov-body">${k === 'img' ? `<img src="${u}" alt="" />` : k === 'pdf' ? `<iframe src="${u}" title="미리보기"></iframe>` : '<div class="empty">이 파일은 미리보기가 안 돼요. 저장해서 열어 주세요.</div>'}</div>
      <div class="sf-ov-f"><button class="btn" data-a="save">저장</button>${can.print && printable(f) ? '<button class="btn" data-a="print">출력</button>' : ''}<button class="btn ghost" data-a="x">닫기</button></div></div>`;
    const close = () => { ov.remove(); URL.revokeObjectURL(u); };
    ov.onclick = (e) => { if (e.target === ov) close(); };
    ov.querySelector('[data-a="x"]').onclick = close;
    ov.querySelector('[data-a="save"]').onclick = () => run(() => save(f));
    if (ov.querySelector('[data-a="print"]')) ov.querySelector('[data-a="print"]').onclick = () => printBlob(blob, f);
    document.body.appendChild(ov);
  }
  async function run(fn, btn){ if (btn) btn.disabled = true; try { await fn(); } catch (e){ toast('파일을 열지 못했어요: ' + (e.message || e)); } finally { if (btn) btn.disabled = false; } }

  // 요청 하나의 첨부 목록. opts: { staff, canDel(f), onChange }
  function list(el, files, opts = {}){
    if (!el) return;
    const L = files || [];
    if (!L.length){ el.innerHTML = ''; return; }
    el.innerHTML = `<div class="sf-got">${L.length > 1 && opts.staff ? `<div class="sf-got-h"><span>첨부 ${L.length}개</span><button class="btn small ghost" data-sfall>모두 저장</button></div>` : ''}
      ${L.map(f => { const b = badge(f.name, f.mime);
        return `<div class="sf-file"><span class="sf-type t-${b.k}">${esc(b.t)}</span>
          <div class="sf-meta"><div class="sf-name">${esc(f.name)}</div><div class="sf-sub">${kb(f.size)}${f.from_sec ? ' · 비서가 올림' : ''}${opts.staff && !f.from_sec ? '' : ''}</div></div>
          <div class="sf-acts"><button class="btn small ghost" data-sfv="${f.id}">보기</button><button class="btn small" data-sfs="${f.id}">저장</button>${opts.staff ? (printable(f) ? `<button class="btn small" data-sfp="${f.id}">출력</button>` : '<button class="btn small ghost" disabled title="한글·엑셀 등은 저장한 뒤 그 프로그램에서 출력해 주세요">출력</button>') : ''}${opts.canDel && opts.canDel(f) ? `<button class="btn small ghost" data-sfd="${f.id}">빼기</button>` : ''}</div></div>`; }).join('')}</div>`;
    const by = (id) => L.find(x => x.id === id);
    el.querySelectorAll('[data-sfv]').forEach(b => b.onclick = () => run(() => preview(by(b.dataset.sfv), { print: !!opts.staff }), b));
    el.querySelectorAll('[data-sfs]').forEach(b => b.onclick = () => run(() => save(by(b.dataset.sfs)), b));
    el.querySelectorAll('[data-sfp]').forEach(b => b.onclick = () => run(() => print(by(b.dataset.sfp)), b));
    el.querySelectorAll('[data-sfd]').forEach(b => b.onclick = () => run(async () => { const f = by(b.dataset.sfd); if (!confirm(`'${f.name}' 파일을 뺄까요?`)) return;
      const { data: path, error } = await sb.rpc('sec_file_del', { p_id: f.id }); if (error) throw error;
      if (path && !DEMO()) sb.storage.from('sec-files').remove([path]); toast('뺐어요'); opts.onChange && opts.onChange(); }, b));
    const all = el.querySelector('[data-sfall]'); if (all) all.onclick = () => run(async () => { for (const f of L){ await save(f); await new Promise(r => setTimeout(r, 400)); } }, all);
  }

  // 여러 요청의 첨부를 한 번에 (요청 id → 파일 목록)
  async function byRequest(ids){
    if (!ids.length) return {};
    const { data, error } = await sb.from('sec_request_files').select('id,request_id,name,mime,size,from_sec,uploader_id,created_at').in('request_id', ids).order('created_at');
    if (error) return {};   // 054 적용 전
    const m = {}; (data || []).forEach(f => (m[f.request_id] = m[f.request_id] || []).push(f)); return m;
  }

  // 체험 모드: 가짜 첨부 원본 만들기 (실제 개인정보 없음)
  async function demoSeed(){
    if (!DEMO() || demoSeed.done) return; demoSeed.done = true;
    const files = (window.__DB?.sec_request_files || []); const keys = window.__DB.sec_file_keys = window.__DB.sec_file_keys || {};
    for (const f of files){
      let blob;
      if (kindOf(f.name, f.mime) === 'img'){ const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 600); g.strokeStyle = '#1e3f86'; g.lineWidth = 6; g.strokeRect(20, 20, 860, 560);
        g.fillStyle = '#1e3f86'; g.font = 'bold 44px sans-serif'; g.fillText('체험용 가짜 서류', 60, 110); g.fillStyle = '#6b7280'; g.font = '28px sans-serif';
        ['고객 이름  김고객', '내용  예시 사진입니다', '실제 개인정보 없음'].forEach((t, i) => g.fillText(t, 60, 200 + i * 60));
        blob = await new Promise(r => c.toBlob(r, 'image/png')); }
      else if (kindOf(f.name, f.mime) === 'pdf') blob = new Blob([demoPdf()], { type: 'application/pdf' });
      else blob = new Blob(['체험용 가짜 파일'], { type: 'text/plain' });
      const { blob: lk, key } = await lock(new File([blob], f.name)); MEM[f.path] = lk; keys[f.id] = key; f.size = blob.size;
    }
  }
  function demoPdf(){   // 한 쪽짜리 가짜 PDF (영문 글자만)
    const s = 'BT /F1 28 Tf 72 720 Td (DEMO - sample document) Tj 0 -40 Td /F1 16 Tf (No real personal data.) Tj ET';
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${s.length} >>\nstream\n${s}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let out = '%PDF-1.4\n'; const off = [];
    objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
    return out;
  }

  return { picker, list, byRequest, demoSeed, kb };
})();
