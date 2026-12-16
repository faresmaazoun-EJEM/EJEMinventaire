// Parcours HACCP dans Chromium, relais simulé : magasinier (campagne, anomalie, correction) puis contrôle qualité (validation, malus).
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer(); g.props.ADMIN_KEY = 'K';
  g.HACCP_HORLOGE = '2026-12-10T09:00:00Z';
  g.adminMagasinier('K', { nom: 'Fares Maazoun', email: 'qualite@ejem.tn', pin: '9999', role: 'qualite' });
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp', photo = path.join(__dirname, 'photo-test.jpg');
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const erreurs = [];
  const page = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
    await p.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'relais.test') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
      if (u.hostname === 'app.test') {
        if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
        return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
      }
      r.abort();
    });
    return p;
  };
  const photoDe = async (p, sel) => { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click(sel)]); await fc.setFiles(photo); await p.waitForTimeout(600); };
  let p = await page(); await p.goto('https://app.test/');
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
  for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.waitForSelector('#haccp'); await p.click('#haccp'); await p.waitForSelector('#camp'); await shot('h01-accueil');
  await p.click('#camp'); await p.waitForSelector('[data-g="SS1"]'); await shot('h02-groupes');
  await p.click('[data-g="SS1"]'); await p.waitForSelector('[data-p="ss1a"]'); await shot('h03-points');
  await p.click('[data-p="ss1a"]'); await p.waitForSelector('#prendre'); await shot('h04-point');
  await photoDe(p, '#prendre'); await p.waitForSelector('#prendre'); console.log('après photo :', await p.textContent('.top small'));
  await p.click('#ret'); await p.waitForTimeout(300); await shot('h05-points-apres');
  // signaler une anomalie
  await p.click('#ret'); await p.click('#ret'); await p.waitForSelector('#sig'); await p.click('#sig');
  await p.click('[data-z="SS2"]'); await p.fill('#mot', 'carton éventré au sol'); await shot('h06-signaler');
  await photoDe(p, '#go'); await p.waitForSelector('#anos'); await p.waitForTimeout(2700);
  await p.click('#anos'); await p.waitForSelector('[data-a]'); await shot('h07-anomalies');
  await photoDe(p, '[data-a]'); await p.waitForTimeout(2700); await shot('h08-anomalie-corrigee');
  // économie
  await p.click('#ret'); await p.waitForSelector('#eco'); await p.click('#eco'); await p.fill('#mt', '120'); await p.fill('#mot', 'porte du quai réparée'); await shot('h09-economie');
  await photoDe(p, '#go'); await p.waitForTimeout(2700);
  // les 23 autres photos par l'API, la dernière par l'écran : fête mascotte
  const jet = g.lire_('Sessions')[0].jeton;
  g.HACCP_POINTS.filter((x) => x[0] !== 'ss1a' && x[0] !== 'showroom').forEach((x) => g.appel({ action: 'haccp_photo', jeton: jet, point: x[0], data: 'data:image/jpeg;base64,' + require('fs').readFileSync(photo).toString('base64') }));
  await p.click('#maj'); await p.waitForSelector('#camp'); await p.click('#camp'); await p.click('[data-g="Showroom"]'); await p.waitForSelector('#prendre');
  await photoDe(p, '#prendre'); await p.waitForTimeout(900); await p.screenshot({ path: `${out}/h10-fete-mascotte.png` });
  await p.waitForTimeout(4000);
  // contrôle qualité
  await p.close(); await ctx.clearCookies(); p = await page(); await p.goto('https://app.test/');
  await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.fill('#mail', 'qualite@ejem.tn'); for (const k of '9999') await p.click(`[data-k="${k}"]`); await p.click('[data-k="OK"]');
  await p.waitForSelector('#haccp'); await p.click('#haccp'); await p.waitForSelector('#val');
  await p.screenshot({ path: `${out}/h11-qualite-accueil.png`, fullPage: true });
  await p.click('#val'); await p.waitForSelector('[data-o]'); await p.waitForTimeout(500); await p.screenshot({ path: `${out}/h12-a-valider.png` });
  await p.click('[data-n]'); await p.fill('.modal #mot', 'photo floue'); await p.screenshot({ path: `${out}/h13-refaire.png` }); await p.click('.modal [data-r="1"]');
  await p.waitForTimeout(800); await p.click('[data-o]'); await p.waitForTimeout(800);
  await p.click('#ret'); await p.waitForSelector('#malus'); await p.click('#malus'); await p.click('[data-z="Abords extérieurs"]'); await p.click('[data-v="10"]'); await p.fill('#mot', 'palettes abandonnées');
  await p.screenshot({ path: `${out}/h14-malus.png`, fullPage: true });
  await p.click('#go'); await p.waitForSelector('.modal'); await p.screenshot({ path: `${out}/h15-malus-confirmer.png` });
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.modal [data-r="1"]')]); await fc.setFiles(photo); await p.waitForTimeout(3000);
  console.log('mails :', g.mails.map((m) => m.subject).join(' | '));
  console.log('malus :', g.lire_('HaccpMalus').length, '| refus :', g.lire_('HaccpPhotos').filter((x) => x.statut === 'r').length);
  console.log('erreurs :', erreurs.length ? erreurs : 'aucune');
  await b.close();
})();
