// Garde l'appli installable et rapide à ouvrir ; les données passent toujours par le réseau. Le cache « photos » (miniatures des articles) est gardé d'une version à l'autre.
const CACHE = 'inventaire-v42';
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'lac.js', 'logique.js', 'config.js', 'libs/zxing.min.js', 'logo-ejem.jpg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'manifest.json', 'mascotte.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE && n !== 'photos').map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
