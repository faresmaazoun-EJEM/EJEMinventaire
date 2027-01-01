// Comptage ciblé dans Chromium (relais simulé) : bouton du menu, scan ou recherche, un seul article, deuxième comptage,
// « Stock confirmé » ou « Écart confirmé », au dépôt (SS3 Central) puis au Lac (magasin ou INSSPA), et la page admin.
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer(); g.importerLac_(); g.setReglage_('mode', 'reel');     // dépôt en réel, comptage ciblé en essai (valeur de départ)
  const o = g.odoo;
  Object.assign(o.produits[105], { default_code: 'GMT_VINYLE_LARGE_NOIR', name: 'Gant en vinyle noir jetable large — 10 boîtes de 100 gants GMT', standard_price: 5 });
  o.uoms[49] = [10, 'carton 10'];
  o.quants.find((x) => x.id === 904).quantity = 150;                                     // SS3 Central
  o.quants.push({ id: 950, product_id: [105, 'F'], location_id: [21, 'LAC'], quantity: 36 }, { id: 953, product_id: [105, 'F'], location_id: [31, 'INSSPA'], quantity: 12 });
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const erreurs = [], recus = [], envois = []; let coupe = false, perdue = false, sansCible = false;   // perdue : le relais traite l'envoi, la réponse n'arrive pas
  const contexte = async () => {
    const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
    // Lecteur de codes de la caméra remplacé : le test décide de ce qui est « dans l'image » (window.__vu).
    await ctx.addInitScript(() => { window.__vu = []; window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve(['code_128', 'ean_13']); } detect() { return Promise.resolve(window.__vu.map((rawValue) => ({ rawValue }))); } }; });
    await ctx.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'script.google.com') {
        if (coupe) return r.abort();
        const q = JSON.parse(r.request().postData()), j = g.appel(q); if (sansCible && q.action === 'accueil') delete j.cible;
        const t = JSON.stringify(j); if (q.action === 'cc_compter') envois.push(q);
        if (perdue && q.action === 'cc_compter') { perdue = false; return r.abort(); }
        if (q.action !== 'admin') recus.push([q.action, t]); return r.fulfill({ body: t, contentType: 'application/json' });
      }
      if (u.hostname === 'app.test') {
        if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' });
        return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
      }
      r.abort();
    });
    return ctx;
  };
  const questions = []; let refuser = false;   // questions posées par la page admin ; refuser : la direction répond « Annuler »
  const ouvrir = async (ctx) => { const p = await ctx.newPage(); p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { if (!/RÉEL|ESSAI/.test(d.message())) erreurs.push('dialog ' + d.message()); questions.push(d.message()); return refuser ? d.dismiss() : d.accept(); }); return p; };
  const ctx = await contexte();
  let p = await ouvrir(ctx);
  const shot = async (n) => { await p.evaluate(() => document.querySelectorAll('.flash,.fete').forEach((x) => x.remove())); await p.screenshot({ path: `${out}/${n}.png` });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' dépasse en largeur'); };
  const scan = async (c) => { await p.evaluate(() => document.activeElement.blur()); await p.evaluate((t) => [...t, 'Enter'].forEach((key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))), c); };   // douchette
  const image = (l) => p.evaluate((x) => { window.__vu = x; }, l);                                                                                                                                                                 // caméra
  const val = async () => Number((await p.inputValue('#lqte')).replace(/[^\d,]/g, '').replace(',', '.'));
  const texte = async () => (await p.innerText('body')).replace(/[\u202f\u00a0]/g, ' ');
  const dit = (s) => p.waitForFunction((x) => document.body.innerText.replace(/[\u202f\u00a0]/g, ' ').includes(x), s);
  const clic = (t) => p.click(`button:has-text("${t}"):visible`);
  const taper = async (n) => { await p.fill('#lqte', String(n)); await p.press('#lqte', 'Enter'); };
  const chercher = async (mots, pid) => { await p.click('#lcher'); await dit('Chercher un article'); await p.fill('#lq', mots); await p.click(`#lres [data-p="${pid}"]`); await p.waitForSelector('#lqte'); };

  /* ---------- Dépôt : SS3 Central, mode ESSAI ---------- */
  await p.goto('https://app.test/'); await entrerTel(p, g, '11111111');
  await p.waitForSelector('#cib'); assert.match(await p.innerText('#cib'), /Comptage ciblé\s+Compter un seul article, tout de suite/);
  assert.ok(await p.evaluate(() => document.getElementById('inv').compareDocumentPosition(document.getElementById('cib')) & 4 && document.getElementById('cib').compareDocumentPosition(document.getElementById('bl')) & 4), 'entre Inventaire et Pointage BL');
  await shot('c01-menu');
  await p.click('#cib'); await dit('Scanne le code de l\'article demandé, ou cherche-le par son nom.'); assert.match(await p.innerText('.top'), /Comptage ciblé\s+MODE ESSAI · SS3 Central/); await shot('c02-scan');
  await scan('ZZZ-9'); await dit('Code inconnu : ZZZ-9');
  // Caméra : le code qui a servi à trouver l'article ne compte pas, même s'il reste dans l'image. Sorti de l'image puis rescanné : il compte.
  await image(['Carton de 200 F']); await dit('Compte tout ce qu\'il y a de cet article dans le SS3 Central.'); await dit('GMT_VINYLE_LARGE_NOIR'); assert.equal(await val(), 0);
  await p.waitForTimeout(900); assert.equal(await val(), 0, 'le scan qui trouve l\'article n\'ajoute rien'); await dit('Rien n\'est encore compté');
  await image([]); await p.waitForTimeout(2100); await image(['Carton de 200 F']); await dit('1 carton de 10 = 10 unités'); assert.equal(await val(), 10); await image([]);
  // Un seul article : ni « Suivant », ni « Enlever », ni liste, ni « Terminer la zone ».
  for (const id of ['#lsuiv', '#lote', '#llis', '#lfin']) assert.equal(await p.locator(id).count(), 0, id);
  assert.equal(await p.innerText('#lval'), 'Valider mon comptage');
  await p.click('[data-pm="10"]'); await p.click('[data-pm="5"]'); await p.click('[data-pm="-1"]'); await p.click('[data-pm="-1"]'); assert.equal(await val(), 140); await dit('14 cartons de 10 = 140 unités');
  await p.click('#lnote'); await p.fill('#lnt', '1 carton ouvert'); await p.click('#lnok'); await dit('Note : 1 carton ouvert'); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(500); await shot('c03-comptage');
  await scan('6191111111111'); await dit('Ce n\'est pas cet article'); assert.equal(await val(), 140);
  // Le message d'erreur ne reste pas : il part dès que l'employé change la quantité.
  await p.click('[data-pm="1"]'); assert.equal(await val(), 150); assert.ok(!(await texte()).includes('Ce n\'est pas cet article'), 'message effacé'); await p.click('[data-pm="-1"]'); assert.equal(await val(), 140);
  // Retour : rien n'est perdu si on reste.
  await p.click('#ret'); await dit('Quitter ce comptage ?'); await clic('Rester'); assert.equal(await val(), 140);
  // Premier comptage différent d'Odoo : deuxième comptage demandé, sans rien dire du stock.
  // Pas de réseau, puis une réponse perdue en route (le relais a bien reçu l'envoi) : on réessaie, et ce n'est toujours que le premier comptage.
  coupe = true; await p.click('#lval'); await dit('Pas encore enregistré'); await dit('Pas de réseau'); await clic('OK'); assert.equal(await val(), 140); coupe = false;
  perdue = true; await p.click('#lval'); await dit('Pas encore enregistré'); await clic('OK'); assert.equal(g.lire_('ComptagesCibles').length, 1);
  await p.click('#lval'); await dit('Compte une deuxième fois'); await dit('Recompte cet article depuis zéro, dans tout le SS3 Central.'); assert.ok(!(await texte()).includes('150'), 'stock jamais montré'); await shot('c04-deuxieme-comptage');
  assert.deepEqual(recus.filter(([a]) => a === 'cc_compter').map(([, t]) => JSON.parse(t)), [{ ok: true, recompter: true }]);
  await clic('OK'); await dit('Deuxième comptage'); await dit('Repars de zéro'); assert.equal(await val(), 0); assert.equal(g.mails.length, 0);
  // Réponse du deuxième comptage perdue en route : le même envoi repart, un seul mail, la même réponse.
  await taper(140); perdue = true; await p.click('#lval'); await dit('Pas encore enregistré'); await clic('OK'); assert.equal(await val(), 140); assert.equal(g.mails.length, 1);
  await p.click('#lval'); await dit('Écart confirmé'); await dit('Tes deux comptages : 140 puis 140 unités.'); await dit('Mode essai : rien n\'est parti dans Odoo.'); await dit('Un mail d\'alerte est parti.');
  assert.ok(!(await texte()).includes('150'), 'stock jamais montré'); await shot('c05-ecart-confirme');
  assert.deepEqual(envois.map((q) => [q.q, q.cle === envois[0].cle, q.cle === envois[2].cle]), [[140, true, false], [140, true, false], [140, false, true], [140, false, true]], 'une clé par comptage, la même quand on réessaie');
  assert.ok(envois[0].cle && envois[2].cle); assert.equal(g.lire_('ComptagesCibles').length, 1);
  assert.equal(g.mails.length, 1); assert.equal(g.mails[0].subject, '[ESSAI] Comptage ciblé – ÉCART confirmé : GMT_VINYLE_LARGE_NOIR, 10 unités en moins au SS3 Central'); assert.match(g.mails[0].htmlBody, /1 carton ouvert/);
  // Un autre article, trouvé par la recherche : comptage égal au stock.
  await p.click('#ccautre'); await dit('Scanne le code de l\'article demandé'); await chercher('gant vinyle', 105); assert.equal(await val(), 0); assert.equal(await p.locator('.lcarte .mut:has-text("Note")').count(), 0, 'la note d\'avant n\'est pas reprise');
  await taper(150); await dit('15 cartons de 10 = 150 unités'); await p.click('#lval'); await dit('Stock confirmé'); await dit('Ton comptage : 150 unités.'); await dit('C\'est le chiffre d\'Odoo.'); await dit('Un mail de confirmation est parti.'); await shot('c06-stock-confirme');
  assert.equal(g.mails.length, 2); assert.match(g.mails[1].subject, /stock confirmé : GMT_VINYLE_LARGE_NOIR, 150 unités au SS3 Central/);
  // Retour au menu, puis 0 à confirmer pour un article absent.
  await p.click('#ccmenu'); await p.waitForSelector('#cib'); await p.waitForSelector('#bl');
  await p.click('#cib'); await chercher('article b', 101); await p.click('#lval'); await dit('Confirmer 0 ?'); await clic('Continuer'); assert.equal(await p.locator('#lqte').count(), 1);
  await p.click('#lval'); await clic('Confirmer 0'); await dit('Stock confirmé'); await dit('Ton comptage : 0 unité.');
  // Le mail ne part pas : l'employé le sait et prévient la direction.
  const envoyer = g.MailApp.sendEmail; g.MailApp.sendEmail = () => { throw new Error('quota dépassé'); };
  await p.click('#ccautre'); await chercher('gant vinyle', 105); await taper(150); await p.click('#lval'); await dit('Stock confirmé'); await dit('Le mail n\'est pas parti'); assert.ok(!(await texte()).includes('Un mail de confirmation est parti')); await shot('c07-mail-pas-parti');
  g.MailApp.sendEmail = envoyer;
  // Quitter un comptage, puis l'écran de scan : retour au menu du dépôt.
  await p.click('#ccautre'); await chercher('gant vinyle', 105); await p.click('#ret'); await clic('Quitter'); await dit('Scanne le code de l\'article demandé'); await p.click('#ret'); await p.waitForSelector('#cib');
  assert.equal(o.ecritures.length, 0, 'ESSAI : rien écrit dans Odoo');
  // Mode RÉEL (réglé par la direction) : la quantité part dans « Compté » d'Odoo.
  g.setReglage_('cc_mode', 'reel'); await p.reload(); await p.waitForSelector('#cib'); await p.click('#cib'); await dit('Scanne le code'); assert.match(await p.innerText('.top'), /Comptage ciblé\s+SS3 Central · un seul article/);
  await scan('Carton de 200 F'); await p.waitForSelector('#lqte'); assert.equal(await val(), 0); await taper(150); await p.click('#lval'); await dit('Stock confirmé'); await dit('La quantité est envoyée dans Odoo.'); await shot('c08-reel');
  assert.equal(o.comptes[904].inventory_quantity, 150);
  g.setReglage_('cc_mode', 'essai');
  // Relais pas encore à jour (il ne parle pas du comptage ciblé) : pas de bouton, le reste du menu marche.
  sansCible = true; await p.reload(); await p.waitForSelector('#bl'); assert.equal(await p.locator('#cib').count(), 0); sansCible = false;
  // Rien du comptage ciblé ne se mélange à une zone gardée sur le téléphone, et aucune réponse ne donne le stock.
  assert.deepEqual(Object.keys(await p.evaluate(() => ({ ...localStorage }))).filter((k) => k.startsWith('ss3_c') || k === 'ss3_der' || k === 'lac_c'), []);
  assert.deepEqual(recus.filter(([a, t]) => a === 'cc_compter' && /odoo_q|quantity|reserve|ecart|valeur/.test(t)), [], 'aucune réponse ne contient le stock');

  /* ---------- Magasin Lac : choix de l'emplacement ---------- */
  const ctxLac = await contexte(); p = await ouvrir(ctxLac);
  await p.goto('https://app.test/#tel=' + g.cleTel_()); await p.click('[data-v="M2"]'); for (const k of '33333333') await p.click(`[data-k="${k}"]`); await dit('Bonjour Houda');
  await p.waitForSelector('#lcib'); assert.ok(await p.evaluate(() => (!document.getElementById('linv') || document.getElementById('linv').compareDocumentPosition(document.getElementById('lcib')) & 4) && document.getElementById('lcib').compareDocumentPosition(document.getElementById('lver')) & 4), 'entre Inventaire (fin décembre seulement) et Vérificateur');
  await shot('c10-menu-lac');
  await p.click('#lcib'); await dit('Choisis l\'emplacement'); assert.equal(await p.locator('[data-l]').count(), 2); await shot('c11-lieux');
  await p.click('[data-l="31"]'); await dit('Scanne le code'); assert.match(await p.innerText('.top'), /MODE ESSAI · INSSPA/); await p.click('#ret'); await dit('Choisis l\'emplacement');
  await p.click('[data-l="21"]'); await dit('Scanne le code'); await scan('Carton de 200 F'); await dit('Compte tout ce qu\'il y a de cet article dans le magasin Lac, sauf INSSPA.'); assert.equal(await val(), 0);
  assert.equal(await p.locator('[data-pm="100"]').count(), 1, 'au Lac, des unités'); await p.click('[data-pm="25"]'); await p.click('[data-pm="10"]'); await p.click('[data-pm="1"]'); assert.equal(await val(), 36); await p.waitForTimeout(500); await shot('c12-comptage-lac');
  await p.click('#lval'); await dit('Stock confirmé'); await dit('Ton comptage : 36 unités.');
  // Premier comptage faux, deuxième juste (chiffre tapé, puis « Valider » sans fermer le clavier) : confirmé, et l'écran le dit.
  await p.click('#ccautre'); await scan('Carton de 200 F'); await p.waitForSelector('#lqte'); await taper(30); await p.click('#lval'); await dit('dans tout le magasin Lac, sauf INSSPA.'); await clic('OK');
  await dit('Deuxième comptage'); await p.fill('#lqte', '36'); await p.click('#lval'); await dit('Stock confirmé'); await dit('Tes deux comptages : 30 puis 36 unités.'); await dit('Le deuxième est le chiffre d\'Odoo.'); await shot('c13-confirme-au-deuxieme');
  const m = g.mails[g.mails.length - 1]; assert.equal(m.to, 'contact@ejem.tn, emballages@ejem.tn'); assert.match(m.subject, /36 unités au magasin Lac/);
  // Le stock à part : INSSPA a son propre chiffre.
  await p.click('#ccautre'); await dit('Scanne le code'); await p.click('#ret'); await dit('Choisis l\'emplacement'); await p.click('[data-l="31"]'); await chercher('gant vinyle', 105); await dit('dans le stock INSSPA.'); await taper(12); await p.click('#lval'); await dit('Stock confirmé');
  assert.match(g.mails[g.mails.length - 1].subject, /12 unités à INSSPA/);
  await p.click('#ccmenu'); await dit('Bonjour Houda'); await p.waitForSelector('#lcib');
  assert.equal(await p.evaluate(() => localStorage.getItem('lac_c')), null);

  /* ---------- Page admin : les derniers comptages et le réglage ESSAI / RÉEL ---------- */
  const lignesAvant = g.lire_('ComptagesCibles').length;
  // Un premier comptage en écart laissé sans deuxième comptage : la direction doit le voir.
  const houda = await p.evaluate(() => localStorage.getItem('jeton'));
  assert.deepEqual(g.appel({ action: 'cc_compter', jeton: houda, loc: 21, pid: 105, q: 20, cle: 'abandon1' }), { ok: true, recompter: true });
  assert.equal(g.lire_('ComptagesCibles').length, lignesAvant + 1);
  p = await ouvrir(ctxLac); await p.setViewportSize({ width: 1280, height: 900 }); await p.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  await p.waitForSelector('#pin-in2', { state: 'visible' }); await p.fill('#pin-in', '4821'); await p.fill('#pin-in2', '4821'); await p.click('#pin-ok'); await p.waitForSelector('#pin', { state: 'hidden' });
  assert.ok(await p.evaluate(() => { const o = [...document.querySelectorAll('nav button')].map((x) => x.dataset.o); return o.indexOf('cc') === o.indexOf('ss3') + 1; }), 'onglet juste après SS3');
  await p.click('[data-o="cc"]'); await dit('Derniers comptages'); assert.equal(await p.innerText('nav button.on'), 'Comptage ciblé');
  assert.equal(await p.innerText('#cc-page .pill >> nth=0'), 'Comptage ciblé en ESSAI : rien n\'est envoyé dans Odoo');
  const lignes = (await p.locator('#cc-page tbody tr').allInnerTexts()).map((t) => t.replace(/[\u202f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim());
  assert.equal(lignes.length, lignesAvant + 1);
  // Le plus récent en haut : le premier comptage laissé sans suite, sans chiffre d'Odoo ni écart.
  assert.match(lignes[0], /Magasin Lac GMT_VINYLE_LARGE_NOIR .* Houda .* 20 – – Deuxième comptage pas fait/);
  assert.match(lignes[1], /INSSPA GMT_VINYLE_LARGE_NOIR .* 12 12 0 Stock confirmé Essai/);
  assert.match(lignes[2], /Magasin Lac .* 30 puis 36 36 0 Stock confirmé Essai/);
  // L'écart confirmé du dépôt : les deux comptages, le chiffre d'Odoo, l'écart en unités et en dinars, la note.
  const ecart = lignes.find((t) => /Écart confirmé/.test(t)); assert.match(ecart, /SS3 Central GMT_VINYLE_LARGE_NOIR .* Riadh Sassi 140 puis 140 150 −10 −50,000 TND Écart confirmé Note : 1 carton ouvert Essai$/);
  assert.equal(lignes.filter((t) => /Écart confirmé/.test(t)).length, 1);
  assert.equal(lignes.filter((t) => /Stock confirmé Quantité envoyée/.test(t)).length, 1, 'le comptage fait en RÉEL');
  assert.equal(lignes.filter((t) => /mail non envoyé : quota dépassé/.test(t)).length, 1, 'le mail qui n\'est pas parti');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'la page admin ne dépasse pas en largeur');
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('#cc-page .pill')].every((x) => x.getClientRects().length === 1)), 'aucune pastille coupée sur deux lignes');
  await dit('ESSAI : les mails sont marqués [ESSAI] et rien ne va dans Odoo.'); await p.screenshot({ path: `${out}/c20-admin-essai.png`, fullPage: true });
  // Passage en RÉEL : une question d'abord. « Annuler » ne change rien.
  refuser = true; await clic('Passer le comptage ciblé en RÉEL'); await p.waitForTimeout(300); refuser = false;
  assert.deepEqual(questions, ['Passer le comptage ciblé en RÉEL ? Chaque comptage ciblé remplira la quantité comptée dans Odoo. Tu restes seul à cliquer « Appliquer ».']);
  assert.equal(g.reglage_('cc_mode', 'essai'), 'essai'); assert.match(await p.innerText('#cc-page .pill >> nth=0'), /en ESSAI/);
  await clic('Passer le comptage ciblé en RÉEL'); await dit('Comptage ciblé en RÉEL'); assert.equal(g.reglage_('cc_mode', 'essai'), 'reel'); assert.equal(questions.length, 2);
  await dit('RÉEL : chaque comptage ciblé remplit la quantité comptée dans Odoo'); await p.screenshot({ path: `${out}/c21-admin-reel.png`, fullPage: true });
  // Retour en ESSAI : sans question, et la page le dit.
  await clic('Repasser le comptage ciblé en ESSAI'); await dit('Comptage ciblé en ESSAI : rien n\'est envoyé dans Odoo'); assert.equal(g.reglage_('cc_mode', 'essai'), 'essai'); assert.equal(questions.length, 2);
  // Le bouton « Actualiser » relit le relais.
  assert.equal(g.appel({ action: 'cc_compter', jeton: houda, loc: 21, pid: 105, q: 36, cle: 'suite1' }).conforme, true);
  await clic('Actualiser'); await p.waitForFunction(() => /20 puis 36/.test(document.querySelector('#cc-page tbody tr').innerText.replace(/[\u202f\u00a0]/g, ' ')));
  assert.equal(await p.locator('#cc-page tbody tr').count(), lignesAvant + 1);

  assert.deepEqual(erreurs, []);
  console.log('Comptage ciblé : tout est bon'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
