// 파워지점 FC 서비스워커: 화면 파일만 저장(빠른 실행·오프라인용), 데이터(Supabase)는 절대 저장하지 않음
// 배포할 때마다 VERSION을 올려야 폰에 새 화면이 들어감(새 VERSION을 받으면 화면 파일을 새로 받아 두고 앱이 한 번 새로고침됨)
const VERSION = 'powerfc-v6.1d';
const CDN = 'powerfc-cdn-1';   // 버전이 고정된 외부 파일(글꼴·supabase 라이브러리)은 한 번 받으면 계속 씀
const SHELL = ['./', 'index.html', 'app.js', 'insurers.js', 'forms.js', 'health.js', 'bojang.js', 'claimest.js', 'portal-fc.js', 'seal.js', 'mzc.js', 'sec.js', 'secfiles.js', 'perfsheet.js', 'chongmu.js', 'trainee.js', 'counsel.js', 'meet.js', 'salary.js', 'install.js', 'setup.js', 'logo-white.png', 'logo-meritz.png', 'manifest.json', 'favicon.png', 'icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== CDN).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const SHELL_PATHS = new Set(SHELL.map(u => new URL(u, self.location).pathname));
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co')) return;          // 데이터는 항상 네트워크
  if (url.hostname === 'cdn.jsdelivr.net' && /@\d+\.\d+\.\d+|@v\d/.test(url.pathname)){   // 버전 고정 CDN: 저장본 먼저
    e.respondWith(caches.open(CDN).then(c => c.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }))));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (SHELL_PATHS.has(url.pathname)){                            // 앱 화면 파일: 저장본으로 바로 실행(새 버전은 VERSION으로 받음)
    e.respondWith(caches.open(VERSION).then(c => c.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok && url.search === '') c.put(req, res.clone()); return res; }))));
    return;
  }
  // 그 밖의 파일(청구서 PDF·체험 데이터 등): 네트워크 우선, 안 되면 저장본
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok){ const c = res.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return res; })
    .catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});

// 폰 알림 (랭킹 등)
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: '파워지점', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '파워지점', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || './' },
    ...(d.sticky ? { requireInteraction: true, vibrate: [300, 150, 300, 150, 300] } : {}),   // 확인할 때까지 울리는 알림 (db/048 ack_ring)
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.includes('/power-fc/') && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
