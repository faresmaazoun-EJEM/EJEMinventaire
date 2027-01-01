// Bouton rouge « Alerte qualité » de l'accueil dans Chromium (relais simulé) : fenêtre, formulaire, contrôles, envoi.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer();
  g.odoo.supplierinfo = [{ id: 1, partner_id: [40, 'LARPLAST'] }];
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp', photo = path.join(__dirname, 'photo-test.jpg');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
  p.on('filechooser', (fc) => fc.setFiles(photo));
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
  const shot = async (n, full) => { await p.evaluate(() => document.querySelectorAll('.flash').forEach(e => e.remove())); return p.screenshot({ path: `${out}/${n}.png`, fullPage: !!full }); };
  await entrerTel(p, g, '11111111');
  await p.waitForSelector('#aq'); await shot('aq0-accueil', true);
  // « Non, j'appelle d'abord » : rien ne s'ouvre
  await p.click('#aq'); await p.waitForSelector('.aqm'); await shot('aq1-fenetre');
  await p.click('.aqm [data-r="0"]'); console.log('après « Non » :', await p.$('#envoyer') ? 'formulaire (ERREUR)' : 'reste sur l\'accueil');
  await p.click('#aq'); await p.click('.aqm [data-r="1"]'); await p.waitForSelector('#envoyer');
  await p.click('#envoyer'); console.log('vide :', (await p.textContent('#err')).trim());
  await p.click('[data-lieu="preparation"]');
  await p.fill('#cherche', 'ref-e'); await p.click('#go'); await p.waitForSelector('[data-ar]'); await p.click('[data-ar="0"]'); await p.waitForSelector('#chg');
  await p.click('[data-df="0"]'); await p.click('[data-df="8"]');
  await p.fill('#qte', '133');
  await p.click('#envoyer'); console.log('défaut sans précision :', (await p.textContent('#err')).trim());
  await p.click('[data-pr="0-2"]'); await p.click('#envoyer'); console.log('Autre sans texte :', (await p.textContent('#err')).trim());
  await p.fill('[data-px="1"]', 'Couvercles fendus');
  await p.click('#envoyer'); console.log('sans emplacement :', (await p.textContent('#err')).trim());
  await p.click('[data-empl="Autre"]'); await p.fill('#emp', 'Quai'); await p.click('[data-empl="SS2"]');
  await p.click('#envoyer'); console.log('sans réception :', (await p.textContent('#err')).trim());
  console.log('réceptions proposées :', (await p.$$eval('[data-rec]', (l) => l.map((b) => b.textContent))).join(' | '));
  await p.click('[data-rec="600"]');
  console.log('texte gardé après les clics :', await p.inputValue('[data-px="1"]'), '| quantité', await p.inputValue('#qte'));
  await p.click('#photo'); await p.waitForSelector('[data-ph="0"]'); await p.click('#photo'); await p.waitForSelector('[data-ph="1"]');
  await p.click('[data-isole="aucun"]'); await shot('aq2-formulaire', true);
  await p.click('#envoyer'); await p.waitForSelector('#fin'); await shot('aq3-envoyee');
  console.log('écran final :', (await p.textContent('.scr')).replace(/\s+/g, ' ').trim());
  const a = g.lire_('AlertesQualite')[0];
  console.log('ligne :', a.id, a.lieu, a.produit, a.fournisseur, a.defauts, a.precisions, a.quantite, a.emplacement, a.isole, a.mode, '|', a.reception, a.semblables);
  require('fs').writeFileSync(out + '/aq-mail.html', g.mails[0].htmlBody);
  console.log('mail :', g.mails.map((m) => m.subject + ' (' + m.attachments.length + ' photos)').join(' | '));
  console.log('écritures Odoo :', g.odoo.ecritures.length);
  await p.click('#fin'); await p.waitForSelector('#aq');
  console.log('erreurs :', erreurs.length ? erreurs.join(' | ') : 'aucune');
  await b.close();
})();
