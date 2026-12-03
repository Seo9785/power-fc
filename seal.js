// 잠그기 도우미 — 고객 정보를 서버에 '읽을 수 있는 글자'로 두지 않으려고, 받을 쪽 공개키로만 열리게 잠금
//  ECDH P-256(보내는 쪽 일회용 키) → HKDF-SHA256(salt 없음, info) → AES-256-GCM, AAD = 요청 id
//  모양: {"epk":{"x","y"}, "iv": base64, "ct": base64}  · 파이썬 짝: pc/seal_box.py
(function (root) {
  const C = () => (root.crypto && root.crypto.subtle) || null;
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const enc = new TextEncoder();
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const pubOf = (j) => { j = typeof j === 'string' ? JSON.parse(j) : j; return C().importKey('jwk', { kty: 'EC', crv: 'P-256', x: j.x, y: j.y, ext: true }, EC, true, []); };
  async function aesKey(priv, pub, info) {
    const bits = await C().deriveBits({ name: 'ECDH', public: pub }, priv, 256);
    const hk = await C().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return C().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // 이 폰의 키쌍 (개인키는 밖으로 꺼낼 수 없게 만들고 IndexedDB에만 둠)
  async function newKey() {
    const k = await C().generateKey(EC, false, ['deriveBits']);
    const j = await C().exportKey('jwk', k.publicKey);
    return { priv: k.privateKey, pub: JSON.stringify({ x: j.x, y: j.y }) };
  }
  async function seal(pubJwk, aad, data, info) {
    const pub = await pubOf(pubJwk);
    const eph = await C().generateKey(EC, true, ['deriveBits']);
    const key = await aesKey(eph.privateKey, pub, info);
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const bytes = data instanceof Uint8Array ? data : enc.encode(typeof data === 'string' ? data : JSON.stringify(data));
    const ct = new Uint8Array(await C().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(String(aad)) }, key, bytes));
    const e = await C().exportKey('jwk', eph.publicKey);
    return JSON.stringify({ epk: { x: e.x, y: e.y }, iv: b64(iv), ct: b64(ct) });
  }
  async function open(priv, aad, payload, info) {
    const p = typeof payload === 'string' ? JSON.parse(payload) : payload;
    const key = await aesKey(priv, await pubOf(p.epk), info);
    return new Uint8Array(await C().decrypt({ name: 'AES-GCM', iv: unb64(p.iv), additionalData: enc.encode(String(aad)) }, key, unb64(p.ct)));
  }
  // 아주 작은 IndexedDB 저장 (CryptoKey·PDF 바이트를 그대로 넣을 수 있음)
  function idb(store) {
    const db = () => new Promise((ok, no) => { const r = root.indexedDB.open('pf_seal', 1); r.onupgradeneeded = () => { const d = r.result; ['keys', 'files'].forEach(n => d.objectStoreNames.contains(n) || d.createObjectStore(n)); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const tx = (mode, fn) => db().then(d => new Promise((ok, no) => { const t = d.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error); }));
    return {
      get: (k) => tx('readonly', s => s.get(k)),
      set: (k, v) => tx('readwrite', s => s.put(v, k)),
      del: (k) => tx('readwrite', s => s.delete(k)),
      keys: () => tx('readonly', s => s.getAllKeys()),
    };
  }
  root.SEAL = { ok: () => !!C(), newKey, seal, open, b64, unb64, idb };
})(typeof window !== 'undefined' ? window : globalThis);
