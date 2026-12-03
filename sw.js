// 파워지점 FC 서비스워커: 화면 파일만 저장(오프라인용), 데이터(Supabase)는 절대 저장하지 않음
const VERSION = 'powerfc-v5.9d';
const SHELL = ['./', 'index.html', 'app.js', 'insurers.js', 'forms.js', 'health.js', 'bojang.js', 'salary.js', 'install.js', 'logo-white.png', 'manifest.json', 'favicon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co')) return;          // 데이터는 항상 네트워크
  if (url.origin === self.location.origin) {                    // 화면은 네트워크 우선(항상 최신)
    // 브라우저 HTTP 캐시(10분)도 건너뛰고 서버에 확인 → 배포 즉시 반영
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return res; })
      .catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
  }
});

// 폰 알림 (랭킹 등)
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: '파워지점', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '파워지점', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || './' },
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
