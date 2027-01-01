// Miniatures : une seule demande « photos » pour toute la liste, puis plus aucune (gardées sur le téléphone).
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer();
  g.odoo.produits[100].image_128 = fs.readFileSync(path.join(__dirname, '..', 'icon-192.png')).toString('base64');
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const vus = [], erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message));
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com') { const q = JSON.parse(r.request().postData()); if (/^photo/.test(q.action)) vus.push(q.action + ':' + (q.pids || [q.pid]).join('+')); }
    if (u.hostname === 'script.google.com') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  const ouvrir = async () => { await p.waitForSelector('#inv'); await p.click('#inv'); await p.waitForSelector('[data-z="5"]'); await p.click('[data-z="5"]'); await p.click('[data-n="A"]'); await p.waitForSelector('#nb'); };
  const liste = async () => { await p.click('#liste'); await p.waitForTimeout(1500); return p.locator('.modal.mon img.vign').count(); };
  await p.goto('https://app.test/');
  await entrerTel(p, g, '11111111');
  await ouvrir();
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); };
  await scan('Palette de 48 CARTONS'); await p.waitForTimeout(1200);
  await scan('Palette de 20 cartons de 50 PCB'); await p.waitForTimeout(1200);
  console.log('après 2 scans :', vus.join(' '));
  let ok = vus.length === 2 && vus.every((v) => /^photos:\d+$/.test(v));
  // Page rechargée : la miniature vient du téléphone ; seul l’article sans photo dans Odoo est redemandé (sa photo peut arriver plus tard).
  vus.length = 0; await p.reload(); await ouvrir(); const n1 = await liste();
  console.log('rechargé, miniatures affichées :', n1, '| demandes :', vus.join(' ')); ok = ok && vus.join() === 'photos:101' && n1 === 1;
  // Téléphone vidé : une seule demande pour les deux articles.
  vus.length = 0; await p.evaluate(() => caches.delete('photos')); await p.reload(); await ouvrir(); const n2 = await liste();
  console.log('téléphone vidé :', vus.join(' '), '| miniatures :', n2); ok = ok && vus.length === 1 && /^photos:\d+\+\d+$/.test(vus[0]) && n2 === 1;
  console.log('erreurs JS :', erreurs);
  console.log(ok && !erreurs.length ? 'Photos : tout est bon' : 'ÉCHEC');
  await b.close(); process.exit(ok && !erreurs.length ? 0 : 1);
})();
