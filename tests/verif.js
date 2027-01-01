// Vérificateur de code-barres + caméra à image noire (vidéo factice noire) dans Chromium.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const out = process.argv[2] || '/tmp', video = process.argv[3];
  const g = google(); g.installer();
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'].concat(video ? ['--use-file-for-fake-video-capture=' + video] : []);
  const b = await chromium.launch({ args });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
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
  await p.waitForSelector('#verif'); await p.screenshot({ path: out + '/v0-accueil.png' });
  await p.click('#verif'); await p.waitForSelector('#cv');
  for (const [code, nom] of [['Carton de 200 F', 'v1-carton'], ['6191234567890', 'v2-article'], ['Sac de 25 F', 'v3-sac'], ['CODE-INCONNU', 'v4-inconnu']]) {
    await p.fill('#cv', code); await p.click('#go');
    await p.waitForFunction(() => !/Recherche de/.test(document.getElementById('res').textContent));
    await p.waitForTimeout(300);
    console.log(code, '→', (await p.textContent('#res')).replace(/\s+/g, ' ').trim().slice(0, 300));
    await p.screenshot({ path: out + '/' + nom + '.png', fullPage: true });
  }
  if (video) {
    await p.waitForTimeout(3500);
    console.log('caméra noire → message :', ((await p.textContent('#msg')) || '').replace(/\s+/g, ' ').trim());
    await p.screenshot({ path: out + '/v5-camera-noire.png' });
  }
  console.log('erreurs JS :', err);
  await b.close();
})();
