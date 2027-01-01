// Lecture caméra SANS BarcodeDetector (comme sur iPhone) : vidéo factice avec un vrai Code 128.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const video = process.argv[2];
  const g = google(); g.installer();
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + video] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  // ANDROID=1 : lecteur intégré simulé, deux codes dans l'image, un seul dans le cadre (l'autre tout en haut).
  await p.addInitScript((android) => {
    if (!android) return delete window.BarcodeDetector;
    window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve(['code_128']); } detect(v) { const w = v.videoWidth, h = v.videoHeight, b = (y) => ({ x: w / 2 - 50, y, width: 100, height: 20 }); return Promise.resolve([{ rawValue: 'Palette de 20 cartons de 50 PCB', boundingBox: b(0) }, { rawValue: 'Palette de 48 CARTONS', boundingBox: b(h / 2) }]); } };
  }, !!process.env.ANDROID);
  const err = []; p.on('pageerror', (e) => err.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(__dirname, '..', u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  await p.goto('https://app.test/');
  await entrerTel(p, g, '11111111');
  await p.click('#inv'); await p.click('[data-z="5"]'); await p.click('[data-n="A"]'); await p.waitForSelector('#nb');
  await p.waitForFunction(() => document.getElementById('nb').textContent === '1', null, { timeout: 8000 }).catch(() => {});
  console.log('BarcodeDetector :', await p.evaluate(() => 'BarcodeDetector' in window), '| compteur :', await p.textContent('#nb'), '| dernier :', (await p.textContent('#der')).replace(/\s+/g, ' ').slice(0, 80));
  await p.waitForTimeout(2500);
  console.log('après 2,5 s palette toujours visible :', await p.textContent('#nb'), '| erreurs :', err);
  // Argument 3 : compteur attendu (1 : code dans le cadre ; 0 : code au bord de l'image, hors du cadre, pas lu).
  const vu = await p.textContent('#nb'); if (process.argv[4]) await p.screenshot({ path: process.argv[4] });
  await b.close(); if (process.argv[3] && vu !== process.argv[3]) { console.error('attendu', process.argv[3], 'lu', vu); process.exit(1); }
})();
