// Scores de janvier 2027 dans Chromium (relais simulé, horloge au samedi 9 janvier 2027) : accueil, détail d'un score, page admin.
// node tests/scores-ecran.js [dossier des captures]
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const google = require('./google-simule');
const entrerTel = require('./telephone');
(async () => {
  const NOW = '2027-01-09T09:00:00Z', out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const g = google(); g.installer(); g.HACCP_HORLOGE = '2027-01-08T09:00:00Z';
  ['mode', 'ss3_mode', 'cc_mode', 'haccp_mode'].forEach((k) => g.setReglage_(k, 'reel'));
  const o = g.odoo, nom = { 100: ['GMT_VINYLE_L', 'Gant vinyle noir large, boîte de 100'], 101: ['PIZZA_26', 'Boîte pizza 26 x 26'], 102: ['BOL_500_N', 'Bol à soupe 500 ml noir'], 103: ['BOWL_1200', 'Bowl kraft 1200 ml'], 104: ['GOB_350', 'Gobelet transparent 350 ml'], 105: ['FILM_ETIRABLE_23', 'Film étirable 23 microns'] };
  Object.keys(nom).forEach((k) => Object.assign(o.produits[k], { default_code: nom[k][0], name: nom[k][1] }));
  o.quants.push({ id: 920, product_id: [102, 'C'], location_id: [16, 'SS2BIS'], quantity: 3000 }, { id: 921, product_id: [100, 'A'], location_id: [19, 'SS3'], quantity: 700 });
  const pk = (id, name, partner, d, type, plus) => o.pickings.push({ id, name, partner_id: partner, date_done: d, state: 'done', picking_type_id: type, ...plus });
  o.pickings = []; pk(1, 'SH2701-00001', [1, 'CLIENT X'], '2027-01-04 08:00:00', 2); pk(2, 'SH2701-00002', [2, 'CLIENT Y'], '2027-01-05 08:00:00', 2); pk(3, 'SH2701-00003', [2, 'CLIENT Y'], '2027-01-06 08:00:00', 2);
  pk(10, 'RCP2701-1', [40, 'TARPOFLEX'], '2027-01-06 07:00:00', 1); pk(11, 'RCP2701-2', [41, 'EBCI'], '2027-01-08 13:00:00', 1);
  pk(12, 'RCP2701-3', [42, 'LARPLAST'], '2027-01-06 08:00:00', 1); pk(13, 'RCP2701-4', [42, 'LARPLAST'], '2027-01-06 09:00:00', 1);
  g.ajouter_('Receptions', { id: 'R1', fournisseur_id: 42, fournisseur: 'LARPLAST', nom: 'Riadh', mode: 'reel', debut: '2027-01-06T10:00:00Z', fin: '2027-01-06T10:30:00Z', reception: 'RCP2701-3', reception_id: 12, score: 88,
    detail: JSON.stringify([{ pid: 104, ref: 'GOB_350', nom: 'Gobelet', pcb: 1000, upp: 20000, cb: { att: ['carton', 'palette'], ok: ['carton'], manque: [], colle: [] } }, { pid: 105, ref: 'FILM_ETIRABLE_23', nom: 'Film', pcb: 200, upp: 4000, cb: { att: ['carton'], ok: ['carton'], manque: ['palette'], colle: ['carton'] } }]) });
  o.tickets = [{ id: 8, ticket_ref: '00051', name: 'Manque 2 cartons', create_date: '2027-01-07 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', x_studio_bl_concerne: [1, 'SH2701-00001'], tags: ['Quantité manquante'] }];
  [1, 3].forEach((b) => g.ajouter_('Controles', { id: 'x' + b, bl_id: b, bl: 'SH2701-0000' + b, nom: 'Riadh', mode: 'reel', debut: '2027-01-04T07:00:00Z', fin: '2027-01-04T07:30:00Z', statut: 'conforme', lignes: JSON.stringify([{ pointeU: 100, manU: 10 }]) }));
  const L = (p, u, x) => ({ pid: p, ref: nom[p][0], nom: nom[p][1], compteU: u, odooU: x });
  g.ajouter_('Inventaires', { id: 'INV1', emplacement: 'SS3', emplacement_id: 19, mode: 'reel', statut: 'termine', debut: '2027-01-06T08:00:00Z', fin: '2027-01-06T12:00:00Z', zones: '["Carton"]', type: 'zone', nom: 'Riadh', comptes: '{}', comptes2: '{}',
    recap: JSON.stringify({ conformes: 40, ecarts: [L(105, 8, 11)], manquants: [L(103, 0, 25)], hors: [], mouvements: [{ pid: 103 }] }) });
  // SS1 compté en entier : un écart en zone B, à recompter depuis l'accueil.
  g.ajouter_('Inventaires', { id: 'INV2', emplacement: 'SS1', emplacement_id: 5, mode: 'reel', statut: 'termine', debut: '2027-01-07T08:00:00Z', fin: '2027-01-07T12:00:00Z', zones: '["A","B","C"]', type: 'total', nom: 'Riadh', comptes: '{}', comptes2: '{}', recap: JSON.stringify({ conformes: 12, ecarts: [L(100, 1, 2)], manquants: [], hors: [], mouvements: [] }) });
  ['A', 'B', 'C'].forEach((z) => g.ajouter_('Parts', { id: 'P' + z, inventaire_id: 'INV2', zone: z, nom: 'Riadh', statut: 'terminee', debut: '2027-01-07T08:00:00Z', fin: '2027-01-07T10:00:00Z', comptes: z === 'B' ? '{"100":{"u":1,"n":1}}' : '{}' }));
  const stock = o.quants.filter((q) => q.location_id[0] === 5 && q.product_id[0] === 100).reduce((s, q) => s + q.quantity, 0); assert.ok(stock > 0);
  const b = await chromium.launch(), erreurs = [], recus = [];
  const page = async (w, h) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }), p = await ctx.newPage(); await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Carton mal étiqueté') : d.accept()));
    await p.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'script.google.com') { const q = JSON.parse(r.request().postData()), t = JSON.stringify(g.appel(q)); if (q.action !== 'admin') recus.push(t); return r.fulfill({ body: t, contentType: 'application/json' }); }
      if (u.hostname === 'app.test') return u.pathname === '/config.js' ? r.fulfill({ body: "window.RELAY_URL='https://script.google.com/exec';", contentType: 'text/javascript' }) : r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
      r.abort();
    });
    p.shot = async (n) => { await p.waitForTimeout(150); await p.screenshot({ path: `${out}/${n}.png`, fullPage: true }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' dépasse en largeur'); };
    p.dit = (s) => p.waitForFunction((x) => document.body.innerText.replace(/[\u202f\u00a0]/g, ' ').includes(x), s);
    return p;
  };
  /* ---------- Téléphone ---------- */
  const p = await page(360, 780); g.HACCP_HORLOGE = NOW;
  await p.goto('https://app.test/'); await entrerTel(p, g, '11111111');
  assert.ok(!/Contrôle du samedi/.test(await p.innerText('body'))); await p.dit('Réception : 1 fiche à faire'); await p.dit('Nos progrès'); await p.dit('Premier comptage juste'); await p.shot('s1-accueil');
  await p.click('[data-sc="pointage"]'); await p.dit('Comment il est calculé'); await p.dit('BL clients pointés : 2 sur 3'); await p.dit('SH2701-00002'); await p.shot('s2-pointage'); await p.click('#okS');
  await p.dit('3 produits avec écart'); await p.click('[data-sc="inventaire"]'); await p.dit('Zones justes : 2 sur 12'); await p.dit('Zones avec écart : 1'); await p.dit('SS1 B'); assert.ok(!/Écarts dus|en attente de la direction/.test(await p.innerText('body'))); await p.shot('s3-inventaire'); await p.click('#ret');
  const rc = async (n) => { await p.fill('#lqte', String(n)); await p.press('#lqte', 'Enter'); await p.click('#lval'); };
  await p.click('#rcpt'); await p.dit('SS1 · zone B'); await p.dit('3 produits'); await p.shot('s3b-recompter'); await p.click('button:has-text("GMT_VINYLE_L")'); await p.dit('Compte tout ce qu\'il y a de cet article dans le SS1.'); await p.shot('s3c-comptage');
  await rc(stock + 1); await p.dit('Compte une deuxième fois'); await p.click('.modal .btn'); await rc(stock); await p.dit('Stock confirmé'); await p.shot('s3d-juste');
  await p.click('#ccautre'); await p.dit('2 produits'); await p.click('#ret'); await p.dit('2 produits avec écart'); await p.click('[data-sc="inventaire"]'); await p.dit('Zones justes : 3 sur 12'); await p.shot('s3e-apres'); await p.click('#ret');
  await p.dit('3 réceptions ce mois, dont 1 avec fiche'); await p.click('[data-sc="reception"]'); await p.dit('Codes-barres prouvés : 2 sur 3'); await p.dit('Note des fournisseurs : 88 sur 100'); await p.dit('67 %'); await p.shot('s4-reception'); await p.click('#okS');
  await p.click('[data-sc="haccp"]'); await p.dit('+3 par photo'); await p.shot('s5-haccp'); await p.click('#okS');
  const j = recus.join('\n'); assert.ok(!/prime/i.test(j), 'jamais la prime au téléphone'); assert.ok(!/"odoo_q"|"ecart":-/.test(j), 'jamais le stock d\'Odoo');
  /* ---------- Page admin ---------- */
  const a = await page(1280, 900);
  await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY); await a.waitForSelector('#pin-in2', { state: 'visible' }); await a.fill('#pin-in', '4821'); await a.fill('#pin-in2', '4821'); await a.click('#pin-ok');
  await a.waitForSelector('#t-inv tr', { timeout: 8000 }); await a.click('[data-o="scores"]'); await a.dit('Écarts d\'inventaire : 3 à trancher'); await a.dit('Comptages ciblés conformes'); await a.dit('Couverte par la fiche de RCP2701-3'); await a.dit('Oubli : aucune fiche'); await a.dit('code palette'); await a.shot('s7-admin');
  await a.selectOption('[data-ec="INV1:105"]', 'comptage'); await a.dit('Écarts d\'inventaire : 2 à trancher'); assert.equal(g.lire_('EcartsCauses').length, 1);
  await a.selectOption('[data-ec="INV1:103"]', 'autre'); await a.dit('Carton mal étiqueté');
  await a.selectOption('[data-ec="TK:8"]', 'depot'); await a.dit('−15'); await a.fill('#ba-bl', '7'); await a.click('text=Enregistrer les barèmes'); await a.dit('Barèmes enregistrés.'); assert.equal(g.bareme_().bl, 7); await a.shot('s8-admin-tranche');
  await a.selectOption('#t-scores select', '2026-12'); await a.dit('zones comptées ce mois'); await a.shot('s9-admin-decembre');
  assert.deepEqual(erreurs, []); console.log('OK'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
