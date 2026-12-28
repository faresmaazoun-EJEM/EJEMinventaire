// Parcours v4 dans Chromium, relais simulé : accueil (samedi, À faire, scores d’équipe), HACCP (campagne, anomalie, correction, économie),
// prestataires (passage, contrat, historique), puis contrôle qualité (chose à faire, malus).
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer(); g.props.ADMIN_KEY = 'K';
  g.HACCP_HORLOGE = '2026-12-10T09:00:00Z'; g.FICHE_DEBUT = '2026-12';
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
  // Photo : choix du fichier, aperçu, « Garder cette photo ».
  const photoDe = async (p, sel) => { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click(sel)]); await fc.setFiles(photo); await p.waitForSelector('.modal [data-c="ok"]'); await p.click('.modal [data-c="ok"]'); await p.waitForTimeout(600); };
  let p = await page(); await p.goto('https://app.test/');
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
  for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.waitForSelector('#haccp'); await shot('h00-accueil');
  await p.click('[data-sc="pointage"]'); await p.waitForSelector('#okS'); await p.screenshot({ path: `${out}/h00b-score-conseils.png` }); await p.click('#okS');
  await p.click('#haccp'); await p.waitForSelector('#camp'); await shot('h01-accueil');
  await p.click('#fiche'); await p.waitForSelector('#suite'); await shot('h01b-fiche-en-cours'); await p.click('#ret'); await p.waitForSelector('#camp');
  await p.click('#camp'); await p.waitForSelector('[data-g="SS1"]'); await shot('h02-groupes');
  await p.click('[data-g="SS1"]'); await p.waitForSelector('[data-p="ss1a"]'); await shot('h03-points');
  await p.click('[data-p="ss1a"]'); await p.waitForSelector('#prendre'); await shot('h04-point');
  { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#prendre')]); await fc.setFiles(photo); await p.waitForSelector('.modal [data-c="ok"]'); await p.screenshot({ path: `${out}/h04b-apercu.png` }); await p.click('.modal [data-c="ok"]'); await p.waitForTimeout(600); } await p.waitForSelector('#prendre'); console.log('après photo :', await p.textContent('.top small'));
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
  // fiche de nettoyage du mois : bouton de l'écran HACCP, PDF téléchargé
  await p.click('#fiche'); await p.waitForSelector('#ouvrir'); await shot('h10b-fiche-prete');
  { const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#ouvrir')]); console.log('fiche :', dl.suggestedFilename()); await dl.saveAs(`${out}/fiche.html`); }
  await p.click('#ret'); await p.waitForSelector('#fiche');
  // prestataires : passage nuisibles (2 pages de fiche, note), contrat, historique
  await p.waitForTimeout(300); await p.click('#ret'); await p.waitForSelector('#nui'); await p.click('#nui'); await p.waitForSelector('#pass'); await shot('h11-presta');
  await p.click('#pass'); await p.waitForSelector('#tech'); await p.fill('#dt', '2026-12-08'); await p.dispatchEvent('#dt', 'change'); await p.fill('#tech', 'M. Ben Salah');
  await photoDe(p, '#addP'); await photoDe(p, '#addP');
  for (const [k, v] of [['tel', 'oui'], ['dates', 'non'], ['taches', 'oui'], ['rapport', 'oui'], ['changer', 'non']]) await p.click(`[data-k="${k}"][data-r="${v}"]`);
  await p.click('#go'); await p.waitForSelector('#err .bad'); if (!/nuisibles/.test(await p.textContent('#err'))) throw new Error('question nuisibles obligatoire'); await p.click('[data-constat="oui"]');
  await photoDe(p, '#addX'); await p.fill('#com', 'arrivé avec 2 h de retard'); await shot('h12-passage');
  await p.click('#go'); await p.waitForSelector('.modal'); await shot('h12b-confirmer'); await p.click('.modal button:has-text("Enregistrer")'); await p.waitForTimeout(1500); await shot('h12c-apres'); await p.waitForSelector('#hist'); await p.waitForTimeout(2700); await shot('h13-presta-apres');
  await p.click('#ctr'); await p.fill('#pn', 'Hygiène Services (exemple)'); await p.fill('#nu', 'N-07'); await p.fill('#db', '2026-01-01'); await photoDe(p, '#addP'); await shot('h14-contrat');
  await p.click('#go'); await p.waitForSelector('#hist'); await p.waitForTimeout(2700); await shot('h15-contrat-verrouille');
  await p.click('#hist'); await p.waitForSelector('#reg'); await shot('h16-historique');
  await p.click('#ret'); await p.waitForSelector('#ret'); await p.click('#ret'); await p.waitForSelector('#histInv').catch(() => {});
  await p.waitForSelector('#inv'); await p.click('#inv'); await p.waitForSelector('#histInv'); await p.click('#histInv'); await p.waitForTimeout(500); await shot('h17-historique-inventaire');
  // contrôle qualité
  await p.close(); await ctx.clearCookies(); p = await page(); await p.goto('https://app.test/');
  await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.waitForSelector('.login'); if (await p.locator('#parmail').count()) await p.click('#parmail');   // téléphone activé : visages d'abord, e-mail en secours
  await p.fill('#mail', 'qualite@ejem.tn'); for (const k of '9999') await p.click(`[data-k="${k}"]`); await p.click('[data-k="OK"]');
  await p.waitForSelector('#haccp'); await p.click('#haccp'); await p.waitForSelector('#tache');
  await p.screenshot({ path: `${out}/h18-qualite-accueil.png`, fullPage: true });
  await p.click('#tache'); await p.click('[data-z="Abords extérieurs"]'); await p.fill('#mot', 'ranger les palettes vides'); await p.screenshot({ path: `${out}/h19-chose-a-faire.png`, fullPage: true });
  await photoDe(p, '#go'); await p.waitForSelector('#malus'); await p.waitForTimeout(2700);
  await p.click('#malus'); await p.click('[data-z="Abords extérieurs"]'); await p.click('[data-v="10"]'); await p.fill('#mot', 'palettes abandonnées');
  await p.click('#go'); await p.waitForSelector('.modal'); await p.screenshot({ path: `${out}/h20-malus-confirmer.png` });
  { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.modal [data-r="1"]')]); await fc.setFiles(photo); await p.waitForSelector('.modal [data-c="ok"]'); await p.click('.modal [data-c="ok"]'); await p.waitForTimeout(3000); }
  await p.click('#ret'); await p.waitForSelector('#nui'); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/h21-accueil-a-faire.png`, fullPage: true });
  console.log('mails :', g.mails.map((m) => m.subject).join(' | '));
  console.log('malus :', g.lire_('HaccpMalus').length, '| choses à faire :', g.lire_('HaccpAnomalies').filter((x) => x.genre === 'tache').length, '| passages :', g.lire_('HaccpPassages').length, '| contrats :', g.lire_('HaccpContrats').length);
  console.log('erreurs :', erreurs.length ? erreurs : 'aucune');
  await b.close();
})();
