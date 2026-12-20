// Page admin dans Chromium (relais simulé) : inventaires par zone, pointage BL, non comptés, réglages.
const { chromium } = require('playwright');
const path = require('path');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const j = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }).jeton;
  const d = g.appel({ action: 'demarrer', jeton: j, emplacement: 'SS1', zone: 'A' });
  g.appel({ action: 'finir_zone', jeton: j, part_id: d.inventaire.part_id, comptes: { 100: { u: 48000, n: 1 } } });
  g.appel({ action: 'bl_terminer', jeton: j, bl_id: 500, pointes: { 104: { u: 2000, n: 2 } }, motif: 'abime' });
  g.appel({ action: 'bl_terminer', jeton: j, bl_id: 501, pointes: { 105: { u: 200, n: 1, man: 200 } } });
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  g.odoo.pickings.forEach((x) => { x.date_done = now; }); g.odoo.qualite.forEach((x) => { x.control_date = now; });
  const PH = Buffer.from('x').toString('base64'), rid = 'REC-20261213-101500-adm';
  const ph = (type, produit) => ({ id: g.appel({ action: 'rec_photo', jeton: j, rec_id: rid, type, data: PH }).id, type, produit });
  const rep = {}; g.FICHE_RECEPTION.blocs.forEach((bb) => bb.lignes.forEach((l) => { rep[l[0]] = { v: 'C' }; }));
  rep.b1_code = { v: 'NC', action: 'etiquette' };
  const r1 = g.appel({ action: 'rec_terminer', jeton: j, rec_id: rid, fournisseur: { id: 40, nom: 'LARPLAST' }, reponses: rep, aSignaler: true, remarque: 'cartons humides',
    produits: { 1: { pid: 105, qte: 1000 } }, photos: [ph('doc'), ph('etiquette', 1), ph('produit', 1)] });
  if (!r1.ok) throw new Error(r1.erreur);
  g.odoo.fournisseurs[0].on_time_rate = 72; g.odoo.fournisseurs[1].on_time_rate = 95;
  g.odoo.moves[3].purchase_line_id = [70, 'L']; g.odoo.moves[3].date = now;
  g.odoo.lignesAchat = [{ id: 70, partner_id: [40, 'L'], order_id: [9, 'PO123'], product_qty: 1000, date_planned: now, move_ids: [4] }];
  g.odoo.supplierinfo = [{ partner_id: [40, 'L'], product_tmpl_id: [104, 'E'], att: true }, { partner_id: [40, 'L'], product_tmpl_id: [105, 'F'] }, { partner_id: [41, 'A'], product_tmpl_id: [106, 'G'], att: true }];
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (x) => x.accept());
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(dir, u.pathname) });
    }
    r.abort();
  });
  await p.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  await p.waitForSelector('#pin-in2', { state: 'visible' });
  await p.fill('#pin-in', '4821'); await p.fill('#pin-in2', '4822'); await p.click('#pin-ok');
  console.log('PIN différents :', await p.textContent('#pin-err'));
  await p.fill('#pin-in2', '4821'); await p.fill('#pin-in', '4821'); await p.screenshot({ path: out + '/a0-pin.png' }); await p.click('#pin-ok');
  await p.waitForSelector('#t-inv tr.cl'); await p.click('#t-inv tr.cl'); await p.waitForSelector('#detail .panneau');
  await p.screenshot({ path: out + '/a1-inventaires.png', fullPage: true });
  await p.click('[data-o="bl"]'); await p.waitForSelector('#t-main tr td'); await p.waitForTimeout(200); await p.screenshot({ path: out + '/a2-bl.png', fullPage: true });
  console.log('journal :', await p.$$eval('#t-bl tr', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim())));
  await p.click('[data-o="rec"]'); await p.click('#t-rec .btn.sec'); await p.waitForSelector('#rattache table');
  await p.screenshot({ path: out + '/a5-receptions.png', fullPage: true });
  await p.click('#t-four tr'); await p.waitForSelector('#d-four .panneau');
  console.log('fournisseurs :', await p.$$eval('#t-four tr', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim())));
  await p.screenshot({ path: out + '/a5b-fournisseurs.png', fullPage: true });
  await p.click('#rattache .btn:not(.sec)'); await p.waitForTimeout(300);
  console.log('rattachée :', g.lire_('Receptions')[0].reception, g.lire_('Receptions')[0].odoo);
  await p.click('[data-o="kpi"]'); await p.waitForSelector('#t-kpi .carte');
  await p.fill('#c-k1', '30'); await p.click('#c-k1 + .btn'); await p.waitForTimeout(300);
  await p.fill('#c-k7', '85'); await p.click('#c-k7 + .btn'); await p.waitForTimeout(300);
  await p.waitForSelector('#t-evalf table'); await p.waitForTimeout(200);
  await p.screenshot({ path: out + '/a6-kpi.png', fullPage: true });
  await p.click('#t-evalf tbody tr'); await p.waitForSelector('#t-evalfd table'); await p.waitForTimeout(200);
  await p.screenshot({ path: out + '/a6b-fournisseur.png', fullPage: true });
  console.log('cibles :', g.lire_('Reglages').find((x) => x.cle === 'kpi_cibles').valeur);
  await p.click('[data-o="nc"]'); await p.click('#o-nc .btn'); await p.waitForSelector('#t-nc .panneau'); await p.screenshot({ path: out + '/a3-nc.png' });
  await p.click('[data-o="reg"]'); await p.uncheck('#r-manuel'); await p.fill('[data-zc="SS2"]', 'A, B, C, D');
  await p.click('#o-reg .btn'); await p.waitForTimeout(300); await p.screenshot({ path: out + '/a4-reglages.png', fullPage: true });
  console.log('réglages :', g.lire_('Reglages').map((x) => x.cle + '=' + x.valeur).join(' | '));
  console.log('message :', await p.textContent('#msg'));
  console.log('erreurs JS :', erreurs);
  await b.close();
})();
