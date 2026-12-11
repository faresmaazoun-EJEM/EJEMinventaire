// Parcours complet de l'appli téléphone dans Chromium, relais simulé (google-simule), scans tapés comme une douchette.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..');
  const out = process.argv[2] || '/tmp';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  await p.goto('https://app.test/');
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
  await shot('1-connexion');
  for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.waitForSelector('.emp'); await shot('2-emplacement');
  await p.click('[data-z="5"]');
  await p.waitForSelector('#nb');
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1100); };
  await scan('Palette de 48 CARTONS');
  await scan('Palette de 10 cartons de 100 PCB');   // pas attendu ici
  await shot('3-comptage-alerte');
  await scan('6191234567890');                     // code carton
  console.log('message carton :', await p.textContent('#msg'));
  await scan('Palette de 20 cartons de 50 PCB'); await scan('Palette de 20 cartons de 50 PCB');
  console.log('compteur :', await p.textContent('#nb'), await p.textContent('#att'));
  await shot('4-comptage');
  await p.click('#fin'); await p.click('.modal [data-r="1"]');
  await p.waitForSelector('#deux'); await shot('5-recap');
  await p.click('#deux'); await p.waitForSelector('#l2');
  await scan('Palette de 48 CARTONS'); await scan('Palette de 48 CARTONS');
  await shot('6-deuxieme');
  await p.click('#fin'); await p.waitForSelector('#terminer');
  console.log('récap 2 :', (await p.textContent('.g3')).replace(/\s+/g, ' '));
  await p.click('#terminer'); await p.click('.modal [data-r="1"]');
  await p.waitForSelector('.ok-rond'); await shot('7-termine');
  console.log('mails :', g.mails.map((m) => m.subject));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
