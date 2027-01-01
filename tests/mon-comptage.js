// « Mon comptage » : miniature, unités, −/+, retrait marqué « corrigé à la main » ; flash après scan ; reprise d'un comptage en pause.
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
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message));
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  await p.goto('https://app.test/');
  await entrerTel(p, g, '11111111');
  await p.waitForSelector('#inv'); await p.click('#inv'); await p.waitForSelector('[data-z="5"]'); await p.click('[data-z="5"]'); await p.click('[data-n="A"]'); await p.waitForSelector('#nb');
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); };
  await scan('Palette de 48 CARTONS');
  console.log('flash vert :', await p.locator('.flash.vert').count());
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out + '/m1-dernier.png' });
  await scan('Palette de 20 cartons de 50 PCB'); await p.waitForTimeout(1200);
  await p.click('#liste'); await p.waitForTimeout(1500);
  await p.screenshot({ path: out + '/m2-mon-comptage.png' });
  await p.click('[data-del="101"]'); await p.click('.modal:last-child [data-r="1"]'); await p.waitForTimeout(300);
  console.log('après retrait :', (await p.textContent('.modal.mon .tot')).trim(), '| marque :', await p.locator('.corr').count());
  await p.screenshot({ path: out + '/m3-apres-retrait.png' });
  await p.click('#fermer'); await p.click('#pause'); await p.waitForTimeout(800);
  console.log('comptes serveur :', g.lire_('Parts')[0].comptes);
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
