// Сначала сеть, кэш только как запасной вариант. Запросы к Supabase не кэшируются.
const CACHE = 'nash-krug-v20';
const FILES = ['./', 'index.html', 'styles.css', 'config.js', 'app.js', 'family.js', 'feed.js', 'chat.js', 'msgactions.js', 'stories.js', 'calendar.js', 'notify.js', 'calls.js', 'callnet.js', 'video.js', 'presence.js', 'radio.js', 'games.js', 'fit.js', 'cover-english.jpg', 'cover-survivor.jpg', 'chathead.js', 'polls.js', 'admin.js', 'manifest.json', 'icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(FILES.map((f) => c.add(f)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nash-krug-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || Response.error())));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* пустое уведомление */ }
  e.waitUntil(self.registration.showNotification(d.title || 'НАШ КРУГ', { body: d.body || '', icon: 'icon-192.png', tag: d.tag, data: { url: d.url || '' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = e.notification.data?.url || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(self.registration.scope + hash);
    open.postMessage({ open: hash });
    return open.focus();
  }));
});
