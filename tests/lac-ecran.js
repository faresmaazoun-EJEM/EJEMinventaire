// Magasin Lac dans Chromium (relais simulé) : activation par lien, visage, comptage, liste, recomptage, introuvables, dépôt, admin.
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
(async () => {
  const g = google(); g.HACCP_HORLOGE = '2026-11-10T09:00:00.000Z'; g.installer(); g.importerLac_(); g.setReglage_('lac_mode', 'reel');
  // Équipe complète (prénoms inventés) : 6 au dépôt, 7 au Lac, une personne avec les deux accès.
  const fiche = (id, nom, site) => g.ajouter_('Magasiniers', { id, employe_id: '', nom, email: '', sel: 's', pin_hash: g.hash_('s', site ? '7654321' : '87654321'), actif: 'oui', site });
  ['Abderrahmane', 'Moheddine', 'Sami', 'Tarek'].forEach((n, i) => fiche('D' + i, n + ' Test', '')); ['Amel', 'Chaima', 'Fatma', 'Leila', 'Nour'].forEach((n, i) => fiche('X' + i, n + ' Test', 'lac'));
  fiche('Z1', 'Zied Test', ''); fiche('Z2', 'Zied Test', 'lac');
  g.odoo.quants.push({ id: 950, product_id: [104, 'E'], location_id: [21, 'LAC'], quantity: 1200 }, { id: 951, product_id: [105, 'F'], location_id: [21, 'LAC'], quantity: 100 }, { id: 952, product_id: [103, 'D'], location_id: [21, 'LAC'], quantity: 50 });
  g.odoo.produits[104].name = 'Bol en kraft 500 ml alimentaire — 10 sacs × 50 unités · 1000 / carton COS'; g.odoo.produits[104].default_code = '16oz_Kraft_Bowl_Brown'; g.odoo.produits[104].standard_price = 0.23;
  g.odoo.produits[105].name = 'Jarre transparent Ø 89 x 75 mm avec couvercle noir 350 ml'; g.odoo.produits[105].default_code = 'LISSE_Ø89_350ML';
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
  const erreurs = []; let coupe = false;
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') { if (coupe) return r.abort(); return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' }); }
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  const page = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { erreurs.push('dialog ' + d.message()); d.accept(); }); return p; };
  const p = await page();
  const shot = async (n) => { await p.evaluate(() => document.querySelectorAll('.flash,.fete').forEach((x) => x.remove())); await p.screenshot({ path: `${out}/${n}.png` });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' dépasse en largeur'); };
  const scan = async (c) => { await p.evaluate(() => document.activeElement.blur()); await p.evaluate((t) => [...t, 'Enter'].forEach((key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))), c); };   // d'un seul bloc : une machine chargée ne coupe pas le code
  const code = async (c) => { for (const k of c) await p.click(`[data-k="${k}"]`); };
  const val = () => p.inputValue('#lqte'), dit = (s) => p.waitForFunction((x) => document.body.innerText.includes(x), s);
  const clic = (t) => p.click(`button:has-text("${t}"):visible`);

  // Téléphone pas encore activé : lien collé ; mauvais code ; bon code.
  await p.goto('https://app.test/'); await p.click('#act');
  await p.fill('#lienTel', 'https://x/#tel=' + g.cleTel_()); await p.click('#lienOk');
  await p.waitForSelector('[data-v="M2"]'); assert.equal(await p.locator('[data-v]').count(), 14); assert.equal(await p.locator('.vis.deux [data-v]').count(), 1); assert.equal(await p.locator('.lieux section').count(), 2); await shot('l01-visages');
  // Lien rouvert sans réseau : les visages gardés dans le téléphone s'affichent tout de suite.
  coupe = true; const p0 = await page(); await p0.goto('https://app.test/#tel=' + g.cleTel_()); await p0.waitForSelector('[data-v="M2"]', { timeout: 3000 }); assert.equal(await p0.locator('[data-v]').count(), 14); await p0.close(); coupe = false;
  await p.click('[data-v="M2"]'); await p.goBack(); await p.click('[data-v="M2"]'); await shot('l01b-code'); await code('00000000'); await dit('4 essais restants');
  await code('33333333'); await dit('Bonjour Houda'); await shot('l02-accueil');
  // Téléphone déjà connecté qui n'a pas encore les visages : chargés d'avance, en arrière-plan.
  await p.evaluate(() => localStorage.removeItem('visages')); await p.reload(); await dit('Bonjour Houda'); await p.waitForFunction(() => JSON.parse(localStorage.getItem('visages') || '[]').length === 14, null, { timeout: 8000 });
  assert.ok(!(await p.innerText('#app')).includes('HACCP'));
  // Zones, puis comptage : scan ajoute, +/−, chiffre tapé, annuler.
  // Le comptage par zone n'apparaît qu'en décembre (Fares, 01/01/2027).
  assert.equal(await p.locator('#linv').count(), 0, 'pas de comptage par zone hors décembre');
  g.HACCP_HORLOGE = '2026-12-24T09:00:00.000Z'; await p.reload(); await dit('Les 30 et 31 décembre'); await dit('J-6'); await dit('sur 6'); assert.equal(await p.locator('#ltour').count(), 0, 'rien avant janvier'); await shot('l37-decembre-2026');
  await p.click('#linv'); await dit('INSSPA'); await shot('l03-zones'); await clic('Zone B1'); await p.waitForSelector('#lcher');
  await scan('Carton de 200 F'); await dit('Scanné : +200'); await scan('Carton de 200 F'); assert.equal(await val(), '400');
  await p.click('[data-pm="-50"]'); assert.equal(await val(), '350'); await p.fill('#lqte', '1 100'); await p.press('#lqte', 'Enter'); await dit('Chiffre tapé'); assert.equal((await val()).replace(/\D/g, ''), '1100');
  await p.click('#lann'); assert.equal(await val(), '350');
  await p.fill('#lqte', '90'); await p.click('[data-pm="10"]'); assert.equal(await val(), '100');
  await p.click('#lnote'); await p.fill('#lnt', '2 abîmés'); await p.click('#lnok'); await dit('Note : 2 abîmés'); await p.waitForTimeout(600); await shot('l04-comptage');
  // Suivant (facultatif) : la carte se vide, la quantité reste, Annuler y revient.
  await p.click('#lsuiv'); await dit('l\'article suivant'); assert.equal(await p.locator('#lqte').count(), 0); await p.click('#lann'); assert.equal(await val(), '100');
  // Recherche sans réseau, code inconnu.
  coupe = true; await p.click('#lcher'); await p.fill('#lq', 'bol kraft'); await p.waitForSelector('#lres [data-p="104"]'); await shot('l05-recherche'); await p.click('#lres [data-p="104"]'); await p.click('[data-pm="100"]'); assert.equal(await val(), '100');
  await scan('INCONNU-1'); await dit('Code inconnu'); await p.fill('#lq2', 'article c'); await shot('l06-inconnu'); await p.click('#lres2 [data-p="102"]'); await p.fill('#lqte', '5'); await p.press('#lqte', 'Enter');
  // Geste retour d'Android : liste → comptage, puis la fenêtre se ferme.
  await p.click('#llis'); await dit('Articles comptés'); await shot('l07-liste'); await p.goBack(); await p.waitForSelector('#lcher');
  await p.click('#llis'); await p.click('[data-o="102"]'); await p.goBack(); assert.equal(await p.locator('.modal').count(), 0); await p.click('[data-o="102"]'); await clic('Garder'); await p.click('#lcont');
  // Page rechargée sans réseau : rien n'est perdu.
  await p.click('#lfin'); await p.click('#lok'); await p.click('.modal .rougebtn'); await dit('Pas de réseau'); await clic('OK');
  await p.reload(); await p.click('#rehl'); await p.waitForSelector('#llis'); assert.match(await p.innerText('#llis'), /\(3\)/); coupe = false;
  await p.click('#lfin'); await shot('l08-verifier'); await p.click('#lok'); await shot('l08b-approuver'); await p.click('.modal .rougebtn'); await dit('À recompter');
  assert.ok(!(await p.innerText('#app')).includes('1200') && !(await p.innerText('#app')).includes('1 200'), 'stock jamais montré');
  await shot('l09-recompter'); assert.ok(await p.isDisabled('#lenv'));
  // Recomptage : mauvais article refusé, départ de zéro.
  await p.click('[data-p="104"]'); await dit('Deuxième comptage'); assert.equal(await val(), '0'); await scan('Carton de 200 F'); await dit('Ce n\'est pas cet article');
  await scan('6191111111111'); assert.equal((await val()).replace(/\D/g, ''), '1000'); await p.waitForTimeout(600); await shot('l10-recomptage'); await p.click('#lval');
  while (await p.isDisabled('#lenv')) { await p.locator('[data-p]:has-text("Recompter")').first().click(); await p.fill('#lqte', '5'); await p.click('#lval'); await p.waitForSelector('#lenv'); }
  await p.click('#lenv'); await dit('Si tu approuves'); await shot('l10b-approuver'); await p.click('.modal .rougebtn'); await dit('La zone est partie dans Odoo'); await shot('l11-termine');
  assert.equal(g.odoo.comptes[950].inventory_quantity, 1000); assert.equal(g.odoo.comptes[951].inventory_quantity, 100); assert.equal(g.lire_('LacSignaux').length, 1);
  // Zone ouverte par erreur : libre à nouveau.
  await p.click('#lsuite'); await p.click('[data-z="AG"]'); await p.waitForSelector('#lcher'); await p.click('#ret'); await dit('Choisis ta zone'); assert.equal(await p.locator('.lz .pill').count(), 0);
  // Autres zones terminées ailleurs, puis introuvables.
  const j = g.appel({ action: 'connexion_visage', tel: g.cleTel_(), id: 'M4', pin: '44444444' }).jeton;
  ['AG', 'BD', 'CG', 'CD'].forEach((z) => { const o = g.appel({ action: 'lac_ouvrir', jeton: j, zone: z }), f = g.appel({ action: 'lac_finir', jeton: j, id: o.comptage.id, comptes: { 101: { q: 1 } } }); if (!f.fini) g.appel({ action: 'lac_envoyer', jeton: j, id: o.comptage.id, recomptes: { 101: { q: 1 } } }); });
  await p.click('#maj'); await p.click('#lint'); await dit('REF-D'); await shot('l12-introuvables');
  await clic('Je l\'ai trouvé'); await clic('Zone C2'); await p.fill('#lqt', '48'); await shot('l13-trouve'); await p.click('#lqok'); await dit('C\'est fini'); assert.equal(g.odoo.comptes[952].inventory_quantity, 48);
  // Vérificateur, quitter, puis le dépôt sur le même téléphone.
  await p.click('#ret'); await p.click('#ret'); await p.click('#lver'); await p.fill('#cv', 'Carton de 200 F'); await p.click('#go'); await dit('1 scan = 200 u'); await p.click('#ret'); await dit('Bonjour Houda');
  // Produits à compter : bouton avec compteur, liste, filtres, scan, sacs ou pièces, écart recompté, 0 confirmé, zone et liste finies, fermeture après le 28, décembre.
  const nomT = (i) => i === 0 ? 'Fourchettes en bois alimentaires — Vente : sac de 100 pièces · 10 sacs par carton' : 'Produit de test numéro ' + i;
  for (let i = 0; i < 40; i++) { g.odoo.produits[200 + i] = { default_code: 'REF_' + (100 + i), name: nomT(i), barcode: '61900000' + (100 + i) }; g.odoo.quants.push({ id: 1200 + i, product_id: [200 + i, 'T'], location_id: [21, 'LAC'], quantity: 37 }); }
  g.odoo.sortiesLac = {}; for (let i = 0; i < 10; i++) g.odoo.sortiesLac[200 + i] = 20;
  ['AG', 'BG', 'BD', 'CG', 'CD'].forEach((z, k) => { const c = {}; for (let i = k; i < 40; i += 6) c[200 + i] = { q: 37 }; g.ajouter_('LacComptages', { id: 'Z' + z, zone: z, zone_nom: z, mode: 'reel', statut: 'termine', debut: new Date().toISOString(), fin: new Date().toISOString(), comptes: JSON.stringify(c) }); });
  const M = (pid, x) => ({ cle: '2027-01:reel:' + pid, periode: '2027-01', mode: 'reel', pid, classe: 'jamais', ...x });
  g.majLot_('LacTournant', 'cle', [M(203, {}), M(204, {}), M(205, { date: '2027-01-20T10:00:00.000Z', q: 30, odoo_q: 37, par: 'M2', valeur: -7 })]);
  g.HACCP_HORLOGE = '2027-02-16T09:00:00.000Z'; await p.evaluate(() => localStorage.removeItem('lac_ref_le')); await p.reload(); await p.waitForSelector('#ltour'); await dit('J-12'); await dit('Limite le 28 février'); await dit('Tour du showroom'); assert.equal(await p.locator('#linv').count(), 0); await shot('l30-tournant-accueil');
  await p.click('#ltour'); await p.waitForSelector('#lscan'); await dit('Écart en janvier'); await shot('l31-tournant-liste'); const avant = await p.locator('#lli [data-p]').count(); assert.ok(avant > 20);
  assert.deepEqual(await p.locator('#lli [data-p]').evaluateAll((x) => x.slice(0, 3).map((y) => y.dataset.p)), ['203', '204', '205'], 'en retard, puis écart');
  const cb = (pid) => scan(g.odoo.produits[pid].barcode);
  // Code-barres à faire : noté, mais l'article reste comptable. Puis réglage « scan obligatoire » : bloqué jusqu'au scan.
  const ouvrir = async () => { await p.evaluate(() => localStorage.removeItem('lac_ref_le')); await p.reload(); await p.waitForSelector('#ltour'); await p.waitForTimeout(600); await p.click('#ltour'); await p.waitForSelector('#lscan'); };
  const quitter = async () => { await p.click('#ret'); await p.click('.modal button:has-text("Quitter")'); await p.waitForSelector('#lscan'); };
  const code210 = g.odoo.produits[210].barcode; g.odoo.produits[210].barcode = false; await ouvrir(); await p.click('[data-f="X"]'); await shot('l41-code-a-faire-liste');
  await p.click('#lli [data-p="210"]'); await dit('Code-barres à faire'); await p.fill('#lqte', '5'); assert.ok(!await p.isDisabled('#lval')); await shot('l42-code-a-faire'); await quitter();
  g.setReglage_('lac_scan', 'oui'); await ouvrir(); await p.click('#lli [data-p="210"]'); await dit('Pas de code-barres dans Odoo'); assert.ok(await p.isDisabled('#lval')); await shot('l43-scan-oblige-sans-code'); await p.click('#lmaj'); await dit('Toujours pas de code'); await clic('OK');
  g.odoo.produits[210].barcode = code210; await p.click('#lmaj'); await dit('Scanne d\'abord cet article'); await scan('61900000101'); await dit('Ce n\'est pas cet article'); await cb(210); await dit('Bon article'); await p.fill('#lqte', '5'); await quitter();
  g.setReglage_('lac_scan', ''); await ouvrir();
  await p.click('[data-f="BG"]'); assert.ok(await p.locator('#lli [data-p]').count() < avant); await p.click('[data-f="-"]'); await shot('l31b-tournant-filtre'); await p.click('[data-f=""]');
  await p.fill('#lfil', 'ref 100'); assert.equal(await p.locator('#lli [data-p]').count(), 1); await p.click('#lli [data-p]'); await dit('Code-barres disponible'); await dit('Compte en SACS'); await dit('1 sac = 100 pièces'); assert.equal(await val(), '0');
  await dit('Nombre de sacs'); await p.fill('#lqte', '3700'); await p.waitForTimeout(500); await shot('l32-tournant-fiche'); await p.click('#lval'); await dit('As-tu compté en sacs ou en pièces ?'); await dit('sacs de 100 pièces'); assert.ok(!/\b37\b/.test(await p.innerText('.modal'))); await shot('l33-tournant-sacs'); await clic('Recompter');
  await dit('Deuxième comptage'); assert.equal(await val(), '0'); await p.fill('#lqte', '35'); await p.click('#lval'); await p.waitForSelector('#lscan'); assert.equal(g.odoo.comptes[1200].inventory_quantity, 35); assert.equal(await p.locator('#lli [data-p]').count(), avant - 1);
  await p.click('#lli [data-p="203"]'); await p.fill('#lqte', '30'); await p.click('#lval'); await dit('Compte une deuxième fois'); await clic('OK'); await p.fill('#lqte', '30'); await p.click('#lval'); await p.waitForSelector('#lscan');
  await p.click('#lscan'); await dit('Scanner un produit'); await scan('ZZZ-9'); await dit('Code inconnu : ZZZ-9'); await scan('61900000101'); await dit('Compter ce produit'); await p.click('#ret'); await clic('Rester'); await p.fill('#lqte', '37'); await p.click('#lval'); await p.waitForSelector('#lscan');
  await p.click('#lli [data-p="202"]'); await p.click('#lval'); await dit('Confirmer 0 ?'); await clic('Continuer'); await p.fill('#lqte', '12'); coupe = true; await p.click('#lval'); await dit('Pas de réseau'); await clic('OK'); assert.equal(await val(), '12'); coupe = false; await p.click('#ret'); await p.click('.modal button:has-text("Quitter")');
  await p.click('[data-o="1"]'); await dit('compté : 35, par Houda'); await shot('l34-tournant-comptes'); assert.equal(await p.locator('#lli [data-p]').count(), 3);
  assert.equal(await p.evaluate(() => localStorage.getItem('lac_c')), null, 'la fiche ne remplace jamais une zone gardée');
  await p.goBack(); await p.waitForSelector('#ltour'); await dit('reste ' + (avant - 3)); await dit(avant + ' à faire');
  // Zone finie, puis liste finie avant le 28.
  const l = g.appel({ action: 'lac_tour', jeton: j }), reste = l.produits.filter((x) => x.q === null), finir = (x) => g.majLigne_('LacTournant', 'cle', '2027-02:reel:' + x.pid, { date: '2027-02-16T10:00:00.000Z', q: 37, odoo_q: 37, par: 'M4', valeur: 0 });
  const derC = reste.filter((x) => x.z === 'CD').pop(), der = reste.filter((x) => x.z !== 'CD').pop(); reste.filter((x) => x.z === 'CD' && x !== derC).forEach(finir);
  await p.click('#ltour'); await p.click(`#lli [data-p="${derC.pid}"]`); await p.fill('#lqte', '37'); await p.click('#lval'); await dit('Zone C2 finie !'); await dit('Continue !'); await p.waitForTimeout(700); await p.screenshot({ path: out + '/l38-zone-finie.png' });
  reste.filter((x) => x !== der && x !== derC).forEach(finir); await p.evaluate(() => document.querySelectorAll('.fete').forEach((x) => x.remove()));
  await p.click(`#lli [data-p="${der.pid}"]`); await p.fill('#lqte', String(g.odoo.quants.filter((q) => q.location_id[0] === 21 && q.product_id[0] === der.pid).reduce((t, q) => t + q.quantity, 0))); await p.click('#lval'); await dit('Liste de février finie !'); await dit('12 jours avant le 28'); await p.waitForTimeout(900); await p.screenshot({ path: out + '/l39-liste-finie.png' });
  await p.evaluate(() => document.querySelectorAll('.fete').forEach((x) => x.remove())); await p.click('#ret'); await dit('prochaine liste le 1er mars'); await shot('l40-termine');
  g.HACCP_HORLOGE = '2027-04-29T09:00:00.000Z'; await p.reload(); await dit('La prochaine liste arrive le 1er mai'); assert.ok(await p.isDisabled('#ltour')); await shot('l35-tournant-fermee');
  g.HACCP_HORLOGE = '2027-12-12T09:00:00.000Z'; await p.reload(); await dit('Les 30 et 31 décembre'); await dit('J-18'); await dit('Limite le 28 décembre'); await shot('l36-decembre');
  g.HACCP_HORLOGE = '2027-02-16T09:00:00.000Z'; await p.reload(); await dit('Bonjour Houda');
  await p.click('#ret'); await clic('Me déconnecter'); await p.click('.vis.deux [data-v]'); await code('7654321'); await p.click('[data-k="OK"]'); await dit('Magasin Lac'); await p.click('#ret'); await clic('Me déconnecter');
  await p.click('.vis.deux [data-v]'); await code('87654321'); await p.waitForSelector('#haccp'); await p.click('#sortir'); await clic('Me déconnecter');
  await p.click('[data-v="M3"]'); await shot('l14-depot'); await code('11111111');
  await p.waitForSelector('#haccp'); await p.click('#inv'); await p.waitForSelector('[data-z="5"]'); await p.goBack(); await p.waitForSelector('#haccp');
  // Admin
  const a = await page(); await a.setViewportSize({ width: 1280, height: 900 });
  await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY); await a.waitForSelector('#pin-in2', { state: 'visible' }); await a.fill('#pin-in', '4821'); await a.fill('#pin-in2', '4821'); await a.click('#pin-ok');
  await a.waitForFunction(() => document.querySelectorAll('#t-mag tr').length > 3);
  // Équipe : départ et arrivée lus dans Odoo, puis ajout en un clic.
  g.odoo.employes[1].active = false; g.odoo.employes.push({ id: 30, name: 'SALMA TEST', identification_id: '30303030' });
  await a.click('[data-o="mag"]'); await a.click('text=Comparer avec Odoo'); await a.waitForSelector('#pers table'); assert.ok((await a.innerText('#pers')).includes('Louay Ben Hareb')); assert.ok(!(await a.innerText('#o-mag')).includes('30303030'));
  await a.screenshot({ path: out + '/l23-admin-equipe.png', fullPage: true });
  await a.click('#pers tr:has-text("Salma") button'); await a.waitForFunction(() => document.querySelector('#t-mag').innerText.includes('Salma')); assert.ok(!(await a.innerText('#pers')).includes('Salma'));
  await a.click('[data-o="lac"]'); await a.waitForSelector('text=Derniers comptages'); await a.locator('button:has-text("Écarts")').last().click(); await a.waitForSelector('#lac-detail table'); await a.screenshot({ path: out + '/l20-admin-suivi.png', fullPage: true });
  assert.equal(await a.getByText('À vérifier', { exact: true }).count(), 0, 'aucune anomalie Odoo');
  await a.click('text=Zones et accès'); await a.click('text=Ajouter une zone'); await a.locator('[data-lz]').last().fill('Mezzanine'); await a.click('#lac-page .btn:text-is("Enregistrer")'); await a.waitForFunction(() => document.querySelectorAll('[data-lz]').length === 6 && document.querySelector('[value="Mezzanine"]'));
  await a.screenshot({ path: out + '/l21-admin-acces.png', fullPage: true });
  await a.click('[data-o="mag"]'); await a.screenshot({ path: out + '/l22-admin-magasiniers.png', fullPage: true });
  assert.deepEqual(erreurs, []);
  console.log('Magasin Lac : tout est bon'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
