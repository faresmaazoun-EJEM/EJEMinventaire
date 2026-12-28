// Scores de janvier 2027 dans Chromium (relais simulé, horloge au samedi 9 janvier 2027) : accueil, détail d'un score, contrôle du samedi, page admin.
// node tests/scores-ecran.js [dossier des captures]
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
(async () => {
  const NOW = '2027-01-09T09:00:00Z', out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const g = google(); g.installer(); g.HACCP_HORLOGE = '2027-01-08T09:00:00Z';
  ['mode', 'ss3_mode', 'cc_mode', 'haccp_mode'].forEach((k) => g.setReglage_(k, 'reel'));
  const o = g.odoo, nom = { 100: ['GMT_VINYLE_L', 'Gant vinyle noir large, boîte de 100'], 101: ['PIZZA_26', 'Boîte pizza 26 x 26'], 102: ['BOL_500_N', 'Bol à soupe 500 ml noir'], 103: ['BOWL_1200', 'Bowl kraft 1200 ml'], 104: ['GOB_350', 'Gobelet transparent 350 ml'], 105: ['FILM_ETIRABLE_23', 'Film étirable 23 microns'] };
  Object.keys(nom).forEach((k) => Object.assign(o.produits[k], { default_code: nom[k][0], name: nom[k][1] }));
  o.quants.push({ id: 920, product_id: [102, 'C'], location_id: [16, 'SS2BIS'], quantity: 3000 }, { id: 921, product_id: [100, 'A'], location_id: [19, 'SS3'], quantity: 700 });
  const pk = (id, name, partner, d, type, plus) => o.pickings.push({ id, name, partner_id: partner, date_done: d, state: 'done', picking_type_id: type, ...plus });
  o.pickings = []; pk(1, 'SH2701-00001', [1, 'CLIENT X'], '2027-01-04 08:00:00', 2); pk(2, 'SH2701-00002', [2, 'CLIENT Y'], '2027-01-05 08:00:00', 2); pk(3, 'SH2701-00003', [2, 'CLIENT Y'], '2027-01-06 08:00:00', 2);
  pk(10, 'RCP2701-1', [40, 'TARPOFLEX'], '2027-01-05 08:00:00', 1); pk(11, 'RCP2701-2', [41, 'EBCI'], '2027-01-08 13:00:00', 1);
  o.tickets = [{ id: 8, ticket_ref: '00051', name: 'Manque 2 cartons', create_date: '2027-01-07 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', x_studio_bl_concerne: [1, 'SH2701-00001'], tags: ['Quantité manquante'] }];
  [1, 3].forEach((b) => g.ajouter_('Controles', { id: 'x' + b, bl_id: b, bl: 'SH2701-0000' + b, nom: 'Riadh', mode: 'reel', debut: '2027-01-04T07:00:00Z', fin: '2027-01-04T07:30:00Z', statut: 'conforme', lignes: JSON.stringify([{ pointeU: 100, manU: 10 }]) }));
  const L = (p, u, x) => ({ pid: p, ref: nom[p][0], nom: nom[p][1], compteU: u, odooU: x });
  g.ajouter_('Inventaires', { id: 'INV1', emplacement: 'SS3', emplacement_id: 19, mode: 'reel', statut: 'termine', debut: '2027-01-06T08:00:00Z', fin: '2027-01-06T12:00:00Z', zones: '["Carton"]', type: 'zone', nom: 'Riadh', comptes: '{}', comptes2: '{}',
    recap: JSON.stringify({ conformes: 40, ecarts: [L(105, 8, 11)], manquants: [L(103, 0, 25)], hors: [], mouvements: [{ pid: 103 }] }) });
  const b = await chromium.launch(), erreurs = [], recus = [];
  const page = async (w, h) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }), p = await ctx.newPage(); await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Carton mal étiqueté') : d.accept()));
    await p.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'relais.test') { const q = JSON.parse(r.request().postData()), t = JSON.stringify(g.appel(q)); if (q.action !== 'admin') recus.push(t); return r.fulfill({ body: t, contentType: 'application/json' }); }
      if (u.hostname === 'app.test') return u.pathname === '/config.js' ? r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' }) : r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
      r.abort();
    });
    p.shot = async (n) => { await p.waitForTimeout(150); await p.screenshot({ path: `${out}/${n}.png`, fullPage: true }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' dépasse en largeur'); };
    p.dit = (s) => p.waitForFunction((x) => document.body.innerText.replace(/[\u202f\u00a0]/g, ' ').includes(x), s);
    return p;
  };
  /* ---------- Téléphone ---------- */
  const p = await page(360, 780); g.HACCP_HORLOGE = NOW;
  await p.goto('https://app.test/'); for (const k of '11111111') await p.click(`[data-k="${k}"]`);
  await p.dit('Contrôle du samedi : 5 articles'); await p.dit('À compter avant ce soir'); await p.dit('Réception : 1 fiche à faire'); await p.dit('Nos progrès'); await p.dit('Premier comptage juste'); await p.shot('s1-accueil');
  await p.click('[data-sc="pointage"]'); await p.dit('Comment il est calculé'); await p.dit('BL clients oubliés : 1'); await p.dit('SH2701-00002'); await p.shot('s2-pointage'); await p.click('#okS');
  await p.click('[data-sc="inventaire"]'); await p.dit('Zones non comptées'); await p.dit('Écarts en attente de la direction : 2'); await p.shot('s3-inventaire'); await p.click('#ret');
  await p.click('.todo.urgent'); await p.dit('L\'appli a choisi 5 articles'); await p.dit('fait perdre 2 points'); assert.equal(await p.locator('[data-s]').count(), 5); await p.shot('s4-samedi');
  // SS1 : l'étiquette de palette ajoute ses unités, et un bouton « palette » existe.
  const arts = () => p.$$eval('.sam', (l) => l.map((x) => x.innerText));
  const i = (await arts()).findIndex((t) => /📍 SS1/.test(t)), s1 = g.samediAccueil_().articles[i], q1 = o.quants.find((x) => x.product_id[0] === s1.pid && x.location_id[0] === 5).quantity;
  const code = o.codes.find((c) => c.product_id[0] === s1.pid && /palette/i.test(c.uom_id[1])).barcode;
  await p.click(`[data-s="${i}"]`); await p.dit('Compte tout ce qu\'il y a de cet article dans le SS1'); assert.equal(await p.inputValue('#lqte'), '0');
  await p.evaluate((t) => [...t, 'Enter'].forEach((key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))), code); await p.dit('Scanné : 1 palette');
  await p.click('[data-pal]'); assert.equal(Number((await p.inputValue('#lqte')).replace(/\D/g, '')), q1, 'deux palettes'); await p.shot('s5-comptage-palette');
  await p.click('#lval'); await p.dit('Stock confirmé'); await p.click('#ccautre'); await p.dit('Encore 4 articles à compter'); assert.match((await arts())[i], /Conforme/);
  // SS3 : deux comptages différents d'Odoo = écart signalé.
  const k = (await arts()).findIndex((t) => /📍 SS3/.test(t));
  await p.click(`[data-s="${k}"]`); for (let n = 0; n < 2; n++) { await p.fill('#lqte', '3'); await p.press('#lqte', 'Enter'); await p.click('#lval'); if (!n) { await p.dit('Compte une deuxième fois'); await p.click('.modal button:has-text("OK")'); await p.dit('Deuxième comptage'); } }
  await p.dit('Écart confirmé'); await p.click('#ccautre'); await p.dit('Écart signalé'); await p.dit('Encore 3 articles à compter'); await p.shot('s6-samedi-en-cours');
  await p.click('#ret'); await p.dit('Contrôle du samedi : 3 articles');
  const j = recus.join('\n'); assert.ok(!/prime/i.test(j), 'jamais la prime au téléphone'); assert.ok(!/"odoo_q"|"ecart":-/.test(j), 'jamais le stock d\'Odoo');
  /* ---------- Page admin ---------- */
  const a = await page(1280, 900);
  await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY); await a.waitForSelector('#pin-in2', { state: 'visible' }); await a.fill('#pin-in', '4821'); await a.fill('#pin-in2', '4821'); await a.click('#pin-ok');
  await a.waitForSelector('#t-inv tr'); await a.click('[data-o="scores"]'); await a.dit('Écarts d\'inventaire : 3 à trancher'); await a.dit('Limitée à 2 jours'); await a.shot('s7-admin');
  await a.selectOption('[data-ec="INV1:105"]', 'comptage'); await a.dit('Écarts d\'inventaire : 2 à trancher'); assert.equal(g.lire_('EcartsCauses').length, 1);
  await a.selectOption('[data-ec="INV1:103"]', 'autre'); await a.dit('Carton mal étiqueté');
  await a.selectOption('[data-ec="TK:8"]', 'depot'); await a.dit('−15'); await a.fill('#ba-bl', '7'); await a.click('text=Enregistrer les barèmes'); await a.dit('Barèmes enregistrés.'); assert.equal(g.bareme_().bl, 7); await a.shot('s8-admin-tranche');
  await a.selectOption('#t-scores select', '2026-12'); await a.dit('zones comptées ce mois'); await a.shot('s9-admin-decembre');
  assert.deepEqual(erreurs, []); console.log('OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
