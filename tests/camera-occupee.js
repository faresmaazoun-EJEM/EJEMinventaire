// Caméra occupée (NotReadableError, ex. Appareil photo ouvert sur Android) : message clair + bouton Réessayer qui relance.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const out = process.argv[2] || '/tmp';
  const g = google(); g.installer();
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.addInitScript(() => {
    window.__occupee = true; window.__appels = 0;
    const vrai = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => { window.__appels++; if (window.__occupee) { const e = new Error('Could not start video source'); e.name = 'NotReadableError'; return Promise.reject(e); } return vrai(c); };
  });
  const err = []; p.on('pageerror', (e) => err.push(e.message));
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
  await p.click('#verif'); await p.waitForSelector('.recam', { timeout: 15000 });
  console.log('message :', (await p.textContent('#msg')).replace(/\s+/g, ' ').trim(), '| essais :', await p.evaluate(() => window.__appels));
  await p.screenshot({ path: out + '/c1-camera-occupee.png' });
  await p.evaluate(() => { window.__occupee = false; }); await p.click('.recam');
  await p.waitForFunction(() => document.getElementById('video').videoWidth > 0, null, { timeout: 10000 });
  console.log('après Réessayer : vidéo', await p.evaluate(() => document.getElementById('video').videoWidth), '| bouton restant :', !!(await p.$('.recam')));
  console.log('erreurs JS :', err);
  await b.close();
})();
