// SS3 dans Chromium (relais simulé, mode essai) : cartons de 250 et de 1000, sac, palette, recherche, zone par zone, nouveau produit, changement de zone, introuvable, fin du SS3, hors réseau, second comptage, admin.
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const g = google(); g.installer(); g.setReglage_('mode', 'reel');     // dépôt en réel, SS3 en essai
  const o = g.odoo, P = o.produits;
  Object.assign(P[104], { default_code: 'GOBLET_33_CL_JUS', name: 'Gobelet en carton pour jus 330 ml — 50 unités × 20 sacs · 1 000 / carton' });
  Object.assign(P[105], { default_code: 'SAC_A_POIGNEE_26_16_25_BRUN', name: 'Sac fond carré SOS à poignée kraft brun 26*16*25 cm — 250 / carton', x_studio_pcb: 200 });
  Object.assign(P[103], { default_code: 'CAISSE_6425_BLEU', name: 'Caisse de rangement bleue' }); Object.assign(P[102], { default_code: 'BOITE_GATEAU_25', name: 'Boîte à gâteau 25 cm' });
  o.uoms[49] = [250, 'carton 250']; o.codes.find((x) => x.id === 6).uom_id = [49, 'carton 250']; o.uoms[71] = [200, 'carton 200']; o.uoms[72] = [300, 'carton 300'];
  o.codes.push({ id: 91, barcode: 'G200', product_id: [102, 'C'], uom_id: [71, 'carton 200'] }, { id: 92, barcode: 'G300', product_id: [102, 'C'], uom_id: [72, 'carton 300'] });
  o.quants.push({ id: 905, product_id: [103, 'D'], location_id: [19, 'SS3'], quantity: 777 });
  g.setReglage_('zones', JSON.stringify({ SS3: ['A', 'B'] })); const place = (p, z) => g.ajouter_('ZonesArticles', { cle: '19:' + p, emplacement_id: 19, pid: p, zone: z, date: 'x' });
  place(103, 'A'); place(104, 'A'); place(105, 'B'); o.sortiesLac = { 104: 30 };
  // 101 : nouveau produit, sans code-barres ; 102 : compté nulle part.
  Object.assign(P[101], { default_code: 'DPL04_H75', name: 'Boîte ronde 172 mm' }); o.codes.splice(0, o.codes.length, ...o.codes.filter((x) => x.product_id[0] !== 101)); P[101].barcode = false;
  o.quants.push({ id: 906, product_id: [101, 'B'], location_id: [19, 'SS3'], quantity: 888 }); o.arrivees = [{ product_id: [101, 'B'], 'date:min': '2026-12-15 08:00:00' }];
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
  const erreurs = [], recus = []; let coupe = false;
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'script.google.com') { if (coupe) return r.abort(); const q = JSON.parse(r.request().postData()), t = JSON.stringify(g.appel(q)); if (q.action !== 'admin') recus.push([q.action, t]); return r.fulfill({ body: t, contentType: 'application/json' }); }
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    r.abort();
  });
  const page = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { if (!/RÉEL/.test(d.message())) erreurs.push('dialog ' + d.message()); d.accept(); }); return p; };
  const p = await page();
  const shot = async (n) => { await p.evaluate(() => document.querySelectorAll('.flash,.fete').forEach((x) => x.remove())); await p.screenshot({ path: `${out}/${n}.png` });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' dépasse en largeur'); };
  const scan = async (c) => { await p.evaluate(() => document.activeElement.blur()); await p.keyboard.type(c, { delay: 2 }); await p.keyboard.press('Enter'); };
  const val = async () => Number((await p.inputValue('#lqte')).replace(/[^\d,]/g, '').replace(',', '.')), dit = (s) => p.waitForFunction((x) => document.body.innerText.replace(/[\u202f\u00a0]/g, ' ').includes(x), s);
  const clic = (t) => p.click(`button:has-text("${t}"):visible`);

  const entrer = async (q, pin) => { await q.goto('https://app.test/'); await entrerTel(q, g, pin); await q.click('#inv'); await q.click('[data-z="19"]'); await q.waitForSelector('#maj'); };
  const valider = () => p.click('#lsuiv');
  await entrer(p, '11111111'); await dit('0 zone sur 2'); await dit('Produits sans zone'); await shot('s01-zones');
  await p.click('#lneuf'); await dit('Arrivé le 15/12'); await dit('DPL04_H75'); await shot('s09-sans-zone'); await p.click('#ret');
  await p.click('[data-i="0"]'); await dit('0 sur 2'); await dit('Sort souvent'); await dit('Code à faire (1)'); await shot('s02-liste');
  assert.match(await p.locator('.lres').first().innerText(), /GOBLET/, 'ce qui sort souvent d\'abord');
  // Carton de 1000, palette refusée, cases liées, annuler.
  await p.click('#lscan'); await scan('6191111111111'); await scan('6191111111111'); assert.equal(await val(), 2000); await dit('Code disponible'); await p.waitForTimeout(400); await shot('s03-article');
  await p.click('[data-pm="5"]'); assert.equal(await val(), 7000); await dit('7 cartons de 1 000 = 7 000 unités'); await scan('Palette de 20 cartons E'); await dit('Étiquette de palette'); assert.equal(await val(), 7000);
  await p.fill('#lqte', '7030'); await p.press('#lqte', 'Enter'); assert.equal(await p.inputValue('#lqct'), '7'); await p.fill('#lqct', '4'); await p.press('#lqct', 'Enter'); assert.equal(await val(), 4030); await p.click('#lann'); await p.click('#lann'); assert.equal(await val(), 7000);
  // Cinq fois trop : question sans chiffre d'Odoo.
  await p.fill('#lqct', '1000'); await p.press('#lqct', 'Enter'); await valider(); await dit('Cartons ou pièces ?'); await shot('s05-pieces'); await clic('Corriger'); await p.fill('#lqct', '4'); await p.press('#lqct', 'Enter'); await valider();
  // Produit d'une autre zone, pas encore comptée : il prend cette zone. Nouveau produit : refusé, puis accepté.
  await scan('Carton de 200 F'); await dit('Changement de zone'); await dit('Non, je le remets en zone B'); await shot('s12-changement'); await clic('Oui, sa place est en zone A'); await dit('1 carton de 250'); await p.click('[data-pm="5"]'); await p.click('[data-pm="1"]'); await p.click('[data-pm="1"]'); assert.equal(await val(), 2000); await valider();
  await p.click('#lcher'); await p.fill('#lq', 'dpl04'); await p.click('#lres [data-p="101"]'); await dit('Nouveau produit'); await shot('s10-nouveau'); await clic('Non, il est mal rangé'); await dit('Range-le à sa place'); await clic('OK');
  await p.click('#lres [data-p="101"]'); await clic('Oui, sa place est en zone A'); await dit('Appelle Asma'); await p.click('[data-pm="100"]'); await shot('s04-sans-code'); await valider();
  // Hors réseau : tout reste sur le téléphone.
  coupe = true; await p.click('#lcher'); await p.fill('#lq', 'gateau'); await p.click('#lres [data-p="102"]'); await clic('Oui, sa place est en zone A'); await dit('Quel carton'); await p.click('[data-tc="300"]'); await p.click('[data-pm="1"]'); assert.equal(await val(), 300); await scan('G200'); assert.equal(await val(), 500);
  await p.reload(); await p.click('#rehl'); await p.waitForSelector('#lscan'); await dit('4 comptés'); coupe = false;
  await p.click('[data-o="1"]'); await p.click('[data-p="102"]'); await p.click('#lote'); await p.click('#llis'); await dit('3 sur 4'); await shot('s02b-comptes');
  // Finir : l'article manquant d'abord.
  await p.click('#lfin'); await dit('1 article n\'est pas encore compté'); await dit('CAISSE_6425_BLEU'); assert.ok(await p.isDisabled('#lok')); await shot('s06-finir'); await p.click('[data-i="103"]'); await p.click('#lok');
  await dit('premier comptage fini'); await dit('2 articles à recompter'); await p.waitForTimeout(300); await shot('s08b-premier-fini');
  await p.click('#lsuite'); await dit('Une autre personne doit faire'); assert.ok(await p.isDisabled('[data-i="0"]')); await shot('s01b-zones');
  // Une autre personne recompte.
  await p.evaluate(() => localStorage.clear()); await entrer(p, '22222222'); await dit('À recompter'); await p.click('[data-i="0"]'); await dit('Deuxième comptage'); await dit('Riadh a fait le premier comptage'); await shot('s07-deuxieme');
  const txt = (await p.innerText('#app')).replace(/[\u202f\u00a0\s]/g, ''); assert.ok(!/777|888|5000/.test(txt), 'stock Odoo jamais montré');
  await p.click('#lenv'); await dit('Compte-le dans toute la zone A'); await p.click('[data-pm="100"]'); await p.click('#lval'); await dit('Continuer (1)'); await p.click('[data-p="104"]'); await scan('Carton de 200 F'); await dit('Ce n\'est pas cet article'); await scan('6191111111111'); await p.click('[data-pm="1"]'); await p.click('[data-pm="1"]'); await p.click('[data-pm="1"]'); await p.click('#lval');
  await dit('Tout est recompté'); await p.click('#lenv'); await dit('Zone A terminée'); await dit('Articles sans code-barres'); await p.waitForTimeout(3000); await shot('s08-terminee');
  // Zone B : un produit de la zone A déjà comptée, remis à sa place : à chercher à la fin.
  await p.click('#lsuite'); await p.click('[data-i="1"]'); await p.waitForSelector('#lcher'); await scan('6191111111111'); await dit('Non, je le remets en zone A'); await clic('Non, je le remets'); await dit('à compter à la fin du SS3'); await clic('OK');
  await p.click('#lfin'); await p.click('#lok'); await clic('Oui, zone vide'); await dit('Zone B terminée'); await p.waitForTimeout(3000); await p.click('#lsuite');
  await dit('2 produits n\'ont été comptés dans aucune zone'); assert.ok(await p.isDisabled('#lok')); await shot('s11-fin-bloquee');
  await p.click('[data-i="103"]'); await p.click('.modal [data-r="1"]'); await dit('1 produit n\'a été compté');
  await p.click('[data-t="104"]'); await p.click('[data-zt="A"]'); await dit('Compte tout ce qu\'il y a'); await p.click('[data-pm="5"]'); await p.click('#lval'); await dit('Stock confirmé'); await p.click('#ccautre');
  await dit('Tous les produits ont été cherchés'); await p.click('#lok'); await dit('SS3 terminé'); await p.waitForTimeout(6000); await shot('s13-ss3-fini');
  console.log('mails :', g.mails.map((m) => m.subject)); require('fs').writeFileSync(out + '/mail-zone.html', '<meta charset=utf-8>' + g.mails.find((m) => /zone A/.test(m.subject)).htmlBody);
  assert.equal(o.ecritures.length, 0, 'rien écrit dans Odoo');
  assert.deepEqual(Object.keys(await p.evaluate(() => ({ ...localStorage }))).filter((k) => k.startsWith('ss3_c') || k === 'ss3_der'), []);
  const fuite = recus.filter(([a, t]) => /^ss3_/.test(a) && /777|888|quantity|"ecarts"|"attendu"|odooU/.test(t)); assert.deepEqual(fuite, [], 'aucune réponse ne contient le stock');
  const r = JSON.parse(g.lire_('Inventaires')[0].recap); console.log('récap bureau :', r.ecarts.map((x) => [x.ref, x.odooU, x.compteU]), 'pas trouvés :', r.manquants.map((x) => x.ref));
  // Admin
  const a = await page(); await a.setViewportSize({ width: 1280, height: 900 }); await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  await a.waitForSelector('#pin-in2', { state: 'visible' }); await a.fill('#pin-in', '4821'); await a.fill('#pin-in2', '4821'); await a.click('#pin-ok'); await a.waitForSelector('#t-inv tr.cl'); await a.locator('#t-inv tr.cl', { hasText: /2026|2027/ }).last().click(); await a.waitForSelector('#detail table');
  await a.click('[data-o="ss3"]'); await a.waitForSelector('text=PCB 200'); await a.screenshot({ path: out + '/s20-admin.png', fullPage: true });
  assert.deepEqual(erreurs, []); console.log('SS3 : tout est bon'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
