// 파워지점 FC 서비스워커: 화면 파일만 저장(오프라인용), 데이터(Supabase)는 절대 저장하지 않음
const VERSION = 'powerfc-v2.7.1';
const SHELL = ['./', 'index.html', 'app.js', 'insurers.js', 'forms.js', 'health.js', 'salary.js', 'install.js', 'manifest.json', 'favicon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co')) return;          // 데이터는 항상 네트워크
  if (url.origin === self.location.origin) {                    // 화면은 네트워크 우선(항상 최신)
    e.respondWith(fetch(req).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return res; })
      .catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
  }
});
