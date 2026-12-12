// Page admin dans Chromium (relais simulé) : inventaires par zone, pointage BL, non comptés, réglages.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const j = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }).jeton;
  const d = g.appel({ action: 'demarrer', jeton: j, emplacement: 'SS1', zone: 'A' });
  g.appel({ action: 'finir_zone', jeton: j, part_id: d.inventaire.part_id, comptes: { 100: { u: 48000, n: 1 } } });
  g.appel({ action: 'bl_terminer', jeton: j, bl_id: 500, pointes: { 104: { u: 2000, n: 2 } }, motif: 'abime' });
  g.appel({ action: 'bl_terminer', jeton: j, bl_id: 501, pointes: { 105: { u: 200, n: 1 } } });
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (x) => x.accept());
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname) });
    }
    r.abort();
  });
  await p.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  await p.waitForSelector('#t-inv tr.cl'); await p.click('#t-inv tr.cl'); await p.waitForSelector('#detail .panneau');
  await p.screenshot({ path: out + '/a1-inventaires.png', fullPage: true });
  await p.click('[data-o="bl"]'); await p.screenshot({ path: out + '/a2-bl.png' });
  await p.click('[data-o="nc"]'); await p.click('#o-nc .btn'); await p.waitForSelector('#t-nc .panneau'); await p.screenshot({ path: out + '/a3-nc.png' });
  await p.click('[data-o="reg"]'); await p.uncheck('#r-manuel'); await p.fill('[data-zc="SS2"]', 'A, B, C, D');
  await p.click('#o-reg .btn'); await p.waitForTimeout(300); await p.screenshot({ path: out + '/a4-reglages.png', fullPage: true });
  console.log('réglages :', g.lire_('Reglages').map((x) => x.cle + '=' + x.valeur).join(' | '));
  console.log('message :', await p.textContent('#msg'));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
