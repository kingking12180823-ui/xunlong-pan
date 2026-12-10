// 尋龍盤 service worker：程式本體離線可用，地圖圖磚看過的會留快取（上限約 3000 張）
const SHELL = 'xl-shell-v23', TILES = 'xl-tiles-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'luopan.js', 'astro.js', 'field.js', 'edit.js', 'near.js', 'check.js', 'follow.js', 'go.js', 'peaks.js', 'peaks.json', 'lib/maplibre-gl.js', 'lib/maplibre-gl.css', 'lib/maplibre-contour.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
let n = 0;
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    // 每次都向 GitHub 確認有沒有新版（不吃 10 分鐘的瀏覽器快取）
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const c = r.clone(); caches.open(SHELL).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  if (/\.(png|jpg|jpeg|pbf)$|\/tile\/|\/wmts\//.test(u.pathname)) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then((r) => { if (r.ok) { c.put(e.request, r.clone()); if (++n % 200 === 0) trim(c); } return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});
async function trim(c) { const ks = await c.keys(); for (let i = 0; i < ks.length - 3000; i++) await c.delete(ks[i]); }
// 接近提醒的通知：點了回到 app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
