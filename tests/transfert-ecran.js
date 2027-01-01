// Pointage d'un transfert dépôt → Lac (#02304) dans Chromium, relais simulé : scan du papier, cartons, fin conforme ; #… refusé s'il ne va pas au Lac ; BL client inchangé.
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') return u.pathname === '/config.js' ? r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' }) : r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    r.abort();
  });
  // Lecteur de codes simulé : « viser(code) » montre un papier à la caméra.
  await p.addInitScript(() => { window.BarcodeDetector = class { static async getSupportedFormats() { return ['code_128', 'qr_code']; } async detect() { const c = window.papier; if (!c) return []; window.papier = ''; window.papierLu = true; return [{ rawValue: c }]; } }; });
  const viser = async (c) => { await p.evaluate((x) => { window.papier = x; }, c); await p.waitForFunction(() => window.papierLu); await p.evaluate(() => { window.papier = ''; window.papierLu = false; }); await p.waitForTimeout(1500); };
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1100); };
  await p.goto('https://app.test/');
  await entrerTel(p, g, '11111111');
  await p.waitForSelector('#bl'); await p.click('#bl'); await p.waitForSelector('#ch'); await shot('t1-scan');
  await viser('#02306'); assert.match(await p.textContent('#msg'), /ni un transfert vers le Lac : #02306/); await shot('t2-refuse');
  await viser('#02304'); await p.waitForSelector('#lbl'); assert.match(await p.textContent('body'), /Transfert vers le Lac/); await shot('t3-lignes');
  await scan('Carton de 200 F'); await scan('Carton de 200 F'); await shot('t4-complet');
  await p.click('#fin'); await p.click('.modal [data-r="1"]'); await p.waitForSelector('.ok-rond'); await p.waitForTimeout(2800); await shot('t5-fin');
  await p.click('#autre'); await p.waitForSelector('#ch'); await viser('SH2612-04305'); await p.waitForSelector('#lbl'); assert.match(await p.textContent('body'), /CLIENT X/);
  assert.deepEqual(g.lire_('Controles').map((c) => [c.bl, c.statut]), [['#02304', 'conforme']]);
  assert.deepEqual(erreurs, []); console.log('OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
