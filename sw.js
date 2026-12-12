// Garde l'appli installable et rapide à ouvrir ; les données passent toujours par le réseau.
const CACHE = 'inventaire-v6';
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'logique.js', 'config.js', 'libs/zxing.min.js', 'libs/zxing-wasm.js', 'libs/zxing_reader.wasm', 'logo-ejem.jpg', 'icon-192.png', 'manifest.json'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
