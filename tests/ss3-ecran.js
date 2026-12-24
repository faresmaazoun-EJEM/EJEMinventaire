// SS3 dans Chromium (relais simulé, mode essai) : cartons de 250 et de 1000, sac, palette, recherche, Suivant, hors réseau, second comptage, admin.
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer(); g.setReglage_('mode', 'reel');     // dépôt en réel, SS3 en essai
  const o = g.odoo, P = o.produits;
  Object.assign(P[104], { default_code: 'GOBLET_33_CL_JUS', name: 'Gobelet en carton pour jus 330 ml — 50 unités × 20 sacs · 1 000 / carton' });
  Object.assign(P[105], { default_code: 'SAC_A_POIGNEE_26_16_25_BRUN', name: 'Sac fond carré SOS à poignée kraft brun 26*16*25 cm — 250 / carton', x_studio_pcb: 200 });
  Object.assign(P[103], { default_code: 'CAISSE_6425_BLEU', name: 'Caisse de rangement bleue' }); Object.assign(P[102], { default_code: 'BOITE_GATEAU_25', name: 'Boîte à gâteau 25 cm' });
  o.uoms[49] = [250, 'carton 250']; o.codes.find((x) => x.id === 6).uom_id = [49, 'carton 250']; o.uoms[71] = [200, 'carton 200']; o.uoms[72] = [300, 'carton 300'];
  o.codes.push({ id: 91, barcode: 'G200', product_id: [102, 'C'], uom_id: [71, 'carton 200'] }, { id: 92, barcode: 'G300', product_id: [102, 'C'], uom_id: [72, 'carton 300'] });
  o.quants.push({ id: 905, product_id: [103, 'D'], location_id: [19, 'SS3'], quantity: 777 });
  g.setReglage_('zones', JSON.stringify({ SS3: ['A', 'B'] })); g.ajouter_('ZonesArticles', { cle: '19:103', emplacement_id: 19, pid: 103, zone: 'A', date: 'x' });
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
  const erreurs = [], recus = []; let coupe = false;
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') { if (coupe) return r.abort(); const q = JSON.parse(r.request().postData()), t = JSON.stringify(g.appel(q)); if (q.action !== 'admin') recus.push([q.action, t]); return r.fulfill({ body: t, contentType: 'application/json' }); }
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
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

  await p.goto('https://app.test/'); for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.click('#inv'); await dit('mode essai'); await p.click('[data-z="19"]'); await p.click('[data-n="A"]'); await p.waitForSelector('#lcher'); await dit('MODE ESSAI');
  // Carton de 250 : 10 cartons = 2 500 unités. Sac de 25 en plus, puis cartons entamés tapés.
  await scan('Carton de 200 F'); await dit('1 carton de 250 = 250 unités'); await scan('Carton de 200 F'); assert.equal(await val(), 500);
  await p.click('[data-pm="10"]'); await p.click('[data-pm="-1"]'); await p.click('[data-pm="-1"]'); assert.equal(await val(), 2500); await dit('10 cartons de 250 = 2 500 unités'); await p.waitForTimeout(500); await shot('s01-carton-250');
  await scan('Sac de 25 F'); assert.equal(await val(), 2525); await dit('10 cartons de 250 + 25 = 2 525 unités'); await dit('1 sac, +25');
  await p.click('#lann'); assert.equal(await val(), 2500); await p.fill('#lqte', '30'); await p.press('#lqte', 'Enter'); await dit('Moins d\'un carton'); await p.click('[data-pm="-5"]'); assert.equal(await val(), 30, 'les unités à part restent');
  await p.fill('#lqte', '530'); await p.click('[data-pm="-5"]'); assert.equal(await val(), 30, 'seulement les 2 cartons entiers'); await p.fill('#lqte', '1000'); await p.press('#lqte', 'Enter');
  // Deux cases liées : cartons tapés, unités à part gardées.
  await p.fill('#lqte', '1030'); await p.press('#lqte', 'Enter'); assert.equal(await p.inputValue('#lqct'), '4'); await p.fill('#lqct', '12'); assert.equal(await val(), 3030); await p.press('#lqct', 'Enter'); await dit('12 cartons de 250 + 30 = 3 030 unités'); await dit('Total tapé : 12 cartons'); await shot('s01b-deux-cases');
  await p.fill('#lqct', '3'); await p.click('[data-pm="1"]'); assert.equal(await val(), 1030); await p.click('#lann'); assert.equal(await val(), 780); await p.fill('#lqte', '1000'); await p.press('#lqte', 'Enter');
  // Suivant : la carte se vide, tout est gardé, Annuler y revient. Le scan enchaîne sans Suivant.
  await p.click('#lsuiv'); await dit('l\'article suivant'); assert.equal(await p.locator('#lqte').count(), 0); await shot('s02-suivant'); await p.click('#lann'); assert.equal(await val(), 1000); await p.click('#lsuiv');
  await scan('6191111111111'); await scan('6191111111111'); assert.equal(await val(), 2000); await p.click('[data-pm="5"]'); assert.equal(await val(), 7000); await dit('7 cartons de 1 000 = 7 000 unités'); await p.waitForTimeout(500); await shot('s03-carton-1000');
  await scan('Palette de 20 cartons E'); await dit('Étiquette de palette'); assert.equal(await val(), 7000);
  // Sans réseau : recherche, article sans carton (unités), deux cartons possibles (rien deviné).
  coupe = true; await p.click('#lcher'); await p.fill('#lq', 'caisse bleue'); await p.click('#lres [data-p="103"]'); assert.equal(await p.locator('[data-pm="100"]').count(), 1); assert.equal(await p.locator('#lcart').count(), 0);
  await p.click('#lsuiv'); await dit('Mets la quantité'); await p.click('[data-pm="50"]'); await shot('s04-sans-carton');
  await p.click('#lcher'); await p.fill('#lq', 'gateau'); await p.click('#lres [data-p="102"]'); await dit('Quel carton'); assert.equal(await p.locator('#lcart').count(), 0); await p.click('[data-tc="300"]'); await p.click('[data-pm="1"]'); assert.equal(await val(), 300); await shot('s05-deux-cartons');
  await scan('G200'); assert.equal(await val(), 500); await dit('2 cartons de 200 + 100');
  await p.click('#llis'); await dit('Articles comptés'); await shot('s06-liste'); await p.click('[data-o="102"]'); await clic('Enlever'); await p.click('[data-o="103"]'); await clic('Enlever');
  await p.reload(); await p.click('#rehl'); await p.waitForSelector('#llis'); assert.match(await p.innerText('#llis'), /\(2\)/); coupe = false;
  // Article peut-être oublié, puis fin de zone.
  await p.click('#lfin'); await dit('article oublié'); await shot('s07-oublies'); await p.click('#lok'); await dit('Zone A terminée'); await dit('Le second comptage s\'ouvrira'); await p.waitForTimeout(2700);
  await p.click('#autre'); await p.click('[data-z="19"]'); await p.click('[data-n="B"]'); await p.waitForSelector('#lcher'); await p.click('#lfin'); await p.click('#lok'); await clic('Oui, zone vide'); await p.waitForSelector('#clot'); await p.waitForTimeout(2700); await shot('s08-zones-finies');
  await p.click('#clot'); await dit('Second comptage'); await dit('D\'habitude en zone A'); await shot('s09-second-comptage'); assert.ok(await p.isDisabled('#lenv'));
  const txt = (await p.innerText('#app')).replace(/[\u202f\u00a0\s]/g, ''); assert.ok(!/777|5000|2000/.test(txt), 'stock Odoo jamais montré');
  await p.click('[data-p="104"]'); await dit('Compte-le dans tout le SS3'); assert.equal(await p.locator('#lsuiv').count(), 0); await scan('Carton de 200 F'); await dit('Ce n\'est pas cet article'); await scan('6191111111111'); await p.click('[data-pm="5"]'); await shot('s10-recompter'); await p.click('#lval');
  await p.click('[data-p="105"]'); await p.click('[data-pm="5"]'); await p.click('#lval'); await p.click('[data-p="103"]'); await p.click('#lval'); await clic('Pas trouvé'); await p.waitForSelector('#lenv:not([disabled])'); await p.click('#lenv');
  await dit('Mode essai : rien n\'a été envoyé dans Odoo'); await p.waitForTimeout(2700); await shot('s11-termine'); assert.equal(await p.locator('#pdf').count(), 0);
  assert.equal(o.ecritures.length, 0, 'rien écrit dans Odoo');
  assert.deepEqual(Object.keys(await p.evaluate(() => ({ ...localStorage }))).filter((k) => k.startsWith('ss3_c') || k === 'ss3_der'), []);
  const fuite = recus.filter(([a, t]) => /^(demarrer|cloturer|ss3_)/.test(a) && /777|quantity|"ecarts"|"attendu"|odooU/.test(t)); assert.deepEqual(fuite, [], 'aucune réponse ne contient le stock');
  const r = JSON.parse(g.lire_('Inventaires').pop().recap); console.log('récap bureau :', r.ecarts.map((x) => [x.ref, x.odooU, x.compteU]), 'pas trouvés :', r.manquants.map((x) => x.ref));
  // Admin
  const a = await page(); await a.setViewportSize({ width: 1280, height: 900 }); await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  await a.waitForSelector('#pin-in2', { state: 'visible' }); await a.fill('#pin-in', '4821'); await a.fill('#pin-in2', '4821'); await a.click('#pin-ok'); await a.waitForSelector('#t-inv tr.cl'); await a.locator('#t-inv tr.cl').first().click(); await a.waitForSelector('#detail table');
  await a.click('[data-o="ss3"]'); await a.waitForSelector('text=PCB 200'); await a.screenshot({ path: out + '/s20-admin.png', fullPage: true });
  assert.deepEqual(erreurs, []); console.log('SS3 : tout est bon'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
