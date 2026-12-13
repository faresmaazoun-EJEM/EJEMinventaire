// Parcours Réception dans Chromium (relais simulé) : fournisseur, fiche C/NC/N/A, photos (fichier test), vérification, validation.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp', photo = path.join(__dirname, 'photo-test.jpg');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
  p.on('filechooser', (fc) => fc.setFiles(photo));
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
  const shot = async (n, full) => { await p.evaluate(() => document.querySelectorAll('.flash').forEach(e => e.remove())); return p.screenshot({ path: `${out}/${n}.png`, fullPage: !!full }); };
  for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.waitForSelector('#rec'); await shot('r0-accueil');
  await p.click('#rec'); await p.waitForSelector('#q');
  await p.fill('#q', 'larp'); await shot('r1-fournisseur');
  await p.click('[data-f="40"]'); await p.waitForSelector('.cnc');
  await p.click('#suiv'); console.log('sans réponse :', (await p.textContent('#err')).trim());
  const cles = await p.$$eval('[data-v="C"]', (l) => l.map((x) => x.dataset.k));
  for (const k of cles) await p.click(`[data-k="${k}"][data-v="${k === 'b2_cbsleeve' ? 'NA' : k === 'b2_etat' ? 'NC' : 'C'}"]`);
  await p.click('#suiv'); console.log('NC sans action :', (await p.textContent('#err')).trim());
  await p.selectOption('[data-act="b2_etat"]', 'carton');
  await shot('r2-fiche', true);
  await p.click('#suiv'); await p.waitForSelector('#aj');
  await p.click('#suiv'); console.log('sans document :', (await p.textContent('#err')).trim());
  await p.click('#aj'); await p.waitForSelector('.phs img'); await p.click('#aj'); await p.waitForFunction(() => document.querySelectorAll('.phs img').length === 2);
  await shot('r3-documents');
  await p.click('#suiv'); await p.waitForSelector('[data-t="etiquette"]');
  await p.click('[data-t="etiquette"][data-n="1"]'); await p.waitForSelector('.slot img');
  await p.click('#suiv'); console.log('produit incomplet :', (await p.textContent('#err')).trim());
  await p.click('[data-t="produit"][data-n="1"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 2);
  await p.click('#plus'); await p.waitForSelector('[data-t="etiquette"][data-n="2"]');
  await p.click('[data-t="etiquette"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 3);
  await p.click('[data-t="produit"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 4);
  await p.click('[data-t="palette"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 5);
  await shot('r4-produits', true);
  await p.click('#suiv'); await p.waitForSelector('#valider');
  // refaire une photo de document
  await p.click('.phs [data-id]'); await p.waitForSelector('#refaire'); await shot('r5-editer');
  await p.click('#refaire'); await p.waitForSelector('#valider'); await p.waitForTimeout(300);
  await p.click('#valider'); console.log('sans signalement :', (await p.textContent('#err')).trim());
  await p.check('input[value="anomalie"]'); await p.waitForSelector('#rem');
  await p.click('#valider'); console.log('anomalie sans texte :', (await p.textContent('#err')).trim());
  await p.fill('#rem', '3 cartons humides en bas de palette');
  await shot('r6-verification', true);
  await p.click('#valider'); await p.waitForSelector('.fete'); await shot('r7-fete');
  await p.waitForSelector('#autre'); await p.waitForTimeout(2700); await shot('r8-terminee');
  const m = g.mails.pop();
  console.log('mail :', m.subject, '| PJ', m.attachments.map((a) => a.name).join(', '), '| photos dans le PDF', (Buffer.from(m.attachments[0].bytes).toString().match(/data:image\/jpeg/g) || []).length);
  const l = g.lire_('Receptions')[0];
  console.log('ligne :', l.fournisseur, l.signalement, 'nc', l.nc, 'produits', l.produits, 'docs', l.docs);
  console.log('fiche en cours effacée :', await p.evaluate(() => localStorage.getItem('rec_courant')));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
