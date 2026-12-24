// Pointage BL « scan + nombre total » dans Chromium, relais simulé : total, partiel, refus, à la main, annuler, BL bloqué, BL corrigé dans Odoo, fin à 100 %.
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  g.odoo.moves.find((m) => m.id === 1).quantity = 48000;   // REF-E : 48 cartons de 1 000 ; REF-F : 2 cartons de 200
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 });
  const erreurs = [], dialogues = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { dialogues.push(d.message()); d.accept(); });
  let avant = null;
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') { const q = JSON.parse(r.request().postData()); if (avant) avant(q); return r.fulfill({ body: JSON.stringify(g.appel(q)), contentType: 'application/json' }); }
    if (u.hostname === 'app.test') return u.pathname === '/config.js' ? r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' }) : r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
    r.abort();
  });
  await p.addInitScript(() => { window.BarcodeDetector = class { static async getSupportedFormats() { return ['code_128', 'qr_code']; } async detect() { const c = window.papier; if (!c) return []; window.papier = ''; window.papierLu = true; return [{ rawValue: c }]; } }; });
  const viser = async (c) => { await p.evaluate((x) => { window.papierLu = false; window.papier = x; }, c); await p.waitForFunction(() => window.papierLu); await p.waitForTimeout(1300); };
  const scan = async (c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1100); };
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
  const msg = () => p.textContent('#msg'), ligne = (i) => p.textContent(`#lbl .ligne >> nth=${i}`), E = '6191111111111', F = 'Carton de 200 F';
  const ouvrir = async () => { await p.waitForSelector('#ch'); await p.fill('#ch', '4305'); await p.click('#go'); await p.click('[data-bl="500"]'); await p.waitForSelector('#lbl .ligne'); };
  await p.goto('https://app.test/'); for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.click('#bl'); await ouvrir();

  await scan(E); assert.equal(await p.inputValue('#nbt'), '', 'case vide'); assert.match(await p.textContent('#fnb'), /Nombre total de cartons chargés/); await shot('q1-scan');
  assert.equal(await p.evaluate(() => document.activeElement.id), '', 'pas de clavier ouvert tout seul');
  await p.click('.saisie .btn'); assert.match(await p.textContent('#fnb'), /Tape le nombre de cartons/);
  await p.fill('#nbt', '60'); await p.keyboard.press('Enter'); assert.match(await p.textContent('#fnb'), /Refusé : ce nombre dépasse le BL/); assert.match(await ligne(0), /1 carton \/ 48/); await shot('q2-refus');
  await p.fill('#nbt', '4'); await viser(E); assert.match(await ligne(0), /1 carton \/ 48/, 'caméra ignorée pendant la frappe'); assert.equal(await p.inputValue('#nbt'), '4');
  assert.ok(await p.isVisible('.pause')); await shot('q3-frappe');
  await p.fill('#nbt', '40'); assert.match(await p.textContent('#eqt'), /40 cartons de 1.000 = 40.000 unités/);
  await p.keyboard.press('Enter'); assert.match(await msg(), /Partiel.*40 cartons sur 48.*manque 8/); assert.match(await ligne(0), /scan \+ quantité : 40 cartons/); await shot('q4-partiel');
  assert.equal(await p.locator('#nbt').count(), 0, 'nouveau nombre : nouveau scan');

  await p.click('#fin'); assert.match(await p.textContent('.boite'), /BL bloqué.*REF-E.*manque 8 cartons.*REF-F.*manque 2 cartons/s); assert.equal(await p.locator('.boite .btn').count(), 1); await shot('q5-bloque');
  await p.waitForTimeout(300); assert.equal(g.lire_('BlocagesBL').length, 1); assert.equal(g.lire_('Controles').length, 0);
  await p.click('.boite .btn');

  await scan(E); await p.fill('#nbt', '44'); await p.keyboard.press('Enter'); assert.match(await ligne(0), /44 cartons \/ 48/, 'le total remplace');
  await p.click('#annuler'); assert.match(await ligne(0), /40 cartons \/ 48/, 'annuler retire le nombre et son scan');
  await scan(E); await p.fill('#nbt', '48'); await p.evaluate(() => document.activeElement.blur()); await scan(F);   // sans OK : validé au scan suivant
  assert.match(await ligne(0), /48 cartons \/ 48.*✓/s); assert.match(await ligne(1), /1 carton \/ 2/);
  await scan(E); assert.match(await msg(), /EN TROP, pas compté/); assert.match(await ligne(0), /48 cartons \/ 48/);

  await p.click('[data-man]'); assert.equal(await p.inputValue('#qm'), ''); await shot('q6-main'); await p.fill('#qm', '5'); await p.keyboard.press('Enter'); assert.match(await p.textContent('#errq'), /Refusé/);
  await p.fill('#qm', '1'); await p.keyboard.press('Enter'); assert.match(await msg(), /Ligne complète/); assert.match(await ligne(1), /1 carton sans scan/); await shot('q7-complet');

  // Le bureau baisse la quantité dans Odoo pendant le pointage : la fin est refusée, les lignes sont relues, l’article est à recompter.
  g.odoo.moves.find((m) => m.id === 1).quantity = 45000;
  await p.click('#fin'); await p.click('.modal [data-r="1"]'); await p.waitForFunction(() => /a changé dans Odoo/.test(document.getElementById('msg')?.textContent || ''));
  assert.match(dialogues.join(), /BL incomplet/); assert.match(await msg(), /Recompte : REF-E/); assert.match(await ligne(0), /0 carton \/ 45/); assert.match(await ligne(1), /2 cartons \/ 2/);
  await scan(E); await p.fill('#nbt', '45'); await p.click('.saisie .btn'); assert.match(await msg(), /Ligne complète/);
  await p.click('#ret'); await ouvrir(); assert.match(await msg(), /Pointage repris/); assert.match(await ligne(0), /45 cartons \/ 45/);
  await p.click('#fin'); await shot('q8-fin'); await p.click('.modal [data-r="1"]'); await p.waitForSelector('.ok-rond'); await p.waitForTimeout(2800); assert.match(await p.textContent('body'), /CONFORME.*100 %/s); await shot('q9-conforme');
  const c = g.lire_('Controles'); assert.equal(c.length, 1);
  assert.deepEqual(JSON.parse(c[0].lignes).map((l) => [l.ref, l.pointeU, l.tapU, l.manU]), [['REF-E', 45000, 45000, 0], ['REF-F', 400, 0, 200]]);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360)); assert.deepEqual(erreurs, []); assert.equal(dialogues.length, 1);

  // Quantité hors carton entier : le nombre se tape en unités.
  g.odoo.moves.find((m) => m.id === 1).quantity = 1500;
  await p.click('#autre'); await p.waitForSelector('#ch'); await p.fill('#ch', '4305'); await p.click('#go'); await p.click('[data-bl="500"]'); await p.click('.modal [data-r="1"]'); await p.waitForSelector('#lbl .ligne');
  await scan(E); assert.match(await p.textContent('#fnb'), /Nombre total d’unités chargées/); await p.fill('#nbt', '1500'); await p.keyboard.press('Enter'); assert.match(await msg(), /Ligne complète/);
  console.log('OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
