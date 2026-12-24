// Parcours complet de l'appli téléphone dans Chromium, relais simulé (google-simule), scans tapés comme une douchette.
// Inventaire SS1 par zones, SS3 (ouverture), pointage d'un BL non conforme.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..');
  const out = process.argv[2] || '/tmp';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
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
  const oui = async () => { await p.click('.modal [data-r="1"]'); };
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1100); };
  for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.waitForSelector('#inv'); await shot('01-accueil');
  // --- Inventaire SS1, zone A
  await p.click('#inv'); await p.waitForSelector('[data-z="5"]'); await shot('02-emplacements');
  await p.click('[data-z="5"]'); await p.waitForSelector('[data-n="A"]'); await shot('03-zones');
  await p.click('[data-n="A"]'); await p.waitForSelector('#nb');
  await scan('Palette de 48 CARTONS');
  await scan('Palette de 10 cartons de 100 PCB');   // pas attendu ici
  await scan('Carton de 200 F');                   // carton en SS1
  console.log('message carton :', (await p.textContent('#msg')).trim());
  await scan('Palette de 20 cartons de 50 PCB'); await scan('Palette de 20 cartons de 50 PCB');
  console.log('compteur :', await p.textContent('#nb'), await p.textContent('#att'), '|', await p.textContent('#glob'));
  await shot('04-comptage-zone');
  await p.click('#fin'); await oui(); await p.waitForSelector('#autre'); await shot('05-zone-finie');
  for (const z of ['B', 'C']) {
    await p.click('#autre'); await p.waitForSelector('[data-z="5"]'); await p.click('[data-z="5"]');
    await p.waitForSelector(`[data-n="${z}"]`); await p.click(`[data-n="${z}"]`); await p.waitForSelector('#nb');
    await p.click('#fin'); await oui(); await p.waitForSelector('#autre');
  }
  // dernière zone : fenêtre « SS1 fini : N écarts. Envoyer à Odoo ? » → Voir les écarts (2e comptage)
  await p.waitForSelector('.modal [data-r="voir"]', { timeout: 8000 }); await shot('05b-envoyer-odoo');
  console.log('fenêtre fin :', (await p.textContent('.modal .boite')).replace(/\s+/g, ' ').trim());
  await p.click('.modal [data-r="voir"]'); await p.waitForSelector('#l2');
  await scan('Palette de 48 CARTONS'); await scan('Palette de 48 CARTONS');
  for (let k = 0; k < 9 && await p.isDisabled('#fin'); k++) { await shot('06b-pas-trouve'); await p.click('[data-x]'); await oui(); }
  await p.click('#fin'); await p.waitForSelector('#terminer'); await shot('07-recap2');
  await p.click('#terminer'); await oui();
  await p.waitForSelector('.ok-rond'); await shot('08-termine');
  // --- SS2 en RÉEL : second comptage obligatoire, puis bouton rouge et approbation avant Odoo
  const vrai = (x, m) => { if (!x) throw new Error(m); };
  g.setReglage_('mode', 'reel'); await p.waitForTimeout(2700);
  for (const z of ['A', 'B', 'C']) {
    await p.click('#autre'); await p.click('[data-z="15"]'); await p.click(`[data-n="${z}"]`); await p.waitForSelector('#nb');
    if (z === 'A') await scan('Palette de 48 CARTONS');
    await p.click('#fin'); await oui(); await p.waitForSelector('#autre');
  }
  await p.waitForSelector('.modal [data-r="voir"]', { timeout: 8000 }); vrai(!await p.$('.modal [data-r="oui"]'), 'envoi proposé sans second comptage'); await shot('08b-reel-second');
  vrai(!await p.$('.modal [data-r="tard"]'), 'second comptage évitable');
  await p.click('.modal [data-r="voir"]'); await p.waitForSelector('[data-x]'); vrai(!await p.$('#terminer') && await p.isDisabled('#fin'), 'fin possible avant la liste');
  // Quitter puis revenir : on retombe sur la liste, jamais sur le récap.
  await p.click('#ret'); await p.click('[data-z="15"]'); await p.click('#clot'); await p.waitForSelector('[data-x]'); vrai(!await p.$('#terminer'), 'second comptage contourné');
  await shot('08e-reel-liste');
  while (await p.isDisabled('#fin')) { await p.click('[data-x]'); await oui(); }
  await p.click('#fin'); await p.waitForSelector('#terminer.rougebtn'); await shot('08c-reel-rouge');
  await p.click('#terminer'); await p.waitForSelector('.modal .rougebtn'); await shot('08d-reel-approuver');
  await p.click('.modal [data-r="0"]'); vrai(!g.odoo.ecritures.length, 'envoyé sans approbation');
  await p.click('#terminer'); await oui(); await p.waitForSelector('.ok-rond'); console.log('envoi réel simulé :', g.odoo.ecritures.length, 'écriture(s)'); g.setReglage_('mode', 'essai');
  // --- SS3, choix total / zone seule
  await p.click('#autre'); await p.waitForSelector('[data-z="19"]'); await p.click('[data-z="19"]');
  await p.waitForSelector('[data-t="zone"]'); await shot('09-ss3-type');
  await p.click('[data-n="Carton"]'); await p.waitForSelector('#lcher');   // même écran que le Lac : détail dans ss3-ecran.js
  await scan('Carton de 200 F'); console.log('SS3 :', await p.inputValue('#lqte'), '|', await p.textContent('#lcart')); await shot('10-ss3');
  await p.click('#ret'); await p.waitForSelector('[data-z="19"]');
  // --- Pointage BL
  await p.click('#ret'); await p.waitForSelector('#bl'); await p.click('#bl'); await p.waitForSelector('#ch'); await shot('11-bl');
  await p.fill('#ch', '4305'); await p.click('#go'); await p.waitForSelector('[data-bl="500"]'); await p.click('[data-bl="500"]');
  await p.waitForSelector('#lbl');
  await p.locator('#ch').count();
  await scan('6191111111111'); await scan('6191111111111');
  await scan('Palette de 48 CARTONS');   // pas dans le BL
  console.log('BL pas dans le BL :', (await p.textContent('#msg')).trim());
  await scan('Carton de 200 F');
  await shot('12-bl-pointage');
  await p.click('[data-man="105"]'); await p.fill('#qm', '1'); await p.keyboard.press('Enter');
  console.log('BL lignes :', (await p.textContent('#lbl')).replace(/\s+/g, ' ').trim());
  await p.click('#fin'); await p.waitForSelector('.blq'); await shot('13-bl-bloque'); await p.click('.blq .btn');
  await scan('6191111111111'); await p.click('#fin'); await oui();
  await p.waitForSelector('.ok-rond'); await shot('14-bl-fin');
  console.log('mails :', g.mails.map((m) => m.subject));
  console.log('contrôle :', g.lire_('Controles').map((c) => [c.bl, c.statut, c.motif, c.manuel]));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
