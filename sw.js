// Garde l'appli installable et rapide à ouvrir ; les données passent toujours par le réseau. Le cache « photos » (miniatures des articles) est gardé d'une version à l'autre.
// Les fichiers de l'appli s'ouvrent depuis le téléphone, puis sont relus derrière pour la prochaine ouverture. À chaque mise en ligne, changer CACHE :
// les nouveaux fichiers sont pris sur le serveur (jamais dans la mémoire du navigateur, qui les garde 10 min) et app.js recharge l'accueil.
const CACHE = 'inventaire-v53';
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'lac.js', 'logique.js', 'config.js', 'libs/zxing.min.js', 'logo-ejem.jpg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'manifest.json', 'mascotte.png'];
const APPLI = FICHIERS.map((f) => new URL(f, location.href).pathname);
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE && n !== 'photos').map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const garder = (r) => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then((x) => x.put(e.request, c))); } return r; };
  if (!APPLI.includes(u.pathname)) return e.respondWith(fetch(e.request).then(garder).catch(() => caches.match(e.request)));
  const cle = u.origin + u.pathname;      // sans ?… : un seul exemplaire par fichier
  const frais = () => fetch(cle, { cache: 'no-cache' }).then((r) => { if (r.ok) { const c = r.clone(); return caches.open(CACHE).then((x) => x.put(cle, c)).then(() => r); } return r; });
  e.respondWith(caches.open(CACHE).then((x) => x.match(cle)).then((r) => { if (!r) return frais(); e.waitUntil(frais().catch(() => { })); return r; }));
});
