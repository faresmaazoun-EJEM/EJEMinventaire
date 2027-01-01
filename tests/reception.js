// Parcours Réception dans Chromium (relais simulé) : fournisseur, fiche C/NC/N/A, photos (fichier test), vérification, validation.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp', photo = path.join(__dirname, 'photo-test.jpg');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  let panne = false;
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog: ' + d.message()); d.accept(); });
  p.on('filechooser', (fc) => fc.setFiles(photo));
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com' && panne && JSON.parse(r.request().postData()).action === 'rec_odoo') return r.abort();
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
  await p.waitForSelector('#rec'); await shot('r0-accueil');
  await p.click('#rec'); await p.waitForSelector('#q');
  await p.fill('#q', 'larp'); await shot('r1-fournisseur');
  // v5.4 : deux réceptions Odoo ouvertes pour LARPLAST → écran de choix
  g.odoo.pickings.find((x) => x.id === 600).date_done = new Date().toISOString().replace('T', ' ').slice(0, 19);
  g.odoo.pickings.push({ id: 602, name: 'RCP2612-03040', partner_id: [40, 'LARPLAST'], scheduled_date: '2026-12-21 09:00:00', state: 'assigned', picking_type_id: 1, origin: 'PO124' });
  // panne Odoo → jamais « aucune commande » : message + Réessayer
  panne = true; await p.click('[data-f="40"]'); await p.waitForSelector('#reessayer'); await shot('r1a-panne');
  console.log('panne :', (await p.textContent('.alert')).trim());
  // aucune réception → message, puis « Chercher à nouveau »
  // quitter puis continuer la fiche : on repasse par la commande
  await p.click('#ret'); await p.waitForSelector('#rec'); await p.click('#rec'); await p.click('button:has-text("Continuer")'); await p.waitForSelector('#reessayer');
  panne = false; const garde = g.odoo.pickings.splice(0); await p.click('#reessayer'); await p.waitForSelector('.alert.warn'); await shot('r1a-aucune');
  console.log('aucune :', (await p.textContent('.alert')).trim());
  // une seule réception : elle est montrée, et son article unique est proposé d'office
  g.odoo.pickings.push(garde.find((x) => x.id === 602)); g.odoo.moves.push({ id: 80, picking_id: 602, product_id: [104, 'E'], product_uom_qty: 45000, state: 'assigned' });
  await p.click('#reessayer'); await p.waitForSelector('[data-i]'); await shot('r1c-une-commande');
  console.log('une commande :', (await p.textContent('[data-i]')).replace(/\s+/g, ' ').trim());
  await p.click('[data-i]'); await p.waitForSelector('#qte-1'); await shot('r1d-article-propose');
  console.log('article proposé :', (await p.textContent('[data-art="1"]')).trim(), '| articles à toucher :', await p.$$eval('[data-cmd]', (l) => l.length));
  // plusieurs réceptions, plusieurs articles : liste, puis articles de la commande à toucher
  g.odoo.pickings.splice(0, 9, ...garde); g.odoo.moves.push({ id: 81, picking_id: 602, product_id: [105, 'F'], product_uom_qty: 800, state: 'assigned' });
  await p.click('#ret'); await p.waitForSelector('#rec'); await p.click('#rec'); await p.click('button:has-text("Nouvelle fiche")'); await p.waitForSelector('#q'); await p.fill('#q', 'larp');
  await p.click('[data-f="40"]'); await p.waitForSelector('[data-i]'); await shot('r1b-reception-odoo');
  console.log('réceptions proposées :', await p.$$eval('[data-i] b', (l) => l.map((x) => x.textContent)));
  await p.click('[data-i]:has-text("RCP2612-03040")'); await p.waitForSelector('[data-t="etiquette"]');
  await shot('r1e-articles-commande', true); console.log('articles de la commande :', await p.$$eval('[data-cmd]', (l) => l.map((x) => x.textContent)));
  await p.click('#suiv'); console.log('produit vide :', (await p.textContent('#err')).trim());
  // produit 1 : la recherche reste possible, puis article touché dans la commande
  await p.click('[data-art="1"]'); await p.waitForSelector('[data-a]'); await shot('r4a-article'); await p.click('#ann');
  await p.click('[data-cmd]:has-text("REF-E")'); await p.waitForFunction(() => /REF-E/.test(document.querySelector('[data-art="1"]').textContent));
  await p.fill('#qte-1', '45000'); await p.dispatchEvent('#qte-1', 'change'); await p.waitForTimeout(200);
  console.log('colisage 1 :', (await p.textContent('#col-1')).trim());
  await p.click('[data-t="etiquette"][data-n="1"]'); await p.waitForSelector('.slot img');
  await p.click('[data-t="produit"][data-n="1"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 2);
  await p.click('#suiv'); console.log('palette manquante :', (await p.textContent('#err')).trim());
  await p.click('[data-t="palette"][data-n="1"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 3);
  // codes-barres du produit 1 : mauvais code, code de la palette, puis étiquette EJEM collée et bon code ; la palette ensuite
  await p.waitForSelector('[data-bip="carton"][data-n="1"]'); console.log('à biper :', await p.$$eval('[data-bip]', (l) => l.map((x) => x.dataset.bip)), '|', (await p.textContent('#bilanCb b')).trim());
  await p.click('[data-bip="carton"][data-n="1"]'); await p.waitForSelector('#cv'); const taper = async (c) => { await p.fill('#cv', c); await p.click('#go'); };
  await taper('123'); console.log('mauvais code :', (await p.textContent('#msg b')).trim()); await taper('Palette de 20 cartons E'); console.log('code palette :', (await p.textContent('#msg b')).trim());
  await p.click('#pasCode'); console.log('pas de code :', (await p.textContent('#msg b')).trim()); await shot('r2b-bip', true);
  await taper('6191111111111'); await p.waitForSelector('.btn.fait'); await p.click('[data-bip="palette"][data-n="1"]'); await p.waitForSelector('#cv'); await taper('palette de 20 cartons e'); await p.waitForFunction(() => document.querySelectorAll('.btn.fait').length === 2);
  console.log('codes bipés :', (await p.innerText('#bilanCb')).replace(/\s+/g, ' '), '|', (await p.innerText('[data-cb="1"]')).replace(/\s+/g, ' '));
  // produit 2 : recherche dans tout le catalogue
  await p.click('#plus'); await p.waitForSelector('[data-art="2"]');
  await p.click('[data-art="2"]'); await p.waitForSelector('#qa'); await p.fill('#qa', 'ref c'); await p.waitForSelector('[data-a="102"]'); // recherche auto, espace au lieu du tiret
  console.log('bouton Introuvable avant résultat vide :', await p.$('#lib') ? 'visible (ERREUR)' : 'absent');
  await p.click('[data-a="102"]'); await p.waitForSelector('#qte-2');
  await p.fill('#qte-2', '1450'); await p.dispatchEvent('#qte-2', 'change'); await p.waitForTimeout(200);
  console.log('colisage 2 :', (await p.textContent('#col-2')).trim().replace(/\s+/g, ' '));
  await p.click('[data-t="etiquette"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 4);
  await p.click('[data-t="produit"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 5);
  await p.click('[data-t="palette"][data-n="2"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 6);
  // produit 3 : code introuvable
  await p.click('#plus'); await p.waitForSelector('[data-art="3"]');
  await p.click('[data-art="3"]'); await p.waitForSelector('#qa'); await p.fill('#qa', 'ZZ-404'); await p.waitForSelector('#lib'); await shot('r3b-introuvable'); await p.click('#lib'); await p.waitForSelector('#qte-3');
  await p.fill('#qte-3', '300'); await p.dispatchEvent('#qte-3', 'change'); await p.waitForTimeout(200);
  await p.click('[data-t="etiquette"][data-n="3"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 7);
  await p.click('[data-t="produit"][data-n="3"]'); await p.waitForFunction(() => document.querySelectorAll('.slot img').length === 8);
  await shot('r2-produits', true);
  await p.click('#suiv'); console.log('sans bip :', (await p.textContent('#err')).trim());
  await p.click('[data-bip="palette"][data-n="2"]'); await p.waitForSelector('#impossible'); await p.click('#impossible'); await shot('r2c-motif', true);
  await p.click('[data-sans="illisible"]'); await p.waitForSelector('#suiv'); console.log('motif :', (await p.innerText('[data-cb="2"]')).replace(/\s+/g, ' '), '|', (await p.innerText('#bilanCb')).replace(/\s+/g, ' ')); await shot('r2d-motif-choisi', true);
  await p.click('#suiv'); await p.waitForSelector('.cnc');
  console.log('camion par défaut :', await p.getAttribute('[data-k="b0_camion"][data-v="C"]', 'class'));
  console.log('attestation attendue :', (await p.textContent('#q-b1_cert')).replace(/\s+/g, ' ').trim());
  console.log('code sleeve caché tant que sleeve sans réponse :', await p.$('#q-b2_cbsleeve') ? 'visible (ERREUR)' : 'caché');
  await p.click('#suiv'); console.log('sans réponse :', (await p.textContent('#err')).trim());
  await p.click('[data-k="b2_sleeve"][data-v="NA"]');
  console.log('sleeve N/A → code sleeve :', await p.$('#q-b2_cbsleeve') ? 'visible (ERREUR)' : 'caché');
  const cles = await p.$$eval('[data-v="C"]', (l) => l.map((x) => x.dataset.k));
  for (const k of cles) if (k !== 'b2_sleeve') await p.click(`[data-k="${k}"][data-v="${k === 'b2_etat' || k === 'b1_code' ? 'NC' : 'C'}"]`);
  await p.click('#suiv'); console.log('NC sans action :', (await p.textContent('#err')).trim());
  await p.click('[data-ak="b1_code"][data-a="etiquette"]'); await p.click('[data-ak="b1_code"][data-a="acheteur"]');
  await p.click('[data-ak="b2_etat"][data-a="carton"]'); await p.click('[data-ak="b2_etat"][data-a="acheteur"]');
  await p.click('#suiv'); console.log('NC sans nombre de cartons :', (await p.textContent('#err')).trim());
  await p.fill('#nb-b2_etat', '4');
  await shot('r3-fiche', true);
  await p.click('#suiv'); await p.waitForSelector('#aj');
  await p.click('#suiv'); console.log('sans document :', (await p.textContent('#err')).trim());
  await p.click('#aj'); await p.waitForSelector('.phs img'); await p.click('#aj'); await p.waitForFunction(() => document.querySelectorAll('.phs img').length === 2);
  await shot('r4-documents');
  await p.click('#suiv'); await p.waitForSelector('#valider');
  console.log("revue réception Odoo :", (await p.$eval(".scr .c", (e) => e.innerText)).replace(/\s+/g, " ").slice(0, 300));
  // « Changer » pendant une panne : la commande déjà choisie est gardée, la fiche aussi
  panne = true; await p.click('#chgRec'); await p.waitForSelector('#reessayer');
  console.log('panne en changeant :', await p.textContent('#sans'), '| changer de fournisseur :', await p.$('#autreF') ? 'visible (ERREUR)' : 'absent');
  panne = false; await p.click('#sans'); await p.waitForSelector('#valider');
  // refaire une photo de document
  await p.click('.phs [data-id]'); await p.waitForSelector('#refaire'); await shot('r5-editer');
  await p.click('#refaire'); await p.waitForSelector('#valider'); await p.waitForTimeout(300);
  console.log('score affiché :', (await p.textContent('.score')).trim());
  // Alerte qualité depuis la fiche : fenêtre « Avez-vous appelé l'achat ? », produits de la fiche proposés, retour à la fiche.
  await p.click('#aqRec'); await p.waitForSelector('.aqm'); await shot('r5b-aq-fenetre');
  await p.click('.aqm [data-r="1"]'); await p.waitForSelector('#envoyer');
  console.log('alerte depuis la réception, produits proposés :', (await p.$$eval('[data-pc]', (l) => l.map((b) => b.textContent))).join(', '));
  await p.click('[data-pc="0"]'); await p.click('[data-df="1"]'); await p.click('[data-pr="0-0"]'); await p.fill('#qte', '200'); await p.click('#photo'); await p.waitForSelector('[data-ph="0"]');
  await p.click('[data-isole="oui"]'); await shot('r5c-aq-formulaire', true);
  await p.click('#envoyer'); await p.waitForSelector('#fin'); console.log('alerte envoyée :', (await p.textContent('.c.centre b')).trim());
  console.log('mail alerte :', g.mails.map((m) => m.subject).filter((x) => /ALERTE/.test(x)).join(' | '));
  await p.click('#fin'); await p.waitForSelector('#valider');
  await p.check('#sig'); await p.waitForSelector('#rem');
  await p.click('#valider'); console.log('signalement sans texte :', (await p.textContent('#err')).trim());
  await p.fill('#rem', 'Odeur de solvant sur 2 palettes');
  await shot('r6-verification', true);
  await p.click('#valider'); await p.waitForSelector('.fete'); await shot('r7-fete');
  await p.waitForSelector('#autre'); await p.waitForTimeout(2700); await shot('r8-terminee');
  const m = g.mails.pop();
  console.log('mail :', m.subject, '| PJ', m.attachments.map((a) => a.name).join(', '), '| photos dans le PDF', (Buffer.from(m.attachments[0].bytes).toString().match(/data:image\/jpeg/g) || []).length);
  const l = g.lire_('Receptions')[0];
  console.log('ligne :', l.fournisseur, l.signalement, 'score', l.score, l.points, 'nc', l.nc, 'produits', l.produits, 'docs', l.docs, JSON.parse(l.detail).map((d) => d.ref + ':' + d.alertes.length).join(' '));
  console.log('codes enregistrés :', JSON.stringify(JSON.parse(l.detail).map((d) => d.cb)));
  console.log('réception jointe :', l.reception, l.odoo);
  console.log('fiche en cours effacée :', await p.evaluate(() => localStorage.getItem('rec_courant')));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
