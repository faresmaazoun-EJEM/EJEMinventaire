// Lot 3 dans Chromium, avec le vrai service worker : accueil affiché tout de suite, chiffres jamais périmés dans une action, session expirée, nouvelle version, lecteur d'iPhone.
// node tests/accueil-vite.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const dir = path.join(__dirname, '..'), T = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
  const g = google(); g.installer(); g.setReglage_('mode', 'reel');
  const srv = { attente: 0, panne: false, version: 'a', demandes: [], actions: [] };
  const s = http.createServer((q, r) => {
    const p = q.url.split('?')[0];
    if (p === '/exec') { let c = ''; q.on('data', (x) => { c += x; }).on('end', () => { const d = JSON.parse(c); srv.actions.push(d.action); setTimeout(() => { if (srv.panne) return q.socket.destroy(); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(g.appel(d))); }, srv.attente); }); return; }
    const f = path.join(dir, p === '/' ? 'index.html' : p); srv.demandes.push(p);
    if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    let b = fs.readFileSync(f);
    if (p === '/config.js') b = Buffer.from("window.RELAY_URL='/exec';window.VERSION_TEST='" + srv.version + "';");
    if (p === '/sw.js') b = Buffer.from(b.toString().replace(/inventaire-v\d+/, 'inventaire-test-' + srv.version));
    r.setHeader('content-type', T[path.extname(f)] || 'text/plain'); r.setHeader('cache-control', p === '/sw.js' ? 'no-cache' : 'max-age=600'); r.end(b);   // comme GitHub Pages : 10 min
  }).listen(0);
  const u = 'http://localhost:' + s.address().port + '/', b = await chromium.launch(), erreurs = [];
  const p = await (await b.newContext({ viewport: { width: 360, height: 780 } })).newPage(); p.on('pageerror', (e) => erreurs.push(e.message));
  const dit = (x) => p.waitForFunction((t) => document.body.innerText.includes(t), x), vrai = (f, a) => p.waitForFunction(f, a), corps = () => p.innerText('body');
  const n = (a) => srv.actions.filter((x) => x === a).length;

  await p.goto(u); await entrerTel(p, g, '11111111');
  await dit('Que veux-tu faire'); await vrai(() => navigator.serviceWorker.controller); await p.waitForTimeout(500);
  assert.ok(!srv.demandes.includes('/libs/zxing.min.js') || !(await p.evaluate(() => !!window.ZXing)), 'lecteur iPhone pas chargé à l\'ouverture');

  // 1. Relais lent : l'ancien accueil est là tout de suite, puis le nouveau le remplace.
  g.ajouter_('HaccpAnomalies', { id: 'NEUVE', mois: '2026-12', date: new Date().toISOString(), zone: 'SS1', note: 'Carton au sol', source: 'mag', signale_nom: 'R', statut: 'open', genre: 'anomalie' });
  srv.attente = 2500; let t = Date.now(); await p.reload({ waitUntil: 'commit' }); await dit('Mise à jour…'); t = Date.now() - t; assert.ok(t < 1500, 'accueil en ' + t + ' ms'); console.log('accueil affiché en', t, 'ms, relais à 2500 ms');
  assert.ok(!/Carton au sol/.test(await corps())); await dit('Carton au sol'); await dit('Que veux-tu faire'); assert.ok(!/Mise à jour…/.test(await corps()));

  // 2. Un appui pendant la mise à jour attend les vrais chiffres, avec un seul appel.
  let av = n('accueil'); await p.reload({ waitUntil: 'commit' }); await dit('Mise à jour…'); await p.click('#inv'); await dit('Chargement…'); await dit('SS2'); await vrai(() => !document.querySelector('.wait')); assert.equal(n('accueil') - av, 1);
  assert.ok(!(await p.$('#cloche')), 'l\'accueil ne revient pas par-dessus l\'écran ouvert');

  // 3. Réseau coupé : l'erreur habituelle, pas de vieux chiffres qui restent.
  srv.attente = 300; srv.panne = true; await p.reload({ waitUntil: 'commit' }); await dit('Réessayer'); srv.panne = false; await p.click('#re'); await dit('Que veux-tu faire');

  // 4. Nouvelle version : prise sur le serveur malgré la mémoire de 10 min, l'accueil se recharge seul.
  srv.attente = 0; srv.version = 'b'; await p.reload(); await vrai(() => window.VERSION_TEST === 'b' && document.getElementById('cloche'), null); await dit('Que veux-tu faire');
  // … mais jamais pendant un travail : ici, une question ouverte.
  srv.version = 'c'; await p.click('#sortir'); await p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update())); await p.waitForTimeout(1500);
  assert.equal(await p.evaluate(() => window.VERSION_TEST), 'b'); assert.ok(await p.$('.modal')); await p.click('.modal [data-r="0"]'); await p.click('#maj'); await vrai(() => window.VERSION_TEST === 'c');
  await dit('Que veux-tu faire');

  // 5. Sans réseau, l'appli s'ouvre et le lecteur d'iPhone est dans le téléphone.
  s.close(); s.closeAllConnections(); await p.reload(); await dit('Réessayer');
  assert.equal(await p.evaluate(() => new Promise((ok) => { const x = document.createElement('script'); x.src = 'libs/zxing.min.js'; x.onload = () => ok(!!window.ZXing); x.onerror = () => ok(false); document.head.append(x); })), true);
  assert.deepEqual(erreurs, []); console.log('OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
